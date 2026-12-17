---
"@formationjs/cli": patch
"@formationjs/mcp": patch
"@formationjs/core": patch
---

A run started by the MCP server no longer writes through a link that leads out of the directory
the server runs in. The folders a run was given were asked about (a tool's `out`, a config's
`out`, `app` and `migrations`), and the files written beneath them were not: with `src` a folder
of the project and `src/tasks` in it a symbolic link or a junction, as a checkout can come with,
`sync_project` wrote the resource's files wherever the link led. Now every file such a run would
write is asked where it leads before any is read or written, formation's own record included, and
a run with one that leads out writes nothing and says which (`run/outside`, `usage`), under
`write: false` too. `generate_form`, `generate_resource`, `create_project`, `add_resource` and
`sync_project` alike. A run made at a terminal is not confined and writes where a project's own
links lead, as before.
