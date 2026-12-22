---
title: From an AI agent
description: Use formation from a coding agent through its MCP server, its skill file, and the --json and --dry-run flags every generating command takes.
sidebar:
  order: 8
---

formation is built to be driven by a coding agent as much as by a person. The agent writes
or finds the schema, runs one command, and the code it gets compiles as written, so it
spends nothing writing what follows mechanically from the schema. After this page you can
connect an agent to formation and read what a run returns.

## The MCP server

`@formationjs/mcp` is an MCP server. Add it to the agent's MCP configuration:

```json
{
  "mcpServers": {
    "formation": { "command": "npx", "args": ["-y", "@formationjs/mcp"] }
  }
}
```

| Tool                | What it does                                          | Same as                    |
| ------------------- | ----------------------------------------------------- | -------------------------- |
| `describe`          | everything the CLI can generate, as JSON              | `formation describe`       |
| `generate_form`     | a form from a schema                                  | `formation generate`       |
| `generate_resource` | a resource's server side                              | `formation resource`       |
| `create_project`    | a project from a template                             | `formation create`         |
| `add_resource`      | a resource added to a project, then synced            | `formation add`            |
| `sync_project`      | a project brought in step with its schemas and config | `formation sync`           |
| `check_template`    | a template checked before anybody creates from it     | `formation check-template` |

- **It writes files and reports each one's path and size, not its text.** Handing the
  generated code back to the model would spend the tokens the generator saved. Pass
  `contents: true` when the agent does need to read a file.
- **Nothing leaves the directory the server was started in.** A schema, an output
  directory, a project's directory, every path a project's config names, and every file a
  run would write beneath them are refused when they lead outside it, as written or
  through a link. A run with one that does writes nothing and says which (`run/outside`).
- **The server cannot change directory.** When it runs above a project, pass the project's
  `directory` to `add_resource` and `sync_project`. The result of `create_project` names the
  value to pass.
- **Runs take turns**: calls made at once are queued.

A failure is always a result with a `problem` (below), never a bare error.

## The skill file

[skills/formation](https://github.com/Scrumrot/formationjs/tree/main/skills/formation)
teaches an agent when to reach for formation instead of writing the code by hand, how to
shape a schema to get the output it wants, and what to do with each thing a run reports.

It is a folder. `SKILL.md` is what the agent reads first: about an eighth of the skill, and
the part every run needs. It names the file in `reference/` to read for each task (a
project, the config file, migrations, one form, a server side, shaping a schema,
diagnostics), so an agent reads what the task needs and not the rest. Give the whole folder
to an agent that supports skills, or put it where the agent reads its instructions.

## `formation describe`

```bash
npx formation describe
```

prints the whole CLI as JSON: every command and flag, every value a flag takes with
`available` or `planned` beside it, the files `generate` and `resource` write, and what each
field of a run's result means. It is read off the program itself, so it cannot fall behind.
An agent should ask it what exists rather than guess at stacks or flags. A `planned` value
is refused by name.

## `--json`

`generate`, `resource`, `create`, `sync`, `add` and `check-template` take `--json`, and then
print one JSON document on standard output and nothing else there, on success and on
failure:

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

- `files` is every file as `{ path, content, status }`, where `status` is `written`,
  `unchanged`, `planned` under `--dry-run`, or `removed`.
- `diagnostics` is everything the run has to say, as
  `{ severity, code, message, path?, source? }`. Read every one.
- `reproduce` is the command line that repeats the run, and `next` is what to type next
  (after `create`, how to enter and run the project; after a shadcn/ui form, the command
  that adds its components).

Every failed run exits 1. What kind of failure it was is `problem`, never the exit code:

| `problem` | What to do                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| `usage`   | fix the command, the project's config or its Prettier setup                                                       |
| `input`   | fix the schema, or the option the diagnostic names                                                                |
| `blocked` | files edited since formation wrote them are in the way, listed in `blocked`; decide about them, or pass `--force` |
| `io`      | the file system refused a read or a write; fix what the message names                                             |
| `bug`     | formation's own fault: report it                                                                                  |

A command line the parser refuses, `--help` included, is that document too. Whatever a
schema module prints while it loads goes to standard error, so standard output is safe to
parse.

## `--dry-run`

`--dry-run` runs the whole pipeline and writes nothing. With `--json`, each file it would
write is in `files` with status `planned` and its full content, so an agent can see what a
schema change would do before it does it. A dry run takes no lock on the directory.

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
