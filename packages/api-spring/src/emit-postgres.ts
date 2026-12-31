import type { MappedColumn } from "@formationjs/db-postgres";
import {
  ident,
  isKey,
  listAfter,
  listOrder,
  listWhere,
  mappedColumns,
  recordJson,
  sentValue,
  sortOrders,
  stampExpression,
  tableName,
} from "@formationjs/db-postgres";
import type { Resource } from "@formationjs/resource";
import {
  containsFields,
  fieldName,
  filterFields,
  inputFields,
  rangeFields,
} from "@formationjs/resource";

import { javaString, javaTextBlock } from "./java.js";

/**
 * What a resource's repository says to Postgres, as Java source.
 *
 * The clauses are the ones `@formationjs/db-postgres` writes for the
 * TypeScript repository, and the Rust one runs: which collation, where the
 * blanks go, what breaks a tie and how a column becomes a property each have
 * one place to be right or wrong in. What differs is how a value is bound.
 * Those clauses number their parameters, and Spring's `JdbcClient` takes
 * names, so each number is replaced by the name a request has for it.
 */

/** Text that stands in a statement as itself: a quoted name, or a literal in either form. */
const QUOTED = /"(?:[^"]|"")*"|E'(?:[^'\\]|''|\\[\s\S])*'|'(?:[^']|'')*'/;

const PARAMETER = new RegExp(`${QUOTED.source}|\\$(\\d+)`, "g");

/** A parameter as Spring reads one: with braces round a name it would read only the start of. */
const named = (name: string): string =>
  /^[A-Za-z][A-Za-z0-9_.]*$/.test(name) ? `:${name}` : `:{${name}}`;

/** Every parameter of a list's statement, in the order the clauses number them. */
const listParameters = (resource: Resource): readonly string[] => [
  ...filterFields(resource).map(({ name }) => name),
  ...rangeFields(resource).flatMap(({ name }) => [`${name}.from`, `${name}.to`]),
  ...containsFields(resource).map(({ name }) => `${name}.contains`),
  "limit",
  "offset",
  "after",
];

/** The names Spring has no way to write: a brace ends one, and a colon starts the next. */
export const unboundNames = (resource: Resource): readonly string[] =>
  listParameters(resource).filter((name) => /[{}:]/.test(name));

const withNames = (sql: string, names: readonly string[]): string =>
  sql.replace(PARAMETER, (whole: string, number: string | undefined) =>
    number === undefined ? whole : named(names[Number(number) - 1] ?? whole),
  );

/** How wide a line is let be, with what it stands in by. */
const WIDTH = 100;

/** What is not broken: a run with no space in it, or with one inside a quote or a parameter's braces. */
const WORDS = new RegExp(`(?::\\{[^}]*\\}|${QUOTED.source}|[^\\s"'])+`, "g");

/**
 * A statement in lines that fit, broken where a space stands outside every
 * quote: to Postgres a space and a new line are the same there. The rest of a
 * broken line stands two further in than its start. A new line in the clauses
 * is always one of theirs, and never a name's: a name that holds a character
 * nobody can see is refused where a schema is read.
 */
const inLines = (sql: string, width: number): string =>
  sql
    .split("\n")
    .flatMap((line) => {
      const indent = /^ */.exec(line)?.[0] ?? "";

      return (line.match(WORDS) ?? []).reduce<readonly string[]>((lines, word) => {
        const last = lines.at(-1);

        return last === undefined
          ? [`${indent}${word}`]
          : last.length + word.length + 1 > width
            ? [...lines, `${indent}  ${word}`]
            : [...lines.slice(0, -1), `${last} ${word}`];
      }, []);
    })
    .join("\n");

/**
 * What the step that holds the input is called. A table's name is letters,
 * digits and underscores, so none is hidden by this one.
 */
const SENT = `":sent"`;
const SENT_VALUE = `${SENT}."value"`;

/**
 * The step a write's others read the input from. The driver sends a parameter
 * once for each place it stands, and a body may be a hundred kilobytes with
 * forty properties: bound once, and read from here, it is sent once.
 */
const HOLDS_SENT = `${SENT} as (select :sent::jsonb as "value")`;

const step = (reads: boolean, statement: readonly string[]): string =>
  [
    `with${reads ? ` ${HOLDS_SENT},` : ""}`,
    `"row" as (`,
    ...statement.map((line) => `  ${line}`),
    ")",
  ].join("\n");

const KEY_PARAMETERS = {
  // Text is what is bound, so a uuid column is told so.
  uuid: ":key::uuid",
  integer: ":key",
  string: ":key",
} as const;

/** What a key is read back out of a place as. */
const KEY_TYPES = { uuid: "uuid", integer: "bigint", string: "text" } as const;

const afterKeyValue = (name: string, type: string): string =>
  `(:after::jsonb->>'${name.replaceAll("'", "''")}')::${type}`;

/** What `Statements.Ordered.ofKey` writes, to the letter: a test holds the two to each other. */
const afterKey = (column: string, name: string, type: string, descending: boolean): string =>
  `(:after::jsonb is null or ${column} ${descending ? "<" : ">"} ${afterKeyValue(name, type)})`;

export const statementsOf = (resource: Resource): readonly string[] => {
  const columns = mappedColumns(resource);
  const table = ident(tableName(resource));
  const keyColumn = ident(
    columns.find((mapped) => isKey(resource, mapped))?.column.name ?? resource.key.name,
  );
  const writable = inputFields(resource).map(fieldName);
  const written = columns.filter((mapped) => writable.includes(mapped.column.field));
  const replaced = written.filter((mapped) => !isKey(resource, mapped));
  const names = listParameters(resource);
  const listed = (sql: string): string => withNames(sql, names);
  const commas = (lines: readonly string[]): readonly string[] =>
    lines.map((line, at) => `  ${line}${at === lines.length - 1 ? "" : ","}`);
  const nameOf = (mapped: MappedColumn): string => ident(mapped.column.name);
  const assignments = [
    ...replaced.map((mapped) => `${nameOf(mapped)} = ${sentValue(mapped, SENT_VALUE)}`),
    ...columns
      .filter((mapped) => mapped.role === "updated-at")
      .map((mapped) => `${nameOf(mapped)} = ${stampExpression(mapped)}`),
  ];
  const create = step(written.length > 0, [
    ...(written.length === 0
      ? [`insert into ${table} default values`]
      : [
          `insert into ${table} (${written.map(nameOf).join(", ")})`,
          "select",
          ...commas(written.map((mapped) => sentValue(mapped, SENT_VALUE))),
          `from ${SENT}`,
        ]),
    ...(resource.key.mintedBy === "client" ? [`on conflict (${keyColumn}) do nothing`] : []),
    "returning *",
  ]);
  const update =
    assignments.length === 0
      ? undefined
      : step(replaced.length > 0, [
          `update ${table}`,
          "set",
          ...commas(assignments),
          ...(replaced.length > 0 ? [`from ${SENT}`] : []),
          `where ${table}.${keyColumn} = ${KEY_PARAMETERS[resource.key.type]}`,
          // Its own columns, and not the input it was joined to.
          `returning ${table}.*`,
        ]);
  const block = (sql: string, indent: string): readonly string[] =>
    javaTextBlock(inLines(sql, WIDTH - indent.length), indent);
  const orders = sortOrders(resource, columns);
  const ordered = (
    {
      name,
      descending,
      order,
      after,
    }: Readonly<{
      name: string | undefined;
      descending: boolean;
      order: string;
      after: string;
    }>,
    indent: string,
    end: string,
  ): readonly string[] => {
    const going = `${name === undefined ? "null" : javaString(name)}, ${String(descending)},`;
    const type = KEY_TYPES[resource.key.type];

    // The key's own order, up and down, is in every resource and most have it
    // as their list's own. The kit writes those, in the words it is compared
    // with here: an order that is any other is written out, whatever it says.
    return listed(order) === `${keyColumn}${descending ? " desc" : ""}` &&
      listed(after) === afterKey(keyColumn, resource.key.name, type, descending)
      ? [
          `${indent}Statements.Ordered.ofKey(`,
          `${indent}        ${going} ${javaString(keyColumn)}, ${javaString(afterKeyValue(resource.key.name, type))})${end}`,
        ]
      : [
          `${indent}new Statements.Ordered(`,
          `${indent}        ${going}`,
          ...ending(block(listed(order), `${indent}        `), ","),
          ...ending(block(listed(after), `${indent}        `), `)${end}`),
        ];
  };
  const inner = "                    ";
  // A line for each thing a list is narrowed by.
  const narrowing = listed(
    listWhere(resource, columns)
      .replace(/^ where /, "")
      .replaceAll(" and ($", "\nand ($"),
  );

  return [
    "            new Statements(",
    ...ending(block(recordJson(columns), inner), ","),
    `${inner}${javaString(table)},`,
    ...(narrowing === "" ? [`${inner}"",`] : ending(block(narrowing, inner), ",")),
    ...ordered(
      {
        name: undefined,
        descending: false,
        order: listOrder(resource, columns),
        after: listAfter(resource, columns),
      },
      inner,
      ",",
    ),
    ...(orders.length === 0
      ? [`${inner}List.of(),`]
      : [
          `${inner}List.of(`,
          ...orders.flatMap((order, at) =>
            ordered(order, `${inner}        `, at === orders.length - 1 ? ")," : ","),
          ),
        ]),
    ...ending(block(create, inner), ","),
    ...(update === undefined ? [`${inner}null,`] : ending(block(update, inner), ",")),
    `${inner}${javaString(`${keyColumn} = ${KEY_PARAMETERS[resource.key.type]}`)});`,
  ];
};

/** Lines, with something after the last. */
const ending = (lines: readonly string[], end: string): readonly string[] =>
  lines.map((line, at) => (at === lines.length - 1 ? `${line}${end}` : line));
