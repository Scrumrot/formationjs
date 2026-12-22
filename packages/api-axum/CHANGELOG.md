# @formationjs/api-axum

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

- Updated dependencies [7ee5ab5]
- Updated dependencies [2f7e774]
- Updated dependencies [7ee5ab5]
  - @formationjs/db-postgres@0.3.2
  - @formationjs/server-kit@0.4.2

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

- 05eb927: Faults in the Postgres repository and its migrations, found by running them against
  Postgres.

  - A file of records (`POST` with `text/csv`) into a table named `sent`, `refused` or
    `stored`, or one named as a Postgres type is (`text`, `date`, `name`), failed on every
    request: the statement's own names met the table's. They are chosen clear of it.
  - A resource with fields named `taken` and `repeated` answered a refused file with the
    wrong reason.
  - A `uuid` field with `minLength` or `maxLength` got a check Postgres refuses
    (`char_length(uuid)`). The check is left out and said.
  - A key whose type changes while another table points at it, and two tables that point at
    each other dropped in one sync, wrote migrations Postgres refused. The foreign key is
    dropped first and put back last.
  - Rust: a request body that stops arriving is answered 400, as the TypeScript routes
    answer it, and not 413. Only a body past the limit is 413.

- Updated dependencies [558199a]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
  - @formationjs/core@0.5.1
  - @formationjs/server-kit@0.4.1
  - @formationjs/db-postgres@0.3.1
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
  - @formationjs/server-kit@0.4.0
  - @formationjs/db-postgres@0.3.0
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

- Updated dependencies [f63dfc9]
- Updated dependencies [10609d3]
- Updated dependencies [d98be49]
- Updated dependencies [3f44c2d]
- Updated dependencies [79ac6ee]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [282c6c6]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/core@0.4.0
  - @formationjs/resource@0.3.0
  - @formationjs/server-kit@0.3.0
  - @formationjs/db-postgres@0.2.0
  - @formationjs/schema-zod@0.2.2

## 0.2.0

### Minor Changes

- dc3f418: A case per rule. Beside a resource's example is now a list of changes to it, each of which
  breaks one rule the schema states, and a created project's tests send every one and want a
  422 that names the field. In TypeScript and in Rust. A project made before this gains the
  list on its next `formation sync`, and its own test file is left as it is.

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
  - @formationjs/server-kit@0.2.0
  - @formationjs/resource@0.2.0
  - @formationjs/db-postgres@0.1.2
  - @formationjs/schema-zod@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/core@0.2.0
  - @formationjs/schema-zod@0.2.0
  - @formationjs/db-postgres@0.1.1
  - @formationjs/resource@0.1.1
  - @formationjs/server-kit@0.1.1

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
  - @formationjs/db-postgres@0.1.0
  - @formationjs/resource@0.1.0
  - @formationjs/schema-zod@0.1.0
  - @formationjs/server-kit@0.1.0
