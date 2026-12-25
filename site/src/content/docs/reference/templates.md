---
title: Templates
description: The five templates formation create ships with, what each creates, and the options each leaves open.
---

A [template](/formationjs/reference/glossary/#template) is what `formation create` makes
a whole project from: its files, with a few choices left open. You name one with
`--template`:

```bash
npx create-formation@latest my-app --template fullstack
```

`create-formation` is `formation create` as a package of its own. Every template starts
the project with one [resource](/formationjs/reference/glossary/#resource), `tasks`, from
`schemas/task.json`. A resource is one kind of record and everything that serves it.

| `--template`            | What it creates                                                                                                                                                                       | `--api`                      | `--auth`                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------ |
| `service` (default)     | an HTTP API in TypeScript and Postgres, with a Postgres that `npm run dev` starts for you ([embedded](/formationjs/reference/glossary/#pglite-or-embedded-postgres)): none to install | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `fullstack`             | that service, and a React app in front of it on Vite and MUI: a page for every resource                                                                                               | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `rust-service`          | an HTTP API in Rust, on axum and Postgres, that keeps its records in memory until it is given a database                                                                              | none: always axum            | `none`, `oidc`, `client-certificate` |
| `rust-fullstack`        | the Rust service, and the React app in a package of its own (`web/`). Deployed as two container images                                                                                | none: always axum            | `none`, `oidc`, `client-certificate` |
| `rust-fullstack-single` | the Rust service, and the React app that the service itself serves once built: one program, one image                                                                                 | none: always axum            | `none`, `oidc`, `client-certificate` |

The first choice listed for an option is its default. A Rust template is always on axum,
and `--api` given to one is refused.

`create` also takes `--name`, `--cli`, `--force`, `--dry-run` and `--json`
([Commands](/formationjs/reference/commands/)). `--template` also takes a path to a
template of your own in place of an id
([Projects](/formationjs/guides/projects/#a-template-of-your-own)).

The two Rust templates with an app differ in how they are deployed. `rust-fullstack` is
two images: the service's, and one that holds the built app and the program that
serves it. In `rust-fullstack-single` the Rust program serves the built app itself, so
one container is the whole project and no Node runs where it is deployed.

## What each starts with

Each template's `formation.config.json`, as a project is created with no options. This is
the whole file for `fullstack`:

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

The others differ from it in these keys:

| `--template`            | `server`                                                                             | `web`                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `fullstack`             | the file above                                                                       | the file above                                                           |
| `service`               | the same                                                                             | no `web` section                                                         |
| `rust-service`          | `"api": "axum"`, `"app": "src/app.rs"`, and `"logs": "tracing"` added. No `"client"` | no `web` section                                                         |
| `rust-fullstack`        | `"api": "axum"`, `"app": "src/app.rs"`, and `"logs": "tracing"` added                | `"app": "web/src/web/pages.tsx"`, and `"out": "web/src/resources"` added |
| `rust-fullstack-single` | `"api": "axum"`, `"app": "src/app.rs"`, and `"logs": "tracing"` added                | `"app": "web/src/web/pages.tsx"`, and `"out": "web/src/resources"` added |

All five have `"auth": "none"` unless `--auth` says otherwise, `"migrations": "migrations"`,
and `"openapi": "/openapi.json"`. The three with a `web` section start with
`"theme": { "mode": "light" }`. A Rust project's file has no `$schema` line.
[Configuration](/formationjs/reference/configuration/) says what each key does.

## How each is run

| `--template`            | Develop                                                                                                                         | Deployed as                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `service`               | `npm install`, `npm run dev`, `npm test`                                                                                        | one container image                                                                     |
| `fullstack`             | `npm install`, `npm run dev` (the app and the API), `npm test`                                                                  | one image, run three ways: as the API server, to apply migrations, and to serve the app |
| `rust-service`          | `cargo run`, `cargo test`                                                                                                       | one image                                                                               |
| `rust-fullstack`        | at the root, `cargo run` for the API alone and `cargo test`. In `web/`: `npm install`, then `npm run dev` (the app and the API) | two images: the crate's, and `web/Dockerfile`'s                                         |
| `rust-fullstack-single` | as `rust-fullstack`                                                                                                             | one image: the program serves the built app                                             |

In the two Rust templates with an app, `npm run dev` in `web/` starts the API itself, with
`cargo run` in the folder above, and stops it again. `npm test` in `web/` asks the real
service, so run `cargo build` at the root first.

Every template comes with a `Dockerfile`, a `compose.yaml`, a CI workflow, Kubernetes
manifests and Terraform for AWS ([Deploying](/formationjs/guides/deploying/)). Rust needs
version 1.94 or newer.

## From a service to an app later

A project created from `service` can be given a `web` section afterwards, and
`npx formation sync` then writes each resource's form, table and pages. It does not make
the app around them. React, the UI library and JSX are not in a `service` project, so you
add those by hand: see [`web`](/formationjs/reference/configuration/#web). Starting from
`fullstack` is less work where an app is wanted.

## Checking a template

`check-template` is for a template of your own, before anybody creates a project from it.
It puts together a project for every combination of the template's options and reads each
one for three faults: a file that is imported and not there, a package that is imported
and not listed, and a variable formation does not have. It writes nothing and compiles
nothing.

```bash
npx formation check-template service
npx formation check-template ./templates/api
```

The first line checks one of formation's own templates by its id. The second checks the
template in the folder `./templates/api`. `npx formation` is the tool as a project has it
installed. Where it is not installed, `npx @formationjs/cli check-template service` does
the same.

Reading a project is not building it. A template that passes still has its own tests to
pass: create a project from it and run them.
