---
title: Projects
description: Create a whole project with npm create formation, pick a template, and keep it in step with its schemas with add and sync.
sidebar:
  order: 4
---

A project is a service, or an app with its service, that runs and passes its own tests as
created. After this page you can pick a template, know what is in the project it makes,
and grow it one schema at a time.

```bash
npm create formation@latest my-app -- --template fullstack
cd my-app
npm install
npm run dev
```

`npm create formation` is `formation create` under the name npm looks for. With the CLI
already at hand, `npx @formationjs/cli create my-app --template fullstack` does the same.

## The templates

| `--template`            | What it makes                                                                          | `--api` | `--auth` |
| ----------------------- | -------------------------------------------------------------------------------------- | ------- | -------- |
| `service`               | an HTTP API on Hono, Express or Fastify, and Postgres. The default                     | yes     | yes      |
| `fullstack`             | that service, and a React app in front of it (Vite and MUI), a page for every resource | yes     | yes      |
| `rust-service`          | the same API as a Rust crate, on axum and Postgres                                     | no      | yes      |
| `rust-fullstack`        | the Rust service, and the same React app in a package of its own, `web/`               | no      | yes      |
| `rust-fullstack-single` | the Rust service and the React app as one container: the service serves the built app  | no      | yes      |

[Templates](/formationjs/reference/templates/) has each one's starting config.

- **`--api`** is `hono` (the default), `express` or `fastify`, for the two TypeScript
  templates. It swaps the one file that puts the app on a port, and its dependencies.
- **`--auth`** is `none` (the default), `oidc` or `client-certificate`.
  [Signing in](/formationjs/guides/signing-in/) is about the last two.
- **`--name`** is the package name, by npm's rules for a new package. Left out, it is made
  from the directory's name.
- **`--force`** writes into a directory that already has files, replacing files of the same
  name, and lists the ones it replaced that formation had not written.
- **`--dry-run`** says what it would write and writes nothing.

Every project starts with one resource, `tasks`, from `schemas/task.json`.

## What is in a project

For a `fullstack` project:

| Path                         | What it is                                                                | Who owns it          |
| ---------------------------- | ------------------------------------------------------------------------- | -------------------- |
| `schemas/`                   | one schema per resource                                                   | you                  |
| `formation.config.json`      | which schemas are resources, and what each is generated for               | you                  |
| `src/resources/<name>/`      | a resource: validator, repository, routes, table, client, pages           | generated, then you  |
| `src/app.ts`                 | every resource mounted on one app                                         | generated            |
| `src/web/pages.tsx`          | every resource's page, and who each is shown to                           | generated            |
| `migrations/*.sql`           | how the database gets from one version of the schemas to the next         | written once, yours  |
| `migrations/snapshot.json`   | the tables the last migration left behind                                 | formation: commit it |
| `src/server.ts`              | the entry point: database, migrations, listen                             | you                  |
| `src/auth.ts`                | how a caller is identified                                                | you                  |
| `src/web/App.tsx`            | the frame around a page: the bar, the navigation, errors                  | you                  |
| `src/web/session.ts`         | who is looking, and what requests are sent with                           | you                  |
| `test/`                      | the app over HTTP, in memory and on Postgres, and in a browser's document | you                  |
| `Dockerfile`, `compose.yaml` | the project as one image, and that image beside a real Postgres           | you                  |
| `.github/workflows/ci.yml`   | typecheck, test, build and an image build, on every push                  | you                  |
| `deploy/kubernetes/`         | the project on a cluster: a base, and an overlay per place                | you                  |
| `deploy/terraform/aws/`      | a cluster, a Postgres and a registry on AWS                               | you                  |

A `service` project is the same less the app. The files you own are written once and never
regenerated: put middleware and routes of your own in `src/server.ts`, around the app
`createApp` returns.

## Running it

```bash
npm run dev       # the app on http://localhost:5173, the API on http://localhost:3000
npm test
```

- **No database to install.** Without `DATABASE_URL`, the server runs Postgres embedded in
  the process (PGlite) and keeps its data in `.data/`. With it, it uses that Postgres. The
  SQL is the same either way.
- **The app asks the API under `/api`** on its own address, so there is no CORS to set up.
- **The API describes itself** at `/openapi.json` (OpenAPI 3.1), worked out from the
  validators the routes run.
- **`npm test` writes to every resource**, including ones you add later, using each
  resource's generated example.

A Rust project runs with cargo: `cargo run` serves the API with its records in memory, and
`cargo test` tests it. In `rust-fullstack` and `rust-fullstack-single` the app is in
`web/`: there, `npm install` and `npm run dev` start both halves, and `npm test` needs a
`cargo build` first. Rust needs version 1.94 or newer.

## Adding and changing resources

Write a schema, then:

```bash
npx formation add schemas/customer.json
npm run migrate
```

That adds the resource to `formation.config.json`, generates `src/resources/customers/`,
mounts it in `src/app.ts`, lists its page in `src/web/pages.tsx`, and writes a migration
that creates its table. `npm run migrate` applies it.

To change a resource, change its schema and run:

```bash
npm run sync       # writes, say, migrations/0002_alter_tasks.sql
npm run migrate
```

`npm run sync` is `formation sync`. It regenerates every resource and the files that are
about all of them, and writes a migration when a table changed.
[Resources](/formationjs/guides/resources/) says how to read one before it runs.

- **Edited files are safe.** A generated file you edited stops the whole run, with nothing
  written, unless you pass `--force`.
- **What the config no longer produces is removed.** Take a resource out of the config and
  the next sync deletes its files (an edited one is left, with a warning) and writes a
  migration that drops its table.
- **`add` for a schema already in the config replaces its entry.** Repeat every option you
  want kept, such as `--plural`.
- **The server never migrates a database that has tables.** Starting it sets up an empty
  database. With migrations pending it stops and says to run `npm run migrate`.

Commit `.formation/manifest.json` and `migrations/snapshot.json` with the rest.

One kind of field needs your code: a read-only field every record must have, that is not
the key, not a timestamp and has no default. The run warns `resource/managed-unfilled`, and
`memoryRepositories` and `postgresRepositories` in `src/app.ts` then take a `managed`
argument. `src/server.ts` and the tests are yours and are not regenerated, so edit them to
pass it:

```ts
const managed = { documents: () => ({ owner: "someone" }) };

createApp(postgresRepositories(database.client, managed), INFO);
```

## `formation.config.json`

```json
{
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
  "web": { "state": "zustand", "ui": "mui", "list": "page", "app": "src/web/pages.tsx" },
  "resources": [{ "schema": "schemas/task.json" }]
}
```

It is plain JSON and yours to edit: change it and run `npm run sync`. Its keys are a closed
set, and an unknown key is refused. [Configuration](/formationjs/reference/configuration/)
lists every one.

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
```

A project is `base` with the chosen folders laid over it. A file in a layer replaces the
base's file at the same path, except `package.json`, which is merged key by key. `{{name}}`,
`{{slug}}`, `{{crate}}`, `{{api}}` and `{{cli}}` are filled in. A path segment that starts
with `_` is written with a dot (`_gitignore` becomes `.gitignore`).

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
template leaves open: `api` and `auth`, each with its default first. Nothing in a template
is run when a project is created, so starter schemas have to be documents, not Zod modules.
Links, files that are not text and paths that leave the project are refused by name.

Check a template before anybody creates from it:

```bash
formation check-template ./templates/api
```

It takes a built-in template's id too. For `service` it says:

```text
  sound  --api hono --auth none  70 files
  sound  --api hono --auth oidc  71 files
  ...
  sound  --api fastify --auth client-certificate  71 files
Checked service (Service template, every one of the 9 ways its options combine)

Reading a project is not building it. Create one and run its own tests:
  formation create ./try --template service
```

It puts every combination of the template's options together, generates from each, and
reads each project for a file imported and not there, a package imported and not listed,
and a variable formation does not have. It writes nothing and runs nothing, so then create
a project from the template and run its tests.
[TEMPLATES.md](https://github.com/Scrumrot/formationjs/blob/main/packages/project/TEMPLATES.md)
is the full guide, and ships in `@formationjs/project` beside the templates.
