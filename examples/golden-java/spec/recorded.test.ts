import { afterAll, describe, expect, it } from "vitest";

import {
  createMemoryOrderRepository,
  createOrderRoutes,
  orderExample,
} from "../../golden-api/src/generated/orders";
import {
  createMemorySeatRepository,
  createSeatRoutes,
  seatExample,
} from "../../golden-api/src/generated/seats";
import {
  createMemoryTagRepository,
  createTagRoutes,
  tagExample,
} from "../../golden-api/src/generated/tags";
import { DATABASE_URL, inHono } from "../../golden-rust/spec/serving";
import type { Request, Said, Service, Who } from "./asking";
import {
  FULL,
  SECRET,
  authorization,
  bothInMemory,
  bothInPostgres,
  inTurn,
  sent,
  told,
} from "./asking";
import type { Entry } from "./service";
import { dropSchemas, inMemory, javaHeardOn, queried, schemaIn } from "./service";

// What the Java service puts on record, held to what the ones on Hono do: which
// requests, in which words, in which order, and what of a request's headers.
// The Rust service is held to the same by `examples/golden-rust/spec/recording.test.ts`,
// whose cases of headers are the longer list. These are the ones Java could
// read in another way: its lines, its bytes, and its splitting of a text.

const ANN: Who = { subject: "ann", roles: ["reader", "editor"] };
const NOTICE = { title: "a notice", weight: 1 };

const MADE_HERE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

/** Three that are open to anyone, one of each way a key comes about, as Hono serves them. */
const OPEN = [
  {
    slug: "orders",
    example: orderExample,
    routes: (audit: (entry: object) => void) =>
      createOrderRoutes(createMemoryOrderRepository(), audit),
  },
  {
    slug: "seats",
    example: seatExample,
    routes: (audit: (entry: object) => void) =>
      createSeatRoutes(createMemorySeatRepository(), audit),
  },
  {
    slug: "tags",
    example: tagExample,
    routes: (audit: (entry: object) => void) => createTagRoutes(createMemoryTagRepository(), audit),
  },
] as const;

describe.each(OPEN)("of $slug, which are anyone's", ({ slug, example, routes }) => {
  const life = async (service: Service): Promise<readonly Said[]> => {
    const path = `/${slug}`;
    const first = await sent(service, { method: "POST", path, body: example.create });
    const one = first.headers["location"] ?? "/nothing-was-made";

    return [
      first,
      ...(await inTurn<Request, Said>(
        [
          { method: "POST", path, body: example.create },
          { method: "POST", path, body: [] },
          { method: "POST", path, body: "{ not json" },
          { method: "GET", path },
          { method: "GET", path: one },
          { method: "PUT", path: one, body: example.replace },
          { method: "PATCH", path: one, body: {} },
          { method: "PATCH", path: one, body: {}, headers: { "if-match": '"stale"' } },
          { method: "DELETE", path: one },
          { method: "DELETE", path: one },
          { method: "PUT", path: `${path}/no%20such%2Frecord`, body: example.replace },
        ],
        (request) => sent(service, request),
      )),
    ];
  };

  it("is each attempt to change one, as the TypeScript service has it, and no reading", async () => {
    const entries = new Map<unknown, Entry>();
    const java = await life(await inMemory.heard());
    const typescript = await life({
      ask: inHono(
        `/${slug}`,
        routes((entry) => {
          const kept = JSON.parse(JSON.stringify(entry)) as Entry;

          entries.set(kept["request"], kept);
        }),
      ),
      entry: async (request) => entries.get(request),
    });

    expect(told(java).map((said) => (said as Said).entry)).toEqual(
      told(typescript).map((said) => (said as Said).entry),
    );
    // Twelve requests, of which two only read, and nobody asked who sent them.
    expect(java.map(({ entry }) => entry !== undefined)).toEqual(
      java.map((_, at) => at !== 4 && at !== 5),
    );
    java
      .flatMap(({ entry }) => (entry === undefined ? [] : [entry]))
      .forEach((entry) => {
        expect(Object.keys(entry).slice(0, 4)).toEqual(["log", "at", "resource", "operation"]);
        expect(Object.keys(entry).slice(-3)).toEqual(["status", "request", "peer"]);
        expect(entry["at"]).toMatch(INSTANT);
        expect(entry["request"]).toMatch(MADE_HERE);
        expect(entry["peer"]).toBe("127.0.0.1");
      });
  });
});

const BALANCER = "Self=1-67891233-12456789abcdef012345678;Root=1-67891233-abcdef012345678912345678";
const LONGEST = "[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]:65535";

type Lines = readonly (readonly [name: string, value: string])[];

/** What headers say of how a request arrived: said well, said badly, and said to be misread. */
const LINES: readonly Lines[] = [
  ...[
    "203.0.113.9",
    "203.0.113.9, 2001:db8::1 ,10.0.0.1",
    "junk, 203.0.113.9, 10.0.3.17",
    '203.0.113.9","status":200,"x":", 10.0.3.17',
    "192.0.2.1, junk, 203.0.113.9",
    `${"1".repeat(54)}, 10.0.3.17`,
    "caf\u00e9 \u00a0\u00ff, 203.0.113.9, 10.0.3.17",
    "junk, [2001:db8::1]:54321 ,203.0.113.9:443",
    "192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
    Array.from({ length: 6 }, () => LONGEST).join(","),
    "203.0.113.9,",
    ",",
    ",,,203.0.113.9",
    "203.0.113.9,\t10.0.3.17",
    "10.0.3.17\u00a0",
    "(2001:db8::1):443",
    "unknown",
  ].map((value): Lines => [["X-Forwarded-For", value]]),
  ...[
    `${BALANCER};CalledFrom=app`,
    `${BALANCER};${"x".repeat(5 * 1024)}`,
    `${BALANCER};Called From=app;Fine=1`,
    `${BALANCER};;Fine=1`,
    `${BALANCER};`,
    `${"a".repeat(64)};${"b".repeat(63)}`,
    `${"a".repeat(64)};${"b".repeat(64)}`,
    `;${BALANCER}`,
    `caf\u00e9;${BALANCER}`,
    "a".repeat(128),
    "a".repeat(129),
  ].map((value): Lines => [["X-Amzn-Trace-Id", value]]),
  ...[
    "req-1",
    `${"a".repeat(118)}+./:;=@_-`,
    "a".repeat(129),
    "an id",
    '{"log":"audit"}',
    "\u00e9",
  ].map((value): Lines => [["X-Request-Id", value]]),
  [
    ["x-forwarded-for", "junk"],
    ["X-Forwarded-For", "203.0.113.9"],
  ],
  [
    ["x-forwarded-for", "203.0.113.9"],
    ["x-forwarded-for", "unknown"],
  ],
  [
    ["x-forwarded-for", ""],
    ["x-forwarded-for", "10.0.3.17"],
  ],
  [
    ["x-amzn-trace-id", "Root=1"],
    ["x-amzn-trace-id", "Root=2"],
    ["x-request-id", "req-1"],
    ["x-request-id", "req-2"],
    ["x-forwarded-for", "203.0.113.9"],
  ],
  [
    ["x-amzn-trace-id", "Root=1-2-3"],
    ["x-request-id", "req-2"],
    ["x-forwarded-for", "198.51.100.7"],
  ],
];

describe("of a request's headers", () => {
  it("is what the TypeScript service keeps of the same lines", async () => {
    const claimed = async ({
      entry,
      requestInLines,
    }: Awaited<ReturnType<typeof bothInMemory.typescript>>): Promise<readonly unknown[]> =>
      inTurn(LINES, async (lines) => {
        const kept = await entry(await requestInLines("/notices/none", "DELETE", lines));

        expect(kept?.["status"]).toBe(401);
        return kept?.["claimed"];
      });
    const java = await claimed(await bothInMemory.java());
    const typescript = await claimed(await bothInMemory.typescript());

    expect(java).toEqual(typescript);
    // As they are written on the line, which `toEqual` does not ask.
    expect(java.map((said) => JSON.stringify(said))).toEqual(
      typescript.map((said) => JSON.stringify(said)),
    );
    expect(java.filter((said) => said === undefined).length).toBeGreaterThan(8);
    expect(java.at(-1)).toEqual({
      forwardedFor: "198.51.100.7",
      requestId: "req-2",
      traceId: "Root=1-2-3",
    });
    expect(java[2]).toEqual({ forwardedFor: "203.0.113.9, 10.0.3.17" });
  });

  it("believes no name that was sent twice, or with a byte that is not plain text", async () => {
    const said = authorization(ANN)["authorization"] ?? "";
    const own = ["Authorization", said] as const;
    const cases: readonly Lines[] = [
      [own],
      [own, own],
      [own, ["authorization", authorization({ ...ANN, subject: "bob" })["authorization"] ?? ""]],
      [["Authorization", `${said}\u00a0`]],
    ];
    const callers = async ({
      entry,
      requestInLines,
    }: Awaited<ReturnType<typeof bothInMemory.typescript>>): Promise<readonly unknown[]> =>
      inTurn(cases, async (lines) => {
        return (await entry(await requestInLines("/threads", "GET", lines)))?.["caller"];
      });
    const java = await callers(await bothInMemory.java());

    expect(java).toEqual([
      { kind: "identified", ...ANN },
      ...Array.from({ length: 3 }, () => ({ kind: "anonymous" })),
    ]);
    expect(java).toEqual(await callers(await bothInMemory.typescript()));
  });
});

describe("of what a caller wrote", () => {
  it("is on its own line and inside its own quotes, whatever it holds", async () => {
    const service = await inMemory.heard();
    const forged = '"}\n{"log":"audit","request":"forged"}\r\n\u2028\u0000\\';
    // Tomcat answers for an address with a NUL in it: see the end of this file.
    const key = forged.replace("\u0000", "");
    const subject = `ann${forged}`;
    const answers = await inTurn<Request, Said>(
      [
        { as: ANN, method: "GET", path: `/notices/${encodeURIComponent(key)}` },
        { as: { ...ANN, subject }, method: "GET", path: "/notes" },
        { as: { subject: "a", roles: [forged], issuer: forged }, method: "GET", path: "/notes" },
      ],
      (request) => sent(service, request),
    );

    expect(answers[0]?.entry?.["key"]).toBe(key);
    expect(answers[1]?.entry?.["caller"]).toEqual({ kind: "identified", ...ANN, subject });
    expect(answers[2]?.entry?.["caller"]).toEqual({
      kind: "identified",
      subject: "a",
      roles: [forged],
      issuer: forged,
    });
    expect(await service.entry("forged")).toBeUndefined();
  });

  it("holds nothing of a body or of what proves who they are", async () => {
    const service = await inMemory.heard();
    const secret = "a-secret-in-a-body";
    const as = { ...ANN, proof: "a-secret-in-a-header" };
    const made = await sent(service, {
      as,
      method: "POST",
      path: "/notices",
      body: { title: secret, weight: 1 },
    });
    const path = made.headers["location"] ?? "";
    const entries = [
      made,
      ...(await inTurn<Request, Said>(
        [
          { as, method: "PATCH", path, body: { title: secret, weight: secret } },
          { as, method: "POST", path: "/notices", body: `{"title": "${secret}` },
          { as, method: "GET", path: `/notices?title=${secret}` },
        ],
        (request) => sent(service, request),
      )),
    ].map(({ entry }) => entry);

    expect(entries.map((entry) => entry?.["status"])).toEqual([201, 422, 400, 200]);
    expect(JSON.stringify(entries)).not.toContain("a-secret");
    expect(entries.at(-1)?.["returned"]).toBe(1);
  });

  it("is a line for each of many requests at once", async () => {
    const service = await inMemory.heard();
    const said = await Promise.all(
      Array.from({ length: 200 }, (_, at) =>
        sent(service, {
          as: { ...ANN, subject: `caller ${at} ${"x".repeat(500)}` },
          method: "GET",
          path: `/notices/${at}`,
        }),
      ),
    );

    expect(said.map(({ entry }) => entry?.["key"])).toEqual(said.map((_, at) => String(at)));
  });
});

describe("where it cannot be kept", () => {
  it("fails the request, says nothing of why, and leaves the change made", async () => {
    const full = { "x-request-id": FULL };
    const [java, typescript] = await inTurn(
      [bothInMemory.java, bothInMemory.typescript],
      async (start) => {
        const service: Service = await start();
        const refused = await sent(
          // Not waited for: there is none.
          { ask: service.ask, entry: async () => undefined },
          { as: ANN, method: "POST", path: "/notices", body: NOTICE, headers: full },
        );

        return { refused, list: await sent(service, { method: "GET", path: "/notices" }) };
      },
    );

    expect([java?.refused.status, java?.refused.body]).toEqual([500, { error: "internal" }]);
    expect([typescript?.refused.status, typescript?.refused.body]).toEqual([
      500,
      "Internal Server Error",
    ]);
    expect(JSON.stringify([java, typescript])).not.toContain(SECRET);
    [java, typescript].forEach((service) =>
      expect((service?.list.body as Readonly<{ total: number }>).total).toBe(1),
    );
  });

  it.skipIf(DATABASE_URL === undefined)(
    "has a failure of the storage on record, as a 500 with who asked",
    async () => {
      const both = bothInPostgres(DATABASE_URL ?? "");
      const { url } = await schemaIn(DATABASE_URL ?? "");
      const service = await javaHeardOn(url);

      await queried(url, (client) => client.query("drop table notices"));

      const java = await sent(service, { as: ANN, method: "GET", path: "/notices" });

      expect([java.status, java.body]).toEqual([500, { error: "internal" }]);
      expect(java.entry).toMatchObject({ status: 500, caller: { subject: "ann" } });
      expect(java.entry).not.toHaveProperty("returned");
      // The same request where the table is there, so that it is the table that was missed.
      expect(
        (await sent(await both.java(), { as: ANN, method: "GET", path: "/notices" })).status,
      ).toBe(200);
    },
  );
});

describe("where the Java service differs, by name", () => {
  // Three are the client's or the connection's own, beside the ones given here.
  const amongLines = async (
    lines: number,
  ): Promise<Readonly<{ status: number; entry: Entry | undefined }>> => {
    const { entry, inLines, requestInLines } = await inMemory.heard();
    const given: Lines = [
      ["Authorization", authorization(ANN)["authorization"] ?? ""],
      ["X-Forwarded-For", "203.0.113.9"],
      ...Array.from({ length: lines - 5 }, (_, at) => [`x-more-${at}`, "a"] as const),
    ];
    const request = await requestInLines("/threads", "GET", given);

    return {
      status: await inLines("/threads", "GET", given),
      entry: request === "none" ? undefined : await entry(request),
    };
  };

  it("a request of more than a hundred header lines is refused by Tomcat, and not as nobody's", async () => {
    // As many as are believed, the first that is nobody's, and the first that is refused.
    // That one is a 404, as an address Tomcat cannot read is: the service sees no
    // difference between the two by the time it can answer.
    expect(await amongLines(99)).toMatchObject({
      status: 200,
      entry: { caller: { subject: "ann" }, claimed: { forwardedFor: "203.0.113.9" } },
    });

    const nobodys = await amongLines(100);

    expect([nobodys.status, nobodys.entry?.["caller"]]).toEqual([401, { kind: "anonymous" }]);
    expect(nobodys.entry).not.toHaveProperty("claimed");
    expect(await amongLines(101)).toEqual({ status: 404, entry: undefined });
  });

  it("an address Tomcat cannot read reaches no route, and so is not on record", async () => {
    const [java, typescript] = await inTurn(
      [bothInMemory.java, bothInMemory.typescript],
      async (start) => {
        const service: Service = await start();

        return inTurn(["/notices/%zz", "/notices/%C3%28", "/notices/a%00b"], (path) =>
          sent(service, { as: ANN, method: "DELETE", path }),
        );
      },
    );

    // Nothing was done or shown, which is what there is to put on record elsewhere.
    expect(java?.map(({ status, entry }) => [status, entry])).toEqual(
      java?.map(() => [404, undefined]),
    );
    expect(typescript?.map(({ status, entry }) => [status, entry?.["status"]])).toEqual(
      typescript?.map(() => [404, 404]),
    );
  });
});
