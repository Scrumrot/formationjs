---
title: Projects
description: Create a whole project with create-formation, pick a template, and keep it in step with its schemas with add and sync.
sidebar:
  order: 4
---

formation writes code from schemas. A [schema](/formationjs/reference/glossary/#schema)
describes one kind of record, such as a task or a customer: its fields, and the rules for
each. A project is a whole app made that way. It is an HTTP service with a Postgres
database and, if you want one, a React app in front of it. It runs and passes its own
tests as created.

After this page you can pick a template, tell the files that are yours from the ones
formation writes again, grow the project one schema at a time, and know what to do
[when you have edited a generated file](#when-you-have-edited-a-generated-file).

```bash
npx create-formation@latest my-app --template fullstack
cd my-app
npm install
npm run dev
```

Open the app and there is a page for every resource: a table of its records, a form in a
dialog to add or change one, and a button to remove one. The project needs Node 22.12 or
newer. It needs no database and no Docker: [Running it](#running-it) says why.

formation is new.
[How far it has been proved](/formationjs/guides/existing-app/#how-far-it-has-been-proved)
says what has been tested and what has not.

The project starts with one [resource](/formationjs/reference/glossary/#resource), `tasks`,
from `schemas/task.json`, unless you
[give it schemas of your own](#begin-with-your-own-schemas). A resource is one kind of
record with everything that serves it: its routes, its validation, its table, a typed
client and, where there is a React app, its form and its pages. Each resource comes from
one schema.

## The templates

A [template](/formationjs/reference/glossary/#template) says which kind of project is
written.

| `--template`            | What it makes                                                                                        | `--api` | `--auth` | `--ui`, `--tests` |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | ------- | -------- | ----------------- |
| `service`               | an HTTP API on Hono, Express or Fastify, and Postgres. The default                                   | yes     | yes      | no                |
| `fullstack`             | that service, and a React app in front of it (Vite, and MUI or shadcn/ui), a page for every resource | yes     | yes      | yes               |
| `rust-service`          | the same API as a Rust crate, on axum and Postgres                                                   | no      | yes      | no                |
| `rust-fullstack`        | the Rust service, and the same React app in a package of its own, `web/`                             | no      | yes      | yes               |
| `rust-fullstack-single` | the Rust service and the React app as one container: the service serves the built app                | no      | yes      | yes               |

For an app with screens, take `fullstack`. For an API alone, take `service`. The three
Rust templates make the same API as a Rust crate, for a team that writes Rust.
`rust-fullstack` is deployed as two images, the service's and the app's.
`rust-fullstack-single` is deployed as one.
[Templates](/formationjs/reference/templates/) compares them and has each one's starting
config.

- **`--api`** is `hono` (the default), `express` or `fastify`, for the two TypeScript
  templates. It swaps the one file that puts the app on a port, and its dependencies.
- **`--auth`** says how the service finds out who is calling: `none` (the default), `oidc`
  or `client-certificate`. With `none` the routes are open: anyone who can reach the API
  can read and change every record. With `oidc`, callers sign in through an identity
  provider, such as your company's sign-in service. With `client-certificate`, a proxy in
  front of the service checks each caller's certificate.
  [Signing in](/formationjs/guides/signing-in/) is about the last two.
- **`--ui`** (from 0.8.0) is what draws the app: `mui` (the default) or `shadcn`, which is
  shadcn/ui on Tailwind. The pages do the same things either way. With `shadcn` the kit's
  components are in `src/components/ui` and its colours in `src/web/styles.css`, and both
  are yours. Choose it now: the key `"ui"` in the config is no switch for the whole app
  afterwards. Changing it writes the generated components again for the other kit, and
  leaves the frame, the stylesheet and the packages as they were.
- **`--tests playwright`** (from 0.8.0) adds a run of the whole app in a browser:
  [Running it](#running-it) says how.
- **`--data`**, **`--graphql`** and **`--mcp`** (from 0.8.0) each set one key of the config
  from the first run, with its files written and its package listed:
  [one cache for the pages](#one-cache-for-the-pages),
  [GraphQL beside the routes](/formationjs/guides/resources/#graphql-beside-the-routes) and
  [tools for an agent](/formationjs/guides/resources/#tools-for-an-agent-beside-the-routes).
- **`--resources`** (from 0.8.0) begins the project
  [with schemas of your own](#begin-with-your-own-schemas).
- **`--name`** is the package name, by npm's rules for a new package. Left out, it is made
  from the directory's name.
- **`--force`** writes into a directory that already has files, replacing files of the same
  name, and lists the ones it replaced that formation had not written.
- **`--dry-run`** says what it would write and writes nothing.
- **`--diff`** (from 0.5.0) is a dry run that also shows the lines each file would lose
  and gain. `add`, `sync`, `adopt`, `upgrade`, `generate` and `resource` take it. `create`
  does not.
- **`--verbose`** (from 0.8.0) lists every file. Without it a run counts the files that
  are as they were, and prints its warnings and errors last. The same commands take it, and
  so does `create`.
  From 0.8.2 `create` prints one line with the number of files it wrote, and lists them
  only with `--verbose`.

What cannot go together is refused before anything is written, with what to give instead.

The command at the top works in every shell, which is why this page uses it. Two others
do the same:

- `npx @formationjs/cli create my-app --template fullstack`, with the CLI already at
  hand. `create-formation` is `formation create` as a package of its own.
- `npm create formation@latest my-app -- --template fullstack`. `npm create formation`
  runs `create-formation`, and its flags go after a `--`. In PowerShell some versions of
  npm lose that `--` (11.4 does, 10.9 does not), and npm then keeps the flags for itself.
  Written in quotes (`'--'`) it gets through.

### Begin with your own schemas

`--resources` (from 0.8.0) takes the place of the example task. Every built-in template
takes it. Say you have two schemas, and the second points at the first:

```json title="thread.json"
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Thread",
  "type": "object",
  "required": ["id", "subject"],
  "properties": {
    "id": { "type": "string", "format": "uuid", "readOnly": true },
    "subject": { "type": "string", "minLength": 1, "maxLength": 200 }
  }
}
```

```json title="message.json"
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Message",
  "type": "object",
  "required": ["id", "threadId", "body"],
  "properties": {
    "id": { "type": "string", "format": "uuid", "readOnly": true },
    "threadId": { "type": "string", "format": "uuid", "x-formation-references": "Thread" },
    "body": { "type": "string", "minLength": 1, "maxLength": 2000 }
  }
}
```

```bash
npx create-formation@latest my-chat --template fullstack --resources thread.json,message.json
```

- **Each file is one resource,** as JSON Schema or OpenAPI (`.json`, `.yaml` or `.yml`),
  with commas between the files. From 0.8.1 the flag may be given once for each file as
  well: 0.8.0 kept only the last. Each is copied into `schemas/` and listed in
  `formation.config.json` in the order you gave, and the first migration makes their
  tables.
- **A resource is named by its schema's `title`,** or by its file where the schema has
  none (from 0.8.1): `purchase-order.json` gives a `PurchaseOrder`. The run says so
  (`project/resource-named`), and the name is written into the config. Before 0.8.1 such a
  schema became a resource called `Generated`, with nothing said. From 0.8.2 a file
  named in the plural is read as the singular: `users.json` gives a `User` at `/users`,
  where 0.8.1 gave a `Users` at `/userses`. Where neither the title
  nor the file gives a name (`2024.json`), the run is refused: give the schema a `title`.
- **`create` has no flag for one resource's name, plural or key.** Its `--name` is the
  package's. Change the schema, or create without it and `formation add` it afterwards.
- **A schema that points at another** (`x-formation-references`) may come before or after
  it. Give both.
- **The project's README speaks of your resource** and not of a task. From 0.8.1 its
  examples have the names your schemas and the project really have. In a project 0.8.0
  made, some were wrong: a `SubTask` was read at `/sub-sub tasks`, and a project called
  `tasks-api` had `kubectl` commands for `tickets-api`. The word task is left in a few of
  the template's own tests, which ask a stand-in at `/tasks` and no resource.
- **What it does not take** is refused as `project/resources-unusable`, with nothing
  written: a file that is not there, a Zod module, two resources of one name, a document
  that holds several schemas, and a template of your own. For a Zod module or a document
  of several, create the project first and use `formation add`.

## What is in a project

For a `fullstack` project:

| Path                         | What it is                                                                | Who owns it          |
| ---------------------------- | ------------------------------------------------------------------------- | -------------------- |
| `schemas/`                   | one schema per resource                                                   | you                  |
| `formation.config.json`      | which schemas are resources, and what each is generated for               | you                  |
| `src/resources/<name>/`      | a resource: validator, repository, routes, table, client, form, pages     | generated            |
| `src/app.ts`                 | every resource mounted on one app                                         | generated            |
| `src/web/pages.tsx`          | every resource's page, and who each is shown to                           | generated            |
| `src/web/resource-map.tsx`   | each resource's form, details and client, for a screen of yours           | generated            |
| `src/web/theme.ts`           | what the app looks like, from `theme` in the config                       | generated            |
| `migrations/*.sql`           | how the database gets from one version of the schemas to the next         | written once, yours  |
| `migrations/snapshot.json`   | the tables the last migration left behind                                 | formation: commit it |
| `src/server.ts`              | the entry point: database, migrations, listen                             | you                  |
| `src/auth.ts`                | how a caller is identified                                                | you                  |
| `src/web/App.tsx`            | the frame around a page: the bar, the navigation, errors                  | you                  |
| `src/web/session.ts`         | who is looking, and what requests are sent with                           | you                  |
| `test/`                      | the app over HTTP, in memory and on Postgres, and in a browser's document | you                  |
| `Dockerfile`, `compose.yaml` | the project as one image, and that image beside a real Postgres           | you                  |
| `.github/workflows/ci.yml`   | typecheck, test, build and an image build, on every push                  | you                  |
| `.gitattributes`             | line endings: text files are LF on every machine (from 0.8.2)             | you                  |
| `deploy/kubernetes/`         | the project on a cluster: a base, and an overlay per place                | you                  |
| `deploy/terraform/aws/`      | a cluster, a Postgres and a registry on AWS                               | you                  |

The last column is the one to read twice.

- **Generated** means formation writes the file again on every `add` and `sync`. Do not
  edit one. A run that meets an edited generated file stops and writes nothing, and
  [When you have edited a generated file](#when-you-have-edited-a-generated-file) says
  where the change goes instead.
- **You** means no `add` and no `sync` writes the file again. You write the schemas and
  the config. The rest were written once, when the project was created. Put middleware and
  routes of your own in `src/server.ts`, around the app `createApp` returns.
- **Written once, yours** is a migration: formation writes each one once, and from then on
  you may edit it.

Three words in the table are formation's own. A
[repository](/formationjs/reference/glossary/#repository) is the code that reads and
writes a resource's table. It is not a git repository. A
[client](/formationjs/reference/glossary/#client) is a set of typed functions that call
the resource's routes. An [overlay](/formationjs/reference/glossary/#overlay) is the
changes for one place, such as a cluster of your own or AWS, laid over the shared
Kubernetes files.

A `service` project has the same files without the React app: there is no `src/web/`.

## Running it

```bash
npm run dev       # the app on http://localhost:5173, the API on http://localhost:3000
npm test
```

- **No database to install.** Without `DATABASE_URL`, the server runs Postgres embedded in
  the process (PGlite) and keeps its data in `.data/`. This page calls that the embedded
  database. With `DATABASE_URL`, the server uses that Postgres. The SQL is the same either
  way.
- **The app asks the API under `/api`** on its own address, so there is no CORS to set up.
- **The API describes itself** at `/openapi.json` (OpenAPI 3.1), worked out from the
  validators the routes run.
- **`npm test` writes to every resource**, including ones you add later, using each
  resource's generated example.
- **An open page waits while the API restarts** (from 0.8.0). The development server holds
  what the page asks for, up to half a minute, and passes it on once the API is there.
  Where the API stays away for three seconds it says so once in the terminal.

A project created with `--tests playwright` can also run its app in a browser, with
`npm run test:e2e`. Run `npx playwright install chromium` once before it, which downloads
the browser.

The run starts the service, with its records in memory, and the built app, on ports of
their own. For every resource with a page it opens the list, makes a record through the form,
reads it, changes it and removes it, makes the moves its
[state](/formationjs/guides/schemas/#a-field-that-is-a-records-state) allows, and types one
value the schema refuses. It does so in light, in dark and at a phone's width. On each page
it stops at, nothing may run off the screen sideways, text has to stand out by at least
4.5 to 1, and every control has to have a name. It does not measure text over a picture,
and `test/browser/look.ts` lists what else it cannot. In a project that asks who is
calling it signs in at the development provider, or stands in for the proxy.

From 0.8.1 the run goes by what a record's page shows. Where `layout.details` names the
fields it looks for the text of those and of no other. It moves a record only where the
resource has `update`, which is where the page has the buttons. And it fills in a field
that may have one of several shapes (`oneOf`). The run of 0.8.0 failed for all three, with
nothing wrong in the app.
[Templates](/formationjs/reference/templates/#a-browsers-run-of-the-app) has that by
template.

A Rust project runs with cargo: `cargo run` serves the API with its records in memory, and
`cargo test` tests it. In `rust-fullstack` and `rust-fullstack-single` the app is in
`web/`: there, `npm install` and `npm run dev` start both halves, and `npm test` needs a
`cargo build` first. So does `npm run test:e2e`, which is in `web/` too. Rust needs version
1.94 or newer.

A Rust project has no `sync` and no `migrate` script, and formation is not installed in
it. So the commands on the rest of this page are written differently there, and are run in
the project's root:

| This page says    | In a Rust project                               |
| ----------------- | ----------------------------------------------- |
| `npx formation`   | `npx @formationjs/cli`                          |
| `npm run sync`    | `npx @formationjs/cli sync`                     |
| `npm run migrate` | `cargo run -- migrate`, with `DATABASE_URL` set |

Without `DATABASE_URL` the records are in memory and there is nothing to migrate.

## `formation.config.json`

[`formation.config.json`](/formationjs/reference/glossary/#formation-config-json) is the
file at the project's root that lists the project's resources and the choices made for
it. A `fullstack` project is created with this one:

```json
{
  "$schema": "./node_modules/@formationjs/cli/formation.config.schema.json",
  "server": {
    "api": "hono",
    "db": "postgres",
    "client": "fetch",
    "auth": "none",
    "out": "src/resources",
    "app": "src/app.ts",
    "migrations": "migrations",
    "openapi": "/openapi.json"
  },
  "web": {
    "state": "zustand",
    "ui": "mui",
    "list": "page",
    "app": "src/web/pages.tsx",
    "theme": { "mode": "light" }
  },
  "resources": [{ "schema": "schemas/task.json" }]
}
```

It is plain JSON and yours to edit. Change it, then run `npm run sync`, which writes the
generated files again to match. Its keys are a closed set, and an unknown key is refused.
[Configuration](/formationjs/reference/configuration/) lists every one.

## Adding and changing resources

Write a schema for the new kind of record.
[Getting started](/formationjs/getting-started/) shows a small one, and
[Writing a schema](/formationjs/guides/schemas/) says what a schema can hold. Then:

```bash
npx formation add schemas/customer.json
npm run migrate
```

The first line adds the resource to `formation.config.json`, generates
`src/resources/customers/`, mounts it in `src/app.ts` and lists its page in
`src/web/pages.tsx`. It also writes a
[migration](/formationjs/reference/glossary/#migration): a SQL file in `migrations/`, here
one that creates the resource's table. `npm run migrate` applies it.

**Leave `npm run migrate` out while `npm run dev` is running on the embedded database.**
In a TypeScript project created from 0.7.0 on, `npm run dev` applies a new migration itself
and starts the API again. It names the file first:

```text
Applying 0002_create_customers.sql from migrations/ to the embedded database.
```

Do not run `npm run migrate` beside it: a database in a folder is one process's at a
time. There is one exception. A migration that deletes data is not applied by itself (from
0.8.0): `npm run dev` says that it waits, and `npm run migrate` in another terminal is then
how it goes on ([Changing a resource](#changing-a-resource)).

With `DATABASE_URL` set, nothing is applied for you, and `npm run migrate` is still the
step. `npm run dev` waits for it and is then back by itself (from 0.8.0). `npm start` ends,
and says to run it.

### A resource like one you have

A new kind of record often has the same rules and the same layout as one the project has
settled. `--like` copies them from a resource the config already has:

```bash
npx formation add schemas/order.json --like task
```

- **What it copies:** `label`, `operations`, `access`, `records`, `moves` (from 0.8.0),
  `follow` and `layout`. The run prints what it copied.
- **What it never copies:** which schema the entry is, what the resource is called or
  known by (`name`, `key`, `plural`), and a `wake`.
- **How to name the one to copy:** by its resource's name (`task` and `Task` are the same
  name) or by its schema's path.
- **A flag you give wins** over what would be copied.

A copied part can name a field the new schema does not have. A `layout` that places
`dueOn` is no use to an order, which has no `dueOn`. The run then stops with nothing
written, and its last words are the flag that leaves those parts out:

```text
error Order is not like Task in every part --like copies. "layout.form" names "title", "priority", "notes", "dueOn"; "layout.list" names "title", "priority", "dueOn", "done"; "layout.details" names "title", "priority", "dueOn", "notes": Order has no field of those names. Nothing was left out for it. Leave those parts out yourself, and write them in the config afterwards if one is wanted: --without layout.form,layout.list,layout.details [project/config-invalid]
```

Run the same command with that flag:
`npx formation add schemas/order.json --like task --without layout.form,layout.list,layout.details`.
`--without` takes `label`, `operations`, `access`, `records`, `moves`, `follow`, `layout`,
or one part of a layout.

### Every schema in a document

A [document](/formationjs/reference/glossary/#document) is an OpenAPI or JSON Schema
file, which can hold many schemas. `--all` adds one resource for each of them:

```bash
npx formation add api/openapi.yaml --all --dry-run
npx formation add api/openapi.yaml --all --except NewPet
```

Only an object can be a record, so an enum or a list is passed over, and so is a schema
whose name is taken (`Error`). The run says which and why. It cannot tell a record from a
request body: `NewPet` beside `Pet` would be a second table. That is what the dry run is
for, and `--except`.

Run again, it adds what the document has gained and leaves the entries that are there as
they are. It does not remember `--except`, so give it again.

### Changing a resource

A change to a schema can write a migration that deletes data. Taking a field out drops its
column, and a renamed field is written as a drop and an add. Such a file says
`DESTROYS DATA` at its top, and `npm run dev` does not apply it (from 0.8.0). It says which
file it is and what would go, and waits, with the API stopped. Read the file. If the data
is to go, run `npm run migrate` in another terminal. If you renamed a field, make the file
the rename and save it. In a project created from 0.8.1 on the file waits for as long as
it has a statement that deletes, whatever its comments say, so take the `DESTROYS DATA`
lines out last.
[Resources](/formationjs/guides/resources/#the-table-and-migrations) says how.

To change a resource, change its schema and run:

```bash
npm run sync       # writes, say, migrations/0002_alter_tasks.sql
npm run migrate
```

`npm run sync` is `formation sync`. [Sync](/formationjs/reference/glossary/#sync) writes
again every resource and the files that are about all of them, and writes a migration when
a table changed. As with `add`, leave `npm run migrate` out while `npm run dev` is running
on the embedded database.

- **An edited generated file stops the run.** If somebody has edited a generated file
  that the run would change, the run shows the lines that differ and writes nothing.
  [When you have edited a generated file](#when-you-have-edited-a-generated-file) says
  what to do then.
- **Taking a resource out of the config deletes its table.** The next sync deletes the
  resource's generated files. An edited one is left, with a warning. It also writes a
  migration that drops the table and every record in it. Nothing is dropped until the
  migration is applied, which here waits for you, so read it first.
- **`add` for a schema already in the config changes what its flags name and keeps the
  rest of the entry** (from 0.8.1). The run says what it kept (`project/entry-kept`). To
  take an option out, edit the config and run `npm run sync`.
- **Before 0.8.1 it wrote the entry again, and could drop a table.** A `--plural` given
  the first time and left out the second was gone, and the resource moved folder and
  table: the migration dropped the old table and its records. `name`, `key` and
  `operations` were what that run's flags said, also where you had written them in the
  config by hand, and a `label` was dropped. With an older formation, change an entry in
  the config and run `npm run sync`.
- **The server never migrates a database that has tables.** Starting it sets up an empty
  database. With migrations pending it says to run `npm run migrate`, and ends, or waits
  under `npm run dev`. The one exception is `npm run dev` on the embedded database, above.

Commit `.formation/manifest.json` and `migrations/snapshot.json` with the rest. The first
is formation's record of the files it wrote. The second is its record of the tables the
last migration left behind, and the next migration is worked out from it.

### A field only your code can fill

Some fields only your code can fill. Say every document must have an `owner`, and a client
may not send it: the field is read-only and required. formation fills keys, timestamps and
defaults itself, but it cannot know the owner.

The run warns `resource/managed-unfilled`. `memoryRepositories` and `postgresRepositories`
in `src/app.ts` then take a `managed` argument: for each such resource, a function that
returns those fields. `src/server.ts` and the tests are yours and are not regenerated, so
they stop compiling until you pass it. In `src/server.ts`, put the first line above the
`const listening = await listen(` statement. The second is the `createApp` call inside
that statement, with `managed` added:

```ts
const managed = { documents: () => ({ owner: "someone" }) };

createApp(postgresRepositories(database.client, managed), INFO, identify, undefined, {
  leaving: leaving.signal,
}),
```

In a project created before 0.8.0 the call ends at `identify`. Change what is inside
`postgresRepositories` and leave the rest as it is.

In the tests it is `memoryRepositories(managed)`.

## When you have edited a generated file

The short answer: the next run stops, shows the lines that differ, and writes nothing.
Your edit is safe until somebody passes `--force`. To keep the change, move it out of the
generated file, to the place it belongs. Then the run goes through.

### Which files are generated, and which are yours

A generated file says so in its first two lines:

```ts
// Generated by @formationjs/cli. The next run writes this file again, and stops if it was
// edited: code of your own goes in a file beside it.
```

In a project those are every file `add` and `sync` wrote under `src/resources/`, and the
modules about every resource: `src/app.ts`, `src/web/pages.tsx`,
`src/web/resource-map.tsx` and `src/web/theme.ts`.

Yours are the schemas, `formation.config.json`, and every file the template wrote when the
project was created: `src/server.ts`, `src/auth.ts`, `src/web/App.tsx`, the tests, the
`Dockerfile`, everything under `deploy/`. No `add` and no `sync` writes those again. A
migration is yours too, once it is written, and its first line says so.
`migrations/snapshot.json` is formation's: commit it, and do not edit it.

formation knows an edit by a record it keeps: `.formation/manifest.json` holds a hash of
each file as formation wrote it. Commit that file, so the rule holds for your teammates
too. Your formatter leaves a generated file as it was written, because formation formats
it with the project's own Prettier configuration.

### What the next run does

Say somebody opened `src/resources/tasks/TaskDetails.tsx`, which draws one task. They took
the Id off the page, and shortened the label "Due On" to "Due". The next `npm run sync` or
`npx formation add` prints this, and ends with an error:

```text
Refusing to overwrite a file changed since formation wrote it:
  src/resources/tasks/TaskDetails.tsx
    @@ -34,8 +34,6 @@
               "& dd": { m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
             }}
           >
    -        <dt>Id</dt>
    -        <dd>{record.id}</dd>
             <dt>Title</dt>
             <dd>{record.title}</dd>
             <dt>Notes</dt>
    @@ -56,7 +54,7 @@
                       ? "High"
                       : String(record.priority)}
             </dd>
    -        <dt>Due On</dt>
    +        <dt>Due</dt>
             <dd>
               {record.dueOn === undefined
                 ? "Not set"
    This file draws a screen. Order, sections and columns are "layout" on the resource in
    formation.config.json. Colours are "theme" under "web", and with shadcn the app's own
    stylesheet as well. A part of your own goes in a component beside it.
Nothing was written. --force replaces the file and discards these lines.
```

How to read it:

- **Nothing was written.** Not the edited file, and no other file either. A change to a
  schema that was waiting for this run has not been applied.
- **A line that begins `-` is formation's.** It is what formation would put back.
- **A line that begins `+` is yours.** It is what `--force` would throw away. Here the
  team's first change took lines out and added none, so it shows only as two `-` lines.
- **The sentences under the lines say where a change like that belongs.** A file that only
  draws a screen (a form and its controls, a table, a record, a page) is changed by
  `layout`, by `theme`, or by a component of your own. Every other generated file follows
  from the schema and the config, and is changed there, or by code in a file beside it.

A terminal shows the first forty lines of each file. `--json` has all of them
([From an AI agent](/formationjs/guides/agents/)). `formation generate`, which writes one
form outside a project, stops in the same way but only names the file.

### What `--force` throws away

`npx formation sync --force` writes every generated file again. In each edited file your
lines are gone and formation's are back. It does not ask twice, and it leaves nothing
beside the file to recover them from. If the edit was committed, git still has it.

To see once more what would go, before it goes, run `npx formation sync --force --diff`.
It writes nothing and shows each edited file's lines. There the signs are the other way
round: a line that begins `-` is yours, because it is what the file would lose.

### Three ways to keep a change

First find where the change belongs.

| What you wanted to change                                                    | Where the change goes                                          |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| what a field accepts, its label, its default, whether a client may send it   | the schema                                                     |
| which operations a resource has, and who may call them                       | `operations` and `access` on the resource, in the config       |
| which word a record's state may go to next                                   | the schema, and `moves` on the resource for who may            |
| a form's sections and columns, a table's columns, what a record's page shows | `layout` on the resource, in the config                        |
| colours, dark mode, corners, density, the font                               | `theme` under `web`, in the config                             |
| what the server does when a record is read or written                        | a file of your own beside the generated ones                   |
| a screen the generated pages do not draw                                     | a component of your own, drawn from `src/web/App.tsx`          |
| middleware, a route of your own, the frame around the pages                  | `src/server.ts` and `src/web/App.tsx`, which are yours already |
| something every project you start should have                                | a template of your own                                         |

The first five rows are data, in the schema or the config. For those, nobody edits a
generated file, so nothing stands in the way of the next run. Then there are three ways to
keep a change.

**1. `layout` and `theme` in the config,** for how a screen looks. In the example above,
the Id comes off a task's page with `layout.details`, which lists the fields a record's
page shows. In `formation.config.json`:

```json
{
  "schema": "schemas/task.json",
  "layout": {
    "details": ["title", "notes", "done", "priority", "dueOn", "createdAt", "updatedAt"]
  }
}
```

The label is not layout. It is the field's `title`, in `schemas/task.json`:

```json
"dueOn": { "type": "string", "format": "date", "title": "Due" }
```

Then run it again:

```bash
npm run sync
```

This time it goes through with no `--force`. The edited file now holds exactly what
formation writes, so there is nothing to refuse. The label is "Due" on the form and in the
table as well, because it now comes from the schema.

If the run stops again, it shows the lines that are left. It may add that formation's own
text for the file has changed too. That is the change you made in the config, so some of
the lines shown are now formation's doing. Move each line you still want to keep. When none
of the lines marked `+` is one you want, run `npx formation sync --force`.

[How a screen looks](#how-a-screen-looks) has every key of `layout` and `theme`.

**2. A file of your own beside the generated one,** for what is not data. formation never
writes, changes or removes a file it did not generate, also inside a resource's folder.
Say the server should log each new task. The generated repository is the code that stores
a task, so wrap it, in a new file, `src/resources/tasks/announced.ts`:

```ts
import type { TaskRepository } from "./repository";

// The same repository, which also says each new task's title to `tell`.
export const announced = (
  tasks: TaskRepository,
  tell: (title: string) => void,
): TaskRepository => ({
  ...tasks,
  create: async (input) => {
    const result = await tasks.create(input);

    if (result.kind === "created") tell(result.record.title);

    return result;
  },
});
```

Then hand the wrapped repository to the app in `src/server.ts`, which is yours. Three
changes there. Import `announced`, with the other imports at the top:

```ts
import { announced } from "./resources/tasks/announced";
```

Put these two lines above the `const listening = await listen(` statement:

```ts
const repositories = postgresRepositories(database.client);
const tasks = announced(repositories.tasks, (title) => console.log(`New task: ${title}`));
```

Inside that statement, `createApp` is handed `postgresRepositories(database.client)`. Hand
it the wrapped one there, and leave what comes after:

```ts
createApp({ ...repositories, tasks }, INFO, identify, undefined, {
  leaving: leaving.signal,
}),
```

This logs a task created one at a time. Tasks taken in from a CSV file
([A file of records taken in](/formationjs/guides/resources/#a-file-of-records-taken-in))
are stored through `createAll` and not through `create`, so wrap that as well if it
matters.

A screen works the same way: a component of your own, in a file of your own, that draws
the generated parts. [A screen of your own](#a-screen-of-your-own) has one.

**3. A template of your own,** when the change belongs in every project you start. A
template holds the files that are written once, such as the frame and the entry point
with your middleware in it, and the config a project starts with. It cannot change what a
generated file holds. [A template of your own](#a-template-of-your-own) says how
to make one.

## How a screen looks

Two keys of `formation.config.json` say what the app looks like, as data (from 0.7.0).
Change either and run `npm run sync`. No generated file is edited by hand for it.

### `layout`: where a resource's fields go

[`layout`](/formationjs/reference/glossary/#layout) is a key of a resource's entry. For
the `tasks` resource a project starts with:

```json
{
  "schema": "schemas/task.json",
  "layout": {
    "form": [
      {
        "title": "What",
        "columns": 2,
        "fields": ["title", "priority", "notes"],
        "wide": ["notes"]
      },
      { "title": "When", "fields": ["dueOn"] }
    ],
    "list": ["title", "priority", "dueOn", "done"],
    "details": ["title", "priority", "dueOn", "notes"],
    "detailsBlank": "hide"
  }
}
```

After `npm run sync`, the form has two sections. "What" has two columns, with the notes
across both. The table shows those four fields as its columns, in that order. A task's own
page shows four fields, and leaves out a field that holds nothing.

| Key            | What it says                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `form`         | the form's sections, in order. Each has `fields`, and may have a `title`, `columns` (1, 2 or 3) and `wide`                            |
| `wide`         | those of a section's fields that take a whole row                                                                                     |
| `list`         | the fields that are the table's columns, in order. A field not named has no column                                                    |
| `details`      | the fields a record's own page shows, in order. A field not named is not shown                                                        |
| `detailsBlank` | `"show"` (the default) writes "Not set" for a field that holds nothing. `"hide"` leaves the field out, name and all                   |
| `under`        | related records drawn under one record on its own page (from 0.8.2): each is `{ "list", "by" }`, and `"as": "stream"` for a live feed |

- **A field the form's layout does not name is still drawn.** It comes after the sections,
  and the run says which fields those are. The example leaves out `done`, so the sync
  says:

  ```text
  info Task's form has a field that no section of its layout names: "done". It is drawn after the sections, in the schema's order. Name it in a section to place it. at resources.0.layout.form [project/layout-unplaced]
  ```

  So a field added to the schema later shows up in the form with nothing done.

- **A field `list` or `details` does not name is not shown there,** and the run says which
  those are too (from 0.8.0), under the same code. The key, the server's own dates and a
  field the form is given are not mentioned.
- **Columns become one on a narrow screen.**
- **With no `details`, a record's page is read in the form's sections.**
- **A switch that is off and a zero are answers.** `"hide"` still shows them.
- **Only a record's top-level fields are placed.** A group or a list is one unit, placed
  by its name.
- **A name that cannot be placed is refused.** A field the server fills in cannot be in a
  form, for one. The run stops with `project/config-invalid` and lists the fields that can
  be named. So does a field named twice.
- **It is drawn the same under `mui`, `mui@7`, `mui@9` and `shadcn`.**

`layout` has one more key, `given`, for a form that is handed a value by the screen that
draws it. [Forms](/formationjs/guides/forms/) is about that.

`under` lists the records whose foreign key points at this one, on this record's page:
[Related records under a record](/formationjs/guides/resources-in-the-browser/#related-records-under-a-record)
and [A stream under a record](/formationjs/guides/resources-in-the-browser/#a-stream-under-a-record).

### `theme`: colours, dark mode, corners, density and font

[`theme`](/formationjs/reference/glossary/#theme) is a key under `web`, which has to name
an `app`. It works with Material UI and, from 0.8.0, with shadcn/ui.

```json
"web": {
  "state": "zustand",
  "ui": "mui",
  "list": "page",
  "app": "src/web/pages.tsx",
  "theme": {
    "mode": "system",
    "primary": "#0b6e4f",
    "secondary": "#c2410c",
    "radius": 10,
    "density": "compact",
    "font": "Inter, system-ui, sans-serif"
  }
}
```

After `npm run sync`, the app follows the reader's system into dark mode, its buttons are
green, its corners are rounder and its controls are smaller.

| Token                  | What it takes                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `mode`                 | `light`, `dark`, or `system` for whichever the reader's system asks for                                                  |
| `primary`, `secondary` | a colour, as `#rgb` or `#rrggbb`                                                                                         |
| `radius`               | how round a corner is, in pixels: a whole number from 0 to 32                                                            |
| `density`              | `comfortable` or `compact`. Compact is smaller controls and less room between them                                       |
| `font`                 | a font family as CSS writes one. No font is fetched, so name one the reader's machine has, and end with a generic family |

- **Each token may be left out.** One left out is the UI library's own.
- **`sync` writes `src/web/theme.ts` from the tokens,** and writes it again on every run.

With Material UI:

- **The app's entry,** `src/web/main.tsx`, hands the theme to `ThemeProvider`.
- **On a dark page a colour may be written lighter.** Where text in the colour you gave
  could not be read on a dark page, the nearest lighter colour that can be read is used
  (4.5 to 1). On a light page it is the colour you gave.
- **For what the tokens do not reach,** make a theme of your own over the generated one,
  `createTheme(theme, { ... })`, in a file of yours, and hand `main.tsx` yours.

With shadcn/ui:

- **The app's entry** calls `applyTheme` from that module, which sets the kit's `dark`
  class and its CSS variables on the page.
- **A button is filled with `primary`** where that stands out from the page by 3 to 1, and
  otherwise with the nearest colour that does. A link is written in the nearest one that
  can be read (4.5 to 1). That holds on a light page and on a dark one.
- **`secondary` changes nothing,** since the kit has no second brand colour. The run says
  so (`project/theme-unused`).
- **Every other colour is in `src/web/styles.css`,** which is yours.

A project created from `fullstack`, `rust-fullstack` or `rust-fullstack-single` starts
with `"theme": { "mode": "light" }`.

## A screen of your own

`src/web/pages.tsx` is for an app that draws each resource's own page. Beside it formation
writes `src/web/resource-map.tsx` (from 0.7.0), for a screen that is none of those pages:
one that draws several resources, or picks a form while the app runs. It is written again
on every sync, so a schema added to the config is in it after the next one.

`resources` in that module has an entry for each resource, by the name its routes go by.
`Create` in an entry is the resource's form with the saving done. `DetailsOf` draws a
record of whichever resource it is. A small screen that adds a task and shows what was
stored, in a new file, `src/web/QuickTask.tsx`:

```tsx
import { useState } from "react";
import type { ReactElement } from "react";

import type { Api } from "./pages";
import { DetailsOf, resources } from "./resource-map";
import type { RecordIn } from "./resource-map";

const Create = resources.tasks.Create;

export const QuickTask = ({ api }: Readonly<{ api: Api }>): ReactElement => {
  const [made, setMade] = useState<RecordIn<"tasks">>();

  return (
    <>
      <Create api={api} onCreated={setMade} />
      {made === undefined ? null : <DetailsOf {...made} />}
    </>
  );
};
```

Draw it from `src/web/App.tsx`, which is yours. To put it above the list of tasks, import
it there, and in `Shown` wrap the page that is drawn:

```tsx
  return asked.kind === "page" ? (
    <>
      {asked.page.path === "/tasks" ? <QuickTask api={api} /> : null}
      <asked.page.Page api={api} viewer={session.viewer} navigation={NAVIGATION} />
    </>
  ) : (
```

- **`Create` takes the form's own props without `onSubmit`, and `api`.** It creates the
  record with the generated client, puts what the server found wrong beside its field, and
  empties the form once the record is stored. A form that by then holds something else,
  because somebody typed on, is not emptied. Then it hands `onCreated` the record beside
  its resource's name.
- **An entry holds what was generated for its resource and nothing else:** `title`,
  `path`, `key`, `followed`, `given`, `pointsAt`, `clientFor(api)`, `Form`, `useForm`,
  `outcomeOf`, `Create`, `Details`, `ListPage` and `RecordPage`. A resource that cannot be
  created has no `Create`, and to ask for it does not compile.
- **Everything is typed.** There is no `any` in the module, and a screen that reads it
  needs no cast.
- **It imports every form and every page.** A screen that imports it loads them all.
  `pages.tsx` does not import it.
- **A form whose resource has a state with moves** is `given` that state, since
  [the record's page makes the moves](/formationjs/guides/resources-in-the-browser/#a-page-for-one-record).
  So its `Create` has to be handed one.

### A page of its own in the navigation

A page that is no resource's list is a file beside the generated ones and a line in
`src/web/App.tsx`. It is handed what a generated page is: how to reach the API, who is
looking, and how to go elsewhere. A page that lists the tasks that matter most, in
`src/web/FirstPage.tsx`:

```tsx
import { useEffect, useState } from "react";

import { createTaskClient } from "../resources/tasks/client";
import type { TaskWire } from "../resources/tasks/client";
import type { PageProps } from "./pages";

export const FirstPage = ({ api }: PageProps) => {
  const [tasks, setTasks] = useState<readonly TaskWire[]>([]);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  useEffect(() => {
    const left = new AbortController();

    void createTaskClient({ url: `${api.url}/tasks`, fetch: api.fetch })
      .list({ filter: { priority: "high" }, limit: 100 })
      .then((reply) => {
        // An answer that comes after the page has gone is nobody's.
        if (left.signal.aborted) return;

        setTasks(reply.kind === "ok" ? reply.page.items : []);
        setProblem(reply.kind === "ok" ? undefined : "The tasks could not be loaded.");
      });

    return () => left.abort();
  }, [api]);

  return (
    <>
      <h1>First</h1>
      {problem === undefined ? null : <p role="alert">{problem}</p>}
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>{task.title}</li>
        ))}
      </ul>
    </>
  );
};
```

In `src/web/App.tsx`, write this in place of the line that imports `pages`:

```tsx
import { FirstPage } from "./FirstPage";
import { authentication, pages as generated } from "./pages";
```

and this under the imports:

```tsx
/** The app's own page first, and then one for each resource. */
const pages: readonly AppPage[] = [
  { path: "/first", title: "First", shownTo: () => true, Page: FirstPage },
  ...generated,
];
```

The navigation, the addresses and the page the app opens on are read from that list. In a
project created from 0.8.0 on, the project's own tests pass with the page there.

## One cache for the pages

Each generated page asks the API for what it shows and keeps the answer to itself. So two
pages that show one record ask twice, and one does not learn of the other's change.
`"data": "tanstack-query"` under `web` (from 0.8.0) puts one cache between the pages and
the API, made with [TanStack Query](https://tanstack.com/query).

A new project gets it with `--data tanstack-query`. In a project you have, add the key
beside `"list": "page"` and `app`, which it needs, then install the package and sync:

```bash
npm install @tanstack/react-query@^5.108.9
npm run sync
```

`sync` never writes a `package.json`. Until the package is listed there, every run says so
(`project/data-uninstalled`).

- **What is written:** `queries.ts` in each resource's folder, and `src/web/data.tsx`,
  whose `DataProvider` every generated page is drawn under.
- **The API is asked every time a page is shown.** What the cache holds is drawn while the
  answer is on its way. Until it arrives, View, Edit and Remove on a list's rows are
  disabled. So are the buttons on a record's page that move the record along
  ([`x-formation-moves`](/formationjs/guides/schemas/#a-field-that-is-a-records-state)),
  from 0.8.1. In 0.8.0 a press there sent the version the cache held, and the routes
  decided as for the caller who pressed.
- **A write makes every answer the pages hold stale,** so each page on the screen asks
  again, and the rest ask when they are next shown.
- **A cache is one caller's.** It is emptied when somebody signs out, and what it holds is
  dropped when the API answers `401`. It is in memory only, so a reload starts with nothing.
- **What it does not know:** a change somebody else made, and one written round it. On a
  screen of your own, write through `use<Name>Writes(client)` from the resource's
  `queries.ts`, and draw the screen under `DataProvider`. The `Create` of
  `resource-map.tsx` writes round the cache.

The README has the rest of what it holds and does not, under
[One cache for the pages](https://github.com/Scrumrot/formationjs/blob/main/README.md#one-cache-for-the-pages).

## Taking a newer template

The files a template wrote (`src/server.ts`, the `Dockerfile`, the tests) are written
once. When a later formation fixes one, `upgrade` carries the fix into the project, and
then syncs.

Commit your work first. A file that would be merged has to be committed, so that
`git diff` shows what the run did and `git restore` undoes it.

```bash
npx @formationjs/cli@latest upgrade --dry-run    # what would change, and what would not
npx @formationjs/cli@latest upgrade --diff       # and the lines of it
npx @formationjs/cli@latest upgrade
```

- **A file nobody edited is replaced.**
- **A file edited on both sides is merged:** `package.json` by name, any other by line.
- **Where one line changed on both sides, yours is kept.** The template's version is put
  beside it in `.formation/upgrade/`, and the run names the file. Take from it what you
  want and delete that copy. That settles it (from 0.8.0): the next run says so once, and
  the file is not mentioned again until the template changes it once more.
- **Settled means the copy was deleted, here or in a commit** (from 0.8.1). To have it
  settled in every clone, run the upgrade once more after deleting the copy and commit
  what it writes. In a clone of a project that never committed the copy, nothing says it
  was deleted: the conflict is open, and the run puts the copy back and says so. One
  settled under 0.8.0 whose copy no commit has is asked about once more.
- **What you deleted stays deleted.**
- **A schema your config lists is never removed** (from 0.8.0), also where the template no
  longer has it.
- **The run says what became of each file:** merged with the template's changes, already
  as the template has it, or left as it was. It names every line of `package.json` it
  changed, with what it was and what it is.
- **Your version range for the CLI stays.** The range `package.json` has for
  `@formationjs/cli` is the project's, and the run does not change it. It says so when
  that range leaves out the version you are upgrading with. To move the range, say it:
  `npx @formationjs/cli@latest upgrade --cli "^0.8.0"`.
- **What was chosen at create is kept.** The kit, the browser's run and the keys `--data`,
  `--graphql` and `--mcp` wrote are on record in `.formation/manifest.json`, and the run
  goes by that record.

Nothing is fetched. The programs an upgrade runs are git and, where there is Rust,
`rustfmt`. The sync it ends with also runs the modules it reads: a Zod schema with what it
imports, and a Prettier configuration that is a module. From 0.8.1 neither is run as the
same upgrade changed it. A Zod schema the template changed stays as it was, with the
template's version in `.formation/upgrade/`, and a Prettier configuration is gone by from
the next run on. Only a file that a schema imports is run as the upgrade left it. In 0.8.0
both were run as just changed, so with that version read what a template of somebody
else's brings before you upgrade to it. Afterwards run `npm install` and the tests.

Commit `.formation/merged-from.json` once an upgrade has written it, with
`.formation/manifest.json` and any copy in `.formation/upgrade/` you have not dealt with
yet. It holds what each merged file was merged from and the text of each copy you were
shown, and the next upgrade works from it.

A project created before 0.4 has no record of its template. Say it once:
`upgrade --template fullstack`. One created from a template of your own is told where that
is [each time](#bring-projects-up-to-a-changed-template).

### Moving a project to 0.8.2

Nothing in 0.8.2 stops a project that is there. A `sync` changes what is generated, and an
`upgrade` brings three files.

**After a `sync`,** from the generated files:

- **List pages change.** Filters past one row are behind "More filters". A long text field
  gains a contains filter. A generated UUID primary key loses its column: name it in
  `layout.list` to keep it. A foreign key field with no `title` is labelled by its record:
  "Room", and not "Room Id".
- **`<Name>Details.tsx` shows union fields** (`oneOf`). A view of one that you wrote
  beside the component now shows it twice.
- **`client.ts` gains `followOn`** where the list is followed, and `headers` may be
  async. Code of your own that builds a whole client as an object, in a test for example,
  has one more method to give.
- **`schema/blank-allowed` is no longer said of a field no client sends:** one that is
  `readOnly`, or that the service writes the caller into.

**After an `upgrade`,** from the template's files:

- `.gitattributes` keeps text files at LF on every machine, so a first commit on Windows
  does not warn of CRLF for each file. A project that does not upgrade can add the line
  itself: `* text=auto eol=lf`.
- `test/mcp.test.ts` tests the project's MCP endpoint, and is skipped until the config has
  `"mcp": "tools"`.
- `test/browser/app.spec.ts`, where the project has the browser's run, opens "More
  filters" before it looks for a filter there. A project that syncs and does not upgrade
  keeps the old file, which can fail on a list with more than one row of filters.

**On Windows,** `formation` starts `git` and `rustfmt` by their whole path from the search
path (`PATH`), and no longer one that lies in the project's folder. An entry of `PATH`
that is not a whole path (`.`, an empty one, `bin`) is passed over on every system.

**A template of your own** that writes two files whose paths differ only by case
(`src/App.ts` and `src/app.ts`) is refused by `create`, `upgrade` and `check-template`.
Spell them the same, so that one replaces the other, or rename one.

### Moving a project to 0.8.1

0.8.1 is fixes. Four of them ask something of a project that is there already, and the
rest arrive with an upgrade or a sync.

**A resource whose schema's name ends in `Form` is asked about, once.** A schema titled
`Consent Form` was the resource `Consent`. It is now `ConsentForm`, at `/consent-forms`,
in a table of its own. Nothing is renamed unasked: `sync`, `add` and `upgrade` stop at the
entry with `project/config-invalid` and write nothing, until the entry in
`formation.config.json` says which you mean. `"name": "Consent"` leaves everything as it
is. `"plural": "ConsentForms"` has the new folder, path and table made and the old ones
removed, with every row in the old table. The run that goes through writes what it called
each resource into `.formation/manifest.json` (`resources`), and a project whose record
has that list is not stopped again. Commit the record as before.

**With Zustand, a Zod schema exported as `profileForm` is `profileSchema` in the form's
folder,** as it has been for one exported as `Profile`. Change the import where you take
the schema from that folder. With the other three libraries such a form did not compile.

**A template of your own is held to more.** One with a file whose name is not one place
inside the project, a `HEAD`, or a toolchain named by its path is refused from this
release. `formation check-template` names each one, and
[A template of your own](#a-template-of-your-own) says what the names are.

**A project whose migrations directory is, or holds, the directory its resources are
written in is refused,** and so is a resource whose folder would be the migrations
directory. One that 0.8.0 wrote so keeps its tables by moving its migrations and not by
another `plural`. The refusal says how.

**After an `upgrade`,** from the template's files:

- `npm run dev` goes by a migration's statements as well as its `DESTROYS DATA` lines.
- In a `fullstack` project, what serves the app answers a page's call to `/api/mcp` with
  the tools' own 403, and gives a browser the app at an address under `/assets/`, where a
  resource called Asset has its records.
- The project's tests wait up to five seconds for what they ask the app to draw
  (`test/jsdom.setup.ts`), where they gave up after one.
- A config or a schema saved with a byte order mark is read by the project's tests, its
  browser run and `npm run dev` as `formation` reads it.
- A Rust project is built on the image `rust:1-slim` names today.

**After a `sync`,** from the generated files:

- A route written in Rust answers a request with two `Content-Type` lines 415, as the
  TypeScript ones do.
- A resource called `Task List` beside a `Task`, `Refusal`, `Graph` or `Query`, and a form
  called `Field` or `Of`, compile. Each met a name the generated code uses for something
  else.

### Moving an older project to 0.8.0

**After an `upgrade`,** from the template's files:

- `npm run dev` waits before a migration that deletes data, and waits for
  `npm run migrate` where there is a `DATABASE_URL`. Until then a project keeps what it was
  created with: one created by 0.7.0 applies such a migration as soon as it is written.
- An open page waits for the API while it restarts.
- `src/server.ts` passes the signal that closes a
  [followed](/formationjs/guides/resources/#a-list-that-is-followed) list's connections in
  order. In a project that follows a list, `sync` gives the three lines until they are there.

**After a `sync`,** from the generated files:

- A followed list's page says what is new, and the list gets a hook, `use<Name>Follow`.
- What is generated for shadcn/ui is written again: 0.8.0 changed how it looks.
- A repository of your own for a followed resource with an `updatedAt` has one more method
  to give, `changed`. It does not compile until it has it.

**Where the web and the API are deployed apart, deploy the API first.** A page from 0.8.0
that follows a list asks to be told of changes, and an older API refuses that with a `422`.

### Moving an older project to 0.7.0

Three things in 0.7.0 reach a project created before it.

**One line in `src/web/session.ts`, in a project that signs people in.** From 0.7.0 a
page is told who is looking: the viewer has a `subject`, the name the service knows them
by, beside its roles. `session.ts` is yours, so the first `npm run sync` with 0.7.0 leaves
it as it is, and it stops compiling at the one place that makes a viewer. Where it says
`{ kind: "signed-in", roles: caller.roles }`, write:

```ts
{ kind: "signed-in", subject: caller.subject, roles: caller.roles }
```

In a Rust project the file is `web/src/web/session.ts`.

Then read [Moving an older project to 0.8.0](#moving-an-older-project-to-080), above.

**`npm run dev` applies migrations itself only after an upgrade.** That is in
`package.json` and `src/server.ts`, which are the template's files. A project created
earlier keeps its own until `upgrade` carries the new ones in.

**`theme` needs the key, and an entry that uses it.** The entry, `src/web/main.tsx`, is
written once. `upgrade` carries the template's new entry in and does not change the
config. Where the entry it wrote imports `./theme` and the key is not there, the run says
so (`project/upgrade-left`). Add the key under `web` and run `npm run sync`:

```json
"theme": { "mode": "light" }
```

Without an upgrade, add the key and sync, then change `main.tsx` yourself: import
`ThemeProvider` from `@mui/material` and `theme` from `./theme`, and put
`<ThemeProvider theme={theme}>` round `<CssBaseline />` and `<App />`.

## Pages for an API that is not yours

A project does not need a server of its own. Leave `api` out of the config and keep
`client`, and the client calls the routes the schema's own OpenAPI document describes.
What is written is the client, the forms and the pages, and no server:

```json
{
  "server": { "client": "fetch", "out": "src/resources" },
  "web": { "state": "zustand", "ui": "mui", "list": "page", "app": "src/web/pages.tsx" },
  "resources": []
}
```

Then add the API's document with `--all`, as
[above](#every-schema-in-a-document). In a front end you already have, `formation adopt`
writes this config for you:
[In an app you already have](/formationjs/guides/existing-app/#the-app-as-a-project).

- **A record's routes are found by what they answer with,** not by their paths. Contacts
  served at `/people` are found there.
- **Paging uses the API's own parameters:** a limit and an offset, or a page's number and
  size. Where the API answers with everything, paging is done in the browser.
- **A form asks only for the fields the API accepts** when a record is created or
  changed. Any other field is shown and cannot be filled in.
- **What cannot be called is left out,** and the run says why: a route that needs a
  parameter no page could give, or a collection under another record
  (`/teams/{team}/contacts`).
- **There is no filtering or sorting.** A document does not say which parameter compares
  what.

You give the client the API's address: `url`, or `api.url` for the pages. Three more
things are yours to settle.

- **If the API needs a token,** add it through the client's `headers` or `fetch` option.
- **The browser calls the API directly,** so the API has to allow requests from the
  page's origin (CORS).
- **Never put a secret in a page.** Anyone can read it there. If the API asks for one, put
  a service of yours between the page and the API.

## A template of your own

A template is a directory, given as a path that starts with a dot or is absolute:

```bash
formation create my-api --template ./templates/api
```

A bare word is always one of the built-in templates, so a mistyped id is never a directory
that happens to be nearby. The quickest start is a copy of a built-in one:

```bash
cp -r node_modules/@formationjs/project/templates/service ./templates/api
```

A template holds what is decided once (the layout, the toolchain, the entry point) and no
resource, route or table: those are generated from its starter schemas.

```text
templates/api/
  formation.template.json     the manifest
  base/                       what every project gets
  api/express/                what choosing --api express adds or replaces
  auth/oidc/                  what choosing --auth oidc adds or replaces
  ui/shadcn/                  what choosing --ui shadcn adds or replaces (from 0.8.0)
  ui/shadcn+oidc/             what only those two choices together need (from 0.8.0)
  tests/playwright/           what choosing --tests playwright adds (from 0.8.0)
```

A project is `base` with the chosen folders laid over it. A file in a layer replaces the
base's file at the same path, except `package.json`, which is merged key by key. `{{name}}`,
`{{slug}}`, `{{crate}}`, `{{api}}`, `{{ui}}` (from 0.8.0) and `{{cli}}` are filled in. A
path segment that starts with `_` is written with a dot (`_gitignore` becomes
`.gitignore`). Every file is formatted as the project is created, so one that does not
parse stops the create.

The manifest:

```json
{
  "formation": 1,
  "label": "API",
  "summary": "Our house service: Hono or Express on Postgres",
  "config": {
    "server": {
      "api": "hono",
      "db": "postgres",
      "client": "fetch",
      "out": "src/resources",
      "app": "src/app.ts",
      "migrations": "migrations",
      "openapi": "/openapi.json"
    },
    "resources": [{ "schema": "schemas/task.json" }]
  },
  "options": { "api": ["hono", "express"] }
}
```

`config` is the `formation.config.json` a project starts with. `options` is what the
template leaves open: `api`, `auth`, `ui` and `tests` (the last two from 0.8.0), each with
its default first. You cannot add an option of your own, or a choice of your own to `api`,
`auth` or `ui`. Nothing in a template is run when a project is created, so starter schemas
have to be documents, not Zod modules. Links, files that are not text and paths that leave
the project are refused by name.

A template brings its own `package.json`, `tsconfig.json` and server, and the generated
code asks three things of them:

- **Packages of types.** `@types/node` for every TypeScript API, `@types/express` with
  Express, and `@types/react` with a `web` section. The check below cannot tell that one is
  missing: the project's own type check does.
- **Compiler settings.** `"strict": true`, `"target": "ES2022"` or later, and `node` among
  `types` where that is set. With a `web` section, also `"jsx": "react-jsx"`, and `DOM` in
  `lib` where that is set. Not `noPropertyAccessFromIndexSignature`. With
  `"module": "NodeNext"`, put `"imports": "js"` under `server` in the manifest's `config`.
- **The rule about a write from another site.** Copy the file that holds it,
  `src/cross-site.ts` in the `service` template, and do not write it again. A server that
  cannot use the file has to keep the same rule, and TEMPLATES.md writes it out exactly.

Check a template before anybody creates from it:

```bash
formation check-template ./templates/api
```

It takes a built-in template's id too. For `service` it says:

```text
  sound  --api hono --auth none  72 files
  sound  --api hono --auth oidc  73 files
  ...
  sound  --api fastify --auth client-certificate  73 files
Checked service (Service template, every one of the 9 ways its options combine)

Reading a project is not building it. Create one and run its own tests:
  formation create ./try --template service
```

It puts every combination of the template's options together, generates from each, formats
the files as `create` does, and reads each project for a file imported and not there, a
package imported and not listed, a name taken from a generated file that does not export
it, and a variable formation does not have. From 0.8.0 it also finds a file that does not
parse, a folder beside `base` that is no option (`auths/`), a `node_modules` or `.git`
inside a layer, and a template with no `package.json`. It writes nothing and runs nothing,
so then create a project from the template and run its tests.

From 0.8.1 a template is refused for more, by `create`, `upgrade` and the check alike,
with the file's name and nothing written:

- **A file whose name is not one place inside the project.** The name asked about is the
  one it would be written under, so a folder `_.` is `..`. No part of it is `.` or `..`,
  holds a backslash or a colon, ends in a dot or a space, is a name Windows keeps for a
  device (`aux.ts`), or has the shape of a Windows short name (`git~1`). It is refused on
  every system, since a template is checked on one and used on another.
- **`.git` and `node_modules` however they are spelt.** `_GIT/hooks` is a repository's
  hooks on a disk that ignores case, and git runs what is there. The same goes for a
  file formation writes: `Formation.Config.json` is the config on such a disk.
- **A file that has a program run by being there.** A `rust-toolchain.toml` that names a
  toolchain by its path, since formation starts the `rustfmt` of the toolchain named
  there: name a channel. And a file called `HEAD`, since with three more beside it git
  takes the folder for a repository and runs what its `config` names.
- **A file with a NUL character in it,** which is not text. A text can write the
  character as an escape.
- **A link among the option folders,** as a link in a layer was already.

0.8.0 wrote the first two outside the project or into its repository, and its check
called such a template sound.

### Bring projects up to a changed template

A change to your template reaches a project when somebody runs `upgrade` in it, with its
work committed:

```bash
npx @formationjs/cli@latest upgrade --template ../api-template --dry-run
npx @formationjs/cli@latest upgrade --template ../api-template
```

- **Give `--template` each time.** The project's record holds the template's `label` and
  not its path, since that differs from one machine to the next (from 0.8.0).
- **A template with another label is refused.** `--change-template` says that the other one
  is meant (from 0.8.0). Files only the old template had are then removed where nobody
  edited them, so read a dry run first. If you change your template's label, every project
  needs the flag once.
- **`formation.config.json` is not changed.** A change to `config` in your manifest reaches
  new projects only. From 0.8.1 a template that holds a `formation.config.json`, or
  anything under `.formation/`, is refused by `upgrade` as it is by `create`.
- **A module of yours that the project's config lists as a schema is left as it was**
  (from 0.8.1), with your version in `.formation/upgrade/`. The sync an upgrade ends in
  would run it before anybody there had read it.
- **A conflict is settled in every clone** once the upgrade has been run again after the
  copy was deleted, and what it wrote is committed (from 0.8.1).

[TEMPLATES.md](https://github.com/Scrumrot/formationjs/blob/main/packages/project/TEMPLATES.md)
is the full guide, and ships in `@formationjs/project` beside the templates.
