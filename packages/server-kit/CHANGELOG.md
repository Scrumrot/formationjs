# @formationjs/server-kit

## 0.5.0

### Minor Changes

- decbf05: `"data"` under `"web"` in `formation.config.json` is a known key: what the generated pages keep answers in, one cache for a caller. Nothing can be asked for with it yet. The registry names two libraries, `tanstack-query` and `redux-toolkit`, and both are on its roadmap, so a config that names either is refused at `web.data` and nothing is written. A project with no `"data"` is written exactly as it was.

  What is behind the key is built: a module of hooks for each resource (`queries.ts`) that its two pages read and write through, a module beside the pages (`data.tsx`) that holds one cache for whoever is looking, and the pages drawn under it. None of it is reached from a config until a library is let through, and no package is installed.

  A client's adapter can now name the update's second method (`revised`), so that whatever has to know every method that writes can.

- 3d8b4cc: GraphQL, the first step: a project's resources as a GraphQL schema, as text. `graphSchemaOf` and `graphSchemaText` in `@formationjs/server-kit` make the schema document for a project's resources. It reads only: one record, a list with the filters, the sort and the cursor the routes give it, and the record a reference points at. Where a list has a cursor under some sorts and none under others, `next`, `after` and `sort` say which. Nothing serves it yet and nothing is installed for it.

  What GraphQL cannot say is left out and reported as a warning, never approximated: a field whose name is no GraphQL name, a value that may be one of several shapes, a file. A choice is an `enum` only where every option is a GraphQL name, and its plain type otherwise, with the options in its description. A whole number is `Int` only where its stated bounds fit 32 bits. Two resources whose names would meet in the schema are an error (`graphql/name-taken`).

  A list in the FormIR now says where its schema lets an item be null: `nullableItems` on a shape of kind `array`, set by the JSON Schema reader, which a Zod module is read through too (`z.array(z.string().nullable())`). Nothing generated before this changes for it. The GraphQL schema reads it, so that such a list is `[String]` and every other is `[String!]`.

  `formation.config.json` has a new key under `server`: `"graphql"`. It takes `"none"`, which is what leaving it out means, and a project that says it is written exactly the files it was. `"graph"` and `"subgraph"` are named in the registry as planned and are refused until they are built.

- 77e2326: A list is read on from a cursor.

  A list was paged by `offset` alone. A record created or deleted between two pages moved
  every record after it, and the next page showed one twice or left one out. Now a page
  says where the one after it starts:

  - A page is `{ items, total, next? }`. `next` is a cursor, there exactly when at least one
    record follows the page in the order the list is in.
  - `GET /<plural>?after=<cursor>` answers the records that follow that place, in the `sort`
    asked for or the list's own order. `limit` works as before, and `total` still counts
    everything the filters leave.
  - Read from `next` to `next`, a list shows once every record that was there when the
    reading began and is still there. A record written meanwhile may be shown or not. Under
    a `sort` by a field the write changes (`updatedAt`, on every write) it takes its new
    place, and is shown again or not at all.
  - Where a new record lands in the list's own order turns on whether records are stamped
    with the moment they were made (a read-only `createdAt`). Where they are, a new record
    is usually after the place reached and not always: two made in one millisecond come in
    the order of their keys, and Postgres stamps a record when its transaction began. To
    watch such a list for new records, read on from an earlier `next` and drop what was
    already seen, since a record can land just behind the last place. Where they are not,
    the list is in the order of its keys and a new record lands anywhere in it, so one may
    sort before any place a reader has kept and is never shown to it. Watch such a list by
    reading it again, or give the schema a `createdAt`. A stamp that is a day and not a
    moment leaves the records of one day in key order, and the same is so among them. The
    generated comments, the client's and the OpenAPI description of `after` say which of
    the three a list is.
  - Not every order has a cursor, and not every list. A cursor holds the key of the page's
    last record and what that record holds in the sort field, and has to fit a URL. So
    both have to be short: a uuid, a number, a date, or text the schema holds to a
    `maxLength` of 256 or fewer. A list sorted by text with no `maxLength`, or one over
    256, is read on by `offset` alone: a page of it says no `next` whether or not records
    follow, and `after` is a 422 that says
    `Cannot be given in this order, which is read on by offset`. Wherever an order has a
    cursor, a page with no `next` is the last. The OpenAPI description names the sorts
    that have none, and the client's `list` does not compile with `after` beside one.
  - A resource whose key is text with no `maxLength`, or one over 256, has no cursor in
    any order, its own included, since every cursor holds the key. Its pages have no
    `next`, `after` is always a 422, the OpenAPI description has neither, and the
    client's `list` takes no `after` and its page type has no `next`. Its list is read on
    by `offset`, as before this release. Give the key a `maxLength` of 256 or fewer to
    have a cursor. A key the server mints is a uuid, and always has one.
  - A cursor is good for the order it was made under. With another `sort`, with an `offset`
    beside it, or where it is not a cursor these routes made, the answer is a 422 at `after`.
  - A cursor is opaque and not signed. It names a place (the last record's key, and what that
    record holds in the field the list is sorted by) and grants nothing a filter could not
    ask for. Every value in one is held to what a record could hold before a repository sees
    it.
  - The client's `list` takes `after`, and the `page` of its `ok` reply has `next`. A list
    asked for as CSV reads `after` the same way and has nowhere to say `next`.
  - The same in Rust (`--api axum`), cursor for cursor: the two are held to the same answers.
  - The generated list page still pages by offset.

  For a repository of your own, in TypeScript: the list query has an optional `after`, a
  place typed `<Name>Place` (the key, and the fields an order reads), and the routes now ask
  for one record more than a page shows, to learn whether a page follows (not under a sort
  that has no cursor, where they ask for the page alone). Until a repository
  reads `after`, a list read by cursor starts over on every page. In Rust the page struct
  has a new `next`, which a repository of your own answers `None` before it compiles. The
  list query struct has a new `after` (an `Option<<Name>Place>`), and nothing makes a
  repository read it: until yours does, a list read by cursor starts over on every page
  there too, and the compiler does not say so. For a resource with no cursor the query
  has `after` all the same, for code that calls the repository itself, the routes never
  ask with it or for a record more than the page, and the page has no `next` in either
  language.

  What else changes for a project that regenerates:

  - A field named `after` no longer narrows a list, since the parameter is now the list's
    own.
  - A project created earlier has a `test/app.test.ts` (Rust: `tests/app.rs`) that asks a
    list for each value a record holds, and expects the record back or a refusal that says
    the field is no filter. A field named `after` is now refused as no cursor, and that
    test fails. Take the template's new test with `formation upgrade`: `sync` alone does
    not write it.
  - In Rust a resource's module now declares `<Name>Place`. A nested type that had that
    name (an object or a choice in a field called `place`, or the items of a list called
    `places`) is `<Name>Place2` after regenerating, so rename its uses.
  - A URL with two question marks before its query (`/orders??limit=1`) names a parameter
    `?limit`. The TypeScript routes read it as `limit`, and now refuse it with a 422 at
    `?limit`, as the Rust routes always did.

- 1db256a: A list can be followed: `"follow": true` on a resource entry.

  ```json
  { "schema": "schemas/message.json", "follow": true }
  ```

  The list's own address then also answers `Accept: text/event-stream`: the records it has,
  then each new one, on a connection that stays open. A new one is sent within about two
  seconds. Where the list keeps no record from anybody who may list it, one that the same
  process stored is usually sent within about a tenth of a second.
  `client.follow(query, onEvent, signal)` reads it with `fetch`. Every batch is read from the
  repository for the caller as they are at that moment, with `access` and `records` asked
  again, and is put on record first where reads are. Who is calling and `access` are asked
  once more when the batch has come, before it is put on record or sent: its statement waits
  for as long as the process is busy, and a token can run out in that time. A caller who may
  no longer by then is closed on with none of it sent. The three TypeScript frameworks send the
  same bytes. The OpenAPI document describes it.

  It sends new records only. It does not say that a record was changed or deleted, or that one
  stopped being the caller's. A write that takes more than 30 seconds to become visible can be
  missed, and a record can be sent again after a reconnect. It needs a required `createdAt`
  the server fills, as a date and time. A Rust API follows by turns (another note says how).
  With no `follow` a resource is written byte for byte as it was.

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

  A connection remembers each record it sent until that is 30 seconds old, up to 10,000 of
  them, and a process remembers at most 200,000 between all the connections of all its
  followed lists, and up to 400 more for each connection. One that finds no room left is still
  sent a page or two and then rests for half a minute, as one does at 10,000, and misses
  nothing for it. Where there is no room, a connection is sent a few hundred closely stamped
  records and then rests half a minute, again and again until it has read what there is: 150
  readers who opened a list of 8,000 such records together took up to a minute and a half,
  where one alone took under a second. New records come after those. Followers with no name
  share at most half of the room, so they cannot take what signed-in followers are given.
  Signed-in followers can still fill it between them, since a caller may have six connections
  to a list that remember 10,000 each. A share for each caller would be the next step where a
  deployment needs one, and is not built. Without that bound, followers who need no sign-in
  and one large import took a service past its memory: 200 followers of one list and 10,000
  records made at once held 241 MiB of heap, and 482 MiB with two such lists, where Node stops
  at 268 MiB in the 512 MiB a created project's container is given. With it they hold 45 MiB
  and 70 MiB, and each further list with 200 followers up to 24 MiB more. `following.room`, in
  the last argument of `createApp`, shares out another number. It is told whether a connection
  is somebody's, and one that does not read that keeps no half from followers with no name. A
  stream ends after a quarter of an hour whether or not anybody reads it, and holds nothing
  after that.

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

- cb44b84: A resource can say which of its records a caller is given, and not only who may ask.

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
  answer; or keep a delete of a record others point at from saying what points (`409`).
  `"api": "axum"` refuses both the key and the keyword, in a sentence, until the Rust output
  keeps them.

  The JSON Schema of `formation.config.json` describes the new key.

  Five more names are refused for a resource (`resource/name-reserved`), since the generated
  modules now mean something by them: `RecordRule`, `ReturnType`, `SEEN`, `TAKEN`, and
  `Reflect`, which a schema with a field named as something every object inherits already
  leaned on.

- 77e2326: A list is narrowed by a uuid.

  `GET /messages?threadId=<uuid>` was a 422: a uuid was sorted by and never filtered by, so
  "the messages of this thread" could not be asked. Now every top-level uuid field a client
  sends, the record's key apart, narrows a list by its exact value, as text and whole
  numbers do.

  - A uuid is the number it spells. It is found in capitals and in small letters alike, by
    the in-memory repositories and by Postgres, from TypeScript and from Rust.
  - A value that is no uuid is a 422 at that parameter (`Must be a uuid`), answered before
    any repository is asked. Postgres would have answered such a value with an error.
  - The client's `<Name>Filter` type has the field, and the OpenAPI description has the
    parameter, as `format: uuid`.
  - The generated list page has no control for it. A key is nothing a person types, and the
    control that picks a record by what it is called is not in the bar of filters yet.

  Regenerate a resource to get it. A repository of your own has one more optional member in
  its filter type to answer for.

  A project created earlier also takes the template's new test with `formation upgrade`,
  which `sync` alone does not write. Its `test/app.test.ts` (Rust: `tests/app.rs`) asks a
  list for a value that is no uuid and expects an empty list. A uuid field that now narrows
  a list answers that with a 422, so the old test fails for any resource that points at
  another.

- dce0c57: A project refuses a write that a page of another site had a browser send. It took one
  before, and this changes what a project answers, so read on before you sync.

  A page on any site can have a browser send a `POST` to an address it knows: a form, or
  `fetch` with `mode: "no-cors"`. The browser sends it with whatever it holds for that address.
  With `"auth": "client-certificate"` that is the person's certificate, so the request arrived
  as theirs, and the routes read its body as JSON whatever the request called it. A record was
  made. A page cannot send `Content-Type: application/json` to another site without asking
  first, and nothing here answers that asking, which is why the body came as `text/plain`.

  Two rules refuse it now, each enough by itself, in TypeScript and in Rust alike, whichever
  way a project asks who is calling.

  **The routes read a body only under its own type.** A `POST`, `PUT` or `PATCH` with a body is
  read as JSON only with `Content-Type: application/json` (any case, parameters such as
  `charset` allowed), and a list's import as CSV only with `text/csv`. Anything else is
  answered `415` before a byte of the body is read:

  ```json
  {
    "error": "unsupported_media_type",
    "message": "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json."
  }
  ```

  That is what a project refuses now that it took before:

  - a body with no `Content-Type` at all, which `curl -d` without `-H` does not send as JSON
    (it says `application/x-www-form-urlencoded`), and which a script may have left out;
  - `text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`;
  - a type that ends in `+json`, such as `application/merge-patch+json`. A `PATCH` here is
    taken as `application/json`.

  The generated client, the pages and the import already send `application/json` and
  `text/csv`, so an app made here is not changed by it. The OpenAPI document describes the
  `415` on every operation with a body. A request is still refused for who is calling (`401`,
  `403`) and for a record that is not there (`404`) before its type is asked.

  This rule is generated code. An existing project gains it with `formation sync`.

  **Where a browser's request arrives, a write from elsewhere is refused.** A request by any
  method but `GET`, `HEAD` and `OPTIONS` is answered `403`, with `"error": "cross_site"` and a
  sentence, where the browser says it comes from another site:

  - with `Sec-Fetch-Site`, only `same-origin` and `none` pass. `same-site` does not: a sibling
    under the same registered name is somebody else;
  - with no `Sec-Fetch-Site` and an `Origin`, the `Origin` has to be the host the request was
    addressed to (`Host`), under `http` or `https`;
  - with neither, it passes. A program that is no browser sends neither, and is not what this
    is about: `curl`, a script and another service go on as before.

  It is the rule Go's `http.CrossOriginProtection` keeps. No setting turns it off, and there is
  no list of other origins to let in: a page of another origin that is to write here calls
  from its own server, or is served from this origin. It is kept by what serves the app
  (`src/front.ts`, or `src/listen.rs` in a Rust project) and by the service's own listener
  (`src/listen.ts`, `src/listen.rs`), from one writing of it: `src/cross-site.ts`, or
  `src/cross_site.rs`. The two are held to one table of cases by their tests.

  This rule is in files a project is created with, which `formation sync` does not write.
  A project created before this has the first rule after a sync and not this one, until it is
  upgraded:

  ```bash
  npx @formationjs/cli@latest upgrade --dry-run    # what would change, and what would not
  npx @formationjs/cli@latest upgrade
  ```

  That adds `src/cross-site.ts` and its test (`src/cross_site.rs` and `tests/cross_site.rs`
  in a Rust project), and takes the listener and what serves the app with the rule in them
  (`src/listen.ts`, `src/front.ts`, `src/listen.rs`, `src/lib.rs`), merging where the
  project edited one.

  A resource can no longer be called `UNSUPPORTED`: the generated handlers now declare a
  constant of that name, and `formation add` refuses it as it refuses `Record`
  (`resource/name-reserved`).

  One test of an existing Rust project fails after a sync alone:
  `a_body_that_is_not_json_is_told_so` in `tests/app.rs` sends its broken body with no
  `Content-Type`, and is now answered `415` where it expects `400`. The upgrade brings the
  test as it is now. By hand, add `.header(header::CONTENT_TYPE, "application/json")` to its
  request. An existing TypeScript project's own tests pass after a sync as they are.

  The development server of a full-stack project gives no page of another origin leave to
  ask (`cors: false` in the created `vite.config.ts`). Left as Vite has it, a page on another
  port of the same machine could read the service's answers as whoever is developing. Nothing
  deployed was affected. A project that exists gets this by `formation upgrade`.

### Patch Changes

- fc723ef: Small things, each met while an app was being designed on formation.

  - **A page is told who is looking.** The `Viewer` a generated `pages.tsx` hands its pages
    has a `subject` beside its roles where somebody is signed in: the name the service knows
    them by, as `/whoami` answers it. An app created before this has to pass it on. Its
    `src/web/session.ts` stops compiling after the next `sync`, at the one place that makes a
    viewer: `{ kind: "signed-in", subject: caller.subject, roles: caller.roles }`.
  - **`npm run dev` outlives a `sync`.** In a new project with a TypeScript API, the
    development start applies pending migrations to the embedded database, whatever it holds,
    and starts again when a file arrives in `migrations/`. It names each file before it
    applies it, since one may delete data, and the watcher no longer clears the terminal
    when it starts again, so the names stay. It never applies one this way with `DATABASE_URL`
    set, and `npm start` never does. A project created earlier keeps its own `package.json`
    and `src/server.ts` until it is upgraded.
  - **"An InvoiceReading".** Diagnostics and generated comments put "an" before a name that
    begins with a vowel letter, and "a" before one said as "you" or "won" (User, Unit, URL).
    `article`, `withArticle` and `startingWithArticle` in
    `@formationjs/core` are the one place that decides it.
  - **A created project's README says what `"records"` is**, where it said there were no rules
    about records. A Rust project's says that it has none.
  - **The header of a generated file says what is so.** It said "This file is yours: edit it
    freely" over files that a run writes again and an edit stops. It says that now, and that
    code of your own goes in a file beside it. A migration, written once, keeps the old words.
    The next run changes the first lines of every generated file.
  - **A root `oneOf` or `anyOf` beside `properties` is reported** (`schema/unsupported-node`, a
    warning). It was left out with nothing said, and still is not generated. So are the
    `properties` and `required` stated beside a nested choice between objects, and a choice
    listed inside one of its alternatives.
  - **Quieter text is quieter under MUI 9.** A form's descriptions, "Not set" on a record and
    "Finding out who you are..." were drawn as dark as the text beside them: MUI 9 passes over
    `color="text.secondary"` on a `Typography`. It is written with `sx` now, which MUI 7
    reads the same.

- Updated dependencies [acff0ec]
- Updated dependencies [82c2bc5]
- Updated dependencies [3d8b4cc]
- Updated dependencies [acff0ec]
- Updated dependencies [66d3be2]
- Updated dependencies [77e2326]
- Updated dependencies [1db256a]
- Updated dependencies [acff0ec]
- Updated dependencies [cb44b84]
- Updated dependencies [aa8e72d]
- Updated dependencies [fc723ef]
- Updated dependencies [66d3be2]
- Updated dependencies [77e2326]
- Updated dependencies [dce0c57]
  - @formationjs/core@0.6.0
  - @formationjs/resource@0.5.0
  - @formationjs/schema-zod@0.2.5

## 0.4.2

### Patch Changes

- 2f7e774: Faults in generated servers, the TypeScript and the Rust one answering a request alike.

  - Rust and Postgres: a file of records (`POST` with `text/csv`) into a resource with a field
    whose name holds `$1` (`price$1`) read that field by a name no row has, and stored nothing
    or failed.
  - TypeScript: `If-Match` with a byte past ASCII beside a `*` (`\xa0*`) let the write go over
    any record. It names nothing, as in Rust, and the write is answered 412.
  - Both: `Accept: ;text/csv` was answered as CSV, the parameter taken for the type. An entry
    with nothing before its first semicolon names no type.

- 7ee5ab5: A request whose caller could not be found out is put on record, in every framework and in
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

## 0.4.1

### Patch Changes

- 05eb927: Faults in generated clients, pages and servers.

  - A resource that only deletes, pointed at by another, got a client that did not compile.
  - A label that is an optional field did not compile under `exactOptionalPropertyTypes`,
    which every template sets. A label that is empty, or only spaces, shows the key.
  - A pointing field with `format: "password"` is not asked about by the pages.
  - `AuditEntry` in `app.ts` has `created`, as the handlers write it.
  - Two resources whose names meet in the API's description (`Order` beside `OrderRow`, both
    filing `OrderRowIssue`) are refused at sync in TypeScript projects too, naming both. One
    overwrote the other. This is a new refusal: rename one of the two.
  - The client's CSV helpers: a file with LF line ends was counted as -1 rows, an empty
    `X-Total-Count` was read as 0, and `text/csvx` was taken for CSV.
  - A list is answered as CSV where `Accept` names `text/csv` and does not weigh JSON more.
    `application/json, text/csv;q=0.1` was answered CSV and is now answered JSON, in both
    languages. A comma inside a quoted parameter no longer ends its entry.
  - The memory repository stores a file of records whole or not at all, where the app's own
    code throws for one row.
  - `If-Match` with many tags works the record's version out once.

- Updated dependencies [558199a]
  - @formationjs/core@0.5.1
  - @formationjs/resource@0.4.1
  - @formationjs/schema-zod@0.2.4

## 0.4.0

### Minor Changes

- 6e372b3: A list is narrowed to the records whose text contains some. `GET /<plural>?<field>.contains=<text>`
  is offered for each of the client's own top-level fields of text, in schema order: not a
  choice, a date, a uuid or a secret, and not where a parameter the list already reads has
  that name. The letters A to Z match in either case and nothing else is folded or
  normalised, so the same records are found in memory and on Postgres, from TypeScript and
  from Rust; the asked text has to appear in the field's text as a run of its code points,
  and `%`, `_`, `\` and a quote are themselves. A record that holds nothing in the field is
  never found, empty text finds every record that holds some, and it narrows with the
  filters and ranges beside it. One given twice, one of a field that has none, one with a
  NUL in it, and text past 200 characters (`Must be at most 200 characters`) are answered 422.

  On Postgres it is `strpos` over `translate`, never `like`, `ilike` or `lower()`, and it
  reads every row the other filters leave: no index is made for it. `/openapi.json`
  describes each, the client's filter takes `"<field>.contains"` as it takes the ends of a
  range, a CSV of the list is narrowed the same way, and the list page's box of text asks
  for what a field contains where it asked for its exact value (a uuid's box still asks for
  the exact value).

### Patch Changes

- Updated dependencies [3eeb3ef]
- Updated dependencies [6e372b3]
  - @formationjs/core@0.5.0
  - @formationjs/resource@0.4.0
  - @formationjs/schema-zod@0.2.3

## 0.3.0

### Minor Changes

- 10609d3: A file of records is taken in. `POST /<plural>` with a `Content-Type` of `text/csv` (in
  any case, with any parameters) is a file of records to create, where the resource has a
  create, and is asked who is calling before a byte of it is read, as a create is. Any other
  `Content-Type` is a create read as JSON, as before, byte for byte.

  The file is UTF-8, with or without a byte order mark, and is read as RFC 4180: a row naming
  the columns, then a row for each record, ended by CR LF or LF, the last with or without
  one. A wholly empty line is skipped and still counted. Each column is a field a record is
  created with, named once: a file a list was answered with also has the columns the server
  writes itself, and is refused with their names until they are taken out, so that it is
  not stored a second time. A first row is kept to as many cells as there are such fields
  and a hundred more, and the rest are counted as issues without being read. An empty unquoted cell is the field left out where it may be, and
  null where it may not; `""` is empty text. A text cell is its text, with one `'` taken off
  where the way out put it before a formula, so what a list wrote of a field is read back as
  it was. A number is read as JSON reads one, a whole number has to be whole, true and
  false are in any case, and a group or a list is its JSON, held to the bounds a body is. A
  field that may hold text or something else is read as JSON too, so text in one is written
  as JSON, in quotes, which is how the way out writes it. A row whose cells are more bytes together
  than a create's body may be (`MAX_BODY_BYTES`) is an issue of that row: a file is many
  records, and not a way to store one fifty times the size.
  Every record is then held to the create's validator and checks, and its references are
  looked up. All of them are stored or none: in Postgres in one statement, in memory with
  nothing kept until every one has passed. A key that is taken, or that a row before it in
  the file has, and a record that points at nothing, are issues of their rows. So is one
  that points at another record of the same file, which is not stored when it is looked
  for; a record may point at itself.

  The answer is a 201 with `{ "created": n }` and no `Location`. A file that is not UTF-8, or
  has a quote that never closes or text after a closing one, is a 400 with the `row` it
  stopped on. Past 5 MiB (`MAX_CSV_BYTES`) it is a 413, and past 10,000 records a 422 that
  stores nothing. Anything else is a 422 whose issues each carry the `row` they are on (the
  first row is 1), the first 100 of them, with how many there are in `total`. The Rust
  service answers every file with the same bytes. A file taken in is put on record as one
  create, with no key and the number it stored (`created`). The OpenAPI description of a
  create has a `text/csv` body beside the JSON one, and its 201, 400 and 422 the file's
  answers.

  The client has `createFromCsv(csv)`: it sends `text/csv; charset=utf-8` and replies `ok`
  with `created`, `invalid` with `issues` and `total`, `malformed` with `row`, `too_large`,
  or what `create` is refused with by who may call it. The list page has no Import button
  yet. Created projects test that the file every list is answered as goes back in, the server's
  columns taken out, as it was,
  and that a file with one bad row stores nothing and names that row, in memory and on
  Postgres, in TypeScript and in Rust.

  What changes for code written against the generated output: a repository has `createAll`
  (Rust: `create_all`) where it has `create`, and the handlers have `createFromCsv` (Rust:
  `create_from_csv`) and an answer for a file taken in. A Location is now read off an answer
  that has one (`"location" in answer`) and not off a 201. The Rust `AuditEntry` has
  `created: Option<usize>`, so a project that writes an entry itself adds `created: None`. A
  resource can no longer be called `CsvCell`, `CsvRow` or `CsvReading`, which the handlers
  module now declares.

- d98be49: A list is also a CSV file. `GET /<plural>` with an `Accept` that names `text/csv` (in any
  case, with any parameters, and not with `q=0`) is answered with the same records as CSV:
  narrowed, sorted and refused by the same code, with `offset` as before and a `limit` of up
  to 10,000, which is also its default. Any other `Accept`, `*/*` among them, is answered
  JSON as before. The answer is `text/csv; charset=utf-8` with `Content-Disposition:
attachment; filename="<plural>.csv"` and the list's total in `X-Total-Count`, and every
  list answer now carries `Vary: Accept`. What serves a full-stack project's app hands
  `Accept` on to the service (`SENT_ON`, in `src/front.ts`), which it did not before: a
  project created earlier takes that with `formation upgrade`, or by adding `accept` to
  `API_FORWARD_HEADERS`, and until it does its Export button is answered JSON and says so.

  The file starts with a UTF-8 byte order mark, then a header row of the record's top-level
  fields, and every row ends with CR LF. Null or nothing is an empty cell and empty text is
  `""`. Numbers and true or false are written as the JSON writes them, and a group or a list
  is its JSON text. So is text in a field that may hold text or something else (one of
  several types, or of none that is said): it is written as JSON, in quotes, which is how a
  file taken in reads such a field. Text is quoted where it holds a quote, a comma or a line break, starts or
  ends with a space, or is empty. Text that starts with `=`, `+`, `-`, `@`, a tab or a
  carriage return has a `'` put before it and is quoted, so that a spreadsheet does not run
  it. So has text with quotes of its own before one of those (`'=1` is written `''=1`), so
  that taking one quote off a guarded cell gives back what was written. Hono, Express, Fastify and axum write the same bytes; the Rust service writes numbers
  as JavaScript does (`12`, not `12.0`). The OpenAPI description of a list's 200 has
  `text/csv` beside `application/json`, and its two headers.

  The client has `listCsv(query?)` beside `list`: it takes what `list` takes, sends
  `Accept: text/csv`, and replies `ok` with `csv`, `rows` and `total`, or the failures `list`
  has. The generated list page has an Export button beside New that asks for the list as it
  is narrowed and sorted, from its start and with no `limit`, and hands the browser the file
  to save. Where the file holds fewer records than the list has, the page says so with the
  numbers. Created projects test the CSV of every resource that can be listed, beside its
  JSON list, in memory and on Postgres, in TypeScript and in Rust.

  What changes for code written against the generated output: a handlers module's `list`
  takes `accept` (the request's `Accept`, or `undefined`) after the URL, and before `arrived`
  where reads are put on record; the Rust `handlers::list` takes `accept: Option<&str>` after
  the query. Its answer type has a variant for the file. A list page's hook returns
  `exportList` where the client can ask for CSV, and the binding's `can` has `export`. A resource
  can no longer be called `FORMULA` or `UNQUOTED`, which the handlers module now declares.

- d090ff2: The generated list page has an Import button. It is drawn beside Export, as Export is,
  where the resource's client has `createFromCsv` and the page can create, and is left out
  for whoever `may.create` says may not, as New is. It opens the browser's own file picker
  (one file, `.csv` or `text/csv`) and sends the file picked to the create as it is: its
  bytes, so that a file that is not UTF-8 is refused at the row it stops being so, and not
  stored with stand-in characters. A file past 5 MiB is not sent, and the page says it can
  be sent in parts. While a file is on its way the button is disabled and says
  `Importing...`, and a second pick sends nothing. The same file picked twice is sent twice.

  What came of it is said over the list, where the problem banner is, until it is dismissed
  or another file is picked: how many records were stored (`Stored 12 tasks.`), as a notice
  and not an error, with the list read again from its start as it is narrowed and sorted;
  or that nothing was stored, and why, as an alert: each issue by its row (the header is
  row 1), its column and its message, the first 10 of them and how many there are; the row
  where the file stops being CSV or UTF-8; or the size. Any other refusal is said as the
  page says it elsewhere. MUI draws it in an `Alert` with its close button, and shadcn/ui
  in its `Alert` with a Dismiss button. The created full-stack projects' own tests take a
  file in through the page and read the record in the list after, against the TypeScript
  service and the Rust one.

  What changes for code written against the generated output: the client's `createFromCsv`
  takes `string | Blob`, so a `File` is sent as its bytes. A client adapter's `calls` has
  `imported` beside `exported`. A list page's binding has `can.import`, and its hook
  returns `importFile`, `picker`, `picked`, `importing`, `imported` and `dismissImport`
  where it holds; `ListPageSite` has `import`, which a UI adapter of somebody else's draws
  or leaves out. A resource can no longer be called `Blob`, which the client now names.

- 282c6c6: A save no longer undoes somebody else's. Every answer that is one record carries its version as
  an `ETag`, and a `PUT`, `PATCH` or `DELETE` sent with it as `If-Match` writes only over that
  version: 412 `{ "error": "changed" }` where the record was written to since. The version is a
  tag made of the record as answered and is stored nowhere, so no table gains a column. The
  generated client hands it over beside the record (`reply.version`) and takes it back as the last
  argument of `update`, `revise` and `remove`, which can now reply `changed`. A generated list page
  reads the record as its form opens and sends that version with the save. In TypeScript and in
  Rust, which answer alike. A write that names no version goes over whatever is there, as before.

  What changes for code written against the generated output: a repository's `remove` returns
  `{ kind: "removed" | "missing" | ... }` where it returned a boolean, and takes an optional
  function that is asked first (Rust gains `remove_if` beside `remove`); the handlers' `update`,
  `revise` and `remove` take the `If-Match` they were sent before `arrived`; `update` and `remove`
  on the client can reply `conflict` and `changed`, which an exhaustive `switch` has to handle;
  and `BigInt`, `TextEncoder`, `ATTEMPTS` and `CHANGED` are no longer names a resource can have.
  What serves a full-stack app hands `If-Match` on to the service by default.

- 3f44c2d: One record can point at another. A field says which resource its value is the key of, with
  `"x-formation-references": "Customer"` on the property in JSON Schema or OpenAPI and the same
  key in a Zod `.meta()`. It is read in a project, where the other resource is known, and held
  there to that resource's key: `resource/reference-unusable` where the project has no such
  resource, the field holds another type, the field is the record's own key or is inside a nested
  value, or the schema was read alone by `formation resource`.

  The column has a foreign key (`on delete restrict`) and an index, and a migration drops foreign
  keys first and adds them last, so tables may point at each other. A create or a write whose
  field names no record is answered 422 at that field (`There is no customer with this key`). A
  delete of a record something still points at is answered 409
  `{ "error": "referenced", "by": { "resource", "field" } }`, which the client's `remove` replies
  as `referenced` and the description states. The in-memory repositories of a project keep the
  same rules, and a Rust service answers as a TypeScript one does. An example whose record has to
  point is published by the app module apart from the rest, as `linked` (`linked()` in Rust), each
  with the records it `needs` first, and a created project's tests make them. The form has no
  picker yet and a list shows the key: that half comes next.

  A key of a schema that starts `x-formation-` and that formation does not have now stops the run
  (`schema/keyword-unknown`), as does one said of something that is not a field or holding what is
  not a name (`schema/keyword-unusable`). Any other `x-` key is passed over as before.

  What changes for code written against the generated output: a TypeScript repository's `update`
  resolves `{ kind: "updated", record } | { kind: "missing" }` where it resolved the record or
  `undefined`, for every resource; a resource that points adds `dangling` to what `create`,
  `update` and `revise` come to, and one that is pointed at adds `referenced` to what `remove`
  does, in both languages. A Rust resource with no reference to or from it is written as it was.

### Patch Changes

- 3f44c2d: Three more edge cases, in the generated routes of both languages.

  `If-Match` is read as HTTP writes a list of tags, each in its quotes, or as `*` alone. It was cut
  at every comma, so the one tag `"a,*,b"` was read as holding a `*` and wrote over a record it did
  not name; `W/*` and a `*` beside a tag matched any record too. Each now names no version
  and is answered 412.

  A date-time in the last second of 9999 whose fraction is a whole second once it is kept to a
  millionth (`9999-12-31T23:59:59.9999995Z`) is refused with a 422. It was taken, stored as the
  year 10000, and spelled three ways by the two services and the database; the validator then
  refused the stored record on every later write.

  A Rust service reads a pattern that has JavaScript's `u` flag (one that uses `\p{…}`, say) a
  character at a time, as the TypeScript validator does. It was read by UTF-16 halves, so
  `^\p{L}.$` found no letter in a letter from outside the first sixty-five thousand characters.

- 79ac6ee: A third round of edge cases, each found by a reviewer and reproduced or read against the source
  before it was fixed.

  What a run writes and keeps:

  - A dead run's lock is cleared in place, by one run at a time, and is never moved: two runs that
    both found it dead could each take it away and both go on.
  - A file that differs from what would be written only in its line endings is left alone, so a
    checkout with `\r\n` no longer stops `formation upgrade` or is rewritten by every run.
  - `formation upgrade` takes the files it removed off the project's record.
  - An import from a folder whose name starts with a dot is written as a relative path, and not as
    the name of a package.
  - A layer's blocks file saved with a byte order mark is still read as blocks. It was taken for a
    whole README and replaced the base's.
  - `formation adopt` refuses `--db` where no routes are asked for, in place of dropping it without
    a word; refuses `--out` in `.formation`, as a config now is for `out`, `app` and `migrations`
    there; says where a folder further down than `src` is declared in words that are Rust; and reads
    a crate written a key to a line (`serde.features = ["derive"]`).
  - `formation create` holds a Rust project's `--name` to npm's rules only where the project has a
    `package.json` the name goes in.

  What is read from a schema:

  - A union's branches are not chosen by a property whose name no field can have (`"a.b"`): the
    validator written for it threw as its module loaded.
  - A file of one of several types (`z.file().mime([...])`) is read as a file.
  - A union with a word that is the empty text is not read as words beside a list.
  - An outside API's path with a `.` or `..` segment is not one a client is written for; a write
    whose body is not sent as JSON is passed over, and says so; and a list is paged only by
    parameters that are counted, so a `size` of `S`, `M` or `L` is no longer taken for a page size.
  - A pattern with a character outside the basic plane is not read with its two halves apart.
  - An example is not written out past 10,000 characters or 1,000 items, is on its step as the
    validator finds, and holds no text a table cannot.

  What is generated:

  - A field whose column would be the same as a long key's, once both are cut to 63 bytes, keeps
    apart from it.
  - A rename's recipe leaves the text a `CHECK` compares with as it was.
  - A form reads a record's date with no time as that day in the reader's own zone (it opened as the
    day before west of Greenwich), and writes a year below 1000 with four digits.
  - An optional section inside a section of one branch of a union is left out, while blank, in the
    branch that lets it be.
  - With formstand and TanStack Form, what a server or a rule of the union's own says at a union's
    path is shown beside its picker with a branch chosen. It was shown nowhere.
  - The printer looks a name up among a module's own imports, so a reference called `constructor`
    no longer stops it.
  - The warning about an input validator derived with `.omit()` says that a schema wrapped whole
    (`.readonly()`) has none.

- Updated dependencies [f63dfc9]
- Updated dependencies [10609d3]
- Updated dependencies [d98be49]
- Updated dependencies [79ac6ee]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [282c6c6]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/core@0.4.0
  - @formationjs/resource@0.3.0
  - @formationjs/schema-zod@0.2.2

## 0.2.0

### Minor Changes

- 607dc6f: `formation adopt` brings formation into an app it did not create. It reads what the app is
  built with, writes a config to match and generates into one folder of its own, changing no
  file that was there. Who may call the routes is asked for (`--auth`) and never assumed.

  `"imports": "js"` (or `"ts"`) under `server` ends relative imports in generated files, for a
  project checked with `"module": "NodeNext"` or run by Node unbuilt.

  The app module of a Fastify project exports `appRoutes`, its routes as a plugin, for an app of
  your own to register.

- dc3f418: A case per rule. Beside a resource's example is now a list of changes to it, each of which
  breaks one rule the schema states, and a created project's tests send every one and want a
  422 that names the field. In TypeScript and in Rust. A project made before this gains the
  list on its next `formation sync`, and its own test file is left as it is.
- 05ea831: A web side for an API that is somebody else's. A `client` asked for with no `api` calls the
  routes the schema's own OpenAPI document describes, and the run writes the client, the forms
  and the pages, and no server. It finds a record's routes by what they answer with, pages by
  the API's own parameters, and says which operations it cannot call and why
  (`schema/no-routes`, `schema/route-passed-over`).

### Patch Changes

- a5d1f3f: Schemas at the edges of what a schema can say come out right, or are refused by name:

  - A pattern that names characters (`\p{L}`, `\u{…}`) is asked with the `u` flag it needs. Text
    held to several patterns is held to all of them, and Zod's `startsWith`, `endsWith` and
    other text checks reach what is generated in Rust.
  - Names that fold to one no longer meet: two emoji columns, `ID` beside an added `id` in Rust,
    a tenth list in one form, a resource beside the page of another's record, and two resources
    in one table.
  - An optional section with a default inside it can be left blank. Its defaults are no longer
    filled in before anybody has touched it.
  - A section that one branch of a union requires and another does not is asked of the branch
    that is chosen.
  - What a server said of a field stays until that field is edited (TanStack Form), and what was
    said of no choice goes once there is one (formstand).
  - A date that cannot be read is shown as it is stored, where it took the page with it. One a
    `z.coerce.date()` makes outside the years 1 to 9999 is a 422.
  - A union is told apart only by a property its branches really pin, options keep their own
    `x-enumNames` beside a null, `const: true` says that nothing checks it, and YAML that holds
    itself is refused with where.
  - An authored schema whose export is named as something generated is (`z`, `ProfileForm`) is
    known by another name in the generated folder.
  - A template cannot put a project's web side outside the project.
  - A Rust project's test of a database without pgAudit no longer fails now and then, when
    another test is migrating at the same moment.

- Updated dependencies [e526a69]
- Updated dependencies [607dc6f]
- Updated dependencies [dc3f418]
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
- Updated dependencies [47bd65e]
  - @formationjs/core@0.3.0
  - @formationjs/resource@0.2.0
  - @formationjs/schema-zod@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/core@0.2.0
  - @formationjs/schema-zod@0.2.0
  - @formationjs/resource@0.1.1

## 0.1.0

### Minor Changes

- 732f418: The first release. `formation generate` writes a typed React form from a Zod schema, a JSON
  Schema or an OpenAPI document, for zustand, formstand, react-hook-form or TanStack Form,
  with Material UI or shadcn/ui.
  `formation resource` writes an entity's server side: validator, repository contract with an
  in-memory and a Postgres implementation, routes for Hono or Express, a table, a typed
  fetch client, and an example record made from the schema that a project's tests write with.
  A list is narrowed by a query parameter named for a field (`?status=open`), to the records
  that hold exactly that value, alike in memory and in Postgres; a parameter that is not a
  filter is answered 422, and the client's `list` takes a typed `filter`.
  A list is put in order by `?sort=<field>`, or `?sort=-<field>` for the largest first: one
  field, ties by key, a record that holds nothing in it last, and the same order in memory
  and in Postgres; the client's `list` takes a typed `sort`.
  A list is narrowed to a range of a number or a date by `?<field>.from=` and
  `?<field>.to=`: both ends in the range, a record that holds nothing there in none, and the
  same records in memory and in Postgres; the client's `filter` takes the two ends.
  `PATCH` replaces the fields a body names and keeps the rest, and two sent to one record at
  the same moment are applied one after the other; the client has it as `revise`.
  `formation resource --api axum` writes the same resource in Rust, for axum, from a schema
  document: the same API, body for body, with a repository trait implemented in memory and,
  with `--db postgres`, on the same table with sqlx.
  `formation create`, `add` and `sync` make and maintain a whole project from a config file,
  in TypeScript or, with `--template rust-service`, as a Rust crate.
  A created service puts every attempt to change a record on record, as a line of JSON, and
  each entry says which request it was and where it came from, the same in TypeScript and in
  Rust: an id the service made (`request`, also the answer's `X-Request-Id`), the address at
  the other end of the connection (`peer`, never read from a header), and, kept apart as what
  a header said (`claimed`), an id something in front gave the request and the addresses its
  `X-Forwarded-For` ends with. That header is read from its end, where a proxy writes, and at
  most five are kept, each as it was written, so what a caller sends ahead of a proxy's
  address cannot take it off the record, whatever bytes it is. A list's entry says how many records it handed over.
  A created service encrypts what it sends its database whenever the database offers TLS,
  with a post-quantum key exchange (X25519MLKEM768) by default where both ends can.
  A created project has Kubernetes manifests (`deploy/kubernetes`): a kustomize base and
  an overlay for a cluster on one machine, deployed with four `kubectl` lines.
  On a cluster a server goes on answering for `DRAIN_SECONDS` after it is told to stop, so
  that a rollout refuses no request. Going back a version is the earlier tag deployed
  again: the earlier server starts on the later tables and says which migrations it does not
  hold. A PodDisruptionBudget keeps a machine being emptied from taking both servers at once,
  and no pod is handed a token for the cluster's API.
  It also has Terraform for AWS (`deploy/terraform/aws`: a VPC, EKS, RDS for PostgreSQL and
  ECR) and the overlay that deploys onto it (`deploy/kubernetes/aws`).
  `--template` also takes the directory of a template of your own (`./templates/api`): a
  `formation.template.json` beside a `base` directory and a directory per choice.
  `formation describe`, `--json` and `@formationjs/mcp` make all of it callable by a coding agent.
  `formation suggest` asks TypeSafe's Jev what a schema's names mean that its keywords do not
  say (a plural, a key, a stamp, a text that is several lines or a secret) and prints each as a
  flag to pass or a keyword to write. It is the one command that uses a network, it writes
  nothing, and no other command reads what it says.

### Patch Changes

- Updated dependencies [732f418]
  - @formationjs/core@0.1.0
  - @formationjs/resource@0.1.0
  - @formationjs/schema-zod@0.1.0
