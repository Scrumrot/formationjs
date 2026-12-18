import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeResource } from "./resource.js";
import type { RunResult } from "./run.js";
import { shownFirst, withChanges } from "./shown.js";

// A run that was asked to show its changes (`--diff`): each file it would
// write, set beside what is there. First with files made by hand, for which
// file is given lines and which is not; then a real run after a schema
// changed, for whether what is shown is what the run goes on to write.

const inFolder = async <T>(
  held: Readonly<Record<string, string>>,
  body: (cwd: string) => Promise<T>,
): Promise<T> => {
  const cwd = await mkdtemp(join(tmpdir(), "formation-shown-"));

  try {
    await Promise.all(
      Object.entries(held).map(async ([path, text]) => {
        await mkdir(dirname(join(cwd, path)), { recursive: true });
        await writeFile(join(cwd, path), text);
      }),
    );

    return await body(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

const planned: RunResult = {
  ok: true,
  command: "sync",
  name: "shop",
  diagnostics: [],
  files: [
    { path: "src/model.ts", content: "a\nB\nc\n", status: "planned" },
    { path: "src/new.ts", content: "export {};\n", status: "planned" },
    {
      path: "src/table.sql",
      content: "create table t (\n  a int,\n  b int\n);\n",
      status: "planned",
    },
    { path: "migrations/0002.sql", content: "alter table t add b int;\n", status: "planned" },
    { path: "src/same.ts", content: "same\n", status: "unchanged" },
    { path: "src/gone.ts", content: "", status: "removed" },
  ],
};

const held = {
  "src/model.ts": "a\nb\nc\n",
  "src/table.sql": "create table t (\n  a int\n);\n",
  "src/same.ts": "same\n",
  "src/gone.ts": "gone\n",
};

describe("what a run would change, as lines", () => {
  it("gives a file that is there the lines it would lose and gain", async () => {
    const shown = await inFolder(held, (cwd) => withChanges(planned, cwd));

    expect(shown.files[0]?.diff).toBe(["@@ -1,3 +1,3 @@", " a", "-b", "+B", " c"].join("\n"));
  });

  it("shows new SQL whole, and of any other new file only that it is one to write", async () => {
    const shown = await inFolder(held, (cwd) => withChanges(planned, cwd));
    const of = (path: string) => shown.files.find((file) => file.path === path);

    expect(of("migrations/0002.sql")?.diff).toBe("@@ -0,0 +1 @@\n+alter table t add b int;");
    // Its text is in the run's document, and it is in the run's list.
    expect(of("src/new.ts")).toEqual({
      path: "src/new.ts",
      content: "export {};\n",
      status: "planned",
    });
  });

  it("says in one line that a file differs only in its line ends, and shows a real change without them", async () => {
    // What a checkout that converts line ends leaves on disk, beside what
    // is generated: the same lines, each ended another way.
    const shown = await inFolder(
      {
        ...held,
        "src/model.ts": "a\r\nB\r\nc\r\n",
        "src/table.sql": "create table t (\r\n  a int\r\n);\r\n",
      },
      (cwd) => withChanges(planned, cwd),
    );
    const of = (path: string) => shown.files.find((file) => file.path === path);

    expect(of("src/model.ts")?.diff).toBe("Only the line ends differ: CRLF, or LF.");
    expect(of("src/table.sql")?.diff).toBe(
      [
        "@@ -1,3 +1,4 @@",
        " create table t (",
        "-  a int",
        "+  a int,",
        "+  b int",
        " );",
        "The line ends differ too: CRLF, or LF.",
      ].join("\n"),
    );
    // Still a file that changes, and SQL still first.
    expect(shownFirst(shown.files).map((file) => file.path)).toEqual([
      "migrations/0002.sql",
      "src/table.sql",
      "src/model.ts",
    ]);
  });

  it("says nothing more of a file that is the same, or one that would be removed", async () => {
    const shown = await inFolder(held, (cwd) => withChanges(planned, cwd));

    expect(shown.files.slice(4)).toEqual(planned.files.slice(4));
  });

  it("changes nothing else of the run, and touches nothing on disk", async () => {
    await inFolder(held, async (cwd) => {
      const shown = await withChanges(planned, cwd);

      expect({ ...shown, files: [] }).toEqual({ ...planned, files: [] });
      expect(shown.files.map(({ path, content, status }) => ({ path, content, status }))).toEqual(
        planned.files,
      );
      expect(await readFile(join(cwd, "src/model.ts"), "utf8")).toBe("a\nb\nc\n");
      expect((await readdir(join(cwd, "src"))).sort()).toEqual([
        "gone.ts",
        "model.ts",
        "same.ts",
        "table.sql",
      ]);
    });
  });

  it("puts the SQL first, a new file of it before one that changes, and then the rest as the run listed them", async () => {
    const shown = await inFolder(held, (cwd) => withChanges(planned, cwd));

    expect(shownFirst(shown.files).map((file) => file.path)).toEqual([
      "migrations/0002.sql",
      "src/table.sql",
      "src/model.ts",
    ]);
    // A run that was not asked has nothing to show.
    expect(shownFirst(planned.files)).toEqual([]);
  });
});

describe("a run after a schema changed, asked to show what it would change", () => {
  const schema = (extra: Readonly<Record<string, unknown>>): string =>
    JSON.stringify({
      title: "Note",
      type: "object",
      required: ["text"],
      properties: { text: { type: "string", maxLength: 80 }, ...extra },
    });
  const options = {
    api: "hono",
    db: "postgres",
    operations: [],
    out: "src/server",
    force: false,
  };

  it("shows the lines the next run then writes, and writes none of them itself", async () => {
    await inFolder({ "note.json": schema({}) }, async (cwd) => {
      const first = await executeResource("note.json", { ...options, dryRun: false }, cwd);

      await writeFile(join(cwd, "note.json"), schema({ stars: { type: "integer", minimum: 0 } }));

      const before = await readFile(join(cwd, "src/server/notes/table.sql"), "utf8");
      const shown = await withChanges(
        await executeResource("note.json", { ...options, dryRun: true }, cwd),
        cwd,
      );
      const table = shown.files.find((file) => file.path.endsWith("table.sql"));
      const routes = shown.files.find((file) => file.path.endsWith("routes.ts"));

      expect(first.ok).toBe(true);
      expect(shown.ok).toBe(true);
      // The column is the one line the table gains, and it is shown with a
      // plus; the comma the line before it gains is a line gone and one come.
      expect(table?.diff?.split("\n").filter((line) => line.startsWith("+"))).toEqual(
        expect.arrayContaining([expect.stringContaining('"stars" bigint')]),
      );
      // A file the change does not reach is the same, and has nothing to show.
      expect(routes).toMatchObject({ status: "unchanged" });
      expect(routes?.diff).toBeUndefined();
      // Nothing was written by the run that showed it.
      expect(await readFile(join(cwd, "src/server/notes/table.sql"), "utf8")).toBe(before);

      // And what it showed is what a run that writes then writes: the lines
      // with a plus are in the file, and the lines with a minus are not.
      await executeResource("note.json", { ...options, dryRun: false }, cwd);

      const after = (await readFile(join(cwd, "src/server/notes/table.sql"), "utf8")).split("\n");
      const marked = (mark: string): readonly string[] =>
        (table?.diff ?? "")
          .split("\n")
          .filter((line) => line.startsWith(mark))
          .map((line) => line.slice(1));

      expect(marked("+").every((line) => after.includes(line))).toBe(true);
      expect(marked("-").some((line) => after.includes(line))).toBe(false);
    });
  });
});
