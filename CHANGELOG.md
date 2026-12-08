# Changelog

## Unreleased

- **A notice's link holds a site path only, wherever it comes from.** `notify` already refused a link that wasn't a path on the site, but the `link` field itself took any text from server code that writes with the Local API, and read back whatever was stored. The field now checks every write the same way `notify` does (one leading `/`, no backslashes, spaces or control characters, at most 2000 characters), and a value stored earlier that isn't a site path reads back as null: in the Local API, `listNotifications`, the REST API, the `/mine` endpoint, GraphQL and the email copy, which then links to the preferences page. The next save clears it. Control characters from 0x7f to 0x9f are now refused too. Adds `@payloadcms/graphql` as a dev dependency for the tests.

Tested: 35 integration tests pass (4 new, in `test/link.test.ts`) on a real MongoDB in memory, plus typecheck, build and the leak check. With `src/collections.ts` and `src/notify.ts` put back to the last release, the 3 new database tests fail. Covered: `notify`, Local API create, update and bulk update with access skipped, REST create, edit and bulk edit (refused for everyone, as before), GraphQL create and edit, and reads through the Local API, `listNotifications`, REST, `/mine`, GraphQL and the send queue. Not tested: a real site, real email, a real tenant plugin, and databases other than MongoDB.

Test audit after 0.1.0: nine more tests, with no change to the plugin's code. They cover every endpoint's refusals (signed out, an account from another sign-in collection, no site, a site lookup that throws), other people's notices and preferences through the REST API, writes refused for everyone, marking read and preferences staying with the caller, the list's six fields and its limit of 100, `access.manage` and `isActive` counting only an answer of exactly true and refusing when they throw, each email going only to its notice's recipient, sending through `config.custom.notifications.notify`, and a site with no `scopeField`.

Tested: 31 integration tests on a real MongoDB in memory. Each new test was run against a one-line break of the code it guards and failed, then passed on the real code. Not tested: a real site, real email, a real tenant plugin, GraphQL, the fallback to Payload's own email adapter, and databases other than MongoDB.

## 0.1.0 (unreleased)

First version: kinds registered by the site and by other plugins; `notify` that never throws and joins the caller's transaction; email copies through the site's sender with per-person, per-site preferences; a retrying, priority-ordered send queue with claimed sends and an age limit; endpoints and functions for the person's list, unread count, marking read and preferences; managers-only access to everyone's notices; retention.

Tested: 22 integration tests on a real MongoDB in memory, with the endpoints going through Payload's routing. A security read found the endpoints unreachable at their first paths and a failing notice able to roll back the caller's transaction; both are fixed. Not tested: a real site, real email, a real tenant plugin.
