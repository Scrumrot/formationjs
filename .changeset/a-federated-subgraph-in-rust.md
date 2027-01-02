---
"@formationjs/api-axum": minor
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": patch
---

A project on Axum can be a federated subgraph (Apollo Federation 2), as one in TypeScript can:
`"graphql": "subgraph"` under `"server"`, or `formation create --graphql subgraph` with any of
the three templates in Rust. Its schema is the same text, and its limits, its rule about
aliases, its answers and its audit entries are the same. It needs no crate besides the two a
graph has, and a project that says `"graph"` is written what it was.

- A record a gateway asks for by its key (`_entities`) is a read by the resource's own
  handler, as whoever is calling. It is read once and put on record once, however often a
  request names it.
- Too many records, or too many fields of them, are refused before any is read.
- A key sent as a whole number past 2^53 is refused, since it cannot be read as itself. Send
  it as text.

Beside Spring it is refused by name.
