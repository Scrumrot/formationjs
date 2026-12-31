import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { GraphQLInputField, GraphQLObjectType } from "graphql";
import { buildSchema, getNamedType, isEnumType, isInputObjectType, isObjectType } from "graphql";
import { Hono } from "hono";
import { Client } from "pg";
import { afterAll, describe, expect, it, onTestFinished } from "vitest";

import type { Audit, Repositories } from "../../golden-api/linked/src/app";
import { createApp, memoryRepositories } from "../../golden-api/linked/src/app";
import * as limits from "../../golden-api/linked/src/graphql/graph";
import {
  createDeviceRoutes,
  createMemoryDeviceRepository,
} from "../../golden-api/src/generated/devices";
import {
  createMemoryOrderRepository,
  createOrderRoutes,
} from "../../golden-api/src/generated/orders";
import {
  createMemoryProductRepository,
  createProductRoutes,
} from "../../golden-api/src/generated/products";
import { createMemorySeatRepository, createSeatRoutes } from "../../golden-api/src/generated/seats";
import { createMemoryTagRepository, createTagRoutes } from "../../golden-api/src/generated/tags";
import { SHAPES } from "../../golden-api/src/graphql-shapes";
import * as linkedTwin from "../typescript/graphql/linked/graph";
import { createGraphRoutes } from "../typescript/graphql/linked/routes";
import { schemaText as linkedSchema } from "../typescript/graphql/linked/schema";
import type { Repositories as OwnRepositories } from "../typescript/graphql/own/repositories";
import { createGraphRoutes as createOwnGraphRoutes } from "../typescript/graphql/own/routes";
import { schemaText as ownSchema } from "../typescript/graphql/own/schema";
import { createMemoryOddityRepository, createOddityRoutes } from "../typescript/oddities";
import { createMemoryTokenRepository, createTokenRoutes } from "../typescript/tokens";
import { createMemoryVisitRepository, createVisitRoutes } from "../typescript/visits";
import type { Json } from "./agreement";
import { RESOURCES, sentAs } from "./agreement";
import type { Request } from "./graphql-requests";
import {
  ANSWERED,
  APART,
  LISTED,
  NO_DOCUMENT,
  NO_FIT,
  NO_REQUEST,
  NO_RUN,
  NO_VALUE,
  nest,
  OWN,
} from "./graphql-requests";
import type { Ask, Storage } from "./serving";
import {
  DATABASE_URL,
  dropSchemas,
  inHonoLines,
  inMemoryWith,
  inPostgres,
  isBuilt,
  rustService,
  rustServiceHeard,
} from "./serving";

// GraphQL on Rust, as far as it is built: one record by its key, a page of a
// list, and the records the fields of either point at. It is held to the TypeScript service made from
// the same schemas by the same command (`generate.mjs`): both are sent the
// same requests, and what each answers is compared whole, its body to the
// character, so that the order of `data` and of `errors` is compared too.
//
// Where the two part, it is because of a library, and the case is held to what
// each does: `at` and `APART` in `graphql-requests.ts` say which and why.

const quiet: Audit = () => undefined;

const typescript = (repositories: Repositories = memoryRepositories()): Ask => {
  // First, so that it is this graph that is asked and not the app's own,
  // which has writes besides.
  const app = new Hono()
    .route("/graphql", createGraphRoutes(repositories))
    .route("/", createApp(repositories, undefined, undefined, quiet));

  return async (url, init) => app.request(url, init);
};

/** Each key a server minted, by what stands for it in a request. */
type Keys = Readonly<Record<string, string>>;

const JSON_TYPE = { "content-type": "application/json" };

/** Makes a record over its route, and answers it as it was stored. */
const made = async (
  ask: Ask,
  path: string,
  record: Json,
): Promise<Readonly<Record<string, unknown>>> => {
  const answer = await ask(path, {
    method: "POST",
    headers: JSON_TYPE,
    body: sentAs(record),
  });

  expect([path, answer.status]).toEqual([path, 201]);

  return (await answer.json()) as Readonly<Record<string, unknown>>;
};

/** The records the requests read. */
const staffed = async (ask: Ask): Promise<Keys> => {
  const keyOf = async (path: string, record: Json): Promise<string> =>
    String((await made(ask, path, record))["id"]);

  await made(ask, "/badges", { code: "B-1", colour: "red" });
  await made(ask, "/badges", { code: "B-2" });
  await made(ask, "/badges", { code: "a/b", colour: "both" });
  await made(ask, "/desks", { number: 7, floor: 2 });
  await made(ask, "/desks", { number: 30, floor: 1 });
  await made(ask, "/desks", { number: 20 });

  const core = await keyOf("/teams", { name: "Core \u{1f600} \u{e9}" });
  const ada = await keyOf("/members", {
    name: "Ada",
    teamId: core,
    mentorId: null,
    badgeCode: "B-1",
    deskNumber: 7,
  });
  const bob = await keyOf("/members", {
    name: "Bob",
    teamId: core,
    mentorId: ada,
    deskNumber: null,
  });
  const cyd = await keyOf("/members", { name: "Cyd", teamId: core, mentorId: bob });

  // Where a page of one desk ends, in each of two orders.
  const [byNumber = "", byFloor = ""] = await inTurn(["number", "floor"], async (sort) => {
    const page = await ask(`/desks?limit=1&sort=${sort}`, {});

    return String(((await page.json()) as Readonly<{ next?: string }>).next);
  });

  expect([byNumber, byFloor].every((cursor) => cursor.length > 10)).toBe(true);

  return {
    "<core>": core,
    "<ada>": ada,
    "<bob>": bob,
    "<cyd>": cyd,
    "<by-number>": byNumber,
    "<by-floor>": byFloor,
  };
};

/** What a request was answered: all of it that means anything, its body to the character. */
type Said = Readonly<{ status: number; type: string | null; cache: string | null; body: string }>;

const asked = async (
  ask: Ask,
  keys: Keys,
  body: string,
  headers: Readonly<Record<string, string>> = JSON_TYPE,
): Promise<Said> => {
  const answer = await ask("/graphql", {
    method: "POST",
    headers,
    // In bytes, which have no type of their own to be sent under.
    body: new TextEncoder().encode(
      Object.entries(keys).reduce((text, [name, key]) => text.replaceAll(name, key), body),
    ),
  });
  const text = await answer.text();

  return {
    status: answer.status,
    type: answer.headers.get("content-type"),
    cache: answer.headers.get("cache-control"),
    body: Object.entries(keys).reduce((said, [name, key]) => said.replaceAll(key, name), text),
  };
};

/** One thing after another, each answered before the next is asked. */
const inTurn = <T, R>(all: readonly T[], one: (each: T) => Promise<R>): Promise<readonly R[]> =>
  all.reduce<Promise<readonly R[]>>(
    async (before, each) => [...(await before), await one(each)],
    Promise.resolve([]),
  );

const LOCATIONS = /"locations":\[[^\]]*\]/g;

/** The TypeScript service's answer with the place in it that the Rust one says. */
const withPlace = (said: Said, { at }: Request): Said => {
  if (at === undefined) return said;

  const body = said.body.replace(LOCATIONS, `"locations":[{"line":${at[0]},"column":${at[1]}}]`);

  // One that no longer differs is not to be kept as one that does.
  expect(body).not.toBe(said.body);

  return { ...said, body };
};

const GROUPS: readonly (readonly [string, readonly Request[]])[] = [
  ["a query that is run", ANSWERED],
  ["a query that asks for a list", LISTED],
  ["a body that is no request", NO_REQUEST],
  ["text that is no document", NO_DOCUMENT],
  ["a document the schema cannot answer", NO_FIT],
  ["a document that is not run", NO_RUN],
  ["a variable that does not hold what it has to", NO_VALUE],
];

const storages: readonly Storage[] = [
  inMemoryWith({ GOLDEN_APP: "graphql" }),
  ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL, { GOLDEN_APP: "graphql" })]),
];

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

describe("the two schemas", () => {
  const textIn = (file: string): string =>
    /r(#+)"([\s\S]*)"\1;/.exec(
      readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8").replaceAll("\r\n", "\n"),
    )?.[2] ?? "";

  it("are one text, with nothing to write by", () => {
    expect(textIn("../linked/src/graphql/schema.rs")).toBe(linkedSchema);
    expect(textIn("../src/graphql/schema.rs")).toBe(ownSchema);
    expect(linkedSchema).toContain("  member(id: ID!): Member\n");
    expect(linkedSchema).toContain("  ): MemberPage\n");
    expect(linkedSchema + ownSchema).not.toMatch(/Mutation|etag/);
  });

  it("are asked under the same limits, which are the ones a project has", () => {
    const written = readFileSync(
      fileURLToPath(new URL("../linked/src/graphql/graph.rs", import.meta.url)),
      "utf8",
    );
    const limit = (name: string): number =>
      Number(
        new RegExp(`const ${name}: usize = ([0-9_]+);`).exec(written)?.[1]?.replaceAll("_", ""),
      );
    const names = [
      "MAX_BODY_BYTES",
      "MAX_DOCUMENT",
      "MAX_DEPTH",
      "MAX_CALLS",
      "MAX_LISTS",
      "MAX_COST",
      "MAX_KEY",
    ] as const;

    expect(names.map((name) => [name, limit(name)])).toEqual(
      names.map((name) => [name, linkedTwin[name]]),
    );
    expect(names.map((name) => linkedTwin[name])).toEqual(names.map((name) => limits[name]));
  });
});

describe.skipIf(!isBuilt()).each(storages)("GraphQL on Rust, $name", ({ service }) => {
  it.each(GROUPS)("answers as the TypeScript service does: %s", async (_, requests) => {
    const [ts = [], rust = []] = await Promise.all(
      [typescript(), await service()].map(async (ask) => {
        const keys = await staffed(ask);

        return inTurn(requests, ({ body }) => asked(ask, keys, body));
      }),
    );

    expect(requests.length).toBeGreaterThan(10);
    // What each is due, so that two services that are wrong alike are seen.
    expect(ts.map(({ status }, at) => [requests[at]?.said, status])).toEqual(
      requests.map(({ said, due }) => [said, due]),
    );
    expect(requests.map(({ said }, at) => ({ said, ...rust[at] }))).toEqual(
      requests.map((request, at) => ({
        said: request.said,
        ...withPlace(ts[at] as Said, request),
      })),
    );
  });

  it("parts from the TypeScript service where a library makes it, and nowhere is that a failure", async () => {
    const [ts = [], rust = []] = await Promise.all(
      [typescript(), await service()].map(async (ask) => {
        const keys = await staffed(ask);

        return inTurn(APART, ({ body }) => asked(ask, keys, body));
      }),
    );
    const refused = (status: number): string =>
      status === 200 ? '{"data":' : `"error":"${status === 400 ? "malformed" : "invalid"}"`;

    expect(APART.length).toBeGreaterThan(10);
    expect(APART.map(({ said }, at) => [said, ts[at]?.status, rust[at]?.status])).toEqual(
      APART.map((one) => [one.said, one.typescript, one.rust]),
    );
    rust.forEach(({ body }, at) => {
      expect(body).toContain(refused(APART[at]?.rust ?? 0));
    });
  });

  it("reads a body only where it is said to be JSON, in one line", async () => {
    const some = JSON.stringify({ query: `{ __typename }` });
    const types = [
      undefined,
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      "application/graphql",
      "application/graphql-response+json",
      "application/json, text/plain",
      "application/json",
      "Application/JSON; charset=utf-8",
    ];
    const rust = await service();
    const [fromTs = [], fromRust = []] = await Promise.all(
      [typescript(), rust].map((ask) =>
        inTurn(types, (type) =>
          asked(ask, {}, some, type === undefined ? {} : { "content-type": type }),
        ),
      ),
    );

    expect(fromRust.map(({ status }) => status)).toEqual([
      415, 415, 415, 415, 415, 415, 415, 200, 200,
    ]);
    expect(fromRust).toEqual(fromTs);
    // Refused for its type before a byte of it is read: one too large to be
    // read is not told so.
    expect(
      (await asked(rust, {}, "x".repeat(200_000), { "content-type": "text/plain" })).status,
    ).toBe(415);
  });

  it("answers a POST at its one address, and nothing else", async () => {
    const asks = [typescript(), await service()];
    const some = JSON.stringify({ query: `{ __typename }` });
    const requests: readonly (readonly [string, RequestInit])[] = [
      ["/graphql", {}],
      [`/graphql?query=${encodeURIComponent("{ __typename }")}`, {}],
      ["/graphql", { method: "HEAD" }],
      ["/graphql", { method: "PUT", headers: JSON_TYPE, body: some }],
      ["/graphql", { method: "PATCH", headers: JSON_TYPE, body: some }],
      ["/graphql", { method: "DELETE" }],
      ["/graphql", { method: "OPTIONS" }],
      ["/graphql/", { method: "POST", headers: JSON_TYPE, body: some }],
      ["/graphql/schema", {}],
      // And one that is answered, for the address to have been the reason.
      ["/graphql?query=nothing", { method: "POST", headers: JSON_TYPE, body: some }],
    ];
    const [ts, rust] = await Promise.all(
      asks.map((ask) => inTurn(requests, async ([path, init]) => (await ask(path, init)).status)),
    );

    expect(rust).toEqual([404, 404, 404, 404, 404, 404, 404, 404, 404, 200]);
    expect(rust).toEqual(ts);
  });

  it("counts what a document unfolds to no further than the limit, and holds a deep one to the schema with stack to spare", async () => {
    const ask = await service();
    const depths = [100, 150, 199, 200, 201, 300, 1_500, 3_500];
    // Every way there is to open a bracket inside another, closed and not. A
    // stack that ran out would end the process, and the next would not be
    // answered at all.
    const deep = depths.flatMap((depth) => [
      `{ x(a: ${nest(Math.min(depth, 1_900), "{a:", "}", "1")}) }`,
      `{ badge(id: "B-1") { code } badge(id: ${nest(depth, "[", "]")}) { code } }`,
      `{ ${nest(Math.min(depth, 2_500), "a{", "}", "a")} }`,
      `{ __typename } fragment F on Member { ${nest(Math.min(depth, 800), "mentor{", "}", "id")} }`,
      `{ __typename } fragment F on Query { ${nest(Math.min(depth, 1_500), "...{", "}", "__typename")} }`,
      `query ($v: ID = ${nest(depth, "[", "]")}) { __typename }`,
      `query ($v: ${nest(depth, "[", "]", "ID")}) { __typename }`,
      `{ __typename @include(if: ${nest(depth, "[", "]")}) }`,
      `{ a${"(a:{a:[".repeat(Math.min(depth, 1_100))}`,
      "{a".repeat(depth),
      "}".repeat(depth),
    ]);
    // Fragments inside fragments, each with fields as deep as another may be.
    const both = `{ __typename } ${Array.from({ length: 24 }, (_, at) => `fragment f${at} on Member{${nest(30, "mentor{", "}", `...f${at + 1}`)}}`).join("")}fragment f24 on Member{id}`;
    const started = performance.now();
    const shapes = await inTurn(SHAPES, ([, query]) => asked(ask, {}, JSON.stringify({ query })));
    const taken = performance.now() - started;
    const answers = await inTurn([...deep, both], (query) =>
      asked(ask, {}, JSON.stringify({ query })),
    );

    expect(SHAPES.length).toBeGreaterThan(3);
    shapes.forEach(({ status, body }) => {
      expect(status).toBe(422);
      expect(body).toMatch(/Asks for more than 10000 fields in all|Has more than 12 fragments/);
    });
    // A build with nothing optimized. One that was walked to its end would be
    // eight million visits, and minutes of it.
    expect(taken).toBeLessThan(5_000);
    expect(both.length).toBeLessThanOrEqual(limits.MAX_DOCUMENT);
    expect(deep.every((query) => query.length <= limits.MAX_DOCUMENT)).toBe(true);
    answers.forEach(({ status, body }) => {
      expect([400, 422]).toContain(status);
      expect(body.length).toBeLessThan(400);
    });
    expect((await asked(ask, {}, JSON.stringify({ query: "{ __typename }" }))).status).toBe(200);
  });
});

describe.skipIf(!isBuilt())("GraphQL on Rust, asked in lines", () => {
  it("does not take a body that is called JSON on one line and something else on another", async () => {
    const some = JSON.stringify({ query: `{ __typename }` });
    const rust = (await rustServiceHeard({ GOLDEN_APP: "graphql" })).inLines;
    const ts = inHonoLines("/graphql", createGraphRoutes(memoryRepositories()));
    const json = ["Content-Type", "application/json"] as const;
    const plain = ["content-type", "text/plain"] as const;
    const lines = [[json], [json, plain], [plain, json], [json, json], []];
    const both = await inTurn([ts, rust], (ask) =>
      inTurn(lines, (some_) => ask("/graphql", "POST", some_, some)),
    );

    expect(both[1]).toEqual([200, 415, 415, 415, 415]);
    expect(both[1]).toEqual(both[0]);
  });
});

// ---- Eight resources of the crate's own ------------------------------------------

/** Eight resources of this crate's own, in memory, with their graph. */
const own = (repositories: OwnRepositories): Ask => {
  const app = new Hono()
    .route("/orders", createOrderRoutes(repositories.orders))
    .route("/products", createProductRoutes(repositories.products))
    .route("/devices", createDeviceRoutes(repositories.devices))
    .route("/seats", createSeatRoutes(repositories.seats))
    .route("/tags", createTagRoutes(repositories.tags))
    .route("/oddities", createOddityRoutes(repositories.oddities))
    .route("/visits", createVisitRoutes(repositories.visits))
    .route("/tokens", createTokenRoutes(repositories.tokens))
    .route("/graphql", createOwnGraphRoutes(repositories));

  return async (url, init) => app.request(url, init);
};

const ownMemory = (): OwnRepositories => ({
  orders: createMemoryOrderRepository(),
  products: createMemoryProductRepository(),
  devices: createMemoryDeviceRepository(),
  seats: createMemorySeatRepository(),
  tags: createMemoryTagRepository(),
  oddities: createMemoryOddityRepository(),
  visits: createMemoryVisitRepository(),
  tokens: createMemoryTokenRepository(),
});

/** Every field a type has, and every field of each it holds. */
const whole = (type: GraphQLObjectType): string =>
  Object.values(type.getFields())
    .map((field) => {
      const inside = getNamedType(field.type);

      return isObjectType(inside) ? `${field.name} { ${whole(inside)} }` : field.name;
    })
    .join(" ");

// Each field of `Query` with the path its resource's routes are at.
const SLUGS = [
  ["order", "orders"],
  ["product", "products"],
  ["device", "devices"],
  ["seat", "seats"],
  ["tag", "tags"],
  ["oddity", "oddities"],
  ["visit", "visits"],
  ["token", "tokens"],
] as const;

/** A page as a query and as a route both answer it, as far as either is read here. */
type Paged = Readonly<{
  items: readonly Readonly<Record<string, unknown>>[];
  total: number;
  next?: string | null;
}>;

/** What narrows a list and puts it in order, as a query's variables and as an address's parameters. */
type Narrowed = Readonly<{
  variables: Readonly<Record<string, unknown>>;
  parameters: Readonly<Record<string, string>>;
}>;

/**
 * What a route answered, as GraphQL says it: `graphql` writes minus zero as `0`,
 * and both services do. The routes of the Rust one hand it back as it was sent
 * where it is kept in memory. Written as JSON here, it is `0` too.
 */
const unsigned = <T>(answered: T): T => JSON.parse(JSON.stringify(answered)) as T;

/** The page the route answers, with the fields a query asks of each record, and null for none. */
const asQueried = (routed: Paged, names: readonly string[], cursors: boolean): Paged => ({
  items: routed.items.map((record) =>
    Object.fromEntries(names.map((name) => [name, record[name] ?? null])),
  ),
  total: routed.total,
  ...(cursors ? { next: routed.next ?? null } : {}),
});

const ownStorages: readonly Storage[] = [
  inMemoryWith({ GOLDEN_APP: "graphql-own" }),
  ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL, { GOLDEN_APP: "graphql-own" })]),
];

describe.skipIf(!isBuilt()).each(ownStorages)("GraphQL on Rust, $name", ({ service }) => {
  it("answers every field there is of every kind of record, as TypeScript does and as the record's own route", async () => {
    const schema = buildSchema(ownSchema);
    const roots = schema.getQueryType()?.getFields() ?? {};

    expect(Object.keys(roots)).toEqual(SLUGS.flat());

    // A moment a server stamped is its own.
    const stamped = (text: string): string =>
      text.replace(
        /"(createdAt|updatedAt|createdOn|modifiedAt)":"[^"]+"/g,
        (_, name: string) => `"${name}":"<stamped>"`,
      );
    const [ts = [], fromRust = []] = await Promise.all(
      [own(ownMemory()), await service()].map((ask) =>
        inTurn(SLUGS, async ([root, slug]) => {
          const agreed = RESOURCES.find((one) => one.slug === slug);
          const type = getNamedType(roots[root]?.type);

          if (agreed === undefined || !isObjectType(type)) throw new Error(`no ${slug}`);

          const { create } = agreed.example as Readonly<{ create: Readonly<Record<string, Json>> }>;
          // The example, and every record the spec of the routes puts in order:
          // between them each field holds a value, holds null and is left out.
          const bodies = [create, ...agreed.ordered.map((put) => ({ ...create, ...put }) as Json)];

          return inTurn(bodies, async (body) => {
            const record = await made(ask, `/${slug}`, body);
            const key = record[agreed.key];
            const said = await asked(
              ask,
              typeof key === "string" && agreed.made.includes(agreed.key) ? { "<key>": key } : {},
              JSON.stringify({
                query: `query ($id: ID!) { ${root}(id: $id) { ${whole(type)} } }`,
                variables: { id: key },
              }),
            );
            const { data } = JSON.parse(said.body) as Readonly<{
              data: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
            }>;
            const answered = data[root] ?? {};

            // The route's own values, for each field the schema can say. A
            // nested value is held to TypeScript's below, since the schema
            // leaves some of its fields out.
            expect(Object.keys(answered).length).toBeGreaterThan(0);
            Object.entries(answered)
              .filter(
                ([name, value]) =>
                  name !== agreed.key && !(value !== null && typeof value === "object"),
              )
              .forEach(([name, value]) => {
                expect([slug, name, value]).toEqual([slug, name, unsigned(record[name] ?? null)]);
              });

            return { ...said, body: stamped(said.body) };
          });
        }),
      ),
    );

    expect(fromRust.flat().map(({ status }) => status)).toEqual(ts.flat().map(() => 200));
    expect(fromRust.every((records) => records.length > 2)).toBe(true);
    expect(fromRust).toEqual(ts);
  });

  it("answers a list as the routes do, in every order, a page at a time, and narrowed by everything there is to narrow by", async () => {
    const roots = buildSchema(ownSchema).getQueryType()?.getFields() ?? {};
    const both = await Promise.all(
      [own(ownMemory()), await service()].map((ask) =>
        inTurn(SLUGS, async ([, slug]) => {
          const agreed = RESOURCES.find((one) => one.slug === slug);
          const field = roots[slug];
          const page = getNamedType(field?.type);
          const type = isObjectType(page) ? getNamedType(page.getFields()["items"]?.type) : page;

          if (agreed === undefined || field === undefined) throw new Error(`no ${slug}`);
          if (!isObjectType(page) || !isObjectType(type)) throw new Error(`no page of ${slug}`);

          const { create } = agreed.example as Readonly<{ create: Readonly<Record<string, Json>> }>;
          const records = await inTurn(
            [create, ...agreed.ordered.map((put) => ({ ...create, ...put }) as Json)],
            (body) => made(ask, `/${slug}`, body),
          );

          expect(records.length).toBeGreaterThan(2);

          // A value inside another is held to TypeScript's above.
          const names = Object.values(type.getFields())
            .filter((one) => !/[[]/.test(String(one.type)) && !isObjectType(getNamedType(one.type)))
            .map(({ name }) => name);
          const cursors = page.getFields()["next"] !== undefined;
          const takes = field.args.map(({ name, type: taken }) => `$${name}: ${String(taken)}`);
          const document = `query (${takes.join(", ")}) { ${slug}(${field.args.map(({ name }) => `${name}: $${name}`).join(", ")}) { items { ${names.join(" ")} } total${cursors ? " next" : ""} } }`;
          const paged = async ({ variables, parameters }: Narrowed): Promise<Paged> => {
            const said = await asked(ask, {}, JSON.stringify({ query: document, variables }));
            const routed = await ask(`/${slug}?${new URLSearchParams(parameters).toString()}`, {});

            expect([slug, parameters, routed.status]).toEqual([slug, parameters, 200]);

            const due = unsigned(asQueried((await routed.json()) as Paged, names, cursors));

            expect([slug, parameters, JSON.parse(said.body)]).toEqual([
              slug,
              parameters,
              { data: { [slug]: due } },
            ]);

            return due;
          };
          /** Every page of a list, by its cursors where it has them and by `offset` where it has none. */
          const through = async (
            narrowed: Narrowed,
            seen = 0,
          ): Promise<readonly Readonly<Record<string, unknown>>[]> => {
            const { items, total, next } = await paged(narrowed);
            const offset = seen + items.length;
            const on =
              typeof next === "string"
                ? { variables: { after: next }, parameters: { after: next } }
                : { variables: { offset }, parameters: { offset: String(offset) } };
            const { offset: _, after: __, ...asSent } = narrowed.variables;
            const { offset: ___, after: ____, ...asAsked } = narrowed.parameters;

            return items.length === 0 || offset >= total
              ? items
              : items.concat(
                  await through(
                    {
                      variables: { ...asSent, ...on.variables },
                      parameters: { ...asAsked, ...on.parameters },
                    },
                    offset,
                  ),
                );
          };
          const inputOf = (name: string): readonly GraphQLInputField[] => {
            const taken = getNamedType(field.args.find((one) => one.name === name)?.type);

            return isInputObjectType(taken) ? Object.values(taken.getFields()) : [];
          };
          const by = getNamedType(inputOf("sort").find(({ name }) => name === "by")?.type);
          const orders = isEnumType(by) ? by.getValues().map(({ name }) => name) : [];

          expect(orders.length).toBeGreaterThan(0);

          const everyOrder = await inTurn(
            orders.flatMap((name) => [[name, false] as const, [name, true] as const]),
            ([name, descending]) =>
              through({
                variables: { sort: { by: name, descending }, limit: 2 },
                parameters: { sort: `${descending ? "-" : ""}${name}`, limit: "2" },
              }),
          );

          // Each record once, in every order.
          everyOrder.forEach((items) => {
            expect(new Set(items.map((record) => record[agreed.key])).size).toBe(records.length);
          });

          const narrowings = inputOf("filter").flatMap(({ name, type: taken }) => {
            const ways = getNamedType(taken);

            return (isInputObjectType(ways) ? Object.keys(ways.getFields()) : []).flatMap((way) =>
              [...new Set(records.map((record) => record[name]).filter((held) => held != null))]
                .map((held) => (way === "contains" ? [...String(held)].slice(0, 2).join("") : held))
                .map((value) => ({ name, way, value })),
            );
          });
          const totals = await inTurn(narrowings, async ({ name, way, value }) => {
            const { total } = await paged({
              variables: { filter: { [name]: { [way]: value } }, sort: { by: agreed.key } },
              parameters: {
                [way === "is" ? name : `${name}.${way}`]: String(value),
                sort: agreed.key,
              },
            });

            // Each value is one that a record holds.
            expect([slug, name, way, value, total > 0]).toEqual([slug, name, way, value, true]);

            return [name, way, value, total] as const;
          });

          return totals.filter(([name]) => !agreed.made.includes(name));
        }),
      ),
    );

    expect((both[0] ?? []).flat().length).toBeGreaterThan(50);
    expect(both[1]).toEqual(both[0]);
  }, 60_000);

  it("takes a day, a number and one of a few words as the TypeScript service does, and nothing else for one", async () => {
    const [ts = [], rust = []] = await Promise.all(
      [own(ownMemory()), await service()].map((ask) =>
        inTurn(OWN, ({ body }) => asked(ask, {}, body)),
      ),
    );

    expect(OWN.length).toBeGreaterThan(40);
    expect(ts.map(({ status }, at) => [OWN[at]?.said, OWN[at]?.body, status])).toEqual(
      OWN.map(({ said, body, due }) => [said, body, due]),
    );
    expect(OWN.map(({ said, body: sent }, at) => ({ said, sent, ...rust[at] }))).toEqual(
      OWN.map((request, at) => ({
        said: request.said,
        sent: request.body,
        ...withPlace(ts[at] as Said, request),
      })),
    );
  });
});

// ---- What needs a database ------------------------------------------------------

/** A Rust service in a schema of a known name, for a test that reaches behind it. */
const besideIt = async (
  url: string,
  app: string,
): Promise<Readonly<{ ask: Ask; sql: (text: string) => Promise<void> }>> => {
  const schema = `golden_rust_graphql_${process.pid}_${Date.now()}`;
  const client = new Client({ connectionString: url });

  await client.connect();
  onTestFinished(async () => {
    await client.query(`drop schema if exists "${schema}" cascade`);
    await client.end();
  });

  const ask = await rustService({
    GOLDEN_APP: app,
    GOLDEN_DATABASE_URL: url,
    GOLDEN_SCHEMA: schema,
  });

  await client.query(`set search_path to "${schema}"`);

  return {
    ask,
    sql: async (text) => {
      await client.query(text);
    },
  };
};

describe.skipIf(!isBuilt() || DATABASE_URL === undefined)("GraphQL on Rust, over Postgres", () => {
  const url = DATABASE_URL ?? "";
  it("refuses a field that holds what the schema says it cannot, and answers those beside it", async () => {
    const { ask, sql } = await besideIt(url, "graphql-own");
    const held = ownMemory();
    const ts = own({
      ...held,
      products: {
        ...held.products,
        read: async (key) => {
          const record = await held.products.read(key);

          return record === undefined ? undefined : { ...record, stock: 3_000_000_000 };
        },
      },
    });
    const product = { sku: "ABC-1", name: "A", price: 12, status: "live", tags: [] };
    const query = JSON.stringify({
      query: `{ product(id: "ABC-1") { sku stock price stock } }`,
    });

    await made(ts, "/products", product);
    await made(ask, "/products", product);
    // A database another program writes to, and a rule that was let go.
    await sql(`alter table products drop constraint products_stock_max`);
    await sql(`alter table products alter column stock type bigint`);
    await sql(`update products set stock = 3000000000`);

    const said = await asked(ask, {}, query);

    expect(said.body).toContain(`"stock":null,"price":12}`);
    expect(said.body).toContain(`"extensions":{"error":"unfit"}`);
    expect(said).toEqual(await asked(ts, {}, query));
  });

  it("does not take a key that is too long for the record its first characters name", async () => {
    const { ask, sql } = await besideIt(url, "graphql");
    const held = memoryRepositories();
    // As long as a key may be. Put into storage itself: the answer to making
    // one over a route says where it is, in a header no client reads at that
    // length.
    const code = "c".repeat(limits.MAX_KEY);

    expect((await held.badges.create({ code, colour: "red" })).kind).toBe("created");
    await sql(`insert into badges (code, colour) values ('${code}', 'red')`);

    const [ts = [], rust = []] = await Promise.all(
      [typescript(held), ask].map((one) =>
        inTurn([code, `${code}c`, `${code}\u{1f600}`], (key) =>
          asked(
            one,
            {},
            JSON.stringify({
              query: `query ($i: ID!) { badge(id: $i) { colour } }`,
              variables: { i: key },
            }),
          ),
        ),
      ),
    );

    expect(rust.map(({ body }) => body)).toEqual([
      '{"data":{"badge":{"colour":"red"}}}',
      '{"data":{"badge":null}}',
      '{"data":{"badge":null}}',
    ]);
    expect(rust).toEqual(ts);
  });

  it("answers a failure as the routes do, with nothing of it and nothing of the fields beside it", async () => {
    const { ask, sql } = await besideIt(url, "graphql");
    const keys = await staffed(ask);
    const query = JSON.stringify({
      query: `{ badge(id: "B-1") { colour } team(id: "<core>") { name } }`,
    });

    expect((await asked(ask, keys, query)).status).toBe(200);
    await sql(`drop table teams cascade`);

    const routed = await ask(`/teams/${keys["<core>"]}`);
    const said = await asked(ask, keys, query);

    expect(routed.status).toBe(500);
    // The TypeScript routes say "Internal Server Error" in text, and axum's
    // say nothing: each graph answers as the routes beside it.
    expect(said).toMatchObject({ status: 500, body: await routed.text(), cache: "no-store" });
    expect(said.body).toBe("");
  });
});
