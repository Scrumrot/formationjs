import { afterEach, describe, expect, it, vi } from "vitest";

import type { Keys, Said } from "./graphql-asking";
import { askedBy, GROUPS, inTurn, JSON_TYPE } from "./graphql-asking";
import type { Both, Headers, Service } from "./graphql-services";
import {
  bare,
  BOTH,
  CALLERS,
  filled,
  OUT_OF_REACH,
  query,
  settled,
  SIGNED_IN,
} from "./graphql-services";
import type { Write } from "./graphql-write-requests";
import { ETAGS, WRITES } from "./graphql-write-requests";

// What a mutation does over GraphQL, held to the TypeScript service made from
// the same schemas and rules. Each request is sent to both, as each kind of
// caller, and four things are compared after every one of them: the answer, to
// the character, every record that is stored, read back over the routes, whether
// that is another thing than before, and what went on record. The service is the
// Rust one for graphql-writes.test.ts here, and the Java one for that of
// examples/golden-java.
//
// The rules of the guarded project that a write is held to, which are never the
// rule its resource is read by:
//
//   teams     whoever is signed in
//   badges    anyone
//   desks     whoever is signed in
//   members   whoever is signed in
//   orders    a clerk creates, whoever is signed in changes, an auditor deletes
//   products  a clerk
//   oddities  anyone

const SLUGS = ["teams", "badges", "desks", "members", "orders", "products", "oddities"] as const;

/** The keys a service minted, by a name both services' are known by. */
const nameable = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * What the two services cannot say alike, said alike: a version, which is each
 * one's own tag, a moment one stamped, and a key one minted, which is known by
 * the name the spec gave it and is otherwise only a key.
 */
const alike = (keys: Keys, text: string): string => {
  const names = new Map(Object.entries(keys).map(([name, key]) => [key, name]));

  return text
    .replace(/"etag":"\\"[0-9a-f]+\\""/g, `"etag":"<version>"`)
    .replace(
      /"(createdAt|updatedAt|createdOn|modifiedAt)":"[^"]+"/g,
      (_, name: string) => `"${name}":"<stamped>"`,
    )
    .replace(nameable, (key) => names.get(key) ?? (key.startsWith("00000000") ? key : "<minted>"));
};

/** A value with its fields in order of their names: the two services' routes write them in another. */
const inOrder = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(inOrder)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([name, held]) => [name, inOrder(held)]),
        )
      : value;

/** Every record there is, each as its list has it, by whoever may read them all. */
const stored = async (service: Service, keys: Keys): Promise<readonly string[]> =>
  (
    await inTurn(SLUGS, async (slug) => {
      const answer = await service.ask(`/${slug}?limit=200`, { headers: BOTH });
      const { items, total } = (await answer.json()) as Readonly<{
        items: readonly unknown[];
        total: number;
      }>;

      // All of them, or a record written would not be seen.
      expect([slug, answer.status, items.length]).toEqual([slug, 200, total]);

      return items.map((item) => `${slug} ${alike(keys, JSON.stringify(inOrder(item)))}`).sort();
    })
  ).flat();

/** A body with each version it names put in: a text inside a text of JSON. */
const versioned = async (service: Service, keys: Keys, body: string): Promise<string> => {
  const [placeholder, path] = /<etag:([^>]+(?:<[^>]+>)?)>/.exec(body) ?? [];

  if (placeholder === undefined || path === undefined) return body;

  const at = Object.entries(keys).reduce((so, [name, key]) => so.replaceAll(name, key), path);
  const etag = (await service.ask(at, { headers: BOTH })).headers.get("etag");

  expect([path, etag]).toEqual([path, expect.stringMatching(/^"[0-9a-f]+"$/)]);

  return versioned(service, keys, body.replaceAll(placeholder, JSON.stringify(etag).slice(1, -1)));
};

type Done = Readonly<{
  said: Said;
  /** What is stored after it. */
  stored: readonly string[];
  changed: boolean;
  entries: readonly string[];
}>;

/** Each request in turn, and what came of it. */
const done = async (
  service: Service,
  keys: Keys,
  requests: readonly string[],
  headers: Headers,
): Promise<readonly Done[]> => {
  const first = await stored(service, keys);
  const answers = await requests.reduce<
    Promise<readonly (Omit<Done, "entries"> & Readonly<{ request: string | null }>)[]>
  >(async (before, body) => {
    const so = await before;
    const { said, request } = await askedBy(
      service.ask,
      keys,
      await versioned(service, keys, body),
      { ...JSON_TYPE, ...headers },
    );
    const now = await stored(service, keys);

    return [
      ...so,
      {
        said: { ...said, body: alike(keys, said.body) },
        request,
        stored: now,
        changed: JSON.stringify(now) !== JSON.stringify(so.at(-1)?.stored ?? first),
      },
    ];
  }, Promise.resolve([]));
  const byRequest = new Map<unknown, readonly string[]>(
    answers.map(({ request }) => [request, []]),
  );

  (await service.entries()).forEach((entry) => {
    const so = byRequest.get(entry["request"]);

    if (so !== undefined)
      byRequest.set(entry["request"], so.concat(alike(keys, bare(keys, entry))));
  });

  return answers.map(({ said, request, stored: after, changed }) => ({
    said,
    stored: after,
    changed,
    entries: byRequest.get(request) ?? [],
  }));
};

const PRODUCT = { sku: "HERE-1", name: "Here", price: 1, status: "live", tags: [] };

/** The records the requests are over: those every spec has, and a product. */
const begun = async (service: Service): Promise<Keys> => {
  const keys = await filled(service.ask);
  const answer = await service.ask("/products", {
    method: "POST",
    headers: { ...JSON_TYPE, ...BOTH },
    body: JSON.stringify(PRODUCT),
  });

  expect(answer.status).toBe(201);

  return keys;
};

const parsed = (text: string): Readonly<Record<string, unknown>> | undefined => {
  try {
    const value = JSON.parse(text) as unknown;

    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The reads of a record's own fields in the order of their text, where they are
 * read side by side: the TypeScript service asks for all that one record points
 * at together, and over PostgreSQL which is done first is the database's to say.
 * What was written, and what was read between two writes, stays where it was.
 */
const settledReads = (entries: readonly string[]): readonly string[] =>
  entries
    .reduce<readonly (readonly string[])[]>((runs, entry) => {
      const last = runs.at(-1);

      return entry.includes('"operation":"read"') && last?.[0]?.includes('"operation":"read"')
        ? [...runs.slice(0, -1), [...last, entry]]
        : [...runs, [entry]];
    }, [])
    .flatMap((run) => [...run].sort());

const LOCATIONS = /"locations":\[[^\]]*\],?/g;

/** What a request that no library reads alike is answered, and whether it stored anything. */
export type Parted = readonly [status: number, changed: boolean];

/** What of a language the cases need to know: which service is asked, and where its library parts. */
export type Language = Readonly<{
  name: string;
  isBuilt: boolean;
  storages: readonly Both[];
  /** A number past the largest there is, in the input of a write. */
  ofNoNumber: Parted;
  /** Another name for a field below a write, in an operation that is not the one run. */
  ofANameBeside: Parted;
}>;

/** Every case, for one language's service. */
export const casesOfWrites = ({
  name: language,
  isBuilt,
  storages,
  ofNoNumber,
  ofANameBeside,
}: Language): void => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe.skipIf(!isBuilt).each(storages)(
    `a mutation over GraphQL on ${language}, %s`,
    (storage, both) => {
      it.each(CALLERS)(
        "answers, stores and puts on record what the TypeScript service does, for %s",
        async (_name, headers) => {
          const every: readonly Write[] = WRITES.flatMap(([, writes]) => writes);
          const [ts = [], other = []] = await inTurn(await both(), async (service) =>
            done(
              service,
              await begun(service),
              every.map(({ body }) => body),
              headers,
            ),
          );

          WRITES.forEach(([, some]) => expect(some.length).toBeGreaterThan(5));
          // The place in a document that does not fit is the library's to say, and
          // the other spec holds the two to where. Of one that is run it is said alike.
          const placeless = (one: Done): Done =>
            one.said.status === 200
              ? one
              : { ...one, said: { ...one.said, body: one.said.body.replace(LOCATIONS, "") } };

          expect(ts.map(({ said }, at) => [every[at]?.said, said.status])).toEqual(
            every.map(({ said, due }) => [said, due]),
          );
          // Only what differs, so that a run that fails says that and not all of it.
          expect(
            every.flatMap((one, at) => {
              const [theirs, ours] = [placeless(ts[at] as Done), placeless(other[at] as Done)].map(
                (one) => ({
                  ...one,
                  said: storage === "in memory" ? one.said : settled(one.said),
                  entries: storage === "in memory" ? one.entries : settledReads(one.entries),
                }),
              );

              return JSON.stringify(theirs) === JSON.stringify(ours)
                ? []
                : [{ asked: one.said, theirs, ours }];
            }),
          ).toEqual([]);
          // Whether it was stored is written beside each, of whoever may write all.
          if (headers === BOTH)
            expect(other.map(({ changed }, at) => [every[at]?.said, changed])).toEqual(
              every.map(({ said, changes }) => [said, changes]),
            );
          // Each reason a write is refused for is among them, as somebody who may write.
          if (headers === BOTH)
            ["conflict", "referenced", "changed", "invalid", "too_large"].forEach((error) =>
              expect([
                error,
                other.some(({ said }) => said.body.includes(`"error":"${error}"`)),
              ]).toEqual([error, true]),
            );
          every.forEach((one, at) => {
            const { changed, entries } = other[at] as Done;

            // A request refused whole wrote nothing, whoever sent it, and no write
            // that was made is on record nowhere.
            if (one.due !== 200) expect([one.said, changed]).toEqual([one.said, false]);
            if (changed) expect([one.said, entries.length > 0]).toEqual([one.said, true]);
          });
          expect(other.filter(({ changed }) => changed).length).toBeGreaterThan(10);
          expect(other.flatMap(({ entries }) => entries).length).toBeGreaterThan(100);
        },
        240_000,
      );

      it("answers as the TypeScript service does whatever a query was refused for, sent as a mutation", async () => {
        const documents = GROUPS.flatMap(([, requests]) => requests).flatMap(({ body }) => {
          const sent = parsed(body);

          if (typeof sent?.query !== "string") return [];

          const mutation = sent.query
            .replace(/^\s*\{/, "mutation {")
            .replace(/^query\b/, "mutation")
            .replaceAll("on Query", "on Mutation");

          return mutation === sent.query ? [] : [JSON.stringify({ ...sent, query: mutation })];
        });
        const [ts = [], other = []] = await inTurn(await both(), async (service) =>
          inTurn(documents, async (body) => {
            const { said } = await askedBy(service.ask, {}, body, { ...JSON_TYPE, ...BOTH });

            return { status: said.status, body: said.body.replace(LOCATIONS, "") };
          }),
        );

        expect(documents.length).toBeGreaterThan(300);
        // Nothing of `Query` is a field of `Mutation`, so all but the empty ones are refused.
        expect(other.filter(({ status }) => status === 422).length).toBeGreaterThan(250);
        expect(
          documents.flatMap((asked, at) =>
            JSON.stringify(ts[at]) === JSON.stringify(other[at])
              ? []
              : [{ asked: asked.slice(0, 300), theirs: ts[at], ours: other[at] }],
          ),
        ).toEqual([]);
      });

      it("holds each write to the rule of its own handler, as the route does, and puts it on record as the route does", async () => {
        // Written out, for the two services not to be wrong alike. Each is asked to
        // write what is not there or over what is not there, so that one who may is
        // answered 404 and nobody's write is in another's way.
        const [open, signedIn, clerk, auditor] = [
          [404, 404, 404, 404, 404],
          [401, 404, 404, 404, 404],
          [401, 403, 404, 403, 404],
          [401, 403, 403, 404, 404],
        ];
        const none = "00000000-0000-4000-8000-000000000001";
        const DUE = [
          ["Team", "teams", none, signedIn, signedIn],
          ["Badge", "badges", "none", open, open],
          ["Desk", "desks", "404", signedIn, signedIn],
          ["Member", "members", none, signedIn, signedIn],
          ["Order", "orders", none, signedIn, auditor],
          ["Product", "products", "NONE", clerk, clerk],
          ["Oddity", "oddities", none, open, open],
        ] as const;
        const [, service] = await both();

        await inTurn(DUE, async ([name, slug, key, changing, deleting]) => {
          const told = await inTurn(CALLERS, async ([, headers]) =>
            inTurn(
              [
                ["PATCH", `revise${name}(id: "${key}", input: {}) { __typename }`, "{}"],
                ["DELETE", `delete${name}(id: "${key}")`, undefined],
              ] as const,
              async ([method, field, body]) => {
                const routed = await service.ask(`/${slug}/${key}`, {
                  method,
                  headers: { ...headers, ...(body === undefined ? {} : JSON_TYPE) },
                  ...(body === undefined ? {} : { body }),
                });
                const { said, request } = await askedBy(
                  service.ask,
                  {},
                  query(`mutation { x: ${field} }`),
                  { ...JSON_TYPE, ...headers },
                );
                const answer = parsed(said.body) as Readonly<{
                  data: unknown;
                  errors?: readonly Readonly<{ path: unknown; extensions: unknown }>[];
                }>;

                expect(said.challenge).toBe(routed.headers.get("www-authenticate"));
                expect(answer.data).toEqual({ x: null });
                // The refusal of the route itself, but for a record there is none of.
                expect(answer.errors?.map((error) => [error.path, error.extensions])).toEqual(
                  routed.status === 404 ? undefined : [[["x"], await routed.json()]],
                );

                const written = (await service.entries())
                  .filter((entry) =>
                    [request, routed.headers.get("x-request-id")].includes(
                      String(entry["request"]),
                    ),
                  )
                  .map((entry) => bare({}, entry));

                expect(written).toHaveLength(2);
                expect(written[1]).toBe(written[0]);
                expect(written[0]).toContain(`"status":${routed.status}`);
                expect(written[0]).toContain(
                  `"operation":"${method === "PATCH" ? "revise" : "remove"}"`,
                );

                return routed.status;
              },
            ),
          );

          expect([name, told.map(([revised]) => revised)]).toEqual([name, changing]);
          expect([name, told.map(([, removed]) => removed)]).toEqual([name, deleting]);
        });
      });

      it("creates only for whoever may create, whatever they may read or change", async () => {
        const create = query(
          `mutation { createOrder(input: { customer: { name: "Ada", email: "a@example.com" }, currency: EUR, placedAt: "2026-12-24T10:00:00Z", express: true, lines: { sku: "ABC-1", quantity: 1 } }) { currency } }`,
        );
        const orders = async (service: Service): Promise<number> =>
          ((await (await service.ask("/orders")).json()) as Readonly<{ total: number }>).total;

        await inTurn(await both(), async (service) => {
          const told = await inTurn(CALLERS, async ([, headers]) => {
            const { said, request } = await askedBy(service.ask, {}, create, {
              ...JSON_TYPE,
              ...headers,
            });
            const entries = (await service.entries()).filter(
              (entry) => entry["request"] === request,
            );

            return [
              /"error":"(\w+)"/.exec(said.body)?.[1] ?? "made",
              await orders(service),
              entries.map(({ operation, status, key }) => [operation, status, typeof key]),
            ];
          });

          expect(told).toEqual([
            ["unauthenticated", 0, [["create", 401, "undefined"]]],
            ["forbidden", 0, [["create", 403, "undefined"]]],
            ["made", 1, [["create", 201, "string"]]],
            ["forbidden", 1, [["create", 403, "undefined"]]],
            ["made", 2, [["create", 201, "string"]]],
          ]);
        });
      });

      it("answers a write to whoever may write and not read, as the route does, and none of what it points at", async () => {
        await inTurn(await both(), async (service) => {
          const keys = await begun(service);
          const [answer] = await done(
            service,
            keys,
            [
              query(
                `mutation { reviseMember(id: "<ada>", input: { name: "Ada B" }) { name team { name } badgeCodeRecord { colour } } }`,
              ),
            ],
            SIGNED_IN,
          );

          expect(parsed(answer?.said.body ?? "")).toMatchObject({
            data: {
              reviseMember: { name: "Ada B", team: null, badgeCodeRecord: { colour: "red" } },
            },
            errors: [{ path: ["reviseMember", "team"], extensions: { error: "forbidden" } }],
          });
          expect(answer?.changed).toBe(true);
          expect(answer?.entries.map((entry) => entry.replace(/"caller":\{.*?\},/, ""))).toEqual([
            `{"resource":"members","operation":"revise","key":"<ada>","status":200}`,
            `{"resource":"teams","operation":"read","key":"<core>","status":403}`,
            `{"resource":"badges","operation":"read","key":"B-1","status":200}`,
          ]);
        });
      });

      it("says the version the routes do, and is held to one the routes said", async () => {
        await inTurn(await both(), async (service) => {
          const keys = await begun(service);
          const ask = async (document: string, variables?: unknown): Promise<string> =>
            (
              await askedBy(service.ask, keys, query(document, variables), {
                ...JSON_TYPE,
                ...BOTH,
              })
            ).said.body;
          const tag = async (): Promise<string | null> =>
            (await service.ask("/desks/7", { headers: BOTH })).headers.get("etag");
          const said = (body: string): readonly unknown[] =>
            [...body.matchAll(/"etag":("\\"[0-9a-f]+\\"")/g)].map(([, text]) =>
              JSON.parse(text ?? ""),
            );
          const first = await tag();
          const read = await ask(
            `{ desk(id: 7) { etag } desks(filter: { number: { from: 7, to: 7 } }) { items { etag } } members(filter: { deskNumber: { from: 7 } }) { items { deskNumberRecord { etag } } } }`,
          );

          expect(first).toMatch(/^"[0-9a-f]+"$/);
          expect(said(read)).toEqual([first, first, first]);
          // Two of a page are two records, each with a version of its own.
          expect(new Set(said(await ask(`{ desks { items { etag } } }`))).size).toBe(3);

          const written = await ask(
            `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 8 }, ifMatch: $v) { floor etag } }`,
            { v: first },
          );
          const second = await tag();

          expect(second).not.toBe(first);
          expect(said(written)).toEqual([second]);
          // What a client that read before that write goes by: neither writes.
          const stale = await ask(
            `mutation ($v: String) { a: reviseDesk(id: 7, input: { floor: 9 }, ifMatch: $v) { floor } b: deleteDesk(id: 7, ifMatch: $v) }`,
            { v: first },
          );

          expect(parsed(stale)).toMatchObject({
            data: { a: null, b: null },
            errors: [{ extensions: { error: "changed" } }, { extensions: { error: "changed" } }],
          });
          expect(await tag()).toBe(second);
        });
      });

      it("writes nothing that is sent as a page of another site can send it", async () => {
        // Every type a form or a script can send with no question asked of the
        // service first, and what is nearly the one that is read.
        const types = [
          undefined,
          "text/plain",
          "text/plain;charset=UTF-8",
          "application/x-www-form-urlencoded",
          "multipart/form-data; boundary=x",
          "text/plain; application/json",
          "application/json, text/plain",
          "application/graphql",
        ];
        const document = `mutation { createBadge(input: { code: "CSRF-1" }) { code } }`;

        await inTurn(await both(), async (service) => {
          const keys = await begun(service);
          const before = await stored(service, keys);
          const send = async (path: string, init: RequestInit): Promise<number> =>
            (await service.ask(path, { ...init, headers: { ...init.headers, ...BOTH } })).status;
          const statuses = await inTurn(types, (type) =>
            send("/graphql", {
              method: "POST",
              headers: type === undefined ? {} : { "content-type": type },
              body: new TextEncoder().encode(query(document)),
            }),
          );

          expect(statuses).toEqual(types.map(() => 415));
          // In the address, by a link or a picture.
          const address = `/graphql?query=${encodeURIComponent(document)}`;

          expect(await send(address, {})).toBe(404);
          expect(await send(address, { method: "HEAD" })).toBe(404);
          expect(await send(address, { method: "POST" })).toBe(415);
          expect(await send(address, { method: "POST", headers: JSON_TYPE, body: "{}" })).toBe(422);
          // One type on two lines, whichever is first.
          const lines = [
            ["content-type", "application/json", "Content-Type", "text/plain"],
            ["Content-Type", "text/plain", "content-type", "application/json"],
          ];

          expect(
            await inTurn(
              lines,
              async (some) => (await service.inLines(some, query(document))).status,
            ),
          ).toEqual([415, 415]);
          expect(await stored(service, keys)).toEqual(before);
          // And it was one that writes, sent as it should be.
          expect((await askedBy(service.ask, keys, query(document))).said.body).toBe(
            `{"data":{"createBadge":{"code":"CSRF-1"}}}`,
          );
          expect(await stored(service, keys)).toHaveLength(before.length + 1);
        });
      });

      it("writes nothing where who is asking could not be found out, and says so on record", async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        const [ts, other] = await inTurn(await both(), async (service) => {
          const answers = await done(
            service,
            await begun(service),
            [
              query(
                `mutation { createBadge(input: { code: "OUT-1" }) { code } deleteTeam(id: "<core>") }`,
              ),
              // Nobody is asked of a badge.
              query(`mutation { createBadge(input: { code: "OUT-2" }) { code } }`),
            ],
            OUT_OF_REACH,
          );

          return answers.map(({ said, changed, entries }) => ({
            status: said.status,
            changed,
            entries,
          }));
        });

        expect(other).toEqual([
          {
            status: 500,
            changed: false,
            entries: [
              `{"resource":"teams","operation":"remove","key":"<core>","status":500}`,
              `{"resource":"badges","operation":"create","status":500}`,
            ],
          },
          {
            status: 200,
            changed: true,
            entries: [`{"resource":"badges","operation":"create","key":"OUT-2","status":201}`],
          },
        ]);
        expect(other).toEqual(ts);
      });

      it("counts a version as a read of the record, before anything is written", async () => {
        await inTurn(await both(), async (service) => {
          const [over] = await done(service, await begun(service), [query(ETAGS)], BOTH);

          expect(over?.said.status).toBe(422);
          expect(over?.said.body).toContain("one for every etag");
          expect(over?.changed).toBe(false);
        });
      });

      it("parts from the TypeScript service where a library makes it, and writes no more than it for that", async () => {
        // A number past the largest there is, which `graphql` hands a handler as no
        // number and another library may hold to be none of the schema's. And an
        // operation that is not the one run, which the other services count too.
        const own = [
          {
            body: query(
              `mutation { a: createBadge(input: { code: "AP-1" }) { code } b: reviseProduct(id: "HERE-1", input: { price: 1e999 }) { price } }`,
            ),
            typescript: [200, true],
            other: ofNoNumber,
          },
          {
            body: JSON.stringify({
              query: `mutation A { createBadge(input: { code: "AP-2" }) { code } } mutation B { ${Array.from({ length: 11 }, (_none, at) => `a${at}: deleteDesk(id: ${at})`).join(" ")} }`,
              operationName: "A",
            }),
            typescript: [200, true],
            other: [200, true],
          },
          {
            body: JSON.stringify({
              query: `mutation A { createBadge(input: { code: "AP-3" }) { code } } mutation B { createBadge(input: { code: "AP-4" }) { c: code } }`,
              operationName: "A",
            }),
            typescript: [200, true],
            other: ofANameBeside,
          },
        ];

        const [ts = [], other = []] = await inTurn(await both(), async (service) =>
          (
            await done(
              service,
              await begun(service),
              own.map(({ body }) => body),
              BOTH,
            )
          ).map(({ said, changed }) => [said.status, changed]),
        );

        expect(ts).toEqual(own.map(({ typescript }) => typescript));
        expect(other).toEqual(own.map((one) => one.other));
      });
    },
  );
};
