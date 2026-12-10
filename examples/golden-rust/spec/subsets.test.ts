import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { generateResource } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import type { ScratchCrate } from "./crate";
import { CLIPPY, SLOW, complaintsOf, declaring, scratchCrate } from "./crate";

// Every subset of the operations compiles, with nothing left over.
//
// A resource does not have to have all five operations (`--operations`), and
// every emitter leaves out what the missing ones would have used: a variant,
// an import, a helper. In Rust, leaving out too little is a warning (a
// function nobody calls, a variant nobody constructs) and leaving out too
// much is an error, and a project that builds with warnings denied, as CI
// should, stops on either. The committed golden resources all have all five,
// so compiling them never asks the question.
//
// So this generates all 31 subsets for each way a record is keyed, as modules
// of one crate, and hands the crate to clippy with warnings denied. It is the
// counterpart of `subsets.test.ts` in the golden API, which does the same
// with the TypeScript compiler.
//
// The crate is the one `crate.ts` makes: under `target`, built against what
// the golden project is built against, and in the edition before its own.

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const OPERATIONS = ["list", "read", "create", "update", "delete"] as const;

/** Every subset of the operations but the empty one, which means "all of them". */
const SUBSETS = Array.from({ length: 2 ** OPERATIONS.length - 1 }, (_, index) =>
  OPERATIONS.filter((_operation, bit) => ((index + 1) >> bit) % 2 === 1),
);

type Shape = Readonly<{
  /** A module name, and what a failure is reported under. */
  name: string;
  schema: string;
  library: "json-schema" | "openapi";
  key?: string;
  select?: string;
}>;

// One per way a record is keyed, which is what the emitters branch on beside
// the operations, and the three that are not about the key: a resource whose
// every field is the server's, one that is its key and nothing else, and the
// one made of everything the others lack.
const SHAPES: readonly Shape[] = [
  { name: "uuid_added", schema: "../../golden/schemas/order.json", library: "json-schema" },
  {
    name: "uuid_from_the_client",
    schema: "../../golden-api/schemas/device.json",
    library: "json-schema",
  },
  {
    name: "integer_from_storage",
    schema: "../../golden-api/schemas/library.yaml",
    library: "openapi",
    select: "Book",
  },
  {
    name: "integer_from_the_client",
    schema: "../../golden-api/schemas/seat.json",
    library: "json-schema",
    key: "number",
  },
  {
    name: "text_from_the_client",
    schema: "../../golden-api/schemas/product.json",
    library: "json-schema",
    key: "sku",
  },
  {
    name: "nothing_a_client_can_send",
    schema: "../../golden-api/schemas/visit.json",
    library: "json-schema",
  },
  {
    name: "nothing_but_its_key",
    schema: "../../golden-api/schemas/token.json",
    library: "json-schema",
  },
  { name: "uuid_declared", schema: "../schemas/oddity.json", library: "json-schema" },
];

type Written = Readonly<{
  module: string;
  ok: boolean;
  files: number;
  problems: readonly string[];
}>;

/** One run of the generator, written as a module of the crate. */
const written = async (
  crate: ScratchCrate,
  shape: Shape,
  operations: readonly string[],
): Promise<Written> => {
  const module = `${shape.name}_with_${operations.join("_")}`;
  const outcome = await generateResource({
    schemaPath: here(shape.schema),
    schemaLibrary: shape.library,
    // With the database: the Postgres repository leaves out what a missing
    // operation would have used, as every other module does.
    server: { api: "axum", database: "postgres" },
    // And described: a resource with no operation on its collection, or none
    // on one record, has no path item for it, and what holds one is left out.
    openapi: true,
    outDir: join(crate.root, "src"),
    operations: OPERATIONS.filter((operation) => operations.includes(operation)),
    ...(shape.key === undefined ? {} : { key: shape.key }),
    ...(shape.select === undefined ? {} : { select: shape.select }),
  });

  if (outcome.kind === "failed") {
    return {
      module,
      ok: false,
      files: 0,
      problems: outcome.diagnostics.map((diagnostic) => diagnostic.message),
    };
  }

  // Under a folder of the run's own: every subset of one resource is
  // generated into a folder of the same name.
  await crate.write(
    outcome.value.files.map((file) => ({ ...file, path: `src/${module}/${file.path}` })),
  );

  return { module, ok: true, files: outcome.value.files.length, problems: [] };
};

describe("every subset of the operations, in Rust", () => {
  it("is 31 subsets, from one operation alone to all five", () => {
    expect(SUBSETS).toHaveLength(31);
    expect(new Set(SUBSETS.map((subset) => subset.join(","))).size).toBe(31);
  });

  it(
    "compiles with warnings denied, for every kind of key",
    async () => {
      const crate = await scratchCrate("subsets");
      const runs = await Promise.all(
        SHAPES.flatMap((shape) => SUBSETS.map((subset) => written(crate, shape, subset))),
      );

      expect(runs).toHaveLength(SHAPES.length * 31);
      expect(runs.filter((run) => !run.ok).map((run) => [run.module, run.problems])).toEqual([]);
      // Each run wrote its modules: a sweep that compiled nothing would pass.
      expect(runs.filter((run) => run.files < 7).map((run) => run.module)).toEqual([]);

      await crate.write([declaring(runs.map((run) => run.module))]);

      // A line per complaint, each under the module whose folder names the
      // shape and the subset.
      const checked = await crate.cargo(CLIPPY);

      expect(complaintsOf(checked.output).slice(0, 40)).toEqual([]);
      expect(checked.code).toBe(0);
    },
    SLOW,
  );
});
