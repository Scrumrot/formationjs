---
"@formationjs/api-axum": patch
---

The GraphQL written for axum counts every operation of a document, and not only the one
that is run. The library holds each of them to the schema, and one of eight thousand
characters that asked for a single record took it half a minute and about a gigabyte,
with the work in an operation the request did not name. A document is now refused with
422 where an operation that is not run goes too deep, nests too many fragments, gives a
field below `Query` or `Mutation` another name, or where the fields of all its operations together are
more than one request may ask for. A security review found it before any project could
ask for GraphQL on Rust.
