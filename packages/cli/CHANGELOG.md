# @formationjs/cli

## 0.4.0

### Minor Changes

- e526a69: `formation add <document> --all` adds one resource for every schema in a JSON Schema or
  OpenAPI document that can be one, and says what it passed over and why
  (`project/schema-passed-over`). `--except <names>` leaves schemas out. Entries that are in
  the config already are left as they are, so running it again adds what the document has
  gained. The MCP server's `add_resource` takes the same as `all` and `except`.

  `@formationjs/ingest-json-schema` exports `everySchema` and `readsAsObject`.

- 607dc6f: `formation adopt` brings formation into an app it did not create. It reads what the app is
  built with, writes a config to match and generates into one folder of its own, changing no
  file that was there. Who may call the routes is asked for (`--auth`) and never assumed.

  `"imports": "js"` (or `"ts"`) under `server` ends relative imports in generated files, for a
  project checked with `"module": "NodeNext"` or run by Node unbuilt.

  The app module of a Fastify project exports `appRoutes`, its routes as a plugin, for an app of
  your own to register.

- dc3f418: A case per rule. Beside a resource's example is now a list of changes to it, each of which
  breaks one rule the schema states, and a created project's tests send every one and want a
  422 that names the field. In TypeScript and in Rust. A project made before this gains the
  list on its next `formation sync`, and its own test file is left as it is.
- 05ea831: A web side for an API that is somebody else's. A `client` asked for with no `api` calls the
  routes the schema's own OpenAPI document describes, and the run writes the client, the forms
  and the pages, and no server. It finds a record's routes by what they answer with, pages by
  the API's own parameters, and says which operations it cannot call and why
  (`schema/no-routes`, `schema/route-passed-over`).
- 47bd65e: `formation upgrade` carries what has changed in a project's template into the project, then
  syncs. A file nobody edited is replaced, one changed on both sides is merged, and one that
  cannot be merged is left as it is with the template's version beside it. A project created
  before this says once which template it came from (`--template`).

### Patch Changes

- a5d1f3f: Schemas at the edges of what a schema can say come out right, or are refused by name:

  - A pattern that names characters (`\p{L}`, `\u{…}`) is asked with the `u` flag it needs. Text
    held to several patterns is held to all of them, and Zod's `startsWith`, `endsWith` and
    other text checks reach what is generated in Rust.
  - Names that fold to one no longer meet: two emoji columns, `ID` beside an added `id` in Rust,
    a tenth list in one form, a resource beside the page of another's record, and two resources
    in one table.
  - An optional section with a default inside it can be left blank. Its defaults are no longer
    filled in before anybody has touched it.
  - A section that one branch of a union requires and another does not is asked of the branch
    that is chosen.
  - What a server said of a field stays until that field is edited (TanStack Form), and what was
    said of no choice goes once there is one (formstand).
  - A date that cannot be read is shown as it is stored, where it took the page with it. One a
    `z.coerce.date()` makes outside the years 1 to 9999 is a 422.
  - A union is told apart only by a property its branches really pin, options keep their own
    `x-enumNames` beside a null, `const: true` says that nothing checks it, and YAML that holds
    itself is refused with where.
  - An authored schema whose export is named as something generated is (`z`, `ProfileForm`) is
    known by another name in the generated folder.
  - A template cannot put a project's web side outside the project.
  - A Rust project's test of a database without pgAudit no longer fails now and then, when
    another test is migrating at the same moment.

- Updated dependencies [e526a69]
- Updated dependencies [607dc6f]
- Updated dependencies [dc3f418]
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
- Updated dependencies [47bd65e]
  - @formationjs/ingest-json-schema@0.3.0
  - @formationjs/core@0.3.0
  - @formationjs/api-fastify@0.2.0
  - @formationjs/project@0.3.0
  - @formationjs/server-kit@0.2.0
  - @formationjs/resource@0.2.0
  - @formationjs/api-axum@0.2.0
  - @formationjs/db-postgres@0.1.2
  - @formationjs/framework-react@0.2.0
  - @formationjs/ingest-zod@0.1.2
  - @formationjs/schema-zod@0.2.1
  - @formationjs/state-formstand@0.2.1
  - @formationjs/state-react-hook-form@0.2.1
  - @formationjs/state-tanstack-form@0.2.1
  - @formationjs/ui-shadcn@0.1.2
  - @formationjs/client-fetch@0.2.0
  - @formationjs/registry@0.2.0
  - @formationjs/api-express@0.1.2
  - @formationjs/api-hono@0.1.2
  - @formationjs/state-zustand@0.2.1
  - @formationjs/ui-mui@0.1.2

## 0.3.0

### Minor Changes

- 8dc6c10: A value that is one of some words or a list (`anyOf` of an `enum` and one array, or
  `z.union([z.enum([...]), z.array(...)])`) has a control. It was read as a field with none.
  A form draws it as one picker, with an option for each word and one for the list (named by
  the array's `title`), and the list's rows under it while the list is chosen. What is held
  and sent is the word or the list itself. The validator written for it says what an unpicked
  select says while it is neither, and what the list or the row says once it is a list.

  A resource with such a field stores it as one `jsonb` column and checks it in the API as
  that choice.

  The config's schema names its lists of roles ("Named roles"), so a form generated from it
  has a control for every key.

### Patch Changes

- Updated dependencies
- Updated dependencies [8dc6c10]
  - @formationjs/project@0.2.1
  - @formationjs/core@0.2.0
  - @formationjs/ingest-json-schema@0.2.0
  - @formationjs/schema-zod@0.2.0
  - @formationjs/state-zustand@0.2.0
  - @formationjs/state-formstand@0.2.0
  - @formationjs/state-react-hook-form@0.2.0
  - @formationjs/state-tanstack-form@0.2.0
  - @formationjs/api-axum@0.1.1
  - @formationjs/api-express@0.1.1
  - @formationjs/api-fastify@0.1.1
  - @formationjs/api-hono@0.1.1
  - @formationjs/client-fetch@0.1.1
  - @formationjs/db-postgres@0.1.1
  - @formationjs/framework-react@0.1.1
  - @formationjs/ingest-zod@0.1.1
  - @formationjs/registry@0.1.1
  - @formationjs/resource@0.1.1
  - @formationjs/server-kit@0.1.1
  - @formationjs/ui-mui@0.1.1
  - @formationjs/ui-shadcn@0.1.1

## 0.2.0

### Minor Changes

- 3f79dea: `formation.config.json` has a JSON Schema. `@formationjs/cli` exports it as `configSchema()` and
  ships it as `formation.config.schema.json` at the package's root, for a config's `$schema` to
  point at. It is built from the lists the config is checked against (`@formationjs/project` now
  exports the key lists), so a config formation takes is one the schema takes. A project
  created from the `service` or `fullstack` template starts with `$schema` pointing at the
  copy it installs.

### Patch Changes

- Updated dependencies [3f79dea]
- Updated dependencies [3f79dea]
  - @formationjs/state-zustand@0.1.1
  - @formationjs/state-formstand@0.1.1
  - @formationjs/state-react-hook-form@0.1.1
  - @formationjs/state-tanstack-form@0.1.1
  - @formationjs/project@0.2.0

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
  - @formationjs/api-express@0.1.0
  - @formationjs/api-fastify@0.1.0
  - @formationjs/api-axum@0.1.0
  - @formationjs/api-hono@0.1.0
  - @formationjs/client-fetch@0.1.0
  - @formationjs/core@0.1.0
  - @formationjs/db-postgres@0.1.0
  - @formationjs/framework-react@0.1.0
  - @formationjs/ingest-json-schema@0.1.0
  - @formationjs/ingest-zod@0.1.0
  - @formationjs/project@0.1.0
  - @formationjs/registry@0.1.0
  - @formationjs/resource@0.1.0
  - @formationjs/schema-zod@0.1.0
  - @formationjs/server-kit@0.1.0
  - @formationjs/state-formstand@0.1.0
  - @formationjs/state-react-hook-form@0.1.0
  - @formationjs/state-zustand@0.1.0
  - @formationjs/ui-mui@0.1.0
  - @formationjs/state-tanstack-form@0.1.0
  - @formationjs/ui-shadcn@0.1.0
