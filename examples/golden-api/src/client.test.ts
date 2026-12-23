import express from "express";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import { createTagRoutes as createExpressTagRoutes } from "./express/tags";
import {
  createMeetingClient,
  createMeetingRoutes,
  createMemoryMeetingRepository,
} from "./generated/meetings";
import type { OrderBody, OrderCreateReply } from "./generated/orders";
import {
  createMemoryOrderRepository,
  createOrderClient,
  createOrderRoutes,
} from "./generated/orders";
import type { ProductBody, ProductClient, ProductFilter, ProductSort } from "./generated/products";
import {
  createMemoryProductRepository,
  createProductClient,
  createProductRoutes,
} from "./generated/products";
import { createMemoryTagRepository, createTagClient, createTagRoutes } from "./generated/tags";
import { listening } from "./serving";

// The generated client calling the generated routes. Its `fetch` is the app's
// own request handler, so every byte goes through the real router and the real
// validator, and nothing listens on a port. (One case below does listen, and
// says why.)
//
// Which repository is behind the routes does not matter here (`routes.test.ts`
// shows they cannot be told apart), so this uses the in-memory one.

const validOrder: OrderBody = {
  customer: { name: "Ada Lovelace", email: "ada@example.com" },
  currency: "GBP",
  placedAt: "2026-11-27T10:00:00.000Z",
  express: false,
  lines: [{ sku: "ABC-1", quantity: 2 }],
};

// `stock` is left out on purpose: the schema gives it a default, and the body
// type is the validator's *input* side, so this compiles without it.
const validProduct: ProductBody = {
  sku: "ABC-1",
  name: "Widget",
  price: 9.5,
  status: "live",
  tags: ["new"],
};

const products = (): Readonly<{ client: ProductClient; app: Hono }> => {
  const app = new Hono().route("/products", createProductRoutes(createMemoryProductRepository()));

  return {
    app,
    client: createProductClient({
      url: "/products",
      fetch: async (url, init) => app.request(url, init),
    }),
  };
};

describe("the answers the routes are designed to give", () => {
  it("carries a record through create, read, list, replace and remove", async () => {
    const { client } = products();
    const created = await client.create(validProduct);
    const record = created.kind === "created" ? created.record : undefined;

    expect(created.kind).toBe("created");
    // The default the body left out, applied on the server and typed here.
    expect(record?.stock).toBe(0);
    expect(await client.read("ABC-1")).toMatchObject({ kind: "found", record });
    expect(await client.list()).toEqual({ kind: "ok", page: { items: [record], total: 1 } });

    const replaced = await client.update("ABC-1", { ...validProduct, name: "Gadget" });

    expect(replaced.kind === "replaced" && replaced.record.name).toBe("Gadget");
    expect(await client.remove("ABC-1")).toEqual({ kind: "removed" });
    expect(await client.read("ABC-1")).toEqual({ kind: "not_found" });
    expect(await client.remove("ABC-1")).toEqual({ kind: "not_found" });
    expect(await client.update("ABC-1", validProduct)).toEqual({ kind: "not_found" });
  });

  it("hands over the version of each record it is answered with, and holds a write to one", async () => {
    const { client } = products();
    const created = await client.create(validProduct);
    const read = await client.read("ABC-1");
    const first = created.kind === "created" ? created.version : undefined;

    expect(first).toMatch(/^"[0-9a-f]{16}"$/);
    expect(read.kind === "found" && read.version).toBe(first);

    // Somebody else's save, from the same version. Then this one's.
    const theirs = await client.update("ABC-1", { ...validProduct, name: "Theirs" }, first);
    const second = theirs.kind === "replaced" ? theirs.version : undefined;

    expect(theirs.kind).toBe("replaced");
    expect(second).not.toBe(first);
    expect(await client.update("ABC-1", { ...validProduct, name: "Mine" }, first)).toEqual({
      kind: "changed",
    });
    expect(await client.revise("ABC-1", { name: "Mine" }, first)).toEqual({ kind: "changed" });
    expect(await client.remove("ABC-1", first)).toEqual({ kind: "changed" });
    // Nothing of the three was written.
    expect(await client.read("ABC-1")).toMatchObject({
      kind: "found",
      record: { name: "Theirs" },
      version: second,
    });

    const revised = await client.revise("ABC-1", { name: "Mine" }, second);

    expect(revised.kind === "revised" && revised.record.name).toBe("Mine");
    expect(
      await client.remove("ABC-1", revised.kind === "revised" ? revised.version : undefined),
    ).toEqual({ kind: "removed" });
  });

  it("hands over no version where the answer did not say one, and then holds a write to none", async () => {
    const app = new Hono().route("/products", createProductRoutes(createMemoryProductRepository()));
    // Something on the way that takes the header off, as a proxy can.
    const client = createProductClient({
      url: "/products",
      fetch: async (url, init) => {
        const answer = await app.request(url, init);
        const headers = new Headers(answer.headers);

        headers.delete("etag");

        return new Response(answer.body, { status: answer.status, headers });
      },
    });
    const created = await client.create(validProduct);

    expect(created.kind).toBe("created");
    // Left out, and not there as `undefined`: a reply is spread into state.
    expect("version" in created).toBe(false);
    expect((await client.update("ABC-1", { ...validProduct, name: "Gadget" })).kind).toBe(
      "replaced",
    );
  });

  it("hands back a rejected body's issues at the paths a form binds by", async () => {
    const app = new Hono().route("/orders", createOrderRoutes(createMemoryOrderRepository()));
    const client = createOrderClient({
      url: "/orders",
      fetch: async (url, init) => app.request(url, init),
    });
    const rejected = await client.create({
      ...validOrder,
      lines: [{ sku: "ab", quantity: 0 }],
    });

    expect(rejected.kind).toBe("invalid");
    expect(
      rejected.kind === "invalid" ? [...new Set(rejected.issues.map((issue) => issue.path))] : [],
    ).toEqual(["lines.0.sku", "lines.0.quantity"]);
  });

  it("reports a taken key as a conflict", async () => {
    const { client } = products();

    await client.create(validProduct);

    expect(await client.create(validProduct)).toEqual({ kind: "conflict" });
  });

  it("reports a body over the routes' limit as a reply of its own, on create and on replace", async () => {
    const app = new Hono().route("/orders", createOrderRoutes(createMemoryOrderRepository()));
    const client = createOrderClient({
      url: "/orders",
      fetch: async (url, init) => app.request(url, init),
    });
    const created = await client.create(validOrder);
    const id = created.kind === "created" ? created.record.id : "";
    // Valid, and twice the hundred kilobytes the routes read a body to.
    const tooMuch: OrderBody = { ...validOrder, metadata: { padding: "x".repeat(200_000) } };

    expect(await client.create(tooMuch)).toEqual({ kind: "too_large" });
    expect(await client.update(id, tooMuch)).toEqual({ kind: "too_large" });
    expect((await client.update(id, validOrder)).kind).toBe("replaced");
  });

  it("passes paging through", async () => {
    const { client } = products();

    await client.create(validProduct);
    await client.create({ ...validProduct, sku: "ABC-2" });
    await client.create({ ...validProduct, sku: "ABC-3" });

    const page = await client.list({ limit: 2, offset: 1 });

    expect(page.kind === "ok" && page.page.items.map((item) => item.sku)).toEqual([
      "ABC-2",
      "ABC-3",
    ]);
    expect(page.kind === "ok" && page.page.total).toBe(3);
  });

  it("narrows a list to the records that hold what it is given", async () => {
    const { client } = products();

    await client.create({ ...validProduct, stock: 3 });
    await client.create({ ...validProduct, sku: "ABC-2", name: "Café & Co+" });
    await client.create({ ...validProduct, sku: "ABC-3", stock: 3, status: "draft" });

    const narrowed = await client.list({ filter: { stock: 3, status: "live" } });
    // A name with everything in it a query has to encode.
    const named = await client.list({ filter: { name: "Café & Co+" }, limit: 5 });

    expect(narrowed.kind === "ok" && narrowed.page.items.map((item) => item.sku)).toEqual([
      "ABC-1",
    ]);
    expect(narrowed.kind === "ok" && narrowed.page.total).toBe(1);
    expect(named.kind === "ok" && named.page.items.map((item) => item.sku)).toEqual(["ABC-2"]);
    // An empty filter narrows nothing.
    expect(await client.list({ filter: {} })).toEqual(await client.list());
  });

  it("narrows a list to a range, by either end or by both, each under its own name", async () => {
    const { client } = products();
    const skus = async (filter: ProductFilter): Promise<readonly string[] | false> => {
      const listed = await client.list({ filter });

      return listed.kind === "ok" && listed.page.items.map((item) => item.sku);
    };

    await client.create({ ...validProduct, price: 0.5, stock: 3, releasedOn: "2026-02-01" });
    await client.create({ ...validProduct, sku: "ABC-2", price: 9.5, stock: 9 });
    await client.create({ ...validProduct, sku: "ABC-3", price: 100, releasedOn: "2026-03-01" });

    // Both ends are in the range, and a number is sent as the number it is.
    expect(await skus({ "price.from": 0.5, "price.to": 9.5 })).toEqual(["ABC-1", "ABC-2"]);
    expect(await skus({ "price.from": 9.51 })).toEqual(["ABC-3"]);
    // One too small or too large to write out in digits is sent with an
    // exponent, sign and all, and read back as the number it was.
    expect(await skus({ "price.from": 1e-7, "price.to": 1e21 })).toEqual([
      "ABC-1",
      "ABC-2",
      "ABC-3",
    ]);
    expect(await skus({ "stock.to": 3 })).toEqual(["ABC-1", "ABC-3"]);
    // A day as its text. The one with no day is in no range of them.
    expect(await skus({ "releasedOn.from": "2026-01-01" })).toEqual(["ABC-1", "ABC-3"]);
    expect(await skus({ "releasedOn.to": "2026-02-01" })).toEqual(["ABC-1"]);
    // Beside a value a field holds exactly, and with the least above the most.
    expect(await skus({ stock: 9, "price.to": 10 })).toEqual(["ABC-2"]);
    expect(await skus({ "price.from": 10, "price.to": 1 })).toEqual([]);

    // A point in time as a Date writes one: what the server stamped is not
    // after this moment, and all of it is after the turn of the century.
    const stamped = await client.list({
      filter: {
        "createdAt.from": "2000-01-01T00:00:00.000Z",
        "createdAt.to": new Date(Date.now() + 60_000).toISOString(),
      },
      sort: { by: "price", descending: true },
      limit: 2,
    });

    expect(stamped.kind === "ok" && stamped.page.items.map((item) => item.sku)).toEqual([
      "ABC-3",
      "ABC-2",
    ]);
    expect(stamped.kind === "ok" && stamped.page.total).toBe(3);
  });

  it("narrows a list, and its CSV, to the text a field contains, under the parameter's name", async () => {
    const { client } = products();
    const skus = async (filter: ProductFilter): Promise<readonly string[] | false> => {
      const listed = await client.list({ filter });

      return listed.kind === "ok" && listed.page.items.map((item) => item.sku);
    };

    await client.create({ ...validProduct, name: "Oat MILK" });
    await client.create({ ...validProduct, sku: "ABC-2", name: "Caf\u00e9 & Co+ 100%" });
    await client.create({ ...validProduct, sku: "ABC-3", name: "Buttermilk", stock: 9 });

    expect(await skus({ "name.contains": "milk" })).toEqual(["ABC-1", "ABC-3"]);
    // Everything in it a query has to encode, sent as it is.
    expect(await skus({ "name.contains": "\u00e9 & co+ 100%" })).toEqual(["ABC-2"]);
    expect(await skus({ "name.contains": "milk", stock: 9 })).toEqual(["ABC-3"]);
    expect(await skus({ "name.contains": "" })).toEqual(["ABC-1", "ABC-2", "ABC-3"]);
    expect(await client.list({ filter: { "name.contains": "m".repeat(201) } })).toEqual({
      kind: "invalid",
      issues: [{ path: "name.contains", message: "Must be at most 200 characters" }],
    });

    const exported = await client.listCsv({ filter: { "name.contains": "MILK" } });

    expect(exported.kind === "ok" && exported.rows).toBe(2);
  });

  it("is told, as issues, of an end the filter's type allows and its field cannot hold", async () => {
    const { client } = products();

    // Each is typed as a number or as text, and not every one of those is an
    // end of a range: a fraction of a whole number, no number at all, a day no
    // calendar has, a point in time that does not say it is in UTC.
    expect(
      await client.list({
        filter: {
          "stock.from": 1.5,
          "price.to": Number.NaN,
          "price.from": Number.POSITIVE_INFINITY,
          "releasedOn.from": "2026-02-30",
          "createdAt.to": "2026-02-01T10:00:00+01:00",
        },
      }),
    ).toEqual({
      kind: "invalid",
      // In the order the filter has them in, which is the order they are sent in.
      issues: [
        { path: "stock.from", message: "Must be a whole number" },
        { path: "price.to", message: "Must be a number" },
        { path: "price.from", message: "Must be a number" },
        { path: "releasedOn.from", message: "Must be a day, as YYYY-MM-DD" },
        {
          path: "createdAt.to",
          message: "Must be a date and time in UTC, as 2030-01-21T09:30:00Z",
        },
      ],
    });
  });

  it("asks for a list in an order, from the bottom or from the top", async () => {
    const { client } = products();
    const skus = async (sort: ProductSort): Promise<readonly string[] | false> => {
      const listed = await client.list({ sort });

      return listed.kind === "ok" && listed.page.items.map((item) => item.sku);
    };

    await client.create({ ...validProduct, name: "b", stock: 3 });
    await client.create({ ...validProduct, sku: "ABC-2", name: "a & c", stock: 9 });
    await client.create({ ...validProduct, sku: "ABC-3", name: "c", stock: 9 });

    expect(await skus({ by: "name" })).toEqual(["ABC-2", "ABC-1", "ABC-3"]);
    expect(await skus({ by: "name", descending: true })).toEqual(["ABC-3", "ABC-1", "ABC-2"]);
    // Two hold 9, and come in the order of their keys whichever way the rest go.
    expect(await skus({ by: "stock", descending: true })).toEqual(["ABC-2", "ABC-3", "ABC-1"]);

    // Beside what narrows the list and what pages it.
    const paged = await client.list({
      filter: { stock: 9 },
      sort: { by: "name", descending: true },
      limit: 1,
    });

    expect(paged.kind === "ok" && paged.page.items.map((item) => item.sku)).toEqual(["ABC-3"]);
    expect(paged.kind === "ok" && paged.page.total).toBe(2);
  });

  it("reads a list sorted by long text by offset, since no page of it says where the next starts", async () => {
    const app = new Hono().route("/orders", createOrderRoutes(createMemoryOrderRepository()));
    const client = createOrderClient({
      url: "/orders",
      fetch: async (url, init) => app.request(url, init),
    });

    await client.create({ ...validOrder, notes: "b" });
    await client.create({ ...validOrder, notes: "a" });
    await client.create({ ...validOrder, notes: "c" });

    // An order's notes may be a thousand characters, which is more than a
    // cursor has room for: sorted by them a page has no `next`, though two
    // orders follow this one, and `total` is what says so.
    const first = await client.list({ sort: { by: "notes" }, limit: 1 });
    const second = await client.list({ sort: { by: "notes" }, limit: 1, offset: 1 });

    expect(first.kind === "ok" && first.page.items.map((item) => item.notes)).toEqual(["a"]);
    expect(first.kind === "ok" && first.page.total).toBe(3);
    expect(first.kind === "ok" && first.page.next).toBeUndefined();
    expect(second.kind === "ok" && second.page.items.map((item) => item.notes)).toEqual(["b"]);

    // Its own order has a cursor, and so has a sort by text held to a length
    // a cursor has room for.
    const own = await client.list({ limit: 1 });
    const next = own.kind === "ok" ? own.page.next : undefined;
    const byReference = await client.list({ sort: { by: "reference" }, limit: 1 });

    expect(next).toEqual(expect.any(String));
    expect(byReference.kind === "ok" && byReference.page.next).toEqual(expect.any(String));
    expect(
      (await client.list({ limit: 1, ...(next === undefined ? {} : { after: next }) })).kind,
    ).toBe("ok");
  });

  it("is told, as issues, of a value the filter's type allows and its field cannot hold", async () => {
    const { client } = products();

    // `stock` is typed as a number, and a number can be a fraction.
    expect(await client.list({ filter: { stock: 1.5 } })).toEqual({
      kind: "invalid",
      issues: [{ path: "stock", message: "Must be a whole number" }],
    });
    // Half a surrogate pair is no text a URL can carry. It is sent as U+FFFD,
    // which no record holds, and the call does not throw.
    expect(await client.list({ filter: { name: "a\ud800b" } })).toEqual({
      kind: "ok",
      page: { items: [], total: 0 },
    });
  });

  it("hands back a Date the server holds as the text it travelled as, and types it so", async () => {
    const app = new Hono().route("/meetings", createMeetingRoutes(createMemoryMeetingRepository()));
    const client = createMeetingClient({
      url: "/meetings",
      fetch: async (url, init) => app.request(url, init),
    });
    // Sent as a Date: `JSON.stringify` writes it as ISO text, which is what
    // `z.coerce.date()` on the server takes.
    const created = await client.create({
      title: "Standup",
      startsAt: new Date("2026-11-27T22:30:00.000Z"),
    });
    const record = created.kind === "created" ? created.record : undefined;
    const listed = await client.list();

    expect(created.kind).toBe("created");
    // On the server this field is a Date. Here it is what JSON made of it, and
    // the reply's type says text: `slice` compiles, and `getTime` would not
    // (see `./wire`, where that is the compiler's to check).
    expect(typeof record?.startsAt).toBe("string");
    expect(record?.startsAt.slice(0, 10)).toBe("2026-11-27");
    expect(new Date(record?.startsAt ?? "").getTime()).toBe(Date.UTC(2026, 10, 27, 22, 30));
    expect(typeof record?.createdAt).toBe("string");
    // A page's records, the same.
    expect(listed.kind === "ok" && listed.page.items.map((item) => item.startsAt)).toEqual([
      "2026-11-27T22:30:00.000Z",
    ]);
    expect(await client.read(record?.id ?? "")).toMatchObject({ kind: "found", record });
  });
});

describe("a list as a file", () => {
  it("asks for the list as CSV, and hands over the file, its rows and the total", async () => {
    const { client } = products();

    await client.create({ ...validProduct, name: "Two\r\nlines" });
    await client.create({ ...validProduct, sku: "ABC-2", name: "=1+1" });

    const exported = await client.listCsv();

    expect(exported.kind === "ok" && { rows: exported.rows, total: exported.total }).toEqual({
      rows: 2,
      total: 2,
    });
    // The BOM is kept: it is what tells a spreadsheet the file is UTF-8.
    expect(exported.kind === "ok" && exported.csv.split("\r\n").slice(0, 1)).toEqual([
      "\uFEFFsku,name,price,stock,status,tags,releasedOn,createdAt,updatedAt",
    ]);
    expect(exported.kind === "ok" && exported.csv).toContain(`ABC-2,"'=1+1",9.5,0,live,`);
  });

  it("asks for the list as narrowed, sorted and paged as list does, and counts past a limit", async () => {
    const { client } = products();

    await client.create({ ...validProduct, name: "b", stock: 3 });
    await client.create({ ...validProduct, sku: "ABC-2", name: "a", stock: 9 });
    await client.create({ ...validProduct, sku: "ABC-3", name: "c", stock: 9 });

    const exported = await client.listCsv({
      filter: { stock: 9 },
      sort: { by: "name", descending: true },
      limit: 1,
    });

    expect(exported.kind === "ok" && exported.rows).toBe(1);
    expect(exported.kind === "ok" && exported.total).toBe(2);
    expect(exported.kind === "ok" && exported.csv.split("\r\n")[1]?.split(",")[0]).toBe("ABC-3");
  });

  it("is told, as issues, of what the list refuses, as list is", async () => {
    const { client } = products();

    expect(await client.listCsv({ filter: { stock: 1.5 } })).toEqual({
      kind: "invalid",
      issues: [{ path: "stock", message: "Must be a whole number" }],
    });
  });

  it("takes nothing for a file but CSV with a count beside it", async () => {
    // A server that answered JSON, as one that never heard of CSV would.
    const json = createProductClient({
      url: "/products",
      fetch: async () =>
        new Response('{"items":[],"total":0}', {
          status: 200,
          headers: { "content-type": "application/json", "x-total-count": "0" },
        }),
    });
    // CSV, with no count: what a proxy that drops headers would hand over.
    const uncounted = createProductClient({
      url: "/products",
      fetch: async () =>
        new Response("sku\r\n", { status: 200, headers: { "content-type": "text/csv" } }),
    });
    const cause = new TypeError("fetch failed");
    const unreachable = createProductClient({
      url: "/products",
      fetch: () => Promise.reject(cause),
    });

    expect(await json.listCsv()).toEqual({ kind: "unexpected", status: 200 });
    expect(await uncounted.listCsv()).toEqual({ kind: "unexpected", status: 200 });
    expect(await unreachable.listCsv()).toEqual({ kind: "unreachable", cause });
  });

  it("sends Accept: text/csv, and the caller's headers beside it", async () => {
    const sent: Headers[] = [];
    const client = createProductClient({
      url: "/products",
      headers: () => ({ authorization: "Bearer t" }),
      fetch: async (_url, init) => {
        sent.push(new Headers(init?.headers));

        return new Response("\uFEFFsku\r\n", {
          status: 200,
          headers: { "content-type": "text/csv; charset=utf-8", "x-total-count": "0" },
        });
      },
    });

    expect(await client.listCsv()).toEqual({ kind: "ok", csv: "\uFEFFsku\r\n", rows: 0, total: 0 });
    expect(sent.map((headers) => [headers.get("accept"), headers.get("authorization")])).toEqual([
      ["text/csv", "Bearer t"],
    ]);
  });
});

describe("the outcomes no route chose", () => {
  it("resolves a network failure as a reply, with what went wrong", async () => {
    const cause = new TypeError("fetch failed");
    const client = createProductClient({
      url: "/products",
      fetch: () => Promise.reject(cause),
    });

    expect(await client.list()).toEqual({ kind: "unreachable", cause });
    expect(await client.create(validProduct)).toEqual({ kind: "unreachable", cause });
  });

  it("resolves an answer the routes do not give as unexpected, with its status", async () => {
    const proxy = createProductClient({
      url: "/products",
      fetch: async () => new Response("<html>Bad gateway</html>", { status: 502 }),
    });
    // A success status over a body that is not JSON: a captive portal's page.
    const portal = createProductClient({
      url: "/products",
      fetch: async () => new Response("<html>Sign in</html>", { status: 200 }),
    });

    expect(await proxy.read("ABC-1")).toEqual({ kind: "unexpected", status: 502 });
    expect(await proxy.remove("ABC-1")).toEqual({ kind: "unexpected", status: 502 });
    expect(await portal.read("ABC-1")).toEqual({ kind: "unexpected", status: 200 });
    expect(await portal.list()).toEqual({ kind: "unexpected", status: 200 });
  });

  it("resolves, and does not reject, for what goes wrong before a request is sent", async () => {
    // Each of these threw while the request was being put together, before
    // anything had been attached that could catch it, and the method rejected:
    // the one thing its doc comment, and every caller's `switch`, says it never
    // does. A request that was never sent did not arrive, which is `unreachable`.
    const answering = { url: "/products", fetch: async () => new Response("{}") };
    const noToken = new Error("no token yet");
    const notAsync = new TypeError("fetch threw where it should have rejected");
    const withoutToken = createProductClient({
      ...answering,
      headers: () => {
        throw noToken;
      },
    });
    const throwing = createProductClient({
      url: "/products",
      fetch: () => {
        throw notAsync;
      },
    });
    const client = createProductClient(answering);
    // A value the body's type allows and JSON cannot write. Here it says so
    // itself; an object that contains itself, or holds a BigInt, is another.
    const unwritable = {
      ...validProduct,
      toJSON: (): never => {
        throw new TypeError("cannot be written as JSON");
      },
    };

    expect(await withoutToken.list()).toEqual({ kind: "unreachable", cause: noToken });
    expect(await withoutToken.create(validProduct)).toEqual({
      kind: "unreachable",
      cause: noToken,
    });
    expect(await throwing.read("ABC-1")).toEqual({ kind: "unreachable", cause: notAsync });
    expect(await throwing.remove("ABC-1")).toEqual({ kind: "unreachable", cause: notAsync });
    expect((await client.create(unwritable)).kind).toBe("unreachable");
    expect((await client.update("ABC-1", unwritable)).kind).toBe("unreachable");
    // And a key no URL can carry: half a surrogate pair, which is a string to
    // TypeScript and an error to `encodeURIComponent`.
    expect((await client.read("AB\ud800")).kind).toBe("unreachable");
    expect((await client.remove("AB\ud800")).kind).toBe("unreachable");
  });

  it("takes an answer for the routes' own only when it has the shape they give it", async () => {
    // A server on the way (a gateway, a proxy) answers with the same statuses
    // these routes do, and with bodies of its own.
    const answering = (status: number, body: string): ProductClient =>
      createProductClient({
        url: "/products",
        fetch: async () => new Response(body, { status }),
      });
    const unexpected = (status: number) => ({ kind: "unexpected", status });

    // A 422 used to be read for its issues whatever it held: `null` threw, and
    // anything else came back as `invalid` with no issues in it.
    expect(await answering(422, "null").create(validProduct)).toEqual(unexpected(422));
    expect(await answering(422, '{"message":"Unprocessable"}').create(validProduct)).toEqual(
      unexpected(422),
    );
    expect(
      await answering(422, '{"error":"invalid","issues":"none"}').update("ABC-1", validProduct),
    ).toEqual(unexpected(422));
    expect(
      await answering(422, '{"error":"invalid","issues":[{"path":"name"}]}').create(validProduct),
    ).toEqual(unexpected(422));
    expect(
      await answering(
        422,
        '{"error":"invalid","issues":[{"path":"name","message":"Required"}]}',
      ).create(validProduct),
    ).toEqual({ kind: "invalid", issues: [{ path: "name", message: "Required" }] });
    // A record is an object: `null` under a 200 used to be handed back as one.
    expect(await answering(200, "null").read("ABC-1")).toEqual(unexpected(200));
    expect(await answering(201, "[]").create(validProduct)).toEqual(unexpected(201));
    expect(await answering(200, '"ok"').update("ABC-1", validProduct)).toEqual(unexpected(200));
    // A list's 422 is the routes' own only when it carries issues.
    expect(await answering(422, "<html>").list({ filter: { name: "x" } })).toEqual(unexpected(422));
    expect(
      await answering(
        422,
        '{"error":"invalid","issues":[{"path":"stock","message":"Must be a whole number"}]}',
      ).list(),
    ).toEqual({
      kind: "invalid",
      issues: [{ path: "stock", message: "Must be a whole number" }],
    });
    // And a page is a list of them, with a count.
    expect(await answering(200, "null").list()).toEqual(unexpected(200));
    expect(await answering(200, '{"items":[null],"total":1}').list()).toEqual(unexpected(200));
    expect(await answering(200, '{"items":[]}').list()).toEqual(unexpected(200));
    expect(await answering(200, '{"items":[],"total":0}').list()).toEqual({
      kind: "ok",
      page: { items: [], total: 0 },
    });
  });
});

describe("a key no address can end in", () => {
  // The empty text is the collection's own address, and every URL parser
  // resolves `.` and `..` away, percent-encoded or not. A request for a record
  // under one of them is therefore a request for something else by the time it
  // is sent. The routes refuse to create such a record, so there is none to
  // find, and the client says so without sending anything.
  const UNADDRESSABLE = ["", ".", ".."] as const;

  it("answers not_found for a text key a URL would rewrite, and sends nothing", async () => {
    // Over HTTP, on Express, with the real `fetch`: the rewriting is the URL
    // parser's doing, and Express is where it did most harm. `read(".")` asked
    // for `/api/v1/tags/`, which Express serves as the list, and the page came
    // back typed as a tag that had been found. `remove("..")` sent its DELETE
    // to `/api/v1`, the path the routes are mounted under.
    const asked: string[] = [];
    const ask = await listening(
      express()
        .use((request, _response, next) => {
          asked.push(`${request.method} ${request.path}`);
          next();
        })
        .use("/api/v1/tags", createExpressTagRoutes(createMemoryTagRepository())),
    );
    const client = createTagClient({ url: "/api/v1/tags", fetch: ask });

    await client.create({ slug: "red" });

    const replies = await Promise.all(
      UNADDRESSABLE.flatMap((slug) => [
        client.read(slug),
        client.update(slug, { slug }),
        client.remove(slug),
      ]),
    );

    expect(replies).toEqual(replies.map(() => ({ kind: "not_found" })));
    expect(asked).toEqual(["POST /api/v1/tags"]);
    // No such record can be there to miss: the same routes refuse to make one.
    expect(
      (await Promise.all(UNADDRESSABLE.map((slug) => client.create({ slug })))).map(
        (reply) => reply.kind,
      ),
    ).toEqual(["invalid", "invalid", "invalid"]);
    // A key with dots in it that a URL keeps is asked for like any other.
    expect((await client.create({ slug: "..." })).kind).toBe("created");
    expect(await client.read("...")).toMatchObject({ kind: "found", record: { slug: "..." } });
    expect(await client.read("red")).toMatchObject({ kind: "found", record: { slug: "red" } });
    expect(asked.slice(-3)).toEqual([
      "POST /api/v1/tags",
      "GET /api/v1/tags/...",
      "GET /api/v1/tags/red",
    ]);
  });

  it("holds a uuid key to the same rule, since it is text to a URL as well", async () => {
    // None of the three is a uuid, so the routes would answer 404 were they
    // asked. They were not what got asked: here whatever is at the rewritten
    // address answers 200, as a list at the collection's address does.
    const asked: string[] = [];
    const client = createOrderClient({
      url: "https://api.example.com/v1/orders",
      fetch: async (url, init) => {
        asked.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);

        return new Response('{"items":[],"total":0}', { status: 200 });
      },
    });
    const replies = await Promise.all(
      UNADDRESSABLE.flatMap((id) => [
        client.read(id),
        client.update(id, validOrder),
        client.remove(id),
      ]),
    );

    expect(replies).toEqual(replies.map(() => ({ kind: "not_found" })));
    expect(asked).toEqual([]);
  });
});

describe("how a request is made", () => {
  it("sends the caller's headers, asking for them again on every request", async () => {
    const seen: (string | undefined)[] = [];
    const app = new Hono()
      .use(async (c, next) => {
        seen.push(c.req.header("authorization"));
        await next();
      })
      .route("/products", createProductRoutes(createMemoryProductRepository()));
    const tokens = ["first", "second"];
    const client = createProductClient({
      url: "/products",
      fetch: async (url, init) => app.request(url, init),
      headers: () => ({ authorization: `Bearer ${tokens[seen.length] ?? "none"}` }),
    });

    await client.list();
    await client.create(validProduct);

    expect(seen).toEqual(["Bearer first", "Bearer second"]);
  });

  it("accepts an absolute URL, with or without a trailing slash", async () => {
    const app = new Hono().route("/products", createProductRoutes(createMemoryProductRepository()));
    const asked: string[] = [];
    const client = createProductClient({
      url: "https://api.example.com/products/",
      fetch: async (url, init) => {
        asked.push(url);
        return app.request(url, init);
      },
    });

    await client.create(validProduct);
    await client.read("ABC-1");

    expect(asked).toEqual([
      "https://api.example.com/products",
      "https://api.example.com/products/ABC-1",
    ]);
    expect((await client.read("ABC-1")).kind).toBe("found");
  });
});

describe("what the types promise", () => {
  it("lets a caller handle every reply with no default case", () => {
    // Compiled, not asserted: with no `default` arm, a reply kind added to the
    // client and not handled here would fail to typecheck. An order's key is
    // minted by the server, so its create reply has no `conflict` to handle.
    const summarize = (reply: OrderCreateReply): string => {
      switch (reply.kind) {
        case "created":
          return reply.record.id;
        case "invalid":
          return reply.issues.map((issue) => issue.message).join("; ");
        case "too_large":
          return "too much was sent";
        case "unreachable":
          return String(reply.cause);
        case "unexpected":
          return String(reply.status);
      }
    };

    expect(summarize({ kind: "unexpected", status: 500 })).toBe("500");
  });

  it("takes no `after` beside a sort that has no cursor", async () => {
    const asked: string[] = [];
    const client = createOrderClient({
      url: "https://api.example.com/orders",
      fetch: async (url) => {
        asked.push(new URL(url).search);

        return new Response('{"items":[],"total":0}', { status: 200 });
      },
    });

    // Compiled as much as run: each of these is a query the type takes.
    await client.list({ after: "5b5d" });
    await client.list({ sort: { by: "reference", descending: true }, after: "5b5d" });
    await client.list({ sort: { by: "notes" }, offset: 50 });
    // And this is one it does not, which the routes would answer 422. It is
    // sent as written all the same: a type is no reason to drop what a caller
    // without one asked for.
    // @ts-expect-error A list sorted by `notes` has no cursor, and so takes no `after`.
    await client.list({ sort: { by: "notes" }, after: "5b5d" });

    expect(asked).toEqual([
      "?after=5b5d",
      "?after=5b5d&sort=-reference",
      "?offset=50&sort=notes",
      "?after=5b5d&sort=notes",
    ]);
  });

  it("takes no `after` at all for a list with no cursor, and reads a page that has no `next`", async () => {
    // A tag's key is text of any length, and a cursor would hold it: so the
    // list has none, in any order, and is read on by `offset`.
    const app = new Hono().route("/tags", createTagRoutes(createMemoryTagRepository()));
    const asked: string[] = [];
    const client = createTagClient({
      url: "/tags",
      fetch: async (url, init) => {
        asked.push(url);

        return app.request(url, init);
      },
    });

    await client.create({ slug: "b" });
    await client.create({ slug: "a" });

    const first = await client.list({ limit: 1, sort: { by: "slug" } });
    const second = await client.list({ limit: 1, offset: 1, sort: { by: "slug" } });

    expect(first.kind === "ok" && first.page.items.map((item) => item.slug)).toEqual(["a"]);
    expect(first.kind === "ok" && first.page.total).toBe(2);
    expect(first.kind === "ok" && "next" in first.page).toBe(false);
    expect(second.kind === "ok" && second.page.items.map((item) => item.slug)).toEqual(["b"]);
    // Compiled as much as run: the page is typed with no `next` to wait for,
    // and the query with no `after` to give.
    // @ts-expect-error A page of tags has no `next`: the list has no cursor.
    expect(first.kind === "ok" && first.page.next).toBeUndefined();
    // @ts-expect-error A list with no cursor takes no `after`.
    const third = await client.list({ after: "5b5d" });

    // Nothing is written into the query for it: this client has no word for
    // a cursor, and the routes would refuse one.
    expect(third.kind).toBe("ok");
    expect(asked.at(-1)).not.toContain("after");
    expect(asked.at(-2)).toBe("/tags?limit=1&offset=1&sort=slug");
  });
});
