import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";

// What a project is written as when its pages keep what they are answered in
// one cache: `data` under `web`.
//
// No project can ask for that yet. Both libraries the registry names are on
// its roadmap, and stay there until the owner has said yes to the package one
// needs: that a config which names one is refused is `project-web.test.ts`.
// Everything behind the refusal is built, though, and is held here, so that
// the day a name is let through is a day nothing else has to be found out.
//
// So the registry is stood in for, in one answer and no more: it says
// `tanstack-query` can be had. Every other question it is asked here is
// answered by the registry itself.
vi.mock("@formationjs/registry", async (original) => {
  const registry = await original<typeof import("@formationjs/registry")>();

  return {
    ...registry,
    resolveData: (value: string) =>
      value === "tanstack-query"
        ? ({ kind: "valid", library: value } as const)
        : registry.resolveData(value),
  };
});

type Config = Readonly<{
  server: Readonly<Record<string, unknown>>;
  web?: Readonly<Record<string, unknown>>;
  resources: readonly Readonly<Record<string, unknown>>[];
}>;

type Project = Readonly<{
  read: (path: string) => Promise<string | undefined>;
  /** The project's config with this under `web`, written back, and the project synced. */
  synced: (web: Readonly<Record<string, unknown>>) => Promise<RunResult>;
}>;

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

const run = { force: false, dryRun: false };

const PAGES = "src/web/pages.tsx";
const DATA = "src/web/data.tsx";
const FOLDER = "src/resources/tasks";
const QUERIES = `${FOLDER}/queries.ts`;
const LIST_HOOK = `${FOLDER}/useTaskListPage.ts`;
const RECORD_HOOK = `${FOLDER}/useTaskDetailsPage.ts`;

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
      synced: async (web) => {
        const config = JSON.parse(await readFile(path, "utf8")) as Config;

        await writeFile(
          path,
          JSON.stringify(
            { ...config, server: { ...config.server, client: "fetch" }, web },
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
 * A project with everything a generated web side imports installed, but for
 * the library a cache is: that is installed nowhere, and is not until its
 * package has been approved. The files of a synced project are compiled as if
 * they were in it, from memory, as `project-look.test-kit.ts` compiles a layout.
 */
const EXAMPLE = join(REPOSITORY, "examples/golden-app-fullstack/");
const AT = "unwritten-data";

/**
 * The library, as far as the two generated modules use it: what each thing
 * they import takes and hands back, written from the library's own
 * declarations (5.90). It is what stands where the package will be, so that
 * everything else is checked: that the pages' hooks fit the modules they read
 * through, and that nothing is imported and left unused.
 *
 * It is not the library. Whether the modules fit the library's real types is
 * asked of the package itself once it is installed, and this goes then.
 */
const LIBRARY = `import type { ReactElement, ReactNode } from "react";

export declare const skipToken: unique symbol;
export type QueryKey = readonly unknown[];
type Filters = Readonly<{ queryKey?: QueryKey }>;
type Cache = Readonly<{
  clear: () => void;
  cancelQueries: (filters?: Filters) => Promise<void>;
  invalidateQueries: (filters?: Filters) => Promise<void>;
}>;
export declare const QueryClient: new () => Cache;
export type QueryClient = Cache;
export declare const QueryClientProvider: (
  props: Readonly<{ client: QueryClient; children?: ReactNode }>,
) => ReactElement;
export declare const useQueryClient: () => QueryClient;
export declare const useQuery: <Data>(
  options: Readonly<{
    queryKey: QueryKey;
    queryFn: (() => Promise<Data>) | typeof skipToken;
    staleTime?: number;
    gcTime?: number;
    retry?: boolean | number;
    refetchOnWindowFocus?: boolean;
    refetchOnReconnect?: boolean;
    networkMode?: "online" | "always" | "offlineFirst";
    structuralSharing?: boolean;
  }>,
) => Readonly<{
  data: Data | undefined;
  isFetching: boolean;
  refetch: (options?: Readonly<{ cancelRefetch?: boolean }>) => Promise<unknown>;
}>;
`;

const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

const complaintsOf = (
  files: readonly Readonly<{ path: string; content: string }>[],
): readonly string[] => {
  const settings = join(EXAMPLE, "tsconfig.json");
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(settings, ts.sys.readFile).config,
    ts.sys,
    EXAMPLE,
    undefined,
    settings,
  );
  const texts = new Map(
    [...files, { path: "node_modules/@tanstack/react-query/index.d.ts", content: LIBRARY }].map(
      (file) => [canonical(join(EXAMPLE, AT, file.path)), file.content],
    ),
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
  it(
    "is written with the cache's module beside the pages and a module of queries in each resource, and nothing else is different",
    () =>
      inProject(async ({ synced, read }) => {
        const without = sound(await synced(DRAWN));
        const cached = sound(await synced(CACHED));

        expect(cached.stack).toBe(
          "1 resource, hono + postgres, zustand + mui + page + tanstack-query",
        );
        // The two new modules, the two hooks and the module of pages: no file
        // of markup, no client and no route is written again.
        expect([...withStatus(cached, "written")].sort()).toEqual([
          QUERIES,
          RECORD_HOOK,
          LIST_HOOK,
          DATA,
          PAGES,
        ]);
        expect(without.files.map((file) => file.path)).not.toContain(QUERIES);
        expect(without.files.map((file) => file.path)).not.toContain(DATA);
        expect(withStatus(cached, "removed")).toEqual([]);

        expect(await read(DATA)).toContain('import type { Api, Viewer } from "./pages";');
        expect(written(cached, PAGES)).toContain('import { DataProvider } from "./data";');
        expect(written(cached, PAGES)).toContain("<DataProvider api={api} viewer={viewer}>");
        expect(written(cached, LIST_HOOK)).toContain(
          'import { useTaskList, useTaskWrites } from "./queries";',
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
    "finds nothing to do the second time, and is what it was once the key is taken out again",
    () =>
      inProject(async ({ synced, read }) => {
        sound(await synced(DRAWN));

        const before = await Promise.all([PAGES, LIST_HOOK, RECORD_HOOK].map(read));

        sound(await synced(CACHED));

        const again = sound(await synced(CACHED));

        expect(again.files.filter((file) => file.status !== "unchanged")).toEqual([]);

        const back = sound(await synced(DRAWN));

        // Both modules go, since nothing in the config asks for them now.
        expect([...withStatus(back, "removed")].sort()).toEqual([QUERIES, DATA]);
        expect(await read(DATA)).toBeUndefined();
        expect(await read(QUERIES)).toBeUndefined();
        expect(await Promise.all([PAGES, LIST_HOOK, RECORD_HOOK].map(read))).toEqual(before);
      }),
    120_000,
  );

  it(
    "typechecks, under the settings a created app has, against what the two modules ask of the library",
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
