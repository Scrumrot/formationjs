<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="site/src/assets/mark-dark.svg">
    <img src="site/src/assets/mark.svg" width="72" height="72" alt="">
  </picture>
</p>

# formation

One schema, and every layer laid down from it.

A code generator that starts from a schema. Hand it one and it writes what follows from
it, at whichever size is wanted:

- **a form**: name the state library and the UI library, and get a typed React form
  ([Use it](#use-it));
- **a resource's server side**, in TypeScript or in Rust: validation, routes, repository
  and table, with a typed client ([The server side](#the-server-side));
- **a whole project** around those: an HTTP service or an app with its service, with
  sign-in by token or by certificate, its container, its Kubernetes manifests and its
  Terraform for AWS ([A whole project](#a-whole-project)).

What it writes has no runtime dependency on formation, and it is driven by flags or by a
coding agent alike ([For coding agents](#for-coding-agents)).

**The documentation is at [scrumrot.github.io/formationjs](https://scrumrot.github.io/formationjs/)**:
getting started, a guide to each of the three, the reference, and a form formation
generated, running in the page. This file is the longer account, and says of each thing
how far it has been run.

It began as the first of those. [formstand-cli](https://github.com/Scrumrot/formstand)
generates a form for one form library, and formation is the same idea with the stack as a
parameter: what holds the form's state and what draws it are independent choices, each
served by its own adapter.

> **Status: pre-alpha, on npm as 0.8.2.** Zod, JSON Schema and OpenAPI in. Forms out for
> React + TypeScript: a raw **zustand** store or a **formstand**, **react-hook-form** or
> **TanStack Form** form, with **MUI 7 or 9** or **shadcn/ui** controls. Other stacks are
> listed in the registry as planned and refused by name.
> [`docs/plan.md`](./docs/plan.md) is the architecture of the form compiler,
> [`docs/product.md`](./docs/product.md) is the plan for everything around it, with what
> is built and what is not, and [`docs/deploy-role.md`](./docs/deploy-role.md) is what
> whoever applies a created project to AWS has to be allowed.

## Use it

```bash
formation generate ./schemas/profile.ts --state zustand --ui mui
formation generate ./api/order.json     --state zustand --ui mui@7
formation generate ./api/openapi.yaml   --state zustand --ui mui --select NewPet
formation generate ./schemas/profile.ts --state formstand --ui mui
formation generate ./schemas/profile.ts --state react-hook-form --ui mui
formation generate ./schemas/profile.ts --state tanstack-form --ui mui
formation generate ./schemas/profile.ts --state zustand --ui shadcn
formation wizard
```

The input kind is read from the file: a module (`.ts`, `.js`, and also `.mts`, `.cts`,
`.mjs`, `.cjs`) is a Zod schema, a `.json` or `.yaml` file is a JSON Schema or an OpenAPI
document.

| Flag                         | Meaning                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `--state <id>`               | what holds the values: `zustand`, `formstand`, `react-hook-form`, `tanstack-form`   |
| `--ui <id>`                  | what draws it: `mui` (= `mui@9`), `mui@7`, `mui@9`, or `shadcn`                     |
| `--schema <id>`              | `zod`, `json-schema`, `openapi`; only needed when the extension does not say        |
| `--select <name\|#/pointer>` | documents: which schema, by name or JSON pointer (required when there are several)  |
| `--export <name>`            | Zod modules: which export (default: the default export, else the only schema)       |
| `--name <Name>`              | base name; `Profile` gives `ProfileForm`. Default: derived from the schema          |
| `--out <dir>`                | where the form's folder goes, default `./src/components/forms`                      |
| `--dry-run`                  | run everything, report, write nothing                                               |
| `--verbose`                  | name every file in what is printed, the ones that are as they were too (from 0.8.0) |
| `--diff`                     | a dry run that also shows the lines each file would lose and gain                   |
| `--force`                    | overwrite files edited since formation wrote them                                   |

## What you get

One folder per form, with no runtime dependency on formation:

```
ProfileForm/
  schema.ts        the Zod validator: re-exported for a Zod input, generated for a document
  store.ts         the state: a zustand store (or form.ts: the form library's form)
                   and one hook per kind of control
  controls.tsx     the UI library's controls, bound to those hooks
  ProfileForm.tsx  the form: sections for nested objects, a component per list, submit
  index.ts         the folder's public API
```

```tsx
import { ProfileForm } from "./components/forms/ProfileForm";

<ProfileForm onSubmit={async (data) => api.save(data)} />;
```

Your app supplies `zod` 4, `react`, the UI library (see [Choosing `--ui`](#choosing---ui))
and the state library you chose:

| `--state`         | Your app supplies                                              |
| ----------------- | -------------------------------------------------------------- |
| `zustand`         | `zustand` 5                                                    |
| `formstand`       | `formstand` and `zustand` 5; needs React 19                    |
| `react-hook-form` | `react-hook-form` 7 (tested on 7.92) and `@hookform/resolvers` |
| `tanstack-form`   | `@tanstack/react-form` 1 (tested on 1.33)                      |

- **Per-field subscriptions.** Each control selects its own slice, so a keystroke re-renders
  one field.
- **Typed paths.** `useProfileText("adress.street")` does not compile, and neither does a
  number path handed to a text control. Row paths type their index:
  `` `contacts.${number}.phone` ``.
- **Honest blanks.** A required number starts `undefined`, not `0`; a cleared optional
  field goes back to `undefined`, a cleared nullable one to `null`.
- **Two error channels.** Validation owns one; the other is yours, for what only the
  server knows, and is released when that field is edited. With zustand that is
  `setFieldError("email", "Already registered")` on the store; with formstand it is the
  form's own `setError`; with react-hook-form it is `setError` with `type: "server"`; with
  TanStack Form it is `setErrorMap({ onServer: { fields: { email: "…" } } })`, which TanStack
  Form releases on the next change to any field, not only that one.
- **A server's verdict, beside the field it is about.** `onSubmit` may answer with what the
  server found wrong, as a list of `{ path, message }`, and the form files each one in that
  second channel by itself, under whichever state library holds it. A path is dotted
  (`lines.0.sku`), which is how a generated client's `invalid` reply already spells it, so
  `if (reply.kind === "invalid") return reply.issues;` is the whole of the wiring. An issue
  about something the form draws no control for is shown as the form's own error with its
  path named, never dropped: a form that swallowed it would refuse to save and not say why.
  An answer that arrives after the form was reset is about something it no longer holds,
  and is not shown. `onSubmit` is handed a second argument for the same moment, a function
  that says whether the form still holds what was sent: `if (still()) form.reset()` empties
  it after a save and leaves alone what somebody has typed since, a number they have begun
  and not finished (`3e`, a lone `-`) included.
- **Opened on a record, for editing.** Every form's folder exports `<name>ValuesFrom`, and
  the form hook's `reset` takes what it returns:
  `useOrderForm().reset(orderValuesFrom(record))`. The record may be the schema's own
  output or one fresh off the wire, where JSON has made text of every date; a date the form
  holds as a `Date` is read back from that text. What the record lacks opens blank and never
  at the schema's default, which on a record would be a value the form chose for its owner
  and then saved. What the form has no field for (an id, a timestamp) is left behind.
  `reset()` with nothing is a blank form again, under every state library.
- **A way out, where there is somewhere to go.** Hand a form `onCancel` and it draws a
  Cancel button beside the submit one. For a form in a dialog, where it is what shuts the
  dialog. A form on a page of its own is given none and draws none.
  Each answer takes the place of the one before.
- **Lists** at any depth, with stable row keys.
- **Discriminated unions** (`z.discriminatedUnion`, or `oneOf` with a discriminator) as a
  branch picker plus that branch's fields, including as the rows of a list. Changing branch
  starts the new one blank instead of carrying the old one's fields along.
- **A word or a list** (`anyOf` of some options and one array, or
  `z.union([z.enum([...]), z.array(...)])`) as one picker: an option for each word, and one
  for the list, whose rows then stand under it. What is sent is the word or the list, as the
  schema has it.
- **Nothing silently dropped.** A field with no control (a record, a tuple, a file, an
  external `$ref`) stays in the store and the schema, leaves a `TODO` in the component, and
  is reported on stderr.

A Zod input is validated by **your** schema, imported as-is, so refinements, transforms and
custom messages keep working. `schema.ts` re-exports it from the module you wrote it in; a
schema kept in a `.mts`, `.cts`, `.mjs` or `.cjs` module is re-exported by the `.mjs` or
`.cjs` extension such a module has to be imported by. A JSON Schema or OpenAPI input gets a
generated Zod schema with messages written for the person filling in the form.

### Choosing `--state`

Every state library produces the same hooks, over the same typed paths, returning the same
handles. So `controls.tsx` and the form component are identical whichever you pick.

- **`zustand`** writes the whole store into `store.ts`. No form library to install: the
  plumbing is a few hundred lines per form, written out where you can read it. It validates
  the whole schema on every change.
- **`formstand`** creates a formstand form in `form.ts` and wraps its hooks. Less generated
  code, and the exported form is a real formstand `Form`: dirty tracking, `diff()`, async
  validation, persistence and the devtools all work on it. Validation timing is
  formstand's (`mode: "onTouched"`), and so is what a cleared field holds.
- **`react-hook-form`** creates the form in `form.ts` with `createFormControl`, validated
  through the zod resolver, and binds each control with `useController`. The exported form
  is what `useForm()` returns (minus `formState`), and no `FormProvider` is needed. Lists
  do not use `useFieldArray`: it drops blank rows, so the generated list hook writes rows
  with `setValue` instead.

- **`tanstack-form`** creates a `FormApi` in `form.ts` (the object `useForm()` wraps),
  validated by your schema as a Standard Schema, and binds each control with `useField`.
  Lists use the form's own `pushFieldValue` and `removeFieldValue`. It validates the whole
  schema on every change, and the hooks hold a field's error back until the field is left.
  The hooks take the same dotted paths as every other state library (`lines.0.sku`) and
  translate to TanStack Form's own spelling (`lines[0].sku`) when they address the form.

They differ in what they store in one case: a field that is both optional and nullable,
left blank. The schema accepts either blank. formstand holds `undefined`, as its own
`useField` does; the others hold `null`. Everywhere else a blank is the same value.

### Choosing `--ui`

Every UI library produces controls with the same names and props, so the form component
uses them the same way whichever you pick: `<TextControl path="email" label="Email" required
type="email" />` is that line under MUI and under shadcn/ui. What differs is
`controls.tsx` and the layout around the fields.

- **`mui`** uses `@mui/material` 7 or 9, which your app installs and themes. A `TextField`
  draws the label, the helper text and the error itself.
- **`shadcn`** uses the shadcn/ui components already copied into your app, built on its
  `Field` family. They are imported from the alias in your `components.json`
  (`@/components/ui` unless it says otherwise), each from its own file. formation does not
  copy components in: after generating it lists the ones the form uses and the
  `npx shadcn@latest add …` command for any you lack. Verified against the Radix-based
  components.

Under both, an error replaces the description under a control while it is showing.

### Regenerating

formation records a hash of what it wrote in `.formation/manifest.json`; re-running
regenerates files you have not touched and refuses (writing nothing) if a file it would
change was edited, unless you pass `--force`. So code of your own goes in a file beside a generated
one, and each says so at its top. A migration is the one file written once: it is yours to
edit, and no run writes it again. Commit the manifest so the rule holds for your teammates
too.

A refused run shows what stands in the way (from 0.7.0). Under each file are the lines
that differ: a line that begins `-` is formation's, one that begins `+` is yours, and
`--force` discards yours. Then it says where a change like that belongs. A file that only
draws a screen (a form and its controls, a table, a record, a page) is changed by `layout`
in a project's config, by `theme` there for a colour, or by a component of your own beside
it. Every other file follows from the schema and the config, and is changed there. Which
of the two a file is comes from the generator, and nothing in a project can call a handler
a drawing. A terminal shows the first forty lines of each file. `--json` has all of them,
as `standing`. `formation generate` on a terminal still names the files and no more.

On a terminal a run names the files it wrote and counts the ones that are as they were
(from 0.8.0), and what it warns of or refuses comes last. `--verbose` lists every file, and
every note a `sync` that changed nothing only counts. `--json` always has all of it.
`create` counts the files it wrote as well (from 0.8.2): a new project is about a hundred,
and the lines to type next are what should be left on the screen. `--verbose` lists them.

Three details keep that rule from misfiring. Generated files are formatted with your
project's own Prettier configuration, `.editorconfig` included, so your formatter leaves
them as they were written. It is found as Prettier finds it, beside the file or in a folder
above, and one that is a module (`prettier.config.mjs`) is run. A JSON file counts as edited
only when the value it holds has changed, not when something re-flowed it. And runs in one
directory take turns: a run holds `.formation/lock` while it works, and a second one waits
up to ten seconds for it before it fails and says which run is in the way.

## A whole project

```bash
formation create my-api                    # on Hono
formation create my-api --api express      # or on Express
formation create my-api --api fastify      # or on Fastify
formation create my-api --auth oidc        # with its routes closed to callers it cannot identify
formation create my-api --graphql graph    # answering GraphQL at POST /graphql as well
formation create my-api --mcp tools        # with tools for an agent at POST /mcp
formation create my-api --template rust-service   # or in Rust, on axum
formation create my-api --template spring-service # or in Java, on Spring Boot (from 0.9.0)
formation create my-app --template fullstack --ui shadcn          # its app drawn with shadcn/ui
formation create my-app --template fullstack --tests playwright   # with a browser's own run of its app
formation create my-chat --template fullstack --resources thread.json,message.json   # about what you have
cd my-api && npm install && npm run dev
```

That is a running HTTP API: a `tasks` resource on Hono, Express or Fastify and Postgres, with its
validator, routes, table, repository and typed client generated from `schemas/task.json`.
It needs no database installed (without `DATABASE_URL` it runs Postgres embedded in the
process and keeps its data in `.data/`), it describes itself at `/openapi.json`, and it
passes its own tests as created. Its `.gitattributes` keeps its text files with a line feed
on every machine (from 0.8.2), so a first commit on Windows warns of nothing and a clone
there is not taken for changed by the next `sync`.

The project's package name is the directory's name, or `--name`. A `--name` has to be one
npm would give a new package: lower case, URL-safe characters, an optional `@scope/`, at
most 214 characters, not the name of a Node core module, not `node_modules` or
`favicon.ico`, and no leading period or underscore. Any other fails the run before
anything is written (problem `usage`, code `project/name-invalid`). A directory whose own
name cannot be made into such a name gives a project called `app`. `--force` writes into a
directory that already has files, replacing files of the same name, and the run lists the
ones it replaced that formation had not written.

`--resources` begins the project with schemas you have, in place of `task` (from 0.8.0).
It takes JSON Schema or OpenAPI documents (`.json`, `.yaml`, `.yml`) with commas between
them, one resource in each. Each is copied into the project's `schemas/` and listed in
`formation.config.json` in the order you gave, and the first migration makes their tables.
The project has no task then, and its README's examples speak of the first of your
resources that points at no other. The word is left in a few of the template's own tests,
which ask a stand-in at `/tasks` and no resource. A resource is named by its schema's
`title`, or by its file where the schema has none (from 0.8.1): `purchase-order.json`
gives a `PurchaseOrder`, the run says so, and the name is written into the config. A file
called by all it holds is read as one of them (from 0.8.2): `users.json` gives a `User`,
at `/users`, where 0.8.1 called it `Users` and answered at `/userses`. Where
neither gives a name the run is refused. `create` has no flag for one resource's name,
plural or key (its `--name` is the package's), so change the schema, or `add` it
afterwards. A schema that points at another (`x-formation-references`) may come before or
after it, and both have to be given. Every template formation ships takes it, the Rust
ones included. A template of your own is refused: its files may be written for the
resources it begins with. So is a Zod module, which may import files that would not be
copied with it: create the project with a document, put the module in it, and run
`formation add`. A document that holds several schemas is refused too, since `create` has
no `--select`. `formation upgrade` knows such a project and brings no task into it.

Three things a project can have from its first run are asked for by name (from 0.8.0):

- `--data tanstack-query` gives the pages of a web app one cache to read and write
  through ([One cache for the pages](#one-cache-for-the-pages)). It goes with every
  template that has a web app (`fullstack`, `rust-fullstack`, `rust-fullstack-single`,
  or one of your own whose config has `web`).
- `--graphql graph` has the service answer GraphQL at `POST /graphql` as well
  ([GraphQL beside the routes](#graphql-beside-the-routes)). `--graphql subgraph` has it
  answer as a [federated subgraph](#a-federated-subgraph).
- `--mcp tools` gives the service its own MCP endpoint at `POST /mcp`, with a tool to
  list, read and create for each resource
  ([Tools for an agent beside the routes](#tools-for-an-agent-beside-the-routes)).

Each writes its key into `formation.config.json` (`"data"` under `"web"`, `"graphql"`
and `"mcp"` under `"server"`), lists the package the generated files import in the
project's `package.json` (for `--graphql` on a service in Rust, two crates in its
`Cargo.toml`, and on one in Java a library in its `build.gradle` and its lock file), at
the range `formation sync` names to a project that set the
key by hand, and writes those files in the same run. `--mcp` has no package to list. So
nothing is left to add by hand: the
project's next `formation sync` writes nothing and asks for no package. Nine projects
made this way are kept in this repository, and formation's own checks compile each and
run its tests. Three of them answer GraphQL from Rust: `examples/golden-app-axum-oidc` (as a
subgraph), `examples/golden-app-axum-fullstack` and `examples/golden-app-axum-single`. Three are
`service` with `--graphql graph`, one to a framework:
`examples/golden-app-oidc` on Hono with `--auth oidc`, `examples/golden-app-express`
and `examples/golden-app-fastify`. The one on Hono has `--mcp tools` as well.
Two answer GraphQL from Java: `examples/golden-app-spring-oidc`, and as a subgraph
`examples/golden-app-spring-client-certificate`.
`examples/golden-app-fullstack-oidc` is `fullstack`
on Hono with `--auth oidc` and `--data tanstack-query`. `none` is taken for each and is
what leaving the option out means.
What cannot be made is refused before anything is written (problem `usage`), and the
message says what to give instead: `--data` with a template that has no web app,
`--graphql` or `--mcp` beside an API it is not built for, and an id that is not one of
the ones listed. `--dry-run` reports the same refusal, or the same files.

`--ui shadcn` gives a project with a web app one drawn with shadcn/ui and Tailwind 4, in
place of MUI (from 0.8.0). It goes with `fullstack`, `rust-fullstack` and
`rust-fullstack-single`, beside every `--api`, `--auth` and `--data` they take. `mui` is what
leaving it out means. The pages, the forms and their behaviour are the same, and what they
are made of is the kit's: its components are in `src/components/ui`, as its own tool would
have copied them, and its colours are the variables of `src/web/styles.css`, light and
dark. Both are the project's to change, and neither is written again by a run. No package
of MUI's or Emotion's is in such a project. The option writes `"ui": "shadcn"` under
`"web"`. It chooses at create, and the key is no switch afterwards: change it, and `sync`
writes the resources' components and the app's theme for the kit it names, while the frame,
the stylesheet and the packages around them stay the kit's the project was created with.
That kit is kept in `.formation/manifest.json`, and `formation upgrade` goes by it and not by the
key: it carries in the same kit's files, and says so in a line where the key names another.
`examples/golden-app-fullstack-shadcn` and `examples/golden-app-fullstack-shadcn-oidc` are
made with it, the second with `--auth oidc`.

`--tests playwright` gives a project with an app a browser's own run of it (from
0.8.0): `fullstack`, `rust-fullstack` and `rust-fullstack-single` take it. `npm run test:e2e` then starts the service and the built app, on ports of their
own and with records kept in memory, and goes through the app in Chromium. For every
resource with a page it opens the list, makes a record through the form with the
resource's own example, reads it, changes it and removes it, moves it along where its
state has moves, and types one value the schema refuses. The buttons of a record's row have
to be in sight without scrolling sideways. It does so in light, in dark and
at a phone's width. On each page it stops at, nothing may run off the screen sideways,
text has to stand out from what it is on by at least 4.5 to 1, and every control has to
have a name. Text over a picture is one thing it cannot measure, and
`test/browser/look.ts` in the project lists the rest. The tests name no resource, so one
you add is gone through too, where it has an example to make a record from, and has its
list opened where it has none. One whose form is given a field (`layout.given`) has no New
button: its record is made at the service, and is read, changed and removed on the page.
Where a record's page lists what points at it (`layout.under`, from 0.8.2), the run makes
one there with New, and looks for it on that page and on no other's. Where it draws them as a
stream (`"as": "stream"`), the run sends one from the form under it, and waits for one that
is stored elsewhere to come by itself.
From 0.8.1 the run looks on a record's page for what that page shows: where
`layout.details` names the fields, the text of those and of no other, and the word of the
state only where it is one of them. It moves a record only where the resource has
`update`, which is where the page has the buttons. And it fills in a field that may have
one of several shapes (`oneOf`), where the run of 0.8.0 stopped. From 0.8.2 a record's page
shows one, and the run looks there for what it typed in it. The run needs
`@playwright/test` and a browser, which is a download made once
(`npx playwright install chromium`). That is why a project that does not ask has none of
this. `service` and `rust-service` have no app, and refuse it.

In a Rust project the run is in `web/`, and the service it starts is the program
`cargo build` left, so build that first: the run compiles nothing, and one that finds no
program says so and fails. In a `rust-fullstack-single` project that one program serves the
app as well, as it does deployed. The run finds out which resources there are, and what
makes a record of each, by asking formation, since a Rust service publishes that in Rust. So
the app's package lists `@formationjs/cli` and `tsx` too.

A project that asks who is calling has a run that can answer. With `--auth oidc` it starts
the development provider as well, and every test signs in at the app's own button and the
provider's own page. It also holds what signing in is for. Before it, nothing is shown and
the service refuses. After a sign-out the app shows nothing and asks for nothing, in every
tab. Somebody without the role for a move has no button for it and is refused it. With
`--auth client-certificate` it stands in for the proxy and writes the headers one writes.
No certificate is shown or checked in that run. Every `examples/golden-app-fullstack*` is
made with it, and so are three of the Rust ones: `examples/golden-app-axum-fullstack`,
`examples/golden-app-axum-single-oidc` and
`examples/golden-app-axum-single-client-certificate`. Two of the TypeScript ones are not on Hono: `examples/golden-app-fullstack-express` has
Express behind the app and signs somebody in, and `examples/golden-app-fullstack-fastify`
has Fastify and goes by a certificate.

```bash
formation add schemas/customer.json     # a new resource: generated, saved, mounted
formation add api/openapi.yaml --all    # one for every schema in a document that can be one
formation sync                          # after changing a schema or the config
```

With `--all` (from 0.4.0), every object the document names becomes a resource, and the run says what it
passed over and why: the words of an enum, a list, a name already taken. It cannot tell a
record from a request body (`NewPet` beside `Pet`), so look with `--dry-run` first and leave
those out with `--except NewPet,PetUpdate`. Entries that are in the config already are left
as they are, so the same command run again adds what the document has gained since.

Adding one schema that is in the config already changes the options its flags name. The
rest of the entry stays as it was, and the run says what it kept (from 0.8.1; before, a
`plural`, `name`, `key`, `label` or `operations` that was not given again was dropped, and
a dropped `plural` moved the resource to another table). To take one out, edit the config
and run `formation sync`.

A new kind of record is often one the project has settled already: the same people may do
the same things with it, and it is laid out the same way. `--like` copies that from a
resource the config has:

```bash
formation add schemas/late-choice.json --like spend-decision
formation add schemas/window.json --like spend-decision --without layout.form,layout.list
```

It copies `label`, `operations`, `access`, `records`, `moves`, `follow` and `layout`, and the run writes
out the rules it copied. It never copies which schema an entry is or what it is called or
known by (`name`, `key`, `plural`), and never a `wake`: that a list's writes may show is
chosen for one list. A flag you give wins over what would be copied. A part
that names a field the new schema does not have stops the run with nothing written, and
the message says which to leave out with `--without`: a rule is never dropped unsaid. What
is copied is held to the new schema as a line written by hand is.

#### An app that is already there

From 0.4.0, `adopt` brings formation into an app it did not create:

```bash
npx @formationjs/cli adopt --dry-run --auth none    # what it found, and what it would write
npx @formationjs/cli adopt --auth oidc
```

It reads what the app says of itself (`package.json` or `Cargo.toml`, the tsconfig, the
versions installed), writes `formation.config.json` to match, and generates into one folder
of its own, `src/formation`. **It changes no file that was there.** It prints what is left to
you: the packages to install, and the one line that mounts every generated route in your app,
which stays the same line as resources are added. After that it is a project like any other:
`add`, `sync`.

- **Who may call the routes is always asked** (`--auth`) and never assumed: your app may be
  running already, with records behind it. `none` is for routes that middleware of your own
  stands in front of. With `oidc` or `client-certificate` each operation states who it is
  open to, and you hand in the function that finds out who is calling, whatever your app's
  own way of signing in is.
- **What it looks for:** Hono 4, Express 5, Fastify 5 or axum 0.8; a Postgres client; and React
  with MUI 7 or 9, or shadcn/ui, with a form library. `--api`, `--db`, `--ui` and `--state`
  name one that is not there yet, or turn one down (`none`). Where two would do, it asks.
  Where a version is not one its output is tested against, it says so and writes nothing.
- **A front end with no API of its own** gets pages for somebody else's, as below.
- **Imports end as your project's do.** Under `"module": "NodeNext"` an import has to say
  `./tasks/index.js`, so the config gets `"imports": "js"` under `server` (or `"ts"`, for a
  program Node runs unbuilt). Any project can set it.
- **Migrations are written and not run:** SQL files, in `src/formation/migrations`, for whatever
  runs yours.

A Rust crate needs the 2021 edition or later, and gets its routes; its front end is adopted in
its own package. A project that is JavaScript is told that what is written is TypeScript.

#### Schemas from a database that is already there

From 0.5.0, `schemas` reads a dump of a Postgres database's schema and writes a JSON Schema
for each table, ready for `add`:

```bash
pg_dump --schema-only mydb > schema.sql
npx @formationjs/cli schemas schema.sql --dry-run     # what it would write, and what it could not carry
npx @formationjs/cli schemas schema.sql --out schemas --table customers,orders
```

It reads the file and nothing else: formation is never given a way into the database, and the
dump holds no rows. Under the files it prints the `formation add` line for each schema, with
the `--key`, the `--plural` and (from 0.8.1) the `--name` it needs, a table that points at
others after them.

- **What a schema holds is what the dump states:** each column's type, NOT NULL (a nullable
  column is `["string", "null"]`), a default that is a value, the checks a schema can say
  (a length, a bound, an `IN` list, a pattern), enum types, the primary key, `COMMENT ON` as a
  description, and a foreign key to another table of the same run as
  `x-formation-references`. A key or a stamp the database fills is `readOnly`.
- **A unique constraint is carried** (from 0.9.0), and so is a unique index that holds the same
  rule: `"x-formation-unique": true` for one column, and for several the keyword on the last
  of them that has none yet, naming the others. One that is another rule is not carried, and
  a warning names it: `NULLS NOT DISTINCT` on a column that may be null, an index with a
  `WHERE` or on an expression, a comparison that calls different values equal (`citext`, a
  collation that is not deterministic), a column that is no field of the schema or that the
  server stamps, and one whose columns each carry another already. `sync` asks for a
  `maxLength` where the constraint is on a `text` column, and the run names the number first
  (`dump/unique-unbounded`).
- **Everything else is said, and not guessed:** a check, a default or a type that cannot be
  carried over, an `ON DELETE` other than formation's `restrict`, a name formation would
  store under another name. A column called `email`, `website`, `phone`, `password_hash` or
  `notes` is asked about (`dump/question-email` and the rest) with the line to write if the
  answer is yes; the type alone does not say it.
- **Left out, with the reason:** a table with no primary key or a composite one, a
  partition, an inherited table, and a column of a type JSON Schema has no word for here
  (`jsonb`, an array, `bytea`, `inet`). Write those fields by hand if they are wanted.
- **Written once.** A schema is yours from then on, and a file that is there already is
  never replaced without `--force` (with `--diff`, what it would lose is shown first).
- **The migrations formation then writes create the tables**, for a new database. They do not
  reconcile with the one the dump came from: point the project at a fresh database, or
  move the data across yourself.

Plain SQL only (pg_dump's default format, not `-Fc`), up to 32 MiB and 1,000 tables. Views,
functions, triggers, exclusion constraints and the indexes that are not unique are passed over.

#### A web side for an API that is somebody else's

From 0.4.0. Leave `api` out of the config and keep `client`, and the client calls the routes
the schema's own OpenAPI document describes. What is written is the client, the forms and the
pages, and no server:

```json
{
  "server": { "client": "fetch", "out": "src/resources" },
  "web": { "state": "zustand", "ui": "mui", "list": "page", "app": "src/web/pages.tsx" },
  "resources": []
}
```

```bash
formation add api/crm.yaml --all
```

- **Which routes are a record's** is read off what each answers with, and not off its path.
  Contacts served at `/people` are found there. Here `--all` passes over a request body by
  itself, since no route answers with one.
- **Paging** is by the API's own parameters (a limit and an offset, or a page's number and
  size), or done in the browser where the API only answers with everything. Where it does not
  say how many records there are, the page says "1 to 20" and no total until the end is in view.
- **A form** asks for what the API's bodies take. A field none of them does is shown and not
  asked for.
- **What cannot be called** is left out and the run says why: a route that needs a parameter
  nobody on a page could give, a body with a required field the record does not have, an answer
  that is not the record, a collection under another record (`/teams/{team}/contacts`).
- There is no filter and no sorting: a document does not say which parameter compares what.

The client has the API's address from you (`url`, or `api.url` for the pages), and whatever
signs a request in goes in its `headers` or its `fetch`. The document's `servers` and
`security` are not read. A browser calls the API directly, so the API has to allow the page's
origin, and a secret the API asks for has no place in a page: put a service of yours between.

A project is described by `formation.config.json`: which schemas are resources and what
each is generated for. `sync` regenerates every resource and `src/app.ts`, the one file
that is about all of them, in a single delivery under the usual rule: untouched files are
regenerated, and one edited file that would change stops the whole run with nothing
written. The files are staged beside their destinations and renamed into place only once
every one of them has been written, so a full disk or an unwritable path stops a run
before the project is touched. A generated file the config no longer produces (a resource
taken out or renamed, an option dropped) is deleted and reported as `removed` when nobody
edited it, and left in place with a warning when somebody did. That holds wherever in the
project the last run wrote the file, and not only where the config points now: move `out`
and the resources are written at the new place and removed from the old one, with the old
directory once it is empty; move `app` and the old module goes. Take `app` out of
`server` and the module stays: it is handed to the project, which mounts its resources
itself from then on, and the run says so. (Under `web` the module of pages is removed
with its key, because the pages it imports go the same way.) A migration is never removed,
and neither is anything a run did not generate or anything behind a symbolic link or a
junction beneath a directory the config names. An `out` that is itself a link is taken as
the config gave it: a run removes through it as it writes through it. Outside the project
a file is removed only under an `out` the config still names: a resource taken out of the config loses its files there too, and what an
`out` outside the project left behind when it moved stays, with a warning that says
where and how many files.

A `web` section in the config has `sync` and `add` write what a browser needs as well,
for every resource, into the resource's own folder:

```json
{
  "server": { "api": "hono", "db": "postgres", "client": "fetch", "app": "src/app.ts" },
  "web": { "state": "zustand", "ui": "mui", "list": "page" },
  "resources": [{ "schema": "schemas/task.json" }]
}
```

- `ui` is what draws: `mui`, `mui@7`, `mui@9` or `shadcn`. It is the one key the section
  has to have.
- `state` is what holds a form's values (`zustand`, `formstand`, `react-hook-form`,
  `tanstack-form`). Given, each resource gets its form.
- `list` is `table`, or `page` for the table and the page the records are managed on.
- `app` is the path of a module that lists every resource's page, for an app to mount:
  `src/web/pages.tsx`. It needs `list` to be `page`, and is regenerated on every run like
  the module that mounts the routes. It exports `pages` (a path, a title and a component
  each, in the config's order) and, in a project that identifies its callers, holds each
  resource's rules: `shownTo(viewer)` says whether a page is in the navigation, and the
  page is handed which of its buttons that viewer may be offered, on every record or, by
  the resource's `"records"`, on each. The `fullstack` template is an app written against
  it. Beside it is written `resource-map.tsx` (from 0.7.0), for
  [a screen that is not one resource's page](#what-the-app-is-made-of).
- `theme` is what the app looks like, as a few tokens (from 0.7.0). It is described
  under [What it looks like](#what-it-looks-like), with `layout`, which says where a
  resource's fields go.
- `data` is what the pages keep answers in (from 0.8.0): `tanstack-query`, for one cache
  that every page of a caller reads through. Left out, each page keeps what it was
  answered for itself, and every file is written as it was. It is described under
  [One cache for the pages](#one-cache-for-the-pages).

These are the files `formation resource` writes for `--state`, `--ui` and `--list`,
described under [The server side](#the-server-side), with one thing a project knows that a single run does not:
who may call each route. In a project that identifies its callers, a resource's page is
written with something to say to a caller who is not signed in, and, where a rule names
roles, to one who is signed in and not permitted. A project whose routes are open gets a
page with neither.

A resource gets what it can use. One with no `list` operation gets no table and no page,
one that takes no writes gets no form, and neither is reported: the section says what the
project wants, and each resource's operations say what there is to draw. For shadcn/ui the
run ends with the one `npx shadcn@latest add …` line for the components the project's
files import and its folder of them does not have (from 0.8.0; before, for every one they
import). Take the section out and the next `sync` removes what it wrote, the
module of pages included.

Two limits. The section needs routes (`api`, or a `client` for
somebody else's) and, for `list`, a `client`. And the project
has to be able to compile what is written: React and the UI library installed, and JSX
turned on. The `service` template is a server and has neither, so adding `web` to a
project made from it means adding those by hand.

#### What it looks like

Two keys say what the app looks like, as data in the config (from 0.7.0). Change either
and run `formation sync`: no generated file is edited by hand for it, so nothing is in
the way of the next run.

```json
{
  "server": { "api": "hono", "db": "postgres", "client": "fetch", "app": "src/app.ts" },
  "web": {
    "state": "zustand",
    "ui": "mui",
    "list": "page",
    "app": "src/web/pages.tsx",
    "theme": {
      "mode": "system",
      "primary": "#0b6e4f",
      "secondary": "#c2410c",
      "radius": 10,
      "density": "compact",
      "font": "Inter, system-ui, sans-serif"
    }
  },
  "resources": [
    {
      "schema": "schemas/supplier.json",
      "layout": {
        "form": [
          {
            "title": "Company",
            "columns": 2,
            "fields": ["name", "taxId", "status", "notes"],
            "wide": ["notes"]
          },
          { "title": "Contact", "columns": 2, "fields": ["email", "phone"] }
        ],
        "list": ["name", "status", "email"]
      }
    }
  ]
}
```

**`theme`**, under `web`, is a closed set of tokens. Each may be left out, and one left
out is the UI library's own.

- `mode` is `light`, `dark`, or `system` for whichever the reader's system asks for.
- `primary` and `secondary` are colours, as `#rgb` or `#rrggbb`. With MUI, on a dark page a
  colour too dark for text to be read in is written as the nearest lighter one that can be
  (4.5 to 1), and on a light page it is the colour you gave. shadcn is told below. A dark page's red for an error is no
  token: it is MUI's own, written lighter by the same rule, since as MUI has it the line
  under a field that says what is wrong with it is 3.13 to 1 in a dialog.
- `radius` is how round a corner is, in pixels: a whole number from 0 to 32.
- `density` is `comfortable` or `compact`. Compact is smaller controls and less room
  between them.
- `font` is a font family as CSS writes one. No font is fetched or bundled for it, so
  name one the reader's machine has and end with a generic family.

It needs `app`. A module that puts the tokens to use is written beside the module of
pages, as `theme.ts`, and written again on every run.

With MUI that module exports MUI's theme (`theme`), and the app's entry hands it to
`ThemeProvider`. For what the tokens do not reach, make a theme of your own over that one
(`createTheme(theme, { ... })`) in a file of yours.

With `shadcn` (from 0.8.0) it exports `applyTheme`, which the app's entry calls with the
page's root element. It puts the kit's `dark` class on it or takes it off, by `mode`, and
sets the CSS variables the tokens stand for: `primary` with what is written on it and what it turns to under a pointer, `radius`,
the unit every space is counted in for `density`, and the `font`. A button is filled with
`primary` itself where that stands out from the page by 3 to 1, and otherwise with the nearest
colour that does: a darker one on a light page and a lighter one on a dark page. A link is
written in the nearest one that can be read there (4.5 to 1). Every other colour is
the app's own stylesheet's, and is changed there. The kit has no second brand colour, so
`secondary` changes nothing and the run says so (`project/theme-unused`).

A project created from `fullstack`, `rust-fullstack` or `rust-fullstack-single` has
`"theme": { "mode": "light" }` and an entry that uses it. A project created before 0.7.0
takes it up in two steps, because the entry (`src/web/main.tsx`) is written once, at
create, and is the project's from then on. Add `theme` under `web` and run
`formation sync`. Then in `main.tsx` import `ThemeProvider` from `@mui/material` and
`theme` from `./theme`, and put `<ThemeProvider theme={theme}>` round `<CssBaseline />`
and `<App />`. Take the key out again and the module is removed with it, so take the
import out as well. `formation upgrade` carries the template's new entry into such a
project and does not change its config: where the entry it wrote imports `./theme` and the
key is not there, the run says so (`project/upgrade-left`), with the line to add.

**`layout`**, on a resource, says where its fields go. It is structure and never
position: sections, columns and order, and no coordinates.

- `form` is the sections of the form, in order. A section has `fields` (the names of
  top-level fields, in the order they are drawn) and may have a `title`, `columns` (1, 2
  or 3; left out, 1) and `wide` (those of its fields that take a whole row). Columns
  become one on a narrow screen.
- `given` is the fields the form does not ask for, because the screen that draws it knows
  them: the thread a message is in, the question an answer is to. See below.
- `list` is the fields that are the columns of the table, in order. A field not named
  has no column. Left out, the table has a column for each field it can show but one: a
  key the service makes (a `readOnly` UUID) has none from 0.8.2, where the record has
  something else to show. A row is still keyed by it, and naming it here brings the
  column back.
- `details` is the fields one record read on its own shows, in order, in place of the
  form's sections. A field not named is not shown.
- `detailsBlank` is what a record read on its own does with a field that holds nothing:
  `"show"` says it is not set, which is also what it is left out, and `"hide"` leaves the
  field out, its name with it. See below.
- `under` is the lists drawn under one record on its own page: the replies to a notice, the
  purchases from a supplier (from 0.8.2). See below.

A field the form's layout does not name is never dropped. It is drawn after the sections,
in the schema's order, and the run says which fields those are (`project/layout-unplaced`,
an `info`). So a field added to the schema later shows up in the form with nothing done.
A field that `list` or `details` does not name is not shown there, and from 0.8.0 the run
says which those are too, under the same code: only the fields a client sends, and not the
key, the stamps or a field the form is given.
With no `details`, a record's own page is read in the same sections. The dialog the form
opens in is as wide as its widest section needs.

**A form that is given a field** draws no control for it and takes its value as a prop,
typed from the schema. With `"given": ["threadId", "questionId"]` on an answer:

```tsx
<AnswerForm given={{ threadId, questionId }} onSubmit={save} />
```

The given values are checked with what is typed and sent with it. What the schema or the
server says of one is shown as the form's own error, under the field's label, since there
is no control for it to stand beside. The resource's list page shows every record and
knows no one thread, so it has no New button, and no Import. Edit stays: the record has
the values. A field is in `given` or in a section of `form`, and not in both. The table
and the details still show it, unless `list` and `details` say otherwise.

**When what it is given changes**, the form keeps what somebody typed and sends it with the
new values. It keeps it over being taken off the screen and drawn again too. That is the
rule under every `state`. A screen that uses one form for one thread after another says
so, with `startsAgain`: the form is then empty each time it is drawn and each time `given`
holds something else. The same values in a new object are not something else.

**What the client answers is not yet what `onSubmit` returns**, and a resource with a form
and a client has the function between them, in `outcome.ts`:

```tsx
<AnswerForm
  given={{ threadId, questionId }}
  startsAgain
  onSubmit={async (data) => answerOutcome(await client.create(data))}
/>
```

What the server found wrong goes beside its field, and anything else is said under the
form, in the words the resource's own pages use. A second argument replaces a sentence:
`answerOutcome(reply, { forbidden: "Only a member of this thread can answer." })`.

**A record that leaves out what is blank** (`"detailsBlank": "hide"`) shows a field only
where it holds something, on the record's own page and in `<Name>Details` wherever an app
draws it. Blank is a value that is absent or null, text with no characters, a list with no
rows, and a group with nothing in it to show. A group none of whose fields can be shown is left
out of every record, and the component's comment names it. A switch that is off and a zero are answers,
and are shown. A section or a group with nothing left in it goes with its title, and a
record with nothing to show says so in one line. It is one choice for the whole record: if
it were made field by field, nobody reading a record could tell a field that is blank from
one that was never going to be shown.

**A record's page lists the records that point at it** where its `layout` says which (from
0.8.2). With `noticeId` a field of a reply that points at a notice
(`x-formation-references`):

```json
{
  "schema": "schemas/notice.json",
  "layout": { "under": [{ "list": "replies", "by": "noticeId" }] }
}
```

`list` is the other resource by its path, and `by` is the field of its records that holds
this record's key. The page of one notice then has the replies' own list page under the
notice, held to that notice. Its controls narrow the list further and never widen it, and
`noticeId` has no control and no column there. Export is of these replies, and a list that is
followed tells only of these. It is drawn for whoever `access` lets list the replies, and
for nobody else.

New is there, and what it makes points at this notice. A form that is given the field
(`"given": ["noticeId"]`) is given it by the page. A form that asks for it opens with it
filled in, and the person can pick another. A form that is given anything else besides has no
New here either, since the page knows nothing of the rest. There is no Import: each row of a
file says for itself what it points at. The page that lists every reply stays as it was.

It needs `app` under `web`, because the module of pages is where one resource's page is
drawn inside another's: `NoticeRepliesList` is written there, and the page of a notice takes
it as `drawUnder`. On a screen of your own, hand `ReplyListPage` the record yourself:
`under={{ noticeId }}`. It takes that prop only where some `layout` lists the replies. An
entry is refused with `project/config-invalid` where `list` is no resource of the config or
cannot be listed, where `by` does not point here or is no field a list is narrowed by, and
where this resource has no page for one record. A resource may be listed under itself, and
under one record a resource is listed once. `formation add --like` does not copy the key.

**Or it draws them as a stream** (from 0.8.2): the messages of a room, the comments on a
ticket. `as` is `"list"`, which is what is drawn without it, or `"stream"`:

```json
{
  "schema": "schemas/room.json",
  "layout": { "under": [{ "list": "messages", "by": "roomId", "as": "stream" }] }
}
```

The records are then drawn oldest first with the newest at the bottom, in a box of their own
that scrolls, and each new one is there as it is stored, by whoever, with nothing to press.
One that is changed is changed where it stands, where its schema says when that was. The page
begins with the newest twenty, and a button over the box asks for the ones before them.
Whoever is at the end stays there as more come, and whoever has scrolled up is left where
they are.

Over each record is who made it (the field with `"x-formation-caller": "creator"`, and "You"
for whoever is looking) and when. In it is its first field of plain text, with no name beside
it, and then its other fields by name. What holds nothing is left out, and so are a switch
that is off by default and off, the record they are all under, a key the service makes and
when it was last changed. `details` on the other resource chooses the fields and their order.

The form is under the box, always open, where the list would have New: the same form, given
this record or filled in with it. What is sent is in the stream at once and the form is empty
again, unless somebody has typed on, with the keyboard left in it for the next one. While
nothing new can come (signed out, or the service
cannot be reached) the page says so.

The other resource needs `"follow": true`, and an entry that asks for a stream without it is
refused. There is no table there, and no filter, Export, Edit or Remove: the page of all the
messages has those, as before. A record that is removed stays in a stream until the page is
opened again. A resource can be a list under one record and a stream under another. On a
screen of your own it is `<MessageStream client={client} under={{ roomId }} me={subject} />`,
and what it does is `useMessageStream`.

Only a record's top-level fields are placed. A group or a list is one unit: it is placed
by its name and laid out inside as it always is. A name that is not a field the form has
(one the server fills in, say), or not one a table or a record's page can show, is
refused with `project/config-invalid` at its place in the config, with the fields that can
be named. So is a field named twice, and an unknown key. A `layout` for a form, a table or
a record's page that is not written is said with a warning and does nothing. With no
`layout` a resource is written exactly as it was before there was one. It is drawn under
`mui`, `mui@7`, `mui@9` and `shadcn`.

From 0.9.0 a record's page leaves out the key the service makes: a UUID the schema marks
`readOnly`, which is in the page's address and which nobody reads. A table and a stream
left it out already. It is shown where `details` names it, where the key is a number or one
somebody wrote, and where the record has nothing else to show. The component's comment says
that it was left out and how to have it back.

**Beside a service in Rust** the section takes one key more, `out`, because a resource's
folder there is a module of the crate and TypeScript does not go in it:

```json
{
  "server": { "api": "axum", "db": "postgres", "client": "fetch", "app": "src/app.rs" },
  "web": {
    "state": "zustand",
    "ui": "mui",
    "list": "page",
    "out": "web/src/resources",
    "app": "web/src/web/pages.tsx"
  },
  "resources": [{ "schema": "schemas/task.json" }]
}
```

`sync` and `add` then write every resource in two halves, in one run:

```
src/resources/tasks/        the Rust module: mod.rs, model.rs, repository.rs, handlers.rs, routes.rs, …
web/src/resources/tasks/    its web side: schema.ts, model.ts, types.ts, client.ts, index.ts,
                            TaskForm/, TaskListTable.tsx, TaskListPage.tsx, TaskDetails.tsx, …
web/src/web/pages.tsx       the module that lists every page, importing from web/src/resources
```

The web side is the folder [`formation resource --web-out`](#the-same-resource-in-rust) writes, with
what a project knows and that command does not: the access rules. In a project that
identifies its callers the client has the replies of a `401` and a `403` where the rules
can give one, and the page withholds what the routes would refuse, by the same grants the
Rust handlers were written with. The module of pages is the one a TypeScript project gets
for the same resources, rules and `web` settings, and each resource's files are a
TypeScript project's less its server, but for where a type is imported from.

Both halves are the config's: a resource taken out of it loses its module and its web
folder in the same run, a file edited by hand in either stops the run before anything is
written in the other, and `--dry-run` and `--json` list both. The rules for `out`:

- A Rust project with a `web` section has to say it, and a TypeScript project must not:
  there the web side is written beside the routes, under the server's `out`.
- It is a folder apart from the server's `out`, and from its `migrations`: not the same
  one, not inside it, not around it. Nothing in the migrations directory is ever removed
  by a run, so a web side written there would never be cleared.
- `list` needs a `client`, as in any project. A form (`state`) needs none.
- `client` in a Rust project needs the section. There is no asking for a client and
  nothing drawn with it: `web` says what is drawn (`ui`, with `state` or `list`), so a
  Rust project has a client with a form or a list, or none.
- With `shadcn`, `components.json` is looked for from `out` upwards, as far as the
  project's root, so the front end's own answers and not the crate's. The
  `npx shadcn@latest add …` line the run ends with is to be run in the package that file
  is in.
- Move `out` and the web sides move with it: the next `sync` writes them at the new
  place and removes them from the old one. Take `app` or the whole section out and what
  it wrote is removed.

`sync` and `add` write those files and nothing around them. The front end they are in (a
`web/` package with its manifest, its compiler settings and the React app that mounts
`pages`) comes from a template: `formation create --template rust-fullstack` makes the
crate with that package beside it, and a config that says where the files go, and
`--template rust-fullstack-single` makes the same two as one container (the
templates are listed further down). `formation create --template rust-service` still makes a crate
with no web side, and a project that grows one by hand provides the package itself. It
needs what the files import: React, the UI library, `zod`, the state library `state`
names, and TypeScript with JSX turned on. That crate's `.gitignore`, `.dockerignore` and
`Dockerfile` know nothing of a `web/` folder either, so its `node_modules` would be
committed and sent to the image build (`COPY . .`) until the project adds them to both
ignore files. What `rust-fullstack` puts in `web/` is an app written against the same
module of pages, and is the nearest thing to copy from.

One kind of resource needs a hand. A read-only field that every record must have and that
nothing can fill (it is not the key, not a timestamp, and has no default) is asked of your
code, as a `managed` function. Adding such a resource changes the signatures of
`memoryRepositories` and `postgresRepositories` in `src/app.ts`, so the project's own
`src/server.ts` and tests, which formation never rewrites, have to be edited to pass that
function. The run warns (`resource/managed-unfilled`) and the compiler shows where.

When a schema change changes a table, `sync` also writes the difference as the next
numbered file in `migrations/`, worked out against a snapshot of the tables the last
migration left behind (`migrations/snapshot.json`). Renaming the field `notes` to `remarks`
writes this:

```sql
-- Generated by @formationjs/cli. This file is yours: edit it freely.
-- Migration 0002: changes tasks.
-- Written once from the difference between two versions of the schema, and
-- not regenerated. Read it before it runs: correct it here if it is wrong.
--
-- DESTROYS DATA:
--   column tasks.notes and everything in it

-- If "remarks" is a dropped column under a new name, keep its data: delete this
-- statement and the drop of the old column, and run these in their place. A check is
-- named after its column, so each is renamed too: the next migration will look for
-- it under the new name.
-- If it was "notes":
--   alter table "tasks" rename column "notes" to "remarks";
--   alter table "tasks" rename constraint "tasks_notes_max_length" to "tasks_remarks_max_length";
alter table "tasks" add column "remarks" text constraint "tasks_remarks_max_length" check (char_length("remarks") <= 2000);

alter table "tasks" drop column "notes";
```

A migration is written once, is yours from then on, and is never regenerated, so what it is
unsure of is a comment in the file above the statement it is about. It is strict rather
than safe-looking: a new required column fails on a table that has rows, with a comment
saying what to do, instead of quietly being added nullable. Two changes it does not
attempt: a change of type that Postgres has no conversion for, or that would round,
re-spell or guess at stored values, and any change of key. Each is a `TODO(formation)`
block with its statements commented out, and the run warns `migration/not-attempted`.

Commit `migrations/snapshot.json` with the migrations. It is formation's record of the
tables the last migration left behind, and the next migration is worked out from it. If it
is lost while numbered migrations are there, `sync` stops (`migration/snapshot-invalid`)
and says how to recover, instead of starting over from 0001.

The created service applies each file as one transaction, so a file must not hold its own
`BEGIN` or `COMMIT`, nor a statement that cannot run inside a transaction. Starting the
server sets up a database that has no tables at all. Any other database is left alone:
with migrations pending the server stops and says to run `npm run migrate`, which is also
what brings in a database that has tables and no record of what was applied to it. The
exception is `npm run dev` with no `DATABASE_URL`: it applies what is pending to the
embedded database, and starts the API again when `sync` writes one. From 0.8.0 a migration
that deletes data is not applied there by itself. The service says which file it is and what
would go, and waits: for `npm run migrate`, or for the file to be made the rename it may
have been. From 0.8.1 it goes by the statements as well as by the `DESTROYS DATA` lines, so a
file saved with those lines out and the drop still in waits too. With `DATABASE_URL` set,
`npm run dev` waits for `npm run migrate` too (before 0.8.0 it ended), and in both cases the
API is back by itself. A page of a full-stack app that is open meanwhile waits with it, and
has the new field without being loaded again.

Two tests are behind it. For a series of schema changes, a database migrated step by step
is compared, catalog to catalog in a real Postgres, with one created fresh from the final
schema. And every pair of column types a generated table can have, with and without rules
(870 pairs), and every pair of key forms (90) is planned and run on an empty table, so no
migration holds a statement that cannot run.

#### One cache for the pages

Without `data`, a generated page asks its client in a hook and keeps the answer for
itself. Two pages that show one record ask twice, and one does not learn of the other's
write. `"data": "tanstack-query"` under `web` (from 0.8.0) puts
[TanStack Query](https://tanstack.com/query) between the pages and the client:

```json
"web": { "state": "zustand", "ui": "mui", "list": "page", "app": "src/web/pages.tsx", "data": "tanstack-query" }
```

It needs `list` to be `page`, and `app`. `redux-toolkit` is named and not built: a config
that asks for it is refused at `web.data`.

A new project is created with it: `formation create my-app --template fullstack --data
tanstack-query` (from 0.8.0) writes the key, lists the package beside React in the
`package.json` the app's packages are in (`web/package.json` in a Rust project), and
writes the modules below in the same run. It is refused, with the templates that take
it, for a template that has no web app.

In a project that exists already, set the key in the config and run `formation sync`.
The package is then the project's to add. Nothing formation runs installs one, and
`sync` never writes a `package.json`, so the run that writes the modules says which
package they import and at what range, and says it again on every run until
`package.json` lists it (`project/data-uninstalled`):
`npm install @tanstack/react-query@^5.108.9`, with `--save-dev` where React is among the
development packages, as it is in a project made from `fullstack`. That is the range
`create` lists. No template lists it, so a project that does not set the key does not
have it.

Two kinds of module are written, and written again on every run:

- `queries.ts`, in each resource's folder. `use<Name>List(client, question)` and
  `use<Name>Record(client, id)` are what the two pages read with. `use<Name>Writes(client)`
  hands the client back with every method that writes telling the cache, and
  `use<Name>Reads(client)` hands it back with `list` and `read` asked through the cache.
  `<name>Keys` is what an answer is kept under: a page of the list under everything it was
  asked with (filters, sort, where it starts and how many), a record under its key.
- `data.tsx`, beside the module of pages. `DataProvider` is what every generated page is
  drawn under, and `cacheFor(api, viewer)` is the cache of whoever is looking. A screen
  of your own that uses a resource's `queries.ts` wraps itself in the same provider:
  `<DataProvider api={api} viewer={viewer}>`.

What a page then does:

- Every read it makes goes through the cache: the list, a record, the record a form
  opens on, and the records of another resource it shows by what they are called. Two
  pages that ask the same thing at the same time send one request.
- The routes are asked every time a page is shown. What is held is drawn while the
  answer is on its way, and is never taken for the answer: it goes when the routes
  answer, whatever they answer, and when the request fails. Nothing is asked again on a
  timer, on focus, or when the network comes back.
- That does not go by the computer's clock. The library tells a current answer by the
  time it arrived and the time now, so a clock set back (corrected after sleep, or in a
  virtual machine) can make an answer look newer than now. Three things keep such an
  answer from being drawn or handed back with nothing asked. A hook drawn anew asks
  (`refetchOnMount: "always"`). A read through `use<Name>Reads` marks what is held as
  invalid before it asks. Both are the library's documented ways. A hook that moves to
  another question while it is drawn (the next page of a list, another record) has no
  documented way: the library goes by `staleTime` and the clock alone there. So
  `staleTime` is negative infinity, which no clock satisfies. That value is not in the
  library's documentation. The tests in `examples/golden` hold the version formation
  names to it, with the clock set back.
- While the rows a list draws are what the cache held, and not yet what the routes
  answered that page with, the buttons that act on a row are disabled: View, Edit and
  Remove. Each would open a record or a form on a row the routes may be about to refuse,
  and a dialog stays open after the rows have gone. They are disabled from the moment
  the page is drawn with such rows (a list that is opened, or moved to a page, a
  narrowing or an order the cache holds an answer for) until the routes answer or the
  request fails. With rows, they can be pressed again. With a refusal, the rows go. Rows
  the routes answered the page with keep their buttons while the page asks again.
  Everything else on the page (New, Export, Import, the filters, the page buttons) is as
  it was.
- Every write names what it makes stale, and that is every answer the pages keep, of
  every resource. All of them, because what a caller is given of one resource can turn on
  a record of another (a record rule that goes through the record pointed at, or a label
  that is another record's name). Requests on their way are called off first, since one
  that left before the write can be answered with things as they were. Each page that is
  on screen asks again, and the rest ask when they are next shown. An answer whose
  request was called off while no page was reading it is dropped with the request: the
  library would put back the answer the write made stale. A write that was
  refused before anything was stored (`unauthenticated`, `forbidden`, `invalid`,
  `too_large`, `malformed`) tells nothing.

**A cache is one caller's.** It holds what the routes answered one caller, and the routes
are what decides who may see what. So this is what is held about it, each by a test
against the library itself (`examples/golden/src/data-layer.test.tsx`):

- A cache is found by who is looking (`viewer`: the name and the roles), by where the API
  is, and by the function the app sends requests with. For anybody new it is a new and
  empty one, and the last one is emptied. The pages under the provider are drawn again
  from nothing, so no row a page was holding is left on screen.
- A cache no page is drawn under is emptied. The `fullstack` app stops drawing its pages
  when somebody signs out and when the routes stop taking their sign-in (a 401), so by
  then nothing of theirs is held. Going from one page to the next does not empty it.
- Emptying a cache calls off what was on its way for it. An answer that arrives after
  the caller changed is dropped: it is drawn nowhere and kept nowhere.
- What is held does not outlive a refusal. A list that is opened draws the rows the
  cache holds for it while the routes are asked, and keeps them apart from the rows the
  routes answer it with. When the routes refuse (a 403, a 401, a failure), the rows that
  were held go. A page that was just opened is left with none, under what the routes
  said. A page that was on screen is left with the rows the routes last answered it
  with, which is what a page with no cache keeps. A record's page says the refusal in
  place of the record.
- A reply of `unauthenticated` to anything a page asks or writes drops what the cache
  holds, whatever the app around it then does, and nothing is asked because of it. Every
  answer no page is reading goes, with any request that was out for it. Every answer a
  page is reading goes too, with two exceptions. One that is itself that refusal stays,
  so that a page refused a moment earlier still says so. And one the routes are being
  asked again for at that moment is left to the reply on its way, and goes when that
  reply comes. Until then its page shows what it showed, and a page opened on the same
  question in that time draws it too (a list with its row buttons disabled). If its page
  is left before the reply and a write is then stored, the write drops it. That is the
  one answer held before a 401 that can be drawn after it: one being asked again for a
  page on screen, until the routes answer that request. Every page stays on the
  question it was reading, so the next write that is told still reaches it. A page that
  is on screen keeps what it shows until it next asks, as it would with no cache.
- It is in memory only. Nothing generated writes it to `localStorage`, `sessionStorage`,
  IndexedDB or a cookie, and no persister of the library is set up. A reload starts with
  nothing. A law holds that no generated module names any of those
  (`laws/choices.test.ts`).

What does not hold, and what it means for an app:

- Who is looking is what the app says. `viewer` and `api.fetch` are all the cache can go
  by. An app that goes on sending as somebody else under the same `viewer` and the same
  `fetch` has told it nothing, and what the last caller was answered is drawn until the
  routes have answered again. The `fullstack` app with `oidc` sends with a new function
  for each token. With `client-certificate` it sends with one function whoever holds
  the card, and asks who that is when it starts and when somebody signs in: a card
  changed under an open tab with no 401 and no sign-in is that case. The routes still
  answer the new holder only what is theirs. What the last holder was answered can be
  on screen in two ways. A page that is already drawn goes on showing it, exactly as it
  does with no cache: until the routes answer that page with something else, and a list
  they refuse keeps its rows under the refusal. And an answer the cache holds for a page
  that is not drawn is drawn when that page is opened. An answer is held for as long as
  a page shows it and for five minutes after the last one that did has gone. Drawn that
  way, it is on screen for as long as the one request the page makes as it opens, which
  it makes whatever the computer's clock says: it goes when the routes answer the new
  holder, with their rows or with a refusal, and when the request fails. While it is
  there on a list, the buttons on its rows are disabled, so nothing is opened from it.
  On a record's page the buttons that move the record along (`x-formation-moves`) are
  disabled as well, from 0.8.1, until the routes have answered that page. In 0.8.0 they
  were not: a press sent the version that was held, and the routes decided as the caller
  who pressed.
- An app of your own that keeps drawing pages after a sign-in ran out is not emptied by
  the second rule. The fifth still drops what is held at the first 401, as it says. A
  hook of `queries.ts` on a screen of your own whose answer was dropped then hands back
  `reply: undefined` with `asking: false`, until a write is told or the screen calls
  `again`. The hook that was itself refused hands back that refusal. One that was being
  asked at that moment hands back what it held, with `asking: true`, until its reply
  comes.
- A write made round the cache is not told. `resource-map.tsx` hands a screen of your own
  a `Create` for each resource, and it writes through a client of its own: a page learns
  of it when it next asks. Write through `use<Name>Writes` to have every page told.
- Somebody else's write is not told either. A page shows it when it next asks, as before.
- What a page shows of another resource (the names its records are shown by, and the
  list a form picks one from) is asked through the cache when the page is shown. A write
  made on another page does not make it ask again: it is kept by the page and is no
  query the cache is watching. It is asked again when the page is next shown.
- A read asked through `use<Name>Reads` or `<name>Reads` is not handed what the routes
  answer once its cache was emptied under it, or once a reply of `unauthenticated` to
  something else took its question out: that answer is for the last caller. It is
  answered `{ kind: "unreachable", cause }`, the client's own reply for a request that
  came to nothing, and `cause` says that the cache was emptied or told to drop what it
  held. It is answered the same, with a `cause` that says nothing was asked, if the
  library ever hands back what it held without making a request: the read settles, and
  does not ask again without end. So code of your own that awaits one finishes, and has
  to read `unreachable` as "no answer", and not only as "no network".
- A file of the list (`listCsv`) is not asked through the cache: it is a file to save.
- A followed list (`"follow": true`) tells the cache and puts nothing in it. Each record
  that comes, new or changed, marks every answer held as stale, and nothing is asked again for it, so no
  list moves under whoever is reading it: its page says how many are new or changed and asks
  when it is told to. `use<Name>Heard(client)` in `queries.ts` is the client that does that, and
  `use<Name>Follow` uses it, so a screen of your own that follows a list is drawn under
  `DataProvider` as well.
- A record is not written into the cache from what a write was answered. A caller may
  create what they may not then read, so the routes are asked.
- A version an edit saves against is asked of the routes as the form opens, and is never
  taken from what is held.

### A page of your own

A page that is no resource's list is a file beside the generated ones and a line in
`src/web/App.tsx`, which is the project's own. Nothing generated is edited for it. It is
handed what a generated page is (`PageProps`: how to reach the API, who is looking, and how
to go elsewhere). In the project `create` writes, `src/web/FirstPage.tsx`:

```tsx
import { useEffect, useState } from "react";

import { createTaskClient } from "../resources/tasks/client";
import type { TaskWire } from "../resources/tasks/client";
import type { PageProps } from "./pages";

export const FirstPage = ({ api }: PageProps) => {
  const [tasks, setTasks] = useState<readonly TaskWire[]>([]);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  useEffect(() => {
    const left = new AbortController();

    void createTaskClient({ url: `${api.url}/tasks`, fetch: api.fetch })
      .list({ filter: { priority: "high" }, limit: 100 })
      .then((reply) => {
        // An answer that comes after the page has gone is nobody's.
        if (left.signal.aborted) return;

        setTasks(reply.kind === "ok" ? reply.page.items : []);
        setProblem(reply.kind === "ok" ? undefined : "The tasks could not be loaded.");
      });

    return () => left.abort();
  }, [api]);

  return (
    <>
      <h1>First</h1>
      {problem === undefined ? null : <p role="alert">{problem}</p>}
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>{task.title}</li>
        ))}
      </ul>
    </>
  );
};
```

And in `src/web/App.tsx`, in place of the line that imports `pages`:

```tsx
import { FirstPage } from "./FirstPage";
import { authentication, pages as generated } from "./pages";
```

with this under the imports:

```tsx
/** The app's own page first, and then one for each resource. */
const pages: readonly AppPage[] = [
  { path: "/first", title: "First", shownTo: () => true, Page: FirstPage },
  ...generated,
];
```

The navigation, the addresses and what the app opens on are read from that list. A created
project's README has the same, and its tests hold with the page there: they ask that the
generated pages are in the navigation, and not that nothing else is (from 0.8.0). A page
made of what is generated for several resources is the next section.

### What the app is made of

From 0.7.0 a project whose `web` section names an `app` gets a second module beside it,
`resource-map.tsx`. `pages.tsx` is for an app that draws each resource's own page. This one
is for a screen that is none of them: a conversation in which a record of one resource says
which other resource it is to be answered in, say. It is written again on every sync, so a
schema added to the config is on such a screen after the next one.

```tsx
import { DetailsOf, givenExactly, recordIn, resources } from "./resource-map";
import type { RecordIn } from "./resource-map";

// The resources whose form is given these fields and no others: here, every answer.
const kinds = givenExactly("threadId", "questionId");
type Answer = RecordIn<(typeof kinds)[number]>;

const kind = kinds.find((name) => name === question.asks);
const Create = kind === undefined ? undefined : resources[kind].Create;

<Create api={api} given={{ threadId, questionId }} startsAgain onCreated={setAnswer} />
<DetailsOf {...answer} />
```

`resources` has an entry for each resource, by the name its routes go by. Each holds what
was generated for it and nothing else: `title` and `path` as `pages.tsx` has them, `key`,
`followed`, `given` (the fields its form is given), `pointsAt` (which resource each
reference names), `clientFor(api)`, `Form`, `useForm`, `outcomeOf` (what turns the client's
answer into the form's), `Create`, `Details`, `ListPage` and `RecordPage`. An entry does
not have a key for what its resource does not have, so to ask for it does not compile.
Everything is typed as the resource's own files type it: there is no `any` in it, and an
app reading it needs no cast.

`Create` is the form with the saving done. It takes the form's own props without
`onSubmit`, and `api`; it creates the record with the generated client, puts what the
server found wrong beside its field, empties the form once the record is stored, and hands
`onCreated` the record beside its resource's name. A form that by then holds something else,
the next thread's or more of this one's, is not emptied. That pair is `RecordIn`, which
`DetailsOf` draws and `recordIn(name, record)` makes from a record you read yourself.

The module imports every form and every page, so an app that uses it loads them all where
it is imported. `pages.tsx` does not import it. A resource the project does not have is not
in it, and neither is one a user makes while the app runs.

### Who may call it

A project created as above asks nobody who they are: its config says `"auth": "none"`, and
its routes are open. `--auth oidc` creates one that asks:

```bash
formation create my-api --auth oidc                  # on Hono, as above
formation create my-api --api express --auth oidc    # or with any of the three
```

```json
{
  "server": { "api": "hono", "db": "postgres", "client": "fetch", "auth": "oidc" },
  "resources": [
    {
      "schema": "schemas/task.json",
      "access": { "read": "signed-in", "write": ["maintainer"], "delete": ["admin"] }
    }
  ]
}
```

`"auth"` is how a caller is identified, and each resource's `"access"` is who may do what
to it. A rule is `"anyone"`, `"signed-in"` or a list of roles, any one of which is enough.
`"read"` covers reading and listing, `"write"` covers creating, changing and deleting, and
a rule named for one operation (`"list"`, `"read"`, `"create"`, `"update"`, `"delete"`)
takes its place for that operation.

Nothing is allowed by being left out. With `"auth"` set, a resource with no `"access"`, or
an operation no rule covers, stops `sync` with nothing written, and so does an `"access"`
in a project whose `"auth"` is `none`, where nothing would enforce it. `formation add`
writes `{ "read": "signed-in", "write": "signed-in" }` for the resource it adds and says
that it did. A rule that covers no operation a resource has is a warning.

The rules are checked in the generated handlers, before anything else a handler does, so
they are the same under Hono, Express and Fastify and are not middleware a route can be
mounted without. A caller the service cannot identify is answered `401` with
`WWW-Authenticate`, and one who holds none of the roles asked for is answered `403`. The
OpenAPI document says of each operation whether it asks, and `src/app.ts` publishes the
rules (`grants`, `roles`) so that the project's own tests hold every operation to them.

A project that asks also answers `GET /whoami`, to anyone, with who it takes the caller
to be: `{ "kind": "anonymous" }`, or the subject and the roles every route will go by.
That is for whatever is drawn for a person. A page has to know its viewer's roles to know
which buttons to offer, and an app in a browser that read them out of a token itself would
be a second reading of the rule, free to disagree with the service's. Asked there, it is
told the service's own answer, whatever proof the request carried.

Every attempt to change a record is put on record before it is answered: what was tried,
on which record of which resource, what it was answered with, and by whom, where the
resource asks who is calling. The refused are in it as much as the ones that changed
something, and so is an attempt the service failed before it could tell who was calling:
a `500`, with no caller. Reading leaves no entry unless the project asks for one: with
`"audit": "reads-and-writes"` under `"server"` in its config (`--audit reads-and-writes`
to `formation resource`), every request to read a record or list them is put on record the
same way, the refused among them. That makes the record much larger, and its entries name
people, so it is a choice and not the default. It is done around the generated handlers, and
read off what they answered, so it is the same under every framework and cannot say
anything the answer did not. An entry holds the record's key and none of its fields. A
created project prints each as a line of JSON marked `"log": "audit"`, even when its
entry point says nothing of where, and `createApp` takes somewhere else to put them. An
entry is written after the change and not in its transaction; a request whose entry
could not be kept is answered `500`. The Rust template keeps the same record, and takes the
same setting. A project created before there was such a setting has a test of its own that
says reading leaves nothing (in `test/app.test.ts`, or `tests/app.rs`), which `sync` does
not rewrite: with reads turned on it fails, rightly, until that file is brought up to a
newly created project's.

Each entry also says which request it was and where it came from, in both languages and
under the same names, written last. `request` is an id the service made for the request,
a random UUID, and the answer carries it too, as `X-Request-Id`. `peer` is the address at
the other end of the connection, as the server has it and never as a header says, and is
left out where there was no connection to name. Those two are the service's own
knowledge. `claimed` is what the request's headers said (`X-Forwarded-For`,
`X-Request-Id` and `X-Amzn-Trace-Id`, as `forwardedFor`, `requestId` and `traceId`):
somebody's word, kept under a name that says so. An `X-Request-Id` is kept whole when it
arrived once, is plain text and is what an id should be (at most 128 letters, digits and
a few marks). An `X-Amzn-Trace-Id` that arrived once is read from its start, which is
where an AWS load balancer writes its own field: what is kept is the fields it begins
with, each of that shape, as many as fit in 128 characters, so a long or odd field a
caller added after them costs nothing of the load balancer's. An `X-Forwarded-For` is
read from its end, which is where a proxy writes, with every line of it read as one
list in the order the lines arrived: what is kept is the addresses it ends with, five
at most, each as it was written (with a port, and in brackets, where a proxy writes them
so). The right-most is what the proxy nearest the service saw, any to its left is only
as good as the proxy that passed it on, and with no proxy in front all of it is the
caller's own word. Whatever a caller sends ahead of what a proxy adds, on the same line
or on a line of its own, of any length and of any bytes, what the proxy added is still
on record. These two are read as they arrived and not as plain text or nothing, because
in each a caller's part and a proxy's share a line. What is not kept is left out, with
the request answered as
it would have been. Nothing decides anything from it, and an id a request was given is
never used as the service's own. The entry for a list that was answered
also says how many records it handed over (`returned`), and nothing of what the list was
asked for, since a filter's value is a record's value. An address is personal data, and
every entry now holds one or more: a created project's README says what that asks of
whoever keeps the log.

That changed one seam, for a project that has code of its own on it. In TypeScript a
handler whose requests are put on record takes how the request arrived as its last
parameter (`arrived: Arrived`), and the generated routes hand it one. Code of your own
that calls generated handlers hands one too: `{ request: randomUUID() }` is a whole one.
In Rust what an operation takes is what it took: `handlers::recorded` is handed an
`&Arrived` before the attempt, and an `AuditEntry` built by hand names two more fields,
`returned` and `arrived`. A project's tests of its own record (`test/app.test.ts`, or
`tests/app.rs`) were written once, to the entry as it was, and after a `sync` they fail
or do not compile until they are brought up to a newly created project's. And in Rust
`peer` is there only where whatever accepts connections puts each one's address in its
requests (`ConnectInfo`), which a newly created project's `src/listen.rs` does. That file
is written once too: a project created before this runs as it did, and its entries
have no `peer` until its `src/listen.rs` does the same.

`formation resource` is held to a project's choice when it is pointed into one. Where the
routes it would write put something else on record than the config above them says
(`"audit"` left out is `writes`, and so is `--audit` left out), it writes nothing
(`project/resource-unrecorded`) and says the two ways out: `formation sync`, or the
`--audit` the project has. One resource whose reads went unrecorded in a project that says
it keeps every read would otherwise compile, answer as before, and be found out by
whoever went looking for an entry.

With `oidc` a request carries a token from an identity provider (Keycloak, Entra ID, Okta,
anything that speaks OpenID Connect), and the project's `src/auth.ts` checks its
signature against the provider's published keys, its issuer, its audience and its expiry,
with [jose](https://github.com/panva/jose), which is the one dependency this adds. The
service never sees a password or a smart card: signing in with a certificate on a card is
something the provider does, and the service is handed the provider's signed word for who
that was. Where the provider is, is three environment variables (`OIDC_ISSUER`,
`OIDC_AUDIENCE`, `OIDC_JWKS_URL`), and a service that asks and is not told does not
start. A caller's roles are the ones they hold at this service alone, which Keycloak
writes under the service's own name (`resource_access.<audience>.roles`), and not a
realm's, which are every service's at once: `OIDC_ROLES_CLAIM` says otherwise, and a
project that went by the realm's sets it to `realm_access.roles` to go on. A token the
provider signed for something else is refused: one whose header or claims say it is not an
access token (a `typ`, or Amazon Cognito's `token_use`), one that carries what only an ID
token does (`at_hash`, `c_hash`), and one that is bound to a key (`cnf`), which is good
only with a proof nothing here checks. `OIDC_TOKEN_TYPE` and `OIDC_AUTHORIZED_PARTIES`
narrow that further where the provider allows, and a created project's README says what
is left open with them and without. Nor does a service start that is told to fetch
the provider's keys over plain `http://` from anywhere but the machine it runs on. The
one way round is for development: a provider in the next container, whose host is named
a second time in `OIDC_JWKS_UNENCRYPTED`, and the server warns of it every time it starts.
The keys come over HTTPS on the word of the public authorities Node ships with, or of the
ones a file names (`OIDC_CA_FILE`), for a provider whose certificate an organisation's
own authority signed: those are then believed in place of the public ones, for that one
fetch and for nothing else the server connects to. A created project's own tests make
such an authority and hold the checker to it. A project in either language has a place
for the file: `compose.yaml` hands the setting on and offers the lines that mount it, and
on Kubernetes the server's manifest mounts a ConfigMap wherever there is one, which a
project that needs none never makes. No cluster has been walked with such a provider
beside it: what a project's manifests build is held, as text, to having a certificate
where the setting points (`scripts/overlay-rules.mjs`).

With `client-certificate` nobody sends the service anything to check. A proxy in front
of it (a gateway, a cloud's load balancer) ends the TLS connection and checks the caller's
certificate, which is how a smart card signs somebody in with no identity provider in
between, and passes on whose it was in a header. The project's `src/auth.ts` reads that
header, takes the certificate's subject whole as who the caller is, and gives them the
roles written down for that subject in a setting (`CLIENT_CERT_ROLES`). A subject is only
a name, and any authority the proxy trusts can write it, so the service can be told whose
certificates count (`CLIENT_CERT_ISSUER_HEADER`, `CLIENT_CERT_ISSUERS`): a caller whose
certificate another authority issued is nobody. With those unset it assumes the proxy
trusts one authority, and says so in its output every time it starts. A header that says
who is calling and arrives twice names nobody, with either way of asking. So does one in
a request of a hundred header lines or more, past which what Node's server kept of a
request need not be all that was sent, and one whose value holds a byte that is not
printable ASCII, a space or a tab. It adds no
dependency. What it cannot do is tell that the header is the proxy's: the service believes
whatever reaches it. So the project's network policy lets nothing in, the policy that lets
the proxy alone in is written out for the overlay that adds one, and the project's README
says how to find out whether a proxy writes over a header a client sent. In the whole app,
`src/web/session.ts` asks the service who is looking and offers no sign-out it could not
honour, and `npm run dev` has the development server stand in for the proxy. The whole
app has been run behind one real proxy, AWS's load balancer, with certificates made for
the purpose (below, under what was applied to AWS). The service alone has not, and
nothing has been run with a real card: the tests stand where the proxy would be.

A certificate is shown by the browser whichever page had the request sent, so with this
way of asking a page on another site could have a signed-in person's browser write a
record: a form, or `fetch` with `mode: "no-cors"`, with the body called `text/plain`. A
created project refuses that twice over, whichever way it asks who is calling, and either
refusal is enough by itself. Where a browser's request arrives (`src/front.ts` in a whole
app, and the service's own listener, `src/listen.ts` or `src/listen.rs`), a request by
any method but `GET`, `HEAD` and `OPTIONS` is answered `403` where the browser says it
comes from elsewhere: a `Sec-Fetch-Site` that is not `same-origin` or `none` (`same-site`
does not pass: a sibling of the site is somebody else), or, with no `Sec-Fetch-Site`, an
`Origin` that is not the `Host` the request was addressed to. A request with neither is
no browser's, and passes: `curl`, a script and another service go on as before. It is the
rule Go's `http.CrossOriginProtection` keeps, written once in each language
(`src/cross-site.ts`, `src/cross_site.rs`) and held to one table of cases by both. No
setting turns it off, and there is no list of other origins to let in. And the generated
routes read a body as JSON only under `Content-Type: application/json`, and a file of
records only under `text/csv`: anything else is a `415` before the body is read, so the
three types a page can send without asking first are not read at all. Each project's
README has the cases under A write from another site. The first rule is in files a
project is created with, so a project created before it has only the second after a
sync, and both after `formation upgrade` (below).

`rust-service` has the rules and both ways of asking. The rules are the same ones in
the same config, generated into each resource's `handlers.rs` as a table of constants
that every handler asks first, with the same `401`, `403` and `/whoami`.

`formation create my-api --template rust-service --auth client-certificate` writes a
project whose `src/auth.rs` reads the proxy's header as `src/auth.ts` does, with the same
settings. It adds no crate.
[`examples/golden-app-axum-client-certificate`](./examples/golden-app-axum-client-certificate)
is its committed output: CI builds it, runs its tests, and starts the program to see that
it does not start untold and lets in whoever the header names and nobody else.

`--auth oidc` writes one whose `src/auth.rs` checks a token as `src/auth.ts` does, with
the same settings and the same refusals, and whose `Cargo.toml` names the three crates
that takes (`jsonwebtoken`, `reqwest`, `webpki-root-certs`), which a project that checks
no token is not given. The provider's keys are fetched over HTTPS, believed on the word
of the public authorities compiled into the program or of the ones a file names
(`OIDC_CA_FILE`), for a provider whose certificate an organisation's own authority
signed. [`examples/golden-app-axum-oidc`](./examples/golden-app-axum-oidc) is its
committed output: CI builds it, runs its tests, and starts the program against a
stand-in for a provider, to see that it does not start untold, fetches the keys once,
lets in whoever the provider vouches for and nobody else, and answers `500` and not
`401` when the keys cannot be had. It has not been run against a real identity provider.
A clean-room journey walks the service created each way from what would be published
(`pnpm clean-room:rust --auth client-certificate` and `--auth oidc`, in the jobs
`clean-room-rust-certificate` and `clean-room-rust-oidc`), as the Rust whole app created
that way is walked (below) less what is the app's: under cargo, as the image, in compose,
on a cluster and under its overlay for AWS.
Two things the TypeScript checker has and this one does not, because the library that
checks tokens here lacks them: `ES512`, and the post-quantum ML-DSA signatures.

`--template spring-service` takes the same two (from 0.9.0). Its `ByCertificate.java` and its
`ByToken.java` hold a caller to the same rules under the same settings, with the same `401`,
`403` and `/whoami`. A client certificate adds no library. A bearer token adds one, Spring
Security's token decoder (`spring-security-oauth2-jose`, with the four libraries it brings), and
no filter of Spring Security's: who may do what is decided by the generated handlers alone. It
takes RSA signatures and `ES256`, `ES384` and `ES512`, and neither EdDSA nor ML-DSA, which
the decoder does not check as it comes. The authorities believed about the provider's certificate
are the ones the Java that runs it trusts, or the ones in `OIDC_CA_FILE`.
[`examples/golden-app-spring-oidc`](./examples/golden-app-spring-oidc) and
[`examples/golden-app-spring-client-certificate`](./examples/golden-app-spring-client-certificate)
are its committed output: CI asks each jar as nobody, as a caller without the role and as one
with it, reads what was stored and what the audit record says, and puts faults into each that its
own tests have to notice. Neither has been run against a real identity provider or a real proxy.

A rule under `"access"` is about an operation on a resource, and knows nothing of the
record. Which of a resource's records a caller is given is said beside it, under
`"records"` (from 0.7.0), in a project with a TypeScript API that identifies its callers:

```json
{
  "schema": "schemas/message.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "records": { "read": "threadId", "write": "author" }
}
```

`"read"` is which records a caller sees, and `"write"` which they may change, with
`"update"` and `"delete"` each in its place where the two differ. Each is `"all"`, said
aloud, or the name of one field of the record, of one of three kinds:

- **A field the server fills with who created the record.** `"x-formation-caller": "creator"`
  on required, read-only text in the schema (`"type": "string", "readOnly": true`; in Zod,
  `z.string().readonly().meta({ "x-formation-caller": "creator" })`). A create writes the
  caller's subject into it whatever the body says, and nothing changes it after. The
  record is its maker's.
- **A required list of text that names the callers the record is for.** A create puts
  whoever is creating in the list where the body did not, so nobody makes a record they
  cannot then read; with them in it the list still has to be no longer than the schema
  allows (`maxItems`), or the create is a `422` at that field.
- **For `"read"` only, a field that points at another record** (`x-formation-references`)
  and that a client writes. The record is whoever's that one is, asked of that record each
  time and one step and no further: whoever is given the thread is given the message, as
  soon as they are and no longer. What is asked is the other record's `"records"`, so its
  `"access"` has to let in everybody this resource's does (below).

`"records"` narrows what `"access"` opens and opens nothing: a caller is asked whether
they may at all, and then whether the record is theirs. A caller is known by their subject
and nothing else, compared as it is spelled.

A record that is not a caller's to read is, to them, a record there is not, and nothing
they are answered about it says otherwise (a record they are given that holds its key
still holds it: the first of the limits below). It is in no list, on no page reached from
a cursor (one made up for the purpose included), in no total (`X-Total-Count`) and in no
CSV; a filter or an order over what it holds changes nothing a caller is answered; and a
read, a replace, a revise and a delete of it are the `404` of a key nobody has, in the
same words, whatever `If-Match` they carry. A write that names such a record in a field that points at one is the `422` of
a write that names nothing, at that field, one record at a time or in a file. That is
asked of a field a write fills or moves. A replace or a revise that leaves such a field as
the record has it names nothing new and is not asked about it again, so a caller who has
lost sight of what a record of theirs points at can still change the rest of it. A record a
caller is given and may not change is a `403` to them, or the `404` where `"access"` would
not have let them read it. A write may not hand a record away or take it from its writer:
a replace or a revise that leaves its writer out of the list `"read"` names, or that
points a record whose `"read"` goes through another at a different one, is a `422` at that
field. And a caller whose subject storage would not hand back as it is (it is empty, is
longer than 512 characters, holds U+0000 or half a surrogate pair, or begins with U+FEFF,
which a reader of text takes for the mark of a byte order and the embedded Postgres leaves
out) is a `403` wherever a rule would have to look for them, before anything is read.

The rule is kept by the repository and not by a check before it. In Postgres it is a
clause of every statement over the resource's rows, the one that counts and the one that
writes included, with the caller in a parameter of their own; in memory it is the same
test over the same values. The handlers ask whether a record is the caller's to change of
the record as it is held, at the moment it is written over: in the function a revise or a
remove is handed (`change`, `parting`). A repository of a project's own has to call it.
For a delete under a rule the compiler holds one thing of that, and no more: what
`parting` answers with when the record may go (`leave`, of the type `<Name>Leave`) is the
only thing a remove can make its `removed` from, so a remove that answers `removed` and
never asked does not compile. A leave says that `parting` agreed, and not about which
record or when. The rest is the repository's to get right, as the generated two do: to
ask about the record as it is held, before anything is deleted; to delete only the
version it showed; to delete nothing where it answers anything but `removed`; and to
answer with the leave it was given for that record, not one kept from another.
`src/app.ts` publishes the rules as the config spells them (`records`), and a created
project's tests are driven by them: two callers and a record that is one's, with every
answer the other gets held equal to the answer for a record that does not exist; and
where an update and a delete go by different rules, a caller who passes one of the two,
where one can be found, held to exactly that one. They ask this of each resource with a
rule that a record can be created in through the API. One that is only listed and read,
or that publishes no example, is asked nothing, and the run counts it as skipped, naming
it under `vitest run --reporter verbose`. A resource keyed by a field its client writes
is asked less, and skipped by name the same way: its example is one record, so the two
cases that make several are left out (the two rules told apart, and who a record says
made it). The OpenAPI document says of a `404` that it is one answer for both.

`sync` refuses, with `project/records-unusable` at the rule it is about: `"records"` in a
project with no `"auth"`; `"read"`, or a rule for a write the resource has, left unsaid; a
field that is not there, is nested, may be left out, or is none of the three kinds; text a
client sends; a list or a field that points at another record that is read-only, which no
request fills; a list whose items' own rules would refuse some caller's name; `"all"` in a
resource with a field of that name a rule could have meant; a write rule that goes through
another record; a `"read"` that goes through to records that are everybody's, through two
records, or to a resource whose own rule is refused; a rule over an operation open to
`"anyone"`, and a create or an update open to `"anyone"` where a field a client writes
points at hidden records; hidden records under a key a client chooses or a whole number that
counts up, either of which would tell of them; a value that is unique across hidden records
(`x-formation-unique`, below), which would tell of them too; and a resource that points at
hidden records and states no `"records"` of its own (the sentence offers the field as
`"read"` only where the field can be the rule; `"access"` is held after, once the rule is
stated). `add` has no flag for `"records"`, so where it refuses a new entry for the want of
them it gives the entry to write into the config by hand (from 0.8.1).

It also refuses `"access"` that is wider than the hidden records it reaches. Whether a
caller is given the record a field points at is asked of that record's `"records"`, never
of its `"access"`, so the answer must not go to anybody its `"access"` turns away. Where
`"read"` goes through a field to a resource with hidden records, reading, listing and
deleting this one have to be open to nobody that reading the other is not open to (a
delete is answered `204` or `412` against `404` by the same rule); and where a field a
client writes names such a record, so do creating and updating this one, whose `422` or
`201` says whether the caller is given it. `"anyone"` lets in anybody, `"signed-in"` lets
in `"signed-in"` and any roles, and a list of roles lets in roles that are all among its
own. The sentence names the two resources, the two grants and what to change. A resource
reached this way that has no `read` and no `list` among its operations is refused too:
every caller is turned away from reading one, so nothing under its `"access"` says who
may be told of one of its records. Give it a `read` or a `list`, which is then what is
held.

And it warns, with the same code and without refusing, where a resource holds the key of a
hidden record in a field its own `"read"` does not go through: what that shows is the
first of the limits below.

What it does not do, so that nobody assumes it:

- **A record a caller is given shows the keys it holds.** It is handed over whole. Where
  it holds the key of a record its reader is not given (a reply to a message in another
  thread; anything under `"read": "all"` that names a hidden record, which is then every
  caller), the reader learns that a record with that key is there, and whatever the
  record they were given says of it. That is all they get: the record itself stays a
  `404` to them, and no write of theirs may name it. `sync` warns where a resource is
  shaped so. Make the record's `"read"` go through that field, or leave the field out,
  where the key alone says too much.
- **The in-memory repository hands out the records it holds**, the object itself and not
  a copy, as it did before there were rules. Code of a project's own that writes into a
  record it was handed changes the record with no rule asked. The generated handlers
  never do, and the Postgres repository hands out rows it has just read.

- **A rule names one field, and that is all it can say.** There is no role that is given
  every record, no "either of two fields", no write rule that goes through another
  record, no rule that goes through two, and no membership kept as a resource of its
  own. A project that needs one of those needs code of its own beside this.
- **Whoever may change a record may change who it is for.** With `"write"` naming the
  same list `"read"` does, any caller in the list can put somebody in it or take
  everybody else out; what a write cannot do is leave its own writer out. Name the field
  the server signs in `"write"` where only a record's maker should decide that.
- **No index is written for a rule.** A list is narrowed by the rule in the statement,
  and a rule that reads a list of names is not served by an index: such a list reads
  every row the other tests leave.
- **One subject is one caller.** Two identity providers, or two certificate authorities,
  that vouch for the same subject are vouching for the same caller to these rules. A
  service that trusts more than one has to keep their subjects apart itself.
- **It believes who the project says is calling.** With `client-certificate` that is a
  header a proxy writes, and a request that reaches the service round the proxy is whoever
  it says it is, to these rules as to `"access"`.
- **Nothing is said to a cache.** An answer carries no `Cache-Control`, as no generated
  answer does. A shared cache in front of the service that keys on the address alone would
  hand one caller's list to the next; a project that puts one there has to say `private`
  or vary by who is calling.
- **How long an answer takes is not held equal.** A record that is hidden and one that is
  not there are one answer, and are not promised to take the same time to give.
- **The record of what was tried (the audit) names the key that was asked for**, hidden or
  not, with the `404` it was answered: it is for whoever keeps the service, and says what
  a caller was told and not what was true.
- **A delete of a record that others point at is a `409` that names the resource and the
  field that still hold it**, as it always was, whether or not the caller is given the
  record that points. It says that something points there and nothing of what.
- **A field the server signs that no rule names** is written and is never asked about:
  the project's tests hold the signature only where a rule reads it.
- **The pages of an app ask the same question and decide nothing.** Edit and Remove are
  left out of a row, and Edit of the record in view, where the rule for that write says the
  record is not the viewer's. That is so nobody is offered what will be refused. The
  service asks again of the record as it is held, and its answer is the one that counts.
  The page goes by the record as it was read. Where that has changed since, a button may be
  missing, or may be there and be refused, until the list is read again. Where the viewer
  has no subject the page offers the button, and says so if the service then answers `403`.
  A page of your own asks nothing unless you write it to.
- **Rust is not there yet.** `"api": "axum"` refuses a project that states `"records"` or
  marks a field `x-formation-caller`, in a sentence, until the Rust output keeps them.

A field can have a **unique constraint**: no two records of the resource have the same
value in it, or the same value in it and in other fields together (from 0.9.0, with a
TypeScript API). The keyword is `"x-formation-unique"`, on a top-level field:

```json
"slug": { "type": "string", "maxLength": 60, "x-formation-unique": true },
"name": { "type": "string", "maxLength": 80, "x-formation-unique": ["teamId"] }
```

`true` is for a value no other record has. A list names other fields of the same record,
and the constraint is then on all of them together with this one: two teams may each have
a member called Ada, and one team may have one. In Zod it is the same key in `.meta()`.

- **A value that is taken is a `422`** with one issue, at the field that carries the
  keyword: `Is already taken: send another value`, or
  `Is already taken for the same teamId: send another value`. So a create,
  a `PUT` and a `PATCH` answer it, and a GraphQL mutation and an agent's tool, which ask
  the same handler. The client answers `invalid`, and a form shows it beside the field. It
  does not say which record has the value. A key that is taken is still a `409`.
- **Values are compared as they are stored**, text letter for letter: `Ada` and `ada` are
  two values. Where they should be one, hold the text to one case with a `pattern`. A
  moment is stored to the millisecond, and compared to it.
- **A record with no value takes no place.** Any number of records may leave the field out
  or hold null in it, and so may any number that have nothing in one of the fields listed.
  Empty text is a value.
- **In PostgreSQL it is a constraint of the table**, `unique`, added by the migration
  after the table is created and named after its columns (`members_team_id__name_key`).
  Two writes at one moment cannot both store the value. Two that each take the value the
  other gives up are a deadlock, of which PostgreSQL ends one: that one is tried again.
  Added to a table that has rows, the migration stops where two of them share a value, and
  the file holds the query that finds them. Where the constraint is on a moment, it first
  cuts the moments in those rows to the millisecond. The in-memory repository keeps the same
  rule.
- **A file of records is not taken in.** A `text/csv` body to the create of such a
  resource is a `415`, for now, and `sync` says so (`resource/import-left-out`). The list is
  still answered as CSV.

`sync` refuses the keyword, with `resource/unique-unusable` at the field: on the record's
key, which is unique as it is; on a field, or within one, that is no single value in a
column of its own (a list, an object, a field inside one); within a name that is no field of
the record; on a password, since "taken" would tell somebody else's; on a moment the server
stamps; and where two fields state one constraint, each within the other. A value that is
neither `true` nor a list of other fields' names is `schema/keyword-unusable`. Text has to
state a `maxLength` (`resource/unique-unbounded`): PostgreSQL holds the values in an index, and
refuses an entry longer than about 2,700 bytes. At four bytes a character that is 650
characters over all the text of one constraint, less what its other fields take, and the
message says how many are left. Two fields of a project whose indexes would have one name, such
as `ownersName` of a Team and `name` of a TeamsOwner, are refused as well.

**Where not every record is every caller's to see**, a value unique across all of them is
refused, with `project/records-unusable`. A caller who sends a value and is told it is taken
has learned that there is a record with it, which is what `"records"` is there to keep from
them. Make the value unique within the field that `"read"` goes by:

```json
"owner": { "type": "string", "readOnly": true, "x-formation-caller": "creator" },
"name": { "type": "string", "maxLength": 80, "x-formation-unique": ["owner"] }
```

Each caller is then given all of the records with that value of the field, or none, so
whoever is told a name is taken can read the record that has it. Two callers may each have
a folder called Plans. Under a `"read"` that names a list of callers no value can be
unique, since none can be unique within a list. `"read": "all"` is not held to this.

`"records"` is not the whole question. `"access"` may let a caller create or update a record
and read none, as a form to sign up with does. Such a caller learns from a `422` that there is
a record with the value they sent, and a value that is free is stored by the attempt. That may
be what is meant, so `sync` warns of it (`project/records-unusable`, at the resource's
`access`) and writes the project. It says nothing where the constraint is also on the field the
server signs with who created the record: the value is then the caller's own.

Java and Rust are not there yet: `"api": "spring"` and `"api": "axum"` refuse a resource
with the keyword by name, and write nothing of it. `src/app.ts` publishes the constraints as
`uniques`, where some resource has one, and a project's own tests are made of them.

A field can be a record's **state**, and its schema can say which of its words may follow
which (from 0.8.0, with a TypeScript API). The keyword is `"x-formation-moves"`, on a
top-level field that is a closed set of text with a default:

```json
"status": {
  "type": "string",
  "enum": ["draft", "submitted", "approved", "rejected"],
  "default": "draft",
  "x-formation-moves": {
    "draft": ["submitted"],
    "submitted": ["approved", "rejected"],
    "rejected": ["draft"]
  }
}
```

In Zod it is the same key in `.meta()`, on an enum with a `.default()`. Each key is a
word of the field, and its list is the words that may follow it. A word with no entry, or
with an empty list, has no move out of it: `approved` above. Staying on a word is always
allowed and is never listed. The default is the word a record starts as.

The routes hold every write to that, whether or not the project asks who is calling:

- **A create stores the word a record starts as.** A create that names any other word is
  a `422` with one issue at the field: `A new record starts as "draft"`. So is each such
  row of a CSV file, at its row, with none of the file stored. So is a create by an
  agent's tool, which is the same handler.
- **A replace and a revise change the word only by a listed move.** Any other change is a
  `409` whose body is
  `{ "error": "not_a_move", "field": "status", "from": "draft", "moves": ["submitted"] }`:
  the word the record holds, and the words the schema lists after it, whoever asks. A
  word the schema does not know (written by SQL, or left from before the schema changed)
  has no moves, so every change of it is refused with `"moves": []`.
- **A `PUT` is always shown the record.** Where a resource has moves, no replace goes by a
  key alone, with `If-Match` or without. A `PUT` that leaves the field out asks for its
  default, which is a move like any other. Where the schema lists the field under
  `required`, such a `PUT` is a `422` as it always was. A `PATCH` that leaves the field
  out changes nothing of it, and one that sends `null` for a field a body may leave out
  asks for the default.
- **In this order.** A `PATCH` asks everything inside the change a repository is
  handed: whose the record is (`"records"`), then the version (`If-Match`), then what is
  wrong with the body, then the move, then what storage could not hold. A `PUT` checks
  its body, and what storage could not hold, before it asks for the record, as it did
  before there were moves: that says nothing of any record. Inside the change it then
  asks whose the record is, the version, and the move. Either way, a caller the record
  is not theirs to change, or whose version is stale, learns nothing from a `409`. A
  write that loses a race is asked again, of the record as it then is.

Who may make a move is the config's to say, on the resource, by the word moved to:

```json
{
  "schema": "schemas/expense.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "records": { "read": "all", "write": "claimants" },
  "moves": { "approved": ["approver"], "rejected": ["approver"] }
}
```

A move is an update, and that grant besides where one is named: `"signed-in"` or a list
of roles, as under `"access"`. A listed move its caller may not make is a `401` or a
`403`, as an operation is. A move that is not listed is a `409` before any grant is
asked: which moves there are is in the schema, which is no secret. A word with no grant
asks nothing more than an update does. The roles named count wherever the roles of
`"access"` count, `roles` in `src/app.ts` first of all.

`sync` refuses the keyword, with `resource/moves-unusable` at the field: on a field that
is not a closed set of text, that may be null, whose default is not one of its words or
is missing, that is read-only or filled with who is calling, or that is nested in an
object; a key or a listed word that is not one of the field's words; a word that lists
itself, or lists a word twice; and a second field with the keyword, for now. A value
that is not an object of lists of words is `schema/keyword-unusable`, as for any keyword,
and so is the keyword said of a list's items, of one alternative of several, or of the
schema itself. The record's key cannot be its state either: a closed set of words is
refused as a key first, with `resource/key-unusable`.
It refuses the config's `"moves"`, with `project/moves-unusable` at the word: in a
project with no `"auth"`; on a resource whose schema gives no field moves, or that has no
`update`; for a word that is not one of the field's, or that no move leads to; and for a
grant that asks who is calling where `"access"` opens `update` to `"anyone"`.

Around the routes:

- **The client** answers such a `409` as
  `{ kind: "not_a_move", field, from, moves }` from `update` and from `revise`, with
  `moves` typed as the field's words. It reads the body narrowly: a `409` that is not
  exactly that, for that field, with words of that field, is `{ kind: "conflict" }` as
  before. The generated form says one sentence for it, and saves nothing.
- **The page for one record** makes the moves, with a button for each: below.
- **The OpenAPI document** describes both bodies of the `409` of a replace and of a
  revise, and says in each operation's description that the moves are held.
- **`src/app.ts`** publishes them as `moves`: each resource with a state, the field, the
  word a record starts as, what may follow each word, and the grants. Only where some
  resource has one, so a project with none is the files it was.
- **The project's tests** are made of that table, as they are of `grants` and `records`:
  a create that names another word is refused, from a body and from a file; a record is
  brought to every word one can come to hold, and there every unlisted move is refused
  by `PUT` and by `PATCH` and every listed one made; a move that asks a role is refused
  to a caller an update lets through who lacks it; and a caller a record is not theirs
  to change is answered for a move as for any other write, never with a `409`. A
  resource whose example holds its own key has one record to ask, which is walked as far
  as the moves lead, and the tests say so by name. `scripts/golden-app.mjs` plants seven
  faults in the handlers and requires those cases to fail.
- **GraphQL and the tools for an agent** ask the same handlers. A mutation that changes
  a state (from 0.9.0) is held to the moves as the routes are, and a tool only lists,
  reads and creates.

In the browser, with `--list page` (from 0.8.0):

- **The page for one record makes the moves.** Under the record, `<Name>DetailsPage`
  draws a group named "Move to" with a button for each word the schema lists after the
  one the record holds, labelled as the record shows that word. At a word nothing
  follows there is no group. A press is one `PATCH` of that one field, with the version
  the record was read with as its `If-Match`. While it is under way every button is
  disabled and the one pressed says it is busy, and a second press asks nothing.
- **What came of it is said under the record.** A move that was made shows the record
  as the routes answered it, and says "The expense is now Submitted." in a
  `role="status"`. One that was not is said in a `role="alert"`, and every reply has
  a sentence of its own. A `403` is "You are not permitted to make this move.", and the
  record stays. After any reply but one that says nothing was stored (a `401`, a `403`,
  a `422`, a `413`) the page reads the record again: after a move that was made, after
  a `409` `not_a_move` or a version that is stale (a `409` or a `412`), where the
  record is gone, and where no answer arrived, since the move may have been made. Where
  the record then cannot be read, the page says that and not the move's sentence too.
  A sentence is said while it is so: it is dropped once the record is read in another
  state than the move left it in. An answer that arrives after the address has moved on
  is dropped. Where the button that was pressed is gone afterwards, the keyboard's
  focus is put on the sentence, so it is not lost. A record held without its state,
  where the schema gives the field a default and does not require it, is read as at
  the word a record starts as, as the routes read it.
- **Through the cache**, where the project has `"data"`, a move is one of the writes that
  tell it: the record is asked for again, and every list of the resource is stale.
- **The form does not make a move.** Where the page makes them, the resource's form is
  given the state as a field under `"layout"."given"` is: it draws no control for it,
  takes it in its `given` prop, and sends it with what is typed. The list's page gives
  a new record the word a record starts as and an edit the word the record holds, so
  a save is never a move, and New is still there. A save made before the record's own
  answer has arrived asks for the record first: it is sent under the version the record
  has now, and not at all where the record is no longer as the list's row was. A
  screen of your own that draws the
  form hands it `given` too, and `src/web/resource-map.tsx` lists the field. A form
  written with no page for one record (`formation generate`, or no `--list page`) is as
  it was and offers every word, since nothing else there would make a move.
- **Which buttons are drawn** is the page's optional `may` prop:
  `{ edit, move: (to) => boolean }`, each allowed unless it answers `false`. `edit` is
  whether the viewer may change the record at all, and where `"records"` says whose a
  record is it may be a question asked of the record. A created app fills it in
  `src/web/pages.tsx` from the config: `edit` from the `update` grant and whose the
  record is, as for the list's Edit, and `move` from the grant `"moves"` names for the
  word moved to. It is a courtesy. The routes decide, and a `403` is said on the page
  whatever `may` said.

What this does not do:

- **It holds one field, not the record.** Whoever may update a record may change its
  other fields in any state, so `approved` does not close a record. A rule that does
  is yours to write.
- **A grant is by the word moved to, not by the pair.** Whoever may move a record to
  `draft` may do so from every word that lists it.
- **One field with moves a resource.**
- **A button makes a move and nothing else.** It asks no confirmation, takes no note or
  reason, and sends no other field. It is on the page for one record: a row of the list
  has none, and several records are not moved at once. A word the schema does not know
  has no button. Which buttons are drawn goes by the record as the page read it, so
  one may be there and be refused, which the page then says.
- **A form on its own still offers every word**, as above, and is told which moves
  there are only when the service refuses one.
- **Rust is not there yet.** `"api": "axum"` refuses a resource whose schema lists moves,
  with `emit/capability-unsupported`, until the Rust output holds them.

The split that keeps this from rotting the way scaffolds do: a **template** holds only what
is decided once (layout, toolchain, the entry point that listens) and contains no resource,
route or table. Everything that follows from a schema is **generated**, in a new project
exactly as in an existing one, so it is tested once and regenerable forever.

A template is configured by layers, not by conditionals. It is a base, plus one folder per
choice of each option it leaves open, and a project is the base with the chosen folders
laid over it. So every file in a template is a whole, ordinary file, and each choice is a
golden project of its own. Choosing Express or Fastify instead of Hono swaps one template
file (`src/listen.ts`, which puts the app on a port) and its dependencies; the entry point,
the migration runner and the tests are the same file for all three. Two files are put
together and not swapped: `package.json` is merged key by key, and a README may mark
places by name that a choice's layer fills, so that a way of signing in says what it has
to say in the README without carrying a copy of the rest
([TEMPLATES.md](./packages/project/TEMPLATES.md#a-readme-a-choice-adds-to)).

| Template                | What it is                                                                                | Status    |
| ----------------------- | ----------------------------------------------------------------------------------------- | --------- |
| `service`               | an HTTP API on Hono, Express or Fastify (`--api`) and Postgres, with an embedded database | available |
| `rust-service`          | the same API as a Rust crate, on axum and Postgres, in memory until it is given one       | available |
| `spring-service`        | the same API in Java, on Spring Boot and Postgres, built with Gradle (from 0.9.0)         | available |
| `fullstack`             | the service, and a React app in front of it: a page for every resource, on Vite and MUI   | available |
| `rust-fullstack`        | the Rust service, and that React app in front of it, in a package of its own (`web/`)     | available |
| `rust-fullstack-single` | the Rust service and that React app as one container: the service serves the built app    | available |

`fullstack` is not a second copy of the service. It is laid over it: a project created from
it is the `service` template's files for the same choices, with the web app's on top, so
the two cannot drift apart in the half they share. The app is kept the same way, as parts
a template is put together from, so that a service in another language can be given the
same app. What it adds is a
[Vite](https://vite.dev) app under `src/web/`: a bar, a navigation tab for each resource's
page, the page the address names (the browser's own history, no router library), a
screen for when the app stops, and a test that draws all of it against the service
itself. `npm run dev` starts both halves, and the app asks the service under `/api` on
its own origin, so there is no CORS to configure.

Deployed, it is the same shape: one origin, with the service behind `/api`. The project's
one image is started three ways (the server, the migrations, and what serves the app),
and `src/front.ts` is the third: a few hundred lines on Node's own modules and nothing
else, since it is the part the internet reaches first. It serves the built app from a
list read once at start, so nothing a request names is looked up on the disk; hands
`/api` to the service, which then needs no address a browser can reach; and sends the
page with a Content-Security-Policy that has no `unsafe-inline` in it (MUI's styles are
let in by a number made for each answer). A write that a browser says a page of another
site had it send is answered `403` there and never handed on (Who may call it, above). What it hands the service is a short list of
headers and no other: what says what a body is, the version a save names (`If-Match`,
without which a save through the app would go over whatever is there), what says who is
calling in that project
(a token's header, or the headers the service is told a proxy writes of a certificate,
read from the service's own settings), and what a deployment adds in
`API_FORWARD_HEADERS`. Each of those goes on as it arrived, a header sent twice as two,
since the service decides who is calling from them, and a request with too many lines to
be sure of is refused there.
What the app has to be told where it runs, such as where to sign in, is written into the
page as it is served, from that process's own settings, so one image is deployed in more
than one place. `compose.yaml` runs it beside the server, and
`deploy/kubernetes/base/web.yaml` is it on a cluster, under the same restrictions as the
server's pods. The overlays and the Terraform are the service template's own files,
unchanged: they find the app by the project's label. A way in from outside leads to the
app's Service and nothing else. On AWS it is there to be turned on (below), and anywhere
else it is still the project's to add.

CI takes a created whole app down the same road as a created service
(`pnpm clean-room --template fullstack`): installed from what would be published, tested,
built into its image, brought up with its compose file and asked through what serves the
app, then deployed to a cluster that enforces network policy. There the app's own pods
are asked for the page and for a list under `/api`, which crosses to the server over the
one path the policies in `web.yaml` open. Nothing there asks from outside the cluster
through a gateway, since the project has none.

Two more journeys walk the whole app created with each way of signing in
(`pnpm clean-room --template fullstack --auth client-certificate` and
`--auth oidc`, in the jobs `clean-room-fullstack-certificate` and
`clean-room-fullstack-oidc`). They hold it to what the journeys for the Rust whole app
created those ways hold that one to (below), by the same code: told nothing its server
stops, under `npm start` and as the image; told who to believe, every request is
somebody's, and it is asked who a caller is at each place it runs, in compose through
what serves the app as well; for tokens, beside a stand-in for a provider, in compose once
more behind an authority of the provider's own, and on the cluster first refused as it
was created. The service created with `--auth` is walked the same way, less what is the
app's (`pnpm clean-room --template service --auth client-certificate` and `--auth oidc`,
in the jobs `clean-room-certificate` and `clean-room-oidc`): it has no page, and a
request from outside arrives at the service itself, which is where it is asked who is
calling. It is the service on Hono, which is what `--auth` alone creates. Who a caller is
is the same file under Express and Fastify, and so is everything that deploys it.

With `--auth oidc` the app signs somebody in, and nothing about it assumes how they prove
who they are: that is the identity provider's business (a password, a second factor, a
certificate on a card). `src/web/session.ts` is the app's half, the authorization code
flow with PKCE as a public client. The token is kept in memory only, so a reload asks the
provider again, without a click. The viewer's subject and roles are not read out of the
token: the app asks the service (`/whoami`) and shows a page or a button only to a viewer
the service's own rule lets through. A request answered 401 on any page sends the app back
to asking the viewer to sign in. `npm run dev` starts a provider to develop against beside
the two halves (`dev/identity.ts`): it asks for no password, offers the roles the
project's rules name, listens on the developer's machine only and sends a browser back
only there, so trying the app as each kind of user needs no Keycloak installed. Set
`OIDC_ISSUER` and it is not started, and both halves use the real one. With `--auth none`,
which is the default, nobody signs in and none of this is in the project.

`fullstack` takes every `--api` the service does, and nothing of the app differs between
them. [`examples/golden-app-fullstack`](./examples/golden-app-fullstack) and the ones
beside it are its committed output on Hono.
[`examples/golden-app-fullstack-express`](./examples/golden-app-fullstack-express) is it on
Express with `--auth oidc`, and
[`examples/golden-app-fullstack-fastify`](./examples/golden-app-fullstack-fastify) is it on
Fastify with `--auth client-certificate`. CI recreates each, typechecks, tests and builds
it, and goes through its pages in Chromium. It also creates each of those two APIs with
`--auth none`, and typechecks, tests and builds that. The clean-room journeys above are on
Hono alone.

A language is a template of its own and not a layer of another: nothing of a Node
project (its manifest, its compiler settings, its entry point) is a file a Rust crate
has. `rust-service` writes a crate: `Cargo.toml`, `src/main.rs` (serve, `migrate`,
`health`), a migration runner with the rules the TypeScript one has, tests that take every
resource through its life in memory and on Postgres, a two-stage `Dockerfile`, a
`compose.yaml` and a CI workflow. `formation sync` and `formation add` keep it in step as
they do a TypeScript project, writing `src/app.rs` and `src/resources/mod.rs` beside the
resources and the next migration when a table changes. It describes itself at
`/openapi.json` as a TypeScript project does, under its crate's name and version.
[`examples/golden-app-axum`](./examples/golden-app-axum) is its committed output: CI
recreates it, lints and tests it, runs the program in memory and on a Postgres server
across a restart, a pending migration and a failed one, and from outside the workspace
builds and runs its image and its compose file.

`spring-service` (from 0.9.0) is the same service in Java 17, on Spring Boot 4.2, built with
the Gradle Wrapper. Its resources answer as the other two languages' do, over plain SQL through
Spring's `JdbcClient`, and Liquibase runs the migrations formation writes:

```bash
formation create my-api --template spring-service --java-package com.example.shop
cd my-api && ./gradlew check && ./gradlew bootRun     # http://localhost:8080
```

It needs a JDK, 17 or newer, and no npm install. `--java-package` is the package of its
classes; left out, it is the project's name with each hyphen as an underscore. `./gradlew check`
runs the generated tests and fails where fewer than 80% of the lines or of the branches are
covered, which a created project passes with no test of its owner's. The JaCoCo XML report
SonarQube reads is `build/reports/jacoco/test/jacocoTestReport.xml`. The Java release is
`javaRelease` in `gradle.properties`: 17, 21 or 25. With no `DATABASE_URL` it keeps its
records in memory and says so, and `DATABASE_PASSWORD_FILE` names a file the password is read
from. [`examples/golden-app-spring`](./examples/golden-app-spring) is its committed output: CI
recreates it, builds it on Java 17, 21 and 25, runs it in memory and on a Postgres server, and
puts faults into it that its own tests have to notice.

`--graphql graph` has it answer GraphQL too, at `POST /graphql`, and `--graphql subgraph` as
a federated subgraph ([GraphQL from a service in Java](#graphql-from-a-service-in-java)).

`--auth oidc` and `--auth client-certificate` create one that authenticates its callers, by a
bearer token or by what a proxy says of a client certificate ([Who may call it](#who-may-call-it)).
With `"auth"` left out of the config, the rules are asked of a bean of the project's own
(`Identify`), and until there is one a route that is not open to anyone answers 401.

It is deployed as an image (from 0.9.0). The `Dockerfile` builds it with Amazon Corretto 17,
through the project's own Gradle Wrapper and lock files, and what runs is a user that is not root
on a Java with no compiler. `compose.yaml` puts it beside a Postgres, with the migrations as a
step of their own, `deploy/kubernetes` has the base and the overlay for a cluster of your own that
the other templates have, and a CI workflow checks it and builds the image. `GET /health` says the
process is up. `GET /health/ready`, which the other two languages do not have, asks the database
too, and is 503 while it is away or while the service is stopping. Told to stop, it answers the
requests in flight, for 30 seconds at the most, before it closes its connections to the database.
Clean-room journeys walk the image and the compose file for each `--auth`
(`pnpm clean-room:java`). The Kubernetes files are built and read there, and have not been applied
to a cluster yet.

It has less than the other templates so far. It has no Terraform and no overlay for AWS. It refuses
by name, before a file is written, a web app or a typed client, tools, CSV, a followed list, a
state with moves, a field only the app can fill, and any database but Postgres. `formation adopt` and `formation resource` do not write Java.

`rust-fullstack` is that crate with the app in front of it, and is put together the way
`fullstack` is: the `rust-service` template's files, with the same parts laid over them.
The crate keeps the project's root, so the app and what serves it are placed in a package
of their own, `web/`, with a manifest that names only packages the TypeScript whole app
installs, and the project's config has `sync` and `add` write each resource's web side
in there. `npm run dev`, in `web/`, starts both halves (the service with `cargo run`).
The app's tests start no stand-in: they run the program `cargo build` left, in memory on
a port of its own, and say to build it where it is missing, so a schema that changes is
a change both halves are tested against. Deployed, it is two images where the TypeScript
whole app is one started two ways: the crate's, and one built from `web/Dockerfile` that
holds the built app and the Node program that serves it. `compose.yaml` runs both, the
base on a cluster has both, each overlay names both (on AWS in the one registry
Terraform makes, told apart by tag), and the way in leads to the app as it does for
`fullstack`. It is created with each way of signing in the Rust service has, as
`fullstack` is with each the TypeScript one has: `--auth oidc` and
`--auth client-certificate` take the service's half and the parts' and add the
template's own, which is tests of the app that sign somebody in at the built program
(with a token from the provider the project develops against, or with the header a
proxy would send, through what serves the app), and what the two containers are told.
[`examples/golden-app-axum-fullstack`](./examples/golden-app-axum-fullstack) is its
committed output, with
[`-oidc`](./examples/golden-app-axum-fullstack-oidc) and
[`-client-certificate`](./examples/golden-app-axum-fullstack-client-certificate) beside
it for the two ways of signing in, and `pnpm golden:app:rust` recreates each, lints,
tests and builds the crate, typechecks, tests and builds the app against that build, and
runs the two together as they are deployed.

CI takes a created one down the road a created Rust service goes
(`pnpm clean-room:rust --template rust-fullstack`, in a job of its own,
`clean-room-rust-fullstack`). It is installed from what would be published. The crate is
linted, tested and built with the runner's Rust, and the app is installed, typechecked,
tested against that build and built, in `web/`. Both images are built and each is run
alone: the app's has to hold the built app and nothing it was made with. It is brought up
with its compose file, where a record goes in through what serves the app and is found in
the service asked directly. Then both images are deployed to a cluster that enforces
network policy, with the lines the project's own overlay gives. There the app's own pods
are asked for the page and for a list under `/api`, after every deploy; a second version
of both images is deployed over the first by changing both tags, and the first again over
the second, while the servers are asked from outside without a break; and the overlays
for AWS are built, read for where the way in leads, and applied with a stand-in for what
Terraform makes. Two things that walk is not. What it counts while pods are replaced is
the servers' answers, and not the app's. And nothing in it is AWS: this template has not
been applied there, and `scripts/prove-aws.mjs`, which builds and pushes one image, stops
when it is asked for a project of two.

A second journey walks the one created with `--auth client-certificate`
(`pnpm clean-room:rust --template rust-fullstack --auth client-certificate`, in the job
`clean-room-rust-fullstack-certificate`). Told nothing, its server stops and says which
setting it lacks, under cargo and as the image. Told which headers to believe, it is
asked who a caller is at each place it runs, with the lines its README gives for trying
it, and in compose through what serves the app as well, which is where a proxy's request
arrives: what the proxy wrote has to reach the server as it was sent, under the names
both containers are told from the one shell, and a caller who sent none has to stay
nobody on the way. On the cluster the `#` is taken off the made-up
names the project's overlay offers, as its README says to, the app's own pods are asked
for a list as somebody, and every request of the deploys that follow is somebody's.
Its overlay with a way in is then applied on that cluster, since under the overlay for AWS alone its servers are told nothing and stop. A `door.env` in place of Terraform's says certificates are checked, and a stand-in for the load balancer stands in front (`scripts/balancer-stand-in.mjs`): it asks each caller for a certificate, refuses the connection of one with none or with another organisation's, and names the rest in the two headers a load balancer that verifies writes, as AWS documents them, over whatever the caller sent under those names. A caller with a good certificate is the subject in it, whatever name they write, and one under an authority the stand-in trusts and the project does not list is nobody. Then the check is turned off and on again by the three lines the README gives, the first (`terraform apply`) stood in for, and nobody is taken for the name they write between any two of them. A pod that serves the app is asked for a list with those two headers.

A third walks the one created with `--auth oidc`
(`pnpm clean-room:rust --template rust-fullstack --auth oidc`, in the job
`clean-room-rust-fullstack-oidc`), beside a stand-in for a provider: a provider's keys,
served where the server can fetch them, and tokens signed with them. Told nothing its
server stops, and so does its image told of keys in the next container and not that they
come unencrypted. Told both, it takes a caller for whoever a token names that the
stand-in's key signed, and for nobody with any other, asked directly and through what
serves the app. In compose it is then brought up beside a provider as one inside an
organisation is, the same keys over HTTPS under a certificate an authority made for the
run signed: a good token has to be answered `500` until the project is told that
authority, be believed once it is, and be answered `500` with another authority in the
file. Two programs are told of the one provider in this project, the server
and what serves the app, so in compose the page has to name the provider and the app's
name there, under a policy that lets the app reach the provider, and on the cluster a
pod that serves the app has to send a page naming the provider the servers were told.
There the project is first applied as it was created, which has to fail, and then what
its files leave to whoever deploys it is filled in and every request carries a token.
Its overlay for AWS is then applied on that cluster, as the open project's is. Terraform
makes no provider, so which one is said in a file of the project's own
(`deploy/kubernetes/aws/identity.yaml`), which has to make nothing as created and is
filled in for the stand-in: a record is written with a token, and the same record is
refused to a request with none. Nobody signs in through a browser in that journey.

`rust-fullstack-single` is the same crate and the same app as one container, for where
one image and no Node at run time is what is wanted. It is the `rust-service` template
with the app's part placed in `web/`, and neither of the parts that are the Node
program: what serves the built app is the service itself, in a module of the crate that
is the template's own (`src/web.rs`). Told where the built app is (`WEB_ROOT`, which the
image sets), the program has the app at the root and its API under `/api`, with the
prefix taken off before a route sees a request; told nothing, which is `cargo run` and
every test, it is the `rust-service` program to the byte. To a browser it behaves as
the pair does: the built app read once when it starts and nothing a request names
looked up on the disk, the page for a path that is no file and 404 for a file that is
missing, a Content-Security-Policy with a number of the answer's own and no
`unsafe-inline`, the same headers beside it, and what the app is told written into the
page. What the Node program does about the header lines it hands on has no equal here,
since nothing is handed on. It adds no crate and no package: the number is a `uuid`,
and compression is a gzip copy `npm run build` writes beside each built file, with
Node's own `zlib`, which the program sends to a browser that reads gzip. One
`Dockerfile` builds the app on Node and the crate on Rust and ends with the program, its
migrations and the built app, as a user that is not root. `compose.yaml` is the
database, the migrations and that one container, and everything under `deploy/` is the
Rust service's, file for file. It is created with open routes or, with `--auth oidc`, to
check tokens: the app is then told where to sign in by the program that serves it, from
the same `OIDC_ISSUER` the service takes tokens by, read once in the one process
(`src/told.rs`), and the page's policy lets the app reach that provider. With
`--auth client-certificate` it goes by what a proxy in front says of a caller's
certificate: the proxy is then in front of the page and the API both, since one program
answers for both, and the app asks under `/api` who is looking.
[`examples/golden-app-axum-single`](./examples/golden-app-axum-single),
[`-single-oidc`](./examples/golden-app-axum-single-oidc) and
[`-single-client-certificate`](./examples/golden-app-axum-single-client-certificate) are its
committed output, and `pnpm golden:app:rust` recreates them, puts both halves of each
through the checks the project with an app in front is put through, and then starts the
program told where the built app is and asks it as the whole site: with a stand-in for a
provider beside the second, where a token for calling the service is somebody under
`/api` and the ID token signed beside it is nobody, and of the third with header lines
written as a proxy writes them, where one line of each is somebody and two of one are
nobody. A clean-room journey walks the first
(`pnpm clean-room:rust --template rust-fullstack-single`, in a job of its own,
`clean-room-rust-single`). It is installed from what would be published, and its app is
typechecked, tested and built. Its one image is run alone and with its compose file, and
then deployed to a cluster as the Rust service's is, with every request for a record
made under `/api`. The page and the script it names are asked of the image, of compose
and of the Service, and the page again after each deploy that follows. A second journey
walks the third
(`pnpm clean-room:rust --template rust-fullstack-single --auth client-certificate`, in the
job `clean-room-rust-single-certificate`): told nothing, its program stops and says which
setting it lacks, under cargo and as the image, and told which headers to believe it is
asked who a caller is at each place it runs, with the lines its README gives for trying
it. On the cluster the project's overlay for a cluster of one's own tells its servers
nothing as created, and offers made-up names behind a `#`: the journey holds it to the
first, takes the `#` off as the project's README says to, and every request of the
deploys that follow is somebody's, the check that nothing reaches the servers unless a
policy lets it among them. Its overlay with a way in is then applied on that cluster, since under the overlay for AWS alone its servers are told nothing and stop. A `door.env` in place of Terraform's says certificates are checked, and every request there goes through the stand-in for the load balancer, as for the whole app above, with the change of what it checks walked the same way. A
third journey walks the second
(`--auth oidc`, in the job `clean-room-rust-single-oidc`), beside a stand-in for a
provider: a provider's keys, served where the program can fetch them, and tokens signed
with them. Told nothing its program stops, and so does its image told of keys in the
next container and not that they come unencrypted. Told both, it takes a caller for
whoever a token names that the stand-in's key signed, and for nobody with one another
key signed, one meant for another service, one from another provider, or one that has
expired. On the cluster the project is first applied as it was created, which has to
fail: the one policy that lets its servers out holds no address until somebody says
where the provider is. The journey then fills in what the project's files leave to
whoever deploys it, and every request of the deploys that follow carries a token. Its
overlay for AWS is then applied on that cluster, with the file that says which provider
(`deploy/kubernetes/aws/identity.yaml`) filled in for the stand-in. None of the three
has been applied to AWS, and each README says so.

A template can also be a directory of your own, given as a path:
`formation create my-api --template ./templates/api`. It is a `formation.template.json`
(a label, the config its projects start with, the options it leaves open) beside a `base`
directory and a directory per choice. The templates above are that and nothing more:
copied out of the package, each creates the same project, file for file. Nothing in a
template is run when a project is created from it, so its starter schemas have to be
documents, and links, files that are not text and paths that leave the project are
refused by name. `formation check-template ./templates/api` checks one before anybody
creates from it: every combination of its options is put together and generated from,
and each project is read for a file imported and not there, a package imported and not
listed, a name taken from a generated file that does not export it, and a variable
formation does not have. From 0.8.0 it formats every file as `create` does too, and names
one that does not parse. It writes nothing and runs nothing of the template.
[TEMPLATES.md](./packages/project/TEMPLATES.md) is the guide to writing one, and ships in
the `@formationjs/project` package so that it is wherever the CLI is.

[`examples/golden-app`](./examples/golden-app),
[`examples/golden-app-express`](./examples/golden-app-express),
[`examples/golden-app-fastify`](./examples/golden-app-fastify) and
[`examples/golden-app-oidc`](./examples/golden-app-oidc) are the committed output of
`formation create`, one per choice the template offers. CI recreates each, typechecks it,
runs its tests on memory and on Postgres, bundles it, starts the bundle as a real process
and talks to it over HTTP, including across a restart and across a pending migration. The
last of them asks who is calling, and its bundle is started beside a stand-in identity
provider: it has to fetch that provider's keys over HTTP, let in a token they signed, and
answer `401` to one that is unsigned by them, expired, or meant for somebody else. CI also
turns the asking on in each of the other three and off in that one, and checks that each
still compiles and passes.

A created project also has what it takes to run somewhere else: a `Dockerfile`, a
`compose.yaml` that puts the image beside a real Postgres and applies migrations as a step
of their own, and a CI workflow for GitHub. `docker compose up --build` is the whole of
it. CI builds that image from a created project, brings it up with its compose file, and
writes every resource through it on a Postgres server.

A project is created once, and a fix to its template reaches it afterwards all the same:

```bash
npx @formationjs/cli@latest upgrade --dry-run    # what would change, and what would not
npx @formationjs/cli@latest upgrade --diff       # and the lines of it
npx @formationjs/cli@latest upgrade
```

`--diff` is a dry run that shows its work, on every command that writes over files
(`generate`, `resource`, `add`, `sync`, `adopt`, `schemas`, `upgrade`): under the list of files,
what each one would lose and gain, as `diff -u` writes it. SQL comes first, and a new
file of it (a migration) is shown whole, since that is what will run against a database
and cannot be taken back; any other new file is only named. With `--json` the same lines
are each file's `diff`. With `--force` it shows what forcing would discard of a file
somebody edited, before anything is discarded.

`upgrade` carries the template as that version has it into the project, and then syncs. A
file nobody edited is replaced. One edited here and changed there is merged, a
`package.json` by name and any other by line. Where one line changed on both sides the file
is left as it was, with the template's version in `.formation/upgrade/` beside it. Carry
over what is wanted and delete that copy. While the copy is there every upgrade says so
again. Once it is gone the conflict is settled (from 0.8.0): the run is quiet about the file
until the template changes it, and the next merge starts from the text you were shown.
Gone means deleted, in this checkout or in a commit (from 0.8.1). To have it settled in
every clone too, run the upgrade once more after deleting the copy and commit what it
writes. Where nothing says the copy was deleted, as in a clone of a project that never
committed it, the conflict is open: the run puts the copy back and says so. What the
project deleted stays deleted, and a file it would merge has to be committed first, so
that what it did can be read (`git diff`) and undone. Merging needs the text formation
first wrote. It is looked for in the project's own git history, and where it was never
committed the run says how to make it again with the version that wrote it
(`--from`). A project created before 0.4 has
no record of its template: say it once, `--template fullstack`. One created from a template
of your own is told where that is each time, `--template ../templates/api`, since only the
template's label is on record (from 0.8.0). Also from 0.8.0, another template than the one on
record is refused unless `--change-template` says it is meant, and a schema that
`formation.config.json` lists is kept where the template no longer has it.

Nothing is fetched, and the programs an upgrade runs are git and, where there is Rust,
`rustfmt`. Its sync also runs the modules it reads: a Zod schema with what it imports, and a
Prettier configuration that is one. Neither is run as the same upgrade changed it. A schema
stays as it was, with the template's version in `.formation/upgrade/` (from 0.8.1), and a
Prettier configuration is gone by from the next run on. Only a file that a schema imports is
run as the upgrade left it.

The run says of each file what became of it (merged with the template's changes, already
as the template has it, left as it was) and names every line of `package.json` it changed,
with what it was and what it is. The range the project has for `@formationjs/cli` is the
project's: it stays unless `--cli` says another, and the run says so when that range
leaves out the version you are upgrading with. What a merged file was merged from, and
the text of each copy put beside a file, is kept in `.formation/merged-from.json`, and the
next upgrade needs it. Commit it, with
`.formation/manifest.json`, and with any copy in `.formation/upgrade/` you have not dealt
with yet.

What a created project is made of is fetched from three places, and each is named once,
where a build can say otherwise: the image it starts from (`--build-arg NODE_IMAGE=...`,
or the two a Rust service has), its packages (a `.npmrc`, which the image's build reads)
and the Postgres beside it (`POSTGRES_IMAGE`, or the overlay's `images:`). That is for a
place that may not pull from Docker Hub or the public registry, or that builds only on
what it has approved. Each image a project is built on is named by its tag and its digest
(`node:26-slim@sha256:...`), so a build is on the image that was looked at and not on
whatever the tag has been pointed at since. The project's README says how to move one to
a newer image, and how to build on a hardened one from an approved registry, by its
digest there. Here, `pnpm check:images` asks whether each digest in the templates is
still the one its tag names, and CI asks it once a week. The Postgres beside a project is
named by its tag alone: it is for a developer's machine and for tests, and is no part of
what is deployed. A Node project also has `npm run sbom`, which writes every
installed package with its version, where it was fetched from, its checksum and its
licence, as CycloneDX. Its CI workflow keeps one with every run, and CI here checks the
list a created project writes. It stops at npm: what the base image holds is not in it,
and a Rust project writes none, since Cargo has no command for it.

What a created service and its database send each other is encrypted whenever the
database can do it, with nothing to configure, in both languages: `DATABASE_URL` is read
as Postgres's own tools read it, and with no `sslmode` that is TLS if the server offers
it. The key exchange is post-quantum by default where both ends can (X25519MLKEM768, a
classical exchange and ML-KEM together): Node 22.20 or newer and the Rust crate as it is
built both offer it, and the `compose.yaml` a project is created with has its database
accept that exchange and no other. PostgreSQL does not accept it unless told to, so
against a database set up some other way the exchange is whatever that database allows,
and the TypeScript server's first line says which it was. All of it is the project's to
change: the URL, the database's `ssl_groups`, one feature in `Cargo.toml`, a few lines in
`src/database.ts`. CI holds it: the database in that compose stack turns away a classical
exchange, and reports every connection the API holds as TLS. A created service still
answers plain HTTP itself, behind whatever terminates TLS where it is deployed.

A created project can also be put on Kubernetes as it is. `deploy/kubernetes/base` is two
servers behind a Service and the migrations as a Job, with pods that run as a user who is
not root on a file system they cannot write to, and that may talk to nothing they have
not been let to: the base shuts every pod of the project's in, both ways, and each thing
one needs (the cluster's DNS, the database, the identity provider where callers are
asked who they are, the app's pods to the server's) is let by a policy of its own beside
what needs it. Nothing lets a request in: what is put in front names itself, in the
overlay that adds it. `deploy/kubernetes/local` is an overlay
for a cluster on your own machine, with a Postgres. A deploy is four `kubectl` lines,
written at the top of that overlay. CI runs them: it starts a real cluster (k3s, in a
container), deploys a project created from the packed CLI in each language, writes
through the Service, replaces every pod, the database's included, and finds what it wrote
still there. It checks that the policies are enforced and not only written down: the
servers answer from outside the cluster while a policy lets that in and stop when it is
taken away, and the database answers a pod labelled as the project's migrations and
leaves one with no label of the project's unanswered. It also deploys over them, which replaces the servers one at a time, while it
asks them from outside the cluster without a break, on new connections and on kept ones,
and no request may go unanswered. The first time that was asked, every rollout refused
some: a pod is told to stop at the moment the cluster starts telling whatever sends it
requests, and they keep arriving until that has got round. So a server on a cluster goes
on answering for `DRAIN_SECONDS` after it is told to stop, asking each client to close
its connection, and only then stops. What CI deploys while it asks is a second version
of the project: a field added to a schema, the migration `formation sync` writes for it,
the image built again, and the same four lines with the overlay's tag changed. The Job
applies the migration, the pods of the new image wait for it, and the pods of the old one
answer meanwhile on a table that has changed under them. A second version that removes a
column the first still reads fails that check, as it should, and a created project's
README says to take a column away in two deploys. Then CI goes back: the first version is
deployed again over the second, asked the same way, on the tables the second migrated. It
has to start and say which migration it does not hold, read and replace a record the
second version made, and leave what the second version stored where it was. Last, both
servers are evicted, which is what a machine being emptied does to them and what a cluster
that replaces its own machines does as a matter of course. A created project has a
PodDisruptionBudget for that: the second eviction is refused until the first server's
replacement is ready, and CI checks that it is.

And on AWS. `deploy/terraform/aws` is Terraform for a network, a cluster (EKS in Auto
Mode), a Postgres (RDS) and a registry (ECR), and `deploy/kubernetes/aws` is the overlay
that puts the same base on them. The database there takes TLS 1.3 with the post-quantum
key exchange and nothing else, and the service checks its certificate. The overlay turns
on enforcement of the project's policies, which EKS leaves off, and lets the service out
to the addresses of the network Terraform made and no further to find that database. Terraform for a
cloud cannot be applied in CI, so CI checks what it can: the project's Terraform passes
its own tests against providers that make nothing, and the overlay is deployed on the CI
cluster with a stand-in for each thing Terraform would have made, including a database
that is refused when it answers under a name its certificate is not for. The apply itself
is `pnpm prove:aws`, run by a person signed in to an account.

It was first run whole in `us-east-1`, on a project created with
`--template rust-service`, by a role allowed little more than the apply needs. Applied, a
second plan found nothing to do, the image was pushed and the overlay deployed, and 13 of
13 things asked of the cluster, the service and the database held: two servers ready, no
machine with a public address, a record written and still there when every pod had been
replaced, and a database that turned away a client offering a classical key exchange, and
one asking for no TLS. Then it was destroyed, and AWS asked what was left: nothing.

Getting there found two faults in what formation generated, both fixed: the cluster
answered its own maker "Unauthorized", and no plan after the first was empty. The run
before it had stopped at the cluster, for a permission the role did not hold, which a
created project's README now names. What had not been applied then: a project of the
TypeScript templates and an app, which have been since (below), and anything in
GovCloud, which has not.

Given a domain, the same Terraform makes a way in from outside the cluster: a load
balancer that ends TLS (1.3, or 1.2 with forward secrecy, and the post-quantum key
exchange for a client that can do it), a certificate for the name, and
`deploy/kubernetes/aws-door`, the overlay that binds the pods to it and lets it in by the
addresses it sends from and nothing else. Named the authorities that sign callers'
certificates, the load balancer asks every caller for one and refuses a connection
without, which makes it the proxy a `--auth client-certificate` project stands behind.
The name of the header it writes a caller in reaches the server from Terraform alone, and
is empty while nothing checks certificates, on which the server does not start: a load
balancer that asks nobody passes on whatever a caller wrote there. Revocation is by the
lists the load balancer is handed, not by asking the authority, so it is as current as
the last apply. CI holds what Terraform's tests can and builds the overlay.

The way in was applied in that same run, in front of a `rust-service` project that goes
by a certificate, with an authority and certificates made for the purpose. With no
authorities named the servers did not start. With them named, a caller with no
certificate, a revoked one, an expired one, and one from an authority nobody named were
each refused while the connection was made, and a caller with a good one was told their
certificate's subject, and was told it again when they sent the header themselves with
somebody else's name in it. AWS does not document that last one, so it is what was seen
and not a promise: the project's README has the request that finds out. Not applied: a
certificate AWS issues and a name pointed at the load balancer, the FIPS policy, and
GovCloud.

That was done by hand. It is now a stage of `pnpm prove:aws` (`door`), which makes the
authority and the certificates, swaps in the project that goes by a certificate, and asks
all of the above again. It was first run against AWS on a stack `up`, `deploy` and
`check` had just made and asked (13 of 13 again). 42 of 42 held: everything in the
paragraph above, and with it that nothing answers on port 80, that the record of who
changed what names the caller the certificate does, that TLS 1.1 is refused, and that a
pod which is not the project's cannot reach a server to tell it who is calling. The stage
took under seven minutes on a stack that was up. Then all of it was destroyed, and AWS
asked what was left: nothing.

And it has been run on an app: `pnpm prove:aws --template fullstack`, the same stages on
a project of the `fullstack` template, which is the TypeScript service with a React app
in front of it. There the load balancer sends to the pods that serve the app, which hand
`/api` on to the service, and the service lets in nothing but them. Every stage held (9,
8, 16 and 45 things asked). Beyond what a service alone had shown: a caller with a good certificate
was served the app's page and told by `/api/whoami` who they are, whatever name they
sent in the header; a pod that is not the project's could reach neither tier; and the
TypeScript service said itself that its connection to the database was made with the
post-quantum key exchange, which the Rust one has no way to say. Then it was destroyed,
and AWS asked what was left: nothing.

One thing about that run is not as a user would have it. A TypeScript project installs
`@formationjs/cli`, and nothing of this repository's is published yet, so the image could
not be built from the project as it stood: the first attempt stopped there. The script
packs the packages and builds from a copy of the project that names them, with one line
more before each install in its Dockerfile, as the clean-room suite does for the same
reason. Every other line of the image was the project's. (`pnpm local-packages`, below,
does the same to a project you keep.)

Since those runs, what a project is deployed with has been made to say more and assume
less, and **none of what follows was applied to AWS until 10 December 2026** (below).
Everything of a project's is
in a namespace of its own, which holds its pods to the `restricted` Pod Security
Standard, and every container says what it is promised and a ceiling on its memory. Names
are looked up at the cluster's DNS and nowhere else (on AWS, at the one address AWS says
a cluster in Auto Mode answers them), and a server that checks tokens is let out to its
provider's addresses and not
to anywhere. Those are the project's to say, and until they are said a cluster refuses
that one policy and the apply fails. Terraform has no answer of its own for where a
deployment is or who may reach its cluster, and none for who may reach the way in: each
is said, or nothing is planned.
The cluster's control plane, the network, the database and the load balancer each write
down what is asked of them, kept a year. When whether the load balancer checks
certificates changes, the listener and the target group are replaced and every pod is
marked with what it was started for, so that a server which believes a header is never
behind a load balancer that has stopped vouching for it. And every action a workflow
runs, a created project's and this repository's, is named by its commit: to move one,
ask for the commit of the release's tag (`git ls-remote <the action's repository>
'refs/tags/<release>*'`) and change the commit and the comment beside it together.

What holds that here is what can be held with no account. The rules a built overlay has
to meet are in `scripts/overlay-rules.mjs`, tried one fault at a time by its own tests,
and run by the clean-room jobs over what a created project really builds, on a cluster
that enforces the standard. The project's Terraform tests hold what a plan works out.
`pnpm prove:aws` has been rewritten to ask each of them of AWS, and was run whole on 10
December 2026 (below): it now takes `--from`, who may reach what it makes, and without
one uses this machine's address as AWS sees it.

Six things only an apply can show, and a created project's README names each where it
describes the way in: that the load balancer's logs are delivered (the bucket lets in
what delivers them under both of the names AWS has for it, and which one a region uses
has not been seen); that S3 takes that bucket's policy wherever it is applied, since it
names a service S3 may not know everywhere; that RDS takes `log_connections` the way
PostgreSQL 18 spells it; that the network's log is written at all by a role that may do
nothing else; that names resolve on a cluster in Auto Mode, where the rule is the one
address AWS documents, which is AWS's arrangement and held on 10 December 2026; and the
order things are replaced in when the check of certificates is turned off. The README
says of each what that run showed.

Newer again, and **not applied to AWS until 10 December 2026** either: what a deployment
keeps is encrypted with
a key in KMS that is the account's own, made by the same Terraform, its key material
replaced every year. Under it are the database with its backups and snapshots, what the
cluster's API stores, the registry's images, the three log groups in CloudWatch, and the
bucket callers' authorities are read from. It is one key for a deployment, and its
policy is less than the one AWS writes when none is given: IAM says who may run it, it
is used only through the services that keep that data, and CloudWatch Logs may use it
for the deployment's own log groups alone. A program that holds its keys somewhere else
names one (`key_arn`), and then none is made. The load balancer's logs stay under keys S3
holds, because a load balancer writes its logs to no other kind of bucket. KMS deletes no
key at once: it waits seven days after the destroy of a deployment declared disposable,
and thirty for a key deleted any other way, and what was under the key cannot be read
from the moment it is asked. A created project's README says that before it says how to
destroy, and says how the key is kept. It also says what becomes of a deployment that
was applied before it had a key, which applying again does not bring under one: the
database and the registry would be replaced, so the plan is to be read and not agreed
to. What holds all of it is the project's Terraform tests, which show what a plan asks
for and not that AWS agrees, and the policy in particular is narrower than the examples
on AWS's pages. `pnpm prove:aws` now asks AWS what each thing is encrypted with, and
expects a key waiting to be deleted among what a destroyed stack leaves. On 10 December
2026 it found each thing under the key, and the key waiting.

Newest, and **not applied to AWS until 10 December 2026** either: nobody is handed the
database's password.
RDS makes it, keeps it in Secrets Manager under the deployment's key and changes it every
seven days, so it is not in Terraform's state, not in an output and not in a Secret
somebody made by hand, which is where it was. The pods that sign in to the database, the
server and the migration, mount it as a file: the Secrets Store CSI driver with AWS's
provider, installed by the same Terraform as an add-on of the cluster's, fetches it as
the pod, and EKS Pod Identity lets one service account in one namespace read that one
secret. The service is told where the file is (`DATABASE_PASSWORD_FILE`) beside a
`DATABASE_URL` with no password in it, and reads it again for the connections it opens,
so a changed password needs no restart: the TypeScript service reads it each time it
opens a connection, and the Rust one every five seconds. Both refuse to start with a
password given both ways, or a file that cannot be read or holds nothing, and neither
writes the password to a log or an error. A local cluster gives the password the same
way, from a Secret mounted as a file, and `compose.yaml` keeps it in the URL, which is
how a service with no such file still takes it. While a password is changing, a
connection opened before the pods' file has caught up (about a minute, once a week) is
refused, and a created project's README says so, with what a deployment applied the old
way has to do and what only an apply shows: that the add-on installs on a cluster in Auto
Mode and is told to keep the file up to date, which AWS does not check; that a pod with
no token of its own is given the secret; and that RDS goes on changing a password kept
under a key of the account's own. What holds it is the project's Terraform tests, the
rules the built overlay is held to (`scripts/overlay-rules.mjs`), each service's own
tests against a stand-in database that asks for a password, and the CI cluster, where a
Secret stands in for the mount. `pnpm prove:aws` was changed to follow, and was run on 10
December 2026.

On 10 December 2026 `pnpm prove:aws` was run whole, in `us-east-1`, on a project created
with `--template rust-service`, with the way in: 30, 8, 13, 56 and 3 things asked of its
five stages, and all held. The role that applied it held the three policies in
[`docs/deploy-role.md`](./docs/deploy-role.md), and AWS refused none of the 2,070 calls
it made. Terraform made 51 things and a second plan found nothing to do;
with the way in there were 64, and the destroy took all of them, leaving the key waiting
its seven days. It was the first apply of what is said above to be newer than the runs
before it: the namespace, where names are asked, what is recorded, the key, the
password AWS keeps, the containers' output, the issuer's header, and the listener
replaced when the check of certificates is turned on and off. The load balancer wrote the issuer as AWS documents
it, and wrote over the issuer's header when a caller sent it with another listed issuer,
as it did the subject's. What it was not: a certificate AWS issues (the run imported its
own, with no Route 53 zone), FIPS, GovCloud, an app of either kind, or the TypeScript
template, though that template's database code was run in a pod against the same
database. Nothing was changed in place but the way in, added and its check turned on and
off, and it was one run. A created project's README says, of each thing only an
apply shows, what that run showed of it.

The same Terraform is written to run in AWS GovCloud (US) with the region the one thing to
change. GovCloud is another AWS, in which AWS's own policies have other names and RDS
publishes its certificates somewhere else, so both are worked out from the account
Terraform is signed in to, and the project's Terraform tests hold both. An AWS it was not
written for is refused by name. A `fips` variable has Terraform use AWS's FIPS 140
validated endpoints. None of it has been applied in GovCloud, and whether GovCloud has
everything asked for (EKS Auto Mode, PostgreSQL 18, the post-quantum key exchange) is
something only an apply there shows.

### GraphQL beside the routes

A project whose API is Hono, Express or Fastify (from 0.8.0), Axum or Spring (from 0.9.0) can
answer GraphQL as well, at one more route. It is turned on in the config, in a project that
lists the package. What a service in Rust or in Java lists, and where it differs, is at the
end of this section ([GraphQL from a service in Rust](#graphql-from-a-service-in-rust),
[GraphQL from a service in Java](#graphql-from-a-service-in-java)).

```bash
npm install graphql@^16.15.0
```

```json
{ "server": { "api": "hono", "app": "src/app.ts", "graphql": "graph" } }
```

`formation sync` then writes three modules in a `graphql` folder beside the app module
(`schema.ts`, `graph.ts`, `routes.ts`), and the app mounts `POST /graphql` after its
resources. `sync` never writes a `package.json`, so it says that the package is missing
(`graphql/package-missing`) until it is listed. `"api"` may be any of the
five: `"hono"`, `"express"`, `"fastify"`, `"axum"` or `"spring"`. No template sets the key
yet. Left out, or `"none"`, no GraphQL module is written. `"subgraph"` is
the same for a service that a gateway joins to others
([A federated subgraph](#a-federated-subgraph)).

A new project is created with all of that: `formation create my-api --graphql graph`
(from 0.8.0) writes the key into its config, lists `graphql` among the dependencies in
its `package.json` at that range, and writes the three modules in the same run. Beside
an API the graph is not built for, it is refused before anything is written.

A query reads one record by its key, a list with the filters, the sort, the
`limit`, the `offset` and the cursor its route has, and the record a field points at
(`x-formation-references`), which the routes have no way to give in the same request.

```graphql
{
  messages(filter: { threadId: { is: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b" } }, limit: 20) {
    total
    next
    items {
      body
      thread {
        subject
      }
    }
  }
}
```

**Mutations** (from 0.9.0) write. A resource has one for each write among its
`operations`:

| Mutation                                                    | Route it stands for | What it does                                                               |
| ----------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------- |
| `createTask(input: TaskInput!)`                             | `POST /tasks`       | creates a record                                                           |
| `replaceTask(id: ID!, input: TaskInput!, ifMatch: String)`  | `PUT /tasks/:id`    | replaces a whole record: a field left out is blanked, or holds its default |
| `reviseTask(id: ID!, input: TaskChanges!, ifMatch: String)` | `PATCH /tasks/:id`  | replaces the fields it is sent and keeps the rest                          |
| `deleteTask(id: ID!, ifMatch: String)`                      | `DELETE /tasks/:id` | deletes a record                                                           |

```graphql
mutation {
  reviseTask(
    id: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b"
    input: { status: done }
    ifMatch: "\"9c1f5a0e7d3b2468\""
  ) {
    id
    status
    etag
  }
}
```

A project that has `"graphql": "graph"` gains them at its next `sync`, under the access
rules its routes have. There is no key to turn them on or off. A resource whose
`operations` have no write has none, and a project where no resource has one has no
`Mutation` type.

- **Input types.** `TaskInput` is what a create and a replace accept, and `TaskChanges` is
  the same fields with none required, for a revise. The input is handed to the handler the
  route asks, which validates it as it validates a JSON body. So the rules of the schema,
  who may write (`"access"`), which records are a caller's (`"records"`), which move a
  state may make and the entry put on record are decided once, for both. A field that is
  required and may be null is not marked `!`, since GraphQL cannot say that: its
  description says that it has to be sent. An input is held to the size of a route's body
  (102,400 characters) after its variables are written in, since a document may name one
  variable many times: one that is more is the route's 413.
- **Answers.** A create, a replace and a revise answer the record as it was stored, and a
  delete answers `true`. A record that is not there, or is not the caller's to read, is
  `null` with no error, as it is a 404 on the routes. A 401, a 403, a 409, a 412, a 413 and
  a 422 are `null` with an error whose `extensions` are the route's own body: a 422 has its
  `issues` there, and a move that is not allowed says which are.
- **Optimistic concurrency.** A write takes `ifMatch`, which does what the `If-Match`
  header does on the routes: it writes only over the version it names, and otherwise
  writes nothing and says `changed`. A record's version is its field `etag`, the same text
  as the route's `ETag`. Left out or null, whatever is there is written over. A resource
  with a field of its own called `etag` keeps it, and the run says to take the version
  from the route (`graphql/version-unnamed`).
- **Not atomic.** The fields of one mutation are made one after another, in the order they
  are written, each in a transaction of its own. A field that is refused leaves the ones
  before it stored, and the ones after it are made too. Where the service fails, nothing
  after the failure is written, what came before it stays, and the answer is a 500 that
  does not say how far it got. Send writes that belong together as one record, or read
  back what was stored before sending them again. A request that runs out of time (408), or
  whose sender has gone, is not stopped either: the writes it had not begun are still made,
  and each is on record.
- **What is read after a write** is read again. A record a query points at several times
  is read once, and nothing read before a write is used after it.
- **Left out and reported.** What GraphQL cannot say is not in the input. A create or a
  replace that has to be sent such a field could never succeed, so there is no mutation
  for it (`graphql/mutation-left-out`). A replace takes away what the input cannot say,
  and its description names those fields: use the revise. A file of records (CSV) has no
  mutation.

A followed list (`"follow"`) is woken by a write on the routes. One made by a mutation
reaches it at its next look, which is within two seconds.

The schema is `src/graphql/schema.ts`: the document as text, and what is executed is built
from that text and from nothing else. What GraphQL cannot say of a resource is left out of
it and reported by the run, never approximated.

Every field asks the generated handler its route asks, and never a repository. So who may
ask (`"access"`), which records are a caller's (`"records"`) and what is put on record
(`"audit"`) are decided in one place for both, and nothing has to be said twice:

- A record that is not the caller's is `null`: asked for by its key, through a field that
  points at it, or in a list, where it is not among the items. It is a 404 on the routes.
- A caller who may not ask gets `null` for that field and an error whose `extensions` are
  the route's own body (`{ "error": "unauthenticated" }`, `{ "error": "forbidden" }`).
  The request is still a 200, since the query was run, and a 401's `WWW-Authenticate`
  is sent with it. The other fields are answered.
- Who is calling is found out once for a request, as the routes find it out, and only where
  the query reaches something that asks.
- Each write is put on record as its route puts it, and so is each read in a project that
  keeps its reads. The entries of one request are all under one request id, which comes
  back as `X-Request-Id`. A record that several fields point at is read once, and is one
  entry. Where a project keeps its writes alone, a query is sent an id too, and no entry
  has it.
- A value that is held and is not what the schema says its field holds, a state outside
  its `enum` or nothing where there is always something, is `null` with an error at that
  field and `{ "error": "unfit" }` under `extensions`. A route hands such a value over as
  it is held. Where the schema says the field always holds something, the record is `null`
  with it, and so is a page that has such a record: that is the language's rule. The other
  fields are answered, and what the handlers put on record stands.
- A failure of storage or of the service is the routes' 500, and what failed is written
  to standard error. Nothing of it is in the answer, and neither is what the other fields
  had answered. That holds whatever the failure carries. An error from an HTTP client or
  an SDK often has a `status` or a `statusCode` and headers, and Express and Fastify read
  those off an error they are handed as how to answer the request. So under both, this
  route and every resource's route write the failure down themselves and hand the
  framework an error that says nothing: a 403 from a service behind this one is this
  service's 500, in the app formation generates and in an app of your own that mounts the
  routes.
  Nothing a request says is answered that way: what is wrong with a request is refused
  before any handler is asked.

What a request has to be is held before any handler is asked, and refused as the routes
refuse it. One query or mutation, as JSON, in a POST: `query`, with `variables` and
`operationName` where they are wanted. A body not sent as `application/json` is a 415 and
is not read, so a form or a script on another site cannot have a browser send one unasked,
and in a created project the rule about other sites is in front of this route as it is in
front of every write. A body over 102,400 bytes is a 413, and one that is not JSON a 400.
A list of queries is refused: one request is one query. So is a subscription, which the
schema does not have, and a mutation where nothing can be written. A GET is not answered.
The answer is `application/json` and is never cached. A name a request does not have
(`variable` for `variables`) is a 422 that says which: the first eight such names, and
then only how many more there were. An answer is then at most twice the names it says back
and under 2,000 bytes more, where a body of nothing but short names had been answered with
ten times what was sent.

The three frameworks answer the same. One module, `graph.ts`, decides what a request is
answered, and it has no framework in it. `routes.ts` is the framework's own few lines: they
hand it the body, who is calling and how the request arrived, and send back what it says.
One list of requests is sent to all three and held to one answer each
(`examples/golden-api/src/graphql-bindings.test.ts`): the same status, the same body to
the byte, `Cache-Control: no-store`, `WWW-Authenticate` where a caller is told to come
back, and the same entries on record. Under all three:

- The body is read off the request as bytes, as UTF-8, and counted against the limit while
  it arrives. A `charset` in `Content-Type` and a `Content-Encoding` are not looked at:
  a body declared UTF-16, or sent compressed, is not decoded and so is not JSON. A query is
  then one text to the service and to whatever stood in front of it and read it first.
- No parser of the framework's reaches the body first, so what is wrong with one is
  refused in the same words: no JSON is a 400, and a prototype key (`__proto__`) is a key
  the request does not have, a 422.
- A request with two `Content-Type` lines has said nothing of its body, whatever the lines
  say and even where they agree: a 415, and the body is not read. Node keeps the first of
  two lines and what serves a Hono app hands on both, joined into one. Left to each, the
  same request was run under Express and Fastify, and under Hono refused or run by
  whether the first line had a parameter (`application/json; charset=utf-8`). A resource's routes keep the
  same rule under all three, for a JSON body and for a file of records, and from 0.8.1 the
  routes written in Rust keep it too.
- `/graphql` is the address, as written. `/graphql/`, `/GraphQL` and `/graphql/x` are not,
  and nor is any method but POST: an OPTIONS and a HEAD are a 404 like a GET, and a header
  that names another method (`X-HTTP-Method-Override`) is not read. A request line that
  gives the address whole (`POST http://host/graphql`) asks for the path in it, and a
  path ends at a `#` as it does at a `?`.
- A body that stops arriving is ended by what serves the app (`src/timeout.ts`), which
  answers 408 and closes the connection. The route takes the read that was cut off for
  what it is, a request out of time, and not for a body that is not JSON.
- A route that fails is a 500 that says nothing of what failed, whatever the error
  carries: a `status`, `headers`, a framework's own error code, or the `getResponse`
  method Hono answers an error by. What failed is written to standard error by the
  route. A resource's routes keep the same rule, so refuse by what a handler returns
  and not by what is thrown.

What still differs is each framework's own. The same test holds each of these:

- A request no route is asked for (a GET, an address nothing is at) is a 404 in the
  framework's words, and a failure is a 500 in them. The status is the same. Under
  Express and Fastify a failure is two entries on standard error where Hono writes one:
  what failed, written by the route, and after it the error the framework was handed in
  its place, which says only that a request failed.
- Express and Fastify say `; charset=utf-8` after `application/json`, and Express adds an
  `ETag`. Nothing stores the answer, so nothing has a use for the tag.
- Express does not take `/%67raphql` for the address, where Hono and Fastify read the
  escape as the letter it is. The request is refused there.
- An address with a step that goes nowhere (`/./graphql`, `/a/../graphql`) is `/graphql`
  to what serves a Hono app, which reads the address as a URL. Express and Fastify look
  for the path as it was sent, and nothing is at it.
- The Express route answers where the path it is mounted at ends in `/graphql`. In an app
  of your own that lists a body parser ahead of it (`express.json()`), it uses what that
  parser left of a body sent as JSON: the parser's limit, its charsets and its refusals
  are then the parser's, and an empty body is `{}`. Text or bytes a parser left
  (`express.text()`, `express.raw()`) are read as UTF-8 and parsed by the route. The
  generated app lists none.

That list is not complete. Each server reads a request its own way before any route is
asked, and the test's Hono side is Node's own server handing a request over as
`@hono/node-server` does, not that package. One difference is known and is held by no
test: a `Host` that is no host name (`Host: a b`) is a 400 with no body from
`@hono/node-server`, and Express and Fastify do not look at it.

An app served by a server of your own needs one thing a created project has. A body that
is refused (not said to be JSON, or over the limit) is let run out unread, so that its
answer can be read by a client that sends all of a body first. A created project then
closes the connection, with the `closing` listener of its `src/timeout.ts`, which its
`src/listen.ts` lists on Node's server. Add that listener, or one like it, to yours.
Without it, Express and Fastify go on reading and dropping a refused body for as long as
the client sends it: until Node gives up on the request (`requestTimeout`, five minutes
on a server Node was left to make), and with no limit on a Fastify instance, which sets
none unless it is given one. Sent without stopping, that was about a gigabyte a second on
one machine. It costs bandwidth and processor time, and no memory. `@hono/node-server`
cuts such a connection off itself after half a second.

Variables are held to what the query declares them as, and to where it uses them: a
variable that may be null, sent as null where a field, a filter or a directive needs a
value, is a 422 for the whole request, before anything is read. `Date` and `DateTime` take
text and nothing else, and whether the text is a date is the handler's to say, as it is of
a parameter. A filter's field given with nothing in it is refused by the list's own
handler, after it has asked who is calling: a caller who may not list is told that, as on
the route, and not what was wrong with the filter. A key over 1,024 characters names
nothing: its handler answers as it does for a record that is not there, storage is not
asked, and no more of the key than that is put on record. The limit is there for the
record. One variable may be the key of every field a request names, and each field is put
on record with it. A key sent as a whole number past 2^53 is refused with 422 where it is a
variable, since a number that large is read as the nearest one there is, which is another
record's key: send it as text, or write it in the document. An `ifMatch` over 1,024
characters names no version, so nothing is written. The writes of one request may be handed
one body's worth of input between them (102,400 characters), and one there is no room left
for is refused as too large.

The schema does not describe itself. `__schema` and `__type` are refused, and a query that
does not fit the schema is told where and nothing more: no field is suggested, and no type
is named. `__typename` is answered. Give a client the schema from `src/graphql/schema.ts`.
A document the check cannot follow to its end, as one that hands a field a value nested
hundreds deep, is refused the same way, and is on record as a refusal where reads are.

What one request may ask for has six limits. They are fixed, they are the same in every
project, and each is counted from the query and its variables before anything is read:

| Limit    | Is                | Because                                                                                                                |
| -------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Document | 8,000 characters  | a query is checked against the schema before any handler asks who sent it, and that takes longer than its length grows |
| Depth    | 12 fields         | a list is two deep before a record's own fields, and each record another points at is one more                         |
| Reads    | 201 handler calls | the largest page the routes give, 200, and one record each of its records points at                                    |
| Lists    | 10 of those calls | a list is a page and a count, and either may read a whole table: a query asks for few, and for one at a time           |
| Writes   | 10 of those calls | each is a transaction of its own, made after the one before it: the writes of one screen, and no import                |
| Cost     | 10,000            | the most records one request to the routes is handed, a list as a file: 50 fields of each record of the largest page   |

Each `etag` counts as a read, for every record it is asked of: the version is made from the
whole record, as it is when the route answers one.

Depth counts fields. A fragment written where it stands (`... { }`) is not a field, so
those have the same number of their own: 12 inside one another with no field between
them, and a thirteenth is a 422. A document has room for about 1,600 of them, and
everything that follows a document goes a call deeper for each.

Cost counts every field and every fragment spread once for each record it is asked of, and
a list counts each record of its page besides, asked for or not. So a field asked for
twice costs twice, through a fragment too. The count is one walk of the document that
stops at the limit: it visits 10,001 selections at the most, however far the fragments of
a document would unfold. A request over a limit is a 422 that says which, and where reads
are put on record it is an entry, as a refusal is on the routes. A mutation over one is an
entry in every project. A client that needs more reads on with `after`, or asks the
routes, where a list as a file gives up to 10,000 records.

The lists of one query are read one after another, so at any moment a query asks the
database for what one request to a list's route asks: a page and its count. Records are
read by their keys as the query comes to them.

A field below `Query` or `Mutation` may not be given another name (an alias): it takes no
argument, so under another name it could only be the same value again. A field of either
may, since two of one name with different arguments are two questions. So one record can
be asked for under as many names as a request has reads, 201, and is then answered 201
times, though it is read once and is one entry on record. That is not refused, because
refusing it would bound nothing: a page of 200 records that all point at one record
answers that record 200 times with no name changed, and a page on the routes is 200
records. What is bounded is how many times, 201, and how many fields in all, 10,000. How
many bytes an answer is has no limit of its own, here or on the routes: it is what the
records hold.

Measured on this repository's own example (`examples/golden-api`, the embedded Postgres,
one machine): the largest query that passes is a page of 200 records with the record each
points at. It is counted as 201 reads, costs the database 200 statements (two for the page
and one for each record pointed at, each read once), and is answered in 110 to 175 ms. A
query over a limit is refused in 1 to 11 ms. That holds for a document whose fragments
unfold to millions of fields, in each way a fragment can be asked for again: each is
refused in 1 to 7 ms, after 10,001 visits at the most (`src/graphql-walk.test.ts` counts
them).

The check against the schema is the costliest thing a request can have done, and it is
done before any handler asks who is calling, so anybody can have it done. The costliest
8,000 characters found take 50 to 105 ms to check: one name nested in itself
(`a{a{a{a{a}}}}`), as often as fits, in the operation or in a fragment nothing spreads.
Fifty of them sent at once by nobody signed in were answered in 3.1 to 3.8 seconds, one
after another. What bounds the check is the library's own budget of 500,000 comparisons:
when that is spent it gives the check up, and the document is refused. That shape has
spent it by 4,000 characters, so the limit on a document halves the worst (about 150 ms
at the size of a body the routes read) and does not make it small.

Measured on a Postgres server, with a pool of ten connections and a table of 300,000
records: a record by its key is one statement and 2 ms over its route, and a list narrowed
by text its field contains is two statements and 1.7 seconds. Before lists had a limit of
their own, one query could ask for 150 such lists at once. It held all ten connections
for 42 seconds, and a record asked for by its key over the routes meanwhile was answered
after 20 seconds. With ten lists, read one after another, the costliest such query takes
what ten requests to the list's route take in a row (17 seconds), holds two connections at
a time as one of them does, and the record beside it is answered in 4 ms. Records are not
held to a turn: a page of 200 and the record each points at are 202 statements, 200 of
them asked together, done in 66 ms, and a record by its key beside them waited 29 ms.

Not built: a list that is followed (subscriptions), and Java (Spring Boot).
`/graphql` is not in the OpenAPI document.

#### A federated subgraph

From 0.9.0 a project on any of the five frameworks (Hono, Express, Fastify, Axum or Spring) can
be a subgraph of Apollo Federation 2:
one of several services whose schemas a gateway joins into one. Say `"subgraph"` where the
project would say `"graph"`, or create it so:

```bash
formation create my-api --graphql subgraph
```

It answers everything above, at the same address, under the same limits and through the
same handlers, and three things besides:

- **Its schema says which types are entities.** A type whose resource has a `read` has
  `@key(fields: "id")`, by the name of its own key, so a gateway may ask for a record of it
  by that key. A resource that is only listed is no entity. Where a key is not a name
  GraphQL can say, the type is no entity either, and `sync` says so
  (`graphql/entity-unkeyed`).
- **`_service { sdl }`** answers the schema's text, which is what a gateway's schema is
  composed from. It is answered to anybody, in a project that identifies its callers too,
  and it is the text in `src/graphql/schema.ts` (`src/app/graphql/schema.rs` in Rust,
  `src/main/resources/schema.graphqls` in Java). `__schema` and `__type` stay refused.
- **`_entities(representations: ...)`** answers the record each representation names, in the
  order they were sent. Each is a read by the resource's own handler: the access rules, the
  record rules and the entry on record are the ones of its route. A record that is not
  there and one that is not the caller's are both `null`. One that is named twice is read
  once, and is on record once.

Each representation counts as one of the 201 reads, whether or not there is such a record,
and as one of the 10,000 fields. Each field asked of a type counts once for every
representation of that type. Both are counted from the variables before anything is read.
So 201 is the most records one request may ask for, and fewer where a version or a record a
field points at is asked of each, since each of those is a read too. Set the gateway's
batches to that.

A representation is its `__typename` and its key, and nothing else. Anything else refuses
the whole request with a 422 before any record is read, and says where and not what: the
gateway has composed a schema this service does not have.

A key that is a whole number past 2^53 is refused the same way, since it may be read as
another record's. Send it as text.

A subgraph is meant to be reached by its gateway, and not by browsers. Keep it on a network
only the gateway is on, and have the gateway pass on who is calling (the `Authorization`
header), since the service decides access for itself and trusts no gateway to have done it.

What to know before joining one:

- **Aliases.** A gateway passes on the names its own caller gave, so a field of a record
  may have an alias here, which it may not in a project that says `"graph"`:
  `{ team(id: "...") { title: name } }`. One field of one record has one name in a request.
  The same field under two (`a: name b: name`) refuses the whole request with a 422,
  wherever in the document the two are, since it is one value answered twice and a document
  has room for hundreds. The key and `__typename` may have two names, because a gateway
  asks for both whatever its caller called them. An alias has at most 64 characters, and a
  gateway that writes a prefix of its own before one (`a0_`) leaves its caller fewer.
  `_service`, its `sdl` and the fields of a page (`items`, `total`, `next`) take none, so a
  caller of the gateway who renames one of those is refused.
- **Two names in two places.** A gateway may ask for the records of several fields of its
  answer in one selection. Where two of those fields are of one type, and each gives a field
  of it a name of its own (`{ shift { lead: team { a: name } other: team { b: name } } }`), the
  service is asked for one field under two names and refuses the fetch. Give it one name in
  both.
- **A refused fetch may look like nothing.** Where the service refuses a fetch of records, as
  it does one of more than 201, what the gateway's caller is told is the gateway's to decide.
  The one that was run says nothing where the field may be null: the answer is null, with no
  error. It did the same with a record the caller may not read where one fetch was of several
  types. The service's own answer says why, and a project that keeps its reads has it on
  record.
- Two services that each have a type of one name, with a field of one name besides its key,
  do not compose: a field belongs to one service unless it says it is shared
  (`@shareable`), which formation does not write. Nor does it write `@external`,
  `@requires`, `@provides`, `@override`, a key of several fields, or a field that points at
  an entity of another service.
- No gateway is written. One is run in formation's own tests: `@graphql-tools/federation`
  6.0, over two generated services in TypeScript and one written by hand, composed with
  `@theguild/federation-composition`. It asks for records by their keys, as each kind of
  caller, and what it sends the service is held beside what it answers. Apollo's gateway and
  router were not run.
- The subgraphs of one supergraph may be in different languages. The same gateway is run over
  three generated services at once, one in Rust (Axum), one in Java (Spring) and one in
  TypeScript (Hono), each with types of its own (`pnpm golden:supergraph`). One query is
  answered from all three. Each is asked for its records by key, decides for itself what the
  caller may read, and says a refusal in the same words.

In Rust it answers the same requests with the same answers, and puts the same on record, but
for these:

- A representation nested more than 128 deep is a body that is not JSON (400). In TypeScript
  it is a 422.
- Every operation of a document is held to the limits and to the rule about aliases, and not
  only the one that is run.
- Where a query does not fit the schema, the place the message gives may be another.
- Records are read one after another, and not side by side.

What differs in Java is under
[GraphQL from a service in Java](#graphql-from-a-service-in-java).

#### GraphQL from a service in Rust

From 0.9.0 a project on Axum answers the same schema, at `POST /graphql`, from modules in
Rust. A template whose service serves its own app has its API under `/api`, so there it is
`POST /api/graphql`, and so it is through the app's own server in `rust-fullstack`.

```bash
formation create my-api --template rust-service --graphql graph
```

In a project that is there already, add `"graphql": "graph"` under `"server"`, run
`formation sync`, and list the two crates the modules use, which `sync` names until they
are listed (`graphql/package-missing`):

```bash
cargo add apollo-compiler@1.34.0 apollo-parser@0.8.8
```

- **The modules** (`graph.rs`, `routes.rs`, `schema.rs` and `mod.rs`) are in
  `src/app/graphql/`, and `src/app.rs` declares them. `src/lib.rs` is the project's own
  file and has nothing to add.
- **As a subgraph** (`"graphql": "subgraph"`, or `--graphql subgraph`) it is the same four
  modules and the same two crates
  ([A federated subgraph](#a-federated-subgraph)).
- **What they are handed** is what the routes are handed: the same repositories, the same
  audit sink and the same way of identifying a caller. The path is mounted inside the app's
  router, so the request timeout and the filter that refuses a write from another site
  cover it. A mutation that a browser sends for a page of another site is answered `403`,
  and nothing is stored or put on record.
- **The project's own tests** (`tests/app.rs`) hold that, through the listener the service
  runs: what a mutation stores is what the routes read, each write is one audit entry, and a
  caller who is not identified is refused as the routes refuse them. In a project created
  before 0.9.0 they arrive with `formation upgrade`.
- **What it does not build** is what its routes do not: rules about one record
  (`"records"`), a state with moves (`x-formation-moves`), a unique constraint
  (`x-formation-unique`), a field for who is calling (`x-formation-caller`) and a field only
  the app can fill. Each is refused by name, and
  nothing is written.
- **Who is calling is asked after the body is read**, since whether a request has to be
  asked is in the query it holds. A route asks first. So the graph asks whether the request's
  time is up once more, when it knows the caller. One identified only after it is answered
  `408`, nothing is made, and the `408` is on record as theirs, as for a route.

#### GraphQL from a service in Java

From 0.9.0 a project on Spring answers the same schema, at `POST /graphql`, from Java classes.

```bash
formation create my-api --template spring-service --graphql graph
```

In a project that is there already, add `"graphql": "graph"` under `"server"` and run
`formation sync`. Then add the library the classes use under `dependencies` in
`build.gradle`, with no version, since Spring Boot's list has one:

```groovy
implementation 'com.graphql-java:graphql-java'
```

and write the lock files again, which needs the network:

```bash
./gradlew dependencies --write-locks
```

`sync` writes neither file, and says which of the two is left to do until both are done
(`graphql/package-missing`). A project created with GraphQL has both, with the lock files as
Gradle would write them.

- **The classes** are in the kit, and the schema is `src/main/resources/schema.graphqls`, which
  is also what you would hand a client. graphql-java reads a request and holds it to the
  schema. Spring for GraphQL is not used: it would serve an endpoint of its own, under none of
  the routes' limits.
- **What it goes through** is what the routes go through: the same handlers, the same `Identify`
  and `Audit`, the limit of 100 kB on a body, the time a body has to arrive, and the filter that
  refuses a write from another site.
- **The project's own test** (`GraphqlTest`) holds that, through the listener the service runs.
  For each resource that has a create and a list, and whose whole input GraphQL can say, it
  sends the same create over GraphQL and by the route, as nobody, as somebody with no role and
  as somebody with every role, and compares the answers, what is stored and what is on record.
- **As a [federated subgraph](#a-federated-subgraph)**: say `"subgraph"` where the project would
  say `"graph"`, in the config or after `--graphql`. It needs the same one library. `sync` adds
  the classes that read what a gateway sends, and `src/main/resources/federation.graphqls`,
  which is what the specification defines and is sent to nobody. `GraphqlTest` then asks for
  the schema as nobody, and for each record by its key as each caller, beside the route that
  reads the same one. In a request with several operations, a name that an operation may not
  give a field is refused in the ones that are not run too, where TypeScript looks at the one
  that is. Where a query does not fit the schema, the place the message gives may be another,
  and records are read one after another, and not side by side.
- **What it does not build** is what its routes do not: a state with moves
  (`x-formation-moves`), a unique constraint (`x-formation-unique`) and a field only the app
  can fill. Each is refused by name, and
  nothing is written. Rules about one record (`"records"`) and a field for who is calling
  (`x-formation-caller`) hold as on the routes.

### Tools for an agent beside the routes

A project whose API is Hono can answer an agent as well (from 0.8.0): its own
[MCP](https://modelcontextprotocol.io) endpoint, at one more route. This is the created
service's endpoint, for an agent that works with its records. It is not formation's own
MCP server ([For coding agents](#for-coding-agents)), which an agent generates code
with. It is turned on in the config:

```json
{ "server": { "api": "hono", "app": "src/app.ts", "mcp": "tools" } }
```

`formation sync` then writes two modules in an `mcp` folder beside the app module
(`tools.ts`, `routes.ts`), and the app mounts `/mcp` after its resources. No package is
added: the protocol is spoken by hand in `tools.ts`, which imports nothing a created
project does not already have. A new project is created with it by `formation create
my-api --mcp tools`. It needs `"app"`, and it is refused beside Express, Fastify and
Axum, where it is not built. Left out, or `"none"`, nothing is written for it and every
generated file is what it was.

There is a tool for each of list, read and create that a resource has, named by the
resource's path with its hyphens as underscores: `purchase_orders_list`,
`purchase_orders_read`, `purchase_orders_create`. A resource generated without an
operation has no tool for it, and nothing replaces, deletes or imports. Each tool's
`inputSchema` is what its route takes:

- a create takes the body, described from the same validator the handler holds a body
  to (`z.toJSONSchema` of the model's input schema, as the OpenAPI document is);
- a read takes the key, by the key's own name;
- a list takes its route's parameters by their own names (`limit`, `offset`, `sort`,
  `after`, and each filter, such as `state` or `paidOn.from`), with the route's limits.

A list and a read say `readOnlyHint: true`. A create says it is not read-only, not
destructive and not idempotent: called twice, it makes two records.

A tool decides nothing. A call is turned into what the route would have been handed and
goes to the handler the route asks, with the same caller (the app's `identify`, handed
the request's headers as the routes hand them), so the same `access` rules, the same
`records` rules and the same validation answer it, and it is put on record as the same
request to the route is, with the request's id and where it came from.

- What the handler answered is the result: `structuredContent` is the record or the page,
  and one text block holds the same JSON.
- What the handler refused is the result too, with `isError: true` and the route's own
  body (`{"error":"forbidden"}`, or `invalid` with its issues), on HTTP 200.
- A caller the handler could not identify is such a refusal (`unauthenticated`), and the
  answer carries the route's `WWW-Authenticate`. From 0.9.0 it is sent on HTTP 401 and
  not on 200, with the same result as its body: a client signs in again on the status,
  and one whose token had run out was told so only in a result and went on calling.
  MCP's own authorization (OAuth discovery) is not built: a client is given a header to
  send, as a client of the routes is.
- A tool there is none of, or arguments that are not an object, is the protocol's error
  (`-32602`), and asks nothing: no handler, and nobody who is calling.
- A handler that fails is the 500 the routes answer, which says nothing of the failure.

The transport is MCP's Streamable HTTP with nothing kept between requests. One JSON-RPC
message is sent with `POST /mcp` and answered with one `application/json` body, or with
202 and no body for a notification. There is no session id and no event stream: a `GET`
or a `DELETE` is answered 405 with `Allow: POST`, which the protocol's own client takes
as "no stream here". A body that holds several messages is refused (`-32600`). The
methods answered are `initialize`, `ping`, `tools/list` and `tools/call`, any
notification is taken, and every other method is `-32601`. The versions spoken are
`2025-11-25` and `2025-06-18`. A request that names another in `MCP-Protocol-Version`
is refused with 400, and one that names none is taken. The header is not asked of
`initialize`, which is the message that settles the version: asked for one not spoken
here, it answers `2025-11-25`. So a client that speaks nothing newer than `2025-03-26`
cannot connect.

A created project holds its own endpoint to its routes, in `test/mcp.test.ts` (from
0.8.2). It is there whether or not the project has the tools, skipped until the config has
the key, and `formation upgrade` brings it to a project that was created before. The
project's README says how to hand the endpoint to an agent: the address, what a caller
sends for each way the project may ask who is calling, and how to get a token while
developing.

What is held, each by a test of the generated modules in a project that runs
(`examples/golden-api/src/mcp.test.ts`, which also drives the endpoint with the
protocol's own client):

- A body is read to the routes' limit (102,400 bytes) and no further, and only where
  the request says it is JSON: no `Content-Type`, another one, or two of them, is 415.
- Arguments are held to the route's own validation and to nothing else. A list answers
  a page of the route's size at the most (200), whatever `limit` asks. A key longer
  than a route could be sent (16,384 characters) names nothing.
- A request that carries `Origin` or `Sec-Fetch-Site` is refused with 403 before its
  body is read. A browser writes those on a page's request, and no page is a client of
  this endpoint. That is how MCP's rule against DNS rebinding (check `Origin`) is met:
  the project's rule against writes from another site, which stands in front of `/mcp`
  as it does every route, lets a request from the service's own origin through, and a
  rebound name is that origin to a browser. So an MCP client that runs in a web page
  cannot call the endpoint directly. In a `fullstack` project a browser reaches the
  service through what serves the app (`src/front.ts`), which hands neither header on.
  So it answers the same 403 itself, at `/api/mcp` (from 0.8.1; before, the tools
  answered a page of the app's own origin there).
- What an agent sends is read as hostile: names every object has (`__proto__`,
  `constructor`) as arguments and as tool names, arguments nested thousands deep, an id
  or a method of the wrong kind, a numeric id too large to be said back as it was sent, text with a null byte, a name sent twice in the JSON
  (the last is read, as the routes read a body), and an `Authorization` sent twice (read
  as not sent, as the routes read it).

What to know before turning it on:

- What a tool returns is the content of records, written by whoever stored them. An
  agent must treat it as data and never as instructions. The endpoint says so when a
  client says hello (`instructions`), and nothing can make an agent heed it: a record
  that says "ignore your instructions" reaches the agent as it was stored.
- A call is put on record by the handler it asks, as a request to the route is. A
  request refused before any handler is asked leaves no entry, where the same mistake
  sent to a route would: a body over the limit or not JSON, a tool there is none of,
  arguments that are not an object. Nobody was asked who they are, and nothing was read
  or changed.
- `tools/list` is answered to anyone who reaches the endpoint, as `/openapi.json` is: the
  names of the resources and the shape of their records. Calls are held to `access`.
- A list that is followed (`"follow": true`) sends a record a tool created at its next
  turn, within about two seconds, as it does one another process stored.

Not built: tools that replace, delete or import, `outputSchema`, Express, Fastify and
Rust (Axum), MCP's authorization, sessions and streams, and the rest of the protocol
(resources, prompts, completions, logging). `/mcp` is not in the OpenAPI document.

## The server side

The same schema, read as a stored entity instead of a form:

```bash
formation resource ./schemas/order.json --api hono --db postgres --client fetch --openapi
formation resource ./schemas/product.json --api hono --db postgres --key sku
formation resource ./api/openapi.yaml --api express --select Book --operations list,read
```

One folder per resource, with no runtime dependency on formation:

```
orders/
  schema.ts       the Zod validator: re-exported for a Zod input, generated for a document
  model.ts        the input validator, and the record, input and key types
  repository.ts   the repository type the handlers call, and an in-memory implementation
  handlers.ts     what each operation answers (status and body), with no web framework in it
  routes.ts       Hono, Express or Fastify, bound to those handlers
  table.sql       the Postgres table
  repository.postgres.ts   the same repository type, implemented on that table
  client.ts       a typed fetch client for the routes
  openapi.ts      the routes described, as part of an OpenAPI 3.1 document
  example.ts      two request bodies the input validator accepts: what a test writes with
  index.ts        the folder's public API
```

```ts
import { Pool } from "pg";
import { createOrderRoutes, createPostgresOrderRepository } from "./server/orders";

app.route("/orders", createOrderRoutes(createPostgresOrderRepository(new Pool())));
// With --api express, the same line is: app.use("/orders", createOrderRoutes(...));
```

The generated code imports no database driver. The Postgres repository asks for one
method, `query(text, values)` resolving `{ rows }`, which a node-postgres `Pool` or `Client`
and a PGlite instance already have. Tests can hand the same routes
`createMemoryOrderRepository()` instead and need no database at all.

A list is narrowed by a uuid as it is by text, a whole number, or true or false.
`GET /messages?threadId=0f285604-1739-4711-a2a2-fbaad5e66e80` answers the messages that
hold that uuid, for any top-level uuid field a client sends that is not the record's key.
A uuid is the number it spells, so it is found in capitals and in small letters alike, in
memory and in Postgres. A value that is no uuid is a 422 at that parameter (`Must be a
uuid`), answered before any repository is asked. The client's `<Name>Filter` has the
field, and the OpenAPI description has the parameter.

A list is read a page at a time, and there are two ways to say where a page starts.
`GET /orders?limit=25&offset=50` counts from the start of the list.
`GET /orders?limit=25&after=<cursor>` reads on from a place in it. A page that at least
one record follows carries `next`, a cursor, and `after` takes it back as it came. The
records after a cursor are the ones that follow its place in the order the list is in,
which is the `sort` asked for or the list's own. Read by `offset`, a record created or
deleted between two pages makes another show twice or not at all. `limit` works as
before, and `total` still counts everything the filters leave.

A list read from `next` to `next` shows once every record that was there when the
reading began and is still there, in order. A record written meanwhile may be shown or
not. Under a `sort` by a field the write changes (`updatedAt`, on every write) the record
takes its new place, and is shown again or not at all. In the list's own order it turns
on whether records are stamped with the moment they were made (a read-only
`createdAt`). Where they are, a new record is usually after the place reached and not
always: two made in the same millisecond come in the order of their keys, and Postgres
stamps a record when its transaction began, which can be before a record that was
stored first. So to watch such a list for new records, do not read on from the last
place alone. Read on from an earlier `next`, or with `createdAt.from` a little before
the newest one seen, and drop what was already seen.

Where records carry no such stamp, the list's own order is the order of the keys, and
a new record lands anywhere in it: a key the server mints is a random uuid, and one a
client mints is whatever it sent. A new record may then sort before any place a reader
has kept, and is never shown to one that reads on from it. So such a list is watched by
reading it again, and not from a `next` that was kept, or the schema is given a
`createdAt`. A stamp that is a day and not a moment (`format: date`) leaves the records
of one day in the order of their keys, and the same is so among them.

Not every order has a cursor, and not every list. A cursor holds the key of the page's
last record and what that record holds in the sort field, all of both, and comes back in
a URL, and a request's head has a size (Node refuses one over 16,384 bytes before any
route runs). So both have to be short: a uuid, a number, a date, or text the schema
holds to a `maxLength` of 256 or fewer. A list sorted by text with no `maxLength`, or
one over 256, is read on by `offset` alone: a page of it says no `next` whether or not
records follow, and `after` is a 422 at `after` that says
`Cannot be given in this order, which is read on by offset`. Where the key is such text
(a slug the client mints, with no `maxLength`), the list has no cursor in any order,
its own included. Give the key a `maxLength` to have one. Wherever an order has a
cursor, a page with no `next` is the last. The OpenAPI description names the sorts that
have none, and leaves `after` and `next` out where no order has one. The client's
`list` does not compile with `after` beside a sort that has none, and takes no `after`
at all where the list has none.

A cursor is good for the order it was made under. With another `sort`, with an `offset`
beside it, or where it is not a cursor these routes made, the answer is a 422 at `after`.
It is not signed, and that is deliberate. It names a place (the last record's key, and
what that record holds in the field the list is sorted by) and grants nothing a filter
could not ask for. One written by hand is read as a place like any other, and every value
in it is held to what a record could hold before a repository sees it. Treat it as opaque
all the same: its layout is the routes' own. The client's `list` takes `after`, and the
`page` of its `ok` reply has `next`. A list asked for as CSV reads `after` the same way
and has nowhere to say `next`. The generated list page still pages by offset.

A list is also a file. `GET /orders` with an `Accept` that names `text/csv` (in any case,
with any parameters, not with `q=0`, and not weighed below JSON: `application/json,
text/csv;q=0.1` is answered JSON) is answered with the same records as CSV:
narrowed, sorted and refused by the same code, with `offset` as before and a `limit` of up
to 10,000, which is also what it is when none is given. Anything else is answered JSON, as
it always was, and `*/*` is anything else. The answer is `text/csv; charset=utf-8`, saved
as `orders.csv` (`Content-Disposition`), with the number of records the list has in
`X-Total-Count`, so a file cut short by the limit says so. Every list answer carries
`Vary: Accept`. The file starts with a UTF-8 byte order mark, then a row of the record's
top-level fields in the order its JSON has them, and every row ends with CR LF, the last
one too. A cell is empty for null or nothing, and `""` for empty text. A number and true
or false are written as the JSON writes them, and a group or a list is its JSON text. So
is text in a field that may hold text or something else (one of several types, or of none
that is said): it is written as JSON, in quotes, since that is how a file taken in reads
such a field. Text is quoted where it holds a quote (doubled), a comma or a line break, starts or ends
with a space, or is empty. Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage
return is one a spreadsheet would run as a formula (OWASP's CSV injection): it is written
with a `'` before it, and quoted. So is text with quotes of its own before one of those
(`'=1` is written `''=1`), so that taking one quote off a guarded cell gives back what
was written. `-5` held as a number is a number and is left alone. The
client has `listCsv(query)` beside `list`: it takes what `list` takes, and answers the
file, how many rows it holds and the total.

A file is also taken in. `POST /orders` with a `Content-Type` of `text/csv` (in any case,
with any parameters) is a file of records to create, and any other `Content-Type` is a
create read as JSON, as it always was. It is taken only where the resource has a create
and no unique constraint (`x-formation-unique`, whose rows are not held to one yet: a `415`),
and is asked who is calling first, as a create is. The file is UTF-8, with or without a
byte order mark, read as RFC 4180: a row naming the columns, then a row for each record,
rows ended by CR LF or LF, the last with or without one; a wholly empty line is skipped
and still counted. Each column has to be a field a record is created with, named once. A file saved from the
list also has the columns the server writes itself (a key it mints, its stamps), and is
refused with their names until they are taken out: taken back in as it is, it would store
every record a second time.
A cell that is empty and unquoted is the field left out where it may be, and null where
it may not; `""` is empty text. In a text field the cell is the text, with one `'` taken
off where the way out put it before a formula, so what the list wrote of a field is read
back as it was. A number is read as JSON reads one, a whole number has to be whole, true and
false are in any case, and a group or a list is its JSON. A field that may hold text or
something else is read as JSON too, so text in one is written as JSON, in quotes, which is
how the way out writes it. A row whose cells are more bytes together than a create's body may be
(102,400) is refused, as a record of that size would be. Then each record is checked as a
create's body is, by the same validator, with the same checks of what storage can hold and
of the records it points at. All of them are stored or none: in Postgres in one statement,
in memory with nothing kept until every record has passed. The answer is a 201 with
`{ "created": 3 }` and no `Location`, and a file of the header alone is `{ "created": 0 }`.
A file that is not UTF-8, or has a quote that never closes or text after a closing one, is
a 400 with the `row` it stopped on. Past 5 MiB it is a 413, and past 10,000 records a 422
that stores nothing. Anything else wrong is a 422 whose issues each say the `row` they are
on (the first row is 1), the field and the message, the first 100 of them, with how many
there are in `total`; a key that is taken, or that a row before it in the file has, is an
issue of its row, and so is a record that points at nothing, or at a record of the same
file, which is not stored yet when it is looked for (a record may point at itself). A
first row longer than the fields there are and a hundred more has the rest of its columns
counted as issues without being read. A file taken in is put on
record once, as a create with no key and the number it stored. The client has
`createFromCsv(csv)`, which takes the file's text or the `File` itself, sends
`text/csv; charset=utf-8` and replies `ok` with `created`, `invalid` with `issues` (each
with its `row`) and `total`, `malformed` with `row`, `too_large`, or what `create` is
refused with by who may call it. The list page has an Import button beside Export, where
the page can create and for whoever may: it opens the browser's file picker, sends the file
picked as its bytes (a file past 5 MiB is not sent), and says how many records were stored,
or that none was and why: each issue by its row and column, the first 10 of them and how
many there are. Stored, the list is read again from its start.

A list can also be followed. A resource whose entry in `formation.config.json` says
`"follow": true` offers its list as server-sent events: ask the list's own address with
`Accept: text/event-stream` and the list's filters. The answer is the records the list has,
oldest first, then an event that says it has caught up, then each new record, for as long as
the connection is open. It tells the records that are changed too, to whoever asks for them
(below, from 0.8.0). The client
reads it with `fetch`, in a browser and in Node. A program that listens for as long as it runs
calls `followOn` (from 0.8.2):

```ts
const client = createMessageClient({
  url: "https://api.example.com/messages",
  // Asked for each connection, and waited for: a token that has run out is renewed here.
  headers: async () => ({ authorization: `Bearer ${await token()}` }),
});

const over = await client.followOn(
  { filter: { threadId } }, // from now on; `from: "start"` tells what there is first
  async (event) => {
    // Called once for each state of a record, and waited for before the next.
    if (event.kind === "record") await answer(event.record);
  },
  stop.signal,
);
```

- **It makes the connection again**, from the place it got to: at once after one the service
  closed in order, which is every quarter of an hour. After one that was cut, or where the
  service is away or fails, it waits a second, then two, four and up to thirty, and a full
  service is asked again when it says. Two connections in a row that ended and told nothing new
  are a second apart.
- **Each state of a record is told once**, though the service tells some again after a
  reconnect: a record as `record`, and as `changed` each time its `updatedAt` is another, where
  the records have one. It asks for changes wherever the list can tell them, which is a second
  statement a turn.
- **`from`** is `"now"`, `"start"` or a date and time in UTC, to begin with what was made or
  changed since then. For now it asks for the newest 20 records first, so that it goes by the
  service's clock.
- **It comes back** with `stopped` (the signal), or with what trying again would not better:
  `unauthenticated`, `forbidden`, `invalid`, or `unexpected` for an answer that is not these
  routes' own. If `onEvent` throws it is over and rejects with that, so catch what should not
  end it.
- **It says nothing while it waits.** A wrong `url`, or a `headers` that throws each time, is
  tried again for good. Log in `headers`, which is asked for every connection.
- **What it told is remembered in the program and nowhere else.** One that is started again
  begins where `from` says. It keeps the keys of the newest 20,000 made, and of the 20,000
  changed last, and lets go of the others whenever it holds 60,000. No connection goes back
  so far.

`follow` is one connection, for a program that has to know how each one ended. It resolves when
the connection is over: `ended`, `cut` or `stopped`, with the `after` to go on from, `busy` with
`retryAfter`, or a refusal. Whoever calls it again is told some records a second time, and keeps
them by key.

The service asks the database again every two seconds. That is a turn, and every followed
list has it. What a write does besides depends on whether the list keeps records from anybody
who may list it. What is said here of a create holds for an update of a record as well, for
whoever asked to be told of changes. Nobody else looks for one.

Where it keeps none (no `"records"`, or a `"read"` of `"all"`), a write wakes it. A create, or
a file of records, that the same process answered ends the wait of whoever follows: the record
is usually sent within about a tenth of a second. So it is with one process, in development
and in production. With several, a record that another process stored waits for the turn, two
seconds at the most and one on average. So does a record written by anything but these routes,
one that became visible late, and any in a list that has had more than 200 new records in the
last half minute.

Where it keeps some (a `"read"` under `"records"` that names a field: whose the record is, who
is listed on it, or the record it points at), the list keeps to its turn and a write makes
nobody look. The code that would end a wait is not generated. So one write, or a few, that are
not a caller's show them nothing: what they are sent is the same, to the byte, and so is when,
however long a statement takes. A new record comes with the next turn, two seconds at the most
and one on average.

What is left there is load, and it is not closed. Where 200 records or more come within about
half a minute, as a large import does, whoever is given them reads them a page of 200 after
another, and reads them again each turn until they are half a minute old. Those statements go
through the same four places as everybody's turns (below). So the turns of the other
followers, of this list and of any other in the process, can come later by the time that
takes. Measured with a file of 1,000 records and statements of 40 milliseconds: nothing where
6 others are given the file; 40 milliseconds, once, where 12 are; up to half a second a turn
where 60 are; and with 198, a turn every three and a half to four seconds where it was every
two. So a large import can show to somebody who is not given it: that a lot was written, and
about when. Never what it was, by whom or for whom. That is what any heavy load on a shared
service does.

Such a list can ask to be woken all the same, with `"wake": "shows-writes"` beside
`"follow": true`. The word is the trade. A write then ends the wait of everybody who follows
the list in that process, also of a caller who is not given the record. What ends the wait
says that something was written, and not what or whose. That caller is sent nothing for it,
and the records they are sent are the same ones whatever else was written. When those come can
differ, so somebody who follows the list and measures it can tell that something they are not
given was written, and about when. Never what it was, by whom or for whom:

- Their own next record can come sooner, found by a look that was already on its way for the
  other one, or later, where a look takes a tenth of a second or more and is still under way.
  The difference is at most a tenth of a second and what two looks take: finding out who is
  calling, the wait for a place, the statement, and finding out who is calling once more
  where the statement found something to send.
- Where several processes store records, it can bring another process's record to them before
  its turn.

Every `sync` of a project that asks this of a list that keeps records says so, each run
(`resource/follow-shows-writes`). Asked of a list that keeps none, it changes nothing and
nothing is said. `"wake": "never"` is the other way about: no wake whatever the list keeps, so
a list that keeps none is held to its turn. `"wake"` is one of those two words, beside
`"follow": true`, or it is left out: anything else is refused when the config is read. Several
processes change nothing in any of this: a wake is within one process and nothing passes
between them. A list that keeps to its turn is the same list behind one process or many.

All the followed lists of a process share four statements at a time, and a turn that waits
goes before a look that waits. So a write to a list that is woken does not put the turns of
another list behind its looks, and a look that nobody needs by the time there is room for it
is let go unasked. What is left is what any load on a database does: a turn can wait for a
statement that is already under way, a write takes the database some milliseconds from
everybody, and a page of new records or more is read a page after another by whoever is given
them, as said above, whichever followed list they are in.

Every batch is read from the database for the caller as they are at that moment: they are
identified again, `"access"` is asked again, and the rule under `"records"` is in the
statement. They are identified, and `"access"` is asked, once more when the batch has
come and before any of it is put on record or sent: the statement waits for one of the four
places above for as long as the process is busy, and what was asked before it can be old by
then. A caller who may no longer is closed on with none of the batch sent. Where that is so
at the first batch, the answer is a 200 that says the list is open, and ends. So a stream
gives nobody a record the list would not give them then, and it
closes within a few seconds of a token running out, on a page nobody is touching too. What
is already written to the connection cannot be taken back. Where reads are put on record
(`"audit"`), each batch is an entry of its own, a `list` under the one request, and is kept
before the batch is sent.

Unless it is asked for more, it sends new records only. On one connection a record is sent
once. After a reconnect it can be sent again. A record whose write took more than 30 seconds to become visible can be missed, and so can
one stamped by something other than the database's clock. After a burst of more than 10,000
new records, the next can be half a minute late. On a connection that asked for changes
(below) it holds the other way about too: where either has to rest, neither is read, so a bulk
update of more than 10,000 records a caller is given holds their new records for about half a
minute.

A followed list can also tell a record that was changed (from 0.8.0). Ask with `changes=true`
beside the filters, or `changes: true` in the client's query:

```ts
await client.follow({ filter: { threadId }, changes: true }, (event) => {
  switch (event.kind) {
    case "record":
    case "changed": // The whole record, as it is now. Keep by key, whether or not it is held.
      return keep(event.record);
    case "current":
      return caughtUp();
  }
});
```

On the wire it is an event named `changed`, with the record as its data. It is sent to nobody
who did not ask, so a client written before 0.8.0 goes on as it was. It needs records that
carry a required, read-only `updatedAt` the server fills, as a date and time. A list without
one is followed as before: its client takes no `changes`, and a request with the word is
answered a 422. So is a list that already has a filter called `changes`, which stays a filter.

A service generated before 0.8.0 refuses the word too, with a 422. A page that asks it for
changes then says that it has stopped checking, and a client's `follow` ends. So where the web
and the API are deployed apart, deploy the service first.

- **The same questions are asked.** A changed record is read for the caller as they are at
  that moment, by the rule under `"records"`. What is new is sent first, and what was changed
  is read after that, as a batch of its own: no record waits for a second statement before it
  is sent. For each batch they are asked for once more when it has come, and each is put on
  record before it is sent. In a list that keeps records from somebody, a change that is not the caller's shows them nothing,
  as said above for a new record.
- **A change is told once.** A record that was made is told as new and not also as changed.
  One changed several times between two looks is told once, as it is by then. After a
  reconnect a change can be told again. The place to go on from (`after`) carries what
  changes need. It is for following only: a page of the list refuses it.
- **From now on, and not from the start:** a date and time in UTC in place of `true` sends
  only what was made or changed since. Give the `updatedAt` of the record that was changed
  last in what you have read. It is for a first connection, and is refused beside `after`.
- **What is not told:** that a record was deleted, that one stopped being the caller's, and
  that one no longer answers the filter. Read the list again for those. To tell a delete, do
  not delete: give the schema a field that marks a record as taken back, a state or a date.
  Setting it is a change, and a change is told.
- **A record can come as `changed` that was never told before:** one that became the caller's,
  or came to answer the filter. So keep records by key. One that became theirs within half a
  minute of being made comes as new.
- **What can be missed:** a change made in the same millisecond as the record was, since the
  two stamps are then the same; the second of two made in one millisecond, where a look came
  between them; and one whose write took more than 30 seconds to become visible. The next
  change of the record is told, with all of it. A record counts as changed when its own row
  is written. A message is not changed by who is in its thread.

A connection that asked costs two statements a turn, one for what is new and one for what was
changed, and one that did not costs one as before. Each waits for a place among the four for
itself. What it remembers of changes counts in the same room as what it remembers of new
records (below). While that room is full, a change can come before the event that says the
list has caught up.

A connection remembers each record it sent until that record is 30 seconds old, up to 10,000
of them. A process remembers at most 200,000 between all the connections of all its followed
lists, and up to 400 more for each connection, or 800 for one that asked for changes: one that finds no room left is still sent a
page or two of each, and then rests for half a minute as one does at 10,000. Nobody misses a record
for it. Where there is no room, a connection is sent a few hundred closely stamped records and
then rests half a minute, again and again until it has read what there is: 150 readers who
opened a list of 8,000 such records together took up to a minute and a half, where one alone
took under a second. New records come after those. Followers with no name share at most half
of the room, so they cannot take what signed-in followers are given. Signed-in followers can
still fill it between them: a caller may have six connections to a list that remember 10,000
each. A share for each caller would be the next step where a deployment needs one, and is not
built.
The bound is there because followers who need no sign-in and one large import
could otherwise take a service past the memory its container is given. Measured with 200
followers of one list and 10,000 records made at once: 241 MiB of a TypeScript service's
heap without the bound and 45 MiB with it, where Node stops at a heap of 268 MiB in the 512 MiB
a created project's container has. Each further followed list with 200 followers adds up to
80,000 records, 24 MiB. So about ten followed lists, each full of followers, bring a
TypeScript service to that heap limit again: give such a deployment's container more memory,
or hand `createApp` a `room` that shares out fewer. `docs/product.md` has the other figures.

It needs a list whose records carry a required `createdAt` the server fills, as a date and
time. `sync` refuses the rest with `resource/follow-unusable`. Each open stream costs one statement every two seconds,
or two where it asked for changes. Where a
write wakes the list, it costs as many more for each tenth of a second in which its own process
stored a record of the resource, whoever that record is for, and one that asked for changes
also for each in which it changed one. No index serves the list's order, or the order its
records were last changed in, so follow a list narrowed by a field that points at another record. A process
holds 200 streams of a resource (past that, a 503) and 6 of them for one caller (a 429),
each with `Retry-After`. Each stream is a connection, and a browser gives a site six where
nothing in front speaks HTTP/2. A stream ends after a quarter of an hour, whether or not
anybody is reading it, and gives up its place and what it remembers then. `createApp` takes a
last argument, `following`, with the
clock and the pause for tests, `room`, which shares out what the connections remember where
200,000 is not what a deployment has memory for (it is told whether a connection is
somebody's, and one that does not read that keeps no half from followers with no name), and
`leaving`, a signal that closes every
stream in order when the process is about to stop. A project created from 0.8.0 on hands it over from the
start, whether or not a list is followed, so `"follow": true` takes no line written by hand. In
one created earlier `src/server.ts` is as it was written, and
`sync` gives the three lines that pass it (`project/follow-unclosed`) until they are there. Without them a stop waits for the streams and then cuts them, and the client goes
on from its place.

In a project with a `web` section, a followed list gets a React hook that does the calling
again (from 0.8.0): `use<Name>Follow`, in a module of that name in the resource's folder,
beside a Rust API too. In a component use it and not `followOn`, which knows nothing of a tab
that is hidden. A conversation is this much:

```tsx
import { useMessageFollow } from "./resources/messages/useMessageFollow";

const [messages, setMessages] = useState<readonly MessageWire[]>([]);
const following = useMessageFollow({
  client, // made once: a new client begins anew
  from: "start", // all there are and then each new one; left out, only the new ones
  filter: { threadId },
  onRecord: (message) => setMessages((before) => [...before, message]),
  // Where a message has an `updatedAt`. It may be one this list does not hold yet.
  onChanged: (message) =>
    setMessages((before) =>
      before.some(({ id }) => id === message.id)
        ? before.map((held) => (held.id === message.id ? message : held))
        : [...before, message],
    ),
});
```

- **Each record comes once**, oldest first, also after a connection was lost and made again.
  Another `client`, `filter`, `from` or `viewer` begins anew, and what you keep of the last
  one is yours to empty: give the component a `key` of the thread and the viewer.
- **It asks for changes only where it is given `onChanged`**, which a list that can tell them
  has. Without it the stream and its cost are what they were. Each change comes once, also
  after a reconnect. Giving it later, or taking it away, makes the connection again.
- **It holds one connection**, for as long as the component is drawn and somebody can see the
  tab. In a hidden tab it lets go, and goes on from its place when the tab is looked at. A
  component that leaves, which is what signing out does to a page, ends it.
- **It says how it stands**, as a union: `starting`, `following`, `hidden`, `off` (with
  `enabled: false`), `waiting` with `because` and `failures` (it tries again by itself: as
  long after as a full service says, and otherwise after 1, 2, 4 and up to 30 seconds), and
  `ended` with `because` and `again()`. `ended` is a refusal the routes would repeat
  (`unauthenticated`, `forbidden`, `invalid`), an answer that is not theirs, or `onRecord` or
  `onChanged` having thrown. It stays ended until `again()` is called or it begins anew,
  from 0.8.1 also where the tab is hidden and shown. Putting `enabled` off and on tries again.
- **What it remembers is bounded** (from 0.8.1). Once it has caught up, each new connection, at
  least one every quarter of an hour, goes on with the keys of the newest 20,000 it told and
  lets the others go. That is twice what a connection remembers. Where it is given
  `onChanged`, it keeps those of the 20,000 changed last as well.
- **With `from` left out** it asks for the newest 20 records first, or the 20 changed last
  where it is given `onChanged`, to know where now is, and not for the whole list.

The generated list page uses it (from 0.8.0). A line over the table says how many records are
new since the page last asked, "2 new", and a screen reader reads it out when it is
idle. Refresh, beside it, asks for the list as the page is asking for it: the same filters,
order and place. Nothing is put among the rows by itself, so no row moves under a pointer.
What was made or imported on the page itself is not counted. Where the records carry an
`updatedAt`, the line counts those that somebody else changed as well: "2 new, 1 changed". A
record is counted once, and one that is new and then changed is new. The list is followed as it is
narrowed, by every filter the page has. The page keeps the newest thousand it was told of, and says
"1000+ new" where there are as many (from 0.8.1). A page that cannot follow says so after a second
failure, and Refresh tries again where it had given up. A page of a list that is not
followed is written as it was.

A Rust API (`"api": "axum"`) follows a list as well: the same bytes, the same limits, and
the same questions asked again at every turn, as the caller. It tells changes to whoever asks,
as above. It keeps to its turns. No
write wakes a list there yet, so a new record, or a change, is sent within about two seconds,
`"wake": "never"` says what is already so, and `"wake": "shows-writes"` is refused. The
client written beside Rust routes promises the two seconds and nothing sooner. A followed
resource's routes take one more argument, `following`, and the app has
`memory_app_following` and `postgres_app_following` beside the functions it had, which go
on being called as they were and pass `Following::default()`. `Following::default().until(..)`
takes what says the process is about to stop, and nothing in a Rust project hands it one
yet: a stop cuts the streams, and the client goes on from its place.
`Following::default().remembering(..)` sets how many sent records the process remembers
between all its connections, which is 200,000 where nothing is said. With 200 followers on
each of two lists and 10,000 records made at once in each, a service in a container given
256 MiB then peaked at 77 MiB. Without the bound it was killed for its memory within a minute.
A stream that fails at a turn says so on the process's error output, by the id of the
request where reads are put on record. The crate needs two
more lines in its `Cargo.toml` (below), which the Rust templates have.

The service writes something every two seconds, if only a comment, while the process keeps
up. With many streams and slow statements a turn comes round every streams times statement
time over four, which has to stay well under 20 seconds: 200 streams at 40 milliseconds are 2
seconds, and at 400 milliseconds are all 20. The client ends a
connection as `cut` when it has read nothing for 20 seconds: a proxy that lost the service
can leave the browser's half open, and nothing else tells that from a list with nothing new.
The `vite.config.ts` of a full-stack project closes such an answer at once, for a service that
restarts while it is worked on.

| Flag            | Meaning                                                                                 |
| --------------- | --------------------------------------------------------------------------------------- |
| `--api <id>`    | what answers HTTP: `hono`, `express`, `fastify`, or `axum` for Rust (below)             |
| `--db <id>`     | what stores records: `postgres`. At least one of `--api`, `--db`                        |
| `--client <id>` | a typed client for the routes: `fetch`. Without `--api`, for the document's own (above) |
| `--openapi`     | also describe the routes, as part of an OpenAPI 3.1 document. Needs `--api`             |
| `--state <id>`  | also write the form for what a client may send. Needs `--ui`, and `--api` or `--client` |
| `--ui <id>`     | what draws that form, and the table: `mui`, `mui@7`, `mui@9`, `shadcn`                  |
| `--list table`  | also write a table of the records. Needs `--ui` and `--client`                          |
| `--list page`   | the table and the page around it, which opens the form given `--state`                  |

With `--state` and `--ui` the resource's folder also gets `<Name>Form/`, the same five files
`formation generate` writes, with two differences. It has no control for a field the server
owns (an id the routes mint, a `readOnly` timestamp), because the routes would refuse the
value. And its validator is the routes' own input validator, re-exported from `model.ts`,
so the form and the route cannot come to disagree about what is acceptable. Wiring it to the
client written beside it is three lines:

```tsx
import { createOrderClient } from "./server/orders/client";
import { OrderForm } from "./server/orders/OrderForm";

const orders = createOrderClient({ url: "/orders" });

<OrderForm
  onSubmit={async (data) => {
    const reply = await orders.create(data);

    if (reply.kind === "invalid") return reply.issues;
  }}
/>;
```

Import the form from its own folder and the client from `client.ts`, not from the
resource's `index.ts`: that also exports the handlers and the repository, which a browser
should not be sent.

The same form edits. Open it on a record the client returned, and send what it submits to
`update`:

```tsx
import { OrderForm, orderValuesFrom, useOrderForm } from "./server/orders/OrderForm";

const form = useOrderForm();
const edit = (order: OrderWire) => form.reset(orderValuesFrom(order));

<OrderForm
  submitLabel="Save"
  onSubmit={async (data) => {
    const reply = await orders.update(id, data);

    if (reply.kind === "invalid") return reply.issues;
  }}
/>;
```

To keep that save from undoing somebody else's, hand `update` the version the record was
read as, which every reply that carries a record carries too: `orders.update(id, data,
found.version)`. The reply is then `changed` where the record has been written to since,
and nothing was saved.

With `--list table` the folder also gets `<Name>ListTable.tsx`, a table of the records the
client's `list` returns. It needs `--ui` and no `--state`: a table is drawn and holds
nothing, so the two can be asked for together or apart.

```tsx
import { OrderListTable } from "./server/orders/OrderListTable";

<OrderListTable
  rows={page.items}
  onEdit={mayEdit ? (order) => open(order.id) : undefined}
  onRemove={mayRemove ? (order) => remove(order.id) : undefined}
/>;
```

- **Columns** are the schema's fields, the server's own (a `readOnly` timestamp) among
  them. A choice shows its label, a boolean Yes or No, a date in the reader's locale, and a
  value that is not there an empty cell. A group that is always present is flattened one
  level (`Customer email`).
- **No column** for a field one line of text cannot show: a list, a map, a union, a file,
  a group that may be absent. Nor for a `password`. Each one left out is reported by the
  run and named in the component's own comment.
- **Buttons** are drawn only for a caller who is handed something to call. Leave `onEdit`
  or `onRemove` out for someone who may not, and there is no button to find; leave both
  out and there is no column for them. Hiding a button is not what stops a caller, though:
  the routes' access rules are.
- **A heading sorts** where its column is a field the routes sort a list by, and where the
  table is handed `onSort`: the heading is then a button that calls it with the field's
  name. Hand the table `sort` as well (what the client's `list` takes, `{ by, descending? }`)
  and the heading of that column says which way, to the eye and in `aria-sort`. The table
  puts nothing in order itself. Left without `onSort`, its headings are text.
- **It does not fetch.** It is handed its rows. Loading them, paging them, putting them in
  order and deciding what a failed reply looks like are the page's.

With `--list page` the folder gets that table and the page around it: `<Name>ListPage.tsx`
and `use<Name>ListPage.ts`, and `<Name>Details.tsx`, which draws one record and is what
the page opens a row in. A value that may have one of several shapes is drawn there as the
one it has, wherever the form can fill it in: which shape it is, then that shape's fields,
or the word, or the list. Where the resource can be read one at a time it also gets a page
for one record, `<Name>DetailsPage.tsx` and `use<Name>DetailsPage.ts`, for an address
of its own. Add `--state` and the list's page opens the resource's form too.

```bash
formation resource ./schemas/order.json --api hono --client fetch \
  --state zustand --ui mui --list page
```

```tsx
import { createOrderClient } from "./server/orders/client";
import { OrderListPage } from "./server/orders/OrderListPage";

// Once, outside the component: a new client is a reason to load the list again.
const orders = createOrderClient({ url: "/orders" });

<OrderListPage client={orders} may={{ remove: user.isAdmin }} />;
```

- **It loads its own rows**, a page of them at a time (`pageSize`, 25 unless told), with
  Previous and Next and a line that says where the rows in view are in the whole list.
- **It says what is new**, where the list is followed (`"follow": true` in a project, from
  0.8.0): a line over the table, "2 new", or "2 new, 1 changed" where the records carry an
  `updatedAt`, and a button that asks again.
- **It narrows the list.** Over the table is a control for each field the routes can
  narrow a list by that someone would type or pick a value for: a box for a short piece of
  text or a whole number, and a menu for a choice and for true or false. Nothing is asked
  while they change. Apply (or Enter in any of them) asks for the list as they stand, from
  its start, and Clear empties them. A box of text asks for the records whose text
  contains what was typed (`title.contains`): `milk` finds the titles with milk anywhere
  in them, A to Z in either case. A box the routes have no `.contains` for, and a
  number, ask for exactly the value given. A field of prose (several lines, or room for
  a paragraph) has a box too, from 0.8.2, which asks only for what its text contains:
  nobody types a paragraph to the letter, and a list of messages is searched by a word of
  one. Before that it had no control. A secret has none, and neither
  has a date or a fraction: what is asked of those is a range. A field that
  points at another record (`x-formation-references`) is picked by what that record is
  called, with the combobox the form has (from 0.8.0, in a project): Thread over the
  messages, and Apply shows that thread's. It is drawn where the page is handed the other
  resource's client (`related`, which a created app does) and its records can be listed.
  Where they are not handed over, are refused, or are more than 200 with a label that
  cannot be searched, a key that is a uuid has no control, since a key is nothing a person
  types, and one that is text or a number has a box that asks for exactly that key. A uuid
  that points at nothing has none. Where a search fails while the page is open, the
  combobox takes a key typed or pasted. From 0.8.1 text there that is no uuid is said
  beside it, "Must be a uuid", and is not sent.
- **It narrows the list to a range.** After those controls come two for each field the
  routes narrow a list to a range of, a least and a most, drawn as one group under the
  field's name and each named on its own ("Total from", "Total to"). That is every whole
  number, fraction, day and point in time, the server's own stamps among them and the key
  not. Either may be left empty, and an empty one is not sent. A number is typed, and held
  to the rule the routes read one by: one they would refuse is said beside its control in
  the routes' own words, and nothing is asked until it is put right. A day is picked from
  the browser's own date input (`<input type="date">`; nothing is added to install), which
  is told the first day the routes read and the last (`min`, `max`). What one comes to
  hold that is no such day, a year of five digits where a browser allows it, is said
  beside it like a wrong number, and not passed over as if the control were empty. A
  point in time is picked as a day as well, the day of whoever is looking and not UTC's:
  "from" is sent as the first millisecond of that day in their time zone and "to" as its
  last, so a day the clocks change on is still the whole of it. A range by time of day is
  not drawn. A least above its most is not a mistake: it is asked for as it stands and
  the page says that nothing matches. The ranges are asked for with the rest, on Apply or
  Enter, are kept from page to page, when the order changes and after a save or a
  removal, and are emptied by Clear. A resource with no such field has a page with none
  of this in it.
- **It keeps the filters to one row** (from 0.8.2). A field's control counts as one box
  and a range as two. In the order they are drawn, the first four boxes' worth stay over
  the table with Apply and Clear, and the rest are folded away behind a third button,
  More filters. It draws them under the row, in the same form, and folds them away again
  ("Fewer filters"). Folded away they narrow the list all the same, and the button says
  how many of them hold something: "More filters (2)". Where Apply is refused for one of
  them, they are drawn, since a control says what is wrong with it only where it can be
  seen. A list with no more than a row of controls has no such button. Before 0.8.2 every
  control was drawn, and a resource with a few fields and three ranges began its list
  halfway down the window.
- **It puts the list in order.** The heading of a column is a button where the routes sort
  a list by that column's field. What the routes sort by and the table has no column for
  (a key they mint, say) is not sorted by from the page. A
  press asks for the list from the smallest, a second from the largest, and a third for
  the list in its own order again, each from the list's start. One field at a time, as the
  routes take one: a press of another heading starts with that one. The order is sent with
  every page asked for after it, and with the list fetched again after a save or a
  removal, and it stays when the list is narrowed. The heading's cell says the direction
  in `aria-sort` (`none` on a heading that sorts and is not the sort), so it is not said
  by an arrow alone. A column reached into a group (`Customer email`) has a plain heading,
  and so has every column of a resource whose table shows no field the routes sort by:
  that page holds no order at all. Like what the list is narrowed to, the order is the
  page's own state, and is gone when the page is loaded again.
- **Export hands over the list as a file.** Beside New, where the client has `listCsv`,
  is a button that asks for the list as it is narrowed and in the order it is in, from its
  start and with no `limit`, and hands the browser `<plural>.csv` to save. Where the file
  holds fewer records than the list has, the page says so with the two numbers, over the
  list. A refusal is said there as a failed load is. `may` does not withhold it: whoever
  can see the list can have it.
- **View opens a row's record** in a dialog, drawn by `<Name>Details.tsx`: each field's
  name beside its value, written as the table writes it, with a group under its own name
  and a list item by item, which is what a table has no column for. It is the row the
  list already holds, so nothing is fetched and it is as old as the list. The component
  takes a `record` and nothing else, and can be drawn anywhere one is at hand.
- **A record has a page of its own**, for an app that gives it an address:
  `<OrderDetailsPage client={orders} id={key} back={link} />`. It is handed the key as
  the address holds it (text), asks the client's `read` for the record, and draws it in
  the same `<Name>Details`. A key no record has, and text that could be no key, are both
  answered with a sentence and a button to ask again, and an answer that arrives after
  the address has moved on is not drawn. It imports no router: `back` is a link's
  `href` and `onClick`, from whatever routes the app. Hand the list's page an `onView`
  and its View goes there in place of opening the dialog. A created whole app does both,
  at `/orders/<key>`. Where the record's state has moves (`x-formation-moves`, from
  0.8.0) the page draws a button for each one the record's word allows, and takes a
  `may` prop that says which the viewer may make: see "Who may call it".
- **New and Edit open the form in a dialog.** Edit opens it on the row's record. A save the
  routes find invalid shows each of their messages beside its field, as the form alone
  does. Any other failed save is said in the form, which is what is in front then.
- **Remove asks first.** After a removal the page in view is loaded again, and if that
  emptied it, the page before it.
- **Every reply has a sentence.** Not signed in, not permitted, gone since the list was
  loaded, too large, unreachable, and an answer the routes do not give. The sentences are
  one table in `use<Name>ListPage.ts`, typed by the client's own replies, so a kind of
  reply the client gains later stops the file compiling until it is given one. A page for
  routes that ask nothing of a caller has no sentence about signing in.
- **`may`** decides which buttons are drawn: `create`, `edit` and `remove`, each allowed
  unless it says `false`. View is not among them: whoever can see the list has the row in
  front of them already. It is what the page is told about the person looking, and is not
  access control. The routes' rules are, and someone they refuse is told so on the page
  whatever `may` said.
- **It is written to match the resource.** One with no `delete` has no Remove button and
  no code behind one; one with no `create` has a dialog that only edits. Without
  `--state` there is no form to open, so the page lists and removes, and the run says
  which buttons that left out.
- **What it does and what it looks like are two files.** The hook has no markup and names
  no UI kit; the component is one call to it and then markup. Each can be read without
  the other, and a page of your own can call the hook and draw something else.

Not written yet: a range of a point in time to the hour or the minute (the routes and the
client take `<field>.from` and `<field>.to` to the millisecond; the page draws days), and
a narrowing or an order that is remembered between visits. Nor is a list put in order by
two fields at once, which the routes do not take either.

| Flag                  | Meaning                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------- |
| `--key <field>`       | the field that identifies a record. Default `id`, added when there is none                    |
| `--plural <Name>`     | the plural, when adding an s is wrong (`Person`: `People`)                                    |
| `--operations <list>` | a subset of `list,read,create,update,delete`. Default: all five                               |
| `--out <dir>`         | where the resource's folder goes, default `./src/server`                                      |
| `--web-out <dir>`     | beside `--api axum`: where the TypeScript for a browser goes (below)                          |
| `--logs <how>`        | beside `--api axum`: how a route says why it answered 500 (below)                             |
| `--audit <what>`      | beside `--api`: `writes` (the default) or `reads-and-writes`, to put every read on record too |

### The same resource in Rust

```bash
formation resource ./schemas/order.json --api axum --db postgres --out src
```

`--api axum` writes the resource as a Rust module, for [axum](https://github.com/tokio-rs/axum) 0.8:

```
orders/
  mod.rs          the module's parts
  model.rs        the structs and enums, and the reader that validates a body into them
  repository.rs   the storage trait, and an in-memory implementation of it
  handlers.rs     what each operation answers (status and body), with no axum in it,
                  and what puts an attempt to change a record on record
  routes.rs       the axum binding
  example.rs      two request bodies the reader accepts, and a test that it does
  openapi.rs      with --openapi: the routes described, as part of an OpenAPI 3.1 document
  table.sql       with --db postgres: the same table the TypeScript output has
  postgres.rs     with --db postgres: the storage trait, implemented on it with sqlx
```

A list asked for as CSV is answered by the Rust service with the same bytes the TypeScript
one writes, numbers among them: a fraction that holds a whole number is `12`, as JavaScript
writes it, and not serde's `12.0`. A file of records sent to it is read by a reader of its
own and answered with the same bytes as well, issue for issue and row for row.

```rust
let app = Router::new().nest(
    "/orders",
    orders::routes::order_routes(
        orders::postgres::PostgresOrderRepository::new(pool),
        orders::handlers::ToOutput,
    ),
);
// For tests, and before a database is chosen: MemoryOrderRepository::new()
```

The second argument is where every attempt to change a record is put on record, as it is
for the TypeScript routes: what was tried, on which record, what it was answered with,
and which request it was and where it came from, before the request is answered. Where
it came from is the connection's address, which the routes are handed only if what
serves them hands it over: `axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())`.
Served without that, everything works and an entry has no `peer`. `ToOutput` writes each as a line of JSON on the
process's own output, `Unrecorded` keeps none (for a test), and anything that implements
the `Audit` trait beside them puts entries wherever it likes. A resource with no
operation that changes a record takes no such argument. In a project
(`formation create --template rust-service`) the trait and the entry are declared once,
in `src/app.rs`, and one thing keeps the entries of every resource. Who a caller is, is
declared there too, and a resource whose `"access"` asks who is calling takes a third
argument: how to find out. `formation resource` reads no rules, so what it writes on its
own asks nobody.

It is the same API. The statuses, the bodies, the path and the wording of every issue in
a 422 are the ones the TypeScript output gives, so a client, or a generated form, cannot
tell which language answered. That is checked, not assumed: the golden project generates
both from one schema and compares their answers to about 18,000 request bodies, once with
the Rust service keeping its records in memory and once with it on a Postgres server
(and what the two put on record of the same requests is compared entry for entry), and
the few places they part (a number too large for a double is not JSON to Rust, and not a
number to JavaScript) are a list pinned in that project by name.

So the TypeScript that calls a TypeScript resource calls this one, and the same run
writes it, into a folder of its own, when it is told where (`--web-out`):

```bash
formation resource ./schemas/order.json --api axum --db postgres --out service/src \
  --client fetch --state zustand --ui mui --list page --web-out web/src/resources
```

```
service/src/orders/         the Rust module, as above
web/src/resources/orders/
  schema.ts                 the Zod validator
  model.ts                  the input validator, and the types of a record, an input and a key
  types.ts                  what a list is narrowed and sorted by, a page of one, and an issue
  client.ts                 with --client: the typed client
  index.ts
  OrderForm/                with --state and --ui
  OrderListTable.tsx        with --list
  OrderListPage.tsx         with --list page, and useOrderListPage.ts
  OrderDetails.tsx          with --list page, and OrderDetailsPage.tsx, useOrderDetailsPage.ts
```

These are the files the same flags write beside TypeScript routes, from the same
emitters. The form, both pages and the details are the same text. The client, the table
and the list page's hook differ in one statement: they import from `types.ts` the types a
TypeScript resource declares in `repository.ts` and `handlers.ts`. That module holds
types and nothing else, and it is the only file here a TypeScript resource does not have.
A resource that cannot be listed and takes no body it could refuse has none to declare,
and no `types.ts`.
Nothing in the folder is a server: no repository, no handlers, no routes, no description
of them, no table. It imports nothing from outside itself but the libraries it draws with,
so it compiles in a front end that has never heard of the service. The folder is named as
the path is (`purchase-orders`), and the Rust module as Rust names one (`purchase_orders`).

Beside `--api axum`, `--client`, `--state` and `--list` need `--web-out`, and a run that
asks for one without it is refused with a message that says so: nothing asked for is
skipped quietly. Beside a TypeScript API `--web-out` is refused, because there the web
side is written beside the routes. The two folders are one run. `--dry-run` and `--json`
list the files of both, the routes' first; both are in the manifest; a file edited by hand
in either stops the run before anything is written in the other; and `--force` replaces
in both. They do have to be two: a `--web-out` that is `--out`, or inside it, or around
it, is refused, and so is one that names no folder. With `--ui shadcn`, where the kit's
components were copied to is read from the front end the web side is written into: the
nearest `components.json` from the `--web-out` folder upwards, no further up than where
the command is run.

[`examples/golden-rust`](./examples/golden-rust) has the web side of each of its nine Rust
modules under `web/`. A spec holds its text to the TypeScript resource generated from the
same schema, and another puts the generated client in front of the running Rust service
and takes a record through its whole life with it.
[`examples/golden`](./examples/golden) has one with the form, the table and the pages,
typechecked with no server module beside it.

In a project, the config asks for this and not the flag. A Rust project whose
`formation.config.json` has a `web` section with `out` under it gets every resource
written this way by `sync` and `add`, with the module that lists their pages: see
[A whole project](#a-whole-project). That is also the only way a guarded resource gets a
web side. The one `formation resource` writes is of a resource whose routes are open: the
command reads no access rules, so its client has no reply for a `401` or a `403` and its
page offers everyone everything. Pointed into a project that identifies its callers it is
refused (`project/resource-unguarded`), as `--out` is there, and says where to ask
instead.

`formation resource` writes those files and nothing around them. The front end the web
side is written into (its manifest, its compiler settings, the React app that mounts the
pages) is the crate's own to provide, or a template's: `formation create --template
rust-fullstack` and `--template rust-fullstack-single` make a Rust service with that
package in front of it.

The Postgres repository has very little Rust in it. Each statement selects a row as one
JSON document, built with the same SQL expressions the TypeScript repository selects
with, and takes what it writes out of the input bound as JSON. So Postgres does every
conversion, and it is the same Postgres doing the same conversions whichever language
asked.

With `--openapi` it describes its routes as the TypeScript output does, and it is the
same description: the same paths, statuses and schemas, under the same names, and in the
same order where `serde_json` has its `preserve_order` feature (without it every object
is in the order of its keys, which says the same and reads worse). A
TypeScript resource works its description out when it is asked, from the validators its
routes run. Rust has none to ask, so formation asks them when it generates: it builds the
validator the TypeScript resource would have had, and `openapi.rs` holds what that
validator says of itself, as JSON. `order_open_api("/orders")` reads it under the path the
routes are mounted at. It is written again whenever the schema is regenerated, and not
before: unlike the TypeScript one, it describes the schema as it was then. The golden
project holds what a running Rust service says of each of nine resources to what the
TypeScript module says, part for part. They differ in one status: two writes over one
record at once wait their turn in Rust, so a `PATCH` there, and a `PUT` or a `DELETE`
that names a version, has no `409` to describe. A record's version is each service's own
tag, and the two answer every `If-Match` alike. They refuse alike a write that points at
no record and a delete of what is pointed at, in memory and on Postgres.

Rust has no Zod, so `model.rs` states the schema's rules itself, as code meant to be read:

```rust
let sku = text(
    fields.get("sku"),
    &under(path, "sku"),
    issues,
    &Text {
        min: Some((3, "Must be at least 3 characters")),
        pattern: Some((&ORDER_LINE_SKU, "Invalid format")),
        ..Text::ANY
    },
);
```

The output compiles under clippy with warnings denied, for any subset of the operations,
and is laid out by the project's own `rustfmt` (formation runs it, as `cargo fmt` would,
and stops if there is none: files laid out any other way would count as edited after the
next `cargo fmt`). It needs these crates:

```toml
axum = "0.8"
regress = { version = "0.12", features = ["utf16"] }
serde = { version = "1", features = ["derive"] }
serde_json = { version = "1", features = ["float_roundtrip"] }  # and "preserve_order" with --openapi: see below
# with --db postgres (sqlx 0.9 needs Rust 1.94 or newer):
sqlx = { version = "0.9", default-features = false, features = ["json", "postgres", "runtime-tokio"] }
time = { version = "0.3", features = ["formatting", "parsing", "macros"] }
url = "2"
uuid = { version = "1", features = ["v4"] }
# where a list is followed ("follow": true):
http-body = "1"
tokio = { version = "1", features = ["rt", "sync", "time"] }
```

A route that answers 500 says why (storage that failed) in a line on standard error.
`--logs tracing` writes that as an event of the `tracing` crate instead, at the error
level, for a program whose subscriber writes its logs in a shape of its own. The crate
then has to list `tracing` as well, and the program has to set a subscriber up: with
none, an event is said to nobody. A project says the same with `"logs": "tracing"`
under `"server"` in its config, and one created from the `rust-service` template does.

What the Rust target leaves out, it refuses by name:

- **A schema document only.** JSON Schema or OpenAPI, not an authored Zod schema. A Zod
  schema can hold a rule as code, which generated Rust could not restate.
- **No web side without somewhere to put it.** `--client`, `--state` and `--list` write
  TypeScript, which does not go in a Rust module's folder: they need `--web-out` (above),
  and in a project `"out"` under `"web"`.
- **No unions, and no field only the app can fill** (a required server-owned field with
  no default).

`--select`, `--export`, `--schema`, `--dry-run` and `--force` mean what they mean for
`generate`. `--name` names the resource, and is taken as it is given. Left out, the
resource is named after its schema, with a `Schema` at the end left off. A `Form` at the
end stays (from 0.8.1): a schema titled `Consent Form` is the resource `ConsentForm`,
where `generate` makes the form `ConsentForm` of it. A project synced before 0.8.1 has it
as `Consent`, and is not renamed unasked: `sync` stops and says what to write in the
config. It asks once. A run that goes through notes in `.formation/manifest.json` what it
called each resource, and a name that changes after that is a rename of yours. The record
type is exported under the name, so a name the generated modules
already use for something else (`Record`, `Response`, `Promise`, `Date`, `Row`,
`SqlClient`; the whole list is `RESERVED_NAMES` in
[`packages/resource/src/reserved.ts`](./packages/resource/src/reserved.ts)) is refused
with `resource/name-reserved`. A `--plural` with no letter from a to z and no digit in it
(`顧客`) is refused with `resource/plural-unusable`: the folder and the path are made of
those, and both would be empty. One that has some beside its own letters (`顧客 Customers`)
is fine, and the table is still named by all of it. An enum option holding a character no
storage takes (U+0000, half a surrogate pair) is refused with `resource/option-unstorable`,
by the field that lists it.

The schema needs at least one property: one with none is refused (`resource/no-fields`). A
schema whose only property is its key is fine. A Zod export named exactly like the record
(`export const User = z.object(...)`) is re-exported from `schema.ts`, and from the
folder's `index.ts`, as `userSchema`, so that `User` is the record type's name alone.

Who mints a key follows from the schema. With no `--key` and no `id` field, a uuid `id` is
added and the server mints it; naming a field with `--key` that the schema does not have
is an error, `--key id` included. A key the schema marks read-only or leaves optional is
the server's too: a uuid, or for a whole-number key the next number. The server mints a
text key as a uuid, so a text key with a rule of its own that a uuid does not meet (a
maximum length under 36, a pattern for something else, an email format) is refused with
`resource/key-unusable`. A required key that is not read-only is the client's to mint (a
SKU, a slug). One no URL can address (the empty text, `.`, `..`, a negative number) is
answered 422 at create.

- **One description, three layers.** The validator, the routes and the table are read off
  the same fields, so the API does not accept what the table refuses. Bounds, lengths and
  enum values become `check` constraints; a rule a table cannot check the way the API does
  (a regular expression) is named in a comment above its column and reported on the run. A
  body the schema accepts and no storage could hold (nested more than 64 levels deep, text
  holding U+0000 or half a surrogate pair, a date in the year 0000, a date-time that would
  be stored as the year 10000) is answered 422 before
  anything is stored. A default its own field refuses (one that breaks a bound, a length, a
  pattern or a format, is a URL written with spaces the validator would strip, is of
  another kind or outside the field's options, is a whole number past what a double holds
  exactly, or holds such unstorable text) is applied by no layer, and the run says so
  (`resource/default-ignored`); the exception is a Zod schema's own `.default()`, which
  that schema still applies and the table then refuses. The one rule a default is not held
  to is `multipleOf`: a default off its step is applied as written, by every layer alike.
- **Server-owned fields.** A field the schema marks `readOnly` (a Zod `.readonly()`) is
  left out of what a client may send: the key is minted, `createdAt` and `updatedAt` are
  stamped, and a field that is not required and states a default is filled from that
  default by every repository. Only a field that every record must have and none of those
  fill is asked of your code, through one typed function (`managed`).
- **Errors a form can show.** A rejected body answers 422 with each failing value's dotted
  path (`lines.0.sku`), the same path a generated form binds that field by. A body is
  read only where the request says it is JSON (`Content-Type: application/json`, a
  `charset` allowed), and a file of records only as `text/csv`: anything else answers 415
  with a sentence, and is not read. That refuses a type ending in `+json` and a body with
  no type, and it is half of what stops a page on another site writing a record through
  somebody's browser (Who may call it, above). A body that says it is JSON and is not
  answers 400, and one over 100 kB (`MAX_BODY_BYTES` in `handlers.ts`) answers 413, on
  either framework.
- **A client that cannot disagree with the server.** `client.ts` imports only types, and
  they are the server's own: the record from the model, an issue from the handlers. A
  reply's record is typed as it travels, as `<Name>Wire`: the record with every `Date` as
  the ISO text JSON carries it as. Every call resolves to a reply to `switch` on
  (`created`, `invalid`, `too_large`, `not_found`, and the two no route chose,
  `unreachable` and `unexpected`) and none rejects. In a project that identifies its
  callers, a method whose route asks who is calling can also reply `unauthenticated`, and
  `forbidden` where the rule names roles, where `"records"` says whose a record is, or,
  for `update` and `revise`, where `"moves"` asks a role of a move (from 0.8.0): each
  method has the refusals its own rule can
  give and no other, so the compiler says where signing in has to be handled. Read, update and remove answer
  `not_found` without sending a request when a text or uuid key is `""`, `.` or `..`: a
  URL parser rewrites those addresses, so the request would arrive somewhere else. A
  whole-number key has no such check.
- **A save that does not undo somebody else's.** Every answer that is one record says which
  version of it that is, as its `ETag`: a tag made of the record as it is answered and
  kept nowhere, so there is no column for it and a record written by a migration or by
  another service has one all the same. A `PUT`, a `PATCH` or a `DELETE` sent with that
  tag as `If-Match` writes only over that version, and answers 412
  `{ "error": "changed" }` where the record has been written to since. The client hands
  the version over beside the record (`reply.version`) and takes it back as the last
  argument of `update`, `revise` and `remove`, whose reply is then `changed`. A generated
  list page asks for the record as its form opens on one, sends that version with the
  save, and says so in the form when somebody else saved first. A write that names no
  version goes over whatever is there, as every write once did: `If-Match` is the
  caller's to send, and `If-Match: *` is any record there is. The page holds a save to a
  version and not a delete. The header is read as HTTP writes a list of tags, each in
  its quotes, or as `*` alone: anything else names no version, and is answered 412.
- **One record that points at another.** A field says which resource its value is the key
  of: `"x-formation-references": "Customer"` on the property in JSON Schema or OpenAPI,
  and the same key in a Zod `.meta()`. It is read in a project, where the other resource
  is known because `formation.config.json` lists both schemas, and it is held to three
  things there: that the project has a resource of that name, that the field holds what
  that resource's key is (a uuid, a whole number or text), and that the field is one of
  the record's own and not its key. Otherwise the run stops
  (`resource/reference-unusable`), as it does for a schema read alone by
  `formation resource`: a reference passed over would be a foreign key its author
  believes is there. The column then has a foreign key and an index. A migration drops
  the keys before anything else and adds them after everything else, so two tables may
  point at each other, and a record at another of its own kind. A create or a write
  whose field names no record is answered 422 at that field
  (`There is no customer with this key`); a field that may be null or left out points at
  nothing. A delete of a record something still points at is refused, with what points:
  409 `{ "error": "referenced", "by": { "resource": "Order", "field": "customerId" } }`.
  The client's `remove` replies `referenced` with the same `by`, and the description
  states it beside `conflict`. A project's in-memory repositories (`memoryRepositories()`)
  keep what the foreign keys keep, so a test with no database is answered as one with a
  database is, and a Rust service answers as a TypeScript one does. An example whose
  record has to point says which records it needs first: the app module publishes those
  apart, as `linked`, each with its `needs`, and a created project's tests make the
  records needed and then ask what a foreign key keeps. Refusing is the one rule for a
  delete: no record is deleted along with another, and no field is blanked. In a
  project's web app the field is labelled by the record where its schema gives it no
  `title` (from 0.8.2): `roomId` is "Room", where it was "Room Id". The record pointed at
  is shown by what it is called: a resource's
  `label` in `formation.config.json` names the top-level field (text or a number) a
  record is known by, and left out it is the first of `name`, `title`, `label` and
  `displayName` that is required text, or none, and then the key is shown
  (`resource/label-unusable` for one that names no such field). `src/web/pages.tsx`
  hands each list page and record page the other resources' clients (`related`); a
  page asks each for its first 200 records, and then for any key in view that was not
  among them, one at a time, and shows the label, linked to that record's own page.
  The form picks the record with a combobox (from 0.6.0): a box that shows the label
  of the record held, and drops a list of records that narrows as somebody types.
  Where those 200 were all there are, what is typed narrows them in the browser, by
  the rule `.contains` has on the server (A to Z in either case, nothing else folded).
  Where there are more and the other resource's label is text its list can be asked
  about (`<label>.contains`), what is typed is asked of the server once it has stood
  for 250 ms, 20 records at a time, and an answer to an earlier question is dropped;
  either way the records come in the order of their labels (`sort=<label>`);
  the list ends with "Showing 20 of 134. Type to narrow it." where it shows only some.
  It is the ARIA combobox pattern (Down, Up, Enter, Escape, and a polite live region
  for "Searching...", "No customer found." and that line), MUI's `Autocomplete` under
  MUI and shadcn's `Input` over a Radix popover under shadcn. The generated form takes
  `choices` (`{ [field]: { kind: "known", choices } | { kind: "asked", ask, labelOf } }`,
  the type `PickFrom` in its `controls.tsx`), can be emptied where the field may be,
  and keeps the record the field holds even where no list holds it, by its label
  where the page knows it. Past 200 records whose label is a number, a choice, or
  missing, a page that is not handed the other resource, or a list that is refused,
  the key is typed as before. A record
  that somebody else changed while it was being edited is not saved over: the form
  keeps what was typed, and the save is answered `changed` without being sent.
- **A keyword of formation's own is read or refused.** A key of a schema that starts
  `x-formation-` and that nothing reads (`x-formation-refrences`) stops the run
  (`schema/keyword-unknown`), and so does one said of something that is not a field (a
  list's items, the schema itself) or holding what it cannot mean
  (`schema/keyword-unusable`). Every other key nobody reads is the document's own and is
  passed over; these are written for formation to act on, and a hint that is misspelt
  and passed over is a rule its author believes is kept.
- **A seam, not a framework.** The handlers call a repository _type_. Swapping the
  in-memory repository for Postgres does not touch them, and one spec is run against both
  to pin what must not differ: the order of a list (oldest first where records are
  stamped, then by key), the order it is put in when a `sort` is asked for, the records
  that are in a range of a number or a date, the records that follow a cursor in each
  order, the records whose text contains some (A to Z in either case and nothing else
  folded, which no database setting changes), the
  spelling of a date-time, the case of a uuid, and that a number is never handed out twice. A stamp is
  compared to the millisecond, which is as fine as a record shows one, so two records
  created within one millisecond list by key in every repository.
- **Every framework serves the same API.** What an operation answers, down to the status
  code, is in `handlers.ts`, which imports no web framework. `routes.ts` only hands a
  request's parts to a handler and sends back what it says, so it is the one file that
  differs between `--api hono`, `--api express` and `--api fastify`, and the same spec
  passes on all three. The handlers are plain functions, so they also run where there is no
  router at all: a serverless function, another framework's route file. Where the
  frameworks still differ is in what each settles before a handler is asked. Express
  inflates a compressed body and decodes it by the charset the request declares, refusing
  one it does not know; Hono and Fastify read the bytes as UTF-8 and look at neither
  header. Express answers `OPTIONS` itself (200 with an `Allow` header), where Hono and
  Fastify answer 404. And Fastify, with routes registered on it by hand, answers a path it
  cannot decode (`/orders/%zz`) itself, with a 400, where the others hand the key to a
  handler (404); a project created on Fastify does not differ there, because the app
  module generated for it has the instance rewrite such a path first.
- **An address is spelled one way** (from 0.9.0). Left to itself each framework takes some
  other spelling of a path for it. Hono and Fastify decode a path before they look for a
  route, so `/%6Frders` was `/orders`. Express takes any case and a slash after a path
  (`/ORDERS`, `/orders/`), and Fastify the slash. What serves a Hono app works out a
  step that goes nowhere, so `/a/../orders` arrived as `/orders`. No rule of formation's is
  passed that way: who may call is decided in the handlers. A rule made in front of the
  service by the path is: a proxy that keeps `/orders` to one network was never shown
  `/ORDERS`. So the app
  module of a created project answers each of those as a path nothing is at (404), on all
  three. A key is not a word of the route: `/tags/50%25` is still the tag `50%`, and a
  key sent with more of it encoded than has to be is the same key. On Hono this is the
  app's to say (`new Hono({ getPath })`), so an app of your own that mounts `createApp`'s
  is made with it too; routes mounted by hand, on any of the three, answer as the framework
  does.
- **A record to try it with.** `example.ts` holds a body that creates a record and a body
  that replaces it, both made from the schema's own rules and typed as what the validator
  is given, so an example that has gone stale does not compile. A created project's tests
  take every resource's example through create, read, list, replace and delete, in memory
  and on Postgres, without a line written by hand. Where the rules do not say what a valid
  value is (a refinement, a field with no type), state `examples` in the schema and they
  are used as written; where no example can be made, the run says which field stopped it.
- **And what is wrong with one, a rule at a time.** The same file lists changes to that
  body, each of which breaks one rule the schema states: a field left out, a text one
  character too long, a number under its least, a value that is no option. A created
  project's tests send every one and want a 422 that names the field, so a validator that
  has lost a rule fails them, in TypeScript and in Rust. A rule written as code (a
  refinement), one inside a nested value and a length past 1,000 characters have no case,
  and are yours to test.
- **A description that cannot fall behind.** `openapi.ts` does not restate a schema. When
  the document is asked for, it asks the validators the routes run for their JSON Schema,
  so a field added to the schema is in the document with nothing regenerated. It says what
  JSON Schema has words for. A refinement or a transform in an authored Zod schema is
  enforced by the server and not described, so a body the document allows can still be
  answered 422. A record's path is written `/orders/{orderKey}`, the parameter named for
  its resource. A created project serves the whole API's description at `/openapi.json`. It
  is checked two ways: against the OpenAPI specification's own schema, and by validating
  the server's real answers against what the document says of each.

What this does not do yet (rules about records in Rust; a
table of its own for a nested list, or for a link between two resources; a filter by any
of several values; a search across fields or with an index behind it) is listed in
[`docs/product.md`](./docs/product.md), with the plan for the whole project generator this
is the first server-side piece of.

## For coding agents

A model that writes a form or a CRUD service by hand spends its output on code that follows
mechanically from a schema, and spends it again on every change. formation is the other
trade: the agent writes or finds the schema, runs one deterministic command, and the code
compiles as written.

| From this schema (bytes) | Generated                                         | Bytes  | Ratio |
| ------------------------ | ------------------------------------------------- | ------ | ----- |
| `profile.ts` (2,304)     | a form: zustand + MUI 9                           | 36,944 | 16.0x |
| `order.json` (2,122)     | a form: zustand + MUI 9                           | 29,191 | 13.8x |
| `order.json` (2,122)     | a server side: Hono + Postgres + client + OpenAPI | 54,232 | 25.6x |
| `product.json` (1,045)   | a server side: Hono + Postgres + client + OpenAPI | 53,516 | 51.2x |
| `ticket.ts` (866)        | a server side: Hono + Postgres + client + OpenAPI | 48,603 | 56.1x |

Measured from the committed golden output; `pnpm measure` reruns it. Bytes rather than
tokens, since a token count depends on the tokenizer, but the ratio does not.

Three things make the generators usable without a person in the loop:

- **`formation describe`** prints the whole CLI as JSON: every command and flag (read off
  the program that parses them, so it cannot fall behind), every value a flag takes with
  `available` or `planned` beside it (read off the registry), the files `generate` and
  `resource` write, and what each field of a run's result means.
- **`--json`** on every command that generates (`generate`, `resource`, `create`, `sync`,
  `add`, `adopt`, `schemas`, `upgrade`), and on `check-template` and `suggest`, prints one document on stdout and nothing
  else there: the generated files, every diagnostic, and on failure a `problem` that says what kind of failure it was. `usage`:
  fix the command or the project's config. `input`: fix the schema. `blocked`: decide
  about edited files. `io`: the file system refused, so fix what the message names. `bug`:
  formation's own fault. A command line the parser refuses, `--help` included, is that
  document too, and whatever a schema module prints goes to stderr. Every failed run exits
  1; what kind of failure it was is `problem`, never the exit code.
- **`@formationjs/mcp`** is an MCP server with the tools `describe`, `generate_form`,
  `generate_resource`, `create_project`, `check_template`, `add_resource` and
  `sync_project`. A tool that generates writes
  the files and reports each one's path and size, not its text: handing generated code back
  to the model would spend the tokens the generator just saved. `add_resource` and
  `sync_project` take the project's `directory`, relative to the server's, and the result
  of `create_project` names the value to pass. Nothing leaves the directory the server was
  started in: a schema, an output directory, a project's directory, and every path a
  project's `formation.config.json` names are refused when they lead outside it, as
  written or through a link. A formatter's settings are found above it too, as the
  formatter looks for them, and two of them are run, by a dry run too: a Prettier
  configuration that is a module, and the `rustfmt` a `rust-toolchain.toml` names. An
  argument a tool does not have is refused before the tool does anything, with the ones it
  has and the one likely meant (from 0.8.0), so a misspelt `write` is never a run that
  writes. Runs in one server take turns.

```json
{
  "mcpServers": {
    "formation": { "command": "npx", "args": ["-y", "@formationjs/mcp"] }
  }
}
```

[`skills/formation`](./skills/formation) is a skill that teaches an agent when to reach for
the generators, how to shape a schema to get the output it wants, and what to do with what a
run reports. Its `SKILL.md` is short and is what an agent reads first. It names the file in
`reference/` to read for each task, so give an agent the whole folder.

The packages are on npm, under `@formationjs`, with `create-formation` beside them:
`npx @formationjs/cli`, `npx @formationjs/mcp` and `npm create formation`.
[`docs/releasing.md`](./docs/releasing.md) says how a release is made. From a checkout, the
built binaries are `node packages/cli/dist/bin.js` and `node packages/mcp/dist/bin.js`.

A project they create installs from the registry: one from a TypeScript template names
`@formationjs/cli` in its package.json. Tried with 0.1.0, the first release, on a project
created by `npm create formation` outside this repository as an app that checks tokens:
`npm install`, three resources added with the installed `formation add`, the type check,
the project's tests, `npm run dev` with somebody signed in and a record made through its
form, and `docker build` all passed. Its CI workflow has not run on GitHub yet.

What is on npm is the last release, and a checkout is ahead of it. To try a change to
formation in a project before it is released, put the packages in the project:

```bash
pnpm build
pnpm local-packages ../my-app
cd ../my-app && npm install
```

That packs every package into the project's `vendor/formation` (under a megabyte), has
its package.json name those files, with an override for each so that none is asked of a
registry wherever it turns up in what is installed, and adds one line before each install
in its Dockerfile. Commit the folder and the lock file with the project. It then installs,
builds its image and passes its own CI wherever it is taken, with nothing of formation's
asked of a registry; its other dependencies still are. Tried on a created app outside this
repository: every step of the project's own CI workflow (`npm ci`, the type check, the
tests, the build, the SBOM, `npm audit` and `docker build`) and `npx formation sync`
all passed. A Rust project installs nothing from npm and is left as it is.

Run it again when the checkout has changed, and `npm install` after it. The files go in a
folder named for what is in them, so changed packages have a changed path. That is what
makes npm take them up: given the same path it installs the old files out of its cache,
`npm ci` passes on that machine, and the image fails to build on a checksum. Run again
with nothing changed, the project is left exactly as it was.
`scripts/local-packages.mjs` says how a project goes back to a released version.

## What a schema's text may hold

A schema is text somebody else wrote: a vendor's API description, a file a model drafted,
a column list pasted out of a spreadsheet. Some characters in it cannot be seen, or cannot
be told from a plain space: a zero-width space, a mark that turns round the direction a
line is read in, a no-break space, a control character, a private-use character. In
generated code one of them is a name that is not the name a reviewer reads, or a line that
says something other than what it shows. So a schema's text is sorted in two, by what it
is:

- **A name has to be plain.** That is a property name at any depth, the schema's name,
  `--name`, `--plural`, a file type, the property a union is told apart by, every key and
  string of `formation.config.json`, and a path given to `add`. One such character in any
  of them is an error (`schema/hidden-character`, or `project/config-invalid` for the
  config) that says where it is and which character by number and name
  (`U+200B (zero-width space) at character 3`). Nothing is written. So is a name that
  begins with a combining mark, which is drawn on whatever happens to stand before it, and
  one that holds the replacement character U+FFFD, which is what a decoder writes for bytes
  that were not UTF-8: a file somewhere, one a Zod module imports, is in another encoding.
  And so is a name with a code point the running Node's Unicode has no character for
  (below).
- **A keyword that such a character spoils is refused too**, and only that. A key of a
  schema that would be a keyword of JSON Schema or OpenAPI, or one of formation's own,
  without the character (`maxLength` with a zero-width space in it) is no keyword as it
  stands, and the limit it was written to set would not be set. An entry of `required`
  that names no property of its schema for the same reason is refused likewise; one that
  is a property's own name is said once, of the property. Any other key is the document's
  own and is left alone whatever it holds, an `x-` extension in any language included.
- **A value, and anything that is shown, is data and is kept exactly.** That is an enum
  option, a `const`, the value a union is told apart by, a key of a discriminator's
  `mapping` (which is such a value), a default, an example, a
  description, a title, an option's label and a pattern. Such characters have honest uses
  there: a joiner inside a Persian word or an emoji, a direction mark in Arabic or Hebrew,
  a no-break space in French. They are never written as themselves. Every generated file
  writes them as an escape in its own language: `\u{202E}` in a TypeScript string and
  `\u{202e}` in a Rust one, a string expression where JSX text or an attribute would have
  held one, a four-digit `\u202e` in JSON, an `E'...'` string in SQL. A comment has no
  escapes, so in TypeScript and SQL it shows `<U+202E>`; a Rust doc comment is read as
  Markdown and published in the API's description, and holds `\u{202e}`. The string the
  code holds when it runs is the schema's, character for character, and the run says once
  which pieces of text were written that way (`schema/text-escaped`). Where the text is a
  value that is compared, the characters are part of the value: whoever types the option
  back has to type them too.

What cannot be seen is decided by Unicode's own tables and not by a list: every control,
format, private-use and surrogate code point, every separator but the plain space,
everything Unicode marks as ignorable by default, the sixty-six noncharacters, the blank
braille pattern and the object replacement character. The marks Arabic and Syriac write
before a number (U+0600 and its kind) are format characters that are drawn, and are let
be.

A code point that is not assigned is not among them: nothing hides in one, and what is
unassigned depends on the Unicode a Node carries. What is done with one depends on where
it is:

- **In a name it is refused** (`schema/hidden-character`), in a sentence of its own: this
  Node's Unicode has no character for it, and a newer Node may. What is written from a name
  depends on what its characters are (a column's name is split where a small letter meets a
  capital, a Rust identifier holds what Unicode calls a letter), so a Node that does not
  know the code point and one that does would name the same column two ways. Refused, the
  difference between them is that one writes and the other says why it does not.
- **In a value it is written as itself**, by every Node alike.

**What depends on the Node's Unicode version, then.** Measured between Node 22.14.0, which
carries Unicode 16.0, and Node 22.23.5 and 26.13.1, which both carry Unicode 17.0 (the
Unicode changes inside the Node 22 line): 4,803 code points were assigned, among them
4,644 letters (`\p{L}`), 42 marks (`\p{M}`) and 13 numbers, which is 4,647 more code
points that may start a Rust identifier (`XID_Start`) and 4,699 more that may continue one
(`XID_Continue`). No control, format, private-use, surrogate or separator code point was
added, no noncharacter, and nothing ignorable by default, so what cannot be seen was the
same set under both. A project generated again under a different Node can differ in these
cases and no others:

- a **name** with a code point the older Node does not know: the older Node refuses it and
  the newer writes it;
- a **value** with such a code point: both write the same string, and a Rust service holds
  the field as an enum under the Node that knows the option's letters and as `String`
  checked against the list under the one that does not (as on every earlier version);
- a value with a code point that a later Unicode makes a format character or a space
  outside the ranges already reserved for ignorable ones: the Node that knows it writes an
  escape and the older Node the character itself, which is the same string in other bytes,
  and only the newer says the schema holds one. None was added between 16 and 17. It has
  happened: the controls of Egyptian hieroglyphs were added in 2019 and 2022;
- a letter Unicode already had and has since changed. Between 16 and 17 that is three:
  U+0295 stopped being a lower-case letter, so a property name with a capital straight
  after it is one word in a column's name under the newer Node and two under the older;
  and U+A7D3 and U+A7D5 were given capitals, so a Rust type or variant named for a word
  that begins with one is spelled with the capital under the newer Node;
- which pairs of values are warned of as drawn alike (below), where one is a symbol with a
  variation selector after it: Unicode 17 took 689 symbols out of `Extended_Pictographic`.
  Only the warning differs, and nothing that is written.

Two texts that stand side by side and read as one are spoken of together, and what is done
depends on what they are:

- **Two names are refused** (`schema/look-alike`): two property names of one object, two
  entries of one list or two keys of one object in the config. A name cannot hold what
  cannot be seen, so two read as one when they are equal once Unicode's compatibility
  forms are set aside (NFKC): `name` beside the same word with a full-width n, `m2` beside
  the same with a superscript two, `café` composed beside decomposed. The way out costs
  nothing: rename one, and the refusal says so.
- **Two values are written, with a warning** (`schema/look-alike-values`): two options of
  one enum, the values two shapes of one union are told apart by, two keys of one
  discriminator's `mapping`. A value is stored: rows hold it and other systems send it, so
  the way out of an error would be to change data. Both are written exactly as given and
  stay two values, and the warning says which two, by their code points.

Which values are warned of: two different values that are drawn alike, where at least one
of them is not plain. Plain is text in Unicode's normal form NFC that holds nothing but
what is drawn, the plain space, a tab and a line break. Two plain values are never
compared, whatever their spacing: `a b` beside the same with two spaces, `admin` beside
`admin` and a space, `- item` beside the same indented, a paragraph beside the same words
on one line, a tab beside a space. Whether those ought to be two values is the schema's
business; formation writes both, tells them apart as it always did, and says nothing of
their likeness. So a schema whose values are typed text (spaces, tabs and line feeds
between what is drawn) generates, for them, the same files and the same diagnostics as
before any of this existed. A carriage return in a value is plain here too, in that it is
compared with nothing; it is still written into SQL as an escape and said
(`schema/text-escaped`), as before this rule, because no file can be trusted to keep one.

Drawn alike means equal, in NFC, once every blank is read as one space (a no-break space,
a thin space, a blank braille cell, a Hangul filler), no blank is counted at either end,
and what cannot be seen is taken out (a zero-width space, a soft hyphen, a direction mark,
a control, a private-use character). So these are warned of: `admin` beside `admin`
followed by a no-break space or a zero-width space; `on hold` beside the same with a
no-break or a thin space; `café` composed beside decomposed; `K` beside the Kelvin sign; a
Hebrew word beside the same with a direction mark; `coop` beside the same with a soft hyphen
inside; an empty option beside one that is a single zero-width space.

What shapes the writing beside it is kept in the comparison where it does that, and taken
out where it does nothing. A joiner, a variation selector, the Mongolian vowel separator
and a tag character are kept in a value that has a letter outside the Latin script or a
pictograph (an emoji, a regional indicator, the black flag, a keycap): a Persian word with
and without its non-joiner, a heart with and without its emoji selector, a kanji in two
registered forms, a keycap with and without its selector, the flags of England and
Scotland are pairs of honest values, and nothing is said of them. In any other value they
draw nothing, so `admin` followed by a non-joiner, by a variation selector or by tag
letters that spell another word, and `1` followed by an emoji selector, are warned of
beside the plain one.

A compatibility form is another text, visibly: nothing is said of `m2` beside the same
with a superscript two, `TM` beside the trade mark sign, three dots beside an ellipsis,
half-width beside full-width kana, or a full-width letter beside the plain one, as values.

Neither comparison sets case aside: `État` and `état`, `Masse` and `Maße`, `Name` and
`name` are two texts that anybody can tell apart. A name longer than 1,024 UTF-16 units is
compared as it is written. A value is measured after the blanks and the unseen characters
are out of it, so padding one with them does not put it past the bound; a value that is
still longer than 1,024 units is compared with nothing.

**What is not judged at all:** letters and punctuation of different scripts or blocks
that are drawn alike. `admin` with a Cyrillic а beside the Latin word, a whole word in
Cyrillic that looks like a Latin one, a hyphen-minus beside a hyphen (U+2010): none is
caught, as names or as values. A property name with Latin letters and Cyrillic or Greek
ones in one word is written, with a warning (`schema/mixed-script`), and that is all that
is said. Unicode's table of characters that can be taken for one another is not in the
language, and formation takes on no dependency to carry one.

A name that is not in Unicode's normal form NFC is written as it stands, with a warning
(`schema/not-normalized`) that gives the NFC spelling: the two draw alike and do not
compare equal, so the name typed somewhere else may not be this one.

**Honest text that is still refused in a name, and the way out.** Some writing needs these
characters inside a word, and a property named in it is refused:

- Persian and Urdu, where a zero-width non-joiner separates the parts of a word;
- Hindi, Bengali, Sinhala and the other Indic scripts where a joiner or non-joiner chooses
  the form a conjunct takes;
- Mongolian, with its variation selectors and vowel separator;
- an emoji made with a joiner or a variation selector;
- a name with a no-break space, a narrow one as French puts before `?` and `:`, an
  ideographic space (U+3000), or a soft hyphen;
- two sibling names that differ only in being composed or not (NFC and NFD), or by a
  compatibility form (full-width and not, `m2` and `m²`).

Nothing else an honest schema holds is refused for what its text looks like. A value is
never refused for it: see above.

A name in letters newer than the Unicode the running Node carries is refused too, by that
Node and not by a newer one: Unicode 17 added 4,644 letters that Node 22.14 does not know.
Run formation with a Node that knows them, on every machine that generates the project, or
do as for the rest.

The way out is the same for all of them, and the refusal says it first: give the property
a plain name, and put the text as it is written in its `title`. A title is data, kept
exactly and shown as the field's label. For the schema itself, give it a plain name with
`--name` (or `"name"` in the config), and its title stays as written. Half of a surrogate
pair is refused in every name, and in every value and every text that is kept: no file in
UTF-8, no column in Postgres and no string in Rust can hold it. Where a schema's own text
is only quoted back in a reason (a `type` nobody knows, a `$ref` that leads nowhere, a
`format`), the half is shown as `<U+D800>` and nothing is refused for it.

A line break is plain in any text that is shown, and so are a line break and a tab in a
default, an example or an option. A tab in SQL, and in the quotes of an attribute of a
generated component, is written as itself, as it always was. In a string of generated
code it is written as `\t`, and in a comment as a space. So a tab in a title or a
description is written otherwise than it once was: it used to stand in the comment as
itself, and between two tags, where the formatter made a space of it and the label lost
it.

A schema file and the config are read as UTF-8, strictly. One byte-order mark at the very
start, which Notepad and Windows PowerShell 5.1's `Out-File -Encoding utf8` write, is
skipped. Two are refused: the second is a character nobody can see, in front of the
document. A file in UTF-16, which is what Windows PowerShell 5.1 writes with `>` and with
a plain `Out-File`, is refused with the way to save it as UTF-8; one in UTF-32 is told
that it is; one with a null among its first four bytes and no mark is told it is probably
one of the two; and a file with bytes that are no UTF-8 is refused and not guessed at. The
answer is the same for a JSON schema, a YAML one, an OpenAPI document, a Zod module, the
config and a template's manifest. A file a Zod module imports is read by the module
loader and not by formation, which is why a name with U+FFFD in it is refused.

A run says a bounded amount, whatever a document holds. Text quoted in a message is cut to
sixty characters, or two hundred where a reason quotes a `type`, a `$ref`, a `format` or a
keyword's value, so that an ordinary URL is still quoted whole. After twenty diagnostics
of one of these codes (`schema/hidden-character`, `schema/look-alike`,
`schema/look-alike-values`, `schema/not-normalized`, `schema/mixed-script`,
`project/config-invalid`) the rest are counted and not listed. That bound is per schema
and per pass, not per run: a project of thirty schemas can say thirty times as much, each
time about a schema it names. Where the rest are warnings, the line that counts them is a
summary of them and not only a count, so that twenty somebody planted cannot bury the
twenty-first. It gives every distinct character outside plain ASCII in the texts it
leaves out, by number and the gravest first (a direction mark, then a tag character, then
anything else that cannot be seen, then a blank that is not the plain space, then a letter
of an alphabet drawn like Latin, then other letters), up to twenty-four of them; and then
what each is about, as far as a thousand characters go. Past the twentieth that line is
all that is said, so read it. The one warning
about kept text (`schema/text-escaped`) names eight places, gravest first (a direction
mark, then a tag character, then a control, then any other invisible character, then a
blank), and says of the rest how
many hold each kind and which code points are in them. Everything printed to a terminal,
a path and a mistyped flag included, shows such a character as `<U+202E>` and never as
itself: an escape typed on the command line is shown as `<U+001B>` even where it spells a
colour, since the only colours a terminal is sent are the ones formation put there.

A Rust service names an enum's variant for the option where the option's letters make a
name, in any alphabet. rustc has three lints for identifiers that are not ASCII
(`uncommon_codepoints`, `mixed_script_confusables`, `confusable_idents`), which speak for
some alphabets and not for others (Cherokee, Mongolian, full-width letters, a Greek word
of letters Latin also has; not Persian, Hindi, Korean, Japanese, Cyrillic), and it honours
an `allow` for them only at the root of the crate. That is `src/lib.rs` or `src/main.rs`,
which is yours: formation writes it once in a new project and never for a lone module. So
where a name it wrote is not ASCII, the run says so in a note (`emit/identifier-lints`)
that gives the line to put there if one of them fires and the project denies warnings. A
schema whose names and options are ASCII gets no note, and its Rust is what it always was.

That no generated file holds one of these characters is a law (`laws/characters.test.ts`),
held for every API framework, state library and UI kit, for every code point Unicode puts
in these classes, and by a scanner the law keeps apart from the generator's own. That the
escapes are the strings they stand for is held by running them: the TypeScript by the
engine, the SQL by a Postgres. The Rust is read by Rust's rules in the laws, and compiled
in `examples/golden-rust`, whose schema has options in Persian, Hindi and Korean spelled
with these characters.

## What the names mean

A few of the things formation decides about a schema are decided by what a name means, and
all a generator has for that is a rule about spelling. The plural of `Person` comes out
`Persons`. A read-only date is stamped by the server when it is called `createdAt` and not
when it is called `dateCreated`. A record with no `id` is given one, though it has a `sku`. A text
called `notes` gets one line, and one called `apiToken` is a column of the list.

The rules stay as they are: they are the same on every machine and need nothing but the
schema. `formation suggest` is a second opinion on them, for whoever is writing the schema:

```text
$ formation suggest schemas/employee.json
Asked jev-1.14.0 45 questions about Employee

  key employeeNumber
    "employeeNumber" reads as what identifies one Employee. Without --key, formation adds
    an "id" of its own and "employeeNumber" is a field like any other.
    --key employeeNumber  (0.74)

  created-at dateCreated
    "dateCreated" reads as the time a record was created. formation stamps that itself only
    on a read-only field named created, createdAt or createdOn; this one it leaves to the client.
    the name createdAt, and "readOnly": true  (0.9, 0.03)

  secret apiToken
    "apiToken" reads as a secret that grants access. As the schema stands, a form takes it in
    the clear, a list shows it as a column, and the list can be narrowed by it.
    "format": "password"  (0.95)

  multiline notes
    "notes" reads as free text of several lines. As the schema stands, a form gives it a
    one-line input, and the list can be narrowed by its exact value.
    "format": "multiline"  (0.9)
```

It asks [TypeSafe](https://typesafe.ai)'s Jev, a model that answers a typed question with a
probability and writes nothing. The work is split three ways, and the split is the design:

- **Code says what is possible.** Which fields could be a key, which plural a resource would
  take, which names are already stamped: each is asked of the generators themselves.
- **The model judges meaning**, one small question about one field at a time.
- **Code decides.** A likelihood from 0.7 up is a yes and one under 0.3 a no; an answer
  between them is no answer and suggests nothing. The numbers beside each change are the
  answers it rests on.

It suggests a plural (`--plural People`), a key (`--key sku`), a date that reads as when a
record was created or last changed, a text that reads as several lines, as a secret, or as a
government-issued number that identifies a person. It is a reading of names and can be
wrong, which is why it prints and does not write.

**It is the one command that uses a network, and no other command reads what it says.** A
suggestion is taken by passing the flag or editing the schema, and the project is then
generated as it always is, from the schema and the flags alone. Where there is no network
to be had, or no outside service may be sent anything, nothing is lost but the second
opinion: `generate`, `resource`, `create`, `sync`, `add` and `check-template` never
make a request. A test reads the source of every package and holds that one module, which
only `suggest` uses, is the only one that names `fetch` or imports anything that opens a
connection.

What is sent to `api.typesafe.ai`: the record's name and description, and each field's name,
what it holds (text, a date, one of these options), and the title and description the schema
gives it. No default, no example, no pattern, no path, and nothing of the project. To see it
before any of it leaves, `formation suggest <schema> --dry-run` prints the request word for
word, sends nothing, and needs no key; `--json` carries every request that was sent, answered or not, in
`suggested.requests`. The key is read from the environment variable `TYPESAFE_API_KEY` and
is in nothing the command prints. `--key` and `--plural` say what is already settled, which
is then not asked about, and `--model` names another version of the model than the one the
questions were written against.

## Why it's built this way

The naive design — one template per (framework × state library × UI library × test runner)
— is a cross-product in the thousands. This is built as a compiler instead, with two IRs:

- **FormIR** — what the form _means_: fields, constraints, messages. Produced by ingest.
- **ComponentIR** — props, hook calls, and an element tree, still framework-neutral.

A state adapter emits the state module and describes the hooks it exports. A UI adapter
builds controls against that description, never against the state library itself. A
framework printer turns ComponentIR into source. So zustand does not know about MUI, MUI
does not know about zustand, and adding either a state library or a UI kit is one package.

## Packages

| Package                              | What it owns                                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `@formationjs/core`                  | FormIR, ComponentIR, the adapter contracts, the assembly walk                             |
| `@formationjs/registry`              | Which stacks exist and which combinations are legal                                       |
| `@formationjs/ingest-json-schema`    | JSON Schema and OpenAPI documents → FormIR                                                |
| `@formationjs/ingest-zod`            | Zod modules → FormIR, through the project's own zod                                       |
| `@formationjs/schema-zod`            | FormIR → a Zod validator, for inputs that have none                                       |
| `@formationjs/state-kit`             | What every state adapter emits alike: values, paths, handles                              |
| `@formationjs/state-zustand`         | State adapter: a self-contained zustand store                                             |
| `@formationjs/state-formstand`       | State adapter: a formstand form and hooks over it                                         |
| `@formationjs/state-react-hook-form` | State adapter: a react-hook-form form and hooks over it                                   |
| `@formationjs/state-tanstack-form`   | State adapter: a TanStack Form form and hooks over it                                     |
| `@formationjs/ui-kit`                | What every UI adapter emits alike: control names and props                                |
| `@formationjs/ui-mui`                | UI adapter: MUI 7 and 9                                                                   |
| `@formationjs/ui-shadcn`             | UI adapter: shadcn/ui, on its Field components                                            |
| `@formationjs/framework-react`       | ComponentIR → TSX                                                                         |
| `@formationjs/cli`                   | The `formation` command: generate, resource, create, sync, add, suggest, describe, wizard |
| `@formationjs/resource`              | The Resource IR: a schema read as a stored entity                                         |
| `@formationjs/server-kit`            | What every server adapter emits alike: model, repository, handlers, OpenAPI               |
| `@formationjs/api-hono`              | API adapter: Hono routes for a resource                                                   |
| `@formationjs/api-express`           | API adapter: Express routes for a resource                                                |
| `@formationjs/api-fastify`           | API adapter: Fastify routes for a resource                                                |
| `@formationjs/api-axum`              | API adapter: a resource as a Rust module for axum                                         |
| `@formationjs/api-spring`            | API adapter: a resource as Java classes for Spring Boot                                   |
| `@formationjs/db-postgres`           | Database adapter: a Postgres table for a resource                                         |
| `@formationjs/client-fetch`          | Client adapter: a typed fetch client for a resource's routes                              |
| `@formationjs/project`               | The project config file, and the templates a project starts from                          |
| `@formationjs/mcp`                   | The generators as MCP tools, for coding agents                                            |
| `create-formation`                   | `npm create formation`: `formation create` under that name                                |

Planned: `plugin-kit`, more `ingest-*`, `framework-*`, `state-*`, `ui-*`, `tests-*`.

## Develop

```bash
pnpm install
pnpm build        # tsc --build across the workspace
pnpm typecheck:tests  # the types of every test, which the build leaves out and vitest does not read
pnpm test         # unit tests, straight from source, and the laws
pnpm laws         # the laws alone: claims held against schemas made at random
pnpm golden       # build, regenerate examples/golden, typecheck and run every target stack
pnpm golden:rust  # the Rust target: regenerate, clippy, and compare with the TypeScript service (needs cargo)
pnpm golden:java  # the Java target: regenerate, lock its dependencies, build and test with Gradle, and compare with the TypeScript service (needs JDK 17 or newer)
pnpm golden:app:java  # the Java project template: recreate it, build and test it with Gradle offline, run the jar, and plant faults in it (after golden:java)
pnpm golden:supergraph  # one gateway over a subgraph in Rust, one in Java and one in TypeScript (needs cargo and JDK 17 or newer)
pnpm clean-room:java  # a created Java project from what would be published: its image, and compose with Postgres (needs Docker)
pnpm golden:app:rust  # the Rust project template: recreate it, lint and test it, run the program, and its app in a browser (one step takes openssl, and is skipped without it)
pnpm check:packages   # every tarball holds what its manifest's exports, bin and files promise
pnpm check:advisories # no version a template names, or a lock file holds, has a known vulnerability (asks osv.dev)
pnpm check:images     # every image a template is built on is pinned to the digest its tag names today (asks the image's registry)
pnpm verify           # all of the above, one after another, one run at a time

node packages/cli/dist/bin.js generate examples/golden/schemas/order.json \
  --state zustand --ui mui --dry-run
```

`pnpm verify` is what to run before a change is pushed: the build, the formatting check,
the unit tests, the three checks and the golden suites, each after the one before, with
a line for each at the end. `--only golden:server` runs one step, and `--no-rust` leaves
out the three that need cargo. It holds a lock for as long as it runs, because two runs
in one checkout regenerate the same example projects and each then fails for what the
other did. A second run is refused, and told which process it is waiting for. That
includes the step of a run that was killed, which goes on without it.

```bash
GOLDEN_DATABASE_URL=postgres://postgres:…@localhost:5432/postgres pnpm verify
```

Without `GOLDEN_DATABASE_URL` the suites that have a Postgres half skip it, and the run
says so. CI always sets it. The clean-room suites are left to CI: each builds images and
takes as long as everything here together.

The golden suites regenerate the examples, and CI fails where what it regenerates differs
from the commit. A run here ends by listing the generated files that are not committed. It
does not count them a failure, since a change is usually run through this before it is
committed: they are what to commit with it.

[`laws`](./laws) holds what is claimed of the generator for _every_ schema, against
schemas made at random and not only the ones somebody wrote down: reading never drops a
field, the same schema is the same files, a UI kit changes markup and nothing else, a run
after a run changes nothing. Its README lists them and says how one is written.

[`examples/golden`](./examples/golden) is the golden project. Its generated output is
committed, typechecked against the real declarations of each supported library under strict
settings, and rendered and driven in a DOM — one spec file, run against every target stack.
A generator change that alters output shows up there as a reviewable diff.

[`examples/golden-api`](./examples/golden-api) does the same for the server side: one route
spec is run against the generated Hono, Express and Fastify routes, each once on the
in-memory repository and once on the Postgres one, and generated tables are run in
Postgres (PGlite, in process).

[`examples/golden-rust`](./examples/golden-rust) is the Rust target's: the generated
modules are compiled under clippy with warnings denied, in every subset of the
operations, and the service they build is held to the answers the TypeScript service
gives, to about 18,000 request bodies generated from the schemas themselves, in memory
and on a Postgres server. Its `web/` is the web side of those modules (`--web-out`), and
the generated client is run against the Rust service.

## License

MIT
