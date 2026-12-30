# @formationjs/mcp

## 0.5.2

### Patch Changes

- 72814b8: A schema file called by all it holds gives a resource that is one of them. `formation create --resources users.json`, for a schema with no `title`, called the resource `Users` and made that plural a second time: the table was `userses` and the project answered at `/userses`. It is now a `User`, at `/users`, and the run says the name is the file's in the singular. A schema with a `title` is named by it as before, and so is a file called by one thing (`status.json`, `delivery-address.json`).

  **What one of a list is called is right for more words.** A list field called `expenses` had the button "Add expens", and its items were an `Expens` in Rust and in GraphQL. The same went for `cases`, `purchases`, `responses`, `databases` and `sizes`: the "e" is the word's own, and was taken with the "s". `movies` gave a "Movy" and `ties` a "Ty". Words that are one thing and end in s are left as they are: an alias, a canvas, a lens, the news, a series.

  **In a project you have,** the next `sync` writes those names again where a list field has one of them: a label in a form, and the name of a nested type in a Rust service or a GraphQL schema. Code of your own that names such a type (`Expens`) has to follow. `formation dump` reads a table called `expenses` as an `Expense`.

  The `create_project` tool for an agent now says how a resource is named, and that the result says so under `project/resource-named`.

- Updated dependencies [ae2ef1c]
- Updated dependencies [aa36c8f]
- Updated dependencies [9fb9ced]
- Updated dependencies [aa36c8f]
- Updated dependencies [e641f18]
- Updated dependencies [9b09ad6]
- Updated dependencies [2d6f05a]
- Updated dependencies [0bb932b]
- Updated dependencies [f51710b]
- Updated dependencies [2529feb]
- Updated dependencies [aa36c8f]
- Updated dependencies [72814b8]
- Updated dependencies [67d4ddd]
- Updated dependencies [43fc638]
  - @formationjs/cli@0.8.2

## 0.5.1

### Patch Changes

- d8642d0: A template can no longer write outside the project it is used for. Two names did. A folder named `_.` is written as `..`, so its files went into the folder above the project. A folder named `_GIT` is the project's own repository on a disk that ignores case, so a file in `_GIT/hooks` was one git runs. `create` and `upgrade` wrote both, and `check-template` called the template sound. All three now refuse the template and write nothing, with the file's name. The same is asked of the paths in the template's config, and of names that Windows reads as another: `git~1`, `.git.`, `aux.ts`, a colon or a backslash in a name.

  **A template of your own with such a name in it is refused from this release.** `formation check-template` names each one.

  `formation upgrade` refuses a template that holds `formation.config.json` or anything under `.formation/`, as `create` does. It took the config like any file nobody had edited, and the sync it ends in went by it: files were written above the project where the config said so, and a schema it named that is a module was run. Such a file, and one the template's schemas generate, is now found by any spelling. `Formation.Config.json` and `src/App.ts` are the config and the app module on a disk that ignores case: `check-template` called the template sound, and `create` stopped halfway through writing the project.

  Three more things a template can hold had `formation upgrade` run a program of the template's choosing:

  - A `rust-toolchain.toml` that names a toolchain by its path says which `rustfmt` formation starts. A template that holds one is refused. A toolchain named by its channel is not.
  - A file called `HEAD`, with three more beside it, makes a folder a repository to git, and a `git status` runs what the `config` there names. An upgrade asks for the status, in a dry run too. A template that holds a `HEAD` is refused, and an upgrade has git take no folder for a repository that has no `.git`.
  - A Zod schema that the project's own config lists is run to be read. One the template has changed now stays as it was, with the template's version in `.formation/upgrade/`. It was read ahead from the folder for temporary files, in a dry run too. There it found no `zod`, and the upgrade was refused with `Cannot find module 'zod'`, or it found one that somebody else on the machine had left, and ran it.

  A file of a template with a NUL character in it is no longer taken for text: a program has them.

  `formation check-template` no longer looks for a formatter's configuration in the folder for temporary files, and neither does a run that finds out why `rustfmt` refused a file. On a machine with several users it is a folder they all write in, and what one of them had left there was run by the next to check a template.

  A link among a template's option folders is refused, as a link in a layer was. `auth` linked to a folder somewhere else on the machine had what is there copied into the project, also through the MCP server, and a dry run gave the text back.

  In a `fullstack` project with `"mcp": "tools"`, a page can no longer call the tools through what serves the app. The tools refuse a request that carries `Origin` or `Sec-Fetch-Site`, and `src/front.ts` hands neither on, so a page of the app's own origin was answered at `/api/mcp`. The front now answers the 403 itself. **A project made before this keeps its `src/front.ts` until `formation upgrade` brings the new one.**

  A resource called Asset has its records at `/assets/<key>`, which is also the folder the build keeps its files in, and what serves the built app answered such an address 404 on a reload or from a link. A browser that visits an address there is now given the app. A script or a picture that is missing is still 404.

  The MCP server formats with the Prettier configuration there is at each run. It kept the one it first found, so files written after a `.prettierrc` was added were laid out the old way, and the next sync took them for edited. A configuration that is a module is still read once.

  An argument of the wrong kind, or a required one left out, is answered by an MCP tool as every other failure is, with `"problem": "usage"` and what is wrong with it. It was a bare text beginning `MCP error -32602`.

  The documents now say that a formatter's settings are looked for above the MCP server's directory too, and which of them are run: a Prettier configuration that is a module, and the `rustfmt` a `rust-toolchain.toml` names. The `create_project` tool no longer says that `rust-fullstack-single` takes no `auth`: it takes all three.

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
- Updated dependencies [b65d1e4]
- Updated dependencies [d8642d0]
- Updated dependencies [c881c62]
- Updated dependencies [d6001f3]
- Updated dependencies [06f2c71]
- Updated dependencies [70e0977]
  - @formationjs/cli@0.8.1

## 0.5.0

### Minor Changes

- f5e13ee: `formation create --template fullstack --tests playwright` gives a project a browser's own run of its app. So do `--template rust-fullstack` and `--template rust-fullstack-single`. `npm create formation` hands the option on, and the MCP tool `create_project` takes it as `tests`.

  The project gains `playwright.config.ts`, the tests in `test/browser/`, `@playwright/test` as a dev dependency and `npm run test:e2e`. The run starts the service (records in memory) and the built app on ports of their own, and goes through every resource that has a page in Chromium: the list, a record made through the form with the resource's own example, read, moved where its state has moves, changed and removed, and one value the schema refuses, said beside its field. It does so in light, in dark and at a phone's width. On each page it stops at, nothing may run off the screen sideways, text has to stand out by at least 4.5 to 1, and every control has to have a name. The browser is a download made once: `npx playwright install chromium`.

  The three templates with an app take it. `service` and `rust-service` are refused as problem `usage`, with what does take it. With `--auth oidc` the run starts the development provider too and signs somebody in at the app's own button. It holds that nothing is shown before a sign-in or after a sign-out, and that somebody without the role for a move has no button for it and is refused it. With `--auth client-certificate` it stands in for the proxy, and no certificate is shown or checked. A project created without the option, or with `none`, is what it was. The choice is no key of `formation.config.json`: it is put on record in `.formation/manifest.json`, where `formation upgrade` reads it.

  In a Rust project the run is in `web/` and starts the program `cargo build` left. It never builds one, and says so and fails where there is none. In `rust-fullstack-single` that one program serves the app too. The app's package lists `@formationjs/cli` and `tsx` beside `@playwright/test`, and `formation upgrade` reads and moves formation's range there as it does in a TypeScript project's `package.json`.

  A template of your own can offer it: `tests` is a third option a manifest may list, beside `api` and `auth`, with a layer for each choice.

  In the registry `playwright` is available. `formation generate --tests` still takes nothing: `vitest` and `jest` are planned, and `playwright` is refused there with where to ask for it.

  `@formationjs/cli` exports `themeAs`, which is the theme module a project's config asks for as it would be written in another mode. The run draws the app with it. It exports `publishedOf` too, which says of a Rust project what a TypeScript one's app module publishes of itself: its resources, an example of each and who may do what.

- cdd744f: `formation create --template fullstack --ui shadcn` gives a project whose app is drawn with shadcn/ui on Tailwind 4. `rust-fullstack` and `rust-fullstack-single` take it too. `npm create formation` hands the option on, and the MCP tool `create_project` takes it as `ui`. `mui` is the default, and a project created without the option is what it was.

  The project has the kit's components in `src/components/ui`, its variables for light and dark in `src/web/styles.css`, `components.json`, the `@` alias, and a frame of its own. It has no package of MUI's or Emotion's. The policy the app is served under is unchanged, with nothing unsafe in it.

  `theme` under `web` works with `"ui": "shadcn"`. `sync` writes `theme.ts` beside the module of pages, which exports `applyTheme`: it sets the kit's `dark` class and CSS variables on the page's root element, for `mode`, `primary`, `radius`, `density` and `font`. A `primary` that cannot be seen on a page fills a button as the nearest colour that can, in light and in dark. `secondary` changes nothing there, and a run says so with a new diagnostic, `project/theme-unused`. The key was refused with shadcn before.

  What is generated for shadcn/ui has changed, and the next `sync` writes it again. It had been typechecked and tested without its styles, and was looked at in a browser for the first time: a table's words wrap, a column of paragraphs keeps a readable width, the filters stand two to a row on a phone, links are underlined, and a form in a dialog fits the window. A form's dialog opens with the focus on itself and not in its first field: leaving that field marked it as missing, which moved the form under the pointer, and the first press on a switch or on Cancel was lost.

  A run in a project drawn with shadcn/ui ends with the `npx shadcn@latest add` line for the components that are not there yet, and with none where they all are. It named every component the project imports before.

  The kit a project was created with is put on record where it is not MUI, and `upgrade` goes by the record and not by `"ui"` in the config. A project made with MUI whose config names shadcn by now keeps its frame, its stylesheet and its packages, and the run says so.

  A template of your own can offer it: `ui` is an option a manifest may list, with a layer for each choice. A layer may also be for two choices at once (`ui/shadcn+client-certificate/`), laid after the layer it is named for first. A template's files may use `{{ui}}`, what draws the app as a person names it.

- 0def977: The first hour of a new project takes less by hand.

  - `formation create my-chat --resources thread.json,message.json` begins a project with schemas you have, in place of `task`. Each is a JSON Schema or OpenAPI document of one resource. They are copied into `schemas/`, listed in `formation.config.json` in the order given, and the first migration makes their tables. One that points at another (`x-formation-references`) may come before or after it. All five templates take it, `npm create formation` hands it on, and the MCP tool `create_project` takes `resources`. Refused before anything is written, as `project/resources-unusable`: a file that is not there, a Zod module, two of one name, a document of several schemas, and a template of your own. Left out, a project is what it was. `formation upgrade` reads what a project began with from `.formation/manifest.json` and brings no task into it.
  - `"follow": true` takes no line by hand in a project created from here on. `createApp` of a TypeScript API takes `leaving`, the signal that closes the streams of followed lists, whether or not a list is followed, and a new project's `src/server.ts` passes it and gives it first when it stops. A project created earlier keeps its file, and `project/follow-unclosed` still gives it the lines.
  - A generated list page narrows its list by the record a field points at: the combobox the form has, over the table, by that record's label. It is in a module of its own beside the page, `<Name>ListPick.tsx`, under MUI and shadcn/ui, asking the client itself or through the cache. A key that is a uuid has no control where there is nothing to pick from (the page is not handed `related`, the list is refused, or there are over 200 records with a label that cannot be searched). One that is text or a number has the box it had.
  - Under shadcn/ui the list of the form's combobox stands under its box in a form drawn on a page too. Only in a dialog did it: elsewhere it was moved to the edge of the window.
  - What a run prints on a terminal counts the files that are as they were in place of listing them, and ends with what it warns of and then what it refuses. `--verbose` lists every file. `--json` is as it was.

  For anyone with a UI adapter of their own: a filter in `ListPageSite` gains an optional `pick`, and `UiAdapter` a `listPick`, which it has to have: the module that draws the combobox, asked for only where a list is narrowed by such a field.

- 319e29b: `formation create` takes `--data <id>` and `--graphql <id>`, so a project can have a cache for its pages or a graph beside its routes from its first run. `npm create formation` hands both on, and the MCP tool `create_project` takes them as `data` and `graphql`.

  Each writes its key into `formation.config.json` (`"data"` under `"web"`, `"graphql"` under `"server"`), lists the package the generated files import in the project's `package.json`, and writes those files in the same run. Nothing is left to add by hand: the project's next `formation sync` writes nothing and asks for no package. A test holds that for each template with a web app, and for each template and API a graph is built beside. Four such projects are kept as examples, and formation's own checks compile each and run its tests: `service` with `--graphql graph` on Hono (with `--auth oidc`), on Express and on Fastify, and `fullstack` with `--data tanstack-query` on Hono with `--auth oidc`. The range a package is listed at is the one `formation sync` names to a project that set the key by hand: `@tanstack/react-query` at `^5.108.9`, beside React in the `package.json` nearest the module of pages (`web/package.json` in a Rust project), and `graphql` at `^16.15.0` among the root's dependencies. A package the template lists already is left at the template's range.

  `--data` goes with every template that has a web app: `fullstack`, `rust-fullstack`, `rust-fullstack-single`, and one of your own whose config has `web`. Neither is an option of a template, and neither needs a layer.

  What cannot be made is refused before anything is written, as problem `usage`, and the message says what to give instead: `--data` with a template that has no web app (it names the ones that have), `--graphql` beside an API the graph is not built for (the registry's own refusal) or in a template whose config names no `app`, and an id that is not known (it lists the ids). `--dry-run` reports the same. `none` is taken for both: it is what leaving the option out means, and it takes out a key the template's own config sets. `formation describe` lists the ids under `create --data` and `create --graphql`.

  `create` puts on record, in the template's entry of `.formation/manifest.json` (`keys`), which of the two keys it wrote the config with. `formation upgrade` reads the template with those keys, so the package stays listed after one, and the command it prints for making the first files again carries the options that were given and no others. It does not go by the config as it is now. A key set by hand in a project that exists, with its package installed by hand, is the project's: an upgrade leaves that package at the range and in the list it was put, and its command has no option for it. A project created by 0.7.0 or earlier has no such record, so an upgrade lists neither package and prints neither option. `formation check-template` checks a template whose config sets either key with the package listed as `create` would list it. Where a template has no `package.json` to list a package in, the create warns with the package and its range (`project/data-uninstalled`, `graphql/package-missing`).

  A project that exists already is as it was: set the key in the config, run `formation sync`, and run the install command its warning gives.

  The web tests the full-stack templates write (`test/web.test.tsx`, and `web/test/web.test.tsx` in a Rust project) hold a cache to whose it is, where the config names one: it is emptied when the app stops drawing pages for somebody, it is not drawn for the next person, and it is dropped when the routes stop knowing who is asking. They do not run in a project with no `"data"`.

- 7744cc2: Three things a trial by somebody new to formation left open.

  **Every tool of the MCP server refuses an argument it does not have**, before it runs or writes anything. It was dropped, and the tool ran without it: `create_project` with `dryRun: true` wrote the project and answered ok. The refusal is a result with problem `usage`, and it names the argument, lists the ones the tool has, and says which was likely meant (`write` for `dryRun`, and the near one for a misspelling). The schemas the server lists say `additionalProperties: false`.

  **A conflict that was settled is not reported again by `formation upgrade`.** Where a file changed on both sides, the run puts the template's text in `.formation/upgrade/` and asks for that copy to be deleted once it is dealt with. The next upgrade then said the same and put the copy back, every time. Now a copy that is gone settles it. The next run says so once, and the file is not spoken of until the template changes it again. That change is then merged from the text that was shown, so that only what is new in it can conflict. While the copy is there it is still said, and so is a conflict in a project whose git ignores the copies and not the record of them, since a clone has no copy there whether or not anybody read it. The text that was shown is kept in `.formation/merged-from.json`: commit it. A conflict an earlier version reported is said once more before it can be settled.

  **`formation create --dry-run` no longer prints what to do next.** There is no project to do it in. `next` is absent from the `--json` document of such a run too, and from one that was refused.

- 87b5862: Tools for an agent, a resource at a time: a project on Hono can have its own MCP endpoint at `POST /mcp`, beside its routes. Set `"mcp": "tools"` under `server` in `formation.config.json` and run `formation sync`: it writes `tools.ts` and `routes.ts` in an `mcp` folder beside the app module, and the app mounts the route. A new project is created with it by `formation create --mcp tools`. No package is added, to a created project or anywhere: the protocol is spoken by hand in the generated module. The key needs `"api": "hono"` and an `app` module. It is refused beside Express, Fastify and Axum, where it is not built. With `"none"`, or nothing, every generated file is what it was. This is the created service's endpoint, for an agent that works with its records, and is not formation's own MCP server.

  There is one tool for each of list, read and create that a resource has, named by the resource's path with hyphens as underscores (`purchase_orders_list`), and none that replaces, deletes or imports. A create's `inputSchema` is `z.toJSONSchema` of the validator its handler holds a body to, a read's is the key by its own name, and a list's is the parameters its route has, by their own names and with the route's limits. A list and a read say `readOnlyHint: true`. A create says it is not read-only, not destructive and not idempotent.

  A tool decides nothing. Every call asks the generated handler its route asks, with the caller the app's `identify` finds from the request's headers, so `access`, `records`, validation and `audit` hold as they do on the routes. What the handler answered is `structuredContent` and one text block of the same JSON. What it refused is the same with `isError: true` and the route's own body, on HTTP 200, with the route's `WWW-Authenticate` where the caller could not be identified. A tool there is none of, or arguments that are not an object, is the protocol's `-32602`: no handler is asked, so such a request leaves no entry on record, and nor does a body that was not read. A handler that fails is the routes' 500, with nothing of the failure in the answer.

  The transport is Streamable HTTP with nothing kept between requests: one JSON-RPC message to a POST sent as `application/json`, one JSON answer, 202 for a notification. No session id and no stream: a GET or a DELETE is 405 with `Allow: POST`. A batch is refused. The methods answered are `initialize`, `ping`, `tools/list` and `tools/call`, and every other is `-32601`. The versions spoken are `2025-11-25` and `2025-06-18`: a client that speaks nothing newer than `2025-03-26` cannot connect. An id is text or a whole number a double holds exactly.

  A body is read to the routes' limit and only where the request says it is JSON. A list answers a page of the route's size at the most, and a key over 16,384 characters names nothing. A request that carries `Origin` or `Sec-Fetch-Site` is refused with 403 before its body is read: a browser writes those, no page is a client of this endpoint, and it is what stands against DNS rebinding, which the rule a project listens with does not (it lets the service's own origin through). So a client that runs in a web page cannot call the endpoint. What a tool returns is the content of records, which an agent must treat as data and never as instructions: the endpoint tells a client so in `instructions`, and nothing can make an agent heed it. `tools/list` is answered to anyone who reaches the endpoint.

  `formation create` takes `--mcp <id>` (`none`, `tools`) as it takes `--graphql`: the key is written into the config, the two modules are written in the same run, the choice is put on record in `.formation/manifest.json` (`keys`) and is in the command `formation upgrade` prints for making the first files again. `npm create formation` hands the option on, the MCP tool `create_project` takes it as `mcp`, and `formation describe` lists the ids under `create --mcp`. The config's JSON Schema has the key.

  New in `@formationjs/server-kit`: `emitTools`, `toolsOf`, `toolName`, `toolProblems`, `toolsIdentify`, `toolsRecord`, `TOOL_OPERATIONS`, `TOOL_PROTOCOL_VERSIONS`, `TOOL_LIMITS`, the names of the modules, `listParameters` (a list's parameters, which the OpenAPI document and a list's tool are both written from), and `tools` among the options an app module is written with (`AppOptions`). New in `@formationjs/api-hono`: `emitToolRoutes`. New in `@formationjs/registry`: `agentSurfaces` and `agentSurfaceIds`, and `mcp` in what `resolveServer` takes and gives. New in `@formationjs/project`: `mcp` under `server` in a config. Two new errors for a project whose tools could not be named: `mcp/name-taken`, which no config formation accepts today comes to, and `mcp/name-unusable`, for a resource whose path is too long to be a tool's name (over 121 characters, for one with a create).

  Not built: tools that replace, delete or import, `outputSchema`, Express, Fastify and Rust, MCP's authorization, sessions and streams, and the rest of the protocol. A record a tool created reaches the followers of a followed list at the list's next turn, and not early.

### Patch Changes

- 674ae71: A record's state, and the moves between its words, from 0.8.0, with a TypeScript API. The page's buttons are a change of their own, beside this one.

  `"x-formation-moves"` on a top-level field that is a closed set of text with a default says which word may follow which: `{ "draft": ["submitted"], "submitted": ["approved", "rejected"], "rejected": ["draft"] }`, in JSON Schema and OpenAPI, or the same key in a Zod `.meta()`. A word with no entry or an empty list has no move out of it. Staying is always allowed and never listed. The default is the word a record starts as.

  What the routes then hold, whether or not the project asks who is calling:

  - A create stores the word a record starts as. One that names another word is a 422 with one issue at the field (`A new record starts as "draft"`): from a body, from each row of a CSV file, and from an agent's tool.
  - A `PUT` and a `PATCH` change the word only by a listed move. Any other is a 409, `{ "error": "not_a_move", "field", "from", "moves" }`: the word the record holds and the words the schema lists after it, whoever asks. A stored word the schema does not know has no moves.
  - Where a resource has moves, a `PUT` is always shown the stored record, with `If-Match` or without: no replace goes by a key alone. A `PUT` that leaves the field out asks for its default, which is a move like any other. A `PATCH` that leaves it out does not change it.
  - A `PATCH` asks, inside the change a repository is handed and in order: whose the record is, the version, the body, the move, what storage could not hold. A `PUT` checks its body and what storage could not hold before it asks for the record, as before, and inside the change asks whose the record is, the version and the move. A caller the record is not theirs to change, or whose version is stale, learns nothing from a 409. A write that loses a race is asked again.

  Who may make a move is the config's: `"moves"` on a resource's entry, `{ "approved": ["approver"] }`, a grant by the word moved to, asked besides the update's and only of a move that is listed. A refusal is a 401 or a 403. The roles named count among the project's `roles`. `formation add --like` copies the key.

  Refused, with nothing written: `resource/moves-unusable` at the field, for a field that is not a closed set of text, may be null, has no default among its words, is read-only, nested in an object or filled with who is calling, for a key or a listed word that is not one of the field's, for a word that lists itself or lists one twice, and for a second field with the keyword (the keyword on a list's items, on one alternative of several or on the schema itself is `schema/keyword-unusable`, and a closed set of words named as the key is `resource/key-unusable`); `project/moves-unusable` at the grant, with no `auth`, on a resource with no such field or no `update`, for a word no move leads to, and for a grant that asks who is calling where `update` is open to `"anyone"`. The Rust API refuses a resource with the keyword (`emit/capability-unsupported`).

  The client's `update` and `revise` gain `forbidden` where a move asks a list of roles, and the reply `{ kind: "not_a_move", field, from, moves }`, read narrowly from the 409's body: anything that is not exactly that, for that field, with that field's words, is `conflict` as before. `outcomeOf` says one sentence for it. The OpenAPI document describes both bodies of the 409. The app module exports `moves` where some resource has one, and a created project's `test/app.test.ts` is made of it.

  A resource with no such field is generated as the files it was, byte for byte, in every emitter.

  Two readings changed on the way. A Zod field's default is now what the validator makes of a missing value, and not what `.catch()` falls back to: under `.default("draft").catch("void")` it was read as `void`, which would have been the word a record starts as, and is the word a form opened on. And a keyword of formation's own said of the schema itself (`x-formation-references`, `x-formation-caller`, `x-formation-moves`) is refused for that, with advice to put it on the field, where the message spoke of a list.

  New in `@formationjs/core`: the type `FieldMove`, `moves` on a `FieldNode`, and the two diagnostic codes. New in `@formationjs/resource`: `Moves` and `moves` on a `Resource`, `movesFrom`, `movedTo`, `readMoves`, `resolveMoves`, `moveGrant`, and the types `MoveRules`, `MoveGrants`, `MovesReading` and `ResolvedMoves`. `rolesNamed` takes the grants on moves as a second argument. Changed in `@formationjs/server-kit`: `replaces(kept, resource)` takes the resource, and is false where it has moves; `Guard` and `Mounted` gain `moves`; `inComment` is exported, which writes a schema's text so that it cannot end the generated comment it is shown in. `ResourceEntry` in `@formationjs/project` gains `moves`, and the schema of `formation.config.json` has the key.

  Not closed: the moves hold one field, so whoever may update a record may change its other fields in any state; a grant is by the word moved to and not by the pair; one field with moves a resource.

- 3699f69: What the tool says, where it said something untrue or unclear. Found by reading the docs site against the release.

  - `formation describe --json` is taken, and prints the same document. It was refused as an unknown option, by the one command an agent is sent to for the flags.
  - `--help` or `--version` beside `--json` is answered with the code `run/answered-in-text`. It had `stack/unknown-option`, the code of a misspelt flag.
  - A JSON Schema that describes an object with a property named `openapi` or `swagger` is no longer taken for an OpenAPI document. Only the top of a document is asked. The command printed for running the same thing again said `--schema openapi`.
  - `formation generate` refusing over an edited file names `--diff` before `--force`, and says that `--force` discards the lines and where code of your own goes. It offered `--force` alone.
  - Help: a flag that takes a list no longer ends `(default: [])`, which under `--operations` read as no operations. `--without` lists `layout.detailsBlank`, and its list is written from the code's. `--tests` names its runners and says none is built. `--select`, `--like`, `--diff` and `adopt --out` are reworded.
  - The MCP server's description of `sync_project` no longer says that no template creates a front end for a Rust service: two do.
  - A created project's README says `generated` for a resource's folder, where it said `generated, then you`. And it no longer says the service stops taking a token that was revoked: the service checks a token itself, so one already issued is taken until it runs out.
  - The comment on an audit entry's status says a 500 leaves it unknown whether anything changed. Two generated comments lose an em dash, and the note where a field has no control says its value is "held by the form", since three of the four state libraries write no store.

- Updated dependencies [f5e13ee]
- Updated dependencies [7e546f9]
- Updated dependencies [9bc999f]
- Updated dependencies [820c588]
- Updated dependencies [674ae71]
- Updated dependencies [7e096f2]
- Updated dependencies [cdd744f]
- Updated dependencies [0def977]
- Updated dependencies [319e29b]
- Updated dependencies [380e774]
- Updated dependencies [b94d2af]
- Updated dependencies [aab3da7]
- Updated dependencies [7744cc2]
- Updated dependencies [89e2779]
- Updated dependencies [3699f69]
- Updated dependencies [acbc9bd]
- Updated dependencies [87b5862]
  - @formationjs/cli@0.8.0

## 0.4.0

### Minor Changes

- acff0ec: `formation add <schema> --like <resource>`: the new resource gets the other one's label, operations, access, records, follow and layout. The run writes out the rules it copied. A `wake` beside `follow` is never copied: that a list's writes may show is chosen for one list. A part that names a field the new schema does not have is refused in a sentence, and `--without layout.form` leaves one out. The MCP server's `add_resource` takes `like` and `without`.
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

- cb44b84: A resource can say which of its records a caller is given, and not only who may ask.

  `access` knows a caller and an operation and nothing of the record, so "only its author"
  and "the members of its thread" could not be written. Two things are new for that, read
  and held against the schemas at `formation sync` and kept by what is generated for a
  TypeScript API (Hono, Express, Fastify), in memory and in Postgres.

  A keyword for a schema: `"x-formation-caller": "creator"` on a field says the server writes
  into it who created the record. The field is one of the record's own, required, read-only
  and plain text (`"type": "string", "readOnly": true`; `z.string().readonly()` with
  `.meta({ "x-formation-caller": "creator" })` in Zod), in a project that identifies its
  callers, on a resource whose `create` is not open to `"anyone"`. Anything else is refused
  (`resource/caller-unusable`), and any other word in the keyword is refused as an unusable
  keyword is.

  A key for a resource's entry in `formation.config.json`, beside `access`:

  ```json
  {
    "schema": "schemas/message.json",
    "access": { "read": "signed-in", "write": "signed-in" },
    "records": { "read": "threadId", "write": "author" }
  }
  ```

  `read` is which records a caller sees, and `write` which they may change (`update` and
  `delete` apart, where they differ). Each is `"all"`, or the name of one field of the
  record: one the server fills with who created it, a required list of text that names the
  callers it is for, or, for `read` only and one step only, a field a client writes that
  points at another record (`x-formation-references`), which gives the record to whoever is
  given that one.
  `records` only narrows what `access` opens. A caller is known by their subject and nothing
  else.

  What a service generated with it answers:

  - A record that is not a caller's to read is a record there is not. It is in no list, on
    no page after a cursor, in no total and in no CSV, whatever the list is narrowed or
    ordered by, and a read, a replace, a revise and a delete of it are the `404` of a key
    nobody has, in the same words and whatever `If-Match` they carry. Never a `403`.
  - A write that names such a record, in a field that points at one, is the `422` of a write
    that names nothing, one record at a time or in a file. A replace or a revise that leaves
    such a field as the record has it is not asked about it again: a caller who has lost
    sight of what a record of theirs points at can still change the rest of it.
  - A record a caller is given and may not change is a `403`, or the `404` where `access`
    would not have let them read it.
  - A create writes its caller into the field marked for it, whatever the body says, and
    puts them in the list `read` names where the body did not (a `422` at that field if
    that is more than the list may hold).
  - A replace or a revise that would take its writer out of the list `read` names, or point
    a record whose `read` goes through another at a different one, is a `422` at that field.
  - A caller whose subject storage would not hand back as it is (empty, over 512
    characters, with U+0000 or half a surrogate pair in it, or beginning with U+FEFF, which
    the embedded Postgres reads as the mark of a byte order and leaves out) is a `403`
    wherever a rule would look for them.

  How it is kept. A repository method that reads or writes a record takes the caller's
  subject first, and the repository of a resource with a rule has no `update`: every write
  is a `revise`, which is shown the record as it is held. Where a rule says whose a record
  is to delete, `remove` takes `parting` as a required argument, and `removed` carries the
  `leave` that `parting` answered with (`<Name>Leave`, a type only the handlers make a
  value of). A repository of a project's own whose remove answers `removed` and never
  asked has nothing to answer with, and does not compile; one that calls `parting` passes
  on `parted.leave`. That is all the compiler holds: asking about the record as it is
  held, before anything is deleted, deleting only the version shown, deleting nothing
  where the answer is anything but `removed`, and answering with the leave given for that
  record remain the repository's to get right. In Postgres the rule is a clause
  of every statement over the resource's rows, the count and the writes included, with the
  subject in a parameter of its own; in memory it is the same test, and a field that names
  a record not every caller is given asks the repository that holds that record
  (`seen`, wired by the app module). The app module publishes the rules as the config spells
  them (`records`), the OpenAPI document says of a `404` that it is one answer for a record
  that is not the caller's and one there is not, and the generated client can reply
  `forbidden` from each method that has to know who is calling: every method where `read`
  is not `"all"`, and otherwise a create that signs its caller, a create or an update
  where a field a client writes points at a hidden record, and an update or a delete with
  a rule of its own (so not a list or a read under `"read": "all"`). A resource with no `records`,
  or with `"all"` said for each, and no field marked for the caller is generated as it was,
  byte for byte; a project's `src/app.ts` gains the `records` export, empty.

  A created project's tests hold it, for every resource with a rule that a record can be
  created in through the API: two callers and a record that is one's, with each answer the
  other gets held equal to the answer for a record that does not exist; and where an update
  and a delete go by different rules, a caller who passes one of the two, where one can be
  found, held to exactly that one. A resource with a rule that is only listed and read, or
  that publishes no example, is asked nothing, and the run counts it as skipped, naming it
  under `vitest run --reporter verbose`: green tests say nothing of its records. A resource
  keyed by a field its client writes is asked less, and skipped by name the same way: its
  example is one record, so the two cases that make several are left out (the two rules
  told apart, and who a record says made it). They are in `test/app.test.ts`, which `sync` does not
  rewrite: a project created earlier gets the rules kept and not these tests of them, until
  that file is brought up to a newly created project's.

  What stops a sync, each with `project/records-unusable` at the rule it is about: `records`
  in a project with no `auth`; `read`, or a rule for a write the resource has, left unsaid;
  a field that is not there, is nested, may be blank or is none of the three kinds; text a
  client sends; a list or a reference that is read-only (no request fills it); a list whose
  items' own rules would refuse some caller's name; `"all"` in a resource with a field of
  that name a rule could have meant; a write rule that goes through another record; a
  `read` that goes through to records that are everybody's, through two records, or to a
  resource whose own rule is refused; a rule over an operation open to `"anyone"`, and a
  create or an update open to `"anyone"` where a field a client writes points at hidden
  records (a read-only one does not count: no caller names a record in it); records that
  are not everybody's under a key a client chooses or a whole-number key; a resource that
  points at such records and states no `records` of its own (the sentence offers the field
  as `read` only where the field can be the rule; `access` is held after); and `access` that is wider than the hidden
  records it reaches. Whether a caller is given the record a field points at is asked of
  that record's `records` and never of its `access`, so reading, listing or deleting a
  resource whose `read` goes through another, and creating or updating one whose field
  names a hidden record, have to be open to nobody that reading the other is not open to.
  Where the resource reached has no `read` and no `list` at all, nothing says who may be
  told of one of its records, and that is refused too.

  What it warns of, with the same code: a field that holds the key of a hidden record and
  is not what `read` goes through. Whoever is given the record is shown that key (under
  `"read": "all"`, every caller), and so learns that a record with it is there.

  What it does not do: keep a record a caller is given from showing the keys it holds, of
  records they are not given too; hand out copies from the in-memory repository, which
  gives the record it holds; tell two issuers that vouch for one subject apart; say anything to a
  cache (no `Cache-Control`); hold a hidden record and a missing one to the same time to
  answer; or keep a delete of a record others point at from saying what points (`409`).
  `"api": "axum"` refuses both the key and the keyword, in a sentence, until the Rust output
  keeps them.

  The JSON Schema of `formation.config.json` describes the new key.

  Five more names are refused for a resource (`resource/name-reserved`), since the generated
  modules now mean something by them: `RecordRule`, `ReturnType`, `SEEN`, `TAKEN`, and
  `Reflect`, which a schema with a field named as something every object inherits already
  leaned on.

### Patch Changes

- 2d28ede: A list can be followed from a Rust API: `"follow": true` on a resource entry, under
  `"api": "axum"`.

  ```json
  { "schema": "schemas/message.json", "follow": true }
  ```

  It is the stream the TypeScript frameworks send. The list's own address answers
  `Accept: text/event-stream` with the records it has, then each new one, in the same bytes,
  with the same limits: 200 streams of a resource, 6 of a caller, four statements at a time,
  15 minutes a connection, and 200,000 sent records remembered between all the connections
  of a process. Every turn asks again who is calling and whether they may list,
  and reads the list's own statement on from a place, as that caller. It asks once more when
  the records have come, before any is put on record or sent, since the statement waits for
  as long as the process is busy. Where reads are put on
  record, a batch is put on record before it is sent, and the connection is cut where it
  cannot be. `examples/golden-rust` tells the Rust handlers the stories the TypeScript ones
  are told and holds the two answers chunk for chunk.

  The Rust server keeps to its turns. No write wakes a list there yet, so a new record is sent
  within about two seconds. `"wake": "never"` says what is already so. `"wake": "shows-writes"`
  is refused under `"api": "axum"`, in a sentence, and so is a followed list whose entry has
  `"records"`, as every Rust resource with them is. The client written beside Rust routes
  promises the two seconds and nothing sooner. When the Rust server gets the wake, a list that
  says only `"follow": true` and keeps no record from anybody will be woken at its next `sync`,
  as a TypeScript one is.

  What a project has to do:

  - The crate needs two more lines in `Cargo.toml`, which the Rust templates already have. An
    adopted crate adds them, or the followed module does not compile:

    ```toml
    http-body = "1"
    tokio = { version = "1", features = ["rt", "sync", "time"] }
    ```

  - A followed resource's routes function takes one more argument, `following`. Routes mounted
    by hand stop compiling the day `follow` is set: pass `Following::default()`. The generated
    app passes it, and has `memory_app_following` and `postgres_app_following` beside the
    functions it had.
  - Every repository of a followed resource has a new member, `follow`. One written by hand
    does not compile without it.
  - A followed resource cannot be called `Allowed`, `Elapsed` or `FollowClock` in a Rust
    project (`resource/follow-unusable`). One that is not followed still can.

  What a process remembers is bounded because it was measured: in a container given 256 MiB,
  with 200 followers who need no sign-in on each of two lists and 10,000 rows made at once in
  each, the service was killed for its memory after 51 seconds without the bound, and peaked
  at 77 MiB with it. Past 200,000 a connection
  that finds no room is still sent a page or two and then rests for half a minute, so up to
  400 more are remembered for each connection. Where there is no room, a connection is sent a
  few hundred closely stamped records and then rests half a minute, again and again until it
  has read what there is: on a TypeScript service, which has the same turn, 150 readers who
  opened a list of 8,000 such records together took up to a minute and a half, where one alone
  took under a second. New records come after those. Followers with no name share at most half
  of the room, so they cannot take what signed-in followers are given. Signed-in followers can
  still fill it between them, since a caller may have six connections to a list that remember
  10,000 each. A share for each caller would be the next step where a deployment needs one, and
  is not built. `Following::default().remembering(..)` sets
  another number. What a connection holds (its place, what it remembers, and the headers of
  its request) ends after its 15 minutes whether or not anybody reads it. A stream that fails
  at a turn says so on the error output, by the id of its request where reads are put on
  record.

  Not yet: nothing tells the streams of a Rust project that its process is about to stop, so a
  stop cuts them and the client goes on from its place. With no `follow` a Rust resource is
  written byte for byte as it was.

- aa8e72d: A run refused for a file somebody changed now shows what stands in the way, and says
  where such a change belongs.

  Under each file it names are the lines that differ: a line that begins `-` is
  formation's, one that begins `+` is the project's, and `--force` discards the project's.
  Then one sentence. A file that only draws a screen (a form and its controls, a table, a
  record, a page) is changed by `layout` in the config, by `theme` there for a colour with
  Material UI (with shadcn that is the app's own stylesheet), or by a component of the
  project's own beside it. Every other generated file follows from the schema and the
  config, and is changed there. A file formation has no record of writing is said to be
  that. Where formation's own text for the file has changed as well, the run says that some
  of the lines may be formation's. A terminal shows the first forty lines of each file.
  `formation generate` on a terminal still names the files and no more.

  The `--json` document and an MCP tool's result have the same, whole, in a new field:
  `standing`, as `{ path, diff, belongs, moved }` for each file in `blocked`, where
  `belongs` is `drawn`, `derived` or `unrecorded`. `blocked` is the list of paths it was.
  `formation describe` says what each means.

  Which files only draw a screen is said where each is made: `GeneratedFile` in
  `@formationjs/core` gains an optional `draws`, set on six kinds of file and absent on
  every other. An adapter written outside this repository is not affected, and a file it
  says nothing of is not one of them. No generated file's text changes, and what `--force`
  does, what counts as an edit and what the manifest records are as they were.

- Updated dependencies [acff0ec]
- Updated dependencies [decbf05]
- Updated dependencies [bddcc69]
- Updated dependencies [82c2bc5]
- Updated dependencies [3d8b4cc]
- Updated dependencies [acff0ec]
- Updated dependencies [66d3be2]
- Updated dependencies [77e2326]
- Updated dependencies [2d28ede]
- Updated dependencies [1db256a]
- Updated dependencies [acff0ec]
- Updated dependencies [37a0844]
- Updated dependencies [cb44b84]
- Updated dependencies [aa8e72d]
- Updated dependencies [fc723ef]
- Updated dependencies [66d3be2]
- Updated dependencies [acff0ec]
- Updated dependencies [77e2326]
- Updated dependencies [acff0ec]
- Updated dependencies [dce0c57]
  - @formationjs/cli@0.7.0

## 0.3.3

### Patch Changes

- Updated dependencies [2f7e774]
- Updated dependencies [1ab7536]
- Updated dependencies [2f7e774]
  - @formationjs/cli@0.6.2

## 0.3.2

### Patch Changes

- 05eb927: `formation schemas` reads a dump by where its words stand.

  - A check on more than one column, a check with `OR` in it, and a default built from an
    expression are said (`dump/check-dropped`, `dump/default-dropped`) and write nothing. A
    cast was cut off at the first `::` and the rest dropped, so each became a rule or a
    default on one field that the database does not hold.
  - A comment ending `~*/` no longer swallows the rest of the file. A column named
    `exclude`, a `NOT NULL` after `ON DELETE SET DEFAULT`, and a column whose type is in
    another schema are read. A hand-written `serial` is not null and numbered by the
    database. An `ENUM` with no values leaves its column out and says so, and a table made
    with `LIKE` is left out and said.
  - Narrower than before: a column cast to a type that changes its value
    (`(n)::bigint >= 0`) is no longer read as a rule on the column.

  `--diff`, and `changes` over MCP: two files that differ only in their line ends (CRLF, or
  LF) are said in one sentence, where every line was shown as gone and come, and a very long
  file no longer takes seconds. `create_project` with `changes` sets the project beside its
  own folder and not the server's.

  A README that begins with a byte order mark keeps its blocks.

- Updated dependencies [558199a]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
  - @formationjs/cli@0.6.1

## 0.3.1

### Patch Changes

- Updated dependencies [3eeb3ef]
- Updated dependencies [6e372b3]
  - @formationjs/cli@0.6.0

## 0.3.0

### Minor Changes

- eedb6cf: A run can show what it would change. `--diff`, on `generate`, `resource`, `add`, `sync`, `adopt`
  and `upgrade`, is a dry run that prints under its list of files what each one would lose and
  gain, as `diff -u` writes it. SQL comes first, and a new file of it (a migration) is shown whole;
  any other new file is only named. With `--json` each file that would change has the same lines
  as `diff`. With `--force` it shows what forcing would discard of an edited file before anything
  is discarded. The MCP server's generating tools take the same as `changes: true`, which costs far
  fewer tokens than `contents: true`.

  Nothing changes for a run that does not ask: `files` is as it was.

### Patch Changes

- f63dfc9: A run started by the MCP server no longer writes through a link that leads out of the directory
  the server runs in. The folders a run was given were asked about (a tool's `out`, a config's
  `out`, `app` and `migrations`), and the files written beneath them were not: with `src` a folder
  of the project and `src/tasks` in it a symbolic link or a junction, as a checkout can come with,
  `sync_project` wrote the resource's files wherever the link led. Now every file such a run would
  write is asked where it leads before any is read or written, formation's own record included, and
  a run with one that leads out writes nothing and says which (`run/outside`, `usage`), under
  `write: false` too. `generate_form`, `generate_resource`, `create_project`, `add_resource` and
  `sync_project` alike. A run made at a terminal is not confined and writes where a project's own
  links lead, as before.
- Updated dependencies [f63dfc9]
- Updated dependencies [10609d3]
- Updated dependencies [d98be49]
- Updated dependencies [79ac6ee]
- Updated dependencies [9435654]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [282c6c6]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
- Updated dependencies [eedb6cf]
  - @formationjs/cli@0.5.0

## 0.2.0

### Minor Changes

- e526a69: `formation add <document> --all` adds one resource for every schema in a JSON Schema or
  OpenAPI document that can be one, and says what it passed over and why
  (`project/schema-passed-over`). `--except <names>` leaves schemas out. Entries that are in
  the config already are left as they are, so running it again adds what the document has
  gained. The MCP server's `add_resource` takes the same as `all` and `except`.

  `@formationjs/ingest-json-schema` exports `everySchema` and `readsAsObject`.

### Patch Changes

- 47bd65e: `formation upgrade` carries what has changed in a project's template into the project, then
  syncs. A file nobody edited is replaced, one changed on both sides is merged, and one that
  cannot be merged is left as it is with the template's version beside it. A project created
  before this says once which template it came from (`--template`).
- Updated dependencies [e526a69]
- Updated dependencies [607dc6f]
- Updated dependencies [dc3f418]
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
- Updated dependencies [47bd65e]
  - @formationjs/cli@0.4.0

## 0.1.2

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/cli@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [3f79dea]
  - @formationjs/cli@0.2.0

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
  - @formationjs/cli@0.1.0
