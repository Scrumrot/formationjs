<!-- formation:blocks -->

<!-- formation:block written-for -->

```json
{
  "web": {
    "state": "zustand",
    "ui": "shadcn",
    "list": "page",
    "out": "web/src/resources",
    "app": "web/src/web/pages.tsx",
    "theme": { "mode": "light" }
  }
}
```

<!-- formation:end -->

<!-- formation:block what-it-looks-like -->

**What it looks like is in the config as well.** `"theme"` under `"web"` is a few
tokens, each of which may be left out: `mode` (`light`, `dark` or `system`), `primary` (a
colour, as `#rrggbb`), `radius` (a corner, in pixels), `density` (`comfortable` or
`compact`) and `font` (a font family as CSS writes one, and one the reader's machine has:
none is fetched). `web/src/web/theme.ts` is written from them on every sync, and `main.tsx`
calls it before the app is drawn. There is a sixth, `secondary`, for the other kit. It
changes nothing here, and a sync says so.

What the tokens do not reach is in `web/src/web/styles.css`, which is yours: every colour of
the app as a CSS variable, the light ones under `:root` and the dark ones under `.dark`.
Change a colour in both. The tokens are set over it as the app starts, so a `primary` or a
`radius` in the config is the one that counts.

**What it is drawn with is yours too.** The app is drawn with [shadcn/ui](https://ui.shadcn.com)
on Tailwind 4, and that kit is files and not a package. The components the app uses are
in `web/src/components/ui`, as shadcn's own tool copies them in: its "new-york" style over
`radix-ui`, as of version 4.23 of that tool. They are the project's to change and
no sync writes them again. They differ from the kit's in four things: the ring that says where
the keyboard is has its whole colour and not half of it, a button under a pointer takes a colour
of its own (`--primary-hover`) in place of a paler one that words could not be read on, a list
of choices carries the page's number (see "Serving the app"), and `tabs` holds the one
variant the app draws. Every one imports `cn` from `web/src/lib/utils.ts`. To add another, run
`npx shadcn@latest add <name>` in `web/`: `web/components.json` tells it where things are.
Do not run it for one that is there, which it would replace. One that comes with
`ring-ring/50` is given `ring-ring`: at half its strength the ring is under 2 to 1 on the page.

Nothing moves as a dialog or a list opens. The kit's classes for that are in its
components and mean nothing without `tw-animate-css`, a package this project does not have.
Install it and import it in `styles.css` to have them.

`@/` in an import is `web/src/`. `web/tsconfig.json`, `web/vite.config.ts` and
`web/vitest.config.ts` each say so, for the compiler, the build and the tests.

<!-- formation:end -->
