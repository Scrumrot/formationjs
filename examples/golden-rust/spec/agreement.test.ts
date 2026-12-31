import { afterAll, describe, expect, it } from "vitest";

import type { Agreed, Json, Written } from "./agreement";
import {
  EMOJI,
  HALFWIDTH,
  RESOURCES,
  agreesOnBodies,
  agreesOnFiles,
  agreesOnRanges,
  agreesOnRecords,
  findsNothingInABlank,
  holdsToVersions,
  losesNoRevise,
  putIn,
  recordsIn,
  saidOf,
  sentAs,
  spelled,
  told,
} from "./agreement";
import type { Ask, Answer } from "./serving";
import {
  DATABASE_URL,
  dropSchemas,
  inMemory,
  inPostgres,
  isBuilt,
  rustService,
  rustServiceHeard,
  send,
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

/** Where the Rust service keeps what it is sent: always in memory, and in Postgres where a server is named. */
const STORAGES = [inMemory, ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)])];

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
      agreesOnRecords(storage, resource);
      agreesOnFiles(storage, resource);
      agreesOnRanges(storage, resource);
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

  findsNothingInABlank(storage, orders);
});

/** The products as the two cases below write to them. */
const shelved = (products: Agreed): Written => ({
  ...products,
  field: "name",
  changes: (round) => ({
    name: `name ${round}`,
    stock: round,
    status: round % 2 === 0 ? "live" : "retired",
    tags: [`round ${round}`],
  }),
});

describe.each(STORAGES)("revises of one record at the same moment, $name", (storage) => {
  const products = RESOURCES.find((resource) => resource.slug === "products");

  if (products === undefined) throw new Error("the fixtures are missing");

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  losesNoRevise(storage, shelved(products));
});

describe.each(STORAGES)("a write that names the version it may go over, $name", (storage) => {
  const products = RESOURCES.find((resource) => resource.slug === "products");

  if (products === undefined) throw new Error("the fixtures are missing");

  afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

  holdsToVersions(storage, shelved(products));
});

describe("a body at the edge of what is taken", () => {
  const orders = RESOURCES.find((resource) => resource.slug === "orders");
  const devices = RESOURCES.find((resource) => resource.slug === "devices");

  if (orders === undefined || devices === undefined) throw new Error("the fixtures are missing");

  agreesOnBodies({ service: rustService, heard: rustServiceHeard }, orders);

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
