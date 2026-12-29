---
"@formationjs/api-axum": patch
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/db-postgres": patch
"@formationjs/ingest-json-schema": patch
"@formationjs/ingest-zod": patch
"@formationjs/project": patch
"@formationjs/resource": patch
"@formationjs/server-kit": patch
---

`npm run dev` applies no migration that deletes data, whatever its comments say. It went by the `DESTROYS DATA` lines alone, so a file saved with those lines out and the drop still in was applied. It now reads the statements too: one that drops a table or a column, truncates or deletes rows waits for `npm run migrate`. A migration written by hand that writes over data in another way waits when a line of it starts `-- DESTROYS DATA`, in capitals or not. The files it asks about are the ones it then applies, where the folder used to be read a second time. For a renamed field the notice says to take those lines out last, since a file with neither them nor the drop is applied as it is. This is in projects created from 0.8.1 on.

A service written in Rust answers a request with two `Content-Type` lines 415 and does not read its body, as the TypeScript services have since 0.8.0. It believed the first line.

With `"graphql"` set, a project where no resource has a `read`, or none has a `list`, compiles. Its `graph.ts` ran and did not pass the project's own typecheck.

A text column that becomes a number refuses a stored `NaN` or `Infinity`, in every spelling Postgres reads as one. No request can store either, and a migration let them through.

`x-formation-moves` refuses a misspelt word whose list is empty (`"aproved": []`), and in Zod a `Map`, a function, a key that is a symbol, or a word whose list is `undefined`. A function or a symbol under another keyword of formation's is refused too. Each was dropped without a word.

`sync` notes a `graphql` package that is listed under `devDependencies` only, since a created service's image is installed without those.

The READMEs no longer promise the line of every migration that fails. It is there where Postgres says where.
