# @formationjs/cli

The formation command line: generate a form, a resource's server side, or a whole project, from a schema.

```bash
npx @formationjs/cli create my-api          # a running service, from a template
npx @formationjs/cli generate ./schemas/profile.ts --state zustand --ui mui
npx @formationjs/cli resource ./schemas/order.json --api hono --db postgres --client fetch
npx @formationjs/cli describe               # everything it can generate, as JSON
```

The binary is `formation`. Every command that generates (`generate`, `resource`, `create`,
`sync`, `add`) takes `--dry-run` and `--json`.

- **A schema** is a Zod module (`.ts`, `.js`, `.mts`, `.cts`, `.mjs`, `.cjs`) or a JSON
  Schema or OpenAPI document (`.json`, `.yaml`). A Zod schema is never copied: the
  generated `schema.ts` re-exports it from the module it is written in, and from a `.mts`,
  `.cts`, `.mjs` or `.cjs` module by the `.mjs` or `.cjs` extension.
- **`--json`** prints one document on stdout and nothing else there, for a command line
  the parser refuses too. Every failed run exits 1. What kind of failure it was is the
  document's `problem`: `usage`, `input`, `blocked`, `io` or `bug`. Its `reproduce` is the
  command line that reproduces a `generate` or a `resource` run; for `resource` it repeats
  a `--schema` that was passed.
- **`create --name`** has to follow npm's rules for the name of a new package: lower case,
  URL-safe characters, an optional `@scope/`, at most 214 characters, not the name of a
  Node core module, not `node_modules` or `favicon.ico`, no leading period or underscore.
  Any other fails the run with problem `usage` and code `project/name-invalid`, and
  nothing is written. Left out, the name is taken from the directory's, and is `app` when
  that cannot be made into one.

The [repository's README](https://github.com/Scrumrot/formationjs#readme) has the whole story: what each command writes, the
flags, and what the generated code does and does not do.

MIT licensed.
