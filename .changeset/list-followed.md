---
"@formationjs/core": minor
"@formationjs/resource": minor
"@formationjs/project": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/client-fetch": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
---

A list can be followed: `"follow": true` on a resource entry.

```json
{ "schema": "schemas/message.json", "follow": true }
```

The list's own address then also answers `Accept: text/event-stream`: the records it has,
then each new one, usually within about two seconds, on a connection that stays open.
`client.follow(query, onEvent, signal)` reads it with `fetch`. Every batch is read from the
repository for the caller as they are at that moment, with `access` and `records` asked
again, and is put on record first where reads are. The three TypeScript frameworks send the
same bytes. The OpenAPI document describes it.

It sends new records only. It does not say that a record was changed or deleted, or that one
stopped being the caller's. A write that takes more than 30 seconds to become visible can be
missed, and a record can be sent again after a reconnect. It needs a required `createdAt`
the server fills, as a date and time, and it is refused under `"api": "axum"`. With no
`follow` a resource is written byte for byte as it was.

Every repository of a followed resource has a new member, `follow`. One written by hand
does not compile without it.

A process that stops waits for its streams and then cuts them. To close them in order,
`createApp` takes a last argument, `following`, with a signal (`leaving`). A coming version
passes it in the `src/server.ts` new projects are created with. An existing project will add
two lines: one that makes the signal and aborts it when the process is told to stop, and one
that hands it to `createApp` as `{ leaving }`.
