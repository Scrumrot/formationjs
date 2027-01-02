---
"@formationjs/cli": minor
"@formationjs/core": minor
---

`formation schemas` carries a database's unique constraints. One written as a table
constraint, on a column or as a unique index becomes `"x-formation-unique"`: `true` for one
column, and for several the keyword on the last of them that has none yet, naming the others.
Before, each was dropped with nothing said.

- One that is another rule is not carried, and a warning names it with what to do:
  `NULLS NOT DISTINCT` (`dump/unique-nulls`), an index with a `WHERE` (`dump/unique-partial`)
  or on an expression (`dump/unique-expression`), a comparison that calls different values
  equal, such as `citext` (`dump/unique-compared`), a column that is no field of the schema or
  that the server stamps (`dump/unique-column`), and one whose columns each carry another
  (`dump/unique-crowded`).
- Text with no bound, or with one too long for the index, is carried, and
  `dump/unique-unbounded` names the `maxLength` that `formation add` and `formation sync` ask
  for.
- A `DEFERRABLE` constraint is carried as a plain one, and said (`dump/unique-deferred`).

A schema with the keyword is for a TypeScript API. `"api": "axum"` and `"api": "spring"` refuse
it by name, so take the keyword off the schemas there.
