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
import { isNullSchema, isRecord, own, resolvePointer } from "./select.js";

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
 * - **What a keyword of formation's own says**, where that is text: the
 *   name of a resource, the word for how a date is held, each word of the
 *   moves of a record's state, and each field a unique one is unique within
 *   (`ownValues`).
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

/** The record a field's value is the key of. */
export const REFERENCES = "x-formation-references";

/** Which caller the server writes into a field. */
export const CALLER = "x-formation-caller";

/** The moves between the words of a field that is a record's state. */
export const MOVES = "x-formation-moves";

/** That no two records have the same value of a field, alone or beside other fields. */
export const UNIQUE = "x-formation-unique";

/** The keywords a schema's author writes, which are the ones a message lists. */
const WRITTEN = [REFERENCES, CALLER, MOVES, UNIQUE] as const;

type Written = (typeof WRITTEN)[number];

/**
 * Every keyword of this generator's own that something reads: a closed set.
 * The two after the written ones are how the Zod ingest says what a date is
 * held as, and nobody writes them.
 *
 * Listed once, here, for the two things that go through all of them: what
 * is asked of their values (`ownValues`), and how the reading joins one
 * that several schemas state (`JOINERS` in `from-json-schema.ts`). A keyword
 * added to this list and to neither of those was how a reference came to be
 * dropped where the two a date is held by were kept.
 */
export const OWN_KEYWORDS: readonly string[] = [
  ...WRITTEN,
  "x-formation-date",
  "x-formation-coerce",
];

const OWN: ReadonlySet<string> = new Set(OWN_KEYWORDS);

/** The keywords that are said of a field, and mean nothing anywhere else. */
const OF_A_FIELD: readonly Written[] = WRITTEN;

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

/**
 * Where a schema stands, as far as a keyword that is said of a field cares.
 *
 * - `field`: a property's own schema. A value of `properties`, or what one
 *   of those is by reference, is joined from (`allOf`), or is the one kind
 *   of value of, beside null.
 * - `alternative`: one of several kinds of value a field may be (`oneOf`,
 *   `anyOf`), and whatever that one is by reference or is joined from. The
 *   reading makes a choice of these, and a choice has no keyword of its
 *   alternatives' on it: what one of them said of the field was read by
 *   nothing, and nothing said so.
 * - `elsewhere`: a list's items, the document's outermost schema, and the
 *   rest.
 */
type Standing = "field" | "alternative" | "elsewhere";

type Walk = Readonly<{
  /**
   * Every schema object already asked about, by where it stood when it was.
   * A document may point at one from a thousand places, or from itself.
   *
   * By where it stood, because what is asked depends on it. Kept as one set
   * of schemas, a definition first met as a field was sound and was never
   * asked about again as a list's items: `x-formation-references` there
   * passed in silence, for no other reason than the order of two
   * properties. A schema is still asked about a bounded number of times,
   * once for each standing, which is what ends the walk of a document that
   * points at itself.
   */
  seen: Readonly<Record<Standing, Set<unknown>>>;
  found: Diagnostic[];
  /** The texts a warning among them is about, for the line that counts what is not listed: see `fewest`. */
  about: Map<Diagnostic, readonly string[]>;
}>;

type Where = Readonly<{
  root: unknown;
  path: readonly string[];
  depth: number;
  source: string | undefined;
  standing: Standing;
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
 * The keywords on one schema object that begin as formation's own do and
 * that nothing reads.
 *
 * Refused, where every other key nobody reads is passed over: a document's
 * own extensions are its own business, and these are written for formation
 * to act on. `x-formation-refrences` passed over is a foreign key its author
 * believes is there.
 */
const unknownKeywords = (schema: JsonRecord, where: Where): readonly Diagnostic[] =>
  Object.keys(schema)
    // One with a character nobody can see in it is refused for that, below.
    .filter((keyword) => keyword.startsWith(OURS) && !OWN.has(keyword) && !holdsUnseen(keyword))
    .map((keyword) =>
      stops(
        "schema/keyword-unknown",
        `"${legible(keyword)}" of ${ofField(where.path)} is not a keyword formation has. It has ${WRITTEN.map((known) => `"${known}"`).join(", ")}. One it does not know is refused and not passed over, because a hint that is misspelt would otherwise do nothing and say nothing.`,
        where,
      ),
    );

/**
 * What each keyword that is said of a field needs the field to be, and what
 * it comes to inside one that is not that: on a list's items, say.
 * Exhaustive on purpose: a keyword added to `WRITTEN` has to say here why
 * it means nothing off a field, or the refusal below would give it another
 * keyword's reason.
 */
const OF_ONE: Readonly<Record<Written, Readonly<{ inside: string; one: string }>>> = {
  [REFERENCES]: {
    inside: "a field that holds a list of keys is stored as a list, with no foreign key behind it",
    one: "one key",
  },
  [CALLER]: {
    inside:
      "a list holds what whoever sent it wrote, and the server writes one caller into one field of text",
    one: "one text",
  },
  [MOVES]: {
    inside:
      "a list is stored whole and taken whole from whoever sends it, so no item of it is held to the word it was before",
    one: "one word of a closed set",
  },
  [UNIQUE]: {
    inside:
      "a list is stored whole, in one column, so nothing holds an item of it to being no other record's",
    one: "one value",
  },
};

/**
 * Where a keyword that is said of a field was said instead, and why nothing
 * comes of it there, for each standing that is not a field's. The document's
 * outermost schema is told apart by its path, which is empty.
 */
const NOT_A_FIELD: Readonly<
  Record<
    Exclude<Standing, "field">,
    (of: string, keyword: Written) => Readonly<{ place: string; why: string }>
  >
> = {
  elsewhere: (of, keyword) => ({
    place: `something inside ${of} (a list's items, say)`,
    why: OF_ONE[keyword].inside,
  }),
  alternative: (of) => ({
    place: `one of several alternatives of ${of}`,
    why: "a field that may be one kind of value or another is read as that choice, and what one alternative says of the field is carried by nothing",
  }),
};

/**
 * The keywords on one schema object that are read only of a field, where
 * the schema does not stand as one: on a list's items it would be a list of
 * references, which nothing generated holds.
 *
 * Asked of a schema once for each standing it is met in, where the rest of
 * what is asked about its names is asked once: see `Walk`.
 */
const misplacedKeywords = (schema: JsonRecord, where: Where): readonly Diagnostic[] => {
  if (where.standing === "field") return [];

  const said = NOT_A_FIELD[where.standing];

  return OF_A_FIELD.filter((keyword) => own(schema, keyword) !== undefined).map((keyword) => {
    const { place, why } = said(ofField(where.path), keyword);

    // The outermost schema is the record and no field of it. The reasons
    // above are about a list, and there is none here: what is missing is
    // which field was meant, and that is the whole of the advice.
    return stops(
      "schema/keyword-unusable",
      where.path.length === 0
        ? `"${keyword}" is said of a field, a property of the schema, and here it is said of the schema itself. Nothing is generated from it there: the schema is the whole record, and nothing says which of its fields is meant. Put the keyword on that field.`
        : `"${keyword}" is said of a field, a property of the schema, and here it is said of ${place}. Nothing is generated from it there: ${why}. Take the keyword off, or make the field ${OF_ONE[keyword].one}.`,
      where,
    );
  });
};

/**
 * What the keywords of formation's own on one schema object say, where it is
 * text with a character in it nobody can see.
 *
 * Their values are names as much as a property's is: the resource
 * `x-formation-references` names is looked up among a project's, and which
 * caller a field is filled with and what a date is held as are each compared
 * with one word. None reaches the IR as text
 * the IR is asked about, so each is asked about here. Left unasked,
 * `"Customer"` with a zero-width space after it found the customers' table
 * all the same (a table's name keeps the letters), from a schema that does
 * not say what it shows; and `"object"` spelled that way was no statement at
 * all, and a date held as a `Date` was read as text.
 *
 * One keyword says a list of names: the fields a unique value is unique
 * within. Each is matched against the record's own fields, and is asked about
 * for the reason an entry of `required` is.
 *
 * And one says an object and not text: the moves of a record's state,
 * each word with the words that may follow it. Every one of those is matched
 * against the field's own words, so each is asked about as a name is. A word
 * spelled with a character nobody can see would otherwise be refused further
 * on as "not a word of the field", beside an enum that shows the very same
 * letters.
 */
const ownValues = (schema: JsonRecord, where: Where): readonly Diagnostic[] =>
  OWN_KEYWORDS.flatMap((keyword) => {
    const value = own(schema, keyword);

    return typeof value === "string"
      ? refused(
          value,
          () => `The value "${legible(value)}" of "${keyword}" of ${ofField(where.path)}`,
          where,
        )
      : keyword === MOVES
        ? wordsOf(value).flatMap((word) =>
            refused(
              word,
              () => `The word "${legible(word)}" in "${keyword}" of ${ofField(where.path)}`,
              where,
            ),
          )
        : keyword === UNIQUE
          ? strings(value).flatMap((name) =>
              refused(
                name,
                () => `The name "${legible(name)}" in "${keyword}" of ${ofField(where.path)}`,
                where,
              ),
            )
          : [];
  });

/**
 * Every word a statement of the moves names, each once: the words moved from
 * (its keys) and the words moved to (what each key lists). Of whatever is
 * there: a value that is not the object the keyword takes is refused where it
 * is read (`movesOf` in `from-json-schema.ts`), and has no words to ask
 * about here.
 */
const wordsOf = (value: unknown): readonly string[] =>
  isRecord(value)
    ? [...new Set(Object.entries(value).flatMap(([from, to]) => [from, ...strings(to)]))]
    : [];

/**
 * What one schema object's own names hold, before anything inside it, and
 * wherever it stands.
 */
const namesOf = (schema: JsonRecord, where: Where): readonly Diagnostic[] => {
  const discriminator = own(schema, "discriminator");
  const declared = isRecord(discriminator) ? discriminator : {};
  const propertyName = own(declared, "propertyName");
  const properties = own(schema, "properties");
  const declaredNames = isRecord(properties) ? properties : {};

  return [
    ...ownValues(schema, where),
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

/**
 * Where the schemas a list keyword holds stand, given where the schema
 * holding them does.
 *
 * What a field is joined from (`allOf`) is the field. So is what it is one
 * of, where that is one kind of value at most beside null: `anyOf: [key,
 * null]` is how "a key, or null" is written, and the reading takes the one
 * alternative for the field (`itself` in `from-json-schema.ts`). Two kinds
 * or more are alternatives, and stay alternatives through whatever they are
 * joined from in turn. The items of a list are neither, and nothing inside
 * a schema that is no field becomes one by being joined.
 */
const standingIn = (keyword: string, listed: readonly unknown[], where: Where): Standing =>
  !JOINED.includes(keyword)
    ? "elsewhere"
    : where.standing !== "field" ||
        keyword === "allOf" ||
        listed.filter((entry) => !isNullSchema(entry)).length <= 1
      ? where.standing
      : "alternative";

/** The schemas one schema object holds or points at, each with where it is. */
const insideOf = (
  schema: JsonRecord,
  where: Where,
): readonly Readonly<{ schema: unknown; path: readonly string[]; standing: Standing }>[] => {
  const reference = own(schema, "$ref");

  return [
    // A reference is followed inside the document only, as the reading is.
    // What a field is by reference is still the field.
    ...(typeof reference === "string" && reference.startsWith("#")
      ? [
          {
            schema: resolvePointer(where.root, reference),
            path: where.path,
            standing: where.standing,
          },
        ]
      : []),
    ...ONE_SCHEMA.map((keyword) => ({
      schema: own(schema, keyword),
      path: where.path,
      standing: "elsewhere" as const,
    })),
    ...LIST_OF_SCHEMAS.flatMap((keyword) => {
      const listed = own(schema, keyword);

      return Array.isArray(listed)
        ? (listed as readonly unknown[]).map((entry) => ({
            schema: entry,
            path: where.path,
            standing: standingIn(keyword, listed as readonly unknown[], where),
          }))
        : [];
    }),
    ...SCHEMAS_BY_NAME.flatMap((keyword) => {
      const byName = own(schema, keyword);

      return Object.entries(isRecord(byName) ? byName : {}).map(([name, entry]) => ({
        schema: entry,
        path: keyword === "properties" ? [...where.path, name] : where.path,
        standing: keyword === "properties" ? ("field" as const) : ("elsewhere" as const),
      }));
    }),
  ];
};

const STANDINGS: readonly Standing[] = ["field", "alternative", "elsewhere"];

// One accumulator for the whole walk, made new by `keywordNames` and handed
// down through `reduce`: the sets of what has been seen are what make a
// document that points at itself end, and a copy of them at every schema
// would make a large document quadratic.
const walked = (walk: Walk, schema: unknown, where: Where): Walk => {
  if (!isRecord(schema) || walk.seen[where.standing].has(schema) || where.depth > DEEPEST) {
    return walk;
  }

  // What a schema's names hold is the same wherever it stands, and is said
  // where it is first met. Met again standing otherwise, it is asked only
  // what depends on the standing, and gone into again: what it holds by
  // reference or is joined from stands as it does, and has the same to be
  // asked. Everything else inside it is found already seen, and ends there.
  const met = STANDINGS.some((standing) => walk.seen[standing].has(schema));
  const alike = met ? [] : alikeKeys(schema, where);

  walk.seen[where.standing].add(schema);
  walk.found.push(
    ...(met ? [] : unknownKeywords(schema, where)),
    ...misplacedKeywords(schema, where),
    ...(met ? [] : namesOf(schema, where)),
    ...alike.map((entry) => entry.diagnostic),
  );
  alike.forEach((entry) => walk.about.set(entry.diagnostic, entry.texts));

  return insideOf(schema, where).reduce(
    (state, inner) =>
      walked(state, inner.schema, {
        ...where,
        path: inner.path,
        standing: inner.standing,
        depth: where.depth + 1,
      }),
    walk,
  );
};

/**
 * Everything there is to say about the names a schema is written in, as deep
 * as the schema goes. The refusals: a keyword that is not one for a
 * character nobody can see, an entry of `required` that names no property
 * for the same reason, a discriminator's property, a keyword of formation's
 * own that nothing reads, that stands where it means nothing, or that names
 * something in text nobody can see all of. And one warning, which stops
 * nothing: two keys of a discriminator's mapping that are drawn alike.
 */
export const keywordNames = (
  schema: unknown,
  root: unknown,
  source: string | undefined,
): readonly Diagnostic[] => {
  const walk = walked(
    {
      seen: { field: new Set(), alternative: new Set(), elsewhere: new Set() },
      found: [],
      about: new Map(),
    },
    schema,
    { root, path: [], depth: 0, source, standing: "elsewhere" },
  );

  return fewest(walk.found, walk.about);
};
