---
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/project": patch
"@formationjs/server-kit": patch
---

An address is spelled one way. A created project's app answers a path written
another way as a path nothing is at (404): a letter of a route written as its
code (`/%6Frders`, which Hono and Fastify took for `/orders`), another case
(`/ORDERS`, which Express took), a slash after it (`/orders/`, which
Express and Fastify took), and a step that goes nowhere (`/a/../orders`,
which what serves a Hono app worked out first). No rule of formation's was passed that way, since
who may call is decided in the handlers. A rule made in front of the service
by the path was.

A key is not a word of the route and may still be sent encoded. The Hono app
is made with `getPath` and reads the path Node took in, the Express app with `case sensitive routing` and
`strict routing` and its routers with both, and Fastify's routes ask an
`onRequest` hook. A client that relied on one of those spellings gets a 404.
A project gains this at its next `sync`.
