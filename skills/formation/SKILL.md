---
name: formation
description: Generate code from a schema with formation instead of writing it by hand. Use when a task needs a React form, CRUD HTTP routes, a data-access layer, a database table or a whole new service for data that a Zod schema, JSON Schema or OpenAPI document describes (or could describe), or when the project has a `formation.config.json`.
---

# formation

formation is a compiler from a schema to the code that follows from it: a typed form, an entity's HTTP routes, its repository and its table. It is deterministic, so the same schema and flags give the same files every time, and the output compiles as written.

**The rule this skill exists for: when a schema describes the data, do not write that code by hand.** Write or find the schema (a few hundred tokens), run the generator (one command), and spend your effort on what only you can do. Measured on this project's own fixtures, a schema turns into 10 to 56 times its size in generated code, and one 2 KB schema yields 77 to 83 KB across a form and a server.

## Before the first run

Ask the tool what exists. Do not guess at stacks or flags.

```bash
formation describe
```

It prints JSON: every command, every flag, the values each flag takes with a status of `available` or `planned`, the files `generate` and `resource` write, and what each field of a run's result means. A `planned` value is refused by name. If an MCP server named `formation` is connected, its `describe` tool returns the same thing.

If `formation --help` fails, the CLI is not installed (`@formationjs/cli`). Say so and ask before falling back to hand-written code. Silently writing by hand what the generator would have written is the failure this skill is meant to prevent.

Inside a project made by `formation create`, the CLI is a dev dependency and not a command on PATH: after `npm install` there, run it as `npx formation ...`.

## Pick the command, then read its file

This file holds what every run needs. What one command needs (its flags, what it writes, what it refuses) is in a file under `reference/`, beside this one. Find the task below and read the file named for it before the first run of that command.

| The task                                                                           | What to do                                                                               | Read first                                           |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| No project yet: a service, or a service with a React app in front of it            | `formation create <directory>`                                                           | [reference/projects.md](reference/projects.md)       |
| A new entity in a project (a directory with `formation.config.json`)               | `npx formation add <schema>`, and not `formation resource`                               | [reference/projects.md](reference/projects.md)       |
| A schema or the config changed in a project                                        | `npx formation sync`                                                                     | [reference/projects.md](reference/projects.md)       |
| `sync` wrote a migration, or one is to be written by hand                          | Read the file before `npm run migrate`                                                   | [reference/migrations.md](reference/migrations.md)   |
| A change to `formation.config.json`: who may call, the OpenAPI path, a key         | Edit it, then `npx formation sync`                                                       | [reference/config.md](reference/config.md)           |
| A form, a table or a page for a resource in a project                              | The `web` section of `formation.config.json`, then `npx formation sync`                  | [reference/config.md](reference/config.md)           |
| A record that goes through states (draft, submitted, approved), and buttons for it | `"x-formation-moves"` on the field (from 0.8.0), then `npx formation sync`               | [reference/schema.md](reference/schema.md)           |
| No two records may have the same value (a slug, a name within a team)              | `"x-formation-unique"` on the field (from 0.9.0), then `npx formation sync`              | [reference/schema.md](reference/schema.md)           |
| An app that exists and has no `formation.config.json`                              | `npx @formationjs/cli@latest adopt --dry-run --json --auth <choice>`: ask the user which | [reference/projects.md](reference/projects.md)       |
| A database that exists, and no schemas for it                                      | `npx @formationjs/cli@latest schemas <dump.sql> --dry-run --json`                        | [reference/projects.md](reference/projects.md)       |
| A project made by an older formation                                               | `npx @formationjs/cli@latest upgrade --dry-run`                                          | [reference/projects.md](reference/projects.md)       |
| One form, where there is no project                                                | `formation generate <schema> --state <id> --ui <id>`                                     | [reference/forms.md](reference/forms.md)             |
| One entity's routes, repository, table or client, where there is no project        | `formation resource <schema> --api <id> --db postgres`                                   | [reference/server.md](reference/server.md)           |
| Code that calls generated routes: what they answer, filters, CSV, versions         | Call them through the generated client                                                   | [reference/server.md](reference/server.md)           |
| Output that is not what is wanted: a field, a label, a default, a filter, a select | Change the schema and run again                                                          | [reference/schema.md](reference/schema.md)           |
| A diagnostic in a result, or a `TODO(formation)` comment in what was written       | Act on each one                                                                          | [reference/diagnostics.md](reference/diagnostics.md) |

## Read the result

Add `--json` to `generate`, `resource`, `create`, `sync`, `add`, `adopt`, `schemas`, `upgrade`, `check-template` or `suggest` to get one JSON document on stdout and nothing else there, on success or failure:

```json
{ "ok": true, "command": "resource", "name": "Order", "files": [], "diagnostics": [] }
```

A command line the parser refuses (a missing flag, a misspelt one, `--help`, `--version`) is that document too, with `problem: "usage"`. Whatever a schema module prints while it is loaded goes to stderr, so parse stdout and nothing else.

Every failed run exits 1 and every successful one 0. The exit code does not say what kind of failure it was: read `problem`.

- `command` is the command that ran, or `formation` when the command line was refused before any command began.
- `files` lists each file as `{ path, content, status }`. `status` is `written`, `unchanged`, `planned` under `--dry-run`, or `removed`: a file an earlier `sync` or `add` generated that the config no longer produces and nobody had edited, deleted (under `--dry-run`: it would be), with empty `content`.
- `diagnostics` lists `{ severity, code, message, path?, source? }`. It is never noise. Read every entry.
- `reproduce` (on `generate` and `resource`) is the command line that reproduces the run. For `resource` it repeats a `--schema` that was passed and leaves out one that was read off the file.
- `next` is what a person types next. On `create`, how to enter and run the project; a dry run of it has none (from 0.8.0). On `generate` with `--ui shadcn`, the `npx shadcn@latest add …` line for the components the form imports: shadcn/ui is copied into the app, so run it for any the project does not have yet, or the form will not compile.
- When `ok` is false, `problem` says what kind of failure it was:
  - `usage`: the command cannot run as given. Fix what the diagnostic names: a flag or its value, the `--name`, the directory, the project's `formation.config.json` or its Prettier setup. For `run/in-progress`, wait for the other run and run again.
  - `input`: the schema could not be turned into what was asked for. Fix the schema, or the option the diagnostic names (`--key`, `--name`, `--plural`).
  - `blocked`: files edited since formation wrote them stand in the way, listed in `blocked`. `standing` (from 0.7.0) says what stands in each, as `{ path, diff, belongs, moved }`. `diff` is a unified diff without its two file lines: a line that begins `-` is formation's and one that begins `+` is the project's. `belongs` is where a change like that goes: `drawn`, `derived` or `unrecorded` (see Ownership). `moved` is true where formation's own text for the file has changed as well, so some of the lines may be formation's. Decide about the edits with the user; `--force` overwrites them.
  - `io`: the file system refused a read or a write (`run/io`), or the service `suggest` asks was over its limit or did not answer (`suggest/unanswered`). Fix what the message names and run again. The same code with `usage` means the key or the `--model` was refused.
  - `bug`: formation emitted code that does not parse, or stopped on an error it did not expect. Report it; do not work around it by writing the output by hand.

## Ownership

Generated files belong to the project, and an edit to one stops the next run that would change it. formation records a hash of what it wrote in `.formation/manifest.json`.

- Re-running regenerates files nobody touched.
- Put code of your own in a file beside a generated one. The header of each says so; only a migration is written once and is the project's to edit.
- If any generated file was edited and would change, the whole run is refused and nothing is written. That is `problem: "blocked"`. A file formation has no record of writing, at a path it is about to write, blocks a run the same way.
- A refused run says where each change belongs (from 0.7.0), in `standing`. `belongs: "drawn"` is a file that only draws a screen (a form and its controls, a table, a record, a page): say the change as `layout` on the resource in `formation.config.json`, a colour as `theme` under `web` (with shadcn from 0.8.0, where any other colour is the app's own stylesheet's), or put a component of the project's own beside the file. `"derived"` is every other generated file: it follows from the schema and from `access`, `records`, `moves` (from 0.8.0) and `operations` on a resource, and the theme module from `theme` under `web` (from the flags, for `generate` and `resource`), so change those, or put the code in a file beside it. `"unrecorded"` is a file formation has no record of writing. Which one a file is comes from the generator at each run. Nothing in a project sets it.
- `--force` overwrites edited files. Do not pass it without telling the user which edits it discards: the lines of `standing` that begin `+`.
- `--dry-run` runs everything and writes nothing. Use it to see what a change to a schema would do.
- `--diff` (from 0.5.0) is a dry run that also shows the lines: under `--json`, each file that would change has `diff`, a unified diff without its two file lines. A new SQL file (a migration) is there whole; any other new file has no `diff`. Read the migration's lines before running `sync` for real, and use `--diff --force` to see what `--force` would discard before passing it. On `generate`, `resource`, `add`, `sync`, `adopt`, `schemas` and `upgrade`.
- A JSON file counts as edited only when the value it holds changed. A formatter that re-flows one has not edited it.
- Generated files are formatted with the project's own Prettier configuration, `.editorconfig` included. A configuration that cannot be loaded stops the run (`run/formatter-config`).
- `sync` and `add` also remove what the config no longer produces, wherever in the project the last run wrote it: the files of a resource that was taken out or renamed, the `openapi.ts` of a project whose `openapi` was removed, everything under an `out` that has since moved (and the old directory, once empty), the old module of an `app` that moved, the module of pages when `app` is taken out of `web`, and the web side of a `web` section that was taken out. A file nobody edited is deleted and listed with status `removed`. An edited one is never deleted, forced or not: it is left in place with a `run/left-in-place` warning. Taking `app` out of `server` does not delete the module: it is left, no longer regenerated, and the run says so (`run/left-in-place`, severity `info`). Migrations and their snapshot are never removed, and neither is anything behind a symbolic link or a junction beneath a directory the config names; an `out` that is itself a link is taken as given, and a run removes through it as it writes through it. Outside the project a file is removed only under an `out` the config still names (a resource taken out loses its files there too); an `out` outside the project that moves leaves its old files where they are, with a warning that says how many.
- One run at a time works in a directory. A run holds `.formation/lock`; a second waits up to ten seconds for it and then fails with `run/in-progress`. A dry run takes no lock.

Commit `.formation/manifest.json` and `migrations/snapshot.json` with the generated files.

## MCP tools

Prefer the MCP tools when they are connected: `create_project`, `add_resource` and `sync_project` for a project, `check_template` for a template, `generate_form` and `generate_resource` for a single folder. They write the files and return each one's path and size without its text, which is the point: you do not need to read code you did not have to write. Pass `contents: true` only when you need to read a file. A result has the fields of the `--json` document, with each file as `{ path, status, bytes, lines }`, and a failure is always such a result with a `problem`, never a bare error.

- Nothing may leave the directory the server was started in. A schema, an output directory, a project's directory, and every path a project's `formation.config.json` names (`out`, `app`, `migrations`, each `schema`) are refused when they lead outside it, as written or through a link. A formatter's settings are found in the folders above it too: Prettier's configuration, and for Rust `rustfmt.toml` and `rust-toolchain.toml`. A Prettier configuration that is a module is run, by a dry run too, and so is the `rustfmt` a toolchain file names.
- The server cannot change directory. When it runs above the project, pass the project's `directory` to `add_resource` and `sync_project`: the result of `create_project` has a `directory` field with the value to pass. The `schema` of `add_resource` is then relative to that directory, and so are the file paths in the result.
- An argument a tool does not have is refused by name, before anything is run or written, with the one likely meant (from 0.8.0; an older server drops it and runs without it). So is one of the wrong kind or a required one left out: from 0.8.1 as a result with problem `usage`, and from an older server as a text that begins `MCP error -32602`. There is no `dryRun`: the dry run is `write: false`.
- Runs take turns: tool calls made in one turn are queued, not run at once.
- `changes: true` (from 0.5.0) on a generating tool is `--diff`: a dry run whose result gives each file that would change its `diff`. It costs far less than `contents: true`, and is the way to read what a changed schema would do to a project before `sync_project` does it.
