---
"@formationjs/core": minor
"@formationjs/framework-react": minor
"@formationjs/project": minor
"@formationjs/ingest-json-schema": patch
"@formationjs/resource": patch
"@formationjs/server-kit": patch
"@formationjs/api-axum": patch
"@formationjs/client-fetch": patch
"@formationjs/ui-mui": patch
"@formationjs/cli": patch
---

Small things, each met while an app was being designed on formation.

- **A page is told who is looking.** The `Viewer` a generated `pages.tsx` hands its pages
  has a `subject` beside its roles where somebody is signed in: the name the service knows
  them by, as `/whoami` answers it. An app created before this has to pass it on. Its
  `src/web/session.ts` stops compiling after the next `sync`, at the one place that makes a
  viewer: `{ kind: "signed-in", subject: caller.subject, roles: caller.roles }`.
- **`npm run dev` outlives a `sync`.** In a new project with a TypeScript API, the
  development start applies pending migrations to the embedded database, whatever it holds,
  and starts again when a file arrives in `migrations/`. It names each file before it
  applies it, since one may delete data, and the watcher no longer clears the terminal
  when it starts again, so the names stay. It never applies one this way with `DATABASE_URL`
  set, and `npm start` never does. A project created earlier keeps its own `package.json`
  and `src/server.ts` until it is upgraded.
- **"An InvoiceReading".** Diagnostics and generated comments put "an" before a name that
  begins with a vowel letter, and "a" before one said as "you" or "won" (User, Unit, URL).
  `article`, `withArticle` and `startingWithArticle` in
  `@formationjs/core` are the one place that decides it.
- **A created project's README says what `"records"` is**, where it said there were no rules
  about records. A Rust project's says that it has none.
- **The header of a generated file says what is so.** It said "This file is yours: edit it
  freely" over files that a run writes again and an edit stops. It says that now, and that
  code of your own goes in a file beside it. A migration, written once, keeps the old words.
  The next run changes the first lines of every generated file.
- **A root `oneOf` or `anyOf` beside `properties` is reported** (`schema/unsupported-node`, a
  warning). It was left out with nothing said, and still is not generated. So are the
  `properties` and `required` stated beside a nested choice between objects, and a choice
  listed inside one of its alternatives.
- **Quieter text is quieter under MUI 9.** A form's descriptions, "Not set" on a record and
  "Finding out who you are..." were drawn as dark as the text beside them: MUI 9 passes over
  `color="text.secondary"` on a `Typography`. It is written with `sx` now, which MUI 7
  reads the same.
