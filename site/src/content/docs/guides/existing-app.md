---
title: In an app you already have
description: Use formation for one form, one resource or every resource inside an existing codebase, without moving the rest of it, and know what it asks of the app and how to back out.
sidebar:
  order: 9
---

formation does not have to own an app to be useful in it. Each command writes ordinary
files into a folder you name, and those files import your libraries, not formation's. So
it can write one form, or one resource, in a codebase that is years old, and the rest stays
as it is. After this page you know the three ways in, what each asks of the app, how to
back out, and how far formation has been proved.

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
[project's](/formationjs/guides/projects/), and the next section makes this app one.

## The app as a project

A second resource written that way is a second command to remember, and a second line to
mount. `formation adopt` gives the app what a created project has: a config that lists its
resources, one line that mounts all of them, and `add` and `sync` to keep them in step.

```bash
npx formation adopt --dry-run --auth none    # what it found, and what it would write
npx formation adopt --auth oidc
```

It reads what the app says of itself (`package.json` or `Cargo.toml`, the tsconfig, the
versions installed) and writes `formation.config.json` to match. Everything it generates
goes into one new folder, `src/formation`, or the one `--out` names. **It changes no file
that was there.** What is left to you, it prints:

- **The packages to install,** as a command for the package manager the app uses.
- **The line that mounts the routes.** In a Hono app it is
  `app.route("/api", createApp(postgresRepositories(pool)))`, and it stays that one line
  as resources are added. Express, Fastify and axum get theirs.
- **Where the SQL is.** Migrations are written into `src/formation/migrations` and never
  run. Run them with whatever runs yours.

Then add resources as in any project:

```bash
npx formation add schemas/customer.json
```

- **Who may call the routes is always asked.** `--auth` is required and has no default,
  because the app may be live with records behind it. `none` is for routes that
  middleware of your own stands in front of. With `oidc` or `client-certificate` each
  operation says who it is open to
  ([Signing in](/formationjs/guides/signing-in/)), and you hand in the function that finds
  out who is calling, whatever the app signs people in with.
- **What it looks for.** Hono 4, Express 5, Fastify 5 or axum 0.8; a Postgres client; React
  with MUI 7 or 9 or shadcn/ui, and a form library. `--api`, `--db`, `--ui` and `--state`
  name one that is not installed yet, or turn one down (`none`).
- **It stops and asks.** With two frameworks installed it asks which. With a version its
  output is not tested against (Express 4, Zod 3), it says so and writes nothing.
- **Imports end as yours do.** Where the tsconfig says `"module": "NodeNext"`, generated
  imports end in `.js`
  ([Configuration](/formationjs/reference/configuration/#server)).
- **A front end with no API** gets a client and pages for the API it calls, from that
  API's OpenAPI document
  ([Projects](/formationjs/guides/projects/#pages-for-an-api-that-is-not-yours)).

A Rust crate needs the 2021 edition or later. It gets its routes. A front end beside it is
adopted in its own package.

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
it. To undo `adopt`, delete its folder, `formation.config.json` and the line that mounts
the routes.

That is the whole cost of having tried it: the files formation generated.

## How far it has been proved

formation is new: version 0.6, and its record so far is its own tests. It is fair to weigh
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

## Schemas from a database that is already there

Where the tables exist and the schemas do not, `schemas` (from 0.5.0) writes a JSON Schema
for each table from a dump of the database's schema. formation is never given a way into the
database, and the dump holds no rows:

```bash
pg_dump --schema-only mydb > schema.sql
```

Say the dump holds this:

```sql title="schema.sql"
CREATE TABLE public.suppliers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(120) NOT NULL,
    email text NOT NULL,
    credit_limit numeric(10,2) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT suppliers_credit_limit_check CHECK ((credit_limit >= (0)::numeric))
);

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);
```

```bash
npx formation schemas schema.sql --dry-run
```

```text
Would write schemas from schema.sql
  write  schemas/supplier.json

  formation add schemas/supplier.json
```

Before that it says what it could not carry over, a line for each:

```text
info The database fills it (gen_random_uuid()). It is written read-only: a client never sends it, and formation mints it, as a random uuid. at suppliers.id [dump/server-filled]
info "email" is text, and its name reads as an email address. If it holds one, write "format": "email" on it, and a value that is not an address is refused. at suppliers.email [dump/question-email]
info The column is numeric, written as a number. Its precision and scale are not carried: formation's own table holds a number as double precision. at suppliers.credit_limit [dump/type-changed]
info The database stamps it (now()). It is written read-only, and formation stamps it as the database did. at suppliers.created_at [dump/server-filled]
```

- **What a schema holds is what the dump states.** Each column's type, NOT NULL, a default
  that is a value, the checks a schema can say (a length, a bound, an `IN` list, a
  pattern), enum types, the primary key, and a foreign key to another table of the same
  run. A key or a stamp the database fills is `readOnly`.
- **What it could not carry is said, and not guessed.** Each line above has a code under
  `dump/`. A column whose name reads as an email address, a web address, a phone number,
  a secret or long text is asked about, with what to write if the answer is yes.
- **What is left out, with the reason.** A table with no primary key or a composite one, a
  partition, an inherited table, and a column of a type JSON Schema has no word for here
  (`jsonb`, an array, `bytea`, `inet`).
- **Written once.** Without `--dry-run` the files are written into `schemas/` (`--out`
  says where, `--table` which tables). A schema is yours from then on: one that is there
  already is never replaced without `--force`.
- **The line to run next is printed.** `formation add` for each schema, with the `--key`
  and `--plural` it needs, a table that points at others after them.
- **The migrations formation then writes create the tables**, for a new database. They do
  not reconcile with the one the dump came from: point the project at a fresh database, or
  move the data across yourself.

Plain SQL only (`pg_dump`'s default format, not `-Fc`), up to 32 MiB and 1,000 tables.
Views, functions, triggers and indexes are passed over.

## Not here yet

Frameworks other than React, and JavaScript output. `adopt` does not write the front end of a Rust project, and does not write for the
`postgres` npm client, which has no `query`. [Stacks](/formationjs/reference/stacks/) lists what is available and what is
planned.
