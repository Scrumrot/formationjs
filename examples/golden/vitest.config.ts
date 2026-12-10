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
      {
        test: {
          name: "zustand-mui9-axum",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
    ],
  },
});

// Default export: vitest finds its config no other way (the same exception the
// repo root's vitest.config.ts documents).
export default config;
