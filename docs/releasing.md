# Releasing

Nothing in this repository is on npm yet. This page is what stands between here and a first
release, in order, and what a release is after that.

## Before the first release

These are one-time steps. The first, which decided what the packages are called, is done.
The rest are what still has to happen.

1. **The scope: settled.** Scoped packages (`@formationjs/cli`) can only be published by
   the user or organization that owns the scope. The scope is `@formationjs`. The npm
   organization of that name exists and is the repository owner's, every package here is
   named under it, and the name `create-formation` is the owner's too. Nothing has been
   published under the scope yet: that is step 2.

   For reference: the unscoped name `formation` is taken (an unrelated package, last
   published in 2013) and the `formation` scope belongs to someone else, which is why
   everything here is under `@formationjs`. The `formation` scope on JSR is taken as well.

   What is worth keeping from how this was settled: whether a scope is free cannot be told
   from outside. A registry with no package under a scope proves nothing, because a scope
   can be owned by an account that has published nothing, and npm's site refuses scripted
   lookups. Creating the organization is the test.

2. **Publish the first version by hand**, from a machine logged in to npm (`npm login`)
   as a member of the organization. Trusted publishing (step 3) is configured per package
   on npmjs.com, and a package has to exist before it can be configured.

   ```bash
   pnpm install --frozen-lockfile
   pnpm build && pnpm test && pnpm golden && pnpm golden:rust && pnpm golden:app:rust && pnpm check:packages && pnpm check:advisories
   pnpm changeset version      # 0.0.0 becomes 0.1.0, changelogs are written
   pnpm install                # the lockfile follows the new versions
   pnpm clean-room && pnpm clean-room:rust   # a created project, at the version being released
   pnpm clean-room:rust --template rust-fullstack   # and the Rust whole app, which is newer than the rehearsal below
   pnpm clean-room:rust --template rust-fullstack-single   # and that app in one container, which is newer again
   git add --all && git commit -m "Release 0.1.0"
   pnpm release                # builds, then publishes every package that changed
   ```

   This was rehearsed on 2026-11-29, up to and not including the publish: every package
   went to 0.1.0, the gates and both clean-room journeys passed at that version, and
   `pnpm -r publish --dry-run` listed the 23 packages in dependency order. The rehearsal
   is how the first line was found not to run at all: the Changesets config ignored the
   repository's own root, which is not a package Changesets knows, and `changeset version`
   stopped on it. `git add --all` and not `git commit -a`: the changelogs are new files.

   It was rehearsed again on 2026-12-10, on the 26 packages there are now, and that time
   the version change was kept: it is the commit this paragraph came in with, so
   `changeset version`, the install after it and the commit are done, and every package
   here says 0.1.0. At that version the build, the format check, `check:packages` and the
   3,585 tests passed, `pnpm -r publish --dry-run` listed the 26 packages in dependency
   order, and all four clean-room journeys above passed on a developer's machine. The
   golden gates and `check:advisories` were left to CI, which runs them on the pull
   request the change came in. What is left of the block above is its last line, from a
   checkout of `main` with nothing uncommitted:

   ```bash
   npm login
   pnpm install --frozen-lockfile
   pnpm release
   ```

   `pnpm release` publishes with pnpm, which rewrites each `workspace:*` dependency to the
   version being published. Do not publish with `npm publish` from a package folder: the
   tarball would carry `workspace:*` and install nowhere.

3. **Then set up trusted publishing**, so later releases need no token. For each package
   on npmjs.com, under its settings, add this repository and a release workflow as a
   trusted publisher. The formstand repository's `publish.yml` is a working example of the
   mechanics (OIDC, `id-token: write`, Node 24.8 or newer for an npm that supports it,
   `--provenance` kept explicit). A release workflow is deliberately not in this repository
   yet: it cannot be run until the packages exist, and nothing is offered here that has not
   been run.

4. **Take "not published" out of the README.** A created project depends on
   `@formationjs/cli`, so its own `Dockerfile` and CI workflow install it from the registry.
   Until now they have been run only against the tarballs (`pnpm clean-room`); the first
   created project after the release is the first time they run as a user's would.

   `pnpm local-packages` goes with it. It is what a created project is given in the
   meantime (the packages, in its own `vendor/formation`), and the header of
   `scripts/local-packages.mjs` says how a project that was given them goes back to a
   range.

## What a release is

- Versions and changelogs are managed with [Changesets](https://github.com/changesets/changesets).
  A change that a user of a package would notice comes with a changeset
  (`pnpm changeset`), which names the packages and says what changed in a sentence a user
  can read.
- `pnpm check:packages` asks npm what each tarball would contain and checks it against what
  the package's manifest promises: every `exports` and `bin` target is shipped, a binary
  has its shebang, no test file is shipped, a template folder that is listed is not empty,
  and a sibling is depended on as `workspace:*`. CI runs it on every pull request.
- `pnpm check:advisories` asks [OSV](https://osv.dev) about every version a created
  project is told to install and every version this repository's lock files hold, and
  fails on any with a known vulnerability. A template names its packages by range, and
  what it asks about is the lowest version each range lets in: a range typed a year ago
  goes on admitting whatever has been found wrong with that version since. It is asked
  every day by its own workflow, because the answer changes when nothing here does. When
  it fails, raise the range past the fix (or update the lock file), and release: a
  template that has shipped is in every project created from it until the next one does.
- The packages version independently. `@formationjs/cli` and `@formationjs/mcp` are the two a
  person installs by name; the rest are published so an adapter can be written against
  them without a pull request here.

## What a first release would promise

Be plain about it in the release notes. The state and UI contract, the repository
contract and the config file are all young, and `docs/plan.md` says outright that the
adapter API is provisional until a second framework printer exists. A `0.x` version is the
honest label: the generated code is yours and does not depend on these packages at run
time, so a project already generated is not broken by a later release, but the generators'
own APIs and flags may still move.
