---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/framework-react": patch
"@formationjs/ingest-json-schema": patch
"@formationjs/project": patch
---

A project begun with `formation create --resources` has a README that is right for the names its schemas and the project really have.

The README's examples were changed from the template's task to your resource one rule after another, over the finished text. So a `SubTask` was read at `/sub-sub tasks`, a project called `tasks-api` had `kubectl` commands for `tickets-api`, and a field or a schema's file called `tasks` was renamed. The template's own text is now read once, before any name is in it, and what is put in is not read again. An upgrade writes the same text.

The page the README gives whole compiles for a resource called `Case`, `Return` or `Class`: it keeps `records` and calls one `record`. The example of a `"layout"` is one `formation sync` accepts: a list, a nested value or a secret is not among the columns, and the state of a record with moves is not in the form.

**A schema with no `title` is named after its file.** It became a resource called `Generated`, with nothing said. `purchase-order.json` now gives a `PurchaseOrder`, the run says so (`project/resource-named`), and the name is in the config and in the entry the README shows. The file's name is read as a title is: a `Schema` at its end is left off and a `Form` is kept, so `order.schema.json` is an `Order` and `consent-form.json` a `ConsentForm`. A file whose name says nothing either (`2024.json`) is refused, and told to give the schema a `title`. A title that loses letters outside A to Z is said too. `titleOf` in `@formationjs/ingest-json-schema` gives the title a schema is named by: its own, or that of what it refers to.

Where a schema is refused for its name, its plural or its key, the refusal said to use `--name` or `--key`. `create` has no such flags for one resource, and its `--name` is the package's. It now says what can be done: change the schema, or create without it and `add` it afterwards.

A flag that takes a list and is given twice keeps both, in every command. `--resources a.json --resources b.json` dropped the first.

The first of the next steps quotes a directory with a space in it. `--template rust-service --api axum` is taken, as naming a template's one UI kit is, and any other `--api` there is told what to do. The same goes for `--api` and `--auth` with a template of your own that leaves them shut.

The README of a TypeScript project shows the whole call of `createApp` where it says to pass `managed`: whoever copied it lost `identify` and `leaving`. It no longer calls `test/auth.test.ts` a file of a project created without `--auth oidc`. The comments of the generated module of pages give the path of the app's own first page.
