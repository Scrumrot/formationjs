import type { Statement, Token } from "./dump-tokens.js";

/**
 * What a schema dump says about tables, as data: the statements `pg_dump
 * --schema-only` writes about a table, read into one record per table.
 *
 * pg_dump does not say everything about a table where it creates it. The
 * column list comes first, and then, statements later, the key, each foreign
 * key, a serial column's default, an identity, a comment. So each statement
 * is read alone into the facts it states (`factsOf`), and the facts are
 * gathered into tables at the end (`readDump`). A fact about a table the
 * dump never created is dropped there, with nothing to say: it is a table
 * of another dump, or of a statement that could not be read and was said.
 *
 * Read: `CREATE TABLE`, the constraints and the defaults `ALTER TABLE` adds,
 * `CREATE UNIQUE INDEX`, `CREATE TYPE ... AS ENUM`, `CREATE DOMAIN`,
 * `COMMENT ON TABLE` and `COMMENT ON COLUMN`, `CREATE COLLATION`, only as far
 * as whether it can call two different texts equal, and `ALTER SEQUENCE ...
 * OWNED BY`, only as far as knowing that a column is filled by the database.
 * Everything else a dump holds (views, functions, other indexes, grants,
 * extensions, triggers) is passed over: none of it is a record's shape or a
 * rule its records are held to.
 *
 * Nothing here throws on what a statement says. One that cannot be read is
 * a fact of its own (`unread`), with the table's name where that much could
 * be read, and the run says so.
 */

/** A name as Postgres resolves it: unquoted words folded to lower case, quoted ones as written. */
export type QualifiedName = Readonly<{ schema: string; name: string }>;

/** Where a name says nothing of its schema, which is what a dump made with a search path does. */
const DEFAULT_SCHEMA = "public";

/** A column's type as the dump spells it. */
export type ColumnType = Readonly<{
  /**
   * The type's name, its words folded to lower case and joined by a space
   * (`character varying`, `timestamp with time zone`), and a user type's
   * schema before a dot (`public.ticket_state`).
   */
  name: string;
  /** What is in its parentheses: `120` of `character varying(120)`. */
  modifiers: readonly number[];
  /** A list of values: `text[]`, or `integer ARRAY`. */
  array: boolean;
  /** As written, for a message. */
  text: string;
}>;

/** What fills a column that a row leaves out. */
export type DefaultRead =
  /**
   * A value written out: `'open'::text`, `0`, `true`. `quoted` where it was
   * a string, which a number column may be given too (`'5'::numeric`).
   */
  | Readonly<{ kind: "literal"; value: string; quoted: boolean; text: string }>
  | Readonly<{ kind: "boolean"; value: boolean; text: string }>
  | Readonly<{ kind: "null"; text: string }>
  /**
   * Anything the database works out: `now()`, `gen_random_uuid()`, a
   * sequence's `nextval(...)`. `call` is the function or the keyword it
   * starts with, folded to lower case.
   */
  | Readonly<{ kind: "expression"; call: string; text: string }>;

export type CheckRead = Readonly<{
  /** The condition, inside the parentheses `CHECK` puts round it. */
  tokens: readonly Token[];
  /** As written, for a message. */
  text: string;
}>;

export type ForeignKeyRead = Readonly<{
  columns: readonly string[];
  table: QualifiedName;
  /** The columns pointed at. Empty where none are named, which means the other table's key. */
  references: readonly string[];
  /** `CASCADE`, `SET NULL`, and so on; left out where the dump states none. */
  onDelete?: string;
  onUpdate?: string;
  text: string;
}>;

/** A collation as a statement names it: with no schema where it says none, which is how a built-in one is written by hand. */
export type CollationName = Readonly<{ schema?: string; name: string }>;

/**
 * One thing a unique constraint or a unique index compares: a column, with
 * the collation and the operator class an index may give it, a column a
 * `WITHOUT OVERLAPS` compares by overlap and not by equality, or anything
 * else, which is an expression.
 */
export type UniqueElement =
  | Readonly<{ kind: "column"; name: string; collation?: CollationName; operators?: string }>
  | Readonly<{ kind: "overlap"; name: string }>
  | Readonly<{ kind: "expression"; text: string }>;

/** Values no two rows share, by whichever of its three forms the dump states them. */
export type UniqueRead = Readonly<{
  /** What a message calls it. Postgres holds a constraint by an index too, but only one of them is what the person wrote. */
  stated: "constraint" | "index";
  elements: readonly UniqueElement[];
  /** `NULLS NOT DISTINCT`: two rows with no value are two rows with the same one. */
  nullsNotDistinct: boolean;
  /** A partial index's condition, as written. */
  where?: string;
  /** `DEFERRABLE`: a transaction may have it asked at its end, and not at each write. */
  deferrable: boolean;
  /** As written, for a message. */
  text: string;
}>;

export type ColumnRead = Readonly<{
  name: string;
  type: ColumnType;
  /** The collation its text is compared by, where the dump states one. */
  collation?: CollationName;
  notNull: boolean;
  default?: DefaultRead;
  /** `GENERATED ... AS IDENTITY`: the database numbers it. */
  identity: boolean;
  /** `GENERATED ALWAYS AS (...)`: the database works it out from the rest of the row, as written. */
  generated?: string;
  /** Filled from a sequence the column owns: `OWNED BY`, or `serial` where the file was written by hand. */
  sequenced: boolean;
  comment?: string;
}>;

export type TableRead = Readonly<{
  name: QualifiedName;
  columns: readonly ColumnRead[];
  /** Every check, the ones written on a column among them: a check is about whatever it names. */
  checks: readonly CheckRead[];
  /** The key's columns, where it has one. */
  primaryKey?: readonly string[];
  foreignKeys: readonly ForeignKeyRead[];
  /** Every unique constraint and unique index, in the dump's order, one said twice among them twice. */
  uniques: readonly UniqueRead[];
  comment?: string;
  /** `PARTITION BY`: its rows are held in other tables. */
  partitioned: boolean;
  /** `INHERITS`: the dump lists its own columns only, and the rest are its parents'. */
  inherits: readonly QualifiedName[];
  /** A partition of another table: its rows are that table's. */
  partitionOf?: QualifiedName;
  /** `CREATE TABLE ... OF type`: its columns are a composite type's, which the dump lists elsewhere. */
  typed: boolean;
}>;

export type EnumRead = Readonly<{ name: QualifiedName; values: readonly string[] }>;

export type DomainRead = Readonly<{
  name: QualifiedName;
  type: ColumnType;
  collation?: CollationName;
  notNull: boolean;
  /** What the domain holds a value to, each as written. */
  checks: readonly string[];
}>;

/** A collation the database made for itself, and whether it calls two different texts equal (`deterministic = false`). */
export type CollationRead = Readonly<{ name: QualifiedName; deterministic: boolean }>;

/** A statement that was not read, and why: the run says each one. */
export type Unread = Readonly<{
  /** The table it creates, where so much of it could be read. */
  table?: QualifiedName;
  why: string;
}>;

export type DumpRead = Readonly<{
  tables: readonly TableRead[];
  enums: readonly EnumRead[];
  domains: readonly DomainRead[];
  collations: readonly CollationRead[];
  unread: readonly Unread[];
}>;

// ---- Tokens -----------------------------------------------------------------

const folded = (token: Token | undefined): string =>
  token === undefined ? "" : token.kind === "word" ? token.text.toLowerCase() : "";

const isWord = (token: Token | undefined, word: string): boolean => folded(token) === word;

const isSymbol = (token: Token | undefined, text: string): boolean =>
  token?.kind === "symbol" && token.text === text;

/** Where a run of words starts, every one of them in order: `NOT NULL`, `ADD GENERATED`. */
const wordsAt = (tokens: readonly Token[], at: number, words: readonly string[]): boolean =>
  words.every((word, offset) => isWord(tokens[at + offset], word));

/** A name: a word folded to lower case, or a quoted name as written. */
const nameOf = (token: Token | undefined): string | undefined =>
  token?.kind === "word"
    ? token.text.toLowerCase()
    : token?.kind === "quoted"
      ? token.text
      : undefined;

/** A dotted name from `at` on, its parts, and where what follows it starts. */
const dottedAt = (
  tokens: readonly Token[],
  at: number,
): Readonly<{ parts: readonly string[]; next: number }> => {
  const first = nameOf(tokens[at]);

  if (first === undefined) return { parts: [], next: at };

  // At most three parts (a database, a schema, a name; or a schema, a table,
  // a column), which is as many as Postgres has: a loop to any length would
  // be one more thing a file could make long.
  const second = isSymbol(tokens[at + 1], ".") ? nameOf(tokens[at + 2]) : undefined;
  const third =
    second !== undefined && isSymbol(tokens[at + 3], ".") ? nameOf(tokens[at + 4]) : undefined;

  return third !== undefined
    ? { parts: [first, second ?? "", third], next: at + 5 }
    : second !== undefined
      ? { parts: [first, second], next: at + 3 }
      : { parts: [first], next: at + 1 };
};

/** A table's or a type's name from its parts: the last two, the schema assumed where it is not said. */
const qualified = (parts: readonly string[]): QualifiedName | undefined => {
  const name = parts[parts.length - 1];

  return name === undefined
    ? undefined
    : {
        schema: parts.length > 1 ? (parts[parts.length - 2] ?? DEFAULT_SCHEMA) : DEFAULT_SCHEMA,
        name,
      };
};

/** Where the parenthesis opened at `open` closes, or -1 where it never does. */
const closing = (tokens: readonly Token[], open: number): number => {
  const depth = tokens[open]?.depth ?? 0;
  const found = tokens
    .slice(open + 1)
    .findIndex((token) => isSymbol(token, ")") && token.depth === depth);

  return found === -1 ? -1 : open + 1 + found;
};

/** What is inside the parentheses opened at `open`, or `undefined` where they never close. */
const inside = (tokens: readonly Token[], open: number): readonly Token[] | undefined => {
  const close = isSymbol(tokens[open], "(") ? closing(tokens, open) : -1;

  return close === -1 ? undefined : tokens.slice(open + 1, close);
};

/**
 * Tokens split at a symbol that stands at `depth`. The groups are this
 * reduce's own and are pushed to.
 */
const splitBy = (
  tokens: readonly Token[],
  symbol: string,
  depth: number,
): readonly (readonly Token[])[] =>
  tokens.length === 0
    ? []
    : tokens.reduce<Token[][]>(
        (groups, token) => {
          if (isSymbol(token, symbol) && token.depth === depth) {
            groups.push([]);
          } else {
            groups[groups.length - 1]?.push(token);
          }

          return groups;
        },
        [[]],
      );

/** Tokens split at a comma that stands at `depth`: the columns of a table, the values of a list. */
const splitAt = (tokens: readonly Token[], depth: number): readonly (readonly Token[])[] =>
  splitBy(tokens, ",", depth);

/** The keywords pg_dump writes a space after, before a parenthesis. */
const SPACED = new Set([
  "check",
  "key",
  "any",
  "all",
  "in",
  "as",
  "enum",
  "by",
  "values",
  "inherits",
  "unique",
  "distinct",
  "where",
  "include",
  "btree",
  "exclude",
  "and",
  "or",
  "not",
]);

/** Tokens back into SQL, for a message: near enough to how they were written to be found in the file. */
export const sqlText = (tokens: readonly Token[]): string =>
  tokens
    .map((token, at) => {
      const text =
        token.kind === "string"
          ? `'${token.text.replace(/'/g, "''")}'`
          : token.kind === "quoted"
            ? `"${token.text.replace(/"/g, '""')}"`
            : token.kind === "dollar"
              ? "$$...$$"
              : token.text;
      const before = tokens[at - 1];
      const tight =
        at === 0 ||
        isSymbol(before, "(") ||
        isSymbol(before, ".") ||
        isSymbol(before, "::") ||
        isSymbol(before, "[") ||
        isSymbol(token, ")") ||
        isSymbol(token, ",") ||
        isSymbol(token, ".") ||
        isSymbol(token, "::") ||
        isSymbol(token, "[") ||
        isSymbol(token, "]") ||
        // A call: a name and its opening parenthesis. Not a keyword before
        // one, which pg_dump spaces: `CHECK (`, `ANY (`, `FOREIGN KEY (`.
        (isSymbol(token, "(") &&
          (before?.kind === "quoted" ||
            (before?.kind === "word" && !SPACED.has(before.text.toLowerCase()))));

      return tight ? text : ` ${text}`;
    })
    .join("");

/** Names in parentheses, `(order_id, line_no)`: `undefined` where any is not a plain name. */
const nameList = (tokens: readonly Token[], open: number): readonly string[] | undefined => {
  const within = inside(tokens, open);
  const depth = (tokens[open]?.depth ?? 0) + 1;
  const names =
    within === undefined
      ? []
      : splitAt(within, depth).map((group) => (group.length === 1 ? nameOf(group[0]) : undefined));

  return within === undefined || names.length === 0 || names.some((name) => name === undefined)
    ? undefined
    : names.filter((name): name is string => name !== undefined);
};

// ---- Types --------------------------------------------------------------------

/** A type, from the tokens that spell it. */
const typeOf = (tokens: readonly Token[]): ColumnType => {
  const depth = tokens[0]?.depth ?? 0;
  const own = tokens.filter((token) => token.depth === depth);
  const words = own
    .map((token, at) => {
      const name = nameOf(token);

      return name === undefined
        ? isSymbol(token, ".")
          ? "."
          : undefined
        : isSymbol(own[at - 1], ".")
          ? name
          : ` ${name}`;
    })
    .filter((part): part is string => part !== undefined)
    .join("")
    .replace(/ ?\. ?/g, ".")
    .trim();
  const array = own.some((token) => isSymbol(token, "[") || isWord(token, "array"));

  return {
    name: words.replace(/ array$/, ""),
    modifiers: tokens
      .filter((token) => token.depth === depth + 1 && token.kind === "number")
      .map((token) => Number(token.text)),
    array,
    text: sqlText(tokens),
  };
};

// ---- Defaults -----------------------------------------------------------------

/**
 * The words a type's name goes on with after its first: `double precision`,
 * `character varying`, `timestamp with time zone`, an interval's fields. A
 * list of what may stand there, and not of what may not: any other word
 * after a cast (`OR`, `AND`, `IS`, a column) is the expression going on, and
 * no list of those would ever be whole.
 */
const TYPE_WORDS = new Set([
  "precision",
  "varying",
  "character",
  "char",
  "with",
  "without",
  "time",
  "zone",
  "year",
  "month",
  "day",
  "hour",
  "minute",
  "second",
  "to",
]);

/**
 * Whether tokens spell a type and nothing after it: a name, with a schema
 * or without, the words such a name goes on with, its modifiers in
 * parentheses (`numeric(10,2)`) and the brackets of an array (`text[]`).
 */
const spellsType = (tokens: readonly Token[]): boolean => {
  const depth = tokens[0]?.depth ?? 0;
  const named = dottedAt(tokens, 0);

  return (
    named.parts.length > 0 &&
    tokens
      .slice(named.next)
      .every((token, at, rest) =>
        token.depth === depth
          ? (token.kind === "word" && TYPE_WORDS.has(folded(token))) ||
            isSymbol(token, "(") ||
            isSymbol(token, ")") ||
            isSymbol(token, "[") ||
            isSymbol(token, "]") ||
            (token.kind === "number" && isSymbol(rest[at - 1], "["))
          : token.depth === depth + 1 && (token.kind === "number" || isSymbol(token, ",")),
      )
  );
};

/**
 * Whether tokens are one value and no more of an expression: a name, a
 * literal, a call, or anything in parentheses of its own, with a sign
 * before it or none. `a + b` is not, nor is `now() AT TIME ZONE 'utc'`.
 */
const oneValue = (tokens: readonly Token[]): boolean => {
  const signed = isSymbol(tokens[0], "-") || isSymbol(tokens[0], "+") ? tokens.slice(1) : tokens;
  const first = signed[0];
  const named = dottedAt(signed, 0);

  return first === undefined || first.kind === "symbol"
    ? isSymbol(first, "(") && closing(signed, 0) === signed.length - 1
    : signed.length === 1 ||
        (named.parts.length > 0 &&
          (named.next === signed.length ||
            (isSymbol(signed[named.next], "(") &&
              closing(signed, named.next) === signed.length - 1)));
};

/** A value and the types it is cast to, one after another: `('a'::character varying)::text` has one of each, twice. */
export type CastRead = Readonly<{ value: readonly Token[]; types: readonly ColumnType[] }>;

/**
 * A cast, read as one only where it is a cast of everything before it: one
 * value, then `::`, then a type and nothing more. `undefined` for anything
 * else, a value with no cast among them.
 *
 * `::` binds tighter than every operator, so in `(amount)::numeric + credit`
 * the cast is of `amount` and the expression is a sum, and in `10::numeric
 * OR is_free` what follows the type is the rest of a condition. Taking
 * everything from the first `::` on as "the cast" made the first a rule
 * about `amount` alone and the second a bound that always holds, and made
 * `'v1-'::text || ...` a default of `v1-`. So nothing is cut: tokens are a
 * cast whole, or they are not one.
 */
export const castOf = (tokens: readonly Token[]): CastRead | undefined => {
  const [value, ...types] = splitBy(tokens, "::", tokens[0]?.depth ?? 0);

  return value === undefined || types.length === 0 || !oneValue(value) || !types.every(spellsType)
    ? undefined
    : { value, types: types.map(typeOf) };
};

/** A value without the cast pg_dump writes on it, where the cast is of the whole of it: see `castOf`. */
export const uncast = (tokens: readonly Token[]): readonly Token[] =>
  castOf(tokens)?.value ?? tokens;

/**
 * As many parentheses as are taken off one value. pg_dump writes one or two
 * round a negative number or a cast (`(- 1)`, `((0)::numeric)`); a value in
 * more than this is not one this reads.
 */
const PEELED = 8;

/** A value with the parentheses round the whole of it taken off, as many as `PEELED`. */
export const peeled = (tokens: readonly Token[]): readonly Token[] =>
  Array.from({ length: PEELED }).reduce<readonly Token[]>(
    (value) =>
      isSymbol(value[0], "(") && closing(value, 0) === value.length - 1
        ? value.slice(1, -1)
        : value,
    tokens,
  );

/** A number as written, with its sign, where the tokens are one: `5`, `-1.5`, `(-1)`. */
export const numberIn = (tokens: readonly Token[]): number | undefined => {
  const value = peeled(uncast(peeled(tokens)));
  const sign = isSymbol(value[0], "-") ? -1 : 1;
  const digits = isSymbol(value[0], "-") || isSymbol(value[0], "+") ? value.slice(1) : value;
  const only = digits.length === 1 ? digits[0] : undefined;
  const text =
    only?.kind === "number" ? only.text : only?.kind === "string" ? only.text.trim() : undefined;
  const number =
    text !== undefined && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)
      ? Number(text)
      : Number.NaN;

  return Number.isFinite(number) ? sign * number : undefined;
};

const defaultOf = (tokens: readonly Token[]): DefaultRead | undefined => {
  const text = sqlText(tokens);
  const value = peeled(uncast(peeled(tokens)));
  const only = value.length === 1 ? value[0] : undefined;

  if (tokens.length === 0) return undefined;
  if (only?.kind === "string") return { kind: "literal", value: only.text, quoted: true, text };
  if (isWord(only, "null")) return { kind: "null", text };
  if (isWord(only, "true") || isWord(only, "false")) {
    return { kind: "boolean", value: isWord(only, "true"), text };
  }

  const number = numberIn(tokens);

  return number !== undefined
    ? { kind: "literal", value: String(number), quoted: false, text }
    : { kind: "expression", call: folded(value.find((token) => token.kind === "word")), text };
};

// ---- Constraints --------------------------------------------------------------

/**
 * The words a column's constraint starts with, each with how many of the
 * tokens after it are its own by where they stand, whatever they are: the
 * `NULL` of `NOT NULL`, the `KEY` of `PRIMARY KEY`, a constraint's name, the
 * first token of a default's value (`DEFAULT NULL`), the `BY DEFAULT` of
 * `GENERATED BY DEFAULT`, the table `REFERENCES` names.
 *
 * A word is one of these by where it stands and not by what it is. Some are
 * words Postgres lets a person use as a name (`storage`, `generated`), and
 * some mean another thing in another place (`default` after `SET`). So a
 * reader that took every `storage` for the start of a clause lost a table
 * whose column's type is `storage.file_kind`, and one that took every
 * `default` for a default read `ON DELETE SET DEFAULT NOT NULL` as a column
 * that allows null.
 */
const CLAUSES: ReadonlyMap<string, number> = new Map([
  ["constraint", 1],
  ["not", 1],
  ["null", 0],
  ["default", 1],
  ["check", 0],
  ["primary", 1],
  ["unique", 0],
  ["references", 1],
  ["generated", 2],
  ["collate", 1],
  ["deferrable", 0],
  ["initially", 1],
  ["compression", 1],
  ["storage", 1],
]);

/**
 * The words inside a clause that the token after belongs to: `SET NULL` and
 * `SET DEFAULT`, which are what a foreign key does and neither a `NULL` nor
 * a default of the column, and `NULLS NOT DISTINCT`. And `IS` and `FROM`
 * in a default's value (`1 IS NOT DISTINCT FROM NULL`), which goes on after
 * them: its `NOT` and `NULL` are the value's, and read as a `NOT NULL`
 * they made a column that allows null refuse it.
 */
const HOLDS = new Set(["set", "nulls", "is", "from"]);

/**
 * An operator, which a default's value goes on after (`1 + NULL`), and not
 * a bracket: `text[] NOT NULL` is a type and then a clause.
 */
const OPERATOR = /^[-+*/<>=~!@#%^&|`?]+$/;

const operates = (token: Token): boolean => token.kind === "symbol" && OPERATOR.test(token.text);

/** Whether the token after this one is a name by where it stands: a name's next part, or a cast's type. */
const namesNext = (token: Token): boolean => isSymbol(token, ".") || isSymbol(token, "::");

/**
 * The words of `CLAUSES` that Postgres lets be a name unquoted. The rest it
 * reserves: `NOT` or `DEFAULT` where a type should begin is a column
 * written with no type, and not a type called that.
 */
const NAMEABLE = new Set(["generated", "compression", "storage"]);

/**
 * Where a type that begins at `start` ends: at the first clause after its
 * name. The name is read as one first, dots and all, since a type or its
 * schema may be called what a clause is (`storage.file_kind`). Not where
 * the word there is one no type can be called: the type is then missing,
 * which is for whoever asked to say, as it was before names were read here.
 */
const typeEnd = (tokens: readonly Token[], start: number, depth: number): number => {
  const first = folded(tokens[start]);
  const from = CLAUSES.has(first) && !NAMEABLE.has(first) ? start : dottedAt(tokens, start).next;
  const found = tokens.findIndex(
    (token, at) => at >= from && token.depth === depth && CLAUSES.has(folded(token)),
  );

  return found === -1 ? tokens.length : found;
};

/**
 * Tokens at `depth` split where each clause starts. The groups are this
 * reduce's own and are pushed to. How many tokens the clause being read
 * still holds is carried along rather than looked back for, which on a
 * column of a hundred thousand tokens would be a hundred thousand looks
 * back; a token that is held starts nothing and holds nothing itself.
 *
 * Nor does anything between a `CASE` and its `END`, which a default's value
 * may be and which holds a whole expression at one depth: `CASE WHEN x IS
 * NOT NULL THEN 1 ELSE NULL END`. `cases` is how many are open.
 */
const clausesOf = (tokens: readonly Token[], depth: number): readonly (readonly Token[])[] =>
  tokens.reduce<Readonly<{ clauses: Token[][]; held: number; cases: number }>>(
    (split, token) => {
      const own = token.depth === depth;
      const word = folded(token);
      const starts = own && split.held === 0 && split.cases === 0 && CLAUSES.has(word);

      if (starts || split.clauses.length === 0) {
        split.clauses.push([token]);
      } else {
        split.clauses[split.clauses.length - 1]?.push(token);
      }

      // What is inside parentheses is the clause's, and changes nothing here.
      return !own
        ? split
        : {
            clauses: split.clauses,
            held: starts
              ? (CLAUSES.get(word) ?? 0)
              : split.held > 0
                ? split.held - 1
                : HOLDS.has(word) || namesNext(token) || operates(token)
                  ? 1
                  : 0,
            cases:
              word === "case"
                ? split.cases + 1
                : word === "end" && split.cases > 0
                  ? split.cases - 1
                  : split.cases,
          };
    },
    { clauses: [], held: 0, cases: 0 },
  ).clauses;

/**
 * What a delete or an update of the row pointed at does, as written:
 * `CASCADE`, `SET NULL`. Read by where it stands: one word, or two where
 * the first is `NO` or `SET`, and after `SET NULL` or `SET DEFAULT` the
 * columns it is said of, where it names any.
 */
const actionAfter = (tokens: readonly Token[], event: string): string | undefined => {
  const at = tokens.findIndex(
    (token, index) => isWord(token, "on") && isWord(tokens[index + 1], event),
  );

  if (at === -1) return undefined;

  const first = at + 2;
  const sets = isWord(tokens[first], "set");
  const words = first + (sets || isWord(tokens[first], "no") ? 2 : 1);
  const listed = sets && isSymbol(tokens[words], "(") ? closing(tokens, words) : -1;

  return sqlText(tokens.slice(first, listed === -1 ? words : listed + 1)).toUpperCase();
};

/** `REFERENCES table [(columns)] [ON DELETE ...]`, the word itself at `at`. */
const referencesAt = (
  tokens: readonly Token[],
  at: number,
  columns: readonly string[],
): ForeignKeyRead | undefined => {
  const named = dottedAt(tokens, at + 1);
  const table = qualified(named.parts);
  const references = isSymbol(tokens[named.next], "(") ? nameList(tokens, named.next) : [];
  const onDelete = actionAfter(tokens, "delete");
  const onUpdate = actionAfter(tokens, "update");

  return table === undefined || references === undefined
    ? undefined
    : {
        columns,
        table,
        references,
        ...(onDelete === undefined ? {} : { onDelete }),
        ...(onUpdate === undefined ? {} : { onUpdate }),
        text: sqlText(tokens),
      };
};

/** A check: what is inside `CHECK (...)`, the word itself at `at`. */
const checkAt = (tokens: readonly Token[], at: number): CheckRead | undefined => {
  const within = inside(tokens, at + 1);

  return within === undefined
    ? undefined
    : { tokens: within, text: sqlText(tokens.slice(at, closing(tokens, at + 1) + 1)) };
};

/** A collation's name, from `at` on, and where what follows it starts. */
const collationAt = (
  tokens: readonly Token[],
  at: number,
): Readonly<{ collation?: CollationName; next: number }> => {
  const named = dottedAt(tokens, at);
  const name = named.parts[named.parts.length - 1];
  const schema = named.parts[named.parts.length - 2];

  return name === undefined
    ? { next: named.next }
    : {
        collation: { ...(schema === undefined ? {} : { schema }), name },
        next: named.next,
      };
};

/** The words an index may write after a column that are its order and not an operator class. */
const ORDER_WORDS = new Set(["asc", "desc", "nulls"]);

/**
 * One element of a unique constraint's or index's list. An index may follow
 * a column with `COLLATE name`, an operator class and an order, in that
 * order. The order is not kept: a unique index read backwards holds the same
 * rows to the same rule.
 */
const uniqueElement = (tokens: readonly Token[]): UniqueElement => {
  const name = nameOf(tokens[0]);
  // A name and then a parenthesis or a dot is a call, `lower(email)`.
  const plain = name !== undefined && !isSymbol(tokens[1], "(") && !isSymbol(tokens[1], ".");

  if (!plain) return { kind: "expression", text: sqlText(tokens) };
  if (wordsAt(tokens, 1, ["without", "overlaps"])) return { kind: "overlap", name };

  const collated = isWord(tokens[1], "collate") ? collationAt(tokens, 2) : { next: 1 };
  const operators = ORDER_WORDS.has(folded(tokens[collated.next]))
    ? []
    : dottedAt(tokens, collated.next).parts;

  return {
    kind: "column",
    name,
    ...(collated.collation === undefined ? {} : { collation: collated.collation }),
    ...(operators.length === 0 ? {} : { operators: operators.join(".") }),
  };
};

/** The list of a unique constraint or index, the parenthesis at `open`, or `undefined` where there is none that closes. */
const uniqueElements = (
  tokens: readonly Token[],
  open: number,
): readonly UniqueElement[] | undefined => {
  const within = inside(tokens, open);

  return within === undefined || within.length === 0
    ? undefined
    : splitAt(within, (tokens[open]?.depth ?? 0) + 1).map(uniqueElement);
};

/**
 * Whether a constraint may be put off to the end of a transaction, from what
 * follows its columns. `INITIALLY DEFERRED` alone says so too, and `NOT
 * DEFERRABLE`, which is what leaving it out means, does not.
 */
const isDeferrable = (tokens: readonly Token[]): boolean =>
  tokens.some(
    (token, at) =>
      (isWord(token, "deferrable") && !isWord(tokens[at - 1], "not")) ||
      wordsAt(tokens, at, ["initially", "deferred"]),
  );

const nullsNotDistinctAt = (tokens: readonly Token[], at: number): boolean =>
  wordsAt(tokens, at, ["nulls", "not", "distinct"]);

/**
 * `CREATE UNIQUE INDEX [name] ON [ONLY] table [USING btree] (...)`, with what
 * may follow: `INCLUDE (...)`, whose columns are carried along and compared
 * with nothing, `NULLS NOT DISTINCT`, storage settings, and the condition of
 * a partial index. `undefined` where the table or the list cannot be read.
 */
const uniqueIndex = (
  tokens: readonly Token[],
): Readonly<{ table: QualifiedName; unique: UniqueRead }> | undefined => {
  const on = tokens.findIndex((token) => isWord(token, "on") && token.depth === 0);
  const named = dottedAt(tokens, isWord(tokens[on + 1], "only") ? on + 2 : on + 1);
  const table = on === -1 ? undefined : qualified(named.parts);
  const open = isWord(tokens[named.next], "using") ? named.next + 2 : named.next;
  const elements = uniqueElements(tokens, open);

  if (table === undefined || elements === undefined) return undefined;

  const tail = tokens.slice(closing(tokens, open) + 1);
  const whereAt = tail.findIndex((token) => isWord(token, "where") && token.depth === 0);

  return {
    table,
    unique: {
      stated: "index",
      elements,
      nullsNotDistinct: tail.some((token, at) => token.depth === 0 && nullsNotDistinctAt(tail, at)),
      ...(whereAt === -1 ? {} : { where: sqlText(tail.slice(whereAt + 1)) }),
      deferrable: false,
      text: sqlText(tokens),
    },
  };
};

/**
 * A constraint of a table, as `CREATE TABLE` lists one among its columns or
 * `ALTER TABLE ... ADD` adds one: `[CONSTRAINT name] PRIMARY KEY (...)`,
 * `FOREIGN KEY (...) REFERENCES ...`, `CHECK (...)`, and `NOT NULL column`,
 * which Postgres 18 lets be written apart from the column and pg_dump
 * writes so for one not yet validated. `UNIQUE (...)` too. An exclusion and
 * anything else is no fact here.
 */
type TableConstraint =
  | Readonly<{ kind: "primary-key"; columns: readonly string[] }>
  | Readonly<{ kind: "not-null"; column: string }>
  | Readonly<{ kind: "foreign-key"; key: ForeignKeyRead }>
  | Readonly<{ kind: "check"; check: CheckRead }>
  | Readonly<{ kind: "unique"; unique: UniqueRead }>
  | Readonly<{ kind: "other" }>
  | Readonly<{ kind: "unread"; why: string }>;

const tableConstraintOf = (tokens: readonly Token[]): TableConstraint => {
  const start = isWord(tokens[0], "constraint") ? 2 : 0;

  if (wordsAt(tokens, start, ["primary", "key"])) {
    const columns = nameList(tokens, start + 2);

    return columns === undefined
      ? {
          kind: "unread",
          why: `its primary key, ${sqlText(tokens)}, does not name its columns as this reads them`,
        }
      : { kind: "primary-key", columns };
  }
  if (wordsAt(tokens, start, ["foreign", "key"])) {
    const columns = nameList(tokens, start + 2);
    const close = closing(tokens, start + 2);
    const key =
      columns === undefined || !isWord(tokens[close + 1], "references")
        ? undefined
        : referencesAt(tokens, close + 1, columns);

    return key === undefined
      ? {
          kind: "unread",
          why: `a foreign key, ${sqlText(tokens)}, is not written as this reads one`,
        }
      : { kind: "foreign-key", key };
  }
  if (isWord(tokens[start], "check")) {
    const check = checkAt(tokens, start);

    return check === undefined
      ? { kind: "unread", why: `a check, ${sqlText(tokens)}, does not close` }
      : { kind: "check", check };
  }
  if (wordsAt(tokens, start, ["not", "null"])) {
    const column = nameOf(tokens[start + 2]);

    return column === undefined
      ? {
          kind: "unread",
          why: `a constraint, ${sqlText(tokens)}, does not name the column it is of`,
        }
      : { kind: "not-null", column };
  }
  if (isWord(tokens[start], "unique")) {
    const nulls = isWord(tokens[start + 1], "nulls");
    const nullsNotDistinct = nullsNotDistinctAt(tokens, start + 1);
    const open = start + (nullsNotDistinct ? 4 : nulls ? 3 : 1);
    const elements = uniqueElements(tokens, open);

    // No list is `UNIQUE USING INDEX name`, which takes up an index the file
    // created before it: that statement is read, and says the same rule.
    return elements === undefined
      ? { kind: "other" }
      : {
          kind: "unique",
          unique: {
            stated: "constraint",
            elements,
            nullsNotDistinct,
            deferrable: isDeferrable(tokens.slice(closing(tokens, open) + 1)),
            text: sqlText(tokens),
          },
        };
  }

  return { kind: "other" };
};

// ---- Facts --------------------------------------------------------------------

/** A column as `CREATE TABLE` lists it, before what later statements say of it. */
type ColumnListed = Omit<ColumnRead, "sequenced" | "comment"> &
  Readonly<{
    checks: readonly CheckRead[];
    primaryKey: boolean;
    references?: ForeignKeyRead;
    uniques: readonly UniqueRead[];
  }>;

/** What one statement states. Each is gathered into its table by `readDump`. */
type Fact =
  | Readonly<{ kind: "table"; table: TableRead }>
  | Readonly<{ kind: "enum"; type: EnumRead }>
  | Readonly<{ kind: "domain"; domain: DomainRead }>
  | Readonly<{ kind: "collation"; collation: CollationRead }>
  | Readonly<{ kind: "constraint"; table: QualifiedName; constraint: TableConstraint }>
  | Readonly<{ kind: "default"; table: QualifiedName; column: string; value: DefaultRead }>
  | Readonly<{ kind: "identity"; table: QualifiedName; column: string }>
  | Readonly<{ kind: "sequenced"; table: QualifiedName; column: string }>
  | Readonly<{ kind: "comment"; table: QualifiedName; column?: string; text: string }>
  | Readonly<{ kind: "attached"; parent: QualifiedName; child: QualifiedName }>
  | Readonly<{ kind: "unread"; unread: Unread }>;

/** The words that say when a constraint is asked, each of which is a clause of its own after the one it is about. */
const TIMING = new Set(["not", "deferrable", "initially"]);

/**
 * `UNIQUE` written on a column. When it is asked stands in the clauses after
 * it, up to the first that says something else: after a `REFERENCES` the same
 * words are the foreign key's.
 */
const uniquesOn = (column: string, clauses: readonly (readonly Token[])[]): readonly UniqueRead[] =>
  clauses.flatMap((clause, at): readonly UniqueRead[] => {
    if (!isWord(clause[0], "unique")) return [];

    const after = clauses.slice(at + 1);
    const end = after.findIndex((each) => !TIMING.has(folded(each[0])));
    const timing = (end === -1 ? after : after.slice(0, end)).flat();

    return [
      {
        stated: "constraint",
        elements: [{ kind: "column", name: column }],
        nullsNotDistinct: nullsNotDistinctAt(clause, 1),
        deferrable: isDeferrable(timing),
        text: sqlText(clause),
      },
    ];
  });

/** A column definition, `name type [constraints]`. `undefined` for one with no name or no type. */
const columnOf = (tokens: readonly Token[]): ColumnListed | undefined => {
  // The first token is the column's name, whatever word it is: a definition
  // begins with one, and Postgres lets most of its keywords be one.
  const name = nameOf(tokens[0]);
  const depth = tokens[0]?.depth ?? 0;
  const end = typeEnd(tokens, 1, depth);
  const typeTokens = tokens.slice(1, end);

  if (name === undefined || typeTokens.length === 0) return undefined;

  const clauses = clausesOf(tokens.slice(end), depth);
  const said = (word: string): readonly (readonly Token[])[] =>
    clauses.filter((clause) => isWord(clause[0], word));
  const written = said("default")[0];
  const value = written === undefined ? undefined : defaultOf(written.slice(1));
  const generated = said("generated")[0];
  const identity = generated !== undefined && generated.some((token) => isWord(token, "identity"));
  const expression =
    generated !== undefined && !identity
      ? inside(
          generated,
          generated.findIndex((token) => isSymbol(token, "(")),
        )
      : undefined;
  const references = said("references")[0];
  const foreign = references === undefined ? undefined : referencesAt(references, 0, [name]);
  const collated = said("collate")[0];
  const collation = collated === undefined ? undefined : collationAt(collated, 1).collation;

  return {
    name,
    type: typeOf(typeTokens),
    ...(collation === undefined ? {} : { collation }),
    notNull: clauses.some((clause) => wordsAt(clause, 0, ["not", "null"])),
    ...(value === undefined ? {} : { default: value }),
    identity,
    ...(expression === undefined ? {} : { generated: sqlText(expression) }),
    checks: said("check").flatMap((clause) => {
      const check = checkAt(clause, 0);

      return check === undefined ? [] : [check];
    }),
    primaryKey: said("primary").some((clause) => wordsAt(clause, 0, ["primary", "key"])),
    ...(foreign === undefined ? {} : { references: foreign }),
    uniques: uniquesOn(name, clauses),
  };
};

/**
 * How a table's constraint begins, among its columns: its first word, and
 * what has to stand after that word for it to be one. Empty where the word
 * alone is enough, which is where Postgres does not let a column be called
 * it.
 *
 * The word alone is not enough for the rest. `exclude` is a name anybody
 * may give a column, and `exclude boolean NOT NULL` read as an exclusion
 * constraint was a column dropped from its schema with nothing said. An
 * exclusion is `EXCLUDE (` or `EXCLUDE USING`, and a column is a name and
 * then a type, so what follows the word tells the two apart.
 */
const CONSTRAINT_BEGINS: ReadonlyMap<string, readonly string[]> = new Map([
  ["constraint", []],
  ["not", ["null"]],
  ["primary", ["key"]],
  ["foreign", ["key"]],
  ["check", ["("]],
  ["unique", ["(", "nulls"]],
  ["exclude", ["(", "using"]],
]);

/** Whether an element of a table's list is a constraint of the table, and not a column. */
const isConstraint = (element: readonly Token[]): boolean => {
  const first = element[0];
  const next = element[1];
  const after = first?.kind === "word" ? CONSTRAINT_BEGINS.get(folded(first)) : undefined;

  return (
    after !== undefined &&
    (after.length === 0 || after.some((text) => isWord(next, text) || isSymbol(next, text)))
  );
};

/**
 * `serial` and its sizes are not types but three things said in a word: an
 * integer column, `NOT NULL`, and a default from a sequence the column
 * owns. pg_dump writes the three out, each as a statement that is read
 * here; a file written by hand has the word, and means the same by it.
 */
const SERIAL = new Set(["smallserial", "serial", "bigserial", "serial2", "serial4", "serial8"]);

const isSerial = (type: ColumnType): boolean => SERIAL.has(type.name) && !type.array;

/** Words a `CREATE TABLE` may have before `TABLE`. */
const TABLE_KINDS = new Set(["global", "local", "temporary", "temp", "unlogged"]);

/** Where `TABLE` is in a `CREATE ... TABLE`, or -1 for a statement that creates something else. */
const tableWordAt = (tokens: readonly Token[]): number => {
  const at = tokens.slice(1, 4).findIndex((token) => isWord(token, "table")) + 1;

  return at > 0 && tokens.slice(1, at).every((token) => TABLE_KINDS.has(folded(token))) ? at : -1;
};

const createTable = (
  tokens: readonly Token[],
  tableAt: number,
  statement: Statement,
): readonly Fact[] => {
  const start = wordsAt(tokens, tableAt + 1, ["if", "not", "exists"]) ? tableAt + 4 : tableAt + 1;
  const named = dottedAt(tokens, start);
  const name = qualified(named.parts);
  const unread = (why: string): readonly Fact[] => [
    { kind: "unread", unread: { ...(name === undefined ? {} : { table: name }), why } },
  ];

  if (name === undefined) return unread("it does not name its table as this reads a name");
  if (statement.cut)
    return unread("it is longer than any table Postgres can create, so it was not read");
  if (statement.end === "unterminated") {
    return unread(
      "the file ends inside a string, a quoted name, a comment or a function body that it never closes",
    );
  }

  const after = named.next;

  if (wordsAt(tokens, after, ["partition", "of"])) {
    const parent = qualified(dottedAt(tokens, after + 2).parts);

    return parent === undefined
      ? unread("it is a partition of a table whose name this cannot read")
      : [{ kind: "table", table: { ...emptyTable(name), partitionOf: parent } }];
  }
  if (isWord(tokens[after], "of")) {
    return [{ kind: "table", table: { ...emptyTable(name), typed: true } }];
  }

  const body = inside(tokens, after);

  if (body === undefined) return unread("its list of columns does not close");

  const close = closing(tokens, after);
  const tail = tokens.slice(close + 1);
  const depth = (tokens[after]?.depth ?? 0) + 1;
  const elements = splitAt(body, depth).filter((element) => element.length > 0);

  // Said, and the table left out, as one that inherits is: its columns are
  // another table's and are not in the statement, so a schema written from
  // it would be missing them with nothing to say so. pg_dump never writes
  // this (it lists the columns); a file written by hand may.
  if (elements.some((element) => isWord(element[0], "like"))) {
    return unread(
      "it takes columns from another table (LIKE), which the statement does not list, so its schema would be missing them",
    );
  }

  const constraints = elements.filter(isConstraint).map(tableConstraintOf);
  const listed = elements.filter((element) => !isConstraint(element)).map(columnOf);
  const unreadable = listed.findIndex((column) => column === undefined);

  if (unreadable !== -1) {
    return unread(
      `one of its columns, ${sqlText(elements.filter((element) => !isConstraint(element))[unreadable] ?? [])}, is not written as this reads a column`,
    );
  }

  const columns = listed.filter((column): column is ColumnListed => column !== undefined);
  const inheritsAt = tail.findIndex((token) => isWord(token, "inherits"));
  const inherits =
    inheritsAt === -1
      ? []
      : splitAt(inside(tail, inheritsAt + 1) ?? [], (tail[inheritsAt + 1]?.depth ?? 0) + 1).flatMap(
          (group) => {
            const parent = qualified(dottedAt(group, 0).parts);

            return parent === undefined ? [] : [parent];
          },
        );
  const keyed = columns.filter((column) => column.primaryKey).map((column) => column.name);

  return [
    {
      kind: "table",
      table: {
        ...emptyTable(name),
        columns: columns.map((column) => ({
          name: column.name,
          type: column.type,
          ...(column.collation === undefined ? {} : { collation: column.collation }),
          notNull: column.notNull || column.primaryKey || isSerial(column.type),
          ...(column.default === undefined ? {} : { default: column.default }),
          identity: column.identity,
          ...(column.generated === undefined ? {} : { generated: column.generated }),
          sequenced: isSerial(column.type),
        })),
        checks: columns.flatMap((column) => column.checks),
        ...(keyed.length === 0 ? {} : { primaryKey: keyed }),
        foreignKeys: columns.flatMap((column) =>
          column.references === undefined ? [] : [column.references],
        ),
        uniques: columns.flatMap((column) => column.uniques),
        partitioned: tail.some(
          (token, at) => isWord(token, "partition") && isWord(tail[at + 1], "by"),
        ),
        inherits,
      },
    },
    ...constraints.map((constraint): Fact =>
      constraint.kind === "unread"
        ? { kind: "unread", unread: { table: name, why: constraint.why } }
        : { kind: "constraint", table: name, constraint },
    ),
  ];
};

const emptyTable = (name: QualifiedName): TableRead => ({
  name,
  columns: [],
  checks: [],
  foreignKeys: [],
  uniques: [],
  partitioned: false,
  inherits: [],
  typed: false,
});

/** One action of an `ALTER TABLE`, the table's name already read. */
const alterAction = (table: QualifiedName, action: readonly Token[]): readonly Fact[] => {
  if (isWord(action[0], "add") && !isWord(action[1], "column")) {
    const constraint = tableConstraintOf(action.slice(1));

    return constraint.kind === "other"
      ? []
      : constraint.kind === "unread"
        ? [{ kind: "unread", unread: { table, why: constraint.why } }]
        : [{ kind: "constraint", table, constraint }];
  }
  if (isWord(action[0], "alter")) {
    const at = isWord(action[1], "column") ? 2 : 1;
    const column = nameOf(action[at]);

    if (column === undefined) return [];
    if (wordsAt(action, at + 1, ["set", "default"])) {
      const value = defaultOf(action.slice(at + 3));

      return value === undefined ? [] : [{ kind: "default", table, column, value }];
    }
    if (
      wordsAt(action, at + 1, ["add", "generated"]) &&
      action.some((token) => isWord(token, "identity"))
    ) {
      return [{ kind: "identity", table, column }];
    }

    return [];
  }
  if (wordsAt(action, 0, ["attach", "partition"])) {
    const child = qualified(dottedAt(action, 2).parts);

    return child === undefined ? [] : [{ kind: "attached", parent: table, child }];
  }

  return [];
};

const alterTable = (tokens: readonly Token[]): readonly Fact[] => {
  const ifExists = wordsAt(tokens, 2, ["if", "exists"]) ? 2 : 0;
  const only = isWord(tokens[2 + ifExists], "only") ? 1 : 0;
  const named = dottedAt(tokens, 2 + ifExists + only);
  const table = qualified(named.parts);
  const next = isSymbol(tokens[named.next], "*") ? named.next + 1 : named.next;

  return table === undefined
    ? []
    : splitAt(tokens.slice(next), tokens[next]?.depth ?? 0).flatMap((action) =>
        alterAction(table, action),
      );
};

const createType = (tokens: readonly Token[]): readonly Fact[] => {
  const named = dottedAt(tokens, 2);
  const name = qualified(named.parts);
  const values = wordsAt(tokens, named.next, ["as", "enum"])
    ? inside(tokens, named.next + 2)
    : undefined;
  const depth = (tokens[named.next + 2]?.depth ?? 0) + 1;
  const strings = values === undefined ? [] : splitAt(values, depth);

  return name === undefined ||
    values === undefined ||
    !strings.every((group) => group.length === 1 && group[0]?.kind === "string")
    ? []
    : [{ kind: "enum", type: { name, values: strings.map((group) => group[0]?.text ?? "") } }];
};

const createDomain = (tokens: readonly Token[]): readonly Fact[] => {
  const named = dottedAt(tokens, 2);
  const name = qualified(named.parts);
  const start = isWord(tokens[named.next], "as") ? named.next + 1 : named.next;
  const rest = tokens.slice(start);
  const depth = rest[0]?.depth ?? 0;
  const end = typeEnd(rest, 0, depth);
  const typeTokens = rest.slice(0, end);
  const clauses = clausesOf(rest.slice(end), depth);
  const collated = clauses.find((clause) => isWord(clause[0], "collate"));
  const collation = collated === undefined ? undefined : collationAt(collated, 1).collation;

  return name === undefined || typeTokens.length === 0
    ? []
    : [
        {
          kind: "domain",
          domain: {
            name,
            type: typeOf(typeTokens),
            ...(collation === undefined ? {} : { collation }),
            notNull: clauses.some((clause) => wordsAt(clause, 0, ["not", "null"])),
            checks: clauses
              .filter((clause) => clause.some((token) => isWord(token, "check")))
              .map(sqlText),
          },
        },
      ];
};

/**
 * `CREATE COLLATION name (provider = icu, deterministic = false, ...)`. Only
 * one that says so can call two different texts equal: every collation
 * Postgres comes with is deterministic, and so is one that says nothing.
 */
const createCollation = (tokens: readonly Token[]): readonly Fact[] => {
  const named = dottedAt(tokens, wordsAt(tokens, 2, ["if", "not", "exists"]) ? 5 : 2);
  const name = qualified(named.parts);
  const options = inside(tokens, named.next) ?? [];
  const at = options.findIndex((token) => isWord(token, "deterministic"));
  const value = options[at + 2];
  const loose =
    at !== -1 &&
    isSymbol(options[at + 1], "=") &&
    (value?.kind === "word" || value?.kind === "string") &&
    value.text.toLowerCase() === "false";

  return name === undefined
    ? []
    : [{ kind: "collation", collation: { name, deterministic: !loose } }];
};

const createUniqueIndex = (tokens: readonly Token[]): readonly Fact[] => {
  const read = uniqueIndex(tokens);

  return read === undefined
    ? []
    : [
        {
          kind: "constraint",
          table: read.table,
          constraint: { kind: "unique", unique: read.unique },
        },
      ];
};

/** `COMMENT ON TABLE name IS '...'` and `COMMENT ON COLUMN table.column IS '...'`. */
const commentOn = (tokens: readonly Token[]): readonly Fact[] => {
  const column = isWord(tokens[2], "column");
  const named = dottedAt(tokens, 3);
  const said = tokens[named.next + 1];
  const text = isWord(tokens[named.next], "is") && said?.kind === "string" ? said.text : undefined;
  const parts = column ? named.parts.slice(0, -1) : named.parts;
  const table = qualified(parts);
  const columnName = column ? named.parts[named.parts.length - 1] : undefined;

  return (!isWord(tokens[2], "table") && !column) || table === undefined || text === undefined
    ? []
    : [
        {
          kind: "comment",
          table,
          ...(columnName === undefined ? {} : { column: columnName }),
          text,
        },
      ];
};

/** `ALTER SEQUENCE name OWNED BY table.column`: the column is filled from it. */
const sequenceOwned = (tokens: readonly Token[]): readonly Fact[] => {
  const at = tokens.findIndex(
    (token, index) => isWord(token, "owned") && isWord(tokens[index + 1], "by"),
  );
  const parts = at === -1 ? [] : dottedAt(tokens, at + 2).parts;
  const column = parts[parts.length - 1];
  const table = qualified(parts.slice(0, -1));

  return column === undefined || table === undefined || parts.length < 2
    ? []
    : [{ kind: "sequenced", table, column }];
};

/** What one statement states. */
const factsOf = (statement: Statement): readonly Fact[] => {
  const tokens = statement.tokens;
  const first = folded(tokens[0]);
  const tableAt = first === "create" ? tableWordAt(tokens) : -1;

  // Before anything else, so that a statement the file ended inside of is
  // said, and said once, whatever it was going to be.
  if (tableAt !== -1) return createTable(tokens, tableAt, statement);
  if (statement.end === "unterminated") {
    return [
      {
        kind: "unread",
        unread: {
          why: `the file ends inside a string, a quoted name, a comment or a function body that it never closes, ${tokens.length === 0 ? "after its last statement" : `in a statement that begins ${sqlText(tokens.slice(0, 6))}`}: what comes after that point was not read`,
        },
      },
    ];
  }
  if (statement.cut) return [];
  if (wordsAt(tokens, 0, ["alter", "table"])) return alterTable(tokens);
  if (wordsAt(tokens, 0, ["create", "type"])) return createType(tokens);
  if (wordsAt(tokens, 0, ["create", "domain"])) return createDomain(tokens);
  if (wordsAt(tokens, 0, ["create", "collation"])) return createCollation(tokens);
  if (wordsAt(tokens, 0, ["create", "unique", "index"])) return createUniqueIndex(tokens);
  if (wordsAt(tokens, 0, ["comment", "on"])) return commentOn(tokens);
  if (wordsAt(tokens, 0, ["alter", "sequence"])) return sequenceOwned(tokens);

  return [];
};

// ---- Gathering ------------------------------------------------------------------

const keyOf = (name: QualifiedName): string => `${name.schema}\u0000${name.name}`;

const sameName = (left: QualifiedName, right: QualifiedName): boolean =>
  keyOf(left) === keyOf(right);

/** A table with one more fact said of it. */
const withFact = (table: TableRead, fact: Fact): TableRead => {
  const column = (name: string, change: (column: ColumnRead) => ColumnRead): TableRead => ({
    ...table,
    columns: table.columns.map((each) => (each.name === name ? change(each) : each)),
  });

  // Only the facts that are about a table's own columns and constraints: a
  // subset, and on purpose. The others are gathered beside the tables.
  switch (fact.kind) {
    case "constraint": {
      const constraint = fact.constraint;

      return constraint.kind === "primary-key"
        ? {
            ...table,
            primaryKey: constraint.columns,
            columns: table.columns.map((each) =>
              constraint.columns.includes(each.name) ? { ...each, notNull: true } : each,
            ),
          }
        : constraint.kind === "not-null"
          ? column(constraint.column, (each) => ({ ...each, notNull: true }))
          : constraint.kind === "foreign-key"
            ? { ...table, foreignKeys: [...table.foreignKeys, constraint.key] }
            : constraint.kind === "check"
              ? { ...table, checks: [...table.checks, constraint.check] }
              : constraint.kind === "unique"
                ? { ...table, uniques: [...table.uniques, constraint.unique] }
                : table;
    }
    case "default":
      return column(fact.column, (each) => ({ ...each, default: fact.value }));
    case "identity":
      return column(fact.column, (each) => ({ ...each, identity: true }));
    case "sequenced":
      return column(fact.column, (each) => ({ ...each, sequenced: true }));
    case "comment":
      return fact.column === undefined
        ? { ...table, comment: fact.text }
        : column(fact.column, (each) => ({ ...each, comment: fact.text }));
    default:
      return table;
  }
};

/** The table a fact is about, where it is about one of the dump's tables' own columns or constraints. */
const aboutTable = (fact: Fact): QualifiedName | undefined =>
  fact.kind === "constraint" ||
  fact.kind === "default" ||
  fact.kind === "identity" ||
  fact.kind === "sequenced" ||
  fact.kind === "comment"
    ? fact.table
    : undefined;

/** Everything a dump's statements say, gathered into its tables. */
export const readDump = (statements: readonly Statement[]): DumpRead => {
  const facts = statements.flatMap(factsOf);
  const attached = facts.flatMap((fact) => (fact.kind === "attached" ? [fact] : []));
  // Indexed by table, so that a dump of a thousand tables and ten thousand
  // constraints is not a thousand passes over ten thousand facts. A map this
  // function makes and fills, and that nothing outside it sees.
  const byTable = facts.reduce((index, fact) => {
    const table = aboutTable(fact);

    if (table !== undefined) index.set(keyOf(table), [...(index.get(keyOf(table)) ?? []), fact]);

    return index;
  }, new Map<string, Fact[]>());
  const created = facts.flatMap((fact) => (fact.kind === "table" ? [fact.table] : []));

  return {
    tables: created.map((table) => {
      const said = (byTable.get(keyOf(table.name)) ?? []).reduce(withFact, table);
      const parent = attached.find((fact) => sameName(fact.child, table.name))?.parent;

      return parent === undefined || said.partitionOf !== undefined
        ? said
        : { ...said, partitionOf: parent };
    }),
    enums: facts.flatMap((fact) => (fact.kind === "enum" ? [fact.type] : [])),
    domains: facts.flatMap((fact) => (fact.kind === "domain" ? [fact.domain] : [])),
    collations: facts.flatMap((fact) => (fact.kind === "collation" ? [fact.collation] : [])),
    unread: facts.flatMap((fact) => (fact.kind === "unread" ? [fact.unread] : [])),
  };
};
