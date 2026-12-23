---
"@formationjs/core": minor
"@formationjs/ingest-json-schema": minor
"@formationjs/resource": minor
"@formationjs/project": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/client-fetch": minor
"@formationjs/api-axum": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
---

A resource can say which of its records a caller is given, and not only who may ask.

`access` knows a caller and an operation and nothing of the record, so "only its author"
and "the members of its thread" could not be written. Two things are new for that, read
and held against the schemas at `formation sync` and kept by what is generated for a
TypeScript API (Hono, Express, Fastify), in memory and in Postgres.

A keyword for a schema: `"x-formation-caller": "creator"` on a field says the server writes
into it who created the record. The field is one of the record's own, required, read-only
and plain text (`"type": "string", "readOnly": true`; `z.string().readonly()` with
`.meta({ "x-formation-caller": "creator" })` in Zod), in a project that identifies its
callers, on a resource whose `create` is not open to `"anyone"`. Anything else is refused
(`resource/caller-unusable`), and any other word in the keyword is refused as an unusable
keyword is.

A key for a resource's entry in `formation.config.json`, beside `access`:

```json
{
  "schema": "schemas/message.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "records": { "read": "threadId", "write": "author" }
}
```

`read` is which records a caller sees, and `write` which they may change (`update` and
`delete` apart, where they differ). Each is `"all"`, or the name of one field of the
record: one the server fills with who created it, a required list of text that names the
callers it is for, or, for `read` only and one step only, a field a client writes that
points at another record (`x-formation-references`), which gives the record to whoever is
given that one.
`records` only narrows what `access` opens. A caller is known by their subject and nothing
else.

What a service generated with it answers:

- A record that is not a caller's to read is a record there is not. It is in no list, on
  no page after a cursor, in no total and in no CSV, whatever the list is narrowed or
  ordered by, and a read, a replace, a revise and a delete of it are the `404` of a key
  nobody has, in the same words and whatever `If-Match` they carry. Never a `403`.
- A write that names such a record, in a field that points at one, is the `422` of a write
  that names nothing, one record at a time or in a file. A replace or a revise that leaves
  such a field as the record has it is not asked about it again: a caller who has lost
  sight of what a record of theirs points at can still change the rest of it.
- A record a caller is given and may not change is a `403`, or the `404` where `access`
  would not have let them read it.
- A create writes its caller into the field marked for it, whatever the body says, and
  puts them in the list `read` names where the body did not (a `422` at that field if
  that is more than the list may hold).
- A replace or a revise that would take its writer out of the list `read` names, or point
  a record whose `read` goes through another at a different one, is a `422` at that field.
- A caller whose subject storage would not hand back as it is (empty, over 512
  characters, with U+0000 or half a surrogate pair in it, or beginning with U+FEFF, which
  the embedded Postgres reads as the mark of a byte order and leaves out) is a `403`
  wherever a rule would look for them.

How it is kept. A repository method that reads or writes a record takes the caller's
subject first, and the repository of a resource with a rule has no `update`: every write
is a `revise`, which is shown the record as it is held. Where a rule says whose a record
is to delete, `remove` takes `parting` as a required argument, and `removed` carries the
`leave` that `parting` answered with (`<Name>Leave`, a type only the handlers make a
value of). A repository of a project's own whose remove answers `removed` and never
asked has nothing to answer with, and does not compile; one that calls `parting` passes
on `parted.leave`. That is all the compiler holds: asking about the record as it is
held, before anything is deleted, deleting only the version shown, deleting nothing
where the answer is anything but `removed`, and answering with the leave given for that
record remain the repository's to get right. In Postgres the rule is a clause
of every statement over the resource's rows, the count and the writes included, with the
subject in a parameter of its own; in memory it is the same test, and a field that names
a record not every caller is given asks the repository that holds that record
(`seen`, wired by the app module). The app module publishes the rules as the config spells
them (`records`), the OpenAPI document says of a `404` that it is one answer for a record
that is not the caller's and one there is not, and the generated client can reply
`forbidden` from each method that has to know who is calling: every method where `read`
is not `"all"`, and otherwise a create that signs its caller, a create or an update
where a field a client writes points at a hidden record, and an update or a delete with
a rule of its own (so not a list or a read under `"read": "all"`). A resource with no `records`,
or with `"all"` said for each, and no field marked for the caller is generated as it was,
byte for byte; a project's `src/app.ts` gains the `records` export, empty.

A created project's tests hold it, for every resource with a rule that a record can be
created in through the API: two callers and a record that is one's, with each answer the
other gets held equal to the answer for a record that does not exist; and where an update
and a delete go by different rules, a caller who passes one of the two, where one can be
found, held to exactly that one. A resource with a rule that is only listed and read, or
that publishes no example, is asked nothing, and the run counts it as skipped, naming it
under `vitest run --reporter verbose`: green tests say nothing of its records. A resource
keyed by a field its client writes is asked less, and skipped by name the same way: its
example is one record, so the two cases that make several are left out (the two rules
told apart, and who a record says made it). They are in `test/app.test.ts`, which `sync` does not
rewrite: a project created earlier gets the rules kept and not these tests of them, until
that file is brought up to a newly created project's.

What stops a sync, each with `project/records-unusable` at the rule it is about: `records`
in a project with no `auth`; `read`, or a rule for a write the resource has, left unsaid;
a field that is not there, is nested, may be blank or is none of the three kinds; text a
client sends; a list or a reference that is read-only (no request fills it); a list whose
items' own rules would refuse some caller's name; `"all"` in a resource with a field of
that name a rule could have meant; a write rule that goes through another record; a
`read` that goes through to records that are everybody's, through two records, or to a
resource whose own rule is refused; a rule over an operation open to `"anyone"`, and a
create or an update open to `"anyone"` where a field a client writes points at hidden
records (a read-only one does not count: no caller names a record in it); records that
are not everybody's under a key a client chooses or a whole-number key; a resource that
points at such records and states no `records` of its own (the sentence offers the field
as `read` only where the field can be the rule; `access` is held after); and `access` that is wider than the hidden
records it reaches. Whether a caller is given the record a field points at is asked of
that record's `records` and never of its `access`, so reading, listing or deleting a
resource whose `read` goes through another, and creating or updating one whose field
names a hidden record, have to be open to nobody that reading the other is not open to.
Where the resource reached has no `read` and no `list` at all, nothing says who may be
told of one of its records, and that is refused too.

What it warns of, with the same code: a field that holds the key of a hidden record and
is not what `read` goes through. Whoever is given the record is shown that key (under
`"read": "all"`, every caller), and so learns that a record with it is there.

What it does not do: keep a record a caller is given from showing the keys it holds, of
records they are not given too; hand out copies from the in-memory repository, which
gives the record it holds; tell two issuers that vouch for one subject apart; say anything to a
cache (no `Cache-Control`); hold a hidden record and a missing one to the same time to
answer; keep a delete of a record others point at from saying what points (`409`); or
draw the pages of a full-stack app by a rule: buttons are drawn by `access` alone, and a
write a rule refuses is the `403` the page reports.
`"api": "axum"` refuses both the key and the keyword, in a sentence, until the Rust output
keeps them.

The JSON Schema of `formation.config.json` describes the new key.

Five more names are refused for a resource (`resource/name-reserved`), since the generated
modules now mean something by them: `RecordRule`, `ReturnType`, `SEEN`, `TAKEN`, and
`Reflect`, which a schema with a field named as something every object inherits already
leaned on.
