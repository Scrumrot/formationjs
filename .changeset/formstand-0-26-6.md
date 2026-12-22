---
"@formationjs/cli": patch
---

`formation adopt` asks an app that keeps its forms in formstand for `^0.26.6`, where it asked
for `^0.26.4`. 0.26.6 writes null, and not undefined, when a number input is emptied over a
schema read through `z.preprocess`. That is how formation writes a field whose name every
object already has (`toString`, `constructor`), so the fix reaches a number field of such a
name that may be null. 0.26.5 had that fix and broke the same thing for text, so it is
passed over.
