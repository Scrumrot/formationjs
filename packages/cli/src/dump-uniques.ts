import { legible } from "@formationjs/core";

import type { CollationName, CollationRead, UniqueElement, UniqueRead } from "./dump-read.js";
import type { DumpCode } from "./dump-schema.js";

/**
 * What the unique constraints and unique indexes of one table come to in its
 * schema: `"x-formation-unique"` on a field, or the reason one is not carried.
 *
 * The keyword says one rule: no two records hold the same values in these
 * fields, compared as they are stored, and a record that lacks one of them is
 * the same as no other. Postgres can say more than that (some rows only, what
 * an expression works out, a nothing that equals a nothing), and a schema that
 * said less than its database without a word would be believed. So each rule
 * that is not that one is said, unless what is carried holds the rows to it
 * as it is.
 */

/** A column of the table, as far as a unique constraint asks. */
export type UniqueColumn = Readonly<{
  name: string;
  /** The property it is written as. Absent for a column that is left out of the schema. */
  property?: string;
  notNull: boolean;
  /** Written read-only and filled by the server with the moment of a write, which formation takes in no constraint. */
  stamped: boolean;
  collation?: CollationName;
  /** `citext`: two values that differ only in case are one. */
  foldsCase: boolean;
}>;

export type UniqueNote = Readonly<{
  code: Extract<DumpCode, `dump/unique-${string}`>;
  message: string;
  /** The column it is about, where it is about one. */
  column?: string;
}>;

/** What `"x-formation-unique"` holds: `true`, or the properties the field is unique within. */
export type UniqueKeyword = true | readonly string[];

export type UniquesCarried = Readonly<{
  /** The keyword of each column that carries one, by column. */
  keywords: ReadonlyMap<string, UniqueKeyword>;
  notes: readonly UniqueNote[];
}>;

/** As much of a statement as a message quotes. */
const QUOTED = 200;

const named = (name: string): string => `"${legible(name)}"`;

const listed = (names: readonly string[]): string => names.map(named).join(", ");

/**
 * The operator classes of a B-tree whose `=` is the type's own. The
 * `_pattern_ops` are among them: they order text another way, for `LIKE`, and
 * call the same values equal. Any other class is somebody's own, and what it
 * calls equal is not in the dump as anything this reads.
 */
const PLAIN_OPERATORS = new Set(
  [
    "text_ops",
    "varchar_ops",
    "bpchar_ops",
    "name_ops",
    "text_pattern_ops",
    "varchar_pattern_ops",
    "bpchar_pattern_ops",
    "int2_ops",
    "int4_ops",
    "int8_ops",
    "numeric_ops",
    "float4_ops",
    "float8_ops",
    "bool_ops",
    "uuid_ops",
    "enum_ops",
    "date_ops",
    "timestamp_ops",
    "timestamptz_ops",
  ].flatMap((name) => [name, `pg_catalog.${name}`]),
);

/**
 * Why a collation may call two different texts equal, or nothing where it
 * does not. Every one Postgres comes with is deterministic, and compares text
 * byte for byte in the end. One of the database's own is what its `CREATE
 * COLLATION` says it is, and a dump of some tables only does not have that.
 */
const looseCollation = (
  collation: CollationName,
  made: readonly CollationRead[],
): string | undefined => {
  const shown = named(
    collation.schema === undefined ? collation.name : `${collation.schema}.${collation.name}`,
  );
  const found = made.find(
    (each) =>
      each.name.name === collation.name &&
      (collation.schema === undefined || each.name.schema === collation.schema),
  );

  return found === undefined
    ? collation.schema === undefined || collation.schema === "pg_catalog"
      ? undefined
      : `the collation ${shown}, which the dump does not describe, so whether it calls different texts equal is not known`
    : found.deterministic
      ? undefined
      : `the collation ${shown}, which calls some different texts equal (deterministic = false)`;
};

/** What an element compares its column by that is not the value as stored, or nothing where it is. */
const comparedBy = (
  element: UniqueElement,
  column: UniqueColumn | undefined,
  made: readonly CollationRead[],
): string | undefined => {
  // No `default` arm: a new kind of element has to say how it compares.
  switch (element.kind) {
    case "expression":
      return undefined;
    case "overlap":
      return "overlap (WITHOUT OVERLAPS), which refuses more than two values that are the same";
    case "column": {
      const collation = element.collation ?? column?.collation;

      return element.operators !== undefined && !PLAIN_OPERATORS.has(element.operators)
        ? `the operator class ${named(element.operators)}, which may call different values equal`
        : column?.foldsCase === true
          ? "its type, citext, for which two texts that differ only in case are equal"
          : collation === undefined
            ? undefined
            : looseCollation(collation, made);
    }
  }
};

/** One rule of the table, with what every step below asks of it. */
type Rule = Readonly<{
  read: UniqueRead;
  /** Every column it names, once each: an index may name one twice. */
  columns: readonly string[];
  /** Those of them it compares as they are stored. */
  exact: readonly string[];
  notes: readonly UniqueNote[];
}>;

/** What a message calls a rule: what it is, on what, and as it is written. */
const subject = (read: UniqueRead, columns: readonly string[]): string =>
  `Its unique ${read.stated}${columns.length === 0 ? "" : ` on ${listed(columns)}`}, ${legible(read.text, QUOTED)},`;

const NOT_CARRIED =
  "It is not carried: the schema accepts two records that the database refuses as the same.";

/** The keyword a person would write for a rule on these columns, or nothing where they cannot all be in one. */
const advice = (columns: readonly (UniqueColumn | undefined)[]): string | undefined => {
  const properties = columns.flatMap((column) =>
    column?.property === undefined || column.stamped ? [] : [column.property],
  );
  const field = properties[properties.length - 1];

  return field === undefined || properties.length !== columns.length
    ? undefined
    : `"x-formation-unique": ${properties.length === 1 ? "true" : `[${listed(properties.slice(0, -1))}]`} on ${named(field)}`;
};

const ruleOf = (
  read: UniqueRead,
  columnOf: (name: string) => UniqueColumn | undefined,
  made: readonly CollationRead[],
): Rule => {
  const columns = [
    ...new Set(
      read.elements.flatMap((element) => (element.kind === "expression" ? [] : [element.name])),
    ),
  ];
  const expressions = read.elements.flatMap((element) =>
    element.kind === "expression" ? [element.text] : [],
  );
  // A column that is left out is said as that, and not as how it is compared.
  const compared = read.elements.flatMap((element) => {
    const column = element.kind === "expression" ? undefined : columnOf(element.name);
    const by = comparedBy(element, column, made);

    return element.kind === "expression" || by === undefined || column?.property === undefined
      ? []
      : [{ name: element.name, by }];
  });
  const loose = new Set(compared.map((each) => each.name));
  const unheld = columns.flatMap((name): readonly string[] => {
    const column = columnOf(name);

    return column?.property === undefined
      ? [`${named(name)} is not a field of the schema`]
      : column.stamped
        ? [
            `${named(name)} is stamped by the server with the moment of a write, which formation takes in no constraint`,
          ]
        : [];
  });
  // With no column that may be null, a null that equals a null is a rule
  // about nothing, and the constraint is the plain one.
  const nulls =
    read.nullsNotDistinct &&
    (expressions.length > 0 || columns.some((name) => columnOf(name)?.notNull !== true));
  const write = expressions.length > 0 ? undefined : advice(columns.map(columnOf));
  const about = subject(read, columns);
  const only = columns.length === 1 && expressions.length === 0 ? columns[0] : undefined;
  const note = (code: UniqueNote["code"], message: string): UniqueNote => ({
    code,
    message: `${about} ${message}`,
    ...(only === undefined ? {} : { column: only }),
  });

  return {
    read,
    columns,
    exact: columns.filter((name) => !loose.has(name)),
    notes: [
      ...(nulls
        ? [
            note(
              "dump/unique-nulls",
              `says NULLS NOT DISTINCT, so two rows that both lack a value there are the same, and "x-formation-unique" lets any number of records lack one. ${NOT_CARRIED} ${
                write === undefined
                  ? "Keep the rule in the database."
                  : `Where every record is to have a value, require it and write ${write}. Otherwise keep the rule in the database.`
              }`,
            ),
          ]
        : []),
      ...(read.where === undefined
        ? []
        : [
            note(
              "dump/unique-partial",
              `holds only the rows where ${legible(read.where, QUOTED)}, and "x-formation-unique" holds every record. ${NOT_CARRIED} ${
                write === undefined
                  ? "Keep the rule in the database."
                  : `To hold every record to it, write ${write}. To keep the condition, keep the index in the database.`
              }`,
            ),
          ]),
      ...(expressions.length === 0
        ? []
        : [
            note(
              "dump/unique-expression",
              `compares what an expression works out (${expressions.map((text) => legible(text, QUOTED)).join(", ")}), and "x-formation-unique" compares the values as they are stored. ${NOT_CARRIED} Where the expression puts text in one case, hold the field to that case with a "pattern" and write "x-formation-unique" on it. Otherwise keep the index in the database.`,
            ),
          ]),
      ...(compared.length === 0
        ? []
        : [
            note(
              "dump/unique-compared",
              `compares ${compared.map(({ name, by }) => `${named(name)} by ${by}`).join(", and ")}. "x-formation-unique" compares the values as they are stored. ${NOT_CARRIED} ${
                write === undefined
                  ? "Keep the rule in the database."
                  : `Where the values can be held to one spelling, such as one case with a "pattern", do that and write ${write}. Otherwise keep the rule in the database.`
              }`,
            ),
          ]),
      ...(unheld.length === 0
        ? []
        : [
            note(
              "dump/unique-column",
              `cannot be said in the schema: ${unheld.join(", and ")}. ${NOT_CARRIED} Each field of such a constraint is one value at the top of the record that a client may send. Keep the rule in the database, or write the field by hand as one and put "x-formation-unique" on it.`,
            ),
          ]),
    ],
  };
};

/** A rule's columns as one text, whatever their order: what makes two statements one rule. */
const setOf = (rule: Rule): string => JSON.stringify([...rule.columns].sort());

/**
 * The rule each column carries, by column: each on the last of its columns
 * that carries none yet, since the ones before it are nearly always what the
 * value is unique within. Rules of one column come first, whatever the dump's
 * order, since they have one place only and a longer one placed before them
 * could take it. A rule with no free column is in none.
 */
const placed = (rules: readonly Rule[]): ReadonlyMap<string, Rule> =>
  [
    ...rules.filter((rule) => rule.columns.length === 1),
    ...rules.filter((rule) => rule.columns.length !== 1),
  ].reduce((homes, rule) => {
    const at = rule.columns.filter((name) => !homes.has(name)).slice(-1)[0];

    return at === undefined ? homes : homes.set(at, rule);
  }, new Map<string, Rule>());

/**
 * What a table's unique rules come to. How many a dump states of one table has
 * no bound, so nothing here looks through all of them for each: a rule is
 * found by its set of columns, and the carried ones are at most one a column.
 */
export const uniquesFor = (
  uniques: readonly UniqueRead[],
  columns: readonly UniqueColumn[],
  key: string,
  made: readonly CollationRead[],
): UniquesCarried => {
  const byName = new Map(columns.map((column) => [column.name, column]));
  const columnOf = (name: string): UniqueColumn | undefined => byName.get(name);
  const rules = uniques
    .map((read) => ruleOf(read, columnOf, made))
    // No two rows share a key, so none share a key and something else: the
    // key's own constraint holds the rows to the whole of such a rule.
    .filter((rule) => !rule.exact.includes(key));
  const plain = rules.filter((rule) => rule.notes.length === 0);
  const distinct = [
    ...plain
      .reduce(
        (found, rule) => (found.has(setOf(rule)) ? found : found.set(setOf(rule), rule)),
        new Map<string, Rule>(),
      )
      .values(),
  ];
  // The rules some statement has asked at every write, whatever another says.
  const prompt = new Set(plain.filter((rule) => !rule.read.deferrable).map(setOf));
  const homes = placed(distinct);
  const carried = [...homes.values()];
  const stated = new Set(carried);
  /**
   * Whether the schema holds records to a rule without stating it: two rows
   * that are the same by it are the same by one that is carried, on some of
   * its columns. A null that equals a null is not the same by the one carried.
   */
  const held = (rule: Rule): boolean =>
    carried.some(
      (other) =>
        other.columns.every((name) => rule.exact.includes(name)) &&
        (!rule.read.nullsNotDistinct ||
          other.columns.every((name) => columnOf(name)?.notNull === true)),
    );
  const property = (name: string): string => columnOf(name)?.property ?? name;

  return {
    keywords: new Map(
      [...homes].map(([name, rule]): readonly [string, UniqueKeyword] => [
        name,
        rule.columns.length === 1
          ? true
          : rule.columns.filter((other) => other !== name).map(property),
      ]),
    ),
    notes: [
      ...rules.filter((rule) => rule.notes.length > 0 && !held(rule)).flatMap((rule) => rule.notes),
      ...distinct
        .filter((rule) => !stated.has(rule) && !held(rule))
        .map((rule): UniqueNote => ({
          code: "dump/unique-crowded",
          message: `${subject(rule.read, rule.columns)} has no field to be written on: a field states one constraint, and each of these states another already. ${NOT_CARRIED} Keep the rule in the database.`,
        })),
      ...carried
        .filter((rule) => !prompt.has(setOf(rule)))
        .map((rule): UniqueNote => ({
          code: "dump/unique-deferred",
          message: `${subject(rule.read, rule.columns)} may be asked at the end of a transaction. It is carried, and holds the records to the same rule, but formation's own table asks it at every write: two records cannot trade their values in one transaction.`,
          ...(rule.columns.length === 1 && rule.columns[0] !== undefined
            ? { column: rule.columns[0] }
            : {}),
        })),
    ],
  };
};
