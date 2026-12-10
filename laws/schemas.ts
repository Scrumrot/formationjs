import type { Gen } from "./kit.js";
import {
  between,
  constant,
  derive,
  either,
  listOf,
  mapped,
  oneOf,
  shaped,
  smaller,
  someOf,
  sometimes,
} from "./kit.js";

/**
 * Any schema somebody might hand the generator, as a JSON Schema document:
 * the form every other kind of schema reaches the generator through.
 *
 * Not only the schemas the generator would like. A property here may have a
 * name no identifier could be, or a name the generated code uses for itself,
 * or a shape the generator has no drawing for, because each of those is in
 * somebody's real schema and a law that was only ever held against tidy ones
 * says nothing about the day it meets one. Most properties are ordinary all
 * the same: a schema that is all trouble is refused before anything is
 * written, and a law about what is written has then been held against nothing.
 */

export type JsonSchema = Readonly<Record<string, unknown>>;

/** Names a field is likely to have. */
const ORDINARY = [
  "title",
  "status",
  "count",
  "notes",
  "email",
  "tags",
  "lines",
  "address",
  "done",
  "priority",
  "reference",
  "dueOn",
  "amount",
  "owner",
] as const;

/**
 * Names that are somebody's trouble: not identifiers, words the language
 * keeps, properties every object already has, the row marker, the names the
 * generated code gives its own things, and the names the routes keep for
 * paging.
 */
const AWKWARD = [
  "bed-number",
  "2nd",
  "class",
  "default",
  "a.b",
  "*",
  "constructor",
  "toString",
  "with space",
  "naïve",
  "",
  "$ref",
  "limit",
  "offset",
  "id",
  "createdAt",
  "updatedAt",
  "record",
  "page",
  "client",
  "props",
  "key",
  'quo"te',
  "back\\slash",
  "42",
] as const;

const PATTERNS = ["^[A-Z0-9-]+$", "^\\d{4}$", "^[a-z]+(-[a-z]+)*$"] as const;

const FORMATS = ["email", "uri", "uuid", "date", "date-time", "password"] as const;

const text: Gen<JsonSchema> = (seed, size) => ({
  type: "string",
  ...someOf(
    shaped({
      minLength: between(0, 3),
      maxLength: oneOf([8, 40, 255, 256, 1000]),
    }),
    40,
  )(derive(seed, 0), size),
  ...(sometimes(25)(derive(seed, 1), size)
    ? { format: oneOf(FORMATS)(derive(seed, 2), size) }
    : sometimes(15)(derive(seed, 3), size)
      ? { pattern: oneOf(PATTERNS)(derive(seed, 4), size) }
      : {}),
});

const choice: Gen<JsonSchema> = either<JsonSchema>([
  mapped(
    oneOf([["draft", "live", "retired"], ["low", "high"], ["EUR", "USD", "GBP"], ["only"]]),
    (options) => ({ type: "string", enum: options }),
  ),
  constant({ type: "integer", enum: [1, 2, 3] }),
]);

const number: Gen<JsonSchema> = (seed, size) => ({
  type: oneOf(["integer", "number"] as const)(derive(seed, 0), size),
  ...someOf(shaped({ minimum: between(0, 5), maximum: between(10, 100000) }), 40)(
    derive(seed, 1),
    size,
  ),
});

const truth: Gen<JsonSchema> = constant({ type: "boolean" });

const scalar: Gen<JsonSchema> = either([text, text, choice, number, truth]);

/** What the generator has no drawing for, each a different way of saying so. */
const unreadable: Gen<JsonSchema> = oneOf<JsonSchema>([
  {},
  { type: "null" },
  { oneOf: [{ type: "string" }, { type: "number" }] },
  { $ref: "#/$defs/nowhere" },
  { const: 3 },
  { type: "array" },
  { type: "array", items: { type: "array", items: { type: "string" } } },
  { not: { type: "string" } },
  { type: "string", contentEncoding: "base64" },
]);

const named =
  (names: Gen<string>, value: Gen<JsonSchema>, most: number, spare = 0): Gen<JsonSchema> =>
  (seed, size) => {
    // Named first and then valued, so that a name drawn twice is one property
    // and not two that overwrite each other out of order. `spare` lets an
    // object have more properties than its size alone would: a record with
    // one field is a small case, and few laws have much to say about it.
    const drawn = listOf(names, most, 1)(derive(seed, 0), size + spare);
    const unique = drawn.filter((name, at) => drawn.indexOf(name) === at);
    const required = unique.filter((_, at) => sometimes(60)(derive(seed, 500 + at), size));

    return {
      type: "object",
      properties: Object.fromEntries(
        unique.map((name, at) => [name, value(derive(seed, 600 + at), size)]),
      ),
      ...(required.length === 0 ? {} : { required }),
    };
  };

/** Something said about a property that is not its type. */
const said =
  (value: Gen<JsonSchema>): Gen<JsonSchema> =>
  (seed, size) => {
    const schema = value(derive(seed, 0), size);
    const nullable = sometimes(15)(derive(seed, 1), size) && typeof schema["type"] === "string";

    return {
      ...schema,
      ...(nullable ? { type: [schema["type"], "null"] } : {}),
      ...(sometimes(10)(derive(seed, 2), size) ? { readOnly: true } : {}),
      ...(sometimes(15)(derive(seed, 3), size) ? { description: "Said by its author." } : {}),
      ...(sometimes(10)(derive(seed, 4), size) ? { title: "Its Own Title" } : {}),
    };
  };

const property =
  (names: Gen<string>, odd: Gen<JsonSchema>): Gen<JsonSchema> =>
  (seed, size) => {
    const nested = smaller(property(names, odd));
    const group = named(names, nested, 3);
    const list: Gen<JsonSchema> = (inner, innerSize) => ({
      type: "array",
      items: either([scalar, group])(derive(inner, 0), innerSize),
      ...someOf(shaped({ minItems: between(0, 1), maxItems: between(2, 5) }), 30)(
        derive(inner, 1),
        innerSize,
      ),
    });
    // Nothing nested once the size has run out, or a schema would never end.
    const kinds: readonly [Gen<JsonSchema>, ...Gen<JsonSchema>[]] =
      size < 2 ? [scalar] : [scalar, scalar, scalar, group, list, odd];

    return said(either(kinds))(seed, size);
  };

const NAMES = ["Order", "Task", "Visit", "Product", "LineItem", "Person"] as const;

// Two ordinary names to one awkward one.
const NAME: Gen<string> = either([oneOf(ORDINARY), oneOf(ORDINARY), oneOf(AWKWARD)]);

/** A schema with everything in it that a real one might have, welcome or not. */
export const anySchema: Gen<JsonSchema> = (seed, size) => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: oneOf(NAMES)(derive(seed, 0), size),
  ...named(NAME, property(NAME, unreadable), 10, 3)(derive(seed, 1), size),
});

/** The names of a schema's own properties, in the order it gives them. */
export const propertyNames = (schema: JsonSchema): readonly string[] => {
  const properties = schema["properties"];

  return typeof properties === "object" && properties !== null ? Object.keys(properties) : [];
};

/** Any JSON value at all, most of them not schemas: what a file might hold by mistake. */
export const anyJson: Gen<unknown> = (seed, size) =>
  either<unknown>([
    oneOf<unknown>([null, true, 0, -1.5, "", "object", [], {}]),
    mapped(listOf(smaller(anyJson), 3), (items) => items),
    (inner, innerSize) =>
      Object.fromEntries(
        listOf(oneOf(["type", "properties", "items", "required", "enum", "$ref", "title"]), 4)(
          derive(inner, 0),
          innerSize,
        ).map((key, at) => [key, smaller(anyJson)(derive(inner, 10 + at), innerSize)]),
      ),
  ])(seed, size);
