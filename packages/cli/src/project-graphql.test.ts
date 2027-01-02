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
        'app.route("/graphql", createGraphRoutes(repositories, audit));',
      );
      expect(contentOf(ran, "src/app.ts")).toContain(
        'import { createGraphRoutes } from "./graphql/routes";',
      );
      // The handlers the routes ask, found from where the module is written.
      // With them, what the handlers answer to a body that is too large: an input is held to
      // that size here, and is refused in the words the route has.
      // However the line is laid out, which is by the width the project formats to.
      expect(contentOf(ran, "src/graphql/graph.ts")).toMatch(
        /import \{\s*TOO_LARGE as TOO_LARGE_1,\s*createTaskHandlers,?\s*\} from "\.\.\/resources\/tasks\/handlers";/,
      );
      expect(contentOf(ran, "src/graphql/schema.ts")).toContain('"type Query {",');
    }));

  // The record in every project that writes, since a write goes on it in every one.
  it("is handed who is calling where the project asks, and the record", () =>
    inService({ auth: "oidc" }, async ({ saying }) => {
      const asking = await saying(graphed);
      const keeping = await saying((given) => ({
        ...given,
        server: { ...given.server, graphql: "graph", audit: "reads-and-writes" },
      }));

      expect(errors(asking)).toEqual([]);
      expect(contentOf(asking, "src/app.ts")).toContain(
        'app.route("/graphql", createGraphRoutes(repositories, identify, audit));',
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

  // Beside each framework a service may be created on. What is written for the
  // key is the same three modules, and the one that reaches the graph is the
  // framework's own, mounted the way that framework mounts a resource's routes.
  it.each([
    {
      api: "hono",
      mounted: (handed: string) => `app.route("/graphql", createGraphRoutes(${handed}));`,
      made: 'import { Hono } from "hono";',
      answers: 'app.post("/", async (c) => {',
    },
    {
      api: "express",
      mounted: (handed: string) => `app.use("/graphql", alone(createGraphRoutes(${handed})));`,
      made: 'import { Router } from "express";',
      answers: 'router.post("/", (request, response) =>\n    contained(async () => {',
    },
    {
      api: "fastify",
      mounted: (handed: string) =>
        `void app.register(createGraphRoutes(${handed}), { prefix: "/graphql" });`,
      made: 'import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";',
      answers: 'app.post("/", { prefixTrailingSlash: "no-slash" }, answered);',
    },
  ])(
    "writes the route and mounts it beside --api $api, handed what the project has",
    async ({ api, mounted, made, answers }) => {
      const written = (ran: RunResult): void => {
        expect(errors(ran)).toEqual([]);
        expect(changed(ran)).toEqual(expect.arrayContaining(["src/app.ts", ...MODULES]));
        // The binding is this framework's, and it asks the one module that
        // answers, which has no framework in it.
        expect(contentOf(ran, "src/graphql/routes.ts")).toContain(made);
        expect(contentOf(ran, "src/graphql/routes.ts")).toContain(answers);
        expect(contentOf(ran, "src/graphql/routes.ts")).toContain('} from "./graph";');
        expect(contentOf(ran, "src/graphql/graph.ts")).not.toMatch(/from "(hono|express|fastify)/);
        expect(contentOf(ran, "src/app.ts")).toContain(
          'import { createGraphRoutes } from "./graphql/routes";',
        );
      };

      // How a line is laid out is the formatter's to say, and a long one is
      // broken where it has to be: the mount is looked for without its layout.
      const tight = (text: string): string => text.replace(/\s+/g, "").replace(/,\}/g, "}");
      const mounts = (ran: RunResult, handed: string): void =>
        expect(tight(contentOf(ran, "src/app.ts"))).toContain(tight(mounted(handed)));

      // Open to anyone: the repositories, and the record that every write goes on.
      await inService({ api }, async ({ saying }) => {
        const open = await saying(graphed);

        written(open);
        mounts(open, "repositories, audit");
      });
      // And with who is calling between them, where the project asks.
      await inService({ api, auth: "oidc" }, async ({ saying }) => {
        const asking = await saying(graphed);
        const keeping = await saying((given) => ({
          ...given,
          server: { ...given.server, graphql: "graph", audit: "reads-and-writes" },
        }));

        written(asking);
        written(keeping);
        mounts(asking, "repositories, identify, audit");
        mounts(keeping, "repositories, identify, audit");
      });
    },
  );

  it("writes the one module that answers the same beside every framework, to the letter", async () => {
    const written = async (api: string): Promise<readonly string[]> => {
      const kept: string[] = [];

      await inService({ api, auth: "oidc" }, async ({ saying }) => {
        const ran = await saying((given) => ({
          ...given,
          server: { ...given.server, graphql: "graph", audit: "reads-and-writes" },
        }));

        kept.push(contentOf(ran, "src/graphql/graph.ts"), contentOf(ran, "src/graphql/schema.ts"));
      });

      return kept;
    };
    const [hono, express, fastify] = await Promise.all(["hono", "express", "fastify"].map(written));

    expect(hono?.[0]).toContain("export const createGraph");
    expect(express).toEqual(hono);
    expect(fastify).toEqual(hono);
  });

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

  it("says where the package is listed only for development, which a build without those leaves out", () =>
    inService({}, async ({ root, saying }) => {
      const said = (result: RunResult) =>
        result.diagnostics.filter((diagnostic) => diagnostic.code === "graphql/package-missing");
      const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as Readonly<{
        dependencies: Readonly<Record<string, string>>;
        devDependencies: Readonly<Record<string, string>>;
      }>;
      const listing = async (sections: Readonly<Record<string, unknown>>): Promise<RunResult> => {
        await writeFile(
          join(root, "package.json"),
          JSON.stringify({ ...manifest, ...sections }),
          "utf8",
        );

        return saying(graphed);
      };
      const forDevelopment = { ...manifest.devDependencies, graphql: "^16.15.0" };
      const only = await listing({ devDependencies: forDevelopment });

      // A created service's image installs with `--omit=dev` around a bundle
      // that leaves packages out, so the service would start with no graphql
      // to import. Nothing was said of it: the package was "listed".
      expect(only.ok).toBe(true);
      expect(said(only)).toEqual([
        {
          severity: "info",
          code: "graphql/package-missing",
          message:
            '"graphql" is set, and what answers it imports the package graphql when the service runs. package.json lists it under devDependencies only, and an install without those (npm ci --omit=dev, which a created service\'s image runs) leaves it out. Unless the build bundles it, move it: npm install --save-prod graphql@^16.15.0',
          source: "package.json",
        },
      ]);
      // In both, it is where a running service finds it: nothing to say.
      expect(
        said(
          await listing({
            dependencies: { ...manifest.dependencies, graphql: "^16.15.0" },
            devDependencies: forDevelopment,
          }),
        ),
      ).toEqual([]);
      // A section that is not one lists nothing, whichever it is. One at a
      // time: they share the one manifest.
      const aList = said(await listing({ devDependencies: ["graphql"] }));
      const nothing = said(await listing({ devDependencies: null }));
      const aWord = said(
        await listing({ devDependencies: forDevelopment, dependencies: "graphql" }),
      );

      expect([aList, nothing, aWord].map((found) => found.map((one) => one.severity))).toEqual([
        ["warning"],
        ["warning"],
        ["info"],
      ]);
      // And not said of a project that was not asked for a graph.
      await listing({ devDependencies: forDevelopment });
      expect(said(await saying((given) => given))).toEqual([]);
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

  it("refuses a subgraph beside Spring, and says where it is built", () =>
    inService({ template: "spring-service" }, async ({ saying }) => {
      const ran = await saying((given) => ({
        ...given,
        server: { ...given.server, graphql: "subgraph" },
      }));

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => diagnostic.message)).toEqual([
        'graphql "subgraph" is built beside "api" hono, express, fastify or axum, where it answers queries and mutations. Beside "api" spring it is on the roadmap but not implemented yet.',
      ]);
    }));
});
