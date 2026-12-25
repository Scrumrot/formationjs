import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";
import type { Manifest } from "./write.js";
import { parseManifest } from "./write.js";

// The web side of a project whose service is in Rust: every resource written
// in its two halves, a module of the crate and a folder of TypeScript, and
// the one module that lists every page.
//
// What is asserted here is what is decided in `project.ts`: where the second
// half goes, that it is delivered, recorded and removed as the first is, and
// that the module of pages mounts every resource. What the second half *is*
// is held to a TypeScript project of the same config, file by file: the same
// text but for where a type is imported from. That each file of a web side is
// the one a TypeScript API has beside it is `resource-web.test.ts`'s to say
// of one resource; here it is said of a project, with its rules, after
// formatting, as the files reach a disk.
//
// What a Rust project is *refused* for a browser is in
// `project-browser.test.ts`, beside every other refusal of a `web` section.

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/schemas/${name}`, import.meta.url));

type Config = Readonly<{
  server: Readonly<Record<string, unknown>>;
  web?: Readonly<Record<string, unknown>>;
  resources: readonly Readonly<Record<string, unknown>>[];
}>;

type Project = Readonly<{
  root: string;
  read: (path: string) => Promise<string | undefined>;
}>;

const inDirectory = async (body: (directory: string) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-web-"));

  try {
    await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const run = { force: false, dryRun: false };
const create = { ...run, cli: "^0.0.0" };

/** What both kinds of project are asked to draw: everything there is. */
const DRAWN = { state: "zustand", ui: "mui", list: "page" } as const;

// The two folders of a front end as the full-stack template lays one out
// (`src/resources`, `src/web/pages.tsx`), one level down, in a package of its
// own beside the crate. The module of pages is then as far from the
// resources as a TypeScript project's is, and imports them by the same path.
const WEB_OUT = "web/src/resources";
const PAGES = "web/src/web/pages.tsx";
// Beside it: what maps each resource to what is generated for it.
const MAP = "web/src/web/resource-map.tsx";
const RUST_WEB = { ...DRAWN, out: WEB_OUT, app: PAGES } as const;

const TWIN_OUT = "src/resources";
const TWIN_PAGES = "src/web/pages.tsx";
const TWIN_MAP = "src/web/resource-map.tsx";
const TWIN_WEB = { ...DRAWN, app: TWIN_PAGES } as const;

const paths = (result: RunResult): readonly string[] => result.files.map((file) => file.path);

const withStatus = (result: RunResult, status: string): readonly string[] =>
  result.files.filter((file) => file.status === status).map((file) => file.path);

/** A run that has to have worked for the test to mean anything, or why it did not. */
const sound = (result: RunResult): RunResult => {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));

  return result;
};

/** The project's config, changed and written back. */
const reconfigured = async (root: string, change: (config: Config) => Config): Promise<void> => {
  const path = join(root, "formation.config.json");

  await writeFile(
    path,
    JSON.stringify(change(JSON.parse(await readFile(path, "utf8")) as Config), null, 2),
    "utf8",
  );
};

/**
 * A project created from a template, and its config then changed: not yet
 * synced, so that what the first sync says is the test's to read.
 */
const projectOf = async (
  directory: string,
  name: string,
  template: "rust-service" | "service",
  auth: string,
  change: (config: Config) => Config,
): Promise<Project> => {
  const root = join(directory, name);

  sound(await executeCreate(name, { ...create, template, auth }, directory));
  await reconfigured(root, change);

  return { root, read: (path) => readFile(join(root, path), "utf8").catch(() => undefined) };
};

/** The project's manifest, as the next run will read it. */
const manifestOf = async (project: Project): Promise<Manifest> =>
  parseManifest(await project.read(".formation/manifest.json"));

/** Every path of a manifest, whichever of its records it is in. */
const known = (manifest: Manifest): readonly string[] => [
  ...Object.keys(manifest.files),
  ...(manifest.fromConfig ?? []),
];

/** A Rust project's config with a client and a web side asked for. */
const withWebSide =
  (web: Readonly<Record<string, unknown>> = RUST_WEB) =>
  (config: Config): Config => ({
    ...config,
    server: { ...config.server, client: "fetch" },
    web,
  });

/** A Rust project with a web side in its config, as created: one resource, open routes. */
const inRustProject = (
  body: (project: Project) => Promise<void>,
  options: Readonly<{ auth?: string; web?: Readonly<Record<string, unknown>> }> = {},
): Promise<void> =>
  inDirectory(async (directory) =>
    body(
      await projectOf(
        directory,
        "app",
        "rust-service",
        options.auth ?? "none",
        withWebSide(options.web),
      ),
    ),
  );

/** Every file under a folder, by its path from there, in order. Nothing for a folder that is not there. */
const filesIn = async (folder: string): Promise<readonly string[]> =>
  (await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isFile())
    .map((entry) =>
      `${entry.parentPath}/${entry.name}`
        .replace(/\\/g, "/")
        .slice(folder.replace(/\\/g, "/").length + 1),
    )
    .sort();

const addProduct = (root: string): Promise<RunResult> =>
  copyFile(fixture("product.json"), join(root, "schemas/product.json")).then(() =>
    executeAdd("schemas/product.json", { ...run, operations: [], key: "sku" }, root),
  );

const withoutProducts = (config: Config): Config => ({
  ...config,
  resources: config.resources.filter((entry) => entry["schema"] !== "schemas/product.json"),
});

/** What a web side holds for a resource that has everything, in the order a run lists it. */
const WEB_SIDE = [
  "schema.ts",
  "model.ts",
  "types.ts",
  "client.ts",
  "index.ts",
  "outcome.ts",
  "TaskListTable.tsx",
  "TaskListPage.tsx",
  "useTaskListPage.ts",
  "TaskDetails.tsx",
  "TaskDetailsPage.tsx",
  "useTaskDetailsPage.ts",
  "TaskForm/schema.ts",
  "TaskForm/store.ts",
  "TaskForm/controls.tsx",
  "TaskForm/TaskForm.tsx",
  "TaskForm/index.ts",
].map((file) => `${WEB_OUT}/tasks/${file}`);

describe("syncing a Rust project whose config asks for a web side", () => {
  it("writes each resource in its two halves, and the module that lists the pages", () =>
    inRustProject(async ({ root, read }) => {
      const before = await filesIn(join(root, "src/resources/tasks"));
      const synced = sound(await executeSync(run, root));

      expect(synced.diagnostics).toEqual([]);
      expect(synced.stack).toBe("1 resource, axum + postgres, zustand + mui + page");
      // The second half and the one module about all of it are what is new.
      expect(withStatus(synced, "written")).toEqual([...WEB_SIDE, PAGES, MAP]);
      // The first half is the module it was before a web side was asked for,
      // file for file and to the character: asking changes nothing in Rust.
      expect(withStatus(synced, "unchanged")).toEqual(
        expect.arrayContaining([
          "src/resources/tasks/mod.rs",
          "src/resources/tasks/handlers.rs",
          "src/resources/mod.rs",
          "src/app.rs",
        ]),
      );
      expect(await filesIn(join(root, "src/resources/tasks"))).toEqual(before);
      // No TypeScript in the crate, and no Rust in the front end.
      expect(before.filter((file) => /\.tsx?$/.test(file))).toEqual([]);
      expect((await filesIn(join(root, "web"))).filter((file) => file.endsWith(".rs"))).toEqual([]);
      expect(await read(`${WEB_OUT}/tasks/client.ts`)).toContain("export const createTaskClient");
    }));

  it("mounts every resource in that module, which a Rust resource's lack of a TypeScript mount used to empty", () =>
    inRustProject(async ({ root, read }) => {
      sound(await executeSync(run, root));

      const pages = (await read(PAGES)) ?? "";

      // The trap: the list of pages was read off what mounts TypeScript
      // routes, a Rust resource has no such thing, and an empty list is a
      // module that compiles and an app with nothing in its navigation.
      expect(pages).not.toContain("export const pages: readonly AppPage[] = [];");
      expect(pages).toContain('path: "/tasks"');
      // From where the module is to where each resource's web side is.
      expect(pages).toContain('import { TaskListPage } from "../resources/tasks/TaskListPage";');
      expect(pages).toContain(
        'import { TaskDetailsPage } from "../resources/tasks/TaskDetailsPage";',
      );
      expect(pages).toContain('import { createTaskClient } from "../resources/tasks/client";');
    }));

  it("finds nothing to do the second time", () =>
    inRustProject(async ({ root }) => {
      sound(await executeSync(run, root));

      const again = sound(await executeSync(run, root));

      expect([...new Set(again.files.map((file) => file.status))]).toEqual(["unchanged"]);
      // Both halves are among what it looked at.
      expect(paths(again)).toEqual(expect.arrayContaining([...WEB_SIDE, PAGES, "src/app.rs"]));
    }));

  it("lists the web side under a dry run, and writes none of it", () =>
    inRustProject(async ({ root }) => {
      const planned = sound(await executeSync({ ...run, dryRun: true }, root));

      // What `--json` prints is this list: every file, where it would go,
      // what it would hold.
      expect(withStatus(planned, "planned")).toEqual([...WEB_SIDE, PAGES, MAP]);
      expect(
        planned.files.find((file) => file.path === PAGES)?.content.includes("TaskListPage"),
      ).toBe(true);
      expect(await readdir(root)).not.toContain("web");
    }));

  it.each([
    {
      layout: "the module beside the folder of resources",
      out: "web/resources",
      app: "web/pages.tsx",
      from: "./resources/tasks",
    },
    {
      layout: "the module deeper than the resources, in another branch",
      out: "front/resources",
      app: "front/app/navigation/pages.tsx",
      from: "../../resources/tasks",
    },
    {
      layout: "the module at the project's root",
      out: "packages/web/src/api",
      app: "pages.tsx",
      from: "./packages/web/src/api/tasks",
    },
    {
      layout: "both spelt with what a path may be spelt with",
      out: "./web/src/resources/",
      app: "./web/src/web/pages.tsx",
      from: "../resources/tasks",
    },
  ])("imports each page from where its folder is: $layout", ({ out, app, from }) =>
    inRustProject(
      async ({ root, read }) => {
        sound(await executeSync(run, root));

        const pages = (await read(app)) ?? "";

        expect(pages).toContain(`import { TaskListPage } from "${from}/TaskListPage";`);
        expect(pages).toContain(`import { createTaskClient } from "${from}/client";`);
        // And the file it names is there: the folder was laid out by the
        // same answer the import was written from.
        expect(await read(`${out}/tasks/TaskListPage.tsx`)).toBeDefined();
        expect(await read(`${out}/tasks/client.ts`)).toBeDefined();
      },
      { web: { ...DRAWN, out, app } },
    ),
  );

  it("names a resource's web folder by its path, and its module as Rust has to", () =>
    inRustProject(async ({ root, read }) => {
      await reconfigured(root, (config) => ({
        ...config,
        resources: config.resources.map((entry) => ({ ...entry, plural: "OpenTasks" })),
      }));
      sound(await executeSync(run, root));

      // `open_tasks` is a module name and `open-tasks` is not, and a front
      // end is not told what its service is written in to find a folder.
      expect(await readdir(join(root, "src/resources"))).toEqual(["mod.rs", "open_tasks"]);
      expect(await readdir(join(root, WEB_OUT))).toEqual(["open-tasks"]);
      expect(await read(PAGES)).toContain('path: "/open-tasks"');
      expect(await read(PAGES)).toContain('from "../resources/open-tasks/TaskListPage";');
    }));

  it("gives each resource what it can use, and leaves out of the pages one that has none", () =>
    inRustProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));
      await reconfigured(root, (config) => ({
        ...config,
        resources: [
          // Nothing to list, so a form and no page.
          ...config.resources.map((entry) => ({ ...entry, operations: ["create", "read"] })),
          { schema: "schemas/product.json", key: "sku" },
        ],
      }));
      sound(await executeSync(run, root));

      const tasks = await filesIn(join(root, WEB_OUT, "tasks"));
      const pages = (await read(PAGES)) ?? "";

      expect(tasks).toContain("TaskForm/TaskForm.tsx");
      expect(tasks).toContain("client.ts");
      expect(tasks).not.toContain("TaskListPage.tsx");
      expect(pages).not.toContain("TaskListPage");
      expect(pages).toContain('path: "/products"');
    }));

  it("writes a form and no client where the config asks for a form and no client", () =>
    inDirectory(async (directory) => {
      // The other way round is not sayable (see `project-browser.test.ts`): a
      // section says what is drawn, and a client is not something drawn.
      const { root } = await projectOf(directory, "app", "rust-service", "none", (config) => ({
        ...config,
        web: { state: "zustand", ui: "mui", out: WEB_OUT },
      }));

      sound(await executeSync(run, root));

      const web = await filesIn(join(root, WEB_OUT, "tasks"));

      expect(web).toContain("TaskForm/TaskForm.tsx");
      expect(web).toContain("model.ts");
      expect(web).not.toContain("client.ts");
      expect(web).not.toContain("TaskListPage.tsx");
    }));
});

describe("a Rust project's web side, as its resources come and go", () => {
  const removed = (result: RunResult): readonly string[] => withStatus(result, "removed");

  // The record a later run removes by: the files the last project run
  // generated from the config, and not every file the manifest has a hash
  // for, which is a template's files and a hand-run `generate`'s as well.
  const recorded = async (project: Project): Promise<readonly string[]> =>
    (await manifestOf(project)).fromConfig ?? [];

  it("adds a resource to both halves, mounts its page, and keeps the section", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));

      const added = sound(await addProduct(project.root));
      const pages = (await project.read(PAGES)) ?? "";

      expect(withStatus(added, "written")).toEqual(
        expect.arrayContaining([
          "formation.config.json",
          "src/resources/products/mod.rs",
          "src/resources/products/routes.rs",
          `${WEB_OUT}/products/client.ts`,
          `${WEB_OUT}/products/types.ts`,
          `${WEB_OUT}/products/ProductListPage.tsx`,
          `${WEB_OUT}/products/ProductForm/ProductForm.tsx`,
          // The three files that are about every resource.
          "src/resources/mod.rs",
          "src/app.rs",
          PAGES,
        ]),
      );
      expect(JSON.parse((await project.read("formation.config.json")) ?? "{}")).toMatchObject({
        server: { client: "fetch" },
        web: RUST_WEB,
      });
      expect(pages).toContain(
        'import { createProductClient } from "../resources/products/client";',
      );
      // In the config's order, which is the order a navigation shows them in.
      expect(pages.indexOf('path: "/tasks"')).toBeGreaterThan(-1);
      expect(pages.indexOf('path: "/tasks"')).toBeLessThan(pages.indexOf('path: "/products"'));
      // And both are recorded as the config's, for the next run to answer for.
      expect(await recorded(project)).toEqual(
        expect.arrayContaining([`${WEB_OUT}/products/client.ts`, "src/resources/products/mod.rs"]),
      );
    }));

  it("says what an add would write to each half under a dry run, and writes neither", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));

      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

      const config = await project.read("formation.config.json");
      const planned = sound(
        await executeAdd(
          "schemas/product.json",
          { force: false, dryRun: true, operations: [], key: "sku" },
          project.root,
        ),
      );

      expect(withStatus(planned, "planned")).toEqual(
        expect.arrayContaining([
          "formation.config.json",
          "src/resources/products/mod.rs",
          `${WEB_OUT}/products/client.ts`,
          PAGES,
        ]),
      );
      expect(await project.read("formation.config.json")).toBe(config);
      expect(await readdir(join(project.root, WEB_OUT))).toEqual(["tasks"]);
      expect(await readdir(join(project.root, "src/resources"))).toEqual(["mod.rs", "tasks"]);
    }));

  it("removes both halves of a resource that leaves the config, by the one rule", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      sound(await addProduct(project.root));
      await reconfigured(project.root, withoutProducts);

      const synced = sound(await executeSync(run, project.root));

      expect(removed(synced)).toEqual(
        expect.arrayContaining([
          "src/resources/products/mod.rs",
          "src/resources/products/handlers.rs",
          `${WEB_OUT}/products/client.ts`,
          `${WEB_OUT}/products/types.ts`,
          `${WEB_OUT}/products/ProductListPage.tsx`,
          `${WEB_OUT}/products/ProductForm/ProductForm.tsx`,
        ]),
      );
      // Every file of both folders, and the folders with them.
      expect(await readdir(join(project.root, "src/resources"))).toEqual(["mod.rs", "tasks"]);
      expect(await readdir(join(project.root, WEB_OUT))).toEqual(["tasks"]);
      expect((await recorded(project)).filter((key) => key.includes("products/"))).toEqual([]);
      // And the three modules about every resource no longer name it.
      expect((await project.read(PAGES))?.toLowerCase()).not.toContain("product");
      expect(await project.read("src/app.rs")).not.toContain("products");
      expect(await project.read("src/resources/mod.rs")).not.toContain("products");
      // Nothing of the resource that stayed went with it.
      expect(removed(synced).filter((path) => path.includes("/tasks/"))).toEqual([]);
    }));

  it("reports what a dry run would remove from each half, and removes nothing", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      sound(await addProduct(project.root));
      await reconfigured(project.root, withoutProducts);

      const planned = sound(await executeSync({ ...run, dryRun: true }, project.root));

      expect(removed(planned)).toEqual(
        expect.arrayContaining(["src/resources/products/mod.rs", `${WEB_OUT}/products/client.ts`]),
      );
      expect(await project.read(`${WEB_OUT}/products/client.ts`)).toBeDefined();
      expect(await project.read("src/resources/products/mod.rs")).toBeDefined();
    }));

  it("leaves a web file somebody edited when its resource goes, and warns of it", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      sound(await addProduct(project.root));
      await writeFile(join(project.root, WEB_OUT, "products/client.ts"), "// mine now\n", "utf8");
      await reconfigured(project.root, withoutProducts);

      const synced = sound(await executeSync(run, project.root));

      expect(await project.read(`${WEB_OUT}/products/client.ts`)).toBe("// mine now\n");
      expect(await readdir(join(project.root, WEB_OUT, "products"))).toEqual(["client.ts"]);
      expect(
        synced.diagnostics.find((diagnostic) => diagnostic.code === "run/left-in-place"),
      ).toMatchObject({ severity: "warning" });
      // The module had no such file, and is gone whole.
      expect(await readdir(join(project.root, "src/resources"))).toEqual(["mod.rs", "tasks"]);
    }));

  it("is blocked whole by one edited web file, the Rust half included, and --force replaces it", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));

      const client = `${WEB_OUT}/tasks/client.ts`;
      const handlers = await project.read("src/resources/tasks/handlers.rs");
      const generated = await project.read(client);

      await writeFile(join(project.root, client), "// mine now\n", "utf8");
      // A change that reaches both halves: fewer operations is other
      // handlers and another client.
      await reconfigured(project.root, (config) => ({
        ...config,
        resources: config.resources.map((entry) => ({ ...entry, operations: ["list", "read"] })),
      }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(synced.problem).toBe("blocked");
      expect(synced.blocked).toEqual([client]);
      // One delivery: the crate was not regenerated round a front end that was refused.
      expect(await project.read("src/resources/tasks/handlers.rs")).toBe(handlers);
      expect(await project.read(client)).toBe("// mine now\n");

      const forced = sound(await executeSync({ ...run, force: true }, project.root));

      expect(withStatus(forced, "written")).toEqual(
        expect.arrayContaining([client, "src/resources/tasks/handlers.rs"]),
      );
      expect(await project.read(client)).not.toBe(generated);
      expect(await project.read(client)).toContain("export const createTaskClient");
      expect(await project.read("src/resources/tasks/handlers.rs")).not.toBe(handlers);
    }));
});

// What a run answers for is what the last one recorded as generated from the
// config, and not what this run's config happens to point at. Every edit
// below changes where something is written or whether it is, which used to
// put what was already written out of the run's reach: it stayed on disk and
// was dropped from the record, so no later run removed it either.
describe("a sync refused for files somebody changed, in both kinds of project", () => {
  /** A line of somebody's own at the end of each file, and what the next sync says of each. */
  const standingAfter = async (
    root: string,
    edited: readonly string[],
  ): Promise<Readonly<Record<string, string>>> => {
    await Promise.all(
      edited.map(async (path) =>
        writeFile(join(root, path), `${await readFile(join(root, path), "utf8")}// mine\n`, "utf8"),
      ),
    );

    const synced = await executeSync(run, root);

    expect([...(synced.blocked ?? [])].sort()).toEqual([...edited].sort());
    // The config and the schemas are as they were: only the edits stand.
    expect((synced.standing ?? []).filter((entry) => entry.moved)).toEqual([]);

    return Object.fromEntries((synced.standing ?? []).map(({ path, belongs }) => [path, belongs]));
  };

  // The mark is set where a file is made, long before it is given a folder,
  // a header and its imports' endings. Each of those makes the file again,
  // and one that left the mark behind would call every screen a derived file.
  it("says a page, a table, a record and a form draw, and nothing else of a TypeScript project does", () =>
    inDirectory(async (directory) => {
      const twin = await projectOf(directory, "twin", "service", "none", (config) => ({
        ...config,
        // With its imports ended, which is one more making of every file.
        server: { ...config.server, imports: "js" },
        web: TWIN_WEB,
      }));

      sound(await executeSync(run, twin.root));

      const drawn = [
        "TaskListPage.tsx",
        "TaskListTable.tsx",
        "TaskDetails.tsx",
        "TaskDetailsPage.tsx",
        "TaskForm/TaskForm.tsx",
        "TaskForm/controls.tsx",
      ].map((file) => `${TWIN_OUT}/tasks/${file}`);
      const derived = [
        ...[
          "handlers.ts",
          "routes.ts",
          "repository.postgres.ts",
          "client.ts",
          "index.ts",
          "useTaskListPage.ts",
          "useTaskDetailsPage.ts",
          "TaskForm/store.ts",
          "TaskForm/schema.ts",
          "TaskForm/index.ts",
        ].map((file) => `${TWIN_OUT}/tasks/${file}`),
        // What mounts the pages, and what maps them, are no page.
        TWIN_PAGES,
        TWIN_MAP,
        "src/app.ts",
      ];

      expect(await standingAfter(twin.root, [...drawn, ...derived])).toEqual({
        ...Object.fromEntries(drawn.map((path) => [path, "drawn"])),
        ...Object.fromEntries(derived.map((path) => [path, "derived"])),
      });
    }));

  it("says the same of a Rust project's web side, and of no file of the crate", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));

      const drawn = ["TaskListPage.tsx", "TaskDetails.tsx", "TaskForm/TaskForm.tsx"].map(
        (file) => `${WEB_OUT}/tasks/${file}`,
      );
      const derived = [
        "src/resources/tasks/handlers.rs",
        "src/resources/tasks/repository.rs",
        `${WEB_OUT}/tasks/client.ts`,
        `${WEB_OUT}/tasks/useTaskListPage.ts`,
        PAGES,
      ];

      expect(await standingAfter(project.root, [...drawn, ...derived])).toEqual({
        ...Object.fromEntries(drawn.map((path) => [path, "drawn"])),
        ...Object.fromEntries(derived.map((path) => [path, "derived"])),
      });
    }));
});

describe("a Rust project's web side, as the config changes where it is written", () => {
  const removed = (result: RunResult): readonly string[] => withStatus(result, "removed");
  const MOVED = "web/src/generated";

  /** The section and the client with it: a Rust project with no web side, as `main` generates one. */
  const withoutWebSide = (config: Config): Config => {
    const { client: _client, ...server } = config.server;

    return { server, resources: config.resources };
  };

  /** A front end of the project's own around the generated folders, as the docs ask for one. */
  const withPackage = async (root: string): Promise<void> => {
    await mkdir(join(root, "web/src/web"), { recursive: true });
    await writeFile(join(root, "web/package.json"), "{}\n", "utf8");
    await writeFile(join(root, "web/src/web/App.tsx"), "export {};\n", "utf8");
  };

  it('moves every web side when "out" moves: the old folders are removed, and the old directory with them', () =>
    inRustProject(async (project) => {
      await withPackage(project.root);
      sound(await executeSync(run, project.root));
      await reconfigured(project.root, withWebSide({ ...RUST_WEB, out: MOVED }));

      const synced = sound(await executeSync(run, project.root));

      // Fifty-odd files written and none removed, with no word about the
      // sixteen it had just stopped generating.
      expect(removed(synced)).toEqual(WEB_SIDE);
      expect(withStatus(synced, "written")).toEqual([
        ...WEB_SIDE.map((file) => file.replace(WEB_OUT, MOVED)),
        // They import from where they are now.
        PAGES,
        MAP,
      ]);
      expect(synced.diagnostics).toEqual([]);
      expect(await project.read(PAGES)).toContain('from "../generated/tasks/TaskListPage"');
      // The old directory was formation's to fill, and is gone. What holds
      // it is the project's, and stays with what the project keeps there.
      expect(await readdir(join(project.root, "web/src"))).toEqual(["generated", "web"]);
      expect(await readdir(join(project.root, "web/src/web"))).toEqual([
        "App.tsx",
        "pages.tsx",
        "resource-map.tsx",
      ]);
      expect(await readdir(join(project.root, "web"))).toEqual(["package.json", "src"]);
      expect(known(await manifestOf(project)).filter((key) => key.startsWith(WEB_OUT))).toEqual([]);
      expect((await manifestOf(project)).folders).toEqual(["src/resources", MOVED]);
      // The Rust half was not touched by any of it.
      expect(withStatus(synced, "unchanged")).toContain("src/resources/tasks/routes.rs");
      // And the run after finds a project with nothing left over.
      expect([
        ...new Set(sound(await executeSync(run, project.root)).files.map((file) => file.status)),
      ]).toEqual(["unchanged"]);
    }));

  it('removes nothing when "out" under "web" changes only in case, on a disk where that is the same directory', () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));

      // Asked of the disk the project is on, and not of the platform.
      const folds = await access(join(project.root, "WEB")).then(
        () => true,
        () => false,
      );
      const cased = "web/src/Resources";

      await reconfigured(project.root, withWebSide({ ...RUST_WEB, out: cased }));

      const synced = sound(await executeSync(run, project.root));

      // Sixteen files reported as unchanged at the new spelling, and the
      // same sixteen removed at the old one.
      expect(removed(synced)).toEqual(folds ? [] : WEB_SIDE);
      expect(synced.diagnostics).toEqual([]);
      expect(await filesIn(join(project.root, cased))).toHaveLength(WEB_SIDE.length);
      expect(known(await manifestOf(project)).filter((key) => key.startsWith(WEB_OUT))).toEqual([]);
      expect((await manifestOf(project)).folders).toEqual(["src/resources", cased]);
      expect(removed(sound(await executeSync(run, project.root)))).toEqual([]);
      expect(await filesIn(join(project.root, cased))).toHaveLength(WEB_SIDE.length);
    }));

  it('says under a dry run what a moved "out" would remove, and moves nothing', () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      await reconfigured(project.root, withWebSide({ ...RUST_WEB, out: MOVED }));

      const planned = sound(await executeSync({ ...run, dryRun: true }, project.root));

      expect(removed(planned)).toEqual(WEB_SIDE);
      expect(await filesIn(join(project.root, WEB_OUT))).toHaveLength(WEB_SIDE.length);
      expect(await readdir(join(project.root, "web/src"))).toEqual(["resources", "web"]);
    }));

  it('leaves an edited file at the old place when "out" moves, and warns of it once', () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      await writeFile(join(project.root, WEB_OUT, "tasks/client.ts"), "// mine now\n", "utf8");
      await reconfigured(project.root, withWebSide({ ...RUST_WEB, out: MOVED }));

      // Forced, which replaces an edited file a run still writes and never
      // removes one it has stopped writing.
      const synced = sound(await executeSync({ ...run, force: true }, project.root));

      expect(removed(synced)).toEqual(WEB_SIDE.filter((file) => !file.endsWith("/client.ts")));
      expect(await filesIn(join(project.root, WEB_OUT))).toEqual(["tasks/client.ts"]);
      expect(
        synced.diagnostics.filter((diagnostic) => diagnostic.code === "run/left-in-place"),
      ).toHaveLength(1);
      // The project's own from here: no later run says anything of it.
      expect(sound(await executeSync(run, project.root)).diagnostics).toEqual([]);
      expect(await project.read(`${WEB_OUT}/tasks/client.ts`)).toBe("// mine now\n");
    }));

  it('removes the module of pages when "app" goes, and the pages with it when no pages are asked for', () =>
    inRustProject(async (project) => {
      await withPackage(project.root);
      sound(await executeSync(run, project.root));

      const { app: _app, ...withoutApp } = RUST_WEB;

      await reconfigured(project.root, withWebSide(withoutApp));

      // The key alone: the pages are still asked for, and stay.
      expect(removed(sound(await executeSync(run, project.root)))).toEqual([PAGES, MAP]);
      expect(await project.read(`${WEB_OUT}/tasks/TaskListPage.tsx`)).toBeDefined();
      expect(await readdir(join(project.root, "web/src/web"))).toEqual(["App.tsx"]);

      await reconfigured(project.root, withWebSide(RUST_WEB));
      sound(await executeSync(run, project.root));
      await reconfigured(project.root, withWebSide({ ...withoutApp, list: "table" }));

      const synced = sound(await executeSync(run, project.root));

      // The pages went and the module stayed, importing each of them.
      expect(removed(synced)).toEqual([
        `${WEB_OUT}/tasks/TaskListPage.tsx`,
        `${WEB_OUT}/tasks/useTaskListPage.ts`,
        `${WEB_OUT}/tasks/TaskDetails.tsx`,
        `${WEB_OUT}/tasks/TaskDetailsPage.tsx`,
        `${WEB_OUT}/tasks/useTaskDetailsPage.ts`,
        PAGES,
        MAP,
      ]);
      expect(await project.read(PAGES)).toBeUndefined();
      expect(await project.read(`${WEB_OUT}/tasks/TaskListTable.tsx`)).toBeDefined();
    }));

  it("removes the whole web side when the section is taken out, and nothing of the project's own", () =>
    inRustProject(async (project) => {
      await withPackage(project.root);
      sound(await executeSync(run, project.root));
      await reconfigured(project.root, withoutWebSide);

      const synced = sound(await executeSync(run, project.root));

      expect(removed(synced)).toEqual([...WEB_SIDE, PAGES, MAP]);
      expect(await filesIn(join(project.root, "web"))).toEqual(["package.json", "src/web/App.tsx"]);
      // The directory the section named went with what was in it.
      expect(await readdir(join(project.root, "web/src"))).toEqual(["web"]);
      // A Rust project with no web side, which is what `main` generates:
      // every file of the crate as it was.
      expect([
        ...new Set(
          synced.files.filter((file) => file.status !== "removed").map((file) => file.status),
        ),
      ]).toEqual(["unchanged"]);
      expect(paths(synced).filter((path) => !path.startsWith("web/"))).toEqual(
        expect.arrayContaining(["src/resources/tasks/routes.rs", "src/app.rs"]),
      );
      expect(known(await manifestOf(project)).filter((key) => key.startsWith("web/"))).toEqual([]);
      expect((await manifestOf(project)).folders).toEqual(["src/resources"]);
      expect(removed(sound(await executeSync(run, project.root)))).toEqual([]);
    }));

  it("leaves a web file somebody edited when the section is taken out, forced or not", () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      await writeFile(join(project.root, PAGES), "// mine now\n", "utf8");
      await reconfigured(project.root, withoutWebSide);

      const synced = sound(await executeSync({ ...run, force: true }, project.root));

      expect(removed(synced)).toEqual([...WEB_SIDE, MAP]);
      expect(await project.read(PAGES)).toBe("// mine now\n");
      expect(
        synced.diagnostics.find((diagnostic) => diagnostic.code === "run/left-in-place")?.message,
      ).toContain(PAGES);
    }));

  it('moves every module when the server\'s "out" moves, and leaves the web side where it is', () =>
    inRustProject(async (project) => {
      sound(await executeSync(run, project.root));
      await reconfigured(project.root, (config) => ({
        ...config,
        server: { ...config.server, out: "src/api" },
      }));

      const synced = sound(await executeSync(run, project.root));

      expect(removed(synced)).toEqual(
        expect.arrayContaining([
          "src/resources/tasks/mod.rs",
          "src/resources/tasks/routes.rs",
          // The module that declared them, which no resource owns.
          "src/resources/mod.rs",
        ]),
      );
      expect(removed(synced).filter((path) => !path.startsWith("src/resources/"))).toEqual([]);
      expect((await readdir(join(project.root, "src"))).includes("resources")).toBe(false);
      expect(await readdir(join(project.root, "src/api"))).toEqual(["mod.rs", "tasks"]);
      expect(await project.read("src/app.rs")).toContain("crate::api");
      expect(withStatus(synced, "unchanged")).toEqual(expect.arrayContaining(WEB_SIDE));
    }));

  it("removes nothing a hand made, wherever the config has stopped pointing", () =>
    inRustProject(async (project) => {
      await withPackage(project.root);
      sound(await executeSync(run, project.root));
      // Beside the generated files, in the folders formation fills.
      await writeFile(join(project.root, WEB_OUT, "tasks/notes.md"), "mine\n", "utf8");
      await writeFile(join(project.root, WEB_OUT, "shared.ts"), "export {};\n", "utf8");
      await reconfigured(project.root, withoutWebSide);

      const synced = sound(await executeSync(run, project.root));

      expect(removed(synced)).toEqual([...WEB_SIDE, PAGES, MAP]);
      expect(await filesIn(join(project.root, "web"))).toEqual([
        "package.json",
        "src/resources/shared.ts",
        "src/resources/tasks/notes.md",
        "src/web/App.tsx",
      ]);
    }));

  it("removes the web side of a TypeScript project too when its section is taken out, with the module that imported it", () =>
    inDirectory(async (directory) => {
      const twin = await projectOf(directory, "twin", "service", "none", (config) => config);

      sound(await executeSync(run, twin.root));

      const before = await filesIn(join(twin.root, "src"));

      await reconfigured(twin.root, (config) => ({ ...config, web: TWIN_WEB }));
      sound(await executeSync(run, twin.root));
      await reconfigured(twin.root, ({ web: _web, ...config }) => config);

      const synced = sound(await executeSync(run, twin.root));

      // The files beside the routes always went. The module of pages was
      // nowhere the config pointed once the section was gone, so it stayed,
      // importing every one of them.
      expect(removed(synced)).toEqual(
        expect.arrayContaining([
          TWIN_PAGES,
          `${TWIN_OUT}/tasks/TaskListPage.tsx`,
          `${TWIN_OUT}/tasks/TaskForm/TaskForm.tsx`,
        ]),
      );
      expect(await filesIn(join(twin.root, "src"))).toEqual(before);
      expect(removed(sound(await executeSync(run, twin.root)))).toEqual([]);
    }));
});

describe("a Rust project's web side, drawn with a kit that is copied in", () => {
  const shadcn = { ui: "shadcn", list: "table", out: WEB_OUT } as const;
  const components = (ui: string): string => JSON.stringify({ aliases: { ui } });
  const TABLE = `${WEB_OUT}/tasks/TaskListTable.tsx`;

  it("reads components.json from the front end the web side is written into, and not the crate's", () =>
    inRustProject(
      async ({ root, read }) => {
        await mkdir(join(root, "web"));
        await writeFile(join(root, "components.json"), components("@root/ui"), "utf8");
        await writeFile(join(root, "web/components.json"), components("~/kit"), "utf8");

        const synced = sound(await executeSync(run, root));

        expect(await read(TABLE)).toContain('from "~/kit/table"');
        expect(await read(TABLE)).not.toContain("@root/ui");
        // What the kit still has to add is said once for the project, as it
        // is for a TypeScript one.
        expect(synced.next).toHaveLength(1);
        expect(synced.next?.[0]).toContain("npx shadcn@latest add ");
      },
      { web: shadcn },
    ));

  it("falls back to the project's own, and looks no further up than its root", () =>
    inDirectory(async (directory) => {
      const { root, read } = await projectOf(
        directory,
        "app",
        "rust-service",
        "none",
        withWebSide(shadcn),
      );

      // Above the project: some other project's, and not asked.
      await writeFile(join(directory, "components.json"), components("@outside/ui"), "utf8");
      sound(await executeSync(run, root));

      expect(await read(TABLE)).toContain('from "@/components/ui/table"');

      await writeFile(join(root, "components.json"), components("@root/ui"), "utf8");
      sound(await executeSync(run, root));

      expect(await read(TABLE)).toContain('from "@root/ui/table"');
    }));
});

// ---- The same project, with its service in TypeScript ------------------------

/**
 * A statement that imports types, and nothing else, from one of the modules
 * the types of a list and of an issue are declared in: the repository and the
 * handlers where there is a server beside the file, the module of types where
 * there is not. Whole, with the line it ends, however the formatter broke it.
 * The idea is `examples/golden/src/web-side.test.ts`'s, which holds two
 * committed trees to each other this way; here it is two projects.
 */
const TYPE_IMPORT = /^import type \{([^}]*)\} from "\.\/(repository|handlers|types)";\n/gm;

type Parted = Readonly<{
  /** The file with those statements taken out: every other character, in its place. */
  rest: string;
  /** What each of them imports, and from which module, in the order they are written. */
  taken: readonly Readonly<{ from: string; types: readonly string[] }>[];
}>;

/**
 * A file as the two things held apart here: where its types come from, and
 * everything else. Two files whose `rest` is the same text are the same lines
 * in the same order, each as often, once those statements are out of both.
 */
const parted = (source: string): Parted => ({
  rest: source.replace(TYPE_IMPORT, ""),
  taken: [...source.matchAll(TYPE_IMPORT)].map((match) => ({
    from: match[2] ?? "",
    types: (match[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== ""),
  })),
});

/** Every type a file takes from those modules, whichever statement names it, in order. */
const typesOf = (file: Parted): readonly string[] => file.taken.flatMap((taken) => taken.types);

/** A module's `export … from "./x";` statements, whole, and the module each is from. */
const exportsOf = (source: string): readonly Readonly<{ text: string; from: string }>[] =>
  [...source.matchAll(/^export [^;]*? from "\.\/([^"]+)";$/gms)].map((match) => ({
    text: match[0],
    from: match[1] ?? "",
  }));

/** The names a statement exports, types and values alike. */
const namesIn = (statement: string): readonly string[] =>
  (/\{([^}]*)\}/.exec(statement)?.[1] ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

/** What a resource's folder holds beside TypeScript routes that is the server, and no browser's. */
const SERVER = [
  "example.ts",
  "handlers.ts",
  "openapi.ts",
  "repository.postgres.ts",
  "repository.ts",
  "routes.ts",
  "table.sql",
];

/**
 * Who may do what, in each of the shapes a config states it: nothing (open
 * routes), the rules the full-stack examples are committed with under each
 * way of identifying a caller, and rules that name roles, which is where
 * somebody signed in can still be turned away. The two ways of identifying
 * differ in the service and in one constant of the module of pages.
 */
const RULES: readonly Readonly<{
  rules: string;
  auth: string;
  access?: Readonly<Record<string, unknown>>;
}>[] = [
  { rules: "open routes", auth: "none" },
  {
    rules: "anyone signed in, by token",
    auth: "oidc",
    access: { read: "signed-in", write: "signed-in" },
  },
  {
    rules: "anyone signed in, by certificate",
    auth: "client-certificate",
    access: { read: "signed-in", write: "signed-in" },
  },
  {
    rules: "roles, with reading open and deleting kept apart",
    auth: "oidc",
    access: { read: "anyone", write: ["maintainer"], delete: ["admin"] },
  },
];

/** Two resources, one of them with a path that is not a module's name, each with the rules. */
const twoResources =
  (access: Readonly<Record<string, unknown>> | undefined) =>
  (config: Config): Config => ({
    ...config,
    resources: [
      { schema: "schemas/task.json", plural: "OpenTasks" },
      { schema: "schemas/product.json", key: "sku" },
    ].map((entry) => (access === undefined ? entry : { ...entry, access })),
  });

const FOLDERS = ["open-tasks", "products"];

/**
 * The same config twice, synced: once with its service in Rust and its web
 * side in a second folder, once with its service in TypeScript and its web
 * side beside the routes. The same resources, the same rules, the same `web`
 * but for where it goes.
 */
const twins = async (
  directory: string,
  { auth, access }: (typeof RULES)[number],
): Promise<Readonly<{ rust: Project; twin: Project }>> => {
  const rust = await projectOf(directory, "rust", "rust-service", auth, (config) =>
    twoResources(access)(withWebSide()(config)),
  );
  const twin = await projectOf(directory, "twin", "service", auth, (config) =>
    twoResources(access)({ ...config, web: TWIN_WEB }),
  );

  await copyFile(fixture("product.json"), join(rust.root, "schemas/product.json"));
  await copyFile(fixture("product.json"), join(twin.root, "schemas/product.json"));
  sound(await executeSync(run, rust.root));
  sound(await executeSync(run, twin.root));

  return { rust, twin };
};

describe("a Rust project's web side, where a form is given a field", () => {
  it("is the text a TypeScript project of the same layout has", () =>
    inDirectory(async (directory) => {
      const given =
        (change: (config: Config) => Config) =>
        (config: Config): Config => ({
          ...change(config),
          resources: [
            {
              schema: "schemas/task.json",
              layout: { given: ["title"], details: ["title"] },
            },
          ],
        });
      const rust = await projectOf(directory, "rust", "rust-service", "none", given(withWebSide()));
      const twin = await projectOf(
        directory,
        "twin",
        "service",
        "none",
        given((config) => ({ ...config, web: TWIN_WEB })),
      );

      sound(await executeSync(run, rust.root));
      sound(await executeSync(run, twin.root));

      const pairs = await Promise.all(
        [
          "TaskForm/TaskForm.tsx",
          "TaskForm/store.ts",
          "TaskListPage.tsx",
          "useTaskListPage.ts",
          "TaskDetails.tsx",
        ].map(async (file) => ({
          file,
          web: parted((await rust.read(`${WEB_OUT}/tasks/${file}`)) ?? "").rest,
          beside: parted((await twin.read(`${TWIN_OUT}/tasks/${file}`)) ?? "").rest,
        })),
      );

      pairs.forEach(({ file, web, beside }) =>
        expect({ file, text: web }).toEqual({ file, text: beside }),
      );
      expect(pairs[0]?.web).toContain("given: TaskGiven;");
      expect(pairs[3]?.web).toContain("taskGivenFrom(record)");
    }));
});

describe.each(RULES)(
  "a Rust project's web side, held to a TypeScript project of the same config: $rules",
  (variant) => {
    it("has the module of pages a TypeScript project has, to the character, and the rules in both halves", () =>
      inDirectory(async (directory) => {
        const { rust, twin } = await twins(directory, variant);
        const pages = (await rust.read(PAGES)) ?? "";

        expect(pages).toBe(await twin.read(TWIN_PAGES));
        expect(await rust.read(MAP)).toBe(await twin.read(TWIN_MAP));
        // And that is a module with both pages in it, not two empty ones.
        expect(pages).toContain('path: "/open-tasks"');
        expect(pages).toContain('path: "/products"');
        expect(pages).toContain(
          variant.auth === "none"
            ? "export const authentication: string | undefined = undefined;"
            : `export const authentication: string | undefined = "${variant.auth}";`,
        );
        // The rules reached it, where there are some: a page is shown and a
        // button withheld by the grants the routes were written with.
        expect(pages.includes("_OPEN_TO = {")).toBe(variant.access !== undefined);

        const client = (await rust.read(`${WEB_OUT}/products/client.ts`)) ?? "";
        const hook = (await rust.read(`${WEB_OUT}/products/useProductListPage.ts`)) ?? "";
        const asks = variant.access !== undefined;
        const byRole = JSON.stringify(variant.access ?? {}).includes("[");

        // And each resource's own files, which are the TypeScript project's
        // text by the test below. Said here as what it comes to: a client
        // has the reply of a 401 where somebody has to be signed in, of a
        // 403 where a role is asked for, and neither otherwise, and its page
        // a sentence for each.
        expect(client.includes('kind: "unauthenticated"')).toBe(asks);
        expect(client.includes('kind: "forbidden"')).toBe(byRole);
        expect(hook.includes("unauthenticated:")).toBe(asks);
        expect(hook.includes("forbidden:")).toBe(byRole);
        // The Rust half was written with the same rules, by the same call.
        expect(
          ((await rust.read("src/resources/products/handlers.rs")) ?? "").includes("MAY_CREATE"),
        ).toBe(asks);
      }));

    // One project of each kind for all of it: a project is seconds to make,
    // and what follows is three ways of reading the same two folders.
    it("has each resource's folder as a TypeScript project's: less the server, plus the module of types, and each file the same text but for where a type is imported from", () =>
      inDirectory(async (directory) => {
        const { rust, twin } = await twins(directory, variant);

        await Promise.all(
          FOLDERS.map(async (folder) => {
            const web = await filesIn(join(rust.root, WEB_OUT, folder));
            const beside = await filesIn(join(twin.root, TWIN_OUT, folder));

            // What the TypeScript project has that this does not is its
            // server, whole; what this has that it does not is where the
            // types of those modules went.
            expect(beside.filter((file) => !web.includes(file))).toEqual(SERVER);
            expect(web.filter((file) => !beside.includes(file))).toEqual(["types.ts"]);
            // And there is a web side to speak of.
            expect(web.length).toBeGreaterThan(10);
          }),
        );

        const compared = await Promise.all(
          FOLDERS.map(async (folder) => {
            const shared = (await filesIn(join(rust.root, WEB_OUT, folder))).filter(
              // The module of types has no counterpart, and the index is of
              // another folder's contents: held to its own rule, below.
              (file) => file !== "types.ts" && file !== "index.ts",
            );

            return Promise.all(
              shared.map(async (file) => ({
                file: `${folder}/${file}`,
                web: parted((await rust.read(`${WEB_OUT}/${folder}/${file}`)) ?? ""),
                beside: parted((await twin.read(`${TWIN_OUT}/${folder}/${file}`)) ?? ""),
              })),
            );
          }),
        );
        const files = compared.flat();

        // Everything else, to the character: the same lines, in the same order.
        expect(files.filter(({ web, beside }) => web.rest !== beside.rest)).toEqual([]);
        // The statements that differ name the same types, in the same order,
        // from the one module of types where there were a repository and
        // handlers to name.
        expect(
          files
            .filter(({ web, beside }) => typesOf(web).join() !== typesOf(beside).join())
            .map(({ file }) => file),
        ).toEqual([]);
        expect(
          files
            .flatMap(({ web }) => web.taken.map((taken) => taken.from))
            .filter((from) => from !== "types"),
        ).toEqual([]);
        expect(
          files
            .flatMap(({ beside }) => beside.taken.map((taken) => taken.from))
            .filter((from) => from === "types"),
        ).toEqual([]);
        // There are such statements, or all of the above holds of nothing:
        // each client, each table and each list page's hook has one.
        expect(files.filter(({ web }) => web.taken.length > 0).map(({ file }) => file)).toEqual([
          "open-tasks/TaskListTable.tsx",
          "open-tasks/client.ts",
          "open-tasks/useTaskListPage.ts",
          "products/ProductListTable.tsx",
          "products/client.ts",
          "products/useProductListPage.ts",
        ]);

        // The index, which is of another folder's contents and so is held
        // to a rule of its own: the statements a TypeScript project's index
        // has for the same modules.
        await Promise.all(
          FOLDERS.map(async (folder) => {
            const web = exportsOf((await rust.read(`${WEB_OUT}/${folder}/index.ts`)) ?? "");
            const beside = exportsOf((await twin.read(`${TWIN_OUT}/${folder}/index.ts`)) ?? "");
            const texts = beside.map((statement) => statement.text);

            // Every statement but the one for the module of types is a
            // statement of the other index, as it is written there.
            expect(
              web.filter(({ from, text }) => from !== "types" && !texts.includes(text)),
            ).toEqual([]);
            // That one exports types the other index exports from its server.
            expect(
              web
                .filter(({ from }) => from === "types")
                .flatMap(({ text }) => namesIn(text))
                .filter(
                  (name) =>
                    !beside
                      .filter(({ from }) => from === "repository" || from === "handlers")
                      .flatMap(({ text }) => namesIn(text))
                      .includes(name),
                ),
            ).toEqual([]);
            // And what the other index has more is its server's modules.
            expect([
              ...new Set(
                beside
                  .filter(({ text }) => !web.some((statement) => statement.text === text))
                  .map(({ from }) => from),
              ),
            ]).toEqual([
              "repository",
              "handlers",
              "openapi",
              "example",
              "repository.postgres",
              "routes",
            ]);
          }),
        );
      }));
  },
);

// ---- Whether it compiles ------------------------------------------------------

/**
 * A project with everything the generated web side imports installed: React,
 * MUI, zustand and zod, and the compiler settings a front end of formation's
 * own is checked under. There is no Rust project with a front end of its own
 * to check in yet (that is the template this feature is waiting for), so the
 * files are compiled as if they were in this one.
 */
const EXAMPLE = fileURLToPath(new URL("../../../examples/golden-app-fullstack/", import.meta.url));

/** A file that is not on disk: its path relative to the example, and its text. */
type Unwritten = Readonly<{ path: string; content: string }>;

const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

/**
 * What the compiler says of files that exist only here, placed inside the
 * example, under the example's own `tsconfig.json`: each complaint as the
 * file it is about and what is wrong.
 *
 * The way `examples/golden-api/src/typechecking.ts` asks the same question
 * of generated routes, and for its reason: nothing is written, so a failed
 * run leaves nothing in a committed project to be typechecked ever after.
 * Complaints that are about no file are kept, where that helper drops them: a
 * library the settings name and the compiler cannot find is a check that
 * checked nothing.
 */
const complaintsOf = (files: readonly Unwritten[]): readonly string[] => {
  const settings = join(EXAMPLE, "tsconfig.json");
  const config = ts.readConfigFile(settings, ts.sys.readFile);
  // Told which file the settings are: the libraries they name (`types`) are
  // looked for from there, and otherwise from wherever the tests were started.
  const { options } = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    EXAMPLE,
    undefined,
    settings,
  );
  const texts = new Map(files.map((file) => [canonical(join(EXAMPLE, file.path)), file.content]));
  const folders = new Set(
    [...texts.keys()].flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join("/")),
    ),
  );
  const real = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...real,
    fileExists: (path) => texts.has(canonical(path)) || real.fileExists(path),
    readFile: (path) => texts.get(canonical(path)) ?? real.readFile(path),
    directoryExists: (path) =>
      folders.has(canonical(path)) || (real.directoryExists?.(path) ?? false),
    getSourceFile: (path, version, ...rest) => {
      const text = texts.get(canonical(path));

      return text === undefined
        ? real.getSourceFile(path, version, ...rest)
        : ts.createSourceFile(path, text, version, true);
    },
  };
  const program = ts.createProgram({
    rootNames: files.map((file) => join(EXAMPLE, file.path)),
    options,
    host,
  });

  return ts
    .getPreEmitDiagnostics(program)
    .map(
      (diagnostic) =>
        `${canonical(diagnostic.file?.fileName ?? "").replace(canonical(EXAMPLE), "")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
};

describe("a Rust project's web side and its module of pages, compiled together", () => {
  // A folder of the example that does not exist, so that nothing of the
  // example's own is beside these files to be imported by mistake.
  const AT = "unwritten-rust-project";

  /** The TypeScript a synced Rust project holds, as files of the example. */
  const unwritten = (synced: RunResult): readonly Unwritten[] =>
    synced.files
      .filter((file) => /\.tsx?$/.test(file.path))
      .map((file) => ({ path: `${AT}/${file.path}`, content: file.content }));

  /** Both halves' TypeScript for two resources, under rules that name roles: every reply a client has. */
  const generated = async (directory: string): Promise<readonly Unwritten[]> => {
    const project = await projectOf(directory, "rust", "rust-service", "oidc", (config) =>
      twoResources({ read: "anyone", write: ["maintainer"], delete: ["admin"] })(
        withWebSide()(config),
      ),
    );

    await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

    return unwritten(sound(await executeSync(run, project.root)));
  };

  it(
    "typechecks, under the settings formation's own front end is held to",
    () =>
      inDirectory(async (directory) => {
        const files = await generated(directory);

        // Two web sides and the module that mounts them, and nothing else:
        // no file of Rust, and none of the service's.
        expect(files.map((file) => file.path)).toEqual(
          expect.arrayContaining([
            `${AT}/${PAGES}`,
            `${AT}/${WEB_OUT}/open-tasks/TaskListPage.tsx`,
            `${AT}/${WEB_OUT}/products/client.ts`,
            `${AT}/${WEB_OUT}/products/types.ts`,
          ]),
        );
        expect(files).toHaveLength(36);
        expect(complaintsOf(files)).toEqual([]);

        // And the check is one that can fail, in the two ways that matter.
        // The module of pages one folder from where its imports were worked
        // out for: every resource it mounts is then somewhere else.
        const moved = files.map((file) =>
          file.path === `${AT}/${PAGES}` ? { ...file, path: `${AT}/web/src/pages.tsx` } : file,
        );

        expect(complaintsOf(moved).filter((line) => line.includes("Cannot find module"))).toEqual(
          expect.arrayContaining([
            expect.stringContaining("'../resources/open-tasks/TaskListPage'"),
            expect.stringContaining("'../resources/products/client'"),
          ]),
        );

        // A page handed what it does not take: the libraries' own types are
        // what it was checked against, and not `any` for want of them.
        const misused = [
          ...files,
          {
            path: `${AT}/web/src/probe.tsx`,
            content: [
              'import { ProductListPage } from "./resources/products/ProductListPage";',
              "",
              "export const probe = <ProductListPage client={42} />;",
              "",
            ].join("\n"),
          },
        ];

        expect([...new Set(complaintsOf(misused).map((line) => line.split(":")[0]))]).toEqual([
          `${AT}/web/src/probe.tsx`,
        ]);
      }),
    180_000,
  );
});

describe('a project whose config names what its pages keep answers in ("data")', () => {
  /** A TypeScript project asked to draw everything, with this under `web` as well, synced. */
  const syncedWith = async (
    more: Readonly<Record<string, unknown>>,
  ): Promise<Readonly<{ result: RunResult; written: readonly string[] }>> => {
    const found: Readonly<{ result: RunResult; written: readonly string[] }>[] = [];

    await inDirectory(async (directory) => {
      const twin = await projectOf(directory, "twin", "service", "none", (config) => ({
        ...config,
        server: { ...config.server, client: "fetch" },
        web: { ...TWIN_WEB, ...more },
      }));
      const result = await executeSync(run, twin.root);

      found.push({
        result,
        written: (await filesIn(join(twin.root, "src"))).filter((path) =>
          /queries\.ts$|data\.tsx$|pages\.tsx$/.test(path),
        ),
      });
    });

    const [only] = found;

    if (only === undefined) throw new Error("Nothing was synced.");

    return only;
  };

  const refusals = (result: RunResult): readonly (readonly [string, string, string])[] =>
    result.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error")
      .map((diagnostic) => [
        diagnostic.code,
        (diagnostic.path ?? []).join("."),
        diagnostic.message,
      ]);

  // TanStack Query is written, and what a project that names it is written
  // as is `project-data.test.ts`. What is still only on the roadmap is
  // refused as it was.
  it.each(["redux-toolkit"])(
    "refuses %s as on the roadmap and not built, at its own key, and writes nothing",
    async (library) => {
      const { result, written } = await syncedWith({ data: library });

      expect(result.ok).toBe(false);
      expect(result.problem).toBe("usage");
      // The registry's own sentence for a choice it has and nothing writes.
      expect(refusals(result)).toEqual([
        [
          "project/config-invalid",
          "web.data",
          `data library "${library}" is on the roadmap but not implemented yet.`,
        ],
      ]);
      expect(result.files).toEqual([]);
      // Not the pages either: a config that is refused is refused whole.
      expect(written).toEqual([]);
    },
  );

  it("refuses a name the registry does not have, and says which it does", async () => {
    const { result, written } = await syncedWith({ data: "swr" });

    expect(refusals(result)).toEqual([
      [
        "project/config-invalid",
        "web.data",
        'Unknown data library "swr". Known: tanstack-query, redux-toolkit.',
      ],
    ]);
    expect(written).toEqual([]);
  });

  it("says only that the library cannot be had, where the project lacks what one needs as well", async () => {
    // No module for a cache to be beside. Said of a library that could be
    // had, that is advice; of one that cannot, it is noise. Left out of the
    // config by being `undefined`, which is not written down.
    const { result } = await syncedWith({ data: "redux-toolkit", app: undefined });

    expect(refusals(result).map(([, path]) => path)).toEqual(["web.data"]);
  });

  it("writes no cache module and says the same stack with no such key", async () => {
    const { result, written } = await syncedWith({});

    expect(result.ok).toBe(true);
    expect(result.stack).toBe("1 resource, hono + postgres, zustand + mui + page");
    expect(written).toEqual(["web/pages.tsx"]);
  });

  // That a project which names no `data` is written as it always was is a
  // promise about text, and the test above reads none. This one does, of the
  // three files the key reaches: the module of pages and each page's hook.
  // `examples/golden` holds an app of three resources that was synced before
  // there was such a key, committed, and the same config synced now has to
  // come to those files. They are one text under every kit and form library
  // that example is written for, so one of its targets says it of all six.
  // A fourth resource came after the key (a proposal, for its state and its
  // moves): the config names its schema, so it is copied with the three, and
  // its two hooks are compared as theirs are.
  //
  // What it does not hold: a module of pages for a project of another shape
  // (no sign-in, a Rust service). Recreating the app examples holds those.
  it("writes the module of pages and each page's hook as examples/golden holds them, byte for byte, with no such key", async () => {
    const repository = fileURLToPath(new URL("../../../", import.meta.url));
    const golden = join(repository, "examples/golden");
    // Where that example keeps the app, so that its config finds its schemas
    // by the path it names them by.
    const app = "src/generated/zustand-mui9/app";
    const schemas = ["topic", "decision", "estimate", "proposal"];
    const reached = [
      "web/pages.tsx",
      ...[
        ["topics", "Topic"],
        ["decisions", "Decision"],
        ["estimates", "Estimate"],
        ["proposals", "Proposal"],
      ].flatMap(([folder, name]) => [
        `resources/${folder}/use${name}ListPage.ts`,
        `resources/${folder}/use${name}DetailsPage.ts`,
      ]),
    ];

    await inDirectory(async (directory) => {
      const root = join(directory, app);

      await mkdir(root, { recursive: true });
      await mkdir(join(directory, "schemas"));
      // How the repository formats, above the project as it is above the
      // example.
      await copyFile(join(repository, ".prettierrc.json"), join(directory, ".prettierrc.json"));
      await Promise.all(
        schemas.map((name) =>
          copyFile(
            join(golden, "schemas", `${name}.json`),
            join(directory, "schemas", `${name}.json`),
          ),
        ),
      );
      await copyFile(
        join(golden, app, "formation.config.json"),
        join(root, "formation.config.json"),
      );

      const result = sound(await executeSync({ ...run, force: true }, root));

      // Nothing a cache would be: the files compared are all of what the
      // key could have changed.
      expect(paths(result).filter((path) => /queries\.ts$|data\.tsx$/.test(path))).toEqual([]);

      const pairs = await Promise.all(
        reached.map(async (file) => ({
          file,
          now: await readFile(join(root, file), "utf8"),
          held: await readFile(join(golden, app, file), "utf8"),
        })),
      );

      pairs.forEach(({ file, now, held }) =>
        expect({ file, text: now }).toEqual({ file, text: held }),
      );
    });
  });
});
