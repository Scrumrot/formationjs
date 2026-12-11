---
title: Stacks
description: What formation 0.1.0 can generate for, and what its registry lists as planned and refuses by name.
---

formation keeps a registry of every library it knows, each marked `available` or
`planned`. A planned one is refused by name (`stack/incompatible`), so a typo and a
library that is not built yet are both said plainly. `npx formation describe` prints the
registry with the rest of the CLI, as JSON. This page is what it prints for version 0.1.0.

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

No test runner is built in 0.1.0, so `formation generate --tests` is refused whatever it is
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

| `--list` | What it writes                                                  |
| -------- | --------------------------------------------------------------- |
| `table`  | a table of the records the client's list returns                |
| `page`   | the table, the page it is managed on, and a page for one record |

## Projects

| `--template`            | `--api` it takes             | `--auth` it takes                    |
| ----------------------- | ---------------------------- | ------------------------------------ |
| `service`               | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `fullstack`             | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `rust-service`          |                              | `none`, `oidc`, `client-certificate` |
| `rust-fullstack`        |                              | `none`, `oidc`, `client-certificate` |
| `rust-fullstack-single` |                              | `none`, `oidc`, `client-certificate` |

See [Templates](/formationjs/reference/templates/).
