import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { executeCreate, executeSync } from "./project.js";

// What a project with a web side is written for a list that is followed: the
// hook that follows it, and a page that says what is new. What the two do is
// `examples/golden/src/follow.test.tsx`. Here it is which projects get them,
// and that one whose list is not followed is written what it always was.

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const run = { force: false, dryRun: false };
const FOLDER = "src/resources/notices";
const HOOK = `${FOLDER}/useNoticeFollow.ts`;
const PAGE = `${FOLDER}/NoticeListPage.tsx`;
const STATE = `${FOLDER}/useNoticeListPage.ts`;
const PAGES = "src/web/pages.tsx";

const NOTICE = {
  title: "Notice",
  type: "object",
  required: ["title", "createdAt"],
  properties: {
    title: { type: "string", minLength: 1 },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
};

/** The same, saying when it was last changed: what a follower can be told of as well. */
const CHANGING = {
  ...NOTICE,
  required: [...NOTICE.required, "updatedAt"],
  properties: { ...NOTICE.properties, updatedAt: NOTICE.properties.createdAt },
};

type Files = Readonly<Record<string, string>>;

/**
 * Everything a service from the template is written, with a notice beside its
 * task: by path, and with the notice's list followed or not.
 */
const written = async (
  notice: Readonly<Record<string, unknown>>,
  web: Readonly<Record<string, unknown>> | undefined,
  auth: "none" | "oidc" = "none",
  schema: Readonly<Record<string, unknown>> = NOTICE,
): Promise<Files> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-follow-"));
  const root = join(directory, "app");
  const path = join(root, "formation.config.json");

  try {
    await copyFile(join(REPOSITORY, ".prettierrc.json"), join(directory, ".prettierrc.json"));

    const created = await executeCreate(
      "app",
      { ...run, cli: "^0.0.0", template: "service", auth },
      directory,
    );

    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

    const config = JSON.parse(await readFile(path, "utf8")) as Readonly<{
      server: Readonly<Record<string, unknown>>;
      resources: readonly Readonly<Record<string, unknown>>[];
    }>;

    await writeFile(join(root, "schemas", "notice.json"), JSON.stringify(schema), "utf8");
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        server: { ...config.server, client: "fetch" },
        ...(web === undefined ? {} : { web }),
        resources: [
          ...config.resources,
          {
            schema: "schemas/notice.json",
            ...(auth === "none" ? {} : { access: { read: "signed-in", write: "signed-in" } }),
            ...notice,
          },
        ],
      }),
      "utf8",
    );

    const synced = await executeSync(run, root);

    if (!synced.ok) throw new Error(JSON.stringify(synced.diagnostics));

    return Object.fromEntries(
      await Promise.all(
        synced.files.map(async (file) => [
          file.path,
          await readFile(join(root, file.path), "utf8"),
        ]),
      ),
    ) as Files;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const FOLLOWED = { follow: true };
const DRAWN = { state: "zustand", ui: "mui", list: "page", app: PAGES };

describe("a project whose list is followed", () => {
  it("gets the hook, and a page that says what is new", async () => {
    const files = await written(FOLLOWED, DRAWN);

    expect(files[HOOK]).toContain("export const useNoticeFollow = (");
    // Told with the routes' own number, and asked by the routes' own parameter.
    expect(files[HOOK]).toContain("const LATE = 30_000;");
    expect(files[HOOK]).toContain('"createdAt.from": since');
    // It keeps twice what a connection of the routes beside it remembers.
    expect(files[`${FOLDER}/handlers.ts`]).toContain("const FOLLOW_SENT = 10_000;");
    expect(files[HOOK]).toContain("const KEPT = 20_000;");
    expect(files[STATE]).toContain('from "./useNoticeFollow"');
    expect(files[PAGE]).toMatch(/aria-live="polite" aria-atomic="true">\s*\{page\.news\.said\}/);
    expect(files[PAGE]).toContain("onClick={page.news.again}");
    // Nobody is identified, so there is nobody for a page to be drawn anew for.
    expect(files[PAGES]).not.toContain("whose(viewer)");
  });

  // A list that cannot tell a change is written nothing of one, in any of its files.
  it("is told of changes only where its records say when they were last changed", async () => {
    const [plain, changing] = [
      await written(FOLLOWED, DRAWN),
      await written(FOLLOWED, DRAWN, "none", CHANGING),
    ];
    const ofTheNotice = (files: Files): string =>
      Object.entries(files)
        .filter(([path]) => path.startsWith(FOLDER))
        .map(([, text]) => text)
        .join("\n");

    expect(changing[HOOK]).toContain("onChanged?:");
    expect(changing[STATE]).toContain("onChanged:");
    expect(changing[`${FOLDER}/client.ts`]).toContain("changes?: true | string");
    expect(changing[`${FOLDER}/handlers.ts`]).toContain("event: changed");
    expect(ofTheNotice(plain)).toContain("useNoticeFollow");
    expect(ofTheNotice(plain)).not.toMatch(
      /onChanged|changes\?:|event: changed|repository\.changed/,
    );
  });

  it.each([
    { of: "new ones alone", schema: NOTICE },
    { of: "changed ones too", schema: CHANGING },
  ])("uses every helper its page state declares, told of $of", async ({ schema }) => {
    const reading = await written(
      { ...FOLLOWED, operations: ["list", "read"] },
      DRAWN,
      "none",
      schema,
    );
    const writing = await written(FOLLOWED, DRAWN, "none", schema);
    // One nothing uses does not compile in a project made from a template.
    const unused = (text: string): readonly string[] =>
      [...text.matchAll(/^const (\w+) = \(/gm)]
        .flatMap(([, name]) => (name === undefined ? [] : [name]))
        .filter((name) => (text.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length < 2);

    expect(writing[STATE]).toContain("const withMine = (");
    expect(reading[STATE]).toContain("const withTold = (");
    expect(unused(reading[STATE] ?? "")).toEqual([]);
    expect(unused(writing[STATE] ?? "")).toEqual([]);
  });

  it("gets the hook where it has no page, for a screen of its own", async () => {
    const files = await written(FOLLOWED, { state: "zustand", ui: "mui" });

    expect(files[HOOK]).toContain("export const useNoticeFollow = (");
    expect(files[PAGE]).toBeUndefined();
  });

  it("gets no hook where it has no web side", async () => {
    const files = await written(FOLLOWED, undefined);

    expect(files[`${FOLDER}/client.ts`]).toContain("follow: (");
    expect(files[HOOK]).toBeUndefined();
  });

  it("tells the cache through the hook, where it keeps one", async () => {
    const files = await written(FOLLOWED, { ...DRAWN, data: "tanstack-query" });

    expect(files[`${FOLDER}/queries.ts`]).toContain("export const useNoticeHeard = (");
    expect(files[HOOK]).toContain("const heardClient = useNoticeHeard(client);");
    // Both that it asks, or a refusal of the first goes unheard.
    expect(files[HOOK]).toContain("beginning(heardClient, ");
    expect(files[HOOK]).toContain("heardClient.follow(");
    expect(files["src/resources/tasks/queries.ts"]).not.toContain("Heard");
  });

  it("has its page drawn anew for somebody else, where callers are identified", async () => {
    const files = await written(FOLLOWED, DRAWN, "oidc");

    expect(files[PAGES]).toMatch(/<NoticeListPage\s+key=\{whose\(viewer\)\}/);
    expect(files[PAGES]).not.toMatch(/<TaskListPage\s+key=/);
  });
});

describe("a project that follows its first list", () => {
  it.each(["hono", "express", "fastify"])(
    "has nothing to add by hand, on %s: its entry point closes the streams from the start",
    async (api) => {
      const directory = await mkdtemp(join(tmpdir(), "formation-project-follow-"));
      const root = join(directory, "app");
      const path = join(root, "formation.config.json");

      try {
        await copyFile(join(REPOSITORY, ".prettierrc.json"), join(directory, ".prettierrc.json"));
        await executeCreate("app", { ...run, cli: "^0.0.0", template: "service", api }, directory);

        const entry = await readFile(join(root, "src/server.ts"), "utf8");
        const app = await readFile(join(root, "src/app.ts"), "utf8");
        const stop = entry.slice(entry.indexOf("const stop = "));

        // Handed over, and let go of before the server is asked to close: after it,
        // the close would be waiting for the very streams this ends.
        expect(entry).toContain("leaving: leaving.signal");
        expect(stop.indexOf("leaving.abort();")).toBeGreaterThan(0);
        expect(stop.indexOf("leaving.abort();")).toBeLessThan(stop.indexOf(".close()"));
        // Nothing is followed yet, and the app takes it all the same.
        expect(app).toMatch(/export const createApp = \([^)]*following\?: Following/i);

        await writeFile(
          path,
          (await readFile(path, "utf8")).replace(
            '"schema": "schemas/task.json"',
            '"schema": "schemas/task.json", "follow": true',
          ),
          "utf8",
        );

        const synced = await executeSync(run, root);

        expect(synced.ok).toBe(true);
        expect(synced.files.find((file) => file.path === "src/app.ts")?.content).toContain(
          ", attended)",
        );
        expect(synced.diagnostics).toEqual([]);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
});

describe("a project whose list is not followed", () => {
  it.each([
    ["as it is", DRAWN, "none"],
    ["with a cache", { ...DRAWN, data: "tanstack-query" }, "none"],
    ["with callers", DRAWN, "oidc"],
  ] as const)("is written nothing of it, %s", async (_, web, auth) => {
    const files = await written({}, web, auth);
    const drawn = Object.entries(files).filter(([path]) => !path.endsWith("client.ts"));

    expect(files[PAGE]).toBeDefined();
    expect(files[HOOK]).toBeUndefined();
    expect(drawn.filter(([, text]) => /\bnews\b|Heard\b|whose\(viewer\)/.test(text))).toEqual([]);
  });
});
