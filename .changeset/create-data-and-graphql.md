---
"@formationjs/cli": minor
"@formationjs/mcp": minor
"@formationjs/project": minor
---

`formation create` takes `--data <id>` and `--graphql <id>`, so a project can have a cache for its pages or a graph beside its routes from its first run. `npm create formation` hands both on, and the MCP tool `create_project` takes them as `data` and `graphql`.

Each writes its key into `formation.config.json` (`"data"` under `"web"`, `"graphql"` under `"server"`), lists the package the generated files import in the project's `package.json`, and writes those files in the same run. Nothing is left to add by hand: the project's next `formation sync` writes nothing and asks for no package. A test holds that for each template with a web app, and for each template and API a graph is built beside. Four such projects are kept as examples, and formation's own checks compile each and run its tests: `service` with `--graphql graph` on Hono (with `--auth oidc`), on Express and on Fastify, and `fullstack` with `--data tanstack-query` on Hono with `--auth oidc`. The range a package is listed at is the one `formation sync` names to a project that set the key by hand: `@tanstack/react-query` at `^5.108.9`, beside React in the `package.json` nearest the module of pages (`web/package.json` in a Rust project), and `graphql` at `^16.15.0` among the root's dependencies. A package the template lists already is left at the template's range.

`--data` goes with every template that has a web app: `fullstack`, `rust-fullstack`, `rust-fullstack-single`, and one of your own whose config has `web`. Neither is an option of a template, and neither needs a layer.

What cannot be made is refused before anything is written, as problem `usage`, and the message says what to give instead: `--data` with a template that has no web app (it names the ones that have), `--graphql` beside an API the graph is not built for (the registry's own refusal) or in a template whose config names no `app`, and an id that is not known (it lists the ids). `--dry-run` reports the same. `none` is taken for both: it is what leaving the option out means, and it takes out a key the template's own config sets. `formation describe` lists the ids under `create --data` and `create --graphql`.

`create` puts on record, in the template's entry of `.formation/manifest.json` (`keys`), which of the two keys it wrote the config with. `formation upgrade` reads the template with those keys, so the package stays listed after one, and the command it prints for making the first files again carries the options that were given and no others. It does not go by the config as it is now. A key set by hand in a project that exists, with its package installed by hand, is the project's: an upgrade leaves that package at the range and in the list it was put, and its command has no option for it. A project created by 0.7.0 or earlier has no such record, so an upgrade lists neither package and prints neither option. `formation check-template` checks a template whose config sets either key with the package listed as `create` would list it. Where a template has no `package.json` to list a package in, the create warns with the package and its range (`project/data-uninstalled`, `graphql/package-missing`).

A project that exists already is as it was: set the key in the config, run `formation sync`, and run the install command its warning gives.

The web tests the full-stack templates write (`test/web.test.tsx`, and `web/test/web.test.tsx` in a Rust project) hold a cache to whose it is, where the config names one: it is emptied when the app stops drawing pages for somebody, it is not drawn for the next person, and it is dropped when the routes stop knowing who is asking. They do not run in a project with no `"data"`.
