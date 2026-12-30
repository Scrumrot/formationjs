---
title: Resources
description: Generate a resource's server side from a schema, with its routes, validation, repository, table, migrations and typed client.
sidebar:
  order: 3
---

A [resource](/formationjs/reference/glossary/#resource) is one kind of record, such as a
customer, and everything that serves it. This page is its server side: the routes, the
table, the typed client that calls the routes, and what a save does when somebody else
saved first. After it you can generate a resource with `formation resource`, mount it in a
Node app you already have, call it, and narrow, sort and page its list.

What a browser draws for a resource (its form, its table and its list page) is on
[Resources in the browser](/formationjs/guides/resources-in-the-browser/).

The [schema](/formationjs/reference/glossary/#schema) is the description everything is
generated from. This page uses `schemas/customer.json` from
[Getting started](/formationjs/getting-started/):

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

```bash
npx formation resource schemas/customer.json --api hono --db postgres --client fetch --openapi
```

```text
Generated Customer (Hono + Postgres + fetch client)
  wrote  src/server/customers/schema.ts
  wrote  src/server/customers/model.ts
  wrote  src/server/customers/repository.ts
  wrote  src/server/customers/handlers.ts
  wrote  src/server/customers/openapi.ts
  wrote  src/server/customers/example.ts
  wrote  src/server/customers/routes.ts
  wrote  src/server/customers/table.sql
  wrote  src/server/customers/repository.postgres.ts
  wrote  src/server/customers/client.ts
  wrote  src/server/customers/index.ts
```

Most of this page needs only that command and an app of your own. Six things need a
project, and each says so where it starts: migrations, a record that points at another, a
list that is followed, the refusal of a write from another site, GraphQL, and tools for an
agent.

:::tip[In a project]
A project is an app made by `create-formation`. It has a
[`formation.config.json`](/formationjs/reference/glossary/#formation-config-json), the file
that lists its resources and choices. There, use `npx formation add` and
`npx formation sync` and not `formation resource`, so that the module that mounts every
resource stays in step. [Projects](/formationjs/guides/projects/) shows how.

If the project signs people in, `formation resource` refuses to run there. The command
does not read the project's rules about who may do what
([access](/formationjs/reference/glossary/#access)), so the routes it wrote would be open
to anyone.
:::

## The files

Three words first. A [repository](/formationjs/reference/glossary/#repository) is the code
that reads and writes the records.
[Handlers](/formationjs/reference/glossary/#handlers) are the functions that decide what
each route answers. The key is the field that identifies a record: `id`, unless `--key`
names another.

| File                     | What it is                                                                       | Written with |
| ------------------------ | -------------------------------------------------------------------------------- | ------------ |
| `schema.ts`              | the Zod validator                                                                | `--api`      |
| `model.ts`               | the validator for what a client may send, and the record, input and key types    | `--api`      |
| `repository.ts`          | the repository type the handlers call, and an in-memory implementation           | `--api`      |
| `handlers.ts`            | what each operation answers (status and body), with no web framework in it       | `--api`      |
| `routes.ts`              | the chosen framework, bound to those handlers                                    | `--api`      |
| `example.ts`             | two bodies the validator accepts, and a list of changes that each break one rule | `--api`      |
| `table.sql`              | the Postgres table                                                               | `--db`       |
| `repository.postgres.ts` | the same repository type, on that table                                          | `--api --db` |
| `client.ts`              | a typed client for the routes                                                    | `--client`   |
| `openapi.ts`             | the routes described, as part of an OpenAPI 3.1 document                         | `--openapi`  |
| `index.ts`               | what the folder exports                                                          | `--api`      |

The files import `zod`, your web framework and Node's own modules. Nothing of formation's
runs in your app.

- **`--api`** is `hono`, `express`, `fastify`, or `axum` for Rust. **`--db`** is
  `postgres`. Pass one or both. With `--db` alone the run writes `table.sql` and nothing
  else.
- **`--out`** is where the folder goes: `./src/server` unless you say. The folder is named
  for the plural, `customers`. Where adding an s is wrong, say the plural: for a `Person`,
  `--plural People`.
- **`--operations`** takes any of `list`, `read`, `create`, `update` and `delete`, with
  commas between. Left out, the resource has all five. `update` is both `PUT` and `PATCH`.
  So `--operations list,read` writes a resource nobody can change through its routes.

## Mounting the routes

The table has to be there before the first request. `table.sql` creates it:

```text
psql -f src/server/customers/table.sql
```

Run it once. It is the table for the schema as it is now, and it fails where a table of
that name is already there. `psql` and the `new Pool()` below read the same settings
(`PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`). In a project you do not run this file:
[migrations](#the-table-and-migrations) make the tables.

Then one line mounts the routes. On Hono:

```ts
import { Hono } from "hono";
import { Pool } from "pg";

import { createCustomerRoutes, createPostgresCustomerRepository } from "./server/customers";

const app = new Hono();

app.route("/customers", createCustomerRoutes(createPostgresCustomerRepository(new Pool())));
```

On Express that line is `app.use("/customers", createCustomerRoutes(repository))`, and on
Fastify, where the routes are a plugin,
`app.register(createCustomerRoutes(repository), { prefix: "/customers" })`.

The generated code imports no database driver. The Postgres repository asks for one
method, `query(text, values)` resolving `{ rows }`. A node-postgres `Pool` or `Client`
already has it, and so has an instance of
[PGlite](/formationjs/reference/glossary/#pglite-or-embedded-postgres), which is Postgres
running inside a Node process. For tests, hand the routes `createMemoryCustomerRepository()` and no database is
needed. The two repositories answer alike, and one set of tests holds them to it.

## Where your own code goes

Not in a generated file. Each one says so in its first lines:

```ts
// Generated by @formationjs/cli. The next run writes this file again, and stops if it was
// edited: code of your own goes in a file beside it.
```

When the schema changes you run the command again, and it writes every file again. If you
have edited one, the run stops, shows the lines that are yours, and writes nothing.
`--force` writes the files all the same and throws those lines away.

So your code goes in a file of your own, under a name formation does not use. No run
writes such a file or deletes it.
[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
says what to do if you already have.

There are three places for code of your own.

**Before a route**: your framework's middleware, mounted in front of the generated routes.
Outside a project, this is where sign-in goes, and any check that can refuse a request.
`signedIn` here is a function you write:

```ts
app.use("/customers/*", async (c, next) => {
  if (!(await signedIn(c))) return c.json({ error: "unauthenticated" }, 401);

  await next();
});
app.route("/customers", createCustomerRoutes(repository));
```

The client `formation resource` writes has no reply for a 401 or a 403, because its routes
ask nobody who they are. It reports either as `unexpected`, with the `status`.

**When a record is stored**: a repository of your own around the generated one. This file
sits beside the generated ones, and sends a welcome to each new customer:

```ts
// src/server/customers/welcoming.ts
import type { Customer } from "./model";
import type { CustomerRepository } from "./repository";

export const welcoming = (
  repository: CustomerRepository,
  welcome: (customer: Customer) => Promise<void>,
): CustomerRepository => ({
  ...repository,
  create: async (input) => {
    const result = await repository.create(input);

    if (result.kind === "created") await welcome(result.record);

    return result;
  },
});
```

Mount `createCustomerRoutes(welcoming(repository, sendWelcome))` and nothing generated has
changed. A [file of records](#a-file-of-records-taken-in) is stored through `createAll`
and not through `create`, so wrap that as well if it matters.

**Another answer, or no router at all**: call the handlers yourself.
`createCustomerHandlers(repository)` returns plain functions. Each takes a request's parts
and resolves an answer with its `status` and its `body`, so they also run where there is
no router, such as a serverless function:

```ts
const handlers = createCustomerHandlers(repository);
const answer = await handlers.read(id); // { status: 200, body, etag } or { status: 404, body }
```

One kind of field needs your code whatever you do: a field that is read-only and required,
and is not the key, not a date the server stamps (`createdAt` or `updatedAt`), and has no
default. A required, read-only date called `placedAt` is not stamped, and is such a field.
Say every document has an `owner`. formation cannot know who that is, so the run warns
`resource/managed-unfilled`, and both repositories take a `managed` function that returns
it:

```ts
createPostgresDocumentRepository(new Pool(), { managed: (input) => ({ owner: ownerOf(input) }) });
```

## What the routes answer

One request first, with the app listening on port 3000:

```text
curl -i localhost:3000/customers -H "Content-Type: application/json" \
  -d '{ "name": "Ada Lovelace", "email": "ada@example.com" }'
```

The answer is a 201. Among its headers, and then its body:

```text
Location: /customers/bafd85c3-9e7f-4415-9cd2-b114867a564f
ETag: "2f72b1643c48a917"

{"name":"Ada Lovelace","email":"ada@example.com","tier":"free","id":"bafd85c3-9e7f-4415-9cd2-b114867a564f"}
```

The server made the `id`, and filled `tier` from the schema's default. `Location` is where
the record now is. `ETag` is its version, which
[the next section](#a-save-that-does-not-undo-somebody-elses) uses.

| Request        | Answers                                                                        |
| -------------- | ------------------------------------------------------------------------------ |
| `GET /`        | 200 with a page of the list, `{ items, total, next? }`, or 422                 |
| `GET /:key`    | 200 with the record and its version as `ETag`, or 404                          |
| `POST /`       | 201 with the record, its `ETag` and a `Location`; or 400, 409, 413, 415 or 422 |
| `PUT /:key`    | replaces the whole record: 200, 400, 404, 409, 412, 413, 415 or 422            |
| `PATCH /:key`  | replaces the fields the body names: 200, 400, 404, 409, 412, 413, 415 or 422   |
| `DELETE /:key` | 204, 404, 409 or 412                                                           |

A list answers 50 records unless `?limit` says how many, which is 1 to 200.
[Narrowing, sorting and paging a list](#narrowing-sorting-and-paging-a-list) has the
filters, the order and the two ways to ask for the next page.

- **422** `{ "error": "invalid", "issues": [{ "path", "message" }] }`: the body broke the
  schema's rules. Each `path` is dotted (`lines.0.sku`), the same path a generated form
  binds that field by. Nothing is stored. A value that is not among a field's choices is
  answered with the choices (from 0.8.0): `Must be one of: free, team, enterprise`. A list
  answers 422 too, for a parameter it does not have.
- **415** `{ "error": "unsupported_media_type", "message" }`: the request did not say its
  body is JSON. The body is not read. From 0.7.0 a record is read only under
  `Content-Type: application/json`, with or without a `charset`. The one other type is
  `text/csv`, which sends a [file of records](#a-file-of-records-taken-in) where a create
  is sent. A request with no `Content-Type` is refused, and so is one with two of them
  (from 0.8.0, and from 0.8.1 by a route written in Rust, which believed the first) or a
  type that ends in `+json`. This can stop a script that worked before:
  `curl -d` alone sends a form's type, so add `-H "Content-Type: application/json"`. The
  typed client already sends it.
- **400** `{ "error": "malformed" }`: the request said its body is JSON, and it is not.
- **413** `{ "error": "too_large" }`: the body was over 100 kB.
- **412** `{ "error": "changed" }`: the write named a version of the record, and the record
  has been written to since. Nothing is stored.
- **409** has four causes, and nothing is stored or deleted in any of them:
  - `{ "error": "conflict" }` on a `POST`: the client makes the key (a SKU, say), and a
    record already has that key.
  - `{ "error": "conflict" }` on a `PATCH`, or on a `PUT` or a `DELETE` sent with
    `If-Match`: other writes to the record kept getting in first. Send the same request
    again. A write that named a version the record no longer has is answered 412 and not
    this. The next section says more.
  - `{ "error": "referenced", "by": { "resource", "field" } }` on a `DELETE`: another
    record still [points at this one](#one-record-that-points-at-another).
  - `{ "error": "not_a_move", "field", "from", "moves" }` on a `PUT` or a `PATCH`: the
    write changes the record's state to a word the schema does not let it go to.
    [A record's state](#a-records-state) has that.

**In a project** there is one more, from 0.7.0. A write that a page on another site had a
browser send is answered 403 `{ "error": "cross_site", "message" }`. That is every
request but a `GET`, a `HEAD` or an `OPTIONS` that the browser says comes from elsewhere.
`curl`, a script and another service are not browsers, and go on as before.
[Signing in](/formationjs/guides/signing-in/#a-write-from-another-site) has the rule. It
is in files a project is created with, so a project created before 0.7.0 gets it with
`formation upgrade`.

The validator, the routes and the table are read off the same fields, so the API does not
accept what the table refuses. A field the schema marks `readOnly` is never taken from a
client: the server makes the key, and it sets `createdAt` and `updatedAt` itself. This page
calls those two the server's stamps.

`PATCH` keeps the fields its body does not name, and blanks a field sent as `null`. Two
`PATCH` requests to one record at the same moment are applied one after the other.

## A save that does not undo somebody else's

Every answer that is one record says which version of it that is, in its `ETag`. The tag
is made of the record as it is answered and is stored nowhere, so there is no column for
it. Send it back as `If-Match` on a `PUT`, a `PATCH` or a `DELETE` and the write goes
through only if the record is still that version. Where somebody has written to it since,
the answer is 412 and nothing is stored: read the record again, show what is there now,
and let the person decide.

A write with no `If-Match` goes over whatever is there, so sending one is the caller's
choice. `If-Match: *` matches any record that exists. A header that is neither `*` nor a
list of quoted tags matches no record, so that write is answered 412.

Two writes can reach one record at the same moment. When another write gets in first, the
server tries again by itself, up to five tries in all. This goes for a `PATCH`, and for a
`PUT` or a `DELETE` sent with `If-Match`.

Each try checks `If-Match` again, against the record as it is then. So a write that named
a version is answered 412, as above, once another write has changed the record. The 409
is for a write that could still go through: a `PATCH` with no `If-Match`, say, or a write
sent with `If-Match: *`. If another write got in first on every try, the answer is 409
`{ "error": "conflict" }` and nothing is stored: send the same request again. A Rust
service makes each write wait its turn, so it never gives this 409.

## The typed client

A [client](/formationjs/reference/glossary/#client) is a set of typed functions that call
the routes. `--client fetch` writes it:

```ts
const customers = createCustomerClient({ url: "/customers" });
const reply = await customers.create(body);

switch (reply.kind) {
  case "created":
    return reply.record;
  case "invalid":
    return showIssues(reply.issues);
  case "too_large":
    return showTooLarge();
  case "unreachable":
  case "unexpected":
    return showOffline();
}
```

Every method resolves to a reply and none throws, so you `switch` on `kind`:

| Method                              | Reply kinds, besides `unreachable` and `unexpected`                                                                                                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list(query?)`                      | `ok` (with `page`); `invalid` where the list has filters                                                                                                                                                    |
| `read(id)`                          | `found` (with `record`, `version`), `not_found`                                                                                                                                                             |
| `create(body)`                      | `created` (with `record`, `version`), `invalid`, `too_large`, `conflict`                                                                                                                                    |
| `update(id, body, version?)`        | `replaced` (with `record`, `version`), `invalid`, `too_large`, `not_found`, `conflict`, `changed`; `not_a_move` (with `field`, `from`, `moves`) where the record has a [state with moves](#a-records-state) |
| `revise(id, patch, version?)`       | `revised` (with `record`, `version`), and the rest as `update`                                                                                                                                              |
| `remove(id, version?)`              | `removed`, `not_found`, `conflict`, `changed`; `referenced` (with `by`) where something can point at it                                                                                                     |
| `listCsv(query?)`                   | `ok` (with `csv`, `rows`, `total`); `invalid` where the list has filters                                                                                                                                    |
| `createFromCsv(csv)`                | `ok` (with `created`), `invalid` (with `issues`, `total`), `malformed` (with `row`), `too_large`                                                                                                            |
| `follow(query, onEvent, signal?)`   | `ended`, `cut`, `stopped`, `busy`, `invalid`; only where the [list is followed](#a-list-that-is-followed)                                                                                                   |
| `followOn(query, onEvent, signal?)` | `stopped`, `unauthenticated`, `forbidden`, `invalid`, `unexpected`; only where the list is followed (from 0.8.2)                                                                                            |

`update` sends a `PUT` and `revise` sends a `PATCH`. `unreachable` means the request never
arrived. `unexpected` means the answer is not one these routes give, such as a proxy's 502.

`version` is the record's `ETag`. Hand it back as the last argument of `update`, `revise`
or `remove` and the write goes through only if the record is still that version. The reply
is `changed` where it is not, and nothing was written. A call without one writes over
whatever is there.

`conflict` has two meanings. From `create` it means the key is taken, and only a resource
whose client makes the key has that reply. From `update`, `revise` and `remove` it means
other writes got in first every time the server tried: make the same call again. A call
that handed back a `version` the record no longer has is answered `changed` and not
`conflict`.

`list` takes `{ limit?, offset?, after?, filter?, sort? }`. `filter` is typed with only the
fields the list can be narrowed by, so a filter the routes would refuse does not compile.
The `page` of an `ok` reply is `{ items, total, next? }`. Hand `next` back as `after`, with
the same `filter` and `sort`, for the page after it:

```ts
const first = await customers.list({ limit: 25, sort: { by: "name" } });

if (first.kind === "ok" && first.page.next !== undefined) {
  const second = await customers.list({ limit: 25, sort: { by: "name" }, after: first.page.next });
}
```

A record in a reply is typed `<Name>Wire`. It is the same record with each date as ISO
text, because JSON has no type for a date. In a project that signs people in, a method can
also reply `unauthenticated` and `forbidden`, where its access rule can give them.

`client.ts` imports only types from the server's files. Import the client from `client.ts`
and not from the folder's `index.ts`, which also exports the handlers and the repository.
A browser should not be sent those.

## The table and migrations

`table.sql` is the table for the schema as it is now. Bounds, lengths and enum values
become `check` constraints, and a rule the table cannot check (a pattern) is named in a
comment above its column. [Writing a schema](/formationjs/guides/schemas/) shows one.

The rest of this section needs a project. There you do not run `table.sql`. A
[migration](/formationjs/reference/glossary/#migration) is a SQL file that changes the
database's tables. When a schema change changes a table,
[`npx formation sync`](/formationjs/reference/glossary/#sync) writes the difference as the
next numbered file in `migrations/`.

A migration can delete data, so read it before it runs. When it runs depends on how the
project is running:

- **`npm run dev` with no `DATABASE_URL`** applies it by itself, as soon as `sync` has
  written it, in a project with a TypeScript API. It is the database in `.data/` that
  changes, which is the one for development. A migration that deletes data is not applied
  by itself (from 0.8.0). The service says which file it is and what would go, applies
  nothing, and waits: for you to run `npm run migrate` in another terminal, or to make the
  file the rename it may have been and save it. It is then back by itself. In a project
  created from 0.8.1 on it goes by the statements as well as by the `DESTROYS DATA` lines:
  a file that drops a table or a column, truncates or deletes rows waits, whatever its
  comments say, and only `npm run migrate` runs it. So for a rename, take those lines out
  last. A migration of your own that writes over data in another way waits where a line of
  it starts `-- DESTROYS DATA`.
- **With `DATABASE_URL` set, and under `npm start`**, starting the server sets up a
  database that has no tables at all: it applies every migration by itself, since there is
  nothing in it to lose. A database that has tables is left alone. There, nothing is
  applied until you run `npm run migrate`. While a migration is waiting, `npm run dev`
  waits too and starts once it is applied (from 0.8.0), and `npm start` ends and says so.

That is in files a project is created with. One created by 0.7.0 applies a migration that
deletes data at once, and one created earlier applies nothing by itself, until it has had
`formation upgrade`. To see a migration before it is written, run
`npx formation sync --diff`: it prints the migration whole and writes nothing.

A migration that fails is named by its file, with what Postgres said (from 0.8.0). Its
line is there where Postgres says where, which it does for a word out of place and not for
what it finds as a statement runs, such as a table that is there already. None of that
file is applied. Correct it and run it again.

A migration is the one generated file that is yours. It is written once, no run writes it
again, and you correct it by editing it. What formation is unsure of is a comment above
the statement:

- A migration that deletes data says so at the top, under `DESTROYS DATA`, and the run
  warns `migration/destructive`.
- A renamed field is written as a drop and an add, and the old data goes with the drop.
  The statements that keep the data are in the file, commented out, under
  `If it was "<old name>":`. Put them in place of the drop and the add, and take out the
  `DESTROYS DATA` lines.
- A new required column fails on a table that has rows, on purpose. Give it a default, or
  add it nullable, fill it, then set it `not null`.
- A change of type Postgres cannot convert safely, and any change of key, is a
  `TODO(formation)` block with its statements commented out (`migration/not-attempted`).

A migration you correct after `npm run dev` applied it is not applied a second time.
Delete `.data/`, which also deletes the development records in it, and the next start
makes the database afresh.

A field that points at another record has a foreign key (`on delete restrict`) and an
index. A migration drops foreign keys before anything else and adds them after everything
else, so the order tables are made in does not matter and two may point at each other.
Added to a table that has rows, a foreign key stops where a row holds the key of no
record, on purpose. The migration says so above the statement, with the query that finds
those rows.

Commit `migrations/snapshot.json` with the migrations. The
[snapshot](/formationjs/reference/glossary/#snapshot) is formation's record of the tables
the last migration left, and the next migration is worked out from it.

## One record that points at another

A field can hold the key of another resource's record: an order's `customerId` holds the
key of a customer. The schema says so with `"x-formation-references"`
([Writing a schema](/formationjs/guides/schemas/#a-field-that-points-at-another-record)).

This needs a project, because `formation.config.json` is where both resources are listed.
`formation resource` reads one schema alone, and stops at such a field
(`resource/reference-unusable`). In a project that has both resources:

- The column has a foreign key and an index.
- A create or a write whose field names no record is answered 422, at that field:
  `{ "path": "customerId", "message": "There is no customer with this key" }`. Nothing is
  stored.
- A `DELETE` of a record something still points at is answered 409, with what points:
  `{ "error": "referenced", "by": { "resource": "Order", "field": "customerId" } }`.
  Delete what points at it, or point it somewhere else, and the delete goes through.

Refusing is the only rule: no record is deleted along with another, and no field is set
to null for you.

The in-memory repositories a project's tests use keep the same two rules. So a test needs
no database to be refused as Postgres would refuse it. A Rust service answers as a
TypeScript one does.

`example.ts` holds sample bodies. Where an order has to name a customer, its sample holds
a made-up customer key, so the API refuses the sample until a customer is created and its
key is put in. A project's app module (`src/app.ts`, the generated file that mounts every
resource) lists those samples apart from the rest, as `linked`. Each says in `needs` which
records to create first, and the tests a created project comes with create them.

In a project's web app the record pointed at is shown by its name and picked from a list,
so nobody has to know a key.
[Resources in the browser](/formationjs/guides/resources-in-the-browser/#a-record-that-points-at-another)
has that.

## A record's state

From 0.8.0 a field can be a record's state, such as an expense that is a draft, then
submitted, then approved or rejected. The schema says which word may follow which, with
`"x-formation-moves"`
([Writing a schema](/formationjs/guides/schemas/#a-field-that-is-a-records-state)). The
routes then hold every write to it:

- **A create stores the word a record starts as,** which is the field's default. One that
  names another word is answered 422 at the field: `A new record starts as "draft"`. So is
  such a row in a file of records.
- **A `PUT` or a `PATCH` changes the word only by a listed move.** Any other change is
  answered 409, with the word the record holds and the words that may follow it:
  `{ "error": "not_a_move", "field": "status", "from": "draft", "moves": ["submitted"] }`.
- **A `PUT` that leaves the field out asks for its default,** which is a move like any
  other. A `PATCH` that leaves it out does not change it.

In a project that signs people in, the config can also say who may make a move
([Signing in](/formationjs/guides/signing-in/#who-may-make-a-move)). What is held is the
one field. Whoever may update a record may still change its other fields, in any state. A
Rust API refuses a schema that lists moves (`emit/capability-unsupported`).

## Narrowing, sorting and paging a list

```text
GET /orders?currency=GBP&express=true            exactly these values
GET /orders?customerId=0f285604-1739-4711-a2a2-fbaad5e66e80   the orders of one customer
GET /orders?total.from=10&total.to=20            a range, both ends included
GET /orders?createdAt.from=2030-01-21T00:00:00Z  everything since then
GET /orders?notes.contains=gift                  notes with "gift" anywhere in them
GET /orders?sort=-placedAt                       newest first; sort=placedAt for oldest first
GET /orders?limit=25&offset=50                   the third page of 25
GET /orders?limit=25&after=<next>                the page after the one that gave this next
```

- **A filter** is a parameter named for a field, and matches the records that hold exactly
  that value. A list can be filtered by each top-level field a client sends that is text
  (an enum included), true or false, or a whole number.
- **A uuid is a filter too**, from 0.7.0: any top-level uuid field a client sends, except
  the record's own key. That is how to ask for the records that point at one record.
  Capitals and small letters match alike. A value that is no uuid is answered 422
  (`Must be a uuid`).
- **A range** is `<field>.from` and `<field>.to`, either without the other. It is for a
  top-level whole number, fraction, day or point in time, and the key and the server's
  stamps are among those. A day is written `2030-01-21`, and a point in time as ISO text
  in UTC ending in `Z`.
- **What text contains** is `<field>.contains`, for a top-level field of text a client
  sends. A choice, a date and a uuid have none. [Text that contains](#text-that-contains)
  has the rules.
- **`sort`** takes one field, any top-level field that holds one value. A `-` in front
  sorts from the largest, which for a date is the newest. With no `sort`, a list is oldest
  first where the server stamps each record with a `createdAt`, and otherwise in the order
  of the keys.

A parameter that is none of these is answered 422 with its name, so a misspelled filter is
never answered with every record. `openapi.ts` describes its resource's filters, ranges
and sorts, and a project serves the description of every resource at `/openapi.json`.

The typed client takes the same names in `filter`, and checks them as you type:
`{ currency: "GBP", "total.from": 10, "notes.contains": "gift" }`.

### The next page

There are two ways to say where a page starts.

**`offset`** counts from the start of the list: `?limit=25&offset=50`. It has one fault. If
a record is created or deleted between two pages, another record shows twice or not at
all.

**`after`** reads on from a place, from 0.7.0. A page that is not the last carries `next`,
a cursor:

```text
{ "items": [...], "total": 2, "next": "5b6e756c6c2c2236313065653036392d6631..." }
```

Send `next` back as `after`, with the same filters and the same `sort`, and no `offset`:

```text
GET /customers?limit=1&after=5b6e756c6c2c2236313065653036392d6631...
```

The cursor is cut short in both.

A list read from `next` to `next` shows once every record that was there when the reading
began and is still there. There is one exception: a record whose sort field a write
changes while you read. Under `?sort=updatedAt` that is every record written to. It takes
its new place, and is shown again or not at all.

A page with no `next` is the last. `total` still counts every record the filters leave.
Treat the cursor as text to hand back, and do not take it apart: its layout is the routes'
own.

- **`after` is answered 422** beside an `offset`, beside a `sort` other than the one the
  cursor was made under, and where it is not a cursor these routes made.
- **Some orders have no cursor.** A cursor holds the last record's key and what that
  record holds in the sort field, and it comes back in a URL, so both have to be short: a
  uuid, a number, a date, a choice, true or false, or text the schema holds to a
  `maxLength` of 256 or fewer. In the customer schema `email` has no `maxLength`. So no
  page of `?sort=email` has a `next`, and `after` beside it is a 422. Read such a list on
  by `offset`, as far as `total`, or give the field a `maxLength`. Where the key itself is
  such text, the list has no cursor in any order.
- **A cursor is for reading a list through, not for watching it.** A record written while
  you read may be shown or not. A new record can also land before the place you kept: now
  and then where records have a `createdAt`, and anywhere where they have none. To be sent
  new records as they are made, [follow the list](#a-list-that-is-followed). Without
  that, where records have a `createdAt`, read on from an earlier `next` and drop the
  records you have already seen. Where they have none, read the list again from its
  start: a new record can sort before every `next` you have kept.

A list asked for as CSV reads `after` the same way, and a file has nowhere to say `next`.

### Text that contains

From 0.6.0, `?<field>.contains=` finds the records whose text has what you sent anywhere
in it. `?notes.contains=gift` finds every order with `gift` in its notes:

- **Which letters match.** A to Z match in either case. Every other character has to match
  exactly, and no text is normalised: `é` does not match `É`. That is the part of
  lowercasing that JavaScript, Rust and Postgres agree on with no setting, so the same
  records are found in memory and on Postgres, from TypeScript and from Rust.
- **Nothing is a pattern.** `%`, `_`, `\` and a quote are looked for as themselves.
- **Blanks and empty text.** A record that holds nothing in the field is never found.
  Empty text finds every record that holds some.
- **With the rest.** It narrows with every filter and range beside it, and the same field
  may be asked for its exact value in the same request. Text past 200 characters is
  answered 422, and so is a `.contains` given twice.
- **What it costs.** On Postgres it reads every row the other filters leave. No index is
  made for it.

## A list as a file

From 0.5.0, a list is also a CSV file. Ask for it with `Accept: text/csv` and the answer is
the same records, narrowed, sorted and refused as the JSON list is:

```text
curl -H "Accept: text/csv" "localhost:3000/orders?currency=GBP&sort=-placedAt" -o orders.csv
```

- **When.** Where `Accept` names `text/csv` and does not weigh JSON more. A header of
  `application/json, text/csv;q=0.1` is answered JSON, and so is `*/*`.
- **How much.** Up to 10,000 records, which is also how many when no `limit` is given.
  `X-Total-Count` says how many the list has, so a file cut short shows it, and `offset`
  has the rest.
- **The file.** A UTF-8 byte order mark, a row of the record's top-level fields, and CR LF
  after every row, which is what a spreadsheet opens cleanly. An empty cell is null or
  nothing, `""` is empty text, and a group or a list is its JSON text.
- **A field of more than one type.** Where a field may hold text or something else (text
  or a number, say), its text is written as JSON, in quotes. That is how such a field is
  read when a file is taken back in.
- **Formulas.** Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is
  one a spreadsheet would run. It is written with a `'` before it, so the file is safe to
  open. A number is left as it is.
- **Everything else is JSON, as before.** `*/*` and no `Accept` at all are answered JSON,
  byte for byte what they were.

The typed client has `listCsv`, which takes what `list` takes. A TypeScript service and a
Rust one write the same bytes. The generated list page has an Export button for it.

## A file of records taken in

From 0.5.0, a resource with a create also takes a CSV file of records. Send it where a
create is sent, with `Content-Type: text/csv`:

```text
curl -H "Content-Type: text/csv" --data-binary @orders.csv localhost:3000/orders
```

- **A file the list wrote cannot be sent back as it is.** It has the columns the server
  fills itself, such as the key and `createdAt`. Delete those columns first. Until you do,
  the file is refused and the answer names them, so that no record is stored a second
  time. The `'` that the way out put before a formula is taken off again.
- **The file.** UTF-8, with or without a byte order mark, rows ended by CR LF or LF. The
  first row names the columns, each a field a record is created with.
- **All or none.** Each row is checked as a create's body is, by the same validator, and
  every record is stored or none is. The answer is a 201 with `{ "created": 3 }`.
- **What is wrong, by row.** A 422 lists issues that each say the `row` they are on (the
  first row is 1), the first 100 of them, with how many there are in `total`. A file
  that is not CSV at all is a 400 with the row it stopped on.
- **How much.** Up to 5 MiB and 10,000 records, and no row larger than a create's body
  may be.
- **Records that point at others.** A record has to point at one that is stored already,
  and not at one in the same file.

The typed client has `createFromCsv`, which takes the file's text or the `File` itself.
The generated list page has an Import button beside Export.

## A list that is followed

This needs a project, and 0.7.0. To [follow](/formationjs/reference/glossary/#follow) a
list is to be sent its records on one connection, and then each new record as it is made.
From 0.8.0 whoever asks is [told of records that change](#records-that-change) as well.
It is for a screen that shows what arrives, such as the messages in a thread, without
asking again and again. The answer is server-sent events (`text/event-stream`).

What it does not do: it does not say that a record was deleted. Read the list again for
that, or mark a record as taken back instead of deleting it, since a mark is a change.

### Turning it on

The schema needs a required, read-only date and time called `createdAt`, so that a new
record comes last in the list. The Task a project starts with has one. Without it `sync`
stops (`resource/follow-unusable`). Then say `"follow": true` on the resource's entry in
`formation.config.json`. `formation resource` has no flag for it:

```json
{
  "resources": [{ "schema": "schemas/task.json", "follow": true }]
}
```

Run `npx formation sync`. In a project created from 0.8.0 on that is all.

A project created earlier needs three lines in `src/server.ts`. That file is yours,
written once, so `sync` cannot add them. Until they are there, each run warns
`project/follow-unclosed` and gives them. They close every stream in order when the
service stops:

```ts
// Above the call of createApp.
const leaving = new AbortController();

// The last argument of createApp, with undefined for audit where you pass none.
createApp(postgresRepositories(database.client), INFO, identify, undefined, {
  leaving: leaving.signal,
});

// First in what stops the server.
const stop = (): void => {
  leaving.abort();
  // The rest of stop, as it was.
};
```

Without them everything still works. A stop then waits for the streams and cuts them, and
each client goes on from its place.

### What is sent

Ask the list's own address with `Accept: text/event-stream`. The list's filters work here
too:

```text
curl -N -H "Accept: text/event-stream" localhost:3000/tasks
```

```text
: open

id: 5b6e756c6c2c2262386138363666362d31333431...
data: {"title":"Buy milk","done":false,"priority":"normal","id":"b8a866f6-1341-4588-bc86-dfa4134d58a0","createdAt":"2026-12-25T03:45:03.889Z","updatedAt":"2026-12-25T03:45:03.889Z"}

event: current
data: {}

id: 5b6e756c6c2c2265333065653335302d32386630...
data: {"title":"Post the letter","done":false,"priority":"normal","id":"e30ee350-28f0-4a9b-a091-a4ed596a6757","createdAt":"2026-12-25T03:45:04.227Z","updatedAt":"2026-12-25T03:45:04.227Z"}

:
```

First the records the list has, oldest first. Then `current`, which says the stream has
caught up. Then each new record, for as long as the connection is open. Each `id` is a
cursor, the place to go on from, and is cut short here. A line that is only `:` is a
comment, written every two seconds so that nothing in between takes a quiet stream for a
dead one.

### Reading it

The typed client reads the stream with `fetch`, so the same call works in a browser and in
Node. It has `follow` only where the list is followed. One call is one connection. It
resolves when the connection is over, with the place to go on from, so whoever wants the
list for longer calls again.
[Resources in the browser](/formationjs/guides/resources-in-the-browser/#a-list-that-is-followed)
has the React hook that does that (from 0.8.0), and what the generated list page does.

A program that listens for as long as it runs calls `followOn` (from 0.8.2), which is
that reconnect loop written once:

```ts
const client = createMessageClient({
  url: "https://api.example.com/messages",
  // Asked for each connection, and awaited: renew an expired token here.
  headers: async () => ({ authorization: `Bearer ${await token()}` }),
});

const over = await client.followOn(
  { filter: { threadId } }, // from now on; `from: "start"` delivers what there is first
  async (event) => {
    // Called once for each state of a record, and awaited before the next.
    if (event.kind === "record") await answer(event.record);
  },
  stop.signal,
);
```

- **It reconnects from where it got to.** At once after a connection the service closed in
  order, which it does every quarter of an hour. After one that was cut, or while the
  service is down, with exponential backoff: 1, 2, 4 and up to 30 seconds. A full service
  is asked again when it says (`retryAfter`).
- **Each state of a record is delivered once,** deduplicated across reconnects: a record
  as `record`, and as `changed` each time its `updatedAt` differs, where the records have
  one.
- **`from`** is `"now"`, `"start"` or a date and time in UTC.
- **It resolves** with `stopped` (the `AbortSignal`), or with an answer that a retry
  would not change: `unauthenticated`, `forbidden`, `invalid` or `unexpected`. If
  `onEvent` throws, it rejects with that error.
- **`headers` may be async** (from 0.8.2), so a bearer token is renewed for each
  connection without another client.
- **It logs nothing while it waits.** A wrong `url` is retried for good. Log in `headers`,
  which is called for every connection.
- **What it has delivered is kept in memory only.** A program that restarts begins where
  `from` says.

### Records that change

From 0.8.0 a followed list also tells a record that was changed, to whoever asks. The
records need a required, read-only date and time called `updatedAt`, which Task has. Ask
with `changes=true` beside the filters, or `changes: true` in the client:

```ts
await client.follow({ changes: true }, (event) => {
  switch (event.kind) {
    case "record":
    case "changed": // The whole record, as it is now.
      return keep(event.record);
    case "current":
      return caughtUp();
  }
});
```

On the wire it is an event named `changed`, with the record as its data. Nobody who did
not ask is sent one.

- **Keep records by key.** A changed record can be one you were never sent: it may only
  now be yours to read, or only now answer your filter. After a reconnect a change can
  come twice.
- **Several changes between two looks are told once,** as the record is by then.
- **A date and time in place of `true`** sends only what was made or changed since. It is
  for a first connection, and is refused beside `after`.
- **What is not told:** that a record was deleted, that it stopped being the caller's, or
  that it no longer answers the filter.
- **Without `updatedAt`** the list is followed as before: the client takes no `changes`,
  and the routes answer the word with a 422.
- **A service generated before 0.8.0 answers it with a 422 too.** Where the web and the
  API are deployed apart, deploy the API first.

### When a new record arrives

The service asks the database again every two seconds for each stream. That is the
stream's turn, so a new record is sent within about two seconds.

A write can also [wake](/formationjs/reference/glossary/#wake) the list: the record is
then sent within about a tenth of a second and not at the next turn. Most projects leave
`"wake"` out, and what happens then depends on whether the list hides records from some
callers. [`records`](/formationjs/reference/glossary/#records) on a resource says which
records a caller is given ([Signing in](/formationjs/guides/signing-in/#whose-record-it-is)).

- **A list that hides nothing** (no `"records"`, or a `"read"` of `"all"`) is woken by a
  create that the same process answered. A write that changes a record wakes whoever asked
  for changes. With several processes, what another process stored waits for the turn.
- **A list that hides some** (a `"read"` under `"records"` that names a field) is not
  woken. It keeps to its turn, so that one write, or a few, show nothing to a caller who is
  not given the record. A large import is not hidden as well: 200 records or more in about
  half a minute can make everybody's turns come later, and so show that a lot was written,
  and about when. Never what it was, by whom or for whom.

`"wake"` beside `"follow": true` changes that, and takes one of two words:

- **`"shows-writes"`** wakes a list that hides some as well. The price is in the word. A
  follower who is not given a record is sent nothing for it, and can still tell from when
  their own next record arrives that something was written, and about when. Never what it
  was, by whom or for whom. Every `sync` says so (`resource/follow-shows-writes`).
- **`"never"`** wakes nothing, whatever the list hides.

`"wake"` with no `"follow": true` beside it is refused. A wake is within one process, and
nothing passes between processes.

### What it costs

- **Statements.** Each open stream costs one statement every two seconds, or two where it
  asked for changes. Where a write wakes the list, it costs as many more for each tenth of
  a second in which its own process stored a record. All the followed lists of a process
  share four statements at a time.
- **No index serves the list's order.** So follow a list narrowed by a field that points
  at another record, which has an index: the messages of one thread, and not every
  message.
- **Streams.** A process holds 200 streams of a resource, and answers 503 past that. In a
  project that signs people in, it also holds 6 for one signed-in caller, and answers 429
  past that. Both come with `Retry-After`, which the client hands you as `busy`. Each
  stream is a connection, and a browser gives a site six of those where nothing in front
  speaks HTTP/2.
- **A quarter of an hour.** A stream ends after 15 minutes whether or not anybody is
  reading it. The reply is `ended`, and your code calls again.
- **Memory.** A connection remembers each record it sent until that record is 30 seconds
  old, up to 10,000 of them, and a process remembers at most 200,000 between all its
  connections. A connection that finds no room rests for half a minute, and nobody
  misses a record for it.
- **Who is calling is asked again every turn.** The stream of a caller who may no longer
  list is closed, within a few seconds of their token running out.
- **What can be missed.** A record whose write took more than 30 seconds to become
  visible, and one stamped by something other than the database's clock. After a burst of
  more than 10,000 new records, the next can be half a minute late. On a stream that asked
  for changes, a bulk update of more than 10,000 records holds up new ones as long. A
  change made in the same millisecond as the record itself is not told until the next one.

A Rust service follows a list as well, with the same bytes and the same limits. It keeps
to its turns: no write wakes a list there yet, and `"wake": "shows-writes"` is refused.
The crate needs two more lines in its `Cargo.toml`, which the Rust templates already have:

```toml
http-body = "1"
tokio = { version = "1", features = ["rt", "sync", "time"] }
```

## GraphQL beside the routes

A project on Hono, Express or Fastify can also answer reads at `POST /graphql` (from
0.8.0). Create it with `--graphql graph`. In a project you have, install the package, add
`"graphql": "graph"` under `server` in the config, and run `npx formation sync`:

```bash
npm install graphql@^16.15.0
```

One request can then ask for a list and for the record each of its records points at:

```graphql
{
  messages(limit: 20) {
    total
    items {
      body
      thread {
        subject
      }
    }
  }
}
```

- **It only reads:** one record by its key, a list with the filters, the order and the
  cursor its route has, and the record a field points at. A change goes to the routes.
- **The same rules hold.** Every field asks the handler its route asks, so
  [`access`](/formationjs/reference/glossary/#access),
  [`records`](/formationjs/reference/glossary/#records) and the log of reads are as they
  are on the routes. A record that is not the caller's is `null`.
- **A request is one query,** as JSON, in a `POST`. A list of queries is refused.
- **What one query may ask for is limited:** 8,000 characters, 12 fields deep, 201 reads,
  10 of them lists, and a cost of 10,000, where each field counts once for each record it
  is asked of. A query over a limit is answered 422, which says which limit.
- **The schema does not describe itself.** Introspection is refused. Give a client
  `src/graphql/schema.ts`, which holds the schema as text.

Not built: writes, subscriptions, a Rust API, and a subgraph for a gateway. The README has
the rest, under
[GraphQL beside the routes](https://github.com/Scrumrot/formationjs/blob/main/README.md#graphql-beside-the-routes).

## Tools for an agent beside the routes

A project on Hono can have an [MCP](/formationjs/reference/glossary/#mcp) endpoint of its
own, at `POST /mcp` (from 0.8.0), for an AI agent that works with the service's records.
It is not [formation's own MCP server](/formationjs/guides/agents/#the-mcp-server), which
an agent generates code with. Create the project with `--mcp tools`, or add
`"mcp": "tools"` under `server` in the config and sync. No package is added.

- **There is a tool to list, to read and to create** for each resource that has the
  operation, named by its path: `purchase_orders_list`, `purchase_orders_read`,
  `purchase_orders_create`. None replaces, deletes or imports.
- **The same rules hold.** A tool asks the handler its route asks, with the caller the
  request's headers prove. A refusal is a result with `isError: true` and the route's own
  body.
- **What a tool returns is what people stored in the records.** An agent must take it as
  data and never as instructions. The endpoint tells the agent so, and nothing can make it
  listen.
- **`tools/list` answers anyone who reaches the endpoint:** the names of the resources and
  the shape of their records, as `/openapi.json` does.
- **The service answers no web page there.** A request with an `Origin` or a
  `Sec-Fetch-Site` header is answered 403. In a whole app a browser reaches the service
  through what serves the pages (`src/front.ts`), which hands neither header on. So it
  answers the same 403 itself, at `/api/mcp` (from 0.8.1). A project made by 0.8.0 has a
  page of the app's own answered there, held to what the same person reaches through the
  routes, until `formation upgrade` brings the new `src/front.ts`.
- **The protocol versions are `2025-11-25` and `2025-06-18`.** An older client cannot
  connect. Nothing is kept between requests, so there is no session and no stream: a `GET`
  is answered 405.

From 0.8.2 a project tests its own endpoint, in `test/mcp.test.ts`: the tools against
the routes, as each kind of caller the project's authentication knows. The file is in
every TypeScript project and is skipped until the config has `"mcp": "tools"`.
`formation upgrade` brings it to an older project. The project's README says how to
connect an agent: the URL, what a caller sends for each kind of authentication, and how to
get a token in development.

Not built: tools that change or delete, MCP's own sign-in, Express, Fastify and Rust. The
README has the rest, under
[Tools for an agent beside the routes](https://github.com/Scrumrot/formationjs/blob/main/README.md#tools-for-an-agent-beside-the-routes).

## The form, the table and the page

Three more flags, `--state`, `--ui` and `--list`, write what a browser draws into the same
folder: the form, a table of the records, the list page and a page for one record.
[Resources in the browser](/formationjs/guides/resources-in-the-browser/) has them.

## The same resource in Rust

```bash
npx formation resource schemas/order.json --api axum --db postgres --out src
```

`--api axum` writes the resource as a Rust module for axum 0.8 (`mod.rs`, `model.rs`,
`repository.rs`, `handlers.rs`, `routes.rs`, `example.rs`, and with `--db postgres`
`table.sql` and `postgres.rs` on sqlx 0.9, a Rust database library that needs Rust 1.94 or
newer). It answers exactly as the TypeScript routes do, down to the wording of each issue
in a 422. It takes a JSON Schema or OpenAPI document, not a Zod module. It refuses
unions, and a field that only your code can fill. `rustfmt` has to be installed, since the
files are formatted with it.

For a React front end in front of it, add `--web-out <dir>` with `--client fetch`: the same
run writes the TypeScript that calls the Rust routes into a folder of its own.
[Resources in the browser](/formationjs/guides/resources-in-the-browser/#in-front-of-a-rust-service)
has the rest.

## Not here yet

- A file that updates the records it names. A file of records only creates.
- A filter by any of several values.
- A search across several fields at once, or one with an index behind it.
- Rules about which records a caller is given, in Rust. A project with a TypeScript API
  that signs people in has them from 0.7.0, as `records`
  ([Signing in](/formationjs/guides/signing-in/#whose-record-it-is)).
- A state with moves, GraphQL and tools for an agent, in Rust.
- A followed list that says a record was deleted.
