import { isIP } from "node:net";

import { sendingOn } from "./front";
import type { Named, SendsOn } from "./front";

// What the deployed app is told where it runs, where else it may speak to,
// and which of a request's headers the service behind it is sent. Read by
// `src/web-server.ts` from the settings of the process that serves the app,
// each time it starts: so the same built image is deployed in one place and
// in another, and only its settings differ.
//
// Here that is where somebody signs in. The service is told the same provider
// under the same name (`OIDC_ISSUER`, read by its `auth` module), so that one
// setting given to both halves cannot say two things.
//
//   OIDC_ISSUER          the provider, exactly as its tokens name it
//   OIDC_CLIENT_ID       the name the app goes by at the provider: a public
//                        client
//   OIDC_SCOPE           optional. What to ask for. Default `openid`
//   WEB_CONNECT          optional. Other origins the app may send requests
//                        to, with spaces between: needed where the provider
//                        takes a code at an origin that is not the issuer's
//   API_FORWARD_HEADERS  optional. Other headers of a request to hand on to
//                        the service, with commas between: see `sentOnFrom`
//
// To add something of your own: a name here, a setting it is read from, and
// `served("the-name")` in the app (`src/web/served.ts`) to read it.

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

const given = (setting: string | undefined): setting is string =>
  setting !== undefined && setting !== "";

/** The name the app reads each by, and the setting it is read from here. */
const TOLD: Readonly<Record<string, string>> = {
  "oidc-issuer": "OIDC_ISSUER",
  "oidc-client-id": "OIDC_CLIENT_ID",
  "oidc-scope": "OIDC_SCOPE",
};

/**
 * What the app is told: a `<meta>` in its page for each, by name. Nothing
 * here is a secret, and nothing that is one may be added: the page is sent to
 * anyone who asks for it. A public client has no secret, which is why its
 * name can be here.
 */
export const told = (settings: Settings): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(TOLD).flatMap(([name, from]) => {
      // As the service reads the same settings: what a file leaves around
      // one is let go, so that the two halves are told one provider and not
      // one with a line end after it.
      const value = said(settings, from);

      // One that is not set is not said at all, so that the app falls back to
      // what it was built with and not to an empty answer.
      return value === undefined ? [] : [[name, value] as const];
    }),
  );

/**
 * The origins beside its own that the app may send requests to. Everything
 * else is refused by the browser, on the page's own instruction
 * (`connect-src`, in `src/front.ts`). The provider's is one: the app asks it
 * where to send the browser, and hands it the code it comes back with.
 */
export const speaksTo = (settings: Settings): readonly string[] => [
  ...[originOf(said(settings, "OIDC_ISSUER") ?? "")].filter(given),
  ...listed(said(settings, "WEB_CONNECT")),
];

/**
 * Where the provider is, as a policy names a place: its scheme, host and
 * port, and nothing of its path. `undefined` where it is nowhere a policy can
 * name.
 *
 * Read as a browser will read it, and then held to the same letters as an
 * origin somebody listed (`isOrigin`): what comes back is written into a
 * header between other rules of the policy.
 *
 * Not one with a `*` in its host, which `isOrigin` lets a listed origin
 * begin with. A provider is one place, and an address reads `*.example.com`
 * as a host like any other: named in the policy, it let the page send
 * requests to every host under that name.
 */
const originOf = (issuer: string): string | undefined => {
  const address = URL.parse(issuer);

  return address !== null &&
    (address.protocol === "https:" || address.protocol === "http:") &&
    !address.hostname.includes("*") &&
    isOrigin(address.origin)
    ? address.origin
    : undefined;
};

/**
 * A line for an `OIDC_ISSUER` the app cannot be served with. The service has
 * nothing against either. It is serving the page that cannot be done, and
 * this process does nothing else.
 *
 * One with a name or a password in it, what stands before an `@`: the app is
 * told the setting as it stands (`told`), in a page sent to anyone who asks.
 * That line does not show the setting, as every other does. It is written
 * where this process's lines go, and what it would show is the password.
 * One that is no address at all and has an `@` in it is not shown either:
 * what cannot be read cannot be asked whether it holds a password, and
 * `https://name:password@host:99999` is one that does.
 *
 * And one at an address no policy can name. Refused, and not left out: with
 * the provider missing from the policy the browser refuses every request the
 * app sends it, and what somebody sees is an app that cannot sign anybody in
 * and does not say why.
 */
const misplaced = (settings: Settings): readonly string[] => {
  const issuer = said(settings, "OIDC_ISSUER");

  // Nothing to name: the app signs in where it was built to (`unsaid`).
  if (issuer === undefined) return [];

  const address = URL.parse(issuer);

  if (
    address === null ? issuer.includes("@") : address.username !== "" || address.password !== ""
  ) {
    return [
      "OIDC_ISSUER has a name or a password in it, before an @, and is not shown here for that reason. The app is told where to sign in by the page it is served with, and that page is sent to anyone who asks for it: what the setting holds would be written into it. A provider is named by the address its tokens carry as iss, which has neither.",
    ];
  }

  return originOf(issuer) === undefined
    ? [
        `OIDC_ISSUER is ${JSON.stringify(issuer)}. The app signs in there, and sends requests there to do it, so the page it is served with has to name the provider among the places it may send requests to: and a page's policy cannot name this one. What it can name is https or http, then ://, a host written in letters, digits, - and dots, and a port where there is one: the provider at https://sso.example.com/realms/app is named as https://sso.example.com.`,
      ]
    : [];
};

/** The setting a deployment names more headers to hand on in. */
const MORE = "API_FORWARD_HEADERS";

/** Each header that setting names: commas between, and the spaces and tabs around a name let go. */
const added = (settings: Settings): readonly Named[] =>
  (said(settings, MORE) ?? "")
    .split(",")
    .map((name) => name.replace(/^[ \t]+/, "").replace(/([^ \t])[ \t]+$/, "$1"))
    .filter((name) => name !== "")
    .map((name) => ({ name, by: MORE }));

/**
 * The header that says who is calling, in a project that checks tokens: the
 * app sends the token it was handed in it (`src/web/session.ts`), and the
 * service reads it there and nowhere else.
 */
const TOKEN: Named = { name: "authorization", by: "src/front-settings.ts" };

/**
 * Which of a request's headers the service is sent, by name. What is not
 * named is dropped by what hands `/api` on (`sentOn`, in `src/front.ts`), so
 * this is all the service ever sees of what a caller wrote.
 *
 * In this project that is the few every project's service is sent (`SENT_ON`
 * there says which, and why each), `Authorization`, and whatever
 * `API_FORWARD_HEADERS` adds where the app is deployed:
 * `API_FORWARD_HEADERS=if-none-match,x-request-id`, for routes of your own that
 * have come to read those.
 *
 * `Authorization` is on it by what the project is and not by a setting: a
 * token is checked by the service, against the provider's keys, so sending
 * one on believes nobody. It is sent line for line. Two `Authorization`
 * lines reach the service as two, which it takes for none. No other header
 * that could say who is calling is sent: no header of a proxy's, and no
 * cookie.
 *
 * A name that could never be sent on is refused, and `src/web-server.ts`
 * stops on it with the line that says which: `Host` and the three
 * `X-Forwarded-` headers, which are written here whatever arrived, a header
 * about the connection (`Connection`, `Transfer-Encoding`), and anything
 * that is not a header's name at all.
 */
export const sentOnFrom = (settings: Settings): SendsOn => sendingOn([TOKEN, ...added(settings)]);

/**
 * Whether a provider is asked over plain http somewhere other than this
 * machine. The app asks one over http only at `localhost` or `127.0.0.1`
 * (`overHttp`, in `src/web/session.ts`), which is how one is run while
 * developing, and refuses any other before it has sent a request.
 */
const overHttpElsewhere = (issuer: string | undefined): boolean => {
  const address = URL.parse(issuer ?? "");

  return (
    address !== null &&
    address.protocol === "http:" &&
    address.hostname !== "localhost" &&
    address.hostname !== "127.0.0.1"
  );
};

/**
 * What to say when the process starts, where a setting the app will want is
 * not there. Said and not refused: an app built with `VITE_OIDC_ISSUER` and
 * `VITE_OIDC_CLIENT_ID` carries its own, and is served as it is.
 *
 * And where the provider is over plain http and not on this machine, which
 * the app will not sign anybody in at. Said and not refused here too: the
 * service takes such a provider's tokens when it is told to
 * (`OIDC_JWKS_UNENCRYPTED`), for callers that are not this app.
 */
export const unsaid = (settings: Settings): readonly string[] => [
  ...["OIDC_ISSUER", "OIDC_CLIENT_ID"]
    .filter((name) => said(settings, name) === undefined)
    .map(
      (name) =>
        `${name} is not set: the app will sign in where it was built to (VITE_${name}), and say it has nowhere to, if that was nowhere.`,
    ),
  ...(overHttpElsewhere(said(settings, "OIDC_ISSUER"))
    ? [
        "OIDC_ISSUER is over plain http and is not on this machine: the app will sign nobody in there. It asks a provider over http only at localhost or 127.0.0.1, which is how one is run while developing, and any other has to be https. The service takes that provider's tokens as it is told to, whoever sends them.",
      ]
    : []),
];

/**
 * One line for each setting read here that cannot be what its name says.
 * `src/web-server.ts` stops on any, beside what `listeningFrom` and
 * `sentOnFrom` refuse, so that everything wrong is said at once and before
 * anything is served.
 */
export const unusable = (settings: Settings): readonly string[] => [
  ...misplaced(settings),
  ...misnamed(settings),
];
