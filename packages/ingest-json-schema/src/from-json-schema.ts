import type {
  Bound,
  Constraint,
  Diagnostic,
  DiagnosticCode,
  EnumOption,
  FieldCaller,
  FieldMove,
  FieldUnique,
  FieldNode,
  FieldReference,
  FieldShape,
  FormIR,
  Outcome,
  StringFormat,
} from "@formationjs/core";
import {
  FIELD_CALLERS,
  INDEX_SEGMENT,
  INHERITED_NAMES,
  failed,
  flattenFields,
  hasErrors,
  hiddenCharacters,
  isAddressable,
  isCheckedFormat,
  labelFromName,
  ok,
  pascalCase,
  notNormalized,
  legible,
  patternRegExp,
  schemaTextDiagnostics,
} from "@formationjs/core";

import type { JsonRecord } from "./select.js";
import { CALLER, MOVES, OWN_KEYWORDS, REFERENCES, UNIQUE, keywordNames } from "./keyword-names.js";
import {
  isNullSchema,
  isRecord,
  own,
  pointerSegments,
  resolvePointer,
  selectSchema,
} from "./select.js";

/**
 * JSON Schema (2020-12, with the draft-04/07 and OpenAPI 3.0 spellings people
 * actually ship) → FormIR.
 *
 * JSON Schema is the ingest hub — Zod, TypeBox, Valibot and OpenAPI all reach
 * FormIR through here (docs/plan.md §4) — so this walk is where "what could
 * not be represented" has to be said out loud. Nothing here throws on an
 * unrepresentable node: it becomes an `unsupported` shape with a diagnostic,
 * because a field missing from a generated form is worse than a stub in it.
 */

export type JsonSchemaIngestOptions = Readonly<{
  /** A schema name (`components.schemas`, `$defs`, `definitions`) or a `#/…` pointer. */
  select?: string;
  /** Overrides the name derived from the schema. */
  name?: string;
  /** What a module exports the schema by: the schema's own name, ahead of its title. */
  exportedAs?: string;
  /**
   * Set where the schema is read as a resource and not as one form. What is
   * left off the end of a name differs (`recordName`).
   */
  record?: true;
  /** Stamped on diagnostics so a multi-file run says which file each came from. */
  source?: string;
}>;

type Context = Readonly<{
  root: unknown;
  path: readonly string[];
  /** `$ref` targets on the way down to here; meeting one again means recursion. */
  trail: readonly unknown[];
  source: string | undefined;
}>;

type Shaped = Readonly<{ shape: FieldShape; diagnostics: readonly Diagnostic[] }>;

/**
 * A statement of a keyword that was passed over where several were made into
 * one, because it is no value the keyword can have (`maxLength: -1`). Carried
 * so that it is still said, in the words used for one that stands alone.
 */
type Unread = Readonly<{ keyword: string; stated: unknown }>;

/** A schema with `$ref`, `allOf` and every spelling of "nullable" already resolved away. */
type Normalized =
  | Readonly<{
      kind: "schema";
      record: JsonRecord;
      nullable: boolean;
      trail: readonly unknown[];
      unread: readonly Unread[];
    }>
  | Readonly<{ kind: "unsupported"; reason: string; code: DiagnosticCode }>;

const diagnose = (
  context: Context,
  code: DiagnosticCode,
  message: string,
  severity: Diagnostic["severity"] = "warning",
): Diagnostic => ({
  severity,
  code,
  message,
  ...(context.path.length > 0 ? { path: context.path } : {}),
  ...(context.source === undefined ? {} : { source: context.source }),
});

/**
 * The codes a schema is refused whole for, where the rest only leave a field
 * out and say so.
 *
 * A keyword of formation's own that cannot mean what it says stops the run
 * wherever it is found (`keyword-names.ts`, `referenceOf`), and has to here
 * too, where it is found by joining what several schemas say (`conjoin`). As
 * a warning beside a field left out, a foreign key two schemas disagree
 * about would be a table generated without the column, and a run that
 * exits 0.
 */
const STOPPING: readonly DiagnosticCode[] = ["schema/keyword-unusable"];

const unsupported = (
  context: Context,
  reason: string,
  code: DiagnosticCode = "schema/unsupported-node",
): Shaped => ({
  shape: { kind: "unsupported", reason },
  diagnostics: [
    diagnose(
      context,
      code,
      `Not generated: ${reason}.`,
      STOPPING.includes(code) ? "error" : "warning",
    ),
  ],
});

const without = (record: JsonRecord, keys: readonly string[]): JsonRecord =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/**
 * Whether JavaScript reads a pattern, asked the way every generated validator
 * asks it. A document's pattern need not be one JavaScript takes: `(?i)^a` is
 * one in Python and Java, and plenty of documents are written out by services
 * in those.
 */
const compiles = (pattern: string): boolean => patternRegExp(pattern) !== undefined;

/**
 * The one property name an object written in JavaScript does not take as a
 * property. `{ __proto__: x }` gives the object a prototype and no such key,
 * quoted or not, and assigning to it on an object does the same. Every
 * generated module writes fields as the keys of an object somewhere (the
 * validator's shape, a form's first values, a row), so a field of this name
 * would be validated by nothing and carried by nothing, in silence.
 */
const PROTOTYPE_KEY = "__proto__";

/**
 * A property name whose rules a field keeps: one a dotted path can hold, and
 * not one JavaScript gives every object already. `fieldOf` reads any other as
 * a field of any value, unchecked, so whatever must be told apart by the
 * value under a name (a union's discriminator) asks this, not
 * `isAddressable` alone: a validator told to choose by "toString" threw at
 * the first value it was given.
 */
const keepsRules = (name: string): boolean =>
  isAddressable(name) && name !== PROTOTYPE_KEY && !INHERITED_NAMES.includes(name);

const constraint = <T>(value: T | undefined): Constraint<T> | undefined =>
  value === undefined ? undefined : { value };

/**
 * As many characters of a schema's own text as a reason or a message quotes.
 *
 * A reason is words for a person, written into a diagnostic and, for a
 * field that could not be read, into a comment in every file generated for
 * it. What it quotes is the schema's: a `type`, a `$ref`, a `format`, a
 * keyword's value. Quoted whole, a `type` of twenty thousand zero-width
 * spaces was a message of twenty thousand characters and sixteen comment
 * lines of that length each.
 *
 * More than other quoted text gets (`legible` shows sixty of a name), and on
 * purpose. What is quoted here is very often a `$ref`, which is a URL, and
 * a URL of a hundred characters is an ordinary one: cut at sixty, the part
 * that says which definition was meant is the part that went, and the
 * comment generated for a schema with nothing wrong in it would have
 * changed.
 */
const MOST_CITED = 200;

/**
 * A piece of the schema's text as a reason or a message quotes it: what
 * cannot be seen in it shown as its number, on one line, and bounded.
 */
const cited = (text: string): string => legible(text, MOST_CITED);

/**
 * A keyword's value as a message shows it. A number is spelled by `String`:
 * `JSON.stringify` writes `null` for one too large to be a double (`1e999`),
 * and a message that called the value null would name something the document
 * does not say.
 */
const shown = (value: unknown): string =>
  typeof value === "number" ? String(value) : cited(JSON.stringify(value) ?? String(value));

/** A keyword's value as the IR carries it, with what had to be said about reading it. */
type Read<T> = Readonly<{ value: T | undefined; diagnostics: readonly Diagnostic[] }>;

/**
 * A length or a count (`minLength`, `maxLength`, `minItems`, `maxItems`), which
 * JSON Schema says is a whole number, zero or more.
 *
 * A document can say otherwise and still parse: `minLength: 2.5`, `maxLength:
 * -1`, `maxItems: 1e21`. Carried on, each is written into everything
 * generated as it stands. A Rust reader holds a count as a `usize` and does
 * not compile with `2.5` in one; a validator is told `.max(-1)` and refuses
 * every value; a table gets `check (char_length(…) <= -1)` and refuses every
 * row. None of those is the rule the author meant, and no rule can be
 * guessed for them, so the keyword is dropped and said to be. A warning and
 * not a refusal of the field, as for a pattern that is not one: the rest of
 * what the schema says of it still holds.
 *
 * The upper end is the largest whole number a double holds exactly. Past it
 * the number written into generated source is not the number in the
 * document.
 */
const isCount = (stated: unknown): stated is number =>
  typeof stated === "number" && Number.isSafeInteger(stated) && stated >= 0;

const notACount = (keyword: string, stated: unknown, context: Context): Diagnostic =>
  diagnose(
    context,
    "schema/dialect-approximated",
    `The ${keyword} of ${shown(stated)} is not a count (a whole number from 0 to ${Number.MAX_SAFE_INTEGER}), so nothing generated checks it. Write it as one, or check it in code of your own.`,
  );

const countOf = (record: JsonRecord, keyword: string, context: Context): Read<number> => {
  const stated = own(record, keyword);

  return stated === undefined
    ? { value: undefined, diagnostics: [] }
    : isCount(stated)
      ? { value: stated, diagnostics: [] }
      : { value: undefined, diagnostics: [notACount(keyword, stated, context)] };
};

/** A number's limit as a schema can state one: any number that is one, infinity not being. */
const isLimit = (stated: unknown): stated is number => finite(stated) !== undefined;

const notALimit = (keyword: string, stated: unknown, context: Context): Diagnostic =>
  diagnose(
    context,
    "schema/dialect-approximated",
    `The ${keyword} of ${shown(stated)} is not a number a bound can be, so nothing generated checks it. Write it as one, or check it in code of your own.`,
  );

/**
 * The keywords that measure a value against a number, each with what it
 * measures, which numbers it can be, which of two is the tighter, and what is
 * said of a statement that is none of them.
 *
 * One table, because three places need the same answers: reading the keyword
 * off a schema, making one statement of several, and saying of a statement
 * that was passed over what would have been said had it stood alone.
 */
type MeasureKeyword =
  | "minLength"
  | "maxLength"
  | "minItems"
  | "maxItems"
  | "minimum"
  | "maximum"
  | "exclusiveMinimum"
  | "exclusiveMaximum";

type Measure = Readonly<{
  /** The kind of value the keyword is a rule about, and says nothing of any other. */
  of: "string" | "array" | "number";
  usable: (stated: unknown) => stated is number;
  /** Of two bounds a value must be within, the one that is within the other. */
  tighter: (...values: readonly number[]) => number;
  unusable: (keyword: string, stated: unknown, context: Context) => Diagnostic;
}>;

// Exhaustive on purpose: a keyword added to the type has to say all four
// here, or fail to compile.
const MEASURES: Readonly<Record<MeasureKeyword, Measure>> = {
  minLength: { of: "string", usable: isCount, tighter: Math.max, unusable: notACount },
  maxLength: { of: "string", usable: isCount, tighter: Math.min, unusable: notACount },
  minItems: { of: "array", usable: isCount, tighter: Math.max, unusable: notACount },
  maxItems: { of: "array", usable: isCount, tighter: Math.min, unusable: notACount },
  minimum: { of: "number", usable: isLimit, tighter: Math.max, unusable: notALimit },
  maximum: { of: "number", usable: isLimit, tighter: Math.min, unusable: notALimit },
  exclusiveMinimum: { of: "number", usable: isLimit, tighter: Math.max, unusable: notALimit },
  exclusiveMaximum: { of: "number", usable: isLimit, tighter: Math.min, unusable: notALimit },
};

const MEASURE_KEYWORDS = Object.keys(MEASURES) as readonly MeasureKeyword[];

/**
 * What is said of the statements passed over where several were made one,
 * for a value of this kind. A keyword that is no rule about the kind says
 * nothing, as it says nothing standing alone: `maxLength: -1` on a number is
 * not read at all.
 */
const unreadSaid = (
  unread: readonly Unread[],
  kind: FieldShape["kind"],
  context: Context,
): readonly Diagnostic[] =>
  unread.flatMap(({ keyword, stated }) => {
    const measure = own(MEASURES, keyword) as Measure | undefined;

    return measure === undefined || measure.of !== kind
      ? []
      : [measure.unusable(keyword, stated, context)];
  });

// `exactOptionalPropertyTypes` forbids writing `key: undefined`, so optional
// properties are spread in only when they exist.
const optional = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

/**
 * The examples a schema gives of itself: JSON Schema's `examples` (a list),
 * or the single `example` an OpenAPI 3.0 document writes instead. Carried as
 * written. Whether one of them is a value the schema's own rules allow is for
 * whoever uses it to ask, with the whole field in hand.
 */
const examplesOf = (record: JsonRecord): readonly unknown[] | undefined => {
  const listed = own(record, "examples");
  const single = own(record, "example");

  return Array.isArray(listed) && listed.length > 0
    ? listed
    : single === undefined
      ? undefined
      : [single];
};

// ---- Normalization ----------------------------------------------------------

const looksLikeObject = (record: JsonRecord): boolean =>
  own(record, "type") === "object" || isRecord(own(record, "properties"));

const requiredOf = (record: JsonRecord): readonly string[] => {
  const required = own(record, "required");

  return Array.isArray(required)
    ? required.filter((name): name is string => typeof name === "string")
    : [];
};

// ---- Several statements about one value ---------------------------------------
//
// The branches of an `allOf`, and the keywords written beside an `allOf`, a
// `$ref` or an "or null", all apply to one value at once: JSON Schema holds
// the value to every one of them. They are made into one record here, and the
// rule for doing it is that nothing stated here is lost (what of a base's
// reaches here at all is decided before, by `rulesOf`). A keyword stated in one
// place is kept. Stated in several, the same way, it is kept once. Stated in
// several, differently, it is joined by the rule its `JOINERS` entry gives, and
// where no one statement says all of them the schema is refused, by name, with
// the keyword in the reason.
//
// What this replaced was one record spread over another, under which a later
// `properties` replaced an earlier one whole. That is the shape .NET's
// generators write for inheritance (`Dog: { allOf: [{ $ref: Animal }],
// properties: { breed } }`), and it came out as a Dog with a breed and nothing
// an Animal has, its `required` gone too, with no word said.

// The joins below are written to cost in proportion to what they join where
// a document can be large: in the names of a type's properties and of its
// `required` list, in the options of an `enum`, and in the schemas one
// `allOf` names. A type of five thousand properties extended by ten more is
// an ordinary document (a generated API description), and joined by asking
// each name of each list of names it took two seconds where reading it takes
// twenty milliseconds, and forty seconds at twenty thousand. So a name is
// looked up as an own key, a list is searched through a set built of it
// once, and whether the statements of a keyword all say the same is asked of
// each against the first (`alike`).
//
// Two things are still compared each with every other: the statements of one
// property (`inTurn`), and the records and lists among the values `distinct`
// is given. Both grow with how many places state one thing, each differently,
// and not with the size of any type: two hundred branches that each state the
// same two hundred properties another way took half a second here.

const has = (record: JsonRecord, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

/**
 * The mark of a schema that is several statements of one property (see
 * `inTurn`), and the key its statements are kept under.
 *
 * A symbol, because no document can hold one: a keyword of any spelling could
 * be a document's own. Nothing that lists a record's keywords sees it, so the
 * two places that would take such a schema for an empty one ask for it first:
 * `same`, and `normalize`.
 */
const RESTATED = Symbol("one property, stated in several places");

const statementsOf = (schema: unknown): readonly unknown[] | undefined => {
  const statements: unknown = isRecord(schema) ? Reflect.get(schema, RESTATED) : undefined;

  return Array.isArray(statements) ? (statements as readonly unknown[]) : undefined;
};

/** Whether two values a document holds are the same value, whatever order their keys are in. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, index) => same(entry, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;

  const [first, second] = [statementsOf(a), statementsOf(b)];

  return first !== undefined || second !== undefined
    ? first !== undefined && second !== undefined && same(first, second)
    : Object.keys(a).length === Object.keys(b).length &&
        Object.keys(a).every((key) => has(b, key) && same(own(a, key), own(b, key)));
};

const isPlain = (value: unknown): boolean => typeof value !== "object" || value === null;

/**
 * The values of a list, each once, in the order they first come.
 *
 * Text, numbers, booleans and null are found again through a set, which is
 * what keeps a `required` list of twenty thousand names from being compared
 * name against name. A list or a record has no such key and is compared with
 * the others of its kind, of which a keyword has a handful. The accumulator
 * is this function's own and is written to in place: copied at each step it
 * would be the same square over again.
 */
const distinct = (values: readonly unknown[]): readonly unknown[] =>
  values.reduce<Readonly<{ plain: Set<unknown>; kept: unknown[]; built: unknown[] }>>(
    (held, value) => {
      const met = isPlain(value)
        ? held.plain.has(value)
        : held.built.some((other) => same(other, value));

      if (met) return held;

      if (isPlain(value)) held.plain.add(value);
      else held.built.push(value);
      held.kept.push(value);

      return held;
    },
    { plain: new Set<unknown>(), kept: [], built: [] },
  ).kept;

/**
 * Whether every statement of a keyword says the same, which is all `conjoin`
 * has to know of most keywords, and is one comparison a statement.
 *
 * It used to be asked by counting the `distinct` ones, which compares each
 * record with every other that differs from it: the `properties` of six
 * thousand schemas named in one `allOf`, no two alike, were eighteen million
 * comparisons before the first of them was joined.
 */
const alike = (stated: readonly unknown[]): boolean =>
  stated.every((value) => same(value, stated[0]));

/**
 * One statement that says what several did, with the statements it had to
 * pass over to say it, or `apart` where there is no such statement.
 */
type Joined =
  | Readonly<{ kind: "one"; value: unknown; unread: readonly unknown[] }>
  | Readonly<{ kind: "apart" }>;

/** Given every statement of one keyword, in the order they apply, the site's last. */
type Joiner = (stated: readonly unknown[]) => Joined;

const one = (value: unknown, unread: readonly unknown[] = []): Joined => ({
  kind: "one",
  value,
  unread,
});

const APART: Joined = { kind: "apart" };

/**
 * Text held to several patterns, as one that asks each from the start of it:
 * what Zod writes for `z.email().regex(…)`, which used to cost the field its
 * control and its every rule. Not where a pattern refers to a group by its
 * number or name, which is another group once it follows others.
 */
const everyPattern: Joiner = (stated) => {
  const patterns = distinct(stated);
  const joined = `^${patterns.map((pattern) => `(?=[\\s\\S]*?(?:${String(pattern)}))`).join("")}`;
  const joins = patterns.every(
    (pattern) =>
      typeof pattern === "string" && compiles(pattern) && !/\\[1-9]|\\k<|\(\?<[^=!]/.test(pattern),
  );

  return joins && compiles(joined) ? one(joined) : APART;
};

const latest: Joiner = (stated) => one(stated[stated.length - 1]);

/**
 * The statements made of one schema in several places (a property a base
 * states and a type derived from it states again, the `items` of two
 * branches), kept as they are and in the order they were made, for
 * `restated` to read when the schema is.
 *
 * Kept, and not written out as a schema of their own. They used to be:
 * `{ ...last, allOf: [...earlier] }`, on the reasoning that the last
 * statement is the place of use. That reads wrongly as soon as the last is a
 * `$ref`: a `$ref` with an `allOf` beside it is several schemas, of which
 * none is the use, and a derived type that named its identifier's type again
 * to describe it (`id: { $ref: Id, description }` over a base's `id: { $ref:
 * Id }`) got back an identifier without its `readOnly` or its default. No
 * spelling a document has says "these in turn", so none is used.
 *
 * A statement that is itself several is taken apart, so the order is one
 * order. One made twice is kept where it was made last: the last statement is
 * the one that matters most to `restated`, and has to stay last.
 *
 * The first statement's own statements are already each made once, having
 * come from here, so only what is added is compared with them. Compared all
 * over again at each level, a property restated at every level of a deep
 * type would cost the cube of the depth.
 */
const inTurn = (statements: readonly unknown[]): unknown => {
  const [first = [], ...rest] = statements.map(
    (statement) => statementsOf(statement) ?? [statement],
  );
  const each = rest
    .flat()
    .reduce<readonly unknown[]>(
      (kept, statement) => [...kept.filter((earlier) => !same(earlier, statement)), statement],
      first,
    );

  return each.length === 1 ? each[0] : { [RESTATED]: each };
};

/**
 * `properties`, by name. A property stated in one place is carried as it is.
 * One stated in several is carried as its statements in turn (see `inTurn`),
 * and they are made one when the property is read: a nested object gains the
 * properties of each, a text keeps the bounds of each, and one whose
 * statements cannot be joined is refused there, under its own name, with the
 * properties beside it still read.
 *
 * `Object.fromEntries` and not `Object.assign` or a write by key: either of
 * those, met with a property called `__proto__`, sets the new object's
 * prototype and keeps no such property, and the property would be gone
 * before the place that refuses it by name ever saw it.
 */
const byName: Joiner = (stated) => {
  if (!stated.every(isRecord)) return APART;

  // Each name's statements, gathered in one pass over the properties, in a
  // map that is this function's own. Asked name by name of each statement,
  // a type of some thousands of properties was most of the time it took to
  // read the document.
  const gathered = stated
    .flatMap((properties) => Object.entries(properties))
    .reduce<Map<string, unknown[]>>((held, [name, schema]) => {
      const statements = held.get(name);

      if (statements === undefined) held.set(name, [schema]);
      else statements.push(schema);

      return held;
    }, new Map<string, unknown[]>());

  return one(
    Object.fromEntries(
      [...gathered].map(([name, statements]) => [
        name,
        statements.length === 1 ? statements[0] : inTurn(statements),
      ]),
    ),
  );
};

/**
 * A list each statement adds to: the names `required` lists, the branches of
 * an `allOf`. A statement that is no list adds nothing and takes nothing
 * away: `required: true` on a property is how drafts before the fourth said
 * it, and beside a base that lists its own it used to refuse the whole type.
 */
const everyEntry: Joiner = (stated) => {
  const lists = stated.filter((list): list is readonly unknown[] => Array.isArray(list));

  return lists.length === 0 ? latest(stated) : one(distinct(lists.flat()));
};

/** `items` twice is each item held to both. Not for a tuple's list. */
const everyItem: Joiner = (stated) => (stated.every(isRecord) ? one(inTurn(stated)) : APART);

/**
 * A bound stated twice is the tighter of the two: a value within both is
 * within that one.
 *
 * Of the statements that are bounds. One that is not (`maxLength: -1`,
 * `maximum: "10"`) is passed over and handed back to be said, as it is
 * dropped and said when it stands alone. Compared with the rest it would
 * either win, and the bound that could be kept went with it, or make the two
 * a clash and refuse a field over a keyword that alone only warns.
 */
const tightest =
  ({ usable, tighter }: Measure): Joiner =>
  (stated) => {
    const bounds = stated.filter(usable);

    return bounds.length === 0
      ? latest(stated)
      : one(tighter(...bounds), distinct(stated.filter((value) => !usable(value))));
  };

const typesOf = (value: unknown): readonly string[] | undefined =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value) && value.every((entry): entry is string => typeof entry === "string")
      ? value
      : undefined;

// A whole number is a number, so `integer` beside `number` is `integer`.
const typesOfBoth = (a: readonly string[], b: readonly string[]): readonly string[] => [
  ...a.filter((type) => b.includes(type) || (type === "integer" && b.includes("number"))),
  ...b.filter((type) => type === "integer" && a.includes("number") && !a.includes("integer")),
];

/**
 * `type` twice is the types both allow. None in common is a schema no value
 * satisfies, and is refused rather than read as either.
 */
const sharedTypes: Joiner = (stated) => {
  const lists = stated.flatMap((value) => {
    const types = typesOf(value);

    return types === undefined ? [] : [types];
  });
  const shared = lists.slice(1).reduce(typesOfBoth, lists[0] ?? []);

  return lists.length < stated.length || shared.length === 0
    ? APART
    : one(shared.length === 1 ? shared[0] : shared);
};

/** `enum` twice is the options every list has. None is left to `enumShape` to refuse, by name. */
const sharedOptions: Joiner = (stated) => {
  const lists = stated.filter((list): list is readonly unknown[] => Array.isArray(list));
  // Each later list as a set of its plain options, built once, and the few
  // that are lists or records beside it.
  const rest = lists.slice(1).map((list) => ({
    plain: new Set(list.filter(isPlain)),
    built: list.filter((option) => !isPlain(option)),
  }));

  return lists.length < stated.length
    ? APART
    : one(
        (lists[0] ?? []).filter((option) =>
          rest.every(({ plain, built }) =>
            isPlain(option) ? plain.has(option) : built.some((other) => same(other, option)),
          ),
        ),
      );
};

const apart: Joiner = () => APART;

/**
 * What a `format` holds a value to, if anything: a day, an instant, a file,
 * or text of a format the generated validator checks. `undefined` for the
 * rest, which is most of them: `int64` and `double` size a number in a
 * language that has sizes, `password` and `textarea` pick a control, and a
 * word this reader has never met is carried as a note.
 */
const heldByFormat = (format: unknown): string | undefined => {
  if (typeof format !== "string") return undefined;
  if (format === "date" || format === "date-time") return format;
  if (format === "binary" || format === "byte") return "file";

  const known = own(FORMATS, format) as StringFormat | undefined;

  return known !== undefined && isCheckedFormat(known) ? known : undefined;
};

/**
 * `format` twice. Two that each hold a value to something, and not the same
 * thing, are a rule no value meets (no text is both a date and an email
 * address), and are refused. Anything else is one rule at most and notes
 * beside it: `int32` on a type and `int64` where it is used was refused as if
 * the two were rules. The rule is kept where there is one, and otherwise the
 * last note.
 *
 * These are the statements of the schemas a schema is made of. One the place
 * of use makes itself, of a format a value is held to, is not weighed against
 * them here: `together` takes it as the answer and leaves theirs out.
 */
const sharedFormat: Joiner = (stated) => {
  const holding = stated.filter((format) => heldByFormat(format) !== undefined);

  return new Set(holding.map(heldByFormat)).size > 1
    ? APART
    : latest(holding.length === 0 ? stated : holding);
};

/**
 * How each keyword this reader holds a value to is joined when it is stated
 * more than once, differently.
 *
 * `apart` is for a rule with no one statement of two: two patterns are not a
 * pattern. Choosing one of them is what this section exists to stop, so the
 * schema is refused instead.
 *
 * A keyword with no entry is one nothing here reads as a rule: a description,
 * a default, an example, a vendor's extension, or a rule this reader does not
 * carry at all. For those the statement made last is kept, and last is the
 * place the schema was used: what is written beside a `$ref` describes this
 * use of it.
 *
 * Formation's own keywords are each `apart`, every one of them
 * (`OWN_KEYWORDS`, so one added later is joined this way without being
 * remembered here). Each says one thing of a field: the one resource its
 * value is the key of, the one way a date is held. Stated in one place and
 * not in the others it is kept; stated the same way in several it is that;
 * and two statements that differ cannot both be so. Having no entry, the
 * later of them used to be kept, and `$ref: CustomerId` with
 * `x-formation-references: "Supplier"` beside it was a foreign key to the
 * suppliers with nothing said. They are refused as an error and not as a
 * field left out: see `STOPPING`.
 *
 * An entry here also makes the keyword one a schema gives where it is one of
 * several a value is held to (`isRuleKeyword`). That is the other half of
 * the same fault: `allOf: [{ $ref: CustomerId }, { $ref: NonEmpty }]` took
 * the rules of each and nothing that describes them, the reference was
 * counted with the descriptions, and the foreign key was gone in silence.
 */
const JOINERS: Readonly<Record<string, Joiner>> = {
  ...Object.fromEntries(OWN_KEYWORDS.map((keyword) => [keyword, apart])),
  properties: byName,
  required: everyEntry,
  allOf: everyEntry,
  items: everyItem,
  type: sharedTypes,
  enum: sharedOptions,
  ...Object.fromEntries(MEASURE_KEYWORDS.map((keyword) => [keyword, tightest(MEASURES[keyword])])),
  const: apart,
  pattern: everyPattern,
  format: sharedFormat,
  multipleOf: apart,
  prefixItems: apart,
  oneOf: apart,
  anyOf: apart,
};

// `own`, so that a keyword spelled `constructor` finds no joiner and not the
// function every object inherits under that name.
const joinerOf = (keyword: string): Joiner =>
  (own(JOINERS, keyword) as Joiner | undefined) ?? latest;

/**
 * Draft-04's exclusive bound (`minimum: 5, exclusiveMinimum: true`) in the
 * spelling every later draft uses (`exclusiveMinimum: 5`), so that two
 * statements are compared in one spelling. Left as it was, the flag of one
 * statement would be read beside the number of another: `minimum: 2,
 * exclusiveMinimum: true` with `minimum: 5` is "at least 5", and joined
 * keyword by keyword it came out "more than 5".
 *
 * `false` says nothing and is dropped rather than carried into a comparison.
 * So is `true` with no bound beside it, here: what it says is said of a bound
 * stated somewhere else, and `flagged` says it once the bounds are joined.
 */
const strictBound = (record: JsonRecord, { limit, flag }: Edge): JsonRecord => {
  const exclusive = own(record, flag);
  const value = finite(own(record, limit));

  return typeof exclusive !== "boolean"
    ? record
    : exclusive && value !== undefined
      ? { ...without(record, [limit, flag]), [flag]: value }
      : without(record, [flag]);
};

/** One end of a number's range: its two keywords, and which of two bounds at that end is the tighter. */
type Edge = Readonly<{
  limit: "minimum" | "maximum";
  flag: "exclusiveMinimum" | "exclusiveMaximum";
  tighter: (a: number, b: number) => boolean;
}>;

const EDGES: readonly Edge[] = [
  { limit: "minimum", flag: "exclusiveMinimum", tighter: (a, b) => a > b },
  { limit: "maximum", flag: "exclusiveMaximum", tighter: (a, b) => a < b },
];

const inOneSpelling = (record: JsonRecord): JsonRecord =>
  EDGES.reduce((spelled, edge) => strictBound(spelled, edge), record);

/** Whether a statement makes a bound exclusive without stating the bound: draft-04's flag, alone. */
const flagsOnly = (record: JsonRecord, { limit, flag }: Edge): boolean =>
  own(record, flag) === true && finite(own(record, limit)) === undefined;

/**
 * A joined record with draft-04's flag applied to the bound the value ended
 * up with, where some statement made the flag and not the bound.
 *
 * `{ $ref: N, exclusiveMinimum: true }` over `N: { minimum: 0 }` is how a
 * draft-04 document says "an N, and more than its least". The flag has no
 * number of its own to be spelled with, so it was dropped, and "more than 0"
 * was read as "at least 0" with nothing said. It is a statement about the
 * bound, whichever statement gave the bound, so it is applied to the one the
 * join arrived at. A bound that is already exclusive and tighter is the bound,
 * and is left alone.
 *
 * Where the join arrived at no bound at all, the flag is left standing as it
 * was written, alone. Read where it stands it says nothing, as it does in a
 * schema that states it so. But this record may be joined again, with a
 * bound stated further out (`allOf: [{ $ref: N, exclusiveMinimum: true }],
 * minimum: 5`), and is then a statement of the flag like the one it came
 * from.
 */
const flagged = (record: JsonRecord, { limit, flag, tighter }: Edge): JsonRecord => {
  const inclusive = finite(own(record, limit));
  const exclusive = finite(own(record, flag));

  return inclusive === undefined
    ? exclusive === undefined
      ? { ...record, [flag]: true }
      : record
    : exclusive !== undefined && tighter(exclusive, inclusive)
      ? record
      : { ...without(record, [limit, flag]), [flag]: inclusive };
};

// `x-enumNames` labels an `enum` by position. Once two lists have been cut
// down to what they share, the positions are no longer the ones the labels
// were written against, and a label on the wrong option is worse than one
// derived from the value.
const POSITIONAL_LABELS: readonly string[] = ["x-enumNames", "enumNames"];

/**
 * The rules nothing generated keeps (`UNKEPT`), where one is stated more than
 * once: the statement that makes a rule, the last of them where several do.
 *
 * Not the last statement whatever it says. `uniqueItems: true` on a type and
 * `uniqueItems: false` where it is used is a list held to the first, and the
 * second, kept as the later, took with it the one warning that the rule is
 * the author's to keep. An `if` goes with the `then` and `else` written
 * beside it, which are what make it a rule.
 */
const rulesStillStated = (records: readonly JsonRecord[]): JsonRecord =>
  Object.fromEntries(
    UNKEPT_KEYWORDS.flatMap((keyword) => {
      const stating = records.findLast((record) =>
        UNKEPT[keyword].states(own(record, keyword), record),
      );

      return stating === undefined
        ? []
        : [keyword, ...(keyword === "if" ? ["then", "else"] : [])].flatMap((kept) =>
            has(stating, kept) ? [[kept, own(stating, kept)]] : [],
          );
    }),
  );

type Conjoined =
  | Readonly<{ kind: "joined"; record: JsonRecord; unread: readonly Unread[] }>
  | Readonly<{ kind: "apart"; reason: string; code: DiagnosticCode }>;

const conjoin = (records: readonly JsonRecord[]): Conjoined => {
  const spelled = records.map(inOneSpelling);
  const statedAs = (keyword: string): readonly unknown[] =>
    spelled.flatMap((record) => (has(record, keyword) ? [own(record, keyword)] : []));
  const keywords = [...new Set(spelled.flatMap((record) => Object.keys(record)))];
  const joined = keywords.map((keyword) => {
    const stated = statedAs(keyword);

    return {
      keyword,
      stated,
      result: alike(stated) ? one(stated[0]) : joinerOf(keyword)(stated),
    };
  });
  const clash = joined.find((entry) => entry.result.kind === "apart");

  if (clash !== undefined) {
    // Only values short enough to read in a sentence are quoted: two `oneOf`
    // lists would be a page.
    const differing = distinct(clash.stated);
    const plain = differing.every((value) => typeof value !== "object" || value === null);
    // A keyword of formation's own is no rule a value is held to, and what
    // is wrong is said in its own words, under the code such a keyword is
    // refused by everywhere else: see `JOINERS`.
    const ours = OWN_KEYWORDS.includes(clash.keyword);

    return {
      kind: "apart",
      reason: `the schema states "${clash.keyword}" for it more than once, differently${plain ? ` (${cited(differing.map(shown).join(" and "))})` : ""}, and ${
        ours
          ? "a keyword of formation's own says one thing of a field. State it once, or the same way in each place"
          : `no one rule holds a value to ${differing.length === 2 ? "both" : "all of them"}`
      }`,
      code: ours ? "schema/keyword-unusable" : "schema/unsupported-node",
    };
  }

  const narrowed = !alike(statedAs("enum"));
  const record: JsonRecord = {
    ...Object.fromEntries(
      joined.flatMap((entry) =>
        entry.result.kind === "one" && !(narrowed && POSITIONAL_LABELS.includes(entry.keyword))
          ? [[entry.keyword, entry.result.value]]
          : [],
      ),
    ),
    ...rulesStillStated(spelled),
  };

  return {
    kind: "joined",
    record: EDGES.filter((edge) => records.some((stated) => flagsOnly(stated, edge))).reduce(
      flagged,
      record,
    ),
    unread: joined.flatMap((entry) =>
      entry.result.kind === "one"
        ? entry.result.unread.map((stated) => ({ keyword: entry.keyword, stated }))
        : [],
    ),
  };
};

type Resolved = Extract<Normalized, { kind: "schema" }>;

// ---- What a schema takes from the ones it is made of ----------------------------
//
// A schema that names another does one of two things with it, and JSON Schema
// has one spelling for both. It may use it: `allOf: [{ $ref: Status }]` with a
// description beside it is a Status, described for this field, and with a
// `maxLength` beside it is still one, held to one rule more. Or it may be
// derived from it: `Dog: allOf: [{ $ref: Animal }, { properties: … }]` is a
// new type that is held to every rule an Animal is. What tells them apart is
// in `derivesObject`, and several schemas at once are always the second.
//
// A use is the thing it names, so everything said of that thing is said of
// the use, and what is written beside it is said last. A derived type is not
// its base. It is held to the base's rules about the value, and that is all
// it takes: the base's `title` is the base's name, and its `description`,
// `example` and `default` describe an Animal. Taken along, they labelled a
// Dog "Animal", warned that Dog's example (it had none) broke Dog's rules,
// and named a schema with no title of its own after the type it extends.
//
// `readOnly: true` is the one thing said of a base that is not left with it
// (see `givenBy`): it is not a description, it is who may write the value.

// `then` and `else` are an `if`'s; the labels are an `enum`'s, by position.
// Formation's own keywords used to be listed here, the two a date is held by
// and not the one that names a record, which was the fault: each has a
// joiner now, and is a rule keyword by that (`JOINERS`).
const RULE_COMPANIONS: readonly string[] = ["then", "else", ...POSITIONAL_LABELS];

/**
 * The keywords that hold a value to something, which are what a derived type
 * takes from its base: every keyword two statements of are joined by a rule
 * (`JOINERS`), the rules nothing generated keeps (still rules, and still
 * said), and the few that only mean anything beside one of those.
 */
const isRuleKeyword = (keyword: string): boolean =>
  own(JOINERS, keyword) !== undefined ||
  (UNKEPT_KEYWORDS as readonly string[]).includes(keyword) ||
  RULE_COMPANIONS.includes(keyword);

const ALTERNATIVES: readonly string[] = ["oneOf", "anyOf"];

/**
 * The mark, in a trail, of the reading having gone inside a schema: to one of
 * its properties, its items, or one of its alternatives.
 *
 * What follows the last of them is the schemas the place being read is: the
 * type it names, and each type that one names in turn. What comes before is
 * what the place is inside of. Both are on the trail, because a `$ref` back
 * to either is a recursion. Only the first are what `listsItsOwnSubtypes`
 * asks after: a list that names the type a place is *in* is no list of what
 * the place is, it is a recursive structure, and that is refused where the
 * alternative is read.
 *
 * A symbol, so that no schema in a document can be taken for it.
 */
const WITHIN = Symbol("inside the schema before");

const inside = (trail: readonly unknown[]): readonly unknown[] => [...trail, WITHIN];

const readHere = (trail: readonly unknown[]): readonly unknown[] =>
  trail.slice(trail.lastIndexOf(WITHIN) + 1);

/** Whether a schema's list of alternatives names a type that the place being read is, or is derived from. */
const listsItsOwnSubtypes = (
  alternatives: unknown,
  root: unknown,
  trail: readonly unknown[],
): boolean => {
  // Asked of every schema that is used, most of which list no alternatives:
  // the trail is cut only for one that does.
  const here = Array.isArray(alternatives) ? readHere(trail) : [];

  return (
    Array.isArray(alternatives) &&
    alternatives.some((alternative: unknown) => {
      const reference = isRecord(alternative) ? own(alternative, "$ref") : undefined;
      const target =
        typeof reference === "string" && reference.startsWith("#")
          ? resolvePointer(root, reference)
          : undefined;

      return target !== undefined && here.includes(target);
    })
  );
};

/**
 * What a base holds a type derived from it to: its rules, and nothing that
 * describes the base itself.
 *
 * A base's own `oneOf` or `anyOf` is left behind where it lists the type
 * being read. That is how swagger-core and springdoc write inheritance: `Pet`
 * lists `oneOf: [Cat, Dog]` and `Cat` is `allOf: [Pet, …]`. Held to as a
 * rule, it says a Cat must be a Cat or a Dog, which a Cat is by being read at
 * all, and reading it means reading Cat inside Cat: the reference is cut off
 * as recursive and the whole type was refused. So it is not a rule about a
 * Cat. It is the base's list of what derives from it, and describes the base.
 * A `discriminator` is the same list's index, and goes with it. A list of
 * alternatives that names nothing being read is a rule like any other, and
 * stays.
 */
const rulesOf = (record: JsonRecord, root: unknown, trail: readonly unknown[]): JsonRecord => {
  const kept = ALTERNATIVES.filter(
    (keyword) =>
      Array.isArray(own(record, keyword)) &&
      !listsItsOwnSubtypes(own(record, keyword), root, trail),
  );

  return Object.fromEntries(
    Object.entries(record).filter(([keyword]) =>
      ALTERNATIVES.includes(keyword)
        ? kept.includes(keyword)
        : keyword === "discriminator"
          ? kept.length > 0
          : isRuleKeyword(keyword),
    ),
  );
};

/**
 * A schema that is used whole, without its list of its own subtypes where
 * that list names the type using it.
 *
 * `Cat: allOf: [{ $ref: Pet }, { type: "object" }]` adds nothing to a Pet,
 * so it is a use of Pet and is handed all a Pet says. Handed Pet's `oneOf:
 * [Cat, Dog]` with the rest, a field typed as a Cat was a choice between a
 * Cat and a Dog, read Cat inside Cat, and was refused as unresolvable. The
 * list is no more a rule about this Cat than about one that adds a property
 * (see `rulesOf`), and is left behind for the same reason, with the
 * `discriminator` that indexes it.
 */
const asUsed = (record: JsonRecord, root: unknown, trail: readonly unknown[]): JsonRecord => {
  const left = ALTERNATIVES.filter((keyword) =>
    listsItsOwnSubtypes(own(record, keyword), root, trail),
  );
  const kept = ALTERNATIVES.some(
    (keyword) => !left.includes(keyword) && Array.isArray(own(record, keyword)),
  );

  return left.length === 0 ? record : without(record, kept ? left : [...left, "discriminator"]);
};

/**
 * Whether keywords say what an object is made of: the three that make a new
 * object type of a base.
 *
 * `additionalProperties` is one of them where it is a schema, which says
 * what further entries hold. As `false` it adds nothing to the type that is
 * there: `allOf: [{ $ref: Address }], additionalProperties: false` is an
 * Address that is closed, and is still described as an Address is.
 */
const statesAnObject = (stated: JsonRecord): boolean =>
  isRecord(own(stated, "properties")) ||
  Array.isArray(own(stated, "required")) ||
  isRecord(own(stated, "additionalProperties"));

/**
 * Whether what is written beside a schema makes a new object type of it: the
 * site states `properties`, a list of `required` names or a schema for
 * `additionalProperties`, and the schema is an object, or does not say what
 * it is (a base that is only a list of its subtypes says nothing else).
 *
 * Anything else written there is said of a use. A value rule beside a `$ref`
 * (`maxLength: 10`, `minimum: 1`, an `enum`) narrows this use of the value
 * and makes no new type of it: it is still the identifier the server mints,
 * described as that one is, with the default that one has. Read as a derived
 * type, such a field kept the rules and nothing else its type says.
 */
const derivesObject = (site: JsonRecord, record: JsonRecord): boolean =>
  (looksLikeObject(record) || own(record, "type") === undefined) && statesAnObject(site);

/**
 * Whether a branch of an `allOf` is an aside: written in place, and saying
 * nothing of what an object is made of or of which subtypes there are.
 *
 * OpenAPI 3.0 allows nothing beside a `$ref`, so what later dialects write
 * as `{ $ref: Id, maxLength: 10 }` is written there as `allOf: [{ $ref: Id },
 * { maxLength: 10 }]`, and a description or `nullable: true` gets in the same
 * way. Such a branch is no second schema the value is made of. It is what
 * this place says of the first, and is read as written there (see
 * `together`), so that the two spellings read alike. Counted as a schema of
 * its own, it made the pair "several", and the identifier was described by
 * nothing its type says, its default gone with its description, for having a
 * length written the 3.0 way.
 *
 * A branch with a `$ref`, an `allOf` or a list of alternatives of its own is
 * a schema to be resolved, and one that states `properties`, a list of
 * `required` names or a schema for `additionalProperties` is half of a
 * derived type. Neither is an aside.
 */
const isAside = (branch: unknown): branch is JsonRecord =>
  isRecord(branch) &&
  ["$ref", "allOf", ...ALTERNATIVES].every((keyword) => own(branch, keyword) === undefined) &&
  !statesAnObject(branch);

/** An aside as it was written, for what it says of null, and resolved, for the rest. */
type Aside = Readonly<{ written: JsonRecord; resolved: Resolved }>;

/**
 * What a schema says in its own words, in the order they are said: the
 * asides of its `allOf`, then what is written beside its `$ref` or `allOf`.
 * As written, so that what it says is told from what the schemas it names
 * say.
 */
const saidAt = (schema: unknown): readonly JsonRecord[] => {
  const branches = isRecord(schema) ? own(schema, "allOf") : undefined;

  return isRecord(schema)
    ? [
        ...(Array.isArray(branches) ? (branches as readonly unknown[]).filter(isAside) : []),
        without(schema, ["$ref", "allOf"]),
      ]
    : [];
};

/**
 * What one schema gives the one made of it and of what is written beside it.
 *
 * `whole`: the schema is used, and everything it says is said of the use
 * (`asUsed`). Otherwise a type is derived from it, or it is one of several
 * the value is held to, and it gives its rules (`rulesOf`).
 *
 * Its `readOnly: true` goes with the rules, every time. That is how JSON
 * Schema reads the keyword (a value is read-only where any schema it is held
 * to says so), and it is the side to err on: a field the server owns must
 * not become one a client may send because of how the schema that says so
 * was spelled. It used to go only where the schema was the one schema named,
 * and `allOf: [{ $ref: Id }, { $ref: Short }]` was an identifier anyone might
 * write. Only the place itself turns it off, by writing `readOnly: false`:
 * that is said after, and of one keyword the later word is kept. A schema's
 * own `readOnly: false` is the default spelled out, and is not carried
 * against another's `true`.
 */
const givenBy = (
  record: JsonRecord,
  whole: boolean,
  root: unknown,
  trail: readonly unknown[],
): JsonRecord =>
  whole
    ? asUsed(record, root, trail)
    : {
        ...rulesOf(record, root, trail),
        ...(own(record, "readOnly") === true ? { readOnly: true } : {}),
      };

/**
 * What the place a schema is used says of null: that the value may be null,
 * that it may not, or nothing.
 *
 * It says so by stating a `type` (with `"null"` in the list or without) or
 * OpenAPI 3.0's `nullable`. `nullable: true` beside a `type` that does not
 * list null is 3.0's whole way of saying it, so the flag is read first.
 */
const nullSaid = (site: JsonRecord): boolean | undefined => {
  const types = typesOf(own(site, "type"));
  const flag = own(site, "nullable");

  return flag === true
    ? true
    : types !== undefined
      ? types.includes("null")
      : flag === false
        ? false
        : undefined;
};

/**
 * A site's keywords without what it says of null, which `nullSaid` has read:
 * no `nullable`, and no `"null"` among several types. Left in, the `"null"`
 * would be met with a base's `type: "string"` and found to be no type both
 * allow, and "a nullable use of that type" would come out not nullable with
 * nothing said. `type: "null"` alone is kept: it is not "or null", it is null
 * and nothing else.
 */
const withoutNull = (site: JsonRecord): JsonRecord => {
  const types = typesOf(own(site, "type"));
  const others = types?.filter((type) => type !== "null") ?? [];
  const [only] = others;

  return {
    ...without(site, ["nullable"]),
    ...(types === undefined || others.length === types.length || only === undefined
      ? {}
      : { type: others.length === 1 ? only : others }),
  };
};

const listAt = (record: JsonRecord, keyword: string): readonly unknown[] => {
  const list = own(record, keyword);

  return Array.isArray(list) ? (list as readonly unknown[]) : [];
};

/**
 * Whether a schema says what kind of value it takes. One that does not takes
 * null with the rest.
 *
 * A list of alternatives says it as a `type` does. Once a schema is resolved
 * an alternative that is null has been taken out of its list and made the
 * schema's "or null" (see `itself`), so a list still there is one that null is
 * not in. Left uncounted, a choice of constants written as a `oneOf` was
 * held, beside a schema that allows null, to allow it too.
 */
const saysItsKind = (record: JsonRecord): boolean =>
  ["type", "enum", "const"].some((keyword) => own(record, keyword) !== undefined) ||
  ALTERNATIVES.some((keyword) => listAt(record, keyword).length > 0);

/**
 * What one schema says of null: whether it allows it, and whether it says
 * anything that bears on it at all. One that allows null has said so. One
 * that does not has either said something null is not, and refuses it, or
 * said nothing, and takes null with the rest.
 */
type Word = Readonly<{ nullable: boolean; says: boolean }>;

/**
 * The word of a schema once resolved. It says something null is not by
 * saying its kind, or by `nullable: false` outright: OpenAPI 3.0's flag
 * written out is a statement, and a base's `code: { nullable: false }` under
 * a derived type's `code: { type: "string", nullable: true }` is a code that
 * may not be null, in either order. Read for the kind alone, the first said
 * nothing and the second was taken at its word.
 *
 * A schema made of others that refuses null has `nullable: false` on its
 * record however it came to refuse, because `together` writes it there, so
 * the word is not lost with the keywords that said it. Where the schema does
 * allow null the keyword is not asked for: it may be one a place of use has
 * since spoken over.
 */
const wordOf = (resolved: Resolved): Word => ({
  nullable: resolved.nullable,
  says: saysItsKind(resolved.record) || own(resolved.record, "nullable") === false,
});

/**
 * The word of keywords as they are written, where they state no `type`: an
 * `enum`, a `const` or a list of alternatives says the kind, and allows null
 * where null is one of them.
 */
const wordWritten = (site: JsonRecord): Word => ({
  nullable:
    listAt(site, "enum").includes(null) ||
    ALTERNATIVES.some((keyword) => listAt(site, keyword).some(isNullSchema)),
  says: saysItsKind(site),
});

/** Whether any of several schemas refuses null: says something null is not, and does not allow it. */
const refusedByAny = (words: readonly Word[]): boolean =>
  words.some((word) => !word.nullable && word.says);

/**
 * Whether a value held to several schemas may be null: only if none of them
 * refuses it, a schema that says nothing bearing on null allowing it by
 * saying nothing against it. That is what being held to all of them means.
 * One that allows null and one that does not is a value that may not be
 * null.
 */
const allowedByAll = (words: readonly Word[]): boolean =>
  words.some((word) => word.nullable) && !refusedByAny(words);

const NOT_A_SCHEMA: Normalized = {
  kind: "unsupported",
  reason: "the schema is not an object (a bare `true`/`false` schema describes no fields)",
  code: "schema/unsupported-node",
};

/**
 * Whether a record gives a field a name, or holds one to being there, that
 * another record does not say the same way itself.
 */
const namesFieldsBeyond = (record: JsonRecord, other: JsonRecord): boolean => {
  const [mine, theirs] = [own(record, "properties"), own(other, "properties")];
  const held = new Set(listAt(other, "required"));

  return (
    (isRecord(mine) &&
      Object.entries(mine).some(
        ([name, schema]) => !isRecord(theirs) || !same(own(theirs, name), schema),
      )) ||
    listAt(record, "required").some((name) => !held.has(name))
  );
};

/**
 * The keyword of a choice between alternatives that one of the records
 * states, where another of them names fields.
 *
 * `Refund: allOf: [{ $ref: Payment }, { properties: { reason } }]` over a
 * `Payment` that is `oneOf: [Card, Bank]` is a value that is a Card or a
 * Bank and has a reason besides. The IR has a union and it has an object, and
 * no shape that is both: read as the first, the required `reason` was gone,
 * and read as the second (which a root is, having to be an object) the
 * choice was, each without a word. So the two together are refused, by name.
 *
 * Stated in different places only. One record that states both is a schema
 * written that way in one place, and is read as it always was. So is that
 * schema met twice: a property a derived type states again, with the type it
 * already had, comes here as that type's rules and then the type whole
 * (`restated`), and the second names no field the first does not. A record
 * does not carry where it was written, so that is what is asked of it: only
 * a field the record with the choice does not itself say, the same way, is a
 * field from another place (`namesFieldsBeyond`). Asked whether any other
 * record named fields at all, such a property was refused for being stated
 * twice.
 *
 * A base's list of its own subtypes is left behind before here where it
 * names the type being read: by `givenBy` where a schema states it, and by
 * `together` where it is written at the site. One that names nothing being
 * read is a choice like any other. `Pet: allOf: [{ $ref: Entity }], oneOf:
 * [Cat, Dog]`, read for itself and not for a Cat, is a choice with Entity's
 * fields stated in another place, and is refused.
 */
const choiceBesideFields = (parts: readonly JsonRecord[]): string | undefined =>
  parts
    .map((part, at) => {
      const choice = ALTERNATIVES.find((keyword) => listAt(part, keyword).length > 0);

      return choice !== undefined &&
        parts.some((other, index) => index !== at && namesFieldsBeyond(other, part))
        ? choice
        : undefined;
    })
    .find((keyword) => keyword !== undefined);

/**
 * The records several schemas give, as the one schema they make.
 *
 * `of` is the schemas they were read from, for the trail of the deepest and
 * for what each had to pass over. Whether the value may be null is the
 * caller's to say: it is settled from what was written, not by joining types.
 *
 * Normalized again once joined, because keywords written at a site have not
 * been: an "or null" among its alternatives, a list of types.
 */
const made = (
  parts: readonly JsonRecord[],
  of: readonly Resolved[],
  nullable: boolean,
  root: unknown,
  trail: readonly unknown[],
): Normalized => {
  const choice = choiceBesideFields(parts);

  if (choice !== undefined) {
    return {
      kind: "unsupported",
      reason: `the schema is one of several alternatives ("${choice}") and is also given "properties" or "required" names of its own in another place, and nothing generated holds a value to both`,
      code: "schema/unsupported-node",
    };
  }

  const joined = conjoin(parts);

  if (joined.kind === "apart") {
    return { kind: "unsupported", reason: joined.reason, code: joined.code };
  }

  const deepest = of.reduce<readonly unknown[]>(
    (longest, schema) => (schema.trail.length > longest.length ? schema.trail : longest),
    trail,
  );
  const next = normalize(joined.record, root, deepest);

  return next.kind === "schema"
    ? {
        ...next,
        nullable,
        unread: [...of.flatMap((schema) => schema.unread), ...joined.unread, ...next.unread],
      }
    : next;
};

/**
 * Schemas already resolved, and the keywords written at the place they were
 * used, as the one schema they are together.
 *
 * One schema with nothing beside it that makes an object type of it is used
 * (see `derivesObject`), and gives all it says. Otherwise each gives its
 * rules, and its `readOnly: true` (see `givenBy`).
 *
 * The place's own list of its subtypes is left behind as a schema's is (see
 * `asUsed`), where it names the type being read. A base may be made of
 * another and list what derives from it beside that: `Pet: allOf: [{ $ref:
 * Entity }], oneOf: [Cat, Dog]`. The list is then written here, at the site,
 * and not in any schema `givenBy` is asked about. Asked of those alone, a Cat
 * was given the list with Entity's properties, and was refused as a choice
 * with fields stated for it in another place.
 *
 * Whether the value may be null is settled here and not by joining types.
 * Where the site states a `type` or OpenAPI 3.0's `nullable` (see
 * `nullSaid`), the site decides: `allOf: [{ $ref: Status }], type: ["string",
 * "null"]` is how an author writes "a nullable use of that type", and `$ref:
 * N, type: "string"` how one writes that this use is not. Where it states
 * neither, the value may be null only if every schema it is held to allows it
 * (`allowedByAll`), and what the site does state is one of them: `$ref: Name,
 * enum: ["a", "b"]` over a `Name` that may be null is one of two texts, and
 * null is not one of them. It used to be asked of the schemas alone, and
 * that use read as one that may be null, where the same `enum` written in a
 * branch of an `allOf` read as one that may not.
 *
 * Where null is refused, by the site or by any schema, the schema made says
 * so in the one spelling that needs no kind beside it: `nullable: false`.
 * What is made here may be one statement of several further out, and is
 * asked there for its word (`wordOf`). The site's own `nullable` has been
 * taken off by then, and a base's is no rule `givenBy` carries, so `$ref:
 * Note, nullable: false` over a `Note` that says no kind would be asked and
 * have nothing to show for having refused.
 *
 * A `format` the site states, where it is one a value is held to, is the
 * format: `$ref: Stamp, format: "date"` over a `Stamp` that is a `date-time`
 * says what this use is, and is not two rules to be refused for differing. So
 * the schemas it is made of are not asked for theirs. Where the site states
 * none, or only a note (`int64`, `password`), theirs are joined as any rule
 * is, and two of them that differ are refused.
 *
 * `asides` are the branches of an `allOf` that are this place speaking (see
 * `isAside`). They are not counted among the schemas, so one `$ref` and an
 * aside are a use of that one schema, as the same keywords beside the `$ref`
 * would be. Each says what it says whole, after the schemas and before the
 * keywords written beside the `allOf`: where two of those state one
 * annotation, or each a format a value is held to, what is written beside
 * wins, and then the later aside. A rule two of them state differently is
 * joined as any rule is. Of null, an aside that states a `type` or
 * `nullable` decides as the site would, all of them that do having to allow
 * it, and one that states neither is asked with the schemas.
 */
const together = (
  branches: readonly Resolved[],
  stated: JsonRecord,
  root: unknown,
  trail: readonly unknown[],
  asides: readonly Aside[] = [],
): Normalized => {
  const site = asUsed(withoutNull(stated), root, trail);
  const [only, ...others] = branches;
  const whole = only !== undefined && others.length === 0 && !derivesObject(site, only.record);
  const said = [...asides.map((aside) => aside.resolved.record), site];
  const settling = said.findLast((record) => heldByFormat(own(record, "format")) !== undefined);
  const unsettled = (record: JsonRecord): JsonRecord =>
    settling === undefined ? record : without(record, ["format"]);
  const all = [...branches, ...asides.map((aside) => aside.resolved)];
  const spoken = asides.flatMap(({ written }) => {
    const allowed = nullSaid(written);

    return allowed === undefined ? [] : [allowed];
  });
  const decided =
    nullSaid(stated) ?? (spoken.length > 0 ? spoken.every((allowed) => allowed) : undefined);
  const words = [...all.map(wordOf), wordWritten(site)];
  const refused = decided === undefined ? refusedByAny(words) : !decided;

  return made(
    [
      ...branches.map((branch) => givenBy(branch.record, whole, root, trail)).map(unsettled),
      ...said.map(unsettled),
      settling === undefined ? {} : { format: own(settling, "format") },
      refused ? { nullable: false } : {},
    ],
    all,
    decided ?? allowedByAll(words),
    root,
    trail,
  );
};

/**
 * One schema stated in several places (see `inTurn`), as the schema its
 * statements are together.
 *
 * The last statement is the use. For a property it is the one written on the
 * type being read, and not on a type that one is derived from, and it is
 * resolved as itself: where it is a `$ref`, it is that type whole, described
 * as that type is, with its default. The statements before it hold the value
 * to their rules and give nothing that describes it, as a base gives a type
 * derived from it (`givenBy`). So `id: { $ref: Id, description }` over a
 * base's `id: { $ref: Id }` is an Id, read-only as an Id is, and a base's
 * `description` of a property does not stand in for the one a derived type
 * did not write.
 *
 * An earlier statement's list of alternatives is left behind where it names
 * the type the last statement is, which is why the earlier ones are asked
 * with the trail of the use: a base's `pay: { $ref: Payment }`, over a
 * `Payment` that is `oneOf: [Card, Bank]`, and a derived type's `pay: {
 * $ref: Card }` are a Card. The list says what the place may be and the
 * later statement says which of those it is, as a base's list of subtypes
 * and a type derived from it do. Kept as a rule, the two were a choice and a
 * Card's fields, and narrowing a property to one of its alternatives was
 * refused. A later statement that is none of the alternatives is still held
 * to the list, and is refused by `choiceBesideFields` where it names fields.
 *
 * `readOnly: true` in any of them is kept against a later `readOnly: false`
 * that a named type states, and gives way only to one the last statement
 * writes itself (`saidAt`). A `format` a value is held to is settled the
 * same way: one the last statement writes is the format, and otherwise each
 * statement's is a rule like any other, and two that differ are refused.
 *
 * The value may be null only if every statement allows it (`allowedByAll`):
 * a base that says its property is a text and a derived type that says it is
 * a text or null are, together, a text. The reader before this one took the
 * later statement's word alone, in either order, so this is the stricter
 * reading in the one order where the later statement is the one that allows
 * null. A statement that writes `nullable: false` and says no kind refuses
 * null as one that says its kind does (`wordOf`). What a statement itself
 * writes beside a `$ref` or an `allOf` still decides for that statement (see
 * `together`); it does not decide for the others.
 */
const restated = (
  statements: readonly unknown[],
  root: unknown,
  trail: readonly unknown[],
): Normalized => {
  const read = statements.map((statement) => normalize(statement, root, trail));
  const failure = read.find((entry) => entry.kind === "unsupported");
  const resolved = read.flatMap((entry) => (entry.kind === "schema" ? [entry] : []));
  const use = resolved[resolved.length - 1];

  if (failure !== undefined || use === undefined) return failure ?? NOT_A_SCHEMA;

  const said = saidAt(statements[statements.length - 1]);
  const settled = said.some((record) => heldByFormat(own(record, "format")) !== undefined);
  const written = said.findLast((record) => typeof own(record, "readOnly") === "boolean");
  const owned =
    resolved.some((entry) => own(entry.record, "readOnly") === true) &&
    (written === undefined || own(written, "readOnly") === true);

  return made(
    [
      ...resolved
        .slice(0, -1)
        .map((entry) => givenBy(entry.record, false, root, use.trail))
        .map((record) => (settled ? without(record, ["format"]) : record)),
      use.record,
      ...(owned ? [{ readOnly: true }] : []),
    ],
    resolved,
    allowedByAll(resolved.map(wordOf)),
    root,
    trail,
  );
};

// `normalize` is in four parts, one for each thing a schema can be, and not
// one function with a branch for each. A type derived from a type derived
// from a type is read by going in once per level, and each going-in holds a
// frame of every function on the way, as large as that function's locals are
// many. In parts, a level holds only the frames of the parts it is.

/**
 * How deep a `$ref` is followed, as the length of the trail to it: each
 * schema named on the way to the place being read, and each going-in on the
 * way, to a property, an item or an alternative (`WITHIN`).
 *
 * Reading goes in once per level, so a document deep enough runs the process
 * out of stack, and that is thrown from wherever it happens to be, not
 * returned: a chain of a thousand types each derived from the one before
 * does it on a first read. Where exactly depends on what else is on the
 * stack and on how much of this file the engine has compiled yet, so the
 * depth that is refused is set well short of it. Counted in entries of the
 * trail, a first read here ran out somewhere past 850 for types derived from
 * types (an entry a level), past 850 for objects and lists written inside
 * one another with a reference at every fourth level (five a level), and
 * past 1,400 for objects each held in the one before through a reference
 * (two a level). The room between is for what was not measured: a caller
 * already deep in a stack of its own, an engine with larger frames.
 *
 * The goings-in are counted with the schemas because they take stack as the
 * schemas do. With the schemas alone counted, the second of those documents
 * ran out at 200 of them, short of the limit.
 *
 * It is a `$ref` that is refused, and nothing else is asked. Schemas written
 * one inside another with no reference anywhere between them still run out
 * of stack, at two thousand objects deep or three thousand `allOf`s, and an
 * `allOf` inside an `allOf` is no going-in that the trail counts.
 */
const DEEPEST = 256;

/** A `$ref`: its target, and what is written beside it. */
const referred = (
  schema: JsonRecord,
  reference: string,
  root: unknown,
  trail: readonly unknown[],
): Normalized => {
  if (!reference.startsWith("#")) {
    return {
      kind: "unsupported",
      reason: `external $ref "${cited(reference)}" (only references inside the document resolve)`,
      code: "schema/ref-unresolved",
    };
  }

  const target = resolvePointer(root, reference);

  if (target === undefined) {
    return {
      kind: "unsupported",
      reason:
        pointerSegments(reference) === undefined
          ? `$ref "${cited(reference)}" names an anchor, which is not followed (only a "#/…" pointer inside the document resolves)`
          : `$ref "${cited(reference)}" points at nothing`,
      code: "schema/ref-unresolved",
    };
  }
  if (trail.includes(target)) {
    return {
      kind: "unsupported",
      reason: `$ref "${cited(reference)}" is recursive`,
      code: "schema/unsupported-node",
    };
  }
  if (trail.length >= DEEPEST) {
    return {
      kind: "unsupported",
      reason: `$ref "${cited(reference)}" is ${DEEPEST} levels deep (each a schema named by the one before, or a property, an item or an alternative of it), and no reference is followed deeper than that`,
      code: "schema/unsupported-node",
    };
  }

  const site = without(schema, ["$ref"]);
  const beside = own(site, "allOf");

  // An `allOf` beside a `$ref` holds the value to the target and to each
  // branch alike, so the target is read as one more branch. Left for the
  // joined schema to be read again, the target's keywords would be taken
  // there for the site's, and its `type` for the site's word on null.
  if (Array.isArray(beside)) {
    return normalize(
      { ...without(site, ["allOf"]), allOf: [{ $ref: reference }, ...(beside as unknown[])] },
      root,
      trail,
    );
  }

  const resolved = normalize(target, root, [...trail, target]);

  if (resolved.kind === "unsupported") return resolved;

  // Keywords beside a `$ref` (OpenAPI 3.1, JSON Schema 2019-09+) apply
  // together with the target's own. A description written here is the one
  // for this *use* of the target and is the one kept; a rule written here
  // is one more rule, and the target's stay. With nothing beside it, it is
  // the target, used whole.
  if (Object.keys(site).length > 0) return together([resolved], site, root, trail);

  const used = asUsed(resolved.record, root, trail);

  return used === resolved.record ? resolved : { ...resolved, record: used };
};

/** An `allOf`: its branches, and what is written beside it. */
const composed = (
  schema: JsonRecord,
  allOf: readonly unknown[],
  root: unknown,
  trail: readonly unknown[],
): Normalized => {
  // Each branch is resolved the same way, and told apart after: an aside
  // is this place speaking, and the rest are the schemas it speaks of.
  const read = allOf.map((branch) => ({ branch, resolved: normalize(branch, root, trail) }));
  const failure = read
    .map((entry) => entry.resolved)
    .find((resolved) => resolved.kind === "unsupported");

  // One schema is OpenAPI 3.0's way to hang a description, `nullable` or a
  // rule on a $ref, which 3.0 otherwise forbids siblings on, and .NET's way
  // to say "everything that one has, and these". Several are a schema in
  // parts. Either way they and what is written beside them are one schema,
  // and `together` tells the first of those from the other two.
  return (
    failure ??
    together(
      read.flatMap(({ branch, resolved }) =>
        resolved.kind === "schema" && !isAside(branch) ? [resolved] : [],
      ),
      without(schema, ["allOf"]),
      root,
      trail,
      read.flatMap(({ branch, resolved }) =>
        resolved.kind === "schema" && isAside(branch) ? [{ written: branch, resolved }] : [],
      ),
    )
  );
};

/** A schema that names no other: what it says, with every dialect's "or null" gathered into one flag. */
const itself = (schema: JsonRecord, root: unknown, trail: readonly unknown[]): Normalized => {
  const type = own(schema, "type");
  const types = Array.isArray(type) ? type.filter((entry) => entry !== "null") : undefined;
  const typeNullable = Array.isArray(type) && type.includes("null");

  if (types !== undefined && types.length !== 1) {
    return {
      kind: "unsupported",
      reason:
        types.length === 0
          ? "the only allowed type is null"
          : `several types are allowed (${cited(types.join(", "))}) and no single control fits them`,
      code: "schema/unsupported-node",
    };
  }

  const typed = types === undefined ? schema : { ...schema, type: types[0] };
  const flagNullable = own(schema, "nullable") === true;

  const alternativesKey = (["oneOf", "anyOf"] as const).find((key) =>
    Array.isArray(own(typed, key)),
  );
  const alternatives =
    alternativesKey === undefined ? [] : (own(typed, alternativesKey) as readonly unknown[]);
  const nonNull = alternatives.filter((branch) => !isNullSchema(branch));
  const branchNullable = nonNull.length < alternatives.length;
  // A null branch counts beside a `type` that leaves null out (`type:
  // "string", anyOf: [{ minLength: 1 }, { type: "null" }]`), as a null among
  // an `enum`'s values does below. Read to the letter, that schema takes no
  // null: the `type` refuses what the branch allows. Nobody writes a null
  // branch to have it refused, so it is read as it was meant. Reading this one
  // strictly was weighed and left: the null in `type: "string", enum: ["x",
  // null]` is the same habit, and a field written that way would stop taking
  // the null its API sends.
  const nullable = typeNullable || flagNullable || branchNullable;

  // A list of one that names the type being read is a base listing its only
  // subtype (`Pet: oneOf: [{ $ref: Cat }]` under `Cat: allOf: [{ $ref: Pet },
  // …]`), and is left on the record for whatever uses the base to leave
  // behind, as it does a list of two (`rulesOf`). Read here as "just that
  // alternative" it is Cat inside Cat, and a Cat was refused as recursive for
  // having no sibling. This schema is on the trail too, where a `$ref` led to
  // it, and is not asked after: a list that names the schema it is written
  // on is no list of subtypes, and is still read, and refused as recursive.
  if (
    alternativesKey !== undefined &&
    nonNull.length === 1 &&
    !listsItsOwnSubtypes(
      nonNull,
      root,
      trail.filter((entry) => entry !== schema),
    )
  ) {
    // `anyOf: [X, null]` is just nullable X. Keywords on the site apply
    // together with X's own, as they do beside a `$ref`.
    const alternative = normalize(nonNull[0], root, trail);
    const site = without(typed, [alternativesKey, "nullable"]);
    const next =
      alternative.kind === "unsupported" || Object.keys(site).length === 0
        ? alternative
        : together([alternative], site, root, trail);

    return next.kind === "schema" ? { ...next, nullable: next.nullable || nullable } : next;
  }

  const enumValues = own(typed, "enum");
  const enumNullable = Array.isArray(enumValues) && enumValues.includes(null);

  return {
    kind: "schema",
    record: {
      ...typed,
      ...(alternativesKey === undefined ? {} : { [alternativesKey]: nonNull }),
      ...(Array.isArray(enumValues) ? enumWithoutNull(typed, enumValues) : {}),
    },
    nullable: nullable || enumNullable,
    trail,
    unread: [],
  };
};

const normalize = (schema: unknown, root: unknown, trail: readonly unknown[]): Normalized => {
  const statements = statementsOf(schema);

  if (statements !== undefined) return restated(statements, root, trail);
  if (!isRecord(schema)) return NOT_A_SCHEMA;

  const reference = own(schema, "$ref");

  if (typeof reference === "string") return referred(schema, reference, root, trail);

  const allOf = own(schema, "allOf");

  return Array.isArray(allOf) && allOf.length > 0
    ? composed(schema, allOf as readonly unknown[], root, trail)
    : itself(schema, root, trail);
};

// ---- Rules nothing generated keeps --------------------------------------------
//
// The IR has no place for these, so no validator, reader or table written
// from it checks them, and a service generated from a schema that states one
// accepts what the schema refuses. That cannot be mended here, and it must
// not pass in silence either: each is said once, at the field that states it,
// so the author knows which rule is theirs to keep.
//
// Rules only. An annotation (`title`, `deprecated`, `examples`, a vendor's
// `x-…`) refuses no value, and a run that remarked on each would bury the
// warnings that matter.

/** What a keyword is a rule about. `any`: whatever the value is. */
type RuleAbout = "list" | "object" | "any";

type UnkeptKeyword =
  | "not"
  | "if"
  | "uniqueItems"
  | "contains"
  | "minProperties"
  | "maxProperties"
  | "dependentRequired"
  | "dependentSchemas"
  | "dependencies"
  | "propertyNames"
  | "patternProperties";

type Unkept = Readonly<{
  about: RuleAbout;
  /** The rule, in a few words, for the message. */
  says: string;
  /**
   * Whether this spelling states a rule at all. `uniqueItems: false`, an
   * empty `dependentRequired` and an `if` with neither `then` nor `else`
   * refuse nothing, and a warning about a rule that is not one would be
   * noise in every document a generator writes its defaults into.
   */
  states: (value: unknown, record: JsonRecord) => boolean;
}>;

const given = (value: unknown): boolean => value !== undefined;

const hasEntries = (value: unknown): boolean => isRecord(value) && Object.keys(value).length > 0;

// Exhaustive on purpose: a keyword added to the type has to say here what it
// is about and when it states anything, or fail to compile.
const UNKEPT: Readonly<Record<UnkeptKeyword, Unkept>> = {
  // `not: false` is "not nothing", which is everything.
  not: {
    about: "any",
    says: "what a value must not be",
    states: (value) => given(value) && value !== false,
  },
  if: {
    about: "any",
    says: 'a rule for some values only, with its "then" and "else"',
    states: (value, record) =>
      given(value) && (given(own(record, "then")) || given(own(record, "else"))),
  },
  uniqueItems: {
    about: "list",
    says: "no two items the same",
    states: (value) => value === true,
  },
  contains: { about: "list", says: "an item the list must hold", states: given },
  minProperties: {
    about: "object",
    says: "a least number of properties",
    states: (value) => typeof value === "number" && value > 0,
  },
  maxProperties: {
    about: "object",
    says: "a greatest number of properties",
    states: (value) => typeof value === "number",
  },
  dependentRequired: {
    about: "object",
    says: "properties required once another is present",
    states: hasEntries,
  },
  dependentSchemas: {
    about: "object",
    says: "rules that apply once a property is present",
    states: hasEntries,
  },
  // Drafts 4 to 7 wrote both of the two above under this one keyword.
  dependencies: {
    about: "object",
    says: "what must hold once a property is present",
    states: hasEntries,
  },
  // `true` and `{}` are the schema every name satisfies.
  propertyNames: {
    about: "object",
    says: "what a property may be called",
    states: (value) => given(value) && value !== true && !(isRecord(value) && !hasEntries(value)),
  },
  patternProperties: {
    about: "object",
    says: "rules for properties by the pattern of their names",
    states: hasEntries,
  },
};

const UNKEPT_KEYWORDS = Object.keys(UNKEPT) as readonly UnkeptKeyword[];

/**
 * What kind of rule can apply to a value of this shape: JSON Schema's
 * `uniqueItems` on a text is no rule, since the keyword speaks of lists
 * only. `undefined` for a shape that was refused: nothing is generated for
 * it, and it has been said so by name, which already covers every rule it
 * had.
 */
const ruledAs = (kind: FieldShape["kind"]): RuleAbout | undefined => {
  // No `default` arm: a new shape has to say here which rules can bind it.
  switch (kind) {
    case "array":
      return "list";
    case "object":
    case "union":
      return "object";
    case "string":
    case "number":
    case "boolean":
    case "enum":
    case "date":
    case "file":
      return "any";
    case "unsupported":
      return undefined;
  }
};

const unkept = (
  record: JsonRecord,
  kind: FieldShape["kind"],
  context: Context,
): readonly Diagnostic[] => {
  const ruled = ruledAs(kind);

  return ruled === undefined
    ? []
    : UNKEPT_KEYWORDS.filter(
        (keyword) =>
          (UNKEPT[keyword].about === "any" || UNKEPT[keyword].about === ruled) &&
          UNKEPT[keyword].states(own(record, keyword), record),
      ).map((keyword) =>
        diagnose(
          context,
          "schema/dialect-approximated",
          `The schema's "${keyword}" (${UNKEPT[keyword].says}) is a rule nothing generated checks, so a value it refuses is accepted. Check it in code of your own.`,
        ),
      );
};

/** A shape with, before what was said in reading it, the rules its schema states that it does not carry. */
const withUnkept = (record: JsonRecord, shaped: Shaped, context: Context): Shaped => ({
  shape: shaped.shape,
  diagnostics: [...unkept(record, shaped.shape.kind, context), ...shaped.diagnostics],
});

// ---- Shapes -----------------------------------------------------------------

/** The list of names a document may give its enum's values: not the standard's, and widespread. */
const NAME_LISTS = ["x-enumNames", "enumNames"] as const;

/**
 * An enum without its null, and the names that go with it without null's. The
 * names are matched by place, so taking out the one and not the other gave
 * every value after it the name of the one before.
 */
const enumWithoutNull = (record: JsonRecord, values: readonly unknown[]): JsonRecord =>
  Object.fromEntries([
    ["enum", values.filter((value) => value !== null)],
    ...NAME_LISTS.flatMap((keyword) => {
      const names = own(record, keyword);

      return Array.isArray(names)
        ? [[keyword, names.filter((_, index) => values[index] !== null)] as const]
        : [];
    }),
  ]);

const optionLabel = (value: string | number, title: unknown): string =>
  stringOf(title) ?? (typeof value === "string" ? labelFromName(value) || value : String(value));

// YAML has numbers JSON has not (`.inf`, `.nan`), and neither a request nor a
// type in TypeScript can hold one.
const isOptionValue = (value: unknown): value is string | number =>
  typeof value === "string" || Number.isFinite(value);

const enumShape = (record: JsonRecord, values: readonly unknown[], context: Context): Shaped => {
  if (values.length === 0) return unsupported(context, "the enum lists no values");
  if (values.every((value) => typeof value === "boolean")) {
    const [only] = values;

    return {
      shape: { kind: "boolean" },
      // "I accept the terms" is often written so, and the rule is the point of
      // it. A switch has two positions and nothing here holds one to a side.
      diagnostics: values.every((value) => value === only)
        ? [
            diagnose(
              context,
              "schema/dialect-approximated",
              `The schema allows only ${String(only)} here, and that is a rule nothing generated checks: ${String(only !== true)} is accepted too. Check it in code of your own.`,
            ),
          ]
        : [],
    };
  }
  if (!values.every(isOptionValue)) {
    return unsupported(context, "the enum holds values that are not strings or numbers");
  }

  // `x-enumNames` / `enumNames` is the widespread (non-standard) way to label
  // enum values; honoring it costs nothing and saves hand-editing every option.
  const names = own(record, NAME_LISTS[0]) ?? own(record, NAME_LISTS[1]);
  const options: readonly EnumOption[] = values.map((value, index) => ({
    value,
    label: optionLabel(value, Array.isArray(names) ? names[index] : undefined),
  }));

  // A control holds text, and finds the option again by it.
  const texts = values.map(String);
  const twice = texts.find((text, index) => texts.indexOf(text) !== index);

  return {
    shape: { kind: "enum", options },
    diagnostics:
      twice === undefined || values.every((value) => typeof value === "string")
        ? []
        : [
            diagnose(
              context,
              "schema/dialect-approximated",
              `The options hold ${cited(twice)} as a number and as text. Both are accepted, and a form's control cannot tell them apart: choosing either gives the first.`,
            ),
          ],
  };
};

const FORMATS: Readonly<Record<string, StringFormat>> = {
  email: "email",
  "idn-email": "email",
  uri: "url",
  url: "url",
  iri: "url",
  uuid: "uuid",
  password: "password",
  phone: "phone",
  tel: "phone",
  color: "color",
  textarea: "multiline",
  multiline: "multiline",
};

/**
 * JSON Schema's `format: password` is an OpenAPI convention most schemas — and
 * every Zod schema — never set. A property *named* like a password is the one
 * case where guessing from the name is worth it: the cost of a wrong guess is a
 * masked text field, the cost of not guessing is a password shown on screen.
 */
const PASSWORD_NAME = /pass(word|phrase|wd)$/i;

/**
 * Said of a least and a most with nothing between them: `minLength: 5` beside
 * `maxLength: 3`. Both are carried as written, because neither is the wrong
 * one more than the other, and everything generated then refuses every value
 * the field is given. That is what the schema says, and it is not what
 * anybody meant, so it is said.
 */
const nothingBetween = (what: string, least: string, most: string, context: Context): Diagnostic =>
  diagnose(
    context,
    "schema/dialect-approximated",
    `No ${what} is both ${least} and ${most}, which is what the schema asks, so every value is refused. Correct one of the two.`,
  );

const countsApart = (
  min: number | undefined,
  max: number | undefined,
  what: string,
  unit: string,
  context: Context,
): readonly Diagnostic[] =>
  min !== undefined && max !== undefined && min > max
    ? [nothingBetween(what, `at least ${min} ${unit} long`, `at most ${max}`, context)]
    : [];

const stringShape = (record: JsonRecord, context: Context): Shaped => {
  const format =
    stringOf(own(record, "format")) ??
    (PASSWORD_NAME.test(context.path[context.path.length - 1] ?? "") ? "password" : undefined);

  if (format === "date" || format === "date-time") {
    // Set by ingest-zod for `z.date()`, whose JSON Schema rendering is a
    // string but whose runtime value is a Date.
    const held = own(record, "x-formation-date") === "object";

    return {
      shape: {
        kind: "date",
        time: format === "date-time",
        encoding: held ? "date-object" : "iso-string",
        // Set beside it for `z.coerce.date()`. Read only where the value is a
        // Date: a document's own date is text already, and has nothing to
        // coerce.
        ...(held && own(record, "x-formation-coerce") === true ? { coerce: true } : {}),
      },
      diagnostics: [],
    };
  }
  if (format === "binary" || format === "byte") {
    const type = stringOf(own(record, "contentMediaType"));

    return {
      shape: { kind: "file", multiple: false, ...(type === undefined ? {} : { accept: [type] }) },
      diagnostics: [],
    };
  }

  const known = format === undefined ? undefined : own(FORMATS, format);
  const pattern = stringOf(own(record, "pattern"));
  // A pattern that is not one is dropped here, and said to be. Carried on, it
  // would be written into a validator that throws when its module loads, and
  // into a Rust reader that holds it as unread and finds it in nothing: one
  // service that does not start and one that refuses every value. A warning
  // and not a refusal of the field: the rest of what the schema says of it
  // (its length, that it is text) is still worth keeping to.
  const readable = pattern === undefined || compiles(pattern);
  const min = countOf(record, "minLength", context);
  const max = countOf(record, "maxLength", context);

  return {
    shape: {
      kind: "string",
      ...optional("format", typeof known === "string" ? (known as StringFormat) : undefined),
      ...optional("min", constraint(min.value)),
      ...optional("max", constraint(max.value)),
      ...optional("pattern", constraint(readable ? pattern : undefined)),
    },
    diagnostics: [
      ...min.diagnostics,
      ...max.diagnostics,
      ...countsApart(min.value, max.value, "text", "characters", context),
      ...(format !== undefined && known === undefined
        ? [
            diagnose(
              context,
              "schema/dialect-approximated",
              `String format "${cited(format)}" has no dedicated control or check; treated as plain text.`,
              "info",
            ),
          ]
        : []),
      ...(readable
        ? []
        : [
            diagnose(
              context,
              "schema/dialect-approximated",
              `The pattern ${cited(JSON.stringify(pattern))} is not a regular expression JavaScript can read, so nothing generated checks it. Rewrite it as one (JSON Schema's patterns are JavaScript's), or check it in code of your own.`,
            ),
          ]),
    ],
  };
};

// Draft-04 spelled an exclusive bound as `exclusiveMinimum: true` beside
// `minimum`; 2019-09 onward made `exclusiveMinimum` the number itself. When a
// schema carries both spellings the tighter bound is the real one.
const bound = (
  inclusive: unknown,
  exclusive: unknown,
  tighter: (a: number, b: number) => boolean,
): Bound | undefined => {
  const limit = finite(inclusive);
  const strict = finite(exclusive);

  return exclusive === true && limit !== undefined
    ? { value: limit, exclusive: true }
    : strict !== undefined && (limit === undefined || !tighter(limit, strict))
      ? { value: strict, exclusive: true }
      : limit === undefined
        ? undefined
        : { value: limit };
};

/**
 * The bounds of a number that are not one, each said to be dropped.
 *
 * `bound` reads a bound through `finite` and so carries none of these, which
 * is right, and used to be all that happened: `maximum: "100"` and `minimum:
 * 1e999` (which JSON reads as infinity) left a field with no limit and no
 * word about it. The two exclusive keywords may also be draft-04's flag, and
 * a flag is a way to write a bound, not a bound that failed to be a number.
 */
const NUMBER_BOUNDS: readonly Readonly<{ keyword: string; orFlag: boolean }>[] = [
  { keyword: "minimum", orFlag: false },
  { keyword: "maximum", orFlag: false },
  { keyword: "exclusiveMinimum", orFlag: true },
  { keyword: "exclusiveMaximum", orFlag: true },
];

const unreadBounds = (record: JsonRecord, context: Context): readonly Diagnostic[] =>
  NUMBER_BOUNDS.flatMap(({ keyword, orFlag }) => {
    const stated = own(record, keyword);

    return stated === undefined ||
      finite(stated) !== undefined ||
      (orFlag && typeof stated === "boolean")
      ? []
      : [notALimit(keyword, stated, context)];
  });

// Nothing between the two: the least is past the most, or they meet at a
// number one of them leaves out.
const boundsApart = (
  min: Bound | undefined,
  max: Bound | undefined,
  context: Context,
): readonly Diagnostic[] =>
  min !== undefined &&
  max !== undefined &&
  (min.value > max.value ||
    (min.value === max.value && (min.exclusive === true || max.exclusive === true)))
    ? [
        nothingBetween(
          "number",
          `${min.exclusive === true ? "more than" : "at least"} ${min.value}`,
          `${max.exclusive === true ? "less than" : "at most"} ${max.value}`,
          context,
        ),
      ]
    : [];

const numberShape = (record: JsonRecord, context: Context): Shaped => {
  const stated = own(record, "multipleOf");
  const step = finite(stated);
  // JSON Schema's step is a number above zero. "A multiple of zero" is zero
  // alone and a step below zero is no step, so neither is a rule the author
  // can have meant, and neither is carried. That used to be done without a
  // word, which left a field with a rule fewer than its schema and nobody
  // told.
  const stepped = step !== undefined && step > 0;
  const min = bound(own(record, "minimum"), own(record, "exclusiveMinimum"), (a, b) => a > b);
  const max = bound(own(record, "maximum"), own(record, "exclusiveMaximum"), (a, b) => a < b);

  return {
    shape: {
      kind: "number",
      integer: own(record, "type") === "integer",
      ...optional("min", min),
      ...optional("max", max),
      ...optional("step", stepped ? step : undefined),
    },
    diagnostics: [
      ...unreadBounds(record, context),
      ...boundsApart(min, max, context),
      ...(stated === undefined || stepped
        ? []
        : [
            diagnose(
              context,
              "schema/dialect-approximated",
              `The multipleOf of ${shown(stated)} is not a step (a number above zero), so nothing generated checks it. Write it as one, or check it in code of your own.`,
            ),
          ]),
    ],
  };
};

const fieldsOf = (
  record: JsonRecord,
  context: Context,
): Readonly<{ fields: readonly FieldNode[]; diagnostics: readonly Diagnostic[] }> => {
  const properties = own(record, "properties");
  // Asked of a set and not of the list. A schema joined from thousands of
  // others names thousands of properties as required, and asking the list
  // once for each property is their number squared: eight thousand took a
  // third of a second here, and four times what they had before each entry
  // of the list was also looked up among the schema's property names (see
  // `namesOf` in `keyword-names.ts`), which leaves it a string that is
  // slower to compare.
  const required: ReadonlySet<string> = new Set(requiredOf(record));
  const walked = Object.entries(isRecord(properties) ? properties : {}).map(([name, schema]) =>
    fieldOf(name, schema, !required.has(name), context),
  );

  return {
    fields: walked.map((entry) => entry.field),
    diagnostics: walked.flatMap((entry) => entry.diagnostics),
  };
};

const objectShape = (record: JsonRecord, context: Context): Shaped => {
  if (!isRecord(own(record, "properties"))) {
    return unsupported(
      context,
      "the object declares no fixed properties (a record/map has no fields to bind)",
    );
  }

  const { fields, diagnostics } = fieldsOf(record, context);

  return { shape: { kind: "object", fields }, diagnostics };
};

const arrayShape = (record: JsonRecord, context: Context): Shaped => {
  const items = own(record, "items");

  if (Array.isArray(own(record, "prefixItems")) || Array.isArray(items)) {
    return unsupported(context, "tuples (fixed positional items) are not generated yet");
  }
  if (items === undefined) {
    return unsupported(context, "the array does not say what its items are");
  }

  const item = shapeOf(items, { ...context, path: [...context.path, INDEX_SEGMENT] });
  const min = countOf(record, "minItems", context);
  const max = countOf(record, "maxItems", context);

  return {
    shape: {
      kind: "array",
      of: item.shape,
      ...optional("min", constraint(min.value)),
      ...optional("max", constraint(max.value)),
      // Carried as well as said below. What is generated from the IR keeps
      // null out of a list, so the note is all a form or a table needs. A
      // Zod module is read through here too, and the validator its project
      // runs is the module itself, which lets such an item in: what reads
      // stored records has to know one may be there.
      ...(item.nullable ? { nullableItems: true } : {}),
    },
    diagnostics: [
      ...min.diagnostics,
      ...max.diagnostics,
      ...countsApart(min.value, max.value, "list", "items", context),
      ...item.diagnostics,
      ...(item.nullable
        ? [
            diagnose(
              context,
              "schema/dialect-approximated",
              "The array's items may be null; rows are generated as non-null.",
              "info",
            ),
          ]
        : []),
    ],
  };
};

/**
 * The single value a property is pinned to, when it is pinned: `const`, or a
 * one-value `enum`.
 *
 * Read off the property resolved, not as it is written. A variant that
 * inherits its tag from a base and narrows it (`ShapeBase.type: string`,
 * `Circle.type: const "circle"`) has the property stated in two places, and
 * as written it is the two statements side by side, with no `const` of its
 * own to find: such a union was refused as having nothing to choose its
 * branches by.
 */
const pinnedValue = (
  schema: unknown,
  root: unknown,
  trail: readonly unknown[],
): string | number | undefined => {
  const resolved = normalize(schema, root, inside(trail));

  // One that may also be null is pinned to two values, and null in two
  // branches tells neither from the other: Zod throws on such a pair.
  if (resolved.kind === "unsupported" || resolved.nullable) return undefined;

  const fixed = own(resolved.record, "const");
  const values = own(resolved.record, "enum");
  const single = Array.isArray(values) && values.length === 1 ? (values[0] as unknown) : undefined;

  return isOptionValue(fixed) ? fixed : isOptionValue(single) ? single : undefined;
};

const propertiesOf = (record: JsonRecord): JsonRecord => {
  const properties = own(record, "properties");

  return isRecord(properties) ? properties : {};
};

const isBinary = (record: JsonRecord): boolean => {
  const format = own(record, "format");

  return own(record, "type") === "string" && (format === "binary" || format === "byte");
};

/** The types alternatives name, where naming one is all each of them does. */
const mediaTypesOf = (alternatives: readonly unknown[]): readonly string[] | undefined => {
  const types = alternatives.flatMap((alternative) => {
    const type = isRecord(alternative) ? stringOf(own(alternative, "contentMediaType")) : undefined;

    return type !== undefined && isRecord(alternative) && Object.keys(alternative).length === 1
      ? [type]
      : [];
  });

  return types.length > 0 && types.length === alternatives.length ? types : undefined;
};

/**
 * The property that tells a union's branches apart: the one every branch
 * pins to a different value. Of several, OpenAPI's `discriminator.propertyName`
 * says which.
 *
 * It says which and no more. Plenty of documents name a property their
 * branches leave as any text, or that one of them does not have, and a
 * validator told to choose by it throws at the first value it is given: such
 * a union is checked against each branch in turn, as one that names nothing.
 *
 * Nor is it a property whose rules no field keeps (`keepsRules`). Such
 * a property is read as a field nothing is generated for, of any value, in
 * every branch: no branch pins it once it is read, and a validator told to
 * choose by `"a.b"` threw as the module that holds it was loaded.
 */
const discriminatorOf = (
  site: JsonRecord,
  branches: readonly Resolved[],
  root: unknown,
): string | undefined => {
  const declared = own(site, "discriminator");
  const named = isRecord(declared) ? stringOf(own(declared, "propertyName")) : undefined;

  const first = branches[0];

  return first === undefined
    ? undefined
    : [...(named === undefined ? [] : [named]), ...Object.keys(propertiesOf(first.record))]
        .filter(keepsRules)
        .find((name) => {
          const pins = branches.map((branch) =>
            // `own` finds nothing for a branch without the property, and
            // nothing is no schema, so it is pinned to no value.
            pinnedValue(own(propertiesOf(branch.record), name), root, branch.trail),
          );

          return pins.every((pin) => pin !== undefined) && new Set(pins).size === pins.length;
        });
};

/**
 * Alternatives that no property tells apart, read as the one choice of that
 * kind a form can offer: some words, or a list. `"anyone"`, or
 * `["editor", "admin"]`. Nothing where they are not that, and the caller
 * then says what it always said.
 *
 * It is the value that tells these apart (a list is a list), so nothing has
 * to be held beside it to remember which was chosen. Two lists, or text
 * beside a list of options, have no such tell, and stay unread.
 *
 * A branch is taken for what its keywords say and then for what it was read
 * as: an `enum` of true and false is a switch and a `prefixItems` is no
 * list, and either leaves the whole choice unread.
 */
const wordsOrList = (
  record: JsonRecord,
  records: readonly JsonRecord[],
  context: Context,
  trail: readonly unknown[],
): Shaped | undefined => {
  const listed = (branch: JsonRecord): boolean =>
    own(branch, "type") === "array" ||
    (own(branch, "type") === undefined && own(branch, "items") !== undefined);
  const worded = (branch: JsonRecord): boolean =>
    own(branch, "const") !== undefined || Array.isArray(own(branch, "enum"));
  // A `type` stated beside the alternatives refuses one branch or the other,
  // or says nothing they do not. Neither is worth a reading of its own.
  const held = (typesOf(own(record, "type")) ?? []).filter((type) => type !== "null");

  if (
    held.length > 0 ||
    records.filter(listed).length !== 1 ||
    !records.every((branch) => listed(branch) !== worded(branch))
  ) {
    return undefined;
  }

  const variants = records.map((branch) => shapeOfRecord(branch, context, trail));

  if (
    !variants.every(
      (variant) =>
        variant.shape.kind === (variant === variants[records.findIndex(listed)] ? "array" : "enum"),
    )
  ) {
    return undefined;
  }

  const labels = records.map((branch) => stringOf(own(branch, "title")));

  return {
    shape: {
      kind: "union",
      variants: variants.map((variant) => variant.shape),
      ...(labels.some((label) => label !== undefined) ? { labels } : {}),
    },
    diagnostics: variants.flatMap((variant) => variant.diagnostics),
  };
};

/**
 * What is said of a choice between objects whose schema says something of
 * fields itself, beside its alternatives.
 *
 * A union is its variants, and each is read from the alternative alone, so a
 * `note` stated once for all of them was in none and nothing said so. Only what
 * some alternative does not say the same way is named: what each has from a
 * base they share is in every variant already. Nor is a statement of the
 * discriminator, which an alternative always narrows; that it is required is
 * a rule like any other, and is asked after.
 */
const besideAlternatives = (
  record: JsonRecord,
  alternatives: readonly JsonRecord[],
  discriminator: string,
  context: Context,
): readonly Diagnostic[] => {
  const required = alternatives.map((alternative) => new Set(requiredOf(alternative)));
  const names = distinct([
    ...Object.entries(propertiesOf(record))
      .filter(
        ([name, schema]) =>
          name !== discriminator &&
          !alternatives.every((alternative) => same(own(propertiesOf(alternative), name), schema)),
      )
      .map(([name]) => name),
    ...requiredOf(record).filter((name) => !required.every((held) => held.has(name))),
  ]);

  return names.length === 0
    ? []
    : [
        diagnose(
          context,
          "schema/unsupported-node",
          `Not generated: what the schema says of ${cited(names.map((name) => `"${String(name)}"`).join(", "))} beside its alternatives (oneOf/anyOf), in "properties" or "required" of its own. Only what each alternative says is generated. To have it generated, state it in every alternative.`,
        ),
      ];
};

/**
 * What is said of an alternative that lists alternatives of its own. A variant
 * is an object with one list of fields, as a root is (`alternativesPassedOver`),
 * and its list was passed over the same way.
 */
const alternativesWithin = (
  alternative: JsonRecord,
  called: string,
  context: Context,
): readonly Diagnostic[] =>
  ALTERNATIVES.filter((keyword) => listAt(alternative, keyword).length > 0).map((keyword) =>
    diagnose(
      context,
      "schema/unsupported-node",
      `Not generated: the alternatives ("${keyword}") listed inside the alternative whose ${called}. What is generated of it is the "properties" beside them, and a value that fits none of them is accepted. To have the choice generated, put it in a property of its own.`,
    ),
  );

const alternativesShape = (
  record: JsonRecord,
  branches: readonly unknown[],
  context: Context,
  trail: readonly unknown[],
): Shaped => {
  const resolved = branches
    .map((branch) => normalize(branch, context.root, inside(trail)))
    .flatMap((branch) => (branch.kind === "schema" ? [branch] : []));
  const records = resolved.map((branch) => branch.record);

  if (records.length !== branches.length) {
    return unsupported(context, "one of the alternatives could not be resolved");
  }

  // `oneOf` of `const`s is the standards-blessed way to give enum values titles.
  const pins = records.map((branch) => own(branch, "const"));

  if (pins.every(isOptionValue)) {
    return {
      shape: {
        kind: "enum",
        options: records.map((branch, index) => {
          const value = pins[index] as string | number;

          return { value, label: optionLabel(value, own(branch, "title")) };
        }),
      },
      diagnostics: [],
    };
  }

  const discriminator = records.every(looksLikeObject)
    ? discriminatorOf(record, resolved, context.root)
    : undefined;

  if (discriminator === undefined) {
    return (
      wordsOrList(record, records, context, trail) ??
      unsupported(
        context,
        "the alternatives (oneOf/anyOf) share no discriminator property to choose between them, and are not some options beside one list",
      )
    );
  }

  // A choice between objects that is also held to a `type` no object is. One
  // record does not say both, and several places can: a base's `pay: { $ref:
  // Payment }`, over a `Payment` that is `oneOf: [Card, Bank]`, under a
  // derived type's `pay: { type: "string" }`. The later statement is none of
  // the alternatives and names no field, so nothing above refuses it
  // (`choiceBesideFields` asks after fields), and read on it was the choice
  // with the `type` passed over: a form for a Card or a Bank where the schema
  // says a text, with no word said.
  const held = (typesOf(own(record, "type")) ?? []).filter((type) => type !== "null");

  if (held.length > 0 && !held.includes("object")) {
    return unsupported(
      context,
      `the alternatives (oneOf/anyOf) are objects, and the schema is also held to "type": ${cited(held.map((type) => `"${type}"`).join(" or "))}, which none of them is`,
    );
  }

  const variants = records.map((branch) =>
    withUnkept(branch, objectShape(branch, { ...context, trail }), context),
  );
  const within = resolved.flatMap((branch) => {
    const pin = pinnedValue(
      own(propertiesOf(branch.record), discriminator),
      context.root,
      branch.trail,
    );

    return alternativesWithin(branch.record, `"${cited(discriminator)}" is ${shown(pin)}`, context);
  });

  return {
    shape: { kind: "union", discriminator, variants: variants.map((variant) => variant.shape) },
    diagnostics: [
      ...besideAlternatives(record, records, discriminator, context),
      ...within,
      ...variants.flatMap((variant) => variant.diagnostics),
    ],
  };
};

const shapeOfRecord = (record: JsonRecord, context: Context, trail: readonly unknown[]): Shaped =>
  withUnkept(record, shapeByKeyword(record, context, trail), context);

const shapeByKeyword = (
  record: JsonRecord,
  context: Context,
  trail: readonly unknown[],
): Shaped => {
  const inner: Context = { ...context, trail };
  const fixed = own(record, "const");
  const values = own(record, "enum");

  // A value pinned to one that is not among the options listed for it: no
  // value is both, as none is in two lists of options with nothing in common.
  // `const` used to be read first and the list never looked at, so a schema
  // that refuses everything came out as a choice of one.
  if (
    fixed !== undefined &&
    Array.isArray(values) &&
    !values.some((value: unknown) => same(value, fixed))
  ) {
    return unsupported(
      inner,
      `the schema pins the value to ${shown(fixed)} and lists options (${cited(values.map(shown).join(", "))}) it is not among, so no value is allowed`,
    );
  }
  if (fixed !== undefined) return enumShape(record, [fixed], inner);
  if (Array.isArray(values)) return enumShape(record, values, inner);

  const alternatives = own(record, "oneOf") ?? own(record, "anyOf");

  // A file of one of several types, as Zod writes `z.file().mime([...])`:
  // the format beside alternatives that each say a type and nothing else.
  // Read as alternatives it was a choice with nothing to choose by, and the
  // reason given for generating nothing was that, and not that it is a file.
  const types = Array.isArray(alternatives) ? mediaTypesOf(alternatives) : undefined;

  if (types !== undefined && isBinary(record)) {
    return { shape: { kind: "file", multiple: false, accept: types }, diagnostics: [] };
  }

  if (Array.isArray(alternatives) && alternatives.length > 0) {
    return alternativesShape(record, alternatives, inner, trail);
  }

  // `type` is frequently omitted where a structural keyword makes it obvious.
  const type =
    own(record, "type") ??
    (isRecord(own(record, "properties"))
      ? "object"
      : own(record, "items") !== undefined
        ? "array"
        : undefined);

  switch (type) {
    case "string":
      return stringShape(record, inner);
    case "number":
    case "integer":
      return numberShape(record, inner);
    case "boolean":
      return { shape: { kind: "boolean" }, diagnostics: [] };
    case "object":
      return objectShape(record, inner);
    case "array":
      return arrayShape(record, inner);
    // Deliberately a subset: only the JSON Schema types a form can bind. `null`
    // alone and an absent type (which accepts anything) have no control.
    default:
      return unsupported(
        inner,
        type === undefined
          ? "the schema sets no type, so any value is allowed"
          : `type "${cited(String(type))}" has no control`,
      );
  }
};

/** A resolved schema's shape, with what was passed over in resolving it said first. */
const shapeOfResolved = (resolved: Resolved, context: Context): Shaped => {
  const shaped = shapeOfRecord(resolved.record, context, resolved.trail);

  return {
    shape: shaped.shape,
    diagnostics: [
      ...unreadSaid(resolved.unread, shaped.shape.kind, context),
      ...shaped.diagnostics,
    ],
  };
};

const shapeOf = (schema: unknown, context: Context): Shaped & Readonly<{ nullable: boolean }> => {
  const normalized = normalize(schema, context.root, inside(context.trail));

  return normalized.kind === "unsupported"
    ? { ...unsupported(context, normalized.reason, normalized.code), nullable: false }
    : { ...shapeOfResolved(normalized, context), nullable: normalized.nullable };
};

/**
 * What a field that holds another record's key is called, where its schema
 * gives it no title: its name without the `Id` it ends in. `roomId` is
 * "Room", since the picker drawn for it shows the room by what it is known by
 * and the key is nowhere on the page. "Room Id" over a list of rooms' names
 * was the one place the key showed, and every schema written here that had
 * such a field had been given a title to take it away.
 *
 * Only where there is a word before it. A field named `id` alone has nothing
 * else to be called.
 */
const labelOfPointer = (name: string): string => {
  const words = (labelFromName(name) || name).split(" ");

  return words.length > 1 && words[words.length - 1] === "Id"
    ? words.slice(0, -1).join(" ")
    : words.join(" ");
};

/**
 * The record a field says its value is the key of.
 *
 * Read from the field's own schema once references and `allOf` are resolved
 * away, so a key type defined once (`$defs/CustomerId`) can say it for every
 * field that is one. Which resources there are is not known here, so the name
 * is carried as written and checked where they are known. What is checked
 * here is what one schema can be wrong about alone: a value that is no name.
 */
const referenceOf = (
  record: JsonRecord,
  context: Context,
): Readonly<{ reference?: FieldReference; diagnostics: readonly Diagnostic[] }> => {
  const named = own(record, REFERENCES);
  const resource = stringOf(named);

  return {
    ...(resource === undefined ? {} : { reference: { resource } }),
    diagnostics:
      named !== undefined && resource === undefined
        ? [
            diagnose(
              context,
              "schema/keyword-unusable",
              `"${REFERENCES}" names the resource a field's value is the key of, as text ("Customer"), and here it is ${JSON.stringify(named)}.`,
              "error",
            ),
          ]
        : [],
  };
};

/**
 * Which caller a field says the server fills it with.
 *
 * Read where `referenceOf` reads, and for its reason: a type defined once
 * (`$defs/Author`) can say it for every field that is one. What is checked
 * here is the word. It is one of a closed list (`FIELD_CALLERS`), and any
 * other value is refused and not passed over: `"owner"` or `true` left
 * unread would be a field its author believes the server fills, sent by
 * whoever likes and holding whatever they wrote. Whether the field can be
 * filled at all (it is a record's own, required, read-only text, and the
 * project knows who is calling) is asked where a resource is read.
 */
const callerOf = (
  record: JsonRecord,
  context: Context,
): Readonly<{ caller?: FieldCaller; diagnostics: readonly Diagnostic[] }> => {
  const said = own(record, CALLER);
  const caller = FIELD_CALLERS.find((word) => word === said);

  return {
    ...(caller === undefined ? {} : { caller }),
    diagnostics:
      said !== undefined && caller === undefined
        ? [
            diagnose(
              context,
              "schema/keyword-unusable",
              `"${CALLER}" says which caller the server writes into a field, in one word (${FIELD_CALLERS.map((word) => `"${word}"`).join(", ")}), and here it is ${typeof said === "string" ? `"${legible(said)}"` : (JSON.stringify(said) ?? String(said))}.`,
              "error",
            ),
          ]
        : [],
  };
};

/**
 * The moves a field says its value may make, where it is a record's state.
 *
 * Read where `referenceOf` reads, and for its reason: a type defined once
 * (`$defs/Status`) can say them for every field that is one. What is checked
 * here is the shape alone: an object, each of whose values is a list of text.
 * Anything else is refused and not passed over. A list where the object
 * should be, or one word where a list should be, left unread would be a field
 * its author believes the server holds to its moves, changed by whoever likes
 * to whatever they wrote.
 *
 * The answer is a list of pairs and never the object: see `FieldMove`. The
 * keys are read with `Object.entries`, which gives an object's own keys and
 * so gives `__proto__` where a JSON document wrote it. Whether each word is
 * one of the field's, and the rest of what the keyword takes of a field, is
 * asked where a resource is read. A word with an empty list makes no pair,
 * and is handed on beside them (`movesEmpty`) so that it is asked about too.
 */
const movesOf = (
  record: JsonRecord,
  context: Context,
): Readonly<{
  moves?: readonly FieldMove[];
  movesEmpty?: readonly string[];
  diagnostics: readonly Diagnostic[];
}> => {
  const said = own(record, MOVES);

  if (said === undefined) return { diagnostics: [] };

  const shown = JSON.stringify(said) ?? String(said);
  const refused = (what: string): readonly Diagnostic[] => [
    diagnose(
      context,
      "schema/keyword-unusable",
      `"${MOVES}" says which word of a field may follow which, as an object: each word with the list of the words that may follow it ({ "draft": ["submitted"], "submitted": ["approved", "rejected"] }), and here ${what}.`,
      "error",
    ),
  ];

  if (!isRecord(said)) return { diagnostics: refused(`it is ${legible(shown)}`) };

  const entries = Object.entries(said);
  const unlisted = entries.filter(
    ([, to]) =>
      !Array.isArray(to) || !(to as readonly unknown[]).every((word) => typeof word === "string"),
  );
  const emptied = entries.flatMap(([from, to]) =>
    Array.isArray(to) && to.length === 0 ? [from] : [],
  );

  return unlisted.length > 0
    ? {
        diagnostics: refused(
          `${unlisted.map(([from]) => `"${legible(from)}"`).join(", ")} ${unlisted.length === 1 ? "is" : "are"} not followed by a list of text. A word that nothing may follow is left out, or given an empty list`,
        ),
      }
    : {
        moves: entries.flatMap(([from, to]) =>
          (to as readonly string[]).map((word) => ({ from, to: word })),
        ),
        ...(emptied.length === 0 ? {} : { movesEmpty: emptied }),
        diagnostics: [],
      };
};

/**
 * What a field says of its value being no other record's.
 *
 * Read where `referenceOf` reads, and for its reason. What is checked here is
 * what one schema can be wrong about alone: a value that is neither `true` nor
 * a list of names, a list with nothing in it, a name twice, the field's own
 * name. `false` is refused with the rest: it is not the default spelled out
 * but a rule somebody took for a switch, and a keyword that says nothing is
 * better left off. Whether each name is a field is asked where a resource is
 * read, which is where the fields are known.
 */
const uniqueOf = (
  name: string,
  record: JsonRecord,
  context: Context,
): Readonly<{ unique?: FieldUnique; diagnostics: readonly Diagnostic[] }> => {
  const said = own(record, UNIQUE);

  if (said === undefined) return { diagnostics: [] };
  if (said === true) return { unique: { within: [] }, diagnostics: [] };

  const refused = (what: string) => ({
    diagnostics: [
      diagnose(
        context,
        "schema/keyword-unusable",
        `"${UNIQUE}" is true, for a value no two records share, or a list of other fields of the record (["teamId"]), for a value no two records share that have the same value of each of those. Here ${what}.`,
        "error",
      ),
    ],
  });
  const shown = JSON.stringify(said) ?? String(said);

  if (
    !Array.isArray(said) ||
    !(said as readonly unknown[]).every((entry) => typeof entry === "string")
  ) {
    return refused(`it is ${legible(shown)}`);
  }

  const within = said as readonly string[];
  const twice = [...new Set(within.filter((entry, at) => within.indexOf(entry) !== at))];

  return within.length === 0
    ? refused("the list is empty, which does not say whether the value is unique alone")
    : twice.length > 0
      ? refused(
          `${twice.map((entry) => `"${legible(entry)}"`).join(", ")} ${twice.length === 1 ? "is" : "are"} listed twice`,
        )
      : within.includes(name)
        ? refused("the list names the field itself, which is always one of those held together")
        : { unique: { within }, diagnostics: [] };
};

const fieldOf = (
  name: string,
  schema: unknown,
  isOptional: boolean,
  parent: Context,
): Readonly<{ field: FieldNode; diagnostics: readonly Diagnostic[] }> => {
  const context: Context = { ...parent, path: [...parent.path, name] };
  const normalized = normalize(schema, context.root, inside(context.trail));
  const record = normalized.kind === "schema" ? normalized.record : {};

  const shaped = !isAddressable(name)
    ? unsupported(
        context,
        `the property name "${cited(name)}" cannot be part of a dotted path (it is empty, numeric, "*", or contains a dot)`,
      )
    : name === PROTOTYPE_KEY
      ? unsupported(
          context,
          `the property name "${PROTOTYPE_KEY}" is the one JavaScript does not keep as a property: an object written with it is given a prototype, and holds no such key. So no rule of the schema's is kept for it, and the generated validator drops whatever is sent under it. Rename the property to have it kept`,
        )
      : // What the message promises is the validator's to keep: see where
        // `@formationjs/schema-zod` writes a field of such a name, and the
        // tests there that put both validators to a body with and without it.
        INHERITED_NAMES.includes(name)
        ? unsupported(
            context,
            `the property name "${cited(name)}" is one every JavaScript object already has, inherited, so generated TypeScript cannot tell the field left out from the function every object has under that name. No rule of the schema's is kept for it: the generated validator takes whatever is sent under it as it is, unchecked, and holds nothing under it where nothing is sent. Rename the property to have its rules kept`,
          )
        : normalized.kind === "unsupported"
          ? unsupported(context, normalized.reason, normalized.code)
          : shapeOfResolved(normalized, context);

  const defaultValue = own(record, "default");
  const pointed = referenceOf(record, context);
  const filled = callerOf(record, context);
  const moved = movesOf(record, context);
  const alone = uniqueOf(name, record, context);

  return {
    field: {
      path: context.path,
      label:
        stringOf(own(record, "title")) ??
        (pointed.reference === undefined ? labelFromName(name) || name : labelOfPointer(name)),
      optional: isOptional,
      nullable: normalized.kind === "schema" && normalized.nullable,
      ...optional("description", stringOf(own(record, "description"))),
      ...(defaultValue === undefined ? {} : { defaultValue }),
      ...optional("examples", examplesOf(record)),
      // Only `true` is carried: `readOnly: false` is the default spelled out,
      // and a non-boolean value is a malformed document, not a claim.
      ...(own(record, "readOnly") === true ? { readOnly: true } : {}),
      ...(pointed.reference === undefined ? {} : { references: pointed.reference }),
      ...(filled.caller === undefined ? {} : { caller: filled.caller }),
      ...(moved.moves === undefined ? {} : { moves: moved.moves }),
      ...(moved.movesEmpty === undefined ? {} : { movesEmpty: moved.movesEmpty }),
      ...(alone.unique === undefined ? {} : { unique: alone.unique }),
      shape: shaped.shape,
    },
    diagnostics: [
      ...shaped.diagnostics,
      ...pointed.diagnostics,
      ...filled.diagnostics,
      ...moved.diagnostics,
      ...alone.diagnostics,
    ],
  };
};

// ---- Entry ------------------------------------------------------------------

/** A name as an identifier, with an ending left off, where one is, unless it is all there is. */
const nameWithout = (ending: RegExp | undefined, raw: string | undefined): string => {
  const pascal = pascalCase(raw ?? "");
  const trimmed = ending === undefined ? pascal : pascal.replace(ending, "");

  return trimmed.length > 0 ? trimmed : pascal.length > 0 ? pascal : "Generated";
};

/** `profileSchema` / `Profile` / `profile_form` → `Profile`: the component adds its own `Form`. */
const formName = (raw: string | undefined): string => nameWithout(/(Schema|Form)$/, raw);

/**
 * `orderSchema` / `Order` → `Order`, and `Consent Form` → `ConsentForm`.
 *
 * A resource's name is what its table, its path and its type are called, and a
 * consent form is a thing to store. With `Form` left off, as it is for a
 * form's component, it came out as Consent with nothing said, a field that
 * pointed at it by its title found nothing, and it could not stand beside a
 * Consent. `Schema` is still left off: it says what the document is. A name
 * somebody gives (`--name`, `"name"` in a config) is taken whole, or there
 * would be no way to have one that ends so.
 */
const recordName = (raw: string | undefined, given: boolean): string =>
  nameWithout(given ? undefined : /Schema$/, raw);

/** What a schema calls itself, where that is not the name it was read as: see `FormIR.titled`. */
const titledAs = (raw: string | undefined, name: string): string | undefined => {
  const whole = nameWithout(undefined, raw);

  return whole === name ? undefined : whole;
};

/**
 * A required string with no minimum length accepts `""`. That is what the
 * schema says, so the form honors it — but it is rarely what the author meant,
 * and it is invisible until a blank form submits. One note for the whole form,
 * rather than one per field, keeps it readable on a 40-field schema.
 *
 * Not said of a field that holds another record's key
 * (`x-formation-references`). A blank is no record's key: the routes refuse
 * one in a record's own, since a key is the last part of its address, and a
 * write that names a record there is none of is refused at the field. So the
 * advice was empty for it, and headed every run of a project with such a field.
 *
 * Nor of a field no client sends (`readOnly`, and one the service writes the
 * caller into): no form leaves it blank, since no form holds it. It was said
 * of a message's author on every run of a chat app, to nobody's use.
 */
const blankAllowed = (
  fields: readonly FieldNode[],
  source: string | undefined,
): readonly Diagnostic[] => {
  const paths = flattenFields(fields)
    .filter(
      (field) =>
        field.shape.kind === "string" &&
        field.references === undefined &&
        field.readOnly !== true &&
        field.caller === undefined &&
        !field.optional &&
        !field.nullable &&
        field.shape.format === undefined &&
        field.shape.pattern === undefined &&
        (field.shape.min?.value ?? 0) === 0,
    )
    .map((field) => field.path.join("."));

  return paths.length === 0
    ? []
    : [
        {
          severity: "info",
          code: "schema/blank-allowed",
          message: `${paths.length} required text ${paths.length === 1 ? "field accepts" : "fields accept"} an empty string because the schema sets no minimum length: ${paths.join(", ")}.`,
          ...(source === undefined ? {} : { source }),
        },
      ];
};

/**
 * Whether a schema in a document is an object, which is what `fromJsonSchema`
 * asks of the one it is given. For whoever goes through all of a document's
 * schemas: one that is a word out of a list, or a list of something, was not
 * written to be a record, and that is not a fault in it to report.
 */
export const readsAsObject = (schema: unknown, document: unknown): boolean => {
  const normalized = normalize(schema, document, [schema]);

  return normalized.kind !== "unsupported" && looksLikeObject(normalized.record);
};

/**
 * The title a schema in a document has, its own or that of what it refers to, which is
 * what `fromJsonSchema` names a form by where nothing else names it. For whoever has to
 * know before the schema is read whether it says what it is. A document may be a
 * reference and the definitions beside it (many a generator of schemas writes one so),
 * and then the title is not where `selectSchema` looks for it.
 */
export const titleOf = (schema: unknown, document: unknown): string | undefined => {
  const normalized = normalize(schema, document, [schema]);

  return normalized.kind === "unsupported" ? undefined : stringOf(own(normalized.record, "title"));
};

/**
 * What is said of a root that lists alternatives beside its own properties.
 *
 * A form and a table are made from one list of fields, so a root is read as
 * the object it is and its `oneOf` or `anyOf` has no place to go. A list of
 * one never gets here: it was joined with the rest of the root (`itself`).
 * Below the root the alternatives are read, as a union, or refused by name,
 * but for those of an alternative (`alternativesWithin`); here they were
 * passed over with nothing said, and a schema whose whole point was the
 * choice came out as the few fields every choice shares.
 */
const alternativesPassedOver = (
  record: JsonRecord,
  fields: readonly FieldNode[],
  context: Context,
): readonly Diagnostic[] =>
  ALTERNATIVES.filter((keyword) => listAt(record, keyword).length > 0).map((keyword) =>
    diagnose(
      context,
      "schema/unsupported-node",
      `Not generated: the alternatives the schema lists at its root ("${keyword}"). ${
        fields.length === 0
          ? 'It has no "properties" beside them, so there are no fields.'
          : 'What is generated is the "properties" beside them, and a value that fits none of the alternatives is accepted.'
      } To have the choice generated, put it in a property of its own.`,
    ),
  );

export const fromJsonSchema = (
  document: unknown,
  options: JsonSchemaIngestOptions = {},
): Outcome<FormIR> => {
  const selection = selectSchema(document, options.select);
  const sourced = options.source === undefined ? {} : { source: options.source };

  if (selection.kind === "missing") {
    return failed([
      { severity: "error", code: "schema/unreadable", message: selection.message, ...sourced },
    ]);
  }

  // The names the document itself is written in, before any of it is read:
  // a keyword or a `required` entry with a character nobody can see is not
  // read wrongly but not read at all, so there is nothing later to ask.
  // What it says that is not a refusal (two keys of a discriminator's
  // mapping that are drawn alike) is said beside what is read.
  const misnamed = keywordNames(selection.schema, document, options.source);

  if (hasErrors(misnamed)) return failed(misnamed.filter((entry) => entry.severity === "error"));

  // Seeding the trail with the selected schema cuts a self-referential type
  // (`Tree.left: $ref Tree`) at its first recursion instead of its second.
  const context: Context = {
    root: document,
    path: [],
    trail: [selection.schema],
    source: options.source,
  };
  const normalized = normalize(selection.schema, document, context.trail);

  if (normalized.kind === "unsupported" || !looksLikeObject(normalized.record)) {
    return failed([
      {
        severity: "error",
        code: "schema/unreadable",
        message:
          normalized.kind === "unsupported"
            ? `The schema could not be read: ${normalized.reason}.`
            : "A form needs an object schema with properties at its root.",
        ...sourced,
      },
    ]);
  }

  const { fields, diagnostics } = fieldsOf(normalized.record, {
    ...context,
    trail: normalized.trail,
  });
  const all = [
    // The root is an object like any nested one, and states rules like one.
    ...unkept(normalized.record, "object", context),
    ...alternativesPassedOver(normalized.record, fields, context),
    ...diagnostics,
    ...blankAllowed(fields, options.source),
  ];
  const title = stringOf(own(normalized.record, "title"));
  const stated = options.name ?? options.exportedAs ?? selection.name ?? title;
  const name =
    options.record === true ? recordName(stated, options.name !== undefined) : formName(stated);
  const read = {
    name,
    // Nothing points at a form, so only a resource's is kept.
    ...optional("titled", options.record === true ? titledAs(stated, name) : undefined),
    ...optional("description", stringOf(own(normalized.record, "description"))),
    fields,
    ...optional("examples", examplesOf(normalized.record)),
  };
  // What the schema's text holds that cannot be seen: see `schema-text.ts` in
  // core. Asked here, at the end of the one reading every kind of schema goes
  // through (a Zod module and an OpenAPI document are both read by this
  // function), so no way in is left unasked.
  //
  // The name is asked about apart from the rest, and before it is made into
  // one. Making it keeps the letters and digits and drops what is between
  // them, so a title with a zero-width space in it gave a tidy name and no
  // sign that the title was not what it looked like.
  const namedAs = `The schema's name, "${legible(stated ?? "")}" (its title, the name it is selected by, or the one given for it)`;
  const text = [
    ...(stated === undefined
      ? []
      : [
          ...hiddenCharacters(stated, {
            place: namedAs,
            code: "schema/hidden-character",
            // A title is words and may well be in a language that writes with
            // such a character. Then it is the name that has to be given
            // apart, and the title stays what it is.
            wayOut:
              'Give the schema a plain name of its own (--name on the command line, "name" where a config file lists it). Its title is not the name then, and can stay as it is written.',
            ...sourced,
          }),
          ...notNormalized(stated, namedAs, [], options.source),
        ]),
    ...schemaTextDiagnostics({ ...read, diagnostics: [] }, options.source),
  ];

  // Refused whole, with nothing but the refusals: what else there was to say
  // is about a schema that has to be retyped before it is read again.
  if (hasErrors(text)) return failed(text.filter((entry) => entry.severity === "error"));

  // And so is one whose keyword of formation's own holds what it cannot mean
  // (`referenceOf`, `callerOf`, `movesOf`): read on, it would be a schema with a rule
  // left out.
  if (hasErrors(all)) return failed(all.filter((entry) => entry.severity === "error"));

  const said = [...all, ...misnamed, ...text];

  return ok({ ...read, diagnostics: said }, said);
};
