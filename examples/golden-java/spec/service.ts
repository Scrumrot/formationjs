import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { Client } from "pg";
import { onTestFinished, vi } from "vitest";

import type { Ask, AskInLines, Storage } from "../../golden-rust/spec/serving";

/** What `./gradlew bootJar` makes of this project. */
export const JAR = fileURLToPath(new URL("../build/libs/golden-java-0.0.1.jar", import.meta.url));

export const isBuilt = (): boolean => existsSync(JAR);

/** What it makes of the second project, which serves a subgraph (`joined/`). */
export const JOINED_JAR = fileURLToPath(
  new URL("../joined/build/libs/golden-java-joined-0.0.1.jar", import.meta.url),
);

export const isJoinedBuilt = (): boolean => existsSync(JOINED_JAR);

/** And of the third, a subgraph of types of its own (`notes/`). */
export const NOTES_JAR = fileURLToPath(
  new URL("../notes/build/libs/golden-java-notes-0.0.1.jar", import.meta.url),
);

export const isNotesBuilt = (): boolean => existsSync(NOTES_JAR);

/** The JDK the build ran on, which is the one `JAVA_HOME` names where it names one. */
export const JAVA =
  process.env["JAVA_HOME"] === undefined ? "java" : join(process.env["JAVA_HOME"], "bin", "java");

type Machine = Readonly<{
  tell: (line: string) => void;
  /** The port of the next service it says it started. */
  listening: () => Promise<number>;
  /** What it put on record of a request, by the id the answer named, once that has arrived. */
  entry: (request: string) => Promise<Entry | undefined>;
  /** All it put on record before that request, of every service it handed out, in order. */
  before: (request: string) => Promise<readonly Entry[]>;
}>;

/** A line of the service's record, as the JSON it is. */
export type Entry = Readonly<Record<string, unknown>>;

const AUDITED = '{"log":"audit",';

const PROPERTIES_LAUNCHER = "org.springframework.boot.loader.launch.PropertiesLauncher";

/**
 * One JVM of each jar for a whole run. It is told on its standard input to start a service
 * and says which port it is on, and it ends when that input does, which is
 * when this process is over however it ends.
 */
const startMachine = (jar: string): Machine => {
  // Without a DATABASE_URL of this shell's. Each service is told its database
  // as it is started, and one named around that is most often the database a
  // developer works on, which no case here should reach.
  const { DATABASE_URL: _, ...inherited } = process.env;
  const child: ChildProcessWithoutNullStreams = spawn(
    JAVA,
    // The jar's own class is the service. The one that hands out services is
    // started by name, by the loader Boot puts in every jar.
    ["-Dloader.main=golden.Services", "-cp", jar, PROPERTIES_LAUNCHER],
    { env: inherited },
  );
  // Whoever is waiting for a port, in the order they asked: the JVM starts one
  // service at a time, in that order.
  const waiting: Readonly<{ resolve: (port: number) => void; reject: (why: Error) => void }>[] = [];

  // Every line it has put on record, whichever service of it did: a request has an id of its own.
  const audited = new Map<unknown, Entry>();
  // And in the order they came: a query is one request, and has as many as it asked handlers.
  const lines: Entry[] = [];

  child.stderr.pipe(process.stderr);
  child.once("error", (why) => waiting.splice(0).forEach(({ reject }) => reject(why)));
  child.once("exit", (code) =>
    waiting.splice(0).forEach(({ reject }) => reject(new Error(`the JVM exited with ${code}`))),
  );
  createInterface({ input: child.stdout }).on("line", (line) => {
    const port = /^listening (\d+)$/.exec(line)?.[1];

    // What it logs is printed there too, and is only worth seeing when a case fails.
    if (port !== undefined) waiting.shift()?.resolve(Number(port));
    else if (line.startsWith(AUDITED)) {
      const entry = JSON.parse(line) as Entry;

      audited.set(entry["request"], entry);
      lines.push(entry);
    } else if (process.env["GOLDEN_JAVA_LOG"] !== undefined) console.log(line);
  });

  return {
    tell: (line) => {
      child.stdin.write(`${line}\n`);
    },
    listening: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
    // The line is written before the answer, and comes by another way: so it may come after it.
    entry: (request) =>
      vi
        .waitUntil(() => audited.get(request), { timeout: 5_000, interval: 5 })
        .catch(() => undefined),
    before: async (request) => {
      await vi.waitUntil(() => audited.has(request), { timeout: 20_000, interval: 5 });

      return lines.slice(
        0,
        lines.findIndex((entry) => entry["request"] === request),
      );
    },
  };
};

// Started by the first case that asks, and kept: held by its jar because it is
// made once and then only read.
const machines = new Map<string, Machine>();

const machine = (jar: string): Machine => {
  const running = machines.get(jar);

  if (running !== undefined) return running;

  const started = startMachine(jar);

  machines.set(jar, started);
  return started;
};

export type Heard = Readonly<{
  ask: Ask;
  inLines: AskInLines;
  port: number;
  entry: Machine["entry"];
  /**
   * All that is on record. The service writes an entry as a line of its output, in order, so all
   * that went before are here once one is that is asked for now: at an address whose reads are.
   */
  entries: (address: string) => Promise<readonly Entry[]>;
  /** A request in lines, for what the answer called it: its entry goes by that. */
  requestInLines: (
    path: string,
    method: string,
    lines: readonly (readonly [name: string, value: string])[],
  ) => Promise<string>;
}>;

/**
 * The Java golden service on a port of its own with nothing stored, until the
 * case is over: in memory, or in the database an address names, which is
 * migrated first. "ruled" is the one with rules on what is otherwise anyone's
 * (`Ruled.java`).
 */
const started = async (
  url?: string,
  how: "start" | "ruled" = "start",
  jar: string = JAR,
): Promise<Heard> => {
  const { tell, listening, entry, before } = machine(jar);
  const listens = listening();

  tell(url === undefined ? how : `${how} ${url}`);

  const port = await listens;
  const ask: Ask = (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init);

  onTestFinished(() => tell(`stop ${port}`));

  return {
    ask,
    port,
    entries: async (address) =>
      before((await ask(address)).headers.get("x-request-id") ?? "no request was named"),
    inLines: async (path, method, lines, body) =>
      Number((await headOf(port, path, method, lines, body)).split(" ")[1]),
    requestInLines: async (path, method, lines) =>
      /\r\nx-request-id: (\S+)/i.exec(await headOf(port, path, method, lines))?.[1] ?? "none",
    entry,
  };
};

/** Where the Java service keeps its records, and a way to be told how it was sent a request. */
export type JavaStorage = Storage & Readonly<{ heard: () => Promise<Heard> }>;

/** Addresses that spell no text: Tomcat answers for these, before any of the service is asked. */
export const UNREAD: readonly string[] = ["%zz", "%", "%C3%28"];

const storage = (name: string, heard: () => Promise<Heard>): JavaStorage => ({
  name,
  heard,
  unread: UNREAD,
  service: async () => (await heard()).ask,
});

export const inMemory: JavaStorage = storage("in memory", () => started());

// Every schema this run made, so that all of them can be dropped when it is over.
const schemas: string[] = [];

export const queried = async <T>(url: string, run: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ connectionString: url });

  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};

/** A schema of a case's own, and the address of the database that has it for its only one. */
export const schemaIn = async (url: string): Promise<Readonly<{ name: string; url: string }>> => {
  const name = `golden_java_${randomUUID().slice(0, 8)}`;

  schemas.push(name);
  await queried(url, (client) => client.query(`create schema "${name}"`));

  return {
    name,
    url: `${url}${url.includes("?") ? "&" : "?"}options=${encodeURIComponent(`-c search_path=${name}`)}`,
  };
};

/** Drops every schema a case was given. For the end of a spec file. */
export const dropSchemas = (url: string): Promise<void> =>
  queried(url, (client) =>
    // One at a time. In one statement they are one transaction, which locks
    // every table of every schema until its end: more than a server has room for.
    schemas.splice(0).reduce<Promise<void>>(async (before, name) => {
      await before;
      await client.query(`drop schema if exists "${name}" cascade`);
    }, Promise.resolve()),
  );

/** In Postgres, in a schema of its own that the `migrate` profile made the tables of. */
export const inPostgres = (url: string): JavaStorage =>
  storage("in Postgres", async () => started((await schemaIn(url)).url));

/** The service over a schema a case made, and so can look in. */
export const javaServiceOn = async (url: string): Promise<Ask> => (await started(url)).ask;

/** The same, with what it puts on record. */
export const javaHeardOn = (url: string): Promise<Heard> => started(url);

/** The service under the rules of `Ruled.java`, in memory or over a schema a case made. */
export const javaRuled = (url?: string): Promise<Heard> => started(url, "ruled");

/** The service of the second project, a subgraph, in memory or over a schema a case made. */
export const javaJoined = (url?: string): Promise<Heard> => started(url, "start", JOINED_JAR);

/**
 * The service of the third project, in memory. What asks it is the gateway that is run over a
 * service in each language (`golden-api/src/supergraph.test.ts`).
 */
export const javaNotes = (): Promise<Heard> => started(undefined, "start", NOTES_JAR);

/**
 * A request in the very header lines given, over a connection of its own: see
 * `AskInLines`. What comes back is the start of the answer, as it arrived.
 */
const headOf = (
  port: number,
  path: string,
  method: string,
  lines: readonly (readonly [name: string, value: string])[],
  body = "",
): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    const sent = Buffer.from(body, "utf8");

    socket.once("error", reject);
    // The status line and the headers come first, and in the first chunk.
    socket.once("data", (chunk: Buffer) => resolve(chunk.toString("latin1")));
    socket.write(
      Buffer.concat([
        Buffer.from(
          [
            `${method} ${path} HTTP/1.1`,
            "Host: 127.0.0.1",
            "Connection: close",
            ...lines.map(([name, value]) => `${name}: ${value}`),
            `Content-Length: ${sent.byteLength}`,
            "",
            "",
          ].join("\r\n"),
          "latin1",
        ),
        sent,
      ]),
    );
  });
