import type { FieldNode, FieldShape } from "@formationjs/core";
import {
  createTableSql,
  foreignKeySql,
  foreignKeysOf,
  tableDefinition,
} from "@formationjs/db-postgres";
import type { OwnScope, Resource } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";

import type { Kept } from "@formationjs/server-kit";

import { statementsOf } from "../emit-postgres.js";
import { javaTextBlock } from "../java.js";

/**
 * The resource the kit's own tests are run on, as a schema would have it. Its
 * Java is written by hand (`Notes`, in `tests.ts`), and its table and its
 * statements are not: they are made as any resource's are, so that what the
 * kit's Postgres test asks is what the emitter writes, over a field of every
 * kind and a key that is text.
 */

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "readOnly" | "references">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const options = (...values: readonly (string | number)[]): FieldShape => ({
  kind: "enum",
  options: values.map((value) => ({ value, label: String(value) })),
});

const BLANK = { optional: true } as const;

const NOTE = resourceFromForm(
  {
    name: "Note",
    fields: [
      field("slug", { kind: "string" }),
      field("count", { kind: "number", integer: true }),
      field("score", { kind: "number", integer: false }, BLANK),
      field("done", { kind: "boolean" }),
      field("at", { kind: "date", time: true, encoding: "iso-string" }),
      field("on", { kind: "date", time: false, encoding: "iso-string" }),
      field("size", options(1, 2), BLANK),
      field("colour", options("red", "sky blue"), BLANK),
      field("about", { kind: "string" }, { nullable: true }),
      field("site", { kind: "string", format: "url" }, BLANK),
      field("extra", { kind: "unsupported", reason: "no type" }, BLANK),
      field("tags", { kind: "array", of: { kind: "string" } }, BLANK),
      field("parent", { kind: "string" }, { ...BLANK, references: { resource: "Note" } }),
      field("createdAt", { kind: "date", time: true, encoding: "iso-string" }, { readOnly: true }),
    ],
    diagnostics: [],
  },
  { key: "slug" },
);

/** The table, and after it the key that ties one note to another, as a migration has them. */
const tableOf = (table: ReturnType<typeof tableDefinition>): string =>
  [
    createTableSql(table),
    ...foreignKeysOf(table).map((key) =>
      foreignKeySql(table.name, key).replace(" foreign key ", "\n  foreign key "),
    ),
  ].join("\n");

/**
 * The rules `KeepingTest` is run on: a note is for whoever its tags name, and
 * so is the one it hangs under.
 */
const keptFor = (resource: Resource): Kept => {
  const tagged: OwnScope = { kind: "list-field", field: "tags" };

  return {
    read: tagged,
    update: undefined,
    delete: undefined,
    seen: [{ field: "parent", to: resource, scope: tagged }],
    stamps: [],
  };
};

const sourceOf = (kit: string, resource: Resource): string =>
  [
    `package ${kit};`,
    "",
    "/** The table of {@link Notes}, and what its repository says: made as every resource's are. */",
    "final class NoteStatements {",
    "    static final String TABLE =",
    ...javaTextBlock(tableOf(tableDefinition(resource)), "            ").map((line, at, all) =>
      at === all.length - 1 ? `${line};` : line,
    ),
    "",
    "    static final Statements STATEMENTS =",
    ...statementsOf(resource),
    "",
    "    /** The same, where a note is for whoever its tags name. */",
    "    static final Statements GUARDED =",
    ...statementsOf(resource, keptFor(resource)),
    "",
    "    private NoteStatements() {}",
    "}",
    "",
  ].join("\n");

export const noteStatements = (kit: string): string =>
  // A constant that derives, which the emitter's tests hold it to.
  NOTE.kind === "failed" ? "" : sourceOf(kit, NOTE.value);
