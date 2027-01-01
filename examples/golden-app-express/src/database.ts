import { isUtf8 } from "node:buffer";
import type { FileHandle } from "node:fs/promises";
import { mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { TLSSocket } from "node:tls";

import { PGlite } from "@electric-sql/pglite";
import type { ClientConfig } from "pg";
import { Client, Pool } from "pg";

import type { SqlClient } from "./app";

// Where the records live, and bringing the tables up to date. This file is the
// project's own: nothing regenerates it. The generated repositories ask only
// for a client with a `query` method, so swapping the database client is a
// change to this file and to no other.

/** Somewhere statements go, one after another, to one place. */
export type Session = Readonly<{
  /** What the repositories are handed: one statement at a time, with its values. */
  client: SqlClient;
  /**
   * Runs a script of several statements as a single transaction: all of it
   * happens, or none of it does. This is what a migration is run with.
   */
  run: (sql: string) => Promise<void>;
}>;

export type Database = Session &
  Readonly<{
    /**
     * Runs `work` on one connection of its own, which nothing else uses for
     * as long as `work` takes, and which is closed when `work` ends, however
     * it ends. Statements sent through `client` and `run` above go to
     * whichever of the pool's connections is free, a different one each
     * time; what has to be said and unsaid on the same connection (a lock
     * taken for the length of a session, as a migration run takes one) is
     * said through the session this hands over.
     */
    alone: <Value>(work: (session: Session) => Promise<Value>) => Promise<Value>;
    /** Where the data is, in words, for the line the server prints when it starts. */
    description: string;
    /**
     * The folder an embedded database keeps its data in. Nothing for a
     * Postgres of its own, and for an embedded one that keeps nothing.
     */
    folder?: string;
    close: () => Promise<void>;
  }>;

/**
 * Lets go of a database, and gives up waiting once that has taken
 * `milliseconds`: resolves whether it was let go.
 *
 * A pool is closed when every connection has been handed back to it, and one
 * may be out with work nobody is waiting for any longer: a request that was
 * answered 408, and is behind a lock or a slow statement for as long as the
 * database lets it be. A server that is stopping waits this long for that
 * work and no longer. What ends the wait otherwise is whatever told the
 * server to stop, losing patience, and nothing is said then.
 */
export const closedWithin = (database: Database, milliseconds: number): Promise<boolean> =>
  new Promise<boolean>((resolve, reject) => {
    const timer = setTimeout(() => resolve(false), milliseconds);

    void database
      .close()
      .then(() => resolve(true), reject)
      .finally(() => clearTimeout(timer));
  });

// ---- Encryption in transit ------------------------------------------------------

// What `DATABASE_URL` says about encryption is read the way Postgres's own
// client library (libpq) reads it, so the same URL means the same thing here,
// in `psql`, and in a service written in another language:
//
//   no sslmode, or sslmode=prefer   encrypted if the server offers TLS, and
//                                   plain if it does not. This is the default:
//                                   nothing has to be configured for traffic
//                                   to a database that can encrypt it to be
//                                   encrypted
//   sslmode=require                 encrypted, or no connection at all
//   sslmode=verify-ca, verify-full  encrypted, and the server's certificate is
//                                   checked: add sslrootcert=<file> for an
//                                   authority Node does not already trust
//   sslmode=disable                 never encrypted
//
// Only the last two say who is answering. `prefer` and `require` keep what is
// sent from being read on the way and do not prove whose server it is, so a
// deployment that crosses a network it does not own should use `verify-full`.
//
// Which key exchange a TLS connection uses is settled between this process and
// the server, and the server has the last word. Node 22.20 and newer offer
// X25519MLKEM768 first: a classical exchange and a post-quantum one together,
// so that what is recorded today cannot be read by whoever one day has a
// quantum computer. PostgreSQL does not accept it unless told to
// (`ssl_groups`, as `compose.yaml` sets it). What was agreed is in the line
// the server prints when it starts, as far as this Node reports it: Node 26
// names the exchange, and 22.20 the protocol alone.

/** Checking nothing about the certificate: what `prefer` and `require` mean. */
const UNVERIFIED = { rejectUnauthorized: false } as const;

/** What node-postgres says of a server that was asked for TLS and has none. */
const NO_TLS = "The server does not support SSL connections";

/** The modes libpq defines that node-postgres reads more strictly unless told otherwise. */
const LIBPQ_MODES: readonly string[] = ["require", "verify-ca", "verify-full"];

type Transit =
  | Readonly<{ kind: "encrypted"; protocol: string | undefined; exchange: string | undefined }>
  | Readonly<{ kind: "plain"; why: string }>;

type Handshake = Transit | Readonly<{ kind: "refused" }>;

/**
 * One connection, made and ended, to learn how the server and this process
 * agree to talk. "refused" is the server saying it has no TLS; anything else
 * that goes wrong is the caller's to hear about as it is.
 */
const handshake = async (config: ClientConfig): Promise<Handshake> => {
  const probe = new Client(config);

  try {
    await probe.connect();

    // Not part of node-postgres's documented surface, so nothing is assumed
    // about it: if it is not the socket this expects, less is reported.
    const stream: unknown = (probe as unknown as { connection?: { stream?: unknown } }).connection
      ?.stream;

    return stream instanceof TLSSocket
      ? {
          kind: "encrypted",
          protocol: stream.getProtocol() ?? undefined,
          exchange: (stream.getEphemeralKeyInfo() as Readonly<{ name?: string }> | null)?.name,
        }
      : { kind: "plain", why: "the connection string does not ask for TLS" };
  } catch (cause) {
    if (cause instanceof Error && cause.message === NO_TLS) return { kind: "refused" };
    throw cause;
  } finally {
    await probe.end().catch(() => undefined);
  }
};

// ---- The password, from a file --------------------------------------------------

// A password written in `DATABASE_URL` is the password for as long as the
// process lives, and is wherever the URL is: in the environment of every
// process started from this one, and in whatever made the environment.
// `DATABASE_PASSWORD_FILE` is the other way to give it: the name of a file
// that holds the password and nothing else. The file is read each time a
// connection is opened, so a password that is changed where it is kept (by a
// database that rotates its own, say, with whatever mounts the file keeping
// up) is the one the next connection signs in with, and nothing has to be
// restarted. Connections that are already open stay open: Postgres asks for
// a password once, when a session starts.
//
//   - What the file holds is the password, as it is. The line ending a text
//     editor or `echo` leaves after it is let go (`\n`, `\r\n`) and nothing
//     else is: no other space is taken off and nothing is parsed, because a
//     password may begin with a space or a brace.
//   - It is handed to the driver as a value by itself and never written into
//     a URL. A password a service made up holds characters that end a URL's
//     password early (`@`, `/`, `?`, `#`), and written in, it would be
//     another password, or another host.
//   - It is given one way. A password in the URL as well is refused when the
//     server starts, as is a file that cannot be read or holds nothing: each
//     is a deployment that is not what somebody believes it is.
//   - A file that stops being readable while the server runs fails the
//     connection that needed it, with a line that names the file. Nothing
//     falls back to signing in with no password, or with the last one.
//     Requests that find a connection already open are not touched.
//   - Nothing here writes the password anywhere: not in a log line, and not
//     in what a failure says.
//
// The Rust service reads the same setting, in the same way, and refuses the
// same things in the same words (`src/database.rs`). It cannot read the file
// at the moment a connection is opened, and reads it every few seconds
// instead: that is the one difference, and its file says what follows.

/**
 * The password as the file holds it at this moment. It rejects when there is
 * none to be had, in words that name the file and never what is in it.
 */
type ReadPassword = () => Promise<string>;

/** Where the database's password comes from, or why the server cannot start. */
export type DatabasePassword =
  /** Nothing was said: whatever `DATABASE_URL` holds, as before there was a file. */
  | Readonly<{ kind: "in-the-url" }>
  | Readonly<{ kind: "in-a-file"; read: ReadPassword }>
  /** One line that says what is wrong and what to change. */
  | Readonly<{ kind: "refused"; problem: string }>;

/** What is said of a password given both ways. Its words are the Rust service's too. */
export const PASSWORD_GIVEN_TWICE =
  "DATABASE_PASSWORD_FILE is set, and DATABASE_URL has a password in it as well. The database's password is given one way, so that there is one place to change it. Take it out of DATABASE_URL (postgres://user@host/database), or unset DATABASE_PASSWORD_FILE.";

/** What is said of a password with no database to give it to. Its first sentence is the Rust service's too. */
export const PASSWORD_FOR_NO_DATABASE =
  "DATABASE_PASSWORD_FILE is set and DATABASE_URL is not. A password is for a database, and with no DATABASE_URL this server keeps its data in a Postgres embedded in the process (DATA_DIR): most often the URL is a setting that did not arrive. Set DATABASE_URL, or unset DATABASE_PASSWORD_FILE.";

type PasswordRead =
  Readonly<{ kind: "read"; password: string }> | Readonly<{ kind: "unreadable"; problem: string }>;

/**
 * The most of the file that is a password. The file is read each time a
 * connection is opened, and a setting that names the wrong file (a log, a
 * device that never ends) must not be read whole each time.
 */
export const LONGEST_PASSWORD = 65_536;

/**
 * How the file is named in what is said of it: by its path, where the setting
 * is a path from a root. Anything else is not repeated. A password has been
 * given for the name of its file before now, and what is said here is written
 * to a log.
 */
const named = (path: string): string =>
  isAbsolute(path) ? path : "a path that does not begin at a root, which is not repeated here";

/**
 * Why a file could not be read. Node's own words repeat the path it was
 * given, so for one that is not repeated (`named`) only its code is said.
 */
const whyNot = (path: string, cause: unknown): string =>
  !(cause instanceof Error)
    ? String(cause)
    : isAbsolute(path)
      ? cause.message
      : "code" in cause && typeof cause.code === "string"
        ? cause.code
        : "it could not be opened";

/** Reads on into a buffer until it is full or the file ends. How many bytes it holds then. */
const filled = async (file: FileHandle, into: Buffer, held = 0): Promise<number> => {
  const { bytesRead } = await file.read(into, held, into.length - held, held);

  return bytesRead === 0 || held + bytesRead === into.length
    ? held + bytesRead
    : filled(file, into, held + bytesRead);
};

/** As much of a file as a password could be, and one byte more to tell a longer file by. */
const someOf = async (path: string): Promise<Buffer> => {
  const file = await open(path, "r");
  const into = Buffer.alloc(LONGEST_PASSWORD + 1);

  return filled(file, into)
    .then((held) => into.subarray(0, held))
    .finally(() => file.close());
};

/**
 * What a file holds, as a password. Every way this can fail is said with the
 * file's name (`named`) and the reason, and none of them with a byte of the
 * file.
 */
const passwordIn = (path: string): Promise<PasswordRead> =>
  someOf(path).then(
    (bytes): PasswordRead => {
      if (bytes.length > LONGEST_PASSWORD) {
        return {
          kind: "unreadable",
          problem: `DATABASE_PASSWORD_FILE (${named(path)}) holds more than ${LONGEST_PASSWORD} bytes. It holds the database's password and nothing else, and no password is that long: most often the setting names another file.`,
        };
      }

      // Bytes that are not text are a secret made from the wrong file. Read
      // loosely they would become some other password, and the database
      // would be the one to say so, as a sign-in that failed.
      if (!isUtf8(bytes)) {
        return {
          kind: "unreadable",
          problem: `DATABASE_PASSWORD_FILE (${named(path)}) is not text: what it holds is not valid UTF-8. It holds the database's password and nothing else.`,
        };
      }

      // Only what ends a line, and only at the end. Not `trim()`: a
      // password may begin or end with a space.
      const password = bytes.toString("utf8").replace(/[\r\n]+$/, "");

      return password === ""
        ? {
            kind: "unreadable",
            problem: `DATABASE_PASSWORD_FILE (${named(path)}) is empty. It holds the database's password and nothing else. Empty is most often a secret that has not arrived, and signing in with no password is not what anybody meant by it.`,
          }
        : { kind: "read", password };
    },
    (cause: unknown): PasswordRead => ({
      kind: "unreadable",
      problem: `The database's password could not be read from DATABASE_PASSWORD_FILE (${named(path)}): ${whyNot(path, cause)}`,
    }),
  );

/**
 * Whether a URL holds a password: after the user's name, or as `password=`
 * in its query, which node-postgres reads as one too. It is read the way
 * node-postgres reads it, against a base, so that what that takes for a URL
 * is looked at here as well.
 */
const hasPassword = (url: string): boolean => {
  const read = URL.canParse(url, "postgres://base") ? new URL(url, "postgres://base") : undefined;

  return read !== undefined && (read.password !== "" || read.searchParams.has("password"));
};

/**
 * Where the database's password comes from, as the environment says.
 *
 * The two entry points ask before they open anything, so that a refusal is a
 * line, as a setting that could not be read is, and not an exception with
 * its stack. The file is read once here, to find out at the start what
 * would otherwise be found out by the first request: that it is not there,
 * or holds nothing.
 *
 * `DATABASE_PASSWORD_FILE` set and empty is one nobody set, as for every
 * setting but `DATABASE_URL`.
 */
export const databasePasswordFrom = async (
  environment: NodeJS.ProcessEnv = process.env,
): Promise<DatabasePassword> => {
  const path = environment["DATABASE_PASSWORD_FILE"]?.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

  if (path === undefined || path === "") return { kind: "in-the-url" };

  const url = environment["DATABASE_URL"];

  // A password for the embedded Postgres, which has none: somebody mounted a
  // secret for a database this server was never told about, and started, it
  // would keep its records in a folder inside the container.
  if (url === undefined) return { kind: "refused", problem: PASSWORD_FOR_NO_DATABASE };

  // Not settled by letting one of them win. Whichever did, somebody would
  // change the other one day and wonder why nothing happened.
  if (hasPassword(url)) return { kind: "refused", problem: PASSWORD_GIVEN_TWICE };

  const first = await passwordIn(path);

  return first.kind === "unreadable"
    ? { kind: "refused", problem: first.problem }
    : {
        kind: "in-a-file",
        // Rejecting is how node-postgres is told there is no password to be
        // had: it takes a function that resolves one, and a connection whose
        // function rejects fails with what it rejected with.
        read: async () => {
          const read = await passwordIn(path);

          if (read.kind === "unreadable") throw new Error(read.problem);
          return read.password;
        },
      };
};

/**
 * A config that names its database in a URL, as the same config with every
 * part named by itself, which is the only kind node-postgres asks a function
 * for a password with.
 *
 * Handed a URL, node-postgres takes the password from the URL and from
 * nowhere else: one that has no password is read as having an empty one, and
 * that is put over whatever the config says beside it (seen in pg 8.23, with
 * a server that asks for a password: the function is never called). So the
 * URL is read here, once, by node-postgres itself, and what it made of the
 * URL is what is handed on. A client that is made and never connected is how
 * it is asked: it reads its config when it is made and opens nothing until
 * it is told to. Everything the URL says is carried this way, its `sslmode`
 * and whatever else is in its query, by the one parser there is.
 *
 * `connectionParameters` is not part of node-postgres's documented surface.
 * If a later version keeps what it read somewhere else, this says so and the
 * server does not start, and `test/app.test.ts` fails first. The way that
 * leans on nothing undocumented is the `pg-connection-string` package,
 * which is node-postgres's own parser, named as a dependency of this
 * project.
 */
const inFields = (config: ClientConfig): ClientConfig => {
  const read: unknown = (new Client(config) as unknown as { connectionParameters?: unknown })
    .connectionParameters;

  if (typeof read !== "object" || read === null || !("host" in read) || !("ssl" in read)) {
    throw new Error(
      "This version of node-postgres does not keep what it reads from a URL where src/database.ts looks for it (inFields), so the password in DATABASE_PASSWORD_FILE cannot be handed to it. Put the password in DATABASE_URL and unset DATABASE_PASSWORD_FILE, or read the URL with pg-connection-string there.",
    );
  }
  return { ...(read as ClientConfig) };
};

type Connecting = Readonly<{ config: ClientConfig; transit: Transit }>;

/**
 * How to connect to the database a URL names, and how what is sent will be
 * carried. With `password`, every connection made with what this returns
 * asks it for the password, and so does the one made here to find out how
 * the two will talk: a server that has TLS asks for a password next.
 */
const connecting = async (url: string, password: ReadPassword | undefined): Promise<Connecting> => {
  const mode = /[?&]sslmode=([a-z-]+)/i.exec(url)?.[1]?.toLowerCase();
  /** A config as it is, or with the password read for each connection where there is a file. */
  const given = (config: ClientConfig): ClientConfig =>
    password === undefined ? config : { ...inFields(config), password };

  // Asked for by name, so nothing is tried: a pool connects when it is first
  // used, and with this mode it is left to.
  if (mode === "disable") {
    return {
      config: given({ connectionString: url }),
      transit: { kind: "plain", why: "sslmode=disable" },
    };
  }

  const preferred =
    (mode === undefined || mode === "prefer") &&
    !/[?&](ssl|sslcert|sslkey|sslrootcert)=/i.test(url);

  if (!preferred) {
    const config = given({
      connectionString:
        mode !== undefined && LIBPQ_MODES.includes(mode) && !/[?&]uselibpqcompat=/i.test(url)
          ? `${url}&uselibpqcompat=true`
          : url,
    });
    const made = await handshake(config);

    if (made.kind === "refused") {
      throw new Error(
        `DATABASE_URL asks for an encrypted connection${mode === undefined ? "" : ` (sslmode=${mode})`} and the server does not offer TLS.`,
      );
    }
    return { config, transit: made };
  }

  // node-postgres reads `prefer` as "verify the certificate", and has no mode
  // that falls back, so the mode is taken out and the choice made here.
  const connectionString = url.replace(/([?&])sslmode=prefer(?=&|$)/i, "$1");
  const made = await handshake(given({ connectionString, ssl: UNVERIFIED }));

  return made.kind === "refused"
    ? {
        config: given({ connectionString, ssl: false }),
        transit: { kind: "plain", why: "the server offers no TLS" },
      }
    : { config: given({ connectionString, ssl: UNVERIFIED }), transit: made };
};

/**
 * What a connection fails with when nobody answered it: nothing was listening
 * yet, or nothing let it through yet. Not here, on purpose: a name that does
 * not resolve (ENOTFOUND), which is a URL that is wrong and stays wrong.
 */
const UNANSWERED: readonly string[] = [
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "EAI_AGAIN",
];

/** Between one try and the next, in milliseconds. */
const TRY_EVERY = 500;

/** The code Node gives a failed connection, if this is one. */
const codeOf = (cause: unknown): string | undefined => {
  const code: unknown = cause instanceof Error && "code" in cause ? cause.code : undefined;

  return typeof code === "string" ? code : undefined;
};

/**
 * `attempt`, tried again for as long as nobody answers, and no later than
 * `until`.
 *
 * On a cluster a pod's first connection can be refused for a reason that
 * passes by itself: the database is still starting, or the cluster's network
 * has not yet learned that this new pod is one a policy lets through. A
 * program that gives up at once is started again, and where that means a new
 * pod, as it does for a Job, it means a new address and the same refusal
 * every time. So the waiting is done here, by the process that has the
 * address.
 *
 * Only silence is waited out. A server that answers and says no (a wrong
 * password, a certificate for another name, no TLS where it was asked for)
 * has answered, and that is reported at once.
 */
const reached = <Value>(
  attempt: () => Promise<Value>,
  until: number,
  said = false,
): Promise<Value> =>
  attempt().catch(async (cause: unknown) => {
    const code = codeOf(cause);

    if (code === undefined || !UNANSWERED.includes(code) || Date.now() >= until) throw cause;

    // Once: a line for every try would be sixty of them.
    if (!said) {
      console.error(
        `Nothing answers at DATABASE_URL yet (${code}). Trying for another ${Math.ceil((until - Date.now()) / 1000)} seconds.`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, TRY_EVERY));
    return reached(attempt, until, true);
  });

/** Whether this Node can do a post-quantum key exchange at all: OpenSSL 3.5 is the first that can. */
const canExchangePostQuantum = (): boolean => {
  const [major = 0, minor = 0] = process.versions.openssl.split(".").map(Number);

  return major > 3 || (major === 3 && minor >= 5);
};

/** How a connection is carried, for the line the server prints when it starts. */
const carried = (transit: Transit): string => {
  if (transit.kind === "plain") return `NOT encrypted in transit: ${transit.why}`;

  const protocol = transit.protocol ?? "TLS";

  return transit.exchange === undefined
    ? `encrypted in transit (${protocol})`
    : /MLKEM/i.test(transit.exchange)
      ? `encrypted in transit (${protocol}, ${transit.exchange}: post-quantum)`
      : `encrypted in transit (${protocol}, ${transit.exchange}: not post-quantum, ${
          canExchangePostQuantum()
            ? "because the server did not accept one, see its ssl_groups"
            : `because this Node's OpenSSL ${process.versions.openssl} has none, and Node 22.20 or newer does`
        })`;
};

/**
 * With a connection string, that Postgres. Without one, Postgres embedded in
 * this process (PGlite) with its data in a folder, so a first `npm run dev`
 * needs nothing installed and nothing configured. It is the same SQL either
 * way, which is the point: what runs on a laptop is what runs in production.
 *
 * `wait` is how long, in milliseconds, a Postgres that does not answer is
 * waited for before that is taken for the answer. Left out, there is one try.
 * It is asked of the first connection, the one that finds out how the two
 * will talk, so it does nothing under `sslmode=disable`, which makes none.
 *
 * `password` is where the password comes from when it is not in the URL:
 * asked for each connection that is opened (`databasePasswordFrom`). The
 * embedded Postgres has no password, and is handed none.
 */
export const openDatabase = async (
  options: Readonly<{
    url: string | undefined;
    dataDir: string;
    wait?: number;
    password?: () => Promise<string>;
  }>,
): Promise<Database> => {
  const { url } = options;

  if (url !== undefined && url !== "") {
    const { config, transit } = await reached(
      () => connecting(url, options.password),
      Date.now() + (options.wait ?? 0),
    );
    const pool = new Pool(config);

    // A connection that ends while it sits idle in the pool (the database
    // restarted or failed over, a proxy closed it) is reported here, as an
    // "error" event on the pool. Without a listener Node treats that event as
    // an uncaught exception and the server exits, although no request failed.
    // The pool has already discarded the connection and opens another for the
    // next query, so there is nothing to do about it but say that it happened.
    pool.on("error", (cause) => {
      console.error(`A connection to Postgres ended while it was idle: ${cause.message}`);
    });

    return {
      client: pool,
      // Sent with no values, a script goes to Postgres as one message, and
      // Postgres runs the statements of one message as one transaction.
      run: async (sql) => {
        await pool.query(sql);
      },
      alone: async (work) => {
        const connection = await pool.connect();
        // A connection that ends while it is in use (the database restarted,
        // or somebody ended this session from the other side) fails the
        // statement that was running, and also says so here, as an "error"
        // event. Without a listener Node takes that event for an uncaught
        // exception: the process ends there, with a stack that is the
        // driver's, before the work has been told anything. So it is
        // listened for, and nothing is said of it here: what the statement
        // failed with is what the work ends with, and that is what is said
        // (`inALine`). It is never taken off again. The connection is
        // closed below and not used again, and the event can come after that.
        connection.on("error", () => undefined);

        try {
          return await work({
            client: connection,
            run: async (sql) => {
              await connection.query(sql);
            },
          });
        } finally {
          // Closed, and not handed back for the next query to find: whatever
          // the work left on it goes with the connection. A lock it did not
          // get to let go of is let go by Postgres when the session ends,
          // and so is a transaction a script opened and never ended.
          connection.release(true);
        }
      },
      // Where the password is from is said last, after what programs that
      // read this line look for at its start.
      description: `Postgres at DATABASE_URL, ${carried(transit)}${options.password === undefined ? "" : PASSWORD_FROM_FILE}`,
      close: () => pool.end(),
    };
  }

  // PGlite makes the folder its data goes in, but not the folders above it.
  // The default, ".data/postgres", is two levels deep in a project that has no
  // ".data" yet, so without this the first `npm run dev` of a new project
  // stops here on ENOENT. Only a folder is made: "memory://" keeps nothing, and
  // any other scheme is storage PGlite reaches some other way. "file://" is
  // the one scheme that names a folder.
  const folder = options.dataDir.startsWith("file://")
    ? options.dataDir.slice("file://".length)
    : options.dataDir;

  const inAFolder = folder !== "" && !/^[a-z][a-z0-9+.-]+:\/\//i.test(folder);

  if (inAFolder) await mkdir(folder, { recursive: true });

  const embedded = await PGlite.create(options.dataDir);
  const session: Session = {
    client: embedded,
    run: async (sql) => {
      await embedded.exec(sql);
    },
  };

  return {
    ...session,
    // The embedded Postgres is one session, in this process, and nothing else
    // can open a second: it is the connection of its own already.
    alone: (work) => work(session),
    description: `embedded Postgres in ${options.dataDir}`,
    ...(inAFolder ? { folder } : {}),
    close: () => embedded.close(),
  };
};

/** What the line a server prints when it starts ends with, where the password is read from a file. */
export const PASSWORD_FROM_FILE = ", password read from DATABASE_PASSWORD_FILE";

/**
 * What is said of a `DATABASE_URL` that is there with nothing in it. Its
 * first sentence is the Rust service's too, which refuses the same.
 */
export const EMPTY_DATABASE_URL =
  "DATABASE_URL is set and empty. Left unset, this server keeps its data in a Postgres embedded in the process (DATA_DIR). Set and empty is most often a secret or a variable that did not arrive, and a server that started would keep its data where nobody meant it to. Give it a postgres:// URL, or unset it.";

/**
 * Whether `DATABASE_URL` is there with nothing in it. The two entry points
 * ask before they open anything, so that it is said in a line, as a setting
 * that could not be read is, and not as an exception with its stack.
 */
export const databaseUrlIsEmpty = (environment: NodeJS.ProcessEnv = process.env): boolean =>
  // A space, a tab and the two that end a line, which are what a file leaves
  // around a value, and what the Rust service takes off. Not `trim()`: that
  // also takes a no-break space and a byte-order mark, and a URL made of one
  // of those is a URL that does not work, to be said by what tries it.
  environment["DATABASE_URL"]?.replace(/[ \t\r\n]+/g, "") === "";

/**
 * The database this process was configured for: `DATABASE_URL`, or an
 * embedded one in `DATA_DIR`.
 *
 * A `DATABASE_URL` that is there and empty is neither, and is refused. Every
 * other setting that is empty is taken for one nobody set; this one decides
 * where the records go. Empty is what a secret that was not found, or a
 * `${DATABASE_URL}` in a compose file on a machine that has none, hands a
 * container, and taken for unset it would start a server that answers every
 * request and keeps its records in a folder inside the container: gone with
 * it, and never in the database everybody believes they are in.
 *
 * `DATABASE_WAIT_SECONDS` is how long one that does not answer is waited for.
 * Where it is not set, which is everywhere but `deploy/kubernetes`, there is
 * one try: on your own machine a database that is not there is a mistake, and
 * the sooner it is said the better.
 *
 * `DATABASE_PASSWORD_FILE` is a file the password is read from, each time a
 * connection is opened, in place of one written in the URL: see "The
 * password, from a file", above.
 */
export const openConfiguredDatabase = async (
  environment: NodeJS.ProcessEnv = process.env,
): Promise<Database> => {
  const url = environment["DATABASE_URL"];

  // Thrown, as a migrations directory that is not there is: nothing can be
  // done about it from in here. The entry points have asked already
  // (`databaseUrlIsEmpty`); this is for whatever opens a database without.
  if (databaseUrlIsEmpty(environment)) throw new Error(EMPTY_DATABASE_URL);

  const password = await databasePasswordFrom(environment);

  // Thrown for the same reason, and asked by the entry points first.
  if (password.kind === "refused") throw new Error(password.problem);

  return openDatabase({
    url,
    dataDir: environment["DATA_DIR"] ?? ".data/postgres",
    wait: Math.max(0, Number(environment["DATABASE_WAIT_SECONDS"] ?? 0) * 1000) || 0,
    ...(password.kind === "in-a-file" ? { password: password.read } : {}),
  });
};

// ---- Migrations ---------------------------------------------------------------

// `formation sync` writes a numbered SQL file into `migrations/` whenever a
// schema change changes a table. Those files are yours: read them, correct
// them, commit them, write more of your own beside them. What follows applies
// the ones a database has not seen.
//
// Two rules for a file you write or edit:
//
// - Its name is four digits, an underscore, then lower-case letters, digits
//   and underscores, and it ends in `.sql`: `0007_add_index.sql`. Files run in
//   the order of their names. A `.sql` file named any other way is never run,
//   and is reported as `misnamed` rather than passed over in silence.
// - It must not hold its own BEGIN, COMMIT or ROLLBACK, nor a statement that
//   cannot run inside a transaction (CREATE INDEX CONCURRENTLY, VACUUM, CREATE
//   DATABASE). A file is sent as one script together with the line that
//   records it, and Postgres runs such a script as one transaction: that is
//   all that makes a failed migration leave no trace. A COMMIT in the file
//   ends that transaction early. What came before it then stays when a later
//   statement fails, the file is left half applied and unrecorded, and it can
//   never be run again, because its own first statements now fail. A BEGIN
//   with no COMMIT leaves a transaction open on the connection when the script
//   ends, so nothing in the file is committed at all. A statement that refuses
//   to run inside a transaction fails the whole file. Run one of those by
//   hand, against the database, outside this runner.

const MIGRATION = /^\d{4}_[a-z0-9_]+\.sql$/;

/** The table that records which migrations a database has had. */
const LEDGER = "formation_migrations";

type MigrationFiles = Readonly<{
  /** The migrations, in the order they run. */
  migrations: readonly string[];
  /** Files that end in `.sql` and are not named like a migration. */
  misnamed: readonly string[];
}>;

/**
 * What a migrations directory holds. One that cannot be read is an error, never
 * an empty list. "Nothing to migrate" from the wrong working directory, or from
 * an image built without the folder, reads as success, and a server started
 * the same way would then listen in front of a database with no tables. A
 * project with no migrations yet still has the directory: `formation sync`
 * keeps its snapshot there.
 */
const migrationsIn = async (directory: string): Promise<MigrationFiles> => {
  const names = await readdir(directory).catch((cause: unknown) => {
    throw new Error(
      `Cannot read the migrations directory ${resolve(directory)} (${cause instanceof Error ? cause.message : String(cause)}). Run this from the project's root.`,
      { cause },
    );
  });

  return {
    migrations: names.filter((name) => MIGRATION.test(name)).sort(),
    // Anything else that ends in `.sql`, in any case, was meant to be run: a
    // hyphen, a capital letter or a missing digit is how one gets written by
    // hand. Other files (the snapshot, a note) are nobody's mistake.
    misnamed: names.filter((name) => /\.sql$/i.test(name) && !MIGRATION.test(name)).sort(),
  };
};

/**
 * What to say about files that will never be applied, one line per element;
 * nothing when there are none. For the two entry points to print, so that a
 * migration written by hand under the wrong name is not found out from a
 * missing column.
 */
export const misnamedNotice = (misnamed: readonly string[]): readonly string[] =>
  misnamed.length === 0
    ? []
    : [
        `Not applied, and never will be under ${misnamed.length === 1 ? "this name" : "these names"}: ${misnamed.join(", ")}`,
        "A migration is named like 0007_add_index.sql: four digits, an underscore, then a to z, 0 to 9 and underscores. Rename it, or move it out of the migrations directory if it is not one.",
      ];

/**
 * What to say about migrations a database has had and the directory does not
 * hold, one line per element; nothing when there are none. For the two entry
 * points to print. It is said and not refused: this is what a version sees
 * when it is deployed again over a database a later version migrated, which
 * is done when the later one is wrong, and a server that would not start
 * then would turn a step back into an outage.
 */
export const unknownNotice = (unknown: readonly string[]): readonly string[] =>
  unknown.length === 0
    ? []
    : [
        `This database has had ${unknown.length === 1 ? "a migration" : `${unknown.length} migrations`} that the migrations directory does not hold: ${unknown.join(", ")}`,
        "That is what a version older than the database sees, and what a deleted file leaves. Nothing is undone: this version runs on the tables as they are now.",
      ];

type Applied = Readonly<{
  /** Whether the ledger is there. */
  ledger: boolean;
  /** Whether there is any table besides the ledger. */
  occupied: boolean;
  /** The migrations the ledger lists. */
  names: readonly string[];
}>;

/** What a database says about its own past. */
const appliedTo = async (database: Session): Promise<Applied> => {
  // `current_schema()` is where a migration's `create table` puts a table:
  // `public`, unless the connection says otherwise.
  const found = await database.client.query(
    `select to_regclass($1::text) is not null as "ledger",
            exists (
              select 1 from pg_catalog.pg_tables
              where schemaname = current_schema() and tablename <> $2::text
            ) as "occupied"`,
    [`"${LEDGER}"`, LEDGER],
  );
  const row = found.rows[0] as Readonly<{ ledger: unknown; occupied: unknown }> | undefined;
  const ledger = row?.ledger === true;

  return {
    ledger,
    occupied: row?.occupied === true,
    names: ledger
      ? (await database.client.query(`select "name" from "${LEDGER}" order by "name"`)).rows.map(
          (entry) => (entry as Readonly<{ name: string }>).name,
        )
      : [],
  };
};

export type MigrationStatus = Readonly<{
  /**
   * True for a database with nothing in it: no ledger, and no table of any
   * other kind. No ledger alone does not make one new. A database restored
   * without its ledger, or set up by hand, holds data and no record of what
   * was applied to it, and the server sets up a fresh database without being
   * asked. Taken for fresh, that one would have every migration run on it,
   * drops included, by a restart.
   */
  fresh: boolean;
  /** The migrations it has not had, in the order they would run. */
  pending: readonly string[];
  /**
   * The migrations it has had that the directory does not hold: a later
   * version of the project applied them, or their files are gone. They are
   * not undone and stop nothing. See `unknownNotice`.
   */
  unknown: readonly string[];
  /** Files in the directory that end in `.sql` and will never be applied, because of their names. */
  misnamed: readonly string[];
}>;

type Survey = Readonly<{
  files: MigrationFiles;
  applied: Applied;
  pending: readonly string[];
  unknown: readonly string[];
}>;

/** The directory first: one that is not there is found out before the database is asked anything. */
const survey = async (database: Session, directory: string): Promise<Survey> => {
  const files = await migrationsIn(directory);
  const applied = await appliedTo(database);

  return {
    files,
    applied,
    pending: files.migrations.filter((name) => !applied.names.includes(name)),
    unknown: applied.names.filter((name) => !files.migrations.includes(name)),
  };
};

export const migrationStatus = async (
  database: Database,
  directory: string,
): Promise<MigrationStatus> => {
  const { files, applied, pending, unknown } = await survey(database, directory);

  return {
    fresh: !applied.ledger && !applied.occupied,
    pending,
    unknown,
    misnamed: files.misnamed,
  };
};

// ---- One migrator at a time ---------------------------------------------------
//
// Two migrators started together (two replicas coming up over a new database,
// a deploy step run twice) would each ask what the database has had, each
// hear "nothing", and each start on the first file. One of them then fails
// on whatever the other has just made: `duplicate key value violates unique
// constraint "pg_type_typname_nsp_index"`, for the ledger's own table.
//
// So a run takes a lock first, and asks only once it holds it. The second
// runner waits there, and when the first is done it asks, hears that
// everything has been applied, and says there is nothing to migrate.
//
// The lock is one of Postgres's advisory locks: a number that means what the
// programs taking it agree it means, and nothing to the database. It is held
// by the session and not by a transaction, because a run is not one
// transaction: each file is its own, so that the files before one that fails
// stay applied. A lock a transaction held would be let go after the first
// file. Held by the session, it is taken and let go on the same connection,
// which is why a run has one to itself (`alone`), and Postgres lets it go
// when that connection ends, however it ends. A migrator that is killed
// leaves nothing locked behind it once the statement it was in the middle of
// has ended: Postgres finishes that, or gives it up, before it looks for a
// client that is gone.
//
// Two things follow from that:
//
// - The lock is on the database, whichever schema the tables are in. Two
//   projects that share one database take turns migrating, and neither can
//   tell.
// - A pooler that gives each transaction a different connection (PgBouncer in
//   transaction mode) does not break the lock, it strands it. The lock is
//   taken on one of the pooler's connections to Postgres and stays there, and
//   the statement that lets it go is as likely sent down another, where
//   Postgres answers that there is nothing to let go. Every later migration
//   then waits, until the pooler closes that connection. A run reads the
//   answer, and fails when it is that one (`LOCK_NOT_LET_GO`): what it
//   applied stays applied, and whoever ran it is told while they are still
//   looking, and not by the next run waiting for good. Migrate through a
//   connection that goes to Postgres itself.
//
//   Not every such mistake can be seen this way. Two runs that a pooler
//   happens to put on one of its connections are one session to Postgres,
//   which lets a session take a lock it already holds: both are told they
//   hold it, both migrate at once, and both are answered that they let it
//   go.

/**
 * The number that means "a formation migration run": the first eight bytes of
 * the SHA-256 of `formation_migrations`, the ledger's name, read as a signed
 * whole number, most significant byte first. Worked out and not picked, so
 * that it is no number anybody else would pick: an advisory lock is shared by
 * everything that connects to the database.
 *
 * It is written the same in the Rust service's `src/database.rs`. A project
 * of each kind pointed at one database must wait for each other, so change
 * neither without the other.
 */
const MIGRATION_LOCK = "2930680223598019378";

/**
 * Whether what a statement failed with is Postgres ending the session it was
 * said on: the database shutting down, or somebody ending that session from
 * the other side (`pg_terminate_backend`). `FATAL` is Postgres's own word
 * for it, on the error it sends last.
 *
 * Whatever the session was in the middle of was undone with it, and the lock
 * it held was let go.
 */
const sessionEnded = (cause: Error): boolean =>
  ["FATAL", "PANIC"].includes(String((cause as Readonly<{ severity?: unknown }>).severity));

/** What an entry point says of it. */
export const SESSION_ENDED =
  "Postgres ended the session this was running on. Whatever it was in the middle of was not kept, and nothing is left locked. Run it again.";

/**
 * Whether what a statement failed with is Postgres stopping that statement
 * and leaving the session as it was: it had waited for a lock for longer than
 * `lock_timeout` allows (`55P03`), or run for longer than `statement_timeout`
 * allows, or somebody cancelled it (`57014` for both). Which of them is in
 * what Postgres said, which is said after the line.
 */
const statementStopped = (cause: Error): boolean =>
  ["55P03", "57014"].includes(String((cause as Readonly<{ code?: unknown }>).code));

/** What an entry point says of it. */
export const STATEMENT_STOPPED =
  "Postgres stopped a statement of this run before it was done: it had waited for a lock for longer than lock_timeout allows, or run for longer than statement_timeout allows, or was cancelled. A migration that was not yet done is not kept, and nothing is left locked. Run it again, with more time if it was a limit that stopped it.";

/** What Node says of a connection that went from under whoever was using it. */
const CUT = ["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNABORTED"];

/**
 * Whether what a statement failed with is the connection to Postgres going,
 * with nothing said by Postgres: a network that dropped it, a proxy that
 * closed it, a database host that went down. The driver's words for it, or
 * Node's code for what happened to the socket.
 */
const connectionLost = (cause: Error): boolean =>
  CUT.includes(String((cause as Readonly<{ code?: unknown }>).code)) ||
  /^Connection terminated|is not queryable$/.test(cause.message);

/** What an entry point says of it. */
export const CONNECTION_LOST =
  "The connection to Postgres was lost while this was running. A migration that was under way may or may not have been applied: Postgres goes on with what it had already been given, and holds the lock on migrations until it is done. Run it again, which waits for that and says which: what has been applied is not applied twice.";

/** What marks the failure of a run whose lock was not let go. */
const NOT_LET_GO = "LOCK_NOT_LET_GO";

/**
 * What an entry point says, in one line, of a run that was stopped by
 * something other than what it was running: Postgres ending its session or
 * stopping its statement, the connection going, or the lock not being let
 * go. And of a migration that failed, which says which file it was and what
 * Postgres said of it (`migrationFailed`). `undefined` for anything else,
 * which is thrown as it is.
 *
 * The two entry points ask, so as to say these as the Rust service says them.
 * Nothing in this program went wrong, and there is no stack in them worth
 * reading. The exit is not zero all the same.
 */
export const inALine = (cause: unknown): string | undefined =>
  !(cause instanceof Error)
    ? undefined
    : [NOT_LET_GO, MIGRATION_FAILED].includes(String((cause as Readonly<{ code?: unknown }>).code))
      ? cause.message
      : sessionEnded(cause)
        ? `${SESSION_ENDED} (${cause.message})`
        : statementStopped(cause)
          ? `${STATEMENT_STOPPED} (${cause.message})`
          : connectionLost(cause)
            ? `${CONNECTION_LOST} (${cause.message})`
            : undefined;

/**
 * Takes the lock if nobody holds it, and says whether it did. Asked first, so
 * that a run that has to wait can say that it is waiting.
 */
export const TRY_LOCK_MIGRATIONS = `select pg_try_advisory_lock(${MIGRATION_LOCK}) as "held"`;

/** Waits for whoever is migrating this database, then holds it against the next. */
export const LOCK_MIGRATIONS = `select pg_advisory_lock(${MIGRATION_LOCK})`;

/** Lets the next migrator in, and says whether this session held anything to let go. */
export const UNLOCK_MIGRATIONS = `select pg_advisory_unlock(${MIGRATION_LOCK}) as "let_go"`;

/** What a run says when it finds another migrating, and has to wait for it. */
export const WAITING_TO_MIGRATE =
  "Another migration of this database is running. Waiting for it to finish.";

/** And again, every so often, for as long as it waits. */
export const STILL_WAITING_TO_MIGRATE =
  "Still waiting for the other migration of this database to finish.";

/**
 * What a run says when Postgres answers that this session never held the
 * lock it is letting go, and what it fails with. Its words are the Rust
 * service's too.
 */
export const LOCK_NOT_LET_GO =
  "The lock on this database's migrations was not let go: Postgres says this connection never held it. What this run applied stays applied, and the run has failed all the same: the lock is still held, on another session, and the next migration of this database will wait for it. That is what a pooler does that gives each transaction a different connection (PgBouncer in transaction mode): the lock was taken on one of its connections and let go on another. Migrations need one session from start to finish: a connection that goes to Postgres itself, or a pooler in session mode. The lock goes when the pooler closes the connection it was taken on, or when the session that holds it is ended (pg_terminate_backend).";

/**
 * The failure of a run that did its work and whose lock was not let go: what
 * it applied, which stays applied, and the sentence above.
 */
const notLetGo = (applied: readonly string[]): Error =>
  Object.assign(
    new Error(
      applied.length === 0 ? LOCK_NOT_LET_GO : `Applied ${applied.join(", ")}.\n${LOCK_NOT_LET_GO}`,
    ),
    { code: NOT_LET_GO },
  );

/** How often a run that is waiting says that it still is. */
const SAID_AGAIN_EVERY = 30_000;

/**
 * Where a run says what it is waiting for, and what it did besides its
 * migrations (the extension that records statements, below): a line at a
 * time.
 */
export type Told = (line: string) => void;

const warned: Told = (line) => console.warn(line);

/**
 * Holds the lock for as long as `work` takes, on a connection of the run's
 * own, and lets it go however `work` ends.
 *
 * A run whose lock was not let go has failed, whatever it did. A lock that
 * is still held stops every migration after this one, and the run that left
 * it is the only one that can know. Ending well with a line about it is a
 * line nobody reads, in the output of a deploy that passed. So the run
 * fails, and says what it applied, which stays applied: `named` picks those
 * out of what the work did. A run that had already failed ends with its own
 * failure, and the lock is said beside it.
 *
 * Where another run holds it, this says so and waits, and says so again
 * every half minute. It waits for as long as that takes and no limit is set
 * here: a migration takes as long as its tables are large, and what runs this
 * has a limit of its own to give it (a Job's `activeDeadlineSeconds`, a
 * deploy step's timeout), which knows what is too long for this database.
 */
const underLock = <Value>(
  database: Database,
  told: Told,
  named: (done: Value) => readonly string[],
  work: (session: Session) => Promise<Value>,
): Promise<Value> =>
  database.alone(async (session) => {
    const tried = await session.client.query(TRY_LOCK_MIGRATIONS);

    if ((tried.rows[0] as Readonly<{ held: unknown }> | undefined)?.held !== true) {
      told(WAITING_TO_MIGRATE);

      const reminding = setInterval(() => told(STILL_WAITING_TO_MIGRATE), SAID_AGAIN_EVERY);

      try {
        await session.client.query(LOCK_MIGRATIONS);
      } finally {
        clearInterval(reminding);
      }
    }

    const ended = await work(session).then(
      (done) => ({ kind: "done" as const, done }),
      (cause: unknown) => ({ kind: "failed" as const, cause }),
    );
    // Let go by name, for the embedded Postgres, whose one session goes on
    // after this. A failure to is not worth hiding a migration's own
    // failure behind: on a server the connection is closed next, and
    // Postgres lets go of the lock with it.
    const answered = await session.client.query(UNLOCK_MIGRATIONS).catch(() => undefined);
    // Its answer is read. False is Postgres saying that the lock was not
    // this connection's to let go, which happens one way: something
    // between here and Postgres sent the two statements down different
    // connections. Nothing here can undo that. A statement that could not
    // be sent at all is not that: the connection it could not be sent on
    // is gone or about to be, and the lock with it.
    const held = (answered?.rows[0] as Readonly<{ let_go: unknown }> | undefined)?.let_go === false;

    switch (ended.kind) {
      case "done":
        if (held) throw notLetGo(named(ended.done));
        return ended.done;
      case "failed":
        if (held) told(LOCK_NOT_LET_GO);
        throw ended.cause;
    }
  });

/** Which line of a text what follows `before` is on, counted from 1. */
const lineAt = (before: string): number => before.split("\n").length;

/** What marks a migration that Postgres refused. */
const MIGRATION_FAILED = "MIGRATION_FAILED";

/** What Postgres says of a statement it refused, besides the sentence itself. */
type Refusal = Error & Readonly<{ detail?: unknown; hint?: unknown; position?: unknown }>;

/**
 * The failure of a migration, as whoever ran it needs it: which file, what
 * Postgres said, the line of the file where Postgres says where, and what the
 * run had already done. The driver's own error names no file, and its stack is
 * the driver's and this module's.
 *
 * It says where for what it finds before it runs a statement: a word out of
 * place, a function or a type nobody has. For what it finds as one runs (a
 * table that is there already, a column to drop that is not, a null in a column
 * that takes none, a row that breaks a check) it does not, and then no line is
 * given.
 *
 * `before` is how much of the script was put in front of the file, which
 * Postgres counts too when it says where. It counts characters, where a string
 * here counts some of them as two, so the file is counted by characters too.
 */
const migrationFailed = (
  name: string,
  sql: string,
  before: number,
  done: readonly string[],
  cause: Refusal,
): Error => {
  const at = Number(cause.position ?? 0) - before;
  const characters = Array.from(sql);
  const line =
    at > 0 && at <= characters.length
      ? `, line ${lineAt(characters.slice(0, at - 1).join(""))}`
      : "";
  const further = [cause.detail, cause.hint].filter(
    (said): said is string => typeof said === "string" && said !== "",
  );

  return Object.assign(
    new Error(
      [
        `${name} failed${line}: ${cause.message}`,
        ...further,
        `Nothing of that file was kept. Correct it, and it is run again from its first statement.${done.length === 0 ? "" : ` Applied before it: ${done.join(", ")}.`}`,
      ].join("\n"),
      { cause },
    ),
    { code: MIGRATION_FAILED },
  );
};

/** A migration, with what its file held when it was read. */
export type MigrationText = Readonly<{ name: string; sql: string }>;

/**
 * What a database has not had, oldest first, read once. What is asked of these
 * texts is asked of what is then applied: a file read a second time to be
 * applied may have been saved, and one listed a second time may be new.
 */
const unapplied = (
  directory: string,
  migrations: readonly string[],
  applied: Applied,
): Promise<readonly MigrationText[]> =>
  Promise.all(
    migrations
      .filter((name) => !applied.names.includes(name))
      .map(async (name) => ({ name, sql: await readFile(join(directory, name), "utf8") })),
  );

/** Applies these, in the order they are in, on a session that holds the lock. */
const applying = (
  session: Session,
  migrations: readonly MigrationText[],
  applied: Applied,
): Promise<readonly string[]> =>
  // One at a time, in order: each may depend on the one before it.
  migrations.reduce<Promise<readonly string[]>>(async (previous, { name, sql }, index) => {
    const done = await previous;
    // The ledger is made by the first migration that has something to
    // record in it, inside that migration's transaction, and not before.
    // Made ahead of time, it outlives a first migration that fails, and a
    // database with a ledger and nothing else is one the server takes for
    // behind and refuses to set up. With nothing to apply, none is made at
    // all.
    const ledger =
      index === 0 && !applied.ledger
        ? `create table "${LEDGER}" ("name" text primary key, "applied_at" timestamptz not null default now());\n`
        : "";

    // The line break and the semicolon end whatever the file ends with: a
    // last statement with no semicolon of its own, or a `--` comment with
    // no line break after it. Where the file did end its last statement,
    // the extra semicolon is an empty statement, which Postgres accepts.
    // `name` matched MIGRATION above, so it is safe to write into the
    // script.
    await session
      .run(`${ledger}${sql}\n;\ninsert into "${LEDGER}" ("name") values ('${name}');`)
      .catch((cause: unknown) => {
        // What stopped the run and not the file is left as it is: see `inALine`.
        throw refusedThere(cause) && !statementStopped(cause)
          ? migrationFailed(name, sql, ledger.length, done, cause)
          : cause;
      });
    return [...done, name];
  }, Promise.resolve([]));

// ---- What the database records of what is done in it (pgAudit) -----------------
//
// On AWS the database loads pgAudit, which writes down the statements that
// change its shape and its roles (deploy/terraform/aws/database.tf). The
// library is loaded by the server; the extension is made in the database,
// once, by somebody who may. pgAudit's own README says what it adds: "The
// extension installs event triggers which add additional auditing for DDL",
// and without it DDL statements are recorded but do "not have information
// about the object type and name". Every other statement is recorded by the
// library whether or not the extension is there.
//
// A migration run is what connects as the database's owner, so it makes the
// extension, before the migrations, on every run, and only where that can
// succeed: where the server has the extension's files and has loaded the
// library. Everywhere else (the Postgres in compose, in CI, on a laptop, the
// one embedded in this process) it asks and does nothing.
//
// On every run, and not as a migration, for two reasons. A migration that did
// nothing once is recorded as done and never run again, so one run before the
// library was loaded would leave the database without the extension for good.
// And a database that was there before the library was added to it does not
// load it until it is rebooted (the README says how), which is a time nobody
// can choose for this project: whichever run comes first after it makes the
// extension. It is inside the lock, so two runs at once do not both try.

/** Which extension, by its name in `pg_available_extensions` and in `shared_preload_libraries`. */
const AUDIT = "pgaudit";

/**
 * What the database has of pgAudit, in one row: whether its files are there,
 * whether the library is loaded, and whether the extension has been made.
 *
 * `shared_preload_libraries` is read through `pg_settings`, which leaves out
 * the row for a user who may not see the setting, and not with
 * `current_setting`, which fails for one: a user who cannot tell is answered
 * "not loaded", and nothing is tried. Its items may be quoted and spaced.
 */
export const AUDIT_ASKED = `select
  exists (select 1 from pg_catalog.pg_available_extensions where name = '${AUDIT}') as "available",
  coalesce((
    select '${AUDIT}' = any (string_to_array(replace(replace(setting, ' ', ''), '"', ''), ','))
    from pg_catalog.pg_settings where name = 'shared_preload_libraries'
  ), false) as "loaded",
  exists (select 1 from pg_catalog.pg_extension where extname = '${AUDIT}') as "made"`;

/** Makes it. `if not exists`, for a database somebody gave it by hand between the asking and this. */
export const MAKE_AUDIT = `create extension if not exists ${AUDIT}`;

/** What became of the extension, on one run. */
export type AuditExtension =
  /** Its files are not on this server: any Postgres but one that ships pgAudit. */
  | Readonly<{ kind: "absent" }>
  /** Its files are there and the library is not loaded: RDS before its reboot. */
  | Readonly<{ kind: "not-loaded" }>
  /** It had been made already: every run but the first. */
  | Readonly<{ kind: "there" }>
  | Readonly<{ kind: "made" }>
  /** It could be, and the database would not: `why` is what it said. */
  | Readonly<{ kind: "refused"; why: string }>;

/**
 * Whether what a statement failed with is the database's answer to that
 * statement, with the session left as it was. Postgres puts a severity on
 * every error it sends, which a connection that broke does not have, and
 * `FATAL` is the one it sends last on a session it is ending.
 */
const refusedThere = (cause: unknown): cause is Error =>
  cause instanceof Error &&
  typeof (cause as Readonly<{ severity?: unknown }>).severity === "string" &&
  !sessionEnded(cause);

/**
 * Makes the extension where that can succeed, and says what became of it.
 *
 * Whatever the database refuses it with is said, and the run goes on. What
 * pgAudit records of a session is recorded by the library, which is loaded
 * whether or not the extension is made, and what is lost without the
 * extension is the kind and name of what a change of the database's shape
 * changed. A run that stopped there would stop every migration of a database
 * for the sake of a record of them, and a deploy that cannot migrate is the
 * worse of the two.
 *
 * Whatever, and not only the want of a right, which is the one refusal AWS's
 * page gives a reason to expect. pgAudit's own README says that the extension
 * "must be called before `pgaudit.log` is set", and that made again after a
 * drop with it set "an error will be raised", and it is set here by the
 * parameter group before any run. pgAudit 18's source has no check that
 * refuses the first making for it, and its own tests make the extension with
 * the setting at `all`. No RDS has been asked. So the answer is not counted
 * on: the statement is its own transaction, a refusal leaves the session as
 * it was, and a person reads what the database said in the line.
 *
 * Only a session that is gone is the run's failure, as it is of any
 * statement: the migrations after it have nothing to run on.
 */
export const auditExtension = async (session: Session): Promise<AuditExtension> => {
  const found = (await session.client.query(AUDIT_ASKED)).rows[0] as
    Readonly<{ available: unknown; loaded: unknown; made: unknown }> | undefined;

  if (found?.made === true) return { kind: "there" };
  if (found?.available !== true) return { kind: "absent" };
  if (found.loaded !== true) return { kind: "not-loaded" };

  return session.client.query(MAKE_AUDIT).then(
    (): AuditExtension => ({ kind: "made" }),
    (cause: unknown): AuditExtension => {
      if (!refusedThere(cause)) throw cause;
      return { kind: "refused", why: cause.message };
    },
  );
};

/**
 * What a run says of it, one line per element: nothing where there is nothing
 * a person could do, which is everywhere but a server that has pgAudit. Its
 * words are the Rust service's too.
 */
export const auditNotice = (audit: AuditExtension): readonly string[] => {
  switch (audit.kind) {
    case "absent":
    case "there":
      return [];
    case "not-loaded":
      return [AUDIT_NOT_LOADED];
    case "made":
      return [AUDIT_MADE];
    case "refused":
      return [`${AUDIT_REFUSED} (${audit.why})`];
  }
};

export const AUDIT_NOT_LOADED =
  "pgAudit is on this server and not loaded, so no statement is recorded yet. The library is loaded when the database starts: on RDS, reboot it once its parameter group says so (the README has the line), and the next migration run makes the extension.";

export const AUDIT_MADE =
  "Made the pgaudit extension: changes to this database's shape are recorded from now on with the kind and name of what they changed.";

export const AUDIT_REFUSED =
  "The pgaudit extension could not be made: the database refused it. Statements are still recorded as pgaudit.log says, and changes to the database's shape without the kind and name of what they changed. The migrations go on. Make it by hand, as a user who may (on RDS, the database's owner): create extension pgaudit;";

/**
 * Applies every migration the database has not had, oldest first, and resolves
 * the names of the ones it applied. It does not ask whether the database is
 * fresh: whoever calls this has decided to migrate it.
 *
 * One run at a time: see above. Where another is migrating, this says so
 * through `told`, waits for it, and then applies whatever that one left,
 * which is most often nothing. Before them it makes the extension that
 * records statements, where it can, and says so through `told` too.
 *
 * Each file runs together with the line that records it, as one transaction.
 * So a migration that fails part-way leaves no trace, is not recorded, and
 * runs again from its first statement once it has been fixed.
 */
export const migrate = async (
  database: Database,
  directory: string,
  told: Told = warned,
): Promise<readonly string[]> => {
  // The directory first, and before the lock: one that is not there is found
  // out with nothing asked of the database, and nobody kept waiting.
  const files = await migrationsIn(directory);

  return underLock(
    database,
    told,
    (applied) => applied,
    async (session) => {
      // The extension that records statements first, so that the
      // migrations after it are recorded with it ("What the database
      // records", above). Only here, and not in `setUp`: the server sets up
      // a database it found empty, and on AWS the migration Job is what
      // runs, every deploy.
      auditNotice(await auditExtension(session)).forEach((line) => told(line));

      // Asked inside the lock. Asked before it, the answer is what the
      // database had had before whoever held the lock was done.
      const applied = await appliedTo(session);

      return applying(session, await unapplied(directory, files.migrations, applied), applied);
    },
  );
};

/** What `npm run dev` starts the server with, in package.json, and nothing else does. */
export const MIGRATE_EMBEDDED = "--migrate-embedded";

/**
 * Whether this start may migrate a database that already holds something: it
 * was asked to by name, and the database is the one embedded in the process.
 *
 * Both, because either alone is a deployment one mistake away from a changed
 * database. `npm run dev` with a `DATABASE_URL` in the shell is pointed at a
 * database somebody else may be using, and `npm start` with none is a server
 * nobody is watching. A `DATABASE_URL` that is there and empty is one that is
 * there: it is refused before this is asked (`databaseUrlIsEmpty`).
 */
export const migratesEmbedded = (
  args: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
): boolean => args.includes(MIGRATE_EMBEDDED) && environment["DATABASE_URL"] === undefined;

/**
 * What is said before the embedded database is migrated: which files, by name.
 * One of them may drop a column, and nobody typed a command to have it done.
 * Before and not only after, because what is said after is not reached where a
 * later file fails, and the ones before that one have been applied by then.
 */
export const applyingNotice = (pending: readonly string[]): readonly string[] =>
  pending.length === 0
    ? []
    : [`Applying ${pending.join(", ")} from migrations/ to the embedded database.`];

/** A migration that deletes data, with what it says it deletes, or where it does. */
export type Destroying = Readonly<{
  name: string;
  what: readonly string[];
  /** Whether it lists the statements that make a rename of what it writes as a drop and an add. */
  rename: boolean;
}>;

/**
 * How `formation sync` writes, at the top of a migration that deletes data,
 * that it does. One written by hand is held to by the same words, in capitals
 * or not, with what goes on their line or under it. For a statement that the
 * reading below does not see, they are the one way to say so.
 */
const DESTROYS = /^[ \t]*--[ \t]*DESTROYS DATA\b:?(.*(?:\r?\n|$)(?:--   .*(?:\r?\n|$))*)/im;

/** What it covers, blank or as one word, with every line break left where it is. */
const blank = (text: string): string => text.replace(/[^\n]/g, " ");
const word = (text: string): string => ` ${text.slice(1, -1).replace(/[^\n]/g, "_")} `;

/** A letter as Postgres has it in a name: everything that is not ASCII is one. */
const LETTER = String.raw`A-Za-z_\u0080-\uffff`;

/** A comment between its two marks, which may hold what is given besides. */
const comment = (besides: string): string => String.raw`/\*(?:[^*/]|\*(?!/)|/(?!\*)${besides})*\*/`;

/**
 * What is in a migration and is no word of its statements: a comment, a `$$`
 * body, a string, a quoted name. Each ends where Postgres ends it. One that
 * went on for longer here would hide the statement after it.
 */
const COVERED = new RegExp(
  [
    // A carriage return ends one of these as a line feed does.
    String.raw`--[^\r\n]*`,
    // Postgres lets one of these hold another. This looks three deep.
    comment(`|${comment(`|${comment("")}`)}`),
    // Not where the first `$` is part of a name, which may have one in it.
    String.raw`(?<![${LETTER}\d$])\$(?<tag>(?:[${LETTER}][${LETTER}\d]*)?)\$[\s\S]*?\$\k<tag>\$`,
    String.raw`\b[eE]'(?:[^'\\]|\\[\s\S])*'`,
    `'[^']*(?:''[^']*)*'`,
    `"[^"]*(?:""[^"]*)*"`,
  ].join("|"),
  "g",
);

/**
 * A migration with nothing in it but its statements: each comment is spaces,
 * and each string, quoted name and `$$` body is a word that means nothing. As
 * long as it was, so a place in one is the same place in the other.
 */
const statementsOf = (sql: string): string =>
  sql.replace(COVERED, (part) =>
    part.startsWith("--") || part.startsWith("/*") ? blank(part) : word(part),
  );

/**
 * What deletes rows, or a table with its rows, wherever it is in a migration's
 * statements. A type and a collation are here for the columns that are of
 * them, which go with one that is dropped with `cascade`.
 */
const DELETES =
  /\bdrop\s+(?:foreign\s+)?(?:table|schema|owned)\b|\bdrop\s+(?:type|domain|extension|collation)\b[^;]*\bcascade\b|(?<=^|;)\s*truncate\b|\bdelete\s+from\b|\bthen\s+delete\b/gi;

/** A change of a table, or of a type that columns may have, up to its end. */
const ALTERS = /\balter\s+(?:foreign\s+)?(?:table|type)\b[^;]*/gi;

/** What such a change drops of a column that stays, in words that may name a column as well. */
const KEEPS = /\balter\s+(?:column\s+)?[^\s,;()]+\s+drop\s+(?:expression|identity)\b/gi;

/**
 * Any other drop in one is of a column, with the word `column` or without it.
 * A rule, a default and `not null` are not, and those words name a column only
 * in quotes.
 */
const DROPS = /\bdrop\b(?!\s+(?:constraint|default|not\s+null)\b)/gi;

/** A block that runs where it stands. */
const RUNS = /(?<=^|;)\s*do\b[^;]*/gi;

/**
 * What deletes in the body of one besides. The body is read as it is written,
 * strings too, since `execute` runs a string. So a truncate counts wherever it
 * is, and the drop of a column whose `alter table` is in another string.
 */
const DELETES_THERE = /\bdrop\s+column\b|\btruncate\b/gi;

/** Where each of these starts in a text, past the space in front of it. */
const startsOf = (what: RegExp, text: string): readonly number[] =>
  Array.from(text.matchAll(what)).map(
    (found) => found.index + (/^\s*/.exec(found[0])?.[0].length ?? 0),
  );

/** Where statements delete. */
const deletionsIn = (statements: string): readonly number[] => [
  ...startsOf(DELETES, statements),
  ...Array.from(statements.matchAll(ALTERS)).flatMap((change) =>
    startsOf(DROPS, change[0].replace(KEEPS, blank)).map((at) => change.index + at),
  ),
];

/**
 * The lines of a migration whose statements delete data, whatever its comments
 * say. It is asked beside the header because the header is taken out by hand:
 * an editor that saves by itself saves a file whose header is out and whose
 * drop is still in, and nobody has said yet that the data may go.
 *
 * It reads statements and runs none, so it is not the whole of what could
 * delete. Not seen are an `update` that writes over what was there, a function
 * called for what it does, and a statement a block puts together from pieces.
 * Where it is wrong the other way, a file waits for `npm run migrate` that did
 * not have to.
 */
const deletingLines = (sql: string): readonly number[] => {
  const statements = statementsOf(sql);
  const places = [
    ...deletionsIn(statements),
    ...Array.from(statements.matchAll(RUNS)).flatMap((block) => {
      // As it is written: the body is a string to Postgres until it runs.
      const body = sql.slice(block.index, block.index + block[0].length);

      return [...deletionsIn(body), ...startsOf(DELETES_THERE, body)].map((at) => block.index + at);
    }),
  ];

  return Array.from(new Set(places.map((at) => lineAt(sql.slice(0, at))))).sort((a, b) => a - b);
};

/**
 * Which of these migrations delete data: each that says so, and each with a
 * statement that does (`deletingLines`).
 *
 * `npm run dev` applies nothing to the embedded database while one of them
 * does. `formation sync` writes a renamed field as a drop and an add, since it
 * cannot tell one from the other, with the rename beside them for somebody to
 * choose. Applied the moment it is written, the choice is made and the data
 * gone before anybody has read the file.
 */
export const destroyingAmong = (migrations: readonly MigrationText[]): readonly Destroying[] =>
  migrations.flatMap(({ name, sql }) => {
    const said = DESTROYS.exec(sql);
    const lines = deletingLines(sql);
    const what =
      said === null
        ? lines.map((line) => `data on line ${line}`)
        : (said[1] ?? "")
            .split(/\r?\n/)
            .map((line) => line.replace(/^--\s*/, "").trim())
            .filter((line) => line !== "");

    return said === null && lines.length === 0
      ? []
      : [{ name, what, rename: /^-- If it was /m.test(sql) }];
  });

/** What is said where the embedded database is not migrated for one of those, a line per element. */
export const destroyingNotice = (
  destroying: readonly Destroying[],
  pending: readonly string[],
): readonly string[] => [
  ...destroying.map(
    ({ name, what }) => `Not applied: ${name}, which deletes ${what.join(", ") || "data"}.`,
  ),
  ...(pending.length > destroying.length
    ? [
        `Nor is what is pending beside it: ${pending.filter((name) => !destroying.some((one) => one.name === name)).join(", ")}.`,
      ]
    : []),
  "Read it in migrations/. To have it applied as it is, run: npm run migrate",
  ...(destroying.some(({ rename }) => rename)
    ? [
        'If the field was renamed: put the statements it lists under "If it was" in the place of the add and the drop, and take out its DESTROYS DATA lines last. It is applied at that save, and the data kept.',
      ]
    : []),
];

/** What came of migrating a database without deleting anything in it. */
export type KeptData =
  | Readonly<{ kind: "set-up"; applied: readonly string[] }>
  /** Nothing was applied: one of what is pending deletes data. */
  | Readonly<{ kind: "left"; pending: readonly string[]; destroying: readonly Destroying[] }>;

/**
 * Applies what a database has not had, as `migrate` does, and nothing at all
 * where one of those files deletes data. For `npm run dev`, which nobody
 * asked to migrate anything. `naming` is told what is about to be applied.
 * It makes no extension for pgAudit, which an embedded Postgres does not have.
 *
 * The files are listed and read once, inside the lock, and what is asked
 * whether it deletes is what is then applied. Asked first and handed to
 * `migrate`, the folder was read again: a file `formation sync` wrote in
 * between, or one saved in between, was applied with nobody having asked.
 */
export const migrateKeepingData = async (
  database: Database,
  directory: string,
  naming: (pending: readonly string[]) => void,
  told: Told = warned,
): Promise<KeptData> => {
  const files = await migrationsIn(directory);

  return underLock(
    database,
    told,
    (found) => (found.kind === "set-up" ? found.applied : []),
    async (session): Promise<KeptData> => {
      const applied = await appliedTo(session);
      const migrations = await unapplied(directory, files.migrations, applied);
      const pending = migrations.map(({ name }) => name);
      const destroying = destroyingAmong(migrations);

      if (destroying.length > 0) return { kind: "left", pending, destroying };

      naming(pending);

      return { kind: "set-up", applied: await applying(session, migrations, applied) };
    },
  );
};

/** What `npm run dev` starts the server with besides, and nothing else does. */
export const WAIT_FOR_MIGRATIONS = "--wait-for-migrations";

/**
 * Whether a start that finds migrations pending waits for somebody to run
 * them, where it would otherwise end. Only while the project is worked on:
 * `tsx watch` starts this again when a file changes and at no other time, and
 * `npm run migrate` changes none, so a server that ended would stay down
 * after it. What a deployment starts ends, and says so, for whatever started
 * it to see.
 */
export const waitsForMigrations = (args: readonly string[]): boolean =>
  args.includes(WAIT_FOR_MIGRATIONS);

/** What it says that it is doing. */
export const WAITING_FOR_MIGRATIONS =
  "Waiting for that. This server then starts by itself, with nothing to restart.";

/** Where a run says that it has migrated an embedded database, in the folder of its data. */
const MIGRATED = "formation_migrated";

/**
 * Says that an embedded database has been migrated, for a server that waits
 * for it. Such a server has let the database go, since a folder is one
 * process's at a time, and so cannot ask it. Called once whoever migrated it
 * has let it go too. Of any other database it says nothing: that is asked.
 */
export const sayMigrated = async ({ folder }: Database): Promise<void> => {
  if (folder !== undefined) {
    await writeFile(join(folder, MIGRATED), `${new Date().toISOString()} ${process.pid}\n`);
  }
};

/** Asks until the answer is yes, a moment apart. */
const until = async (ask: () => Promise<boolean>, every: number): Promise<void> => {
  if (await ask()) return;
  await pause(every);
  return until(ask, every);
};

/**
 * Lets a database go once somebody has migrated it, for a server that then
 * starts from the beginning. `told` is called when a run may begin.
 *
 * A Postgres of its own is asked, so whoever migrated it and from wherever is
 * seen. One that does not answer has not said that it was migrated, and is
 * asked again: it may be restarting.
 */
export const migratedByHand = async (
  database: Database,
  directory: string,
  told: () => void,
): Promise<void> => {
  const { folder } = database;

  if (folder === undefined) {
    told();
    await until(
      () =>
        migrationStatus(database, directory).then(
          ({ pending }) => pending.length === 0,
          () => false,
        ),
      500,
    );
    return database.close();
  }

  const said = (): Promise<string> => readFile(join(folder, MIGRATED), "utf8").catch(() => "");
  const before = await said();

  await database.close();
  told();
  return until(async () => (await said()) !== before, 200);
};

/** What came of setting a database up. */
export type SetUp =
  /** What it had not had was this server's to apply, and it has now had these. */
  | Readonly<{ kind: "set-up"; applied: readonly string[] }>
  /**
   * It was not fresh after all, and was left as it was: these are what it has
   * not had. Somebody else got to it between the asking and the lock.
   */
  | Readonly<{ kind: "left"; pending: readonly string[] }>;

/**
 * Sets up a database with nothing in it, which is the one thing the server
 * does to a database without being told to, and only that. (`npm run dev` tells
 * it to migrate the embedded one: `migratesEmbedded`.)
 *
 * Whether it has nothing in it is asked here, inside the lock, whatever was
 * found before. A server that asked first and then waited for the lock may
 * have been waiting for an older version's migrator, and what it holds once
 * that is done is a database with tables and with migrations of its own still
 * pending: one to be migrated by being told to, like any other. So it is
 * left, and what is pending is handed back for the server to refuse over.
 */
export const setUp = async (
  database: Database,
  directory: string,
  told: Told = warned,
): Promise<SetUp> => {
  const files = await migrationsIn(directory);

  return underLock(
    database,
    told,
    // A database that was left as it was had nothing applied to it.
    (found) => (found.kind === "set-up" ? found.applied : []),
    async (session): Promise<SetUp> => {
      const applied = await appliedTo(session);

      return !applied.ledger && !applied.occupied
        ? {
            kind: "set-up",
            applied: await applying(
              session,
              await unapplied(directory, files.migrations, applied),
              applied,
            ),
          }
        : {
            kind: "left",
            pending: files.migrations.filter((name) => !applied.names.includes(name)),
          };
    },
  );
};
