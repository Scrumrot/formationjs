---
"@formationjs/ui-mui": patch
"@formationjs/ui-shadcn": patch
"@formationjs/project": patch
"@formationjs/cli": patch
---

What formation draws before anybody chose a colour can be read, and a list's heading fits
a phone.

Three faults were seen in a browser, in an app made from the `fullstack` template with no
colour of its own. What formation writes by default is now held to WCAG 2, level AA, in
light and in dark: 4.5 to 1 for text.

**A dark page's red for an error.** After the next `formation sync`, the `theme.ts` of a
project whose `theme` says `"mode": "dark"` or `"mode": "system"` has a red of its own in
its dark palette:

```ts
error: { main: "#f8857c", dark: "#f44336" }
```

No token sets it, so it was MUI's own (`#f44336`), and that could not be read in two
places. The line under a field that says what is wrong with it, with the field's label,
was 3.13 to 1 in a dialog, and is 4.74. The word on "Remove" was white on that red at
3.68 to 1, and is black on the lighter one at 7.5, and at 5.18 under a pointer. `main` is
MUI's red held to the rule a `primary` of yours is held to on a dark page, so the two
cannot come apart. With `"mode": "system"` and no colour the module said
`colorSchemes: { light: true, dark: true }`, and now says what its dark scheme is. A
project with `"mode": "light"`, or no `mode`, is written as it was: MUI's red there is
4.98 to 1. For another red, make a theme of your own over the generated one
(`createTheme(theme, { ... })`), as for anything the tokens do not reach.

**A list page's heading.** After the next sync every `<Entity>ListPage.tsx` is written
again. The row that holds a page's heading and its buttons wraps, and so does the group
of buttons in it. At 390 pixels wide, a heading with Export, Import and New beside it
pushed the last button off the page and the page 43 pixels sideways. The buttons now go
under the heading, and under one another where they are wider than the page. Where they
fit on one row nothing moves. Under `shadcn` it is the same change, by `flex-wrap`.

**The page's own background.** A new project's `src/web/App.tsx` draws the page on the
theme's `background.default`, in light as it already did in dark. It drew a light page
on a grey of its own (`grey.50`), and MUI's blue, which every outlined and text button is
written in, was 4.41 to 1 there. On the theme's white it is 4.6. That file is the
project's own, written when the project is created and never by a sync, so a project made
before this keeps its grey. To have the change, make the frame's `sx` in `App.tsx` this:

```tsx
<Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
```

A `primary` of your own is still written as you gave it on a light page, and nothing
checks it there.
