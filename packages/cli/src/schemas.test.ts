import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";
import { MOST_BYTES, executeSchemas } from "./schemas.js";

// `formation schemas`, the command: what it writes, what it refuses to, and
// that what it writes is what `formation add` takes. What it reads of a dump
// is dump-schema.test.ts's.

const dump = (name: string): string => fileURLToPath(new URL(`./dumps/${name}`, import.meta.url));

const inDirectory = async (body: (directory: string) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-schemas-"));

  try {
    await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const options = { out: "schemas", tables: [], force: false, dryRun: false };

const errors = (result: RunResult): readonly string[] =>
  result.diagnostics
    .filter((each) => each.severity === "error")
    .map((each) => `${each.code}: ${each.message}`);

describe("formation schemas", () => {
  it("writes a schema for each table it can, says what it could not, and what to type next", async () => {
    await inDirectory(async (directory) => {
      const result = await executeSchemas(dump("handmade.sql"), options, directory);

      expect(errors(result)).toEqual([]);
      expect(result).toMatchObject({ ok: true, command: "schemas", name: "handmade.sql" });
      expect(result.files.map((file) => `${file.status} ${file.path}`)).toEqual([
        "written schemas/bin.json",
        "written schemas/escape.json",
        "written schemas/order-archive.json",
        "written schemas/customer.json",
        "written schemas/country.json",
        "written schemas/employee.json",
        "written schemas/order.json",
        "written schemas/people.json",
        "written schemas/shipment.json",
        "written schemas/status.json",
      ]);
      expect((await readdir(join(directory, "schemas"))).sort()).toEqual(
        result.files.map((file) => file.path.slice("schemas/".length)).sort(),
      );
      // Formatted as the rest of a project is, and ending in a newline.
      const status = await readFile(join(directory, "schemas/status.json"), "utf8");

      expect(status).toContain('"required": ["code", "label"],');
      expect(status.endsWith("}\n")).toBe(true);
      // A resource another points at comes before the one that points at it.
      expect(result.next).toEqual([
        "formation add schemas/bin.json",
        "formation add schemas/escape.json",
        "formation add schemas/order-archive.json --key Id",
        "formation add schemas/customer.json",
        "formation add schemas/country.json --key code",
        "formation add schemas/employee.json",
        "formation add schemas/people.json --plural People",
        "formation add schemas/status.json --key code",
        "formation add schemas/order.json",
        "formation add schemas/shipment.json",
      ]);
    });
  });

  it("writes nothing on a dry run, and plans what it would", async () => {
    await inDirectory(async (directory) => {
      const result = await executeSchemas(
        dump("golden.sql"),
        { ...options, dryRun: true },
        directory,
      );

      expect(result.ok).toBe(true);
      expect(result.files.every((file) => file.status === "planned")).toBe(true);
      expect(await readdir(directory)).toEqual([]);
    });
  });

  it("never replaces a schema that is there, unless forced, and writes nothing when it would", async () => {
    await inDirectory(async (directory) => {
      await mkdir(join(directory, "schemas"));
      await writeFile(join(directory, "schemas/tag.json"), "{}\n");

      const refused = await executeSchemas(dump("golden.sql"), options, directory);

      expect(refused).toMatchObject({ ok: false, problem: "usage" });
      expect(errors(refused)).toEqual([
        expect.stringMatching(/^dump\/schema-exists: schemas\/tag\.json is there/),
      ]);
      expect(await readdir(join(directory, "schemas"))).toEqual(["tag.json"]);

      const forced = await executeSchemas(
        dump("golden.sql"),
        { ...options, force: true },
        directory,
      );

      expect(forced.ok).toBe(true);
      expect(await readFile(join(directory, "schemas/tag.json"), "utf8")).toContain(
        '"title": "Tag"',
      );

      // Run again: every file is as it would write it, and none is refused.
      const again = await executeSchemas(dump("golden.sql"), options, directory);

      expect(again.ok).toBe(true);
      expect(again.files.every((file) => file.status === "unchanged")).toBe(true);
    });
  });

  it("refuses a file that is not there, one too large to be a schema, and one with no table", async () => {
    await inDirectory(async (directory) => {
      await writeFile(join(directory, "empty.sql"), "-- nothing\nSELECT 1;\n");
      await writeFile(join(directory, "big.sql"), "");
      await writeFile(join(directory, "big.sql"), Buffer.alloc(MOST_BYTES + 1, 0x20));
      await writeFile(join(directory, "binary.sql"), Buffer.from([0, 159, 146, 150]));

      const missing = await executeSchemas("nope.sql", options, directory);
      const big = await executeSchemas("big.sql", options, directory);
      const empty = await executeSchemas("empty.sql", options, directory);
      const binary = await executeSchemas("binary.sql", options, directory);

      expect(missing).toMatchObject({ ok: false, problem: "usage" });
      expect(big).toMatchObject({ ok: false, problem: "input" });
      expect(errors(big)[0]).toContain("at most 32 MiB");
      expect(empty).toMatchObject({ ok: false, problem: "input" });
      expect(errors(empty)[0]).toContain("describes no table");
      expect(binary.ok).toBe(false);
      expect(await readdir(directory)).not.toContain("schemas");
    });
  });

  it("refuses a table name that is no table's, and writes nothing", async () => {
    await inDirectory(async (directory) => {
      const result = await executeSchemas(
        dump("golden.sql"),
        { ...options, tables: ["tags", "nope"] },
        directory,
      );

      expect(result).toMatchObject({ ok: false, problem: "usage" });
      expect(errors(result)).toEqual([expect.stringMatching(/^dump\/table-unknown: /)]);
      expect(await readdir(directory)).toEqual([]);
    });
  });
});

describe("what formation add makes of it", () => {
  /** A new project, for the schemas of a dump to be added to. */
  const project = async (directory: string): Promise<string> => {
    const created = await executeCreate(
      "app",
      { force: false, dryRun: false, template: "service", cli: "^0.0.0" },
      directory,
    );

    // The template's own task.json is in the folder too, and is left be.
    expect(errors(created)).toEqual([]);

    return join(directory, "app");
  };

  /**
   * Each `formation add` a run named, run as it named it. One at a time, and
   * each on the project the last one left: a reference is only taken where
   * what it points at is in the project already.
   */
  const addedAs = (lines: readonly string[], root: string): Promise<readonly RunResult[]> =>
    lines.reduce<Promise<readonly RunResult[]>>(async (before, line) => {
      const done = await before;
      const [, , path, ...flags] = line.split(" ");
      const flag = (option: "name" | "key" | "plural"): Readonly<Record<string, string>> => {
        const value = flags[flags.indexOf(`--${option}`) + 1];

        return flags.includes(`--${option}`) && value !== undefined ? { [option]: value } : {};
      };
      const result = await executeAdd(
        path ?? "",
        {
          force: false,
          dryRun: false,
          operations: [],
          ...flag("name"),
          ...flag("key"),
          ...flag("plural"),
        },
        root,
      );

      return [...done, result];
    }, Promise.resolve([]));

  /** Text given the bound a `dump/unique-unbounded` asks for, as the person it was said to would write it. */
  const bounded = async (
    path: string,
    lengths: Readonly<Record<string, number>>,
  ): Promise<void> => {
    const document = JSON.parse(await readFile(path, "utf8")) as Readonly<{
      properties: Readonly<Record<string, object>>;
    }>;

    await writeFile(
      path,
      JSON.stringify({
        ...document,
        properties: Object.fromEntries(
          Object.entries(document.properties).map(([name, schema]) => [
            name,
            name in lengths ? { ...schema, maxLength: lengths[name] } : schema,
          ]),
        ),
      }),
    );
  };

  it("adds every schema written, in the order it says, to a project, and refuses none", async () => {
    await inDirectory(async (directory) => {
      const root = await project(directory);
      const written = await executeSchemas(dump("handmade.sql"), options, root);

      expect(errors(written)).toEqual([]);
      // The one thing the run asked for before it is added: the name is text
      // with no bound, and no two countries share one.
      await bounded(join(root, "schemas/country.json"), { name: 80 });

      const added = await addedAs(written.next ?? [], root);

      expect(added.flatMap(errors)).toEqual([]);
      expect(added.every((result) => result.ok)).toBe(true);

      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Readonly<{
        resources: readonly Readonly<{ schema: string }>[];
      }>;

      expect(config.resources.map((resource) => resource.schema)).toHaveLength(11);
      // The foreign key a dump stated is one formation writes too.
      expect(await readFile(join(root, "src/resources/orders/table.sql"), "utf8")).toContain(
        'foreign key ("customer_id") references "customers" ("id")',
      );
    });
  }, 120_000);

  // From a database to its schemas to a database: each rule the schemas carry
  // is a constraint of the new tables on the same columns, and no other is.
  it("gives the new tables each unique constraint it carried, and no other", async () => {
    await inDirectory(async (directory) => {
      const root = await project(directory);
      const written = await executeSchemas(dump("uniques.sql"), options, root);

      expect(errors(written)).toEqual([]);

      // Sync refuses the one schema the run said it would, until it is bounded.
      const article = "formation add schemas/article.json";

      expect(written.next).toContain(article);
      expect((await addedAs([article], root)).flatMap(errors)).toEqual([
        expect.stringContaining("resource/unique-unbounded"),
        expect.stringContaining("resource/unique-unbounded"),
      ]);
      await bounded(join(root, "schemas/article.json"), { slug: 80, heading: 600 });
      expect((await addedAs(written.next ?? [], root)).flatMap(errors)).toEqual([]);

      const again = await executeSync({ force: false, dryRun: false }, root);

      expect(errors(again)).toEqual([]);

      const migrations = join(root, "migrations");
      const sql = (
        await Promise.all(
          (await readdir(migrations))
            .filter((name) => name.endsWith(".sql"))
            .map((name) => readFile(join(migrations, name), "utf8")),
        )
      ).join("\n");
      // Each constraint as its table and its columns, in no order: which
      // column comes first is the index's, and the rule is the same.
      const constraints = [
        ...sql.matchAll(/alter table "(\w+)" add constraint "\w+" unique \(([^)]+)\)/g),
      ].map(([, table, columns]) =>
        [table, ...(columns ?? "").replaceAll('"', "").split(", ").sort()].join(" "),
      );

      expect([...constraints].sort()).toEqual([
        "articles heading locale",
        "articles slug",
        "members badge",
        "members code",
        "members email",
        "members email seat",
        "members locker",
        "members name team_id",
        "shifts room slot",
        "shifts room slot starts_on",
        "shifts room starts_on",
        "teams slug",
      ]);
    });
  }, 120_000);

  // A `Schema` at the end of a title is left off, so the line printed for the
  // second of these was refused: there was a Form already.
  it("adds a table of form schemas beside a table of forms", async () => {
    await inDirectory(async (directory) => {
      const root = await project(directory);

      await writeFile(
        join(root, "theirs.sql"),
        [
          ...["forms", "form_schemas", "answers"].map(
            (table) =>
              `CREATE TABLE public.${table} (id uuid DEFAULT gen_random_uuid() NOT NULL, form_schema_id uuid);`,
          ),
          ...["forms", "form_schemas", "answers"].map(
            (table) =>
              `ALTER TABLE ONLY public.${table} ADD CONSTRAINT ${table}_pkey PRIMARY KEY (id);`,
          ),
          "ALTER TABLE ONLY public.answers ADD CONSTRAINT a FOREIGN KEY (form_schema_id) REFERENCES public.form_schemas(id);",
        ].join("\n"),
        "utf8",
      );

      const written = await executeSchemas(join(root, "theirs.sql"), options, root);

      expect(written.next).toEqual([
        "formation add schemas/form.json",
        "formation add schemas/form-schema.json --name FormSchema",
        "formation add schemas/answer.json",
      ]);
      expect((await addedAs(written.next ?? [], root)).flatMap(errors)).toEqual([]);
      expect(await readFile(join(root, "src/resources/answers/table.sql"), "utf8")).toContain(
        'foreign key ("form_schema_id") references "form_schemas" ("id")',
      );
    });
  }, 60_000);
});
