---
"@formationjs/db-postgres": minor
"@formationjs/api-axum": patch
---

`recordJson` and `sentValue` are exported from `@formationjs/db-postgres`: a row
as one JSON document, and a document taken apart into a row. They were written
for the Rust emitter and lived in it. A repository in any language other than
TypeScript is written with them, so they are now beside the clauses they are
used with. What the Rust emitter writes is unchanged.
