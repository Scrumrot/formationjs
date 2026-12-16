import type { Diagnostic, Told } from "@formationjs/core";
import {
  alikeValues,
  fewest,
  hiddenCharacters,
  holdsUnseen,
  isSoundName,
  legible,
  withoutUnseen,
} from "@formationjs/core";
import type { JsonRecord } from "./select.js";
import { isRecord, own, resolvePointer } from "./select.js";

/**
 * The names a schema document is written in, asked about before the document
 * is read.
 *
 * A property's name, an option and a label reach the IR, and are asked about
 * there (`schema-text.ts` in core). These never do. A keyword is read by
 * being looked up, and one with a zero-width space in it is looked up and
 * not found: `maxLength` spelled that way is no rule at all, and nothing
 * says so. An entry of `required` is matched against the properties' names,
 * and one that matches none makes the field it was written for optional and
 * nullable, in silence. Each fails by being quietly dropped, which is worse
 * than failing loudly: the schema generates, and what it generates checks
 * less than the schema says.
 *
 * So exactly those are refused, in the words every other name is refused in
 * (`hiddenCharacters`), and nothing that would not be dropped:
 *
 * - **A key that would be a keyword without the character.** Taken out, what
 *   is left is a keyword this generator reads, or one JSON Schema or an
 *   OpenAPI schema object defines (`KEYWORDS`). Any other key is left alone,
 *   whatever it holds. This once refused every key with such a character,
 *   and a whole schema was refused for an extension keyword in French with
 *   a no-break space in it: a key formation does not read, in a document it
 *   has no business judging the vocabulary of.
 * - **An entry of `required` that names no property of its schema.** One
 *   that is a property's name, character for character, is not spoken of
 *   here at all: the property itself is refused (in the IR), by a message
 *   that says what to do about it, and that is the one message. A schema
 *   that came from Zod has a `required` list nobody wrote.
 * - **A discriminator's `propertyName`**, which is a property's name.
 *
 * The keys of a discriminator's `mapping` are the values the union is told
 * apart by. A value is data, and is kept; what is asked of them is what is
 * asked of sibling values everywhere, whether two of them are drawn alike,
 * and it is answered as it is everywhere: with a warning, beside a document
 * that is read all the same (`alikeValues` in core).
 *
 * Nothing else. The keys of `properties` are property names and are asked
 * about in the IR. What is inside `default`, `const`, `enum` and `examples`
 * is data. And a schema nothing points at is not walked: `$defs` is followed
 * by its references and not read through, so a definition nobody uses stops
 * nobody.
 */

/**
 * Every keyword a schema object can have that somebody could mean: those
 * this generator reads, and those of JSON Schema (drafts 4 to 2020-12) and
 * of an OpenAPI schema object, whether it reads them or not. One it does
 * not read may be one a later version does, and `uniqueItems` with a hidden
 * character in it is a rule its author believes is stated.
 */
const KEYWORDS: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "id",
  "$ref",
  "$anchor",
  "$dynamicRef",
  "$dynamicAnchor",
  "$recursiveRef",
  "$recursiveAnchor",
  "$vocabulary",
  "$comment",
  "$defs",
  "definitions",
  "type",
  "enum",
  "const",
  "multipleOf",
  "maximum",
  "exclusiveMaximum",
  "minimum",
  "exclusiveMinimum",
  "maxLength",
  "minLength",
  "pattern",
  "maxItems",
  "minItems",
  "uniqueItems",
  "maxContains",
  "minContains",
  "maxProperties",
  "minProperties",
  "required",
  "dependentRequired",
  "dependentSchemas",
  "dependencies",
  "properties",
  "patternProperties",
  "additionalProperties",
  "propertyNames",
  "unevaluatedProperties",
  "unevaluatedItems",
  "items",
  "prefixItems",
  "additionalItems",
  "contains",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "format",
  "contentEncoding",
  "contentMediaType",
  "contentSchema",
  "title",
  "description",
  "default",
  "deprecated",
  "readOnly",
  "writeOnly",
  "examples",
  // An OpenAPI schema object's own.
  "nullable",
  "discriminator",
  "xml",
  "externalDocs",
  "example",
  // Read by this generator and in neither vocabulary.
  "enumNames",
  "x-enumNames",
]);

/** The keywords of a discriminator object. */
const DISCRIMINATOR_KEYWORDS: ReadonlySet<string> = new Set(["propertyName", "mapping"]);

/** What every keyword of this generator's own begins with. */
const OURS = "x-formation-";

/** The record a field's value is the key of, and what becomes of this one when that one is deleted. */
export const REFERENCES = "x-formation-references";
export const ON_DELETE_KEYWORD = "x-formation-on-delete";

/** The keywords a schema's author writes, which are the ones a message lists. */
const WRITTEN: readonly string[] = [REFERENCES, ON_DELETE_KEYWORD];

/**
 * Every keyword of this generator's own that something reads: a closed set.
 * The two after the written ones are how the Zod ingest says what a date is
 * held as, and nobody writes them.
 */
const OWN: ReadonlySet<string> = new Set([...WRITTEN, "x-formation-date", "x-formation-coerce"]);

/** The keywords that are said of a field, and mean nothing anywhere else. */
const OF_A_FIELD: readonly string[] = WRITTEN;

/**
 * Whether a key is a keyword spelled with a character nobody can see: not
 * one as it stands, and one once the character is taken out.
 */
const isHiddenKeyword = (key: string, keywords: ReadonlySet<string>): boolean => {
  if (!holdsUnseen(key)) return false;

  const plain = withoutUnseen(key);

  return keywords.has(plain) || plain.startsWith(OURS);
};

/** Keywords whose value is one schema. */
const ONE_SCHEMA: readonly string[] = [
  "additionalProperties",
  "additionalItems",
  "unevaluatedProperties",
  "unevaluatedItems",
  "items",
  "contains",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
];

/** Keywords whose value is a list of schemas. `items` was one in older drafts. */
const LIST_OF_SCHEMAS: readonly string[] = ["allOf", "anyOf", "oneOf", "prefixItems", "items"];

/** Those of them whose schemas say what the schema holding them is. */
const JOINED: readonly string[] = ["allOf", "anyOf", "oneOf"];

/** Keywords whose value is schemas by name. Only `properties` adds its names to where a schema is. */
const SCHEMAS_BY_NAME: readonly string[] = ["properties", "patternProperties", "dependentSchemas"];

/**
 * No schema is followed deeper than this. Far past any document a person
 * wrote, and what stops one a tool wrote from ending the process: this walk
 * goes down by calling itself.
 */
const DEEPEST = 256;

type Walk = Readonly<{
  /** Every schema object already asked about. A document may point at one from a thousand places, or from itself. */
  seen: Set<unknown>;
  found: Diagnostic[];
  /** The texts a warning among them is about, for the line that counts what is not listed: see `fewest`. */
  about: Map<Diagnostic, readonly string[]>;
}>;

type Where = Readonly<{
  root: unknown;
  path: readonly string[];
  depth: number;
  source: string | undefined;
  /**
   * Whether this schema is a property's own: a value of `properties`, or
   * what one of those is by reference or is joined from. The schema of a
   * list's items is not, nor the document's outermost.
   */
  field: boolean;
}>;

const ofField = (path: readonly string[]): string =>
  path.length === 0 ? "the schema" : `"${legible(path.join("."))}"`;

// The place is put into words only for a name that is refused. A document
// has a keyword for every rule it states, nearly all of them sound, and the
// words for each were most of what this walk cost.
const refused = (text: string, place: () => string, where: Where): readonly Diagnostic[] =>
  isSoundName(text)
    ? []
    : hiddenCharacters(text, {
        place: place(),
        code: "schema/hidden-character",
        path: where.path,
        source: where.source,
      });

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? (value as readonly unknown[]).filter((entry): entry is string => typeof entry === "string")
    : [];

const stops = (code: Diagnostic["code"], message: string, where: Where): Diagnostic => ({
  severity: "error",
  code,
  message,
  ...(where.path.length > 0 ? { path: where.path } : {}),
  ...(where.source === undefined ? {} : { source: where.source }),
});

/**
 * What is wrong with the keywords of formation's own on one schema object.
 *
 * One nothing reads is refused, where every other key nobody reads is passed
 * over: a document's own extensions are its own business, and these are
 * written for formation to act on. `x-formation-refrences` passed over is a
 * foreign key its author believes is there. And one that is read only of a
 * field is refused anywhere else for the same reason: on a list's items it
 * would be a list of references, which nothing generated holds.
 */
const ownKeywords = (schema: JsonRecord, where: Where): readonly Diagnostic[] => [
  ...Object.keys(schema)
    // One with a character nobody can see in it is refused for that, above.
    .filter((keyword) => keyword.startsWith(OURS) && !OWN.has(keyword) && !holdsUnseen(keyword))
    .map((keyword) =>
      stops(
        "schema/keyword-unknown",
        `"${legible(keyword)}" of ${ofField(where.path)} is not a keyword formation has. Those it has are ${WRITTEN.map((known) => `"${known}"`).join(" and ")}. One it does not know is refused and not passed over, because a hint that is misspelt would otherwise do nothing and say nothing.`,
        where,
      ),
    ),
  ...(where.field
    ? []
    : OF_A_FIELD.filter((keyword) => own(schema, keyword) !== undefined).map((keyword) =>
        stops(
          "schema/keyword-unusable",
          `"${keyword}" is said of a field, a property of the schema, and here it is said of ${where.path.length === 0 ? "the schema itself" : `something inside ${ofField(where.path)} (a list's items, say)`}. Nothing is generated from it there: a field that holds a list of keys is stored as a list, with no foreign key behind it. Take the keyword off, or make the field one key.`,
          where,
        ),
      )),
];

/** What one schema object's own names hold, before anything inside it. */
const namesOf = (schema: JsonRecord, where: Where): readonly Diagnostic[] => {
  const discriminator = own(schema, "discriminator");
  const declared = isRecord(discriminator) ? discriminator : {};
  const propertyName = own(declared, "propertyName");
  const properties = own(schema, "properties");
  const declaredNames = isRecord(properties) ? properties : {};

  return [
    ...ownKeywords(schema, where),
    ...Object.keys(schema)
      .filter((keyword) => isHiddenKeyword(keyword, KEYWORDS))
      .flatMap((keyword) =>
        refused(
          keyword,
          () => `The keyword "${legible(keyword)}" of ${ofField(where.path)}`,
          where,
        ),
      ),
    ...strings(own(schema, "required"))
      // One that is a property of this schema is that property's to be told
      // of, once, where the way out can be said.
      .filter((name) => !Object.hasOwn(declaredNames, name))
      .flatMap((name) =>
        refused(
          name,
          () => `The name "${legible(name)}" in "required" of ${ofField(where.path)}`,
          where,
        ),
      ),
    ...Object.keys(declared)
      .filter((keyword) => isHiddenKeyword(keyword, DISCRIMINATOR_KEYWORDS))
      .flatMap((keyword) =>
        refused(
          keyword,
          () => `The keyword "${legible(keyword)}" of the discriminator of ${ofField(where.path)}`,
          where,
        ),
      ),
    ...(typeof propertyName === "string"
      ? refused(
          propertyName,
          () =>
            `The discriminator's property name "${legible(propertyName)}" of ${ofField(where.path)}`,
          where,
        )
      : []),
  ];
};

/**
 * The keys of one schema object's discriminator mapping that are drawn
 * alike. Values, and so compared and answered as values are: see the top of
 * this file.
 */
const alikeKeys = (schema: JsonRecord, where: Where): readonly Told[] => {
  const discriminator = own(schema, "discriminator");
  const mapping = own(isRecord(discriminator) ? discriminator : {}, "mapping");

  return alikeValues(Object.keys(isRecord(mapping) ? mapping : {}), {
    many: "keys of the discriminator's mapping",
    of: ofField(where.path),
    path: where.path,
    source: where.source,
  });
};

/** The schemas one schema object holds or points at, each with where it is. */
const insideOf = (
  schema: JsonRecord,
  where: Where,
): readonly Readonly<{ schema: unknown; path: readonly string[]; field: boolean }>[] => {
  const reference = own(schema, "$ref");

  return [
    // A reference is followed inside the document only, as the reading is.
    // What a field is by reference is still the field.
    ...(typeof reference === "string" && reference.startsWith("#")
      ? [{ schema: resolvePointer(where.root, reference), path: where.path, field: where.field }]
      : []),
    ...ONE_SCHEMA.map((keyword) => ({
      schema: own(schema, keyword),
      path: where.path,
      field: false,
    })),
    ...LIST_OF_SCHEMAS.flatMap((keyword) => {
      const listed = own(schema, keyword);

      return Array.isArray(listed)
        ? (listed as readonly unknown[]).map((entry) => ({
            schema: entry,
            path: where.path,
            // What a field is joined from, or is one of (a key, or null), is
            // the field. The items of a list are not.
            field: where.field && JOINED.includes(keyword),
          }))
        : [];
    }),
    ...SCHEMAS_BY_NAME.flatMap((keyword) => {
      const byName = own(schema, keyword);

      return Object.entries(isRecord(byName) ? byName : {}).map(([name, entry]) => ({
        schema: entry,
        path: keyword === "properties" ? [...where.path, name] : where.path,
        field: keyword === "properties",
      }));
    }),
  ];
};

// One accumulator for the whole walk, made new by `keywordNames` and handed
// down through `reduce`: the set of what has been seen is what makes a
// document that points at itself end, and a copy of it at every schema would
// make a large document quadratic.
const walked = (walk: Walk, schema: unknown, where: Where): Walk => {
  if (!isRecord(schema) || walk.seen.has(schema) || where.depth > DEEPEST) return walk;

  const alike = alikeKeys(schema, where);

  walk.seen.add(schema);
  walk.found.push(...namesOf(schema, where), ...alike.map((entry) => entry.diagnostic));
  alike.forEach((entry) => walk.about.set(entry.diagnostic, entry.texts));

  return insideOf(schema, where).reduce(
    (state, inner) =>
      walked(state, inner.schema, {
        ...where,
        path: inner.path,
        field: inner.field,
        depth: where.depth + 1,
      }),
    walk,
  );
};

/**
 * Everything there is to say about the names a schema is written in, as deep
 * as the schema goes. The refusals: a keyword that is not one for a
 * character nobody can see, an entry of `required` that names no property
 * for the same reason, a discriminator's property. And one warning, which
 * stops nothing: two keys of a discriminator's mapping that are drawn alike.
 */
export const keywordNames = (
  schema: unknown,
  root: unknown,
  source: string | undefined,
): readonly Diagnostic[] => {
  const walk = walked({ seen: new Set(), found: [], about: new Map() }, schema, {
    root,
    path: [],
    depth: 0,
    source,
    field: false,
  });

  return fewest(walk.found, walk.about);
};
