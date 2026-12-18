import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { referenceTarget, resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { columnsOf, emitTable, tableDefinition, tableName } from "./emit-table.js";

// The text of each mapping. That the text is SQL Postgres accepts, and that
// the checks reject what they should, is asserted by running it
// (examples/golden-api).

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<
      FieldNode,
      "optional" | "nullable" | "readOnly" | "defaultValue" | "requiredInOutput" | "references"
    >
  > = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const whole: FieldShape = { kind: "number", integer: true };
// A Zod `z.date()` or `z.coerce.date()`, exactly as its ingest writes it. `time`
// is false because it picks the form control (a date picker), not because the
// value is a day: the app holds a `Date`, which is an instant.
const heldAsDate: FieldShape = { kind: "date", time: false, encoding: "date-object" };
// What that ingest writes for a field the validator fills in (`.default()`):
// optional to send, and in every value the validator returns.
const filled = { optional: true, requiredInOutput: true } as const;

const resourceOf = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  name = "Order",
): Resource => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

/**
 * One column's definition as a single line: its own line and the check lines
 * beneath it, joined, without the comma that separates it from the next.
 */
const columnOf = (sql: string, name: string): string => {
  const lines = sql.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`  "${name}" `));
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith("    constraint "));

  return start === -1
    ? ""
    : [lines[start] ?? "", ...rest.slice(0, end === -1 ? rest.length : end)]
        .map((line) => line.trim())
        .join(" ")
        .replace(/,$/, "");
};

const columnLine = (shape: FieldShape, extra: Parameters<typeof field>[2] = {}): string =>
  columnOf(emitTable(resourceOf([field("value", shape, extra)])).content, "value");

describe("types", () => {
  it.each<readonly [string, FieldShape, string]>([
    ["text", text, '"value" text not null'],
    ["a uuid", uuid, '"value" uuid not null'],
    ["a fraction", { kind: "number", integer: false }, '"value" double precision not null'],
    ["a boolean", { kind: "boolean" }, '"value" boolean not null'],
    ["a date", { kind: "date", time: false, encoding: "iso-string" }, '"value" date not null'],
    [
      "an instant, however the app holds it",
      { kind: "date", time: true, encoding: "date-object" },
      '"value" timestamptz not null',
    ],
    // A `date` column here kept the day and dropped the hours a client sent.
    [
      "a Date, which is an instant whatever its form control",
      heldAsDate,
      '"value" timestamptz not null',
    ],
    ["a list of text", { kind: "array", of: text }, '"value" text[] not null'],
  ])("stores %s in a column of its own type", (_label, shape, expected) => {
    expect(columnLine(shape)).toBe(expected);
  });

  it("uses a 32-bit integer only when the schema's bounds prove it fits", () => {
    const bounded: FieldShape = {
      kind: "number",
      integer: true,
      min: { value: 0 },
      max: { value: 100 },
    };
    const halfBounded: FieldShape = { kind: "number", integer: true, min: { value: 0 } };
    const wide: FieldShape = {
      kind: "number",
      integer: true,
      min: { value: 0 },
      max: { value: 3_000_000_000 },
    };

    expect(columnLine(bounded)).toContain('"value" integer not null');
    expect(columnLine(halfBounded)).toContain('"value" bigint not null');
    expect(columnLine(wide)).toContain('"value" bigint not null');
  });

  it("types an enum by its values, and gives up on one that mixes text and numbers", () => {
    const numeric: FieldShape = {
      kind: "enum",
      options: [
        { value: 1, label: "Low" },
        { value: 2, label: "High" },
      ],
    };
    const mixed: FieldShape = {
      kind: "enum",
      options: [
        { value: 1, label: "One" },
        { value: "many", label: "Many" },
      ],
    };

    expect(columnLine(numeric)).toBe(
      '"value" integer not null constraint "orders_value_in" check ("value" in (1, 2))',
    );
    expect(columnLine(mixed)).toBe('"value" jsonb not null');
  });

  it("widens a whole-number enum to bigint when a value is outside 32 bits, alone or in a list", () => {
    // Typed `integer` whatever its values, the column refused an option the
    // API had just accepted: "out of range for type integer", as a 500.
    const wide: FieldShape = {
      kind: "enum",
      options: [
        { value: 868_000_000, label: "868 MHz" },
        { value: 2_400_000_000, label: "2.4 GHz" },
      ],
    };
    const negative: FieldShape = {
      kind: "enum",
      options: [
        { value: -2_147_483_649, label: "Below" },
        { value: 0, label: "Zero" },
      ],
    };
    const edge: FieldShape = {
      kind: "enum",
      options: [
        { value: -2_147_483_648, label: "Least" },
        { value: 2_147_483_647, label: "Most" },
      ],
    };

    expect(columnLine(wide)).toContain('"value" bigint not null');
    expect(columnLine(negative)).toContain('"value" bigint not null');
    expect(columnLine({ kind: "array", of: wide })).toContain('"value" bigint[] not null');
    // The two ends of 32 bits themselves still fit.
    expect(columnLine(edge)).toContain('"value" integer not null');
  });

  it("holds a whole-number enum as doubles when an option is past what a bigint, or a double, holds exactly", () => {
    // `1e21` is whole and fits no `bigint`: typed by "every option is an
    // integer", the column refused the row and `default 1e+21` was refused
    // with the table. A Rust reader holds such a list as `f64` by this test.
    const beyond: FieldShape = {
      kind: "enum",
      options: [
        { value: 1e21, label: "Many" },
        { value: 5, label: "Few" },
      ],
    };
    const inexact: FieldShape = {
      kind: "enum",
      options: [{ value: Number.MAX_SAFE_INTEGER + 1, label: "One past" }],
    };
    const exact: FieldShape = {
      kind: "enum",
      options: [{ value: Number.MAX_SAFE_INTEGER, label: "The last" }],
    };

    expect(columnLine(beyond)).toBe(
      '"value" double precision not null constraint "orders_value_in" check ("value" in (1e+21, 5))',
    );
    expect(columnLine(beyond, { optional: true, defaultValue: 1e21 })).toContain(
      '"value" double precision default 1e+21',
    );
    expect(columnLine({ kind: "array", of: beyond })).toContain(
      '"value" double precision[] not null',
    );
    expect(columnLine(inexact)).toContain('"value" double precision not null');
    expect(columnLine(exact)).toContain('"value" bigint not null');
  });

  it("makes a column nullable for an optional field and for a nullable one alike", () => {
    expect(columnLine(text, { optional: true })).toBe('"value" text');
    expect(columnLine(text, { nullable: true })).toBe('"value" text');
  });

  it("stamps a Date with the instant, not the day", () => {
    const table = emitTable(
      resourceOf([
        field("createdAt", heldAsDate, { readOnly: true }),
        field("updatedAt", heldAsDate, { readOnly: true }),
        // The one stamp that is a day: a date a record holds as `YYYY-MM-DD`.
        field(
          "modifiedOn",
          { kind: "date", time: false, encoding: "iso-string" },
          { readOnly: true },
        ),
      ]),
    ).content;

    expect(columnOf(table, "created_at")).toBe('"created_at" timestamptz not null default now()');
    expect(columnOf(table, "updated_at")).toBe('"updated_at" timestamptz not null default now()');
    // The day in UTC, and not the session's: see `UTC_TODAY`.
    expect(columnOf(table, "modified_on")).toBe(
      `"modified_on" date not null default (now() at time zone 'UTC')::date`,
    );
  });
});

describe("a field the validator fills in", () => {
  it("is not null: optional to send, and in every record", () => {
    expect(columnLine({ kind: "boolean" }, { ...filled, defaultValue: false })).toBe(
      '"value" boolean not null default false',
    );
    // Whoever owns it. The server's own is filled by this default and by
    // nothing else, so it has to be both stated and required.
    expect(columnLine(text, { ...filled, readOnly: true, defaultValue: "open" })).toBe(
      "\"value\" text not null default 'open'",
    );
  });

  it("stays nullable when null is a value it holds, and null needs no default clause", () => {
    expect(columnLine(text, { ...filled, nullable: true, defaultValue: null })).toBe(
      '"value" text',
    );
    expect(columnLine(text, { ...filled, nullable: true, defaultValue: "none" })).toBe(
      "\"value\" text default 'none'",
    );
  });

  it("is not null with no default clause when the default is not one SQL can state", () => {
    // The input always carries it (the validator filled it in), so every insert
    // through the API writes it. A row written past the API has to bring its own.
    expect(columnLine({ kind: "array", of: text }, { ...filled, defaultValue: [] })).toBe(
      '"value" text[] not null',
    );
    expect(columnLine(heldAsDate, { ...filled, defaultValue: "2026-11-27T10:00:00.000Z" })).toBe(
      '"value" timestamptz not null',
    );
  });

  it("does not follow from a default: one can be stated and the field stay optional", () => {
    // `.default(0).optional()`, and every default in a JSON Schema document.
    expect(columnLine(whole, { optional: true, defaultValue: 0 })).toBe('"value" bigint default 0');
  });

  it("states a mixed enum's default as the JSON its document column holds", () => {
    const mixed: FieldShape = {
      kind: "enum",
      options: [
        { value: 1, label: "One" },
        { value: "it's many", label: "Many" },
      ],
    };

    // The in-memory repository fills a server-owned field from this default.
    // Without it on the column too, a database would leave the same field null.
    expect(columnLine(mixed, { optional: true, readOnly: true, defaultValue: 1 })).toBe(
      "\"value\" jsonb default '1'::jsonb",
    );
    expect(columnLine(mixed, { ...filled, defaultValue: "it's many" })).toBe(
      "\"value\" jsonb not null default '\"it''s many\"'::jsonb",
    );
  });
});

describe("constraints", () => {
  it("checks bounds the way the schema states them, exclusive ones included", () => {
    const shape: FieldShape = {
      kind: "number",
      integer: false,
      min: { value: 0, exclusive: true },
      max: { value: 100 },
    };

    expect(columnLine(shape)).toBe(
      '"value" double precision not null constraint "orders_value_min" check ("value" > 0) constraint "orders_value_max" check ("value" <= 100)',
    );
  });

  it("carries a default that fits the column, and drops one that does not", () => {
    expect(columnLine(text, { defaultValue: "it's" })).toBe(
      "\"value\" text not null default 'it''s'",
    );
    expect(columnLine({ kind: "boolean" }, { defaultValue: false })).toContain("default false");
    expect(columnLine(whole, { defaultValue: "seven" })).not.toContain("default");
    expect(columnLine({ kind: "array", of: text }, { defaultValue: [] })).not.toContain("default");
  });

  it("states no default that the column's own checks, or its type, would refuse", () => {
    const atLeastFive: FieldShape = { kind: "number", integer: true, min: { value: 5 } };

    // `default 1` beside `check (value >= 5)`: every row that took the default
    // was refused by the table that gave it.
    expect(columnLine(atLeastFive, { defaultValue: 1 })).toBe(
      '"value" bigint not null constraint "orders_value_min" check ("value" >= 5)',
    );
    expect(columnLine(atLeastFive, { defaultValue: 5 })).toContain("default 5");
    // `uuid default ''` is not DDL: the table would not be created at all.
    expect(columnLine(uuid, { defaultValue: "" })).toBe('"value" uuid not null');
    expect(columnLine(uuid, { defaultValue: "00000000-0000-4000-8000-000000000000" })).toBe(
      "\"value\" uuid not null default '00000000-0000-4000-8000-000000000000'",
    );
    expect(
      columnLine({ kind: "string", max: { value: 3 } }, { defaultValue: "four" }),
    ).not.toContain("default");
  });

  it("names the rules it cannot check, in a comment and in a diagnostic", () => {
    const table = emitTable(
      resourceOf([
        field("code", { kind: "string", pattern: { value: "^[A-Z]+$" } }),
        field("tags", { kind: "array", of: { kind: "string", max: { value: 10 } } }),
      ]),
    );

    expect(table.content).toContain("-- not checked here, only by the API: its pattern");
    expect(table.content).toContain("-- not checked here, only by the API: the rules on each item");
    expect(table.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/constraint-not-enforced", ["code"]],
      ["resource/constraint-not-enforced", ["tags"]],
    ]);
  });

  it("holds no uuid to a length, which a uuid column has none of, and says the API does", () => {
    // `char_length` is a function of text: of a `uuid` column it is a
    // `create table` Postgres refuses, whatever the table holds.
    const table = emitTable(
      resourceOf([
        field("ref", { kind: "string", format: "uuid", min: { value: 1 }, max: { value: 36 } }),
        field("other", { kind: "string", format: "uuid", max: { value: 36 } }, { nullable: true }),
        field("plain", { kind: "string", format: "uuid" }),
        // No rule at all: nothing above nothing is not a rule a table lacks.
        field("least", { kind: "string", format: "uuid", min: { value: 0 } }),
        // And text of any other format is text, with a length to check.
        field("mail", { kind: "string", format: "email", min: { value: 1 } }),
      ]),
    );

    expect(columnOf(table.content, "ref")).toBe('"ref" uuid not null');
    expect(columnOf(table.content, "other")).toBe('"other" uuid');
    expect(columnOf(table.content, "mail")).toBe(
      '"mail" text not null constraint "orders_mail_min_length" check (char_length("mail") >= 1)',
    );
    expect(table.content).not.toMatch(/char_length\("(?:ref|other|plain|least)"\)/);
    expect(table.content.split("\n").filter((line) => line.includes("not checked here"))).toEqual([
      "  -- not checked here, only by the API: its length",
      "  -- not checked here, only by the API: its length",
    ]);
    expect(table.diagnostics.map((entry) => [entry.code, entry.path, entry.message])).toEqual([
      [
        "resource/constraint-not-enforced",
        ["ref"],
        '"ref": its length is checked by the API\'s validator and not by the table.',
      ],
      [
        "resource/constraint-not-enforced",
        ["other"],
        '"other": its length is checked by the API\'s validator and not by the table.',
      ],
    ]);
  });

  it("holds a key that is a uuid to no length either, and a list of them only to how many", () => {
    const keyed = emitTable(
      resourceOf(
        [field("ref", { kind: "string", format: "uuid", min: { value: 36 }, max: { value: 36 } })],
        { key: "ref" },
      ),
    );
    const listed = emitTable(
      resourceOf([
        field("refs", {
          kind: "array",
          of: { kind: "string", format: "uuid", min: { value: 36 } },
          max: { value: 3 },
        }),
      ]),
    );

    expect(columnOf(keyed.content, "ref")).toBe('"ref" uuid primary key');
    expect(keyed.content).toContain("-- not checked here, only by the API: its length");
    expect(columnOf(listed.content, "refs")).toBe(
      '"refs" uuid[] not null constraint "orders_refs_max_items" check (cardinality("refs") <= 3)',
    );
    expect(listed.content).toContain(
      "-- not checked here, only by the API: the rules on each item",
    );
  });

  it("counts a nested list's items inside its document", () => {
    const lines: FieldShape = {
      kind: "array",
      of: { kind: "object", fields: [] },
      min: { value: 1 },
      max: { value: 50 },
    };

    expect(columnLine(lines)).toBe(
      '"value" jsonb not null constraint "orders_value_min_items" check (jsonb_array_length("value") >= 1) constraint "orders_value_max_items" check (jsonb_array_length("value") <= 50)',
    );
  });
});

describe("the key", () => {
  const firstColumn = (resource: Resource): string =>
    columnOf(emitTable(resource).content, resource.key.name);

  it("leads the table and mints itself when the server owns it", () => {
    expect(firstColumn(resourceOf([field("total", whole)]))).toBe(
      '"id" uuid primary key default gen_random_uuid()',
    );
    expect(
      firstColumn(resourceOf([field("total", whole), field("id", whole, { readOnly: true })])),
    ).toBe('"id" bigint generated always as identity primary key');
    expect(firstColumn(resourceOf([field("id", text, { readOnly: true })]))).toBe(
      '"id" text primary key default gen_random_uuid()::text',
    );
  });

  it("is plain data with its own rules when the client mints it", () => {
    const resource = resourceOf(
      [field("name", text), field("sku", { kind: "string", min: { value: 3 } })],
      { key: "sku" },
    );

    expect(firstColumn(resource)).toBe(
      '"sku" text primary key constraint "orders_sku_min_length" check (char_length("sku") >= 3)',
    );
  });
});

describe("constraint names", () => {
  it("names each check for its table, column and rule, so a migration can drop it", () => {
    const table = tableDefinition(
      resourceOf([field("quantity", { kind: "number", integer: true, min: { value: 1 } })]),
    );

    expect(table.columns[1]?.checks).toEqual([
      { name: "orders_quantity_min", expression: '"quantity" >= 1' },
    ]);
  });

  it("keeps a field apart from a key too long for Postgres that folds as it does", () => {
    // Past 63 bytes the key's column is its fold, cut, and a fingerprint of
    // the fold. A field whose own name is that fold had the same fingerprint
    // taken of it: one column twice, in a `create table` Postgres refuses,
    // and not a word about it.
    const key = "myVeryLongFieldNameThatExceedsTheSixtyThreeBytePostgresLimitHere";
    const folded = "my_very_long_field_name_that_exceeds_the_sixty_three_byte_postgres_limit_here";
    const resource = resourceOf([field(key, text), field(folded, text), field("name", text)], {
      key,
    });
    const table = tableDefinition(resource);
    const names = table.columns.map((column) => column.name);

    // The key's column is what it has always been: it is in tables that exist.
    expect(names[0]).toBe("my_very_long_field_name_that_exceeds_the_sixty_three_b_ffdf6317");
    expect(new Set(names).size).toBe(3);
    expect(names.every((name) => Buffer.byteLength(name) <= 63)).toBe(true);
    expect(emitTable(resource).content.match(/"my_very_long_field_name[^"]*"/g)).toEqual([
      `"${names[0]}"`,
      `"${names[1]}"`,
    ]);
    // And it is said, as it is of any field that folds onto the key.
    expect(
      emitTable(resource)
        .diagnostics.filter((diagnostic) => diagnostic.code === "resource/column-name-shared")
        .map((diagnostic) => diagnostic.message),
    ).toEqual([
      `"${folded}" and the key "${key}" fold to one column name, "${folded}". The key's column is "${names[0]}". So that no column can pass from one field to another when a field is added, removed or moved, the field's column is named with a fingerprint of the field's own name: "${names[1]}". Rename a field to give it a plain column name.`,
    ]);
  });

  it("names a field that folds onto a long key as it always has, where the two do not meet", () => {
    // A field whose name is not the key's fold has a fingerprint of its own
    // already, and keeps the column it has.
    const key = "myVeryLongFieldNameThatExceedsTheSixtyThreeBytePostgresLimitHere";
    const other = "MyVeryLongFieldNameThatExceedsTheSixtyThreeBytePostgresLimitHere";
    const names = tableDefinition(
      resourceOf([field(key, text), field(other, text)], { key }),
    ).columns.map((column) => column.name);

    expect(names).toEqual([
      "my_very_long_field_name_that_exceeds_the_sixty_three_b_ffdf6317",
      expect.stringMatching(/^my_very_long_field_name_that_exceeds_the_sixty_three_b_[0-9a-f]{8}$/),
    ]);
    expect(names[1]).not.toBe(names[0]);
  });

  it("keeps two long names apart where Postgres would have cut them to the same 63 bytes", () => {
    const long = "aVeryLongFieldNameThatGoesOnAndOnWellPastWhatAnIdentifierCanHold";
    const table = tableDefinition(
      resourceOf([
        field(`${long}One`, { kind: "string", max: { value: 5 } }),
        field(`${long}Two`, { kind: "string", max: { value: 5 } }),
      ]),
    );
    const names = table.columns.flatMap((column) => column.checks.map((check) => check.name));

    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names.every((name) => name.length <= 63)).toBe(true);
  });
});

describe("the table as data", () => {
  it("says of each column everything the DDL says, for a migration to compare", () => {
    const table = tableDefinition(
      resourceOf([
        field("total", whole, { defaultValue: 0, optional: true }),
        field(
          "createdAt",
          { kind: "date", time: true, encoding: "iso-string" },
          { readOnly: true },
        ),
      ]),
    );

    expect(table).toEqual({
      name: "orders",
      columns: [
        {
          name: "id",
          type: "uuid",
          nullable: false,
          primaryKey: true,
          default: "gen_random_uuid()",
          identity: false,
          checks: [],
        },
        {
          name: "total",
          type: "bigint",
          nullable: true,
          default: "0",
          primaryKey: false,
          identity: false,
          checks: [],
        },
        {
          name: "created_at",
          type: "timestamptz",
          nullable: false,
          default: "now()",
          primaryKey: false,
          identity: false,
          checks: [],
        },
      ],
    });
  });
});

describe("names", () => {
  const columnNames = (resource: Resource): readonly string[] =>
    columnsOf(resource).map((column) => column.name);
  const namesOf = (...fields: readonly string[]): readonly string[] =>
    columnNames(resourceOf(fields.map((name) => field(name, text))));
  /** The column each field got, by field, whatever order the fields were in. */
  const byField = (...fields: readonly string[]): Readonly<Record<string, string>> =>
    Object.fromEntries(
      columnsOf(resourceOf(fields.map((name) => field(name, text)))).map((column) => [
        column.field,
        column.name,
      ]),
    );

  it("snake-cases the table and its columns", () => {
    const resource = resourceOf(
      [field("placedAt", text), field("APIKey", text), field("line2", text)],
      {},
      "PurchaseOrder",
    );

    expect(tableName(resource)).toBe("purchase_orders");
    expect(columnNames(resource)).toEqual(["id", "placed_at", "api_key", "line2"]);
  });

  // The next three cases replace two that pinned the defect: names that
  // folded together were numbered in field order (`placed_at`, `placed_at_2`,
  // `placed_at_3`, and `id_2` beside the key), so a column's name depended on
  // where its field stood.
  it("names fields that fold to one name by a fingerprint of each one's own name", () => {
    const names = namesOf("placedAt", "placed_at", "PlacedAt");

    expect(names[0]).toBe("id");
    expect(names.slice(1)).toEqual(
      Array.from({ length: 3 }, () => expect.stringMatching(/^placed_at_[0-9a-f]{8}$/)),
    );
    expect(new Set(names).size).toBe(4);
    // None of the three keeps the plain name: whichever did would hand its
    // column to another field the day the fields were reordered.
    expect(names).not.toContain("placed_at");
  });

  it("gives a field the same column wherever it stands, and whatever joins or leaves beside it", () => {
    const both = byField("firstName", "first_name", "city");
    const swapped = byField("city", "first_name", "firstName");
    const joined = byField("firstName", "age", "first_name", "city", "FirstName");

    // Swapping two fields used to swap their columns with no migration at
    // all; inserting one used to shift every later field onto its neighbour's.
    expect(swapped).toEqual(both);
    expect(joined["firstName"]).toBe(both["firstName"]);
    expect(joined["first_name"]).toBe(both["first_name"]);
    expect(joined["city"]).toBe("city");
  });

  it("never passes a plain column from one field to another", () => {
    const alone = byField("firstName");
    const joined = byField("firstName", "first_name");

    // Alone, the field has the plain name. When a second folds onto it,
    // neither has: the plain column is dropped by the migration, in the open,
    // and is not quietly read by the newcomer.
    expect(alone["firstName"]).toBe("first_name");
    expect(Object.values(joined)).not.toContain("first_name");
  });

  it("keeps the key's column the key's, and moves aside what folds onto it", () => {
    // `ID` is not the key (that is looked up as `id`, exactly), but it folds
    // to the same column name.
    expect(namesOf("ID")).toEqual(["id", expect.stringMatching(/^id_[0-9a-f]{8}$/)]);
  });

  it("says so when names fold together, naming every field and what each is called instead", () => {
    const table = emitTable(
      resourceOf([field("firstName", text), field("first_name", text), field("ID", text)]),
    );
    const shared = table.diagnostics.filter(
      (entry) => entry.code === "resource/column-name-shared",
    );
    const columns = byField("firstName", "first_name", "ID");

    expect(shared.map((entry) => [entry.severity, entry.path])).toEqual([
      ["warning", ["firstName"]],
      ["warning", ["ID"]],
    ]);
    expect(shared[0]?.message).toContain('"firstName" and "first_name" fold to one column name');
    expect(shared[0]?.message).toContain(`"${columns["firstName"] ?? ""}"`);
    expect(shared[0]?.message).toContain(`"${columns["first_name"] ?? ""}"`);
    expect(shared[1]?.message).toContain('"ID" and the key "id" fold to one column name, "id"');
    expect(shared[1]?.message).toContain("The key keeps it.");
    // Nothing to say about a table whose names are all its own.
    expect(emitTable(resourceOf([field("firstName", text)])).diagnostics).toEqual([]);
  });

  it("keeps the letters and digits of any alphabet, where every such name used to be `field`", () => {
    const resource = resourceOf(
      [
        field("名前", text),
        field("住所", text),
        field("größeInCm", text),
        field("ΌνομαΧρήστη", text),
      ],
      // With an ASCII word beside its own letters: a resource's folder and
      // path are made of those, and a plural with none is refused before a
      // table is ever asked for. The table is named by all of it.
      { plural: "顧客 List" },
    );

    // `名前` and `住所` were `field` and `field_2`, by position: put `年齢`
    // between them and it read the addresses.
    expect(columnNames(resource)).toEqual(["id", "名前", "住所", "größe_in_cm", "όνομα_χρήστη"]);
    expect(tableName(resource)).toBe("顧客_list");
    expect(emitTable(resource).content).toContain('create table "顧客_list" (');
    expect(emitTable(resource).diagnostics).toEqual([]);
  });

  it("gives a field named as one of Postgres's own columns another column, and says so", () => {
    // `create table` with any of these as a column fails, quoted or not:
    // "column name conflicts with a system column name".
    const system = ["xmin", "xmax", "cmin", "cmax", "ctid", "tableoid"];
    const fields = [...system, "XMIN", "note"];
    const columns = byField(...fields);
    const table = emitTable(resourceOf(fields.map((name) => field(name, text))));
    const said = table.diagnostics.filter((entry) => entry.code === "resource/column-name-shared");

    system.forEach((name) => expect(columns[name]).toMatch(new RegExp(`^${name}_[0-9a-f]{8}$`)));
    expect(columns["note"]).toBe("note");
    expect(Object.values(columns).filter((name) => system.includes(name))).toEqual([]);
    system.forEach((name) => expect(table.content).not.toMatch(new RegExp(`^  "${name}" `, "m")));
    // The same column alone or in company, as for any name that cannot be plain.
    expect(byField("ctid")["ctid"]).toBe(columns["ctid"]);
    expect(byField("ctid", "xmin")["ctid"]).toBe(columns["ctid"]);
    // `xmin` and `XMIN` fold together as well, which the warning for that says.
    expect(said.map((entry) => [entry.severity, entry.path])).toEqual([
      ...["xmax", "cmin", "cmax", "ctid", "tableoid"].map((name) => ["warning", [name]]),
      ["warning", ["xmin"]],
    ]);
    expect(said[0]?.message).toContain(
      '"xmax" folds to the column name "xmax", which Postgres keeps',
    );
    expect(said[0]?.message).toContain(`"${columns["xmax"] ?? ""}"`);
    expect(said[5]?.message).toContain('"xmin" and "XMIN" fold to one column name, "xmin"');
  });

  it("gives a key named as one of them another column too, where it would keep its plain name", () => {
    const resource = resourceOf([field("ctid", text), field("note", text)], { key: "ctid" });
    const table = emitTable(resource);

    expect(columnNames(resource)).toEqual([expect.stringMatching(/^ctid_[0-9a-f]{8}$/), "note"]);
    expect(table.content).toMatch(/^ {2}"ctid_[0-9a-f]{8}" text primary key/m);
    expect(table.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/column-name-shared", ["ctid"]],
    ]);
  });

  it("names a field with no letter or digit by its fingerprint, alone or not", () => {
    const alone = byField("$$");
    const together = byField("$$", "%%");

    expect(alone["$$"]).toMatch(/^field_[0-9a-f]{8}$/);
    // The same column whether or not another like it exists.
    expect(together["$$"]).toBe(alone["$$"]);
    expect(together["%%"]).not.toBe(together["$$"]);
  });

  it("fits a name in the 63 bytes Postgres keeps, counting bytes and not characters", () => {
    const bytes = (value: string): number => new TextEncoder().encode(value).length;
    // Twenty-four characters, seventy-two bytes, before the one that tells them apart.
    const long = "とても長い名前のフィールドはここにありますよねえ";
    const table = tableDefinition(
      resourceOf([
        field(`${long}一`, { kind: "string", max: { value: 5 } }),
        field(`${long}二`, { kind: "string", max: { value: 5 } }),
      ]),
    );
    const names = table.columns.flatMap((column) => [
      column.name,
      ...column.checks.map((check) => check.name),
    ]);

    // Cut by Postgres instead, the two columns would be one name and the
    // table would not be created; cut in the middle of a character, the name
    // would not be text.
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((name) => bytes(name) <= 63)).toBe(true);
    expect(names.every((name) => !name.includes("�"))).toBe(true);
    expect(table.columns[1]?.name.startsWith("とても長い名前")).toBe(true);
  });

  it("quotes names and values so that none of them can end the statement early", () => {
    const hostile: FieldShape = {
      kind: "enum",
      options: [{ value: "it's; drop table x; --", label: "x" }],
    };
    const outcome = resourceFromForm({
      name: "Order",
      description: "First line.\n-- second line",
      fields: [field("value", hostile)],
      diagnostics: [],
    });
    const sql = outcome.kind === "ok" ? emitTable(outcome.value).content : "";

    expect(sql).toContain("check (\"value\" in ('it''s; drop table x; --'))");
    // A description with a line break stays one comment line.
    expect(sql.split("\n")[0]).toBe("-- One row per order. First line. -- second line");
  });
});

describe("the columns as data", () => {
  it("says how each field is held, for whatever has to agree with the table", () => {
    const resource = resourceOf([
      field("total", whole),
      field("tags", { kind: "array", of: text }),
      field("customer", { kind: "object", fields: [] }),
    ]);

    expect(columnsOf(resource)).toEqual([
      { field: "id", name: "id", storage: "scalar", type: "uuid" },
      { field: "total", name: "total", storage: "scalar", type: "bigint" },
      { field: "tags", name: "tags", storage: "array", type: "text[]" },
      { field: "customer", name: "customer", storage: "document", type: "jsonb" },
    ]);
  });
});

describe("a column that points at another table's key", () => {
  const product = referenceTarget(resourceOf([field("sku", text)], { key: "sku" }, "Product"));
  const slot = referenceTarget(resourceOf([field("ctid", whole)], { key: "ctid" }, "Slot"));
  const order = resourceOf(
    [
      field("sku", text, { references: { resource: "Product" } }),
      field("slot", whole, { nullable: true, references: { resource: "Slot" } }),
      field("previousId", uuid, { nullable: true, references: { resource: "Order" } }),
      field("note", text),
    ],
    { others: [product, slot] },
  );

  it("is held by a foreign key and an index, named for the table and the column", () => {
    expect(tableDefinition(order)).toMatchObject({
      name: "orders",
      foreignKeys: [
        { name: "orders_sku_fkey", column: "sku", table: "products", key: "sku" },
        // The other table's key column, named as that table names it: `ctid`
        // is a column Postgres keeps, so the key's is fingerprinted there.
        {
          name: "orders_slot_fkey",
          column: "slot",
          table: "slots",
          key: tableDefinition(resourceOf([field("ctid", whole)], { key: "ctid" }, "Slot"))
            .columns[0]?.name,
        },
        { name: "orders_previous_id_fkey", column: "previous_id", table: "orders", key: "id" },
      ],
      indexes: [
        { name: "orders_sku_idx", column: "sku" },
        { name: "orders_slot_idx", column: "slot" },
        { name: "orders_previous_id_idx", column: "previous_id" },
      ],
    });
  });

  it("is written under the table, to be run once the table pointed at is there", () => {
    const sql = emitTable(order).content;

    expect(sql.slice(sql.indexOf(");") + 3).split("\n")).toEqual([
      "",
      "-- What it points at, and an index for each, since Postgres makes none for the",
      "-- column that points. Added once the table pointed at exists: in a database",
      "-- set up from the migrations they come after every table is created.",
      'alter table "orders" add constraint "orders_sku_fkey" foreign key ("sku") references "products" ("sku") on delete restrict;',
      expect.stringMatching(
        /^alter table "orders" add constraint "orders_slot_fkey" foreign key \("slot"\) references "slots" \("ctid_[0-9a-f]+"\) on delete restrict;$/,
      ),
      'alter table "orders" add constraint "orders_previous_id_fkey" foreign key ("previous_id") references "orders" ("id") on delete restrict;',
      'create index "orders_sku_idx" on "orders" ("sku");',
      'create index "orders_slot_idx" on "orders" ("slot");',
      'create index "orders_previous_id_idx" on "orders" ("previous_id");',
      "",
    ]);
  });

  it("says nothing of keys or indexes for a table that points at nothing", () => {
    const plain = resourceOf([field("note", text)]);

    expect(Object.keys(tableDefinition(plain))).toEqual(["name", "columns"]);
    expect(emitTable(plain).content).not.toContain("alter table");
  });
});
