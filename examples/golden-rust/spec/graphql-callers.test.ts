import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";

import { Hono } from "hono";
import { Client, Pool } from "pg";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";

import { createGraphRoutes } from "../typescript/graphql/guarded/routes";
import { schemaText as guardedText } from "../typescript/graphql/guarded/schema";
import { schemaText as linkedText } from "../typescript/graphql/linked/schema";
import type { AuditEntry, Identify, Repositories } from "../typescript/guarded/src/app";
import {
  createApp,
  memoryRepositories,
  postgresRepositories,
  roles as ROLES,
} from "../typescript/guarded/src/app";
import type { Keys, Said } from "./graphql-asking";
import {
  askedBy,
  GROUPS,
  inTurn,
  JSON_TYPE,
  made,
  named,
  staffed,
  withPlace,
} from "./graphql-asking";
import type { Request } from "./graphql-requests";
import { APART, nest } from "./graphql-requests";
import type { Ask } from "./serving";
import { DATABASE_URL, isBuilt, rustServiceHeard } from "./serving";

// GraphQL on Rust over a project that asks who is calling and keeps its reads:
// the linked project's four resources, with a rule on each (guarded/). Every
// request of the other spec (graphql-requests.ts) is sent here as each kind of
// caller, to the Rust service and to the TypeScript one made from the same
// schemas and rules, and two things are compared: the answer, to the character,
// and what each put on record of it, entry for entry.
//
// The rules, from formation.config.json. A list and a record of one resource
// ask different things, so a rule taken for the other is seen:
//
//   teams    a clerk lists them, an auditor reads one
//   badges   anyone
//   desks    whoever is signed in
//   members  anyone lists them, a clerk or an auditor reads one

type Headers = Readonly<Record<string, string>>;

const as = (subject: string, ...roles: readonly string[]): Headers => ({
  "x-golden-caller": subject,
  "x-golden-roles": roles.join(","),
});

const NOBODY: Headers = {};
const SIGNED_IN = as("sam");
const CLERK = as("cleo", "clerk");
const AUDITOR = as("ada", "auditor");
const BOTH = as("bo", "auditor", "clerk");
/** Whose request neither service can find the sender of: whatever knows its callers is down. */
const OUT_OF_REACH = as("out-of-reach");

const CALLERS: readonly (readonly [string, Headers])[] = [
  ["nobody", NOBODY],
  ["a caller with no role", SIGNED_IN],
  ["a clerk", CLERK],
  ["an auditor", AUDITOR],
  ["a clerk who is an auditor", BOTH],
];

/** The TypeScript half of `ByHeader` in `src/main.rs`. */
const identify: Identify = async (header) => {
  const subject = header("x-golden-caller");

  if (subject === undefined) return { kind: "anonymous" };
  if (subject === "out-of-reach") throw new Error("nobody could be asked");

  return {
    kind: "identified",
    subject,
    roles: (header("x-golden-roles") ?? "").split(",").filter((role) => role !== ""),
  };
};

/** A way to ask with exactly the header lines given, and be told the whole answer. */
type AskInLines = (
  lines: readonly string[],
  body: string,
) => Promise<Readonly<{ status: number; body: string }>>;

/** One of the two services, and what it has put on record so far, an entry each. */
type Service = Readonly<{
  ask: Ask;
  inLines: AskInLines;
  entries: () => Promise<readonly Readonly<Record<string, unknown>>[]>;
}>;

const servedBy = (repositories: Repositories): Service => {
  const entries: AuditEntry[] = [];
  const audit = (entry: AuditEntry): void => {
    entries.push(entry);
  };
  const app = new Hono()
    .route("/graphql", createGraphRoutes(repositories, identify, audit))
    .route("/", createApp(repositories, undefined, identify, audit));

  return {
    ask: async (path, init) => app.request(path, init),
    inLines: async (lines, body) => {
      const answer = await app.request(
        "/graphql",
        { method: "POST", body },
        { incoming: { rawHeaders: lines } },
      );

      return { status: answer.status, body: await answer.text() };
    },
    entries: async () => entries.slice(),
  };
};

const MIGRATION = fileURLToPath(
  new URL("../guarded/migrations/0001_create_tables.sql", import.meta.url),
);

/** The TypeScript service over PostgreSQL, in a schema of its own that goes when the case does. */
const inTheirPostgres = async (url: string): Promise<Service> => {
  const schema = `golden_rust_callers_${process.pid}_${Date.now()}`;
  const client = new Client({ connectionString: url });
  const pool = new Pool({ connectionString: url, max: 4, options: `-c search_path=${schema}` });

  await client.connect();
  await client.query(`create schema "${schema}"`);
  onTestFinished(async () => {
    await pool.end();
    await client.query(`drop schema if exists "${schema}" cascade`);
    await client.end();
  });
  await pool.query(readFileSync(MIGRATION, "utf8"));

  return servedBy(postgresRepositories(pool));
};

const inRust = async (environment: Readonly<Record<string, string>> = {}): Promise<Service> => {
  const { ask, printed } = await rustServiceHeard({
    GOLDEN_APP: "graphql-guarded",
    ...environment,
  });
  const recorded = (): readonly Readonly<Record<string, unknown>>[] =>
    printed()
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Readonly<Record<string, unknown>>);

  return {
    ask,
    inLines: async (lines, body) => {
      const { port } = new URL((await ask("/badges")).url);

      return new Promise((resolve, reject) => {
        const sent = httpRequest(
          {
            port,
            host: "127.0.0.1",
            path: "/graphql",
            method: "POST",
            headers: [...lines, "host", "127.0.0.1", "content-length", String(body.length)],
          },
          (answer) => {
            answer.setEncoding("utf8");
            void answer
              .toArray()
              .then((parts) =>
                resolve({ status: answer.statusCode ?? 0, body: parts.map(String).join("") }),
              );
          },
        );

        sent.once("error", reject);
        sent.end(body);
      });
    },
    // The service writes its entries as lines of its output, in order. So all
    // that went before are here once one that is asked for now is.
    entries: async () => {
      const last = (await ask("/badges/the-last-one")).headers.get("x-request-id");

      return vi.waitFor(
        () => {
          const all = recorded();
          const at = all.findIndex(({ request }) => request === last);

          expect(at).toBeGreaterThan(-1);

          return all.slice(0, at);
        },
        { timeout: 20_000, interval: 5 },
      );
    },
  };
};

const schemas: string[] = [];

/** Both services over one kind of storage, each with nothing in it. */
type Both = readonly [name: string, () => Promise<readonly [typescript: Service, rust: Service]>];

const overPostgres = (url: string): Both => [
  "in Postgres",
  async () => {
    const schema = `golden_rust_callers_${process.pid}_rust_${schemas.length + 1}`;

    schemas.push(schema);

    return [
      await inTheirPostgres(url),
      await inRust({ GOLDEN_DATABASE_URL: url, GOLDEN_SCHEMA: schema }),
    ];
  },
];

const storages: readonly Both[] = [
  ["in memory", async () => [servedBy(memoryRepositories()), await inRust()]],
  ...(DATABASE_URL === undefined ? [] : [overPostgres(DATABASE_URL)]),
];

afterAll(async () => {
  if (DATABASE_URL === undefined) return;

  const client = new Client({ connectionString: DATABASE_URL });

  await client.connect();
  await inTurn(schemas, (schema) => client.query(`drop schema if exists "${schema}" cascade`));
  await client.end();
});

/** The records the requests read, made by somebody who may. */
const filled = (ask: Ask): Promise<Keys> =>
  staffed((path, init) =>
    ask(path, { ...init, headers: { ...(init?.headers as Headers | undefined), ...BOTH } }),
  );

const query = (document: string, variables?: unknown): string =>
  JSON.stringify({ query: document, ...(variables === undefined ? {} : { variables }) });

/**
 * An entry as it was written, in the order its parts were, with nothing of when
 * or of which request, and nothing of where the connection came from: the
 * TypeScript service is asked in process here, where there is none.
 */
const bare = (keys: Keys, entry: Readonly<Record<string, unknown>>): string =>
  named(
    keys,
    JSON.stringify(
      Object.fromEntries(
        Object.entries(entry).filter(([name]) => !["log", "at", "request", "peer"].includes(name)),
      ),
    ),
  );

/**
 * What each request was answered, and what went on record of it: the entries
 * that name the id its answer says it had. In the order of their text and not of
 * their writing, since the TypeScript service reads the records of a page side
 * by side, and which is done first is the storage's to say.
 */
const put = async (service: Service, keys: Keys, requests: readonly string[], headers: Headers) => {
  const answers = await inTurn(requests, (body) =>
    askedBy(service.ask, keys, body, { ...JSON_TYPE, ...headers }),
  );
  const entries = await service.entries();
  // Once over the entries, of which there are tens of thousands.
  const byRequest = new Map<unknown, readonly string[]>(
    answers.map(({ request }) => [request, []]),
  );

  entries.forEach((entry) => {
    const so = byRequest.get(entry["request"]);

    if (so !== undefined) byRequest.set(entry["request"], so.concat(bare(keys, entry)));
  });

  return answers.map(({ said, request }) => ({
    said,
    request,
    entries: [...(byRequest.get(request) ?? [])].sort(),
  }));
};

/**
 * An answer with its errors in the order of where they are, for two answers to be
 * compared by what they say and not by which was said first. Where a query is
 * refused several things, `graphql` lists them as each is settled, which is as
 * the storage of each field answers, and so not one order for one query. The
 * Rust service asks one thing after another and lists them as the query has
 * them: that is asked for below, of a mixed query.
 */
const settled = (said: Said): Said => {
  if (!said.body.startsWith('{"data"')) return said;

  const { data, errors } = JSON.parse(said.body) as Readonly<{
    data: unknown;
    errors?: readonly Readonly<{ path: unknown }>[];
  }>;

  if (errors === undefined || errors.length < 2) return said;

  const at = (error: Readonly<{ path: unknown }>): string => JSON.stringify(error.path);

  return {
    ...said,
    body: JSON.stringify({
      data,
      errors: [...errors].sort((a, b) => (at(a) < at(b) ? -1 : 1)),
    }),
  };
};

// What there is to ask of the record itself: how a request that is refused is
// written down, and which key it is written down with.
const LONG = "k".repeat(20_000);
const RECORDED: readonly Request[] = (
  [
    // Refused for a field the schema does not have, for a limit, for a variable.
    [422, `{ teams { total } team(id: "<core>") { nobody } }`],
    [422, `{ badge(id: "B-1") { nobody } }`],
    [422, `{ badges { nobody } desks { total } }`],
    [422, `{ ${Array.from({ length: 11 }, (_, at) => `l${at}: teams { total }`).join(" ")} }`],
    // Of somebody asked for only after the count of what it comes to has stopped.
    [422, `{ badges(limit: 200) { items { ${"code ".repeat(50)} } } teams { total } }`],
    [422, `{ team(id: "<core>") { id } ${"x: nothing ".repeat(20)} }`, undefined, [1, 62]],
    [422, `query ($i: ID!) { team(id: $i) { id } }`],
    [422, `query ($i: ID!) { team(id: $i) { nobody } }`, { i: "<core>" }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: 7 }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: 7.5 }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: -0 }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: 1e21 }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: [7] }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: true }],
    [422, `query ($i: ID!) { desk(id: $i) { nobody } }`, { i: null }],
    [422, `query ($i: ID! = "7") { desk(id: $i) { nobody } }`],
    [422, `query ($i: ID!) { badge(id: $i) { nobody } }`, { i: LONG }],
    [422, `query ($i: ID!) { badge(id: $i) { nobody } }`, { i: `${LONG}\u{1f600}` }],
    [422, `{ desk(id: 7) { nobody } }`],
    [422, `{ desk(id: 7.0) { nobody } }`],
    [422, `{ desk(id: seven) { nobody } }`],
    [422, `{ desk(id: ["7"]) { nobody } }`],
    [422, `{ desk(number: 7) { nobody } }`],
    [422, `{ desk { number } }`],
    [422, `{ badge(id: "a\\u002fb\\n\\"c\\"") { nobody } }`],
    [422, `{ badge(id: """\n   block\n     text\n   """) { nobody } }`],
    // One record named twice is named, and two are none.
    [422, `{ a: badge(id: "B-1") { nobody } b: badge(id: "B-1") { code } }`],
    [422, `{ a: badge(id: "B-1") { nobody } b: badge(id: "B-2") { code } }`],
    [422, `{ a: badge(id: "B-1") { nobody } b: badge { code } }`],
    // In fragments, however they are spread, and as deep as they are looked for.
    [422, `{ ...F ...F } fragment F on Query { team(id: "<core>") { nobody } badges { total } }`],
    [422, `{ ...F } fragment F on Query { teams { nobody } ...F }`, undefined, [1, 10]],
    [422, `{ ... on Query { ... { desk(id: 7) { nobody } } } }`],
    [422, `{ badge(id: "B-1") { nobody } ${nest(12, "... { ", " }", "teams { total }")} }`],
    [422, `{ badge(id: "B-1") { nobody } ${nest(13, "... { ", " }", "teams { total }")} }`],
    [422, `{ badge(id: "B-1") { nobody } ...Nowhere }`],
    [422, `{ badge(id: "B-1") { nobody } ... on Member { teams { total } } }`],
    [422, `{ badge(id: "B-1") { nobody } nothing __typename __schema { description } }`],
    [200, `{ badge(id: "B-1") { code } teams @skip(if: true) { total } }`],
    [422, `{ badge(id: "B-1") { nobody } teams @skip(if: true) { total } }`],
    // Two operations, of which one is run and the other is nobody's.
    [422, `query A { badge(id: "B-1") { nobody } } query B { teams { total } }`],
    // Read: by its key, once however often it is pointed at, and a page once
    // for every field that asks for it.
    [200, `{ a: badge(id: "B-1") { code } b: badge(id: "B-1") { colour } }`],
    [200, `{ a: badges { total } b: badges { total } c: badges(limit: 1) { total } }`],
    [200, `{ a: teams { total } b: teams { total } }`],
    [200, `{ badges { total } badges { items { code } } }`],
    [200, `query ($i: ID!) { badge(id: $i) { code } }`, { i: LONG }],
    [200, `{ desk(id: "seven") { number } team(id: "nothing") { id } }`],
    // A filter that is refused, and what is said of it to whoever may list.
    [200, `{ teams(filter: { name: {} }) { total } }`],
    [200, `{ teams(filter: { name: {} }, limit: 3) { total } badges { total } }`],
    [200, `{ desks(filter: { number: {}, floor: {} }) { total } }`],
    [200, `{ members(filter: { teamId: { is: "nothing" } }) { total } }`],
    [200, `{ desks(limit: 0) { total } }`],
    [200, `{ desks(after: "nothing") { total } }`],
  ] satisfies readonly (readonly [
    due: number,
    document: string,
    variables?: unknown,
    at?: readonly [line: number, column: number],
  ])[]
).map(([due, document, variables, at]) => ({
  said: `${document.slice(0, 160)} ${JSON.stringify(variables ?? null).slice(0, 60)}`,
  body: query(document, variables),
  due,
  // Said of another place by the Rust library: see `placed` in `graphql-requests.ts`.
  ...(at === undefined ? {} : { at }),
}));

/** What a caller may read of some of it, and may not of the rest. */
const MIXED: readonly Request[] = [
  `{ team(id: "<core>") { name } teams { total } badge(id: "B-1") { colour } badges { total } desk(id: 7) { floor } desks { total } member(id: "<ada>") { name } members { total } }`,
  // A list that is open, over records that are not.
  `{ members(sort: { by: name }, limit: 20) { items { name team { name } badgeCodeRecord { colour } deskNumberRecord { floor } mentor { name team { name } mentor { name deskNumberRecord { floor } } } } total } }`,
  `{ member(id: "<cyd>") { name team { name } mentor { name badgeCodeRecord { code } mentor { name team { id } deskNumberRecord { number } } } } }`,
  // Of a caller who may not read them: a record there is, and one there is not.
  `{ here: team(id: "<core>") { name } gone: team(id: "00000000-0000-4000-8000-000000000001") { name } }`,
  `{ here: member(id: "<ada>") { name } gone: member(id: "00000000-0000-4000-8000-000000000001") { name } }`,
  `{ here: desk(id: 7) { floor } gone: desk(id: 8) { floor } }`,
  // The one refused first in the query is not the first that is asked.
  `{ badges { items { code } } a: team(id: "<core>") { name } b: desk(id: 7) { floor } }`,
  `query ($n: Boolean!) { teams @include(if: $n) { total } badge(id: "B-1") { code } }`,
].map((document) => ({
  said: document,
  body: query(document, document.startsWith("query") ? { n: true } : undefined),
  due: 200,
}));

const EVERY: readonly (readonly [string, readonly Request[]])[] = [
  ...GROUPS,
  ["what is on record of a request", RECORDED],
  ["a query that mixes what a caller may read with what they may not", MIXED],
];

describe("the two schemas", () => {
  it("are one text, and it is the linked project's: a rule is no part of what may be asked", () => {
    const written = readFileSync(
      fileURLToPath(new URL("../guarded/src/guarded/graphql/schema.rs", import.meta.url)),
      "utf8",
    ).replaceAll("\r\n", "\n");

    expect(/r(#+)"([\s\S]*)"\1;/.exec(written)?.[2]).toBe(guardedText);
    expect(guardedText).toBe(linkedText);
    expect(ROLES).toEqual(["auditor", "clerk"]);
  });
});

describe.skipIf(!isBuilt()).each(storages)("GraphQL on Rust, for callers, %s", (_, both) => {
  it.each(CALLERS)(
    "answers and puts on record as the TypeScript service does, for %s",
    async (_name, headers) => {
      const services = await both();
      const [ts = [], rust = []] = await inTurn(services, async (service) => {
        const keys = await filled(service.ask);

        return inTurn(EVERY, async ([group, requests]) => ({
          group,
          answers: await put(
            service,
            keys,
            requests.map(({ body }) => body),
            headers,
          ),
        }));
      });

      EVERY.forEach(([group, requests], at) => {
        const [theirs = [], ours = []] = [ts[at]?.answers, rust[at]?.answers];

        expect(requests.length).toBeGreaterThan(5);
        // What each is due, so that two services that are wrong alike are seen.
        expect(theirs.map(({ said }, one) => [requests[one]?.said, said.status])).toEqual(
          requests.map(({ said, due }) => [said, due]),
        );
        expect(
          requests.map(({ said: what }, one) => ({
            group,
            what,
            said: ours[one] && settled(ours[one].said),
            entries: ours[one]?.entries,
          })),
        ).toEqual(
          requests.map((request, one) => ({
            group,
            what: request.said,
            said: theirs[one] && settled(withPlace(theirs[one].said, request)),
            entries: theirs[one]?.entries,
          })),
        );
        // And there was something on record to compare.
        if (!["a body that is no request", "text that is no document"].includes(group))
          expect(ours.flatMap(({ entries }) => entries).length).toBeGreaterThan(9);
      });

      // Every answer names its request, and no two are one.
      const ids = rust.flatMap(({ answers }) => answers.map(({ request }) => request));

      expect(ids.every((id) => /^[0-9a-f-]{36}$/.test(id ?? ""))).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
    },
    240_000,
  );

  it("holds each field to the rule of its own handler, as the route does", async () => {
    // Written out, for the two services not to be wrong alike.
    const DUE: Readonly<Record<string, readonly number[]>> = {
      teams: [401, 403, 200, 403, 200],
      team: [401, 403, 403, 200, 200],
      badges: [200, 200, 200, 200, 200],
      badge: [200, 200, 200, 200, 200],
      desks: [401, 200, 200, 200, 200],
      desk: [401, 200, 200, 200, 200],
      members: [200, 200, 200, 200, 200],
      member: [401, 403, 200, 200, 200],
    };
    const [, { ask, entries }] = await both();
    const keys = await filled(ask);
    const asks: Readonly<Record<string, readonly [field: string, path: string]>> = {
      teams: [`teams { total }`, "/teams"],
      team: [`team(id: "<core>") { name }`, `/teams/${keys["<core>"]}`],
      badges: [`badges { total }`, "/badges"],
      badge: [`badge(id: "B-1") { code }`, "/badges/B-1"],
      desks: [`desks { total }`, "/desks"],
      desk: [`desk(id: 7) { floor }`, "/desks/7"],
      members: [`members { total }`, "/members"],
      member: [`member(id: "<ada>") { name }`, `/members/${keys["<ada>"]}`],
    };

    expect(Object.keys(asks)).toEqual(Object.keys(DUE));

    const told = await inTurn(Object.entries(asks), async ([name, [field, path]]) => {
      const statuses = await inTurn(CALLERS, async ([, headers]) => {
        const routed = await ask(path, { headers });
        const { said, request } = await askedBy(ask, keys, query(`{ ${field} }`), {
          ...JSON_TYPE,
          ...headers,
        });
        const body = JSON.parse(said.body) as Readonly<{
          data: Readonly<Record<string, unknown>>;
          errors?: readonly Readonly<{ path: unknown; extensions: unknown }>[];
        }>;

        expect(said.status).toBe(200);
        expect(said.challenge).toBe(routed.headers.get("www-authenticate"));
        // The refusal of the route itself, with nothing in its place.
        if (routed.status === 200) {
          expect(body.errors).toBeUndefined();
          expect(body.data[name]).not.toBeNull();
        } else {
          expect(body.data).toEqual({ [name]: null });
          expect(body.errors?.map((error) => [error.path, error.extensions])).toEqual([
            [[name], await routed.json()],
          ]);
        }

        // One entry of each, and the same but for the request it names.
        const written = (await entries()).filter((entry) =>
          [request, routed.headers.get("x-request-id")].includes(String(entry["request"])),
        );
        const [route, graph] = written.map((entry) => bare(keys, entry));

        expect(written.map(({ peer }) => peer)).toEqual(["127.0.0.1", "127.0.0.1"]);
        expect(route).toContain(`"status":${routed.status}`);
        expect(graph).toBe(route);

        return routed.status;
      });

      return [name, statuses] as const;
    });

    expect(Object.fromEntries(told)).toEqual(DUE);
  });

  it("tells a caller who may not read a record nothing of whether there is one", async () => {
    const services = await both();
    const none = "00000000-0000-4000-8000-000000000001";
    const documents = (key: string): readonly string[] => [
      `{ x: team(id: "${key}") { name } }`,
      `query ($n: Int) { x: team(id: "${key}") { name } teams(limit: $n) { total } }`,
    ];

    await inTurn(services, async (service) => {
      const keys = await filled(service.ask);
      const told = (key: string, headers: Headers) =>
        put(
          service,
          keys,
          documents(key).map((document) => query(document)),
          headers,
        );

      await inTurn([NOBODY, SIGNED_IN, CLERK], async (headers) => {
        const [here, gone] = [await told("<core>", headers), await told(none, headers)];

        expect(here.map(({ said }) => said)).toEqual(gone.map(({ said }) => said));
        expect(here[0]?.said.body).toMatch(/"data":\{"x":null\},"errors":\[/);
        // On record as the key that was asked for, and otherwise alike.
        expect(here.map(({ entries }) => entries.join().replaceAll("<core>", none))).toEqual(
          gone.map(({ entries }) => entries.join()),
        );
      });
      // Whoever may read is told, and that is what the others are not.
      expect((await told("<core>", AUDITOR))[0]?.said.body).toContain(`{"x":{"name":`);
      expect((await told(none, AUDITOR))[0]?.said.body).toBe(`{"data":{"x":null}}`);
    });
  });

  it("answers a mixed query field by field, and says what to come back with", async () => {
    const [, service] = await both();
    const keys = await filled(service.ask);
    const document = query(
      `{ badge(id: "B-1") { colour } teams { total } team(id: "<core>") { id } member(id: "<bob>") { name team { id } mentor { name } } }`,
    );
    const [[clerk], [nobody]] = [
      await put(service, keys, [document], CLERK),
      await put(service, keys, [document], NOBODY),
    ];
    const caller = `"caller":{"kind":"identified","subject":"cleo","roles":["clerk"]}`;

    expect(JSON.parse(clerk?.said.body ?? "")).toMatchObject({
      data: {
        badge: { colour: "red" },
        teams: { total: 1 },
        team: null,
        member: { name: "Bob", team: null, mentor: { name: "Ada" } },
      },
      errors: [
        { path: ["team"], extensions: { error: "forbidden" } },
        { path: ["member", "team"], extensions: { error: "forbidden" } },
      ],
    });
    expect(clerk?.said.challenge).toBeNull();
    // The team is refused once, for the two fields that ask for it.
    expect(clerk?.entries).toEqual(
      [
        `{"resource":"badges","operation":"read","key":"B-1","status":200}`,
        `{"resource":"teams","operation":"list",${caller},"status":200,"returned":1}`,
        `{"resource":"teams","operation":"read","key":"<core>",${caller},"status":403}`,
        `{"resource":"members","operation":"read","key":"<bob>",${caller},"status":200}`,
        `{"resource":"members","operation":"read","key":"<ada>",${caller},"status":200}`,
      ].sort(),
    );
    expect(JSON.parse(nobody?.said.body ?? "")).toMatchObject({
      data: { badge: { colour: "red" }, teams: null, team: null, member: null },
    });
    expect(nobody?.said.challenge).toBe("Bearer");
    expect(nobody?.said.cache).toBe("no-store");
  });

  it("puts a request that is refused on record as a refusal of what it asked for", async () => {
    const [, service] = await both();
    const keys = await filled(service.ask);
    const [open, mixed, unread, twice] = await put(
      service,
      keys,
      [
        query(`{ badge(id: "B-1") { nobody } }`),
        query(`{ a: teams { nobody } b: teams { total } badges { total } desk(id: 7) { floor } }`),
        query(`{ teams { total }`),
        `[{"query":"{ teams { total } }"}]`,
      ],
      CLERK,
    );
    const caller = `"caller":{"kind":"identified","subject":"cleo","roles":["clerk"]}`;

    expect([open, mixed, unread, twice].map((one) => one?.said.status)).toEqual([
      422, 422, 400, 422,
    ]);
    expect(open?.entries).toEqual([
      `{"resource":"badges","operation":"read","key":"B-1","status":422}`,
    ]);
    expect(mixed?.entries).toEqual([
      `{"resource":"badges","operation":"list","status":422}`,
      `{"resource":"desks","operation":"read","key":"7",${caller},"status":422}`,
      `{"resource":"teams","operation":"list",${caller},"status":422}`,
    ]);
    // What was never known to ask for anything is on record as nothing.
    expect([unread?.entries, twice?.entries]).toEqual([[], []]);
  });

  it("fails before anything is read where who is asking could not be found out, and says so on record", async () => {
    const services = await both();
    const documents = [
      query(`{ badge(id: "B-1") { code } team(id: "<core>") { id } teams { total } }`),
      // Refused, were it known who asked. The failure comes first.
      query(`{ desks { nobody } }`),
      // Of a member that anyone may list, whose team asks.
      query(`{ members { items { team { id } } } }`),
      // Nobody is asked of these.
      query(`{ badge(id: "B-1") { code } }`),
      query(`{ members { total } }`),
      query(`{ badge(id: "B-1") { nobody } }`),
      query(`{ teams { total }`),
    ];
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [ts = [], rust = []] = await inTurn(services, async (service) => {
      const keys = await filled(service.ask);
      const answers = await put(service, keys, documents, OUT_OF_REACH);
      const routed = await service.ask("/teams", { headers: OUT_OF_REACH });
      const text = await routed.text();

      expect(routed.status).toBe(500);
      // As a route of the same service says it, which is not one text for both.
      answers
        .filter(({ said }) => said.status === 500)
        .forEach(({ said }) => expect(said.body).toBe(text));

      return answers.map(({ said, entries }) => ({ status: said.status, entries }));
    });

    written.mockRestore();
    expect(rust.map(({ status }) => status)).toEqual([500, 500, 500, 200, 500, 422, 400]);
    expect(rust[0]?.entries).toEqual([
      `{"resource":"badges","operation":"read","key":"B-1","status":500}`,
      `{"resource":"teams","operation":"list","status":500}`,
      `{"resource":"teams","operation":"read","key":"<core>","status":500}`,
    ]);
    expect(rust).toEqual(ts);
  });

  it("takes a header that says who is calling, sent twice, for one that was not sent", async () => {
    const services = await both();
    const lines: readonly (readonly string[])[] = [
      ["x-golden-caller", "ada", "x-golden-roles", "auditor"],
      ["x-golden-caller", "ada", "X-Golden-Caller", "ada", "x-golden-roles", "auditor"],
      ["x-golden-caller", "ada", "x-golden-roles", "auditor", "x-golden-roles", "auditor"],
    ];
    const [ts, rust] = await inTurn(services, async (service) => {
      const keys = await filled(service.ask);

      return inTurn(lines, async (some) => {
        const { status, body } = await service.inLines(
          ["content-type", "application/json", ...some],
          query(`{ team(id: "${keys["<core>"]}") { id } }`),
        );

        return { status, body: named(keys, body) };
      });
    });

    expect(rust?.map(({ body }) => /"error":"(\w+)"/.exec(body)?.[1] ?? body)).toEqual([
      `{"data":{"team":{"id":"<core>"}}}`,
      "unauthenticated",
      "forbidden",
    ]);
    expect(rust).toEqual(ts);
  });

  it("parts from the TypeScript service where the other spec says a library makes it, and on record as each answered", async () => {
    const services = await both();
    const [ts = [], rust = []] = await inTurn(services, async (service) =>
      put(
        service,
        await filled(service.ask),
        APART.map(({ body }) => body),
        AUDITOR,
      ),
    );

    expect(APART.map(({ said }, at) => [said, ts[at]?.said.status, rust[at]?.said.status])).toEqual(
      APART.map((one) => [one.said, one.typescript, one.rust]),
    );
    // A 400 is of a request that never came to ask for anything, and has no
    // entry. Any other says what it asked for, and what that was answered.
    rust.forEach(({ said, entries }) => {
      entries.forEach((entry) =>
        expect(entry).toContain(`"status":${said.status === 400 ? "none" : said.status}`),
      );
    });
    expect(
      APART.filter((_one, at) => rust[at]?.said.status !== 400 && rust[at]?.entries.length === 0)
        .map(({ said }) => said)
        .sort(),
    ).toEqual([
      "150 fragments in a chain",
      "__typename 725 times over",
      "a schema with nothing in it",
      "a schema's root with no type",
      "a selection 150 deep in an operation that is not the one run",
      "another name below Query in an operation that is not the one run",
    ]);
  });

  it("names the request in every answer, whatever it is, and nothing of it is kept by a cache", async () => {
    const [, { ask }] = await both();
    const answers = await inTurn(
      [
        { headers: JSON_TYPE, body: query("{ __typename }") },
        { headers: JSON_TYPE, body: "{" },
        { headers: { "content-type": "text/plain" }, body: query("{ __typename }") },
        { headers: { ...JSON_TYPE, ...OUT_OF_REACH }, body: query("{ teams { total } }") },
      ],
      (init) => ask("/graphql", { method: "POST", ...init }),
    );

    expect(answers.map(({ status }) => status)).toEqual([200, 400, 415, 500]);
    answers.forEach(({ headers }) => {
      expect(headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
      expect(headers.get("cache-control")).toBe("no-store");
    });
  });
});

describe("the records these requests read", () => {
  it("are not made by nobody", async () => {
    await expect(
      made(servedBy(memoryRepositories()).ask, "/teams", { name: "Core" }),
    ).rejects.toThrow(/401/);
  });
});
