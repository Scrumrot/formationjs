# @formationjs/mcp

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
