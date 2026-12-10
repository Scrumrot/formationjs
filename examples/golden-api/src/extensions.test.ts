import { executeResource } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import { project, typecheck } from "./typechecking";

// An authored Zod schema is re-exported, never copied, so every generated
// folder imports the module it was written in. Which specifier finds that
// module depends on the module's extension: `./reading` finds `reading.ts`,
// and does not find `reading.mts`, which TypeScript resolves from
// `./reading.mjs` and from nothing shorter.
//
// The generated re-export dropped the extension whatever it was, so a schema
// kept in a `.mts` module generated without a word and did not compile
// (TS2307, in schema.ts, and in every module that reads the schema's type
// after it). Nothing is written here: see `./typechecking`.

// One compile, of a few modules and the libraries they import.
const SLOW = 120_000;

describe("an authored schema in a module that is imported by its extension", () => {
  it(
    "is re-exported by a specifier that resolves, and the folder compiles",
    async () => {
      const run = await executeResource(
        "schemas/reading.mts",
        {
          api: "hono",
          db: "postgres",
          client: "fetch",
          openapi: true,
          operations: [],
          out: "src/probe/extensions",
          force: false,
          dryRun: true,
        },
        project,
      );
      const files = run.files.flatMap((file) =>
        file.content === undefined || !file.path.endsWith(".ts")
          ? []
          : [{ path: file.path, content: file.content }],
      );
      const schema = files.find((file) => file.path.endsWith("/readings/schema.ts"));

      expect(run.ok).toBe(true);
      expect(schema?.content).toContain(
        'export { readingSchema } from "../../../../schemas/reading.mjs";',
      );
      expect(
        typecheck(files).map((complaint) => `${complaint.file}: ${complaint.message}`),
      ).toEqual([]);
    },
    SLOW,
  );
});
