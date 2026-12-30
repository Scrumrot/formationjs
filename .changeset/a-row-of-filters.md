---
"@formationjs/core": patch
"@formationjs/framework-react": patch
"@formationjs/ui-mui": patch
"@formationjs/ui-shadcn": patch
"@formationjs/cli": patch
"@formationjs/project": patch
---

A list page keeps its filters to one row, with the rest behind "More filters", and a long text field gets a contains filter.

**The row.** A field's control counts as one box and a range as two. The first four boxes' worth stay over the table with Apply and Clear, and the rest are folded away behind a third button, More filters. It draws them under the row and folds them away again. Folded away they still narrow the list, and the button says how many of them hold something: "More filters (2)". Where Apply is refused for one of them, they are drawn. Before, every control was drawn: a resource with a few fields and the two stamps' ranges began its list halfway down the window, and under MUI Clear could be left on a line by itself. Apply and Clear now wrap together. Under MUI every box over a list is one width, where a text box was drawn wider than a pick: four of them and the buttons were wider than the page.

**A long text.** A field of prose (`"format": "multiline"`, or room for a paragraph) had no control over a list, since nobody types a paragraph to the letter. It has a box now, which asks for the records whose text contains what was typed (`body.contains`), as a short text's box does. A secret still has none.

`npm run sync` brings both to a project that exists. Its browser tests (`test/browser/app.spec.ts`) open the fold before they look for a control in it, and look at the page with it open: `formation upgrade` brings that file.
