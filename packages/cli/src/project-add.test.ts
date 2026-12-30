import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeAdd, executeSync } from "./project.js";
import type { Project } from "./project.test-kit.js";
import { errors, fixture, inProject, paths, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// `formation add`: one resource from a schema, and every resource in a
// document at once.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("adding a resource", () => {
  const add = { ...run, operations: [] };

  it("refuses a path that hides a character, as the config it would be written into is refused", () =>
    inProject(async ({ root, read }) => {
      // It used to be added without a word, and the next sync refused the
      // config that add had just written.
      const hidden = `schemas/pro${String.fromCodePoint(0x200b)}duct.json`;
      const before = await read("formation.config.json");

      await copyFile(fixture("product.json"), join(root, hidden));

      const added = await executeAdd(hidden, { ...add, key: "sku" }, root);

      expect(added.ok).toBe(false);
      expect(errors(added).map((entry) => `${entry.code}: ${entry.message.slice(0, 96)}`)).toEqual([
        'project/config-invalid: "resources.1.schema" in the config file, "schemas/pro<U+200B>duct.json", holds a character that ',
      ]);
      expect(await read("formation.config.json")).toBe(before);
      expect(added.files).toEqual([]);
    }));

  it("saves it in the config, generates its folder and mounts it in the app", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);

      expect(added.ok).toBe(true);
      expect(paths(added)[0]).toBe("formation.config.json");
      expect(JSON.parse((await read("formation.config.json")) ?? "{}")).toMatchObject({
        resources: [
          { schema: "schemas/task.json" },
          { schema: "schemas/product.json", key: "sku" },
        ],
      });
      expect(await read("src/resources/products/table.sql")).toContain('create table "products"');
      expect(await read("src/app.ts")).toContain(
        'app.route("/products", createProductRoutes(repositories.products, audit));',
      );
      // The resource that was already there is not rewritten.
      expect(
        added.files
          .filter((file) => file.path.startsWith("src/resources/tasks/"))
          .map((file) => file.status),
      ).toEqual(expect.arrayContaining(["unchanged"]));
    }));

  it("mounts a resource that cannot be listed, and says in the app that it cannot", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...add, key: "sku", operations: ["read", "create"] },
        root,
      );
      const app = (await read("src/app.ts")) ?? "";

      // Mounted, and no GET at its own path. The project's tests ask every
      // listed resource for a page, so the app has to say which those are:
      // read off `resources`, this one answered 404 and two tests failed.
      expect(added.ok).toBe(true);
      expect(app).toContain('export const resources = ["tasks", "products"] as const;');
      expect(app).toContain(
        'export const listable: readonly (typeof resources)[number][] = ["tasks"];',
      );
    }));

  it("says in the app which columns of a file have their text as JSON", () =>
    inProject(async ({ root, read }) => {
      await copyFile(
        fixture("../../golden/schemas/bulletin.json"),
        join(root, "schemas/bulletin.json"),
      );

      const added = await executeAdd("schemas/bulletin.json", add, root);
      const app = (await read("src/app.ts")) ?? "";
      const handlers = (await read("src/resources/bulletins/handlers.ts")) ?? "";
      const [, written = ""] =
        /const AS_JSON: readonly string\[\] = \[([^\]]*)\]/.exec(handlers) ?? [];
      const [, published = ""] =
        /bulletins: \[([^\]]*)\],\s*\};?/.exec(app.split("textAsJson")[1] ?? "") ?? [];
      const names = (list: string): readonly string[] =>
        [...list.matchAll(/"([^"]+)"/g)].map(([, name = ""]) => name);

      // The columns the service writes so are the ones the app says it does. The
      // project's own test has nothing else to go by: told of none, it took the
      // service's right file for a wrong one, in every project with such a field.
      expect(added.ok).toBe(true);
      expect(names(written)).toEqual(["card", "reply", "pinned", "readers", "writers"]);
      expect(names(published)).toEqual(names(written));
    }));

  it("leaves the config alone when the schema cannot be generated from", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const before = await read("formation.config.json");
      const added = await executeAdd("schemas/product.json", { ...add, key: "barcode" }, root);

      expect(added.ok).toBe(false);
      expect(added.problem).toBe("input");
      expect(await read("formation.config.json")).toBe(before);
    }));

  it("changes a resource's options when it is added again, instead of adding it twice", () =>
    inProject(async ({ root, read }) => {
      const added = await executeAdd(
        "schemas/task.json",
        { ...add, operations: ["list", "read"] },
        root,
      );
      const config = JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: unknown[];
      };

      expect(added.ok).toBe(true);
      expect(config.resources).toEqual([
        { schema: "schemas/task.json", operations: ["list", "read"] },
      ]);
    }));

  /** The project's one entry, with more in it, synced and so with its table's migration written. */
  const entered = async (root: string, more: object): Promise<void> => {
    const path = join(root, "formation.config.json");
    const config = JSON.parse(await readFile(path, "utf8")) as object;

    await writeFile(
      path,
      JSON.stringify({ ...config, resources: [{ schema: "schemas/task.json", ...more }] }),
      "utf8",
    );

    const synced = await executeSync(run, root);

    if (!synced.ok) throw new Error(JSON.stringify(synced.diagnostics));
  };
  const keptSaid = (result: RunResult): readonly string[] =>
    result.diagnostics
      .filter(({ code }) => code === "project/entry-kept")
      .map(({ message }) => message);

  // The run that changed the operations let go of the plural, which is the
  // table's name: the next migration dropped the table and every row in it.
  it("keeps what an entry says that the run does not name, says so, and drops no table for it", () =>
    inProject(async ({ root, read }) => {
      await entered(root, { plural: "Chores", label: "title" });

      const before = await readdir(join(root, "migrations"));
      const added = await executeAdd(
        "schemas/task.json",
        { ...add, operations: ["list", "read", "create", "update"] },
        root,
      );

      expect(added.ok).toBe(true);
      expect(JSON.parse((await read("formation.config.json")) ?? "{}")).toMatchObject({
        resources: [
          {
            schema: "schemas/task.json",
            plural: "Chores",
            label: "title",
            operations: ["list", "read", "create", "update"],
          },
        ],
      });
      // No migration: the table is the one there was.
      expect(before.length).toBeGreaterThan(0);
      expect(await readdir(join(root, "migrations"))).toEqual(before);
      expect(added.diagnostics.map(({ code }) => code)).not.toContain("migration/destructive");
      expect(await read("src/resources/chores/table.sql")).toContain('create table "chores"');
      expect(await read("src/resources/tasks/table.sql")).toBeUndefined();
      expect(keptSaid(added)).toEqual([
        '"schemas/task.json" is in the config already, and what this run did not name is as the entry had it: "plural" ("Chores"), "label" ("title"). A flag changes the one it names, and any of them is changed or taken out in formation.config.json, then formation sync.',
      ]);
    }));

  it("changes a plural its flag names, and says nothing was kept where nothing was", () =>
    inProject(async ({ root, read }) => {
      await entered(root, { plural: "Chores" });

      const added = await executeAdd("schemas/task.json", { ...add, plural: "Duties" }, root);

      expect(added.ok).toBe(true);
      expect(JSON.parse((await read("formation.config.json")) ?? "{}")).toMatchObject({
        resources: [{ schema: "schemas/task.json", plural: "Duties" }],
      });
      expect(keptSaid(added)).toEqual([]);
      // Asked for by name, and so the table does go, with the warning it always had.
      expect(added.diagnostics.map(({ code }) => code)).toContain("migration/destructive");
    }));

  it("says nothing of keeping where the schema is new", () =>
    inProject(async ({ root }) => {
      await entered(root, { label: "title" });
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);

      expect(added.ok).toBe(true);
      expect(keptSaid(added)).toEqual([]);
    }));

  it("keeps the $schema key an editor put in the config", () =>
    inProject(async ({ root, read }) => {
      const address = "https://example.com/formation.config.schema.json";
      const before = JSON.parse((await read("formation.config.json")) ?? "{}") as object;

      await writeFile(
        join(root, "formation.config.json"),
        // Over the one the template wrote: a project may point its editor
        // somewhere else, and that is the one that has to be kept.
        `${JSON.stringify({ ...before, $schema: address }, null, 2)}\n`,
        "utf8",
      );
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);
      const after = JSON.parse((await read("formation.config.json")) ?? "{}") as Readonly<
        Record<string, unknown>
      >;

      // The parser took the key and the writer did not write it, so the first
      // `add` removed it from the file.
      expect(added.ok).toBe(true);
      expect(Object.keys(after)).toEqual(["$schema", "server", "resources"]);
      expect(after["$schema"]).toBe(address);
      expect(after["resources"]).toHaveLength(2);
    }));

  it("refuses two plurals that are two folders and one table", () =>
    inProject(async ({ root }) => {
      // The Kelvin sign, which is a "k" once it is in lower case: to the folders
      // "eys", and to the table "keys".
      await writeFile(
        join(root, "schemas", "lock.json"),
        JSON.stringify({
          title: "Lock",
          type: "object",
          properties: { label: { type: "string" } },
        }),
      );
      await writeFile(
        join(root, "schemas", "key.json"),
        JSON.stringify({
          title: "Opener",
          type: "object",
          properties: { label: { type: "string" } },
        }),
      );
      const first = await executeAdd("schemas/key.json", { ...add, plural: "Keys" }, root);
      const second = await executeAdd("schemas/lock.json", { ...add, plural: "\u212Aeys" }, root);

      expect(first.ok).toBe(true);
      expect(second.ok).toBe(false);
      expect(second.diagnostics.map((entry) => entry.message).join(" ")).toContain(
        'kept in the table "keys"',
      );
    }));

  it("refuses two resources that would share a folder and a path", () =>
    inProject(async ({ root }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, plural: "Tasks" }, root);
      const message = errors(added)
        .map((diagnostic) => diagnostic.message)
        .join(" ");

      expect(added.ok).toBe(false);
      expect(added.problem).toBe("usage");
      expect(errors(added).map((diagnostic) => diagnostic.path)).toEqual([
        ["resources", "1", "plural"],
      ]);
      expect(message).toContain('the folder "tasks"');
      // It offers what tells two folders apart, and only that. It used to
      // offer a different "name" as well, here where the names already differ,
      // and a different "plural" where only a different name would do.
      expect(message).toContain('Give one a different "plural".');
      expect(message).not.toContain('"name"');
    }));

  it("writes nothing on a dry run, the config included", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const before = await read("formation.config.json");
      const added = await executeAdd(
        "schemas/product.json",
        { ...add, key: "sku", dryRun: true },
        root,
      );

      expect(added.ok).toBe(true);
      expect(added.files[0]).toMatchObject({ path: "formation.config.json", status: "planned" });
      expect(await read("formation.config.json")).toBe(before);
      expect(await read("src/resources/products/table.sql")).toBeUndefined();
    }));

  it("leaves the config alone when a generated file stands in the way", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));
      // The app has to change to mount the new resource, and somebody edited it.
      await writeFile(join(root, "src/app.ts"), "// mine now\n", "utf8");

      const before = await read("formation.config.json");
      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);

      expect(added.problem).toBe("blocked");
      // A config naming a resource the project has no files for would not compile.
      expect(await read("formation.config.json")).toBe(before);
      expect(await read("src/resources/products/table.sql")).toBeUndefined();
    }));

  it("keeps both resources when two are added at the same moment", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));
      await copyFile(fixture("library.yaml"), join(root, "schemas/library.yaml"));

      // What an agent's two tool calls in one turn amount to. Each run read
      // the config, the snapshot and the manifest before the other had
      // written them, the second to finish undid the first, and both
      // reported success.
      const added = await Promise.all([
        executeAdd("schemas/product.json", { ...add, key: "sku" }, root),
        executeAdd("schemas/library.yaml", { ...add, select: "Book" }, root),
      ]);

      expect(added.map((result) => result.ok)).toEqual([true, true]);

      const config = JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: { schema: string }[];
      };
      const snapshot = JSON.parse((await read("migrations/snapshot.json")) ?? "{}") as {
        migrations: string[];
        tables: { name: string }[];
      };
      const manifest = JSON.parse((await read(".formation/manifest.json")) ?? "{}") as {
        files: Record<string, string>;
      };

      expect(config.resources.map((entry) => entry.schema).sort()).toEqual([
        "schemas/library.yaml",
        "schemas/product.json",
        "schemas/task.json",
      ]);
      expect(await read("src/app.ts")).toContain('"/products"');
      expect(await read("src/app.ts")).toContain('"/books"');
      expect(snapshot.tables.map((table) => table.name).sort()).toEqual([
        "books",
        "products",
        "tasks",
      ]);
      // One migration each, numbered one after the other: two runs planning
      // from the same snapshot both wrote a 0002.
      expect(snapshot.migrations.map((name) => name.slice(0, 4))).toEqual(["0001", "0002", "0003"]);
      expect((await readdir(join(root, "migrations"))).sort()).toEqual(
        [...snapshot.migrations, "snapshot.json"].sort(),
      );
      // And both resources' files are on record as formation's, so neither
      // is refused as "changed since formation wrote it" the next time.
      expect(Object.keys(manifest.files)).toEqual(
        expect.arrayContaining(["src/resources/products/model.ts", "src/resources/books/model.ts"]),
      );
      // The lock is gone with the runs that held it.
      expect(await readdir(join(root, ".formation"))).toEqual(["manifest.json"]);
    }));
});

describe("adding every resource in a document", () => {
  const add = { ...run, operations: [], all: true };
  const object = (properties: Record<string, unknown>) => ({ type: "object", properties });
  const name = { type: "string", minLength: 1 };
  const shop = {
    openapi: "3.1.0",
    info: { title: "Shop", version: "1" },
    paths: {},
    components: {
      schemas: {
        Status: { type: "string", enum: ["open", "closed"] },
        Pet: object({ name }),
        Pets: { type: "array", items: { $ref: "#/components/schemas/Pet" } },
        Animal: { $ref: "#/components/schemas/Pet" },
        Order: object({ name, status: { $ref: "#/components/schemas/Status" } }),
        Error: object({ message: name }),
      },
    },
  };
  const at = "schemas/shop.json";
  const write = (root: string, document: unknown): Promise<void> =>
    writeFile(join(root, at), JSON.stringify(document), "utf8");
  const entries = async (read: Project["read"]) =>
    (
      JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: { schema: string; select?: string; key?: string; access?: unknown }[];
      }
    ).resources.filter((entry) => entry.schema === at);
  const passed = (result: RunResult): readonly string[] =>
    result.diagnostics
      .filter((diagnostic) => diagnostic.code === "project/schema-passed-over")
      .map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`);
  const problems = (result: RunResult): string =>
    result.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error")
      .map((diagnostic) => diagnostic.message)
      .join("\n");

  it("adds each that can be one, and says why the rest were not", () =>
    inProject(async ({ root, read }) => {
      await write(root, shop);

      const added = await executeAdd(at, add, root);

      expect(added.ok).toBe(true);
      expect(await entries(read)).toEqual([
        { schema: at, select: "Pet" },
        { schema: at, select: "Order" },
      ]);

      const app = await read("src/app.ts");

      expect(app).toContain('"/pets"');
      expect(app).toContain('"/orders"');

      const said = passed(added);

      expect(said).toHaveLength(3);
      expect(said[0]).toMatch(/^info: .*not objects.*"Status", "Pets"\.$/);
      expect(said[1]).toMatch(/^info: .*another name.*"Animal"\.$/);
      expect(said[2]).toMatch(/^warning: "Error" was not added\. A resource cannot be called/);
    }));

  it("writes what adding them one at a time writes", () =>
    inProject((together) =>
      inProject(async (apart) => {
        const single = { ...run, operations: [] };
        const written = async ({ read }: Project): Promise<readonly string[]> =>
          Object.entries(
            (
              JSON.parse((await read(".formation/manifest.json")) ?? "{}") as {
                files: Record<string, string>;
              }
            ).files,
          )
            // All but the migrations: one run writes one, and two runs two.
            .filter(([path]) => !path.startsWith("migrations/"))
            .map(([path, hash]) => `${path} ${hash}`)
            .sort();

        await write(together.root, shop);
        await write(apart.root, shop);
        await executeAdd(at, add, together.root);
        await executeAdd(at, { ...single, select: "Pet" }, apart.root);
        await executeAdd(at, { ...single, select: "Order" }, apart.root);

        const files = await written(together);

        expect(files.some((file) => file.includes("resources/orders/"))).toBe(true);
        expect(files).toEqual(await written(apart));
      }),
    ));

  it("leaves out what it is told to, the thing itself and not what else it is called", () =>
    inProject(async ({ root, read }) => {
      await write(root, shop);

      const added = await executeAdd(at, { ...add, except: ["Order", "Pet"] }, root);

      expect(added.ok).toBe(true);
      // With `Pet` left out, its other name is no longer a second one.
      expect(await entries(read)).toEqual([{ schema: at, select: "Animal" }]);
    }));

  it("leaves an entry that is there as it is, however it selects its schema", () =>
    inProject(async ({ root, read }) => {
      const pointer = "#/components/schemas/Pet";

      await write(root, shop);
      await executeAdd(at, { ...run, operations: ["list"], select: pointer }, root);

      const added = await executeAdd(at, add, root);

      expect(added.ok).toBe(true);
      expect(await entries(read)).toEqual([
        { schema: at, select: pointer, operations: ["list"] },
        { schema: at, select: "Order" },
      ]);
      expect(passed(added)[0]).toBe('info: "Pet" is in the config already, and was left as it is.');

      // And again, with nothing new to add: a sync, and no failure.
      const config = await read("formation.config.json");
      const again = await executeAdd(at, add, root);

      expect(again.ok).toBe(true);
      expect(await read("formation.config.json")).toBe(config);
    }));

  it("reads a schema with definitions as itself and each of them", () =>
    inProject(async ({ root, read }) => {
      await write(root, { title: "Owner", ...object({ name }), $defs: { Pet: object({ name }) } });

      expect((await executeAdd(at, add, root)).ok).toBe(true);
      expect(await entries(read)).toEqual([{ schema: at }, { schema: at, select: "Pet" }]);
    }));

  it.each([
    ["flags about one schema", { name: "X", select: "Pet" }, "--select, --name are about one"],
    ["a name the document does not have", { except: ["Pett"] }, '--except names "Pett"'],
    ["an operation there is none of", { operations: ["fly"] }, 'Unknown operation "fly"'],
    ["--except by itself", { all: false, except: ["Pet"] }, "--all was not given"],
  ])("refuses %s, and writes nothing", (_, options, message) =>
    inProject(async ({ root, read }) => {
      await write(root, shop);

      const before = await read("formation.config.json");
      const added = await executeAdd(at, { ...add, ...options }, root);

      expect([added.ok, added.problem]).toEqual([false, "usage"]);
      expect(problems(added)).toContain(message);
      expect(await read("formation.config.json")).toBe(before);
    }),
  );

  it("refuses a document with nothing in it for a resource, and a Zod module", () =>
    inProject(async ({ root }) => {
      await write(root, { $defs: { Status: shop.components.schemas.Status } });
      expect(problems(await executeAdd(at, add, root))).toContain("None of the document's schemas");

      await writeFile(join(root, "schemas/pet.ts"), "export {};\n", "utf8");
      expect(problems(await executeAdd("schemas/pet.ts", add, root))).toContain("with --export");
    }));

  it("refuses two that cannot stand side by side, and says how to part them", () =>
    inProject(async ({ root, read }) => {
      const before = await read("formation.config.json");

      await write(root, { $defs: { Pet: object({ name }), pet: object({ name }) } });

      const added = await executeAdd(at, add, root);

      expect(added.ok).toBe(false);
      expect(problems(added)).toContain('both named "Pet"');
      expect(passed(added)[0]).toContain("--except");
      expect(await read("formation.config.json")).toBe(before);
    }));

  it("does not open a document outside the directory it is confined to", () =>
    inProject(async ({ root }) => {
      await writeFile(join(root, "../shop.json"), JSON.stringify(shop), "utf8");

      const added = await executeAdd("../shop.json", { ...add, except: ["Pett"] }, root, root);

      expect(added.ok).toBe(false);
      // Not the refusal of "Pett", which takes having read it.
      expect(problems(added)).not.toContain("Pett");
    }));
});
