import type { MappedColumn } from "@formationjs/db-postgres";
import {
  askedFields,
  ident,
  isKey,
  listAfter,
  listOrder,
  listWhere,
  mappedColumns,
  namesOne,
  recordJson,
  scopeTerm,
  seenTerm,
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
  ownOrderFields,
  rangeFields,
} from "@formationjs/resource";
import type { Kept } from "@formationjs/server-kit";

import { call, javaString, javaTextBlock, laidOut } from "./java.js";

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

/**
 * What the subject of the caller is bound as, in every statement of a resource
 * whose records are not everybody's. The kit has the same name
 * (`Statements.CALLER`).
 */
const CALLER_PARAMETER = "formation.caller";

/** The subject, cast where it stands: a driver may send text as no type at all. */
const SUBJECT = `:${CALLER_PARAMETER}::text`;

/**
 * The names a list's parameter cannot have. Two kinds Spring has no way to
 * write: a brace ends a name, and a colon starts the next. And the one the
 * caller is bound as: a filter by a field of that name would be a request
 * saying who sent it.
 */
export const unboundNames = (resource: Resource): readonly string[] =>
  listParameters(resource).filter((name) => /[{}:]/.test(name) || name === CALLER_PARAMETER);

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
export const inLines = (sql: string, width: number): string =>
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

/**
 * How each kind of field is put in order and read out of a place in a list:
 * what `Statements.Field` in the kit writes, which `OrdersTest` there holds to
 * the text made from this. By the kit's name for the kind (`Kind`).
 */
export const FIELD_KINDS = {
  ID: { type: "uuid", compared: (value: string) => value },
  // By its characters, whatever language the database is in.
  TEXT: { type: "text", compared: (value: string) => `${value} collate "C"` },
  WHOLE: { type: "bigint", compared: (value: string) => value },
  NUMBER: { type: "double precision", compared: (value: string) => value },
  BOOLEAN: { type: "boolean", compared: (value: string) => value },
  // Cast wherever it is compared, as `@formationjs/db-postgres` has every day.
  DAY: { type: "date", compared: (value: string) => `${value}::date` },
  // To the millisecond, which is as much of it as a place says.
  INSTANT: {
    type: "timestamptz",
    compared: (value: string) => `date_trunc('milliseconds', ${value})`,
  },
} as const;

export type FieldKind = keyof typeof FIELD_KINDS;

/** A field as a list is put in order by it: its name, what it holds, and its column. */
type Field = Readonly<{ name: string; kind: FieldKind; column: string }>;

type Order = Readonly<{ order: string; after: string }>;

const steps = ({ name, kind, column }: Field): Readonly<{ column: string; held: string }> => {
  const { type, compared } = FIELD_KINDS[kind];

  return {
    column: compared(column),
    held: compared(`(:after::jsonb->>'${name.replaceAll("'", "''")}')::${type}`),
  };
};

/** An order by a field and then by the key, or by the key alone, in the words the kit has for it. */
export const orderOf = (field: Field, key: Field, descending: boolean): Order => {
  const [{ column, held }, last] = [steps(field), steps(key)];
  const down = descending ? " desc" : "";
  const past = `${column} ${descending ? "<" : ">"} ${held}`;

  return field.name === key.name
    ? { order: `${column}${down}`, after: `(:after::jsonb is null or ${past})` }
    : {
        order: `${column}${down}, ${last.column}`,
        after: `(:after::jsonb is null or (${past} or (${column} = ${held} and ${last.column} > ${last.held})))`,
      };
};

/**
 * The kind under which the kit writes these orders of a field as
 * `@formationjs/db-postgres` does, if there is one. Where there is none (a
 * field that may be blank, an order by two stamps) they are written out.
 */
const kindOf = (
  name: string,
  column: string,
  key: Field,
  orders: readonly (Order & Readonly<{ descending: boolean }>)[],
): FieldKind | undefined =>
  (Object.keys(FIELD_KINDS) as readonly FieldKind[]).find((kind) =>
    orders.every(({ descending, order, after }) => {
      const written = orderOf({ name, kind, column }, key, descending);

      return written.order === order && written.after === after;
    }),
  );

const KEY_KINDS = { uuid: "ID", integer: "WHOLE", string: "TEXT" } as const;

/**
 * A record's own key, as it is sent, for a field that may name the record it
 * is in: that one is not there to be found until it is stored. A key nobody
 * sends is made as the record is, so no field can name it by then.
 */
const itselfOf = (resource: Resource): string | undefined => {
  const key = mappedColumns(resource).find((mapped) => isKey(resource, mapped));

  return key === undefined || resource.key.mintedBy === "server"
    ? undefined
    : sentValue(key, SENT_VALUE);
};

/**
 * Whether what a write is about to store names records its caller is given:
 * for a create, and for a write over a row, where a field left as the row has
 * it passes unasked. The row is read as it was, and is locked.
 */
const seenTests = (resource: Resource, kept: Kept | undefined, over: boolean): readonly string[] =>
  kept === undefined
    ? []
    : askedFields(resource, kept).flatMap(({ mapped, seen, own }) => {
        if (seen === undefined) return [];

        const value = sentValue(mapped, SENT_VALUE);
        const term = seenTerm(seen, value, SUBJECT, own ? itselfOf(resource) : undefined);
        const held = `${ident(tableName(resource))}.${ident(mapped.column.name)}`;

        return [over ? `(${held} is not distinct from ${value} or ${term})` : term];
      });

/**
 * Asks which fields name a record there is not or one the caller is not
 * given, in the order a write is refused by. Every field that points at a
 * record is asked about and not only those with a rule, so that a write wrong
 * in two is refused for the first, as it is in memory. The answer is a list,
 * and the kit leaves out of it what a write did not change.
 */
const wantingOf = (resource: Resource, kept: Kept | undefined): string | undefined => {
  if (kept === undefined || kept.seen.length === 0) return undefined;

  const terms = askedFields(resource, kept).map(({ mapped, target, seen, own }) => {
    const value = sentValue(mapped, SENT_VALUE);
    const itself = own ? itselfOf(resource) : undefined;
    const term =
      seen === undefined
        ? namesOne(target, value, undefined, itself)
        : seenTerm(seen, value, SUBJECT, itself);

    return `case when not ${term} then '${mapped.column.field.replaceAll("'", "''")}' end`;
  });

  return [
    `with ${HOLDS_SENT}`,
    "select to_jsonb(array_remove(array[",
    ...terms.map((term, at) => `  ${term}${at === terms.length - 1 ? "" : ","}`),
    `], null))::text from ${SENT}`,
  ].join("\n");
};

export const statementsOf = (resource: Resource, kept?: Kept): readonly string[] => {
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
  const mine =
    kept?.read === undefined ? undefined : scopeTerm(kept.read, resource, table, SUBJECT);
  const stamps = columns.filter(
    (mapped) => kept?.stamps.some((stamp) => stamp.name === mapped.column.field) === true,
  );
  const wheres = (tests: readonly string[]): readonly string[] =>
    tests.map((test, at) => `${at === 0 ? "where" : "  and"} ${test}`);
  const create = step(written.length > 0, [
    ...(written.length + stamps.length === 0
      ? [`insert into ${table} default values`]
      : [
          `insert into ${table} (${[...written, ...stamps].map(nameOf).join(", ")})`,
          "select",
          ...commas([
            ...written.map((mapped) => sentValue(mapped, SENT_VALUE)),
            ...stamps.map(() => SUBJECT),
          ]),
          ...(written.length === 0 ? [] : [`from ${SENT}`]),
          ...wheres(seenTests(resource, kept, false)),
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
          ...wheres([
            `${table}.${keyColumn} = ${KEY_PARAMETERS[resource.key.type]}`,
            ...(mine === undefined ? [] : [mine]),
            ...seenTests(resource, kept, true),
          ]),
          // Its own columns, and not the input it was joined to.
          `returning ${table}.*`,
        ]);
  const block = (sql: string, indent: string): readonly string[] =>
    javaTextBlock(inLines(sql, WIDTH - indent.length), indent);
  const wanting = wantingOf(resource, kept);
  const key = javaString(`${keyColumn} = ${KEY_PARAMETERS[resource.key.type]}`);
  const inner = "                    ";
  const item = `${inner}        `;
  const columnOf = (name: string): string =>
    ident(columns.find(({ column }) => column.field === name)?.column.name ?? name);
  const keyField: Field = {
    name: resource.key.name,
    kind: KEY_KINDS[resource.key.type],
    column: keyColumn,
  };
  const fieldLine = ({ name, kind, column }: Field, own: boolean): readonly string[] =>
    laidOut(
      call(`Statements.${own ? "own" : "field"}`, [
        javaString(name),
        `Kind.${kind}`,
        javaString(column),
      ]),
      item,
      ",",
      item,
    );
  /** The orders by one field, as the field where the kit can write them, or else each written out. */
  const ordersBy = (
    name: string,
    orders: readonly (Order & Readonly<{ descending: boolean }>)[],
    own: boolean,
  ): readonly string[] => {
    const column = columnOf(name);
    const kind = kindOf(name, column, keyField, orders);

    return kind !== undefined
      ? fieldLine({ name, kind, column }, own)
      : orders.flatMap(({ descending, order, after }) => [
          `${item}new Statements.Ordered(`,
          `${item}        ${own ? "null" : javaString(name)}, ${String(descending)},`,
          ...ending(block(order, `${item}        `), ","),
          ...ending(block(after, `${item}        `), "),"),
        ]);
  };
  const sorts = sortOrders(resource, columns).map((sort) => ({
    ...sort,
    order: listed(sort.order),
    after: listed(sort.after),
  }));
  const own = {
    descending: false,
    order: listed(listOrder(resource, columns)),
    after: listed(listAfter(resource, columns)),
  };
  const ordersOfKey = orderOf(keyField, keyField, false);
  const orders = [
    // Its own order is the key's where nothing is said of it.
    ...(own.order === ordersOfKey.order && own.after === ordersOfKey.after
      ? []
      : ordersBy(ownOrderFields(resource)[0]?.name ?? "", [own], true)),
    ...sorts
      .filter(({ name, descending }) => name !== resource.key.name && !descending)
      .flatMap(({ name }) =>
        ordersBy(
          name,
          sorts.filter((sort) => sort.name === name),
          false,
        ),
      ),
  ];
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
    `${inner}Statements.orders(`,
    ...ending(
      [...fieldLine(keyField, false), ...orders].map((line, at, all) =>
        at === all.length - 1 ? line.slice(0, -1) : line,
      ),
      "),",
    ),
    ...ending(block(create, inner), ","),
    ...(update === undefined ? [`${inner}null,`] : ending(block(update, inner), ",")),
    ...(mine === undefined && wanting === undefined
      ? [`${inner}${key});`]
      : [
          `${inner}${key},`,
          ...(mine === undefined ? [`${inner}null,`] : ending(block(mine, inner), ",")),
          ...(wanting === undefined ? [`${inner}null);`] : ending(block(wanting, inner), ");")),
        ]),
  ];
};

/** Lines, with something after the last. */
const ending = (lines: readonly string[], end: string): readonly string[] =>
  lines.map((line, at) => (at === lines.length - 1 ? `${line}${end}` : line));
