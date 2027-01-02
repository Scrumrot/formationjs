import type {
  ContainsField,
  FilterKind,
  HiddenScope,
  KeyType,
  Operation,
  OwnScope,
  RangeField,
  RangeKind,
  Resource,
  SortField,
  SortKind,
} from "@formationjs/resource";
import {
  changeField,
  containsFields,
  fieldName,
  filterFields,
  holdsNull,
  inputFields,
  narrowsList,
  ownOrderFields,
  rangeFields,
  requiredInRecord,
  sortFields,
  suppliedFields,
  supports,
  uniqueFields,
} from "@formationjs/resource";
import type { Kept, ServerBinding } from "@formationjs/server-kit";
import {
  REVISE_ATTEMPTS,
  access,
  asksWho,
  dangles,
  keyText,
  needsManaged,
  nounOf,
  pinned,
  pointingFields,
  refusesImport,
  replaces,
  takesCsv,
  unshared,
} from "@formationjs/server-kit";

import type { MappedColumn } from "./emit-table.js";
import {
  UTC_TODAY,
  constraintsFrom,
  foreignKeyFields,
  ident,
  isInstant,
  mappedColumns,
  pointingColumns,
  tableName,
  uniqueFieldConstraints,
} from "./emit-table.js";
import { tsString } from "@formationjs/core";

/**
 * The repository type, implemented against Postgres.
 *
 * Emitted from the same column map the table is emitted from, so the
 * statements cannot name a column the DDL does not create, or write a list
 * into a column the DDL made a document.
 *
 * Three decisions shape the output:
 *
 * - **No driver is imported.** The module asks for one function, `query(text,
 *   values)` resolving `{ rows }`, which is the shape node-postgres and PGlite
 *   already have. A generated file that pinned a driver would pin its version
 *   too, and would make the golden project test a driver instead of the SQL.
 * - **The database fills what the server owns.** A minted key, stamped
 *   timestamps and a field the schema gives a default come from the column
 *   defaults the table declares, read back with `returning`. So a row written
 *   by this module and a row written by a migration script are filled the same
 *   way, by the same rule.
 * - **Values are converted in SQL, not by the driver.** Drivers disagree about
 *   what a `date` or a `bigint` comes back as. A timestamp a record holds as
 *   text is selected as that text, so what the API returns does not depend on
 *   which client was plugged in.
 */

/** The module this emitter writes, relative to the resource's folder, without extension. */
export const POSTGRES_REPOSITORY_MODULE = "repository.postgres";

const quote = (value: string): string => tsString(value);

/** SQL as the body of a JavaScript template literal. */
const template = (sql: string): string =>
  `\`${sql.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")}\``;

const names = (resource: Resource): Readonly<{ factory: string }> => ({
  factory: `createPostgres${resource.name}Repository`,
});

/** Whether a column is the one a record is identified by. */
export const isKey = (resource: Resource, mapped: MappedColumn): boolean =>
  mapped.column.field === resource.key.name;

// ---- Reading ----------------------------------------------------------------

/**
 * A column in the select list. A date a record holds as ISO text is rendered
 * to that text here: always UTC, always milliseconds, which is the form
 * `Date.prototype.toISOString` writes and the in-memory repository stamps.
 */
const selected = (mapped: MappedColumn): string => {
  const column = ident(mapped.column.name);
  const held = recordExpression(mapped);

  return held === column ? column : `${held} as ${column}`;
};

/**
 * A column's value as a record holds it, as a SQL expression: the column
 * itself, or for a date held as ISO text, that text.
 *
 * It is exported for the repositories that are not written in TypeScript.
 * What a record looks like on the wire is decided here, in SQL, so a
 * repository in any language that selects with this expression reads back the
 * same record, and has no spelling of a date of its own to get wrong.
 */
export const recordExpression = (mapped: MappedColumn): string => {
  const column = ident(mapped.column.name);
  const shape = mapped.field?.shape;

  return shape?.kind === "date" && shape.encoding === "iso-string"
    ? shape.time
      ? `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : `to_char(${column}, 'YYYY-MM-DD')`
    : column;
};

/** A row's value as the record holds it, for a value known not to be null. */
const readValue = (mapped: MappedColumn): string => {
  const raw = `row[${quote(mapped.column.name)}]`;
  const shape = mapped.field?.shape;

  // `bigint` exceeds what a driver may safely hand back as a number, so most
  // hand back text. Every value here passed a validator that only accepts safe
  // integers, which is what makes the conversion exact.
  if (mapped.column.type === "bigint") return `Number(${raw})`;
  if (mapped.column.type === "bigint[]") return `(${raw} as readonly unknown[]).map(Number)`;
  if (shape?.kind === "date" && shape.encoding === "date-object") {
    return `new Date(${raw} as string | Date)`;
  }
  return raw;
};

/**
 * One property of the record built from a row. SQL has a single blank, so a
 * null column becomes whichever blank the field allows: an absent key for a
 * field a record may lack, `null` for one that is only nullable.
 *
 * Which blank is asked of the record (`requiredInRecord`), not of the request.
 * A field an authored validator always fills is optional to send and required
 * to read, and a property spread in conditionally would be optional in a type
 * that requires it: every `.default()` in an authored schema used to stop this
 * module compiling for exactly that reason.
 */
const readProperty = (resource: Resource, mapped: MappedColumn, recordType: string): string => {
  const key = keyText(mapped.column.field);
  const type = `${recordType}[${quote(mapped.column.field)}]`;
  const raw = `row[${quote(mapped.column.name)}]`;
  const value = readValue(mapped);
  const field = mapped.field;

  // The table makes exactly these columns `not null`, so there is no blank to
  // read.
  if (
    field === undefined ||
    isKey(resource, mapped) ||
    (requiredInRecord(field) && !field.nullable)
  ) {
    return `${key}: typed<${type}>(${value}),`;
  }

  return requiredInRecord(field)
    ? `${key}: typed<${type}>(${raw} === null ? null : ${value}),`
    : `...(${raw} === null ? {} : { ${key}: typed<NonNullable<${type}>>(${value}) }),`;
};

// ---- Writing ----------------------------------------------------------------

type Written = Readonly<{ mapped: MappedColumn; value: string }>;

/**
 * Whether null, in this column, is a value and not the blank.
 *
 * A field with no type (`{}` in a document, `z.unknown()`) is validated as
 * anything, and null is something. Where every record has such a field its
 * column is `jsonb not null`, and a null written as SQL NULL was refused by
 * the table the API had just validated the body for. JSON has a null of its
 * own, which that column holds, so the value is written as it: the JSON
 * document `null`. Where a record may lack the field, or the field is
 * nullable, the column has a blank and null stays that blank.
 */
export const holdsJsonNull = (mapped: MappedColumn): boolean =>
  mapped.column.storage === "document" &&
  mapped.field !== undefined &&
  requiredInRecord(mapped.field) &&
  !mapped.field.nullable &&
  holdsNull(mapped.field);

const writeValue = (mapped: MappedColumn, source: string): string => {
  const value = access(source, mapped.column.field);

  return mapped.column.storage === "document"
    ? `${holdsJsonNull(mapped) ? "anyJson" : "json"}(${value})`
    : // Only a value that may be missing needs its blank written for it. One
      // the validator always fills arrives filled.
      mapped.field !== undefined && !requiredInRecord(mapped.field)
      ? `plain(${value})`
      : value;
};

const placeholder = (mapped: MappedColumn, position: number): string =>
  mapped.column.storage === "document" ? `$${position}::jsonb` : `$${position}`;

/**
 * The same, where a column is being written. An instant that a unique
 * constraint is on is kept to the millisecond, which is all a record shows of
 * it (`selected`): with the microseconds of the text it was sent as, two
 * records that read alike would both have been let in.
 */
const stored = (resource: Resource, mapped: MappedColumn, position: number): string =>
  mapped.column.type === "timestamptz" &&
  (resource.uniques ?? []).flatMap(uniqueFields).includes(mapped.column.field)
    ? `date_trunc('milliseconds', $${position}::timestamptz)`
    : placeholder(mapped, position);

/** The columns a client's input fills, in column order. */
const inputColumns = (resource: Resource, columns: readonly MappedColumn[]): readonly Written[] => {
  const writable = inputFields(resource).map(fieldName);

  return columns
    .filter((mapped) => writable.includes(mapped.column.field))
    .map((mapped) => ({ mapped, value: writeValue(mapped, "input") }));
};

/**
 * The columns the app's own `managed` function fills on create: the fields the
 * resource says only the app can fill, by the same list the in-memory
 * repository and the `Managed` type are written from. A server-owned field
 * with a stated default is not among them, and is not written at all: its
 * column's default fills it.
 */
const suppliedColumns = (
  resource: Resource,
  columns: readonly MappedColumn[],
): readonly Written[] => {
  const supplied = suppliedFields(resource).map((entry) => entry.name);

  return needsManaged(resource)
    ? columns
        .filter((mapped) => supplied.includes(mapped.column.field))
        .map((mapped) => ({ mapped, value: writeValue(mapped, "supplied") }))
    : [];
};

// ---- Statements -------------------------------------------------------------

/**
 * Whether any operation reads a row's columns, and so needs the column list,
 * the function that builds a record from a row and the record's type. Every
 * one does: a delete answers with no record, but one that is asked whether it
 * may is asked about the record it is about to remove. A resource with no
 * operation has no use for any of them, and each declared and unused is a
 * compile error where this code lands.
 */
const returnsRecord = (resource: Resource): boolean => resource.operations.length > 0;

/**
 * The order a list is in, as what follows `order by`: oldest first where
 * records are stamped, then by key, a text key by code point. One order for
 * every repository, in any language, so that a page holds the same records
 * whichever one the routes were given.
 *
 * The stamp is compared as a sort by it is (`SORT_EXPRESSIONS`): to the
 * millisecond, and as an expression. It was the bare column, and that was
 * two orders. `order by "created_at"` means the column a statement selects
 * under that name where there is one: the TypeScript repository selects a
 * stamp held as ISO text as that text, to the millisecond, so there two
 * records made in one millisecond listed by key, as they do in memory. The
 * Rust repository selects one JSON document and no column of that name, and
 * the TypeScript one selects a stamp held as a `Date` as it is, so in those
 * the same clause meant the stored column, to the microsecond, and the same
 * two records listed in the order they were made. One schema, and the page a
 * list returned depended on the language its service was written in.
 */
export const listOrder = (resource: Resource, columns: readonly MappedColumn[]): string =>
  [...ownSteps(resource, columns).map(({ held }) => held), keyOrder(resource, columns)].join(", ");

/**
 * One thing an order reads of a row before its key, as the two sides of a
 * comparison: the column as `order by` compares it, and what a place holds
 * for it, put through the same expression. `blank` is whether a row may hold
 * nothing there, which comes last either way.
 */
type Step = Readonly<{ held: string; asked: string; descending: boolean; blank: boolean }>;

/** The column a field is held in, as SQL names it. */
const columnOf = (columns: readonly MappedColumn[], name: string): string =>
  ident(columns.find((mapped) => mapped.column.field === name)?.column.name ?? name);

/**
 * One field as an order reads it. The column's side is `SORT_EXPRESSIONS`'s,
 * which is what follows `order by`; the place's side is the same expression
 * over what the place holds. One spelling of each rule for both, so that where
 * a page starts cannot disagree with the order the pages are in.
 */
const stepOf = (
  resource: Resource,
  columns: readonly MappedColumn[],
  { name, kind, blank }: SortField,
  descending: boolean,
): Step => ({
  held: SORT_EXPRESSIONS[kind](columnOf(columns, name)),
  asked: SORT_EXPRESSIONS[kind](placed(resource, name, PLACE_CASTS[kind])),
  descending,
  blank,
});

/**
 * What the list's own order reads before the key: each creation stamp as
 * `order by` compares it, a day as a day and a point in time to the
 * millisecond. Which of the two it is is `isInstant`, the rule its column was
 * typed by, and not the shape's `time`: a `z.date()` stamp says no time and is
 * a `timestamptz`, and ordered as a day every record made on one day tied.
 * That is `ownOrderFields`'s to say, for every repository alike.
 */
const ownSteps = (resource: Resource, columns: readonly MappedColumn[]): readonly Step[] =>
  ownOrderFields(resource).map((stamp) => stepOf(resource, columns, stamp, false));

/** The key as `order by` compares it: a text key by code point. */
const keyOrder = (resource: Resource, columns: readonly MappedColumn[]): string =>
  columns
    .filter((mapped) => isKey(resource, mapped))
    .map((mapped) =>
      resource.key.type === "string"
        ? `${ident(mapped.column.name)} collate "C"`
        : ident(mapped.column.name),
    )
    .join(", ");

/**
 * A column as `order by` compares it, for each kind of sort: the rule the
 * in-memory list goes by (see `SortKind`), in the database's words.
 *
 * A date is never a bare name here, and that is deliberate. `order by "x"`
 * means the column a statement SELECTS as "x" where there is one, and only
 * otherwise the table's. A statement of this module selects a date under its
 * own name as text (`recordExpression`), so the bare name would be ordered as
 * that text; a statement of another module's selects it some other way, and
 * the same clause would mean the stored column there. A name inside an
 * expression is always the table's, so each date is one.
 */
// Exhaustive on purpose: a new kind of sort has to say how Postgres orders it.
const SORT_EXPRESSIONS: Readonly<Record<SortKind, (column: string) => string>> = {
  // By code point, and not by the database's own collation, which differs
  // from one database to the next and which nothing outside it can reproduce.
  text: (column) => `${column} collate "C"`,
  // A `uuid` column takes no collation, and compares the bytes.
  uuid: (column) => column,
  number: (column) => column,
  boolean: (column) => column,
  // The cast changes nothing a `date` column holds. It is what makes this an
  // expression: see above.
  date: (column) => `${column}::date`,
  // To the millisecond, which is as fine as a record shows a point in time.
  // The column keeps it to the microsecond, and ordered by that, two records
  // a list shows as equal would come in an order nothing on the page
  // explains, and not in the order of their keys as the in-memory list has
  // them.
  instant: (column) => `date_trunc('milliseconds', ${column})`,
};

/**
 * A sort a list can be asked for: what follows `order by` for it, and the
 * test for the rows that follow a place in it (`after`).
 */
export type SortOrder = Readonly<{
  name: string;
  descending: boolean;
  order: string;
  after: string;
}>;

/**
 * The parameter a place is bound at: after what narrows the list, its limit
 * and its offset. It is one parameter whatever the order, the place as JSON
 * (an object of the fields it holds, by the names a record has them by), and
 * null where the list is read from its start.
 *
 * One, and JSON, so that every statement of a list takes the same values: a
 * place holds a different number of things from one order to the next, and a
 * statement is bound exactly the parameters it names.
 */
export const placeParameter = (resource: Resource): number => narrowingParameters(resource) + 3;

/**
 * What a place's value is cast to, having come out of JSON as text: the type
 * its column is compared as.
 *
 * A number is always `double precision`, whatever the column is. It is what a
 * JSON number is, so a record's own value is read back to the last bit, and a
 * whole-number column compared with it is compared exactly. Cast to the
 * column's own `integer`, a cursor somebody wrote with `1.5` or `1e300` in it
 * would be an error and a 500, where it is a place like any other.
 */
// Exhaustive on purpose: a new kind of sort has to say what Postgres reads a place's value as.
const PLACE_CASTS: Readonly<Record<SortKind, string>> = {
  text: "text",
  uuid: "uuid",
  number: "double precision",
  boolean: "boolean",
  date: "date",
  instant: "timestamptz",
};

// Exhaustive on purpose: a new key type has to say what Postgres reads a place's key as.
const PLACE_KEY_CASTS: Readonly<Record<KeyType, string>> = {
  uuid: "uuid",
  // As a filter's whole number is, and for its reason (`FILTER_CASTS`).
  integer: "bigint",
  string: "text",
};

/** What a place holds in a field, as SQL: taken out of the place as text, and cast. */
const placed = (resource: Resource, field: string, cast: string): string =>
  `($${placeParameter(resource)}::jsonb->>${sqlText(field)})::${cast}`;

/**
 * The rows that follow a place in an order, as a test: those the order puts
 * after it. Step by step, as `order by` goes: past the place in the first
 * thing the order reads, or level with it there and past it in the next, and
 * last of all past it by key, which is unique.
 *
 * Where a row may hold nothing in a field, nothing comes last whichever way
 * the rest are going, as `nulls last` has it: such a row follows every place
 * that holds something, and is level with a place that holds nothing.
 * (`is not distinct from` is `=` that calls two blanks equal.) A field every
 * row holds is not tested for a blank it cannot have.
 */
const following = (steps: readonly Step[], last: string): string =>
  steps.reduceRight((rest, { held, asked, descending, blank }) => {
    const past = `${held} ${descending ? "<" : ">"} ${asked}`;

    return blank
      ? `(${past} or (${held} is null and ${asked} is not null) or (${held} is not distinct from ${asked} and ${rest}))`
      : `(${past} or (${held} = ${asked} and ${rest}))`;
  }, last);

/** Whether a row's key is past a place's, the key compared as `order by` compares it. */
const pastKey = (
  resource: Resource,
  columns: readonly MappedColumn[],
  descending: boolean,
): string => {
  const asked = placed(resource, resource.key.name, PLACE_KEY_CASTS[resource.key.type]);

  return `${keyOrder(resource, columns)} ${descending ? "<" : ">"} ${
    // A text key by code point, on both sides.
    resource.key.type === "string" ? `${asked} collate "C"` : asked
  }`;
};

/** A test for the rows that follow a place, or every row where no place was given. */
const afterPlace = (resource: Resource, test: string): string =>
  `($${placeParameter(resource)}::jsonb is null or ${test})`;

/**
 * The rows that follow a place in the list's own order, as a test for a
 * `where`: every row, where the place is null. Beside `listOrder`, which it is
 * built from the same pieces as.
 */
export const listAfter = (resource: Resource, columns: readonly MappedColumn[]): string =>
  afterPlace(resource, following(ownSteps(resource, columns), pastKey(resource, columns, false)));

/**
 * Every order a list can be asked for: each of `sortFields`, both ways.
 *
 * Then by key, smallest first both ways, which makes the order total. Rows
 * that hold nothing in the column come last both ways, and that has to be
 * said: left to itself Postgres puts them first when the rest are descending.
 *
 * Each is a whole clause decided here, so that a statement is picked from a
 * closed set and never put together from what a request said.
 */
export const sortOrders = (
  resource: Resource,
  columns: readonly MappedColumn[],
): readonly SortOrder[] => {
  const key = keyOrder(resource, columns);

  return sortFields(resource).flatMap((sort) => {
    const { name, blank } = sort;

    return [false, true].map((descending) => {
      const step = stepOf(resource, columns, sort, descending);

      return name === resource.key.name
        ? {
            name,
            descending,
            // The key is the whole order, with nothing left to break a tie.
            order: `${key}${descending ? " desc" : ""}`,
            after: afterPlace(resource, pastKey(resource, columns, descending)),
          }
        : {
            name,
            descending,
            order: `${step.held}${descending ? " desc" : ""}${blank ? " nulls last" : ""}, ${key}`,
            // Then by key, smallest first both ways, as the order has it.
            after: afterPlace(resource, following([step], pastKey(resource, columns, false))),
          };
    });
  });
};

/**
 * What a filter's parameter is cast to. A whole number is always `bigint`,
 * whatever the column is: the API reads any safe integer out of a query, and
 * one past 32 bits compared to an `integer` column matches nothing, where the
 * same value cast to `integer` would be an error and a 500.
 */
// Exhaustive on purpose: a new kind of filter has to say what Postgres calls it.
const FILTER_CASTS: Readonly<Record<FilterKind, string>> = {
  text: "text",
  boolean: "boolean",
  integer: "bigint",
  // The column's own type, which compares the number a uuid is: the same one
  // in capitals is equal. What is bound has been read as a uuid by then (the
  // handlers refuse anything else), so the cast has nothing to fail on.
  uuid: "uuid",
};

/**
 * What an end of a range is cast to: the type of the column it is compared
 * with, so that the two compare as that type and not as text. A fraction is a
 * `double precision` beside a `double precision` column, where `10` is above
 * `9.5`; as text it is below it.
 *
 * A whole number is the exception, and for the reason `FILTER_CASTS` gives: it
 * is `bigint` whatever the column is. The API reads any safe integer out of a
 * query, and one past 32 bits is a fair least or most for an `integer` column
 * to be held to, where cast to `integer` it would be an error and a 500.
 */
// Exhaustive on purpose: a new kind of range has to say what Postgres calls an end of one.
const RANGE_CASTS: Readonly<Record<RangeKind, string>> = {
  integer: "bigint",
  number: "double precision",
  date: "date",
  instant: "timestamptz",
};

/**
 * A column, and an end of a range, as the two are compared. A point in time is
 * compared to the millisecond on both sides, as a sort by it is
 * (`SORT_EXPRESSIONS`): the column keeps microseconds no record shows, and a
 * record a list shows at exactly the least it was asked for has to be in it.
 */
// Exhaustive on purpose, for the same reason.
const RANGE_EXPRESSIONS: Readonly<Record<RangeKind, (value: string) => string>> = {
  integer: (value) => value,
  number: (value) => value,
  date: (value) => value,
  instant: (value) => `date_trunc('milliseconds', ${value})`,
};

/**
 * How many parameters narrow a list: one for each filter, and two for each
 * range. The statement that lists takes its `limit` and `offset` after them,
 * and whoever binds values to it has to count as it does.
 */
export const narrowingParameters = (resource: Resource): number =>
  filterFields(resource).length +
  2 * rangeFields(resource).length +
  containsFields(resource).length;

/** The letters `CONTAINS` folds, and what each is folded to, in the same order. */
const CAPITALS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const SMALL = "abcdefghijklmnopqrstuvwxyz";

/**
 * Text with A to Z in lower case and nothing else changed, as SQL. Not
 * `lower()`, which folds by the database's own rules, and those are whatever
 * it was created with. `translate` changes the characters it is told to and
 * no others.
 */
const foldedSql = (value: string): string => `translate(${value}, '${CAPITALS}', '${SMALL}')`;

/**
 * One `.contains` as a test, the asked text in the parameter numbered `at`:
 * whether the folded text is found in the folded column, by `strpos`, which
 * reads its second argument as text and nothing else. Not `like`, in which
 * `%`, `_` and `\` mean something, and which would have the asked text
 * escaped where this has it bound as it came.
 *
 * `strpos` with empty text is 1, so empty text is found in every row that
 * holds some, and with a NULL column it is NULL, so a row that holds nothing
 * is never found. Both are `CONTAINS`'s rule.
 *
 * No index serves this: it reads every row the other tests leave. None is
 * written for it, since one that would (a trigram index on the folded column)
 * needs an extension a database may not have.
 */
const containsTerm = (
  { name }: ContainsField,
  at: number,
  columns: readonly MappedColumn[],
): string => {
  const column = ident(columns.find((mapped) => mapped.column.field === name)?.column.name ?? name);

  return `($${at}::text is null or strpos(${foldedSql(column)}, ${foldedSql(`$${at}::text`)}) > 0)`;
};

/**
 * One range as two tests, its least in the parameter numbered `first` and its
 * most in the next.
 *
 * The cast is written at both places a parameter stands, and not only where
 * it is tested for null. A driver that sends a parameter untyped lets the
 * first cast type it for the whole statement; one that sends it typed (sqlx
 * sends a Rust `String` as `text`) does not, and `"due" >= $2` would then be
 * a date compared with text, which Postgres has no operator for.
 */
const rangeTerms = (
  { name, kind }: RangeField,
  first: number,
  columns: readonly MappedColumn[],
): readonly string[] => {
  const column = ident(columns.find((mapped) => mapped.column.field === name)?.column.name ?? name);
  const held = RANGE_EXPRESSIONS[kind](column);

  return [
    { parameter: `$${first}::${RANGE_CASTS[kind]}`, operator: ">=" },
    { parameter: `$${first + 1}::${RANGE_CASTS[kind]}`, operator: "<=" },
  ].map(
    ({ parameter, operator }) =>
      `(${parameter} is null or ${held} ${operator} ${RANGE_EXPRESSIONS[kind](parameter)})`,
  );
};

/**
 * What narrows a list, as a `where` clause with a space before it, or nothing
 * for a resource no field narrows. One parameter for each filter, numbered
 * from `$1` in the order of `filterFields`; then two for each range, its least
 * and its most, in the order of `rangeFields`; then one for each `.contains`,
 * in the order of `containsFields`. Each is null where the list is not
 * narrowed by it.
 *
 * So the statement is one text whatever was asked, and never put together from
 * a request. A filter says `=` and a range `>=` and `<=`, and no more: a row
 * whose column is NULL equals nothing and is at least and at most nothing, as
 * a record that leaves the field out holds no value in the in-memory list. A
 * least above its most is two tests no row passes, and no error.
 */
export const listWhere = (resource: Resource, columns: readonly MappedColumn[]): string => {
  const filters = filterFields(resource);
  const ranges = rangeFields(resource).length;
  const terms = [
    ...filters.map(({ name, kind }, index) => {
      const column = columns.find((mapped) => mapped.column.field === name)?.column.name ?? name;

      // A uuid is cast where it is compared as well as where it is tested for
      // null, for the reason `rangeTerms` gives: a driver that sends it typed
      // as text would otherwise have a `uuid` compared with text.
      return `($${index + 1}::${FILTER_CASTS[kind]} is null or ${ident(column)} = $${index + 1}${kind === "uuid" ? "::uuid" : ""})`;
    }),
    ...rangeFields(resource).flatMap((range, index) =>
      rangeTerms(range, filters.length + 2 * index + 1, columns),
    ),
    ...containsFields(resource).map((searched, index) =>
      containsTerm(searched, filters.length + 2 * ranges + index + 1, columns),
    ),
  ];

  return terms.length === 0 ? "" : ` where ${terms.join(" and ")}`;
};

/**
 * The same clause, as the start of the one a list is read by: `where`, with a
 * space before it, and what narrows the list, ready for the test that says
 * where it is read on from (`listAfter`, or an order's own `after`). That
 * test is always there, so the clause always is.
 */
export const listWhereBefore = (resource: Resource, columns: readonly MappedColumn[]): string => {
  const narrowed = listWhere(resource, columns);

  return narrowed === "" ? " where" : `${narrowed} and`;
};

/**
 * What an update sets a stamp to: this moment, or for a date with no time,
 * today in UTC (`UTC_TODAY` says why not the session's). The same question
 * the column's type and its default asked, so an instant is not re-stamped
 * with a day.
 */
export const stampExpression = (mapped: MappedColumn): string =>
  mapped.field?.shape.kind === "date" && !isInstant(mapped.field.shape) ? UTC_TODAY : "now()";

// ---- Whose a row is ---------------------------------------------------------

/**
 * What a statement calls a row of another table where it asks whose that row
 * is: the record a field points at (`SEEN_ROW`), and the record a record is
 * seen through (`THROUGH_ROW`). Names no table has, as `AT` and `ROW` below
 * are and for their reason: a table's name is letters, digits and
 * underscores, and a table of the same name would be what the statement read
 * in its place. Two, because one is asked inside the other where a field
 * points at a record that is itself seen through another.
 */
const SEEN_ROW = `"formation:seen"`;
const THROUGH_ROW = `"formation:through"`;

/** A resource's key column, as SQL names it. */
const keyColumnOf = (resource: Resource): string =>
  ident(mappedColumns(resource).find((mapped) => isKey(resource, mapped))?.column.name ?? "id");

/**
 * The caller's subject as a statement has it, in the parameter numbered `at`.
 *
 * Always a parameter of its own, cast where it stands, and never inside the
 * `($n is null or ...)` a filter is written as. A blank there is how a filter
 * says "not narrowed", and a subject that could be read that way would be
 * every record handed to nobody in particular. Here a blank makes the test
 * null, which no row passes.
 */
const subjectAt = (at: number): string => `$${at}::text`;

/**
 * Whether a row is a caller's by a field of its own, as a test. `row` is what
 * the statement calls the row: the table's own name, or one of the two above.
 * Never left unsaid, since the test may stand inside a question about another
 * table that has a column of the same name.
 *
 * Text is compared as it is held, code point for code point, which is what
 * `===` and `includes` do over the same values in memory: a subject is not
 * folded, trimmed or normalised on its way in, and two that differ at all are
 * two callers.
 */
const ownTerm = (scope: OwnScope, resource: Resource, row: string, subject: string): string => {
  const column = `${row}.${columnOf(mappedColumns(resource), scope.field)}`;

  // No `default`: a new kind of rule has to say what a database is asked for it.
  switch (scope.kind) {
    case "caller-field":
      return `${column} = ${subject}`;
    case "list-field":
      return `${subject} = any(${column})`;
  }
};

/**
 * Whether a row is a caller's to see, as a test: by a field of its own, or by
 * the row its field points at.
 *
 * That other row is asked about in the same statement, and not read first.
 * Nothing here holds a transaction open (the module is handed a pool), so a
 * rule read in one statement and acted on in the next would be acted on after
 * it had changed: a caller taken off a thread between the two would be handed
 * its messages once more. One statement asks and answers in one step.
 */
export const scopeTerm = (
  scope: HiddenScope,
  resource: Resource,
  row: string,
  subject: string,
): string => {
  // No `default`: a new kind of rule has to say what a database is asked for it.
  switch (scope.kind) {
    case "caller-field":
    case "list-field":
      return ownTerm(scope, resource, row, subject);
    case "through":
      return `exists (select from ${ident(tableName(scope.to))} as ${THROUGH_ROW} where ${THROUGH_ROW}.${keyColumnOf(scope.to)} = ${row}.${columnOf(mappedColumns(resource), scope.field)} and ${ownTerm(scope.scope, scope.to, THROUGH_ROW, subject)})`;
  }
};

/**
 * Whether a value a write is about to store in a field names a record there
 * is, as a test, and where `scoped` is given, one its caller is given too.
 * `value` is the parameter the write stores, cast to its column's type. A
 * blank names nothing and passes.
 *
 * One test for both, because the two must be one answer: a caller told
 * "there is no such record" for a key that is free, and anything else for a
 * key that is somebody's, has been told which keys are somebody's.
 *
 * `own` is the key of the record being written, where the field may hold
 * it: a record may name itself, and is not there to be found until it is
 * stored.
 */
export const namesOne = (
  target: Readonly<{ table: string; key: string }>,
  value: string,
  scoped?: string,
  own?: string,
): string =>
  `(${value} is null or ${own === undefined ? "" : `${value} is not distinct from ${own} or `}exists (select from ${target.table} as ${SEEN_ROW} where ${SEEN_ROW}.${target.key} = ${value}${scoped === undefined ? "" : ` and ${scoped}`}))`;

/** A field that holds the key of a record not every caller is given, as a test of a value: see `namesOne`. */
export const seenTerm = (
  seen: Kept["seen"][number],
  value: string,
  subject: string,
  own?: string,
): string =>
  namesOne(
    { table: ident(tableName(seen.to)), key: keyColumnOf(seen.to) },
    value,
    scopeTerm(seen.scope, seen.to, SEEN_ROW, subject),
    own,
  );

/**
 * What a write is asked about before it is made, where a field of it names a
 * record not every caller is given: every field a client writes that holds
 * another record's key, in the order the resource has them, each with its
 * column and with the rule for the records it points at where there is one.
 *
 * Every such field and not only the ones with a rule, so that the first field
 * found wanting is the first in that order, which is the one the in-memory
 * repository answers with. Asked only about the ones with a rule, a write
 * wrong in two fields would name one of them in memory and the other here.
 *
 * One of them may name the record that is being written: a field that points
 * at the resource's own records, where the key is the client's (`own`). That
 * record is not there to be found until the write has stored it, so the
 * question of such a field is also handed the key being written, and passes
 * a value that is it. It was once left out and the foreign key left to answer
 * for it, which put it last whatever the order was: a write wrong in it and
 * in a later field named the later one here, and the earlier one in memory.
 */
export const askedFields = (
  resource: Resource,
  kept: Kept,
): readonly Readonly<{
  mapped: MappedColumn;
  target: Readonly<{ table: string; key: string }>;
  seen: Kept["seen"][number] | undefined;
  own: boolean;
}>[] => {
  const columns = mappedColumns(resource);
  const written = pointingFields(resource).map((reference) => reference.field);

  return pointingColumns(resource)
    .filter((pointing) => written.includes(pointing.field))
    .flatMap((pointing) => {
      const mapped = columns.find((candidate) => candidate.column.field === pointing.field);

      return mapped === undefined
        ? []
        : [
            {
              mapped,
              target: { table: ident(pointing.table), key: ident(pointing.key) },
              seen: kept.seen.find((reference) => reference.field === pointing.field),
              own: pointing.table === tableName(resource) && resource.key.mintedBy === "client",
            },
          ];
    });
};

/** Whether a write's question is handed the key being written: see `askedFields`. */
const asksOwnKey = (resource: Resource, kept: Kept): boolean =>
  askedFields(resource, kept).some(({ own }) => own);

/**
 * The statement that says, of a write that stored nothing or is about to be
 * made, which field of it names a record there is not or one its caller is
 * not given: a column for each of `askedFields`, numbered from 0 in their
 * order, true where the field passes. One parameter for each, in the same
 * order, then the key of the record being written where a field may hold it
 * (`asksOwnKey`), and the caller's subject last.
 */
const seenSql = (resource: Resource, kept: Kept): string => {
  const asked = askedFields(resource, kept);
  const inward = asksOwnKey(resource, kept);
  const key = mappedColumns(resource).find((mapped) => isKey(resource, mapped));
  const ownKey = `$${asked.length + 1}::${key?.column.type ?? "text"}`;
  const subject = subjectAt(asked.length + (inward ? 2 : 1));

  return `select ${asked
    .map(({ mapped, target, seen, own }, index) => {
      const value = `$${index + 1}::${mapped.column.type}`;
      const itself = own ? ownKey : undefined;

      return `${seen === undefined ? namesOne(target, value, undefined, itself) : seenTerm(seen, value, subject, itself)} as "${index}"`;
    })
    .join(", ")}`;
};

/** The columns a create fills with who is calling, and what it fills them with. */
const stampColumns = (
  kept: Kept | undefined,
  columns: readonly MappedColumn[],
): readonly Written[] =>
  (kept?.stamps ?? []).flatMap((stamp) =>
    columns
      .filter((mapped) => mapped.column.field === stamp.name)
      .map((mapped) => ({ mapped, value: "subject" })),
  );

type Statements = Readonly<{
  /** Constant declarations, in the order they are emitted. */
  declarations: readonly string[];
  /** Values for the insert and for the update, as source text. */
  createValues: readonly string[];
  updateValues: readonly string[];
  /** False when a replace has nothing to set, and so only reads. */
  updates: boolean;
}>;

const statements = (resource: Resource, sortName: string, kept?: Kept): Statements => {
  const columns = mappedColumns(resource);
  const table = ident(tableName(resource));
  const keyColumn = ident(columns.find((mapped) => isKey(resource, mapped))?.column.name ?? "id");
  const created = [
    ...inputColumns(resource, columns),
    ...suppliedColumns(resource, columns),
    ...stampColumns(kept, columns),
  ];
  // Whose a row is, as one more test of a `where`, the caller's subject in the
  // parameter numbered `at`: nothing where every row is every caller's, so
  // that such a resource's statements are the text they always were. Each
  // statement below that finds a row by its key, or many by a filter, says it
  // again for itself. None of them leaves it to a statement that ran before.
  const whose = (at: number): string | undefined =>
    kept?.read === undefined ? undefined : scopeTerm(kept.read, resource, table, subjectAt(at));
  const mine = (at: number): string => (kept?.read === undefined ? "" : ` and ${whose(at)}`);
  const seen = kept?.seen ?? [];
  // The same question of what a write is about to store in a field that names
  // a record not every caller is given, the value in the parameter the write
  // stores it from.
  //
  // `unmoved` is for a write over a row there is: a field the write leaves as
  // the row has it passes unasked. Its caller was shown that key by the record
  // itself, and is naming nothing: asked, somebody who had lost sight of what
  // a record of theirs points at could change no other field of it either.
  // The row a `where` reads is the row as it was, which the same statement
  // pins by its version, so "as the row has it" cannot have changed.
  const seenOf = (
    written: readonly Written[],
    first: number,
    subject: number,
    unmoved: boolean,
  ): readonly string[] =>
    seen.flatMap((reference) => {
      const at = written.findIndex((entry) => entry.mapped.column.field === reference.field);
      const entry = written[at];

      if (entry === undefined) return [];

      const value = `$${at + first}::${entry.mapped.column.type}`;
      const term = seenTerm(reference, value, subjectAt(subject));

      return [
        unmoved
          ? `(${table}.${ident(entry.mapped.column.name)} is not distinct from ${value} or ${term})`
          : term,
      ];
    });
  // The address names the record, so a replace never rewrites the key, even
  // one the client minted and so sends as part of its input.
  const replaced = inputColumns(resource, columns).filter(
    (written) => !isKey(resource, written.mapped),
  );
  const stamped = columns.filter((mapped) => mapped.role === "updated-at");
  const assignments = [
    ...replaced.map(
      (written, index) =>
        `${ident(written.mapped.column.name)} = ${stored(resource, written.mapped, index + 2)}`,
    ),
    ...stamped.map((mapped) => `${ident(mapped.column.name)} = ${stampExpression(mapped)}`),
  ];
  // Oldest first where the table knows when a row was created, then by key,
  // which makes the order total: the same rows come back in the same order
  // every time, so a page is a stable slice. That is all it promises. Offset
  // paging over a table that is being written to can still repeat or skip a
  // row, in any order, and without a created-at column the order is that of
  // the keys, which for minted uuids is no order a person would recognise.
  //
  // The in-memory repository sorts by the same rule, so a text key has to be
  // ordered the same way everywhere: by code point (`collate "C"`), not by the
  // database's own collation, which differs from one database to the next and
  // which nothing outside the database can reproduce.
  //
  // What does not repeat or skip is a list read from one place to the next
  // (`listAfter`): the rows that follow a place are the same rows whatever was
  // written before it.
  const order = listOrder(resource, columns);
  const where = listWhere(resource, columns);
  // What narrows the list comes first, so that the statement that counts
  // takes the same parameters under the same numbers.
  const paged = narrowingParameters(resource);

  // The caller's subject is a list's last parameter, after the place, and a
  // count's last, after what narrows it: nothing that was numbered before
  // there was a subject is numbered differently for one.
  const listed = whose(placeParameter(resource) + 1);
  const picked = `select \${COLUMNS} from ${table}${listWhereBefore(resource, columns)}${
    listed === undefined ? "" : ` ${listed} and`
  }`;
  const counted = whose(paged + 1);
  const sliced = `limit $${paged + 1} offset $${paged + 2}`;
  const orders = sortOrders(resource, columns);

  const held = `const HELD = ${template(`select \${COLUMNS}, xmin::text as "xmin" from ${table} where ${keyColumn} = $1${mine(2)}`)};`;
  // What a revise's statement asks besides the row's version: that the row is
  // still its caller's, and that what it now points at is, where the write
  // moves it. Asked by the statement that writes, so that neither can have
  // changed between the asking and the writing.
  const revising = [
    mine(replaced.length + 3),
    ...seenOf(replaced, 2, replaced.length + 3, true).map((term) => ` and ${term}`),
  ].join("");
  const creating = seenOf(created, 1, created.length + 1, false);

  const byOperation: Readonly<Record<Operation, readonly string[]>> = {
    list: [
      ...(containsFields(resource).length === 0
        ? []
        : [
            "// What a field contains is asked with `strpos` over text with A to Z folded",
            "// (`translate`), which no index serves: it reads every row the other tests",
            "// leave, and no index is written for it. One that would, a trigram index on",
            "// the folded column, needs an extension this database may not have.",
          ]),
      "// The last test of a list's `where` is where it is read on from: the rows that",
      "// follow a place in the order the list is in, or every row where no place was",
      "// given. The place is one parameter, as JSON, the last. Each side of each",
      "// comparison is what `order by` compares, the place's put through the same",
      "// expression as the column's, so a page starts where the order says it does.",
      `const LIST = ${template(`${picked} ${listAfter(resource, columns)} order by ${order} ${sliced}`)};`,
      ...(kept?.read === undefined
        ? []
        : [
            "// Counted with whose a row is in the same `where` as the list's own: a total",
            "// taken over every row would say how many there are that the caller is not",
            "// given, and narrowed by a filter, whether one of them holds a value.",
          ]),
      `const COUNT = ${template(
        `select count(*) as "total" from ${table}${
          counted === undefined
            ? where
            : where === ""
              ? ` where ${counted}`
              : `${where} and ${counted}`
        }`,
      )};`,
      "",
      "// The list in an order that was asked for: the statement above, but for what",
      "// follows `order by` and the test for what follows a place in that order.",
      "// Joined and not interpolated, so that nothing in either is read as part of",
      "// this module's code.",
      "const sorted = (after: string, order: string): string =>",
      `  [${template(picked)}, after, "order by", order, ${template(sliced)}].join(" ");`,
      "",
      "// Each order it can be asked for, smallest first and then largest first: see the",
      "// repository's sort type for the rules. Every one is written here, whole, when",
      "// the module loads, so that the statement that runs is picked from these and",
      "// never put together from what a request said.",
      `const SORTED: Readonly<Record<${sortName}["by"], readonly [ascending: string, descending: string]>> = {`,
      ...sortFields(resource).map(
        ({ name }) =>
          `${keyText(name)}: [${orders
            .filter((entry) => entry.name === name)
            .map((entry) => `sorted(${template(entry.after)}, ${template(entry.order)})`)
            .join(", ")}],`,
      ),
      "};",
      "",
    ],
    read: [],
    create: [
      ...(creating.length === 0
        ? []
        : [
            "// The insert asks for itself whether its caller is given what the new row",
            "// points at, and stores nothing where they are not: `select` in place of",
            "// `values`, with the question as its `where`. Asked first and stored after,",
            "// in two statements, a row could be stored pointing at a record the caller",
            "// had been taken off in between.",
          ]),
      `const CREATE = ${template(
        [
          created.length === 0
            ? `insert into ${table} default values`
            : creating.length > 0
              ? `insert into ${table} (${created.map((written) => ident(written.mapped.column.name)).join(", ")})\nselect ${created.map((written, index) => stored(resource, written.mapped, index + 1)).join(", ")}\nwhere ${creating.join(" and ")}`
              : `insert into ${table} (${created.map((written) => ident(written.mapped.column.name)).join(", ")})\nvalues (${created.map((written, index) => stored(resource, written.mapped, index + 1)).join(", ")})`,
          // A key the client mints can already be taken. Doing nothing and
          // returning no row turns that into a result, with no error code to parse.
          ...(resource.key.mintedBy === "client" ? [`on conflict (${keyColumn}) do nothing`] : []),
          "returning ${COLUMNS}",
        ].join("\n"),
      )};`,
      ...(creating.length > 0 && resource.key.mintedBy === "client"
        ? [
            "// Whether a key is held: asked where a create stored nothing, to say why.",
            `const TAKEN = ${template(`select 1 as "taken" from ${table} where ${keyColumn} = $1`)};`,
          ]
        : []),
      ...(takesCsv(resource)
        ? [`const CREATE_ALL = ${template(createAllSql(resource, kept))};`]
        : []),
    ],
    update:
      assignments.length === 0
        ? []
        : [
            // No replace that is told a key and a body and shown nothing, where
            // anything is asked of the record or of who writes it (`replaces`).
            ...(replaces(kept, resource)
              ? [
                  `const UPDATE = ${template(
                    `update ${table}\nset ${assignments.join(", ")}\nwhere ${keyColumn} = $1\nreturning \${COLUMNS}`,
                  )};`,
                ]
              : []),
            // A revise reads a row and writes over that row and no other. `xmin`
            // is the transaction that wrote the row as it stands, so it is the
            // row's version, kept by Postgres itself: any write gives the row a
            // new one. Read with the row and asked for again by the update, it
            // makes the two statements one step without a transaction, which
            // a client that is a pool of connections has no way to hold open.
            // No column can be called `xmin`, so the name is free in a row:
            // Postgres allows no such column, and a field of that name is
            // given another (see `SYSTEM_COLUMNS` where columns are named).
            held,
            `const REVISE = ${template(
              `update ${table}\nset ${assignments.join(", ")}\nwhere ${keyColumn} = $1 and xmin::text = $${replaced.length + 2}${revising}\nreturning \${COLUMNS}`,
            )};`,
          ],
    delete: [
      // The remove that is asked nothing. Not written where a rule says whose
      // a record is to delete: that is asked in `parting`, which is then
      // always handed over, and a statement nothing reaches would be a
      // delete with no rule in it, waiting to be called.
      ...(kept?.delete === undefined
        ? [
            `const REMOVE = ${template(`delete from ${table} where ${keyColumn} = $1${mine(2)} returning ${keyColumn}`)};`,
          ]
        : []),
      // A remove that is asked whether it may reads the row and removes that
      // row and no other, by the version a revise goes by. The statement that
      // reads is the revise's own where there is one.
      ...(supports(resource, "update") && assignments.length > 0 ? [] : [held]),
      `const REMOVE_HELD = ${template(`delete from ${table} where ${keyColumn} = $1 and xmin::text = $2${mine(3)} returning ${keyColumn}`)};`,
    ],
  };
  const reads =
    supports(resource, "read") || (supports(resource, "update") && assignments.length === 0);

  return {
    declarations: [
      ...(returnsRecord(resource)
        ? [
            "// Every statement reads the same columns, in the form a record holds them.",
            `const COLUMNS = ${template(columns.map(selected).join(", "))};`,
            "",
          ]
        : []),
      ...resource.operations.flatMap((operation) => byOperation[operation]),
      ...(reads
        ? [
            `const READ = ${template(`select \${COLUMNS} from ${table} where ${keyColumn} = $1${mine(2)}`)};`,
          ]
        : []),
      ...(kept !== undefined && kept.seen.length > 0
        ? [
            "// Which field of a write names a record there is not, or one its caller is",
            "// not given: a column for each field that holds another record's key, in",
            "// their order and numbered from 0, true where the field passes. The two are",
            "// one test, so that they are one answer.",
            `const SEEN = ${template(seenSql(resource, kept))};`,
          ]
        : []),
    ],
    createValues: created.map((written) => written.value),
    updateValues: replaced.map((written) => written.value),
    updates: assignments.length > 0,
  };
};

// ---- A file of records ------------------------------------------------------

/** What a statement that stores a file of records calls the place of each in it. */
const AT = `"formation:at"`;

/**
 * And what it calls the table where it asks for the type of the table's rows.
 * Like the one above, a name no column has: a column's name is letters, digits
 * and underscores (`snake`), and a column of this name would be what the
 * statement selected in place of the row.
 */
const ROW = `"formation:row"`;

/**
 * A blank of the type a table's rows are, for `jsonb_populate_record` to make
 * rows of: a row of the table, asked for where there is none.
 *
 * Not `null::"orders"`, which it was. A cast names a type, and a type is
 * looked for among Postgres's own before a schema's: a table called `text`,
 * `date`, `name` or `record` was cast to the type of that name, and the
 * statement failed for every file (`column sent.code does not exist`). A
 * table after `from` is looked for the other way about, so the row's type is
 * the table's whatever the table is called. It is planned once and reads
 * nothing.
 */
const rowType = (table: string): string => `(select ${ROW} from ${table} as ${ROW} where false)`;

/**
 * A name a statement makes up for itself, made longer until no table it reads
 * has it.
 */
const freeOf = (tables: readonly string[], name: string): string =>
  tables.includes(name) ? freeOf(tables, `${name}_`) : name;

/**
 * What the statement that stores a file of records calls its three steps:
 * what was sent, what of it is refused, what was stored. Each as an
 * identifier, quoted.
 *
 * They are `"sent"`, `"refused"` and `"stored"` wherever those are free, and
 * that has to be asked. A name given in `with` is, to everything after it in
 * the statement, the table of that name: `from "sent"` reads what `with "sent"`
 * made, and never a table called `sent`. A resource whose table that is had
 * every key in a file refused as taken, by the file itself, and one that
 * pointed at such a table had every record refused as pointing at nothing.
 * So each is chosen against the tables the statement reads, the resource's
 * own, every one a field of it points at and every one a rule is asked
 * through, and is made longer until it is none of them.
 *
 * The last are a step further off than any field points: a reaction names a
 * message, and whether its caller is given the message is asked of the
 * message's thread. A thread table called `sent` was read there as the file,
 * and the file answered whether its own sender was on the thread.
 *
 * Exported for the Rust repository, whose statement takes the same steps.
 */
export const createAllNames = (
  resource: Resource,
  kept?: Kept,
): Readonly<{ sent: string; refused: string; stored: string }> => {
  const tables = [
    tableName(resource),
    ...pointingColumns(resource).map(({ table }) => table),
    ...(kept?.seen ?? []).flatMap((seen) =>
      seen.scope.kind === "through" ? [tableName(seen.scope.to)] : [],
    ),
  ];

  return {
    sent: ident(freeOf(tables, "sent")),
    refused: ident(freeOf(tables, "refused")),
    stored: ident(freeOf(tables, "stored")),
  };
};

/**
 * Why the statement that stores a file of records refuses one, as the
 * statement says it: the key is held already, the key is in the file twice,
 * a field names a record there is not.
 *
 * It says which of these beside the field, and never in the field's place.
 * It used to answer one text, a kind or else the field's name, and a field
 * may be called anything: one called `taken` that pointed at nothing was read
 * as a key that was held, and in Rust was a second `"taken"` arm of one
 * `match`, which does not compile where warnings are errors.
 *
 * Exported for the Rust repository, which reads the same answer.
 */
export const IMPORT_REFUSALS = {
  taken: "taken",
  repeated: "repeated",
  dangling: "dangling",
} as const;

/** One of them and its field as the statement holds the two: a text array, the field blank where there is none. */
const refusal = (kind: keyof typeof IMPORT_REFUSALS, field?: string): string =>
  `array[${sqlText(IMPORT_REFUSALS[kind])}, ${field === undefined ? "null" : sqlText(field)}]`;

/**
 * The one statement that stores a file of records: every one of them, or none.
 *
 * One statement, and not a transaction of many, because what this module is
 * handed is a pool of connections that runs one statement at a time on any of
 * them, and a transaction needs one connection held for all of it. A statement
 * is all or nothing by itself: what it asks and what it writes are one step.
 *
 * The records are one parameter, a JSON array of objects keyed by column, and
 * each is made a row of the table by the table's own type
 * (`jsonb_populate_record`, over `rowType`), so a value is converted to its
 * column as the column reads it. Each row is asked, in order, what would
 * refuse it: a key the client mints that is held already, or by a row before
 * it in the file; a field that names a record there is not. Only where none
 * is refused is any stored, in the order of the file, and the statement
 * answers with how many, and with what was refused: the place of each, from
 * 0, why (`IMPORT_REFUSALS`), and the field where it is a field's doing, each
 * a value of its own.
 *
 * What the statement calls its own steps is `createAllNames`, and never what
 * a table it reads is called.
 *
 * A write of somebody else's can still come between, after what was asked:
 * the key taken, the record pointed at gone. The table then refuses the whole
 * statement, nothing is stored, and the repository asks again.
 *
 * Handed what is kept of who is calling (`kept`), the statement takes the
 * caller's subject as a second parameter. A field that names a record not
 * every caller is given is asked whether this caller is given it, in the
 * question that already asks whether there is one, so that the two are one
 * refusal: a file is no way to learn which keys are somebody's. And a column
 * a create fills with who is calling is among those it writes, the value in
 * each row put there by the repository and by nothing a file said. Whether a
 * key is taken is asked of every row whoever is calling: a key a client
 * chooses is never one of a resource whose records are not everybody's.
 *
 * Exported for the Rust repository, which runs the same statement.
 */
export const createAllSql = (resource: Resource, kept?: Kept): string => {
  const columns = mappedColumns(resource);
  const table = ident(tableName(resource));
  const keyColumn = ident(columns.find((mapped) => isKey(resource, mapped))?.column.name ?? "id");
  const created = [
    ...inputColumns(resource, columns),
    ...suppliedColumns(resource, columns),
    ...stampColumns(kept, columns),
  ];
  // Whether the caller is given the row a field points at, where not every
  // caller is: one more test of the row found, which the statement calls "held".
  const givenBy = (field: string): string => {
    const seen = kept?.seen.find((reference) => reference.field === field);

    return seen === undefined
      ? ""
      : ` and ${scopeTerm(seen.scope, seen.to, `"held"`, subjectAt(2))}`;
  };
  const written = pointingFields(resource).map((reference) => reference.field);
  // A record may point at itself, where its key is the client's: the row is
  // there by the time a foreign key looks.
  const own = (to: string): boolean =>
    to === tableName(resource) && resource.key.mintedBy === "client";
  const { sent, refused, stored } = createAllNames(resource, kept);
  const reasons = [
    ...(resource.key.mintedBy === "client"
      ? [
          `when exists (select from ${table} as "held" where "held".${keyColumn} = ${sent}.${keyColumn}) then ${refusal("taken")}`,
          `when row_number() over (partition by ${sent}.${keyColumn} order by ${sent}.${AT}) > 1 then ${refusal("repeated")}`,
        ]
      : []),
    ...pointingColumns(resource)
      .filter((pointing) => written.includes(pointing.field))
      .map(
        (pointing) =>
          `when ${sent}.${ident(pointing.column)} is not null${own(pointing.table) ? ` and ${sent}.${ident(pointing.column)} is distinct from ${sent}.${keyColumn}` : ""} and not exists (select from ${ident(pointing.table)} as "held" where "held".${ident(pointing.key)} = ${sent}.${ident(pointing.column)}${givenBy(pointing.field)}) then ${refusal("dangling", pointing.field)}`,
      ),
  ];
  const names = created.map((entry) => ident(entry.mapped.column.name));
  const values = created.map((entry) =>
    holdsJsonNull(entry.mapped)
      ? `coalesce(${ident(entry.mapped.column.name)}, 'null'::jsonb)`
      : ident(entry.mapped.column.name),
  );

  return [
    `with ${sent} as (select "row".${AT}, "record".* from jsonb_array_elements($1::jsonb) with ordinality as "row"("value", ${AT}) cross join lateral jsonb_populate_record(${rowType(table)}, "row"."value") as "record"),`,
    reasons.length === 0
      ? `${refused} as (select 0 as "index", '' as "why", '' as "field" where false),`
      : // What a `case` answers is one value, so the kind and the field are an
        // array of two there, and a column each by the time they are read.
        `${refused} as (select "index", "found"[1] as "why", "found"[2] as "field" from (select ${sent}.${AT} - 1 as "index", case ${reasons.join(" ")} end as "found" from ${sent}) as "asked" where "found" is not null),`,
    created.length === 0
      ? `${stored} as (insert into ${table} select from ${sent} where not exists (select from ${refused}) returning 1)`
      : `${stored} as (insert into ${table} (${names.join(", ")}) select ${values.join(", ")} from ${sent} where not exists (select from ${refused}) order by ${AT} returning 1)`,
    `select (select count(*) from ${stored}) as "created", (select coalesce(jsonb_agg(jsonb_build_array("index", "why", "field") order by "index"), '[]'::jsonb) from ${refused}) as "refused"`,
  ].join("\n");
};

/** Text as a SQL literal. */
const sqlText = (text: string): string => `'${text.replace(/'/g, "''")}'`;

/**
 * A record as the JSON object `createAllSql` makes a row of: each column a
 * create writes, under the column's name, with the value a create would
 * write. A document is its value and not its text, and a value left out is
 * left out, which the table reads as its blank.
 */
const createAllObject = (resource: Resource, kept?: Kept): string => {
  const columns = mappedColumns(resource);
  const entries = [
    ...inputColumns(resource, columns).map((entry) => ({
      entry,
      value: access("input", entry.mapped.column.field),
    })),
    ...suppliedColumns(resource, columns).map((entry) => ({
      entry,
      value: access("supplied", entry.mapped.column.field),
    })),
    // Who is calling, last, under a name no field a client writes has: the
    // column of a field only the server fills.
    ...stampColumns(kept, columns).map((entry) => ({ entry, value: entry.value })),
  ];

  return `{ ${entries
    .map(({ entry, value }) => `${quote(entry.mapped.column.name)}: ${value}`)
    .join(", ")} }`;
};

// `template` escapes `${` so SQL text cannot interpolate by accident. The one
// interpolation that is meant, the shared column list, is put back here.
const withColumns = (line: string): string => line.replace(/\\\$\{COLUMNS\}/g, "${COLUMNS}");

// ---- The module -------------------------------------------------------------

/**
 * What reads, off whatever a client threw, which foreign key refused a
 * statement. Declared where a statement of this module can be refused by one.
 */
const refusedBy = (resource: Resource): readonly string[] =>
  dangles(resource) || pinned(resource)
    ? [
        "/**",
        " * The name of the foreign key that refused a statement, or nothing where what",
        " * was thrown is anything else. A database says which with a code and the",
        " * key's name, and node-postgres and PGlite both throw an error that carries",
        " * the two. `23503` is a key that no row has. A row that is still pointed at is",
        " * `23001` from Postgres 18, and `23503` before it.",
        " */",
        "const refusedBy = (thrown: unknown): string | undefined => {",
        "const said =",
        `typeof thrown === "object" && thrown !== null`,
        "? (thrown as Readonly<Record<string, unknown>>)",
        ": {};",
        `const constraint = said["constraint"];`,
        "",
        `return (said["code"] === "23503" || said["code"] === "23001") && typeof constraint === "string"`,
        "? constraint",
        ": undefined;",
        "};",
        "",
      ]
    : [];

/**
 * What turns a write a foreign key of this table refused into the answer a
 * repository gives one: the field that names a record there is not.
 */
const pointingGuard = (resource: Resource, server: ServerBinding): readonly string[] => {
  const written = pointingFields(resource).map((reference) => reference.field);

  return dangles(resource)
    ? [
        "// This table's foreign keys, by name, and the field each is on.",
        `const FOREIGN_KEYS: readonly (readonly [string, ${server.names.referenceType}])[] = [`,
        ...foreignKeyFields(resource)
          .filter((key) => written.includes(key.field))
          .map((key) => `[${quote(key.name)}, ${quote(key.field)}],`),
        "];",
        "",
        "/**",
        " * Runs a write, and answers with the field where a foreign key of this table",
        " * refused it: the record the field names is not there, or went while this",
        " * was writing. Anything else thrown is thrown on.",
        " */",
        "const pointing = async <Result>(",
        "  write: () => Promise<Result>,",
        `): Promise<Result | Readonly<{ kind: "dangling"; field: ${server.names.referenceType} }>> => {`,
        "try {",
        "return await write();",
        "} catch (thrown) {",
        "const refused = refusedBy(thrown);",
        "const field = FOREIGN_KEYS.find(([name]) => name === refused)?.[1];",
        "",
        "if (field === undefined) throw thrown;",
        "",
        `return { kind: "dangling", field };`,
        "}",
        "};",
        "",
      ]
    : [];
};

/**
 * The same for a value another record has: what turns a write a unique
 * constraint of this table refused into the field it is refused at.
 *
 * By the constraint's name, and by no other sign. `23505` is also what a key
 * taken by somebody else's write is, and what a unique index an owner added
 * by hand says: neither is the value of a field the schema calls unique, and
 * answered as one it would send somebody to change a field nothing is wrong
 * with. Those are thrown on.
 */
const sharedGuard = (resource: Resource, server: ServerBinding): readonly string[] =>
  unshared(resource)
    ? [
        "// This table's unique constraints, by name, and the field each is told at.",
        `const UNIQUE: readonly (readonly [string, ${server.names.uniqueType}])[] = [`,
        ...uniqueFieldConstraints(resource).map(
          (unique) => `[${quote(unique.name)}, ${quote(unique.field)}],`,
        ),
        "];",
        "",
        "/**",
        " * Runs a write, and answers with the field where a unique constraint of this",
        " * table refused it: another record has the value. Read by the constraint's name,",
        " * since any other unique index refuses with the same code, and by the table where",
        " * the error names one: another schema's table may have a constraint called the",
        " * same. Anything else thrown is thrown on.",
        " */",
        "const unshared = async <Result>(",
        "  write: () => Promise<Result>,",
        `): Promise<Result | Readonly<{ kind: "taken"; field: ${server.names.uniqueType} }>> => {`,
        "try {",
        "return await write();",
        "} catch (thrown) {",
        "const said =",
        `typeof thrown === "object" && thrown !== null`,
        "? (thrown as Readonly<Record<string, unknown>>)",
        ": {};",
        "const field =",
        `said["code"] === "23505" && [undefined, ${quote(tableName(resource))}].includes(said["table"] as string | undefined)`,
        `? UNIQUE.find(([name]) => name === said["constraint"])?.[1]`,
        ": undefined;",
        "",
        "if (field === undefined) throw thrown;",
        "",
        `return { kind: "taken", field };`,
        "}",
        "};",
        "",
      ]
    : [];

/**
 * What a write the database ended for the sake of another is made again by.
 *
 * Two writes that each take the value the other gives up wait for each other
 * inside the constraint. Postgres ends one of them (a deadlock, `40P01`) and
 * keeps nothing of it, so it is a race that was lost and no fault: made again,
 * it is answered as if it had come second. The services in Java and in Rust
 * read the code the same way.
 *
 * A create and a replace are one statement, which is made again here. A revise
 * has a round of its own, and asks `change` again as it does of a row that was
 * written over (`methods`).
 */
const endedGuard = (resource: Resource, whole: boolean): readonly string[] =>
  unshared(resource)
    ? [
        "/**",
        " * Whether the database ended a write for the sake of one beside it: each waited",
        " * for a value the other was giving up (a deadlock). Nothing of it was kept.",
        " */",
        "const ended = (thrown: unknown): boolean =>",
        `typeof thrown === "object" && thrown !== null && (thrown as Readonly<Record<string, unknown>>)["code"] === "40P01";`,
        "",
        ...(whole
          ? [
              "/** Runs a statement, and again where the database ended it so. */",
              "const again = async <Result>(run: () => Promise<Result>, left = ATTEMPTS): Promise<Result> => {",
              "try {",
              "return await run();",
              "} catch (thrown) {",
              "if (left <= 1 || !ended(thrown)) throw thrown;",
              "",
              "return again(run, left - 1);",
              "}",
              "};",
              "",
            ]
          : []),
      ]
    : [];

/**
 * What a write is run through: the guards that read a refusal of the table's
 * as an answer, one inside the other, and none where nothing can be refused.
 */
const writeGuards = (resource: Resource, result: string): readonly Guarding[] => [
  ...(dangles(resource) ? [{ by: "pointing", result }] : []),
  ...(unshared(resource) ? [{ by: "unshared", result }] : []),
];

/**
 * The same for a remove: what still holds the key of the record that was to
 * go. Each field that can has two names its key may go by (`constraintsFrom`).
 */
const pinnedGuard = (resource: Resource, server: ServerBinding): readonly string[] =>
  pinned(resource)
    ? [
        "// The foreign keys that point at this table, by name, and what each is the",
        "// key of. A field's key has one of two names, by whether another field of",
        "// its table folds to the same column: both are here.",
        `const HELD_BY: readonly (readonly [string, ${server.names.referrerType}])[] = [`,
        ...resource.referencedBy.flatMap((referrer) =>
          constraintsFrom(referrer).map(
            (name) =>
              `[${quote(name)}, { resource: ${quote(referrer.from.name)}, field: ${quote(referrer.field)} }],`,
          ),
        ),
        "];",
        "",
        "/**",
        " * Runs a remove, and answers with what points at the record where a foreign",
        " * key refused it: the row is still there. Anything else thrown is thrown on.",
        " */",
        "const releasing = async <Result>(",
        "  remove: () => Promise<Result>,",
        `): Promise<Result | Readonly<{ kind: "referenced"; by: ${server.names.referrerType} }>> => {`,
        "try {",
        "return await remove();",
        "} catch (thrown) {",
        "const refused = refusedBy(thrown);",
        "const by = HELD_BY.find(([name]) => name === refused)?.[1];",
        "",
        "if (by === undefined) throw thrown;",
        "",
        `return { kind: "referenced", by };`,
        "}",
        "};",
        "",
      ]
    : [];

type Guarding = Readonly<{ by: string; result: string }>;

/** What opens a method run through guards, and what closes it. */
const opening = (guards: readonly Guarding[]): string =>
  guards
    .map(
      ({ by, result }, at) =>
        `${by}<${result}>(${at === guards.length - 1 ? "async () => {" : "() =>"}`,
    )
    .join(" ");

const closing = (guards: readonly Guarding[]): string => `}${")".repeat(guards.length)},`;

/**
 * A method's lines, run through the guards above where a constraint can
 * refuse what it does, and as they always were where none can.
 */
const guarded = (
  head: string,
  body: readonly string[],
  guards: readonly Guarding[],
): readonly string[] =>
  guards.length === 0
    ? [`${head} => {`, ...body, "},"]
    : [`${head} =>`, opening(guards), ...body, closing(guards)];

/**
 * The place a list is read on from, as the statement takes it: the JSON of the
 * place, whose members are a record's own (a `Date` writes itself as the ISO
 * text a column reads), and null where the list is read from its start.
 */
const PLACE_BOUND: readonly string[] = [
  "// Where the list is read on from, as JSON, and null from its start: every",
  "// statement of the list takes it, whichever order it is in. The total is of",
  "// every row the list has, wherever the page starts.",
  "const from = after === undefined ? null : JSON.stringify(after);",
];

/**
 * `follow`, where the list can be followed: `LIST`, the statement the list runs
 * in its own order, bound as the list binds it, and no `COUNT` beside it. No
 * statement of its own, so whatever says which rows a caller is given says it
 * of a follower in the same clause.
 *
 * And `changed`, where the list can tell of a change (`changeField`): the
 * statement the list runs when it is sorted by that stamp, bound the same way.
 */
const followMethod = (resource: Resource, server: ServerBinding): readonly string[] => {
  const asks = asksWho(server.kept).list;
  const filtered = narrowsList(resource);
  const change = changeField(resource)?.name;
  const reading = (name: string, statement: string): readonly string[] => [
    `${name}: async (${asks ? "subject, " : ""}{ limit, after${filtered ? ", filter = {}" : ""} }) => {`,
    ...(filtered ? [narrowedLine(resource)] : []),
    "const from = after === undefined ? null : JSON.stringify(after);",
    `const items = await rows(${statement}, [${filtered ? "...narrowed, " : ""}limit, 0, from${server.kept?.read === undefined ? "" : ", subject"}]);`,
    "",
    "return items.map(toRecord);",
    "},",
  ];

  return resource.followed !== true
    ? []
    : [
        ...reading("follow", "LIST"),
        ...(change === undefined ? [] : reading("changed", `${access("SORTED", change)}[0]`)),
      ];
};

/** The values a list's statement is narrowed by, in the order it takes them. */
const narrowedLine = (resource: Resource): string =>
  `const narrowed = [${[
    ...filterFields(resource).map(({ name }) => name),
    ...rangeFields(resource).flatMap(({ from, to }) => [from, to]),
    ...containsFields(resource).map(({ parameter }) => parameter),
  ]
    .map((name) => `${access("filter", name)} ?? null`)
    .join(", ")}];`;

/** The statement a list runs: its own, or the one for the order that was asked for. */
const LISTED = "sort === undefined ? LIST : SORTED[sort.by][sort.descending === true ? 1 : 0]";

/**
 * The lines that ask, inside the repository, which field of a write names a
 * record there is not or one its caller is not given (`seenSql`): written
 * where a field of the resource names a record not every caller is given.
 */
const unseenFunction = (resource: Resource, server: ServerBinding): readonly string[] => {
  const kept = server.kept;

  if (kept === undefined || kept.seen.length === 0) return [];

  const asked = askedFields(resource, kept);
  const inward = asksOwnKey(resource, kept);
  const revised = supports(resource, "update");
  // Whether a field holds what the record held: a uuid whatever case it was
  // sent in, which is how the column compares one.
  const unmoved = ({ mapped }: (typeof asked)[number]): string => {
    const field = mapped.column.field;
    const was = keyText(field) === field ? `held?.${field}` : `held?.[${quote(field)}]`;
    const sent = access("input", field);

    return mapped.column.type === "uuid"
      ? `${was}?.toLowerCase() !== ${sent}?.toLowerCase()`
      : `${was} !== ${sent}`;
  };

  return [
    "/**",
    " * The first field of a write, in the order a record has them, that names a",
    " * record there is not or one this caller is not given. One answer for the two:",
    " * a caller told apart which it was would have been told which keys are",
    " * somebody's.",
    ...(inward
      ? [
          " *",
          " * `own` is the key of the record being written. A field may hold it: a",
          " * record may name itself, and is not there to be found until it is stored.",
        ]
      : []),
    ...(revised
      ? [
          " *",
          " * `held` is the record a revise writes over. A field of a record not every",
          " * caller is given that the write leaves as `held` has it is not asked about:",
          " * the record showed its caller that key, and they are naming nothing new.",
        ]
      : []),
    " */",
    `const unseen = async (subject: string, input: ${server.names.inputType}${inward ? `, own: ${server.names.keyType}` : ""}${revised ? `, held?: ${server.names.recordType}` : ""}): Promise<${server.names.referenceType} | undefined> => {`,
    `const [seen] = await rows(SEEN, [${[...asked.map(({ mapped }) => writeValue(mapped, "input")), ...(inward ? ["own"] : []), "subject"].join(", ")}]);`,
    "",
    `return ${asked
      .map(
        (entry, index) =>
          `seen?.["${index}"] !== true${revised && entry.seen !== undefined ? ` && ${unmoved(entry)}` : ""} ? ${quote(entry.mapped.column.field)} :`,
      )
      .join(" ")} undefined;`,
    "};",
    "",
  ];
};

/** A statement that is a whole write, made again where the database can end it for another's sake. */
const onceMore = (resource: Resource, statement: string): string =>
  unshared(resource) ? `again(() => ${statement})` : statement;

const methods = (
  resource: Resource,
  built: Statements,
  server: ServerBinding,
): Readonly<Record<Operation, readonly string[]>> => {
  const kept = server.kept;
  const asks = asksWho(kept);
  const points = (kept?.seen.length ?? 0) > 0;
  // A method asked as somebody takes the caller's subject first, and a
  // statement that asks whose a row is takes it last. Both are nothing where
  // every record is every caller's, and the lines below are then the lines
  // they were.
  const who = (asked: boolean, rest: string): string =>
    asked ? ["subject", ...(rest === "" ? [] : [rest])].join(", ") : rest;
  const typedWho = (asked: boolean): string => (asked ? "subject: string, " : "");
  const whose = kept?.read === undefined ? "" : ", subject";
  const hides = kept?.read !== undefined;
  // What a create binds besides who is calling: the input's values and the
  // app's own. `input` is named only where one of them is read.
  const takesInput =
    built.createValues.length > (kept?.stamps.length ?? 0) || needsManaged(resource);
  const firstSeen = kept?.seen[0]?.field;
  // The key of the record being written, where the question of a write is
  // handed it (`asksOwnKey`): what a create was sent, and what a revise is of.
  const inward = kept !== undefined && points && asksOwnKey(resource, kept);
  const revising = writeGuards(
    resource,
    `${server.names.revisionType}<${server.names.refusalType}>`,
  );
  const sentKey = inward ? `, ${access("input", resource.key.name)}` : "";

  return {
    list: !narrowsList(resource)
      ? [
          `list: async (${who(asks.list, "{ limit, offset, after, sort }")}) => {`,
          ...PLACE_BOUND,
          "const [items, counted] = await Promise.all([",
          `rows(${LISTED}, [limit, offset, from${whose}]),`,
          hides ? "rows(COUNT, [subject])," : "rows(COUNT),",
          "]);",
          "",
          `return { items: items.map(toRecord), total: Number(counted[0]?.["total"] ?? 0) };`,
          "},",
        ]
      : [
          `list: async (${who(asks.list, "{ limit, offset, after, filter = {}, sort }")}) => {`,
          rangeFields(resource).length === 0 && containsFields(resource).length === 0
            ? "// One value for each filter, and null where the list is not narrowed by it:"
            : containsFields(resource).length === 0
              ? "// One value for each filter and each end of a range, and null where the list is not narrowed by it:"
              : rangeFields(resource).length === 0
                ? "// One value for each filter and each `.contains`, and null where the list is not narrowed by it:"
                : "// One value for each filter, each end of a range and each `.contains`, and null where the list is not narrowed by it:",
          "// the statement is the same text whatever was asked.",
          narrowedLine(resource),
          ...PLACE_BOUND,
          "const [items, counted] = await Promise.all([",
          `rows(${LISTED}, [...narrowed, limit, offset, from${whose}]),`,
          hides ? "rows(COUNT, [...narrowed, subject])," : "rows(COUNT, narrowed),",
          "]);",
          "",
          `return { items: items.map(toRecord), total: Number(counted[0]?.["total"] ?? 0) };`,
          "},",
        ],
    read: [
      `read: async (${who(asks.read, "id")}) => {`,
      `const [row] = await rows(READ, [id${whose}]);`,
      "",
      "return row === undefined ? undefined : toRecord(row);",
      "},",
    ],
    create: guarded(
      // The input is named only where it is read. Where every field is the
      // server's, the insert is `default values` and takes nothing from it, and
      // a parameter nothing reads does not compile under `noUnusedParameters`.
      // A value is the input's or the app's own function's, and that function is
      // handed the input, so one value of either kind means it is read.
      `create: async (${who(asks.create, takesInput ? "input" : "")})`,
      [
        ...(needsManaged(resource) ? ["const supplied = options.managed(input);"] : []),
        `const [row] = await ${onceMore(resource, `rows(CREATE, [${[...built.createValues, ...(points ? ["subject"] : [])].join(", ")}])`)};`,
        "",
        ...(!points
          ? [
              `return row === undefined ? { kind: "conflict" } : { kind: "created", record: toRecord(row) };`,
            ]
          : [
              `if (row !== undefined) return { kind: "created", record: toRecord(row) };`,
              "",
              ...(resource.key.mintedBy === "client"
                ? [
                    "// Nothing was stored: the key is taken, or a field names a record this",
                    "// caller is not given. The key is asked about first, which is the order the",
                    "// in-memory repository asks in.",
                    `if ((await rows(TAKEN, [${access("input", resource.key.name)}])).length > 0) return { kind: "conflict" };`,
                    "",
                    `const astray = await unseen(subject, input${sentKey});`,
                    "",
                    "// Neither, by now: a write of somebody else's came and went between the two",
                    "// statements. Answered as the key's doing, which is what storing nothing",
                    "// has always meant here.",
                    `return astray === undefined ? { kind: "conflict" } : { kind: "dangling", field: astray };`,
                  ]
                : [
                    "// Nothing was stored, and the key is the table's own: a field names a",
                    "// record there is not, or one this caller is not given. Which field is",
                    "// asked now. Where every field passes by now, somebody else's write came",
                    "// between, and the answer is still what the insert met.",
                    `return { kind: "dangling", field: (await unseen(subject, input${sentKey})) ?? ${quote(firstSeen ?? "")} };`,
                  ]),
            ]),
      ],
      writeGuards(resource, server.names.createResultType),
    ).concat(takesCsv(resource) ? createAllMethod(resource, server) : []),
    update: built.updates
      ? [
          // The same, for a replace that sets a stamp and nothing a client sent.
          ...(replaces(kept, resource)
            ? guarded(
                `update: async (${["id", ...(built.updateValues.length > 0 ? ["input"] : [])].join(", ")})`,
                [
                  `const [row] = await ${onceMore(resource, `rows(UPDATE, [${["id", ...built.updateValues].join(", ")}])`)};`,
                  "",
                  `return row === undefined ? { kind: "missing" } : { kind: "updated", record: toRecord(row) };`,
                ],
                writeGuards(resource, server.names.updateResultType),
              )
            : []),
          `revise: async <${server.names.refusalType}>(${typedWho(asks.revise)}id: ${server.names.keyType}, change: ${server.names.changeType}<${server.names.refusalType}>) => ${
            revising.length > 0 ? opening(revising) : "{"
          }`,
          `const attempt = async (left: number): Promise<${server.names.revisionType}<${server.names.refusalType}>> => {`,
          ...(hides
            ? [
                "// Found only as its caller's: one they are not given is one there is not,",
                "// and `change` is never shown it.",
              ]
            : []),
          `const [held] = await rows(HELD, [id${whose}]);`,
          "",
          `if (held === undefined) return { kind: "missing" };`,
          "",
          "const changed = await change(toRecord(held));",
          "",
          `if (changed.kind === "refuse") return { kind: "refused", refusal: changed.refusal };`,
          "",
          ...(built.updateValues.length > 0 ? ["const input = changed.input;"] : []),
          ...(points
            ? [
                "// Which field names a record its caller is not given is asked first, since",
                "// the statement that writes can only say that it wrote nothing. It asks",
                "// again for itself, so that nothing can have changed in between. A field",
                "// left as the record has it is not asked about, by either.",
                `const astray = await unseen(subject, input, ${inward ? "id, " : ""}toRecord(held));`,
                "",
                "if (astray !== undefined) {",
                "// Told so only of the row `change` was shown. One that went while it was",
                hides
                  ? "// deciding, or is no longer its caller's, is a record there is not, and one"
                  : "// deciding is a record there is not, and one",
                "// that was written over is asked about again: the order the in-memory",
                "// repository answers in, which looks for the record before it looks at what",
                "// the write names.",
                `const [still] = await rows(HELD, [id${whose}]);`,
                "",
                `if (still === undefined) return { kind: "missing" };`,
                `if (still["xmin"] !== held["xmin"]) return left > 1 ? attempt(left - 1) : { kind: "contended" };`,
                "",
                `return { kind: "dangling", field: astray };`,
                "}",
                "",
              ]
            : []),
          "// Written only over the row `change` was shown: the update asks for the",
          "// version that was read, and finds no row when another write came between.",
          ...(asks.revise
            ? [
                hides && points
                  ? "// And only while the row is still its caller's, and what it now names is."
                  : hides
                    ? "// And only while the row is still its caller's."
                    : "// And only while what it now names is its caller's to see.",
              ]
            : []),
          ...(unshared(resource)
            ? [
                "// One the database ended for the sake of another write wrote nothing either,",
                "// and is the same to what follows.",
              ]
            : []),
          `const [row] = await rows(REVISE, [${["id", ...built.updateValues, `held["xmin"]`, ...(asks.revise ? ["subject"] : [])].join(", ")}])${
            unshared(resource)
              ? ".catch((thrown: unknown): readonly Row[] => { if (!ended(thrown)) throw thrown; return []; })"
              : ""
          };`,
          "",
          `if (row !== undefined) return { kind: "revised", record: toRecord(row) };`,
          "",
          "// The row changed or went while `change` was deciding. It is asked again,",
          "// about what is held now; a row that went is then missing.",
          `return left > 1 ? attempt(left - 1) : { kind: "contended" };`,
          "};",
          "",
          "return attempt(ATTEMPTS);",
          revising.length > 0 ? closing(revising) : "},",
        ]
      : [
          // Nothing in this resource is a client's to change, so replacing a
          // record changes nothing and answers with the record as it stands.
          ...(replaces(kept, resource)
            ? [
                "update: async (id) => {",
                "const [row] = await rows(READ, [id]);",
                "",
                `return row === undefined ? { kind: "missing" } : { kind: "updated", record: toRecord(row) };`,
                "},",
              ]
            : []),
          // And a revise has nothing to write over, so nothing can come between:
          // `change` is still asked, because what it refuses is still refused.
          `revise: async <${server.names.refusalType}>(${typedWho(asks.revise)}id: ${server.names.keyType}, change: ${server.names.changeType}<${server.names.refusalType}>) => {`,
          `const [row] = await rows(READ, [id${whose}]);`,
          "",
          `if (row === undefined) return { kind: "missing" };`,
          "",
          "const record = toRecord(row);",
          "const changed = await change(record);",
          "",
          `return changed.kind === "refuse"`,
          `? { kind: "refused", refusal: changed.refusal }`,
          `: { kind: "revised", record };`,
          "},",
        ],
    delete: [
      `remove: async <${server.names.refusalType}>(${typedWho(asks.remove)}id: ${server.names.keyType}, parting${kept?.delete === undefined ? "?" : ""}: ${server.names.partingType}<${server.names.refusalType}>) => ${
        pinned(resource)
          ? `releasing<${server.names.removalType}<${server.names.refusalType}>>(async () => {`
          : "{"
      }`,
      ...(kept?.delete === undefined
        ? [
            "// With nothing to ask, one statement: it finds the row or it does not.",
            ...(hides ? ["// One its caller is not given is one it does not find."] : []),
            "if (parting === undefined)",
            `return (await rows(REMOVE, [id${whose}])).length > 0 ? { kind: "removed" } : { kind: "missing" };`,
            "",
          ]
        : [
            "// Always asked: whose a record is to delete is asked in `parting`, of the",
            "// row as it is held, and `removed` takes the leave it gives.",
          ]),
      `const attempt = async (left: number): Promise<${server.names.removalType}<${server.names.refusalType}>> => {`,
      `const [held] = await rows(HELD, [id${whose}]);`,
      "",
      `if (held === undefined) return { kind: "missing" };`,
      "",
      "const parted = await parting(toRecord(held));",
      "",
      `if (parted.kind === "refuse") return { kind: "refused", refusal: parted.refusal };`,
      "",
      "// Removed only if it is still the row `parting` was shown: the delete asks for",
      "// the version that was read, and finds no row when another write came between.",
      ...(hides ? ["// And only while the row is still its caller's."] : []),
      `const [gone] = await rows(REMOVE_HELD, [id, held["xmin"]${whose}]);`,
      "",
      kept?.delete === undefined
        ? `if (gone !== undefined) return { kind: "removed" };`
        : `if (gone !== undefined) return { kind: "removed", leave: parted.leave };`,
      "",
      "// The row changed or went while `parting` was deciding. It is asked again,",
      "// about what is held now; a row that went is then missing.",
      `return left > 1 ? attempt(left - 1) : { kind: "contended" };`,
      "};",
      "",
      "return attempt(ATTEMPTS);",
      pinned(resource) ? "})," : "},",
    ],
  };
};

/**
 * Storing a file of records: one statement (`createAllSql`), asked again
 * where a write of somebody else's came between what it asked and what it
 * stored, and refused it whole.
 */
const createAllMethod = (resource: Resource, server: ServerBinding): readonly string[] => {
  const managed = needsManaged(resource);
  const kept = server.kept;
  const object = createAllObject(resource, kept);
  // Asked as somebody where a create is. The statement takes the subject
  // only where it asks whose a record is; a field filled with who is calling
  // is filled in each row above, before the statement is handed any.
  const head = asksWho(kept).create
    ? "createAll: async (subject, inputs) => {"
    : "createAll: async (inputs) => {";
  const bound = (kept?.seen.length ?? 0) > 0 ? "[sent, subject]" : "[sent]";
  const sent = [
    "// The records as one JSON array, each keyed by the columns a create writes.",
    managed
      ? `const sent = JSON.stringify(inputs.map((input) => { const supplied = options.managed(input); return ${object}; }));`
      : object === "{  }"
        ? "const sent = JSON.stringify(inputs.map(() => ({})));"
        : `const sent = JSON.stringify(inputs.map((input) => (${object})));`,
  ];

  return refusesImport(resource)
    ? [
        head,
        ...sent,
        `const attempt = async (left: number): Promise<${server.names.importResultType}> => {`,
        "try {",
        `const [row] = await rows(CREATE_ALL, ${bound});`,
        // Each as its place in the file, why, and the field where it is a field's
        // doing. Why is read from the second and from nothing else: a field may be
        // called what a kind is called.
        `const refused = (row?.["refused"] ?? []) as readonly (readonly [number, string, string | null])[];`,
        "",
        "return refused.length === 0",
        `? { kind: "created", count: Number(row?.["created"] ?? 0) }`,
        ": {",
        `kind: "refused",`,
        // Only what is read is named: where nothing points, no field, and where
        // the key is the server's, no kind, there being one.
        `refusals: refused.map(([${["index", resource.key.mintedBy === "client" ? "why" : "", ...(dangles(resource) ? ["field"] : [])].join(", ")}]) =>`,
        `(${[
          ...(resource.key.mintedBy === "client"
            ? [
                `why === ${quote(IMPORT_REFUSALS.taken)} ? { index, kind: "taken" as const } :`,
                ...(dangles(resource)
                  ? [
                      `why === ${quote(IMPORT_REFUSALS.repeated)} ? { index, kind: "repeated" as const } :`,
                    ]
                  : []),
              ]
            : []),
          dangles(resource)
            ? `{ index, kind: "dangling" as const, field: field as ${server.names.referenceType} }`
            : `{ index, kind: "repeated" as const }`,
        ].join(" ")}),`,
        "),",
        "};",
        "} catch (thrown) {",
        "// Somebody else's write came between what was asked and what was stored,",
        "// and the table refused the statement whole: nothing was stored. Asked",
        "// again, the statement finds what that write did.",
        `const code = typeof thrown === "object" && thrown !== null ? (thrown as Readonly<Record<string, unknown>>)["code"] : undefined;`,
        "",
        `if (left > 1 && (code === "23505" || code === "23503")) return attempt(left - 1);`,
        "",
        "throw thrown;",
        "}",
        "};",
        "",
        "return attempt(ATTEMPTS);",
        "},",
      ]
    : [
        head,
        ...sent,
        `const [row] = await rows(CREATE_ALL, ${bound});`,
        "",
        `return { kind: "created", count: Number(row?.["created"] ?? 0) };`,
        "},",
      ];
};

export const emitPostgresRepository = (resource: Resource, server: ServerBinding): string => {
  const columns = mappedColumns(resource);
  const kept = server.kept;
  const built = statements(resource, server.names.sortType, kept);
  const managed = needsManaged(resource);
  const points = (kept?.seen.length ?? 0) > 0;
  const bodies = methods(resource, built, server);
  const written = supports(resource, "create") || (supports(resource, "update") && built.updates);
  const writesDocument =
    written &&
    [...built.createValues, ...built.updateValues].some((value) => value.startsWith("json("));
  const writesAnyJson =
    written &&
    [...built.createValues, ...built.updateValues].some((value) => value.startsWith("anyJson("));
  const writesOptional =
    written &&
    [...built.createValues, ...built.updateValues].some((value) => value.startsWith("plain("));

  // Whether a write is one statement, which a create is and a replace may be.
  const whole =
    supports(resource, "create") ||
    (supports(resource, "update") && built.updates && replaces(kept, resource));
  const reads = returnsRecord(resource);
  const revises = supports(resource, "update");
  const removes = supports(resource, "delete");
  const imports = takesCsv(resource) && refusesImport(resource);
  const modelTypes = [
    ...(reads ? [server.names.recordType] : []),
    // The input's type is named where the app's own function is handed one, and
    // where a write is asked what it points at.
    ...(managed || points ? [server.names.inputType] : []),
    ...(revises || removes ? [server.names.keyType] : []),
  ];

  return [
    ...(modelTypes.length > 0
      ? [`import type { ${modelTypes.join(", ")} } from "./${server.modelModule}";`]
      : []),
    // The revision is named only where a revise tries again, and has to say
    // what each try comes to.
    `import type { ${[...(revises ? [server.names.changeType] : []), ...(imports ? [server.names.importResultType] : []), ...(managed ? [server.names.managedType] : []), ...(removes ? [server.names.partingType, server.names.removalType] : []), server.names.repositoryType, ...((dangles(resource) || unshared(resource)) && supports(resource, "create") ? [server.names.createResultType] : []), ...((dangles(resource) || unshared(resource)) && revises && built.updates && replaces(kept, resource) ? [server.names.updateResultType] : []), ...(dangles(resource) ? [server.names.referenceType] : []), ...(unshared(resource) ? [server.names.uniqueType] : []), ...(pinned(resource) ? [server.names.referrerType] : []), ...(revises && built.updates ? [server.names.revisionType] : []), ...(supports(resource, "list") ? [server.names.sortType] : [])].join(", ")} } from "./${server.repositoryModule}";`,
    "",
    "/**",
    " * All this module asks of a Postgres client: run one statement with its",
    " * values and resolve the rows. A node-postgres `Pool` or `Client` and a",
    " * PGlite instance both have this shape already; any other client takes a",
    " * three-line wrapper.",
    " */",
    "export type SqlClient = Readonly<{",
    "  query(text: string, values?: unknown[]): Promise<Readonly<{ rows: readonly unknown[] }>>;",
    "}>;",
    "",
    "type Row = Readonly<Record<string, unknown>>;",
    "",
    ...(reads
      ? [
          "// The one place a database's untyped row meets the record's type. Each column",
          "// is typed by the schema that also produced the table it is read from.",
          "const typed = <T>(value: unknown): T => value as T;",
          "",
        ]
      : []),
    ...(writesOptional
      ? [
          "// SQL has one blank. A value the input leaves out is written as it.",
          "const plain = (value: unknown): unknown => (value === undefined ? null : value);",
          "",
        ]
      : []),
    ...(writesDocument
      ? [
          "// A nested value is one jsonb document. It is written as text and cast, so",
          "// that a list is stored as a JSON array rather than taken for a Postgres one.",
          "const json = (value: unknown): string | null =>",
          "  value === undefined || value === null ? null : JSON.stringify(value);",
          "",
        ]
      : []),
    ...(writesAnyJson
      ? [
          "// A field with no type takes any JSON value, and null is one. Its column is",
          "// `not null`, so null is written as the JSON document it is, which the column",
          "// holds, and not as the SQL blank it refuses. It is read back as null.",
          "const anyJson = (value: unknown): string => JSON.stringify(value ?? null);",
          "",
        ]
      : []),
    ...built.declarations.map(withColumns),
    ...(dangles(resource) || pinned(resource) || unshared(resource) ? [""] : []),
    ...refusedBy(resource),
    ...pointingGuard(resource, server),
    ...sharedGuard(resource, server),
    ...endedGuard(resource, whole),
    ...pinnedGuard(resource, server),
    ...((revises && built.updates) || removes || imports || (unshared(resource) && whole)
      ? [
          "",
          imports
            ? "// How many times a revise, a remove or a file of records asks before it gives up."
            : unshared(resource) && whole
              ? "// How many times a write is tried before it gives up, where another comes between."
              : "// How many times a revise or a remove asks before it gives up: see the repository type.",
          `const ATTEMPTS = ${REVISE_ATTEMPTS};`,
        ]
      : []),
    "",
    ...(reads
      ? [
          `const toRecord = (row: Row): ${server.names.recordType} => ({`,
          ...columns.map((mapped) => readProperty(resource, mapped, server.names.recordType)),
          "});",
          "",
        ]
      : []),
    "/**",
    ` * ${resource.plural} in Postgres, in the table \`table.sql\` creates. What the server owns (a`,
    " * minted key, stamped timestamps) is filled by the table's own defaults and read",
    " * back, so a row written here and a row written by a script are filled the",
    " * same way.",
    ...(kept?.read === undefined
      ? []
      : [
          " *",
          ` * Not every ${nounOf(resource)} is every caller's, and each statement that finds one`,
          " * says whose it is in its own `where`, beside the key or the filter: the list",
          " * and its count, a read, and the statement that writes or deletes as well as",
          " * the one that read the row for it. Nothing is found first and checked after.",
        ]),
    ...((kept?.stamps.length ?? 0) === 0
      ? []
      : [
          " *",
          " * Who made a record is written by the insert, from the caller it was handed,",
          " * and no statement here sets that column again.",
        ]),
    " */",
    `export const ${names(resource).factory} = (`,
    "  client: SqlClient,",
    ...(managed
      ? [
          `  options: Readonly<{ managed: (input: ${server.names.inputType}) => ${server.names.managedType} }>,`,
        ]
      : []),
    `): ${server.names.repositoryType} => {`,
    "const rows = async (text: string, values: unknown[] = []): Promise<readonly Row[]> =>",
    "  (await client.query(text, values)).rows as readonly Row[];",
    "",
    ...unseenFunction(resource, server),
    "return {",
    ...resource.operations.flatMap((operation) => bodies[operation]),
    ...followMethod(resource, server),
    "};",
    "};",
    "",
  ].join("\n");
};

export const postgresRepositoryExports = (
  resource: Resource,
): Readonly<{ module: string; values: readonly string[]; types: readonly string[] }> => ({
  module: POSTGRES_REPOSITORY_MODULE,
  values: [names(resource).factory],
  types: ["SqlClient"],
});

/** What the app that mounts this resource needs to construct the repository. */
export const postgresRepositoryNames = (
  resource: Resource,
): Readonly<{ factory: string; clientType: string }> => ({
  factory: names(resource).factory,
  clientType: "SqlClient",
});
