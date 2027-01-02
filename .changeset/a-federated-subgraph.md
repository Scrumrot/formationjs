---
"@formationjs/server-kit": minor
"@formationjs/registry": minor
"@formationjs/core": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
---

A project on Hono, Express or Fastify can be a federated subgraph (Apollo Federation 2):
`"graphql": "subgraph"` under `"server"`, or `formation create --graphql subgraph`. It serves
what `"graph"` serves, at the same address, under the same limits and through the same
handlers, and what a gateway asks besides.

- The schema names the specification it is written to (`@link`, v2.3) and has `@key` on the
  type of every resource with a `read`.
- `_service { sdl }` answers that schema to anybody. `__schema` and `__type` stay refused.
- `_entities(representations)` answers records by their keys, in order. Each is a read by the
  resource's own handler, with its access rules, record rules and audit entry, and counts as
  one of the 201 reads a request may make.
- A representation that is not exactly a type and its key is a 422 for the whole request,
  before any record is read.
- A field of a record may have an alias, which a gateway passes on from its own caller. One
  field of one record has one name in a request, and the same field under two is a 422. The
  key and `__typename` may have two names, since a gateway asks for both beside what its
  caller called them.
  An alias has at most 64 characters (`GRAPH_LIMITS.name`).
- A representation written as the default of a variable is read once for a request, however
  often the document names the variable.
- A resource whose key is not a name GraphQL can say is no entity, which `sync` says
  (`graphql/entity-unkeyed`).

A project that says `"graph"` is written what it was.

`@formationjs/server-kit`: `graphSchemaOf` takes `{ subgraph: true }`, and
`graphFederationText` is the text the specification adds to such a schema.
