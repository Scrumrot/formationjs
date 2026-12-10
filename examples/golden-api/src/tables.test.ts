import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";

import { createBookRoutes, createMemoryBookRepository } from "./generated/books";
import { createDeviceRoutes, createMemoryDeviceRepository } from "./generated/devices";
import { createMeetingRoutes, createMemoryMeetingRepository } from "./generated/meetings";
import { createMemoryOrderRepository, createOrderRoutes } from "./generated/orders";
import { createMemoryProductRepository, createProductRoutes } from "./generated/products";
import { createMemoryTicketRepository, createTicketRoutes } from "./generated/tickets";

// The generated tables, created in a real Postgres (PGlite: the engine itself,
// compiled to run in this process). Parsing the SQL would prove it is SQL;
// running it proves the defaults mint, the checks reject, and (the point of
// generating both from one schema) that a record the API accepted is a row
// the table accepts.

const database = new PGlite();

const tableSql = (folder: string): Promise<string> =>
  readFile(new URL(`./generated/${folder}/table.sql`, import.meta.url), "utf8");

beforeAll(async () => {
  const tables = await Promise.all(
    ["orders", "products", "books", "tickets", "meetings", "devices", "seats", "tags"].map(
      tableSql,
    ),
  );

  await tables.reduce<Promise<void>>(async (previous, sql) => {
    await previous;
    await database.exec(sql);
  }, Promise.resolve());
});

type ColumnInfo = Readonly<{ column_name: string; data_type: string }>;

const snake = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/**
 * Inserts a record as the API returned it: each property into the column named
 * after it, nested values as jsonb. What a repository for this table will do,
 * written out by hand here so the test does not depend on one existing yet.
 */
const insert = async (table: string, record: Readonly<Record<string, unknown>>): Promise<void> => {
  const columns = (
    await database.query<ColumnInfo>(
      "select column_name, data_type from information_schema.columns where table_name = $1",
      [table],
    )
  ).rows;
  const entries = Object.entries(record).map(([field, value]) => {
    const column = columns.find((candidate) => candidate.column_name === snake(field));

    if (column === undefined) throw new Error(`table "${table}" has no column for "${field}"`);

    return {
      name: column.column_name,
      value: column.data_type === "jsonb" ? JSON.stringify(value) : value,
    };
  });

  await database.query(
    `insert into "${table}" (${entries.map((entry) => `"${entry.name}"`).join(", ")}) values (${entries
      .map((_, index) => `$${index + 1}`)
      .join(", ")})`,
    entries.map((entry) => entry.value),
  );
};

/** Whether a statement is refused, and by which constraint when it says. */
const refusal = async (sql: string): Promise<string | undefined> =>
  database
    .query(sql)
    .then(() => undefined)
    .catch((cause: unknown) => (cause instanceof Error ? cause.message : String(cause)));

const created = async (
  app: Hono,
  path: string,
  body: unknown,
): Promise<Record<string, unknown>> => {
  const response = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  expect(response.status).toBe(201);
  return (await response.json()) as Record<string, unknown>;
};

describe("a record the API accepted is a row the table accepts", () => {
  it("orders: nested values and a minted key", async () => {
    const app = new Hono().route("/orders", createOrderRoutes(createMemoryOrderRepository()));
    const order = await created(app, "/orders", {
      customer: { name: "Ada Lovelace", email: "ada@example.com" },
      currency: "GBP",
      priority: 2,
      placedAt: "2026-11-27T10:00:00Z",
      deliverBy: null,
      express: true,
      discount: 12.5,
      lines: [{ sku: "ABC-1", quantity: 2 }],
      metadata: { channel: "web" },
    });

    await insert("orders", order);

    const stored = await database.query<{
      id: string;
      customer: { name: string };
      lines: unknown[];
    }>(`select "id", "customer", "lines" from "orders" where "id" = $1`, [order["id"]]);

    expect(stored.rows[0]?.customer.name).toBe("Ada Lovelace");
    expect(stored.rows[0]?.lines).toHaveLength(1);
  });

  it("products: a client key, a text array and stamped timestamps", async () => {
    const app = new Hono().route("/products", createProductRoutes(createMemoryProductRepository()));
    const product = await created(app, "/products", {
      sku: "ABC-1",
      name: "Widget",
      price: 9.5,
      status: "live",
      tags: ["new", "sale"],
      releasedOn: "2026-12-01",
    });

    await insert("products", product);

    const stored = await database.query<{ tags: string[]; stock: number }>(
      `select "tags", "stock" from "products" where "sku" = 'ABC-1'`,
    );

    expect(stored.rows[0]?.tags).toEqual(["new", "sale"]);
  });

  it("books: a key only the database may number", async () => {
    const app = new Hono().route("/books", createBookRoutes(createMemoryBookRepository()));
    const { id, ...book } = await created(app, "/books", {
      title: "Dune",
      isbn: "9780441172719",
      pages: 612,
      shelf: { aisle: "SF", position: 3 },
    });

    // The in-memory repository numbered this record itself. The table does its
    // own numbering and refuses a key it did not mint, so that two minters can
    // never hand out the same number.
    expect(
      await refusal(`insert into "books" ("id", "title", "isbn") values (${String(id)}, 'x', '1')`),
    ).toContain("non-DEFAULT value");
    await insert("books", book);
  });

  it("tickets: an authored schema's record", async () => {
    const app = new Hono().route(
      "/tickets",
      createTicketRoutes(createMemoryTicketRepository({ managed: () => ({ status: "open" }) })),
    );

    await insert(
      "tickets",
      await created(app, "/tickets", {
        subject: "Login loops",
        priority: "urgent",
        email: "sam@example.com",
      }),
    );
  });

  it("meetings: dates held as Date objects, and fields the validator filled in", async () => {
    const app = new Hono().route("/meetings", createMeetingRoutes(createMemoryMeetingRepository()));
    const meeting = await created(app, "/meetings", {
      title: "Standup",
      startsAt: "2026-11-27T22:30:00Z",
    });

    // The body left `online`, `room` and `status` out. The record has all
    // three, so the row does too, in columns that are `not null` for the two
    // that are never null.
    await insert("meetings", meeting);

    const stored = await database.query<{ starts_at: Date; room: string | null }>(
      `select "starts_at", "room" from "meetings" where "id" = $1`,
      [meeting["id"]],
    );

    // The instant, not its day.
    expect(stored.rows[0]?.starts_at.toISOString()).toBe("2026-11-27T22:30:00.000Z");
    expect(stored.rows[0]?.room).toBeNull();
  });

  it("devices: an enum value past 32 bits, and null where a field takes anything", async () => {
    const app = new Hono().route("/devices", createDeviceRoutes(createMemoryDeviceRepository()));
    const device = await created(app, "/devices", {
      id: "0f285604-1739-4711-a2a2-fbaad5e66e80",
      name: "Barn sensor",
      // Any JSON at all is a reading, and null is JSON.
      reading: null,
      frequency: 2_400_000_000,
    });

    // The body left `interval` and `pairedWith` out, and the record has
    // neither: their defaults break their own rules, so nothing applied them.
    expect(Object.keys(device).sort()).toEqual(["frequency", "id", "name", "reading"]);
    await insert("devices", device);

    const stored = await database.query<{ frequency: string; is_json_null: boolean }>(
      `select "frequency", "reading" = 'null'::jsonb as "is_json_null" from "devices" where "id" = $1`,
      [device["id"]],
    );

    expect(Number(stored.rows[0]?.frequency)).toBe(2_400_000_000);
    // In a `not null` column: JSON's own null is a value, and is what is held.
    expect(stored.rows[0]?.is_json_null).toBe(true);
  });
});

describe("the table is correct on its own", () => {
  it("holds every Date as an instant, and requires what every record has", async () => {
    const columns = await database.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `select column_name, data_type, is_nullable, column_default from information_schema.columns
       where table_name = 'meetings' order by ordinal_position`,
    );
    const column = (name: string): readonly [string, string, string | null] | undefined =>
      columns.rows
        .filter((row) => row.column_name === name)
        .map((row) => [row.data_type, row.is_nullable, row.column_default] as const)[0];
    const instant = "timestamp with time zone";

    // A Zod Date is an instant whether it is coerced, plain or stamped. A
    // `date` column here would keep the day and drop the rest without a word.
    expect(column("starts_at")).toEqual([instant, "NO", null]);
    expect(column("ends_at")).toEqual([instant, "YES", null]);
    expect(column("remind_at")).toEqual([instant, "YES", null]);
    expect(column("created_at")).toEqual([instant, "NO", "now()"]);
    expect(column("updated_at")).toEqual([instant, "NO", "now()"]);
    // `.default()`: optional to send, in every record, so not null.
    expect(column("online")).toEqual(["boolean", "NO", "false"]);
    expect(column("status")).toEqual(["text", "NO", "'scheduled'::text"]);
    // `.nullable().default(null)`: null is the value it holds when blank.
    expect(column("room")).toEqual(["text", "YES", null]);
  });

  it("types a device's columns by the values its API accepts, and states no default it would refuse", async () => {
    const columns = await database.query<{
      column_name: string;
      data_type: string;
      column_default: string | null;
    }>(
      `select column_name, data_type, column_default from information_schema.columns
       where table_name = 'devices'`,
    );
    const column = (name: string): readonly [string, string | null] | undefined =>
      columns.rows
        .filter((row) => row.column_name === name)
        .map((row) => [row.data_type, row.column_default] as const)[0];

    // One option of the enum is past 32 bits, so `integer` would refuse it.
    expect(column("frequency")).toEqual(["bigint", null]);
    // `default 1` beside `check (interval >= 5)` refuses every row that takes it.
    expect(column("interval")).toEqual(["bigint", null]);
    // `uuid default ''` is not DDL at all: this table would not exist.
    expect(column("paired_with")).toEqual(["uuid", null]);
    expect(
      await refusal(
        `insert into "devices" ("id", "name", "reading") values ('a0000000-0000-4000-8000-000000000000', 'Raw row', 'null')`,
      ),
    ).toBeUndefined();
  });

  it("names a column after its own field: in any alphabet, and apart from one that folds onto it", async () => {
    const names = (
      await database.query<{ column_name: string }>(
        `select column_name from information_schema.columns
         where table_name = 'tags' order by ordinal_position`,
      )
    ).rows.map((row) => row.column_name);

    // `名前` used to be `field`, and `displayName` and `display_name` used to
    // be `display_name` and `display_name_2`, by the order they were listed in.
    expect(names).toEqual([
      "slug",
      "名前",
      expect.stringMatching(/^display_name_[0-9a-f]{8}$/),
      expect.stringMatching(/^display_name_[0-9a-f]{8}$/),
    ]);
    expect(new Set(names).size).toBe(4);
  });

  it("fills a meeting written past the API the way the API would have", async () => {
    await database.exec(
      `insert into "meetings" ("title", "starts_at") values ('Raw row', '2026-11-27T22:30:00Z')`,
    );

    const meeting = await database.query<{
      online: boolean;
      room: string | null;
      status: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `select "online", "room", "status", "created_at", "updated_at" from "meetings" where "title" = 'Raw row'`,
    );
    const row = meeting.rows[0];

    expect(row).toMatchObject({ online: false, room: null, status: "scheduled" });
    // Stamped with this moment, to the second, and both stamps with the same one.
    expect(Math.abs((row?.created_at.getTime() ?? 0) - Date.now())).toBeLessThan(5_000);
    expect(row?.updated_at).toEqual(row?.created_at);
  });

  it("mints a uuid key and stamps timestamps for a row written past the API", async () => {
    await database.exec(
      `insert into "products" ("sku", "name", "price", "status", "tags") values ('RAW-1', 'Raw', 1, 'draft', '{}')`,
    );
    await database.exec(
      `insert into "tickets" ("subject", "priority", "email", "status") values ('Raw row', 'low', 'a@b.co', 'open')`,
    );

    const product = await database.query<{ created_at: Date; stock: number }>(
      `select "created_at", "stock" from "products" where "sku" = 'RAW-1'`,
    );
    const ticket = await database.query<{ id: string }>(
      `select "id" from "tickets" where "subject" = 'Raw row'`,
    );

    expect(product.rows[0]?.created_at).toBeInstanceOf(Date);
    expect(product.rows[0]?.stock).toBe(0);
    expect(ticket.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("numbers books itself", async () => {
    await database.exec(`insert into "books" ("title", "isbn") values ('A', '1'), ('B', '2')`);

    const ids = await database.query<{ id: number }>(
      `select "id" from "books" where "title" in ('A', 'B') order by "id"`,
    );

    expect(ids.rows).toHaveLength(2);
    expect(Number(ids.rows[1]?.id) - Number(ids.rows[0]?.id)).toBe(1);
  });

  it("refuses what the schema refuses, where a table can check it", async () => {
    const order = (overrides: string): string =>
      `insert into "orders" ("customer", "currency", "placed_at", "express", "lines"${overrides}`;

    // An enum value outside the list.
    expect(
      await refusal(
        `insert into "orders" ("customer", "currency", "placed_at", "express", "lines") values ('{}', 'XXX', now(), false, '[{}]')`,
      ),
    ).toContain("check");
    // A list shorter than its minimum, counted inside the jsonb document.
    expect(await refusal(`${order(") values ('{}', 'USD', now(), false, '[]')")}`)).toContain(
      "check",
    );
    // A number at an exclusive bound.
    expect(
      await refusal(`${order(", \"discount\") values ('{}', 'USD', now(), false, '[{}]', 0)")}`),
    ).toContain("check");
    // A required column left out.
    expect(await refusal(`insert into "orders" ("currency") values ('USD')`)).toContain("null");
    // Text longer than its maximum, and a list longer than its maximum.
    expect(
      await refusal(
        `insert into "products" ("sku", "name", "price", "status", "tags") values ('AB', 'Short key', 1, 'draft', '{}')`,
      ),
    ).toContain("check");
    expect(
      await refusal(
        `insert into "products" ("sku", "name", "price", "status", "tags") values ('TAGS-1', 'Tagged', 1, 'draft', '{a,b,c,d,e,f}')`,
      ),
    ).toContain("check");
    // The same key twice.
    expect(
      await refusal(
        `insert into "products" ("sku", "name", "price", "status", "tags") values ('RAW-1', 'Again', 1, 'draft', '{}')`,
      ),
    ).toContain("duplicate");
  });
});
