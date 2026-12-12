---
title: In an app you already have
description: Use formation for one form or one resource inside an existing codebase, without moving the rest of it, and know what it asks of the app and how to back out.
sidebar:
  order: 9
---

formation does not have to own an app to be useful in it. Each command writes ordinary
files into a folder you name, and those files import your libraries, not formation's. So
it can write one form, or one resource, in a codebase that is years old, and the rest stays
as it is. After this page you know the two ways in, what each asks of the app, how to back
out, and how far formation has been proved.

Nothing here is a migration. There is no step where the app is converted.

```bash
npm install --save-dev @formationjs/cli
```

## One form

The smallest thing formation writes is a form, from a schema you may already have:

```bash
npx formation generate api/openapi.yaml --select NewPet --state react-hook-form --ui mui --out src/forms
```

- **The schema can be the one your API already publishes.** An OpenAPI document written by
  a service in any language is read as it is, and `--select` names the schema in it. A
  JSON Schema file or a Zod module works the same way
  ([Writing a schema](/formationjs/guides/schemas/)).
- **The form does not need formation's server.** It validates, then calls your `onSubmit`
  with typed values, and what that does is yours: the API you have now, in whatever it is
  written in. Return the server's complaints as `{ path, message }` and each is shown at its
  field ([Using the form](/formationjs/guides/forms/#using-the-form)).
- **It uses what the app uses.** `--state` and `--ui` choose among four state libraries and
  MUI or shadcn/ui, and the files import the copies your app has installed
  ([Choosing a stack](/formationjs/guides/forms/#choosing-a-stack)).

What it asks of the app: React, TypeScript, `zod` 4 and the two libraries you chose. The
files are formatted with the app's own Prettier configuration, so your formatter leaves
them as they were.

## One resource

The next size is everything that serves one kind of record: routes, validation, a
repository, and a typed client.

```bash
npx formation resource schemas/customer.json --api express --db postgres --client fetch --out src/server
```

It mounts in the app you have with one line, beside the routes already there
([Mounting the routes](/formationjs/guides/resources/#mounting-the-routes)). The same is
written for Hono and Fastify, and in Rust for axum.

- **It brings no database driver.** The Postgres repository asks for one method,
  `query(text, values)`, which the pool your app already opens has.
- **It writes its own table.** `table.sql` creates a new table for the resource. formation
  does not read a database you already have, so an existing table is not something it can
  be pointed at.
- **Your code goes in `handlers.ts`.** The handlers are plain functions, so they can be
  called from a router formation does not write for.

`formation resource` writes routes that are open. It reads no access rules, so put it
behind whatever the app already checks callers with. Rules per operation are a
[project's](/formationjs/guides/projects/), which is a whole service made by
`formation create`, and can sit beside an old one as a new service does.

## What stays out of your app

- **No runtime.** Nothing formation writes imports formation. It is a development
  dependency, and what ships is the code it wrote.
- **No lock-in on the files.** They are source in your repository, in your formatting, read
  and reviewed like any other. A pull request shows exactly what a run changed.
- **One record of its own.** `.formation/manifest.json` holds a hash of each file it wrote,
  so a later run refuses to overwrite one somebody edited
  ([When the schema changes](/formationjs/guides/forms/#when-the-schema-changes)). Commit
  it.

## Backing out

Stop running formation. The files it wrote keep working, because they never depended on
it, and from then on they are code you maintain by hand. Delete `.formation/` when you are
sure. To remove a form or a resource altogether, delete its folder and the line that mounts
it.

That is the whole cost of having tried it: the files of the one form or resource you
generated.

## How far it has been proved

formation is new: version 0.1, and its record so far is its own tests. It is fair to weigh
that.

- **What is checked on every change.** The forms and resources generated into the
  repository's example apps are compiled and run under test, across the state and UI
  libraries and the server frameworks. Each project template is created from nothing,
  installed, built and exercised end to end.
- **What has not been done.** It has no history in other people's production apps. The
  guides say where a thing was not run for real, such as an identity provider
  ([Signing in](/formationjs/guides/signing-in/)) or parts of a deployment
  ([Deploying](/formationjs/guides/deploying/)).

A way to try it that risks little: on a branch, generate one form for a screen you were
going to build anyway, read the diff, and keep it or delete it. Nothing else in the app
changes either way. If something is wrong or missing, an
[issue](https://github.com/Scrumrot/formationjs/issues) is the fastest way to get it fixed
while the project is this young.

## Not here yet

Reading an existing database into schemas, frameworks other than React, and JavaScript
output. [Stacks](/formationjs/reference/stacks/) lists what is available and what is
planned.
