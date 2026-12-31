import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { Hono } from "hono";
import { Client } from "pg";
import { onTestFinished } from "vitest";

/** A running service, as the one thing a case needs of it: a way to ask it something. */
export type Ask = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * A request sent with exactly the header lines given, a name as often as it
 * is given, and resolved with the status it was answered. A `fetch` cannot
 * send that: it folds two lines of one name into one before anything sees
 * them. Each value is sent as the bytes its characters are in Latin-1, which
 * is what a `fetch` sends and what Node hands back.
 *
 * With `body`, that text follows the lines as UTF-8, and its length is said
 * on a line of its own. What the body is called is the caller's to say, on as
 * many lines as it likes: that is what there is to ask about.
 */
export type AskInLines = (
  path: string,
  method: string,
  lines: readonly (readonly [name: string, value: string])[],
  body?: string,
) => Promise<number>;

/** What `cargo build` makes of this project. */
export const BINARY = fileURLToPath(
  new URL(
    `../target/debug/golden-rust${process.platform === "win32" ? ".exe" : ""}`,
    import.meta.url,
  ),
);

export const isBuilt = (): boolean => existsSync(BINARY);

/**
 * The Rust golden service on a port of its own, with nothing stored. It stops
 * when the case that started it does.
 *
 * One per case, and not one for the file: a service that has been written to
 * is not the service the next case expects, and there is nothing in a
 * generated service to empty it with. Starting one takes a few milliseconds.
 */
export const rustService = async (
  environment: Readonly<Record<string, string>> = {},
): Promise<Ask> => (await rustServiceHeard(environment)).ask;

/** The service, and everything it has printed since it said where it listens. */
export type Heard = Readonly<{
  ask: Ask;
  /** The same, over a connection of its own, in the very lines given. */
  inLines: AskInLines;
  /** Each line of its output so far, the port's apart: what it puts on record is here. */
  printed: () => readonly string[];
}>;

/**
 * The same service, with what it prints kept. An attempt to change a record is
 * put on record as a line of the process's output, and this is how a case
 * reads those lines.
 */
export const rustServiceHeard = async (
  environment: Readonly<Record<string, string>> = {},
): Promise<Heard> => {
  const child = spawn(BINARY, [], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ...environment },
  });
  // Filled by the process's output as it arrives: there is nothing to derive
  // it from, and whoever reads it is handed a copy.
  const printed: string[] = [];

  onTestFinished(() => {
    child.kill();
  });

  // It prints the port it was given on a line of its own, and nothing before it.
  const port = await new Promise<string>((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });

    lines.once("line", (first) => {
      lines.on("line", (line) => printed.push(line));
      resolve(first);
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`the Rust service exited with ${code}`)));
  });

  return {
    ask: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
    inLines: (path, method, lines, body) =>
      new Promise<number>((resolve, reject) => {
        const socket = connect(Number(port), "127.0.0.1");
        const sent = body === undefined ? undefined : Buffer.from(body, "utf8");

        socket.once("error", reject);
        // The status line comes first, and in the first chunk. The service
        // closes the connection when it has answered, as it is asked to.
        socket.once("data", (chunk: Buffer) => {
          resolve(Number(chunk.toString("latin1").split(" ")[1]));
        });
        socket.write(
          Buffer.concat([
            Buffer.from(
              [
                `${method} ${path} HTTP/1.1`,
                "Host: 127.0.0.1",
                "Connection: close",
                ...lines.map(([name, value]) => `${name}: ${value}`),
                // In bytes: it is what the service counts the body by.
                ...(sent === undefined ? [] : [`Content-Length: ${sent.byteLength}`]),
                "",
                "",
              ].join("\r\n"),
              "latin1",
            ),
            ...(sent === undefined ? [] : [sent]),
          ]),
        );
      }),
    printed: () => [...printed],
  };
};

/**
 * Where the Rust service keeps its records: in memory, or in the Postgres
 * server `GOLDEN_DATABASE_URL` names.
 *
 * The second is the one a real service runs on, and the only way to ask
 * whether the generated statements mean what the in-memory repository does:
 * a cast, a `to_char`, a column's blank. It needs a server, so it is there
 * when one is named. CI names one, and a case in the spec fails there if it
 * ever stops.
 */
export type Storage = Readonly<{
  name: string;
  /** The Rust service over storage with nothing in it. */
  service: () => Promise<Ask>;
  /**
   * Last segments of an address that the service's own HTTP server refuses to
   * read, and so answers for before the service is asked. The shared cases
   * leave them out, and the spec that names them here pins what is answered.
   */
  unread?: readonly string[];
}>;

export const DATABASE_URL = process.env["GOLDEN_DATABASE_URL"];

/** In memory, the service told `environment` too: which app to serve, say. */
export const inMemoryWith = (environment: Readonly<Record<string, string>>): Storage => ({
  name: "in memory",
  service: () => rustService(environment),
});

export const inMemory: Storage = inMemoryWith({});

// Every schema this run asked a service to make, so that all of them can be
// taken down again when the run is over. A service is stopped by being
// killed, and has no last word in which to do it itself.
const schemas: string[] = [];

/**
 * In Postgres, in a schema of its own. One per service, and so one per case:
 * a schema is as empty as a new process, and nothing here can see another
 * case's records, or another run's.
 */
export const inPostgres = (
  url: string,
  environment: Readonly<Record<string, string>> = {},
): Storage => ({
  name: "in Postgres",
  service: () => {
    const schema = `golden_rust_${process.pid}_${schemas.length + 1}`;

    schemas.push(schema);

    return rustService({ ...environment, GOLDEN_DATABASE_URL: url, GOLDEN_SCHEMA: schema });
  },
});

/** Drops every schema a service was given. For the end of a spec file. */
export const dropSchemas = async (url: string): Promise<void> => {
  const client = new Client({ connectionString: url });

  await client.connect();
  await schemas.splice(0).reduce<Promise<void>>(async (previous, schema) => {
    await previous;
    await client.query(`drop schema if exists "${schema}" cascade`);
  }, Promise.resolve());
  await client.end();
};

/** Generated Hono routes at the path they are mounted under, asked in process. */
export const inHono = (path: string, routes: Hono): Ask => {
  const app = new Hono().route(path, routes);

  return async (url, init) => app.request(url, init);
};

/**
 * The same, asked in the very lines given. In process there is no request as
 * it arrived to read them from, so they are handed over where
 * `@hono/node-server` hands over Node's own (`c.env.incoming.rawHeaders`),
 * which is where the routes look for them.
 */
export const inHonoLines = (path: string, routes: Hono): AskInLines => {
  const app = new Hono().route(path, routes);

  return async (url, method, lines, body) =>
    (
      await app.request(
        url,
        {
          method,
          headers: lines.map(([name, value]) => [name, value]),
          ...(body === undefined ? {} : { body }),
        },
        { incoming: { rawHeaders: lines.flat() } },
      )
    ).status;
};

export type Answer = Readonly<{ status: number; location: string | null; body: unknown }>;

/** A request with a JSON body sent as the text it is given, and the reply read as JSON. */
export const send = async (
  ask: Ask,
  method: string,
  path: string,
  body?: string | Uint8Array<ArrayBuffer>,
): Promise<Answer> => {
  const response = await ask(path, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body }),
  });
  const text = await response.text();

  return {
    status: response.status,
    location: response.headers.get("location"),
    body: text === "" ? undefined : readAsJson(text),
  };
};

/**
 * An answer with the version it says its record is. Apart from `Answer`,
 * which is compared between the two services whole: a version is each
 * server's own tag, handed back to the server that gave it, and the two are
 * not the same text for the same record.
 */
export type Versioned = Answer & Readonly<{ etag: string | null }>;

/** `send`, for a write held to a version: `ifMatch` goes as `If-Match`, and the answer's `ETag` comes back. */
export const sendHeld = async (
  ask: Ask,
  method: string,
  path: string,
  body?: string,
  ifMatch?: string,
): Promise<Versioned> => {
  const response = await ask(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(ifMatch === undefined ? {} : { "if-match": ifMatch }),
    },
    ...(body === undefined ? {} : { body }),
  });
  const text = await response.text();

  return {
    status: response.status,
    location: response.headers.get("location"),
    etag: response.headers.get("etag"),
    body: text === "" ? undefined : readAsJson(text),
  };
};

/** A reply's body as JSON, or as the text it is when a framework answered in words of its own. */
const readAsJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};
