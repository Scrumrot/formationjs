import { executeResource } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import type { Unwritten } from "./typechecking";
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

// Generating is quick. The time goes to one compile of a few thousand modules,
// which is still far less than a compile per subset would take.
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
      const runs = await Promise.all(
        SHAPES.flatMap((shape) =>
          APIS.flatMap((api) => SUBSETS.map((subset) => generated(shape, api, subset))),
        ),
      );
      const complaints = typecheck(runs.flatMap((run) => run.files));

      expect(runs).toHaveLength(SHAPES.length * APIS.length * 31);
      expect(runs.filter((run) => !run.ok).map((run) => run.what)).toEqual([]);
      // Each run wrote its modules: a sweep that compiled nothing would pass.
      expect(runs.filter((run) => run.files.length < 5).map((run) => run.what)).toEqual([]);
      // Reported as the compiler put it, under the folder that names the
      // shape, the framework and the subset.
      expect(complaints.map((complaint) => `${complaint.file}: ${complaint.message}`)).toEqual([]);
    },
    SLOW,
  );
});
