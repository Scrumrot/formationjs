---
"@formationjs/api-express": patch
"@formationjs/api-fastify": patch
"@formationjs/project": patch
---

A created project on Fastify or Express no longer tells a caller why a request failed.

A `500` on Fastify carried the failure's own message, in every environment, and the server
wrote it nowhere: what a database said of a statement went to whoever sent the request, and
the operator was told nothing. On Express the same answer was a page with the message and
where in the code it was thrown, anywhere `NODE_ENV` was not `production`, which the
Dockerfile sets and `node dist/server.js` on a host does not. Hono and the Rust output
never said why.

`createApp` now makes a Fastify instance with an error handler that writes the failure to
the process's output and answers Fastify's own `500` without it, and an Express app that
answers as Express does in production wherever it runs. Refusals of the framework's own (a
`4xx`) are worded as they were. Routes registered on an app of your own are answered as
that app is made to answer: give a Fastify instance an error handler like `createApp`'s.
