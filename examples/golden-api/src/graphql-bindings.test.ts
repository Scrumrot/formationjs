import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";
import { gzipSync } from "node:zlib";

import express from "express";
import Fastify from "fastify";
import { Hono } from "hono";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { answeredWithin } from "../../../packages/project/templates/service/base/src/timeout";
import { createApp as createOnExpress } from "../guarded/express/src/app";
import { createGraphRoutes as createExpressGraphRoutes } from "../guarded/express/src/graphql/routes";
import { createLedgerRoutes as createExpressLedgerRoutes } from "../guarded/express/src/ledgers";
import { createReceiptRoutes as createExpressReceiptRoutes } from "../guarded/express/src/receipts";
import { createApp as createOnFastify } from "../guarded/fastify/src/app";
import { createGraphRoutes as createFastifyGraphRoutes } from "../guarded/fastify/src/graphql/routes";
import { createLedgerRoutes as createFastifyLedgerRoutes } from "../guarded/fastify/src/ledgers";
import { createReceiptRoutes as createFastifyReceiptRoutes } from "../guarded/fastify/src/receipts";
import { createApp as createOnHono, memoryRepositories } from "../guarded/src/app";
import type { Audit, AuditEntry, Caller, Identify, Repositories } from "../guarded/src/app";
import { MAX_BODY_BYTES, MAX_DOCUMENT } from "../guarded/src/graphql/graph";
import { createGraphRoutes as createHonoGraphRoutes } from "../guarded/src/graphql/routes";
import { createLedgerRoutes as createHonoLedgerRoutes } from "../guarded/src/ledgers";
import { createReceiptRoutes as createHonoReceiptRoutes } from "../guarded/src/receipts";
import { handing } from "./serving";

// GraphQL is answered by one module, which has no web framework in it, and
// reached through a binding of each framework's own: a few lines that hand a
// request's parts over and send back what the module says. `guarded/` is one
// project made three times, with nothing different but `api`: on Hono at its
// root, on Express in `guarded/express/` and on Fastify in `guarded/fastify/`.
//
// This file sends the three ONE list of requests (`REQUESTS`) and holds them
// to one answer each: the same status, the same bytes of body, the same
// headers that matter (`Content-Type` as a media type, `Cache-Control`,
// `WWW-Authenticate`, an `X-Request-Id`), and the same entries on record. A
// request the module answers is held to what the module says, written out
// here. One that no route is asked for (a GET, an address nothing is at) or
// that fails is answered by each framework in its own words, and for those
// the status is what is the same: the words are pinned further down, with
// everything else the three still differ in.
//
// Every request is bytes written to a socket, so that what is sent is what the
// case says and nothing a client library made of it: a length that is not the
// body's, a body in chunks of one byte, a header twice.
//
// What a query may ask for (how deep, how many lists) is the module's own, and
// is held in `graphql.test.ts` against the one module all three share. Here it
// is each kind of refusal once, for what a binding does with it.

const BINDINGS = ["hono", "express", "fastify"] as const;

type Binding = (typeof BINDINGS)[number];

// ---- What each binding handed the module, and was told ---------------------------

// A request that runs out of time is answered on its connection by whatever
// serves the app, and the connection is closed: what the binding went on to do
// is seen by nobody outside. So the module each binding asks is the real one
// with a note taken of every request: whether its body was the mark for one
// that ran out of time, and what it was answered. Nothing is changed in what
// is handed over or handed back.
const kit = vi.hoisted(() => {
  type Noted = Readonly<{ binding: string; timedOut: boolean; status: number; body: unknown }>;
  type Watched = Readonly<{
    TIMED_OUT: symbol;
    createGraph: typeof import("../guarded/src/graphql/graph").createGraph;
  }>;

  const noted: Noted[] = [];

  return {
    noted,
    watching: <Module extends Watched>(binding: string, module: Module): Module => ({
      ...module,
      createGraph: (repositories, audit) => {
        const graph = module.createGraph(repositories, audit);

        return async (request) => {
          const answer = await graph(request);

          noted.push({
            binding,
            timedOut: request.body === module.TIMED_OUT,
            status: answer.status,
            body: answer.body,
          });

          return answer;
        };
      },
    }),
  };
});

vi.mock("../guarded/src/graphql/graph", async (original) =>
  kit.watching("hono", await original<typeof import("../guarded/src/graphql/graph")>()),
);
vi.mock("../guarded/express/src/graphql/graph", async (original) =>
  kit.watching("express", await original<typeof import("../guarded/express/src/graphql/graph")>()),
);
vi.mock("../guarded/fastify/src/graphql/graph", async (original) =>
  kit.watching("fastify", await original<typeof import("../guarded/fastify/src/graphql/graph")>()),
);

// ---- The three, served ------------------------------------------------------------

// Signed in, with the role reading a ledger asks, and without it.
const IVY: Caller = { kind: "identified", subject: "ivy", roles: ["auditor"] };
const BOB: Caller = { kind: "identified", subject: "bob", roles: [] };

/** What must be in no answer: what a failure said, which can be what a database said. */
const SECRET = "connect ECONNREFUSED 10.1.2.3:5432 as app_user password=hunter2";

/** Who is calling, by what `Authorization` says. `boom` is a provider that cannot be reached. */
const identify: Identify = async (header) => {
  const said = header("authorization");

  if (said === "boom") throw new Error(SECRET);

  return said === "ivy" ? IVY : said === "bob" ? BOB : { kind: "anonymous" };
};

type Parts = Readonly<{
  repositories: Repositories;
  identify: Identify;
  record: Audit;
}>;

/** A server that is listening, closed when the case that opened it is over. */
const listeningOn = async (server: Server): Promise<Server> => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  return server;
};

// Each as a created project serves it: Node's own server, with the app the
// project's `createApp` makes behind it. One project's repositories are
// another's: the three are the same text.
const SERVERS: Readonly<Record<Binding, (parts: Parts) => Promise<Server>>> = {
  hono: (parts) =>
    listeningOn(
      createServer(
        handing(createOnHono(parts.repositories, undefined, parts.identify, parts.record)),
      ),
    ),
  express: (parts) =>
    listeningOn(
      createServer(createOnExpress(parts.repositories, undefined, parts.identify, parts.record)),
    ),
  fastify: async (parts) => {
    const app = createOnFastify(parts.repositories, undefined, parts.identify, parts.record);

    await app.listen({ port: 0, host: "127.0.0.1" });
    onTestFinished(() => {
      app.server.closeAllConnections();

      return app.close();
    });

    return app.server;
  },
};

type Up = Readonly<{ binding: Binding; server: Server; port: number; entries: AuditEntry[] }>;

/** The records every case reads: a ledger, and two receipts entered in it. */
const stocked = async (): Promise<Repositories> => {
  const stored = memoryRepositories();
  const made = await stored.ledgers.create({ name: "Petty cash" });

  if (made.kind !== "created") throw new Error("The ledger every case reads was not stored.");

  await stored.receipts.create({ ledgerId: made.record.id, label: "Stamps", state: "open" });
  await stored.receipts.create({
    ledgerId: made.record.id,
    label: "Th\u00e9",
    state: "settled",
    paidOn: "2026-12-24",
  });

  return stored;
};

/** What a case has differ from the rest: what is stored, who is calling, or where entries go. */
type Changed = Readonly<{
  stored?: (repositories: Repositories) => Repositories;
  identify?: Identify;
  record?: Audit;
}>;

/**
 * The three bindings over ONE set of records: a ledger, and two receipts
 * entered in it. So a request is the same bytes to each, keys and all, and so
 * is its answer. Each keeps its own record of what it was asked.
 *
 * Listing the ledgers fails, as a database that is down fails: it is how a
 * request here reaches a handler that throws.
 */
const served = async (changed: Changed = {}): Promise<readonly Up[]> => {
  const stored = await stocked();
  const repositories: Repositories = (changed.stored ?? ((kept) => kept))({
    ...stored,
    ledgers: { ...stored.ledgers, list: () => Promise.reject(new Error(SECRET)) },
  });

  return Promise.all(
    BINDINGS.map(async (binding) => {
      const entries: AuditEntry[] = [];
      const server = await SERVERS[binding]({
        repositories,
        identify: changed.identify ?? identify,
        record:
          changed.record ??
          ((entry) => {
            entries.push(entry);
          }),
      });

      return { binding, server, port: (server.address() as AddressInfo).port, entries };
    }),
  );
};

// ---- A request, as bytes ----------------------------------------------------------

type Asked = Readonly<{
  /** Left out, POST. */
  method?: string;
  /** Left out, the one address. */
  path?: string;
  /** The header lines after `Host`, each as it is sent. */
  lines?: readonly string[];
  /** What is written after the header lines, a piece to a write. */
  pieces?: readonly Uint8Array[];
  /** Milliseconds between one piece and the next. Left out, a turn of the event loop. */
  every?: number;
  /** Left out, the first answer is waited for. `closed`: every answer, until the server hangs up. */
  until?: "closed";
}>;

type Got = Readonly<{ status: number; headers: Readonly<Record<string, string>>; text: string }>;

type Body = Readonly<{ bytes: Buffer; end: number }>;

/**
 * A body that was sent in chunks, put together, and where it ends in what
 * arrived. Nothing, until all of it has.
 */
const unchunked = (
  taken: Buffer,
  from: number,
  parts: readonly Buffer[] = [],
): Body | undefined => {
  const line = taken.indexOf("\r\n", from);
  const size = Number.parseInt(taken.subarray(from, Math.max(from, line)).toString("latin1"), 16);
  const start = line + 2;

  // A chunk, or the empty one that ends them, and the line break after it.
  if (line === -1 || Number.isNaN(size) || taken.byteLength < start + size + 2) return undefined;

  return size === 0
    ? { bytes: Buffer.concat(parts), end: start + 2 }
    : unchunked(taken, start + size + 2, [...parts, taken.subarray(start, start + size)]);
};

/**
 * Every whole answer in what a connection sent back: its status, its header
 * lines by name, and its body, whether that came with its length said or in
 * chunks.
 */
const answersIn = (taken: Buffer, bodiless: boolean): readonly Got[] => {
  const end = taken.indexOf("\r\n\r\n");

  if (end === -1) return [];

  const [first = "", ...lines] = taken.subarray(0, end).toString("latin1").split("\r\n");
  const headers = Object.fromEntries(
    lines.map((line) => {
      const at = line.indexOf(":");

      return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
    }),
  );
  const from = end + 4;
  const length = bodiless ? 0 : Number(headers["content-length"] ?? "0");
  const body: Body | undefined =
    !bodiless && headers["transfer-encoding"] !== undefined
      ? unchunked(taken, from)
      : taken.byteLength < from + length
        ? undefined
        : { bytes: taken.subarray(from, from + length), end: from + length };

  return body === undefined
    ? []
    : [
        { status: Number(first.split(" ")[1]), headers, text: body.bytes.toString("utf8") },
        ...answersIn(taken.subarray(body.end), bodiless),
      ];
};

/** Sends a request to a port as the bytes it is, and reads what came back. */
const sent = (port: number, asked: Asked): Promise<readonly Got[]> =>
  new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    const taken: Buffer[] = [];
    const read = (): readonly Got[] => answersIn(Buffer.concat(taken), asked.method === "HEAD");
    const over = (): void => {
      socket.destroy();
      resolve(read());
    };
    const pause = (): Promise<void> =>
      new Promise((turned) => {
        if (asked.every === undefined) setImmediate(turned);
        else setTimeout(turned, asked.every);
      });

    // A server that has answered and hung up may reset what is still being
    // written to it. What it sent before that is what the case is about.
    socket.on("error", () => undefined);
    socket.on("data", (bytes) => {
      taken.push(bytes);

      if (asked.until === undefined && read().length > 0) over();
    });
    socket.once("close", over);
    socket.once("connect", () => {
      socket.setNoDelay(true);
      // As Latin-1, so that a header line may hold a byte that is not ASCII.
      socket.write(
        Buffer.from(
          [
            `${asked.method ?? "POST"} ${asked.path ?? "/graphql"} HTTP/1.1`,
            `host: 127.0.0.1:${port}`,
            ...(asked.lines ?? []),
            "",
            "",
          ].join("\r\n"),
          "latin1",
        ),
      );
      void (asked.pieces ?? []).reduce<Promise<void>>(async (before, piece) => {
        await before;
        await pause();

        if (!socket.destroyed) socket.write(piece);
      }, Promise.resolve());
    });
  });

const JSON_LINE = "content-type: application/json";

/** A body sent whole, with its length said, and said truly. */
const whole = (body: string | Uint8Array, lines: readonly string[] = [JSON_LINE]): Asked => {
  const bytes = Buffer.from(body);

  return { lines: [...lines, `content-length: ${bytes.byteLength}`], pieces: [bytes] };
};

/** A body sent in chunks and with no length said: each part a chunk of its own, in a write of its own. */
const chunked = (parts: readonly Uint8Array[], lines: readonly string[] = [JSON_LINE]): Asked => ({
  lines: [...lines, "transfer-encoding: chunked"],
  pieces: [
    ...parts.map((part) =>
      Buffer.concat([
        Buffer.from(`${part.byteLength.toString(16)}\r\n`),
        part,
        Buffer.from("\r\n"),
      ]),
    ),
    Buffer.from("0\r\n\r\n"),
  ],
});

/** A request without the last thing it writes: a body in chunks, without the chunk that ends it. */
const unended = (asked: Asked): Asked => ({ ...asked, pieces: (asked.pieces ?? []).slice(0, -1) });

/** The body of a request for one query. */
const query = (text: string, more: Readonly<Record<string, unknown>> = {}): string =>
  JSON.stringify({ query: text, ...more });

const as = (caller: string): readonly string[] => [JSON_LINE, `authorization: ${caller}`];

// ---- What a request is answered ---------------------------------------------------

type Expected =
  /** The module's answer: status, body and headers the same from all three. */
  | Readonly<{ kind: "answered"; status: number; body: unknown; challenge?: string }>
  /** No route was asked, or one failed: the framework's own answer, and the status is what is the same. */
  | Readonly<{ kind: "left"; status: number }>;

const answered = (status: number, body: unknown, challenge?: string): Expected => ({
  kind: "answered",
  status,
  body,
  ...(challenge === undefined ? {} : { challenge }),
});

const left = (status: number): Expected => ({ kind: "left", status });

/** A request that was not run: one error, and under it the words a route answers the same refusal with. */
const refusal = (
  status: number,
  message: string,
  extensions: Readonly<Record<string, unknown>>,
): Expected => answered(status, { errors: [{ message, extensions }] });

type Issue = Readonly<{ path: string; message: string }>;

/** A request that could not be read as one this answers: 422, and each thing wrong with it. */
const invalid = (...issues: readonly Issue[]): Expected =>
  refusal(
    422,
    issues
      .map((issue) => (issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`))
      .join("; "),
    { error: "invalid", issues },
  );

/** The same, for a refusal that says where in the query: the place is the module's to say, and the three say the same. */
const invalidAt = (path: string, message: string): Expected =>
  answered(422, {
    errors: [
      expect.objectContaining({
        message: `${path}: ${message}`,
        extensions: { error: "invalid", issues: [{ path, message }] },
      }),
    ],
  });

const NOT_SAID_JSON = refusal(
  415,
  "The body was not read: the request's Content-Type does not say it is one this takes. Send the query as JSON, with Content-Type: application/json.",
  {
    error: "unsupported_media_type",
    message:
      "The body was not read: the request's Content-Type does not say it is one this takes. Send the query as JSON, with Content-Type: application/json.",
  },
);
const OVER_LIMIT = refusal(413, `The body is over ${MAX_BODY_BYTES} bytes.`, {
  error: "too_large",
});
const NOT_JSON = refusal(400, "The body is not JSON.", { error: "malformed" });
const NOT_GRAPHQL = answered(400, {
  errors: [
    expect.objectContaining({
      message: "The query is not a GraphQL document.",
      extensions: { error: "malformed" },
    }),
  ],
});
const OUT_OF_TIME = {
  errors: [
    {
      message: "The body had not arrived when the request ran out of time.",
      extensions: { error: "timed_out" },
    },
  ],
};

const TOTAL = `{ receipts { total } }`;
const COUNTED = answered(200, { data: { receipts: { total: 2 } } });

/** Each receipt and the ledger it is entered in: reading a ledger asks who is calling, and a role. */
const ENTERED = `{ receipts(sort: { by: label }) { items { label ledger { name } } } }`;

/** What `ENTERED` is answered where the ledger is not the caller's to read. */
const kept = (error: string): unknown => ({
  data: {
    receipts: {
      items: [
        { label: "Stamps", ledger: null },
        { label: "Th\u00e9", ledger: null },
      ],
    },
  },
  errors: [0, 1].map((at) =>
    expect.objectContaining({ path: ["receipts", "items", at, "ledger"], extensions: { error } }),
  ),
});

/** A query's body, padded with spaces to a length in bytes: JSON all the same. */
const padded = (bytes: number): string => query(TOTAL).padEnd(bytes, " ");

const NOT_NAMED = "Not something a request here has";

/** How many names a request does not have are said back: the first of them, and then how many more. */
const NAMED = 8;

/** How many names the body `unnamed` makes holds: about as many as fit under the limit on a body. */
const UNNAMED = 10_000;

/**
 * A body of nothing but names a request does not have (`k0`, `k1`, and so on),
 * padded with spaces to a length in bytes: JSON all the same.
 */
const unnamed = (bytes: number): string =>
  JSON.stringify(
    Object.fromEntries(Array.from({ length: UNNAMED }, (_, at) => [`k${at}`, 0])),
  ).padEnd(bytes, " ");

type Case = Readonly<{ name: string; asked: Asked; expected: Expected }>;

const REQUESTS: readonly Case[] = [
  // ---- Queries that are run ----
  { name: "a query anyone may ask", asked: whole(query(TOTAL)), expected: COUNTED },
  {
    name: "a query with variables, and the name of the operation to run",
    asked: whole(
      query(
        `query All { receipts { total } } query Some($state: ReceiptState) { receipts(filter: { state: { is: $state } }) { total } }`,
        { variables: { state: "open" }, operationName: "Some" },
      ),
    ),
    expected: answered(200, { data: { receipts: { total: 1 } } }),
  },
  {
    name: "what a client sends and nothing here reads: extensions",
    asked: whole(query(TOTAL, { extensions: { persistedQuery: { version: 1 } } })),
    expected: COUNTED,
  },
  {
    name: "a record a reference points at, for a caller with the role it asks",
    asked: whole(query(ENTERED), as("ivy")),
    expected: answered(200, {
      data: {
        receipts: {
          items: [
            { label: "Stamps", ledger: { name: "Petty cash" } },
            { label: "Th\u00e9", ledger: { name: "Petty cash" } },
          ],
        },
      },
    }),
  },
  {
    name: "the same for a caller the service cannot identify: told what to come back with",
    asked: whole(query(ENTERED)),
    expected: answered(200, kept("unauthenticated"), "Bearer"),
  },
  {
    name: "the same for a caller without the role: refused, and told nothing to come back with",
    asked: whole(query(ENTERED), as("bob")),
    expected: answered(200, kept("forbidden")),
  },
  {
    name: "a header that says who is calling, sent twice: one that was not sent",
    asked: whole(query(ENTERED), [JSON_LINE, "authorization: ivy", "Authorization: ivy"]),
    expected: answered(200, kept("unauthenticated"), "Bearer"),
  },
  {
    name: "an identify that throws: a failure, and no more is said",
    asked: whole(query(ENTERED), as("boom")),
    expected: left(500),
  },
  {
    name: "a handler that throws: a failure, and no more is said",
    asked: whole(query(`{ receipts { total } ledgers { total } }`), as("ivy")),
    expected: left(500),
  },

  // ---- A Content-Type that does not say JSON: the body is not read ----
  ...[
    "content-type: text/plain",
    "content-type: application/x-www-form-urlencoded",
    "content-type: multipart/form-data; boundary=x",
    "content-type: application/graphql",
    "content-type: application/vnd.api+json",
    "content-type: text/json",
    // No media type at all, which Fastify refuses before a route is asked.
    "content-type: json",
    "content-type:",
    "content-type: application/json, text/plain",
    "content-type: application/json/x",
    // A byte that is not ASCII: such a header is read as none.
    "content-type: application/json; a=\u00e9",
  ].map((line): Case => ({
    name: `a body under "${line}"`,
    asked: whole(query(TOTAL), [line]),
    expected: NOT_SAID_JSON,
  })),
  {
    name: "a body under no Content-Type at all",
    asked: whole(query(TOTAL), []),
    expected: NOT_SAID_JSON,
  },
  // Two lines say two things, and which of them is believed would be a
  // matter of who reads the request: Node keeps the first, and something in
  // front of this service may go by the last. So two are none, in any order
  // and even where they agree.
  {
    name: "a body under two Content-Types, the first of them not JSON",
    asked: whole(query(TOTAL), ["content-type: text/plain", JSON_LINE]),
    expected: NOT_SAID_JSON,
  },
  {
    name: "a body under two Content-Types, the first of them JSON",
    asked: whole(query(TOTAL), [JSON_LINE, "content-type: text/plain"]),
    expected: NOT_SAID_JSON,
  },
  {
    name: "a body under two Content-Types, both of them JSON",
    asked: whole(query(TOTAL), [JSON_LINE, "Content-Type: application/json"]),
    expected: NOT_SAID_JSON,
  },
  // What serves a Hono app joins the two with a comma, and a parameter on the
  // first line took the second in: the type before the semicolon was JSON.
  {
    name: "a body under two Content-Types, the first of them JSON with a parameter",
    asked: whole(query(TOTAL), ["content-type: application/json;a=b", "content-type: text/plain"]),
    expected: NOT_SAID_JSON,
  },
  {
    name: "a body under two Content-Types, both of them JSON with a charset",
    asked: whole(query(TOTAL), [
      "content-type: application/json; charset=utf-8",
      "Content-Type: application/json; charset=utf-8",
    ]),
    expected: NOT_SAID_JSON,
  },

  // ---- A Content-Type that says JSON, in other words ----
  ...[
    "Content-Type: APPLICATION/JSON",
    "content-type: application/json; charset=utf-8",
    "content-type: \t application/json \t; charset=utf-8",
    "content-type: application/json;",
    // A charset is not looked at: the bytes are read as UTF-8, which these are.
    "content-type: application/json; charset=utf-16le",
    "content-type: application/json; charset=ebcdic",
  ].map((line): Case => ({
    name: `a body under "${line.replace("\t", "(a tab)").replace("\t", "(a tab)")}"`,
    asked: whole(query(TOTAL), [line]),
    expected: COUNTED,
  })),
  {
    name: "a body in UTF-16, under a charset that says so: not decoded, and so not JSON",
    asked: whole(Buffer.from(query(TOTAL), "utf16le"), [
      "content-type: application/json; charset=utf-16le",
    ]),
    expected: NOT_JSON,
  },
  {
    name: "a compressed body, under a Content-Encoding that says so: not inflated, and so not JSON",
    asked: whole(gzipSync(query(TOTAL)), [JSON_LINE, "content-encoding: gzip"]),
    expected: NOT_JSON,
  },
  {
    name: "a body that says it is compressed and is not: read as it is",
    asked: whole(query(TOTAL), [JSON_LINE, "content-encoding: gzip"]),
    expected: COUNTED,
  },

  // ---- A body that is not a query ----
  { name: "JSON that does not parse", asked: whole(`{"query": `), expected: NOT_JSON },
  { name: "an empty body, with its length said", asked: whole(""), expected: NOT_JSON },
  { name: "no body at all", asked: { lines: [JSON_LINE] }, expected: NOT_JSON },
  { name: "an empty body, in chunks", asked: chunked([]), expected: NOT_JSON },
  {
    name: "bytes that are not UTF-8 where the query is: read, and no GraphQL document",
    asked: whole(
      Buffer.concat([Buffer.from(`{"query":"`), Buffer.of(0xff, 0xfe), Buffer.from(`"}`)]),
    ),
    expected: NOT_GRAPHQL,
  },
  {
    name: "a list of queries",
    asked: whole(JSON.stringify([{ query: TOTAL }])),
    expected: invalid({ path: "", message: "A list of queries: one request is one query" }),
  },
  ...[`"${TOTAL}"`, "null", "7"].map((body): Case => ({
    name: `JSON that is no object: ${body}`,
    asked: whole(body),
    expected: invalid({ path: "", message: "Must be an object that holds a query" }),
  })),
  {
    name: "a name a request does not have",
    asked: whole(query(TOTAL, { variable: {} })),
    expected: invalid({ path: "variable", message: NOT_NAMED }),
  },
  {
    // Each name a request does not have is said back twice over, in the
    // message and among the issues. Said for every one of them, a body of
    // nothing but short names was answered with ten times what was sent.
    name: "more names a request does not have than are named back",
    asked: whole(unnamed(MAX_BODY_BYTES)),
    expected: invalid(
      ...Array.from({ length: NAMED }, (_, at) => ({ path: `k${at}`, message: NOT_NAMED })),
      {
        path: "",
        message: `${UNNAMED - NAMED} more not named here: only the first ${NAMED} names a request does not have are listed`,
      },
      { path: "query", message: "Must be text: a GraphQL document" },
    ),
  },
  {
    name: "as many names a request does not have as are named back, and no more",
    asked: whole(
      JSON.stringify({
        ...Object.fromEntries(Array.from({ length: NAMED }, (_, at) => [`k${at}`, 0])),
        query: TOTAL,
      }),
    ),
    expected: invalid(
      ...Array.from({ length: NAMED }, (_, at) => ({ path: `k${at}`, message: NOT_NAMED })),
    ),
  },
  {
    // What a parser that copies a body's keys onto an object would run: the
    // query is on what would be the prototype. Here it is a key like any other.
    name: "a prototype key that holds the query",
    asked: whole(`{"__proto__":${query(TOTAL)}}`),
    expected: invalid(
      { path: "__proto__", message: NOT_NAMED },
      { path: "query", message: "Must be text: a GraphQL document" },
    ),
  },
  {
    name: "a prototype key beside the query",
    asked: whole(
      `{"__proto__":{"polluted":true},"constructor":{"prototype":{}},"query":"${TOTAL}"}`,
    ),
    expected: invalid(
      { path: "__proto__", message: NOT_NAMED },
      { path: "constructor", message: NOT_NAMED },
    ),
  },
  {
    name: "a query that is not text",
    asked: whole(JSON.stringify({ query: 7 })),
    expected: invalid({ path: "query", message: "Must be text: a GraphQL document" }),
  },
  {
    name: "a query longer than one may be",
    asked: whole(query(`${TOTAL}${" ".repeat(MAX_DOCUMENT)}`)),
    expected: invalid({ path: "query", message: `Must be at most ${MAX_DOCUMENT} characters` }),
  },
  {
    name: "variables that are no object",
    asked: whole(query(TOTAL, { variables: "state" })),
    expected: invalid({
      path: "variables",
      message: "Must be an object: a value for each variable, by name",
    }),
  },
  {
    name: "the name of an operation that is not text",
    asked: whole(query(TOTAL, { operationName: 7 })),
    expected: invalid({
      path: "operationName",
      message: "Must be text: the name of an operation of the document",
    }),
  },
  {
    name: "a query that is no GraphQL document",
    asked: whole(query(`{ receipts { total }`)),
    expected: NOT_GRAPHQL,
  },
  {
    name: "a document with no operation",
    asked: whole(query(`fragment some on Receipt { label }`)),
    expected: invalid({ path: "operationName", message: "The document has no operation to run" }),
  },
  {
    name: "a document with several operations, and none named",
    asked: whole(query(`query A ${TOTAL} query B ${TOTAL}`)),
    expected: invalid({
      path: "operationName",
      message: "Must name one operation, where the document has several",
    }),
  },
  {
    name: "the name of an operation the document does not have",
    asked: whole(query(`query A ${TOTAL}`, { operationName: "B" })),
    expected: invalid({
      path: "operationName",
      message: "Must name one operation of the document, and names none or several",
    }),
  },
  {
    name: "a subscription",
    asked: whole(query(`subscription ${TOTAL}`)),
    expected: invalid({
      path: "query",
      message: "Only a query or a mutation is answered here: nothing is followed over GraphQL",
    }),
  },
  {
    name: "a query that asks the schema about itself",
    asked: whole(query(`{ __schema { types { name } } }`)),
    expected: invalidAt(
      "query",
      "Asks the schema about itself, which this service does not answer",
    ),
  },
  {
    name: "a query that does not fit the schema",
    asked: whole(query(`{ receipts { nothing } }`)),
    expected: invalidAt("query", "Does not fit the schema"),
  },
  {
    name: "variables that do not fit what the query declares",
    asked: whole(
      query(
        `query ($state: ReceiptState) { receipts(filter: { state: { is: $state } }) { total } }`,
        {
          variables: { state: "lost" },
        },
      ),
    ),
    expected: invalidAt("variables", "Do not fit what the query declares them as"),
  },
  {
    name: "more lists than a query may ask for",
    asked: whole(
      query(`{ ${Array.from({ length: 11 }, (_, at) => `l${at}: receipts { total }`).join(" ")} }`),
    ),
    expected: answered(422, {
      errors: [
        expect.objectContaining({ extensions: expect.objectContaining({ error: "invalid" }) }),
      ],
    }),
  },

  // ---- The limit on a body, kept while it is read ----
  {
    name: "a body of exactly as many bytes as one may be",
    asked: whole(padded(MAX_BODY_BYTES)),
    expected: COUNTED,
  },
  {
    name: "a body one byte over, with its length said",
    asked: whole(padded(MAX_BODY_BYTES + 1)),
    expected: OVER_LIMIT,
  },
  {
    name: "a body one byte over, in chunks and with no length said",
    asked: chunked(
      Array.from({ length: 5 }, (_, at) =>
        Buffer.from(padded(MAX_BODY_BYTES + 1)).subarray(at * 25_000, (at + 1) * 25_000),
      ),
    ),
    expected: OVER_LIMIT,
  },
  {
    name: "a body many times over, in chunks and with no length said",
    asked: chunked(Array.from({ length: 64 }, () => Buffer.alloc(16_384, " "))),
    expected: OVER_LIMIT,
  },
  {
    // The chunk that ends a body is never sent, so the body is never whole. It
    // is answered all the same, which only a limit kept while the body is read
    // can do: one kept after it is all in memory would still be waiting.
    name: "a body over the limit that has not ended, and never does",
    asked: unended(chunked(Array.from({ length: 8 }, () => Buffer.alloc(16_384, " ")))),
    expected: OVER_LIMIT,
  },
  {
    // The letter is two bytes, and each arrives alone: read as one letter all
    // the same, which the answer shows.
    name: "a body in chunks of one byte",
    asked: chunked(
      [
        ...Buffer.from(
          query(`{ receipts(filter: { label: { contains: "\u00e9" } }) { items { label } } }`),
        ),
      ].map((byte) => Buffer.of(byte)),
    ),
    expected: answered(200, { data: { receipts: { items: [{ label: "Th\u00e9" }] } } }),
  },
  {
    // Node reads as many bytes as the length says and takes what follows for
    // the next request, which it is not. It says so itself and closes the
    // connection, before the service has answered the five bytes it was handed
    // as a body. Whatever is said, the query was never whole and is never run:
    // nothing is on record.
    name: "a Content-Length that says less than is sent",
    asked: {
      lines: [JSON_LINE, "content-length: 5"],
      pieces: [Buffer.from(query(TOTAL))],
      until: "closed",
    },
    expected: left(400),
  },
  {
    // Refused by Node before any framework sees it: the two together are how
    // one request is made to look like two.
    name: "a Content-Length beside a Transfer-Encoding",
    asked: {
      lines: [JSON_LINE, "content-length: 5", "transfer-encoding: chunked"],
      pieces: [Buffer.from(`0\r\n\r\n`)],
      until: "closed",
    },
    expected: left(400),
  },

  // ---- Another method, which no route is asked for ----
  { name: "a GET", asked: { method: "GET" }, expected: left(404) },
  {
    name: "a GET with the query in its address",
    asked: { method: "GET", path: `/graphql?query=${encodeURIComponent(TOTAL)}` },
    expected: left(404),
  },
  { name: "a HEAD", asked: { method: "HEAD" }, expected: left(404) },
  ...["PUT", "PATCH", "DELETE"].map((method): Case => ({
    name: `a ${method} that brings a query`,
    asked: { ...whole(query(TOTAL)), method },
    expected: left(404),
  })),
  { name: "an OPTIONS", asked: { method: "OPTIONS" }, expected: left(404) },
  {
    name: "an OPTIONS as a browser asks before a page of another site may send JSON",
    asked: {
      method: "OPTIONS",
      lines: [
        "origin: https://elsewhere.example",
        "access-control-request-method: POST",
        "access-control-request-headers: content-type",
      ],
    },
    expected: left(404),
  },
  {
    name: "a GET that says it is a POST",
    asked: {
      ...whole(query(TOTAL), [
        JSON_LINE,
        "x-http-method-override: POST",
        "x-http-method: POST",
        "x-method-override: POST",
      ]),
      method: "GET",
      path: "/graphql?_method=POST",
    },
    expected: left(404),
  },
  {
    name: "a POST that says it is a GET: a POST",
    asked: {
      ...whole(query(TOTAL), [
        JSON_LINE,
        "x-http-method-override: GET",
        "x-http-method: GET",
        "x-method-override: GET",
      ]),
      path: "/graphql?_method=GET",
    },
    expected: COUNTED,
  },

  // ---- Another address ----
  {
    name: "the address with something asked after it, which nothing reads",
    asked: { ...whole(query(TOTAL)), path: `/graphql?query=${encodeURIComponent("{ nothing }")}` },
    expected: COUNTED,
  },
  // A request line may give the address whole, scheme and host before the
  // path, and a server has to take one that does (RFC 9112, 3.2.2). Whatever
  // it names as the host, the path is what is asked for.
  ...["http://elsewhere.example/graphql", "http://elsewhere.example/graphql?x=1", "/graphql#a"].map(
    (path): Case => ({
      name: `a POST to ${path}`,
      asked: { ...whole(query(TOTAL)), path },
      expected: COUNTED,
    }),
  ),
  ...[
    "/graphql/",
    "/graphql//",
    "//graphql",
    "/GraphQL",
    "/GRAPHQL",
    "/graphql/x",
    "/graphql;x=1",
    // Given whole, an address that is not the one is still not the one.
    "http://elsewhere.example/graphql/",
    "http://elsewhere.example/GraphQL",
    "http://elsewhere.example/",
    "/graphql/#a",
    // An escape that is no letter of the address, one that is cut short, and
    // the end of a text to whatever reads one that way.
    "/graphql%2F",
    "/graphql%",
    "/graphql%00",
    "/graphql.",
  ].map((path): Case => ({
    name: `a POST to ${path}`,
    asked: { ...whole(query(TOTAL)), path },
    expected: left(404),
  })),
];

/** What is compared of an answer: everything a binding decides, and nothing a framework adds. */
const outcomeOf = ({ entries }: Up, [got, ...after]: readonly Got[]) => ({
  status: got?.status,
  text: got?.text,
  // The media type, without what a framework says of the charset after it.
  type: got?.headers["content-type"]?.split(";")[0],
  cache: got?.headers["cache-control"],
  challenge: got?.headers["www-authenticate"],
  // Nothing says which methods are taken, or that another site may ask.
  allow: got?.headers.allow,
  cors: got?.headers["access-control-allow-origin"],
  // On record: each thing asked for, under the id the answer carries.
  recorded: entries.map(({ request: _request, ...entry }) => entry),
  joined: entries.every((entry) => entry.request === got?.headers["x-request-id"]),
  // Whatever else came back on the connection before the server closed it.
  after: after.map((more) => more.status),
});

/** Whether something written where the service's errors go says what failed. */
const tells = (written: readonly unknown[]): boolean =>
  written.some((said) =>
    (said instanceof Error ? `${said.message}\n${said.stack ?? ""}` : String(said)).includes(
      SECRET,
    ),
  );

/**
 * The bindings whose framework is handed an error in the failure's place, and
 * writes that down as well: see `contained` in the routes of either.
 */
const HANDED_ON: readonly Binding[] = ["express", "fastify"];

const A_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("GraphQL beside Hono, Express and Fastify", () => {
  it.each(REQUESTS)("answers the same: $name", async ({ asked, expected }) => {
    const ups = await served();
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const got = await Promise.all(ups.map(({ port }) => sent(port, asked)));
    const [hono, ...others] = ups.map((up, at) => outcomeOf(up, got[at] ?? []));

    // Express writes a failure down a turn of the event loop after it has
    // answered it, and an answer can be read here within the turn it was sent in.
    await new Promise<void>((turned) => {
      setImmediate(turned);
    });

    // What was written where the service's errors go, and how much of it says
    // what failed.
    const lines = written.mock.calls.length;
    const told = written.mock.calls.filter(tells).length;

    written.mockRestore();

    switch (expected.kind) {
      case "answered": {
        // What the module says, and the headers every answer of its carries.
        expect(hono).toMatchObject({
          status: expected.status,
          type: "application/json",
          cache: "no-store",
          joined: true,
        });
        expect(hono?.challenge).toBe(expected.challenge);
        expect(JSON.parse(hono?.text ?? "")).toEqual(expected.body);
        // An id of its own, sent back whatever the answer is.
        got.forEach(([first]) => expect(first?.headers["x-request-id"]).toMatch(A_UUID));
        // And the same from the other two, to the byte.
        others.forEach((other) => expect(other).toEqual(hono));
        expect(lines).toBe(0);
        break;
      }
      case "left": {
        // The status, and nothing the module would have added. What is on
        // record is the same too: nothing, or what failed.
        const { text: _text, type: _type, joined: _joined, ...same } = hono ?? {};

        expect(same).toMatchObject({ status: expected.status, challenge: undefined });
        others.forEach((other) => expect(other).toMatchObject(same));
        // Nothing of why it failed is in any answer.
        got.flat().forEach((answer) => {
          expect(`${JSON.stringify(answer.headers)}${answer.text}`).not.toMatch(
            /ECONNREFUSED|hunter2|app_user|10\.1\.2\.3|\bat \S+ \(/,
          );
        });
        // What failed is written once by each, for whoever runs the service.
        // Express and Fastify are then handed an error that says nothing, and
        // write that down too: a line each, after the one that says why.
        expect(told).toBe(expected.status === 500 ? BINDINGS.length : 0);
        expect(lines).toBe(expected.status === 500 ? BINDINGS.length + HANDED_ON.length : 0);
        break;
      }
    }
  });

  it("has a request list that asks each binding what a route is never asked", () => {
    // A list that lost its refusals would still pass, each case being its own.
    const statuses = new Set(REQUESTS.map(({ expected }) => expected.status));

    expect([...statuses].sort()).toEqual([200, 400, 404, 413, 415, 422, 500]);
    expect(new Set(REQUESTS.map(({ name }) => name)).size).toBe(REQUESTS.length);
  });
});

// ---- A request that runs out of time ----------------------------------------------

describe("a body that stops arriving", () => {
  // How long a request is given here. A created project gives one 30 seconds
  // (`REQUEST_TIMEOUT_SECONDS`), kept by the listener its `src/timeout.ts`
  // puts ahead of the framework's own. This is that listener, from the
  // template a project's file is written from, told a tenth of a second: the
  // limit is the one thing that differs from a project as it is served, and
  // the case takes a tenth of a second where it would take thirty.
  const SHORT = 100;

  /** What that listener answers, to the byte, before it closes the connection. */
  const GIVEN_UP: Got = { status: 408, headers: { connection: "close" }, text: "" };

  it.each([
    [
      "that stops part way",
      { lines: [JSON_LINE, "content-length: 64"], pieces: [Buffer.from(`{"query":`)] },
    ],
    [
      "that goes on arriving, a byte at a time and never whole",
      {
        lines: [JSON_LINE, "transfer-encoding: chunked"],
        pieces: Array.from({ length: 40 }, () => Buffer.from("1\r\n \r\n")),
        every: 20,
      },
    ],
  ] as const)(
    "is ended the same by all three, for a body %s: 408, and the module told why",
    async (_how, asked) => {
      const ups = await served();

      ups.forEach(({ server }) => server.prependListener("request", answeredWithin(SHORT)));
      kit.noted.length = 0;

      const began = Date.now();
      const got = await Promise.all(
        ups.map(({ port }) => sent(port, { ...asked, until: "closed" })),
      );

      // What the caller is told, by whatever serves the app: the same bytes.
      expect(got).toEqual(BINDINGS.map(() => [GIVEN_UP]));
      expect(Date.now() - began).toBeLessThan(5_000);
      // And what each binding did with the read that was cut off: it handed the
      // module the mark for a request out of time, and not the one for a body
      // that is not JSON, so what the module answers is the 408 the caller was
      // told and not a 400.
      await vi.waitFor(() => expect(kit.noted).toHaveLength(BINDINGS.length));
      expect([...kit.noted].sort((one, other) => one.binding.localeCompare(other.binding))).toEqual(
        [...BINDINGS].sort().map((binding) => ({
          binding,
          timedOut: true,
          status: 408,
          body: OUT_OF_TIME,
        })),
      );
    },
  );
});

// ---- Where the frameworks still differ --------------------------------------------

// Everything above is the same from all three. These are what is not: each is
// a framework's own, said here so that a change to any of them is seen.
describe("where the three still differ", () => {
  const asking = async (asked: Asked) => {
    const ups = await served();
    const got = await Promise.all(ups.map(({ port }) => sent(port, asked)));

    return Object.fromEntries(ups.map(({ binding }, at) => [binding, got[at]?.[0]])) as Readonly<
      Record<Binding, Got | undefined>
    >;
  };

  it("in what is said of the charset after the media type, and in a tag Express adds", async () => {
    const { hono, express: onExpress, fastify } = await asking(whole(query(TOTAL)));

    expect(hono?.headers["content-type"]).toBe("application/json");
    expect(onExpress?.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(fastify?.headers["content-type"]).toBe("application/json; charset=utf-8");
    // A tag of the body, which Express writes on what it sends as JSON. Nothing
    // may keep the answer (`no-store`), so nothing has a use for it.
    expect(hono?.headers.etag).toBeUndefined();
    expect(fastify?.headers.etag).toBeUndefined();
    expect(onExpress?.headers.etag).toMatch(/^W\/"/);
  });

  it("not in what a tag is good for: a POST that sends Express its tag back is answered in full", async () => {
    const [up] = (await served()).filter(({ binding }) => binding === "express");
    const [first] = await sent(up?.port ?? 0, whole(query(TOTAL)));
    const [again] = await sent(
      up?.port ?? 0,
      whole(query(TOTAL), [JSON_LINE, `if-none-match: ${first?.headers.etag ?? ""}`]),
    );

    expect(again).toMatchObject({ status: 200, text: first?.text });
  });

  it("in the words of an address nothing is at: each framework's own, for a GET as for any other", async () => {
    const { hono, express: onExpress, fastify } = await asking({ method: "GET" });

    expect(hono).toMatchObject({ status: 404, text: "404 Not Found" });
    expect(onExpress).toMatchObject({ status: 404 });
    expect(onExpress?.text).toContain("Cannot GET /graphql");
    expect(onExpress?.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(JSON.parse(fastify?.text ?? "")).toEqual({
      message: "Route GET:/graphql not found",
      error: "Not Found",
      statusCode: 404,
    });
  });

  it("in the words of a failure: each framework's own, and none of them the failure's", async () => {
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { hono, express: onExpress, fastify } = await asking(whole(query(ENTERED), as("boom")));

    written.mockRestore();
    expect(hono).toMatchObject({ status: 500, text: "Internal Server Error" });
    expect(onExpress).toMatchObject({ status: 500 });
    expect(onExpress?.text).toContain("<pre>Internal Server Error</pre>");
    expect(JSON.parse(fastify?.text ?? "")).toEqual({
      statusCode: 500,
      error: "Internal Server Error",
      message: "Internal Server Error",
    });
  });

  it("in an address with a letter written as an escape, which Express does not take for the address", async () => {
    // Hono and Fastify read `%67` as the `g` it is before they look for a
    // route. Express looks for a router by the path as it was sent, so the
    // request is refused there: the safe way round.
    const {
      hono,
      express: onExpress,
      fastify,
    } = await asking({
      ...whole(query(TOTAL)),
      path: "/%67raphql",
    });

    expect(hono?.status).toBe(200);
    expect(fastify?.status).toBe(200);
    expect(onExpress?.status).toBe(404);
  });

  it.each(["/./graphql", "/a/../graphql"])(
    "in an address with a step that goes nowhere (%s), which only what serves Hono works out",
    async (path) => {
      // What serves a Hono app reads the address as a URL, and a URL has such
      // steps taken out of it: the app is asked for `/graphql`. Express and
      // Fastify look for the path as it was sent, and nothing is at it.
      const {
        hono,
        express: onExpress,
        fastify,
      } = await asking({
        ...whole(query(TOTAL)),
        path,
      });

      expect(hono?.status).toBe(200);
      expect(onExpress?.status).toBe(404);
      expect(fastify?.status).toBe(404);
    },
  );
});

// ---- Express, in an app of somebody's own -----------------------------------------

describe("the Express route in an app that is not the generated one", () => {
  /** An app of somebody's own, with the route mounted where they say and whatever they list ahead of it. */
  const mounted = async (
    path: string,
    ahead: readonly ReturnType<typeof express.json>[] = [],
  ): Promise<number> => {
    const stored = memoryRepositories();
    const app = express();

    app.set("env", "production");
    ahead.forEach((parser) => app.use(parser));
    app.use(
      path,
      createExpressGraphRoutes(stored, identify, () => undefined),
    );

    const server = await listeningOn(createServer(app));

    return (server.address() as AddressInfo).port;
  };
  const statusOf = async (port: number, asked: Asked): Promise<number | undefined> =>
    (await sent(port, asked))[0]?.status;

  it("answers where the path it is mounted at ends in /graphql, as it is written, and nowhere else", async () => {
    const under = await mounted("/api/graphql");
    const elsewhere = await mounted("/query");
    const at = (path: string): Asked => ({ ...whole(query(TOTAL)), path });

    expect(await statusOf(under, at("/api/graphql"))).toBe(200);
    expect(await statusOf(under, at("/api/graphql?x=1"))).toBe(200);
    expect(await statusOf(under, at("/api/graphql/"))).toBe(404);
    expect(await statusOf(under, at("/api/GraphQL"))).toBe(404);
    // What comes before the address is the app's own, and Express finds it in
    // any case, as it finds every path an app mounts something at.
    expect(await statusOf(under, at("/API/graphql"))).toBe(200);
    expect(await statusOf(under, at("/graphql"))).toBe(404);
    // Mounted at a path that does not end in the address, it answers nothing.
    expect(await statusOf(elsewhere, at("/query"))).toBe(404);
  });

  it("uses a body as a parser listed ahead of it left it, and only one that was said to be JSON", async () => {
    const port = await mounted("/graphql", [
      express.json(),
      express.urlencoded({ extended: true }),
      express.text(),
    ]);
    const read = async (asked: Asked): Promise<unknown> => {
      const [got] = await sent(port, asked);

      return { status: got?.status, body: JSON.parse(got?.text ?? "null") as unknown };
    };

    // Parsed by Express, and run.
    expect(await read(whole(query(TOTAL)))).toEqual({
      status: 200,
      body: { data: { receipts: { total: 0 } } },
    });
    // A prototype key is a key like any other after Express's parser too.
    expect(await read(whole(`{"__proto__":${query(TOTAL)}}`))).toMatchObject({
      status: 422,
      body: { errors: [{ extensions: { issues: [{ path: "__proto__" }, { path: "query" }] } }] },
    });
    // An empty body is `{}` to that parser: an object with no query, where
    // read here it is no JSON at all.
    expect(await read(whole(""))).toMatchObject({
      status: 422,
      body: { errors: [{ extensions: { issues: [{ path: "query" }] } }] },
    });
    // A form, and text, which the other two parsers read: not a query, however
    // it reads. Answered as a body that was not read.
    expect(
      await read(
        whole(`query=${encodeURIComponent(TOTAL)}`, [
          "content-type: application/x-www-form-urlencoded",
        ]),
      ),
    ).toMatchObject({ status: 415 });
    expect(await read(whole(query(TOTAL), ["content-type: text/plain"]))).toMatchObject({
      status: 415,
    });
  });

  it("parses text a parser left under a Content-Type that says JSON, and says so where it is none", async () => {
    const port = await mounted("/graphql", [express.text({ type: () => true })]);
    const statuses = await Promise.all(
      [whole(query(TOTAL)), whole(`{"query": `)].map((asked) => statusOf(port, asked)),
    );

    expect(statuses).toEqual([200, 400]);
  });

  it("reads bytes a parser left under a Content-Type that says JSON as it reads text, and does not take them for a parsed body", async () => {
    // As an app does that checks what a webhook was signed with: the body is
    // kept as the bytes it arrived as, for every route.
    const port = await mounted("/graphql", [express.raw({ type: () => true })]);
    const read = async (asked: Asked) => {
      const [got] = await sent(port, asked);

      return { status: got?.status, body: JSON.parse(got?.text ?? "null") as unknown };
    };

    expect(await read(whole(query(TOTAL)))).toEqual({
      status: 200,
      body: { data: { receipts: { total: 0 } } },
    });
    // The same query padded out: taken for a parsed body, each byte of it was
    // a name the request does not have, and the answer a hundred times it.
    expect(await read(whole(padded(50_000)))).toEqual({
      status: 200,
      body: { data: { receipts: { total: 0 } } },
    });
    expect(await read(whole(`{"query": `))).toMatchObject({ status: 400 });
    // Bytes that are not UTF-8 where the query is: read, and no GraphQL document.
    expect(
      await read(
        whole(Buffer.concat([Buffer.from(`{"query":"`), Buffer.of(0xff, 0xfe), Buffer.from(`"}`)])),
      ),
    ).toMatchObject({ status: 400, body: { errors: [{ extensions: { error: "malformed" } }] } });
  });
});

// ---- An answer and the request it is to -------------------------------------------

describe("what a request that names what it should not is answered", () => {
  it.each([
    // About ten thousand names of a few bytes each.
    ["many short names", unnamed(MAX_BODY_BYTES)],
    // And the other way to fill a body: as few names as are said back, each as
    // long as the limit lets it be. A name is said twice, in the message and
    // among the issues, so twice the request is what this comes to.
    [
      "a few names, each as long as can be",
      JSON.stringify(
        Object.fromEntries(
          Array.from({ length: NAMED }, (_, at) => [
            `${at}`.padEnd(Math.floor(MAX_BODY_BYTES / NAMED) - 8, "k"),
            0,
          ]),
        ),
      ),
    ],
  ])(
    "is not many times the size of the request, for a body near the limit made of %s",
    async (_made, body) => {
      const ups = await served();
      const got = await Promise.all(ups.map(({ port }) => sent(port, whole(body))));
      const sizes = got.map(([first]) => Buffer.byteLength(first?.text ?? ""));

      expect(Buffer.byteLength(body)).toBeGreaterThan(MAX_BODY_BYTES * 0.99);
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(MAX_BODY_BYTES);
      expect(got.map(([first]) => first?.status)).toEqual([422, 422, 422]);
      // Twice the names that are said back, and under two thousand bytes of
      // this service's own words about them, however many names there were.
      got.forEach(([first]) => {
        const names = (
          JSON.parse(first?.text ?? "null") as {
            errors: [{ extensions: { issues: { path: string }[] } }];
          }
        ).errors[0].extensions.issues.reduce((sum, { path }) => sum + Buffer.byteLength(path), 0);

        expect(Buffer.byteLength(first?.text ?? "") - 2 * names).toBeLessThan(2_000);
      });
      sizes.forEach((size) => expect(size).toBeLessThan(2 * Buffer.byteLength(body) + 2_000));
      expect(new Set(sizes).size).toBe(1);
    },
  );

  it("is under two thousand bytes for the hundred thousand a body of short names is", async () => {
    const [up] = await served();
    const [got] = await sent(up?.port ?? 0, whole(unnamed(MAX_BODY_BYTES)));

    expect(got?.status).toBe(422);
    expect(Buffer.byteLength(got?.text ?? "")).toBeLessThan(2_000);
  });
});

// ---- A resource's routes, under the same rule about a Content-Type ----------------

// The lines that read a body are shared: the route that answers GraphQL reads
// one with them on Express and on Fastify, and so do a resource's routes on
// Fastify. So what two `Content-Type` lines are to `/graphql` they are to a
// create, on all three: a body that was not said to be anything, and is not
// read.
describe("a resource's routes, sent a body under two Content-Type lines", () => {
  const UNREAD = {
    error: "unsupported_media_type",
    message: expect.stringContaining("Content-Type") as unknown,
  };
  const creating = (lines: readonly string[], body = "{}"): Asked => ({
    ...whole(body, [...lines, "authorization: ivy"]),
    path: "/receipts",
  });
  const answers = async (asked: Asked) => {
    const ups = await served();
    const got = await Promise.all(ups.map(({ port }) => sent(port, asked)));

    return got.map(([first]) => ({
      status: first?.status,
      body: JSON.parse(first?.text ?? "null") as unknown,
    }));
  };

  it.each([
    ["the first of them JSON", [JSON_LINE, "content-type: text/plain"]],
    ["the first of them not JSON", ["content-type: text/plain", JSON_LINE]],
    ["both of them JSON", [JSON_LINE, "Content-Type: application/json"]],
    ["both of them a file of records", ["content-type: text/csv", "Content-Type: text/csv"]],
    ["a file of records and then JSON", ["content-type: text/csv", JSON_LINE]],
    [
      "the first of them JSON with a parameter",
      ["content-type: application/json;a=b", "content-type: text/plain"],
    ],
    [
      "both of them JSON with a charset",
      ["content-type: application/json; charset=utf-8", "content-type: application/json"],
    ],
    [
      "a file of records with a charset and then JSON",
      ["content-type: text/csv; charset=utf-8", JSON_LINE],
    ],
  ])("is not read by any of the three: %s", async (_which, lines) => {
    const got = await answers(creating(lines));

    expect(got).toEqual(BINDINGS.map(() => ({ status: 415, body: UNREAD })));
  });

  it("is read under one line, by all three", async () => {
    // The body is no receipt, and that is what is said of it: it was read.
    const got = await answers(creating([JSON_LINE]));

    expect(got.map(({ status }) => status)).toEqual([422, 422, 422]);
  });
});

// ---- A failure that says how it should be answered --------------------------------

// What a route is handed can fail with an error that carries more than a
// message. An error from an HTTP client or from an SDK often has the status of
// the answer it was given (`status`, `statusCode`) and that answer's headers,
// and Express and Fastify read all three off an error they are handed, as how
// to answer the request. So a ledger service that said 403 to this service
// would have this service say 403 to its own caller, and on Fastify send the
// error's own words. A failure is a failure whatever it carries: the 500 a
// plain `Error` gets, with nothing of it in the answer, and written down for
// whoever runs the service.
describe("a failure that carries what a framework would answer it with", () => {
  /** The name of a header no answer may have: it is the failure's own. */
  const WHY = "x-why";

  const CARRIED: readonly (readonly [string, Readonly<Record<string, unknown>>])[] = [
    ["a status of 403", { status: 403 }],
    ["a statusCode of 404", { statusCode: 404 }],
    [
      "a status and headers to send",
      { status: 401, statusCode: 401, headers: { [WHY]: "hunter2" } },
    ],
    // The code Fastify gives its own refusal of a `Content-Type`, which the
    // route that answers GraphQL there looks for, to answer it itself.
    ["the code of a refusal of Fastify's own", { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE" }],
    // The one thing Hono reads off an error it is handed: its own
    // `HTTPException` has the method, and so may an error from anything built
    // on Hono.
    [
      "an answer of its own for Hono to send (getResponse)",
      {
        getResponse: () => new Response("hunter2", { status: 403, headers: { [WHY]: "hunter2" } }),
      },
    ],
  ];

  /** The line a route writes in place of a failure that could not be printed. */
  const UNPRINTED = "A route failed with something that could not be printed.";

  /**
   * A failure that fails again when it is printed, with something that carries
   * a status of its own. What `console.error` does with a value is ask it how
   * it is printed, so the write of the first lets the second out.
   */
  const unprintable = (): Error =>
    Object.assign(new Error(SECRET), {
      status: 403,
      [inspect.custom]: () => {
        throw Object.assign(new Error(SECRET), {
          status: 403,
          statusCode: 403,
          headers: { [WHY]: "hunter2" },
        });
      },
    });

  type From = Readonly<{
    /** What fails. */
    from: string;
    /** The app with that failing in it, whatever it fails with. */
    changed: (failure: () => Error) => Changed;
    /** A request that reaches it, at each address that does. */
    asked: Readonly<Record<string, Asked>>;
  }>;

  const FROM: readonly From[] = [
    {
      from: "a repository",
      changed: (failure) => ({
        stored: (kept) => ({
          ...kept,
          receipts: { ...kept.receipts, list: () => Promise.reject(failure()) },
        }),
      }),
      asked: {
        "a resource's route": { method: "GET", path: "/receipts" },
        "/graphql": whole(query(TOTAL)),
      },
    },
    {
      from: "identify",
      changed: (failure) => ({ identify: () => Promise.reject(failure()) }),
      asked: {
        "a resource's route": {
          method: "GET",
          path: "/ledgers/00000000-0000-4000-8000-000000000000",
        },
        "/graphql": whole(query(ENTERED)),
        "the app's own route for who is calling": { method: "GET", path: "/whoami" },
      },
    },
    {
      from: "where entries go on record",
      changed: (failure) => ({ record: () => Promise.reject(failure()) }),
      asked: {
        "a resource's route": { method: "GET", path: "/receipts" },
        "/graphql": whole(query(TOTAL)),
      },
    },
  ];

  const CASES = FROM.flatMap(({ from, changed, asked }) =>
    Object.entries(asked).flatMap(([at, request]) =>
      CARRIED.map(([carrying, carried]) => ({ from, at, carrying, carried, changed, request })),
    ),
  );

  /** What is compared of an answer: all of it but when it was sent, and the id the request was given. */
  const shown = (got: Got | undefined) => ({
    status: got?.status,
    text: got?.text,
    headers: Object.fromEntries(
      Object.entries(got?.headers ?? {}).filter(
        ([name]) => name !== "date" && name !== "x-request-id",
      ),
    ),
  });

  /**
   * What each of some servers answers a request, how often what failed was
   * written down, and how often the line for a failure that could not be.
   *
   * Nothing is printed, and each value is still asked how it would be, as
   * `console.error` asks: a failure that fails at that has to fail here too.
   */
  const answersOf = async (ports: readonly number[], request: Asked) => {
    const written = vi.spyOn(console, "error").mockImplementation((...said: unknown[]) => {
      said.forEach((one) => {
        inspect(one);
      });
    });
    const got = await Promise.all(ports.map((port) => sent(port, request)));

    // Express writes a failure down a turn of the event loop after it has
    // answered it.
    await new Promise<void>((turned) => {
      setImmediate(turned);
    });

    const told = written.mock.calls.filter(tells).length;
    const unprinted = written.mock.calls.filter(([said]) => said === UNPRINTED).length;

    written.mockRestore();

    return { answers: got.map(([first]) => shown(first)), told, unprinted, sent: got.flat() };
  };

  /** Nothing of what failed, or of what it carried, is in an answer. */
  const saysNothing = (answers: readonly Got[]): void => {
    answers.forEach((answer) => {
      expect(`${JSON.stringify(answer.headers)}${answer.text}`).not.toMatch(
        /ECONNREFUSED|hunter2|app_user|10\.1\.2\.3|x-why|FST_ERR/,
      );
    });
  };

  it.each(CASES)(
    "from $from, asked at $at, with $carrying: the 500 any failure is, from all three",
    async ({ carried, changed, request }) => {
      const asking = async (failure: () => Error) =>
        answersOf(
          (await served(changed(failure))).map(({ port }) => port),
          request,
        );
      const plain = await asking(() => new Error(SECRET));
      const marked = await asking(() => Object.assign(new Error(SECRET), carried));

      // What a failure that carries nothing is answered: each framework's own 500.
      expect(plain.answers.map(({ status }) => status)).toEqual(BINDINGS.map(() => 500));
      // And one that carries something is answered that, to the byte and the header.
      expect(marked.answers).toEqual(plain.answers);
      saysNothing([...plain.sent, ...marked.sent]);
      // Written down once by each, whatever it carried.
      expect(plain.told).toBe(BINDINGS.length);
      expect(marked.told).toBe(BINDINGS.length);
    },
  );

  it.each(
    FROM.flatMap(({ from, changed, asked }) =>
      Object.entries(asked).map(([at, request]) => ({ from, at, changed, request })),
    ),
  )(
    "from $from, asked at $at, with something that fails again when it is printed: the 500 any failure is, from all three",
    async ({ changed, request }) => {
      const asking = async (failure: () => Error) =>
        answersOf(
          (await served(changed(failure))).map(({ port }) => port),
          request,
        );
      const plain = await asking(() => new Error(SECRET));
      const marked = await asking(unprintable);

      expect(plain.answers.map(({ status }) => status)).toEqual(BINDINGS.map(() => 500));
      expect(marked.answers).toEqual(plain.answers);
      saysNothing([...plain.sent, ...marked.sent]);
      // Each said that it failed, where it could not say with what.
      expect(plain.unprinted).toBe(0);
      expect(marked.unprinted).toBe(BINDINGS.length);
    },
  );

  // The routes as an app of somebody's own takes them in: mounted on an
  // Express app as `express()` makes one, registered on a Fastify instance
  // made with no options, and mounted on a Hono app as `new Hono()` makes one.
  // None has the error handling the generated app module gives its own:
  // Express answers a failure with a page that shows the error it was handed
  // (nothing has said this is production), Fastify with that error's message,
  // writing it nowhere, and Hono with whatever an error's `getResponse`
  // returns. So what the routes hand Express and Fastify has to be an error
  // that says nothing, the routes on Hono have to answer a failure themselves,
  // and on all three the routes have to be what writes the failure down.
  const OWN: Readonly<Record<string, (parts: Parts) => Promise<Server>>> = {
    express: ({ repositories, identify: who, record }) => {
      const app = express();

      app.use("/ledgers", createExpressLedgerRoutes(repositories.ledgers, who, record));
      app.use("/receipts", createExpressReceiptRoutes(repositories.receipts, who, record));
      app.use("/graphql", createExpressGraphRoutes(repositories, who, record));

      return listeningOn(createServer(app));
    },
    fastify: async ({ repositories, identify: who, record }) => {
      const app = Fastify();

      void app.register(createFastifyLedgerRoutes(repositories.ledgers, who, record), {
        prefix: "/ledgers",
      });
      void app.register(createFastifyReceiptRoutes(repositories.receipts, who, record), {
        prefix: "/receipts",
      });
      void app.register(createFastifyGraphRoutes(repositories, who, record), {
        prefix: "/graphql",
      });
      await app.listen({ port: 0, host: "127.0.0.1" });
      onTestFinished(() => {
        app.server.closeAllConnections();

        return app.close();
      });

      return app.server;
    },
    hono: ({ repositories, identify: who, record }) => {
      const app = new Hono();

      app.route("/ledgers", createHonoLedgerRoutes(repositories.ledgers, who, record));
      app.route("/receipts", createHonoReceiptRoutes(repositories.receipts, who, record));
      app.route("/graphql", createHonoGraphRoutes(repositories, who, record));

      return listeningOn(createServer(handing(app)));
    },
  };

  /** The ports of those apps, each with one thing in it failing. */
  const ownPorts = async (changed: Changed): Promise<readonly number[]> => {
    const stored = await stocked();
    const { stored: storing = (kept: Repositories) => kept, ...rest } = changed;
    const servers = await Promise.all(
      Object.values(OWN).map((own) =>
        own({ repositories: storing(stored), identify, record: () => undefined, ...rest }),
      ),
    );

    return servers.map((server) => (server.address() as AddressInfo).port);
  };

  it.each(CASES.filter(({ at }) => at !== "the app's own route for who is calling"))(
    "from $from, asked at $at, with $carrying, in an app of somebody's own: a 500 that says nothing, and written down",
    async ({ carried, changed, request }) => {
      const asking = async (failure: () => Error) =>
        answersOf(await ownPorts(changed(failure)), request);
      const plain = await asking(() => new Error(SECRET));
      const marked = await asking(() => Object.assign(new Error(SECRET), carried));
      const all = Object.keys(OWN).map(() => 500);

      expect(plain.answers.map(({ status }) => status)).toEqual(all);
      expect(marked.answers.map(({ status }) => status)).toEqual(all);
      // The headers are those of any failure, and none of them the failure's.
      expect(marked.answers.map(({ headers }) => headers)).toEqual(
        plain.answers.map(({ headers }) => headers),
      );
      saysNothing([...plain.sent, ...marked.sent]);
      // Fastify's own words for a 500, with nothing of the error's in them.
      expect(JSON.parse(marked.answers[1]?.text ?? "null")).toEqual({
        statusCode: 500,
        error: "Internal Server Error",
        message: "Internal Server Error",
      });
      // Hono's own words for one, which the routes there send themselves.
      expect(marked.answers[2]?.text).toBe("Internal Server Error");
      // No framework writes anything down here: Express takes a test for a
      // test, Fastify was given no logger, and Hono is not asked. The routes
      // do, once each.
      expect(plain.told).toBe(Object.keys(OWN).length);
      expect(marked.told).toBe(Object.keys(OWN).length);
    },
  );

  it.each(
    FROM.flatMap(({ from, changed, asked }) =>
      Object.entries(asked)
        .filter(([at]) => at !== "the app's own route for who is calling")
        .map(([at, request]) => ({ from, at, changed, request })),
    ),
  )(
    "from $from, asked at $at, with something that fails again when it is printed, in an app of somebody's own: a 500 that says nothing",
    async ({ changed, request }) => {
      const plain = await answersOf(await ownPorts(changed(() => new Error(SECRET))), request);
      const marked = await answersOf(await ownPorts(changed(unprintable)), request);

      expect(marked.answers.map(({ status }) => status)).toEqual(Object.keys(OWN).map(() => 500));
      expect(marked.answers.map(({ headers }) => headers)).toEqual(
        plain.answers.map(({ headers }) => headers),
      );
      saysNothing([...plain.sent, ...marked.sent]);
      expect(marked.unprinted).toBe(Object.keys(OWN).length);
    },
  );
});
