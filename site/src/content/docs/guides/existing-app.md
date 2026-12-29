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

The three ways in, smallest first:

| You want                                       | The command                              | What it writes                                               |
| ---------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------ |
| one form, for a screen you were going to build | `formation generate`                     | a form component, in a folder you name                       |
| everything that serves one kind of record      | `formation resource`                     | routes, validation, a repository, a table and a typed client |
| every resource kept in step from one file      | `formation adopt`, then `add` and `sync` | a config, and one folder of generated code                   |

Three limits to know before you choose:

- **It cannot be pointed at a table that already exists.** A resource gets a new table,
  created by SQL that formation writes. formation does not read a database you already
  have, and it does not serve tables that are there. Where your records are in Postgres
  tables now, it can write schemas from them
  ([Schemas from a database that is already there](#schemas-from-a-database-that-is-already-there)).
  The tables it then creates are still new ones, and moving the data across is yours.
- **Forms and pages are React, written in TypeScript.** There is no other front-end
  framework, and no JavaScript output.
- **The server side is TypeScript on Hono, Express or Fastify, or Rust on axum, and the
  database is Postgres.**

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
- **It uses what the app uses.** `--state` names the library that holds the form's values.
  There are four to choose from, React Hook Form among them. `--ui` is MUI or shadcn/ui.
  The files import the copies your app has installed
  ([Choosing a stack](/formationjs/guides/forms/#choosing-a-stack)).

What it asks of the app: React, TypeScript, `zod` 4 and the two libraries you chose. The
files are formatted with the app's own Prettier configuration, so your formatter leaves
them as they were.

## One resource

The next size is a [resource](/formationjs/reference/glossary/#resource): everything that
serves one kind of record. That is its routes, its validation, the code that reads and
writes its table (a [repository](/formationjs/reference/glossary/#repository)), and a
typed client.

It writes its own table. `table.sql` creates a new table for the resource, and the
resource cannot be pointed at a table you already have.

```bash
npx formation resource schemas/customer.json --api express --db postgres --client fetch --out src/server
```

It mounts in the app you have with one line, beside the routes already there
([Mounting the routes](/formationjs/guides/resources/#mounting-the-routes)). The same is
written for Hono and Fastify, and in Rust for axum.

- **It brings no database driver.** The Postgres repository asks for one method,
  `query(text, values)`, which the pool your app already opens has.
- **Your code goes in a file beside the generated ones, not in them.** Every generated
  file says so at its top: the next run writes the file again, and stops if it was edited.
  `handlers.ts` holds what each operation answers, as plain functions with no web
  framework in them. So a file of your own can call
  `createCustomerHandlers(repository, audit)` and use the handlers from a router formation
  does not write for. `audit` is a function of yours that is told of each attempted
  change ([Who changed what](/formationjs/guides/who-changed-what/)). Left out, no change
  is recorded, which is for a test and not for a server.
- **A run that meets an edited file writes nothing.** It shows the lines that differ, and
  `--force` throws your lines away.
  [When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
  says how to keep a change.

The routes `formation resource` writes have no access check: anyone who can reach them
can call them. The command reads no access rules. Put the routes behind whatever the app
already checks callers with. To have formation write a rule for each operation, make the
app a [project](/formationjs/guides/projects/), which is the next section.

## The app as a project

A second resource written that way is a second command to remember, and a second line to
mount. `formation adopt` gives the app what a created project has: a config that lists its
resources, one line that mounts all of them, and `add` and `sync` to keep them in step.

Where it writes routes, `adopt` asks who may call them. `--auth` is then required and has
no default, because the app may be live with records behind it. Choose before you run it:

- **`none`** writes routes that ask nobody who they are. Whoever reaches one can read and
  change every record. Use it only where middleware of your own stands in front of the
  routes.
- **`oidc` or `client-certificate`** writes routes that check. Each operation says who it
  is open to ([Signing in](/formationjs/guides/signing-in/)), and you hand in the function
  that finds out who is calling, whatever the app signs people in with.

```bash
npx formation adopt --dry-run --auth oidc    # what it found, and what it would write
npx formation adopt --auth oidc
```

It reads what the app says of itself: `package.json` or `Cargo.toml`, the tsconfig, the
versions installed. It writes `formation.config.json` at the app's root to match.
Everything it generates goes into one new folder, `src/formation`, or the one `--out`
names. **It changes no file that was there.** What is left to you, it prints:

- **The packages to install,** as a command for the package manager the app uses.
- **The line that mounts the routes.** In a Hono app, with `oidc` or `client-certificate`,
  it is `app.route("/api", createApp(postgresRepositories(pool), undefined, identify))`,
  and it stays that one line as resources are added. `pool` is the Postgres client your
  app already opens. `identify` is the function of yours that finds out who is calling.
  Until you hand it in, every caller is nobody, and every route that asks for a signed-in
  caller answers 401. With `none` the line ends after `postgresRepositories(pool)`:
  `app.route("/api", createApp(postgresRepositories(pool)))`. Express, Fastify and axum
  get theirs.
- **Where the SQL is.** Migrations are written into `src/formation/migrations` and never
  run. Run them with whatever runs yours.

Then add resources as in any project:

```bash
npx formation add schemas/customer.json
```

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
  ([Projects](/formationjs/guides/projects/#pages-for-an-api-that-is-not-yours)). No
  routes are written there, so it needs no `--auth`: `npx formation adopt --dry-run`.
- **In a Rust crate, `adopt` writes the routes.** The crate needs the 2021 edition or
  later. Where a React front end sits beside the crate, run `adopt` again in the front
  end's own package.

From here the app is a project, and [Projects](/formationjs/guides/projects/) applies to
it. That includes
[what to do when you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file).

## Schemas from a database that is already there

This is for an app whose records are already in Postgres tables, and whose schemas are not
written yet. `schemas` (from 0.5.0) writes a JSON Schema for each table, to start from.

It does not make formation serve those tables. The migrations formation then writes
create the tables, for a new database. They do not reconcile with the database the dump
came from: point the project at a fresh database, or move the data across yourself.

`schemas` reads a dump of the database's schema. formation is never given a way into the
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

Before that it says what it could not carry over, a line for each. Two of this dump's
four:

```text
info "email" is text, and its name reads as an email address. If it holds one, write "format": "email" on it, and a value that is not an address is refused. at suppliers.email [dump/question-email]
info The column is numeric, written as a number. Its precision and scale are not carried: formation's own table holds a number as double precision. at suppliers.credit_limit [dump/type-changed]
```

The other two are about `id` and `created_at`, which the database fills. Each is written
read-only, so a client never sends it. formation mints the `id` as a random uuid, and
stamps `created_at` as the database did (`dump/server-filled`).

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
- **The lines to run next are printed.** There is a `formation add` line for each schema,
  with the `--key`, the `--plural` and (from 0.8.1) the `--name` it needs. They are in the
  order to run them: a table comes after the tables it points at.

Plain SQL only (`pg_dump`'s default format, not `-Fc`), up to 32 MiB and 1,000 tables.
Views, functions, triggers and indexes are passed over.

## What stays out of your app

- **No runtime.** Nothing formation writes imports formation. It is a development
  dependency, and what ships is the code it wrote.
- **No lock-in on the files.** They are source in your repository, in your formatting, read
  and reviewed like any other. A pull request shows exactly what a run changed.
- **One record of its own.** `.formation/manifest.json` holds a hash of each file it wrote.
  That is how a later run knows a file somebody edited, and refuses to write over it
  ([When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)).
  Commit it.

## Backing out

Stop running formation. The files it wrote keep working, because they never depended on
it, and from then on they are code you maintain by hand. Delete `.formation/` when you are
sure. To remove a form or a resource altogether, delete its folder and the line that mounts
it. To undo `adopt`, delete its folder, `formation.config.json` and the line that mounts
the routes.

Tables that its migrations created stay in your database. Deleting the files drops
nothing, so drop those tables yourself if you do not want them.

That is the whole cost of having tried it: the files formation generated, and any tables
you created from its SQL.

## How far it has been proved

formation is new: version 0.8, and its record so far is its own tests. It is fair to weigh
that. It is open source, under the MIT licence.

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

- Frameworks other than React, and JavaScript output.
- `adopt` does not write the front end of a Rust project.
- `adopt` does not write for the `postgres` npm client, which has no `query`.

[Stacks](/formationjs/reference/stacks/) lists what is available and what is planned.
