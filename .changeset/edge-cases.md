---
"@formationjs/api-axum": patch
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/db-postgres": patch
"@formationjs/framework-react": patch
"@formationjs/ingest-json-schema": patch
"@formationjs/ingest-zod": patch
"@formationjs/project": patch
"@formationjs/resource": patch
"@formationjs/schema-zod": patch
"@formationjs/server-kit": patch
"@formationjs/state-formstand": patch
"@formationjs/state-kit": patch
"@formationjs/state-react-hook-form": patch
"@formationjs/state-tanstack-form": patch
"@formationjs/ui-shadcn": patch
---

Schemas at the edges of what a schema can say come out right, or are refused by name:

- A pattern that names characters (`\p{L}`, `\u{…}`) is asked with the `u` flag it needs. Text
  held to several patterns is held to all of them, and Zod's `startsWith`, `endsWith` and
  other text checks reach what is generated in Rust.
- Names that fold to one no longer meet: two emoji columns, `ID` beside an added `id` in Rust,
  a tenth list in one form, a resource beside the page of another's record, and two resources
  in one table.
- An optional section with a default inside it can be left blank. Its defaults are no longer
  filled in before anybody has touched it.
- A section that one branch of a union requires and another does not is asked of the branch
  that is chosen.
- What a server said of a field stays until that field is edited (TanStack Form), and what was
  said of no choice goes once there is one (formstand).
- A date that cannot be read is shown as it is stored, where it took the page with it. One a
  `z.coerce.date()` makes outside the years 1 to 9999 is a 422.
- A union is told apart only by a property its branches really pin, options keep their own
  `x-enumNames` beside a null, `const: true` says that nothing checks it, and YAML that holds
  itself is refused with where.
- An authored schema whose export is named as something generated is (`z`, `ProfileForm`) is
  known by another name in the generated folder.
- A template cannot put a project's web side outside the project.
- A Rust project's test of a database without pgAudit no longer fails now and then, when
  another test is migrating at the same moment.
