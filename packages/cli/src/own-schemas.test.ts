import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { templateIds, templates } from "@formationjs/project";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { create, errors, inDirectory, paths, run, statuses } from "./project.test-kit.js";
import { executeCreate, executeSync } from "./project.js";
import { speakingOf } from "./own-schemas.js";
import type { RunResult } from "./run.js";
import { executeUpgrade } from "./upgrade.js";

// `formation create --resources`: a project that begins with schemas somebody has, and
// not with the template's task. That such a project passes its own tests, and its run in
// a browser, is `scripts/golden-app.mjs` (the variant "begun with a chat of its own").
// Here it is what is written and what is refused.

/** With two words in its name, so that every spelling of one is told from the others. */
const THREAD = {
  title: "ChatThread",
  type: "object",
  required: ["id", "title", "createdAt"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    title: { type: "string", minLength: 1 },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
};
const MESSAGE = {
  title: "Message",
  type: "object",
  required: ["id", "threadId", "body"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    threadId: { type: "string", format: "uuid", "x-formation-references": "ChatThread" },
    body: { type: "string", minLength: 1 },
  },
};

type Files = Readonly<Record<string, unknown>>;

/** A folder with these files in it, and a create run there with `--resources`. */
const begun = async (
  files: Files,
  resources: readonly string[],
  options: Readonly<Record<string, unknown>>,
  body: (created: RunResult, directory: string) => Promise<void> | void,
): Promise<void> =>
  inDirectory(async (directory) => {
    await mkdir(join(directory, "mine"));
    await Promise.all(
      Object.entries(files).map(([name, content]) =>
        writeFile(
          join(directory, "mine", name),
          typeof content === "string" ? content : JSON.stringify(content),
          "utf8",
        ),
      ),
    );
    await body(
      await executeCreate("app", { ...create, ...options, resources }, directory),
      directory,
    );
  });

const CHAT = { "thread.json": THREAD, "message.json": MESSAGE };
const NAMED = ["mine/message.json", "mine/thread.json"];
const contentOf = (ran: RunResult, path: string): string =>
  ran.files.find((file) => file.path === path)?.content ?? "";

/** The port a template's README asks at: Spring's own, for the service in Java. */
const portOf = (template: string): number => (template === "spring-service" ? 8080 : 3000);

/** Every way a caller is identified that a template offers, since each lays a README of its own. */
const every = templateIds
  .filter((id) => templates[id].status === "available")
  .flatMap((id) =>
    (templates[id].options.auth ?? ["none"]).map((auth) => ({ template: id, auth })),
  );

describe("a project begun with its own schemas", () => {
  it("covers every template there is", () => {
    expect(every.length).toBeGreaterThanOrEqual(15);
  });

  it.each(every)(
    "says nothing of a task, from $template with --auth $auth",
    async ({ template, auth }) => {
      await begun(CHAT, NAMED, { template, auth, dryRun: true }, (created) => {
        expect(errors(created)).toEqual([]);

        const read = created.files.filter(({ path }) => path.endsWith(".md"));
        const left = read.flatMap(({ path, content }) =>
          content
            .split("\n")
            // Work in Rust runs "as a task of its own", which is another thing.
            .map((line) => line.replaceAll("a task of its own", ""))
            .filter((line) => /\btasks?\b|Task|Write the docs|"done"|"dueOn"/i.test(line))
            .map((line) => `${path}: ${line}`),
        );

        expect(read.length).toBeGreaterThan(0);
        expect(left).toEqual([]);
        expect(paths(created).filter((path) => /tasks?\b/i.test(path))).toEqual([]);
        // And of the thread, which can be made with nothing made before it.
        expect(contentOf(created, "README.md")).toContain(
          `curl localhost:${portOf(template)}/chat-threads\n`,
        );
        expect(contentOf(created, "README.md")).toMatch(/-d '\{"title":"[^"]+"\}'/);
      });
    },
  );

  it("lists them as they were given, whichever points at the other, and makes both tables first", async () => {
    await begun(CHAT, NAMED, {}, async (created, directory) => {
      const config = JSON.parse(contentOf(created, "formation.config.json")) as Readonly<{
        resources: unknown;
      }>;
      const migrations = paths(created).filter((path) => path.endsWith(".sql"));
      const sql = contentOf(created, "migrations/0001_create_tables.sql");

      expect(created.ok).toBe(true);
      expect(config.resources).toEqual([
        { schema: "schemas/message.json" },
        { schema: "schemas/thread.json" },
      ]);
      expect(JSON.parse(contentOf(created, "schemas/thread.json"))).toEqual(THREAD);
      expect(migrations.filter((path) => path.startsWith("migrations/"))).toEqual([
        "migrations/0001_create_tables.sql",
      ]);
      expect(sql).toContain('create table "chat_threads"');
      // The table pointed at is there by the time it is pointed at.
      expect(sql.indexOf("foreign key")).toBeGreaterThan(
        sql.indexOf('create table "chat_threads"'),
      );

      // What was generated from the files where they were is what is generated from
      // the project's copies of them.
      const synced = await executeSync(run, join(directory, "app"));

      expect(synced.ok).toBe(true);
      expect(statuses(synced)).toEqual(["unchanged"]);
    });
  });

  it("gives each the starter rules where callers are identified", async () => {
    await begun(CHAT, NAMED, { auth: "oidc", dryRun: true }, (created) => {
      const rules = { read: "signed-in", write: "signed-in" };

      expect(
        (
          JSON.parse(contentOf(created, "formation.config.json")) as Readonly<{
            resources: readonly Readonly<{ access: unknown }>[];
          }>
        ).resources.map(({ access }) => access),
      ).toEqual([rules, rules]);
    });
  });

  it("is upgraded with no task brought into it", async () => {
    await begun(CHAT, NAMED, { template: "fullstack" }, async (_, directory) => {
      const upgraded = await executeUpgrade(run, join(directory, "app"));

      expect(errors(upgraded)).toEqual([]);
      expect(upgraded.files.length).toBeGreaterThan(50);
      expect(
        upgraded.files.filter(({ status }) => status !== "unchanged").map(({ path }) => path),
      ).toEqual([]);

      // And again from the record that one left.
      const again = await executeUpgrade(run, join(directory, "app"));

      expect(statuses(again)).toEqual(["unchanged"]);
    });
  });

  it("begins with the task, and has nothing on record of this, where no schema is given", async () => {
    await inDirectory(async (directory) => {
      const created = await executeCreate("app", create, directory);

      expect(paths(created)).toContain("schemas/task.json");
      expect(paths(created)).toContain("migrations/0001_create_tasks.sql");
      expect(contentOf(created, "README.md")).toContain("curl localhost:3000/tasks\n");
    });
  });
});

describe("what a project cannot be begun with", () => {
  it.each([
    { why: "no schema", files: {}, named: [], says: "names no schema" },
    { why: "a file that is not there", files: {}, named: ["mine/x.json"], says: "no file" },
    {
      why: "a module, which may import what is not copied",
      files: { "x.ts": "export {};" },
      named: ["mine/x.ts"],
      says: "is not a JSON Schema or OpenAPI document",
    },
    {
      why: "two files of one name",
      files: CHAT,
      named: ["mine/thread.json", "mine/../mine/Thread.json"],
      says: "two files called",
    },
    {
      why: "a schema that points at one that was not given",
      files: CHAT,
      named: ["mine/message.json"],
      says: "points at a ChatThread",
    },
    {
      why: "a document that holds several",
      files: { "x.json": { $defs: { A: THREAD, B: MESSAGE } } },
      named: ["mine/x.json"],
      says: "create has no --select",
    },
  ])("$why, and nothing is written", async ({ files, named, says }) => {
    // A disk that tells case apart has no `Thread.json`: there it is put beside the other.
    await begun(
      named.some((path) => path.endsWith("Thread.json"))
        ? { ...files, "Thread.json": THREAD }
        : files,
      named,
      {},
      (refused) => {
        expect(refused.ok).toBe(false);
        // Never a bug in formation: the schemas are whoever ran it's.
        expect(["usage", "input"]).toContain(refused.problem);
        expect(
          errors(refused)
            .map(({ message }) => message)
            .join("\n"),
        ).toContain(says);
        expect(refused.files).toEqual([]);
      },
    );
  });

  it("a template of somebody's own, whose files may be written for what it begins with", async () => {
    await inDirectory(async (directory) => {
      await mkdir(join(directory, "template", "base", "schemas"), { recursive: true });
      await writeFile(join(directory, "thread.json"), JSON.stringify(THREAD), "utf8");
      await writeFile(
        join(directory, "template", "base", "schemas", "note.json"),
        JSON.stringify(THREAD),
        "utf8",
      );
      await writeFile(
        join(directory, "template", "formation.template.json"),
        JSON.stringify({
          formation: 1,
          label: "Mine",
          summary: "Mine",
          config: {
            server: { api: "hono", out: "src/resources" },
            resources: [{ schema: "schemas/note.json" }],
          },
        }),
        "utf8",
      );

      const refused = await executeCreate(
        "app",
        { ...create, template: "./template", resources: ["thread.json"] },
        directory,
      );

      expect(errors(refused).map(({ code }) => code)).toEqual(["project/resources-unusable"]);
      expect(errors(refused)[0]?.message).toContain("begins with resources of its own");
    });
  });
});

// ---- What the README says, of names that are awkward for it ---------------------------
//
// A template's README is written about a task, and a create puts the project's own
// resource in its place. It was done by looking for the word in the finished text, one
// rule after another: so a rule read what an earlier rule had written, and every rule
// read the project's own name. What follows is the names that went wrong that way.

/** A schema of two plain fields under a title, and whatever else a case is about. */
const titled = (
  title: string,
  properties: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> => ({
  title,
  type: "object",
  required: ["id", "name"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    name: { type: "string", minLength: 1 },
    ...properties,
  },
});

/** The fenced blocks of a README in one language, without their fences. */
const fenced = (readme: string, language: string): readonly string[] =>
  [...readme.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, "g"))].map(
    (found) => found[1] ?? "",
  );

describe("a README about a resource that holds the example's own word", () => {
  const cases = [
    {
      why: "a path that ends in it, and a field called by it",
      file: "sub-task.json",
      schema: titled("SubTask", { tasks: { type: "string", minLength: 1 } }),
      says: [
        "curl localhost:3000/sub-tasks\n",
        "curl 'localhost:3000/sub-tasks?limit=10'\n",
        '"tasks":"',
        '"resource": "sub-tasks"',
        '"schema": "schemas/sub-task.json"',
      ],
      never: ["sub-sub", "sub tasks'", "/sub tasks", '"sub tasks"'],
    },
    {
      why: "a field and a schema's file called by it",
      file: "user-tasks.json",
      schema: titled("Order", { tasks: { type: "array", items: { type: "string" } } }),
      says: ["curl localhost:3000/orders\n", '"tasks":["', '"schema": "schemas/user-tasks.json"'],
      never: ["user-orders", '"orders":'],
    },
    {
      why: "a schema's file that is the example's plural",
      file: "tasks.json",
      schema: titled("WorkItem"),
      says: ["curl localhost:3000/work-items\n", '"schema": "schemas/tasks.json"'],
      never: ["schemas/work-items.json"],
    },
  ];

  it.each(
    ["service", "fullstack", "rust-fullstack-single"].flatMap((template) =>
      cases.map((one) => ({ ...one, template })),
    ),
  )("$why, from $template", async ({ template, file, schema, says, never }) => {
    await begun({ [file]: schema }, [`mine/${file}`], { template, dryRun: true }, (created) => {
      const readme = contentOf(created, "README.md");

      expect(errors(created)).toEqual([]);
      expect(says.filter((text) => !readme.includes(text))).toEqual([]);
      expect(never.filter((text) => readme.includes(text))).toEqual([]);
    });
  });

  // The same project under a name that holds the word and under one that does not
  // differ in the name and in nothing else. Both names are as long, so that a table
  // the formatter lines up is the same table.
  it.each([
    ...every
      .filter(({ auth }) => auth === "none")
      .map(({ template }) => ({ template, name: "tasks-api", plain: "zebra-api" })),
    { template: "service", name: "tasks", plain: "zebra" },
    { template: "rust-fullstack-single", name: "tasks", plain: "zebra" },
  ])(
    "writes a project called $name by its name, from $template",
    async ({ template, name, plain }) => {
      const files = { "ticket.json": titled("Ticket") };
      const named = ["mine/ticket.json"];
      // A crate is spelt with an underscore where the package has a hyphen.
      const without = (text: string, called: string): string =>
        text.replaceAll(called, "@").replaceAll(called.replaceAll("-", "_"), "@");

      await begun(files, named, { template, name, dryRun: true }, async (created, directory) => {
        const other = await executeCreate(
          "other",
          { ...create, template, name: plain, dryRun: true, resources: named },
          directory,
        );
        const readme = contentOf(created, "README.md");

        expect(errors(created)).toEqual([]);
        expect(errors(other)).toEqual([]);
        expect(readme.split("\n")[0]).toBe(`# ${name}`);
        expect(readme).toContain(`curl localhost:${portOf(template)}/tickets\n`);
        expect(without(readme, name)).toBe(without(contentOf(other, "README.md"), plain));
      });
    },
  );
});

describe("the page of one's own that the README gives whole", () => {
  const pageIn = (readme: string): string =>
    fenced(readme, "tsx").find((code) => code.includes("export const FirstPage")) ?? "";

  /** What a compiler says of the file's syntax, which is where a reserved word shows. */
  const syntaxOf = (code: string): readonly string[] =>
    (
      ts.transpileModule(code, {
        fileName: "FirstPage.tsx",
        reportDiagnostics: true,
        compilerOptions: {
          jsx: ts.JsxEmit.Preserve,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
      }).diagnostics ?? []
    ).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n"));

  /** The names the page declares for what it holds: the list, its setter, and one of the list. */
  const declaredIn = (page: string): readonly string[] => [
    ...(/const \[(\w+), (\w+)\] = useState<readonly \w+Wire\[\]>/.exec(page)?.slice(1) ?? []),
    ...(/\.map\(\((\w+)\) =>/.exec(page)?.slice(1) ?? []),
  ];

  // Each is a name a resource may have, and a word a variable may not be called, or
  // one the page already uses for something else.
  it.each(
    [
      ...["Case", "Return", "Class", "Package", "New", "Default", "Await", "Arguments"].map(
        (title) => ({ title, template: "fullstack" }),
      ),
      { title: "Problem", template: "fullstack" },
      { title: "SubTask", template: "fullstack" },
      { title: "Case", template: "rust-fullstack" },
      { title: "Return", template: "rust-fullstack-single" },
    ].map((one) => ({ ...one, file: `${one.title.toLowerCase()}.json` })),
  )("parses for a resource called $title, from $template", async ({ title, template, file }) => {
    await begun(
      { [file]: titled(title) },
      [`mine/${file}`],
      { template, dryRun: true },
      (created) => {
        const page = pageIn(contentOf(created, "README.md"));
        const imported = [...page.matchAll(/from "\.\.\/(resources\/[^"]+)"/g)].map(
          (found) => found[1] ?? "",
        );

        expect(errors(created)).toEqual([]);
        expect(page).toContain(`create${title}Client({`);
        expect(page).toContain(`useState<readonly ${title}Wire[]>`);
        expect(syntaxOf(page)).toEqual([]);
        // Not named after the resource, so no resource's name is a variable.
        expect(declaredIn(page)).toEqual(["records", "setRecords", "record"]);
        expect(page).toContain("<li key={record.id}>{record.name}</li>");
        // And what it imports from is there.
        expect(imported).toHaveLength(2);
        expect(
          imported.filter(
            (module) => !paths(created).some((path) => path.endsWith(`/${module}.ts`)),
          ),
        ).toEqual([]);
      },
    );
  });

  // Asked of the rewriting and not of a create: the key and the shown field that a create
  // finds are identifiers today, and one that is not would come of a rule that changed.
  it("reads a field whose name is no identifier between brackets", async () => {
    const template = await readFile(
      new URL("../../project/templates/fullstack/base/README.md", import.meta.url),
      "utf8",
    );
    const said = speakingOf({
      schemas: "schemas/contact.json",
      schema: "schemas/contact.json",
      name: "Contact",
      plural: "Contacts",
      slug: "contacts",
      key: "contact-id",
      shown: "class",
      fields: "class",
      create: "{}",
      change: "{}",
    });
    const page = pageIn(
      said("README.md", template)
        .map((piece) => (typeof piece === "string" ? piece : piece.own))
        .join(""),
    );

    expect(page).toContain('<li key={record["contact-id"]}>{record.class}</li>');
    expect(syntaxOf(page)).toEqual([]);
  });
});

describe("the layout the README shows", () => {
  /** A list, a value inside a value, a secret and a state with moves, before anything plain. */
  const PARCEL = {
    title: "Parcel",
    type: "object",
    required: ["id", "status", "name"],
    properties: {
      id: { type: "string", format: "uuid", readOnly: true },
      tags: { type: "array", items: { type: "string" } },
      address: {
        type: "object",
        properties: { street: { type: "string" }, city: { type: "string" } },
      },
      passphrase: { type: "string", format: "password", minLength: 8 },
      status: {
        type: "string",
        enum: ["packed", "sent", "delivered"],
        default: "packed",
        "x-formation-moves": { packed: ["sent"], sent: ["delivered"] },
      },
      name: { type: "string", minLength: 1 },
      weight: { type: "number" },
    },
  };

  type Shown = Readonly<{
    schema: string;
    layout: Readonly<{
      form?: readonly Readonly<{ fields: readonly string[]; wide?: readonly string[] }>[];
      list?: readonly string[];
    }>;
  }>;

  const shownIn = (readme: string): Shown | undefined => {
    const block = fenced(readme, "json").find(
      (code) => code.includes('"layout"') && code.includes('"schema"'),
    );

    return block === undefined ? undefined : (JSON.parse(block) as Shown);
  };

  /** What a sync says of the project once the README's example is its config's. */
  const pasted = async (app: string, shown: Shown): Promise<RunResult> => {
    const path = join(app, "formation.config.json");
    const config = JSON.parse(await readFile(path, "utf8")) as Readonly<{
      resources: readonly Readonly<{ schema: string }>[];
    }>;

    expect(config.resources.map(({ schema }) => schema)).toContain(shown.schema);
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        resources: config.resources.map((entry) =>
          entry.schema === shown.schema ? { ...entry, ...shown } : entry,
        ),
      }),
      "utf8",
    );

    return executeSync({ ...run, dryRun: true }, app);
  };

  it.each([
    {
      why: "a list among the first fields",
      file: "article.json",
      schema: titled("Article", { tags: { type: "array", items: { type: "string" } } }),
      form: ["name", "tags"],
      list: ["name"],
    },
    {
      why: "a secret among them",
      file: "account.json",
      schema: titled("Account", {
        password: { type: "string", format: "password", minLength: 8 },
        email: { type: "string", format: "email" },
      }),
      form: ["name", "password", "email"],
      list: ["name", "email"],
    },
    {
      why: "a list, a nested value, a secret and a state with moves first",
      file: "parcel.json",
      schema: PARCEL,
      // The state has no control in the form: a page moves it.
      form: ["tags", "address", "passphrase", "name"],
      list: ["status", "name", "weight"],
    },
    {
      why: "nothing a client sends that a table can show",
      file: "bag.json",
      schema: {
        title: "Bag",
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", format: "uuid", readOnly: true },
          tags: { type: "array", items: { type: "string" } },
        },
      },
      form: ["tags"],
      // The key, which a record is shown by where nothing else can.
      list: ["id"],
    },
  ])("is one a sync takes as it is written, with $why", async ({ file, schema, form, list }) => {
    await begun(
      { [file]: schema },
      [`mine/${file}`],
      { template: "fullstack" },
      async (created, directory) => {
        const app = join(directory, "app");
        const shown = shownIn(await readFile(join(app, "README.md"), "utf8"));

        expect(errors(created)).toEqual([]);
        expect(shown?.schema).toBe(`schemas/${file}`);

        const synced = await pasted(app, shown ?? { schema: "", layout: {} });

        expect(errors(synced)).toEqual([]);
        expect(synced.ok).toBe(true);
        // And which fields it is of: the first that each part can place.
        expect(shown?.layout.form?.map(({ fields }) => fields)).toEqual([form]);
        expect(shown?.layout.form?.[0]?.wide).toEqual(form.slice(-1));
        expect(shown?.layout.list).toEqual(list);
      },
    );
  });

  // A project created by 0.8.0 has the names of its fields on record and not which of
  // them a table can show. An upgrade writes its README from that record.
  it.each([
    {
      why: "the field a record is known by",
      file: "parcel.json",
      schema: PARCEL,
      path: "/parcels",
      form: ["tags", "address", "passphrase", "status"],
      list: ["name"],
    },
    {
      // Known by its key, which this schema does not declare: a column of it is refused.
      why: "no list where a record is known by its key",
      file: "case.json",
      schema: {
        title: "Case",
        type: "object",
        required: ["summary"],
        properties: { summary: { type: "string", minLength: 1 } },
      },
      path: "/cases",
      form: ["summary"],
      list: undefined,
    },
  ])("is one a sync takes from a record that says nothing of kinds, with $why", async (one) => {
    await begun(
      { [one.file]: one.schema },
      [`mine/${one.file}`],
      { template: "fullstack" },
      async (_, directory) => {
        const app = join(directory, "app");
        const path = join(app, ".formation", "manifest.json");
        const held = JSON.parse(await readFile(path, "utf8")) as Readonly<{
          template: Readonly<{ starter: Readonly<Record<string, string>> }>;
        }>;
        const { form, list, ...older } = held.template.starter;

        // What this version put there, so that taking it out is taking something out.
        expect([typeof form, typeof list]).toEqual(["string", "string"]);
        expect(Object.keys(older).length).toBeGreaterThan(5);
        await writeFile(
          path,
          JSON.stringify({ ...held, template: { ...held.template, starter: older } }),
          "utf8",
        );

        const upgraded = await executeUpgrade(run, app);
        const readme = await readFile(join(app, "README.md"), "utf8");
        const shown = shownIn(readme);

        expect(errors(upgraded)).toEqual([]);
        // Still of its own resource, and of no task.
        expect(readme).toContain(`curl localhost:3000${one.path}\n`);
        expect(readme).not.toMatch(/\btasks\b/);

        const synced = await pasted(app, shown ?? { schema: "", layout: {} });

        expect(errors(synced)).toEqual([]);
        expect(synced.ok).toBe(true);
        // And which fields it is of: any the client sends in the form, and one column at most.
        expect(shown?.layout.form?.map(({ fields }) => fields)).toEqual([one.form]);
        expect(shown?.layout.list).toEqual(one.list);
      },
    );
  });
});
