import * as fs from "node:fs/promises";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import type { GeneratedFile } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import type { Disk } from "./commit.js";
import type { DeliverRequest, Delivery } from "./deliver.js";
import { deliver } from "./deliver.js";
import { headerFor, withHeader } from "./header.js";
import type { Manifest } from "./write.js";
import { hashOf, parseManifest } from "./write.js";

// `write.test.ts` covers the decision (what may be written) without a
// filesystem. This covers the part that has one: that the decision is carried
// out, and that a refused run leaves the disk exactly as it found it.

const files: readonly GeneratedFile[] = [
  { path: "model.ts", content: "export const   a=1" },
  { path: "table.sql", content: 'create table "t" (\n  "id" uuid\n);\n' },
];

const TABLE = files[1]?.content;

type RunOptions = Partial<DeliverRequest> & Readonly<{ disk?: Disk }>;

type Project = Readonly<{
  cwd: string;
  run: (options?: RunOptions) => Promise<Delivery>;
  onDisk: (path: string) => Promise<string | undefined>;
  edit: (path: string, content: string) => Promise<void>;
  /** Every file in the project, relative to it, forward slashes, sorted. */
  listing: () => Promise<readonly string[]>;
}>;

/**
 * A throwaway project directory per test, handed to the test as the few
 * things it does with one. Scoped by a callback rather than by hooks sharing a
 * variable, so no test can see another's directory.
 */
const inProject = async (body: (project: Project) => Promise<void>): Promise<void> => {
  const cwd = await mkdtemp(join(tmpdir(), "formation-deliver-"));

  try {
    await body({
      cwd,
      run: ({ disk, ...options } = {}) =>
        deliver(
          {
            files,
            folder: join(cwd, "src", "orders"),
            cwd,
            force: false,
            dryRun: false,
            ...options,
          },
          disk,
        ),
      onDisk: (path) => readFile(join(cwd, path), "utf8").catch(() => undefined),
      edit: async (path, content) => {
        await mkdir(dirname(join(cwd, path)), { recursive: true });
        await writeFile(join(cwd, path), content, "utf8");
      },
      listing: async () =>
        (
          await Promise.all(
            (await readdir(cwd, { recursive: true })).map(async (entry) =>
              (await stat(join(cwd, entry))).isFile() ? [entry.split("\\").join("/")] : [],
            ),
          )
        )
          .flat()
          .sort(),
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

const statuses = (delivery: Delivery): readonly (readonly [string, string])[] =>
  delivery.kind === "delivered" ? delivery.files.map((file) => [file.path, file.status]) : [];

describe("delivering generated files", () => {
  it("formats what Prettier can parse and writes the rest as emitted", () =>
    inProject(async ({ run, onDisk }) => {
      expect(statuses(await run())).toEqual([
        ["src/orders/model.ts", "written"],
        ["src/orders/table.sql", "written"],
      ]);
      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 1;\n");
      // Prettier has no SQL parser; the emitter's own layout is what lands.
      expect(await onDisk("src/orders/table.sql")).toBe(TABLE);
    }));

  it("reports a second identical run as unchanged", () =>
    inProject(async ({ run }) => {
      await run();

      expect(statuses(await run())).toEqual([
        ["src/orders/model.ts", "unchanged"],
        ["src/orders/table.sql", "unchanged"],
      ]);
    }));

  it("regenerates a file nobody has touched since it was written", () =>
    inProject(async ({ run, onDisk }) => {
      await run();

      const next: readonly GeneratedFile[] = [
        { path: "model.ts", content: "export const a = 2;\n" },
        ...files.slice(1),
      ];

      expect(statuses(await run({ files: next }))).toEqual([
        ["src/orders/model.ts", "written"],
        ["src/orders/table.sql", "unchanged"],
      ]);
      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 2;\n");
    }));

  it("refuses the whole run when one file was edited, and writes none of it", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await run();
      await edit("src/orders/table.sql", "-- mine now\n");

      const next: readonly GeneratedFile[] = [
        { path: "model.ts", content: "export const a = 2;\n" },
        { path: "table.sql", content: "-- regenerated\n" },
      ];

      expect(await run({ files: next })).toEqual({
        kind: "blocked",
        edited: ["src/orders/table.sql"],
        standing: [
          {
            path: "src/orders/table.sql",
            // Formation's line goes, as "-", and the project's is what stands.
            diff: "@@ -1 +1 @@\n--- regenerated\n+-- mine now",
            belongs: "derived",
            // What would be written is no longer what was: the run had a
            // change of its own for this file.
            moved: true,
          },
        ],
      });
      // The untouched file is not regenerated either: a new model beside an
      // old table is exactly the half-written state the rule exists to prevent.
      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 1;\n");
      expect(await onDisk("src/orders/table.sql")).toBe("-- mine now\n");
    }));

  it("overwrites an edited file when forced", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await run();
      await edit("src/orders/table.sql", "-- mine now\n");

      expect(statuses(await run({ force: true }))).toEqual([
        ["src/orders/model.ts", "unchanged"],
        ["src/orders/table.sql", "written"],
      ]);
      expect(await onDisk("src/orders/table.sql")).toBe(TABLE);
    }));

  it("writes nothing on a dry run, the manifest included", () =>
    inProject(async ({ run, onDisk }) => {
      const delivery = await run({ dryRun: true });

      expect(statuses(delivery)).toEqual([
        ["src/orders/model.ts", "planned"],
        ["src/orders/table.sql", "planned"],
      ]);
      // The content is there to be read even though none of it was written.
      expect(delivery.kind === "delivered" && delivery.files[0]?.content).toBe(
        "export const a = 1;\n",
      );
      expect(await onDisk("src/orders/model.ts")).toBeUndefined();
      expect(await onDisk(".formation/manifest.json")).toBeUndefined();
    }));

  it("refuses output that does not parse instead of writing it unformatted", () =>
    inProject(async ({ run, onDisk }) => {
      const delivery = await run({ files: [{ path: "model.ts", content: "export const = ;" }] });

      expect(delivery.kind).toBe("unformattable");
      expect(await onDisk("src/orders/model.ts")).toBeUndefined();
    }));

  it("leaves nothing in the project but the files and the manifest", () =>
    inProject(async ({ run, listing }) => {
      await run();

      // No temporary file survives a run that went through.
      expect(await listing()).toEqual([
        ".formation/manifest.json",
        "src/orders/model.ts",
        "src/orders/table.sql",
      ]);
    }));
});

describe("what stands in the way of a refused run", () => {
  // Two files that draw, by their names. Only one is marked as drawing.
  const PAGE = "export const OrderListPage = () => null;\n";
  const TABLE_OF = "export const OrderListTable = () => null;\n";
  const screens: readonly GeneratedFile[] = [
    { path: "OrderListPage.tsx", content: PAGE, draws: true },
    { path: "OrderListTable.tsx", content: TABLE_OF },
  ];
  const standing = (delivery: Delivery): unknown =>
    delivery.kind === "blocked" ? delivery.standing : delivery.kind;

  it("says a file draws a screen by the mark it was handed over with, and never by its name", () =>
    inProject(async ({ run, edit }) => {
      await run({ files: screens });
      await edit("src/orders/OrderListPage.tsx", `${PAGE}// mine\n`);
      await edit("src/orders/OrderListTable.tsx", `${TABLE_OF}// mine\n`);

      // Each has a new first line to write, so formation's side has moved too.
      const next = screens.map((file) => ({ ...file, content: `// new\n${file.content}` }));

      expect(standing(await run({ files: next }))).toEqual([
        {
          path: "src/orders/OrderListPage.tsx",
          diff: "@@ -1,2 +1,2 @@\n-// new\n export const OrderListPage = () => null;\n+// mine",
          belongs: "drawn",
          moved: true,
        },
        {
          path: "src/orders/OrderListTable.tsx",
          diff: "@@ -1,2 +1,2 @@\n-// new\n export const OrderListTable = () => null;\n+// mine",
          // The same kind of name and no mark: the closed answer.
          belongs: "derived",
          moved: true,
        },
      ]);
    }));

  it("lists every file in the way, in the order of the files, and none that is not", () =>
    inProject(async ({ run, edit }) => {
      await run({ files: [...files, ...screens] });
      await edit("src/orders/OrderListTable.tsx", "// mine\n");
      await edit("src/orders/model.ts", "// mine\n");

      const delivery = await run({ files: [...files, ...screens] });

      expect(delivery.kind === "blocked" && delivery.edited).toEqual([
        "src/orders/model.ts",
        "src/orders/OrderListTable.tsx",
      ]);
      expect(delivery.kind === "blocked" && delivery.standing.map((entry) => entry.path)).toEqual([
        "src/orders/model.ts",
        "src/orders/OrderListTable.tsx",
      ]);
    }));

  it("says of a file formation never wrote that it has no record, whatever would be written there", () =>
    inProject(async ({ run, edit }) => {
      // Nothing was ever run here: the file is somebody's own.
      await edit("src/orders/OrderListPage.tsx", "// here before formation\n");

      expect(standing(await run({ files: screens }))).toEqual([
        {
          path: "src/orders/OrderListPage.tsx",
          diff: "@@ -1 +1 @@\n-export const OrderListPage = () => null;\n+// here before formation",
          // Not `drawn`: it is not a drawing of formation's that somebody changed.
          belongs: "unrecorded",
          // And nothing is on record for formation's text to have moved from.
          moved: false,
        },
      ]);
    }));

  it("says formation's own text moved only where it is not what the record holds", () =>
    inProject(async ({ run, edit }) => {
      await run({ files: screens });
      await edit("src/orders/OrderListPage.tsx", "// mine\n");

      const same = await run({ files: screens });
      const changed = await run({
        files: [{ path: "OrderListPage.tsx", content: `${PAGE}// new\n`, draws: true }],
      });

      expect(
        [same, changed].map(
          (delivery) => delivery.kind === "blocked" && delivery.standing.map(({ moved }) => moved),
        ),
      ).toEqual([[false], [true]]);
    }));

  it("does not call a JSON file moved that an older version recorded by a hash of its text", () =>
    inProject(async ({ cwd, run, edit }) => {
      const text = '{\n  "tables": []\n}\n';

      await edit("src/orders/snapshot.json", '{ "tables": ["mine"] }\n');
      await mkdir(join(cwd, ".formation"), { recursive: true });
      await writeFile(
        join(cwd, ".formation/manifest.json"),
        JSON.stringify({ version: 1, files: { "src/orders/snapshot.json": hashOf(text) } }),
        "utf8",
      );

      // The record is of the text, as it once was for every file. What would
      // be written is that text, so formation's side has not moved.
      expect(standing(await run({ files: [{ path: "snapshot.json", content: text }] }))).toEqual([
        {
          path: "src/orders/snapshot.json",
          diff: '@@ -1,3 +1 @@\n-{\n-  "tables": []\n-}\n+{ "tables": ["mine"] }',
          belongs: "derived",
          moved: false,
        },
      ]);
    }));
});

describe("a run that writes into two folders", () => {
  // The second folder is somewhere else in the project altogether, as the web
  // side of a resource is from the module of its routes. It holds a file of
  // the same name as one in the first, which is two files and not one.
  const web: readonly GeneratedFile[] = [
    { path: "model.ts", content: "export const   b=1" },
    { path: "client.ts", content: "export const   c=1" },
  ];
  const beside = (cwd: string, contents: readonly GeneratedFile[] = web): RunOptions => ({
    beside: { folder: join(cwd, "web", "orders"), files: contents },
  });

  it("delivers both as one, the first folder's files first, on one record", () =>
    inProject(async ({ cwd, run, onDisk, listing }) => {
      expect(statuses(await run(beside(cwd)))).toEqual([
        ["src/orders/model.ts", "written"],
        ["src/orders/table.sql", "written"],
        ["web/orders/model.ts", "written"],
        ["web/orders/client.ts", "written"],
      ]);
      // Formatted, like any file formation writes.
      expect(await onDisk("web/orders/client.ts")).toBe("export const c = 1;\n");
      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 1;\n");
      expect(await onDisk("web/orders/model.ts")).toBe("export const b = 1;\n");
      expect(await listing()).toEqual([
        ".formation/manifest.json",
        "src/orders/model.ts",
        "src/orders/table.sql",
        "web/orders/client.ts",
        "web/orders/model.ts",
      ]);
      expect(
        Object.keys(parseManifest(await onDisk(".formation/manifest.json")).files).sort(),
      ).toEqual([
        "src/orders/model.ts",
        "src/orders/table.sql",
        "web/orders/client.ts",
        "web/orders/model.ts",
      ]);
      expect(statuses(await run(beside(cwd))).map(([, status]) => status)).toEqual([
        "unchanged",
        "unchanged",
        "unchanged",
        "unchanged",
      ]);
    }));

  it("writes neither when a file in the second was edited", () =>
    inProject(async ({ cwd, run, onDisk, edit }) => {
      await run(beside(cwd));
      await edit("web/orders/client.ts", "// mine now\n");

      const next: readonly GeneratedFile[] = [
        { path: "model.ts", content: "export const a = 2;\n" },
        ...files.slice(1),
      ];

      expect(await run({ files: next, ...beside(cwd) })).toEqual({
        kind: "blocked",
        edited: ["web/orders/client.ts"],
        standing: [
          {
            path: "web/orders/client.ts",
            diff: "@@ -1 +1 @@\n-export const c = 1;\n+// mine now",
            belongs: "derived",
            moved: false,
          },
        ],
      });
      // The first folder had no edited file in it, and was not written
      // either: routes of one run before a client of another is the
      // half-written state, whichever folder each half is in.
      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 1;\n");
      expect(await onDisk("web/orders/client.ts")).toBe("// mine now\n");
    }));

  it("writes neither when a file in the first was edited", () =>
    inProject(async ({ cwd, run, onDisk, edit }) => {
      await run(beside(cwd));
      await edit("src/orders/table.sql", "-- mine now\n");

      const next: readonly GeneratedFile[] = [
        { path: "model.ts", content: "export const b = 2;\n" },
        ...web.slice(1),
      ];

      expect(await run(beside(cwd, next))).toEqual({
        kind: "blocked",
        edited: ["src/orders/table.sql"],
        standing: [
          {
            path: "src/orders/table.sql",
            diff: '@@ -1,3 +1 @@\n-create table "t" (\n-  "id" uuid\n-);\n+-- mine now',
            belongs: "derived",
            moved: false,
          },
        ],
      });
      expect(await onDisk("web/orders/model.ts")).toBe("export const b = 1;\n");
    }));

  it("overwrites an edited file in either when forced", () =>
    inProject(async ({ cwd, run, onDisk, edit }) => {
      await run(beside(cwd));
      await edit("src/orders/table.sql", "-- mine now\n");
      await edit("web/orders/client.ts", "// mine now\n");

      expect(statuses(await run({ force: true, ...beside(cwd) }))).toEqual([
        ["src/orders/model.ts", "unchanged"],
        ["src/orders/table.sql", "written"],
        ["web/orders/model.ts", "unchanged"],
        ["web/orders/client.ts", "written"],
      ]);
      expect(await onDisk("src/orders/table.sql")).toBe(TABLE);
      expect(await onDisk("web/orders/client.ts")).toBe("export const c = 1;\n");
    }));

  it("plans both on a dry run, and writes neither", () =>
    inProject(async ({ cwd, run, listing }) => {
      expect(statuses(await run({ dryRun: true, ...beside(cwd) }))).toEqual([
        ["src/orders/model.ts", "planned"],
        ["src/orders/table.sql", "planned"],
        ["web/orders/model.ts", "planned"],
        ["web/orders/client.ts", "planned"],
      ]);
      expect(await listing()).toEqual([]);
    }));
});

describe("formatting as the project's own Prettier would", () => {
  const indented: readonly GeneratedFile[] = [
    { path: "model.ts", content: "export const a = () => {\nreturn 1;\n};\n" },
  ];
  const two: readonly GeneratedFile[] = [
    { path: "model.ts", content: "export const   a=1" },
    { path: "routes.ts", content: "export const   b=2" },
  ];

  it("takes its style from .editorconfig, as the Prettier command line and editors do", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await edit(".editorconfig", "root = true\n\n[*]\nindent_style = tab\n");
      await run({ files: indented });

      // With spaces here, the project's own `prettier --write` rewrites the
      // file, and from then on every run takes it for an edited one.
      expect(await onDisk("src/orders/model.ts")).toBe(
        "export const a = () => {\n\treturn 1;\n};\n",
      );
    }));

  it("takes it from a Prettier config file too", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await edit(".prettierrc", '{ "semi": false }');
      await run();

      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 1\n");
    }));

  it("reports a config that does not parse as the project's to fix, once, and writes nothing", () =>
    inProject(async ({ run, edit, listing }) => {
      await edit(".prettierrc", '{ "semi": false,, }');

      const delivery = await run({ files: two });

      // Not `unformattable`: that one reads "this is a bug in formation".
      expect(delivery.kind).toBe("misconfigured");
      // One broken config fails every file the same way. Said once.
      expect(delivery.kind === "misconfigured" && delivery.diagnostics).toHaveLength(1);
      expect(delivery.kind === "misconfigured" && delivery.diagnostics[0]).toMatchObject({
        severity: "error",
        code: "run/formatter-config",
      });
      expect(delivery.kind === "misconfigured" ? delivery.diagnostics[0]?.message : "").toContain(
        "(.prettierrc)",
      );
      expect(await listing()).toEqual([".prettierrc"]);
    }));

  it("reports a plugin that is not installed the same way, naming it", () =>
    inProject(async ({ run, edit }) => {
      await edit(".prettierrc", '{ "plugins": ["prettier-plugin-formation-does-not-exist"] }');

      const delivery = await run();

      expect(delivery.kind).toBe("misconfigured");
      expect(delivery.kind === "misconfigured" ? delivery.diagnostics[0]?.message : "").toContain(
        "prettier-plugin-formation-does-not-exist",
      );
    }));

  it("blames the project's options when the output parses without them", () =>
    inProject(async ({ run, edit, onDisk }) => {
      // Every file parsed as CSS: TypeScript does not survive it, and it is
      // not the TypeScript that is wrong.
      await edit(".prettierrc", '{ "parser": "css" }');

      const delivery = await run();

      expect(delivery.kind).toBe("misconfigured");
      // And does not quietly format with defaults instead: the project's
      // formatter would rewrite what that wrote.
      expect(await onDisk("src/orders/model.ts")).toBeUndefined();
    }));

  it("still calls output that parses under no options at all a bug", () =>
    inProject(async ({ run, edit }) => {
      await edit(".prettierrc", '{ "semi": false }');

      const delivery = await run({ files: [{ path: "model.ts", content: "export const = ;" }] });

      expect(delivery.kind).toBe("unformattable");
      expect(delivery.kind === "unformattable" && delivery.diagnostics[0]?.code).toBe(
        "run/output-unparseable",
      );
    }));
});

describe("when the file system refuses", () => {
  /** A disk whose `rename` refuses one destination, as a file held open elsewhere would. */
  const refusing = (destination: string): Disk => ({
    ...fs,
    rename: (from, to) =>
      String(to) === destination
        ? Promise.reject(
            Object.assign(new Error("ENOSPC: held open elsewhere"), { code: "ENOSPC" }),
          )
        : fs.rename(from, to),
  });

  it("stops before writing anything when a destination is a directory", () =>
    inProject(async ({ cwd, run, listing }) => {
      await mkdir(join(cwd, "src", "orders", "table.sql"), { recursive: true });

      const delivery = await run();

      // It used to read as "nothing there", be planned as a file to create,
      // and fail at the write with model.ts already replaced.
      expect(delivery).toMatchObject({
        kind: "failed",
        path: "src/orders/table.sql",
        replaced: [],
      });
      expect(await listing()).toEqual([]);
    }));

  it("stops before replacing anything when the folder it writes into is a file", () =>
    inProject(async ({ run, edit, listing }) => {
      await edit("src/orders", "a file where the folder should be");

      const delivery = await run();

      expect(delivery.kind).toBe("failed");
      expect(delivery.kind === "failed" && delivery.replaced).toEqual([]);
      expect(await listing()).toEqual(["src/orders"]);
    }));

  it("says what was replaced when a rename fails part way, and records it as formation's", () =>
    inProject(async ({ cwd, run, onDisk, listing }) => {
      await run();

      const next: readonly GeneratedFile[] = [
        { path: "model.ts", content: "export const a = 2;\n" },
        { path: "table.sql", content: "-- regenerated\n" },
      ];
      const delivery = await run({
        files: next,
        disk: refusing(join(cwd, "src", "orders", "table.sql")),
      });

      expect(delivery).toMatchObject({
        kind: "failed",
        path: "src/orders/table.sql",
        replaced: ["src/orders/model.ts"],
      });
      expect(delivery.kind === "failed" && delivery.cause).toContain("held open elsewhere");
      expect(await onDisk("src/orders/model.ts")).toBe("export const a = 2;\n");
      expect(await onDisk("src/orders/table.sql")).toBe(TABLE);
      // No temporary file left for the one that failed.
      expect(await listing()).toEqual([
        ".formation/manifest.json",
        "src/orders/model.ts",
        "src/orders/table.sql",
      ]);

      // The file that was replaced is on record as formation's work. Left
      // unrecorded, going back to the old schema is refused: "model.ts was
      // changed since formation wrote it", by nobody but formation.
      expect(statuses(await run())).toEqual([
        ["src/orders/model.ts", "written"],
        ["src/orders/table.sql", "unchanged"],
      ]);
    }));

  it("finishes the run when it is run again once the cause is gone", () =>
    inProject(async ({ cwd, run, onDisk }) => {
      await run();

      const next: readonly GeneratedFile[] = [
        { path: "model.ts", content: "export const a = 2;\n" },
        { path: "table.sql", content: "-- regenerated\n" },
      ];

      await run({ files: next, disk: refusing(join(cwd, "src", "orders", "table.sql")) });

      expect(statuses(await run({ files: next }))).toEqual([
        ["src/orders/model.ts", "unchanged"],
        ["src/orders/table.sql", "written"],
      ]);
      expect(await onDisk("src/orders/table.sql")).toBe("-- regenerated\n");
    }));

  it("has nothing it can fail at when there is nothing to do", () =>
    inProject(async ({ run }) => {
      await run();

      // A disk that refuses every write there is. A run that finds everything
      // as it would write it, the manifest included, never asks.
      const refuse = (): Promise<never> => Promise.reject(new Error("nothing should be written"));
      const again = await run({ disk: { ...fs, writeFile: refuse, rename: refuse, rm: refuse } });

      expect(statuses(again)).toEqual([
        ["src/orders/model.ts", "unchanged"],
        ["src/orders/table.sql", "unchanged"],
      ]);
    }));
});

describe("a JSON file a formatter has laid out its own way", () => {
  const snapshot = (migrations: readonly string[]): readonly GeneratedFile[] => [
    {
      path: "snapshot.json",
      content: `${JSON.stringify({ version: 1, migrations, tables: [] }, null, 2)}\n`,
    },
  ];

  it("is not taken for an edited one, and is left as the formatter left it", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await run({ files: snapshot(["0001_create_tasks.sql"]) });

      const reflowed = `${JSON.stringify(
        JSON.parse((await onDisk("src/orders/snapshot.json")) ?? "{}"),
        null,
        "\t",
      )}\n`;

      await edit("src/orders/snapshot.json", reflowed);

      const again = await run({ files: snapshot(["0001_create_tasks.sql"]) });

      // Any byte change to migrations/snapshot.json used to block every later
      // sync until --force.
      expect(statuses(again)).toEqual([["src/orders/snapshot.json", "unchanged"]]);
      expect(await onDisk("src/orders/snapshot.json")).toBe(reflowed);
      // Reported as it is on disk, not as formation would have laid it out.
      expect(again.kind === "delivered" && again.files[0]?.content).toBe(reflowed);
    }));

  it("is still regenerated when the value it holds has to change", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await run({ files: snapshot(["0001_create_tasks.sql"]) });
      await edit(
        "src/orders/snapshot.json",
        JSON.stringify(JSON.parse((await onDisk("src/orders/snapshot.json")) ?? "{}")),
      );

      const next = await run({
        files: snapshot(["0001_create_tasks.sql", "0002_alter_tasks.sql"]),
      });

      expect(statuses(next)).toEqual([["src/orders/snapshot.json", "written"]]);
      expect(await onDisk("src/orders/snapshot.json")).toContain("0002_alter_tasks.sql");
    }));
});

describe("the project's own files that change with a delivery", () => {
  const config: readonly GeneratedFile[] = [
    { path: "formation.config.json", content: '{"resources":[]}\n' },
  ];

  it("writes them as given, and keeps no record of them", () =>
    inProject(async ({ run, onDisk }) => {
      const delivery = await run({ alongside: config });

      expect(await onDisk("formation.config.json")).toBe('{"resources":[]}\n');
      // Not formation's file: never in the manifest, so never "edited".
      expect(
        Object.keys(parseManifest(await onDisk(".formation/manifest.json")).files),
      ).not.toContain("formation.config.json");
      expect(statuses(delivery).map(([path]) => path)).not.toContain("formation.config.json");
    }));

  it("does not write them when the delivery is refused", () =>
    inProject(async ({ run, onDisk, edit }) => {
      await run();
      await edit("src/orders/table.sql", "-- mine now\n");

      const delivery = await run({
        files: [{ path: "table.sql", content: "-- regenerated\n" }],
        alongside: config,
      });

      expect(delivery.kind).toBe("blocked");
      expect(await onDisk("formation.config.json")).toBeUndefined();
    }));

  it("does not write them on a dry run", () =>
    inProject(async ({ run, onDisk }) => {
      await run({ dryRun: true, alongside: config });

      expect(await onDisk("formation.config.json")).toBeUndefined();
    }));
});

describe("files a project run no longer generates", () => {
  const resource = (name: string): readonly GeneratedFile[] => [
    { path: `src/resources/${name}/model.ts`, content: `export const ${name} = 1;\n` },
    { path: `src/resources/${name}/table.sql`, content: `-- ${name}\n` },
  ];
  const app = (names: readonly string[]): GeneratedFile => ({
    path: "src/app.ts",
    content: `export const resources = ${JSON.stringify(names)};\n`,
  });
  const scope = { under: ["src/resources"], apart: [], yielded: [] };

  /** A project run: everything in it is generated from the config. */
  const sync = (
    { cwd, run }: Project,
    names: readonly string[],
    options: RunOptions = {},
  ): Promise<Delivery> => {
    const generated = [...names.flatMap(resource), app(names)];

    return run({
      files: generated,
      folder: cwd,
      project: { generated: generated.map((file) => file.path), prune: scope },
      ...options,
    });
  };

  const removed = (delivery: Delivery): readonly string[] =>
    statuses(delivery)
      .filter(([, status]) => status === "removed")
      .map(([path]) => path);

  it("removes a resource's files when nobody edited them, and its empty folder", () =>
    inProject(async (project) => {
      await sync(project, ["tasks", "customers"]);

      const delivery = await sync(project, ["tasks"]);

      // They were left behind, still compiled by the project, and never
      // regenerated again, while the run reported plain success.
      expect(removed(delivery)).toEqual([
        "src/resources/customers/model.ts",
        "src/resources/customers/table.sql",
      ]);
      expect(await project.listing()).toEqual([
        ".formation/manifest.json",
        "src/app.ts",
        "src/resources/tasks/model.ts",
        "src/resources/tasks/table.sql",
      ]);
      expect(await readdir(join(project.cwd, "src", "resources"))).toEqual(["tasks"]);
      expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);

      const manifest = parseManifest(await project.onDisk(".formation/manifest.json"));

      expect(Object.keys(manifest.files).filter((key) => key.includes("customers"))).toEqual([]);
      expect(manifest.fromConfig).toEqual([
        "src/resources/tasks/model.ts",
        "src/resources/tasks/table.sql",
        "src/app.ts",
      ]);
    }));

  it("removes a resource's folder when it holds another, as it does where a form was written", () =>
    inProject(async ({ cwd, run }) => {
      const formed = (names: readonly string[]): readonly GeneratedFile[] => [
        ...names.flatMap(resource),
        ...names.map((name) => ({
          path: `src/resources/${name}/Form/index.ts`,
          content: `export const ${name}Form = 1;\n`,
        })),
        app(names),
      ];
      const sync = (names: readonly string[]): Promise<Delivery> =>
        run({
          files: formed(names),
          folder: cwd,
          project: { generated: formed(names).map((file) => file.path), prune: scope },
        });

      await sync(["tasks", "customers"]);
      await sync(["tasks"]);

      // The inner folder went and the outer one stayed, empty: it was asked
      // to go while the inner one was still in it.
      expect(await readdir(join(cwd, "src", "resources"))).toEqual(["tasks"]);
      expect(await readdir(join(cwd, "src", "resources", "tasks"))).toEqual([
        "Form",
        "model.ts",
        "table.sql",
      ]);
    }));

  it("leaves an edited one where it is, says so once, and from then on it is the project's", () =>
    inProject(async (project) => {
      await sync(project, ["tasks", "customers"]);
      await project.edit("src/resources/customers/model.ts", "// mine now\n");

      const delivery = await sync(project, ["tasks"]);

      expect(removed(delivery)).toEqual(["src/resources/customers/table.sql"]);
      expect(await project.onDisk("src/resources/customers/model.ts")).toBe("// mine now\n");
      expect(delivery.kind === "delivered" && delivery.diagnostics).toMatchObject([
        { severity: "warning", code: "run/left-in-place" },
      ]);
      expect(delivery.kind === "delivered" ? delivery.diagnostics[0]?.message : "").toContain(
        "src/resources/customers/model.ts",
      );

      const again = await sync(project, ["tasks"]);

      expect(again.kind === "delivered" && again.diagnostics).toEqual([]);
    }));

  it("leaves an edited one even when forced: force overwrites, it does not delete", () =>
    inProject(async (project) => {
      await sync(project, ["tasks", "customers"]);
      await project.edit("src/resources/customers/model.ts", "// mine now\n");
      await sync(project, ["tasks"], { force: true });

      expect(await project.onDisk("src/resources/customers/model.ts")).toBe("// mine now\n");
    }));

  it("reports what a dry run would remove, and removes nothing", () =>
    inProject(async (project) => {
      await sync(project, ["tasks", "customers"]);

      const before = await project.listing();
      const delivery = await sync(project, ["tasks"], { dryRun: true });

      expect(removed(delivery)).toEqual([
        "src/resources/customers/model.ts",
        "src/resources/customers/table.sql",
      ]);
      expect(await project.listing()).toEqual(before);
    }));

  it("removes nothing when the run is refused", () =>
    inProject(async (project) => {
      await sync(project, ["tasks", "customers"]);
      await project.edit("src/app.ts", "// mine now\n");

      const delivery = await sync(project, ["tasks"]);

      expect(delivery.kind).toBe("blocked");
      expect(await project.onDisk("src/resources/customers/model.ts")).toBe(
        "export const customers = 1;\n",
      );
    }));

  it("never removes what a run of another kind wrote into the same directory", () =>
    inProject(async (project) => {
      // `formation resource --out src/resources`, or a form generated beside
      // the resources: recorded in the same manifest, not from the config.
      await project.run({ files: resource("orders"), folder: project.cwd });
      await sync(project, ["tasks", "customers"]);

      const delivery = await sync(project, ["tasks"]);

      expect(removed(delivery)).not.toContain("src/resources/orders/model.ts");
      expect(await project.onDisk("src/resources/orders/model.ts")).toBe(
        "export const orders = 1;\n",
      );
    }));

  it("removes a folder that was emptied of folders and never held a file of its own", () =>
    inProject(async ({ cwd, run }) => {
      const deep = (names: readonly string[]): readonly GeneratedFile[] => [
        ...names.flatMap(resource),
        ...names.map((name) => ({
          path: `src/resources/${name}/Form/deep/only/field.ts`,
          content: `export const ${name}Field = 1;\n`,
        })),
        app(names),
      ];
      const sync = (names: readonly string[]): Promise<Delivery> =>
        run({
          files: deep(names),
          folder: cwd,
          project: { generated: deep(names).map((file) => file.path), prune: scope },
        });

      await sync(["tasks", "customers"]);
      await sync(["tasks"]);

      // Only the direct parent of a removed file was tried, so `only` went
      // and `deep`, `Form` and `customers` stayed, each holding a folder.
      expect(await readdir(join(cwd, "src", "resources"))).toEqual(["tasks"]);
      expect(await readdir(join(cwd, "src", "resources", "tasks", "Form", "deep"))).toEqual([
        "only",
      ]);
    }));

  it("never removes the directory the config names, though every resource has left it", () =>
    inProject(async (project) => {
      await sync(project, ["tasks"]);
      await sync(project, []);

      // Where the next resource goes, and in a Rust project where `mod.rs` is.
      expect(await readdir(join(project.cwd, "src"))).toEqual(["app.ts", "resources"]);
      expect(await readdir(join(project.cwd, "src", "resources"))).toEqual([]);
    }));

  /**
   * Whether the disk these tests run on takes two cases of a name for one
   * file. Asked of the directory the test is in and not of the platform: a
   * macOS volume is of either kind, and so is a Windows directory.
   */
  const foldsCase = async (cwd: string): Promise<boolean> => {
    await writeFile(join(cwd, "Probe.txt"), "", "utf8");

    const folds = await stat(join(cwd, "probe.txt")).then(
      () => true,
      () => false,
    );

    await rm(join(cwd, "Probe.txt"));

    return folds;
  };

  describe("when the config has moved where it writes", () => {
    /** A project run that puts its resources under `out` and its module at `module`. */
    const placed = (
      { cwd, run }: Project,
      out: string,
      module: string | undefined,
      options: RunOptions = {},
    ): Promise<Delivery> => {
      const generated = [
        { path: `${out}/tasks/model.ts`, content: "export const tasks = 1;\n" },
        { path: `${out}/tasks/Form/index.ts`, content: "export const form = 1;\n" },
        ...(module === undefined ? [] : [{ path: module, content: "export const pages = 1;\n" }]),
      ];

      return run({
        files: generated,
        folder: cwd,
        project: {
          generated: generated.map((file) => file.path),
          prune: { under: [out], apart: [], yielded: [] },
        },
        ...options,
      });
    };

    it("removes what the last run wrote at the old place, and the old directory with it", () =>
      inProject(async (project) => {
        await project.edit("web/package.json", "{}\n");
        await placed(project, "web/src/resources", "web/src/web/pages.ts");

        const delivery = await placed(project, "web/src/generated", "web/src/web/pages.ts");

        // Out of scope by the edit that made them stale: they stayed, were
        // dropped from the record, and no later run removed them either.
        expect(removed(delivery)).toEqual([
          "web/src/resources/tasks/model.ts",
          "web/src/resources/tasks/Form/index.ts",
        ]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
        expect(await readdir(join(project.cwd, "web", "src"))).toEqual(["generated", "web"]);

        const manifest = parseManifest(await project.onDisk(".formation/manifest.json"));

        expect(Object.keys(manifest.files).filter((key) => key.includes("resources"))).toEqual([]);
        expect(manifest.folders).toEqual(["web/src/generated"]);
        // And the run after has nothing left to do about it.
        expect(removed(await placed(project, "web/src/generated", "web/src/web/pages.ts"))).toEqual(
          [],
        );
      }));

    it("removes a module the config no longer names, and leaves the folder it was in", () =>
      inProject(async (project) => {
        await placed(project, "web/src/resources", "web/src/web/pages.ts");

        const delivery = await placed(project, "web/src/resources", undefined);

        expect(removed(delivery)).toEqual(["web/src/web/pages.ts"]);
        // Not a directory the config named for what it generates: a module is
        // put among the project's own files, and its folder is the project's.
        expect(await readdir(join(project.cwd, "web", "src"))).toEqual(["resources", "web"]);
      }));

    it("leaves the folders above the old directory, empty or not: the project made those", () =>
      inProject(async (project) => {
        await placed(project, "front/src/resources", undefined);
        await placed(project, "web/src/resources", undefined);

        expect(await readdir(join(project.cwd, "front"))).toEqual(["src"]);
        expect(await readdir(join(project.cwd, "front", "src"))).toEqual([]);
      }));

    it("leaves an edited file at the old place, forced or not, and the folders that hold it", () =>
      inProject(async (project) => {
        await placed(project, "web/src/resources", undefined);
        await project.edit("web/src/resources/tasks/model.ts", "// mine now\n");

        const delivery = await placed(project, "web/src/generated", undefined, { force: true });

        expect(removed(delivery)).toEqual(["web/src/resources/tasks/Form/index.ts"]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toMatchObject([
          { severity: "warning", code: "run/left-in-place" },
        ]);
        expect(await project.onDisk("web/src/resources/tasks/model.ts")).toBe("// mine now\n");
        expect(await readdir(join(project.cwd, "web", "src", "resources", "tasks"))).toEqual([
          "model.ts",
        ]);
      }));

    it("reports under a dry run what it would remove from the old place, and removes nothing", () =>
      inProject(async (project) => {
        await placed(project, "web/src/resources", "web/src/web/pages.ts");

        const before = await project.listing();
        const delivery = await placed(project, "web/src/generated", undefined, { dryRun: true });

        expect(removed(delivery)).toEqual([
          "web/src/resources/tasks/model.ts",
          "web/src/resources/tasks/Form/index.ts",
          "web/src/web/pages.ts",
        ]);
        expect(await project.listing()).toEqual(before);
      }));

    it("removes the files and not the old directory where the manifest was written before directories were recorded", () =>
      inProject(async (project) => {
        await placed(project, "web/src/resources", undefined);

        const { folders: _folders, ...earlier } = parseManifest(
          await project.onDisk(".formation/manifest.json"),
        );

        await project.edit(".formation/manifest.json", JSON.stringify(earlier));

        const delivery = await placed(project, "web/src/generated", undefined);

        // It says which files came from the config, as it always did, and
        // not which directory was formation's to fill: so no directory
        // outside the ones named now is taken for one.
        expect(removed(delivery)).toEqual([
          "web/src/resources/tasks/model.ts",
          "web/src/resources/tasks/Form/index.ts",
        ]);
        expect(await readdir(join(project.cwd, "web", "src"))).toEqual(["generated", "resources"]);
        expect(await project.listing()).toEqual([
          ".formation/manifest.json",
          "web/src/generated/tasks/Form/index.ts",
          "web/src/generated/tasks/model.ts",
        ]);
      }));

    it("records the directories on a run that removes nothing, for the first run that does", () =>
      inProject(async (project) => {
        const generated = [{ path: "src/resources/tasks/model.ts", content: "export {};\n" }];

        // What `create` does.
        await project.run({
          files: generated,
          folder: project.cwd,
          project: {
            generated: generated.map((file) => file.path),
            folders: ["src/resources"],
          },
        });
        await placed(project, "src/api", undefined);

        expect(await readdir(join(project.cwd, "src"))).toEqual(["api"]);
      }));

    it("removes nothing when the places changed only in case, on a disk where that is no change of place", () =>
      inProject(async (project) => {
        const folds = await foldsCase(project.cwd);

        await placed(project, "src/resources", "src/app.ts");

        const delivery = await placed(project, "src/Resources", "src/App.ts");
        const old = [
          "src/resources/tasks/model.ts",
          "src/resources/tasks/Form/index.ts",
          "src/app.ts",
        ];

        // Where the two spellings are one place, the files the record names
        // are the files this run writes. They were removed as orphans, in the
        // run that had just reported every one of them as current.
        expect(removed(delivery)).toEqual(folds ? [] : old);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
        expect(await project.onDisk("src/Resources/tasks/model.ts")).toBe(
          "export const tasks = 1;\n",
        );
        expect(await project.onDisk("src/Resources/tasks/Form/index.ts")).toBe(
          "export const form = 1;\n",
        );
        expect(await project.onDisk("src/App.ts")).toBe("export const pages = 1;\n");
        // And where they are two, the old one is a real second folder, and
        // is not left behind for a guess about case.
        expect(await readdir(join(project.cwd, "src"))).toEqual(
          folds ? ["app.ts", "resources"] : ["App.ts", "Resources"],
        );

        const manifest = parseManifest(await project.onDisk(".formation/manifest.json"));

        // Recorded under the spelling the config uses now, and only that one.
        expect(Object.keys(manifest.files).sort()).toEqual([
          "src/App.ts",
          "src/Resources/tasks/Form/index.ts",
          "src/Resources/tasks/model.ts",
        ]);
        expect(manifest.folders).toEqual(["src/Resources"]);
        expect(statuses(await placed(project, "src/Resources", "src/App.ts"))).toEqual([
          ["src/Resources/tasks/model.ts", "unchanged"],
          ["src/Resources/tasks/Form/index.ts", "unchanged"],
          ["src/App.ts", "unchanged"],
        ]);
      }));

    it("still removes the old directory after a file in it could not be removed the first time", () =>
      inProject(async (project) => {
        await placed(project, "web/src/resources", undefined);

        /** A disk that will not remove one file, as one held open elsewhere is not. */
        const holding: Disk = {
          ...fs,
          rm: (path, options) =>
            String(path).endsWith("model.ts")
              ? Promise.reject(
                  Object.assign(new Error("EBUSY: held open elsewhere"), { code: "EBUSY" }),
                )
              : fs.rm(path, options),
        };
        const first = await placed(project, "web/src/generated", undefined, { disk: holding });
        const recorded = async (): Promise<readonly string[] | undefined> =>
          parseManifest(await project.onDisk(".formation/manifest.json")).folders;

        expect(removed(first)).toEqual(["web/src/resources/tasks/Form/index.ts"]);
        expect(first.kind === "delivered" && first.diagnostics).toMatchObject([
          { severity: "warning", code: "run/left-in-place" },
        ]);
        // The file is tried again, which it always was. The directory it is
        // in was forgotten by then, and stayed behind empty.
        expect(await recorded()).toEqual(["web/src/generated", "web/src/resources"]);

        const second = await placed(project, "web/src/generated", undefined);

        expect(removed(second)).toEqual(["web/src/resources/tasks/model.ts"]);
        expect(await readdir(join(project.cwd, "web", "src"))).toEqual(["generated"]);
        expect(await recorded()).toEqual(["web/src/generated"]);
      }));
  });

  describe("a module the config has stopped naming", () => {
    const said = (key: string): string => `${key} is the project's now`;
    const unrecorded = (count: number, listed: string): string => `${count} left: ${listed}`;

    /** A project run whose `app`, when it has one, is `module`: taken out, it is handed over. */
    const mounted = (
      { cwd, run }: Project,
      module: string | undefined,
      names: readonly string[] = ["tasks"],
      out = "src/resources",
    ): Promise<Delivery> => {
      const generated = [
        ...names.map((name) => ({
          path: `${out === "" ? "" : `${out}/`}${name}/model.ts`,
          content: `export const ${name} = 1;\n`,
        })),
        ...(module === undefined ? [] : [{ path: module, content: "export const app = 1;\n" }]),
      ];

      return run({
        files: generated,
        folder: cwd,
        project: {
          generated: generated.map((file) => file.path),
          named: module === undefined ? {} : { "server.app": module },
          prune: {
            under: [out],
            apart: [],
            yielded: module === undefined ? [{ name: "server.app", said, unrecorded }] : [],
          },
        },
      });
    };

    it("is handed to the project when its key was taken out: left, said in a note, and off the record", () =>
      inProject(async (project) => {
        await mounted(project, "src/app.ts", ["tasks", "customers"]);

        const delivery = await mounted(project, undefined, ["tasks"]);

        // Everything else the run stopped writing goes as it did.
        expect(removed(delivery)).toEqual(["src/resources/customers/model.ts"]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([
          { severity: "info", code: "run/left-in-place", message: said("src/app.ts") },
        ]);
        expect(await project.onDisk("src/app.ts")).toBe("export const app = 1;\n");

        const manifest = parseManifest(await project.onDisk(".formation/manifest.json"));

        expect(Object.keys(manifest.files)).toEqual(["src/resources/tasks/model.ts"]);
        expect(manifest.fromConfig).toEqual(["src/resources/tasks/model.ts"]);
        expect(manifest.named).toEqual({});

        // Said once. From here on the file is one the project wrote.
        const after = await mounted(project, undefined, ["tasks"]);

        expect(after.kind === "delivered" && after.diagnostics).toEqual([]);
        expect(await project.onDisk("src/app.ts")).toBe("export const app = 1;\n");
      }));

    it("is said under a dry run as well, with nothing done", () =>
      inProject(async (project) => {
        await mounted(project, "src/app.ts");

        const before = await project.onDisk(".formation/manifest.json");
        // The same run, asked only what it would do.
        const planning: Project = {
          ...project,
          run: (options) => project.run({ ...options, dryRun: true }),
        };
        const delivery = await mounted(planning, undefined);

        expect(removed(delivery)).toEqual([]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toMatchObject([
          { severity: "info", message: said("src/app.ts") },
        ]);
        expect(await project.onDisk(".formation/manifest.json")).toBe(before);
      }));

    it("is removed when its key names another file: a module that moved is written there", () =>
      inProject(async (project) => {
        await mounted(project, "src/app.ts");

        const delivery = await mounted(project, "src/server/app.ts");

        expect(removed(delivery)).toEqual(["src/app.ts"]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
        expect(await project.onDisk("src/app.ts")).toBeUndefined();
        expect(parseManifest(await project.onDisk(".formation/manifest.json")).named).toEqual({
          "server.app": "src/server/app.ts",
        });
      }));

    it("is left under a manifest written before the file a key named was recorded", () =>
      inProject(async (project) => {
        await mounted(project, "src/app.ts", ["tasks", "customers"]);

        const { named: _named, ...earlier } = parseManifest(
          await project.onDisk(".formation/manifest.json"),
        );

        await project.edit(".formation/manifest.json", JSON.stringify(earlier));

        const delivery = await mounted(project, undefined, ["tasks"]);

        // Which file was the module is not on record, so nothing outside the
        // directories of resources is removed by the run that drops the key.
        // And it is not said to have been the module, which nothing shows.
        expect(removed(delivery)).toEqual(["src/resources/customers/model.ts"]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([
          { severity: "warning", code: "run/left-in-place", message: unrecorded(1, "src/app.ts") },
        ]);
        expect(await project.onDisk("src/app.ts")).toBe("export const app = 1;\n");

        const manifest = parseManifest(await project.onDisk(".formation/manifest.json"));

        // The record is brought up to date by the run, so it is said once.
        expect(manifest.named).toEqual({});
        expect(Object.keys(manifest.files)).toEqual(["src/resources/tasks/model.ts"]);

        const after = await mounted(project, undefined, ["tasks"]);

        expect(after.kind === "delivered" && after.diagnostics).toEqual([]);
      }));

    it("says one thing of every file such a record cannot place, and of none that it was the module", () =>
      inProject(async (project) => {
        const names = ["a", "b", "c", "d", "e", "f", "g"];

        // No module, then or now: every project an earlier version made
        // without the key, whose record says nothing of which file was one.
        await mounted(project, undefined, names);

        const {
          named: _named,
          folders: _folders,
          ...earlier
        } = parseManifest(await project.onDisk(".formation/manifest.json"));

        await project.edit(".formation/manifest.json", JSON.stringify(earlier));

        const before = await project.listing();
        const delivery = await mounted(project, undefined, names, "src/api");

        // Seven notes said of seven files of resources that each was the
        // module the project had taken over. Nothing is removed, as nothing
        // was by the version that wrote the record, and that is what is said.
        expect(removed(delivery)).toEqual([]);
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([
          {
            severity: "warning",
            code: "run/left-in-place",
            message: unrecorded(
              7,
              "src/resources/a/model.ts, src/resources/b/model.ts, src/resources/c/model.ts, src/resources/d/model.ts, src/resources/e/model.ts and 2 more",
            ),
          },
        ]);
        expect((await project.listing()).filter((path) => before.includes(path))).toEqual(before);

        const after = await mounted(project, undefined, names, "src/api");

        expect(after.kind === "delivered" && after.diagnostics).toEqual([]);
      }));

    it("takes none of its folders with it, though the resources are written to the project's root", () =>
      inProject(async (project) => {
        await mounted(project, "lib/mod/app.ts", ["tasks", "customers"], "");

        const delivery = await mounted(project, "src/app.ts", ["tasks"], "");

        expect(removed(delivery)).toEqual(["customers/model.ts", "lib/mod/app.ts"]);
        // With the root named, every folder is under a directory the config
        // names, and `lib/mod` and `lib` went with the module. A module is
        // put in a folder the project chose, and that folder is the project's.
        expect(await readdir(join(project.cwd, "lib"))).toEqual(["mod"]);
        expect(await readdir(join(project.cwd, "lib", "mod"))).toEqual([]);
        // A resource's folder is formation's, there as anywhere.
        expect((await readdir(project.cwd)).sort()).toEqual([".formation", "lib", "src", "tasks"]);
      }));
  });

  describe("what a manifest cannot get removed", () => {
    // A manifest is a file in a checkout: merged, edited, and written by
    // whoever sent the pull request. Each test below says more in one than
    // any run recorded, with the true hash of the file it points at, which is
    // all that stood between that file and a `sync`.

    const manifestOf = async (project: Project): Promise<Manifest> =>
      parseManifest(await project.onDisk(".formation/manifest.json"));

    /** The manifest of a project, claiming more files as generated from the config. */
    const recording = async (
      project: Project,
      more: Readonly<Record<string, string>>,
      folders: readonly string[] = [],
    ): Promise<void> => {
      const manifest = await manifestOf(project);

      await project.edit(
        ".formation/manifest.json",
        JSON.stringify({
          ...manifest,
          files: {
            ...manifest.files,
            ...Object.fromEntries(
              Object.entries(more).map(([key, content]) => [key, hashOf(content)]),
            ),
          },
          fromConfig: [...(manifest.fromConfig ?? []), ...Object.keys(more)],
          folders: [...(manifest.folders ?? []), ...folders],
        }),
      );
    };

    /** The same, with each file put where its key leads, however the key is spelt. */
    const claiming = async (
      project: Project,
      more: Readonly<Record<string, string>>,
      folders: readonly string[] = [],
    ): Promise<void> => {
      await Promise.all(
        Object.entries(more).map(async ([key, content]) => {
          await mkdir(dirname(resolve(project.cwd, key)), { recursive: true });
          await writeFile(resolve(project.cwd, key), content, "utf8");
        }),
      );
      await recording(project, more, folders);
    };

    /** What is where each key leads, as `claiming` put it there. */
    const reached = (
      project: Project,
      keys: readonly string[],
    ): Promise<readonly (string | undefined)[]> =>
      Promise.all(
        keys.map((key) => readFile(resolve(project.cwd, key), "utf8").catch(() => undefined)),
      );

    const warnings = (delivery: Delivery): readonly string[] =>
      delivery.kind === "delivered"
        ? delivery.diagnostics
            .filter((diagnostic) => diagnostic.severity === "warning")
            .map((diagnostic) => diagnostic.message)
        : [];

    /**
     * A directory beside the project and so outside it, for what must still
     * be there afterwards. Named after the project, and removed with it.
     */
    const withBeside = async (
      project: Project,
      body: (name: string) => Promise<void>,
    ): Promise<void> => {
      const name = `${basename(project.cwd)}-beside`;

      try {
        await body(name);
      } finally {
        await rm(join(dirname(project.cwd), name), { recursive: true, force: true });
      }
    };

    it("follows no entry that is not a path as formation records one, and says so once", () =>
      inProject((project) =>
        withBeside(project, async (name) => {
          await sync(project, ["tasks"]);

          const forged = {
            // Out of the project from inside it.
            [`src/../../${name}/b.txt`]: "b\n",
            [`src/resources/../../../${name}/top.txt`]: "top\n",
            // By the other slash, and from the top of the drive.
            [`..\\${name}\\c.txt`]: "c\n",
            [join(dirname(project.cwd), name, "d.txt").replace(/^[A-Za-z]:/, "")]: "d\n",
            // The only file of a directory outside, which then went as well.
            [`src/resources/../../../${name}/emptyish/only.txt`]: "only\n",
          };

          await claiming(project, forged, [`src/../../${name}/emptyish`, `../${name}/emptyish`]);

          const delivery = await sync(project, ["tasks"]);
          const [warning, ...others] = warnings(delivery);

          expect(removed(delivery)).toEqual([]);
          expect(await reached(project, Object.keys(forged))).toEqual(Object.values(forged));
          expect(others).toEqual([]);
          expect(warning).toContain("edited or merged by hand");
          expect(
            Object.keys(forged).filter((key) => warning?.includes(JSON.stringify(key)) !== true),
          ).toEqual([]);

          const manifest = await manifestOf(project);

          // Said once: the entries are gone from the record with the warning.
          expect(Object.keys(forged).filter((key) => key in manifest.files)).toEqual([]);
          expect(manifest.fromConfig?.filter((key) => key in forged)).toEqual([]);
          expect(manifest.folders).toEqual(["src/resources"]);
          expect(warnings(await sync(project, ["tasks"]))).toEqual([]);
        }),
      ));

    it("does not take another spelling of a file this run writes for one it stopped writing", () =>
      inProject(async (project) => {
        await sync(project, ["tasks"]);

        // The files the run reports as unchanged, and removed in the same breath.
        const forged = {
          "./src/resources/tasks/model.ts": "export const tasks = 1;\n",
          "src//resources/tasks/table.sql": "-- tasks\n",
          "src/resources/../app.ts": 'export const resources = ["tasks"];\n',
        };

        await recording(project, forged);

        const delivery = await sync(project, ["tasks"]);

        expect(removed(delivery)).toEqual([]);
        expect(statuses(delivery).map(([, status]) => status)).toEqual([
          "unchanged",
          "unchanged",
          "unchanged",
        ]);
        expect(await reached(project, Object.keys(forged))).toEqual(Object.values(forged));
        expect(warnings(delivery)).toHaveLength(1);
      }));

    it("does not take another case of a file this run writes for one it stopped writing, whatever the disk", () =>
      inProject(async (project) => {
        const folds = await foldsCase(project.cwd);

        await sync(project, ["tasks"]);
        // Recorded and not written: where case tells names apart, nothing is
        // at these paths, and where it does not, the run's own files are.
        await recording(
          project,
          {
            "SRC/resources/tasks/model.ts": "export const tasks = 1;\n",
            "src/Resources/Tasks/table.sql": "-- tasks\n",
            "src/APP.ts": 'export const resources = ["tasks"];\n',
          },
          ["SRC/resources", "src/Resources"],
        );

        const before = await project.listing();
        const delivery = await sync(project, ["tasks"]);

        expect(removed(delivery)).toEqual([]);
        // Nothing to say either: on the one disk they are this run's files,
        // on the other they were never there.
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
        expect(await project.listing()).toEqual(before);
        expect(await project.onDisk("SRC/resources/tasks/model.ts")).toBe(
          folds ? "export const tasks = 1;\n" : undefined,
        );
        expect(Object.keys((await manifestOf(project)).files).sort()).toEqual([
          "src/app.ts",
          "src/resources/tasks/model.ts",
          "src/resources/tasks/table.sql",
        ]);
      }));

    it("takes no directory for a file it stopped writing, and says so once and not on every run", () =>
      inProject(async (project) => {
        await sync(project, ["tasks"]);
        await project.edit("schemas/task.json", "{}\n");
        // Each is a directory, named where a run only ever names files.
        await recording(project, { schemas: "anything\n", src: "anything\n" });

        const delivery = await sync(project, ["tasks"]);

        // Read as a file, each failed to be read, and what could not be
        // checked is tried again: the same warning from every run after.
        expect(removed(delivery)).toEqual([]);
        expect(warnings(delivery)).toHaveLength(1);
        expect(warnings(delivery)[0]).toContain('names "schemas", "src" among the files');
        expect(warnings(delivery)[0]).toContain("those are directories");
        expect(await project.onDisk("schemas/task.json")).toBe("{}\n");

        const manifest = await manifestOf(project);

        expect(manifest.fromConfig?.filter((key) => key === "schemas" || key === "src")).toEqual(
          [],
        );
        expect("schemas" in manifest.files || "src" in manifest.files).toBe(false);
        expect(warnings(await sync(project, ["tasks"]))).toEqual([]);
      }));

    it("is believed about a file in the project only as far as the file is exactly what it records", () =>
      inProject(async (project) => {
        await sync(project, ["tasks"]);
        // Neither was ever generated. One is as the manifest says, to the byte.
        await claiming(project, { "notes/kept.txt": "theirs\n", "notes/exact.txt": "exact\n" });
        await project.edit("notes/kept.txt", "theirs, and not what the manifest says\n");

        const delivery = await sync(project, ["tasks"], { force: true });

        // What is left for a manifest to do: a file inside the project, no
        // link on the way, whose content it records exactly.
        expect(removed(delivery)).toEqual(["notes/exact.txt"]);
        expect(await project.onDisk("notes/kept.txt")).toBe(
          "theirs, and not what the manifest says\n",
        );
        expect(warnings(delivery)).toHaveLength(1);
        expect(warnings(delivery)[0]).toContain("notes/kept.txt");
        // And never the folder, which no config named.
        expect(await readdir(join(project.cwd, "notes"))).toEqual(["kept.txt"]);
      }));

    it("leaves everything in the migrations directory, whatever is recorded of it and however it is spelt", () =>
      inProject(async (project) => {
        await sync(project, ["tasks"]);
        await claiming(project, {
          "migrations/0001_create_tasks.sql": "-- tasks\n",
          "migrations/snapshot.json": '{"tables":[]}\n',
        });
        // The same two files again, as a disk that folds case would lead to
        // them and as a path that goes round would.
        await recording(project, {
          "Migrations/0001_create_tasks.sql": "-- tasks\n",
          "MIGRATIONS/snapshot.json": '{"tables":[]}\n',
          "src/../migrations/snapshot.json": '{"tables":[]}\n',
        });

        const generated = [...resource("tasks"), app(["tasks"])];
        const delivery = await project.run({
          files: generated,
          folder: project.cwd,
          project: {
            generated: generated.map((file) => file.path),
            prune: { under: ["src/resources"], apart: ["migrations"], yielded: [] },
          },
        });

        expect(removed(delivery)).toEqual([]);
        expect(await project.onDisk("migrations/0001_create_tasks.sql")).toBe("-- tasks\n");
        expect(await project.onDisk("migrations/snapshot.json")).toBe('{"tables":[]}\n');
        // Only the path that goes round is said: the others are the
        // migrations directory, or nothing at all.
        expect(warnings(delivery)).toHaveLength(1);
        expect(warnings(delivery)[0]).toContain('"src/../migrations/snapshot.json"');
      }));

    it("leaves formation's own records, however the directory is spelt", () =>
      inProject(async (project) => {
        await sync(project, ["tasks"]);
        await claiming(project, { ".formation/notes.txt": "kept\n" });
        await recording(project, { ".Formation/notes.txt": "kept\n" });

        const delivery = await sync(project, ["tasks"]);

        expect(removed(delivery)).toEqual([]);
        expect(await project.onDisk(".formation/notes.txt")).toBe("kept\n");
        expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
      }));

    it("removes nothing through a link, and never the link", (context) =>
      inProject((project) =>
        withBeside(project, async (name) => {
          const elsewhere = join(dirname(project.cwd), name);

          await sync(project, ["tasks"]);
          await mkdir(join(elsewhere, "deep"), { recursive: true });
          await writeFile(join(elsewhere, "victim.txt"), "theirs\n", "utf8");
          await writeFile(join(elsewhere, "deep", "victim.txt"), "theirs too\n", "utf8");

          // A junction on Windows, where making one needs no privilege; a
          // symbolic link anywhere else.
          const made = await symlink(
            elsewhere,
            join(project.cwd, "src", "linked"),
            "junction",
          ).then(
            () => true,
            () => false,
          );

          if (!made) {
            context.skip("this environment cannot create a junction or a symbolic link");
            return;
          }

          await recording(
            project,
            {
              "src/linked/victim.txt": "theirs\n",
              "src/linked/deep/victim.txt": "theirs too\n",
            },
            // Named as a directory formation filled, which is how the
            // junction itself came to be removed.
            ["src/linked", "src/linked/deep"],
          );

          const delivery = await sync(project, ["tasks"]);

          expect(removed(delivery)).toEqual([]);
          expect(await readFile(join(elsewhere, "victim.txt"), "utf8")).toBe("theirs\n");
          expect(await readFile(join(elsewhere, "deep", "victim.txt"), "utf8")).toBe(
            "theirs too\n",
          );
          expect((await lstat(join(project.cwd, "src", "linked"))).isSymbolicLink()).toBe(true);
          expect(warnings(delivery)).toHaveLength(1);
          expect(warnings(delivery)[0]).toContain("src/linked/victim.txt");
          expect(warnings(delivery)[0]).toContain("is a link");
          // Said once, and then they are no longer on record.
          expect(warnings(await sync(project, ["tasks"]))).toEqual([]);
          expect(await readFile(join(elsewhere, "victim.txt"), "utf8")).toBe("theirs\n");
        }),
      ));

    /** A project run that puts its resources in `directory`, wherever the config has put that. */
    const shared = (
      project: Project,
      directory: string,
      names: readonly string[],
      within?: string,
    ): Promise<Delivery> => {
      const generated = names.map((name) => ({
        path: `${directory}/${name}/model.ts`,
        content: `export const ${name} = 1;\n`,
      }));

      return project.run({
        files: generated,
        folder: project.cwd,
        ...(within === undefined ? {} : { within }),
        project: {
          generated: generated.map((file) => file.path),
          prune: { under: [directory], apart: [], yielded: [] },
        },
      });
    };

    const NO_LINK = "this environment cannot create a junction or a symbolic link";

    /**
     * A link at `at`, a path from the project, to the directory `to`: a
     * junction on Windows, where making one needs no privilege, and a
     * symbolic link anywhere else. False where neither can be made.
     */
    const linkedTo = async (project: Project, at: string, to: string): Promise<boolean> => {
      await mkdir(to, { recursive: true });
      await mkdir(dirname(join(project.cwd, at)), { recursive: true });

      return symlink(to, join(project.cwd, at), "junction").then(
        () => true,
        () => false,
      );
    };

    const isLink = async (project: Project, at: string): Promise<boolean> =>
      (await lstat(join(project.cwd, at))).isSymbolicLink();

    describe("where a directory the config names is a link", () => {
      it("removes through it, as the same run writes through it, and never removes the link", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const target = join(dirname(project.cwd), name, "pkg-gen");

            if (!(await linkedTo(project, "gen", target))) return context.skip(NO_LINK);

            await shared(project, "gen", ["tasks", "customers"]);
            // Beside the generated folders where they really are, and nobody's but theirs.
            await writeFile(join(target, "CANARY.txt"), "theirs\n", "utf8");

            const delivery = await shared(project, "gen", ["tasks"]);

            // `"out": "gen"`, a junction to a package beside the project. It
            // was written through on every run and never removed through,
            // and the files left were dropped from the record as well.
            expect(removed(delivery)).toEqual(["gen/customers/model.ts"]);
            expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
            expect(await readdir(target)).toEqual(["CANARY.txt", "tasks"]);
            expect(await readFile(join(target, "CANARY.txt"), "utf8")).toBe("theirs\n");
            expect(await isLink(project, "gen")).toBe(true);

            // Emptied of everything a run wrote, the link is still there.
            expect(removed(await shared(project, "gen", []))).toEqual(["gen/tasks/model.ts"]);
            expect(await readdir(target)).toEqual(["CANARY.txt"]);
            expect(await isLink(project, "gen")).toBe(true);
          }),
        ));

      it("still removes nothing through a link beneath it", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const elsewhere = join(dirname(project.cwd), name);

            await shared(project, "gen", ["tasks"]);

            if (!(await linkedTo(project, "gen/linked", elsewhere))) return context.skip(NO_LINK);

            await writeFile(join(elsewhere, "victim.txt"), "theirs\n", "utf8");
            await recording(project, { "gen/linked/victim.txt": "theirs\n" });

            const delivery = await shared(project, "gen", ["tasks"]);

            // The config's word is for the directory it names, and for
            // nothing a link inside that directory leads to.
            expect(removed(delivery)).toEqual([]);
            expect(await readFile(join(elsewhere, "victim.txt"), "utf8")).toBe("theirs\n");
            expect(await isLink(project, "gen/linked")).toBe(true);
            expect(warnings(delivery)).toHaveLength(1);
            expect(warnings(delivery)[0]).toContain("gen/linked/victim.txt");
            expect(warnings(delivery)[0]).toContain("is a link");
          }),
        ));

      it("removes nothing where it leads out of the directory the run is confined to", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const target = join(dirname(project.cwd), name, "pkg-gen");

            if (!(await linkedTo(project, "gen", target))) return context.skip(NO_LINK);

            await shared(project, "gen", ["tasks", "customers"]);

            // As it is spelt, `gen` is in the project. Where it leads is not,
            // and a confined run goes by where a path leads. With nothing
            // left to write there, what the run is asked is what it removes.
            const delivery = await shared(project, "gen", [], project.cwd);

            expect(removed(delivery)).toEqual([]);
            expect(await readdir(target)).toEqual(["customers", "tasks"]);
            expect(await readFile(join(target, "customers", "model.ts"), "utf8")).toBe(
              "export const customers = 1;\n",
            );
            expect(warnings(delivery)).toHaveLength(1);
            expect(warnings(delivery)[0]).toContain("gen/customers/model.ts");
          }),
        ));

      it("writes nothing where it leads out of the directory the run is confined to", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const target = join(dirname(project.cwd), name, "pkg-gen");

            if (!(await linkedTo(project, "gen", target))) return context.skip(NO_LINK);

            // A run somebody made at a terminal, which goes where their links lead.
            await shared(project, "gen", ["tasks"]);

            const before = await project.listing();
            const delivery = await shared(project, "gen", ["tasks", "customers"], project.cwd);

            // The whole run, and not the one file: the file that stays in is
            // not written either, nor the record of a run that did not happen.
            expect(delivery).toEqual({
              kind: "outside",
              paths: ["gen/tasks/model.ts", "gen/customers/model.ts"],
              within: project.cwd,
            });
            expect(await readdir(target)).toEqual(["tasks"]);
            expect(await project.listing()).toEqual(before);
          }),
        ));

      it("removes through one outside the project too, and beside what it removes nothing", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const out = `../${name}/shared-link`;
            const target = join(dirname(project.cwd), name, "real");

            if (!(await linkedTo(project, out, target))) return context.skip(NO_LINK);

            await shared(project, out, ["tasks", "customers"]);
            await writeFile(join(target, "CANARY.txt"), "theirs\n", "utf8");

            const delivery = await shared(project, out, ["tasks"]);

            expect(removed(delivery)).toEqual([`${out}/customers/model.ts`]);
            expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
            expect(await readdir(target)).toEqual(["CANARY.txt", "tasks"]);
            expect(await isLink(project, out)).toBe(true);
          }),
        ));

      it("removes nothing through one outside the project in a confined run", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const out = `../${name}/shared-link`;
            const target = join(dirname(project.cwd), name, "real");

            if (!(await linkedTo(project, out, target))) return context.skip(NO_LINK);

            await shared(project, out, ["tasks", "customers"]);

            const delivery = await shared(project, out, [], project.cwd);

            expect(removed(delivery)).toEqual([]);
            expect(await readdir(target)).toEqual(["customers", "tasks"]);
            expect(warnings(delivery)).toHaveLength(1);
          }),
        ));
    });

    // What a confined run is asked that no other is: where every file it
    // would write really is. The folders it was given have been asked about
    // by whoever confined it (the config's paths, a tool's arguments), and a
    // folder inside one of them can still be a link to anywhere.
    describe("where a folder beneath what the config names is a link", () => {
      it("a confined run writes nothing: not through it, and not beside it", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const elsewhere = join(dirname(project.cwd), name);

            await mkdir(join(project.cwd, "src"), { recursive: true });

            if (!(await linkedTo(project, "src/tasks", elsewhere))) return context.skip(NO_LINK);

            const delivery = await shared(project, "src", ["tasks", "customers"], project.cwd);

            // `src` is a folder of the project and `src/tasks` reads like one.
            // Nine files of a resource were written through it, into a
            // directory the run had been told it could not write in.
            expect(delivery).toEqual({
              kind: "outside",
              paths: ["src/tasks/model.ts"],
              within: project.cwd,
            });
            expect(await readdir(elsewhere)).toEqual([]);
            // Nor the resource that would have stayed in, nor a record.
            expect(await project.listing()).toEqual([]);
          }),
        ));

      it("under a dry run too, which is how a caller asks what a run would do", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const elsewhere = join(dirname(project.cwd), name);

            await mkdir(join(project.cwd, "src"), { recursive: true });

            if (!(await linkedTo(project, "src/tasks", elsewhere))) return context.skip(NO_LINK);

            expect(
              await project.run({
                files: [{ path: "src/tasks/model.ts", content: "export {};\n" }],
                folder: project.cwd,
                within: project.cwd,
                dryRun: true,
              }),
            ).toMatchObject({ kind: "outside", paths: ["src/tasks/model.ts"] });
          }),
        ));

      it("a run nobody confined writes through it, as a person's own links are theirs to make", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const elsewhere = join(dirname(project.cwd), name);

            await mkdir(join(project.cwd, "src"), { recursive: true });

            if (!(await linkedTo(project, "src/tasks", elsewhere))) return context.skip(NO_LINK);

            expect((await shared(project, "src", ["tasks"])).kind).toBe("delivered");
            expect(await readdir(elsewhere)).toEqual(["model.ts"]);
          }),
        ));

      it("a link that stays inside is a folder like any other", (context) =>
        inProject(async (project) => {
          if (!(await linkedTo(project, "src/tasks", join(project.cwd, "real")))) {
            return context.skip(NO_LINK);
          }

          expect((await shared(project, "src", ["tasks"], project.cwd)).kind).toBe("delivered");
          expect(await project.onDisk("real/model.ts")).toBe("export const tasks = 1;\n");
        }));

      it("and so is the folder formation keeps its own record in", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const elsewhere = join(dirname(project.cwd), name);

            if (!(await linkedTo(project, ".formation", elsewhere))) return context.skip(NO_LINK);

            // Every file of the run stays in, and the record of it would not.
            expect(await shared(project, "src", ["tasks"], project.cwd)).toEqual({
              kind: "outside",
              paths: [".formation/manifest.json"],
              within: project.cwd,
            });
            expect(await readdir(elsewhere)).toEqual([]);
            expect(await project.onDisk("src/tasks/model.ts")).toBeUndefined();
          }),
        ));

      it("a file that is itself a link out is one too", (context) =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const elsewhere = join(dirname(project.cwd), name);
            const victim = join(elsewhere, "victim.ts");

            await mkdir(elsewhere, { recursive: true });
            await writeFile(victim, "theirs\n", "utf8");
            await mkdir(join(project.cwd, "src", "tasks"), { recursive: true });

            // A symbolic link to a file takes a privilege on Windows that a
            // junction does not, so this one is skipped there more often.
            const made = await symlink(
              victim,
              join(project.cwd, "src/tasks/model.ts"),
              "file",
            ).then(
              () => true,
              () => false,
            );

            if (!made) return context.skip(NO_LINK);

            expect(
              await project.run({
                files: [{ path: "src/tasks/model.ts", content: "export {};\n" }],
                folder: project.cwd,
                within: project.cwd,
                force: true,
              }),
            ).toMatchObject({ kind: "outside", paths: ["src/tasks/model.ts"] });
            expect(await readFile(victim, "utf8")).toBe("theirs\n");
          }),
        ));
    });

    describe("where a directory the config names is a link into one nothing is removed from", () => {
      /** A project run whose resources go under `gen`, in a project that keeps migrations. */
      const held = (project: Project, names: readonly string[]): Promise<Delivery> => {
        const generated = names.map((name) => ({
          path: `gen/${name}/model.ts`,
          content: `export const ${name} = 1;\n`,
        }));

        return project.run({
          files: generated,
          folder: project.cwd,
          project: {
            generated: generated.map((file) => file.path),
            prune: { under: ["gen"], apart: ["migrations"], yielded: [] },
          },
        });
      };

      it.for([
        ["the migrations directory", "migrations"],
        ["formation's own records", ".formation"],
        ["a folder inside the migrations directory", "migrations/sub"],
      ] as const)("removes nothing where it leads to %s", ([, target], context) =>
        inProject(async (project) => {
          await project.edit(`${target}/0001_create_tasks.sql`, "-- theirs\n");

          if (!(await linkedTo(project, "gen", join(project.cwd, target)))) {
            return context.skip(NO_LINK);
          }

          await held(project, ["tasks", "customers"]);
          // The file that was there, named as one the config generated, with
          // its true hash: `gen` is a link, so it has no identity to tell
          // from the protected directory's, and this was removed.
          await recording(project, { "gen/0001_create_tasks.sql": "-- theirs\n" }, ["gen"]);

          const delivery = await held(project, ["tasks"]);

          expect(removed(delivery)).toEqual([]);
          expect(await project.onDisk(`${target}/0001_create_tasks.sql`)).toBe("-- theirs\n");
          // Nothing leaves that directory by a run, the run's own stale
          // files included: where the config put them is its own business.
          expect(await project.onDisk(`${target}/customers/model.ts`)).toBe(
            "export const customers = 1;\n",
          );
          expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
          expect(await isLink(project, "gen")).toBe(true);
          expect(removed(await held(project, ["tasks"]))).toEqual([]);
        }),
      );
    });

    describe("outside the project", () => {
      it("leaves a file a manifest names there, and the directories above the project", () =>
        inProject((project) =>
          withBeside(project, async (name) => {
            await sync(project, ["tasks"]);
            await claiming(project, { [`../${name}/src/model.ts`]: "theirs\n" }, [
              `../${name}/src`,
              "..",
              "../..",
            ]);

            const delivery = await sync(project, ["tasks"]);

            // What a manifest says is believed about the project it is in,
            // and not about the rest of the disk.
            expect(removed(delivery)).toEqual([]);
            expect(await project.onDisk(`../${name}/src/model.ts`)).toBe("theirs\n");
            expect(warnings(delivery)).toHaveLength(1);
            expect(warnings(delivery)[0]).toContain(`1 file in ../${name}/src`);
          }),
        ));

      it("leaves what was written there when the directory moves, and says where and how much", () =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const [one, two] = [`../${name}/shared-out`, `../${name}/shared-two`];

            await shared(project, one, ["tasks", "customers"]);

            const delivery = await shared(project, two, ["tasks", "customers"]);

            // They stayed before as well, and left the record, and nothing
            // said that a directory of generated files had been orphaned.
            expect(removed(delivery)).toEqual([]);
            expect(warnings(delivery)).toHaveLength(1);
            expect(warnings(delivery)[0]).toContain(`2 files in ${one}`);
            expect(warnings(delivery)[0]).toContain("outside this project");
            expect(await project.onDisk(`${one}/tasks/model.ts`)).toBe("export const tasks = 1;\n");
            expect(await project.onDisk(`${one}/customers/model.ts`)).toBe(
              "export const customers = 1;\n",
            );

            const manifest = await manifestOf(project);

            expect(Object.keys(manifest.files).filter((key) => key.startsWith(one))).toEqual([]);
            expect(warnings(await shared(project, two, ["tasks", "customers"]))).toEqual([]);
          }),
        ));

      it("still removes from a directory outside the project that the config names", () =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const out = `../${name}/shared-out`;

            await shared(project, out, ["tasks", "customers"]);
            // Beside the generated files and above them, and nothing a run wrote.
            await project.edit(`${out}/CANARY.txt`, "theirs\n");
            await project.edit(`../${name}/CANARY.txt`, "theirs\n");

            const delivery = await shared(project, out, ["tasks"]);

            // As it always was. The config is the person's own word for
            // where their generated files are, a monorepo puts them beside
            // the project, and a resource taken out loses its files there.
            expect(removed(delivery)).toEqual([`${out}/customers/model.ts`]);
            expect(delivery.kind === "delivered" && delivery.diagnostics).toEqual([]);
            // With its folder, and nothing else.
            expect(await readdir(join(project.cwd, out))).toEqual(["CANARY.txt", "tasks"]);
            expect(await project.onDisk(`${out}/CANARY.txt`)).toBe("theirs\n");
            expect(await project.onDisk(`../${name}/CANARY.txt`)).toBe("theirs\n");

            // Never the named directory itself, though everything has left it.
            await rm(join(project.cwd, out, "CANARY.txt"));
            await claiming(project, {}, [out, `../${name}`]);

            expect(removed(await shared(project, out, []))).toEqual([`${out}/tasks/model.ts`]);
            expect(await readdir(join(project.cwd, out))).toEqual([]);
          }),
        ));

      it("follows no path outside the project that the directory the config names does not hold", () =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const out = `../${name}/shared-out`;

            await shared(project, out, ["tasks"]);

            const forged = {
              [`../${name}/elsewhere/model.ts`]: "theirs\n",
              // Beside the named directory, under a name that begins as it does.
              [`../${name}/shared-out-old/model.ts`]: "theirs too\n",
              // Under it as far as the eye goes, and then out again.
              [`${out}/../CANARY.txt`]: "above\n",
            };

            await claiming(project, forged, [`../${name}/elsewhere`, `../${name}`]);

            const delivery = await shared(project, out, ["tasks"]);

            // Outside the project it is the config that is believed. What a
            // manifest adds to that is not followed.
            expect(removed(delivery)).toEqual([]);
            expect(await reached(project, Object.keys(forged))).toEqual(Object.values(forged));
            expect(warnings(delivery).length).toBeGreaterThan(0);
            expect(await readdir(join(project.cwd, `../${name}`))).toEqual([
              "CANARY.txt",
              "elsewhere",
              "shared-out",
              "shared-out-old",
            ]);
            expect(warnings(await shared(project, out, ["tasks"]))).toEqual([]);
          }),
        ));

      it("removes nothing outside the directory a run is confined to, though the config names a directory there", () =>
        inProject((project) =>
          withBeside(project, async (name) => {
            const out = `../${name}/shared-out`;

            await shared(project, out, ["tasks", "customers"]);

            // What the MCP server asks of every run. A config of its own
            // could not have named this directory; the record of a run
            // somebody made at a terminal still does.
            const delivery = await shared(project, out, [], project.cwd);

            expect(removed(delivery)).toEqual([]);
            expect(await project.onDisk(`${out}/customers/model.ts`)).toBe(
              "export const customers = 1;\n",
            );
            expect(warnings(delivery)).toHaveLength(1);
            expect(warnings(delivery)[0]).toContain(`${out}/customers/model.ts`);
          }),
        ));
    });

    it("removes nothing outside the directory a run is confined to", () =>
      inProject(async (project) => {
        const files = (names: readonly string[]): readonly GeneratedFile[] =>
          names.map((path) => ({ path, content: "export {};\n" }));
        const confined = (
          names: readonly string[],
          within: string | undefined,
        ): Promise<Delivery> =>
          project.run({
            files: files(names),
            folder: project.cwd,
            ...(within === undefined ? {} : { within }),
            project: {
              generated: names,
              prune: { under: ["web/resources"], apart: [], yielded: [] },
            },
          });
        const kept = "web/resources/tasks/model.ts";

        await confined([kept, "api/old/model.ts", "web/resources/customers/model.ts"], undefined);

        // Confined to less than the project: the record of the run is a file
        // it writes, and is not where this run may write. So it is no run at
        // all, where it used to remove what was in `web` and leave the rest.
        expect(await confined([kept], join(project.cwd, "web"))).toEqual({
          kind: "outside",
          paths: [".formation/manifest.json"],
          within: join(project.cwd, "web"),
        });
        expect(await project.onDisk("api/old/model.ts")).toBe("export {};\n");
        expect(await project.onDisk("web/resources/customers/model.ts")).toBe("export {};\n");
      }));
  });

  it("removes nothing unless the run says where it may", () =>
    inProject(async (project) => {
      await sync(project, ["tasks", "customers"]);

      // What `create` does: it records, and leaves removal to `sync`.
      const generated = [...resource("tasks"), app(["tasks"])];
      const delivery = await project.run({
        files: generated,
        folder: project.cwd,
        project: { generated: generated.map((file) => file.path) },
      });

      expect(removed(delivery)).toEqual([]);
      expect(await project.onDisk("src/resources/customers/table.sql")).toBe("-- customers\n");
    }));
});

describe("the ownership header", () => {
  it("is a comment in the syntax of the file it is put in", () => {
    expect(headerFor("routes.ts")).toMatch(/^\/\/ /);
    expect(headerFor("table.sql")).toMatch(/^-- /);
    expect(withHeader({ path: "table.sql", content: "select 1;\n" }).content).toBe(
      `${headerFor("table.sql")}select 1;\n`,
    );
  });

  it("says a file is the project's to edit only of one that is written once", () => {
    // An edit to the other sort stops the next run (`blocked`, above).
    expect(headerFor("routes.ts")).toBe(
      "// Generated by @formationjs/cli. The next run writes this file again, and stops if it was\n// edited: code of your own goes in a file beside it.\n",
    );
    expect(headerFor("0002_alter_tasks.sql", "once")).toBe(
      "-- Generated by @formationjs/cli. This file is yours: edit it freely.\n",
    );
  });
});
