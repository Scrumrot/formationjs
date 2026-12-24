import { defineConfig } from "vitest/config";

// A config of its own, so the tests run the same whether this project stands
// alone or sits inside a larger repository with a config further up. And not
// `vite.config.ts`, which is how the web app is built and served: the tests
// need none of that, and a test run should not start depending on it.
export default defineConfig({
  test: {
    // `.tsx` for the web app's, which draw it. Each of those says at its top
    // that it runs in a browser's environment; the rest run in Node's.
    include: ["test/**/*.test.{ts,tsx}"],
    // What a test starts for itself (a server, a database) can take a few
    // seconds on a cold machine.
    testTimeout: 30_000,
  },
});
