---
"@formationjs/server-kit": patch
"@formationjs/api-hono": patch
"@formationjs/api-express": patch
"@formationjs/api-fastify": patch
"@formationjs/api-axum": patch
"@formationjs/api-spring": patch
---

GraphQL: a key is 1,024 characters at most, in TypeScript, Rust and Java. It was
16,384. One variable may be the key of every field a request names, and each
field is put on record with its key, so one refused request from nobody could
put megabytes in the audit record. A longer key names nothing, as before.

In a TypeScript service:

- A key sent in a variable as a whole number past 2^53 is refused with 422. Such
  a number is read as the nearest one there is, and its digits named another
  record, which a `delete` then removed. Sent as text, or written in the
  document, a key is its digits. The Rust service refused it already.
- A text key that holds half a surrogate pair names nothing. No address can hold
  one, but a key in a body can, and the PostgreSQL driver sent a whole character
  (U+FFFD) in its place, which is another record's key.
- The writes of one request are handed one body's worth of input between them
  (102,400 characters), as in Rust and Java. Each was handed that much.

In a Java service a whole number past 2^53 sent in a variable for a key is
refused in a query too. It was refused in a mutation. A Rust service refused
it and put the nearest number's digits on record as the key it was asked by.
No service puts a key on record for such a request now.

In a federated subgraph, a representation whose key is such a number is no
representation, and the request is a 422.

A project gains these at its next `sync`.
