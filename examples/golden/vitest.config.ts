import { defineConfig } from "vitest/config";

import { projectFor } from "./vitest.shared";

// The targets generate.mjs writes, one vitest project each.
export const config = defineConfig({
  test: {
    projects: [
      projectFor({ state: "zustand", ui: "mui9" }),
      projectFor({ state: "zustand", ui: "mui7" }),
      projectFor({ state: "formstand", ui: "mui9" }),
      projectFor({ state: "react-hook-form", ui: "mui9" }),
      projectFor({ state: "tanstack-form", ui: "mui9" }),
      projectFor({ state: "zustand", ui: "shadcn" }),
      // The web side of a resource whose routes are in Rust. Nothing in it is
      // rendered: what is drawn is, file for file, the text the zustand and
      // MUI 9 project above renders and drives, and this project's one spec is
      // what says so. It reads files and needs no DOM to do it.
      //
      // The spec of a theme's colours (`theme.test.ts`) runs here too, for the
      // same reason and no other: it works out numbers from a palette and
      // draws nothing. It is about the MUI 9 and MUI 7 trees, not this one.
      {
        test: {
          name: "zustand-mui9-axum",
          environment: "node",
          // A test that ran and asked nothing fails: see the root `vitest.config.ts`.
          expect: { requireAssertions: true },
          include: ["src/**/*.test.ts"],
        },
      },
    ],
  },
});

// Default export: vitest finds its config no other way (the same exception the
// repo root's vitest.config.ts documents).
export default config;
