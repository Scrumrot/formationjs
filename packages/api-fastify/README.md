# @formationjs/api-fastify

API adapter: Fastify routes for a resource, and the app that mounts a project's resources.

The generated routes are a Fastify plugin, for Fastify 5. Inside that plugin, and nowhere
else in the app, a request body of any type is read as text and counted against the size
the handlers declare, so that what Fastify would otherwise answer in its own words is
answered by the handlers, as from any other formation API adapter: a body that is not JSON
(400) and a body over the limit (413).

What is still Fastify's own is settled before a route is found. A path it cannot decode
(`/orders/%zz`) is answered by Fastify with a 400, where the other adapters hand such a key
to a handler, which says it names no record (404). Like Hono, it reads a body's bytes as
UTF-8 and looks at no header that says otherwise, and it has no route for `OPTIONS`.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
