# formation: the product plan

[`plan.md`](./plan.md) is the design of the form compiler. This document is the layer above
it: what formation is for once forms are one generator among several.

**Decided 2026-11-27.** Formation is the home for whole-project generation: a front-end
app, its backend services and the infrastructure they run on, set up from configurable
templates and kept consistent by generators. The `generators-for-ai` repository, which
aimed at the same thing from the agent side, becomes a donor rather than a second product
(section 8 says what moves and what does not).

---

## 1. What the product is

One description of the data, every layer derived from it.

A project has a small number of things that are _decided_ (which framework, which
database, how it deploys, what the entities are) and a large amount of code that _follows_
from those decisions (forms, tables, validators, routes, clients, tables, manifests). Today
that second part is written by hand or by a model, once per layer, and the layers drift:
the form allows what the API rejects, the API accepts what the table refuses.

Formation generates the part that follows. It has three surfaces, and they share one
engine:

1. **Generate into an existing app.** `formation generate` writes a form.
   `formation resource` writes an entity's server side. Each run adds a folder to a project
   that already exists.
2. **Create a project.** `formation create` writes the skeleton those folders live in, then
   runs the same generators for each entity. `formation sync` keeps it in step afterwards.
3. **Be callable by an agent.** Every command describes itself as data and reports its
   results as data, so a coding agent can spend a few hundred tokens on a spec instead of
   tens of thousands on the code.

## 2. Two kinds of content, kept apart

A project template and a code generator are different products, and conflating them is how
scaffolding tools rot.

|                     | The skeleton                                    | The derived content                                   |
| ------------------- | ----------------------------------------------- | ----------------------------------------------------- |
| What it is          | repo layout, toolchain, app shell, server entry | forms, tables, routes, repositories, clients, tables  |
| Where it comes from | a template, chosen once                         | a schema, read every time                             |
| How often it runs   | once, at creation                               | whenever an entity is added or its schema changes     |
| Who owns the result | the user, immediately and completely            | the user, with regeneration while a file is untouched |
| How it is verified  | the created project installs, builds and starts | the output compiles and its behavior is tested        |

The ownership rule is the one the form compiler already has (`plan.md` §8): every write is
recorded by content hash, a file nobody touched is regenerated silently, and a file someone
edited blocks the run unless forced. That rule now covers every generated file, SQL
included. It is decided in one module (`packages/cli/src/write.ts`) and carried out by one
more (`packages/cli/src/deliver.ts`) for every command but the terminal rendering of
`formation generate`, which still holds its own copy of the writing steps (P2, in section
9). A project run takes the rule one step further: a file the config no longer produces is
removed when nobody edited it, and left in place with a warning when somebody did.

A template may contain nothing derivable. If a file in a template could have been produced
from a schema, it belongs to a generator, where it is tested once and stays correct for
every template that uses it.

A template is configurable by layers, never by conditionals inside a file. On disk it is a
`base/` and one folder per choice of each option it leaves open (`api/hono/`,
`api/express/`); a project is the base with the chosen folders laid over it, file replacing
file, with `package.json` the one file that is merged. A template's few variables (the
project's name, the CLI's version range, the framework's label) are substituted as text,
with one exception: into a `.json` file a value is written as the content of a JSON string.
So a placeholder in a template's `.json` file has to sit inside a string, and no value can
break the file or add a key of its own. Everywhere else (the README, a `.ts` file) the
value goes in as it is. Two rules follow, and they are what keep configurable templates
from becoming the combinatorial mess they usually are:

- **A layer holds only what the choice forces.** The Express layer of the service template
  is one file that puts the app on a port, and two dependencies. The entry point, the
  migration runner and the tests are written once, against that file's two functions.
  When a second choice would copy a file, the file is first split along the line the
  choice runs on.
- **Every choice offered is a golden project.** A layer no created project is checked
  through is a layer nothing checks, so adding a choice means adding its golden app.

## 3. The IR ladder

Each level adds what the level below could not know, and nothing is described twice.

| IR             | Adds                                                       | Status             |
| -------------- | ---------------------------------------------------------- | ------------------ |
| **FormIR**     | fields: types, constraints, messages, labels               | built (`core`)     |
| **Resource**   | which field is the key, which fields the server owns, CRUD | built (`resource`) |
| **Deployment** | services, their configuration, the datastores they need    | not started        |

A Resource does not copy FormIR's fields into a second model. It holds the same
`FieldNode`s and adds three facts beside them. So "optional" means one thing in the form,
the validator, the route and the column, because all four read one node.

Two consequences worth stating:

- **FormIR is misnamed now.** It is the field model for everything, not just forms. The
  rename is deliberately not done yet: it would touch every package while the form lane
  has work in flight. It is a mechanical change to make at a quiet moment.
- **A field can be server-owned.** `readOnly` (JSON Schema's keyword, and what a Zod
  `.readonly()` exports as) is carried on `FieldNode`. A resource leaves such fields out of
  what a client may send. A form generated straight from a schema still draws a control for
  them, because a form alone cannot tell an input from a record; the fan-out in section 9
  is what hands the form the input shape instead (`formation resource --state --ui`).

## 4. The seams

The form compiler's central idea is a fixed contract for the _generated_ code, so that N
state libraries and M UI kits cost N + M adapters. The same idea is applied wherever two
independent choices meet.

| Seam                | Between                                    | The contract                                                 | Status |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------ | ------ |
| state / UI          | a state library and a UI kit               | field, list, variant and form hooks (`plan.md` §6)           | built  |
| API / storage       | an API framework and a database            | the repository type (`server-kit`)                           | built  |
| meaning / framework | what an operation answers and what listens | the handlers module (`server-kit`)                           | built  |
| client / server     | a caller and the routes it calls           | the client: the server's own types, and replies to switch on | built  |
| service / platform  | a service and where it runs                | the Deployment IR                                            | open   |
| language / language | one service and the same one in another    | the wire: what a client is answered, body for body           | built  |

The repository contract is the new one. Generated routes call a repository _type_; a
database adapter's job is to implement it; an in-memory implementation is generated beside
the type so routes run and are tested before any database is chosen. One route spec is run
against every implementation, and it is the definition of the contract: where two
implementations could honestly differ (a field that may be absent _or_ null, which a
database stores as a single NULL), the contract picks one answer and the spec pins it.

The handlers module is what keeps the API axis honest. What each operation answers (the
status, the body, how a key is read out of a URL) is emitted once by the kit as functions
from a request's parts to an answer, with no web framework in them. An API adapter emits a
binding: it hands a request's parts to a handler and turns the answer into its framework's
response. It chooses no status, so whatever a handler is asked, two adapters answer alike,
and adding a framework is one emitter (200 lines for Hono, 308 for Express, 281 for
Fastify). What a binding does have to get right is reading a request: a body up to the size the handlers declare
(100 kB) and no further, so that a body over it, one that is not JSON and a key that cannot
be decoded all reach a handler as values and are answered in its words, not the framework's.
What frameworks can still differ in is what each settles before a handler is asked.
Express inflates a compressed body and decodes by the charset a request declares, refusing
one it does not know, where Hono and Fastify read the bytes as UTF-8 and look at neither
header; Express answers `OPTIONS` itself, where the other two have no such route;
Fastify answers a `Content-Type` that is no media type at all itself, a 415 in its own
words, where the other two hand the handlers a body they did not read, for a 415 in
theirs; and
Fastify decodes a path before it looks for a route, so a key that cannot be decoded is
its own to answer unless the instance was made to rewrite the path first, which the app
module generated for a project does. The golden project pins those in a spec named for
them, so the list is one someone can read. The third adapter (Fastify) was the test of the
seam: the routes spec was run against it as generated, before anything was adjusted. Of
346 cases across the three frameworks, the six that failed were these differences and
nothing else. The extraction was
made when the second adapter (Express) was about to repeat the first, which is the rule
`state-kit` and `ui-kit` were made by.

The last seam in the table is the one a second language made necessary. Within
TypeScript, two frameworks agree because they share the handlers. A Rust service shares no
code with a TypeScript one, so nothing shared can keep them in step, and the contract has
to be what a client can observe: the status, the address of a created record, the body,
down to the path and the wording of each issue. The Rust target (`api-axum`) generates
the whole of a resource itself (the types, a reader that restates the schema's rules, the
repository trait, handlers and routes) and is held to that contract by comparison. The
golden project generates both services from one schema and asks them the same things:
every value of each example replaced by each of 124 values chosen for the edges where
validators part, on a create and on a replace; a record's life as a transcript; bodies
that are not JSON at all. About 18,000 bodies, and the answers are compared as text. The
first run of that comparison is the argument for it. It found that the generated Zod
counts a text's length in code points where the Rust had been written to count UTF-16
units, that axum hands over a path parameter already decoded, and three mistakes in the
emitter the six ordinary schemas never reached. None was visible in a test written by
hand, because each was a thing its author believed.

What is left after it is a short list, pinned from both sides in the same file. A body
JavaScript can parse and Rust cannot (half a surrogate pair, a number past a double,
nesting past the JSON reader's own limit) is refused by both, as invalid by one and as
not JSON by the other. Zod tells a value of the wrong type that it is also too short,
where it has a length; Rust says the first and stops. And a path with no route is each
framework's own 404.

Run on a Postgres server, the same comparison found something that was not about Rust. A
uuid in a field that is not the key came back in lower case from a `uuid` column and in
the case it was sent from the in-memory repository, in TypeScript as in Rust: two
repositories behind one contract, giving one record two spellings. Both in-memory
repositories now hold a uuid as the number it is, and the golden API pins it on each.

The API's description of itself is derived the same way, and for the same reason: a
description is only worth having if it cannot fall behind what it describes. It has two
halves. What a body looks like is the validator's business, so the generated `openapi.ts`
restates no schema; it asks the validators the routes run for their JSON Schema, when the
document is asked for. What the routes are (which paths, which statuses) is the handlers'
business, and that half is emitted by the kit from the same questions the handlers module
asks of the resource. OpenAPI 3.1 is the target because it describes a body with JSON
Schema itself, which is what a validator exports; under 3.0 every schema would need
translating, and a translation is one more thing to be wrong. The limit is JSON Schema's
own: a refinement or a transform in an authored Zod schema has no word there, so it is
enforced by the server and not described, and the document can allow a body the server
answers 422. A Rust service has no validator to ask when it runs, so the same question
is asked when it is generated, of the validator a TypeScript service would have had, and
the answer is written into the module. The golden project validates the document against
the specification's schema, then validates the server's real answers against the document.

The client / server seam is a generated client that imports only types, and imports them
from the server's own modules, so the two sides share declarations rather than agree about
them. One type it derives instead: a record as it travels, with each `Date` as the ISO text
JSON carries it as, because that is what a caller receives. A validation failure arrives as
issues at each failing value's dotted path
(`lines.0.sku`), which is the spelling the generated forms bind fields by. A generated form
takes those issues as they are: `onSubmit` may answer with them, and the form puts each
beside the field at its path, under any of the state libraries. `formation resource` writes
that form too, for the resource's input, beside the client. What is still written by hand
is the three lines between them: an `onSubmit` that calls the client and returns its
issues.

## 5. The stack registry

The registry (`plan.md` §5) is the single list of what exists, and both halves of a stack
are in it: frameworks, state libraries, UI kits and schema libraries on one side; API
frameworks and databases on the other. The rules are unchanged:

- `planned` is a status, not an absence. `--db sqlite` answers "on the roadmap", an
  unknown id answers "unknown".
- An entry is `available` only when an adapter exists, and a test fails if the registry and
  the adapter maps disagree in either direction.
- Axes joined by a contract need no compatibility table. Every available API framework
  works with every available database, by construction.
- A framework carries its language (`axum` is Rust; the others are TypeScript), so there
  is no `--language` flag and no way to ask for a combination that cannot exist. What a
  language does not have yet (for Rust: a client) is refused by name when it is asked
  for beside a framework of that language.

## 6. Verification

"Output always compiles" is the product's promise, and it is only worth making when
something checks it. Each kind of output has a checker that is the real consumer of that
output, not a parser:

| Output          | Checked by                                                          |
| --------------- | ------------------------------------------------------------------- |
| TypeScript      | `tsc` under the strictest common settings, against real packages    |
| React forms     | rendered and driven in a DOM, per UI major                          |
| Hono routes     | driven through Hono's own request handling, in process              |
| Express routes  | the same spec, over HTTP on a local port                            |
| Fastify routes  | the same spec again, over HTTP on a local port                      |
| Rust (axum)     | clippy with warnings denied, for every subset of the operations     |
| Rust service    | its answers compared with the TypeScript service's, body by body    |
| Postgres tables | executed in Postgres (PGlite), then inserted into                   |
| Postgres SQL    | every example written through node-postgres to a Postgres server    |
| Dockerfile      | built, run alone, asked, inspected, stopped                         |
| compose         | brought up, written through, taken down and brought up again        |
| Kubernetes      | deployed on a cluster (k3s), written through, every pod replaced    |
| Network policy  | on that cluster: a way in taken away, a stranger left unanswered    |
| A deploy        | a second version with a migration, asked from outside throughout    |
| Going back      | the first version again over the second, on the migrated tables     |
| A machine lost  | both servers evicted: the second refused until the first is back    |
| Terraform       | formatted, valid, its own tests against providers that make nothing |
| AWS overlay     | deployed on a cluster, with a stand-in for what Terraform makes     |
| The whole app   | all of the above, and its front asked under compose and on k3s      |
| AWS, for real   | `pnpm prove:aws`, by a person signed in: applied, asked, destroyed  |

Two rules follow, and they are not negotiable in review:

1. **Nothing is offered that is not golden.** A stack, a template or a generator is listed
   as available only when a golden project generates it, typechecks it and runs it in CI.
2. **Cross-layer agreement is tested, not assumed.** The server golden project inserts a
   record _the API accepted_ into _the table the same schema produced_. Generating both
   from one description is the claim; that test is the evidence.

A golden project is evidence about the schemas it holds. What the design claims of
_every_ schema is held separately, in [`laws/`](../laws), against schemas made at random
from fixed seeds: that reading one never drops a field and never throws, that generating
is a function, that each choice (UI kit, state library, API framework) changes the files
that are its own and no others, that every reader of a resource's description names the
same fields, and that a run after a run changes nothing. The seams of §4 are claims of
that kind, and a seam nothing tests is a seam until somebody reaches round it. The laws
are about the generator. What is generated is still run only for the golden schemas, and
laws over that (a record through its form and back, three repositories giving one answer)
are the gap here.

## 7. What exists

After the branch that adds this document:

| Package            | Role                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `core`             | FormIR, ComponentIR, the state/UI contract, diagnostics                                                    |
| `registry`         | both halves of the stack, with `planned` and `available`                                                   |
| `ingest-*`         | Zod, JSON Schema, OpenAPI in                                                                               |
| `schema-zod`       | a Zod validator for inputs that had none                                                                   |
| `state-*`          | zustand, formstand, react-hook-form (TanStack Form on the form lane's branch)                              |
| `ui-*`             | MUI 7 and 9 (shadcn/ui on the form lane's branch)                                                          |
| `resource`         | the Resource IR and its derivation from FormIR                                                             |
| `server-kit`       | the model module, the repository contract, the in-memory repository, the handlers every API adapter binds  |
| `api-hono`         | Hono bound to a resource's handlers, and the app that mounts a project                                     |
| `api-express`      | Express 5 bound to the same handlers, and the app that mounts a project                                    |
| `api-fastify`      | Fastify 5 bound to the same handlers, as a plugin, and the app that mounts a project                       |
| `api-axum`         | a resource as a Rust module for axum 0.8: types, a reader that restates the rules, trait, handlers, routes |
| `db-postgres`      | a table for a resource, and the repository contract implemented on it                                      |
| `client-fetch`     | a typed fetch client for a resource's routes                                                               |
| `cli`              | `generate`, `resource`, `create`, `sync`, `add`, `describe`, `wizard`; delivery and the ownership manifest |
| `project`          | the project config file, and the templates a project starts from                                           |
| `mcp`              | the generators as MCP tools                                                                                |
| `create-formation` | `formation create` under the name `npm create` looks for                                                   |

```bash
formation resource ./schemas/order.json --api hono --db postgres --client fetch --openapi
```

```
src/server/orders/
  schema.ts       the Zod validator: re-exported for a Zod input, generated for a document
  model.ts        the input validator, and the record, input and key types
  repository.ts   the repository type, and an in-memory implementation of it
  handlers.ts     what each operation answers, with no web framework in it
  routes.ts       Hono, Express or Fastify, bound to those handlers
  table.sql       the Postgres table
  repository.postgres.ts   the same repository type, implemented on that table
  client.ts       a typed fetch client for the routes
  openapi.ts      the routes described, as part of an OpenAPI 3.1 document (--openapi)
  example.ts      two request bodies the input validator accepts: what a test writes with
  index.ts        the folder's public API
```

`example.ts` is what lets generated code be tried and not only compiled. It holds a body to
create a record and a body to replace it with, both made from the schema: a text within its
lengths, a number within its bounds, one of an enum's options, text written to match a
pattern. Two fields of one kind are given two values, so that a value stored under the
wrong field comes back visibly wrong. A created project's tests walk every resource's
example through create, read, list, replace and delete, in memory and on Postgres, so a
resource is written to by the project's tests from the run that adds it.

Where the rules do not say what a valid value is, the schema can: an example it states is
used as written, checked first against the rules the IR does carry. `examples` on a
property or on the schema itself in a document (`example` in OpenAPI 3.0),
`.meta({ examples: [...] })` in Zod. When a required field has no type, is a `Date` no
JSON body carries, or has a pattern nothing here can write text for, no example is
generated and the run says which field stopped it (`resource/example-missing`). The same
is said when an authored Zod schema, asked about the example made for it, refuses it: it
has a rule only its code states. It is not
generated for a resource without the `create` operation either: there would be no record to
try the rest on.

The record type takes the resource's bare name, so one Zod export is renamed on its way
in: a schema exported under exactly that name (`export const User = z.object(...)`) is
re-exported from `schema.ts`, and from the folder's index, as `userSchema`.

`formation suggest` is the one command that asks a service anything: TypeSafe's Jev, for
what a schema's names mean that its keywords do not say. It is kept apart from the rest. It
prints flags and keywords and writes nothing, no generator reads what it says, and a test
reads every package's source and holds that the one module it asks through is the only one
that names `fetch` or imports anything that opens a connection. What is
possible is asked of the generators, what a name means is asked of the model, and what
follows from an answer is decided by a table in code (`packages/cli/src/suggest-questions.ts`,
which also holds every word that is sent).

## 8. What comes from generators-for-ai

That repository reached milestone M7 in July 2026 with a different centre of gravity:
agents first, forms as a proof of concept. Its ideas divide cleanly.

**Adopted (milestone P5, done).** These are what make a generator usable by an agent. They
were rebuilt here on this codebase's own run and registry rather than copied across:

- a machine-readable manifest per generator (inputs, options, outputs, degradations)
- `--json` structured results, whose `problem` field separates bad usage from bad input
  (the exit code does not: every failed run exits 1)
- an MCP server exposing each generator as a tool that writes the files and returns their
  paths and sizes, and their content only on request
- skills that teach an agent when to reach for a generator instead of writing code

**Superseded here.** Built again on this codebase's IRs rather than ported, because the
port would have brought a second field model with it:

- the DataModel IR: FormIR plus Resource cover it, with constraints and messages it lacked
- `sql-migrations`: `db-postgres`, which carries bounds, lengths and enum checks into the
  table and says which rules it could not carry
- the JSON Schema input adapter: `ingest-json-schema`

**Left where it is.** Its port of formstand-cli's form emitters stays in that repository.
The formstand-specific generator remains formstand-cli; in formation, formstand is one
`--state` among several.

One of its stated non-goals is reversed by this plan: it declared itself "not a scaffolding
tool". The reasoning behind that non-goal is kept as section 2's rule instead. Templates
are allowed, and may contain nothing derivable.

## 9. Milestones

Each one ends with something a golden project checks.

- **P1. A resource's server side.** ✔ The Resource IR, the repository contract, Hono
  routes, a Postgres table, `formation resource`, and `examples/golden-api`. Express
  followed as a second API adapter, which is when what an operation answers moved out of
  the Hono adapter into handlers both bind. Fastify is the third, and needed nothing moved.
- **P2. Postgres behind the contract.** ✔ A repository implementation for Postgres, emitted
  by `db-postgres` from the same column map the table is emitted from. The route spec that
  passes against the in-memory repository passes unchanged against Postgres, and the
  generated code imports no driver: it is typechecked against node-postgres and PGlite.
  Still open from this milestone: moving `generate.ts` onto the shared ingest and delivery
  modules, which waits for the form lane's branch to land.
- **P3. The fan-out.** ✔ `--client fetch` writes a typed client beside the routes, tested
  against them in the golden project. A generated form shows a server's issues beside its
  fields: "apply these issues" is in the state contract as what `onSubmit` may answer with,
  implemented by every state adapter. `formation resource` with `--state` and `--ui` also
  writes the form for the resource's _input_ shape, checked by the routes' own input
  validator; the form pipeline takes a field model as well as a file for that
  (`formFrom`). The golden forms project generates a resource with its form under every
  target stack, submits the form through the generated client to the generated routes, and
  sees the routes' own message beside the right field. The same form edits: it is opened on
  a record the client returned (`reset(orderValuesFrom(record))`) and what it submits goes
  to `update`, and the golden project does that under every stack and reads back a record
  with one field changed and no other. Both things this milestone left open are closed under P4:
  a project's config asks for forms (`web`), and the page that joins form and client is
  generated.
- **P4. A second kind of component.** ✔ for a table. `formation resource --list table`
  writes `<Name>ListTable.tsx` from the same ComponentIR, the same UI adapters and the same
  printer as a form. The question this milestone was there to answer, whether ComponentIR
  is general or only form-shaped, is answered: the model needed nothing added. What was
  added is one more thing asked of a UI adapter (`table`, beside `form`, `list` and
  `section`), an assembler beside the form's (`assembleListTable`), and one printer fix (a
  property that is not an identifier is reached with brackets). The table is typed by the
  client's record and not the model's, since a date is text by the time a page has it. The
  golden forms project renders one under every target stack from what the generated client
  listed. `--list page` writes the page around it: `<Name>ListPage.tsx`, which is markup and one
  call, and `use<Name>ListPage.ts`, a hook that loads a page of the list at a time, opens
  the resource's form on nothing or on a row's record, saves through the client, asks
  before a removal, and has one sentence for every reply the client can give that is not
  the one a call was made for. It narrows the list with a control for each field the
  routes narrow by that someone would type or pick (prose by what it contains, from
  0.8.2, and not a date, which wants a range), and with two controls, a least and a most, for each field the routes
  narrow to a range of, but for the key: a number typed and held to the routes' own rule
  and words (the CLI hands the hook the patterns and the messages from where the routes
  have them, for a field's own whole number as for an end of a range, so they are stated
  once and the hook's emitter states none), a day picked from the browser's own date input
  and refused beside its control where what it holds is no day the routes read,
  and a point in time picked as a day of whoever is looking, sent as that day's first or
  last millisecond. The ends are held where the fields are, under the routes' own names
  for the parameters, so there is one narrowing and one way to ask for it:
  asked for on Apply and not as they change. It puts the list in order from the table's
  headings: the heading of a column whose field the routes sort by is a button (MUI's
  `TableSortLabel`; under shadcn its `Button` with an arrow that is a character, so
  nothing is added to install), which asks for the list from the smallest, then from the
  largest, then in its own order again, from the list's start each time, and whose cell
  says which in `aria-sort`. The hook holds the order beside what the list is narrowed to
  and sends it with every list call; it names no field, since a heading hands it one typed
  by the client's own sort. A table with no such column is written as it was, and its page
  holds no order. And it
  opens a row in `<Name>Details.tsx`, a third kind of component: one record, each name
  beside its value, with the groups and lists a table has no column for, and a value of one
  of several shapes as the one it has, wherever the form can fill it in (0.8.2; filled in and
  read back in a browser by the journeys of `examples/golden-app-fullstack` and
  `examples/golden-app-fullstack-shadcn`). The table
  and the record read a value through one function, so the two cannot write it differently. Where
  the resource can be read one at a time there is a second page, `<Name>DetailsPage.tsx`
  with its own hook, which is handed a key as text and asks for that record: the page an
  address leads to. It imports no router. Whatever routes the app hands it the key and a
  link back, and hands the list's page an `onView` that goes there; the whole-app template
  does both from the generated `pages.tsx`, at `/<resource>/<key>`, and shows it to
  whoever the resource's `read` rule lets through. The list's page is the first generated component made of other generated
  components, and the first that does something no caller hands it. Two things were added
  to make it: a client adapter now says what each of its methods can answer (so a page is
  written with a sentence for each and for no other, and a client that gains a reply stops
  the page compiling), and a form takes an `onCancel`. The page is written to match what
  its resource can do, so there are several of it; the golden project renders the fullest
  under every target stack, against the generated routes, and compiles four reduced ones.
  Still open: a range of a point in time to the hour or the minute (the routes and the
  client take one to the millisecond, and the page draws days), an order or a narrowing that outlives the page (both are the hook's own state,
  and neither is in the address) and a card view. A project asks for all of this in one place: a `web`
  section in `formation.config.json` (`ui`, `state`, `list`, and `app` for a module that
  lists every page with whom it is shown to; beside a service in Rust, `out` for the
  folder it is all written under), which `sync` and `add`
  apply to every resource, each getting what its operations give it a use for. It is one
  section for the project and not a key per resource, because what it holds is the app's
  choice of libraries. In a project the page is written knowing the resource's access
  rules, which a single `formation resource` run cannot be told, so this is the first
  place a generated page has a sentence for a caller the routes refuse. Still open here: a
  template whose project can compile what the section writes (React, the UI library, JSX),
  which is the whole-app template.
- **P5. The agent surface.** ✔ `formation describe` (the CLI as JSON, read off the program
  and the registry), `--json` on the five commands that generate (one document on stdout
  and nothing else there, for a command line the parser refuses too; stderr carries
  whatever a schema module prints), `@formationjs/mcp` (six tools over stdio, results that
  list files without their text, and every path a run reads, runs or writes confined to
  the directory the server was started in, the paths a project's config names included),
  and `skills/formation`. Done ahead of P3 and P4 because it does not wait on the form
  lane, and because it is the half of the goal nothing else serves. The golden project
  starts both built binaries as subprocesses.
- **P6. A whole project.** ✔ for a service. `formation.config.json` names a project's
  resources and stack; `formation sync` regenerates all of them and `src/app.ts`, the
  module that mounts them, in one delivery; `formation add` puts a resource in the config
  and syncs; `formation create` writes a project from a template. The `service` template is
  an HTTP API on Hono, Express or Fastify (`--api`, a template option: see section 2) and Postgres
  that runs on an embedded Postgres with nothing installed. `examples/golden-app`,
  `examples/golden-app-express`, `examples/golden-app-fastify` and
  `examples/golden-app-oidc` (the `--auth` option: see section 10) are its committed output,
  one per choice: CI recreates
  each, typechecks it, tests it on memory and on Postgres, bundles it and talks to the
  running bundle over HTTP, across a restart. The project's own tests write as well as
  read: they take each resource's generated example through every operation it has. CI
  also breaks the generated storage seven ways a generator could (a delete that deletes
  nothing, two values stored in each other's columns) and checks that those tests fail. A
  schema change is written as a numbered migration. The created service applies each migration as one transaction (which a file
  with its own `BEGIN` or `COMMIT`, or a statement that cannot run inside one, would
  break), sets up a database that has no tables at all, and will not start over pending
  migrations on any other, a database with tables and no record of migrations included.
  The `create-formation` package exists, so `npm create formation` works once the packages
  are published. The `fullstack` template is the service with a Vite and React app laid
  over it (a template may now stand on another: it is read as the lower one's files with
  its own on top), mounting the generated module that lists every resource's page.
  Created with `--auth oidc`, its app signs somebody in at an OpenID Connect provider
  (code flow with PKCE, the token in memory only) and learns the viewer's subject and
  roles from the
  service's own `/whoami`, so a page and its buttons follow the service's rules and not a
  second reading of a token; a provider to develop against is started with `npm run dev`.
  Its app is deployed from the project's one image, started a third way: a front on
  Node's own modules that serves the built app, hands `/api` to the service, sends a
  Content-Security-Policy with no `unsafe-inline`, and tells the app its settings as the
  page is served, so the image is built once and deployed anywhere. It is in the compose
  file and in the Kubernetes base, under the server's own restrictions.
  Still open there: renewing a sign-in without leaving the page. A way in from outside
  the cluster is there for AWS (P7), and elsewhere is the project's to add. A sign-in by client
  certificate with no provider in between is there (`--auth client-certificate`), and has
  not been run behind a real proxy. It can be held to who issued the certificate
  (`CLIENT_CERT_ISSUER_HEADER` and `CLIENT_CERT_ISSUERS`, both or neither), since a proxy
  whose bundle holds more than one authority lets any of them write anybody's subject;
  on AWS, Terraform requires the list (`client_issuers`) with the bundle. That was
  applied to AWS on 10 December 2026 (P7). In every project that asks who is calling, a header that says so
  and arrives twice names nobody, as does one in a request of a hundred header lines or
  more (Node drops lines past a count without saying so) and one with a byte that is not
  plain text, read the same in TypeScript and in Rust. A service that checks tokens does
  not start when told to fetch the provider's keys over plain `http://` from another
  machine, unless a development provider's host is named again for it
  (`OIDC_JWKS_UNENCRYPTED`). What serves
  the app hands `/api` on with the request's header lines as they arrived, a repeat as a
  repeat, and refuses a request with 94 or more (`431`), so the service behind the app
  rules on what the app was sent: at most 99 lines, under its hundred. It no longer
  carries the headers a request's `Connection` names, and sends one `X-Forwarded-For`
  and one `X-Forwarded-Proto`, which nothing generated decides anything from. And it
  hands on a header only when the header is on a list, where it once handed on every
  one it did not take off (a finding of a review by a reviewer model, under NIST SC-7): what says
  what a body is, what a deployment adds in `API_FORWARD_HEADERS`, and what says who is
  calling, which is `authorization` in a project that checks tokens and, in one that
  goes by a certificate, the headers the service's own settings name, read from the
  same settings. A header nobody named stops at what serves the app, and so does every
  header that says who is calling where it was told of none.
- **P7. Deployment.** Begun, from the end that needs no decision. A created service has a
  `Dockerfile` (three stages; what runs is the bundle, what it imports and the
  migrations, as an unprivileged user, with a health check), a `compose.yaml` (that image
  beside a Postgres server, with migrations applied by a service of their own before the
  API starts) and a CI workflow for GitHub (install from the lock file, typecheck, test,
  build, list every installed package as a CycloneDX SBOM kept with the run, build the
  image). Every image a project starts from is a build argument (`NODE_IMAGE`,
  `RUST_IMAGE`, `RUNTIME_IMAGE`, and `POSTGRES_IMAGE` under compose), for a place that
  may not pull from Docker Hub. The three a Dockerfile starts from are each named by tag
  and digest, so a project is built on the image that was looked at; a build argument
  names a hardened image from an approved registry in their place, by its digest there,
  and no such image is named or tried here. `pnpm check:images` asks whether each digest
  is still the one its tag names, weekly on CI and not of every pull request, and the
  unit tests hold that no template names an image it is built on by tag alone. The
  Postgres beside a project is still named by its tag: it is in a compose file, a local
  overlay and a workflow, none of them deployed, and the clean-room journeys hand a
  cluster the image by that tag. They are template files: written once, the project's own, the
  same for every choice of `--api`. The clean-room check builds the image from the
  project's own Dockerfile, runs it alone, then brings the project up with its own
  compose file and takes every resource's example through the API on a real Postgres,
  across a `down` and an `up`. That is also the first time the generated SQL meets a
  Postgres server and not the embedded one.

  Then a cluster. A created project has `deploy/kubernetes`: a kustomize base (two
  servers behind a Service, the migrations as a Job, pods that are not root and cannot
  write to their own disk) and an overlay for a cluster on one machine, with a Postgres.
  The base also shuts the project's pods in: a default-deny NetworkPolicy picked by the
  project's label, and one policy for each thing a pod needs (DNS, the database, the
  identity provider, the app to the server), written beside what needs it. A cluster
  takes a policy whether or not anything enforces it, so the journeys ask
  (`shutIn`, in `scripts/rollout.mjs`): the servers answer from outside only while a
  policy lets that in, and the database leaves a pod that is nothing of the project's
  unanswered. On EKS the overlay turns enforcement on. That part is read from AWS's
  documentation, and on 10 December 2026 a pod that was not the project's could not
  reach a server there (P7, below).
  Kubernetes came before any one cloud for a reason that is about checking and not about
  taste: it is the one target that can be stood up whole in CI. The clean-room journeys
  start k3s in a container, deploy with the four lines the project's own file gives, write
  through the Service, replace every pod including the database's, and read back what was
  written. They also deploy a second version over the first (a field added to a schema,
  the migration `sync` writes, the image built again, the same lines with the overlay's
  tag changed), which replaces the servers one at a time, while asking them from outside
  the cluster without a break, on new connections and on kept ones
  (`scripts/rollout.mjs`). The Job has to apply the migration, the pods of the new image
  have to wait for it, and the pods of the old one have to go on answering on the changed
  table. Then they go back: the first version is deployed again over the second with the
  first deploy's lines, asked the same way. Nothing undoes a migration, so that is the
  older code on the newer tables. A server that finds the database has had migrations it
  does not hold says which and starts, since going back is what is done when a release
  is wrong and a server that refused would make that an outage. The older version has to
  read and replace a record the newer one made, and what the newer one stored in its own
  column has to be there afterwards, which the database itself is asked. Last, the
  servers are evicted as a machine being emptied evicts them. A rollout never takes both
  at once and an eviction does, unless a PodDisruptionBudget says otherwise, so the base
  has one (one server at a time, and a server that is not ready may always go), and the
  journeys check that the second eviction is refused until the first server has been
  replaced. Where the two servers run is not said: spreading them over machines costs a
  second machine on a cluster that makes them to order, and is the overlay's to ask for.
  Asking during a rollout found what a slower
  one by hand had not: every rollout refused requests, because a pod is told to stop at
  the moment the cluster starts telling whatever sends it requests, and a server that
  stops at once refuses the ones still on their way. A created server now goes on
  answering for `DRAIN_SECONDS` first (5, set in the base manifest and nowhere else),
  saying `Connection: close` on every answer so that a client with a kept connection
  makes its next one to a server that is staying. The manifest also says how long a pod
  is given to stop (`terminationGracePeriodSeconds`: 75 for a TypeScript server, 80 for a
  Rust one, 45 for an app's front), which is each one's own stop at the outside and a
  margin: left at Kubernetes' 30 seconds a pod was killed before one slow request and
  the work behind it were done, with nothing said. Not yet asked of a cluster. Terraform for a cloud can be validated without an account and cannot be run
  without one, and nothing is offered here that has not been run. The first manifest
  tried was the case for that rule: well formed, and refused by the cluster, because the
  image ran as a user given by name and a cluster told to refuse root cannot tell that
  such a user is not root. Both Dockerfiles now give their user by number.

  Then a cloud: AWS, chosen as the one most teams ask for first and the hardest of the
  large three to fit, so that a layout that fits it fits the others. A created project
  has `deploy/terraform/aws` (a VPC, EKS in Auto Mode, RDS for PostgreSQL 18, ECR) and
  `deploy/kubernetes/aws`, an overlay of the same base. The two meet in three places:
  Terraform writes where the registry is and who signs the database's certificate as
  two files beside the overlay, and puts out the database's URL, which the overlay's
  pods are given as a Secret. Terraform makes the place and `kubectl` puts the service
  in it. Terraform does not reach into the cluster, because a provider configured from
  a cluster the same apply creates is the arrangement its own documentation warns
  against. The rule about cryptography holds there too: RDS's default key exchange is
  classical, and the parameter group sets the post-quantum one alone, with TLS 1.3 as
  the floor, and the URL has the certificate and the name checked.

  This is the first thing offered that CI cannot run whole, so what it is held to is
  said in three parts. In CI: the project's Terraform is formatted, valid, and passes
  its own tests against providers that make nothing (no public address, encryption on
  and with the project's key, the key exchange, deletion protection). In CI: the overlay is deployed on the cluster
  the journey already has, with a stand-in for each thing Terraform would have made,
  and a database answering under a name its certificate is not for is refused before
  one that checks out is accepted. By hand: `pnpm prove:aws` creates a project, applies
  its Terraform to a real account, deploys, asks the cluster, the service and the
  database, and destroys all of it. The Terraform and the overlay are the same files in
  both templates, and a test holds that, so one apply speaks for both languages.

  The manifests are template files, one set in each template, like the Dockerfile and
  the compose file: they hold what is decided once (how the image is started, how it is
  migrated) and nothing that follows from a schema. So there is still no Deployment IR,
  and that is now a choice rather than a postponement: with one target there is nothing
  for an IR to be common to. A second target is when the two sets of files are compared
  and what they share is given a name.

  What has not been done: the workflow file has never run on GitHub (its commands have,
  in a clean container), Terraform's state has no shared backend, and no pipeline
  deploys.

  In front of the Service on AWS there is now a way in (`door.tf` and
  `deploy/kubernetes/aws-door`): a load balancer, a certificate, and the check of
  callers' certificates. It was applied in the run below, in front of a `rust-service`
  project that goes by a certificate: callers without a good certificate were refused,
  and one with a good certificate could not pass as somebody else by sending the header
  themselves. Not applied: a certificate AWS issues and a name pointed at it, the FIPS
  policy, and GovCloud.

  That was by hand. `pnpm prove:aws` now has a `door` stage that does the same, so the
  next change to `door.tf` is held to it by one command. The stage was first run
  against AWS after the three before it on a stack of its own: 42 of 42 held, and the
  stack was destroyed with nothing left. It was run again on 10 December 2026 (below).

  `pnpm prove:aws` has passed twice, whole: a `rust-service` project applied to
  `us-east-1`, deployed, 13 of 13 asked of it held, and destroyed with nothing left. The
  first of them found two faults in the generated Terraform on the way (the cluster's
  maker could not sign in to it, and no second plan was empty), both fixed and held by
  Terraform's own tests.

  It has passed once more on an app (`--template fullstack`: the TypeScript service, a
  React app in front of it, and the way in leading to what serves the app): 9, 8, 16 and
  45 asked of its four stages, all held, and destroyed with nothing left. That is the
  first time anything of the TypeScript templates was applied. Its image was built from a
  copy of the project that names this repository's packages as tarballs, since none is
  published, which is the one thing about it a user's own build would not have. Nothing
  has been applied in GovCloud.

  After those runs the deployment was hardened against a security review (by a reviewer
  model: no outside firm has audited any of this), and that work
  was applied nowhere until 10 December 2026 (below): a namespace per project that
  enforces the `restricted` Pod
  Security Standard, requests and a memory limit on every container, DNS and the
  identity provider's port no longer open to any address (a project that checks tokens
  is refused by the cluster until it says where its provider is), no default for the
  region or for who may reach the cluster or the way in, logs of the control plane, the
  network,
  the database and the load balancer kept a year, a listener and a target group that are
  replaced when the check of certificates changes, and actions pinned by commit. What
  holds it is Terraform's own tests, `scripts/overlay-rules.mjs` over what the overlays
  build to, and the clean-room jobs on a cluster that enforces the standard.
  `pnpm prove:aws` was changed to follow and to ask each of AWS, and was run on 10
  December 2026. Six things only an apply shows, and a created project's README names
  them, with what that run showed of each:
  that the load balancer's logs are delivered, under either of the two names AWS has
  for what delivers them; that S3 takes that bucket's policy wherever it is applied,
  since it names a service S3 may not know everywhere; that RDS takes `log_connections`
  as PostgreSQL 18 spells it; that the network's log is written at all by a role that
  may do nothing else; that names resolve on a cluster in Auto Mode, where they may be
  asked at the one address AWS documents, which is AWS's arrangement and held on 10
  December 2026; and the order things are replaced in when the check of
  certificates is turned off. What is still not done is said where a reader of a created
  project will find it: the service's own log, the record of who changed what included,
  is not sent anywhere that keeps it; and the database's password was in Terraform's state
  and in a Secret and was never changed. Both have been done since (below).

  The third thing that review found undone, that nothing was encrypted with a key of the
  owner's, has been done since, and was applied nowhere until 10 December 2026. The
  configuration
  makes one key in KMS for a deployment (`keys.tf`), the account's own, with rotation
  on, and the database, what the cluster's API stores, the registry, the three log
  groups in CloudWatch and the bucket callers' authorities are read from are under it.
  One key and not several, so that there is one policy to read and one rotation to show,
  and the policy does what several keys would: IAM says who may run the key, it can be
  used only through RDS, ECR, S3, CloudWatch Logs and (since the database's password
  came to be kept under it, below) Secrets Manager in the deployment's region, and
  CloudWatch Logs is held to the deployment's own groups. `key_arn` names a key a
  program already holds, and then none is made. The load balancer's logs stay under keys
  S3 holds, which is the only kind of bucket a load balancer writes its logs to. KMS
  waits seven days before deleting the key of a deployment declared disposable and
  thirty before deleting one any other way, so a destroyed stack leaves a key pending
  deletion: `pnpm prove:aws` was changed to expect that and to ask AWS what each thing
  is encrypted with, and was run on 10 December 2026. What holds it is Terraform's own
  tests,
  each new assertion tried against the fault it is there for. What only an apply shows
  is named in a created project's README: that the policy, which is narrower than the
  examples on AWS's pages, lets each service in; that whoever applies is allowed all the
  key asks of them; that the logs go on being written and can still be read; that a load
  balancer reads callers' authorities from a bucket under a key; that the machines pull
  images from a registry under one, with nothing given to their role for it; and that a
  cluster in Auto Mode is made with one. A deployment applied before it had a key is not brought
  under one by applying again, since which key a database or a registry is under is
  decided when it is made, and the README says what a plan then says and what to do
  instead.

  The second thing, the database's password, has been done since as well, and was
  applied nowhere until 10 December 2026. RDS makes the password, keeps it in Secrets
  Manager under the
  deployment's key and changes it every seven days (`manage_master_user_password`), so
  Terraform never holds it: the `random` provider is gone from a project, and no output
  has a password in it. The service takes its password a second way,
  `DATABASE_PASSWORD_FILE`, the name of a file that holds the password and nothing else,
  beside a `DATABASE_URL` with none. The TypeScript service reads the file each time it
  opens a connection. The Rust one cannot, since sqlx has no place to ask at that
  moment, and reads it every five seconds and tells its pool, so it follows a few
  seconds behind and goes on with the last password it read while the file cannot be
  read, where the TypeScript one fails the connection. Both refuse to start with a
  password given both ways or a file that is unreadable or empty, and neither writes the
  password anywhere. On AWS the file is mounted by the Secrets Store CSI driver with
  AWS's provider, installed as an add-on of the cluster's (`password.tf`), and read as a
  role EKS Pod Identity hands to one service account, which only the server and the
  migration run as. The overlay is told which secret by `terraform.env`, so nothing is
  put in the cluster by hand any longer. A local cluster mounts a Secret the same way,
  so there is one seam, and `compose.yaml` keeps the password in its URL so that the
  first way is still run somewhere. What holds it: Terraform's own tests, each new
  assertion tried against the fault it is there for; `scripts/overlay-rules.mjs` over
  what the overlays build to (`passwordFaults`); each service's tests against a stand-in
  database that asks for a password; and the clean-room jobs, where a Secret stands in
  for the mount, which were changed and have not been run. `pnpm prove:aws` was changed
  to follow, and was run on 10 December 2026. The cost is said in a created project's
  README:
  a connection opened in the minute before the pods' file catches up with a new password
  is refused, once a week. What only an apply shows is named there too: that the add-on
  installs on a cluster in Auto Mode and takes the two words that have it keep the file
  up to date, which AWS does not check; that a pod that mounts no token of its own is
  given the secret; that the role is taken up under the two conditions it is trusted by;
  and that RDS goes on changing a password kept under a key of the account's own. The
  TypeScript service hands node-postgres its settings as fields and not as a URL to do
  this, because node-postgres asks for a password only then, and reads them off a client
  it never connects (`inFields`, in `src/database.ts`): the tidier way is the URL parser
  node-postgres itself uses, declared as a dependency, which is the owner's to say.

  The first thing, the service's own log, has been done since too, and was applied
  nowhere until 10 December 2026. AWS's CloudWatch Observability add-on is installed in
  the cluster
  (`logs.tf`), with its Fluent Bit sending every container's output to CloudWatch Logs
  and everything else it does turned off: the cluster's metrics, Application Signals, the
  OTLP endpoint and the scraping of Prometheus targets, since this was asked for as a
  record and not as monitoring. The three groups Fluent Bit writes to are made by
  Terraform first, under the deployment's key and kept as long as the other logs, and
  the key's policy names them. It writes as a role EKS Pod Identity hands to the add-on's
  service account in this cluster, which may write log lines to those three groups and
  do nothing else: not make a group, which would be one unencrypted and kept for ever,
  and not change how long one is kept. AWS's page gives the role
  `CloudWatchAgentServerPolicy` instead, and the actions here are read from Fluent Bit's
  own source. What holds it is Terraform's own tests, each new assertion tried against
  the fault it is there for; `pnpm prove:aws` was changed to ask whether the add-on is
  up and whether a stream arrives in the application group, and was run on 10 December 2026. What only an apply shows is named in a created project's README: that the add-on
  comes up on Auto Mode and takes what it is told; that Fluent Bit writes into groups it
  did not make and that are under a key; and that the role is enough.

  On 10 December 2026 `pnpm prove:aws` was run whole, in `us-east-1`, on a
  `rust-service` project, with the way in: 30, 8, 13, 56 and 3 asked of its five stages,
  all held. The role that applied it held the three policies in `docs/deploy-role.md`,
  and AWS refused none of the 2,070 calls it made. Terraform made 51 things and a second
  plan found nothing to do; with the way in there were 64, all destroyed, the key left
  waiting its seven days. It was the first apply of everything above that was applied
  nowhere: the hardening, the key, the password AWS keeps and the service's own log. The
  load balancer wrote a certificate's issuer as AWS documents it, wrote over the issuer's
  header when a caller sent another listed issuer, as it did the subject's, and when the
  check of certificates was turned on and off Terraform replaced the listener and the
  target group, and once the check was taken off nothing was behind the way in until the
  overlay was applied. What the run was not: a
  certificate AWS issues (it imported its own, with no Route 53 zone), FIPS, GovCloud, an
  app, or the TypeScript template, though that template's database code was run in a pod
  against the same database. It changed nothing in place but the way in, and it was one
  run. A created project's README says, of each thing only an apply shows, what that run
  showed of it.

- **P8. A second language.** Begun. `formation resource --api axum` writes a resource as
  a Rust module for axum, from a schema document: the types, a reader that restates the
  schema's rules, the repository trait with an in-memory implementation, and with
  `--db postgres` the same table the TypeScript output has and the trait implemented on
  it with sqlx. It is the same API as the TypeScript output and is held to it by
  comparison (section 4), in memory and on a Postgres server, and its output compiles
  under clippy with warnings denied for every subset of the operations. The Postgres
  repository makes both crossings between a row and a record in SQL, with the expressions
  the TypeScript repository selects with, so the two languages have one spelling of a
  date and one meaning of a blank because they have one statement of each. A whole
  project follows: `formation create --template rust-service` writes a crate (the entry
  point, a migration runner with the TypeScript one's rules, tests that take every
  resource through its life, a Dockerfile, a compose file, a CI workflow), and `sync` and
  `add` keep its app module, its module list and its migrations in step. The migration
  planner is the one the TypeScript projects use, unchanged: a migration is SQL. Every
  attempt to change a record is put on record, and access rules are generated as they are
  in TypeScript, with a sign-in by client certificate (`--auth client-certificate`) or by
  a signed token (`--auth oidc`). It describes its routes (`--openapi`, and a project's
  `/openapi.json`) with the description the TypeScript output gives: formation builds the
  validator a TypeScript resource would have had, asks it, and writes down what it says,
  and the golden project holds a running Rust service's description to the TypeScript
  one's. A client is no longer what is left: with `--web-out` the run that writes a Rust
  resource also writes its web side (the typed client and, with the flags a TypeScript
  resource takes, the form, the table and the pages) into a folder of its own, from the
  emitters the TypeScript output comes from and with nothing of a server in it.
  The golden project holds that client's text to the TypeScript one's and puts it in front
  of the running Rust service. A project asks for the same in its config: a Rust project
  whose `web` section names a second folder (`"out"`, apart from the server's) has `sync`
  and `add` write every resource in both halves, with the project's access rules in both,
  and the module that lists their pages, which is the module a TypeScript project gets
  for the same resources, rules and settings. The template that puts a web package in
  front of a Rust service is `rust-fullstack`: the `rust-service` template with the app's
  parts placed in a package of its own (`web/`), whose tests ask the built Rust program
  and not a stand-in, and which deploys as two images. It is created with each way of
  signing in the Rust service has (`--auth oidc`, `--auth client-certificate`), and its
  tests then sign somebody in at that program, through what serves the app: with a token
  from the provider the project develops against, or with the header a proxy would send.
  A clean-room journey walks it as it is created with nobody signed in
  (`pnpm clean-room:rust --template rust-fullstack`): both images, its compose file, a
  cluster, and a second version of both images over the first. A second walks the one
  that goes by a certificate (`--auth client-certificate`) as far as that cluster: who
  it takes a caller for at each place it runs, and in compose through what serves the
  app as well, where a caller's headers have to arrive as they were sent and nobody may
  be made somebody on the way, and then every request on the cluster made as somebody,
  the list the app's own pods are asked for among them. A third walks the one that
  checks tokens (`--auth oidc`) beside the stand-in for a provider, with the page held
  to naming the provider the servers were told, in compose and from the app's own pods,
  and its overlay for AWS applied on that cluster with the provider said in a file of
  the project's own.
  What is left there is the overlay for AWS of the one that goes by a certificate,
  somebody signing in through a
  browser, requests counted at the app while its pods are replaced, and an apply to
  AWS, which `scripts/prove-aws.mjs` does for one image and refuses for two. The same
  crate and app are also one container, from the template `rust-fullstack-single`: the
  service itself serves the built app
  (`src/web.rs`, told where it is by `WEB_ROOT`), with its API under `/api`, so that no
  Node runs once it is deployed and there is one image to build, scan and ship. It adds
  no crate and no package, behaves to a browser as the pair does, and deploys with the
  Rust service's own files. A clean-room journey walks it
  (`pnpm clean-room:rust --template rust-fullstack-single`): its one image, its compose
  file and a cluster, with the page asked for after each deploy. It is created with open
  routes, to check tokens (`--auth oidc`) or to go by a certificate
  (`--auth client-certificate`): what the app is told about signing in is written into
  the page by the program, from the settings the service itself is started with
  (`src/told.rs`), and a proxy that checks certificates stands in front of the one
  program. The journey walks the one that goes by a certificate
  (`--auth client-certificate`): the program stopping until it is told which headers to
  believe, then who it takes a caller for under cargo, as the image and in compose, and
  then the cluster, where the overlay for a cluster of one's own tells the servers
  nothing as created and offers made-up names behind a `#`
  (`deploy/kubernetes/local/identity.yaml`), which the journey takes off as the README
  says to, and every request of the deploys that follow is somebody's. On AWS what
  checks a certificate is the load balancer Terraform makes, so the overlay applied on
  that cluster for it is the one with a way in, with a `door.env` in place of
  Terraform's, a stand-in for the kind of thing that binds pods to a load balancer, and
  a stand-in for the load balancer itself in front (`scripts/balancer-stand-in.mjs`),
  which every request there goes through: it asks each caller for a certificate, refuses
  the connection of one with none or with another organisation's, and names the rest in
  the headers a load balancer that verifies writes, in the form AWS documents, over
  whatever the caller wrote there. So a caller is the subject in their certificate and
  not the name they send, and nobody under an authority the load balancer trusts and
  the project does not list. Then what the load balancer checks is turned off and on
  again by the three lines the README gives, the first of which, `terraform apply`, is
  stood in for by what it changes, and nobody is taken for the name they write between
  any two of them. It walks the one
  that checks tokens (`--auth oidc`) beside a stand-in for a provider
  (`scripts/provider-stand-in.mjs`: keys served where the program can fetch them, and
  tokens signed with them): the program stopping until it is told whose tokens to
  believe, the image stopping when it is told of keys in the next container and not that
  they come unencrypted, who it takes a caller for under cargo, as the image and in
  compose, and then the cluster, where the project applied as it was created has to be
  refused, the journey fills in the provider's address and which provider as the
  project's files say to, and every request of the deploys that follow carries a token.
  Its overlay for AWS is applied there too: Terraform makes no provider, so which one is
  said in a file every project now has, in either language
  (`deploy/kubernetes/aws/identity.yaml`), which makes nothing as created and which the
  journey fills in, for the TypeScript whole app as for the Rust one.
  What is left there is a real load balancer in front of the project that goes by a
  certificate: the stand-in does what AWS's pages say one does, and where they say
  nothing (a caller with no certificate, headers a caller sends under the load
  balancer's names, a name past the few kinds their examples hold) it does what the one
  apply the README describes saw, and writes over the issuer's header as well, which
  nobody has seen a real one do, so the README's two requests for finding that out are
  still the only evidence of it; the
  apply that changes what a load balancer checks, which is AWS's, and of which the
  journey walks only what it leaves the cluster to do;
  a provider with a certificate on the cluster, where the stand-in's keys are still
  fetched as `OIDC_JWKS_UNENCRYPTED` allows: one is walked in compose alone (the same
  keys over HTTPS, under a certificate an authority made for the run signed, with the
  project told that authority by `OIDC_CA_FILE`, told nothing, and told another), so
  the ConfigMap a project's manifests mount for that file (`<slug>-identity-ca`, in
  `base/api.yaml`) is held as text by `overlay-rules.mjs` and read by no pod; a real
  organisation's certificates, which nothing here has seen; and an apply to AWS. The
  service alone that asks who is calling is walked each way in both languages, by the
  same code as the whole app created that way
  (`pnpm clean-room --template service --auth client-certificate` and `--auth oidc`,
  `pnpm clean-room:rust --auth client-certificate` and `--auth oidc`), with what is the
  app's left out: no page, and nothing in front of the service to be asked through.
  Of the TypeScript service's three web frameworks it is Hono that is walked so, the one
  a project is created with when nothing else is said: who a caller is, is the same
  file under all three, and so are the image and the files that deploy it. One thing is open
  and is not engineering: whether an authored Zod schema should be taken at all, with a warning
  for what it cannot carry. Which language is third was the other, and is settled below:
  Java. That is when the Rust emitters are split into a kit and a binding, which is the
  extraction `server-kit` was, and which should again wait until a second adapter is
  about to repeat the first.

The form lane continues beside these and is not reordered by them: generated tests
(`plan.md` §11, item 14), a second framework printer, and a v0.1 tag.

What the owner has asked for after those. What is built says so, the rest is not begun,
and each ends, as a milestone does, with something a golden project or a test checks.

- **Bring a created project up to the template it came from. Built.** A project is created
  from a template once, and a fix to how a caller is identified reached the next project and
  none of the ones already made. `formation upgrade` carries the template the CLI holds now
  into the project: a file nobody edited is taken, one changed on both sides is merged, and
  one that cannot be is left with the template's beside it (`upgrade-plan.ts` in `cli`).
  The manifest always held a hash of each file a project was given, so projects made before
  the command can use it. The text behind a hash comes from the project's git history, or
  from a project made again with the old version (`--from`): two real projects were tried,
  and one had been edited before its first commit. A conflict is settled by deleting the copy
  that was put beside the file, and is then a merge somebody made: the text they were shown
  is what the next one starts from. It was said again on every upgrade, with a new copy, so
  that a new conflict looked like the old one. The copy being gone is the sign, and not the
  file having changed, since keeping what one has is an answer too. It is no sign where git
  ignores the copies alone: a clone then lacks one nobody there has read. Not built: a list of what each version
  changed and why, which is what somebody deciding whether to upgrade wants to read, and
  the lines themselves on a dry run ("what a run would change, shown", below).
- **Adopt a project formation did not create. Built.** `add` and `sync` need a config and a
  manifest. `formation adopt` writes both into an app that exists, from what its own manifest
  says it is built with, and generates into one folder beside what is there, touching no file
  it did not write (`adopt-plan.ts` in `cli` holds what is decided, `adopt.ts` what is read).
  Who may call the routes is asked and never assumed. Two things had to change for output to
  fit an app that is not a template's: imports can end as Node's own resolution asks
  (`"imports"` under `server`), and Fastify's routes are a plugin (`appRoutes`), since an
  instance cannot be registered on another. Not built: the `web` section of a Rust project,
  whose front end is another package; a Postgres client with no `query` (`postgres`); and the
  description at `/openapi.json` does not know the path its app is mounted under.
- **A web side for an API that is somebody else's. Built.** The client is written beside
  formation's own routes. From an OpenAPI document alone: the client, the forms and the
  pages, and no server at all. It is a config with a `client` and no `api`. Which routes are
  a record's is told by what they answer with (`routes.ts` in `ingest-json-schema`), and the
  client turns that API's paging, wrapping and refusals into the replies every client gives,
  so the pages did not have to change for it, but for one that cannot say how many records
  there are. Not built: narrowing and sorting by the API's own parameters, a collection under
  another record, and a template to start such a project from.
- **Every resource in a document at once. Built.** `--select` takes one schema out of an
  OpenAPI document, and a first prototype wants all of them: `formation add <document>
--all`, with `--except` for the ones that are no record. Each schema is asked for by the
  call that would generate it, so what can be a resource is decided in one place, and one
  that cannot is passed over with its reason and does not stop the rest. Which of those
  that can were _meant_ as one (`NewPet` beside `Pet`) nothing in a document says: it is
  for `--except`, and one day a question for `formation suggest`.
- **A part added later.** Deployment files, or another way of signing in, for a project
  created without: what a template is put together from can be laid over a project that
  exists as well as over one being created.
- **A README a layer adds to, where it used to replace it. Built.** A layer replaced a
  file whole, so each way of signing in carried a copy of its template's README. A
  Markdown file may now mark places in itself by name, and a layer's file at the same path
  may be lines for those places and nothing else (`packages/project/src/blocks.ts`,
  [TEMPLATES.md](../packages/project/TEMPLATES.md#a-readme-a-choice-adds-to)). Not sections
  by heading, which was the plan: measured on the two copies there were, most headings had
  a changed line under them, and a section replaced whole is still most of the file
  copied. The Rust whole app's two copies, 1,927 and 1,980 lines, are 832 and 829 lines of
  blocks, and the three projects they make are what they were, to the byte. It was wanted
  before another template is added, and before the one-container template is given its
  two ways of signing in, which would have been two copies more.

And one that nobody asked for, found when what a created service does with a connection
was measured. It is not built.

- **An orderly close after an early refusal.** Both services answer a caller before the
  body is read where there is nothing in it to wait for (401, 403, 404, 413), and close
  the connection with the rest of the body unread, so that nothing sent afterwards is
  taken for the next request (§10). A machine may turn a close on unread bytes into a
  reset, and a reset can overtake the answer. At 100 kB and under every refusal arrives.
  At 1 MB, through an app's front, the refusal itself came back 9 times of 200 and the
  rest were the front's own 502, and asked for directly it is now and then a reset.
  Nothing is carried out either way, and the callers beside such an upload are answered
  rightly 198 to 200 times of 200, where 99 to 132 of them were answered 502 while such
  connections were kept. What would close the gap, in both services: send the answer,
  close the sending half of the connection, go on discarding what arrives for a second or
  a few megabytes, and then close. In Rust that is a wrapper round the connection the
  HTTP library is handed (`TcpStream`) and no new crate, and one tried that way lost
  none of 3,000 refusals. It ends with a test in each golden project that sends 1 MB to
  a route that refuses it and reads the refusal every time.

And some taken (2026-12-15) from a list another model was asked for, each checked against
what is here before it was. The first five are built, and the rest are not begun. In
the order they are worth doing:

- **A save that would undo somebody else's. Built.** The form a page edits a record with
  sends the whole record, and the replace behind it was `where "id" = $1`: of two people
  who opened one record, the second to save put back what the first changed, and nobody was
  told. Now a record is answered with its version (`ETag`), a replace, a revise and a
  delete take it back (`If-Match`) and answer 412 where the record is another, the client
  hands the version over and has a `changed` reply, and the list page reads the record as
  its form opens and sends that version with the save. In both languages, held to one
  answer by `examples/golden-rust`. The version is a tag made of the record as answered
  (FNV-1a over its JSON) and stored nowhere, so a repository's type says nothing of it and
  no table has a column for it. What serves a full-stack app hands `If-Match` on by default
  (`SENT_ON`), since a save that arrived without it would go over anything. A write that
  names no version is the write it was: `If-Match` is not required, which is the one call
  here somebody may want made the other way (a setting that answers 428 without it). Not
  built: the page holds a save to a version and not a delete, and on `changed` it says so
  and leaves reopening the record to whoever is at it, where it could show the two side by
  side.
- **One record that points at another. Built on the server, and in the app up to 200
  records.** The first gap of §10 a
  prototype meets (an order has a customer). The schema says which resource a field names
  (`x-formation-references`, the first key of the one vocabulary below), and a project,
  which is where the other resource is known, holds the field to that resource's key. The
  column has a foreign key (`on delete restrict`, said and not left to be the default) and
  an index; a migration drops the keys first and adds them last, so tables may point at
  each other. A write that names no record is answered 422 at its field, and a delete of
  what is pointed at 409 `referenced` with what points, which the client and the
  description both state. In memory as in Postgres, since a test that needs a database to
  be refused is a test most projects will not have; and in both languages, held to one
  answer by `examples/golden-rust`. A resource is told what points at it by a second pass
  over the project, because that is not in its own schema. Decisions that could be made
  the other way: refusing is the only rule for a delete (no cascade, nothing set to
  null), a single `formation resource` run cannot point at anything, and the answer says
  which resource and field points but not which record. In the app, a record is known
  by a label (`label` in the config, or the first required text field called `name`,
  `title`, `label` or `displayName`), and `pages.tsx` hands each page the clients of
  the resources its records point at: lists and record pages show the label, linked to
  the record's own page, and the form picks with a combobox (from 0.6.0), which
  narrows every record in the browser where the other resource's first 200 are all of
  them, and asks the server as somebody types (`<label>.contains`, 20 at a time, after
  250 ms) where there are more and its label is text, in the order of the labels either
  way. An edit opened on a row that was
  behind keeps what was typed and is not sent, where before the form was put back under
  the person. Not built: a search for a record whose label is not text (a number, a
  choice, or none, where past 200 records the key is still typed), and a page that was
  not made by `pages.tsx` is handed nothing unless its author hands it the clients.
- **What a run would change, shown. Built.** `--dry-run` names files. Before taking a new
  version or a changed schema what somebody wants to read is the lines, and the SQL of the
  migration first. `--diff` is a dry run that shows them, on every command that writes over
  files and as `changes` on the MCP server's tools: each file that would change as a
  unified diff, SQL first, a new migration whole. The comparison is a hundred lines of
  formation's own and not a dependency. Each file is read again after the run, and not
  carried out of the delivery that read it first: a delivery's result is compared whole by
  everything that tests one. A new file that is not SQL is named and not shown, since a
  first run would be thousands of lines; that is the one call here somebody may want made
  the other way. Not built: `create` has no `--diff`, there being nothing to set a new
  project beside.
- **Schemas from a database that exists. Built.** `adopt` is for an app that exists, and
  beside most of those is a database whose tables are the one true account of its records.
  `formation schemas <dump.sql>` reads a dump of the schema (`pg_dump --schema-only`, plain
  SQL) and not a connection, so formation is never given a way into it, and writes a JSON
  Schema for each table for `add`. The reader is formation's own (a tokenizer, a reader of
  the statements pg_dump writes, a reader of the checks it prints) and not a dependency: a
  SQL parser that knows all of Postgres is a large thing to take on to read a few statement
  shapes. It reads to the end of any file in time that grows with it, and never fails on
  one; a file is at most 32 MiB and 1,000 tables. What is carried: types, NOT NULL, a
  default that is a value, a length, a bound, an `IN` list and a pattern from a check, enum
  types, the key (and `--key` where it is not `id`), `COMMENT ON`, a unique constraint, and a
  foreign key to another table of the run. What a type does not say (a format, a meaning) is asked, by the
  column's name. Everything else is said: each check, default and type that cannot be
  carried, each `ON DELETE` formation does not write, each name formation would store under
  another. A schema is written once and is its owner's: not in the manifest, never replaced
  without `--force`. Held to formation's own tables: every golden table dumped and read
  back gives the same table again, but for the columns a table cannot describe. Decisions
  that could be made the other way: a NOT NULL column with a default is required, as
  formation writes such a column itself; a column the database fills with an expression is
  written as optional and not as read-only; a domain is its base type. Not built: a table
  with a composite key or none, a partition and an inherited table are left out; `jsonb`,
  arrays and the types with no JSON Schema word are left out; a foreign key to a column that
  is not the key is a plain field; only Postgres, and only plain SQL. The migrations
  formation then writes create the tables, for a new database; reconciling them with the
  database the dump came from is not built.
- **Records in and out as a file.** A prototype replaces a spreadsheet more often than it
  replaces an app. The way out is built: a list asked for with `Accept: text/csv` is
  answered as CSV, narrowed, sorted and refused as the JSON list is, up to 10,000 records
  with the total in `X-Total-Count`, by every TypeScript framework and by the Rust service
  with the same bytes. A cell a spreadsheet would run as a formula is written with a `'`
  before it. The client has `listCsv`, and the list page an Export button. The way in is
  built too: a `POST` with `Content-Type: text/csv` takes a file of up to 10,000 records
  and 5 MiB, each row held to the same validator, checks and references as a create's
  body, and stores all of them or none, in Postgres in one statement. Its issues are said
  by row, and the `'` the way out put before a formula is taken off again, so a file saved
  from the list goes back in once the columns the server writes itself are taken out of
  it; the Rust service answers every file with the same bytes. The client has `createFromCsv`, and the list page an Import button beside
  Export, which sends the file picked as its bytes and says what came of it: how many were
  stored, or each issue by its row. A word in a field of several shapes is written as its
  JSON, so that it is read back as a word, and the app says which columns those are
  (`textAsJson`, 0.8.2), which a created project's tests go by. Until then they wrote the
  word bare and failed over a right file. Held by the journey of
  `examples/golden-app-fullstack` with a fault planted for it (`shapeFaults`), and for a
  crate, whose one such field is of any kind, by `scripts/golden-app-rust.mjs`. Not built: a
  file that updates the records it names.
- **The kit for somebody else's adapter.** `plan.md` §9 has `plugin-kit`, and nothing has
  been built of it. The laws and the golden schemas are what an adapter has to satisfy, and
  they can only be run from inside this repository. Given out, with a way for a project to
  name an adapter that is not formation's, whoever has a UI kit or a framework of their own
  can write it and know that it holds. That matters most where nothing can be sent here.
- **A smaller place to run.** The two ways to deploy are a cluster and the same cluster on
  AWS, whose standing cost is out of proportion to one small app. One machine with no
  cluster (the two images, a proxy in front that checks certificates, and units `systemd`
  keeps running) is also what a closed network tends to have. Then AWS's own way to run a
  container without a cluster. The second is when the deployment IR (§9) has two targets to
  be drawn from.
- **USWDS, the U.S. Web Design System, as a third UI kit.** After MUI and shadcn/ui have what
  is above, since each of those things is drawn by every kit there is. It brings a dependency
  (`@uswds/uswds`), named to the owner before it is added.
- **What is in a Rust project's build.** A Node project writes its SBOM and a Rust one has
  none. The list is in `Cargo.lock`, so it may take no tool to write it.

Left out, and why. Most of that list was one more adapter for a seam that has several:
databases, UI kits, clouds, frameworks. Each is a thing to keep true for
as long as it is offered, and the kit above is the better answer to wanting one. The third
language stays Java and the next database SQLite. GraphQL's neighbours (tRPC, gRPC),
desktop and mobile are each a different product until somebody needs one. Of a live feed of
changes, the new records are built (`"follow"`, §10). That a record was changed or deleted
is still left out: it needs a number given to every write as it becomes visible, which is
writes made to commit in turn and a column in every table.

And for tests. A created project has them (every route of every resource against the
example its schema gives, each way of signing in, the app against the running service),
and what a schema itself rules has none of its own:

- **A case per rule.** Built for the routes (2026-12-15), in both languages. Beside a
  resource's example is a list of changes to it, each of which breaks one rule the schema
  states (a field left out, a text past its longest, a value that is no option), and a
  created project's tests send every one and want a 422 that names the field
  (`refused.ts` in `packages/resource`). It is data and not a test per rule, so one list
  serves the routes, the Rust reader and whatever is written next, and it follows the
  schema with no test regenerated. A schema written in Zod is asked about each case first,
  since it may turn what it is sent into what it wants. Not there: what is inside a nested
  value, a bound past 1,000 characters, a refinement, and the forms, which are to be held to
  the same list (`plan.md` §7, whose `TestCase` this stands in for). A form cannot be sent
  some of it (a checkbox holds no text), so each kind of case has to say whether a control
  can make it.
- **Tests with a form or a resource written outside a project**, which today is written
  with none.
- **A browser's own run of the app. Built, for every template with an app** (0.8.0).
  What it writes, what holds it and what is left is further down, with the other things a
  schema can drive.

For the per-rule tests the runner is Vitest, which every created project already uses. Jest
is the same generator with other imports (`plan.md` §7) and is offered where a form or a
resource is written into an app that exists, since that app chose its runner long ago.

And for what an app looks like, which the owner asked for on 2026-12-18 (every created app
looked like every other, and changing that meant editing a generated file, which stops
every later `sync` until the edit is taken out or forced away):

- **Layout and theme, as data. Built** (2026-12-22). `theme` under `web`
  is six tokens (light or dark, two colours, a corner, a density, a font), and `sync`
  writes the theme from them. `layout` on a resource is its form's sections (a title, one
  to three columns, the fields in order) and its table's columns. A field no section names
  is drawn after them and the run says which, so a field added to the schema is never
  lost to a layout written before it. One left out of the columns or the details is said
  too, in the same way (0.8.0). Structured on purpose: sections and columns, and no
  free placing. Layout is also built for shadcn/ui. A form can be given a field by the
  screen that draws it (`given`, 2026-12-23), for a record that belongs to another: it is
  a prop, sent and never asked for, and the list page then has no New. What one record
  shows can be chosen (`details`), and whether it shows what is blank (`detailsBlank`).
  A record's page can list the records that point at it (`under`, 0.8.2): the other
  resource's own list page, held to this record, with New. Or as a stream (`"as": "stream"`,
  0.8.2): oldest first, each new one as it is stored, with the form under it. Not built: a
  file imported there, one resource listed twice under a record by two of its fields, and in a
  stream a record that is removed going away by itself, who is typing, and what is unread.
  A form drawn on a screen of the app's own starts again for something new where it is
  asked to (`startsAgain`), and its resource turns the client's answer into what the form
  takes (`outcome.ts`). A module beside the app's pages maps each resource to what is
  generated for it, typed exactly, for a screen that is no resource's own page
  (`resource-map.tsx`). For shadcn/ui the theme came later (0.8.0): the module sets the
  kit's `dark` class and the CSS variables the tokens stand for, over the app's own
  stylesheet. Five of the six tokens are built for it. `secondary` is not, because the kit
  has no second brand colour (what it calls secondary is a lesser button's grey), and a
  run says so (`project/theme-unused`). Not built: a colour for a dark page given outright
  (it is worked out from the one colour, lightened until text in it reads); a layout for a
  nested value's own fields; sections in `details`, which is one list; the order of a page's filters.
- **Something to drag them with.** An editor that reads and writes those two keys and
  nothing else, so that what it makes is a diff of the config and every app it can draw is
  one the generators already write. Not begun. It would bring a dependency for the
  dragging, named to the owner before it is added.

And for `formation suggest`, which the owner asked to have grow (2026-12-04). Each is the
same split as what it does today: code says what is possible, the model judges what a name
means, code decides, and a person takes the suggestion or does not. None of it is read by
any other command, and none of it is needed where there is no network or no outside
service may be asked: the rules it gives a second opinion on stay the rules.

- **A rename, or one column dropped and another added.** A schema that loses `dateCreated`
  and gains `createdAt` of the same kind plans a drop and an add, and the column's data
  goes with the drop. Code finds the pairs (one gone, one new, kinds that agree), the
  question is whether the two names mean one thing, and the suggestion is a migration that
  renames. It belongs with the command that carries a project forward (above), which is
  where a schema's changes are looked at.
- **The field a record is known by.** A list's first column, a page's heading and a link's
  words want the one field that names a record (`fullName`, `title`, `caseNumber`), and the
  rule for it is a spelling. One choice among the record's fields, and beside it whether
  any of them is such a field at all.
- **What is personal.** Today one question finds a government-issued number. A date of
  birth, a home address, a telephone number and what reads as a matter of health are the
  same question again, and what follows is the same: out of the list's columns and of what
  it can be narrowed by, and, once a project can audit reads, a suggestion to audit them.
- **A format or a bound the schema does not give.** A text that reads as an email address,
  a telephone number or an address on the web, with no `format`. A number that reads as a
  share of a hundred, a count or an age, with no `minimum`.
- **Which operation is which, in an API formation did not write.** For the web side of
  such an API (above): where a document's paths do not follow the usual shape, which of a
  resource's operations lists, which creates, and so on.
- **What another record a field points at.** `managerId` in a document that also has an
  `Employee`. Nothing is done with it until one resource can refer to another, so it waits
  for that.
- **What an example looks like.** For generated tests and for data to show an app with: per
  field, a choice among the kinds of value there is a generator for (a person's name, a
  town, an email address), so that what is made up reads as what the field holds.

What is never asked of it: anything a run of `generate`, `resource`, `create` or `sync`
turns on, who is signed in or what they may do, and whether a schema's text is safe to
write. Those are rules, the same on every machine.

And one place for a schema to say what its keywords cannot, to be designed before any of
it is built. It was put to the owner (2026-12-04) as: Zod's `.meta()` takes anything, so
hang hints on it and let them choose Rust macros. The first half is taken. A Zod schema
already arrives through Zod's own JSON Schema export, which carries `.meta()` with it, and
of everything a schema may add of its own formation reads one key (`x-enumNames`) and
passes over the rest without a word.

- **One vocabulary, in every input.** `.meta({ … })` in Zod, `x-formation-…` in JSON Schema
  and OpenAPI, meaning the same. What it would carry is what the items above keep needing
  a place for: the field a record is known by, which fields a list shows, what is personal
  (out of lists, and audited when read), a column that is unique or indexed, a point or an
  area once PostGIS is there, the record another field points at. A suggestion from
  `formation suggest` is then a line to add to the schema, where today it is a flag.
- **A closed set, and an unknown key is an error. Built, with one key in it** (the record
  a field points at). Each key is defined here, and each emitter turns it into its own
  idiom: an attribute in Rust, code in TypeScript, a constraint in SQL. A key in the namespace that nothing knows is refused, not passed
  over: a misspelt hint that silently does nothing is the failure `required` with a hidden
  character in it was.

The second half is declined, and the reasons are kept so that it is not argued again. A
macro's name or an attribute taken from a schema is the schema's text become code, which
runs when the project is compiled: the way in that the rules on a schema's text (§10)
close, and each macro's crate one more thing for somebody to have approved. It has no twin
in TypeScript, where the two services are held to one answer, test for test. And it hides
what formation is for: the code a macro would expand to is written out, so that whoever
maintains it can read it and change it. Derives of a project's own choosing belong in a
template, which is code somebody trusted, and not in a schema.

And for what a project is deployed with. The hardening under P7 left these said in a
created project's README and done nowhere. None is begun:

- **The deploy role's extra permissions, as a list.** What whoever applies has to be
  allowed is told in the README as prose, and the logs added to it: a third role to hand
  over, and the calls that make the log groups, the network's log and the bucket. Not
  done: the same as a policy document a deployer can paste into a policy review, held to
  what the configuration really asks for.

And further out, in the order the owner settled on (2026-12-04). Each is a new answer to a
question the registry already asks, and is listed there as `planned` before it is built.

- **Extensions of Postgres, PostGIS first.** A kind of field (a point, an area), its column
  and index, a way to narrow a list by place, and a control that draws it. Smaller than a
  database, and the mechanism the next extension would use.
- **Java as the third language for the service**, because it is what most of the contracts
  the owner has seen are staffed for. Rust showed what a language costs: not the emitter,
  but answering as the TypeScript service answers, test for test. A third is also when the
  Rust emitters are split into a kit and a binding, the extraction `server-kit` was.
- **C#, then Python**, each the same size again.
- **Spacetime** (SpacetimeDB as was), to be looked at before it is planned: tables and
  reducers in place of routes, a repository and a database. It is a different shape from
  everything above, not another binding, so the first step is reading (what a resource
  would become there, its licence, where it can be hosted), not writing.
- **GraphQL, then federated GraphQL** (asked for 2026-12-23). A second surface over the
  same resources, beside the routes and not in place of them. A type for each resource
  from the Resource IR, a query for one record and for a list with the filters, the sort
  and the cursor a list has, a mutation for each write, and a field that follows a
  reference to the record it points at, which the routes have no way to ask for. The
  resolvers call the generated handlers, the ones the routes call, and not the
  repositories. Who may ask (`access`), what a request has to be, what may be written and
  the entry put on record (`audit`) are all decided in the handlers, and only which
  records a caller is given (`records`) is in a repository's statements. So a resolver
  that went to a repository would answer without most of the rules, and one that calls a
  handler has the access rules, the record rules and the audit of the routes, decided in
  one place for both surfaces. Federated is the step after: the schema says which types
  a service owns and by what key (the resource's own), and resolves one of its records
  from that key, so that a gateway can join the services of several projects into one
  graph.

  The reading is done, and what it settled: no server library, since each reads a
  request's body and headers itself, which is where this repository's own rules live. One
  dependency, `graphql` (the reference implementation, `^16.15.0`), in the projects that
  turn the surface on: the owner handed the yes for dependencies to the lead on
  2026-12-23, and the lead has said yes to this one on one condition, that
  `pnpm check:advisories` passes on that floor on the day it is added, which is with the
  slice that serves and not before. This slice installs nothing. A problem is an error
  with the routes' own words under `extensions`, and a record that is not the caller's is
  `null`, as it is a 404 on the routes. A query's depth and cost have fixed limits, and
  introspection is off. The pages stay on the routes. Rust comes after TypeScript.

  Built, the first slice: the schema as text, and the key that names the surface.
  `graphSchemaOf` and `graphSchemaText` in `server-kit` make a project's resources into a
  GraphQL schema document with nothing that runs and no dependency. Reads only: one
  record, a list with the filters, the sort and the cursor the routes give it, and the
  record a reference points at. Where a list has a cursor under some sorts and none under
  others, `next`, `after` and `sort` say which, in the routes' own words. What GraphQL
  cannot say is left out and reported, never approximated: a field whose name is no
  GraphQL name, a value that may be one of several shapes, a file. A field added to a
  schema later breaks no client, and a field whose type was a guess would break them the
  day the guess was put right. A choice is an `enum` only where every option is a GraphQL
  name, and its plain type with the options in its description otherwise. A whole number
  is `Int` only where its bounds fit 32 bits, which is where its column is `integer`. An
  item of a list is never null but where its schema says one may be (`nullableItems` on a
  list in the FormIR, set where a schema is read): a project that keeps its own Zod schema
  stores such an item, and one null in a list typed `[String!]` would fail the whole page
  it is in. Two names that meet stop the run where both are a resource's own: its type,
  its page, its filter, its sort, a field it is asked by where it has that handler, or a
  name GraphQL keeps. A nested value, a choice or one field's filter whose name is taken
  is left out, or held as text, and reported; where two of those would have had one name
  neither has it, and each is told of the other. The registry has the seam it lacked:
  `graphs`, with `none`, `graph` and `subgraph`, and `"graphql"` under `server` in
  `formation.config.json` is the key that names one. In this slice both words were
  listed as `planned` and refused, so no project was written a schema.
  `laws/surfaces.test.ts` holds the schema for projects made at random: the text is
  GraphQL, each name is defined once and each type named is one there is, every field of
  every resource is in it or reported, each handler that reads has exactly one field to
  ask by, a list is narrowed and ordered by what `filterFields`, `rangeFields`,
  `containsFields` and `sortFields` give and by nothing else, the sorts a list has no
  cursor under are named where a cursor is described, what a schema says of itself stays a
  string of the document, and a config that says `"none"` is written the files of one that
  says nothing.

  Built, the second slice: reads and references, served beside Hono's routes, and then
  beside Express's and Fastify's (see the third slice below).
  `"graphql": "graph"` is taken where `"api"` is `hono`, `express` or `fastify` and the
  project has an `app` module, and is refused beside Spring in words that say where it is
  built.
  `subgraph` stayed planned until the slice after 0.8.2 that is described there. A run then writes three modules beside the app module
  (`src/graphql/schema.ts`, `graph.ts` and `routes.ts`) and mounts one route,
  `POST /graphql`, after the resources. The schema that is executed is built from the
  text `graphSchemaText` gives, kept as a module, so there is no second description to
  drift. The package is the project's to list: `sync` writes no `package.json`, and says
  `graphql/package-missing` with the command to run until `graphql` is among the
  dependencies. A project with nothing to ask, or with a resource or a description at
  `/graphql`, is refused. No template turns the surface on. `create --graphql graph`
  does, for a new project: it writes the key, lists the package and writes the modules
  in one run, and is refused beside an API the graph is not built for.
  `examples/golden-app-oidc`, `examples/golden-app-express` and
  `examples/golden-app-fastify` are created that way.

  Every field that reads asks a resource's generated handler, the one its route asks,
  with the caller found once for the request and the request's own `Arrived`. So
  `access`, `records` and the entry on record are decided where the routes decide them.
  A 404 from a handler is `null`. A 401, 403 or 422 is `null` with an error that carries
  the handler's body under `extensions`, and a 401's challenge is sent as
  `WWW-Authenticate`. Anything else is a failure: it is thrown on, answered with the
  routes' 500 and written to standard error, and nothing of it reaches the caller, nor
  does what the other fields answered. A record is read once for a request however
  many fields point at it. A request that was run is a 200, with `errors` beside `data`
  only for the fields a handler refused, and for a field whose value is held and is not
  what the schema says it holds: a state outside its `enum`, nothing where there is
  always something. The route hands such a value over as it is held. The library fails
  on one, which was the whole request failed for one value in storage, so each field is
  held to its type before the library sees it and answers `null` with
  `{ "error": "unfit" }` instead. Where the field is never null the record is null with
  it, and a page with such a record, by the language's rule. The rest is answered.

  What is refused is refused before any handler is asked, and as the routes refuse it:
  a body not said to be JSON is 415 and is not read, one over 102,400 bytes is 413, one
  that did not arrive in time is 408, one that is not JSON is 400. A list of queries, a
  key that is not `query`, `variables`, `operationName` or `extensions`, a mutation, a
  subscription, and a document that does not fit the schema are 422, and one that does
  not parse is 400, each with where and never with a suggestion: the library's own
  messages name the schema's types and guess at what was meant, so each is replaced
  whole. `__schema` and `__type` are refused, and `__typename` is answered. GET is not
  served. The answer is `application/json` with `cache-control: no-store`. In a created
  project the rule about other sites stands in front of it, as in front of every write.

  Nothing a request says reaches the executor to fail there. The rules a document is
  held to let a variable that may be null, with a default, stand where null may not, and
  sent as null it was found out at the field: a 500, a stack on standard error, and an
  entry on record for whatever had been read first. So after the variables are held to
  what they are declared as, every argument of every field and directive the operation
  would run is read with the functions the executor reads them with (`handedOn`), and a
  request one of them cannot read is a 422 at `variables`, before anything is asked.
  `Date` and `DateTime` take text and nothing else: built from a document they took any
  value, and one nested 10,000 deep ran the stack out where it was written as text. The
  check of a document against the schema is read as those functions are, through what
  catches a throw. Two fields of one name, one of them handed 800 lists inside one
  another, are 1,700 characters the library ran out of stack on as it wrote the two out
  to compare them: a 500 from anybody, with nothing on record. It is now the 422 of a
  document that does not fit, on record as one. Since what the check throws is taken
  for the query's fault, the schema is held to the rules for a schema when the module
  loads, and a fault there stops the service from starting. A
  filter's field with nothing in it is refused by the list's handler, which is asked in
  a way it refuses (the field named twice), so the caller is asked for first, as on the
  route, and the handler writes the one entry. A key over 1,024 characters is
  cut there and ended with U+0000: its handler says it names nothing, asks storage
  nothing, and no more of it is on record.

  The limits are fixed, the same in every project, and counted from the document and
  its variables before anything is read. Depth, 12 fields: a list is two deep before a
  record's own fields and each record another points at is one more, so twelve is a
  list, five records in a row from it, and what those hold. A fragment written where it
  stands (`... { }`) is no field and adds no depth, so those are held to the same
  number apart: twelve inside one another with no field between, and a thirteenth is a 422. A document has room for about 1,600 of them, and the count, the walk for the
  record, the look over what a query hands on and the executor each go a call deeper
  for each. With less stack than a process starts with (a third less, for the first of
  them) each ran out of it on such a document, which was a 500. What a request asks of
  `Query` inside more than twelve of them is not looked for, so it is on record as what
  it asked above there. A chain of fragments that each spread the next is followed as
  long as a document has room for: 264 of them ran out of stack only with an eighth of
  what a process starts with. Reads, 201 calls of a
  handler: the largest page the routes give (200) and one record each of its records
  points at. Lists, 10 of those calls, and read one after another: a list is a page and
  a count, either of which may read a whole table, where a record is read from an index
  (measured below). Cost, 10,000: every field and every fragment spread counts one for each
  record it is asked of, and a list counts each record of its page besides, asked for or
  not. That is the most records one request to the routes is handed (a list as a file),
  and 50 fields of each record of the largest page. It is counted through lists,
  references and fragments, so asking twice costs twice. The walk that counts has one
  count for the whole document and visits nothing once it is over: 10,001 selections at
  the most. Counted from nothing at each selection inside another, as it first was, a
  document of 8,000 characters cost eight million visits and held the process for a
  second. A field below `Query` may not be asked for under another name: it takes no
  argument, so it could only be the same value again. A field of `Query` may, so one
  record can be answered under 201 names, read once. That is not refused, since a page
  of 200 records that point at one record answers it 200 times with no name changed:
  how many times is bounded (201), how many fields (10,000), and the bytes of an answer
  are not, here or on the routes. The
  document, 8,000 characters, counted before it is parsed: checking a document against
  the schema is done before any handler asks who is calling, so anybody can have it
  done. It takes time that grows faster than a document's length until the library's
  own budget of 500,000 comparisons is spent, where it gives the check up and the
  document is refused. Measured on the golden project's schema, the costliest 8,000
  characters found spend that budget and are checked in 50 to 105 ms: one name nested
  in itself four or eight deep (`a{a{a{a{a}}}}`), as often as fits, in the operation or
  in a fragment nothing spreads. Fifty at once from nobody signed in took 3.1 to 3.8 s,
  one after another. One field of `Query` asked for 290 times over, which was first
  taken for the costliest, is 25 to 40 ms. The nested shape has spent the budget by
  4,000 characters and is about 150 ms at the size of a body the routes read, so this
  limit halves the worst and does not make it small. Not built: a refusal, before the
  check, of a document that says one name very many times in one selection. The largest
  query that passes there is a page of 200 members with the team each points at. It is
  counted as 201 reads, which is the limit, and costs the database 200 statements: two
  for the page and how many there are in all, and one for each of the 198 teams, each
  read once though three members point at the first. 54 kB are answered in 110 to 175 ms
  on the embedded Postgres. A request refused at a limit is answered in 1 to 11 ms, and
  one whose fragments unfold past the cost limit in 1 to 7 ms: the document a review
  sent, 860 inline fragments inside one another with a fragment spread in each, took a
  second before the walk had one count.

  Lists have a limit of their own because of what one costs a database. On a Postgres
  server with a pool of ten connections and 300,000 records in a table, a record by its
  key over its route is one statement and 2 ms, and a list narrowed by text its field
  contains is two statements and 1.7 s. Asked together, as fields of `Query` were, 201
  lists of one record were 402 statements at once (350 ms, with a record by its key over
  the routes answered in 150 ms meanwhile), and 150 lists narrowed by text held all ten
  connections for 42 s, with that record answered after 20 s. Ten lists, read one after
  another, are what ten requests to the route are in a row: 17 s for the costliest, two
  connections at a time, and the record beside them answered in 4 ms. Ten, because it
  is room for what one screen lists and keeps the costliest query to a few requests'
  worth. Records by key are not held to a turn: 200 of them asked together were done in
  66 ms, and a record beside them waited 29 ms, which is a delay and not a hold.

  Where reads are put on record, each handler a query asks writes the entry its route
  writes, all under the one request id, which is sent back as `X-Request-Id`. A request
  refused whole once it could be read (a limit, the schema, its variables) writes an
  entry for each thing it asked of `Query`, with the 422 it was answered, as a route
  writes a refusal. One whose caller could not be found out writes them with 500. One
  refused before it could be read as a query names no resource, and writes nothing.

  Held by `examples/golden-api/src/graphql.test.ts` (real requests, in memory and in
  Postgres, against three generated projects: `guarded/` is the one where a record asks
  a role that listing what points at it does not), by `graphql-walk.test.ts` beside it
  (the walk's visits, counted and not timed, over documents that unfold past the limit
  in each way a fragment can be asked for again), by `laws/surfaces.test.ts` (projects made
  at random and run: every field answers each of several callers what the route answers
  them, by key, through a reference and in a list, with the same entries on record;
  storage is asked only through handlers; the limits hold), and by the journey of
  `examples/golden-app-oidc` (`scripts/graphql-in-app.ts`, the faults planted for it in
  `scripts/golden-app.mjs`, and a query asked of the built bundle).

  Built, the third slice: the same graph beside Express and Fastify. What answers is
  still one module with no framework in it (`graph.ts`). `@formationjs/api-express` and
  `@formationjs/api-fastify` each have an `emitGraphRoutes` as thin as Hono's: it reads
  the body, hands it over with who is calling and how the request arrived, and sends back
  the status, the body, `cache-control: no-store` and a challenge. Both read the body
  off Node's request with lines the kit holds (`nodeBodyOf`, which Fastify's resource
  routes are written with too): as UTF-8, counted while it arrives, with no charset and
  no `Content-Encoding` looked at. So the Express route does not go through Express's
  parser, which inflates a body and decodes it by what the request declares. What each
  framework answered before the route was asked is taken from it: Fastify's own 415 for
  a `Content-Type` that is no media type and its second address with a slash after it,
  and Express's finding a router in any case, with or without a slash, and answering an
  OPTIONS itself.

  Held by `examples/golden-api/src/graphql-bindings.test.ts`: `guarded/` is made three
  times, with nothing different but `api`, and one list of requests is sent to all three
  over sockets and held to the same status, the same bytes of body, the same headers
  that matter and the same entries on record. In the list: each refusal, a body over the
  limit (with its length said, in chunks, and never ended), a length that lies, chunks of
  one byte, a charset and an encoding that are not obeyed, a prototype key, a caller
  nobody can identify, an `identify` and a handler that throw, every other method, and
  the address in other letters. A body that stops arriving is ended by the template's own
  `answeredWithin`, given a tenth of a second, and each binding is seen to hand the
  graph the mark for a request out of time. What the three still differ in is pinned
  there: the words of a 404 and of a 500, `; charset=utf-8` and Express's `ETag`,
  `/%67raphql`, which Express does not take for the address, and an address with a step
  that goes nowhere, which only what serves Hono works out. And by the journeys of
  `examples/golden-app-express` and `examples/golden-app-fastify`, which answer GraphQL
  as they are created and have a counterpart to every fault planted on Hono.

  Closed after a review of that slice, in the same change:

  - A failure that carries a `status`, a `statusCode`, `headers` or a framework's error
    code was answered by Express and Fastify as the error said, on Fastify in the
    error's own words. Every generated route on both now runs inside `contained` (the
    kit's `emit-failure.ts`): a resource's routes, the graph's, and the app's own route
    for who is calling. The route writes the failure down and hands on an error that
    says nothing. It is settled where the failure is raised because nothing about an
    error says whether it is a framework's own refusal. Held for a repository,
    `identify` and the audit sink, on a route and on `/graphql`, under all three, in the
    generated app and in a bare one.
  - Two `Content-Type` lines are a 415 under all three, on `/graphql` and on a
    resource's routes. The test's Hono side now hands on the header lines as they
    arrived, as `@hono/node-server` does: built from Node's `headers`, it had hidden
    that the three differed.
  - The Express route's own guard turned away a request line that gives the address
    whole and one with a fragment, which Express had routed to it.
  - Behind `express.raw()` the Express route took bytes for a parsed body. And a 422
    names the first eight names a request does not have and counts the rest, under every
    binding: all named, a body of short names was answered with ten times its size.
  - On Express, a file of records was taken for bytes by `instanceof Uint8Array`, which
    Node's `Buffer` is not under jsdom's globals: a full-stack project on Express failed
    its own import test as created.
    Closed after the second review, in the same change:
  - A failure that fails again when it is printed (`util.inspect.custom`) left
    `contained` by its `catch`, with the status the second failure carried. The write
    is guarded, and the route says that it failed where it cannot say with what.
  - Behind `express.raw()` a resource's routes on Express took bytes for a parsed body,
    as the graph's route had: a create was a 422, and a PATCH was answered 200 with the
    change dropped. Older than this change, and in 0.7.0. Bytes are read as the JSON
    they are.
  - Hono answers an error that has a `getResponse` method with what the method returns,
    so a failure that carried one was answered by it. Every app the Hono binding makes
    (a resource's routes, the graph's, and the app that mounts them) is given its own
    handling of an error, which writes the failure down and answers Hono's 500. Held
    under all three with the rest, and for Hono's routes mounted in an app of somebody's
    own.

  Known and not closed: the list of what the three differ in is not complete, and the
  parity test does not run `@hono/node-server` itself, which `examples/golden-api` does
  not install. A `Host` that is no host name is that server's 400 and is held by no
  test.

  Built, the fourth slice: mutations, beside the same three frameworks. `Mutation` has a
  field for each write a resource's handlers take (`createTask`, `replaceTask`,
  `reviseTask`, `deleteTask`: the four `operationId`s of the OpenAPI document), and each
  hands its input to the handler the route asks through the function that would have read
  the body. So validation, access, record rules, moves and the audit entry stay where they
  were. An input is read off what a write accepts, and what GraphQL cannot say is left out
  and reported: a nested value, or a whole mutation where it has to be sent such a field.
  A name that was in the schema before keeps its meaning. A project that had an
  `OrderInput` type loses the mutations that would have wanted the name and not the run.
  A record's version is a field, `etag`, made by the lines the handlers make it by, since
  a query answers many records and has no header for each. A mutation takes it back as
  `ifMatch`. A request has ten writes at the most, made one after another and each in its
  own transaction, so it is not atomic, and the schema says so to whoever reads it. After
  a failure nothing more is written: the answer is a 500, and a client told that must not
  find later writes made.

  Held by `examples/golden-api/src/graphql-writes.test.ts` (the three `moved/` projects,
  in memory and in Postgres, each case asking what was stored), by `laws/surfaces.test.ts` (every
  handler that writes has one field or is reported, every field a write accepts is in the
  input or reported, and in projects made at random each write is made twice, by a route
  and by the graph, for four callers, with the same answer, the same record stored and the
  same entry), by `project-graphql-compiles.test.ts` for the projects that write some of it
  or none, and by the journeys of the three created apps, where a mutation from a page of
  another site is refused.

  Known and not closed: a write by the graph does not wake a followed list, which finds it
  at its next look (two seconds), as it does one made through the tools for an agent.

  Not built: typed unions. Rust has it too since, and there is a subgraph, as the order of
  work after 0.8.2 says below.
  `/graphql` is not in the OpenAPI document. Left as it was: a resource's routes on
  Express still read a body with Express's parser, so they inflate one and obey its
  charset, and Express finds their paths in any case. That is pinned in
  `examples/golden-api/src/routes.test.ts`, and closing it is a change to what those
  routes answer.

- **An edit to a generated file, kept across runs** (asked for 2026-12-23). Today a
  generated file is exactly what the generator writes: `sync` stops at one that was
  edited, and the answer is a file of the project's own beside it, or the same thing said
  as data (`layout`, `theme`, `records`). `upgrade` already merges the files a template
  writes once. This is the same for the files every run writes. The edit is recorded in
  the project as a difference against what formation wrote (the manifest holds only a
  hash, so the difference has to be kept, and committed). Each run generates, applies
  it and writes the result, and where it no longer applies the run stops as it does today
  and shows both sides. Three things have to hold before it is built. Every run names the
  files that carry an edit, so that nobody reads one as generated. A file that asks who
  the caller is or which records are theirs (the handlers, the repositories) cannot carry
  one, and no flag opens it, because the laws and the golden tests vouch for what the
  generator writes and not for what was changed after. And an edit the generator could
  have been asked for is a gap to close in the generator first. The first step was
  reading: what the first showcase had to write beside its generated files, and whether
  a kept edit would have been the better answer for any of it. It would not: each of
  those files names a missing export, a missing read or a missing screen, which are gaps
  in the generator. **The refusal is built** (2026-12-24). A refused run shows
  the lines that stand in the way, whose each is, and where such a change belongs
  (`standing` in the result). Every generated file is marked where it is made as one
  that only draws a screen, or is not. Six kinds are: a form and its controls, a table, a
  record, and the two pages. Only those will be able to carry an edit, and a law holds
  the list and that no such file is part of what a server loads (`laws/drawing.test.ts`).
  Recording an edit and applying it at each run is not begun.
- **A data layer for the pages: TanStack Query, then Redux Toolkit. Built for TanStack
  Query** (asked for 2026-12-23, built 2026-12-24). The `state` choice is about a form's own state, and Redux is not offered
  there: a form's keystrokes in a store shared by the whole app is what its own
  maintainers advise against. Where Redux Toolkit fits is the part formation does not
  generate at all today. A generated page asks the client by hand in a hook and keeps
  what came back for itself, so two pages that show the same record ask twice and one
  does not learn of the other's write. A data layer is a second choice beside `state`:
  each resource's reads as cached queries by key, each write as a mutation that says
  which queries it makes stale, the list's filters, sort and cursor as part of the key,
  and a followed list feeding the same cache. TanStack Query comes first, as TanStack
  does elsewhere in this plan. Redux Toolkit comes second, as RTK Query endpoints in one
  API slice the project adds to its own store, because teams that already hold a Redux
  store are common where the contracts are. Each is a dependency named to the owner
  before it is added. Until then a project can run RTK Query's own generator over the
  `/openapi.json` every service publishes, and the README should say so.
  **What is built:** `"data": "tanstack-query"` under `web`. Each resource gets
  `queries.ts` and the app gets `data.tsx` beside the module of pages. Every read a page
  makes goes through the cache (the list, a record, the record a form opens on, another
  resource's records shown by name), and every write names every answer the pages keep
  as stale, because a record rule or a label can go through another resource's record.
  The package (`@tanstack/react-query` at `^5.108.9`, approved by name) is in no
  template: a run tells a project that set the key to add it
  (`project/data-uninstalled`), so a project without the key does not have it.
  `create --data tanstack-query` makes a new project with the key set, the package
  listed beside React at that range and the modules written, for every template with a
  web app (the Rust ones too, in `web/`), and is refused for a template that has none.
  `examples/golden-app-fullstack-oidc` is created that way, and the faults planted in
  its cache's wiring are found by the tests the template writes.
  **A cache is one caller's:** it is found by who is
  looking and by what the app sends with, one found for somebody new is empty, one no
  page is drawn under is emptied (sign-out, a 401 and a new token in the `fullstack`
  app), an answer that arrives after the caller changed is dropped, what was held for
  a list is drawn only while the routes are asked and goes when they answer (a refusal
  leaves a page the rows the routes answered it with, which for one just opened is
  none), with View, Edit and Remove on its rows disabled meanwhile, the routes are
  asked each time whatever the computer's clock says (by a negative `staleTime`, which
  the library does not document, beside its documented ways), an `unauthenticated`
  reply drops what is held without asking anything and without taking any page off the
  question it reads (an answer being asked again for a page on screen is left to the
  reply on its way), and nothing is stored. Held
  against the library in `examples/golden` (a `cached` tree under each target and
  `src/data-layer.test.tsx`) and by laws (`laws/choices.test.ts`). **What does not
  hold:** an app that sends as somebody else under the same `viewer` and the same
  `fetch` has told the cache nothing (a card changed under an open tab with no 401):
  a page already drawn keeps what it shows as it does with no cache, and a page opened
  then draws what is held for it, which can be five minutes old, for as long as its
  one request takes;
  a write made round the cache (the resource map's `Create`) and somebody else's write
  are seen when a page next asks. A list
  that is followed tells the cache too: each record that comes marks everything held as
  stale and asks for nothing (`use<Name>Heard` in `queries.ts`). It is not written into
  what is held. An answer to a list is a place in it, an order, a filter and a total,
  which are the routes' to work out, and a record arrives with none of them, nor with the
  version its own page saves under. And nothing is asked for again by itself, since a list
  on screen would then move under whoever is reading it. **Not built:** a created app that has the key from the start with a journey of its own
  (`scripts/golden-app.mjs`), and Redux Toolkit, which is still refused at `web.data`.
- **A followed list that keeps to its turn** (from a review of 2026-12-23). Built. A
  create ends the wait of every stream in its process, and each looks for what is new.
  Where the resource has a record rule, the look is also made for whoever is not given the
  record, and the time of their own next record can then show that one was written, though
  never what or whose (§10). Any look made for a hidden write can find the follower's own
  record, or be in the way of the look that would have, so no choice of when to look, or of
  which looks to drop, takes the difference away. So a followed list whose `"records"` keep
  a record from somebody who may list it (a `"read"` that is anything but `"all"`) is
  generated with no wake: nothing is told, nothing looks early, and the text for it is not
  written. A new record takes up to two seconds. A write makes nobody look, so one or a few
  move nothing: the law holds bytes and moments alike for such a list at any speed of
  statement, with a time for finding out who is calling, and with many followers at the
  gate. A list that hides nothing is woken as before. One that hides records can ask for
  the wake by a word that says what is traded (`"wake": "shows-writes"` beside
  `"follow": true`), and every `sync` then says what can show
  (`resource/follow-shows-writes`). `"wake": "never"` is the other way about. A key of its
  own, and not more values of `follow`: a key that is yes or no beside some words is one
  formation's own reader of schemas has no field for, and the config's schema is read by
  it whole. At the gate a turn that waits goes before a look that waits, so writes to a
  list that is woken do not put the turns of another list behind their looks, and a look
  nobody needs any more is let go first, so that none piles up in a process that cannot
  keep up. What is left is load, and it is not closed. A turn can wait for a statement
  already under way, and what a write costs the database is everybody's to measure. And
  where 200 records or more come within about half a minute, whoever is given them reads
  a page after another, again each turn, through the same four places, so other
  followers' turns come later by the time that takes: 40 milliseconds with 12 followers and
  seconds with 198, for a file of 1,000. So a large import can show to somebody who is not
  given it, as any heavy load on a shared service does. The law holds that limit too.
  Putting later pages behind the turns removes nearly all of it and was not taken as it
  stands: a later page is then never let in while turns wait. It would need a bound on
  how long one waits. Not begun.

And what else a schema can drive, put to the owner on 2026-12-24 and taken as far as each
fits. A schema already says what the fields are, which must be there and what they may
hold, and each of these needs nothing more than that and one keyword. The first is built
on Hono. None of the others is begun.

- **Tools for an agent, a resource at a time.** A project's MCP server, generated: for each
  resource a tool to list, to read and to create, with the schema as the tool's input. It
  calls the handlers the routes call, so the access rules, the record rules and the audit
  are the same ones and are written once. What it does not do is decide anything: an agent
  that may not create a record is refused as a person is. First on Hono, where GraphQL
  went first for the same reason.

  Built, on Hono (2026-12-25, from 0.8.0). `"mcp": "tools"` under `server`, beside
  `graphs` in the registry as `agentSurfaces` (`none`, `tools`), refused beside Express,
  Fastify and Axum in the registry's words and in a project with no `app`. `formation
sync` writes two modules in an `mcp` folder beside the app module and the app mounts
  `/mcp` after the resources and the graph. `tools.ts` is the kit's (`emitTools` in
  `@formationjs/server-kit`) and has no framework in it: it reads one JSON-RPC message,
  answers `initialize`, `ping`, `tools/list` and `tools/call`, takes any notification,
  and refuses the rest. `routes.ts` is the binding (`emitToolRoutes` in
  `@formationjs/api-hono`), as thin as the graph's: it hands over the method, the header
  lines, a way to read the body, who is calling and how the request arrived, with the
  lines a resource's routes read those with. `formation create --mcp tools` writes the
  key at create, as `--graphql` does, with no package to list; the MCP tool
  `create_project` takes `mcp`, and `npm create formation` hands the flag on.

  No dependency in a generated project. The protocol is spoken by hand, checked against
  the SDK's own schemas and driven by the SDK's own client in the tests, and the SDK is
  not what a created service runs. Streamable HTTP with nothing kept: one message to a
  POST, one JSON answer, 202 for a notification, no session id, no stream (a GET or a
  DELETE is 405 with `Allow: POST`), no batch. The versions spoken are `2025-11-25` and
  `2025-06-18`, the two with no batches: a client that speaks nothing newer than
  `2025-03-26` cannot connect.

  A tool for each of list, read and create a resource has, named by the resource's path
  (`purchase_orders_list`). A create's input is `z.toJSONSchema` of the validator the
  handler holds a body to, a read's is the key, a list's is the parameters the OpenAPI
  document describes the route with (`listParameters`, one list for both). A call is
  turned into what the route would have been handed and goes to the handler: a list as
  a query, with `Accept` not sent, a read by its key, a create with its arguments as the
  body. What the handler answers is the result (`structuredContent` and the same JSON
  as text), what it refuses is the result with `isError` and the route's body, and a
  401 carries the route's `WWW-Authenticate` and, from 0.9.0, is an HTTP 401 too, since
  that is what a client signs in again on. A handler that throws is the routes' 500.

  Decided along the way, and written into the generated module and the README:
  - A request that carries `Origin` or `Sec-Fetch-Site` is refused with 403 before its
    body is read. The rule where a project listens (`refusingElsewhere`) stands in front
    of `/mcp` as it does every path, and passes a request from the service's own origin,
    which is what a rebound name is to a browser. No page is a client of this endpoint,
    so the tools refuse every request a browser marks. This is how MCP's rule about
    `Origin` is met. The cost: a client that runs in a web page cannot call it.
    The front of a `fullstack` project hands neither header on, so it keeps this rule
    itself, at `/api/mcp` (from 0.8.1).
  - A caller the handler cannot identify is a tool's error on HTTP 200 with the
    challenge, as on the graph. MCP's OAuth discovery is not built.
  - A list is handed its parameters and eight names more at the most, so a body of
    names it does not have is not said back name by name. A call that sent more is
    still refused: nothing is answered short of an argument it was sent.
  - A project with no resource that lists, reads or creates gets an endpoint that lists
    no tool, and is not refused as a graph with nothing to ask is: an empty list is a
    true answer, and an empty `type Query` is no schema.
  - `tools/list` is answered to anyone, as `/openapi.json` is.
  - A request refused before a handler is asked leaves no entry on record: a body that
    was not read, a tool there is none of, arguments that are not an object. The audit is
    the handlers', and nobody was asked who they are. The README says so.

  Held by `examples/golden-api/src/mcp.test.ts` (the guarded project, over HTTP on a
  socket: every refusal and limit a message at a time, each tool's answer and entry on
  record beside its route's, what an agent may send that no honest client does, and
  the SDK's own `Client` over `StreamableHTTPClientTransport`), by the emitters' tests,
  by `laws/tools.test.ts` (projects made at random: the tools are the operations there
  are, names never meet, and every input is JSON Schema by Ajv, read from the module as
  it is served), by a test every created TypeScript project has (`test/mcp.test.ts`, from
  0.8.2: skipped until the config has the key, so a project that turns the tools on later
  has the test already, or gets it by `formation upgrade`), and by the journey of
  `examples/golden-app-oidc`, created with `--mcp tools` (nine faults planted for that
  test in `scripts/golden-app.mjs`: mounted elsewhere, the caller, the record and the name not
  handed on, the address a request came from dropped, its id not sent back, JSON-only
  left off, the tools' own rule about a browser left off, and a route that hears a POST
  alone).

  Known and not closed:
  - A tool's create does not wake a followed list early. The tools make their own
    handlers from the repositories, as the graph does, so a record a tool stored is
    sent to followers at the list's next turn (about two seconds), as one another
    process stored is.
  - What a tool returns is records' content, and an agent may take it for instructions.
    The endpoint says so in `instructions`. Nothing can hold an agent to it.
  - No `outputSchema`, so a client is not told the shape of what comes back.
  - A client that sends `Accept: text/event-stream` alone is answered JSON: `Accept` is
    not read.
  - Nothing limits how often a caller calls, here or on the routes: a created service
    has no rate limit of its own.
  - The module's protocol code is the same text in every project and has no home but
    the emitter: a fix to it reaches a project at its next `sync`.

  Not built: tools that replace, delete or import, Express, Fastify and Rust, MCP's
  authorization, sessions, streams and resumption, resources, prompts, completions and
  logging.

- **A record's states, and the moves between them.** Built from 0.8.0 for the service,
  the client, the project's tests and the page for one record, with a TypeScript API.
  Most apps write this by hand, in the page and in the service, and the two drift.

  A field of a closed set of words with a default (`draft`, `submitted`, `approved`) takes
  a keyword, `"x-formation-moves"`, that says which word may follow which. The keyword
  says which moves there are and nothing of who may make them. That is the config's:
  `"moves"` on the resource, a grant by the word moved to, asked besides the update's.

  A create stores the word a record starts as, and one that names another is a `422` at
  the field: from a body, from each row of a file, and from an agent's tool. A replace
  and a revise change the word only by a listed move, and any other is a `409` that
  names the field, the word held and the words that may follow it. Where a resource has
  moves, a `PUT` is always shown the stored record. The order inside a change is whose
  the record is, the version, the body, the move, the rest, so a caller the record is
  not theirs to change learns nothing from a `409`, and a write that loses a race is
  asked again. A `PUT` checks its body and what storage could not hold before it asks
  for the record, as it always did, so of that order it asks whose, the version and the
  move inside the change. A listed move its caller may not make is a `401` or a `403`, asked only
  after the move was found to be listed. The client answers `not_a_move` from `update`
  and `revise`, read narrowly from the body, and the form says one sentence for it. The
  OpenAPI document describes both bodies of the `409`. The app module publishes the
  table (`moves`), and a created project's tests are made of it.

  In the browser the page for one record makes the moves (MUI and shadcn/ui, asking the
  client itself or through the cache). Its state keeps the version the read answered
  with and holds the table as a constant written from the schema. Under the record is
  a group named "Move to" with a real button for each word that may follow the one the
  record holds, and no group where none may. A press is one `PATCH` of that field under
  that version. While it is under way every button is disabled, the one pressed says it
  is busy, and a second press asks nothing. A move that was made shows the answered
  record, keeps its version, and is said in a `role="status"`. One that was not is said
  in a `role="alert"`, with a sentence for every reply in a lookup the type system
  keeps whole. The record is read again after any reply but one that says nothing was
  stored: after a move that was made, after `not_a_move` and a stale version, where the
  record is gone, and where no answer arrived. A `403` keeps it. Where it then cannot
  be read the page says that once, and a sentence is dropped once the record is read in
  another state than the move left it in. A record held without its state, where the
  schema does not require the field, is read as at the start word, as the routes read
  it. An answer that arrives after the address has moved on is dropped.
  Focus is put on the sentence where the button pressed has gone. Through the cache a
  move tells it as every write does, and what the move answered is drawn until the
  cache has been answered again. Which buttons are drawn is the page's `may` prop,
  which a created app fills from the `update` grant, whose the record is, and the grant
  of `"moves"`: a courtesy, with the routes deciding.

  And the form stops making moves. Where the page makes them the form is given the
  state, by the mechanism of `"layout"."given"`: no control, the value handed in and sent
  back. The list's page hands a new record the start and an edit the record's own word,
  so New is kept. An edit saved before the record's own answer has arrived asks for the
  record first, and is not sent over one that is no longer as the list's row was: the
  row's word sent back with no version could be a move nobody asked for. A form asked
  for with no such page is as it was.

  Held by `examples/golden-api/src/moved.test.ts` (four projects: the three TypeScript
  frameworks in memory and Hono in Postgres, with a rule about whose a record is and
  grants on moves, and one that asks nobody anything; every row above, the order, a
  write that loses a race, a stored word the schema does not know, the three names every
  object has as states, the client's reply to each body and to hostile ones, and real
  answers held to the description), by the emitters' tests, by `laws/moving.test.ts`
  (resources made at random and any sequence of writes: no record's history is anything
  but a path through the moves) and `laws/injection.test.ts` (words, and a field's name,
  that end a string or a comment: no file that names them calls anything they say), and
  by the journey of `examples/golden-app-oidc`, whose
  expense has a state (seven faults planted for it in `scripts/golden-app.mjs`: the move
  not asked of a `PATCH`, of a `PUT`, the start not asked of a create, of a file, the
  grant not asked, the move asked before whose the record is, and a move allowed from a
  word one walk from the start does not pass). The buttons are held by
  `examples/golden/src/moves.test.tsx`, which draws the page against the service under
  every target stack, asking the client itself and through the cache, and presses them.
  Three things said above are held by unit tests that run the hook instead
  (`packages/framework-react/src/details-page.test.ts`): the question of whose a record
  is asked of the record shown, what a move answered being drawn until the cache has
  been answered again, and a record held without its state. `schemas/memo.json` there
  is a state its schema does not require, typechecked both ways.
  `examples/golden-app-fullstack-oidc` and `examples/golden-app-fullstack-express` have
  the expense too, so two committed apps are generated with the buttons (the first through
  the cache, the second without it), typechecked against the browser's types and built.
  What presses the buttons there is the browser's run, further down.

  Known and not closed:
  - The moves hold one field and not the record. Whoever may update a record may change
    its other fields in any state, so `approved` does not close a record.
  - A grant is by the word moved to, and not by the pair of words.
  - One field with moves a resource.
  - A form generated with no page for one record still offers every word of the field,
    and learns that a move is none when the service refuses it.
  - A button makes a move and nothing else: no confirmation is asked, no note or reason
    is taken, and no other field is sent. Only the page for one record has them. A row
    of the list has none, and several records are not moved at once.
  - Which buttons are drawn goes by the record as the page read it and by what the page
    was told of the viewer. A button may be there and be refused, which the page says.
  - Under MUI the buttons were looked at in a browser, in light, dark and at a phone's
    width, with the contrast of their text measured. Under shadcn/ui they are too since
    `examples/golden-app-fullstack-shadcn`. Neither was tried with a screen reader: the
    sentence a move ends in is a live region that also takes focus where the button
    pressed has gone, and one reader may say it twice.
  - A created app's own tests draw the first page that has a record and press no move.
  - `"moves"` in `formation.config.json` has no control in the form generated from the
    config's own schema: it is an object keyed by an author's words, which that form
    cannot draw.

  Not built: Rust (`"api": "axum"` refuses a resource whose schema lists moves), and
  moves through GraphQL or an agent's tools, which do not write a record that exists.

- **What is sensitive, said in the schema.** One keyword on a field. What follows is the
  same everywhere: the value is not written to a log, it is left out of an export unless
  the export asks for it by name, it is not a column of a list or something a list can be
  narrowed by, and a read of it goes on record. It is the rule that "What is personal"
  above would suggest, and it is useful without the suggestion.
- **Whether a change to a schema breaks anything.** `formation diff` reads a schema beside
  the one the project last synced with, and says what the change does before a migration
  is written: rows that would no longer be valid, a column that would be dropped with what
  it holds, a client that sends a field the service would now refuse, a form that loses a
  control. It answers with its exit code, so CI can hold a pull request to it.
- **Records that are made up and obey the schema.** For the development database, for
  tests and for showing an app to somebody: `formation sample` writes as many as asked,
  each one valid, with the same seed giving the same records. "What an example looks like"
  above makes them read better and is not needed for them to be right. The same generator
  can answer for the service, so a front end is built before its server is.
- **A record's changes, sent out.** A signed request to an address the project names, when
  a record of a resource is created, changed or removed, with a body typed from the schema.
  A followed list is the same signal for a page that is open. This is for a system that is
  not.
- **A schema changed while a page is open. Built** (0.8.0, 2026-12-26). Add a field, run
  `formation sync`, and the page that is open has the field in its table and its form, with
  what the database holds in it, and is not loaded again. The files were always written
  together. What failed was the moment between: the service was starting, the page asked,
  and the development server refused it. It now holds a request until the service is there
  (`vite.config.ts` in the project). `npm run dev` waits for a migration it does not apply
  itself, and goes on once somebody has run it. It does not apply one that deletes data,
  since a renamed field is written as a drop and an add, and nobody has read it yet. This is
  about development. A page in front of a deployed API that is away says so, with a button
  to load it again, and asks again by itself only where its list is followed.
- **A browser's own run of the app. Built, for every template with an app** (0.8.0; the
  owner said yes to Playwright on 2026-12-24). `formation create --template fullstack
--tests playwright` adds a layer of the template: `playwright.config.ts`,
  `test/browser/` and a `test:e2e` script. For every resource with a page it opens the
  list, creates a record through the form, reads it, moves it where its state has moves,
  changes it, removes it, and provokes one refusal, in light and in dark and at a phone's
  width. Where a form is given a field its page has no New: the record is made at the
  service, and the run names what it left out. Where a record's page lists what points at it,
  one is made there and looked for under that record and under no other, and in a stream one
  that is stored elsewhere is waited for. Each page it stops at is measured: the contrast of text, what runs off the screen
  sideways, and controls with no name. The buttons of a row in a list are held to being in
  sight, which a table wider than a phone once put past its edge. That the app has its styles at all is asked once. The tests are written once and made of what the app
  publishes (its pages, its examples, its moves), so nothing is regenerated for a resource
  that is added. The app is built and served as it is deployed, under its own policy, with
  one difference: its theme is written with the mode `system`, so that both of its palettes
  are seen. A project that does not ask for it gets nothing, since the browser is a large
  download.
  - _An app that signs somebody in_ (`--auth oidc`) has the development provider started
    too, on a port of its own, and every test signs in at the app's button and the
    provider's page. No signed-in state is saved: the app keeps its token in memory alone,
    so all there is to save is the provider's cookie, and that would be a sign-in on the
    disk. Beside the resources it holds that nothing is shown before a sign-in or after a
    sign-out, in any tab, one that was at the provider meanwhile among them. It holds that
    the service answers 401 to nobody, and that somebody with every role but the one a move
    takes has no button for it and is answered 403.
  - _An app that goes by a certificate_ (`--auth client-certificate`) has something started
    that stands where the proxy would and writes its headers, as `npm run dev` does, and a
    second address where it writes none. No certificate is shown and none is checked. Node
    can end TLS and ask for a certificate. What a project has not got is an authority to
    issue one, which takes a package or a program of the system's.
  - _A Rust project_ has the same run, file for file, in `web/`. The run is a layer of the
    `web-app` part, which every template with an app stands on. What a template has of its
    own is what starts its service and where the run hears what there is to go through
    (`published.ts`). A Rust service publishes its examples and its rules in Rust, so there
    the run asks formation (`publishedOf`, in `@formationjs/cli`), which reads them out of
    the config and the schemas. The program is the one `cargo build` left, started with the
    environment the app's own tests give it, and is never built by the run. In
    `rust-fullstack-single` it is one process on one port. Held by three examples that
    cover both templates and each way of asking who is calling
    (`scripts/golden-app-rust-browser.mjs`): the run is made from a terminal that names a
    real provider and a real database, has to say so where no program is built, notices
    the faults the TypeScript journeys plant, and goes through a resource that is added.
  - _Held by_ the journey of `examples/golden-app-fullstack`, which is created with it and
    runs it in CI, and by six faults planted there (`browserFaults` in
    `scripts/golden-app.mjs`): each passes every other test of the project and fails this
    one. That gives this repository, for that app, the look a person has had to remember to
    take. The apps that ask who is calling run it in their journeys as well, with faults of
    their own that are about being signed in (`signedFaults`, `kitSignedFaults`,
    `certifiedFaults`): a sign-out that leaves somebody at the provider, a button for a move
    their roles do not allow, a name nobody can read in dark, and a certificate's subject
    that makes the page wider than a phone.
  - _On Express and on Fastify_ it is held by the journeys of
    `examples/golden-app-fullstack-express` (`--auth oidc`) and
    `examples/golden-app-fullstack-fastify` (`--auth client-certificate`). Until those
    there was no whole app that was not on Hono: a create on either wrote a project, and
    nothing here installed one. Neither needed a line of a template or an emitter changed.
    Beside the browser's faults each has its framework's own planted, which the tests that
    ask through the app notice (`onExpressFaults`, `onFastifyFaults`): a file of records
    Express leaves unread, a followed list whose reader hung up and Express told nobody,
    and a caller read from headers Fastify was handed already joined. Each journey also
    creates that API asking nobody, with no browser's run, and typechecks, tests and builds
    it. The other pairs (Express beside a certificate, Fastify
    beside a sign-in, either beside shadcn/ui) are made by nothing here. Neither API's
    whole app has been taken through a clean-room journey: no image of one was built.
  - _Not built:_ a sign-in that runs out, in the browser. The provider gives every token of
    a run one life, and a short one would end the other tests' sign-ins too. The project's
    `test/sign-in.test.tsx` holds it, in a document with no screen. Somebody without a role
    where the callers go by a certificate: the roles could be written for a second subject,
    and that run has one. The two Rust whole-app templates have no such layer, and neither do
    their examples. Contrast is not measured for text over a picture or a gradient of two
    colours, for what a style draws before or after an element, or for a state nobody put
    the page in (a pointer over a button).
- **A project begun with schemas of its own. Built** (0.8.0). `formation create` takes
  them as `--resources`, and puts them where the template's task would be: in `schemas/`,
  in the config in the order given, and in the first migration. All five templates take it, and
  `create-formation` and the MCP tool `create_project` do. The template's files speak of the
  first of them that points at no other, and what they were told is on record in
  `.formation/manifest.json`, so that `upgrade` does not bring a task in. A schema with no
  `title` is named after its file, and the name is written into the config (0.8.1).
  - _Held by_ `own-schemas.test.ts` for every template and way of asking who is calling, by
    `own-schemas-names.test.ts` for what a resource is called and what is refused, by a
    chat created beside `examples/golden-app-fullstack-oidc` whose own tests and browser's
    run pass (`besideAChat` in `scripts/golden-app.mjs`), and by the same chat as a crate in
    `scripts/golden-app-rust.mjs`.
  - _Not built:_ a Zod module as one of them, a document of several schemas, and the option
    for a template of somebody's own.
- **A whole app drawn with shadcn/ui. Built** (0.8.0; the owner said yes to its seven
  packages by name). `formation create --template fullstack --ui shadcn` lays the kit's
  layer of the `web-app` part over the same app: Tailwind 4 through its Vite plugin, a
  stylesheet with the kit's variables for light and dark, the `@` alias, `components.json`,
  every component the generated pages and the frame import, and the frame itself. The two
  Rust whole-app templates take it as well, since they stand on the same part and no Rust
  had to change. The policy the app is served under is the one it was: Radix writes a
  `<style>` of its own for a list that scrolls and for a dialog that holds the page still,
  so the number MUI is handed is handed to it too, and nothing unsafe is let in.
  - _Held by_ the journey of `examples/golden-app-fullstack-shadcn`, created with
    `--tests playwright`: every resource's pages in light, in dark and at a phone's width,
    over a resource with a field of each kind the kit draws (a line, a paragraph, a number,
    a switch, a choice, a date, another record, a state with moves, one of several shapes, a
    word or a list), and five faults only
    that run finds (`kitFaults` in `scripts/golden-app.mjs`). Beside a sign-in it is held
    by the journey of `examples/golden-app-fullstack-shadcn-oidc`: its own tests take a
    person through an identity provider, and three faults in the frame are planted there
    (`frameFaults`). The same journey creates the kit with `--auth client-certificate`,
    typechecks it, runs its tests, builds it with the build it alone has, and removes it.
    Every one of these builds is asked for its stylesheet. The ring that shows where the
    keyboard is, and what `primary` comes to on a light page and a dark one, at rest and
    under a pointer, are worked out from the stylesheet and the theme in tests
    (`project.test.ts`, `theme.test.ts`).
  - _The kit is on record._ `upgrade` takes it from `.formation/manifest.json`, beside
    `tests`, and not from `"ui"` in the config, which somebody may change and which only the
    generated components and the theme follow. Where the two differ it says so and carries in
    the kit the project was created with.
  - _Checked and not compared:_ `check-template` drafts and counts every combination of the
    template's choices. The test that a draft lists what a real create writes makes
    eighteen of the thirty-six that `fullstack` has. The other eighteen are shadcn, or a
    browser's run, or both, beside Express and beside Fastify (each with its three ways of
    asking who is calling), and are drafted and counted and not compared with a create.
    Two of those are examples, which a real create writes: Express with a sign-in and
    Fastify with a certificate, each with a browser's run.
  - _Not built:_ an example of a Rust project drawn with it. The template's tests hold what
    is laid down, and one of each was made once by hand, typechecked and built, without its
    tests against the Rust service. An animation when a dialog or a list opens: the kit's
    classes for it are in its components and mean nothing without `tw-animate-css`, a
    package nobody has been asked for. A change of kit in a project that exists. And
    nothing holds that the open page's name is brought into view in a navigation wider
    than a phone: it was looked at.
- **What a project is behind on.** `formation doctor` reads a project and says: the template
  it was created from has moved on, a floor in its `package.json` now lets in a version
  with a known advisory, a key its CLI knows is not in its config, its lock file and its
  `package.json` disagree, its config names a UI kit that is not the one its frame was
  created with (which `upgrade` says today and `sync` does not). It changes nothing. `upgrade` and `sync` are what act.
- **A project's own data dictionary.** One page written from the schemas: each resource,
  its fields, what each holds and who may do what. It is what a new member of a team asks
  for first, and the schemas already hold all of it.
- **A second showcase, of another shape.** Bellpull found what a thread of questions and
  typed answers needs. The next is to be built on the first two of this list: records that
  agents and people move through declared states. As with Bellpull, each place it has to
  step outside what formation writes is written down, and that list is what is built next.

MongoDB and DynamoDB were raised and set aside for now. What would decide them is the
list: narrowing by a value or a range and ordering by a column are one `WHERE` and one
`ORDER BY` in Postgres, and in DynamoDB are indexes chosen ahead of time.

And the order of work after 0.8.2, which the owner settled on 2026-12-30. Another model
reviewed `main` as 0.8.2 was being released and named five weaknesses. Each was checked
against the source before it was taken. The order is GraphQL and Java side by side, since
they share few files, and then depth before breadth. No other new language, database or
UI kit (C#, Python, USWDS) is started until the list is done.

1. **GraphQL mutations**, on the TypeScript adapters that answer queries today. Then
   **GraphQL on Rust** (axum), then the **federated subgraph**, which the owner asked to
   have before the depth items and not after.

   The Rust library is `apollo-compiler` with `apollo-parser`, and not `async-graphql`,
   which an earlier note here named. `apollo-compiler` builds its schema from the
   document's text when the program starts and runs a request against it with resolvers
   found by field name, which is this plan's rule: the document that is written is the
   schema that answers. `async-graphql` builds a run-time schema type by type in code and
   takes no schema document, leaves a field that failed out of the answer where the
   language says `null`, and puts root fields in the order they finished. Two things are
   guarded in `apollo-compiler` 1.34: an argument written with no value is dropped as
   the syntax tree is converted, so such a document is refused before anything is asked,
   and the number of validation messages has no bound, so it is measured against the
   limit on a document's length. In the Rust service the audit entry is written by the
   route and not by the handler, so a resolver is given one generated function that asks
   and records, and nothing else to call.

   Built for Rust so far: `emitAxumGraph` in `@formationjs/api-axum`, which writes
   `POST /graphql` for one record read by its key, for a page of a list with the filter,
   the order and the cursor its route takes, for the records the fields of either point
   at, and for mutations. Each is asked of the resource's own handler. The caller
   is identified once for a request, by the way the routes are handed, and authorization
   is the handler's: each field is held to its own resource's rule, and one that is
   refused is `null` with the route's refusal under it. Where the project keeps its reads,
   each is put on record as the route puts it, and a request that is refused whole is on
   record as what it asked for. A list that
   can be followed is listed here, and followed over its route, as in TypeScript. What a
   query comes to is counted before anything is read, under the TypeScript service's
   limits, and lists are read one after another. A request that is refused
   before a handler is asked is refused with the status and the body the TypeScript
   service gives, and `examples/golden-rust/spec/graphql.test.ts` compares the two. Where
   a library makes them differ, `graphql-requests.ts` beside it says so case by case.
   `graphql-callers.test.ts` sends the same requests as each kind of caller, and compares
   the audit entries of the two as well.

   A mutation on Rust creates, replaces, revises or deletes one record by the handler its
   route asks, so authorization, validation, the conditional write (`ifMatch`), the row
   lock and the retry of a write PostgreSQL ended are the route's. The root fields of a
   mutation run serially, and each is a run of its own: the write is made, what is asked of
   its answer is read with nothing kept from before it, and only then is the next begun.
   Nothing is atomic across them. A refused write stops none after it. A failure of the
   service stops all of them: the answer is a 500, and what was not made is on record as
   that. The operation that is run may ask for ten writes, counted before one is made. The
   limits on what the library itself has to do (depth, fragments, names, fields in all)
   hold for every operation of a document, a mutation too. An operation that is not run writes nothing,
   so its writes are no reason to refuse the request, as its reads are not. A write is on
   record in every project, so `create_graph` takes the audit sink wherever there is a
   mutation. The input is built by the generated module and not by the library, for three
   reasons, each held by a test: the library hands on a field whose variable was not sent
   as null, which would blank it; it does not make a list of one value in a variable's
   default; and it copies a variable's value for each time a document names it, so the
   input is measured against `MAX_BODY_BYTES` as it is built.
   `examples/golden-rust/spec/graphql-writes.test.ts` sends some hundred and sixty mutations to
   both services as each kind of caller, in memory and in PostgreSQL, and after each one
   compares the answer, every record stored and the audit entries.

   A mutation cannot be sent by a page of another site. The graph's route reads a body
   under `Content-Type: application/json` alone, on one line, as the resource routes do,
   which a browser does not send across sites without asking first. A created Rust project
   refuses every request a browser says another site sent besides (`cross_site.rs` in the
   `rust-service` template), and `/graphql` stands behind that.

   A created project can ask for it: `formation create --graphql graph` with any of the
   three Rust templates, or `"graphql": "graph"` in a config followed by `formation sync`.
   The modules are children of the app module (`src/app/graphql/`), which declares them, so
   a sync is enough and `src/lib.rs`, the project's own file, has nothing to add. The app
   makes one set of repositories and hands a copy of each to its routes and the set to the
   graph, with the same audit sink and the same way of identifying a caller. The path is
   nested in the app's router, so the timeout and the cross-site filter are around it. In the
   two templates with an app it is `/api/graphql`, as it is in the TypeScript ones. The two
   crates are listed in `Cargo.toml` by a create that asks, and named by `sync` where they
   are missing.

   Not built for Rust: rules about one record (`records`), held moves (`x-formation-moves`),
   a unique constraint (`x-formation-unique`), a field for who is calling and a field only
   the app can fill, which the Rust routes do not have either. Each is refused by name as a
   diagnostic of the run, and nothing is written. Nor are tools for an agent (`"mcp"`),
   which are built beside Hono alone.

   Built, the first slice of the **federated subgraph** (Apollo Federation 2), beside Hono,
   Express and Fastify: `"graphql": "subgraph"`. A type whose resource has a `read` is an
   entity (`@key`), `_service` answers the schema's text to anybody, and `_entities` answers
   records by their keys through the same `read` handlers, with their access rules, record
   rules and audit entries. Each representation counts as one read toward `MAX_CALLS` and
   as one field toward `MAX_COST`, and its fields count toward `MAX_COST` once for each
   representation of their type. A
   representation that is not exactly a type and its key refuses the request with a 422
   before any record is read. `examples/golden-api/src/subgraph.test.ts` composes the schema
   with `@theguild/federation-composition`, a dev dependency of that example alone, and asks
   the three frameworks the list in `examples/golden-rust/spec/subgraph-requests.ts`, which
   Rust is held to as well (below) and Java is to be. A project that says `"graph"` is written what
   it was.

   Built, the second slice: **a gateway asks it**. `examples/golden-api/src/gateway.test.ts`
   runs `@graphql-tools/federation` (MIT, a dev dependency of that example alone) over two
   generated services and one written by hand that holds keys of the first one's records,
   in process, and holds what the service was sent and what went on record beside what the
   gateway answered. A field of a record may have an alias in a subgraph, which a gateway
   passes on from its own caller and makes of its own where two types in one fetch have a
   field of one name. What the refusal was for still holds: one field of one record has one
   name, counted by its place in the answer and not by selection, since two selections of one
   name are merged into one record. An alias is at most 64 characters (`MAX_NAME`), since it is
   written once for each record: without that, eight thousand characters were room for an
   answer of fifteen million. Running the gateway found one thing the rule did not have: it
   asks for the key and `__typename` of a record under their own names whatever its caller
   called them, so `{ team { ref: id } }` was refused. Those two may have two names. A project
   that says `"graph"` takes no alias there, as before.

   Reviewed on 2027-01-01 before it was pushed, for an answer larger than what was counted,
   for work that grows faster than the document, and for a record read that was not counted
   or not put on record. Nothing of the last two was found: 120,000 random documents gave no
   value under more names than the rule allows and no 500, and the emitter's output for 400
   random projects that are no subgraph is unchanged to the byte. The rule adds one thing to
   the largest answer: a record's key may be written twice. From the review: the key and
   `__typename` may be under any two names and not only their own besides one, since the
   gateway makes up a name for the key where its caller gave the key's own to another field
   (`{ team { id: name ref: id } }`), and a field written with its own name for an alias
   (`total: total`) is no longer taken for renamed. Left: a name of a field of `Query` has no
   limit of its own, in either kind of graph, and is repeated in the path of each error, so
   one of 7,900 characters on 201 refused records is an answer of 1.6 MB. That is under what
   other answers may be, and is for a later limit in both.

   Built, the third slice: **the subgraph on Rust** (Axum), on 2027-01-01. The same schema to
   the character, and the same limits, rule about names, answers and entries.
   `examples/golden-rust/joined` is made by `formation sync` from the schemas and the rules of
   `examples/golden-api/joined`, and `spec/subgraph.test.ts` there sends the running service
   the lists the TypeScript one is sent, in memory and in Postgres, and composes the schema it
   answers, alone and with that of a TypeScript service. `tests/subgraph.rs` counts what no
   answer shows: a record is read once however often it is named, and nothing is read for a
   request that is refused. No crate was added, and a project that says `"graph"` is written
   what it was, to the byte. Where the two differ is in the README and pinned in that spec.
   No gateway was run over the Rust service then. The fifth slice runs one.

   Reviewed on 2027-01-01 before it was pushed, for a record read through `_entities` by
   somebody its route refuses, for a panic on what a caller sends, and for work a request
   under every limit can ask for. Nothing of the first two was found. Of the third, one: a
   variable named as often as a document has room for had its key cut and copied for the
   record once for each naming, before the request was refused, which was 0.3 s of a core for
   one request from nobody at the key limit of that day. It is cut once. Two protections that
   nothing noticed when they were removed have requests in the shared lists since: a selection
   on `_Entity` that unfolds under no representation, and a second name for a key that is
   longer than a name may be. Left, and small: the list a variable holds is read once for all
   the fields that take it, which no test counts. And one request that `graphql` answers and
   the Rust library refuses is pinned with the others: one name for `__typename` in a fragment
   on one type and for a field of another kind in a fragment on another.

   Built, the fourth slice: **the subgraph on Java** (Spring), on 2027-01-01, held to the
   TypeScript one to the character.
   `examples/golden-java/joined` is a second Gradle project, of the schemas, the rules and the
   audit of `examples/golden-api/joined`. `examples/golden-java/spec/subgraph.test.ts` sends its
   jar the shared list, in memory and on PostgreSQL, compares each answer and each entry
   with the TypeScript service's, and composes the schema the running jar answers, alone and
   with a TypeScript service's. No gateway was run over it then. The fifth slice runs one.
   The kit has the same classes as for a graph, with what a gateway asks written in where
   the project asked for it, and three of its own (`GraphEntities`, `GraphRepresented`,
   `GraphNames`), so a project that says `"graph"` is written what it was, to the byte. Two
   differences from TypeScript stay, both because graphql-java holds every operation of a
   document to the schema: a name a field may not have, or a cost over the limit, is refused
   in an operation that is not the one run, and a document that hands its fields over 10,000
   values is refused for that first. Both are pinned in the spec.
   `examples/golden-app-spring-client-certificate` is created with it.

   Reviewed on 2027-01-02 before it was pushed, with 9,000 queries made at random sent to the
   Java and the TypeScript service as six kinds of caller. No record was read that its route
   refuses, a record that is hidden and one that is not there could not be told apart, nothing
   a caller sent became a 500 or an entry of its own wording, and no answer or entry differed.
   One thing was slow: a record written as the default of a variable was read again for each
   time the variable was named, which a document has room to do thousands of times, so 8 kB
   from nobody took a third of a second to refuse. A default is read once now. Nothing had
   noticed a default that was not counted, and three tests do since. Seen and left: where a
   query does not fit the schema, the places a message gives may differ from TypeScript's.
   The same was in TypeScript, and is closed in the change after this one: a default with
   1,150 names of its own, named 4,624 times through fragments, took 1.8 seconds to refuse.
   A default is read once per request there too, and the request is in the list all three
   languages are sent (`MULTIPLIED`). Rust reads a written default where it is named, by
   looking through its names: 140 ms for that request in a build that is not optimized, and
   left so.

   Built, the fifth slice: **one supergraph over the three languages**, on 2027-01-02.
   `examples/golden-api/src/supergraph.test.ts` runs the gateway of the second slice over the
   Rust program (`examples/golden-rust/joined`: Team, Badge, Desk, Member), a jar
   (`examples/golden-java/notes`: Note, Shelf), the TypeScript `talks` (Thread, Message) and a
   service written by hand that holds keys of the records of all three. Each language has types
   of its own, since two services cannot both answer a field without `@shareable`. So the Java
   example has a third project, which the same generator makes. The schemas are read from the
   running services and compose with no error. One query is answered from all three, and one
   mutation writes to all three in order. Each is asked for its records by key, in a query the
   gateway makes, and answers a key that nothing has with `null`. For each of five callers what
   the gateway answers is what the record's route answers them, a refusal comes in the service's
   words, and the read is on record as theirs. `pnpm golden:supergraph` builds both programs and
   runs it, and so does the CI job `supergraph`. No difference between the three languages was
   seen through the gateway, and no emitter was changed. Not run: Apollo's gateway and router,
   and the three services over PostgreSQL behind a gateway.

   Not built: a field that points at an entity of another
   service (a stub type with `resolvable: false`), `@shareable`, `@external`, `@requires`,
   `@provides`, `@override`, compound keys, and a gateway of ours. Open, and seen through the
   gateway that was run:

   - Two fields of the gateway's answer that are of one type are asked for in one selection,
     so a field each gives a name of its own comes as one field under two names, and the fetch
     is refused. Letting a field have a few names, and not one, would answer it, and is a
     change to the rule to be decided.
   - A field of a page under another name (`badges { many: total }`) is passed on and refused.
   - A fetch of more than 201 records is sent as one and refused, and that gateway tells its
     caller nothing of it where the field may be null. So its batches have to be held to that.

   Apollo's own gateway and router were not run: their licence is not one this repository takes.

   Reviewed on 2027-01-01 before it was pushed. No way was found to a record past its `read`
   rule, to tell a record that is not the caller's from one that is not there, or to have a
   record of one type answered as another. One fault was found and is fixed: a list of
   representations written in the document was read again on every visit of the count, and
   counted for nothing where nothing was asked of it. Eight thousand characters were 1.4
   seconds of the one process, from nobody in particular. A representation counts toward
   `MAX_COST` now, when its list is read. To know when a gateway is set up: 201 reads is
   the most one fetch may ask for, counting each version and each record a field points at,
   so its batches have to be that small; it has to be told to pass `Authorization` on; and
   `_service` describes the schema to whoever can reach the service, which a project that
   serves no OpenAPI description does nowhere else.

   A security review read the mutations on 2026-12-31 (the generated module line by line,
   against the routes, the TypeScript graph and the library's source). It found no way to
   write without the right to, to write twice, or to write after a limit had refused the
   request. It found a second denial of service of the kind the first review found, and it
   is closed. The values inside a field's arguments were not counted, and the library holds
   every value to its type once for each operation that reaches it: a fragment with two
   thousand empty objects in one argument, spread by three hundred operations, was two
   seconds of work from one document of eight thousand characters, for a caller nobody had
   asked the name of. What fields and fragments are handed is counted now, each value
   and each directive wherever a fragment puts it, and a document is held to ten thousand
   of them (`MAX_GIVEN`): one that says each thing once cannot hold half as many. Two
   smaller things are closed
   with it. The writes of a request are handed one body's worth of input between them,
   where each was handed its own. And a whole number sent for a key is taken only while a
   number holds its digits exactly: past 2^53 it was read as the nearest number, which is
   another record's key. The TypeScript service still reads it so, since JSON is read into
   numbers before anything of ours sees it: a line of `APART`. Left, and said here: a variable sent under a
   name the operation does not declare is passed over without a word, so a misspelt
   `ifMatch` variable is a write that asks for no version, as a route with no `If-Match`
   is. And a 500 or a 408 does not say which of a request's writes were made: they are on
   record, and a create is not safe to send again unasked.

   What mounts it has to put `/graphql` behind the template's own layers (the timeout, and
   the filter that refuses a write a browser sends for a page of another site), and hand it
   the routes' own repositories, audit and caller. `tests/app.rs` in a created project holds
   each through the real listener: a mutation with `Sec-Fetch-Site: cross-site` is a 403
   with nothing stored and nothing on record. `scripts/golden-app-rust.mjs` asks the same of
   the built program in three created projects, one of each template, and plants six ways of
   mounting it wrongly. Five have to be noticed by both, and the sixth, a caller identified
   after the request's time, by the project's test, which has a clock of its own.

   One thing is in another order than in a route. A route identifies its caller before it
   reads a body, so a caller identified after the request's time was up has a body that can
   no longer be read, and nothing is made. The graph reads the body first, since whether
   anybody has to be asked is in the query. As first built, a mutation whose body had
   arrived was then still made after its caller was answered 408. A review on 2027-01-01
   found that, and it is closed: the route keeps the body (`Lent`, in `routes.rs`) and asks
   it once more when the caller is known. Past the time the answer is 408, nothing is made,
   and the 408 is on record as the caller's. The example's own tests and a created
   project's `tests/app.rs` hold it.

   The same review found the project's GraphQL tests could pass having asked nothing, in a
   project where no resource can be made and counted over GraphQL. One test now asks the
   path with a query that needs no record. Left and known: one request from nobody can put
   up to 201 lines on record where reads are kept, a request whose body cannot be read as a
   query is answered and not put on record, and no journey signs in to GraphQL in a
   full-stack project or by client certificate.

   A security review read what is built on 2026-12-31, before a project could ask for it. It
   found no way to read past a rule and none to learn that a hidden record is there. It
   found one denial of service, which is closed: the cost of a request was counted for the
   operation that is run alone, and the library holds every operation of a document to the
   schema, so a second operation that unfolds to tens of millions of fields cost half a
   minute and a gigabyte. Every operation is counted now, and the fields of all of them
   together (`tests/graphql.rs`, and two lines of `APART`). Three smaller things were found,
   and the first is closed. `emitAxumGraph` is told whether
   reads are kept apart from how the resources were written, so the command line gives
   both from one value, the input each resource was emitted with, and a test holds that a
   project that keeps its reads has a graph that records them. The other two are open. A key may hold U+0000, here and in a route's address, which an audit
   record kept in PostgreSQL text refuses: the request is then a 500 with no entry. And a
   body whose names are refused is answered with each name twice, so 100 KB of bytes that
   are not text come back as about 600 KB.

   Where the Rust graph differs from the TypeScript one, apart from the cases
   `graphql-requests.ts` lists. A number past the largest there is (`1e999`), written in an
   input, is refused with the whole request in Rust and under its field in TypeScript.
   The records one record points at are read one after another in Rust and side by side in
   TypeScript, so their audit entries may come in another order. Two list fields that ask
   for one page are two reads and two entries in both. After storage fails, Rust asks it
   nothing more and puts what was
   waiting on record as the 500 the request is answered with, where TypeScript goes on
   asking: held by a Rust test, and not compared. Where several fields are refused,
   TypeScript lists the errors as they settle and Rust in the query's order, and the spec
   sorts both. Two are known from reading and are not tested: a value that does not fit a
   non-null field stops the library's walk of the fields beside it, so Rust may read and
   record less, and a key cut at its limit inside a surrogate pair is recorded without that
   character in Rust and with half of it in JavaScript.

2. **Java with Spring Boot as a backend option**, moved up at the owner's word: before
   the depth items, and begun the same day. The third language for the service, held to
   the TypeScript service's answers test for test, as Rust is.

   What the projects that would use it need, as the owner gave it: Gradle (9.4.1 there),
   Java 17 (Amazon Corretto), Liquibase 5 for database migrations, PostgreSQL 18, tests,
   and a SonarQube analysis that passes with code coverage of at least 80%. A range of
   Java versions may be needed. The Spring Boot line there is not confirmed.

   What follows from that:
   - **Spring Boot 4.2 on Spring MVC, built with Gradle** through the Gradle Wrapper,
     pinned by checksum. Boot 3.5 is not offered: its open-source support has ended and
     the Spring MVC it manages has known advisories.
   - **One source for Java 17, 21 and 25.** The generated code keeps to the Java 17
     language level, and the release a project builds for is a setting. Nothing below 17:
     that would be Spring Boot 2.7, which has had no fixes for years.
   - **A shared kit package in every project.** SonarQube's default quality gate allows
     3% duplicated lines on new code, and two resources' handler and route files in the
     Rust example repeat each other for well over half their lines. So what every
     resource does (reading a body, cursors, `If-Match`, validation, lists) is one
     generated package, and a resource's own files hold only what differs.
   - **Coverage held in the project.** JaCoCo writes the XML report SonarQube reads, and
     the build fails under 80% of lines or of branches, so the figure is checked with no
     SonarQube server. The kit has generated tests of its own.
   - **Plain SQL through Spring's `JdbcClient`, not JPA**, unless the owner says those
     projects require JPA: the statements the other two services send are then the ones
     this one sends, and one answer can be held test for test.
   - **Liquibase runs the migrations formation already writes**, as a formatted SQL
     changelog, in a step of its own and not as the service starts. Liquibase 5 is under
     the Functional Source License (FSL-1.1-ALv2) and not an open-source licence. The
     owner's project already uses it. 4.33.0 is the last release under Apache-2.0.
   - **No regular expression library.** Java has no JavaScript engine for a schema's
     `pattern`. The emitter translates the patterns that mean the same in
     `java.util.regex`, proves each against JavaScript, and refuses the rest by name.
   - **It answers GraphQL too**, as an option beside the routes, through graphql-java and
     not Spring for GraphQL: the limits on a request and the words of a refusal are
     formation's own, and the endpoint has to ask for them in its own order.

   Built (2026-12-30): `packages/api-spring` and
   `examples/golden-java`, which the emitter is called for directly. Every resource the
   Rust example has, and the four that point at each other, in memory or in PostgreSQL,
   with every REST route: a list with filters, ranges, sort and cursor, read, create,
   replace, revise and remove, with version tags and `If-Match`. The Java program answers the cases the Rust program is
   held to (`examples/golden-rust/spec/agreement.ts`, shared by both), with each
   difference from TypeScript pinned beside its reason.

   In PostgreSQL the repository is plain SQL through `JdbcClient`, with every value a
   bound parameter. For the same requests its table holds the rows the TypeScript
   service's holds. A write locks the row from the read to the update, as the Rust
   service does. A revise takes the weaker lock (`for no key update`), so two that point at
   each other's records do not wait for one another. Liquibase 5.0.5 runs
   formation's own migrations, one changeset to a file, and a later migration adds a
   file and changes none. The same jar migrates under the Spring profile `migrate` and
   serves without it. The service does not start on a database that is behind, or that
   was migrated with a file changed since, and says what to run. Liquibase's analytics
   are off. The database is named by `DATABASE_URL`, and a start says so where the
   connection to it is not encrypted. The 80% gate counts the PostgreSQL repository and
   is checked on every build. The tests that need a database run where
   `TEST_DATABASE_URL` names a server: without one the build says they did not run, and
   on CI it fails.

   A field that holds another record's key is checked on every write, and a record that
   another points at is not removed (`on delete restrict`). In PostgreSQL the foreign
   keys of the migration do both, and the service reads which of them refused. The
   service serves its OpenAPI 3.1 document at `/openapi.json`, written with the routes
   and kept in the jar as a file. It is the document the other two services give, less
   what this one does not do: CSV, and a write that loses a race.

   An address with a semicolon in it is refused with a 404 before the service reads it.
   Spring takes what follows a semicolon for a parameter, so `/orders;x=1` would have
   been answered as `/orders`, and an access rule would have been shown another address
   than the route. Encoded (`%3B`), a semicolon is a character of a key.
   A letter of a route written as its code (`/%6Frders`) is refused for the same reason,
   as the TypeScript service refuses it (section 10, "An address is spelled one way").

   Access rules, record rules and audit entries are built (2026-12-31), with the
   answers the TypeScript service gives. Each handler method states its own operation, and
   the grant for it is decided there, after Spring has matched the route. No rule is
   looked up by a path. An operation with no rule stated is closed. A project supplies
   `Identify` as a bean: given the request, the caller or nobody. With no such bean every
   caller is nobody. Six resources of `examples/golden-java` have rules
   (`examples/golden-java/guarded`), and the Java service is held to the Hono service made
   from the same schemas and config: every operation as seven callers, in memory and in
   PostgreSQL.

   A record rule is a condition in the SQL of each statement that finds or writes a row,
   with the caller a bound parameter. So a list, its total and its cursors are over the
   records the caller is given, and a write asks again in the statement that writes. Those
   conditions are the ones the TypeScript repository has (`packages/db-postgres`).

   An audit entry is written after the handler and before the answer is sent. It holds what
   the other two services put in theirs, and no request body. It goes to an `Audit` bean,
   and with none to standard output as one line of JSON. Where it cannot be written the
   request is a 500, and a change that was made stays made. Two requests are answered by
   Tomcat before any route and leave no entry: an address that cannot be decoded, and one
   with more than 100 header lines. Both are a 404, and for the second that is the wrong
   word.

   Known and not closed, and the same in all three languages: a key, or a field that
   holds another record's, of more than about 2,700 bytes is a 500 in PostgreSQL, which
   takes no longer entry in a B-tree index (SQLSTATE 54000).
   Two removes at once of records that point at each other deadlock in PostgreSQL, which
   ends one of them. That one is run again, so both answer 409 and both records stay.
   A remove deletes only the row it held and asked its rules of: one stored, or given to
   the caller, between its read and its delete is not there for it.

   The template and the command line are built (2026-12-31). `formation create --template
spring-service` writes a Gradle project, and `formation sync` and `formation add` keep it
   in step. The Java package is `--java-package`, or the project's name with each hyphen as
   an underscore. The config says it once, as the folder in `"out"`, and `"app"` and
   `"migrations"` are held to the layout Gradle and Liquibase read. A package or a project
   name that is not one is refused before a path is made of it. The Java release is
   `javaRelease` in `gradle.properties`: 17, 21 or 25. The class the service starts with and
   its test are generated, so a created project passes its own coverage gate with no test
   of its owner's, with a database and with none, and with no resource left in it.

   With no `DATABASE_URL` the service keeps its records in memory and says so as it starts.
   `DATABASE_PASSWORD_FILE` is read for each connection the pool opens. A `DATABASE_URL`
   that is set and empty, a password given both ways, and a password file with no
   `DATABASE_URL` each stop the start. So do the profiles `memory` and `migrate` together:
   a migration of no database would end as if it had been made. Both settings are read as
   they were given and not as Spring's properties, which fill in `${...}`: a password may
   hold those characters, and Spring's failure on a name it does not know repeats the whole
   value. The file's name is repeated in a message only where it is a whole path, since a
   password has been given in its place before now, and no more than 64 KiB of it is read.
   The TypeScript and the Rust service do both as well (they repeat a path from a root and
   no other name, and read 64 KiB at the most), each with tests in the project it is
   written into. `resolveRecords` is run for every resource, those
   with no record rule too, so one that points at a hidden record is refused until it says
   which of its records a caller is given. `folderClashes` is asked before a file is
   written. A resource or the description under `/error` is refused, since Spring answers
   there itself.

   The Gradle Wrapper's jar is the one file of a template that is not text. A template may
   carry it where its SHA-256 is the one Gradle published, and no other binary: no file of
   a template may be at a path that ends as the jar's does, since what writes a project
   goes by that. The file that tells the jar which Gradle to download is held to Gradle's
   own host and to a hash. At an upgrade the project's name is asked again, for Rust too:
   it is read from the project's manifest, and the template's files are written with it.
   A package, or a resource's folder, may not be a name Windows keeps for a device. A test holds
   the template's lock files, wrapper and build to `examples/golden-java`'s and the
   emitter's, so what is looked up in an advisory database for one holds for both.
   `examples/golden-app-spring` is the created project, held by
   `scripts/golden-app-java.mjs`: created, built offline, run in memory and on PostgreSQL,
   grown by a resource, a column and access rules, emptied, and broken on purpose.
   `examples/golden-app-spring-client-certificate` and `examples/golden-app-spring-oidc` are
   the two that authenticate, held by the same script. The second answers GraphQL too.

   Authentication is built (2026-12-31): `--auth client-certificate` and `--auth oidc`, and
   `/whoami` with each. The classes that find out who is calling are the project's own, beside
   `Application`, under the settings and rules the TypeScript and the Rust template have. The
   service does not start with a setting that is missing or cannot mean what it says. A bearer
   token is checked by Spring Security's `NimbusJwtDecoder` and its validators, from the one
   dependency `spring-security-oauth2-jose`. Spring Security's filter chain is not in the
   project: the generated handlers decide who may do what, and a second gate would have
   defaults of its own. The key a token is checked with is chosen before the decoder is asked,
   by the project's `ProviderKeys`, so a provider that is out of reach is a 500 and a token
   that does not hold is nobody's. EdDSA is not taken, since the decoder's library needs
   another one (Tink) for it. Neither way has been run against a real provider or proxy.

   A security review of the two (2026-12-31, the classes line by line against the Rust and the
   TypeScript ones, and the libraries' bytecode where a claim stood on it) found no way for a
   request to be taken for a caller it is not. What it found is closed in the same change, each
   with a test seen to fail first. Requests waited without limit, each on a thread, behind one
   fetch of the keys: 64 may now, and keys are asked for ahead of time by one request. The
   issuer was compared after the decoder had read it as an address, so `HTTPS://` and `/x/../`
   passed: it is compared as text as well. An RSA key was measured by the bytes it was written
   in. A key's own `exp`, `nbf` and `revoked` are read. Left, as in the other two
   languages: a request with a token while the provider is away is answered 500, and what the
   server logs for each of those is not held down. Left, and Java's alone: libraries are held
   to a version by the lock file and not to a hash (`gradle/verification-metadata.xml`).

   A write a browser sends for a page of another site is refused by a filter of the project's
   (`CrossSite`), held to the list of cases the other two languages have. The routes' rule about
   a body's type already refused such a write, and it is the second of the two here too.

   GraphQL is built (2027-01-01): `emitSpringGraph`, which `examples/golden-java` is made
   with. `POST /graphql` answers one
   record by its key, a list as the routes give it, and the record a field points at, each
   through the resource's own handler and one after another. graphql-java (26.2, the version
   Spring Boot manages) parses a document and holds it to the schema. What is formation's is
   the syntax check that says where a document is wrong, the limits, which a document is held
   to before the library validates it, the reading of values, and the run. Nothing the library
   says of a document is passed on. The service is sent the requests the Rust service is held
   by (`examples/golden-rust/spec/graphql-requests.ts`) and answers as the TypeScript service
   does, body and places, but for six of them, each pinned with both answers and both records
   in `examples/golden-java/spec/graphql-parts.ts`. Three are refused for an operation that is
   not the one run, which is counted as it is in Rust.

   Authentication, authorization and the audit record hold through a query as they do on a
   route (2027-01-01). Who is calling is asked once for a request, and only where something it
   names or reaches has a rule. It is asked once the document has been weighed and before it is
   validated, since a request that is refused for a limit or for not fitting the schema is on
   record as somebody's. A body that is no request, no JSON or no GraphQL is refused with
   nobody asked and nothing on record. Each handler a query asks applies its own rule and its
   record rule, and puts one entry on record: one for a record however many fields point at it,
   and all under the id the answer names. The Java service is held to the TypeScript one for
   every kind of caller, answer and record (`graphql-callers.test.ts`, whose cases are the Rust
   service's, and `graphql-records.test.ts`). It parts from it in two places more. Once a handler
   has failed no other is asked, and what the request still came to is on record as the 500 it
   was answered with, as in Rust: TypeScript asks the rest, and has them as they went. And over
   Postgres a key with half a surrogate pair in it names no record, since storage is not asked
   for it: the TypeScript service's driver sent U+FFFD in its place, which is another key. That
   second one is closed: such a key names no record in TypeScript either.

   Mutations hold to the same (2027-01-01). The fields of `Mutation` and the `etag` of a record
   are those of the shared schema, and each write asks the handler its route asks, which
   validates the input, applies the access and record rules, compares the version in `ifMatch`
   and puts one entry on record. Writes are made one after another, ten in a request at most,
   counted before who is calling is asked. What is asked of one is read before the next is
   begun, and nothing read before a write is answered after it. A refused write is that field's
   error and the others are made. Once one has failed no later one is made. The inputs of a
   request's writes are bounded together by the size of one body, as in Rust. A field is
   generated with the class of its resource's routes, so that a graph with an operation the
   routes lack does not compile. The cases are the Rust service's
   (`examples/golden-rust/spec/graphql-writes.ts`), and after each the answer, every stored
   record and the audit entries are compared with the TypeScript service's. Java wrote less
   than TypeScript in three places: two inputs that are over one body together, a key with
   half a surrogate pair, and a whole number over 2^53 sent as a variable for a key, which
   TypeScript rounded to another record's key. TypeScript does as Java in all three since,
   and `examples/golden-java/spec/graphql-writes.test.ts` holds the two to one outcome.

   A project can ask for it (2027-01-01): `formation create --graphql graph`, or `"graphql":
"graph"` under `"server"` and a sync. The endpoint is a controller of the kit, so it is
   behind the valve, the limits and the cross-site filter every route is behind, and is handed
   the `Intake` (who is calling, and the audit record) the routes are. `GraphqlTest`, generated
   into the project, starts the service and compares the two ways in.
   `scripts/golden-app-java.mjs` asks the jar for the same and mounts the endpoint past each of
   those on purpose, which that test has to notice.

   graphql-java is in no project that did not ask for it. Gradle holds a build to its lock
   file, which only a resolution over the network can write, so a created project's has to be
   right from the start. The command line adds the library to `build.gradle` and its three lines
   to `gradle.lockfile`, where that locks the Spring Boot the lines were resolved with. The
   alternative, a second lock file for each `--auth` kept in the template, would be two more
   files to write at every new version, and one of them stale says nothing until a build fails.
   A test holds the three lines to what Gradle wrote for `examples/golden-java`, and the journey
   has Gradle write the created project's lock files again and requires no change. A project
   that is switched in its config is told both steps by `sync`, each until it is done.

   Reviewed on 2027-01-01 before it was pushed, for a record read by somebody who may not, and
   for a record of what was asked that is not true. Nothing of either was found. Made faster:
   what a refused request asked for is found for every request, and the key a variable holds
   was made ready again for each field that named it. One request from nobody could put up
   to 201 entries on record, each with a key of up to 16,384 characters, where a route puts
   one. That was the limit of all three languages, and a key is 1,024 characters at most in
   all three since. A failure of the library while it holds a
   document to the schema, which no document is known to cause, is answered 500 with no entry,
   where TypeScript has a 422 on record. A graph handed an operation that a resource's routes
   lack would have answered it, which was closed with the mutations.

   The mutations were reviewed on 2027-01-01 before they were pushed. Nothing was found that
   writes, or tells of, what the route of the same record would refuse: each write reaches the
   function its route calls, as this request's caller, and the owner of a record and the
   fields only the service fills are not in an input. Changed after it: an input is measured
   when its handler asks for it, so a write its caller may not make takes no room from the ones
   after it, and a control character in a text is written as its escape without a format call
   for each. Three things it found are of all three languages or of TypeScript alone, and are
   the next change: a request refused whole puts one entry on record for each field of `Query`
   or `Mutation` it named, each with the key it was given, so one variable of 16,384
   characters named by fifty fields is megabytes on record from one caller nobody knows;
   TypeScript gives each write of a request a body's worth of input where Rust and Java give
   them one together; and over Postgres TypeScript removes the record a key with half a
   surrogate pair was rounded to and puts the key as sent on record. Also left: after a failure
   the answer does not say which writes were made, which the record does.

   Those three are closed. A key a graph takes is 1,024 characters at most in all three
   languages (`GRAPH_LIMITS.key`): one refused request of six fields with a key of 16,000
   control characters put 577,000 characters on record, and puts under 40,000. The writes of
   one TypeScript request share one body's worth of input. A text key with half a surrogate
   pair names no record in TypeScript, and a whole number past 2^53 sent in a variable for a
   key is a 422 in all three, for a query as for a mutation: Java held only a mutation to it,
   and TypeScript neither. It is not put on record as a key either, since its digits are not
   what was sent.

   Reviewed on 2027-01-01 before it was pushed. One fault was found and is fixed: what is
   asked below a field was found again for every element of a list inside a record, which no
   limit counts, so a few thousand characters over records with long lists took seconds. A
   key with half a surrogate pair in it read the record with a question mark there on
   Postgres, which is fixed too. Left, and true of all three languages: an answer is not held
   to a size. A list inside a record is counted as one field however long it is, so ten lists
   of long records are ten times what `GET` gives. And a filter's text may be as long as the
   body, where a route is held by the length of an address. A number with an exponent of over
   ten digits is answered 400 on Java, where TypeScript runs the query and refuses the field.

   Not built, and each refused by name with no file written: CSV, a followed list, state
   moves, a field only the app can fill, tools, a typed client, a web app in front
   of a Java service, any database but PostgreSQL, and `formation adopt` and `formation
resource` in Java. CSV has no key in a config: the emitter alone can be asked for it.

   What a service needs in order to be deployed is built (2026-12-31). The health check is in
   the kit, with no Actuator: `/health` (liveness), as the other two languages have it, and
   `/health/ready` (readiness), which they do not have. Readiness asks the database over a
   connection of its own, once a second at the most, so a service whose pool is busy is not
   taken for one with no database, and a stranger who asks costs it nothing. A failure is 503
   and `{"ok":false}`. The log says why by the SQLSTATE, once for each change. Neither half
   asks for a caller or is put on record. The stop is graceful: `DRAIN_SECONDS` as in the
   other two, not ready and `Connection: close` meanwhile, then 30 seconds for the requests in
   flight, then the pool. There is no time limit on a request, which the other two have.

   The image is built on Amazon Corretto 17 (Amazon Linux 2023): `17-al2023-jdk` to build and
   `17-al2023-headless` to run, each by its digest. There is no official Corretto 17 image
   with no shell, and none named a JRE. The heap may take half of the container's memory, and
   the template gives a pod 768Mi. `compose.yaml`, a CI workflow and the Kubernetes base and
   local overlay are the Rust service's, with what differs for Java said where it does. Java
   17 has no post-quantum key exchange for TLS, so the Postgres of both offers a classical one
   beside it. `scripts/clean-room-java.mjs` walks the image and compose for each `--auth`, in
   three CI jobs.

   A review read these files on 2027-01-01, against the Rust and the TypeScript templates'
   own, and found nothing high. Four things were closed in the same change. Whoever asked for
   readiness while one question to the database hung waited behind it, each on a thread of
   the server's, and is now told the last answer at once. The health check's connection was
   not told what a project tells the pool by `spring.datasource.hikari.*`, which can be
   whether the server's certificate is checked. The image's health check went by way of a
   proxy where Docker was told of one. And the README said the log never names the database's
   host or user: that is so of the health check's own line, and not of the pool's warning or
   of a failed request's error, and the README now says which. Said in the README and left as
   it is: a migration that is killed leaves Liquibase's lock taken until it is let go by hand.

   Not built, and with nothing to ask for them by: Terraform and the overlays for AWS, a walk
   on a cluster (the Kubernetes files are built by kustomize and read, and have never been
   applied), a check of the libraries' advisories in the created project's own CI, and an
   analysis by SonarQube. There is no SonarQube plugin and no `sonar-project.properties`:
   the README names the JaCoCo XML report a scanner reads
   (`build/reports/jacoco/test/jacocoTestReport.xml`).

3. **Constraints in the data model.** A unique constraint on one column or on several
   together, an exact decimal (`numeric`) where a schema holds money, and a choice of
   referential action on delete (`restrict`, `cascade`, `set null`).

   Built, the first slice: the **unique constraint**, in a schema, in the migrations and in a
   TypeScript API. `"x-formation-unique"` on a field is `true`, or the fields it is unique
   within. PostgreSQL holds it by a named constraint and the in-memory repository beside
   its store, and a value that is taken is a `422` at the field, from a route, a GraphQL
   mutation and a tool. Across records their readers cannot all see it is refused, unless
   the constraint is also on the field the record rule goes by.

   Reviewed on 2027-01-02 before it was pushed. The review asked what a taken value tells, and
   whom; what each write answers first; and what PostgreSQL does that the store in memory does
   not. No answer told a caller of a record that `"records"` keeps from them. It found six
   things, and all six are closed. A caller whom `"access"` lets write a record and read none
   learns which values are taken, which `sync` now warns of and does not refuse, since a form to
   sign up with may want it. Moments stored with microseconds before the constraint was added
   were held apart from the same moment sent again, and the migration now cuts them first. Two
   writes that swapped their values ended in a deadlock and a `500`, and are now tried again.
   Text longer than an index entry holds was a `500` in PostgreSQL and was stored in memory, and
   a constraint on text with no such bound is now refused. Two fields of two resources could
   give their indexes one name, which failed the migration, and are refused too. And the name
   of a broken constraint was read without its table. Two differences between memory and
   PostgreSQL are known and left, and both tell only of records the caller can see. Where a
   write breaks several constraints, PostgreSQL names the first by its indexes and memory the
   first by the schema. Where a value is taken and a reference to records that are everybody's
   names none, in a resource that also points at hidden ones, memory answers the reference and
   PostgreSQL the value.

   Not built of it: the answer in Rust and in Java, which refuse the keyword by name; the
   rows of a CSV file, so the create of such a resource takes none; and text compared without
   its case.

   `formation schemas` carries the unique constraints and unique indexes of a dump, and says
   each one that is another rule (`dump/unique-*`). An exclusion constraint is still passed
   over with nothing said.

   Not built at all: the exact decimal, where a number is still a float, and the choice on
   delete, where `restrict` is still the only rule.

4. **An extension point for a project's own server logic.** A documented place for a
   handler that formation does not write, with a database transaction it can take part
   in. Today the way out is a hand-written route beside the generated ones, and nothing
   says how it shares a transaction with a generated write.
5. **A shared runtime kit in the project.** What every resource's files repeat moves into
   one project-local module, the client first. Two generated `client.ts` files of about
   1,190 lines differ in 42 once the resource's name is set aside. The Java service is
   laid out this way from its first slice.
6. **Form state per mount.** A generated form holds its state in one store created when
   the module loads, so two of the same form on a page share it. The store is to be made
   per mounted form.
7. **The README split.** A short front door, with the reference moved to the docs site
   and written in technical English (`docs/brand.md`).

## 10. Known gaps in the server slice

Stated here so nobody discovers them in production. Each is either a later milestone or a
decision that has not been made.

- **Authorization reaches the record in TypeScript, and stops at the operation in Rust.**
  A project says how its callers are identified (`"auth"`) and, per resource, who may
  list, read, create, update and delete (`"access"`: anyone, whoever is signed in, or a
  list of roles), and the generated handlers enforce it (decision 3). A project with a
  TypeScript API also says _which_ records a caller is given (`"records"`, beside
  `"access"`): the ones they made (`"x-formation-caller": "creator"` on a field the server
  signs), the ones a list of the record's own names them in, or the ones that point at a
  record they are given, one step and no further. It is kept by the repositories, in
  every statement in Postgres and by the same test in memory, and a record that is not a
  caller's to read is answered in every way as one that does not exist (README, "Who may
  call it"). A created project's tests are driven by the rules its app publishes, and
  `scripts/golden-app.mjs` adds a thread, its messages, a note, a draft and a shelf to
  each example that identifies callers (between them every shape of rule a handler is
  written differently for, and in the shelf a key its client chooses, which the tests
  can make one record of), runs those tests, and plants seven faults (the rule left out of a
  count, a delete with no version that asks nobody, a reference to a hidden record let
  through, a body judged before whose the record is was asked, a write asked by the
  other write's rule, a list stored one longer than it may be, a row of a file not made
  for its sender) to see each caught. The messages there are also a list that is
  followed, with eighteen faults of its own and five more in telling what was changed, so that a stream that kept its first caller, or
  forgot the rule, or looked back too little, or sent what a statement found on the word
  of who was calling before it waited, is caught as well.
  `laws/keeping.test.ts` holds every statement of projects made at random to having the
  clause, and the rule inside every question a write asks of what it names. `sync`
  refuses `"access"` that would answer, about a hidden record, a caller its own
  `"access"` turns away (a delete among them, and a resource reached that nobody may
  read at all), and warns where a record shows the key of one its reader is not
  given. In a repository of a project's own the compiler holds one thing of a delete
  under a rule: a remove cannot say `removed` without the leave only `parting` gives.
  Asking first, of the record held, and deleting only that version stay the author's. What is not there: the same in Rust (`"api": "axum"`
  refuses a project that states a rule or marks a field for the caller); a rule that goes
  by anything but the caller's subject (a role, a unit, a group the provider vouches
  for), or by more than one step through another record; two issuers that vouch for one
  subject told apart (to a rule they are one caller); an answer that tells a shared
  cache it is one caller's (no `Cache-Control` is sent); answers held to take the same
  time for a hidden record and a missing one; a delete that does not say what still
  points at a record (`409`, to a caller who may not be given the record that points);
  a test of a signed field that no rule names; any way of
  identifying a caller but a token from an OpenID Connect provider or a client certificate
  checked by a proxy in front; and an identity provider to develop against, which a
  created project does not start for you unless it is an app that signs people in (the
  `fullstack` template with `--auth oidc`, whose `npm run dev` starts one that asks for
  no password and is for development only). The generated client does know the two refusals: a method whose
  route asks who is calling can reply `unauthenticated`, and `forbidden` where the route
  asks for a role, so a caller that switches on `kind` is made to handle exactly the
  refusals that operation can give.
- **No child tables.** A resource is one table, and a field of it can hold the key of
  another's record (§9). A nested object or a list of objects is one `jsonb` column,
  validated by the API, and nothing inside it can point at a record. Splitting it into a
  child table is a decision about keys and lifetimes that the schema has not made. Nor is
  there a list of keys held by a table between two others: a field that holds a list is
  stored as a list.
- **A revise reaches one level down.** `PATCH` replaces the top-level fields its body
  names and keeps the rest; an object named in the body replaces the one held, whole.
  There is no merging inside a nested value and no JSON Patch. What is validated is the
  whole record as it would become, starting from the record as it is stored. Where an
  authored validator turns what it is sent into something it would not accept again
  (text into a number, say), a revise refuses that field although the request never
  named it; such a resource is replaced with `PUT`. In TypeScript a revise that loses
  five races for one record answers 409; in Rust it waits its turn and never does.
- **A list is narrowed by equality, and by a range of a number or a date.**
  `?status=open&gift=true` answers the records that hold exactly those values, by the
  client's own top-level fields that are text, true or false, a whole number, or a uuid
  that is not the record's key. Not by a secret (`format: password`), which a query
  string is no place for. There is no "any of these", no filter on a nested value, and no
  index made for a filtered column. A parameter that is not a filter is answered 422 and
  never passed over.
  On a page (from 0.8.0) a field that points at another record is picked by what that record
  is called, by the combobox the form has. A uuid that points at nothing has no control.
- **A list is narrowed to the text a field contains.** `?name.contains=acme` answers the
  records whose `name` holds `acme` anywhere, by the client's own top-level fields of text
  a person types: not a choice, a date, a uuid or a secret. The letters A to Z match in
  either case and nothing else is folded or normalised, because that is the part of
  lowercasing JavaScript, Rust and Postgres agree on with no setting; Postgres is asked
  with `strpos` over `translate`, never `like` or `lower()`, so `%`, `_` and `\` are
  themselves. A record that holds nothing there is never found, empty text finds every
  record that holds some, and it narrows with the filters and ranges beside it. Text past
  200 characters, one given twice and one of a field that has none are answered 422. The
  list page's box for such a field asks this and not equality. Not built: a search across
  several fields at once, one that folds accents or ranks what it finds, and an index for
  it: on Postgres it reads every row the other filters leave.
- **A range has two ends, and both are in it.** `?total.from=10&total.to=20` answers the
  records that hold at least 10 and at most 20 in `total`, and either end is given without
  the other. A range is of any top-level field that is a whole number, a fraction, a day
  or a point in time, the key and the server's own stamps included, which is how
  everything made since a moment is asked for. Not of text, a choice, a uuid, a list or
  an object. A whole number is read as a filter reads one; a fraction as a decimal number
  (`9.5`, `1e3`), and not as `NaN`, `Infinity` or one past what a number holds; a day as
  `YYYY-MM-DD`; a point in time as ISO text in UTC ending in `Z`, compared to the
  millisecond as a sort compares one. An end is read as what a record holds was when it
  was stored, rounded to the microsecond and then cut to the millisecond, so a record is
  in the range written with the text it was sent as. A record
  that holds nothing in the field is in no range of it. A least above its most is not an
  error: it is the range nothing is in, and the list is empty. An end that cannot be
  read, one given twice, and an end of a field that has no range are answered 422 at the
  parameter as it was sent. Counting and paging are of what the range left. The same
  records are in a range on every repository. Where a filter is already called what an
  end of a range would be (`total.from`, beside `total`), the filter keeps the name and
  that field has no range; no schema makes one today, since a property with a dot in its
  name is kept as a value the generator does not describe and narrows nothing. There is
  no open end (`from` is at least, never more than), no range of text, and no index made
  for a column a range is of. The list page has two controls for each range but the
  key's: a number as typed, a day as picked, and a point in time as a day of the time
  zone of whoever is looking, not to the hour.
- **A list is sorted by one field.** `?sort=name` puts it in order from the smallest and
  `?sort=-name` from the largest, by any top-level field that holds one value: text, a
  uuid, a number, true or false, a day or a point in time, the key and the server's own
  stamps included. Not by a list, an object, a file, a secret (`format: password`), or a
  choice between values of different kinds. There is no second field to sort by: records
  equal in the one named come in the order of their keys, smallest first both ways, which is what keeps a page a
  stable slice. A record that holds nothing in the field comes last both ways. The order
  is the same on every repository, which is why text goes by code point (`collate "C"` in
  Postgres) and not by any language's alphabet: `Z` before `a`, and no accent folded. A
  point in time is compared to the millisecond, which is as fine as a record shows one.
  A `sort` that names anything else, or is given twice, is answered 422. No index is made
  for a sorted column, so a sort over a large table reads all of it. With no `sort` the
  order is the list's own: oldest first where records are stamped, then by key.
- **A list read by cursor is not in the order records arrive.** `?after=<cursor>` answers
  the records that follow a place, and a list read from `next` to `next` shows once every
  record that was there when the reading began and is still there. It promises nothing
  of a record written meanwhile. Under a `sort` by a field a write changes, the record
  moves. The list's own order is oldest first where records are stamped, then by key, and
  where a new record lands in it turns on the stamp. Where records are stamped with the
  moment they were made, a new record is usually after the place reached and not always,
  for two reasons. A stamp is compared to the millisecond, and two records made in one
  come in the order of their keys. And in Postgres `created_at` is `now()`, the start
  of the transaction, so a record whose insert began before another's and was committed
  after it lands behind a reader who has passed: a CSV import is one statement, stamped
  at its start, and every row of it can. So whoever polls such a list for new records
  reads on from a little before the last place and drops what was already seen. Where
  records carry no stamp, the list's own order is the key alone, and a new record lands
  anywhere in it: a key the server mints is a random uuid, and one a client mints is
  whatever it sent. A reader that polls from a place it kept is never shown the records
  that sort before it (about three in four, measured for minted keys and a place kept
  three quarters of the way down), so such a list is watched by reading it again, or
  the schema is given a created stamp. A stamp that is a day and not a moment leaves
  the records of one day in key order, and the same is so among them. The generated
  comments, the client's and the OpenAPI description say which of the three a list is
  (`newRecordPlace`). What would close it is an order
  that is the order of arrival: a number given to a record as its write becomes visible,
  which a sequence alone is not (it is taken when the row is written, not when it is
  committed), or writes made to commit in turn. `clock_timestamp()` narrows the gap and
  does not close it. Neither is built. A list that is followed (below) reads on from a
  little before the last place and drops what was sent, so that no client has to. Nor is a cursor for a list sorted by text with no
  `maxLength`, or one over 256: a cursor holds the sort value and has to fit a request's
  head, so such a list is read on by `offset`, a page of it says no `next`, and `after`
  is a 422. A cursor that held the key alone there, with the repository reading the place
  back from that record, would give those orders one, and has to answer for a record
  deleted between two pages. The key is held to the same rule, since every cursor holds
  it: a resource whose key is text with no `maxLength`, or one over 256, has no cursor in
  any order, its own included, and is read on by `offset` as it was before there were
  cursors. That such a key still has an address says nothing for a cursor. A key is
  percent-encoded in its address at three characters a byte, and written in a cursor at
  up to twelve a character. What would give such a list a cursor is a `maxLength` on its
  key, which is the schema author's to add.
- **A list that is followed sends new records, and what was changed to whoever asks.** `"follow": true` on a resource whose records are stamped with the moment
  they were made offers its list as server-sent events: what it has, then each new record.
  No record is ever handed to a stream. The service asks the repository again every
  two seconds, as the caller, who is identified and asked for `"access"` afresh each time,
  so a stream keeps `"records"` by the clause every list has, and works over any repository
  and any number of processes. They are asked once more when the records have come and
  before any is put on record or sent (from a review of 2026-12-24): the statement waits
  for one of the four places a process has for as long as it is busy, and a token can run
  out in that time. A caller who may no longer by then is closed on with nothing sent, at
  the first statement too, where the answer says the list is open and ends. Where the list keeps no record from anybody, or asks by name
  (`"wake": "shows-writes"`), a create in the same process ends that wait early, at
  most ten times a second for a stream. What it says is that something was written and
  nothing else, and a stream that then finds nothing for its caller sends nothing and
  changes nothing, so the records a caller is sent are the same ones whatever was written
  that is kept from them. When they come can differ, by a tenth of a second and what two
  looks take: finding out who is calling, the wait for a place, the statement, and finding
  out who is calling once more where the statement found something to send. The law
  runs each story twice, with the hidden writes and without, and holds the two to the byte
  and the moment where statements are quick and to that bound where they are not. A list
  that keeps records from some and does not ask has no wake, so none of that is about it:
  the law holds it to the byte and the moment at every speed, for writes that nobody
  following is given and for fewer than 200 records that others are. Past that it is
  load: a file of 1,000 records moves the turns of a follower who is given none of them,
  which the law holds as the limit it is (§9). Between processes nothing is
  told, so there a record waits out the turn, and several processes change nothing about
  what shows. Every pass begins again thirty seconds before what the last
  one had certainly seen, worked out from the stamps it read since the two clocks need not
  agree, and what was sent already is dropped. `laws/following.test.ts` holds that to its
  promise: every record seen within thirty seconds of its stamp is sent, once a connection.
  What is not promised: edits to whoever did not ask for them (below), deletions and lost access; an older record a caller is newly
  given; a write that takes longer than thirty seconds, which would need the number of
  arrival above; and promptness after a burst of more than 10,000 records, when a connection
  rests for about half a minute and does not remember them without end. What all the
  connections of a process remember between them is bounded as well (from a review of
  2026-12-24): 200,000 sent records for all its followed lists, and up to 400 more for each
  connection, since one that finds no room is still given a page before it rests and the
  page that found the room gone is remembered with it. Where there is no room, a connection
  is sent a few hundred closely stamped records and then rests half a minute, again and
  again until it has read what there is. The recheck of that review measured it on the
  TypeScript server, with nobody attacking: 150 signed-in readers who opened a list of 8,000
  notes stamped ten a second together took up to a minute and a half (19 were current after
  about 10 seconds, 77 by 45, 93 by 75 and all by 90), where one alone took 0.63 seconds.
  New records come after those. Followers with no name share at most half of the room, so
  they cannot take what signed-in followers are given. The recheck found that they could:
  35 connections that need no sign-in, each of which read 1.3 MB of an open list and
  stopped, held the room, and a note made five seconds after a burst of 500 then reached a
  caught-up follower of a guarded list after 29.1 seconds in TypeScript and 27.2 in Rust,
  against 1.1 and 1.2 with nobody attacking. With the half kept from them it came after 1.6
  and 1.1 seconds. Signed-in followers can still fill the room between them: a caller may
  have six connections to a list that remember 10,000 each. That was not run. A share for
  each caller would be the next step where a deployment needs one, and is not built. One
  connection may remember 10,000 and 200 may follow a list, so before this 200 followers who
  need no sign-in and one file of 10,000 records made a process remember two million.
  Measured as heap in use after a
  forced collection, on Node 22, with 200 followers of a list and 10,000 records of one
  moment: 241 MiB for one list and 482 MiB for two without the bound, where Node 26 stops
  at a heap of 268 MiB in the 512 MiB a created project's container is given; 45 MiB for
  one list (272,000 remembered) and 70 MiB for two (352,000) with it. Those were taken
  before followers with no name were held to half the room: followers with a name can
  still reach them, and those with none now remember 100,000 between them and up to 400
  more each. Each further list
  with 200 followers adds up to 80,000 records, about 24 MiB, so a service whose every
  one of ten followed lists is full of followers is at that heap again: such a deployment
  gives its container more, or hands `createApp` a `room` that shares out fewer. A
  connection that nobody reads holds none of it past its life: the wait for that is begun
  when the connection is opened and asks nothing of a reader. Limits are per
  process and not per service: 200 streams of a resource, 6 of a caller, four statements in
  flight. `createApp` takes the signal that closes streams in order whether or not a list is
  followed (from 0.8.0), and a new project's `src/server.ts` passes it, so following a list
  takes no line by hand. In a project created earlier `sync` gives the lines to add
  (`project/follow-unclosed`). The client takes 20 seconds without a byte for a cut
  connection, since a proxy may never say that the service is gone. Something is written
  every two seconds while the process keeps up: with many streams and slow statements a turn
  comes round every streams times statement time over four, which has to stay well under
  those 20 seconds.
- **A followed list tells a record that changed.** Built for 0.8.0, from a rehearsal of a
  messaging app in which an edited message did not reach the other window. Where the records
  carry an `updatedAt` the server stamps, `changes=true` asks for it, and an event `changed`
  carries the record as it is by then. **Why it is asked for:** a client of 0.7.0 passes over
  an event it does not know, and still nobody is sent, or costs the database, what they have
  no use for. **How it is found:** by a second statement a turn, in the order the records were
  last changed in, with the caller and the rule in it as in the first. Each is a batch of its
  own, with a question of who is calling before it and one after, and an entry on record. What
  is new is sent before the second statement is asked for. A review found the two sent
  together: that statement waits at the gate while the process is busy, and somebody taken off
  a new record in that time was still sent it. Only where nothing is new are both asked in one
  look. So a change that is kept
  from a caller shows them nothing, in what they are sent or when. **Why two statements and
  not one wider one:** each reads one order from one place, so each has the look back of
  thirty seconds, the page and the memory a new record has, by the same code. A creation is
  not told as a change: its two stamps are the same. What was sent is remembered with the
  stamp it was sent at, for both orders in the one count a process bounds. An update, a
  replace and a move wake whoever asked, where a create wakes the list. `laws/changes.test.ts`
  holds both orders to their promise over histories made at random, and
  `examples/golden-api/src/followed-changes.test.ts` each kind of rule on each framework.
  Rust sends the same bytes, held by the same stories. **Not told:** a delete, and a record
  that stopped being the caller's or stopped answering the filter. A second list of what is
  gone would have to outlive the records it names, and say to somebody that a record they may
  not see exists. A field that marks a record as taken back is a change. **Not built:** an
  index for that order, and a page for one record that says its record was changed.
- **The page of a followed list says what is new, and moves nothing.** Built for 0.8.0. In
  a project with a `web` section a followed list gets `use<Name>Follow`, one hook in a
  module of its own, and the generated list page is its first caller. The hook opens the
  stream through the generated client, goes on from the last place when a connection ends,
  waits as long as a full service says and otherwise 1, 2, 4 and up to 30 seconds with a
  little chance in each, closes while nobody can see the tab (a browser gives a site six
  connections where nothing speaks HTTP/2), and says how it stands as a union. The page
  has a line over its table, a polite live region that is there from the first paint and as high when
  it is empty, with "2 new" and a Refresh button that asks the list as the page is asking
  it. **Why a new record is not put among the rows:** a followed list is in the order its
  records were made, so what is new belongs on the last page and not the one in view, and
  under any other order or filter where it goes is the routes' to say. Put in where it
  belongs, it would move the row somebody is about to press. **How "new" is told apart:** a
  stream with no place begins at the start of the list, which for a long one is a great
  deal to read past. So the hook asks for the newest 20 first and follows from thirty
  seconds before the last of them, by the service's stamps, dropping the 20 by key. **What
  does not hold:** a record is counted from when the page first asked, and where that
  first question fails and is asked again a second later, one stored in between is in
  neither. A record that somebody else changed is counted beside it ("2 new, 1 changed")
  where the records say when they were changed, and one this page changed is not. A record
  that was deleted is not told of, as on any followed list.
  Held by `examples/golden/src/follow.test.tsx` in every kit and both ways of holding data,
  and in a browser by `examples/golden-app-fullstack` and
  `examples/golden-app-axum-fullstack`. **Not built:** the hook named in the
  resource map.
- **A program follows a list with one call.** Built for 0.8.2, after a script written on a
  project from 0.8.1 answered one message twice: it was told it again on its next
  connection. The client's `followOn` is the hook's loop for a program: the same waits, the
  same way of knowing where now is, and each state of a record told once. It differs in
  three things. It goes on at once after a connection closed in order. It lets go of what it
  remembers while a connection is open, so that a long list read from its start is not all
  held. And a place the service refuses ends it, where the hook begins again without one.
  `examples/golden-api/src/followed-on.test.ts` holds it. **Not built:** the hook on top of
  it, since a page also has a tab that is hidden, a state to show and an `again` to press; and
  a word to the program while it waits.
- **A Rust API follows a list by turns, and has no wake yet.** `"follow": true` under
  `"api": "axum"` is the same stream: the bytes, the limits, the thirty seconds, and every
  turn asked as the caller, who is identified and asked for `"access"` afresh. What a
  follower is sent comes from the repository's `follow`, which is the list's own statement
  from a place, asked in one place, and a turn is handed the answer to "may they list" as a
  value that cannot be copied or kept. `examples/golden-rust` tells the Rust handlers the
  stories the law tells the TypeScript ones (`laws/stories.ts`) and holds the two chunk for
  chunk, asks the running service what Hono answers, and plants thirty-seven faults in a copy of
  the generated Rust, each found by the compiler, a named test or a named story. A review
  of 2026-12-24 found four things in the first of it, all closed: who is calling is asked
  once more when a statement's records have come, as in TypeScript; the process has the
  same one number of remembered records (`Following::default().remembering(..)`, 200,000);
  what a connection holds ends with its life whether or not it is read, by a task that
  waits for that, since a body nobody polls ends nothing itself; and the line that says a
  stream was cut names its request, where reads are put on record. Measured in a container
  given 256 MiB and no swap, a release build over Postgres, with 200 followers who need no
  sign-in on each of two lists and 10,000 rows made at once in each: killed for its memory
  after 51 seconds without the bound (after 48 with one list), and a peak of 77 MiB with
  it, read twice a second. Not built:
  the wake (`"wake": "shows-writes"` is refused there, and nothing said or `"never"` is
  the turn); a followed list beside `"records"`, refused as every Rust resource with them
  is; the lines of `main.rs` that close streams in order, so a stop cuts them; and the
  warning for a crate that lacks `http-body` or tokio's `rt`, `sync` and `time`, which then
  does not compile and is told so only by the compiler.
- **Rust takes less than TypeScript does.** `--api axum` takes a schema document and not
  an authored Zod schema, writes a client, a form, a table or a page only where it is told
  to put them (`--web-out`: they are TypeScript, and have no place in a Rust module's
  folder), and refuses a union and a field only the app can fill. Each is refused by name.
  A Rust project's config can ask for a web side (`"web"`, with `"out"` for the folder
  it goes in), and formation then writes each resource's files and the module of pages
  and nothing around them: the web package they belong in is the `rust-fullstack`
  template's, or the `rust-fullstack-single` one's. A client cannot be asked for there without
  something drawn with it.
  Its description of its routes is worked out when it is generated and not when it is
  asked for, so it describes the schema as it was at the last `formation sync`, where a
  TypeScript service describes the validators it is running. A Rust project run with no
  `DATABASE_URL` keeps its records in memory, where a TypeScript one runs an embedded
  Postgres: there is no Postgres to embed in a Rust process. A Rust project that checks
  tokens (`--auth oidc`) believes neither an `ES512` signature nor an ML-DSA one, which
  the TypeScript checker does: the library that checks them in Rust has neither, and such
  a token is answered `401` like any other the service cannot check, with nothing to say
  that is why. Where its answers differ from the TypeScript output's is a
  list pinned in `examples/golden-rust/spec/agreement.test.ts`: a body JavaScript parses
  and Rust does not (half a surrogate pair, a number past a double, nesting past 128
  levels) is not JSON to Rust and invalid to TypeScript, a value of the wrong type is
  told so once and not twice, an instant that rounds up into the year 10000 is left as
  it was sent, and a path with no route is axum's own 404 or 405.
- **Request bodies are limited.** A body over 100 kB is answered 413, and one nested more
  than 64 levels deep 422. Neither is a flag: both are constants in the generated
  `handlers.ts` (`MAX_BODY_BYTES`, `MAX_DEPTH`).
- **The frameworks still differ before a handler is asked.** Express inflates a
  compressed body and decodes by the charset a request declares, refusing one it does not
  know; Hono and Fastify read the bytes as UTF-8 and look at neither header. Express
  answers `OPTIONS` itself (200 with `Allow`); Hono and Fastify answer 404. Fastify routes
  registered by hand answer a path that cannot be decoded with Fastify's own 400, where a
  handler would say 404; a created project does not, because its app module has the
  instance rewrite such a path first. What a handler is asked, all three answer alike.
- **An address is spelled one way.** A created project's app answers `/%6Frders`,
  `/ORDERS` and `/orders/` as a path nothing is at, on Hono, Express and Fastify: each of
  the three took one or two of those for `/orders`, which a rule made in front of the
  service by the path never saw. So is a path with a step that goes nowhere
  (`/a/../orders`), which what serves a Hono app worked out before the app was asked: the
  Hono app now looks for a route by the path Node took in. A key may still be sent encoded.
  Java refuses the same spellings in its valve. Not held to this table yet: Rust, where the
  router matches a path as it was sent.
- **A created service still differs from its twin below the handlers.** Each of these is
  what the HTTP library underneath does by itself, is known, and is not fixed. They are
  as the committed examples answer today.
  - `PUT /tasks`, a route's path with a method it does not have: 404 in TypeScript, with
    the framework's own body, and 405 with no body in Rust.
  - A path with no route is 404 everywhere and the body is the framework's: the text
    `404 Not Found` (Hono), a page of HTML (Express), a line of JSON that repeats the
    method and the path (Fastify), nothing (axum).
  - JSON nested 200 deep: 422 `invalid` in TypeScript, 400 `malformed` in Rust.
  - `Expect: 100-continue` from a caller who is refused: Node says `100 Continue` before
    the refusal, so the body is sent for nothing; Rust refuses without it.
  - `Content-Length` and `Transfer-Encoding` on one request: 400 from Node (Fastify's has
    a body of its own), and Rust reads the body as chunked and carries the request out.
    Something in front that takes the other header's word for where a request ends is
    what makes that a way to smuggle a second request past it.
  - A 408 to a request made in HTTP/1.0 begins `HTTP/1.1` from Node and `HTTP/1.0` from
    Rust.
  - How long a request has to arrive: both bound header lines, a connection nothing has
    been sent on and one kept open after an answer, and not alike. Header lines that do
    not arrive are answered `408` by Node, a tenth of the limit late at the most, and are
    closed on by Rust at the limit with nothing said. A connection kept after an answer
    is closed after 6 seconds by Node (73 under Fastify) and after the limit, or a minute
    if that is less, by Rust. Each template's README has the table, cell by cell as
    measured.
  - A connection after a refusal: alike where the body had not arrived whole. Both
    answer a caller who is refused, a key that names no record or a body nobody reads
    with `Connection: close`, close the connection once that is written, and write
    nothing on it afterwards. Where the body had arrived whole and is not read, the
    TypeScript service closes all the same and Rust drops the body and keeps the
    connection. Under Express a body over the limit is read to its end before it is
    refused, and that connection is kept. A refusal closed on like this can be lost on
    a caller still sending a large body: §9 has the numbers, and what would end it.
  - What stops a server: both go on answering for `DRAIN_SECONDS`, answer what they have
    been asked, close on a client that has not finished asking (Rust a second after the
    last answer, TypeScript with it), and give work nobody is waiting for as long again
    as a request is given. Rust then waits 5 seconds for its pool; in TypeScript the pool
    is that wait. 66 seconds at the outside in Rust and 63 in TypeScript, as the settings
    are left.
  - Which HTTP: both speak HTTP/1 and nothing else. The Rust service is told to
    (`src/listen.rs`), because left to find out for itself its HTTP library waits without
    limit on a connection whose first byte could begin HTTP/2. So neither serves a
    connection that is upgraded (a WebSocket) as it stands.
  - The line a server prints when it starts shows an IPv6 `HOST` as it was written in
    TypeScript and in its canonical form in Rust (`::1` for `0:0:0:0:0:0:0:1`).
- **An authored schema's refinements and transforms are enforced and not described.** JSON
  Schema has no word for either, so the OpenAPI document can allow a body the server
  answers 422.
- **Migrations change tables; they do not move data.** `formation sync` writes the
  difference between two versions of a table as SQL. It does not know that a column was
  renamed: it writes a drop and an add, with the whole rename beside them as commented-out
  SQL, the renames of the column's checks included. It cannot fill a new required column
  for existing rows (it fails on purpose and says what to do). It does not attempt a
  change of key, nor a change of type that would round, re-spell or guess: double
  precision to a whole number, text to a date, a date to an instant or back, one value to
  a list or back, and any pair Postgres has no conversion for. Those are `TODO` blocks
  with their statements commented out, reported as `migration/not-attempted`. A migration
  is written once and is the project's to correct. Migrations exist for a project
  (`formation sync`), not for a single `formation resource` run, which has no snapshot to
  compare with.
- **The snapshot is the only record of what the last migration left behind.** Lost while
  numbered migrations exist, it stops `sync` (`migration/snapshot-invalid`), since a
  planner told there is none would write 0001 again over databases that have it. How to
  recover is in the diagnostic.
- **A change to how tables are derived arrives as a migration.** The planner compares
  tables, not intentions, so a project generated before a rule changed gets the difference
  on its next `sync`. The rules that have changed: column names that fold together are
  each named with a fingerprint (they were numbered, `_2`), a name in another alphabet is
  kept (it was `field`), and a name over 63 bytes is cut and fingerprinted; a `Date` a Zod
  schema holds is stored as `timestamptz` (it was `date`); a field a Zod `.default()`
  fills is `not null`; an integer enum with a value past 32 bits is `bigint`; a default
  that breaks its field's own rules is dropped. A column under a new name is written as a
  drop and an add, so read that migration and write the rename.
- **Storage has one blank.** A field that may be left out or null is stored left out,
  whichever a client sent, because a column has a single NULL. Every repository does the
  same, so the answer does not depend on the database, but the distinction is not kept.
  The same holds for an optional field with no type that is sent as null. Where every
  record has the field, null is a value and is kept: a field an authored validator always
  fills (`.nullable().default(null)`) holds null, and so does a required field with no
  type.
- **A timestamp is read back in one form.** UTC, with milliseconds, whatever precision or
  spelling it arrived in, from either repository.
- **Some rules live in the API only.** A regular expression, a `multipleOf` and a date
  range are checked by the validator and not by the table, and each is named in a comment
  above its column and in a diagnostic on the run. A text format (an email address, a URL)
  is checked by the validator alone as well, and is named in neither.
- **A default that breaks its own rule.** A document's default that its field does not
  allow (it breaks a bound, a length, a pattern or a format, is a URL written with spaces
  the validator would strip, is of another kind or outside the field's options, is a whole
  number past what a double holds exactly, or holds text no column stores) is
  applied by no layer, and the run warns (`resource/default-ignored`). An
  authored Zod `.default()` cannot be taken back: the schema applies it and the table
  refuses it, so there the warning is the whole remedy. A default is not held to
  `multipleOf`: whether a decimal is a multiple of another has a tolerance in its answer
  and no table checks it, so a default off its step is still applied, by every layer alike.
- **A key format the IR has no name for is not seen.** A Zod string format without a name
  in the IR (`z.ulid()`, `z.nanoid()`, `z.uuidv7()`) reaches a resource as plain text. On a
  key the server mints, the key is minted as a uuid all the same, and nothing detects that
  the schema rules it out. The same rule written where it can be seen (a `pattern`, a
  `maxLength`, a format the IR knows) is refused with `resource/key-unusable`.
- **Some resource names are taken.** The record type is exported under the resource's bare
  name, so a name the generated modules already use (`Record`, `Promise`, `Date`, `Row`:
  the list is `RESERVED_NAMES` in `packages/resource/src/reserved.ts`) is refused with
  `resource/name-reserved` instead of aliased.
- **A field only the app can fill changes the app module.** A resource with a required
  read-only field that nothing can fill needs a `managed` function, and adding one to a
  project gives `memoryRepositories` and `postgresRepositories` in `src/app.ts` a `managed`
  parameter. The project's own `src/server.ts` and tests are never regenerated, so they
  stop compiling until they are edited to pass it. The run only warns
  (`resource/managed-unfilled`).
- **An example knows the rules the IR knows, and asks about the rest where it can.** A
  generated example is chosen from a field's kind, lengths, bounds, options and pattern.
  A rule only code states (a refinement) is not in the IR. For an authored Zod schema the
  schema itself is asked about the example before it is written, and one it refuses is not
  generated: the run says what the schema had against it (`resource/example-missing`), and
  the remedy is an example stated in the schema. Two cases are not caught that way, and
  show up as a failing test with the validator's issues in its output. A schema whose
  refinements are asynchronous cannot be asked. And a refinement on the object as a whole
  is only reached when the server owns none of the schema's fields, because the schema
  asked is the whole record's and stops at the first field a body leaves to the server.
  A pattern with a lookahead, a backreference or a Unicode property is not read at all,
  and a required field with one gets no example unless the schema states one.
- **A project needs at least one resource.** With none, `src/app.ts` has no
  `postgresRepositories` and no `SqlClient` to export, and the template's `src/server.ts`
  and `src/database.ts` import both.
- **An authored Zod schema with server-owned fields derives its input with `.omit()`**,
  which Zod refuses on an object that carries refinements. The run warns about it.
- **A plain `z.date()` or a file cannot arrive in a JSON body.** The run warns about each,
  where the resource has a create or an update. A `z.coerce.date()` accepts the ISO text a
  body carries and is not warned about; either kind of `Date` is stored as an instant
  (`timestamptz`).
- **A character nobody can see is refused in a name and escaped in data, and several
  things about that are narrower, or wider, than they sound.** Refused, with nothing written
  (`schema/hidden-character`): any control, format, private-use or surrogate code point,
  any noncharacter, any separator but the plain space, and anything Unicode marks as
  ignorable by default, in a name. A name is a property name at any depth, a
  discriminator's property name, a file type, the schema's name, a plural, a path given to
  `add`, or anything in `formation.config.json` (there as `project/config-invalid`). A key
  of a schema is refused only where it would be a keyword without the character, and an
  entry of `required` only where it names no property for that reason; any other key is
  the document's own, an `x-` extension in any language included. Kept and escaped in
  every generated file, with one warning for each schema (`schema/text-escaped`): the same
  characters in a value (an enum option, a `const`, a discriminator value, a key of a
  discriminator's mapping, a default, an example) and in a description, a label or a
  pattern. Refused side by side (`schema/look-alike`): two names that are equal in NFKC.
  Written, with a warning (`schema/look-alike-values`): two values that are drawn alike,
  where at least one is not plain text (equal in NFC once what cannot be seen is taken
  out, every blank is one space and none is counted at either end; joiners, variation
  selectors and tag characters stay where the value has a letter that is not Latin or a
  pictograph, and a compatibility form is another text). Case is not folded in either. A
  name not in NFC is written, with a warning (`schema/not-normalized`). What is narrower
  or wider:
  - _Honest text is refused in a name._ A property named in Persian or Urdu (a zero-width
    non-joiner inside a word), in Hindi, Bengali or Sinhala (a joiner that chooses a
    conjunct's form), in Mongolian, with an emoji that has a joiner or a variation
    selector, or with a no-break space, an ideographic space or a soft hyphen, is refused.
    The way out is the same for each and is what the refusal says first: a plain name, and
    the text as written in the property's `title`, which is data. Two sibling names that
    differ only as NFC and NFD, or by a compatibility form (full-width and not, `m2` and
    `m²`), are refused together, and the way out is to rename one. And a name with a code
    point the running Node's Unicode has no character for is refused by that Node, in a
    sentence of its own, and written by a Node that knows it.
  - _No value is refused for what it looks like, and plain text is not even compared._
    Three rules refused two values that read as one, by three keys, and each was wrong in
    one direction: the way out of that error is to change a value, and a value is stored.
    So two values that are drawn alike are both written as given, and the run warns, with
    both spelled by code point. Two values of plain text (NFC, and nothing but what is
    drawn, the plain space, a tab and a line break) are never compared: `a b` beside the
    same with two spaces, `admin` beside `admin` and a space, a paragraph beside the same
    words on one line are the schema's business, and a schema whose values are typed text
    (spaces, tabs and line feeds between what is drawn) gets, for them, the files and the
    diagnostics it got before any of this; a tab in an attribute of a component is left as
    itself for that reason. A carriage return in a value is compared with nothing either,
    and is still escaped in SQL and said. What the warning leans towards is
    catching: `admin` followed by a non-joiner, a variation selector or tag letters is
    warned of beside `admin`, since those draw nothing after a Latin word, and so is `K`
    beside the Kelvin sign, a thin space beside a plain one, and a Hebrew word with and
    without a direction mark.
  - _Letters of different scripts that are drawn alike are not judged._ Nor is punctuation
    of different blocks: `admin` with a Cyrillic а beside the Latin word in a list of
    roles, a name wholly in Cyrillic that draws like a Latin word, a hyphen-minus beside a
    hyphen (U+2010), one letter taken for another within an alphabet. One case is warned
    about and no more: a property name with Latin letters and Cyrillic or Greek ones in
    one word (`schema/mixed-script`). The full check needs Unicode's table of confusable
    characters, which JavaScript does not carry, and a dependency was not taken for it.
  - _The classes are the engine's, and what is generated depends on its Unicode in five
    ways._ Which characters are in each class is asked of the Unicode tables of the Node
    that runs the generator (the general categories `Cc`, `Cf`, `Co`, `Cs` and `Z`,
    `Default_Ignorable_Code_Point` and `Noncharacter_Code_Point`), and so is what a letter
    is, where a name is made of a schema's words. Measured between Node 22.14.0 (Unicode
    16.0) and Node 22.23.5 and 26.13.1 (both Unicode 17.0): 4,803 code points assigned,
    4,644 of them letters, 4,647 more that may start a Rust identifier and 4,699 more that
    may continue one; none added to the classes that cannot be seen. A project generated
    again under another Node can differ where (1) a name has a code point the older Node
    does not know, which that Node refuses and the newer writes; (2) a value has one,
    which both write as the same string, and which names a Rust variant only under the
    Node that knows its letters (an enum under one, `String` checked against the list
    under the other, as on every earlier version); (3) a later Unicode makes a code point
    a format character outside the ranges reserved for ignorable ones, or a space, which
    the Node that knows it escapes and the older one writes as itself; (4) a later Unicode
    changes a letter it already had, which between 16 and 17 is three: U+0295 is no longer
    lower-case, and a column's name is split where a lower-case letter meets a capital,
    and U+A7D3 and U+A7D5 were given capitals, which a Rust type's name begins with; (5) a
    symbol with a variation selector after it is one of the 689 that Unicode 17 took out
    of `Extended_Pictographic`, which changes whether a pair is warned of and nothing that
    is written. The one list kept by hand
    is the thirteen marks Arabic, Syriac and Kaithi write before a number
    (`Prepended_Concatenation_Mark`), which are format characters that are drawn and
    which the engine has no name for; a test fails when the engine's tables hold a format
    character that is neither ignorable nor accounted for.
  - _A lone surrogate is refused wherever text is kept._ Half of a surrogate pair is the
    one thing refused in a value and in prose too: no file in UTF-8, no column in Postgres
    and no string in Rust can hold it, and each would write another character in its
    place. Where a schema's text is only quoted back in a reason (a `type` nobody knows,
    a `$ref` that leads nowhere, a `format`), it is shown as `<U+D800>` and not refused.
  - _The count is bounded for these codes, per schema, and for no others._ After twenty
    diagnostics of `schema/hidden-character`, `schema/look-alike`,
    `schema/look-alike-values`, `schema/not-normalized`, `schema/mixed-script` or
    `project/config-invalid` the rest are counted and not listed, for each schema and each
    pass over it, so a project of many schemas says that much for each. Where the rest are
    warnings the line that counts them is a summary: every distinct character outside
    ASCII in what it leaves out, by number and the gravest first, to twenty-four, and then
    what each is about, to a thousand characters. Past the twentieth that summary is all
    there is. Every other code is listed in full, however many a document earns.
  - _Rust is read, and compiled for one schema._ That an escape is the string it stands
    for is held by running it for TypeScript (the engine evaluates every literal) and for
    SQL (a Postgres in process takes every option and default). For Rust the laws read
    each literal by Rust's rules for one; the compiler is run over the golden Rust
    project, one of whose schemas has options spelled with a zero-width non-joiner, a
    joiner, a variation selector, a soft hyphen and a tab.
  - _A long text is not put into a normal form._ Past 1,024 UTF-16 units that costs the
    square of a text's length for a run of combining marks. A name that long is compared
    as written, and Rust makes no name of one. A value is measured after its blanks and
    what cannot be seen are out of it, so one padded with them is still compared; a value
    still longer than that is compared with nothing, and no warning is given for it.
  - _rustc's lints about names that are not ASCII are said, and not allowed for._ A Rust
    variant is named for its option in any alphabet, and rustc lints some alphabets
    (`uncommon_codepoints` for Cherokee, Mongolian, full-width and mathematical letters;
    `mixed_script_confusables` for a Greek word of letters Latin also has;
    `confusable_idents`). It honours an `allow` for those only at the root of the crate,
    which is a file the project owns and formation never rewrites, and for a lone module
    never writes. So no `allow` is generated: the run gives the line in a note
    (`emit/identifier-lints`) wherever a name it wrote is not ASCII, and a project that
    denies warnings and uses such an alphabet has to add it by hand, once.

  And one thing is outside the rule: a project template's own files are text its author
  wrote, and are written into a project as they are. The templates formation ships are
  held to have no such character by a law; a template of anybody else's is not read for
  them.

## 11. Decisions still open

These are product decisions, not engineering ones, and each blocks a milestone above.

1. **The npm scope.** Decided: `@formationjs`, an npm organization the owner holds. Every
   package has been renamed to it, so the one thing that could have forced a rename has
   been settled by making it. Every package is published under it, from 0.1.0
   ([releasing.md](./releasing.md) says how that went), so a created TypeScript project
   installs from the registry. `pnpm local-packages` is for a change that is not released
   yet: it puts the packages of a checkout in the project.
2. **The config file.** Decided for the server half: `formation.config.json`, JSON rather
   than a TypeScript module, so it is read without running code and a tool or an agent can
   rewrite it. Its keys are a closed set, and an unknown one is refused as a likely typo.
   One key means nothing to formation and is kept all the same: `$schema`, where an editor
   finds a JSON Schema for the file. It has to be a non-empty string, `formation add` keeps
   it, and it is written first. What the config names is checked before anything is
   generated, each failure a `project/config-invalid` under problem `usage`. The `openapi`
   path has to be one a router reads as it is written: one or more segments, each a slash
   and then letters, digits, `.`, `-`, `_` or `~`, with no trailing slash and no `.` or
   `..` segment. Where the app is generated it may not be `/health`, which the app answers
   itself, nor at or under a resource's path, and no resource may be served under
   `/health` (it is given another plural). A project that identifies its callers also
   answers `/whoami`, with the caller as the routes will see them, and keeps that path
   clear the same way. Still open: how a project's _forms_ are listed
   in it, which should be settled with the form lane rather than around it.
3. **Where authorization is described.** Decided: in the config file, beside each resource,
   as `"access"`, with how callers are identified beside the rest of the stack, as
   `"auth"`. Not in the schema, which says what a record is and is often somebody else's
   document, and not in code, where a rule could not be read without running it or checked
   before anything is generated. Three things follow from deciding it there. Nothing is
   allowed by omission: with `"auth"` set, a resource with no rules and an operation no
   rule covers are both errors, and rules in a project that identifies nobody are an error
   too, since nothing would enforce them. The rules are enforced in the handlers, which
   decide every other status as well, so they hold under every web framework and cannot be
   left off a route the way middleware can. And the app module publishes them, so a
   created project's own tests hold each operation to its rule without being regenerated.
   Identifying a caller is the project's own file (`src/auth.ts`), written once: the
   generated code asks it for a caller and knows nothing of tokens. Every attempt to
   change a record is put on record, with the caller where one is asked for: around the
   handlers, read off their answer, and printed by a created project unless it is told
   where else. An entry also says which request it was (an id the service makes, which
   the answer carries as `X-Request-Id`) and where it came from: the connection's
   address as the server has it, and, kept apart and named as a claim, what the
   request's headers said, held to a shape first: an `X-Request-Id` whole, of an
   `X-Amzn-Trace-Id` the fields it begins with, as many as fit in 128 characters, read
   from the start because that is where an AWS load balancer writes, and of
   `X-Forwarded-For`, every line of it read as one list, the addresses it ends with, five
   at most, read from the end because that is where a proxy writes, so that nothing a
   caller sends, ahead on the line or on a line of its own, takes them off the record.
   Still open: rules about which
   records in Rust, and by anything but the caller's subject (in TypeScript they are
   built: §10), whether roles are ever more than names (a hierarchy, a scope), an entry
   written in the change's own transaction, and what a proxy said being worth anything:
   nothing is told which proxies stand in front of it, so nothing in `claimed` is ever
   more than a claim. The Rust output keeps the same record, entry for entry (held to
   the TypeScript one's in `examples/golden-rust/spec/recording.test.ts`). A Rust
   project that identifies its callers, by a certificate or a token, names the caller in
   it as a TypeScript one does.
4. **What formstand-cli becomes.** It and `formation generate --state formstand` now
   overlap. It can stay as the deeper, formstand-only tool, or become a thin wrapper.
5. **The first deployment target.** Decided: Kubernetes, and AWS as the first cloud
   (P7). In front of the Service on AWS: a load balancer Terraform makes, which is
   also what checks a caller's certificate. Still open: where Terraform's state lives,
   and the second cloud, which is when
   the two sets of Terraform are compared and what they share is given a name.
6. **How a template reaches a machine.** A template can be a directory outside the CLI
   (`packages/project/TEMPLATES.md`, which ships in the package), read by the code that
   reads the CLI's own and held to never running anything of it. `formation
check-template` holds one to what the generated code needs of it, in every
   combination of its options, so that a template can be written and checked where
   nobody who wrote formation can look. That is what lets a team keep one, and lets one be published
   apart from the CLI, openly or not. Fetching one by a package name or a repository
   address in one step is not built. It is a choice about distribution more than about
   code: a registry's own access control is what would make a template private.
7. **Cryptography.** Decided: whatever a created project encrypts is encrypted with a
   post-quantum algorithm by default, and which one is the project's to change. NIST's
   transition guidance (IR 8547) gives 2030 and 2035 as the dates by which public-key
   algorithms a quantum computer breaks are deprecated and then disallowed, and what is
   sent today can be kept and read later, so key exchange comes before signatures.

   Today a created project encrypts one thing, the connection to its database, and that
   follows the rule. With no `sslmode` in `DATABASE_URL` it is TLS whenever the server
   offers it, in both languages, read as libpq reads it. Both offer X25519MLKEM768 (the
   Rust crate through sqlx's `tls-rustls-aws-lc-rs` feature, since its ring-based one has
   no such exchange; Node from 22.20, the first with OpenSSL 3.5). The server has the last word and
   PostgreSQL's default `ssl_groups` is classical, so the compose file a project is
   created with lists the post-quantum exchange and no other. The clean-room journeys
   check it from the database's side: a classical handshake is turned away, and every
   connection the API holds is reported as TLS.

   Not covered, and said in each project's README: the API answers plain HTTP behind
   whatever terminates TLS, data at rest is the database's to encrypt, and `prefer` and
   `require` do not say whose server answered (`verify-full` does). Nothing here changes
   how a server's certificate is signed, which is its issuer's choice. Nor does a created
   project choose how the tokens it is shown were signed (decision 3): that is the identity
   provider's choice, and a token lives for minutes. The rule holds in the form it can: the
   signatures a project accepts are one list in `src/auth.ts`, ML-DSA is on it beside RSA
   and the elliptic curves, so a provider that moves is believed without a change here,
   and the one family left off is the one signed with a shared secret. Still ahead:
   anything a project itself signs, of which there is nothing yet.
