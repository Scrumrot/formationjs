---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/framework-react": patch
"@formationjs/ingest-json-schema": patch
"@formationjs/ingest-zod": patch
"@formationjs/resource": patch
"@formationjs/server-kit": patch
"@formationjs/state-react-hook-form": patch
---

A resource may have a name the generated code uses for something else.

- A `Task List` beside a `Task`, or an `Order Details` beside an `Order`, gave a `src/web/pages.tsx` that imported a name and declared it, and did not compile. The page of the first is now `TaskListAppPage` in that file.
- A resource called `Graph` in a project that answers GraphQL gave an app module that imported `createGraphRoutes` twice. The graph's is now imported there as `createRoutesForGraph`.
- A resource called `Query` with `"data": "tanstack-query"` gave a `queries.ts` that imported `QueryClient` twice. The library's is now `AppCache` there.
- A form called `Field` with react-hook-form declared a `FieldValues` beside the library's. The library's is now `HookFormFieldValues` there.
- A Zod schema exported as `profileForm` made a form whose module, with formstand, react-hook-form or TanStack Form, imported that name and declared it. The form's folder now has the schema as `profileSchema`, as it has for one exported as `Profile`. **With Zustand too**, where it was `profileForm` and did compile: change the import where you take the schema from the form's folder.

Otherwise what a generated folder exports is called what it was, and a project with none of these names is written as it was.

**A resource whose schema's name ends in `Form` keeps the word.** A schema titled `Consent Form` became the resource `Consent`, with nothing said, a field could not point at it by its title, and `"name": "ConsentForm"` was not taken. It is now `ConsentForm`, at `/consent-forms`. A project that has such a resource already is not renamed by this. Its next `formation sync` stops, with `project/config-invalid` at the entry's `name`, and writes nothing until the entry in `formation.config.json` says which name is meant: `"name": "Consent"` keeps the folder, the path and the table you have, and `"name": "ConsentForm"` takes the new name, with a migration that drops the old table. An entry that gives its `plural` keeps its folder and its table either way, and only what the code calls the record changes. A name given with `--name` or `"name"` is taken whole, one that ends in `Schema` too. So an entry that already says `"name": "ConsentForm"`, which was read as `Consent`, is taken at its word by the next sync: read the migration it writes before it runs. A title that ends in `Schema` is still read without it, and a field may point at such a resource by the title. `formation generate` names a form as it did.
