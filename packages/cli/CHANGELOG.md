# @formationjs/cli

## 0.6.2

### Patch Changes

- 2f7e774: `--diff` said nothing of a file's last line break gone or added where a line changed as
  well. It now says so after the lines, as it already did for line ends.
- 1ab7536: `formation adopt` asks an app that keeps its forms in formstand for `^0.26.6`, where it asked
  for `^0.26.4`. 0.26.6 writes null, and not undefined, when a number input is emptied over a
  schema read through `z.preprocess`. That is how formation writes a field whose name every
  object already has (`toString`, `constructor`), so the fix reaches a number field of such a
  name that may be null. 0.26.5 had that fix and broke the same thing for text, so it is
  passed over.
- 2f7e774: Faults in `formation schemas`, which writes schemas from a database dump.

  - A column whose type is named for something every JavaScript object has (`"valueOf"`,
    `constructor`) stopped the run, or wrote `"type": [null, "null"]`. It is left out and said,
    as any type the command does not know.
  - A default that goes on past an operator, `IS` or `FROM`, or is a `CASE ... END`
    (`DEFAULT CASE WHEN x IS NOT NULL THEN 1 END`), had its `NOT NULL` read as the column's,
    and the column was written as refusing null.
  - A check on a `bigint` past 2^53 (`balance <= '9007199254740993'::bigint`) was written as a
    bound one smaller than the table's. It is left out and said.
  - A comment opened inside another straight after a `*` (`1*/*/* */`) closed too early, and a
    table written inside the comment was read as a table.
  - An escape string's octal, hex and Unicode escapes (`E'\x09'`, `E'^\x41+$'`) were read as
    letters: `x09`. They are read as Postgres reads them. One that is no character by itself
    (a byte past ASCII, a NUL, half a surrogate pair) is not guessed at: no default, check or
    comment is taken from that string.

- `formation adopt` asks an app on Hono for `hono` `^4.13.26`, where it asked for `^4.13.23`.
  Versions before 4.13.26 have a known fault in Hono's AWS Lambda adapters
  (GHSA-fchq-xxfc-3c5m, low), which nothing formation writes uses.
- Updated dependencies [7ee5ab5]
- Updated dependencies [2f7e774]
- Updated dependencies [7ee5ab5]
- Updated dependencies [2f7e774]
- Updated dependencies [7ee5ab5]
- Updated dependencies [7ee5ab5]
- Updated dependencies [2f7e774]
  - @formationjs/api-express@0.3.2
  - @formationjs/api-fastify@0.4.2
  - @formationjs/project@0.5.2
  - @formationjs/ingest-json-schema@0.4.3
  - @formationjs/db-postgres@0.3.2
  - @formationjs/server-kit@0.4.2
  - @formationjs/api-axum@0.4.2
  - @formationjs/api-hono@0.3.2
  - @formationjs/ingest-zod@0.1.6
  - @formationjs/client-fetch@0.4.2

## 0.6.1

### Patch Changes

- 558199a: A choice one of whose options is the empty text (`"enum": ["", "v1"]`) is warned about
  when its form is written (`emit/blank-option`). Every kit holds nothing chosen as the
  empty text, so that option, picked, is stored and sent as itself and the control shows
  nothing picked. The form is written as before; the warning says to give the option a value
  of its own if somebody is to choose it.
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

- 05eb927: `formation schemas` reads a dump by where its words stand.

  - A check on more than one column, a check with `OR` in it, and a default built from an
    expression are said (`dump/check-dropped`, `dump/default-dropped`) and write nothing. A
    cast was cut off at the first `::` and the rest dropped, so each became a rule or a
    default on one field that the database does not hold.
  - A comment ending `~*/` no longer swallows the rest of the file. A column named
    `exclude`, a `NOT NULL` after `ON DELETE SET DEFAULT`, and a column whose type is in
    another schema are read. A hand-written `serial` is not null and numbered by the
    database. An `ENUM` with no values leaves its column out and says so, and a table made
    with `LIKE` is left out and said.
  - Narrower than before: a column cast to a type that changes its value
    (`(n)::bigint >= 0`) is no longer read as a rule on the column.

  `--diff`, and `changes` over MCP: two files that differ only in their line ends (CRLF, or
  LF) are said in one sentence, where every line was shown as gone and come, and a very long
  file no longer takes seconds. `create_project` with `changes` sets the project beside its
  own folder and not the server's.

  A README that begins with a byte order mark keeps its blocks.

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
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
  - @formationjs/core@0.5.1
  - @formationjs/client-fetch@0.4.1
  - @formationjs/server-kit@0.4.1
  - @formationjs/framework-react@0.4.1
  - @formationjs/api-axum@0.4.1
  - @formationjs/db-postgres@0.3.1
  - @formationjs/project@0.5.1
  - @formationjs/ingest-json-schema@0.4.2
  - @formationjs/api-express@0.3.1
  - @formationjs/api-fastify@0.4.1
  - @formationjs/api-hono@0.3.1
  - @formationjs/ingest-zod@0.1.5
  - @formationjs/registry@0.2.3
  - @formationjs/resource@0.4.1
  - @formationjs/schema-zod@0.2.4
  - @formationjs/state-formstand@0.3.2
  - @formationjs/state-react-hook-form@0.3.2
  - @formationjs/state-tanstack-form@0.3.2
  - @formationjs/state-zustand@0.3.2
  - @formationjs/ui-mui@0.3.1
  - @formationjs/ui-shadcn@0.3.1

## 0.6.0

### Minor Changes

- 3eeb3ef: A field that points at another resource's record is picked with a combobox, where it was
  picked from a select only while the other resource had no more than 200 records. One
  control in every case, so that a field does not change its control when the 201st record
  is stored: a box that shows the label of the record held, and drops a list of records that
  narrows as somebody types.

  Where the page's first 200 records were all there are, what is typed narrows them in the
  browser by the rule `.contains` has on the server: A to Z in either case, nothing else
  folded, anywhere in the label. Where there are more and the other resource's label is a
  field its list can be asked about by `.contains`, what is typed is asked of the server
  once it has stood for 250 ms (`list({ filter: { "<label>.contains": typed }, limit: 20 })`,
  and the first 20 with nothing typed), an answer to a question that is no longer the one
  asked is dropped, and the list ends with "Showing 20 of 134. Type to narrow it." where it
  shows only some. A label that is a number or a choice, or no label, leaves the key typed
  past 200 records, as before; so does a list that is refused, and nothing alarming is said.

  The records come in the order of what they are called, in both cases: the page asks the
  other resource's list for them by its label (`sort=name`) where the label is a field the
  list can be sorted by. They came in the list's own order before, which for a key the
  server makes up is no order at all. `ReferenceTarget` carries `labelSort` for it, and
  `sortFields` takes any resource with fields, a key and operations.

  It is the ARIA combobox pattern: the box has the role, says whether its list is open,
  which list it controls and which option the keyboard is on; Down and Up move, Enter picks,
  Escape closes the list and goes back to what was held; "Searching...", "No customer
  found." and the line above are said in a polite live region. Under MUI it is
  `Autocomplete`, told not to narrow the options itself. Under shadcn it is the app's
  `Input` over a Radix popover from the `radix-ui` package its components already import:
  no `cmdk`, and no new shadcn component. Its list closes when the focus arrives somewhere
  else and not when the box loses it: under a dialog, which holds the focus in, closing it
  at that moment sent Tab to the dialog and not to the next control. A field the schema lets be left out can be
  emptied, and a record held that no list holds is shown by its label where the page knows
  it, and by its key until then.

  The form's `choices` prop changes shape: each field takes `{ kind: "known", choices }`
  (every record, as the array it took before) or `{ kind: "asked", ask, labelOf }`, typed
  `PickFrom` in the form's `controls.tsx`. A page generated by this version hands it so; a
  form handed an array by hand has to wrap it in `{ kind: "known", choices }`. What a
  resource is to another one's field (`ReferenceTarget`) carries `labelContains`, the
  parameter its label is asked by, and `containsFields` and the helpers beside it take any
  resource with fields, managed fields and operations, and not only a whole one.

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

- Updated dependencies [6e372b3]
- Updated dependencies [3eeb3ef]
- Updated dependencies [6e372b3]
  - @formationjs/project@0.5.0
  - @formationjs/core@0.5.0
  - @formationjs/ui-mui@0.3.0
  - @formationjs/ui-shadcn@0.3.0
  - @formationjs/framework-react@0.4.0
  - @formationjs/resource@0.4.0
  - @formationjs/server-kit@0.4.0
  - @formationjs/db-postgres@0.3.0
  - @formationjs/api-hono@0.3.0
  - @formationjs/api-express@0.3.0
  - @formationjs/api-fastify@0.4.0
  - @formationjs/api-axum@0.4.0
  - @formationjs/client-fetch@0.4.0
  - @formationjs/ingest-json-schema@0.4.1
  - @formationjs/ingest-zod@0.1.4
  - @formationjs/registry@0.2.2
  - @formationjs/schema-zod@0.2.3
  - @formationjs/state-formstand@0.3.1
  - @formationjs/state-react-hook-form@0.3.1
  - @formationjs/state-tanstack-form@0.3.1
  - @formationjs/state-zustand@0.3.1

## 0.5.0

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

- e1f34b3: `formation schemas <dump.sql>` writes a JSON Schema for each table of a Postgres database that
  exists, ready for `formation add`. It reads a plain-SQL dump of the schema
  (`pg_dump --schema-only`) and nothing else: no database is connected to, and the dump holds no
  rows.

  Each schema holds what the dump states: each column's type, NOT NULL, a default that is a value,
  the checks a schema can say (a length, a bound, an `IN` list, a pattern), enum types, the primary
  key, `COMMENT ON` as a description, and a foreign key to another table of the same run as
  `x-formation-references`. A key or a stamp the database fills is `readOnly`. Everything it could
  not carry is said under a `dump/` code: a check, a default or a type it left out, an `ON DELETE`
  formation does not write, a name formation would store under another. A column whose name
  suggests an email address, a web address, a phone number, a secret or long text is asked about,
  with what to write if the answer is yes. A table with no primary key or a composite one, a
  partition and an inherited table are left out, with the reason. The `formation add` line for
  each schema is printed with the `--key` and `--plural` it needs, a table that points at others
  after them.

  `--out <dir>` (default `schemas`), `--table a,b`, `--dry-run`, `--diff` and `--json` are as on
  the other commands. A schema is written once and is its owner's from then on: one that is there
  already is never replaced without `--force`.

  `@formationjs/core` has the `dump/` diagnostic codes, and `@formationjs/db-postgres` exports
  `snake`, the rule a field's name is stored under as a column.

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

- 171e99a: A record that points at another is shown, and picked, by what that record is called. A
  resource's entry in `formation.config.json` may name its `label`: the top-level field, text or
  a number, that a record is known by where another points at it. Left out, it is the first of
  `name`, `title`, `label` and `displayName` that is required text, and with none of those the
  key is shown. A `label` that names no such field stops the run (`resource/label-unusable`).

  In a project's web app, `src/web/pages.tsx` hands each list page and page for one record the
  clients of the resources its records point at, as `related`, with a link to each record's own
  page where there is one. A page asks each of those for its first 200 records, and for any key
  in view that was not among them, and shows the label in place of the key, linked. Where those
  200 were every record there is, the list page hands its form `choices`, and the form draws a
  select: blank where the field may be empty, and keeping the record it holds even where that is
  not among them. Otherwise, and on a page that is handed nothing, the key is typed as before.
  There is no searching picker yet.

  An edit opened on a row that somebody else had changed is no longer put back under the person
  typing: what they typed is kept, and the save is answered with the form's `changed` sentence
  without being sent. Where nothing has been typed, the form takes the record as it is now, as
  before.

  What changes for code written against the generated output: every generated form's hook
  returns `edited` beside `submitting` (whether anything has been typed since it was opened or
  reset), and a zustand store holds `opened` beside `values`. The form takes an optional
  `choices` where a field holds another record's key; a table, a record, a list page and a page
  for one record take an optional `related` where their records point; the list page's hook
  returns `related` and `choices` for those. The list page's hook of a resource whose writes
  name a version holds `behind` and `answered` in what it says is being edited. A page whose
  records point at nothing takes nothing new.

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

- eedb6cf: A run can show what it would change. `--diff`, on `generate`, `resource`, `add`, `sync`, `adopt`
  and `upgrade`, is a dry run that prints under its list of files what each one would lose and
  gain, as `diff -u` writes it. SQL comes first, and a new file of it (a migration) is shown whole;
  any other new file is only named. With `--json` each file that would change has the same lines
  as `diff`. With `--force` it shows what forcing would discard of an edited file before anything
  is discarded. The MCP server's generating tools take the same as `changes: true`, which costs far
  fewer tokens than `contents: true`.

  Nothing changes for a run that does not ask: `files` is as it was.

### Patch Changes

- f63dfc9: A run started by the MCP server no longer writes through a link that leads out of the directory
  the server runs in. The folders a run was given were asked about (a tool's `out`, a config's
  `out`, `app` and `migrations`), and the files written beneath them were not: with `src` a folder
  of the project and `src/tasks` in it a symbolic link or a junction, as a checkout can come with,
  `sync_project` wrote the resource's files wherever the link led. Now every file such a run would
  write is asked where it leads before any is read or written, formation's own record included, and
  a run with one that leads out writes nothing and says which (`run/outside`, `usage`), under
  `write: false` too. `generate_form`, `generate_resource`, `create_project`, `add_resource` and
  `sync_project` alike. A run made at a terminal is not confined and writes where a project's own
  links lead, as before.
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

- 9435654: `formation adopt` asks for formstand 0.26.4 or later, the first release in which a field whose
  schema ends in a transform can be cleared. A generated formstand form leaves what a blank field
  holds to formstand, so before that release such a field kept its last value.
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
  - @formationjs/api-hono@0.2.0
  - @formationjs/api-express@0.2.0
  - @formationjs/api-fastify@0.3.0
  - @formationjs/api-axum@0.3.0
  - @formationjs/client-fetch@0.3.0
  - @formationjs/project@0.4.0
  - @formationjs/framework-react@0.3.0
  - @formationjs/ui-mui@0.2.0
  - @formationjs/ui-shadcn@0.2.0
  - @formationjs/ingest-json-schema@0.4.0
  - @formationjs/state-formstand@0.3.0
  - @formationjs/state-tanstack-form@0.3.0
  - @formationjs/state-zustand@0.3.0
  - @formationjs/state-react-hook-form@0.3.0
  - @formationjs/ingest-zod@0.1.3
  - @formationjs/registry@0.2.1
  - @formationjs/schema-zod@0.2.2

## 0.4.0

### Minor Changes

- e526a69: `formation add <document> --all` adds one resource for every schema in a JSON Schema or
  OpenAPI document that can be one, and says what it passed over and why
  (`project/schema-passed-over`). `--except <names>` leaves schemas out. Entries that are in
  the config already are left as they are, so running it again adds what the document has
  gained. The MCP server's `add_resource` takes the same as `all` and `except`.

  `@formationjs/ingest-json-schema` exports `everySchema` and `readsAsObject`.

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
- 47bd65e: `formation upgrade` carries what has changed in a project's template into the project, then
  syncs. A file nobody edited is replaced, one changed on both sides is merged, and one that
  cannot be merged is left as it is with the template's version beside it. A project created
  before this says once which template it came from (`--template`).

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
  - @formationjs/ingest-json-schema@0.3.0
  - @formationjs/core@0.3.0
  - @formationjs/api-fastify@0.2.0
  - @formationjs/project@0.3.0
  - @formationjs/server-kit@0.2.0
  - @formationjs/resource@0.2.0
  - @formationjs/api-axum@0.2.0
  - @formationjs/db-postgres@0.1.2
  - @formationjs/framework-react@0.2.0
  - @formationjs/ingest-zod@0.1.2
  - @formationjs/schema-zod@0.2.1
  - @formationjs/state-formstand@0.2.1
  - @formationjs/state-react-hook-form@0.2.1
  - @formationjs/state-tanstack-form@0.2.1
  - @formationjs/ui-shadcn@0.1.2
  - @formationjs/client-fetch@0.2.0
  - @formationjs/registry@0.2.0
  - @formationjs/api-express@0.1.2
  - @formationjs/api-hono@0.1.2
  - @formationjs/state-zustand@0.2.1
  - @formationjs/ui-mui@0.1.2

## 0.3.0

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

- Updated dependencies
- Updated dependencies [8dc6c10]
  - @formationjs/project@0.2.1
  - @formationjs/core@0.2.0
  - @formationjs/ingest-json-schema@0.2.0
  - @formationjs/schema-zod@0.2.0
  - @formationjs/state-zustand@0.2.0
  - @formationjs/state-formstand@0.2.0
  - @formationjs/state-react-hook-form@0.2.0
  - @formationjs/state-tanstack-form@0.2.0
  - @formationjs/api-axum@0.1.1
  - @formationjs/api-express@0.1.1
  - @formationjs/api-fastify@0.1.1
  - @formationjs/api-hono@0.1.1
  - @formationjs/client-fetch@0.1.1
  - @formationjs/db-postgres@0.1.1
  - @formationjs/framework-react@0.1.1
  - @formationjs/ingest-zod@0.1.1
  - @formationjs/registry@0.1.1
  - @formationjs/resource@0.1.1
  - @formationjs/server-kit@0.1.1
  - @formationjs/ui-mui@0.1.1
  - @formationjs/ui-shadcn@0.1.1

## 0.2.0

### Minor Changes

- 3f79dea: `formation.config.json` has a JSON Schema. `@formationjs/cli` exports it as `configSchema()` and
  ships it as `formation.config.schema.json` at the package's root, for a config's `$schema` to
  point at. It is built from the lists the config is checked against (`@formationjs/project` now
  exports the key lists), so a config formation takes is one the schema takes. A project
  created from the `service` or `fullstack` template starts with `$schema` pointing at the
  copy it installs.

### Patch Changes

- Updated dependencies [3f79dea]
- Updated dependencies [3f79dea]
  - @formationjs/state-zustand@0.1.1
  - @formationjs/state-formstand@0.1.1
  - @formationjs/state-react-hook-form@0.1.1
  - @formationjs/state-tanstack-form@0.1.1
  - @formationjs/project@0.2.0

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
  - @formationjs/api-express@0.1.0
  - @formationjs/api-fastify@0.1.0
  - @formationjs/api-axum@0.1.0
  - @formationjs/api-hono@0.1.0
  - @formationjs/client-fetch@0.1.0
  - @formationjs/core@0.1.0
  - @formationjs/db-postgres@0.1.0
  - @formationjs/framework-react@0.1.0
  - @formationjs/ingest-json-schema@0.1.0
  - @formationjs/ingest-zod@0.1.0
  - @formationjs/project@0.1.0
  - @formationjs/registry@0.1.0
  - @formationjs/resource@0.1.0
  - @formationjs/schema-zod@0.1.0
  - @formationjs/server-kit@0.1.0
  - @formationjs/state-formstand@0.1.0
  - @formationjs/state-react-hook-form@0.1.0
  - @formationjs/state-zustand@0.1.0
  - @formationjs/ui-mui@0.1.0
  - @formationjs/state-tanstack-form@0.1.0
  - @formationjs/ui-shadcn@0.1.0
