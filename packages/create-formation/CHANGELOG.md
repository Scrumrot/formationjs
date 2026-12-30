# create-formation

## 0.1.11

### Patch Changes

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

## 0.1.10

### Patch Changes

- Updated dependencies [d646591]
- Updated dependencies [b65d1e4]
- Updated dependencies [d8642d0]
- Updated dependencies [c881c62]
- Updated dependencies [d6001f3]
- Updated dependencies [06f2c71]
- Updated dependencies [70e0977]
  - @formationjs/cli@0.8.1

## 0.1.9

### Patch Changes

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

## 0.1.8

### Patch Changes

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

## 0.1.7

### Patch Changes

- Updated dependencies [2f7e774]
- Updated dependencies [1ab7536]
- Updated dependencies [2f7e774]
  - @formationjs/cli@0.6.2

## 0.1.6

### Patch Changes

- Updated dependencies [558199a]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
- Updated dependencies [05eb927]
  - @formationjs/cli@0.6.1

## 0.1.5

### Patch Changes

- 31f2640: The message for flags npm kept says whose fault it is: in PowerShell some versions of npm
  lose the `--` (11.4 does, 10.9 does not), where it said PowerShell takes it. What it
  refuses and the two spellings it offers are as they were.
- Updated dependencies [3eeb3ef]
- Updated dependencies [6e372b3]
  - @formationjs/cli@0.6.0

## 0.1.4

### Patch Changes

- e6eeebd: `npm create formation my-app -- --template fullstack` typed into PowerShell reached this
  package without its flags: PowerShell takes the `--`, and npm then keeps what followed
  for itself. The run failed with "too many arguments", and one given `-- --dry-run` wrote
  the project it was asked not to write. A run whose flags npm kept now says which, shows
  the two spellings that work (`'--'` in quotes, or `npx create-formation`), and writes
  nothing.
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

## 0.1.3

### Patch Changes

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
