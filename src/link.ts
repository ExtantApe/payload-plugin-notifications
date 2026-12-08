import { ValidationError, type FieldHook, type TextField } from 'payload'

/**
 * The link if it is a path on this site: one leading `/` (never `//` or `/\`, which browsers read as another
 * host), no backslashes, spaces or control characters, and at most 2000 characters. Anything else is null, so
 * no scheme (`javascript:`, `https:` or any other) can be stored or read back.
 */
export function sitePath(value: unknown): string | null {
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || value.length > 2000 || !/^\/(?![/\\])[^\\\s\u0000-\u001f\u007f-\u009f]*$/.test(value)) return null
  return value
}

export const sitePathMessage = 'Use a path on this site that starts with a single /, with no spaces or backslashes.'

const empty = (v: unknown) => v === null || v === undefined || v === ''

/**
 * Before saving, whatever skipped `validate`: a new value that isn't a site path is refused. An unsafe value
 * stored before this check isn't refused here: Payload reads the old document through the read hook, which turns
 * it into null, so the next save writes null.
 */
const guard: FieldHook = ({ value, previousValue, path, collection, req }) => {
  if (empty(value) || value === previousValue || sitePath(value) !== null) return value
  throw new ValidationError({ collection: collection?.slug, errors: [{ message: sitePathMessage, path: (path ?? []).join('.') }], req }, req.t)
}

/** On read: only a site path comes back; anything else stored earlier reads as null. */
const read: FieldHook = ({ value }) => (empty(value) ? value : sitePath(value))

/** A text field that only holds a path on this site. */
export const sitePathField = (name: string, extra: { admin?: TextField['admin'] } = {}): TextField => ({
  ...extra,
  name,
  type: 'text',
  validate: (value: unknown) => (empty(value) || sitePath(value) !== null ? true : sitePathMessage),
  hooks: { beforeChange: [guard], afterRead: [read] },
})
