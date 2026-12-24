# @formationjs/api-axum

API adapter: a resource as a Rust module for axum, with its model, validation, repository contract, handlers and routes.

It generates the same resource the TypeScript adapters do, over the same contract: the
same statuses, the same bodies, the same issues at the same paths in the same words. A
client cannot tell which language answered. What differs is that Rust has no validator
library to lean on, so the model module states the schema's rules itself, in code written
to be read: one statement per property, with the rules it is held to named beside it.

```
orders/
  mod.rs          the module's parts
  model.rs        the types, and the reader that validates a body into them
  repository.rs   the storage trait, and an in-memory implementation
  handlers.rs     what each operation answers, with no axum in it
  routes.rs       the axum binding
  example.rs      an example record as two request bodies, for tests
  openapi.rs      asked for: the routes described, as part of an OpenAPI 3.1 document
  table.sql       with a database: the Postgres table
  postgres.rs     with a database: the storage trait, implemented on it with sqlx
```

The crates the generated code uses are axum 0.8, serde, serde_json (with `float_roundtrip`),
regress (with `utf16`), time, url and uuid, and with a database sqlx 0.9 (with `json`,
`postgres` and a runtime). A pattern is matched by `regress`, which reads a regular
expression as JavaScript does, because that is the language a schema's pattern was written
for.

A list that can be followed (`"follow": true`) is the same stream the TypeScript adapters
write: the same bytes, the same limits, and every turn asked again as the caller, who is
identified and asked whether they may list each time, and once more when the records have
come, before any is put on record or sent. A follower is sent what the
repository's `follow` gives, which is the list's own statement read on from a place, and it
is asked in one place. The crate then also needs `http-body` 1 and tokio with `rt`,
`sync` and `time`, and the resource's routes function takes one more argument,
`following`: `Following::default()`, or one told what says the process is about to stop
(`until`), how many sent records the process remembers between all its connections
(`remembering`, 200,000 where nothing is said, and up to 400 more a connection) or handed a
clock of a test's own (`timed_by`). Where there is no room, a connection is sent a few
hundred closely stamped records and then rests half a minute, again and again until it has
read what there is: on a TypeScript service, which has the same turn, 150 readers who opened
a list of 8,000 such records together took up to a minute and a half, where one alone took
under a second. New records come after those. Followers with no name share at most half of
the room, so they cannot take what signed-in followers are given. Signed-in followers can
still fill it between them, since a caller may have six connections to a list that remember
10,000 each. A share for each caller would be the next step where a deployment needs one, and
is not built. What a connection holds ends with its life of a quarter
of an hour, whether or not anybody reads it: a task of its own waits for that, so the crate
needs tokio's `rt`. A stream cut at a turn is said on the error output, by the id of its
request where reads are put on record. It keeps to its turns. Nothing
here wakes a list at a write yet, so `"wake": "shows-writes"` is refused, and so is a
followed list whose resource has `records`. A resource nobody follows is written as it was,
to the byte.

A route that answers 500 says why (storage that failed, a caller who could not be
identified) and not to the caller. How is an option of the emitter, `logs`:

- `stderr`, the default: a line on standard error, with `eprintln!`. It asks nothing of
  the crate the module goes into.
- `tracing`: an event of the `tracing` crate at the error level, so that it comes out in
  whatever format the program's subscriber writes. The crate has to list `tracing`, or
  the module does not compile, and the program has to set up a subscriber, or the event
  is said to nobody. The generator can see neither, so this is written only where it is
  asked for: `--logs tracing` on `formation resource`, or `"logs": "tracing"` under
  `"server"` in a project's config. A project whose config does not say it is written
  the lines it has always had.

The Postgres repository crosses a record to and from the table in SQL: a statement selects
a row as one JSON document, built with the expressions the TypeScript repository selects
with, and takes what it writes out of the input bound as JSON. A date is spelled, a number
is cast and a blank is decided by Postgres, once, for both languages.

It takes a schema document (JSON Schema or OpenAPI) and not an authored Zod schema. A
document says everything it means. A Zod schema can hold a rule as code, which generated
Rust could not restate, and a service that quietly accepted what the schema refuses is
the one outcome this is built to prevent.

The description is the one the TypeScript adapters give of the same schema, under the same
names. They ask the validators their routes run. There are none here, so the validator a
TypeScript resource would have had is built and asked when the module is generated
(`describeResource` in `@formationjs/server-kit`), and the module holds what it said, as
JSON text it reads when it is called. It differs in one status: a revise here waits its
turn, so a `PATCH` has no `409` to describe. Give `serde_json` its `preserve_order`
feature and the document lists a record's properties as the schema does; without it they
are in the order of their names.

What it does not generate yet: a client, a union, and a field only the app can fill. Each
is refused by name, not emitted wrong.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
