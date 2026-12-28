import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { templateIds, templates } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import { create, errors, inDirectory, paths, run, statuses } from "./project.test-kit.js";
import { executeCreate, executeSync } from "./project.js";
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
        expect(contentOf(created, "README.md")).toContain("curl localhost:3000/chat-threads\n");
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
