---
title: Glossary
description: What formation's own words mean, and the words from elsewhere that these pages use, each in a sentence or two with an example.
sidebar:
  order: 1
---

Each word has a heading of its own, so another page can link straight to it. formation's
own words come first, then words from elsewhere that these pages use. Both lists are in
alphabetical order.

Two words mean two things each: [planned](#planned) and [repository](#repository).

## formation's own words

### Access

Who may do each operation on a resource, in a project that asks who is calling. It is a
key of the resource's entry in `formation.config.json`:

```json
"access": { "read": "signed-in", "write": ["maintainer"] }
```

Here anybody signed in may read, and only a caller with the role `maintainer` may create,
change or delete. A rule is about an operation, not about which records: that is
[records](#records). See [Signing in](/formationjs/guides/signing-in/) and
[Configuration](/formationjs/reference/configuration/#access).

### Client

The typed client: `client.ts` in a resource's folder, a set of functions that call the
resource's routes and hand back typed answers. `client.create(data)` sends a new record
and returns either the stored record or what was wrong with it. See
[Resources](/formationjs/guides/resources/).

Some sentences also say "a client" for any program that calls the routes, as in "a field a
client may not send".

### Document

A JSON Schema or OpenAPI file (`.json`, `.yaml`), as against a Zod module, which is code.
A document can hold several schemas, and `--select` then says which one:

```bash
npx formation generate api/openapi.yaml --state zustand --ui mui --select NewPet
```

See [Writing a schema](/formationjs/guides/schemas/).

### Follow

A list that can be followed sends a caller the records it has and then each new one, on
one connection that stays open (server-sent events). A resource asks for it with
`"follow": true` in its entry in `formation.config.json`, and the typed client reads it
with `client.follow`. From 0.8.0 it also tells of records that change, to a caller who
asks. It does not tell of deletes. See
[Configuration](/formationjs/reference/configuration/#follow-and-wake).

<span id="formation-config-json"></span>

### `formation.config.json`

The file at a project's root that says which schemas are resources and what is generated
for each. You edit it, then run `npx formation sync`. A small one:

```json
{
  "server": { "api": "hono", "db": "postgres" },
  "resources": [{ "schema": "schemas/task.json" }]
}
```

See [Configuration](/formationjs/reference/configuration/) for its keys.

### Handlers

`handlers.ts` in a resource's folder: the code that decides what each operation answers,
its status and its body, with no web framework in it. `routes.ts` beside it binds the
handlers to the web framework the project uses, such as Hono. Both files are generated, so
code of your own goes in a file beside them. See [Resources](/formationjs/guides/resources/).

### Layout

Where a resource's fields go on screen: the sections and columns of its form, the columns
of its table, and what one record's page shows. It is data in the resource's entry in
`formation.config.json`, so no generated file is edited for it:

```json
"layout": { "list": ["title", "priority"] }
```

That table has two columns, in that order. See
[Configuration](/formationjs/reference/configuration/#layout).

### Migration

A numbered SQL file that changes the database's tables to match the schemas, such as
`migrations/0002_create_notes.sql`. `formation sync` writes one when a schema change
changes a table. It is written once, it is yours to edit, and no run writes it again. See
[Projects](/formationjs/guides/projects/).

### Moves

Which word of a record's state may follow which, such as `submitted` after `draft`. A
schema lists them on the field with `"x-formation-moves"`, and the service holds every
write to them. As a key of a resource's entry in `formation.config.json`, `moves` says who
may make one:

```json
"moves": { "approved": ["approver"] }
```

Only a caller with the role `approver` may move a record to `approved`. From 0.8.0, with a
TypeScript API. See
[Writing a schema](/formationjs/guides/schemas/#a-field-that-is-a-records-state) and
[Configuration](/formationjs/reference/configuration/#moves).

### Overlay

A folder of Kubernetes files for one place, laid over the files every place shares. In a
created project `deploy/kubernetes/base/` is shared, and `deploy/kubernetes/local/` is the
overlay for a cluster on your own machine. See [Deploying](/formationjs/guides/deploying/).

### Planned

It means two things.

- **In the registry:** a library formation knows by name and has not built. Asking for
  one is refused, and nothing is written. `--db mysql` is answered with the error
  `stack/incompatible`, and the message says the library is on the roadmap and not
  implemented yet. The registry gives a planned library no date. See
  [Stacks](/formationjs/reference/stacks/).
- **In `--json` output:** the status of a file a dry run would write. Under `--dry-run`
  nothing is written, so each file is `planned` where a real run would say `written`. See
  [From an AI agent](/formationjs/guides/agents/#--json).

### Records

As an ordinary word, the rows a resource stores: one task, one customer. As a key of a
resource's entry in `formation.config.json`, it says which of those a caller is given,
among the ones [access](#access) lets them ask for:

```json
"records": { "read": "all", "write": "author" }
```

Here every caller who may read sees every record, and only the caller named in a record's
`author` field may change it. It works in a project with a TypeScript API that asks who is
calling. See [Configuration](/formationjs/reference/configuration/#records).

### Registry

formation's own list of every library it knows, each marked `available` or
[planned](#planned). It is not the npm registry. `npx formation describe` prints it, and
[Stacks](/formationjs/reference/stacks/) shows it as tables.

### Repository

It means two things.

- **In generated code:** the code that reads and writes a resource's records.
  `repository.ts` holds its type and a version that keeps records in memory, and
  `repository.postgres.ts` is the same on a Postgres table. The handlers call it. See
  [Resources](/formationjs/guides/resources/).
- **A git repository:** where a project's files and their history are kept, as in "commit
  it to your repository".

### Resource

One kind of record, such as a task or a customer, and everything formation writes to serve
it: the routes, the validation, the table and, in an app, the form and the pages. A new
project starts with one resource, `tasks`, made from `schemas/task.json`, unless it is
created with `--resources`. A resource is named by its entry's `name`, or else after its
schema ([Configuration](/formationjs/reference/configuration/#how-a-resource-is-named)).
See [Resources](/formationjs/guides/resources/).

### Schema

The description of one kind of record: its fields, their types and their rules. It is the
one thing you write, as a Zod module, a JSON Schema file or an OpenAPI file, and
everything formation generates follows from it. `schemas/task.json` is the schema a new
project starts with. See [Writing a schema](/formationjs/guides/schemas/).

### Snapshot

`migrations/snapshot.json`: formation's record of the tables the last migration left
behind. The next migration is worked out against it, so commit it with the migrations.
See [Projects](/formationjs/guides/projects/).

### Stack

The libraries one run generates for. For a form that is what holds its state and what
draws it (`--state zustand --ui mui`). For a resource's server side it is what answers
HTTP and what stores records (`--api hono --db postgres`). See
[Stacks](/formationjs/reference/stacks/).

### Sync

`npx formation sync` brings a project back in step with its schemas and its config. It
writes the generated files again, removes the ones the config no longer asks for, and
writes a migration when a table changed. It stops, and writes nothing, when a generated
file has been edited since formation wrote it: see
[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file).

### Template

What `formation create` makes a whole project from: its files, with a few choices left
open, such as which web framework answers HTTP. `--template fullstack` is a service with a
React app in front of it. See [Templates](/formationjs/reference/templates/).

### Theme

What a generated app looks like, as six values under `web` in `formation.config.json`:
light or dark, two colours, how round a corner is, how much room controls take, and the
font.

```json
"theme": { "mode": "dark", "primary": "#0b6e4f" }
```

It works with MUI and, from 0.8.0, with shadcn/ui, where the second colour changes nothing.
See [Configuration](/formationjs/reference/configuration/#theme).

### Wake

A setting beside [follow](#follow). A followed list looks for new records every two
seconds. A wake is a write ending that wait early, so the new record is sent within about
a tenth of a second. Left out, `wake` is settled for you, and most projects leave it out.
With `"wake": "never"` no write ends the wait early. See
[Configuration](/formationjs/reference/configuration/#follow-and-wake).

## Words from elsewhere

### Access token and ID token

Two kinds of token a sign-in provider signs. An access token is permission to call a
service, and is what a request carries in its `Authorization` header. An ID token tells
one application who signed in, and is not permission to call anything. A created service
takes access tokens and refuses a token it can tell is an ID token. See
[Signing in](/formationjs/guides/signing-in/).

### Branch, of a choice

One of the shapes a value may take, where a schema says the value is one of several
(`oneOf`, `anyOf`, a Zod union). A field that holds either the word `anyone` or a list of
roles has two branches: the word, and the list. See
[Writing a schema](/formationjs/guides/schemas/).

### Claim

A named field inside a token. `sub` is the claim that says who the token is about, and
`aud` the one that says which service it is meant for. `OIDC_ROLES_CLAIM` tells a created
service which claim holds the caller's roles. See
[Signing in](/formationjs/guides/signing-in/).

### formstand

A form library that is used together with zustand. `--state formstand` generates a form
that is a real [formstand](https://github.com/Scrumrot/formstand) form, and the app then
needs the packages `formstand` and `zustand` 5, and React 19. See
[Forms](/formationjs/guides/forms/).

### JSON pointer

A path to one place inside a JSON file, written with slashes.
`#/components/schemas/NewPet` points at the schema named `NewPet` in an OpenAPI file, and
is one way to tell `--select` which schema you mean. See
[Writing a schema](/formationjs/guides/schemas/).

### kustomize

The part of `kubectl` that lays one folder of Kubernetes files over another, so a place
changes only what differs there. `kubectl apply --kustomize deploy/kubernetes/local`
applies the shared files with the local [overlay](#overlay) over them. See
[Deploying](/formationjs/guides/deploying/).

### MCP

Model Context Protocol: the way a coding agent is given extra tools. `@formationjs/mcp`
is an MCP server, a program the agent starts that offers it formation's commands as tools.
See [From an AI agent](/formationjs/guides/agents/). A created service can have one of its
own as well, for its records (from 0.8.0): see
[Resources](/formationjs/guides/resources/#tools-for-an-agent-beside-the-routes).

### OpenID Connect

A standard way to sign in through another service, called a provider (Keycloak, Entra ID
and Okta are three). The provider signs the person in and hands the app a signed token,
and the service checks that token on every request. `--auth oidc` creates a project that
works this way. See [Signing in](/formationjs/guides/signing-in/).

### PGlite, or embedded Postgres

PGlite is Postgres built to run inside another program. A created TypeScript project
started with no `DATABASE_URL` runs it inside the server and keeps its data in `.data/`,
so there is no database to install. With `DATABASE_URL` set, the project uses that
Postgres instead. See [Projects](/formationjs/guides/projects/).

### PKCE

Proof Key for Code Exchange. It is a step of signing in that lets an app that can keep no
secret, such as one running in a browser, show that the app finishing a sign-in is the one
that started it. The app a `fullstack` project gets with `--auth oidc` signs in this way.
See [Signing in](/formationjs/guides/signing-in/).

### Realm

Keycloak's word for one set of users, with the roles and applications that belong to it.
With Keycloak, the issuer a service trusts is a realm's address:
`https://<host>/realms/<realm>`. See [Signing in](/formationjs/guides/signing-in/).

### SBOM and CycloneDX

An SBOM (software bill of materials) is a list of every package a program is made of.
CycloneDX is a file format for one. In a created TypeScript project `npm run sbom` writes
every installed package with its version, source, checksum and licence. See
[Deploying](/formationjs/guides/deploying/).

### Subject

The name a caller is known by. With tokens it is the token's `sub` claim. With
certificates it is the subject written in the certificate, taken whole, such as
`CN=DOE.JANE.Q.1234567890,OU=STAFF,O=Example Agency,C=US`. A created service that asks
who is calling answers `/whoami` with it:
`{ "kind": "identified", "subject": "...", "roles": [...] }`. See
[Signing in](/formationjs/guides/signing-in/).
