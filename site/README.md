# The documentation site

What is published at <https://scrumrot.github.io/formationjs/>: pages written in Markdown
under `src/content/docs`, drawn by [Starlight](https://starlight.astro.build), and one
thing a page of text cannot show, which is a form formation generated, running in the page.

It is a project of its own and not a package of the workspace. It installs the released
formation from npm, as a reader of the site would, so the site says what the release does
and not what `main` does. `pnpm install` at the root does not install it, and the root's
tests and type check do not read it. The root's format check does, and so does
`check:advisories`: it asks about every package `package-lock.json` here holds, every day,
so an advisory on one of them is met the day after it is published and not when somebody
next touches the site.

## Run it

It needs Node 22.23.4 or newer, which is newer than `engines` asks of the rest of the
repository.

```bash
cd site
npm ci
npm run dev       # the site, rebuilt as a page is saved
npm run build     # generates the forms, then writes dist/
npm run preview   # serves dist/ as GitHub Pages would
```

Where the machine's Node is older, the same in a container:

```bash
docker run --rm -it -p 4321:4321 -v "$PWD:/site" -w /site node:26-slim sh -c "npm ci && npm run dev -- --host"
```

## The forms

`scripts/generate.mjs` runs `formation generate` on each schema under `schemas/` and writes
`src/generated/`, which is not committed. `npm run build` runs it first, so a form on the
site is what the tool writes today from the schema printed beside it.
`src/components/LiveForm.tsx` is the one hand-written component: it gives the generated
form somewhere to send its values, and tells it whether the page is light or dark.

To show what a new release generates, take it up in `package.json` and the lock file, and
run the Site workflow.

## The look

A rock formation in cross-section: a surface, and strata under it. `src/styles/theme.css`
names the colours after minerals and says why, and `src/components/Hero.astro` is the home
page's opening, which draws the schema as the surface and what formation writes from it as
the beds beneath. Headings are set in Bricolage Grotesque and code in IBM Plex Mono, both
installed from npm and served by the site itself, so a reader's browser asks nobody else
for anything. Text is in the reader's own system face.

## Keeping the pages true

`npm run check`, after a build, runs two scripts from the repository's root.

`scripts/shown-commands.mjs` runs every formation command the pages show, page by page from
the top down, with the installed release. A `text` block straight after a command is what it
has to print (`...` for lines left out). A schema a command reads is one a page prints under
its path (`title="schemas/customer.json"`), or a file in `shown/`. Commands that need a
network, a database or a cluster are passed over by name, so a new one fails until it is
named or can be run. One page alone: `node ../scripts/shown-commands.mjs guides/forms.md`.

`scripts/check-docs.mjs` asks what can be asked of a page without reading it:

- **The commands page is written, not kept.** `reference/commands.md` is what `--help`
  prints. After a new release, `node ../scripts/check-docs.mjs --write` writes it again,
  and the check fails until it has.
- **The tables of values** on the reference pages (what `--state` takes, which templates
  there are) are held to what `formation describe` lists: a value missing from a table,
  one a table has and the tool does not, and a status that differs each fail.
- **Every command and flag a page mentions** is one the tool has, with a value it takes.
- **Every page names what it was written from**, in `sources.json`: files of this
  repository, or one section of one, each with a fingerprint of its text. When a source
  changes, its pages fail until somebody has read them against it and run
  `node ../scripts/check-docs.mjs --accept <page>`. A new page fails until it has an
  entry, and `{}` is the entry of a page that is written or checked another way.
- **Every link** on the built site leads to a page and an anchor that are there.

Once a week the workflow also asks npm whether there is a newer formation than the one
these pages describe.

None of this can tell whether a sentence is right. It can tell that what the sentence
was written from has moved, which is when somebody should look.

## Publishing

`.github/workflows/pages.yml` builds the site on a pull request that touches it, and
publishes it when one is merged.

## What `overrides` is for

Two packages reach the site by way of Astro's SVG optimiser, each at a version with known
advisories: `css-what` (a selector parser that can be made to overflow the stack) and
`domutils` (a deeply nested document can take it very long to walk, or overflow the stack).
Neither reads anything a reader sends: they run at build time on the site's own files. Each
fixed version is a major version on, which what depends on it does not ask for yet, so
`package.json` asks for both by name. With them `npm audit` finds nothing, and the site
builds the same. `domutils` went a major version past what the optimiser's selector engine
was written for, so the optimiser was tried on a picture whose styles go through it, and
gave what it should. Take an entry out when `npm audit` is clean without it.
