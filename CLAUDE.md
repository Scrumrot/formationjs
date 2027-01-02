# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Code Style

### Functional / Declarative

- Prefer expressions over statements; describe **what** to compute, not **how** to iterate
- Compose small, pure functions; data-in → data-out
- Use `map`, `filter`, `reduce`, `flatMap`, `Object.fromEntries` over loops
- Derive values instead of storing intermediate state
- Avoid side effects in core logic; keep them at the edges (I/O, timers)
- Expected failure is a **return value**, not an exception: a discriminated union (`{ kind: "valid" | "invalid" | "pending" }`) so callers `switch` instead of `try`. Throwing is reserved for operator error at a process boundary (missing config file, refusing to clobber output without `--force`)
- Named exports only, no default exports (repo-wide, not just components)

### No Mutation

- `const` for all variables; no `let` or `var`. If you need mutation, refactor into pure transformations
- For arrays: use `concat`, `slice`, `[...arr].sort(...)` — not `push/pop/splice/sort` in place (exception: inside `reduce` with a new accumulator array)
- For objects: use spreads `{ ...obj, k: v }` — not direct property writes
- Prefer `readonly` properties, `Readonly<T>`, and `readonly` arrays

### No Classes

- No `class` and no `this`, so nothing of ours is made with `new`. What the language
  and Node give is: `new Set`, `new Map`, `new URL`, `new RegExp`
- Use modules of pure functions and plain data
- Model variants with **discriminated unions** and handle via `switch` on `kind`

### React Components

- Function components with hooks only
- File order: imports → types → custom hooks → component
- Avoid early returns in components; use conditional rendering
- Extract non-rendering logic into custom hooks

### TypeScript

- Props types: `export type ComponentNameProps = Readonly<{...}>`
- Use discriminated unions for variants
- Leverage the type system to catch errors early and document intent
- Make omissions compile errors. Where a `switch` must handle **every** variant, omit the `default` arm so a new `kind` fails to compile; per-variant lookups go through exhaustive `Readonly<Record<K, V>>` maps for the same reason. A `default` is fine where the switch deliberately handles a **subset** (only container kinds, say), but comment which subset and why

### Comments

- Comment the **why**, not the what: the constraint, the rejected alternative, the failure it prevents
- Comment density here is high on purpose; a bare `// increment counter` is worse than no comment
- Prose a person reads (comments, messages, docs) is plain and exact: short sentences, no
  hype, no em dashes (`docs/brand.md`). A character nobody can see is written as an
  escape: `laws/characters.test.ts` refuses a literal one in a template's file

### Component Naming

Naming rules for components you **create**. This is prescriptive, not a
description of the repo: most of these shapes don't exist here yet, because
formation is a generator rather than an app. Their absence is expected and is
**not** a reason to treat the rules as stale or to delete them. Follow the
pattern whenever one of these is added.

- `{Entity}ListCards` for card and grid views
- `{Entity}ListTable` for table views with bulk operations
- `{Parent}{Children}List` for contextual lists inside detail pages
- `{Entity}Form` for create and edit forms (Dialog-based)
- `{Entity}Details` for detail views with structured sections
- `{Entity}CreateButton` / `{Entity}EditButton` for action triggers

## Working Here

Kept short on purpose: every session and every delegated agent reads this file,
so a line here is paid for each time. It holds what would otherwise be restated
in every brief.

### Commands

- Link a checkout or worktree: `pnpm install --offline --frozen-lockfile`
- Build: `node node_modules/typescript/bin/tsc --build`
- Format: `node node_modules/prettier/bin/prettier.cjs --check <paths>`
- Tests, one path: `node node_modules/vitest/vitest.mjs run <path>`
- Tests' types: `node node_modules/typescript/bin/tsc -p tsconfig.tests.json` (about 15
  seconds, needs no build). The build leaves tests out and vitest does not read types
- Docs: `node scripts/check-docs.mjs` and `node scripts/shown-commands.mjs`, which need
  `site/node_modules`. A site page is written from a section of the README, a skill file
  or a template's README (`site/sources.json`) and describes the release, not `main`.
  After changing such a section, read the page against it and `--accept "<page>"`, or
  the Site workflow goes red
- Everything CI runs, and whether the base images are current: `pnpm verify`
  (sixteen steps, about an hour; one run at a time on a machine). Before a
  push, run the fast ones, recreate the examples a template change touches
  (and typecheck the TypeScript ones: a full-stack example is also checked
  against the browser's types), run `pnpm golden:server` and
  `pnpm golden:rust` where an emitter changed (nothing else runs those
  examples' own tests), `node scripts/golden-app.mjs <example>` where a fault
  it plants changed, and walk the one journey it touches:
  `pnpm verify --only build --only format:check --only typecheck:tests --only test --only check:packages`.
  CI carries the rest, on pull requests only
- A pull request runs the jobs its paths reach (`scripts/ci-jobs.mjs`, and
  the run's summary says which were left out and why): `check` and `goldens`
  alone for docs, everything for a path no rule knows. All of them are about
  300 job-minutes, which a public repository is not charged for, and a good
  half hour to wait for. So put work that reaches the same jobs in one pull
  request, and do not add a path to a rule to save a run.
  `gh workflow run CI --ref <branch>` runs every job for a branch
- After a push, read every workflow of the head commit (`gh pr checks <n>`): CI, Site
  and Advisories. Green CI alone is not a green pull request
- Rust in an example or a created project needs Rust 1.94 or newer (sqlx).
  Where the default toolchain is older, set `RUSTUP_TOOLCHAIN`, also when recreating
  examples: an older `rustfmt` lays every Rust example out differently
- Java in an example needs JDK 17 or newer. `pnpm golden:java` builds and tests it
  through the Gradle Wrapper, which downloads Gradle the first time. Run it where
  `packages/api-spring` changed, and where `examples/golden-rust/spec/agreement.ts`
  did: the Rust and the Java program are both held to those cases. `pnpm golden:app:java`
  creates a Java project through the command line and walks it: run it where the
  `spring-service` template or the CLI's Java side changed
- `pnpm golden:supergraph` builds a subgraph in Rust and one in Java and puts them
  behind one gateway with one in TypeScript: run it where the GraphQL of any emitter
  changed. Its spec is skipped in any other run, since those build neither program
- A project created outside the repository needs a copy of `.prettierrc.json`
  in a folder above it

### Rules

- No new dependency, npm or crate, without the owner's yes, by name. One that
  another template already uses at the same range is not new
- Nothing formation generates may default to a version with a known
  vulnerability: `pnpm check:advisories`
- No downloads, image pulls or tool installs without asking first
- Nothing about this repository goes to an outside service. Public package
  names and versions to a registry are fine
- Touch no container, volume or process you did not start, and remove what you
  create
- Examples are generated. Change the generator or the template, regenerate, and
  commit the regenerated example with the change; never edit one by hand. Written by
  hand, and edited directly: the tests in `examples/golden-api/src`,
  `examples/golden-rust/spec` and `examples/golden-java/spec`, the `package.json` of
  `golden`, `golden-api`, `golden-rust` and `golden-java`, and in `golden-java` the
  classes `Services`, `ServicesTest` and `TablesTest`
- `showcase/` holds apps created once and then only synced: generated files beside
  hand-written ones. After a change to an emitter, in `showcase/bellpull` run
  `npm run sync` and commit what it writes; never create one again and never sync with
  `--force`. `pnpm showcase:check` holds it, in CI too
- Do not search the whole tree recursively (`node_modules` is huge): search
  named folders
- A change to what a UI emitter or an app template draws is looked at in a browser
  before it is pushed: light, dark, a phone's width, and the contrast of text measured.
  The tests run in jsdom and have passed faults that one look found
- A new test is seen to fail before it counts: plant the fault it is for, watch
  it go red for that reason, and take the fault out. It asks what was stored or
  sent and not only what is on the screen, and where it goes over a list it
  first asks that the list is not empty. One that ran and asked nothing fails
  (`requireAssertions`, in `vitest.config.ts`)

### Where Things Are

- `packages/core` is the FormIR. `ingest-*` and `schema-zod` read schemas into
  it; `resource` and `server-kit` are a resource's server side; `api-*`,
  `db-postgres`, `client-fetch`, `framework-react`, `ui-*` and `state-*` are
  the emitters; `registry` names the stacks; `cli`, `mcp` and
  `create-formation` are the ways in
- `packages/project` creates whole projects. A template is
  `templates/<id>/{formation.template.json,base/,auth/<choice>/}` and a part is
  the same under `parts/<id>/`. `LAID_OVER` in `src/template.ts` says what each
  template stands on. A layer replaces a file whole (`package.json` is merged,
  and a README may be blocks for places the base marks: `src/blocks.ts`),
  `_name` is written as `.name`, and template files are written at create, not
  at sync
- `examples/golden-*` are made and held by `scripts/golden-*.mjs`. The
  clean-room journeys are `scripts/clean-room*.mjs`, with `scripts/rollout.mjs`,
  `scripts/aws-stand-in.mjs` and `scripts/sign-ins.mjs` shared between them
- A new template or example is also listed in `scripts/verify.mjs`, in
  `.github/workflows/ci.yml` and `scripts/ci-jobs.mjs`, in the template lists
  of the `project` and `cli` tests, and in `README.md`, `docs/product.md`,
  `packages/project/TEMPLATES.md` and `skills/formation/reference/projects.md`.
  `git show f1443e2 --stat` is a whole one
- The plan, with what is built and what is not, is `docs/product.md`

### Delegated Work

- An agent is for a large piece that stands by itself. A small fix is cheaper
  made directly than briefed
- An agent given a brief leaves its work uncommitted, and reports what it ran
  with the last lines, what it did not run, and what it left on the machine.
  For each test it added it names the fault the test was seen to fail on
- Never `git stash`: worktrees share one stash. A test that times out while other
  suites run is load, so run its file alone before believing it
- A review is for what the internet, a sign-in or a deployment touches, and
  reads the named files and the diff, not the repository
