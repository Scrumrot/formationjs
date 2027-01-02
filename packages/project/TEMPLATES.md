# Writing a template

`formation create` starts a project from a template. Six ship with the CLI (`service`,
`rust-service`, `spring-service` from 0.9.0, `fullstack`, `rust-fullstack` and `rust-fullstack-single`). Any other is a directory, yours or
somebody else's, and is given as a path:

```bash
formation create my-api --template ./templates/api
formation create my-api --template /srv/templates/api --api express
```

A path starts with a dot or is absolute. A bare word is always the id of one of the CLI's
own templates, so a mistyped id is an unknown template and never whatever directory of
that name happens to be nearby.

This file is in the `@formationjs/project` package, beside the templates it describes
(`node_modules/@formationjs/project/TEMPLATES.md`), so it is wherever the CLI is and is the
guide for the version installed. Everything in it can be followed with no access to
formation's repository, and `formation check-template` (below) holds a template to it.

The templates the CLI ships are templates in exactly this sense. Each is a directory with
a manifest, and copied out of the package it creates the same project, file for file, as
it does from inside (a test holds that). The quickest way to start one of your own is to
copy one:

```bash
cp -r node_modules/@formationjs/project/templates/service ./templates/api
```

Three of them are not whole on their own, `fullstack`, `rust-fullstack` and
`rust-fullstack-single`, and what follows is said of the first. `fullstack` holds only what is about that one
project, and the CLI reads it laid over `service` and over three _parts_ (see
[Parts](#parts), below): the service's files for the same choices, then each part's, then
its own on top, `package.json` merged. Standing on something else is what only the CLI's
own do, so that the service and the web app are each written once. To start from
`fullstack`, copy `service`, then copy `parts/web-app`, `parts/web-front` and
`parts/web-door` over it in that order, then `fullstack`, merging its `package.json`
files into the service's by hand, and keep `fullstack`'s `formation.template.json`:

```bash
from=node_modules/@formationjs/project
cp -r $from/templates/service ./templates/app
cp -r $from/parts/web-app/. $from/parts/web-front/. $from/parts/web-door/. ./templates/app/
# then templates/fullstack over that, its package.json files merged by hand
```

`rust-fullstack` is put together the same way from `rust-service`, with one difference:
two of the parts go in a folder of the project and not at its root, because the root is
the crate's. Copy `rust-service`, then `parts/web-app` and `parts/web-front` into a
`web/` folder of it, then `parts/web-door` at the root, then `rust-fullstack`. One
file is merged by hand there. `rust-fullstack` holds the `package.json` of `web/` in its
`base`, and in `ui/mui/web/package.json` and `auth/oidc/web/package.json` only what the kit
and checking tokens add to it, which the CLI merges because `web/` is where it placed a part. In a template
of your own a `package.json` is merged at the root alone, and that file would replace
the base's whole: write its lines into a copy of the base's and keep that there.

`rust-fullstack-single` is the shortest of the three to put together: copy
`rust-service`, then `parts/web-app` into a `web/` folder of it, then
`rust-fullstack-single`. It takes neither of the other two parts, since its project has
no Node program in front of the service. It has a layer for tokens (`auth/oidc`): what
the program tells the app about signing in, the app's tests of it, and blocks for the
README. And one for going by a certificate (`auth/client-certificate`): the app's
tests, blocks for the README, and the two files under `deploy/` that say where a caller
asks who they are, which behind an app is `/api/whoami`.

## What a template is

A template holds what is decided once for a project: its layout, its toolchain, the entry
point that listens. It holds no resource, route or table. Those follow from a schema and
are generated, at create and on every `formation sync` after.

```
templates/api/
  formation.template.json     the manifest
  base/                       what every project gets
    package.json
    schemas/task.json         a starter schema, if the manifest lists one
    src/server.ts
    _gitignore
  api/                        one directory per option the template leaves open
    express/                  one directory per choice: what that choice adds or replaces
      package.json
      src/listen.ts
    fastify/
      ...
  auth/
    oidc/                     laid over the base after the api layer
      package.json
      src/auth.ts
  ui/
    shadcn/                   then what draws the app (from 0.8.0)
      src/web/App.tsx
    shadcn+oidc/              and what only the two choices together need
      src/web/session.ts
  tests/
    playwright/               and what runs the app in a browser over that (from 0.8.0)
      package.json
      playwright.config.ts
    playwright+oidc/          and what the run needs to sign somebody in
      test/browser/session.ts
```

A project is `base` with the chosen layers laid over it. A file in a layer replaces the
base's file at the same path. So every file in a template is a whole, ordinary file that
can be read, run and tested as it is, and there is no `if` inside any of them.

Three things are not plain replacement:

- **`package.json` is merged**, key by key, because every choice has a stake in it. A
  layer's `package.json` lists only what that choice adds. That is the one at the root
  of the project, which has to be a JSON document in every layer that has it. A
  `package.json` in a folder (`fixtures/package.json`) is a file like any other: a
  layer's replaces the base's whole, and it is written as it stands.
- **Variables are substituted**: `{{name}}` (the project's name), `{{cli}}` (the version
  range of `@formationjs/cli`), `{{api}}` (what answers HTTP, as a person names it: `Hono`),
  `{{ui}}` (what draws the app, the same way: `MUI`; from 0.8.0),
  `{{crate}}` (the name as Rust spells it in a path: `my_api`) and `{{slug}}` (the name
  as a cluster and an image registry take it, `@acme/shop` as `acme-shop`). Into a `.json` file a
  value is written as the inside of a JSON string, so there a variable has to sit inside
  one, and no value can break the file. A folder named `{{package}}` in a layer's path is
  written as the folders of a Java project's package (from 0.9.0):
  `src/main/java/{{package}}/SignIn.java` becomes `src/main/java/com/example/shop/SignIn.java`,
  and `{{package}}` inside a file is `com.example.shop`. It is for a template of a Java
  service, and refused in any other.
- **A Markdown file can be added to**, where a choice has something to say in it and
  the rest of the file is the base's. [A README a choice adds to](#a-readme-a-choice-adds-to)
  says how.

A choice that adds nothing to the base needs no directory. For `auth` that is rarely meant,
since nothing then finds out who is calling, so the check says it (from 0.8.0).

**Every file is formatted as a project is created**, with the settings formation writes its
own code in, whatever your template's style is. A file whose text is laid out another way
comes out laid out this way, and one that does not parse stops the create, with its name and
its layer. So a `.json`, `.yaml`, `.ts` or `.css` file has to be sound once its variables are
written in. A file of a kind the formatter does not know is written as it stands.

A path segment that begins with an underscore is written with a dot: `_gitignore` becomes
`.gitignore`, `_github/workflows/ci.yml` becomes `.github/workflows/ci.yml`. npm leaves a
`.gitignore` out of a published package, and this is how a template keeps one. What the
name becomes is what is held to [the rules below](#what-is-refused-and-why): `_.` would be
`..`, and is refused.

## A README a choice adds to

A README is the one file every choice has something to say in. Replaced whole, each
choice carries a copy of it, and a fix to the base's words is a fix to make once per
copy. So a Markdown file (any path ending `.md`) may mark places in itself, each with a
name, and a layer's file at the same path may be lines for those places and nothing else.

The base's file is a whole document. It reads as the default choice, and it marks the
places a choice may speak:

```markdown
# {{name}}

<!-- formation:block who-is-calling -->

Nobody is asked who they are.

<!-- formation:end -->

## Deploying

<!-- formation:block signing-in -->
<!-- formation:end -->

One image.
```

A layer's file says on its first line that it is blocks, and then holds some of them:

```markdown
<!-- formation:blocks -->

<!-- formation:block who-is-calling -->

Every request carries a token, which is checked against the provider.

<!-- formation:end -->

<!-- formation:block signing-in -->

### Signing in

The app sends somebody to the provider and comes back with a token.

<!-- formation:end -->
```

Created with that choice, the project's README is the base's with the layer's lines in
those two places. Created without it, it is the base's own words. Either way it has no
mark in it: they are taken out last, after every layer is laid.

- **A mark is a line of its own**, starting in the first column, written exactly as
  above. A name is lower-case words with hyphens between them, and is used once in a
  file. Blocks do not nest.
- **Write a mark with an empty line before it and one after**, which is how a formatter
  leaves an HTML comment. One of the two goes with the mark when it is taken out, so
  the project's file has one empty line where yours has one on each side of a mark. A
  mark written tight against its text takes nothing with it.
- **A block's lines are every line between its marks.** A layer's replace the base's,
  empty lines and all. A layer empties a place by giving the block with nothing in it,
  and leaves a place as the base has it by not naming it.
- **Where a block goes is the base's to say.** A layer cannot add a place or move one.
- **A layer's file that does not begin with that first line is a whole file**, and
  replaces the base's, as it always did. A template written before there were blocks
  creates the project it created.
- Variables are written into a block as into any text.

Four ways of getting it wrong are refused when a project is created or the template is
checked, each by name:

- a block in a layer for a place the file under it does not mark, with the places it
  does mark (a block renamed in the base and not in the layer is how);
- a file of blocks with no file under it to go in;
- a file that says it is blocks and has words outside them;
- marks that cannot be read: one never closed, one closed that was never opened, one
  opened inside another, a name used twice. The message gives the line.

## Parts

Beside `templates/` the package has `parts/`. A part is files that more than one of the
CLI's templates are put together from, kept once:

| Part        | What it holds                                                                                                                                                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web-app`   | The React app and how it is built and worked on: `index.html`, the Vite and TypeScript settings, `src/web/` with a `session.ts` for each way of signing in, `scripts/dev.mjs`, and with `oidc` an identity provider to develop against (`dev/`).                                                            |
| `web-front` | The Node program that serves the built app once it is deployed and hands `/api` to the service (`src/web-server.ts`, `src/front.ts`), the rule it refuses a write from another site by (`src/cross-site.ts`), what it tells the app in the page it serves (`src/front-settings.ts`), and the tests of each. |
| `web-door`  | What puts the way in to a cluster in front of what serves the app and not in front of the service: the load balancer's target (`door.yaml`, `door-target.tf`) and, with `client-certificate`, the two `identity.yaml` about the proxy that checks callers.                                                  |

A part is laid out as a template is, `base/` and a directory for each choice, and is read
by the same code: a project created with `--auth oidc` gets `auth/oidc` of the template
and of every part under it that has one. What a part is not is a template. It has no
`formation.template.json`, no config and no starter schema, so `formation create
--template ./parts/web-app` is refused as any directory without a manifest is, and
`web-app` is not an id `--template` knows.

Nothing in a part says what language the service is written in. The app only ever speaks
HTTP to it, so the same files go in front of the TypeScript service and of any other.
What is about one project stays in that project's template: its `package.json`, its
README, its `compose.yaml` and the files that name its image. A test is in a part where
it imports nothing from outside the part: the front server's two (`test/front.test.ts`,
and `test/front-settings.test.ts`, of which each `auth` layer has its own) are in
`web-front`, and the tests that import the service are in the template whose service
that is. And no part holds a
`package.json`, a `Cargo.toml` or a lock file: what a project installs is named in its
template.

`web-app` and `web-front` are two parts so that a project whose service serves the
built app itself can take the app without the Node program. Neither imports the other.
What joins them is the page: whatever serves it writes a `<meta>` into its `<head>` for
each thing the app is told where it runs, and the app reads them by name
(`src/web/served.ts`).

What `web-front` owes the service is the headers it has a use for, each as it arrived,
and no others. A service decides who is calling from a request's header lines and takes a
header that arrived twice for one that did not arrive (below, under `Identify`), which
only works if nothing between the proxy and the service makes one line of two. So the
Node program hands on a header's lines as they are (`rawHeaders`), in order, a repeat as
a repeat, each name as written, and refuses with `431` a request for the service that
arrives with 94 lines or more: it adds up to six of its own, so the service is never sent
the hundred at which it stops believing any of them, and never a request whose last lines
Node dropped.

Which headers is a list of names, and a header that is not on it stops at the Node
program, which is the first thing a request from outside meets and must not be a way
through for whatever a caller writes. The list is what says what a body is and which
version of a record a write may go over (`content-type`, `content-encoding`, `if-match`:
`SENT_ON`, in `src/front.ts`), what a deployment adds (`API_FORWARD_HEADERS`, with commas between), and what says who is
calling, which is each `auth` layer's to say in `src/front-settings.ts`: nothing with
`none`, `authorization` with `oidc`, and with `client-certificate` the headers the
service's own settings name (`CLIENT_CERT_SUBJECT_HEADER`, `CLIENT_CERT_ISSUER_HEADER`,
`CLIENT_CERT_VERIFIED_HEADER`), read from those same settings so that the two halves
cannot be told different ones. Told none of them it hands on nothing that says who is
calling, and every caller is nobody. A name that could never be handed on (`Host`, the
three `X-Forwarded-` headers it writes itself, a header about the connection) stops the
program when it starts. Whatever else hands requests to a service owes it the same.

Which of them a template is laid over, and in what order, is fixed in the CLI for each
of its templates, and is not something a manifest says. `service`, `rust-service` and
`spring-service` are laid over nothing. `fullstack` is laid over four things, in this order: the `service`
template, then the parts `web-app`, `web-front` and `web-door`. `rust-fullstack` is laid
over the `rust-service` template and the same three parts, the first two of them placed
under `web`. `rust-fullstack-single` is laid over the `rust-service` template and the
`web-app` part alone, placed under `web`. Each is read whole, its
base and then its layers for the choices made, before the next, and the template's own
files come last. A file two of them have is the later one's, and the `package.json` at
the root of the project is merged between all of them, as between any two layers.

The CLI can also place one of them under a folder of the project, so that the same
files are the whole project in one template and a folder of it in another: placed under
`web`, the `web-app` part's `index.html` is the project's `web/index.html`. A folder
something is placed under is a package of its own, so the `package.json` at its root
(`web/package.json`) is merged, as the project's own is, between everything that writes
it. No part holds a `package.json`, so that is the template's own layers, which write it
at that path. Nothing else about the files changes, and a `package.json` deeper in the
folder is a file like any other. `rust-fullstack` and `rust-fullstack-single` are the
templates that do this: the project's root is a crate, and its app is the package in
`web/`.

Parts, and standing on another template, are for the templates in this package. A
template of your own is one directory that holds every file of its projects, which is
what lets it be checked, copied and handed on as one thing. To use a part, copy it in.

## The manifest

`formation.template.json`, at the root of the directory:

```json
{
  "formation": 1,
  "label": "API",
  "summary": "Our house service: Hono or Express on Postgres",
  "config": {
    "server": {
      "api": "hono",
      "db": "postgres",
      "client": "fetch",
      "out": "src/resources",
      "app": "src/app.ts",
      "migrations": "migrations",
      "openapi": "/openapi.json"
    },
    "resources": [{ "schema": "schemas/task.json" }]
  },
  "options": { "api": ["hono", "express"] }
}
```

| Key         | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formation` | The format the manifest is written in. `1`. Required, so that a later format can be told from a mistake.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `label`     | What the template is called in the output of a run. Required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `summary`   | One line about it. Optional.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `config`    | The `formation.config.json` a project created from the template starts with, every option at its default. It is read by the config's own parser: the same keys, the same rules. Required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `options`   | What the template leaves open. Four options exist today: `api`, the framework that answers HTTP, `auth`, how the service finds out who is calling (`none`, `oidc`, `client-certificate`), `ui` (from 0.8.0), what draws the app (`mui`, `shadcn`), and `tests` (from 0.8.0), what runs the app in a browser (`none`, `playwright`). An option's choices are listed default first, and for `api`, `auth` and `ui` the first has to be what the config names for it. A project created with an `auth` other than `none` has `{ "read": "signed-in", "write": "signed-in" }` written into the config for each starter resource, since a project that identifies its callers has to say who may do what. The choices for `ui` and `tests` that are not the first are put on the project's record, which is where `formation upgrade` reads them. |
| `$schema`   | Optional, and means nothing to formation: where an editor finds a schema for the file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**An option of your own cannot be offered today, and neither can a choice of your own for
`api`, `auth` or `ui`.** `formation create` has a flag for each of the four options, and
those three are keys of the config that decide what is generated. So their choices are
`hono`, `express`, `fastify` and `axum` for `api`; `none`, `oidc` and
`client-certificate` for `auth`; and `mui` and `shadcn` for `ui`. Another option is refused
with the manifest, and another choice of these by the check and by a create that makes it.
`tests` is no key of the config, so there a choice may have a name of your own, with its layer
(`tests/cypress/`). For the rest, what to do depends on what the choice is about:

- **Who is calling, found out some way of your own** (a session, a header your gateway
  writes): take the choice whose shape is nearest, `oidc` or `client-certificate`, and hold
  your own `src/auth.ts` in its layer. The generated code asks `identify` and never how it
  knows. The project's config and the flag still say the choice's name, so say in the
  template's README what it does here.
- **Anything else** (a log shipper, a second registry): write two templates, or put it in the
  base behind a setting that is read when the project runs.

The stack the config names decides what is generated. `"api": "axum"` makes the project a
Rust crate, with the rules a crate has (resources under `src`, a name Cargo accepts).

## What a template and the generated code take from each other

A project is two authors' files in one directory, and it builds only where each has what
the other expects. `formation check-template` holds a template to what follows, so this is
what it checks and why.

**Generated code takes no file of the template's.** Everything formation writes (the
resources under `out`, the module at `app`, the migrations, and with a `web` section the
pages) imports its own files and packages, and nothing else. A template has no module to
provide for it.

**It takes packages, and the template has to list them.** What is generated for a stack
imports that stack's libraries, and the project's `package.json` or `Cargo.toml` is the
template's file:

| The manifest's config has                 | What is generated imports                                                              | And its types, to compile       |
| ----------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------- |
| `"api": "hono"`                           | `hono`, `zod`                                                                          | `@types/node`                   |
| `"api": "express"`                        | `express`, `zod`                                                                       | `@types/node`, `@types/express` |
| `"api": "fastify"`                        | `fastify`, `zod`                                                                       | `@types/node`                   |
| `"api": "axum"`                           | the crates `axum`, `serde`, `serde_json`, `sqlx`, `time`, `regress`                    |                                 |
| `"api": "axum"`, with `"logs": "tracing"` | the crate `tracing` as well                                                            |                                 |
| `web`, with `mui` and `zustand`           | `react`, `@mui/material`, `zustand`, `zod`                                             | `@types/react`                  |
| `web`, with `shadcn` and `zustand`        | `react`, `zustand`, `zod`, and the kit's components by its alias (`@/components/ui/…`) | `@types/react`                  |

The last column goes in `devDependencies`. Those packages carry no types of their own, or in
Node's case are no package. The check does not ask for them: no file imports one by name, so
nothing in the text says one is missing, and the project's own type check is where it shows.

**It asks something of the `tsconfig.json` too**, which is the template's file as well:

- `"strict": true`. The generated code is written for it, and does not compile without.
- `"target": "ES2022"` or later, or a `lib` that has `ES2022` in it.
- `node` among `types`, where `types` is set. With a `web` section, `DOM` among `lib`, where
  `lib` is set, and `"jsx": "react-jsx"`.
- Not `noPropertyAccessFromIndexSignature`, which refuses what the generated code does. The
  other strict settings formation's own templates have on may be on in yours
  (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals`,
  `noUnusedParameters`, `noImplicitOverride`, `verbatimModuleSyntax`, `isolatedModules`).
- An answer to how a relative import ends. Generated files import each other with no ending
  (`./schema`), which is what `"moduleResolution": "bundler"` takes. Under `"module":
"NodeNext"` (and `node16`, `node18`, `node20`) TypeScript refuses that, and the manifest's
  config needs `"imports": "js"` under `"server"`, which has every one written as
  `./schema.js`. The check warns where the first is there and the second is not (from 0.8.0).

`"logs"` is a Rust template's to set, under `"server"`. A route that answers 500 says
why on standard error unless the config says `"logs": "tracing"`, which makes it an
event of the `tracing` crate. Set it only in a template whose `Cargo.toml` lists
`tracing` and whose entry point sets up a subscriber: without the first the project does
not compile, and without the second its routes answer 500 and say why to nobody. Neither
is caught for you: the check holds a `Cargo.toml` to what the generated files `use`, and
the event is a macro called by its path (`tracing::error!`), which is no `use`.

`formation create --resources` (from 0.8.0) begins a project with schemas in place of the
example, and is for the templates that ship with the CLI. Their files name the example in
their READMEs and comments, where `create` puts the project's own in its place, and in the
code of a few tests, where `/tasks` is a path asked of a stand-in and stays. A template of
yours is refused with it, since what your files say of your resources is not known.

Two keys bring a package that no template has to list (from 0.8.0). `"data":
"tanstack-query"` under `web` has the pages import `@tanstack/react-query`, and
`"graphql": "graph"` (or `"subgraph"`) under `server` has the app import `graphql`, or use the crates
`apollo-compiler` and `apollo-parser` where the API is written in Rust, or the library
`com.graphql-java:graphql-java` where it is written in Java. Neither is an option
of a template and neither has a layer. `formation create` takes them as `--data` and
`--graphql`, for any template, and does three things in the one run: it writes the key
into the config, it adds the package to the template's `package.json` as it writes that
file, and it generates the modules. The package goes in at the range `formation sync`
names to a project that set the key by hand. For `--data` that is the `package.json`
nearest the module of pages, in the list React is in. For `--graphql` it is the root's
`dependencies`, or of a service in Rust the `[dependencies]` of its `Cargo.toml` (from
0.9.0). A package the template lists already is left at the template's range.

Of a service in Java (from 0.9.0) two files are added to. `build.gradle` gets the library
under its line for `spring-boot-starter-webmvc` (or for `spring-security-oauth2-jose`), with
no version, so that line has to name none either. A `gradle.lockfile` gets the library and
the two it brings, where it locks the Spring Boot this version of formation is written for. In
one that locks another, nothing is added and the run says to write it again
(`./gradlew dependencies --write-locks`). A template with no lock file needs none.

So a template needs nothing for either, and should list neither package: a project
created without the option would hold a package nothing imports. A template whose own
config sets one of the keys gets the package the same way, and `--data none` or
`--graphql none` takes the key out for one project. Where there is no `package.json`
to add to, the run warns with the package and its range, and the project does not build
until something lists it. `--data` is refused for a template whose config has no `web`,
and `--graphql` for one whose API the graph is not built beside or whose config names
no `app`.

`formation check-template` reads a template through the same step, so one whose config
sets a key is checked with the package listed as `create` would list it. It does not
try `--data` and `--graphql` on a template that does not set them: neither adds a file
of the template's, so there is nothing of the template's to find wrong.

A third key is taken the same way and brings no package (from 0.8.0): `"mcp": "tools"`
under `server`, which `formation create` takes as `--mcp`. It gives a service its own
MCP endpoint at `POST /mcp`, in two generated modules that import nothing but the web
framework and `zod`, which a template with an API on Hono lists already. A template
needs nothing for it and has no layer for it. formation's own TypeScript templates carry
a test of the endpoint (from 0.8.2, `test/mcp.test.ts`), which skips itself where the
config has no such key: a template file is written once, at create, and the key may come
later. How it finds a caller is `test/callers.ts`, one for each `auth` layer. The key is
refused for a template whose API the tools are not built beside (anything but Hono today)
or whose config names no `app`, and `--mcp none` takes the key out of a project whose
template sets it.

What draws the app is an option of the template with a layer for each choice, `ui` (from
0.8.0), and it is a key of the config as well, `"ui"` under `"web"`. `formation create` takes
it as `--ui` and writes the key. The generated pages follow the key, and the layer is
everything round them that names the kit: the frame, the entry, the build, and the packages.
In formation's own templates the `web-app` part holds the app as MUI draws it, and its
`ui/shadcn` layer replaces what differs. The packages of each kit are the template's to list
(`ui/mui/package.json`, `ui/shadcn/package.json`), so that a project has one kit's and never
both: a layer adds and replaces, and cannot take a package out of the base.

The kit the layer was laid for is put on record with the template's name, in
`.formation/manifest.json`, where it is not the first your manifest lists. A record that names
none means the first, which is what every project made before there was a choice has. So keep
the first of the list first: moving it is taken for a change of kit in every such project.
`formation upgrade` reads the kit from there and never from `"ui"` in the config, which says
what the resources' components are drawn with and may be changed on any day. Where the two
differ it carries in the files of the kit on record and says so.

A template that offers `shadcn` owes the generated files three things more than its packages:
the kit's components where `components.json` says they are (`create` writes no
`npx shadcn add` step for one that is there), the alias they are imported by, known to the
compiler, the build and the tests, and a stylesheet with the kit's variables. With a `theme`
its entry calls `applyTheme` from the generated module.

Where two choices each have the same file, the later layer's would take the other's half
away. For that there is a layer for the pair (from 0.8.0), named for both with a `+`:
`ui/shadcn+client-certificate/` is read after `ui/shadcn/`, in a project created with both.
The first name is a choice of the option the directory is under, and the second is one of an
option laid before it, in the order `api`, `auth`, `ui`, `tests`. Any other is refused. A `ui`
directory in a template whose manifest lists no such option is left alone.

What runs the app in a browser is neither kind (from 0.8.0). It is files that a create
writes once and the project then owns, so it is an option of the template, `tests`, with
a layer: `tests/playwright/`, which adds a `playwright.config.ts`, the
tests in `test/browser/`, one line each to the `scripts` and `devDependencies` of
`package.json`, and a block to the README. `formation create` takes it as `--tests`. It
is the one option that is no key of the config, since a `sync` writes none of those
files. The choice is put on record with the template's name, in
`.formation/manifest.json`, and `formation upgrade` reads it from there. A template of
your own offers it by listing `"tests": ["none", "playwright"]` under `options` and
holding a layer of that name. List `none` first, so that a project is given a browser to
download only when it asks. Where your template leaves `auth` open, a run has to be able
to be somebody: ours have `tests/playwright+oidc/`, which starts the development
provider and signs in at it, and `tests/playwright+client-certificate/`, which stands in
for the proxy.

Of formation's own templates the three with an app offer it. The run is in the `web-app`
part (`parts/web-app/tests/`), and each template adds two files the run imports by name:
what starts the service, and `test/browser/published.ts`, which says what there is to go
through. In `fullstack` that is the generated app module. A service in another language has
none a test can import, so there it asks `publishedOf` of `@formationjs/cli`.

A `tests` directory in a template whose manifest lists no
such option is left alone, and goes into no project.

That is what formation's own templates come to today, and it follows the adapters, which
change. The check does not go by this table: it reads what was generated for your
manifest and names each package that no `package.json` of yours lists. For the versions,
go by formation's own templates, which are what the generated code is tested against
(`templates/service/base/package.json` and the `package.json` of each layer, beside this
file).

**The template takes the app module, by name.** The entry point is the template's, and
what it starts is generated: the module the config's `app` names. Formation's own entry
points are written against these exports of it.

In TypeScript (`src/app.ts`):

- `createApp(repositories, info, identify, audit)`: the app, every resource mounted.
- The types `Audit` and `AuditEntry`, and `Arrived`: how a request arrived, which every
  entry ends with.
- `memoryRepositories()`. With `"db": "postgres"`, also `postgresRepositories(client)` and
  the type `SqlClient`, which the template's `src/database.ts` is written to.
- `authentication` (the config's `auth`, or `undefined`) and `callerPath`, and the types
  `Identify` and `Caller`, which the template's `src/auth.ts` is written to.
- `resources`, `listable`, `examples`, `grants`, `roles`, `openApi` and `openApiPath`,
  which the template's tests walk, so that a test written once covers every resource
  added later.
- `textAsJson` (from 0.8.2): by resource, the columns of its CSV whose text is written as
  its JSON, in quotes, because the field may have one of several shapes or a value of any
  kind. A template's test that writes the cell it expects, or a file to send, has to ask:
  the same word is written two ways, and a record does not say which. Empty in most projects.
- `linked`: the examples that cannot be sent as they stand, because a field of the record
  has to hold the key of another resource's record (`"x-formation-references"`). Each
  says which in `needs`. They are apart from `examples` so that a test written before
  there were any still passes; the template's tests make the records needed, put their
  keys in, and then ask what a foreign key keeps: that a write naming no record is
  refused at its field, and a delete of what is pointed at is refused with what points.
- `records`, and the type `RecordRule`: which of each resource's records a caller is
  given, as the config spells it under `"records"` (`{ read: "members", write: "author" }`),
  and empty where no resource states any. The template's tests are driven by it as they
  are by `grants`: for each resource with a rule that a record can be created in through
  the API (one that is only listed and read, or publishes no example, is asked nothing
  and counted in the run as skipped, named under `--reporter verbose`) they make a record
  as one caller and
  hold every answer another caller gets (a list each way it can be asked for, as JSON
  and as CSV, and a read, a replace, a revise and a delete under each `If-Match`) equal
  to the answer for a record that does not exist; then that a write is refused to
  whoever the rule says it is not for (and, where an update and a delete go by different
  rules, that a caller who passes one of the two, where one can be found, is held to
  exactly that one), that the
  server signs a record with who made it and puts them in the list it is read by, as a
  body and as a row of a file, that such a list is not stored longer than it may be
  (asked where it may hold a hundred names at most),
  and that no write hands a record to somebody else or takes it from its writer. A
  resource keyed by a field its client writes has one record to its example, so the two
  cases that make several (the two rules told apart, and who a record says made it) are
  skipped for it, by name. They
  call as three subjects (`a test`, `somebody else`, `a friend`) through the `identify`
  the tests hand `createApp`, so a template whose tests identify callers some other way
  has to be able to call as more than one.
- `moves` (from 0.8.0), only where some resource's schema gives a field
  `"x-formation-moves"`: each such resource with the field, the word a record starts as
  (`start`), every word, the words that may follow each (`follows`), and who may make a
  move besides whoever may update, as the config spells it under `"moves"` (`may`). A
  project with no such field has no `moves`, and its app module is the file it was. So
  a template's tests read the module as a whole and ask whether it has one
  (`import * as published from "../src/app"`); a name imported from it would not compile
  in a project with none. The template's tests are driven by it as they are by `grants`
  and `records`: a create that names any word but the start is refused at the field,
  from a body and from a file; a record is brought to every word one can come to hold,
  and there every word that does not follow is refused with a `409` that names what
  does, by a replace and by a revise, and every word that follows is stored (where the
  example holds its own key there is one record, walked as far as the moves lead, and a
  skipped case says so by name); a move the config asks roles for is
  refused to a caller an update lets through who holds none of them; and a caller a
  record is not theirs to change is answered for a move as for a write that moves
  nothing. A resource with no example is asked nothing and skipped by name, as is a
  grant no caller of the tests can be refused by.
- `uniques` (from 0.9.0), only where some resource's schema gives a field
  `"x-formation-unique"`: each such field with its resource and every field the constraint is
  on (`on`). Read it as `moves` is read, off the module as a whole. An example of such a
  resource has `spare` in its `bodies`: other values of each of those fields, which a second
  record made from the same body takes one of. The template's tests make every second
  record that way, and ask of each constraint that a taken value is a `422` at the field,
  by a create, a replace and a revise, that a record keeps its own, and that any number may
  have none where the field may be left out. Such a resource takes no file, and is asked that too.

With a `web` section, the module its `app` names (`src/web/pages.tsx`) exports `pages`,
`authentication` and `callerPath`, and the types `Api`, `AppPage`, `Navigation`, `Viewer`,
`PageProps` and `RecordPageProps`. `resource-map.tsx` is written beside it, for an
app's own screens.

In Rust (`src/app.rs`): `memory_app()`, `memory_app_with(audit, identify)`,
`postgres_app(pool)` and `postgres_app_with(pool, audit, identify)`; the traits `Identify`
and `Audit`, with `Unidentified`, `ToOutput` and `Unrecorded`; `Caller`, `Grant`,
`AuditEntry`, `AuditOperation`, `Arrived` and `Claimed`; and `AUTHENTICATION`, `CALLER_PATH`, `GRANTS`, `ROLES`,
`RESOURCES`, `TEXT_AS_JSON` (what `textAsJson` is above), `examples()` and, for the examples that need another record first,
`linked()` with `LinkedExample` and `ExampleNeed`.

One thing an entry point owes the routes, in Rust. Every entry says where its request
came from, as `peer`, and the routes read that from the request's extensions and from no
header: a `ConnectInfo<SocketAddr>`, which whatever accepts connections has to put there.
Formation's own `src/listen.rs` does, for each connection it accepts. An entry point that
serves some other way hands `axum::serve` the router as
`into_make_service_with_connect_info::<SocketAddr>()`. One that does neither compiles
and answers as it should, and its entries have no `peer`, which the project's own tests
notice (`tests/app.rs`, written against `listen.rs`). In TypeScript there is nothing to
do: each binding reads the address off Node's socket.

And one thing whatever a browser's request arrives at owes every route, in either
language: it refuses a write that a browser says a page of another site had it send. The
generated routes do half of that themselves (a body is read only under
`application/json`, or `text/csv`). The other half is not theirs to do, because a
program in front may not hand them `Origin` or `Sec-Fetch-Site`, and formation's own
front does not. So it is kept where a request arrives: `src/cross-site.ts`
(`fromElsewhere`, and `refusingElsewhere` for a server a framework made) and
`src/cross_site.rs` (`refuses`, and `from_here_only` as a layer), which the service
template's `listen` modules and the `web-front` part call. A template that listens some
other way, or serves its app with something else, calls one of them before anything
answers. [The rule about a write from another site](#the-rule-about-a-write-from-another-site)
is below, exactly. The two writings are held to
one table of cases (`test/cross-site.test.ts`, `tests/cross_site.rs`), and a test of
`@formationjs/project` holds the copies to each other. A project's own tests send such a
write over a socket and count the records, so a listener that left the rule out fails
them.

Two things about `Identify` and `Caller` that an `auth` layer is written to, in either
language:

- The reader `identify` is handed answers with a header's value only when the request
  carries that header once. One sent twice is answered as one not sent, whatever its
  name's case, so a layer never chooses between two values and must not go looking for
  the request to do so. (In TypeScript that is read from Node's `rawHeaders`. An app on
  Hono that is asked some other way is handed headers already joined, and there a repeat
  is not seen.)
- Nor does it answer with a value that holds anything but printable ASCII, spaces and
  tabs: such a header is one not sent, in both languages (`sentOnce`, and `to_str` in
  `sent_once`). A layer lets go of the spaces and tabs at a value's ends and of nothing
  else (not `trim()`, which takes off different characters in each language), and reads
  its settings with spaces, tabs and line ends let go. The two languages are held to one
  answer for one request, and the layers' tests carry the same tables.
- In TypeScript the reader answers nothing at all in a request of `HEADER_LINES` header
  lines or more, which is a hundred. Node's server keeps a request's header lines up to a
  count (`maxHeadersCount`) and drops the rest without saying so, so in a longer request
  the lines it kept say nothing of a repeat among the ones it dropped. The limit holds
  for as long as the server's own count is not set below it. In Rust nothing is added:
  hyper refuses a request with more than a hundred headers before a route sees it.
- An identified caller has a `subject`, `roles`, and optionally an `issuer`: who vouched
  for the caller, where the layer holds callers to that. `/whoami` answers with it and
  the audit entry carries it. In Rust it is a field every construction names
  (`issuer: None` where there is nothing to say).
- A caller's `subject` is the whole of who they are to a rule about records (`"records"`
  in the config, TypeScript only): a record is its maker's, or for the callers a list
  names, by that text compared as it is spelled, and `issuer` is not asked. A layer that
  believes more than one authority therefore has to hand over subjects that cannot meet:
  two authorities vouching for one subject are one caller. A subject that is empty, is
  longer than 512 characters, holds U+0000 or half a surrogate pair, or begins with
  U+FEFF (the mark of a byte order, which the embedded Postgres leaves off text it reads
  back) is refused (`403`) wherever a rule would look for it, so a layer should not hand
  one over.

What that module exports follows the config. An app generated with no `db` has no
`postgresRepositories`. So an entry point is written for a stack, and a manifest that
names another leaves it taking names that are not there: the project is created without
a word, and does not build. In TypeScript the check finds this by name. The surest way to
know the module your manifest gets is to look at one:

```bash
formation create ./try --template ./templates/api
```

### The rule about a write from another site

Copy the file, and do not write the rule again: `templates/service/base/src/cross-site.ts`
in TypeScript, `templates/rust-service/base/src/cross_site.rs` in Rust. This is what it
does, for a template that has to keep it some other way (a gateway, a server of another
kind).

A request by `GET`, `HEAD` or `OPTIONS` goes on, whatever it says. For one by any other
method, the first of these that fits decides:

| The request has                   | It goes on where                                                                                                                            | And is refused                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `Sec-Fetch-Site`                  | it is there once, and is `same-origin` or `none`, spelled exactly so                                                                        | for anything else: `cross-site`, `same-site`, a word nobody knows, or the header twice       |
| no `Sec-Fetch-Site`, and `Origin` | `Origin` and `Host` are each there once, and the origin is `http://` or `https://` and then the value of `Host`, the case of A to Z ignored | for any other origin, for `null`, for either header twice, and for no `Host` or an empty one |
| neither                           | always: no browser sent it                                                                                                                  |                                                                                              |

Three things that are easy to get wrong:

- **`Origin` is not read where `Sec-Fetch-Site` is there.** The first header is the browser's
  own word on the question.
- **With only an `Origin`, the host is compared and the scheme is not.** What listens behind a
  load balancer is asked over plain HTTP and cannot tell how the browser reached it. The host
  includes the port, where the address has one. So what stands in front has to hand on `Host` as
  the browser wrote it: one that writes its own has every write of such a browser refused.
- **The header lines are read as they arrived**, so that one sent twice is seen. A framework's
  `headers.get` has already joined or dropped a repeat.

What is refused is answered `403`, `cache-control: no-store`, with this JSON, and nothing
behind the rule is asked: no route, no reading of who is calling, no body.

```json
{
  "error": "cross_site",
  "message": "A browser sent this request for a page of another site, and it would change something here. A write is taken from this app's own pages, and from a program that is no browser."
}
```

In TypeScript the file exports:

```ts
// Whether the request is to be refused. `raw` is Node's `request.rawHeaders`.
export const fromElsewhere: (method: string, raw: readonly string[]) => boolean;
// A listener with the rule ahead of it: `createServer(fromHereOnly(answer))`.
export const fromHereOnly: (answering: RequestListener) => RequestListener;
// The rule put ahead of whatever a server already answers with. Called once the
// framework's listener is on the server, and before any other is put there.
export const refusingElsewhere: (server: EventEmitter) => void;
```

In Rust:

```rust
// Whether the request is to be refused, and what it is answered.
pub fn refuses(method: &Method, headers: &HeaderMap) -> bool
pub fn refused() -> Response
// The two as a layer: app.layer(axum::middleware::from_fn(cross_site::from_here_only))
pub async fn from_here_only(request: Request, next: Next) -> Response
```

### A layer beside every other

**A layer is the base with one choice made, and has to be whole with every other.** A
project created with `--api express --auth oidc` is the base, then `api/express`, then
`auth/oidc`. A file one layer replaces and another imports is a fault of the pair, which
is why the check tries every combination and not each choice once.

## What is refused, and why

A template can be somebody else's. So creating a project from one runs nothing of it:
files are read and written, and the manifest is JSON. Everything below is refused before
any file is written, with code `project/template-invalid` and problem `usage`, and each
message names the file or the key.

- **A starter schema that is a module.** A template's schemas are JSON Schema or OpenAPI
  documents (`.json`, `.yaml`, `.yml`). A Zod schema is a module, and reading one runs it.
  In your own project that is your code. In a template it is a stranger's.
- **A path that leaves.** `out`, `app`, `migrations` and each `schema` are relative, are
  written with forward slashes, and have no `..`, no drive and no leading slash. From 0.8.1
  they are held to the names in the next rule too.
- **A file whose name is not one place inside the project** (from 0.8.1). The name asked
  about is the one it would be written under. No part of it is `.` or `..`, or holds a
  backslash or a colon, or ends in a dot or a space, or is a name Windows keeps for a device
  (`aux.ts`), or has the shape of a Windows short name (`git~1`). It is refused on every
  system, since a template is checked on one and used on another.
- **Two files that differ only by capitals** (from 0.8.2), such as `src/app.ts` in `base` and
  `src/App.ts` in a choice's directory. A layer replaces a file by its path as it is spelt,
  so a project was given both. On Windows and on a Mac they are one file, which held
  whichever was written last. Spell them the same, or give one another name.
- **A link.** A link in a layer is followed by whoever reads it, and what it leads to
  would be copied into the project. So is a layer that is a link, and an option's directory
  that is one (from 0.8.1). The template's own directory may be reached through a
  link, which is how a package manager keeps one.
- **A file that is not text.** Every file is rendered and written as UTF-8 text. An image
  would not come out as it went in, so it is named and refused rather than written wrong.
  From 0.8.1 a file with a NUL character in it is not text either. A program has them, and a
  text can write the character as an escape. One file is let through (from 0.9.0): the
  Gradle Wrapper's jar, at `gradle/wrapper/gradle-wrapper.jar`, where its SHA-256 is the one
  Gradle published for 9.9.4. It is a program that runs with a project's first build, so a jar
  that differs by a byte, or one at another path, is refused as any other is.
- **A file that has a program run by being there** (from 0.8.1). There are two. A
  `rust-toolchain.toml` that names a toolchain by its path: formation starts the `rustfmt` of
  the toolchain named there, and at a path that can be any program. Name a channel. And a file
  called `HEAD`: with three more beside it git takes the folder for a repository, and a
  `git status` runs what its `config` names. `formation upgrade` asks for the status.
- **A file formation writes.** `formation.config.json`, anything under `.formation/`, and
  whatever the schemas generate (the resources, the app module, the migrations). From 0.8.1
  however it is spelt, since `Formation.Config.json` is the config on a disk that ignores
  case. From 0.8.1 `formation upgrade` refuses the first two as well: it ends in a sync,
  which writes where the config says and reads the schemas it names.
- **A layer the manifest does not list**, such as `api/expres/`. It is almost always a
  misspelling, and without the check `--api express` would create the base alone.
- **A folder beside `base` that is no option the manifest lists**, such as `auths/` (from
  0.8.0). No project would get anything from it. Notes and tools for the template's authors go
  outside its directory, or in a folder whose name begins with a dot. Four are left alone: `api`,
  `auth`, `ui` and `tests` name an option you may not offer yet, except that a layer in `api`
  or `auth` is then refused by the rule above. So is a `node_modules` beside `base`.
- **What an install or git leaves in a layer**: a `node_modules` or a `.git` inside `base` or
  a choice's directory (from 0.8.0). All of it would go into every project. From 0.8.1 the
  two are refused however they are spelt: `_GIT/hooks` is a repository's hooks on a disk that
  ignores case, and git runs what is there.
- **A file that does not parse**, since every file is formatted ([above](#what-a-template-is)).
  From 0.8.0 the message names the file and its layer.
- **A Markdown file whose blocks do not fit**: a block for a place the file under it
  does not mark, blocks with no file under them, or marks that cannot be read
  ([A README a choice adds to](#a-readme-a-choice-adds-to)). Each would otherwise be
  words dropped from a README, or comments left in one, with nothing said.
- **A manifest in a format this CLI does not read**, an unknown key, or a config whose
  value for an option is not that option's first choice.

A stack nothing can be generated for (a framework formation does not have, a client for a
language without one) is reported with what the generator said, as the template's to fix.

One thing this does not cover: the project a template creates is its author's code. Its
`package.json` has scripts and dependencies, its Dockerfile and CI workflow do what they
say, and a Prettier configuration in it that is a module is run by the project's next
`formation sync`. Read a template you did not write before running what it made, as you
would any code you were handed.

## Checking one

```bash
formation check-template ./templates/api
```

```
warn  The template's "README.md" has "{{nmae}}" in it, which is not a variable formation
      writes in ... Found with: --auth oidc.
error The template's "src/server.ts" takes "postgresRepositories" from "./app", which is
      "src/app.ts", a file formation generates, and that file exports no such name ...
  fails  --api hono --auth none     1 error, 53 files
  fails  --api hono --auth oidc     1 error, 1 warning, 54 files
  ...
./templates/api would not make a sound project whatever is chosen. Nothing was written.
```

It puts together every combination of the template's options, exactly as `create` would,
and generates from the starter schemas. So everything under "What is refused" is found
here, in every layer, and not in whichever one a project happened to be created with.
Then it reads each project, the template's files and the generated ones together, for
what `create` cannot know is wrong:

- **A file imported that the project would not hold.** `import … from "./x"` in TypeScript
  and JavaScript, `mod x;` in Rust.
- **A package imported that no `package.json` lists**, or a crate used that `Cargo.toml`
  does not list. A file is held to the manifest nearest it and to every one above.
- **A name taken from a generated file that the file does not export** (TypeScript).
- **A `{{variable}}` formation does not have**, which would be written out as it stands.

From 0.8.0 it also formats every file as `create` does, so one that does not parse is found
in whichever layer it is, and three more things are said:

- **No `package.json` at all** beside what is generated or above it (or no `Cargo.toml`), with
  the packages one has to list. An error.
- **An `auth` choice that no layer has a file for.** For your information: a base that finds
  out who is calling by itself is right not to have one.
- **A tsconfig that has relative imports end in `.js`** where the config does not write them so.
  A warning, since only that one file is read and not what it `extends`.

A package that several files import and none lists is one finding, with one of the files and
the number of the others.

A finding names the file, and the choices it was found with where those are not all of
them. In a file formation generates it is an **error**: what is generated imports only
what the stack needs, so the template is what is missing something. In a file of the
template's own the first two and the last are **warnings**, since a build step may write
the file, an alias may reach the package, and a page may be written in a language that
uses `{{…}}` itself. A name a generated file does not export is an error wherever it is
taken, because what that file exports is on the page.

It passes when no combination has an error, and exits 1 otherwise. `--json` prints one
document: `ok`, the `diagnostics`, and `checked`, with the choices, the number of files,
and the errors and warnings of each combination. Through the MCP server it is the tool
`check_template`, which takes a template inside the directory the server runs in.

Nothing of the template is run, installed or written, which is what makes it safe to
point at a template somebody handed you, and what limits it. It reads imports from the
text and compiles nothing. It does not know whether the types agree, whether a function
is called with what it takes, whether a Rust path names something public, or whether the
Dockerfile, the workflow and the manifests for a cluster do what they say. Reading text
has two blind spots worth knowing. A line of code quoted inside a string that runs over
several lines is read as code, so a snippet that begins a line with `import` gets a
warning it does not deserve. And an alias is known from the `paths` of a tsconfig the
template holds, not from one that file `extends`. So the check is the first of two steps
and never the second:

```bash
formation create ./try --template ./templates/api --api express --auth oidc
cd try && npm install && npm test
```

That is what the CLI's own templates are held to, and by more than this: each is created
outside formation's repository from the packages as they would be published, installed,
tested, built into its image and run.

### Writing one where formation's authors cannot look

A template may hold what cannot be shown outside the place it is written for: a hardening
baseline, a registry's address, the way a network is laid out. Nothing here needs it to
be shown. The contract is this file and the check, both of which are in the packages, and
neither sends anything anywhere: `check-template` and `create` read files and write
files. A person or an approved coding assistant on that side can go round the loop
alone:

1. Copy the built-in template nearest to what is wanted (above).
2. Change it. Keep generated things out of it: no resource, route or table.
3. `formation check-template ./the-template`, until it passes with nothing left to read.
4. Create a project for each combination that matters, and run its own tests and build.
5. Keep the template under version control, with the version of formation it was checked
   against. A later formation may generate an app module with other exports, and step 3
   is how that is found out.

## Bringing projects up to a changed template

A project is not tied to its template once it is created. A change to the template reaches it
when somebody runs `formation upgrade` in it, with its work committed:

```bash
formation upgrade --template ../api-template --dry-run    # what would change
formation upgrade --template ../api-template
```

`--template` is given each time. Where your template is differs from one machine to the next,
so what a project's record (`.formation/manifest.json`) holds is the template's `label` and not
its path (from 0.8.0). That is how a run tells your template from another:

- One with another label, or one of formation's own, is refused before anything is planned, and
  the message names both. A project created before 0.8.0 has no label on record. Its first
  upgrade writes it, and until then only a template of formation's own is refused.
- `--change-template`, beside `--template`, says that the other one is meant (from 0.8.0). The
  project goes by it from then on. Files only the old template had are removed where nobody
  edited them, so read a `--dry-run` first. **Changing your template's label is this too**: every
  project needs the flag once.

What is the template's and what is the project's:

- **A file nobody edited** is replaced, and removed where the template no longer has it. A new
  file is added. One the project deleted stays deleted.
- **A file edited on both sides** is merged, a `package.json` by name and any other by line. Where
  one line changed on both sides the project's file is left as it was, with the template's text
  in `.formation/upgrade/`. Deleting that copy settles it (from 0.8.0): the file is not spoken of
  again until your template changes it once more. To have it settled in every clone too, the
  upgrade is run once more after that and what it writes is committed. A clone that has neither
  that nor a commit with the copy has the conflict open still (from 0.8.1).
- **`formation.config.json` is the project's from the day it is created.** A change to the
  `config` in your manifest reaches new projects only. One that existing projects need is theirs
  to make by hand, so say so where you announce the change.
- **A schema the project's config lists is never removed** (from 0.8.0). A starter schema you
  drop from the template stays in every project that has the resource, and the run says so. A
  starter schema you change is carried in like any file, as long as nobody edited it, and the
  project's resource is generated from it. Where the changed one does not go with the project's
  config (it points at a resource the project does not have), the run is refused with nothing
  written, and so is the dry run.
- **A module of yours that the project's config lists as a schema is left as it was**, with your
  version in `.formation/upgrade/` (from 0.8.1). The sync an upgrade ends in would run it
  before anybody there had read it.

Merging needs the text that was first written into the project, which is looked for in its git
history. Where an edit was made before the first commit it is not there, and the run says how to
make it again: create a project of the same name and options somewhere else, and hand it over.

```bash
formation create ../as-created --template ../api-template-as-it-was --name my-api
formation upgrade --from ../as-created --template ../api-template
```

For that create the template has to be **as it was when it last wrote the project's files**: check
out that commit of it in a folder of its own. The project's record says which version of
formation wrote it, and nothing of which version of your template. So tag the template when you
hand it out.

## Sharing one

A template is a directory, so it travels as one: a folder in a repository, a repository
of its own, or a package unpacked from a registry.

```bash
git clone https://example.com/acme/api-template.git
formation create my-api --template ./api-template
```

Fetching a template by a package name or a repository address in one step is not built
yet. Through the MCP server a template directory has to be inside the directory the
server runs in, like every other path it is handed.
