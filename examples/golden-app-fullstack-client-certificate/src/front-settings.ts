import { isIP } from "node:net";

import { sendingOn } from "./front";
import type { Named, SendsOn } from "./front";

// What the deployed app is told where it runs, where else it may speak to,
// and which of a request's headers the service behind it is sent. Read by
// `src/web-server.ts` from the settings of the process that serves the app,
// each time it starts: so the same built image is deployed in one place and
// in another, and only its settings differ.
//
// Here the app is told nothing: a proxy in front of all this checks the
// caller's certificate before the page is asked for, and nobody signs in
// anywhere. What this process has to be told is which headers that proxy
// writes of a certificate, because those are the ones the service is sent,
// and no other header that says who is calling is. They are the service's
// own settings, under the service's own names (its `auth` module reads
// them), so that one ConfigMap or one shell given to both halves cannot say
// two things:
//
//   CLIENT_CERT_SUBJECT_HEADER   the header the proxy puts the certificate's
//                                subject in. Without it nothing that says
//                                who is calling is handed on, and every
//                                caller is nobody to the service
//   CLIENT_CERT_ISSUER_HEADER    the header it puts the certificate's issuer
//                                in, where the service is told one
//   CLIENT_CERT_VERIFIED_HEADER  the header it says in whether the
//                                certificate held, where the service is told
//                                one
//   WEB_CONNECT                  optional. Other origins the app may send
//                                requests to, with spaces between
//   API_FORWARD_HEADERS          optional. Other headers of a request to hand
//                                on to the service, with commas between: see
//                                `sentOnFrom`
//
// This reads the names and nothing else of them. Whose certificates count
// and who holds which role are the service's to know (`CLIENT_CERT_ISSUERS`,
// `CLIENT_CERT_ROLES`), and what serves the app writes no header that says
// who is calling, here or anywhere: it hands on what the proxy wrote.
//
// To tell the app something of your own: a name here, a setting it is read
// from, and `served("the-name")` in the app (`src/web/served.ts`) to read it.

type Settings = Readonly<Record<string, string | undefined>>;

/** Where the process that serves the app listens. */
export type Listening =
  | Readonly<{
      kind: "valid";
      port: number;
      /** The address to listen at. `undefined` is every address this machine has. */
      host: string | undefined;
      /** How long it goes on answering after it is told to stop, in milliseconds. */
      drain: number;
    }>
  /** One line for each setting that cannot be what its name says. */
  | Readonly<{ kind: "invalid"; problems: readonly string[] }>;

const DEFAULT_PORT = 8080;

/**
 * The longest it may go on answering after it is told to stop: an hour, which
 * is what the service behind this holds its own to. Nothing that sends
 * requests here needs longer to hear that the process is leaving, and a limit
 * is what catches the number written in milliseconds: 5000, meant as five
 * seconds, would be a process that takes over eighty minutes to stop.
 */
const MAX_DRAIN_SECONDS = 3600;

/**
 * A setting with what a file leaves around one let go, or `undefined` when
 * nobody set it: there and empty is unset. A space, a tab and the two that
 * end a line, and nothing else. `trim()` would also take off a no-break
 * space, and a setting that holds one was not left empty by anybody.
 */
const said = (settings: Settings, name: string): string | undefined => {
  const value = settings[name]?.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

  return value === undefined || value === "" ? undefined : value;
};

/**
 * Where to listen, as `PORT` and `HOST` say, and how long to go on answering
 * after being told to stop, as `DRAIN_SECONDS` says: read as the service
 * behind this reads its own and refused in its words, so that whoever deploys
 * the two has one thing to learn. A port is a whole number written in digits, and not
 * whatever `Number(...)` makes of what is there, which reads "", "0x50" and
 * "8e1" as ports too and anything else as any free port. An address is
 * numbers and never a name: `localhost` is two addresses on most machines,
 * and which of them a server ends up on is not the server's choice. The
 * seconds are whole ones too: read loosely, one that is no number is no time
 * at all, and this process stops at once where somebody set it to wait.
 */
export const listeningFrom = (settings: Settings): Listening => {
  const port = said(settings, "PORT");
  const host = said(settings, "HOST");
  const drain = said(settings, "DRAIN_SECONDS");
  const problems = [
    ...(port === undefined || (/^[0-9]{1,9}$/.test(port) && Number(port) <= 65_535)
      ? []
      : [
          `PORT is ${JSON.stringify(port)}. It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for ${DEFAULT_PORT}.`,
        ]),
    ...(host === undefined || (isIP(host) !== 0 && !host.includes("%"))
      ? []
      : [
          `HOST is ${JSON.stringify(host)}. It is the address to listen on, written as numbers: 127.0.0.1 for this machine alone, 0.0.0.0 for every address it has. Leave it unset for every address.`,
        ]),
    ...(drain === undefined || (/^[0-9]{1,9}$/.test(drain) && Number(drain) <= MAX_DRAIN_SECONDS)
      ? []
      : [
          `DRAIN_SECONDS is ${JSON.stringify(drain)}. It is how long to go on answering after being told to stop, in whole seconds: from 0 to ${MAX_DRAIN_SECONDS}, where 0 is to stop at once. Leave it unset for 0.`,
        ]),
  ];

  return problems.length > 0
    ? { kind: "invalid", problems }
    : {
        kind: "valid",
        port: port === undefined ? DEFAULT_PORT : Number(port),
        host,
        drain: drain === undefined ? 0 : Number(drain) * 1000,
      };
};

/** Each origin in a setting that lists some, with spaces between. */
const listed = (setting: string | undefined): readonly string[] =>
  (setting ?? "").split(/\s+/).filter((origin) => origin !== "");

/**
 * Whether text is an origin as a page's policy writes one: `https`, `http`,
 * `wss` or `ws`, then `://`, a host and, where there is one, a port, with
 * nothing after. The host is names of letters, digits and `-` with dots
 * between, and may begin `*.`, which is the policy's own way of saying every
 * host under one. The rule, letter for letter, of the Rust program that
 * serves an app itself (`is_origin`, in its `src/web.rs`): one setting is
 * read by both and has to mean one thing.
 *
 * It is this narrow because of where it goes. Each origin is written into the
 * `Content-Security-Policy` header as it stands (`policyFor`, in
 * `src/front.ts`), where a `;` ends one instruction and begins another, and
 * where `*` and `'unsafe-inline'` are words of the policy's own. Held to
 * this, what is listed can only ever be one more place the page may speak to.
 * And a character a header cannot carry would fail each page as it was asked
 * for, and not here.
 */
const isOrigin = (text: string): boolean => {
  const read =
    /^(?:https|http|wss|ws):\/\/(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::([0-9]+))?$/.exec(
      text,
    );

  return read !== null && (read[1] === undefined || Number(read[1]) <= 65_535);
};

/** A line for each thing `WEB_CONNECT` lists that is not an origin. */
const misnamed = (settings: Settings): readonly string[] =>
  listed(said(settings, "WEB_CONNECT"))
    .filter((entry) => !isOrigin(entry))
    .map(
      (entry) =>
        `WEB_CONNECT lists ${JSON.stringify(entry)}. It is the origins beside its own that the app may send requests to, with spaces between. Each is https, http, wss or ws, then ://, a host and, where it has one, a port, with nothing after it: https://sso.example.com, or https://*.example.com for every host under one. Leave it unset for none.`,
    );

/**
 * What the app is told: a `<meta>` in its page for each, by name. Nothing
 * here is a secret, and nothing that is one may be added: the page is sent to
 * anyone who asks for it.
 */
export const told = (_settings: Settings): Readonly<Record<string, string>> => ({});

/**
 * The origins beside its own that the app may send requests to. Everything
 * else is refused by the browser, on the page's own instruction
 * (`connect-src`, in `src/front.ts`). `WEB_CONNECT` adds to it where the app
 * is deployed: origins, with spaces between.
 */
export const speaksTo = (settings: Settings): readonly string[] =>
  listed(said(settings, "WEB_CONNECT"));

/** The setting a deployment names more headers to hand on in. */
const MORE = "API_FORWARD_HEADERS";

/** Each header that setting names: commas between, and the spaces and tabs around a name let go. */
const added = (settings: Settings): readonly Named[] =>
  (said(settings, MORE) ?? "")
    .split(",")
    .map((name) => name.replace(/^[ \t]+/, "").replace(/([^ \t])[ \t]+$/, "$1"))
    .filter((name) => name !== "")
    .map((name) => ({ name, by: MORE }));

/** The setting that names the header a certificate's subject is in. The service does not start without it. */
const SUBJECT = "CLIENT_CERT_SUBJECT_HEADER";

/**
 * The settings that name a header the service believes, about who is
 * calling: every one its `auth` module reads a header's name from, and so
 * every header it goes by. One is left out and the service is never sent
 * that header: without the issuer's it takes every certificate for one from
 * an authority that is not listed, and without the verdict's for one the
 * proxy did not vouch for. Either is everybody taken for nobody.
 */
const WHO = [SUBJECT, "CLIENT_CERT_ISSUER_HEADER", "CLIENT_CERT_VERIFIED_HEADER"];

/** The header each of those settings names, where it names one: read as the service reads it. */
const believed = (settings: Settings): readonly Named[] =>
  WHO.flatMap((by) => {
    const name = said(settings, by);

    return name === undefined ? [] : [{ name, by }];
  });

/**
 * Which of a request's headers the service is sent, by name. What is not
 * named is dropped by what hands `/api` on (`sentOn`, in `src/front.ts`), so
 * this is all the service ever sees of what a caller wrote.
 *
 * In this project that is the few every project's service is sent (`SENT_ON`
 * there says which, and why each), the headers the service is told to
 * believe about a certificate, and whatever `API_FORWARD_HEADERS` adds where
 * the app is deployed: `API_FORWARD_HEADERS=if-none-match,x-request-id`, for
 * routes of your own that have come to read those.
 *
 * The headers about a certificate are exactly the ones the service's own
 * settings name, read here from the same settings, and no others: not a
 * fixed list of what proxies are known to write, which would hand on a
 * header this deployment's proxy does not write over, for a caller to fill
 * in. Each is sent line for line. A proxy that added its header beside a
 * caller's own has sent two, they reach the service as two, and it takes
 * them for none. No `Authorization` is sent and no cookie, unless a
 * deployment adds one: the service reads neither.
 *
 * Told none of them, this sends on nothing that says who is calling, and the
 * service takes every caller for nobody. That is the safe way to be wrong,
 * and `unsaid` says so when the process starts.
 *
 * A name that could never be sent on is refused, and `src/web-server.ts`
 * stops on it with the line that says which: `Host` and the three
 * `X-Forwarded-` headers, which are written here whatever arrived, a header
 * about the connection (`Connection`, `Transfer-Encoding`), and anything
 * that is not a header's name at all. A service told to read a caller's
 * subject from one of those would know nobody, and it is better said here.
 */
export const sentOnFrom = (settings: Settings): SendsOn =>
  sendingOn([...believed(settings), ...added(settings)]);

/**
 * What to say when the process starts, where a setting is not there that
 * this cannot do its part without. Said and not refused: the app is still
 * served, the service behind it does not start without the same setting and
 * says so itself, and a process that would not start beside it adds nothing
 * but a second thing to look at.
 */
export const unsaid = (settings: Settings): readonly string[] =>
  said(settings, SUBJECT) === undefined
    ? [
        `${SUBJECT} is not set: no header that says whose certificate a request came with is handed on to the service, which takes every caller for nobody. Give this process the settings the service has that name a header: ${WHO.join(", ")}.`,
      ]
    : [];

/**
 * One line for each setting read here that cannot be what its name says.
 * `src/web-server.ts` stops on any, beside what `listeningFrom` and
 * `sentOnFrom` refuse, so that everything wrong is said at once and before
 * anything is served.
 */
export const unusable = (settings: Settings): readonly string[] => misnamed(settings);
