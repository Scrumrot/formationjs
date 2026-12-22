---
"@formationjs/ingest-json-schema": patch
---

Faults in reading a JSON Schema.

- A union told apart by a property whose rules formation does not keep (`toString`,
  `constructor`, `__proto__`) got a validator that threw at the first value it was given.
  Such a union is now checked against each branch in turn, as one that names nothing.
- `enum: []` beside another alternative (`anyOf: [{ type: "string" }, { enum: [] }]`) made the
  field nullable. An empty list allows nothing, null included.
- `$ref: "#/$defs/"` found `$defs` itself, and not the schema named `""` under it.
- `$ref: "#foo"`, a plain-name fragment, found the document's own `foo`. It is now said to
  be an anchor, which formation does not follow.
