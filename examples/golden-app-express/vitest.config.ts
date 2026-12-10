import { defineConfig } from "vitest/config";

// A config of its own, so the tests run the same whether this project stands
// alone or sits inside a larger repository with a config further up.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Starting the embedded Postgres takes a few seconds on a cold machine.
    testTimeout: 30_000,
  },
});
