import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { DumpRead, TableRead } from "./dump-read.js";
import { readDump } from "./dump-read.js";
import { statementsOf } from "./dump-tokens.js";

// What a dump's statements say about its tables. The fixture is what
// pg_dump 18 printed for handmade.source.sql: see dump-schema.test.ts for
// how it was made.

const dumped = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./dumps/${name}`, import.meta.url)), "utf8");

const read = (text: string): DumpRead => readDump(statementsOf(text));

const handmade = read(dumped("handmade.sql"));

const table = (dump: DumpRead, name: string, schema = "public"): TableRead | undefined =>
  dump.tables.find((each) => each.name.name === name && each.name.schema === schema);

describe("a dump pg_dump wrote", () => {
  it("finds every table, in every schema, and nothing that is not one", () => {
    expect(handmade.tables.map((each) => `${each.name.schema}.${each.name.name}`)).toEqual([
      "inventory.bins",
      "public.../../escape",
      "public.Order Archive",
      "public.customers",
      "public.audit_log",
      "public.countries",
      "public.employees",
      "public.events",
      "public.events_2026",
      "public.order_lines",
      "public.orders",
      "public.people",
      "public.shipments",
      "public.statuses",
      "public.vip_customers",
    ]);
    expect(handmade.unread).toEqual([]);
  });

  it("reads a column's type, its NOT NULL and its default as pg_dump spells them", () => {
    const customers = table(handmade, "customers");
    const column = (name: string) => customers?.columns.find((each) => each.name === name);

    expect(column("full_name")).toMatchObject({
      type: { name: "character varying", modifiers: [120], array: false },
      notNull: true,
      comment: "As they wrote it, with no splitting into parts.",
    });
    expect(column("email")?.type.name).toBe("public.email_address");
    expect(column("tags")?.type).toMatchObject({ name: "text", array: true });
    expect(column("credit")?.type).toMatchObject({ name: "numeric", modifiers: [10, 2] });
    expect(column("signed_up_at")).toMatchObject({
      type: { name: "timestamp without time zone" },
      notNull: false,
      default: { kind: "expression", call: "now" },
    });
    expect(column("is_active")?.default).toEqual({ kind: "boolean", value: true, text: "true" });
    // The serial's default, added by a statement of its own after the table.
    expect(column("id")).toMatchObject({
      default: { kind: "expression", call: "nextval" },
      sequenced: true,
      notNull: true,
    });
    expect(customers?.comment).toBe("Everyone who has ever ordered.");
  });

  it("gathers the key, the checks and the foreign keys pg_dump adds after the table", () => {
    const orders = table(handmade, "orders");

    expect(orders?.primaryKey).toEqual(["id"]);
    expect(orders?.columns.find((each) => each.name === "id")?.identity).toBe(true);
    expect(orders?.columns.find((each) => each.name === "state")?.default).toMatchObject({
      kind: "literal",
      value: "open",
      quoted: true,
    });
    expect(orders?.checks).toHaveLength(6);
    expect(orders?.foreignKeys).toEqual([
      expect.objectContaining({
        columns: ["customer_id"],
        table: { schema: "public", name: "customers" },
        references: ["id"],
        onDelete: "CASCADE",
      }),
    ]);
    expect(table(handmade, "order_lines")?.primaryKey).toEqual(["order_id", "line_no"]);
    expect(table(handmade, "employees")?.foreignKeys[0]).toMatchObject({
      table: { name: "employees" },
      onDelete: "SET NULL",
    });
  });

  it("reads quoted names as written and unquoted ones folded", () => {
    const archive = table(handmade, "Order Archive");

    expect(archive?.primaryKey).toEqual(["Id"]);
    expect(archive?.columns.map((each) => each.name)).toEqual(["Id", "Archived At"]);
    expect(table(handmade, "../../escape")?.columns.map((each) => each.name)).toEqual([
      "id",
      "../name",
    ]);
  });

  it("knows a partition, a partitioned table and an inherited one for what they are", () => {
    expect(table(handmade, "events")?.partitioned).toBe(true);
    expect(table(handmade, "events_2026")?.partitionOf).toEqual({
      schema: "public",
      name: "events",
    });
    expect(table(handmade, "vip_customers")?.inherits).toEqual([
      { schema: "public", name: "customers" },
    ]);
  });

  it("reads an enum type's values and a domain's base type and checks", () => {
    expect(handmade.enums).toEqual([
      { name: { schema: "public", name: "ticket_state" }, values: ["open", "pending", "closed"] },
    ]);
    expect(handmade.domains).toEqual([
      {
        name: { schema: "public", name: "email_address" },
        type: expect.objectContaining({ name: "text" }),
        notNull: false,
        checks: ["CHECK ((VALUE ~ '^[^@]+@[^@]+$'::text))"],
      },
    ]);
  });
});

describe("a schema file written by hand", () => {
  it("reads a key, a foreign key and a check written on the column itself", () => {
    const dump = read(
      [
        "CREATE TABLE IF NOT EXISTS authors (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);",
        "CREATE TABLE books (",
        "  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,",
        "  author_id uuid REFERENCES authors ON DELETE CASCADE,",
        "  pages int CHECK (pages > 0) NOT NULL,",
        "  total int GENERATED ALWAYS AS (pages * 2) STORED,",
        "  CONSTRAINT books_pages_max CHECK (pages <= 5000)",
        ");",
      ].join("\n"),
    );
    const books = table(dump, "books");

    expect(table(dump, "authors")?.primaryKey).toEqual(["id"]);
    expect(books?.primaryKey).toEqual(["id"]);
    expect(books?.columns.find((each) => each.name === "id")?.identity).toBe(true);
    expect(books?.columns.find((each) => each.name === "pages")?.notNull).toBe(true);
    expect(books?.columns.find((each) => each.name === "total")?.generated).toBe("pages * 2");
    expect(books?.foreignKeys).toEqual([
      expect.objectContaining({ columns: ["author_id"], references: [], onDelete: "CASCADE" }),
    ]);
    expect(books?.checks.map((check) => check.text)).toEqual([
      "CHECK (pages > 0)",
      "CHECK (pages <= 5000)",
    ]);
  });
});

describe("a word read by where it stands", () => {
  const column = (dump: DumpRead, name: string, among = "t") =>
    table(dump, among)?.columns.find((each) => each.name === name);

  it("reads a column called what a constraint begins with as a column", () => {
    const dump = read(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  exclude boolean NOT NULL,",
        "  storage text,",
        "  generated date,",
        "  EXCLUDE USING gist (id WITH =),",
        "  UNIQUE NULLS NOT DISTINCT (storage),",
        "  CHECK (id > 0)",
        ");",
      ].join("\n"),
    );

    expect(dump.unread).toEqual([]);
    expect(table(dump, "t")?.columns.map((each) => each.name)).toEqual([
      "id",
      "exclude",
      "storage",
      "generated",
    ]);
    expect(column(dump, "exclude")).toMatchObject({ type: { name: "boolean" }, notNull: true });
    expect(table(dump, "t")?.checks.map((check) => check.text)).toEqual(["CHECK (id > 0)"]);
  });

  it("reads SET DEFAULT and SET NULL after ON DELETE as what the key does, not as the column's", () => {
    const dump = read(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  customer_id integer REFERENCES public.customers(id) ON DELETE SET DEFAULT NOT NULL,",
        "  owner_id integer REFERENCES owners ON UPDATE SET NULL ON DELETE SET DEFAULT (owner_id) DEFAULT 7 NOT NULL,",
        "  agent_id integer REFERENCES agents ON DELETE SET NULL NULL,",
        "  code text UNIQUE NULLS NOT DISTINCT NOT NULL",
        ");",
      ].join("\n"),
    );

    expect(column(dump, "customer_id")).toMatchObject({ notNull: true });
    expect(column(dump, "customer_id")).not.toHaveProperty("default");
    expect(column(dump, "owner_id")).toMatchObject({
      notNull: true,
      default: { kind: "literal", value: "7" },
    });
    expect(column(dump, "agent_id")).toMatchObject({ notNull: false });
    expect(column(dump, "code")).toMatchObject({ notNull: true });
    expect(
      table(dump, "t")?.foreignKeys.map((key) => [key.table.name, key.onDelete, key.onUpdate]),
    ).toEqual([
      ["customers", "SET DEFAULT", undefined],
      ["owners", "SET DEFAULT(OWNER_ID)", "SET NULL"],
      ["agents", "SET NULL", undefined],
    ]);
  });

  it("reads a type, a table and a constraint called what a clause begins with as names", () => {
    const dump = read(
      [
        "CREATE TABLE public.files (",
        "  id integer PRIMARY KEY,",
        "  kind storage.file_kind NOT NULL,",
        "  tier storage DEFAULT 'cold'::storage.tier NOT NULL,",
        "  bin_id integer CONSTRAINT generated REFERENCES storage (id) NOT NULL,",
        '  label text COLLATE pg_catalog."default" NOT NULL',
        ");",
        "CREATE DOMAIN public.kept AS storage.file_kind NOT NULL;",
      ].join("\n"),
    );
    const files = (name: string) => column(dump, name, "files");

    expect(dump.unread).toEqual([]);
    expect(files("kind")).toMatchObject({ type: { name: "storage.file_kind" }, notNull: true });
    expect(files("tier")).toMatchObject({
      type: { name: "storage" },
      notNull: true,
      default: { kind: "literal", value: "cold" },
    });
    expect(files("bin_id")).toMatchObject({ notNull: true });
    expect(files("label")).toMatchObject({ type: { name: "text" }, notNull: true });
    expect(table(dump, "files")?.foreignKeys).toEqual([
      expect.objectContaining({
        columns: ["bin_id"],
        table: { schema: "public", name: "storage" },
      }),
    ]);
    expect(dump.domains).toEqual([
      expect.objectContaining({ type: expect.objectContaining({ name: "storage.file_kind" }) }),
    ]);
    expect(dump.domains[0]?.notNull).toBe(true);
  });

  it("reads serial as the three things it says: an integer, NOT NULL, numbered by the database", () => {
    const dump = read(
      "CREATE TABLE t (id serial PRIMARY KEY, seq serial, big bigserial, small smallserial, n integer);",
    );

    expect(
      table(dump, "t")?.columns.map((each) => [each.name, each.notNull, each.sequenced]),
    ).toEqual([
      ["id", true, true],
      ["seq", true, true],
      ["big", true, true],
      ["small", true, true],
      ["n", false, false],
    ]);
  });

  it("reads a default that goes on after a cast as an expression, and not as the value before it", () => {
    const dump = read(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  code text DEFAULT ('v1-'::text || (gen_random_uuid())::text),",
        "  due date DEFAULT '2020-01-01'::date + 7,",
        "  state text DEFAULT 'open'::character varying(8)::text NOT NULL,",
        "  ratio numeric DEFAULT (0.5)::numeric(4,2)",
        ");",
      ].join("\n"),
    );

    expect(column(dump, "code")?.default).toEqual({
      kind: "expression",
      call: "text",
      text: "('v1-'::text || (gen_random_uuid())::text)",
    });
    expect(column(dump, "due")?.default).toMatchObject({ kind: "expression" });
    // A cast of the whole value, and one after another, is still taken off.
    expect(column(dump, "state")).toMatchObject({
      notNull: true,
      default: { kind: "literal", value: "open", quoted: true },
    });
    expect(column(dump, "ratio")?.default).toMatchObject({ kind: "literal", value: "0.5" });
  });

  it("reads the words of a default's value as the value's, where the value still runs on", () => {
    // A default runs on through an operator, `IS`, `FROM` and a `CASE` to its
    // `END`: the `NOT NULL` and `NULL` there are the value's, and read as
    // the column's they made a column that allows null refuse it.
    const dump = read(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  has_user boolean DEFAULT CASE WHEN current_user IS NOT NULL THEN true ELSE NULL END,",
        "  same boolean DEFAULT 1 IS NOT DISTINCT FROM NULL,",
        "  sum integer DEFAULT 1 + NULL,",
        "  flag boolean DEFAULT CASE WHEN true THEN NULL END NOT NULL",
        ");",
      ].join("\n"),
    );

    expect(column(dump, "has_user")).toMatchObject({
      notNull: false,
      default: {
        kind: "expression",
        text: "CASE WHEN current_user IS NOT NULL THEN true ELSE NULL END",
      },
    });
    expect(column(dump, "same")).toMatchObject({
      notNull: false,
      default: { kind: "expression", text: "1 IS NOT DISTINCT FROM NULL" },
    });
    expect(column(dump, "sum")).toMatchObject({
      notNull: false,
      default: { kind: "expression", text: "1 + NULL" },
    });
    expect(column(dump, "flag")).toMatchObject({
      notNull: true,
      default: { kind: "expression", text: "CASE WHEN true THEN NULL END" },
    });
  });

  it("reads NOT NULL written apart from its column, as Postgres 18 lets it be", () => {
    const dump = read(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  a integer,",
        "  b integer,",
        "  c integer,",
        "  d integer,",
        "  NOT NULL a,",
        "  CONSTRAINT b_is_set NOT NULL b NO INHERIT",
        ");",
        // As pg_dump writes one that is not yet held of the rows there are.
        "ALTER TABLE ONLY t ADD CONSTRAINT c_is_set NOT NULL c NOT VALID;",
      ].join("\n"),
    );

    expect(dump.unread).toEqual([]);
    expect(table(dump, "t")?.columns.map((each) => [each.name, each.notNull])).toEqual([
      ["id", true],
      ["a", true],
      ["b", true],
      ["c", true],
      ["d", false],
    ]);
  });

  it("still says a column with no type is one it cannot read, whatever stands where the type would", () => {
    // `NOT` and `DEFAULT` are words Postgres reserves: no type is called
    // either, so neither is read as the type's name.
    ["x NOT NULL", "x DEFAULT 5", "x PRIMARY KEY"].forEach((written) => {
      expect(read(`CREATE TABLE t (id int, ${written});`)).toMatchObject({
        tables: [],
        unread: [
          {
            table: { schema: "public", name: "t" },
            why: expect.stringContaining("one of its columns"),
          },
        ],
      });
    });
  });

  it("leaves out a table that takes its columns from another, and says so", () => {
    const dump = read("CREATE TABLE t (LIKE other INCLUDING ALL, extra integer PRIMARY KEY);");

    expect(dump.tables).toEqual([]);
    expect(dump.unread).toEqual([
      { table: { schema: "public", name: "t" }, why: expect.stringContaining("LIKE") },
    ]);
  });
});

describe("a dump that is wrong on purpose", () => {
  it("says which table a statement it could not read was creating, and reads the rest", () => {
    const dump = read(
      [
        "CREATE TABLE good (id int PRIMARY KEY);",
        "CREATE TABLE broken (id int PRIMARY KEY, (((;",
        "CREATE TABLE after (id int PRIMARY KEY);",
      ].join("\n"),
    );

    // The parenthesis never closes, so the rest of the file is that statement.
    expect(dump.tables.map((each) => each.name.name)).toEqual(["good"]);
    expect(dump.unread).toEqual([
      { table: { schema: "public", name: "broken" }, why: "its list of columns does not close" },
    ]);
  });

  it("reads a statement with no name, no columns or no end as one it could not read, and never fails", () => {
    const inputs = [
      "CREATE TABLE;",
      "CREATE TABLE (x int);",
      "CREATE TABLE t;",
      "CREATE TABLE t (x);",
      "CREATE TABLE t (x int",
      "ALTER TABLE;",
      "ALTER TABLE ONLY t ADD CONSTRAINT;",
      "ALTER TABLE ONLY t ADD CONSTRAINT k PRIMARY KEY;",
      "ALTER TABLE ONLY t ADD CONSTRAINT k FOREIGN KEY (a) REFERENCES;",
      "COMMENT ON COLUMN IS 'x';",
      "CREATE TYPE e AS ENUM ('a', 1);",
      "CREATE DOMAIN;",
      "ALTER SEQUENCE s OWNED BY;",
      `CREATE TABLE "a\u001b]0;title\u0007" (id int PRIMARY KEY);`,
      "\u0000\u0001\u0002;;;'",
    ];

    inputs.forEach((input) => {
      expect(() => read(input)).not.toThrow();
    });
    expect(read("CREATE TABLE t (x);").unread).toEqual([
      {
        table: { schema: "public", name: "t" },
        why: expect.stringContaining("one of its columns"),
      },
    ]);
    expect(read("ALTER TABLE ONLY t ADD CONSTRAINT k PRIMARY KEY;").unread).toEqual([
      { table: { schema: "public", name: "t" }, why: expect.stringContaining("primary key") },
    ]);
  });
});
