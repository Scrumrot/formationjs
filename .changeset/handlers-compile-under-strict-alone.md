---
"@formationjs/server-kit": patch
---

A generated `handlers.ts` compiles in an app whose TypeScript options do not have `exactOptionalPropertyTypes`. It did not: the type of a remove's refusal was left for the compiler to work out, and without that option it worked out "an answer, or nothing", so every `handlers.ts` with a delete in it failed with TS2322. The call now says the type. Both examples compile their generated code a second time under `strict` alone, which is what an app that turned on only what `tsc --init` does would have.
