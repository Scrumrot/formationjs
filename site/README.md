# The documentation site

What is published at <https://scrumrot.github.io/formationjs/>: pages written in Markdown
under `src/content/docs`, drawn by [Starlight](https://starlight.astro.build), and one
thing a page of text cannot show, which is a form formation generated, running in the page.

It is a project of its own and not a package of the workspace. It installs the released
formation from npm, as a reader of the site would, so the site says what the release does
and not what `main` does. `pnpm install` at the root does not install it, and the root's
tests, type check and `check:advisories` do not read it. The root's format check does.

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

## Publishing

`.github/workflows/pages.yml` builds the site on a pull request that touches it, and
publishes it when one is merged.

## What `overrides` is for

`css-what` reaches the site by way of Astro's SVG optimiser, at a version with known
advisories (a selector parser that can be made to overflow the stack). It parses nothing a
reader sends: it runs at build time on the site's own files. The fixed version is a major
version on, which what depends on it does not ask for yet, so `package.json` asks for it
by name. With it `npm audit` finds nothing, and the site builds the same. Take the entry
out when `npm audit` is clean without it.
