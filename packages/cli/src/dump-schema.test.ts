import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Diagnostic } from "@formationjs/core";
import type { TableDefinition } from "@formationjs/db-postgres";
import { tableDefinition } from "@formationjs/db-postgres";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { Resource } from "@formationjs/resource";
import { resourceFromForm, targetFromForm } from "@formationjs/resource";
import type { SchemaLibraryId } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import type { SchemaHeld } from "./dump-check.js";
import { heldToFormation } from "./dump-check.js";
import { readDump } from "./dump-read.js";
import { MOST_TABLES, schemasFrom } from "./dump-schema.js";
import { statementsOf } from "./dump-tokens.js";
import { ingestSchema } from "./ingest.js";

// Schemas from a dump of a database that exists.
//
// The fixtures are real pg_dump output, made by Postgres 18.7's pg_dump
// from a database of its own each, and committed as it printed them:
//
//   golden.sql    formation's own tables: every examples/golden-api
//                 src/generated/*/table.sql, loaded into one database
//   handmade.sql  handmade.source.sql, a database written the way a person's
//                 is written and not the way formation writes one
//   uniques.sql   uniques.source.sql, every way Postgres states that no two
//                 rows share a value: dump-uniques.test.ts reads it
//
// To make either again: create an empty database in a Postgres 18, load the
// SQL with psql, and run `pg_dump --schema-only -U postgres <database>`.
//
// The strongest test is the round trip. formation wrote the golden tables
// from the golden schemas; the dump of those tables is read back into
// schemas here; and formation's own table for each schema read back is held
// to the table it wrote in the first place, column by column. What a table
// cannot hold (a nested object, a list, a format, a pattern the table does
// not check) cannot come back from its dump, and each such fact is named.

const dumped = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./dumps/${name}`, import.meta.url)), "utf8");

const golden = (path: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/${path}`, import.meta.url));

type Run = Readonly<{ schemas: readonly SchemaHeld[]; diagnostics: readonly Diagnostic[] }>;

const fromDump = (text: string, only: readonly string[] = []): Run => {
  const read = schemasFrom(readDump(statementsOf(text)), { only });
  const held = heldToFormation(read.schemas);

  return { schemas: held.schemas, diagnostics: [...read.diagnostics, ...held.diagnostics] };
};

/** Each diagnostic as its code and what it is about: a run's account of itself, in short. */
const said = (run: Run): readonly string[] =>
  run.diagnostics.map((diagnostic) => `${diagnostic.code} ${(diagnostic.path ?? []).join(".")}`);

/** Every schema of a run as resources, read as a project of all of them reads them. */
const resourcesOf = (schemas: readonly SchemaHeld[]): ReadonlyMap<string, Resource> => {
  const forms = schemas.map((schema) => {
    const form = fromJsonSchema(schema.document, {
      record: true,
      ...(schema.name === undefined ? {} : { name: schema.name }),
    });

    if (form.kind !== "ok") throw new Error(JSON.stringify(form.diagnostics));

    return { schema, form: form.value };
  });
  const options = (schema: SchemaHeld) => ({
    key: schema.key,
    ...(schema.plural === undefined ? {} : { plural: schema.plural }),
  });
  const others = forms.flatMap(({ schema, form }) => targetFromForm(form, options(schema)));

  return new Map(
    forms.map(({ schema, form }) => {
      const resource = resourceFromForm(form, { ...options(schema), others });

      if (resource.kind !== "ok") throw new Error(JSON.stringify(resource.diagnostics));

      return [schema.tableName, resource.value] as const;
    }),
  );
};

// ---- The round trip -----------------------------------------------------------------

/** The golden project's resources, as its formation.config.json lists them. */
const GOLDEN: readonly Readonly<{
  table: string;
  schema: string;
  library: SchemaLibraryId;
  select?: string;
  key?: string;
}>[] = [
  { table: "orders", schema: "../golden/schemas/order.json", library: "json-schema" },
  { table: "products", schema: "schemas/product.json", library: "json-schema", key: "sku" },
  { table: "books", schema: "schemas/library.yaml", library: "openapi", select: "Book" },
  { table: "tickets", schema: "schemas/ticket.ts", library: "zod" },
  { table: "meetings", schema: "schemas/meeting.ts", library: "zod" },
  { table: "devices", schema: "schemas/device.json", library: "json-schema" },
  { table: "seats", schema: "schemas/seat.json", library: "json-schema", key: "number" },
  { table: "tags", schema: "schemas/tag.json", library: "json-schema", key: "slug" },
  { table: "categories", schema: "schemas/category.ts", library: "zod" },
  { table: "customers", schema: "schemas/customer.ts", library: "zod" },
];

/**
 * The columns that cannot come back, each for the one reason: its type is
 * jsonb (a nested object, a list of them, or anything at all) or an array,
 * and a schema read from a dump states no shape a dump does not.
 */
const NOT_BACK: Readonly<Record<string, readonly string[]>> = {
  books: ["shelf"],
  categories: ["children"],
  customers: ["billing", "shipping"],
  devices: ["reading"],
  orders: ["customer", "lines", "metadata"],
  products: ["tags"],
};

const goldenResource = async (entry: (typeof GOLDEN)[number]): Promise<Resource> => {
  const ingested = await ingestSchema({
    schemaPath: golden(entry.schema),
    schemaLibrary: entry.library,
    ...(entry.select === undefined ? {} : { select: entry.select }),
  });

  if (ingested.kind !== "ok") throw new Error(JSON.stringify(ingested.diagnostics));

  const resource = resourceFromForm(ingested.value.form, {
    ...(entry.key === undefined ? {} : { key: entry.key }),
  });

  if (resource.kind !== "ok") throw new Error(JSON.stringify(resource.diagnostics));

  return resource.value;
};

const without = (table: TableDefinition, columns: readonly string[]): TableDefinition => ({
  ...table,
  columns: table.columns.filter((column) => !columns.includes(column.name)),
});

describe("the round trip: formation's tables, dumped, read back", () => {
  const run = fromDump(dumped("golden.sql"));
  const ours = resourcesOf(run.schemas);

  it("writes a schema for every table, and none that formation would refuse", () => {
    expect([...ours.keys()].sort()).toEqual(GOLDEN.map((entry) => entry.table).sort());
    expect(run.diagnostics.filter((each) => each.code === "dump/not-accepted")).toEqual([]);
    expect(run.diagnostics.filter((each) => each.severity === "error")).toEqual([]);
  });

  it("gives back the table formation wrote, column for column, but for what a table cannot say", async () => {
    const tables = await Promise.all(
      GOLDEN.map(async (entry) => ({
        table: entry.table,
        written: without(tableDefinition(await goldenResource(entry)), NOT_BACK[entry.table] ?? []),
        read: ours.get(entry.table),
      })),
    );

    tables.forEach(({ table, written, read }) => {
      expect(read, table).toBeDefined();
      // Types, NOT NULL, defaults, the key and how it is minted, every
      // check by name and expression, and the table's and columns' names.
      expect(read === undefined ? undefined : tableDefinition(read), table).toEqual(written);
    });
  });

  it("says why each column that does not come back is left out, and nothing else is", () => {
    const left = run.diagnostics
      .filter((each) => each.code === "dump/column-left-out")
      .map((each) => (each.path ?? []).join("."));

    expect([...left].sort()).toEqual(
      Object.entries(NOT_BACK)
        .flatMap(([table, columns]) => columns.map((column) => `${table}.${column}`))
        .sort(),
    );
  });

  it("gives back each key as the golden project's config chose it, and says which need --key", async () => {
    const keys = await Promise.all(
      GOLDEN.map(async (entry) => {
        const written = (await goldenResource(entry)).key;
        const read = ours.get(entry.table)?.key;

        return [
          entry.table,
          written.name,
          written.type,
          written.mintedBy,
          read?.name,
          read?.type,
          read?.mintedBy,
        ];
      }),
    );

    keys.forEach(([table, ...key]) => {
      expect(key.slice(3), String(table)).toEqual(key.slice(0, 3));
    });
    expect(said(run).filter((line) => line.startsWith("dump/key-named"))).toEqual([
      "dump/key-named products",
      "dump/key-named seats",
      "dump/key-named tags",
    ]);
  });

  it("does not give back what no column says: these are lost, by name", async () => {
    const field = async (table: string, name: string) => {
      const entry = GOLDEN.find((each) => each.table === table);
      const written = entry === undefined ? undefined : await goldenResource(entry);

      return {
        written: written?.fields.find((each) => each.path[0] === name),
        read: ours.get(table)?.fields.find((each) => each.path[0] === name),
      };
    };
    const ticketEmail = await field("tickets", "email");
    const isbn = await field("books", "isbn");
    const sku = await field("products", "sku");
    const status = await field("tickets", "status");
    const discount = await field("orders", "discount");

    // A format: an email address is text to the table.
    expect(ticketEmail.written?.shape).toMatchObject({ kind: "string", format: "email" });
    expect(ticketEmail.read?.shape).toEqual({ kind: "string" });
    // A pattern the table does not check (formation says so where it writes it).
    expect(isbn.written?.shape).toMatchObject({ pattern: { value: "^[0-9]{13}$" } });
    expect(isbn.read?.shape).not.toHaveProperty("pattern");
    expect(sku.read?.shape).not.toHaveProperty("pattern");
    // A field only the server writes, that is not the key or a stamp.
    expect(status.written?.readOnly).toBe(true);
    expect(status.read?.readOnly).toBeUndefined();
    // A multiple of: the table does not check one.
    expect(discount.written?.shape).toMatchObject({ step: 0.5 });
    expect(discount.read?.shape).not.toHaveProperty("step");
    // A table's description: formation writes it as a SQL comment, which a
    // dump does not keep, and not as COMMENT ON, which it would.
    expect((await goldenResource(GOLDEN[0] as (typeof GOLDEN)[number])).description).toBeDefined();
    expect(ours.get("orders")?.description).toBeUndefined();
    // A key the server adds where the schema has none is a key the schema
    // states once it is read back from the table that holds it.
    expect((await goldenResource(GOLDEN[8] as (typeof GOLDEN)[number])).key.origin).toBe("added");
    expect(ours.get("categories")?.key.origin).toBe("declared");
  });

  it("asks what a type cannot say, and writes none of it", () => {
    expect(said(run).filter((line) => line.startsWith("dump/question-"))).toEqual([
      "dump/question-multiline orders.notes",
      "dump/question-multiline tickets.body",
      "dump/question-email tickets.email",
    ]);
    expect(run.schemas.find((schema) => schema.table === "tickets")?.document).toMatchObject({
      properties: { email: { type: "string" } },
    });
  });
});

// ---- A person's database ----------------------------------------------------------

describe("a database written the way a person writes one", () => {
  const run = fromDump(dumped("handmade.sql"));
  const schema = (table: string) => run.schemas.find((each) => each.table === table);

  it("writes the tables it can and leaves out each other one with the reason", () => {
    expect(run.schemas.map((each) => `${each.table} ${each.file}`)).toEqual([
      "inventory.bins bin.json",
      "../../escape escape.json",
      "Order Archive order-archive.json",
      "customers customer.json",
      "countries country.json",
      "employees employee.json",
      "orders order.json",
      "people people.json",
      "shipments shipment.json",
      "statuses status.json",
    ]);
    expect(said(run).filter((line) => line.startsWith("dump/table-left-out"))).toEqual([
      // No primary key; a partitioned table with none.
      "dump/table-left-out audit_log",
      "dump/table-left-out events",
      // A partition is its parent's.
      "dump/table-left-out events_2026",
      // A composite key.
      "dump/table-left-out order_lines",
      // An inherited table lists only the columns it adds.
      "dump/table-left-out vip_customers",
    ]);
  });

  it("writes what the dump states of each column, and nothing it does not", () => {
    expect(schema("orders")?.document).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "Order",
      type: "object",
      required: ["customerId", "state", "quantity", "priority"],
      properties: {
        // An identity: the database numbers it, and so does formation.
        id: { type: "integer", readOnly: true },
        customerId: { type: "integer", "x-formation-references": "Customer" },
        // An enum type, and its default.
        state: { type: "string", enum: ["open", "pending", "closed"], default: "open" },
        // `check (quantity > 0 and quantity <= 1000)`.
        quantity: { type: "integer", exclusiveMinimum: 0, maximum: 1000 },
        // `check (priority in (...))`, printed as `= ANY (ARRAY[...])`.
        priority: { type: "string", enum: ["low", "normal", "high"], default: "normal" },
        // `unique (customer_id, code)`, on the last of the two.
        code: {
          type: ["string", "null"],
          maxLength: 8,
          pattern: "^[A-Z]+$",
          "x-formation-unique": ["customerId"],
        },
        weight: { type: ["number", "null"], exclusiveMinimum: 0.5 },
        // NOT NULL, filled by the database with CURRENT_DATE: a client may
        // leave it out, and the default is said and not written.
        placedOn: { type: "string", format: "date" },
        shippedAt: { type: ["string", "null"], format: "date-time" },
        ratio: { type: ["number", "null"], minimum: 0, maximum: 1 },
        // `check (odd % 2 = 1)` is no rule a schema states.
        odd: { type: ["integer", "null"] },
      },
    });
  });

  it("keeps comments as descriptions, stamps as stamps, and a serial key as one the server numbers", () => {
    expect(schema("customers")?.document).toMatchObject({
      description: "Everyone who has ever ordered.",
      required: ["email", "fullName", "passwordHash", "isActive", "createdAt", "updatedAt"],
      properties: {
        id: { type: "integer", readOnly: true },
        fullName: {
          type: "string",
          minLength: 2,
          maxLength: 120,
          description: "As they wrote it, with no splitting into parts.",
        },
        isActive: { type: "boolean", default: true },
        credit: { type: ["number", "null"], minimum: 0 },
        createdAt: { type: "string", format: "date-time", readOnly: true },
        updatedAt: { type: "string", format: "date-time", readOnly: true },
      },
    });
    expect(Object.keys(schema("customers")?.document["properties"] ?? {})).not.toContain("tags");
  });

  it("points a foreign key at the resource it points at, its own included, and says what it cannot carry", () => {
    expect(schema("employees")?.document).toMatchObject({
      properties: { managerId: { "x-formation-references": "Employee" } },
    });
    expect(schema("shipments")?.document).toMatchObject({
      properties: {
        orderId: { "x-formation-references": "Order" },
        countryName: { type: ["string", "null"] },
      },
    });
    expect(said(run).filter((line) => /reference-dropped|delete-rule/.test(line))).toEqual([
      "dump/delete-rule employees.manager_id",
      "dump/delete-rule orders.customer_id",
      // It points at a column that is unique and not the key.
      "dump/reference-dropped shipments.country_name",
    ]);
  });

  it("carries a unique constraint and a unique index, and says the index that holds only some rows", () => {
    expect(schema("countries")?.document).toMatchObject({
      properties: { name: { "x-formation-unique": true } },
    });
    expect(schema("inventory.bins")?.document).toMatchObject({
      properties: { aisle: { "x-formation-unique": true } },
    });
    expect(said(run).filter((line) => line.includes("unique"))).toEqual([
      "dump/unique-partial orders",
      // A `text` column has no bound, and sync asks for one.
      "dump/unique-unbounded countries.name",
    ]);
  });

  it("says what formation would name otherwise, and what to pass where a flag puts it right", () => {
    expect(
      said(run).filter((line) => /key-named|plural-named|name-changed|name-kept/.test(line)),
    ).toEqual([
      "dump/key-named Order Archive",
      "dump/name-kept Order Archive.Id",
      "dump/name-kept Order Archive.Archived At",
      "dump/key-named countries",
      "dump/name-kept employees.Display Name",
      "dump/key-named statuses",
      "dump/name-changed ../../escape",
      "dump/name-changed Order Archive",
      "dump/name-changed Order Archive.Id",
      "dump/name-changed Order Archive.Archived At",
      "dump/name-changed employees.Display Name",
      "dump/name-changed employees.nickName",
      "dump/plural-named people",
    ]);
    expect(schema("people")?.plural).toBe("People");
    expect(schema("countries")?.key).toBe("code");
  });

  // A resource keeps the `Form` its name ends in, which a form does not, and
  // a `Schema` at the end of a title is left off both. Read by its title
  // alone, a table `form_schemas` was a second Form.
  it("names each of the tables that end in forms and schemas for what it is", () => {
    const run = fromDump(
      [
        "CREATE TABLE public.forms (id uuid DEFAULT gen_random_uuid() NOT NULL, name text NOT NULL);",
        "CREATE TABLE public.consent_forms (id uuid DEFAULT gen_random_uuid() NOT NULL, form_schema_id uuid NOT NULL);",
        "CREATE TABLE public.form_schemas (id uuid DEFAULT gen_random_uuid() NOT NULL, form_id uuid NOT NULL);",
        "CREATE TABLE public.signatures (id uuid DEFAULT gen_random_uuid() NOT NULL, consent_form_id uuid NOT NULL);",
        ...["forms", "consent_forms", "form_schemas", "signatures"].map(
          (table) =>
            `ALTER TABLE ONLY public.${table} ADD CONSTRAINT ${table}_pkey PRIMARY KEY (id);`,
        ),
        "ALTER TABLE ONLY public.consent_forms ADD CONSTRAINT c FOREIGN KEY (form_schema_id) REFERENCES public.form_schemas(id);",
        "ALTER TABLE ONLY public.form_schemas ADD CONSTRAINT f FOREIGN KEY (form_id) REFERENCES public.forms(id);",
        "ALTER TABLE ONLY public.signatures ADD CONSTRAINT s FOREIGN KEY (consent_form_id) REFERENCES public.consent_forms(id);",
      ].join("\n"),
    );

    expect(run.schemas.map(({ title, name, plural }) => [title, name, plural])).toEqual([
      ["Form", undefined, undefined],
      ["ConsentForm", undefined, undefined],
      ["FormSchema", "FormSchema", undefined],
      ["Signature", undefined, undefined],
    ]);
    expect(said(run).filter((line) => !line.startsWith("dump/server-filled"))).toEqual([
      "dump/resource-named form_schemas",
    ]);
    // Those are the tables formation makes, and where each foreign key goes.
    expect(
      [...resourcesOf(run.schemas)].map(([table, made]) => [
        table,
        tableDefinition(made).name,
        ...made.references.map((reference) => reference.to.name),
      ]),
    ).toEqual([
      ["forms", "forms"],
      ["consent_forms", "consent_forms", "FormSchema"],
      ["form_schemas", "form_schemas", "Form"],
      ["signatures", "signatures", "ConsentForm"],
    ]);
  });

  it("says what it could not carry over of a column, and asks what a name suggests", () => {
    expect(
      said(run).filter((line) =>
        /column-left-out|check-dropped|type-changed|default-dropped|pattern-dialect|question|reshaped/.test(
          line,
        ),
      ),
    ).toEqual([
      "dump/table-reshaped inventory.bins",
      "dump/column-left-out ../../escape.../name",
      "dump/check-dropped customers.email",
      "dump/question-email customers.email",
      "dump/question-phone customers.phone",
      "dump/question-url customers.website",
      "dump/question-secret customers.password_hash",
      "dump/question-multiline customers.notes",
      "dump/type-changed customers.signed_up_at",
      "dump/default-dropped customers.signed_up_at",
      "dump/type-changed customers.credit",
      "dump/column-left-out customers.tags",
      "dump/column-left-out customers.preferences",
      "dump/column-left-out customers.last_seen",
      "dump/check-dropped orders",
      "dump/pattern-dialect orders.code",
      "dump/default-dropped orders.placed_on",
      "dump/column-left-out orders.receipt",
    ]);
  });

  it("says every question below an error, with what to write if the answer is yes", () => {
    const questions = run.diagnostics.filter((each) => each.code.startsWith("dump/question-"));

    expect(questions.map((each) => each.severity)).toEqual(questions.map(() => "info"));
    expect(questions.find((each) => each.code === "dump/question-email")?.message).toContain(
      '"format": "email"',
    );
    expect(questions.find((each) => each.code === "dump/question-secret")?.message).toContain(
      '"format": "password"',
    );
  });

  it("writes only the tables asked for, and says a name that is no table's", () => {
    expect(
      fromDump(dumped("handmade.sql"), ["orders", "inventory.bins"]).schemas.map(
        (each) => each.table,
      ),
    ).toEqual(["inventory.bins", "orders"]);
    expect(said(fromDump(dumped("handmade.sql"), ["nope"]))).toContain("dump/table-unknown ");
  });

  it("drops a reference to a table this run does not write, and says so", () => {
    const run = fromDump(dumped("handmade.sql"), ["orders"]);

    expect(run.schemas[0]?.document).toMatchObject({
      properties: { customerId: { type: "integer" } },
    });
    expect(run.schemas[0]?.document["properties"]).not.toHaveProperty([
      "customerId",
      "x-formation-references",
    ]);
    expect(said(run)).toContain("dump/reference-dropped orders.customer_id");
  });
});

// ---- What is half understood --------------------------------------------------------

describe("what a statement only half says", () => {
  const properties = (run: Run, table = "t"): Readonly<Record<string, unknown>> =>
    (run.schemas.find((each) => each.table === table)?.document["properties"] ?? {}) as Readonly<
      Record<string, unknown>
    >;
  const required = (run: Run, table = "t"): unknown =>
    run.schemas.find((each) => each.table === table)?.document["required"];
  // A table called `t` is one formation would name otherwise, which is said
  // of every table here and is not what any of these is about.
  const about = (run: Run): readonly string[] =>
    said(run).filter((line) => !line.startsWith("dump/plural-named"));

  it("writes no rule from a check that is about more than one column and one value, and says each", () => {
    const run = fromDump(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  amount integer,",
        "  credit numeric,",
        "  price numeric,",
        "  is_free boolean,",
        "  qty integer,",
        "  status text,",
        "  CONSTRAINT nonneg CHECK ((((amount)::numeric + credit) >= (0)::numeric)),",
        "  CONSTRAINT price_or_free CHECK (price >= 10::numeric OR is_free),",
        "  CHECK (qty >= 0 AND status = 'open' OR status = 'cancelled')",
        ");",
      ].join("\n"),
    );

    expect(properties(run)).toMatchObject({
      amount: { type: ["integer", "null"] },
      price: { type: ["number", "null"] },
      qty: { type: ["integer", "null"] },
      status: { type: ["string", "null"] },
    });
    expect(JSON.stringify(properties(run))).not.toMatch(/minimum|enum/);
    expect(said(run).filter((line) => line.startsWith("dump/check-dropped"))).toEqual([
      "dump/check-dropped t",
      "dump/check-dropped t",
      "dump/check-dropped t",
    ]);
  });

  it("reads an escape string's escapes in a default and a check, and takes nothing from one it cannot read", () => {
    const run = fromDump(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  sep text NOT NULL DEFAULT E'\\x09',",
        "  code text CHECK (code ~ E'^\\x41+$'),",
        "  name text NOT NULL DEFAULT E'caf\\xe9',",
        "  tag text CHECK (tag ~ E'^\\xe9')",
        ");",
      ].join("\n"),
    );

    expect(properties(run)).toMatchObject({
      sep: { type: "string", default: "\t" },
      code: { type: ["string", "null"], pattern: "^A+$" },
      name: { type: "string" },
      tag: { type: ["string", "null"] },
    });
    expect(properties(run)["name"]).not.toHaveProperty("default");
    expect(properties(run)["tag"]).not.toHaveProperty("pattern");
    expect(said(run)).toEqual(
      expect.arrayContaining(["dump/default-dropped t.name", "dump/check-dropped t"]),
    );
  });

  it("leaves out a bound on whole numbers that a JavaScript number cannot hold exactly", () => {
    // 9007199254740993 is read as 9007199254740992, and a schema whose
    // maximum is that refuses the very value the table holds.
    const run = fromDump(
      [
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  balance bigint NOT NULL CHECK (balance <= '9007199254740993'::bigint),",
        "  debt bigint NOT NULL CHECK ((-9007199254740993)::bigint < debt),",
        "  fine bigint NOT NULL CHECK (fine <= '9007199254740991'::bigint)",
        ");",
      ].join("\n"),
    );

    expect(properties(run)).toMatchObject({
      balance: { type: "integer" },
      debt: { type: "integer" },
      fine: { type: "integer", maximum: 9007199254740991 },
    });
    expect(properties(run)["balance"]).not.toHaveProperty("maximum");
    expect(JSON.stringify(properties(run)["debt"])).not.toMatch(/inimum/);
    expect(said(run)).toEqual(
      expect.arrayContaining(["dump/check-dropped t.balance", "dump/check-dropped t.debt"]),
    );
  });

  it("writes no default from an expression that begins with a value, and says it is filled", () => {
    const run = fromDump(
      "CREATE TABLE t (id integer PRIMARY KEY, code text DEFAULT ('v1-'::text || (gen_random_uuid())::text));",
    );

    expect(properties(run)["code"]).toEqual({ type: ["string", "null"] });
    expect(said(run)).toContain("dump/default-dropped t.code");
    expect(run.diagnostics.find((each) => each.code === "dump/default-dropped")?.message).toContain(
      "('v1-'::text || (gen_random_uuid())::text)",
    );
  });

  it("keeps a column and its NOT NULL whatever words stand in its definition", () => {
    const run = fromDump(
      [
        "CREATE TABLE public.customers (id integer PRIMARY KEY);",
        "CREATE TABLE public.t (",
        "  id integer PRIMARY KEY,",
        "  exclude boolean NOT NULL,",
        "  customer_id integer REFERENCES public.customers(id) ON DELETE SET DEFAULT NOT NULL",
        ");",
        "CREATE TABLE public.files (id integer PRIMARY KEY, kind storage.file_kind NOT NULL, name text NOT NULL);",
      ].join("\n"),
    );

    expect(properties(run)).toEqual({
      id: { type: "integer" },
      exclude: { type: "boolean" },
      customerId: { type: "integer", "x-formation-references": "Customer" },
    });
    expect(required(run)).toEqual(["id", "exclude", "customerId"]);
    // The table is written; the column of a type the dump does not create
    // is left out of it, by name, as any such column is.
    expect(properties(run, "files")).toEqual({ id: { type: "integer" }, name: { type: "string" } });
    expect(said(run)).toContain("dump/column-left-out files.kind");
    expect(said(run).filter((line) => line.startsWith("dump/statement-unread"))).toEqual([]);
  });

  it("reads serial written by hand as pg_dump's own three statements are read", () => {
    const byHand = fromDump("CREATE TABLE t (id serial PRIMARY KEY, seq bigserial, n integer);");
    const dumped = fromDump(
      [
        "CREATE TABLE public.t (id integer NOT NULL, seq bigint NOT NULL, n integer);",
        "CREATE SEQUENCE public.t_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;",
        "ALTER SEQUENCE public.t_id_seq OWNED BY public.t.id;",
        "CREATE SEQUENCE public.t_seq_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;",
        "ALTER SEQUENCE public.t_seq_seq OWNED BY public.t.seq;",
        "ALTER TABLE ONLY public.t ALTER COLUMN id SET DEFAULT nextval('public.t_id_seq'::regclass);",
        "ALTER TABLE ONLY public.t ALTER COLUMN seq SET DEFAULT nextval('public.t_seq_seq'::regclass);",
        "ALTER TABLE ONLY public.t ADD CONSTRAINT t_pkey PRIMARY KEY (id);",
      ].join("\n"),
    );

    expect(properties(byHand)).toEqual({
      id: { type: "integer", readOnly: true },
      seq: { type: "integer" },
      n: { type: ["integer", "null"] },
    });
    // Neither is required: the database fills both where a row leaves them out.
    expect(required(byHand)).toBeUndefined();
    expect(about(byHand)).toEqual(["dump/server-filled t.id", "dump/default-dropped t.seq"]);
    expect(properties(dumped)).toEqual(properties(byHand));
    expect(required(dumped)).toEqual(required(byHand));
    expect(about(dumped)).toEqual(about(byHand));
  });

  it("writes no list of no values, and says the column that could hold none", () => {
    const run = fromDump(
      [
        "CREATE TYPE public.empty_e AS ENUM ();",
        "CREATE TYPE public.state AS ENUM ('open', 'closed');",
        "CREATE TABLE t (",
        "  id integer PRIMARY KEY,",
        "  e public.empty_e NOT NULL,",
        "  f public.empty_e,",
        "  state public.state CHECK (state = ANY (ARRAY['archived'::public.state])),",
        "  kind text CHECK (kind = ANY (ARRAY['a'::text, 'b'::text])) CHECK (kind = ANY (ARRAY['c'::text])),",
        "  size text CHECK (size = ANY (ARRAY['s'::text, 'm'::text])) CHECK (size = ANY (ARRAY['m'::text, 'l'::text]))",
        ");",
      ].join("\n"),
    );

    expect(properties(run)).toEqual({
      id: { type: "integer" },
      size: { type: ["string", "null"], enum: ["m", null] },
    });
    expect(required(run)).toEqual(["id"]);
    expect(JSON.stringify(run.schemas)).not.toContain('"enum":[]');
    expect(about(run)).toEqual([
      "dump/column-left-out t.e",
      "dump/column-left-out t.f",
      "dump/column-left-out t.state",
      "dump/column-left-out t.kind",
    ]);
    expect(run.diagnostics[0]?.message).toContain("an enum with no values");
    expect(run.diagnostics[3]?.message).toContain("no value is in every list");
  });
});

// ---- Hostile names ------------------------------------------------------------------

describe("a dump written to do harm", () => {
  it("reads a type named for what every object inherits as a type it does not know", () => {
    // The types are looked up by name in a plain object, and "valueOf" found
    // the function every object has: called, it threw, and "constructor"
    // wrote `"type": [null, "null"]`.
    const run = fromDump(
      [
        'CREATE TABLE public.items (id integer PRIMARY KEY, a "valueOf", b constructor, c "toString", d "__proto__", e "hasOwnProperty");',
      ].join("\n"),
    );

    expect(run.schemas.map((each) => Object.keys(each.document["properties"] ?? {}))).toEqual([
      ["id"],
    ]);
    expect(said(run)).toEqual(
      expect.arrayContaining(
        ["a", "b", "c", "d", "e"].map((name) => `dump/column-left-out items.${name}`),
      ),
    );
  });

  it("never makes a table's or a column's name a path, or keeps a character a terminal obeys", () => {
    const run = fromDump(
      [
        'CREATE TABLE public."../../../etc/passwd" (id uuid NOT NULL, "a\u001b[2Jb" text);',
        'ALTER TABLE ONLY public."../../../etc/passwd" ADD CONSTRAINT k PRIMARY KEY (id);',
        'CREATE TABLE public."\u001b]0;pwned\u0007" (id uuid NOT NULL);',
        'ALTER TABLE ONLY public."\u001b]0;pwned\u0007" ADD CONSTRAINT k2 PRIMARY KEY (id);',
        'CREATE TABLE public."C:\\\\Windows\\\\x" (id uuid NOT NULL);',
        'ALTER TABLE ONLY public."C:\\\\Windows\\\\x" ADD CONSTRAINT k3 PRIMARY KEY (id);',
      ].join("\n"),
    );

    // Its words, in kebab-case: never a separator, a dot or a drive.
    expect(run.schemas.map((each) => each.file)).toEqual(["etc-passwd.json", "c-windows-x.json"]);
    run.schemas.forEach((each) => expect(each.file).toMatch(/^[a-z0-9-]+\.json$/));
    // The escape in a column's name leaves the column out, and the table's
    // leaves the table out: formation refuses such names wherever it is given them.
    expect(said(run)).toContain("dump/column-left-out ../../../etc/passwd.a\u001b[2Jb");
    expect(said(run)).toContain("dump/table-left-out \u001b]0;pwned\u0007");
    expect(JSON.stringify(run.schemas.map((each) => each.document))).not.toContain("\u001b");
  });

  it("writes at most a bound of tables, and says how many it left out", () => {
    const tables = Array.from(
      { length: MOST_TABLES + 3 },
      (_, at) => `CREATE TABLE t${at} (id integer PRIMARY KEY);`,
    ).join("\n");
    const read = schemasFrom(readDump(statementsOf(tables)), { only: [] });

    expect(read.schemas).toHaveLength(MOST_TABLES);
    expect(read.diagnostics.filter((each) => each.code === "dump/too-many")).toHaveLength(1);
  });

  it("leaves the second of two tables that come to one schema out, rather than writing one over the other", () => {
    const run = fromDump(
      [
        "CREATE TABLE public.bins (id uuid PRIMARY KEY);",
        "CREATE TABLE inventory.bins (id uuid PRIMARY KEY);",
        "CREATE TABLE public.bin (id uuid PRIMARY KEY);",
      ].join("\n"),
    );

    expect(run.schemas.map((each) => each.table)).toEqual(["bins"]);
    expect(said(run)).toEqual(
      expect.arrayContaining(["dump/table-left-out inventory.bins", "dump/table-left-out bin"]),
    );
  });
});
