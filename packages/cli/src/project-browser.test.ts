import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { Project } from "./project.test-kit.js";
import { create, errors, fixture, inDirectory, inProject, paths, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// The `web` section of a project's config: what is written for a browser
// with it, and every refusal of a section that cannot be written, a Rust
// project's among them.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("what a project writes for a browser", () => {
  type Config = Readonly<{
    server: Readonly<Record<string, unknown>>;
    resources: readonly Readonly<Record<string, unknown>>[];
  }>;

  /**
   * The project's config with a `web` section, and whatever else a test changes
   * about it, written back.
   */
  const withWeb = async (
    project: Project,
    web: unknown,
    change: (config: Config) => Config = (config) => config,
  ): Promise<void> => {
    const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Config;

    await writeFile(
      join(project.root, "formation.config.json"),
      JSON.stringify({ ...change(config), web }),
      "utf8",
    );
  };

  const limitedTo =
    (operations: readonly string[]) =>
    (config: Config): Config => ({
      ...config,
      resources: config.resources.map((entry) => ({ ...entry, operations })),
    });

  const FORM = "src/resources/tasks/TaskForm/TaskForm.tsx";
  const TABLE = "src/resources/tasks/TaskListTable.tsx";
  const PAGE = "src/resources/tasks/TaskListPage.tsx";
  const HOOK = "src/resources/tasks/useTaskListPage.ts";

  /** Where each problem is and what it says, for a run that was refused. */
  const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
    errors(result).map((diagnostic) => [(diagnostic.path ?? []).join("."), diagnostic.message]);

  it("writes nothing for one where the config has no such section", () =>
    inProject(async ({ root }) => {
      const synced = await executeSync(run, root);

      expect(paths(synced).filter((path) => path.endsWith(".tsx"))).toEqual([]);
      expect(synced.next).toBeUndefined();
    }));

  it("writes each resource's form, its table and the page around them", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics).toEqual([]);
      expect(paths(synced)).toEqual(expect.arrayContaining([FORM, TABLE, PAGE, HOOK]));
      expect(synced.stack).toContain("zustand + mui + page");
      // The page is the resource's own: it opens the form that was written
      // beside it, through the client that was.
      expect(await project.read(HOOK)).toContain('from "./TaskForm"');
      expect(await project.read(HOOK)).toContain('from "./client"');
      // MUI is installed, not copied in: there is nothing to add.
      expect(synced.next).toBeUndefined();
    }));

  it("writes the table and no page where a table is what was asked for", () =>
    inProject(async (project) => {
      await withWeb(project, { ui: "mui", list: "table" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain(TABLE);
      expect(paths(synced)).not.toContain(PAGE);
      expect(paths(synced)).not.toContain(FORM);
    }));

  it("writes the form alone where nothing is asked to list", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "react-hook-form", ui: "mui" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain(FORM);
      expect(paths(synced)).not.toContain(TABLE);
    }));

  it("gives a resource that takes no writes a page and no form, and has nothing to say about it", () =>
    inProject(async (project) => {
      await withWeb(
        project,
        { state: "zustand", ui: "mui", list: "page" },
        limitedTo(["list", "read"]),
      );

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      // Not a warning either: nothing was left out that the resource could use.
      expect(synced.diagnostics).toEqual([]);
      expect(paths(synced)).toContain(PAGE);
      expect(paths(synced)).not.toContain(FORM);
      expect(await project.read(HOOK)).not.toContain("TaskForm");
    }));

  it("gives a resource that cannot be listed its form and no table", () =>
    inProject(async (project) => {
      await withWeb(
        project,
        { state: "zustand", ui: "mui", list: "page" },
        limitedTo(["create", "read"]),
      );

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics).toEqual([]);
      expect(paths(synced)).toContain(FORM);
      expect(paths(synced)).not.toContain(TABLE);
      expect(paths(synced)).not.toContain(PAGE);
    }));

  it("says how to get the buttons a page with no form is written without, in the config's words", () =>
    inProject(async (project) => {
      await withWeb(project, { ui: "mui", list: "page" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual(["warning"]);
      expect(synced.diagnostics[0]?.message).toContain(
        'Set "state" under "web" in formation.config.json as well to have them.',
      );
      // Flags are how `formation resource` is told, and nothing here was.
      expect(synced.diagnostics[0]?.message).not.toContain("--state");
    }));

  it("writes them for a resource that is added, and keeps the section", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });
      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        project.root,
      );

      expect(added.ok).toBe(true);
      expect(paths(added)).toEqual(
        expect.arrayContaining([
          "src/resources/products/ProductListPage.tsx",
          "src/resources/products/ProductForm/ProductForm.tsx",
        ]),
      );
      expect(JSON.parse((await project.read("formation.config.json")) ?? "{}")).toMatchObject({
        web: { state: "zustand", ui: "mui", list: "page" },
      });
    }));

  it("takes them away again when the section is", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });
      await executeSync(run, project.root);
      await withWeb(project, undefined);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(await project.read(PAGE)).toBeUndefined();
      expect(await project.read(FORM)).toBeUndefined();
      // And nothing of the server's with them.
      expect(await project.read("src/resources/tasks/routes.ts")).toBeDefined();
    }));

  it("names the components a copy-in kit still has to add, each once, for the whole project", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "shadcn", list: "page" });
      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));
      await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        project.root,
      );

      const synced = await executeSync(run, project.root);
      const command = synced.next?.[0] ?? "";
      const named = command.split(" ").slice(4);

      expect(synced.next).toHaveLength(1);
      expect(command.startsWith("npx shadcn@latest add ")).toBe(true);
      expect(named).toEqual(expect.arrayContaining(["button", "dialog", "table"]));
      // Two resources, two forms, one button.
      expect(named).toEqual([...new Set(named)].sort());
    }));

  it("imports a copy-in kit's components from where the project says it keeps them", () =>
    inProject(async (project) => {
      await writeFile(
        join(project.root, "components.json"),
        JSON.stringify({ aliases: { ui: "~/kit" } }),
        "utf8",
      );
      await withWeb(project, { ui: "shadcn", list: "table" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(await project.read(TABLE)).toContain('from "~/kit/table"');
    }));

  it("writes a page with a sentence for each way the routes can turn a caller away, and no other", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const project: Project = {
        root,
        read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      };

      await executeCreate("app", { ...create, auth: "oidc" }, directory);
      // As created: anyone signed in may read and write.
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });

      const signedIn = await executeSync(run, root);
      const hook = (await project.read(HOOK)) ?? "";

      expect(signedIn.ok).toBe(true);
      expect(hook).toContain("unauthenticated:");
      // Nobody who is signed in is refused, so there is nothing to say to one.
      expect(hook).not.toContain("forbidden:");
      // What they sign in with is the project's choice, and the page does not
      // guess at it.
      expect(hook.toLowerCase()).not.toMatch(/token|certificate|password/);

      // Writing kept to a role: now someone signed in can be turned away.
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" }, (config) => ({
        ...config,
        resources: config.resources.map((entry) => ({
          ...entry,
          access: { read: "signed-in", write: ["maintainer"] },
        })),
      }));

      const byRole = await executeSync(run, root);

      expect(byRole.ok).toBe(true);
      expect(await project.read(HOOK)).toContain("forbidden:");
    }));

  it("has no sentence about signing in for routes that ask nothing of a caller", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });
      await executeSync(run, project.root);

      expect(await project.read(HOOK)).not.toContain("unauthenticated:");
    }));

  describe("refuses a section that cannot be written, at the key that is wrong", () => {
    const refused = (
      web: unknown,
      change?: (config: Config) => Config,
    ): Promise<readonly (readonly [string, string])[]> =>
      new Promise((resolve, reject) => {
        inProject(async (project) => {
          await withWeb(project, web, change);

          const synced = await executeSync(run, project.root);

          expect(synced.ok).toBe(false);
          expect(synced.problem).toBe("usage");
          // Nothing was written around the refusal.
          expect(await project.read(TABLE)).toBeUndefined();
          resolve(refusals(synced));
        }).catch(reject);
      });

    it("with nothing to draw it by", async () => {
      expect(await refused({ list: "page" })).toEqual([
        [
          "web.ui",
          '"web" needs "ui": what draws each resource\'s components, such as "mui" or "shadcn".',
        ],
      ]);
    });

    it("with nothing to draw", async () => {
      const [[path, message] = ["", ""]] = await refused({ ui: "mui" });

      expect(path).toBe("web");
      expect(message).toContain('says what draws ("ui") and nothing to draw');
    });

    it("with a UI library, a state library or a list there is none of", async () => {
      expect(
        (await refused({ state: "redux", ui: "bootstrap", list: "cards" })).map(
          ([path, message]) => [path, message.split(".")[0]],
        ),
      ).toEqual([
        ["web.ui", 'Unknown UI library "bootstrap"'],
        ["web.list", 'Unknown "list" "cards"'],
      ]);
      // The state library is asked about once the UI library is known: the two
      // are judged together, and one wrong name is not two mistakes.
      expect((await refused({ state: "redux", ui: "mui" })).map(([path]) => path)).toEqual([
        "web.state",
      ]);
    });

    it("with a key it does not know", async () => {
      expect(
        (await refused({ ui: "mui", list: "page", cards: true })).map(([path]) => path),
      ).toEqual(["web.cards"]);
    });

    it("with a list and no client to type its rows", async () => {
      const withoutClient = (config: Config): Config => ({
        ...config,
        server: Object.fromEntries(
          Object.entries(config.server).filter(([key]) => key !== "client"),
        ),
      });
      const [[path, message] = ["", ""]] = await refused(
        { ui: "mui", list: "page" },
        withoutClient,
      );

      expect(path).toBe("web.list");
      expect(message).toContain('set "client" under "server" as well');
    });

    it("with a second folder for it, beside routes that are TypeScript too", async () => {
      // Read, kept in the file and written into by nothing, it would send
      // somebody looking for a client in a folder that was never made.
      expect(
        await refused({ state: "zustand", ui: "mui", list: "page", out: "web/src/resources" }),
      ).toEqual([
        [
          "web.out",
          '"out" under "web" is the directory each resource\'s web side is written in when the project\'s routes are in another language ("axum"). This project\'s routes are TypeScript too ("hono"), and what is written for a browser goes into each resource\'s folder under the server\'s "out" ("src/resources"), beside the routes: leave "out" out of "web".',
        ],
      ]);
    });
  });

  // What a Rust project is refused for a browser. What it is written, once
  // none of these stands in the way, is in `project-web.test.ts`.
  describe("refuses, beside a service written in Rust", () => {
    const WEB = { state: "zustand", ui: "mui", list: "page" };

    /** A Rust project's config changed, synced, and what it was refused for. */
    const refused = (
      change: (config: Config) => Readonly<Record<string, unknown>>,
      within: boolean = false,
    ): Promise<readonly (readonly [string, string])[]> =>
      new Promise((resolve, reject) => {
        inDirectory(async (directory) => {
          const root = join(directory, "app");
          const path = join(root, "formation.config.json");

          await executeCreate("app", { ...create, template: "rust-service" }, directory);
          await writeFile(
            path,
            JSON.stringify(change(JSON.parse(await readFile(path, "utf8")) as Config), null, 2),
            "utf8",
          );

          const synced = await executeSync(run, root, within ? root : undefined);

          expect(synced.ok).toBe(false);
          expect(synced.problem).toBe("usage");
          // Nothing was written around the refusal, in either half.
          expect(await readdir(root)).not.toContain("web");
          expect(await readdir(join(root, "src/resources/tasks"))).not.toContain("client.ts");
          resolve(refusals(synced));
        }).catch(reject);
      });

    const withClient = (config: Config): Config => ({
      ...config,
      server: { ...config.server, client: "fetch" },
    });

    it("a section that does not say where the web side goes: a module of the crate is not where", async () => {
      expect(await refused((config) => ({ ...withClient(config), web: WEB }))).toEqual([
        [
          "web.out",
          '"web" writes TypeScript for each resource (its client, its form, its table, its pages), and this project\'s routes are written in Rust ("axum"), each resource a module of the crate, which is not where TypeScript goes. Add "out" under "web": the directory each resource\'s web side is written in, such as "web/src/resources". The front end that folder is in (a package with its React app) is the project\'s own to provide.',
        ],
      ]);
    });

    it("a client with no section, at its own key and once, saying what to add", async () => {
      // Once, and not once for each resource in the words of a flag
      // (`--web-out`) that a config has no way to pass. And it says that a
      // client alone is not something this config can ask for: "web" needs
      // "ui", and "state" or "list".
      expect(await refused(withClient)).toEqual([
        [
          "server.client",
          '"client" writes the TypeScript that calls each resource\'s routes, and this project\'s routes are written in Rust ("axum"), each resource a module of the crate, which is not where TypeScript goes. It is written with the rest of a resource\'s web side, into the directory "out" under "web" names: add a "web" section with "out" (such as "web/src/resources"), "ui", and "state" or "list". That section says what is drawn as well, so a Rust project cannot ask for a client and nothing drawn with it: to have neither, leave "client" out.',
        ],
      ]);
    });

    it("that section with a place and nothing to draw, which is how a client alone would have to be spelt", async () => {
      // The config's own shape is what makes a client-only web side
      // unsayable: without "ui" the section does not parse, and with it and
      // nothing else there is nothing to draw.
      expect(
        (
          await refused((config) => ({ ...withClient(config), web: { out: "web/src/resources" } }))
        ).map(([path]) => path),
      ).toEqual(["web.ui"]);
      expect(
        (
          await refused((config) => ({
            ...withClient(config),
            web: { ui: "mui", out: "web/src/resources" },
          }))
        ).map(([path, message]) => [path, message.split(".")[0]]),
      ).toEqual([["web", '"web" says what draws ("ui") and nothing to draw']]);
    });

    it.each([
      { out: "src/resources", how: "the folder of the modules itself" },
      { out: "src/resources/web", how: "inside it" },
      { out: "src", how: "around it" },
      { out: "./src/../src/resources/", how: "the same folder, spelt another way" },
    ])("a web side written into $out: $how", async ({ out }) => {
      expect(await refused((config) => ({ ...withClient(config), web: { ...WEB, out } }))).toEqual([
        [
          "web.out",
          `"out" under "web" (${JSON.stringify(out)}) and "out" under "server" ("src/resources") have to be two folders, neither inside the other: one holds each resource's Rust module and the other the TypeScript that calls it, each in a folder named for the resource, and here one would be written into the other's. Give the web side a place of its own, such as "web/src/resources".`,
        ],
      ]);
    });

    it("a web side written into the whole project, which is around the modules and the migrations both", async () => {
      expect(
        (await refused((config) => ({ ...withClient(config), web: { ...WEB, out: "." } }))).map(
          ([path, message]) => [path, message.split(" have to be")[0]],
        ),
      ).toEqual([
        ["web.out", '"out" under "web" (".") and "out" under "server" ("src/resources")'],
        ["web.out", '"out" under "web" (".") and "migrations" under "server" ("migrations")'],
      ]);
    });

    it("a web side written outside the directory a run is confined to, as every other folder is", async () => {
      const [[path, message] = ["", ""], ...rest] = await refused(
        (config) => ({ ...withClient(config), web: { ...WEB, out: "../front/src/resources" } }),
        true,
      );

      expect(rest).toEqual([]);
      expect(path).toBe("web.out");
      // Named with its section: every project has an "out", and it is the server's.
      expect(message).toContain(
        '"out" under "web" is "../front/src/resources", which is outside the directory',
      );
    });

    it.each([
      { out: "migrations/web", how: "inside the migrations directory" },
      { out: "migrations", how: "the migrations directory itself" },
      { out: "./migrations/../migrations/pages/", how: "inside it, spelt another way" },
    ])("a web side written into $out: $how, where no run removes anything", async ({ out }) => {
      expect(await refused((config) => ({ ...withClient(config), web: { ...WEB, out } }))).toEqual([
        [
          "web.out",
          `"out" under "web" (${JSON.stringify(out)}) and "migrations" under "server" ("migrations") have to be two folders, neither inside the other: a migration is written once and is the project's from then on, so nothing in or under the migrations directory is ever removed by a run, and a web side written there would keep the client and the pages of every resource taken out of the config. Give the web side a place of its own, such as "web/src/resources".`,
        ],
      ]);
    });

    it("a web side written around the migrations directory, which is in the way as much", async () => {
      const withMigrations = (config: Config): Config => ({
        ...withClient(config),
        server: { ...withClient(config).server, migrations: "db/web/migrations" },
      });

      expect(
        (
          await refused((config) => ({ ...withMigrations(config), web: { ...WEB, out: "db/web" } }))
        ).map(([path, message]) => [path, message.split(":")[0]]),
      ).toEqual([
        [
          "web.out",
          '"out" under "web" ("db/web") and "migrations" under "server" ("db/web/migrations") have to be two folders, neither inside the other',
        ],
      ]);
    });

    it.each([{ out: ".formation" }, { out: ".formation/web" }])(
      "a web side written into $out, where formation keeps its own record",
      async ({ out }) => {
        expect(
          await refused((config) => ({ ...withClient(config), web: { ...WEB, out } })),
        ).toEqual([
          [
            "web.out",
            `"out" under "web" (${JSON.stringify(out)}) is in .formation, where formation keeps its own record of what it wrote. Nothing there is the project's to compile, and nothing there is ever removed by a run. Give the web side a place of its own, such as "web/src/resources".`,
          ],
        ]);
      },
    );

    it("a module of pages at the path of a page: two things written to one file", async () => {
      // Accepted, the module was written over the page, and every later run
      // found there what it had last written and reported nothing changed.
      expect(
        await refused((config) => ({
          ...withClient(config),
          web: {
            ...WEB,
            out: "web/src/resources",
            app: "web/src/resources/tasks/TaskListPage.tsx",
          },
        })),
      ).toEqual([
        [
          "web.app",
          'Two things would be written to "web/src/resources/tasks/TaskListPage.tsx": "Task"\'s TaskListPage.tsx ("out" under "web"), and the module that lists every resource\'s page ("app" under "web"). A run writes one file to a path, so the second would replace the first, and every later run would find there what it last wrote and report nothing changed. Give "app" under "web" a path nothing else is written to.',
        ],
      ]);
    });

    it("everything wrong with the section at once, each at its key", async () => {
      // No client to type a list by, no place, and a module of pages that is
      // not markup: three edits, told in one run.
      expect(
        (await refused((config) => ({ ...config, web: { ...WEB, app: "web/pages.ts" } }))).map(
          ([path]) => path,
        ),
      ).toEqual(["web.list", "web.out", "web.app"]);
    });
  });
});
