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
 * `CREATE TYPE ... AS ENUM`, `CREATE DOMAIN`, `COMMENT ON TABLE` and
 * `COMMENT ON COLUMN`, and `ALTER SEQUENCE ... OWNED BY`, only as far as
 * knowing that a column is filled by the database. Everything else a dump
 * holds (views, functions, indexes, grants, extensions, triggers) is passed
 * over: none of it is a record's shape.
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

export type ColumnRead = Readonly<{
  name: string;
  type: ColumnType;
  notNull: boolean;
  default?: DefaultRead;
  /** `GENERATED ... AS IDENTITY`: the database numbers it. */
  identity: boolean;
  /** `GENERATED ALWAYS AS (...)`: the database works it out from the rest of the row, as written. */
  generated?: string;
  /** Filled from a sequence the table owns (`OWNED BY`). */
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
  notNull: boolean;
  /** What the domain holds a value to, each as written. */
  checks: readonly string[];
}>;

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
 * Tokens split at a comma that stands at `depth`: the columns of a table,
 * the values of a list. The groups are this reduce's own and are pushed to.
 */
const splitAt = (tokens: readonly Token[], depth: number): readonly (readonly Token[])[] =>
  tokens.length === 0
    ? []
    : tokens.reduce<Token[][]>(
        (groups, token) => {
          if (isSymbol(token, ",") && token.depth === depth) {
            groups.push([]);
          } else {
            groups[groups.length - 1]?.push(token);
          }

          return groups;
        },
        [[]],
      );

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

/** Tokens before the first `::` at their own depth: a value without the cast pg_dump writes on it. */
const uncast = (tokens: readonly Token[]): readonly Token[] => {
  const depth = tokens[0]?.depth ?? 0;
  const cast = tokens.findIndex((token) => isSymbol(token, "::") && token.depth === depth);

  return cast === -1 ? tokens : tokens.slice(0, cast);
};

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
 * The words a column's constraint starts with. A column's type ends at the
 * first of them, and each begins a clause of its own, except where it is
 * the second word of something (`NOT NULL`, `SET NULL`, `BY DEFAULT`).
 */
const CLAUSES = new Set([
  "constraint",
  "not",
  "null",
  "default",
  "check",
  "primary",
  "unique",
  "references",
  "generated",
  "collate",
  "deferrable",
  "initially",
  "compression",
  "storage",
]);

/** The words after which one of `CLAUSES` is the same clause going on. */
const JOINED = new Set(["not", "set", "by", "default", "is", "nulls", "on", "no"]);

/**
 * Tokens at `depth` split where each clause starts. The groups are this
 * reduce's own and are pushed to; the word before is carried along rather
 * than looked back for, which on a column of a hundred thousand tokens would
 * be a hundred thousand looks back.
 */
const clausesOf = (tokens: readonly Token[], depth: number): readonly (readonly Token[])[] =>
  tokens.reduce<Readonly<{ clauses: Token[][]; before: string }>>(
    (split, token) => {
      const own = token.depth === depth;
      const starts = own && CLAUSES.has(folded(token)) && !JOINED.has(split.before);

      if (starts || split.clauses.length === 0) {
        split.clauses.push([token]);
      } else {
        split.clauses[split.clauses.length - 1]?.push(token);
      }

      return own ? { clauses: split.clauses, before: folded(token) } : split;
    },
    { clauses: [], before: "" },
  ).clauses;

/** What a delete or an update of the row pointed at does, as written: `CASCADE`, `SET NULL`. */
const actionAfter = (tokens: readonly Token[], event: string): string | undefined => {
  const at = tokens.findIndex(
    (token, index) => isWord(token, "on") && isWord(tokens[index + 1], event),
  );

  if (at === -1) return undefined;

  const rest = tokens.slice(at + 2);
  const end = rest.findIndex(
    (token) =>
      isWord(token, "on") ||
      isWord(token, "match") ||
      isWord(token, "deferrable") ||
      isWord(token, "initially") ||
      (isWord(token, "not") && !isWord(rest[0], "no")),
  );

  return sqlText(end === -1 ? rest : rest.slice(0, end)).toUpperCase();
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

/**
 * A constraint of a table, as `CREATE TABLE` lists one among its columns or
 * `ALTER TABLE ... ADD` adds one: `[CONSTRAINT name] PRIMARY KEY (...)`,
 * `FOREIGN KEY (...) REFERENCES ...`, `CHECK (...)`. A unique constraint, an
 * exclusion and anything else is no fact here.
 */
type TableConstraint =
  | Readonly<{ kind: "primary-key"; columns: readonly string[] }>
  | Readonly<{ kind: "foreign-key"; key: ForeignKeyRead }>
  | Readonly<{ kind: "check"; check: CheckRead }>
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

  return { kind: "other" };
};

// ---- Facts --------------------------------------------------------------------

/** A column as `CREATE TABLE` lists it, before what later statements say of it. */
type ColumnListed = Omit<ColumnRead, "sequenced" | "comment"> &
  Readonly<{
    checks: readonly CheckRead[];
    primaryKey: boolean;
    references?: ForeignKeyRead;
  }>;

/** What one statement states. Each is gathered into its table by `readDump`. */
type Fact =
  | Readonly<{ kind: "table"; table: TableRead }>
  | Readonly<{ kind: "enum"; type: EnumRead }>
  | Readonly<{ kind: "domain"; domain: DomainRead }>
  | Readonly<{ kind: "constraint"; table: QualifiedName; constraint: TableConstraint }>
  | Readonly<{ kind: "default"; table: QualifiedName; column: string; value: DefaultRead }>
  | Readonly<{ kind: "identity"; table: QualifiedName; column: string }>
  | Readonly<{ kind: "sequenced"; table: QualifiedName; column: string }>
  | Readonly<{ kind: "comment"; table: QualifiedName; column?: string; text: string }>
  | Readonly<{ kind: "attached"; parent: QualifiedName; child: QualifiedName }>
  | Readonly<{ kind: "unread"; unread: Unread }>;

/** A column definition, `name type [constraints]`. `undefined` for one with no name or no type. */
const columnOf = (tokens: readonly Token[]): ColumnListed | undefined => {
  const name = nameOf(tokens[0]);
  const depth = tokens[0]?.depth ?? 0;
  const typeEnd = tokens.findIndex(
    (token, at) => at > 0 && token.depth === depth && CLAUSES.has(folded(token)),
  );
  const typeTokens = tokens.slice(1, typeEnd === -1 ? tokens.length : typeEnd);

  if (name === undefined || typeTokens.length === 0) return undefined;

  const clauses = clausesOf(typeEnd === -1 ? [] : tokens.slice(typeEnd), depth);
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

  return {
    name,
    type: typeOf(typeTokens),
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
  };
};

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
  const constraintWords = new Set([
    "constraint",
    "primary",
    "foreign",
    "check",
    "unique",
    "exclude",
    "like",
  ]);
  const isConstraint = (element: readonly Token[]): boolean =>
    element[0]?.kind === "word" && constraintWords.has(folded(element[0]));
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
          notNull: column.notNull || column.primaryKey,
          ...(column.default === undefined ? {} : { default: column.default }),
          identity: column.identity,
          ...(column.generated === undefined ? {} : { generated: column.generated }),
          sequenced: false,
        })),
        checks: columns.flatMap((column) => column.checks),
        ...(keyed.length === 0 ? {} : { primaryKey: keyed }),
        foreignKeys: columns.flatMap((column) =>
          column.references === undefined ? [] : [column.references],
        ),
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
  const typeEnd = rest.findIndex(
    (token, at) => at > 0 && token.depth === depth && CLAUSES.has(folded(token)),
  );
  const typeTokens = rest.slice(0, typeEnd === -1 ? rest.length : typeEnd);
  const clauses = clausesOf(typeEnd === -1 ? [] : rest.slice(typeEnd), depth);

  return name === undefined || typeTokens.length === 0
    ? []
    : [
        {
          kind: "domain",
          domain: {
            name,
            type: typeOf(typeTokens),
            notNull: clauses.some((clause) => wordsAt(clause, 0, ["not", "null"])),
            checks: clauses
              .filter((clause) => clause.some((token) => isWord(token, "check")))
              .map(sqlText),
          },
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
        : constraint.kind === "foreign-key"
          ? { ...table, foreignKeys: [...table.foreignKeys, constraint.key] }
          : constraint.kind === "check"
            ? { ...table, checks: [...table.checks, constraint.check] }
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
    unread: facts.flatMap((fact) => (fact.kind === "unread" ? [fact.unread] : [])),
  };
};
