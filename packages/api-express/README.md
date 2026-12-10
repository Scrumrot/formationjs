# @formationjs/api-express

API adapter: Express routes for a resource, and the app that mounts a project's resources.

The generated routes are for Express 5, which passes a rejected `async` handler on to its
error handling. They read a request body as text and parse it themselves, up to the size
the handlers declare, so that what Express would otherwise answer in its own words is
answered by the handlers, as from any other formation API adapter: a body that is not JSON
(400), a body over the limit (413), a body Express's parser refuses (400), and a key that
cannot be percent-decoded (404).

What is still Express's own is settled before a handler is asked. It inflates a compressed
body, decodes a body by the charset the request declares and refuses one it does not know,
and answers `OPTIONS` itself (200 with an `Allow` header).

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
