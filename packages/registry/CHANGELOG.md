# @formationjs/registry

## 0.4.2

### Patch Changes

- Updated dependencies [aa36c8f]
- Updated dependencies [9fb9ced]
- Updated dependencies [2d6f05a]
- Updated dependencies [0bb932b]
- Updated dependencies [f51710b]
- Updated dependencies [72814b8]
  - @formationjs/core@0.7.2

## 0.4.1

### Patch Changes

- 70e0977: What `add` and `upgrade` keep, and what a refusal says.

  - `formation add` of a schema the config has already changes the options its flags name and
    keeps the rest of the entry: its `plural`, `name`, `key`, `label` and `operations` too. A
    `plural` that was not given again used to be dropped, and the next migration dropped the
    table. The run says what it kept (`project/entry-kept`).
  - `formation upgrade` counts a conflict as settled only where the template's copy was deleted.
    In a clone the copy was never committed to, the conflict is open, and the copy is put back.
    Run the upgrade once more after deleting a copy, and commit what it writes, to have the
    conflict settled in every clone. One settled under 0.8.0 whose copy no commit has is asked
    about once more. A copy that still lies there is named by every run, also when
    the conflict is over or the template no longer has the file.
  - The text a merge starts from is found where only the commits of a merged branch have it, too.
  - A file the template dropped that could not be removed is tried again by the next upgrade.
  - A long value of `package.json` that changed at its end is shown where it changed.
  - `formation generate` says which fields it leaves out in a run that is refused, too.
  - A resource whose folder would be the migrations directory is refused, at its `plural`, and so
    is a migrations directory that is or holds the one the resources are written in. A project
    0.8.0 wrote so keeps its tables by moving its migrations and not by another `plural`, and the
    refusal says how.
  - A word under `server` that is not known is reported at its own key, such as `server.mcp`, and
    the message names keys of the config and no flags.
  - Where `add` refuses a new resource for a key it has no flag for, such as `records`, it says
    that nothing was written and gives the entry to write by hand.

- Updated dependencies [d646591]
- Updated dependencies [c881c62]
- Updated dependencies [d6001f3]
- Updated dependencies [70e0977]
  - @formationjs/core@0.7.1

## 0.4.0

### Minor Changes

- f5e13ee: `formation create --template fullstack --tests playwright` gives a project a browser's own run of its app. So do `--template rust-fullstack` and `--template rust-fullstack-single`. `npm create formation` hands the option on, and the MCP tool `create_project` takes it as `tests`.

  The project gains `playwright.config.ts`, the tests in `test/browser/`, `@playwright/test` as a dev dependency and `npm run test:e2e`. The run starts the service (records in memory) and the built app on ports of their own, and goes through every resource that has a page in Chromium: the list, a record made through the form with the resource's own example, read, moved where its state has moves, changed and removed, and one value the schema refuses, said beside its field. It does so in light, in dark and at a phone's width. On each page it stops at, nothing may run off the screen sideways, text has to stand out by at least 4.5 to 1, and every control has to have a name. The browser is a download made once: `npx playwright install chromium`.

  The three templates with an app take it. `service` and `rust-service` are refused as problem `usage`, with what does take it. With `--auth oidc` the run starts the development provider too and signs somebody in at the app's own button. It holds that nothing is shown before a sign-in or after a sign-out, and that somebody without the role for a move has no button for it and is refused it. With `--auth client-certificate` it stands in for the proxy, and no certificate is shown or checked. A project created without the option, or with `none`, is what it was. The choice is no key of `formation.config.json`: it is put on record in `.formation/manifest.json`, where `formation upgrade` reads it.

  In a Rust project the run is in `web/` and starts the program `cargo build` left. It never builds one, and says so and fails where there is none. In `rust-fullstack-single` that one program serves the app too. The app's package lists `@formationjs/cli` and `tsx` beside `@playwright/test`, and `formation upgrade` reads and moves formation's range there as it does in a TypeScript project's `package.json`.

  A template of your own can offer it: `tests` is a third option a manifest may list, beside `api` and `auth`, with a layer for each choice.

  In the registry `playwright` is available. `formation generate --tests` still takes nothing: `vitest` and `jest` are planned, and `playwright` is refused there with where to ask for it.

  `@formationjs/cli` exports `themeAs`, which is the theme module a project's config asks for as it would be written in another mode. The run draws the app with it. It exports `publishedOf` too, which says of a Rust project what a TypeScript one's app module publishes of itself: its resources, an example of each and who may do what.

- 380e774: `"data": "tanstack-query"` under `"web"` is taken: the generated pages of a project that sets it read and write through one cache for whoever is looking. `redux-toolkit` is still on the roadmap and is refused at `web.data`. A project with no `"data"` is written exactly as it was.

  Each resource gets `queries.ts` and the app gets `data.tsx` beside the module of pages. Every read a page makes goes through the cache: the list (its filters, sort and place are part of what an answer is kept under), a record, the record a form opens on, and another resource's records shown by name. Every write names every answer the pages keep as stale, so a second page that shows the same record or list asks again.

  A cache is one caller's. It is found by who is looking and by what the app sends requests with, and one found for somebody new is empty. A cache no page is drawn under is emptied, which is what signing out, a 401 and a new token come to in the `fullstack` app. An answer that arrives after the caller changed is dropped, and a read of your own that awaited it is answered `unreachable` with a `cause` that says so. So is a read whose question an `unauthenticated` reply to something else took out. What the cache held for a list is drawn only while the routes are asked: when they refuse, a page that was just opened is left with no rows, and one that was on screen with the rows the routes last answered it with. While a list draws rows the cache held, View, Edit and Remove on each row are disabled, until the routes answer: the table of such a project takes `held`, its page hands it, and both kits disable a row's buttons with it (`withheld` on the adapter's table). The routes are asked every time a page is shown or a read is made, whatever the computer's clock says: the hooks ask with `refetchOnMount: "always"` and a `staleTime` of negative infinity (the second is not in the library's documentation, and is what covers a hook that moves to another question while drawn), and a read through `use<Name>Reads` marks what is held invalid first. A reply of `unauthenticated` drops what is held, asks nothing, and leaves every page on the question it was reading, so the next write still reaches it. One answer held before it can still be drawn after it: one the routes are being asked again for, for a page on screen, at that moment. It goes when that reply comes, or when a write is stored after its page was left. Nothing is written to storage. What it cannot know is an app that sends as somebody else under the same `viewer` and the same `fetch`: the README says so under "One cache for the pages".

  The package is the project's to add, and no template lists it. A run that finds `@tanstack/react-query` missing from the project's `package.json` says the command that adds it, at `^5.108.9`, as a warning (`project/data-uninstalled`, a new code), on every run until it is listed.

  `client.listCsv` is not asked through the cache. A followed list tells it that what it holds is stale, and puts nothing in it.

- b94d2af: GraphQL beside Express and Fastify. `"graphql": "graph"` under `server` is now taken where `"api"` is `"express"` or `"fastify"` as well as `"hono"`, from 0.8.0: `formation sync` writes the same `schema.ts` and `graph.ts`, a `routes.ts` of the framework's own, and mounts it at `POST /graphql`. It is still refused beside Axum, and the refusal now names the three it is built beside.

  The three answer the same. One list of requests is sent to all of them and held to the same status, the same body to the byte, `Cache-Control: no-store`, `WWW-Authenticate` and the same entries on record. Under Express and Fastify the route reads the body off Node's request itself: as UTF-8, counted against the limit while it arrives. A `charset` in `Content-Type` and a `Content-Encoding` are not looked at, and no parser of the framework's reaches the body first. The route takes from each framework what it answered before a route was asked: Fastify's own 415 for a `Content-Type` that is no media type, and its second address with a slash after it; Express's finding the route in any case and with a slash after it, and its own answer to an OPTIONS.

  A request with two `Content-Type` lines is a 415 under all three, whatever the lines say: Node keeps the first of two and `@hono/node-server` hands on both, so left to each the same request was run under Express and Fastify and refused under Hono. A request line that gives the address whole (`POST http://host/graphql`) and one whose path ends at a `#` are answered as the path they name.

  What still differs is each framework's own: the words of a 404 and of a 500, `; charset=utf-8` after `application/json` under Express and Fastify, an `ETag` under Express, `/%67raphql`, which Express does not take for the address, and an address with a step that goes nowhere (`/./graphql`), which only what serves Hono works out. The list is not complete: a `Host` that is no host name is a 400 from `@hono/node-server` alone, and no test holds that. The Express route answers where the path it is mounted at ends in `/graphql`, and in an app that lists a body parser ahead of it, it uses what that parser left of a body sent as JSON. Text or bytes a parser left (`express.text()`, `express.raw()`) are read as UTF-8 and parsed by the route.

  A 422 for names a request does not have now says the first eight of them and then how many more, on Hono as well: `8 more not named here: only the first 8 names a request does not have are listed`, as an issue with an empty path. Every name said back, a body of 102,400 bytes of short names was answered with 1,027,952. An answer is now at most twice the names it says back and under 2,000 bytes more.

  Served by a server of your own, an Express or Fastify app should have the `closing` listener a created project's `src/listen.ts` takes from its `src/timeout.ts`. A body that is refused is let run out unread so that its answer can be read, and without that listener it is read and dropped for as long as the client sends it: until Node's `requestTimeout`, and with no limit on a Fastify instance that was given none. The generated comments say so.

  New in `@formationjs/api-express` and `@formationjs/api-fastify`: `emitGraphRoutes`, with the input the Hono one takes. New in `@formationjs/server-kit`: `GraphRoutesInput`, that input's type, and `nodeBodyOf` with `nodeBodyImport`, the lines that read a JSON body off Node's request, which Fastify's resource routes are written with as before. `@formationjs/api-hono` exports `GraphRoutesInput` from the kit. The registry lists `graph` beside `hono`, `express` and `fastify`. The schema of `formation.config.json` says so in the words under `graphql`.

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

- Updated dependencies [7e546f9]
- Updated dependencies [820c588]
- Updated dependencies [674ae71]
- Updated dependencies [cdd744f]
- Updated dependencies [0def977]
- Updated dependencies [380e774]
- Updated dependencies [aab3da7]
- Updated dependencies [3699f69]
- Updated dependencies [87b5862]
  - @formationjs/core@0.7.0

## 0.3.0

### Minor Changes

- decbf05: `"data"` under `"web"` in `formation.config.json` is a known key: what the generated pages keep answers in, one cache for a caller. Nothing can be asked for with it yet. The registry names two libraries, `tanstack-query` and `redux-toolkit`, and both are on its roadmap, so a config that names either is refused at `web.data` and nothing is written. A project with no `"data"` is written exactly as it was.

  What is behind the key is built: a module of hooks for each resource (`queries.ts`) that its two pages read and write through, a module beside the pages (`data.tsx`) that holds one cache for whoever is looking, and the pages drawn under it. None of it is reached from a config until a library is let through, and no package is installed.

  A client's adapter can now name the update's second method (`revised`), so that whatever has to know every method that writes can.

- 3d8b4cc: GraphQL, the first step: a project's resources as a GraphQL schema, as text. `graphSchemaOf` and `graphSchemaText` in `@formationjs/server-kit` make the schema document for a project's resources. It reads only: one record, a list with the filters, the sort and the cursor the routes give it, and the record a reference points at. Where a list has a cursor under some sorts and none under others, `next`, `after` and `sort` say which. Nothing serves it yet and nothing is installed for it.

  What GraphQL cannot say is left out and reported as a warning, never approximated: a field whose name is no GraphQL name, a value that may be one of several shapes, a file. A choice is an `enum` only where every option is a GraphQL name, and its plain type otherwise, with the options in its description. A whole number is `Int` only where its stated bounds fit 32 bits. Two resources whose names would meet in the schema are an error (`graphql/name-taken`).

  A list in the FormIR now says where its schema lets an item be null: `nullableItems` on a shape of kind `array`, set by the JSON Schema reader, which a Zod module is read through too (`z.array(z.string().nullable())`). Nothing generated before this changes for it. The GraphQL schema reads it, so that such a list is `[String]` and every other is `[String!]`.

  `formation.config.json` has a new key under `server`: `"graphql"`. It takes `"none"`, which is what leaving it out means, and a project that says it is written exactly the files it was. `"graph"` and `"subgraph"` are named in the registry as planned and are refused until they are built.

### Patch Changes

- Updated dependencies [acff0ec]
- Updated dependencies [82c2bc5]
- Updated dependencies [3d8b4cc]
- Updated dependencies [acff0ec]
- Updated dependencies [66d3be2]
- Updated dependencies [1db256a]
- Updated dependencies [acff0ec]
- Updated dependencies [cb44b84]
- Updated dependencies [aa8e72d]
- Updated dependencies [fc723ef]
- Updated dependencies [66d3be2]
  - @formationjs/core@0.6.0

## 0.2.3

### Patch Changes

- Updated dependencies [558199a]
  - @formationjs/core@0.5.1

## 0.2.2

### Patch Changes

- Updated dependencies [3eeb3ef]
  - @formationjs/core@0.5.0

## 0.2.1

### Patch Changes

- Updated dependencies [f63dfc9]
- Updated dependencies [d98be49]
- Updated dependencies [79ac6ee]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/core@0.4.0

## 0.2.0

### Minor Changes

- 05ea831: A web side for an API that is somebody else's. A `client` asked for with no `api` calls the
  routes the schema's own OpenAPI document describes, and the run writes the client, the forms
  and the pages, and no server. It finds a record's routes by what they answer with, pages by
  the API's own parameters, and says which operations it cannot call and why
  (`schema/no-routes`, `schema/route-passed-over`).

### Patch Changes

- Updated dependencies [e526a69]
- Updated dependencies [607dc6f]
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
- Updated dependencies [47bd65e]
  - @formationjs/core@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/core@0.2.0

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
  - @formationjs/core@0.1.0
