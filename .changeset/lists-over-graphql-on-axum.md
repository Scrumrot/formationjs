---
"@formationjs/api-axum": minor
---

`emitAxumGraph` answers lists: `POST /graphql` on a Rust service takes a page of
a list with the filter, the order, the size and the cursor its route takes, and
asks the resource's own `list` handler for it. A resource is now taken with
`read`, `list` or both, and is still refused with a write. The limits are the
TypeScript service's: ten lists to a request, read one after another and once for
each field that asks for one, and each field counted for every record of a page it
is asked of.

Every in-memory repository a Rust service is given can now be copied, and a copy
is the same records, as it was for resources that point at each other. A project
gains this at its next `sync`. It cannot ask for GraphQL on Rust yet: `"graphql"`
beside `--api axum` is still refused.
