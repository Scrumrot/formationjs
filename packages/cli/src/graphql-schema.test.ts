import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Diagnostic } from "@formationjs/core";
import type { Operation, Resource } from "@formationjs/resource";
import { resourceFromForm, targetFromForm } from "@formationjs/resource";
import { graphSchemaOf, graphSchemaText } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { ingestSchema } from "./ingest.js";
import { readConfig } from "./project.js";

// The GraphQL schema of three projects that exist, each written out whole.
//
// The files in `./graphql` are the schema as the emitter writes it for an
// example project, kept to be read: a person deciding whether this is the
// schema they would want reads these, and a change to the emitter shows here
// as a difference in them. A project that sets "graphql": "graph" serves this
// text and no other: it is written as a module beside its app, and what
// answers a query builds its schema from that module (`emitGraphSchema`).
//
// To write one again after a change that is meant, print the text this test
// builds for its project into the file it names. Each is also a document
// Prettier leaves as it is, so `prettier --check` holds its layout.
//
// What one rule does to one field is asked beside the emitter
// (`packages/server-kit/src/emit-graphql-schema.test.ts`), and that the text
// is GraphQL whatever a schema holds, in `laws/surfaces.test.ts`.

const example = (path: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/${path}`, import.meta.url));

const written = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./graphql/${name}`, import.meta.url)), "utf8");

type Said = Readonly<{ text: string; diagnostics: readonly Diagnostic[] }>;

/** A project's resources, read from its config and its schema files as a run reads them. */
const resourcesOf = async (project: string): Promise<readonly Resource[]> => {
  const root = example(project);
  const config = await readConfig(root);

  if (config === undefined || config.kind === "failed") {
    throw new Error(`no config read in ${root}`);
  }

  const read = await Promise.all(
    config.value.resources.map(async (entry) => {
      const schemaPath = resolve(root, entry.schema);
      const ingested = await ingestSchema({
        schemaPath,
        // The examples say what a schema is written in by its extension.
        schemaLibrary: schemaPath.endsWith(".json") ? "json-schema" : "zod",
      });

      if (ingested.kind === "failed") throw new Error(JSON.stringify(ingested.diagnostics));

      return {
        form: ingested.value.form,
        options: {
          ...(entry.key === undefined ? {} : { key: entry.key }),
          ...(entry.plural === undefined ? {} : { plural: entry.plural }),
          ...(entry.operations === undefined
            ? {}
            : { operations: entry.operations as readonly Operation[] }),
        },
      };
    }),
  );
  const others = read.flatMap(({ form, options }) => targetFromForm(form, options));

  return read.map(({ form, options }) => {
    const resource = resourceFromForm(form, { ...options, others });

    if (resource.kind === "failed") throw new Error(JSON.stringify(resource.diagnostics));

    return resource.value;
  });
};

const schemaOf = async (project: string): Promise<Said> => {
  const schema = graphSchemaOf(await resourcesOf(project));

  if (schema.kind === "failed") throw new Error(JSON.stringify(schema.diagnostics));

  return { text: graphSchemaText(schema.value), diagnostics: schema.diagnostics };
};

describe("the GraphQL schema of an example project, written out", () => {
  it.each([
    // A thread read and listed, and messages and alerts that are only listed
    // and point at it.
    ["followed/hono", "followed.graphql"],
    // A key that is a whole number, and a list with no record to read.
    ["followed/open", "open.graphql"],
    // A key of each kind, and a record that points at each, itself included.
    ["linked", "linked.graphql"],
  ])("%s is %s, with nothing left out", async (project, file) => {
    const { text, diagnostics } = await schemaOf(project);

    expect(diagnostics).toEqual([]);
    expect(text).toBe(written(file));
  });
});
