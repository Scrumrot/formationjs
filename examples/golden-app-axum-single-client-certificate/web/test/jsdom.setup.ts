import { configure } from "@testing-library/dom";

// How long a test waits for something to be drawn (`findByRole`, `waitFor`).
//
// Left alone that is one second, and a machine with other work on it can take
// longer to draw a page: the app is as it should be, and its test fails. A
// wait ends the moment what it waits for is there, so a longer one costs
// nothing where a test passes. Well under `testTimeout` (`vitest.config.ts`),
// so that a test which fails says what was not there, and not that its time
// was up.
//
// Read before every test file, those that draw nothing among them.
configure({ asyncUtilTimeout: 5_000 });
