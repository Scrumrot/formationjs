---
"@formationjs/api-axum": patch
"@formationjs/cli": patch
"@formationjs/project": minor
"@formationjs/schema-zod": patch
"@formationjs/server-kit": patch
---

A schema changes while a page is open, and the page has it.

- In a created full-stack project, the development server holds what a page asks for while
  the service starts again, up to half a minute, and passes it on once it is there. A page
  that was open at `formation sync` showed an error and kept it. Where the service stays
  away for three seconds it says so once in the terminal.
- `npm run dev` with a `DATABASE_URL` waits for `npm run migrate` and goes on by itself. It
  ended before, and had to be started again.
- `npm run dev` on the embedded database no longer applies a migration that says it deletes
  data. It says which file and what would go, and waits for `npm run migrate` or for the file
  to be made the rename it may have been. **This changes what a created project does**: one
  made before keeps its own files and applies such a migration as it did.
- A migration that fails is reported by its file and line, with what Postgres said and what
  was applied before it, and with no stack trace. A Rust service names the file and line too.
- The browser run goes through a resource whose form is given a field (`layout.given`): it
  makes the record at the service and names what it left out.
- A created project's tests hold for an app that has added a page of its own, and its README
  has the code for one.
- `project/layout-unplaced` is also said of a field that `layout.list` or `layout.details`
  leaves out, and an error about a layout comes before what is only a consequence of it.
- The API answers a value that is not among a field's choices with the choices
  (`Must be one of: low, normal, high`) and no longer with a form's "Select an option". A form
  still says that. A message of the schema's own is left as it is.
- `/openapi.json` lists the words of a field of choices on the list's filter for it.
