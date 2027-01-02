---
"@formationjs/core": minor
"@formationjs/ingest-json-schema": minor
"@formationjs/ingest-zod": minor
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/api-spring": minor
"@formationjs/client-fetch": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": patch
---

A field can have a unique constraint: `"x-formation-unique": true` where no two records have
one value of it, or a list of other fields (`["teamId"]`) where no two have one value of
it and of each of those together. With a TypeScript API.

- A create, a `PUT` or a `PATCH` whose value is taken is a `422` with one issue at the field,
  and so is a GraphQL mutation and an agent's tool. A key that is taken is still a `409`.
- The migration adds a named `unique` constraint after the table is created, and drops it
  first when the schema no longer states it. On a table with rows it stops where two share a
  value, and the file holds the query that finds them. A snapshot written before is read as
  it was.
- Values are compared as they are stored, and a record with no value takes no place.
- In a resource whose `"records"` hide some of its records, the constraint has to be on the
  field `"read"` goes by too. Otherwise it is refused, since "taken" would tell a caller of a
  record they may not see.
- Where `"access"` lets a caller create or update a record and read none, `sync` warns that a
  `422` tells them which values are taken.
- Text in a constraint has to state a `maxLength` that fits an index of PostgreSQL, or it is
  refused (`resource/unique-unbounded`), and the message names the bound.
- A moment in a constraint is stored to the millisecond, and a migration that adds one to a
  table with rows cuts the moments there first.
- A write PostgreSQL ends in a deadlock over a value is tried again.
- Two indexes of a project that would have one name are refused. This holds for a field that
  points at another resource too, whose migration failed before.
- The create of such a resource takes no file of records (`text/csv`), and `sync` says so.
- A repository of a project's own, for such a resource, answers `{ kind: "taken", field }` from
  a create, an update and a revise.

`"api": "axum"` and `"api": "spring"` refuse the keyword by name. A schema without it generates
the files it did.
