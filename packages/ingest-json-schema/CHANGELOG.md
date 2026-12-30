# @formationjs/ingest-json-schema

## 0.6.2

### Patch Changes

- aa36c8f: A field that holds another record's key (`x-formation-references`) is labelled by the record where its schema gives it no title: `roomId` is "Room", and no longer "Room Id". The picker drawn for it shows the room by what it is known by, so the label was the one place the key showed, in the form, the filter and the list's heading. A `title` in the schema is kept as written, and a field that points at no record keeps its `Id`.

  `schema/blank-allowed` is not said of a field no client sends: one that is `readOnly`, or that the service writes the caller into (`x-formation-caller`). No form holds such a field, so none leaves it blank, and the note was printed on every run of a project that keeps who wrote a record.

- Updated dependencies [aa36c8f]
- Updated dependencies [9fb9ced]
- Updated dependencies [2d6f05a]
- Updated dependencies [0bb932b]
- Updated dependencies [f51710b]
- Updated dependencies [72814b8]
  - @formationjs/core@0.7.2

## 0.6.1

### Patch Changes

- d646591: A project begun with `formation create --resources` has a README that is right for the names its schemas and the project really have.

  The README's examples were changed from the template's task to your resource one rule after another, over the finished text. So a `SubTask` was read at `/sub-sub tasks`, a project called `tasks-api` had `kubectl` commands for `tickets-api`, and a field or a schema's file called `tasks` was renamed. The template's own text is now read once, before any name is in it, and what is put in is not read again. An upgrade writes the same text.

  The page the README gives whole compiles for a resource called `Case`, `Return` or `Class`: it keeps `records` and calls one `record`. The example of a `"layout"` is one `formation sync` accepts: a list, a nested value or a secret is not among the columns, and the state of a record with moves is not in the form.

  **A schema with no `title` is named after its file.** It became a resource called `Generated`, with nothing said. `purchase-order.json` now gives a `PurchaseOrder`, the run says so (`project/resource-named`), and the name is in the config and in the entry the README shows. The file's name is read as a title is: a `Schema` at its end is left off and a `Form` is kept, so `order.schema.json` is an `Order` and `consent-form.json` a `ConsentForm`. A file whose name says nothing either (`2024.json`) is refused, and told to give the schema a `title`. A title that loses letters outside A to Z is said too. `titleOf` in `@formationjs/ingest-json-schema` gives the title a schema is named by: its own, or that of what it refers to.

  Where a schema is refused for its name, its plural or its key, the refusal said to use `--name` or `--key`. `create` has no such flags for one resource, and its `--name` is the package's. It now says what can be done: change the schema, or create without it and `add` it afterwards.

  A flag that takes a list and is given twice keeps both, in every command. `--resources a.json --resources b.json` dropped the first.

  The first of the next steps quotes a directory with a space in it. `--template rust-service --api axum` is taken, as naming a template's one UI kit is, and any other `--api` there is told what to do. The same goes for `--api` and `--auth` with a template of your own that leaves them shut.

  The README of a TypeScript project shows the whole call of `createApp` where it says to pass `managed`: whoever copied it lost `identify` and `leaving`. It no longer calls `test/auth.test.ts` a file of a project created without `--auth oidc`. The comments of the generated module of pages give the path of the app's own first page.

- c881c62: `npm run dev` applies no migration that deletes data, whatever its comments say. It went by the `DESTROYS DATA` lines alone, so a file saved with those lines out and the drop still in was applied. It now reads the statements too: one that drops a table or a column, truncates or deletes rows waits for `npm run migrate`. A migration written by hand that writes over data in another way waits when a line of it starts `-- DESTROYS DATA`, in capitals or not. The files it asks about are the ones it then applies, where the folder used to be read a second time. For a renamed field the notice says to take those lines out last, since a file with neither them nor the drop is applied as it is. This is in projects created from 0.8.1 on.

  A service written in Rust answers a request with two `Content-Type` lines 415 and does not read its body, as the TypeScript services have since 0.8.0. It believed the first line.

  With `"graphql"` set, a project where no resource has a `read`, or none has a `list`, compiles. Its `graph.ts` ran and did not pass the project's own typecheck.

  A text column that becomes a number refuses a stored `NaN` or `Infinity`, in every spelling Postgres reads as one. No request can store either, and a migration let them through.

  `x-formation-moves` refuses a misspelt word whose list is empty (`"aproved": []`), and in Zod a `Map`, a function, a key that is a symbol, or a word whose list is `undefined`. A function or a symbol under another keyword of formation's is refused too. Each was dropped without a word.

  `sync` notes a `graphql` package that is listed under `devDependencies` only, since a created service's image is installed without those.

  The READMEs no longer promise the line of every migration that fails. It is there where Postgres says where.

- d6001f3: A resource may have a name the generated code uses for something else.

  - A `Task List` beside a `Task`, or an `Order Details` beside an `Order`, gave a `src/web/pages.tsx` that imported a name and declared it, and did not compile. The page of the first is now `TaskListAppPage` in that file.
  - With a `Create Order` beside an `Order`, a page in that file whose records point at both called the client of the first `createOrderClient`, which is what makes the client of the second, and the file did not compile. The first's is now `createOrderAppClient` there.
  - A resource called `Refusal` in a TypeScript project gave repositories in which that was also the name of a type parameter, for what a write is refused with, and they did not compile. The parameter is now `Refused` there.
  - A resource called `Graph` in a project that answers GraphQL gave an app module that imported `createGraphRoutes` twice. The graph's is now imported there as `createRoutesForGraph`.
  - A resource called `Query` with `"data": "tanstack-query"` gave a `queries.ts` that imported `QueryClient` twice. The library's is now `AppCache` there.
  - A form called `Field` with react-hook-form declared a `FieldValues` beside the library's. The library's is now `HookFormFieldValues` there.
  - A form called `Of` with formstand, where it is given some of its fields, had a hook that declared an `ofForm` of its own and read that in place of the form. The hook's is now `ofTheForm`.
  - A Zod schema exported as `profileForm` made a form whose module, with formstand, react-hook-form or TanStack Form, imported that name and declared it. The form's folder now has the schema as `profileSchema`, as it has for one exported as `Profile`. **With Zustand too**, where it was `profileForm` and did compile: change the import where you take the schema from the form's folder.

  Otherwise what a generated folder exports is called what it was, and a project with none of these names is written as it was.

  **A resource whose schema's name ends in `Form` keeps the word.** A schema titled `Consent Form` became the resource `Consent`, with nothing said, a field could not point at it by its title, and `"name": "ConsentForm"` was not taken. It is now `ConsentForm`, at `/consent-forms`, in a table of its own. A name given with `--name` or `"name"` is taken whole, one that ends in `Schema` too. A title that ends in `Schema` is still read without it, and a field may point at such a resource by the title. `formation generate` names a form as it did. For a table called `form_schemas`, whose schema would be read as a `Form`, `formation schemas` prints the `--name` to add it with.

  **If you have such a resource, say in its entry in `formation.config.json` which name you mean.** `"name": "Consent"` leaves everything as it is. `"plural": "ConsentForms"` has a new folder, path and table made and the old ones removed, with every row in the old table. Until the entry says one of them, `formation sync`, `formation add` and `formation upgrade` stop with `project/config-invalid` at the entry, and write nothing: nothing is renamed, and no table is dropped, because a newer formation read the same config. That is so where the project keeps migrations and where it keeps none.

  **It is asked once.** From 0.8.1 a run that goes through writes in `.formation/manifest.json` what it called each resource (`resources`), so the record of every project gains that list at its next run: commit it as before. A project whose record has the list is not stopped. A name that changes there was changed by you, and the migration warns of the table as it does for any rename. In a project whose record has no list yet, a run also stops where it finds a `Consent` and a `Consent Form` and the project has one folder or table for the two: until 0.8.1 they had one name, so one of them is new, and nothing says which. If the new one were the `Consent`, it would take the table the other one's rows are in, with no table dropped to warn of. The message says what to write for each case.

- Updated dependencies [d646591]
- Updated dependencies [c881c62]
- Updated dependencies [d6001f3]
- Updated dependencies [70e0977]
  - @formationjs/core@0.7.1

## 0.6.0

### Minor Changes

- 674ae71: A record's state, and the moves between its words, from 0.8.0, with a TypeScript API. The page's buttons are a change of their own, beside this one.

  `"x-formation-moves"` on a top-level field that is a closed set of text with a default says which word may follow which: `{ "draft": ["submitted"], "submitted": ["approved", "rejected"], "rejected": ["draft"] }`, in JSON Schema and OpenAPI, or the same key in a Zod `.meta()`. A word with no entry or an empty list has no move out of it. Staying is always allowed and never listed. The default is the word a record starts as.

  What the routes then hold, whether or not the project asks who is calling:

  - A create stores the word a record starts as. One that names another word is a 422 with one issue at the field (`A new record starts as "draft"`): from a body, from each row of a CSV file, and from an agent's tool.
  - A `PUT` and a `PATCH` change the word only by a listed move. Any other is a 409, `{ "error": "not_a_move", "field", "from", "moves" }`: the word the record holds and the words the schema lists after it, whoever asks. A stored word the schema does not know has no moves.
  - Where a resource has moves, a `PUT` is always shown the stored record, with `If-Match` or without: no replace goes by a key alone. A `PUT` that leaves the field out asks for its default, which is a move like any other. A `PATCH` that leaves it out does not change it.
  - A `PATCH` asks, inside the change a repository is handed and in order: whose the record is, the version, the body, the move, what storage could not hold. A `PUT` checks its body and what storage could not hold before it asks for the record, as before, and inside the change asks whose the record is, the version and the move. A caller the record is not theirs to change, or whose version is stale, learns nothing from a 409. A write that loses a race is asked again.

  Who may make a move is the config's: `"moves"` on a resource's entry, `{ "approved": ["approver"] }`, a grant by the word moved to, asked besides the update's and only of a move that is listed. A refusal is a 401 or a 403. The roles named count among the project's `roles`. `formation add --like` copies the key.

  Refused, with nothing written: `resource/moves-unusable` at the field, for a field that is not a closed set of text, may be null, has no default among its words, is read-only, nested in an object or filled with who is calling, for a key or a listed word that is not one of the field's, for a word that lists itself or lists one twice, and for a second field with the keyword (the keyword on a list's items, on one alternative of several or on the schema itself is `schema/keyword-unusable`, and a closed set of words named as the key is `resource/key-unusable`); `project/moves-unusable` at the grant, with no `auth`, on a resource with no such field or no `update`, for a word no move leads to, and for a grant that asks who is calling where `update` is open to `"anyone"`. The Rust API refuses a resource with the keyword (`emit/capability-unsupported`).

  The client's `update` and `revise` gain `forbidden` where a move asks a list of roles, and the reply `{ kind: "not_a_move", field, from, moves }`, read narrowly from the 409's body: anything that is not exactly that, for that field, with that field's words, is `conflict` as before. `outcomeOf` says one sentence for it. The OpenAPI document describes both bodies of the 409. The app module exports `moves` where some resource has one, and a created project's `test/app.test.ts` is made of it.

  A resource with no such field is generated as the files it was, byte for byte, in every emitter.

  Two readings changed on the way. A Zod field's default is now what the validator makes of a missing value, and not what `.catch()` falls back to: under `.default("draft").catch("void")` it was read as `void`, which would have been the word a record starts as, and is the word a form opened on. And a keyword of formation's own said of the schema itself (`x-formation-references`, `x-formation-caller`, `x-formation-moves`) is refused for that, with advice to put it on the field, where the message spoke of a list.

  New in `@formationjs/core`: the type `FieldMove`, `moves` on a `FieldNode`, and the two diagnostic codes. New in `@formationjs/resource`: `Moves` and `moves` on a `Resource`, `movesFrom`, `movedTo`, `readMoves`, `resolveMoves`, `moveGrant`, and the types `MoveRules`, `MoveGrants`, `MovesReading` and `ResolvedMoves`. `rolesNamed` takes the grants on moves as a second argument. Changed in `@formationjs/server-kit`: `replaces(kept, resource)` takes the resource, and is false where it has moves; `Guard` and `Mounted` gain `moves`; `inComment` is exported, which writes a schema's text so that it cannot end the generated comment it is shown in. `ResourceEntry` in `@formationjs/project` gains `moves`, and the schema of `formation.config.json` has the key.

  Not closed: the moves hold one field, so whoever may update a record may change its other fields in any state; a grant is by the word moved to and not by the pair; one field with moves a resource.

### Patch Changes

- 7e096f2: A template of your own is held to more before anybody creates from it, and a project created from one can be upgraded without being taken apart.

  **`formation upgrade` keeps what is the project's.** A file that `formation.config.json` lists as a resource's schema is never removed, also where the template no longer has it: the run says it was kept. It was removed before, with the resource still listed, and the project no longer synced. Where the template changed a schema in a way that does not go with the project's config, the run is refused before anything is written. A dry run says the same, where it used to say all was well.

  **A project's record says which template of your own it came from**, by the template's label. Its directory is not recorded, since that differs from one machine to the next, so `--template <directory>` is given each time, and a run without it says so. `--template` naming another template than the one on record is refused, as problem `usage`, before anything is planned. That is another label, another id, or one of formation's own for one of yours and the other way round. The new `--change-template` says it is meant, and the project goes by that template from then on. A template whose label changed needs it once too. A project created before this has no label on record, and its first upgrade writes it.

  The advice about `--from` gives the whole command for a template of your own, and says that the template has to be as it was when it wrote the project's files. An upgrade that changed nothing, or was a dry run, no longer ends in what to do next.

  **`formation check-template` finds what `create` stops at, and more:**

  - It formats every file, and names one that does not parse, with its layer. `create` says the same. It said such a file was generated, and a bug in formation.
  - A folder that is neither `base` nor an option the manifest lists (`auths/`) is an error, with the name it was likely meant to have. A folder of notes in a template has to move out of it, or begin with a dot.
  - A `node_modules` or a `.git` inside a layer is an error, where all of it went into every project.
  - A template with no `package.json` (or `Cargo.toml`) over the generated code is an error, with what one has to list.
  - A tsconfig under which relative imports end in `.js`, with a config that does not have them written so, is a warning. An `auth` choice that no layer has a file for is said.
  - A package that nothing lists is one finding, and not one for each file that imports it.

  The first three stop `create` and `upgrade` as well. A refusal about a template of your own calls it by its label, with the directory behind it.

  A required field with `x-formation-references` is no longer named among those that accept an empty string: no record has an empty key.

  `TEMPLATES.md` gained how a project is brought up to a changed template, what the generated code asks of a `tsconfig.json` and which packages of types it needs, and the rule about a write from another site, exactly.

- Updated dependencies [7e546f9]
- Updated dependencies [820c588]
- Updated dependencies [674ae71]
- Updated dependencies [cdd744f]
- Updated dependencies [0def977]
- Updated dependencies [380e774]
- Updated dependencies [aab3da7]
- Updated dependencies [3699f69]
- Updated dependencies [87b5862]
  - @formationjs/core@0.7.0

## 0.5.0

### Minor Changes

- 3d8b4cc: GraphQL, the first step: a project's resources as a GraphQL schema, as text. `graphSchemaOf` and `graphSchemaText` in `@formationjs/server-kit` make the schema document for a project's resources. It reads only: one record, a list with the filters, the sort and the cursor the routes give it, and the record a reference points at. Where a list has a cursor under some sorts and none under others, `next`, `after` and `sort` say which. Nothing serves it yet and nothing is installed for it.

  What GraphQL cannot say is left out and reported as a warning, never approximated: a field whose name is no GraphQL name, a value that may be one of several shapes, a file. A choice is an `enum` only where every option is a GraphQL name, and its plain type otherwise, with the options in its description. A whole number is `Int` only where its stated bounds fit 32 bits. Two resources whose names would meet in the schema are an error (`graphql/name-taken`).

  A list in the FormIR now says where its schema lets an item be null: `nullableItems` on a shape of kind `array`, set by the JSON Schema reader, which a Zod module is read through too (`z.array(z.string().nullable())`). Nothing generated before this changes for it. The GraphQL schema reads it, so that such a list is `[String]` and every other is `[String!]`.

  `formation.config.json` has a new key under `server`: `"graphql"`. It takes `"none"`, which is what leaving it out means, and a project that says it is written exactly the files it was. `"graph"` and `"subgraph"` are named in the registry as planned and are refused until they are built.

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
- Updated dependencies [1db256a]
- Updated dependencies [acff0ec]
- Updated dependencies [cb44b84]
- Updated dependencies [aa8e72d]
- Updated dependencies [fc723ef]
- Updated dependencies [66d3be2]
  - @formationjs/core@0.6.0

## 0.4.3

### Patch Changes

- 2f7e774: Faults in reading a JSON Schema.

  - A union told apart by a property whose rules formation does not keep (`toString`,
    `constructor`, `__proto__`) got a validator that threw at the first value it was given.
    Such a union is now checked against each branch in turn, as one that names nothing.
  - `enum: []` beside another alternative (`anyOf: [{ type: "string" }, { enum: [] }]`) made the
    field nullable. An empty list allows nothing, null included.
  - `$ref: "#/$defs/"` found `$defs` itself, and not the schema named `""` under it.
  - `$ref: "#foo"`, a plain-name fragment, found the document's own `foo`. It is now said to
    be an anchor, which formation does not follow.

## 0.4.2

### Patch Changes

- 05eb927: Three faults in reading a schema and sending a form.

  - `x-formation-references` (and each of formation's other keywords) said in two parts of
    an `allOf`, or on two alternatives of a union, with different values is an error,
    `schema/keyword-unusable`, that names both places. One of the two was taken in silence.
  - A union inside a union: a field of the inner one was left out of what the form sends
    whenever the outer choice matched, whatever the inner choice was. Each field is now held
    to every choice it stands under.
  - A YAML schema that uses a merge key (`<<: *shared`) is read as YAML reads it. The key
    was kept as a property named `<<`.

- Updated dependencies [558199a]
  - @formationjs/core@0.5.1

## 0.4.1

### Patch Changes

- Updated dependencies [3eeb3ef]
  - @formationjs/core@0.5.0

## 0.4.0

### Minor Changes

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
- Updated dependencies [d98be49]
- Updated dependencies [79ac6ee]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/core@0.4.0

## 0.3.0

### Minor Changes

- e526a69: `formation add <document> --all` adds one resource for every schema in a JSON Schema or
  OpenAPI document that can be one, and says what it passed over and why
  (`project/schema-passed-over`). `--except <names>` leaves schemas out. Entries that are in
  the config already are left as they are, so running it again adds what the document has
  gained. The MCP server's `add_resource` takes the same as `all` and `except`.

  `@formationjs/ingest-json-schema` exports `everySchema` and `readsAsObject`.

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
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
- Updated dependencies [47bd65e]
  - @formationjs/core@0.3.0

## 0.2.0

### Minor Changes

- 8dc6c10: A value that is one of some words or a list (`anyOf` of an `enum` and one array, or
  `z.union([z.enum([...]), z.array(...)])`) has a control. It was read as a field with none.
  A form draws it as one picker, with an option for each word and one for the list (named by
  the array's `title`), and the list's rows under it while the list is chosen. What is held
  and sent is the word or the list itself. The validator written for it says what an unpicked
  select says while it is neither, and what the list or the row says once it is a list.

  A resource with such a field stores it as one `jsonb` column and checks it in the API as
  that choice.

  The config's schema names its lists of roles ("Named roles"), so a form generated from it
  has a control for every key.

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/core@0.2.0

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
