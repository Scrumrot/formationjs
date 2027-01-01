import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, onTestFinished } from "vitest";

import type { Said } from "../../golden-rust/spec/graphql-asking";
import { inTurn, JSON_TYPE } from "../../golden-rust/spec/graphql-asking";
import type { SubgraphRequest } from "../../golden-rust/spec/subgraph-requests";
import {
  ASKED_OF_ALL,
  BY_CALLER,
  COUNTED,
  MISNAMED,
  onRecord,
  RENAMED,
  repeated,
  REPRESENTED,
  routed,
  SAID,
  UNREPRESENTED,
} from "../../golden-rust/spec/subgraph-requests";
import { createApp as createOnExpress } from "../joined/express/src/app";
import { createApp as createOnFastify } from "../joined/fastify/src/app";
import { createApp, memoryRepositories, postgresRepositories } from "../joined/hono/src/app";
import type { Audit, Identify, Repositories } from "../joined/hono/src/app";
import { MAX_CALLS, MAX_KEY, MAX_NAME } from "../joined/hono/src/graphql/graph";
import { schemaText } from "../joined/hono/src/graphql/schema";
import { createApp as createLinked, memoryRepositories as memoryLinked } from "../linked/src/app";
import { schemaText as linkedSchema } from "../linked/src/graphql/schema";
import type { Service } from "./joined";
import {
  as,
  asking,
  bare,
  BOTH,
  CALLERS,
  codesOf,
  composed,
  filled,
  inOrder,
  sdlOf,
  serving,
  talks,
} from "./joined";
import { listening } from "./serving";

// A federated subgraph (`"graphql": "subgraph"` under `server`): what a gateway
// asks of a service besides what anybody may, in the projects of `joined/`.
//
// The proof that the schema is a subgraph's is that it composes: the text the
// running service answers at `_service` is handed to what a gateway's schema is
// put together by, alone and with the text of a second service. No gateway runs
// here: what one sends is sent as it sends it (`routed`). One is run in
// `gateway.test.ts`.
//
// What is asked and what is answered is written down once for every language,
// in `examples/golden-rust/spec/subgraph-requests.ts`.
//
// Each case was seen to fail with the thing it is for taken out of the
// generated module.

// ---- The services ------------------------------------------------------------------

const onHono = (repositories: Repositories): Promise<Service> =>
  serving(async (who, audit) => {
    const app = createApp(repositories, undefined, who, audit);

    return async (path, init) => app.request(path, init);
  });

const database = new PGlite();

beforeAll(async () => {
  await database.exec(
    await readFile(
      new URL("../joined/hono/migrations/0001_create_tables.sql", import.meta.url),
      "utf8",
    ),
  );
});

const inMemory = async (): Promise<Service> => onHono(memoryRepositories());

const inPostgres = async (): Promise<Service> => {
  await database.exec(`truncate "members", "teams", "badges", "desks" restart identity`);

  return onHono(postgresRepositories({ query: (text, values) => database.query(text, values) }));
};

const STORAGES = [
  ["in memory", inMemory],
  ["in Postgres", inPostgres],
] as const;

// ---- What is answered ---------------------------------------------------------------

const GROUPS: readonly (readonly [string, readonly SubgraphRequest[]])[] = [
  ["records by their keys", REPRESENTED],
  ["what is no representation", UNREPRESENTED],
  ["what is over a limit", COUNTED],
  ["fields under another name", RENAMED],
  ["fields under a name they may not have", MISNAMED],
];

describe.each(STORAGES)("what a gateway asks a subgraph, %s", (_storage, made) => {
  it.each(GROUPS)("is answered to the character: %s", async (_group, requests) => {
    const service = await made();
    const keys = await filled(service);
    const answers = await inTurn(requests, ({ body }) => asking(service, keys, body));

    expect(requests.length).toBeGreaterThan(6);
    expect(answers.map(({ status, body }, at) => [requests[at]?.said, status, body])).toEqual(
      requests.map(({ said, due, answered }) => [said, due, answered]),
    );
  });

  it.each(CALLERS)(
    "says to %s of each record what its route does, and puts each on record",
    async (name, headers, caller) => {
      const service = await made();
      const keys = await filled(service);
      const { body, status, challenge } = await asking(service, keys, ASKED_OF_ALL, headers);
      const due = BY_CALLER[name];

      if (due === undefined) throw new Error(`nothing is written down for ${name}`);

      const { data, errors = [] } = JSON.parse(body) as Readonly<{
        data: unknown;
        errors?: readonly Readonly<{ path: readonly unknown[]; message: string }>[];
      }>;
      const said = due.statuses.flatMap((refused, at) =>
        SAID.has(refused) ? [[["_entities", at], SAID.get(refused)]] : [],
      );

      expect(status).toBe(200);
      expect(data).toEqual({ _entities: due.data });
      expect(
        [...errors]
          .sort((one, other) => Number(one.path[1]) - Number(other.path[1]))
          .map(({ path, message }) => [path, message]),
      ).toEqual(said);
      expect(challenge).toBe(due.statuses.includes(401) ? "Bearer" : null);
      // In no order: they are asked side by side. A badge is anybody's, and its
      // handler is told of no caller.
      expect(inOrder(service.entries.map((entry) => bare(keys, entry)))).toEqual(
        inOrder(
          onRecord(due.statuses).map(({ status: answered, ...entry }) => ({
            ...entry,
            ...(entry["resource"] === "badges" ? {} : { caller }),
            status: answered,
          })),
        ),
      );
      expect(service.asked).toEqual(["who"]);

      // And each is what the record's own route answers the same caller.
      const routes = ["/teams/<core>", "/badges/B-1", "/desks/7", "/members/<ada>", "/teams/none"];

      expect(
        await inTurn(routes, async (path) => {
          const route = Object.entries(keys).reduce(
            (text, [mark, key]) => text.replaceAll(mark, key),
            path,
          );

          return (await service.ask(route, { headers })).status;
        }),
      ).toEqual(due.statuses);
    },
  );

  it("reads a record that is asked for two hundred times once, and puts it on record once", async () => {
    const service = await made();
    const keys = await filled(service);
    const { status, body } = await asking(
      service,
      keys,
      routed("... on Team { name }", repeated(200, { __typename: "Team", id: "<core>" })),
    );
    const { _entities: records } = (
      JSON.parse(body) as Readonly<{ data: Readonly<{ _entities: readonly unknown[] }> }>
    ).data;

    expect(status).toBe(200);
    expect(records).toHaveLength(200);
    expect(new Set(records.map((record) => JSON.stringify(record))).size).toBe(1);
    expect(records[0]).toEqual({ name: "Core \u{1f600} \u{e9}" });
    expect(service.entries.map((entry) => bare(keys, entry))).toEqual([
      expect.objectContaining({ resource: "teams", operation: "read", key: "<core>", status: 200 }),
    ]);
  });

  it("reads a record once that is asked for by its field and as an entity, and puts it on record once", async () => {
    const service = await made();
    const keys = await filled(service);
    const { status, body } = await asking(service, keys, {
      query: `query ($r: [_Any!]!) { team(id: "<core>") { name } _entities(representations: $r) { ... on Team { name } } }`,
      variables: { r: [{ __typename: "Team", id: "<core>" }] },
    });
    const name = "Core \u{1f600} \u{e9}";

    expect(status).toBe(200);
    expect(JSON.parse(body)).toEqual({ data: { team: { name }, _entities: [{ name }] } });
    expect(service.entries.map((entry) => bare(keys, entry))).toEqual([
      expect.objectContaining({ resource: "teams", operation: "read", key: "<core>", status: 200 }),
    ]);
  });

  it("asks nobody who they are for a record that is anybody's", async () => {
    const service = await made();
    const keys = await filled(service);
    const { status, body } = await asking(
      service,
      keys,
      routed("... on Badge { code }", [{ __typename: "Badge", code: "B-1" }]),
      {},
    );

    expect(status).toBe(200);
    expect(JSON.parse(body)).toEqual({ data: { _entities: [{ code: "B-1" }] } });
    expect(service.asked).toEqual([]);
    expect(service.entries.map((entry) => bare(keys, entry))).toEqual([
      { resource: "badges", operation: "read", key: "B-1", status: 200 },
    ]);
  });

  it("answers the version the record's route does, which what marks a record's type is no part of", async () => {
    const service = await made();
    const keys = await filled(service);
    const route = await service.ask("/badges/B-1");
    const { body } = await asking(
      service,
      keys,
      routed("... on Badge { etag }", [{ __typename: "Badge", code: "B-1" }]),
    );

    expect(route.headers.get("etag")).toMatch(/^"[0-9a-f]{16}"$/);
    expect(JSON.parse(body)).toEqual({
      data: { _entities: [{ etag: route.headers.get("etag") }] },
    });
  });
});

// ---- What is refused, and what of it is kept ------------------------------------------

describe("a request that is refused whole", () => {
  /** The repositories, with each time one was asked for a record. */
  const watched = () => {
    const held = memoryRepositories();
    const reads: string[] = [];

    return {
      reads,
      repositories: Object.fromEntries(
        Object.entries(held).map(([name, repository]) => [
          name,
          {
            ...repository,
            read: (...given: readonly unknown[]): unknown => {
              reads.push(name);

              return (repository.read as (...given: readonly unknown[]) => unknown)(...given);
            },
          },
        ]),
      ) as unknown as Repositories,
    };
  };

  it("reads nothing, and is on record as a read of each type it named, as whoever asked", async () => {
    const { reads, repositories } = watched();
    const service = await onHono(repositories);
    const keys = await filled(service);
    const caller = { kind: "identified", subject: "bo", roles: ["auditor", "clerk"] };
    const refused = async (body: unknown): Promise<readonly unknown[]> => {
      service.entries.length = 0;
      expect((await asking(service, keys, body)).status).toBe(422);

      return service.entries.map((entry) => bare(keys, entry));
    };
    const core = { __typename: "Team", id: "<core>" };

    reads.length = 0;
    // One team and no other is named by its key. Badges are two, so by none.
    expect(
      await refused(
        routed("... on Badge { code }", [
          { __typename: "Badge", code: "B-1" },
          { __typename: "Badge", code: "B-2" },
          core,
          core,
          { __typename: "Nobody", id: "1" },
        ]),
      ),
    ).toEqual([
      { resource: "teams", operation: "read", key: "<core>", caller, status: 422 },
      { resource: "badges", operation: "read", status: 422 },
    ]);
    // Over a limit: the same, however many there were.
    expect(await refused(routed("__typename", repeated(MAX_CALLS + 1, core)))).toEqual([
      { resource: "teams", operation: "read", key: "<core>", caller, status: 422 },
    ]);
    // With the record's own field beside it, which names another.
    expect(
      await refused({
        query: `query ($r: [_Any!]!) { team(id: "x") { id } _entities(representations: $r) { id } }`,
        variables: { r: [core] },
      }),
    ).toEqual([{ resource: "teams", operation: "read", caller, status: 422 }]);
    // No more of a key than any key has.
    const [long] = (await refused(
      routed("nothing", [{ __typename: "Badge", code: "B".repeat(MAX_KEY + 100) }]),
    )) as readonly Readonly<{ key: string }>[];

    expect(long?.key).toHaveLength(MAX_KEY + 1);
    // Of a type this service does not answer for, a read of nothing.
    expect(await refused(routed("__typename", [{ __typename: "Nobody", id: "1" }]))).toEqual([]);
    expect(reads).toEqual([]);
  });

  it("is told nothing of what it sent, at any length", async () => {
    const service = await inMemory();
    const keys = await filled(service);
    const long = "sent".repeat(20_000);
    const answers = await inTurn(
      [
        { __typename: long, id: "1" },
        { __typename: "Badge", [long]: "B-1" },
        { __typename: "Badge", code: [long] },
      ],
      (one) => asking(service, keys, routed("__typename", [one])),
    );

    expect(answers).toHaveLength(3);
    answers.forEach(({ status, body }) => {
      expect(status).toBe(422);
      expect(body).not.toContain("sentsent");
      expect(body.length).toBeLessThan(300);
    });
  });

  it("is refused at once, however its representations and the fields that take them are multiplied", async () => {
    const service = await inMemory();
    const keys = await filled(service);
    const timed = async (body: unknown) => {
      await asking(service, keys, body);

      const started = performance.now();
      const { status } = await asking(service, keys, body);

      return { status, took: performance.now() - started };
    };
    const fields = Array.from(
      { length: 150 },
      (_, at) => `e${at}: _entities(representations: $r) { __typename }`,
    ).join(" ");
    const wide = Object.fromEntries(Array.from({ length: 7_000 }, (_, at) => [`k${at}`, 1]));
    const answers = [
      // As many of them as a body has room for, handed to every field.
      await timed({
        query: `query ($r: [_Any!]!) { ${fields} }`,
        variables: { r: Array(40_000).fill(1) },
      }),
      // One with as many names as a body has room for, named as often as a document can.
      await timed({
        query: `query ($a: _Any!) { _entities(representations: [${"$a ".repeat(2_500)}]) { __typename } }`,
        variables: { a: { __typename: "Badge", code: "B-1", ...wide } },
      }),
      // A selection on types none of them is of, unfolding.
      await timed({
        query: `query ($r: [_Any!]!) { _entities(representations: $r) { ...F0 } } ${Array.from({ length: 24 }, (_, at) => `fragment F${at} on Team { ...F${at + 1} ...F${at + 1} }`).join(" ")} fragment F24 on Team { id }`,
        variables: { r: [] },
      }),
      // Records inside one another, four to each and ten deep, every one a place of its
      // own in the answer: what the walk keeps the names of is made for each visit.
      await timed({
        query: `{ team(id: "x") { ...F0 } } ${Array.from({ length: 10 }, (_, at) => `fragment F${at} on Team { ${Array.from({ length: 4 }, (_, one) => `n${one}: x${one} { ...F${at + 1} }`).join(" ")} }`).join(" ")} fragment F10 on Team { id }`,
      }),
      // One record asked for thirteen hundred fields, eight times over: what it keeps of
      // them is looked in at every visit, and would be this as well if it were copied.
      await timed({
        query: `{ team(id: "x") { ${"...A ".repeat(8)}} } fragment A on Team { ${Array.from({ length: 1_300 }, (_, at) => `x${at.toString(36)}`).join(" ")} }`,
      }),
      // One field of one record under seven hundred names, which is refused for that.
      await timed({
        query: `{ team(id: "x") { ${Array.from({ length: 700 }, (_, at) => `a${at}: name`).join(" ")} } }`,
      }),
      // Fields of one name nested in themselves, under another name, which is what
      // takes the library longest to hold to the schema.
      await timed({ query: `{ team(id: "x") { ${"a:b{a:b{a:b{a:b}}} ".repeat(440)} } }` }),
      // A list written in the document, which is read where it stands, under a field
      // with nothing asked of it, in a fragment that is spread thousands of times. Its
      // representations have to count as they are read: nothing below them does.
      await timed({
        query: `{ ...D } fragment A on Query { _entities(representations: [${"{}".repeat(3_800)}]) } ${["B", "C", "D"].map((name, at) => `fragment ${name} on Query { ${`...${"ABC"[at]} `.repeat(17)}}`).join(" ")}`,
      }),
    ];

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 422));
    expect(answers).toHaveLength(8);
    // Generous: what is held is that none is the seconds it could be.
    answers.forEach(({ took }) => expect(took).toBeLessThan(1_000));
  });
});

/**
 * What the rule about names is for: a value as large as a body may hold, which a
 * document has room to ask for a thousand times over, in each way one record can
 * be asked for the same field again.
 */
describe("one large value under as many names as a document has room for", () => {
  const LARGE = "L".repeat(90_000);
  const room = 7_700;
  const aliases = (from: number, to: number): string =>
    Array.from({ length: to - from }, (_, at) => `n${from + at}:name`).join(" ");
  const MANY = Math.floor(room / aliases(1_000, 1_001).length / 1.2);

  it("is refused, and nothing of it is answered", async () => {
    const service = await inMemory();
    const answer = await service.ask("/teams", {
      method: "POST",
      headers: { ...JSON_TYPE, ...BOTH },
      body: JSON.stringify({ name: LARGE }),
    });
    const { id } = (await answer.json()) as Readonly<{ id: string }>;
    const member = await service.ask("/members", {
      method: "POST",
      headers: { ...JSON_TYPE, ...BOTH },
      body: JSON.stringify({ name: "Ada", teamId: id, mentorId: null }),
    });
    const { id: ada } = (await member.json()) as Readonly<{ id: string }>;
    const all = aliases(0, MANY);
    const half = Math.floor(MANY / 2);
    const team = [{ __typename: "Team", id }];
    const answers = await inTurn<unknown, Said>(
      [
        { query: `{ team(id: "${id}") { ${all} } }` },
        {
          query: `{ team(id: "${id}") { ...A ...B } } fragment A on Team { ${aliases(0, half)} } fragment B on Team { ${aliases(half, MANY)} }`,
        },
        {
          query: `{ team(id: "${id}") { ${Array.from({ length: 300 }, (_, at) => `...{n${at}:name}`).join(" ")} } }`,
        },
        // One field of each: no selection has the same field twice, and the record has.
        {
          query: `{ member(id: "${ada}") { ${Array.from({ length: 180 }, (_, at) => `team { n${at}: name }`).join(" ")} } }`,
        },
        { query: `{ member(id: "${ada}") { team { ${all} } } }` },
        { query: `{ teams { items { ${all} } } }` },
        routed(`... on Team { ${all} }`, team),
        routed(
          Array.from({ length: 200 }, (_, at) => `... on Team { n${at}: name }`).join(" "),
          team,
        ),
        // As many records of one key, which is one record read once.
        routed("... on Team { a: name b: name }", repeated(200, { __typename: "Team", id })),
      ],
      (body) => asking(service, {}, body),
    );

    expect([answer.status, member.status]).toEqual([201, 201]);
    expect(MANY).toBeGreaterThan(500);
    expect(answers).toHaveLength(9);
    answers.forEach(({ status, body }) => {
      expect(status).toBe(422);
      expect(body).toContain("Gives a field a name it may not have");
      expect(body.length).toBeLessThan(1_000);
    });

    // And under one name it is answered, once.
    const { status, body } = await asking(service, {}, routed("... on Team { n: name }", team));

    expect(status).toBe(200);
    expect(JSON.parse(body)).toEqual({ data: { _entities: [{ n: LARGE }] } });
  });

  // The other way to have a large answer out of names: the name itself, which is
  // written once for each record it is asked of.
  it("is refused where it is the name that is large, and a page of names is no more than they come to", async () => {
    const service = await inMemory();
    const keys = await filled(service);
    const page = (name: string): unknown => ({
      query: `{ ${Array.from({ length: 10 }, (_, at) => `l${at}: badges(limit: 200) { ...P }`).join(" ")} } fragment P on BadgePage { items { ${name}: code } }`,
    });
    const refused = await asking(service, keys, page("n".repeat(7_000)));
    const answered = await asking(service, keys, page("n".repeat(MAX_NAME)));

    expect(refused.status).toBe(422);
    expect(refused.body.length).toBeLessThan(1_000);
    expect(answered.status).toBe(200);
    // Three badges in each of ten lists, and what a list is answered with besides.
    expect(answered.body.split("n".repeat(MAX_NAME)).length - 1).toBe(30);
  });
});

// ---- Records that are somebody's -------------------------------------------------------

describe("a record that is not the caller's", () => {
  it("is null, and looks like one that is not there", async () => {
    const service = await talks();
    const thread = async (subject: string): Promise<string> => {
      const answer = await service.ask("/threads", {
        method: "POST",
        headers: { ...JSON_TYPE, ...as(subject) },
        body: JSON.stringify({ subject: `${subject}'s`, members: [subject] }),
      });

      expect(answer.status).toBe(201);

      return ((await answer.json()) as Readonly<{ id: string }>).id;
    };
    const [adas, eves] = [await thread("ada"), await thread("eve")];

    service.entries.length = 0;

    const { status, body } = await asking(
      service,
      {},
      routed(
        "... on Thread { subject }",
        [eves, adas, "00000000-0000-4000-8000-000000000000"].map((id) => ({
          __typename: "Thread",
          id,
        })),
      ),
      as("ada"),
    );

    expect([status, body]).toEqual([
      200,
      JSON.stringify({ data: { _entities: [null, { subject: "ada's" }, null] } }),
    ]);
    expect(service.entries.map(({ key, status: answered }) => [key, answered]).sort()).toEqual(
      [
        [eves, 404],
        [adas, 200],
        ["00000000-0000-4000-8000-000000000000", 404],
      ].sort(),
    );
  });
});

// ---- The schema, and what composes it ---------------------------------------------------

// Written by hand: what another team's service says of a team it holds the key of.
const ROTA = `extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])
  type Team @key(fields: "id") { id: ID! shifts: Int! }
  type Query { busiest: Team }`;

describe("the schema a subgraph answers a gateway", () => {
  it("is the service's own text, and asks nobody who they are and is on no record", async () => {
    const service = await inMemory();

    expect(await sdlOf(service)).toBe(schemaText);
    expect(service.asked).toEqual([]);
    expect(service.entries).toEqual([]);
  });

  it("composes alone, and every type with a read is an entity of it", async () => {
    const result = composed({ staff: await sdlOf(await inMemory()) });

    expect(codesOf(result)).toEqual([]);
    expect(
      result.supergraphSdl?.match(/@join__type\(graph: STAFF, key: "[^"]*"\)/g)?.sort(),
    ).toEqual([
      '@join__type(graph: STAFF, key: "code")',
      '@join__type(graph: STAFF, key: "id")',
      '@join__type(graph: STAFF, key: "id")',
      '@join__type(graph: STAFF, key: "number")',
    ]);
    // What the specification adds is no part of what a client of the gateway is given.
    expect(result.publicSdl).toContain("type Team");
    expect(result.publicSdl).not.toMatch(/_service|_entities|_Any|@key/);
  });

  it("composes with the schema of another service, and has both to ask", async () => {
    const result = composed({
      staff: await sdlOf(await inMemory()),
      talks: await sdlOf(await talks()),
    });

    expect(codesOf(result)).toEqual([]);
    expect(result.publicSdl).toMatch(/^ {2}team\(id: ID!\): Team$/m);
    expect(result.publicSdl).toMatch(/^ {2}thread\(id: ID!\): Thread$/m);
  });

  it("says a message is no entity, which is listed and never read by its key", async () => {
    const sdl = await sdlOf(await talks());

    expect(sdl).toContain('type Thread @key(fields: "id") {');
    expect(sdl).toContain("type Message {");
  });

  it("lets a third service add to an entity by its key, as a gateway's schema is put together for", async () => {
    const result = composed({ staff: await sdlOf(await inMemory()), rota: ROTA });

    expect(codesOf(result)).toEqual([]);
    expect(result.publicSdl).toMatch(/type Team \{[^}]*shifts: Int!/);
  });

  it("is refused by what composes it where a fault is put in it", async () => {
    const sdl = await sdlOf(await inMemory());
    const planted = (from: string, to: string): string => {
      expect(sdl.split(from).length).toBeGreaterThan(1);

      return sdl.replace(from, to);
    };
    // A key the type has no field for, and a `@key` that was never said to be
    // the specification's.
    expect(
      codesOf(composed({ staff: planted('@key(fields: "id")', '@key(fields: "nope")') })),
    ).toEqual(["KEY_INVALID_FIELDS"]);
    expect(new Set(codesOf(composed({ staff: planted(', import: ["@key"]', "") })))).toEqual(
      new Set(["INVALID_GRAPHQL"]),
    );
    // And an entity that does not say it is one, which another service adds to.
    expect(codesOf(composed({ staff: planted(' @key(fields: "id")', ""), rota: ROTA }))).toEqual([
      "INVALID_FIELD_SHARING",
    ]);
  });

  it("says which version of the specification it is written to, which composing it does not hold", async () => {
    const sdl = await sdlOf(await inMemory());
    const [link, ...rest] = sdl.split("\n");

    expect(link).toBe(
      'extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])',
    );
    // With the line gone it is read as a schema of Federation 1, where `@key`
    // needs no import, and composes: so the line is held here and by nothing else.
    expect(codesOf(composed({ staff: rest.join("\n") }))).toEqual([]);
  });
});

// ---- A graph that is no subgraph, and the other frameworks ---------------------------------

describe("a project that says graph", () => {
  it("answers neither, in the words for any field it has not, and its schema has no key", async () => {
    const app = createLinked(memoryLinked(), undefined, undefined, () => undefined);
    const service: Service = {
      ask: async (path, init) => app.request(path, init),
      entries: [],
      asked: [],
    };
    const [other, sdl, records] = await inTurn(
      [
        { query: "{ nothing { sdl } }" },
        { query: "{ _service { sdl } }" },
        routed("... on Team { name }", [{ __typename: "Team", id: "1" }]),
      ],
      (body) => asking(service, {}, body, {}),
    );
    const words = (said: Said | undefined): unknown =>
      said?.body.replace(/"locations":\[[^\]]*\]/, "");

    expect(other?.status).toBe(422);
    expect(other?.body).toContain("query: Does not fit the schema");
    expect([sdl?.status, records?.status]).toEqual([422, 422]);
    expect(words(sdl)).toBe(words(other));
    expect(words(records)).toBe(words(other));
    expect(linkedSchema).toContain("type Team {");
    expect(linkedSchema).not.toMatch(/@|_Any|_Entity|extend/);
  });
});

// The binding of each framework hands over the same parts as it does for a graph,
// and the module behind it is the same text. So each is sent the list once, over
// HTTP, which is how the two of them can be asked.
describe.each([
  [
    "Express",
    async (who: Identify, audit: Audit, repositories: Repositories) =>
      listening(createOnExpress(repositories, undefined, who, audit)),
  ],
  [
    "Fastify",
    async (who: Identify, audit: Audit, repositories: Repositories) => {
      const app = createOnFastify(repositories, undefined, who, audit);
      const origin = await app.listen({ port: 0, host: "127.0.0.1" });

      onTestFinished(() => {
        app.server.closeAllConnections();

        return app.close();
      });

      return (path: string, init?: RequestInit) => fetch(`${origin}${path}`, init);
    },
  ],
] as const)("the same project on %s", (_framework, served) => {
  it("answers a gateway to the character, and puts on record what the one on Hono does", async () => {
    const service = await serving((who, audit) => served(who, audit, memoryRepositories()));
    const keys = await filled(service);
    const requests = GROUPS.flatMap(([, group]) => group);
    const answers = await inTurn(requests, ({ body }) => asking(service, keys, body));

    expect(requests.length).toBeGreaterThan(40);
    expect(answers.map(({ status, body }, at) => [requests[at]?.said, status, body])).toEqual(
      requests.map(({ said, due, answered }) => [said, due, answered]),
    );
    expect(await sdlOf(service)).toBe(schemaText);
    service.entries.length = 0;
    await asking(service, keys, ASKED_OF_ALL);
    expect(service.entries.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 404]);
  });
});
