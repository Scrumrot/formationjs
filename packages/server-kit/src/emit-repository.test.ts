import type { FieldNode, FieldShape } from "@formationjs/core";
import type { ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { emitServerKit } from "./emit-server-kit.js";

// The in-memory repository, run. That it answers as the Postgres one does is
// asserted where both are running (examples/golden-api); here is what those
// records do not reach: a file of records one of which cannot be made.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "readOnly">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };

type Row = Readonly<Record<string, unknown>>;
type Repository = Readonly<{
  list: (
    query: Readonly<{ limit: number; offset: number }>,
  ) => Promise<Readonly<{ items: readonly Row[]; total: number }>>;
  create: (input: Row) => Promise<Readonly<{ kind: string; record?: Row }>>;
  createAll: (inputs: readonly Row[]) => Promise<Readonly<Record<string, unknown>>>;
}>;

/**
 * What the server fills of a record, as an app would hand it: an owner, and a
 * failure for one row, as a lookup that finds nobody would be.
 */
const managed = (input: Row): Row => {
  if (input["total"] === "nobody") throw new Error("no owner for this one");

  return { owner: "ada" };
};

/** The emitted repository over nothing, for a resource of these fields. */
const repositoryOf = async (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
): Promise<Repository> => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  const source =
    emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
    }).files.find((file) => file.path === "repository.ts")?.content ?? "";
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const module = (await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
  )) as Readonly<{ createMemoryOrderRepository: (options: unknown) => Repository }>;

  return module.createMemoryOrderRepository({ managed });
};

const all = { limit: 100, offset: 0 };
// A field only the server fills, and has no default for: the app's to supply.
const owner = field("owner", text, { readOnly: true });

describe("a file of records, stored in memory", () => {
  it("stores none of them where one cannot be made, as a database stores none", async () => {
    // Each was stored as it was made, so the rows before the one that failed
    // were kept, and so were the rows after it: the file was answered as
    // failed with all but one of its records in the list. Sent again, a file
    // with keys of its own was then refused for keys it had itself taken.
    const repository = await repositoryOf([field("total", text), owner]);

    await expect(
      repository.createAll([{ total: "one" }, { total: "nobody" }, { total: "three" }]),
    ).rejects.toThrow("no owner for this one");
    expect(await repository.list(all)).toEqual({ items: [], total: 0 });
  });

  it("stores none where the keys are the client's, so the file can be sent again whole", async () => {
    const repository = await repositoryOf([field("id", text), field("total", text), owner]);
    const file = [
      { id: "a", total: "one" },
      { id: "b", total: "nobody" },
      { id: "c", total: "three" },
    ];

    await expect(repository.createAll(file)).rejects.toThrow("no owner for this one");
    expect((await repository.list(all)).total).toBe(0);
    // Mended, it is taken whole: no key of it is held by half of an earlier try.
    expect(
      await repository.createAll(file.map((row) => ({ ...row, total: `${row.total}!` }))),
    ).toEqual({ kind: "created", count: 3 });
  });

  it("answers as it did, and stores the records a create at a time would have", async () => {
    const filed = await repositoryOf([field("id", text), field("total", text), owner]);
    const single = await repositoryOf([field("id", text), field("total", text), owner]);
    const rows = [
      { id: "a", total: "one" },
      { id: "b", total: "two" },
    ];

    expect(await filed.createAll(rows)).toEqual({ kind: "created", count: 2 });
    expect(await Promise.all(rows.map((row) => single.create(row)))).toEqual(
      rows.map((row) => ({ kind: "created", record: { ...row, owner: "ada" } })),
    );
    expect(await filed.list(all)).toEqual(await single.list(all));
    expect(await filed.createAll([])).toEqual({ kind: "created", count: 0 });
  });

  it("still refuses a file for a key that is taken or is in it twice, and stores none of it", async () => {
    const repository = await repositoryOf([field("id", text), field("total", text), owner]);

    await repository.create({ id: "a", total: "held" });

    expect(
      await repository.createAll([
        { id: "a", total: "one" },
        { id: "b", total: "two" },
        { id: "b", total: "three" },
      ]),
    ).toEqual({
      kind: "refused",
      refusals: [
        { index: 0, kind: "taken" },
        { index: 2, kind: "repeated" },
      ],
    });
    expect((await repository.list(all)).total).toBe(1);
  });

  it("numbers the records of a file one after another, and after the records before it", async () => {
    const repository = await repositoryOf([
      field("id", whole, { readOnly: true }),
      field("total", text),
      owner,
    ]);

    await repository.create({ total: "first" });
    await expect(repository.createAll([{ total: "one" }, { total: "nobody" }])).rejects.toThrow();
    expect(await repository.createAll([{ total: "one" }, { total: "two" }])).toEqual({
      kind: "created",
      count: 2,
    });

    const keys = (await repository.list(all)).items.map((item) => item["id"]);

    // No number twice, and each above the last: which numbers a file that was
    // not stored used up is no more said here than a database says it.
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).toBe(1);
    expect([...keys].sort((left, right) => Number(left) - Number(right))).toEqual(keys);
  });
});

describe("a resource whose state has moves", () => {
  // The contract, and the store that keeps nothing: neither has a replace
  // that is told a key and a body and shown no record (`replaces`). The
  // handlers ask whether a write is a move of the record as it is held, and
  // a method that took none would be a way past that for whoever wires a
  // repository in by hand.
  const status: FieldNode = {
    ...field("status", {
      kind: "enum",
      options: ["draft", "submitted", "approved"].map((value) => ({ value, label: value })),
    }),
    defaultValue: "draft",
  };
  const moves = [
    { from: "draft", to: "submitted" },
    { from: "submitted", to: "approved" },
  ];
  const sourceOf = (fields: readonly FieldNode[]): string => {
    const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] });

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return (
      emitServerKit({
        resource: outcome.value,
        schemaModule: "schema",
        schemaExport: "orderSchema",
        schemaOrigin: "generated",
      }).files.find((file) => file.path === "repository.ts")?.content ?? ""
    );
  };

  it("has no replace in the contract or in memory, and says why", () => {
    const source = sourceOf([field("title", text), { ...status, moves }]);

    expect(source).not.toMatch(/^update[:(]/m);
    expect(source).toMatch(/^revise[:(]/m);
    expect(source).toContain(
      " * `status` may move from the word it holds to the word that would be written.",
    );
  });

  it("has one for the same fields with no moves", () => {
    expect(sourceOf([field("title", text), status])).toMatch(/^update[:(]/m);
  });

  it("stores no record by a replace: the repository it makes has none to call", async () => {
    const stored = await repositoryOf([field("title", text), { ...status, moves }]);

    expect(Object.keys(stored)).toContain("revise");
    expect(Object.keys(stored)).not.toContain("update");
  });
});
