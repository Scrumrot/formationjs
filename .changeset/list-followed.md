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
then each new one, on a connection that stays open. A new one is sent within about two
seconds. Where the list keeps no record from anybody who may list it, one that the same
process stored is usually sent within about a tenth of a second.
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

Every followed list is asked for again every two seconds: its turn. What a write does besides
depends on the list's `records`.

- No record is kept from anybody (no `records`, or a `read` of `"all"`): a create ends the
  wait of the streams in its own process, and tells them only that there was one. Each then
  asks for itself, at most ten times a second.
- Some are (a `read` that names a field): the list keeps to its turn, and a write makes
  nobody look. Nothing that would end a wait is generated for it. One write or a few move
  nothing: what a caller is sent, and when, is the same.
- Some are, and the entry says `"wake": "shows-writes"` beside `"follow": true`: the list is
  woken like the first. A caller who is not given the record is sent nothing for it, and the
  records they are sent are the same ones. When their own next record comes can differ, by at
  most a tenth of a second and what two looks take: finding out who is calling, the wait for a
  place, and the statement. So somebody who follows the list can measure that something was
  written, and about when. Never what it was, by whom or for whom. Every `sync` says so
  (`resource/follow-shows-writes`).

```json
{ "schema": "schemas/alert.json", "follow": true, "wake": "shows-writes" }
```

`"wake": "never"` holds a list of the first kind to its turn. `"wake"` is one of the two
words, beside `"follow": true`, or it is left out: anything else is refused when the config
is read (`project/config-invalid`). Several processes change none of it: a wake is within one
process. All the followed lists of a process share four statements at a time, and a turn that
waits goes before a look that waits. A turn can still wait for a statement already under way,
as under any load on the database.

What no list is closed against is load. Where 200 records or more come within about half a
minute, whoever is given them reads them a page of 200 after another, again each turn, through
the same four statements. The turns of other followers can then come later by the time that
takes: 40 milliseconds with 12 followers, and seconds with 198, measured with a file of 1,000
records. So a large import can show to somebody who is not given it, in when their turns come.
The README says the rest.

A process that stops waits for its streams and then cuts them. To close them in order,
`createApp` takes a last argument, `following`, with a signal (`leaving`), where a list is
followed. A project's `src/server.ts` is written once, when nothing is followed yet, so a new
project adds the lines as an existing one does, and `sync` gives them until they are there
(`project/follow-unclosed`):

```ts
const leaving = new AbortController(); // above the call of createApp

createApp(postgresRepositories(database.client), INFO, identify, undefined, {
  leaving: leaving.signal,
});

leaving.abort(); // first in `stop`
```

`client.follow` ends as `cut` when it has read nothing for 20 seconds. The service writes
something every two while its process keeps up, so that is a connection whose other end is
gone and nobody said so. With many streams and slow statements a turn comes round every
streams times statement time over four, which has to stay well under 20 seconds. A client
can be given its own `wait`, for a test.

The `vite.config.ts` of a new full-stack project cuts an answer off when the service stops in
the middle of it. Vite leaves the browser waiting. An existing project gets it with
`formation upgrade`, or by copying `configure` under `server.proxy["/api"]`.
