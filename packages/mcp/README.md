# @formationjs/mcp

An MCP server that exposes formation's generators as tools for coding agents.

```json
{
  "mcpServers": {
    "formation": { "command": "npx", "args": ["-y", "@formationjs/mcp"] }
  }
}
```

Tools: `describe`, `create_project`, `check_template`, `add_resource`, `sync_project`,
`generate_form`, `generate_resource`. `check_template` reads a template and writes nothing:
its result lists every combination of the template's options with its errors and
warnings. Every other tool but `describe` writes the files and reports each one's path and size, not its
text, because returning generated code to the model would spend the tokens the generator
saved. A result has the fields of the document `formation --json` prints: a file's status
is `written`, `unchanged`, `planned` or `removed`, and a failure is a result with a
`problem`, never a bare error. That includes a failure of the file system (`io`).

- **One directory.** Nothing leaves the directory the server was started in. A path that
  leads outside it is refused before anything is read, run or written: a schema, an output
  directory or a project's directory passed as an argument, and every path a project's
  `formation.config.json` names (`out`, `app`, `migrations`, each resource's `schema`). A
  path that leaves through a junction or a symbolic link is outside, however it is spelt.
  That is asked of every file a run would write and not only of the folders it was given,
  so a link beneath one of them is found too: such a run writes nothing and says which
  file it was (`run/outside`).
- **What is found above it.** A formatter looks for its settings beside a file and in every
  folder above, so also above the server's directory: Prettier for its configuration, and
  for Rust `rustfmt` for a `rustfmt.toml` and `rustup` for a `rust-toolchain.toml`. Two of
  these are run, by a dry run too: a Prettier configuration that is a module, and the
  `rustfmt` that a toolchain file names. A Prettier configuration that is added or changed
  while the server runs is used by the next run (from 0.8.1), except a module that was
  already loaded: for that, start the server again.
- **A project below that directory.** `add_resource` and `sync_project` take an optional
  `directory`: the project's, relative to the server's. Left out, it is the server's own.
  The result of `create_project` has a `directory` field with the value to pass, and the
  `schema` of `add_resource` is relative to that directory.
- **Only the arguments a tool has.** Any other is refused with problem `usage` and code
  `stack/unknown-option` before anything is run or written (from 0.8.0). The message names it,
  lists the ones there are and says which was likely meant: the run that writes nothing is
  `write: false`, and a call with `dryRun: true` used to be a run that wrote. An argument of
  the wrong kind, and a required one left out, are refused the same way (from 0.8.1). One
  name is not refused: `__proto__` is dropped before a tool is asked, and changes nothing.
- **One run at a time.** The tool calls of one turn are queued and run in turn, since runs
  in one directory read and write the same config, snapshot and manifest.
- **A project's name.** The `name` of `create_project` has to follow npm's rules for the
  name of a new package: lower case, URL-safe characters, an optional `@scope/`, at most
  214 characters, not the name of a Node core module, not `node_modules` or `favicon.ico`,
  no leading period or underscore. Any other is refused with problem `usage` and code
  `project/name-invalid`, and nothing is written. Left out, the name is taken from the
  directory's, and is `app` when that cannot be made into one.

See the [repository's README](https://github.com/Scrumrot/formationjs#for-coding-agents).

MIT licensed.
