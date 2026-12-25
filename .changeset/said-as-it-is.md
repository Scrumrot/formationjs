---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/mcp": patch
"@formationjs/project": patch
"@formationjs/server-kit": patch
"@formationjs/state-formstand": patch
"@formationjs/ui-kit": patch
---

What the tool says, where it said something untrue or unclear. Found by reading the docs site against the release.

- `formation describe --json` is taken, and prints the same document. It was refused as an unknown option, by the one command an agent is sent to for the flags.
- `--help` or `--version` beside `--json` is answered with the code `run/answered-in-text`. It had `stack/unknown-option`, the code of a misspelt flag.
- A JSON Schema that describes an object with a property named `openapi` or `swagger` is no longer taken for an OpenAPI document. Only the top of a document is asked. The command printed for running the same thing again said `--schema openapi`.
- `formation generate` refusing over an edited file names `--diff` before `--force`, and says that `--force` discards the lines and where code of your own goes. It offered `--force` alone.
- Help: a flag that takes a list no longer ends `(default: [])`, which under `--operations` read as no operations. `--without` lists `layout.detailsBlank`, and its list is written from the code's. `--tests` names its runners and says none is built. `--select`, `--like`, `--diff` and `adopt --out` are reworded.
- The MCP server's description of `sync_project` no longer says that no template creates a front end for a Rust service: two do.
- A created project's README says `generated` for a resource's folder, where it said `generated, then you`. And it no longer says the service stops taking a token that was revoked: the service checks a token itself, so one already issued is taken until it runs out.
- The comment on an audit entry's status says a 500 leaves it unknown whether anything changed. Two generated comments lose an em dash, and the note where a field has no control says its value is "held by the form", since three of the four state libraries write no store.
