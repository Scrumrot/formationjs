import type { Diagnostic } from "@formationjs/core";
import { legible, pascalCase } from "@formationjs/core";
import { mappedColumns, tableName } from "@formationjs/db-postgres";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { ReferenceTarget } from "@formationjs/resource";
import { resourceFromForm, targetFromForm } from "@formationjs/resource";

import type { SchemaWritten } from "./dump-schema.js";
import { said } from "./dump-schema.js";

/**
 * The schemas a dump came to, as formation itself reads them: the last step
 * of `formation schemas`, which asks the code `formation add` runs, and not
 * a copy of its rules.
 *
 * Each schema is read as `add` reads one (`fromJsonSchema`), made a resource
 * with the key the table has and with every other schema of the run to
 * point at (`resourceFromForm`), and the table formation would make for it
 * is named (`tableName`, `mappedColumns`). What `add` would refuse is said,
 * and so is every table and column formation would call something other
 * than the dump does. A plural that gives the table's name back where the
 * default does not is found here, and is what the run tells the person to
 * pass.
 */

export type SchemaHeld = SchemaWritten &
  Readonly<{
    /** The plural `add` has to be told, where formation's own would name the table otherwise. */
    plural?: string;
  }>;

type Read = Readonly<{
  schema: SchemaWritten;
  form: ReturnType<typeof fromJsonSchema>;
}>;

const refused = (
  schema: SchemaWritten,
  diagnostics: readonly Diagnostic[],
): readonly Diagnostic[] =>
  diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) =>
      said(
        "dump/not-accepted",
        `formation add would refuse ${schema.file} as it is written (${diagnostic.code}): ${diagnostic.message}`,
        [schema.table],
      ),
    );

/**
 * The plural a resource needs for formation's table to be this one: none
 * where its own plural already gives the name back, the table's own name
 * made PascalCase where that does, and `undefined` where nothing does.
 */
const pluralFor = (
  schema: SchemaWritten,
  own: string,
): Readonly<
  { kind: "own" } | { kind: "named"; plural: string } | { kind: "none"; table: string }
> => {
  const named = pascalCase(schema.tableName);

  return tableName({ plural: own }) === schema.tableName
    ? { kind: "own" }
    : named !== "" && tableName({ plural: named }) === schema.tableName
      ? { kind: "named", plural: named }
      : { kind: "none", table: tableName({ plural: own }) };
};

/** Every schema of a run, held to what formation makes of it. */
export const heldToFormation = (
  schemas: readonly SchemaWritten[],
): Readonly<{ schemas: readonly SchemaHeld[]; diagnostics: readonly Diagnostic[] }> => {
  const read: readonly Read[] = schemas.map((schema) => ({
    schema,
    form: fromJsonSchema(schema.document, { record: true }),
  }));
  const planned = read.map(({ schema, form }) => {
    const target =
      form.kind === "ok" ? targetFromForm(form.value, { key: schema.key })[0] : undefined;
    const plural = target === undefined ? undefined : pluralFor(schema, target.plural);

    return { schema, form, target, plural };
  });
  const named = (entry: (typeof planned)[number]): string | undefined =>
    entry.plural?.kind === "named" ? entry.plural.plural : undefined;
  // Every resource of the run, under the plural it will be added with, for
  // the ones that point at another to be read beside it, as a project of
  // all of them would read them.
  const others: readonly ReferenceTarget[] = planned.flatMap((entry) => {
    const form = entry.form;
    const plural = named(entry);

    return form.kind === "ok"
      ? targetFromForm(form.value, {
          key: entry.schema.key,
          ...(plural === undefined ? {} : { plural }),
        })
      : [];
  });
  const held = planned.map((entry) => {
    const { schema, form } = entry;
    const plural = named(entry);
    const resource =
      form.kind === "ok"
        ? resourceFromForm(form.value, {
            key: schema.key,
            ...(plural === undefined ? {} : { plural }),
            others,
          })
        : undefined;
    const path = [schema.table];
    const naming: readonly Diagnostic[] =
      entry.plural?.kind === "named"
        ? [
            said(
              "dump/plural-named",
              `formation names a table by the plural of its resource, and the plural of ${schema.title} it would make up does not give ${legible(schema.tableName)} back. Add the schema with --plural ${entry.plural.plural}, or give its entry in formation.config.json "plural": "${entry.plural.plural}".`,
              path,
            ),
          ]
        : entry.plural?.kind === "none"
          ? [
              said(
                "dump/name-changed",
                `formation names a table by the plural of its resource, and no plural gives ${legible(schema.tableName)} back: the table formation makes for ${schema.title} is called ${legible(entry.plural.table)}.`,
                path,
              ),
            ]
          : [];
    const columns: readonly Diagnostic[] =
      resource?.kind === "ok"
        ? mappedColumns(resource.value).flatMap((mapped) => {
            // Own keys only, as every lookup by a name a file chose.
            const column = Object.hasOwn(schema.columns, mapped.column.field)
              ? schema.columns[mapped.column.field]
              : undefined;

            return column === undefined || column === mapped.column.name
              ? []
              : [
                  said(
                    "dump/name-changed",
                    `formation would store "${legible(mapped.column.field)}" in a column called ${legible(mapped.column.name)}, and not ${legible(column)}.`,
                    [schema.table, column],
                  ),
                ];
          })
        : [];
    const diagnostics = [
      ...refused(schema, form.diagnostics),
      ...(resource === undefined ? [] : refused(schema, resource.diagnostics)),
      ...naming,
      ...columns,
    ];

    return { schema: { ...schema, ...(plural === undefined ? {} : { plural }) }, diagnostics };
  });

  return {
    schemas: held.map((each) => each.schema),
    diagnostics: held.flatMap((each) => each.diagnostics),
  };
};
