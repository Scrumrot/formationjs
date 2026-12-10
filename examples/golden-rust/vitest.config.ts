import { defineConfig } from "vitest/config";

// Node, not a DOM: what is under test here is two servers. The TypeScript one
// is asked in process, through Hono's own `app.request`. The Rust one is the
// binary `cargo build` made, started on a port of its own and asked over HTTP.
export const config = defineConfig({
  test: {
    environment: "node",
    include: ["spec/**/*.test.ts"],
    // A few thousand requests to each server per resource.
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});

// Default export: vitest finds its config no other way (the same exception the
// repo root's vitest.config.ts documents).
export default config;
