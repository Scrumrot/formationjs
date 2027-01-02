import { availableParallelism } from "node:os";

import { defineConfig } from "vitest/config";

// Node, not a DOM: what is under test here is two servers. The TypeScript one
// is asked in process. The Java one is the jar Gradle made (`bootJar`), run in
// one JVM that starts a service of its own for each case.
export const config = defineConfig({
  test: {
    environment: "node",
    include: ["spec/**/*.test.ts"],
    // A service over Postgres holds ten connections, and a server has a hundred. With
    // eight files at a time the thirteen went over that. With four they take as long:
    // one of them is most of the run.
    maxWorkers: Math.min(4, availableParallelism()),
    // A few thousand requests to each server per case, and a JVM to start.
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});

// Default export: vitest finds its config no other way (the same exception the
// repo root's vitest.config.ts documents).
export default config;
