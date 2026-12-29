---
title: Stacks
description: What formation 0.8.0 can generate for, and what its registry lists as planned and refuses by name.
---

A [stack](/formationjs/reference/glossary/#stack) is the libraries one run generates for,
such as zustand with MUI for a form, or Hono with Postgres for a server side. formation
keeps a [registry](/formationjs/reference/glossary/#registry), its own list of every
library it knows, each marked `available` or `planned`.

- **`available`** can be asked for today.
- **`planned`** is known by name and not built. Asking for one is refused, with the error
  `stack/incompatible` and nothing written, so a typo and a library that is not built yet
  are both said plainly. The registry gives a planned library no date and no order.

`npx formation describe` prints the registry with the rest of the CLI, as JSON. This page
is what it prints for version 0.8.0.

## Schemas in

A [schema](/formationjs/reference/glossary/#schema) is the description of a record that
you write. `--schema` says what it is written in, and is only needed where the file's
extension does not say.

| `--schema`    | Status    |
| ------------- | --------- |
| `zod`         | available |
| `json-schema` | available |
| `openapi`     | available |
| `typebox`     | planned   |
| `valibot`     | planned   |
| `arktype`     | planned   |
| `yup`         | planned   |

## What holds a form's state

| `--state`         | Label            | Status    |
| ----------------- | ---------------- | --------- |
| `zustand`         | Zustand          | available |
| `formstand`       | formstand        | available |
| `react-hook-form` | React Hook Form  | available |
| `tanstack-form`   | TanStack Form    | available |
| `formik`          | Formik           | planned   |
| `final-form`      | React Final Form | planned   |

## What draws the controls

| `--ui`    | Label     | Status    |
| --------- | --------- | --------- |
| `mui`     | MUI       | available |
| `mui@7`   | MUI 7     | available |
| `mui@9`   | MUI 9     | available |
| `shadcn`  | shadcn/ui | available |
| `mantine` | Mantine   | planned   |
| `vuetify` | Vuetify   | planned   |

`mui` is `mui@9`.

Any available `--state` goes with any available `--ui`: the two are separate choices.

`formation create` takes `--ui` too (from 0.8.0), for a template with an app, and there it
is `mui` or `shadcn`.

## Framework and syntax

| `--framework`                                        | Status    |
| ---------------------------------------------------- | --------- |
| `react`                                              | available |
| `vue`, `svelte`, `solid`, `preact`, `angular`, `lit` | planned   |

| `--syntax` | Status    |
| ---------- | --------- |
| `ts`       | available |
| `js`       | planned   |

## Test runners

| `--tests`        | What it is for                                                       | Status    |
| ---------------- | -------------------------------------------------------------------- | --------- |
| `none`           | `formation create`: no browser is started. The default               | available |
| `playwright`     | `formation create` (from 0.8.0): a run of the whole app in a browser | available |
| `vitest`, `jest` | `formation generate`: tests for one form                             | planned   |

So `formation generate --tests` is refused whatever it is given. A created project has
tests of its own, written by its template, with or without `playwright`.
[Templates](/formationjs/reference/templates/#a-browsers-run-of-the-app) says what the run
does.

## The server side

These are for a [resource](/formationjs/reference/glossary/#resource): one kind of record,
such as a task, and everything that serves it.

| `--api`   | Label       | Status    |
| --------- | ----------- | --------- |
| `hono`    | Hono        | available |
| `express` | Express     | available |
| `fastify` | Fastify     | available |
| `axum`    | axum (Rust) | available |

| `--db`     | Status    |
| ---------- | --------- |
| `postgres` | available |
| `sqlite`   | planned   |
| `mysql`    | planned   |

| `--client`       | Status    |
| ---------------- | --------- |
| `fetch`          | available |
| `tanstack-query` | planned   |

| `--operations` | The routes it keeps             |
| -------------- | ------------------------------- |
| `list`         | `GET` on the collection         |
| `read`         | `GET` on one record             |
| `create`       | `POST` on the collection        |
| `update`       | `PUT` and `PATCH` on one record |
| `delete`       | `DELETE` on one record          |

Left out, a resource has all five.

Two flags of `formation create` add an address beside the routes (from 0.8.0). In a
project that exists, each is a
[key of the config](/formationjs/reference/configuration/#graphql-and-mcp).

| `--graphql` | What it adds                                                     | Status    |
| ----------- | ---------------------------------------------------------------- | --------- |
| `none`      | nothing. The default                                             | available |
| `graph`     | reads at `POST /graphql`, beside `hono`, `express` and `fastify` | available |
| `subgraph`  | the same, as a part that a gateway joins to others               | planned   |

| `--mcp` | What it adds                                                               | Status    |
| ------- | -------------------------------------------------------------------------- | --------- |
| `none`  | nothing. The default                                                       | available |
| `tools` | tools for an AI agent at `POST /mcp`: list, read and create, beside `hono` | available |

| `--list` | What it writes                                                  |
| -------- | --------------------------------------------------------------- |
| `table`  | a table of the records the client's list returns                |
| `page`   | the table, the page it is managed on, and a page for one record |

`formation create` also takes what those pages read and write through (from 0.8.0). In a
project that exists it is a [key of the config](/formationjs/reference/configuration/#data).

| `--data`         | What the pages of an app read through                         | Status    |
| ---------------- | ------------------------------------------------------------- | --------- |
| `none`           | the client: each page keeps what it was answered. The default | available |
| `tanstack-query` | one cache for whoever is looking, with TanStack Query         | available |
| `redux-toolkit`  | the same, with Redux Toolkit                                  | planned   |

## Copying from another resource

`npx formation add schemas/note.json --like Task` adds a resource from `note.json` and
gives it the same rules and layout as the resource named `Task`, which the project's
`formation.config.json` already has. `--like` copies the parts of Task's entry that a
schema does not say. It is `formation add`'s flag, and the guide to it is
[Projects](/formationjs/guides/projects/).

`--without` lists the parts not to copy, with commas between:
`--like Task --without layout.form,layout.list`.

| `--without`           | What is not copied                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `label`               | the field one of its records is shown by, where another record points at it                  |
| `operations`          | which of the five operations it has                                                          |
| `access`              | who may ask for each operation                                                               |
| `records`             | which of its records a caller is given                                                       |
| `moves`               | who may move a record to which word of its state (from 0.8.0)                                |
| `follow`              | whether a caller can stay connected to its list and be sent new records (server-sent events) |
| `layout`              | all of the layout                                                                            |
| `layout.form`         | the form's sections                                                                          |
| `layout.given`        | the fields the form does not ask for, because the page that draws it passes their values in  |
| `layout.list`         | the table's columns                                                                          |
| `layout.details`      | the fields one record's own page shows                                                       |
| `layout.detailsBlank` | whether one record's own page shows a field that holds nothing, as not set, or leaves it out |

Each part is a key of a resource's entry, and
[Configuration](/formationjs/reference/configuration/#resources) says what each one does.

Seven keys of an entry are never copied, because they say which resource it is: `schema`,
`library`, `select`, `export`, `name`, `plural` and `key`. A `wake` is never copied either.

- **The run prints what it copied**, the access and record rules in full. Read them: they
  decide who sees the new records.
- **A flag you give wins** over what would be copied.
- **A copied part that names a field the new schema lacks stops the run**, with nothing
  written. The message says which part to leave out with `--without`.
- **It is for a new resource.** For a schema the config already has, `--like` is refused.

## Projects

A Rust template is always on axum, so it does not take `--api`. The three templates with
an app also take `--ui`, `--tests` and `--data`: `fullstack`, `rust-fullstack` and
`rust-fullstack-single`. All five take `--resources`, which begins the project with schemas
of your own (from 0.8.0).

| `--template`            | `--api` it takes             | `--auth` it takes                    |
| ----------------------- | ---------------------------- | ------------------------------------ |
| `service`               | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `fullstack`             | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `rust-service`          | none: always axum            | `none`, `oidc`, `client-certificate` |
| `rust-fullstack`        | none: always axum            | `none`, `oidc`, `client-certificate` |
| `rust-fullstack-single` | none: always axum            | `none`, `oidc`, `client-certificate` |

| `--auth`             | How a project identifies its callers                            |
| -------------------- | --------------------------------------------------------------- |
| `none`               | it does not: every route is open                                |
| `oidc`               | by a token from an OpenID Connect provider                      |
| `client-certificate` | by the certificate a proxy in front of it checked and passed on |

[OpenID Connect](/formationjs/reference/glossary/#openid-connect) is a standard way to
sign in through another service.

See [Templates](/formationjs/reference/templates/) and
[Signing in](/formationjs/guides/signing-in/).
