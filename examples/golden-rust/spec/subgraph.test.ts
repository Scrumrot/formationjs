import { fileURLToPath } from "node:url";

import { composeServices } from "@theguild/federation-composition";
import { parse } from "graphql";
import { describe, expect, it } from "vitest";

import {
  createApp,
  memoryRepositories,
  postgresRepositories,
} from "../../golden-api/joined/hono/src/app";
import type { AuditEntry, Repositories } from "../../golden-api/joined/hono/src/app";
import { MAX_CALLS, MAX_KEY, MAX_NAME } from "../../golden-api/joined/hono/src/graphql/graph";
import { schemaText } from "../../golden-api/joined/hono/src/graphql/schema";
import { identify, sdlOf, talks } from "../../golden-api/src/joined";
import type { Keys } from "./graphql-asking";
import { inTurn, JSON_TYPE, withPlace } from "./graphql-asking";
import type { Apart, Request } from "./graphql-requests";
import type { Headers, Service } from "./graphql-services";
import {
  BOTH,
  CALLERS,
  CLERK,
  filled,
  inItsOwnSchema,
  inRust,
  inTheirSchema,
  NOBODY,
  OUT_OF_REACH,
  put,
  settled,
} from "./graphql-services";
import { DATABASE_URL, isBuilt } from "./serving";
import type { SubgraphRequest } from "./subgraph-requests";
import {
  aliased,
  ASKED_OF_ALL,
  BY_CALLER,
  COUNTED,
  LARGE,
  MANY,
  MISNAMED,
  MULTIPLIED,
  onRecord,
  pageUnder,
  RENAMED,
  repeated,
  REPRESENTED,
  routed,
  SAID,
  UNREPRESENTED,
} from "./subgraph-requests";

// A federated subgraph in Rust (joined/), held to the TypeScript one made from the
// same schemas and rules (examples/golden-api/joined/hono): sent what a gateway
// sends, it gives the same answers to the character, and puts the same on record.
//
// What is asked and what is answered is written down once for every language, in
// `subgraph-requests.ts`. What the two answer apart is pinned below, with both
// answers.
//
// The proof that the schema is a subgraph's is that it composes: the text the
// running service answers at `_service` is handed to what a gateway's schema is put
// together by. No gateway runs here.
//
// How often a repository is asked, and that nobody is asked who a caller is, cannot
// be seen from out here: `tests/subgraph.rs` counts both, in the process.

// ---- The services ------------------------------------------------------------------

/** The TypeScript service, in process. Nothing here asks it in header lines of its own. */
const servedBy = (repositories: Repositories): Service => {
  const entries: AuditEntry[] = [];
  const app = createApp(repositories, undefined, identify, (entry) => {
    entries.push(entry);
  });

  return {
    ask: async (path, init) => app.request(path, init),
    inLines: async () => ({ status: 0, body: "" }),
    entries: async () => entries.slice(),
  };
};

const MIGRATION = fileURLToPath(
  new URL("../../golden-api/joined/hono/migrations/0001_create_tables.sql", import.meta.url),
);

type Storage = readonly [
  name: string,
  rust: () => Promise<Service>,
  typescript: () => Promise<Service>,
];

const rust = (environment: Readonly<Record<string, string>> = {}): Promise<Service> =>
  inRust({ GOLDEN_APP: "joined", ...environment });

const inMemory = (): Promise<Service> => rust();

const overPostgres = (url: string): Storage => [
  "in Postgres",
  () => rust(inItsOwnSchema(url)),
  async () => servedBy(postgresRepositories(await inTheirSchema(url, MIGRATION))),
];

const STORAGES: readonly Storage[] = [
  ["in memory", inMemory, async () => servedBy(memoryRepositories())],
  ...(DATABASE_URL === undefined ? [] : [overPostgres(DATABASE_URL)]),
];

const askedOne = async (
  service: Service,
  keys: Keys,
  body: unknown,
  headers: Headers = BOTH,
): Promise<Awaited<ReturnType<typeof put>>[number]> => {
  const [answer] = await put(
    service,
    keys,
    [typeof body === "string" ? body : JSON.stringify(body)],
    headers,
  );

  if (answer === undefined) throw new Error("nothing was asked");

  return answer;
};

const read = (entry: string): Readonly<Record<string, unknown>> =>
  JSON.parse(entry) as Readonly<Record<string, unknown>>;

// ---- What the two answer apart --------------------------------------------------------

/** A request the two services answer with another status, and the Rust one's reason to. */
const APART: readonly Apart[] = [
  // `serde_json` takes no JSON nested over 128 deep, in a body of any route.
  ...UNREPRESENTED.filter(({ said }) => said === "one nested deep").map(({ said, body }) => ({
    said,
    body,
    typescript: 422,
    rust: 400,
  })),
  // One name for `__typename` in a fragment on one type and for a field of another
  // kind in a fragment on another. The language says the two cannot be one name, and
  // the Rust library holds a document to that. `graphql` leaves `__typename` out of
  // the rule. A gateway that gives fields names of its own gives no two fields one.
  {
    said: "one name for the type of one record and a field of another",
    body: JSON.stringify(
      routed("... on Team { key: id } ... on Desk { key: __typename }", [
        { __typename: "Desk", number: 7 },
      ]),
    ),
    typescript: 200,
    rust: 422,
  },
  // The Rust library holds every operation of a document to the schema, whichever is
  // run, so the service counts each, and the rule about names is part of the count.
  {
    said: "one field under two names in an operation that is not the one run",
    body: JSON.stringify({
      query: `query A { __typename } query B { member(id: "x") { a: name b: name } }`,
      operationName: "A",
    }),
    typescript: 200,
    rust: 422,
  },
];

/**
 * A query neither service can run, whose fault the Rust library says is at another
 * place: `at`. Where `graphql` names two places, it names the second of them.
 */
const PLACED: readonly (Request & Readonly<{ at: NonNullable<Request["at"]> }>)[] = [
  {
    said: "a variable that may be null, for what may not",
    body: JSON.stringify({
      query: "query ($r: [_Any!]) { _entities(representations: $r) { __typename } }",
      variables: { r: [] },
    }),
    due: 422,
    at: [1, 50],
  },
  {
    said: "one name for fields of two types that are not one type",
    body: JSON.stringify(
      routed("... on Desk { x: number } ... on Badge { x: code }", [
        { __typename: "Badge", code: "B-1" },
      ]),
    ),
    due: 422,
    at: [1, 126],
  },
  {
    said: "a name twice in one representation",
    body: JSON.stringify({
      query: `{ _entities(representations: [{ __typename: "Badge", code: "B-1", code: "B-2" }]) { __typename } }`,
    }),
    due: 422,
    at: [1, 67],
  },
  {
    said: "a selection of the schema's text",
    body: JSON.stringify({ query: "{ _service { sdl { a } } }" }),
    due: 422,
    at: [1, 14],
  },
];

const GROUPS: readonly (readonly [string, readonly SubgraphRequest[]])[] = [
  ["records by their keys", REPRESENTED],
  ["what is no representation", UNREPRESENTED],
  ["what is over a limit", COUNTED],
  ["fields under another name", RENAMED],
  ["fields under a name they may not have", MISNAMED],
];

const ALONE = new Set(APART.map(({ said }) => said));

// ---- What is answered ---------------------------------------------------------------

describe.skipIf(!isBuilt()).each(STORAGES)(
  "what a gateway asks a subgraph in Rust, %s",
  (_storage, made, twin) => {
    it.each(GROUPS)(
      "is answered to the character, and is on record as it is in TypeScript: %s",
      async (_group, all) => {
        const requests = all.filter(({ said }) => !ALONE.has(said));
        const bodies = requests.map(({ body }) => body);
        const [theirs, ours] = [await twin(), await made()];
        const ts = await put(theirs, await filled(theirs.ask), bodies, BOTH);
        const rs = await put(ours, await filled(ours.ask), bodies, BOTH);

        expect(requests.length).toBeGreaterThan(6);
        expect(rs.map(({ said }, at) => [requests[at]?.said, said.status, said.body])).toEqual(
          requests.map(({ said, due, answered }) => [said, due, answered]),
        );
        // The headers too, and what is on record of each.
        expect(rs.map(({ said, entries }) => [said, entries])).toEqual(
          ts.map(({ said, entries }) => [said, entries]),
        );
        expect(rs.flatMap(({ entries }) => entries).length).toBeGreaterThan(4);
      },
    );

    it.each(CALLERS)(
      "says to %s of each record what its route does, and puts each on record",
      async (name, headers) => {
        const due = BY_CALLER[name];

        if (due === undefined) throw new Error(`nothing is written down for ${name}`);

        const [theirs, ours] = [await twin(), await made()];
        const keys = await filled(ours.ask);
        const ts = await askedOne(theirs, await filled(theirs.ask), ASKED_OF_ALL, headers);
        const { said, entries } = await askedOne(ours, keys, ASKED_OF_ALL, headers);
        const { data, errors = [] } = JSON.parse(said.body) as Readonly<{
          data: unknown;
          errors?: readonly Readonly<{ path: readonly unknown[]; message: string }>[];
        }>;

        expect(said.status).toBe(200);
        expect(data).toEqual({ _entities: due.data });
        // In the order of the records, as the Rust service reads them.
        expect(errors.map(({ path, message }) => [path, message])).toEqual(
          due.statuses.flatMap((refused, at) =>
            SAID.has(refused) ? [[["_entities", at], SAID.get(refused)]] : [],
          ),
        );
        expect(said.challenge).toBe(due.statuses.includes(401) ? "Bearer" : null);
        expect(
          entries.map((entry) => {
            const { caller, ...rest } = read(entry);

            // A badge is anybody's, and its handler is told of no caller.
            expect(caller === undefined).toBe(rest["resource"] === "badges");

            return rest;
          }),
        ).toEqual(
          [...onRecord(due.statuses)]
            .map((entry) => JSON.stringify(entry))
            .sort()
            .map(read),
        );
        expect([settled(said), entries]).toEqual([settled(ts.said), ts.entries]);

        // And each is what the record's own route answers the same caller.
        const routes = [
          `/teams/${keys["<core>"]}`,
          "/badges/B-1",
          "/desks/7",
          `/members/${keys["<ada>"]}`,
          "/teams/none",
        ];

        expect(
          await inTurn(routes, async (path) => (await ours.ask(path, { headers })).status),
        ).toEqual(due.statuses);
      },
    );

    it("puts a record on record once that is asked for two hundred times, or by its field too", async () => {
      const service = await made();
      const keys = await filled(service.ask);
      const core = { __typename: "Team", id: "<core>" };
      const often = await askedOne(
        service,
        keys,
        routed("... on Team { name }", repeated(200, core)),
      );
      const both = await askedOne(service, keys, {
        query: `query ($r: [_Any!]!) { team(id: "<core>") { name } _entities(representations: $r) { ... on Team { name } } }`,
        variables: { r: [core] },
      });
      const name = "Core \u{1f600} \u{e9}";

      expect(JSON.parse(often.said.body)).toEqual({
        data: { _entities: Array.from({ length: 200 }, () => ({ name })) },
      });
      expect(JSON.parse(both.said.body)).toEqual({
        data: { team: { name }, _entities: [{ name }] },
      });
      [often, both].forEach(({ entries }) =>
        expect(entries.map(read)).toEqual([
          expect.objectContaining({
            resource: "teams",
            operation: "read",
            key: "<core>",
            status: 200,
          }),
        ]),
      );
    });

    it("answers a record that is anybody's where nobody can be asked who is calling", async () => {
      const service = await made();
      const { said, entries } = await askedOne(
        service,
        await filled(service.ask),
        routed("... on Badge { code }", [{ __typename: "Badge", code: "B-1" }]),
        OUT_OF_REACH,
      );

      expect([said.status, said.body]).toEqual([200, '{"data":{"_entities":[{"code":"B-1"}]}}']);
      expect(entries.map(read)).toEqual([
        { resource: "badges", operation: "read", key: "B-1", status: 200 },
      ]);
    });

    it("answers the version the record's route does, which what marks a record's type is no part of", async () => {
      const service = await made();
      const keys = await filled(service.ask);
      const etag = (await service.ask("/badges/B-1")).headers.get("etag");
      const { said } = await askedOne(
        service,
        keys,
        routed("... on Badge { etag }", [{ __typename: "Badge", code: "B-1" }]),
      );

      expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
      expect(JSON.parse(said.body)).toEqual({ data: { _entities: [{ etag }] } });
    });

    it("looks the same of a record a caller may not read, and of one that is not there", async () => {
      const service = await made();
      const keys = await filled(service.ask);
      const team = (id: string) => ({ __typename: "Team", id });
      const asked = (id: string, headers: Headers) =>
        askedOne(service, keys, routed("... on Team { name }", [team(id)]), headers);
      const [there, none] = [
        await asked("<core>", CLERK),
        await asked("00000000-0000-4000-8000-000000000000", CLERK),
      ];

      expect(JSON.parse(there.said.body)).toMatchObject({ data: { _entities: [null] } });
      expect(there.said).toEqual(none.said);
      expect([there, none].map(({ entries }) => entries.map(read)[0]?.["status"])).toEqual([
        403, 403,
      ]);
    });
  },
);

describe.skipIf(!isBuilt()).each(STORAGES)(
  "a subgraph in Rust, where it parts from the TypeScript one, %s",
  (_storage, made, twin) => {
    it("answers with a status of its own what its libraries make it, and nothing else", async () => {
      const [theirs, ours] = [await twin(), await made()];
      const bodies = APART.map(({ body }) => body);
      const ts = await put(theirs, await filled(theirs.ask), bodies, BOTH);
      const rs = await put(ours, await filled(ours.ask), bodies, BOTH);

      expect(APART).toHaveLength(3);
      expect(APART.map(({ said }, at) => [said, ts[at]?.said.status, rs[at]?.said.status])).toEqual(
        APART.map((one) => [one.said, one.typescript, one.rust]),
      );
      // What Rust refuses is on record as what it was: a read of the desk, refused.
      expect(
        rs.map(({ entries }) => entries.map(read).map(({ caller: _caller, ...rest }) => rest)),
      ).toEqual([[], [{ resource: "desks", operation: "read", key: "7", status: 422 }], []]);
    });

    it("says another place of what does not fit, in the same words", async () => {
      const [theirs, ours] = [await twin(), await made()];
      const bodies = PLACED.map(({ body }) => body);
      const ts = await put(theirs, await filled(theirs.ask), bodies, BOTH);
      const rs = await put(ours, await filled(ours.ask), bodies, BOTH);

      expect(PLACED).toHaveLength(4);
      expect(rs.map(({ said, entries }) => [said, entries])).toEqual(
        PLACED.flatMap((one, at) => {
          const its = ts[at];

          return its === undefined ? [] : [[withPlace(its.said, one), its.entries]];
        }),
      );
    });
  },
);

// ---- What is refused, and what of it is kept ------------------------------------------

describe.skipIf(!isBuilt())("a request a subgraph in Rust refuses whole", () => {
  it("is on record as a read of each type it named, as whoever asked", async () => {
    const service = await inMemory();
    const keys = await filled(service.ask);
    const caller = { kind: "identified", subject: "bo", roles: ["auditor", "clerk"] };
    const core = { __typename: "Team", id: "<core>" };
    const refused = async (body: unknown): Promise<readonly unknown[]> => {
      const { said, entries } = await askedOne(service, keys, body);

      expect(said.status).toBe(422);

      return entries.map(read);
    };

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
      { resource: "badges", operation: "read", status: 422 },
      { resource: "teams", operation: "read", key: "<core>", caller, status: 422 },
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
  });

  it("is told nothing of what it sent, at any length", async () => {
    const service = await inMemory();
    const long = "sent".repeat(20_000);
    const answers = await inTurn(
      [
        routed("__typename", [{ __typename: long, id: "1" }]),
        routed("__typename", [{ __typename: "Badge", [long]: "B-1" }]),
        routed("__typename", [{ __typename: "Badge", code: [long] }]),
        // The names a request gives its fields, which the library puts in its words.
        { query: `{ member(id: "x") { ${"sent".repeat(1_500)}: name } }` },
        { query: `{ member(id: "x") { sentsentsent: nothing } }` },
      ],
      (body) => askedOne(service, {}, body),
    );

    expect(answers).toHaveLength(5);
    answers.forEach(({ said }) => {
      expect(said.status).toBe(422);
      expect(said.body).not.toContain("sentsent");
      expect(said.body.length).toBeLessThan(1_000);
    });
  });

  it("is refused at once, however its representations and the fields that take them are multiplied", async () => {
    const service = await inMemory();
    const answers = await inTurn(MULTIPLIED, async (body) => {
      const text = JSON.stringify(body);
      const asked = () =>
        service.ask("/graphql", { method: "POST", headers: JSON_TYPE, body: text });

      await (await asked()).text();

      const started = performance.now();
      const { status } = await asked();

      return { status, took: performance.now() - started };
    });

    expect(answers).toHaveLength(11);
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 422));
    // Generous, and of a build that is not optimized: what is held is that none is
    // the seconds, or the gigabyte, it could be.
    answers.forEach(({ took }) => expect(took).toBeLessThan(1_000));
  });
});

describe.skipIf(!isBuilt())("the names a request gives fields of a subgraph in Rust", () => {
  const made = async (service: Service, path: string, record: unknown): Promise<string> => {
    const answer = await service.ask(path, {
      method: "POST",
      headers: { ...JSON_TYPE, ...BOTH },
      body: JSON.stringify(record),
    });

    expect(answer.status).toBe(201);

    return ((await answer.json()) as Readonly<{ id: string }>).id;
  };

  it("are refused where they are one large value again, and nothing of it is answered", async () => {
    const service = await inMemory();
    const id = await made(service, "/teams", { name: LARGE });
    const ada = await made(service, "/members", { name: "Ada", teamId: id, mentorId: null });
    const answers = await inTurn(aliased(id, ada), (body) => askedOne(service, {}, body));

    expect(MANY).toBeGreaterThan(500);
    expect(answers).toHaveLength(9);
    answers.forEach(({ said }) => {
      expect(said.status).toBe(422);
      expect(said.body).toContain("Gives a field a name it may not have");
      expect(said.body.length).toBeLessThan(1_000);
    });

    // And under one name it is answered, once.
    const { said } = await askedOne(
      service,
      {},
      routed("... on Team { n: name }", [{ __typename: "Team", id }]),
    );

    expect(JSON.parse(said.body)).toEqual({ data: { _entities: [{ n: LARGE }] } });
  });

  it("are held to a length, and a page of them is no more than they come to", async () => {
    const service = await inMemory();
    const keys = await filled(service.ask);
    const refused = await askedOne(service, keys, pageUnder("n".repeat(7_000)));
    const answered = await askedOne(service, keys, pageUnder("n".repeat(MAX_NAME)));

    expect(refused.said.status).toBe(422);
    expect(refused.said.body.length).toBeLessThan(1_000);
    expect(answered.said.status).toBe(200);
    // Three badges in each of ten lists.
    expect(answered.said.body.split("n".repeat(MAX_NAME)).length - 1).toBe(30);
  });

  it("are no names in any letters but the language's, and the service is there after", async () => {
    const service = await inMemory();
    const answers = await inTurn(
      ["\u{e9}", "\u{1f600}", "\u{4e2d}"].flatMap((letter) => [
        `{ member(id: "x") { ${letter.repeat(MAX_NAME)}: name } }`,
        `{ member(id: "x") { ${letter.repeat(MAX_NAME)}: name ${letter.repeat(MAX_NAME)}: name } }`,
        `{ member(id: "x") { n${letter.repeat(MAX_NAME)}: name } }`,
      ]),
      (query) => askedOne(service, {}, { query }),
    );

    expect(answers).toHaveLength(9);
    answers.forEach(({ said }) => expect(said.status).toBe(400));
    expect(await asksSdl(service)).toBe(schemaText);
  });
});

// ---- The schema, and what composes it ---------------------------------------------------

/** What a gateway's schema is put together by, handed what each service answers. */
const composed = (services: Readonly<Record<string, string>>) => {
  const result = composeServices(
    Object.entries(services).map(([name, sdl]) => ({
      name,
      typeDefs: parse(sdl),
      url: `http://${name}.invalid/graphql`,
    })),
  );

  return {
    codes: (result.errors ?? []).map((error) => error.extensions["code"]),
    publicSdl: result.publicSdl ?? "",
    supergraphSdl: result.supergraphSdl ?? "",
  };
};

/** What the running service answers a gateway that means to compose it, asked by nobody in particular. */
const asksSdl = async (service: Service): Promise<string> => {
  const { said, entries } = await askedOne(
    service,
    {},
    { query: "query SubgraphIntrospectQuery { _service { sdl } }" },
    NOBODY,
  );

  expect(said.status).toBe(200);
  expect(entries).toEqual([]);

  return (
    JSON.parse(said.body) as Readonly<{ data: Readonly<{ _service: Readonly<{ sdl: string }> }> }>
  ).data._service.sdl;
};

describe.skipIf(!isBuilt())("the schema a subgraph in Rust answers a gateway", () => {
  it("is the text the TypeScript service answers, and is on no record", async () => {
    expect(await asksSdl(await inMemory())).toBe(schemaText);
    expect(schemaText).toContain('type Team @key(fields: "id") {');
  });

  it("is answered where nobody can be asked who is calling", async () => {
    const { said } = await askedOne(
      await inMemory(),
      {},
      { query: "{ _service { sdl } }" },
      OUT_OF_REACH,
    );

    expect(said.status).toBe(200);
  });

  it("composes alone, and every type with a read is an entity of it", async () => {
    const { codes, publicSdl, supergraphSdl } = composed({
      staff: await asksSdl(await inMemory()),
    });

    expect(codes).toEqual([]);
    expect(supergraphSdl.match(/@join__type\(graph: STAFF, key: "[^"]*"\)/g)?.sort()).toEqual([
      '@join__type(graph: STAFF, key: "code")',
      '@join__type(graph: STAFF, key: "id")',
      '@join__type(graph: STAFF, key: "id")',
      '@join__type(graph: STAFF, key: "number")',
    ]);
    expect(publicSdl).toContain("type Team");
    expect(publicSdl).not.toMatch(/_service|_entities|_Any|@key/);
  });

  it("composes with the schema of a service in TypeScript, and has both to ask", async () => {
    const { codes, publicSdl } = composed({
      staff: await asksSdl(await inMemory()),
      talks: await sdlOf(await talks()),
    });

    expect(codes).toEqual([]);
    expect(publicSdl).toMatch(/^ {2}team\(id: ID!\): Team$/m);
    expect(publicSdl).toMatch(/^ {2}thread\(id: ID!\): Thread$/m);
  });

  it("is refused by what composes it where a key is of a field there is not", async () => {
    const sdl = await asksSdl(await inMemory());
    const planted = sdl.replace('@key(fields: "id")', '@key(fields: "nope")');

    expect(planted).not.toBe(sdl);
    expect(composed({ staff: planted }).codes).toEqual(["KEY_INVALID_FIELDS"]);
  });
});

describe.skipIf(!isBuilt())("a project in Rust that says graph", () => {
  it("answers neither field, in the words for any it has not", async () => {
    const service = await inRust();
    const answers = await inTurn(
      [
        { query: "{ nothing { sdl } }" },
        { query: "{ _service { sdl } }" },
        routed("... on Team { name }", [{ __typename: "Team", id: "1" }]),
      ],
      async (body) => (await askedOne(service, {}, body, NOBODY)).said,
    );
    const [other, ...both] = answers.map(({ status, body }) => [
      status,
      body.replace(/"locations":\[[^\]]*\]/, ""),
    ]);

    expect(other?.[0]).toBe(422);
    expect(both).toEqual([other, other]);
  });
});
