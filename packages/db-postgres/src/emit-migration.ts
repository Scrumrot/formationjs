import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import { jsonText } from "@formationjs/core";
import type { MigrationInput, MigrationOutput } from "@formationjs/server-kit";
import { MIGRATION_SNAPSHOT } from "@formationjs/server-kit";

import type {
  Check,
  ColumnDefinition,
  ForeignKey,
  Index,
  TableDefinition,
  UniqueConstraint,
} from "./emit-table.js";
import {
  columnSql,
  createTableSql,
  foreignKeySql,
  foreignKeysOf,
  ident,
  indexSql,
  indexesOf,
  renamedIn,
  sameSql,
  uniqueSql,
  uniquesOf,
} from "./emit-table.js";

/**
 * From the tables a database has to the tables the schemas now describe.
 *
 * `table.sql` says what a table should be. A database that already holds rows
 * needs to be told how to *get* there, and that is a different statement for
 * every way two tables can differ. This compares two table definitions (the
 * last ones a migration was written for, kept in a snapshot, and the current
 * ones) and writes the difference as one numbered SQL file.
 *
 * Four rules shape what is written:
 *
 * - **A migration is the user's file.** It is generated once, numbered, and
 *   never regenerated. Whatever it gets wrong is corrected by editing it, which
 *   is why everything uncertain is written as a comment *in the file*, above
 *   the statement it is about, rather than only reported on the run.
 * - **Strict, not safe-looking.** A new required column is added as required.
 *   On a table with rows that fails, loudly, with a comment saying what to do.
 *   The alternative (add it nullable and leave a note) would succeed and leave
 *   the database disagreeing with the schema, which is the one outcome worse
 *   than a failed migration.
 * - **Nothing is inferred about intent.** A column that disappears and one that
 *   appears are a drop and an add. They might be a rename; only the author
 *   knows, so the file holds the whole rename, commented out, beside the drop
 *   and the add, and does not guess.
 * - **Every statement can run.** On an empty table each one succeeds, so the
 *   only thing that can stop a migration is what is in the rows. A change of
 *   type is therefore converted only where every stored value either arrives
 *   as the same value or stops the migration. Where it would round, re-spell
 *   or guess, or where Postgres has no conversion at all, the change is a TODO
 *   with the statements that depend on it commented out beneath it: a cast
 *   that cannot run makes the whole file unusable, and one that quietly
 *   rewrites values is worse than that.
 */

export type Snapshot = Readonly<{
  version: 1;
  /**
   * Every migration written from a snapshot, oldest first. A record, not a
   * counter: the next number comes from the highest one here or in the
   * directory, whichever is higher (see `sequenceOf`).
   */
  migrations: readonly string[];
  /** The tables as of the last migration, by name. */
  tables: readonly TableDefinition[];
}>;

const EMPTY: Snapshot = { version: 1, migrations: [], tables: [] };

const byName = <T extends Readonly<{ name: string }>>(items: readonly T[]): readonly T[] =>
  [...items].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

// ---- Reading a snapshot -------------------------------------------------------

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCheck = (value: unknown): value is Check =>
  isRecord(value) && typeof value["name"] === "string" && typeof value["expression"] === "string";

const isColumn = (value: unknown): value is ColumnDefinition =>
  isRecord(value) &&
  typeof value["name"] === "string" &&
  typeof value["type"] === "string" &&
  typeof value["nullable"] === "boolean" &&
  typeof value["primaryKey"] === "boolean" &&
  typeof value["identity"] === "boolean" &&
  (value["default"] === undefined || typeof value["default"] === "string") &&
  Array.isArray(value["checks"]) &&
  value["checks"].every(isCheck);

const isForeignKey = (value: unknown): value is ForeignKey =>
  isRecord(value) &&
  typeof value["name"] === "string" &&
  typeof value["column"] === "string" &&
  typeof value["table"] === "string" &&
  typeof value["key"] === "string";

const isIndex = (value: unknown): value is Index =>
  isRecord(value) && typeof value["name"] === "string" && typeof value["column"] === "string";

const isUnique = (value: unknown): value is UniqueConstraint =>
  isRecord(value) &&
  typeof value["name"] === "string" &&
  Array.isArray(value["columns"]) &&
  value["columns"].every((column) => typeof column === "string");

/** A list a snapshot may leave out, which one written before there was such a list does. */
const isListOrAbsent = (value: unknown, every: (entry: unknown) => boolean): boolean =>
  value === undefined || (Array.isArray(value) && value.every(every));

const isTable = (value: unknown): value is TableDefinition =>
  isRecord(value) &&
  typeof value["name"] === "string" &&
  Array.isArray(value["columns"]) &&
  value["columns"].every(isColumn) &&
  isListOrAbsent(value["foreignKeys"], isForeignKey) &&
  isListOrAbsent(value["indexes"], isIndex) &&
  isListOrAbsent(value["uniques"], isUnique);

/** A snapshot's text as a snapshot, or `undefined` for text that is not one. */
const parseSnapshot = (text: string): Snapshot | undefined => {
  try {
    const parsed = JSON.parse(text) as unknown;

    return isRecord(parsed) &&
      parsed["version"] === 1 &&
      Array.isArray(parsed["migrations"]) &&
      parsed["migrations"].every((name) => typeof name === "string") &&
      Array.isArray(parsed["tables"]) &&
      parsed["tables"].every(isTable)
      ? {
          version: 1,
          migrations: parsed["migrations"] as readonly string[],
          tables: parsed["tables"],
        }
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * `0002_alter_tasks.sql` → 2, for any `.sql` file whose name starts with a
 * number, whoever wrote it and however the rest is spelled. Deliberately wider
 * than the pattern a runner applies files by: a migration written by hand, one
 * merged in from another branch, or one misnamed so that no runner will ever
 * apply it still holds its number, and the next file must not take it.
 */
const sequenceOf = (name: string): number | undefined => {
  const digits = /^(\d+).*\.sql$/i.exec(name)?.[1];

  return digits === undefined ? undefined : Number(digits);
};

const highest = (names: readonly string[]): number =>
  names.reduce((top, name) => Math.max(top, sequenceOf(name) ?? 0), 0);

/** What is known about the tables the last migration left behind. */
type Past =
  | Readonly<{ kind: "known"; snapshot: Snapshot }>
  /** There is a snapshot, and it does not read as one. */
  | Readonly<{ kind: "unreadable" }>
  /** There is no snapshot, beside migrations that one must have described. */
  | Readonly<{ kind: "lost"; beside: readonly string[] }>;

/**
 * No snapshot means "never migrated" only where nothing was ever written. One
 * that cannot be read, or that is gone while numbered files are there, is an
 * error and never "no snapshot": treating it as empty would write a migration
 * that creates every table again, over databases that have them.
 */
const pastOf = (input: MigrationInput): Past => {
  if (input.previous === undefined) {
    // By number, so that the last one is the latest whatever width it is written at.
    const beside = input.existing
      .filter((name) => sequenceOf(name) !== undefined)
      .sort((left, right) => (sequenceOf(left) ?? 0) - (sequenceOf(right) ?? 0));

    return beside.length === 0 ? { kind: "known", snapshot: EMPTY } : { kind: "lost", beside };
  }

  const snapshot = parseSnapshot(input.previous);

  return snapshot === undefined ? { kind: "unreadable" } : { kind: "known", snapshot };
};

// ---- Comparing ----------------------------------------------------------------

/** One statement, with what a reader should know before running it. */
type Step = Readonly<{
  /** Comment lines written above the statement. */
  notes: readonly string[];
  sql: string;
  /** What this statement deletes for good, if anything. */
  destroys?: string;
  /** Something this migration did not attempt, in place of a statement or beside one. */
  skipped?: string;
  /** A helper several steps may each ask for. A file defines it once. */
  shared?: true;
}>;

const step = (sql: string, notes: readonly string[] = []): Step => ({ notes, sql });

const alter = (table: string, action: string): string => `alter table ${ident(table)} ${action};`;

/**
 * Statements as comment lines, indented under the prose that says when to run
 * them. Line by line: a statement written over several lines (a function's
 * definition) would otherwise be commented out on its first line only.
 */
const commentedOut = (statements: readonly string[]): readonly string[] =>
  statements.flatMap((sql) => sql.split("\n")).map((line) => `  ${line}`);

/** Whether a column can be added to a table that already has rows without a value to give them. */
const needsAValue = (column: ColumnDefinition): boolean =>
  !column.nullable && column.default === undefined && !column.identity;

// As what they say and not letter for letter: see `sameSql`.
const sameCheck = (left: Check, right: Check): boolean =>
  left.name === right.name && sameSql(left.expression, right.expression);

const sameDefault = (left: string | undefined, right: string | undefined): boolean =>
  left === right || (left !== undefined && right !== undefined && sameSql(left, right));

// ---- Changing a column's type --------------------------------------------------

/**
 * How a type holds its values, read back off the type as written. The snapshot
 * keeps a column's type as text (`text[]`, `jsonb`), and that is all a later
 * run has to go on.
 */
type Stored =
  | Readonly<{ kind: "scalar"; type: string }>
  | Readonly<{ kind: "array"; of: string }>
  | Readonly<{ kind: "document" }>;

const storedAs = (type: string): Stored =>
  type === "jsonb"
    ? { kind: "document" }
    : type.endsWith("[]")
      ? { kind: "array", of: type.slice(0, -2) }
      : { kind: "scalar", type };

/** One scalar type read as another. */
type ScalarChange =
  /**
   * Through Postgres's own casts, in order. A list is cast the same way, item by item.
   *
   * `unheld` is what the cast arrives at for some stored value and no record
   * can hold, as literals of the new type. The statement fails on a value
   * that reads as one of them (`castOf`).
   */
  | Readonly<{
      kind: "cast";
      through: readonly string[];
      notes: readonly string[];
      unheld?: readonly string[];
    }>
  /** By an expression that is about one value and has no form for a list of them. */
  | Readonly<{ kind: "rendered"; using: (column: string) => string; notes: readonly string[] }>
  /** Not converted: some stored value would quietly become another. */
  | Readonly<{ kind: "refused"; why: string }>;

const cast = (through: readonly string[], ...notes: readonly string[]): ScalarChange => ({
  kind: "cast",
  through,
  notes,
});

const rendered = (
  using: (column: string) => string,
  ...notes: readonly string[]
): ScalarChange => ({ kind: "rendered", using, notes });

const refused = (why: string): ScalarChange => ({ kind: "refused", why });

// The renderings the repository selects a date with (`selected` in
// emit-repository.ts): the text a record holds, which for an instant is UTC to
// the millisecond whatever zone the session is in. `::text` would give the
// session's own spelling, which is neither stable nor what the API returned.
const instantText = (column: string): string =>
  `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const dayText = (column: string): string => `to_char(${column}, 'YYYY-MM-DD')`;

const ROUNDS = "a stored fraction would be rounded, not refused";
// 'today', 'now' and a time with no zone all read as dates, each differently
// by session, so the cast that fails on nonsense also succeeds on too much.
const READS_TOO_FREELY =
  "Postgres reads text as a date more freely than the API does, so a value could change meaning";
const ONE_AND_ZERO = "true becomes 1 and false becomes 0.";
const SPELLED = "Each number becomes its decimal spelling.";
// A number becomes a boolean through its text, not by the cast Postgres has
// from integer. That cast calls every number but 0 true, which loses the
// number. Text reads only 1 and 0 as booleans and refuses the rest: the exact
// reverse of how a boolean becomes a number.
const AS_BOOLEAN: ScalarChange = {
  kind: "cast",
  through: ["text", "boolean"],
  notes: ["1 becomes true and 0 becomes false. Fails on any other number."],
};

/**
 * Every change between two scalar types that is written as a conversion, and
 * the ones that are refused for a reason worth giving. The test for being
 * written: each stored value arrives as the same value, or the statement
 * fails. A pair that is not here (a uuid as a number, a boolean as a date) has
 * no conversion at all, and is refused in the same way with a general reason.
 *
 * The outer key is the type a column has, the inner one the type it is given.
 */
const SCALAR_CHANGES: Readonly<Record<string, Readonly<Record<string, ScalarChange>>>> = {
  text: {
    uuid: cast(["uuid"], "Fails if a stored value is not a uuid."),
    integer: cast(
      ["integer"],
      "Fails if a stored value does not read as a whole number that fits in an integer.",
    ),
    bigint: cast(["bigint"], "Fails if a stored value does not read as a whole number."),
    // Postgres reads more words as a double than a record can hold: NaN,
    // Infinity, inf, in any case, signed, with spaces around. No request can
    // send one (JSON has no spelling for them), a rule such as `>= 0` passes
    // two of the three, and a row that holds one is read back as text where
    // the record's type says a number. So the cast is held to what it arrives
    // at, and not to a list of spellings that Postgres may add to.
    "double precision": {
      kind: "cast",
      through: ["double precision"],
      notes: [
        "Fails if a stored value does not read as a number, and on NaN, Infinity and",
        "-Infinity: Postgres reads those words as numbers, and no record holds one.",
      ],
      unheld: ["NaN", "Infinity", "-Infinity"],
    },
    boolean: cast(
      ["boolean"],
      "Fails if a stored value does not read as a boolean. Postgres reads true, false,",
      "yes, no, on, off, 1 and 0 as one.",
    ),
    timestamptz: refused(READS_TOO_FREELY),
    date: refused(READS_TOO_FREELY),
  },
  uuid: {
    text: cast(["text"], "Each uuid becomes its text, in lower case."),
  },
  integer: {
    text: cast(["text"], SPELLED),
    bigint: cast(["bigint"], "Every stored value fits."),
    "double precision": cast(["double precision"], "Every stored value converts exactly."),
    boolean: AS_BOOLEAN,
  },
  bigint: {
    text: cast(["text"], SPELLED),
    integer: cast(["integer"], "Fails if a stored value does not fit in an integer."),
    // The one entry held to a weaker test than the rest: exact for every value
    // the API can have stored, not for every value the column can hold. The
    // API takes safe integers only, so the comment says where exact ends.
    "double precision": cast(
      ["double precision"],
      "Exact up to 2^53, which is every whole number the API accepts. A larger one,",
      "written past the API, is rounded.",
    ),
    boolean: AS_BOOLEAN,
  },
  "double precision": {
    text: cast(["text"], "Each number becomes its shortest exact spelling, such as 1.5 or 1e+21."),
    integer: refused(ROUNDS),
    bigint: refused(ROUNDS),
    boolean: AS_BOOLEAN,
  },
  boolean: {
    text: cast(["text"], "Each value becomes the text true or false."),
    // Postgres casts a boolean to integer and to nothing else, so the wider
    // numbers are reached through it.
    integer: cast(["integer"], ONE_AND_ZERO),
    bigint: cast(["integer", "bigint"], ONE_AND_ZERO),
    "double precision": cast(["integer", "double precision"], ONE_AND_ZERO),
  },
  timestamptz: {
    text: rendered(
      instantText,
      "Each instant becomes the text the API returns for it: UTC, to the millisecond.",
    ),
    date: refused(
      "the time of day would be dropped, and the day an instant falls on depends on a time zone",
    ),
  },
  date: {
    text: rendered(dayText, "Each date becomes the text the API returns for it: YYYY-MM-DD."),
    timestamptz: refused(
      "a date has no time of day and no zone, so the instant each becomes is a decision",
    ),
  },
};

const noConversion = (from: string, to: string): string =>
  `there is no conversion from ${from} to ${to} that keeps every stored value`;

/**
 * `Object.hasOwn`, not a bare index: the types come out of a snapshot, a file
 * on disk, and `constructor` must not find `Object.prototype.constructor`.
 */
const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

const scalarChange = (from: string, to: string): ScalarChange =>
  own(own(SCALAR_CHANGES, from) ?? {}, to) ?? refused(noConversion(from, to));

/** How one column type becomes another, or why this planner will not say. */
type Conversion =
  | Readonly<{
      kind: "converted";
      /** What goes after `using`. */
      using: string;
      /** What can happen to a stored value: the comment above the statement. */
      notes: readonly string[];
      /** Statements that have to run before it. */
      first: readonly Step[];
    }>
  | Readonly<{ kind: "not-attempted"; why: string }>;

const converted = (
  using: string,
  notes: readonly string[],
  first: readonly Step[] = [],
): Conversion => ({ kind: "converted", using, notes, first });

const notAttempted = (why: string): Conversion => ({ kind: "not-attempted", why });

/** `"qty"::integer::bigint`, or `"flags"::integer[]::bigint[]` for a list of them. */
const casts = (value: string, through: readonly string[], suffix = ""): string =>
  `${value}${through.map((type) => `::${type}${suffix}`).join("")}`;

/**
 * Words of this file's own as a SQL string. Not for text out of a schema,
 * which may hold what a standard literal cannot (`text` in emit-table.ts).
 */
const quoted = (words: string): string => `'${words.replace(/'/g, "''")}'`;

/** What a conversion says of a stored value that reads as one no record can hold, before the value. */
const NOT_HELD = "not a number a record can hold: ";

/**
 * A cast as it is written after `using`, held to what a record can hold.
 *
 * Where the change names values no record holds, the cast is asked what it
 * arrived at, and a stored value that arrived at one of them is put through
 * a second cast that cannot succeed: SQL has no other way to fail from inside
 * an expression. What Postgres then says quotes the sentence and the stored
 * value. The text that fails is built from the column and is not a constant,
 * since a constant in a `case` is worked out when the statement is planned,
 * and would fail a table with no such row in it.
 *
 * `text` is the stored value as text, for that sentence. A list is asked
 * whether it holds one (`&&`), which Postgres answers by the equality it
 * sorts by, and under that NaN is equal to NaN.
 */
const castOf = (
  change: Extract<ScalarChange, { kind: "cast" }>,
  value: string,
  text: string,
  suffix = "",
): string => {
  const plain = casts(value, change.through, suffix);
  const type = `${change.through.at(-1) ?? "text"}${suffix}`;
  const unheld = (change.unheld ?? []).map(quoted).join(", ");
  const arrives =
    suffix === "" ? `${plain} in (${unheld})` : `${plain} && array[${unheld}]::${type}`;

  return change.unheld === undefined
    ? plain
    : `case when ${arrives} then (${quoted(NOT_HELD)} || ${text})::${type} else ${plain} end`;
};

const itemByItem = (notes: readonly string[]): readonly string[] =>
  notes.map((note, index) => (index === 0 ? `Item by item. ${note}` : note));

const ITEMS = "pg_temp.formation_items";

/**
 * A document's items as an array of text. `strict`, so a null column stays
 * null, and `with ordinality` because the order of a list is part of it.
 */
const itemsFunction: Step = {
  notes: [
    "Postgres has no cast from a document to an array, and the `using` of a change",
    "of type may not hold the subquery that reads a list item by item. This function",
    "does the reading. It is made in the session's temporary schema, so it is gone",
    "when the connection that ran this file closes.",
  ],
  sql: [
    `create or replace function ${ITEMS}(jsonb) returns text[]`,
    "  language sql immutable strict",
    "  as $$ select array(select item from jsonb_array_elements_text($1) with ordinality as listed(item, position) order by position) $$;",
  ].join("\n"),
  shared: true,
};

const fromScalar = (from: string, to: Stored, column: string): Conversion => {
  // No `default` arm: a new way to hold a value has to say how a scalar becomes it.
  switch (to.kind) {
    case "scalar": {
      const change = scalarChange(from, to.type);

      return change.kind === "refused"
        ? notAttempted(change.why)
        : converted(
            change.kind === "cast" ? castOf(change, column, column) : change.using(column),
            change.notes,
          );
    }
    case "array":
      return notAttempted(
        "whether each stored value becomes a list of one is not something the schema says",
      );
    case "document": {
      // A document holds a value the way a record does, and a record holds a
      // date as text. `to_jsonb` of the column itself would spell an instant
      // with the session's own offset.
      const asText = scalarChange(from, "text");

      return asText.kind === "rendered"
        ? converted(`to_jsonb(${asText.using(column)})`, asText.notes)
        : converted(`to_jsonb(${column})`, ["Each value becomes the same value, as a document."]);
    }
  }
};

const fromArray = (of: string, to: Stored, column: string): Conversion => {
  // No `default` arm: a new way to hold a value has to say how a list becomes it.
  switch (to.kind) {
    case "scalar":
      return notAttempted("a list has no one value to keep");
    case "array": {
      const change = scalarChange(of, to.of);

      // Only a cast has a form for lists: Postgres casts an array by casting
      // each of its items.
      return change.kind === "cast"
        ? converted(castOf(change, column, `${column}::text`, "[]"), itemByItem(change.notes))
        : notAttempted(
            change.kind === "refused" ? change.why : noConversion(`${of}[]`, `${to.of}[]`),
          );
    }
    case "document":
      return converted(`to_jsonb(${column})`, ["Each list becomes the same list, as a document."]);
  }
};

const fromDocument = (to: Stored, column: string): Conversion => {
  // `#>> '{}'` and not `::text`: a cast spells the document, so a stored string
  // would keep its quotes. This takes the string out of them.
  const text = `${column} #>> '{}'`;
  const items = `${ITEMS}(${column})`;

  // No `default` arm: a new way to hold a value has to say how a document becomes it.
  switch (to.kind) {
    case "scalar": {
      if (to.type === "text") {
        return converted(text, [
          "A stored string becomes its text, and anything else (a number, a list, an object)",
          "its JSON spelling. A stored JSON null becomes null.",
        ]);
      }

      // Anything else is read out of that text, as a text column would be.
      // Not by the casts jsonb has of its own: its cast to a whole number
      // rounds 1.5 to 2 without a word.
      const change = scalarChange("text", to.type);

      return change.kind === "cast"
        ? converted(castOf(change, `(${text})`, `(${text})`), [
            "Read through its text: a string as it is, anything else by its JSON spelling.",
            ...change.notes,
            "A stored JSON null becomes null.",
          ])
        : notAttempted(change.kind === "refused" ? change.why : noConversion("jsonb", to.type));
    }
    case "array": {
      if (to.of === "text") {
        return converted(
          items,
          [
            "Fails if a stored document is not a list. An item that is not a string becomes",
            "its JSON spelling, and a null item stays null.",
          ],
          [itemsFunction],
        );
      }

      const change = scalarChange("text", to.of);

      return change.kind === "cast"
        ? converted(
            castOf(change, items, `${items}::text`, "[]"),
            [
              "Fails if a stored document is not a list. Then item by item, through its text:",
              ...change.notes,
            ],
            [itemsFunction],
          )
        : notAttempted(
            change.kind === "refused" ? change.why : noConversion("jsonb", `${to.of}[]`),
          );
    }
    case "document":
      // Not reachable: there is one document type, and a column that keeps its
      // type is not converted. Written so that the switch stays exhaustive.
      return converted(column, []);
  }
};

/** Chosen by what the two types store, not by what Postgres happens to have a cast for. */
const conversionOf = (from: string, to: string, column: string): Conversion => {
  const before = storedAs(from);
  const after = storedAs(to);

  // No `default` arm: a new way to hold a value has to say what it can become.
  switch (before.kind) {
    case "scalar":
      return fromScalar(before.type, after, column);
    case "array":
      return fromArray(before.of, after, column);
    case "document":
      return fromDocument(after, column);
  }
};

// ---- Columns ------------------------------------------------------------------

/**
 * What changes about a column besides how it is keyed: the statements, in the
 * order they are safe in.
 */
type ColumnChange = Readonly<{
  steps: readonly Step[];
  /**
   * Why the column's type is not converted, when it changes and is not. The
   * statement that changes it is then among `steps` with three dots where the
   * conversion goes, and none of them can run as they are.
   */
  unconverted?: string;
}>;

const columnChange = (
  table: string,
  before: ColumnDefinition,
  after: ColumnDefinition,
): ColumnChange => {
  const column = ident(after.name);
  // A check both versions have is left alone only while the type is. Postgres
  // carries a check across a change of type by reading back its own spelling
  // of it, casts and all: `"qty" >= 0` on a double precision column becomes
  // `("qty")::double precision >= (0)::double precision` on the bigint one,
  // which is not the check a table created fresh has. So around a change of
  // type every check is dropped and written again from the schema's words.
  const stays = (check: Check, others: readonly Check[]): boolean =>
    before.type === after.type && others.some((other) => sameCheck(other, check));
  // Checks go first: one written for the old type would stop the type from
  // changing (a length check on a column becoming a number).
  const drops = before.checks
    .filter((check) => !stays(check, after.checks))
    .map((check) => step(alter(table, `drop constraint ${ident(check.name)}`)));
  const adds = after.checks
    .filter((check) => !stays(check, before.checks))
    .map((check) =>
      step(alter(table, `add constraint ${ident(check.name)} check (${check.expression})`), [
        "Fails if a stored row breaks this rule.",
      ]),
    );
  const nullability =
    before.nullable === after.nullable
      ? []
      : [
          after.nullable
            ? step(alter(table, `alter column ${column} drop not null`))
            : step(alter(table, `alter column ${column} set not null`), [
                "Fails if a row holds null here. Fill those rows first.",
              ]),
        ];

  if (before.type === after.type) {
    return {
      steps: [
        ...drops,
        ...nullability,
        ...(sameDefault(before.default, after.default)
          ? []
          : [
              step(
                alter(
                  table,
                  after.default === undefined
                    ? `alter column ${column} drop default`
                    : `alter column ${column} set default ${after.default}`,
                ),
              ),
            ]),
        ...adds,
      ],
    };
  }

  const conversion = conversionOf(before.type, after.type, column);
  const retyped = (using: string): string =>
    alter(table, `alter column ${column} type ${after.type} using ${using}`);
  // The default leaves before the type changes and comes back after it.
  // Postgres refuses to change the type of a column whose default it cannot
  // cast by itself, on an empty table too ('3' is not a bigint to it). Done for
  // every change of type and not only the ones it would refuse, so that the
  // default a column ends with is always the schema's, read in the new type.
  const unset =
    before.default === undefined ? [] : [step(alter(table, `alter column ${column} drop default`))];
  const reset =
    after.default === undefined
      ? []
      : [step(alter(table, `alter column ${column} set default ${after.default}`))];

  // No `default` arm: a new outcome has to say what the file holds for it.
  switch (conversion.kind) {
    case "converted":
      return {
        steps: [
          ...drops,
          ...unset,
          ...conversion.first,
          step(retyped(conversion.using), conversion.notes),
          ...nullability,
          ...reset,
          ...adds,
        ],
      };
    case "not-attempted":
      return {
        steps: [...drops, ...unset, step(retyped("...")), ...nullability, ...reset, ...adds],
        unconverted: conversion.why,
      };
  }
};

/**
 * The steps that turn one column into another of the same name.
 *
 * They run as written unless one of two things is in the way, and then none of
 * them runs: the statements are listed, commented out and in order, under the
 * TODO that says what is.
 *
 * - **Its type changes and is not converted.** The column's new default and
 *   rules are written for a type it does not have yet (a list's length rule on
 *   what is still text is an error on an empty table), and dropping its old
 *   ones alone would leave it with neither.
 * - **How it is keyed changes.** Postgres will not make a column nullable while
 *   it is the primary key, nor give a new type or a default to one the table
 *   numbers. Which of the other statements that rules out depends on a change
 *   this planner does not attempt, so all of them wait for it.
 */
const alterColumn = (
  table: string,
  before: ColumnDefinition,
  after: ColumnDefinition,
): readonly Step[] => {
  const where = `${table}.${after.name}`;
  const rekeyed = before.primaryKey !== after.primaryKey || before.identity !== after.identity;
  const change = columnChange(table, before, after);

  if (!rekeyed && change.unconverted === undefined) return change.steps;

  const waiting = commentedOut(change.steps.map((entry) => entry.sql));
  const keyTodo: readonly Step[] = rekeyed
    ? [
        {
          notes: [
            `TODO(formation): how ${where} is keyed or numbered changed. Changing a`,
            "key means rewriting every row that refers to it, which is not attempted here.",
          ],
          sql: "",
          skipped: `the change to how ${where} is keyed or numbered`,
        },
      ]
    : [];

  if (change.unconverted !== undefined) {
    return [
      ...keyTodo,
      {
        notes: [
          `TODO(formation): ${where} changes type, from ${before.type} to ${after.type}. That is not`,
          `attempted here: ${change.unconverted}.`,
          "Until it is done by hand the table disagrees with the schema. Say how each value",
          rekeyed
            ? "converts in place of the three dots. Once its key is changed, run these, in this order:"
            : "converts in place of the three dots, then run these, in this order:",
          ...waiting,
        ],
        sql: "",
        skipped: `the change of ${where} from ${before.type} to ${after.type}`,
      },
    ];
  }

  return waiting.length === 0
    ? keyTodo
    : [
        ...keyTodo,
        {
          notes: [
            `The rest of what changed about ${where} waits for that: a column cannot always be`,
            "altered while it is the key, or while the table numbers it. Once its key is changed,",
            "run these, in this order:",
            ...waiting,
          ],
          sql: "",
        },
      ];
};

/**
 * Whether a column that appeared could be one that disappeared, under a new
 * name. A rename moves a column; it does not change what the column holds or
 * whether it is the key, so only a pair that agrees on those is offered one.
 */
const couldBe = (old: ColumnDefinition, renamed: ColumnDefinition): boolean =>
  old.type === renamed.type &&
  old.primaryKey === renamed.primaryKey &&
  old.identity === renamed.identity;

/**
 * Every statement that turns `old` into `renamed` and keeps its rows: what the
 * author runs in place of the drop and the add, if the two are one column.
 *
 * `rename column` alone is not that. Postgres rewrites a check's expression
 * when its column is renamed but keeps the check's name, and the names here
 * are made from the column's (`tasks_title_max_length`). The snapshot records
 * the new column with checks under its own name, so the next migration that
 * touched one would drop a constraint that does not exist. `drop constraint if
 * exists` would not mend that: the old check would stay in force beside the
 * new one, and the table would refuse what the API accepts. So each check is
 * renamed with the column, and whatever else differs between the two columns
 * (a rule, a default, nullability) follows as the statements it would have
 * been had the column kept its name.
 *
 * A key to another table and the index beside it are named after the column
 * as well, and stay on it through a rename under their old names. They are
 * dropped here and not renamed: the end of the file adds the new column's
 * under its name whichever way the author goes (`held`), and with the old
 * ones renamed that statement would meet a name already taken. Left as they
 * were, the column was held twice, once by a key no later migration knew of.
 * A unique constraint on the column is the same, and is dropped only where it
 * is there: one on two columns that are both renamed is met twice.
 */
const renameStatements = (
  before: TableDefinition,
  old: ColumnDefinition,
  renamed: ColumnDefinition,
): readonly string[] => {
  const table = before.name;
  const from = ident(old.name);
  const to = ident(renamed.name);
  // Each old check as the rename leaves it. One whose rule the new column
  // still has takes that check's name; one it has not keeps its old name, and
  // is dropped under it below.
  const moved = old.checks.map((check) => {
    const expression = renamedIn(check.expression, from, to);
    const twin = renamed.checks.find((candidate) => candidate.expression === expression);

    return { was: check.name, check: twin ?? { name: check.name, expression } };
  });

  return [
    alter(table, `rename column ${from} to ${to}`),
    ...foreignKeysOf(before)
      .filter((key) => key.column === old.name)
      .map((key) => alter(table, `drop constraint ${ident(key.name)}`)),
    ...indexesOf(before)
      .filter((index) => index.column === old.name)
      .map((index) => `drop index ${ident(index.name)};`),
    ...uniquesOf(before)
      .filter((unique) => unique.columns.includes(old.name))
      .map((unique) => alter(table, `drop constraint if exists ${ident(unique.name)}`)),
    ...moved
      .filter((entry) => entry.check.name !== entry.was)
      .map((entry) =>
        alter(table, `rename constraint ${ident(entry.was)} to ${ident(entry.check.name)}`),
      ),
    ...alterColumn(
      table,
      { ...old, name: renamed.name, checks: moved.map((entry) => entry.check) },
      renamed,
    ).flatMap((entry) => (entry.sql === "" ? [] : [entry.sql])),
  ];
};

/**
 * A drop beside an add is how a rename looks from here. Said above the add,
 * with the whole rename for each dropped column the new one could be: which
 * of them it was, if any, only the author knows.
 */
const renameNotes = (
  before: TableDefinition,
  column: ColumnDefinition,
  removed: readonly ColumnDefinition[],
): readonly string[] => {
  const candidates = removed.filter((old) => couldBe(old, column));
  const pointing = candidates.some(
    (old) =>
      foreignKeysOf(before).some((key) => key.column === old.name) ||
      indexesOf(before).some((index) => index.column === old.name),
  );
  const unique = candidates.some((old) =>
    uniquesOf(before).some((constraint) => constraint.columns.includes(old.name)),
  );

  return candidates.length === 0
    ? []
    : [
        `If ${ident(column.name)} is a dropped column under a new name, keep its data: delete this`,
        "statement and the drop of the old column, and run these in their place. A check is",
        "named after its column, so each is renamed too: the next migration will look for",
        "it under the new name.",
        ...(pointing
          ? [
              "A key to another table and its index are named after the column as well. They are",
              "dropped, and the end of this file makes the new column's under its name.",
            ]
          : []),
        ...(unique
          ? [
              "A unique constraint is named after its columns too. It is dropped, and where the",
              "schema still states it the end of this file adds it under its new name.",
            ]
          : []),
        ...candidates.flatMap((old) => [
          `If it was ${ident(old.name)}:`,
          ...commentedOut(renameStatements(before, old, column)),
        ]),
      ];
};

const addColumn = (
  before: TableDefinition,
  column: ColumnDefinition,
  removed: readonly ColumnDefinition[],
): Step => {
  const table = before.name;
  const name = ident(column.name);
  const renames = renameNotes(before, column, removed);
  const value = needsAValue(column)
    ? [
        "Fails if the table has rows: they have no value for this column.",
        "Give it a default here, or add it nullable, fill it, then set not null.",
      ]
    : [];

  if (!column.primaryKey) {
    return step(alter(table, `add column ${name} ${columnSql(column)}`), [...renames, ...value]);
  }

  // A column added as the key cannot be added as `primary key`: a table has
  // one, and this table's old one is dropped, if it is dropped at all, further
  // down the file. So it arrives as what a key is underneath (required), and
  // becoming the key is left to the author, like any other change of key.
  return {
    notes: [
      ...renames,
      `TODO(formation): ${table}.${column.name} is the key now. It is added here as an ordinary`,
      "required column, because the table still has its old primary key. Changing a key",
      "means rewriting every row that refers to it, which is not attempted here. Once the",
      `old key is gone, this makes the new one: alter table ${ident(table)} add primary key (${name});`,
      ...value,
    ],
    sql: alter(table, `add column ${name} ${columnSql({ ...column, primaryKey: false })}`),
    skipped: `${table}.${column.name} the table's key`,
  };
};

const alterTable = (before: TableDefinition, after: TableDefinition): readonly Step[] => {
  const table = after.name;
  const removed = before.columns.filter(
    (column) => !after.columns.some((kept) => kept.name === column.name),
  );
  const added = after.columns.filter(
    (column) => !before.columns.some((kept) => kept.name === column.name),
  );

  return [
    ...added.map((column) => addColumn(before, column, removed)),
    ...after.columns.flatMap((column) => {
      const existing = before.columns.find((candidate) => candidate.name === column.name);

      return existing === undefined ? [] : alterColumn(table, existing, column);
    }),
    ...removed.map((column) => ({
      ...step(alter(table, `drop column ${ident(column.name)}`)),
      destroys: `column ${table}.${column.name} and everything in it`,
    })),
  ];
};

// ---- What holds one table to another --------------------------------------------
//
// A foreign key is about two tables, so it is not changed where either one is.
// Every one that is to go is dropped before any table or column is touched,
// and every one that is to be there is added after all of them are: then no
// statement in between meets a key that names a table not yet created, a
// column about to change, or a table about to be dropped. The index beside
// each goes and comes with it.
//
// "To go" is more than a key the schema no longer has. A key that stays is
// let go of and added again around a change of type at either end of it
// (`retyped`), and a key of a table that is dropped is let go of where the
// table it points at is dropped too (`letGo`): Postgres changes the type of
// neither column while the key is between them, and drops no table that
// another still points at.

const sameForeignKey = (left: ForeignKey, right: ForeignKey): boolean =>
  left.name === right.name &&
  left.column === right.column &&
  left.table === right.table &&
  left.key === right.key;

const sameIndex = (left: Index, right: Index): boolean =>
  left.name === right.name && left.column === right.column;

const sameUnique = (left: UniqueConstraint, right: UniqueConstraint): boolean =>
  left.name === right.name &&
  left.columns.length === right.columns.length &&
  left.columns.every((column, at) => column === right.columns[at]);

/** The type a column of a table is held in, among some tables: nothing where they have no such column. */
const typeIn = (
  tables: readonly TableDefinition[],
  table: string,
  column: string,
): string | undefined =>
  tables
    .find((candidate) => candidate.name === table)
    ?.columns.find((candidate) => candidate.name === column)?.type;

/** Every table of a migration, as the last one left it and as this one is to. */
type Tables = Readonly<{ before: readonly TableDefinition[]; after: readonly TableDefinition[] }>;

/**
 * Whether a foreign key a table has and keeps is between columns either of
 * which changes type: the column it is on, or the key it points at.
 *
 * A key that changes type takes what points at it along (a field that points
 * holds that record's key), and with the foreign key in place Postgres
 * changes neither: `foreign key constraint ... cannot be implemented`, the
 * two columns being of different types for as long as one statement has run
 * and the other has not. So such a key is let go of first and added again
 * last, as one that changed is. Asked of the types as the snapshot and the
 * schema have them, whether or not this file converts them: where it does
 * not, the statements that would are commented out between the two, in the
 * place they are to be run from.
 */
const retyped = (table: string, key: ForeignKey, tables: Tables): boolean =>
  typeIn(tables.before, table, key.column) !== typeIn(tables.after, table, key.column) ||
  typeIn(tables.before, key.table, key.key) !== typeIn(tables.after, key.table, key.key);

/**
 * Whether the key a foreign key points at is of another type once this
 * migration has run, in a table that stays.
 *
 * Asked of a foreign key that is itself on its way out, with the column or
 * the table it is on. Such a key is otherwise left to that drop. But the
 * drop comes after the change of type (a table's columns change before any
 * is dropped, and tables are dropped last of all), and until it has run the
 * key is still between two columns, one of which Postgres will then not
 * change: `foreign key constraint ... cannot be implemented`, on a table
 * with no rows in it as much as any.
 */
const pointsAtRetyped = (key: ForeignKey, tables: Tables): boolean => {
  const now = typeIn(tables.after, key.table, key.key);

  return now !== undefined && now !== typeIn(tables.before, key.table, key.key);
};

/** Whether one version of a table has a key as the other does, with nothing about either end to change. */
const keeps = (version: TableDefinition, key: ForeignKey, table: string, tables: Tables): boolean =>
  foreignKeysOf(version).some((kept) => sameForeignKey(kept, key)) && !retyped(table, key, tables);

/**
 * What a table that stays is let go of first: each key and index it has and
 * is not to have as it is. One on a column that is dropped is left to the
 * drop, which takes with it everything that was about the column, but for a
 * key to a column that changes type in this file: see `pointsAtRetyped`.
 */
const released = (
  before: TableDefinition,
  after: TableDefinition,
  tables: Tables,
): readonly Step[] => {
  const stays = (column: string): boolean => after.columns.some((kept) => kept.name === column);

  return [
    ...foreignKeysOf(before)
      .filter((key) =>
        stays(key.column) ? !keeps(after, key, after.name, tables) : pointsAtRetyped(key, tables),
      )
      .map((key) =>
        step(
          alter(before.name, `drop constraint ${ident(key.name)}`),
          // A key the schema still has is one a reader would not expect to
          // see dropped, so the file says why, and that it comes back. So is
          // one whose column is dropped further down anyway.
          !stays(key.column)
            ? [
                `${before.name}.${key.column} is dropped below. Its key goes first: ${key.table}.${key.key} changes type before`,
                "that, and Postgres does not change it while this key points at it.",
              ]
            : foreignKeysOf(after).some((kept) => sameForeignKey(kept, key))
              ? [
                  `Added again at the end of this file. ${before.name}.${key.column} or ${key.table}.${key.key} changes type,`,
                  "and Postgres changes the type of neither while this key is between them.",
                ]
              : [],
        ),
      ),
    ...indexesOf(before)
      .filter(
        (index) => stays(index.column) && !indexesOf(after).some((kept) => sameIndex(kept, index)),
      )
      .map((index) => step(`drop index ${ident(index.name)};`)),
    // One on a column that is dropped goes with the column, whatever else it is on.
    ...uniquesOf(before)
      .filter(
        (unique) =>
          unique.columns.every(stays) && !uniquesOf(after).some((kept) => sameUnique(kept, unique)),
      )
      .map((unique) => step(alter(before.name, `drop constraint ${ident(unique.name)}`))),
  ];
};

/** A moment to the millisecond, which is all a record shows of one. */
const cut = (column: string): string => `date_trunc('milliseconds', ${ident(column)})`;

/** The columns of some constraints that hold a moment, each once. */
const momentsIn = (
  table: TableDefinition,
  uniques: readonly UniqueConstraint[],
): readonly string[] =>
  table.columns
    .filter((column) => column.type === "timestamptz")
    .map((column) => column.name)
    .filter((name) => uniques.some((unique) => unique.columns.includes(name)));

/**
 * The moments of a constraint that is added to a table with rows, cut to the
 * millisecond before it is.
 *
 * A write cuts a moment a constraint is on (`stored`, in the repository), and a
 * row from before holds the microseconds it was sent with. Left so, it is held
 * apart from a write of the same moment, and the next write of any other field
 * of it cuts it, and may then be refused for a value nobody changed.
 */
const cutMoments = (
  table: TableDefinition,
  uniques: readonly UniqueConstraint[],
): readonly Step[] =>
  momentsIn(table, uniques).map((name) =>
    step(
      `update ${ident(table.name)} set ${ident(name)} = ${cut(name)} where ${ident(name)} <> ${cut(name)};`,
      [
        `A record shows ${table.name}.${name} to the millisecond, and two are compared as they are`,
        "shown. A moment stored with more is cut to it here, as every write cuts it from now on,",
        "or it would be held apart from one that reads the same.",
      ],
    ),
  );

/**
 * What stops a unique constraint on a table with rows, and the query that
 * finds them. Which of two rows is to change is the author's to say, so nothing
 * here changes either.
 */
const sharedRows = (table: TableDefinition, unique: UniqueConstraint): readonly string[] => {
  // A moment as it is about to be held (`cutMoments`): two that differ only past
  // the millisecond are one value by the time the constraint is added.
  const columns = unique.columns
    .map((name) => (momentsIn(table, [unique]).includes(name) ? cut(name) : ident(name)))
    .join(", ");
  const blanks = unique.columns.filter((name) =>
    table.columns.some((column) => column.name === name && column.nullable),
  );

  return [
    `Stops where two rows of ${table.name} have the same ${unique.columns.join(" and ")}.`,
    "Such rows are ones the schema now says cannot be. To see them before this runs:",
    `  select ${columns}, count(*) from ${ident(table.name)}`,
    ...(blanks.length === 0
      ? []
      : [`    where ${blanks.map((name) => `${ident(name)} is not null`).join(" and ")}`]),
    `    group by ${columns} having count(*) > 1;`,
  ];
};

/**
 * What a table is held by last: each key and index it is to have and has not
 * as it is. A key added to a table that may hold rows says what stops it,
 * and how to find the rows that would.
 */
const held = (
  before: TableDefinition | undefined,
  after: TableDefinition,
  tables: Tables,
): readonly Step[] => [
  ...(before === undefined
    ? []
    : cutMoments(
        after,
        uniquesOf(after).filter(
          (unique) => !uniquesOf(before).some((kept) => sameUnique(kept, unique)),
        ),
      )),
  ...indexesOf(after)
    .filter(
      (index) => before === undefined || !indexesOf(before).some((kept) => sameIndex(kept, index)),
    )
    .map((index) => step(indexSql(after.name, index))),
  ...uniquesOf(after)
    .filter(
      (unique) =>
        before === undefined || !uniquesOf(before).some((kept) => sameUnique(kept, unique)),
    )
    .map((unique) =>
      step(uniqueSql(after.name, unique), before === undefined ? [] : sharedRows(after, unique)),
    ),
  ...foreignKeysOf(after)
    .filter((key) => before === undefined || !keeps(before, key, after.name, tables))
    .map((key) =>
      step(
        foreignKeySql(after.name, key),
        before === undefined
          ? []
          : foreignKeysOf(before).some((kept) => sameForeignKey(kept, key))
            ? // The key it had, back after a change of type (`retyped`). A
              // change this file leaves to be made by hand leaves the two
              // columns of different types, and this is the statement that
              // stops for it, so it is here that the file says so.
              [
                "The key that was dropped at the top of this file, now that the columns it is between",
                `have changed type. Fails while ${after.name}.${key.column} and ${key.table}.${key.key} are not of one type:`,
                "where the change of either is a TODO above, make that change before this runs.",
              ]
            : [
                `Stops where a row of ${after.name} holds, in ${key.column}, the key of no row of ${key.table}.`,
                "Such a row is one the schema now says cannot be. To see them before this runs:",
                `  select * from ${ident(after.name)} where ${ident(key.column)} is not null`,
                `    and ${ident(key.column)} not in (select ${ident(key.key)} from ${ident(key.table)});`,
              ],
      ),
    ),
];

type TableChange = Readonly<{
  table: string;
  kind: "create" | "alter" | "drop";
  /** Run before any table's `steps`: see `released`. */
  first: readonly Step[];
  steps: readonly Step[];
  /** Run after every table's `steps`: see `held`. */
  last: readonly Step[];
}>;

/**
 * What a table that is dropped is let go of first: each key that holds it to
 * another table that is dropped with it.
 *
 * Postgres drops no table that another still points at (`cannot drop table
 * customers because other objects depend on it`), and the tables of a file
 * are dropped in the order of their names, which is no order of what points
 * at what. No order would do for two that point at each other. With these
 * gone first, any does.
 *
 * And each key to a table that stays whose key changes type in this file
 * (`pointsAtRetyped`): tables are dropped last, so until then the key would
 * still hold that column to its old type.
 *
 * Only those. Any other key to a table that stays goes with the table it is
 * on, and so does one a table has to itself.
 */
const letGo = (
  table: TableDefinition,
  dropped: readonly TableDefinition[],
  tables: Tables,
): readonly Step[] =>
  foreignKeysOf(table)
    .filter(
      (key) =>
        key.table !== table.name &&
        (dropped.some((other) => other.name === key.table) || pointsAtRetyped(key, tables)),
    )
    .map((key) => step(alter(table.name, `drop constraint ${ident(key.name)}`)));

const changesBetween = (
  before: readonly TableDefinition[],
  after: readonly TableDefinition[],
): readonly TableChange[] => {
  const tables: Tables = { before, after };
  const dropped = before.filter((table) => !after.some((kept) => kept.name === table.name));

  return [
    ...after.flatMap((table): readonly TableChange[] => {
      const existing = before.find((candidate) => candidate.name === table.name);
      const steps =
        existing === undefined ? [step(createTableSql(table))] : alterTable(existing, table);
      const first = existing === undefined ? [] : released(existing, table, tables);
      const last = held(existing, table, tables);

      return steps.length + first.length + last.length === 0
        ? []
        : [
            {
              table: table.name,
              kind: existing === undefined ? "create" : "alter",
              first,
              steps,
              last,
            },
          ];
    }),
    // Dropped tables last, so nothing that is about to go is altered first.
    ...dropped.map((table): TableChange => ({
      table: table.name,
      kind: "drop",
      // Its own keys and indexes go with it, but for a key to another table
      // that goes too: see `letGo`. One of a table that stays and points at
      // it is that table's to let go of, and it has: a field cannot point at
      // a resource the project no longer has.
      first: letGo(table, dropped, tables),
      last: [],
      steps: [
        {
          ...step(`drop table ${ident(table.name)};`),
          destroys: `table ${table.name} and every row in it`,
        },
      ],
    })),
  ];
};

// ---- Writing ------------------------------------------------------------------

/** `0002_alter_tasks.sql`: numbered so files sort in the order they must run. */
const fileName = (sequence: number, changes: readonly TableChange[]): string => {
  const only = changes.length === 1 ? changes[0] : undefined;
  const summary =
    only !== undefined
      ? `${only.kind}_${only.table}`
      : changes.every((change) => change.kind === "create")
        ? "create_tables"
        : "update";

  return `${String(sequence).padStart(4, "0")}_${summary}.sql`;
};

const VERBS: Readonly<Record<TableChange["kind"], string>> = {
  create: "creates",
  alter: "changes",
  drop: "drops",
};

/** Every step of a file in order, with a helper two columns both asked for kept where it is first needed. */
const stepsOf = (changes: readonly TableChange[]): readonly Step[] => {
  const steps = [
    ...changes.flatMap((change) => change.first),
    ...changes.flatMap((change) => change.steps),
    ...changes.flatMap((change) => change.last),
  ];

  return steps.filter(
    (entry, index) =>
      entry.shared !== true || steps.findIndex((other) => other.sql === entry.sql) === index,
  );
};

const render = (name: string, changes: readonly TableChange[]): string => {
  const steps = stepsOf(changes);
  const destroyed = steps.flatMap((entry) =>
    entry.destroys === undefined ? [] : [entry.destroys],
  );

  return [
    `-- Migration ${name.slice(0, 4)}: ${changes.map((change) => `${VERBS[change.kind]} ${change.table}`).join(", ")}.`,
    "-- Written once from the difference between two versions of the schema, and",
    "-- not regenerated. Read it before it runs: correct it here if it is wrong.",
    ...(destroyed.length === 0
      ? []
      : ["--", "-- DESTROYS DATA:", ...destroyed.map((what) => `--   ${what}`)]),
    "",
    ...steps.flatMap((entry) => [
      ...entry.notes.map((note) => `-- ${note}`),
      ...(entry.sql === "" ? [] : [entry.sql]),
      "",
    ]),
  ].join("\n");
};

const warning = (code: Diagnostic["code"], message: string): Diagnostic => ({
  severity: "warning",
  code,
  message,
});

const diagnosticsOf = (name: string, changes: readonly TableChange[]): readonly Diagnostic[] => {
  const steps = stepsOf(changes);

  return [
    ...steps.flatMap((entry) =>
      entry.destroys === undefined
        ? []
        : [
            warning(
              "migration/destructive",
              `${name} deletes ${entry.destroys}. Read the migration before it runs.`,
            ),
          ],
    ),
    ...steps.flatMap((entry) =>
      entry.skipped === undefined
        ? []
        : [
            warning(
              "migration/not-attempted",
              `${name} does not make ${entry.skipped}. It is marked TODO in the file.`,
            ),
          ],
    ),
  ];
};

const snapshotFile = (snapshot: Snapshot): GeneratedFile => ({
  path: MIGRATION_SNAPSHOT,
  content: `${jsonText(snapshot, 2)}\n`,
});

const refusal = (message: string): MigrationOutput => ({
  diagnostics: [{ severity: "error", code: "migration/snapshot-invalid", message }],
});

const planFrom = (previous: Snapshot, input: MigrationInput): MigrationOutput => {
  const tables = byName(input.tables as readonly TableDefinition[]);
  const changes = changesBetween(previous.tables, tables);

  if (changes.length === 0) {
    // Nothing to migrate. The snapshot is written back as it was, so the file
    // is part of every run's output and a run with nothing to do changes nothing.
    return { snapshot: snapshotFile(previous), diagnostics: [] };
  }

  // One more than every number in use, by the snapshot's count or by the
  // directory's. The snapshot alone is not enough: restored from an older
  // commit, or merged from a branch that wrote fewer files, it would number
  // the next file after one that is already there, and a migration delivered
  // over an existing path replaces one that databases may have run. A name
  // with a number no file has cannot be a path that exists.
  const name = fileName(
    Math.max(highest(previous.migrations), highest(input.existing)) + 1,
    changes,
  );
  const tablesOf = (kind: TableChange["kind"]): readonly string[] =>
    changes.filter((change) => change.kind === kind).map((change) => change.table);

  return {
    migration: { path: name, content: render(name, changes) },
    snapshot: snapshotFile({
      version: 1,
      migrations: [...previous.migrations, name],
      tables,
    }),
    tables: { made: tablesOf("create"), dropped: tablesOf("drop") },
    diagnostics: diagnosticsOf(name, changes),
  };
};

/**
 * The migration that brings a database from the last snapshot to `tables`, if
 * there is anything to change, and the snapshot that follows it.
 */
export const planMigration = (input: MigrationInput): MigrationOutput => {
  const past = pastOf(input);

  // No `default` arm: a new way for the past to be unknown has to say what the run is told.
  switch (past.kind) {
    case "known":
      return planFrom(past.snapshot, input);
    case "unreadable":
      return refusal(
        `${MIGRATION_SNAPSHOT} could not be read. It records the tables the last migration left behind, and without it the next one cannot be worked out. Restore it from version control.`,
      );
    case "lost":
      return refusal(
        `${MIGRATION_SNAPSHOT} is missing, and the migrations directory already holds ${
          past.beside.length === 1
            ? past.beside[0]
            : `${past.beside.length} migrations, the latest ${past.beside[past.beside.length - 1]}`
        }. It records the tables those left behind, and without it the next migration would create every table again, over databases that have them. Restore it from version control. If it was never committed: put the schemas back as they were when the last migration was written, move the migrations out of the directory, sync once (that writes the snapshot, and one migration to delete), then move them back.`,
      );
  }
};
