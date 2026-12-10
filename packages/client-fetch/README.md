# @formationjs/client-fetch

Client adapter: a typed fetch client for a resource's routes.

The generated `client.ts` imports only types, from the resource's own modules. Every method
resolves to a reply to `switch` on (`created`, `invalid`, `too_large`, `not_found`, and
`unreachable` and `unexpected` for what no route chose) and none rejects. A reply's record
is typed `<Name>Wire`: the record with every `Date` as the ISO text JSON carries it as.

`read`, `update` and `remove` answer `not_found` without sending a request when the key is
`""`, `.` or `..`, for a text key and a uuid key. A URL parser rewrites those addresses,
so the request would arrive somewhere else: at the collection, or at whatever is mounted
above it. A whole-number key has no such check.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
