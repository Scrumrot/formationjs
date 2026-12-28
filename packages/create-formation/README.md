# create-formation

Start a new project with [formation](https://github.com/Scrumrot/formationjs#readme).

```bash
npm create formation my-api
cd my-api && npm install && npm run dev
```

That is a running HTTP API on Hono and Postgres, with its first resource generated from a
schema and no database to install. It is `formation create` under the name `npm create`
looks for; every flag `formation create` takes works here too.

```bash
npx create-formation my-api --dry-run        # show every file, write none
npm create formation my-api -- --dry-run     # the same; flags go after the --
npx create-formation my-chat --resources thread.json,message.json   # about your own schemas (from 0.8.0)
```

In PowerShell some versions of npm lose that `--` (11.4 does, 10.9 does not), and npm
then keeps the flags. Write it in quotes
there (`npm create formation my-api '--' --dry-run`) or use the `npx` spelling, which
needs none in any shell. A run whose flags npm kept says so and writes nothing.

The project's package name is the directory's name, or what `--name` says. A `--name` has
to follow npm's rules for the name of a new package: lower case, URL-safe characters, an
optional `@scope/`, at most 214 characters, not the name of a Node core module, not
`node_modules` or `favicon.ico`, and no leading period or underscore. Any other fails the
run with problem `usage` and code `project/name-invalid`, and nothing is written. A
directory whose own name cannot be made into such a name gives a project called `app`.

MIT licensed.
