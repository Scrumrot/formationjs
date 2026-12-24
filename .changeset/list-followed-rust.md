---
"@formationjs/api-axum": minor
"@formationjs/cli": minor
"@formationjs/mcp": patch
---

A list can be followed from a Rust API: `"follow": true` on a resource entry, under
`"api": "axum"`.

```json
{ "schema": "schemas/message.json", "follow": true }
```

It is the stream the TypeScript frameworks send. The list's own address answers
`Accept: text/event-stream` with the records it has, then each new one, in the same bytes,
with the same limits: 200 streams of a resource, 6 of a caller, four statements at a time,
15 minutes a connection, and 200,000 sent records remembered between all the connections
of a process. Every turn asks again who is calling and whether they may list,
and reads the list's own statement on from a place, as that caller. It asks once more when
the records have come, before any is put on record or sent, since the statement waits for
as long as the process is busy. Where reads are put on
record, a batch is put on record before it is sent, and the connection is cut where it
cannot be. `examples/golden-rust` tells the Rust handlers the stories the TypeScript ones
are told and holds the two answers chunk for chunk.

The Rust server keeps to its turns. No write wakes a list there yet, so a new record is sent
within about two seconds. `"wake": "never"` says what is already so. `"wake": "shows-writes"`
is refused under `"api": "axum"`, in a sentence, and so is a followed list whose entry has
`"records"`, as every Rust resource with them is. The client written beside Rust routes
promises the two seconds and nothing sooner. When the Rust server gets the wake, a list that
says only `"follow": true` and keeps no record from anybody will be woken at its next `sync`,
as a TypeScript one is.

What a project has to do:

- The crate needs two more lines in `Cargo.toml`, which the Rust templates already have. An
  adopted crate adds them, or the followed module does not compile:

  ```toml
  http-body = "1"
  tokio = { version = "1", features = ["rt", "sync", "time"] }
  ```

- A followed resource's routes function takes one more argument, `following`. Routes mounted
  by hand stop compiling the day `follow` is set: pass `Following::default()`. The generated
  app passes it, and has `memory_app_following` and `postgres_app_following` beside the
  functions it had.
- Every repository of a followed resource has a new member, `follow`. One written by hand
  does not compile without it.
- A followed resource cannot be called `Allowed`, `Elapsed` or `FollowClock` in a Rust
  project (`resource/follow-unusable`). One that is not followed still can.

What a process remembers is bounded because it was measured: in a container given 256 MiB,
with 200 followers who need no sign-in on each of two lists and 10,000 rows made at once in
each, the service was killed for its memory after 51 seconds without the bound, and peaked
at 77 MiB with it. Past 200,000 a connection
that finds no room is still sent a page or two and then rests for half a minute, so up to
400 more are remembered for each connection. Where there is no room, a connection is sent a
few hundred closely stamped records and then rests half a minute, again and again until it
has read what there is: on a TypeScript service, which has the same turn, 150 readers who
opened a list of 8,000 such records together took up to a minute and a half, where one alone
took under a second. New records come after those. Followers with no name share at most half
of the room, so they cannot take what signed-in followers are given. Signed-in followers can
still fill it between them, since a caller may have six connections to a list that remember
10,000 each. A share for each caller would be the next step where a deployment needs one, and
is not built. `Following::default().remembering(..)` sets
another number. What a connection holds (its place, what it remembers, and the headers of
its request) ends after its 15 minutes whether or not anybody reads it. A stream that fails
at a turn says so on the error output, by the id of its request where reads are put on
record.

Not yet: nothing tells the streams of a Rust project that its process is about to stop, so a
stop cuts them and the client goes on from its place. With no `follow` a Rust resource is
written byte for byte as it was.
