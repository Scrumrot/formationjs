import type {
  Diagnostic,
  FieldCaller,
  FieldMove,
  FieldNode,
  FieldShape,
  FormIR,
  Outcome,
  StringFormat,
} from "@formationjs/core";
import {
  failed,
  flattenFields,
  hiddenCharacters,
  keptAs,
  ok,
  pascalCase,
  splitWords,
  legible,
  notNormalized,
  patternRegExp,
  withArticle,
} from "@formationjs/core";

import { isReservedName } from "./reserved.js";

/**
 * The Resource IR: a schema read as a *stored entity* rather than as a form.
 *
 * FormIR says what the data is. A resource adds the three things a server
 * needs and a form never asked: which field identifies a record, which fields
 * the server owns, and which operations exist. Every backend generator (the
 * routes, the table, the repository) reads this one description, which is what
 * keeps an API's validation, its storage and the form that posts to it from
 * drifting apart.
 *
 * The fields themselves are FormIR's `FieldNode`s, untouched. A second field
 * model here would be a second place for "optional" or "nullable" to mean
 * something slightly different.
 */

export type Operation = "list" | "read" | "create" | "update" | "delete";

/** Every operation, in the order routes and repository members are emitted. */
export const operations: readonly Operation[] = ["list", "read", "create", "update", "delete"];

export type KeyType = "uuid" | "integer" | "string";

export type ResourceKey = Readonly<{
  /** The property that identifies a record. */
  name: string;
  type: KeyType;
  /**
   * `declared`: the schema has this field. `added`: it has none, so a stored
   * record is the schema's data plus this key, and the key is not among
   * `Resource.fields`.
   */
  origin: "declared" | "added";
  /**
   * Who mints the value. A server-minted key is never accepted from a client;
   * a client-minted one (a SKU, a slug) is part of what a create sends.
   */
  mintedBy: "server" | "client";
}>;

/**
 * Why the server owns a field, which decides what fills it: the key is minted,
 * the two timestamps are stamped, and `created-by` is the subject of the
 * caller who made the record, written at create and never changed (a field
 * that says so: `FieldNode.caller`). Anything else is filled from the default
 * the schema states for it (see `defaultedFields`), or, when every record must
 * have it and there is no such default, has no source the generator can know
 * (see `suppliedFields` and `resource/managed-unfilled`).
 *
 * `created-by` is not `other` on purpose. The app is not asked for it, so it
 * is not among `suppliedFields` and nothing warns that it is unfilled, and
 * no default fills it either: a default is the same for everybody, and this
 * is the one field that is not.
 */
export type ManagedRole = "key" | "created-at" | "updated-at" | "created-by" | "other";

export type ManagedField = Readonly<{
  name: string;
  role: ManagedRole;
  field: FieldNode;
}>;

/**
 * Another resource, as much of it as pointing at one of its records takes:
 * what it is called, where it is served, and what its records are known by.
 * Known before anything is generated for it, which is what lets two resources
 * point at each other, and one at itself.
 */
export type ReferenceTarget = Readonly<{
  /** PascalCase singular: `Customer`. */
  name: string;
  /** What its schema calls itself, where that is not its name (`FormIR.titled`): `CustomerSchema`. */
  titled?: string;
  /** PascalCase plural: `Customers`. */
  plural: string;
  /** The plural as a URL segment: `customers`. */
  slug: string;
  key: ResourceKey;
  /** The field its records are known by where another points at one (`Resource.label`). Absent, its key. */
  label?: string;
  /** What can be done to its records, which decides what a page can ask it about one. */
  operations: readonly Operation[];
  /**
   * The parameter its list is asked by for the records whose label holds some
   * text (`name.contains`, `CONTAINS`), where its label is one of
   * `containsFields`. What lets a form that points at one of more records
   * than a page holds ask for them as somebody types. Absent where it has no
   * label, where the label is not text somebody types, and for routes
   * formation did not write, which read no such parameter.
   */
  labelContains?: string;
  /**
   * The field its list is put in order by for a list in the order of what its
   * records are called (`sort=name`), where its label is one of `sortFields`.
   * What lets a form that picks one of its records offer them as a person
   * looks for one, and not in the order of their keys, which for a key the
   * server makes up is no order at all. Absent where it has no label, where
   * the label has no order, and for routes formation did not write.
   */
  labelSort?: string;
}>;

/**
 * A field of a record whose value is the key of another record.
 *
 * While a record is pointed at it cannot be deleted: the delete is refused,
 * and whoever asked is told what still points at it. Deleting the records
 * that point with it, or blanking their field, is not built, and a schema has
 * no way to ask for either.
 */
export type Reference = Readonly<{
  /** The top-level field that holds the key. */
  field: string;
  to: ReferenceTarget;
}>;

/** A field of another resource's records, or of this one's own, that points at a record of this one. */
export type Referrer = Readonly<{
  /** The resource whose records point. */
  from: ReferenceTarget;
  /** Its field that holds the key. */
  field: string;
}>;

/**
 * The field of a resource that is its records' state, and the moves between
 * its words (`FieldNode.moves`, held against the field: see `movesOf`).
 *
 * A list of pairs, as the IR has them, and for its reason: the words are the
 * schema author's, and `__proto__`, `constructor` and `toString` are legal
 * words of an enum. Whatever reads this looks a word up by going through a
 * list (`movesFrom`), which cannot meet `Object.prototype`.
 *
 * Who may make a move is not here. That is said in a project's config, as who
 * may do anything is (`access.ts` says why), and reaches generated code
 * beside the grants.
 */
export type Moves = Readonly<{
  /** The top-level field that holds the word. A client's own to write: never read-only, never the key. */
  field: string;
  /** The word a record starts as: the field's default, which every create stores. */
  start: string;
  /** Every word of the field, in schema order. All text. */
  words: readonly string[];
  /** Each move there is, in the order the schema lists them. A word never lists itself. */
  moves: readonly FieldMove[];
}>;

/**
 * Values no two records of a resource share (`FieldNode.unique`, held against
 * the fields: see `uniquesOf`): what a database calls a unique constraint.
 *
 * Compared as they are stored, text letter for letter. A record with no value
 * in the field, or in any field of `within`, takes no place: any number of
 * records may lack one. That is a unique constraint's own rule for a null, and
 * every repository keeps it.
 */
export type Unique = Readonly<{
  /** The field that says so, and the one a write that is refused is told of. */
  field: string;
  /** The fields it is unique within, as the schema lists them. Empty where the value is unique alone. */
  within: readonly string[];
}>;

/**
 * Every field one constraint is on. The ones it is unique within come first:
 * an index read by its first column is one on what the values are grouped by.
 */
export const uniqueFields = (unique: Unique): readonly string[] => [...unique.within, unique.field];

export type Resource = Readonly<{
  /** PascalCase singular: `Order`. */
  name: string;
  /** PascalCase plural: `Orders`. */
  plural: string;
  /** The plural as a URL segment: `orders`, `purchase-orders`. */
  slug: string;
  description?: string;
  key: ResourceKey;
  /** The schema's top-level fields, in schema order. An added key is not among them. */
  fields: readonly FieldNode[];
  /** The top-level fields a client never sends, the declared server-minted key included. */
  managed: readonly ManagedField[];
  operations: readonly Operation[];
  /**
   * The top-level field a record is known by where another record points at
   * it: shown in place of its key in a list, on the page for one record, and
   * in the form that picks one. Stated in a project's config
   * (`ResourceOptions.label`), or the first of `name`, `title`, `label` and
   * `displayName` that is required, text and never null. Absent where there
   * is none, and then the key is shown.
   */
  label?: string;
  /**
   * Set where a caller may ask to follow the list: to be sent its records on
   * one connection, and then each new one as it is made. Stated in a
   * project's config (`ResourceOptions.follow`), never worked out: it is a
   * request that stays open, which a deployment has to be ready for.
   */
  followed?: true;
  /**
   * Whether a record its own process stored ends the wait of whoever follows
   * the list, where the config says (`Wake`). Only beside `followed`. Absent
   * where the config leaves it out, and then what is generated decides: a list
   * that keeps a record from somebody who may list it keeps to its turn, and
   * any other is woken by a write.
   */
  wake?: Wake;
  /** The fields that point at another record, in schema order. Empty for most. */
  references: readonly Reference[];
  /**
   * What points at a record of this resource: its own fields that do, and the
   * fields of the project's other resources that whoever read them all said
   * do (`ResourceOptions.referrers`). A record that is pointed at is not
   * deleted, so this is what a delete has to ask about.
   */
  referencedBy: readonly Referrer[];
  /**
   * The field that is a record's state, with the moves between its words,
   * where the schema says one (`x-formation-moves`). Absent for most, and
   * then every module is the one written before there was such a thing.
   */
  moves?: Moves;
  /**
   * The values no two records share, in the order of the fields that say so
   * (`x-formation-unique`). Absent where there is none, and then every module
   * is the one written before there was such a thing.
   */
  uniques?: readonly Unique[];
  /**
   * The schema's examples of itself as a whole, as it wrote them and
   * unchecked: see `exampleOf`, which is what reads them.
   */
  examples?: readonly unknown[];
}>;

/**
 * Whether a write wakes a followed list, said by a config that does not leave
 * it to what the list hides (`"wake"` beside `"follow": true`).
 *
 * - `never`: the list is asked for every two seconds and at no other time. A
 *   write makes nobody look.
 * - `shows-writes`: a write also ends the wait of every connection of its
 *   process, and each looks at once. The word says what is paid for that,
 *   because the price is not one a list's owner would guess: where the list
 *   keeps records from some of its callers, a look is made for them too, and
 *   when their own next record comes can then show that something was written.
 *   Never what, by whom or for whom.
 *
 * A key of its own and not a third and fourth value of `follow`: a key that is
 * yes or no beside some words is one formation's own reader of schemas has no
 * field for, and the config's schema is read by it like any other.
 *
 * A closed set, as every choice in a config is: a third way is a third word,
 * and the config's schema lists them.
 */
export type Wake = "never" | "shows-writes";

export const WAKES: readonly Wake[] = ["never", "shows-writes"];

export type ResourceOptions = Readonly<{
  /** Which top-level field identifies a record. Default: `id`, added when the schema has none. */
  key?: string;
  /** Overrides the plural derived from the name. */
  plural?: string;
  /** Default: all five. */
  operations?: readonly Operation[];
  /**
   * The top-level field a record is known by (`Resource.label`). A field that
   * is not there, or holds what is not text or a number, is refused.
   */
  label?: string;
  /**
   * Whether the list can be followed (`Resource.followed`). Refused where a
   * new record does not come last in the list, or where the list has no
   * cursor: see `unfollowable`.
   */
  follow?: boolean;
  /**
   * Whether a write wakes the list (`Resource.wake`). Of a followed list only:
   * beside a `follow` that is not `true` it says nothing and is left out, and
   * whoever reads a config refuses it there.
   */
  wake?: Wake;
  /**
   * Set where an API formation did not write holds the records. What is said
   * below of filling a record in is then nobody's to act on: no repository is
   * generated, and the API mints whatever keys it likes.
   */
  heldElsewhere?: boolean;
  /**
   * The resources a field of this one may point at: a project's others (see
   * `referenceTarget`). This one need not be among them, and is always one a
   * field of its own may name. Left out where one schema is read alone, and
   * then a field that names another resource is refused, since nothing says
   * what that resource's records are known by.
   */
  others?: readonly ReferenceTarget[];
  /**
   * The fields of the project's other resources that point at a record of
   * this one (see `referrersAmong`). One of this resource's own is found
   * here without being told, and one given that is its own is left out.
   */
  referrers?: readonly Referrer[];
}>;

const DEFAULT_KEY = "id";

const nameOf = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/**
 * "Purchase Order" → "Purchase Orders". As conservative as core's
 * `singularize`, for the same reason: a plural that reads slightly off is lost
 * polish, a mangled one ("Statuss") is a URL someone has to live with. Irregular
 * nouns (person, child) are what `--plural` is for.
 */
export const pluralize = (word: string): string => {
  const lower = word.toLowerCase();

  return /[^aeiou]y$/.test(lower)
    ? `${word.slice(0, -1)}ies`
    : /(s|x|z|ch|sh)$/.test(lower)
      ? `${word}es`
      : `${word}s`;
};

/**
 * `PurchaseOrder` → `PurchaseOrders`: what a resource's folder, path and table
 * are named by where nobody gives it a plural. Its last word's plural, which
 * is not always that of the whole read as one word.
 */
export const pluralName = (name: string): string => {
  const words = splitWords(name);
  const last = words[words.length - 1] ?? name;

  return [...words.slice(0, -1), pluralize(last)].join("");
};

const slugOf = (plural: string): string =>
  splitWords(plural)
    .map((word) => word.toLowerCase())
    .join("-");

const unusable = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "resource/key-unusable",
  message,
  path,
});

// No `default` arm: a new FieldShape has to say here whether it can identify a
// record, or fail to compile.
const keyTypeOf = (shape: FieldShape): KeyType | undefined => {
  switch (shape.kind) {
    case "string":
      return shape.format === "uuid" ? "uuid" : "string";
    case "number":
      return shape.integer ? "integer" : undefined;
    case "boolean":
    case "enum":
    case "date":
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return undefined;
  }
};

type TextShape = Extract<FieldShape, { kind: "string" }>;
type NumberShape = Extract<FieldShape, { kind: "number" }>;

/**
 * Whether text matches a schema's pattern, tested the way the generated
 * validator tests it (`patternRegExp`). A pattern comes from a schema file
 * and need not be one JavaScript can compile, and text matches no pattern that
 * is not a pattern.
 */
const matches = (pattern: string, value: string): boolean =>
  patternRegExp(pattern)?.test(value) ?? false;

// Exhaustive on purpose: a new format has to say here what a value of it is
// called when one is not. The formats that check nothing are named too, and
// never said: no text breaks them (see `keptAs`).
const FORMAT_RULES: Readonly<Record<StringFormat, string>> = {
  uuid: "being a uuid",
  email: "being an email address",
  url: "being a URL",
  password: "being a password",
  phone: "being a phone number",
  multiline: "being text",
  color: "being a color",
};

/** How long a uuid is as text, hyphens included. */
const UUID_LENGTH = 36;

/**
 * Uuids as a server mints them (version 4, lower case), chosen so that every
 * hex digit and both ends of the variant nibble are among them. A pattern is
 * tried against these rather than refused on sight: `format: uuid` beside a
 * pattern that spells a uuid out is what many document generators write, and
 * such a key is perfectly mintable. A pattern for something else (a ULID, a
 * version 7 uuid, upper case only) fails at least one.
 */
const SAMPLE_UUIDS = [
  "00000000-0000-4000-8000-000000000000",
  "0123abcd-4567-489a-9bcd-ef0123456789",
  "89abcdef-0123-4567-a89b-cdef01234567",
  "ffffffff-ffff-4fff-bfff-ffffffffffff",
] as const;

const everyUuidMatches = (pattern: string): boolean =>
  SAMPLE_UUIDS.every((sample) => matches(pattern, sample));

// Exhaustive on purpose: a new format has to say here whether a uuid is a
// value of it, or fail to compile.
const UUID_IS_ONE: Readonly<Record<StringFormat, boolean>> = {
  uuid: true,
  // These two pick a control and check nothing, so any text is one.
  password: true,
  multiline: true,
  email: false,
  url: false,
  phone: false,
  color: false,
};

/**
 * The rules a text key states that no uuid satisfies, in the schema author's
 * words. A server-minted text key is minted as a uuid by every repository
 * (`crypto.randomUUID()` in memory, `gen_random_uuid()` in a table), so each
 * of these is a rule every record would break: a table that checks it refuses
 * every insert, and one that cannot check it stores records the API's own
 * description calls invalid.
 *
 * A format the IR has no name for (a ULID, a nanoid, one version of uuid)
 * cannot be seen from here: its ingest keeps neither the format nor, for a Zod
 * schema, the pattern Zod restates it as.
 */
const beyondUuid = (shape: TextShape): readonly string[] => [
  ...(shape.format === undefined || UUID_IS_ONE[shape.format]
    ? []
    : [`the format "${shape.format}"`]),
  ...(shape.max !== undefined && shape.max.value < UUID_LENGTH
    ? [`at most ${shape.max.value} characters`]
    : []),
  ...(shape.min !== undefined && shape.min.value > UUID_LENGTH
    ? [`at least ${shape.min.value} characters`]
    : []),
  ...(shape.pattern !== undefined && !everyUuidMatches(shape.pattern.value)
    ? [`the pattern ${shape.pattern.value}`]
    : []),
];

type KeyLookup =
  | Readonly<{ kind: "found"; key: ResourceKey }>
  | Readonly<{ kind: "problem"; problem: Diagnostic }>;

const resolveKey = (
  fields: readonly FieldNode[],
  requested: string | undefined,
  heldElsewhere: boolean,
): KeyLookup => {
  const name = requested ?? DEFAULT_KEY;
  const field = fields.find((candidate) => nameOf(candidate) === name);

  if (field === undefined) {
    return requested === undefined && !heldElsewhere
      ? {
          kind: "found",
          key: { name: DEFAULT_KEY, type: "uuid", origin: "added", mintedBy: "server" },
        }
      : {
          kind: "problem",
          problem: unusable(
            `The schema has no top-level field "${name}" to use as the key. Top-level fields: ${fields.map(nameOf).join(", ")}.`,
            [name],
          ),
        };
  }

  const type = keyTypeOf(field.shape);

  if (type === undefined) {
    return {
      kind: "problem",
      problem: unusable(
        `"${name}" cannot identify a record: a key is a string or a whole number, and this is ${field.shape.kind === "number" ? "a fractional number" : `${withArticle(field.shape.kind)}`}.${requested === undefined ? " Name another field with --key." : ""}`,
        field.path,
      ),
    };
  }
  if (field.nullable) {
    return {
      kind: "problem",
      problem: unusable(
        `"${name}" may be null, and a record cannot be identified by null.`,
        field.path,
      ),
    };
  }

  // An optional key reads the same as a read-only one: a create that may
  // leave it out is a create the server completes. Accepting a client's
  // value *sometimes* would make "who owns this" depend on the request.
  const mintedBy = field.readOnly === true || field.optional ? "server" : "client";
  const unmet =
    mintedBy === "server" && field.shape.kind === "string" && !heldElsewhere
      ? beyondUuid(field.shape)
      : [];

  if (unmet.length > 0) {
    return {
      kind: "problem",
      problem: unusable(
        `The server mints "${name}", and what it mints is a uuid, which the schema's own rules for the field rule out: ${unmet.join(", ")}. Either make the field a uuid with no other rule (format: uuid in a document, z.uuid() in Zod), or let the client mint it by making the field required and not read-only.`,
        field.path,
      ),
    };
  }

  return { kind: "found", key: { name, type, origin: "declared", mintedBy } };
};

const CREATED = /^created(at|on)?$/;
const UPDATED = /^(updated|modified)(at|on)?$/;

/**
 * The role each word of `x-formation-caller` gives a field. Exhaustive on
 * purpose: a word added to `FieldCaller` has to say here what fills the
 * field, or it would be read as `other` and the app asked for it.
 */
const CALLER_ROLES: Readonly<Record<FieldCaller, ManagedRole>> = {
  creator: "created-by",
};

const roleOf = (field: FieldNode, key: ResourceKey): ManagedRole => {
  const name = nameOf(field);

  if (name === key.name) return "key";
  // Said by the schema, and so asked before any name is read: a field called
  // `createdBy` is whatever its schema makes it until it says this.
  if (field.caller !== undefined) return CALLER_ROLES[field.caller];
  if (field.shape.kind !== "date") return "other";

  // Compared with separators and case folded away, so `created_at`,
  // `createdAt` and `CreatedAt` are one name.
  const folded = splitWords(name).join("").toLowerCase();

  return CREATED.test(folded) ? "created-at" : UPDATED.test(folded) ? "updated-at" : "other";
};

const managedOf = (fields: readonly FieldNode[], key: ResourceKey): readonly ManagedField[] =>
  fields
    .filter(
      (field) =>
        field.readOnly === true || (nameOf(field) === key.name && key.mintedBy === "server"),
    )
    .map((field) => ({ name: nameOf(field), role: roleOf(field, key), field }));

/**
 * Whether every stored record has this field.
 *
 * Not the same question as `optional`, which is about what a client may leave
 * out. An authored validator can fill a field in (`.default()`), and a record
 * is typed by what the validator returns, so such a field is optional to send
 * and always there to read. Everything that shapes a *record* (a column's
 * nullability, how a row is read back, what a replace carries over) asks this;
 * everything that shapes a *request* keeps asking `optional`.
 */
export const requiredInRecord = (field: FieldNode): boolean =>
  !field.optional || field.requiredInOutput === true;

/**
 * Whether a field's value can be null by the time a repository is handed it.
 *
 * `nullable` says so for a field with a type. A field with none (`{}` in a
 * document, `z.unknown()`, a map with no fixed properties, a file) is
 * validated as "anything", and null is something: the validator hands it over
 * although the IR never called the field nullable. Both repositories ask this
 * one question, because the answer decides what null means in storage. Where
 * a record may lack the field, null is its blank and is stored left out;
 * where every record has it, null is a value and is stored as one.
 */
export const holdsNull = (field: FieldNode): boolean => field.nullable || untyped(field.shape);

// No `default` arm: a new shape has to say whether its validator takes anything.
const untyped = (shape: FieldShape): boolean => {
  switch (shape.kind) {
    case "unsupported":
    case "file":
      return true;
    // A union takes whatever its loosest variant takes.
    case "union":
      return shape.variants.some(untyped);
    case "string":
    case "number":
    case "boolean":
    case "enum":
    case "date":
    case "array":
    case "object":
      return false;
  }
};

/**
 * Text no storage holds, by the test every generated handler puts a body to
 * before a repository sees it (`FILTER_MESSAGES.unstorable` is its answer):
 * U+0000, which a text column and jsonb both refuse, and half of a surrogate
 * pair, which is not text at all.
 *
 * Here for what a *schema* states in such text. A request that carries it is
 * refused when it arrives, but a schema's own values are written into what is
 * generated: a default into `default '…'` and an option into `check (… in
 * (…))`, and Postgres refuses a statement with U+0000 anywhere in it. So the
 * question has to be asked of the schema while it is read as a resource, and
 * not left for a database to answer with a syntax error.
 *
 * `\0` and not the `\u` spelling of it: the same character, and one that
 * cannot be turned into the raw character by a tool on its way to this file.
 */
const UNSTORABLE_TEXT = /\0|\p{Cs}/u;

export const unstorable = (value: unknown): boolean =>
  typeof value === "string" && UNSTORABLE_TEXT.test(value);

export const textRulesBrokenBy = (shape: TextShape, value: string): readonly string[] => {
  // Counted in code points, as the validator and a table's `char_length` count.
  const length = [...value].length;

  return [
    // Not a rule the schema states, and one every text of a record is held to
    // all the same: a handler refuses it and no column takes it. A default or
    // an example that breaks it is a value the service itself would refuse.
    ...(unstorable(value) ? ["holding no character that cannot be stored"] : []),
    // Every format the validator checks, by the validator's own test of it
    // (`keptAs`, which is Zod's patterns kept in one place). Only a uuid used
    // to be asked about, and loosely: it is also the column's type, and `uuid
    // default ''` is not DDL a database accepts. An email or a URL was left
    // as "whatever Zod says" so as not to restate it slightly wrong, which
    // let `www.example.com` through as the example of a field that is a URL.
    ...(shape.format !== undefined && keptAs(shape.format, value) === undefined
      ? [FORMAT_RULES[shape.format]]
      : []),
    ...(shape.min !== undefined && length < shape.min.value
      ? [`at least ${shape.min.value} characters`]
      : []),
    ...(shape.max !== undefined && length > shape.max.value
      ? [`at most ${shape.max.value} characters`]
      : []),
    ...(shape.pattern !== undefined && !matches(shape.pattern.value, value)
      ? [`the pattern ${shape.pattern.value}`]
      : []),
  ];
};

// `step` is left out: whether a float is a multiple of another is a question
// with a tolerance in its answer, no table checks it, and a wrong "no" here
// would drop a default that was fine.
export const numberRulesBrokenBy = (shape: NumberShape, value: number): readonly string[] => [
  ...(shape.integer && !Number.isInteger(value) ? ["being a whole number"] : []),
  // `1e21` is a whole number and no layer holds it as one. The validator's
  // whole numbers are the ones a double holds exactly (Zod's `.int()`), a
  // Rust reader's are an `i64`, and a table's are a `bigint`. Past the first
  // of those limits the number written in the schema is not even the number
  // a parser read from it (`9007199254740993` is read as `…992`).
  ...(shape.integer && Number.isInteger(value) && !Number.isSafeInteger(value)
    ? [`being a whole number no further from zero than ${Number.MAX_SAFE_INTEGER}`]
    : []),
  ...(shape.min !== undefined &&
  (shape.min.exclusive === true ? value <= shape.min.value : value < shape.min.value)
    ? [`${shape.min.exclusive === true ? "more than" : "at least"} ${shape.min.value}`]
    : []),
  ...(shape.max !== undefined &&
  (shape.max.exclusive === true ? value >= shape.max.value : value > shape.max.value)
    ? [`${shape.max.exclusive === true ? "less than" : "at most"} ${shape.max.value}`]
    : []),
];

/**
 * What a text field has against a default its format takes but keeps in
 * another spelling: a URL with a space around it, which the validator accepts
 * and stores without the space.
 *
 * A default is not put through the validator. It is filled in as written, and
 * a table states it as written, so a record that left the field out would
 * hold a value no request could have given it, the one the validator itself
 * would have respelled. That is a default the format refuses in every way
 * that matters, and an example is already held to the same (see
 * `heldAsWritten` beside the examples).
 */
const respelledBy = (shape: TextShape, value: string): readonly string[] => {
  const kept = shape.format === undefined ? value : keptAs(shape.format, value);

  return kept === undefined || kept === value
    ? []
    : [`being written the way the field keeps it (${JSON.stringify(kept)})`];
};

/**
 * The field's own rules that a default of its kind breaks, in the schema
 * author's words. Only text and numbers state rules a literal can break: a
 * boolean has none, and an enum's one rule (being an option) is what made the
 * value one of its kind in the first place.
 */
const rulesBrokenBy = (shape: FieldShape, value: string | number | boolean): readonly string[] =>
  shape.kind === "string" && typeof value === "string"
    ? [...textRulesBrokenBy(shape, value), ...respelledBy(shape, value)]
    : shape.kind === "number" && typeof value === "number"
      ? numberRulesBrokenBy(shape, value)
      : [];

/** The schema's default when it is a literal of the field's own kind, whether or not its rules allow it. */
const defaultOfOwnKind = (field: FieldNode): string | number | boolean | undefined => {
  const value = field.defaultValue;
  const shape = field.shape;
  const fits =
    (shape.kind === "string" && typeof value === "string") ||
    (shape.kind === "number" && typeof value === "number" && Number.isFinite(value)) ||
    (shape.kind === "boolean" && typeof value === "boolean") ||
    (shape.kind === "enum" && shape.options.some((option) => option.value === value));

  return fits &&
    (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    ? value
    : undefined;
};

/**
 * The default a schema states for a field, when it is one every layer can
 * apply and get the same value: a text, a number, a boolean or an enum value,
 * of the field's own kind, that the field's own rules allow.
 *
 * One function because three places apply it and must not disagree: the input
 * validator (for a document's default), the table (the column's `default`) and
 * the in-memory repository (for a field the server owns). A list, an object or
 * a date is left out on purpose: a table cannot state those as it states a
 * literal, and a default only some layers applied is the drift this exists to
 * prevent.
 *
 * A default that breaks the field's own rules (`minimum: 5, default: 1`) is
 * not one either, and for the same reason. A validator applies a default
 * without checking it and a table checks every row, so the in-memory
 * repository stored the value and the table refused it: a create that left
 * the field out was a 201 on one and an unexplained 500 on the other. Nothing
 * applies such a default now, and the run says which one it skipped (see
 * `resource/default-ignored`).
 */
export const statedDefault = (field: FieldNode): string | number | boolean | undefined => {
  const value = defaultOfOwnKind(field);

  return value === undefined || rulesBrokenBy(field.shape, value).length > 0 ? undefined : value;
};

/**
 * What a field has against a default that is not a value of its kind at all,
 * in the words `rulesBrokenBy` uses for a rule: a text on a number, a number
 * past what a double is, a value that is none of an enum's options.
 *
 * Nothing for null where the field allows null, which is a default like any
 * other (see `defaultFor`, which applies it). And nothing for a date, a list,
 * an object or a field with no type: a default of those is left out by
 * `statedDefault` because no table can state it, which is not the field
 * refusing it.
 */
const kindBrokenBy = (field: FieldNode): readonly string[] => {
  if (field.defaultValue === null && field.nullable) return [];

  // No `default` arm: a new shape has to say here what its default must be.
  switch (field.shape.kind) {
    case "string":
      return ["being text"];
    case "number":
      return ["being a number"];
    case "boolean":
      return ["being true or false"];
    case "enum":
      return ["being one of its options"];
    case "date":
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return [];
  }
};

/**
 * Everything a field has against the default its schema states, or nothing
 * where there is no default or nothing against it. The one question behind
 * both `statedDefault` (which then applies nothing) and the warning (which
 * says so), so that a default is never dropped by one and passed over by the
 * other.
 */
const defaultRefusedFor = (field: FieldNode): readonly string[] => {
  const value = defaultOfOwnKind(field);

  return field.defaultValue === undefined
    ? []
    : value === undefined
      ? kindBrokenBy(field)
      : rulesBrokenBy(field.shape, value);
};

/**
 * One warning per default that was skipped because its own field refuses it:
 * for breaking a rule the field states, or for not being a value of the field
 * at all. Said for every top-level field, required ones included: a table
 * states a default for those too.
 *
 * The second kind used to be skipped without a word, on the reasoning that it
 * was "never a default". It is one to whoever wrote it: `enum: ["a", "b"],
 * default: "c"` is a schema whose author believes a record starts as "c", and
 * every layer starting it as nothing is exactly what they need to be told.
 *
 * The last sentence is for an authored Zod schema, whose `.default()` nothing
 * generated can take back. The validator goes on filling the value in and the
 * table goes on refusing it, so there the warning is the whole remedy.
 */
/**
 * A default as a message shows it. A number is spelled by `String`:
 * `JSON.stringify` writes `null` for one that is no finite number, and a
 * document's `1e999` is read as infinity. Told that its default of null is
 * not a number, an author would look for a null the schema does not hold.
 */
const shown = (value: unknown): string =>
  typeof value === "number" ? String(value) : (JSON.stringify(value) ?? String(value));

const ignoredDefaults = (fields: readonly FieldNode[]): readonly Diagnostic[] =>
  fields.flatMap((field) => {
    const broken = defaultRefusedFor(field);

    return broken.length === 0
      ? []
      : [
          {
            severity: "warning" as const,
            code: "resource/default-ignored" as const,
            message: `The schema gives "${nameOf(field)}" a default of ${shown(field.defaultValue)}, which the field's own rules do not allow: ${broken.join(", ")}. It is not applied: the table's column gets no default and the generated input validator fills nothing in. A Zod schema that states it with .default() still applies it itself, unchecked, so correct it there.`,
            path: field.path,
          },
        ];
  });

/** What a create writes into a server-owned field from its schema's default. */
export type DefaultedField = Readonly<{
  name: string;
  value: string | number | boolean | null;
}>;

/**
 * The value a server-owned field is given by the schema itself, or `undefined`
 * when the schema gives none a repository can use. "The server sets status to
 * open" is written as a read-only field with a default, and every repository
 * fills it the same.
 *
 * It is `statedDefault`, and one case more: null, for a field that holds null
 * and is in every record (`.nullable().default(null).readonly()`, the usual way
 * to write "the server's, and empty until something happens"). A table states
 * that default by saying nothing, since a nullable column is null until
 * written; a repository that builds the record itself has to write the null.
 * Only where every record has the field: where one may lack it, null and left
 * out are the same blank, and the repositories store that blank left out.
 *
 * Optional only, for the reason the input validator's defaults are: a default
 * on a field the schema calls required would quietly overrule "required".
 */
const defaultFor = (entry: ManagedField): DefaultedField["value"] | undefined => {
  const field = entry.field;

  return entry.role !== "other" || !field.optional
    ? undefined
    : (statedDefault(field) ??
        (field.nullable && field.defaultValue === null && requiredInRecord(field)
          ? null
          : undefined));
};

const filledByDefault = (entry: ManagedField): boolean => defaultFor(entry) !== undefined;

/**
 * A server-owned field every record must have and nothing the generator can
 * write will fill: it is not the key, not a timestamp, and has no default that
 * can be stated. Only the app knows its value.
 */
const filledByApp = (entry: ManagedField): boolean =>
  entry.role === "other" && requiredInRecord(entry.field) && !filledByDefault(entry);

/**
 * A read-only field that every record must have, and that is neither the key
 * nor a timestamp, has to come from somewhere, and the schema does not say
 * where (a status the server computes, an owner taken from the session).
 * Saying so here is what turns a confusing missing-property type error in
 * generated code into a sentence.
 */
const unfilled = (managed: readonly ManagedField[]): readonly Diagnostic[] =>
  managed.filter(filledByApp).map((entry) => ({
    severity: "warning" as const,
    code: "resource/managed-unfilled" as const,
    message: entry.field.optional
      ? // Optional to the validator and still in every record: the validator
        // fills it, with something a table column cannot be told to fill it with.
        `"${entry.name}" is read-only and in every record, but the schema states no default for it that a table can hold: a text, a number, a boolean, an enum value, or null where the field allows it. The generated repository takes it from a function you supply.`
      : `"${entry.name}" is read-only and required, but nothing in the schema says where its value comes from. The generated repository takes it from a function you supply.`,
    path: entry.field.path,
  }));

/**
 * `readOnly` is honored where a record's own fields are listed. Deeper down
 * (`customer.id` inside an order) it would mean carving a field out of a
 * nested input type and re-attaching it on the way back, which is a relational
 * decision the schema has not made. The field stays writable and the run says so.
 */
const nestedReadOnly = (fields: readonly FieldNode[]): readonly Diagnostic[] =>
  flattenFields(fields)
    .filter((field) => field.readOnly === true && field.path.length > 1)
    .map((field) => ({
      severity: "warning" as const,
      code: "resource/read-only-nested" as const,
      message: `"${field.path.join(".")}" is read-only inside a nested value. Only a record's own fields are kept from clients, so this one is accepted in requests.`,
      path: field.path,
    }));

/**
 * A name the generated modules already use for something else (see
 * `RESERVED_NAMES`). An error and not a warning: the output would not compile,
 * or would compile and mean something else.
 */
const reservedName = (name: string): readonly Diagnostic[] =>
  isReservedName(name)
    ? [
        {
          severity: "error",
          code: "resource/name-reserved",
          message: `A resource cannot be called "${name}": the generated modules already use that name for something else, and a record type of the same name would stop them compiling or change what they mean. Choose another with --name (or "name" in a project's config).`,
        },
      ]
    : [];

/**
 * A schema with no properties cannot be a resource, and that is not a matter
 * of taste: what was generated for one did not compile. A record's type is the
 * validator's output with the added key beside it, the validator's output for
 * no properties is "an object with no property at all" (Zod types it
 * `Record<string, never>`), and nothing that has an `id` is one of those.
 *
 * Refused rather than special-cased. The record's type could be written out
 * as the key alone, but then it is no longer read off the validator, and that
 * reading is the one thing that keeps a record and its validator from
 * drifting apart. It would also be wrong for an authored schema: a
 * `z.looseObject({})` has no fields here either, and its records are not a
 * key alone. A schema whose one property *is* its key needs no such case. It
 * generates, compiles and runs, so the message points there.
 */
const noFields = (form: FormIR): readonly Diagnostic[] =>
  form.fields.length > 0
    ? []
    : [
        {
          severity: "error",
          code: "resource/no-fields",
          message: `The schema for "${form.name}" has no properties, and a resource needs at least one property of its own. Without one a record would be a key the schema never mentions and nothing else: nothing to send to create it, nothing to replace, and a table with no column for anything a client said. Add a property to the schema. If a record really is its key and nothing more, declare the key as that property: an "id", or a field named with --key (or "key" in a project's config).`,
        },
      ];

/**
 * A plural that gives no URL segment. A resource's folder and its path are
 * the plural's words, and `slugOf` builds them from the letters a to z and
 * the digits alone. A plural with none of those has no words, so both came
 * out empty: the files were written straight into the directory every
 * resource's folder is created in, and the routes were mounted at "/". Only a
 * plural that was asked for can be one; a derived one is the name with an
 * ending.
 *
 * This used to be narrower: "no letter and no digit of any alphabet". A
 * plural all of whose letters are outside a to z (`顧客`) was let through,
 * because a table is named by it in its own letters and what its folder and
 * path should be was left an open question. It was not open in what was
 * generated: the folder and the path were empty, exactly as for `!!!`, and
 * that is the failure this exists to stop. So such a plural is refused too,
 * and told what it needs. Nothing is taken from the table's name by it: a
 * plural with both (`顧客 Customers`) names a folder and a path by its ASCII
 * words and a table by every letter it has.
 *
 * The refusal goes when a folder and a path can be made of any alphabet. That
 * is a decision about file systems, Rust module names and URLs that has not
 * been made, and an empty name is not a way to make it.
 */
const unusablePlural = (plural: string): readonly Diagnostic[] =>
  slugOf(plural) !== ""
    ? []
    : [
        {
          severity: "error",
          code: "resource/plural-unusable",
          message: /[\p{L}\p{N}]/u.test(plural)
            ? `The plural ${JSON.stringify(plural)} has no letter from a to z and no digit in it, and those are what the resource's folder and its path are made of: both would be empty. Give one that has with --plural (or "plural" in a project's config). It can keep its own letters beside them, and the table is still named by all of it.`
            : `The plural ${JSON.stringify(plural)} has no letter and no digit in it, so there is nothing to name the resource's folder, its path or its table by. Give one that has with --plural (or "plural" in a project's config), such as People.`,
        },
      ];

/**
 * The options a field's own value is chosen from: an enum's, or those of the
 * items of a list of them. A subset of the shapes on purpose: an object's and
 * a union's fields are fields in their own right, and `flattenFields` hands
 * each of them here itself.
 */
const optionsOf = (shape: FieldShape): readonly (string | number)[] =>
  shape.kind === "enum"
    ? shape.options.map((option) => option.value)
    : shape.kind === "array"
      ? optionsOf(shape.of)
      : [];

/**
 * An option no record could ever hold: text with a character no storage takes
 * (see `UNSTORABLE_TEXT`).
 *
 * An error and not a warning, because what would be generated is not a
 * service with one rule fewer. A table checks an enum's column against its
 * options written out, and Postgres refuses the whole `create table` for the
 * U+0000 in one of them. Leaving the option out of the check would get a
 * table made and still leave a validator that offers a choice its own handler
 * then refuses, in a description of the API that lists it. The schema says a
 * record may hold this value and nothing can make that true, so it is the
 * schema that has to change.
 *
 * Asked of every field at any depth: the handlers refuse such text wherever
 * in a body it is.
 */
const unstorableOptions = (fields: readonly FieldNode[]): readonly Diagnostic[] =>
  flattenFields(fields).flatMap((field) =>
    optionsOf(field.shape)
      .filter(unstorable)
      .map((option) => ({
        severity: "error" as const,
        code: "resource/option-unstorable" as const,
        message: `"${field.path.join(".")}" lists the option ${JSON.stringify(option)}, which holds a character no storage takes (U+0000, or half of a surrogate pair). No record could hold it: every generated handler refuses a request that sends it, and a table's check for the field cannot be written at all. Take the character out of the option, or the option out of the schema.`,
        path: field.path,
      })),
  );

/**
 * A plural that was asked for with a character nobody can see in it.
 *
 * The plural names the table in every letter it has, marks included
 * (`tableName` in `@formationjs/db-postgres`), so such a character would be
 * in a table's name, in every statement that reads it. Refused by the
 * function a schema's own names are refused by, here and not only where a
 * flag is read, because this is the one place every way of asking for a
 * plural comes through. A derived plural is the schema's name with an
 * ending, and that name was asked about where the schema was read.
 */
const hiddenInPlural = (plural: string | undefined): readonly Diagnostic[] =>
  plural === undefined
    ? []
    : hiddenCharacters(plural, {
        place: `The plural "${legible(plural)}"`,
        code: "schema/hidden-character",
      });

/** The same warning a property's name gets, for a plural that was asked for: it names a table. */
const pluralForm = (plural: string | undefined): readonly Diagnostic[] =>
  plural === undefined
    ? []
    : notNormalized(plural, `The plural "${legible(plural)}"`, [], undefined);

// ---- One record that points at another -----------------------------------------
//
// A schema says of a field that its value is another record's key
// (`FieldNode.references`). What that takes to be true is decided here, where
// the other resource is known: that there is such a resource, and that its key
// is what this field holds. Each is refused and not passed over. A reference that was dropped
// would be a foreign key its author believes is there.

const unreferable = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "resource/reference-unusable",
  message,
  path,
});

/** What of a resource another one's field has to know to point at it. */
export const referenceTarget = (
  resource: Pick<Resource, "name" | "plural" | "slug" | "key" | "operations" | "label"> &
    Pick<ReferenceTarget, "titled" | "labelContains" | "labelSort">,
): ReferenceTarget => ({
  name: resource.name,
  ...(resource.titled === undefined ? {} : { titled: resource.titled }),
  plural: resource.plural,
  slug: resource.slug,
  key: resource.key,
  ...(resource.label === undefined ? {} : { label: resource.label }),
  operations: resource.operations,
  ...(resource.labelContains === undefined ? {} : { labelContains: resource.labelContains }),
  ...(resource.labelSort === undefined ? {} : { labelSort: resource.labelSort }),
});

/**
 * What a resource's list can be asked about its label, for whoever picks one
 * of its records: the parameter that asks for the records whose label holds
 * some text (`ReferenceTarget.labelContains`, the label's own among
 * `containsFields`), and the field that puts the list in the label's order
 * (`labelSort`, the label where it is one of `sortFields`). Neither for
 * routes formation did not write, which read no such parameter.
 */
const labelAsksOf = (
  resource: Pick<Resource, "fields" | "key" | "managed" | "operations" | "label">,
  heldElsewhere: boolean,
): Pick<ReferenceTarget, "labelContains" | "labelSort"> => {
  const { label } = resource;

  if (label === undefined || heldElsewhere) return {};

  const parameter = containsFields(resource).find((field) => field.name === label)?.parameter;
  const ordered = sortFields(resource).some((field) => field.name === label);

  return {
    ...(parameter === undefined ? {} : { labelContains: parameter }),
    ...(ordered ? { labelSort: label } : {}),
  };
};

// ---- What a record is known by ---------------------------------------------------
//
// Where another record points at one, a person is shown which: by its name, and
// not by a UUID. Which field that is, a schema does not say, so a project's
// config may, and otherwise the usual names are looked for.

/**
 * The names a field a record is known by goes by, in the order they are
 * looked for: folded as a name is folded here, so `display_name` and
 * `DisplayName` are `displayName`.
 */
const LABEL_NAMES: readonly string[] = ["name", "title", "label", "displayname"];

const folded = (name: string): string => splitWords(name).join("").toLowerCase();

/** Whether a field is one line of text or a number: what a label can be. */
const labelShaped = (field: FieldNode): boolean =>
  (field.shape.kind === "string" && field.shape.format !== "password") ||
  field.shape.kind === "number";

const unlabelled = (message: string): Diagnostic => ({
  severity: "error",
  code: "resource/label-unusable",
  message,
});

/**
 * The field a record is known by: the one stated, which has to be a
 * top-level field of text or a number, or the first of the usual names
 * (`LABEL_NAMES`) that is required text and never null. A label that is
 * sometimes empty would show some records as nothing; one stated may be, and
 * where it is the key is shown in its place.
 */
const labelOf = (
  fields: readonly FieldNode[],
  stated: string | undefined,
): Readonly<{ label?: string; diagnostics: readonly Diagnostic[] }> => {
  if (stated !== undefined) {
    const field = fields.find((candidate) => nameOf(candidate) === stated);
    // Only the fields that would be taken. Every field was offered once, and
    // one chosen from that list was refused on the next run for what it holds.
    const offered = fields
      .filter(labelShaped)
      .map((candidate) => `"${legible(nameOf(candidate))}"`)
      .join(", ");

    return field === undefined
      ? {
          diagnostics: [
            unlabelled(
              `"label" names "${legible(stated)}", and there is no top-level field of that name. ${
                offered === ""
                  ? 'No field here holds one line of text or a number, which is what a record is shown by where another one points at it. Leave "label" out, and the key is shown.'
                  : `It has to be one of ${offered}: a field of text or a number, which a record is shown by where another one points at it. Name one, or leave "label" out.`
              }`,
            ),
          ],
        }
      : labelShaped(field)
        ? { label: stated, diagnostics: [] }
        : {
            diagnostics: [
              unlabelled(
                `"label" names "${legible(stated)}", which holds ${field.shape.kind === "string" ? "a secret" : `${withArticle(field.shape.kind)}`} and not one line of text or a number, so it cannot stand for a record where another one points at it. Name a field of text or a number, or leave "label" out and the key is shown.`,
              ),
            ],
          };
  }

  const found = LABEL_NAMES.flatMap((name) =>
    fields.filter(
      (field) =>
        folded(nameOf(field)) === name &&
        !field.optional &&
        !field.nullable &&
        field.shape.kind === "string" &&
        field.shape.format !== "password",
    ),
  )[0];

  return found === undefined ? { diagnostics: [] } : { label: nameOf(found), diagnostics: [] };
};

const KEY_KINDS: Readonly<Record<KeyType, string>> = {
  uuid: 'a UUID (`"type": "string", "format": "uuid"`, `z.uuid()`)',
  integer: 'a whole number (`"type": "integer"`, `z.int()`)',
  string: 'text (`"type": "string"`, `z.string()`)',
};

/**
 * The reference one field makes, or why it cannot.
 *
 * A resource is found by its name, however the schema spelled it: `customer`,
 * `Customer` and `purchase-order` are read as a schema's own name is.
 */
const referenceOf = (
  field: FieldNode,
  self: ReferenceTarget,
  others: readonly ReferenceTarget[] | undefined,
): Readonly<{ reference?: Reference; diagnostics: readonly Diagnostic[] }> => {
  const stated = field.references;

  if (stated === undefined) return { diagnostics: [] };

  const name = nameOf(field);
  const asked = pascalCase(stated.resource);
  const known = [self, ...(others ?? []).filter((other) => other.name !== self.name)];
  // By what its schema calls itself, too, where its name leaves a Schema off
  // that, after any that is named so. Never by its name with a Schema put on
  // it: an Event Schema that is not in the project is not the Event that is,
  // and the key would be made to the wrong table with nothing said.
  const to =
    known.find((candidate) => candidate.name === asked) ??
    known.find((candidate) => candidate.titled === asked);
  const refuse = (message: string) => ({ diagnostics: [unreferable(message, field.path)] });

  if (to === undefined) {
    return refuse(
      others === undefined
        ? `"${legible(name)}" points at ${withArticle(legible(stated.resource))}, and which resources there are is only known in a project: this schema was read alone. List both schemas in one formation.config.json and run \`formation sync\`, or take "x-formation-references" off the field.`
        : `"${legible(name)}" points at ${withArticle(legible(stated.resource))}, and this project has no resource of that name. It has ${known.map((candidate) => candidate.name).join(", ")}. A resource is named as its schema is: by its title, the name it is selected by, or the "name" its entry in formation.config.json gives it.`,
    );
  }

  const held = keyTypeOf(field.shape);

  if (name === self.key.name) {
    return refuse(
      `"${legible(name)}" is the key of ${withArticle(self.name)} and cannot also be the key of ${withArticle(to.name)}: a record's own key is not another record's to delete or change. Give the ${self.name} a field of its own for the ${to.name} it points at.`,
    );
  }

  if (held !== to.key.type) {
    return refuse(
      `"${legible(name)}" points at ${withArticle(to.name)}, whose key "${legible(to.key.name)}" is ${KEY_KINDS[to.key.type]}, and this field is not. A field that points at a record holds that record's key, so the two are one type.`,
    );
  }

  return { reference: { field: name, to }, diagnostics: [] };
};

/**
 * A reference is kept by a column of the record's own table. A field inside a
 * nested value has none: the group or list it is in is one document column.
 */
const nestedReferences = (fields: readonly FieldNode[]): readonly Diagnostic[] =>
  flattenFields(fields)
    .filter((field) => field.references !== undefined && field.path.length > 1)
    .map((field) =>
      unreferable(
        `"${legible(field.path.join("."))}" points at ${withArticle(legible(field.references?.resource ?? ""))} from inside a nested value. Only a record's own fields can: a nested value is stored whole, in one column, and nothing can hold part of it to another table. Move the field to the top of the schema, or take "x-formation-references" off it.`,
        field.path,
      ),
    );

// ---- A field the server writes the caller into ------------------------------------
//
// A schema says of a field that the server fills it with who is calling
// (`FieldNode.caller`). What that takes of the field is decided here. What it
// takes of the project (that anything knows who is calling) is decided where
// the project is known, in the commands.

const unfillable = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "resource/caller-unusable",
  message,
  path,
});

/**
 * The most code points a caller's subject may have and still be written into
 * a record. Past it a caller is identified and owns nothing: the generated
 * handlers answer 403 before any repository is asked. Long enough for a
 * certificate's distinguished name, and short enough that an index entry of
 * one always fits.
 *
 * Declared here because two things have to agree with it: the handlers, and
 * what a schema may say of a field a subject is written into (`refusesNames`).
 */
export const CALLER_SUBJECT_MAX = 512;

/**
 * The rules a text states that some caller's subject would break, in the
 * schema author's words: `beyondUuid`, for a name in place of a uuid.
 *
 * A subject is whatever an identity provider or a certificate says it is:
 * any text of one character or more, up to `CALLER_SUBJECT_MAX`. The server
 * writes it into a field without asking the validator, which never sees a
 * field the client does not send, so a rule the subject broke would be found
 * by a table's check (an unexplained 500) or by nothing (a record its own
 * schema calls invalid). Every format is listed, the two that only pick a
 * control among them: a secret is left out of lists and filters, and a
 * caller's name is the opposite of one.
 */
export const refusesNames = (shape: TextShape): readonly string[] => [
  ...(shape.format === undefined ? [] : [`the format "${shape.format}"`]),
  ...(shape.max !== undefined && shape.max.value < CALLER_SUBJECT_MAX
    ? [`at most ${shape.max.value} characters`]
    : []),
  ...(shape.min !== undefined && shape.min.value > 1
    ? [`at least ${shape.min.value} characters`]
    : []),
  ...(shape.pattern === undefined ? [] : [`the pattern ${shape.pattern.value}`]),
];

/**
 * What a field holds, in a few words, for a message about a field that had
 * to hold something else.
 */
// No `default` arm: a new shape has to say what it is called.
export const kindNamed = (shape: FieldShape): string => {
  switch (shape.kind) {
    case "string":
      return "text";
    case "number":
      return "a number";
    case "boolean":
      return "true or false";
    case "enum":
      return "one of a list of options";
    case "date":
      return "a date";
    case "file":
      return "a file";
    case "array":
      return "a list";
    case "object":
      return "a group of fields";
    case "union":
      return "one of several kinds of value";
    case "unsupported":
      return "something formation could not read";
  }
};

/** Everything that keeps the server from writing a caller into one top-level field. */
const unfillableBecause = (field: FieldNode, key: ResourceKey): readonly string[] => [
  ...(nameOf(field) === key.name
    ? ["it is the record's key, which says which record and not whose"]
    : []),
  ...(field.readOnly === true ? [] : ["it is not read-only, so a client may send it"]),
  ...(field.optional ? ["a record may leave it out"] : []),
  ...(field.nullable ? ["it may be null"] : []),
  ...(field.shape.kind === "string"
    ? refusesNames(field.shape).length === 0
      ? []
      : [
          `its own rules refuse some callers' names (${refusesNames(field.shape).join(", ")}; a name is any text of up to ${CALLER_SUBJECT_MAX} characters)`,
        ]
    : [`it holds ${kindNamed(field.shape)} and not text`]),
];

/**
 * The fields said to be filled with who is calling that cannot be.
 *
 * Refused and not passed over, as a reference is: a stamp that was dropped
 * would be an author its schema's own writer believes the server vouches
 * for. A field inside a nested value is refused for the reason a read-only
 * one there is only warned of (`nestedReadOnly`): a nested value is stored
 * whole and accepted whole, so whoever sends the record writes that field.
 */
const callerFields = (fields: readonly FieldNode[], key: ResourceKey): readonly Diagnostic[] =>
  flattenFields(fields)
    .filter((field) => field.caller !== undefined)
    .flatMap((field) => {
      const name = legible(field.path.join("."));

      if (field.path.length > 1) {
        return [
          unfillable(
            `"${name}" is said to be filled by the server with who is calling ("x-formation-caller"), from inside a nested value. Only a record's own fields can be: a nested value is stored whole and taken whole from whoever sends it, so nothing in it is the server's alone to write. Move the field to the top of the schema, or take "x-formation-caller" off it.`,
            field.path,
          ),
        ];
      }

      const reasons = unfillableBecause(field, key);

      return reasons.length === 0
        ? []
        : [
            unfillable(
              `"${name}" is said to be filled by the server with who is calling ("x-formation-caller"), and it cannot be: ${reasons.join("; ")}. Such a field is one of the record's own, required, read-only, and plain text with no rule of its own: \`"type": "string", "readOnly": true\` and listed in "required" in a document, \`z.string().readonly()\` in Zod.`,
              field.path,
            ),
          ];
    });

// ---- A field that is a record's state ---------------------------------------------
//
// A schema says of a field which of its words may follow which
// (`FieldNode.moves`). What that takes of the field is decided here, and the
// field and its moves are put on the resource for everything generated to
// read. Who may make a move is a project's config's to say.

const unmovable = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "resource/moves-unusable",
  message,
  path,
});

/** The words of a field that is a closed set of text, or nothing where it is not one. */
const wordsOf = (field: FieldNode): readonly string[] | undefined => {
  const shape = field.shape;

  return shape.kind === "enum" && shape.options.every((option) => typeof option.value === "string")
    ? shape.options.map((option) => String(option.value))
    : undefined;
};

const quoted = (words: readonly string[]): string =>
  words.map((word) => `"${legible(word)}"`).join(", ");

/** Each of some texts once, in the order first met. */
const once = (texts: readonly string[]): readonly string[] => [...new Set(texts)];

/** Everything that keeps one top-level field from being a record's state. */
const unmovableBecause = (field: FieldNode, key: ResourceKey): readonly string[] => {
  const words = wordsOf(field);
  const moves = field.moves ?? [];
  const start = statedDefault(field);
  // Every word the schema wrote: in a pair, and with an empty list, which
  // makes no pair. A word nothing follows is a word of the field or a
  // misspelling of one, and only asking says which.
  const named = once([
    ...moves.flatMap((move) => [move.from, move.to]),
    ...(field.movesEmpty ?? []),
  ]);
  const pairs = moves.map((move) => JSON.stringify([move.from, move.to]));

  return [
    ...(nameOf(field) === key.name
      ? ["it is the record's key, which says which record and never changes"]
      : []),
    ...(field.readOnly === true
      ? ["it is read-only, so the server fills it and no request moves it"]
      : []),
    ...(field.caller === undefined
      ? []
      : ['the server fills it with who is calling ("x-formation-caller"), and nobody moves that']),
    ...(field.nullable ? ["it may be null, which is no word to move from or to"] : []),
    ...(words === undefined
      ? [
          field.shape.kind === "enum"
            ? "its options are not all text (a number is no word of a state)"
            : `it holds ${kindNamed(field.shape)} and not one of a closed set of words`,
        ]
      : [
          // The parenthesis is for the one case where the author did write
          // a default: a field held to several schemas (`allOf`) keeps only
          // what all of them agree on, and a default one of them states is
          // not that. Told only "it has no default", they would be sent to
          // write what they already wrote.
          ...(typeof start === "string"
            ? []
            : [
                `it has no default that is one of its words (${quoted(words)}), and a record needs a word to start as (a default that only one of several schemas joined by "allOf" states is not read: state it on the field itself)`,
              ]),
          ...(named.some((word) => !words.includes(word))
            ? [
                `${quoted(named.filter((word) => !words.includes(word)))} ${named.filter((word) => !words.includes(word)).length === 1 ? "is not one" : "are not"} of its words (${quoted(words)})`,
              ]
            : []),
        ]),
    ...(moves.some((move) => move.from === move.to)
      ? [
          `${quoted(once(moves.filter((move) => move.from === move.to).map((move) => move.from)))} ${once(moves.filter((move) => move.from === move.to).map((move) => move.from)).length === 1 ? "lists" : "list"} itself, and staying as it is is always allowed and never listed`,
        ]
      : []),
    ...(pairs.some((pair, at) => pairs.indexOf(pair) !== at)
      ? [
          `a word is listed twice after the same word (${once(
            moves
              .filter((_, at) => pairs.indexOf(pairs[at] ?? "") !== at)
              .map((move) => `"${legible(move.to)}" after "${legible(move.from)}"`),
          ).join(", ")})`,
        ]
      : []),
  ];
};

/**
 * The field said to be a record's state, with its moves, or everything that
 * keeps the fields that say so from being one.
 *
 * Refused and not passed over, as a caller's field is: moves that were
 * dropped would be a status its schema's own writer believes the server
 * holds, changed by whoever may update the record to whatever they wrote. A
 * field inside a nested value is refused for the reason a caller's is there:
 * a nested value is stored whole and taken whole, so nothing compares one
 * part of it with what that part was.
 *
 * One such field a resource, for now. Two states of one record are two
 * answers to "which moves are there from here", and the one refusal a write
 * is answered with names one field.
 */
const movesOf = (
  fields: readonly FieldNode[],
  key: ResourceKey,
): Readonly<{ moves?: Moves; diagnostics: readonly Diagnostic[] }> => {
  const said = flattenFields(fields).filter((field) => field.moves !== undefined);
  const own = said.filter((field) => field.path.length === 1);
  const [first] = own;
  const diagnostics = [
    ...said.flatMap((field) => {
      const name = legible(field.path.join("."));

      if (field.path.length > 1) {
        return [
          unmovable(
            `"${name}" is said to be a record's state ("x-formation-moves"), from inside a nested value. Only a record's own fields can be: a nested value is stored whole and taken whole from whoever sends it, so nothing holds one part of it to the word it was. Move the field to the top of the schema, or take "x-formation-moves" off it.`,
            field.path,
          ),
        ];
      }

      const reasons = unmovableBecause(field, key);

      return reasons.length === 0
        ? []
        : [
            unmovable(
              `"${name}" is said to be a record's state, with the moves between its words ("x-formation-moves"), and it cannot be: ${reasons.join("; ")}. Such a field is one of the record's own that a client writes, never null, and a closed set of text with a default that is one of its words: \`"enum": ["draft", "submitted"], "default": "draft"\` in a document, \`z.enum(["draft", "submitted"]).default("draft")\` in Zod. Each word it lists, and each word listed after one, is a word of that set.`,
              field.path,
            ),
          ];
    }),
    ...own
      .slice(1)
      .map((field) =>
        unmovable(
          `"${legible(nameOf(field))}" is said to be a record's state ("x-formation-moves"), and "${legible(first === undefined ? "" : nameOf(first))}" is already. A resource has one field with moves, for now: take the keyword off one of them.`,
          field.path,
        ),
      ),
  ];
  const words = first === undefined ? undefined : wordsOf(first);
  const start = first === undefined ? undefined : statedDefault(first);

  return diagnostics.length > 0 ||
    first === undefined ||
    words === undefined ||
    typeof start !== "string"
    ? { diagnostics }
    : {
        moves: { field: nameOf(first), start, words, moves: first.moves ?? [] },
        diagnostics,
      };
};

// ---- Values no two records share ---------------------------------------------------
//
// A schema says of a field that its value is no other record's, alone or
// beside other fields (`FieldNode.unique`). What that takes of the fields is
// decided here. What it takes of who may see the records is decided where the
// record rules are (`access.ts`): a value that is taken tells of a record.

const ununique = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "resource/unique-unusable",
  message,
  path,
});

/**
 * Everything that keeps one top-level field out of a unique constraint.
 *
 * A subset of shapes is let in on purpose: the five a table holds in one
 * column of a type it compares. A list and a group are whole documents, and
 * whether two of those are one is a question with an answer nobody wrote.
 *
 * A password is refused although it is text. A caller is told a value is
 * taken, and told that of a password they have learned somebody's.
 */
const unheldBecause = (field: FieldNode, key: ResourceKey): readonly string[] => {
  const shape = field.shape;
  const role = roleOf(field, key);

  return [
    ...(nameOf(field) === key.name
      ? ["is the record's key, which no two records share as it is"]
      : []),
    ...(shape.kind === "string" ||
    shape.kind === "number" ||
    shape.kind === "boolean" ||
    shape.kind === "date" ||
    shape.kind === "enum"
      ? []
      : [`holds ${kindNamed(shape)}, which is not one value in a column of its own`]),
    ...(shape.kind === "enum" &&
    new Set(shape.options.map((option) => typeof option.value)).size > 1
      ? ["has options that are text and options that are numbers, which no one column holds"]
      : []),
    ...(shape.kind === "string" && shape.format === "password"
      ? ["is a password, and a write told that its value is taken would be told somebody else's"]
      : []),
    ...(field.readOnly === true && (role === "created-at" || role === "updated-at")
      ? ["is stamped by the server with the moment of a write, which no caller can change"]
      : []),
  ];
};

/**
 * The most bytes the values of one constraint may come to for its index to
 * hold them whatever they are. Postgres keeps an entry under 2,704 bytes, its
 * own few included, and refuses the row of a longer one.
 */
const INDEXED_BYTES = 2600;

/** The most a code point takes in UTF-8, which is what a schema's length counts. */
const BYTES_A_CHARACTER = 4;

/**
 * Whether how long a value of a field is, is the schema's to say: text that is
 * neither a UUID nor filled with who is calling. Everything else that one
 * column holds has a size of its own.
 */
const takesLimit = ({ shape, caller }: FieldNode): boolean =>
  shape.kind === "string" && shape.format !== "uuid" && caller === undefined;

/** The most bytes a value of a field takes in an index, or nothing where the schema sets no limit. */
const mostBytes = ({ shape, caller }: FieldNode): number | undefined =>
  shape.kind === "string" && shape.format !== "uuid"
    ? // A length is in code points, and a code point is at most four bytes. A
      // field filled with who is calling has the limit every subject has,
      // whatever the schema says of it.
      caller !== undefined
      ? CALLER_SUBJECT_MAX * BYTES_A_CHARACTER
      : shape.max === undefined
        ? undefined
        : shape.max.value * BYTES_A_CHARACTER
    : shape.kind === "enum"
      ? Math.max(0, ...shape.options.map((option) => String(option.value).length * 3))
      : 16;

/**
 * The unique constraints a schema states, or everything that keeps one from
 * being held.
 *
 * Refused and not passed over, as a reference is: a rule that was dropped is
 * one its author believes the service keeps. A field inside a nested value is
 * refused for the reason a reference there is: a nested value is one document,
 * and no constraint is on part of it.
 */
const uniquesOf = (
  fields: readonly FieldNode[],
  key: ResourceKey,
): Readonly<{ uniques: readonly Unique[]; diagnostics: readonly Diagnostic[] }> => {
  const said = flattenFields(fields).filter((field) => field.unique !== undefined);
  const own = said.filter((field) => field.path.length === 1);
  const uniques = own.map((field): Unique => ({
    field: nameOf(field),
    within: field.unique?.within ?? [],
  }));
  const named = (name: string): string => `"${legible(name)}"`;
  const asSet = (unique: Unique): string => JSON.stringify([...uniqueFields(unique)].sort());
  const wrong = said.flatMap((field): readonly Diagnostic[] => {
    const name = legible(field.path.join("."));

    if (field.path.length > 1) {
      return [
        ununique(
          `"${name}" is said to be unique ("x-formation-unique"), from inside a nested value. Only a record's own fields can be: a nested value is stored whole, in one column, and no constraint is on part of it. Move the field to the top of the schema, or take "x-formation-unique" off it.`,
          field.path,
        ),
      ];
    }

    const within = field.unique?.within ?? [];
    const reasons = [
      ...unheldBecause(field, key).map((reason) => `it ${reason}`),
      ...within.flatMap((other) => {
        const beside = fields.find((candidate) => nameOf(candidate) === other);

        return beside === undefined
          ? [
              `it is unique within ${named(other)}, and the record has no field of that name at its top (it has ${fields.map((candidate) => named(nameOf(candidate))).join(", ")})`,
            ]
          : unheldBecause(beside, key).map(
              (reason) => `it is unique within ${named(other)}, and that ${reason}`,
            );
      }),
    ];

    return reasons.length === 0
      ? []
      : [
          ununique(
            `"${name}" is said to be unique ("x-formation-unique"), and it cannot be: ${reasons.join("; ")}. The field, and each field it is unique within, is one of the record's own that holds one value: text, a number, true or false, a date, or one of a closed set.`,
            field.path,
          ),
        ];
  });
  const again = uniques.flatMap((unique, at): readonly Diagnostic[] => {
    const first = uniques.findIndex((other) => asSet(other) === asSet(unique));
    const other = uniques[first];

    return first === at || other === undefined
      ? []
      : [
          ununique(
            `${named(unique.field)} and ${named(other.field)} state one unique constraint twice ("x-formation-unique"): each is unique within the same fields (${uniqueFields(unique).map(named).join(", ")} together). Say it on one of them, the one a caller is to be told of when the values are taken.`,
            [unique.field],
          ),
        ];
  });
  const long = uniques.flatMap((unique): readonly Diagnostic[] => {
    const held = uniqueFields(unique).flatMap((name) => {
      const field = fields.find((candidate) => nameOf(candidate) === name);

      return field === undefined
        ? []
        : [{ name, bytes: mostBytes(field), limited: takesLimit(field) }];
    });
    const limited = held.filter((one) => one.limited);
    const open = limited.filter(({ bytes }) => bytes === undefined);
    const most = held.reduce((total, { bytes }) => total + (bytes ?? 0), 0);
    // What the fields whose size nobody states leave for the ones that state one.
    const left = held
      .filter((one) => !one.limited)
      .reduce((total, { bytes }) => total - (bytes ?? 0), INDEXED_BYTES);
    const room = Math.floor(left / BYTES_A_CHARACTER);
    const names = limited.map(({ name }) => named(name));

    return open.length === 0 && most <= INDEXED_BYTES
      ? []
      : [
          {
            severity: "error",
            code: "resource/unique-unbounded",
            message: `The unique constraint on ${uniqueFields(unique).map(named).join(", ")} ${
              open.length > 0
                ? `holds text with no maximum length (${open.map(({ name }) => named(name)).join(", ")})`
                : `may hold up to ${most} bytes, at four bytes a character`
            }. Postgres keeps the values in an index whose entries are under 2,704 bytes, and refuses a row with a longer one, which would be a fault of the service and not an answer. ${
              room < 1 || names.length === 0
                ? 'The rest of the constraint leaves no room for it: take a field out of "x-formation-unique".'
                : names.length === 1
                  ? `Give ${names[0]} a "maxLength" of ${room} or less.`
                  : `Give each of ${names.join(", ")} a "maxLength", ${room} or less when added together.`
            }`,
            path: [unique.field],
          },
        ];
  });

  return {
    uniques,
    diagnostics: [...wrong, ...again, ...(wrong.length + again.length > 0 ? [] : long)],
  };
};

/**
 * The words that may follow one word, in the order the schema lists them.
 * None for a word the schema does not know: a record that holds one (written
 * by SQL, or from before the schema changed) has no move out of it.
 *
 * By going through the list, and so by comparing text with text: never by
 * looking the word up as a key of an object, which `constructor` would find
 * on every object there is.
 */
export const movesFrom = (moves: Moves, word: string): readonly string[] =>
  moves.moves.filter((move) => move.from === word).map((move) => move.to);

/** The words some move leads to, each once, in the order of the field's own words. */
export const movedTo = (moves: Moves): readonly string[] =>
  moves.words.filter((word) => moves.moves.some((move) => move.to === word));

/**
 * Every field among a project's resources that points at a record, as the
 * resource pointed at is told of it: read off the resources once each is
 * known, and handed to each as it is read again to be generated
 * (`ResourceOptions.referrers`). Twice, because what points at a resource is
 * not in its own schema.
 */
export const referrersAmong = (
  resources: readonly Pick<
    Resource,
    "name" | "plural" | "slug" | "key" | "references" | "operations" | "label"
  >[],
): readonly Readonly<{ to: string; referrer: Referrer }>[] =>
  resources.flatMap((resource) =>
    resource.references.map((reference) => ({
      to: reference.to.name,
      referrer: { from: referenceTarget(resource), field: reference.field },
    })),
  );

/**
 * What a schema is to another resource's field that points at it, where it
 * reads as a resource at all: none where it has no key that can be used, and
 * then reading it as a resource says why. Asked of every schema of a project
 * before any is read as one, since two may point at each other.
 */
export const targetFromForm = (
  form: FormIR,
  options: Pick<ResourceOptions, "key" | "plural" | "heldElsewhere" | "label" | "operations"> = {},
): readonly ReferenceTarget[] => {
  const lookup = resolveKey(form.fields, options.key, options.heldElsewhere === true);
  const plural = options.plural ?? pluralName(form.name);
  // Refused as it is read as a resource, which says why: here it is only
  // left out, and the key is shown.
  const { label } = labelOf(form.fields, options.label);

  return lookup.kind === "problem"
    ? []
    : [
        referenceTarget({
          name: form.name,
          ...(form.titled === undefined ? {} : { titled: form.titled }),
          plural,
          slug: slugOf(plural),
          key: lookup.key,
          ...(label === undefined ? {} : { label }),
          operations: canonical(options.operations),
          ...labelAsksOf(
            {
              fields: form.fields,
              key: lookup.key,
              managed: managedOf(form.fields, lookup.key),
              operations: canonical(options.operations),
              ...(label === undefined ? {} : { label }),
            },
            options.heldElsewhere === true,
          ),
        }),
      ];
};

/**
 * What is asked for, in the canonical order whatever order it was asked in,
 * so `--operations create,list` and `list,create` are one output.
 */
const canonical = (asked: readonly Operation[] | undefined): readonly Operation[] =>
  operations.filter((operation) => (asked ?? operations).includes(operation));

/**
 * The names the modules of a followed resource use besides `RESERVED_NAMES`.
 *
 * Apart from that list, and refused only of a resource that is followed. A
 * name every module uses has always been refused; these are new, and a project
 * with a resource called `Following` was generated correctly yesterday and
 * still is, for as long as nobody asks to follow it.
 */
export const FOLLOWED_NAMES: readonly string[] = [
  "AbortController",
  "AbortSignal",
  "Followed",
  "FollowedTurn",
  "Following",
  "Parameters",
  "Readable",
  "ReadableStream",
  "ReadableStreamDefaultController",
  "ReadableStreamDefaultReader",
];

/**
 * The names a GraphQL schema uses for itself: its three roots, the five
 * scalars the language has, and the two a generated schema declares for a day
 * and for a point in time.
 *
 * Apart from `RESERVED_NAMES`, as `FOLLOWED_NAMES` is, and for the same
 * reason: a resource called `Query` or `Date` was generated correctly before
 * there was a graph and still is, for as long as its project serves none.
 * Refused only where one is served, by what writes the schema
 * (`graphSchemaOf` in `@formationjs/server-kit`), since that is where every
 * resource of a project is known together.
 *
 * All ten whatever the project holds. A schema with no date in it declares
 * no `Date` today, and would the day a field was added: a name is better
 * refused when it is chosen than when a field arrives.
 */
export const GRAPH_NAMES: readonly string[] = [
  "Query",
  "Mutation",
  "Subscription",
  "ID",
  "String",
  "Boolean",
  "Int",
  "Float",
  "Date",
  "DateTime",
];

const unfollowed = (message: string): Diagnostic => ({
  severity: "error",
  code: "resource/follow-unusable",
  message,
});

/**
 * Why a list cannot be followed: nothing where it can.
 *
 * What is sent to somebody following is what a statement finds after a place
 * in the list's own order, so there has to be a list, a place has to fit in a
 * cursor, and a new record has to come last. A new record comes last only
 * where the first thing the order reads is a point in time the server filled
 * in. By a day it lands anywhere among that day's, and with no stamp anywhere
 * at all, and would never be found after a place. That is refused and not
 * warned about: a stream that leaves records out says nothing when it does.
 */
const unfollowable = (resource: Resource): readonly Diagnostic[] => {
  const first = ownOrderFields(resource)[0];

  return FOLLOWED_NAMES.includes(resource.name)
    ? [
        unfollowed(
          `"follow" cannot be set for a resource called "${resource.name}": the modules generated for a followed list already use that name for something else. Choose another "name" in the project's config, or leave "follow" out.`,
        ),
      ]
    : !supports(resource, "list")
      ? [
          unfollowed(
            `"follow" is set for "${resource.name}", which has no list to follow. Add "list" to its "operations", or leave "follow" out.`,
          ),
        ]
      : first === undefined || first.kind !== "instant" || first.blank
        ? [
            unfollowed(
              `"follow" is set for "${resource.name}", and a new one does not come last in its list. The list has to be in the order its records were made: give the schema a required, read-only date and time called "createdAt" that is never null, before any other stamp of when a record was made. Or leave "follow" out.`,
            ),
          ]
        : cursorOrders(resource).kind === "none"
          ? [
              unfollowed(
                `"follow" is set for "${resource.name}", and its list cannot be read on from a cursor: its key "${legible(resource.key.name)}" is text with no maximum length, or one over ${CURSOR_TEXT_MAX}. Give the key a maximum length of ${CURSOR_TEXT_MAX} or less, or leave "follow" out.`,
              ),
            ]
          : [];
};

export const resourceFromForm = (
  form: FormIR,
  options: ResourceOptions = {},
): Outcome<Resource> => {
  const lookup = resolveKey(form.fields, options.key, options.heldElsewhere === true);
  const empty = noFields(form);
  const plural = options.plural ?? pluralName(form.name);
  const hidden = hiddenInPlural(options.plural);

  // Before the rest, and alone: what else there is to say about this plural
  // (that it names no folder, say) would be said of text that has to be
  // retyped first.
  if (hidden.length > 0) return failed(hidden);

  // All of them are checked before any is reported, so a schema with a
  // reserved name and an unusable key says so once rather than once per
  // attempt. Except that with no fields there is no key to have looked for:
  // "no top-level field sku" is then the same fact said worse, and is left out.
  const refused = [
    ...reservedName(form.name),
    ...empty,
    ...unusablePlural(plural),
    ...(lookup.kind === "problem" && empty.length === 0 ? [lookup.problem] : []),
    ...unstorableOptions(form.fields),
  ];

  if (lookup.kind === "problem" || refused.length > 0) return failed(refused);

  const key = lookup.key;
  const managed = managedOf(form.fields, key);
  const known = labelOf(form.fields, options.label);

  if (known.diagnostics.length > 0) return failed(known.diagnostics);

  const label = known.label;
  const self = referenceTarget({
    name: form.name,
    ...(form.titled === undefined ? {} : { titled: form.titled }),
    plural,
    slug: slugOf(plural),
    key,
    ...(label === undefined ? {} : { label }),
    operations: canonical(options.operations),
    ...labelAsksOf(
      {
        fields: form.fields,
        key,
        managed,
        operations: canonical(options.operations),
        ...(label === undefined ? {} : { label }),
      },
      options.heldElsewhere === true,
    ),
  });
  const pointed = form.fields.map((field) => referenceOf(field, self, options.others));
  const moved: ReturnType<typeof movesOf> =
    options.heldElsewhere === true ? { diagnostics: [] } : movesOf(form.fields, key);
  // That API's to keep as well, where there is one.
  const alone: ReturnType<typeof uniquesOf> =
    options.heldElsewhere === true ? { uniques: [], diagnostics: [] } : uniquesOf(form.fields, key);
  const unpointable = [
    ...pointed.flatMap((entry) => entry.diagnostics),
    ...nestedReferences(form.fields),
    // Not asked of records an API formation did not write holds: there the
    // keyword says what that API does, and nothing here fills the field.
    ...(options.heldElsewhere === true ? [] : callerFields(form.fields, key)),
    // Nor is this, for the same reason: the moves are that API's to keep.
    ...moved.diagnostics,
    ...alone.diagnostics.filter((entry) => entry.severity === "error"),
  ];

  if (unpointable.length > 0) return failed(unpointable);

  const references = pointed.flatMap((entry) =>
    entry.reference === undefined ? [] : [entry.reference],
  );

  const resource: Resource = {
    name: form.name,
    plural,
    slug: slugOf(plural),
    ...(form.description === undefined ? {} : { description: form.description }),
    ...(form.examples === undefined ? {} : { examples: form.examples }),
    key,
    fields: form.fields,
    managed,
    operations: canonical(options.operations),
    ...(label === undefined ? {} : { label }),
    references,
    referencedBy: [
      ...references
        .filter((reference) => reference.to.name === form.name)
        .map((reference) => ({ from: self, field: reference.field })),
      ...(options.referrers ?? []).filter((referrer) => referrer.from.name !== form.name),
    ],
    ...(moved.moves === undefined ? {} : { moves: moved.moves }),
    ...(alone.uniques.length === 0 ? {} : { uniques: alone.uniques }),
    ...(options.follow === true
      ? {
          followed: true as const,
          ...(options.wake === undefined ? {} : { wake: options.wake }),
        }
      : {}),
  };
  // Asked of the whole resource, since what decides it is the order of its
  // list and its key, and both are read off a resource.
  const unfollowedBecause = resource.followed === true ? unfollowable(resource) : [];

  if (unfollowedBecause.length > 0) return failed(unfollowedBecause);

  return ok(resource, [
    ...pluralForm(options.plural),
    ...(options.heldElsewhere === true ? [] : unfilled(managed)),
    ...ignoredDefaults(form.fields),
    ...nestedReadOnly(form.fields),
    ...alone.diagnostics,
  ]);
};

/** The fields a client sends on create and update: everything the server does not own. */
export const inputFields = (resource: Pick<Resource, "fields" | "managed">): readonly FieldNode[] =>
  resource.fields.filter(
    (field) => !resource.managed.some((entry) => entry.name === nameOf(field)),
  );

/** The managed fields with a given role. At most one for `key`; any number otherwise. */
export const managedWith = (resource: Resource, role: ManagedRole): readonly ManagedField[] =>
  resource.managed.filter((entry) => entry.role === role);

/**
 * The server-owned fields a create fills from the default the schema states,
 * each with the value it is filled with. Every repository fills them, and with
 * this value (a table by its column's default, which is the same one), so a
 * record does not gain or lose a field depending on where it was stored.
 */
export const defaultedFields = (resource: Resource): readonly DefaultedField[] =>
  resource.managed.flatMap((entry) => {
    const value = defaultFor(entry);

    return value === undefined ? [] : [{ name: entry.name, value }];
  });

/**
 * The server-owned fields only the app can fill, which a repository therefore
 * asks its caller for (see `resource/managed-unfilled`).
 */
export const suppliedFields = (resource: Resource): readonly ManagedField[] =>
  resource.managed.filter(filledByApp);

export const supports = (resource: Pick<Resource, "operations">, operation: Operation): boolean =>
  resource.operations.includes(operation);

/**
 * What a query parameter that narrows a list is read as. Three kinds for which
 * "equal" means the same thing to a JavaScript map, a Rust map and a Postgres
 * column, with no rule of its own to write down, and one that has a rule:
 *
 * - `uuid`: a uuid is a number spelled in hexadecimal, and its letters carry
 *   no case. A `uuid` column compares the number, so the same uuid in capitals
 *   is equal there, and text compared as text would not be. Every repository
 *   therefore compares it folded to lower case, which is the spelling a record
 *   holds one in, and what is asked for has to be a uuid before any of them is
 *   asked: a database handed anything else answers with an error where it
 *   should find nothing.
 */
export type FilterKind = "text" | "boolean" | "integer" | "uuid";

export type FilterField = Readonly<{ name: string; kind: FilterKind }>;

/**
 * The parameter that says where a list is read on from: `?after=<cursor>`,
 * the cursor being what the page before answered as its `next`.
 *
 * A list paged by `offset` counts records from the start each time, so a
 * record made or removed between two pages moves every record after it, and
 * the second page repeats one or skips one. A cursor names a place in the
 * list's order (what the last record of a page holds in what the order reads,
 * and its key), and the page after it is the records that follow that place.
 *
 * What a list read that way promises, and no more: every record that was
 * there when the reading began and is still there is shown once. A record
 * written while it is read may be shown or not. Under a `sort` by a field a
 * write changes, the record takes its new place, before or after the one
 * reached. In the list's own order, where a record made meanwhile lands is
 * `newRecordPlace`'s to say. Where records are stamped with the moment they
 * were made it is usually after the place reached and not always: two made
 * in one millisecond are in the order of their keys, and a database stamps a
 * record when its transaction began, which may be before a record that was
 * stored first. Where they are not, it is anywhere the key puts it.
 */
export const AFTER_PARAMETER = "after";

/**
 * The three parameters a list already reads to say which page is wanted. A
 * field with one of these names cannot be asked for by it, and is not a filter
 * rather than being renamed: `?limit=5` means five records on every list,
 * whatever the schema holds.
 */
export const PAGING_PARAMETERS: readonly string[] = ["limit", "offset", AFTER_PARAMETER];

/**
 * The parameter that says what a list is in order of: `?sort=total`, or
 * `?sort=-total` for the largest first.
 *
 * One parameter and a sign, and not a second parameter for the direction:
 * every name a list reads for itself is a name a field can no longer be
 * narrowed by, and `order` is a far likelier field than `sort`.
 */
export const SORT_PARAMETER = "sort";

/** What comes before a field's name in `sort` to ask for it from the top down. */
export const SORT_DESCENDING = "-";

/**
 * What comes after a field's name in the two parameters that narrow a list to
 * a range of it: `?total.from=10&total.to=20` is the records whose `total` is
 * at least 10 and at most 20. Each may be given without the other, and both
 * ends are in the range.
 *
 * A suffix on the field's own name, and not one parameter that holds both
 * ends (`total=10..20`): the bare name is already taken, by the filter that
 * asks for exactly one value, and a separator inside a value is one more
 * thing a date-time's own text could be mistaken for. A dot and not a bracket
 * (`total[from]`), which three web frameworks read three ways before a
 * handler sees it.
 */
export const RANGE_FROM = ".from";
export const RANGE_TO = ".to";

/**
 * What comes after a field's name in the parameter that narrows a list to the
 * records whose text in it contains the text asked: `?name.contains=acme`. A
 * suffix, as a range's two ends are, and for the same reasons: the bare name
 * is the filter that asks for exactly one value.
 *
 * "Contains" is one rule, the same in a JavaScript array, a Rust one and a
 * Postgres `where`, byte for byte:
 *
 * - The letters A to Z match in either case, and nothing else is folded: an e
 *   with an acute accent (U+00E9) does not match its capital (U+00C9), and no
 *   text is normalised. Lowercasing as JavaScript, Rust and Postgres each do
 *   it disagrees for some letters (the Kelvin sign, a dotted capital I, a long
 *   s) and, in Postgres, depends on how the database was created. A to Z is
 *   the part all three agree on with no setting.
 * - After that folding, the field's text holds the asked text as a run of
 *   code points, in that order, anywhere in it.
 * - A record that holds nothing in the field (left out, or null) is never
 *   matched. Asked text that is empty matches every record that holds a value
 *   there.
 * - It narrows with every filter and range beside it, all of which must hold,
 *   and a field may be asked for by its value and by what it contains at once.
 *
 * No pattern is read out of the asked text: `%`, `_` and `\` are themselves.
 */
export const CONTAINS = ".contains";

/**
 * The most characters (code points) the text asked for by `CONTAINS` may
 * have. More is refused rather than looked for: every record the other
 * filters leave is read for it, and a search a page long is not one anybody
 * types.
 */
export const CONTAINS_MAX = 200;

/**
 * Every parameter a list reads for itself. A field with one of these names is
 * not a filter, for the reason `PAGING_PARAMETERS` gives. They are not all
 * read alike: a `limit` or an `offset` that makes no sense falls back to its
 * default, and a `sort` or an `after` that makes none is refused, because a
 * list in an order nobody asked for, or from a place nobody named, looks like
 * an answer.
 */
export const LIST_PARAMETERS: readonly string[] = [...PAGING_PARAMETERS, SORT_PARAMETER];

/**
 * What a list answers a parameter it cannot read. Declared here once, because
 * every generator answers in these words, in whatever language it writes: a
 * client that shows one of them to a person should not meet two spellings.
 *
 * `number`, `day` and `instant` are what an end of a range is told. A whole
 * number at an end of one is read as a filter reads it, and is told `integer`.
 * `long` is what text asked for by `CONTAINS` is told past `CONTAINS_MAX`.
 * `uuid` is what a field that holds one is told of text that is none.
 */
export const FILTER_MESSAGES = {
  unknown: "Not something this list can be narrowed by",
  repeated: "Given more than once",
  unstorable: "Holds a character that cannot be stored",
  boolean: "Must be true or false",
  integer: "Must be a whole number",
  uuid: "Must be a uuid",
  number: "Must be a number",
  day: "Must be a day, as YYYY-MM-DD",
  instant: "Must be a date and time in UTC, as 2030-01-21T09:30:00Z",
  long: `Must be at most ${CONTAINS_MAX} characters`,
} as const;

/** What a list answers a `sort` it cannot go by, in every language alike. */
export const SORT_MESSAGES = {
  unknown: "Not something this list can be sorted by",
} as const;

/**
 * What a list answers an `after` it cannot read on from, in every language
 * alike, each at the parameter `after`.
 *
 * - `offset`: sent with an `offset`, which is a second way to say where a
 *   page starts. Neither is taken over the other: a list from a place nobody
 *   meant looks exactly like an answer.
 * - `unreadable`: not a cursor at all, or not one of this list's.
 * - `order`: a cursor made while the list was in another order than the one
 *   now asked for. A place is a place in one order, and means nothing in the
 *   next.
 * - `byOffset`: sent under an order no cursor is made for (`readOnByCursor`),
 *   which for some resources is every order. Said of any `after` there,
 *   readable or not, and before either of the two above: no page in that
 *   order gave one, and what the caller needs to know is how such a list is
 *   read on.
 */
export const CURSOR_MESSAGES = {
  offset: "Cannot be given with offset",
  byOffset: "Cannot be given in this order, which is read on by offset",
  unreadable: "Not a cursor this list gave",
  order: "Made for another order than the one asked for",
} as const;

const filterKind = (shape: FieldShape): FilterKind | undefined => {
  // No `default` arm: a new kind of field has to say whether a list can be
  // narrowed by it.
  switch (shape.kind) {
    case "string":
      // A secret is left out for what asking would do. `?pin=1234` puts the
      // secret in an address, which is what proxies and access logs keep,
      // and the answer says whether anybody holds that one: a list that can
      // be narrowed by a secret is a way to guess them, one request each.
      //
      // A uuid is a kind of its own and not text: a `uuid` column compares
      // the number and not the spelling, and equal there is not equal in a
      // map unless both are folded (`FilterKind`).
      return shape.format === "password" ? undefined : shape.format === "uuid" ? "uuid" : "text";
    case "boolean":
      return "boolean";
    case "number":
      // A fraction equal to another is a question about rounding.
      return shape.integer ? "integer" : undefined;
    case "enum":
      return shape.options.every((option) => typeof option.value === "string") ? "text" : undefined;
    case "date":
      // What is asked of a date is a range, which is not this: see
      // `rangeFields`.
      return undefined;
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return undefined;
  }
};

/**
 * The fields a list can be narrowed by, each to the records that hold exactly
 * the value asked for: the client's own top-level fields that are text, true
 * or false, a whole number, or a uuid. In schema order.
 *
 * Every repository and every description of the API reads this one list, so a
 * parameter the description offers is one each repository answers, alike.
 * Server-owned fields are left out for now: a key the server mints has an
 * address of its own, and a stamp is a date, which is asked for by a range
 * (`rangeFields`) and not by a value. A key the client mints is one of
 * the client's fields, and narrows a list like any other, where it is text or
 * a whole number. A resource with no list has nothing to narrow, and that is
 * answered here so that no caller has to remember to ask.
 *
 * A uuid narrows a list where it is not the record's own key. The kind is
 * there for the fields that hold another record's key (a message's thread),
 * which is the question a list is asked of a uuid. A list narrowed to one key
 * is the record at that key's address, and nothing has asked for it a second
 * way.
 */
export const filterFields = (
  resource: Pick<Resource, "fields" | "key" | "managed" | "operations">,
): readonly FilterField[] =>
  supports(resource, "list")
    ? inputFields(resource).flatMap((field) => {
        const kind = filterKind(field.shape);
        const name = nameOf(field);

        return kind === undefined ||
          LIST_PARAMETERS.includes(name) ||
          (kind === "uuid" && name === resource.key.name)
          ? []
          : [{ name, kind }];
      })
    : [];

/**
 * Whether a date is a point in time, and so is stored with its time of day.
 *
 * One that says so (`time`) is. So is every date the app holds as a `Date`,
 * whatever `time` says: a `Date` is an instant by construction, and for a Zod
 * `z.date()` the `time` flag is false only because it is also what picks the
 * form control, and a `z.date()` field draws a date picker. Reading `time`
 * alone put such a field in a `date` column, where the hours a client sent
 * were dropped without a word and the in-memory repository kept them.
 *
 * The one rule for everything that depends on which a date is: the column's
 * type, the default that stamps it, the statement that stamps it again on
 * update, and how two of them are put in order. Places that each asked `time`
 * themselves could, and did, agree on the wrong answer; asking here, they
 * cannot disagree at all.
 */
export const isInstant = (shape: Extract<FieldShape, { kind: "date" }>): boolean =>
  shape.time || shape.encoding === "date-object";

/**
 * How two values of a field are put in order. A kind for each rule that has
 * to be the same rule in a JavaScript array, a Rust one and a Postgres
 * `order by`, and each of the three has to be told it:
 *
 * - `text`: by code point. Not as JavaScript compares strings (by UTF-16
 *   unit, which puts an emoji before U+FFEE), and not by any language's
 *   alphabet, which a database and a process each pick for themselves.
 * - `uuid`: by its bytes, which is the order of its lower-case spelling.
 * - `number`: by value, whole or not. 0 and -0 are the same value.
 * - `boolean`: false before true.
 * - `date`: a day, by the calendar.
 * - `instant`: a point in time, to the millisecond, which is as fine as a
 *   record shows one. A column keeps it finer than that.
 */
export type SortKind = "text" | "uuid" | "number" | "boolean" | "date" | "instant";

export type SortField = Readonly<{
  name: string;
  kind: SortKind;
  /**
   * Whether a record may hold nothing here: the field left out, or null. Such
   * records come after every record that holds a value, in both directions:
   * whoever asks for the latest first is not asking for the undated.
   */
  blank: boolean;
}>;

const sortKind = (shape: FieldShape): SortKind | undefined => {
  // No `default` arm: a new kind of field has to say whether it has an order.
  switch (shape.kind) {
    case "string":
      // A secret has an order, and a list is not put in it. A list a caller
      // may sort by a secret tells them where theirs falls among everybody
      // else's, one record at a time, whether or not it shows them the
      // secret. It is left out of what a list is narrowed by for the same
      // kind of reason (`filterKind`).
      return shape.format === "password" ? undefined : shape.format === "uuid" ? "uuid" : "text";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "enum": {
      // By the value and not by where the schema lists the option: the order
      // of the options is the order of a menu, and nothing stores it. One
      // that mixes text and numbers has no single order.
      const kinds = [...new Set(shape.options.map((option) => typeof option.value))];

      return kinds.length !== 1 ? undefined : kinds[0] === "string" ? "text" : "number";
    }
    case "date":
      return isInstant(shape) ? "instant" : "date";
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return undefined;
  }
};

const KEY_SORT_KINDS: Readonly<Record<KeyType, SortKind>> = {
  uuid: "uuid",
  integer: "number",
  string: "text",
};

/**
 * The fields a list can be put in order of: every top-level field whose
 * values have an order, the key first where the schema has none of its own,
 * then in schema order.
 *
 * Unlike `filterFields` this includes what the server owns, since the newest
 * first is the order most often asked for. Like it, every repository, every
 * handler and every description reads this one list, so a field the
 * description offers is one each of them puts in the same order.
 *
 * Whatever is asked, records that are equal in it come in the order of their
 * keys, smallest first in both directions. A key is unique, so the order is
 * total, and a list read a page at a time neither repeats nor skips.
 *
 * `sort=-x` is x from the top wherever a list is sorted by x. So a field
 * called `-x` is left out where a field called `x` could be meant, and only
 * there: with no `x`, `sort=-x` is the field of that name from the bottom,
 * and `sort=--x` the same from the top. Whoever reads a `sort` therefore
 * looks for it as it is spelled and then without the sign, and at most one of
 * the two finds a field.
 *
 * "Could be meant" is by what is offered and not by what the schema has. With
 * `x`, `-x` and `--x`, the second gives way to the first, and the third then
 * gives way to nothing: `sort=--x` has one reading left. So the shortest name
 * is settled first, and each longer one against those already kept.
 *
 * Leaving out every such name would have been simpler to say, and left a
 * list whose only field with an order is a key called `-id` with nothing to
 * sort by: an empty union in one language and an empty enum in the other.
 * By this rule a list always has something. The key always has an order, and
 * if it is left out it is for a field with a shorter name, which is kept or
 * left out for a shorter one still.
 */
export const sortFields = (
  resource: Pick<Resource, "fields" | "key" | "operations">,
): readonly SortField[] => {
  const ordered: readonly SortField[] = supports(resource, "list")
    ? [
        ...(resource.key.origin === "added"
          ? [{ name: resource.key.name, kind: KEY_SORT_KINDS[resource.key.type], blank: false }]
          : []),
        ...resource.fields.flatMap((field): readonly SortField[] => {
          const name = nameOf(field);
          const isKey = name === resource.key.name;
          const kind = isKey ? KEY_SORT_KINDS[resource.key.type] : sortKind(field.shape);

          return kind === undefined
            ? []
            : [{ name, kind, blank: !isKey && (!requiredInRecord(field) || holdsNull(field)) }];
        }),
      ]
    : [];
  const offered = ordered
    .map(({ name }) => name)
    .toSorted((a, b) => a.length - b.length)
    .reduce<readonly string[]>(
      (kept, name) =>
        name.startsWith(SORT_DESCENDING) && kept.includes(name.slice(SORT_DESCENDING.length))
          ? kept
          : [...kept, name],
      [],
    );

  return ordered.filter(({ name }) => offered.includes(name));
};

/**
 * What a list's own order reads of a record before its key: each stamp of
 * when the record was made, oldest first, in schema order. Nothing for a
 * resource whose records carry none, whose list is then in the order of its
 * keys.
 *
 * Each is a `SortField`, because the list's own order is a sort by them: a
 * day by the calendar and a point in time to the millisecond, by the rule the
 * stamp's column was typed by (`isInstant`), and a record with no stamp after
 * every record that has one.
 *
 * Every repository's own order and every reader of a cursor go by this one
 * list, so a place in the list's own order holds the same things whoever made
 * it and whoever reads it.
 */
export const ownOrderFields = (resource: Resource): readonly SortField[] =>
  supports(resource, "list")
    ? managedWith(resource, "created-at").flatMap(({ name, field }): readonly SortField[] =>
        // A stamp is a date by what makes it one (`roleOf`); asked again
        // here so that the kind is read off a shape known to have one.
        field.shape.kind === "date"
          ? [
              {
                name,
                kind: isInstant(field.shape) ? "instant" : "date",
                blank: !requiredInRecord(field) || holdsNull(field),
              },
            ]
          : [],
      )
    : [];

/**
 * The word a request to follow a list asks for changes with, beside the list's
 * filters, and what it says to have them from where the stream begins. Its other
 * value is a moment to begin at.
 *
 * Not one of `LIST_PARAMETERS`: a page of a list has no such parameter, and a
 * field of this name went on being a filter of every list the day following came
 * to tell changes. A followed list that is narrowed by it tells none
 * (`changeField`).
 */
export const CHANGES_PARAMETER = "changes";
export const CHANGES_ALL = "true";

/**
 * The stamp that says when a record was last changed, of a followed list that can
 * tell its followers of a change; nothing where it cannot.
 *
 * A change is found as a new record is: by a statement that asks what comes after
 * a place, here in the order the records were last changed in. So there has to be
 * a stamp the server moves with every write, on every record, and a point in time:
 * by a day a record changed twice in one is in the same place, and one with no
 * stamp comes last for good. A list has to be sorted by it already, since that is
 * the statement that is asked. And the word a request asks with has to be free: a
 * list narrowed by a field called `changes` reads it as that filter, as it always
 * has.
 */
export const changeField = (resource: Resource): SortField | undefined => {
  const names = managedWith(resource, "updated-at").map(({ name }) => name);
  const narrows = [
    ...filterFields(resource).map(({ name }) => name),
    ...rangeFields(resource).flatMap(({ from, to }) => [from, to]),
    ...containsFields(resource).map(({ parameter }) => parameter),
  ];

  return resource.followed !== true || narrows.includes(CHANGES_PARAMETER)
    ? undefined
    : sortFields(resource).find(
        ({ name, kind, blank }) => names.includes(name) && kind === "instant" && !blank,
      );
};

/**
 * Where a record just made lands in a list's own order: last, anywhere among
 * the records of its day, or anywhere at all. It is what says how a list is
 * watched for new records, and every sentence that tells a reader how asks
 * here, so that none of them promises an order of arrival a list does not
 * have.
 *
 * Last is said only where a stamp is a point in time, and it means usually:
 * two records made in one millisecond come in the order of their keys, and a
 * database stamps a record when its transaction began. Where the only stamp
 * is a day, the day's records are in the order of their keys, and where there
 * is none the whole list is. Nothing makes a new record's key the largest: one
 * the server mints is a random uuid, and a client's is whatever it sent.
 * Measured for a list of minted keys, about three new records in four sorted
 * before a place kept from an earlier page, and were never shown to a client
 * that read on from it.
 */
export type NewRecordPlace = "last" | "inItsDay" | "anywhere";

export const newRecordPlace = (resource: Resource): NewRecordPlace => {
  const stamps = ownOrderFields(resource);

  return stamps.some(({ kind }) => kind === "instant")
    ? "last"
    : stamps.length > 0
      ? "inItsDay"
      : "anywhere";
};

/**
 * What a place in a list holds beside the key of the record there: what that
 * record holds in each field the order reads before the key. The list's own
 * order reads its stamps (`ownOrderFields`); an order that was asked for
 * reads the one field it is by, and nothing where that field is the key,
 * which is the whole of that order.
 *
 * A cursor is a place written down (`AFTER_PARAMETER`), and this is the one
 * statement of what it has in it: the handlers write and read a cursor by it,
 * and each repository compares a place with a record by it.
 */
export const placeFields = (
  resource: Resource,
  sort: SortField | undefined,
): readonly SortField[] =>
  sort === undefined ? ownOrderFields(resource) : sort.name === resource.key.name ? [] : [sort];

/**
 * Every field a place in this resource's list can hold beside the key,
 * whichever order the list is in: `placeFields` for its own order and for
 * each it can be asked for, each field once. What a place's type has room
 * for, and what a cursor's values are read as.
 */
export const placeHeldFields = (resource: Resource): readonly SortField[] =>
  [undefined, ...sortFields(resource)]
    .flatMap((sort) => placeFields(resource, sort))
    .filter(({ name }, at, all) => all.findIndex((other) => other.name === name) === at);

/**
 * The most characters a piece of text in a place may run to, for a list to be
 * read on from a cursor: the key where it is text, and the field a list is
 * sorted by.
 *
 * A cursor holds the key of the record a page ended at and what that record
 * holds in the sort field, and all of both: the page after is compared with
 * the whole values, so neither can be cut short. It is written as JSON in
 * hexadecimal and comes back in a URL. At the worst a character is twelve of
 * a cursor's (a control character is six bytes of JSON, `\u0001`, at two a
 * byte), so 256 make 3,072, and a key and a sort field both that long keep a
 * cursor near 6,200 characters. Node refuses a request whose head is over
 * 16,384 bytes before any route runs, and a proxy in front may refuse sooner
 * (8,192 is a common limit): a cursor of 2,000 such characters is 24,000
 * long, a `next` nobody could send back.
 *
 * The limit of a server is not raised to make room instead. A field with no
 * maximum has no size to raise it to, and the server a resource is added to
 * need not be one formation started.
 */
export const CURSOR_TEXT_MAX = 256;

/**
 * Whether text a place holds for a field is short enough to go in a cursor:
 * a field of text the schema holds to `CURSOR_TEXT_MAX` characters or fewer,
 * or a choice among words that are each that short. Text with no maximum is
 * not, whatever else bounds it: a pattern may, and nothing here reads one.
 */
const fitsCursor = (shape: FieldShape | undefined): boolean => {
  // A subset on purpose: only the two shapes a sort compares as text
  // (`sortKind`) are asked about. Anything else was never text in a place.
  switch (shape?.kind) {
    case "string":
      return shape.max !== undefined && shape.max.value <= CURSOR_TEXT_MAX;
    case "enum":
      return shape.options.every((option) => String(option.value).length <= CURSOR_TEXT_MAX);
    default:
      return false;
  }
};

/** The shape of the field of this name, where the resource's schema has one. */
const shapeNamed = (resource: Resource, name: string): FieldShape | undefined =>
  resource.fields.find((field) => nameOf(field) === name)?.shape;

/**
 * Whether the key is short enough to go in a cursor, which every cursor holds
 * it in. A uuid and a whole number are, whatever they are. A key of text is
 * where the schema holds it to `CURSOR_TEXT_MAX`, and where the server
 * mints it, since what it mints is a uuid (`resolveKey`). Anything else is
 * as long as whoever creates a record makes it.
 *
 * That a long key is also a long address does not bound it. A key is
 * percent-encoded in its address at three characters a byte, and written in a
 * cursor at up to twelve a character: 1,400 control characters are an address
 * of about 4,200, which a server takes, and a cursor of about 16,900, which it
 * does not.
 */
const keyFitsCursor = (resource: Resource): boolean =>
  resource.key.type !== "string" ||
  resource.key.mintedBy === "server" ||
  fitsCursor(shapeNamed(resource, resource.key.name));

/**
 * Whether a list in this order is read on from a cursor: whether a page of it
 * says where the next starts (`next`), and `after` is taken.
 *
 * It is where every piece of text its place holds is held by the schema to
 * `CURSOR_TEXT_MAX` characters or fewer: the key, which a place holds in
 * every order (`keyFitsCursor`), and what it holds beside the key
 * (`placeFields`), which is the field a sort is by. A uuid, a number, a
 * date and a key the server mints are not text anybody chose the length of,
 * and always pass.
 *
 * So a resource whose key is text with no maximum length, or one over the
 * cap, has no cursor in any order, its own included. One whose key passes
 * has a cursor in its own order and under a sort by the key, and under every
 * other sort but one by text with no maximum or one over the cap.
 *
 * In an order with no cursor a page says no `next` whether or not records
 * follow it, `after` is refused (`CURSOR_MESSAGES.byOffset`), and the list
 * is read on by `offset`.
 *
 * Every generator's routes ask this one question (through `cursorOrders`),
 * so they offer a cursor for the same orders. A repository is not asked: it
 * reads on from a place in any order, since it is called by more than the
 * routes.
 */
export const readOnByCursor = (resource: Resource, sort: SortField | undefined): boolean =>
  keyFitsCursor(resource) &&
  placeFields(resource, sort).every(
    ({ name, kind }) => kind !== "text" || fitsCursor(shapeNamed(resource, name)),
  );

/**
 * Which of a list's orders are read on from a cursor, as the three cases a
 * generator writes differently:
 *
 * - `every`: all of them. Nothing is said of any order.
 * - `some`: the list's own, and the sorts in `byCursor`. Under a sort in
 *   `byOffset` there is none. Both in the order `sortFields` has them.
 * - `none`: not one, the list's own included. Nothing that writes or reads
 *   a cursor is generated, and `after` is refused whatever the order.
 */
export type CursorOrders =
  | Readonly<{ kind: "every" }>
  | Readonly<{ kind: "some"; byCursor: readonly SortField[]; byOffset: readonly SortField[] }>
  | Readonly<{ kind: "none" }>;

/**
 * Which orders this resource's list is read on from a cursor in:
 * `readOnByCursor`, asked of the list's own order and of every sort, as one
 * answer. Asked of a resource that has a list.
 *
 * The list's own order is not named in `some`, and need not be. Its place
 * holds the key and the stamps a record was made at, so it has a cursor
 * exactly where the key passes, and where the key does not no order has one:
 * the list's own order is without a cursor only in `none`.
 */
export const cursorOrders = (resource: Resource): CursorOrders => {
  const sorts = sortFields(resource);
  const byCursor = sorts.filter((sort) => readOnByCursor(resource, sort));

  return !readOnByCursor(resource, undefined)
    ? { kind: "none" }
    : byCursor.length === sorts.length
      ? { kind: "every" }
      : {
          kind: "some",
          byCursor,
          byOffset: sorts.filter((sort) => !readOnByCursor(resource, sort)),
        };
};

/**
 * What an end of a range is read as, and how a record is held to it. A kind
 * for each rule that has to be the same rule in a JavaScript array, a Rust
 * one and a Postgres `where`:
 *
 * - `integer`: a whole number, read as a filter reads one.
 * - `number`: a number that may have a fraction, by value. 0 and -0 are the
 *   same value.
 * - `date`: a day, by the calendar.
 * - `instant`: a point in time, to the millisecond, which is as fine as a
 *   record shows one and as a sort compares one.
 */
export type RangeKind = "integer" | "number" | "date" | "instant";

export type RangeField = Readonly<{
  /** The field a record is held to. */
  name: string;
  kind: RangeKind;
  /** The parameter that holds the least a record may hold: `total.from`. */
  from: string;
  /** The parameter that holds the most: `total.to`. */
  to: string;
}>;

const rangeKind = (shape: FieldShape): RangeKind | undefined => {
  // No `default` arm: a new kind of field has to say whether a list can be
  // narrowed to a range of it.
  switch (shape.kind) {
    case "number":
      return shape.integer ? "integer" : "number";
    case "date":
      return isInstant(shape) ? "instant" : "date";
    case "string":
      // Text has an order and no range here. "From b to d" is a question
      // about a collation, which a sort settles with one rule (by code
      // point) and nobody asks of a list in those words. It is also where a
      // secret would be, so there is no secret to leave out.
      return undefined;
    case "enum":
      // A choice is asked for by name. One among numbers has an order
      // (`sortKind`) and still no range: its values are the few the schema
      // lists, and a range of a few is a filter with more words.
      return undefined;
    case "boolean":
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return undefined;
  }
};

/**
 * The fields a list can be narrowed to a range of, each with the two
 * parameters that ask: every top-level field that is a whole number, a number
 * with a fraction, a day or a point in time. In schema order.
 *
 * Like `sortFields`, and unlike `filterFields`, this includes what the server
 * owns: "made since Monday" is the range most often asked for, and the stamp
 * it is asked of is the server's. Like both, every repository, every handler
 * and every description reads this one list, so a range the description
 * offers is one each of them answers, alike.
 *
 * Both ends are in the range. A record that holds nothing in the field is in
 * no range, whichever end was given: nothing is at least or at most a blank,
 * to a database or to anybody. A range whose least is above its most is not
 * an error. No value is both, so it is the range nothing is in.
 *
 * A parameter's name has to mean one thing. A schema may hold a property
 * called `total.from`, and where a list is narrowed by it, `?total.from=5` is
 * already the records that hold exactly 5 there. So a field has no range
 * where either of its two parameters is a name the list already reads: a
 * filter's (`filterFields`) or one of the list's own (`LIST_PARAMETERS`). The
 * older meaning stands and the range gives way, both ends of it: half a
 * range, with a least and no way to ask for a most, would be a surprise of
 * its own. Two ranges cannot ask for one name. Each is its field's name and a
 * suffix, and two fields have two names.
 *
 * A field named for a parameter the list reads for itself has no range, as
 * it has no filter: `limit.from` beside a `limit` that means something else
 * is a name nobody could be expected to read right.
 */
export const rangeFields = (
  resource: Pick<Resource, "fields" | "key" | "managed" | "operations">,
): readonly RangeField[] => {
  const taken = [...LIST_PARAMETERS, ...filterFields(resource).map(({ name }) => name)];

  return supports(resource, "list")
    ? resource.fields.flatMap((field): readonly RangeField[] => {
        const kind = rangeKind(field.shape);
        const name = nameOf(field);
        const from = `${name}${RANGE_FROM}`;
        const to = `${name}${RANGE_TO}`;

        return kind === undefined ||
          LIST_PARAMETERS.includes(name) ||
          taken.includes(from) ||
          taken.includes(to)
          ? []
          : [{ name, kind, from, to }];
      })
    : [];
};

export type ContainsField = Readonly<{
  /** The field whose text is looked in. */
  name: string;
  /** The parameter that holds the text looked for: `name.contains`. */
  parameter: string;
}>;

/**
 * Whether a field holds text somebody types, which is what "contains" is a
 * question about.
 */
const searchable = (shape: FieldShape): boolean =>
  // A uuid is a number spelled in hexadecimal, and a `uuid` column has no text
  // to look in. A secret is left out for the reason `filterKind` gives, and
  // more so: a list that says which records' secret holds `12` is a way to
  // guess one two characters at a time. A choice among options is asked for
  // by name (`filterFields`), and a date is asked for by a range, so neither
  // is a `string` here.
  shape.kind === "string" && shape.format !== "uuid" && shape.format !== "password";

/**
 * The fields a list can be narrowed to the records whose text in it contains
 * some text, each with the parameter that asks: the client's own top-level
 * fields that are text somebody types. Not a choice among options, a date,
 * a uuid or a secret. In schema order, as `filterFields` is.
 *
 * How a record is held to it is `CONTAINS`'s rule, and every repository,
 * every handler and every description reads this one list, so a parameter
 * the description offers is one each of them answers, alike.
 *
 * A parameter's name has to mean one thing, as `rangeFields` says of its
 * own: a field has no `.contains` where that name is already one the list
 * reads, a filter's (a field called `title.contains`), an end of a range or
 * one of the list's own. The older meaning stands. Nor has a field named for
 * a parameter the list reads for itself.
 */
export const containsFields = (
  resource: Pick<Resource, "fields" | "key" | "managed" | "operations">,
): readonly ContainsField[] => {
  const taken = [
    ...LIST_PARAMETERS,
    ...filterFields(resource).map(({ name }) => name),
    ...rangeFields(resource).flatMap(({ from, to }) => [from, to]),
  ];

  return supports(resource, "list")
    ? inputFields(resource).flatMap((field): readonly ContainsField[] => {
        const name = nameOf(field);
        const parameter = `${name}${CONTAINS}`;

        return !searchable(field.shape) ||
          LIST_PARAMETERS.includes(name) ||
          taken.includes(parameter)
          ? []
          : [{ name, parameter }];
      })
    : [];
};

/**
 * Whether anything narrows a resource's list: a value a field holds
 * (`filterFields`), a range of one (`rangeFields`) or text one contains
 * (`containsFields`). What every emitter asks before it declares what a list
 * is narrowed to, reads that out of a query or writes a `where`: a list that
 * only a range narrows is narrowed.
 *
 * A field with a `.contains` is always one with a filter too, today: both
 * are of the client's own text. It is asked all the same, so that a list
 * narrowed by nothing else would still be one that is narrowed.
 */
export const narrowsList = (resource: Resource): boolean =>
  filterFields(resource).length > 0 ||
  rangeFields(resource).length > 0 ||
  containsFields(resource).length > 0;

/** A field's own name: the last segment of its path. */
export const fieldName = nameOf;
