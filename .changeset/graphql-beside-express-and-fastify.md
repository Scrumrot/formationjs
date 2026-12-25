---
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/server-kit": minor
"@formationjs/registry": minor
"@formationjs/cli": minor
"@formationjs/api-hono": patch
---

GraphQL beside Express and Fastify. `"graphql": "graph"` under `server` is now taken where `"api"` is `"express"` or `"fastify"` as well as `"hono"`, from 0.8.0: `formation sync` writes the same `schema.ts` and `graph.ts`, a `routes.ts` of the framework's own, and mounts it at `POST /graphql`. It is still refused beside Axum, and the refusal now names the three it is built beside.

The three answer the same. One list of requests is sent to all of them and held to the same status, the same body to the byte, `Cache-Control: no-store`, `WWW-Authenticate` and the same entries on record. Under Express and Fastify the route reads the body off Node's request itself: as UTF-8, counted against the limit while it arrives. A `charset` in `Content-Type` and a `Content-Encoding` are not looked at, and no parser of the framework's reaches the body first. The route takes from each framework what it answered before a route was asked: Fastify's own 415 for a `Content-Type` that is no media type, and its second address with a slash after it; Express's finding the route in any case and with a slash after it, and its own answer to an OPTIONS.

A request with two `Content-Type` lines is a 415 under all three, whatever the lines say: Node keeps the first of two and `@hono/node-server` hands on both, so left to each the same request was run under Express and Fastify and refused under Hono. A request line that gives the address whole (`POST http://host/graphql`) and one whose path ends at a `#` are answered as the path they name.

What still differs is each framework's own: the words of a 404 and of a 500, `; charset=utf-8` after `application/json` under Express and Fastify, an `ETag` under Express, `/%67raphql`, which Express does not take for the address, and an address with a step that goes nowhere (`/./graphql`), which only what serves Hono works out. The list is not complete: a `Host` that is no host name is a 400 from `@hono/node-server` alone, and no test holds that. The Express route answers where the path it is mounted at ends in `/graphql`, and in an app that lists a body parser ahead of it, it uses what that parser left of a body sent as JSON. Text or bytes a parser left (`express.text()`, `express.raw()`) are read as UTF-8 and parsed by the route.

A 422 for names a request does not have now says the first eight of them and then how many more, on Hono as well: `8 more not named here: only the first 8 names a request does not have are listed`, as an issue with an empty path. Every name said back, a body of 102,400 bytes of short names was answered with 1,027,952. An answer is now at most twice the names it says back and under 2,000 bytes more.

Served by a server of your own, an Express or Fastify app should have the `closing` listener a created project's `src/listen.ts` takes from its `src/timeout.ts`. A body that is refused is let run out unread so that its answer can be read, and without that listener it is read and dropped for as long as the client sends it: until Node's `requestTimeout`, and with no limit on a Fastify instance that was given none. The generated comments say so.

New in `@formationjs/api-express` and `@formationjs/api-fastify`: `emitGraphRoutes`, with the input the Hono one takes. New in `@formationjs/server-kit`: `GraphRoutesInput`, that input's type, and `nodeBodyOf` with `nodeBodyImport`, the lines that read a JSON body off Node's request, which Fastify's resource routes are written with as before. `@formationjs/api-hono` exports `GraphRoutesInput` from the kit. The registry lists `graph` beside `hono`, `express` and `fastify`. The schema of `formation.config.json` says so in the words under `graphql`.
