# @formationjs/api-hono

## 0.5.2

### Patch Changes

- Updated dependencies [ae2ef1c]
  - @formationjs/server-kit@0.6.2
  - @formationjs/resource@0.6.2

## 0.5.1

### Patch Changes

- Updated dependencies [c881c62]
- Updated dependencies [d6001f3]
- Updated dependencies [06f2c71]
  - @formationjs/resource@0.6.1
  - @formationjs/server-kit@0.6.1

## 0.5.0

### Minor Changes

- aab3da7: GraphQL, the second step: a project on Hono answers reads at `POST /graphql`, beside its routes. Set `"graphql": "graph"` under `server` in `formation.config.json`, add the package (`npm install graphql@^16.15.0`) and run `formation sync`: it writes `schema.ts`, `graph.ts` and `routes.ts` in a `graphql` folder beside the app module, and the app mounts the route. The key needs `"api": "hono"` and an `app` module. It is refused beside Express, Fastify and Axum, where it is not built, and `"subgraph"` stays planned. With `"none"`, or nothing, every generated file is what it was.

  It reads only: one record by its key, a list with the filters, the sort and the cursor its route has, and the record a field points at. The schema that is executed is built from the document `graphSchemaText` gives, kept as a module. Every field asks the generated handler its route asks, so `access`, `records` and `audit` hold as they do on the routes: a record that is not the caller's is `null`, a caller who may not ask gets `null` and an error with the route's own body under `extensions`, and where reads are put on record each handler a query asks is an entry under the one request. A failure is the routes' 500, with nothing of it in the answer.

  A request is one query, as JSON, in a POST. A body not sent as `application/json`, one over the routes' size, a list of queries, a mutation, a subscription and a GET are refused before any handler is asked. Introspection is off: `__schema` and `__type` are refused, and a query that does not fit the schema is told where and is suggested nothing. Variables are held to what the query declares them as and to where it uses them, and `Date` and `DateTime` take text only, so nothing a request says is answered as a failure. Five limits are fixed and counted from the query before anything is read: 8,000 characters, 12 fields deep, 201 handler calls, 10 of them lists, which are read one after another, and a cost of 10,000 in which each field counts once for every record it is asked of. Fragments written inside one another (`... { }`) go 12 deep as well. A query is checked against the schema before any handler asks who is calling: the costliest 8,000 characters take 50 to 105 ms, and what bounds that is the library's own budget of comparisons. A query the check cannot follow to its end is refused as one that does not fit. A field below `Query` may not be given an alias. A key over 16,384 characters names nothing. A value held in storage that is not what the schema says its field holds is `null` with an error at that field, and the rest of the query is answered.

  New in `@formationjs/server-kit`: `emitGraph`, `emitGraphSchema`, `graphIdentifies`, `graphRecords`, `GRAPH_LIMITS`, `GRAPH_DEPENDENCY` and the names of the modules, `follows` on a `GraphSchema` (each field that answers the record another points at, as data), and `graph` among the options an app module is written with (`AppOptions`). New in `@formationjs/api-hono`: `emitGraphRoutes`. The registry lists `graph` as `available` beside `hono`. A new warning, `graphql/package-missing`, says that a project that set the key does not list the package yet.

- 87b5862: Tools for an agent, a resource at a time: a project on Hono can have its own MCP endpoint at `POST /mcp`, beside its routes. Set `"mcp": "tools"` under `server` in `formation.config.json` and run `formation sync`: it writes `tools.ts` and `routes.ts` in an `mcp` folder beside the app module, and the app mounts the route. A new project is created with it by `formation create --mcp tools`. No package is added, to a created project or anywhere: the protocol is spoken by hand in the generated module. The key needs `"api": "hono"` and an `app` module. It is refused beside Express, Fastify and Axum, where it is not built. With `"none"`, or nothing, every generated file is what it was. This is the created service's endpoint, for an agent that works with its records, and is not formation's own MCP server.

  There is one tool for each of list, read and create that a resource has, named by the resource's path with hyphens as underscores (`purchase_orders_list`), and none that replaces, deletes or imports. A create's `inputSchema` is `z.toJSONSchema` of the validator its handler holds a body to, a read's is the key by its own name, and a list's is the parameters its route has, by their own names and with the route's limits. A list and a read say `readOnlyHint: true`. A create says it is not read-only, not destructive and not idempotent.

  A tool decides nothing. Every call asks the generated handler its route asks, with the caller the app's `identify` finds from the request's headers, so `access`, `records`, validation and `audit` hold as they do on the routes. What the handler answered is `structuredContent` and one text block of the same JSON. What it refused is the same with `isError: true` and the route's own body, on HTTP 200, with the route's `WWW-Authenticate` where the caller could not be identified. A tool there is none of, or arguments that are not an object, is the protocol's `-32602`: no handler is asked, so such a request leaves no entry on record, and nor does a body that was not read. A handler that fails is the routes' 500, with nothing of the failure in the answer.

  The transport is Streamable HTTP with nothing kept between requests: one JSON-RPC message to a POST sent as `application/json`, one JSON answer, 202 for a notification. No session id and no stream: a GET or a DELETE is 405 with `Allow: POST`. A batch is refused. The methods answered are `initialize`, `ping`, `tools/list` and `tools/call`, and every other is `-32601`. The versions spoken are `2025-11-25` and `2025-06-18`: a client that speaks nothing newer than `2025-03-26` cannot connect. An id is text or a whole number a double holds exactly.

  A body is read to the routes' limit and only where the request says it is JSON. A list answers a page of the route's size at the most, and a key over 16,384 characters names nothing. A request that carries `Origin` or `Sec-Fetch-Site` is refused with 403 before its body is read: a browser writes those, no page is a client of this endpoint, and it is what stands against DNS rebinding, which the rule a project listens with does not (it lets the service's own origin through). So a client that runs in a web page cannot call the endpoint. What a tool returns is the content of records, which an agent must treat as data and never as instructions: the endpoint tells a client so in `instructions`, and nothing can make an agent heed it. `tools/list` is answered to anyone who reaches the endpoint.

  `formation create` takes `--mcp <id>` (`none`, `tools`) as it takes `--graphql`: the key is written into the config, the two modules are written in the same run, the choice is put on record in `.formation/manifest.json` (`keys`) and is in the command `formation upgrade` prints for making the first files again. `npm create formation` hands the option on, the MCP tool `create_project` takes it as `mcp`, and `formation describe` lists the ids under `create --mcp`. The config's JSON Schema has the key.

  New in `@formationjs/server-kit`: `emitTools`, `toolsOf`, `toolName`, `toolProblems`, `toolsIdentify`, `toolsRecord`, `TOOL_OPERATIONS`, `TOOL_PROTOCOL_VERSIONS`, `TOOL_LIMITS`, the names of the modules, `listParameters` (a list's parameters, which the OpenAPI document and a list's tool are both written from), and `tools` among the options an app module is written with (`AppOptions`). New in `@formationjs/api-hono`: `emitToolRoutes`. New in `@formationjs/registry`: `agentSurfaces` and `agentSurfaceIds`, and `mcp` in what `resolveServer` takes and gives. New in `@formationjs/project`: `mcp` under `server` in a config. Two new errors for a project whose tools could not be named: `mcp/name-taken`, which no config formation accepts today comes to, and `mcp/name-unusable`, for a resource whose path is too long to be a tool's name (over 121 characters, for one with a create).

  Not built: tools that replace, delete or import, `outputSchema`, Express, Fastify and Rust, MCP's authorization, sessions and streams, and the rest of the protocol. A record a tool created reaches the followers of a followed list at the list's next turn, and not early.

### Patch Changes

- b94d2af: A failure is a 500 whatever it carries, under every framework. A repository, `identify` or an audit sink can reject with an error that has a `status`, a `statusCode`, `headers` or a `code`, as errors from HTTP clients and SDKs often do. Both frameworks read those off an error they are handed. A 403 from a service behind this one was answered as this service's 403, on Express with the headers the error carried, and on Fastify with the error's own message as the body and nothing written for the operator. On Fastify, an error with the code of Fastify's own refusal of a `Content-Type` made the route that answers GraphQL ask the graph a second time.

  Every generated route on both frameworks now runs inside `contained`: a resource's routes, the route that answers GraphQL, and the app module's own route for who is calling. What failed is written to standard error by the route, as it is. The framework is handed a plain `Error("Internal Server Error")` in its place, with no status, no headers, no code and no cause, and answers it as it answers any failure. That holds in the app formation generates and in an app of your own that mounts the routes with no error handler of formation's. It costs a second entry on standard error: the framework, or the generated Fastify error handler, writes down the error it was handed after the route has written what failed. What the frameworks refuse themselves, before a route is asked, is answered as before. Run `formation sync` to take it.

  Hono reads one thing off an error: a `getResponse` method, which its own `HTTPException` has, and answers with what the method returns. Every Hono app formation generates (a resource's routes, the route that answers GraphQL, and the app module) now sets `onError`: the failure is written to standard error and answered `500 Internal Server Error`, as Hono answers any other error. An `HTTPException` thrown on purpose from a repository or from `identify` is therefore a 500 too. Refuse by what the handlers return, not by what is thrown. Routes mounted in a Hono app of your own answer their own failures, so an `onError` of that app is no longer asked about them.

  A failure that cannot be printed is still contained. A value can fail when `console.error` prints it (`util.inspect.custom`), and that second error left the route in place of the plain one, with whatever status it carried. The write is guarded, and the route writes that it failed with something that could not be printed.

  On Express, a resource's routes read a body that an app-wide `express.raw()` left as bytes. Taken for a parsed body, a create was answered 422 and a PATCH was answered 200 with the change dropped. This is in 0.7.0 and earlier, in an app of your own that lists `express.raw()` ahead of the routes; the generated app has no such parser.

  A resource's routes read a request's `Content-Type` from the header lines as they arrived, on Express and on Fastify. A request with two such lines is now a 415 and its body is not read, for a JSON body and for a file of records, where the first line was believed before. A project on Hono served by `@hono/node-server` already answered that way.

  On Express, a file of records is taken for bytes by `ArrayBuffer.isView` and not by `instanceof Uint8Array`. Under another set of globals, as in a test under jsdom, Node's `Buffer` is no instance of that `Uint8Array`, so every file was read as empty: a full-stack project created with `--api express` failed its own import test. The routes now name `ArrayBuffer`, so a resource may no longer be called that: it is refused with the other names the generated modules use.

  New in `@formationjs/server-kit`: `contained`, `CONTAINED` and `FAILED_MESSAGE`, the lines a route is kept inside and the message of the error it hands on, `answeredOnHono`, the lines a Hono app is given, and `contentTypeOf` with `CONTENT_TYPE_OF`, the lines that read a `Content-Type` sent once.

- b94d2af: GraphQL beside Express and Fastify. `"graphql": "graph"` under `server` is now taken where `"api"` is `"express"` or `"fastify"` as well as `"hono"`, from 0.8.0: `formation sync` writes the same `schema.ts` and `graph.ts`, a `routes.ts` of the framework's own, and mounts it at `POST /graphql`. It is still refused beside Axum, and the refusal now names the three it is built beside.

  The three answer the same. One list of requests is sent to all of them and held to the same status, the same body to the byte, `Cache-Control: no-store`, `WWW-Authenticate` and the same entries on record. Under Express and Fastify the route reads the body off Node's request itself: as UTF-8, counted against the limit while it arrives. A `charset` in `Content-Type` and a `Content-Encoding` are not looked at, and no parser of the framework's reaches the body first. The route takes from each framework what it answered before a route was asked: Fastify's own 415 for a `Content-Type` that is no media type, and its second address with a slash after it; Express's finding the route in any case and with a slash after it, and its own answer to an OPTIONS.

  A request with two `Content-Type` lines is a 415 under all three, whatever the lines say: Node keeps the first of two and `@hono/node-server` hands on both, so left to each the same request was run under Express and Fastify and refused under Hono. A request line that gives the address whole (`POST http://host/graphql`) and one whose path ends at a `#` are answered as the path they name.

  What still differs is each framework's own: the words of a 404 and of a 500, `; charset=utf-8` after `application/json` under Express and Fastify, an `ETag` under Express, `/%67raphql`, which Express does not take for the address, and an address with a step that goes nowhere (`/./graphql`), which only what serves Hono works out. The list is not complete: a `Host` that is no host name is a 400 from `@hono/node-server` alone, and no test holds that. The Express route answers where the path it is mounted at ends in `/graphql`, and in an app that lists a body parser ahead of it, it uses what that parser left of a body sent as JSON. Text or bytes a parser left (`express.text()`, `express.raw()`) are read as UTF-8 and parsed by the route.

  A 422 for names a request does not have now says the first eight of them and then how many more, on Hono as well: `8 more not named here: only the first 8 names a request does not have are listed`, as an issue with an empty path. Every name said back, a body of 102,400 bytes of short names was answered with 1,027,952. An answer is now at most twice the names it says back and under 2,000 bytes more.

  Served by a server of your own, an Express or Fastify app should have the `closing` listener a created project's `src/listen.ts` takes from its `src/timeout.ts`. A body that is refused is let run out unread so that its answer can be read, and without that listener it is read and dropped for as long as the client sends it: until Node's `requestTimeout`, and with no limit on a Fastify instance that was given none. The generated comments say so.

  New in `@formationjs/api-express` and `@formationjs/api-fastify`: `emitGraphRoutes`, with the input the Hono one takes. New in `@formationjs/server-kit`: `GraphRoutesInput`, that input's type, and `nodeBodyOf` with `nodeBodyImport`, the lines that read a JSON body off Node's request, which Fastify's resource routes are written with as before. `@formationjs/api-hono` exports `GraphRoutesInput` from the kit. The registry lists `graph` beside `hono`, `express` and `fastify`. The schema of `formation.config.json` says so in the words under `graphql`.

- 87b5862: A body under two `Content-Type` lines is not read on Hono, whatever the first line says. A generated Hono route asked Hono for the header, which is the two lines joined by a comma, and read the part before the first semicolon: `application/json, text/plain` was refused, but `application/json; charset=utf-8` followed by a second line was read as JSON, and `text/csv; charset=utf-8` followed by a second line as a file of records. Express and Fastify already refused both. The generated routes now count the lines of the request as Node took it in (`c.env.incoming`, from `@hono/node-server`), for a resource's routes, the route that answers GraphQL and the one that answers an agent's tools: two lines are a 415 and the body is not read. Asked without Node's request (`app.request(...)` in a test, another runtime) there is only the joined value to go by, as for a header that says who is calling. Found by a review of 2026-12-25. Run `formation sync` to have it in a project.
- Updated dependencies [9bc999f]
- Updated dependencies [820c588]
- Updated dependencies [674ae71]
- Updated dependencies [0def977]
- Updated dependencies [b94d2af]
- Updated dependencies [b94d2af]
- Updated dependencies [aab3da7]
- Updated dependencies [5f45fb1]
- Updated dependencies [3699f69]
- Updated dependencies [acbc9bd]
- Updated dependencies [87b5862]
- Updated dependencies [87b5862]
  - @formationjs/resource@0.6.0
  - @formationjs/server-kit@0.6.0

## 0.4.0

### Minor Changes

- 1db256a: A list can be followed: `"follow": true` on a resource entry.

  ```json
  { "schema": "schemas/message.json", "follow": true }
  ```

  The list's own address then also answers `Accept: text/event-stream`: the records it has,
  then each new one, on a connection that stays open. A new one is sent within about two
  seconds. Where the list keeps no record from anybody who may list it, one that the same
  process stored is usually sent within about a tenth of a second.
  `client.follow(query, onEvent, signal)` reads it with `fetch`. Every batch is read from the
  repository for the caller as they are at that moment, with `access` and `records` asked
  again, and is put on record first where reads are. Who is calling and `access` are asked
  once more when the batch has come, before it is put on record or sent: its statement waits
  for as long as the process is busy, and a token can run out in that time. A caller who may
  no longer by then is closed on with none of it sent. The three TypeScript frameworks send the
  same bytes. The OpenAPI document describes it.

  It sends new records only. It does not say that a record was changed or deleted, or that one
  stopped being the caller's. A write that takes more than 30 seconds to become visible can be
  missed, and a record can be sent again after a reconnect. It needs a required `createdAt`
  the server fills, as a date and time. A Rust API follows by turns (another note says how).
  With no `follow` a resource is written byte for byte as it was.

  Every repository of a followed resource has a new member, `follow`. One written by hand
  does not compile without it.

  Every followed list is asked for again every two seconds: its turn. What a write does besides
  depends on the list's `records`.

  - No record is kept from anybody (no `records`, or a `read` of `"all"`): a create ends the
    wait of the streams in its own process, and tells them only that there was one. Each then
    asks for itself, at most ten times a second.
  - Some are (a `read` that names a field): the list keeps to its turn, and a write makes
    nobody look. Nothing that would end a wait is generated for it. One write or a few move
    nothing: what a caller is sent, and when, is the same.
  - Some are, and the entry says `"wake": "shows-writes"` beside `"follow": true`: the list is
    woken like the first. A caller who is not given the record is sent nothing for it, and the
    records they are sent are the same ones. When their own next record comes can differ, by at
    most a tenth of a second and what two looks take: finding out who is calling, the wait for a
    place, and the statement. So somebody who follows the list can measure that something was
    written, and about when. Never what it was, by whom or for whom. Every `sync` says so
    (`resource/follow-shows-writes`).

  ```json
  { "schema": "schemas/alert.json", "follow": true, "wake": "shows-writes" }
  ```

  `"wake": "never"` holds a list of the first kind to its turn. `"wake"` is one of the two
  words, beside `"follow": true`, or it is left out: anything else is refused when the config
  is read (`project/config-invalid`). Several processes change none of it: a wake is within one
  process. All the followed lists of a process share four statements at a time, and a turn that
  waits goes before a look that waits. A turn can still wait for a statement already under way,
  as under any load on the database.

  A connection remembers each record it sent until that is 30 seconds old, up to 10,000 of
  them, and a process remembers at most 200,000 between all the connections of all its
  followed lists, and up to 400 more for each connection. One that finds no room left is still
  sent a page or two and then rests for half a minute, as one does at 10,000, and misses
  nothing for it. Where there is no room, a connection is sent a few hundred closely stamped
  records and then rests half a minute, again and again until it has read what there is: 150
  readers who opened a list of 8,000 such records together took up to a minute and a half,
  where one alone took under a second. New records come after those. Followers with no name
  share at most half of the room, so they cannot take what signed-in followers are given.
  Signed-in followers can still fill it between them, since a caller may have six connections
  to a list that remember 10,000 each. A share for each caller would be the next step where a
  deployment needs one, and is not built. Without that bound, followers who need no sign-in
  and one large import took a service past its memory: 200 followers of one list and 10,000
  records made at once held 241 MiB of heap, and 482 MiB with two such lists, where Node stops
  at 268 MiB in the 512 MiB a created project's container is given. With it they hold 45 MiB
  and 70 MiB, and each further list with 200 followers up to 24 MiB more. `following.room`, in
  the last argument of `createApp`, shares out another number. It is told whether a connection
  is somebody's, and one that does not read that keeps no half from followers with no name. A
  stream ends after a quarter of an hour whether or not anybody reads it, and holds nothing
  after that.

  What no list is closed against is load. Where 200 records or more come within about half a
  minute, whoever is given them reads them a page of 200 after another, again each turn, through
  the same four statements. The turns of other followers can then come later by the time that
  takes: 40 milliseconds with 12 followers, and seconds with 198, measured with a file of 1,000
  records. So a large import can show to somebody who is not given it, in when their turns come.
  The README says the rest.

  A process that stops waits for its streams and then cuts them. To close them in order,
  `createApp` takes a last argument, `following`, with a signal (`leaving`), where a list is
  followed. A project's `src/server.ts` is written once, when nothing is followed yet, so a new
  project adds the lines as an existing one does, and `sync` gives them until they are there
  (`project/follow-unclosed`):

  ```ts
  const leaving = new AbortController(); // above the call of createApp

  createApp(postgresRepositories(database.client), INFO, identify, undefined, {
    leaving: leaving.signal,
  });

  leaving.abort(); // first in `stop`
  ```

  `client.follow` ends as `cut` when it has read nothing for 20 seconds. The service writes
  something every two while its process keeps up, so that is a connection whose other end is
  gone and nobody said so. With many streams and slow statements a turn comes round every
  streams times statement time over four, which has to stay well under 20 seconds. A client
  can be given its own `wait`, for a test.

  The `vite.config.ts` of a new full-stack project cuts an answer off when the service stops in
  the middle of it. Vite leaves the browser waiting. An existing project gets it with
  `formation upgrade`, or by copying `configure` under `server.proxy["/api"]`.

- dce0c57: A project refuses a write that a page of another site had a browser send. It took one
  before, and this changes what a project answers, so read on before you sync.

  A page on any site can have a browser send a `POST` to an address it knows: a form, or
  `fetch` with `mode: "no-cors"`. The browser sends it with whatever it holds for that address.
  With `"auth": "client-certificate"` that is the person's certificate, so the request arrived
  as theirs, and the routes read its body as JSON whatever the request called it. A record was
  made. A page cannot send `Content-Type: application/json` to another site without asking
  first, and nothing here answers that asking, which is why the body came as `text/plain`.

  Two rules refuse it now, each enough by itself, in TypeScript and in Rust alike, whichever
  way a project asks who is calling.

  **The routes read a body only under its own type.** A `POST`, `PUT` or `PATCH` with a body is
  read as JSON only with `Content-Type: application/json` (any case, parameters such as
  `charset` allowed), and a list's import as CSV only with `text/csv`. Anything else is
  answered `415` before a byte of the body is read:

  ```json
  {
    "error": "unsupported_media_type",
    "message": "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json."
  }
  ```

  That is what a project refuses now that it took before:

  - a body with no `Content-Type` at all, which `curl -d` without `-H` does not send as JSON
    (it says `application/x-www-form-urlencoded`), and which a script may have left out;
  - `text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`;
  - a type that ends in `+json`, such as `application/merge-patch+json`. A `PATCH` here is
    taken as `application/json`.

  The generated client, the pages and the import already send `application/json` and
  `text/csv`, so an app made here is not changed by it. The OpenAPI document describes the
  `415` on every operation with a body. A request is still refused for who is calling (`401`,
  `403`) and for a record that is not there (`404`) before its type is asked.

  This rule is generated code. An existing project gains it with `formation sync`.

  **Where a browser's request arrives, a write from elsewhere is refused.** A request by any
  method but `GET`, `HEAD` and `OPTIONS` is answered `403`, with `"error": "cross_site"` and a
  sentence, where the browser says it comes from another site:

  - with `Sec-Fetch-Site`, only `same-origin` and `none` pass. `same-site` does not: a sibling
    under the same registered name is somebody else;
  - with no `Sec-Fetch-Site` and an `Origin`, the `Origin` has to be the host the request was
    addressed to (`Host`), under `http` or `https`;
  - with neither, it passes. A program that is no browser sends neither, and is not what this
    is about: `curl`, a script and another service go on as before.

  It is the rule Go's `http.CrossOriginProtection` keeps. No setting turns it off, and there is
  no list of other origins to let in: a page of another origin that is to write here calls
  from its own server, or is served from this origin. It is kept by what serves the app
  (`src/front.ts`, or `src/listen.rs` in a Rust project) and by the service's own listener
  (`src/listen.ts`, `src/listen.rs`), from one writing of it: `src/cross-site.ts`, or
  `src/cross_site.rs`. The two are held to one table of cases by their tests.

  This rule is in files a project is created with, which `formation sync` does not write.
  A project created before this has the first rule after a sync and not this one, until it is
  upgraded:

  ```bash
  npx @formationjs/cli@latest upgrade --dry-run    # what would change, and what would not
  npx @formationjs/cli@latest upgrade
  ```

  That adds `src/cross-site.ts` and its test (`src/cross_site.rs` and `tests/cross_site.rs`
  in a Rust project), and takes the listener and what serves the app with the rule in them
  (`src/listen.ts`, `src/front.ts`, `src/listen.rs`, `src/lib.rs`), merging where the
  project edited one.

  A resource can no longer be called `UNSUPPORTED`: the generated handlers now declare a
  constant of that name, and `formation add` refuses it as it refuses `Record`
  (`resource/name-reserved`).

  One test of an existing Rust project fails after a sync alone:
  `a_body_that_is_not_json_is_told_so` in `tests/app.rs` sends its broken body with no
  `Content-Type`, and is now answered `415` where it expects `400`. The upgrade brings the
  test as it is now. By hand, add `.header(header::CONTENT_TYPE, "application/json")` to its
  request. An existing TypeScript project's own tests pass after a sync as they are.

  The development server of a full-stack project gives no page of another origin leave to
  ask (`cors: false` in the created `vite.config.ts`). Left as Vite has it, a page on another
  port of the same machine could read the service's answers as whoever is developing. Nothing
  deployed was affected. A project that exists gets this by `formation upgrade`.

### Patch Changes

- 77e2326: The summary at the top of a generated `routes.ts` names `?after` beside `?offset`, now
  that a list is read on from a cursor, where the list has one. For a list with no cursor
  in any order (a key of text with no `maxLength`, or one over 256) it says `?offset`
  alone, since every `after` there is a 422. The same in a generated `routes.rs`
  (`--api axum`). The routes themselves are as they were: what a list answers is the
  handlers' to say.
- Updated dependencies [decbf05]
- Updated dependencies [3d8b4cc]
- Updated dependencies [77e2326]
- Updated dependencies [1db256a]
- Updated dependencies [cb44b84]
- Updated dependencies [fc723ef]
- Updated dependencies [77e2326]
- Updated dependencies [dce0c57]
  - @formationjs/server-kit@0.5.0
  - @formationjs/resource@0.5.0

## 0.3.2

### Patch Changes

- 7ee5ab5: A request whose caller could not be found out is put on record, in every framework and in
  Rust.

  Where a resource asks who is calling and finding that out failed outright (the identity
  provider's keys could not be fetched, say), the request was answered `500` before any
  handler ran. Nothing was put on record, and the answer carried no `X-Request-Id`: with a
  provider out of reach, every attempt to change a record left no trace. It now leaves an
  entry that says what was asked for and of which record, with `500` and no `caller`, and the
  answer names the request as any other does. Not `anonymous`, who is a caller with no proof
  and is refused.

  In TypeScript the `caller` of a guarded resource's `AuditEntry` is optional for that one
  entry (`caller?: Caller`). Code of your own that reads `entry.caller` from an `Audit` typed
  by a resource's handlers has to allow for its absence, and the compiler says where. The
  app's own `AuditEntry` already had it so.

  Also: a date-time of `9999-12-31T23:59:59.99999949999999999Z` was taken, and Postgres keeps
  it as the year 10000, which the validator then refuses on every revise of the record. The
  check read the digits, and this one has a 4 where a rounding digit would be. It reads the
  fraction as the number Postgres reads, in both languages. And two comments are put right:
  a record's `ETag` is good for the service that made it, not the same from every repository,
  and a list's `total` may be read apart from its page.

- Updated dependencies [2f7e774]
- Updated dependencies [7ee5ab5]
  - @formationjs/server-kit@0.4.2

## 0.3.1

### Patch Changes

- Updated dependencies [05eb927]
  - @formationjs/server-kit@0.4.1
  - @formationjs/resource@0.4.1

## 0.3.0

### Minor Changes

- 6e372b3: A list is narrowed to the records whose text contains some. `GET /<plural>?<field>.contains=<text>`
  is offered for each of the client's own top-level fields of text, in schema order: not a
  choice, a date, a uuid or a secret, and not where a parameter the list already reads has
  that name. The letters A to Z match in either case and nothing else is folded or
  normalised, so the same records are found in memory and on Postgres, from TypeScript and
  from Rust; the asked text has to appear in the field's text as a run of its code points,
  and `%`, `_`, `\` and a quote are themselves. A record that holds nothing in the field is
  never found, empty text finds every record that holds some, and it narrows with the
  filters and ranges beside it. One given twice, one of a field that has none, one with a
  NUL in it, and text past 200 characters (`Must be at most 200 characters`) are answered 422.

  On Postgres it is `strpos` over `translate`, never `like`, `ilike` or `lower()`, and it
  reads every row the other filters leave: no index is made for it. `/openapi.json`
  describes each, the client's filter takes `"<field>.contains"` as it takes the ends of a
  range, a CSV of the list is narrowed the same way, and the list page's box of text asks
  for what a field contains where it asked for its exact value (a uuid's box still asks for
  the exact value).

### Patch Changes

- Updated dependencies [3eeb3ef]
- Updated dependencies [6e372b3]
  - @formationjs/resource@0.4.0
  - @formationjs/server-kit@0.4.0

## 0.2.0

### Minor Changes

- 10609d3: A file of records is taken in. `POST /<plural>` with a `Content-Type` of `text/csv` (in
  any case, with any parameters) is a file of records to create, where the resource has a
  create, and is asked who is calling before a byte of it is read, as a create is. Any other
  `Content-Type` is a create read as JSON, as before, byte for byte.

  The file is UTF-8, with or without a byte order mark, and is read as RFC 4180: a row naming
  the columns, then a row for each record, ended by CR LF or LF, the last with or without
  one. A wholly empty line is skipped and still counted. Each column is a field a record is
  created with, named once: a file a list was answered with also has the columns the server
  writes itself, and is refused with their names until they are taken out, so that it is
  not stored a second time. A first row is kept to as many cells as there are such fields
  and a hundred more, and the rest are counted as issues without being read. An empty unquoted cell is the field left out where it may be, and
  null where it may not; `""` is empty text. A text cell is its text, with one `'` taken off
  where the way out put it before a formula, so what a list wrote of a field is read back as
  it was. A number is read as JSON reads one, a whole number has to be whole, true and
  false are in any case, and a group or a list is its JSON, held to the bounds a body is. A
  field that may hold text or something else is read as JSON too, so text in one is written
  as JSON, in quotes, which is how the way out writes it. A row whose cells are more bytes together
  than a create's body may be (`MAX_BODY_BYTES`) is an issue of that row: a file is many
  records, and not a way to store one fifty times the size.
  Every record is then held to the create's validator and checks, and its references are
  looked up. All of them are stored or none: in Postgres in one statement, in memory with
  nothing kept until every one has passed. A key that is taken, or that a row before it in
  the file has, and a record that points at nothing, are issues of their rows. So is one
  that points at another record of the same file, which is not stored when it is looked
  for; a record may point at itself.

  The answer is a 201 with `{ "created": n }` and no `Location`. A file that is not UTF-8, or
  has a quote that never closes or text after a closing one, is a 400 with the `row` it
  stopped on. Past 5 MiB (`MAX_CSV_BYTES`) it is a 413, and past 10,000 records a 422 that
  stores nothing. Anything else is a 422 whose issues each carry the `row` they are on (the
  first row is 1), the first 100 of them, with how many there are in `total`. The Rust
  service answers every file with the same bytes. A file taken in is put on record as one
  create, with no key and the number it stored (`created`). The OpenAPI description of a
  create has a `text/csv` body beside the JSON one, and its 201, 400 and 422 the file's
  answers.

  The client has `createFromCsv(csv)`: it sends `text/csv; charset=utf-8` and replies `ok`
  with `created`, `invalid` with `issues` and `total`, `malformed` with `row`, `too_large`,
  or what `create` is refused with by who may call it. The list page has no Import button
  yet. Created projects test that the file every list is answered as goes back in, the server's
  columns taken out, as it was,
  and that a file with one bad row stores nothing and names that row, in memory and on
  Postgres, in TypeScript and in Rust.

  What changes for code written against the generated output: a repository has `createAll`
  (Rust: `create_all`) where it has `create`, and the handlers have `createFromCsv` (Rust:
  `create_from_csv`) and an answer for a file taken in. A Location is now read off an answer
  that has one (`"location" in answer`) and not off a 201. The Rust `AuditEntry` has
  `created: Option<usize>`, so a project that writes an entry itself adds `created: None`. A
  resource can no longer be called `CsvCell`, `CsvRow` or `CsvReading`, which the handlers
  module now declares.

- d98be49: A list is also a CSV file. `GET /<plural>` with an `Accept` that names `text/csv` (in any
  case, with any parameters, and not with `q=0`) is answered with the same records as CSV:
  narrowed, sorted and refused by the same code, with `offset` as before and a `limit` of up
  to 10,000, which is also its default. Any other `Accept`, `*/*` among them, is answered
  JSON as before. The answer is `text/csv; charset=utf-8` with `Content-Disposition:
attachment; filename="<plural>.csv"` and the list's total in `X-Total-Count`, and every
  list answer now carries `Vary: Accept`. What serves a full-stack project's app hands
  `Accept` on to the service (`SENT_ON`, in `src/front.ts`), which it did not before: a
  project created earlier takes that with `formation upgrade`, or by adding `accept` to
  `API_FORWARD_HEADERS`, and until it does its Export button is answered JSON and says so.

  The file starts with a UTF-8 byte order mark, then a header row of the record's top-level
  fields, and every row ends with CR LF. Null or nothing is an empty cell and empty text is
  `""`. Numbers and true or false are written as the JSON writes them, and a group or a list
  is its JSON text. So is text in a field that may hold text or something else (one of
  several types, or of none that is said): it is written as JSON, in quotes, which is how a
  file taken in reads such a field. Text is quoted where it holds a quote, a comma or a line break, starts or
  ends with a space, or is empty. Text that starts with `=`, `+`, `-`, `@`, a tab or a
  carriage return has a `'` put before it and is quoted, so that a spreadsheet does not run
  it. So has text with quotes of its own before one of those (`'=1` is written `''=1`), so
  that taking one quote off a guarded cell gives back what was written. Hono, Express, Fastify and axum write the same bytes; the Rust service writes numbers
  as JavaScript does (`12`, not `12.0`). The OpenAPI description of a list's 200 has
  `text/csv` beside `application/json`, and its two headers.

  The client has `listCsv(query?)` beside `list`: it takes what `list` takes, sends
  `Accept: text/csv`, and replies `ok` with `csv`, `rows` and `total`, or the failures `list`
  has. The generated list page has an Export button beside New that asks for the list as it
  is narrowed and sorted, from its start and with no `limit`, and hands the browser the file
  to save. Where the file holds fewer records than the list has, the page says so with the
  numbers. Created projects test the CSV of every resource that can be listed, beside its
  JSON list, in memory and on Postgres, in TypeScript and in Rust.

  What changes for code written against the generated output: a handlers module's `list`
  takes `accept` (the request's `Accept`, or `undefined`) after the URL, and before `arrived`
  where reads are put on record; the Rust `handlers::list` takes `accept: Option<&str>` after
  the query. Its answer type has a variant for the file. A list page's hook returns
  `exportList` where the client can ask for CSV, and the binding's `can` has `export`. A resource
  can no longer be called `FORMULA` or `UNQUOTED`, which the handlers module now declares.

- 282c6c6: A save no longer undoes somebody else's. Every answer that is one record carries its version as
  an `ETag`, and a `PUT`, `PATCH` or `DELETE` sent with it as `If-Match` writes only over that
  version: 412 `{ "error": "changed" }` where the record was written to since. The version is a
  tag made of the record as answered and is stored nowhere, so no table gains a column. The
  generated client hands it over beside the record (`reply.version`) and takes it back as the last
  argument of `update`, `revise` and `remove`, which can now reply `changed`. A generated list page
  reads the record as its form opens and sends that version with the save. In TypeScript and in
  Rust, which answer alike. A write that names no version goes over whatever is there, as before.

  What changes for code written against the generated output: a repository's `remove` returns
  `{ kind: "removed" | "missing" | ... }` where it returned a boolean, and takes an optional
  function that is asked first (Rust gains `remove_if` beside `remove`); the handlers' `update`,
  `revise` and `remove` take the `If-Match` they were sent before `arrived`; `update` and `remove`
  on the client can reply `conflict` and `changed`, which an exhaustive `switch` has to handle;
  and `BigInt`, `TextEncoder`, `ATTEMPTS` and `CHANGED` are no longer names a resource can have.
  What serves a full-stack app hands `If-Match` on to the service by default.

### Patch Changes

- Updated dependencies [10609d3]
- Updated dependencies [d98be49]
- Updated dependencies [3f44c2d]
- Updated dependencies [79ac6ee]
- Updated dependencies [d090ff2]
- Updated dependencies [282c6c6]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/resource@0.3.0
  - @formationjs/server-kit@0.3.0

## 0.1.2

### Patch Changes

- Updated dependencies [607dc6f]
- Updated dependencies [dc3f418]
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
  - @formationjs/server-kit@0.2.0
  - @formationjs/resource@0.2.0

## 0.1.1

### Patch Changes

- @formationjs/resource@0.1.1
- @formationjs/server-kit@0.1.1

## 0.1.0

### Minor Changes

- 732f418: The first release. `formation generate` writes a typed React form from a Zod schema, a JSON
  Schema or an OpenAPI document, for zustand, formstand, react-hook-form or TanStack Form,
  with Material UI or shadcn/ui.
  `formation resource` writes an entity's server side: validator, repository contract with an
  in-memory and a Postgres implementation, routes for Hono or Express, a table, a typed
  fetch client, and an example record made from the schema that a project's tests write with.
  A list is narrowed by a query parameter named for a field (`?status=open`), to the records
  that hold exactly that value, alike in memory and in Postgres; a parameter that is not a
  filter is answered 422, and the client's `list` takes a typed `filter`.
  A list is put in order by `?sort=<field>`, or `?sort=-<field>` for the largest first: one
  field, ties by key, a record that holds nothing in it last, and the same order in memory
  and in Postgres; the client's `list` takes a typed `sort`.
  A list is narrowed to a range of a number or a date by `?<field>.from=` and
  `?<field>.to=`: both ends in the range, a record that holds nothing there in none, and the
  same records in memory and in Postgres; the client's `filter` takes the two ends.
  `PATCH` replaces the fields a body names and keeps the rest, and two sent to one record at
  the same moment are applied one after the other; the client has it as `revise`.
  `formation resource --api axum` writes the same resource in Rust, for axum, from a schema
  document: the same API, body for body, with a repository trait implemented in memory and,
  with `--db postgres`, on the same table with sqlx.
  `formation create`, `add` and `sync` make and maintain a whole project from a config file,
  in TypeScript or, with `--template rust-service`, as a Rust crate.
  A created service puts every attempt to change a record on record, as a line of JSON, and
  each entry says which request it was and where it came from, the same in TypeScript and in
  Rust: an id the service made (`request`, also the answer's `X-Request-Id`), the address at
  the other end of the connection (`peer`, never read from a header), and, kept apart as what
  a header said (`claimed`), an id something in front gave the request and the addresses its
  `X-Forwarded-For` ends with. That header is read from its end, where a proxy writes, and at
  most five are kept, each as it was written, so what a caller sends ahead of a proxy's
  address cannot take it off the record, whatever bytes it is. A list's entry says how many records it handed over.
  A created service encrypts what it sends its database whenever the database offers TLS,
  with a post-quantum key exchange (X25519MLKEM768) by default where both ends can.
  A created project has Kubernetes manifests (`deploy/kubernetes`): a kustomize base and
  an overlay for a cluster on one machine, deployed with four `kubectl` lines.
  On a cluster a server goes on answering for `DRAIN_SECONDS` after it is told to stop, so
  that a rollout refuses no request. Going back a version is the earlier tag deployed
  again: the earlier server starts on the later tables and says which migrations it does not
  hold. A PodDisruptionBudget keeps a machine being emptied from taking both servers at once,
  and no pod is handed a token for the cluster's API.
  It also has Terraform for AWS (`deploy/terraform/aws`: a VPC, EKS, RDS for PostgreSQL and
  ECR) and the overlay that deploys onto it (`deploy/kubernetes/aws`).
  `--template` also takes the directory of a template of your own (`./templates/api`): a
  `formation.template.json` beside a `base` directory and a directory per choice.
  `formation describe`, `--json` and `@formationjs/mcp` make all of it callable by a coding agent.
  `formation suggest` asks TypeSafe's Jev what a schema's names mean that its keywords do not
  say (a plural, a key, a stamp, a text that is several lines or a secret) and prints each as a
  flag to pass or a keyword to write. It is the one command that uses a network, it writes
  nothing, and no other command reads what it says.

### Patch Changes

- Updated dependencies [732f418]
  - @formationjs/resource@0.1.0
  - @formationjs/server-kit@0.1.0
