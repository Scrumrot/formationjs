import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { Project } from "./project.test-kit.js";
import { create, errors, fixture, inDirectory, inProject, paths, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// The module that lists a project's pages, and what a project writes for a
// list that is followed.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("the module that lists a project's pages", () => {
  type Config = Readonly<{
    server: Readonly<Record<string, unknown>>;
    web?: Readonly<Record<string, unknown>>;
    resources: readonly Readonly<Record<string, unknown>>[];
  }>;

  const PAGES = "src/web/pages.tsx";
  const WEB = { state: "zustand", ui: "mui", list: "page", app: PAGES };

  /** The project's config, changed and written back. */
  const reconfigured = async (
    project: Project,
    change: (config: Config) => Config,
  ): Promise<void> => {
    const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Config;

    await writeFile(
      join(project.root, "formation.config.json"),
      JSON.stringify(change(config)),
      "utf8",
    );
  };

  const withWeb =
    (web: Readonly<Record<string, unknown>>) =>
    (config: Config): Config => ({ ...config, web });

  const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
    errors(result).map((diagnostic) => [(diagnostic.path ?? []).join("."), diagnostic.message]);

  it("is written where the config says, with a page for each resource, in the config's order", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb(WEB));
      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        project.root,
      );
      const pages = (await project.read(PAGES)) ?? "";

      expect(added.ok).toBe(true);
      expect(paths(added)).toContain(PAGES);
      // From where the module is to where each resource is.
      expect(pages).toContain('import { TaskListPage } from "../resources/tasks/TaskListPage";');
      expect(pages).toContain(
        'import { createProductClient } from "../resources/products/client";',
      );
      expect(pages.indexOf('path: "/tasks"')).toBeLessThan(pages.indexOf('path: "/products"'));
      expect(pages.indexOf('path: "/tasks"')).toBeGreaterThan(-1);
    }));

  it("leaves out a resource that has no page", () =>
    inProject(async (project) => {
      await reconfigured(project, (config) => ({
        ...withWeb(WEB)(config),
        // Nothing to list, so no page of it was written to mount.
        resources: config.resources.map((entry) => ({ ...entry, operations: ["create", "read"] })),
      }));

      const synced = await executeSync(run, project.root);
      const pages = (await project.read(PAGES)) ?? "";

      expect(synced.ok).toBe(true);
      expect(pages).toContain("export const pages: readonly AppPage[] = [];");
      expect(pages).not.toContain("TaskListPage");
    }));

  it("holds each page's rules as the routes hold them, in a project that asks who is calling", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const project: Project = {
        root,
        read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      };

      await executeCreate("app", { ...create, auth: "oidc" }, directory);
      await reconfigured(project, (config) => ({
        ...withWeb(WEB)(config),
        resources: config.resources.map((entry) => ({
          ...entry,
          // `read` stands for `list`, and `write` for the three that change a
          // record, unless one of them says otherwise: `delete` does.
          access: { read: "anyone", write: ["maintainer"], delete: ["admin"] },
        })),
      }));

      const synced = await executeSync(run, root);
      const pages = ((await project.read(PAGES)) ?? "").replace(/\s+/g, " ");

      expect(synced.ok).toBe(true);
      expect(pages).toContain('export const authentication: string | undefined = "oidc";');
      expect(pages).toContain(
        'const TASK_OPEN_TO = { list: "anyone", read: "anyone", create: ["maintainer"], update: ["maintainer"], delete: ["admin"], } as const',
      );
      // A record's page is shown by the rule for reading one, and a list's by
      // the rule for listing: the config's `read` stands for both here.
      expect(pages).toContain(
        "record: { shownTo: (viewer) => allows(viewer, TASK_OPEN_TO.read), Page: TaskRecordPage, },",
      );
      // The same four the routes were generated with.
      expect(await project.read("src/app.ts")).toContain('delete: ["admin"]');
    }));

  // A run removes what the last one generated from the config and this one
  // does not, wherever that is. It used to remove only where this run's
  // config pointed, and a module whose key was gone was nowhere it pointed:
  // it was left, and after the next change that took the pages away as well
  // it was a module importing files that were not there.
  it("is removed when its key is taken out of the config, and the folder it was in is left", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);
      await writeFile(join(project.root, "src/web/App.tsx"), "export {};\n", "utf8");
      await reconfigured(project, withWeb({ state: "zustand", ui: "mui", list: "page" }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.files.filter((file) => file.path === PAGES)).toMatchObject([
        { status: "removed" },
      ]);
      expect(await project.read(PAGES)).toBeUndefined();
      // The pages themselves were still asked for.
      expect(await project.read("src/resources/tasks/TaskListPage.tsx")).toBeDefined();
      // And what the project keeps beside the module is not formation's.
      expect(await readdir(join(project.root, "src/web"))).toEqual(["App.tsx"]);
    }));

  it("is left with the app module, under one message, where the record was written before either was noted", () =>
    inProject(async (project) => {
      const manifestPath = join(project.root, ".formation/manifest.json");

      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);

      const { named: _named, ...earlier } = JSON.parse(
        await readFile(manifestPath, "utf8"),
      ) as Record<string, unknown>;

      await writeFile(manifestPath, JSON.stringify(earlier), "utf8");
      // Both keys taken out in the one edit.
      await reconfigured(project, (config) => {
        const { app: _app, ...server } = config.server;

        return { ...withWeb({ state: "zustand", ui: "mui", list: "page" })(config), server };
      });

      const synced = await executeSync(run, project.root);
      const said = synced.diagnostics.filter(
        (diagnostic) => diagnostic.code === "run/left-in-place",
      );

      // Such a record cannot say which file was which module, so none is
      // said to be the one "app" under "server" named, and none is removed.
      expect(synced.ok).toBe(true);
      expect(said).toHaveLength(1);
      expect(said[0]).toMatchObject({ severity: "warning" });
      expect(said[0]?.message).toContain(
        `formation no longer generates 3 files that this run leaves where they are: src/app.ts, ${PAGES}, src/web/resource-map.tsx. `,
      );
      expect(said[0]?.message).not.toContain("was taken out of");
      expect(await project.read("src/app.ts")).toBeDefined();
      expect(await project.read(PAGES)).toBeDefined();
      expect(
        (await executeSync(run, project.root)).diagnostics.filter(
          (diagnostic) => diagnostic.code === "run/left-in-place",
        ),
      ).toEqual([]);
    }));

  it("is removed with the pages when the config stops asking for pages, and not left importing them", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);
      await reconfigured(project, withWeb({ state: "zustand", ui: "mui", list: "table" }));

      const synced = await executeSync(run, project.root);
      const gone = synced.files
        .filter((file) => file.status === "removed")
        .map((file) => file.path);

      expect(synced.ok).toBe(true);
      expect(gone).toEqual(expect.arrayContaining([PAGES, "src/resources/tasks/TaskListPage.tsx"]));
      expect(await project.read(PAGES)).toBeUndefined();
      expect(await project.read("src/resources/tasks/TaskListTable.tsx")).toBeDefined();
    }));

  it("is removed with everything the section wrote when the section is taken out", () =>
    inProject(async (project) => {
      await executeSync(run, project.root);

      const before = await readdir(join(project.root, "src/resources/tasks"));

      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);
      await reconfigured(project, ({ web: _web, ...config }) => config);

      const synced = await executeSync(run, project.root);
      const gone = synced.files
        .filter((file) => file.status === "removed")
        .map((file) => file.path);

      // The files beside the routes went, as they always did, and the module
      // that imported them stayed. Now it goes with them.
      expect(synced.ok).toBe(true);
      expect(gone).toEqual(
        expect.arrayContaining([
          PAGES,
          "src/resources/tasks/TaskListPage.tsx",
          "src/resources/tasks/TaskForm/TaskForm.tsx",
        ]),
      );
      expect(await project.read(PAGES)).toBeUndefined();
      // The folder is what it was before a web side was asked for.
      expect(await readdir(join(project.root, "src/resources/tasks"))).toEqual(before);
      expect(
        (await executeSync(run, project.root)).files.every((file) => file.status === "unchanged"),
      ).toBe(true);
    }));

  it("is refused at the path of a page, where it would be written over one", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/resources/tasks/TaskListPage.tsx" }));

      const synced = await executeSync(run, project.root);

      expect(refusals(synced)).toEqual([
        [
          "web.app",
          'Two things would be written to "src/resources/tasks/TaskListPage.tsx": "Task"\'s TaskListPage.tsx ("out" under "server"), and the module that lists every resource\'s page ("app" under "web"). A run writes one file to a path, so the second would replace the first, and every later run would find there what it last wrote and report nothing changed. Give "app" under "web" a path nothing else is written to.',
        ],
      ]);
      expect(await project.read("src/resources/tasks/TaskListPage.tsx")).toBeUndefined();
    }));

  it("is refused at a path that differs from a page's only in case, whatever disk this is", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/resources/tasks/tasklistpage.tsx" }));

      const synced = await executeSync(run, project.root);

      // Two files where the image is built, and one on a Windows disk and
      // most macOS ones, where the second was written over the first.
      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain(
        'paths that differ only in case, "src/resources/tasks/TaskListPage.tsx" and "src/resources/tasks/tasklistpage.tsx"',
      );
      expect(await project.read("src/resources/tasks/TaskListPage.tsx")).toBeUndefined();
    }));

  it("imports from the folder it is in by a path that is one, when it is put beside a resource's pages", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/resources/tasks/pages.tsx" }));

      const synced = await executeSync(run, project.root);
      const pages = (await project.read("src/resources/tasks/pages.tsx")) ?? "";

      // With no path between the two there was nothing before the slash.
      expect(synced.ok).toBe(true);
      expect(pages).toContain('from "./TaskListPage"');
      expect(pages).toContain('from "./client"');
      expect(pages).not.toContain(".//");
    }));

  it("is refused where no pages are written for it to list", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ui: "mui", list: "table", app: PAGES }));

      const synced = await executeSync(run, project.root);

      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain('set "list" to "page" as well');
    }));

  it("is refused at a path that is not a file of markup", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/web/pages.ts" }));

      const synced = await executeSync(run, project.root);

      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain("ends in .tsx");
    }));

  it("is refused outside the directory a run is confined to, like every other path the config names", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "../elsewhere/pages.tsx" }));

      const synced = await executeSync(run, project.root, project.root);

      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain("outside the directory");
    }));
});

describe("a list that is followed", () => {
  // What a stream does is held where one can be opened (`laws/following.test.ts` and
  // `examples/golden-api/src/followed.test.ts`). Here it is what a project does with
  // the key: what it writes with it, that it writes nothing else without it, and what
  // it refuses.
  type Entry = Readonly<Record<string, unknown>>;

  const stamped: Entry = {
    title: "Notice",
    type: "object",
    required: ["text", "createdAt"],
    properties: {
      text: { type: "string" },
      createdAt: { type: "string", format: "date-time", readOnly: true },
    },
  };
  const synced = async (
    schema: Entry,
    entry: Entry = {},
    server: Entry = {},
    entryPoint?: string,
    /** How many times the project is synced. What is handed back is the last. */
    runs = 1,
  ): Promise<RunResult> => {
    const root = await mkdtemp(join(tmpdir(), "formation-follow-"));

    try {
      await mkdir(join(root, "schemas"));
      if (entryPoint !== undefined) {
        await mkdir(join(root, "src"));
        await writeFile(join(root, "src/server.ts"), entryPoint, "utf8");
      }
      await writeFile(join(root, "schemas/notice.json"), JSON.stringify(schema), "utf8");
      await writeFile(join(root, "schemas/tag.json"), JSON.stringify({ ...schema, title: "Tag" }));
      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          server: {
            api: "hono",
            db: "postgres",
            client: "fetch",
            out: "src/resources",
            app: "src/app.ts",
            openapi: "/openapi.json",
            ...server,
          },
          resources: [
            { schema: "schemas/notice.json", ...entry },
            // The other resource says who it is open to where the first does: a project
            // that identifies its callers has every resource say.
            {
              schema: "schemas/tag.json",
              ...(entry["access"] === undefined ? {} : { access: entry["access"] }),
            },
          ],
        }),
        "utf8",
      );

      const again = async (left: number): Promise<RunResult> => {
        const ran = await executeSync({ ...run, force: true }, root);

        return left === 1 ? ran : again(left - 1);
      };

      return runs === 1 ? await executeSync(run, root) : await again(runs);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  const filesOf = (ran: RunResult): Readonly<Record<string, string>> =>
    Object.fromEntries(
      ran.files
        .filter((file) => file.path.startsWith("src/"))
        .map((file) => [file.path, file.content ?? ""]),
    );
  const refusal = (ran: RunResult): readonly (readonly [string, string])[] =>
    errors(ran).map(({ code, message }) => [code, message]);

  it("is in every file of the resource that has to do with a list, and in no other resource's", async () => {
    const files = filesOf(await synced(stamped, { follow: true }));
    const plain = filesOf(await synced(stamped));
    const changed = Object.keys(files)
      .filter((path) => files[path] !== plain[path])
      .sort();

    expect(Object.keys(files).sort()).toEqual(Object.keys(plain).sort());
    expect(changed).toEqual([
      "src/app.ts",
      "src/resources/notices/client.ts",
      "src/resources/notices/handlers.ts",
      "src/resources/notices/index.ts",
      "src/resources/notices/openapi.ts",
      "src/resources/notices/repository.postgres.ts",
      "src/resources/notices/repository.ts",
      "src/resources/notices/routes.ts",
    ]);
    // Written as it always was: with nothing said, and with "no" said aloud. But for
    // the app module, which takes what the entry point says of a stop and reads none
    // of it: the entry point is written once, before anything is followed.
    expect(Object.values(plain).join("\n")).not.toMatch(/event-stream|follow:/);
    expect(
      Object.entries(plain).flatMap(([path, text]) => (text.includes("Following") ? [path] : [])),
    ).toEqual(["src/app.ts"]);
    expect(plain["src/app.ts"]).toContain("_following?: Following");
    expect(filesOf(await synced(stamped, { follow: false }))).toEqual(plain);
  });

  // The entry point is written once. One a version before 0.8.0 wrote has no lines
  // that pass the signal, and is never written again, so they are given here.
  it("says what the entry point is to add so that a stop closes the streams, until it is there", async () => {
    const entry = [
      "// Whatever sends requests here is told that this server is leaving.",
      "const listening = await listen(createApp(postgresRepositories(client), INFO, identify));",
    ].join("\n");
    const told = (ran: RunResult) =>
      ran.diagnostics.filter(({ code }) => code === "project/follow-unclosed");
    const [warned, ...more] = told(await synced(stamped, { follow: true }, {}, entry));

    expect(more).toEqual([]);
    expect(warned).toMatchObject({ severity: "warning", source: "src/server.ts" });
    [
      "const leaving = new AbortController();",
      "{ leaving: leaving.signal }",
      "leaving.abort();",
    ].forEach((line) => expect(warned?.message).toContain(line));
    expect(
      told(
        await synced(
          stamped,
          { follow: true },
          {},
          entry.replace("identify)", "identify, undefined, { leaving: leaving.signal })"),
        ),
      ),
    ).toEqual([]);
    // Nothing is followed; there is no such file; it starts some other way.
    expect(told(await synced(stamped, {}, {}, entry))).toEqual([]);
    expect(told(await synced(stamped, { follow: true }))).toEqual([]);
    expect(told(await synced(stamped, { follow: true }, {}, "start();"))).toEqual([]);
  });

  it.each([
    {
      why: "there is no list",
      schema: stamped,
      entry: { operations: ["create", "read"] },
      says: "which has no list to follow",
    },
    {
      why: "nothing says when a record was made",
      schema: { ...stamped, required: ["text"], properties: { text: { type: "string" } } },
      entry: {},
      says: "createdAt",
    },
    {
      why: "a stamp is a day",
      schema: {
        ...stamped,
        properties: {
          text: { type: "string" },
          createdAt: { type: "string", format: "date", readOnly: true },
        },
      },
      entry: {},
      says: "createdAt",
    },
    {
      why: "a cursor cannot hold its key",
      schema: stamped,
      entry: { key: "text" },
      says: "cursor",
    },
    {
      why: "its name is one the modules use",
      schema: { ...stamped, title: "Following" },
      entry: {},
      says: 'a resource called "Following"',
    },
  ])("is refused where $why, and nothing is written", async ({ schema, entry, says }) => {
    const ran = await synced(schema, { ...entry, follow: true });

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusal(ran)).toEqual([
      ["resource/follow-unusable", expect.stringContaining(says) as string],
    ]);
    // Nothing of it is wrong but that it is followed.
    expect((await synced(schema, entry)).ok).toBe(true);
  });

  // What waking a follower at a write is made of, in generated text of either
  // language: the tenth of a second it goes by (`FOLLOW_WAKE`), what a write calls
  // (`hearers`, `tell()`), what a connection keeps of having heard (`hint`, `hear`,
  // `heard`), and the word itself in any name or sentence.
  //
  // Not a task's `Waker`, nor `waker.wake()`. The body of a Rust stream holds one:
  // the end of a connection's life wakes whoever waits for its next chunk, and no
  // write comes near it. Read as waking at a write, it failed this for a list that
  // keeps to its turns.
  const WAKES_AT_A_WRITE =
    /(?<!waker\.)wake(?!rs?\b)|Wake(?!r\b)|WAKE|\bhear(?:ers?)?\b|\bhint\b|\bheard\b|\btell\(/;

  // A Rust API follows a list by turns. Nothing said of a wake, and "never", are
  // the same there: no write ends a wait.
  it.each([{}, { wake: "never" }])(
    "is generated for a Rust API, which keeps to its turns: %o",
    async (wake) => {
      const rust = await synced(
        stamped,
        { follow: true, ...wake },
        { api: "axum", client: undefined, app: "src/app.rs" },
      );
      const files = filesOf(rust);
      const routes = files["src/resources/notices/routes.rs"] ?? "";
      const handlers = files["src/resources/notices/handlers.rs"] ?? "";

      expect(refusal(rust)).toEqual([]);
      expect(rust.ok).toBe(true);
      expect(files["src/resources/notices/routes.rs"]).toContain("handlers::asks_for_events(");
      expect(files["src/resources/notices/handlers.rs"]).toContain("repository.follow(query)");
      // The resource beside it is not followed, and nothing of this is in it.
      expect(files["src/resources/tags/handlers.rs"]).not.toMatch(/Follow|follow\(/);
      // What following is given is declared once, by the app that mounts them.
      expect(files["src/app.rs"]).toContain("pub struct Following {");
      expect(files["src/resources/notices/handlers.rs"]).not.toContain("pub struct Following {");
      // And no write wakes anybody: there is nothing yet for one to wake. Nothing
      // that a wake is made of is written, and who follows is handed to the one
      // route that lists and to the one handler that follows, so no write has it.
      expect(Object.values(files).join("\n")).not.toMatch(WAKES_AT_A_WRITE);
      expect(routes.split("Extension<NoticeFollowers>")).toHaveLength(2);
      expect(routes).toMatch(
        /async fn list<[^{]*Extension\(followers\): Extension<NoticeFollowers>/,
      );
      expect(handlers.split("followers: &NoticeFollowers")).toHaveLength(2);
      // The Waker that is there is a task's, in the body of the stream.
      expect(routes).toContain("std::task::Waker");
      // And the pattern finds a wake where there is one. The same list from a
      // TypeScript API is woken where it says nothing: each thing its wake is made
      // of is there, and is found by itself.
      const woken = Object.values(filesOf(await synced(stamped, { follow: true }))).join("\n");

      [
        "const FOLLOW_WAKE = 100;",
        "hearers.add(heard);",
        "hint.told = true;",
        "hint.hear();",
        "tell();",
      ].forEach((piece) => {
        expect(woken).toContain(piece);
        expect(piece).toMatch(WAKES_AT_A_WRITE);
      });
      // So are the names a Rust wake would be likely to have, and a sentence of one.
      ["FOLLOW_WAKE: f64", "fn wake_all(", "struct Wake {", "wakes the list"].forEach((piece) =>
        expect(piece).toMatch(WAKES_AT_A_WRITE),
      );
    },
  );

  // A wake asked for by name is one the Rust server does not have, and a list
  // that was said to be woken and never was would be a quiet fault.
  it("is refused of a Rust API where a wake is asked for, in a sentence", async () => {
    const rust = await synced(
      stamped,
      { follow: true, wake: "shows-writes" },
      { api: "axum", client: undefined, app: "src/app.rs" },
    );

    expect(rust.ok).toBe(false);
    expect(refusal(rust).map(([, message]) => message)).toEqual([
      expect.stringContaining(
        'The axum target cannot yet wake a followed list: "Notice" states "wake": "shows-writes" in the project\'s config, and the Rust server has no wake yet.',
      ) as string,
    ]);
    expect(filesOf(rust)).toEqual({});
  });

  it("is refused of a value that is neither yes nor no", async () => {
    const asked = await synced(stamped, { follow: "yes" });

    expect(
      errors(asked).map(({ code, path, message }) => [code, path?.join("."), message]),
    ).toEqual([
      [
        "project/config-invalid",
        "resources.0.follow",
        '"follow" must be true or false: whether a caller may be sent each new record of the list as it is made.',
      ],
    ]);
    // A word that is a wake's is not a follow's.
    expect((await synced(stamped, { follow: "shows-writes" })).ok).toBe(false);
  });

  it.each([
    {
      why: "a word that is neither of the two",
      entry: { follow: true, wake: "always" },
      message:
        '"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. "always" is neither.',
    },
    {
      why: "a yes",
      entry: { follow: true, wake: true },
      message:
        '"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. true is neither.',
    },
    {
      why: "one of the words in another case",
      entry: { follow: true, wake: "Shows-Writes" },
      message:
        '"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. "Shows-Writes" is neither.',
    },
    {
      why: "a word beside no follow",
      entry: { wake: "shows-writes" },
      message:
        '"wake" is said of a list that is followed, and this one is not: "follow" is left out. Set "follow" to true beside it, or leave "wake" out.',
    },
    {
      why: "a word beside a follow that is false",
      entry: { follow: false, wake: "never" },
      message:
        '"wake" is said of a list that is followed, and this one is not: "follow" is false. Set "follow" to true beside it, or leave "wake" out.',
    },
  ])(
    "refuses a wake that is $why, in a sentence, and writes nothing",
    async ({ entry, message }) => {
      const asked = await synced(stamped, entry);

      expect(asked.ok).toBe(false);
      expect(
        errors(asked).map(({ code, path, message: said }) => [code, path?.join("."), said]),
      ).toEqual([["project/config-invalid", "resources.0.wake", message]]);
      expect(filesOf(asked)).toEqual({});
    },
  );

  it("takes either word of a wake beside a follow that is true", async () => {
    expect((await synced(stamped, { follow: true, wake: "never" })).ok).toBe(true);
    expect((await synced(stamped, { follow: true, wake: "shows-writes" })).ok).toBe(true);
  });

  // Which lists a write wakes. What a wake does, and what it shows, is held in
  // `laws/following.test.ts`. Here it is what each word makes a project write, and
  // what its run says.
  const owned: Entry = {
    ...stamped,
    required: ["text", "createdAt", "author"],
    properties: {
      text: { type: "string" },
      createdAt: { type: "string", format: "date-time", readOnly: true },
      author: { type: "string", readOnly: true, "x-formation-caller": "creator" },
    },
  };
  const signedIn = { access: { read: "signed-in", write: "signed-in" } };
  const HANDLERS = "src/resources/notices/handlers.ts";
  const wakes = (ran: RunResult): boolean => /\bFOLLOW_WAKE\b/.test(filesOf(ran)[HANDLERS] ?? "");
  const shown = (ran: RunResult): RunResult["diagnostics"] =>
    ran.diagnostics.filter(({ code }) => code === "resource/follow-shows-writes");

  it.each([
    // No record is kept from anybody who may list: a write is nothing to hide.
    { rule: "none", wake: undefined, woken: true, said: 0 },
    { rule: "none", wake: "shows-writes", woken: true, said: 0 },
    { rule: "none", wake: "never", woken: false, said: 0 },
    { rule: "all", wake: undefined, woken: true, said: 0 },
    // Some are: the list keeps to its turn unless it asks, and a run says what asking shows.
    { rule: "author", wake: undefined, woken: false, said: 0 },
    { rule: "author", wake: "never", woken: false, said: 0 },
    { rule: "author", wake: "shows-writes", woken: true, said: 1 },
  ] as const)(
    'ends a wait at a write or keeps to its turn: "read" is $rule and "wake" is $wake',
    async ({ rule, wake, woken, said }) => {
      const ran = await synced(
        owned,
        {
          ...signedIn,
          ...(rule === "none" ? {} : { records: { read: rule, write: "author" } }),
          follow: true,
          ...(wake === undefined ? {} : { wake }),
        },
        { auth: "oidc" },
      );

      expect(errors(ran)).toEqual([]);
      expect(wakes(ran)).toBe(woken);
      expect(shown(ran)).toHaveLength(said);
      // The list is followed either way: the stream, its turn and its client are there.
      expect(filesOf(ran)[HANDLERS]).toContain("FOLLOW_TURN");
    },
  );

  it("says what a wake shows on every run, of the list that asked and hides records", async () => {
    const entry = {
      ...signedIn,
      records: { read: "author", write: "author" },
      follow: true,
      wake: "shows-writes",
    };
    const [first, third] = await Promise.all([
      synced(owned, entry, { auth: "oidc" }),
      synced(owned, entry, { auth: "oidc" }, undefined, 3),
    ]);

    // Nothing changed between the runs of the second project, and it is said again.
    expect(shown(third)).toEqual(shown(first));
    expect(errors(third)).toEqual([]);
    expect(third.ok).toBe(true);
    expect(shown(first)).toEqual([
      expect.objectContaining({
        severity: "warning",
        message: expect.stringContaining('"wake" is "shows-writes" for Notice') as string,
      }),
    ]);
    // What can show, and what cannot.
    expect(shown(first)[0]?.message).toContain("something was written, and about when");
    expect(shown(first)[0]?.message).toContain("Never what it was, by whom or for whom");
    // And what leaving the word out gives, said as it is: nobody looks. Not that nothing shows.
    expect(shown(first)[0]?.message).toContain("a write makes nobody look");
    expect(shown(first)[0]?.message).not.toContain("shows in nothing");
  });
});
