import { defineConfig } from "vitest/config";

// Node, not a DOM: what is under test here is a server. The Hono routes are
// driven through Hono's own `app.request`, in process. Express has no such
// thing, so its routes listen on a port of their own on this machine and are
// asked over HTTP.
export const config = defineConfig({
  test: {
    environment: "node",
    // A test that ran and asked nothing fails: see the root `vitest.config.ts`.
    expect: { requireAssertions: true },
    include: ["src/**/*.test.ts"],
    // Starting Postgres (PGlite, in-process) takes a few seconds on a cold CI runner.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

// Default export: vitest finds its config no other way (the same exception the
// repo root's vitest.config.ts documents).
export default config;
