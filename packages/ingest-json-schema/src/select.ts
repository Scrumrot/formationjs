import { legible } from "@formationjs/core";

/**
 * Finding the one schema to generate from inside a document that may hold many.
 *
 * A bare JSON Schema *is* the schema. An OpenAPI document is a container: its
 * schemas live under `components.schemas`, and "the form" could be any of them
 * or a request body buried in `paths`. Selection is kept apart from the walk so
 * the walk never has to know which kind of document it was handed.
 */

export type JsonRecord = Readonly<Record<string, unknown>>;

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Own-key lookup, so a schema named `constructor` reports "not found" instead of finding a prototype member. */
export const own = (record: JsonRecord, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

/**
 * Whether a schema allows null and nothing else, in any of the three ways a
 * document says so. Here, beside the other questions both the reading and the
 * walk over a document's names ask: an alternative that is null is not one of
 * the kinds of value a field may be, and the two have to agree on that.
 */
export const isNullSchema = (schema: unknown): boolean =>
  isRecord(schema) &&
  (own(schema, "type") === "null" ||
    own(schema, "const") === null ||
    // Not `enum: []`: every one of no values is null only vacuously. It
    // allows nothing, null included, and read as null it made whatever it
    // stood beside nullable.
    (Array.isArray(own(schema, "enum")) &&
      (own(schema, "enum") as readonly unknown[]).length > 0 &&
      (own(schema, "enum") as readonly unknown[]).every((value) => value === null)));

// JSON Pointer (RFC 6901) inside a URI fragment: percent-decoding comes first,
// then `~1` → `/`, then `~0` → `~`. The order matters — `~01` must come out as
// `~1`, not `/`.
const decodeSegment = (segment: string): string => {
  const unescape = (value: string): string => value.replace(/~1/g, "/").replace(/~0/g, "~");

  try {
    return unescape(decodeURIComponent(segment));
  } catch {
    // A stray `%` is not valid percent-encoding. Treat it as literal text
    // rather than failing the whole lookup over one malformed segment.
    return unescape(segment);
  }
};

/**
 * The steps of a fragment that is a JSON Pointer: `#` is the document, and
 * `#/…` is one step for each `/`, an empty one included, since `""` is a
 * name an object may hold (`#/$defs/` is the schema named `""`, not
 * `$defs`). Any other fragment is a plain name (an `$anchor`'s), which is
 * no pointer, and has no steps to follow: read as one, `#foo` found the
 * document's own `foo`.
 */
export const pointerSegments = (pointer: string): readonly string[] | undefined =>
  pointer === "#" || pointer === ""
    ? []
    : pointer.startsWith("#/")
      ? pointer.slice(2).split("/").map(decodeSegment)
      : undefined;

/** Resolves a local `#/…` pointer, or `undefined` when any step is missing, or it is no pointer. */
export const resolvePointer = (root: unknown, pointer: string): unknown =>
  pointerSegments(pointer)?.reduce<unknown>(
    (node, segment) =>
      Array.isArray(node)
        ? /^\d+$/.test(segment)
          ? (node as readonly unknown[])[Number(segment)]
          : undefined
        : isRecord(node)
          ? own(node, segment)
          : undefined,
    root,
  );

// Where named schemas live, in lookup order: OpenAPI 3, JSON Schema 2019-09+,
// then draft-07 and Swagger 2.
const NAME_STORES: readonly (readonly string[])[] = [
  ["components", "schemas"],
  ["$defs"],
  ["definitions"],
];

const storeAt = (root: unknown, segments: readonly string[]): JsonRecord | undefined => {
  const node = segments.reduce<unknown>(
    (current, segment) => (isRecord(current) ? own(current, segment) : undefined),
    root,
  );

  return isRecord(node) ? node : undefined;
};

export type NamedSchema = Readonly<{
  /** The name it has in the document, or its title where it is the document. */
  name: string;
  /** What `selectSchema` finds it by. Left out where the schema is the document itself. */
  select?: string;
  schema: unknown;
  /** Where the schema is a reference to another of these and nothing else: what selects that one. */
  aliasOf?: string;
}>;

// What may stand beside a `$ref` without adding a rule to it.
const ANNOTATIONS: readonly string[] = ["title", "description", "summary", "deprecated"];

/** What a schema that is only a reference refers to. */
const referredTo = (document: unknown, schema: unknown): unknown => {
  const ref = isRecord(schema) ? own(schema, "$ref") : undefined;

  return isRecord(schema) &&
    typeof ref === "string" &&
    ref.startsWith("#") &&
    Object.keys(schema).every((key) => key === "$ref" || ANNOTATIONS.includes(key))
    ? resolvePointer(document, ref)
    : undefined;
};

const encodeSegment = (segment: string): string =>
  // A fragment may hold a `$` as it is, and `#/$defs/…` is how people write one.
  encodeURIComponent(segment.replace(/~/g, "~0").replace(/\//g, "~1")).replace(/%24/g, "$");

/**
 * Every schema a document holds under a name, and the document itself where it
 * is a schema, each with what selects it.
 *
 * By its name, which is what somebody would type, wherever the name finds it.
 * A pointer where it does not: a name a second store has as well (a document
 * with both `$defs` and `definitions`) finds the first of the two, and one
 * that starts with a `#` would be read as a pointer.
 */
export const everySchema = (document: unknown): readonly NamedSchema[] => {
  if (!isRecord(document)) return [];

  const stored = NAME_STORES.flatMap((store) =>
    Object.entries(storeAt(document, store) ?? {}).map(([name, schema]) => ({
      name,
      schema,
      pointer: `#/${[...store, name].map(encodeSegment).join("/")}`,
    })),
  );
  const title = own(document, "title");
  const selected = stored.map(({ name, schema, pointer }, index) => ({
    name,
    schema,
    select:
      name.startsWith("#") || stored.slice(0, index).some((before) => before.name === name)
        ? pointer
        : name,
  }));

  return [
    ...(isContainer(document)
      ? []
      : [{ name: typeof title === "string" ? title : "the document itself", schema: document }]),
    ...selected.map((entry) => {
      const target = referredTo(document, entry.schema);
      const other =
        target === undefined
          ? undefined
          : selected.find((one) => one !== entry && one.schema === target);

      return other === undefined ? entry : { ...entry, aliasOf: other.select };
    }),
  ];
};

const namedSchemas = (root: unknown): readonly (readonly [string, unknown])[] =>
  NAME_STORES.flatMap((segments) => Object.entries(storeAt(root, segments) ?? {}));

const SCHEMA_KEYWORDS: readonly string[] = [
  "type",
  "properties",
  "$ref",
  "allOf",
  "oneOf",
  "anyOf",
  "enum",
  "items",
];

/**
 * A container document describes an API and is not itself a schema. The
 * `openapi`/`swagger` marker settles it; failing that, a document carrying no
 * schema keyword of its own but holding named schemas is a container too (a
 * bare `{ "$defs": { … } }` file).
 */
const isContainer = (document: JsonRecord): boolean =>
  own(document, "openapi") !== undefined ||
  own(document, "swagger") !== undefined ||
  !SCHEMA_KEYWORDS.some((keyword) => own(document, keyword) !== undefined);

export type Selection =
  | Readonly<{ kind: "found"; schema: unknown; name: string | undefined }>
  | Readonly<{ kind: "missing"; message: string }>;

// Names as they can be read. These are a document's own, listed before any of
// it has been read as a schema, so one of them may hold a character nobody
// can see: shown as its number, it is the one somebody would have to fix.
//
// And as many as can be read: a document may define thousands.
const MOST_NAMED = 20;

const listed = (names: readonly string[]): string =>
  names.length === 0
    ? "none"
    : [
        ...names.slice(0, MOST_NAMED).map((name) => `"${legible(name)}"`),
        ...(names.length > MOST_NAMED ? [`and ${names.length - MOST_NAMED} more`] : []),
      ].join(", ");

export const selectSchema = (document: unknown, select: string | undefined): Selection => {
  if (!isRecord(document)) {
    return { kind: "missing", message: "The document is not a JSON object." };
  }

  const named = namedSchemas(document);
  const names = named.map(([name]) => name);

  if (select !== undefined && select.startsWith("#")) {
    const schema = resolvePointer(document, select);
    const segments = pointerSegments(select) ?? [];

    return schema === undefined
      ? { kind: "missing", message: `Nothing at pointer "${legible(select)}".` }
      : { kind: "found", schema, name: segments[segments.length - 1] };
  }

  if (select !== undefined) {
    const match = named.find(([name]) => name === select);

    return match === undefined
      ? {
          kind: "missing",
          message: `No schema named "${legible(select)}". Available: ${listed(names)}. Use a "#/…" pointer to reach anything else.`,
        }
      : { kind: "found", schema: match[1], name: select };
  }

  if (!isContainer(document)) {
    const title = own(document, "title");

    return { kind: "found", schema: document, name: typeof title === "string" ? title : undefined };
  }

  const only = named[0];

  // Guessing among several schemas would generate the wrong form with total
  // confidence, so more than one is an error that lists the choices.
  return named.length === 1 && only !== undefined
    ? { kind: "found", schema: only[1], name: only[0] }
    : {
        kind: "missing",
        message:
          named.length === 0
            ? 'The document holds no named schemas. Point at one with a "#/…" pointer.'
            : `The document holds ${named.length} schemas; pick one with --select. Available: ${listed(names)}.`,
      };
};
