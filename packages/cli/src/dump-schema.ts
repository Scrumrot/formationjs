import type { Diagnostic, DiagnosticCode, DiagnosticSeverity } from "@formationjs/core";
import {
  camelCase,
  holdsUnseen,
  labelFromName,
  legible,
  pascalCase,
  singularize,
  splitWords,
} from "@formationjs/core";
import { snake } from "@formationjs/db-postgres";

import type { Rule } from "./dump-checks.js";
import { readCheck } from "./dump-checks.js";
import type {
  ColumnRead,
  ColumnType,
  DefaultRead,
  DomainRead,
  DumpRead,
  EnumRead,
  ForeignKeyRead,
  QualifiedName,
  TableRead,
} from "./dump-read.js";
import { uniquesFor } from "./dump-uniques.js";

/**
 * A JSON Schema for each table a dump describes, holding only what the dump
 * states, and a diagnostic for everything it does not state or that could
 * not be carried over.
 *
 * Nothing is guessed into a schema. A text column named `email` is text,
 * and the run asks whether it holds an address (`dump/question-email`),
 * with what to write if it does. What a column's type, its `NOT NULL`, its
 * default and its checks say is written; what they cannot (a format, a
 * meaning, which field is shown first) is for the person who knows.
 *
 * What is written is what `formation add` reads back into the same table:
 * the same key, the same columns under the same names, the same rules. Where
 * that cannot be, because formation names a column or a table by a rule the
 * database did not follow, or stores a type another way, the run says so.
 * `dump-check.ts` then asks formation itself what it makes of each schema,
 * so that what is said here about names is held to the rule that names them.
 */

type JsonRecord = Readonly<Record<string, unknown>>;

/** One schema, and what the command line needs to know to add it. */
export type SchemaWritten = Readonly<{
  /** The table as a person names it: `customers`, or `inventory.bins` outside `public`. */
  table: string;
  /** The table's own name, without its schema: what formation's table has to be called to be this one. */
  tableName: string;
  /** The resource's name, PascalCase and singular: `Customer`. */
  title: string;
  /** The file it is written to, in the directory the run writes in: `customer.json`. */
  file: string;
  /** The property that identifies a record: `id` unless the table's key is called something else. */
  key: string;
  /** Each property's column, by property: what formation has to name each column for it to be this table. */
  columns: Readonly<Record<string, string>>;
  /** The resources its fields point at, by title: what has to be added before it. */
  references: readonly string[];
  document: JsonRecord;
}>;

export type SchemasRead = Readonly<{
  schemas: readonly SchemaWritten[];
  diagnostics: readonly Diagnostic[];
}>;

export type SchemaOptions = Readonly<{
  /** Only these tables, by name or `schema.name`. Every table where it is empty. */
  only: readonly string[];
}>;

/**
 * As many schemas as one run writes. A dump of a thousand tables is a
 * database nobody will add whole to one project, and past it the run is
 * writing a directory nobody reads. `--table` picks the ones wanted.
 */
export const MOST_TABLES = 1000;

/** The `$schema` every schema written says it is: the one formation's own examples use. */
const DIALECT = "https://json-schema.org/draft/2020-12/schema";

/** As much of a statement or a check as a message quotes. */
const QUOTED = 200;

/** Where a name says nothing of its schema, which is where formation's own tables are. */
const PUBLIC = "public";

// ---- Saying ---------------------------------------------------------------------

/** Each code at the one severity it is always said at: whoever filters by code relies on that. */
const SEVERITY: Readonly<Record<Extract<DiagnosticCode, `dump/${string}`>, DiagnosticSeverity>> = {
  "dump/unreadable": "error",
  "dump/table-unknown": "error",
  "dump/schema-exists": "error",
  "dump/statement-unread": "warning",
  "dump/too-many": "warning",
  "dump/table-left-out": "warning",
  "dump/table-reshaped": "warning",
  "dump/column-left-out": "warning",
  "dump/check-dropped": "warning",
  "dump/pattern-dialect": "info",
  "dump/default-dropped": "warning",
  "dump/server-filled": "info",
  "dump/type-changed": "info",
  "dump/key-named": "warning",
  "dump/resource-named": "warning",
  "dump/plural-named": "warning",
  "dump/name-kept": "info",
  "dump/name-changed": "warning",
  "dump/reference-dropped": "warning",
  "dump/delete-rule": "warning",
  "dump/unique-nulls": "warning",
  "dump/unique-partial": "warning",
  "dump/unique-expression": "warning",
  "dump/unique-compared": "warning",
  "dump/unique-column": "warning",
  "dump/unique-crowded": "warning",
  "dump/unique-unbounded": "warning",
  "dump/unique-deferred": "info",
  "dump/not-accepted": "warning",
  "dump/question-email": "info",
  "dump/question-url": "info",
  "dump/question-phone": "info",
  "dump/question-secret": "info",
  "dump/question-multiline": "info",
};

export type DumpCode = keyof typeof SEVERITY;

/** A diagnostic about a table, or a column of one: `path` is the table, then the column. */
export const said = (
  code: DumpCode,
  message: string,
  path: readonly string[] = [],
): Diagnostic => ({
  severity: SEVERITY[code],
  code,
  message,
  ...(path.length === 0 ? {} : { path }),
});

/** A table's name as a person would type it: the schema only where it is not `public`. */
export const shownName = (name: QualifiedName): string =>
  name.schema === PUBLIC ? name.name : `${name.schema}.${name.name}`;

const quoted = (text: string): string => legible(text, QUOTED);

// ---- Types ----------------------------------------------------------------------

/** What a column's values are, in the terms a schema is written in. */
type Mapped =
  | Readonly<{ kind: "string"; format?: "uuid" | "date" | "date-time"; maxLength?: number }>
  | Readonly<{ kind: "integer" }>
  | Readonly<{ kind: "number" }>
  | Readonly<{ kind: "boolean" }>
  | Readonly<{ kind: "enum"; values: readonly string[] }>;

type Typed =
  | Readonly<{ kind: "mapped"; mapped: Mapped; notes: readonly Diagnostic[] }>
  | Readonly<{ kind: "left-out"; why: string }>;

const text = (): Mapped => ({ kind: "string" });

/** `character varying(120)`: at most 120. `character` with no length is one character. */
const sized =
  (none: number | undefined) =>
  (modifiers: readonly number[]): Mapped => {
    const most = modifiers[0] ?? none;

    return most === undefined ? { kind: "string" } : { kind: "string", maxLength: most };
  };

/**
 * The built-in types a schema has a word for, by every name Postgres
 * prints or accepts for them. A lookup and not a `switch`: a type is any
 * text a file holds, and one that is not here is left out and said.
 */
const BUILT_IN: Readonly<Record<string, (modifiers: readonly number[]) => Mapped>> = {
  text,
  citext: text,
  name: text,
  "character varying": sized(undefined),
  varchar: sized(undefined),
  character: sized(1),
  char: sized(1),
  bpchar: sized(undefined),
  uuid: () => ({ kind: "string", format: "uuid" }),
  smallint: () => ({ kind: "integer" }),
  integer: () => ({ kind: "integer" }),
  int: () => ({ kind: "integer" }),
  int2: () => ({ kind: "integer" }),
  int4: () => ({ kind: "integer" }),
  int8: () => ({ kind: "integer" }),
  bigint: () => ({ kind: "integer" }),
  smallserial: () => ({ kind: "integer" }),
  serial: () => ({ kind: "integer" }),
  bigserial: () => ({ kind: "integer" }),
  serial2: () => ({ kind: "integer" }),
  serial4: () => ({ kind: "integer" }),
  serial8: () => ({ kind: "integer" }),
  numeric: () => ({ kind: "number" }),
  decimal: () => ({ kind: "number" }),
  real: () => ({ kind: "number" }),
  "double precision": () => ({ kind: "number" }),
  float: () => ({ kind: "number" }),
  float4: () => ({ kind: "number" }),
  float8: () => ({ kind: "number" }),
  boolean: () => ({ kind: "boolean" }),
  bool: () => ({ kind: "boolean" }),
  date: () => ({ kind: "string", format: "date" }),
  "timestamp with time zone": () => ({ kind: "string", format: "date-time" }),
  timestamptz: () => ({ kind: "string", format: "date-time" }),
  "timestamp without time zone": () => ({ kind: "string", format: "date-time" }),
  timestamp: () => ({ kind: "string", format: "date-time" }),
};

/** The types read as something formation stores another way, and what to say of each. */
const CHANGED: Readonly<Record<string, string>> = {
  "timestamp without time zone":
    "is a timestamp without a time zone. It is written as a date and time, which formation holds as an instant: its own table's column would be timestamptz, and a value with no zone is read as UTC",
  timestamp:
    "is a timestamp without a time zone. It is written as a date and time, which formation holds as an instant: its own table's column would be timestamptz, and a value with no zone is read as UTC",
  numeric:
    "is numeric, written as a number. Its precision and scale are not carried: formation's own table holds a number as double precision",
  decimal:
    "is decimal, written as a number. Its precision and scale are not carried: formation's own table holds a number as double precision",
};

/** A type's own name and the schema it is in, where it names one: `public.ticket_state`. */
const typeParts = (type: ColumnType): Readonly<{ schema: string | undefined; name: string }> => {
  const dot = type.name.lastIndexOf(".");

  return dot === -1
    ? { schema: undefined, name: type.name }
    : { schema: type.name.slice(0, dot), name: type.name.slice(dot + 1) };
};

/** Whether a type names this enum or domain: by schema and name, or by name where the type says no schema. */
const names = (type: ColumnType, name: QualifiedName): boolean => {
  const parts = typeParts(type);

  return parts.name === name.name && (parts.schema ?? PUBLIC) === name.schema;
};

/** What a column's type is, as a schema says it, or why it is not something a schema says. */
const typedAs = (
  type: ColumnType,
  enums: readonly EnumRead[],
  domains: readonly DomainRead[],
  path: readonly string[],
  depth: number = 0,
): Typed => {
  if (type.array) {
    return {
      kind: "left-out",
      why: `It is a list (${quoted(type.text)}), and a list of values is not read from a dump: write the field by hand, as "type": "array" with what its items are.`,
    };
  }

  const listed = enums.find((each) => names(type, each.name));

  if (listed !== undefined)
    return { kind: "mapped", mapped: { kind: "enum", values: listed.values }, notes: [] };

  const domain = domains.find((each) => names(type, each.name));

  if (domain !== undefined) {
    const base = depth === 0 ? typedAs(domain.type, enums, domains, path, 1) : undefined;
    const rules =
      domain.checks.length === 0
        ? ""
        : `, and holds every value to ${domain.checks.map(quoted).join(" and ")}`;

    return base === undefined || base.kind === "left-out"
      ? {
          kind: "left-out",
          why: `Its type is the domain ${quoted(shownName(domain.name))}, which is ${quoted(domain.type.text)}${rules}, and that is not a type this reads: write the field by hand.`,
        }
      : {
          ...base,
          notes: [
            ...base.notes,
            said(
              "dump/check-dropped",
              `Its type is the domain ${quoted(shownName(domain.name))}, which is ${quoted(domain.type.text)}${rules}. It is written as ${quoted(domain.type.text)}${domain.checks.length === 0 ? "" : ", and the domain's rules are not carried: write them on the field by hand"}${domain.notNull ? ". The domain refuses null, and that is not carried either" : ""}.`,
              path,
            ),
          ],
        };
  }

  const parts = typeParts(type);
  // A built-in type by its own name, whatever schema a dump puts in front of
  // it: `pg_catalog.int4`, or `public.citext`, which is an extension's.
  // Own keys only: a type is any text a file holds, and "valueOf" or
  // "constructor" found the function every object inherits, which threw
  // when called or wrote `"type": [null, "null"]`.
  const built = Object.hasOwn(BUILT_IN, parts.name) ? BUILT_IN[parts.name] : undefined;
  const changed = Object.hasOwn(CHANGED, parts.name) ? CHANGED[parts.name] : undefined;

  return built === undefined
    ? {
        kind: "left-out",
        why: `Its type, ${quoted(type.text)}, is not one a JSON Schema has a word for that formation reads back the same way, so nothing is guessed: write the field by hand if it is wanted.`,
      }
    : {
        kind: "mapped",
        mapped: built(type.modifiers),
        notes:
          changed === undefined ? [] : [said("dump/type-changed", `The column ${changed}.`, path)],
      };
};

// ---- Checks ---------------------------------------------------------------------

/** The rules a schema writes beside a type: what checks say of one column. */
type Keywords = Readonly<{
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  pattern?: string;
  enum?: readonly (string | number)[];
}>;

/** A number written as text, or `undefined` for text that is not one. */
const numberOf = (value: string): number | undefined => {
  const number = Number(value);

  return value.trim() !== "" && Number.isFinite(number) ? number : undefined;
};

const larger = (held: number | undefined, value: number): number =>
  held === undefined ? value : Math.max(held, value);

const smaller = (held: number | undefined, value: number): number =>
  held === undefined ? value : Math.min(held, value);

/** A rule added to what a column already has, the stricter of two kept, or `undefined` where it does not fit the column. */
const withRule = (keywords: Keywords, rule: Rule, mapped: Mapped): Keywords | undefined => {
  const textual = mapped.kind === "string";
  const numeric = mapped.kind === "integer" || mapped.kind === "number";

  // No `default` arm: a new kind of rule has to say which columns it fits.
  switch (rule.kind) {
    case "length": {
      const value = rule.value;
      const whole = Number.isInteger(value);

      if (!textual || !whole) return undefined;

      const least =
        rule.op === ">="
          ? value
          : rule.op === ">"
            ? value + 1
            : rule.op === "="
              ? value
              : undefined;
      const most =
        rule.op === "<="
          ? value
          : rule.op === "<"
            ? value - 1
            : rule.op === "="
              ? value
              : undefined;

      return {
        ...keywords,
        ...(least === undefined
          ? {}
          : { minLength: Math.max(0, larger(keywords.minLength, least)) }),
        ...(most === undefined
          ? {}
          : { maxLength: smaller(keywords.maxLength, Math.max(0, most)) }),
      };
    }
    case "bound": {
      if (!numeric) return undefined;

      const value = rule.value;

      // Past 2^53 a number is not the one written: `'9007199254740993'::bigint`
      // reads as 9007199254740992, and a maximum of that refuses the value the
      // table holds. Left out, as `one-of` leaves out such a value.
      if (mapped.kind !== "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER) return undefined;

      return {
        ...keywords,
        ...(rule.op === ">=" || rule.op === "="
          ? { minimum: larger(keywords.minimum, value) }
          : {}),
        ...(rule.op === "<=" || rule.op === "="
          ? { maximum: smaller(keywords.maximum, value) }
          : {}),
        ...(rule.op === ">" ? { exclusiveMinimum: larger(keywords.exclusiveMinimum, value) } : {}),
        ...(rule.op === "<" ? { exclusiveMaximum: smaller(keywords.exclusiveMaximum, value) } : {}),
      };
    }
    case "one-of": {
      // pg_dump writes a number too large for an integer as a string with a
      // cast (`'2400000000'::bigint`): on a column of numbers it is the number.
      const values = numeric
        ? rule.values.map((value) => (typeof value === "string" ? numberOf(value) : value))
        : rule.values;
      const fits = values.every((value) =>
        textual || mapped.kind === "enum"
          ? typeof value === "string"
          : numeric &&
            typeof value === "number" &&
            (mapped.kind === "number" || Number.isSafeInteger(value)),
      );
      const held = keywords.enum ?? (mapped.kind === "enum" ? mapped.values : undefined);
      const listed = values.filter((value): value is string | number => value !== undefined);

      return fits
        ? {
            ...keywords,
            enum: held === undefined ? listed : held.filter((value) => listed.includes(value)),
          }
        : undefined;
    }
    case "pattern":
      return textual && keywords.pattern === undefined
        ? { ...keywords, pattern: rule.pattern }
        : undefined;
  }
};

// ---- Names ----------------------------------------------------------------------

/**
 * The property a column is written as: its name in camelCase where formation
 * would store that property in a column of this name, and the column's own
 * name where it would not. `snake` is the rule formation names a column by,
 * so what is asked is the very question `formation add` will answer.
 */
const propertyFor = (column: string): Readonly<{ property: string; kept: boolean }> => {
  const camel = camelCase(column);

  return camel !== "" && snake(camel) === column
    ? { property: camel, kept: false }
    : { property: column, kept: true };
};

/** `OrderLine` for `order_lines`: PascalCase and singular, as a resource is named. */
const titleFor = (table: string): string => pascalCase(singularize(labelFromName(table)));

/** `order-line.json`: a file name made of letters, digits and hyphens only, whatever the table is called. */
const fileFor = (title: string): string =>
  `${splitWords(title)
    .map((word) => word.toLowerCase())
    .join("-")}.json`;

// ---- Fills ----------------------------------------------------------------------

/** The functions a default stamps a time with. */
const STAMPS = new Set([
  "now",
  "current_timestamp",
  "current_date",
  "localtimestamp",
  "transaction_timestamp",
  "statement_timestamp",
  "clock_timestamp",
]);

/** How formation reads a property's name as the time a record was made or changed: `resource.ts`'s own test. */
const CREATED = /^created(at|on)?$/;
const UPDATED = /^(updated|modified)(at|on)?$/;

const stampedName = (property: string): boolean => {
  const folded = splitWords(property).join("").toLowerCase();

  return CREATED.test(folded) || UPDATED.test(folded);
};

/**
 * How the database fills a column a row leaves out, where it works the value
 * out itself: `numbered` from a sequence or an identity, `computed` by any
 * other expression. `undefined` for a column it fills with a value written
 * out, or not at all.
 */
type Filled = Readonly<{ kind: "numbered" } | { kind: "computed"; call: string; text: string }>;

const filledBy = (column: ColumnRead): Filled | undefined =>
  column.identity ||
  column.sequenced ||
  (column.default?.kind === "expression" && column.default.call === "nextval")
    ? { kind: "numbered" }
    : column.default?.kind === "expression"
      ? { kind: "computed", call: column.default.call, text: column.default.text }
      : undefined;

/** A default written out, as a value of the field's own kind; `undefined` where it is not one. */
const valueOf = (written: DefaultRead, mapped: Mapped): string | number | boolean | undefined => {
  // No `default` arm: a new kind of default has to say what it is as a value.
  switch (written.kind) {
    case "literal": {
      const number = Number(written.value);

      return mapped.kind === "integer"
        ? Number.isSafeInteger(number) && written.value.trim() !== ""
          ? number
          : undefined
        : mapped.kind === "number"
          ? Number.isFinite(number) && written.value.trim() !== ""
            ? number
            : undefined
          : mapped.kind === "string" || mapped.kind === "enum"
            ? written.quoted
              ? written.value
              : undefined
            : undefined;
    }
    case "boolean":
      return mapped.kind === "boolean" ? written.value : undefined;
    case "null":
    case "expression":
      return undefined;
  }
};

// ---- Questions ------------------------------------------------------------------

/**
 * What a text column's name suggests and its type cannot say, in the order
 * they are asked: one at most for a column, and a secret first, since a
 * secret is not also offered more room or a link.
 */
const QUESTIONS: readonly Readonly<{
  code: DumpCode;
  test: RegExp;
  ask: (property: string) => string;
}>[] = [
  {
    code: "dump/question-secret",
    test: /(^|_)(password|passwd|passphrase|secret|token|api_?key|hash|salt)(_|$)/,
    ask: (property) =>
      `"${property}" is text, and its name reads as a secret. If it holds one, write "format": "password" on it: a form masks it, a list gives it no column, and the list is not narrowed or sorted by it.`,
  },
  {
    code: "dump/question-email",
    test: /(^|_)(e_?mail|email_address|mail)(_|$)/,
    ask: (property) =>
      `"${property}" is text, and its name reads as an email address. If it holds one, write "format": "email" on it, and a value that is not an address is refused.`,
  },
  {
    code: "dump/question-url",
    test: /(^|_)(url|uri|link|website|homepage|web_site|href)(_|$)/,
    ask: (property) =>
      `"${property}" is text, and its name reads as a web address. If it holds one, write "format": "uri" on it, and a value that is not one is refused.`,
  },
  {
    code: "dump/question-phone",
    test: /(^|_)(phone|mobile|cell|fax|tel|telephone)(_|$)/,
    ask: (property) =>
      `"${property}" is text, and its name reads as a phone number. If it holds one, write "format": "phone" on it, and a form asks for a phone number.`,
  },
  {
    code: "dump/question-multiline",
    test: /(^|_)(notes?|description|body|comments?|bio|summary|message|content|details|address|instructions|remarks)(_|$)/,
    ask: (property) =>
      `"${property}" is text, and its name reads as text of several lines. If it is, write "format": "multiline" on it, and a form gives it a box rather than one line.`,
  },
];

/** A name as the questions read it: its words in lower case, joined by an underscore. */
const wordsOf = (name: string): string =>
  splitWords(name)
    .map((word) => word.toLowerCase())
    .join("_");

/**
 * Below this many characters a text is not asked about as several lines: a
 * column held to a few dozen is a label, whatever it is called.
 */
const PROSE = 120;

// ---- Tables ---------------------------------------------------------------------

/** A table that is written, and what the others need to know of it to point at it. */
type Chosen = Readonly<{
  table: TableRead;
  shown: string;
  title: string;
  file: string;
  key: ColumnRead;
  /** What the key is to a field that points at it: uuid, integer or text. */
  keyType: KeyType | undefined;
}>;

type KeyType = "uuid" | "integer" | "string";

const keyTypeOf = (mapped: Mapped | undefined): KeyType | undefined =>
  mapped === undefined
    ? undefined
    : mapped.kind === "integer"
      ? "integer"
      : mapped.kind === "string"
        ? mapped.format === "uuid"
          ? "uuid"
          : mapped.format === undefined
            ? "string"
            : undefined
        : undefined;

const KEY_WORDS: Readonly<Record<KeyType, string>> = {
  uuid: "a uuid",
  integer: "a whole number",
  string: "text",
};

/** Whether a name holds a character nobody can see, which formation refuses in any name it is given. */
const unseen = (name: string): boolean => holdsUnseen(name);

type Choice =
  | Readonly<{ kind: "chosen"; chosen: Omit<Chosen, "keyType"> }>
  | Readonly<{ kind: "left-out"; diagnostic: Diagnostic }>;

/** Whether a table is written at all, and if so as what. */
const choose = (table: TableRead): Choice => {
  const shown = shownName(table.name);
  const out = (message: string): Choice => ({
    kind: "left-out",
    diagnostic: said("dump/table-left-out", message, [shown]),
  });
  const key = table.primaryKey ?? [];
  const keyColumn = table.columns.find((column) => column.name === key[0]);
  const title = titleFor(table.name.name);

  if (unseen(table.name.name)) {
    return out(
      "Its name holds a character that cannot be seen, and formation refuses such a name wherever it is given one. It is left out: rename the table, or write its schema by hand.",
    );
  }
  if (table.partitionOf !== undefined) {
    return out(
      `It is a partition of ${quoted(shownName(table.partitionOf))}, and its rows are that table's: the schema is the one written for ${quoted(shownName(table.partitionOf))}.`,
    );
  }
  if (table.typed) {
    return out(
      "Its columns are those of a composite type (CREATE TABLE ... OF), which this does not read. Write its schema by hand.",
    );
  }
  if (table.inherits.length > 0) {
    return out(
      `It inherits from ${table.inherits.map((parent) => quoted(shownName(parent))).join(", ")}, and a dump lists only the columns a table adds to what it inherits, so its schema would be missing the rest. Write it by hand from both tables, as one table: formation has no inheritance.`,
    );
  }
  if (key.length === 0) {
    return out(
      "It has no primary key, and formation identifies every record by one field. Give the table a key, or write its schema by hand with one.",
    );
  }
  if (key.length > 1) {
    return out(
      `Its primary key is ${key.length} columns (${key.map(quoted).join(", ")}), and formation identifies a record by one field. Write its schema by hand with a key of one column, which a table it is given has to have too.`,
    );
  }
  if (keyColumn === undefined) {
    return out(
      `Its primary key names ${quoted(key[0] ?? "")}, which is not one of its columns as the dump lists them.`,
    );
  }
  if (title === "") {
    return out(
      'Its name has no letter or digit formation can name a resource by (a resource\'s name is made of ASCII letters and digits). Write its schema by hand, with a "title".',
    );
  }

  return { kind: "chosen", chosen: { table, shown, title, file: fileFor(title), key: keyColumn } };
};

/** Whether a table is one of those asked for by name with `--table`. */
const asked = (table: TableRead, only: readonly string[]): boolean =>
  only.length === 0 ||
  only.some(
    (name) =>
      name === table.name.name ||
      name === shownName(table.name) ||
      name === `${table.name.schema}.${table.name.name}`,
  );

// ---- Columns --------------------------------------------------------------------

/** One property of a schema, and what the schema's `required` says of it. */
type Property = Readonly<{
  column: string;
  property: string;
  schema: JsonRecord;
  required: boolean;
  mapped: Mapped;
  /** Filled by the server with the moment of a write: read-only, and not the key. */
  stamped: boolean;
  references?: string;
}>;

type Built = Readonly<{ properties: readonly Property[]; diagnostics: readonly Diagnostic[] }>;

/** The JSON Schema type of a column's values, with null among them where the column allows it. */
const typeKeywords = (mapped: Mapped, nullable: boolean, keywords: Keywords): JsonRecord => {
  // An enum type's values are text. A list a check states is of the
  // column's own kind, text or numbers, and is written beside its type.
  const kind = mapped.kind === "enum" ? "string" : mapped.kind;
  const values = keywords.enum ?? (mapped.kind === "enum" ? mapped.values : undefined);
  const format = mapped.kind === "string" ? mapped.format : undefined;

  return {
    type: nullable ? [kind, "null"] : kind,
    ...(format === undefined ? {} : { format }),
    // Null among the values too where the column allows it: a list of
    // values is the whole of what a field may hold, null included.
    ...(values === undefined ? {} : { enum: nullable ? [...values, null] : values }),
  };
};

/** The rules a check, a length or a bound states, in the order a schema is read in. */
const ruleKeywords = (keywords: Keywords): JsonRecord => ({
  ...(keywords.minLength === undefined || keywords.minLength === 0
    ? {}
    : { minLength: keywords.minLength }),
  ...(keywords.maxLength === undefined ? {} : { maxLength: keywords.maxLength }),
  ...(keywords.minimum === undefined ? {} : { minimum: keywords.minimum }),
  ...(keywords.exclusiveMinimum === undefined
    ? {}
    : { exclusiveMinimum: keywords.exclusiveMinimum }),
  ...(keywords.maximum === undefined ? {} : { maximum: keywords.maximum }),
  ...(keywords.exclusiveMaximum === undefined
    ? {}
    : { exclusiveMaximum: keywords.exclusiveMaximum }),
  ...(keywords.pattern === undefined ? {} : { pattern: keywords.pattern }),
});

/** What the checks of a table say of each of its columns, and what they say that is not carried. */
const checksOf = (
  table: TableRead,
  shown: string,
  mappedBy: ReadonlyMap<string, Mapped>,
  leftOut: ReadonlySet<string>,
): Readonly<{ keywords: ReadonlyMap<string, Keywords>; diagnostics: readonly Diagnostic[] }> => {
  const readings = table.checks.map(readCheck);
  // What each check says, column by column, in a map this function makes
  // and fills: a column may be held by several checks, and each is folded
  // into what the ones before it said.
  const folded = readings
    .flatMap((reading) => reading.rules)
    .reduce(
      (state, { rule, text }) => {
        const mapped = mappedBy.get(rule.column);
        const held = state.keywords.get(rule.column) ?? {};
        const next = mapped === undefined ? undefined : withRule(held, rule, mapped);

        if (next !== undefined) {
          state.keywords.set(rule.column, next);

          return state;
        }

        // A rule about a column that is left out was said with the column.
        return leftOut.has(rule.column)
          ? state
          : {
              ...state,
              diagnostics: [
                ...state.diagnostics,
                said(
                  "dump/check-dropped",
                  mapped === undefined
                    ? `The check ${quoted(text)} is about ${quoted(rule.column)}, which is not one of the table's columns as the dump lists them. It is not carried.`
                    : `The check ${quoted(text)} is not one formation can state for a column of this type, or it says the same thing twice. It is not carried: the schema accepts what the check refuses.`,
                  mapped === undefined ? [shown] : [shown, rule.column],
                ),
              ],
            };
      },
      { keywords: new Map<string, Keywords>(), diagnostics: [] as readonly Diagnostic[] },
    );
  const unread = readings
    .flatMap((reading) => reading.unread)
    .filter((condition) => !condition.names.some((name) => leftOut.has(name)))
    .map((condition) =>
      said(
        "dump/check-dropped",
        `The check ${quoted(condition.text)} is not one this reads as a length, a bound, a list of values or a pattern of one column, so it is not carried: the schema accepts what the check refuses. If the rule matters to the API, write it on the field, or keep it in the database.`,
        [shown],
      ),
    );

  return { keywords: folded.keywords, diagnostics: [...folded.diagnostics, ...unread] };
};

const DELETE_RULES = new Set(["NO ACTION", "RESTRICT"]);

/** What a foreign key on a column comes to: the resource it points at, or why it points at none. */
const pointsAt = (
  key: ForeignKeyRead,
  column: string,
  mapped: Mapped,
  self: Chosen,
  chosen: readonly Chosen[],
): Readonly<{ title?: string; diagnostics: readonly Diagnostic[] }> => {
  const path = [self.shown, column];
  const dropped = (why: string): Readonly<{ diagnostics: readonly Diagnostic[] }> => ({
    diagnostics: [
      said(
        "dump/reference-dropped",
        `Its foreign key, ${quoted(key.text)}, ${why} It is written as a plain field, which nothing holds to another record: formation's table will have no foreign key for it.`,
        path,
      ),
    ],
  });
  const target = chosen.find(
    (each) =>
      each.table.name.schema === key.table.schema && each.table.name.name === key.table.name,
  );

  if (key.columns.length > 1)
    return dropped(
      `is ${key.columns.length} columns, and formation points at a record by one field.`,
    );
  if (target === undefined) {
    return dropped(
      `points at ${quoted(shownName(key.table))}, which is not among the tables written by this run, so there is no resource for it to point at. Write the tables it points at in the same run.`,
    );
  }
  if (key.references.length > 0 && key.references[0] !== target.key.name) {
    return dropped(
      `points at ${quoted(key.references.join(", "))} of ${quoted(target.shown)}, which is not that table's primary key, and a field in formation points at a record's key.`,
    );
  }
  if (column === self.key.name) {
    return dropped(
      "is on the table's own key, and formation does not let a record's own key be another record's.",
    );
  }
  if (target.keyType === undefined || keyTypeOf(mapped) !== target.keyType) {
    return dropped(
      `holds ${keyTypeOf(mapped) === undefined ? "a value of another kind" : KEY_WORDS[keyTypeOf(mapped) ?? "string"]}, and the key of ${quoted(target.shown)} is ${target.keyType === undefined ? "not one formation can point at" : KEY_WORDS[target.keyType]}: a field that points at a record holds that record's key, so the two are one kind.`,
    );
  }

  const rules = [
    ...(key.onDelete === undefined || DELETE_RULES.has(key.onDelete)
      ? []
      : [`ON DELETE ${key.onDelete}`]),
    ...(key.onUpdate === undefined || DELETE_RULES.has(key.onUpdate)
      ? []
      : [`ON UPDATE ${key.onUpdate}`]),
  ];

  return {
    title: target.title,
    diagnostics:
      rules.length === 0
        ? []
        : [
            said(
              "dump/delete-rule",
              `Its foreign key says ${rules.join(" and ")}. formation does neither: while a record is pointed at it refuses to delete it, and says what points at it. The reference is written, and what the database did on its own is not.`,
              path,
            ),
          ],
  };
};

/** Every column of a chosen table as a property, or as the reason it is not one. */
const propertiesOf = (self: Chosen, dump: DumpRead, chosen: readonly Chosen[]): Built => {
  const table = self.table;
  const shown = self.shown;
  const named = table.columns.map((column) => ({ column, ...propertyFor(column.name) }));
  const typed = named.map((entry) => {
    const path = [shown, entry.column.name];
    const reason = unseen(entry.column.name)
      ? "Its name holds a character that cannot be seen, and formation refuses such a name wherever it is given one."
      : entry.property.includes(".")
        ? "Its name has a dot in it, and formation addresses a field by a dotted path, so a name with a dot cannot be one."
        : entry.column.generated !== undefined
          ? `The database works it out from the rest of the row (${quoted(entry.column.generated)}), and formation has no field that is worked out: write it by hand if the API is to show it.`
          : named.findIndex((other) => other.property === entry.property) !== named.indexOf(entry)
            ? `Its property would be "${legible(entry.property)}", which another column of the table is already written as.`
            : undefined;

    return {
      ...entry,
      path,
      typed:
        reason === undefined
          ? typedAs(entry.column.type, dump.enums, dump.domains, path)
          : ({ kind: "left-out", why: reason } as const),
    };
  });
  const leftOut = new Set(
    typed.filter((entry) => entry.typed.kind === "left-out").map((entry) => entry.column.name),
  );
  const mappedBy = new Map(
    typed.flatMap((entry) =>
      entry.typed.kind === "mapped" ? [[entry.column.name, entry.typed.mapped] as const] : [],
    ),
  );
  const checks = checksOf(table, shown, mappedBy, leftOut);
  const built = typed.map(
    (entry): Readonly<{ property?: Property; diagnostics: readonly Diagnostic[] }> => {
      const { column, property, path } = entry;

      if (entry.typed.kind === "left-out") {
        return {
          diagnostics: [said("dump/column-left-out", `It is left out. ${entry.typed.why}`, path)],
        };
      }

      const mapped = entry.typed.mapped;
      const keywords = checks.keywords.get(column.name) ?? {};
      const sized: Keywords =
        mapped.kind === "string" && mapped.maxLength !== undefined
          ? { ...keywords, maxLength: smaller(keywords.maxLength, mapped.maxLength) }
          : keywords;
      const allowed = sized.enum ?? (mapped.kind === "enum" ? mapped.values : undefined);

      // A list of no values: an enum type created with none, or two lists
      // (the type's and a check's, or two checks') with nothing in common.
      // What is true of the column is that it can hold no value, and a
      // schema has no word for that: `"enum": []` is not a list a JSON Schema
      // may have, and formation refuses it. So the field is not written, and
      // why is said, rather than a file that nothing can read.
      if (allowed !== undefined && allowed.length === 0) {
        const typed = mapped.kind === "enum" && mapped.values.length === 0;

        return {
          diagnostics: [
            said(
              "dump/column-left-out",
              `It is left out. ${
                typed
                  ? `Its type, ${quoted(column.type.text)}, is an enum with no values`
                  : "Its type and its checks each list the values it may hold, and no value is in every list"
              }, so the column can hold ${column.notNull ? "nothing, and the table no row" : "nothing but null"}. A list of no values is not something a schema can state: give ${typed ? "the type a value" : "the lists a value in common"} and run again, or write the field by hand.`,
              path,
            ),
          ],
        };
      }

      const isKey = column.name === self.key.name;
      const filled = filledBy(column);
      const stamp =
        !isKey &&
        filled?.kind === "computed" &&
        STAMPS.has(filled.call) &&
        mapped.kind === "string" &&
        (mapped.format === "date-time" || mapped.format === "date") &&
        stampedName(property);
      const readOnly = (isKey && filled !== undefined) || stamp;
      const written = column.default;
      const value = written === undefined ? undefined : valueOf(written, mapped);
      const foreign = table.foreignKeys.filter((key) => key.columns.includes(column.name));
      const pointed = foreign.map((key) => pointsAt(key, column.name, mapped, self, chosen));
      const references = pointed.find((each) => each.title !== undefined)?.title;
      const nullable = !column.notNull;
      const required = column.notNull && (readOnly ? stamp : filled === undefined);
      const schema: JsonRecord = {
        ...typeKeywords(mapped, nullable, sized),
        ...ruleKeywords(sized),
        ...(value === undefined ? {} : { default: value }),
        ...(readOnly ? { readOnly: true } : {}),
        ...(column.comment === undefined ? {} : { description: column.comment }),
        ...(references === undefined ? {} : { "x-formation-references": references }),
      };
      const fills: readonly Diagnostic[] =
        isKey && filled !== undefined
          ? [
              said(
                "dump/server-filled",
                filled.kind === "numbered"
                  ? "The database numbers it. It is written read-only, and formation's own table numbers it the same way, with an identity column."
                  : `The database fills it (${quoted(filled.text)}). It is written read-only: a client never sends it, and formation mints it, as a random uuid.`,
                path,
              ),
            ]
          : stamp
            ? [
                said(
                  "dump/server-filled",
                  `The database stamps it (${quoted(filled?.kind === "computed" ? filled.text : "")}). It is written read-only, and formation stamps it as the database did${UPDATED.test(splitWords(property).join("").toLowerCase()) ? ", and again on every change" : ""}.`,
                  path,
                ),
              ]
            : filled !== undefined
              ? [
                  said(
                    "dump/default-dropped",
                    filled.kind === "numbered"
                      ? "The database numbers it from a sequence, and a schema has no way to say that of a field that is not the key. It is written as one a client may leave out, and formation's own table would not number it."
                      : `The database fills it with ${quoted(filled.text)}, and a schema can only state a default that is a value. It is written as one a client may leave out, and formation's own table would not fill it.`,
                    path,
                  ),
                ]
              : written !== undefined && written.kind !== "null" && value === undefined
                ? [
                    said(
                      "dump/default-dropped",
                      `Its default, ${quoted(written.text)}, is not a value of the type it is written as, so it is not carried.`,
                      path,
                    ),
                  ]
                : [];
      const question =
        mapped.kind === "string" &&
        mapped.format === undefined &&
        sized.enum === undefined &&
        sized.pattern === undefined &&
        !isKey &&
        references === undefined
          ? QUESTIONS.find(
              (each) =>
                each.test.test(wordsOf(column.name)) &&
                (each.code !== "dump/question-multiline" ||
                  sized.maxLength === undefined ||
                  sized.maxLength > PROSE),
            )
          : undefined;

      return {
        property: {
          column: column.name,
          property,
          schema,
          required,
          mapped,
          stamped: stamp,
          ...(references === undefined ? {} : { references }),
        },
        diagnostics: [
          // Kept as written and already camelCase (`nickName`) is nothing to
          // say here: what formation would store it as is name-changed's to say.
          ...(entry.kept && camelCase(column.name) !== column.name
            ? [
                said(
                  "dump/name-kept",
                  `Its property is called "${legible(property)}", as the column is${camelCase(column.name) === "" ? "" : `: in camelCase it would be "${camelCase(column.name)}", and formation would store that in a column called ${snake(camelCase(column.name))}`}.`,
                  path,
                ),
              ]
            : []),
          ...entry.typed.notes,
          ...fills,
          ...pointed.flatMap((each) => each.diagnostics),
          ...(sized.pattern === undefined
            ? []
            : [
                said(
                  "dump/pattern-dialect",
                  `Its check matches it against ${quoted(sized.pattern)}, written as its "pattern". A Postgres pattern and a JavaScript one are not always the same thing: classes such as [[:alpha:]], \\m and \\y, and some escapes, mean something else or nothing to the API's validator. Check that it accepts what the database accepts.`,
                  path,
                ),
              ]),
          ...(question === undefined ? [] : [said(question.code, question.ask(property), path)]),
        ],
      };
    },
  );

  const properties = built.flatMap((each) => (each.property === undefined ? [] : [each.property]));
  const uniques = uniquesFor(
    table.uniques,
    table.columns.map((column) => {
      const property = properties.find((each) => each.column === column.name);
      // A domain's values are compared as its base type's are, and by its
      // collation where the column states none.
      const domain = dump.domains.find((each) => names(column.type, each.name));
      const collation = column.collation ?? domain?.collation;

      return {
        name: column.name,
        ...(property === undefined ? {} : { property: property.property }),
        notNull: column.notNull,
        stamped: property?.stamped === true,
        ...(collation === undefined ? {} : { collation }),
        foldsCase: typeParts(domain?.type ?? column.type).name === "citext",
      };
    }),
    self.key.name,
    dump.collations,
  );

  return {
    properties: properties.map((each) => {
      const unique = uniques.keywords.get(each.column);

      return unique === undefined
        ? each
        : { ...each, schema: { ...each.schema, "x-formation-unique": unique } };
    }),
    diagnostics: [
      ...checks.diagnostics,
      ...built.flatMap((each) => each.diagnostics),
      ...uniques.notes.map((note) =>
        said(note.code, note.message, [shown, ...(note.column === undefined ? [] : [note.column])]),
      ),
    ],
  };
};

/** One table's schema, its columns already read. */
const documentOf = (self: Chosen, properties: readonly Property[]): JsonRecord => {
  const required = properties.filter((each) => each.required).map((each) => each.property);

  return {
    $schema: DIALECT,
    title: self.title,
    ...(self.table.comment === undefined ? {} : { description: self.table.comment }),
    type: "object",
    ...(required.length === 0 ? {} : { required }),
    properties: Object.fromEntries(properties.map((each) => [each.property, each.schema])),
  };
};

/** What the table looks like to formation that it is not, said beside a schema that is written all the same. */
const reshaped = (self: Chosen): readonly Diagnostic[] => [
  ...(self.table.partitioned
    ? [
        said(
          "dump/table-reshaped",
          "It is partitioned, and its rows are held in its partitions. The schema is written from its columns; formation's own table would be one table, not partitioned.",
          [self.shown],
        ),
      ]
    : []),
  ...(self.table.name.schema === PUBLIC
    ? []
    : [
        said(
          "dump/table-reshaped",
          `It is in the schema ${quoted(self.table.name.schema)}. formation's own tables are made wherever its migrations run, which is the database's search path, and not in ${quoted(self.table.name.schema)}.`,
          [self.shown],
        ),
      ]),
];

const KEY_NOTE = (self: Chosen, key: string): Diagnostic =>
  said(
    "dump/key-named",
    `Its key is "${legible(key)}", and formation takes a record's key to be "id" unless it is told otherwise. Add the schema with --key ${key}, or give its entry in formation.config.json "key": "${key}".`,
    [self.shown],
  );

/** Every table a dump describes, as the schemas a run writes and what it has to say. */
export const schemasFrom = (dump: DumpRead, options: SchemaOptions): SchemasRead => {
  const unknown = options.only.filter((name) => !dump.tables.some((table) => asked(table, [name])));
  const choices = dump.tables.filter((table) => asked(table, options.only)).map(choose);
  const picked = choices.flatMap((choice) => (choice.kind === "chosen" ? [choice.chosen] : []));
  // Two tables that come to one name are one resource twice, and one file:
  // the first keeps it, by the dump's own order, which is pg_dump's (by
  // schema, then name). Files are compared folded, for the file systems
  // that fold them.
  const distinct = picked.reduce<
    Readonly<{ kept: readonly Omit<Chosen, "keyType">[]; clashes: readonly Diagnostic[] }>
  >(
    (state, candidate) => {
      const clash = state.kept.find(
        (kept) =>
          kept.title === candidate.title ||
          kept.file.toLowerCase() === candidate.file.toLowerCase(),
      );

      return clash === undefined
        ? { ...state, kept: [...state.kept, candidate] }
        : {
            ...state,
            clashes: [
              ...state.clashes,
              said(
                "dump/table-left-out",
                `Its schema would be ${candidate.title}, in ${candidate.file}, and ${quoted(clash.shown)} is written as that already. It is left out: run again with --table ${candidate.shown} and another --out, and give it another "title".`,
                [candidate.shown],
              ),
            ],
          };
    },
    { kept: [], clashes: [] },
  );
  const bounded = distinct.kept.slice(0, MOST_TABLES);
  const over = distinct.kept.length - bounded.length;
  const chosen: readonly Chosen[] = bounded.map((each) => {
    const typed = typedAs(each.key.type, dump.enums, dump.domains, [each.shown, each.key.name]);

    return { ...each, keyType: keyTypeOf(typed.kind === "mapped" ? typed.mapped : undefined) };
  });
  const written = chosen.map((self) => {
    const built = propertiesOf(self, dump, chosen);
    const key =
      built.properties.find((each) => each.column === self.key.name)?.property ?? self.key.name;

    return {
      schema: {
        table: self.shown,
        tableName: self.table.name.name,
        title: self.title,
        file: self.file,
        key,
        columns: Object.fromEntries(built.properties.map((each) => [each.property, each.column])),
        references: [
          ...new Set(
            built.properties.flatMap((each) =>
              each.references === undefined ? [] : [each.references],
            ),
          ),
        ],
        document: documentOf(self, built.properties),
      },
      diagnostics: [
        ...reshaped(self),
        ...(key === "id" ? [] : [KEY_NOTE(self, key)]),
        ...built.diagnostics,
      ],
    };
  });

  return {
    schemas: written.map((each) => each.schema),
    diagnostics: [
      ...unknown.map((name) =>
        said(
          "dump/table-unknown",
          `--table ${quoted(name)} names no table in the dump. It has ${
            dump.tables.length === 0
              ? "none"
              : dump.tables
                  .slice(0, 20)
                  .map((table) => quoted(shownName(table.name)))
                  .join(", ")
          }${dump.tables.length > 20 ? ` and ${dump.tables.length - 20} more` : ""}.`,
        ),
      ),
      ...dump.unread.map((unread) =>
        said(
          "dump/statement-unread",
          `A statement was not read: ${unread.why}.${unread.table === undefined ? "" : " The table is left out."}`,
          unread.table === undefined ? [] : [shownName(unread.table)],
        ),
      ),
      ...choices.flatMap((choice) => (choice.kind === "left-out" ? [choice.diagnostic] : [])),
      ...distinct.clashes,
      ...(over === 0
        ? []
        : [
            said(
              "dump/too-many",
              `The dump describes ${distinct.kept.length} tables, and one run writes at most ${MOST_TABLES}: the last ${over}, by the dump's order, are left out. Name the tables wanted with --table.`,
            ),
          ]),
      ...written.flatMap((each) => each.diagnostics),
    ],
  };
};
