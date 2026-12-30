---
"@formationjs/server-kit": patch
"@formationjs/api-axum": patch
"@formationjs/cli": patch
"@formationjs/project": patch
---

A created project's own tests pass where a field may be a word or a list. Two of them failed, "answers the list of … as CSV", in memory and in Postgres, and the service was right. It writes a word in such a column as its JSON, in quotes, so that a file taken back in has the word and not a number or a refusal. The test wrote the word bare. In a Rust project it was the same for a field of any kind that holds text. (A field of several shapes is still refused there.)

The app now says which columns are written so: `textAsJson` in `src/app.ts`, `TEXT_AS_JSON` in `src/app.rs`. The tests ask it, and hold every cell to the one spelling that is right for its column.

**In a project you have,** `sync` writes the new export and leaves the tests, which are yours. If your schema has no such field, nothing was wrong and there is nothing to do. If it has one, those two tests are wrong about it, and not your service. `formation upgrade` brings the new tests in. By hand, in `test/app.test.ts`:

- Import `textAsJson` from `../src/app`.
- Give `csvCell` a second parameter, `asJson: boolean`, and take text as it is only where that is false: `typeof value === "string" && !asJson ? value : JSON.stringify(value)`.
- Say which columns those are: `const isTextAsJson = (resource: string, column: string): boolean => Object.entries(textAsJson).some(([of, columns]) => of === resource && columns.includes(column));`
- Where `exportOf` calls `csvCell`, pass `isTextAsJson(example.resource, column)`. Give `fileOf` the name of the resource the file is for, and pass the same there for each field by its name.
- If no other field of the resource takes any text, the last line of `exportOf` looks for a `'=SUM(1,2)` that is not there: take it out.

In `tests/app.rs` it is `csv_cell` that takes the second parameter, `as_json: bool`, with `Value::String(text) if !as_json => text.clone()`, and `export_of` that passes whether `app::TEXT_AS_JSON` names the column under the resource.
