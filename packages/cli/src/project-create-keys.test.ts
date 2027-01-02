import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { GRAPH_CRATES } from "@formationjs/api-axum";
import { GRAPHQL_LOCKED } from "@formationjs/api-spring";
import type { ProjectConfig } from "@formationjs/project";
import { serializeTemplate, templateIds, templates } from "@formationjs/project";
import type { ApiFrameworkId, ServerLanguage } from "@formationjs/registry";
import {
  apiFrameworkIds,
  apiFrameworks,
  dataLibraryIds,
  graphIds,
  graphs,
} from "@formationjs/registry";
import { GRAPH_DEPENDENCY } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { configAsked, configWith, keyFlags, keysOf, withPackages } from "./create-keys.js";
import { DATA_NEEDS } from "./data.js";
import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, paths, run } from "./project.test-kit.js";
import { executeUpgrade } from "./upgrade.js";

// `formation create --data` and `--graphql`: the two keys a create writes
// that are no template's option. What each puts in the project (the key, the
// package, the generated files), what each refuses, and that the range a
// package is listed at is the one the sync warning names.
//
// One of the files `project.ts` is tested in: see `project.test-kit.ts`.

const CACHE = "tanstack-query";
const [QUERY] = DATA_NEEDS[CACHE];

/** Where the schema a service answers is written, by the language the service is in. */
const SCHEMA_AT: Readonly<Record<ServerLanguage, string>> = {
  typescript: "src/graphql/schema.ts",
  rust: "src/app/graphql/schema.rs",
  java: "src/main/resources/schema.graphqls",
};

type Listed = Readonly<{
  dependencies?: Readonly<Record<string, string>>;
  devDependencies?: Readonly<Record<string, string>>;
}>;

const json = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, "utf8")) as T;

/** Git in a project, as somebody: a commit needs a name, and a machine may have none set. */
const gitIn =
  (root: string) =>
  (...args: readonly string[]): void => {
    execFileSync("git", ["-c", "user.name=spec", "-c", "user.email=spec@example.test", ...args], {
      cwd: root,
      stdio: "pipe",
    });
  };

/**
 * A template of this file's own, at `mine` in a directory, so that it can
 * have a second version: the full-stack config, a manifest with React in it
 * and one schema. Written again with another range for `pg`, it is the
 * template after a release that changed its `package.json`.
 */
const ownTemplate = async (directory: string, pg: string): Promise<void> => {
  const { $schema: _schema, ...config } = templates.fullstack.config;

  await mkdir(join(directory, "mine", "base", "schemas"), { recursive: true });
  await writeFile(
    join(directory, "mine", "formation.template.json"),
    serializeTemplate({ ...templates.fullstack, config, options: {} }),
  );
  await writeFile(
    join(directory, "mine", "base", "package.json"),
    JSON.stringify({
      name: "{{name}}",
      dependencies: { pg },
      devDependencies: { "@formationjs/cli": "{{cli}}", react: "^19.0.0" },
    }),
  );
  await writeFile(
    join(directory, "mine", "base", "schemas", "task.json"),
    JSON.stringify({
      title: "Task",
      type: "object",
      required: ["title"],
      properties: { title: { type: "string", minLength: 1 } },
    }),
  );
};

/** Our templates with a web app, each with the folder its app's package is in. */
const WITH_APP = templateIds.flatMap((id) => {
  const app = templates[id].config.web?.app;

  return app === undefined ? [] : [{ id, folder: app.startsWith("web/") ? "web" : "." }];
});

describe("create --data", () => {
  it("has a template with a web app to be tried on, in both languages", () => {
    // The loop below proves nothing over an empty list.
    expect(WITH_APP.map((entry) => entry.folder).sort()).toEqual([".", "web", "web"]);
  });

  it.each(WITH_APP)(
    "writes the key, lists the package where React is and generates the cache: $id",
    ({ id, folder }) =>
      inDirectory(async (directory) => {
        const created = await executeCreate(
          "app",
          { ...create, template: id, name: "app", data: CACHE },
          directory,
        );
        const root = join(directory, "app");
        const config = await json<ProjectConfig>(join(root, "formation.config.json"));
        const manifest = await json<Listed>(join(root, folder, "package.json"));
        const pages = dirname(config.web?.app ?? "");

        expect(errors(created)).toEqual([]);
        expect(config.web?.data).toBe(CACHE);
        // Last under "web", where a key that came later goes.
        expect(Object.keys(config.web ?? {}).at(-1)).toBe("data");
        // Beside React, at the one range there is: the warning's.
        expect(manifest.devDependencies?.["react"]).toBeDefined();
        expect(manifest.devDependencies?.[QUERY?.name ?? ""]).toBe(QUERY?.range);
        expect(Object.keys(manifest.devDependencies ?? {})).toEqual(
          Object.keys(manifest.devDependencies ?? {}).sort(),
        );
        expect(paths(created)).toContain(`${pages}/data.tsx`);
        expect(paths(created).filter((path) => path.endsWith("/queries.ts"))).toHaveLength(1);

        // And the project's next run has nothing to add and nothing to say of it.
        const synced = await executeSync(run, root);

        expect(synced.ok).toBe(true);
        expect(synced.files.filter((file) => file.status !== "unchanged")).toEqual([]);
        expect(synced.diagnostics.map((entry) => entry.code)).not.toContain(
          "project/data-uninstalled",
        );
      }),
  );

  it("is what the warning of a project that set the key by hand says to install", () =>
    inDirectory(async (directory) => {
      await executeCreate("app", { ...create, template: "fullstack" }, directory);

      const root = join(directory, "app");
      const config = await json<ProjectConfig>(join(root, "formation.config.json"));

      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({ ...config, web: { ...config.web, data: CACHE } }),
      );

      const synced = await executeSync(run, root);
      const said = synced.diagnostics.find((entry) => entry.code === "project/data-uninstalled");

      expect(said?.message).toContain(
        `npm install --save-dev ${QUERY?.name ?? ""}@${QUERY?.range ?? ""}`,
      );
    }));

  it("is refused for a template with no web app, with the templates that have one, and leaves nothing behind", () =>
    inDirectory(async (directory) => {
      const refused = await Promise.all(
        ["service", "rust-service"].flatMap((template) =>
          [false, true].map((dryRun) =>
            executeCreate(
              `${template}-${dryRun}`,
              { ...create, template, dryRun, data: CACHE },
              directory,
            ),
          ),
        ),
      );

      expect(refused.map((result) => [result.ok, result.problem])).toEqual(
        refused.map(() => [false, "usage"]),
      );
      expect(errors(refused[0] as (typeof refused)[number])).toEqual([
        {
          severity: "error",
          code: "stack/incompatible",
          message: `--data is what a web app's pages read and write through, and the service template has no web app. Leave --data out, or create from a template that has one: ${WITH_APP.map((entry) => entry.id).join(", ")}.`,
        },
      ]);
      // The dry run in the same words.
      expect(errors(refused[1] as (typeof refused)[number])).toEqual(
        errors(refused[0] as (typeof refused)[number]),
      );
      expect(await readdir(directory)).toEqual([]);
    }));

  it("lists the ids for one nobody knows, and says one that is planned is not written yet", () =>
    inDirectory(async (directory) => {
      const unknown = await executeCreate(
        "app",
        { ...create, template: "fullstack", data: "swr" },
        directory,
      );
      const planned = await executeCreate(
        "app",
        { ...create, template: "fullstack", data: "redux-toolkit", dryRun: true },
        directory,
      );

      expect(errors(unknown).map((entry) => [entry.code, entry.message])).toEqual([
        [
          "stack/unknown-option",
          `Unknown data library "swr". Known: ${dataLibraryIds.join(", ")}. --data takes one of those, or none, which is what leaving it out means.`,
        ],
      ]);
      expect(errors(planned).map((entry) => [entry.code, entry.message])).toEqual([
        [
          "stack/incompatible",
          'data library "redux-toolkit" is on the roadmap but not implemented yet.',
        ],
      ]);
      expect(await readdir(directory)).toEqual([]);
    }));
});

describe("create --graphql", () => {
  /** Every API a template of ours is created with, each with a template that offers it. */
  const OFFERED = templateIds.flatMap((template) =>
    (templates[template].options.api ?? [templates[template].config.server.api ?? ""]).map(
      (api) => ({ template, api, opened: templates[template].options.api !== undefined }),
    ),
  );
  const built = (api: string): boolean =>
    graphs.graph.frameworks.some((framework) => framework === api);
  /** A list as the registry's refusal says one: "a", "a or b", "a, b or c". */
  const oneOf = (ids: readonly string[]): string =>
    ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} or ${ids.at(-1) ?? ""}`;

  // Both are built beside every framework there is a template for, so neither
  // refusal below has a framework to be seen on today. They stay for the day a
  // framework is added that a graph is not built beside yet.
  it("has an API in every language to be tried on, for a graph and for a subgraph", () => {
    const languagesOf = (frameworks: readonly string[]): readonly string[] =>
      [
        ...new Set(
          OFFERED.filter(({ api }) => frameworks.some((id) => id === api)).map(
            ({ api }) => apiFrameworks[api as ApiFrameworkId].language,
          ),
        ),
      ].sort();

    expect(languagesOf(graphs.graph.frameworks)).toEqual(["java", "rust", "typescript"]);
    expect(languagesOf(graphs.subgraph.frameworks)).toEqual(["java", "rust", "typescript"]);
  });

  // By the registry, whatever it lists: a framework a graph comes to be built
  // beside is created with it from that day, with nothing here to change.
  it.each(OFFERED)(
    "is taken beside every API the registry builds a graph for, and refused in its words beside the rest: $template, $api",
    ({ template, api, opened }) =>
      inDirectory(async (directory) => {
        const created = await executeCreate(
          "app",
          { ...create, template, name: "app", ...(opened ? { api } : {}), graphql: "graph" },
          directory,
        );

        expect(created.ok).toBe(built(api));

        if (!built(api)) {
          expect(errors(created).map((entry) => [entry.code, entry.message])).toEqual([
            [
              "stack/incompatible",
              `graphql "graph" is built beside --api ${oneOf(graphs.graph.frameworks)}, where it answers queries and mutations. Beside --api ${api} it is on the roadmap but not implemented yet.`,
            ],
          ]);
          expect(await readdir(directory)).toEqual([]);

          return;
        }

        const root = join(directory, "app");
        const config = await json<ProjectConfig>(join(root, "formation.config.json"));

        expect(config.server.graphql).toBe("graph");
        expect(Object.keys(config.server).at(-1)).toBe("graphql");

        if (apiFrameworks[api as ApiFrameworkId].language === "java") {
          const lock = (await readFile(join(root, "gradle.lockfile"), "utf8")).split("\n");

          expect(await readFile(join(root, "build.gradle"), "utf8")).toContain(
            "\n    implementation 'com.graphql-java:graphql-java'\n",
          );
          expect(lock).toEqual(expect.arrayContaining([...GRAPHQL_LOCKED]));
          expect(paths(created)).toEqual(
            expect.arrayContaining([
              "src/main/resources/schema.graphqls",
              "src/main/java/app/kit/GraphRoutes.java",
              "src/test/java/app/GraphqlTest.java",
            ]),
          );
        } else if (apiFrameworks[api as ApiFrameworkId].language === "rust") {
          const manifest = await readFile(join(root, "Cargo.toml"), "utf8");

          GRAPH_CRATES.forEach(({ name, range }) => {
            expect(manifest).toContain(`\n${name} = "${range}"\n`);
          });
          expect(paths(created)).toEqual(
            expect.arrayContaining(
              ["graph.rs", "mod.rs", "routes.rs", "schema.rs"].map(
                (name) => `src/app/graphql/${name}`,
              ),
            ),
          );
        } else {
          const manifest = await json<Listed>(join(root, "package.json"));

          expect(manifest.dependencies?.[GRAPH_DEPENDENCY.name]).toBe(GRAPH_DEPENDENCY.range);
          expect(Object.keys(manifest.dependencies ?? {})).toEqual(
            Object.keys(manifest.dependencies ?? {}).sort(),
          );
          expect(paths(created)).toEqual(
            expect.arrayContaining([
              "src/graphql/schema.ts",
              "src/graphql/graph.ts",
              "src/graphql/routes.ts",
            ]),
          );
        }

        const synced = await executeSync(run, root);

        expect(synced.ok).toBe(true);
        expect(synced.files.filter((file) => file.status !== "unchanged")).toEqual([]);
        expect(synced.diagnostics.map((entry) => entry.code)).not.toContain(
          "graphql/package-missing",
        );
      }),
  );

  it("names every framework the registry knows among the ones tried", () => {
    // A framework with a template and none of these rows would be one the
    // rule above was never asked about.
    expect(
      apiFrameworkIds.filter((id) => OFFERED.some(({ api }) => api === id)).length,
    ).toBeGreaterThan(1);
  });

  // A subgraph is the other word of the same key: written the same way, with the
  // one package, and refused by name beside an API it is not built for.
  it.each(OFFERED)(
    "takes subgraph beside every API the registry builds one for, and refuses it in its words beside the rest: $template, $api",
    ({ template, api, opened }) =>
      inDirectory(async (directory) => {
        const { frameworks } = graphs.subgraph;
        const created = await executeCreate(
          "app",
          { ...create, template, name: "app", ...(opened ? { api } : {}), graphql: "subgraph" },
          directory,
        );

        if (!frameworks.some((framework) => framework === api)) {
          expect(errors(created).map((entry) => [entry.code, entry.message])).toEqual([
            [
              "stack/incompatible",
              `graphql "subgraph" is built beside --api ${oneOf(frameworks)}, where it answers queries and mutations. Beside --api ${api} it is on the roadmap but not implemented yet.`,
            ],
          ]);
          expect(await readdir(directory)).toEqual([]);

          return;
        }

        const root = join(directory, "app");

        expect(created.ok).toBe(true);
        expect(
          (await json<ProjectConfig>(join(root, "formation.config.json"))).server.graphql,
        ).toBe("subgraph");

        // What answers is listed where the language lists what it builds with: a
        // library in the build and its lock file, two crates, or the one package.
        const { language } = apiFrameworks[api as ApiFrameworkId];

        if (language === "java") {
          expect(await readFile(join(root, "build.gradle"), "utf8")).toContain(
            "\n    implementation 'com.graphql-java:graphql-java'\n",
          );
          expect((await readFile(join(root, "gradle.lockfile"), "utf8")).split("\n")).toEqual(
            expect.arrayContaining([...GRAPHQL_LOCKED]),
          );
        } else if (language === "rust") {
          const manifest = await readFile(join(root, "Cargo.toml"), "utf8");

          GRAPH_CRATES.forEach(({ name, range }) => {
            expect(manifest).toContain(`\n${name} = "${range}"\n`);
          });
        } else {
          expect((await json<Listed>(join(root, "package.json"))).dependencies).toMatchObject({
            [GRAPH_DEPENDENCY.name]: GRAPH_DEPENDENCY.range,
          });
        }
        expect(await readFile(join(root, SCHEMA_AT[language]), "utf8")).toMatch(
          /specs\.apollo\.dev\/federation\/v2\.3.*@key\(fields: /s,
        );

        const synced = await executeSync(run, root);

        expect(synced.ok).toBe(true);
        expect(synced.files.filter((file) => file.status !== "unchanged")).toEqual([]);
      }),
  );

  it("lists the ids for one nobody knows", () =>
    inDirectory(async (directory) => {
      const unknown = await executeCreate("app", { ...create, graphql: "federation" }, directory);

      expect(errors(unknown).map((entry) => [entry.code, entry.message])).toEqual([
        ["stack/unknown-option", `Unknown graphql "federation". Known: ${graphIds.join(", ")}.`],
      ]);
      expect(await readdir(directory)).toEqual([]);
    }));
});

describe("create with both keys, and with neither", () => {
  it("writes nothing for none: the project is the one made with the flags left out", () =>
    inDirectory(async (directory) => {
      const options = { ...create, template: "fullstack", name: "app", dryRun: true };
      const plain = await executeCreate("app", options, directory);
      const none = await executeCreate(
        "app",
        { ...options, data: "none", graphql: "none" },
        directory,
      );

      expect(none.ok).toBe(true);
      expect(none.files).toEqual(plain.files);
      // And none is taken where the key could not be: a template with no app.
      expect(
        (await executeCreate("app", { ...create, dryRun: true, data: "none" }, directory)).ok,
      ).toBe(true);
    }));

  it("shows on a dry run every file the create then writes, both keys in them", () =>
    inDirectory(async (directory) => {
      const options = {
        ...create,
        template: "fullstack",
        name: "app",
        data: CACHE,
        graphql: "graph",
      };
      const planned = await executeCreate("app", { ...options, dryRun: true }, directory);

      expect(await readdir(directory)).toEqual([]);

      const written = await executeCreate("app", options, directory);
      const held = (path: string): Promise<string> =>
        readFile(join(directory, "app", path), "utf8");

      expect(planned.ok).toBe(true);
      expect(planned.files.map((file) => [file.path, file.content])).toEqual(
        written.files.map((file) => [file.path, file.content]),
      );
      expect(JSON.parse(await held("formation.config.json"))).toMatchObject({
        server: { graphql: "graph" },
        web: { data: CACHE },
      });
      expect(JSON.parse(await held("package.json"))).toMatchObject({
        dependencies: { [GRAPH_DEPENDENCY.name]: GRAPH_DEPENDENCY.range },
        devDependencies: { [QUERY?.name ?? ""]: QUERY?.range },
      });
    }));

  it("says nothing of the manifest it is replacing, where it is made over a project that had neither key", () =>
    inDirectory(async (directory) => {
      const options = { ...create, template: "fullstack", name: "app" };

      await executeCreate("app", options, directory);

      const over = await executeCreate(
        "app",
        { ...options, force: true, data: CACHE, graphql: "graph" },
        directory,
      );

      // The package.json on disk lists neither package, and is on its way out.
      expect(over.ok).toBe(true);
      expect(over.diagnostics).toEqual([]);
    }));

  it("is still listed after an upgrade, which reads the template as the create did", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const git = (...args: readonly string[]): void => {
        execFileSync(
          "git",
          ["-c", "user.name=spec", "-c", "user.email=spec@example.test", ...args],
          { cwd: root, stdio: "pipe" },
        );
      };

      await executeCreate(
        "app",
        { ...create, template: "fullstack", name: "app", data: CACHE, graphql: "graph" },
        directory,
      );
      git("init", "-q");
      git("add", "-A");
      git("commit", "-qm", "created");

      const before = await readFile(join(root, "package.json"), "utf8");
      const upgraded = await executeUpgrade({ ...run, cli: "^0.0.0" }, root);

      expect(errors(upgraded)).toEqual([]);
      expect(upgraded.ok).toBe(true);
      // Not taken out as a package the template had dropped.
      expect(await readFile(join(root, "package.json"), "utf8")).toBe(before);
    }));

  it("is in the command an upgrade gives for making the first files again, and what that makes does match", () =>
    inDirectory(async (directory) => {
      const template = (pg: string): Promise<void> => ownTemplate(directory, pg);
      const root = join(directory, "app");
      const options = { ...create, template: "./mine", name: "app", data: CACHE, version: "0.8.0" };
      const git = gitIn(root);
      const manifest = async (): Promise<Listed> => json<Listed>(join(root, "package.json"));

      await template("^8.0.0");
      await executeCreate("app", options, directory);

      // Edited before its first commit: the history never held what was written.
      const held = await manifest();

      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ ...held, dependencies: { ...held.dependencies, ky: "^1.0.0" } }, null, 2),
      );
      git("init", "-q");
      git("add", "-A");
      git("commit", "-qm", "work");
      await template("^8.9.0");

      const lost = await executeUpgrade({ ...run, template: "../mine", dryRun: true }, root);

      expect(lost.diagnostics.map((entry) => entry.message).join("\n")).toContain(
        `create ../as-created --template ../mine --data ${CACHE} --name app --cli "^0.0.0", then formation upgrade --from ../as-created`,
      );

      // Made as it says, from the template as it was, and merged from.
      await template("^8.0.0");
      await executeCreate("as-created", options, directory);
      await template("^8.9.0");

      const merged = await executeUpgrade(
        { ...run, template: "../mine", from: "../as-created" },
        root,
      );

      expect(errors(merged)).toEqual([]);
      expect(await manifest()).toMatchObject({
        dependencies: { pg: "^8.9.0", ky: "^1.0.0" },
        devDependencies: { [QUERY?.name ?? ""]: QUERY?.range },
      });
    }));
});

describe("upgrade, and which keys the template's files were written with", () => {
  // An upgrade reads the template as the create did, and what the create did
  // is on record (`keys`, in the manifest's record of the template). It is
  // not read from the config as it is now: a key set there since is the
  // project's doing, and so is the package somebody installed for it. Read
  // from the config, the template gained a package it never listed, and a
  // `package.json` no template had changed was merged, warned about, or given
  // the package a second time.
  const HAND = { graph: "^16.99.0", query: "^5.999.0" };
  const QUERY_NAME = QUERY?.name ?? "";

  type Recorded = Readonly<{
    template?: Readonly<{ keys?: Readonly<Record<string, string>> }>;
  }>;

  const from = (version = "0.8.0") => ({
    ...create,
    template: "./mine",
    name: "app",
    version,
  });

  const record = (root: string): Promise<Recorded> =>
    json<Recorded>(join(root, ".formation", "manifest.json"));

  /**
   * Both keys set the documented way for a project that exists: in the
   * config, with each package listed by hand. The ranges are nobody's but
   * this file's, and the cache's package goes in the list it is told.
   */
  const byHand = async (
    root: string,
    list: "dependencies" | "devDependencies",
  ): Promise<string> => {
    const config = await json<ProjectConfig>(join(root, "formation.config.json"));
    const held = await json<Listed>(join(root, "package.json"));
    const text = `${JSON.stringify(
      {
        ...held,
        dependencies: {
          ...held.dependencies,
          [GRAPH_DEPENDENCY.name]: HAND.graph,
          ...(list === "dependencies" ? { [QUERY_NAME]: HAND.query } : {}),
        },
        devDependencies: {
          ...held.devDependencies,
          ...(list === "devDependencies" ? { [QUERY_NAME]: HAND.query } : {}),
        },
      },
      null,
      2,
    )}\n`;

    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        ...config,
        server: { ...config.server, graphql: "graph" },
        web: { ...config.web, data: CACHE },
      }),
    );
    await writeFile(join(root, "package.json"), text);

    return text;
  };

  /** A record as 0.7.0 and every version before it wrote one: with no word of the keys. */
  const asBefore = async (root: string): Promise<void> => {
    const manifest = await json<Readonly<{ template: Readonly<Record<string, unknown>> }>>(
      join(root, ".formation", "manifest.json"),
    );
    const { keys: _keys, ...template } = manifest.template;

    await writeFile(
      join(root, ".formation", "manifest.json"),
      JSON.stringify({ ...manifest, template }),
    );
  };

  const left = (result: Awaited<ReturnType<typeof executeUpgrade>>): readonly string[] =>
    result.diagnostics
      .filter((entry) => entry.code === "project/upgrade-left")
      .map((entry) => entry.message);

  const outcome = (result: Awaited<ReturnType<typeof executeUpgrade>>): string | undefined =>
    result.files.find((file) => file.path === "package.json")?.upgraded;

  it("puts on record at create which keys the config was written with, and none where none was", () =>
    inDirectory(async (directory) => {
      await ownTemplate(directory, "^8.0.0");
      await executeCreate("plain", from(), directory);
      await executeCreate("keyed", { ...from(), data: CACHE, graphql: "graph" }, directory);

      // An empty record is not a missing one: it says a version that knows
      // the keys wrote these files, with neither.
      expect((await record(join(directory, "plain"))).template?.keys).toEqual({});
      expect((await record(join(directory, "keyed"))).template?.keys).toEqual({
        data: CACHE,
        graphql: "graph",
      });
    }));

  it.each([
    { how: "at a range of its own", list: "devDependencies" as const },
    { how: "in the other list", list: "dependencies" as const },
  ])(
    "leaves a package installed by hand $how as it is, and merges only what the template changed",
    ({ list }) =>
      inDirectory(async (directory) => {
        const root = join(directory, "app");
        const git = gitIn(root);

        await ownTemplate(directory, "^8.0.0");
        await executeCreate("app", from(), directory);
        git("init", "-q");
        git("add", "-A");
        git("commit", "-qm", "created");

        const installed = await byHand(root, list);

        expect((await executeSync(run, root)).ok).toBe(true);
        git("add", "-A");
        git("commit", "-qm", "keys");

        // The template has not changed, so there is nothing to merge and
        // nothing to say: the file is the project's, edited here.
        const same = await executeUpgrade({ ...run, template: "../mine" }, root);

        expect(errors(same)).toEqual([]);
        expect(left(same)).toEqual([]);
        expect(outcome(same)).toBe("kept");
        expect(await readFile(join(root, "package.json"), "utf8")).toBe(installed);
        expect(await readdir(join(root, ".formation"))).not.toContain("upgrade");

        // And when it has, that change is merged in, and the packages stay
        // where somebody put them: once each, at the range they chose.
        git("add", "-A");
        git("commit", "-qm", "upgraded", "--allow-empty");
        await ownTemplate(directory, "^8.9.0");

        const merged = await executeUpgrade({ ...run, template: "../mine" }, root);
        const after = await json<Listed>(join(root, "package.json"));

        expect(errors(merged)).toEqual([]);
        expect(left(merged)).toEqual([]);
        expect(outcome(merged)).toBe("merged");
        expect(after.dependencies).toMatchObject({
          pg: "^8.9.0",
          [GRAPH_DEPENDENCY.name]: HAND.graph,
        });
        expect([after.dependencies?.[QUERY_NAME], after.devDependencies?.[QUERY_NAME]]).toEqual(
          list === "dependencies" ? [HAND.query, undefined] : [undefined, HAND.query],
        );
      }),
  );

  it.each([
    { by: "this version, which records that there were none", old: false },
    { by: "0.7.0, whose record says nothing of keys", old: true },
  ])(
    "gives a command without the flags where the keys were set by hand before the first commit: created by $by",
    ({ old }) =>
      inDirectory(async (directory) => {
        const root = join(directory, "app");
        const git = gitIn(root);
        const options = from(old ? "0.7.0" : "0.8.0");

        await ownTemplate(directory, "^8.0.0");
        await executeCreate("app", options, directory);

        if (old) await asBefore(root);

        // Before its first commit: the history never held what was written.
        const installed = await byHand(root, "devDependencies");

        expect((await executeSync(run, root)).ok).toBe(true);
        git("init", "-q");
        git("add", "-A");
        git("commit", "-qm", "work");

        // No change in the template: nothing is asked for, and nothing said.
        const same = await executeUpgrade({ ...run, template: "../mine", dryRun: true }, root);

        expect(left(same)).toEqual([]);
        expect(outcome(same)).toBe("kept");
        expect(same.diagnostics.map((entry) => entry.message).join("\n")).not.toContain(
          "as-created",
        );

        await ownTemplate(directory, "^8.9.0");

        const lost = await executeUpgrade({ ...run, template: "../mine", dryRun: true }, root);
        const said = lost.diagnostics.map((entry) => entry.message).join("\n");

        // The command is the one that made these files: no flag the creating
        // version did not get, and for 0.7.0 none it never had.
        expect(said).toContain(
          `@formationjs/cli@${old ? "0.7.0" : "0.8.0"} create ../as-created --template ../mine --name app --cli "^0.0.0", then formation upgrade --from ../as-created`,
        );
        expect(said).not.toContain("--data");
        expect(said).not.toContain("--graphql");

        // Made as it says, from the template as it was, and merged from.
        await ownTemplate(directory, "^8.0.0");
        await executeCreate("as-created", options, directory);
        await ownTemplate(directory, "^8.9.0");

        const merged = await executeUpgrade(
          { ...run, template: "../mine", from: "../as-created" },
          root,
        );
        const after = await json<Listed>(join(root, "package.json"));

        expect(errors(merged)).toEqual([]);
        expect(left(merged)).toEqual([]);
        expect(outcome(merged)).toBe("merged");
        expect(after).toEqual({
          ...(JSON.parse(installed) as Listed),
          dependencies: { [GRAPH_DEPENDENCY.name]: HAND.graph, pg: "^8.9.0" },
        });
        // After a whole upgrade the record is this version's, also where
        // there was none: it wrote the template's files, with neither key.
        expect((await record(root)).template?.keys).toEqual({});
      }),
  );

  it("keeps the record through an upgrade, so that the one after it still lists the package", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const git = gitIn(root);
      const keys = { data: CACHE, graphql: "graph" };

      await ownTemplate(directory, "^8.0.0");
      await executeCreate("app", { ...from(), ...keys }, directory);
      git("init", "-q");
      git("add", "-A");
      git("commit", "-qm", "created");

      const upgradedTo = async (pg: string): Promise<Listed> => {
        await ownTemplate(directory, pg);

        const upgraded = await executeUpgrade({ ...run, template: "../mine" }, root);

        expect(errors(upgraded)).toEqual([]);
        expect(left(upgraded)).toEqual([]);
        git("add", "-A");
        git("commit", "-qm", pg);

        return json<Listed>(join(root, "package.json"));
      };
      const listed = (pg: string): Listed => ({
        dependencies: { [GRAPH_DEPENDENCY.name]: GRAPH_DEPENDENCY.range, pg },
        devDependencies: { [QUERY_NAME]: QUERY?.range ?? "" },
      });

      expect(await upgradedTo("^8.9.0")).toMatchObject(listed("^8.9.0"));
      expect((await record(root)).template?.keys).toEqual(keys);
      // The second is the one that would take the packages out again, if the
      // first had written a record without the keys.
      expect(await upgradedTo("^8.10.0")).toMatchObject(listed("^8.10.0"));
      expect((await record(root)).template?.keys).toEqual(keys);
    }));

  it("says none for a key the template's own config sets and the create took out", () => {
    const { $schema: _schema, ...own } = templates.fullstack.config;
    const set: ProjectConfig = {
      ...own,
      server: { ...own.server, graphql: "graph" },
      web: { ...(own.web ?? { ui: "mui" }), data: CACHE },
    };

    // Left out of the command, the template's key would be written, and the
    // package with it: a `package.json` that is not the one written here.
    expect(keyFlags({}, set)).toEqual([
      ["data", "none"],
      ["graphql", "none"],
    ]);
    expect(keyFlags({ data: CACHE }, set)).toEqual([
      ["data", CACHE],
      ["graphql", "none"],
    ]);
    expect(keyFlags({}, own)).toEqual([]);
    // No record at all: a version that had neither flag made the files.
    expect(keyFlags(undefined, set)).toEqual([]);
    expect(keyFlags(undefined, own)).toEqual([]);
  });

  it("reads the template with the recorded keys and no others, whatever the config says now", () => {
    const { $schema: _schema, ...own } = templates.fullstack.config;
    const now: ProjectConfig = {
      ...own,
      server: { ...own.server, graphql: "graph" },
      web: { ...(own.web ?? { ui: "mui" }), data: CACHE },
    };

    expect(configWith(now, {})).toEqual(own);
    expect(configWith(own, { data: CACHE, graphql: "graph" })).toEqual(now);
    expect(keysOf(now)).toEqual({ data: CACHE, graphql: "graph" });
    expect(keysOf(own)).toEqual({});
    // `none` is a config's way of saying there is no graph, and is no key.
    expect(keysOf({ ...own, server: { ...own.server, graphql: "none" } })).toEqual({});
  });
});

describe("the keys, held against a template of somebody's own", () => {
  const { $schema: _schema, ...own } = templates.fullstack.config;
  const manifest = (devDependencies: Readonly<Record<string, string>>): string =>
    JSON.stringify({ name: "x", dependencies: { zod: "^4.0.0" }, devDependencies });

  it("says what the template's config lacks for a cache, before anything is made", () => {
    const { app: _app, ...web } = own.web ?? { ui: "mui" };
    const asked = configAsked(
      "./mine template",
      { ...own, web: { ...web, list: "table" } },
      { data: CACHE },
    );

    expect(asked.kind).toBe("failed");
    expect(asked.diagnostics.map((entry) => entry.code)).toEqual([
      "stack/incompatible",
      "stack/incompatible",
    ]);
    expect(asked.diagnostics[0]?.message).toContain(
      `--data ${CACHE} does not go with the ./mine template as its config stands. "data" is what the generated pages read through, and no pages are written`,
    );
  });

  it("says a graph needs an app module to mount it", () => {
    const { app: _app, ...server } = own.server;
    const asked = configAsked("./mine template", { ...own, server }, { graphql: "graph" });

    expect(asked.diagnostics.map((entry) => entry.message)).toEqual([
      '--graphql graph is answered by a route the project\'s app module mounts, and the config of the ./mine template names no such module ("app" under "server"). Leave --graphql out, or give the template\'s config an "app".',
    ]);
  });

  it("takes a key the template's own config sets out again for none", () => {
    const set: ProjectConfig = {
      ...own,
      server: { ...own.server, graphql: "graph" },
      web: { ...(own.web ?? { ui: "mui" }), data: CACHE },
    };
    const asked = configAsked("./mine template", set, { data: "none", graphql: "none" });

    expect(asked.kind === "ok" ? asked.value : undefined).toEqual(own);
    // And left as the template has it where nothing is asked.
    expect(configAsked("./mine template", set, {})).toMatchObject({ kind: "ok", value: set });
    expect(keyFlags(keysOf(set), set)).toEqual([
      ["data", CACHE],
      ["graphql", "graph"],
    ]);
    expect(keyFlags(keysOf(own), own)).toEqual([]);
  });

  it("lists a package for a key the template's config sets, and leaves a range the template names", () => {
    const set: ProjectConfig = { ...own, web: { ...(own.web ?? { ui: "mui" }), data: CACHE } };
    const files = (content: string) => [
      { path: "package.json", content },
      { path: "src/web/App.tsx", content: "" },
    ];
    const added = withPackages(files(manifest({ react: "^19.0.0" })), set);
    const named = withPackages(
      files(manifest({ react: "^19.0.0", [QUERY?.name ?? ""]: "^5.0.0" })),
      set,
    );
    // Not bundled: React among the packages the program runs with.
    const run = withPackages(
      files(JSON.stringify({ dependencies: { zod: "^4.0.0", react: "^19.0.0" } })),
      set,
    );

    expect(added.diagnostics).toEqual([]);
    expect(JSON.parse(added.files[0]?.content ?? "")).toEqual({
      name: "x",
      dependencies: { zod: "^4.0.0" },
      devDependencies: { [QUERY?.name ?? ""]: QUERY?.range, react: "^19.0.0" },
    });
    expect(added.files[1]).toEqual(files("")[1]);
    expect(named.files).toEqual(
      files(manifest({ react: "^19.0.0", [QUERY?.name ?? ""]: "^5.0.0" })),
    );
    expect(JSON.parse(run.files[0]?.content ?? "")).toEqual({
      dependencies: { [QUERY?.name ?? ""]: QUERY?.range, react: "^19.0.0", zod: "^4.0.0" },
    });
    // Nothing asked, nothing changed: not so much as the file's layout.
    expect(withPackages(files(manifest({})), own).files).toEqual(files(manifest({})));
  });

  it("says so where the template has no manifest to list the package in, and creates all the same", () =>
    inDirectory(async (directory) => {
      const template = join(directory, "mine");
      const base = join(template, "base");

      await mkdir(join(base, "schemas"), { recursive: true });
      await writeFile(
        join(template, "formation.template.json"),
        serializeTemplate({ ...templates.fullstack, config: own, options: {} }),
      );
      await writeFile(
        join(base, "schemas", "task.json"),
        JSON.stringify({
          title: "Task",
          type: "object",
          required: ["title"],
          properties: { title: { type: "string", minLength: 1 } },
        }),
      );

      const created = await executeCreate(
        "app",
        { ...create, template: "./mine", data: CACHE, graphql: "graph" },
        directory,
      );

      expect(errors(created)).toEqual([]);
      expect(
        created.diagnostics
          .filter((entry) => entry.severity === "warning")
          .map((entry) => [entry.code, entry.message]),
      ).toEqual([
        [
          "graphql/package-missing",
          `"graphql" under "server" is set, and what is generated for it imports the package ${GRAPH_DEPENDENCY.name}. The template has no package.json to list it in, so it is not listed: the project will not build until the package is there. Add ${GRAPH_DEPENDENCY.name}@${GRAPH_DEPENDENCY.range} wherever the project keeps its packages.`,
        ],
        [
          "project/data-uninstalled",
          `"data" under "web" is set, and what is generated for it imports the package ${QUERY?.name ?? ""}. The template has no package.json to list it in, so it is not listed: the project will not build until the package is there. Add ${QUERY?.name ?? ""}@${QUERY?.range ?? ""} wherever the project keeps its packages.`,
        ],
      ]);
    }));
});
