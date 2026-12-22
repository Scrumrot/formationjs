---
"@formationjs/server-kit": patch
"@formationjs/api-hono": patch
"@formationjs/api-express": patch
"@formationjs/api-fastify": patch
"@formationjs/api-axum": patch
"@formationjs/project": patch
---

A request whose caller could not be found out is put on record, in every framework and in
Rust.

Where a resource asks who is calling and finding that out failed outright (the identity
provider's keys could not be fetched, say), the request was answered `500` before any
handler ran. Nothing was put on record, and the answer carried no `X-Request-Id`: with a
provider out of reach, every attempt to change a record left no trace. It now leaves an
entry that says what was asked for and of which record, with `500` and no `caller`, and the
answer names the request as any other does. Not `anonymous`, who is a caller with no proof
and is refused.

In TypeScript the `caller` of a guarded resource's `AuditEntry` is optional for that one
entry (`caller?: Caller`). Code of your own that reads `entry.caller` from an `Audit` typed
by a resource's handlers has to allow for its absence, and the compiler says where. The
app's own `AuditEntry` already had it so.

Also: a date-time of `9999-12-31T23:59:59.99999949999999999Z` was taken, and Postgres keeps
it as the year 10000, which the validator then refuses on every revise of the record. The
check read the digits, and this one has a 4 where a rounding digit would be. It reads the
fraction as the number Postgres reads, in both languages. And two comments are put right:
a record's `ETag` is good for the service that made it, not the same from every repository,
and a list's `total` may be read apart from its page.
