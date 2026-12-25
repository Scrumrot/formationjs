---
---

Nothing to release. The tests are typechecked: `pnpm typecheck:tests` reads every test file and test kit under `packages/*/src`, `laws/` and `scripts/` in one program with the source they test, under the settings the source is built with, and writes nothing. The build leaves tests out, so that none is built into a package, and vitest does not read their types, so until now nothing did. It is a step of `pnpm verify` and of CI's `check` job, after the build. What it found is mended in the tests, with no test's name changed.
