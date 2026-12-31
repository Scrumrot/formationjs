---
"@formationjs/server-kit": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/cli": minor
"@formationjs/core": patch
"@formationjs/registry": patch
"@formationjs/mcp": patch
---

A project's GraphQL writes as well as reads. **A project with `"graphql": "graph"` gains mutations at its next `sync`**, under the same access rules as its routes. Nothing is to be configured, and there is no key to have the reads alone: what a caller could not write on the routes is refused here too, and what they could write there they can now write here.

`Mutation` has a field for each write among a resource's `operations`: `createTask(input)`, `replaceTask(id, input, ifMatch)`, `reviseTask(id, input, ifMatch)` and `deleteTask(id, ifMatch)`. Each asks the generated handler its route asks, which validates the input as it validates a JSON body and decides who may write, which records are a caller's, which move a state may make and what goes on record. A refusal is `null` with the route's own body under `extensions`. A record that is not there, or is not the caller's to read, is `null`.

The type of a record that can be changed or deleted has a new field, `etag`: its version, the same text as the route's `ETag`. Sent back as `ifMatch`, it holds a write to the record as it was read.

One request may ask for ten writes. They are made one after another, each in a transaction of its own, so a request with several is not atomic. After a failure of the service nothing more is written, and the answer is a 500.

What GraphQL cannot say is left out of an input and reported, and so is a mutation that could never succeed without it (`graphql/input-left-out`, `graphql/mutation-left-out`, `graphql/version-unnamed`). No name that was in a schema changes its meaning, and no `sync` that ran is stopped by this.

`createGraphRoutes` now takes `audit` in every project that has a mutation, since a write goes on record in every project. The generated app passes it. If you mount those routes in an app of your own, pass it too, or the writes made through GraphQL are on record nowhere.

`graphRecords` in `@formationjs/server-kit` takes the project's schema with what it keeps on record, where it took the second alone.
