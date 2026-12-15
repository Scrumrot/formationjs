import type { Diagnostic, Outcome } from "@formationjs/core";
import { failed, legible, ok } from "@formationjs/core";
import { selectSchema } from "@formationjs/ingest-json-schema";
import type { ResourceEntry } from "@formationjs/project";

import type { DocumentSchema, DocumentSchemas } from "./ingest.js";

/**
 * Which of a document's schemas `formation add --all` adds, and what becomes
 * of the rest.
 *
 * A document names far more than its records: the words of a status, a list of
 * pets, the body of an error. One of those must not stop the others, since
 * nearly every OpenAPI document has some, and it must not be left out without
 * a word either. So each schema ends in one of two places, the config or the
 * run's diagnostics.
 *
 * What is not decided here is whether a schema that *can* be a resource was
 * meant as one (`NewPet` beside `Pet`). Nothing in a document says, so it is
 * added, and `--except` is for whoever knows better.
 */

export type AllRequest = Readonly<{
  /** The document's path, as the config writes it. */
  path: string;
  read: DocumentSchemas;
  /** What each new entry has in common: the path, and the options that are for all of them. */
  shared: ResourceEntry;
  /** The config's entries that are already about this document. */
  present: readonly ResourceEntry[];
  /** Names (or pointers) to leave out. */
  except: readonly string[];
  /** Whether an entry can be a resource of this project: its generation, for the outcome. */
  attempt: (entry: ResourceEntry) => Promise<Outcome<unknown>>;
}>;

const quoted = (names: readonly string[]): string =>
  names.map((name) => `"${legible(name)}"`).join(", ");

// As many as can be read, in a refusal. A document may define thousands.
const MOST_NAMED = 20;

const passedOver = (severity: "info" | "warning", message: string, path: string): Diagnostic => ({
  severity,
  code: "project/schema-passed-over",
  message,
  source: path,
});

const refused = (message: string, path: string): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  source: path,
});

/** One line for a group of schemas, and none for an empty group. */
const group = (
  schemas: readonly DocumentSchema[],
  path: string,
  say: (names: string, one: boolean) => string,
): readonly Diagnostic[] =>
  schemas.length === 0
    ? []
    : [
        passedOver(
          "info",
          say(quoted(schemas.map((schema) => schema.name)), schemas.length === 1),
          path,
        ),
      ];

export const everyEntry = async (
  request: AllRequest,
): Promise<Outcome<readonly ResourceEntry[]>> => {
  const { path, read, shared, except } = request;
  const schemas = read.schemas;
  const named = (schema: DocumentSchema): readonly string[] =>
    schema.select === undefined ? [schema.name] : [schema.name, schema.select];
  const unknown = except.filter((name) => !schemas.some((schema) => named(schema).includes(name)));

  if (schemas.length === 0) {
    return failed([
      refused("The document names no schemas, so there is nothing for --all to add.", path),
    ]);
  }

  // A misspelt name here would add the very schema it was typed to keep out.
  if (unknown.length > 0) {
    return failed([
      refused(
        `--except names ${quoted(unknown)}, and the document has no schema called that. It has: ${quoted(schemas.slice(0, MOST_NAMED).map((schema) => schema.name))}${schemas.length > MOST_NAMED ? `, and ${schemas.length - MOST_NAMED} more` : ""}.`,
        path,
      ),
    ]);
  }

  // By the schema an entry finds and not by how it finds it: an entry may
  // select by a pointer, or by nothing where the document has only one.
  const taken = request.present.flatMap((entry) => {
    const found = selectSchema(read.document, entry.select);

    return found.kind === "found" ? [found.schema] : [];
  });
  const wanted = schemas.filter((schema) => !named(schema).some((name) => except.includes(name)));
  const present = wanted.filter((schema) => taken.includes(schema.schema));
  const fresh = wanted.filter((schema) => !present.includes(schema));
  const plain = fresh.filter((schema) => !schema.object);
  // Two names for one schema are one resource. The other name is only held
  // against it while the schema itself is wanted: `--except Pet` beside an
  // alias of `Pet` is how somebody asks for it under the alias.
  const aliases = fresh.filter(
    (schema) =>
      schema.object &&
      schema.aliasOf !== undefined &&
      wanted.some((other) => other.select === schema.aliasOf),
  );
  const candidates = fresh.filter((schema) => schema.object && !aliases.includes(schema));
  const tried = await Promise.all(
    candidates.map(async (schema) => {
      const entry: ResourceEntry = {
        ...shared,
        ...(schema.select === undefined ? {} : { select: schema.select }),
      };

      return { schema, entry, outcome: await request.attempt(entry) };
    }),
  );
  const said = [
    ...group(
      present,
      path,
      (names, one) =>
        `${names} ${one ? "is" : "are"} in the config already, and ${one ? "was" : "were"} left as ${one ? "it is" : "they are"}.`,
    ),
    ...group(
      plain,
      path,
      (names, one) =>
        `Not added, because ${one ? "it is not an object" : "they are not objects"} with properties, which a record has to be: ${names}.`,
    ),
    ...group(
      aliases,
      path,
      (names, one) =>
        `Not added, because ${one ? "it is another name" : "they are other names"} for a schema that has its own place here: ${names}.`,
    ),
    ...tried.flatMap(({ schema, outcome }) =>
      outcome.kind === "ok"
        ? []
        : [
            passedOver(
              "warning",
              `"${legible(schema.name)}" was not added. ${outcome.diagnostics
                .filter((diagnostic) => diagnostic.severity === "error")
                .map((diagnostic) => diagnostic.message)
                .join(" ")}`,
              path,
            ),
          ],
    ),
  ];
  const entries = tried.flatMap(({ entry, outcome }) => (outcome.kind === "ok" ? [entry] : []));

  // Nothing new is no failure where something was there before: the same
  // command run again, after a schema changed, is a sync.
  return entries.length === 0 && present.length === 0
    ? failed([refused("None of the document's schemas can be a resource.", path), ...said])
    : ok(entries, said);
};
