import { readFileSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import { schemaText } from "../../golden-api/joined/hono/src/graphql/schema";
import {
  createApp as createOnHono,
  memoryRepositories,
} from "../../golden-api/joined/hono/src/app";
import { MAX_CALLS, MAX_KEY, MAX_NAME } from "../../golden-api/joined/hono/src/graphql/graph";
import type { Service } from "../../golden-api/src/joined";
import {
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
} from "../../golden-api/src/joined";
import type { Keys, Said } from "../../golden-rust/spec/graphql-asking";
import { inTurn, JSON_TYPE } from "../../golden-rust/spec/graphql-asking";
import { DATABASE_URL } from "../../golden-rust/spec/serving";
import type { SubgraphRequest } from "../../golden-rust/spec/subgraph-requests";
import {
  aliased,
  ASKED_OF_ALL,
  BY_CALLER,
  COUNTED,
  LARGE,
  MISNAMED,
  MULTIPLIED,
  onRecord,
  RENAMED,
  repeated,
  REPRESENTED,
  routed,
  SAID,
  UNREPRESENTED,
} from "../../golden-rust/spec/subgraph-requests";
import type { Entry, Heard } from "./service";
import { dropSchemas, isJoinedBuilt, isNotesBuilt, javaJoined, schemaIn } from "./service";

// A federated subgraph on Java (`joined/`): the running jar is sent what a gateway
// sends, every request that is written down for every language
// (`golden-rust/spec/subgraph-requests.ts`), and what it answers and puts on record
// is held to what is written there and to the TypeScript service beside it
// (`golden-api/joined/hono`), which has the same schemas, rules and audit.
//
// The proof that the schema is a subgraph's is that it composes: the text the
// running service answers at `_service` is handed to what a gateway's schema is put
// together by, alone and with the text of a second service. No gateway runs here.
//
// Each case was seen to fail with the thing it is for taken out of the kit.

// ---- The services ------------------------------------------------------------------

/** A service with a way to read what it has put on record since it was last asked that. */
type Recording = Readonly<{
  service: Service;
  /** What went on record while something was done. */
  during: <T>(act: () => Promise<T>) => Promise<Readonly<{ done: T; entries: readonly Entry[] }>>;
}>;

const onHono = async (): Promise<Recording> => {
  const service = await serving(async (who, audit) => {
    const app = createOnHono(memoryRepositories(), undefined, who, audit);

    return async (path, init) => app.request(path, init);
  });

  return {
    service,
    during: async (act) => {
      service.entries.length = 0;

      return { done: await act(), entries: [...service.entries] };
    },
  };
};

/**
 * The jar writes an entry as a line, and one JVM serves every case: so what is its
 * own of them is what is between two requests that are on record themselves.
 */
const onJava = ({ ask, entries }: Heard): Recording => ({
  service: { ask, entries: [], asked: [] },
  during: async (act) => {
    const before = await entries("/badges/before");
    const done = await act();

    return { done, entries: (await entries("/badges/after")).slice(before.length + 1) };
  },
});

type Made = readonly [storage: string, made: () => Promise<Recording>];

const inPostgres = (url: string): Made => [
  "in Postgres",
  async () => onJava(await javaJoined((await schemaIn(url)).url)),
];

const STORAGES: readonly Made[] = [
  ["in memory", async () => onJava(await javaJoined())],
  ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)]),
];

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

/** An entry with nothing of when it was, of which request, or of what the log calls it. */
const plain = (keys: Keys, entry: Entry): unknown => {
  const { log: _, ...rest } = entry;

  return bare(keys, rest as Parameters<typeof bare>[1]);
};

const GROUPS: readonly (readonly [string, readonly SubgraphRequest[]])[] = [
  ["records by their keys", REPRESENTED],
  ["what is no representation", UNREPRESENTED],
  ["what is over a limit", COUNTED],
  ["fields under another name", RENAMED],
  ["fields under a name they may not have", MISNAMED],
];

it("is built, by `npm run check`", () => {
  expect(isJoinedBuilt()).toBe(true);
  expect(isNotesBuilt()).toBe(true);
});

it("is locked to the versions the first project is, which are the ones that are looked up", () => {
  ["gradle.lockfile", "buildscript-gradle.lockfile"].forEach((name) => {
    const locked = (folder: string): string =>
      readFileSync(new URL(`../${folder}${name}`, import.meta.url), "utf8");

    expect(locked("joined/")).toBe(locked(""));
    expect(locked("notes/")).toBe(locked(""));
  });
});

describe.skipIf(!isJoinedBuilt()).each(STORAGES)(
  "what a gateway asks a subgraph on Java, %s",
  (_storage, made) => {
    it.each(GROUPS)("is answered to the character: %s", async (_group, requests) => {
      const { service } = await made();
      const keys = await filled(service);
      const answers = await inTurn(requests, ({ body }) => asking(service, keys, body));

      expect(requests.length).toBeGreaterThan(6);
      expect(answers.map(({ status, body }, at) => [requests[at]?.said, status, body])).toEqual(
        requests.map(({ said, due, answered }) => [said, due, answered]),
      );
    });

    it("answers and puts on record what TypeScript does, request by request, as each caller", async () => {
      const all = GROUPS.flatMap(([, requests]) => requests);
      const [ts = [], java = []] = await inTurn([await onHono(), await made()], async (one) => {
        const keys = await filled(one.service);

        return inTurn(
          CALLERS.flatMap(([name, headers]) =>
            all.map(({ said, body }) => ({ said: `${said}, by ${name}`, body, headers })),
          ),
          async ({ said, body, headers }) => {
            const { done, entries } = await one.during(() =>
              asking(one.service, keys, body, headers),
            );

            return {
              said,
              status: done.status,
              challenge: done.challenge,
              // Asked side by side there and one after another here, so the errors of one
              // request come in another order, as its entries do.
              body: inAnyOrder(done.body),
              entries: inOrder(entries.map((entry) => plain(keys, entry))),
            };
          },
        );
      });

      expect(java.flatMap(({ entries }) => entries).length).toBeGreaterThan(200);
      expect(java).toEqual(ts);
    });

    it.each(CALLERS)(
      "says to %s of each record what its route does, and puts each on record",
      async (name, headers, caller) => {
        const { service, during } = await made();
        const keys = await filled(service);
        const { done, entries } = await during(() => asking(service, keys, ASKED_OF_ALL, headers));
        const due = BY_CALLER[name];

        if (due === undefined) throw new Error(`nothing is written down for ${name}`);

        const { data, errors = [] } = JSON.parse(done.body) as Readonly<{
          data: unknown;
          errors?: readonly Readonly<{ path: readonly unknown[]; message: string }>[];
        }>;

        expect(done.status).toBe(200);
        expect(data).toEqual({ _entities: due.data });
        expect(errors.map(({ path, message }) => [path, message])).toEqual(
          due.statuses.flatMap((refused, at) =>
            SAID.has(refused) ? [[["_entities", at], SAID.get(refused)]] : [],
          ),
        );
        expect(done.challenge).toBe(due.statuses.includes(401) ? "Bearer" : null);
        // In the order they were asked: this service reads one after another. A badge is
        // anybody's, and its handler is told of no caller.
        expect(entries.map((entry) => plain(keys, entry))).toEqual(
          onRecord(due.statuses).map(({ status: answered, ...entry }) => ({
            ...entry,
            ...(entry["resource"] === "badges" ? {} : { caller }),
            status: answered,
          })),
        );
        // And all of them under the one request.
        expect(new Set(entries.map((entry) => entry["request"])).size).toBe(1);

        const routes = [
          "/teams/<core>",
          "/badges/B-1",
          "/desks/7",
          "/members/<ada>",
          "/teams/none",
        ];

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

    it("reads a record once however it is asked for, and puts it on record once", async () => {
      const { service, during } = await made();
      const keys = await filled(service);
      const core = { __typename: "Team", id: "<core>" };
      const { done, entries } = await during(() =>
        asking(service, keys, {
          query: `query ($r: [_Any!]!) { team(id: "<core>") { name } _entities(representations: $r) { ... on Team { name } } }`,
          variables: { r: repeated(200, core) },
        }),
      );
      const name = "Core \u{1f600} \u{e9}";

      expect(done.status).toBe(200);
      expect(JSON.parse(done.body)).toEqual({
        data: { team: { name }, _entities: repeated(200, { name }) },
      });
      expect(entries.map((entry) => plain(keys, entry))).toEqual([
        expect.objectContaining({
          resource: "teams",
          operation: "read",
          key: "<core>",
          status: 200,
        }),
      ]);
    });

    it("answers the version the record's route does, which what marks a record's type is no part of", async () => {
      const { service } = await made();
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
  },
);

// ---- Where the two part ---------------------------------------------------------------

const BADGE = { __typename: "Badge", code: "B-1" };
const NAMES =
  "Gives a field a name it may not have: _service, what it answers and the fields of a page keep their own, and a field of a record is asked for under one name alone, of at most 64 characters, or its key and __typename under two";
const BESIDE = ", counting the operations of the document that are not the one to run";

/**
 * Every request found that Java answers otherwise than TypeScript, with what each
 * says. None is of the shared lists. Not among them, and not held: where a query
 * does not fit the schema, the `locations` of the message may be other places of
 * the document, since each library finds the conflict its own way. The status and
 * the message are the same. They are two differences a `graph` has too
 * (`graphql-parts.ts`): the library here holds every operation of a document to the
 * schema, whichever is run, and has no limit of its own on that work, so the kit
 * counts the operations that are not run and how many values the fields are handed.
 */
const PARTED: readonly Readonly<{
  said: string;
  body: unknown;
  typescript: readonly [status: number, says: string];
  java: readonly [status: number, says: string];
}>[] = [
  {
    said: "a field under two names, in an operation that is not the one run",
    body: {
      query: 'query A { __typename } query B { badge(id: "B-1") { a: colour b: colour } }',
      operationName: "A",
    },
    typescript: [200, '{"data":{"__typename":"Query"}}'],
    java: [422, NAMES + BESIDE],
  },
  {
    said: "the schema under another name, in an operation that is not the one run",
    body: {
      query: "query A { __typename } query B { a: _service { sdl } }",
      operationName: "A",
    },
    typescript: [200, '{"data":{"__typename":"Query"}}'],
    java: [422, NAMES + BESIDE],
  },
  {
    said: "fields over the cost for the records named, in an operation that is not the one run",
    body: {
      query: `query A { __typename } query B($r: [_Any!]!) { _entities(representations: $r) { ${"__typename ".repeat(60)}} }`,
      variables: { r: repeated(MAX_CALLS - 1, BADGE) },
      operationName: "A",
    },
    typescript: [200, '{"data":{"__typename":"Query"}}'],
    java: [
      422,
      `Asks for more than 10000 fields in all, counting each for every record it is asked of${BESIDE}`,
    ],
  },
  {
    // Over two limits, and the one only Java has is said first.
    said: "representations written in a fragment that is spread a hundred times",
    body: {
      query: `{ ${"...F ".repeat(100)}} fragment F on Query { _entities(representations: [${'{__typename:"Badge",code:"B-1"} '.repeat(40)}]) { __typename } }`,
    },
    typescript: [422, `Asks for more than ${MAX_CALLS} reads, counting one for every record`],
    java: [422, "Hands its fields and fragments more than 10000 values and directives in all"],
  },
];

describe.skipIf(!isJoinedBuilt())("where a subgraph on Java parts from one on TypeScript", () => {
  it.each(PARTED)("is known, and why: $said", async ({ body, typescript, java }) => {
    const services = [(await onHono()).service, onJava(await javaJoined()).service];
    const answers = await inTurn(services, (service) => asking(service, {}, body));

    expect(answers.map(({ status }) => status)).toEqual([typescript[0], java[0]]);
    expect(answers[0]?.body).toContain(typescript[1]);
    expect(answers[1]?.body).toContain(java[1]);
  });
});

/** An answer with its errors in an order of their own, as one value. */
const inAnyOrder = (body: string): unknown => {
  const { errors, ...rest } = JSON.parse(body) as Readonly<{ errors?: readonly unknown[] }>;

  return { ...rest, ...(errors === undefined ? {} : { errors: inOrder(errors) }) };
};

// ---- What is refused, and what of it is kept ------------------------------------------

describe.skipIf(!isJoinedBuilt())("a request a subgraph on Java refuses whole", () => {
  it("is on record as a read of each type it named, as whoever asked", async () => {
    const { service, during } = onJava(await javaJoined());
    const keys = await filled(service);
    const caller = { kind: "identified", subject: "bo", roles: ["auditor", "clerk"] };
    const refused = async (body: unknown): Promise<readonly unknown[]> => {
      const { done, entries } = await during(() => asking(service, keys, body));

      expect(done.status).toBe(422);

      return entries.map((entry) => plain(keys, entry));
    };
    const core = { __typename: "Team", id: "<core>" };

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
    expect(await refused(routed("__typename", repeated(MAX_CALLS + 1, core)))).toEqual([
      { resource: "teams", operation: "read", key: "<core>", caller, status: 422 },
    ]);
    expect(
      await refused({
        query: `query ($r: [_Any!]!) { team(id: "x") { id } _entities(representations: $r) { id } }`,
        variables: { r: [core] },
      }),
    ).toEqual([{ resource: "teams", operation: "read", caller, status: 422 }]);

    const [long] = (await refused(
      routed("nothing", [{ __typename: "Badge", code: "B".repeat(MAX_KEY + 100) }]),
    )) as readonly Readonly<{ key: string }>[];

    expect(long?.key).toHaveLength(MAX_KEY + 1);
    expect(await refused(routed("__typename", [{ __typename: "Nobody", id: "1" }]))).toEqual([]);
  });

  it("is told nothing of what it sent, at any length", async () => {
    const service = onJava(await javaJoined()).service;
    const long = "sent".repeat(20_000);
    const answers = await inTurn(
      [
        { __typename: long, id: "1" },
        { __typename: "Badge", [long]: "B-1" },
        { __typename: "Badge", code: [long] },
      ],
      (one) => asking(service, {}, routed("__typename", [one])),
    );

    expect(answers).toHaveLength(3);
    answers.forEach(({ status, body }) => {
      expect(status).toBe(422);
      expect(body).not.toContain("sentsent");
      expect(body.length).toBeLessThan(300);
    });
  });

  it("is sent every shape of the shared list", () => {
    expect(MULTIPLIED).toHaveLength(11);
  });

  // The shapes are the ones the TypeScript and the Rust service are sent, and each
  // says in the list what it multiplies.
  it.each(MULTIPLIED.map((body, at) => [at + 1, body] as const))(
    "is refused at once: shape %i of the shared list",
    async (_at, body) => {
      const service = onJava(await javaJoined()).service;

      await asking(service, {}, body);

      const began = performance.now();
      const { status } = await asking(service, {}, body);
      const took = performance.now() - began;

      expect(status).toBe(422);
      // Generous: what is held is that it is not the seconds it could be.
      expect(took).toBeLessThan(1_000);
    },
  );
});

describe.skipIf(!isJoinedBuilt())(
  "one large value under as many names as a document has room for",
  () => {
    it("is refused at once, and nothing of it is answered", async () => {
      const service = onJava(await javaJoined()).service;
      const create = async (path: string, record: unknown): Promise<string> => {
        const answer = await service.ask(path, {
          method: "POST",
          headers: { ...JSON_TYPE, ...BOTH },
          body: JSON.stringify(record),
        });

        expect(answer.status).toBe(201);

        return ((await answer.json()) as Readonly<{ id: string }>).id;
      };
      const id = await create("/teams", { name: LARGE });
      const ada = await create("/members", { name: "Ada", teamId: id, mentorId: null });
      const shapes = aliased(id, ada);
      const answers = await inTurn<unknown, Said & Readonly<{ took: number }>>(
        shapes,
        async (body) => {
          const began = performance.now();
          const said = await asking(service, {}, body);

          return { ...said, took: performance.now() - began };
        },
      );

      expect(answers.length).toBeGreaterThan(8);
      answers.forEach(({ status, body, took }) => {
        expect(status).toBe(422);
        expect(body).toContain("Gives a field a name it may not have");
        expect(body.length).toBeLessThan(1_000);
        expect(took).toBeLessThan(1_000);
      });

      const { status, body } = await asking(
        service,
        {},
        routed("... on Team { n: name }", [{ __typename: "Team", id }]),
      );

      expect(status).toBe(200);
      expect(JSON.parse(body)).toEqual({ data: { _entities: [{ n: LARGE }] } });
    });

    it("is refused where it is the name that is large, and a page of names is no more than they come to", async () => {
      const service = onJava(await javaJoined()).service;
      const keys = await filled(service);
      const page = (name: string): unknown => ({
        query: `{ ${Array.from({ length: 10 }, (_, at) => `l${at}: badges(limit: 200) { ...P }`).join(" ")} } fragment P on BadgePage { items { ${name}: code } }`,
      });
      const refused = await asking(service, keys, page("n".repeat(7_000)));
      const answered = await asking(service, keys, page("n".repeat(MAX_NAME)));

      expect(refused.status).toBe(422);
      expect(refused.body.length).toBeLessThan(1_000);
      expect(answered.status).toBe(200);
      expect(answered.body.split("n".repeat(MAX_NAME)).length - 1).toBe(30);
    });
  },
);

// ---- The schema, and what composes it ---------------------------------------------------

describe.skipIf(!isJoinedBuilt())("the schema a subgraph on Java answers a gateway", () => {
  it("is the text the TypeScript service answers, to anybody, and is on no record", async () => {
    const { service, during } = onJava(await javaJoined());
    const { done, entries } = await during(() => sdlOf(service));

    expect(done).toBe(schemaText);
    expect(entries).toEqual([]);
  });

  it("composes alone, and every type with a read is an entity of it", async () => {
    const result = composed({ staff: await sdlOf(onJava(await javaJoined()).service) });

    expect(codesOf(result)).toEqual([]);
    expect(
      result.supergraphSdl?.match(/@join__type\(graph: STAFF, key: "[^"]*"\)/g)?.sort(),
    ).toEqual([
      '@join__type(graph: STAFF, key: "code")',
      '@join__type(graph: STAFF, key: "id")',
      '@join__type(graph: STAFF, key: "id")',
      '@join__type(graph: STAFF, key: "number")',
    ]);
    expect(result.publicSdl).toContain("type Team");
    expect(result.publicSdl).not.toMatch(/_service|_entities|_Any|@key/);
  });

  it("composes with the schema of a service on TypeScript, and has both to ask", async () => {
    const result = composed({
      staff: await sdlOf(onJava(await javaJoined()).service),
      talks: await sdlOf(await talks()),
    });

    expect(codesOf(result)).toEqual([]);
    expect(result.publicSdl).toMatch(/^ {2}team\(id: ID!\): Team$/m);
    expect(result.publicSdl).toMatch(/^ {2}thread\(id: ID!\): Thread$/m);
  });
});
