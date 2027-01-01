---
"@formationjs/api-axum": minor
---

`emitAxumGraph` answers for a service that has callers. Authentication, authorization
and the audit log now hold over `POST /graphql` on Rust as they do over the routes:

- The caller is identified once for a request, by the `Identify` the routes are handed,
  and only where the query reaches a resource that asks. `graph_routes` takes it as its
  second argument.
- Each field is held to the `read` or `list` rule of its own resource, by that
  resource's own handler, with the status and the body the TypeScript service gives. A
  refused field is `null` with the refusal under `errors`, and the fields beside it are
  answered. A caller who may not read a record is told the same whether or not there
  is one.
- With `"audit": "reads-and-writes"`, what a query reads is put on record as the routes
  put it there, all under the request's one id, and a request that is refused whole is on
  record as what it asked for. A request that cannot be put on record is not answered.
  Where anything goes on record, `create_graph` takes the `Audit` as its second argument, and `emitAxumGraph` takes
  `audit`, the module that declares an entry.

A graph over resources with neither is written with neither. Rules about one record are
still refused, since the Rust routes have none. A project cannot ask for GraphQL on Rust
yet: `"graphql"` beside `--api axum` is still refused.
