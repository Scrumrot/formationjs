import { isIP } from "node:net";

// Where the server listens, how long it gives a request and how long it
// takes to leave, as the environment says. This file is the project's own.
//
//   PORT                     the port. Default 3000, and 0 for any free one
//   HOST                     the address, as numbers. Left unset, every
//                            address this machine has, which is what a
//                            container needs: one that listened on its own
//                            loopback alone could be reached by nobody
//                            outside it. `npm run dev` sets 127.0.0.1
//                            (`dev.env`), so that a server being worked on
//                            answers this machine and no other
//   REQUEST_TIMEOUT_SECONDS  how long one request may take. Default 30. See
//                            `src/timeout.ts` for what happens after
//   DRAIN_SECONDS            how long it goes on answering after it is told
//                            to stop. Default 0, which is to stop at once.
//                            See `src/server.ts` for what it is for
//
// They are read once, when the server starts, and a value that cannot be
// what its name says stops it there with a line that says so. The
// alternative is a server that listens somewhere nobody meant: Node reads a
// PORT it cannot parse as any free port, and an address with a typing error
// in it as a name to look up. Or one that drops requests each time it is
// replaced: a DRAIN_SECONDS that is no number, taken for none.
//
// A setting that is there and empty is one nobody set, as a compose file or a
// ConfigMap hands on a name with nothing in it. (`DATABASE_URL` is the one
// exception, in `src/database.ts`, which says why.)
//
// The service this project could have been created as in Rust reads the same
// four names, gives them the same defaults and refuses the same values in
// the same words. Keep them alike if you change one: whoever deploys both
// should have one thing to learn.

export type Serving = Readonly<{
  port: number;
  /** The address to listen on. `undefined` is every address this machine has. */
  host: string | undefined;
  /** How long one request may take, in milliseconds. */
  requestTimeout: number;
  /** How long it goes on answering after it is told to stop, in milliseconds. */
  drain: number;
}>;

/**
 * For a test: any free port, on this machine alone. A test that listened on
 * every address would be offering whatever it serves to the network it runs
 * on, and on Windows asks the firewall about it.
 */
export const LOCAL: Serving = { port: 0, host: "127.0.0.1", requestTimeout: 30_000, drain: 0 };

export type Settings =
  | Readonly<{ kind: "valid"; serving: Serving }>
  /** One line for each setting that cannot be what its name says. */
  | Readonly<{ kind: "invalid"; problems: readonly string[] }>;

type Read<Value> =
  Readonly<{ kind: "read"; value: Value }> | Readonly<{ kind: "unreadable"; problem: string }>;

/** A setting with what a file leaves around one let go, or `undefined` when nobody set it. */
const said = (environment: NodeJS.ProcessEnv, name: string): string | undefined => {
  const value = environment[name]?.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

  return value === undefined || value === "" ? undefined : value;
};

/**
 * A whole number written in digits and nothing else, or `undefined`. Not
 * `Number(...)`, which reads "", " 80", "0x50" and "8e1" as numbers too, and
 * not the same ones another language's parser does.
 */
const whole = (text: string): number | undefined =>
  /^[0-9]{1,9}$/.test(text) ? Number(text) : undefined;

const DEFAULT_PORT = 3000;
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 30;

/**
 * The longest a request may be given: an hour. A limit here is what catches
 * the number written in milliseconds, which would otherwise be eight hours
 * and no limit at all to anybody waiting.
 */
const MAX_REQUEST_TIMEOUT_SECONDS = 3600;

/**
 * The longest the server may go on answering after it is told to stop: an
 * hour, the same as a request may be given, so that there is one bound to
 * learn. Nothing in front of a server needs longer to hear that it is
 * leaving: an hour is also the longest a load balancer of AWS's can be told
 * to go on with a target that is being taken away. And a limit is what
 * catches the number written in milliseconds: 5000, meant as five seconds,
 * would be a server that takes over eighty minutes to stop, each time it is
 * replaced.
 *
 * What it cannot catch is a number longer than the server is given to stop
 * in (`terminationGracePeriodSeconds`, on Kubernetes), which ends the
 * process part of the way through: the server is not told that number.
 */
const MAX_DRAIN_SECONDS = 3600;

const portFrom = (environment: NodeJS.ProcessEnv): Read<number> => {
  const text = said(environment, "PORT");
  const port = text === undefined ? DEFAULT_PORT : whole(text);

  return port === undefined || port > 65_535
    ? {
        kind: "unreadable",
        problem: `PORT is ${JSON.stringify(text)}. It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for ${DEFAULT_PORT}.`,
      }
    : { kind: "read", value: port };
};

/**
 * An address and never a name. `localhost` is two addresses on most machines,
 * and which of them a server ends up on is the resolver's choice: the one a
 * client then tries first may be the other. A `%` is an IPv6 address with a
 * zone, which Node takes and the Rust service's parser does not.
 */
const hostFrom = (environment: NodeJS.ProcessEnv): Read<string | undefined> => {
  const text = said(environment, "HOST");

  return text === undefined || (isIP(text) !== 0 && !text.includes("%"))
    ? { kind: "read", value: text }
    : {
        kind: "unreadable",
        problem: `HOST is ${JSON.stringify(text)}. It is the address to listen on, written as numbers: 127.0.0.1 for this machine alone, 0.0.0.0 for every address it has. Leave it unset for every address.`,
      };
};

const requestTimeoutFrom = (environment: NodeJS.ProcessEnv): Read<number> => {
  const text = said(environment, "REQUEST_TIMEOUT_SECONDS");
  const seconds = text === undefined ? DEFAULT_REQUEST_TIMEOUT_SECONDS : whole(text);

  return seconds === undefined || seconds < 1 || seconds > MAX_REQUEST_TIMEOUT_SECONDS
    ? {
        kind: "unreadable",
        problem: `REQUEST_TIMEOUT_SECONDS is ${JSON.stringify(text)}. It is how long one request may take, in whole seconds: from 1 to ${MAX_REQUEST_TIMEOUT_SECONDS}. Leave it unset for ${DEFAULT_REQUEST_TIMEOUT_SECONDS}.`,
      }
    : { kind: "read", value: seconds * 1000 };
};

/**
 * Whole seconds, and 0 for none, which is what unset is. Not what
 * `Number(...)` makes of what is there: read that way, a value that is no
 * number is no time at all, and the server stops at once and without a word
 * where somebody set it to wait.
 */
const drainFrom = (environment: NodeJS.ProcessEnv): Read<number> => {
  const text = said(environment, "DRAIN_SECONDS");
  const seconds = text === undefined ? 0 : whole(text);

  return seconds === undefined || seconds > MAX_DRAIN_SECONDS
    ? {
        kind: "unreadable",
        problem: `DRAIN_SECONDS is ${JSON.stringify(text)}. It is how long to go on answering after being told to stop, in whole seconds: from 0 to ${MAX_DRAIN_SECONDS}, where 0 is to stop at once. Leave it unset for 0.`,
      }
    : { kind: "read", value: seconds * 1000 };
};

/**
 * What the environment says of where to listen and for how long. Every
 * setting is read, so that a start with two of them wrong says both.
 */
export const settingsFrom = (environment: NodeJS.ProcessEnv): Settings => {
  const port = portFrom(environment);
  const host = hostFrom(environment);
  const requestTimeout = requestTimeoutFrom(environment);
  const drain = drainFrom(environment);

  return port.kind === "read" &&
    host.kind === "read" &&
    requestTimeout.kind === "read" &&
    drain.kind === "read"
    ? {
        kind: "valid",
        serving: {
          port: port.value,
          host: host.value,
          requestTimeout: requestTimeout.value,
          drain: drain.value,
        },
      }
    : {
        kind: "invalid",
        problems: [port, host, requestTimeout, drain].flatMap((read) =>
          read.kind === "unreadable" ? [read.problem] : [],
        ),
      };
};

/**
 * Which address a server is listening at, in words, for the line it prints
 * when it starts: the line says the port, and this is the other half of
 * where.
 */
export const listeningAt = (host: string | undefined): string =>
  `at ${host ?? "every address this machine has"}`;

/**
 * What to say when the port could not be listened on: most often one that is
 * taken, or a HOST that is an address of some other machine.
 */
export const unbound = (serving: Serving, cause: unknown): string =>
  `Cannot listen ${listeningAt(serving.host)}, port ${serving.port} (${cause instanceof Error ? cause.message : String(cause)}). HOST has to be an address this machine has, and PORT a port nothing else has taken.`;
