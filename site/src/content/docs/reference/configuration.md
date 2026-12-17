---
title: Configuration
description: Every key of formation.config.json, the file that says which schemas are resources in a project and what each is generated for.
---

`formation.config.json` is at a project's root. `formation add` and `formation sync` read
it, and run from any other folder they stop (`project/config-missing`). It is plain JSON and
yours to edit: change it and run `npx formation sync`.

Its keys are a closed set: an unknown key is refused, and so is every other mistake, as
`project/config-invalid` with a `path` to the key at fault. Nothing is written when the
config is refused.

```json
{
  "server": {
    "api": "hono",
    "db": "postgres",
    "client": "fetch",
    "auth": "oidc",
    "out": "src/resources",
    "app": "src/app.ts",
    "migrations": "migrations",
    "openapi": "/openapi.json"
  },
  "web": { "state": "zustand", "ui": "mui", "list": "page", "app": "src/web/pages.tsx" },
  "resources": [
    {
      "schema": "schemas/task.json",
      "access": { "read": "signed-in", "write": ["maintainer"], "delete": ["admin"] }
    }
  ]
}
```

## Top level

| Key         | What it is                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `$schema`   | optional. Where an editor finds [a schema for the file](#a-schema-for-the-file). Not read, kept |
| `server`    | the service: what answers HTTP, what stores records, and where the files go                     |
| `web`       | optional. What is written for a browser, for every resource                                     |
| `resources` | the list of resources, one entry per schema                                                     |

### A schema for the file

Everything on this page is also a JSON Schema, which is how an editor completes a key as
you type it and marks a wrong one before any command runs. `@formationjs/cli` ships it
from 0.2.0, so in a project that has that or a later one installed:

```json
{
  "$schema": "./node_modules/@formationjs/cli/formation.config.schema.json"
}
```

A project created from the `service` or `fullstack` template by 0.2.0 or later starts
with that line. That file is the schema of the version the project runs. On 0.1.0, and where there is no
`node_modules` at the root (a Rust project), the newest is at
`https://scrumrot.github.io/formationjs/formation.config.schema.json`. In code it is
`configSchema()` from `@formationjs/cli`.

It is built from the lists formation checks the file against, and tested against them,
so a config formation takes is one the schema takes. It says less than formation does: a
rule about two keys at once (`list` needs `server.client`, `logs` is for a Rust project)
is not in it, and `formation sync` is still what says whether a config is right.

## `server`

| Key          | What it is                                                                                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`        | what answers HTTP: `hono`, `express`, `fastify`, or `axum`, which makes the project a Rust crate                                                                 |
| `db`         | what stores records: `postgres`                                                                                                                                  |
| `client`     | a typed client for the routes: `fetch`. In a Rust project it needs a `web` section                                                                               |
| `auth`       | how a caller is identified: `none`, `oidc` or `client-certificate`. See [Signing in](/formationjs/guides/signing-in/)                                            |
| `out`        | the folder resource folders go in. Default `src/resources`                                                                                                       |
| `app`        | the module that mounts every resource (`src/app.ts`, or `src/app.rs`). Regenerated on every run                                                                  |
| `migrations` | the folder migrations are written to (`migrations`)                                                                                                              |
| `openapi`    | the path the app serves its OpenAPI description at (`/openapi.json`). Left out, no description is generated or served                                            |
| `logs`       | a Rust project only: how a route says why it answered 500. `stderr` (the default) or `tracing`                                                                   |
| `audit`      | what is put on record: `writes` (the default) or `reads-and-writes`. See [Who changed what](/formationjs/guides/who-changed-what/)                               |
| `imports`    | what relative imports in generated files end in. `js` where TypeScript runs with `"module": "NodeNext"`, `ts` for a program Node runs unbuilt. Left out, nothing |

Values for `api`, `db` and `client` have to be ones the registry lists as available
([Stacks](/formationjs/reference/stacks/)).

`openapi` has to be a plain path: segments of letters, digits, `.`, `-`, `_` or `~`, no
trailing slash. Where `app` is set, it may not be `/health`, may not be at or under a
resource's path, and in a project with `auth` set may not be under `/whoami`.

Take `app` out and the module is not deleted: it is handed to the project, which mounts its
resources itself from then on, and the run says so.

## `web`

| Key     | What it is                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ui`    | required. What draws: `mui`, `mui@7`, `mui@9` or `shadcn`                                                                                        |
| `state` | what holds a form's values: `zustand`, `formstand`, `react-hook-form` or `tanstack-form`. Given, each resource gets its form. Needs `server.api` |
| `list`  | `table`, or `page` for the table and the page records are managed on. Needs `server.client`                                                      |
| `app`   | a `.tsx` module that lists every resource's page, with each resource's access rules, for an app to mount. Needs `list` to be `page`              |
| `out`   | a Rust project only, and required there: the folder each resource's TypeScript goes in, such as `web/src/resources`                              |

At least one of `state` and `list` is needed. A resource gets what it can use: one with no
`list` operation gets no table or page, and one that takes no writes gets no form.

In a TypeScript project the web files go in each resource's own folder, and `out` is
refused. In a Rust project `out` must be a folder apart from `server.out` and
`server.migrations`, neither inside the other.

The project has to be able to compile what is written: React, the UI library and JSX. The
`fullstack` template has them. The `service` template does not, so adding `web` to one
means adding those by hand. Take the section out and the next `sync` removes what it wrote.

## `resources`

Each entry is a schema and the options `formation resource` takes for it:

| Key          | What it is                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------- |
| `schema`     | required. The schema's path, relative to the config file                                          |
| `library`    | what the schema is written in: `zod`, `json-schema` or `openapi`. Read off the file when left out |
| `select`     | for a document with several schemas: which, by name or JSON pointer                               |
| `export`     | for a Zod module: which export holds the schema                                                   |
| `name`       | the resource's name. Default: derived from the schema                                             |
| `key`        | the field that identifies a record. Default `id`, added as a uuid when the schema has none        |
| `plural`     | the plural, when adding an s is wrong (`People`)                                                  |
| `label`      | from 0.5.0: the field a record is shown by where another points at it. Default: see below         |
| `operations` | a list, a subset of `list`, `read`, `create`, `update`, `delete`. Default: all five               |
| `access`     | who may do what, in a project whose `auth` is not `none`                                          |

Two resources may not share a name (give one another `name`) or a folder (give one another
`plural`). The message says which to change.

`label` names a top-level field of text or a number. Left out, it is the first of `name`,
`title`, `label` and `displayName` that is required text, and with none of those a record
is shown by its key. One that names no such field stops the run
(`resource/label-unusable`).

`formation add` for a schema already in the list replaces its entry with that run's
options. Taking an entry out deletes the resource's generated files on the next sync and
writes a migration that drops its table.

### `access`

| Key                                          | Covers                                    |
| -------------------------------------------- | ----------------------------------------- |
| `read`                                       | reading one record, and listing them      |
| `write`                                      | creating, changing and deleting           |
| `list`, `read`, `create`, `update`, `delete` | that one operation, in place of the above |

Each value is `"anyone"`, `"signed-in"`, or a list of roles, any one of which is enough.

With `auth` set, every resource needs an `access` that covers every operation it has. With
`auth` set to `none`, an `access` is refused. `formation add` writes
`{ "read": "signed-in", "write": "signed-in" }` for the resource it adds.
