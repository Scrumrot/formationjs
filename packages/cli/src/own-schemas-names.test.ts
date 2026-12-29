import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { list } from "./list-flag.js";
import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, paths, run, statuses } from "./project.test-kit.js";
import type { RunResult } from "./run.js";
import { executeUpgrade } from "./upgrade.js";

// What a resource of `formation create --resources` is called, and what somebody is told
// where it cannot be called that. `create` has no flag for one resource, so the schema and
// its file are all that can say, and a refusal has to say what can be done from here.

/** A schema of one plain field, under whatever else a case gives it. */
const schema = (extra: Readonly<Record<string, unknown>> = {}) => ({
  type: "object",
  required: ["id", "label"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    label: { type: "string", minLength: 1 },
  },
  ...extra,
});

/** A create in a folder with these files in it, begun with all of them. */
const begun = async (
  files: Readonly<Record<string, unknown>>,
  options: Readonly<Record<string, unknown>>,
  body: (created: RunResult, directory: string) => Promise<void> | void,
): Promise<void> =>
  inDirectory(async (directory) => {
    await mkdir(join(directory, "mine"));
    await Promise.all(
      Object.entries(files).map(([name, content]) =>
        writeFile(join(directory, "mine", name), JSON.stringify(content), "utf8"),
      ),
    );
    await body(
      await executeCreate(
        "app",
        { ...create, ...options, resources: Object.keys(files).map((name) => `mine/${name}`) },
        directory,
      ),
      directory,
    );
  });

const contentOf = (ran: RunResult, path: string): string =>
  ran.files.find((file) => file.path === path)?.content ?? "";
const resourcesOf = (ran: RunResult): unknown =>
  (JSON.parse(contentOf(ran, "formation.config.json")) as Readonly<{ resources: unknown }>)
    .resources;
const notes = (ran: RunResult): readonly string[] =>
  ran.diagnostics
    .filter(({ code }) => code === "project/resource-named")
    .map(({ message }) => message);

describe("a schema with no title", () => {
  it("is named after its file, which is said and written into the config", async () => {
    await begun({ "purchase-order.json": schema() }, {}, async (created, directory) => {
      expect(errors(created)).toEqual([]);
      expect(resourcesOf(created)).toEqual([
        { schema: "schemas/purchase-order.json", name: "PurchaseOrder" },
      ]);
      expect(paths(created)).toContain("migrations/0001_create_purchase_orders.sql");
      expect(contentOf(created, "README.md")).toContain("curl localhost:3000/purchase-orders\n");
      expect(notes(created)).toHaveLength(1);
      expect(notes(created)[0]).toContain('"purchase-order.json" gives its schema no "title"');
      expect(notes(created)[0]).toContain("PurchaseOrder");

      // The name is the config's from then on, so nothing calls it otherwise later.
      const app = join(directory, "app");

      expect(statuses(await executeSync(run, app))).toEqual(["unchanged"]);
      expect(statuses(await executeUpgrade(run, app))).toEqual(["unchanged"]);
      expect(JSON.parse(await readFile(join(app, "formation.config.json"), "utf8"))).toEqual(
        JSON.parse(contentOf(created, "formation.config.json")),
      );
    });
  });

  it("stands beside another with none, and is pointed at by the name of its file", async () => {
    const pointing = schema({
      properties: {
        id: { type: "string", format: "uuid", readOnly: true },
        label: { type: "string", minLength: 1 },
        supplierId: { type: "string", format: "uuid", "x-formation-references": "Supplier" },
      },
    });

    await begun(
      { "purchase-order.json": pointing, "supplier.json": schema() },
      { dryRun: true },
      (created) => {
        expect(errors(created)).toEqual([]);
        expect(resourcesOf(created)).toEqual([
          { schema: "schemas/purchase-order.json", name: "PurchaseOrder" },
          { schema: "schemas/supplier.json", name: "Supplier" },
        ]);
        expect(notes(created)).toHaveLength(2);
      },
    );
  });

  it.each([
    { file: "order.schema.json", extra: {}, name: "Order" },
    // What says the file is a schema is left off, and no more: a form may be what a
    // record is, and a schema titled Consent Form is a ConsentForm.
    { file: "order-form.schema.json", extra: {}, name: "OrderForm" },
    { file: "consent-form.json", extra: {}, name: "ConsentForm" },
    // A title of which nothing can be a name is no title.
    { file: "job.json", extra: { title: "Задача" }, name: "Job" },
    { file: "job.json", extra: { title: "  " }, name: "Job" },
    // A file is often called by all it holds, and a resource is one of them.
    { file: "users.json", extra: {}, name: "User" },
    { file: "purchase-orders.json", extra: {}, name: "PurchaseOrder" },
    { file: "expenses.schema.json", extra: {}, name: "Expense" },
    // One thing, though it ends in s.
    { file: "status.json", extra: {}, name: "Status" },
    { file: "delivery-address.json", extra: {}, name: "DeliveryAddress" },
  ])("$file with $extra is called $name", async ({ file, extra, name }) => {
    await begun({ [file]: schema(extra) }, { dryRun: true }, (created) => {
      expect(errors(created)).toEqual([]);
      expect(resourcesOf(created)).toEqual([{ schema: `schemas/${file}`, name }]);
      expect(notes(created)).toHaveLength(1);
    });
  });

  it("is named as one of them where its file is called by all it holds, and is told so", async () => {
    await begun({ "users.json": schema() }, { dryRun: true }, (created) => {
      expect(errors(created)).toEqual([]);
      expect(resourcesOf(created)).toEqual([{ schema: "schemas/users.json", name: "User" }]);
      // The table and the path are the name's plural, and not the file's plural again.
      expect(paths(created)).toContain("migrations/0001_create_users.sql");
      expect(paths(created).filter((path) => path.includes("userses"))).toEqual([]);
      expect(contentOf(created, "README.md")).toContain("curl localhost:3000/users\n");
      expect(notes(created)).toHaveLength(1);
      expect(notes(created)[0]).toContain("named after the file, in the singular: User,");
    });
  });

  it("is not told of a singular where its file is called by one already", async () => {
    await begun({ "status.json": schema() }, { dryRun: true }, (created) => {
      expect(notes(created)).toHaveLength(1);
      expect(notes(created)[0]).toContain("named after the file: Status,");
    });
  });

  it.each(["2024.json", "schema.json", "задача.json"])(
    "is refused where %s says no name either, and told to give one",
    async (file) => {
      await begun({ [file]: schema() }, {}, (refused) => {
        expect(errors(refused).map(({ code }) => code)).toEqual(["project/resources-unusable"]);
        expect(errors(refused)[0]?.message).toContain(file);
        expect(errors(refused)[0]?.message).toContain('give the schema a "title"');
        expect(refused.files).toEqual([]);
      });
    },
  );

  it("is told of the key it stands under where that is what it is called, and not of a title", async () => {
    // The reader goes by the key and does not ask for the title, which this schema has:
    // to be told to give it one is no way out.
    const document = { $defs: { 注文: schema({ title: "Order" }) } };

    await begun({ "count.json": document }, { dryRun: true }, (created) => {
      expect(errors(created)).toEqual([]);
      expect(resourcesOf(created)).toEqual([{ schema: "schemas/count.json", name: "Count" }]);
      expect(notes(created)).toHaveLength(1);
      expect(notes(created)[0]).toContain('calls its schema "注文"');
      expect(notes(created)[0]).toContain("call the schema something in those letters");
      expect(notes(created)[0]).not.toContain('"title"');
    });
  });

  // The README shows the resource's entry whole, so somebody may put what it shows in the
  // place of the one in the config. Without its name that is the entry of a `Generated`.
  it("keeps its name where the entry in the config is replaced by the README's", async () => {
    await begun(
      { "purchase-order.json": schema() },
      { template: "fullstack" },
      async (created, directory) => {
        const app = join(directory, "app");
        const path = join(app, "formation.config.json");
        const config = JSON.parse(await readFile(path, "utf8")) as Readonly<
          Record<string, unknown>
        >;
        const shown = [
          ...(await readFile(join(app, "README.md"), "utf8")).matchAll(/```json\n([\s\S]*?)```/g),
        ]
          .map((found) => JSON.parse(found[1] ?? "") as Readonly<Record<string, unknown>>)
          .filter((block) => "schema" in block || "resources" in block);
        const entries = shown.flatMap((block) =>
          "resources" in block
            ? (block.resources as readonly Readonly<Record<string, unknown>>[])
            : [block],
        );

        expect(errors(created)).toEqual([]);
        // The example of a layout, and the one of the rules.
        expect(entries.map(({ schema: file, name }) => ({ file, name }))).toEqual([
          { file: "schemas/purchase-order.json", name: "PurchaseOrder" },
          { file: "schemas/purchase-order.json", name: "PurchaseOrder" },
        ]);

        await writeFile(path, JSON.stringify({ ...config, resources: [entries[0]] }), "utf8");

        const synced = await executeSync(run, app);

        expect(errors(synced)).toEqual([]);
        expect(statuses(synced)).toContain("unchanged");
        // Another resource would have files of its own, and a migration that drops this one's table.
        expect(paths(synced).filter((file) => /generated/.test(file))).toEqual([]);
        expect(paths(synced).filter((file) => file.startsWith("migrations/0002"))).toEqual([]);
      },
    );
  });
});

describe("a schema with a title", () => {
  // As many generators of schemas write one: the document is a reference, and what it
  // refers to stands beside it with the title.
  it.each(["api-types.json", "schema.json"])(
    "is named by it where the document only refers to it, and not after %s",
    async (file) => {
      const document = {
        $ref: "#/definitions/PurchaseOrder",
        definitions: { PurchaseOrder: schema({ title: "Purchase Order" }) },
      };

      await begun({ [file]: document }, { dryRun: true }, (created) => {
        expect(errors(created)).toEqual([]);
        expect(resourcesOf(created)).toEqual([{ schema: `schemas/${file}` }]);
        expect(notes(created)).toEqual([]);
        expect(paths(created)).toContain("src/resources/purchase-orders/model.ts");
      });
    },
  );

  it("says so where its letters are not all in the name", async () => {
    await begun({ "size.json": schema({ title: "Größe" }) }, { dryRun: true }, (created) => {
      expect(errors(created)).toEqual([]);
      expect(resourcesOf(created)).toEqual([{ schema: "schemas/size.json" }]);
      expect(notes(created)).toHaveLength(1);
      expect(notes(created)[0]).toContain("its resource is called GrE.");
      expect(paths(created)).toContain("src/resources/gr-es/model.ts");
    });
  });

  it("says the name it gets where its title ends in Form, which is kept", async () => {
    await begun({ "size.json": schema({ title: "Größe Form" }) }, { dryRun: true }, (created) => {
      expect(errors(created)).toEqual([]);
      expect(notes(created)).toHaveLength(1);
      expect(notes(created)[0]).toContain("its resource is called GrEForm.");
      expect(paths(created)).toContain("src/resources/gr-e-forms/model.ts");
    });
  });

  it("says the name it gets, which has lost one ending and no more", async () => {
    await begun(
      { "size.json": schema({ title: "Größe Form Schema" }) },
      { dryRun: true },
      (created) => {
        expect(errors(created)).toEqual([]);
        expect(notes(created)).toHaveLength(1);
        expect(notes(created)[0]).toContain("its resource is called GrEForm.");
        expect(paths(created)).toContain("src/resources/gr-e-forms/model.ts");
      },
    );
  });

  it.each(["Purchase order", "OrderSchema", "Order (2nd)"])(
    "is not told of a name it gave: %s",
    async (title) => {
      await begun({ "x.json": schema({ title }) }, { dryRun: true }, (created) => {
        expect(errors(created)).toEqual([]);
        expect(resourcesOf(created)).toEqual([{ schema: "schemas/x.json" }]);
        expect(notes(created)).toEqual([]);
      });
    },
  );
});

describe("a refusal whose advice create cannot take", () => {
  const FRACTION = {
    type: "object",
    title: "Reading",
    required: ["id", "label"],
    properties: { id: { type: "number" }, label: { type: "string", minLength: 1 } },
  };

  it.each([
    {
      why: "a name the generated modules use",
      files: { "record.json": schema({ title: "Record" }) },
      options: {},
      add: "formation add schemas/record.json --name <Name>",
    },
    {
      why: "a name Rust uses",
      files: { "option.json": schema({ title: "Option" }) },
      options: { template: "rust-service" },
      add: "formation add schemas/option.json --name <Name>",
    },
    {
      why: "a key that is no key",
      files: { "reading.json": FRACTION },
      options: {},
      add: "--key <field>",
    },
    {
      why: "a name GraphQL keeps",
      files: { "query.json": schema({ title: "Query" }) },
      options: { graphql: "graph" },
      add: "formation add schemas/query.json --name <Name>",
    },
    {
      why: "two of one name",
      files: { "a.json": schema({ title: "Thread" }), "b.json": schema({ title: "Thread" }) },
      options: {},
      add: "formation add schemas/b.json --name <Name>",
    },
    {
      why: "a plural an agent's tools cannot be called by",
      files: { "long.json": schema({ title: `A${"b".repeat(139)}` }) },
      options: { mcp: "tools" },
      add: "formation add schemas/long.json --name <Name>, --plural <Plural>",
    },
    {
      why: "one of several, which the refusal does not say",
      files: { "a.json": schema({ title: "Thread" }), "b.json": schema({ title: "Record" }) },
      options: {},
      add: "formation add <schema> --name <Name>",
    },
  ])("says what create can do: $why", async ({ files, options, add }) => {
    await begun(files, options, (refused) => {
      const last = errors(refused).at(-1);

      expect(refused.ok).toBe(false);
      expect(refused.files).toEqual([]);
      expect(last?.code).toBe("project/resources-unusable");
      expect(last?.message).toContain("its --name is the package's");
      expect(last?.message).toContain(`"title"`);
      expect(last?.message).toContain(add);
    });
  });

  it.each([
    // A refusal about a field that is called `name`, which asks for no name.
    {
      why: "a field called name",
      files: {
        "order.json": schema({
          title: "Order",
          properties: {
            id: { type: "string", format: "uuid", readOnly: true },
            label: { type: "string" },
            name: { type: "string", format: "uuid", "x-formation-references": "Customer" },
          },
        }),
      },
      says: "points at a Customer",
    },
    {
      why: "several schemas in one document",
      files: { "x.json": { $defs: { A: schema(), B: schema() } } },
      says: "create has no --select",
    },
  ])("adds nothing to one that asks for something else: $why", async ({ files, says }) => {
    await begun(files, {}, (refused) => {
      const said = errors(refused).map(({ message }) => message);

      expect(said.join("\n")).toContain(says);
      expect(said.join("\n")).not.toContain("its --name is the package's");
    });
  });
});

describe("the flags of a create", () => {
  it("keeps the files of a list flag that is given twice", () => {
    // As commander calls it: with what the flag held before.
    expect(list("message.json, x.json", list("thread.json"))).toEqual([
      "thread.json",
      "message.json",
      "x.json",
    ]);
    expect(list("thread.json", undefined)).toEqual(["thread.json"]);
  });

  it.each([
    ["my-app", "cd my-app"],
    ["apps/my_app.2", "cd apps/my_app.2"],
    ["größe", "cd größe"],
    ["out my app", 'cd "out my app"'],
    ["it's", `cd "it's"`],
    ["a&b", 'cd "a&b"'],
    ["cost$HOME", "cd 'cost$HOME'"],
  ])("gives a first step that works when it is pasted, for %s", async (directory, step) => {
    await inDirectory(async (cwd) => {
      const created = await executeCreate(directory, create, cwd);
      const rust = await executeCreate(
        `rust/${directory}`,
        { ...create, template: "rust-service", name: "app" },
        cwd,
      );

      expect(created.next?.[0]).toBe(step);
      // The same line, written in another place.
      expect(rust.next?.[0]).toBe(step.replace(/^cd (["']?)/, "cd $1rust/"));
    });
  });

  it.each(["rust-service", "rust-fullstack", "rust-fullstack-single"])(
    "takes the one API %s is written for, by name, and says what to do about any other",
    async (template) => {
      await inDirectory(async (directory) => {
        const [plain, named, other] = await Promise.all(
          [undefined, "axum", "hono"].map(async (api, at) =>
            executeCreate(
              `app${at}`,
              {
                ...create,
                template,
                name: "app",
                dryRun: true,
                ...(api === undefined ? {} : { api }),
              },
              directory,
            ),
          ),
        );

        expect(errors(named!)).toEqual([]);
        expect(named!.files.length).toBeGreaterThan(20);
        expect(named!.files.map(({ path, content }) => [path, content])).toEqual(
          plain!.files.map(({ path, content }) => [path, content]),
        );
        expect(errors(other!).map(({ message }) => message)).toEqual([
          `The ${template} template does not leave --api open: it is written for axum alone. Leave --api out, or create from a template that leaves it open: service (hono, express, fastify); fullstack (hono, express, fastify).`,
        ]);
      });
    },
  );
});

describe("a TypeScript project's README, about its own entry point", () => {
  it.each(["service", "fullstack"])(
    "shows the call src/server.ts makes, with one thing added, from %s",
    async (template) => {
      await begun({ "a.json": schema({ title: "Thread" }) }, { template }, (created) => {
        // However the formatter broke the lines of either.
        const flat = (text: string): string => text.replace(/\s+/g, "").replace(/,(?=[)}])/g, "");
        const callIn = (path: string): string | undefined =>
          /createApp\((postgresRepositories.*?\})\)/.exec(flat(contentOf(created, path)))?.[1];
        const real = callIn("src/server.ts");

        expect(real).toContain("identify");
        expect(real).toContain("leaving");
        expect(callIn("README.md")).toBe(
          real?.replace("(database.client)", "(database.client,managed)"),
        );
      });
    },
  );

  it.each(["service", "fullstack"])(
    "names no test as this project's that it has not, from %s",
    async (template) => {
      await begun(
        { "a.json": schema({ title: "Thread" }) },
        { template, dryRun: true },
        (created) => {
          const readme = contentOf(created, "README.md").replace(/\s+/g, " ");

          expect(paths(created)).not.toContain("test/auth.test.ts");
          expect(readme).toContain(
            "the tests of a project created with `--auth oidc` (`test/auth.test.ts`)",
          );
          expect(readme).not.toContain("this project's own tests (`test/auth.test.ts`)");
        },
      );
    },
  );
});
