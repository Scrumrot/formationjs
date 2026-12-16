---
"@formationjs/cli": minor
"@formationjs/core": minor
"@formationjs/mcp": patch
---

`formation upgrade` carries what has changed in a project's template into the project, then
syncs. A file nobody edited is replaced, one changed on both sides is merged, and one that
cannot be merged is left as it is with the template's version beside it. A project created
before this says once which template it came from (`--template`).
