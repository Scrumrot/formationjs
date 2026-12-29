import { configure } from "@testing-library/dom";

// How long a test waits for something to be drawn (`findByRole`, `waitFor`).
//
// Left alone that is one second, and a machine with other work on it can take
// longer to draw a page: the app is as it should be, and its test fails. A
// wait ends the moment what it waits for is there, so a longer one costs
// nothing where a test passes. Well under `testTimeout` (`vitest.config.ts`),
// so that a test which fails says what was not there, and not that its time
// was up.
configure({ asyncUtilTimeout: 5_000 });

// What the kit's components ask of a browser and jsdom has not got. They
// report layout and a pointer's capture, jsdom has neither, and no test here
// asks about either: `npm run test:e2e`, where a project has it, is where
// those are real. Without them a list of choices throws the moment it is
// pressed, and a switch as soon as it is drawn.
//
// Read before every test file, and most of those run in Node's environment
// and draw nothing: there is no `Element` there to give anything to.

const nothing = (): void => undefined;

if (typeof Element !== "undefined") {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    setPointerCapture: nothing,
    releasePointerCapture: nothing,
    scrollIntoView: nothing,
  });

  Object.assign(globalThis, {
    // A function and not an arrow: it is called with `new`, and one that
    // answers with an object hands that object back. Nothing here is ever
    // resized, so one that never reports is exact.
    ResizeObserver: function () {
      return { observe: nothing, unobserve: nothing, disconnect: nothing };
    },
  });
}
