import { readFileSync } from "node:fs";

import { Pool } from "pg";
import { onTestFinished } from "vitest";

import type { AuditEntry, Caller, Repositories } from "../guarded/src/app";
import { createApp, memoryRepositories, postgresRepositories } from "../guarded/src/app";
import type { Ask } from "../../golden-rust/spec/serving";
import type { Entry, Heard } from "./service";
import { inMemory, javaHeardOn, schemaIn } from "./service";

// Two services with one set of rules: the Java one, and the one the CLI makes
// on Hono from the same schemas and the same config (`guarded/`). A case is
// told to both, and what each answered is written down in words that do not
// depend on which of them it was.

/** Who sends a request. The header says it as JSON, and both services believe it. */
export type Who = Readonly<{ subject: string; roles: readonly string[]; issuer?: string }>;

/** Said in place of a caller: finding out who is calling fails. */
export const BOOM = "boom";

/** Sent as X-Request-Id: putting the request on record fails. */
export const FULL = "record-is-full";

/** What a failure of either says of itself, which nobody outside is to read. */
export const SECRET = "hunter2";

/** A header holds plain characters, and a subject any: the rest of them as JSON's escapes. */
const inHeader = (who: Who): string =>
  JSON.stringify(who).replace(
    /[^\x20-\x7e]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

export const authorization = (who: Who | string | undefined): Readonly<Record<string, string>> =>
  who === undefined ? {} : { authorization: typeof who === "string" ? who : inHeader(who) };

const identify = async (header: (name: string) => string | undefined): Promise<Caller> => {
  const said = header("authorization");

  if (said === BOOM) throw new Error(SECRET);
  return said === undefined
    ? { kind: "anonymous" }
    : { kind: "identified", ...(JSON.parse(said) as Who) };
};

/** A running service and its record. */
export type Service = Readonly<{
  ask: Ask;
  entry: (request: string) => Promise<Entry | undefined>;
}>;

/** One that says all it put on record, asked for at an address whose reads are. See `Heard`. */
export type Recorded = Service & Pick<Heard, "entries">;

/** A service that is handed the header lines of a request as they arrived: see `AskInLines`. */
export type InLines = Recorded & Pick<Heard, "requestInLines">;

const inHono = (repositories: Repositories): InLines => {
  const entries: Entry[] = [];
  const audit = (entry: AuditEntry): void => {
    if (entry.claimed?.requestId === FULL) throw new Error(SECRET);
    // As the line it would be written on has it.
    entries.push(JSON.parse(JSON.stringify(entry)) as Entry);
  };
  const app = createApp(repositories, undefined, identify, audit);

  return {
    ask: async (path, init) => app.request(path, init),
    entry: async (request) => entries.find((entry) => entry["request"] === request),
    entries: async () => entries.slice(),
    // Where `@hono/node-server` hands over Node's own lines, which the routes look for there.
    requestInLines: async (path, method, lines) =>
      (
        await app.request(
          path,
          { method, headers: lines.map(([name, value]): [string, string] => [name, value]) },
          { incoming: { rawHeaders: lines.flat() } },
        )
      ).headers.get("x-request-id") ?? "none",
  };
};

/** Both services over storage of one kind, with nothing in it. */
export type Both = Readonly<{
  name: string;
  java: () => Promise<Heard>;
  typescript: () => Promise<InLines>;
}>;

export const bothInMemory: Both = {
  name: "in memory",
  java: inMemory.heard,
  typescript: async () => inHono(memoryRepositories()),
};

const MIGRATION = new URL("../guarded/migrations/0001_create_tables.sql", import.meta.url);

export const bothInPostgres = (server: string): Both => ({
  name: "in Postgres",
  java: async () => javaHeardOn((await schemaIn(server)).url),
  typescript: async () => {
    const pool = new Pool({ connectionString: (await schemaIn(server)).url });

    onTestFinished(() => pool.end());
    await pool.query(readFileSync(MIGRATION, "utf8"));
    return inHono(postgresRepositories(pool));
  },
});

export type Request = Readonly<{
  as?: Who | string;
  method: string;
  path: string;
  /** Sent as JSON, or as the text it is. */
  body?: unknown;
  headers?: Readonly<Record<string, string>>;
}>;

export type Said = Readonly<{
  status: number;
  /** The headers that mean something to a caller, where they were sent. */
  headers: Readonly<Record<string, string>>;
  body: unknown;
  /** What was put on record of it. */
  entry: Entry | undefined;
}>;

const HEADERS = ["www-authenticate", "location", "etag", "allow", "cache-control"] as const;

const asJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

export const sent = async (
  { ask, entry }: Service,
  { as, method, path, body, headers = {} }: Request,
): Promise<Said> => {
  const answer = await ask(path, {
    method,
    headers: {
      ...authorization(as),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await answer.text();
  const request = answer.headers.get("x-request-id");

  return {
    status: answer.status,
    headers: Object.fromEntries(
      HEADERS.flatMap((name) => {
        const value = answer.headers.get(name);

        return value === null ? [] : [[name, value]];
      }),
    ),
    body: text === "" ? undefined : asJson(text),
    entry: request === null ? undefined : await entry(request),
  };
};

/** A key of the right shape that no service made. */
export const NO_KEY = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;
const MOMENT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;

/** As JSON with the names of every object in one order: a record says the same in any. */
const inOrder = (value: unknown): string =>
  JSON.stringify(value, (_, held: unknown) =>
    held !== null && typeof held === "object" && !Array.isArray(held)
      ? Object.fromEntries(Object.entries(held).sort(([one], [other]) => (one < other ? -1 : 1)))
      : held,
  );

/**
 * What a service said, with what it alone could have chosen written as what
 * it is: a key it made as which of them that was, in the order they come up, a moment as a moment,
 * a version as there being one, and a place in a list likewise. Where a connection came from is left out,
 * since the TypeScript service is asked without one.
 */
export const told = (all: readonly Said[]): readonly unknown[] => {
  const text = inOrder(
    all.map(({ status, headers, body, entry }) => {
      const { log: _log, at: _at, peer: _peer, request: _request, ...kept } = entry ?? {};
      const { etag, ...others } = headers;

      return {
        status,
        headers: { ...others, ...(etag === undefined ? {} : { etag: "a version" }) },
        body,
        entry: entry === undefined ? "none" : kept,
      };
    }),
  );
  const keys = [...new Set(text.match(UUID))].filter((key) => key !== NO_KEY);

  return JSON.parse(
    text
      .replace(UUID, (key) => (keys.includes(key) ? `key ${keys.indexOf(key)}` : key))
      .replace(MOMENT, "a moment")
      .replace(/"next":"[0-9a-f]+"/g, '"next":"a place"'),
  ) as readonly unknown[];
};

export const inTurn = <T, R>(
  items: readonly T[],
  run: (item: T, at: number) => Promise<R>,
): Promise<readonly R[]> =>
  items.reduce<Promise<readonly R[]>>(
    async (before, item, at) => [...(await before), await run(item, at)],
    Promise.resolve([]),
  );
