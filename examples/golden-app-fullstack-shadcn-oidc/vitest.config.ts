import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// A config of its own, so the tests run the same whether this project stands
// alone or sits inside a larger repository with a config further up. And not
// `vite.config.ts`, which is how the web app is built and served: the tests
// need none of that, and a test run should not start depending on it.
export default defineConfig({
  // The one thing the two share: how the kit's components are imported.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    // What the kit asks of a browser and jsdom has not got, and how long a test
    // waits for what the app draws.
    setupFiles: ["test/jsdom.setup.ts"],
    // `.tsx` for the web app's, which draw it. Each of those says at its top
    // that it runs in a browser's environment; the rest run in Node's.
    include: ["test/**/*.test.{ts,tsx}"],
    // A test that ran and asked nothing fails, where it used to pass: one
    // that goes over a list which came back empty looks, in a report, the
    // same as one that checked every item.
    expect: { requireAssertions: true },
    // What a test starts for itself (a server, a database) can take a few
    // seconds on a cold machine.
    testTimeout: 30_000,
  },
});
