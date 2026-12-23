---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/client-fetch": minor
"@formationjs/api-axum": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

A list is narrowed by a uuid.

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
