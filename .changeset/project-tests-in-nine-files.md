---
---

Nothing to release. The CLI's tests of a project were one file that ran in one worker, and are nine files that run side by side, with no test changed. What they share is `packages/cli/src/project.test-kit.ts`, which is left out of the build and out of the package.
