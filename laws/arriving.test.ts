import { randomUUID } from "node:crypto";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  ADDRESS_AT_LEAST,
  ADDRESS_AT_MOST,
  ARRIVAL_OF,
  FORWARDED_FOR_KEPT,
  GIVEN_ID_AT_MOST,
  arrivalOf,
  sentOnce,
} from "../packages/server-kit/src/index.js";
import type { Gen } from "./kit.js";
import { between, either, holds, listOf, mapped, oneOf, shaped, sometimes } from "./kit.js";

/**
 * What a request says about itself is data in the record of it, and never
 * more than that.
 *
 * A generated service writes a line for each request it puts on record, and
 * the line ends with how the request arrived: an id the service made, the
 * address its connection came from, and what its headers said of either. The
 * first two are the service's own knowledge. The third is text a stranger
 * chose, on its way into a log that somebody will read a line at a time, and
 * search, and count, and one day take to be true.
 *
 * So the claims here are about every request and not the ones somebody
 * thought to write down. Whatever the headers hold, the entry is one line,
 * and the line is the entry. What is kept of the id a header gave is that
 * header's own text, whole, and only when it has the shape and the length its
 * place has. What is kept of a trace id is the fields it begins with, as many
 * as fit: the start is where a load balancer writes, so nothing a caller adds
 * after it can take the balancer's word off the record. What is kept of where
 * a header says the request came from is the addresses its lines, read as one
 * list, end with, five at most: the end is where a proxy writes, so nothing a
 * caller sends ahead of it, on its line or on a line of its own, can take a
 * proxy's word off the record, whatever bytes it is made of. Nothing
 * a header says changes which request this is on record as, or where it is on
 * record as having come from.
 *
 * The text under test is the text every generated routes module holds
 * (`arrivalOf` and the `sentOnce` it reads headers with), compiled and run
 * as it would be there. That each web framework hands it the request's own
 * header lines and socket is asked where a framework is: the golden API's
 * tests and a created project's own. That the Rust output keeps what this
 * keeps, for the same headers, is asked where both are run
 * (`examples/golden-rust/spec/recording.test.ts`).
 */

type Arrived = Readonly<{
  request: string;
  peer?: string;
  claimed?: Readonly<{ forwardedFor?: string; requestId?: string; traceId?: string }>;
}>;

const compiled = ts.transpileModule([...sentOnce, ...arrivalOf].join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;

/** How a request with these header lines arrived, over a connection from this address. */
const arrived = new Function(
  "randomUUID",
  `${compiled}\nreturn (raw, peer) => ${ARRIVAL_OF}(raw, peer);`,
)(randomUUID) as (raw: readonly string[], peer?: string) => Arrived;

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH = "\\";

/**
 * Pieces of a header's value: what a proxy writes, what somebody writes who
 * wants a log to say something else, and what ends a string, a field or a
 * line in one reader or another.
 */
const PIECES: readonly [string, ...string[]] = [
  "203.0.113.9",
  "2001:db8::1",
  "::ffff:192.0.2.7",
  "10.0.0.1",
  ", ",
  ",",
  " ",
  "unknown",
  "req-1",
  "Root=1-67891233-abcdef012345678912345678",
  ";Parent=53995c3f42cd8ad8",
  "0af7651916cd43dd8448eb211c80319c",
  "a",
  "F",
  "9",
  ":",
  ".",
  "_",
  '"',
  "'",
  BACKSLASH,
  `${BACKSLASH}n`,
  `${BACKSLASH}u0022`,
  '","status":200,"peer":"127.0.0.1',
  '{"log":"audit"}',
  "}",
  "[::1]:443",
  "\n",
  "\r\n",
  "\t",
  "\u0000",
  "\u001b[2J",
  "\u007f",
  " ",
  "é",
  " ",
  "‮",
  "﻿",
  "%0d%0a",
  "<script>",
  "$(id)",
  "1.2.3.4, ".repeat(28),
  "a".repeat(64),
];

/** A value made of some of those, end to end: none, one, or a great many. */
const anyValue: Gen<string> = mapped(
  shaped({
    pieces: listOf(oneOf(PIECES), 12),
    // Some of the time, as many again as it takes to pass every bound.
    more: sometimes(15),
  }),
  ({ pieces, more }) => (more ? [...pieces, ...pieces, ...pieces] : pieces).join(""),
);

/** The three a service reads, as they may be written, and some it does not. */
const NAMES: readonly [string, ...string[]] = [
  "x-forwarded-for",
  "X-Forwarded-For",
  "x-request-id",
  "X-Request-Id",
  "X-REQUEST-ID",
  "x-amzn-trace-id",
  "X-Amzn-Trace-Id",
  "forwarded",
  "x-real-ip",
  "x-forwarded-host",
  "authorization",
];

type Request = Readonly<{
  /** Header lines as Node hands them over: a name, its value, a name, its value. */
  raw: readonly string[];
  peer: string | undefined;
}>;

const anyRequest: Gen<Request> = shaped<Request>({
  raw: mapped(
    listOf(shaped({ name: oneOf(NAMES), value: anyValue }), 8),
    // The same line again, some of the time, is among them: a list of a few
    // names drawn from eleven repeats one often.
    (lines) => lines.flatMap(({ name, value }) => [name, value]),
  ),
  peer: either<string | undefined>([
    oneOf<string | undefined>([
      undefined,
      "127.0.0.1",
      "::1",
      "::ffff:198.51.100.7",
      "2001:db8::7",
    ]),
    mapped(between(1, 254), (last) => `10.1.2.${last}`),
  ]),
});

/** The values a request sent under a name, whatever case it was written in. */
const sentAs = (raw: readonly string[], name: string): readonly string[] =>
  raw.flatMap((entry, at) =>
    at % 2 === 0 && entry.toLowerCase() === name ? [raw[at + 1] ?? ""] : [],
  );

const MADE_HERE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * What a header's value has to be for an id to be read from it, or who is
 * calling: printable ASCII, and tabs. Where a request is said to have come
 * from is read whatever the header holds, and this is here to say which of
 * the requests made hold something else.
 */
const PLAIN = /^[\t\x20-\x7e]*$/;

/** An address as one is written: said here again, and not taken from the text under test. */
const AN_ADDRESS = new RegExp(`^[0-9A-Fa-f:.[\\]]{${ADDRESS_AT_LEAST},${ADDRESS_AT_MOST}}$`);

/** What is in one part of a header between its spaces. An address with spaces beside it is one thing. */
const spaced = (part: string): readonly string[] => part.split(" ").filter((bit) => bit !== "");

/** Whether one part of a header is an address, with any spaces beside it. */
const addressed = (part: string): boolean =>
  // Spaces inside it would make two things of it, or none.
  spaced(part).length === 1 && AN_ADDRESS.test(part.split(" ").join(""));

/** Addresses a proxy might add: the ones a private network has, an IPv6 one, the shortest there is. */
const anAddress: Gen<string> = either<string>([
  oneOf([
    "203.0.113.9",
    "2001:db8::1",
    "::ffff:192.0.2.7",
    "::",
    // With the caller's port, as a proxy told to keep it writes them.
    "203.0.113.9:54321",
    "[2001:db8::1]:54321",
    "[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]:65535",
  ]),
  mapped(between(1, 254), (last) => `10.0.3.${last}`),
]);

/**
 * A request that came through proxies: whatever a caller sent, and after it
 * what each proxy added, the nearest last. More proxies some of the time than
 * are kept.
 */
const behindProxies: Gen<Readonly<{ ahead: string; added: readonly string[]; name: string }>> =
  shaped({
    ahead: anyValue,
    added: listOf(anAddress, FORWARDED_FOR_KEPT + 2, 1),
    name: oneOf(["x-forwarded-for", "X-Forwarded-For"]),
  });

/**
 * A request that came through proxies that each add a line of their own:
 * whatever lines a caller sent, and after them a line from each proxy, the
 * nearest last.
 */
const behindLines: Gen<Readonly<{ ahead: readonly string[]; added: readonly string[] }>> = shaped({
  ahead: listOf(anyValue, 3),
  added: listOf(anAddress, FORWARDED_FOR_KEPT + 2, 1),
});

/** One field of a trace id as it may be kept: said here again, and not taken from the text under test. */
const A_FIELD = /^[0-9A-Za-z+./:=@_-]+$/;

/**
 * A trace id as an AWS load balancer forwards it: its own fields first, and
 * whatever a caller sent after them.
 */
const behindBalancer: Gen<Readonly<{ own: string; after: string; name: string }>> = shaped({
  own: oneOf([
    "Root=1-67891233-abcdef012345678912345678",
    "Self=1-67891233-12456789abcdef012345678;Root=1-67891233-abcdef012345678912345678",
  ]),
  after: anyValue,
  name: oneOf(["x-amzn-trace-id", "X-Amzn-Trace-Id"]),
});

/** Many more than a law about schemas: a case here is a function call. */
const MANY = 2000;

describe("how a request arrived, whatever its headers hold", () => {
  it("is one line of plain text, which reads back as what was put on record", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const entry = arrived(raw, peer);
        const line = JSON.stringify(entry);

        // Nothing that ends a line, nothing a terminal acts on, nothing that
        // is not ASCII, and no escape: what is kept needs none to be written.
        expect(line).toMatch(/^[\x20-\x7e]*$/);
        expect(line).not.toContain(BACKSLASH);
        expect(JSON.parse(line)).toStrictEqual(entry);
      },
      MANY,
    );
  });

  it("names the request by an id made here, and never by anything it was sent", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const { request } = arrived(raw, peer);

        expect(request).toMatch(MADE_HERE);
        expect(raw).not.toContain(request);
      },
      MANY,
    );
  });

  it("says where it came from by its connection, and by nothing a header says", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const entry = arrived(raw, peer);

        // The same answer with every header gone, and none where there was
        // no connection: no address is made up out of what was sent.
        expect(entry.peer).toBe(arrived([], peer).peer);
        expect("peer" in entry).toBe(peer !== undefined);
      },
      MANY,
    );
  });

  it("keeps of the id a header gave its own text, whole, and only when it was sent once and is within its bound", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const value = arrived(raw, peer).claimed?.requestId;

        // Not cut short, not joined from two, not tidied: the one value
        // that arrived under that name, or nothing.
        expect(value === undefined || sentAs(raw, "x-request-id").join() === value).toBe(true);
        expect(value === undefined || sentAs(raw, "x-request-id").length === 1).toBe(true);
        expect((value ?? "").length).toBeLessThanOrEqual(GIVEN_ID_AT_MOST);
        expect(value !== "").toBe(true);
      },
      MANY,
    );
  });

  it("keeps of a trace id the fields it begins with, as many as fit, and only of one sent once", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const sent = sentAs(raw, "x-amzn-trace-id");
        const kept = arrived(raw, peer).claimed?.traceId;
        const fields = (sent[0] ?? "").split(";");
        const count = kept === undefined ? 0 : kept.split(";").length;
        const next = fields[count];

        // Only ever of a header sent on one line.
        expect(kept === undefined || sent.length === 1).toBe(true);
        // The very fields it began with, each of an id's shape, within the
        // bound: never one of the middle, never one tidied or cut short.
        expect(kept === undefined || kept === fields.slice(0, count).join(";")).toBe(true);
        expect(fields.slice(0, count).filter((field) => !A_FIELD.test(field))).toEqual([]);
        expect((kept ?? "").length).toBeLessThanOrEqual(GIVEN_ID_AT_MOST);
        expect(kept !== "").toBe(true);
        // And all of them there were to keep: it stopped at the end, at a
        // field of no id's shape, or at one that would not fit.
        expect(
          sent.length !== 1 ||
            next === undefined ||
            !A_FIELD.test(next) ||
            fields.slice(0, count + 1).join(";").length > GIVEN_ID_AT_MOST,
        ).toBe(true);
      },
      MANY,
    );
  });

  it("keeps the fields a load balancer wrote first of a trace id, whatever a caller added after them", async () => {
    await holds(
      behindBalancer,
      ({ own, after, name }) => {
        const kept = arrived([name, `${own};${after}`]).claimed?.traceId ?? "";

        // A caller's own fields can be anything, of any length and of any
        // bytes: the balancer's are on record, whole, ahead of whatever of
        // the caller's fitted.
        expect(kept === own || kept.startsWith(`${own};`)).toBe(true);
        expect(kept.length).toBeLessThanOrEqual(GIVEN_ID_AT_MOST);
      },
      MANY,
    );
  });

  it("keeps of where a header says it came from the addresses that header ends with, as many as it says and no more", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const sent = sentAs(raw, "x-forwarded-for");
        const kept = arrived(raw, peer).claimed?.forwardedFor?.split(", ") ?? [];
        // Every line, in the order they arrived, as one list.
        const parts = sent.join(",").split(",");
        // Whatever bytes it holds, and on however many lines: only an id has
        // to be plain text, and sent once.
        const readable = sent.length > 0;
        // The part just left of what was kept, where there is one.
        const before = parts[parts.length - kept.length - 1];

        // Only ever of a header that was sent.
        expect(kept.length === 0 || readable).toBe(true);
        // Addresses, each of them, and a bounded number: so a bounded line.
        expect(kept.filter((address) => !AN_ADDRESS.test(address))).toEqual([]);
        expect(kept.length).toBeLessThanOrEqual(FORWARDED_FOR_KEPT);
        // The very parts the header ended with, in the order they arrived,
        // with the spaces beside them gone and nothing else changed.
        expect(parts.slice(parts.length - kept.length).map(spaced)).toEqual(
          kept.map((address) => [address]),
        );
        // And all of them there were to keep: it stopped at a part that is
        // no address, or at the start of the header, or at its bound. A
        // header that could be read and has nothing kept did not end with
        // one.
        expect(
          !readable ||
            kept.length === FORWARDED_FOR_KEPT ||
            before === undefined ||
            !addressed(before),
        ).toBe(true);
      },
      MANY,
    );
  });

  it("keeps what the proxies in front added, whatever the caller sent ahead of it", async () => {
    await holds(
      behindProxies,
      ({ ahead, added, name }) => {
        // What proxies that each add to the end make of what a caller sent.
        // An AWS load balancer does that, and so does the front server of a
        // created project.
        const kept = arrived([name, `${ahead}, ${added.join(", ")}`]).claimed?.forwardedFor;
        const nearest = added.slice(-FORWARDED_FOR_KEPT);

        // A caller's own text can be anything, of any length and of any bytes:
        // the addresses added after it are on record, the nearest proxy's
        // last. A header is not thrown away for what is in the part of it
        // that a caller wrote.
        expect(kept?.split(", ").slice(-nearest.length)).toEqual(nearest);
        // Where the proxies alone fill what is kept, nothing of the caller's
        // is on record at all.
        expect(added.length < FORWARDED_FOR_KEPT || kept === nearest.join(", ")).toBe(true);
      },
      MANY,
    );
  });

  it("keeps what the proxies in front added on lines of their own, whatever lines the caller sent ahead", async () => {
    await holds(
      behindLines,
      ({ ahead, added }) => {
        // What proxies that each add a line of their own after whatever
        // arrived make of what a caller sent, on as many lines as they like.
        const kept = arrived([
          ...ahead.flatMap((line) => ["X-Forwarded-For", line]),
          ...added.flatMap((address) => ["x-forwarded-for", address]),
        ]).claimed?.forwardedFor;
        const nearest = added.slice(-FORWARDED_FOR_KEPT);

        expect(kept?.split(", ").slice(-nearest.length)).toEqual(nearest);
        expect(added.length < FORWARDED_FOR_KEPT || kept === nearest.join(", ")).toBe(true);
      },
      MANY,
    );
  });

  it("keeps nothing under a name no header was sent by, and nothing at all of the rest", async () => {
    await holds(
      anyRequest,
      ({ raw, peer }) => {
        const entry = arrived(raw, peer);

        expect(
          Object.keys(entry).filter((key) => !["request", "peer", "claimed"].includes(key)),
        ).toEqual([]);
        expect(
          Object.keys(entry.claimed ?? {}).filter(
            (key) => !["forwardedFor", "requestId", "traceId"].includes(key),
          ),
        ).toEqual([]);
        // An entry with nothing kept says nothing was claimed, and not that
        // something empty was.
        expect(entry.claimed === undefined || Object.keys(entry.claimed).length > 0).toBe(true);
      },
      MANY,
    );
  });

  it("is held against requests that have something to keep, and ones that have what must not be", () => {
    // What the laws above are worth: a generator that never made a header
    // worth keeping would pass every one of them.
    const made = Array.from({ length: MANY }, (_, at) => anyRequest(at * 7919 + 1, 1 + (at % 8)));
    const entries = made.map(({ raw, peer }) => arrived(raw, peer));

    expect(
      entries.filter((entry) => entry.claimed?.forwardedFor !== undefined).length,
    ).toBeGreaterThan(5);
    expect(
      entries.filter((entry) => entry.claimed?.requestId !== undefined).length,
    ).toBeGreaterThan(5);
    expect(entries.filter((entry) => entry.claimed?.traceId !== undefined).length).toBeGreaterThan(
      5,
    );
    expect(entries.filter((entry) => entry.claimed === undefined).length).toBeGreaterThan(5);
    // Headers that could be read and did not end with an address.
    expect(
      made.filter(({ raw }, at) => {
        const sent = sentAs(raw, "x-forwarded-for");

        return sent.length === 1 && entries[at]?.claimed?.forwardedFor === undefined;
      }).length,
    ).toBeGreaterThan(5);
    // Headers sent on more than one line, and of those, ones something was
    // kept of.
    expect(
      made.filter(({ raw }) => sentAs(raw, "x-forwarded-for").length > 1).length,
    ).toBeGreaterThan(5);
    expect(
      made.filter(
        ({ raw }, at) =>
          sentAs(raw, "x-forwarded-for").length > 1 &&
          entries[at]?.claimed?.forwardedFor !== undefined,
      ).length,
    ).toBeGreaterThan(5);
    // Trace ids a balancer wrote first, of which something a caller added
    // after was left off: cut where a field did not fit, or was of no id's
    // shape. The law about those is not one that held because everything
    // fitted.
    expect(
      Array.from({ length: MANY }, (_, at) => behindBalancer(at * 7919 + 1, 1 + (at % 8))).filter(
        ({ own, after, name }) =>
          arrived([name, `${own};${after}`]).claimed?.traceId !== `${own};${after}`,
      ).length,
    ).toBeGreaterThan(5);
    expect(
      made.filter(({ raw }) => raw.some((entry) => /[^\x20-\x7e]/.test(entry))).length,
    ).toBeGreaterThan(5);

    // And the requests that came through proxies: ones a caller sent
    // something readable ahead of, ones a caller made unreadable, and ones
    // that passed more proxies than are kept.
    const through = Array.from({ length: MANY }, (_, at) =>
      behindProxies(at * 7919 + 1, 1 + (at % 8)),
    );

    expect(through.filter(({ ahead }) => ahead !== "" && PLAIN.test(ahead)).length).toBeGreaterThan(
      5,
    );
    expect(through.filter(({ ahead }) => !PLAIN.test(ahead)).length).toBeGreaterThan(5);
    expect(
      through.filter(({ ahead }) => ahead.split(",").some((part) => addressed(part))).length,
    ).toBeGreaterThan(5);
    expect(through.filter(({ added }) => added.length > FORWARDED_FOR_KEPT).length).toBeGreaterThan(
      5,
    );
    expect(through.filter(({ added }) => added.length < FORWARDED_FOR_KEPT).length).toBeGreaterThan(
      5,
    );
  });
});
