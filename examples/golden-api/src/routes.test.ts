import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

import { PGlite } from "@electric-sql/pglite";
import express from "express";
import type { Router } from "express";
import Fastify from "fastify";
import { Hono } from "hono";
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createApp as createExpressApp, memoryRepositories, resources } from "./express/app";
import { createBookRoutes as createExpressBookRoutes } from "./express/books";
import { createDeviceRoutes as createExpressDeviceRoutes } from "./express/devices";
import { createMeetingRoutes as createExpressMeetingRoutes } from "./express/meetings";
import { createOrderRoutes as createExpressOrderRoutes } from "./express/orders";
import { createProductRoutes as createExpressProductRoutes } from "./express/products";
import { createSeatRoutes as createExpressSeatRoutes } from "./express/seats";
import { createTagRoutes as createExpressTagRoutes } from "./express/tags";
import { createTicketRoutes as createExpressTicketRoutes } from "./express/tickets";
import { createBookRoutes as createFastifyBookRoutes } from "./fastify/books";
import { createDeviceRoutes as createFastifyDeviceRoutes } from "./fastify/devices";
import { createMeetingRoutes as createFastifyMeetingRoutes } from "./fastify/meetings";
import { createOrderRoutes as createFastifyOrderRoutes } from "./fastify/orders";
import { createProductRoutes as createFastifyProductRoutes } from "./fastify/products";
import { createSeatRoutes as createFastifySeatRoutes } from "./fastify/seats";
import { createTagRoutes as createFastifyTagRoutes } from "./fastify/tags";
import { createTicketRoutes as createFastifyTicketRoutes } from "./fastify/tickets";
import type { Ask } from "./serving";
import { listening, registered } from "./serving";
import type { Book, BookPage, BookRepository } from "./generated/books";
import {
  createBookRoutes,
  createMemoryBookRepository,
  createPostgresBookRepository,
} from "./generated/books";
import type { Device, DevicePage, DeviceRepository } from "./generated/devices";
import {
  createDeviceRoutes,
  createMemoryDeviceRepository,
  createPostgresDeviceRepository,
} from "./generated/devices";
import type { MeetingRepository, MeetingWire } from "./generated/meetings";
import {
  createMeetingRoutes,
  createMemoryMeetingRepository,
  createPostgresMeetingRepository,
} from "./generated/meetings";
import type {
  Order,
  OrderListQuery,
  OrderPage,
  OrderProblem,
  OrderRepository,
} from "./generated/orders";
import {
  createMemoryOrderRepository,
  createOrderRoutes,
  createPostgresOrderRepository,
} from "./generated/orders";
// The limit is the handlers' to declare, so it is read from where they declare it.
import { MAX_BODY_BYTES } from "./generated/orders/handlers";
// Where a resource's writes are put on record. Every framework's routes take
// the same one, since it is the handlers' and they share those.
import type { Audit, AuditEntry } from "./generated/orders/handlers";
import type {
  Product,
  ProductInput,
  ProductPage,
  ProductProblem,
  ProductRepository,
} from "./generated/products";
import {
  createMemoryProductRepository,
  createPostgresProductRepository,
  createProductRoutes,
} from "./generated/products";
import type { Seat, SeatPage, SeatRepository } from "./generated/seats";
import {
  createMemorySeatRepository,
  createPostgresSeatRepository,
  createSeatRoutes,
} from "./generated/seats";
import type { Tag, TagPage, TagRepository } from "./generated/tags";
import {
  createMemoryTagRepository,
  createPostgresTagRepository,
  createTagRoutes,
} from "./generated/tags";
import type { Ticket, TicketManaged, TicketProblem, TicketRepository } from "./generated/tickets";
import {
  createMemoryTicketRepository,
  createPostgresTicketRepository,
  createTicketRoutes,
} from "./generated/tickets";

// The generated routes, mounted the way their own doc comment says to mount
// them: the real router, the real validator and a real repository, with
// nothing mocked.
//
// One spec, every framework, every backend. Two claims are under test.
//
// The routes are written against the repository *type*, so they cannot tell
// which implementation they were given: every case runs once on the generated
// in-memory repository and once on the generated Postgres one (in PGlite,
// which is Postgres itself compiled to run in this process).
//
// And a framework's routes are only a binding over handlers every framework
// shares, so a client cannot tell which framework answered: every case runs
// against the Hono routes and against the Express routes. The Express routes
// come from a second generated tree (src/express) and are handed the
// repositories of the first, which they have never seen.

/** A web framework, as what the spec needs of it: its generated routes, mounted and askable. */
type Framework = Readonly<{
  name: string;
  /** `audit` is where its writes are put on record. Left out, nowhere. */
  orders: (repository: OrderRepository, audit?: Audit) => Promise<Ask>;
  /** `under` mounts the routes somewhere other than their own path: below another route's. */
  products: (repository: ProductRepository, under?: string) => Promise<Ask>;
  books: (repository: BookRepository) => Promise<Ask>;
  tickets: (repository: TicketRepository) => Promise<Ask>;
  meetings: (repository: MeetingRepository) => Promise<Ask>;
  devices: (repository: DeviceRepository) => Promise<Ask>;
  seats: (repository: SeatRepository) => Promise<Ask>;
  tags: (repository: TagRepository) => Promise<Ask>;
}>;

/** Hono is asked in process, through its own `request`. No port is opened. */
const inHono = async (path: string, routes: Hono): Promise<Ask> => {
  const app = new Hono().route(path, routes);

  return async (url, init) => app.request(url, init);
};

// Express is asked over HTTP, on a port of its own: see `./serving`.
const inExpress = (path: string, routes: Router): Promise<Ask> =>
  listening(express().use(path, routes));

const hono: Framework = {
  name: "Hono",
  orders: (repository, audit) => inHono("/orders", createOrderRoutes(repository, audit)),
  products: (repository, under = "/products") => inHono(under, createProductRoutes(repository)),
  books: (repository) => inHono("/books", createBookRoutes(repository)),
  tickets: (repository) => inHono("/tickets", createTicketRoutes(repository)),
  meetings: (repository) => inHono("/meetings", createMeetingRoutes(repository)),
  devices: (repository) => inHono("/devices", createDeviceRoutes(repository)),
  seats: (repository) => inHono("/seats", createSeatRoutes(repository)),
  tags: (repository) => inHono("/tags", createTagRoutes(repository)),
};

const expressFramework: Framework = {
  name: "Express",
  orders: (repository, audit) => inExpress("/orders", createExpressOrderRoutes(repository, audit)),
  products: (repository, under = "/products") =>
    inExpress(under, createExpressProductRoutes(repository)),
  books: (repository) => inExpress("/books", createExpressBookRoutes(repository)),
  tickets: (repository) => inExpress("/tickets", createExpressTicketRoutes(repository)),
  meetings: (repository) => inExpress("/meetings", createExpressMeetingRoutes(repository)),
  devices: (repository) => inExpress("/devices", createExpressDeviceRoutes(repository)),
  seats: (repository) => inExpress("/seats", createExpressSeatRoutes(repository)),
  tags: (repository) => inExpress("/tags", createExpressTagRoutes(repository)),
};

// Fastify is asked over HTTP too, and its routes also come from a generated
// tree of their own (src/fastify), handed the first tree's repositories.
const fastifyFramework: Framework = {
  name: "Fastify",
  orders: (repository, audit) => registered("/orders", createFastifyOrderRoutes(repository, audit)),
  products: (repository, under = "/products") =>
    registered(under, createFastifyProductRoutes(repository)),
  books: (repository) => registered("/books", createFastifyBookRoutes(repository)),
  tickets: (repository) => registered("/tickets", createFastifyTicketRoutes(repository)),
  meetings: (repository) => registered("/meetings", createFastifyMeetingRoutes(repository)),
  devices: (repository) => registered("/devices", createFastifyDeviceRoutes(repository)),
  seats: (repository) => registered("/seats", createFastifySeatRoutes(repository)),
  tags: (repository) => registered("/tags", createFastifyTagRoutes(repository)),
};

const FRAMEWORKS = [hono, expressFramework, fastifyFramework] as const;

/**
 * Whether a framework, with routes registered on it by hand, answers a path
 * it cannot decode before any route is found. Fastify does: it decodes the
 * path first, and a plugin has no way to be asked instead. That is pinned by
 * name further down. It is not what a project created on Fastify does: the app
 * module generated for one makes its instance rewrite such a path first, and
 * the created project's own tests hold all three frameworks to one answer.
 */
const decodesBeforeRouting = (framework: Framework): boolean => framework.name === "Fastify";

type Backend = Readonly<{
  name: string;
  orders: () => OrderRepository;
  products: () => ProductRepository;
  books: () => BookRepository;
  tickets: () => TicketRepository;
  meetings: () => MeetingRepository;
  devices: () => DeviceRepository;
  seats: () => SeatRepository;
  tags: () => TagRepository;
  /** Leaves every resource empty, so no case sees another's records. */
  reset: () => Promise<void>;
}>;

// The one field of a ticket nothing can fill but the app: both repositories
// ask for it through the same typed function.
const managed = (): TicketManaged => ({ status: "open" });

const memory: Backend = {
  name: "in memory",
  orders: () => createMemoryOrderRepository(),
  products: () => createMemoryProductRepository(),
  books: () => createMemoryBookRepository(),
  tickets: () => createMemoryTicketRepository({ managed }),
  // A meeting's `status` is the server's too, but its schema gives it a
  // default, so neither repository asks for a function to fill it.
  meetings: () => createMemoryMeetingRepository(),
  devices: () => createMemoryDeviceRepository(),
  seats: () => createMemorySeatRepository(),
  tags: () => createMemoryTagRepository(),
  reset: async () => undefined,
};

const database = new PGlite();
const TABLES = [
  "orders",
  "products",
  "books",
  "tickets",
  "meetings",
  "devices",
  "seats",
  "tags",
  "categories",
  "customers",
] as const;

const postgres: Backend = {
  name: "in Postgres",
  orders: () => createPostgresOrderRepository(database),
  products: () => createPostgresProductRepository(database),
  books: () => createPostgresBookRepository(database),
  tickets: () => createPostgresTicketRepository(database, { managed }),
  meetings: () => createPostgresMeetingRepository(database),
  devices: () => createPostgresDeviceRepository(database),
  seats: () => createPostgresSeatRepository(database),
  tags: () => createPostgresTagRepository(database),
  reset: async () => {
    await database.exec(
      `truncate ${TABLES.map((table) => `"${table}"`).join(", ")} restart identity`,
    );
  },
};

beforeAll(async () => {
  const tables = await Promise.all(
    TABLES.map((table) =>
      readFile(new URL(`./generated/${table}/table.sql`, import.meta.url), "utf8"),
    ),
  );

  await tables.reduce<Promise<void>>(async (previous, sql) => {
    await previous;
    await database.exec(sql);
  }, Promise.resolve());
});

type Sent = Readonly<{
  status: number;
  location: string | null;
  /** The version the answer says its record is, where it says one. */
  etag: string | null;
  body: unknown;
}>;

/** An id as a generated service makes one for a request: a random UUID, in lower case. */
const MADE_HERE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const send = async (
  ask: Ask,
  method: string,
  path: string,
  body?: unknown,
  // The version a write may go over, as `If-Match`.
  ifMatch?: string,
): Promise<Sent> => {
  const response = await ask(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(ifMatch === undefined ? {} : { "if-match": ifMatch }),
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await response.text();

  return {
    status: response.status,
    location: response.headers.get("location"),
    etag: response.headers.get("etag"),
    body: text === "" ? undefined : (JSON.parse(text) as unknown),
  };
};

const pathsOf = (problem: unknown): readonly string[] => {
  const typed = problem as OrderProblem | ProductProblem | TicketProblem;

  return typed.error === "invalid" ? typed.issues.map((issue) => issue.path) : [];
};

const validOrder = {
  customer: { name: "Ada Lovelace", email: "ada@example.com" },
  currency: "GBP",
  // Written the way a record is read back (UTC, milliseconds), so a stored
  // order can be compared to what was sent without normalizing either.
  placedAt: "2026-11-27T10:00:00.000Z",
  express: false,
  notes: "Leave with the porter.",
  lines: [{ sku: "ABC-1", quantity: 2 }],
};

const validProduct = { sku: "ABC-1", name: "Widget", price: 9.5, status: "live", tags: ["new"] };
const validBook = { title: "Dune", isbn: "9780441172719" };
const validTicket = { subject: "Login loops", priority: "urgent", email: "sam@example.com" };
// Half past ten at night, UTC: an instant whose day is the next one in half
// the world's time zones, and whose time of day is the thing being kept.
const validMeeting = { title: "Standup", startsAt: "2026-11-27T22:30:00Z" };
const validDevice = {
  id: "0f285604-1739-4711-a2a2-fbaad5e66e80",
  name: "Barn sensor",
  reading: { celsius: 21.5 },
};
const validSeat = { number: 12, label: "Aisle" };

const NOWHERE = "00000000-0000-4000-8000-000000000000";

/**
 * A valid order as JSON text, with `metadata` a list nested `depth` lists deep.
 * Written as text because that is how such a body arrives: three kilobytes of
 * brackets, far under any size limit, which no one would build as a value.
 */
const orderNestedTo = (depth: number): string =>
  JSON.stringify({ ...validOrder, metadata: "@" }).replace(
    '"@"',
    `${"[".repeat(depth)}${"]".repeat(depth)}`,
  );

/** How many levels a body may nest, the record itself being the first. */
const MAX_DEPTH = 64;

/**
 * A valid order as JSON text of exactly `bytes` bytes. Every character in it
 * is ASCII, so its length is its size.
 */
const orderOfBytes = (bytes: number): string => {
  const padded = (padding: string): string =>
    JSON.stringify({ ...validOrder, metadata: { padding } });

  return padded("x".repeat(bytes - padded("").length));
};

/** JSON text, gzipped: what a client that compresses its requests sends. */
const gzipped = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(gzipSync(text));

/** Half of a surrogate pair: a string JavaScript holds and no text encoding can write. */
const LONE_SURROGATE = "a\ud800b";

/**
 * Long enough that two writes either side of it are stamped with different
 * instants, on every clock involved. A repository that stamped the *day* would
 * give them the same stamp however long this waited.
 */
const aMoment = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

/** How far a stamp may sit from this process's clock and still be "now". */
const CLOCK_SLACK = 5_000;

describe.each(FRAMEWORKS)("$name", (framework) => {
  describe.each([memory, postgres])("$name", (backend) => {
    beforeEach(() => backend.reset());

    describe("orders: a schema with no key of its own", () => {
      const orders = (): Promise<Ask> => framework.orders(backend.orders());

      it("creates a record under a minted key and says where it now lives", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const order = created.body as Order;

        expect(created.status).toBe(201);
        expect(order.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(created.location).toBe(`/orders/${order.id}`);
        expect(order).toEqual({ ...validOrder, id: order.id });
        expect((await send(app, "GET", `/orders/${order.id}`)).body).toEqual(order);
      });

      it("answers a body the schema rejects with the path of each failing value", async () => {
        const rejected = await send(await orders(), "POST", "/orders", {
          ...validOrder,
          customer: { name: "" },
          lines: [{ sku: "ab", quantity: 0 }],
        });

        expect(rejected.status).toBe(422);
        // The same dotted paths a generated form binds its fields by, row index
        // included, so a form can show these beside the right controls.
        expect([...pathsOf(rejected.body)].sort()).toEqual([
          "customer.email",
          "customer.name",
          "lines.0.quantity",
          "lines.0.sku",
          "lines.0.sku",
        ]);
      });

      it("names the choices to whoever sent a value that is none of them, or left one out", async () => {
        const app = await orders();
        const saidOf = async (body: object) =>
          ((await send(app, "POST", "/orders", body)).body as Readonly<{ issues: unknown }>).issues;

        // Not the sentence a form says under a select: whoever sent this has no
        // list in front of them.
        expect(await saidOf({ ...validOrder, currency: "AUD", priority: 9 })).toEqual([
          { path: "currency", message: "Must be one of: USD, EUR, GBP" },
          { path: "priority", message: "Must be one of: 1, 2, 3" },
        ]);
        expect(await saidOf({ ...validOrder, currency: undefined })).toEqual([
          { path: "currency", message: "Must be one of: USD, EUR, GBP" },
        ]);
      });

      it("tells a body that is not JSON from one that is JSON and wrong", async () => {
        const malformed = await send(await orders(), "POST", "/orders", "{ not json");

        expect(malformed.status).toBe(400);
        expect(malformed.body).toEqual({ error: "malformed" });
      });

      it("treats a key that cannot be a key as a record that does not exist", async () => {
        const app = await orders();

        expect((await send(app, "GET", "/orders/not-a-uuid")).status).toBe(404);
        expect((await send(app, "GET", `/orders/${NOWHERE}`)).body).toEqual({ error: "not_found" });
      });

      it("replaces on PUT: a field the new body leaves out is gone, not kept", async () => {
        const app = await orders();
        const created = (await send(app, "POST", "/orders", validOrder)).body as Order;
        const { notes: _notes, ...withoutNotes } = validOrder;
        const replaced = await send(app, "PUT", `/orders/${created.id}`, withoutNotes);

        expect(replaced.status).toBe(200);
        expect(replaced.body).toEqual({ ...withoutNotes, id: created.id });
        expect((await send(app, "GET", `/orders/${created.id}`)).body).toEqual(replaced.body);
        expect((await send(app, "PUT", `/orders/${NOWHERE}`, validOrder)).status).toBe(404);
      });

      it("stores one blank: a field sent as null and a field left out read back the same", async () => {
        const app = await orders();
        // `deliverBy` may be left out or null. Storage has a single blank, so
        // whichever a client sends, the record holds the field left out, and it
        // does so on every repository.
        const sentNull = (await send(app, "POST", "/orders", { ...validOrder, deliverBy: null }))
          .body as Order;
        const leftOut = (await send(app, "POST", "/orders", validOrder)).body as Order;

        expect("deliverBy" in sentNull).toBe(false);
        expect("deliverBy" in leftOut).toBe(false);
        expect((await send(app, "GET", `/orders/${sentNull.id}`)).body).toEqual(sentNull);
      });

      it("deletes once, and reports the second attempt as not found", async () => {
        const app = await orders();
        const created = (await send(app, "POST", "/orders", validOrder)).body as Order;

        expect((await send(app, "DELETE", `/orders/${created.id}`)).status).toBe(204);
        expect((await send(app, "DELETE", `/orders/${created.id}`)).status).toBe(404);
        expect((await send(app, "GET", `/orders/${created.id}`)).status).toBe(404);
      });

      it("says which version a record is, the same wherever that record is answered", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const order = created.body as Order;
        const read = await send(app, "GET", `/orders/${order.id}`);
        const other = await send(app, "POST", "/orders", { ...validOrder, notes: "Ring twice." });

        // A strong tag, as HTTP writes one: quoted.
        expect(created.etag).toMatch(/^"[0-9a-f]{16}"$/);
        expect(read.etag).toBe(created.etag);
        // Another record is another version, and a page of them is none.
        expect(other.etag).not.toBe(created.etag);
        // Express tags any body it sends by its bytes, weakly, where nothing
        // else has. That is not a version of a record, and is not taken for one.
        expect(
          await Promise.all(
            ["/orders", `/orders/${NOWHERE}`].map(async (path) =>
              /^"[0-9a-f]{16}"$/.test((await send(app, "GET", path)).etag ?? ""),
            ),
          ),
        ).toEqual([false, false]);
      });

      it("writes over the version a save names, and over no other", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const at = `/orders/${(created.body as Order).id}`;
        const mine = { ...validOrder, notes: "Mine." };
        // Somebody else saves first, from the same version.
        const theirs = await send(
          app,
          "PUT",
          at,
          { ...validOrder, notes: "Theirs." },
          created.etag ?? "",
        );
        const stale = await send(app, "PUT", at, mine, created.etag ?? "");

        expect(theirs.status).toBe(200);
        expect(theirs.etag).not.toBe(created.etag);
        expect(stale.status).toBe(412);
        expect(stale.body).toEqual({ error: "changed" });
        // Nothing was written: their save stands, as the version it was.
        expect(await send(app, "GET", at)).toMatchObject({ body: theirs.body, etag: theirs.etag });
        // And a save from what is there now goes through.
        expect((await send(app, "PUT", at, mine, theirs.etag ?? "")).status).toBe(200);
      });

      it("holds a revise and a delete to a version as it holds a replace", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const at = `/orders/${(created.body as Order).id}`;
        const revised = await send(app, "PATCH", at, { notes: "Theirs." }, created.etag ?? "");

        expect(revised.status).toBe(200);
        expect(revised.etag).not.toBe(created.etag);
        expect(await send(app, "PATCH", at, { notes: "Mine." }, created.etag ?? "")).toMatchObject({
          status: 412,
          body: { error: "changed" },
        });
        expect(await send(app, "DELETE", at, undefined, created.etag ?? "")).toMatchObject({
          status: 412,
          body: { error: "changed" },
        });
        // Still there, and as they left it.
        expect((await send(app, "GET", at)).body).toEqual(revised.body);
        expect((await send(app, "DELETE", at, undefined, revised.etag ?? "")).status).toBe(204);
        expect((await send(app, "GET", at)).status).toBe(404);
      });

      it("writes over whatever is there for a save that names no version, as every save once did", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const at = `/orders/${(created.body as Order).id}`;

        await send(app, "PUT", at, { ...validOrder, notes: "Theirs." });

        expect((await send(app, "PUT", at, { ...validOrder, notes: "Mine." })).status).toBe(200);
        expect((await send(app, "PATCH", at, { express: true })).status).toBe(200);
        expect((await send(app, "DELETE", at)).status).toBe(204);
      });

      it("reads If-Match as HTTP writes it: any version, a weak tag, or one of several", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const at = `/orders/${(created.body as Order).id}`;
        const any = await send(app, "PUT", at, { ...validOrder, notes: "Any." }, "*");
        // Something between here and there may mark a tag weak. It is still the
        // version that was read.
        const weak = await send(app, "PATCH", at, { express: true }, `W/${any.etag ?? ""}`);
        const several = await send(
          app,
          "PATCH",
          at,
          { express: false },
          `"0000000000000000", ${weak.etag ?? ""}`,
        );

        expect([any.status, weak.status, several.status]).toEqual([200, 200, 200]);

        // A list is read as HTTP writes one, and not cut at its commas: the
        // first of these is one tag, and cut it was three pieces with a `*`
        // in the middle, which wrote over a record it did not name. `W/*` is
        // no tag, a `*` in a list is not the `*` that stands alone, and a
        // tag is in its quotes with nothing before them.
        const held = several.etag ?? "";
        const astray = await [
          '"foo,*,bar"',
          "W/*",
          '"0000000000000000", *',
          held.slice(1, -1),
          `x${held}`,
          `${held} ${held}`,
        ].reduce<Promise<readonly number[]>>(
          async (before, ifMatch) => [
            ...(await before),
            (await send(app, "PATCH", at, { express: true }, ifMatch)).status,
          ],
          Promise.resolve([]),
        );

        expect(astray).toEqual([412, 412, 412, 412, 412, 412]);
        expect(
          (await send(app, "PATCH", at, { express: true }, `"0000000000000000" ,\tW/${held}`))
            .status,
        ).toBe(200);
        expect((await send(app, "PATCH", at, { express: true }, '"0000000000000000"')).status).toBe(
          412,
        );
        // `*` is any record there is, and there has to be one.
        expect((await send(app, "PUT", `/orders/${NOWHERE}`, validOrder, "*")).status).toBe(404);
        expect((await send(app, "DELETE", `/orders/${NOWHERE}`, undefined, "*")).status).toBe(404);
      });

      it("lets one of two saves from the same version through, sent at the same moment", async () => {
        const app = await orders();
        const created = await send(app, "POST", "/orders", validOrder);
        const at = `/orders/${(created.body as Order).id}`;
        const answers = await Promise.all(
          ["One.", "Two."].map((notes) =>
            send(app, "PUT", at, { ...validOrder, notes }, created.etag ?? ""),
          ),
        );
        const kept = answers.find((answer) => answer.status === 200);

        expect(answers.map((answer) => answer.status).sort()).toEqual([200, 412]);
        expect((await send(app, "GET", at)).body).toEqual(kept?.body);
      });

      it("pages a list without repeating or skipping a record", async () => {
        const app = await orders();

        await send(app, "POST", "/orders", validOrder);
        await send(app, "POST", "/orders", validOrder);
        await send(app, "POST", "/orders", validOrder);

        const first = (await send(app, "GET", "/orders?limit=2")).body as OrderPage;
        const second = (await send(app, "GET", "/orders?limit=2&offset=2")).body as OrderPage;

        expect(first.total).toBe(3);
        expect(first.items).toHaveLength(2);
        expect(second.items).toHaveLength(1);
        expect(new Set([...first.items, ...second.items].map((order) => order.id)).size).toBe(3);
      });

      it("lists by key, in the one order every repository gives", async () => {
        const app = await orders();
        const created = await Promise.all(
          Array.from(
            { length: 6 },
            async () => (await send(app, "POST", "/orders", validOrder)).body,
          ),
        );
        const listed = ((await send(app, "GET", "/orders")).body as OrderPage).items;
        const ids = (created as readonly Order[]).map((order) => order.id);

        // Minted keys are random, so the order of creation and the order of
        // the keys differ. A database is asked for the second; a map kept the
        // first, and one GET came back two ways.
        expect(listed.map((order) => order.id)).toEqual([...ids].sort());
      });

      it("finds a record by its key in any case, since a uuid has none", async () => {
        const app = await orders();
        const created = (await send(app, "POST", "/orders", validOrder)).body as Order;
        const shouted = created.id.toUpperCase();
        const read = await send(app, "GET", `/orders/${shouted}`);
        const replaced = await send(app, "PUT", `/orders/${shouted}`, {
          ...validOrder,
          notes: "Ring twice.",
        });

        expect(shouted).not.toBe(created.id);
        expect(read.status).toBe(200);
        expect(read.body).toEqual(created);
        expect(replaced.status).toBe(200);
        // The key comes back as it is stored, not as the URL spelled it.
        expect(replaced.body).toEqual({ ...created, notes: "Ring twice." });
        expect((await send(app, "DELETE", `/orders/${shouted}`)).status).toBe(204);
        expect((await send(app, "GET", `/orders/${created.id}`)).status).toBe(404);
      });

      it("holds a date-time as the instant it is, in one spelling", async () => {
        const app = await orders();
        const placed = async (placedAt: string): Promise<string> =>
          ((await send(app, "POST", "/orders", { ...validOrder, placedAt })).body as Order)
            .placedAt;

        // A database keeps the instant and reads it back in UTC, to the
        // millisecond. It rounds to microseconds first, so the last of these
        // is `.124` and not `.123`.
        expect(
          await Promise.all(
            [
              "2026-11-27T10:00:00Z",
              "2026-11-27T10:00:00.5Z",
              "2026-11-27T10:00:00.123456Z",
              "2026-11-27T10:00:00.1239995Z",
            ].map(placed),
          ),
        ).toEqual([
          "2026-11-27T10:00:00.000Z",
          "2026-11-27T10:00:00.500Z",
          "2026-11-27T10:00:00.123Z",
          "2026-11-27T10:00:00.124Z",
        ]);

        const created = (await send(app, "POST", "/orders", validOrder)).body as Order;
        const replaced = await send(app, "PUT", `/orders/${created.id}`, {
          ...validOrder,
          placedAt: "2026-11-28T09:30:00Z",
        });

        expect((replaced.body as Order).placedAt).toBe("2026-11-28T09:30:00.000Z");
      });

      it("stores one blank for a field with no type: sent as null, it is left out", async () => {
        const app = await orders();
        // `metadata` is validated as anything, so null is accepted although
        // the schema never calls the field nullable.
        const sentNull = (await send(app, "POST", "/orders", { ...validOrder, metadata: null }))
          .body as Order;

        expect("metadata" in sentNull).toBe(false);
        expect((await send(app, "GET", `/orders/${sentNull.id}`)).body).toEqual(sentNull);
      });

      it("refuses text no column can hold, at the path of each value, and stores nothing", async () => {
        const app = await orders();
        const refusedPaths = async (overrides: unknown): Promise<readonly string[]> => {
          const refused = await send(app, "POST", "/orders", {
            ...validOrder,
            ...(overrides as object),
          });

          expect(refused.status).toBe(422);
          return pathsOf(refused.body);
        };

        // U+0000, in a text column and inside a jsonb document, then as the
        // name of a property in one. Each was a 201 in memory and a 500 from
        // the database.
        expect(await refusedPaths({ notes: "a\u0000b" })).toEqual(["notes"]);
        expect(
          await refusedPaths({ customer: { ...validOrder.customer, name: "a\u0000b" } }),
        ).toEqual(["customer.name"]);
        expect(await refusedPaths({ metadata: { "a\u0000b": 1 } })).toEqual(["metadata.a\u0000b"]);
        // Half a surrogate pair: jsonb refuses it, and a text column stores
        // some other character.
        expect(await refusedPaths({ notes: LONE_SURROGATE })).toEqual(["notes"]);
        expect(await refusedPaths({ metadata: [1, [LONE_SURROGATE]] })).toEqual(["metadata.1.0"]);
        expect(((await send(app, "GET", "/orders")).body as OrderPage).total).toBe(0);

        // A replace is checked as a create is.
        const created = (await send(app, "POST", "/orders", validOrder)).body as Order;
        const replaced = await send(app, "PUT", `/orders/${created.id}`, {
          ...validOrder,
          notes: "a\u0000b",
        });

        expect(replaced.status).toBe(422);
        expect((await send(app, "GET", `/orders/${created.id}`)).body).toEqual(created);
      });

      it("refuses a body nested deeper than anything downstream can read, and stores nothing", async () => {
        const app = await orders();
        // The record is the first level and `metadata` the second, so this is
        // the deepest value there is room for.
        const deepest = await send(app, "POST", "/orders", orderNestedTo(MAX_DEPTH - 1));
        const tooDeep = await send(app, "POST", "/orders", orderNestedTo(MAX_DEPTH));
        // Three kilobytes. Stored, this one overflowed the stack writing every
        // list it was on, and stopped the embedded database for good.
        const absurd = await send(app, "POST", "/orders", orderNestedTo(1500));

        expect(deepest.status).toBe(201);
        expect((await send(app, "GET", `/orders/${(deepest.body as Order).id}`)).body).toEqual(
          deepest.body,
        );
        expect(tooDeep.status).toBe(422);
        // At the path of the first list that is one level too deep.
        expect(pathsOf(tooDeep.body)).toEqual([
          ["metadata", ...Array.from({ length: MAX_DEPTH - 1 }, () => "0")].join("."),
        ]);
        expect(absurd.status).toBe(422);
        expect(pathsOf(absurd.body)).toEqual(pathsOf(tooDeep.body));

        const replaced = await send(
          app,
          "PUT",
          `/orders/${(deepest.body as Order).id}`,
          orderNestedTo(1500),
        );
        const listed = await send(app, "GET", "/orders");

        expect(replaced.status).toBe(422);
        // Only the one that fitted is there, and the list can still be written.
        expect(listed.status).toBe(200);
        expect((listed.body as OrderPage).total).toBe(1);
      });

      it("refuses the year 0000, which ISO text can spell and no calendar has", async () => {
        const app = await orders();
        const refused = await send(app, "POST", "/orders", {
          ...validOrder,
          placedAt: "0000-01-01T00:00:00.000Z",
          deliverBy: "0000-12-31",
        });
        const earliest = await send(app, "POST", "/orders", {
          ...validOrder,
          placedAt: "0001-01-01T00:00:00.000Z",
          deliverBy: "0001-01-01",
        });

        expect(refused.status).toBe(422);
        expect(pathsOf(refused.body)).toEqual(["placedAt", "deliverBy"]);
        // The year after it is a year like any other.
        expect(earliest.status).toBe(201);
        expect(earliest.body).toMatchObject({
          placedAt: "0001-01-01T00:00:00.000Z",
          deliverBy: "0001-01-01",
        });
      });

      it("refuses a moment that is the year 10000 once it is kept to a millionth of a second", async () => {
        const app = await orders();
        const at = (placedAt: string) => send(app, "POST", "/orders", { ...validOrder, placedAt });
        // In 9999 as written, so the validator takes it. Stored, each
        // repository spelled the year after in its own way, and the record
        // could never be revised: the validator refused what was held.
        const refused = [
          await at("9999-12-31T23:59:59.9999995Z"),
          await at("9999-12-31T23:59:59.9999999999Z"),
          // A 4 where a rounding digit would be, and the same number as the
          // first once it is read as one: a database keeps it as the year
          // 10000 too, and a check of the digits let it by.
          await at("9999-12-31T23:59:59.99999949999999999Z"),
        ];
        // One digit shorter, it is a number below the half, and is kept.
        const below = await at("9999-12-31T23:59:59.9999994999999999Z");
        const last = await at("9999-12-31T23:59:59.9999994Z");

        expect(refused.map((answer) => [answer.status, answer.body])).toEqual(
          refused.map(() => [
            422,
            {
              error: "invalid",
              issues: [{ path: "placedAt", message: "Must not round up into the year 10000" }],
            },
          ]),
        );
        expect([below.status, (below.body as Order).placedAt]).toEqual([
          201,
          "9999-12-31T23:59:59.999Z",
        ]);
        // The last moment that is still 9999 is kept, and can be written to again.
        expect(last.status).toBe(201);
        expect((last.body as Order).placedAt).toBe("9999-12-31T23:59:59.999Z");
        expect(
          (await send(app, "PATCH", `/orders/${(last.body as Order).id}`, { express: true }))
            .status,
        ).toBe(200);
      });
    });

    describe("products: a key the client mints, and timestamps the server stamps", () => {
      const products = (): Promise<Ask> => framework.products(backend.products());

      it("stores a record under the key it was sent with", async () => {
        const app = await products();
        const created = await send(app, "POST", "/products", validProduct);
        const product = created.body as Product;

        expect(created.status).toBe(201);
        expect(created.location).toBe("/products/ABC-1");
        expect(product.createdAt).toBe(product.updatedAt);
        expect(product.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(product.tags).toEqual(["new"]);
        expect((await send(app, "GET", "/products/ABC-1")).body).toEqual(product);
      });

      it("fills a field the body leaves out with the default the schema states", async () => {
        const created = await send(await products(), "POST", "/products", validProduct);

        // `stock` is optional with a default of 0. The validator applies it, so
        // every repository stores the same thing a row written by hand would get.
        expect((created.body as Product).stock).toBe(0);
      });

      it("answers a second create under the same key with a conflict", async () => {
        const app = await products();

        await send(app, "POST", "/products", validProduct);

        const again = await send(app, "POST", "/products", { ...validProduct, name: "Impostor" });

        expect(again.status).toBe(409);
        expect(again.body).toEqual({ error: "conflict" });
        // The first record is untouched by the refused second one.
        expect((await send(app, "GET", "/products/ABC-1")).body).toMatchObject({ name: "Widget" });
      });

      it("does not let a client write a field the server owns", async () => {
        const created = await send(await products(), "POST", "/products", {
          ...validProduct,
          createdAt: "2000-01-01T00:00:00.000Z",
        });

        expect((created.body as Product).createdAt).not.toBe("2000-01-01T00:00:00.000Z");
      });

      it("lets the URL, not the body, name the record on PUT", async () => {
        const app = await products();
        const created = (await send(app, "POST", "/products", validProduct)).body as Product;
        const { sku: _sku, ...withoutKey } = validProduct;

        // The key may be left out of the body...
        const renamed = await send(app, "PUT", "/products/ABC-1", {
          ...withoutKey,
          name: "Gadget",
        });
        // ...and cannot contradict the address when it is there.
        const contradicted = await send(app, "PUT", "/products/ABC-1", {
          ...validProduct,
          sku: "OTHER",
        });

        expect(renamed.status).toBe(200);
        expect(renamed.body).toMatchObject({
          sku: "ABC-1",
          name: "Gadget",
          createdAt: created.createdAt,
        });
        expect(contradicted.body).toMatchObject({ sku: "ABC-1" });
        expect((await send(app, "GET", "/products/OTHER")).status).toBe(404);
      });

      it("stores a date as the calendar day it was sent as", async () => {
        const created = await send(await products(), "POST", "/products", {
          ...validProduct,
          releasedOn: "2026-12-01",
        });

        // Not shifted by a timezone on the way in or out.
        expect((created.body as Product).releasedOn).toBe("2026-12-01");
      });

      it("treats a key no text column can hold as a record that does not exist", async () => {
        const app = await products();

        await send(app, "POST", "/products", validProduct);

        // U+0000, percent-encoded. A map says "no such key"; a database asked
        // for it says "invalid byte sequence", which was a 500.
        expect((await send(app, "GET", "/products/%00")).body).toEqual({ error: "not_found" });
        expect((await send(app, "GET", "/products/ABC%00-1")).status).toBe(404);
        expect((await send(app, "PUT", "/products/ABC%00-1", validProduct)).status).toBe(404);
        expect((await send(app, "DELETE", "/products/ABC%00-1")).status).toBe(404);
      });

      it("lists the oldest first, as the record's own stamp has it", async () => {
        const app = await products();
        // Keys in no order of their own, so the stamps are what sorts them.
        const skus = ["MMM-1", "ZZZ-1", "AAA-1", "QQQ-1"];

        await skus.reduce<Promise<void>>(async (previous, sku) => {
          await previous;
          await send(app, "POST", "/products", { ...validProduct, sku });
          await aMoment();
        }, Promise.resolve());

        const page = (await send(app, "GET", "/products")).body as ProductPage;

        expect(page.items.map((product) => product.sku)).toEqual(skus);
      });
    });

    describe("books: a key the storage numbers", () => {
      const books = (): Promise<Ask> => framework.books(backend.books());

      it("numbers records in order, ignoring a key a client sends", async () => {
        const app = await books();
        const first = (await send(app, "POST", "/books", { ...validBook, id: 99 })).body as Book;
        const second = (await send(app, "POST", "/books", validBook)).body as Book;

        expect([first.id, second.id]).toEqual([1, 2]);
        expect((await send(app, "GET", "/books/2")).body).toEqual(second);
      });

      it("round-trips a nested value, and a number the storage holds as a bigint", async () => {
        const app = await books();
        const created = await send(app, "POST", "/books", {
          ...validBook,
          pages: 612,
          shelf: { aisle: "SF", position: 3 },
        });
        const book = created.body as Book;

        expect(book).toEqual({
          ...validBook,
          id: 1,
          pages: 612,
          shelf: { aisle: "SF", position: 3 },
        });
        expect((await send(app, "GET", `/books/${book.id}`)).body).toEqual(book);
      });

      it("does not mistake text, a fraction or a negative for a key", async () => {
        const app = await books();
        const statuses = await Promise.all(
          ["abc", "1.5", "-1", "1e3"].map(
            async (key) => (await send(app, "GET", `/books/${key}`)).status,
          ),
        );

        expect(statuses).toEqual([404, 404, 404, 404]);
      });

      it("never hands a number out twice, even one whose record is gone", async () => {
        const app = await books();

        await send(app, "POST", "/books", validBook);
        await send(app, "POST", "/books", validBook);
        await send(app, "DELETE", "/books/2");

        // Worked out as "one more than the highest stored", this was 2 again:
        // a new book at the address of the one just deleted.
        const next = await send(app, "POST", "/books", validBook);

        expect(next.location).toBe("/books/3");
        expect((next.body as Book).id).toBe(3);
        expect((await send(app, "GET", "/books/2")).status).toBe(404);
      });
    });

    describe("tickets: an authored Zod schema with server-owned fields", () => {
      const tickets = (): Promise<Ask> => framework.tickets(backend.tickets());

      it("fills what the schema marks read-only: the key, the stamp, and what the app supplies", async () => {
        const created = await send(await tickets(), "POST", "/tickets", {
          ...validTicket,
          status: "closed",
        });
        const ticket = created.body as Ticket;

        expect(created.status).toBe(201);
        // "closed" was sent and ignored: status is the server's to set.
        expect(ticket.status).toBe("open");
        expect(ticket.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(Number.isNaN(Date.parse(ticket.createdAt))).toBe(false);
      });

      it("reports the schema author's own messages, not a regenerated schema's", async () => {
        const rejected = await send(await tickets(), "POST", "/tickets", {
          ...validTicket,
          subject: "?",
          email: "nope",
        });

        expect(rejected.status).toBe(422);
        expect((rejected.body as TicketProblem & { error: "invalid" }).issues).toEqual([
          { path: "subject", message: "Say what is wrong in a few words" },
          { path: "email", message: "Enter an address we can reply to" },
        ]);
      });

      it("keeps the server's fields across a replace", async () => {
        const app = await tickets();
        const created = (await send(app, "POST", "/tickets", validTicket)).body as Ticket;
        const replaced = await send(app, "PUT", `/tickets/${created.id}`, {
          ...validTicket,
          subject: "Login loops on mobile",
          status: "closed",
        });

        expect(replaced.body).toEqual({ ...created, subject: "Login loops on mobile" });
      });
    });

    describe("meetings: an authored Zod schema with Date objects and defaults of its own", () => {
      const meetings = (): Promise<Ask> => framework.meetings(backend.meetings());

      it("keeps the time of day of an instant sent as ISO text", async () => {
        const app = await meetings();
        const created = await send(app, "POST", "/meetings", {
          ...validMeeting,
          endsAt: "2026-11-28T01:45:10.250Z",
        });
        const meeting = created.body as MeetingWire;

        // `z.coerce.date()` takes the text and holds a Date, which is an
        // instant. Stored as a calendar day it read back as midnight, and only
        // from Postgres: the in-memory repository had kept it whole.
        expect(created.status).toBe(201);
        expect(meeting.startsAt).toBe("2026-11-27T22:30:00.000Z");
        expect(meeting.endsAt).toBe("2026-11-28T01:45:10.250Z");
        expect((await send(app, "GET", `/meetings/${meeting.id}`)).body).toEqual(meeting);
      });

      it("leaves out a date a body leaves out", async () => {
        const meeting = (await send(await meetings(), "POST", "/meetings", validMeeting))
          .body as MeetingWire;

        expect("endsAt" in meeting).toBe(false);
        expect("remindAt" in meeting).toBe(false);
      });

      it("stamps the instant a record was created, and again when it is replaced", async () => {
        const app = await meetings();
        const meeting = (await send(app, "POST", "/meetings", validMeeting)).body as MeetingWire;

        // Now, to the second: not the midnight that began today.
        expect(Math.abs(Date.parse(meeting.createdAt) - Date.now())).toBeLessThan(CLOCK_SLACK);
        expect(meeting.updatedAt).toBe(meeting.createdAt);

        await aMoment();

        const replaced = (
          await send(app, "PUT", `/meetings/${meeting.id}`, { ...validMeeting, title: "Retro" })
        ).body as MeetingWire;

        expect(replaced.createdAt).toBe(meeting.createdAt);
        // Later than the create, which a stamp of the day could never be.
        expect(Date.parse(replaced.updatedAt)).toBeGreaterThan(Date.parse(meeting.createdAt));
        expect(Math.abs(Date.parse(replaced.updatedAt) - Date.now())).toBeLessThan(CLOCK_SLACK);
      });

      it("lists in the order records were created, to the instant", async () => {
        const app = await meetings();
        const titles = ["First", "Second", "Third", "Fourth"];

        await titles.reduce<Promise<void>>(async (previous, title) => {
          await previous;
          await send(app, "POST", "/meetings", { ...validMeeting, title });
          await aMoment();
        }, Promise.resolve());

        const page = (await send(app, "GET", "/meetings")).body as Readonly<{
          items: readonly MeetingWire[];
        }>;

        // Stamped with the day, all four tie, and the order falls to their
        // keys, which are random.
        expect(page.items.map((item) => item.title)).toEqual(titles);
      });

      it("fills what a body leaves out from the schema's own defaults", async () => {
        const created = await send(await meetings(), "POST", "/meetings", {
          ...validMeeting,
          status: "cancelled",
        });

        expect(created.status).toBe(201);
        // `online` is the client's to send and was left out. `status` is the
        // server's: "cancelled" was sent and ignored, and no function was
        // supplied to fill it. Both come from `.default()`, on every repository.
        expect(created.body).toMatchObject({ online: false, status: "scheduled" });
      });

      it("holds null, not nothing, in a field whose default is null", async () => {
        const app = await meetings();
        const post = async (body: unknown): Promise<MeetingWire> =>
          (await send(app, "POST", "/meetings", body)).body as MeetingWire;
        const leftOut = await post(validMeeting);
        const sentNull = await post({ ...validMeeting, room: null });
        const named = await post({ ...validMeeting, room: "B2" });

        // Unlike an order's `deliverBy` (optional *and* nullable, stored left
        // out), this field is always in a record: its one blank is null.
        expect("room" in leftOut).toBe(true);
        expect([leftOut.room, sentNull.room, named.room]).toEqual([null, null, "B2"]);
        expect((await send(app, "GET", `/meetings/${leftOut.id}`)).body).toEqual(leftOut);
      });

      it("keeps the server's fields across a replace, and the client's as sent", async () => {
        const app = await meetings();
        const created = (await send(app, "POST", "/meetings", { ...validMeeting, room: "B2" }))
          .body as MeetingWire;
        const replaced = await send(app, "PUT", `/meetings/${created.id}`, {
          ...validMeeting,
          online: true,
          status: "cancelled",
        });

        expect(replaced.status).toBe(200);
        expect(replaced.body).toMatchObject({
          id: created.id,
          createdAt: created.createdAt,
          status: "scheduled",
          online: true,
          // Left out of the new body, so back to its default.
          room: null,
        });
        expect((await send(app, "GET", `/meetings/${created.id}`)).body).toEqual(replaced.body);
      });

      it("refuses a date sent to a field only a Date object satisfies, as the run warns", async () => {
        const rejected = await send(await meetings(), "POST", "/meetings", {
          ...validMeeting,
          remindAt: "2026-11-27T22:00:00.000Z",
        });

        // `remindAt` is a plain z.date(). The generator says so when it runs
        // (resource/not-json): a request that sends it is refused, and one that
        // leaves it out, like every other case here, is not.
        expect(rejected.status).toBe(422);
        expect(pathsOf(rejected.body)).toEqual(["remindAt"]);
      });
    });

    describe("devices: a uuid the client mints, and values a table can refuse", () => {
      const devices = (): Promise<Ask> => framework.devices(backend.devices());

      it("holds one key however its letters are cased", async () => {
        const app = await devices();
        const shouted = validDevice.id.toUpperCase();
        const first = await send(app, "POST", "/devices", { ...validDevice, id: shouted });
        const second = await send(app, "POST", "/devices", { ...validDevice, name: "Impostor" });

        // A uuid is a number. A database stores the number and returns it in
        // lower case; keyed by the text as sent, these were two records.
        expect(first.status).toBe(201);
        expect(first.location).toBe(`/devices/${validDevice.id}`);
        expect((first.body as Device).id).toBe(validDevice.id);
        expect(second.status).toBe(409);
        expect(((await send(app, "GET", "/devices")).body as DevicePage).total).toBe(1);
        expect((await send(app, "GET", `/devices/${shouted}`)).body).toEqual(first.body);
      });

      it("holds a uuid that is not the key as the number it is, too", async () => {
        const app = await devices();
        const other = "ABCDEF12-1111-4111-8111-00000000000A";
        const created = await send(app, "POST", "/devices", { ...validDevice, pairedWith: other });

        // A `uuid` column hands back lower case whatever it was sent, and the
        // in-memory repository kept the capitals: one record, two spellings,
        // by which repository the routes were given. It was found by running
        // a Rust service on Postgres beside a TypeScript one in memory.
        expect(created.status).toBe(201);
        expect((created.body as Device).pairedWith).toBe(other.toLowerCase());
        expect((await send(app, "GET", `/devices/${validDevice.id}`)).body).toEqual(created.body);

        const replaced = await send(app, "PUT", `/devices/${validDevice.id}`, {
          ...validDevice,
          pairedWith: other,
        });

        expect((replaced.body as Device).pairedWith).toBe(other.toLowerCase());
      });

      it("lists by key, whatever order the keys arrived in", async () => {
        const app = await devices();
        const ids = [
          "c0000000-0000-4000-8000-000000000000",
          "a0000000-0000-4000-8000-000000000000",
          "B0000000-0000-4000-8000-000000000000",
        ];

        await ids.reduce<Promise<void>>(async (previous, id) => {
          await previous;
          await send(app, "POST", "/devices", { ...validDevice, id });
        }, Promise.resolve());

        const page = (await send(app, "GET", "/devices")).body as DevicePage;

        // By the number the uuid is: the capital B sorts between a and c.
        expect(page.items.map((device) => device.id.charAt(0))).toEqual(["a", "b", "c"]);
      });

      it("stores null in a field with no type as the value it is", async () => {
        const app = await devices();
        const created = await send(app, "POST", "/devices", { ...validDevice, reading: null });

        // `reading` is required and takes any JSON, null included. Its column
        // is `not null`, and holds JSON's own null: the table used to be handed
        // the SQL blank instead, and refused a body the API had accepted.
        expect(created.status).toBe(201);
        expect(created.body).toEqual({ ...validDevice, reading: null });
        expect((await send(app, "GET", `/devices/${validDevice.id}`)).body).toEqual(created.body);

        const replaced = await send(app, "PUT", `/devices/${validDevice.id}`, {
          ...validDevice,
          reading: [null, { celsius: null }],
        });

        expect(replaced.body).toEqual({ ...validDevice, reading: [null, { celsius: null }] });
      });

      it("takes every value its enum lists, however large", async () => {
        const app = await devices();
        const created = await send(app, "POST", "/devices", {
          ...validDevice,
          frequency: 2_400_000_000,
        });

        // Past 32 bits. The column was `integer` whatever the values were.
        expect(created.status).toBe(201);
        expect((created.body as Device).frequency).toBe(2_400_000_000);
        expect((await send(app, "GET", `/devices/${validDevice.id}`)).body).toEqual(created.body);
      });

      it("fills nothing in from a default the field's own rules refuse", async () => {
        const created = await send(await devices(), "POST", "/devices", validDevice);

        // `interval` has a minimum of 5 and a default of 1; `pairedWith` is a
        // uuid with a default of "". Applied, the first was a row the table's
        // own check refused, and the second a table that could not be created.
        expect(created.status).toBe(201);
        expect(created.body).toEqual(validDevice);
      });

      it("spells a date-time a body may leave out the way a database reads it back", async () => {
        const created = await send(await devices(), "POST", "/devices", {
          ...validDevice,
          seenAt: "2026-11-27T10:00:00.25Z",
        });

        expect((created.body as Device).seenAt).toBe("2026-11-27T10:00:00.250Z");
      });
    });

    describe("seats: a whole number the client mints", () => {
      const seats = (): Promise<Ask> => framework.seats(backend.seats());

      it("stores a record under the number it was sent with, and lists by it", async () => {
        const app = await seats();
        const created = await send(app, "POST", "/seats", validSeat);

        await send(app, "POST", "/seats", { number: 3 });
        await send(app, "POST", "/seats", { number: 40 });

        expect(created.status).toBe(201);
        expect(created.location).toBe("/seats/12");
        expect((await send(app, "GET", "/seats/12")).body).toEqual(validSeat);
        expect(
          ((await send(app, "GET", "/seats")).body as SeatPage).items.map((seat) => seat.number),
        ).toEqual([3, 12, 40]);
      });

      it("refuses a negative number, which its own address could never be read back from", async () => {
        const app = await seats();
        const refused = await send(app, "POST", "/seats", { number: -5, label: "Nowhere" });

        // A URL is read as digits and nothing else. Stored, this seat was in
        // the list and at no address: no read, no replace, no delete.
        expect(refused.status).toBe(422);
        expect(pathsOf(refused.body)).toEqual(["number"]);
        expect(((await send(app, "GET", "/seats")).body as SeatPage).total).toBe(0);
        // Nought is not negative, and is an address like any other.
        expect((await send(app, "POST", "/seats", { number: 0 })).location).toBe("/seats/0");
        expect(((await send(app, "GET", "/seats/0")).body as Seat).number).toBe(0);
      });
    });

    describe("tags: free text the client mints, and names that fold to one column", () => {
      const tags = (): Promise<Ask> => framework.tags(backend.tags());

      it("refuses a key no URL can end in, and stores nothing under it", async () => {
        const app = await tags();
        const refused = await Promise.all(
          ["", ".", ".."].map((slug) => send(app, "POST", "/tags", { slug })),
        );

        // The empty text is the collection's own address, and every URL parser
        // resolves the other two away: a request for them goes somewhere else.
        expect(refused.map((answer) => answer.status)).toEqual([422, 422, 422]);
        expect(refused.map((answer) => pathsOf(answer.body))).toEqual([
          ["slug"],
          ["slug"],
          ["slug"],
        ]);
        expect(((await send(app, "GET", "/tags")).body as TagPage).total).toBe(0);
        // Dots are fine anywhere a URL keeps them.
        expect((await send(app, "POST", "/tags", { slug: "v1.2" })).location).toBe("/tags/v1.2");
        expect((await send(app, "POST", "/tags", { slug: "..." })).location).toBe("/tags/...");
      });

      it("refuses a key that is not text, before anything is stored or thrown", async () => {
        const app = await tags();
        const surrogate = await send(app, "POST", "/tags", { slug: LONE_SURROGATE });
        const nul = await send(app, "POST", "/tags", { slug: "a\u0000b" });

        // Half a surrogate pair made the location impossible to write, which
        // was found out after the record was stored: a 500, and a record.
        expect([surrogate.status, nul.status]).toEqual([422, 422]);
        expect(pathsOf(surrogate.body)).toEqual(["slug"]);
        expect(pathsOf(nul.body)).toEqual(["slug"]);
        expect(((await send(app, "GET", "/tags")).body as TagPage).total).toBe(0);
      });

      it("says where a key lives in a form a URL can carry", async () => {
        const app = await tags();
        const created = await send(app, "POST", "/tags", { slug: "50% off/today?" });

        expect(created.location).toBe("/tags/50%25%20off%2Ftoday%3F");
        expect((await send(app, "GET", created.location ?? "")).body).toEqual(created.body);
      });

      it("keeps each field in a column of its own, whatever its name folds to", async () => {
        const app = await tags();
        const tag = {
          slug: "new",
          名前: "新着",
          displayName: "New",
          display_name: "new (the old spelling)",
        };
        const created = await send(app, "POST", "/tags", tag);

        // `displayName` and `display_name` fold to one column name, and `名前`
        // has no ASCII letter to fold to. Each is still read from where it
        // was written.
        expect(created.body).toEqual(tag);
        expect((await send(app, "GET", "/tags/new")).body).toEqual(tag);
      });

      it("lists text keys by code point, which is one order in every database", async () => {
        const app = await tags();
        // Capitals before small letters, and the emoji last: by UTF-16 unit it
        // would come before the full-width sign, and by most databases' own
        // collation the capitals would be mixed in with the small letters.
        const inOrder = ["10", "9", "B", "Z", "_", "a", "b", "é", "￮", "😀"];

        await [...inOrder].reverse().reduce<Promise<void>>(async (previous, slug) => {
          await previous;
          await send(app, "POST", "/tags", { slug });
        }, Promise.resolve());

        const page = (await send(app, "GET", "/tags")).body as TagPage;

        expect(page.items.map((tag: Tag) => tag.slug)).toEqual(inOrder);
      });
    });
    describe("a list as CSV, for an Accept that names it", () => {
      const BOM = "\uFEFF";
      const HEADER = "sku,name,price,stock,status,tags,releasedOn,createdAt,updatedAt";
      const STAMPS =
        /,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\r\n/g;
      // Made in this order, a few milliseconds apart, each with something in
      // it a spreadsheet or a careless reader would get wrong.
      const shelf = [
        { sku: "C-1", name: "Widget, large", price: 9.5, stock: 3, status: "live", tags: [] },
        { sku: "C-2", name: '5" bolt', price: 0.1, stock: 0, status: "draft", tags: ["a,b", 'q"'] },
        { sku: "C-3", name: "Two\r\nlines", price: 1e21, status: "live", tags: [] },
        { sku: "C-4", name: "=SUM(A1:A9)", price: 12, stock: 100000, status: "retired", tags: [] },
        { sku: "C-5", name: "+1", price: 0, stock: 7, status: "live", tags: [], releasedOn: null },
        { sku: "C-6", name: "-1", price: 1e-7, status: "live", tags: [] },
        { sku: "C-7", name: "@me", price: 4, status: "live", tags: ["@x"] },
        {
          sku: "C-8",
          name: "Café ☕ 😀",
          price: 2,
          status: "live",
          tags: [],
          releasedOn: "2027-01-01",
        },
        { sku: "C-9", name: " padded ", price: 3, status: "live", tags: [] },
      ];
      const shelved = async (): Promise<Ask> => {
        const app = await framework.products(backend.products());

        await shelf.reduce<Promise<void>>(async (previous, product) => {
          await previous;
          expect((await send(app, "POST", "/products", product)).status).toBe(201);
          await aMoment();
        }, Promise.resolve());

        return app;
      };
      type Exported = Readonly<{
        status: number;
        type: string | null;
        disposition: string | null;
        total: string | null;
        vary: string | null;
        /** As it came, the BOM kept: `text()` would take it off. */
        text: string;
      }>;
      const exported = async (
        app: Ask,
        query = "",
        accept: string = "text/csv",
      ): Promise<Exported> => {
        const response = await app(`/products${query}`, { headers: { accept } });

        return {
          status: response.status,
          type: response.headers.get("content-type"),
          disposition: response.headers.get("content-disposition"),
          total: response.headers.get("x-total-count"),
          vary: response.headers.get("vary"),
          text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer()),
        };
      };
      /** The rows, each without the two stamps it ends in, which no case can know. */
      const unstamped = (text: string): string => text.replace(STAMPS, "\r\n");

      it("answers every record, a cell for each field, quoted where it must be", async () => {
        const app = await shelved();
        const answer = await exported(app);

        expect(answer).toMatchObject({
          status: 200,
          type: "text/csv; charset=utf-8",
          disposition: 'attachment; filename="products.csv"',
          total: "9",
          vary: expect.stringMatching(/accept/i),
        });
        expect(unstamped(answer.text)).toBe(
          [
            `${BOM}${HEADER}\r\n`,
            `C-1,"Widget, large",9.5,3,live,[],\r\n`,
            `C-2,"5"" bolt",0.1,0,draft,"[""a,b"",""q\\""""]",\r\n`,
            `C-3,"Two\r\nlines",1e+21,0,live,[],\r\n`,
            `C-4,"'=SUM(A1:A9)",12,100000,retired,[],\r\n`,
            `C-5,"'+1",0,7,live,[],\r\n`,
            `C-6,"'-1",1e-7,0,live,[],\r\n`,
            `C-7,"'@me",4,0,live,"[""@x""]",\r\n`,
            `C-8,Café ☕ 😀,2,0,live,[],2027-01-01\r\n`,
            `C-9," padded ",3,0,live,[],\r\n`,
          ].join(""),
        );
      });

      it("is the list a JSON answer is, narrowed and in the order asked for, and refused alike", async () => {
        const app = await shelved();
        const query = "?status=live&sort=-price&limit=2&offset=1";
        const narrowed = await exported(app, query);
        const listed = await send(app, "GET", `/products${query}`);
        const page = listed.body as ProductPage;

        expect(page.items.map((product) => product.sku)).toEqual(["C-1", "C-7"]);
        expect(narrowed.total).toBe(String(page.total));
        expect(narrowed.text.split("\r\n").map((row) => row.split(",")[0])).toEqual([
          `${BOM}sku`,
          "C-1",
          "C-7",
          "",
        ]);

        const refused = await app("/products?colour=red", { headers: { accept: "text/csv" } });

        expect(refused.status).toBe(422);
        expect(refused.headers.get("content-type")).toMatch(/^application\/json/);
        expect(await refused.json()).toEqual((await send(app, "GET", "/products?colour=red")).body);
      });

      it("counts every record it was narrowed to, beside the few a limit let through", async () => {
        const app = await shelved();
        const answer = await exported(app, "?limit=2");

        expect(answer.total).toBe("9");
        expect(answer.text.split("\r\n")).toHaveLength(4);
      });

      it("is a header row alone, and still a file, where there is nothing to list", async () => {
        const answer = await exported(await framework.products(backend.products()));

        expect(answer).toMatchObject({ status: 200, total: "0" });
        expect(answer.text).toBe(`${BOM}${HEADER}\r\n`);
      });

      it("writes a nested object as its JSON text, and null apart from an empty string", async () => {
        const app = await framework.orders(backend.orders());
        const created = await send(app, "POST", "/orders", {
          ...validOrder,
          notes: "",
          deliverBy: null,
          customer: { name: "Ada, Countess", email: "ada@example.com" },
        });
        const order = created.body as Order;
        const response = await app("/orders", { headers: { accept: "text/csv" } });
        const [header, row] = (await response.text()).split("\r\n");

        expect(header).toBe(
          "id,customer,currency,priority,placedAt,deliverBy,express,discount,notes,reference,lines,metadata",
        );
        expect(row).toBe(
          [
            order.id,
            `"{""name"":""Ada, Countess"",""email"":""ada@example.com""}"`,
            "GBP",
            "",
            "2026-11-27T10:00:00.000Z",
            "",
            "false",
            "",
            '""',
            "",
            `"[{""sku"":""ABC-1"",""quantity"":2}]"`,
            "",
          ].join(","),
        );
      });

      it("answers JSON to an Accept that does not name CSV, or turns it down", async () => {
        const app = await shelved();
        const json = (await send(app, "GET", "/products")).body;

        await [
          undefined,
          "*/*",
          "text/*",
          "application/json",
          "text/csv;q=0",
          "TEXT/CSV; q=0.000",
        ].reduce<Promise<void>>(async (previous, accept) => {
          await previous;

          const response = await app(
            "/products",
            accept === undefined ? {} : { headers: { accept } },
          );

          expect(response.headers.get("content-type")).toMatch(/^application\/json/);
          expect(response.headers.get("vary")).toMatch(/accept/i);
          expect(await response.json()).toEqual(json);
        }, Promise.resolve());

        await [
          "TEXT/CSV",
          "application/json;q=0.9, text/csv; charset=utf-8",
          "text/csv;q=0.5",
        ].reduce<Promise<void>>(async (previous, accept) => {
          await previous;
          expect((await exported(app, "", accept)).type).toBe("text/csv; charset=utf-8");
        }, Promise.resolve());
      });
    });

    describe("a list narrowed by what its records hold", () => {
      const UNKNOWN = "Not something this list can be narrowed by";
      const shelf = [
        { ...validProduct, sku: "AAA-1", name: "Widget", stock: 5 },
        // `stock` is not sent, so what is held is what the schema fills in: 0.
        { sku: "BBB-2", name: "Widget", price: 1, status: "draft", tags: [] },
        { ...validProduct, sku: "CCC-3", name: "Gadget", stock: 5 },
        { ...validProduct, sku: "DDD-4", name: "widget", stock: 7, status: "retired" },
        { ...validProduct, sku: "EEE-5", name: "Café & Co+", stock: 7 },
      ];
      // Created one after the other, in the order of their keys, which is the
      // order a list gives records stamped in the same millisecond.
      const shelved = async (): Promise<Ask> => {
        const app = await framework.products(backend.products());

        await shelf.reduce<Promise<void>>(async (previous, product) => {
          await previous;
          expect((await send(app, "POST", "/products", product)).status).toBe(201);
        }, Promise.resolve());

        return app;
      };
      const found = async (
        app: Ask,
        query: string,
      ): Promise<Readonly<{ skus: readonly string[]; total: number }>> => {
        const listed = await send(app, "GET", `/products?${query}`);
        const page = listed.body as ProductPage;

        expect(listed.status).toBe(200);
        return { skus: page.items.map((product: Product) => product.sku), total: page.total };
      };
      const refused = async (app: Ask, query: string): Promise<unknown> => {
        const listed = await send(app, "GET", `/products?${query}`);

        expect(listed.status).toBe(422);
        return listed.body;
      };
      const invalid = (...issues: readonly (readonly [path: string, message: string])[]) => ({
        error: "invalid",
        issues: issues.map(([path, message]) => ({ path, message })),
      });

      it("returns the records that hold exactly the value, and counts those", async () => {
        const app = await shelved();

        expect(await found(app, "name=Widget")).toEqual({ skus: ["AAA-1", "BBB-2"], total: 2 });
        // Exactly: text has a case.
        expect(await found(app, "name=widget")).toEqual({ skus: ["DDD-4"], total: 1 });
        expect(await found(app, "sku=CCC-3")).toEqual({ skus: ["CCC-3"], total: 1 });
        // Two filters are both held.
        expect(await found(app, "status=live&stock=5")).toEqual({
          skus: ["AAA-1", "CCC-3"],
          total: 2,
        });
        // A page is a slice of what was found, and the total is of what was found.
        expect(await found(app, "stock=5&limit=1&offset=1")).toEqual({ skus: ["CCC-3"], total: 2 });
        expect(await found(app, "limit=2")).toEqual({ skus: ["AAA-1", "BBB-2"], total: 5 });
      });

      it("holds a value the schema filled in like one that was sent", async () => {
        const app = await shelved();

        expect(await found(app, "stock=0")).toEqual({ skus: ["BBB-2"], total: 1 });
        expect(await found(app, "stock=0&status=draft")).toEqual({ skus: ["BBB-2"], total: 1 });
        expect(await found(app, "stock=0&status=live")).toEqual({ skus: [], total: 0 });
      });

      it("reads a value the way a query spells it", async () => {
        const app = await shelved();

        // A plus is a space, and a percent sign starts a byte of UTF-8.
        expect(await found(app, "name=Caf%C3%A9+%26+Co%2B")).toEqual({ skus: ["EEE-5"], total: 1 });
        expect(await found(app, "stock=007")).toEqual({ skus: ["DDD-4", "EEE-5"], total: 2 });
        expect(await found(app, "stock=-0")).toEqual({ skus: ["BBB-2"], total: 1 });
      });

      it("finds nothing, and says so, for a value no record holds", async () => {
        const app = await shelved();
        const nothing = { skus: [], total: 0 };

        expect(await found(app, "status=sold")).toEqual(nothing);
        expect(await found(app, "name=")).toEqual(nothing);
        expect(await found(app, "stock=-1")).toEqual(nothing);
        // Past 32 bits, in a column that is 32 bits wide: nothing there is
        // equal to it, and asking is not an error.
        expect(await found(app, "stock=4294967296")).toEqual(nothing);
        expect(await found(app, "stock=9007199254740991")).toEqual(nothing);
      });

      it("refuses a parameter the list does not have, and does not pass it over", async () => {
        const app = await shelved();

        expect(await refused(app, "colour=red")).toEqual(invalid(["colour", UNKNOWN]));
        // A field of the record that a list is not narrowed to one value of: a
        // fraction, a list, a date, a stamp. Three of them have a range, and
        // their bare names are still no parameter of this list.
        expect(await refused(app, "price=9.5")).toEqual(invalid(["price", UNKNOWN]));
        expect(await refused(app, "tags=new")).toEqual(invalid(["tags", UNKNOWN]));
        expect(await refused(app, "releasedOn=2026-01-01")).toEqual(
          invalid(["releasedOn", UNKNOWN]),
        );
        expect(await refused(app, "createdAt=x")).toEqual(invalid(["createdAt", UNKNOWN]));
        // A name is itself and nothing a parser makes of it.
        expect(await refused(app, "name[a]=b")).toEqual(invalid(["name[a]", UNKNOWN]));
        expect(await refused(app, "Name=Widget")).toEqual(invalid(["Name", UNKNOWN]));
        expect(await refused(app, "constructor=x")).toEqual(invalid(["constructor", UNKNOWN]));
        expect(await refused(app, "__proto__=x")).toEqual(invalid(["__proto__", UNKNOWN]));
        expect(await refused(app, "=x")).toEqual(invalid(["", UNKNOWN]));
      });

      it("refuses a value its field could not hold", async () => {
        const app = await shelved();
        const whole = "Must be a whole number";

        await ["five", "", "5.0", "+5", " 5", "1e3", "0x5", "9007199254740992", "٥"].reduce<
          Promise<void>
        >(async (previous, value) => {
          await previous;
          expect(await refused(app, `stock=${encodeURIComponent(value)}`)).toEqual(
            invalid(["stock", whole]),
          );
        }, Promise.resolve());

        expect(await refused(app, "name=a&name=b")).toEqual(
          invalid(["name", "Given more than once"]),
        );
        expect(await refused(app, "name=Widget&name=Widget")).toEqual(
          invalid(["name", "Given more than once"]),
        );
        expect(await refused(app, "name=a%00b")).toEqual(
          invalid(["name", "Holds a character that cannot be stored"]),
        );
      });

      it("says everything that is wrong with a query, in the order it was asked", async () => {
        const app = await shelved();

        expect(await refused(app, "colour=red&stock=x&limit=2&name=a&status=live&name=b")).toEqual(
          invalid(
            ["colour", UNKNOWN],
            ["stock", "Must be a whole number"],
            ["name", "Given more than once"],
          ),
        );
      });

      it("reads true and false, and holds a blank as no value at all", async () => {
        const app = await framework.meetings(backend.meetings());
        const titles = async (query: string): Promise<readonly string[]> => {
          const listed = await send(app, "GET", `/meetings?${query}`);

          expect(listed.status).toBe(200);
          return (listed.body as { items: readonly MeetingWire[] }).items.map(
            (meeting) => meeting.title,
          );
        };

        await send(app, "POST", "/meetings", { ...validMeeting, title: "Standup", online: true });
        await aMoment();
        // `online` is filled in as false, and `room` as null.
        await send(app, "POST", "/meetings", { ...validMeeting, title: "Review" });
        await aMoment();
        await send(app, "POST", "/meetings", { ...validMeeting, title: "Retro", room: "Attic" });

        expect(await titles("online=true")).toEqual(["Standup"]);
        expect(await titles("online=false")).toEqual(["Review", "Retro"]);
        expect(await titles("room=Attic")).toEqual(["Retro"]);
        // No room is not a room called "": nothing is equal to a blank.
        expect(await titles("room=")).toEqual([]);
        expect(await titles("room=null")).toEqual([]);

        await ["1", "TRUE", "yes", ""].reduce<Promise<void>>(async (previous, value) => {
          await previous;

          const listed = await send(app, "GET", `/meetings?online=${value}`);

          expect(listed.status).toBe(422);
          expect(listed.body).toEqual(invalid(["online", "Must be true or false"]));
        }, Promise.resolve());
      });
    });
    describe("a list narrowed to the records whose text contains some", () => {
      const UNKNOWN = "Not something this list can be narrowed by";
      const LONG = "Must be at most 200 characters";
      // Made in the order of their keys, a moment apart, so that the list's
      // own order is the order they are written in.
      const shelf = [
        { ...validProduct, sku: "M-1", name: "milk chocolate", stock: 2 },
        { ...validProduct, sku: "M-2", name: "Oat MILK drink", stock: 7 },
        { ...validProduct, sku: "M-3", name: "Buttermilk", stock: 9, status: "draft" },
        { ...validProduct, sku: "M-4", name: "Silk", stock: 9 },
        // An e with an acute accent, and its capital: the one is not the other.
        { ...validProduct, sku: "M-5", name: "Caf\u00e9 au lait", stock: 1 },
        { ...validProduct, sku: "M-6", name: "CAF\u00c9 NOIR", stock: 1 },
        // What a pattern, an escape or a quote would make something of.
        { ...validProduct, sku: "M-7", name: "100% pure_tea \\ 'leaf'", stock: 1 },
      ];
      const shelved = async (): Promise<Ask> => {
        const app = await framework.products(backend.products());

        await shelf.reduce<Promise<void>>(async (previous, product) => {
          await previous;
          expect((await send(app, "POST", "/products", product)).status).toBe(201);
          await aMoment();
        }, Promise.resolve());

        return app;
      };
      const skus = async (app: Ask, query: string): Promise<readonly string[]> => {
        const listed = await send(app, "GET", `/products?${query}`);
        const page = listed.body as ProductPage;

        expect(listed.status, query).toBe(200);
        expect(page.total, query).toBe(page.items.length);
        return page.items.map((product: Product) => product.sku);
      };
      const asked = (text: string): string => `name.contains=${encodeURIComponent(text)}`;
      const invalid = (...issues: readonly (readonly [path: string, message: string])[]) => ({
        error: "invalid",
        issues: issues.map(([path, message]) => ({ path, message })),
      });
      const refused = async (app: Ask, query: string): Promise<unknown> => {
        const listed = await send(app, "GET", `/products?${query}`);

        expect(listed.status, query).toBe(422);
        return listed.body;
      };

      it("finds the text at the start, in the middle and at the end", async () => {
        const app = await shelved();

        expect(await skus(app, asked("milk"))).toEqual(["M-1", "M-2", "M-3"]);
        expect(await skus(app, asked("chocolate"))).toEqual(["M-1"]);
        expect(await skus(app, asked("k d"))).toEqual(["M-2"]);
        expect(await skus(app, asked("ilk"))).toEqual(["M-1", "M-2", "M-3", "M-4"]);
        // The whole of it, and more than all of it.
        expect(await skus(app, asked("Buttermilk"))).toEqual(["M-3"]);
        expect(await skus(app, asked("Buttermilks"))).toEqual([]);
        // A key the client mints is text like any other.
        expect(await skus(app, "sku.contains=m-")).toHaveLength(7);
      });

      it("matches A to Z in either case, on either side, and folds nothing else", async () => {
        const app = await shelved();

        expect(await skus(app, asked("MiLK"))).toEqual(["M-1", "M-2", "M-3"]);
        expect(await skus(app, asked("caf"))).toEqual(["M-5", "M-6"]);
        // An accented letter is itself and nothing else, whichever is asked.
        expect(await skus(app, asked("caf\u00e9"))).toEqual(["M-5"]);
        expect(await skus(app, asked("CAF\u00c9"))).toEqual(["M-6"]);
        expect(await skus(app, asked("caf\u00c9"))).toEqual(["M-6"]);
        // Nor is a letter that some ways of folding make an ASCII one.
        expect(await skus(app, asked("\u212aaf"))).toEqual([]);
        expect(await skus(app, asked("\u017filk"))).toEqual([]);
        // Nor is the text normalised: an e and a combining accent is two
        // characters, which no record holds.
        expect(await skus(app, asked("cafe\u0301"))).toEqual([]);
      });

      it("reads nothing in the asked text as a pattern", async () => {
        const app = await shelved();

        expect(await skus(app, asked("%"))).toEqual(["M-7"]);
        expect(await skus(app, asked("_"))).toEqual(["M-7"]);
        expect(await skus(app, asked("\\"))).toEqual(["M-7"]);
        expect(await skus(app, asked("'leaf'"))).toEqual(["M-7"]);
        expect(await skus(app, asked("0%_"))).toEqual([]);
        expect(await skus(app, asked("m%k"))).toEqual([]);
      });

      it("finds every record that holds the field with empty text, and none that does not", async () => {
        const app = await shelved();

        expect(await skus(app, asked(""))).toHaveLength(7);

        const meetings = await framework.meetings(backend.meetings());
        const titles = async (query: string): Promise<readonly string[]> => {
          const listed = await send(meetings, "GET", `/meetings?${query}`);

          expect(listed.status, query).toBe(200);
          return (listed.body as { items: readonly MeetingWire[] }).items.map(
            (meeting) => meeting.title,
          );
        };

        await send(meetings, "POST", "/meetings", { ...validMeeting, title: "Review" });
        await aMoment();
        await send(meetings, "POST", "/meetings", {
          ...validMeeting,
          title: "Retro",
          room: "Attic",
        });

        // `room` is null in the one, and null contains nothing, not even "".
        expect(await titles("room.contains=")).toEqual(["Retro"]);
        expect(await titles("room.contains=TT")).toEqual(["Retro"]);
        expect(await titles("room.contains=null")).toEqual([]);
        expect(await titles("title.contains=re")).toEqual(["Review", "Retro"]);
      });

      it("narrows with every filter and range beside it, and the field's own value", async () => {
        const app = await shelved();

        expect(await skus(app, `${asked("milk")}&stock.from=5`)).toEqual(["M-2", "M-3"]);
        expect(await skus(app, `${asked("milk")}&stock.from=5&status=live`)).toEqual(["M-2"]);
        expect(await skus(app, `${asked("milk")}&name=Buttermilk`)).toEqual(["M-3"]);
        expect(await skus(app, `${asked("oat")}&name=Buttermilk`)).toEqual([]);
        // A page of what was found, counted as the whole of it: `skus` holds the
        // count to the page, which a limit does not.
        const sorted = (await send(app, "GET", `/products?${asked("milk")}&sort=-stock&limit=2`))
          .body as ProductPage;

        expect(sorted.items.map((product: Product) => product.sku)).toEqual(["M-3", "M-2"]);
        expect(sorted.total).toBe(3);
      });

      it("narrows a list asked for as CSV alike", async () => {
        const app = await shelved();
        const response = await app(`/products?${asked("MILK")}&stock.to=7`, {
          headers: { accept: "text/csv" },
        });
        const rows = (await response.text()).split("\r\n").filter((row) => row !== "");

        expect(response.status).toBe(200);
        expect(response.headers.get("x-total-count")).toBe("2");
        expect(rows.slice(1).map((row) => row.split(",")[0])).toEqual(["M-1", "M-2"]);
      });

      it("refuses what it cannot look for, in the words every list uses", async () => {
        const app = await shelved();

        expect(await refused(app, `${asked("a")}&${asked("b")}`)).toEqual(
          invalid(["name.contains", "Given more than once"]),
        );
        // A choice, a day, a point in time and a number have no `.contains`,
        // and nor has a field the list does not have.
        expect(
          await refused(
            app,
            "status.contains=l&releasedOn.contains=2&createdAt.contains=2&stock.contains=1&nope.contains=x",
          ),
        ).toEqual(
          invalid(
            ["status.contains", UNKNOWN],
            ["releasedOn.contains", UNKNOWN],
            ["createdAt.contains", UNKNOWN],
            ["stock.contains", UNKNOWN],
            ["nope.contains", UNKNOWN],
          ),
        );
        expect(await refused(app, asked("a\u0000b"))).toEqual(
          invalid(["name.contains", "Holds a character that cannot be stored"]),
        );
        // Two hundred characters, counted as code points, and no more.
        expect(await skus(app, asked("m".repeat(200)))).toEqual([]);
        expect(await skus(app, asked("\u{1F600}".repeat(200)))).toEqual([]);
        expect(await refused(app, asked("m".repeat(201)))).toEqual(
          invalid(["name.contains", LONG]),
        );
        expect(await refused(app, asked("\u{1F600}".repeat(201)))).toEqual(
          invalid(["name.contains", LONG]),
        );
      });
    });
    describe("a list in the order that was asked for", () => {
      const UNSORTABLE = "Not something this list can be sorted by";
      // Made in this order, a few milliseconds apart, which is the order of
      // neither the keys nor anything else they hold.
      const shelf = [
        {
          sku: "S-3",
          name: "B",
          price: 0,
          stock: 7,
          status: "live",
          tags: [],
          releasedOn: "2027-01-01",
        },
        {
          sku: "S-1",
          name: "￮",
          price: 5,
          stock: 2,
          status: "retired",
          tags: [],
          releasedOn: "2026-02-01",
        },
        // `stock` is not sent, so what is held is what the schema fills in: 0.
        { sku: "S-5", name: "Z", price: 0.5, status: "live", tags: [], releasedOn: "2025-12-31" },
        { sku: "S-2", name: "😀", price: 0, stock: 7, status: "draft", tags: [], releasedOn: null },
        // No day at all, which is as blank as the null above.
        { sku: "S-4", name: "a", price: 5, stock: 7, status: "live", tags: [] },
      ];
      const shelved = async (): Promise<Ask> => {
        const app = await framework.products(backend.products());

        await shelf.reduce<Promise<void>>(async (previous, product) => {
          await previous;
          expect((await send(app, "POST", "/products", product)).status).toBe(201);
          await aMoment();
        }, Promise.resolve());

        return app;
      };
      const skus = async (app: Ask, query: string): Promise<readonly string[]> => {
        const listed = await send(app, "GET", `/products?${query}`);

        expect(listed.status).toBe(200);
        expect((listed.body as ProductPage).total).toBe(shelf.length);
        return (listed.body as ProductPage).items.map((product: Product) => product.sku);
      };
      const refused = async (app: Ask, query: string): Promise<unknown> => {
        const listed = await send(app, "GET", `/products?${query}`);

        expect(listed.status).toBe(422);
        return listed.body;
      };
      const invalid = (...issues: readonly (readonly [path: string, message: string])[]) => ({
        error: "invalid",
        issues: issues.map(([path, message]) => ({ path, message })),
      });

      it("goes by the field named, smallest first, and by key where two are equal", async () => {
        const app = await shelved();

        expect(await skus(app, "sort=sku")).toEqual(["S-1", "S-2", "S-3", "S-4", "S-5"]);
        // Two at 0 and two at 5, each pair in the order of its keys.
        expect(await skus(app, "sort=price")).toEqual(["S-2", "S-3", "S-5", "S-1", "S-4"]);
        // The one that sent no stock holds 0, and three hold 7.
        expect(await skus(app, "sort=stock")).toEqual(["S-5", "S-1", "S-2", "S-3", "S-4"]);
        // A choice goes by its text, and not by where the schema lists it.
        expect(await skus(app, "sort=status")).toEqual(["S-2", "S-3", "S-4", "S-5", "S-1"]);
      });

      it("goes from the top with a minus sign, and still by key where two are equal", async () => {
        const app = await shelved();

        expect(await skus(app, "sort=-sku")).toEqual(["S-5", "S-4", "S-3", "S-2", "S-1"]);
        // Not the list above reversed: the two at 5 and the two at 0 are each
        // still in the order of their keys.
        expect(await skus(app, "sort=-price")).toEqual(["S-1", "S-4", "S-5", "S-2", "S-3"]);
        expect(await skus(app, "sort=-stock")).toEqual(["S-2", "S-3", "S-4", "S-1", "S-5"]);
        expect(await skus(app, "sort=-status")).toEqual(["S-1", "S-3", "S-4", "S-5", "S-2"]);
      });

      it("puts text in the order of its code points, which is one order everywhere", async () => {
        const app = await shelved();

        // Capitals, then small letters, then the full-width sign, then the
        // emoji: by UTF-16 unit the emoji would come before the sign, and by
        // most databases' own collation the capitals would be among the small
        // letters.
        expect(await skus(app, "sort=name")).toEqual(["S-3", "S-5", "S-4", "S-1", "S-2"]);
        expect(await skus(app, "sort=-name")).toEqual(["S-2", "S-1", "S-4", "S-5", "S-3"]);
      });

      it("puts a record that holds nothing in the field last, whichever way the rest go", async () => {
        const app = await shelved();

        // A null and a field left out are both nothing, and come in the order
        // of their keys. Left to itself a database puts them first when the
        // rest are descending.
        expect(await skus(app, "sort=releasedOn")).toEqual(["S-5", "S-1", "S-3", "S-2", "S-4"]);
        expect(await skus(app, "sort=-releasedOn")).toEqual(["S-3", "S-1", "S-5", "S-2", "S-4"]);
      });

      it("goes by what the server stamped, which is how the newest come first", async () => {
        const app = await shelved();
        const made = shelf.map((product) => product.sku);

        expect(await skus(app, "sort=createdAt")).toEqual(made);
        expect(await skus(app, "sort=-createdAt")).toEqual([...made].reverse());
        // With no order asked for the list is in its own, as it always was.
        expect(await skus(app, "limit=50")).toEqual(made);

        await aMoment();
        await send(app, "PUT", "/products/S-1", { ...shelf[1], price: 6 });

        expect((await skus(app, "sort=-updatedAt"))[0]).toBe("S-1");
        expect((await skus(app, "sort=updatedAt")).at(-1)).toBe("S-1");
      });

      it("pages through a sorted list without repeating a record or skipping one", async () => {
        const app = await shelved();
        const pages = await [0, 2, 4].reduce<Promise<readonly string[]>>(
          async (previous, offset) => [
            ...(await previous),
            ...(await skus(app, `sort=-price&limit=2&offset=${offset}`)),
          ],
          Promise.resolve([]),
        );

        expect(pages).toEqual(await skus(app, "sort=-price"));
      });

      it("sorts what a filter left, and counts those", async () => {
        const app = await shelved();
        const listed = await send(app, "GET", "/products?status=live&sort=-stock");

        expect(listed.status).toBe(200);
        expect((listed.body as ProductPage).total).toBe(3);
        expect((listed.body as ProductPage).items.map((product: Product) => product.sku)).toEqual([
          "S-3",
          "S-4",
          "S-5",
        ]);
      });

      it("refuses an order it cannot go by, and does not list in another", async () => {
        const app = await shelved();

        await [
          // Nothing named, and nothing named after the sign.
          "sort=",
          "sort=-",
          // Not a field; a field with no order; a field in another case; a
          // second sign, which is part of no name.
          "sort=colour",
          "sort=tags",
          "sort=Name",
          "sort=--name",
          "sort=name,price",
          "sort=constructor",
        ].reduce<Promise<void>>(async (previous, query) => {
          await previous;
          expect(await refused(app, query)).toEqual(invalid(["sort", UNSORTABLE]));
        }, Promise.resolve());

        expect(await refused(app, "sort=name&sort=price")).toEqual(
          invalid(["sort", "Given more than once"]),
        );
        // The parameter has a case too, and in another one it is not this list's.
        expect(await refused(app, "Sort=name")).toEqual(
          invalid(["Sort", "Not something this list can be narrowed by"]),
        );
      });

      it("says what is wrong with the order after what is wrong with the rest", async () => {
        const app = await shelved();

        expect(await refused(app, "sort=nope&colour=red&stock=x")).toEqual(
          invalid(
            ["colour", "Not something this list can be narrowed by"],
            ["stock", "Must be a whole number"],
            ["sort", UNSORTABLE],
          ),
        );
      });

      it("puts points in time in order to the millisecond, which is all a record shows", async () => {
        const app = await framework.orders(backend.orders());
        // Five moments inside one millisecond, each later than the one before.
        // A column keeps them apart and a record shows them as one, so what a
        // list shows as equal has to come in the order of its keys, which for
        // minted keys is not the order these were made in.
        const ids = await ["0001", "0003", "0005", "0007", "0009"].reduce<
          Promise<readonly string[]>
        >(async (previous, fraction) => {
          const made = await previous;
          const created = await send(app, "POST", "/orders", {
            ...validOrder,
            placedAt: `2026-11-27T10:00:00.${fraction}Z`,
          });

          expect(created.status).toBe(201);
          return [...made, (created.body as Order).id];
        }, Promise.resolve([]));
        const listed = async (query: string): Promise<readonly string[]> =>
          ((await send(app, "GET", `/orders?${query}`)).body as OrderPage).items.map(
            (order) => order.id,
          );

        // And one a millisecond before them all. Without it the order asked
        // for is the order of keys both ways, which is the order this list is
        // in anyway, and a repository that never read `sort` would pass.
        const earlier = (
          (
            await send(app, "POST", "/orders", {
              ...validOrder,
              placedAt: "2026-11-27T09:59:59.999Z",
            })
          ).body as Order
        ).id;

        expect(await listed("sort=placedAt")).toEqual([earlier, ...[...ids].sort()]);
        expect(await listed("sort=-placedAt")).toEqual([...[...ids].sort(), earlier]);
      });

      it("sorts a date the app holds as a Date, a true-or-false and a blank default", async () => {
        const app = await framework.meetings(backend.meetings());
        const titles = async (query: string): Promise<readonly string[]> => {
          const listed = await send(app, "GET", `/meetings?${query}`);

          expect(listed.status).toBe(200);
          return (listed.body as { items: readonly MeetingWire[] }).items.map(
            (meeting) => meeting.title,
          );
        };

        await send(app, "POST", "/meetings", { ...validMeeting, title: "Standup", online: true });
        // Six in the morning, UTC, the day before: an instant is compared as
        // one, wherever its text says it was.
        await send(app, "POST", "/meetings", {
          title: "Review",
          startsAt: "2026-11-26T08:00:00+02:00",
        });
        await send(app, "POST", "/meetings", {
          title: "Retro",
          startsAt: "2026-11-27T09:00:00Z",
          room: "Attic",
        });

        expect(await titles("sort=startsAt")).toEqual(["Review", "Retro", "Standup"]);
        expect(await titles("sort=-startsAt")).toEqual(["Standup", "Retro", "Review"]);
        expect(await titles("sort=title")).toEqual(["Retro", "Review", "Standup"]);
        // False before true.
        expect((await titles("sort=online")).at(-1)).toBe("Standup");
        expect((await titles("sort=-online"))[0]).toBe("Standup");
        // The one meeting with a room is first both ways: the two without
        // come after it, whichever way the rooms are going.
        expect((await titles("sort=room"))[0]).toBe("Retro");
        expect((await titles("sort=-room"))[0]).toBe("Retro");
      });
    });
    describe("a list read on from a cursor", () => {
      const UNREADABLE = "Not a cursor this list gave";
      const OTHER_ORDER = "Made for another order than the one asked for";
      // Made in this order, a few milliseconds apart, which is the order of
      // neither the keys nor anything else they hold. Two hold no day: a null
      // and a field left out, which are one blank. Two pairs are level in
      // `price`, so that a page can end between two records the order calls
      // equal.
      const shelf = [
        {
          sku: "S-3",
          name: "B",
          price: 0,
          stock: 7,
          status: "live",
          tags: [],
          releasedOn: "2027-01-01",
        },
        {
          sku: "S-1",
          name: "￮",
          price: 5,
          stock: 2,
          status: "retired",
          tags: [],
          releasedOn: "2026-02-01",
        },
        { sku: "S-5", name: "Z", price: 0.5, status: "live", tags: [], releasedOn: "2025-12-31" },
        { sku: "S-2", name: "😀", price: 0, stock: 7, status: "draft", tags: [], releasedOn: null },
        { sku: "S-4", name: "a", price: 5, stock: 7, status: "live", tags: [] },
      ];
      const made = shelf.map((product) => product.sku);
      const shelved = async (): Promise<Ask> => {
        const app = await framework.products(backend.products());

        await shelf.reduce<Promise<void>>(async (previous, product) => {
          await previous;
          expect((await send(app, "POST", "/products", product)).status).toBe(201);
          await aMoment();
        }, Promise.resolve());

        return app;
      };
      /** A query from its parts, the ones that are nothing left out. */
      const asked = (...parts: readonly string[]): string =>
        `/products?${parts.filter((part) => part !== "").join("&")}`;
      const pageOf = async (app: Ask, ...parts: readonly string[]): Promise<ProductPage> => {
        const listed = await send(app, "GET", asked(...parts));

        expect(listed.status).toBe(200);
        return listed.body as ProductPage;
      };
      /** A cursor, written as the routes write one: a JSON list, in hexadecimal. */
      const cursor = (...listed: readonly unknown[]): string =>
        Buffer.from(JSON.stringify(listed), "utf8").toString("hex");
      /**
       * Every page of a list, each read on from where the one before it said
       * the next starts, until one says nothing. Each is held to what a page
       * is on the way: no longer than was asked for, never empty with more to
       * come, and counting every record of the list wherever it starts.
       */
      const walked = async (
        app: Ask,
        query: string,
        limit: number,
        total: number,
        after?: string,
      ): Promise<readonly (readonly string[])[]> => {
        const page = await pageOf(
          app,
          query,
          `limit=${limit}`,
          after === undefined ? "" : `after=${after}`,
        );
        const skus = page.items.map((product: Product) => product.sku);

        expect(page.total).toBe(total);
        expect(skus.length).toBeLessThanOrEqual(limit);
        // A page that says another follows it is a full one.
        expect(page.next === undefined || skus.length === limit).toBe(true);

        return page.next === undefined
          ? [skus]
          : [skus, ...(await walked(app, query, limit, total, page.next))];
      };
      const refused = async (app: Ask, ...parts: readonly string[]): Promise<unknown> => {
        const listed = await send(app, "GET", asked(...parts));

        expect(listed.status).toBe(422);
        return listed.body;
      };
      const invalid = (...issues: readonly (readonly [path: string, message: string])[]) => ({
        error: "invalid",
        issues: issues.map(([path, message]) => ({ path, message })),
      });

      it("reads the whole list in its own order, every record once", async () => {
        const app = await shelved();
        const pages = await walked(app, "", 2, shelf.length);

        // The oldest first, two at a time, and the last page is the one that
        // says nothing follows it.
        expect(pages).toEqual([["S-3", "S-1"], ["S-5", "S-2"], ["S-4"]]);
        expect((await walked(app, "", 1, shelf.length)).flat()).toEqual(made);
        expect((await walked(app, "", 3, shelf.length)).flat()).toEqual(made);
      });

      it("says a page follows exactly when a record does", async () => {
        const app = await shelved();

        // Four of five leaves one, and five of five leaves none: a full page
        // is not by itself a reason to ask again.
        expect((await pageOf(app, "limit=4")).next).toEqual(expect.any(String));
        expect(await pageOf(app, "limit=5")).not.toHaveProperty("next");
        expect(await pageOf(app, "limit=50")).not.toHaveProperty("next");
        // By offset as well: a page says where the next starts however it was
        // itself found.
        expect((await pageOf(app, "limit=2", "offset=2")).next).toEqual(expect.any(String));
        expect(await pageOf(app, "limit=2", "offset=3")).not.toHaveProperty("next");
        // And of what a filter left, not of the whole list.
        expect((await pageOf(app, "status=live", "limit=2")).next).toEqual(expect.any(String));
        expect(await pageOf(app, "status=live", "limit=3")).not.toHaveProperty("next");
      });

      it("reads a list sorted by a field some records leave empty, smallest first", async () => {
        const app = await shelved();
        const pages = await walked(app, "sort=releasedOn", 2, shelf.length);

        // The three with a day in the calendar's order, then the two without
        // in the order of their keys. The second page ends on a record that
        // holds nothing, and the third starts after it by key alone.
        expect(pages).toEqual([["S-5", "S-1"], ["S-3", "S-2"], ["S-4"]]);
        // Every place a page can end: after a day, after the last day, and
        // between the two that hold none.
        expect((await walked(app, "sort=releasedOn", 1, shelf.length)).flat()).toEqual(
          pages.flat(),
        );
        expect((await walked(app, "sort=releasedOn", 3, shelf.length)).flat()).toEqual(
          pages.flat(),
        );
      });

      it("reads one largest first, the records that leave it empty still last", async () => {
        const app = await shelved();
        const pages = await walked(app, "sort=-releasedOn", 2, shelf.length);

        expect(pages).toEqual([["S-3", "S-1"], ["S-5", "S-2"], ["S-4"]]);
        expect((await walked(app, "sort=-releasedOn", 1, shelf.length)).flat()).toEqual(
          pages.flat(),
        );
        expect((await walked(app, "sort=-releasedOn", 3, shelf.length)).flat()).toEqual(
          pages.flat(),
        );
      });

      it("reads every order the list can be in as an offset does", async () => {
        const app = await shelved();
        const orders = [
          // The key, which is the whole of its order, both ways.
          "sort=sku",
          "sort=-sku",
          // Text by code point.
          "sort=name",
          "sort=-name",
          // Records level in the field, each pair in the order of its keys.
          "sort=price",
          "sort=-price",
          "sort=stock",
          "sort=-stock",
          "sort=status",
          "sort=-status",
          // A point in time, to the millisecond.
          "sort=createdAt",
          "sort=-createdAt",
        ];

        await orders.reduce<Promise<void>>(async (previous, order) => {
          await previous;

          const whole = (await pageOf(app, order)).items.map((product: Product) => product.sku);

          await [1, 2, 3].reduce<Promise<void>>(async (before, limit) => {
            await before;
            expect(
              (await walked(app, order, limit, shelf.length)).flat(),
              `${order}, ${limit} at a time`,
            ).toEqual(whole);
          }, Promise.resolve());
        }, Promise.resolve());
      });

      it("reads on through what a filter left, and counts that", async () => {
        const app = await shelved();

        // Three are live. The total is of those, on every page.
        expect(await walked(app, "status=live&sort=name", 2, 3)).toEqual([["S-3", "S-5"], ["S-4"]]);
        expect(await walked(app, "price.from=1", 1, 2)).toEqual([["S-1"], ["S-4"]]);
      });

      it("shows once every record that was there when records are made between two pages", async () => {
        const app = await shelved();
        const first = await pageOf(app, "sort=name", "limit=2");

        expect(first.items.map((product: Product) => product.sku)).toEqual(["S-3", "S-5"]);

        // One that sorts before everything already read, and one that sorts
        // after it.
        const early = { sku: "S-0", name: "A", price: 1, status: "live", tags: [] };
        const late = { sku: "S-9", name: "b", price: 1, status: "live", tags: [] };

        expect((await send(app, "POST", "/products", early)).status).toBe(201);
        expect((await send(app, "POST", "/products", late)).status).toBe(201);

        // By offset the second page starts one record late: the new first
        // record pushed every other along, and `S-5` is shown again.
        expect(
          (await pageOf(app, "sort=name", "limit=2", "offset=2")).items.map(
            (product: Product) => product.sku,
          ),
        ).toEqual(["S-5", "S-4"]);

        // By cursor it starts after the record the first page ended at. What
        // was made before that place is not in what follows, and what was made
        // after it is, once, where the order puts it.
        const rest = await walked(app, "sort=name", 2, shelf.length + 2, first.next);

        expect(rest).toEqual([
          ["S-4", "S-9"],
          ["S-1", "S-2"],
        ]);
      });

      it("does the same in the list's own order, where a record made a moment later comes last", async () => {
        const app = await shelved();
        const first = await pageOf(app, "limit=2");

        expect(first.items.map((product: Product) => product.sku)).toEqual(["S-3", "S-1"]);
        // The moment is what puts the new record last, and not that it is
        // new: the order is by when a record was stamped and then by key. One
        // made in the same millisecond as the place reached, under a smaller
        // key, would be behind it and not shown, and so would one a database
        // stamped at the start of a transaction that began earlier. A list
        // read by cursor promises the records that were there, and no more.
        await aMoment();
        expect(
          (
            await send(app, "POST", "/products", {
              sku: "S-0",
              name: "New",
              price: 1,
              status: "live",
              tags: [],
            })
          ).status,
        ).toBe(201);

        expect(await walked(app, "", 2, shelf.length + 1, first.next)).toEqual([
          ["S-5", "S-2"],
          ["S-4", "S-0"],
        ]);
      });

      it("shows a record again, or not at all, that a write moves under the sort it is read in", async () => {
        const app = await shelved();
        const first = await pageOf(app, "sort=price", "limit=2");
        const priced = (sku: string, price: number) => ({
          sku,
          name: "Moved",
          price,
          status: "live",
          tags: [],
        });

        // The two at 0, in the order of their keys.
        expect(first.items.map((product: Product) => product.sku)).toEqual(["S-2", "S-3"]);
        // One already shown is priced past the place reached, and one not yet
        // shown is priced level with it under a smaller key, which is behind
        // it. Both were there throughout: what a list read by cursor promises
        // is of a record no write moves in its order.
        expect((await send(app, "PUT", "/products/S-2", priced("S-2", 9))).status).toBe(200);
        expect((await send(app, "PUT", "/products/S-1", priced("S-1", 0))).status).toBe(200);

        expect(await walked(app, "sort=price", 2, shelf.length, first.next)).toEqual([
          ["S-5", "S-4"],
          ["S-2"],
        ]);
      });

      it("makes no cursor for a list sorted by text with no small maximum, which is read on by offset", async () => {
        const BY_OFFSET = "Cannot be given in this order, which is read on by offset";
        const app = await framework.books(backend.books());
        // A book's title has no maximum length, and a cursor would hold the
        // whole of it: 9,000 characters would be a `next` of 18,000, which no
        // request's head has room for. So no page in that order gives one.
        const titles = ["B", "x".repeat(9_000), "A"];

        await titles.reduce<Promise<void>>(async (previous, title) => {
          await previous;
          expect((await send(app, "POST", "/books", { ...validBook, title })).status).toBe(201);
        }, Promise.resolve());

        const page = async (...parts: readonly string[]): Promise<BookPage> => {
          const listed = await send(app, "GET", `/books?${parts.join("&")}`);

          expect(listed.status).toBe(200);
          return listed.body as BookPage;
        };
        const refusal = async (...parts: readonly string[]): Promise<unknown> => {
          const listed = await send(app, "GET", `/books?${parts.join("&")}`);

          expect(listed.status).toBe(422);
          return listed.body;
        };
        const lengths = (listed: BookPage): readonly number[] =>
          listed.items.map((book: Book) => book.title.length);
        const first = await page("sort=title", "limit=1");

        // Two records follow this page, and it does not say so: `total` does.
        expect(first.items.map((book: Book) => book.title)).toEqual(["A"]);
        expect(first.total).toBe(3);
        expect(first).not.toHaveProperty("next");
        expect(await page("sort=-title", "limit=2")).not.toHaveProperty("next");
        // Read on by offset, to the end, the long title and all.
        expect(lengths(await page("sort=title", "limit=1", "offset=1"))).toEqual([1]);
        expect(lengths(await page("sort=title", "limit=1", "offset=2"))).toEqual([9_000]);

        // The list's own order has a cursor, and so has a sort by the key: a
        // place there holds the key alone, however long a title is.
        const own = (await page("limit=2")).next;

        expect(own).toEqual(expect.any(String));
        expect(own?.length).toBeLessThan(100);
        expect(lengths(await page(`after=${own}`))).toEqual([1]);
        expect((await page("sort=-id", "limit=1")).next).toEqual(expect.any(String));

        // Any `after` under the sort is told how the list is read on: one made
        // under another order, one written by hand for this one, and text
        // that is no cursor. Beside an `offset`, that is what is said.
        expect(await refusal("sort=title", `after=${own}`)).toEqual(invalid(["after", BY_OFFSET]));
        expect(await refusal("sort=-title", `after=${cursor("-title", 1, "A")}`)).toEqual(
          invalid(["after", BY_OFFSET]),
        );
        expect(await refusal("sort=title", "after=next")).toEqual(invalid(["after", BY_OFFSET]));
        expect(await refusal("sort=title", `after=${own}`, "offset=0")).toEqual(
          invalid(["after", "Cannot be given with offset"]),
        );
        // A pattern bounds an ISBN, and nothing reads a pattern for a length.
        expect(await page("sort=isbn", "limit=1")).not.toHaveProperty("next");
      });

      it("makes no cursor in any order for a list whose key is text of any length", async () => {
        const BY_OFFSET = "Cannot be given in this order, which is read on by offset";
        const app = await framework.tags(backend.tags());
        // A tag's slug has no maximum length, and every cursor holds the key
        // of the record a page ended at. This one is a record like any other:
        // its address is 4,200 characters, which a request's head has room
        // for. The cursor for its place would be four times that, which none
        // has. (Not read at its address here: the bare Fastify these routes
        // are registered on stops a path parameter at a hundred characters,
        // which a generated app lifts.)
        const long = "\u0001".repeat(1_400);
        const slugs = ["b", long, "a"];

        await slugs.reduce<Promise<void>>(async (previous, slug) => {
          await previous;
          expect((await send(app, "POST", "/tags", { slug })).status).toBe(201);
        }, Promise.resolve());

        expect(encodeURIComponent(long)).toHaveLength(4_200);
        expect(cursor(null, long).length).toBeGreaterThan(16_384);

        const asked = (...parts: readonly string[]): string =>
          `/tags?${parts.filter((part) => part !== "").join("&")}`;
        const page = async (...parts: readonly string[]): Promise<TagPage> => {
          const listed = await send(app, "GET", asked(...parts));

          expect(listed.status).toBe(200);
          return listed.body as TagPage;
        };
        const refusal = async (...parts: readonly string[]): Promise<unknown> => {
          const listed = await send(app, "GET", asked(...parts));

          expect(listed.status).toBe(422);
          return listed.body;
        };
        // The list's own order, a sort by the key, which holds nothing but
        // the key, and a sort by each other field: no order is spared.
        const orders = [
          "",
          "sort=slug",
          "sort=-slug",
          "sort=displayName",
          "sort=-display_name",
          `sort=${encodeURIComponent("名前")}`,
        ];

        await orders.reduce<Promise<void>>(async (previous, order) => {
          await previous;

          const first = await page(order, "limit=1");
          const read = [
            first,
            await page(order, "limit=1", "offset=1"),
            await page(order, "limit=1", "offset=2"),
          ];

          // Two records follow the first page, and it does not say so:
          // `total` does, and by `offset` the list is read to its end.
          expect(first.total, order).toBe(3);
          expect(first, order).not.toHaveProperty("next");
          expect(read.flatMap((each) => each.items.map((tag: Tag) => tag.slug)).sort()).toEqual(
            [...slugs].sort(),
          );
          // Any `after` is told how the list is read on: text that is no
          // cursor, and what a cursor for this order would have been.
          expect(await refusal(order, "after=next"), order).toEqual(invalid(["after", BY_OFFSET]));
          expect(await refusal(order, `after=${cursor(null, "a")}`), order).toEqual(
            invalid(["after", BY_OFFSET]),
          );
        }, Promise.resolve());

        // Given twice, and given beside an `offset`, it is refused for that,
        // as under any order that has no cursor.
        expect(await refusal("after=aa", "after=bb")).toEqual(
          invalid(["after", "Given more than once"]),
        );
        expect(await refusal("after=aa", "offset=0")).toEqual(
          invalid(["after", "Cannot be given with offset"]),
        );
      });

      it("reads on from a place whose record has gone", async () => {
        const app = await shelved();
        const first = await pageOf(app, "sort=-price", "limit=2");

        // The two at 5, in the order of their keys; the page ends at `S-4`.
        expect(first.items.map((product: Product) => product.sku)).toEqual(["S-1", "S-4"]);
        expect((await send(app, "DELETE", "/products/S-4")).status).toBe(204);

        // A cursor names a place, and not a record: what follows where `S-4`
        // was is what followed `S-4`.
        expect(await walked(app, "sort=-price", 2, shelf.length - 1, first.next)).toEqual([
          ["S-5", "S-2"],
          ["S-3"],
        ]);
      });

      it("takes an offset from the list's start or a cursor, and not the two", async () => {
        const app = await shelved();
        const { next } = await pageOf(app, "limit=2");

        expect(await refused(app, `after=${next}`, "offset=0")).toEqual(
          invalid(["after", "Cannot be given with offset"]),
        );
        expect(await refused(app, `after=${next}`, `after=${next}`)).toEqual(
          invalid(["after", "Given more than once"]),
        );
      });

      it("refuses a cursor made under another order", async () => {
        const app = await shelved();
        const own = (await pageOf(app, "limit=2")).next;
        const byName = (await pageOf(app, "sort=name", "limit=2")).next;

        expect(await refused(app, `after=${byName}`)).toEqual(invalid(["after", OTHER_ORDER]));
        expect(await refused(app, "sort=name", `after=${own}`)).toEqual(
          invalid(["after", OTHER_ORDER]),
        );
        // The same field the other way is another order.
        expect(await refused(app, "sort=-name", `after=${byName}`)).toEqual(
          invalid(["after", OTHER_ORDER]),
        );
        // An order that is refused is what is wrong, said alone: there is no
        // order left to read the cursor in.
        expect(await refused(app, "sort=colour", `after=${byName}`)).toEqual(
          invalid(["sort", "Not something this list can be sorted by"]),
        );
        // Beside what is wrong with what narrows the list, as an order's is.
        expect(await refused(app, "colour=red", `after=${byName}`)).toEqual(
          invalid(["colour", "Not something this list can be narrowed by"], ["after", OTHER_ORDER]),
        );
      });

      it("refuses what is no cursor, before any repository is asked", async () => {
        const app = await shelved();
        const unreadable = [
          // Not hexadecimal: empty, other letters, capitals, half a byte.
          "",
          "next",
          cursor(null, "S-1", "2026-01-01T00:00:00.000Z").toUpperCase(),
          `${cursor(null, "S-1", "2026-01-01T00:00:00.000Z")}0`,
          // Hexadecimal, and not UTF-8, or not JSON, or not a list of plain
          // values with an order in front.
          "ff",
          Buffer.from("{", "utf8").toString("hex"),
          Buffer.from("{}", "utf8").toString("hex"),
          Buffer.from('"S-1"', "utf8").toString("hex"),
          cursor(),
          cursor(7, "S-1"),
          cursor(null, ["S-1"], "2026-01-01T00:00:00.000Z"),
          Buffer.from('[null,"S-1","\\ud800"]', "utf8").toString("hex"),
          Buffer.from('[null,"S-1",1e999]', "utf8").toString("hex"),
          // A list for this order with too little in it, or too much.
          cursor(null),
          cursor(null, "S-1"),
          cursor(null, "S-1", "2026-01-01T00:00:00.000Z", "more"),
          // And one with something no record holds there: a key that is not
          // text, text no column takes, a stamp that is not a point in time
          // or is in a year no calendar has.
          cursor(null, 7, "2026-01-01T00:00:00.000Z"),
          cursor(null, null, "2026-01-01T00:00:00.000Z"),
          cursor(null, "S\u00001", "2026-01-01T00:00:00.000Z"),
          cursor(null, "S-1", "yesterday"),
          cursor(null, "S-1", "2026-02-30T00:00:00.000Z"),
          cursor(null, "S-1", "0000-01-01T00:00:00.000Z"),
          cursor(null, "S-1", 1767225600000),
        ];

        await unreadable.reduce<Promise<void>>(async (previous, after) => {
          await previous;
          expect(await refused(app, `after=${after}`), after).toEqual(
            invalid(["after", UNREADABLE]),
          );
        }, Promise.resolve());

        // Under an order, held to what that order's field holds.
        const sorted: readonly (readonly [order: string, after: string])[] = [
          ["sort=price", cursor("price", "S-1", "5")],
          ["sort=releasedOn", cursor("releasedOn", "S-1", "2026-02-30")],
          ["sort=releasedOn", cursor("releasedOn", "S-1", "0000-01-01")],
          ["sort=name", cursor("name", "S-1", "a\u0000")],
          ["sort=name", cursor("name", "S-1", 5)],
          // A sort by the key reads nothing before the key.
          ["sort=sku", cursor("sku", "S-1", "S-1")],
        ];

        await sorted.reduce<Promise<void>>(async (previous, [order, after]) => {
          await previous;
          expect(await refused(app, order, `after=${after}`), after).toEqual(
            invalid(["after", UNREADABLE]),
          );
        }, Promise.resolve());
      });

      it("reads a cursor nobody was given as the place it names, and no more", async () => {
        const app = await shelved();
        const skus = async (...parts: readonly string[]): Promise<readonly string[]> =>
          (await pageOf(app, ...parts)).items.map((product: Product) => product.sku);

        // A cursor is not signed, and one somebody wrote is a place like any
        // other: after "M" by name, where no record is. It finds what a filter
        // could have asked for, and nothing a list would not show.
        expect(await skus("sort=name", `after=${cursor("name", "S-0", "M")}`)).toEqual([
          "S-5",
          "S-4",
          "S-1",
          "S-2",
        ]);
        // Level with a record in the field, it goes by key from there.
        expect(await skus("sort=price", `after=${cursor("price", "S-2", 0)}`)).toEqual([
          "S-3",
          "S-5",
          "S-1",
          "S-4",
        ]);
        // A null is a place among the records that hold nothing.
        expect(await skus("sort=releasedOn", `after=${cursor("releasedOn", "S-3", null)}`)).toEqual(
          ["S-4"],
        );
        expect(
          await skus("sort=-releasedOn", `after=${cursor("-releasedOn", "S-2", null)}`),
        ).toEqual(["S-4"]);
        // Level with a record that holds a day, going down.
        expect(
          await skus("sort=-releasedOn", `after=${cursor("-releasedOn", "S-0", "2026-02-01")}`),
        ).toEqual(["S-1", "S-5", "S-2", "S-4"]);
        // A place after every record has nothing after it, and the list still
        // counts every record.
        expect(await pageOf(app, "sort=sku", `after=${cursor("sku", "ZZZ")}`)).toEqual({
          items: [],
          total: shelf.length,
        });
        // Numbers a record could hold and none does, at either end of what a
        // number is.
        expect(await skus("sort=price", `after=${cursor("price", "S-0", 1e308)}`)).toEqual([]);
        expect(await skus("sort=-price", `after=${cursor("-price", "S-0", 1e308)}`)).toEqual([
          "S-1",
          "S-4",
          "S-5",
          "S-2",
          "S-3",
        ]);
        expect(await skus("sort=stock", `after=${cursor("stock", "S-0", 6.5)}`)).toEqual([
          "S-2",
          "S-3",
          "S-4",
        ]);
        // A point in time finer than a record shows is read as a record's own
        // is, to the millisecond.
        expect(await skus(`after=${cursor(null, "", "2000-01-01T00:00:00.0004999Z")}`)).toEqual(
          made,
        );
        expect(await skus(`after=${cursor(null, "", "9999-12-31T23:59:59.999Z")}`)).toEqual([]);
      });

      it("reads a file on from a cursor as it reads a page", async () => {
        const app = await shelved();
        const { next } = await pageOf(app, "sort=name", "limit=2");
        const response = await app(asked("sort=name", `after=${next}`), {
          headers: { accept: "text/csv" },
        });
        const rows = (await response.text()).trim().split("\r\n").slice(1);

        expect(response.status).toBe(200);
        // The total is of the whole list, as a page's is.
        expect(response.headers.get("x-total-count")).toBe(String(shelf.length));
        expect(rows.map((row) => row.split(",")[0])).toEqual(["S-4", "S-1", "S-2"]);
      });

      it("reads on by a key that is a number, and by one that is a uuid", async () => {
        const seats = await framework.seats(backend.seats());
        const devices = await framework.devices(backend.devices());
        const ids = [
          "c0000000-0000-4000-8000-000000000000",
          "a0000000-0000-4000-8000-000000000000",
          "B0000000-0000-4000-8000-000000000000",
        ];

        await [30, 4, 12, 100].reduce<Promise<void>>(async (previous, number) => {
          await previous;
          expect((await send(seats, "POST", "/seats", { ...validSeat, number })).status).toBe(201);
        }, Promise.resolve());
        await ids.reduce<Promise<void>>(async (previous, id) => {
          await previous;
          expect((await send(devices, "POST", "/devices", { ...validDevice, id })).status).toBe(
            201,
          );
        }, Promise.resolve());

        const numbers = async (query: string): Promise<SeatPage> =>
          (await send(seats, "GET", `/seats?${query}`)).body as SeatPage;
        const first = await numbers("limit=3");
        const down = await numbers("sort=-number&limit=3");

        // As numbers, and not as their digits: 4, 12, 30, 100.
        expect(first.items.map((seat: Seat) => seat.number)).toEqual([4, 12, 30]);
        expect(
          (await numbers(`limit=3&after=${first.next}`)).items.map((seat: Seat) => seat.number),
        ).toEqual([100]);
        expect(
          (await numbers(`sort=-number&limit=3&after=${down.next}`)).items.map(
            (seat: Seat) => seat.number,
          ),
        ).toEqual([4]);
        // A key no seat has, written by hand, and one that is no whole number.
        expect(
          (await numbers(`after=${cursor(null, 12.0)}`)).items.map((seat: Seat) => seat.number),
        ).toEqual([30, 100]);
        expect((await send(seats, "GET", `/seats?after=${cursor(null, 12.5)}`)).status).toBe(422);
        expect((await send(seats, "GET", `/seats?after=${cursor(null, "12")}`)).status).toBe(422);
        expect((await send(seats, "GET", `/seats?after=${cursor(null, 2 ** 53)}`)).status).toBe(
          422,
        );

        const listed = async (query: string): Promise<DevicePage> =>
          (await send(devices, "GET", `/devices?${query}`)).body as DevicePage;
        const one = await listed("limit=1");

        expect(one.items.map((device: Device) => device.id)).toEqual([ids[1]]);
        expect(
          (await listed(`limit=5&after=${one.next}`)).items.map((device: Device) => device.id),
        ).toEqual([ids[2]?.toLowerCase(), ids[0]]);
        // A uuid in capitals is the same place.
        expect(
          (await listed(`after=${cursor(null, ids[2]?.toUpperCase())}`)).items.map(
            (device: Device) => device.id,
          ),
        ).toEqual([ids[0]]);
        expect((await send(devices, "GET", `/devices?after=${cursor(null, "c")}`)).status).toBe(
          422,
        );
      });
    });
    describe("a list narrowed by a uuid its records hold", () => {
      const hub = "abcdef12-1111-4111-8111-00000000000a";
      const paired = {
        ...validDevice,
        id: "a0000000-0000-4000-8000-000000000000",
        name: "Gate",
        pairedWith: hub,
      };
      // Sent in capitals, and held as the number it is.
      const shouted = {
        ...validDevice,
        id: "b0000000-0000-4000-8000-000000000000",
        name: "Barn",
        pairedWith: hub.toUpperCase(),
      };
      const elsewhere = {
        ...validDevice,
        id: "c0000000-0000-4000-8000-000000000000",
        name: "Gate",
        pairedWith: "abcdef12-1111-4111-8111-00000000000b",
      };
      const alone = { ...validDevice, id: "d0000000-0000-4000-8000-000000000000", name: "Gate" };
      const fitted = async (): Promise<Ask> => {
        const app = await framework.devices(backend.devices());

        await [paired, shouted, elsewhere, alone].reduce<Promise<void>>(
          async (previous, device) => {
            await previous;
            expect((await send(app, "POST", "/devices", device)).status).toBe(201);
          },
          Promise.resolve(),
        );

        return app;
      };
      const found = async (
        app: Ask,
        query: string,
      ): Promise<Readonly<{ ids: readonly string[]; total: number }>> => {
        const listed = await send(app, "GET", `/devices?${query}`);
        const page = listed.body as DevicePage;

        expect(listed.status).toBe(200);
        return { ids: page.items.map((device: Device) => device.id), total: page.total };
      };

      it("returns the records that hold that uuid, in whichever case it is asked", async () => {
        const app = await fitted();
        const both = { ids: [paired.id, shouted.id], total: 2 };

        expect(await found(app, `pairedWith=${hub}`)).toEqual(both);
        // A uuid is a number: the same one in capitals finds the same records,
        // in a `uuid` column and in memory alike.
        expect(await found(app, `pairedWith=${hub.toUpperCase()}`)).toEqual(both);
        expect(await found(app, `pairedWith=${elsewhere.pairedWith}`)).toEqual({
          ids: [elsewhere.id],
          total: 1,
        });
        // One nobody holds finds nothing, and is no error.
        expect(await found(app, `pairedWith=${NOWHERE}`)).toEqual({ ids: [], total: 0 });
      });

      it("narrows with the other filters, and pages what is left", async () => {
        const app = await fitted();

        expect(await found(app, `pairedWith=${hub}&name=Gate`)).toEqual({
          ids: [paired.id],
          total: 1,
        });
        expect(await found(app, `pairedWith=${hub}&sort=-id&limit=1`)).toEqual({
          ids: [shouted.id],
          total: 2,
        });
      });

      it("refuses what is no uuid, before any repository is asked", async () => {
        const app = await fitted();
        const refusedFor = async (value: string): Promise<unknown> => {
          const listed = await send(app, "GET", `/devices?pairedWith=${value}`);

          expect(listed.status, value).toBe(422);
          return listed.body;
        };
        const notOne = {
          error: "invalid",
          issues: [{ path: "pairedWith", message: "Must be a uuid" }],
        };

        // A `uuid` column asked for other text answers with an error, where
        // the list in memory would have found nothing: so it is refused here,
        // and by every repository alike.
        expect(await refusedFor("")).toEqual(notOne);
        expect(await refusedFor("hub")).toEqual(notOne);
        expect(await refusedFor(`${hub}0`)).toEqual(notOne);
        expect(await refusedFor(hub.replaceAll("-", ""))).toEqual(notOne);
        expect(await refusedFor(`%7B${hub}%7D`)).toEqual(notOne);
        expect(await refusedFor(`%20${hub}`)).toEqual(notOne);
      });

      it("does not narrow by the key, which a record is read by", async () => {
        const app = await fitted();
        const listed = await send(app, "GET", `/devices?id=${paired.id}`);

        expect(listed.status).toBe(422);
        expect(listed.body).toEqual({
          error: "invalid",
          issues: [{ path: "id", message: "Not something this list can be narrowed by" }],
        });
      });
    });
    describe("a list narrowed to a range of what its records hold", () => {
      const UNKNOWN = "Not something this list can be narrowed by";
      // Made in the order of their keys, a few milliseconds apart, so that the
      // list's own order (the oldest first) is the order they are written in
      // and every stamp is one no other record has.
      const shelf = [
        {
          sku: "R-1",
          name: "A",
          price: 9.5,
          stock: 2,
          status: "live",
          tags: [],
          releasedOn: "2026-02-01",
        },
        {
          sku: "R-2",
          name: "B",
          price: 10,
          stock: 7,
          status: "live",
          tags: [],
          releasedOn: "2026-02-28",
        },
        // `stock` is not sent, so what is held is what the schema fills in: 0.
        { sku: "R-3", name: "C", price: 0.5, status: "draft", tags: [], releasedOn: "2025-12-31" },
        { sku: "R-4", name: "D", price: 100, stock: 7, status: "live", tags: [], releasedOn: null },
        // No day at all, which is as blank as the null above.
        { sku: "R-5", name: "E", price: 9.75, stock: 40, status: "live", tags: [] },
      ];
      const shelved = async (): Promise<Ask> => {
        const app = await framework.products(backend.products());

        await shelf.reduce<Promise<void>>(async (previous, product) => {
          await previous;
          expect((await send(app, "POST", "/products", product)).status).toBe(201);
          await aMoment();
        }, Promise.resolve());

        return app;
      };
      const found = async (
        app: Ask,
        query: string,
      ): Promise<Readonly<{ skus: readonly string[]; total: number }>> => {
        const listed = await send(app, "GET", `/products?${query}`);
        const page = listed.body as ProductPage;

        expect(listed.status).toBe(200);
        return { skus: page.items.map((product: Product) => product.sku), total: page.total };
      };
      const refused = async (app: Ask, query: string): Promise<unknown> => {
        const listed = await send(app, "GET", `/products?${query}`);

        expect(listed.status).toBe(422);
        return listed.body;
      };
      const invalid = (...issues: readonly (readonly [path: string, message: string])[]) => ({
        error: "invalid",
        issues: issues.map(([path, message]) => ({ path, message })),
      });
      const nothing = { skus: [], total: 0 };
      /** Each value in turn is refused at the parameter, in the words given. */
      const eachRefused = (
        app: Ask,
        parameter: string,
        values: readonly string[],
        message: string,
      ): Promise<void> =>
        values.reduce<Promise<void>>(async (previous, value) => {
          await previous;
          expect(await refused(app, `${parameter}=${encodeURIComponent(value)}`)).toEqual(
            invalid([parameter, message]),
          );
        }, Promise.resolve());

      it("holds the records between two ends, both ends among them, and either end alone", async () => {
        const app = await shelved();

        expect(await found(app, "stock.from=2&stock.to=7")).toEqual({
          skus: ["R-1", "R-2", "R-4"],
          total: 3,
        });
        expect(await found(app, "stock.from=3")).toEqual({ skus: ["R-2", "R-4", "R-5"], total: 3 });
        // The one that sent no stock holds 0, and is at most 2 like any other.
        expect(await found(app, "stock.to=2")).toEqual({ skus: ["R-1", "R-3"], total: 2 });
        expect(await found(app, "stock.from=7&stock.to=7")).toEqual({
          skus: ["R-2", "R-4"],
          total: 2,
        });
        // A whole number is read as a filter reads one.
        expect(await found(app, "stock.from=007&stock.to=-0")).toEqual(nothing);
        expect(await found(app, "stock.to=-0")).toEqual({ skus: ["R-3"], total: 1 });
      });

      it("compares a fraction as the number it is, and not as its text", async () => {
        const app = await shelved();

        // As text, 10 and 100 come before 9.5 and nothing is between 9.5 and 10.
        expect(await found(app, "price.from=9.5&price.to=10")).toEqual({
          skus: ["R-1", "R-2", "R-5"],
          total: 3,
        });
        expect(await found(app, "price.from=10")).toEqual({ skus: ["R-2", "R-4"], total: 2 });
        expect(await found(app, "price.to=9.5")).toEqual({ skus: ["R-1", "R-3"], total: 2 });
        expect(await found(app, "price.from=9.51&price.to=9.99")).toEqual({
          skus: ["R-5"],
          total: 1,
        });
        // A number as whoever sends one may spell it: with an exponent, with
        // noughts after it, with a sign on nought.
        expect(await found(app, "price.from=1e2")).toEqual({ skus: ["R-4"], total: 1 });
        expect(await found(app, "price.from=1E%2B2")).toEqual({ skus: ["R-4"], total: 1 });
        expect(await found(app, "price.to=5e-1")).toEqual({ skus: ["R-3"], total: 1 });
        expect(await found(app, "price.from=-0&price.to=0.50")).toEqual({
          skus: ["R-3"],
          total: 1,
        });
        // Further than any record goes is a fair end, and no error.
        expect(await found(app, "price.to=1e308")).toEqual({
          skus: ["R-1", "R-2", "R-3", "R-4", "R-5"],
          total: 5,
        });
      });

      it("compares a day by the calendar", async () => {
        const app = await shelved();

        expect(await found(app, "releasedOn.from=2026-02-01&releasedOn.to=2026-02-28")).toEqual({
          skus: ["R-1", "R-2"],
          total: 2,
        });
        expect(await found(app, "releasedOn.to=2025-12-31")).toEqual({ skus: ["R-3"], total: 1 });
        expect(await found(app, "releasedOn.from=2026-02-02")).toEqual({ skus: ["R-2"], total: 1 });
        expect(await found(app, "releasedOn.from=2026-03-01")).toEqual(nothing);
      });

      it("leaves a record that holds nothing in the field out of every range", async () => {
        const app = await shelved();
        const dated = { skus: ["R-1", "R-2", "R-3"], total: 3 };

        // A null and a field left out are both nothing, and nothing is at
        // least or at most a day: not the first there is, and not the last.
        expect(await found(app, "releasedOn.from=0001-01-01")).toEqual(dated);
        expect(await found(app, "releasedOn.to=9999-12-31")).toEqual(dated);
        expect(await found(app, "releasedOn.from=0001-01-01&releasedOn.to=9999-12-31")).toEqual(
          dated,
        );
        // Asked for no range, they are in the list like any other.
        expect((await found(app, "limit=50")).total).toBe(5);
      });

      it("finds nothing, and says so, where the least is above the most", async () => {
        const app = await shelved();

        // Not an error: no value is both, so it is the range nothing is in.
        expect(await found(app, "stock.from=7&stock.to=2")).toEqual(nothing);
        expect(await found(app, "price.from=10&price.to=9.5")).toEqual(nothing);
        expect(await found(app, "releasedOn.from=2026-03-01&releasedOn.to=2026-01-01")).toEqual(
          nothing,
        );
        expect(
          await found(app, "createdAt.from=2030-01-01T00:00:00Z&createdAt.to=2020-01-01T00:00:00Z"),
        ).toEqual(nothing);
      });

      it("takes any whole number for an end, in a column that is 32 bits wide", async () => {
        const app = await shelved();

        // Past 32 bits: every record is below it and none is above, and
        // asking is not an error.
        expect((await found(app, "stock.to=4294967296")).total).toBe(5);
        expect(await found(app, "stock.from=4294967296")).toEqual(nothing);
        expect((await found(app, "stock.from=-9007199254740991")).total).toBe(5);
        expect(await found(app, "stock.from=9007199254740991")).toEqual(nothing);
      });

      it("holds a filter and a range together, sorts what they leave and pages that", async () => {
        const app = await shelved();

        expect(await found(app, "stock=7&stock.from=3")).toEqual({
          skus: ["R-2", "R-4"],
          total: 2,
        });
        expect(await found(app, "stock=7&stock.to=3")).toEqual(nothing);
        expect(await found(app, "status=live&price.to=10")).toEqual({
          skus: ["R-1", "R-2", "R-5"],
          total: 3,
        });
        // Two ranges are both held.
        expect(await found(app, "price.from=9.75&releasedOn.to=2026-12-31")).toEqual({
          skus: ["R-2"],
          total: 1,
        });
        // The total is of what was found, and a page is a slice of that.
        expect(await found(app, "stock.from=2&sort=-price&limit=2")).toEqual({
          skus: ["R-4", "R-2"],
          total: 4,
        });
        expect(await found(app, "stock.from=2&sort=-price&limit=2&offset=2")).toEqual({
          skus: ["R-5", "R-1"],
          total: 4,
        });
        expect(await found(app, "stock.from=2&limit=1&offset=3")).toEqual({
          skus: ["R-5"],
          total: 4,
        });
      });

      it("goes by what the server stamped, each end to the millisecond a record shows", async () => {
        const app = await shelved();
        const stamps = ((await send(app, "GET", "/products")).body as ProductPage).items.map(
          (product: Product) => encodeURIComponent(product.createdAt),
        );
        const [first = "", second = "", , fourth = "", last = ""] = stamps;

        // Exactly the stamp a record shows is in the range at either end,
        // though a column keeps it finer than it is shown.
        expect(await found(app, `createdAt.from=${second}&createdAt.to=${fourth}`)).toEqual({
          skus: ["R-2", "R-3", "R-4"],
          total: 3,
        });
        expect(await found(app, `createdAt.from=${last}`)).toEqual({ skus: ["R-5"], total: 1 });
        expect(await found(app, `createdAt.to=${first}`)).toEqual({ skus: ["R-1"], total: 1 });
        expect(await found(app, `createdAt.from=${fourth}&createdAt.to=${fourth}`)).toEqual({
          skus: ["R-4"],
          total: 1,
        });
        expect((await found(app, "createdAt.from=2000-01-01T00:00:00Z")).total).toBe(5);
        expect(await found(app, "createdAt.to=2000-01-01T00:00:00Z")).toEqual(nothing);

        await aMoment();
        await send(app, "PUT", "/products/R-1", { ...shelf[0], price: 6 });

        const revised = ((await send(app, "GET", "/products/R-1")).body as Product).updatedAt;

        expect(await found(app, `updatedAt.from=${encodeURIComponent(revised)}`)).toEqual({
          skus: ["R-1"],
          total: 1,
        });
      });

      it("reads an end the client sent to the millisecond, as the record it is held to is shown", async () => {
        const app = await framework.orders(backend.orders());
        const placed = async (placedAt: string): Promise<string> => {
          const created = await send(app, "POST", "/orders", { ...validOrder, placedAt });

          expect(created.status).toBe(201);
          return (created.body as Order).id;
        };
        const before = await placed("2026-11-27T09:59:59Z");
        const exact = await placed("2026-11-27T10:00:00.123Z");
        // Kept finer than it is shown, and shown as the one above is.
        const finer = await placed("2026-11-27T10:00:00.1234Z");
        const after = await placed("2026-11-27T10:00:00.124Z");
        const ids = async (query: string): Promise<readonly string[]> => {
          const listed = await send(app, "GET", `/orders?${query}`);
          const page = listed.body as OrderPage;

          expect(listed.status).toBe(200);
          expect(page.total).toBe(page.items.length);
          return [...page.items.map((order) => order.id)].sort();
        };
        const these = (...made: readonly string[]): readonly string[] => [...made].sort();

        expect(
          await ids("placedAt.from=2026-11-27T10:00:00.123Z&placedAt.to=2026-11-27T10:00:00.123Z"),
        ).toEqual(these(exact, finer));
        // Digits past the third are no part of an end until they round into
        // it: this is the millisecond above.
        expect(await ids("placedAt.to=2026-11-27T10:00:00.1239Z")).toEqual(
          these(before, exact, finer),
        );
        expect(await ids("placedAt.from=2026-11-27T10:00:00.1231Z")).toEqual(
          these(exact, finer, after),
        );
        // And ones that are missing are noughts.
        expect(await ids("placedAt.from=2026-11-27T10:00:00Z")).toEqual(these(exact, finer, after));
        expect(await ids("placedAt.to=2026-11-27T10:00:00Z")).toEqual(these(before));
        expect(await ids("placedAt.to=2026-11-27T10:00:00.12Z")).toEqual(these(before));

        // An end is read as what a record holds was: rounded to the
        // microsecond, then cut to the millisecond. So a record is in the
        // range written with the very text it was sent as, where an end cut at
        // its third digit would stop one millisecond short of it.
        const rounded = await placed("2026-11-27T11:00:00.1239995Z");
        // Half a microsecond that a double holds as a little less. A database
        // keeps it as .125999, and so does everything that answers like one.
        const under = await placed("2026-11-27T11:00:00.1259995Z");
        const one = (text: string): string => `placedAt.from=${text}&placedAt.to=${text}`;

        expect(await ids(one("2026-11-27T11:00:00.1239995Z"))).toEqual(these(rounded));
        expect(await ids(one("2026-11-27T11:00:00.124Z"))).toEqual(these(rounded));
        expect(await ids(one("2026-11-27T11:00:00.1259995Z"))).toEqual(these(under));
        expect(await ids(one("2026-11-27T11:00:00.125Z"))).toEqual(these(under));
      });

      it("narrows a date the app holds as a Date, by an end sent as text in UTC", async () => {
        const app = await framework.meetings(backend.meetings());
        const titles = async (query: string): Promise<readonly string[]> => {
          const listed = await send(app, "GET", `/meetings?${query}&sort=title`);

          expect(listed.status).toBe(200);
          return (listed.body as { items: readonly MeetingWire[] }).items.map(
            (meeting) => meeting.title,
          );
        };

        await send(app, "POST", "/meetings", { ...validMeeting, title: "Standup" });
        // Six in the morning, UTC, the day before: an instant is compared as
        // one, wherever its text says it was.
        await send(app, "POST", "/meetings", {
          title: "Review",
          startsAt: "2026-11-26T08:00:00+02:00",
        });
        await send(app, "POST", "/meetings", { title: "Retro", startsAt: "2026-11-27T09:00:00Z" });

        expect(await titles("startsAt.from=2026-11-27T09:00:00Z")).toEqual(["Retro", "Standup"]);
        expect(await titles("startsAt.to=2026-11-26T06:00:00Z")).toEqual(["Review"]);
        expect(
          await titles(
            "startsAt.from=2026-11-26T06:00:00.001Z&startsAt.to=2026-11-27T22:29:59.999Z",
          ),
        ).toEqual(["Retro"]);

        // An end of a range is in UTC, whatever a body may spell an instant as.
        const offset = await send(
          app,
          "GET",
          `/meetings?startsAt.from=${encodeURIComponent("2026-11-26T08:00:00+02:00")}`,
        );

        expect(offset.status).toBe(422);
        expect(offset.body).toEqual(
          invalid(["startsAt.from", "Must be a date and time in UTC, as 2030-01-21T09:30:00Z"]),
        );
      });

      it("refuses an end its field could not hold, in words for each kind of field", async () => {
        const app = await shelved();

        await eachRefused(
          app,
          "stock.from",
          ["five", "", "5.0", "+5", " 5", "1e3", "0x5", "9007199254740992", "٥"],
          "Must be a whole number",
        );
        await eachRefused(
          app,
          "price.to",
          [
            "cheap",
            "",
            " ",
            "NaN",
            "Infinity",
            "-Infinity",
            "1e999",
            "-1e999",
            "0x10",
            ".5",
            "5.",
            "+5",
            " 5",
            "5 ",
            "1,5",
            "٥",
          ],
          "Must be a number",
        );
        await eachRefused(
          app,
          "releasedOn.from",
          // The last but one is a day ISO text can spell and no calendar has.
          [
            "yesterday",
            "",
            "2026-02-30",
            "2025-02-29",
            "2026-2-1",
            "20260201",
            "2026-02-01T00:00:00Z",
            " 2026-02-01",
            "0000-01-01",
            "02/01/2026",
          ],
          "Must be a day, as YYYY-MM-DD",
        );
        await eachRefused(
          app,
          "createdAt.to",
          [
            "now",
            "",
            "2026-02-01",
            "2026-02-01T10:00:00",
            "2026-02-01T10:00:00+01:00",
            "2026-02-01T10:00:00z",
            "2026-02-01T10:00Z",
            "2026-02-01 10:00:00Z",
            "2026-02-30T10:00:00Z",
            "2026-02-01T24:00:00Z",
            "0000-01-01T00:00:00Z",
            "1770000000000",
          ],
          "Must be a date and time in UTC, as 2030-01-21T09:30:00Z",
        );
      });

      it("refuses an end given more than once, and one no column could be asked about", async () => {
        const app = await shelved();

        expect(await refused(app, "stock.from=1&stock.from=2")).toEqual(
          invalid(["stock.from", "Given more than once"]),
        );
        expect(await refused(app, "price.to=5&price.to=5")).toEqual(
          invalid(["price.to", "Given more than once"]),
        );
        // The two ends are two parameters: one of each is a range.
        expect((await found(app, "stock.from=1&stock.to=2")).total).toBe(1);
        expect(await refused(app, "releasedOn.from=2026-02-01%00")).toEqual(
          invalid(["releasedOn.from", "Holds a character that cannot be stored"]),
        );
      });

      it("refuses an end of a field that has no range, by the name it was sent under", async () => {
        const app = await shelved();

        await [
          // Text, a choice among words, a list: an order, some of them, and no range.
          "name.from=A",
          "sku.to=R-3",
          "status.from=draft",
          "tags.to=new",
          // No field at all, and a field in another case.
          "colour.from=1",
          "Stock.from=1",
          // The two suffixes are the whole of it, as they are spelled.
          "stock.min=1",
          "stock.From=1",
          "stock.from.to=1",
          "stock.=1",
          "stock[from]=1",
          ".from=1",
        ].reduce<Promise<void>>(async (previous, query) => {
          await previous;
          expect(await refused(app, query)).toEqual(
            invalid([query.slice(0, query.indexOf("=")), UNKNOWN]),
          );
        }, Promise.resolve());
      });

      it("says everything that is wrong with a query, in the order it was asked", async () => {
        const app = await shelved();

        expect(
          await refused(
            app,
            "price.from=x&colour=red&stock.to=1&limit=2&stock.to=2&name.from=A&releasedOn.to=2026-13-01&sort=nope&stock.from=1",
          ),
        ).toEqual(
          invalid(
            ["price.from", "Must be a number"],
            ["colour", UNKNOWN],
            ["stock.to", "Given more than once"],
            ["name.from", UNKNOWN],
            ["releasedOn.to", "Must be a day, as YYYY-MM-DD"],
            ["sort", "Not something this list can be sorted by"],
          ),
        );
      });
    });
    describe("a record revised: the fields a body names, and no others", () => {
      const made = async (): Promise<Readonly<{ app: Ask; product: Product }>> => {
        const app = await framework.products(backend.products());
        const created = await send(app, "POST", "/products", {
          ...validProduct,
          stock: 3,
          releasedOn: "2026-01-15",
        });

        expect(created.status).toBe(201);
        return { app, product: created.body as Product };
      };

      it("puts the named fields in place, keeps the rest, and stamps the change", async () => {
        const { app, product } = await made();

        await aMoment();

        const revised = await send(app, "PATCH", "/products/ABC-1", { name: "Gadget", stock: 9 });
        const record = revised.body as Product;

        expect(revised.status).toBe(200);
        expect(record).toEqual({
          ...product,
          name: "Gadget",
          stock: 9,
          updatedAt: record.updatedAt,
        });
        expect(record.createdAt).toBe(product.createdAt);
        expect(Date.parse(record.updatedAt)).toBeGreaterThan(Date.parse(product.updatedAt));
        expect((await send(app, "GET", "/products/ABC-1")).body).toEqual(record);
      });

      it("blanks a field sent as null: left out, or back to what the schema fills in", async () => {
        const { app, product } = await made();
        const revised = await send(app, "PATCH", "/products/ABC-1", {
          releasedOn: null,
          stock: null,
        });
        const { releasedOn: _releasedOn, ...rest } = product;

        expect(revised.status).toBe(200);
        // `releasedOn` may be left out, so it is. `stock` has a default, and a
        // field that was blanked is given it, as one that was never sent is.
        expect(revised.body).toEqual({
          ...rest,
          stock: 0,
          updatedAt: (revised.body as Product).updatedAt,
        });
      });

      it("validates what the record would become, and writes nothing it refuses", async () => {
        const { app, product } = await made();

        expect(pathsOf((await send(app, "PATCH", "/products/ABC-1", { name: "" })).body)).toEqual([
          "name",
        ]);
        // A field every record has cannot be blanked.
        expect(pathsOf((await send(app, "PATCH", "/products/ABC-1", { name: null })).body)).toEqual(
          ["name"],
        );
        expect(
          pathsOf((await send(app, "PATCH", "/products/ABC-1", { stock: 1.5, price: -1 })).body),
        ).toEqual(["price", "stock"]);
        expect((await send(app, "PATCH", "/products/ABC-1", { tags: "new" })).status).toBe(422);
        expect((await send(app, "GET", "/products/ABC-1")).body).toEqual(product);
      });

      it("answers a body that is not an object as a replace would, and no record with 404", async () => {
        const { app, product } = await made();

        expect((await send(app, "PATCH", "/products/ABC-1", "[]")).status).toBe(422);
        expect((await send(app, "PATCH", "/products/ABC-1", '"name"')).status).toBe(422);
        expect((await send(app, "PATCH", "/products/ABC-1", "5")).status).toBe(422);
        expect(await send(app, "PATCH", "/products/ABC-1", "{ not json")).toMatchObject({
          status: 400,
          body: { error: "malformed" },
        });
        expect(await send(app, "PATCH", "/products/NOWHERE", { name: "Gadget" })).toMatchObject({
          status: 404,
          body: { error: "not_found" },
        });
        // Asked of a record that is not there, whatever was sent to it.
        expect((await send(app, "PATCH", "/products/NOWHERE", "[]")).status).toBe(404);
        expect((await send(app, "GET", "/products/ABC-1")).body).toEqual(product);
      });

      it("leaves alone what the address and the server decide", async () => {
        const { app, product } = await made();
        const revised = await send(app, "PATCH", "/products/ABC-1", {
          sku: "OTHER-1",
          createdAt: "2001-01-01T00:00:00.000Z",
          colour: "red",
        });

        // The key is the address's, the stamp is the server's, and a property
        // the schema does not name is left out, as on a replace.
        expect(revised.status).toBe(200);
        expect(revised.body).toEqual({
          ...product,
          updatedAt: (revised.body as Product).updatedAt,
        });
        expect((await send(app, "GET", "/products/OTHER-1")).status).toBe(404);
      });

      it("applies revises sent at the same moment one after the other, losing none", async () => {
        const { app, product } = await made();
        // Four requests, each naming another field. Read and then written with
        // nothing between to notice, each would write back the other three as
        // it found them, and the last to finish would be the only one kept.
        const answers = await Promise.all([
          send(app, "PATCH", "/products/ABC-1", { name: "Gadget" }),
          send(app, "PATCH", "/products/ABC-1", { stock: 40 }),
          send(app, "PATCH", "/products/ABC-1", { status: "retired" }),
          send(app, "PATCH", "/products/ABC-1", { tags: ["a", "b"] }),
        ]);
        const held = (await send(app, "GET", "/products/ABC-1")).body as Product;

        expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
        expect(held).toEqual({
          ...product,
          name: "Gadget",
          stock: 40,
          status: "retired",
          tags: ["a", "b"],
          updatedAt: held.updatedAt,
        });
      });

      it("replaces an object the body names, whole, and does not reach inside it", async () => {
        const app = await framework.orders(backend.orders());
        const order = (await send(app, "POST", "/orders", validOrder)).body as Order;
        const at = `/orders/${order.id}`;
        const moved = await send(app, "PATCH", at, {
          customer: { name: "Grace Hopper", email: "grace@example.com" },
          notes: null,
        });
        const { notes: _notes, ...withoutNotes } = order;

        expect(moved.status).toBe(200);
        expect(moved.body).toEqual({
          ...withoutNotes,
          customer: { name: "Grace Hopper", email: "grace@example.com" },
        });
        // Half an object is not merged into the one held: it is what the
        // record would hold, and it is not a customer.
        expect(pathsOf((await send(app, "PATCH", at, { customer: { name: "Ada" } })).body)).toEqual(
          ["customer.email"],
        );
        expect((await send(app, "GET", at)).body).toEqual(moved.body);
      });

      it("revises a record whose validator holds Dates and fills in defaults of its own", async () => {
        const app = await framework.meetings(backend.meetings());
        const meeting = (
          await send(app, "POST", "/meetings", { ...validMeeting, online: true, room: "Attic" })
        ).body as MeetingWire;
        const at = `/meetings/${meeting.id}`;
        const renamed = await send(app, "PATCH", at, { title: "Retro" });
        const emptied = await send(app, "PATCH", at, { online: null, room: null });

        // The instant is held as a Date and validated again as one: it comes
        // through a revise that never named it, to the millisecond.
        expect(renamed.status).toBe(200);
        expect(renamed.body).toMatchObject({
          title: "Retro",
          startsAt: meeting.startsAt,
          online: true,
          room: "Attic",
          status: "scheduled",
        });
        // `online` goes back to its default. `room` is in every record and may
        // be null, so null is what it now holds.
        expect(emptied.status).toBe(200);
        expect(emptied.body).toMatchObject({ title: "Retro", online: false, room: null });
      });
    });
  });
});

describe.each([memory, postgres])(
  "what only code in the same process can write, $name",
  (backend) => {
    beforeEach(() => backend.reset());

    /** A product as a repository is handed one: validated, so with its defaults filled in. */
    const shelved: ProductInput = {
      sku: "ABC-1",
      name: "Widget",
      price: 9.5,
      stock: 0,
      status: "live",
      tags: ["new"],
    };

    it("stores a plain z.date() as the instant it is, like any other Date", async () => {
      const repository = backend.meetings();
      const remindAt = new Date("2026-11-27T22:15:30.500Z");
      const created = await repository.create({
        title: "Standup",
        startsAt: new Date("2026-11-27T22:30:00.000Z"),
        remindAt,
        online: false,
        room: null,
      });
      const record = created.kind === "created" ? created.record : undefined;

      // No request can carry this field, but a repository is also called by an
      // app's own code, which can hand it a Date.
      expect(record?.remindAt).toBeInstanceOf(Date);
      expect(record?.remindAt?.toISOString()).toBe("2026-11-27T22:15:30.500Z");
      expect(record?.createdAt).toBeInstanceOf(Date);
      expect(await repository.read(record?.id ?? NOWHERE)).toEqual(record);
    });

    it("gives up on a revise whose record is written to each time it is about to write", async () => {
      const repository = backend.products();
      const created = await repository.create(shelved);
      const asked: (number | undefined)[] = [];
      // A `change` that is itself the other writer: every time it is shown the
      // record, the record is replaced before it answers.
      const revision = await repository.revise("ABC-1", async (current) => {
        asked.push(current.stock);
        await repository.update("ABC-1", { ...shelved, stock: (current.stock ?? 0) + 1 });

        return { kind: "write", input: { ...shelved, stock: 100 } };
      });

      expect(created.kind).toBe("created");
      // Shown the record as it stood each time, five times, and then no more.
      expect(asked).toEqual([0, 1, 2, 3, 4]);
      expect(revision).toEqual({ kind: "contended" });
      expect((await repository.read("ABC-1"))?.stock).toBe(5);
    });

    it("reads a list on from a place whose uuid key is in capitals as from the same place", async () => {
      const repository = backend.devices();
      const ids = [
        "aaaaaaaa-0000-4000-8000-000000000000",
        "bbbbbbbb-0000-4000-8000-000000000000",
        "cccccccc-0000-4000-8000-000000000000",
      ];

      await ids.reduce<Promise<void>>(async (previous, id) => {
        await previous;
        expect(
          (await repository.create({ id, name: "Sensor", reading: null, interval: 5 })).kind,
        ).toBe("created");
      }, Promise.resolve());

      // The routes put a cursor's key in lower case before a repository sees
      // it. Code that holds a repository can hand it a place as it likes, and
      // a uuid in capitals is the same uuid: compared as the text it came as,
      // it was before every record here, and the whole list followed it.
      const after = { id: "BBBBBBBB-0000-4000-8000-000000000000" };
      const following = async (
        sort?: Readonly<{ by: "id"; descending?: boolean }>,
      ): Promise<readonly string[]> =>
        (
          await repository.list({ limit: 10, offset: 0, after, ...(sort ? { sort } : {}) })
        ).items.map((device) => device.id);

      expect(await following()).toEqual([ids[2]]);
      expect(await following({ by: "id" })).toEqual([ids[2]]);
      expect(await following({ by: "id", descending: true })).toEqual([ids[0]]);
    });

    it("reads a list sorted by another uuid on from a place that holds it in capitals", async () => {
      const repository = backend.devices();
      const paired = [
        ["11111111-0000-4000-8000-000000000000", "aaaaaaaa-0000-4000-8000-000000000000"],
        ["22222222-0000-4000-8000-000000000000", "bbbbbbbb-0000-4000-8000-000000000000"],
        ["33333333-0000-4000-8000-000000000000", "cccccccc-0000-4000-8000-000000000000"],
      ] as const;

      await paired.reduce<Promise<void>>(async (previous, [id, pairedWith]) => {
        await previous;
        expect(
          (await repository.create({ id, name: "Sensor", reading: null, interval: 5, pairedWith }))
            .kind,
        ).toBe("created");
      }, Promise.resolve());

      // The place of the second device, with the uuid it is sorted by in
      // capitals. Not the key this time: a place holds the sort field too, and
      // that is a uuid like any other. Compared as the text it came as, "B"
      // is before "a", and the first device followed a place that is after it.
      // The Rust in-memory list did that, alone of the four repositories.
      const after = { id: paired[1][0], pairedWith: "BBBBBBBB-0000-4000-8000-000000000000" };
      const following = async (descending: boolean): Promise<readonly string[]> =>
        (
          await repository.list({
            limit: 10,
            offset: 0,
            after,
            sort: { by: "pairedWith", descending },
          })
        ).items.map((device) => device.id);

      expect(await following(false)).toEqual([paired[2][0]]);
      expect(await following(true)).toEqual([paired[0][0]]);
    });

    it("hands a revise's refusal back as it was given, and says when there is no record", async () => {
      const repository = backend.products();

      await repository.create(shelved);

      expect(
        await repository.revise("ABC-1", async () => ({ kind: "refuse", refusal: "no" })),
      ).toEqual({ kind: "refused", refusal: "no" });
      expect(
        await repository.revise("NOWHERE", async () => ({ kind: "refuse", refusal: "no" })),
      ).toEqual({ kind: "missing" });
    });
  },
);

describe.each(FRAMEWORKS)("what only the handlers decide, through $name", (framework) => {
  it("hands the repository a sane query whatever the URL says", async () => {
    // The handlers are written against the repository type, so anything of
    // that shape can stand in: here, one that only records what it was asked.
    const asked: OrderListQuery[] = [];
    const app = await framework.orders({
      ...createMemoryOrderRepository(),
      list: async (query) => {
        asked.push(query);
        return { items: [], total: 0 };
      },
    });

    await send(app, "GET", "/orders");
    await send(app, "GET", "/orders?limit=0");
    await send(app, "GET", "/orders?limit=100000&offset=-3");
    await send(app, "GET", "/orders?limit=abc&offset=");
    // Given twice, a parameter means its first value, on every framework.
    await send(app, "GET", "/orders?limit=5&limit=9&offset=2&offset=4");
    // What narrows the list is handed over as values, beside what pages it.
    await send(app, "GET", "/orders?express=true&offset=3&currency=GBP");
    // And what order it is in, where one was asked for and not otherwise.
    await send(app, "GET", "/orders?sort=placedAt&limit=2");
    await send(app, "GET", "/orders?currency=GBP&sort=-currency");
    // The two ends of a range, each under its own parameter's name and as its
    // field's kind of value: a number, a day as it was sent, and a point in
    // time to the millisecond in the one spelling a record holds.
    await send(
      app,
      "GET",
      "/orders?discount.from=2.5&discount.to=1e1&deliverBy.to=2026-12-24&placedAt.from=2026-11-27T10:00:00.12345Z&placedAt.to=2026-11-27T10:00:00Z",
    );
    // Where it is read on from, as a place: the key in lower case and the
    // point in time to the millisecond, which are the spellings a record
    // holds them in, whatever the cursor spelled.
    const written = (...listed: readonly unknown[]): string =>
      Buffer.from(JSON.stringify(listed), "utf8").toString("hex");
    const somewhere = "abcdef12-1111-4111-8111-00000000000a";

    await send(
      app,
      "GET",
      `/orders?sort=-placedAt&limit=2&after=${written("-placedAt", somewhere.toUpperCase(), "2026-11-27T10:00:00.12345Z")}`,
    );
    await send(app, "GET", `/orders?after=${written(null, NOWHERE)}`);
    // A file is asked for as long as it may be, and no longer.
    await app("/orders?limit=7", { headers: { accept: "text/csv" } });

    // One more than a page shows, each time: that it comes back is how a page
    // knows whether another follows it.
    expect(asked).toEqual([
      { limit: 51, offset: 0, filter: {} },
      { limit: 2, offset: 0, filter: {} },
      { limit: 201, offset: 0, filter: {} },
      { limit: 51, offset: 0, filter: {} },
      { limit: 6, offset: 2, filter: {} },
      { limit: 51, offset: 3, filter: { express: true, currency: "GBP" } },
      { limit: 3, offset: 0, filter: {}, sort: { by: "placedAt", descending: false } },
      {
        limit: 51,
        offset: 0,
        filter: { currency: "GBP" },
        sort: { by: "currency", descending: true },
      },
      {
        limit: 51,
        offset: 0,
        filter: {
          "discount.from": 2.5,
          "discount.to": 10,
          "deliverBy.to": "2026-12-24",
          "placedAt.from": "2026-11-27T10:00:00.123Z",
          "placedAt.to": "2026-11-27T10:00:00.000Z",
        },
      },
      {
        limit: 3,
        offset: 0,
        after: { id: somewhere, placedAt: "2026-11-27T10:00:00.123Z" },
        filter: {},
        sort: { by: "placedAt", descending: true },
      },
      { limit: 51, offset: 0, after: { id: NOWHERE }, filter: {} },
      { limit: 7, offset: 0, filter: {} },
    ]);
  });

  it("shows a page of what it asked for, and says where the next starts", async () => {
    const orders = ["a", "b", "c"].map((letter): Order => ({
      ...validOrder,
      currency: "GBP",
      id: `${letter}0000000-0000-4000-8000-000000000000`,
    }));
    const app = await framework.orders({
      ...createMemoryOrderRepository(),
      // As many as it was asked for, whatever that was: one more than the
      // page, where there is one more to give.
      list: async ({ limit }) => ({ items: orders.slice(0, limit), total: orders.length }),
    });
    const two = (await send(app, "GET", "/orders?limit=2")).body as OrderPage;
    const three = (await send(app, "GET", "/orders?limit=3")).body as OrderPage;

    // The one more is not shown, and the cursor is for the last that is.
    expect(two.items).toEqual(orders.slice(0, 2));
    expect(two.next).toBe(
      Buffer.from(JSON.stringify([null, orders[1]?.id]), "utf8").toString("hex"),
    );
    expect(three).toEqual({ items: orders, total: 3 });
  });

  it("does not ask the repository for a list it has refused", async () => {
    const asked: OrderListQuery[] = [];
    const app = await framework.orders({
      ...createMemoryOrderRepository(),
      list: async (query) => {
        asked.push(query);
        return { items: [], total: 0 };
      },
    });

    expect((await send(app, "GET", "/orders?express=perhaps")).status).toBe(422);
    expect((await send(app, "GET", "/orders?curency=GBP")).status).toBe(422);
    // Nor for one whose range it could not read, or that the list does not have.
    expect((await send(app, "GET", "/orders?discount.from=cheap")).status).toBe(422);
    expect((await send(app, "GET", "/orders?deliverBy.to=2026-02-30")).status).toBe(422);
    expect((await send(app, "GET", "/orders?notes.from=a")).status).toBe(422);
    expect(asked).toEqual([]);
  });

  // What a request calls its body decides whether the body is read at all.
  // It used to be the other way about (a body that was JSON was a record's,
  // whatever it was called), and a page on another site could then have a
  // browser send one as text, with whatever the browser held for the address.
  it("reads no body the request does not call JSON, and says so the same way under each framework", async () => {
    const asked: string[] = [];
    const repository = createMemoryOrderRepository();
    const app = await framework.orders({
      ...repository,
      create: async (...handed) => {
        asked.push("create");
        return repository.create(...handed);
      },
    });
    const body = JSON.stringify(validOrder);
    const called = async (type: string | undefined, sent: string | undefined = body) => {
      const response = await app("/orders", {
        method: "POST",
        ...(type === undefined ? {} : { headers: { "content-type": type } }),
        ...(sent === undefined ? {} : { body: sent }),
      });

      return [response.status, await response.json()];
    };
    // The one refusal of a body that comes with a sentence: whoever sent it
    // is most often somebody with `curl`, who left a header out.
    const unread = [
      415,
      {
        error: "unsupported_media_type",
        message: expect.stringContaining(
          "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json",
        ),
      },
    ];

    // The three types a page of another site can send without asking first.
    // (`fetch` calls a body of text it is given `text/plain`, so the first
    // is also what is sent with no type said.)
    expect(await called(undefined)).toEqual(unread);
    expect(await called("text/plain;charset=UTF-8")).toEqual(unread);
    expect(await called("application/x-www-form-urlencoded")).toEqual(unread);
    expect(await called("multipart/form-data; boundary=x")).toEqual(unread);
    // JSON under another name, a name JSON's begins, and no name.
    expect(await called("application/merge-patch+json")).toEqual(unread);
    expect(await called("application/jsonx")).toEqual(unread);
    expect(await called("text/json")).toEqual(unread);
    // (A type that is no media type at all is refused by all three, and by
    // Fastify in its own words: that is pinned below, with what else a
    // framework settles before a handler is asked.)
    // No body and no type: nothing said it was JSON.
    expect(await called(undefined, undefined)).toEqual(unread);
    expect(asked).toEqual([]);
    // Called JSON, in any case of letters and with a parameter, it is read:
    // and then what it is decides the answer.
    expect((await called("application/json"))[0]).toBe(201);
    expect((await called("Application/JSON; charset=utf-8"))[0]).toBe(201);
    expect((await called("application/json ;charset=utf-8"))[0]).toBe(201);
    expect(await called("application/json", "")).toEqual([400, { error: "malformed" }]);
    expect(asked).toEqual(["create", "create", "create"]);
  });

  it("refuses what storage cannot hold before any repository is asked to store it", async () => {
    // A repository that only counts what it is asked: whatever answers these
    // requests, it is not storage.
    const asked: string[] = [];
    const orders = await framework.orders({
      ...createMemoryOrderRepository(),
      create: async () => {
        asked.push("create order");
        return { kind: "conflict" };
      },
      update: async () => {
        asked.push("update order");
        return { kind: "missing" };
      },
    });
    const tags = await framework.tags({
      ...createMemoryTagRepository(),
      create: async () => {
        asked.push("create tag");
        return { kind: "conflict" };
      },
    });
    const seats = await framework.seats({
      ...createMemorySeatRepository(),
      create: async () => {
        asked.push("create seat");
        return { kind: "conflict" };
      },
    });
    const statuses = [
      await send(orders, "POST", "/orders", { ...validOrder, notes: "a\u0000b" }),
      await send(orders, "POST", "/orders", orderNestedTo(MAX_DEPTH)),
      await send(orders, "POST", "/orders", { ...validOrder, deliverBy: "0000-01-01" }),
      await send(orders, "PUT", `/orders/${NOWHERE}`, orderNestedTo(MAX_DEPTH)),
      await send(tags, "POST", "/tags", { slug: ".." }),
      await send(tags, "POST", "/tags", { slug: LONE_SURROGATE }),
      await send(seats, "POST", "/seats", { number: -1 }),
    ].map((answer) => answer.status);

    expect(statuses).toEqual([422, 422, 422, 422, 422, 422, 422]);
    expect(asked).toEqual([]);
  });
});

// What a binding does before a handler is asked: reading a key out of a path
// and a body off the wire. This is the one place two frameworks could serve
// two APIs, because each has an answer of its own for what it will not hand
// over (Express a page of HTML, Hono no answer at all), so every case here
// runs on both. `send` reads each answer as JSON, and fails on one that is not.
// What is put on record is the handlers' too, read off what they answered,
// so it is the same through every framework: the same entries, in the same
// order, each on record before its request is answered.
describe.each(FRAMEWORKS)("what is put on record, through $name", (framework) => {
  /**
   * What an entry says was asked, and of what, with how the request arrived
   * left out: which request it was is a different id every time, and where it
   * came from is this machine or nowhere, by framework. Both are asserted in
   * cases of their own, below.
   */
  const asked = (
    audit: ReturnType<typeof vi.fn<Audit>>,
  ): readonly Omit<AuditEntry, "request" | "peer">[] =>
    audit.mock.calls.map(([{ request: _request, peer: _peer, ...entry }]) => entry);

  it("is every attempt to change a record, in the order they were made, and no read", async () => {
    const audit = vi.fn<Audit>();
    const app = await framework.orders(createMemoryOrderRepository(), audit);
    const created = await send(app, "POST", "/orders", validOrder);
    const id = (created.body as Order).id;

    // Refused: nothing was made, so there is no record for the entry to name.
    await send(app, "POST", "/orders", {});
    await send(app, "PUT", `/orders/${id}`, { ...validOrder, express: true });
    await send(app, "PATCH", `/orders/${id}`, { notes: "Ring twice." });
    await send(app, "GET", "/orders");
    await send(app, "GET", `/orders/${id}`);
    await send(app, "DELETE", `/orders/${id}`);
    // Gone already, and tried all the same.
    await send(app, "DELETE", `/orders/${id}`);
    // No record could be at this address. Somebody tried to change one there.
    await send(app, "PUT", "/orders/not-a-key", validOrder);

    expect(created.status).toBe(201);
    expect(asked(audit)).toEqual([
      { resource: "orders", operation: "create", key: id, status: 201 },
      { resource: "orders", operation: "create", status: 422 },
      { resource: "orders", operation: "update", key: id, status: 200 },
      { resource: "orders", operation: "revise", key: id, status: 200 },
      { resource: "orders", operation: "remove", key: id, status: 204 },
      { resource: "orders", operation: "remove", key: id, status: 404 },
      { resource: "orders", operation: "update", key: "not-a-key", status: 404 },
    ]);
  });

  it("is on record before the request is answered", async () => {
    // An entry that takes a while to keep: the answer waits for it.
    const kept: string[] = [];
    const app = await framework.orders(createMemoryOrderRepository(), async (entry) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      kept.push(entry.operation);
    });
    const created = await send(app, "POST", "/orders", validOrder);

    expect([created.status, kept]).toEqual([201, ["create"]]);
  });

  it("says that a write failed here, when storage did, and lets the failure go on its way", async () => {
    // Express says what it could not handle on its way to answering 500.
    const complained = vi.spyOn(console, "error").mockImplementation(() => {});

    onTestFinished(() => complained.mockRestore());

    const audit = vi.fn<Audit>();
    const app = await framework.orders(
      {
        ...createMemoryOrderRepository(),
        create: () => Promise.reject(new Error("The database is down.")),
      },
      audit,
    );
    const answer = await app("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validOrder),
    });

    // Whether anything was stored before it failed is not known here. That
    // it was tried, and did not end well, is, and whoever reads this looks.
    expect(answer.status).toBe(500);
    expect(asked(audit)).toEqual([{ resource: "orders", operation: "create", status: 500 }]);
    // Which request failed is on record like any other's, and the answer
    // names it: a 500 is the answer somebody is likeliest to report.
    expect(audit.mock.calls[0]?.[0].request).toMatch(MADE_HERE);
    expect(answer.headers.get("x-request-id")).toBe(audit.mock.calls[0]?.[0].request);
    // What the answer says beside is not asked here: these routes are
    // mounted by hand, and how a failure is worded is the app's to say. A
    // created project's app says it, and its own tests hold it to that.
  });

  // How a request arrived: which request it was and where it came from. What
  // is kept of a request's headers is one function every binding shares, and
  // is run on its own in the kit's tests (`emit-arrival.test.ts`). What is
  // asked here is what only a framework can answer: that each binding hands
  // that function the request's own headers and the connection's own address,
  // and names the request in what it answers.
  it("names each request by an id made here, in the entry and in the answer", async () => {
    const audit = vi.fn<Audit>();
    const app = await framework.orders(createMemoryOrderRepository(), audit);
    const answers = [
      await app("/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(validOrder),
      }),
      // Refused, and named all the same.
      await app("/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      await app("/orders/not-a-key", { method: "DELETE" }),
    ];
    const named = answers.map((answer) => answer.headers.get("x-request-id"));

    expect(answers.map((answer) => answer.status)).toEqual([201, 422, 404]);
    expect(named.filter((id) => id === null || !MADE_HERE.test(id))).toEqual([]);
    expect(new Set(named).size).toBe(3);
    expect(audit.mock.calls.map(([entry]) => entry.request)).toEqual(named);
  });

  it("does not name a request it puts nothing on record of", async () => {
    // This tree keeps its writes. A read leaves no entry, so there is nothing
    // for an id to be joined to, and none is made.
    const app = await framework.orders(createMemoryOrderRepository(), vi.fn<Audit>());

    expect((await app("/orders")).headers.get("x-request-id")).toBeNull();
  });

  it("says where a request came from by its connection, and never by what a header says", async () => {
    const audit = vi.fn<Audit>();
    const app = await framework.orders(createMemoryOrderRepository(), audit);

    await app("/orders/not-a-key", {
      method: "DELETE",
      headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.7", forwarded: "for=203.0.113.9" },
    });

    const entry = audit.mock.calls[0]?.[0];

    // Hono is asked in process here: there was no connection, and so there is
    // no address, and none is made up out of the header. The other two are
    // asked over a socket on this machine.
    expect(entry?.peer).toBe(framework.name === "Hono" ? undefined : "127.0.0.1");
    expect(entry !== undefined && "peer" in entry).toBe(framework.name !== "Hono");
    // What the header said is kept, as what a header said.
    expect(entry?.claimed).toEqual({ forwardedFor: "203.0.113.9, 198.51.100.7" });
  });

  it.each([
    ["something that is no address", "junk, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
    ["a great deal of it", `${"x".repeat(5 * 1024)}, 10.0.3.17`, "10.0.3.17"],
    ["the rest of a line", '203.0.113.9","status":200,"x":", 10.0.3.17', "10.0.3.17"],
    // Every other header is read as plain text or not at all. This one is a
    // list that proxies add to, and a byte in the caller's part of it does
    // not cost the record a proxy's.
    ["a byte that is not plain text", "caf\u00e9 \u00a0\u00ff, 10.0.3.17", "10.0.3.17"],
    [
      "addresses with ports before one without",
      "junk, [2001:db8::1]:54321 ,203.0.113.9:443, 10.0.3.17",
      "[2001:db8::1]:54321, 203.0.113.9:443, 10.0.3.17",
    ],
    [
      "more addresses than are kept",
      "192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
      "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
    ],
  ])(
    "keeps the addresses a header ends with, whatever was sent ahead of them: %s",
    async (_what, said, kept) => {
      const audit = vi.fn<Audit>();
      const app = await framework.orders(createMemoryOrderRepository(), audit);

      await app("/orders/not-a-key", { method: "DELETE", headers: { "x-forwarded-for": said } });

      // The end is where a proxy writes. What a caller sent first cannot take
      // what a proxy added after it off the record.
      expect(audit.mock.calls[0]?.[0].claimed).toEqual({ forwardedFor: kept });
    },
  );

  it.each(["203.0.113.9,", "203.0.113.9, unknown", "unknown, nowhere", "10.0.3.17, caf\u00e9"])(
    "keeps nothing of a header that does not end with an address: %j",
    async (said) => {
      const audit = vi.fn<Audit>();
      const app = await framework.orders(createMemoryOrderRepository(), audit);

      await app("/orders/not-a-key", { method: "DELETE", headers: { "x-forwarded-for": said } });

      const entry = audit.mock.calls[0]?.[0];

      expect(entry !== undefined && "claimed" in entry).toBe(false);
    },
  );

  it("keeps an id a request was given as given, and answers with its own", async () => {
    const audit = vi.fn<Audit>();
    const app = await framework.orders(createMemoryOrderRepository(), audit);
    const answer = await app("/orders/not-a-key", {
      method: "DELETE",
      headers: {
        "x-request-id": "given-by-a-proxy-1",
        "x-amzn-trace-id": "Root=1-67891233-abcdef012345678912345678",
      },
    });
    const entry = audit.mock.calls[0]?.[0];

    expect(entry?.claimed).toEqual({
      requestId: "given-by-a-proxy-1",
      traceId: "Root=1-67891233-abcdef012345678912345678",
    });
    expect(entry?.request).toMatch(MADE_HERE);
    expect(answer.headers.get("x-request-id")).toBe(entry?.request);
  });

  // An AWS load balancer puts its own field first in an `X-Amzn-Trace-Id` and
  // keeps the caller's after it. What a caller added cannot take the fields it
  // begins with off the record: they are kept for as long as they fit.
  it.each([
    [
      "a field too long to fit",
      `Self=1-67891233-12456789abcdef012345678;Root=1-67891233-abcdef012345678912345678;CalledFrom=${"x".repeat(200)}`,
      "Self=1-67891233-12456789abcdef012345678;Root=1-67891233-abcdef012345678912345678",
    ],
    [
      "a field that is not of an id's shape",
      "Root=1-67891233-abcdef012345678912345678;Called From=app;Fine=1",
      "Root=1-67891233-abcdef012345678912345678",
    ],
    [
      "a byte that is not plain text",
      "Root=1-67891233-abcdef012345678912345678;caf\u00e9",
      "Root=1-67891233-abcdef012345678912345678",
    ],
  ])(
    "keeps the fields a trace id begins with, whatever was added after: %s",
    async (_what, said, kept) => {
      const audit = vi.fn<Audit>();
      const app = await framework.orders(createMemoryOrderRepository(), audit);

      await app("/orders/not-a-key", { method: "DELETE", headers: { "x-amzn-trace-id": said } });

      expect(audit.mock.calls[0]?.[0].claimed).toEqual({ traceId: kept });
    },
  );

  it("leaves out what a header said when it is not what was asked for, and answers as it would have", async () => {
    const audit = vi.fn<Audit>();
    const app = await framework.orders(createMemoryOrderRepository(), audit);
    const answer = await app("/orders/not-a-key", {
      method: "DELETE",
      headers: {
        "x-forwarded-for": '203.0.113.9","status":200,"x":"',
        "x-request-id": "an id with spaces in it",
        "x-amzn-trace-id": "x".repeat(129),
      },
    });
    const entry = audit.mock.calls[0]?.[0];

    expect(answer.status).toBe(404);
    expect(entry !== undefined && "claimed" in entry).toBe(false);
    expect(entry?.status).toBe(404);
  });

  it("writes how a request arrived last, in the one order every entry is written in", async () => {
    const audit = vi.fn<Audit>();
    const app = await framework.orders(createMemoryOrderRepository(), audit);

    await app("/orders/not-a-key", {
      method: "DELETE",
      headers: {
        "x-amzn-trace-id": "Root=1-2-3",
        "x-request-id": "req-1",
        "x-forwarded-for": "203.0.113.9",
      },
    });

    const entry = audit.mock.calls[0]?.[0];

    // The order a line is printed in, which is the order the Rust output
    // writes one in: see the golden Rust example's `spec/recording.test.ts`.
    expect(Object.keys(entry ?? {})).toEqual([
      "resource",
      "operation",
      "key",
      "status",
      "request",
      ...(framework.name === "Hono" ? [] : ["peer"]),
      "claimed",
    ]);
    expect(Object.keys(entry?.claimed ?? {})).toEqual(["forwardedFor", "requestId", "traceId"]);
  });

  it("keeps nothing, and changes no answer, where it is handed nowhere to put it", async () => {
    const app = await framework.orders(createMemoryOrderRepository());

    expect((await send(app, "POST", "/orders", validOrder)).status).toBe(201);
  });
});

describe.each(FRAMEWORKS)("what a binding hands the handlers, through $name", (framework) => {
  it("reads its own key under a route that has a parameter called `id`", async () => {
    // Mounted the way a resource that belongs to another is: below a shop.
    const app = await framework.products(createMemoryProductRepository(), "/shops/:id/products");
    const created = await send(app, "POST", "/shops/SHOP-7/products", validProduct);

    // A second product, whose key is the shop's. It is the one a route that
    // read `id` was handed in place of its own, to read, replace or delete.
    await send(app, "POST", "/shops/SHOP-7/products", {
      ...validProduct,
      sku: "SHOP-7",
      name: "Named like the shop",
    });

    const read = await send(app, "GET", "/shops/SHOP-7/products/ABC-1");
    const replaced = await send(app, "PUT", "/shops/SHOP-7/products/ABC-1", {
      ...validProduct,
      name: "Gadget",
    });
    const removed = await send(app, "DELETE", "/shops/SHOP-7/products/ABC-1");
    const left = (await send(app, "GET", "/shops/SHOP-7/products")).body as ProductPage;

    expect(created.location).toBe("/shops/SHOP-7/products/ABC-1");
    expect((read.body as Product).name).toBe("Widget");
    expect([(replaced.body as Product).sku, (replaced.body as Product).name]).toEqual([
      "ABC-1",
      "Gadget",
    ]);
    expect(removed.status).toBe(204);
    expect(left.items.map((product) => [product.sku, product.name])).toEqual([
      ["SHOP-7", "Named like the shop"],
    ]);
  });

  it("refuses a body over the limit in the handlers' own words, and takes one exactly at it", async () => {
    // A repository that says when it is asked: a body over the limit must be
    // answered before one is.
    const asked: string[] = [];
    const repository = createMemoryOrderRepository();
    const app = await framework.orders({
      ...repository,
      create: async (input) => {
        asked.push("create");
        return repository.create(input);
      },
      update: async (key, input) => {
        asked.push("update");
        return repository.update(key, input);
      },
    });
    const atLimit = await send(app, "POST", "/orders", orderOfBytes(MAX_BODY_BYTES));
    const id = (atLimit.body as Order).id;
    const over = [
      await send(app, "POST", "/orders", orderOfBytes(MAX_BODY_BYTES + 1)),
      await send(app, "PUT", `/orders/${id}`, orderOfBytes(MAX_BODY_BYTES + 1)),
      // Thirty times the limit: what one framework used to buffer and parse
      // whole, and the other used to answer with a page of HTML.
      await send(app, "POST", "/orders", orderOfBytes(30 * MAX_BODY_BYTES)),
    ];
    // The key is looked at first: text that cannot be a key names no record,
    // whatever was sent to it. A key that can be one is not looked up before
    // the body is read, so no repository is asked about it either.
    const noKey = await send(app, "PUT", "/orders/not-a-key", orderOfBytes(MAX_BODY_BYTES + 1));
    const noRecord = await send(app, "PUT", `/orders/${NOWHERE}`, orderOfBytes(MAX_BODY_BYTES + 1));

    expect(atLimit.status).toBe(201);
    expect(over.map((answer) => [answer.status, answer.body])).toEqual(
      over.map(() => [413, { error: "too_large" }]),
    );
    expect([noKey.status, noRecord.status]).toEqual([404, 413]);
    expect(asked).toEqual(["create"]);
  });

  it("counts a body that does not say how long it is", async () => {
    const app = await framework.orders(createMemoryOrderRepository());
    // Sent as a stream, a body carries no length: it arrives in chunks, and
    // only counting them finds out how much there is.
    const streamed = (text: string): RequestInit => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new Blob([text]).stream(),
      duplex: "half",
    });
    const atLimit = await app("/orders", streamed(orderOfBytes(MAX_BODY_BYTES)));
    const over = await app("/orders", streamed(orderOfBytes(MAX_BODY_BYTES + 1)));

    expect(atLimit.status).toBe(201);
    expect([over.status, await over.json()]).toEqual([413, { error: "too_large" }]);
  });

  it.skipIf(decodesBeforeRouting(framework))(
    "answers a key that cannot be decoded as it does any key that names no record",
    async () => {
      const orders = await framework.orders(createMemoryOrderRepository());
      const books = await framework.books(createMemoryBookRepository());
      const tags = await framework.tags(createMemoryTagRepository());
      // `%zz` is not an escape, `%E0%A4%A` is one cut short, and `%ff` escapes
      // a byte that is not UTF-8 text. Express answered each with a 400 of its
      // own, as HTML, before any route was asked.
      const answers = [
        await send(orders, "GET", "/orders/%zz"),
        await send(orders, "PUT", "/orders/%zz", validOrder),
        await send(orders, "DELETE", "/orders/%E0%A4%A"),
        await send(books, "GET", "/books/%ff"),
        await send(tags, "GET", "/tags/%zz"),
        await send(tags, "DELETE", "/tags/a%20b%ff"),
      ];

      expect(answers.map((answer) => [answer.status, answer.body])).toEqual(
        answers.map(() => [404, { error: "not_found" }]),
      );
    },
  );

  it("finds a text key with a percent sign in it at the address it was given", async () => {
    const tags = await framework.tags(createMemoryTagRepository());
    const created = await send(tags, "POST", "/tags", { slug: "100%" });

    // Its address escapes the percent sign, and that address is one every
    // framework reads back as the text it was.
    expect(created.location).toBe("/tags/100%25");
    expect((await send(tags, "GET", "/tags/100%25")).status).toBe(200);
  });

  it.skipIf(decodesBeforeRouting(framework))(
    "reads a text key that only looks like a broken escape as the text it is",
    async () => {
      const tags = await framework.tags(createMemoryTagRepository());

      await send(tags, "POST", "/tags", { slug: "100%" });

      // Sent bare, the sign begins no escape, and the text is handed over as
      // it was sent.
      expect((await send(tags, "GET", "/tags/100%")).status).toBe(200);
    },
  );

  it("answers in the handlers' own JSON whatever a body that is called JSON claims besides", async () => {
    const app = await framework.orders(createMemoryOrderRepository());
    const body = JSON.stringify(validOrder);
    // Each is called JSON, which is what has it read at all: one called
    // anything else is answered 415 by the handlers, unread, and that has a
    // test of its own above.
    const JSON_TYPE = { "content-type": "application/json" };
    const claims: readonly RequestInit[] = [
      { headers: { "content-type": "application/json; charset=bogus" }, body },
      { headers: { "content-type": "application/json; charset=utf-16le" }, body },
      { headers: { ...JSON_TYPE, "content-encoding": "bogus" }, body },
      // Says it is compressed and is not, and then one that is.
      { headers: { ...JSON_TYPE, "content-encoding": "gzip" }, body },
      { headers: { ...JSON_TYPE, "content-encoding": "gzip" }, body: gzipped(body) },
    ];
    const answers = await Promise.all(
      claims.map(async (claim) => {
        const response = await app("/orders", { method: "POST", ...claim });

        return {
          json: response.headers.get("content-type")?.startsWith("application/json") ?? false,
          answer: [response.status, response.status === 201 ? "a record" : await response.json()],
        };
      }),
    );

    // Which of the two answers each gets still depends on the framework, and
    // that is pinned below, where it is called what it is. What does not
    // depend on it: the answer is one the handlers give, in JSON. Express's
    // parser used to answer three of these itself, with a 415 page.
    expect(answers.map((answer) => answer.json)).toEqual(claims.map(() => true));
    expect(
      answers.filter(
        ({ answer }) =>
          JSON.stringify(answer) !== JSON.stringify([201, "a record"]) &&
          JSON.stringify(answer) !== JSON.stringify([400, { error: "malformed" }]),
      ),
    ).toEqual([]);
  });
});

// Where the frameworks still differ, pinned so that it is a list someone can
// read and not a surprise. Each difference is in something a framework settles
// before a handler is asked. None is in what a handler answers for what it is
// handed. Every list below is in the order Hono, Express, Fastify.
//
// How the bytes of a body become text: Express's parser inflates a compressed
// body and decodes by the charset the request declares, refusing one it does
// not know. Hono and Fastify read the bytes they were sent as UTF-8, which is
// what JSON is defined to be, and look at neither header.
//
// What a body is called, where it is called nothing a media type can be:
// Fastify answers that itself, 415 in its own words, where Hono and Express
// hand the handlers a body they did not read, to be answered 415 in theirs.
//
// A method no route was written for: Express answers `OPTIONS` itself for a
// path it has routes on, where Hono and Fastify have nothing to answer it with.
//
// And a path that cannot be decoded: Fastify decodes a path before it looks
// for a route, so with routes registered on it by hand it answers such a path
// itself. Hono and Express hand the key to a handler.
describe("where the frameworks still differ, before a handler is asked", () => {
  const body = JSON.stringify(validOrder);

  it("OPTIONS: Express says what the path allows, Hono and Fastify have no such route", async () => {
    const answers = await Promise.all(
      FRAMEWORKS.map(async (framework) => {
        const app = await framework.orders(createMemoryOrderRepository());
        const response = await app("/orders", { method: "OPTIONS" });

        return [response.status, response.headers.get("allow")];
      }),
    );

    expect(answers).toEqual([
      [404, null],
      [200, "GET, HEAD, POST"],
      [404, null],
    ]);
  });

  /** The status a create is answered with, by each framework in turn. */
  const posted = async (claim: RequestInit): Promise<readonly number[]> =>
    Promise.all(
      FRAMEWORKS.map(async (framework) => {
        const app = await framework.orders(createMemoryOrderRepository());

        return (await app("/orders", { method: "POST", ...claim })).status;
      }),
    );

  /** What every body here is called, which is what has it read at all. */
  const JSON_TYPE = { "content-type": "application/json" };

  it("a compressed body: Express inflates it, Hono and Fastify read the compressed bytes as text", async () => {
    expect(
      await posted({ headers: { ...JSON_TYPE, "content-encoding": "gzip" }, body: gzipped(body) }),
    ).toEqual([400, 201, 400]);
  });

  it("a body that only claims to be compressed: Express tries to inflate it, the others do not look", async () => {
    expect(await posted({ headers: { ...JSON_TYPE, "content-encoding": "gzip" }, body })).toEqual([
      201, 400, 201,
    ]);
    expect(await posted({ headers: { ...JSON_TYPE, "content-encoding": "bogus" }, body })).toEqual([
      201, 400, 201,
    ]);
  });

  // Refused by all three, and nothing of the body is read by any. What
  // differs is who says so. Fastify reads a request's `Content-Type` before
  // it looks for anything to hand the body to, and answers one that is no
  // media type itself. A browser never sends such a type for a page: one a
  // page sets that is not one of the three it may send unasked is asked
  // about first.
  it("a Content-Type that is no media type: Fastify refuses it in its own words, the others in the handlers'", async () => {
    const refusedAs = async (type: string): Promise<readonly unknown[]> =>
      Promise.all(
        FRAMEWORKS.map(async (framework) => {
          const app = await framework.orders(createMemoryOrderRepository());
          const response = await app("/orders", {
            method: "POST",
            headers: { "content-type": type },
            body,
          });
          const said = (await response.json()) as Readonly<{ error?: string; code?: string }>;

          return [response.status, said.code ?? said.error];
        }),
      );
    const each = [
      [415, "unsupported_media_type"],
      [415, "unsupported_media_type"],
      [415, "FST_ERR_CTP_INVALID_MEDIA_TYPE"],
    ];

    expect(await refusedAs("")).toEqual(each);
    expect(await refusedAs("json")).toEqual(each);
  });

  it("a charset: Express decodes by the one declared and refuses one it does not know", async () => {
    const latin1 = { ...validOrder, customer: { ...validOrder.customer, name: "Zo\u00eb" } };
    const stored = await Promise.all(
      FRAMEWORKS.map(async (framework) => {
        const app = await framework.orders(createMemoryOrderRepository());
        const response = await app("/orders", {
          method: "POST",
          headers: { "content-type": "application/json; charset=iso-8859-1" },
          body: new Uint8Array(Buffer.from(JSON.stringify(latin1), "latin1")),
        });

        return ((await response.json()) as Order).customer.name;
      }),
    );

    expect(
      await posted({ headers: { "content-type": "application/json; charset=bogus" }, body }),
    ).toEqual([201, 400, 201]);
    // One byte, 0xEB, which is e with a diaeresis in Latin-1 and not a character in UTF-8.
    expect(stored).toEqual(["Zo\ufffd", "Zo\u00eb", "Zo\ufffd"]);
  });

  it("a path that cannot be decoded: Fastify answers it itself, the others ask a handler", async () => {
    const answers = await Promise.all(
      FRAMEWORKS.map(async (framework) => {
        const tags = await framework.tags(createMemoryTagRepository());

        await send(tags, "POST", "/tags", { slug: "100%" });

        const broken = await send(tags, "GET", "/tags/%zz");
        const bare = await send(tags, "GET", "/tags/100%");

        return [
          broken.status,
          // The handlers' word for it, or the framework's own.
          (broken.body as Readonly<{ error?: string; code?: string }>).code ??
            (broken.body as Readonly<{ error?: string }>).error,
          bare.status,
        ];
      }),
    );

    expect(answers).toEqual([
      [404, "not_found", 200],
      [404, "not_found", 200],
      [400, "FST_ERR_BAD_URL", 400],
    ]);
  });
});

// A request's body can be read once. An app that reads it before the routes
// are asked (to check a signature, to log it, to parse it for every route)
// has not thereby sent the routes an empty one.
describe("a body the app has already read", () => {
  it("is used as Hono kept it, by routes that otherwise count it off the wire themselves", async () => {
    const seen: string[] = [];
    const app = new Hono()
      .use(async (c, next) => {
        seen.push(await c.req.text());
        await next();
      })
      .route("/orders", createOrderRoutes(createMemoryOrderRepository()));
    const created = await send(async (url, init) => app.request(url, init), "POST", "/orders", {
      ...validOrder,
      notes: "Read twice.",
    });

    expect(created.status).toBe(201);
    expect((created.body as Order).notes).toBe("Read twice.");
    expect(seen).toHaveLength(1);
  });

  it("is not Fastify's concern: the routes read a body their own way, and the app's other routes keep theirs", async () => {
    // Fastify has no body to be read twice: a body is parsed once, by the
    // parser of the scope its route is in. The generated plugin swaps the
    // parsers of its own scope, so what has to hold is that it swapped no
    // one else's.
    const instance = Fastify();

    instance.post("/echo", async (request) => ({ parsed: request.body }));
    void instance.register(createFastifyOrderRoutes(createMemoryOrderRepository()), {
      prefix: "/orders",
    });
    await instance.listen({ port: 0, host: "127.0.0.1" });
    onTestFinished(() => instance.close());

    const { port } = instance.server.address() as AddressInfo;
    const app: Ask = (url, init) => fetch(`http://127.0.0.1:${port}${url}`, init);
    const echoed = await send(app, "POST", "/echo", { still: "an object" });
    const refused = await app("/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const created = await send(app, "POST", "/orders", validOrder);
    const malformed = await app("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    // Outside the plugin, Fastify's own parser and Fastify's own refusal.
    expect(echoed.body).toEqual({ parsed: { still: "an object" } });
    expect(((await refused.json()) as Readonly<{ code: string }>).code).toBe(
      "FST_ERR_CTP_INVALID_JSON_BODY",
    );
    // Inside it, the handlers' answers.
    expect(created.status).toBe(201);
    expect([malformed.status, await malformed.json()]).toEqual([400, { error: "malformed" }]);
  });

  it("is used as an app-wide Express parser left it", async () => {
    const app = await listening(
      express()
        .use(express.json())
        .use("/orders", createExpressOrderRoutes(createMemoryOrderRepository())),
    );
    const created = await send(app, "POST", "/orders", { ...validOrder, notes: "Parsed once." });

    expect(created.status).toBe(201);
    expect((created.body as Order).notes).toBe("Parsed once.");
  });

  it("is read as the JSON it is where an app-wide Express parser left it as bytes", async () => {
    // As an app does that checks what a webhook was signed with: the body is
    // kept as the bytes it arrived as, for every route. Bytes taken for a
    // parsed body have no field of a record, so a create was refused for
    // lacking every one, and a change was answered as made with nothing in it.
    const app = await listening(
      express()
        .use(express.raw({ type: () => true }))
        .use("/orders", createExpressOrderRoutes(createMemoryOrderRepository())),
    );
    const created = await send(app, "POST", "/orders", { ...validOrder, notes: "Kept as bytes." });
    const { id } = created.body as Order;
    const changed = await send(app, "PATCH", `/orders/${id}`, { notes: "Changed." });
    const replaced = await send(app, "PUT", `/orders/${id}`, { ...validOrder, notes: "Replaced." });
    const malformed = await app("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    expect(created.status).toBe(201);
    expect((created.body as Order).notes).toBe("Kept as bytes.");
    expect([changed.status, (changed.body as Order).notes]).toEqual([200, "Changed."]);
    expect([replaced.status, (replaced.body as Order).notes]).toEqual([200, "Replaced."]);
    expect(((await send(app, "GET", `/orders/${id}`)).body as Order).notes).toBe("Replaced.");
    expect([malformed.status, await malformed.json()]).toEqual([400, { error: "malformed" }]);
  });
});

describe("what only the in-memory repository does", () => {
  it("continues after the highest key it was seeded with", async () => {
    const app = await hono.books(createMemoryBookRepository({ seed: [{ ...validBook, id: 7 }] }));

    expect(((await send(app, "POST", "/books", validBook)).body as Book).id).toBe(8);
  });

  it("numbers on from a seed of any size", async () => {
    // The next number used to be `Math.max` over every key at once, spread
    // into its arguments: past a couple of hundred thousand records that is
    // more arguments than a call can take, and the create threw.
    const seed = Array.from({ length: 250_000 }, (_, index) => ({ ...validBook, id: index + 1 }));
    const app = await hono.books(createMemoryBookRepository({ seed }));

    expect(((await send(app, "POST", "/books", validBook)).body as Book).id).toBe(250_001);
  });

  it("finds a record seeded under capitals at the address every key is read as", async () => {
    const id = "0F285604-1739-4711-A2A2-FBAAD5E66E80";
    const seeded: Order = { ...validOrder, currency: "GBP", id };
    const app = await hono.orders(createMemoryOrderRepository({ seed: [seeded] }));
    const found = await send(app, "GET", `/orders/${id}`);

    // A key is read out of a URL in lower case. Keyed as it was seeded, this
    // record would be on the list and at no address.
    expect(found.status).toBe(200);
    expect((found.body as Order).id).toBe(id.toLowerCase());
  });
});

describe("a project's resources mounted on one Express app", () => {
  it("answers its health check and serves every resource", async () => {
    const app = await listening(createExpressApp(memoryRepositories({ tickets: managed })));
    const health = await app("/health");
    const pages = await Promise.all(
      resources.map(async (resource) => (await send(app, "GET", `/${resource}`)).body),
    );

    expect(await health.json()).toEqual({ ok: true });
    // Not advertising the framework is the usual production setting.
    expect(health.headers.get("x-powered-by")).toBeNull();
    expect(pages).toEqual(resources.map(() => ({ items: [], total: 0 })));
  });
});

describe("what choosing another API framework changes", () => {
  const SHARED = ["schema.ts", "model.ts", "repository.ts", "handlers.ts", "openapi.ts"] as const;

  const source = (tree: string, resource: string, file: string): Promise<string> =>
    readFile(new URL(`./${tree}/${resource}/${file}`, import.meta.url), "utf8");

  it.each(["express", "fastify"])(
    "is the routes module, and no other module both stacks have: Hono and %s",
    async (tree) => {
      const pairs = await Promise.all(
        TABLES.flatMap((resource) =>
          [...SHARED, "routes.ts"].map(async (file) => ({
            file,
            same:
              (await source("generated", resource, file)) === (await source(tree, resource, file)),
          })),
        ),
      );

      // What an operation answers lives in handlers.ts, and what the API says
      // of itself in openapi.ts. Both are word for word the same under every
      // framework. Only the binding differs.
      expect(pairs.filter((pair) => !pair.same).map((pair) => pair.file)).toEqual(
        TABLES.map(() => "routes.ts"),
      );
    },
  );
});
