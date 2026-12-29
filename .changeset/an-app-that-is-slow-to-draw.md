---
"@formationjs/project": patch
---

The tests of a created app wait up to five seconds for what they ask the app to draw, where they gave up after one. On a machine with other work on it a page can take longer than that the first time, and a test failed with nothing wrong in the app. A test that passes takes as long as it did. This is in projects created from 0.8.1 on, in either look: `test/jsdom.setup.ts`, which `vitest.config.ts` names.
