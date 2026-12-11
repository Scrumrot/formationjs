---
title: Getting started
description: Create a project with npm create formation, run it, and add a resource from a schema.
---

You need Node.js 22.12 or newer and npm. Nothing else is installed globally.

## Create a project

```bash
npm create formation@latest my-app -- --template fullstack
cd my-app
npm install
npm run dev
```

That writes a project with a React app in front of a TypeScript service, and one resource
to start with, called Task. `npm run dev` starts the service and the app, and prints the
address the app is at.

Other templates: `service` is the service alone, `rust-service` is the same in Rust with
axum, and `rust-fullstack` puts a React app in front of the Rust one.

## Add a resource

A resource is a kind of record: its form, its table, its page, its routes. Write a schema
for it. This one is JSON Schema, saved as `schemas/customer.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Customer",
  "type": "object",
  "required": ["id", "name", "email"],
  "properties": {
    "id": { "type": "string", "format": "uuid", "readOnly": true },
    "name": { "type": "string", "minLength": 1, "maxLength": 200 },
    "email": { "type": "string", "format": "email" },
    "tier": { "type": "string", "enum": ["free", "team", "enterprise"], "default": "free" }
  }
}
```

Then:

```bash
npx formation add schemas/customer.json
npm run migrate
```

`npm run migrate` applies the migration that creates the table: the server sets up a
database only while it is empty, and stops when a migration is pending. The app has a
Customers tab the next time it is drawn, with a table to filter and sort and
a form to add one. Under `src/resources/customers/` are the routes, the validation, the
repository, the client and the form, and under `migrations/` is the SQL that creates the
table. All of it is source in your repository.

## Change a schema

Edit the schema and run:

```bash
npm run sync
npm run migrate
```

Everything that follows from the schema is written again, and a migration is written for
the difference in the table, for `npm run migrate` to apply. Read it first. A file you have edited since formation wrote it is not
replaced without `--force`.

## Ask who is calling

Create the project with `--auth oidc` and it checks tokens from an OpenID Connect
provider, and each resource says who may read, write and delete it:

```bash
npm create formation@latest my-app -- --template fullstack --auth oidc
```

`npm run dev` then starts a sign-in page of its own for development, which asks no
password, so the app can be tried as somebody with a role and as somebody without.

## What was tried

The steps on this page were walked on 10 December 2026 with version 0.1.0 from npm, on
Windows with Node 22: a `fullstack` project with `--auth oidc`, three resources added,
the type check, the project's own tests, `npm run dev` with somebody signed in and a
record made through a form, and `docker build`.
