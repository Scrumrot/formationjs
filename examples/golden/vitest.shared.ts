import { fileURLToPath } from "node:url";

import type { TestProjectInlineConfiguration } from "vitest/config";

export type Target = Readonly<{
  state: "zustand" | "formstand" | "react-hook-form" | "tanstack-form";
  /** The `--ui` value with the `@` dropped: also the suffix of the generated tree. */
  ui: "mui9" | "mui7" | "shadcn";
}>;

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

type Alias = Readonly<{ find: RegExp; replacement: string }>;

type KitSetup = Readonly<{
  /** Which file in src/kit answers the specs' questions about this kit. */
  kit: "mui" | "shadcn";
  define: Readonly<Record<string, string>>;
  alias: readonly Alias[];
  setupFiles: readonly string[];
}>;

// No fallback entry: a new `ui` has to say how its run is set up.
const KITS: Readonly<Record<Target["ui"], KitSetup>> = {
  mui9: { kit: "mui", define: { __MUI_MAJOR__: "9" }, alias: [], setupFiles: [] },
  mui7: {
    kit: "mui",
    define: { __MUI_MAJOR__: "7" },
    // MUI 7 is installed beside 9 under the alias `mui7`; redirecting the
    // bare specifier runs the mui@7 output against the real MUI 7 runtime.
    alias: [{ find: /^@mui\/material(\/.*)?$/, replacement: "mui7$1" }],
    setupFiles: [],
  },
  shadcn: {
    kit: "shadcn",
    define: {},
    // shadcn components are files in the app, imported through the app's own
    // alias. This is that alias, as components.json declares it.
    alias: [{ find: /^@\/(.*)$/, replacement: here("./src/$1") }],
    setupFiles: [here("./src/kit/shadcn.setup.ts")],
  },
};

/**
 * One test file, run once per target stack. The specs import the forms through
 * `@generated`, reach into the form's state through `@harness`, and ask what
 * little they need to know about the UI kit through `@kit`; each target's
 * project points those aliases at its own generated tree, its own state
 * library's harness and its own kit's — so the same assertions hold every
 * stack to the same behaviour.
 */
export const projectFor = ({ state, ui }: Target): TestProjectInlineConfiguration => {
  const setup = KITS[ui];

  return {
    // esbuild reads JSX settings from a file named exactly `tsconfig.json`, and
    // this project has one tsconfig per target instead. Stated here, the tests
    // compile JSX the way the app would (`jsx: "react-jsx"`).
    esbuild: { jsx: "automatic" },
    define: { ...setup.define },
    resolve: {
      alias: [
        {
          find: /^@generated\/(.*)$/,
          replacement: here(`./src/generated/${state}-${ui}/$1`),
        },
        { find: /^@harness$/, replacement: here(`./src/harness/${state}.ts`) },
        { find: /^@kit$/, replacement: here(`./src/kit/${setup.kit}.ts`) },
        ...setup.alias,
      ],
    },
    test: {
      name: `${state}-${ui}`,
      environment: "jsdom",
      // A test that ran and asked nothing fails: see the root `vitest.config.ts`.
      expect: { requireAssertions: true },
      include: ["src/**/*.test.tsx"],
      setupFiles: [...setup.setupFiles],
      // A select portals its menu and animates it; a cold first run under
      // load can pass the 5s default without anything being wrong.
      testTimeout: 20_000,
    },
  };
};
