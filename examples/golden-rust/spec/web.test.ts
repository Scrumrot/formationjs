import { afterAll, describe, expect, it } from "vitest";

import {
  createMemoryOrderRepository,
  createOrderRoutes,
  orderExample,
} from "../../golden-api/src/generated/orders";
import {
  createMemoryProductRepository,
  createProductRoutes,
  productExample,
} from "../../golden-api/src/generated/products";
import type { OrderBody } from "../web/orders";
import { createOrderClient } from "../web/orders";
import type { ProductBody } from "../web/products";
import { createProductClient } from "../web/products";
import type { Ask } from "./serving";
import { DATABASE_URL, dropSchemas, inHono, inMemory, inPostgres, isBuilt } from "./serving";

// The web side of a Rust module, put in front of the Rust service it was
// generated beside: the client under `web/`, which is what a browser would be
// sent, calling the binary `cargo build` made, over HTTP.
//
// The agreement spec asks the Rust routes several thousand things and reads
// the answers itself, as statuses and JSON. This asks far fewer, and reads
// none of them itself: every request is one the generated client wrote, and
// every answer is what the client made of the reply. So what is checked is
// the pair. A client that put a range's end in the query under a name the
// Rust reader does not know, or took a 409 for something unexpected, or could
// not find the issues in a 422's body, fails here and nowhere else.
//
// A record is taken through its whole life, twice over: a resource whose key
// the client names, where creating the same record again is a conflict, and
// one whose key the server mints, where it is a second record. Each life is
// then lived again in front of the TypeScript routes generated from the same
// schema, in process, by the same client, and the two are held to be the same
// life: the client cannot tell which language answered it.
//
// The examples are the golden API's, typed by its own model. That they are
// accepted here as the bodies this client sends is the compiler agreeing that
// the two folders declare one type.

/** A few milliseconds, so that the record made second is the later one on any clock. */
const aMoment = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 4));

/** What a client's method resolved to, as much of it as every reply has. */
type Reply = Readonly<{
  kind: string;
  record?: Readonly<Record<string, unknown>>;
  page?: Readonly<{ items: readonly Readonly<Record<string, unknown>>[]; total: number }>;
  issues?: readonly Readonly<{ path: string; message: string }>[];
}>;

/** One thing asked through the client, by a name to read a failure by, and what came of it. */
type Step = readonly [asked: string, reply: Reply];

/**
 * A reply as what a caller would act on: which outcome it was, and of what is
 * in it, the keys. The rest of each record is compared against the TypeScript
 * service's, below, and not spelled out twice.
 */
const outcome =
  (key: string) =>
  ([asked, reply]: Step): readonly [string, unknown] => [
    asked,
    {
      kind: reply.kind,
      ...(reply.record === undefined ? {} : { key: reply.record[key] }),
      ...(reply.page === undefined
        ? {}
        : { keys: reply.page.items.map((item) => item[key]), total: reply.page.total }),
      ...(reply.issues === undefined ? {} : { issues: reply.issues }),
    },
  ];

/**
 * A life with what each server made up for itself taken out, so that two of
 * them can be compared: the moments it stamped, which are its own clock's,
 * and the version it says a record is, which is its own tag. That each said
 * one is still compared: a reply with no version has nothing here to replace.
 * Through JSON, which is also how every one of these values arrived.
 */
const without = (made: readonly string[], steps: readonly Step[]): unknown =>
  JSON.parse(
    JSON.stringify(steps, (name, value: unknown) =>
      made.includes(name) ? "(made by the server)" : value,
    ),
  );

/** A life with each key a server minted replaced by the order it was minted in. */
const named = (keys: readonly string[], steps: readonly Step[]): readonly Step[] =>
  JSON.parse(
    keys.reduce(
      (text, key, at) => text.replaceAll(JSON.stringify(key), JSON.stringify(`(record ${at + 1})`)),
      JSON.stringify(steps),
    ),
  ) as readonly Step[];

/**
 * A product's life. Its key is its SKU, which the client names, so a second
 * create of the same body is refused.
 *
 * Three records, made in an order that is not the order of their keys, so
 * that a list in no order asked for (oldest first) and a list sorted by key
 * are two different lists.
 */
const productLife = async (ask: Ask): Promise<readonly Step[]> => {
  const client = createProductClient({ url: "/products", fetch: ask });
  const first = productExample.create;
  // No stock, which the schema gives a default, and no day of release.
  const second: ProductBody = {
    sku: "ZZ-9",
    name: "second",
    price: 0.5,
    status: "draft",
    tags: [],
  };
  const third: ProductBody = {
    sku: "MID-5",
    name: "third",
    price: 10,
    stock: 7,
    status: "draft",
    tags: ["a"],
    releasedOn: null,
  };
  const bySku = { by: "sku" } as const;
  const created: readonly Step[] = [
    ["create", await client.create(first)],
    ["create the same again", await client.create(first)],
  ];

  await aMoment();

  const another: Step = ["create a second", await client.create(second)];

  await aMoment();

  return [
    ...created,
    another,
    ["create a third", await client.create(third)],
    ["list", await client.list()],
    ["list, narrowed to a status", await client.list({ filter: { status: "draft" }, sort: bySku })],
    // Both ends are in the range: the record that costs exactly 10 is listed.
    [
      "list, narrowed to a range of prices",
      await client.list({ filter: { "price.from": 1, "price.to": 10 }, sort: bySku }),
    ],
    // A record with no day of release is in no range of days.
    [
      "list, narrowed to a range of days",
      await client.list({ filter: { "releasedOn.from": "2030-01-01" }, sort: bySku }),
    ],
    [
      "list, by price, largest first",
      await client.list({ sort: { by: "price", descending: true } }),
    ],
    ["list, one page of it", await client.list({ limit: 1, offset: 1, sort: bySku })],
    ["read", await client.read(first.sku)],
    ["replace", await client.update(first.sku, productExample.replace)],
    ["read what was replaced", await client.read(first.sku)],
    ["revise", await client.revise(first.sku, { name: "a third name" })],
    ["remove", await client.remove(first.sku)],
    ["read what was removed", await client.read(first.sku)],
    ["remove it again", await client.remove(first.sku)],
    ["replace what was never there", await client.update("NOWHERE", productExample.replace)],
    [
      "create, with a body the schema refuses",
      await client.create({ ...first, name: "", price: -1 }),
    ],
    [
      "list, narrowed to what is not a day",
      await client.list({ filter: { "releasedOn.from": "next week" } }),
    ],
    ["list, at the end of it all", await client.list({ sort: bySku })],
  ];
};

/**
 * An order's life. Its key is minted by the server, so the same body sent
 * twice is two orders, and the keys are whatever each server made: they are
 * replaced here by the order they were made in.
 */
const orderLife = async (ask: Ask): Promise<readonly Step[]> => {
  const client = createOrderClient({ url: "/orders", fetch: ask });
  const body = orderExample.create;
  const refused: OrderBody = {
    ...body,
    customer: { ...body.customer, email: "nobody" },
    lines: [],
  };
  const first = await client.create(body);

  await aMoment();

  const second = await client.create(body);
  const keyOf = (reply: typeof first): string => (reply.kind === "created" ? reply.record.id : "");
  const [one, two] = [keyOf(first), keyOf(second)];
  const byPlaced = { by: "placedAt" } as const;
  const steps: readonly Step[] = [
    ["create", first],
    ["create the same again", second],
    // The example's other body, which is in another currency and placed later.
    ["replace", await client.update(one, orderExample.replace)],
    // Every list of the two is asked for in an order, and only once they
    // differ in what it is by. An order says nothing of when it was made, so
    // its list's own order is the order of its keys, and these keys are
    // whatever each server made up: which of two comes first is a coin's
    // toss, and a spec that named one would fail on half its runs.
    ["list, by when it was placed", await client.list({ sort: byPlaced })],
    ["list, narrowed to a currency", await client.list({ filter: { currency: "GBP" } })],
    [
      "list, narrowed to a range of instants",
      await client.list({ filter: { "placedAt.to": "2030-12-31T23:59:59.999Z" } }),
    ],
    [
      "list, by when it was placed, latest first",
      await client.list({ sort: { ...byPlaced, descending: true } }),
    ],
    ["list, one page of it", await client.list({ limit: 1, offset: 1, sort: byPlaced })],
    ["read", await client.read(one)],
    ["remove", await client.remove(one)],
    ["read what was removed", await client.read(one)],
    ["read the other", await client.read(two)],
    ["create, with a body the schema refuses", await client.create(refused)],
    ["list, at the end of it all", await client.list()],
  ];

  return named([one, two], steps);
};

const STORAGES = [inMemory, ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)])];

describe("the generated web client, in front of the Rust service", () => {
  it("is built: `cargo build` made the service this spec calls", () => {
    // Said as a failure and not as a skip, as the agreement spec says it: a
    // run that called nothing must not read as one in which every call went well.
    expect(isBuilt()).toBe(true);
  });

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  describe.each(STORAGES)("$name", (storage) => {
    it("takes a record whose key the client names through its whole life", async () => {
      const lived = await productLife(await storage.service());

      expect(lived.map(outcome("sku"))).toEqual([
        ["create", { kind: "created", key: "ABC" }],
        ["create the same again", { kind: "conflict" }],
        ["create a second", { kind: "created", key: "ZZ-9" }],
        ["create a third", { kind: "created", key: "MID-5" }],
        // In no order asked for: the oldest first.
        ["list", { kind: "ok", keys: ["ABC", "ZZ-9", "MID-5"], total: 3 }],
        ["list, narrowed to a status", { kind: "ok", keys: ["MID-5", "ZZ-9"], total: 2 }],
        ["list, narrowed to a range of prices", { kind: "ok", keys: ["ABC", "MID-5"], total: 2 }],
        ["list, narrowed to a range of days", { kind: "ok", keys: ["ABC"], total: 1 }],
        ["list, by price, largest first", { kind: "ok", keys: ["MID-5", "ABC", "ZZ-9"], total: 3 }],
        // The one record of the page, and the count of all it was taken from.
        ["list, one page of it", { kind: "ok", keys: ["MID-5"], total: 3 }],
        ["read", { kind: "found", key: "ABC" }],
        ["replace", { kind: "replaced", key: "ABC" }],
        ["read what was replaced", { kind: "found", key: "ABC" }],
        ["revise", { kind: "revised", key: "ABC" }],
        ["remove", { kind: "removed" }],
        ["read what was removed", { kind: "not_found" }],
        ["remove it again", { kind: "not_found" }],
        ["replace what was never there", { kind: "not_found" }],
        // The issues, typed and in the schema's own words, each at the path a
        // form's field is bound by: what a form shows beside the field.
        [
          "create, with a body the schema refuses",
          {
            kind: "invalid",
            issues: [
              { path: "name", message: "Required" },
              { path: "price", message: "Must be at least 0" },
            ],
          },
        ],
        // And a list's own, by the name of the parameter.
        [
          "list, narrowed to what is not a day",
          {
            kind: "invalid",
            issues: [{ path: "releasedOn.from", message: "Must be a day, as YYYY-MM-DD" }],
          },
        ],
        ["list, at the end of it all", { kind: "ok", keys: ["MID-5", "ZZ-9"], total: 2 }],
      ]);
    });

    it("hands back what was stored, as the client's types say it is", async () => {
      const lived = await productLife(await storage.service());
      const replies = Object.fromEntries(lived);

      // What was sent, the default the schema gives the stock that was left
      // out, and the two moments the server stamps, as the text JSON has for one.
      expect(replies["create a second"]?.record).toEqual({
        sku: "ZZ-9",
        name: "second",
        price: 0.5,
        stock: 0,
        status: "draft",
        tags: [],
        createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
        updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
      });
      expect(replies["read what was replaced"]?.record).toMatchObject(productExample.replace);
      expect(replies["revise"]?.record).toMatchObject({
        ...productExample.replace,
        name: "a third name",
      });
    });

    it("lives that life as it does in front of the TypeScript routes for the same schema", async () => {
      const made = ["createdAt", "updatedAt", "version"];
      const rust = await productLife(await storage.service());
      const typescript = await productLife(
        inHono("/products", createProductRoutes(createMemoryProductRepository())),
      );

      expect(without(made, rust)).toEqual(without(made, typescript));
    });

    it("takes a record whose key the server mints through its whole life", async () => {
      const lived = await orderLife(await storage.service());

      expect(lived.map(outcome("id"))).toEqual([
        ["create", { kind: "created", key: "(record 1)" }],
        // No conflict: the server names each record, so this is another.
        ["create the same again", { kind: "created", key: "(record 2)" }],
        ["replace", { kind: "replaced", key: "(record 1)" }],
        [
          "list, by when it was placed",
          { kind: "ok", keys: ["(record 2)", "(record 1)"], total: 2 },
        ],
        ["list, narrowed to a currency", { kind: "ok", keys: ["(record 1)"], total: 1 }],
        ["list, narrowed to a range of instants", { kind: "ok", keys: ["(record 2)"], total: 1 }],
        [
          "list, by when it was placed, latest first",
          { kind: "ok", keys: ["(record 1)", "(record 2)"], total: 2 },
        ],
        ["list, one page of it", { kind: "ok", keys: ["(record 1)"], total: 2 }],
        ["read", { kind: "found", key: "(record 1)" }],
        ["remove", { kind: "removed" }],
        ["read what was removed", { kind: "not_found" }],
        ["read the other", { kind: "found", key: "(record 2)" }],
        // A path with a dot in it: the field of an object inside the record.
        [
          "create, with a body the schema refuses",
          {
            kind: "invalid",
            issues: [
              { path: "customer.email", message: "Enter a valid email address" },
              { path: "lines", message: "Add at least 1 item" },
            ],
          },
        ],
        ["list, at the end of it all", { kind: "ok", keys: ["(record 2)"], total: 1 }],
      ]);
    });

    it("and lives that one as it does in front of the TypeScript routes too", async () => {
      const rust = await orderLife(await storage.service());
      const typescript = await orderLife(
        inHono("/orders", createOrderRoutes(createMemoryOrderRepository())),
      );

      // The keys are named by the order they were made in, and an order holds
      // nothing else of the server's. Which version each says a record is, is
      // its own to say.
      expect(without(["version"], rust)).toEqual(without(["version"], typescript));
    });
  });
});
