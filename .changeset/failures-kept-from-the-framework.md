---
"@formationjs/api-express": patch
"@formationjs/api-fastify": patch
"@formationjs/server-kit": minor
"@formationjs/resource": patch
---

A failure is a 500 whatever it carries, under Express and Fastify. A repository, `identify` or an audit sink can reject with an error that has a `status`, a `statusCode`, `headers` or a `code`, as errors from HTTP clients and SDKs often do. Both frameworks read those off an error they are handed. A 403 from a service behind this one was answered as this service's 403, on Express with the headers the error carried, and on Fastify with the error's own message as the body and nothing written for the operator. On Fastify, an error with the code of Fastify's own refusal of a `Content-Type` made the route that answers GraphQL ask the graph a second time.

Every generated route on both frameworks now runs inside `contained`: a resource's routes, the route that answers GraphQL, and the app module's own route for who is calling. What failed is written to standard error by the route, as it is. The framework is handed a plain `Error("Internal Server Error")` in its place, with no status, no headers, no code and no cause, and answers it as it answers any failure. That holds in the app formation generates and in an app of your own that mounts the routes with no error handler of formation's. It costs a second entry on standard error: the framework, or the generated Fastify error handler, writes down the error it was handed after the route has written what failed. What the frameworks refuse themselves, before a route is asked, is answered as before. Run `formation sync` to take it.

A resource's routes read a request's `Content-Type` from the header lines as they arrived, on Express and on Fastify. A request with two such lines is now a 415 and its body is not read, for a JSON body and for a file of records, where the first line was believed before. A project on Hono served by `@hono/node-server` already answered that way.

On Express, a file of records is taken for bytes by `ArrayBuffer.isView` and not by `instanceof Uint8Array`. Under another set of globals, as in a test under jsdom, Node's `Buffer` is no instance of that `Uint8Array`, so every file was read as empty: a full-stack project created with `--api express` failed its own import test. The routes now name `ArrayBuffer`, so a resource may no longer be called that: it is refused with the other names the generated modules use.

New in `@formationjs/server-kit`: `contained`, `CONTAINED` and `FAILED_MESSAGE`, the lines a route is kept inside and the message of the error it hands on, and `contentTypeOf` with `CONTENT_TYPE_OF`, the lines that read a `Content-Type` sent once.
