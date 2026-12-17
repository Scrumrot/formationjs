---
"@formationjs/cli": minor
"@formationjs/core": minor
"@formationjs/db-postgres": minor
---

`formation schemas <dump.sql>` writes a JSON Schema for each table of a Postgres database that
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
