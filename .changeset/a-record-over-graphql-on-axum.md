---
"@formationjs/api-axum": minor
---

`emitAxumGraph` writes GraphQL for a Rust service: a `graphql` module with `POST /graphql`, over resources `emitAxumResource` has written. It answers one record by its key, and through it the records its fields point at. Each is asked of the resource's own `read` handler. The schema is the text `@formationjs/server-kit` makes, and a request is held to the limits the TypeScript service has and refused in the same words.

It is a first part, and **a project cannot ask for it yet**: `"graphql"` beside `--api axum` is still refused. Lists, followed lists, callers, access rules, audit entries and mutations are not built, and the emitter refuses each by name. The crate it is written into needs `apollo-compiler` 1.34 and `apollo-parser` 0.8.8.
