---
"@formationjs/api-spring": minor
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
---

A project in Java can be a federated subgraph (Apollo Federation 2): `"graphql": "subgraph"`
under `"server"` is taken beside `"api": "spring"`, and `formation create --template
spring-service --graphql subgraph` makes a project with it. It needs the library `"graph"`
needs, and no other.

- It answers what the subgraph on Hono, Express and Fastify answers, to the character: the
  schema at `_service`, to anybody, and records by their keys at `_entities`. Each of those is
  a read by the resource's own handler, as the caller the gateway passes on, under the access
  and record rules of its route and with its entry on record.
- The records a gateway names are counted before anything is read and before anybody is
  asked who they are. More than 201 are refused, as 422.
- `GraphqlTest`, the project's own test, asks for the schema as nobody, and for each record by
  its key as each caller, and compares the answer and the entry with the route's.
- A name a field may not have is refused in every operation of a document, and not only in
  the one that is run. TypeScript looks at the one that is run.

A Java project that says `"graph"` is written what it was, but for its README.

`@formationjs/api-spring`: `emitSpringGraph` takes `subgraph: true`.

A record written as the default of a variable is read once, however often a document names the
variable.
