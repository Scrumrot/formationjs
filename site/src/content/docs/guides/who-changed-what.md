---
title: Who changed what
description: The record a created project keeps of every attempt to change a record, what one entry holds, and where it goes.
sidebar:
  order: 6
---

Every project formation creates keeps a record of who tried to change what. After this page
you can read an entry, send entries somewhere other than the server's output, and decide
whether to put reads on record too.

## What is put on record

Every attempt to change a record is put on record before it is answered: what was tried,
on which record of which resource, what it was answered with, and by whom, where the
resource asks who is calling. The attempts that were refused are in it as much as the ones
that changed something: a `401`, a `403` and a `422` each leave an entry. So does an
attempt the service failed before it could tell who was calling (its identity provider
out of reach, say): a `500`, with no `caller`.

Reading leaves no entry, unless you ask for it (below). `/health`, `/whoami` and
`/openapi.json` never do.

This is done around the generated handlers and read off what they answered, so it is the
same under every framework, and in the Rust templates too.

## One entry

With nothing said about where, an entry is one line of JSON on the server's own output,
which is where a container's logs are collected from. Spread over lines here:

```json
{
  "log": "audit",
  "at": "2026-01-01T10:00:00.000Z",
  "resource": "tasks",
  "operation": "remove",
  "key": "8c2f...",
  "caller": { "kind": "identified", "subject": "...", "roles": ["..."] },
  "status": 204,
  "request": "5f0c1c1e-3b0a-4f6e-9a61-0d2f6c1b7e42",
  "peer": "10.0.3.17",
  "claimed": { "forwardedFor": "203.0.113.9" }
}
```

| Field       | What it is                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `log`       | always `"audit"`: what tells these lines from everything else the server prints                                                           |
| `operation` | `create`, `update` for a replace, `revise` for a `PATCH`, `remove`; `read` and `list` when reads are kept                                 |
| `key`       | which record. None of its fields are in the entry                                                                                         |
| `caller`    | who asked, where the resource asks who is calling                                                                                         |
| `status`    | what the request was answered with                                                                                                        |
| `request`   | an id the service made for this request, a random UUID. The answer carries it too, as `X-Request-Id`                                      |
| `peer`      | the address at the other end of the connection. Behind a proxy, that is the proxy's address                                               |
| `claimed`   | what the request's own headers said: `forwardedFor`, `requestId`, `traceId`, from `X-Forwarded-For`, `X-Request-Id` and `X-Amzn-Trace-Id` |
| `returned`  | for a list that was answered, how many records it handed over                                                                             |

`request` and `peer` are the service's own knowledge. `claimed` is anybody's word, kept
under a name that says so: nothing in the project decides anything from it. Each header is
held to a short shape before it is kept, so nothing a caller sends can end a line of the
log or start another.

## What an entry is not

- **What was written.** It names the record by its key and holds none of its fields. A log
  is kept longer than the records it is about, and read by more people.
- **Proof of where a request came from.** `peer` behind a proxy is the proxy, and
  `claimed` is what headers said.
- **A guarantee.** The entry is written after the change, not in its transaction, so a
  process that dies between the two has changed a record and said nothing. A request whose
  entry could not be kept is answered `500`.

## Where it goes

- **TypeScript.** Entries go to the server's output unless you hand `createApp` a fourth
  argument in `src/server.ts`: an `Audit` from `./app`, which is a function that takes an
  entry. It is waited for before the request is answered.
- **Rust.** Something that implements the `Audit` trait. `ToOutput` writes each entry as a
  line of JSON on the process's output, and `Unrecorded` keeps none (for a test). In a
  project, hand your own to `app::memory_app_with` or `app::postgres_app_with` in
  `src/main.rs`.
- **On AWS**, the containers' output is kept in CloudWatch, in
  `/aws/containerinsights/<project>/application`, for a year unless you change
  `log_retention_days`. [Deploying](/formationjs/guides/deploying/) has more.

Do not write a second audit layer beside it, and do not add a record's fields to an entry.

## Reads, too

```json
{ "server": { "audit": "reads-and-writes" } }
```

Set that in `formation.config.json` and run `npm run sync`, and every request to read a
record or list them is put on record as well, refused or not. A list's entry names no
record and says nothing of what the list was asked for, only how many records it returned.
`formation resource` takes the same choice as `--audit reads-and-writes`.

Weigh two things before turning it on:

- **The record gets much larger.** Most of what a service is asked is to read.
- **Entries name people.** Each says who asked. With reads on record, the log says who
  looked at which record and when, of everybody who uses the service. Who may read the log
  then matters as much as who may read the records.

## Addresses are personal data

Every entry holds one or more addresses, in a project that asks nobody who they are as in
one that does. How long the log is kept and who may read it is decided where the server's
output is collected, and is worth deciding with that in mind.

## What holds it

`npm test` in a created project takes each resource's example through create, replace and
delete and compares the entries, checks that a caller the service cannot identify is on
record as refused, and reads `audit` from the config to know whether reads must leave
entries.
