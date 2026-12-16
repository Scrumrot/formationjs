import type { AskValidator, Diagnostic, FormIR, GeneratedFile, Outcome } from "@formationjs/core";
import { camelCase, failed, ok, tsString } from "@formationjs/core";
import { notText, readText } from "./read-text.js";
import type { NamedSchema, RoutesRead } from "@formationjs/ingest-json-schema";
import {
  everySchema,
  fromJsonSchema,
  readsAsObject,
  routesOf,
  selectSchema,
} from "@formationjs/ingest-json-schema";
import { fromZodModule } from "@formationjs/ingest-zod";
import type { SchemaLibraryId } from "@formationjs/registry";
import { emitZodSchema } from "@formationjs/schema-zod";
import { parse as parseYaml } from "yaml";

import { importSpecifier } from "./import-specifier.js";

/**
 * Reading a schema file into FormIR, with the validator module that goes with
 * it, for any generator that starts from a schema.
 *
 * `pipeline.ts` holds the same two routes inline, for forms. They are written
 * out again here rather than lifted from there so that the resource command
 * could land without reshaping the form pipeline underneath a branch that was
 * still changing it; folding the form pipeline onto this module is the
 * follow-up, and the two must not grow apart in the meantime.
 */

/** The validator module's name, relative to the generated folder, without extension. */
export const SCHEMA_MODULE = "schema";

export type IngestRequest = Readonly<{
  /** Absolute path of the schema file. */
  schemaPath: string;
  schemaLibrary: SchemaLibraryId;
  /** JSON Schema / OpenAPI: which schema in the document. */
  select?: string;
  /** Zod: which export holds the schema. */
  exportName?: string;
  /** Overrides the name derived from the schema. */
  name?: string;
}>;

export type IngestedSchema = Readonly<{
  form: FormIR;
  /**
   * Exported name of the validator in the schema module. Not always the name
   * the user's own module exports it under: see `ingestZod`.
   */
  schemaExport: string;
  /**
   * `authored`: the user's own Zod schema, re-exported. `generated`: a Zod
   * schema emitted from a document that could describe data but not check it.
   */
  origin: "authored" | "generated";
  /**
   * The schema module for a folder at `folderDir` (absolute). A function
   * because a re-export's import path depends on where the folder ends up,
   * and that is named after what the schema turned out to be called.
   */
  schemaFile: (folderDir: string) => GeneratedFile;
  /** Which of its document's own routes are about it. Present for a document, whether or not it has any. */
  routes?: RoutesRead;
  /** An authored schema, to ask about a value. A generated one knows nothing its IR does not. */
  askValidator?: AskValidator;
}>;

const unreadable = (message: string, source: string): Diagnostic => ({
  severity: "error",
  code: "schema/unreadable",
  message,
  source,
});

const ingestZod = async (request: IngestRequest): Promise<Outcome<IngestedSchema>> => {
  // Read as bytes before it is loaded as a module, for the one thing the
  // loader would not say: that the file is not UTF-8, or begins with a mark
  // nobody can see. A file that is not there is the loader's to report.
  const read = await readText(request.schemaPath);

  if (read.kind === "unreadable") {
    return failed([unreadable(notText(read, "The schema file") ?? "", request.schemaPath)]);
  }

  const outcome = await fromZodModule(request.schemaPath, {
    ...(request.exportName === undefined ? {} : { exportName: request.exportName }),
    ...(request.name === undefined ? {} : { name: request.name }),
  });

  if (outcome.kind === "failed") return outcome;

  const { form, exportName, askValidator } = outcome.value;
  // The name every generated module knows the schema by. It is the module's
  // own export name except in two cases. A default export has no name. And an
  // export named exactly like the record (`export const User = z.object(...)`
  // beside `type User`, the idiom of Zod's own documentation) has one that is
  // taken: the record type is `User` too, so the model imported `User` into
  // the module that declares `type User`, and the index exported it twice.
  // Both are given the name a schema read from a document gets, here, where
  // the schema module is written, so that no emitter has to know there was a
  // clash: they all read `schemaExport`.
  const schemaExport =
    exportName === "default" || exportName === form.name
      ? `${camelCase(form.name)}Schema`
      : exportName;

  return ok<IngestedSchema>(
    {
      form,
      schemaExport,
      origin: "authored",
      askValidator,
      // Re-exported, never re-emitted: refinements, transforms and custom
      // messages have no JSON Schema form, so a regenerated copy would
      // validate less than the schema the user wrote.
      schemaFile: (folderDir) => {
        const from = tsString(importSpecifier(folderDir, request.schemaPath));

        return {
          path: `${SCHEMA_MODULE}.ts`,
          content:
            exportName === schemaExport
              ? `export { ${schemaExport} } from ${from};\n`
              : `export { ${exportName} as ${schemaExport} } from ${from};\n`,
        };
      },
    },
    outcome.diagnostics,
  );
};

const parseDocument = (
  text: string,
  path: string,
):
  | Readonly<{ kind: "parsed"; document: unknown }>
  | Readonly<{ kind: "invalid"; message: string }> => {
  // The text has no byte-order mark by now, and is UTF-8: `readText` took
  // the one an editor writes and refused what it could not read as text.
  try {
    // YAML is a superset of JSON, but JSON.parse gives the better error
    // message for a `.json` file, so each extension gets its own parser.
    return {
      kind: "parsed",
      document: /\.ya?ml$/i.test(path)
        ? (parseYaml(text) as unknown)
        : (JSON.parse(text) as unknown),
    };
  } catch (cause) {
    return { kind: "invalid", message: cause instanceof Error ? cause.message : String(cause) };
  }
};

const readDocument = async (schemaPath: string): Promise<Outcome<unknown>> => {
  const read = await readText(schemaPath);
  const refused = notText(read, "The schema file");

  if (read.kind !== "text" || refused !== undefined) {
    return failed([unreadable(refused ?? "", schemaPath)]);
  }

  const parsed = parseDocument(read.text, schemaPath);

  return parsed.kind === "invalid"
    ? failed([unreadable(`The schema file is not valid: ${parsed.message}`, schemaPath)])
    : ok(parsed.document);
};

export type DocumentSchema = NamedSchema &
  Readonly<{
    /** Whether it is an object, which a record has to be. */
    object: boolean;
  }>;

export type DocumentSchemas = Readonly<{
  document: unknown;
  schemas: readonly DocumentSchema[];
}>;

/** Every schema a JSON Schema or OpenAPI document holds, for a run that wants all of them. */
export const schemasInDocument = async (schemaPath: string): Promise<Outcome<DocumentSchemas>> => {
  const read = await readDocument(schemaPath);

  return read.kind === "failed"
    ? read
    : ok({
        document: read.value,
        schemas: everySchema(read.value).map((entry) => ({
          ...entry,
          object: readsAsObject(entry.schema, read.value),
        })),
      });
};

const ingestDocument = async (request: IngestRequest): Promise<Outcome<IngestedSchema>> => {
  const read = await readDocument(request.schemaPath);

  if (read.kind === "failed") return read;

  const outcome = fromJsonSchema(read.value, {
    source: request.schemaPath,
    ...(request.select === undefined ? {} : { select: request.select }),
    ...(request.name === undefined ? {} : { name: request.name }),
  });

  if (outcome.kind === "failed") return outcome;

  const form = outcome.value;
  const schemaExport = `${camelCase(form.name)}Schema`;
  // Found, since the read above found it: there is no form out of a schema that is missing.
  const selected = selectSchema(read.value, request.select);
  const content = emitZodSchema(form, schemaExport);

  return ok<IngestedSchema>(
    {
      form,
      schemaExport,
      origin: "generated",
      schemaFile: () => ({ path: `${SCHEMA_MODULE}.ts`, content }),
      ...(selected.kind === "found" ? { routes: routesOf(read.value, selected.schema) } : {}),
    },
    outcome.diagnostics,
  );
};

export const ingestSchema = (request: IngestRequest): Promise<Outcome<IngestedSchema>> => {
  // No `default` arm: a schema library the registry marks available must be
  // given an ingest route here, or this fails to compile.
  switch (request.schemaLibrary) {
    case "zod":
      return ingestZod(request);
    case "json-schema":
    case "openapi":
      return ingestDocument(request);
    case "typebox":
    case "valibot":
    case "arktype":
    case "yup":
      return Promise.resolve(
        failed([
          {
            severity: "error",
            code: "emit/capability-unsupported",
            message: `The registry lists schema library "${request.schemaLibrary}" as available, but this CLI has no ingest route for it.`,
          },
        ]),
      );
  }
};
