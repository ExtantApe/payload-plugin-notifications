import { configToSchema } from '@payloadcms/graphql'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { createRequire } from 'node:module'
import { buildConfig, createLocalReq, getPayload, handleEndpoints, type Payload, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { listNotifications, notificationsPlugin, notify, sendPendingNotifications } from '../src/index.js'
import { sitePath } from '../src/link.js'

// The same copy of graphql that Payload's schema was built with.
const { graphql } = createRequire(import.meta.url)('graphql') as typeof import('graphql')

/**
 * A notice's `link` holds a path on this site only (2026-12-08, K892). Every write refuses anything else, and a
 * value stored before the check reads back as null everywhere, the email copy included. Made-up people on their
 * own in-memory database, stopped at the end, so nothing is left behind.
 */
type Doc = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let payload: Payload
let mongo: MongoMemoryReplSet
let member: Doc
let staff: Doc
const tokens = new Map<string, string>()
const sent: { text: string; link: string }[] = []

// Values no link should keep, in the spellings browsers accept (after Whitehat's URL scheme check canaries), and
// full web addresses, which this field doesn't take either: it holds paths on the site.
const UNSAFE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' java\tscript:alert(1)',
  'java\nscript:alert(1)',
  '\u0001javascript:alert(1)',
  'vbscript:x',
  'data:text/html,x',
  '//evil.example',
  '/\\evil.example',
  '\\\\evil.example',
  '/\u0000/evil.example',
  '/a\u0085b',
  'https://evil.example/x',
  'https://user:pw@evil.example',
  `/${'a'.repeat(2000)}`,
]

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
  payload = await getPayload({
    config: await buildConfig({
      secret: 'test-secret-not-for-production',
      telemetry: false,
      serverURL: 'https://site.example.com',
      typescript: { autoGenerate: false },
      db: mongooseAdapter({ url: mongo.getUri('notifications-link'), ensureIndexes: true }),
      collections: [{ slug: 'users', auth: true, access: { read: () => true }, fields: [{ name: 'role', type: 'text' }] }],
      admin: { user: 'users' },
      plugins: [
        notificationsPlugin({
          kinds: { 'kit-ready': { text: () => 'Your kit is ready', email: (_p, { link }) => ({ subject: 'Kit ready', text: `Open ${link}` }) } },
          access: { manage: ({ req }) => (req.user as { role?: string } | null)?.role === 'staff' },
          sendEmail: async ({ text, link }) => void sent.push({ text, link }),
        }),
      ],
    }),
  })
  const mkUser = async (email: string, role: string) => {
    const u = (await payload.create({ collection: 'users', data: { email, password: 'a made-up password', role } as never })) as Doc
    tokens.set(String(u.id), (await payload.login({ collection: 'users', data: { email, password: 'a made-up password' } })).token!)
    return { ...u, collection: 'users' }
  }
  member = await mkUser('member@example.com', 'member')
  staff = await mkUser('staff@example.com', 'staff')
}, 180_000)

afterAll(async () => {
  await payload?.destroy()
  await mongo?.stop()
})

const rest = async (who: Doc, method: string, path: string, body?: unknown) => {
  const res = await handleEndpoints({
    config: payload.config as never,
    request: new Request(`https://site.example.com/api${path}`, {
      method,
      headers: { Authorization: `JWT ${tokens.get(String(who.id))}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as Doc | null }
}
const gql = async (who: Doc, source: string, variables?: Record<string, unknown>) => {
  const { schema } = configToSchema(payload.config)
  const req = (await createLocalReq({ user: who as never }, payload)) as PayloadRequest
  req.user = who as never
  req.payloadAPI = 'GraphQL'
  return (await graphql({ schema, source, variableValues: variables, contextValue: { req } })) as { data?: Doc | null; errors?: unknown[] }
}
const models = () => (payload.db as unknown as { collections: Record<string, any> }).collections // eslint-disable-line @typescript-eslint/no-explicit-any
const storedLinks = async () => (await models().notifications.find({}).lean()).map((d: Doc) => d.link)
/** A notice with a good link, then its link replaced straight in the database, as an older version could have left it. */
const planted = async (value: string, data: Doc = {}) => {
  const { id } = await notify(payload, { recipient: member.id, kind: 'kit-ready', link: '/kits/1' })
  await models().notifications.updateOne({ _id: id }, { $set: { link: value, ...data } })
  return id!
}
const isUnsafe = (v: unknown) => v !== null && v !== undefined && v !== '' && sitePath(v) === null

describe('the site path check', () => {
  it('takes a path on this site and nothing else', () => {
    for (const v of ['/', '/kits/1', '/kits?a=1#b', '/a:b']) expect(sitePath(v)).toBe(v)
    for (const v of UNSAFE) expect(sitePath(v), JSON.stringify(v)).toBeNull()
    for (const v of [null, undefined, 42, {}, '', 'kits/1']) expect(sitePath(v)).toBeNull()
  })
})

describe('a notice link holds a path on this site only (2026-12-08)', () => {
  it('refuses an unsafe link through notify, Local API create, update and bulk update, REST and GraphQL, and stores none of them', async () => {
    const { id } = await notify(payload, { recipient: member.id, kind: 'kit-ready', link: '/kits/1' })
    for (const value of UNSAFE) {
      const label = JSON.stringify(value)
      expect((await notify(payload, { recipient: member.id, kind: 'kit-ready', link: value })).outcome, label).toBe('refused')
      // Server code that skips access gets the same answer.
      await expect(payload.create({ collection: 'notifications' as never, data: { recipient: member.id, kind: 'kit-ready', link: value } as never }), label).rejects.toMatchObject({ status: 400 })
      await expect(payload.update({ collection: 'notifications' as never, id: id!, data: { link: value } as never }), label).rejects.toMatchObject({ status: 400 })
      const bulk = await payload.update({ collection: 'notifications' as never, where: { id: { equals: id } }, data: { link: value } as never })
      expect(bulk.docs, label).toHaveLength(0)
      expect(bulk.errors.length, label).toBe(1)
      // Nobody writes through the API, staff included.
      expect((await rest(staff, 'POST', '/notifications', { recipient: member.id, kind: 'kit-ready', link: value })).status, label).toBe(403)
      expect((await rest(staff, 'PATCH', `/notifications/${id}`, { link: value })).status, label).toBe(403)
      expect((await rest(staff, 'PATCH', `/notifications?where[id][equals]=${id}`, { link: value })).body?.docs ?? [], label).toHaveLength(0)
      const created = await gql(staff, 'mutation ($l: String) { createNotification(data: { recipient: "' + member.id + '", kind: "kit-ready", link: $l }) { id } }', { l: value })
      expect(created.errors?.length, label).toBeGreaterThan(0)
      const edited = await gql(staff, `mutation ($l: String) { updateNotification(id: "${id}", data: { link: $l }) { id } }`, { l: value })
      expect(edited.errors?.length, label).toBeGreaterThan(0)
    }
    expect((await storedLinks()).filter(isUnsafe)).toEqual([])
    const ok = await payload.update({ collection: 'notifications' as never, id: id!, data: { link: '/kits/2' } as never })
    expect((ok as Doc).link).toBe('/kits/2')
  })

  it('reads an unsafe link stored earlier as null through find, findByID, the list, REST, the plugin endpoint and GraphQL', async () => {
    for (const value of UNSAFE) {
      const label = JSON.stringify(value)
      const id = await planted(value)
      expect(((await payload.findByID({ collection: 'notifications' as never, id })) as Doc).link, label).toBeNull()
      expect(((await payload.find({ collection: 'notifications' as never, where: { id: { equals: id } } })).docs[0] as Doc).link, label).toBeNull()
      expect((await listNotifications(payload, { user: member.id })).find((d) => String(d.id) === String(id))?.link, label).toBeNull()
      expect((await rest(member, 'GET', `/notifications/${id}`)).body?.link, label).toBeNull()
      expect((await rest(staff, 'GET', `/notifications?where[id][equals]=${id}`)).body?.docs?.[0]?.link, label).toBeNull()
      expect(((await rest(member, 'GET', '/notifications/mine')).body?.docs as Doc[]).find((d) => String(d.id) === String(id))?.link, label).toBeNull()
      const one = await gql(staff, `{ Notification(id: "${id}") { link } }`)
      expect(one.errors, label).toBeUndefined()
      expect(one.data?.Notification?.link, label).toBeNull()
      const many = await gql(staff, `{ Notifications(where: { id: { equals: "${id}" } }) { docs { link } } }`)
      expect(many.data?.Notifications?.docs?.[0]?.link, label).toBeNull()
    }
  })

  it('never puts an unsafe link stored earlier into the email copy, and clears it on the next save', async () => {
    const id = await planted('javascript:alert(1)', { emailStatus: 'pending', emailNextAt: new Date(0).toISOString(), emailAttempts: 0 })
    sent.length = 0
    await sendPendingNotifications(payload)
    expect(sent.length).toBeGreaterThan(0)
    for (const s of sent) {
      expect(s.text).not.toMatch(/javascript:/i)
      expect(s.link).toBe('https://site.example.com/notifications')
    }
    const saved = (await payload.update({ collection: 'notifications' as never, id, data: { readAt: new Date().toISOString() } as never })) as Doc
    expect(saved.link).toBeNull()
    expect((await models().notifications.findOne({ _id: id }).lean()).link).toBeNull()
  })
})
