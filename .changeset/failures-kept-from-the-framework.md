---
"@formationjs/api-express": patch
"@formationjs/api-fastify": patch
"@formationjs/api-hono": patch
"@formationjs/server-kit": minor
"@formationjs/resource": patch
---

A failure is a 500 whatever it carries, under every framework. A repository, `identify` or an audit sink can reject with an error that has a `status`, a `statusCode`, `headers` or a `code`, as errors from HTTP clients and SDKs often do. Both frameworks read those off an error they are handed. A 403 from a service behind this one was answered as this service's 403, on Express with the headers the error carried, and on Fastify with the error's own message as the body and nothing written for the operator. On Fastify, an error with the code of Fastify's own refusal of a `Content-Type` made the route that answers GraphQL ask the graph a second time.

Every generated route on both frameworks now runs inside `contained`: a resource's routes, the route that answers GraphQL, and the app module's own route for who is calling. What failed is written to standard error by the route, as it is. The framework is handed a plain `Error("Internal Server Error")` in its place, with no status, no headers, no code and no cause, and answers it as it answers any failure. That holds in the app formation generates and in an app of your own that mounts the routes with no error handler of formation's. It costs a second entry on standard error: the framework, or the generated Fastify error handler, writes down the error it was handed after the route has written what failed. What the frameworks refuse themselves, before a route is asked, is answered as before. Run `formation sync` to take it.

Hono reads one thing off an error: a `getResponse` method, which its own `HTTPException` has, and answers with what the method returns. Every Hono app formation generates (a resource's routes, the route that answers GraphQL, and the app module) now sets `onError`: the failure is written to standard error and answered `500 Internal Server Error`, as Hono answers any other error. An `HTTPException` thrown on purpose from a repository or from `identify` is therefore a 500 too. Refuse by what the handlers return, not by what is thrown. Routes mounted in a Hono app of your own answer their own failures, so an `onError` of that app is no longer asked about them.

A failure that cannot be printed is still contained. A value can fail when `console.error` prints it (`util.inspect.custom`), and that second error left the route in place of the plain one, with whatever status it carried. The write is guarded, and the route writes that it failed with something that could not be printed.

On Express, a resource's routes read a body that an app-wide `express.raw()` left as bytes. Taken for a parsed body, a create was answered 422 and a PATCH was answered 200 with the change dropped. This is in 0.7.0 and earlier, in an app of your own that lists `express.raw()` ahead of the routes; the generated app has no such parser.

A resource's routes read a request's `Content-Type` from the header lines as they arrived, on Express and on Fastify. A request with two such lines is now a 415 and its body is not read, for a JSON body and for a file of records, where the first line was believed before. A project on Hono served by `@hono/node-server` already answered that way.

On Express, a file of records is taken for bytes by `ArrayBuffer.isView` and not by `instanceof Uint8Array`. Under another set of globals, as in a test under jsdom, Node's `Buffer` is no instance of that `Uint8Array`, so every file was read as empty: a full-stack project created with `--api express` failed its own import test. The routes now name `ArrayBuffer`, so a resource may no longer be called that: it is refused with the other names the generated modules use.

New in `@formationjs/server-kit`: `contained`, `CONTAINED` and `FAILED_MESSAGE`, the lines a route is kept inside and the message of the error it hands on, `answeredOnHono`, the lines a Hono app is given, and `contentTypeOf` with `CONTENT_TYPE_OF`, the lines that read a `Content-Type` sent once.
