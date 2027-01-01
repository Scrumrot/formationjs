import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { schemaText as guardedText } from "../typescript/graphql/guarded/schema";
import { schemaText as linkedText } from "../typescript/graphql/linked/schema";
import { memoryRepositories, roles as ROLES } from "../typescript/guarded/src/app";
import { askedBy, inTurn, JSON_TYPE, made, named, withPlace, GROUPS } from "./graphql-asking";
import type { Request } from "./graphql-requests";
import { APART, nest } from "./graphql-requests";
import type { Headers } from "./graphql-services";
import {
  AUDITOR,
  CALLERS,
  CLERK,
  NOBODY,
  OUT_OF_REACH,
  SIGNED_IN,
  bare,
  filled,
  put,
  query,
  servedBy,
  settled,
  storages,
} from "./graphql-services";
import { isBuilt } from "./serving";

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
  it("are one text, and say of a record what the linked project's does: a rule is no part of what may be asked", () => {
    const written = readFileSync(
      fileURLToPath(new URL("../guarded/src/guarded/graphql/schema.rs", import.meta.url)),
      "utf8",
    ).replaceAll("\r\n", "\n");

    expect(/r(#+)"([\s\S]*)"\1;/.exec(written)?.[2]).toBe(guardedText);
    // All but the two roots, which have a field for each resource of a project.
    const definitions = linkedText
      .split("\n\n")
      .filter((one) => !/^type (Query|Mutation) /m.test(one));

    expect(definitions.length).toBeGreaterThan(20);
    definitions.forEach((one) => expect(guardedText).toContain(one.trimEnd()));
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
