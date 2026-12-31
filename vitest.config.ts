import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const WORKERS_AT_MOST = 12;

const source = (name: string): string =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

// One root project rather than per-package configs: every package here is pure
// TypeScript with no environment of its own, so splitting them would buy
// nothing but a config file per package to keep in sync. The generated *output*
// does need a DOM to be tested, and that lives in examples/golden with its
// own config.
export const config = defineConfig({
  resolve: {
    // Each package's `exports` points at `dist`, which only exists after a
    // build. Aliasing to source lets `pnpm test` run on a fresh checkout and
    // makes a test see the edit that was just made, not the last build of it.
    alias: {
      "@formationjs/core": source("core"),
      "@formationjs/registry": source("registry"),
      "@formationjs/ingest-json-schema": source("ingest-json-schema"),
      "@formationjs/ingest-zod": source("ingest-zod"),
      "@formationjs/schema-zod": source("schema-zod"),
      "@formationjs/state-kit": source("state-kit"),
      "@formationjs/state-zustand": source("state-zustand"),
      "@formationjs/state-formstand": source("state-formstand"),
      "@formationjs/state-react-hook-form": source("state-react-hook-form"),
      "@formationjs/state-tanstack-form": source("state-tanstack-form"),
      "@formationjs/ui-kit": source("ui-kit"),
      "@formationjs/ui-mui": source("ui-mui"),
      "@formationjs/ui-shadcn": source("ui-shadcn"),
      "@formationjs/framework-react": source("framework-react"),
      "@formationjs/resource": source("resource"),
      "@formationjs/server-kit": source("server-kit"),
      "@formationjs/api-hono": source("api-hono"),
      "@formationjs/api-express": source("api-express"),
      "@formationjs/api-fastify": source("api-fastify"),
      "@formationjs/api-axum": source("api-axum"),
      "@formationjs/api-spring": source("api-spring"),
      "@formationjs/db-postgres": source("db-postgres"),
      "@formationjs/client-fetch": source("client-fetch"),
      "@formationjs/project": source("project"),
      "@formationjs/cli": source("cli"),
    },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts", "laws/**/*.test.ts", "scripts/**/*.test.ts"],
    // Some of these tests start Postgres (PGlite, in process) to run what was
    // generated. The first start on a cold CI runner takes longer than the
    // default five seconds, and a timeout there says nothing about the code.
    //
    // Sixty seconds and not thirty since generated files are formatted until
    // formatting them again changes nothing (`settled` in the CLI's
    // `format.ts`), which is a second pass over every one. A test that creates
    // a whole project or two went from 14 seconds to 26 on a CI runner with
    // that, and the next feature that made a generated file longer took one
    // past thirty. The cost to a person is about half a second a resource.
    // A test that ran and asked nothing is a failure, and not a pass. One
    // that goes over a list which came back empty is how that happens, and it
    // looks the same in a report as one that checked every item.
    expect: { requireAssertions: true },
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Twelve files at once at most, and a machine with fewer threads is left
    // to what vitest gives it, which is what CI runs with. A test that creates
    // a whole project formats every file of it, and `packages/cli` has many
    // such tests. A desktop with 32 threads ran that many files at once, and
    // tests that take 17 to 33 seconds alone passed their 60 and 120: the same
    // ones each time, on `main` too, while a CI runner with four threads took
    // them at their usual pace. Capped at twelve the whole run passed there,
    // in 341 seconds against 357 uncapped.
    ...(availableParallelism() > WORKERS_AT_MOST ? { maxWorkers: WORKERS_AT_MOST } : {}),
  },
});

// Default export against the repo-wide named-exports-only rule: vitest resolves
// its config by default export and offers no alternative. Tool config files are
// the only place this exception applies.
export default config;
