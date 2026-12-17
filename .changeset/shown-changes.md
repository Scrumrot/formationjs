---
"@formationjs/cli": minor
"@formationjs/mcp": minor
---

A run can show what it would change. `--diff`, on `generate`, `resource`, `add`, `sync`, `adopt`
and `upgrade`, is a dry run that prints under its list of files what each one would lose and
gain, as `diff -u` writes it. SQL comes first, and a new file of it (a migration) is shown whole;
any other new file is only named. With `--json` each file that would change has the same lines
as `diff`. With `--force` it shows what forcing would discard of an edited file before anything
is discarded. The MCP server's generating tools take the same as `changes: true`, which costs far
fewer tokens than `contents: true`.

Nothing changes for a run that does not ask: `files` is as it was.
