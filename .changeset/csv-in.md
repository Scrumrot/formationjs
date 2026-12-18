---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/client-fetch": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

A file of records is taken in. `POST /<plural>` with a `Content-Type` of `text/csv` (in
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
