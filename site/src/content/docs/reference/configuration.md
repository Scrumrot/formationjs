---
title: Configuration
description: The keys of formation.config.json, the file that says which schemas are resources in a project and what each is generated for.
---

`formation.config.json` is at a project's root. It lists the project's
[resources](/formationjs/reference/glossary/#resource) and says what is generated for
each. A resource is one kind of record, such as a task, and everything that serves it. Each
is made from a [schema](/formationjs/reference/glossary/#schema), the description of
that record which you write.

`formation add` and `formation sync` read the file. Run from any other folder, they stop
with the error `project/config-missing`. The file is plain JSON and yours to edit. Change
it, then run `npx formation sync`, which writes the generated files again from the schemas
and this file ([sync](/formationjs/reference/glossary/#sync)).

Its keys are a closed set: an unknown key is refused, as `project/config-invalid` with a
`path` to the key at fault. Other mistakes are refused too, some with a code of their own.
Nothing is written when the config is refused. A name with a slash in it, like those two,
is the code of a message the tool prints: an error, a warning or a note.

A config for an app with two resources, where callers sign in:

```json
{
  "server": {
    "api": "hono",
    "db": "postgres",
    "client": "fetch",
    "auth": "oidc",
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
  "resources": [
    {
      "schema": "schemas/task.json",
      "access": { "read": "signed-in", "write": ["maintainer"], "delete": ["admin"] }
    },
    {
      "schema": "schemas/country.json",
      "key": "code",
      "operations": ["list", "read"],
      "access": { "read": "anyone" }
    }
  ]
}
```

## Top level

| Key         | What it is                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `$schema`   | optional. Where an editor finds [a schema for the file](#a-schema-for-the-file). Not read, kept |
| `server`    | the service: what answers HTTP, what stores records, and where the files go                     |
| `web`       | optional. What is written for a browser, for every resource                                     |
| `resources` | the list of resources, one entry per schema                                                     |

### A schema for the file

Everything on this page is also a JSON Schema, which is how an editor completes a key as
you type it and marks a wrong one before any command runs. `@formationjs/cli` ships it
from 0.2.0, so in a project that has that or a later one installed:

```json
{
  "$schema": "./node_modules/@formationjs/cli/formation.config.schema.json"
}
```

A project created from the `service` or `fullstack` template by 0.2.0 or later starts
with that line. That file is the schema of the version the project runs. On 0.1.0, and
where there is no `node_modules` at the root (a Rust project), the newest release's is at
`https://scrumrot.github.io/formationjs/formation.config.schema.json`. In code it is
`configSchema()` from `@formationjs/cli`.

The schema is built from the lists formation checks the file against, and tested against
them. So it accepts every config formation accepts. It also accepts a few that formation
refuses, because it cannot state a rule about two keys at once. Two such rules: `list`
under `web` needs `client` under `server`, and `logs` is for a Rust project only.
`npx formation sync` has the last word on whether a config is right.

## `server`

| Key          | What it is                                                                                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`        | what answers HTTP: `hono`, `express`, `fastify`, or `axum`, which makes the project a Rust crate                                                                                                                                   |
| `db`         | what stores records: `postgres`                                                                                                                                                                                                    |
| `client`     | a typed client for the routes: `fetch`. In a Rust project it needs a `web` section                                                                                                                                                 |
| `auth`       | how a caller is identified: `none`, `oidc` or `client-certificate`. Left out, it is `none`. See [Signing in](/formationjs/guides/signing-in/)                                                                                      |
| `out`        | the folder resource folders go in. Default `src/resources`                                                                                                                                                                         |
| `app`        | the module that mounts every resource, which means it attaches each resource's routes to one app (`src/app.ts`, or `src/app.rs`). Regenerated on every run                                                                         |
| `migrations` | the folder [migrations](/formationjs/reference/glossary/#migration) are written to (`migrations`): the SQL files that change the tables. Left out, none are written. [Projects](/formationjs/guides/projects/) says how one is run |
| `openapi`    | the path the app serves its OpenAPI description at (`/openapi.json`). Left out, no description is generated or served                                                                                                              |
| `logs`       | a Rust project only: how a route says why it answered 500. `stderr` (the default) or `tracing`                                                                                                                                     |
| `audit`      | what is put on record: `writes` (the default) or `reads-and-writes`. See [Who changed what](/formationjs/guides/who-changed-what/)                                                                                                 |
| `imports`    | the extension a relative import in a generated file ends in. `js` where TypeScript runs with `"module": "NodeNext"`, `ts` for a program Node runs unbuilt. Left out, imports have no extension                                     |
| `graphql`    | from 0.8.0: `graph` to answer reads at `POST /graphql` as well, or `none` (the default). See [`graphql` and `mcp`](#graphql-and-mcp)                                                                                               |
| `mcp`        | from 0.8.0: `tools` to give the service tools for an AI agent at `POST /mcp`, or `none` (the default). See [`graphql` and `mcp`](#graphql-and-mcp)                                                                                 |

Values for `api`, `db` and `client` have to be ones formation's
[registry](/formationjs/reference/glossary/#registry) marks `available`. The registry is
formation's own list of the libraries it knows, and [Stacks](/formationjs/reference/stacks/)
shows it.

`openapi` has to be a plain path: segments of letters, digits, `.`, `-`, `_` or `~`, no
trailing slash. Where `app` is set, it may not be `/health`, may not be at or under a
resource's path, and in a project with `auth` set may not be `/whoami`. With `graphql` or
`mcp` set it may not be that one's address.

Take `app` out and the module is not deleted. It stays where it is, formation stops
writing it, and the run says so. The file is yours from then on, and you mount each new
resource in it by hand.

### `graphql` and `mcp`

Each adds one address beside the routes, and both need `app`. What each answers and
refuses is in [Resources](/formationjs/guides/resources/#graphql-beside-the-routes).

| Key and value        | The API it needs             | What is written                                                         | What you install               |
| -------------------- | ---------------------------- | ----------------------------------------------------------------------- | ------------------------------ |
| `"graphql": "graph"` | `hono`, `express`, `fastify` | `schema.ts`, `graph.ts`, `routes.ts` in a `graphql` folder beside `app` | `npm install graphql@^16.15.0` |
| `"mcp": "tools"`     | `hono`                       | `tools.ts`, `routes.ts` in an `mcp` folder beside `app`                 | nothing                        |

A new project gets the key, the files and the package in one run with `--graphql graph` or
`--mcp tools`. In a project that exists, `sync` writes no `package.json`, so it warns
`graphql/package-missing` until the package is there. From 0.8.1 it says so too where the
package is listed under `devDependencies` only, since a created service's image is
installed without those. With either key set, no resource may be served at that address:
give one whose plural is `graphql` or `mcp` another `plural`. In a `fullstack` project
what serves the app answers a page's call to `/api/mcp` with a 403 whether or not the
project has the tools (from 0.8.1), so a resource whose plural is `mcp` needs another
there in any case.

With `"graphql"` set, a project where no resource has a `read`, or none has a `list`,
compiles from 0.8.1. In 0.8.0 its `graph.ts` did not pass the project's own typecheck.

## `web`

| Key     | What it is                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ui`    | required. What draws: `mui`, `mui@7`, `mui@9` or `shadcn`                                                                                        |
| `state` | what holds a form's values: `zustand`, `formstand`, `react-hook-form` or `tanstack-form`. Given, each resource gets its form. Needs `server.api` |
| `list`  | `table`, or `page` for the table and the page records are managed on. Needs `server.client`                                                      |
| `app`   | a `.tsx` module that lists every resource's page, with each resource's access rules, for an app to mount. Needs `list` to be `page`              |
| `theme` | from 0.7.0: what the app looks like, as six values. Needs `app`. See [`theme`](#theme)                                                           |
| `data`  | from 0.8.0: `tanstack-query` for one cache the pages read and write through. Needs `list` to be `page`, and `app`. See [`data`](#data)           |
| `out`   | a Rust project only, and required there: the folder each resource's TypeScript goes in, such as `web/src/resources`                              |

At least one of `state` and `list` is needed. A resource gets what it can use: one with no
`list` operation gets no table or page, and one that takes no writes gets no form.

In a TypeScript project the web files go in each resource's own folder, and `out` is
refused. In a Rust project `out` must be a folder apart from `server.out` and
`server.migrations`, neither inside the other.

The project has to be able to compile what is written: React, the UI library and JSX. The
`fullstack` template has them. The `service` template does not, so adding `web` to one
means adding those by hand. Take the section out and the next `sync` removes what it wrote.

`ui` says what the generated components are drawn with. The rest of a created app (its
frame, its stylesheet, its packages) is of the kit it was created with, by `--ui`. To
change this key later leaves those as they were.

### `theme`

`theme` says what the app looks like, as data. Change a value and run `npx formation sync`:
no generated file is edited for it.

```json
{
  "theme": {
    "mode": "system",
    "primary": "#0b6e4f",
    "secondary": "#c2410c",
    "radius": 10,
    "density": "compact",
    "font": "Inter, system-ui, sans-serif"
  }
}
```

| Key         | What it takes                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| `mode`      | `light`, `dark`, or `system` for whichever of the two the reader's system asks for. Left out, light        |
| `primary`   | the colour of what is pressed and what is on, as `#rgb` or `#rrggbb`                                       |
| `secondary` | the colour that stands beside the primary one, as `#rgb` or `#rrggbb`                                      |
| `radius`    | how round a corner is, in pixels: a whole number from 0 to 32                                              |
| `density`   | `comfortable` or `compact`, which is smaller controls with less room between them. Left out, `comfortable` |
| `font`      | a font family as CSS writes one. No font is fetched or bundled, so name one the reader's machine has       |

Every key may be left out, and one left out is the UI library's own. It works with MUI
and, from 0.8.0, with `shadcn`.

- **What is written.** `sync` writes `theme.ts` beside the module `app` names, and writes
  it again on every run. So change the values here and not that file. With MUI it exports
  MUI's theme. With `shadcn` it exports `applyTheme`, which sets the kit's `dark` class and
  CSS variables on the page.
- **A colour that could not be seen is moved to one that can.** With MUI, on a dark page, a
  colour too dark for text to be read in is written as the nearest lighter one that can be
  read. With `shadcn`, on a light page and a dark one, a button is filled with the nearest
  colour that stands out from the page by 3 to 1, and a link is written in the nearest that
  can be read.
- **With `shadcn`, `secondary` changes nothing,** and the run says so
  (`project/theme-unused`). Every colour but `primary` is in the app's own stylesheet.
- **A new project has it.** One created from `fullstack`, `rust-fullstack` or
  `rust-fullstack-single` starts with `"theme": { "mode": "light" }`.
- **A project on MUI created before 0.7.0 takes two steps.** Add the key and run
  `npx formation sync`. Then, once, in `src/web/main.tsx` (`web/src/web/main.tsx` in a
  Rust project), which is your file: import `ThemeProvider` from `@mui/material` and
  `theme` from `./theme`, and put `<ThemeProvider theme={theme}>` round `<CssBaseline />`
  and `<App />`.
- **Take the key out** and `theme.ts` is removed with it, so take that import out as
  well.

### `data`

With `"data": "tanstack-query"` the generated pages read and write through one cache, so a
change made on one page is known to the next.
[Projects](/formationjs/guides/projects/#one-cache-for-the-pages) says what it holds and
when it is emptied.

- **What is written.** `queries.ts` in each resource's folder, and `data.tsx` beside the
  module `app` names.
- **What you install.** `@tanstack/react-query@^5.108.9`. A project created with
  `--data tanstack-query` lists it already. In any other, the run warns
  `project/data-uninstalled` and gives the command until it is listed.
- **`redux-toolkit`** is known by name and not built. A config that asks for it is refused.

## `resources`

Each entry is a schema and what is generated for it:

| Key          | What it is                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------- |
| `schema`     | required. The schema's path, relative to the config file                                                             |
| `library`    | what the schema is written in: `zod`, `json-schema` or `openapi`. Read off the file when left out                    |
| `select`     | for a JSON Schema or OpenAPI file that holds several schemas: which one, by name or JSON pointer                     |
| `export`     | for a Zod module: which export holds the schema                                                                      |
| `name`       | the resource's name, taken as it is given. Default: after the schema, [as below](#how-a-resource-is-named)           |
| `key`        | the field that identifies a record. Default `id`, added as a uuid when the schema has none                           |
| `plural`     | the plural, when adding an s is wrong (`People`)                                                                     |
| `label`      | from 0.5.0: the field a record is shown by where another record points at it. Default: see below                     |
| `operations` | a list, a subset of `list`, `read`, `create`, `update`, `delete`. Default: all five                                  |
| `access`     | who may do what, in a project whose `auth` is not `none`. See [`access`](#access)                                    |
| `records`    | from 0.7.0: which of its records a caller is given. See [`records`](#records)                                        |
| `moves`      | from 0.8.0: who may move a record to which word of its state. See [`moves`](#moves)                                  |
| `follow`     | from 0.7.0: `true` to let a caller stay connected to the list and be sent new records. See [below](#follow-and-wake) |
| `wake`       | from 0.7.0, beside `follow` only: `never` or `shows-writes`. See [below](#follow-and-wake)                           |
| `layout`     | from 0.7.0: where the fields go in the form, the table and a record's page. See [`layout`](#layout)                  |

Two resources may not share a name (give one another `name`) or a folder (give one another
`plural`). The message says which to change. From 0.8.1 a resource's folder may not be the
migrations directory or hold it, which is refused at its `plural`, and `server.migrations`
may not be `server.out` or hold it.

#### How a resource is named

A `name` is taken as it is given. Left out, the resource is named after its schema: the
name `select` picks it by, its export or its `title`, with a `Schema` at the end left off.
So `orderSchema` and a schema titled `Order Schema` are both an `Order`.

A `Form` at the end is kept (from 0.8.1). A schema titled `Consent Form` is the resource
`ConsentForm`, at `/consent-forms`, in a table of its own. Until 0.8.1 the word was left
off, so the same schema was a `Consent`.

A project that was synced before 0.8.1 and has such a resource is not renamed unasked.
`sync`, `add` and `upgrade` stop at the entry with `project/config-invalid` and write
nothing, until the entry says which name is meant:

- `"name": "Consent"` leaves everything as it is.
- `"plural": "ConsentForms"` has the new folder, path and table made and the old ones
  removed, with every row in the old table.

It is asked once. A run that goes through writes what it called each resource into
`.formation/manifest.json`, as `resources`, and a project whose record has that list is not
stopped. A name that changes there was changed by you, and the migration warns of the table
as it does for any rename. In a project whose record has no list yet, a run also stops
where it finds a `Consent` and a `Consent Form` and the project has one folder or table for
the two: one of them is new, and nothing says which. The message says what to write for
each case.

`label` is for a record that another record points at. Say an order holds the key of a
customer. The order's page then shows the customer's `name` and not the key, because
`name` is the customer's label. `label` names a top-level field of text or a number. Left
out, it is the first of `name`, `title`, `label` and `displayName` that is required text,
and with none of those a record is shown by its key. One that names no such field stops
the run (`resource/label-unusable`).

`formation add` for a schema already in the list changes the options its flags name and
keeps the rest of the entry (from 0.8.1). The run says what it kept, as
`project/entry-kept`. To take an option out, edit the file and run `npx formation sync`.

Before 0.8.1 it wrote the entry again from that run's flags, and a flag left out went back
to its default: an entry that had `"operations": ["list", "read"]` had all five again
unless `--operations list,read` was given again, a `plural` left out moved the resource to
another table, and a `label` was lost with nothing said. The entry kept its `access`,
`records`, `moves`, `follow`, `wake` and `layout`.

### Removing a resource

Removing a resource deletes its records. Taking an entry out of `resources` makes the
next sync delete the resource's generated files and write a migration that drops its
table, with every row in it. The run warns `migration/destructive` and names the file.
The rows go when that migration is run.

In a project created from the `service` or `fullstack` template, `npm run dev` with no
`DATABASE_URL` keeps its records in an embedded database, and runs each new migration as
soon as the file is written. From 0.8.0 one that deletes data waits: the service says
which file it is and what would go, and applies it once you run `npm run migrate`. From
0.8.1 it goes by the file's statements as well as by its `DESTROYS DATA` lines. In a
project created by 0.7.0 it is run at once, so stop `npm run dev` before the sync there.

To see what would go before anything does, take the entry out and run
`npx formation sync --dry-run`, which writes nothing.

A generated file you have edited is not deleted. It is left in place, and the run says so.

### `access`

```json
{ "access": { "read": "signed-in", "write": ["maintainer"], "delete": ["admin"] } }
```

Here anybody signed in may read and list. A caller with the role `maintainer` may create
and change. Only a caller with the role `admin` may delete.

| Key                                          | Covers                                    |
| -------------------------------------------- | ----------------------------------------- |
| `read`                                       | reading one record, and listing them      |
| `write`                                      | creating, changing and deleting           |
| `list`, `read`, `create`, `update`, `delete` | that one operation, in place of the above |

Each value is `"anyone"`, `"signed-in"`, or a list of roles, any one of which is enough.
A role's name is yours to choose. Which roles a caller holds comes from the sign-in:
[Signing in](/formationjs/guides/signing-in/) says where.

With `auth` set, every resource needs an `access` that covers every operation it has. With
`auth` set to `none`, an `access` is refused. `formation add` writes
`{ "read": "signed-in", "write": "signed-in" }` for the resource it adds.

### `records`

`access` is about an operation: it cannot say that a message is its author's alone.
`records` says which of a resource's records a caller is given, among the ones `access`
lets them ask for.

```json
{
  "schema": "schemas/message.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "records": { "read": "all", "write": "author" }
}
```

Here anybody signed in may read every message, and only the caller who created a message
may change or delete it. `author` is a field of the schema that the server fills with who
created the record: `"author": { "type": "string", "readOnly": true, "x-formation-caller": "creator" }`,
listed under `required`.

| Key                | Covers                                      |
| ------------------ | ------------------------------------------- |
| `read`             | which records a caller sees, one or listed  |
| `write`            | which records a caller may change or delete |
| `update`, `delete` | that one operation, in place of `write`     |

Each value is `"all"`, or the name of one top-level field of the record. The field is one
of three kinds:

- **A field the server fills with who created the record**, as `author` above. The record
  is its maker's.
- **A required list of text** that names the callers the record is for.
- **For `read` only, a field that points at another record.** Whoever is given that record
  is given this one.

What it does and what it does not:

- **It only narrows.** A caller is first asked whether `access` lets them in, and then
  whether the record is theirs. `records` opens nothing that `access` closes.
- **A record that is not yours to read is answered 404**, as a record that does not exist
  is. It is in no list, no total and no CSV file.
- **A record you may see and not change is answered 403.**
- **Say every rule.** Once `records` is written it has to say both who reads and who
  writes, for the operations the resource has. Leaving `read` out is refused: write
  `"all"` where every record is meant.
- **It needs a TypeScript API and `auth`.** With `auth` set to `none` it is refused
  (`project/records-unusable`), and a Rust project (`axum`) refuses the key.

[Signing in](/formationjs/guides/signing-in/) has the rest.

### `moves`

From 0.8.0 a schema can say which word of a record's state may follow which
([Writing a schema](/formationjs/guides/schemas/#a-field-that-is-a-records-state)). `moves`
says who may make a move, by the word moved to:

```json
{
  "schema": "schemas/expense.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "moves": { "approved": ["approver"], "rejected": ["approver"] }
}
```

Here anybody signed in may submit an expense, and only a caller with the role `approver`
may approve or reject one. Each key is a word of the field, and each value is
`"signed-in"` or a list of roles.

- **It is asked besides the rule for an update.** A word that is not named asks nothing
  more than that.
- **The schema says which moves there are,** and that is held with or without this key.
- **It is refused as `project/moves-unusable`** with `auth` set to `none`, on a resource
  whose schema lists no moves or that has no `update`, for a word no move leads to, and
  where `access` opens `update` to `"anyone"`.

### `follow` and `wake`

`"follow": true` lets a caller follow the resource's list. The caller stays connected, is
sent the records the list has, and is then sent each new record as it is made. This is
done with server-sent events, a way for a server to keep sending over one HTTP response:
the caller asks the list's own address with the header `Accept: text/event-stream`. The
typed client reads it with `client.follow`.

```json
{ "schema": "schemas/message.json", "follow": true }
```

- **A record that changes is sent to whoever asks** (from 0.8.0), where the schema has a
  required, read-only `updatedAt`: `changes=true` beside the list's filters, or
  `client.follow({ changes: true }, onEvent)`. A delete is never sent.
- **The generated list page says what is new** (from 0.8.0), and the resource gets a React
  hook, `use<Name>Follow`, for a screen of your own.
- **The list has to be in the order its records were made.** The schema needs a required,
  read-only date and time that the server stamps, such as `createdAt`. Without one the run
  stops (`resource/follow-unusable`). The resource also needs its `list` operation.
- **A TypeScript project created before 0.8.0 needs three lines in `src/server.ts`**, so
  that the streams are closed when the server stops. `sync` prints them, as the warning
  `project/follow-unclosed`, until they are there. A newer project has them.

`wake` goes beside `"follow": true` and nowhere else. Most projects leave it out.

A followed list looks for new records every two seconds. A wake is a write ending that
wait early, so the new record is sent within about a tenth of a second. Left out, `wake`
is settled by whether the list hides records from anybody who may list it:

- **A list that hides none** (no `records`, or a `read` of `"all"`) is woken by a create
  in the same process, and by a change for whoever asked for changes.
- **A list that hides some** (a `read` under `records` that names a field) is not woken.
  It keeps to its two seconds, so one write, or a few, show nothing to a caller who is
  not given them. A large import (200 records or more in about half a minute) can still
  slow the server enough to show that a lot was written, and about when. It never shows
  what was written, by whom or for whom.

| `wake`           | What it does                                              |
| ---------------- | --------------------------------------------------------- |
| `"never"`        | the list is never woken, whatever it hides                |
| `"shows-writes"` | the list is woken by a write, also where it hides records |

`"shows-writes"` has a cost, which is in its name. A caller who is not given a record is
still sent nothing for it. But from when their own next record arrives, somebody who
measures can tell that something was written, and about when. They cannot tell what was
written, by whom or for whom. Every run that asks for it on a list that hides records
warns `resource/follow-shows-writes`. A Rust project (`axum`) has no wake and refuses
`"shows-writes"`.

### `layout`

`layout` says where a resource's fields go, as data. Change it and run
`npx formation sync`: no generated file is edited for it. It names sections, columns and
order, and never a position on the screen.

It is what to reach for in place of editing a generated form or table. An edited generated
file stops the next sync, which writes nothing until the edit is moved or given up:
[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
says what to do then.

```json
{
  "schema": "schemas/supplier.json",
  "layout": {
    "form": [
      {
        "title": "Company",
        "columns": 2,
        "fields": ["name", "taxId", "status", "notes"],
        "wide": ["notes"]
      },
      { "title": "Contact", "columns": 2, "fields": ["email", "phone"] }
    ],
    "list": ["name", "status", "email"],
    "details": ["name", "status", "email", "phone"],
    "detailsBlank": "hide"
  }
}
```

That form has two sections, each in two columns, with `notes` across a whole row. The
table has three columns. A supplier's own page shows four fields, and leaves out any of
them that holds nothing.

| Key            | What it is                                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `form`         | the sections of the form, in order. Each section has `fields`, and may have a `title`, `columns` (1, 2 or 3; left out, 1) and `wide`                |
| `given`        | fields the form does not ask for, because the page that draws the form already knows their values and passes them in                                |
| `list`         | the fields that are the columns of the table, in order. A field not named has no column                                                             |
| `details`      | the fields one record's own page shows, in order. A field not named is not shown. Left out, the page shows every field, in the form's sections      |
| `detailsBlank` | what one record's own page does with a field that holds nothing: `"show"` says it is not set, and `"hide"` leaves the field out. Left out, `"show"` |
| `under`        | related records drawn under one record on its own page (from 0.8.2). Each entry is `{ "list", "by" }`, and may say `"as": "stream"`                 |

Inside a section of `form`, `fields` is the names in the order they are drawn, and `wide`
is those of them that take a whole row. Columns become one on a narrow screen.

- **A field the form's layout does not name is not dropped.** It is drawn after the
  sections, in the schema's order, and the run says which fields those are
  (`project/layout-unplaced`). So a field added to the schema later shows up in the form
  with nothing done.
- **A field `list` or `details` does not name is not shown there.** From 0.8.0 the run says
  which those are, under the same code, for each field a client sends.
- **Only top-level fields are placed.** A group or a list is placed whole, by its name.
- **A wrong name is refused**, as `project/config-invalid` at its place in the config,
  with the names that can be used. So is a field named twice.
- **`given` is for a form on a page of your own.** With `"given": ["threadId"]` on a
  message, the generated form draws no control for `threadId` and takes it as a required
  prop: `<MessageForm given={{ threadId }} onSubmit={save} />`. The resource's list page
  cannot know that value, so it has no New button and no Import. A field is in `given` or
  in a section of `form`, not in both.
- **`detailsBlank` is one choice for the whole record.** A switch that is off and a zero
  are values, and are shown.
- **`under` is a list of related records, by foreign key** (from 0.8.2). `list` is the
  other resource by its path, and `by` is the field of its records
  (`x-formation-references`) that holds this record's key:
  `"under": [{ "list": "replies", "by": "noticeId" }]`. `"as"` is `"list"` (the default:
  the other resource's list page, filtered to this record) or `"stream"` (a live feed over
  server-sent events, which needs `"follow": true` on the other resource). It needs `app`
  under `web`. A resource may be listed under itself, and under one record a resource is
  listed once.
  [Resources in the browser](/formationjs/guides/resources-in-the-browser/#related-records-under-a-record)
  says what each draws.
- **It needs a `web` section that writes what it lays out.** A `form` layout where no form
  is written does nothing, and the run warns.

It works with `mui`, `mui@7`, `mui@9` and `shadcn`.
