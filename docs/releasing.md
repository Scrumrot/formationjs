# Releasing

Every package here is on npm at 0.1.0, the first release, since 11 December 2026 (UTC).
This page is how that release went, what is still to do after it, and what a release is.

## The first release

These were one-time steps. The first three are done, and the fourth is not.

1. **The scope: settled.** Scoped packages (`@formationjs/cli`) can only be published by
   the user or organization that owns the scope. The scope is `@formationjs`. The npm
   organization of that name exists and is the repository owner's, every package here is
   named under it, and the name `create-formation` is the owner's too.

   For reference: the unscoped name `formation` is taken (an unrelated package, last
   published in 2013) and the `formation` scope belongs to someone else, which is why
   everything here is under `@formationjs`. The `formation` scope on JSR is taken as well.

   What is worth keeping from how this was settled: whether a scope is free cannot be told
   from outside. A registry with no package under a scope proves nothing, because a scope
   can be owned by an account that has published nothing, and npm's site refuses scripted
   lookups. Creating the organization is the test.

2. **The first version, published by hand: done**, from a machine logged in to npm
   (`npm login`) as a member of the organization. Trusted publishing (step 4) is configured
   per package on npmjs.com, and a package has to exist before it can be configured. What
   was planned:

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
   request the change came in. What was left of the block above was its last line, from a
   checkout of `main` with nothing uncommitted: `npm login`, `pnpm install
--frozen-lockfile`, `pnpm release`.

   **`pnpm release` did not publish them.** It runs `changeset publish`, which runs pnpm
   with no terminal to ask in, and npm wanted an approval in a browser for every package.
   25 of the 26 stopped with `ERR_PNPM_OTP_NON_INTERACTIVE`, and the one it reported as
   published was not on the registry afterwards. What published them was pnpm itself, typed
   in a terminal, where it can show the approval's address and wait for it:

   ```bash
   pnpm -r publish --access public
   ```

   It publishes in dependency order, rewrites each `workspace:*` dependency to the version
   being published, and leaves alone a version the registry already has, so it can be run
   again after a stop. Do not publish with `npm publish` from a package folder: the tarball
   would carry `workspace:*` and install nowhere. npm's approval page offers to stop asking
   for five minutes, which is what makes 26 packages one approval and not 26.

   A package was not there the moment pnpm said so. The registry showed each one first as a
   placeholder (a version `0.0.0-stage`, described as a temporary placeholder for staged
   publishing) and the real version a little over a minute later, and the last of the 26
   was there about ten minutes after the first was sent. So after a publish, ask the
   registry for each version before believing either answer.

   `changeset publish` would also have made a git tag for each package. They have not been
   made: `pnpm changeset tag` makes them, and they are pushed like any tag.

3. **"Not published" taken out of the README: done.** A created project depends on
   `@formationjs/cli`, so its own `Dockerfile` and CI workflow install it from the registry.
   Until this release they had been run only against the tarballs (`pnpm clean-room`). The
   first project created from the registry (`npm create formation`, as an app that checks
   tokens, outside this repository) installed, added three resources with the installed
   tool, passed its type check and its 710 tests, ran under `npm run dev` with somebody
   signed in and a record made through its form, and built its image. Its CI workflow has
   not run on GitHub yet, and nothing of it has been deployed.

   `pnpm local-packages` stays, for a change that is not released yet: it puts the packages
   of a checkout in a project's own `vendor/formation`, and the header of
   `scripts/local-packages.mjs` says how a project that was given them goes back to a
   range.

4. **Trusted publishing: still to do**, so later releases need no token and no approval
   in a browser. For each package on npmjs.com, under its settings, add this repository and
   a release workflow as a trusted publisher. The formstand repository's `publish.yml` is a
   working example of the mechanics (OIDC, `id-token: write`, Node 24.8 or newer for an npm
   that supports it, `--provenance` kept explicit). A release workflow is deliberately not
   in this repository yet: nothing is offered here that has not been run. Until there is
   one, a release is published as the first was.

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
