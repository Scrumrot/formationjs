import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { GraphQLInputField, GraphQLObjectType } from "graphql";
import { buildSchema, getNamedType, isEnumType, isInputObjectType, isObjectType } from "graphql";
import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";

import { createApp, memoryRepositories } from "../../golden-api/linked/src/app";
import { createBookRoutes, createMemoryBookRepository } from "../../golden-api/src/generated/books";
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
import type { Json } from "../../golden-rust/spec/agreement";
import { RESOURCES } from "../../golden-rust/spec/agreement";
import {
  asked,
  GROUPS,
  inTurn,
  JSON_TYPE,
  made,
  staffed,
} from "../../golden-rust/spec/graphql-asking";
import { APART, nest, NO_RUN, OWN } from "../../golden-rust/spec/graphql-requests";
import type { Ask } from "../../golden-rust/spec/serving";
import { DATABASE_URL, inHonoLines } from "../../golden-rust/spec/serving";
import {
  createMemoryOddityRepository,
  createOddityRoutes,
} from "../../golden-rust/typescript/oddities";
import {
  createMemoryTokenRepository,
  createTokenRoutes,
} from "../../golden-rust/typescript/tokens";
import {
  createMemoryVisitRepository,
  createVisitRoutes,
} from "../../golden-rust/typescript/visits";
import * as twin from "../typescript/graphql/graph";
import type { Repositories } from "../typescript/graphql/repositories";
import { createGraphRoutes } from "../typescript/graphql/routes";
import { schemaText } from "../typescript/graphql/schema";
import type { JavaStorage } from "./service";
import {
  dropSchemas,
  inMemory,
  inPostgres,
  isBuilt,
  javaServiceOn,
  queried,
  schemaIn,
} from "./service";

// GraphQL on Java, held to the TypeScript service made from the same schemas by
// the same command (`generate.mjs`). Both are sent the requests the Rust
// service is held by (`golden-rust/spec/graphql-requests.ts`), and what each
// answers is compared whole, its body to the character: so the order of `data`
// and of `errors` is compared too, and every place an error says.
//
// One graph over the thirteen resources that are open. It reads and writes
// nothing. Where the two part is in `PARTS`, each with what both answer.

const memory = (): Repositories => ({
  ...memoryRepositories(),
  orders: createMemoryOrderRepository(),
  products: createMemoryProductRepository(),
  books: createMemoryBookRepository(),
  devices: createMemoryDeviceRepository(),
  seats: createMemorySeatRepository(),
  tags: createMemoryTagRepository(),
  oddities: createMemoryOddityRepository(),
  visits: createMemoryVisitRepository(),
  tokens: createMemoryTokenRepository(),
});

const typescript = (repositories: Repositories = memory()): Ask => {
  // First, so that it is this graph that is asked and not the app's own.
  const app = new Hono()
    .route("/graphql", createGraphRoutes(repositories))
    .route("/orders", createOrderRoutes(repositories.orders))
    .route("/products", createProductRoutes(repositories.products))
    .route("/books", createBookRoutes(repositories.books))
    .route("/devices", createDeviceRoutes(repositories.devices))
    .route("/seats", createSeatRoutes(repositories.seats))
    .route("/tags", createTagRoutes(repositories.tags))
    .route("/oddities", createOddityRoutes(repositories.oddities))
    .route("/visits", createVisitRoutes(repositories.visits))
    .route("/tokens", createTokenRoutes(repositories.tokens))
    .route(
      "/",
      createApp(
        { ...memoryRepositories(), ...repositories },
        undefined,
        undefined,
        () => undefined,
      ),
    );

  return async (url, init) => app.request(url, init);
};

const storages: readonly JavaStorage[] = [
  inMemory,
  ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)]),
];

const textOf = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replaceAll("\r\n", "\n");

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

describe("the schema", () => {
  it("is the TypeScript service's, and one that writes nothing says nothing of a write", () => {
    expect(textOf("../src/main/resources/schema.graphqls")).toBe(schemaText);
    expect(schemaText).toContain("  member(id: ID!): Member\n");
    expect(schemaText).not.toMatch(/Mutation|etag|ifMatch/);
  });

  it("is asked under the limits the TypeScript and the Rust service have", () => {
    const limitIn = (text: string, name: string): number =>
      Number(
        new RegExp(`\\b${name}(?:: usize)? = ([0-9_]+);`).exec(text)?.[1]?.replaceAll("_", ""),
      );
    const kit = ["Graph", "GraphWalk"].map((name) =>
      textOf(`../src/main/java/golden/kit/${name}.java`),
    );
    const java = kit.join("\n");
    const rust = textOf("../../golden-rust/src/graphql/graph.rs");
    const shared = ["MAX_DOCUMENT", "MAX_DEPTH", "MAX_CALLS", "MAX_LISTS", "MAX_COST", "MAX_KEY"];

    expect(shared.map((name) => [name, limitIn(java, name)])).toEqual(
      shared.map((name) => [name, (twin as unknown as Record<string, number>)[name]]),
    );
    // The two the TypeScript service has no need of: `graphql` has a budget of its own.
    expect(["MAX_GIVEN", "MAX_COST"].map((name) => limitIn(java, name))).toEqual(
      ["MAX_GIVEN", "MAX_COST"].map((name) => limitIn(rust, name)),
    );
    expect(limitIn(textOf("../src/main/java/golden/kit/Bodies.java"), "MAX_BYTES")).toBe(
      twin.MAX_BODY_BYTES,
    );
  });
});

/** Every field a type has, and every field of each it holds. */
const whole = (type: GraphQLObjectType): string =>
  Object.values(type.getFields())
    .map((field) => {
      const inside = getNamedType(field.type);

      return isObjectType(inside) ? `${field.name} { ${whole(inside)} }` : field.name;
    })
    .join(" ");

// Each field of `Query` with the path its resource's routes are at, for the eight
// the specs of the routes have examples of.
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

/** What each service answers a request the two part on, and why they do. */
type Parted = Readonly<{ typescript: number; java: number; says: string }>;

// Every request of the shared lists the two answer differently, by what it is
// called there. Each other one of `APART`, where the Rust service parts from the
// TypeScript one, Java answers as TypeScript does, to the character.
const PARTS: Readonly<Record<string, Parted>> = {
  // The library holds every operation of a document to the schema, whichever
  // is run, so each is counted before it is asked to. `graphql` has a budget
  // of its own for that, and answers these.
  "a selection 150 deep in an operation that is not the one run": {
    typescript: 200,
    java: 422,
    says: "Goes more than 12 fields deep, counting the operations",
  },
  "another name below Query in an operation that is not the one run": {
    typescript: 200,
    java: 422,
    says: "another name, which only a field of Query may be, counting the operations",
  },
  "two operations that ask for more fields together than one may": {
    typescript: 200,
    java: 422,
    says: "Asks for more than 10000 fields in all, counting each for every record it is asked of, counting the operations",
  },
  // `graphql` runs out of stack over it, and says it is no document. It is
  // one, and what is nested over 200 deep in it is cut out before the library
  // parses it: it is refused for the list, where a key was due.
  "a list 3,500 deep": { typescript: 400, java: 422, says: "Does not fit the schema" },
  // That budget again, which these are over. The library is done with either in
  // a few milliseconds.
  "one field 2,600 times over": {
    typescript: 422,
    java: 200,
    says: '{"data":{"member":{"id":"<ada>"}}}',
  },
  "__typename 725 times over": {
    typescript: 422,
    java: 200,
    says: '{"data":{"__typename":"Query"}}',
  },
};

// The list says what a graph that can write answers. This one cannot, and the
// TypeScript one made beside it cannot either.
const ONLY_READS = ["mutation { __typename }", "query A { __typename } mutation B { __typename }"];

describe.skipIf(!isBuilt()).each(storages)("GraphQL on Java, $name", ({ service }) => {
  it.each(GROUPS)("answers as the TypeScript service does: %s", async (_, requests) => {
    const [ts = [], java = []] = await Promise.all(
      [typescript(), await service()].map(async (ask) => {
        const keys = await staffed(ask);

        return inTurn(requests, ({ body }) => asked(ask, keys, body));
      }),
    );

    expect(requests.length).toBeGreaterThan(10);
    // What each is due, so that two services that are wrong alike are seen.
    expect(ts.map(({ status }, at) => [requests[at]?.said, status])).toEqual(
      requests.map(({ said, due }) => [
        said,
        requests === NO_RUN && ONLY_READS.includes(said) ? 422 : due,
      ]),
    );
    expect(requests.map(({ said }, at) => ({ said, ...java[at] }))).toEqual(
      requests.map(({ said }, at) => ({ said, ...ts[at] })),
    );
  });

  it("answers as it does where the Rust service does not, but for six requests", async () => {
    const [ts = [], java = []] = await Promise.all(
      [typescript(), await service()].map(async (ask) => {
        const keys = await staffed(ask);

        return inTurn(APART, ({ body }) => asked(ask, keys, body));
      }),
    );
    const all = APART.map(({ said, typescript: due }, at) => ({
      said,
      due,
      ts: ts[at],
      java: java[at],
    }));
    const parted = all.filter(({ said }) => PARTS[said] !== undefined);
    const alike = all.filter(({ said }) => PARTS[said] === undefined);

    expect(parted.map(({ said }) => said).sort()).toEqual(Object.keys(PARTS).sort());
    expect(alike.length).toBeGreaterThan(10);
    expect(all.map((one) => [one.said, one.ts?.status])).toEqual(
      all.map(({ said, due }) => [said, due]),
    );
    expect(alike.map((one) => [one.said, one.java])).toEqual(
      alike.map((one) => [one.said, one.ts]),
    );
    expect(parted.map((one) => [one.said, one.ts?.status, one.java?.status])).toEqual(
      parted.map(({ said }) => [said, PARTS[said]?.typescript, PARTS[said]?.java]),
    );
    parted.forEach((one) => {
      expect(one.java?.body).toContain(PARTS[one.said]?.says);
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
    const java = await service();
    const [fromTs = [], fromJava = []] = await Promise.all(
      [typescript(), java].map((ask) =>
        inTurn(types, (type) =>
          asked(ask, {}, some, type === undefined ? {} : { "content-type": type }),
        ),
      ),
    );

    expect(fromJava.map(({ status }) => status)).toEqual([
      415, 415, 415, 415, 415, 415, 415, 200, 200,
    ]);
    expect(fromJava).toEqual(fromTs);
    // Refused for its type before a byte of it is read: one too large to be
    // read is not told so.
    expect(
      (await asked(java, {}, "x".repeat(200_000), { "content-type": "text/plain" })).status,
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
    const [ts, java] = await Promise.all(
      asks.map((ask) => inTurn(requests, async ([path, init]) => (await ask(path, init)).status)),
    );

    expect(java).toEqual([404, 404, 404, 404, 404, 404, 404, 404, 404, 200]);
    expect(java).toEqual(ts);
  });

  it("counts what a document unfolds to no further than the limit, and holds a deep one to the schema with stack to spare", async () => {
    const ask = await service();
    // Every way there is to open a bracket inside another, closed and not. A
    // stack that ran out would be a failure, and answered 500.
    const depths = [100, 150, 199, 200, 201, 300, 1_500, 3_500];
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
    const shapes = await inTurn(SHAPES, ([, query]) => asked(ask, {}, JSON.stringify({ query })));
    const started = performance.now();
    const again = await inTurn(SHAPES, ([, query]) => asked(ask, {}, JSON.stringify({ query })));
    const taken = performance.now() - started;
    const answers = await inTurn([...deep, both], (query) =>
      asked(ask, {}, JSON.stringify({ query })),
    );

    expect(SHAPES.length).toBeGreaterThan(3);
    expect(again).toEqual(shapes);
    shapes.forEach(({ status, body }) => {
      expect(status).toBe(422);
      expect(body).toMatch(/Asks for more than 10000 fields in all|Has more than 12 fragments/);
    });
    // One that was walked to its end would be eight million visits.
    expect(taken).toBeLessThan(2_000);
    expect(both.length).toBeLessThanOrEqual(twin.MAX_DOCUMENT);
    expect(deep.every((query) => query.length <= twin.MAX_DOCUMENT)).toBe(true);
    answers.forEach(({ status, body }) => {
      expect([400, 422]).toContain(status);
      expect(body.length).toBeLessThan(400);
    });
    expect((await asked(ask, {}, JSON.stringify({ query: "{ __typename }" }))).status).toBe(200);
  });

  it("answers every field there is of every kind of record, as TypeScript does and as the record's own route", async () => {
    const schema = buildSchema(schemaText);
    const roots = schema.getQueryType()?.getFields() ?? {};

    expect(Object.keys(roots)).toEqual(expect.arrayContaining(SLUGS.flat()));

    // A moment a server stamped is its own.
    const stamped = (text: string): string =>
      text.replace(
        /"(createdAt|updatedAt|createdOn|modifiedAt)":"[^"]+"/g,
        (_, name: string) => `"${name}":"<stamped>"`,
      );
    const [ts = [], fromJava = []] = await Promise.all(
      [typescript(), await service()].map((ask) =>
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

    expect(fromJava.flat().map(({ status }) => status)).toEqual(ts.flat().map(() => 200));
    expect(fromJava.every((records) => records.length > 2)).toBe(true);
    expect(fromJava).toEqual(ts);
  });

  it("answers a list as the routes do, in every order, a page at a time, and narrowed by everything there is to narrow by", async () => {
    const roots = buildSchema(schemaText).getQueryType()?.getFields() ?? {};
    const both = await Promise.all(
      [typescript(), await service()].map((ask) =>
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
    const [ts = [], java = []] = await Promise.all(
      [typescript(), await service()].map((ask) => inTurn(OWN, ({ body }) => asked(ask, {}, body))),
    );

    expect(OWN.length).toBeGreaterThan(40);
    expect(ts.map(({ status }, at) => [OWN[at]?.said, OWN[at]?.body, status])).toEqual(
      OWN.map(({ said, body, due }) => [said, body, due]),
    );
    expect(OWN.map(({ said, body: sent }, at) => ({ said, sent, ...java[at] }))).toEqual(
      OWN.map(({ said, body: sent }, at) => ({ said, sent, ...ts[at] })),
    );
  });

  it("says where a document is wrong in every kind of text, as the TypeScript service does", async () => {
    // What the library parses or places in a way of its own, and the shared
    // lists have no case of.
    const documents = [
      "{ ... }",
      "{ ... on { id } }",
      "{ ... on on { id } }",
      "query ($id: [ID) { __typename }",
      "query ($id: [[ID!]) { __typename }",
      "query ($id: []) { __typename }",
      "{ badge(id: ...F) { code } }",
      '{ __typename }\r\n\r{ "\u{1f600}"\n',
      '"what it is" { __typename }',
      '"what it is" extend type A { b: C }',
      '"\u{1f600}" query A { nobody }',
      '"""\n\u{1f600}\n""" query A { nobody }',
      'query A("x" $v: ID, "y" $v: ID) { badge(id: $v) { code } }',
      'query A("x" $v: Int) { __typename }',
      "{ __typename } fragment on on Query { __typename }",
      "query A { __typename } query B { nobody(id: 1) }",
      "query A { __typename } query B { __typename } query B { __typename }",
      "query A { __typename } query B($i: ID!) { ...T } fragment T on Query { team(id: $x) { name } }",
      "{ badge { code ... on Member { id } } }",
      '{ badge(id: "x") @skip(if: 1) @include(if: $v) { code } }',
      "{ badge @skip { code } }",
      "{ __typename @skip(unless: true) }",
      "{ __typename @skip(if: true) @skip(if: true) }",
      "query ($v: ID, $total: ID) { badge(id: $v) { code } }",
      "{ orders(filter: { express: { is: true }, express: { is: 1 } }) { total } }",
      '{ member(id: "a") { name } member(id: "a") { id } member(id: 5) { name } }',
      "{ __typename badges { ...A } } fragment A on BadgePage { ...B } fragment B on BadgePage { ...A }",
      "{ __typename @deprecated }",
      "{ __typename } fragment A on Team { id } fragment A on Team { id }",
      "query ($v: Team) { __typename }",
      "query ($v: Nope) { __typename }",
      'query ($v: Int = "x") { badges(limit: $v) { total } }',
      "{ __typename } type A { b: C }",
    ];
    const [ts = [], java = []] = await Promise.all(
      [typescript(), await service()].map((ask) =>
        inTurn(documents, (query) =>
          asked(
            ask,
            {},
            JSON.stringify({
              query,
              operationName: query.startsWith("query A {") ? "A" : undefined,
            }),
          ),
        ),
      ),
    );

    expect(ts.every(({ status, body }) => status >= 400 && body.includes("locations"))).toBe(true);
    expect(documents.map((query, at) => [query, java[at]])).toEqual(
      documents.map((query, at) => [query, ts[at]]),
    );
  });
});

describe.skipIf(!isBuilt())("GraphQL on Java, asked in lines", () => {
  it("does not take a body that is called JSON on one line and something else on another", async () => {
    const some = JSON.stringify({ query: `{ __typename }` });
    const java = (await inMemory.heard()).inLines;
    const ts = inHonoLines("/graphql", createGraphRoutes(memory()));
    const json = ["Content-Type", "application/json"] as const;
    const plain = ["content-type", "text/plain"] as const;
    const lines = [[json], [json, plain], [plain, json], [json, json], []];
    const both = await inTurn([ts, java], (ask) =>
      inTurn(lines, (each) => ask("/graphql", "POST", each, some)),
    );

    expect(both[1]).toEqual([200, 415, 415, 415, 415]);
    expect(both[1]).toEqual(both[0]);
  });
});

// ---- What needs a database ------------------------------------------------------

describe.skipIf(!isBuilt() || DATABASE_URL === undefined)("GraphQL on Java, over Postgres", () => {
  /** A service in a schema of a known name, for a test that reaches behind it. */
  const besideIt = async (): Promise<
    Readonly<{ ask: Ask; sql: (text: string) => Promise<void> }>
  > => {
    const { url } = await schemaIn(DATABASE_URL ?? "");

    return {
      ask: await javaServiceOn(url),
      sql: async (text) => {
        await queried(url, (client) => client.query(text));
      },
    };
  };

  it("refuses a field that holds what the schema says it cannot, and answers those beside it", async () => {
    const { ask, sql } = await besideIt();
    const held = memory();
    const ts = typescript({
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
    const { ask, sql } = await besideIt();
    const held = memory();
    // As long as a key may be. Put into storage itself: the answer to making
    // one over a route says where it is, in a header no client reads at that
    // length.
    const code = "c".repeat(twin.MAX_KEY);

    expect((await held.badges.create({ code, colour: "red" })).kind).toBe("created");
    await sql(`insert into badges (code, colour) values ('${code}', 'red')`);

    const [ts = [], java = []] = await Promise.all(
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

    expect(java.map(({ body }) => body)).toEqual([
      '{"data":{"badge":{"colour":"red"}}}',
      '{"data":{"badge":null}}',
      '{"data":{"badge":null}}',
    ]);
    expect(java).toEqual(ts);
  });

  it("answers a failure as the routes do, with nothing of it and nothing of the fields beside it", async () => {
    const { ask, sql } = await besideIt();
    const keys = await staffed(ask);
    const query = JSON.stringify({
      query: `{ badge(id: "B-1") { colour } team(id: "<core>") { name } }`,
    });

    expect((await asked(ask, keys, query)).status).toBe(200);
    await sql(`drop table teams cascade`);

    const routed = await ask(`/teams/${keys["<core>"]}`, {});
    const said = await asked(ask, keys, query);

    expect(routed.status).toBe(500);
    expect([said.status, said.body]).toEqual([500, await routed.text()]);
    expect(said.body).not.toMatch(/teams|relation|red/);
  });
});
