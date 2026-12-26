---
"@formationjs/cli": minor
"@formationjs/mcp": minor
"@formationjs/project": minor
"@formationjs/registry": minor
---

`formation create --template fullstack --tests playwright` gives a project a browser's own run of its app. So do `--template rust-fullstack` and `--template rust-fullstack-single`. `npm create formation` hands the option on, and the MCP tool `create_project` takes it as `tests`.

The project gains `playwright.config.ts`, the tests in `test/browser/`, `@playwright/test` as a dev dependency and `npm run test:e2e`. The run starts the service (records in memory) and the built app on ports of their own, and goes through every resource that has a page in Chromium: the list, a record made through the form with the resource's own example, read, moved where its state has moves, changed and removed, and one value the schema refuses, said beside its field. It does so in light, in dark and at a phone's width. On each page it stops at, nothing may run off the screen sideways, text has to stand out by at least 4.5 to 1, and every control has to have a name. The browser is a download made once: `npx playwright install chromium`.

The three templates with an app take it. `service` and `rust-service` are refused as problem `usage`, with what does take it. With `--auth oidc` the run starts the development provider too and signs somebody in at the app's own button. It holds that nothing is shown before a sign-in or after a sign-out, and that somebody without the role for a move has no button for it and is refused it. With `--auth client-certificate` it stands in for the proxy, and no certificate is shown or checked. A project created without the option, or with `none`, is what it was. The choice is no key of `formation.config.json`: it is put on record in `.formation/manifest.json`, where `formation upgrade` reads it.

In a Rust project the run is in `web/` and starts the program `cargo build` left. It never builds one, and says so and fails where there is none. In `rust-fullstack-single` that one program serves the app too. The app's package lists `@formationjs/cli` and `tsx` beside `@playwright/test`, and `formation upgrade` reads and moves formation's range there as it does in a TypeScript project's `package.json`.

A template of your own can offer it: `tests` is a third option a manifest may list, beside `api` and `auth`, with a layer for each choice.

In the registry `playwright` is available. `formation generate --tests` still takes nothing: `vitest` and `jest` are planned, and `playwright` is refused there with where to ask for it.

`@formationjs/cli` exports `themeAs`, which is the theme module a project's config asks for as it would be written in another mode. The run draws the app with it. It exports `publishedOf` too, which says of a Rust project what a TypeScript one's app module publishes of itself: its resources, an example of each and who may do what.
