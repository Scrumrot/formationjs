---
title: Who changed what
description: The record a created project keeps of every attempt to change a record, what one entry
  holds, and where it goes.
sidebar:
  order: 6
---

Every project formation creates keeps an audit log: one entry for every attempt to change a
record, saying who tried what. After this page you can read an entry, search the log for one
record, send entries somewhere other than the server's output, and decide whether to log
reads too.

The log says that a record was changed, when, and by whom. It does not hold the record's old
or new values.

## What is logged

Every attempt to change a record is written to the audit log before it is answered. An entry
says what was tried, on which record of which
[resource](/formationjs/reference/glossary/#resource) (one kind of record, such as a task),
what the answer was, and who asked, where the resource asks who is calling.

The attempts that were refused are in the log as much as the ones that changed something. A
`401` (the caller was not identified), a `403` (not allowed) and a `422` (the data was not
valid) each leave an entry. So does an attempt the service failed before it could tell who
was calling, because its identity provider was out of reach, say. That entry has a `500` and
no `caller`.

A `403` whose body says `"error": "cross_site"` leaves no entry. It answers a write a
browser sent for a page of another site, and that write is stopped where the request
arrives, before any route is asked.
[A write from another site](/formationjs/guides/signing-in/#a-write-from-another-site) has
the rule.

Reading leaves no entry, unless you ask for it ([Reads, too](#reads-too)). `/health`,
`/whoami` and `/openapi.json` never leave one.

The code that keeps the log wraps the generated
[handlers](/formationjs/reference/glossary/#handlers), the code that decides what each route
answers, and writes down the answer they gave. So the log is the same under every framework,
and in the Rust templates too. A tool an agent calls
([from 0.8.0](/formationjs/guides/resources/#tools-for-an-agent-beside-the-routes)) goes
through the same handlers, so a record it creates leaves the same entry.

## One entry

Unless you say where entries go, an entry is one line of JSON on the server's own output,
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
| `at`        | when the entry was written, in UTC                                                                                                        |
| `operation` | what was tried: `create`, `update`, `revise` or `remove`, and `read` or `list` when reads are kept. The table below says which is which   |
| `key`       | which record. None of its fields are in the entry                                                                                         |
| `caller`    | who asked, where the resource asks who is calling. `{ "kind": "anonymous" }` is somebody the service could not identify                   |
| `status`    | what the request was answered with. For a write, `200`, `201` and `204` are the ones that changed something                               |
| `created`   | for a file of records that was taken in, how many records it stored                                                                       |
| `request`   | an id the service made for this request, a random UUID. The answer carries it too, as `X-Request-Id`                                      |
| `peer`      | the address at the other end of the connection. Behind a proxy, that is the proxy's address                                               |
| `claimed`   | what the request's own headers said: `forwardedFor`, `requestId`, `traceId`, from `X-Forwarded-For`, `X-Request-Id` and `X-Amzn-Trace-Id` |
| `returned`  | for a list that was answered, how many records it handed over                                                                             |

**The log has its own words for the operations.** Deleting is `"delete"` in an
[access](/formationjs/reference/glossary/#access) rule and `remove` in the log, so a search
of the log for "delete" finds nothing.

| The request            | The rule in `access` that covers it | `operation` in the log      |
| ---------------------- | ----------------------------------- | --------------------------- |
| `POST`                 | `create`                            | `create`                    |
| `PUT`, a replace       | `update`                            | `update`                    |
| `PATCH`, a part change | `update`                            | `revise`                    |
| `DELETE`               | `delete`                            | `remove`                    |
| `GET` of one record    | `read`                              | `read`, when reads are kept |
| `GET` of the list      | `list`                              | `list`, when reads are kept |

`request` and `peer` are the service's own knowledge. `claimed` is anybody's word, kept
under a name that says so: nothing in the project decides anything from it. Each header is
checked for its length and its characters before it is kept. So a caller cannot put a line
break in a header to end a line of the log and forge the next one.

## Searching the log

To ask who changed one record, pick out the audit lines and then the record's key. Every
entry is written on one line with no spaces between its parts, so the text to look for is
exact.

Under `docker compose`, where the service is called `api`:

```bash
docker compose logs api | grep '"log":"audit"' | grep '"key":"8c2f..."'
```

On Kubernetes, for a project called `my-app`:

```bash
kubectl logs --selector app.kubernetes.io/component=api --namespace my-app --tail=-1 | grep '"log":"audit"' | grep '"key":"8c2f..."'
```

`kubectl logs --tail=-1` asks for every line. Without it, `kubectl` shows only the last ten
lines of each pod when pods are chosen by a label. This reads the pods that are running now.
Entries from pods that have since been replaced are wherever the cluster's logs are
collected.

On AWS, with the Terraform the project comes with, the containers' output is in CloudWatch,
in the log group `/aws/containerinsights/<project>/application`. There each field of an
entry is under `log_processed`, and a CloudWatch Logs Insights query on the group picks out
one record's entries:

```text
fields @timestamp, log_processed.operation, log_processed.status,
  log_processed.caller.subject, log_processed.request
| filter log_processed.log = "audit"
| filter log_processed.resource = "tasks" and log_processed.key = "8c2f..."
| sort @timestamp desc
```

The name `log_processed` is the one the AWS add-on's own configuration gives. It has not
been seen in a real log group, so look at one entry there before you rely on the query.

Three things help when reading what a search finds:

- **`caller.subject` is the caller's name as the service knows it**: the name an identity
  provider gives them, or the subject of their certificate. With tokens, look the name up at
  the provider to learn which person it is.
- **`status` says whether the attempt changed anything.** For a write, `200`, `201` and
  `204` did. A `500` is an attempt that failed part way, and whether it changed anything
  before it failed is yours to find out. Every other status changed nothing. A `read` or a
  `list` changed nothing, whatever its status.
- **`request` joins an entry to somebody's report.** The same id was in the answer, as
  `X-Request-Id`.

## What an entry is not

- **What was written.** It names the record by its key and holds none of its fields. A log
  is kept longer than the records it is about, and read by more people.
- **Proof of where a request came from.** `peer` behind a proxy is the proxy, and `claimed`
  is what headers said.
- **A guarantee.** The entry is written after the change, not in its transaction, so a
  process that dies between the two has changed a record and said nothing. A request whose
  entry could not be kept is answered `500`, and the change stays made. An entry that must
  never be lost has to be written in the same transaction as the change, in the resource's
  Postgres [repository](/formationjs/reference/glossary/#repository) (the code that reads
  and writes the records).
- **Safe from somebody who may write where it is kept.** Nothing in the project stops a line
  being changed or deleted after it is printed. That is decided where the server's output is
  collected.

## Where it goes

- **TypeScript.** Entries go to the server's output unless you hand `createApp` a fourth
  argument in `src/server.ts`: an `Audit` from `./app`, which is a function that takes an
  entry. Write the function:

  ```ts
  import type { Audit } from "./app";

  // Print the line as before, and keep a copy somewhere else too.
  const audit: Audit = async (entry) => {
    const line = { log: "audit", at: new Date().toISOString(), ...entry };

    console.log(JSON.stringify(line));
    await keep(line); // yours: a table, a queue, a log service
  };
  ```

  Then hand it over. In `src/server.ts` the call of `createApp` has `undefined` in that
  place. Write `audit` there:

  ```ts
  createApp(postgresRepositories(database.client), INFO, identify, audit, {
    leaving: leaving.signal,
  }),
  ```

  In a project created before 0.8.0 the call ends at `identify`, and `audit` goes after it.

  The entry that is handed over has no `log` and no `at`: the function that prints adds
  those, which is why the example adds them too. The function is waited for before the
  request is answered. If it throws, the caller is answered `500`, and the change stays
  made.

- **Rust.** Something that implements the `Audit` trait, which is one function, `record`,
  that takes an entry. `ToOutput` writes each entry as a line of JSON on the process's
  output, and `Unrecorded` keeps none (for a test). In a project, hand your own to
  `app::memory_app_with` and `app::postgres_app_with` in `src/main.rs`, in place of
  `app::ToOutput`.
- **On AWS**, the containers' output is kept in CloudWatch, in
  `/aws/containerinsights/<project>/application`, for a year unless you change
  `log_retention_days`. It is kept from being lost, and not from being changed by somebody
  with the account's own permissions. [Deploying](/formationjs/guides/deploying/) has more.
- **Anywhere else**, the entries are in the server's output and nowhere else. How long they
  last is up to whatever collects that output.

The generated code already logs every attempt, and reads each entry off the answer that was
given. A second log written beside it would be a second account of the same request, free to
disagree with the first, so do not write one. And do not add a record's fields to an entry,
for the reason under [What an entry is not](#what-an-entry-is-not).

## Reads, too

```json
{ "server": { "audit": "reads-and-writes" } }
```

Set that in
[`formation.config.json`](/formationjs/reference/glossary/#formation-config-json) and run
`npm run sync`, which writes the generated code again from the config
([sync](/formationjs/reference/glossary/#sync)). Every request to read a record or list
records is then logged as well, refused or not. A list's entry names no record and says
nothing of what the list was asked for, only how many records it returned.
`formation resource` takes the same choice as `--audit reads-and-writes`.

In a TypeScript project the sync writes each resource's `handlers.ts` and `routes.ts` again,
and `src/app.ts`. If you have edited one of them, it stops and writes nothing.
[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
says what to do then.

Weigh two things before turning it on:

- **The log gets much larger.** Most of what a service is asked is to read.
- **Entries name people.** Each says who asked. With reads logged, the log says who looked
  at which record and when, of everybody who uses the service. Who may read the log then
  matters as much as who may read the records.

## Addresses are personal data

Every entry holds one or more addresses, in a project that asks nobody who they are as in
one that does. How long the log is kept and who may read it is decided where the server's
output is collected, and is worth deciding with that in mind.

## What the tests check

`npm test` in a created project holds the log to this page. It:

- creates, replaces and deletes each resource's example, and compares the entries;
- checks that a caller the service cannot identify is logged as refused;
- checks that a change whose entry could not be kept is answered `500`;
- reads `audit` from the config, to know whether reads must leave entries.
