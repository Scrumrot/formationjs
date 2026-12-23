---
"@formationjs/core": minor
"@formationjs/ui-mui": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

What an app looks like is data in the config: `theme` under `web`.

Every generated app looked the same, and the only theme was whatever the project wrote
by hand. `theme` is a small closed set of tokens, each optional:

```json
{
  "web": {
    "ui": "mui",
    "list": "page",
    "app": "src/web/pages.tsx",
    "theme": {
      "mode": "system",
      "primary": "#0b6e4f",
      "secondary": "#c2410c",
      "radius": 10,
      "density": "compact",
      "font": "Inter, system-ui, sans-serif"
    }
  }
}
```

`formation sync` writes a module that makes Material UI's theme from them, `theme.ts`
beside the module of pages, and writes it again on every run. Each value is held to its
rule when the config is read: a colour is `#rgb` or `#rrggbb`, a corner a whole number of
pixels from 0 to 32, and a font a family as CSS writes one. No font is fetched or bundled.
An unknown token is refused. The key needs `app`, and is refused for `shadcn`, whose
colours are the CSS variables of a stylesheet the app owns.

A colour is the one given on a light page. On a dark one (`dark`, and the dark half of
`system`) a colour too dark for text to be read in is written as the nearest lighter one
that reads at 4.5 to 1 on a dialog, and the module says so. The app's page also takes the
theme's own background under a dark theme, where it was a light grey whatever the theme.

A project created from `fullstack`, `rust-fullstack` or `rust-fullstack-single` now has
`"theme": { "mode": "light" }` and an entry (`main.tsx`) that hands the theme to MUI's
`ThemeProvider`, which draws what it drew before. A project created earlier is unchanged
until it adds the key. It then edits its own `main.tsx` once: import `ThemeProvider` from
`@mui/material` and `theme` from `./theme`, and wrap `<CssBaseline />` and `<App />`.

`formation upgrade` carries the template's new `main.tsx` into such a project and does not
change its config. Where the entry it wrote imports `./theme` and the config has no
`theme`, the run now says so, with the line to add: until it is added the app does not
compile.
