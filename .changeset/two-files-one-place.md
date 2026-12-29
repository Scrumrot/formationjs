---
"@formationjs/project": patch
"@formationjs/cli": patch
---

A template that writes two files whose paths differ only by capitals is refused, by `create`, `upgrade` and `check-template`. A layer replaces a file by its path as it is spelt, so `src/App.ts` in a choice's directory did not replace `src/app.ts` in `base`, and a project was given both. On Windows and on a Mac the two are one file: it held whichever was written last, and the project's record listed two. The refusal names every spelling. Spell them the same, so that the one replaces the other, or give one another name.
