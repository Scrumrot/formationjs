import { writeFileSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import {
  bookExample,
  createBookRoutes,
  createMemoryBookRepository,
} from "../../golden-api/src/generated/books";
import {
  createDeviceRoutes,
  createMemoryDeviceRepository,
  deviceExample,
} from "../../golden-api/src/generated/devices";
import {
  createMemoryOrderRepository,
  createOrderRoutes,
  orderExample,
} from "../../golden-api/src/generated/orders";
import {
  createMemoryProductRepository,
  createProductRoutes,
  productExample,
} from "../../golden-api/src/generated/products";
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
import {
  createMemoryOddityRepository,
  createOddityRoutes,
  oddityExample,
} from "../typescript/oddities";
import { createMemoryTokenRepository, createTokenRoutes, tokenExample } from "../typescript/tokens";
import { createMemoryVisitRepository, createVisitRoutes, visitExample } from "../typescript/visits";
import type { Answer, Ask, AskInLines } from "./serving";
import {
  DATABASE_URL,
  dropSchemas,
  inHono,
  inHonoLines,
  inMemory,
  inPostgres,
  isBuilt,
  rustService,
  rustServiceHeard,
  send,
  sendHeld,
} from "./serving";

// The same schema, generated twice: once as a TypeScript service, once as a
// Rust one. This spec asks both the same things, several thousand of them,
// and holds the Rust service to the TypeScript one's answer: the status, the
// address a created record is said to live at, and the body down to the
// wording of each issue.
//
// The TypeScript side is the reference because it has a validator library
// behind it, and has its own spec (examples/golden-api) saying what it should
// answer. The Rust side restates every rule in generated code, and this is
// what checks the restatement. It does so without knowing what a rule is:
//
// - Every value of a resource's example is replaced, one at a time, by each of
//   a set of values chosen to sit on the edges validators disagree about (a
//   whole number written as a fraction, text one emoji long, the 30th of
//   February), on a create and again on a replace.
// - A record is taken through a life (created twice, listed in pages, read
//   under another spelling of its key, replaced, deleted, created again) and
//   the two transcripts are compared, with what each server made up for
//   itself numbered in the order it first appeared.
// - Bodies are sent that are no record at all, down to bytes that are not text.
//
// Where the two do differ, the difference is at the end of this file, by
// name, with what each side says. That list is the whole of it: anything else
// is a failure here.
//
// All of it is asked of the Rust service twice: keeping its records in
// memory, and keeping them in a Postgres server, through the repository and
// the table generated for one. The TypeScript side stays in memory both
// times. Its own spec already holds its two repositories to each other, so
// what is new here is the Rust statements: whether a cast, a `to_char` and a
// column's blank mean what the in-memory repository means.

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** Stands where a body has nothing at all: the property left out, not null. */
const ABSENT = Symbol("absent");

/**
 * Stands where a resource's list has no cursor in any order: said of the
 * orders themselves, where a list of fields could only name the sorts.
 */
const EVERY_ORDER = "every order";

// Two characters that the two ways of comparing text put in opposite orders.
// By code point the first comes after the second. By the units JavaScript
// holds text in it comes before, because it is held as a pair that starts at
// U+D83D. A list that is in the order of some text is in the first of those,
// which is the one a database's "C" collation and a Rust `str` have.
const EMOJI = String.fromCodePoint(0x1f600);
const HALFWIDTH = String.fromCodePoint(0xffee);

/**
 * Stands where a body says `-0`. It cannot be the number itself:
 * `JSON.stringify` writes minus zero as `0`, so a body made that way never
 * sends one. `sentAs` writes it in.
 */
const MINUS_ZERO = "(minus zero)";

type Agreed = Readonly<{
  slug: string;
  /** The TypeScript service: the generated Hono routes over an empty in-memory repository. */
  typescript: () => Ask;
  example: Readonly<{ create: unknown; replace: unknown }>;
  /** The record's fields each server fills for itself, with values of its own: a key it mints, the moments it stamps. */
  made: readonly string[];
  /** The field a record is addressed by. */
  key: string;
  /** A second key, where the client mints it: a second record needs one. */
  another?: Json;
  /** A key no record is stored under. */
  missing: string;
  /** Bodies for what the example has no value at, each the example with something put in. */
  extra?: readonly Readonly<Record<string, Json>>[];
  /**
   * Records to put in order beside the example's own: each is the example
   * with these put in, or taken out. They are chosen for where two orders
   * part: text that a code point and a UTF-16 unit order differently, a uuid
   * in capitals, 0 beside -0, two instants inside one millisecond, a number
   * that text would put elsewhere. Each field also has a record that holds
   * nothing in it wherever the schema lets one, and two that hold the same.
   */
  ordered: readonly Readonly<Record<string, Json | typeof ABSENT>>[];
  /**
   * The fields a list sorted by has no cursor: text the schema gives no
   * `maxLength`, or one over 256. Or every order there is, the list's own
   * included, where that is so of the key: a place holds the key in every
   * order. Read off the schema by hand, so that the two services are held to
   * the schema and not only to each other.
   */
  byOffset: readonly string[] | typeof EVERY_ORDER;
}>;

const RESOURCES: readonly Agreed[] = [
  {
    slug: "orders",
    typescript: () => inHono("/orders", createOrderRoutes(createMemoryOrderRepository())),
    example: orderExample,
    made: ["id"],
    key: "id",
    missing: "00000000-0000-4000-8000-000000000000",
    extra: [
      { metadata: null },
      { metadata: { a: "b" } },
      { metadata: [1, null, { c: [] }] },
      { metadata: "a\u0000b" },
      { metadata: { "a\u0000": 1 } },
      { unknown: "left out", customer: { name: "A", email: "a@b.co", also: "left out" } },
    ],
    ordered: [
      {
        currency: "GBP",
        priority: 1,
        // This and the next are one millisecond, and a database holds both
        // to the microsecond.
        placedAt: "2030-01-18T09:30:00.1231Z",
        deliverBy: null,
        express: true,
        discount: ABSENT,
        notes: EMOJI,
        // A capital, which comes before every small letter.
        reference: "First reference",
      },
      {
        currency: "USD",
        priority: ABSENT,
        placedAt: "2030-01-18T09:30:00.1234Z",
        deliverBy: "2030-01-02",
        express: true,
        discount: 97,
        notes: HALFWIDTH,
        reference: ABSENT,
      },
      // The example's own again in everything but these, for the ties.
      { placedAt: "2030-01-18T09:30:00.122Z", notes: ABSENT },
    ],
    // Up to a thousand characters. `reference` is held to forty, and has one.
    byOffset: ["notes"],
  },
  {
    slug: "products",
    typescript: () => inHono("/products", createProductRoutes(createMemoryProductRepository())),
    example: productExample,
    made: ["createdAt", "updatedAt"],
    key: "sku",
    another: "ZZ-9",
    missing: "NOWHERE",
    extra: [{ createdAt: "2001-01-01T00:00:00.000Z", updatedAt: 5 }],
    ordered: [
      { sku: "ZZ-9", name: EMOJI, price: 0, stock: ABSENT, status: "draft", releasedOn: null },
      // The same price as the one before, and the key that comes first.
      { sku: "AB-0", name: HALFWIDTH, price: MINUS_ZERO, status: "retired" },
      { sku: "ABC-1", price: 0.5, releasedOn: ABSENT },
    ],
    // A name is held to 120 characters: every order here has a cursor.
    byOffset: [],
  },
  {
    slug: "books",
    typescript: () => inHono("/books", createBookRoutes(createMemoryBookRepository())),
    example: bookExample,
    // Numbered by the server, and so the same numbers on both: nothing to tell apart.
    made: [],
    key: "id",
    missing: "999999",
    extra: [{ id: 77 }, { shelf: { aisle: "A", position: null } }],
    ordered: [
      { title: EMOJI, isbn: "0000000000000", pages: null },
      { title: HALFWIDTH, pages: ABSENT },
      { pages: 10 },
    ],
    // A pattern holds an ISBN to thirteen digits, and no length is read off a
    // pattern.
    byOffset: ["title", "isbn"],
  },
  {
    slug: "devices",
    typescript: () => inHono("/devices", createDeviceRoutes(createMemoryDeviceRepository())),
    example: deviceExample,
    made: [],
    key: "id",
    // With letters in it, which the example's own key has none of: a uuid in
    // capitals is the same uuid, and one that is all digits cannot show it.
    another: "abcdef12-3333-4333-8333-00000000000f",
    missing: "00000000-0000-4000-8000-000000000000",
    extra: [{ reading: null }, { reading: 0 }, { reading: "" }, { reading: [[[]]] }],
    ordered: [
      {
        id: "abcdef12-3333-4333-8333-00000000000f",
        name: EMOJI,
        frequency: 868000000,
        interval: 15,
        // In capitals: as the text it was sent as it would come before every
        // uuid in small letters, and as the uuid it is it comes last.
        pairedWith: "FFFFFFFF-1111-4111-8111-000000000006",
        seenAt: "2030-01-21T09:30:00.0004Z",
      },
      {
        id: "ABCDEF12-3333-4333-8333-00000000000E",
        name: HALFWIDTH,
        frequency: ABSENT,
        pairedWith: "aaaaaaaa-1111-4111-8111-000000000006",
        seenAt: ABSENT,
      },
      { id: "00000000-3333-4333-8333-00000000000d", seenAt: "2030-01-21T09:30:00.0001Z" },
    ],
    byOffset: ["name"],
  },
  {
    slug: "seats",
    typescript: () => inHono("/seats", createSeatRoutes(createMemorySeatRepository())),
    example: seatExample,
    made: [],
    key: "number",
    another: 7,
    missing: "999999",
    // Keys that are numbers, and that text would order otherwise: 10 before 7.
    ordered: [
      { number: 7, label: EMOJI },
      { number: 3, label: HALFWIDTH },
      { number: 10, label: ABSENT },
      { number: 2 },
    ],
    byOffset: ["label"],
  },
  {
    slug: "tags",
    typescript: () => inHono("/tags", createTagRoutes(createMemoryTagRepository())),
    example: tagExample,
    made: [],
    key: "slug",
    // A capital, so that it comes before the first by code point and after it
    // in a dictionary: a list of text keys is in the first of those orders.
    another: "Zulu tag/with a slash",
    missing: "nowhere",
    // The two characters as keys too: what breaks a tie is the order of the
    // keys, and that is by code point as well.
    ordered: [
      { slug: "Zulu tag/with a slash", 名前: EMOJI, display_name: ABSENT },
      { slug: EMOJI, 名前: HALFWIDTH, displayName: ABSENT },
      { slug: HALFWIDTH, 名前: ABSENT },
    ],
    // A slug has no maximum, and a place holds the key in every order: so no
    // order has a cursor, not the list's own and not a sort by the slug.
    byOffset: EVERY_ORDER,
  },
  {
    slug: "oddities",
    typescript: () => inHono("/oddities", createOddityRoutes(createMemoryOddityRepository())),
    example: oddityExample,
    made: ["id", "createdOn", "modifiedAt"],
    key: "id",
    missing: "00000000-0000-4000-8000-000000000000",
    extra: [
      { fields: { self: true, any: null } },
      { fields: { self: true, any: { deep: [null] } } },
      { fields: { self: true, crate: null, when: "2030-01-21T09:30:00.123456Z" } },
      { status: "seen", audit: "mine", id: "11111111-1111-4111-8111-000000000001" },
      // A pattern that names letters is read a character at a time. Read by
      // halves, the Rust service found no letter in the first, and refused
      // the second for the half of an emoji left over.
      { letters: "\u{20000}a" },
      { letters: `a${EMOJI}` },
      { letters: `ab${EMOJI}` },
      { letters: EMOJI },
    ],
    ordered: [
      {
        type: "done",
        path: EMOJI,
        value: -7,
        pair: ABSENT,
        ratio: 0.5,
        level: 0.5,
        maybe: null,
        flag: true,
        mode: "slow",
        retries: null,
        label: HALFWIDTH,
        weight: 0,
        active: false,
        "-rank": 5,
        // A field of the record, named as the least of a range of `value` is
        // asked for. This record holds 9 in it and -7 in `value`, so a list
        // asked for `value.from=3` that had this record on it would be one
        // narrowed by the field, and not to the range.
        "value.from": 9,
      },
      {
        type: "in_progress",
        path: HALFWIDTH,
        value: ABSENT,
        pair: EMOJI,
        maybe: "FFFFFFFF-1111-4111-8111-000000000012",
        retries: 10,
        label: EMOJI,
        weight: MINUS_ZERO,
        "-rank": ABSENT,
      },
      // What is left out here the schema has a default for: no blank, and a
      // tie with the example where the default is the example's own value.
      {
        maybe: "aaaaaaaa-1111-4111-8111-000000000012",
        retries: ABSENT,
        label: ABSENT,
        weight: ABSENT,
        "-rank": -1,
      },
    ],
    // `path` is held to five characters, and each choice among words is as
    // long as its longest word.
    byOffset: ["pair", "label", "audit", "letters"],
  },
  // The least a schema can say. Neither has a value a client sends, so there
  // is nothing to replace with a stand-in, and what is asked of them is the
  // life: a create that inserts no value, and a replace that sets nothing but
  // the moment it happened, or nothing at all.
  {
    slug: "visits",
    typescript: () => inHono("/visits", createVisitRoutes(createMemoryVisitRepository())),
    example: visitExample,
    made: ["createdAt", "updatedAt"],
    key: "id",
    missing: "999999",
    extra: [{ id: 5, createdAt: "2001-01-01T00:00:00.000Z" }, { anything: "at all" }],
    // Nothing a client sends: four records, told apart by what the server made.
    ordered: [{}, {}, {}],
    byOffset: [],
  },
  {
    slug: "tokens",
    typescript: () => inHono("/tokens", createTokenRoutes(createMemoryTokenRepository())),
    example: tokenExample,
    made: ["id"],
    key: "id",
    missing: "00000000-0000-4000-8000-000000000000",
    extra: [{ id: "11111111-1111-4111-8111-000000000001" }],
    ordered: [{}, {}, {}],
    byOffset: [],
  },
];

/** Where the Rust service keeps what it is sent: always in memory, and in Postgres where a server is named. */
const STORAGES = [inMemory, ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)])];

type Path = readonly (string | number)[];

/** Every place in a value where another value could stand: each property and each item, at any depth. */
const placesIn = (value: Json, at: Path = []): readonly Path[] =>
  Array.isArray(value)
    ? value.flatMap((item: Json, index) => [[...at, index], ...placesIn(item, [...at, index])])
    : typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([key, item]) => [
          [...at, key],
          ...placesIn(item, [...at, key]),
        ])
      : [];

/** The value with what is at one place replaced, or left out altogether. */
const withAt = (value: Json, [head, ...rest]: Path, put: Json | typeof ABSENT): Json => {
  if (head === undefined) return put === ABSENT ? null : put;

  if (Array.isArray(value)) {
    return value.flatMap((item: Json, index) =>
      index !== head
        ? [item]
        : rest.length === 0 && put === ABSENT
          ? []
          : [withAt(item, rest, put)],
    );
  }

  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, item]) =>
        key !== head
          ? [[key, item]]
          : rest.length === 0 && put === ABSENT
            ? []
            : [[key, withAt(item, rest, put)]],
      ),
    );
  }

  return value;
};

/**
 * What each value of an example is replaced by. Chosen for the edges: where
 * a kind of value begins and ends, and where two readings of one rule part.
 */
const STAND_INS: readonly (Json | typeof ABSENT)[] = [
  ABSENT,
  null,
  true,
  false,
  0,
  -0,
  1,
  -1,
  2,
  3,
  4,
  5,
  9,
  10,
  0.5,
  1.5,
  2.5,
  0.25,
  0.75,
  1e-7,
  0.30000000000000004,
  99.5,
  100,
  100.5,
  100000,
  100001,
  868000000,
  2400000000,
  2 ** 53 - 1,
  2 ** 53,
  -(2 ** 53),
  1e21,
  "",
  " ",
  "a",
  "b",
  "ab",
  "abc",
  "abcde",
  "abcdef",
  "ABC",
  "ABC-1",
  "abc-1",
  "x".repeat(32),
  "x".repeat(33),
  "x".repeat(120),
  "x".repeat(121),
  "x".repeat(1000),
  "x".repeat(1001),
  "\u{1F600}",
  "a\u{1F600}",
  "\u{1F600}\u{1F600}",
  "\u{1F600}".repeat(5),
  "\u{1F600}".repeat(6),
  "é",
  "é",
  "٣",
  "a\u0000b",
  "USD",
  "usd",
  "draft",
  "fast",
  "auto",
  "in-progress",
  "in_progress",
  "1",
  "true",
  "null",
  "a@b.co",
  "a@b",
  ".a@b.co",
  "a..b@c.de",
  "A_'+-.x@x-y.z.com",
  "ü@b.co",
  "http://x",
  " http://x ",
  "http://x/a\tb",
  "x",
  "a:b",
  "//x",
  "http://",
  "http://1.2.3.4.5",
  "﻿http://x",
  "http://x\u0085",
  "2026-02-28",
  "2026-02-29",
  "2024-02-29",
  "2026-2-1",
  "0000-01-01",
  "2026-11-27T22:30:00Z",
  "2026-11-27T22:30:00.5Z",
  "2026-11-27T22:30:00.1239995Z",
  "2026-12-31T23:59:59.9999996Z",
  "2026-11-27T22:30:00.123456789123Z",
  "2026-11-27T22:30:00+01:00",
  "2026-11-27T22:30:00",
  "2026-11-27T22:30Z",
  "2026-11-27t22:30:00z",
  "2026-02-30T00:00:00Z",
  "0000-01-01T00:00:00Z",
  // The last second there is a spelling for, and a fraction that is a whole
  // second once it is kept to a millionth: the year 10000, stored. And the
  // last moment that is not.
  "9999-12-31T23:59:59.9999995Z",
  "9999-12-31T23:59:59.9999994Z",
  "11111111-1111-4111-8111-000000000001",
  "ABCDEF12-1111-4111-8111-000000000001",
  "11111111-1111-9111-8111-000000000001",
  "00000000-0000-0000-0000-000000000000",
  "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
  "not-a-uuid",
  "9780441172719",
  "978044117271",
  ".",
  "..",
  "a/b",
  "50%",
  [],
  [1],
  ["a"],
  ["a", "b", "a", "b"],
  ["a", "b", "c", "d", "e", "f"],
  // Too many, and none of them right: a list over its limit is told that and
  // nothing about its items.
  [1, 2, 3, 4, 5, 6],
  [[]],
  [[-1]],
  [{}],
  {},
  { a: 1 },
  { "a\u0000": 1 },
  { a: { b: [null, { c: "d" }] } },
];

/**
 * Where the schema's validator says more than once that a value is of the
 * wrong type. Zod holds anything with a length to a length rule, so an array
 * sent where text of at least three characters belongs is told it is not
 * text, and then told it is too short. The Rust reader says the first and
 * stops: nothing more is true of a value that is not the kind of thing the
 * rule is about. The first of the differences this file ends with pins what
 * each says; everywhere else the second sentence is taken out before the two
 * are compared, from either side.
 */
const saidOnce = (answer: Answer): Answer => {
  const body = answer.body as
    | Readonly<{ error?: unknown; issues?: readonly Readonly<{ path: string; message: string }>[] }>
    | undefined;

  if (body?.error !== "invalid" || body.issues === undefined) return answer;

  const issues = body.issues;
  const mistyped = (path: string, before: number): boolean =>
    issues
      .slice(0, before)
      .some((issue) => issue.path === path && issue.message.startsWith("Invalid input: expected"));

  return {
    ...answer,
    body: { ...body, issues: issues.filter((issue, index) => !mistyped(issue.path, index)) },
  };
};

const keyOf = (answer: Answer, key: string): string =>
  encodeURIComponent(String((answer.body as Readonly<Record<string, unknown>> | undefined)?.[key]));

/** The records a reply carries: the one it is, or the ones on its page. */
const recordsIn = (answer: Answer): readonly Readonly<Record<string, unknown>>[] => {
  const body = answer.body as Readonly<Record<string, unknown>> | undefined;

  return body === undefined || typeof body !== "object" || "error" in body
    ? []
    : Array.isArray(body["items"])
      ? (body["items"] as readonly Readonly<Record<string, unknown>>[])
      : [body];
};

/**
 * A value as text that two equal values share: an object's properties in the
 * order of their names. Which property a server writes first is not something
 * a client can depend on, and the two write a record's key at opposite ends.
 */
const spelled = (value: unknown): string =>
  JSON.stringify(value, (_key, held: unknown) =>
    typeof held === "object" && held !== null && !Array.isArray(held)
      ? Object.fromEntries(Object.entries(held).sort(([left], [right]) => (left < right ? -1 : 1)))
      : held,
  );

/**
 * A page with its `next` written as what it spells. A cursor holds the key
 * of the page's last record and, where records are stamped, that record's
 * stamp: both of them a server's own where it made them up, and unreadable as
 * such while they are hex. Spelled out, they are numbered with the rest
 * below, and the two servers are still held to the same place in the same
 * layout.
 */
const opened = (answer: Answer): Answer => {
  const body = answer.body as Readonly<{ next?: unknown }> | undefined;

  return typeof body?.next === "string" && /^([0-9a-f]{2})+$/.test(body.next)
    ? {
        ...answer,
        body: { ...body, next: `spells ${Buffer.from(body.next, "hex").toString("utf8")}` },
      }
    : answer;
};

/**
 * A run of replies as text, with what the server made up for itself (a key it
 * minted, a moment it stamped) written as the order it first appeared in:
 * "(made 1)", "(made 2)". Two servers mint different keys at different
 * moments, and still have to mean the same record by the first one, give the
 * second record another, and leave a record's first stamp alone when it is
 * replaced. Numbered this way, all of that is in the text that is compared.
 */
const told = (answers: readonly Answer[], made: readonly string[]): string => {
  const values = [
    ...new Set(
      answers.flatMap((answer) =>
        recordsIn(answer).flatMap((record) =>
          made.flatMap((field) => (typeof record[field] === "string" ? [record[field]] : [])),
        ),
      ),
    ),
  ];

  // The longest first: a day a record was stamped with is also the start of
  // every instant stamped that day, and has to be written in after them.
  return values
    .map((value, index) => ({ value, name: `(made ${index + 1})` }))
    .sort((left, right) => right.value.length - left.value.length)
    .reduce<string>(
      (text, { value, name }) => text.split(value).join(name),
      spelled(answers.map(saidOnce).map(opened)),
    );
};

/**
 * A page as how many records it holds and how many there are, where which
 * record comes first is not the two servers' to agree on: a list is in key
 * order, and a key each server made up at random orders its own way. Whether a
 * page follows is theirs to agree on, and where it starts is not, for the same
 * reason.
 */
const counted = (answer: Answer): Answer => {
  const body = answer.body as
    Readonly<{ items?: readonly unknown[]; total?: unknown; next?: unknown }> | undefined;

  return Array.isArray(body?.items)
    ? {
        ...answer,
        body: { items: body.items.length, total: body.total, followed: body.next !== undefined },
      }
    : answer;
};

/**
 * Every name a list's query is tried with: each property of a record, whether
 * a list reads it or not, and then names no schema has. Which of a record's
 * properties a list is narrowed by, and which it is put in order of, is one
 * of the things the two services have to agree on.
 */
const namesTried = (record: Readonly<Record<string, Json>>, key: string): readonly string[] => [
  ...new Set([
    ...Object.keys(record),
    key,
    "createdAt",
    "colour",
    "",
    "constructor",
    "__proto__",
    "a[b]",
    "Limit",
    "limit ",
  ]),
];

/**
 * The properties that may hold text or something else, by resource: the ones
 * a list asked for as CSV writes text in as JSON (`AS_JSON` in each side's
 * handlers), of which these take text at all.
 */
const LOOSE: Readonly<Record<string, readonly string[]>> = { devices: ["reading"] };

/** A record with some of its properties replaced, and the ones marked absent taken out. */
const putIn = (
  record: Readonly<Record<string, Json>>,
  put: Readonly<Record<string, Json | typeof ABSENT>>,
): Readonly<Record<string, Json>> =>
  Object.fromEntries(
    Object.entries({ ...record, ...put }).flatMap(([name, value]) =>
      value === ABSENT ? [] : [[name, value]],
    ),
  );

/** A body as the text that is sent, with `-0` written where it was asked for. */
const sentAs = (body: Json): string =>
  JSON.stringify(body).split(JSON.stringify(MINUS_ZERO)).join("-0");

/**
 * Two keys, smallest first: numbers by value, and text by code point. Not by
 * `<`, which compares text a UTF-16 unit at a time and so puts an emoji before
 * a character it comes after. A uuid is compared as the text a record shows
 * it as, which is in lower case.
 */
const byKey = (left: unknown, right: unknown): number => {
  if (typeof left === "number" && typeof right === "number") return left - right;

  const [a, b] = [Array.from(String(left)), Array.from(String(right))];
  const at = a.findIndex((character, index) => character !== b[index]);

  return at === -1
    ? a.length - b.length
    : b[at] === undefined
      ? 1
      : (a[at]?.codePointAt(0) ?? 0) - (b[at]?.codePointAt(0) ?? 0);
};

/** Which way a run of keys goes, where it goes one way throughout. */
const direction = (keys: readonly unknown[]): "ascending" | "descending" | "neither" => {
  const steps = keys.slice(1).map((key, index) => byKey(keys[index], key));

  return steps.every((step) => step < 0)
    ? "ascending"
    : steps.every((step) => step > 0)
      ? "descending"
      : "neither";
};

/** A reply that never was, for a step asked about before it was taken. */
const NOTHING: Answer = { status: 0, location: null, body: undefined };

/** One body sent to both, and what each said to it when they did not say the same. */
type Difference = Readonly<{ sent: unknown; typescript: string; rust: string }>;

const reported = (slug: string, name: string, differences: readonly Difference[]): void => {
  // Thousands of bodies, and a failure that prints two of them in full is one
  // nobody reads. With AGREEMENT_REPORT set, every difference is written out.
  if (process.env["AGREEMENT_REPORT"] !== undefined) {
    writeFileSync(
      `${process.env["AGREEMENT_REPORT"]}.${slug}.${name}.json`,
      JSON.stringify(differences, null, 1),
    );
  }
};

/** A few milliseconds, so that two stamps a story means to be different are. */
const aMoment = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 4));

const bodiesFor = ({ example, extra = [] }: Agreed): readonly Json[] => {
  const created = example.create as Json;

  return [
    ...placesIn(created).flatMap((place) =>
      STAND_INS.map((standIn) => withAt(created, place, standIn)),
    ),
    ...extra.map((put) => ({ ...(created as Readonly<Record<string, Json>>), ...put })),
  ];
};

describe("the Rust service answers as the TypeScript one does", () => {
  it("is built: `cargo build` made the service this spec asks", () => {
    // Said as a failure and not as a skip: a run that asked nothing of the
    // Rust service must not read as one that found it in agreement.
    expect(isBuilt()).toBe(true);
  });

  it("is asked on a Postgres server too, wherever CI is", () => {
    // A run with no server named asks the in-memory repository alone, which
    // is right on a laptop and would be a silent hole on CI.
    if (process.env["CI"] !== undefined) expect(DATABASE_URL).toBeDefined();
  });

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  describe.each(STORAGES)("$name", (storage) => {
    describe.each(RESOURCES)("$slug", (resource) => {
      const { slug, typescript, example, made, key, another, missing, ordered, byOffset } =
        resource;
      // Whether the list has no cursor at all, in any order.
      const noCursor = byOffset === EVERY_ORDER;

      it("to a create, with each value of the example replaced by each stand-in", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const bodies = bodiesFor(resource);

        // One at a time and in order: a create that succeeds is deleted from
        // both before the next, so that a key a client mints is free again.
        const differences = await bodies.reduce<Promise<readonly Difference[]>>(
          async (previous, body) => {
            const found = await previous;
            const text = JSON.stringify(body);
            const [fromTs, fromRust] = await Promise.all([
              send(ts, "POST", `/${slug}`, text),
              send(rust, "POST", `/${slug}`, text),
            ]);

            if (fromTs.status === 201) await send(ts, "DELETE", `/${slug}/${keyOf(fromTs, key)}`);
            if (fromRust.status === 201)
              await send(rust, "DELETE", `/${slug}/${keyOf(fromRust, key)}`);

            const expected = told([fromTs], made);
            const actual = told([fromRust], made);

            return expected === actual
              ? found
              : [...found, { sent: body, typescript: expected, rust: actual }];
          },
          Promise.resolve([]),
        );

        reported(slug, "create", differences);
        expect(bodies.length).toBeGreaterThan(0);
        expect(differences).toEqual([]);
      });

      it("to a replace, with each value of the example replaced by each stand-in", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const bodies = bodiesFor(resource);
        const [inTs, inRust] = await Promise.all([
          send(ts, "POST", `/${slug}`, JSON.stringify(example.create)),
          send(rust, "POST", `/${slug}`, JSON.stringify(example.create)),
        ]);

        expect([inTs.status, inRust.status]).toEqual([201, 201]);

        const differences = await bodies.reduce<Promise<readonly Difference[]>>(
          async (previous, body) => {
            const found = await previous;
            const text = JSON.stringify(body);
            const [fromTs, fromRust] = await Promise.all([
              send(ts, "PUT", `/${slug}/${keyOf(inTs, key)}`, text),
              send(rust, "PUT", `/${slug}/${keyOf(inRust, key)}`, text),
            ]);
            // The record as it was created is in the text too, so that a
            // stamp a replace should have kept is the same "(made n)" it was.
            const expected = told([inTs, fromTs], made);
            const actual = told([inRust, fromRust], made);

            return expected === actual
              ? found
              : [...found, { sent: body, typescript: expected, rust: actual }];
          },
          Promise.resolve([]),
        );

        reported(slug, "replace", differences);
        expect(differences).toEqual([]);
      });

      it("to a body that is not a record, not JSON, or not text", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const record = JSON.stringify(example.create);
        const bodies: readonly (string | Uint8Array<ArrayBuffer>)[] = [
          "null",
          "[]",
          "5",
          '"text"',
          "true",
          "{}",
          "",
          " ",
          "{",
          '{"a":1,}',
          "nul",
          "{'a': 1}",
          `${record} trailing`,
          `\n\t ${record} \r\n`,
          // A byte order mark is not part of the text it marks.
          `﻿${record}`,
          // The same key twice: the last one counts.
          `{"a":1,${record.slice(1, -1)},"a":2}`,
          // Bytes that are not UTF-8, outside any text and inside some.
          new Uint8Array([0xff, 0xfe, 0x7b, 0x7d]),
          new Uint8Array([
            ...new TextEncoder().encode('{"a":"'),
            0xc3,
            0x28,
            ...new TextEncoder().encode('"}'),
          ]),
        ];

        const answers = await bodies.reduce<Promise<readonly Difference[]>>(
          async (previous, body) => {
            const found = await previous;
            const [fromTs, fromRust] = await Promise.all([
              send(ts, "POST", `/${slug}`, body),
              send(rust, "POST", `/${slug}`, body),
            ]);

            if (fromTs.status === 201) await send(ts, "DELETE", `/${slug}/${keyOf(fromTs, key)}`);
            if (fromRust.status === 201)
              await send(rust, "DELETE", `/${slug}/${keyOf(fromRust, key)}`);

            return [
              ...found,
              {
                sent: typeof body === "string" ? body.slice(0, 40) : [...body],
                typescript: told([fromTs], made),
                rust: told([fromRust], made),
              },
            ];
          },
          Promise.resolve([]),
        );

        expect(answers.map((answer) => [answer.sent, answer.rust])).toEqual(
          answers.map((answer) => [answer.sent, answer.typescript]),
        );
      });

      it("through a record's whole life, and at every address that is not one", async () => {
        const second = {
          ...(example.replace as Readonly<Record<string, Json>>),
          ...(another === undefined ? {} : { [key]: another }),
        };
        const contradicting = {
          ...(example.create as Readonly<Record<string, Json>>),
          [key]: another ?? "11111111-1111-4111-8111-00000000000f",
        };

        type Step = Readonly<{
          name: string;
          ask: (ask: Ask, earlier: Readonly<Record<string, Answer>>) => Promise<Answer>;
        }>;

        const first = (earlier: Readonly<Record<string, Answer>>): string =>
          keyOf(earlier["create"] ?? NOTHING, key);
        const at =
          (path: string, method = "GET", body?: unknown): Step["ask"] =>
          (ask) =>
            send(
              ask,
              method,
              `/${slug}${path}`,
              body === undefined ? undefined : JSON.stringify(body),
            );

        const revised =
          (body: unknown): Step["ask"] =>
          (ask, earlier) =>
            send(ask, "PATCH", `/${slug}/${first(earlier)}`, JSON.stringify(body));

        const steps: readonly Step[] = [
          { name: "a list of nothing", ask: at("") },
          { name: "create", ask: at("", "POST", example.create) },
          // A conflict where the client mints the key, a second record where the server does.
          { name: "the same body again", ask: at("", "POST", example.create) },
          { name: "another record", ask: at("", "POST", second) },
          { name: "a list", ask: at("") },
          { name: "a first page of one", ask: at("?limit=1") },
          { name: "a second page of one", ask: at("?limit=1&offset=1") },
          { name: "a page past the end", ask: at("?offset=9") },
          { name: "read", ask: (ask, earlier) => send(ask, "GET", `/${slug}/${first(earlier)}`) },
          {
            name: "read under its key in capitals",
            ask: (ask, earlier) => send(ask, "GET", `/${slug}/${first(earlier).toUpperCase()}`),
          },
          // The second record, where a client minted its key: a uuid is one
          // key in any case, and text is not.
          ...(another === undefined
            ? []
            : [
                {
                  name: "read the other under its key in capitals",
                  ask: at(`/${encodeURIComponent(String(another)).toUpperCase()}`),
                },
                {
                  name: "delete the other under its key in capitals",
                  ask: at(`/${encodeURIComponent(String(another)).toUpperCase()}`, "DELETE"),
                },
              ]),
          {
            name: "replace",
            ask: (ask, earlier) =>
              send(ask, "PUT", `/${slug}/${first(earlier)}`, JSON.stringify(example.replace)),
          },
          {
            name: "read once replaced",
            ask: (ask, earlier) => send(ask, "GET", `/${slug}/${first(earlier)}`),
          },
          {
            name: "replace with a body that names another key",
            ask: (ask, earlier) =>
              send(ask, "PUT", `/${slug}/${first(earlier)}`, JSON.stringify(contradicting)),
          },
          // A revise: with nothing, with each field alone, with each field
          // blanked, with every field, and with what is no object at all. Which
          // fields null blanks, which it is a value in, and which cannot be
          // without, is decided field by field, so every field is asked.
          { name: "revise with nothing", ask: revised({}) },
          ...Object.entries(example.create as Readonly<Record<string, Json>>).flatMap(
            ([name, value]) => [
              { name: `revise ${name}`, ask: revised({ [name]: value }) },
              { name: `blank ${name}`, ask: revised({ [name]: null }) },
              {
                name: `read once ${name} is blanked`,
                ask: (ask: Ask, earlier: Readonly<Record<string, Answer>>) =>
                  send(ask, "GET", `/${slug}/${first(earlier)}`),
              },
              { name: `revise ${name} back`, ask: revised({ [name]: value }) },
            ],
          ),
          { name: "revise with every field", ask: revised(example.create) },
          { name: "revise with a body that names another key", ask: revised(contradicting) },
          {
            name: "revise what the server owns, and what the schema does not name",
            ask: revised({
              id: "00000000-0000-4000-8000-000000000009",
              createdAt: "2001-01-01T00:00:00.000Z",
              updatedAt: null,
              colour: "red",
            }),
          },
          ...["[]", '"text"', "5", "null", "true", "{ not json", ""].map((text) => ({
            name: `revise with ${text === "" ? "no body" : text}`,
            ask: (ask: Ask, earlier: Readonly<Record<string, Answer>>) =>
              send(ask, "PATCH", `/${slug}/${first(earlier)}`, text),
          })),
          {
            name: "read once revised",
            ask: (ask, earlier) => send(ask, "GET", `/${slug}/${first(earlier)}`),
          },
          { name: "revise what is not there", ask: at(`/${missing}`, "PATCH", {}) },
          { name: "replace what is not there", ask: at(`/${missing}`, "PUT", example.replace) },
          { name: "read what is not there", ask: at(`/${missing}`) },
          { name: "delete what is not there", ask: at(`/${missing}`, "DELETE") },
          {
            name: "delete",
            ask: (ask, earlier) => send(ask, "DELETE", `/${slug}/${first(earlier)}`),
          },
          {
            name: "delete again",
            ask: (ask, earlier) => send(ask, "DELETE", `/${slug}/${first(earlier)}`),
          },
          {
            name: "read once deleted",
            ask: (ask, earlier) => send(ask, "GET", `/${slug}/${first(earlier)}`),
          },
          // A key a client mints is free again. One the server numbers is never handed out twice.
          { name: "create once deleted", ask: at("", "POST", example.create) },
          { name: "a list at the end", ask: at("") },
          // Addresses that name no record, each in a way of its own.
          ...[
            "%zz",
            "%",
            "%00",
            "a%2Fb",
            "-1",
            "1.0",
            "0x1",
            "00001",
            "1e0",
            "9007199254740993",
            "%F0%9F%98%80",
            "%C3%28",
            "+",
            "a%20b",
            "a+b",
          ].flatMap((address) => [
            { name: `read ${address}`, ask: at(`/${address}`) },
            { name: `delete ${address}`, ask: at(`/${address}`, "DELETE") },
            { name: `replace ${address}`, ask: at(`/${address}`, "PUT", example.replace) },
            { name: `revise ${address}`, ask: at(`/${address}`, "PATCH", example.replace) },
          ]),
        ];

        const lived = async (
          ask: Ask,
        ): Promise<readonly Readonly<{ step: string; answer: Answer }>[]> =>
          (
            await steps.reduce<
              Promise<
                Readonly<{
                  earlier: Readonly<Record<string, Answer>>;
                  all: readonly Readonly<{ step: string; answer: Answer }>[];
                }>
              >
            >(
              async (previous, step) => {
                const { earlier, all } = await previous;

                await aMoment();

                const answer = await step.ask(ask, earlier);

                return {
                  earlier: { ...earlier, [step.name]: answer },
                  all: [...all, { step: step.name, answer }],
                };
              },
              Promise.resolve({ earlier: {}, all: [] }),
            )
          ).all;

        const random = made.includes(key);
        const [livedInTs, livedInRust] = await Promise.all([
          lived(typescript()),
          lived(await storage.service()),
        ]);
        const comparable = (life: Awaited<ReturnType<typeof lived>>): typeof life =>
          random ? life.map((entry) => ({ ...entry, answer: counted(entry.answer) })) : life;
        const [inTs, inRust] = [comparable(livedInTs), comparable(livedInRust)];
        // What a page was counted instead of compared for: that each server
        // lists by key, in its own keys' order.
        const keysListed = (life: Awaited<ReturnType<typeof lived>>): readonly string[] =>
          recordsIn(life.find((entry) => entry.step === "a list")?.answer ?? NOTHING).map(
            (record) => String(record[key]),
          );

        if (random) {
          expect(keysListed(livedInRust)).toHaveLength(3);
          expect(keysListed(livedInRust)).toEqual([...keysListed(livedInRust)].sort());
          expect(keysListed(livedInTs)).toEqual([...keysListed(livedInTs)].sort());
        }

        // One reply per line, each under the name of its step, so that a
        // difference is reported as the step it is in.
        const lines = (life: Awaited<ReturnType<typeof lived>>): readonly string[] =>
          (
            JSON.parse(
              told(
                life.map((entry) => entry.answer),
                made,
              ),
            ) as readonly unknown[]
          ).map((answer, index) => `${life[index]?.step ?? ""}: ${spelled(answer)}`);

        expect(lines(inRust)).toEqual(lines(inTs));
        // The life was lived: a transcript of refusals alike would agree too.
        expect(inTs.find((entry) => entry.step === "create")?.answer.status).toBe(201);
        expect(inTs.find((entry) => entry.step === "replace")?.answer.status).toBe(200);
        expect(inTs.find((entry) => entry.step === "revise with nothing")?.answer.status).toBe(200);
        expect(inTs.find((entry) => entry.step === "revise with every field")?.answer.status).toBe(
          200,
        );
        expect(inTs.find((entry) => entry.step === "revise with []")?.answer.status).toBe(422);
        expect(inTs.find((entry) => entry.step === "revise what is not there")?.answer.status).toBe(
          404,
        );
        expect(inTs.find((entry) => entry.step === "delete")?.answer.status).toBe(204);
      });

      it("to a list asked for with every spelling of a number", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const numbers = [
          "",
          "0",
          "1",
          "2",
          "3",
          "200",
          "201",
          "abc",
          "1e0",
          "2e0",
          "0x2",
          "0X2",
          "0b10",
          "0o2",
          "0x",
          "0x-2",
          "%202%20",
          "2.0",
          "2.5",
          "-1",
          "-0",
          "%2B2",
          ".2e1",
          "2.",
          "Infinity",
          "NaN",
          "9007199254740993",
          "1_0",
          "٣",
        ];
        const one = { ...(example.create as Readonly<Record<string, Json>>) };
        const two = { ...one, ...(another === undefined ? {} : { [key]: another }) };

        // Two records in each, so that a limit or an offset read differently is
        // a different page.
        await [one, two].reduce<Promise<void>>(async (previous, body) => {
          await previous;
          await send(ts, "POST", `/${slug}`, JSON.stringify(body));
          await send(rust, "POST", `/${slug}`, JSON.stringify(body));
        }, Promise.resolve());

        const shape = async (ask: Ask, query: string): Promise<unknown> => {
          const answer = await send(ask, "GET", `/${slug}?${query}`);
          const page = answer.body as Readonly<{ items: readonly unknown[]; total: number }>;

          return { status: answer.status, items: page.items.length, total: page.total };
        };
        const queries = numbers.flatMap((number) => [
          `limit=${number}`,
          `offset=${number}`,
          `limit=${number}&limit=1`,
          `offset=${number}&offset=1`,
        ]);
        const answers = await Promise.all(
          queries.map(async (query) => ({
            query,
            typescript: await shape(ts, query),
            rust: await shape(rust, query),
          })),
        );

        expect(answers.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
          answers.map(({ query, typescript: answer }) => ({ query, answer })),
        );
      });

      it("to a list narrowed by each of its fields, and by what it does not have", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const one = { ...(example.create as Readonly<Record<string, Json>>) };
        const two = { ...one, ...(another === undefined ? {} : { [key]: another }) };

        await [one, two].reduce<Promise<void>>(async (previous, body) => {
          await previous;
          await send(ts, "POST", `/${slug}`, JSON.stringify(body));
          await send(rust, "POST", `/${slug}`, JSON.stringify(body));
        }, Promise.resolve());

        // Every property of the example is tried as a parameter, whether a
        // list is narrowed by it or not: which of them are filters is one of
        // the things the two have to agree on. Then names no schema has.
        const names = namesTried(one, key);
        const own = (name: string): readonly string[] => {
          const value = one[name];

          return typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "boolean"
            ? [String(value)]
            : [];
        };
        // Every way a query can spell a value, a wrong value, or nothing.
        const values = [
          "",
          "true",
          "false",
          "TRUE",
          "0",
          "-0",
          "1",
          "007",
          "-7",
          "+7",
          " 7",
          "7.0",
          "7e0",
          "0x7",
          "٧",
          "9007199254740991",
          "9007199254740992",
          "-9007199254740991",
          "-9007199254740992",
          "99999999999999999999",
          "x",
          "a\u0000b",
          "a b+c&d=e",
          "é",
          "\ud83d\ude00",
        ];
        const pair = (name: string, value: string): string =>
          `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
        const queries = [
          ...names.flatMap((name) =>
            [...new Set([...own(name), ...values])].map((value) => pair(name, value)),
          ),
          // Given twice, alike and not. `sort` too, which narrows nothing and
          // is one parameter all the same.
          ...[...names, "sort"].flatMap((name) => [
            `${pair(name, "a")}&${pair(name, "a")}`,
            `${pair(name, "true")}&${pair(name, "false")}`,
          ]),
          // Two of the record's own fields at once, as it holds them and not.
          ...names.flatMap((name) =>
            names.flatMap((other) =>
              name < other && own(name).length > 0 && own(other).length > 0
                ? [
                    `${pair(name, own(name)[0] ?? "")}&${pair(other, own(other)[0] ?? "")}`,
                    `${pair(name, own(name)[0] ?? "")}&${pair(other, "x")}`,
                  ]
                : [],
            ),
          ),
          // Several things wrong at once, among the two that page.
          "limit=1&colour=red&offset=1&shape=round&colour=blue",
          // And a query as text, where a parser has room to differ.
          "x",
          "x&y",
          "&&",
          "=",
          "x=1=2",
          "x=a+b",
          "x=%",
          "x=%zz",
          "x=%FF",
          "%FF=1",
          "x=%E0%A4",
          "%00=1",
          "x=%00",
        ];
        const shape = async (ask: Ask, query: string): Promise<unknown> => {
          const answer = await send(ask, "GET", `/${slug}?${query}`);
          const page = answer.body as Readonly<{ items: readonly unknown[]; total: number }>;

          return answer.status === 200
            ? { status: 200, items: page.items.length, total: page.total }
            : saidOf(answer);
        };
        // A few at a time: several hundred requests at once is a test of the
        // machine, not of the two services.
        const batches = Array.from({ length: Math.ceil(queries.length / 25) }, (_, index) =>
          queries.slice(index * 25, index * 25 + 25),
        );
        const answers = await batches.reduce<
          Promise<readonly Readonly<{ query: string; typescript: unknown; rust: unknown }>[]>
        >(
          async (previous, batch) => [
            ...(await previous),
            ...(await Promise.all(
              batch.map(async (query) => ({
                query,
                typescript: await shape(ts, query),
                rust: await shape(rust, query),
              })),
            )),
          ],
          Promise.resolve([]),
        );
        const narrowedTo = (query: string): unknown =>
          answers.find((answer) => answer.query === query)?.typescript;

        expect(answers.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
          answers.map(({ query, typescript: answer }) => ({ query, answer })),
        );
        // Something was asked: two services that refused everything, or passed
        // everything over, would agree as well.
        expect(narrowedTo("colour=x")).toBe(
          '422 {"error":"invalid","issues":[{"path":"colour","message":"Not something this list can be narrowed by"}]}',
        );
        expect(narrowedTo("limit=1&colour=red&offset=1&shape=round&colour=blue")).toBe(
          '422 {"error":"invalid","issues":[{"path":"colour","message":"Not something this list can be narrowed by"},{"path":"shape","message":"Not something this list can be narrowed by"}]}',
        );

        if (slug === "products") {
          expect(narrowedTo("sku=ABC")).toEqual({ status: 200, items: 1, total: 1 });
          expect(narrowedTo(pair("name", own("name")[0] ?? ""))).toEqual({
            status: 200,
            items: 2,
            total: 2,
          });
          expect(narrowedTo("name=x")).toEqual({ status: 200, items: 0, total: 0 });
          expect(narrowedTo("stock=x")).toBe(
            '422 {"error":"invalid","issues":[{"path":"stock","message":"Must be a whole number"}]}',
          );
          expect(narrowedTo("name=a&name=a")).toBe(
            '422 {"error":"invalid","issues":[{"path":"name","message":"Given more than once"}]}',
          );
        }
      });

      it("to a list in the order of each of its fields, both ways, and of what it does not have", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const first = example.create as Readonly<Record<string, Json>>;
        const bodies = [first, ...ordered.map((put) => putIn(first, put))];

        // One at a time and a moment apart, so that the moments a server
        // stamps are in the order the records were made in, on both.
        const stored = await bodies.reduce<
          Promise<readonly Readonly<{ typescript: Answer; rust: Answer }>[]>
        >(async (previous, body) => {
          const before = await previous;

          await aMoment();

          return [
            ...before,
            {
              typescript: await send(ts, "POST", `/${slug}`, sentAs(body)),
              rust: await send(rust, "POST", `/${slug}`, sentAs(body)),
            },
          ];
        }, Promise.resolve([]));

        // Every one of them, by both: a body that was refused is a record
        // the orders below were never asked about.
        expect(stored.map((answer) => [answer.typescript.status, answer.rust.status])).toEqual(
          bodies.map(() => [201, 201]),
        );

        // A key a server mints is that server's own, so a record is told from
        // another by when it was made: each service's keys, in that order.
        const keysOf = (answers: readonly Answer[]): readonly string[] =>
          answers.map((answer) => spelled(recordsIn(answer)[0]?.[key]));
        const mintsKey = made.includes(key);

        type Row = Readonly<Record<string, unknown>>;
        type Ordered = Readonly<{
          status: 200;
          items: number;
          total: unknown;
          order: readonly number[] | string;
          ties: boolean;
          keys: string;
          paged: boolean;
        }>;

        /**
         * A list as what there is to agree on in its order. `name` is the
         * field it was asked to be in order of, and `mine` the keys this
         * service gave the records, in the order they were made in.
         */
        const orderOf = async (
          ask: Ask,
          mine: readonly string[],
          query: string,
          name: string,
        ): Promise<Ordered | string> => {
          const whole = await send(ask, "GET", `/${slug}?${query}`);

          if (whole.status !== 200) return saidOf(whole);

          const items = recordsIn(whole);
          const cut = recordsIn(await send(ask, "GET", `/${slug}?${query}&limit=2&offset=1`));
          const keys = (records: readonly Row[]): readonly unknown[] =>
            records.map((record) => record[key]);
          // The records that hold the same in the field, or nothing, as one
          // run each: what a record shows is what it was compared by.
          const runs = items.reduce<readonly (readonly Row[])[]>((before, item) => {
            const last = before.at(-1);

            return last !== undefined &&
              spelled(last[0]?.[name] ?? null) === spelled(item[name] ?? null)
              ? [...before.slice(0, -1), [...last, item]]
              : [...before, [item]];
          }, []);

          return {
            status: 200,
            items: items.length,
            total: (whole.body as Readonly<{ total: unknown }>).total,
            // Which record came where, each as the place it was made in. The
            // ones in a run are written in the order they were made in, since
            // what orders them is their keys, and where a server minted those
            // the two have different ones: `ties` is each service held to its
            // own. In order of minted keys there is nothing to compare at all
            // but the direction, which is `keys`.
            order:
              mintsKey && name === key
                ? "its own keys'"
                : runs.flatMap((run) =>
                    [...run.map((record) => mine.indexOf(spelled(record[key])))].sort(
                      (left, right) => left - right,
                    ),
                  ),
            // Smallest key first within a run, whichever way the list goes.
            ties: runs.every((run) => direction(keys(run)) === "ascending"),
            keys: name === key ? direction(keys(items)) : "not asked",
            // A page is a cut of this same order, and not an order of its own.
            paged: spelled(keys(cut)) === spelled(keys(items).slice(1, 3)),
          };
        };

        const names = [...new Set([...namesTried(first, key), ...made, "sort", "Sort", "-"])];
        const addressed = encodeURIComponent(key);
        const queries: readonly Readonly<{ query: string; name: string }>[] = [
          // Each name both ways, whether a list can be put in order of it or
          // not: which of them it can is one of the things to agree on.
          ...names.flatMap((name) => [
            { query: `sort=${encodeURIComponent(name)}`, name },
            { query: `sort=${encodeURIComponent(`-${name}`)}`, name },
          ]),
          // And among other things a query says, and says wrongly.
          ...[
            `sort=${addressed}&sort=${addressed}`,
            `sort=${addressed}&sort=nothing`,
            "sort=nothing&sort=nothing",
            "colour=red&sort=nothing",
            "sort=nothing&colour=red&shape=round",
            `sort=${addressed}&colour=red`,
            `SORT=${addressed}`,
            `sort=%2D${addressed}`,
            `sort=+${addressed}`,
            `sort=${addressed}%20`,
            `sort=${addressed}&x`,
          ].map((query) => ({ query, name: key })),
        ];
        const answers = await queries.reduce<
          Promise<
            readonly Readonly<{
              query: string;
              typescript: Ordered | string;
              rust: Ordered | string;
            }>[]
          >
        >(
          async (previous, { query, name }) => [
            ...(await previous),
            {
              query,
              typescript: await orderOf(
                ts,
                keysOf(stored.map((answer) => answer.typescript)),
                query,
                name,
              ),
              rust: await orderOf(rust, keysOf(stored.map((answer) => answer.rust)), query, name),
            },
          ],
          Promise.resolve([]),
        );
        const saidTo = (query: string): Ordered | string | undefined =>
          answers.find((answer) => answer.query === query)?.typescript;

        expect(answers.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
          answers.map(({ query, typescript: answer }) => ({ query, answer })),
        );
        // What each is held to on its own, and so both: every record is on
        // the list, a tie is in key order, and a page is a cut of the list.
        expect(
          answers.filter(
            ({ typescript: answer }) =>
              typeof answer !== "string" &&
              !(answer.items === bodies.length && answer.ties && answer.paged),
          ),
        ).toEqual([]);

        // Something was asked, and answered the right way round: two services
        // that refused every order, or agreed on a wrong one, would pass the
        // comparison above as well.
        const unsortable = '{"path":"sort","message":"Not something this list can be sorted by"}';
        const unnarrowable = (name: string): string =>
          `{"path":"${name}","message":"Not something this list can be narrowed by"}`;

        expect(saidTo("sort=colour")).toBe(`422 {"error":"invalid","issues":[${unsortable}]}`);
        expect(saidTo("sort=")).toBe(`422 {"error":"invalid","issues":[${unsortable}]}`);
        expect(saidTo("sort=Sort")).toBe(`422 {"error":"invalid","issues":[${unsortable}]}`);
        // What is wrong with the filters first, wherever `sort` stood.
        expect(saidTo("sort=nothing&colour=red&shape=round")).toBe(
          `422 {"error":"invalid","issues":[${unnarrowable("colour")},${unnarrowable("shape")},${unsortable}]}`,
        );
        // Given twice is said before what it was given as.
        expect(saidTo("sort=nothing&sort=nothing")).toBe(
          '422 {"error":"invalid","issues":[{"path":"sort","message":"Given more than once"}]}',
        );
        expect(saidTo(`sort=${addressed}`)).toMatchObject({
          total: bodies.length,
          keys: "ascending",
        });
        expect(saidTo(`sort=-${addressed}`)).toMatchObject({ keys: "descending" });
        expect(saidTo(`sort=%2D${addressed}`)).toMatchObject({ keys: "descending" });

        // The orders the records above were chosen for, each record as the
        // place it has in `ordered`, after the example's own at 0.
        const chosen: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>> = {
          orders: {
            // By code point, and nothing last both ways.
            "sort=notes": [0, 2, 1, 3],
            "sort=-notes": [1, 2, 0, 3],
            // Two in one millisecond are one instant.
            "sort=placedAt": [0, 3, 1, 2],
            "sort=-placedAt": [1, 2, 3, 0],
            "sort=discount": [0, 3, 2, 1],
            "sort=-discount": [2, 0, 3, 1],
            "sort=deliverBy": [2, 0, 3, 1],
            "sort=express": [0, 3, 1, 2],
            "sort=-express": [1, 2, 0, 3],
            "sort=reference": [1, 0, 3, 2],
          },
          products: {
            // 0 and -0 are one price.
            "sort=price": [1, 2, 3, 0],
            "sort=-price": [0, 3, 1, 2],
            "sort=name": [0, 3, 2, 1],
            "sort=sku": [2, 0, 3, 1],
            "sort=-releasedOn": [0, 2, 1, 3],
            "sort=createdAt": [0, 1, 2, 3],
            "sort=-updatedAt": [3, 2, 1, 0],
          },
          books: { "sort=title": [0, 3, 2, 1], "sort=-pages": [3, 0, 1, 2] },
          // A uuid in capitals is ordered as the uuid it is.
          devices: {
            "sort=pairedWith": [0, 3, 2, 1],
            "sort=id": [3, 0, 2, 1],
            "sort=seenAt": [0, 1, 3, 2],
          },
          // By value: 10 after 7, where text would put it before 2.
          seats: { "sort=number": [0, 4, 2, 1, 3], "sort=-label": [1, 2, 0, 4, 3] },
          tags: {
            "sort=slug": [1, 0, 3, 2],
            "sort=-slug": [2, 3, 0, 1],
            "sort=displayName": [0, 1, 3, 2],
          },
          oddities: {
            "sort=weight": [1, 2, 3, 0],
            "sort=maybe": [0, 3, 2, 1],
            "sort=path": [0, 3, 2, 1],
            "sort=-retries": [2, 0, 3, 1],
            "sort=flag": [0, 2, 3, 1],
            "sort=modifiedAt": [0, 1, 2, 3],
            "sort=createdOn": [0, 1, 2, 3],
            // A field named with the sign that asks for the largest first. No
            // field is called `rank`, so `-rank` is this one from the smallest
            // and `--rank` from the largest, the one that has none last both ways.
            "sort=-rank": [3, 0, 1, 2],
            "sort=--rank": [1, 0, 3, 2],
          },
          visits: { "sort=-createdAt": [3, 2, 1, 0], "sort=-id": [3, 2, 1, 0] },
        };
        const pinned = Object.entries(chosen[slug] ?? {});

        expect(
          pinned.map(([query]) => {
            const answer = saidTo(query);

            return [query, typeof answer === "object" ? answer.order : answer];
          }),
        ).toEqual(pinned);
      });

      it("to a list read on from a cursor, in each order it can be in, and to what is no cursor", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const first = example.create as Readonly<Record<string, Json>>;
        const bodies = [first, ...ordered.map((put) => putIn(first, put))];

        // One at a time and a moment apart, as the orders above were made.
        await bodies.reduce<Promise<void>>(async (previous, body) => {
          await previous;
          await aMoment();
          expect([
            (await send(ts, "POST", `/${slug}`, sentAs(body))).status,
            (await send(rust, "POST", `/${slug}`, sentAs(body))).status,
          ]).toEqual([201, 201]);
        }, Promise.resolve());

        type Listed = Readonly<{ items?: readonly unknown[]; total?: unknown; next?: unknown }>;

        const keysIn = (answer: Answer): readonly string[] =>
          recordsIn(answer).map((record) => spelled(record[key]));
        const nextOf = (answer: Answer): string | undefined => {
          const next = (answer.body as Listed | undefined)?.next;

          return typeof next === "string" ? next : undefined;
        };
        /** A cursor as the list it spells, and a list as the cursor that spells it. */
        const listIn = (cursor: string): readonly Json[] =>
          JSON.parse(Buffer.from(cursor, "hex").toString("utf8")) as readonly Json[];
        const hexOf = (text: string): string => Buffer.from(text, "utf8").toString("hex");
        const cursorOf = (listed: readonly Json[]): string => hexOf(JSON.stringify(listed));
        /**
         * What a list said, as what the two services have to agree on: how
         * many records, of how many, and whether a page follows. Which records
         * is each service's own where it minted their keys, and what a cursor
         * spells is its own business altogether.
         */
        const said = (answer: Answer): string => {
          const body = answer.body as Listed | undefined;

          return answer.status === 200
            ? `200 ${body?.items?.length} of ${String(body?.total)}${nextOf(answer) === undefined ? "" : ", and more"}`
            : saidOf(answer);
        };

        /**
         * A whole list read a page at a time, each page from where the one
         * before it said the next starts: the keys of every page, or what the
         * list was refused with.
         */
        const walked = async (
          ask: Ask,
          query: string,
          limit: number,
          after?: string,
          pages = 0,
        ): Promise<readonly (readonly string[])[] | string> => {
          const answer = await send(
            ask,
            "GET",
            `/${slug}?${query}&limit=${limit}${after === undefined ? "" : `&after=${after}`}`,
          );
          const next = nextOf(answer);

          if (answer.status !== 200) return saidOf(answer);
          // More pages than there are records is a list that never ends.
          if (next === undefined || pages > bodies.length) return [keysIn(answer)];

          const rest = await walked(ask, query, limit, next, pages + 1);

          return typeof rest === "string" ? rest : [keysIn(answer), ...rest];
        };
        /**
         * A walk as what there is to agree on: how the pages fell, and whether
         * together they are the list an offset reads, every record once and in
         * that order.
         */
        const walkOf = async (
          ask: Ask,
          query: string,
          limit: number,
        ): Promise<Readonly<{ pages: readonly number[]; whole: boolean }> | string> => {
          const pages = await walked(ask, query, limit);

          return typeof pages === "string"
            ? pages
            : {
                pages: pages.map((page) => page.length),
                whole:
                  spelled(pages.flat()) ===
                  spelled(keysIn(await send(ask, "GET", `/${slug}?${query}`))),
              };
        };

        // The fields with no cursor among them, whether the example holds one
        // or not: a field only the server fills is sorted by like any other.
        const names = [
          ...new Set([...namesTried(first, key), ...made, ...(noCursor ? [] : byOffset)]),
        ];
        const orders = [
          // The list's own order, then each name both ways, whether a list can
          // be put in order of it or not.
          "",
          ...names.flatMap((name) => [
            `sort=${encodeURIComponent(name)}`,
            `sort=${encodeURIComponent(`-${name}`)}`,
          ]),
        ];
        const walks = await orders.reduce<
          Promise<readonly Readonly<{ query: string; typescript: unknown; rust: unknown }>[]>
        >(async (previous, order) => {
          const before = await previous;
          const each = await [1, 2, 3].reduce<
            Promise<readonly Readonly<{ query: string; typescript: unknown; rust: unknown }>[]>
          >(
            async (earlier, limit) => [
              ...(await earlier),
              {
                query: `${order}, ${limit} at a time`,
                typescript: await walkOf(ts, order, limit),
                rust: await walkOf(rust, order, limit),
              },
            ],
            Promise.resolve([]),
          );

          return [...before, ...each];
        }, Promise.resolve([]));

        expect(walks.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
          walks.map(({ query, typescript: answer }) => ({ query, answer })),
        );

        // Which orders have no cursor is the schema's to say, and each service
        // is asked on its own: under such an order any `after` is told how the
        // list is read on, and under every other this one is told it is no
        // cursor.
        const readByOffset = `422 ${JSON.stringify({
          error: "invalid",
          issues: [
            {
              path: "after",
              message: "Cannot be given in this order, which is read on by offset",
            },
          ],
        })}`;
        const sorted = (name: string): readonly string[] => [
          `sort=${encodeURIComponent(name)}`,
          `sort=${encodeURIComponent(`-${name}`)}`,
        ];
        const unplacedBy = async (ask: Ask): Promise<readonly string[]> =>
          orders.reduce<Promise<readonly string[]>>(
            async (previous, order) => [
              ...(await previous),
              ...(said(await send(ask, "GET", `/${slug}?${order}&after=ff`)) === readByOffset
                ? [order]
                : []),
            ],
            Promise.resolve([]),
          );
        const unplaced = await unplacedBy(ts);

        // Every order the list can be in, where the key is what no cursor
        // has room for: each that answers at all, the list's own first.
        const answered = await orders.reduce<Promise<readonly string[]>>(
          async (previous, order) => [
            ...(await previous),
            ...((await send(ts, "GET", `/${slug}?${order}`)).status === 200 ? [order] : []),
          ],
          Promise.resolve([]),
        );
        const expected = noCursor ? answered : byOffset.flatMap(sorted);

        // Whatever order the names were tried in.
        expect([...unplaced].sort()).toEqual([...expected].sort());
        expect(await unplacedBy(rust)).toEqual(unplaced);
        expect(unplaced.includes("")).toBe(noCursor);

        // What each is held to on its own, and so both: read by cursor, a list
        // is the list, in every order that has one. And something was walked:
        // the list's own order was.
        const cut = (query: string): boolean =>
          unplaced.some((order) => query.startsWith(`${order},`));

        expect(
          walks.filter(
            ({ query, typescript: answer }) =>
              !cut(query) &&
              typeof answer === "object" &&
              answer !== null &&
              !(answer as Readonly<{ whole: boolean }>).whole,
          ),
        ).toEqual([]);
        // In an order with none a walk is its first page, which says nothing
        // of what follows it: whole only where the page was as long as the
        // list.
        expect(
          walks
            .filter(({ query }) => cut(query))
            .map(({ query, typescript: answer }) => ({ query, answer })),
        ).toEqual(
          unplaced.flatMap((order) =>
            [1, 2, 3].map((limit) => ({
              query: `${order}, ${limit} at a time`,
              answer: {
                pages: [Math.min(limit, bodies.length)],
                whole: limit >= bodies.length,
              },
            })),
          ),
        );

        // And it is read on by offset, a record at a time, to the same list
        // from both: `total` is what says how far it goes.
        const byOffsets = async (ask: Ask, order: string): Promise<readonly string[]> =>
          bodies.reduce<Promise<readonly string[]>>(
            async (previous, _body, at) => [
              ...(await previous),
              said(await send(ask, "GET", `/${slug}?${order}&limit=1&offset=${at}`)),
            ],
            Promise.resolve([]),
          );
        const stepped = await unplaced.reduce<
          Promise<readonly Readonly<{ order: string; typescript: unknown; rust: unknown }>[]>
        >(
          async (previous, order) => [
            ...(await previous),
            { order, typescript: await byOffsets(ts, order), rust: await byOffsets(rust, order) },
          ],
          Promise.resolve([]),
        );

        expect(stepped.map(({ order, rust: answer }) => ({ order, answer }))).toEqual(
          stepped.map(({ order, typescript: answer }) => ({ order, answer })),
        );
        expect(stepped.map(({ typescript: answer }) => answer)).toEqual(
          unplaced.map(() => bodies.map(() => `200 1 of ${bodies.length}`)),
        );

        // A page's `next` is the same text from both, wherever nothing in it
        // is a service's own: a key the client minted or the storage numbered,
        // and a field neither stamps. Which is to say its numbers are spelled
        // alike, a whole one held as a fraction among them (`0`, where
        // serde_json writes `0.0`).
        const spelt = async (
          ask: Ask,
          order: string,
          after?: string,
          pages = 0,
        ): Promise<readonly string[]> => {
          const next = nextOf(
            await send(
              ask,
              "GET",
              `/${slug}?${order}&limit=1${after === undefined ? "" : `&after=${after}`}`,
            ),
          );

          return next === undefined || pages > bodies.length
            ? []
            : [
                Buffer.from(next, "hex").toString("utf8"),
                ...(await spelt(ask, order, next, pages + 1)),
              ];
        };
        const sameText = made.includes(key)
          ? []
          : orders.filter((order) =>
              order === "" ? made.length === 0 : !made.some((name) => sorted(name).includes(order)),
            );
        const spellings = await sameText.reduce<
          Promise<
            readonly Readonly<{
              order: string;
              typescript: readonly string[];
              rust: readonly string[];
            }>[]
          >
        >(
          async (previous, order) => [
            ...(await previous),
            { order, typescript: await spelt(ts, order), rust: await spelt(rust, order) },
          ],
          Promise.resolve([]),
        );

        expect(spellings.map(({ order, rust: cursors }) => ({ order, cursors }))).toEqual(
          spellings.map(({ order, typescript: cursors }) => ({ order, cursors })),
        );
        // The comparison the rule is there for was made: products are sorted
        // by a price held as a fraction, under keys a client minted.
        expect(
          slug !== "products" ||
            spellings.find(({ order }) => order === "sort=price")?.typescript[0] ===
              '["price","AB-0",0]',
        ).toBe(true);
        // The list's own order was walked a record at a time to its end,
        // where it has a cursor. Where it has none the first page is all a
        // walk comes to, though records follow it.
        expect(walks[0]?.typescript).toEqual(
          noCursor
            ? { pages: [1], whole: bodies.length === 1 }
            : { pages: bodies.map(() => 1), whole: true },
        );
        expect(walks.filter(({ typescript: answer }) => typeof answer === "object").length).toBe(
          // Every order one of them can be in is one the list was walked in.
          walks.filter(({ rust: answer }) => typeof answer === "object").length,
        );

        // A cursor each service made, taken apart and put back with something
        // else in each place: each is sent its own, since a key it minted is
        // in it, and the two have to say the same of what was put in.
        const lowest = (held: Json): Json =>
          typeof held === "number"
            ? -9007199254740991
            : typeof held === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(held)
              ? "00000000-0000-0000-0000-000000000000"
              : "";
        const standIns: readonly Json[] = [
          null,
          true,
          false,
          0,
          -1,
          1.5,
          7,
          1e21,
          1e308,
          9007199254740992,
          "",
          "a",
          "￮",
          "😀",
          "a\u0000b",
          "2026-02-30",
          "0000-01-01",
          "2030-01-21",
          "0000-01-01T00:00:00Z",
          "2030-01-21T09:30:00Z",
          "2030-01-21T09:30:00.1239995Z",
          "9999-12-31T23:59:59.9999999Z",
          "2030-01-21T09:30:00+01:00",
          "00000000-0000-4000-8000-000000000000",
          "FFFFFFFF-FFFF-4FFF-BFFF-FFFFFFFFFFFF",
        ];
        const forged = await orders.reduce<
          Promise<readonly Readonly<{ sent: string; typescript: string; rust: string }>[]>
        >(async (previous, order) => {
          const before = await previous;
          const [mine, theirs] = [
            nextOf(await send(ts, "GET", `/${slug}?${order}&limit=1`)),
            nextOf(await send(rust, "GET", `/${slug}?${order}&limit=1`)),
          ];

          // An order neither can be in gave no cursor to take apart, and
          // neither did an order that has none. Each is sent one all the same:
          // written by hand for that order, made under the list's own, and
          // text that is none. What an order that has no cursor says of them
          // is the same from both, and is not what an order nobody can ask
          // for says.
          if (mine === undefined || theirs === undefined) {
            const name = decodeURIComponent(order.replace(/^sort=/, ""));
            const [ownMine, ownTheirs] = [
              nextOf(await send(ts, "GET", `/${slug}?limit=1`)) ?? "",
              nextOf(await send(rust, "GET", `/${slug}?limit=1`)) ?? "",
            ];
            const sent = [
              { what: "a cursor written for it", mine: cursorOf([name, 1, "a"]) },
              { what: "one that holds nothing", mine: cursorOf([name, 1, null]) },
              { what: "no cursor", mine: "next" },
              { what: "the list's own", mine: ownMine, other: ownTheirs },
              { what: "one beside an offset", mine: `${cursorOf([name, 1, "a"])}&offset=0` },
            ];
            const answers = await sent.reduce<
              Promise<readonly Readonly<{ sent: string; typescript: string; rust: string }>[]>
            >(
              async (earlier, { what, mine: own, other = own }) => [
                ...(await earlier),
                {
                  sent: `${order}: ${what}`,
                  typescript: said(await send(ts, "GET", `/${slug}?${order}&after=${own}`)),
                  rust: said(await send(rust, "GET", `/${slug}?${order}&after=${other}`)),
                },
              ],
              Promise.resolve([]),
            );

            return [
              ...before,
              { sent: order, typescript: String(mine), rust: String(theirs) },
              ...answers,
            ];
          }

          const [own, other] = [listIn(mine), listIn(theirs)];
          // The key's place takes each stand-in beside what the record holds.
          // A value's place takes it beside the lowest key there is, so that
          // every record level with it follows, whatever keys a service
          // minted for them.
          const changed = (listed: readonly Json[], at: number, put: Json): readonly Json[] =>
            listed.map((held, index) =>
              index === at ? put : index === 1 && at > 1 ? lowest(held) : held,
            );
          // The key in capitals, where it has letters, is the same place: each
          // service's own key, since each minted its own.
          const shouted = (listed: readonly Json[]): Json =>
            typeof listed[1] === "string" ? listed[1].toUpperCase() : (listed[1] ?? null);
          const tried = own.flatMap((_held, at) => standIns.map((put) => ({ at, put })));
          const asked = async (ask: Ask, listed: readonly Json[]): Promise<string> =>
            said(await send(ask, "GET", `/${slug}?${order}&after=${cursorOf(listed)}`));
          const answers = await tried.reduce<
            Promise<readonly Readonly<{ sent: string; typescript: string; rust: string }>[]>
          >(
            async (earlier, { at, put }) => [
              ...(await earlier),
              {
                sent: `${order}: ${JSON.stringify(put)} at ${at}`,
                typescript: await asked(ts, changed(own, at, put)),
                rust: await asked(rust, changed(other, at, put)),
              },
            ],
            Promise.resolve([]),
          );
          const inCapitals = {
            sent: `${order}: its key in capitals`,
            typescript: await asked(ts, changed(own, 1, shouted(own))),
            rust: await asked(rust, changed(other, 1, shouted(other))),
          };
          // One value too few, and one too many.
          const lengths = await [own.slice(0, -1), [...own, null]].reduce<
            Promise<readonly Readonly<{ sent: string; typescript: string; rust: string }>[]>
          >(
            async (earlier, listed) => [
              ...(await earlier),
              {
                sent: `${order}: ${listed.length} values`,
                typescript: await asked(ts, listed),
                rust: await asked(
                  rust,
                  listed.length < own.length ? other.slice(0, -1) : [...other, null],
                ),
              },
            ],
            Promise.resolve([]),
          );

          return [...before, ...answers, inCapitals, ...lengths];
        }, Promise.resolve([]));

        reported(
          slug,
          "cursors",
          forged
            .filter((answer) => answer.typescript !== answer.rust)
            .map(({ sent, typescript: mine, rust: theirs }) => ({
              sent,
              typescript: mine,
              rust: theirs,
            })),
        );
        expect(forged.map(({ sent, rust: answer }) => ({ sent, answer }))).toEqual(
          forged.map(({ sent, typescript: answer }) => ({ sent, answer })),
        );

        // Text that is no cursor, the same text to both, and a cursor beside
        // what else a query says.
        const real = nextOf(await send(ts, "GET", `/${slug}?limit=1`)) ?? "";
        const theirs = nextOf(await send(rust, "GET", `/${slug}?limit=1`)) ?? "";
        const addressed = encodeURIComponent(key);
        const texts = [
          "after=",
          "after=next",
          "after=%20",
          "after=0",
          "after=FF",
          "after=ff",
          "after=c0af",
          "after=eda080",
          // Bytes that are not UTF-8, inside text that would otherwise be read.
          `after=${hexOf('[null,"')}c0af${hexOf('"]')}`,
          `after=${hexOf('[null,"')}eda080${hexOf('"]')}`,
          `after=${hexOf('[null,"')}ff${hexOf('"]')}`,
          `after=${hexOf("")}`,
          `after=${hexOf("{")}`,
          `after=${hexOf("{}")}`,
          `after=${hexOf("null")}`,
          `after=${hexOf('"a"')}`,
          `after=${hexOf("[]")}`,
          `after=${hexOf("[null]")}`,
          `after=${hexOf("[7,1]")}`,
          `after=${hexOf("[true,1]")}`,
          `after=${hexOf("[[],1]")}`,
          `after=${hexOf("[null,[1]]")}`,
          `after=${hexOf('[null,{"a":1}]')}`,
          `after=${hexOf('[null,"a",[]]')}`,
          `after=${hexOf("[null,1e999]")}`,
          `after=${hexOf("[null,-1e999]")}`,
          `after=${hexOf("[1e999,1]")}`,
          `after=${hexOf('[null,"\\ud800"]')}`,
          `after=${hexOf('["\\ud800",1]')}`,
          `after=${hexOf('[null,"\\udc00\\ud800"]')}`,
          `after=${hexOf('[null,"\\ud83d\\ude00"]')}`,
          `after=${hexOf('[null,"a"]x')}`,
          `after=${hexOf(' [ null , "a" ] ')}`,
          `after=${hexOf('\ufeff[null,"a"]')}`,
          `after=${hexOf("[null,01]")}`,
          `after=${hexOf("[null,1.]")}`,
          `after=${hexOf("[null,+1]")}`,
          `after=${hexOf("[null,1.0]")}`,
          `after=${hexOf("[null,-0]")}`,
          `after=${hexOf("[null,1e0]")}`,
          `after=${hexOf("[null,12345678901234567890]")}`,
          `after=${hexOf("[null,NaN]")}`,
          `after=${hexOf("[null,'a']")}`,
          `after=${hexOf(`${"[".repeat(200)}${"]".repeat(200)}`)}`,
          `after=${hexOf(`[null,${"[".repeat(200)}${"]".repeat(200)}]`)}`,
          `after=${hexOf(`["${key}","a"]`)}`,
          `sort=${addressed}&after=${hexOf(`["${key}","a"]`)}`,
          `sort=${addressed}&after=${hexOf(`["${key}",1]`)}`,
          `sort=${addressed}&after=${hexOf(`["-${key}",1]`)}`,
          `sort=-${addressed}&after=${hexOf(`["-${key}","a"]`)}`,
          `sort=-${addressed}&after=${hexOf(`["-${key}",1]`)}`,
          `sort=${addressed}&after=${hexOf(`["${key}",null]`)}`,
          `sort=${addressed}&after=${hexOf(`["${key}","a","a"]`)}`,
          // A second question mark is part of the first parameter's name, and
          // names one no list has. Each of these follows the `?` the query
          // starts with.
          "?after=ab",
          "?limit=1",
          "?",
          `?sort=${addressed}`,
          "limit=1&?offset=1",
        ];
        const beside = (cursor: string): readonly string[] => [
          `after=${cursor}`,
          `after=${cursor}&offset=0`,
          `offset=1&after=${cursor}`,
          `after=${cursor}&offset=`,
          `after=${cursor}&after=${cursor}`,
          `after=${cursor}&after=`,
          `after=&after=${cursor}`,
          `after=${cursor}&limit=0`,
          `after=${cursor}&limit=1`,
          `after=${cursor}&colour=red`,
          `colour=red&after=next`,
          `after=${cursor}&sort=nothing`,
          `after=next&sort=nothing`,
          `after=next&sort=nothing&colour=red`,
          `sort=${addressed}&after=${cursor}`,
          `sort=-${addressed}&after=${cursor}`,
          `After=${cursor}`,
          `after=${cursor.toUpperCase()}`,
          `after=${cursor}00`,
          `after=${cursor}0`,
          `after=${cursor.slice(2)}`,
        ];
        const toBoth = await [
          ...texts.map((query) => ({ query, mine: query, other: query })),
          ...beside(real).map((mine, at) => ({
            query: beside("(its own)")[at] ?? "",
            mine,
            other: beside(theirs)[at] ?? "",
          })),
        ].reduce<Promise<readonly Readonly<{ query: string; typescript: string; rust: string }>[]>>(
          async (previous, { query, mine, other }) => [
            ...(await previous),
            {
              query,
              typescript: said(await send(ts, "GET", `/${slug}?${mine}`)),
              rust: said(await send(rust, "GET", `/${slug}?${other}`)),
            },
          ],
          Promise.resolve([]),
        );
        const saidTo = (query: string): string | undefined =>
          toBoth.find((answer) => answer.query === query)?.typescript;
        const refusedWith = (...issues: readonly (readonly [string, string])[]): string =>
          `422 ${JSON.stringify({
            error: "invalid",
            issues: issues.map(([path, message]) => ({ path, message })),
          })}`;

        expect(toBoth.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
          toBoth.map(({ query, typescript: answer }) => ({ query, answer })),
        );

        // Something was asked, and answered the right way round. A list with
        // no cursor gave none to ask with ("its own" is then no text at all),
        // and says of every `after` how it is read on: of text that is no
        // cursor, of what a cursor for it would have been, and beside a filter
        // it does not have, where both are wrong and both are said.
        const unreadable = refusedWith(["after", "Not a cursor this list gave"]);
        const byOffsetOnly = refusedWith([
          "after",
          "Cannot be given in this order, which is read on by offset",
        ]);
        const saidOfEach: readonly (readonly [query: string, said: string])[] = noCursor
          ? [
              ["after=", byOffsetOnly],
              ["after=next", byOffsetOnly],
              ["after=FF", byOffsetOnly],
              [`after=${hexOf("[]")}`, byOffsetOnly],
              [`after=${hexOf("[null,1e999]")}`, byOffsetOnly],
              [`after=${hexOf('[null,"\\ud800"]')}`, byOffsetOnly],
              [`after=${hexOf(`["${key}","a"]`)}`, byOffsetOnly],
              [`sort=${addressed}&after=${hexOf(`["${key}","a"]`)}`, byOffsetOnly],
              [`sort=-${addressed}&after=${hexOf(`["-${key}","a"]`)}`, byOffsetOnly],
              ["after=(its own)", byOffsetOnly],
              ["after=(its own)&limit=1", byOffsetOnly],
              [
                "after=(its own)&colour=red",
                refusedWith(
                  ["colour", "Not something this list can be narrowed by"],
                  ["after", "Cannot be given in this order, which is read on by offset"],
                ),
              ],
            ]
          : [
              ["after=", unreadable],
              ["after=next", unreadable],
              ["after=FF", unreadable],
              [`after=${hexOf("[]")}`, unreadable],
              [`after=${hexOf("[null,1e999]")}`, unreadable],
              [`after=${hexOf('[null,"\\ud800"]')}`, unreadable],
              [
                `after=${hexOf(`["${key}","a"]`)}`,
                refusedWith(["after", "Made for another order than the one asked for"]),
              ],
              ["after=(its own)", `200 ${bodies.length - 1} of ${bodies.length}`],
              [
                "after=(its own)&limit=1",
                `200 1 of ${bodies.length}${bodies.length > 2 ? ", and more" : ""}`,
              ],
              [
                "after=(its own)&colour=red",
                refusedWith(["colour", "Not something this list can be narrowed by"]),
              ],
            ];

        expect(real === "").toBe(noCursor);
        expect(theirs === "").toBe(noCursor);
        expect(saidOfEach.map(([query]) => [query, saidTo(query)])).toEqual(saidOfEach);
        // Twice, and beside an `offset`, it is refused for that, cursor or no.
        expect(saidTo("after=(its own)&offset=0")).toBe(
          refusedWith(["after", "Cannot be given with offset"]),
        );
        expect(saidTo("after=(its own)&offset=")).toBe(
          refusedWith(["after", "Cannot be given with offset"]),
        );
        expect(saidTo("after=(its own)&after=(its own)")).toBe(
          refusedWith(["after", "Given more than once"]),
        );
        // An order that is refused is what is wrong, said alone.
        expect(saidTo("after=next&sort=nothing")).toBe(
          refusedWith(["sort", "Not something this list can be sorted by"]),
        );
        expect(saidTo("After=(its own)")).toBe(
          refusedWith(["After", "Not something this list can be narrowed by"]),
        );
        // `??after=ab` is a parameter called `?after`, and not a cursor.
        expect(saidTo("?after=ab")).toBe(
          refusedWith(["?after", "Not something this list can be narrowed by"]),
        );
        expect(saidTo("?limit=1")).toBe(
          refusedWith(["?limit", "Not something this list can be narrowed by"]),
        );
        expect(saidTo("?")).toBe(refusedWith(["?", "Not something this list can be narrowed by"]));
        expect(saidTo("limit=1&?offset=1")).toBe(
          refusedWith(["?offset", "Not something this list can be narrowed by"]),
        );

        // A record made between two pages: every record that was there is
        // read once, by each, whatever key the new one was given.
        const between = async (ask: Ask): Promise<Readonly<{ once: boolean; all: boolean }>> => {
          const whole = keysIn(await send(ask, "GET", `/${slug}`));
          const page = await send(ask, "GET", `/${slug}?limit=2`);
          // Under a key no record has yet, where the key is the client's to give.
          const held = first[key];
          const fresh: Json =
            typeof held === "number"
              ? 4242
              : typeof held === "string" && lowest(held) !== ""
                ? "99999999-9999-4999-8999-999999999999"
                : "QQ-7";
          const made = await send(
            ask,
            "POST",
            `/${slug}`,
            sentAs(held === undefined ? first : { ...first, [key]: fresh }),
          );
          const next = nextOf(page);
          const rest = next === undefined ? [] : await walked(ask, "", 2, next);
          const read = [...keysIn(page), ...(typeof rest === "string" ? [] : rest.flat())];

          return {
            once: made.status === 201 && new Set(read).size === read.length,
            all: whole.every((held) => read.includes(held)),
          };
        };

        // Where the list has a cursor to read on from. Where it has none,
        // the first page is all there is to read this way, and the rest is
        // read by `offset`, which promises nothing of a record made meanwhile.
        expect([await between(ts), await between(rust)]).toEqual([
          { once: true, all: !noCursor || bodies.length <= 2 },
          { once: true, all: !noCursor || bodies.length <= 2 },
        ]);
      });

      it("to a list asked for as CSV, byte for byte, narrowed, sorted, paged and empty", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const first = example.create as Readonly<Record<string, Json>>;
        const mintsKey = made.includes(key);

        // Text a CSV writer has to quote, double, guard or leave alone, put in
        // each text property of the example in turn; and numbers it has to
        // write as JSON does, in each number property. A body either refuses
        // is refused by both (that is held elsewhere), and lists nothing.
        const texts = [
          "a,b",
          'a"b',
          "a\r\nb",
          "a\nb",
          "=1+1",
          "+1",
          "-1",
          "@x",
          "\t=1",
          "'=1",
          "''-1",
          "'a",
          " a ",
          "",
          "Café ☕ 😀",
        ];
        const numbers = [-1.5, 0.1, 1e21, 1e-7, 123456789012, 9007199254740991, MINUS_ZERO];
        const csvBodies = Object.entries(first).flatMap(([name, value]) =>
          typeof value === "string"
            ? texts.map((text) => ({ [name]: text }))
            : typeof value === "number"
              ? numbers.map((number) => ({ [name]: number }))
              : [],
        );
        // And in a property that may hold text or something else, which both
        // write as its JSON, in quotes, so that a file taken in reads back the
        // text it was: every text above, text that spells a number, a true,
        // nothing and JSON of its own, and what is not text.
        const looseBodies = (LOOSE[slug] ?? []).flatMap((name) =>
          [...texts, "5", "true", "null", '{"a":1}', 5, true, [1, "a"]].map((value) => ({
            [name]: value,
          })),
        );
        const bodies = [
          first,
          ...[...ordered, ...csvBodies, ...looseBodies].map((put) => putIn(first, put)),
        ];

        type Exported = Readonly<{
          status: number;
          headers: readonly (string | null)[];
          /** The file, with what a server made for itself written as `(made)`, or the refusal. */
          text: string;
          rows: number;
        }>;

        /**
         * The cells of a CSV, each as the text it was written as, quotes and
         * all. Every row ends in CR LF, so each cell is followed by a comma or
         * by one; anything that is not a cell is left out of the matches, and
         * the cells are then put back together to show nothing was.
         */
        const cellsOf = (text: string): readonly (readonly string[])[] =>
          [...text.matchAll(/("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r\n)/g)]
            .reduce<readonly (readonly string[])[]>(
              (rows, [, cell = "", after]) => {
                const open = rows.at(-1) ?? [];
                const done = rows.slice(0, -1);
                const row = [...open, cell];

                return after === "\r\n" ? [...done, row, []] : [...done, row];
              },
              [[]],
            )
            .filter((row) => row.length > 0);

        const exportedBy = async (
          ask: Ask,
          query: string,
          accept = "text/csv",
        ): Promise<Exported> => {
          const response = await ask(`/${slug}${query === "" ? "" : `?${query}`}`, {
            headers: { accept },
          });
          const bytes = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
            await response.arrayBuffer(),
          );
          const headers = [
            response.headers.get("content-type"),
            response.headers.get("content-disposition"),
            response.headers.get("x-total-count"),
            response.headers.get("vary"),
          ];

          if (response.status !== 200 || !bytes.startsWith("﻿"))
            return { status: response.status, headers, text: bytes, rows: 0 };

          const rows = cellsOf(bytes.slice(1));
          const [header = [], ...records] = rows;
          const madeAt = header.flatMap((name, index) => (made.includes(name) ? [index] : []));
          const written = records.map(
            (row) =>
              `${row.map((cell, index) => (madeAt.includes(index) ? "(made)" : cell)).join(",")}\r\n`,
          );
          const whole = rows.map((row) => `${row.join(",")}\r\n`).join("");

          // Every byte after the BOM is in a cell or between two.
          expect(whole).toBe(bytes.slice(1));

          // A key a server mints is its own, and a list is in key order: which
          // record comes first is not the two servers' to agree on, and the
          // rows are compared as a set.
          return {
            status: 200,
            headers,
            text: `${header.join(",")}\r\n${(mintsKey ? [...written].sort() : written).join("")}`,
            rows: records.length,
          };
        };

        const names = namesTried(first, key);
        const scalars = Object.entries(first).flatMap(([name, value]) =>
          typeof value === "string" || typeof value === "number" || typeof value === "boolean"
            ? [`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`]
            : [],
        );
        const queries = [
          "",
          "limit=2",
          "limit=2&offset=1",
          "offset=100000",
          "limit=0",
          "limit=10001",
          ...names.map((name) => `sort=-${encodeURIComponent(name)}`),
          ...scalars.map((narrowed) => `${narrowed}&sort=${encodeURIComponent(key)}`),
          // A list refuses what it does not have, as CSV as well.
          "colour=red",
        ];
        const accepts = [
          "TEXT/CSV",
          "text/csv; charset=utf-8",
          "application/json;q=0.9, text/csv",
          "text/csv;q=0",
          "text/csv;q=0.000",
          "*/*",
          "text/*",
          "application/json",
          "text/csvx",
          // Nothing before the semicolon is no type, `text/csv` a parameter.
          ";text/csv",
          "text/html,;text/csv",
        ];

        const asked = async (): Promise<readonly Readonly<Record<string, unknown>>[]> => {
          const answers = await queries.reduce<
            Promise<readonly Readonly<Record<string, unknown>>[]>
          >(async (previous, query) => {
            const before = await previous;
            const [fromTs, fromRust] = [await exportedBy(ts, query), await exportedBy(rust, query)];
            // A page is compared whole, row order and all, only where the
            // two can agree on which records are on it.
            const paged = mintsKey && /limit|offset/.test(query);
            const kept = (answer: Exported) =>
              paged ? { ...answer, text: `${answer.rows} rows` } : answer;

            return [...before, { query, typescript: kept(fromTs), rust: kept(fromRust) }];
          }, Promise.resolve([]));

          return answers;
        };

        // Nothing stored yet: a header row alone.
        const empty = await asked();

        expect(empty.filter((one) => spelled(one["typescript"]) !== spelled(one["rust"]))).toEqual(
          [],
        );
        expect(empty[0]?.["typescript"]).toMatchObject({ status: 200, rows: 0 });

        // One at a time and a moment apart, so that the moments a server
        // stamps are in the order the records were made in, on both.
        const statuses = await bodies.reduce<Promise<readonly (readonly number[])[]>>(
          async (previous, body) => {
            const before = await previous;

            await aMoment();

            return [
              ...before,
              [
                (await send(ts, "POST", `/${slug}`, sentAs(body))).status,
                (await send(rust, "POST", `/${slug}`, sentAs(body))).status,
              ],
            ];
          },
          Promise.resolve([]),
        );

        expect(statuses.filter(([fromTs, fromRust]) => fromTs !== fromRust)).toEqual([]);

        const full = await asked();
        const differences = full.filter(
          (one) => spelled(one["typescript"]) !== spelled(one["rust"]),
        );

        reported(
          slug,
          "csv",
          differences.map((one) => ({
            sent: one["query"],
            typescript: spelled(one["typescript"]),
            rust: spelled(one["rust"]),
          })),
        );
        expect(differences).toEqual([]);
        // The whole list was written, and more than the example alone.
        expect(full[0]?.["typescript"]).toMatchObject({ status: 200 });
        expect((full[0]?.["typescript"] as Exported).rows).toBeGreaterThan(1);

        // What is taken for asking for CSV, and what is not, alike.
        const kinds = async (ask: Ask): Promise<readonly (string | null)[]> =>
          accepts.reduce<Promise<readonly (string | null)[]>>(async (previous, accept) => {
            const before = await previous;
            const response = await ask(`/${slug}?limit=1`, { headers: { accept } });

            await response.arrayBuffer();

            return [...before, `${response.status} ${response.headers.get("content-type")}`];
          }, Promise.resolve([]));

        expect(await kinds(rust)).toEqual(await kinds(ts));
      });

      it("to a list asked for as CSV, byte for byte, narrowed, sorted, paged and empty", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const first = example.create as Readonly<Record<string, Json>>;
        const mintsKey = made.includes(key);

        // Text a CSV writer has to quote, double, guard or leave alone, put in
        // each text property of the example in turn; and numbers it has to
        // write as JSON does, in each number property. A body either refuses
        // is refused by both (that is held elsewhere), and lists nothing.
        const texts = [
          "a,b",
          'a"b',
          "a\r\nb",
          "a\nb",
          "=1+1",
          "+1",
          "-1",
          "@x",
          "\t=1",
          "'=1",
          "''-1",
          "'a",
          " a ",
          "",
          "Café ☕ 😀",
        ];
        const numbers = [-1.5, 0.1, 1e21, 1e-7, 123456789012, 9007199254740991, MINUS_ZERO];
        const csvBodies = Object.entries(first).flatMap(([name, value]) =>
          typeof value === "string"
            ? texts.map((text) => ({ [name]: text }))
            : typeof value === "number"
              ? numbers.map((number) => ({ [name]: number }))
              : [],
        );
        // And in a property that may hold text or something else, which both
        // write as its JSON, in quotes, so that a file taken in reads back the
        // text it was: every text above, text that spells a number, a true,
        // nothing and JSON of its own, and what is not text.
        const looseBodies = (LOOSE[slug] ?? []).flatMap((name) =>
          [...texts, "5", "true", "null", '{"a":1}', 5, true, [1, "a"]].map((value) => ({
            [name]: value,
          })),
        );
        const bodies = [
          first,
          ...[...ordered, ...csvBodies, ...looseBodies].map((put) => putIn(first, put)),
        ];

        type Exported = Readonly<{
          status: number;
          headers: readonly (string | null)[];
          /** The file, with what a server made for itself written as `(made)`, or the refusal. */
          text: string;
          rows: number;
        }>;

        /**
         * The cells of a CSV, each as the text it was written as, quotes and
         * all. Every row ends in CR LF, so each cell is followed by a comma or
         * by one; anything that is not a cell is left out of the matches, and
         * the cells are then put back together to show nothing was.
         */
        const cellsOf = (text: string): readonly (readonly string[])[] =>
          [...text.matchAll(/("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r\n)/g)]
            .reduce<readonly (readonly string[])[]>(
              (rows, [, cell = "", after]) => {
                const open = rows.at(-1) ?? [];
                const done = rows.slice(0, -1);
                const row = [...open, cell];

                return after === "\r\n" ? [...done, row, []] : [...done, row];
              },
              [[]],
            )
            .filter((row) => row.length > 0);

        const exportedBy = async (
          ask: Ask,
          query: string,
          accept = "text/csv",
        ): Promise<Exported> => {
          const response = await ask(`/${slug}${query === "" ? "" : `?${query}`}`, {
            headers: { accept },
          });
          const bytes = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
            await response.arrayBuffer(),
          );
          // A JSON answer's type is each framework's own spelling of it, and
          // its body is compared as what it says (the refusals are held to
          // each other elsewhere): what is compared here is that it is one.
          const type = response.headers.get("content-type") ?? "";
          const headers = [
            type.startsWith("application/json") ? "JSON" : type,
            response.headers.get("content-disposition"),
            response.headers.get("x-total-count"),
            response.headers.get("vary"),
          ];

          if (type.startsWith("application/json"))
            return {
              status: response.status,
              headers,
              text: spelled(JSON.parse(bytes) as unknown),
              rows: 0,
            };
          if (response.status !== 200 || !bytes.startsWith("\uFEFF"))
            return { status: response.status, headers, text: bytes, rows: 0 };

          const rows = cellsOf(bytes.slice(1));
          const [header = [], ...records] = rows;
          const madeAt = header.flatMap((name, index) => (made.includes(name) ? [index] : []));
          const written = records.map(
            (row) =>
              `${row.map((cell, index) => (madeAt.includes(index) ? "(made)" : cell)).join(",")}\r\n`,
          );
          const whole = rows.map((row) => `${row.join(",")}\r\n`).join("");

          // Every byte after the BOM is in a cell or between two.
          expect(whole).toBe(bytes.slice(1));

          // A key a server mints is its own, and a list is in key order: which
          // record comes first is not the two servers' to agree on, and the
          // rows are compared as a set.
          return {
            status: 200,
            headers,
            text: `${header.join(",")}\r\n${(mintsKey ? [...written].sort() : written).join("")}`,
            rows: records.length,
          };
        };

        const names = namesTried(first, key);
        const scalars = Object.entries(first).flatMap(([name, value]) =>
          typeof value === "string" || typeof value === "number" || typeof value === "boolean"
            ? [`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`]
            : [],
        );
        const queries = [
          "",
          "limit=2",
          "limit=2&offset=1",
          "offset=100000",
          "limit=0",
          "limit=10001",
          ...names.map((name) => `sort=-${encodeURIComponent(name)}`),
          ...scalars.map((narrowed) => `${narrowed}&sort=${encodeURIComponent(key)}`),
          // A list refuses what it does not have, as CSV as well.
          "colour=red",
        ];
        const accepts = [
          "TEXT/CSV",
          "text/csv; charset=utf-8",
          "application/json;q=0.9, text/csv",
          "text/csv;q=0",
          "text/csv;q=0.000",
          "*/*",
          "text/*",
          "application/json",
          "text/csvx",
          // Nothing before the semicolon is no type, `text/csv` a parameter.
          ";text/csv",
          "text/html,;text/csv",
        ];

        const asked = async (): Promise<readonly Readonly<Record<string, unknown>>[]> => {
          const answers = await queries.reduce<
            Promise<readonly Readonly<Record<string, unknown>>[]>
          >(async (previous, query) => {
            const before = await previous;
            const [fromTs, fromRust] = [await exportedBy(ts, query), await exportedBy(rust, query)];
            // A page is compared whole, row order and all, only where the
            // two can agree on which records are on it.
            const paged = mintsKey && /limit|offset/.test(query);
            const kept = (answer: Exported) =>
              paged ? { ...answer, text: `${answer.rows} rows` } : answer;

            return [...before, { query, typescript: kept(fromTs), rust: kept(fromRust) }];
          }, Promise.resolve([]));

          return answers;
        };

        // Nothing stored yet: a header row alone.
        const empty = await asked();

        expect(empty.filter((one) => spelled(one["typescript"]) !== spelled(one["rust"]))).toEqual(
          [],
        );
        expect(empty[0]?.["typescript"]).toMatchObject({ status: 200, rows: 0 });

        // One at a time and a moment apart, so that the moments a server
        // stamps are in the order the records were made in, on both.
        const statuses = await bodies.reduce<Promise<readonly (readonly number[])[]>>(
          async (previous, body) => {
            const before = await previous;

            await aMoment();

            return [
              ...before,
              [
                (await send(ts, "POST", `/${slug}`, sentAs(body))).status,
                (await send(rust, "POST", `/${slug}`, sentAs(body))).status,
              ],
            ];
          },
          Promise.resolve([]),
        );

        expect(statuses.filter(([fromTs, fromRust]) => fromTs !== fromRust)).toEqual([]);

        const full = await asked();
        const differences = full.filter(
          (one) => spelled(one["typescript"]) !== spelled(one["rust"]),
        );

        reported(
          slug,
          "csv",
          differences.map((one) => ({
            sent: one["query"],
            typescript: spelled(one["typescript"]),
            rust: spelled(one["rust"]),
          })),
        );
        expect(differences).toEqual([]);
        // The whole list was written, and more than the example alone.
        expect(full[0]?.["typescript"]).toMatchObject({ status: 200 });
        expect((full[0]?.["typescript"] as Exported).rows).toBeGreaterThan(1);

        // What is taken for asking for CSV, and what is not, alike.
        const kinds = async (ask: Ask): Promise<readonly (string | null)[]> =>
          accepts.reduce<Promise<readonly (string | null)[]>>(async (previous, accept) => {
            const before = await previous;
            const response = await ask(`/${slug}?limit=1`, { headers: { accept } });

            await response.arrayBuffer();

            return [
              ...before,
              `${response.status} ${String(response.headers.get("content-type")?.startsWith("text/csv"))}`,
            ];
          }, Promise.resolve([]));

        expect(await kinds(rust)).toEqual(await kinds(ts));
      });

      it("to a list narrowed to a range of each of its fields, at either end, and of what has none", async () => {
        const rust = await storage.service();
        const ts = typescript();
        const first = example.create as Readonly<Record<string, Json>>;
        // The records the orders above were chosen for: a blank in each field
        // that can have one, two that hold the same, 0 beside -0, and two
        // instants a column keeps apart inside one millisecond.
        const bodies = [first, ...ordered.map((put) => putIn(first, put))];

        // One at a time and a moment apart, so that the moments a server
        // stamps are in the order the records were made in, on both, and no
        // two of them are one millisecond.
        const stored = await bodies.reduce<
          Promise<readonly Readonly<{ typescript: Answer; rust: Answer }>[]>
        >(async (previous, body) => {
          const before = await previous;

          await aMoment();

          return [
            ...before,
            {
              typescript: await send(ts, "POST", `/${slug}`, sentAs(body)),
              rust: await send(rust, "POST", `/${slug}`, sentAs(body)),
            },
          ];
        }, Promise.resolve([]));

        expect(stored.map((answer) => [answer.typescript.status, answer.rust.status])).toEqual(
          bodies.map(() => [201, 201]),
        );

        type Row = Readonly<Record<string, unknown>>;
        /** A side's own records, in the order they were made in: its keys and its stamps. */
        type Side = Readonly<{ ask: Ask; mine: readonly Row[] }>;

        const sides: Readonly<{ typescript: Side; rust: Side }> = {
          typescript: {
            ask: ts,
            mine: stored.map((answer) => recordsIn(answer.typescript)[0] ?? {}),
          },
          rust: { ask: rust, mine: stored.map((answer) => recordsIn(answer.rust)[0] ?? {}) },
        };

        /**
         * A narrowed list as what there is to agree on: which records are on
         * it, each as the place it was made in, since a key a server mints is
         * that server's own; and how many it says there are.
         *
         * Of a page, how many are on it and not which. A list no order was
         * asked of is in the order of its keys where nothing stamps it, and a
         * key a server mints is a random one: the second record of a page of
         * one is whichever each service's own keys put there, and two
         * services that agree in everything were asked for two records.
         */
        const heldBy = async (
          { ask, mine }: Side,
          query: string,
          page: boolean,
        ): Promise<unknown> => {
          const answer = await send(ask, "GET", `/${slug}?${query}`);
          const keys = mine.map((record) => spelled(record[key]));
          const found = recordsIn(answer);

          return answer.status === 200
            ? {
                status: 200,
                records: page
                  ? found.length
                  : [...found.map((record) => keys.indexOf(spelled(record[key])))].sort(
                      (left, right) => left - right,
                    ),
                total: (answer.body as Readonly<{ total: unknown }>).total,
              }
            : saidOf(answer);
        };

        const pair = (name: string, value: string): string =>
          `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
        // The record's own fields, with the ones only a server writes, and a
        // field named as an end of a range is. Every one is tried with every
        // spelling, whether it has a range or not: which of them do is one of
        // the things to agree on.
        const fields = [...new Set([...Object.keys(first), key, ...made, "value.from"])];
        const others = namesTried(first, key).filter((name) => !fields.includes(name));
        /** What the records hold in a field, as a query would spell each: the ends that part them. */
        const held = (name: string): readonly string[] => [
          ...new Set(
            bodies.flatMap((body) => {
              const value = (body as Readonly<Record<string, Json>>)[name];

              return value === MINUS_ZERO
                ? ["-0"]
                : typeof value === "string" || typeof value === "number"
                  ? [String(value)]
                  : [];
            }),
          ),
        ];
        // Every way a query can spell an end of a range, for each kind of
        // field that has one, and what is an end of none.
        const spellings = [
          "",
          // A whole number, and a fraction: with a sign, with noughts, with an
          // exponent, past what either can hold, and in no notation a query has.
          "0",
          "-0",
          "1",
          "007",
          "-7",
          "+7",
          " 7",
          "7 ",
          "7.0",
          "7e0",
          "0.5",
          "-0.5",
          ".5",
          "5.",
          "1e2",
          "1E+2",
          "1e-2",
          "1e",
          "e1",
          "0.1e1",
          "1e308",
          "1e999",
          "-1e999",
          "1e-400",
          "0.30000000000000004",
          "NaN",
          "Infinity",
          "-Infinity",
          "inf",
          "0x7",
          "1_000",
          "1,5",
          "٧",
          "9007199254740991",
          "9007199254740992",
          "-9007199254740991",
          "9007199254740993.5",
          "99999999999999999999",
          // A day: one a calendar has, one it has not, and the first and the
          // last that four digits can spell.
          "2030-01-02",
          "2030-01-19",
          "2030-01-20",
          "2028-02-29",
          "2030-02-29",
          "2030-02-30",
          "2030-1-2",
          "20300102",
          "0000-01-01",
          "0001-01-01",
          "9999-12-31",
          "10000-01-01",
          // A point in time: to the second, to the millisecond, finer than a
          // record shows, in another zone, and spelled as no record is.
          "2030-01-18T09:30:00Z",
          "2030-01-18T09:30:00.000Z",
          "2030-01-18T09:30:00.1Z",
          "2030-01-18T09:30:00.12Z",
          "2030-01-18T09:30:00.122Z",
          "2030-01-18T09:30:00.123Z",
          "2030-01-18T09:30:00.1239Z",
          "2030-01-18T09:30:00.1239999Z",
          "2030-01-18T09:30:00.123456789012Z",
          "2030-01-18T09:30:00.124Z",
          "2030-01-21T09:30:00.0001Z",
          "2030-01-21T09:30:00.0004Z",
          "2030-01-18T09:30:00+00:00",
          "2030-01-18T11:30:00+02:00",
          "2030-01-18T09:30:00",
          "2030-01-18T09:30:00z",
          "2030-01-18t09:30:00Z",
          "2030-01-18T09:30Z",
          "2030-01-18 09:30:00Z",
          "2030-01-18T24:00:00Z",
          "2030-01-18T23:59:60Z",
          "2030-02-30T09:30:00Z",
          "0000-01-01T00:00:00Z",
          "0001-01-01T00:00:00Z",
          "9999-12-31T23:59:59.999Z",
          "9999-12-31T23:59:59.9999Z",
          "1900000000000",
          // And what is none of them.
          "x",
          "true",
          "null",
          "a\u0000b",
          "é",
        ];
        // The other end is read by the same reader, so it is asked what parts
        // a list the other way: an end of each kind, and what is none.
        const mosts = [
          "",
          "0",
          "-0",
          "1",
          "0.5",
          "1e2",
          "9007199254740991",
          "2030-01-02",
          "2030-01-19",
          "0001-01-01",
          "2030-01-18T09:30:00Z",
          "2030-01-18T09:30:00.122Z",
          "2030-01-18T09:30:00.123Z",
          "2030-01-18T09:30:00.1239Z",
          "9999-12-31T23:59:59.9999Z",
          "x",
        ];

        /** One thing to ask both: as it is compared, and as each is asked it. */
        type Asked = Readonly<{
          said: string;
          of: (mine: readonly Row[]) => string;
          /** Whether it asks for a page of the list in the list's own order: see `heldBy`. */
          page: boolean;
        }>;

        const same = (query: string): Asked => ({ said: query, of: () => query, page: false });
        const paged = (query: string): Asked => ({ ...same(query), page: true });
        const queries: readonly Asked[] = [
          ...fields.flatMap((name) => [
            ...[...new Set([...held(name), ...spellings])].map((value) =>
              same(pair(`${name}.from`, value)),
            ),
            ...[...new Set([...held(name), ...mosts])].map((value) =>
              same(pair(`${name}.to`, value)),
            ),
            // Both ends, each value a record holds as the least and as the
            // most: the range of one value, and the least above the most.
            ...held(name).flatMap((least) =>
              held(name).map((most) =>
                same(`${pair(`${name}.from`, least)}&${pair(`${name}.to`, most)}`),
              ),
            ),
            // A page of what was found, and what was found put in an order.
            ...held(name)
              .slice(0, 1)
              .flatMap((least) => [
                paged(`${pair(`${name}.from`, least)}&limit=1&offset=1`),
                same(`${pair(`${name}.from`, least)}&sort=${encodeURIComponent(`-${key}`)}`),
                // Beside the value itself, where the field is a filter too.
                same(`${pair(name, least)}&${pair(`${name}.to`, least)}`),
              ]),
            // An end given twice, alike and not, and one end beside the other's refusal.
            same(`${pair(`${name}.from`, "1")}&${pair(`${name}.from`, "1")}`),
            same(`${pair(`${name}.to`, "1")}&${pair(`${name}.to`, "2")}`),
            same(`${pair(`${name}.to`, "x")}&${pair(`${name}.from`, "x")}`),
            // The two suffixes are the whole of it, as they are spelled.
            ...[
              ".From",
              ".FROM",
              ".from.to",
              ".from.from",
              ".",
              ".min",
              "[from]",
              ".from ",
              "..from",
            ].map((suffix) => same(pair(`${name}${suffix}`, "1"))),
            // What each server wrote there itself, which is that server's own:
            // each is asked for everything since its own second record, and
            // everything up to it.
            ...(made.includes(name)
              ? [".from", ".to"].map((suffix) => ({
                  said: `${name}${suffix}=(its own second)`,
                  of: (mine: readonly Row[]): string =>
                    pair(`${name}${suffix}`, String(mine[1]?.[name])),
                  page: false,
                }))
              : []),
          ]),
          ...others.flatMap((name) =>
            [".from", ".to"].flatMap((suffix) =>
              ["1", "x"].map((value) => same(pair(`${name}${suffix}`, value))),
            ),
          ),
          // The parameters a list reads for itself have no range of their own.
          ...[
            "limit.from=1",
            "offset.to=1",
            "sort.from=1",
            ".from=1",
            ".to=1",
            "from=1",
            "to=1",
          ].map(same),
          // Several things wrong at once, among the ones that page and sort.
          same(
            `colour.from=red&limit=1&${pair(`${key}.to`, "x")}&sort=nothing&colour.from=blue&shape.to=1`,
          ),
        ];
        // A few at a time: several thousand requests at once is a test of the
        // machine, not of the two services.
        const batches = Array.from({ length: Math.ceil(queries.length / 25) }, (_, index) =>
          queries.slice(index * 25, index * 25 + 25),
        );
        const answers = await batches.reduce<
          Promise<readonly Readonly<{ query: string; typescript: unknown; rust: unknown }>[]>
        >(
          async (previous, batch) => [
            ...(await previous),
            ...(await Promise.all(
              batch.map(async ({ said, of, page }) => ({
                query: said,
                typescript: await heldBy(sides.typescript, of(sides.typescript.mine), page),
                rust: await heldBy(sides.rust, of(sides.rust.mine), page),
              })),
            )),
          ],
          Promise.resolve([]),
        );
        const saidTo = (query: string): unknown =>
          answers.find((answer) => answer.query === query)?.typescript;

        expect(answers.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
          answers.map(({ query, typescript: answer }) => ({ query, answer })),
        );

        // Something was asked, and answered the right way round: two services
        // that refused every range, or passed every one over, would agree too.
        const unnarrowable = (name: string): string =>
          `422 {"error":"invalid","issues":[{"path":"${name}","message":"Not something this list can be narrowed by"}]}`;
        const unreadable = (name: string, message: string): string =>
          `422 {"error":"invalid","issues":[{"path":"${name}","message":"${message}"}]}`;
        const everything = bodies.map((_, index) => index);

        expect(saidTo("colour.from=1")).toBe(unnarrowable("colour.from"));
        expect(saidTo("limit.from=1")).toBe(unnarrowable("limit.from"));
        expect(saidTo(".from=1")).toBe(unnarrowable(".from"));

        // The ranges the records above were chosen for, each record as the
        // place it has in `ordered`, after the example's own at 0.
        const chosen: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
          orders: {
            // The one with no discount is in no range of them, at either end.
            "discount.from=0": { status: 200, records: [0, 2, 3], total: 3 },
            "discount.to=1e2": { status: 200, records: [0, 2, 3], total: 3 },
            "discount.from=3.5&discount.to=3.5": { status: 200, records: [0, 3], total: 2 },
            "discount.from=97&discount.to=3.5": { status: 200, records: [], total: 0 },
            "discount.from=x": unreadable("discount.from", "Must be a number"),
            "discount.from=1e999": unreadable("discount.from", "Must be a number"),
            "discount.from=.5": unreadable("discount.from", "Must be a number"),
            // A choice among a few numbers is asked for by name, and has no range.
            "priority.from=1": unnarrowable("priority.from"),
            // The one with no day is in no range of them.
            "deliverBy.from=0001-01-01": { status: 200, records: [0, 2, 3], total: 3 },
            "deliverBy.to=2030-01-02": { status: 200, records: [2], total: 1 },
            "deliverBy.from=2030-02-30": unreadable(
              "deliverBy.from",
              "Must be a day, as YYYY-MM-DD",
            ),
            "deliverBy.from=0000-01-01": unreadable(
              "deliverBy.from",
              "Must be a day, as YYYY-MM-DD",
            ),
            // Two in one millisecond are one instant, whatever a column keeps
            // of them, and digits past the third are no part of an end.
            [`placedAt.from=${encodeURIComponent("2030-01-18T09:30:00.123Z")}`]: {
              status: 200,
              records: [1, 2],
              total: 2,
            },
            [`placedAt.to=${encodeURIComponent("2030-01-18T09:30:00.123Z")}`]: {
              status: 200,
              records: everything,
              total: 4,
            },
            [`placedAt.to=${encodeURIComponent("2030-01-18T09:30:00.1239Z")}`]: {
              status: 200,
              records: everything,
              total: 4,
            },
            [`placedAt.to=${encodeURIComponent("2030-01-18T09:30:00.122Z")}`]: {
              status: 200,
              records: [0, 3],
              total: 2,
            },
            [`placedAt.from=${encodeURIComponent("2030-01-18T09:30:00+00:00")}`]: unreadable(
              "placedAt.from",
              "Must be a date and time in UTC, as 2030-01-21T09:30:00Z",
            ),
            // Text has an order and no range.
            "notes.from=1": unnarrowable("notes.from"),
            "currency.to=1": unnarrowable("currency.to"),
            "discount.from=1&discount.from=1":
              '422 {"error":"invalid","issues":[{"path":"discount.from","message":"Given more than once"}]}',
          },
          products: {
            // 0 and -0 are one price, at either end and spelled either way.
            "price.to=0": { status: 200, records: [1, 2], total: 2 },
            "price.to=-0": { status: 200, records: [1, 2], total: 2 },
            "price.from=0.5": { status: 200, records: [0, 3], total: 2 },
            // What the server stamped, by each server's own stamps.
            "createdAt.from=(its own second)": { status: 200, records: [1, 2, 3], total: 3 },
            "updatedAt.to=(its own second)": { status: 200, records: [0, 1], total: 2 },
            "name.from=1": unnarrowable("name.from"),
          },
          // By value: 10 is above 7, where text would put it below 2.
          seats: {
            "number.from=7": { status: 200, records: [1, 3], total: 2 },
            "number.to=7": { status: 200, records: [0, 1, 2, 4], total: 4 },
          },
          oddities: {
            // A range of `value`, beside a record that has a field of the name.
            "value.from=3": { status: 200, records: [0, 3], total: 2 },
            "value.from=3&value.to=3": { status: 200, records: [0, 3], total: 2 },
            "value.from.from=1": unnarrowable("value.from.from"),
            // One that may be null and is: in no range.
            "retries.to=9007199254740991": { status: 200, records: [0, 2, 3], total: 3 },
            // A field named with a sign has a range like any other.
            "-rank.from=2": { status: 200, records: [0, 1], total: 2 },
            "-rank.from=0.5": unreadable("-rank.from", "Must be a whole number"),
            "weight.to=0": { status: 200, records: [1, 2], total: 2 },
            // Stamped by the server, the day and the moment.
            "modifiedAt.from=(its own second)": { status: 200, records: [1, 2, 3], total: 3 },
            "createdOn.from=0001-01-01": { status: 200, records: everything, total: 4 },
            "createdOn.to=0001-01-01": { status: 200, records: [], total: 0 },
          },
          visits: {
            "createdAt.to=(its own second)": { status: 200, records: [0, 1], total: 2 },
            "updatedAt.from=(its own second)": { status: 200, records: [1, 2, 3], total: 3 },
          },
          // Nothing in a token is a number or a date.
          tokens: { "id.from=1": unnarrowable("id.from") },
        };
        const pinned = Object.entries(chosen[slug] ?? {});

        expect(pinned.map(([query]) => [query, saidTo(query)])).toEqual(pinned);
      });
    });
  });
});

describe.each(STORAGES)("a list narrowed to the text a field contains, $name", (storage) => {
  const products = RESOURCES.find((resource) => resource.slug === "products");
  const orders = RESOURCES.find((resource) => resource.slug === "orders");

  if (products === undefined || orders === undefined) throw new Error("the fixtures are missing");

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  // Text a naive way of looking for text gets wrong, each as a product's name:
  // a pattern's characters, a quote, an emoji, an accent composed and an
  // accent combining, and letters that one library or another folds to ASCII
  // and that must not be folded here: a dotted capital I, a sharp s, a long s,
  // the Kelvin sign.
  const NAMES: readonly string[] = [
    "milk chocolate",
    "Oat MILK drink",
    "Buttermilk",
    "Silk",
    "Caf\u00e9 au lait",
    "CAF\u00c9 NOIR",
    "cafe\u0301 cre\u0300me",
    "100% pure_tea \\ 'leaf' \"x\"",
    `smile ${EMOJI} ${HALFWIDTH}`,
    "\u0130stanbul",
    "Stra\u00dfe",
    "STRASSE",
    "\u017filk",
    "\u212aelvin",
    "kelvin",
    "  spaced  +  out  ",
  ];
  // Each asked as `name.contains`, and the same asked of `sku`, which every
  // record has and none of these is in.
  const ASKED: readonly string[] = [
    "",
    "milk",
    "MILK",
    "mIlK",
    "ilk",
    "k d",
    "chocolate",
    "Buttermilks",
    "%",
    "_",
    "\\",
    "'",
    '"',
    "0%_",
    "%_",
    "m%k",
    "m_lk",
    "caf",
    "CAF",
    "caf\u00e9",
    "CAF\u00c9",
    "caf\u00c9",
    "cafe\u0301",
    "\u0301",
    "e\u0301",
    "\u00e9",
    EMOJI,
    `${EMOJI} ${HALFWIDTH}`,
    HALFWIDTH,
    "\u0130",
    "i",
    "I",
    "istanbul",
    "\u0130STANBUL",
    "i\u0307",
    "\u00df",
    "ss",
    "SS",
    "stra\u00dfe",
    "strasse",
    "\u017f",
    "s",
    "silk",
    "\u212a",
    "k",
    "K",
    "kelvin",
    "\u212aelvin",
    " ",
    "  +  ",
    "+",
    "\t",
    "m".repeat(200),
    EMOJI.repeat(200),
    "m".repeat(201),
    EMOJI.repeat(201),
    "a\u0000b",
  ];
  const pair = (name: string, value: string): string =>
    `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;

  /** A list's answer as what there is to agree on: its status, and which keys, or what it refused. */
  const listedBy = async (ask: Ask, slug: string, key: string, query: string): Promise<unknown> => {
    const answer = await send(ask, "GET", `/${slug}?${query}`);

    return answer.status === 200
      ? {
          keys: recordsIn(answer)
            .map((record) => spelled(record[key]))
            .sort(),
          total: (answer.body as Readonly<{ total: unknown }>).total,
        }
      : saidOf(answer);
  };

  it("finds the same products by name, byte for byte, for every text a naive way gets wrong", async () => {
    const rust = await storage.service();
    const ts = products.typescript();
    const first = products.example.create as Readonly<Record<string, Json>>;
    const bodies = NAMES.map((name, index) =>
      putIn(first, {
        sku: `C-${String(index).padStart(2, "0")}`,
        name,
        status: index % 2 === 0 ? "live" : "draft",
        price: index,
      }),
    );

    await bodies.reduce<Promise<void>>(async (previous, body) => {
      await previous;
      expect((await send(ts, "POST", "/products", sentAs(body))).status).toBe(201);
      expect((await send(rust, "POST", "/products", sentAs(body))).status).toBe(201);
    }, Promise.resolve());

    const queries = [
      ...ASKED.flatMap((asked) => [pair("name.contains", asked), pair("sku.contains", asked)]),
      // Beside a filter, a range and the field's own value.
      ...ASKED.slice(0, 8).map((asked) => `${pair("name.contains", asked)}&status=live&price.to=9`),
      `${pair("name.contains", "milk")}&${pair("name", "Buttermilk")}`,
      `${pair("name.contains", "milk")}&sort=-price&limit=2`,
      // Asked twice, alike and not, and of what has no text to look in.
      `${pair("name.contains", "a")}&${pair("name.contains", "a")}`,
      `${pair("name.contains", "a")}&${pair("name.contains", "b")}`,
      "status.contains=l",
      "price.contains=1",
      "releasedOn.contains=2",
      "createdAt.contains=2",
      "name.Contains=a",
      "name.contains.contains=a",
      ".contains=a",
      "nope.contains=a",
      `${pair("name.contains", "m".repeat(201))}&price.from=x&sort=nothing`,
    ];
    const answers = await queries.reduce<
      Promise<readonly Readonly<{ query: string; typescript: unknown; rust: unknown }>[]>
    >(
      async (previous, query) => [
        ...(await previous),
        {
          query,
          typescript: await listedBy(ts, "products", "sku", query),
          rust: await listedBy(rust, "products", "sku", query),
        },
      ],
      Promise.resolve([]),
    );
    const saidTo = (query: string): unknown =>
      answers.find((answer) => answer.query === query)?.typescript;
    const skus = (...indexes: readonly number[]): unknown => ({
      keys: indexes.map((index) => spelled(`C-${String(index).padStart(2, "0")}`)).sort(),
      total: indexes.length,
    });

    expect(answers.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
      answers.map(({ query, typescript: answer }) => ({ query, answer })),
    );

    // And the right way round: two services that found nothing, or
    // everything, every time would agree too.
    expect(saidTo(pair("name.contains", "MILK"))).toEqual(skus(0, 1, 2));
    expect(saidTo(pair("name.contains", "caf\u00e9"))).toEqual(skus(4));
    expect(saidTo(pair("name.contains", "%"))).toEqual(skus(7));
    expect(saidTo(pair("name.contains", "\u212a"))).toEqual(skus(13));
    expect(saidTo(pair("name.contains", "k"))).toEqual(skus(0, 1, 2, 3, 12, 14));
    expect(saidTo(pair("name.contains", "ss"))).toEqual(skus(11));
    expect(saidTo(pair("name.contains", "i"))).toEqual(skus(0, 1, 2, 3, 4, 5, 8, 12, 13, 14));
    expect(saidTo(pair("name.contains", ""))).toEqual(skus(...NAMES.map((_, index) => index)));
    expect(saidTo(pair("name.contains", "m".repeat(201)))).toBe(
      '422 {"error":"invalid","issues":[{"path":"name.contains","message":"Must be at most 200 characters"}]}',
    );
    expect(saidTo("status.contains=l")).toBe(
      '422 {"error":"invalid","issues":[{"path":"status.contains","message":"Not something this list can be narrowed by"}]}',
    );
  });

  it("finds a record that holds nothing in the field by no text, not even empty text", async () => {
    const rust = await storage.service();
    const ts = orders.typescript();
    const first = orders.example.create as Readonly<Record<string, Json>>;
    const bodies = [
      putIn(first, { notes: "Leave at the door", reference: "PO-1" }),
      putIn(first, { notes: ABSENT, reference: ABSENT }),
      putIn(first, { notes: ABSENT, reference: "po-2" }),
      putIn(first, { notes: "", reference: "" }),
    ];

    await bodies.reduce<Promise<void>>(async (previous, body) => {
      await previous;
      expect((await send(ts, "POST", "/orders", sentAs(body))).status).toBe(201);
      expect((await send(rust, "POST", "/orders", sentAs(body))).status).toBe(201);
    }, Promise.resolve());

    const queries = [
      "notes.contains=",
      "notes.contains=door",
      "notes.contains=null",
      "reference.contains=",
      "reference.contains=PO",
      "reference.contains=po-",
      "notes=&notes.contains=",
    ];
    // A key the server mints is that server's own, so a record is told by
    // what it holds in the fields asked about.
    const heldBy = async (ask: Ask, query: string): Promise<unknown> => {
      const answer = await send(ask, "GET", `/orders?${query}`);

      return answer.status === 200
        ? recordsIn(answer)
            .map((record) => spelled([record["notes"], record["reference"]]))
            .sort()
        : saidOf(answer);
    };
    const answers = await queries.reduce<
      Promise<readonly Readonly<{ query: string; typescript: unknown; rust: unknown }>[]>
    >(
      async (previous, query) => [
        ...(await previous),
        { query, typescript: await heldBy(ts, query), rust: await heldBy(rust, query) },
      ],
      Promise.resolve([]),
    );

    expect(answers.map(({ query, rust: answer }) => ({ query, answer }))).toEqual(
      answers.map(({ query, typescript: answer }) => ({ query, answer })),
    );
    // Left out is nothing (notes may not be sent as null), and nothing
    // contains "": the two with some text, the empty one among them.
    expect(answers.find(({ query }) => query === "notes.contains=")?.typescript).toHaveLength(2);
    expect(answers.find(({ query }) => query === "reference.contains=PO")?.typescript).toHaveLength(
      2,
    );
  });
});

describe.each(STORAGES)("revises of one record at the same moment, $name", (storage) => {
  const products = RESOURCES.find((resource) => resource.slug === "products");

  if (products === undefined) throw new Error("the fixtures are missing");

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  it("are applied by the Rust service one after the other, losing none", async () => {
    const rust = await storage.service();
    const created = await send(rust, "POST", "/products", JSON.stringify(products.example.create));
    const at = `/products/${keyOf(created, "sku")}`;

    expect(created.status).toBe(201);

    // Four requests at once, each naming another field. Read and then written
    // with nothing to hold the record between, each would write back the other
    // three as it found them. Twenty rounds, because a race that is lost one
    // time in ten is won nine, and one round would mostly pass.
    const rounds = await Array.from({ length: 20 }, (_, round) => round).reduce<
      Promise<readonly Readonly<{ statuses: readonly number[]; held: unknown; sent: unknown }>[]>
    >(async (previous, round) => {
      const all = await previous;
      const sent = {
        name: `name ${round}`,
        stock: round,
        status: round % 2 === 0 ? "live" : "retired",
        tags: [`round ${round}`],
      };
      const answers = await Promise.all(
        Object.entries(sent).map(([field, value]) =>
          send(rust, "PATCH", at, JSON.stringify({ [field]: value })),
        ),
      );
      const record = (await send(rust, "GET", at)).body as Readonly<Record<string, Json>>;

      return [
        ...all,
        {
          statuses: answers.map((answer) => answer.status),
          held: {
            name: record["name"],
            stock: record["stock"],
            status: record["status"],
            tags: record["tags"],
          },
          sent,
        },
      ];
    }, Promise.resolve([]));

    expect(rounds.map((round) => round.statuses)).toEqual(rounds.map(() => [200, 200, 200, 200]));
    expect(rounds.map((round) => round.held)).toEqual(rounds.map((round) => round.sent));
  });
});

describe.each(STORAGES)("a write that names the version it may go over, $name", (storage) => {
  const products = RESOURCES.find((resource) => resource.slug === "products");

  if (products === undefined) throw new Error("the fixtures are missing");

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  const shelved = products.example.create as Readonly<Record<string, Json>>;
  const body = (name: string): string => JSON.stringify({ ...shelved, name });
  /** A version as either server writes one: sixteen hex digits, quoted. */
  const TAG = /^"[0-9a-f]{16}"$/;

  /**
   * One record, saved from a version that somebody else has since saved over,
   * and then written to by every spelling of `If-Match` that names what is
   * there. What comes back is what a client could tell: statuses, what the
   * refusals said, and how the versions relate. Never a tag itself, which is
   * each server's own and is handed back to the server that gave it.
   */
  const journey = async (ask: Ask) => {
    const created = await sendHeld(ask, "POST", "/products", JSON.stringify(shelved));
    const at = `/products/${keyOf(created, "sku")}`;
    const first = created.etag ?? "";
    const read = await sendHeld(ask, "GET", at);
    const theirs = await sendHeld(ask, "PUT", at, body("Theirs"), first);
    const stale = [
      await sendHeld(ask, "PUT", at, body("Mine"), first),
      await sendHeld(ask, "PATCH", at, JSON.stringify({ name: "Mine" }), first),
      await sendHeld(ask, "DELETE", at, undefined, first),
    ];
    const held = await sendHeld(ask, "GET", at);
    const any = await sendHeld(ask, "PATCH", at, JSON.stringify({ name: "Any" }), "*");
    const weak = await sendHeld(
      ask,
      "PATCH",
      at,
      JSON.stringify({ name: "Weak" }),
      `W/${any.etag ?? ""}`,
    );
    const several = await sendHeld(
      ask,
      "PATCH",
      at,
      JSON.stringify({ name: "Several" }),
      `"0000000000000000", ${weak.etag ?? ""}`,
    );
    // No spelling here names what is there. Cut at its commas, the first is
    // three pieces and the middle one a `*`; the second is no tag; and a
    // `*` in a list is not the `*` that stands alone. Nor is a tag with no
    // quotes round it, or with something before them. Nor a `*` or a tag
    // beside a byte past ASCII, which axum cannot read as text, and which
    // Node read as a blank about the `*`.
    const tag = several.etag ?? "";
    const astray = await [
      '"foo,*,bar"',
      "W/*",
      '"0000000000000000", *',
      tag.slice(1, -1),
      `x${tag}`,
      `${tag} ${tag}`,
      "\xa0*",
      "*\xa0",
      `${tag}\xa0`,
    ].reduce<Promise<readonly unknown[]>>(
      async (before, ifMatch) => [
        ...(await before),
        await sendHeld(ask, "PATCH", at, JSON.stringify({ name: "Astray" }), ifMatch).then(
          (answer) => [answer.status, answer.body],
        ),
      ],
      Promise.resolve([]),
    );
    // And the spellings that do: blanks about a tag, and a weak one in a list.
    const spaced = await sendHeld(
      ask,
      "PATCH",
      at,
      JSON.stringify({ name: "Spaced" }),
      `"0000000000000000" ,\tW/${tag}`,
    );
    const unnamed = await sendHeld(ask, "PUT", at, body("Unnamed"));
    const nowhere = [
      await sendHeld(ask, "PUT", `/products/${products.missing}`, body("Nowhere"), "*"),
      await sendHeld(ask, "DELETE", `/products/${products.missing}`, undefined, "*"),
    ];
    const removed = await sendHeld(ask, "DELETE", at, undefined, unnamed.etag ?? "");
    const listed = await sendHeld(ask, "GET", "/products");

    return {
      statuses: [created, read, theirs, ...stale, held, any, weak, several, unnamed]
        .concat(nowhere, [removed, await sendHeld(ask, "GET", at)])
        .map((answer) => answer.status),
      refusals: stale.map((answer) => answer.body),
      astray,
      spaced: spaced.status,
      tagged: [created, read, theirs, any, weak, several, unnamed].map((answer) =>
        TAG.test(answer.etag ?? ""),
      ),
      // A record is one version wherever it is answered, and another once written to.
      sameWhereRead: read.etag === first,
      anotherOnceSaved: theirs.etag !== first,
      // What was refused wrote nothing: their save stands, as the version it was.
      untouched:
        JSON.stringify(held.body) === JSON.stringify(theirs.body) && held.etag === theirs.etag,
      // A page is many records, and no one version.
      pageTagged: TAG.test(listed.etag ?? ""),
    };
  };

  it("is answered by the Rust service as by the TypeScript one, version for version", async () => {
    const fromRust = await journey(await storage.service());
    const fromTypeScript = await journey(products.typescript());

    expect(fromRust).toEqual({
      statuses: [201, 200, 200, 412, 412, 412, 200, 200, 200, 200, 200, 404, 404, 204, 404],
      refusals: [{ error: "changed" }, { error: "changed" }, { error: "changed" }],
      astray: Array.from({ length: 9 }, () => [412, { error: "changed" }]),
      spaced: 200,
      tagged: [true, true, true, true, true, true, true],
      sameWhereRead: true,
      anotherOnceSaved: true,
      untouched: true,
      pageTagged: false,
    });
    expect(fromTypeScript).toEqual(fromRust);
  });

  it("lets one of two saves from the same version through, sent at the same moment", async () => {
    const rust = await storage.service();
    const created = await sendHeld(rust, "POST", "/products", JSON.stringify(shelved));
    const at = `/products/${keyOf(created, "sku")}`;

    // Twenty rounds, each from the version the last one left: a race that is
    // lost one time in ten is won nine, and one round would mostly pass.
    const rounds = await Array.from({ length: 20 }, (_, round) => round).reduce<
      Promise<Readonly<{ version: string; statuses: readonly (readonly number[])[] }>>
    >(
      async (previous, round) => {
        const { version, statuses } = await previous;
        const answers = await Promise.all(
          ["one", "two"].map((who) => sendHeld(rust, "PUT", at, body(`${who} ${round}`), version)),
        );
        const kept = answers.find((answer) => answer.status === 200);

        return {
          version: kept?.etag ?? "",
          statuses: [...statuses, answers.map((answer) => answer.status).sort()],
        };
      },
      Promise.resolve({ version: created.etag ?? "", statuses: [] }),
    );

    expect(rounds.statuses).toEqual(rounds.statuses.map(() => [200, 412]));
  });
});

describe("a body at the edge of what is taken", () => {
  const orders = RESOURCES.find((resource) => resource.slug === "orders");
  const devices = RESOURCES.find((resource) => resource.slug === "devices");

  if (orders === undefined || devices === undefined) throw new Error("the fixtures are missing");

  /** A valid order padded with spaces, which JSON allows anywhere, to an exact size. */
  const orderOf = (bytes: number): string => {
    const body = JSON.stringify(orders.example.create);

    return `${body}${" ".repeat(bytes - Buffer.byteLength(body))}`;
  };

  it("is taken at 102400 bytes and refused at 102401, in the same words", async () => {
    const rust = await rustService();
    const ts = orders.typescript();
    const sizes = [102_399, 102_400, 102_401, 500_000];
    const answers = await Promise.all(
      sizes.map(async (size) => ({
        size,
        typescript: saidOf(await send(ts, "POST", "/orders", orderOf(size))),
        rust: saidOf(await send(rust, "POST", "/orders", orderOf(size))),
      })),
    );

    expect(answers.map((answer) => answer.rust)).toEqual(
      answers.map((answer) => answer.typescript),
    );
    expect(answers.map((answer) => answer.rust)).toEqual([
      "201",
      "201",
      '413 {"error":"too_large"}',
      '413 {"error":"too_large"}',
    ]);
  });

  // What a request calls its body decides whether the body is read at all:
  // as JSON only where it is called `application/json`. It is half of what
  // stops a page of another site writing a record through somebody's browser
  // (such a page can send a body as text, or as a form, without asking
  // first), so the two services have to draw the line in the same place: a
  // type one reads and the other does not is a way in through one of them.
  // Sent as bytes, so that nothing on the way gives the body a type it was
  // not given here.
  it("is read only where the request calls it JSON, type for type, in the same words", async () => {
    const rust = await rustService();
    const ts = orders.typescript();
    const body = new Uint8Array(Buffer.from(JSON.stringify(orders.example.create)));
    const UNREAD = [
      // The three a page can send without asking first, and none at all.
      undefined,
      "text/plain;charset=UTF-8",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      // JSON under another name, and names that JSON's is part of.
      "application/merge-patch+json",
      "application/problem+json",
      "application/jsonx",
      "application/json-seq",
      "text/json",
      "json",
      "application",
      "*/*",
      // More than one type said, whichever is first.
      "application/json, text/plain",
      "text/plain, application/json",
      "text/plain; application/json",
    ];
    const READ = [
      "application/json",
      "APPLICATION/JSON",
      "Application/Json; charset=utf-8",
      "application/json;charset=UTF-8",
      "application/json ; charset=utf-8",
      "application/json;",
      "application/json; charset=utf-8; boundary=x",
    ];
    const called = async (
      ask: Ask,
      type: string | undefined,
      method = "POST",
      path = "/orders",
    ) => {
      const response = await ask(path, {
        method,
        ...(type === undefined ? {} : { headers: { "content-type": type } }),
        body,
      });
      const text = await response.text();

      return response.status < 300 ? String(response.status) : `${response.status} ${text}`;
    };
    const answers = await [...UNREAD, ...READ].reduce<
      Promise<readonly Readonly<{ type: string | undefined; typescript: string; rust: string }>[]>
    >(
      async (earlier, type) => [
        ...(await earlier),
        { type, typescript: await called(ts, type), rust: await called(rust, type) },
      ],
      Promise.resolve([]),
    );
    const unread =
      '415 {"error":"unsupported_media_type","message":"The body was not read: the request\'s Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json, or a file of records, with Content-Type: text/csv."}';

    expect(answers.map(({ type, rust }) => [type, rust])).toEqual(
      answers.map(({ type, typescript }) => [type, typescript]),
    );
    expect(answers.map(({ type, rust }) => [type, rust])).toEqual([
      ...UNREAD.map((type) => [type, unread]),
      ...READ.map((type) => [type, "201"]),
    ]);

    // The same for a body that replaces a record, or changes one: asked of a
    // key that could be a record's, the body's type is refused before the
    // record is looked for, and of text that is no key, the key is.
    const nowhere = "/orders/00000000-0000-4000-8000-000000000000";
    const others = await Promise.all(
      (
        [
          ["PUT", nowhere],
          ["PATCH", nowhere],
          ["PUT", "/orders/not-a-key"],
          ["PATCH", "/orders/not-a-key"],
        ] as const
      ).map(async ([method, path]) => ({
        asked: `${method} ${path}`,
        typescript: await called(ts, "text/plain", method, path),
        rust: await called(rust, "text/plain", method, path),
      })),
    );

    expect(others.map(({ asked, rust: said }) => [asked, said])).toEqual(
      others.map(({ asked, typescript }) => [asked, typescript]),
    );
    expect(others.map(({ rust: said }) => said.slice(0, 3))).toEqual(["415", "415", "404", "404"]);
  });

  // What a body is called can be said on two lines. A `fetch` cannot send
  // that, since it folds them into one, so these go down a connection as they
  // are written. Whatever stood in front of the service may have gone by the
  // other line: one body, taken for two types. So two lines are no type at
  // all, in both services, whichever is first and however each is spelt. The
  // Rust service used to read the first line and take the body.
  it("is not read under two Content-Type lines, whichever comes first, in either service", async () => {
    const rust = await rustServiceHeard();
    const routes = createOrderRoutes(createMemoryOrderRepository());
    const typescript = { ask: inHono("/orders", routes), inLines: inHonoLines("/orders", routes) };
    const body = JSON.stringify(orders.example.create);
    const TWICE: readonly (readonly (readonly [string, string])[])[] = [
      [
        ["Content-Type", "application/json"],
        ["Content-Type", "text/plain"],
      ],
      [
        ["Content-Type", "text/plain"],
        ["Content-Type", "application/json"],
      ],
      // A file of records is asked for by its type too, on the same route.
      [
        ["Content-Type", "text/csv"],
        ["Content-Type", "application/json"],
      ],
      [
        ["Content-Type", "application/json"],
        ["Content-Type", "text/csv"],
      ],
      // The same type twice is two lines all the same.
      [
        ["Content-Type", "application/json"],
        ["Content-Type", "application/json"],
      ],
      // A header's name is one name however it is written.
      [
        ["content-type", "application/json"],
        ["CONTENT-TYPE", "text/plain"],
      ],
    ];
    const ONCE: readonly (readonly (readonly [string, string])[])[] = [
      [["Content-Type", "application/json"]],
      [["content-type", "application/json; charset=utf-8"]],
    ];
    // One after another: what is stored at the end is counted.
    const answered = (inLines: AskInLines): Promise<readonly number[]> =>
      [...TWICE, ...ONCE].reduce<Promise<readonly number[]>>(
        async (earlier, lines) => [
          ...(await earlier),
          await inLines("/orders", "POST", lines, body),
        ],
        Promise.resolve([]),
      );
    const stored = async (ask: Ask): Promise<number> =>
      recordsIn(await send(ask, "GET", "/orders")).length;
    const answers = {
      typescript: await answered(typescript.inLines),
      rust: await answered(rust.inLines),
    };

    expect(answers.rust).toEqual(answers.typescript);
    expect(answers.rust).toEqual([...TWICE.map(() => 415), ...ONCE.map(() => 201)]);
    // And nothing is stored but what was sent under one line.
    expect([await stored(typescript.ask), await stored(rust.ask)]).toEqual([
      ONCE.length,
      ONCE.length,
    ]);
  });

  /** A device whose reading is a list nested to a depth, the record itself being the first level. */
  const deviceNestedTo = (depth: number): string =>
    JSON.stringify(devices.example.create).replace(
      /"reading":\{[^}]*\}/,
      `"reading":${"[".repeat(depth - 1)}${"]".repeat(depth - 1)}`,
    );

  it("is taken 64 levels deep and refused at 65, at the same path", async () => {
    const depths = [2, 63, 64, 65, 66, 100, 120];
    const answers = await depths.reduce<
      Promise<readonly Readonly<{ depth: number; typescript: string; rust: string }>[]>
    >(async (previous, depth) => {
      const found = await previous;
      // A service of its own each, since each depth that is taken is stored.
      const [fromTs, fromRust] = await Promise.all([
        send(devices.typescript(), "POST", "/devices", deviceNestedTo(depth)),
        send(await rustService(), "POST", "/devices", deviceNestedTo(depth)),
      ]);

      return [
        ...found,
        {
          depth,
          typescript: `${fromTs.status} ${JSON.stringify((fromTs.body as Readonly<{ issues?: unknown }>).issues)}`,
          rust: `${fromRust.status} ${JSON.stringify((fromRust.body as Readonly<{ issues?: unknown }>).issues)}`,
        },
      ];
    }, Promise.resolve([]));

    expect(answers.map(({ depth, rust }) => [depth, rust])).toEqual(
      answers.map(({ depth, typescript }) => [depth, typescript]),
    );
    expect(answers.map((answer) => answer.rust.slice(0, 3))).toEqual([
      "201",
      "201",
      "201",
      "422",
      "422",
      "422",
      "422",
    ]);
  });
});

/** A file of records sent to a create, and the reply read as JSON. */
const sendFile = async (ask: Ask, path: string, file: string | Uint8Array): Promise<Answer> => {
  const response = await ask(path, {
    method: "POST",
    headers: { "content-type": "text/csv; charset=utf-8" },
    body: typeof file === "string" ? file : new Uint8Array(file),
  });
  const text = await response.text();

  return {
    status: response.status,
    location: response.headers.get("location"),
    body: text === "" ? undefined : (JSON.parse(text) as unknown),
  };
};

/** A cell as the way out writes one: in quotes where it has to be. */
const cellOf = (value: unknown): string => {
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);

  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

describe.each(STORAGES)("a file of records, $name", (storage) => {
  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  // Every resource's example as a file: the example's own row, and a row for
  // each of its fields with that cell empty, empty text, and not of its kind,
  // so that every way a cell is read is read by both, and every issue a row
  // can have is said by both in the same words at the same row. Then the
  // example's row alone, which both store, and list alike.
  it.each(RESOURCES)("$slug: is read and refused alike, and stored alike", async (resource) => {
    const rust = await storage.service();
    const ts = resource.typescript();
    const body = resource.example.create as Readonly<Record<string, unknown>>;
    const columns = Object.keys(body);
    const row = (field?: string, cell?: string): string =>
      columns.map((column) => (column === field ? (cell ?? "") : cellOf(body[column]))).join(",");
    const file = [
      columns.join(","),
      ...columns.flatMap((field) => [row(field, ""), row(field, '""'), row(field, `"x,'=1"`)]),
      row(),
    ].join("\r\n");
    const [fromTs, fromRust] = await Promise.all([
      sendFile(ts, `/${resource.slug}`, file),
      sendFile(rust, `/${resource.slug}`, file),
    ]);

    expect(saidOf(fromRust)).toEqual(saidOf(fromTs));

    const whole = [columns.join(","), row()].join("\r\n");
    const [storedTs, storedRust] = await Promise.all([
      sendFile(ts, `/${resource.slug}`, whole),
      sendFile(rust, `/${resource.slug}`, whole),
    ]);

    expect(saidOf(storedRust)).toEqual(saidOf(storedTs));
    // A resource a client sends nothing of has no column a file could name,
    // and a file with no columns is a file with no first row.
    expect(storedTs).toMatchObject(
      columns.length === 0
        ? { status: 422, body: { issues: [{ row: 1, message: "Has no row naming the columns" }] } }
        : { status: 201, body: { created: 1 } },
    );
    expect(storedRust.body).toEqual(storedTs.body);

    const [listedTs, listedRust] = await Promise.all([
      send(ts, "GET", `/${resource.slug}`),
      send(rust, "GET", `/${resource.slug}`),
    ]);

    expect(told([listedRust], resource.made)).toEqual(told([listedTs], resource.made));

    // Again, with the record already there, and twice in one file: a key the
    // client mints is then taken, and given twice, on its rows; one the
    // server mints is stored again, under keys of its own.
    // One file after the other, so that the second finds what the first stored.
    const again = await [whole, [columns.join(","), row(), row()].join("\r\n")].reduce<
      Promise<readonly Readonly<{ typescript: string; rust: string }>[]>
    >(async (before, sent) => {
      const done = await before;
      const fromTs = await sendFile(ts, `/${resource.slug}`, sent);
      const fromRust = await sendFile(rust, `/${resource.slug}`, sent);

      return [...done, { typescript: saidOf(fromTs), rust: saidOf(fromRust) }];
    }, Promise.resolve([]));

    expect(again.map(({ rust }) => rust)).toEqual(again.map(({ typescript }) => typescript));
  });

  // What a file is made of, at its edges, and what an attacker would send:
  // each to orders, whose columns are of every kind, and each answered by
  // both in the same bytes.
  const orders = RESOURCES.find((resource) => resource.slug === "orders");

  if (orders === undefined) throw new Error("the fixtures are missing");

  // The example, with a value where it has none for a field that takes any JSON.
  const body: Readonly<Record<string, unknown>> = {
    ...(orders.example.create as Readonly<Record<string, unknown>>),
    metadata: { a: "b" },
  };
  const columns = Object.keys(body);
  const header = columns.join(",");
  const example = columns.map((column) => cellOf(body[column])).join(",");
  const at = (field: string, cell: string): string =>
    columns.map((column) => (column === field ? cell : cellOf(body[column]))).join(",");
  const bytes = (...parts: readonly (string | readonly number[])[]): Uint8Array =>
    new Uint8Array(
      parts.flatMap((part) =>
        typeof part === "string" ? [...new TextEncoder().encode(part)] : [...part],
      ),
    );
  const lines = (...rows: readonly string[]): string => rows.join("\r\n");
  const MIB = 1024 * 1024;
  const FILES: readonly Readonly<{ name: string; file: string | Uint8Array }>[] = [
    { name: "nothing", file: "" },
    { name: "a byte order mark alone", file: "﻿" },
    { name: "empty lines alone", file: "\r\n\n\r\n" },
    { name: "a header alone", file: header },
    { name: "a header and a line ending", file: `${header}\r\n` },
    { name: "LF, CR LF and a last row with neither", file: `${header}\n${example}\r\n${example}` },
    { name: "empty lines between rows", file: `\r\n${header}\r\n\r\n${example}\n\n` },
    { name: "a quote that never closes", file: lines(header, example, `"${example}`) },
    { name: "text after a closing quote", file: lines(header, "", `"a"b,${example}`) },
    { name: "a CR alone after a closing quote", file: lines(header, `"a"\r,${example}`) },
    { name: "a CR alone inside text", file: lines(header, at("notes", "a\rb")) },
    { name: "a quote inside text", file: lines(header, at("notes", 'a"b')) },
    { name: "a byte order mark inside", file: lines(`﻿${header}`, at("notes", "﻿a")) },
    { name: "a NUL", file: lines(header, at("notes", "a\u0000b")) },
    {
      name: "a lone surrogate as UTF-8",
      file: bytes(`${header}\r\n`, at("notes", "a"), [0xed, 0xa0, 0x80]),
    },
    {
      name: "a byte that is not UTF-8, two rows on",
      file: bytes(lines(header, example, example, ""), [0xff]),
    },
    { name: "a sequence cut short at the end", file: bytes(lines(header, example), [0xe2, 0x82]) },
    {
      name: "more cells than columns, and fewer",
      file: lines(
        header,
        `${example},x`,
        columns
          .slice(0, 2)
          .map((column) => cellOf(body[column]))
          .join(","),
      ),
    },
    {
      name: "a column that is no field, and one named twice",
      file: lines(`${header},nothing,${columns[0] ?? ""}`, example),
    },
    { name: "a guarded column name", file: lines(`'${header}`, example) },
    {
      name: "text the way out guarded",
      file: lines(
        header,
        ...["'=1+1", "''=1", "'''-1", "-5", "'a", "'"].map((cell) => at("notes", cell)),
      ),
    },
    {
      name: "numbers as JSON spells them, and not",
      file: lines(
        header,
        ...["1", "1.0", "1e2", "-0", "'-5", "007", "1e400", " 1", "+1", "1,5", "0x1", ".5"].map(
          (cell) => at("discount", cellOf(cell)),
        ),
      ),
    },
    {
      name: "a choice as the number it spells",
      file: lines(header, ...["1", "2.0", "Low", "'1", "4"].map((cell) => at("priority", cell))),
    },
    {
      name: "booleans in any case",
      file: lines(header, ...["TRUE", "False", "yes", "1"].map((cell) => at("express", cell))),
    },
    {
      name: "JSON at the edge of how deep",
      file: lines(
        header,
        ...[62, 63, 64, 65].map((depth) =>
          at("metadata", cellOf(`${"[".repeat(depth)}${"]".repeat(depth)}`)),
        ),
        at("metadata", "{bad"),
        at("metadata", cellOf('"[\\"')),
      ),
    },
    {
      name: "more issues than are shown",
      file: lines(header, ...Array.from({ length: 150 }, () => at("currency", "x"))),
    },
    {
      name: "a row past the most a file may hold, after empty lines",
      file: lines(header, ...Array.from({ length: 10_001 }, () => ""), example),
    },
    {
      name: "10,001 records",
      file: lines(header, ...Array.from({ length: 10_001 }, () => example)),
    },
    {
      name: "a header of 10,000 columns",
      file: Array.from({ length: 10_000 }, (_, index) => `c${index}`).join(","),
    },
    {
      name: "a first row longer than is kept, naming a field past where it is kept to",
      file: lines(
        `${Array.from({ length: 300 }, (_, index) => `c${index}`).join(",")},${header}`,
        example,
      ),
    },
    {
      // A body may be 102,400 bytes. The third and fourth rows are as many
      // bytes and one more in half as many characters, and the last is under
      // in characters and over in bytes.
      name: "a row of as many bytes as a record may be, and of one more",
      file: lines(
        "notes",
        "x".repeat(102_400),
        "x".repeat(102_401),
        "é".repeat(51_200),
        `${"é".repeat(51_200)}x`,
        "é".repeat(60_000),
      ),
    },
    {
      name: "five mebibytes of one cell",
      file: lines(header, `"${"x".repeat(5 * MIB - header.length - 8)}"`),
    },
    { name: "five mebibytes of commas", file: ",".repeat(5 * MIB) },
    { name: "five mebibytes of quotes", file: '"'.repeat(5 * MIB) },
    { name: "five mebibytes and a byte", file: "x".repeat(5 * MIB + 1) },
  ];

  it.each(FILES)("$name: is answered alike", async ({ file }) => {
    const [fromTs, fromRust] = await Promise.all([
      sendFile(orders.typescript(), "/orders", file),
      sendFile(await storage.service(), "/orders", file),
    ]);

    expect(saidOf(fromRust)).toEqual(saidOf(fromTs));
  });
});

/** A reply as its status and, when it refuses, what it says. */
const saidOf = (answer: Answer): string =>
  answer.status < 300 ? String(answer.status) : `${answer.status} ${JSON.stringify(answer.body)}`;

describe("where the Rust service differs, by name", () => {
  // Each of these is a request both services refuse or both accept, in
  // different words or at a different step. None is a body one stores and the
  // other does not. They are pinned from both sides, so that a change on
  // either is a failing case here and a line to take out of this list.
  const orders = RESOURCES.find((resource) => resource.slug === "orders");

  if (orders === undefined) throw new Error("the fixtures are missing");

  const order = orders.example.create as Readonly<Record<string, Json>>;
  const both = async (
    body: string,
    method = "POST",
    path = "/orders",
  ): Promise<Readonly<{ typescript: string; rust: string }>> => ({
    typescript: saidOf(await send(orders.typescript(), method, path, body)),
    rust: saidOf(await send(await rustService(), method, path, body)),
  });

  it("a value of the wrong type that has a length: Zod says so twice, Rust once", async () => {
    expect(await both(JSON.stringify({ ...order, lines: "" }))).toEqual({
      typescript:
        '422 {"error":"invalid","issues":[{"path":"lines","message":"Invalid input: expected array, received string"},{"path":"lines","message":"Add at least 1 item"}]}',
      rust: '422 {"error":"invalid","issues":[{"path":"lines","message":"Invalid input: expected array, received string"}]}',
    });
  });

  it("half a surrogate pair, escaped: unstorable text to one, not JSON to the other", async () => {
    // JavaScript holds half a pair in a string, so the body parses and the
    // value is refused where it stands. A Rust string cannot hold one, so the
    // body does not parse at all. Neither stores it.
    expect(await both(JSON.stringify({ ...order, notes: "a\ud800b" }))).toEqual({
      typescript:
        '422 {"error":"invalid","issues":[{"path":"notes","message":"Holds a character that cannot be stored"}]}',
      rust: '400 {"error":"malformed"}',
    });
  });

  it("a number too large for a double: not a number to one, not JSON to the other", async () => {
    const body = JSON.stringify({ ...order, discount: 1 }).replace(
      '"discount":1',
      '"discount":1e400',
    );

    expect(await both(body)).toEqual({
      typescript:
        '422 {"error":"invalid","issues":[{"path":"discount","message":"Enter a number"}]}',
      rust: '400 {"error":"malformed"}',
    });
  });

  it("nesting past what the JSON reader itself takes: too deep to one, not JSON to the other", async () => {
    // Both refuse at 65 levels, in the same words (see above). Past 128 the
    // Rust reader gives up before the generated check is asked.
    const body = JSON.stringify({ ...order, metadata: 0 }).replace(
      '"metadata":0',
      `"metadata":${"[".repeat(200)}${"]".repeat(200)}`,
    );
    const said = await both(body);

    expect(said.typescript.slice(0, 40)).toBe('422 {"error":"invalid","issues":[{"path"');
    expect(said.typescript).toContain("Nested more than 64 levels deep");
    expect(said.rust).toBe('400 {"error":"malformed"}');
  });

  it("an instant that rounds up into the year 10000 is refused by both, where they once differed", async () => {
    // The last second of 9999 with a fraction that is a whole second once it
    // is kept to a millionth. It was taken by both and held three ways: as
    // `+010000-01-01T00:00:00.000Z` by the TypeScript service in memory, as
    // sent by the Rust one, and as `10000-01-01` by a database. Two of those
    // the validator refuses, so the record could never be revised again.
    // Neither takes it now, and the last moment that is still 9999 is kept
    // by both as the millisecond it is in.
    const asked = async (ask: Ask, placedAt: string): Promise<readonly [number, unknown]> => {
      const answer = await send(ask, "POST", "/orders", JSON.stringify({ ...order, placedAt }));

      return [
        answer.status,
        answer.status === 201
          ? (answer.body as Readonly<{ placedAt: string }>).placedAt
          : answer.body,
      ];
    };
    const sent = [
      "9999-12-31T23:59:59.9999995Z",
      "9999-12-31T23:59:59.9999996Z",
      "9999-12-31T23:59:59.99999999999Z",
      // A 4 where a rounding digit would be, and the same number as the first
      // once it is read as one, which is how a database reads it.
      "9999-12-31T23:59:59.99999949999999999Z",
      // One digit shorter, it is a number below the half.
      "9999-12-31T23:59:59.9999994999999999Z",
      "9999-12-31T23:59:59.9999994Z",
      "9999-12-31T23:59:59.999Z",
    ];
    const through = (ask: Ask): Promise<readonly (readonly [number, unknown])[]> =>
      sent.reduce<Promise<readonly (readonly [number, unknown])[]>>(
        async (before, placedAt) => [...(await before), await asked(ask, placedAt)],
        Promise.resolve([]),
      );
    const refused = [
      422,
      {
        error: "invalid",
        issues: [{ path: "placedAt", message: "Must not round up into the year 10000" }],
      },
    ];
    const fromRust = await through(await rustService());

    expect(fromRust).toEqual([
      refused,
      refused,
      refused,
      refused,
      [201, "9999-12-31T23:59:59.999Z"],
      [201, "9999-12-31T23:59:59.999Z"],
      [201, "9999-12-31T23:59:59.999Z"],
    ]);
    expect(await through(orders.typescript())).toEqual(fromRust);
  });

  it("an address no route is for: each framework's own 404, in its own words or none", async () => {
    // The collection's address with a slash after it, and one segment too
    // many. No handler is asked, so neither answers in the handlers' JSON.
    const answers = await Promise.all(
      ["/orders/", "/orders/a/b"].map(async (path) => ({
        typescript: saidOf(await send(orders.typescript(), "GET", path)),
        rust: saidOf(await send(await rustService(), "GET", path)),
      })),
    );

    expect(answers).toEqual([
      { typescript: '404 "404 Not Found"', rust: "404 undefined" },
      { typescript: '404 "404 Not Found"', rust: "404 undefined" },
    ]);
  });

  it("a point in time is in the range written with the text it was sent as, however that rounds", async () => {
    // What a record holds is rounded to the microsecond and then cut to the
    // millisecond, and an end of a range is read the same way. Each of these
    // is held one millisecond from where its first three digits are, or not,
    // by a rule only a database states: it rounds through a double.
    const sent = [
      { placedAt: "2030-01-18T09:30:00.1239995Z", held: "2030-01-18T09:30:00.124Z" },
      // Half a microsecond that a double holds as a little less.
      { placedAt: "2030-01-18T09:30:00.1259995Z", held: "2030-01-18T09:30:00.125Z" },
      // Into the next second.
      { placedAt: "2030-01-18T09:30:00.9999996Z", held: "2030-01-18T09:30:01.000Z" },
    ];
    const found = async (ask: Ask): Promise<unknown> => {
      const made = await sent.reduce<Promise<readonly number[]>>(
        async (previous, { placedAt }) => [
          ...(await previous),
          (await send(ask, "POST", "/orders", JSON.stringify({ ...order, placedAt }))).status,
        ],
        Promise.resolve([]),
      );
      const within = async (text: string): Promise<readonly string[]> => {
        const end = encodeURIComponent(text);

        return (
          (await send(ask, "GET", `/orders?placedAt.from=${end}&placedAt.to=${end}`))
            .body as Readonly<{ items: readonly Readonly<{ placedAt: string }>[] }>
        ).items.map((item) => item.placedAt);
      };

      return {
        made,
        // Asked for as it was sent, and as it is shown: one record each time.
        asSent: await Promise.all(sent.map(({ placedAt }) => within(placedAt))),
        asHeld: await Promise.all(sent.map(({ held }) => within(held))),
      };
    };
    const agreed = {
      made: [201, 201, 201],
      asSent: sent.map(({ held }) => [held]),
      asHeld: sent.map(({ held }) => [held]),
    };

    expect(await found(orders.typescript())).toEqual(agreed);
    expect(await found(await rustService())).toEqual(agreed);
  });

  it("a method a path has no route for: no such route to Hono, not allowed to axum", async () => {
    // What a framework settles before any handler is asked, like the
    // differences between the three TypeScript frameworks the golden API pins.
    const [fromTs, fromRust] = await Promise.all([
      orders.typescript()("/orders", { method: "PATCH" }),
      (await rustService())("/orders", { method: "PATCH" }),
    ]);

    expect([fromTs.status, fromRust.status]).toEqual([404, 405]);
    expect(fromRust.headers.get("allow")).toBe("GET,HEAD,POST");
  });
});
