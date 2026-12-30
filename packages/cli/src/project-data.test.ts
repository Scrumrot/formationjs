import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { DATA_NEEDS } from "./data.js";
import { executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";

// What a project is written as when its pages keep what they are answered in
// one cache: `data` under `web`, as `tanstack-query`. The other library the
// registry names is on its roadmap, and that a config which names it is
// refused is `project-web.test.ts` and the end of this file.
//
// What the written modules do when they are run against the library is
// `examples/golden/src/data-layer.test.tsx`. Here it is what a project is
// written, what it is told, and that the text fits the library's own types.

type Config = Readonly<{
  server: Readonly<Record<string, unknown>>;
  web?: Readonly<Record<string, unknown>>;
  resources: readonly Readonly<Record<string, unknown>>[];
}>;

type Project = Readonly<{
  read: (path: string) => Promise<string | undefined>;
  /** A file of the project's own, written over. */
  write: (path: string, text: string) => Promise<void>;
  /** The project's config with this under `web`, written back, and the project synced. */
  synced: (
    web: Readonly<Record<string, unknown>>,
    resources?: (entries: Config["resources"]) => Config["resources"],
  ) => Promise<RunResult>;
}>;

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

const run = { force: false, dryRun: false };

const PAGES = "src/web/pages.tsx";
const DATA = "src/web/data.tsx";
const FOLDER = "src/resources/tasks";
const QUERIES = `${FOLDER}/queries.ts`;
const LIST_HOOK = `${FOLDER}/useTaskListPage.ts`;
const RECORD_HOOK = `${FOLDER}/useTaskDetailsPage.ts`;
const LIST = `${FOLDER}/TaskListPage.tsx`;
const TABLE = `${FOLDER}/TaskListTable.tsx`;

/** How often a table's markup has a button that calls one of the three a row is acted on by. */
const rowButtons = (table: string): number =>
  [...table.matchAll(/onClick=\{\(\) => on(?:View|Edit|Remove)\(row\)\}/g)].length;

/** Everything a project can be asked to draw, and the module that lists the pages. */
const DRAWN = { state: "zustand", ui: "mui", list: "page", app: PAGES } as const;
const CACHED = { ...DRAWN, data: "tanstack-query" } as const;

/** A TypeScript service, created from the template: one resource, open routes. A new one for each test. */
const inProject = async (body: (project: Project) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-data-"));
  const root = join(directory, "app");
  const path = join(root, "formation.config.json");

  try {
    // How the repository formats, above the project as it is above every
    // example.
    await copyFile(join(REPOSITORY, ".prettierrc.json"), join(directory, ".prettierrc.json"));

    const created = await executeCreate(
      "app",
      { ...run, cli: "^0.0.0", template: "service", auth: "none" },
      directory,
    );

    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

    await body({
      read: (file) => readFile(join(root, file), "utf8").catch(() => undefined),
      write: (file, text) => writeFile(join(root, file), text, "utf8"),
      synced: async (web, resources = (same) => same) => {
        const config = JSON.parse(await readFile(path, "utf8")) as Config;

        await writeFile(
          path,
          JSON.stringify(
            {
              ...config,
              server: { ...config.server, client: "fetch" },
              web,
              resources: resources(config.resources),
            },
            null,
            2,
          ),
          "utf8",
        );

        return executeSync(run, root);
      },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/** A run that has to have worked for the test to mean anything, or why it did not. */
const sound = (result: RunResult): RunResult => {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));

  return result;
};

const withStatus = (result: RunResult, status: string): readonly string[] =>
  result.files.filter((file) => file.status === status).map((file) => file.path);

const written = (result: RunResult, path: string): string =>
  result.files.find((file) => file.path === path)?.content ?? "";

const refusals = (result: RunResult): readonly (readonly [string, string, string])[] =>
  result.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join("."), diagnostic.message]);

// ---- Whether it compiles ------------------------------------------------------

/**
 * A project with everything a generated web side imports installed, the
 * library a cache is among them: `examples/golden`, under the settings its
 * own generated trees are held to, which are the ones a created app has and
 * no laxer. The files of a synced project are compiled as if they were in
 * it, from memory, as `project-look.test-kit.ts` compiles a layout.
 *
 * That example holds its own trees with a cache to the same types. What is
 * asked here besides is a project of another shape: one whose routes are
 * open, so that nothing in its modules is there for a caller the routes do
 * not know.
 */
const EXAMPLE = join(REPOSITORY, "examples/golden/");
const SETTINGS = "tsconfig.base.json";
const AT = "unwritten-data";

const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

const complaintsOf = (
  files: readonly Readonly<{ path: string; content: string }>[],
): readonly string[] => {
  const settings = join(EXAMPLE, SETTINGS);
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(settings, ts.sys.readFile).config,
    ts.sys,
    EXAMPLE,
    undefined,
    settings,
  );
  const texts = new Map(
    files.map((file) => [canonical(join(EXAMPLE, AT, file.path)), file.content]),
  );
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

  return ts
    .getPreEmitDiagnostics(
      ts.createProgram({
        rootNames: files.map((file) => join(EXAMPLE, AT, file.path)),
        options,
        host,
      }),
    )
    .map(
      (diagnostic) =>
        `${canonical(diagnostic.file?.fileName ?? "").replace(canonical(join(EXAMPLE, AT)), "")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
};

/** The TypeScript a browser is sent, of what a run wrote. */
const forBrowser = (result: RunResult): readonly Readonly<{ path: string; content: string }>[] =>
  result.files.filter(
    (file) =>
      /\.tsx?$/.test(file.path) &&
      (file.path.startsWith("src/resources/") || file.path.startsWith("src/web/")),
  );

// ---- Written -------------------------------------------------------------------

describe("a project whose pages keep what they are answered in one cache", () => {
  // `examples/golden` has a stream through a cache where callers are known. Here the
  // routes are open, so nothing in its modules is there for a caller they do not know.
  it(
    "typechecks with a stream in it, which asks and writes through the cache",
    () =>
      inProject(async ({ synced, write }) => {
        const id = { type: "string", format: "uuid", readOnly: true };

        await write(
          "schemas/reply.json",
          JSON.stringify({
            title: "Reply",
            type: "object",
            required: ["id", "taskId", "body", "createdAt"],
            properties: {
              id,
              taskId: { type: "string", format: "uuid", "x-formation-references": "Task" },
              body: { type: "string" },
              createdAt: { type: "string", format: "date-time", readOnly: true },
            },
          }),
        );

        const result = sound(
          await synced(CACHED, ([task, ...others]) => [
            {
              ...task,
              layout: { under: [{ list: "replies", by: "taskId", as: "stream" }] },
            },
            ...others,
            { schema: "schemas/reply.json", follow: true },
          ]),
        );
        const hook = written(result, "src/resources/replies/useReplyStream.ts");

        expect(hook).toContain("useReplyHeard(client)");
        expect(hook).toContain("useReplyWrites(client)");
        expect(complaintsOf(forBrowser(result))).toEqual([]);
      }),
    120_000,
  );

  it(
    "is written with the cache's module beside the pages and a module of queries in each resource, and nothing else is different",
    () =>
      inProject(async ({ synced, read }) => {
        const without = sound(await synced(DRAWN));
        const cached = sound(await synced(CACHED));

        expect(cached.stack).toBe(
          "1 resource, hono + postgres, zustand + mui + page + tanstack-query",
        );
        // The two new modules, the two hooks and the module of pages. Of the
        // markup, the list's page and its table alone, for one prop: whether
        // the rows are what the cache held. No client and no route is
        // written again.
        expect([...withStatus(cached, "written")].sort()).toEqual([
          LIST,
          TABLE,
          QUERIES,
          RECORD_HOOK,
          LIST_HOOK,
          DATA,
          PAGES,
        ]);
        // While the rows are what the cache held, every button that acts on
        // one is disabled, and there is no other difference in the two files.
        const [table, plain] = [cached, without].map((run) => written(run, TABLE));

        expect(rowButtons(table ?? "")).toBe(3);
        expect((table ?? "").split("disabled={held}")).toHaveLength(4);
        expect(table).toContain("  held = false,\n");
        expect(plain).not.toMatch(/\bheld\b|disabled/);
        expect(rowButtons(plain ?? "")).toBe(3);
        expect(written(cached, LIST)).toContain("held={page.held}");
        expect(written(without, LIST)).not.toMatch(/\bheld\b/);
        expect(written(cached, LIST).replace(/\n\s*held=\{page\.held\}/, "")).toBe(
          written(without, LIST),
        );
        expect(without.files.map((file) => file.path)).not.toContain(QUERIES);
        expect(without.files.map((file) => file.path)).not.toContain(DATA);
        expect(withStatus(cached, "removed")).toEqual([]);

        expect(await read(DATA)).toContain('import type { Api, Viewer } from "./pages";');
        // The provider alone: no page here shows another resource's records,
        // so none is handed a client that reads through the cache.
        expect(written(cached, PAGES)).toContain('import { DataProvider } from "./data";');
        expect(written(cached, PAGES)).toContain("<DataProvider api={api} viewer={viewer}>");
        expect(written(cached, LIST_HOOK)).toContain(
          'import { useTaskList, useTaskWrites, useTaskReads } from "./queries";',
        );
        expect(written(cached, RECORD_HOOK)).toContain(
          'import { useTaskRecord } from "./queries";',
        );
        // Under the resource's URL segment, which is what its answers are
        // kept by, and telling the cache of every method of this client
        // that writes.
        expect(written(cached, QUERIES)).toContain('[...EVERY, "tasks", "list", question]');
        expect(
          [...written(cached, QUERIES).matchAll(/telling\(cache, client\.(\w+)\)/g)].map(
            ([, method]) => method,
          ),
        ).toEqual(["create", "createFromCsv", "update", "revise", "remove"]);
        // Generated, and said to be: each has the header a generated file has.
        [DATA, QUERIES].forEach((path) =>
          expect(written(cached, path).split("\n")[0]).toBe(written(without, PAGES).split("\n")[0]),
        );
      }),
    120_000,
  );

  it(
    "disables what acts on a held row in the other kit's table too",
    () =>
      inProject(async ({ synced }) => {
        const other = written(sound(await synced({ ...CACHED, ui: "shadcn" })), TABLE);

        expect(rowButtons(other)).toBe(3);
        expect(other.split("disabled={held}")).toHaveLength(4);
        expect(other).toContain("  held = false,\n");
      }),
    120_000,
  );

  it(
    "finds nothing to do the second time, and is what it was once the key is taken out again",
    () =>
      inProject(async ({ synced, read }) => {
        sound(await synced(DRAWN));

        const drawn = [PAGES, LIST_HOOK, RECORD_HOOK, LIST, TABLE];
        const before = await Promise.all(drawn.map(read));

        sound(await synced(CACHED));

        const again = sound(await synced(CACHED));

        expect(again.files.filter((file) => file.status !== "unchanged")).toEqual([]);

        const back = sound(await synced(DRAWN));

        // Both modules go, since nothing in the config asks for them now.
        expect([...withStatus(back, "removed")].sort()).toEqual([QUERIES, DATA]);
        expect(await read(DATA)).toBeUndefined();
        expect(await read(QUERIES)).toBeUndefined();
        expect(await Promise.all(drawn.map(read))).toEqual(before);
      }),
    120_000,
  );

  it(
    "typechecks, under the settings a created app has, against the library itself",
    () =>
      inProject(async ({ synced }) => {
        const files = forBrowser(sound(await synced(CACHED)));

        expect(files.map((file) => file.path)).toEqual(
          expect.arrayContaining([DATA, QUERIES, PAGES, LIST_HOOK, RECORD_HOOK]),
        );
        expect(complaintsOf(files)).toEqual([]);

        // And the check is one that can fail: a page's hook that asked the
        // cache for a list with what a record is asked for by.
        const misused = files.map((file) =>
          file.path === LIST_HOOK
            ? {
                ...file,
                content: file.content.replace(
                  "const listed = useTaskList(client, {",
                  "const listed = useTaskList(client, 7 as unknown as string) ?? useTaskList(client, {",
                ),
              }
            : file,
        );

        expect(misused).not.toEqual(files);
        expect(
          complaintsOf(misused).filter((line) => line.includes("usetasklistpage.ts")),
        ).not.toEqual([]);
      }),
    180_000,
  );
});

// ---- The package --------------------------------------------------------------

describe("the package a project's pages then import", () => {
  const MANIFEST = "package.json";
  const told = (result: RunResult): readonly string[] =>
    result.diagnostics
      .filter(({ code }) => code === "project/data-uninstalled")
      .map(({ severity, source, message }) => `${severity} ${source}: ${message}`);
  const listing = async (
    root: (file: string) => Promise<string | undefined>,
    write: (text: string) => Promise<void>,
    list: string,
    packages: Readonly<Record<string, string>>,
  ): Promise<void> => {
    const manifest = JSON.parse((await root(MANIFEST)) ?? "{}") as Readonly<
      Record<string, Readonly<Record<string, string>> | undefined>
    >;

    await write(
      JSON.stringify({ ...manifest, [list]: { ...manifest[list], ...packages } }, null, 2),
    );
  };

  it(
    "is told on every run until the project's manifest lists it, and never where there is no cache",
    () =>
      inProject(async ({ synced, read, write }) => {
        expect(told(sound(await synced(DRAWN)))).toEqual([]);

        const first = told(sound(await synced(CACHED)));

        // A warning: the run wrote everything, and the project does not
        // build until the package is there.
        expect(first).toHaveLength(1);
        expect(first[0]).toMatch(
          /^warning package\.json: .*does not list it.* npm install @tanstack\/react-query@\^5\.108\.9$/,
        );
        // Again on a run that has nothing else to do.
        expect(told(sound(await synced(CACHED)))).toEqual(first);

        // A front end that is bundled keeps React among its development
        // packages, and the library goes beside it.
        await listing(read, (text) => write(MANIFEST, text), "devDependencies", {
          react: "^19.0.0",
        });
        expect(told(sound(await synced(CACHED)))[0]).toMatch(
          /npm install --save-dev @tanstack\/react-query@\^5\.108\.9$/,
        );

        await listing(read, (text) => write(MANIFEST, text), "devDependencies", {
          "@tanstack/react-query": "^5.108.9",
        });
        expect(told(sound(await synced(CACHED)))).toEqual([]);
      }),
    180_000,
  );

  // The range is the one generated code is compiled and run against, and the
  // one `pnpm check:advisories` is able to look up, for as long as it is this.
  it("is asked for at the range examples/golden holds it at", async () => {
    const { dependencies = {} } = JSON.parse(
      await readFile(join(REPOSITORY, "examples/golden/package.json"), "utf8"),
    ) as Readonly<{ dependencies?: Readonly<Record<string, string>> }>;

    expect(DATA_NEEDS["tanstack-query"]).not.toEqual([]);
    DATA_NEEDS["tanstack-query"].forEach((need) =>
      expect([need.name, need.range]).toEqual([need.name, dependencies[need.name]]),
    );
  });
});

// ---- Refused -------------------------------------------------------------------

describe("a cache that cannot be written, though its library can be had", () => {
  const refused = async (
    web: Readonly<Record<string, unknown>>,
  ): Promise<readonly (readonly [string, string, string])[]> => {
    const found: (readonly [string, string, string])[] = [];

    await inProject(async ({ synced, read }) => {
      const result = await synced(web);

      expect(result.ok).toBe(false);
      expect(result.files).toEqual([]);
      expect(await read(DATA)).toBeUndefined();
      expect(await read(QUERIES)).toBeUndefined();
      found.push(...refusals(result));
    });

    return found;
  };

  it("is refused where no pages are written for anything to read through it", async () => {
    expect(
      await refused({ state: "zustand", ui: "mui", list: "table", data: "tanstack-query" }),
    ).toEqual(
      expect.arrayContaining([
        [
          "project/config-invalid",
          "web.data",
          '"data" is what the generated pages read through, and no pages are written: set "list" to "page" as well, or leave "data" out.',
        ],
      ]),
    );
  });

  it("is refused where there is no module of pages for its own to be beside", async () => {
    expect(
      await refused({ state: "zustand", ui: "mui", list: "page", data: "tanstack-query" }),
    ).toEqual([
      [
        "project/config-invalid",
        "web.data",
        '"data" keeps one cache for each caller in a module beside the one "app" names (data.tsx), and this project has no "app" under "web": set "app" as well, or leave "data" out.',
      ],
    ]);
  });

  it("is refused where the module of pages is itself named data", async () => {
    // In a sentence of its own, which says what to rename. Without it the
    // two would still be refused, as any two files at one path are, in words
    // that name neither as the one to move.
    expect(await refused({ ...CACHED, app: "src/web/data.tsx" })).toEqual([
      [
        "project/config-invalid",
        "web.app",
        '"app" is "src/web/data.tsx", and the cache\'s module is written beside it as data.tsx: the two would be one file. Give the module of pages another name, such as "pages.tsx".',
      ],
    ]);
  });

  it("still refuses a library that is only on the roadmap, in the registry's own words", async () => {
    expect(await refused({ ...DRAWN, data: "redux-toolkit" })).toEqual([
      [
        "project/config-invalid",
        "web.data",
        'data library "redux-toolkit" is on the roadmap but not implemented yet.',
      ],
    ]);
  });
});
