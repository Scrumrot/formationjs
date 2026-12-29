---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/mcp": patch
---

A schema file called by all it holds gives a resource that is one of them. `formation create --resources users.json`, for a schema with no `title`, called the resource `Users` and made that plural a second time: the table was `userses` and the project answered at `/userses`. It is now a `User`, at `/users`, and the run says the name is the file's in the singular. A schema with a `title` is named by it as before, and so is a file called by one thing (`status.json`, `delivery-address.json`).

**What one of a list is called is right for more words.** A list field called `expenses` had the button "Add expens", and its items were an `Expens` in Rust and in GraphQL. The same went for `cases`, `purchases`, `responses`, `databases` and `sizes`: the "e" is the word's own, and was taken with the "s". `movies` gave a "Movy" and `ties` a "Ty". Words that are one thing and end in s are left as they are: an alias, a canvas, a lens, the news, a series.

**In a project you have,** the next `sync` writes those names again where a list field has one of them: a label in a form, and the name of a nested type in a Rust service or a GraphQL schema. Code of your own that names such a type (`Expens`) has to follow. `formation dump` reads a table called `expenses` as an `Expense`.

The `create_project` tool for an agent now says how a resource is named, and that the result says so under `project/resource-named`.
