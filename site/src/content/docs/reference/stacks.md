---
title: Stacks
description: What formation 0.7.0 can generate for, and what its registry lists as planned and refuses by name.
---

formation keeps a registry of every library it knows, each marked `available` or
`planned`. A planned one is refused by name (`stack/incompatible`), so a typo and a
library that is not built yet are both said plainly. `npx formation describe` prints the
registry with the rest of the CLI, as JSON. This page is what it prints for version 0.7.0.

## Schemas in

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

| `--tests`                      | Status  |
| ------------------------------ | ------- |
| `vitest`, `jest`, `playwright` | planned |

No test runner is built in 0.7.0, so `formation generate --tests` is refused whatever it is
given. A created project has tests of its own, written by its template.

## The server side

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

| `--list` | What it writes                                                  |
| -------- | --------------------------------------------------------------- |
| `table`  | a table of the records the client's list returns                |
| `page`   | the table, the page it is managed on, and a page for one record |

`formation add --like <resource>` copies what a schema does not say from a resource the
config already has. `--without` takes a list of the parts to leave where they are.

| `--without`           | What is not copied                                     |
| --------------------- | ------------------------------------------------------ |
| `label`               | what the resource is called on screen                  |
| `operations`          | which of the five routes it keeps                      |
| `access`              | who may ask for each operation                         |
| `records`             | which of its records a caller is given                 |
| `follow`              | whether its list is offered as server-sent events too  |
| `layout`              | all of the layout                                      |
| `layout.form`         | the form's sections                                    |
| `layout.given`        | the fields the form is handed and has no control for   |
| `layout.list`         | the table's columns                                    |
| `layout.details`      | the fields a record read on its own shows              |
| `layout.detailsBlank` | whether a field that holds nothing is shown as not set |

The schema an entry is, its `name`, `plural` and `key`, and a `wake` are never copied.

## Projects

| `--template`            | `--api` it takes             | `--auth` it takes                    |
| ----------------------- | ---------------------------- | ------------------------------------ |
| `service`               | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `fullstack`             | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `rust-service`          |                              | `none`, `oidc`, `client-certificate` |
| `rust-fullstack`        |                              | `none`, `oidc`, `client-certificate` |
| `rust-fullstack-single` |                              | `none`, `oidc`, `client-certificate` |

| `--auth`             | How a project identifies its callers                            |
| -------------------- | --------------------------------------------------------------- |
| `none`               | it does not: every route is open                                |
| `oidc`               | by a token from an OpenID Connect provider                      |
| `client-certificate` | by the certificate a proxy in front of it checked and passed on |

See [Templates](/formationjs/reference/templates/) and
[Signing in](/formationjs/guides/signing-in/).
