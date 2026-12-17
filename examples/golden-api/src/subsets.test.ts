import { executeResource } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import type { Complaint, Unwritten } from "./typechecking";
import { project, typecheck } from "./typechecking";

// Every subset of the operations compiles.
//
// A resource does not have to have all five operations (`--operations`, or
// `"operations"` in a project's config), and every emitter leaves out what the
// missing ones would have used: a status, an import, a helper. Leaving out too
// little is invisible until someone compiles the result, because a project's
// tsconfig, this one's and the service template's alike, refuses a
// declaration nothing reads. The committed golden resources all have all five,
// so the typecheck over them never saw it: a read-only resource did not
// compile (`collection` in its client), nor one that could only be deleted
// from (`COLUMNS` and `toRecord` in its Postgres repository).
//
// So this generates all 31 subsets, for each way a record is keyed and on
// both frameworks, with everything a run can be asked for (the database, the
// client, the description), and hands the lot to the compiler at once. Nothing
// is written: see `./typechecking`.

const OPERATIONS = ["list", "read", "create", "update", "delete"] as const;

/** Every subset of the operations but the empty one, which means "all of them". */
const SUBSETS = Array.from({ length: 2 ** OPERATIONS.length - 1 }, (_, index) =>
  OPERATIONS.filter((_operation, bit) => ((index + 1) >> bit) % 2 === 1),
);

type Shape = Readonly<{
  /** A folder name, and what a failure is reported under. */
  name: string;
  schema: string;
  key?: string;
  select?: string;
}>;

// One per way a record is keyed, which is what the emitters branch on beside
// the operations. And two more that are not about the key: a resource whose
// every field is the server's, so that a create and a replace take nothing
// from their input and must not name a parameter they never read; and one
// that is its key and nothing else, so that a replace has nothing to set at
// all. That last is the least a schema can say and still be a resource. One
// with no properties is refused (`resource/no-fields`), and the refusal points
// here, so this is the proof that what it points to compiles.
const SHAPES: readonly Shape[] = [
  { name: "uuid-added-by-the-server", schema: "../golden/schemas/order.json" },
  { name: "uuid-declared-by-the-schema", schema: "schemas/ticket.ts" },
  { name: "uuid-minted-by-the-client", schema: "schemas/device.json" },
  { name: "integer-numbered-by-storage", schema: "schemas/library.yaml", select: "Book" },
  { name: "integer-minted-by-the-client", schema: "schemas/seat.json", key: "number" },
  { name: "text-minted-by-the-client", schema: "schemas/product.json", key: "sku" },
  { name: "nothing-a-client-can-send", schema: "schemas/visit.json" },
  { name: "nothing-but-its-key", schema: "schemas/token.json" },
];

const APIS = ["hono", "express", "fastify"] as const;

type Generated = Readonly<{ what: string; ok: boolean; files: readonly Unwritten[] }>;

/** One run of the generator, in this process, writing nothing. */
const generated = async (
  shape: Shape,
  api: (typeof APIS)[number],
  operations: readonly string[],
): Promise<Generated> => {
  const what = `${shape.name}/${api}/${operations.join("-")}`;
  const run = await executeResource(
    shape.schema,
    {
      api,
      db: "postgres",
      client: "fetch",
      openapi: true,
      ...(shape.key === undefined ? {} : { key: shape.key }),
      ...(shape.select === undefined ? {} : { select: shape.select }),
      operations,
      out: `src/probe/${what}`,
      force: false,
      dryRun: true,
    },
    project,
  );

  return {
    what,
    ok: run.ok,
    files: run.files.flatMap((file) =>
      file.content === undefined || !file.path.endsWith(".ts")
        ? []
        : [{ path: file.path, content: file.content }],
    ),
  };
};

// Generating is quick. The time goes to the compiles, one per shape, of a
// few hundred modules each, which is still far less than a compile per subset
// would take. One shape at a time, and not all 744 runs at once: generated
// and formatted together, they were more than one process's heap holds
// (Node's default, about four gigabytes), once a create also took in a file
// of records. A shape's modules never import another's, so compiled apart
// they are checked exactly as they would be compiled together.
const SLOW = 600_000;

describe("every subset of the operations", () => {
  it("is 31 subsets, from one operation alone to all five", () => {
    expect(SUBSETS).toHaveLength(31);
    expect(new Set(SUBSETS.map((subset) => subset.join(","))).size).toBe(31);
    expect(SUBSETS).toContainEqual(["delete"]);
    expect(SUBSETS).toContainEqual(["read", "update", "delete"]);
    expect(SUBSETS).toContainEqual([...OPERATIONS]);
  });

  it(
    "compiles under this project's settings, for every kind of key and both frameworks",
    async () => {
      // What each run was, and how many modules it wrote, with what the
      // compiler said of its shape: the modules themselves are let go of once
      // they are compiled.
      const checked = await SHAPES.reduce<
        Promise<
          readonly Readonly<{
            runs: readonly Readonly<{ what: string; ok: boolean; files: number }>[];
            complaints: readonly Complaint[];
          }>[]
        >
      >(async (before, shape) => {
        const done = await before;
        const runs = await Promise.all(
          APIS.flatMap((api) => SUBSETS.map((subset) => generated(shape, api, subset))),
        );

        return [
          ...done,
          {
            runs: runs.map(({ what, ok, files }) => ({ what, ok, files: files.length })),
            complaints: typecheck(runs.flatMap((run) => run.files)),
          },
        ];
      }, Promise.resolve([]));
      const runs = checked.flatMap((shape) => shape.runs);
      const complaints = checked.flatMap((shape) => shape.complaints);

      expect(runs).toHaveLength(SHAPES.length * APIS.length * 31);
      expect(runs.filter((run) => !run.ok).map((run) => run.what)).toEqual([]);
      // Each run wrote its modules: a sweep that compiled nothing would pass.
      expect(runs.filter((run) => run.files < 5).map((run) => run.what)).toEqual([]);
      // Reported as the compiler put it, under the folder that names the
      // shape, the framework and the subset.
      expect(complaints.map((complaint) => `${complaint.file}: ${complaint.message}`)).toEqual([]);
    },
    SLOW,
  );
});
