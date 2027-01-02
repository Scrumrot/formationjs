import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";

import type { Hono as App } from "hono";
import { Hono } from "hono";
import { Client, Pool } from "pg";
import { afterAll, expect, onTestFinished, vi } from "vitest";

import { createGraphRoutes } from "../typescript/graphql/guarded/routes";
import type { Audit, AuditEntry, Identify, Repositories } from "../typescript/guarded/src/app";
import { createApp, memoryRepositories, postgresRepositories } from "../typescript/guarded/src/app";
import type { Keys, Said } from "./graphql-asking";
import { askedBy, inTurn, JSON_TYPE, named, staffed } from "./graphql-asking";
import type { Ask } from "./serving";
import { DATABASE_URL, rustServiceHeard } from "./serving";

// The two services of the guarded project (guarded/), the Rust one and the
// TypeScript one made from the same schemas and rules, over each kind of
// storage: how each is asked as somebody, and how what it put on record is read
// back. For graphql-callers.test.ts, which reads, and graphql-writes.test.ts,
// which writes. The Java service is asked the same by examples/golden-java, which
// has the TypeScript one and the callers from here.

export type Headers = Readonly<Record<string, string>>;

export const as = (subject: string, ...roles: readonly string[]): Headers => ({
  "x-golden-caller": subject,
  "x-golden-roles": roles.join(","),
});

export const NOBODY: Headers = {};
export const SIGNED_IN = as("sam");
export const CLERK = as("cleo", "clerk");
export const AUDITOR = as("ada", "auditor");
export const BOTH = as("bo", "auditor", "clerk");
/** Whose request neither service can find the sender of: whatever knows its callers is down. */
export const OUT_OF_REACH = as("out-of-reach");

export const CALLERS: readonly (readonly [string, Headers])[] = [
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

/** The same of whatever listens on a port of this machine. */
export const inLinesTo =
  (port: number | string): AskInLines =>
  (lines, body) =>
    new Promise((resolve, reject) => {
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

/** One of the two services, and what it has put on record so far, an entry each. */
export type Service = Readonly<{
  ask: Ask;
  inLines: AskInLines;
  entries: () => Promise<readonly Readonly<Record<string, unknown>>[]>;
}>;

/** What makes the routes of a graph over these resources: each example has one of its own. */
export type MakeGraph = (repositories: Repositories, identify: Identify, audit: Audit) => App;

export const servedBy = (
  repositories: Repositories,
  graph: MakeGraph = createGraphRoutes,
): Service => {
  const entries: AuditEntry[] = [];
  const audit = (entry: AuditEntry): void => {
    entries.push(entry);
  };
  const app = new Hono()
    .route("/graphql", graph(repositories, identify, audit))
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

/** What a TypeScript service asks PostgreSQL through: a schema of its own, with the tables a migration makes, that goes when the case does. */
export const inTheirSchema = async (url: string, migration: string): Promise<Pool> => {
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
  await pool.query(readFileSync(migration, "utf8"));

  return pool;
};

/** The TypeScript service over PostgreSQL. */
export const inTheirPostgres = async (url: string, graph?: MakeGraph): Promise<Service> =>
  servedBy(postgresRepositories(await inTheirSchema(url, MIGRATION)), graph);

/** The Rust service, which serves the guarded project unless `environment` says another. */
export const inRust = async (
  environment: Readonly<Record<string, string>> = {},
): Promise<Service> => {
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
    inLines: async (lines, body) =>
      inLinesTo(new URL((await ask("/badges")).url).port)(lines, body),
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

/** What tells a Rust service to keep its records in PostgreSQL: in a schema of its own, that goes when the file is done. */
export const inItsOwnSchema = (url: string): Readonly<Record<string, string>> => {
  const schema = `golden_rust_callers_${process.pid}_rust_${schemas.length + 1}`;

  schemas.push(schema);

  return { GOLDEN_DATABASE_URL: url, GOLDEN_SCHEMA: schema };
};

/** Both services over one kind of storage, each with nothing in it. */
export type Both = readonly [
  name: string,
  () => Promise<readonly [typescript: Service, other: Service]>,
];

const overPostgres = (url: string): Both => [
  "in Postgres",
  async () => [await inTheirPostgres(url), await inRust(inItsOwnSchema(url))],
];

export const storages: readonly Both[] = [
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
export const filled = (ask: Ask): Promise<Keys> =>
  staffed((path, init) =>
    ask(path, { ...init, headers: { ...(init?.headers as Headers | undefined), ...BOTH } }),
  );

export const query = (document: string, variables?: unknown): string =>
  JSON.stringify({ query: document, ...(variables === undefined ? {} : { variables }) });

/**
 * An entry as it was written, in the order its parts were, with nothing of when
 * or of which request, and nothing of where the connection came from: the
 * TypeScript service is asked in process here, where there is none.
 */
export const bare = (keys: Keys, entry: Readonly<Record<string, unknown>>): string =>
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
export const put = async (
  service: Service,
  keys: Keys,
  requests: readonly string[],
  headers: Headers,
) => {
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
export const settled = (said: Said): Said => {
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
