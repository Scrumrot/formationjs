import { hasErrors } from "@formationjs/core";
import type { ServerStack } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import { holds } from "./kit.js";
import { EVERYTHING, made, unreadable } from "./made.js";
import { anySchema } from "./schemas.js";

/**
 * Generating: a schema in, files out.
 *
 * Held against schemas whose properties have every kind of name there is: a
 * word the language keeps, a name with a quote in it, the names the generated
 * code gives its own things. Each of those is somebody's real column.
 */

const TYPESCRIPT: readonly ServerStack[] = [
  { api: "hono", database: "postgres", client: "fetch" },
  { api: "express", database: "postgres", client: "fetch" },
  { api: "fastify", database: "postgres", client: "fetch" },
];

const RUST: ServerStack = { api: "axum", database: "postgres" };

describe("generating a resource", () => {
  it("answers for any schema, in every language: with files, or with what stopped it", async () => {
    await holds(anySchema, async (schema) => {
      const outcomes = await Promise.all(
        [...TYPESCRIPT.map((server) => ({ ...EVERYTHING, server })), { server: RUST }].map(
          (asked) => made(schema, asked),
        ),
      );

      expect(outcomes.map((outcome) => hasErrors(outcome.diagnostics))).toEqual(
        outcomes.map((outcome) => outcome.kind === "failed"),
      );
    });
  });

  it("is a function: the same schema is the same files, byte for byte", async () => {
    // What makes a second `sync` a run that changes nothing, and a diff in
    // review a diff of what somebody changed.
    await holds(anySchema, async (schema) => {
      expect(await made(schema)).toEqual(await made(schema));
      expect(await made(schema, { server: RUST })).toEqual(await made(schema, { server: RUST }));
    });
  });

  it("writes each path once, and none that leaves the resource's folder", async () => {
    await holds(anySchema, async (schema) => {
      const outcomes = await Promise.all([made(schema), made(schema, { server: RUST })]);
      const paths = outcomes.map((outcome) =>
        outcome.kind === "ok" ? outcome.value.files.map((file) => file.path) : [],
      );

      expect(
        paths.map((written) => written.filter((path, at) => written.indexOf(path) !== at)),
      ).toEqual([[], []]);
      expect(
        paths.flat().filter((path) => /^(\/|[A-Za-z]:)|\\|(^|\/)\.\.?(\/|$)/.test(path)),
      ).toEqual([]);
    });
  });

  it("writes TypeScript a compiler can read, whatever the schema's fields are called", async () => {
    await holds(anySchema, async (schema) => {
      const outcomes = await Promise.all(
        TYPESCRIPT.map((server) => made(schema, { ...EVERYTHING, server })),
      );

      expect(
        outcomes.flatMap((outcome) =>
          outcome.kind === "ok"
            ? outcome.value.files
                .filter((file) => /\.tsx?$/.test(file.path))
                .flatMap((file) => unreadable(file.path, file.content))
            : [],
        ),
      ).toEqual([]);
    });
    // Twenty seconds' work by itself, for the compiler's parser is loaded and
    // every server written for each schema. Beside the rest of the suite it
    // went over the thirty every test has, and failed for that alone.
  }, 120_000);
});
