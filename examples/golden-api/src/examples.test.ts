import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";

import { PGlite } from "@electric-sql/pglite";
import Fastify from "fastify";
import { Hono } from "hono";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import type { ResourceExample, Managed, Repositories } from "./express/app";
import { createApp, examples, memoryRepositories, resources } from "./express/app";
import { createBookRoutes, createPostgresBookRepository } from "./generated/books";
import { createCategoryRoutes, createPostgresCategoryRepository } from "./generated/categories";
import { createCustomerRoutes, createPostgresCustomerRepository } from "./generated/customers";
import { createDeviceRoutes, createPostgresDeviceRepository } from "./generated/devices";
import { createMeetingRoutes, createPostgresMeetingRepository } from "./generated/meetings";
import type { SqlClient } from "./generated/orders";
import { createOrderRoutes, createPostgresOrderRepository } from "./generated/orders";
import { createPostgresProductRepository, createProductRoutes } from "./generated/products";
import { createPostgresSeatRepository, createSeatRoutes } from "./generated/seats";
import { createPostgresTagRepository, createTagRoutes } from "./generated/tags";
import { createPostgresTicketRepository, createTicketRoutes } from "./generated/tickets";
import { createBookRoutes as createFastifyBookRoutes } from "./fastify/books";
import { createCategoryRoutes as createFastifyCategoryRoutes } from "./fastify/categories";
import { createCustomerRoutes as createFastifyCustomerRoutes } from "./fastify/customers";
import { createDeviceRoutes as createFastifyDeviceRoutes } from "./fastify/devices";
import { createMeetingRoutes as createFastifyMeetingRoutes } from "./fastify/meetings";
import { createOrderRoutes as createFastifyOrderRoutes } from "./fastify/orders";
import { createProductRoutes as createFastifyProductRoutes } from "./fastify/products";
import { createSeatRoutes as createFastifySeatRoutes } from "./fastify/seats";
import { createTagRoutes as createFastifyTagRoutes } from "./fastify/tags";
import { createTicketRoutes as createFastifyTicketRoutes } from "./fastify/tickets";
import type { Ask } from "./serving";
import { listening } from "./serving";

// The generated examples, used for what they are for: every resource is
// created, read, listed, replaced and deleted with nothing but the two bodies
// its own example module holds. Nothing here knows what an order or a seat
// is. That is the claim under test: an example made from a schema is a record
// the schema's own validator accepts and every kind of storage keeps, so a
// project's tests can write to a resource the day it is added.
//
// It is also the check on the examples themselves. Each one was chosen from
// rules (a pattern, a bound, a set of options), and a rule read slightly wrong
// is a 422 here.
//
// Every framework and every kind of storage, as in the routes' own spec: the
// Express app is the generated one, the Hono and Fastify apps are the
// generated routes mounted the way each framework's app module mounts them.
//
// And one kind of storage more than that spec has. Postgres embedded in this
// process (PGlite) is Postgres's own code, and it is still not a Postgres
// server: no wire protocol, no driver turning a column into a JavaScript
// value, one major version. With GOLDEN_DATABASE_URL set, every case also
// runs against the server it names, through node-postgres, which is what a
// created project runs on in production. CI sets it. Without it those cases
// are not defined, and the last case in this file says so on CI.

// The one field of a ticket nothing can fill but the app.
const managed: Managed = { tickets: () => ({ status: "open" }) };

/** A Postgres, as what this spec needs of one: a client for the repositories, and a way to run a script. */
type Database = Readonly<{
  client: SqlClient;
  run: (sql: string) => Promise<void>;
  close: () => Promise<void>;
}>;

const embedded = (): Database => {
  const database = new PGlite();

  return {
    client: database,
    run: async (sql) => {
      await database.exec(sql);
    },
    close: () => database.close(),
  };
};

/** A schema of this spec's own, so that it can be run again against a server that is kept. */
const SCHEMA = "golden_examples";

const server = (url: string): Database => {
  // Every connection the pool opens looks in that schema first, and creates
  // its tables there.
  const pool = new Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });

  return {
    client: pool,
    // Sent with no values, a script goes as one message, which Postgres runs
    // statement by statement.
    run: async (sql) => {
      await pool.query(sql);
    },
    close: () => pool.end(),
  };
};

const inPostgres = (client: SqlClient): Repositories => ({
  orders: createPostgresOrderRepository(client),
  products: createPostgresProductRepository(client),
  books: createPostgresBookRepository(client),
  tickets: createPostgresTicketRepository(client, { managed: managed.tickets }),
  meetings: createPostgresMeetingRepository(client),
  devices: createPostgresDeviceRepository(client),
  seats: createPostgresSeatRepository(client),
  tags: createPostgresTagRepository(client),
  categories: createPostgresCategoryRepository(client),
  customers: createPostgresCustomerRepository(client),
});

const SERVER_URL = process.env["GOLDEN_DATABASE_URL"];

const DATABASES: readonly Readonly<{ name: string; database: Database }>[] = [
  { name: "in Postgres, embedded", database: embedded() },
  ...(SERVER_URL === undefined || SERVER_URL === ""
    ? []
    : [{ name: "in Postgres, a server", database: server(SERVER_URL) }]),
];

const BACKENDS = [
  { name: "in memory", repositories: () => memoryRepositories(managed) },
  ...DATABASES.map(({ name, database }) => ({
    name,
    repositories: () => inPostgres(database.client),
  })),
];

const inHono = async (repositories: Repositories): Promise<Ask> => {
  const app = new Hono()
    .route("/orders", createOrderRoutes(repositories.orders))
    .route("/products", createProductRoutes(repositories.products))
    .route("/books", createBookRoutes(repositories.books))
    .route("/tickets", createTicketRoutes(repositories.tickets))
    .route("/meetings", createMeetingRoutes(repositories.meetings))
    .route("/devices", createDeviceRoutes(repositories.devices))
    .route("/seats", createSeatRoutes(repositories.seats))
    .route("/tags", createTagRoutes(repositories.tags))
    .route("/categories", createCategoryRoutes(repositories.categories))
    .route("/customers", createCustomerRoutes(repositories.customers));

  return async (url, init) => app.request(url, init);
};

/** Every resource's generated plugin, registered on one instance the way each says to be. */
const inFastify = async (repositories: Repositories): Promise<Ask> => {
  const app = Fastify();

  void app
    .register(createFastifyOrderRoutes(repositories.orders), { prefix: "/orders" })
    .register(createFastifyProductRoutes(repositories.products), { prefix: "/products" })
    .register(createFastifyBookRoutes(repositories.books), { prefix: "/books" })
    .register(createFastifyTicketRoutes(repositories.tickets), { prefix: "/tickets" })
    .register(createFastifyMeetingRoutes(repositories.meetings), { prefix: "/meetings" })
    .register(createFastifyDeviceRoutes(repositories.devices), { prefix: "/devices" })
    .register(createFastifySeatRoutes(repositories.seats), { prefix: "/seats" })
    .register(createFastifyTagRoutes(repositories.tags), { prefix: "/tags" })
    .register(createFastifyCategoryRoutes(repositories.categories), { prefix: "/categories" })
    .register(createFastifyCustomerRoutes(repositories.customers), { prefix: "/customers" });
  await app.listen({ port: 0, host: "127.0.0.1" });
  onTestFinished(() => app.close());

  const { port } = app.server.address() as AddressInfo;

  return (url, init) => fetch(`http://127.0.0.1:${port}${url}`, init);
};

const FRAMEWORKS = [
  { name: "Hono", serving: inHono },
  { name: "Express", serving: (repositories: Repositories) => listening(createApp(repositories)) },
  { name: "Fastify", serving: inFastify },
] as const;

beforeAll(async () => {
  const tables = await Promise.all(
    resources.map((resource) =>
      readFile(new URL(`./generated/${resource}/table.sql`, import.meta.url), "utf8"),
    ),
  );

  // One database after another, and one table after another in each: a
  // server left over from an earlier run is emptied of what that run made.
  await DATABASES.reduce<Promise<void>>(async (before, { database }) => {
    await before;
    await database.run(`drop schema if exists "${SCHEMA}" cascade; create schema "${SCHEMA}";`);
    await database.run(`set search_path to "${SCHEMA}";`);
    await tables.reduce<Promise<void>>(async (previous, sql) => {
      await previous;
      await database.run(sql);
    }, Promise.resolve());
  }, Promise.resolve());
});

afterAll(() => Promise.all(DATABASES.map(({ database }) => database.close())));

type Answer = Readonly<{ status: number; body: unknown }>;

/**
 * A body as the value it holds, or as its text when it is not JSON. A server
 * that fails outright answers in plain words ("Internal Server Error"), and a
 * comparison that shows a 500 with those words says more than a parser
 * complaining about their first letter.
 */
const read = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

const send = async (ask: Ask, method: string, path: string, body?: unknown): Promise<Answer> => {
  const response = await ask(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const text = await response.text();

  return { status: response.status, body: text === "" ? undefined : read(text) };
};

/** A value as it travels: what JSON makes of it, a `Date` becoming its text. */
const onTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown;

const keyOf = (record: unknown, example: ResourceExample): string =>
  encodeURIComponent(String((record as Readonly<Record<string, unknown>>)[example.key]));

describe("every resource has an example", () => {
  it("one for each that is mounted: none of these schemas leaves a record unmade", () => {
    expect(examples.map((example) => example.resource)).toEqual([...resources]);
  });

  it.each(examples)("$resource: the two bodies differ, so a replace has to write", (example) => {
    expect(example.bodies.replace).not.toEqual(example.bodies.create);
  });
});

// The other claim an example makes: that each change listed beside it is one
// the resource refuses, and refuses by the name of the field. A rule read
// slightly wrong in making a case is a 201 here, or a 422 about something else.
describe.each(FRAMEWORKS)("$name", (framework) => {
  it.each(examples)("$resource: every rule its schema states is held to", async (example) => {
    const ask = await framework.serving(memoryRepositories(managed));
    const answers = await Promise.all(
      example.refused.map(async ({ field, that, value }) => {
        const { [field]: _, ...rest } = example.bodies.create as Readonly<Record<string, unknown>>;
        const { status, body } = await send(
          ask,
          "POST",
          `/${example.resource}`,
          value === undefined ? rest : { ...rest, [field]: value },
        );
        const { issues = [] } = body as Readonly<{
          issues?: readonly Readonly<{ path: string }>[];
        }>;
        const named = issues.some(({ path }) => path === field || path.startsWith(`${field}.`));

        return { case: `${field}: ${that}`, status, named };
      }),
    );

    expect(example.refused).not.toEqual([]);
    expect(answers).toEqual(
      example.refused.map(({ field, that }) => ({
        case: `${field}: ${that}`,
        status: 422,
        named: true,
      })),
    );
  });

  describe.each(BACKENDS)("$name", (backend) => {
    beforeEach(async () => {
      await Promise.all(
        DATABASES.map(({ database }) =>
          database.run(
            `truncate ${resources.map((table) => `"${table}"`).join(", ")} restart identity`,
          ),
        ),
      );
    });

    it.each(examples)(
      "$resource: its example is created, read, listed, replaced and deleted",
      async (example) => {
        const ask = await framework.serving(backend.repositories());
        const at = `/${example.resource}`;

        // The status and the body together, so that a refusal shows what was
        // refused: a 422 here prints the issues the validator raised.
        const created = await send(ask, "POST", at, example.bodies.create);

        expect(created).toMatchObject({ status: 201 });
        // What a record holds is what its validator handed over: the body
        // with defaults filled in, and with nothing lost on the way to
        // storage or back.
        expect(created.body).toMatchObject(
          onTheWire(await example.accepted(example.bodies.create)) as object,
        );

        const one = `${at}/${keyOf(created.body, example)}`;

        expect(await send(ask, "GET", one)).toEqual({ status: 200, body: created.body });
        expect(await send(ask, "GET", at)).toEqual({
          status: 200,
          body: { items: [created.body], total: 1 },
        });

        const replaced = await send(ask, "PUT", one, example.bodies.replace);

        expect(replaced).toMatchObject({ status: 200 });
        expect(replaced.body).toMatchObject(
          onTheWire(await example.accepted(example.bodies.replace)) as object,
        );
        // The same record, changed: it is still found where it was, and what
        // is found there is what the replace answered, not what was created.
        expect(keyOf(replaced.body, example)).toBe(keyOf(created.body, example));
        expect(replaced.body).not.toEqual(created.body);
        expect(await send(ask, "GET", one)).toEqual({ status: 200, body: replaced.body });

        expect(await send(ask, "DELETE", one)).toEqual({ status: 204, body: undefined });
        expect(await send(ask, "GET", one)).toMatchObject({ status: 404 });
        expect(await send(ask, "GET", at)).toEqual({
          status: 200,
          body: { items: [], total: 0 },
        });
      },
    );
  });
});

describe("a Postgres server", () => {
  // The cases above that need one are simply absent without it, and an absent
  // case fails nothing. On CI that would be a check that stopped running
  // without anyone being told.
  it.runIf(process.env["CI"] !== undefined)("is what CI runs these against", () => {
    expect(DATABASES.map(({ name }) => name)).toContain("in Postgres, a server");
  });
});
