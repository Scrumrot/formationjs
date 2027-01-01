---
"@formationjs/api-axum": minor
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
"@formationjs/core": patch
---

A project in Rust can ask for GraphQL: `"graphql": "graph"` under `"server"` is taken
beside `"api": "axum"`. `formation create --template rust-service --graphql graph` makes
one, as do `rust-fullstack` and `rust-fullstack-single`, where the address is
`/api/graphql`. In a project that is there already, set the key, run `formation sync` and
list the two crates it names.

- `POST /graphql` is mounted inside the app's router, so the request timeout and the filter
  that refuses a write from another site cover it. It is handed the repositories, the audit
  sink and the way of identifying a caller that the routes are handed.
- The modules are in `src/app/graphql/`, and `src/app.rs` declares them. `src/lib.rs` is not
  touched.
- `apollo-compiler` 1.34.0 and `apollo-parser` 0.8.8 are listed in `Cargo.toml` by a create
  that asks for GraphQL, and in no other project. Where they are missing, `sync` warns with
  `graphql/package-missing` at `Cargo.toml` and the `cargo add` to run.
- The project's `tests/app.rs` holds the mounting through the listener the service runs: a
  mutation from another site is a 403 with nothing stored and nothing on record.
- What a Rust service does not build (`"records"`, moves, a field for who is calling, a
  field only the app can fill) is refused as it was, and nothing is written. So is a
  resource or a description at `/graphql`.

Every Rust project's `src/app.rs` changes at its next `sync`, with GraphQL or without: it
declares `GRAPHQL_PATH`, which is `None` in a project that asks for none, and
`GRAPHQL_EXAMPLES`, which the project's tests are written against.

`@formationjs/api-axum`: `composeAxumApp` takes `graph`, which is `emitAxumGraph`'s new
`mount`, and `GRAPH_CRATES` names the two crates. `emitAxumGraph` with no resource at all
is refused as `graphql/nothing-to-ask`.
