---
"@formationjs/project": patch
---

A test that runs and asks nothing fails in a created project, where it used to pass. One that goes over a list which came back empty looked, in a report, the same as one that checked every item. The project's `vitest.config.ts` sets `expect.requireAssertions`, and every test a template writes asks something under it. To have this in a project that exists, run `formation upgrade`, and give a test of your own that then fails something to ask.
