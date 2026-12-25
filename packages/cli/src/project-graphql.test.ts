import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.
//
// GraphQL beside the routes: `"graphql": "graph"` under `"server"`. What the
// modules answer is asked of projects that run (`examples/golden-api`, and a
// created one in `scripts/golden-app.mjs`). Here it is what a run writes for
// the key, what it says, and what it refuses.
describe("a project that answers GraphQL", () => {
  type Config = Readonly<{
    server: Readonly<Record<string, unknown>>;
    resources: readonly Readonly<Record<string, unknown>>[];
  }>;

  /** A created service, and a way to run it again with its config changed. */
  const inService = (
    options: Readonly<Record<string, unknown>>,
    body: (
      project: Readonly<{
        root: string;
        config: Config;
        saying: (change: (config: Config) => unknown) => Promise<RunResult>;
      }>,
    ) => Promise<void>,
  ): Promise<void> =>
    inDirectory(async (directory) => {
      const root = join(directory, "shop");
      const created = await executeCreate("shop", { ...create, ...options }, directory);

      expect(errors(created)).toEqual([]);

      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Config;

      await body({
        root,
        config,
        saying: async (change) => {
          await writeFile(
            join(root, "formation.config.json"),
            JSON.stringify(change(config)),
            "utf8",
          );

          return executeSync({ ...run, dryRun: true }, root);
        },
      });
    });

  const graphed = (config: Config, graphql = "graph"): Config => ({
    ...config,
    server: { ...config.server, graphql },
  });

  const changed = (result: RunResult): readonly string[] =>
    [...result.files.filter((file) => file.status !== "unchanged").map((file) => file.path)].sort();

  const contentOf = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";

  const MODULES = ["src/graphql/graph.ts", "src/graphql/routes.ts", "src/graphql/schema.ts"];

  it("is created by no template, and is nothing in a project that says none", () =>
    inService({}, async ({ config, saying }) => {
      expect(config.server).not.toHaveProperty("graphql");

      // One at a time: they share the one config file.
      const unsaid = await saying((given) => given);
      const none = await saying((given) => graphed(given, "none"));

      expect(changed(unsaid)).toEqual([]);
      expect(none.files).toEqual(unsaid.files);
      expect(none.diagnostics).toEqual(unsaid.diagnostics);
    }));

  it("writes three modules beside the app module, and the app that mounts them, and nothing else", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying(graphed);

      expect(errors(ran)).toEqual([]);
      expect(changed(ran)).toEqual(["src/app.ts", ...MODULES]);
      expect(contentOf(ran, "src/app.ts")).toContain(
        'app.route("/graphql", createGraphRoutes(repositories));',
      );
      expect(contentOf(ran, "src/app.ts")).toContain(
        'import { createGraphRoutes } from "./graphql/routes";',
      );
      // The handlers the routes ask, found from where the module is written.
      expect(contentOf(ran, "src/graphql/graph.ts")).toContain(
        'import { createTaskHandlers } from "../resources/tasks/handlers";',
      );
      expect(contentOf(ran, "src/graphql/schema.ts")).toContain('"type Query {",');
    }));

  it("is handed who is calling and the record where the project has them", () =>
    inService({ auth: "oidc" }, async ({ saying }) => {
      const asking = await saying(graphed);
      const keeping = await saying((given) => ({
        ...given,
        server: { ...given.server, graphql: "graph", audit: "reads-and-writes" },
      }));

      expect(errors(asking)).toEqual([]);
      expect(contentOf(asking, "src/app.ts")).toContain(
        'app.route("/graphql", createGraphRoutes(repositories, identify));',
      );
      expect(contentOf(asking, "src/graphql/graph.ts")).toContain(
        "handlers.tasks.read(caller, key)",
      );
      expect(errors(keeping)).toEqual([]);
      expect(contentOf(keeping, "src/app.ts")).toContain(
        'app.route("/graphql", createGraphRoutes(repositories, identify, audit));',
      );
      expect(contentOf(keeping, "src/graphql/graph.ts")).toContain(
        "createTaskHandlers(repositories.tasks, audit)",
      );
    }));

  it("says that the package is not among the project's dependencies, until it is", () =>
    inService({}, async ({ root, saying }) => {
      const missing = (result: RunResult) =>
        result.diagnostics.filter((diagnostic) => diagnostic.code === "graphql/package-missing");
      const without = await saying(graphed);
      const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as Readonly<{
        dependencies: Readonly<Record<string, string>>;
      }>;

      expect(without.ok).toBe(true);
      expect(missing(without)).toEqual([
        {
          severity: "warning",
          code: "graphql/package-missing",
          message:
            '"graphql" is set, and what answers it imports the package graphql, which package.json does not list: the project will not build until it does. Add it: npm install graphql@^16.15.0',
          source: "package.json",
        },
      ]);
      // Not said of a project that was not asked for one.
      expect(missing(await saying((given) => given))).toEqual([]);

      await writeFile(
        join(root, "package.json"),
        JSON.stringify({
          ...manifest,
          dependencies: { ...manifest.dependencies, graphql: "^16.15.0" },
        }),
        "utf8",
      );
      expect(missing(await saying(graphed))).toEqual([]);
    }));

  it("refuses a project with no app module, which has nothing to mount the route", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying((given) => {
        const { app: _app, openapi: _openapi, ...server } = given.server;

        return { ...given, server: { ...server, graphql: "graph" } };
      });

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["server", "graphql"],
          '"graphql" is set, and the route that answers it is mounted by the project\'s app module, which this project has none of. Set "app" under "server" to the module to write, or set "graphql" to "none".',
        ],
      ]);
    }));

  it("refuses anything else that would be answered at /graphql", () =>
    inService({}, async ({ saying }) => {
      const resource = await saying((given) => ({
        ...graphed(given),
        resources: given.resources.map((entry) => ({ ...entry, plural: "graphql" })),
      }));
      const described = await saying((given) => ({
        ...given,
        server: { ...given.server, graphql: "graph", openapi: "/graphql" },
      }));
      // Neither is a problem in a project that answers no queries.
      const without = await saying((given) => ({
        ...given,
        resources: given.resources.map((entry) => ({ ...entry, plural: "graphql" })),
      }));

      expect(resource.ok).toBe(false);
      expect(errors(resource).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["resources", "0", "plural"],
          '"Task" would be served under /graphql, which is where a project that sets "graphql" answers its queries. A resource is mounted first, so a query sent there would be taken for a record to create. Give the resource a different "plural", or set "graphql" to "none".',
        ],
      ]);
      expect(described.ok).toBe(false);
      expect(errors(described).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["server", "openapi"],
          '"openapi" is "/graphql", which is where a project that sets "graphql" answers its queries. Serve the description at a path of its own, such as "/openapi.json".',
        ],
      ]);
      expect(errors(without)).toEqual([]);
    }));

  // A schema with no field to ask by is no schema: `type Query` has to hold
  // one. So the run stops, and nothing is written that a server would fail
  // to start with.
  it("refuses a project that has nothing to ask: no resource, or none that is read", () =>
    inService({}, async ({ saying }) => {
      const empty = await saying((given) => ({ ...graphed(given), resources: [] }));
      const written = await saying((given) => ({
        ...graphed(given),
        resources: given.resources.map((entry) => ({ ...entry, operations: ["create"] })),
      }));
      // Neither is refused in a project that answers no queries.
      const without = await saying((given) => ({ ...given, resources: [] }));

      [empty, written].forEach((ran) => {
        expect(ran.ok).toBe(false);
        expect(errors(ran).map((diagnostic) => diagnostic.code)).toEqual([
          "graphql/nothing-to-ask",
        ]);
      });
      expect(errors(empty)[0]?.message).toMatch(/has no field to ask by|no resource/i);
      expect(errors(without)).toEqual([]);
    }));

  it("refuses the key beside any other framework, and says where it is built", () =>
    inService({ template: "rust-service" }, async ({ saying }) => {
      const ran = await saying(graphed);

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => diagnostic.message)).toEqual([
        'graphql "graph" is built beside --api hono, where it answers reads and the record a reference points at. Beside --api axum it is on the roadmap but not implemented yet.',
      ]);
    }));
});
