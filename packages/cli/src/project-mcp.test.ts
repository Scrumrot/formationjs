import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ProjectConfig } from "@formationjs/project";
import { templateIds, templates } from "@formationjs/project";
import { agentSurfaceIds, agentSurfaces, apiFrameworkIds } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import { configAsked, configWith, keyFlags, keysOf } from "./create-keys.js";
import { CHOICES } from "./describe.js";
import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, paths, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";
import { executeUpgrade } from "./upgrade.js";

// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.
//
// Tools for an agent beside the routes: `"mcp": "tools"` under `"server"`,
// and `formation create --mcp tools`. What the modules answer is asked of
// projects that run (`examples/golden-api/src/mcp.test.ts`, and every created
// one by its own `test/mcp.test.ts`). Here it is what a run writes for the
// key, what it says, and what it refuses.

const MODULES = ["src/mcp/routes.ts", "src/mcp/tools.ts"];

const json = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, "utf8")) as T;

/** A list as the registry's refusal says one: "a", "a or b", "a, b or c". */
const oneOf = (ids: readonly string[]): string =>
  ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} or ${ids.at(-1) ?? ""}`;

const built = (api: string): boolean =>
  agentSurfaces.tools.frameworks.some((framework) => framework === api);

describe("a project with tools for an agent", () => {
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

      const config = await json<Config>(join(root, "formation.config.json"));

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

  const tooled = (config: Config, mcp = "tools"): Config => ({
    ...config,
    server: { ...config.server, mcp },
  });

  const changed = (result: RunResult): readonly string[] =>
    [...result.files.filter((file) => file.status !== "unchanged").map((file) => file.path)].sort();

  const contentOf = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";

  it("is created by no template, and is nothing in a project that says none", () =>
    inService({}, async ({ config, saying }) => {
      expect(config.server).not.toHaveProperty("mcp");

      // One at a time: they share the one config file.
      const unsaid = await saying((given) => given);
      const none = await saying((given) => tooled(given, "none"));

      expect(changed(unsaid)).toEqual([]);
      expect(none.files).toEqual(unsaid.files);
      expect(none.diagnostics).toEqual(unsaid.diagnostics);
    }));

  it("writes two modules beside the app module, and the app that mounts them, and nothing else", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying(tooled);

      expect(errors(ran)).toEqual([]);
      // No warning either: there is no package to be missing.
      expect(ran.diagnostics.filter((entry) => entry.code.startsWith("mcp/"))).toEqual([]);
      expect(changed(ran)).toEqual(["src/app.ts", ...MODULES]);
      expect(contentOf(ran, "src/app.ts")).toContain(
        'app.route("/mcp", createRoutesForTools(repositories, info, audit));',
      );
      expect(contentOf(ran, "src/app.ts")).toContain(
        'import { createRoutesForTools } from "./mcp/routes";',
      );
      // The handlers the routes ask, and the validator a create is held to,
      // found from where the module is written.
      expect(contentOf(ran, "src/mcp/tools.ts")).toContain(
        'import { createTaskHandlers } from "../resources/tasks/handlers";',
      );
      expect(contentOf(ran, "src/mcp/tools.ts")).toContain(
        'import { taskInputSchema } from "../resources/tasks/model";',
      );
      expect(contentOf(ran, "src/mcp/tools.ts")).toContain('name: "tasks_list",');
      // The binding is Hono's, and the module that answers has no framework in it.
      expect(contentOf(ran, "src/mcp/routes.ts")).toContain('import { Hono } from "hono";');
      expect(contentOf(ran, "src/mcp/tools.ts")).not.toMatch(/from "(hono|express|fastify)/);
      // And nothing a project does not already have is imported by either.
      expect(
        [
          ...MODULES.map((path) => contentOf(ran, path))
            .join("\n")
            .matchAll(/ from "([^".][^"]*)"/g),
        ]
          .map((match) => match[1])
          .filter((name, at, all) => all.indexOf(name) === at)
          .sort(),
      ).toEqual(["hono", "node:crypto", "zod"]);
    }));

  // The tools refuse a page by two headers a browser writes, and what serves
  // the app of a `fullstack` project hands neither on: it keeps the rule in
  // their place. The tools are generated and it is a file of the template's,
  // so nothing but this holds the one to the other's address, headers and words.
  it("has its rule against a page kept by what serves the app, as the tools keep it", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, template: "fullstack", mcp: "tools", dryRun: true },
        directory,
      );
      const front = contentOf(created, "src/front.ts");
      const said = (path: string, pattern: RegExp): string =>
        pattern.exec(contentOf(created, path))?.[1] ?? `nothing in ${path}`;
      const address = said("src/app.ts", /app\.route\("\/([^"]+)", createRoutesForTools/);
      const tools = "src/mcp/tools.ts";

      expect(errors(created)).toEqual([]);
      expect(front).toContain(`const TOOLS = "${address}";`);
      expect(front).toContain(said(tools, /(const FROM_A_BROWSER: [^;]+;)/));
      expect(front).toContain(said(tools, /("Forbidden: this endpoint is not for a page[^"]+")/));
      expect(front).toContain(`code: ${said(tools, /const NOT_READ = ([^;]+);/)},`);
    }));

  it("is handed who is calling and the record where the project has them", () =>
    inService({ auth: "oidc" }, async ({ saying }) => {
      const asking = await saying(tooled);
      const keeping = await saying((given) => ({
        ...given,
        server: { ...given.server, mcp: "tools", audit: "reads-and-writes" },
      }));

      expect(errors(asking)).toEqual([]);
      expect(contentOf(asking, "src/app.ts")).toContain(
        'app.route("/mcp", createRoutesForTools(repositories, info, identify, audit));',
      );
      // How a line is laid out is the formatter's to say: looked for without its layout.
      const tight = (text: string): string => text.replace(/\s+/g, "").replace(/,\)/g, ")");

      // Not on record, and asked who is calling: a read.
      expect(tight(contentOf(asking, "src/mcp/tools.ts"))).toContain(
        tight('handlers.tasks.read(await who(), keyOf(given, "id"))'),
      );
      expect(errors(keeping)).toEqual([]);
      expect(tight(contentOf(keeping, "src/mcp/tools.ts"))).toContain(
        tight(
          'handlers.tasks.read(await asked(who, unidentifiedTask("read", keyOf(given, "id"), arrived)), keyOf(given, "id"), arrived)',
        ),
      );
    }));

  it("is written beside a graph, each mounted at its own address", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying((given) => ({
        ...given,
        server: { ...given.server, graphql: "graph", mcp: "tools" },
      }));

      expect(errors(ran)).toEqual([]);
      expect(changed(ran)).toEqual(
        [
          "src/app.ts",
          "src/graphql/graph.ts",
          "src/graphql/routes.ts",
          "src/graphql/schema.ts",
          ...MODULES,
        ].sort(),
      );
      expect(contentOf(ran, "src/app.ts")).toContain('app.route("/graphql", createGraphRoutes(');
      expect(contentOf(ran, "src/app.ts")).toContain('app.route("/mcp", createRoutesForTools(');
    }));

  it("lists no tool for a resource with none of list, read and create, and is still written", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying((given) => ({
        ...tooled(given),
        resources: given.resources.map((entry) => ({ ...entry, operations: ["update", "delete"] })),
      }));

      expect(errors(ran)).toEqual([]);
      expect(contentOf(ran, "src/mcp/tools.ts")).toContain(
        "export const TOOLS: readonly Tool[] = [];",
      );
      expect(contentOf(ran, "src/mcp/tools.ts")).not.toContain("Handlers");
      expect(contentOf(ran, "src/app.ts")).toContain(
        'app.route("/mcp", createRoutesForTools(repositories, info));',
      );
    }));

  it("refuses a project with no app module, which has nothing to mount the route", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying((given) => {
        const { app: _app, openapi: _openapi, ...server } = given.server;

        return { ...given, server: { ...server, mcp: "tools" } };
      });

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["server", "mcp"],
          '"mcp" is set, and the route that answers it is mounted by the project\'s app module, which this project has none of. Set "app" under "server" to the module to write, or set "mcp" to "none".',
        ],
      ]);
    }));

  it("refuses anything else that would be answered at /mcp", () =>
    inService({}, async ({ saying }) => {
      const resource = await saying((given) => ({
        ...tooled(given),
        resources: given.resources.map((entry) => ({ ...entry, plural: "mcp" })),
      }));
      const described = await saying((given) => ({
        ...given,
        server: { ...given.server, mcp: "tools", openapi: "/mcp" },
      }));
      // Neither is a problem in a project with no tools.
      const without = await saying((given) => ({
        ...given,
        resources: given.resources.map((entry) => ({ ...entry, plural: "mcp" })),
      }));

      expect(resource.ok).toBe(false);
      expect(errors(resource).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["resources", "0", "plural"],
          '"Task" would be served under /mcp, which is where a project that sets "mcp" answers an agent. A resource is mounted first, so a message sent there would be taken for a record to create. Give the resource a different "plural", or set "mcp" to "none".',
        ],
      ]);
      expect(described.ok).toBe(false);
      expect(errors(described).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["server", "openapi"],
          '"openapi" is "/mcp", which is where a project that sets "mcp" answers an agent. Serve the description at a path of its own, such as "/openapi.json".',
        ],
      ]);
      expect(errors(without)).toEqual([]);
    }));

  // Nothing else bounds how long a "plural" is, so this is a config that
  // syncs without the key and is refused with it: a tool's name is the path
  // and a word, and a client takes 128 characters.
  it("refuses a resource whose path is too long to name a tool by, and takes the longest that is not", () =>
    inService({}, async ({ saying }) => {
      const pathOf = (length: number) => (given: Config) => ({
        ...given,
        resources: given.resources.map((entry) => ({ ...entry, plural: "a".repeat(length) })),
      });
      const fits = await saying((given) => tooled(pathOf(121)(given)));
      const over = await saying((given) => tooled(pathOf(122)(given)));
      const without = await saying(pathOf(122));

      expect(errors(fits)).toEqual([]);
      expect(errors(without)).toEqual([]);
      expect(over.ok).toBe(false);
      expect(errors(over).map((diagnostic) => diagnostic.code)).toEqual(["mcp/name-unusable"]);
      expect(errors(over)[0]?.message).toContain(`"${"a".repeat(122)}_create"`);
      expect(errors(over)[0]?.message).toContain('give the resource a shorter "plural"');
    }));

  it("refuses a word that is none of the registry's, with the ones that are", () =>
    inService({}, async ({ saying }) => {
      const ran = await saying((given) => tooled(given, "everything"));

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => diagnostic.message)).toEqual([
        `Unknown mcp "everything". Known: ${agentSurfaceIds.join(", ")}.`,
      ]);
    }));

  it.each(["express", "fastify"])(
    "refuses the key beside --api %s, and says where it is built",
    (api) =>
      inService({ api }, async ({ saying }) => {
        const ran = await saying(tooled);

        expect(ran.ok).toBe(false);
        expect(errors(ran).map((diagnostic) => diagnostic.message)).toEqual([
          `mcp "tools" is built beside "api" hono, where an agent lists, reads and creates records through the handlers the routes ask. Beside "api" ${api} it is on the roadmap but not implemented yet.`,
        ]);
      }),
  );

  it("refuses the key beside Axum, and says where it is built", () =>
    inService({ template: "rust-service" }, async ({ saying }) => {
      const ran = await saying(tooled);

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => diagnostic.message)).toEqual([
        'mcp "tools" is built beside "api" hono, where an agent lists, reads and creates records through the handlers the routes ask. Beside "api" axum it is on the roadmap but not implemented yet.',
      ]);
    }));
});

// The endpoint had a test in formation's own journeys and none in the project,
// so whoever turned it on was left with a surface nothing asked anything.
describe("the test a project has of its tools", () => {
  const TEST = "test/mcp.test.ts";
  const CALLERS = "test/callers.ts";
  const IN_TYPESCRIPT = (["service", "fullstack"] as const).flatMap((template) =>
    (templates[template].options.auth ?? []).map((auth) => ({ template, auth })),
  );

  const contentOf = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";

  it("is asked about under every way of asking who is calling", () => {
    expect(IN_TYPESCRIPT.map(({ auth }) => auth).sort()).toEqual(
      ["client-certificate", "none", "oidc"].flatMap((auth) => [auth, auth]),
    );
  });

  it.each(IN_TYPESCRIPT)(
    "is there before the tools are, with a caller found as the project finds one: $template, $auth",
    ({ template, auth }) =>
      inDirectory(async (directory) => {
        const [without, having] = await Promise.all(
          [undefined, "tools"].map((mcp, at) =>
            executeCreate(
              `app${at}`,
              {
                ...create,
                template,
                auth,
                name: "app",
                dryRun: true,
                ...(mcp === undefined ? {} : { mcp }),
              },
              directory,
            ),
          ),
        );

        expect(errors(without!)).toEqual([]);
        expect(paths(without!)).not.toContain("src/mcp/tools.ts");
        // One file, whether or not the project has the tools yet: it is
        // written at create, and the key may come any time after.
        [TEST, CALLERS, "README.md"].forEach((path) => {
          expect(contentOf(without!, path), path).not.toBe("");
          expect(contentOf(without!, path), path).toBe(contentOf(having!, path));
        });
        // So it has to compile where there is no such folder.
        expect(contentOf(without!, TEST)).not.toMatch(/from "[^"]*\/mcp\//);
        // By the project's own check, where its `src/auth.ts` has one.
        expect(contentOf(without!, CALLERS).includes('from "../src/auth"')).toBe(auth !== "none");

        // And the README hands the endpoint over as this project is asked:
        // with a token, or with nothing an agent could be given to send.
        const section =
          contentOf(without!, "README.md")
            .split("\n## Tools for an agent\n")[1]
            ?.split("\n## ")[0] ?? "";

        expect(section).toContain(`\`${TEST}\``);
        expect(section).toContain('"mcp": "tools"');
        expect(section.includes('"Authorization": "Bearer <token>"')).toBe(auth === "oidc");
        // Only a project with an app has a provider to develop against.
        expect(section.includes("http://localhost:9090/token")).toBe(
          auth === "oidc" && template === "fullstack",
        );
        expect(section.includes("CLIENT_CERT_ROLES")).toBe(auth === "client-certificate");
      }),
  );

  it("is brought by an upgrade to a project whose template had none, and is sync's to leave alone", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const created = await executeCreate("app", { ...create, auth: "oidc" }, directory);
      const record = join(root, ".formation", "manifest.json");

      expect(errors(created)).toEqual([]);

      // The project as an earlier release left it: neither file is there, and
      // neither is on record as one its template had.
      const { files, template, ...rest } = await json<
        Readonly<{
          files: Readonly<Record<string, string>>;
          template: Readonly<{ files: readonly string[] }>;
        }>
      >(record);
      const older = (path: string): boolean => path !== TEST && path !== CALLERS;

      expect(template.files.filter((path) => !older(path)).sort()).toEqual([CALLERS, TEST]);
      await Promise.all([TEST, CALLERS].map((path) => rm(join(root, path))));
      await writeFile(
        record,
        JSON.stringify({
          ...rest,
          files: Object.fromEntries(Object.entries(files).filter(([path]) => older(path))),
          template: { ...template, files: template.files.filter(older) },
        }),
      );

      // Turned on the way it was before: the config, and a sync.
      const config = await json<ProjectConfig>(join(root, "formation.config.json"));

      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({ ...config, server: { ...config.server, mcp: "tools" } }),
      );

      const synced = await executeSync(run, root);

      expect(errors(synced)).toEqual([]);
      expect(paths(synced)).toEqual(expect.arrayContaining(MODULES));
      expect(paths(synced)).not.toContain(TEST);

      const upgraded = await executeUpgrade(run, root);

      expect(errors(upgraded)).toEqual([]);
      expect(
        upgraded.files
          .filter(({ path }) => !older(path))
          .map(({ path, upgraded: became }) => [path, became])
          .sort(),
      ).toEqual([
        [CALLERS, "new"],
        [TEST, "new"],
      ]);
      expect(await readFile(join(root, TEST), "utf8")).toBe(contentOf(created, TEST));
      expect(await readFile(join(root, CALLERS), "utf8")).toBe(contentOf(created, CALLERS));
    }));
});

describe("create --mcp", () => {
  /** Every API a template of ours is created with, each with a template that offers it. */
  const OFFERED = templateIds.flatMap((template) =>
    (templates[template].options.api ?? [templates[template].config.server.api ?? ""]).map(
      (api) => ({ template, api, opened: templates[template].options.api !== undefined }),
    ),
  );

  it("has an API the tools are built beside to be tried on, and one they are not", () => {
    expect(OFFERED.some(({ api }) => built(api))).toBe(true);
    expect(OFFERED.some(({ api }) => !built(api))).toBe(true);
    expect(
      apiFrameworkIds.filter((id) => OFFERED.some(({ api }) => api === id)).length,
    ).toBeGreaterThan(1);
  });

  // By the registry, whatever it lists: a framework the tools come to be
  // built beside is created with them from that day, with nothing here to change.
  it.each(OFFERED)(
    "is taken beside every API the registry builds the tools for, and refused in its words beside the rest: $template, $api",
    ({ template, api, opened }) =>
      inDirectory(async (directory) => {
        const created = await executeCreate(
          "app",
          { ...create, template, name: "app", ...(opened ? { api } : {}), mcp: "tools" },
          directory,
        );

        expect(created.ok).toBe(built(api));

        if (!built(api)) {
          expect(errors(created).map((entry) => [entry.code, entry.message])).toEqual([
            [
              "stack/incompatible",
              `mcp "tools" is built beside --api ${oneOf(agentSurfaces.tools.frameworks)}, where an agent lists, reads and creates records through the handlers the routes ask. Beside --api ${api} it is on the roadmap but not implemented yet.`,
            ],
          ]);
          expect(await readdir(directory)).toEqual([]);

          return;
        }

        const root = join(directory, "app");
        const config = await json<ProjectConfig>(join(root, "formation.config.json"));
        const plain = await executeCreate(
          "plain",
          { ...create, template, name: "app", ...(opened ? { api } : {}) },
          directory,
        );

        expect(config.server.mcp).toBe("tools");
        expect(Object.keys(config.server).at(-1)).toBe("mcp");
        expect(paths(created)).toEqual(expect.arrayContaining(MODULES));
        // No package: the manifest is the one of a project made without the flag.
        expect(errors(plain)).toEqual([]);
        expect(await readFile(join(root, "package.json"), "utf8")).toBe(
          await readFile(join(directory, "plain", "package.json"), "utf8"),
        );
        // On record, for the command that makes the first files again.
        expect(
          (await json<{ template?: { keys?: unknown } }>(join(root, ".formation", "manifest.json")))
            .template?.keys,
        ).toEqual({ mcp: "tools" });

        const synced = await executeSync(run, root);

        expect(synced.ok).toBe(true);
        expect(synced.files.filter((file) => file.status !== "unchanged")).toEqual([]);
      }),
  );

  it("writes nothing for none: the project is the one made with the flag left out", () =>
    inDirectory(async (directory) => {
      const none = await executeCreate("a", { ...create, name: "app", mcp: "none" }, directory);
      const unsaid = await executeCreate("b", { ...create, name: "app" }, directory);

      expect(errors(none)).toEqual([]);
      expect(paths(none)).toEqual(paths(unsaid));
      expect(none.files.map((file) => file.content)).toEqual(
        unsaid.files.map((file) => file.content),
      );
      expect(await readFile(join(directory, "a", "formation.config.json"), "utf8")).toBe(
        await readFile(join(directory, "b", "formation.config.json"), "utf8"),
      );
    }));

  it("goes with a graph and a cache in one command", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "app",
        {
          ...create,
          template: "fullstack",
          data: "tanstack-query",
          graphql: "graph",
          mcp: "tools",
        },
        directory,
      );
      const config = await json<ProjectConfig>(join(directory, "app", "formation.config.json"));

      expect(errors(created)).toEqual([]);
      expect(config.server).toMatchObject({ graphql: "graph", mcp: "tools" });
      expect(Object.keys(config.server).slice(-2)).toEqual(["graphql", "mcp"]);
      expect(paths(created)).toEqual(
        expect.arrayContaining([...MODULES, "src/graphql/graph.ts", "src/web/data.tsx"]),
      );
    }));

  it("lists the ids for one nobody knows, and leaves nothing behind", () =>
    inDirectory(async (directory) => {
      const unknown = await executeCreate("app", { ...create, mcp: "everything" }, directory);

      expect(errors(unknown).map((entry) => [entry.code, entry.message])).toEqual([
        ["stack/unknown-option", `Unknown mcp "everything". Known: ${agentSurfaceIds.join(", ")}.`],
      ]);
      expect(await readdir(directory)).toEqual([]);
    }));

  it("is described with the registry's own list, none among them", () => {
    const described = CHOICES["create --mcp"]?.();

    expect(described?.map((choice) => [choice.id, choice.status])).toEqual([
      ["none", "available"],
      ["tools", "available"],
    ]);
  });
});

describe("the mcp key, held against a template of somebody's own", () => {
  const { $schema: _schema, ...own } = templates.service.config;
  const set: ProjectConfig = { ...own, server: { ...own.server, mcp: "tools" } };

  it("says the tools need an app module to mount them", () => {
    const { app: _app, ...server } = own.server;
    const asked = configAsked("./mine template", { ...own, server }, { mcp: "tools" });

    expect(asked.diagnostics.map((entry) => entry.message)).toEqual([
      '--mcp tools is answered by a route the project\'s app module mounts, and the config of the ./mine template names no such module ("app" under "server"). Leave --mcp out, or give the template\'s config an "app".',
    ]);
  });

  it("takes a key the template's own config sets out again for none, and keeps it where nothing is asked", () => {
    const asked = configAsked("./mine template", set, { mcp: "none" });

    expect(asked.kind === "ok" ? asked.value : undefined).toEqual(own);
    expect(configAsked("./mine template", set, {})).toMatchObject({ kind: "ok", value: set });
    // A graph asked for beside it leaves it where it is.
    expect(configAsked("./mine template", set, { graphql: "graph" })).toMatchObject({
      kind: "ok",
      value: { server: { graphql: "graph", mcp: "tools" } },
    });
  });

  it("is a key a create puts on record, and a flag of the command that makes the first files again", () => {
    expect(keysOf(set)).toEqual({ mcp: "tools" });
    expect(keysOf(own)).toEqual({});
    // `none` is a config's way of saying there are none, and is no key.
    expect(keysOf({ ...own, server: { ...own.server, mcp: "none" } })).toEqual({});
    expect(configWith(set, {})).toEqual(own);
    expect(configWith(own, { mcp: "tools" })).toEqual(set);
    expect(keyFlags({ mcp: "tools" }, own)).toEqual([["mcp", "tools"]]);
    // Set by the template and taken out at the create: said, so it is taken out again.
    expect(keyFlags({}, set)).toEqual([["mcp", "none"]]);
    expect(keyFlags({}, own)).toEqual([]);
    // No record at all: a version with no such flag made the files.
    expect(keyFlags(undefined, set)).toEqual([]);
  });
});
