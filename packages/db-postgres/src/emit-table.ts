import type { Bound, Diagnostic, FieldNode, FieldShape } from "@formationjs/core";
import { commentText, holdsUnseen, LINE_FEED, splitWords, unseenEscaped } from "@formationjs/core";
import type { ManagedRole, Referrer, Resource, ResourceKey } from "@formationjs/resource";
import {
  fieldName,
  isInstant,
  requiredInRecord,
  statedDefault,
  uniqueFields,
} from "@formationjs/resource";

/**
 * A resource's Postgres table, read off the same description its API validates
 * by.
 *
 * The table carries what a table can enforce cheaply and exactly: types,
 * nullability, the key, enum membership, numeric bounds, text and list
 * lengths. What it cannot enforce the way the API does (a JavaScript regular
 * expression, a `multipleOf` on a float) is left to the API and *named*, in a
 * comment above the column and a diagnostic on the run. A constraint that
 * silently existed in one layer only is exactly the drift this generator
 * exists to remove, so the ones that must live in one layer are said out loud.
 *
 * Nested values are stored as `jsonb`. Splitting an order's lines into a child
 * table is a relational decision (what is the child's key, does it outlive its
 * parent) that the schema has not made, and guessing it would produce a second
 * table nobody asked for.
 *
 * The table is built as data first (`TableDefinition`) and printed second. The
 * data is what a migration compares: two definitions of a table, the one a
 * database has and the one the schema now describes, differ in ways that can be
 * listed, where two strings of DDL only differ.
 */

/** The file this emitter writes, relative to the resource's folder. */
export const TABLE_FILE = "table.sql";

/** How a field's value is held: one column of a scalar type, a Postgres array, or one jsonb document. */
export type ColumnStorage = "scalar" | "array" | "document";

export type Column = Readonly<{
  /** The property on a record, or the added key's name. */
  field: string;
  /** The column's name, unquoted. */
  name: string;
  storage: ColumnStorage;
  /** The column's SQL type as written, `text[]` and `jsonb` included. */
  type: string;
}>;

/**
 * A check constraint, by name. Named rather than left for Postgres to number,
 * because a migration has to be able to say which one it is dropping, and
 * "the second unnamed check on this column" is not something to say.
 */
export type Check = Readonly<{ name: string; expression: string }>;

/** One column as a database holds it: everything DDL says about it, as data. */
export type ColumnDefinition = Readonly<{
  name: string;
  type: string;
  nullable: boolean;
  /** A SQL expression, as written after `default`. */
  default?: string;
  primaryKey: boolean;
  /** Numbered by the database (`generated always as identity`). */
  identity: boolean;
  checks: readonly Check[];
}>;

/**
 * A column held to another table's key: what makes a record that points at
 * another one point at something. By name, as a check is, since a migration
 * has to say which one it drops.
 */
export type ForeignKey = Readonly<{
  name: string;
  column: string;
  /** The table pointed at, which may be this one. */
  table: string;
  /** Its key's column. */
  key: string;
}>;

/**
 * An index on one column. Only the ones a foreign key asks for so far:
 * Postgres indexes the key that is pointed at and not the column that points,
 * and without one every delete of a customer reads every order to learn that
 * none names it.
 */
export type Index = Readonly<{ name: string; column: string }>;

/**
 * A unique constraint: no two rows have the same values in all of these
 * columns. A row with a null in any of them is held apart from none, which is
 * what Postgres does where nothing else is said (`nulls distinct`).
 */
export type UniqueConstraint = Readonly<{ name: string; columns: readonly string[] }>;

export type TableDefinition = Readonly<{
  name: string;
  columns: readonly ColumnDefinition[];
  /**
   * Left out where there are none, and so absent from every snapshot written
   * before a column could be held to another table: read with `foreignKeysOf`.
   */
  foreignKeys?: readonly ForeignKey[];
  /** The same: read with `indexesOf`. */
  indexes?: readonly Index[];
  /** The same: read with `uniquesOf`. */
  uniques?: readonly UniqueConstraint[];
}>;

export const foreignKeysOf = (table: TableDefinition): readonly ForeignKey[] =>
  table.foreignKeys ?? [];

export const indexesOf = (table: TableDefinition): readonly Index[] => table.indexes ?? [];

export const uniquesOf = (table: TableDefinition): readonly UniqueConstraint[] =>
  table.uniques ?? [];

type Scalar = Extract<FieldShape, { kind: "string" | "number" | "boolean" | "date" | "enum" }>;

type Drafted = Readonly<{
  column: Column;
  definition: ColumnDefinition;
  comments: readonly string[];
  diagnostics: readonly Diagnostic[];
}>;

// ---- SQL text ---------------------------------------------------------------

/**
 * Always quoted, so a field named `order` or `user` is a column and not a keyword.
 *
 * The name is written as it stands, with no escape for a character nobody
 * can see, and needs none: what is given to this is a property's name, the
 * table's, or a constraint's made from the two, and such a character in a
 * name is refused before anything is written (`hiddenCharacters` in core's
 * `schema-text.ts`). An option, which may honestly hold one, is never an
 * identifier in SQL. It is only ever a string (`text`, below).
 */
export const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH = "\\";

/** A code point as Postgres's escape strings spell one: four digits, or eight after a capital U. */
const sqlEscape = (codePoint: number): string =>
  codePoint === 0xd
    ? `${BACKSLASH}r`
    : codePoint > 0xffff
      ? `${BACKSLASH}U${codePoint.toString(16).toUpperCase().padStart(8, "0")}`
      : `${BACKSLASH}u${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * What a SQL string literal holds as itself: what can be seen, a line break
 * and a tab.
 *
 * The tab is here because it always was. Every table this wrote before it
 * escaped anything has its tabs as tabs, and a default spelled another way
 * is, to whoever compares the two files, a default that changed. It is also
 * the one such character an editor shows.
 */
const SQL_KEEPS: readonly string[] = [LINE_FEED, "\t"];

/**
 * Text as a SQL string literal.
 *
 * The standard literal (`'...'`, a quote doubled) wherever it can hold the
 * text, which is every schema anybody means to write: it has no escapes, so
 * it holds exactly what is typed between the quotes, a line break and a tab
 * included. For such a text this is, to the byte, what was always written.
 *
 * It has no escapes, so it also has no way to write a character that cannot
 * be seen but as itself. Text with one (an option in Persian, a default with
 * a no-break space in it) is written as a Postgres escape string, `E'...'`,
 * with the character spelled out, and is the same value to the database. The
 * backslash is the escape there, so it is doubled.
 *
 * There is no escape for U+0000, in this or any literal: Postgres holds no
 * such character. A schema whose options have one is refused before this is
 * reached (`resource/option-unstorable`).
 */
const text = (value: string): string =>
  holdsUnseen(value, SQL_KEEPS)
    ? `E'${unseenEscaped(value.replace(/\\/g, BACKSLASH + BACKSLASH).replace(/'/g, "''"), sqlEscape, SQL_KEEPS)}'`
    : `'${value.replace(/'/g, "''")}'`;

/**
 * The pieces of a SQL expression that say where text starts and ends, each
 * tried in this order at each place: a quoted name, an escape string, a
 * standard literal, and then whatever else could begin something that holds
 * text (a lone quote, a dollar, the start of a comment).
 *
 * A quoted name is first, so that a quote inside a column's name is not
 * taken for the start of a literal.
 */
const PIECE = /"(?:[^"]|"")*"|E'(?:[^'\\]|''|\\[\s\S])*'|'(?:[^']|'')*'|["'$]|--|\/\*/g;

/**
 * An expression with a column renamed in it, as Postgres leaves a check when
 * its column is renamed: the name where it is a name, and not the same
 * characters inside the text a check compares with.
 *
 * `from` and `to` are quoted names (`ident`). Every place of `from` used
 * to be replaced, wherever it stood, so for a column `x` whose one value is
 * the text `"x"`, `"x" in ('"x"')` was foretold as `"y" in ('"y"')`: the
 * check the new column has, which the old one is not. The recipe for the
 * rename then left the old rule in force under the new rule's name.
 */
export const renamedIn = (expression: string, from: string, to: string): string =>
  expression.replace(PIECE, (piece) => (piece === from ? to : piece));

/** One thing inside an escape string as `sqlEscape` and `text` write it, and nothing else an escape string can hold. */
const WRITTEN = /''|\\\\|\\r|\\u[0-9A-F]{4}|\\U[0-9A-F]{8}|[^'\\]/g;

/** The code point an escape names, or `undefined` for a piece that is no such escape. */
const pointOf = (piece: string): number | undefined =>
  /^\\[uU]/.test(piece) ? Number.parseInt(piece.slice(2), 16) : undefined;

/** One piece of an escape string as the text it stands for. */
const unescaped = (piece: string): string => {
  const point = pointOf(piece);

  return point !== undefined
    ? String.fromCodePoint(point)
    : piece === "''"
      ? "'"
      : piece === BACKSLASH + BACKSLASH
        ? BACKSLASH
        : piece === `${BACKSLASH}r`
          ? "\r"
          : piece;
};

/** What an escape string holds, between its quotes. */
const bodyOf = (literal: string): string => literal.slice(2, -1);

/**
 * Whether an escape string is one this could have written: nothing in it
 * but what `WRITTEN` lists, and no code point that is none (zero, half a
 * surrogate pair, or past the last there is), which this never writes and
 * Postgres does not take.
 */
const isWritten = (literal: string): boolean => {
  const pieces = bodyOf(literal).match(WRITTEN) ?? [];

  return (
    pieces.join("") === bodyOf(literal) &&
    pieces.every((piece) => {
      const point = pointOf(piece);

      return (
        point === undefined ||
        (point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff))
      );
    })
  );
};

/** What may not stand straight before a quote, if the quote is to be read as written here: a letter, a digit, an ampersand, a dollar. */
const PREFIXED = /[\p{L}\p{N}_&$]$/u;

/**
 * What may not come after a string, if the string is to be read as written
 * here: nothing but blanks, and then another string.
 *
 * Postgres reads two strings with only a line break between them as one,
 * and reads the second by the rules of the first. `E'a'` and then, on the
 * next line, a standard string that spells a backslash and `u0041` is the
 * two letters `aA`; after `'a'` the same line is the seven characters as
 * they stand. Each piece is one this writes, and the two expressions were
 * called the same: every piece was judged alone, and what a piece means was
 * not its own to say. This never writes a string after a string, so an
 * expression that has one is not one whose meaning this knows.
 */
const CONTINUED = /^\s*[eE]?'/;

/**
 * Whether every piece of a SQL expression that holds text is one this wrote
 * and so knows the meaning of.
 *
 * Postgres has more ways to write a string than the two written here, and
 * more escapes than the five. `E'\x41'` is the letter A and `E'\101'` is
 * too; `U&'\0041'` is a third spelling, `$$A$$` a fourth, and `B'01'`
 * and `X'41'` are not text at all. This once read any escape it did not
 * know as the letter after the backslash, so `E'\x41'` was "the same" as
 * `'x41'`: a wrong answer, given with the confidence of a right one, in
 * the comparison that decides whether a migration is written. So it judges
 * only what it fully understands, and anything else is compared as text,
 * which errs toward a migration too many and never one too few.
 *
 * And a string is understood only where it stands alone: see `CONTINUED`.
 */
const isUnderstood = (sql: string): boolean =>
  [...sql.matchAll(PIECE)].every((found) => {
    const piece = found[0];
    const before = sql.slice(0, found.index);
    const alone = !CONTINUED.test(sql.slice(found.index + piece.length));

    return piece.startsWith('"') && piece.length > 1
      ? !before.endsWith("&")
      : piece.startsWith("E'")
        ? !PREFIXED.test(before) && isWritten(piece) && alone
        : piece.startsWith("'") && piece.length > 1
          ? !PREFIXED.test(before) && alone
          : // A quote that closes nothing, a dollar, a comment.
            false;
  });

/**
 * A SQL expression this wrote, with every escape string in it written as
 * the standard literal that holds the same text: the one spelling two
 * expressions are compared in. Only for an expression `isUnderstood` has
 * passed.
 */
const standardSpelling = (sql: string): string =>
  sql.replace(PIECE, (piece) =>
    piece.startsWith("E'")
      ? `'${bodyOf(piece).replace(WRITTEN, unescaped).replace(/'/g, "''")}'`
      : piece,
  );

/**
 * Whether two SQL expressions this wrote say the same thing, however each
 * spells the text in it.
 *
 * A literal has two spellings (see `text`), and which one a text gets has
 * changed: a default with a no-break space in it was written as itself by
 * every version before the one that escapes it. The record of a table as it
 * was last migrated holds the old spelling, and compared letter for letter
 * with the new one it is a default that changed, a migration that sets it to
 * the value it already has, and a check dropped and added again. So they are
 * compared as what they say, where both are written in the two spellings
 * this writes; and letter for letter where either is not (`isUnderstood`).
 */
export const sameSql = (left: string, right: string): boolean =>
  left === right ||
  (isUnderstood(left) && isUnderstood(right) && standardSpelling(left) === standardSpelling(right));

const literal = (value: string | number | boolean): string =>
  typeof value === "string" ? text(value) : String(value);

/**
 * A `--` comment ends at the line break, so one inside the text would end it
 * early. And a comment has no escapes, so what cannot be seen in the text is
 * written as its number (core's `commentText`): a description is shown here
 * to whoever reads the table, and is never read back from here.
 */
const commentSafe = (value: string): string => commentText(value.replace(/\s+/g, " ").trim());

/**
 * A name's words, split where camelCase, an acronym or a separator ends one,
 * in any script.
 *
 * Core's `splitWords` is the same split over ASCII alone, which is right for
 * what it names (TypeScript identifiers) and wrong here. A property called
 * `名前` or `Größe` has no ASCII letters to keep, so it folded to nothing and
 * every such column was called `field`, then `field_2`, in whatever order the
 * schema listed them. Identifiers are always quoted in the SQL this emits, so
 * a column can keep the letters and digits of any alphabet, and a schema
 * written in Japanese gets columns that say what they hold. For a name that
 * is ASCII the two splits agree, so no existing column is renamed.
 *
 * Marks (`\p{M}`) are kept with the letters they belong to: without them a
 * name in a script that writes its vowels as marks would lose them.
 */
const words = (name: string): readonly string[] =>
  name
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((part) => part.length > 0);

/**
 * The name a field's column starts from: its words in lower case, joined by
 * an underscore. Exported for what reads a table back into a schema (`formation
 * schemas`), which has to know which property name gives a column's name back.
 */
export const snake = (name: string): string =>
  words(name)
    .map((word) => word.toLowerCase())
    .join("_");

// ---- Types ------------------------------------------------------------------

const INT4_MIN = -2147483648;
const INT4_MAX = 2147483647;

/**
 * `integer` only when the schema's own bounds prove every value fits in 32
 * bits. Otherwise `bigint`: the API accepts any safe integer, and a table that
 * rejected a value its own API had just validated would be a 500 with no
 * explanation.
 */
const integerType = (min: Bound | undefined, max: Bound | undefined): string =>
  min !== undefined && max !== undefined && min.value >= INT4_MIN && max.value <= INT4_MAX
    ? "integer"
    : "bigint";

const numbersOf = (values: readonly (string | number)[]): readonly number[] =>
  values.filter((value): value is number => typeof value === "number");

// Whether a date is stored with its time of day is `isInstant`, which is the
// resource's to say and not this module's: a list is put in order by the same
// rule, in memory as in a table. It is exported from here as it always was.
export { isInstant };

/**
 * The column type for a value that fits in one. `undefined` for an enum that
 * mixes text and numbers: no single column type holds both.
 */
const scalarType = (shape: Scalar): string | undefined => {
  // No `default` arm: a new scalar has to say what Postgres calls it.
  switch (shape.kind) {
    case "string":
      return shape.format === "uuid" ? "uuid" : "text";
    case "number":
      // `double precision` is the type a JSON number already is, so a value
      // round-trips exactly. `numeric` would be the better type for money,
      // and a schema that means money cannot say so yet.
      return shape.integer ? integerType(shape.min, shape.max) : "double precision";
    case "boolean":
      return "boolean";
    case "date":
      return isInstant(shape) ? "timestamptz" : "date";
    case "enum": {
      const values = shape.options.map((option) => option.value);
      const numbers = numbersOf(values);

      return numbers.length === 0
        ? "text"
        : numbers.length < values.length
          ? undefined
          : // Whole numbers a double holds exactly, and not merely whole ones.
            // `1e21` is whole and is past what a `bigint` holds, so a column
            // typed by "every option is an integer" refused the row its own
            // API had accepted, and a default of that option was DDL no
            // database takes. Such a list is one of doubles to everything
            // else that reads it (the validator compares numbers, and a Rust
            // reader holds the options as `f64` by this same test), so the
            // column is the type a JSON number already is. Refusing the
            // field instead would turn away a schema every other layer
            // serves exactly.
            numbers.every((value) => Number.isSafeInteger(value))
            ? // By its values, as a number is typed by its bounds: an option
              // past 32 bits is one the API accepts, so the column has to.
              numbers.every((value) => value >= INT4_MIN && value <= INT4_MAX)
              ? "integer"
              : "bigint"
            : "double precision";
    }
  }
};

const isScalar = (shape: FieldShape): shape is Scalar =>
  shape.kind === "string" ||
  shape.kind === "number" ||
  shape.kind === "boolean" ||
  shape.kind === "date" ||
  shape.kind === "enum";

// ---- Constraints ------------------------------------------------------------

/** A condition a column checks, and which of the schema's rules it is: `min`, `max_length`, `in`. */
type Rule = Readonly<{ rule: string; expression: string }>;

const lower = (column: string, bound: Bound): string =>
  `${column} ${bound.exclusive === true ? ">" : ">="} ${bound.value}`;

const upper = (column: string, bound: Bound): string =>
  `${column} ${bound.exclusive === true ? "<" : "<="} ${bound.value}`;

/**
 * Whether text is held to a length its column has no way to check: the
 * schema says one, and the column is not `text`.
 *
 * `char_length` is a function of text. A `uuid` column has none (`function
 * char_length(uuid) does not exist`), so a check written with it was a
 * `create table` Postgres refused, and the first migration of a schema that
 * said `format: uuid` beside `minLength: 1` did not run. Asked of the column's
 * type and not of the format, so that the next format given a type of its own
 * is covered by being given one.
 */
const lengthUnchecked = (shape: Extract<FieldShape, { kind: "string" }>): boolean =>
  scalarType(shape) !== "text" && ((shape.min?.value ?? 0) > 0 || shape.max !== undefined);

/** The conditions a column can check exactly as the API does. */
const rulesOf = (shape: FieldShape, column: string): readonly Rule[] => {
  // No `default` arm: a new shape has to say what, if anything, a table checks.
  switch (shape.kind) {
    case "string":
      // Only of a column that is text: see `lengthUnchecked`, which is how the
      // rule is then said to be the API's alone.
      return scalarType(shape) !== "text"
        ? []
        : [
            ...(shape.min !== undefined && shape.min.value > 0
              ? [
                  {
                    rule: "min_length",
                    expression: `char_length(${column}) >= ${shape.min.value}`,
                  },
                ]
              : []),
            ...(shape.max === undefined
              ? []
              : [
                  {
                    rule: "max_length",
                    expression: `char_length(${column}) <= ${shape.max.value}`,
                  },
                ]),
          ];
    case "number":
      return [
        ...(shape.min === undefined ? [] : [{ rule: "min", expression: lower(column, shape.min) }]),
        ...(shape.max === undefined ? [] : [{ rule: "max", expression: upper(column, shape.max) }]),
      ];
    case "enum":
      return [
        {
          rule: "in",
          expression: `${column} in (${shape.options.map((option) => literal(option.value)).join(", ")})`,
        },
      ];
    case "array":
      return [
        ...(shape.min !== undefined && shape.min.value > 0
          ? [{ rule: "min_items", expression: `cardinality(${column}) >= ${shape.min.value}` }]
          : []),
        ...(shape.max === undefined
          ? []
          : [{ rule: "max_items", expression: `cardinality(${column}) <= ${shape.max.value}` }]),
      ];
    case "boolean":
    case "date":
    case "file":
    case "object":
    case "union":
    case "unsupported":
      return [];
  }
};

/** Postgres keeps 63 bytes of an identifier and silently drops the rest. */
const IDENTIFIER_LIMIT = 63;

/**
 * A short, stable fingerprint (FNV-1a), for telling apart names that share
 * their first 63 bytes. Of whole characters: by its first half alone, one
 * emoji is another, and a table had two columns of one name.
 */
const fingerprint = (value: string): string =>
  [...value]
    .reduce(
      (hash, character) => Math.imul(hash ^ (character.codePointAt(0) ?? 0), 16777619) >>> 0,
      2166136261,
    )
    .toString(16)
    .padStart(8, "0");

/** How many bytes a character takes in UTF-8, which is what the limit counts. */
const utf8Bytes = (character: string): number => {
  const point = character.codePointAt(0) ?? 0;

  return point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
};

const byteLength = (value: string): number =>
  [...value].reduce((total, character) => total + utf8Bytes(character), 0);

/** As much of the start of `value` as fits in `room` bytes, in whole characters. */
const startOf = (value: string, room: number): string =>
  [...value].reduce<Readonly<{ kept: string; size: number; full: boolean }>>(
    (state, character) => {
      const size = state.size + utf8Bytes(character);

      return state.full || size > room
        ? { ...state, full: true }
        : { kept: state.kept + character, size, full: false };
    },
    { kept: "", size: 0, full: false },
  ).kept;

/** `base` and a fingerprint of `of`, cut so that the whole is an identifier Postgres keeps. */
const fingerprinted = (base: string, of: string): string =>
  `${startOf(base, IDENTIFIER_LIMIT - 9)}_${fingerprint(of)}`;

/**
 * A name Postgres keeps whole: itself, or its start and a fingerprint of all
 * of it. Counted in bytes, as Postgres counts, and not in characters: a name
 * in an alphabet that takes three bytes a letter is over the limit at twenty-two.
 */
const fitted = (name: string): string =>
  byteLength(name) <= IDENTIFIER_LIMIT ? name : fingerprinted(name, name);

/**
 * `orders_currency_in`. A name too long for Postgres is cut and given a
 * fingerprint of the whole, because two long names that Postgres truncated to
 * the same 63 bytes would be one constraint, and the second `create` would fail.
 */
const constraintName = (table: string, column: string, rule: string): string =>
  fitted(`${table}_${column}_${rule}`);

const named = (table: string, column: string, rules: readonly Rule[]): readonly Check[] =>
  rules.map((rule) => ({
    name: constraintName(table, column, rule.rule),
    expression: rule.expression,
  }));

/** The rules the schema states that this table does not check, in the schema author's words. */
const uncheckedOf = (shape: FieldShape): readonly string[] => {
  switch (shape.kind) {
    case "string":
      return [
        ...(lengthUnchecked(shape) ? ["its length"] : []),
        ...(shape.pattern === undefined ? [] : ["its pattern"]),
      ];
    case "number":
      return shape.step === undefined ? [] : [`being a multiple of ${shape.step}`];
    case "date":
      return shape.min === undefined && shape.max === undefined ? [] : ["its date range"];
    case "array":
      return isScalar(shape.of) && rulesOf(shape.of, "x").length + uncheckedOf(shape.of).length > 0
        ? ["the rules on each item"]
        : [];
    case "boolean":
    case "enum":
    case "file":
    case "object":
    case "union":
    case "unsupported":
      return [];
  }
};

/**
 * The schema's default as a SQL literal, when it is a value of the column's
 * own kind. `statedDefault` decides that, for the validator and the in-memory
 * repository as well, so the three cannot fill a field with different values.
 */
const defaultOf = (field: FieldNode): string | undefined => {
  const value = statedDefault(field);

  return value === undefined ? undefined : literal(value);
};

/**
 * The same default for a field stored as a document. Only one kind of field
 * has both: an enum that mixes text and numbers, whose values are scalars with
 * no column type to share, so the column is jsonb and the default is written
 * as the JSON it holds.
 *
 * It has to be stated here too, or the layers would part ways on exactly this
 * field: the in-memory repository fills a server-owned field from
 * `statedDefault`, and a column with no default would leave it null.
 */
const documentDefaultOf = (field: FieldNode): string | undefined => {
  const value = statedDefault(field);

  // `JSON.stringify` and not core's `jsonText`: what cannot be seen in the
  // JSON is escaped once, by `text`, as SQL spells it, so that the JSON the
  // database is given is the JSON it was always given and only the literal
  // around it is spelled differently (see `sameSql`).
  return value === undefined ? undefined : `${text(JSON.stringify(value))}::jsonb`;
};

const withDefault = (value: string | undefined): Readonly<{ default?: string }> =>
  value === undefined ? {} : { default: value };

// ---- Columns ----------------------------------------------------------------

/**
 * A column is nullable when a record may lack the field, or hold null in it.
 *
 * "May lack" is `requiredInRecord`, not `optional`: a field an authored
 * validator fills (`.default()`) may be left out of a request and is in every
 * record, so its column is `not null`. The record's type requires the field,
 * and a null read from a nullable column would have nothing to become.
 */
const nullable = (field: FieldNode): boolean => !requiredInRecord(field) || field.nullable;

const info = (
  code: "resource/stored-as-document" | "resource/constraint-not-enforced",
  message: string,
  field: FieldNode,
): Diagnostic => ({ severity: "info", code, message, path: field.path });

const DOCUMENT_KINDS: Readonly<Record<Exclude<FieldShape["kind"], Scalar["kind"]>, string>> = {
  object: "a nested object",
  array: "a list of nested values",
  union: "a value with several possible shapes",
  file: "a file",
  unsupported: "a value the generator could not describe",
};

const documentColumn = (table: string, field: FieldNode, name: string): Drafted => {
  const shape = field.shape;
  const what = isScalar(shape) ? "an enum of mixed types" : DOCUMENT_KINDS[shape.kind];
  const todo =
    shape.kind === "unsupported"
      ? [`TODO(formation): ${commentSafe(shape.reason)}`]
      : shape.kind === "file"
        ? ["TODO(formation): a file belongs in bytea or object storage; jsonb is a placeholder"]
        : [];

  // A list keeps its length rule even as a document: jsonb can count its own
  // items, so "at least one line" does not have to be the API's word alone.
  const lengths: readonly Rule[] =
    shape.kind === "array"
      ? [
          ...(shape.min !== undefined && shape.min.value > 0
            ? [
                {
                  rule: "min_items",
                  expression: `jsonb_array_length(${ident(name)}) >= ${shape.min.value}`,
                },
              ]
            : []),
          ...(shape.max === undefined
            ? []
            : [
                {
                  rule: "max_items",
                  expression: `jsonb_array_length(${ident(name)}) <= ${shape.max.value}`,
                },
              ]),
        ]
      : [];

  return {
    column: { field: fieldName(field), name, storage: "document", type: "jsonb" },
    definition: {
      name,
      type: "jsonb",
      nullable: nullable(field),
      ...withDefault(documentDefaultOf(field)),
      primaryKey: false,
      identity: false,
      checks: named(table, name, lengths),
    },
    comments: [`${what}, stored as one document; the API validates what is inside`, ...todo],
    diagnostics: [
      info(
        "resource/stored-as-document",
        `"${fieldName(field)}" is ${what} and is stored as one jsonb column. Its contents are validated by the API, not by the table.`,
        field,
      ),
    ],
  };
};

const unchecked = (field: FieldNode): Pick<Drafted, "comments" | "diagnostics"> => {
  const rules = uncheckedOf(field.shape);

  return rules.length === 0
    ? { comments: [], diagnostics: [] }
    : {
        comments: [`not checked here, only by the API: ${rules.join(", ")}`],
        diagnostics: [
          info(
            "resource/constraint-not-enforced",
            `"${fieldName(field)}": ${rules.join(" and ")} ${rules.length === 1 ? "is" : "are"} checked by the API's validator and not by the table.`,
            field,
          ),
        ],
      };
};

/**
 * Today, as a database stamps a day with no time: the day it is in UTC.
 *
 * Not `current_date`, which is the day in the session's own time zone. Every
 * instant here is in UTC, and the repositories that keep records in memory
 * stamp the UTC day: a session set to any other zone would stamp a different
 * day for some hours of each one, and a list asked for a range of days would
 * then hold different records by which repository had stamped them.
 */
export const UTC_TODAY = "(now() at time zone 'UTC')::date";

/** `default now()` for a timestamp the server stamps, so a row written past the API still gets one. */
const stampDefault = (field: FieldNode, role: ManagedRole | undefined): string | undefined =>
  (role === "created-at" || role === "updated-at") && field.shape.kind === "date"
    ? isInstant(field.shape)
      ? "now()"
      : UTC_TODAY
    : undefined;

const dataColumn = (
  table: string,
  field: FieldNode,
  name: string,
  role: ManagedRole | undefined,
): Drafted => {
  const shape = field.shape;
  const column = ident(name);

  if (isScalar(shape)) {
    const type = scalarType(shape);

    if (type === undefined) return documentColumn(table, field, name);

    return {
      column: { field: fieldName(field), name, storage: "scalar", type },
      definition: {
        name,
        type,
        nullable: nullable(field),
        ...withDefault(stampDefault(field, role) ?? defaultOf(field)),
        primaryKey: false,
        identity: false,
        checks: named(table, name, rulesOf(shape, column)),
      },
      ...unchecked(field),
    };
  }

  // A list of dates is the one list of scalars kept as a document. Reading a
  // date back in the form a record holds it takes a conversion per value, which
  // a single column can be given in a query and an array's items cannot.
  if (shape.kind === "array" && isScalar(shape.of) && shape.of.kind !== "date") {
    const itemType = scalarType(shape.of);

    if (itemType === undefined) return documentColumn(table, field, name);

    return {
      column: { field: fieldName(field), name, storage: "array", type: `${itemType}[]` },
      definition: {
        name,
        type: `${itemType}[]`,
        nullable: nullable(field),
        primaryKey: false,
        identity: false,
        checks: named(table, name, rulesOf(shape, column)),
      },
      ...unchecked(field),
    };
  }

  return documentColumn(table, field, name);
};

const KEY_COLUMN_TYPES: Readonly<Record<Resource["key"]["type"], string>> = {
  uuid: "uuid",
  string: "text",
  integer: "bigint",
};

/**
 * The key's column. A server-minted key gets a default that mints it, so the
 * table is correct on its own: an insert from a migration script or a console
 * gets a key the same way one through the API does.
 */
const keyDefinition = (
  table: string,
  resource: Resource,
  name: string,
  declared: FieldNode | undefined,
): ColumnDefinition => {
  const type = KEY_COLUMN_TYPES[resource.key.type];
  const minted = resource.key.mintedBy === "server";
  const base = { name, type, nullable: false, primaryKey: true };
  // A uuid has no rules of its own to check; text and numbers may.
  const checks =
    declared === undefined || resource.key.type === "uuid"
      ? []
      : named(table, name, rulesOf(declared.shape, ident(name)));

  // No `default` arm: a new key type has to say how its column is minted.
  switch (resource.key.type) {
    case "uuid":
      return {
        ...base,
        ...withDefault(minted ? "gen_random_uuid()" : undefined),
        identity: false,
        checks,
      };
    case "string":
      return {
        ...base,
        ...withDefault(minted ? "gen_random_uuid()::text" : undefined),
        identity: false,
        checks,
      };
    // `always`, not `by default`. Under `by default` an insert that brings its
    // own key is accepted without moving the sequence, and the collision
    // surfaces later, on some unrelated insert, as a duplicate key. `always`
    // refuses the explicit key where it is written; an import that really
    // means to bring keys says so with `overriding system value`.
    case "integer":
      return { ...base, identity: minted, checks: minted ? [] : checks };
  }
};

type Naming = Readonly<{
  /** The key's column. */
  key: string;
  /** A column per field that is not the key, in field order. */
  others: readonly string[];
  diagnostics: readonly Diagnostic[];
}>;

const quoted = (name: string): string => `"${name}"`;

/**
 * The columns Postgres gives every table itself. A table cannot have a column
 * of its own under one of these names, and quoting the name does not make it
 * one: `create table` fails with "column name conflicts with a system column
 * name".
 *
 * So a field that folds to one is given another column, by the rule for a
 * name that cannot be used plain (its fold and a fingerprint of the field's
 * own name), and keeps its name everywhere a client sees it. That also keeps
 * a promise the repository relies on: it reads a row's version as `xmin`
 * beside the row's own columns, and can only do that because no column of the
 * table is called `xmin`.
 */
const SYSTEM_COLUMNS: readonly string[] = ["tableoid", "xmin", "cmin", "xmax", "cmax", "ctid"];

/**
 * What is put after a field's name before its fingerprint is taken, where the
 * fingerprint of the name alone is the one in the key's column (see `naming`).
 * The one character a name is least likely to have in it: a second field
 * whose name is the first's and this would take the same fingerprint, which
 * is the chance any two fingerprints have of being one, and no more.
 */
const BESIDE_KEY = "\u0000";

/**
 * What each column is called. A column's name is a function of its own
 * field's name, and of nothing about where the field stands.
 *
 * It used to depend on position: names that folded to one (`firstName` and
 * `first_name`, or any two with no ASCII letter in them) were numbered in the
 * order the schema listed them, `first_name` and `first_name_2`. A migration
 * compares columns by name, so putting a field in, taking one out or moving
 * one renumbered the rest, and the next migration left the data where it was
 * while the fields moved on: each read whatever its new column happened to
 * hold. Nobody had renamed anything, and nothing said so.
 *
 * So where fields share a folded name, *every* one of them is named with a
 * fingerprint of its own field name, and none keeps the plain name. Letting
 * the first keep it would bring the position back (swap two fields and the
 * plain column changes hands); letting one that is "already snake_case" keep
 * it would hand it the column another field had been using alone. A plain
 * name is only ever used by a field that folds to it alone, so a column never
 * passes from one field to another without a migration that drops it. The key
 * is the one exception, and a safe one: it is chosen with `--key`, never by
 * position, so it keeps its plain name and whatever folds onto it gives way.
 *
 * A name with no letter or digit at all folds to nothing. It is `field` plus
 * its fingerprint whether or not another like it exists, for the same reason.
 *
 * A name that folds to one of Postgres's own columns (`SYSTEM_COLUMNS`) is
 * shared too, with a column no table can be without, and is named the same
 * way. That holds for the key as well, which otherwise keeps its plain name:
 * here there is no plain name for it to keep.
 *
 * And a key too long for Postgres is cut and given a fingerprint of its
 * fold, which is the name a field has if its own name is that fold: a key
 * `myLongName…` and a field `my_long_name…`, past 63 bytes, were one column
 * twice in a `create table` Postgres refuses, with nothing said. The key's
 * column is in tables that exist, so it stays as it is and the field gives
 * way, as a field does to a key everywhere else: its fingerprint is taken of
 * its name and a mark no field name has in it, which is still a function of
 * the field's own name and of nothing about where it stands.
 */
/**
 * The column a key is held in. From the key alone, so that a table that
 * points at another one names that one's key column as that one's own table
 * does, without being shown the rest of it.
 */
const keyColumnName = (key: ResourceKey): string => {
  const base = snake(key.name) || "id";

  return SYSTEM_COLUMNS.includes(base) ? fingerprinted(base, key.name) : fitted(base);
};

/**
 * A table's key as a field's column is named beside it: what the key's name
 * folds to, and the column it is held in. The two differ for a key that was
 * cut to what Postgres keeps, or that folds to a column of Postgres's own.
 */
type KeyNamed = Readonly<{ base: string; column: string }>;

const keyNamed = (key: ResourceKey): KeyNamed => ({
  base: snake(key.name) || "id",
  column: keyColumnName(key),
});

/**
 * A column that would be the key's own, named again from the field's name and
 * a mark no field's name holds: a field whose long name is cut to the same 63
 * bytes as a long key's, fingerprint and all, was a second column of the
 * key's name and a table Postgres refused.
 */
const besideKey = (key: KeyNamed, field: string, column: string): string =>
  column === key.column ? fingerprinted(snake(field) || "field", `${field}${BESIDE_KEY}`) : column;

/**
 * A field's column where no other field of its table folds to the same name:
 * from the field and the table's key alone. Asked of the key's fold and not
 * its column: a field that folds as the key does is sharing with it, whatever
 * the key's column came to be called.
 */
const columnAlone = (key: KeyNamed, field: string): string => {
  const base = snake(field);

  return besideKey(
    key,
    field,
    base === ""
      ? fingerprinted("field", field)
      : base === key.base || SYSTEM_COLUMNS.includes(base) || byteLength(base) > IDENTIFIER_LIMIT
        ? fingerprinted(base, field)
        : base,
  );
};

/** And where another does: by its fingerprint, whatever else is so. */
const columnShared = (key: KeyNamed, field: string): string =>
  besideKey(key, field, fingerprinted(snake(field) || "field", field));

/**
 * The names the foreign key from a field of another table can have, there
 * being two: which it is depends on that table's other fields, and a table
 * that is pointed at is not shown them. Whichever the key is called, it is
 * one of these and no other field's, so a statement it refused can be laid at
 * the right field without knowing which.
 */
export const constraintsFrom = (referrer: Referrer): readonly string[] => {
  const table = tableName(referrer.from);
  const key = keyNamed(referrer.from.key);

  return [...new Set([columnAlone(key, referrer.field), columnShared(key, referrer.field)])].map(
    (column) => constraintName(table, column, "fkey"),
  );
};

const naming = (resource: Resource): Naming => {
  const keyBase = snake(resource.key.name) || "id";
  const key = keyColumnName(resource.key);
  const fields = resource.fields.map(fieldName).filter((name) => name !== resource.key.name);
  const bases = fields.map(snake);
  const sharing = (base: string): readonly string[] =>
    fields.filter((_, index) => bases[index] === base);
  // The key's fold and not its column: a key that was cut, or that folds to
  // one of Postgres's own, has a column no field folds to, and a field that
  // folds as it does is still sharing with it.
  const shared = (base: string): boolean => base === keyBase || sharing(base).length > 1;
  const beside = keyNamed(resource.key);
  const named = (field: string, base: string): string =>
    sharing(base).length > 1 ? columnShared(beside, field) : columnAlone(beside, field);
  const others = fields.map((field, index) => named(field, bases[index] ?? ""));
  // One sentence for a name taken by Postgres, whoever asked for it. A base
  // that several fields share is left to the warning below, which already
  // says each of them is named by its fingerprint.
  const taken = (field: string, base: string, column: string): Diagnostic => ({
    severity: "warning",
    code: "resource/column-name-shared",
    message: `${quoted(field)} folds to the column name ${quoted(base)}, which Postgres keeps for a column of its own in every table, so no table can have one. The field's column is named with a fingerprint of the field's own name instead: ${quoted(column)}. The field is still ${quoted(field)} in the API. Rename it to give it a plain column name.`,
    path: [field],
  });

  return {
    key,
    others,
    diagnostics: [
      ...(SYSTEM_COLUMNS.includes(keyBase) ? [taken(resource.key.name, keyBase, key)] : []),
      ...fields.flatMap((field, index) => {
        const base = bases[index] ?? "";

        return SYSTEM_COLUMNS.includes(base) && !shared(base)
          ? [taken(field, base, named(field, base))]
          : [];
      }),
      ...[...new Set(bases)]
        .filter((base) => base !== "" && shared(base))
        .map((base) => {
          const group = sharing(base);
          const onKey = base === keyBase;

          return {
            severity: "warning" as const,
            code: "resource/column-name-shared" as const,
            message: `${[...group.map(quoted), ...(onKey ? [`the key ${quoted(resource.key.name)}`] : [])].join(" and ")} fold to one column name, ${quoted(base)}.${onKey ? (key === base ? " The key keeps it." : ` The key's column is ${quoted(key)}.`) : ""} So that no column can pass from one field to another when a field is added, removed or moved, ${group.length === 1 ? "the field's column is" : "each field's column is"} named with a fingerprint of the field's own name: ${group.map((field) => quoted(named(field, base))).join(", ")}. Rename a field to give it a plain column name.`,
            path: [group[0] ?? resource.key.name],
          };
        }),
    ],
  };
};

/**
 * The table's name, by the rule a column's name follows: the letters and
 * digits of any alphabet, and no longer than Postgres keeps. One resource
 * cannot see another's table, so two plurals that fold together are for
 * whatever puts the resources side by side to notice.
 */
export const tableName = (resource: Pick<Resource, "plural">): string =>
  fitted(snake(resource.plural) || "records");

const draft = (resource: Resource): readonly Drafted[] => {
  const table = tableName(resource);
  const key = resource.key;
  const named = naming(resource);
  const keyColumn = named.key;
  const declaredKey = resource.fields.find((field) => fieldName(field) === key.name);
  const others = resource.fields.filter((field) => fieldName(field) !== key.name);
  const names = named.others;
  const roleOf = (field: FieldNode): ManagedRole | undefined =>
    resource.managed.find((entry) => entry.name === fieldName(field))?.role;

  const keyDraft: Drafted = {
    column: {
      field: key.name,
      name: keyColumn,
      storage: "scalar",
      type: KEY_COLUMN_TYPES[key.type],
    },
    definition: keyDefinition(table, resource, keyColumn, declaredKey),
    // A client-minted key is ordinary data with rules of its own (a SKU's
    // pattern), and the ones a table cannot check are named like any other.
    ...(declaredKey === undefined || key.mintedBy === "server"
      ? { comments: [], diagnostics: [] }
      : unchecked(declaredKey)),
  };

  // The key leads, wherever the schema declared it: it is what every other
  // statement about this table will name first.
  return [
    keyDraft,
    ...others.map((field, index) =>
      dataColumn(table, field, names[index] ?? "field", roleOf(field)),
    ),
  ];
};

/**
 * A column together with the field it holds and why the server owns it, if it
 * does. `field` is absent for an added key, which the schema does not declare.
 */
export type MappedColumn = Readonly<{
  column: Column;
  field: FieldNode | undefined;
  role: ManagedRole | undefined;
}>;

/**
 * The table's columns with what a query needs to know about each, in column
 * order. The repository is emitted from this, the table from the same draft,
 * so a column cannot be named or typed one way in the DDL and another in the
 * statements that read and write it.
 */
export const mappedColumns = (resource: Resource): readonly MappedColumn[] =>
  draft(resource).map((entry) => ({
    column: entry.column,
    field: resource.fields.find((field) => fieldName(field) === entry.column.field),
    role: resource.managed.find((managed) => managed.name === entry.column.field)?.role,
  }));

/** The table's columns as data, for whatever else has to agree with them (a repository, a query). */
export const columnsOf = (resource: Resource): readonly Column[] =>
  draft(resource).map((entry) => entry.column);

/**
 * What holds each field that points at another record to that record: a
 * foreign key on the field's column, and an index on it.
 *
 * A field that points at a record holds that record's key, by the resource's
 * own rule, so its column is one column of a type the key's column compares
 * with: a `uuid` with a `uuid`, text with text, and an `integer` with the
 * `bigint` a whole-number key is always held in.
 */
const heldTo = (
  resource: Resource,
): Readonly<{ foreignKeys: readonly ForeignKey[]; indexes: readonly Index[] }> => {
  const table = tableName(resource);
  const columns = draft(resource).map((entry) => entry.column);
  const pointing = resource.references.flatMap((reference) => {
    const column = columns.find((candidate) => candidate.field === reference.field);

    return column === undefined ? [] : [{ reference, column: column.name }];
  });

  return {
    foreignKeys: pointing.map(({ reference, column }) => ({
      name: constraintName(table, column, "fkey"),
      column,
      table: tableName(reference.to),
      key: keyColumnName(reference.to.key),
    })),
    indexes: pointing.map(({ column }) => ({
      name: constraintName(table, column, "idx"),
      column,
    })),
  };
};

/**
 * This table's unique constraints, each with the field that states it: what a
 * write that one of them refused is laid at.
 *
 * Named as Postgres itself would for one column (`orders_name_key`). For
 * several, two underscores stand between the columns: a column's own name
 * never has two together (`snake`), so the constraint on `team` and `name` and
 * the one on a field `team_name` cannot be called the same.
 */
export const uniqueFieldConstraints = (
  resource: Resource,
): readonly Readonly<{ name: string; field: string; columns: readonly string[] }>[] => {
  const table = tableName(resource);
  const columns = draft(resource).map((entry) => entry.column);

  return (resource.uniques ?? []).map((unique) => {
    const on = uniqueFields(unique).flatMap((name) =>
      columns.filter((column) => column.field === name).map((column) => column.name),
    );

    return { name: constraintName(table, on.join("__"), "key"), field: unique.field, columns: on };
  });
};

/**
 * What this table's fields put in the one place Postgres keeps every index of
 * a schema, whichever table it is on: the index behind a unique constraint,
 * and the one on a field that points. A name is the table's and the column's
 * run together, so a field `ownersName` of `teams` and a field `name` of
 * `teams_owners` have one between them, and the second statement to use it
 * fails. Nothing here sees the other table, so it is for whatever puts the
 * resources side by side to notice, as two tables of one name are.
 *
 * Not a check or a foreign key: those are named within their own table.
 */
export const indexNames = (
  resource: Resource,
): readonly Readonly<{ name: string; field: string }>[] => {
  const table = tableName(resource);
  const columns = draft(resource).map((entry) => entry.column);

  return [
    ...uniqueFieldConstraints(resource).map(({ name, field }) => ({ name, field })),
    ...resource.references.flatMap((reference) =>
      columns
        .filter((column) => column.field === reference.field)
        .map((column) => ({
          name: constraintName(table, column.name, "idx"),
          field: reference.field,
        })),
    ),
  ];
};

/**
 * This table's foreign keys by name, with the field each is on: what a write
 * that one of them refused is laid at.
 */
export const foreignKeyFields = (
  resource: Resource,
): readonly Readonly<{ name: string; field: string }>[] => {
  const table = tableName(resource);
  const columns = draft(resource).map((entry) => entry.column);

  return resource.references.flatMap((reference) => {
    const column = columns.find((candidate) => candidate.field === reference.field);

    return column === undefined
      ? []
      : [{ name: constraintName(table, column.name, "fkey"), field: reference.field }];
  });
};

/**
 * Each field that points at another record, with its column and what the
 * column is held to: the table and the key column there. What a statement
 * that asks before it writes asks of each, as the foreign key would.
 */
export const pointingColumns = (
  resource: Resource,
): readonly Readonly<{ field: string; column: string; table: string; key: string }>[] => {
  const columns = draft(resource).map((entry) => entry.column);

  return resource.references.flatMap((reference) => {
    const column = columns.find((candidate) => candidate.field === reference.field);

    return column === undefined
      ? []
      : [
          {
            field: reference.field,
            column: column.name,
            table: tableName(reference.to),
            key: keyColumnName(reference.to.key),
          },
        ];
  });
};

/** The table as a database would hold it: what a migration compares. */
export const tableDefinition = (resource: Resource): TableDefinition => {
  const held = heldTo(resource);
  const uniques = uniqueFieldConstraints(resource).map(({ name, columns }) => ({ name, columns }));

  return {
    name: tableName(resource),
    columns: draft(resource).map((entry) => entry.definition),
    // Left out where there are none, so that a table that points at nothing
    // is written into a snapshot as it always was.
    ...(held.foreignKeys.length === 0 ? {} : held),
    ...(uniques.length === 0 ? {} : { uniques }),
  };
};

/**
 * A foreign key, added to a table that exists. Never written inside `create
 * table`: two tables may point at each other, and then neither can be created
 * first with its key in it. Added afterwards, the order tables are created in
 * does not matter.
 *
 * `on delete restrict`, said and not left to be the default: a row that is
 * pointed at is not deleted, and the repository answers that as a refusal
 * (`REFERENCED` in `emit-repository.ts`). It is the one rule there is.
 */
export const foreignKeySql = (table: string, key: ForeignKey): string =>
  `alter table ${ident(table)} add constraint ${ident(key.name)} foreign key (${ident(key.column)}) references ${ident(key.table)} (${ident(key.key)}) on delete restrict;`;

/**
 * A unique constraint, added to a table that exists, as a foreign key is: one
 * form for a table just created and for one that has rows. A constraint and
 * not a unique index, so that an error names it and a migration drops it by
 * that name.
 */
export const uniqueSql = (table: string, unique: UniqueConstraint): string =>
  `alter table ${ident(table)} add constraint ${ident(unique.name)} unique (${unique.columns.map(ident).join(", ")});`;

export const indexSql = (table: string, index: Index): string =>
  `create index ${ident(index.name)} on ${ident(table)} (${ident(index.column)});`;

/**
 * A column as DDL, after its name. One order, always: type, how it is
 * numbered, the key or its nullability, the default, the checks.
 */
export const columnSql = (column: ColumnDefinition): string =>
  [
    column.type,
    ...(column.identity ? ["generated always as identity"] : []),
    ...(column.primaryKey ? ["primary key"] : column.nullable ? [] : ["not null"]),
    ...(column.default === undefined ? [] : [`default ${column.default}`]),
    ...column.checks.map((check) => `constraint ${ident(check.name)} check (${check.expression})`),
  ].join(" ");

/**
 * A column inside `create table`: its definition on one line, then each check
 * on a line of its own beneath it, so a column with three rules reads as three
 * rules rather than as one line that runs off the screen.
 */
export const columnLines = (column: ColumnDefinition, indent: string): readonly string[] => [
  `${indent}${ident(column.name)} ${columnSql({ ...column, checks: [] })}`,
  ...column.checks.map(
    (check) => `${indent}  constraint ${ident(check.name)} check (${check.expression})`,
  ),
];

/**
 * `create table`, with any comment lines for a column written above it. The
 * comma that ends a column goes on its last line, which is its last check when
 * it has any.
 */
export const createTableSql = (
  table: TableDefinition,
  comments: (column: ColumnDefinition) => readonly string[] = () => [],
): string =>
  [
    `create table ${ident(table.name)} (`,
    ...table.columns.flatMap((column, index) => {
      const lines = columnLines(column, "  ");
      const last = index === table.columns.length - 1;

      return [
        ...comments(column).map((comment) => `  -- ${comment}`),
        ...lines.map((line, position) =>
          position === lines.length - 1 && !last ? `${line},` : line,
        ),
      ];
    }),
    ");",
  ].join("\n");

export type EmittedTable = Readonly<{ content: string; diagnostics: readonly Diagnostic[] }>;

export const emitTable = (resource: Resource): EmittedTable => {
  const drafted = draft(resource);
  const noun = splitWords(resource.name)
    .map((word) => word.toLowerCase())
    .join(" ");

  const table = tableDefinition(resource);
  const pointed = foreignKeysOf(table);
  const uniques = uniquesOf(table);

  return {
    content: [
      `-- One row per ${noun}.${resource.description === undefined ? "" : ` ${commentSafe(resource.description)}`}`,
      createTableSql(
        table,
        (column) => drafted.find((entry) => entry.definition.name === column.name)?.comments ?? [],
      ),
      "",
      ...(pointed.length === 0
        ? []
        : [
            "-- What it points at, and an index for each, since Postgres makes none for the",
            "-- column that points. Added once the table pointed at exists: in a database",
            "-- set up from the migrations they come after every table is created.",
            ...pointed.map((key) => foreignKeySql(table.name, key)),
            ...indexesOf(table).map((index) => indexSql(table.name, index)),
            "",
          ]),
      ...(uniques.length === 0
        ? []
        : [
            "-- What no two rows share. Text is compared letter for letter, and a row with a",
            "-- null in one of the columns is held apart from no other.",
            ...uniques.map((unique) => uniqueSql(table.name, unique)),
            "",
          ]),
    ].join("\n"),
    diagnostics: [
      ...naming(resource).diagnostics,
      ...drafted.flatMap((entry) => entry.diagnostics),
    ],
  };
};
