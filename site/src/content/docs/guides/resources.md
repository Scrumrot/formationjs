---
title: Resources
description: Generate a resource's server side from a schema, with its routes, validation, repository, table, migrations and typed client.
sidebar:
  order: 3
---

A resource is a kind of record and everything that serves it. After this page you can
generate one with `formation resource`, mount it, call it from a typed client, and narrow,
sort and page its list.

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

:::tip[In a project]
Inside a project made by `formation create`, use `npx formation add` and
`npx formation sync` instead, so the module that mounts every resource stays in step.
[Projects](/formationjs/guides/projects/) shows how. A project that asks who is calling
refuses `formation resource`, because the command reads no access rules.
:::

## The files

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

`--api` is `hono`, `express`, `fastify`, or `axum` for Rust. `--db` is `postgres`. Pass
`--api`, `--db` or both: with `--db` alone the run writes the table and nothing else. The
folder goes under `--out` (default `./src/server`) and is named for the plural (`--plural`
when adding an s is wrong). `--operations list,read` writes only those of the five
operations.

## Mounting the routes

```ts
import { Pool } from "pg";
import { createCustomerRoutes, createPostgresCustomerRepository } from "./server/customers";

app.route("/customers", createCustomerRoutes(createPostgresCustomerRepository(new Pool())));
```

On Express that line is `app.use("/customers", createCustomerRoutes(repository))`, and on
Fastify, where the routes are a plugin,
`app.register(createCustomerRoutes(repository), { prefix: "/customers" })`.

The generated code imports no database driver. The Postgres repository asks for one
method, `query(text, values)` resolving `{ rows }`, which a node-postgres `Pool` or `Client`
and a PGlite instance already have. For tests, hand the routes
`createMemoryCustomerRepository()` and no database is needed. The two repositories answer
alike, and one set of tests holds them to it.

To change what the API does, edit `handlers.ts`, not `routes.ts`. The handlers are plain
functions that take a request's parts and resolve `{ status, body }`, so they also run where
there is no router, such as a serverless function.

## What the routes answer

| Request        | Answers                                                                               |
| -------------- | ------------------------------------------------------------------------------------- |
| `GET /`        | 200 with `{ items, total }`; `?limit` (1 to 200, default 50), `?offset`, filters; 422 |
| `GET /:key`    | 200 with the record and its version as `ETag`, or 404                                 |
| `POST /`       | 201 with the record and a `Location`, 400, 413, 422, or 409 for a client's key in use |
| `PUT /:key`    | replaces the whole record: 200, 400, 404, 409, 412, 413 or 422                        |
| `PATCH /:key`  | replaces the fields the body names: 200, 400, 404, 409, 412, 413 or 422               |
| `DELETE /:key` | 204, 404, 409 or 412                                                                  |

- **422** `{ "error": "invalid", "issues": [{ "path", "message" }] }`: the body broke the
  schema's rules. Each `path` is dotted (`lines.0.sku`), the same path a generated form
  binds that field by. Nothing is stored.
- **400** `{ "error": "malformed" }`: the body was not JSON.
- **413** `{ "error": "too_large" }`: the body was over 100 kB.
- **412** `{ "error": "changed" }`: the write named a version of the record, and the record
  has been written to since. Nothing is stored.
- **409** `{ "error": "referenced", "by": { "resource", "field" } }`: a `DELETE` of a record
  another record still points at. Nothing is deleted.

The validator, the routes and the table are read off the same fields, so the API does not
accept what the table refuses. A field the schema marks `readOnly` is never taken from a
client: the key is made, `createdAt` and `updatedAt` are stamped.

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
choice. `If-Match: *` matches any record there is, and anything that is neither `*` nor a
list of quoted tags matches none. A 409 on such a write means the
record was written to every time the write was tried, and the same request can be made
again; a Rust service makes the write wait its turn and never answers it.

## One record that points at another

A field can hold the key of another resource's record, which the schema says with
`"x-formation-references"` ([Writing a schema](/formationjs/guides/schemas/#a-field-that-points-at-another-record)).
In a project that has both resources:

- The column has a foreign key and an index.
- A create or a write whose field names no record is answered 422, at that field:
  `{ "path": "customerId", "message": "There is no customer with this key" }`. Nothing is
  stored.
- A `DELETE` of a record something still points at is answered 409, with what points:
  `{ "error": "referenced", "by": { "resource": "Order", "field": "customerId" } }`.
  Delete what points at it, or point it somewhere else, and the delete goes through.

Refusing is the only rule: no record is deleted along with another, and no field is set
to null for you.

The in-memory repositories a project's tests use keep the same two rules, so a test needs
no database to be refused as Postgres would refuse it, and a Rust service answers as a
TypeScript one does.

In a project's web app, from 0.5.0, the record pointed at is shown by what it is called
and not by its key:

- **What a record is called** is its resource's `label` in `formation.config.json`: a
  top-level field of text or a number. Left out, it is the first of `name`, `title`,
  `label` and `displayName` that is required text. With none of those the key is shown.
- **A list and a record's page** show the label, linked to that record's own page.
  `src/web/pages.tsx` hands each page the clients of the resources its records point at.
- **The form picks the record** with a combobox, from 0.6.0: a box that shows the record
  held by its label, and drops a list that narrows as somebody types. Up to 200 records
  it narrows all of them in the browser, by the rule `.contains` has on the server. Past
  200, where the label is text, it asks the server (`<label>.contains`) once typing has
  stood for 250 ms, 20 records at a time, and says "Showing 20 of 134. Type to narrow
  it." where it shows only some. Either way the records come in the order of their
  labels. It is the ARIA combobox pattern: Down and Up move,
  Enter picks, Escape goes back to what was held, and what is said of the list is said
  in a polite live region. Past 200 records whose label is a number, a choice or none,
  the key is typed as before.
- **A page that is refused the other resource's list**, or handed no client for it, shows
  keys and takes a typed key. Nothing is said about it to the person looking.

An example record that has to point at another cannot be sent as it stands, since the key
written in it is the key of no record. A project's app module publishes those examples
apart from the rest, as `linked`, each saying in `needs` which records to make first. The
tests a created project comes with do that.

## Narrowing, sorting and paging a list

```text
GET /orders?currency=GBP&express=true          exactly these values
GET /orders?total.from=10&total.to=20          a range, both ends included
GET /orders?createdAt.from=2030-01-21T00:00:00Z everything since then
GET /orders?notes.contains=gift                notes with "gift" anywhere in them
GET /orders?sort=-placedAt                     largest first; sort=placedAt for smallest
GET /orders?limit=25&offset=50                 a page
```

- **A filter** is a parameter named for a field, and matches the records that hold exactly
  that value. Filters are the top-level fields a client sends that are text (an enum
  included), true or false, or a whole number.
- **A range** is `<field>.from` and `<field>.to`, either without the other, for a top-level
  whole number, fraction, day or point in time, the key and the server's stamps among them.
  A day is written `2030-01-21`, and a point in time as ISO text in UTC ending in `Z`.
- **What text contains** is `<field>.contains`, for a top-level field of text a client
  sends: not a choice, a date or a uuid. See below.
- **`sort`** takes one field, any top-level field that holds one value. A `-` in front
  sorts from the largest. With no `sort`, a list is oldest first where records are stamped,
  then by key.

A parameter that is none of these is answered 422 with its name, so a misspelled filter is
never answered with every record. `/openapi.json` lists each resource's filters, ranges
and sorts.

From 0.6.0, a list is also narrowed to the records whose text contains some.
`?notes.contains=gift` finds every order with `gift` anywhere in its notes:

- **Which letters match.** A to Z in either case, and nothing else is folded: `é` does not
  match `É`, the Kelvin sign is not `k`, and no text is normalised. That is the part of
  lowercasing that JavaScript, Rust and Postgres agree on with no setting, so the same
  records are found in memory and on Postgres, from TypeScript and from Rust.
- **Nothing is a pattern.** `%`, `_`, `\` and a quote are looked for as themselves.
- **Blanks and empty text.** A record that holds nothing in the field is never found.
  Empty text finds every record that holds some.
- **With the rest.** It narrows with every filter and range beside it, and a field may be
  asked by its exact value at once. Text past 200 characters is answered 422, and so is
  one given twice.
- **On the page.** The list page's box for such a field asks this, and not for the exact
  value: `milk` typed into Title finds the titles with milk in them.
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
  nothing, `""` is empty text, and a group or a list is its JSON text. Text in a field
  that may hold text or something else is written as JSON too, in quotes, which is how
  such a field is read when a file is taken back in.
- **Formulas.** Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is
  one a spreadsheet would run. It is written with a `'` before it, so the file is safe to
  open. A number is left as it is.
- **Everything else is JSON, as before.** `*/*` and no `Accept` at all are answered JSON,
  byte for byte what they were.

The typed client has `listCsv`, which takes what `list` takes, and the generated list
page has an Export button that saves the list as it is narrowed and sorted. A TypeScript
service and a Rust one write the same bytes.

## A file of records taken in

From 0.5.0, a resource with a create also takes a CSV file of records. Send it where a
create is sent, with `Content-Type: text/csv`:

```text
curl -H "Content-Type: text/csv" --data-binary @orders.csv localhost:3000/orders
```

- **The file.** UTF-8, with or without a byte order mark, rows ended by CR LF or LF. The
  first row names the columns, each a field a record is created with.
- **All or none.** Each row is checked as a create's body is, by the same validator, and
  every record is stored or none is. The answer is a 201 with `{ "created": 3 }`.
- **What is wrong, by row.** A 422 lists issues that each say the `row` they are on (the
  first row is 1), the first 100 of them, with how many there are in `total`. A file
  that is not CSV at all is a 400 with the row it stopped on.
- **How much.** Up to 5 MiB and 10,000 records, and no row larger than a create's body
  may be.
- **A file the list wrote.** It also has the columns the server writes itself, such as a
  key it mints and its stamps. Take those out first: the file is refused with their names
  until then, so that it is not stored a second time. The `'` before a formula is taken
  off again.
- **Records that point at others.** A record has to point at one that is stored already,
  and not at one in the same file.

The typed client has `createFromCsv`, which takes the file's text or the `File` itself.
The generated list page has an Import button beside Export, where the page can create:
it sends the file picked as it is, a file past 5 MiB not at all, and says how many
records were stored, or that none was, with each issue by its row and column. Stored,
the list is read again from its start.

## The typed client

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

| Method                        | Reply kinds, besides `unreachable` and `unexpected`                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| `list(query?)`                | `ok` (with `page`); `invalid` where the list has filters                                                |
| `read(id)`                    | `found` (with `record`, `version`), `not_found`                                                         |
| `create(body)`                | `created` (with `record`), `invalid`, `too_large`, `conflict`                                           |
| `update(id, body, version?)`  | `replaced` (with `record`, `version`), `invalid`, `too_large`, `not_found`, `conflict`, `changed`       |
| `revise(id, patch, version?)` | `revised` (with `record`, `version`), `invalid`, `too_large`, `not_found`, `conflict`, `changed`        |
| `remove(id, version?)`        | `removed`, `not_found`, `conflict`, `changed`; `referenced` (with `by`) where something can point at it |

`version` is the record's `ETag`. Hand it back as the last argument of `update`, `revise`
or `remove` and the write goes through only if the record is still that version; the
reply is `changed` where it is not, and nothing was written. A call without one writes
over whatever is there.

`conflict` is a reply of `create` only where the client makes the key, and of `update`,
`revise` and `remove` where the record was written to every time the write was tried:
the same call can be made again. `list` takes
`{ limit?, offset?, filter?, sort? }`, and `filter` is typed with only the fields the list
can be narrowed by, so a filter the routes would refuse does not compile. A record in a
reply is typed `<Name>Wire`: the record with every date as the text JSON carries it as. In
a project that asks who is calling, a method can also reply `unauthenticated` and
`forbidden`, where its rule can give them.

`client.ts` imports only types from the server's files. Import the client from `client.ts`
and not from the folder's `index.ts`, which also exports the handlers and the repository.

## The form, the table and the page

Three more flags write what a browser draws, into the same folder:

```bash
npx formation resource schemas/customer.json --api hono --client fetch \
  --state zustand --ui mui --list page
```

- **`--state` and `--ui`** write `<Name>Form/`, the same files as
  [`formation generate`](/formationjs/guides/forms/), with no control for a field the
  server owns and with the routes' own validator.
- **`--list table`** writes `<Name>ListTable.tsx`, a table of the rows it is handed. It
  fetches nothing, and draws Edit and Remove buttons only where it is handed `onEdit` and
  `onRemove`.
- **`--list page`** writes that table and the page around it (`<Name>ListPage.tsx`,
  `use<Name>ListPage.ts`), `<Name>Details.tsx` for one record, and a page for one record by
  its key (`<Name>DetailsPage.tsx`).

```tsx
// Once, outside the component: a new client is a reason to load the list again.
const customers = createCustomerClient({ url: "/customers" });

<CustomerListPage client={customers} may={{ remove: user.isAdmin }} />;
```

The page loads its rows 25 at a time, with Previous and Next. It has a control over the
table for each field the routes filter by that a person would type or pick, a "from" and a "to" for each field they take a
range of (a day is picked from the browser's own date input), and a heading that sorts
for each column the routes sort by. New and Edit open the form in a dialog, Remove asks
first, and every reply the client can give has a sentence. Edit asks for the record as
its form opens and sends that version with the save, so a save made after somebody
else's says so in the form and writes nothing. A delete is not held to a version. `may` hides buttons from
somebody who may not use them. It is not access control: the routes' rules are.

Not written yet: a range of a time of day (the page draws days), a filter or an order that
is remembered between visits, and a sort by two fields at once.

## The table and migrations

`table.sql` is the table for the schema as it is now. Bounds, lengths and enum values
become `check` constraints, and a rule the table cannot check (a pattern) is named in a
comment above its column. [Writing a schema](/formationjs/guides/schemas/) shows one.

In a project, when a schema change changes a table, `npx formation sync` writes the
difference as the next numbered file in `migrations/`, and `npm run migrate` applies it.
Read a migration before it runs. It is written once and never regenerated, and what it is
unsure of is a comment above the statement:

- A migration that deletes data says so at the top, under `DESTROYS DATA`, and the run
  warns `migration/destructive`.
- A renamed field is written as a drop and an add. The statements that keep the data are
  in the file, commented out, under `If it was "<old name>":`.
- A new required column fails on a table that has rows, on purpose. Give it a default, or
  add it nullable, fill it, then set it `not null`.
- A change of type Postgres cannot convert safely, and any change of key, is a
  `TODO(formation)` block with its statements commented out (`migration/not-attempted`).

A field that points at another record has a foreign key (`on delete restrict`) and an
index. A migration drops foreign keys before anything else and adds them after everything
else, so the order tables are made in does not matter and two may point at each other.
Added to a table that has rows, a foreign key stops where a row holds the key of no
record, on purpose. The migration says so above the statement, with the query that finds
those rows.

Commit `migrations/snapshot.json` with the migrations. It is formation's record of the
tables the last migration left, and the next one is worked out from it.

## The same resource in Rust

```bash
npx formation resource schemas/order.json --api axum --db postgres --out src
```

`--api axum` writes the resource as a Rust module for axum 0.8 (`mod.rs`, `model.rs`,
`repository.rs`, `handlers.rs`, `routes.rs`, `example.rs`, and with `--db postgres`
`table.sql` and `postgres.rs` on sqlx 0.9, which needs Rust 1.94 or newer). It answers
exactly as the TypeScript routes do, down to the wording of each issue in a 422. It takes
a JSON Schema or OpenAPI document, not a Zod module, and refuses unions. `rustfmt` has to
be installed, since the files are formatted with it.

For a React front end in front of it, add `--web-out <dir>` with `--client fetch` (and
`--state`, `--ui` and `--list` as above): the same run writes the TypeScript that calls the
Rust routes into a folder of its own.

## Not here yet

A search for a record whose label is not text: past 200 records whose label is a number,
a choice or none, the key is typed (the picker from 0.6.0 searches a label of text). A
file that updates the records it names, rules about which records a caller may touch, a filter by any of several values, and a
search across several fields at once or one with an index behind it.
