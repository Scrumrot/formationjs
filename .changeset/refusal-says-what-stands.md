---
"@formationjs/core": minor
"@formationjs/cli": minor
"@formationjs/mcp": patch
---

A run refused for a file somebody changed now shows what stands in the way, and says
where such a change belongs.

Under each file it names are the lines that differ: a line that begins `-` is
formation's, one that begins `+` is the project's, and `--force` discards the project's.
Then one sentence. A file that only draws a screen (a form and its controls, a table, a
record, a page) is changed by `layout` in the config, by `theme` there for a colour with
Material UI (with shadcn that is the app's own stylesheet), or by a component of the
project's own beside it. Every other generated file follows from the schema and the
config, and is changed there. A file formation has no record of writing is said to be
that. Where formation's own text for the file has changed as well, the run says that some
of the lines may be formation's. A terminal shows the first forty lines of each file.
`formation generate` on a terminal still names the files and no more.

The `--json` document and an MCP tool's result have the same, whole, in a new field:
`standing`, as `{ path, diff, belongs, moved }` for each file in `blocked`, where
`belongs` is `drawn`, `derived` or `unrecorded`. `blocked` is the list of paths it was.
`formation describe` says what each means.

Which files only draw a screen is said where each is made: `GeneratedFile` in
`@formationjs/core` gains an optional `draws`, set on six kinds of file and absent on
every other. An adapter written outside this repository is not affected, and a file it
says nothing of is not one of them. No generated file's text changes, and what `--force`
does, what counts as an edit and what the manifest records are as they were.
