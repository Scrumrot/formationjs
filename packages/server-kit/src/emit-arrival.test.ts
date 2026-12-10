import { randomUUID } from "node:crypto";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  ADDRESS_AT_MOST,
  ARRIVAL_OF,
  FORWARDED_FOR_KEPT,
  GIVEN_ID_AT_MOST,
  GIVEN_ID_MARKS,
  arrivalImport,
  arrivalOf,
  arrivedType,
} from "./emit-arrival.js";
import { HEADER_LINES, sentOnce } from "./emit-headers.js";

// What a generated routes module makes of how a request arrived, run.
//
// `arrivalOf` is emitted as text, like `sentOnce`, and for the reason given
// beside that one's tests it is compiled here and called: what it has to get
// right is what it keeps of a request's headers and what it leaves out, which
// no assertion about text can show. It is handed header lines as Node hands
// them over, through the `sentOnce` a routes module reads them with. That a
// web framework hands it those lines and a real socket's address is checked
// where a framework is: a created project's own tests (`test/app.test.ts` in
// the service template), and the golden API's.

type Arrived = Readonly<{
  request: string;
  peer?: string;
  claimed?: Readonly<{ forwardedFor?: string; requestId?: string; traceId?: string }>;
}>;

const compiled = ts.transpileModule([...sentOnce, ...arrivalOf].join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;

/** How a request with these header lines arrived, from this address. */
const arrived = new Function(
  "randomUUID",
  `${compiled}\nreturn (raw, peer) => ${ARRIVAL_OF}(raw, peer);`,
)(randomUUID) as (raw: readonly string[], peer?: string) => Arrived;

/** An id as the service makes one: a random UUID (version 4), in lower case. */
const MADE_HERE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("the id a request is given", () => {
  it("is a random UUID, and another for the next request", () => {
    const first = arrived([]);
    const second = arrived([]);

    expect(first.request).toMatch(MADE_HERE);
    expect(second.request).toMatch(MADE_HERE);
    expect(second.request).not.toBe(first.request);
  });

  it("is never one a header gave, which is on record as given", () => {
    const given = "0b9d6c1e-7a52-4f0e-9d3b-5c1f2a8e4d77";
    const read = arrived(["X-Request-Id", given]);

    expect(read.request).not.toBe(given);
    expect(read.claimed).toStrictEqual({ requestId: given });
  });

  it("is made with Node's own `randomUUID`, which is all the module has to import for it", () => {
    expect(arrivalImport).toBe('import { randomUUID } from "node:crypto";');
    expect(arrivalOf.join("\n")).toContain("request: randomUUID(),");
  });
});

describe("where a request came from", () => {
  it("is the address it is handed, and no header's", () => {
    const read = arrived(
      ["X-Forwarded-For", "203.0.113.9", "Forwarded", "for=203.0.113.9"],
      "10.0.0.7",
    );

    expect(read.peer).toBe("10.0.0.7");
    expect(read.claimed).toStrictEqual({ forwardedFor: "203.0.113.9" });
  });

  it("is absent where there was no connection to name, and not made up", () => {
    const read = arrived(["X-Forwarded-For", "203.0.113.9"]);

    expect("peer" in read).toBe(false);
  });

  it.each([
    ["::ffff:192.0.2.7", "192.0.2.7"],
    ["192.0.2.7", "192.0.2.7"],
    ["::1", "::1"],
    ["2001:db8::7", "2001:db8::7"],
    // Only an IPv4 address in IPv6's clothes is changed: this is an IPv6 one.
    ["::ffff:0:1", "::ffff:0:1"],
  ])("writes %s as %s", (peer, written) => {
    expect(arrived([], peer).peer).toBe(written);
  });
});

describe("what a request's headers said of where it came from", () => {
  // Read from the end, which is where proxies write: see `FORWARDED_FOR_KEPT`.
  // The longest a part is kept: the longest an IPv6 address is written, in
  // brackets, with the highest port there is after it.
  const LONGEST_ADDRESS = "[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]:65535";

  it("is no longer on the line than is said where the bound is", () => {
    const said = Array.from({ length: FORWARDED_FOR_KEPT + 3 }, () => LONGEST_ADDRESS).join(",");

    expect(LONGEST_ADDRESS).toHaveLength(ADDRESS_AT_MOST);
    expect(arrived(["X-Forwarded-For", said]).claimed?.forwardedFor).toHaveLength(273);
  });

  it.each([
    ["203.0.113.9", "203.0.113.9"],
    ["203.0.113.9, 198.51.100.7", "203.0.113.9, 198.51.100.7"],
    // Written one way, however it was spaced.
    ["2001:db8::1,::ffff:192.0.2.7 ,   10.0.0.1", "2001:db8::1, ::ffff:192.0.2.7, 10.0.0.1"],
    ["  203.0.113.9  ", "203.0.113.9"],
    ["::", "::"],
    // With a port, as a proxy told to keep the caller's port writes it, and
    // kept as it was written.
    ["203.0.113.9:54321", "203.0.113.9:54321"],
    ["[2001:db8::1]:54321", "[2001:db8::1]:54321"],
    ["[2001:db8::1]:54321, 203.0.113.9:443 ,[::1]", "[2001:db8::1]:54321, 203.0.113.9:443, [::1]"],
    [LONGEST_ADDRESS, LONGEST_ADDRESS],
  ])("is kept when all of it is addresses, and there are few: %j", (said, kept) => {
    expect(arrived(["X-Forwarded-For", said]).claimed).toStrictEqual({ forwardedFor: kept });
  });

  it.each([
    // What a caller sent ahead of what a proxy added changes nothing of that.
    ["junk, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
    ["unknown, 10.0.3.17", "10.0.3.17"],
    ['203.0.113.9","status":200,"x":", 10.0.3.17', "10.0.3.17"],
    [",203.0.113.9", "203.0.113.9"],
    ["198.51.100.7,, 203.0.113.9", "203.0.113.9"],
    ["(2001:db8::1):443, 10.0.3.17", "10.0.3.17"],
    [`${"1".repeat(ADDRESS_AT_MOST + 1)}, 10.0.3.17`, "10.0.3.17"],
    // A byte that is not plain text is in a part that is no address, and
    // costs the record nothing of what came after it. Node hands such a byte
    // over as a character of its own, and two of them where it was UTF-8.
    ["caf\u00e9, 10.0.3.17", "10.0.3.17"],
    ["caf\u00c3\u00a9, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
    ["\u00a0, 10.0.3.17", "10.0.3.17"],
    ["\u007f\u00ff, [2001:db8::1]:54321", "[2001:db8::1]:54321"],
    ["203.0.113.9\u00a0, 10.0.3.17", "10.0.3.17"],
    ["1, 10.0.3.17", "10.0.3.17"],
    ["203.0.113.9\t198.51.100.7, 10.0.3.17", "10.0.3.17"],
    // An address to the left of something that is none is not read at all.
    ["192.0.2.1, junk, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
  ])("is kept from its end back to the first part that is no address: %j", (said, kept) => {
    expect(arrived(["X-Forwarded-For", said]).claimed).toStrictEqual({ forwardedFor: kept });
  });

  it("is kept from its end however much came before, up to all a server takes", () => {
    // 16,384 bytes is the whole head Node takes, so this is longer than any
    // header that reaches a route.
    const junk = "x".repeat(5 * 1024);
    const commas = ",".repeat(16 * 1024);
    const spaces = " ".repeat(16 * 1024);

    expect(arrived(["X-Forwarded-For", `${junk}, 10.0.3.17`]).claimed).toStrictEqual({
      forwardedFor: "10.0.3.17",
    });
    expect(arrived(["X-Forwarded-For", `${commas}10.0.3.17`]).claimed).toStrictEqual({
      forwardedFor: "10.0.3.17",
    });
    expect(
      arrived(["X-Forwarded-For", `${spaces}x,${spaces}10.0.3.17${spaces}`]).claimed,
    ).toStrictEqual({
      forwardedFor: "10.0.3.17",
    });
  });

  it("is the last of them, and no more, where there are more than are kept", () => {
    const six = "192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6";
    const kept = "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6";

    expect(kept.split(", ")).toHaveLength(FORWARDED_FOR_KEPT);
    expect(arrived(["X-Forwarded-For", six]).claimed).toStrictEqual({ forwardedFor: kept });
    // And a part that is no address, further left than is read, is not found.
    expect(arrived(["X-Forwarded-For", `junk, ${six}`]).claimed).toStrictEqual({
      forwardedFor: kept,
    });
  });

  it.each([
    "",
    " ",
    "unknown",
    "junk, more junk",
    // Ends with a comma, so with a part that is no address: a proxy that
    // added an address did not leave one.
    "203.0.113.9,",
    "203.0.113.9, ",
    "203.0.113.9; rm",
    '"203.0.113.9"',
    "203.0.113.9\t198.51.100.7",
    "(2001:db8::1):443",
    // A byte that is not plain text in the part nearest the service: that
    // part is no address, so the header does not end with one.
    "10.0.3.17, caf\u00e9",
    "10.0.3.17, 203.0.113.9\u00a0",
    "10.0.3.17\u00e9",
    "1",
    "1".repeat(ADDRESS_AT_MOST + 1),
    '203.0.113.9","status":200,"x":"',
    "203.0.113.9, 10.0.3.17, unknown",
  ])("is left out when it does not end with an address: %j", (said) => {
    const read = arrived(["X-Forwarded-For", said]);

    expect("claimed" in read).toBe(false);
    // And the request is still one that arrived: nothing here refuses it.
    expect(read.request).toMatch(MADE_HERE);
  });

  it.each([
    // A proxy that adds its address as a line of its own, after the line the
    // caller sent: the caller's is to the left of it, as on one line.
    [["203.0.113.9", "198.51.100.7"], "203.0.113.9, 198.51.100.7"],
    [["junk", "10.0.3.17"], "10.0.3.17"],
    [["caf\u00e9", "203.0.113.9, 10.0.3.17"], "203.0.113.9, 10.0.3.17"],
    [[`${"x".repeat(5 * 1024)}`, "10.0.3.17"], "10.0.3.17"],
    [["", "10.0.3.17"], "10.0.3.17"],
    [
      ["192.0.2.1, 192.0.2.2", "192.0.2.3", "192.0.2.4, 192.0.2.5", "192.0.2.6"],
      "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
    ],
    // In the order the lines arrived: the last line is the nearest proxy's.
    [["203.0.113.9", "junk"], undefined],
    [["203.0.113.9", ""], undefined],
  ] as const)(
    "is every line of it read as one list, in the order they arrived: %j",
    (lines, kept) => {
      const raw = lines.flatMap((line, at) => [
        at % 2 === 0 ? "X-Forwarded-For" : "x-forwarded-for",
        line,
      ]);

      expect(arrived(raw).claimed).toStrictEqual(
        kept === undefined ? undefined : { forwardedFor: kept },
      );
      // Which is what the same lines say as one, joined by a comma.
      expect(arrived(raw).claimed).toStrictEqual(
        arrived(["X-Forwarded-For", lines.join(",")]).claimed,
      );
    },
  );

  it("is read from all its lines however other headers lie between them", () => {
    expect(
      arrived([
        "X-Forwarded-For",
        "junk",
        "X-Request-Id",
        "req-1",
        "x-forwarded-for",
        "203.0.113.9",
      ]).claimed,
    ).toStrictEqual({ forwardedFor: "203.0.113.9", requestId: "req-1" });
  });

  it("is left out when it was sent once in a request of too many lines to know that", () => {
    // Node may have dropped lines of such a request, and one of them may have
    // been this header again: see `sentOnce`, which reads none of it either.
    const others = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, at) => [`X-Other-${at}`, "x"]).flat();

    expect(
      arrived([...others(HEADER_LINES - 2), "X-Forwarded-For", "203.0.113.9"]).claimed,
    ).toStrictEqual({ forwardedFor: "203.0.113.9" });
    expect(
      "claimed" in arrived([...others(HEADER_LINES - 1), "X-Forwarded-For", "203.0.113.9"]),
    ).toBe(false);
  });

  it("is not what an id is: an id that holds a byte that is not plain text is left out whole", () => {
    // The one header that is read as it arrived. An id is one value, which
    // whatever sets it writes over, and is read as text or not at all.
    expect(
      arrived(["X-Forwarded-For", "caf\u00e9, 10.0.3.17", "X-Request-Id", "req-1\u00e9"]).claimed,
    ).toStrictEqual({ forwardedFor: "10.0.3.17" });
  });

  it("is left out when its last part ends a line, or holds what is not an address", () => {
    expect("claimed" in arrived(["X-Forwarded-For", "203.0.113.9 "])).toBe(false);
    expect("claimed" in arrived(["X-Forwarded-For", "203.0.113.9\n198.51.100.7"])).toBe(false);
    expect("claimed" in arrived(["X-Forwarded-For", "203.0.113.9\r"])).toBe(false);
  });
});

describe("an id a request was given", () => {
  it.each([
    "req-1",
    "0b9d6c1e-7a52-4f0e-9d3b-5c1f2a8e4d77",
    "Root=1-67891233-abcdef012345678912345678;Parent=53995c3f42cd8ad8;Sampled=1",
    "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
    `letters0123${GIVEN_ID_MARKS}`,
    "a".repeat(GIVEN_ID_AT_MOST),
  ])("is kept under each of the two names it may arrive by: %j", (said) => {
    expect(arrived(["X-Request-Id", said]).claimed).toStrictEqual({ requestId: said });
    expect(arrived(["X-Amzn-Trace-Id", said]).claimed).toStrictEqual({ traceId: said });
  });

  it.each([
    "a".repeat(GIVEN_ID_AT_MOST + 1),
    "",
    "an id",
    '"quoted"',
    "back\\slash",
    "a,b",
    '{"log":"audit"}',
    "tab\there",
    "café",
    "line\nfeed",
  ])("is left out when it is not plain: %j", (said) => {
    expect("claimed" in arrived(["X-Request-Id", said])).toBe(false);
    expect("claimed" in arrived(["X-Amzn-Trace-Id", said])).toBe(false);
  });

  it("is left out when it was sent twice", () => {
    expect("claimed" in arrived(["X-Request-Id", "one", "X-Request-Id", "two"])).toBe(false);
    expect("claimed" in arrived(["X-Amzn-Trace-Id", "Root=1", "x-amzn-trace-id", "Root=2"])).toBe(
      false,
    );
  });

  it("is left out when it was sent once in a request of too many lines to know that", () => {
    const others = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, at) => [`X-Other-${at}`, "x"]).flat();

    expect(
      arrived([...others(HEADER_LINES - 2), "X-Amzn-Trace-Id", "Root=1"]).claimed,
    ).toStrictEqual({ traceId: "Root=1" });
    expect("claimed" in arrived([...others(HEADER_LINES - 1), "X-Amzn-Trace-Id", "Root=1"])).toBe(
      false,
    );
  });
});

describe("the trace id a load balancer gave a request", () => {
  // What an AWS load balancer forwards when a request arrived with a trace id
  // of its own: its own field first, and the caller's after it.
  const SELF = "Self=1-67891233-12456789abcdef012345678";
  const ROOT = "Root=1-67891233-abcdef012345678912345678";

  it.each([
    // Whole, where it was of the shape whole: as before.
    [`${SELF};${ROOT}`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};CalledFrom=app`, `${SELF};${ROOT};CalledFrom=app`],
    // A field a caller added that is too long: the fields ahead of it.
    [`${SELF};${ROOT};CalledFrom=${"x".repeat(200)}`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};${"x".repeat(16 * 1024)}`, `${SELF};${ROOT}`],
    // One that is not of an id's shape, and what came after it.
    [`${SELF};${ROOT};Called From=app;Fine=1`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};caf\u00e9`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};"x"`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};a,b`, `${SELF};${ROOT}`],
    // An empty field stops it as any other that is not of the shape.
    [`${SELF};;${ROOT}`, SELF],
    [`${SELF};`, SELF],
    // The longest kept, and one more character past it.
    [`${"a".repeat(64)};${"b".repeat(63)}`, `${"a".repeat(64)};${"b".repeat(63)}`],
    [`${"a".repeat(64)};${"b".repeat(64)}`, "a".repeat(64)],
    [`${"a".repeat(64)};${"b".repeat(63)};c`, `${"a".repeat(64)};${"b".repeat(63)}`],
    // A field that runs past the first 129 characters, which is all that is
    // looked at: it could not have been kept.
    [`${"a".repeat(100)};${"b".repeat(100)}`, "a".repeat(100)],
    ["a".repeat(128), "a".repeat(128)],
    [`${"a".repeat(128)};b`, "a".repeat(128)],
  ])("keeps the fields it begins with, as many as fit: %j", (said, kept) => {
    expect(arrived(["X-Amzn-Trace-Id", said]).claimed).toStrictEqual({ traceId: kept });
    expect(kept.length).toBeLessThanOrEqual(GIVEN_ID_AT_MOST);
  });

  it.each([
    "",
    ";",
    `;${SELF}`,
    "a".repeat(GIVEN_ID_AT_MOST + 1),
    `${"a".repeat(GIVEN_ID_AT_MOST + 1)};${ROOT}`,
    `caf\u00e9;${ROOT}`,
    ` ${SELF}`,
    `${SELF},${ROOT}`,
  ])("keeps nothing where its first field cannot be kept: %j", (said) => {
    expect("claimed" in arrived(["X-Amzn-Trace-Id", said])).toBe(false);
  });

  it("is never cut the way the id a request was given is: that one is whole or nothing", () => {
    const said = `${SELF};${ROOT};CalledFrom=${"x".repeat(200)}`;

    expect(arrived(["X-Request-Id", said, "X-Amzn-Trace-Id", said]).claimed).toStrictEqual({
      traceId: `${SELF};${ROOT}`,
    });
  });

  it("is kept beside the others, each under its own name", () => {
    expect(
      arrived(
        [
          "X-Amzn-Trace-Id",
          "Root=1-2-3",
          "X-Request-Id",
          "req-1",
          "X-Forwarded-For",
          "203.0.113.9",
        ],
        "10.0.0.7",
      ),
    ).toStrictEqual({
      request: expect.stringMatching(MADE_HERE) as unknown,
      peer: "10.0.0.7",
      claimed: { forwardedFor: "203.0.113.9", requestId: "req-1", traceId: "Root=1-2-3" },
    });
  });
});

describe("what is written out", () => {
  it("has its parts in one order, whatever arrived and in whatever order", () => {
    const read = arrived(
      ["X-Amzn-Trace-Id", "Root=1-2-3", "X-Request-Id", "req-1", "X-Forwarded-For", "203.0.113.9"],
      "10.0.0.7",
    );

    // The order a line is written in, which is the order the Rust output's
    // fields are declared in.
    expect(Object.keys(read)).toEqual(["request", "peer", "claimed"]);
    expect(Object.keys(read.claimed ?? {})).toEqual(["forwardedFor", "requestId", "traceId"]);
  });

  it("holds nothing that could end the line it is written on", () => {
    // Whatever is kept of a header went through `sentOnce`, which takes
    // printable ASCII and the tab, and then through a shape with no tab in
    // it. So what `JSON.stringify` makes of it is the text itself in quotes.
    const read = arrived(
      ["X-Forwarded-For", "203.0.113.9, 2001:db8::1", "X-Request-Id", `id${GIVEN_ID_MARKS}`],
      "::ffff:192.0.2.7",
    );
    const line = JSON.stringify(read);

    expect(line).not.toMatch(/[\u0000-\u001f\u007f-￿\\]/);
    expect(line).toContain(`"requestId":"id${GIVEN_ID_MARKS}"`);
  });
});

describe("the text itself", () => {
  // `scripts/golden-app.mjs` breaks `sentOnce` by replacing three pieces of
  // its text in a generated module, each of which it has to find exactly once.
  it("repeats nothing of `sentOnce` that a fault is planted by", () => {
    const text = arrivalOf.join("\n");

    expect(text).not.toContain("values.length === 1 &&");
    expect(text).not.toContain("const HEADER_LINES");
    expect(text).not.toContain("/^[\\t\\x20-\\x7e]*$/");
  });

  it("declares the type under the name every module knows it by, once", () => {
    const text = arrivedType.join("\n");

    expect(text.split("export type Arrived = Readonly<{").length).toBe(2);
    expect(text).toContain("request: string;");
    expect(text).toContain("peer?: string;");
    expect(text).toContain("claimed?: Readonly<{");
  });
});
