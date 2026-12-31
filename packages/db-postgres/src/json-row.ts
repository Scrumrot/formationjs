import { holdsJsonNull, recordExpression } from "./emit-repository.js";
import type { MappedColumn } from "./emit-table.js";

/**
 * A row as one JSON document, and a document taken apart into a row: what a
 * repository in a language other than TypeScript is written with. Postgres
 * does every conversion, so no language has a spelling of a date or a number
 * of its own to get wrong.
 */

/** A property's name as SQL text. */
const literal = (text: string): string => `'${text.replace(/'/g, "''")}'`;

/** `jsonb_build_object` takes a hundred arguments: fifty properties. */
const PROPERTIES_PER_OBJECT = 50;

/**
 * A row as the JSON a record is: each property under the name it has on the
 * wire, one to a line. More than fifty properties are several objects joined
 * into one.
 */
export const recordJson = (columns: readonly MappedColumn[]): string =>
  Array.from({ length: Math.ceil(columns.length / PROPERTIES_PER_OBJECT) }, (_, index) =>
    columns.slice(index * PROPERTIES_PER_OBJECT, (index + 1) * PROPERTIES_PER_OBJECT),
  )
    .map((some) =>
      [
        "jsonb_build_object(",
        ...some.map(
          (mapped, index) =>
            `  ${literal(mapped.column.field)}, ${recordExpression(mapped)}${index === some.length - 1 ? "" : ","}`,
        ),
        ")",
      ].join("\n"),
    )
    .join(" || ");

/**
 * A column's value, taken out of the input bound as JSON at a position.
 *
 * Text comes out of JSON as text and is cast to the column's type, which is
 * how a number keeps every digit and a date-time is read by Postgres itself.
 * A list is unpacked in the order it was sent. A document is stored as the
 * JSON it is, and its blank is SQL's: null in a column that may be empty is
 * the column left empty, except where the schema gives the value no type and
 * requires it, so that null is a value like any other.
 *
 * `sent` is the JSON as SQL: a parameter (`$1`), or the column of a step
 * that holds each row of a list. Given, and not replaced into the text
 * afterwards: a property's name is a literal in that text, and the `$1` of
 * `price$1` was replaced with the rest, so every row was read by a name no
 * row has.
 */
export const sentValue = (mapped: MappedColumn, sent: string): string => {
  const property = literal(mapped.column.field);

  // No `default` arm: a new way of storing a value has to say here how it is
  // taken out of a body, or fail to compile.
  switch (mapped.column.storage) {
    case "scalar":
      return `(${sent}->>${property})::${mapped.column.type}`;
    case "array":
      return `case when jsonb_typeof(${sent}->${property}) = 'array' then array(select "item" from jsonb_array_elements_text(${sent}->${property}) with ordinality as "items"("item", "at") order by "at")::${mapped.column.type} end`;
    case "document":
      return holdsJsonNull(mapped)
        ? `${sent}->${property}`
        : `nullif(${sent}->${property}, 'null'::jsonb)`;
  }
};
