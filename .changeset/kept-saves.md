---
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/client-fetch": minor
"@formationjs/framework-react": minor
"@formationjs/resource": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

A save no longer undoes somebody else's. Every answer that is one record carries its version as
an `ETag`, and a `PUT`, `PATCH` or `DELETE` sent with it as `If-Match` writes only over that
version: 412 `{ "error": "changed" }` where the record was written to since. The version is a
tag made of the record as answered and is stored nowhere, so no table gains a column. The
generated client hands it over beside the record (`reply.version`) and takes it back as the last
argument of `update`, `revise` and `remove`, which can now reply `changed`. A generated list page
reads the record as its form opens and sends that version with the save. In TypeScript and in
Rust, which answer alike. A write that names no version goes over whatever is there, as before.

What changes for code written against the generated output: a repository's `remove` returns
`{ kind: "removed" | "missing" | ... }` where it returned a boolean, and takes an optional
function that is asked first (Rust gains `remove_if` beside `remove`); the handlers' `update`,
`revise` and `remove` take the `If-Match` they were sent before `arrived`; `update` and `remove`
on the client can reply `conflict` and `changed`, which an exhaustive `switch` has to handle;
and `BigInt`, `TextEncoder`, `ATTEMPTS` and `CHANGED` are no longer names a resource can have.
What serves a full-stack app hands `If-Match` on to the service by default.
