import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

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
): Promise<Readonly<{ page: string; hook: string; paths: readonly string[] }>> => {
  const found: { page: string; hook: string; paths: readonly string[] }[] = [];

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
      paths: synced.files.flatMap(({ path, status }) => (status === "removed" ? [] : [path])),
    });
  });

  const [only] = found;

  if (only === undefined) throw new Error("no project was made");

  return only;
};

const PICK = "src/resources/jobs/JobListPick.tsx";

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
