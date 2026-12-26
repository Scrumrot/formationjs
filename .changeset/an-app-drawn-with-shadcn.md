---
"@formationjs/cli": minor
"@formationjs/core": minor
"@formationjs/mcp": minor
"@formationjs/project": minor
"@formationjs/ui-shadcn": minor
---

`formation create --template fullstack --ui shadcn` gives a project whose app is drawn with shadcn/ui on Tailwind 4. `rust-fullstack` and `rust-fullstack-single` take it too. `npm create formation` hands the option on, and the MCP tool `create_project` takes it as `ui`. `mui` is the default, and a project created without the option is what it was.

The project has the kit's components in `src/components/ui`, its variables for light and dark in `src/web/styles.css`, `components.json`, the `@` alias, and a frame of its own. It has no package of MUI's or Emotion's. The policy the app is served under is unchanged, with nothing unsafe in it.

`theme` under `web` works with `"ui": "shadcn"`. `sync` writes `theme.ts` beside the module of pages, which exports `applyTheme`: it sets the kit's `dark` class and CSS variables on the page's root element, for `mode`, `primary`, `radius`, `density` and `font`. A `primary` that cannot be seen on a page fills a button as the nearest colour that can, in light and in dark. `secondary` changes nothing there, and a run says so with a new diagnostic, `project/theme-unused`. The key was refused with shadcn before.

What is generated for shadcn/ui has changed, and the next `sync` writes it again. It had been typechecked and tested without its styles, and was looked at in a browser for the first time: a table's words wrap, a column of paragraphs keeps a readable width, the filters stand two to a row on a phone, links are underlined, and a form in a dialog fits the window. A form's dialog opens with the focus on itself and not in its first field: leaving that field marked it as missing, which moved the form under the pointer, and the first press on a switch or on Cancel was lost.

A run in a project drawn with shadcn/ui ends with the `npx shadcn@latest add` line for the components that are not there yet, and with none where they all are. It named every component the project imports before.

The kit a project was created with is put on record where it is not MUI, and `upgrade` goes by the record and not by `"ui"` in the config. A project made with MUI whose config names shadcn by now keeps its frame, its stylesheet and its packages, and the run says so.

A template of your own can offer it: `ui` is an option a manifest may list, with a layer for each choice. A layer may also be for two choices at once (`ui/shadcn+client-certificate/`), laid after the layer it is named for first. A template's files may use `{{ui}}`, what draws the app as a person names it.
