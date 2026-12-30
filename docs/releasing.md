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

   `changeset publish` would also have made a git tag for each package. They were made
   afterwards, one for each of the 26 (`@formationjs/cli@0.1.0` and the rest), and are in
   the repository: `pnpm changeset tag` makes them, and they are pushed like any tag.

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

## The second release

Published on 15 December 2026, the way the first was: `@formationjs/cli` and
`@formationjs/project` 0.2.0, and `@formationjs/state-kit`, the four state adapters,
`create-formation` and `@formationjs/mcp` 0.1.1. The other 17 packages stayed at 0.1.0
and were not sent again.

What it took, in order:

1. Each change came with its changeset, in the pull request that made the change.
2. A pull request of its own for `pnpm changeset version`, which CI ran in full. Merging
   it published nothing.
3. Before publishing, `node scripts/check-base-images.mjs`: the scheduled run had found
   `node:26-slim` moved on from the pin the templates held, and the pin was moved first.
   That change's line was written by hand under the version not yet published, since a
   changeset would have made a 0.2.1 of a version nobody had.
4. `pnpm -r publish --dry-run --access public` from `main` listed the nine packages, in
   dependency order, and no others.
5. `npm login`, `pnpm install --frozen-lockfile`, `pnpm build`,
   `pnpm -r publish --access public`, in a terminal.

The registry did not have them when the terminal said they were sent. Asked a little
after, it had none of the nine; two minutes later it had six, and a minute after that
all of them, stamped between 15:52:51 and 15:54:53 UTC. `@formationjs/project` was
among the last three, so for about a minute the new CLI was there and what it depends
on was not. Each was asked for by name (`https://registry.npmjs.org/<name>`) until its
version was listed.

Then the tarballs were fetched and looked at: the CLI's dependencies are versions and
not `workspace:*`, it holds `formation.config.schema.json` byte for byte as the
repository has it, and the `service` template in `@formationjs/project` holds the new
pin and the `$schema` line. The docs site depends on the CLI by range (`^0.1.0` does
not take 0.2.0), so it is moved in a pull request after each release that changes the
minor version, with `node scripts/check-docs.mjs --write`.

A tag for each of the nine was made at the commit they were published from
(`git tag "<name>@<version>" <commit>`) and pushed. The registry does not say which commit
that is (`npm view <name>@<version> gitHead` answers nothing for these packages), so make
the tags before `main` moves on, or note the commit.

## The third release

Published on 15 December 2026, hours after the second: all 26 packages. A value that is
one of some words or a list was a minor of `@formationjs/core` (0.2.0), and before 1.0 a
minor is outside every dependent's range (`^0.1.0` does not take 0.2.0), so every
package that depends on the core was sent again: eight more by a minor of their own
(`@formationjs/cli` is 0.3.0) and seventeen by a patch.

What was different from the second:

1. `pnpm changeset version` rode in the last pull request before the release and had
   none of its own, since both reached every job.
2. `pnpm publish` refuses a working tree that is not clean, and refused this one: work
   for the next pull request was staged in the same checkout. Publish from `main` with
   nothing else in the tree.
3. The registry had all 26 when it was first asked, a few minutes after.
4. The 26 tags were made at the commit published from, in one loop over
   `packages/*/package.json`, and pushed.
5. What was published was read where the docs site's install put it
   (`site/node_modules/@formationjs`): the CLI's dependencies are versions, its schema
   file is the repository's byte for byte, and the `service` template's README is the new
   one.

## The fourth release

Published on 16 December 2026: all 26 packages again. The new diagnostics of `adopt` and
`upgrade` were a minor of `@formationjs/core` (0.3.0), so every package that depends on the
core was sent: twelve by a minor (`@formationjs/cli` is 0.4.0) and fourteen by a patch.

What was different from the third:

1. `pnpm changeset version` had a pull request of its own, since the work it versions had
   merged before it.
2. The registry had none of the 26 when the terminal said they were sent. Asked every 40
   seconds, it listed four more to six more each time, and all of them five minutes after the
   first, at 19:34 UTC.
3. A change was held back for it. Raising the formstand the generated forms are checked
   against changes the CLI's source, and `main` has to be what is published until it is. Its
   pull request was green before the publish and merged after the tags, and goes out with the
   next release.
4. The 26 tags were made at the commit published from before `main` moved on.
5. What was published was read where the docs site's install put it: the CLI's dependencies
   are versions, its schema file is the repository's byte for byte, and `adopt` is in it.
6. The site shows commands for an app that is already there, and the check that runs every
   command a page shows had no such app. It has one now (`site/shown-app`), for the pages
   that say they start in one.

## The fifth release

Published on 18 December 2026 (UTC): all 26 packages again. A file of records taken in was a
minor of the core (0.4.0), so every package that depends on it was sent. `@formationjs/cli`
is 0.5.0, and `create-formation` is 0.1.4.

What was different from the fourth:

1. The first publish sent nothing: `404 Not Found - PUT` on the first package. The npm
   session had run out, and the registry answers a scope it will not let a caller write to as
   if it were not there. `npm whoami` said 401. After `npm login` the same command sent all 26. No package was half sent, so there was nothing to put right.
2. When it was first asked, the registry listed 22 of the 26, and the rest within two
   minutes. `create-formation` was listed before the CLI it depends on, so for that long
   `npm create formation` could not install.
3. The first command on the site's Getting Started page did not work in PowerShell with
   npm 11.4, which loses the `--` that hands a flag on (npm 10.9 keeps it), and the owner
   found it by typing it. It was fixed
   before the release and not after: `create-formation` 0.1.4 refuses a run whose flags
   npm kept, and the pages show `npx create-formation`, which no shell gets in the way of.
4. The docs site's lock file is moved inside the `node:26` image the site is built with.
   The npm on the machine wrote it without the `libc` field of every Linux binary, which
   is how an install on Linux picks one.
5. The 26 tags were made at the commit published from, after the registry had all 26.

## The sixth release

Published on 18 December 2026 (UTC), the same day as the fifth: all 26 packages again. A
picker that searches was a minor of the core (0.5.0), so every package that depends on it
was sent. `@formationjs/cli` is 0.6.0, and `create-formation` is 0.1.5.

What was different from the fifth:

1. Nothing was refused. `npm whoami` was asked the evening before and answered, and the
   one command sent all 26. When the registry was first asked it listed every one.
2. A change was nearly said to be in a version it is not in. A warning (a choice with an
   option that is the empty text) was ready after the versions were written. Its words were
   set by hand under the versions on `main`, in its own pull request, so that it could go
   out with them; the release was published from `main` while that pull request was in CI.
   Nothing wrong reached the registry or `main`: the hand-set words were taken out before
   the merge, and the changeset is back for the version after. The rule it leaves: once the
   versions are written on `main`, what is on `main` is the release. Later work keeps its
   changeset and waits for the next one.
3. The docs site moved with the first pull request after the publish, as before: its lock
   file inside the `node:26` image, `reference/commands.md` written from the new CLI.
4. The 26 tags were made at the commit published from, after the registry had all 26.

## The seventh release

Published on 18 December 2026 (UTC), the third that day: all 26 packages, each by a patch.
`@formationjs/cli` is 0.6.1, and `create-formation` is 0.1.6. It is the warning held back
from the sixth, and what two passes by a reviewer model found that held: 23 of 26 findings
in the last of them, each proved by a test that failed first.

What was different from the sixth:

1. `node scripts/check-base-images.mjs` was run before the versions' pull request and
   found both `node:26-slim` and `rust:1-slim` moved on. The pins moved in that pull
   request, with the examples recreated, and the line was written by hand under
   `@formationjs/project` 0.5.1.
2. `npm whoami` was refused while the pull request was in CI, and answered before the
   publish: the owner signed in again in between, so nothing was refused.
3. The registry listed 15 of the 26 a minute after the terminal said they were sent, and
   all of them three minutes after the first, at 22:42 UTC.
4. The 26 tags were made at the commit published from, after the registry had all 26.
5. Recreating the examples with the machine's default Rust wrote them as an older
   `rustfmt` lays code out, and every Rust example moved. `RUSTUP_TOOLCHAIN` has to name
   the toolchain CI uses before an example is recreated by hand, as it does for the scripts.

## The eighth release

Published on 23 December 2026 (UTC): 13 of the 26 packages, each by a patch.
`@formationjs/cli` is 0.6.2, and `create-formation` is 0.1.7. It is a reviewer model's pass
over 0.6.1, 25 findings with two of them judged decisions and said so where the code is, an
entry on record for a request whose caller could not be found out, and a `500` on Fastify
and Express that no longer says why.

What was different from the seventh:

1. Half the packages had not changed. The one command sent the 13 that had and passed over
   the rest.
2. `node scripts/check-base-images.mjs` was run before the versions were written, as in the
   seventh, and found three images moved on in four days: `node:26-slim`, `rust:1-slim` and
   `debian:stable-slim`. The pins moved on the release's branch, with the examples
   recreated.
3. `pnpm check:advisories` was run after the versions were written, and failed: an advisory
   on `hono` before 4.13.26 that was not there when the last pull request was checked. The
   floor moved on the release's branch, in the template, in `formation adopt` and in the
   examples (a test holds those three together), and the lock file with it. With the
   changesets already used up, the words were written by hand under `@formationjs/project`
   0.5.2 and `@formationjs/cli` 0.6.2. Ask about advisories before `pnpm changeset version`,
   beside the base images: a floor that has to move then comes with a changeset of its own.
4. `npm whoami` was refused when the versions' pull request merged. The owner signed in
   before publishing.
5. The registry listed none of the 13 at 00:06 UTC, just after the terminal said they were
   sent, and all of them at 00:10.
6. The 13 tags were made at the commit published from, after the registry had all 13.
7. The docs site moved with the first pull request after the publish, as before.

## The ninth release

Published on 25 December 2026 (UTC): all 26 packages, 22 of them by a minor.
`@formationjs/cli` is 0.7.0, and `create-formation` is 0.1.8. It is a write from another
site refused, lists that can be followed as they change, pages drawn by record, a layout
for a resource's fields, which records a caller is given, and `add --like`.

What was different from the eighth:

1. The base images and the advisories were both asked about before the versions were
   written, which is the rule the eighth left. `rust:1-slim` had moved on, and its pin moved
   with a changeset of its own. The advisories were clean.
2. The versions' pull request merged at 19:54 UTC on the 24th with the owner away, and the
   publish was seven hours later. The next work was finished in between and waited as a
   draft pull request, green and not merged, so `main` was still the release when it was
   published from.
3. The registry had the first of the 26 at 03:07 UTC and the last at 03:11.
4. The 26 tags were made at the commit published from, after the registry had all 26.
5. The docs site moved with the first pull request after the publish, which was also that
   waiting work. Its check found one thing only the new CLI could show it: `--without`
   takes a list of values and no reference page had a table of them. A flag that takes a
   list is given its table when the site moves.
6. Two of the root tests timed out on the machine the release was prepared on, with other
   suites running beside them, and passed alone.

## The tenth release

Published on 29 December 2026 (UTC): all 26 packages, 16 of them by a minor.
`@formationjs/cli` is 0.8.0, and `create-formation` is 0.1.9. It is a project begun from
schemas of your own, a list page that follows its list and says what changed, a state with
the moves it allows, GraphQL and tools for an agent beside the routes, and templates of
your own brought up to date.

What was different from the ninth:

1. The versions' pull request merged at 19:32 UTC on the 28th, and the publish was eight and
   a half hours later, when the owner was back. Nothing else merged in between.
2. The hours between were spent on a read-only hunt over what the release adds. It found
   57 faults, none of which held the release. They are for the next one.
3. The registry had the first of the 26 at 04:05 UTC and the last at 04:08. For a minute
   the CLI was there and `@formationjs/project`, which it depends on, was not.
4. The 26 tags were made at the commit published from, after the registry had all 26.
5. The docs site moved with the first pull request after the publish. Its pages had been
   drafted while the publish was waited for, and kept off `main` until then.

## The eleventh release

Published on 29 December 2026 (UTC), twelve hours after the tenth: all 26 packages, each
by a patch. `@formationjs/cli` is 0.8.1, and `create-formation` is 0.1.10. It is what held
of the faults the hunt over 0.8.0 found: how a resource is named, what `add` keeps, what a
template may not hold, a migration that is held back, and the tools' address in a whole
app.

What was different from the tenth:

1. CI found a test that the fixes had left behind. In an app that is one Rust program, a
   browser's visit under `/assets/` is now the app's page, and a test of that app's web
   side still asked for a missing script the way a visit does and expected a 404. Four
   Rust jobs failed on it. The program's own tests had been run before the push and its
   web tests against the built program had not. They are run now, before a change to what
   the program serves is pushed.
2. `rust:1-slim` moved twice in one day while the fixes were in work, and the pin was moved
   each time. The images and the advisories were asked about once more before the versions
   were written, and both were current.
3. One test timed out in the whole run at the release's versions: the case of
   `check-template` that created eighteen projects, which takes 80 seconds alone and took
   126 in CI's last green run. It passed alone, and the release went out with that said.
   The first pull request after splits it into a case for each way of asking who is
   calling, so that no one case sits near its limit.
4. The versions' pull request merged at 11:58 UTC, and the publish was four hours later.
   Nothing else merged in between. The command had been run dry on the commit first, and
   listed all 26.
5. The registry had the first of the 26 at 16:13 UTC and the last at 16:18. The order was
   not the order of what depends on what: `create-formation` was there a minute and a half
   before the CLI it installs, and `@formationjs/state-kit` came last, three minutes after
   the four packages that depend on it. For that long those could not be installed.
6. The 26 tags were made at the commit published from, after the registry had all 26.
7. The docs site moved with the first pull request after the publish. Its pages had been
   written before the publish, against the fixes, and kept off `main` until then.

## The twelfth release

Published on 30 December 2026 (UTC), a day after the eleventh: all 26 packages, each by a
patch. `@formationjs/cli` is 0.8.2, and `create-formation` is 0.1.11. It is what a first
real app asked for: related records and a stream on a record's page, `followOn` for a
program that follows a list, list filters kept to one row, a union field drawn on a
record's page, a test of the tools for an agent, and three fixes for Windows.

What was different from the eleventh:

1. What went in came from use and not from a hunt. A chat app was created from the
   published 0.8.1, outside this repository, and each place it had to step outside what
   formation writes was written down. That list was the work.
2. One CI round was lost to a step that is written in `CLAUDE.md` and was skipped. A
   change to the list page's emitters was pushed without `pnpm golden:rust`, and the web
   side of the Rust example (`zustand-mui9-axum`) is written by that example's own
   generator and by nothing else. Two jobs failed on it, `goldens` and `rust`.
3. The versions' pull request failed once for a reason that was not the change. In
   `clean-room-fullstack-certificate` the runner's k3s could not create a pod sandbox, so
   the migration job never ran and the wait for it timed out. The pull request changed
   versions only and the same job had passed an hour before. It was run again and passed.
   It is noted as seen once: a second time is a fault to find.
4. The images and the advisories were asked about twice, before the last change and on
   the versions' branch. Both were current each time, and no pin moved.
5. The versions' pull request merged at 20:07 UTC, and the publish was three and a half
   hours later. Nothing else merged in between. The command had been run dry on the commit
   first, and listed all 26.
6. The registry had the first of the 26 at 23:32 UTC and the last at 23:35. The order was
   again not the order of what depends on what: `create-formation` was there almost two
   minutes before the CLI it installs, the CLI 36 seconds before `@formationjs/project`,
   and `@formationjs/state-kit` came nearly two minutes after the first package that
   depends on it. For that long those could not be installed.
7. The 26 tags were made at the commit published from, after the registry had all 26.
8. The docs site moved with the first pull request after the publish. Its pages had been
   written before the publish and kept off `main` until then.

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
  project is told to install and every version this repository's lock files hold (the docs
  site's among them), and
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
