---
"@formationjs/db-postgres": patch
"@formationjs/api-axum": patch
"@formationjs/cli": patch
---

Faults in the Postgres repository and its migrations, found by running them against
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
