---
"@formationjs/cli": minor
"@formationjs/mcp": minor
"@formationjs/ingest-json-schema": minor
"@formationjs/core": patch
---

`formation add <document> --all` adds one resource for every schema in a JSON Schema or
OpenAPI document that can be one, and says what it passed over and why
(`project/schema-passed-over`). `--except <names>` leaves schemas out. Entries that are in
the config already are left as they are, so running it again adds what the document has
gained. The MCP server's `add_resource` takes the same as `all` and `except`.

`@formationjs/ingest-json-schema` exports `everySchema` and `readsAsObject`.
