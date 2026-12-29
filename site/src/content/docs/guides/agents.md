---
title: From an AI agent
description: Use formation from a coding agent through its MCP server, its skill file, and the --json and --dry-run flags every generating command takes.
sidebar:
  order: 8
---

formation is built to be driven by a coding agent as much as by a person. The agent writes
or finds the [schema](/formationjs/reference/glossary/#schema), which is the description
of one kind of record. It runs one command, and the code it gets compiles as written, so
it spends nothing writing what follows mechanically from the schema. After this page you
can connect an agent to formation and read what a run returns.

There are two things to give an agent, and either works without the other:

- **The MCP server** gives the agent formation's commands as tools it can call.
- **The skill file** tells the agent when to use formation and what to do with what a run
  reports. With no server connected, an agent that has the skill runs the command line.

Give it both where the agent supports both.

## The MCP server

MCP (Model Context Protocol) is the way a coding agent is given extra tools.
`@formationjs/mcp` is an MCP server: a program the agent starts, which offers it
formation's commands. Add this to the file your agent reads its MCP servers from. In
Claude Code that is `.mcp.json` at the project's root, and other agents name theirs in
their own documentation.

```json
{
  "mcpServers": {
    "formation": { "command": "npx", "args": ["-y", "@formationjs/mcp"] }
  }
}
```

To check that it is connected, ask the agent to call formation's `describe` tool. The
answer is JSON that begins with the name `formation` and the version of the CLI.

Then ask for something in plain words, such as "add a customer resource from
`schemas/customer.json`". The agent calls `add_resource`, and the result lists each file
that was written as `{ path, status, bytes, lines }`.

| Tool                | What it does                                          | Same as                    |
| ------------------- | ----------------------------------------------------- | -------------------------- |
| `describe`          | everything the CLI can generate, as JSON              | `formation describe`       |
| `generate_form`     | a form from a schema                                  | `formation generate`       |
| `generate_resource` | a resource's server side                              | `formation resource`       |
| `create_project`    | a project from a template                             | `formation create`         |
| `add_resource`      | a resource added to a project, then synced            | `formation add`            |
| `sync_project`      | a project brought in step with its schemas and config | `formation sync`           |
| `check_template`    | a template checked before anybody creates from it     | `formation check-template` |

A [resource](/formationjs/reference/glossary/#resource) is one kind of record, such as a
customer, and everything that serves it. To sync is to write the generated files again
from the schemas and the project's `formation.config.json`.

There is no tool for `formation adopt`, `formation schemas`, `formation upgrade` or
`formation suggest`. An agent runs those on the command line, with `--json`.

Every tool that writes files takes these arguments:

| Argument         | What it does                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| `write: false`   | a dry run, as `--dry-run` is: everything is generated and reported, and nothing is written          |
| `changes: true`  | a dry run that also gives each file that would change the lines it would lose and gain, as `--diff` |
| `contents: true` | puts each file's text in the result                                                                 |
| `force: true`    | overwrites files that were edited after formation wrote them, as `--force` does                     |

`add_resource` also takes `like` and `without`, which are `--like` and `--without`: the
new resource is given the access rules and the layout of one the project already has. The
result says what was copied, the access and record rules in full. They decide who sees the
new records, so have the agent show them to you.

`create_project` also takes `resources` (from 0.8.0), a list of schemas for the project to
begin with, and `ui`, `tests`, `data`, `graphql` and `mcp`. Each is the flag of that name on
[`formation create`](/formationjs/guides/projects/#the-templates).

An argument a tool does not have is refused before anything runs (from 0.8.0), as problem
`usage` with the code `stack/unknown-option`. The message lists the ones the tool has and
says which was likely meant. There is no `dryRun`: it is `write: false`. An argument of
the wrong kind, or a required one left out, is answered the same way from 0.8.1. From an
older server it is a bare text that begins `MCP error -32602`.

- **It writes files and reports each one's path and size, not its text.** Handing the
  generated code back to the model would spend the tokens the generator saved. Pass
  `contents: true` when the agent does need to read a file. `changes: true` costs far
  less, and is the way to see what a changed schema would do before `sync_project` does
  it.
- **Nothing leaves the directory the server was started in.** A path that leads outside
  that directory is refused, whether it is written that way or reached through a link.
  That covers a schema, an output directory, a project's directory and every path a
  project's config names. The run writes nothing and names the path. A file that a run
  would write outside through a linked folder is reported as `run/outside`. A formatter's
  settings are found above it too, as the formatter looks for them: Prettier's
  configuration, and for Rust `rustfmt.toml` and `rust-toolchain.toml`. Two of them are
  run, by a dry run too: a Prettier configuration that is a module, and the `rustfmt` that
  a `rust-toolchain.toml` names.
- **The server cannot change directory.** When it runs above a project, pass the project's
  `directory` to `add_resource` and `sync_project`. The result of `create_project` names the
  value to pass.
- **Runs take turns**: calls made at once are queued.

A run that fails is a result with a `problem` (below). One kind of call never becomes a
run: where an argument is missing or of the wrong type, the answer is a line of text that
says which, with no `problem`.

:::note[An endpoint of the app's own]
A project you create can answer an agent as well, about the records it holds
(`--mcp tools`, from 0.8.0). That is another server:
[Tools for an agent beside the routes](/formationjs/guides/resources/#tools-for-an-agent-beside-the-routes).
:::

## The skill file

[skills/formation](https://github.com/Scrumrot/formationjs/tree/main/skills/formation)
teaches an agent when to reach for formation instead of writing the code by hand, how to
shape a schema to get the output it wants, and what to do with each thing a run reports.

It is a folder. `SKILL.md` is what the agent reads first: about a tenth of the skill, and
the part every run needs. It names the file in `reference/` to read for each task (a
project, the config file, migrations, one form, a server side, shaping a schema,
diagnostics), so an agent reads what the task needs and not the rest.

The folder is in formation's repository and not in an npm package, so copy it from there.
Give an agent that supports skills the whole folder, in the place it looks for skills. For
Claude Code in one project that is `.claude/skills/formation/`. For an agent with no
skills, put `SKILL.md` where the agent reads its instructions, with `reference/` beside
it.

## `formation describe`

```bash
npx formation describe
```

prints the whole CLI as JSON: every command and flag, every value a flag takes with
`available` or `planned` beside it, the files `generate` and `resource` write, and what each
field of a run's result means. It is read off the program itself, so it cannot fall behind.
An agent should ask it what exists rather than guess at stacks or flags. A `planned` value
is one formation knows by name and has not built, and asking for it is refused.

## `--json`

Ten commands take `--json`: `generate`, `resource`, `create`, `add`, `sync`, `adopt`,
`schemas`, `upgrade`, `check-template` and `suggest`. Each then prints one JSON document on
standard output and nothing else there, on success and on failure. `describe` prints JSON
always, and takes the flag as well (from 0.8.0). `wizard` does not take it: it asks its
questions of a person.

A run that worked:

```bash
npx formation generate schemas/order.json --state zustand --ui mui --dry-run --json
```

```json
{
  "command": "generate",
  "stack": "Zustand + MUI 9",
  "reproduce": "formation generate schemas/order.json \\\n  --state zustand \\\n  --ui mui@9 \\\n  --schema json-schema \\\n  --framework react \\\n  --out ./src/components/forms",
  "name": "OrderForm",
  "ok": true,
  "files": [
    {
      "path": "src/components/forms/OrderForm/schema.ts",
      "content": "// Generated by @formationjs/cli. ...",
      "status": "planned"
    }
  ],
  "diagnostics": []
}
```

That is cut short for the page: the run lists five files, and `content` holds each file's
whole text. A run that was refused, because `--state formik` names a library that is not
built:

```json
{
  "command": "generate",
  "ok": false,
  "files": [],
  "diagnostics": [
    {
      "severity": "error",
      "code": "stack/incompatible",
      "message": "state library \"formik\" is on the roadmap but not implemented yet."
    }
  ],
  "problem": "usage"
}
```

- `ok` is `true` when the files were generated.
- `files` is every file as `{ path, content, status }`. An MCP tool leaves `content` out
  unless it is passed `contents: true`, and adds the file's size as `bytes` and `lines`.
- `status` is `written`, `unchanged`, `planned` or `removed`. `planned` is what a file
  that would be written says under `--dry-run`. It is not the `planned` that `describe`
  prints beside a library: see
  [planned](/formationjs/reference/glossary/#planned). `removed` is a file an earlier
  run generated that the config no longer asks for, and that nobody had edited.
- `diagnostics` is everything the run has to say, as
  `{ severity, code, message, path?, source? }`. Read every one.
- `reproduce` is the command line that repeats the run, on `generate` and `resource`.
- `next` is what to type next: after `create`, how to enter and run the project, and
  after a shadcn/ui form, the command that adds its components. A dry run of `create` has
  none (from 0.8.0), since there is no project to enter.

Every failed run exits 1. What kind of failure it was is `problem`, never the exit code:

| `problem` | What to do                                                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `usage`   | fix the command, the project's config or its Prettier setup. For `run/in-progress`, wait for the other run to finish and run again |
| `input`   | fix the schema, or the option the diagnostic names                                                                                 |
| `blocked` | files edited since formation wrote them are in the way: see [below](#when-a-run-is-blocked)                                        |
| `io`      | the file system refused a read or a write; fix what the message names                                                              |
| `bug`     | formation's own fault: report it                                                                                                   |

With `--json`, a command line the tool cannot read is answered with the same kind of
document, with `problem` set to `usage`. A mistyped flag is one. `--help` is another: help
is text for a person, so the document says nothing was run and carries the help text in
its message, under the code `run/answered-in-text` (from 0.8.0). An agent should ask
`formation describe` instead.

Whatever a schema module prints while it loads goes to standard error, so standard output
is safe to parse.

### When a run is blocked

formation writes a generated file again on every run. If somebody has edited one since
formation wrote it, the run stops and writes nothing, so that the edit is not lost. The
document then has `problem` set to `blocked`, and two more fields:

- `blocked` is the paths of the edited files.
- `standing`, from 0.7.0, says what is in the way in each one.

```json
"standing": [
  {
    "path": "src/resources/tasks/TaskListTable.tsx",
    "diff": "@@ -338,3 +338,4 @@\n     </TableContainer>\n   );\n };\n+// mine",
    "belongs": "drawn",
    "moved": false
  }
]
```

- `diff` is the lines that differ. A line that begins `-` is formation's. A line that
  begins `+` is the project's, and `--force` throws those lines away.
- `moved` is `true` where formation's own text for the file has changed as well, so some
  of the lines may be formation's and not an edit.
- `belongs` says where a change like that goes, since it cannot stay in the file:

| `belongs`    | What the file is                                  | Where the change goes                                                                |
| ------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `drawn`      | it only draws a screen: a form, a table, a page   | `layout` on the resource, `theme` under `web` for a colour, or a component beside it |
| `derived`    | every other generated file, such as `handlers.ts` | the schema or `formation.config.json`, or code of your own in a file beside it       |
| `unrecorded` | a file formation has no record of writing         | formation cannot say: the file was already at a path the run was about to write      |

An agent should show its user the `+` lines before it passes `--force`, and move the
change to where `belongs` says.
[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
has the whole of it.

## `--dry-run`

`--dry-run` runs the whole pipeline and writes nothing. With `--json`, each file it would
write is in `files` with status `planned` and its full content, so an agent can see what a
schema change would do before it does it.

`--diff` is a dry run that also gives each file that would change a `diff`: the lines it
would lose and gain. A new migration is there whole. `generate`, `resource`, `add`, `sync`,
`adopt`, `schemas` and `upgrade` take it.

An ordinary run locks the directory while it works, so that two runs cannot write at once.
A second run waits up to ten seconds for the first, then fails with `run/in-progress`. A
dry run takes no lock, so it can be made at any time.

## `formation suggest`

`formation suggest <schema>` reads a schema's names for what its keywords do not say (an
irregular plural, the field that identifies a record, a date the server should stamp, a
text that is a secret or several lines) and prints each as a flag to pass or a keyword to
write. It writes nothing, and no other command reads what it says.

:::caution[It uses the network]
`suggest` is the one command that sends anything anywhere. It sends the record's name and
description and each field's name, kind, title, description and options to TypeSafe
(`api.typesafe.ai`), with a key from `TYPESAFE_API_KEY`. `--dry-run` prints the request
word for word and sends nothing. `generate`, `resource`, `create`, `sync`, `add` and
`check-template` never make a request.
:::
