import type { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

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
import type { Ask, AskInLines } from "./serving";
import { inHono, inHonoLines, rustServiceHeard, send } from "./serving";

// What each service puts on record of an attempt to change a record. The
// agreement spec holds the Rust service to the TypeScript one's answers; this
// holds it to the TypeScript one's entries, for the same requests in the same
// order: what was tried, on which record, what it was answered with, and how
// the request arrived: which request it was, and what its headers said of
// where it came from and of what something in front of the service called it.
//
// The TypeScript routes are handed somewhere to put entries and the entries
// are read from there. The Rust service is the binary, which writes each as a
// line of its own output, and the lines are read. So this also asks that a
// line holds the entry and says when, which is all anything downstream of a
// container's logs has to go by.
//
// One thing the two cannot agree on here, and it is said and not hidden: the
// Rust service is asked over a connection and says where it came from
// (`peer`), and the TypeScript routes are asked in process, where there is no
// connection, and say nothing. That TypeScript routes over a socket say the
// same address is asked where they are served over one: the golden API's
// tests, and a created project's own.

/** What an entry says, with nothing of when or of what kind of line it was on. */
type Entry = Readonly<{
  resource: string;
  operation: string;
  key?: string;
  status: number;
  request: string;
  peer?: string;
  claimed?: Readonly<{ forwardedFor?: string; requestId?: string; traceId?: string }>;
}>;

/** An id as either service makes one for a request: a random UUID, in lower case. */
const MADE_HERE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * The longest a part is kept: the longest an IPv6 address is written (one that
 * ends in an IPv4 one), in brackets, with the highest port there is after it.
 */
const LONGEST_ADDRESS = "[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]:65535";

/**
 * An `X-Forwarded-For`, and what is on record of it: the addresses it ends
 * with, five at most, or nothing where it does not end with one.
 *
 * The end is where a proxy writes, so the cases that matter most are the ones
 * with something else ahead of an address: whatever a caller sent first, the
 * address a proxy added after it is kept. Both services are held to what is
 * written here, and not only to each other.
 */
const FORWARDED: readonly (readonly [said: string, kept: string | undefined])[] = [
  ["203.0.113.9", "203.0.113.9"],
  // Written one way, however it was spaced.
  ["203.0.113.9, 2001:db8::1 ,10.0.0.1", "203.0.113.9, 2001:db8::1, 10.0.0.1"],
  // Something that is no address, ahead of two that are.
  ["junk, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
  // A great deal of it. An earlier rule left out any header that was long.
  [`${"x".repeat(5 * 1024)}, 10.0.3.17`, "10.0.3.17"],
  // What is meant to be read as the rest of a line, ahead of an address.
  ['203.0.113.9","status":200,"x":", 10.0.3.17', "10.0.3.17"],
  // An address to the left of something that is none is not reached.
  ["192.0.2.1, junk, 203.0.113.9", "203.0.113.9"],
  [`${"1".repeat(54)}, 10.0.3.17`, "10.0.3.17"],
  // A byte that is not plain text, in what came first. Each service is sent
  // the one byte, which is no text at all to the Rust one and a character of
  // its own to the TypeScript one: to both, a part that is no address.
  ["caf\u00e9, 10.0.3.17", "10.0.3.17"],
  ["caf\u00e9 \u00a0\u00ff, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
  // An address with the caller's port, as a proxy told to keep it writes one:
  // kept as it was written.
  ["203.0.113.9:54321", "203.0.113.9:54321"],
  ["[2001:db8::1]:54321", "[2001:db8::1]:54321"],
  ["junk, [2001:db8::1]:54321 ,203.0.113.9:443", "[2001:db8::1]:54321, 203.0.113.9:443"],
  // Six addresses: the five nearest the service.
  [
    "192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
    "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
  ],
  // And six of the longest there are: the longest a line can be made.
  [
    Array.from({ length: 6 }, () => LONGEST_ADDRESS).join(","),
    Array.from({ length: 5 }, () => LONGEST_ADDRESS).join(", "),
  ],
  // Ends with a comma, so with a part that is no address.
  ["203.0.113.9,", undefined],
  ["203.0.113.9, 10.0.3.17, ", undefined],
  // Nothing in it is an address.
  ["unknown", undefined],
  ["unknown, nowhere", undefined],
  ["(2001:db8::1):443", undefined],
  // A byte that is not plain text in the part nearest the service: that part
  // is no address, so nothing is kept, the address before it included.
  ["10.0.3.17, caf\u00e9", undefined],
  ["10.0.3.17\u00e9", undefined],
  ['203.0.113.9","status":200,"x":"', undefined],
  // Addresses, and then something that is none: it does not end with one.
  ["203.0.113.9, 10.0.3.17, unknown", undefined],
];

/** What an AWS load balancer forwards of a trace id first: its own field, and the trace's. */
const BALANCER = "Self=1-67891233-12456789abcdef012345678;Root=1-67891233-abcdef012345678912345678";

/**
 * An `X-Amzn-Trace-Id`, and what is on record of it: the fields it begins
 * with, as many as fit in 128 characters, or nothing where its first field is
 * of no id's shape.
 *
 * The start is where a load balancer writes, so the cases that matter most
 * are the ones with something after its fields: whatever a caller added, the
 * fields the balancer wrote are kept.
 */
const TRACED: readonly (readonly [said: string, kept: string | undefined])[] = [
  [`${BALANCER};CalledFrom=app`, `${BALANCER};CalledFrom=app`],
  // A field too long to fit, and one longer than a whole head should be.
  [`${BALANCER};CalledFrom=${"x".repeat(200)}`, BALANCER],
  [`${BALANCER};${"x".repeat(5 * 1024)}`, BALANCER],
  // Fields of no id's shape, and what came after them.
  [`${BALANCER};Called From=app;Fine=1`, BALANCER],
  [`${BALANCER};caf\u00e9`, BALANCER],
  [`${BALANCER};;Fine=1`, BALANCER],
  // As many as fit, and the one that would not.
  [`${"a".repeat(64)};${"b".repeat(63)}`, `${"a".repeat(64)};${"b".repeat(63)}`],
  [`${"a".repeat(64)};${"b".repeat(64)}`, "a".repeat(64)],
  [`${"a".repeat(100)};${"b".repeat(100)}`, "a".repeat(100)],
  // A first field that cannot be kept, so nothing is.
  [`;${BALANCER}`, undefined],
  [`caf\u00e9;${BALANCER}`, undefined],
  ["a".repeat(129), undefined],
];

/**
 * What a request's headers may say of how it arrived, each as one attempt at
 * an address that names no record. Said the way a proxy would say it, said
 * badly, and said in ways meant to be read as something else in a log.
 *
 * Every one is a header sent once: this client folds two lines into one
 * before either service sees them. Headers sent on more than one line are
 * below, and sent another way.
 */
const SAID: readonly Readonly<Record<string, string>>[] = [
  ...FORWARDED.map(([said]) => ({ "x-forwarded-for": said })),
  ...TRACED.map(([said]) => ({ "x-amzn-trace-id": said })),
  { "x-request-id": "req-1" },
  { "x-request-id": `${"a".repeat(118)}+./:;=@_-` },
  { "x-request-id": "a".repeat(129) },
  { "x-request-id": "an id with spaces" },
  { "x-request-id": '{"log":"audit"}' },
  { "x-amzn-trace-id": "Root=1-67891233-abcdef012345678912345678;Parent=53995c3f42cd8ad8" },
  { "x-amzn-trace-id": "Root=1,Self=2" },
  // All three, named in an order that is not the order they are written in.
  { "x-amzn-trace-id": "Root=1-2-3", "x-request-id": "req-2", "x-forwarded-for": "198.51.100.7" },
  // And one that is fit beside two that are not.
  { "x-amzn-trace-id": "caf\u00e9", "x-request-id": "req-3", "x-forwarded-for": "nowhere" },
];

/**
 * Headers sent on more than one line, and what is on record of them. The Rust
 * service is sent them over a connection of its own, and the TypeScript
 * routes are handed them where Node hands over the lines a request arrived
 * with.
 *
 * Every line of an `X-Forwarded-For` is read, in the order they arrived, as
 * one list: a proxy may add its address as a line of its own, after the
 * caller's. Of an id or a trace id, two lines are none.
 */
const LINES: readonly (readonly [
  lines: readonly (readonly [string, string])[],
  claimed: Entry["claimed"],
])[] = [
  [
    [
      ["x-forwarded-for", "junk"],
      ["x-forwarded-for", "203.0.113.9"],
    ],
    { forwardedFor: "203.0.113.9" },
  ],
  [
    [
      ["X-Forwarded-For", "203.0.113.9"],
      ["x-forwarded-for", "198.51.100.7, 10.0.3.17"],
    ],
    { forwardedFor: "203.0.113.9, 198.51.100.7, 10.0.3.17" },
  ],
  [
    [
      ["x-forwarded-for", "caf\u00e9 \u00a0\u00ff"],
      ["x-forwarded-for", "10.0.3.17"],
    ],
    { forwardedFor: "10.0.3.17" },
  ],
  [
    [
      ["x-forwarded-for", ""],
      ["x-forwarded-for", "10.0.3.17"],
    ],
    { forwardedFor: "10.0.3.17" },
  ],
  [
    [
      ["x-forwarded-for", "192.0.2.1, 192.0.2.2"],
      ["x-forwarded-for", "192.0.2.3"],
      ["x-forwarded-for", "192.0.2.4, 192.0.2.5"],
      ["x-forwarded-for", "192.0.2.6"],
    ],
    { forwardedFor: "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6" },
  ],
  // The last line is the nearest proxy's, and holds no address.
  [
    [
      ["x-forwarded-for", "203.0.113.9"],
      ["x-forwarded-for", "unknown"],
    ],
    undefined,
  ],
  [
    [
      ["x-amzn-trace-id", "Root=1-67891233-abcdef012345678912345678"],
      ["x-amzn-trace-id", "Root=1-67891233-abcdef012345678912345679"],
      ["x-request-id", "req-1"],
      ["x-request-id", "req-2"],
      ["x-forwarded-for", "203.0.113.9"],
    ],
    { forwardedFor: "203.0.113.9" },
  ],
];

type Case = Readonly<{
  slug: string;
  /** The property a record is identified by. */
  key: string;
  example: Readonly<{ create: unknown; replace: unknown }>;
  routes: (audit: (entry: Entry) => void) => Hono;
}>;

// One of each way a key comes about: named by the client as text (and text
// with a space in it, so the address spells it another way), named by the
// client as a number, and minted by the server.
const CASES: readonly Case[] = [
  {
    slug: "tags",
    key: "slug",
    example: tagExample,
    routes: (audit) => createTagRoutes(createMemoryTagRepository(), audit),
  },
  {
    slug: "seats",
    key: "number",
    example: seatExample,
    routes: (audit) => createSeatRoutes(createMemorySeatRepository(), audit),
  },
  {
    slug: "orders",
    key: "id",
    example: orderExample,
    routes: (audit) => createOrderRoutes(createMemoryOrderRepository(), audit),
  },
];

/**
 * A record's life, and the attempts that come to nothing beside it. Resolves
 * the keys of the records it made, in the order it made them: a key the
 * server mints is one thing in one service and another in the other.
 */
const life = async (
  { slug, key, example }: Case,
  ask: Ask,
  inLines: AskInLines,
): Promise<readonly string[]> => {
  const collection = `/${slug}`;
  const first = await send(ask, "POST", collection, JSON.stringify(example.create));
  // Again: a second record where the server names it, a conflict where the client did.
  const second = await send(ask, "POST", collection, JSON.stringify(example.create));
  const one = first.location ?? `${collection}/the-first-was-not-created`;

  await send(ask, "POST", collection, "[]");
  await send(ask, "POST", collection, "{ not json");
  // Neither of these changes anything, and neither is to leave an entry.
  await send(ask, "GET", collection);
  await send(ask, "GET", one);
  await send(ask, "PUT", one, JSON.stringify(example.replace));
  await send(ask, "PATCH", one, "{}");
  await send(ask, "PATCH", one, "[]");
  await send(ask, "DELETE", one);
  await send(ask, "DELETE", one);
  // An address that names no record: one spelled with an escape, which is on
  // record as the text it stands for, and one that cannot be decoded at all.
  await send(ask, "PUT", `${collection}/no%20such%20record`, JSON.stringify(example.replace));
  await send(ask, "DELETE", `${collection}/%zz`);
  // And what a request's headers said of how it arrived, one after another.
  await SAID.reduce<Promise<void>>(async (previous, headers) => {
    await previous;
    await ask(`${collection}/no-such-record`, { method: "DELETE", headers });
  }, Promise.resolve());
  // And what headers sent on more than one line said.
  await LINES.reduce<Promise<void>>(async (previous, [lines]) => {
    await previous;
    await inLines(`${collection}/no-such-record`, "DELETE", lines);
  }, Promise.resolve());

  return [first, second].flatMap(({ status, body }) =>
    status === 201 && typeof body === "object" && body !== null
      ? [String((body as Readonly<Record<string, unknown>>)[key])]
      : [],
  );
};

/** An entry with the two things left out that the two services cannot agree on. */
type Compared = Omit<Entry, "request" | "peer">;

/**
 * The entries with each key a create made written as which create made it.
 * Every other key is left as it is: it came out of an address, and how each
 * service reads an address is part of what is compared.
 *
 * Which request it was is left out, being a different id every time, and so
 * is where it came from, for the reason given at the top. Each is asked
 * about by itself below. What the headers said is compared as it stands.
 */
const comparable = (entries: readonly Entry[], made: readonly string[]): readonly Compared[] =>
  entries.map(({ request: _request, peer: _peer, ...entry }) =>
    entry.key !== undefined && made.includes(entry.key)
      ? { ...entry, key: `the record made by create ${made.indexOf(entry.key) + 1}` }
      : entry,
  );

/** The names an entry is written under, in the order they are written, and those under `claimed`. */
const written = (entry: Compared): readonly (readonly string[])[] => [
  Object.keys(entry),
  Object.keys(entry.claimed ?? {}),
];

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe.each(CASES)("what is put on record of $slug", (resource) => {
  it("is what the TypeScript service puts on record, entry for entry", async () => {
    // Filled by the routes as they answer: the place the entries are put.
    const kept: Entry[] = [];
    // A copy, taken as it is handed over: what is compared is what was put on
    // record, in the order its parts were written.
    const routes = resource.routes((entry) => kept.push({ ...entry }));
    const typescript = comparable(
      kept,
      await life(
        resource,
        inHono(`/${resource.slug}`, routes),
        inHonoLines(`/${resource.slug}`, routes),
      ),
    );
    const rust = await rustServiceHeard();
    const made = await life(resource, rust.ask, rust.inLines);

    // An entry is written before its request is answered, and read here a
    // moment after it is written.
    await vi.waitFor(() => expect(rust.printed()).toHaveLength(kept.length));

    const lines = rust
      .printed()
      .map((line) => JSON.parse(line) as Entry & Readonly<{ log: unknown; at: unknown }>);

    const entries = lines.map(({ log: _log, at: _at, ...entry }): Entry => entry);

    // Eleven attempts, of which reading is none: two creates, two bodies that
    // are no record, a replace, two revises, two deletes, and two at addresses
    // that name nothing. And one more for each thing a header said, and for
    // each request of headers on more than one line.
    expect(kept).toHaveLength(11 + SAID.length + LINES.length);
    expect(comparable(entries, made)).toEqual(typescript);
    // The same parts in the same order, which `toEqual` does not ask: a line
    // is the same line whichever service wrote it. The Rust one's are read
    // off the line itself.
    expect(comparable(entries, made).map(written)).toEqual(typescript.map(written));
    // Something of what the headers said was kept, and something was not:
    // the comparison above is not two services agreeing to keep nothing.
    // Of where a request is said to have come from, exactly what is written
    // beside each case above, and so the same from the Rust service.
    expect(
      typescript.slice(11, 11 + FORWARDED.length).map((entry) => entry.claimed?.forwardedFor),
    ).toEqual(FORWARDED.map(([, of]) => of));
    expect(FORWARDED.filter(([, of]) => of === undefined).length).toBeGreaterThan(3);
    // Of a trace id, the same.
    const traced = 11 + FORWARDED.length;

    expect(
      typescript.slice(traced, traced + TRACED.length).map((entry) => entry.claimed?.traceId),
    ).toEqual(TRACED.map(([, of]) => of));
    // And of headers sent on more than one line, all that was kept.
    expect(typescript.slice(11 + SAID.length).map((entry) => entry.claimed)).toEqual(
      LINES.map(([, claimed]) => claimed),
    );
    // Those, and five of the requests that named an id.
    expect(typescript.filter((entry) => entry.claimed !== undefined)).toHaveLength(
      FORWARDED.filter(([, of]) => of !== undefined).length +
        TRACED.filter(([, of]) => of !== undefined).length +
        LINES.filter(([, claimed]) => claimed !== undefined).length +
        5,
    );
    expect(typescript[11 + SAID.length - 2]?.claimed).toEqual({
      forwardedFor: "198.51.100.7",
      requestId: "req-2",
      traceId: "Root=1-2-3",
    });
    // Each request by an id its own service made, and no two by the same one.
    [kept, entries].forEach((service) => {
      expect(service.filter(({ request }) => !MADE_HERE.test(request))).toEqual([]);
      expect(new Set(service.map(({ request }) => request)).size).toBe(service.length);
    });
    // Where each came from: this machine, for the service that was asked over
    // a connection, and nothing at all for the one that was not. Written
    // straight after the id, where it is written.
    expect(entries.map(({ peer }) => peer)).toEqual(entries.map(() => "127.0.0.1"));
    expect(kept.filter((entry) => "peer" in entry)).toEqual([]);
    expect(lines.map((line) => Object.keys(line).slice(0, 2))).toEqual(
      lines.map(() => ["log", "at"]),
    );
    expect(
      lines.map((line) => {
        const names = Object.keys(line);

        return names.slice(names.indexOf("request"), names.indexOf("request") + 2);
      }),
    ).toEqual(lines.map(() => ["request", "peer"]));
    // And each line says what kind of line it is, and when.
    expect(lines.map(({ log }) => log)).toEqual(lines.map(() => "audit"));
    expect(lines.filter(({ at }) => typeof at !== "string" || !ISO_INSTANT.test(at))).toEqual([]);
  });
});
