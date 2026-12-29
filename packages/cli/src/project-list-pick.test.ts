import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { FILTER_MESSAGES } from "@formationjs/resource";
import { UUID_SPELLING } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { create, errors, inDirectory, run } from "./project.test-kit.js";
import { executeCreate, executeSync } from "./project.js";

// Which control a page has over its list for a field that points at another resource's
// record. What the control does is held in `examples/golden` (`list-picks.test.tsx`), and
// in the browser's run of a created project.

/** A customer known by a key of its own, and what is made for one. */
const CUSTOMER = (key: object) => ({
  title: "Customer",
  type: "object",
  required: ["id", "name"],
  properties: { id: key, name: { type: "string", minLength: 1 } },
});
const JOB = (key: object) => ({
  title: "Job",
  type: "object",
  required: ["id", "customerId"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    customerId: { ...key, "x-formation-references": "Customer" },
    placeId: { type: "string", format: "uuid" },
  },
});

const UUID = { type: "string", format: "uuid" };
const TEXT = { type: "string", minLength: 1, maxLength: 20 };
const NUMBER = { type: "integer", minimum: 1 };

/** The jobs' list page and its hook, of an app whose customers have this key. */
const pageOf = async (
  key: object,
  options: Readonly<Record<string, unknown>>,
  entry: Readonly<Record<string, unknown>> = {},
): Promise<
  Readonly<{ page: string; hook: string; handlers: string; paths: readonly string[] }>
> => {
  const found: { page: string; hook: string; handlers: string; paths: readonly string[] }[] = [];

  await inDirectory(async (directory) => {
    await mkdir(join(directory, "mine"));
    await writeFile(join(directory, "mine", "customer.json"), JSON.stringify(CUSTOMER(key)));
    await writeFile(join(directory, "mine", "job.json"), JSON.stringify(JOB(key)));

    const created = await executeCreate(
      "app",
      {
        ...create,
        template: "fullstack",
        ...options,
        resources: ["mine/customer.json", "mine/job.json"],
      },
      directory,
    );

    expect(errors(created)).toEqual([]);

    const config = created.files.find(({ path }) => path === "formation.config.json");
    const told = JSON.parse(config?.content ?? "{}") as Readonly<{
      resources: readonly Readonly<{ schema: string }>[];
    }>;

    await writeFile(
      join(directory, "app", "formation.config.json"),
      JSON.stringify({
        ...told,
        resources: told.resources.map((one) =>
          one.schema === "schemas/customer.json" ? { ...one, ...entry } : one,
        ),
      }),
    );

    const synced = await executeSync(run, join(directory, "app"));

    expect(errors(synced)).toEqual([]);

    const textOf = (name: string): string =>
      synced.files.find(({ path }) => path === `src/resources/jobs/${name}`)?.content ?? "";

    found.push({
      page: textOf("JobListPage.tsx"),
      hook: textOf("useJobListPage.ts"),
      handlers: textOf("handlers.ts"),
      paths: synced.files.flatMap(({ path, status }) => (status === "removed" ? [] : [path])),
    });
  });

  const [only] = found;

  if (only === undefined) throw new Error("no project was made");

  return only;
};

const PICK = "src/resources/jobs/JobListPick.tsx";

/**
 * A generated text without its spaces, and without the comma a call that was broken over
 * lines ends in: a project made here is laid out at a width that is not the repository's.
 */
const bare = (text: string): string => text.replace(/\s+/g, "").replaceAll(",)", ")");

describe("the control over a list for a field that points at a record", () => {
  it.each([
    { ui: "mui", data: "none" },
    { ui: "shadcn", data: "none" },
    { ui: "mui", data: "tanstack-query" },
  ])("is the pick and nothing else for a uuid, with $ui and $data", async (options) => {
    const { page, hook, paths } = await pageOf(UUID, options);

    expect(paths).toContain(PICK);
    expect(page).toMatch(
      /customerId\.from !== undefined \? \(\s*<JobListPick\b[^>]*\/>\s*\) : null/,
    );
    expect(hook).toContain("customerId: (held) => ({ customerId: held })");
    // A uuid that points at nothing has no control still.
    expect(hook).not.toMatch(/\bplaceId: \(held\)/);
  });

  it.each([
    { kind: "text", key: TEXT, reads: "({ customerId: held })" },
    { kind: "a whole number", key: NUMBER, reads: "({ customerId: Number(held) })" },
  ])(
    "is a box for the key where there is nothing to pick from, and the key is $kind",
    async ({ key, reads }) => {
      const { page, hook } = await pageOf(key, { ui: "mui" });

      expect(page).toMatch(/<JobListPick\b[^>]*\/>\s*\) : \(\s*<TextField\b/);
      expect(hook).toContain(`customerId: (held) => ${reads}`);
    },
  );

  it.each([{ ui: "mui" }, { ui: "shadcn" }])(
    "holds a uuid that is picked to the routes' own rule, in their words, with $ui",
    async (options) => {
      // The pick takes what is typed for the key once a question of its own
      // was refused. What is typed there may be part of a name, and sent as
      // it is the routes refuse it of the whole request.
      const { hook, handlers } = await pageOf(UUID, options);

      // The one pattern and the one sentence, in both files, from where each
      // is stated.
      expect(bare(handlers)).toContain(`constUUID=/${UUID_SPELLING}/i;`);
      expect(bare(hook)).toContain(`holds:(held)=>/${UUID_SPELLING}/i.test(held)`);
      expect(
        [hook, handlers].map((text) => text.includes(JSON.stringify(FILTER_MESSAGES.uuid))),
      ).toEqual([true, true]);
      // Held to it by name, said beside the control, and nothing asked meanwhile.
      expect(hook).toMatch(/const RULES\b[^=]*= \{\s*customerId: UUID,\s*\};/);
      expect(hook).toContain('error: wrongIn(view.narrowing, "customerId"),');
      expect(hook).toMatch(
        /NARROWED\.some\(\(name\) => wrongIn\(narrowed, name\) !== undefined\)\s*\? held/,
      );
    },
  );

  it("has no rule for a key that is text, and the rule for a whole number where it is one", async () => {
    const [text, number] = await Promise.all([
      pageOf(TEXT, { ui: "mui" }),
      pageOf(NUMBER, { ui: "mui" }),
    ]);

    // Any text is a key: nothing is said of it, and nothing held back.
    expect(text.hook).toContain("customerId: (held) => ({ customerId: held })");
    expect(text.hook).not.toContain("wrongIn");
    expect(text.hook).not.toContain(UUID_SPELLING);
    expect(bare(number.hook)).toMatch(/constRULES:[^;]*=\{customerId:WHOLE,/);
    expect(number.hook).not.toContain(UUID_SPELLING);
  });

  it("is none for a uuid of a resource whose records cannot be listed", async () => {
    const { page, hook, paths } = await pageOf(
      UUID,
      { ui: "mui" },
      { operations: ["read", "create"] },
    );

    expect(page).not.toBe("");
    expect(paths).not.toContain(PICK);
    expect(page).not.toContain("JobListPick");
    expect(hook).not.toMatch(/\bcustomerId: \(held\)/);
  });
});
