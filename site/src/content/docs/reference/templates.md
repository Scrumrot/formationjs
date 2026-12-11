---
title: Templates
description: The five templates formation create ships with, what each creates, and the options each leaves open.
---

`formation create <directory> --template <id>`, or `npm create formation@latest`. Every
template starts the project with one resource, `tasks`, from `schemas/task.json`.

| Template                | What it creates                                                                                          | `--api`                      | `--auth`                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------ |
| `service` (default)     | an HTTP API in TypeScript and Postgres, with an embedded Postgres for local runs                         | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `fullstack`             | that service, and a React app in front of it on Vite and MUI: a page for every resource                  | `hono`, `express`, `fastify` | `none`, `oidc`, `client-certificate` |
| `rust-service`          | an HTTP API in Rust, on axum and Postgres, that keeps its records in memory until it is given a database | no                           | `none`, `oidc`, `client-certificate` |
| `rust-fullstack`        | the Rust service, and the React app in a package of its own (`web/`). Deployed as two images             | no                           | `none`, `oidc`, `client-certificate` |
| `rust-fullstack-single` | the Rust service, and the React app that the service itself serves once built: one program, one image    | no                           | `none`, `oidc`, `client-certificate` |

The first choice listed for an option is its default. Every template also takes `--name`,
`--cli`, `--force`, `--dry-run` and `--json` ([Commands](/formationjs/reference/commands/)),
or a path to a template of your own in place of an id
([Projects](/formationjs/guides/projects/#a-template-of-your-own)).

## What each starts with

Each template's `formation.config.json`, as a project is created with no options:

| Template                | `server`                                                                             | `web`                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `service`               | `hono`, `postgres`, `fetch` client, `src/resources`, `src/app.ts`                    | none                                                                       |
| `fullstack`             | `hono`, `postgres`, `fetch` client, `src/resources`, `src/app.ts`                    | `zustand`, `mui`, `page`, `src/web/pages.tsx`                              |
| `rust-service`          | `axum`, `postgres`, no client, `src/resources`, `src/app.rs`, logs by `tracing`      | none                                                                       |
| `rust-fullstack`        | `axum`, `postgres`, `fetch` client, `src/resources`, `src/app.rs`, logs by `tracing` | `zustand`, `mui`, `page`, out `web/src/resources`, `web/src/web/pages.tsx` |
| `rust-fullstack-single` | `axum`, `postgres`, `fetch` client, `src/resources`, `src/app.rs`, logs by `tracing` | `zustand`, `mui`, `page`, out `web/src/resources`, `web/src/web/pages.tsx` |

All five have `"auth": "none"` unless `--auth` says otherwise, `migrations` for migrations,
and serve their description at `/openapi.json`.

## How each is run

| Template                | Develop                                                                       | Deployed as                                                              |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `service`               | `npm install`, `npm run dev`, `npm test`                                      | one image                                                                |
| `fullstack`             | `npm install`, `npm run dev` (the app and the API), `npm test`                | one image, started as the server, the migrations and what serves the app |
| `rust-service`          | `cargo run`, `cargo test`                                                     | one image                                                                |
| `rust-fullstack`        | `cargo build` at the root; `npm install`, `npm run dev`, `npm test` in `web/` | two images: the crate's, and `web/Dockerfile`'s                          |
| `rust-fullstack-single` | as `rust-fullstack`                                                           | one image: the program serves the built app                              |

Every template comes with a `Dockerfile`, a `compose.yaml`, a CI workflow, Kubernetes
manifests and Terraform for AWS ([Deploying](/formationjs/guides/deploying/)). Rust needs
version 1.94 or newer.

## Checking a template

```bash
formation check-template service
formation check-template ./templates/api
```

puts every combination of a template's options together, generates from each, and reads
each project for a file imported and not there, a package imported and not listed, and a
variable formation does not have. It writes nothing.
