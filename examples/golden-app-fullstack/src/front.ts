import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request as overHttp } from "node:http";
import type {
  ClientRequest,
  IncomingHttpHeaders,
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";
import { request as overHttps } from "node:https";
import { extname, join, relative, sep } from "node:path";
import { gzipSync } from "node:zlib";

import { REFUSED, REFUSED_STATUS, fromElsewhere } from "./cross-site";

// What a browser's requests meet once the app is deployed: the built app, and
// the way through to the service. `src/web-server.ts` is the entry point that
// listens with this, and `npm run dev` does not use it at all (Vite serves the
// app there, and `vite.config.ts` is the way through).
//
// One origin for both halves, as while developing: the app asks for `/api/…`
// where it was loaded from, and this hands that to the service with the
// prefix taken off. So there is no CORS to configure, the service needs no
// address a browser can reach, and one thing in front of this (an Ingress, a
// load balancer) is the whole way in.
//
// Node's own modules and nothing else, but for one file beside this one
// that imports nothing either (`src/cross-site.ts`). It is the part of the
// project the internet reaches first, so there is nothing in it that an
// audit has to follow into somebody else's package.
//
// Seven things are decided here:
//
//   - Nothing a request names is ever looked up on the disk. The built app is
//     read once, when the process starts, and a request is answered from that
//     list or not at all.
//   - A path that is no file is answered with the app's page, because the app
//     has pages of its own (`/tasks`) that only it knows. A file that is
//     missing is not: a script answered with a page fails in the browser as
//     nonsense, and as 404 it fails as what it is. Under the folder the build
//     keeps its files in, only a browser that says it is visiting a page is
//     given one (`answerTo`).
//   - The page is sent with a Content-Security-Policy that names no
//     `unsafe-inline`: scripts from this origin only, and styles from this
//     origin or carrying the number made for that one answer, which
//     `src/web/main.tsx` hands to what writes the app's styles.
//   - What the app has to be told where it runs (see `src/front-settings.ts`)
//     is written into the page as it is served, so that one built image can
//     be deployed in more than one place.
//   - The service is sent the header lines it is known to have a use for and
//     no others: the few named here, the ones the settings name, and nothing
//     this was not told of. Each of those as it arrived, in order, and no
//     request with so many lines that some may be missing. The service
//     decides who is calling from them, and this must not be where two
//     headers of one name turn into one. See "What the service is sent",
//     below.
//   - A write that a browser says a page of another site had it send goes
//     no further: it is answered here, 403, and the service is never asked.
//     A browser shows a certificate, and sends a cookie, with a request
//     whichever page had it sent, so what would arrive at the service says
//     it is from somebody who never asked for it. The rule, and what it
//     goes by, is `src/cross-site.ts`.
//   - A request to the service's tools for an agent (`/api/mcp`) that a
//     browser sent goes no further either, whichever page had it sent: 403,
//     here. The service refuses such a request by the two headers a browser
//     writes, and those are the two this leaves behind. See `toolsFromAPage`.

/** One file of the built app, as it will be sent. */
export type BuiltFile = Readonly<{
  type: string;
  body: Buffer;
  /** The same, compressed, where that is worth doing for its kind. */
  zipped?: Buffer;
  /** Named after its own contents by the build, and so never different under the same name. */
  lasting: boolean;
}>;

/** The built app: its page, and every other file by the path a browser asks for it at. */
export type BuiltApp = Readonly<{
  page: string;
  files: Readonly<Record<string, BuiltFile>>;
}>;

export type FrontSettings = Readonly<{
  app: BuiltApp;
  /** Where the service is, from here. */
  api: URL;
  /** What the app is told in its page: a `<meta>` each, by name. */
  told: Readonly<Record<string, string>>;
  /** Origins beside this one that the app may speak to: an identity provider's, say. */
  speaksTo: readonly string[];
  /**
   * The headers of a request that the service is sent, each by its name in
   * lower case: `sendingOn` makes the list, from what `src/front-settings.ts`
   * reads. A header that is not on it stops here.
   */
  sendsOn: readonly string[];
  /** How long the service is waited for before the browser is told it did not answer. */
  patienceMs: number;
  /** Whether the process is on its way out, asked on each request. */
  leaving: () => boolean;
}>;

/** Under this, a request is for the service. Also in `src/web/api.ts` and `vite.config.ts`. */
const API = "/api";

/** The page's own name among the built files, and what it is asked for as. */
const PAGE = "/index.html";

/** What the page's settings are written in front of. */
const HEAD_ENDS = "</head>";

/** Where the build puts what it names after its contents (Vite's `assetsDir`). */
const LASTING = "/assets/";

/**
 * What each kind of file is sent as. A kind that is not here is sent as bytes
 * to be saved, which is the safe thing to say of a file nobody described.
 */
const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

/** Text compresses to a fraction of itself. Pictures and fonts already are. */
const worthZipping = (type: string): boolean =>
  type.startsWith("text/") || type.startsWith("application/") || type === "image/svg+xml";

const builtFile = (path: string, body: Buffer): BuiltFile => {
  const type = TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";

  return {
    type,
    body,
    ...(worthZipping(type) ? { zipped: gzipSync(body) } : {}),
    lasting: path.startsWith(LASTING),
  };
};

/**
 * The built app, read from where the build left it (`dist/web`). Once: what is
 * served afterwards is what was read, whatever happens to the folder.
 */
export const readBuiltApp = (
  root: string,
): Readonly<{ kind: "read"; app: BuiltApp }> | Readonly<{ kind: "unusable"; why: string }> => {
  const at = join(root, PAGE);

  if (!existsSync(at)) {
    return { kind: "unusable", why: `There is no ${at}. Build the app first: npm run build` };
  }

  const page = readFileSync(at, "utf8");

  // Where `pageFor` writes what the app is told. A page without one would be
  // served with nothing said, and the app's styles refused for it.
  if (!page.includes(HEAD_ENDS)) {
    return {
      kind: "unusable",
      why: `${at} has no ${HEAD_ENDS} for the app's settings to go before.`,
    };
  }

  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((file) => [`/${relative(root, file).split(sep).join("/")}`, file] as const)
    .filter(([path]) => path !== PAGE)
    .map(([path, file]) => [path, builtFile(path, readFileSync(file))] as const);

  return { kind: "read", app: { page, files: Object.fromEntries(files) } };
};

/** What a request is answered with, before anything is sent. */
export type Answer =
  /** This process is up. Says nothing of the service: see `/api/health` for that. */
  | Readonly<{ kind: "health" }>
  /** For the service, at this path of its own. */
  | Readonly<{ kind: "passed"; path: string }>
  /** For the service, and with too many header lines to be sent on: see `CROWD`. */
  | Readonly<{ kind: "crowded" }>
  | Readonly<{ kind: "file"; file: BuiltFile }>
  /** The app's page: the app decides what is at this path. */
  | Readonly<{ kind: "page" }>
  | Readonly<{ kind: "missing" }>
  /** Something other than reading was asked of what can only be read. */
  | Readonly<{ kind: "read-only" }>;

/**
 * A request for the service, as the service will be asked it: the prefix
 * taken off and nothing else touched. From the request's own text and not
 * from a parsed address, so that nothing in it is read as naming anywhere
 * else.
 */
const forService = (url: string): string | undefined =>
  url === API
    ? "/"
    : url.startsWith(`${API}/`)
      ? url.slice(API.length)
      : url.startsWith(`${API}?`)
        ? `/${url.slice(API.length)}`
        : undefined;

/**
 * Where a service answers an agent's tools, as the service is asked it: the
 * MCP endpoint a project has once `"mcp": "tools"` is in its config. The
 * address is the generator's to choose and it has chosen this one.
 */
const TOOLS = "mcp";

/**
 * The headers a browser puts on a request a page had it send, and nothing
 * else sends. The names the service's tools go by, in lower case.
 */
const FROM_A_BROWSER: readonly string[] = ["origin", "sec-fetch-site"];

/**
 * The names of a path, as whatever answers it may come to read them: what
 * a `%` stands for written out, the letters A to Z in lower case, and a name
 * that is empty, `.` or `..` followed and not kept. A framework that reads
 * `/MCP`, `//mcp` or `/%6dcp` as `/mcp` is then asked nothing this did not
 * see coming. Read for one question and never sent on: the service is asked
 * the path as it arrived.
 */
const namesIn = (path: string): readonly string[] => {
  const [before = ""] = path.split(/[?#]/);

  return before
    .replace(/(?:%[0-9A-Fa-f]{2})+/g, (escapes) => {
      // A run at a time, as a framework reads them. One that stands for no
      // text is left as it is, and the ones beside it are still read.
      try {
        return decodeURIComponent(escapes);
      } catch {
        return escapes;
      }
    })
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    .split(/[/\\]/)
    .reduce<readonly string[]>(
      (names, name) =>
        name === "" || name === "." ? names : name === ".." ? names.slice(0, -1) : [...names, name],
      [],
    );
};

/**
 * Whether a request is one to the service's tools that a browser sent:
 * `url` as the request wrote it, `raw` its header lines as they arrived.
 *
 * The tools are for a program. The service refuses a request to them that
 * carries `Origin` or `Sec-Fetch-Site`, whatever either says, which is how
 * it keeps a page from calling them: a page of another site, and a page under
 * a name made to point at this address (DNS rebinding), whose requests a
 * browser takes for the app's own. Behind this server that rule never fired.
 * Neither header is sent on (`SENT_ON` says why), so every request arrived at
 * the tools as a program's, and the project's README said no page could call
 * them. So the rule is kept here, where a browser's request arrives with both
 * headers still on it, and with the service's own answer.
 *
 * Asked of every request under `/api`, whether or not this project has the
 * tools: a project gets them by a line in its config, long after this file
 * was written, and a rule that waited to be told would be one more thing to
 * forget. Without them a page that asks is told 403 where the service would
 * have said 404. No page of the app asks, unless a resource of the project's
 * own is served at `/mcp`: that one needs another `plural` in the config.
 */
export const toolsFromAPage = (url: string, raw: readonly string[]): boolean => {
  const passed = forService(url);

  return (
    passed !== undefined &&
    namesIn(passed)[0] === TOOLS &&
    raw.some((name, at) => at % 2 === 0 && FROM_A_BROWSER.includes(name.toLowerCase()))
  );
};

/** What such a request is answered with: the status the service's tools give it. */
export const NOT_FOR_A_PAGE_STATUS = 403;

/**
 * And what the answer says: the message the service's tools answer the same
 * request with, in the protocol's own form (JSON-RPC, with no `id` because
 * no message was read). A client that reads the tools' refusals reads this
 * one, and cannot tell which of the two refused it.
 */
export const NOT_FOR_A_PAGE = {
  jsonrpc: "2.0",
  id: null,
  error: {
    code: -32000,
    message:
      "Forbidden: this endpoint is not for a page in a browser. A request that carries Origin or Sec-Fetch-Site is not answered.",
  },
} as const;

/**
 * Which answer a request gets. `accept` is what the request said it wants
 * back, which is how a visit to a page is told from a request for a file with
 * a dot in its name. `lines` is how many header lines it arrived with, which
 * is asked of a request for the service and of no other: the app's own files
 * are the same whoever asks, and however much they said in asking.
 */
export const answerTo = (
  app: BuiltApp,
  method: string,
  url: string,
  accept: string = "",
  lines: number = 0,
): Answer => {
  const passed = forService(url);

  if (passed !== undefined) {
    return lines >= CROWD ? { kind: "crowded" } : { kind: "passed", path: passed };
  }
  if (method !== "GET" && method !== "HEAD") return { kind: "read-only" };

  const path = URL.parse(url, "http://front")?.pathname;

  if (path === undefined) return { kind: "missing" };
  if (path === "/health") return { kind: "health" };

  const file = Object.hasOwn(app.files, path) ? app.files[path] : undefined;

  if (file !== undefined) return { kind: "file", file };

  // A visit to a page is the app's to answer wherever it is, the build's own
  // folder included: a resource called Asset has its list at `/assets` and
  // each record at `/assets/<key>`, and under that folder nothing used to
  // be a page, so a record's address was a 404 on a reload, in a new tab and
  // from a link. Only in the built app: Vite answers it while developing.
  //
  // A visit is what says it wants HTML, which a browser says of an address
  // it goes to and of nothing a page loads. So a script, a stylesheet or a
  // picture that is not there is still missing, under that folder whatever
  // its name ends in, and a script is never answered with a page.
  // Elsewhere a name with no ending is a page to whoever asks, as it was:
  // a health checker and curl name no kind they want.
  return accept.includes("text/html") || (!path.startsWith(LASTING) && extname(path) === "")
    ? { kind: "page" }
    : { kind: "missing" };
};

/** Text, safe between the quotes of an attribute. */
const quoted = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * The app's page for one answer: the number its styles must carry, and what
 * the app is told, each as a `<meta>` that `src/web/served.ts` reads.
 */
export const pageFor = (
  page: string,
  nonce: string,
  told: Readonly<Record<string, string>>,
): string => {
  const said = Object.entries({ "csp-nonce": nonce, ...told })
    .map(([name, content]) => `<meta name="${quoted(name)}" content="${quoted(content)}" />`)
    .join("\n    ");

  return page.replace(HEAD_ENDS, () => `  ${said}\n  ${HEAD_ENDS}`);
};

/**
 * What the page may load and speak to. Everything is refused that is not
 * named: scripts and pictures from here, styles from here or carrying this
 * answer's number, requests to here and to the origins the settings name.
 */
export const policyFor = (nonce: string, speaksTo: readonly string[]): string =>
  [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    ["connect-src 'self'", ...speaksTo].join(" "),
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

/** For everything that is not the page: nothing in it is to load anything. */
const NOTHING = "default-src 'none'; frame-ancestors 'none'";

/**
 * Sent with every answer, whatever it is: set before the answer is decided, so
 * that none is sent without them. The page says a policy of its own over the
 * first, and the service's answers say whatever the service says over any.
 */
const ALWAYS: Readonly<Record<string, string>> = {
  "content-security-policy": NOTHING,
  // A file is what it is sent as, and never what a browser guesses it to be.
  "x-content-type-options": "nosniff",
  // Said twice, for a browser too old for `frame-ancestors`.
  "x-frame-options": "DENY",
  // An address of this app can hold a sign-in's code for a moment. It is not
  // told to wherever the browser goes next.
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  // Kept by a browser that reached this over HTTPS, and ignored by one that
  // did not, so it is safe to say on a developer's machine too.
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

const send = (
  response: ServerResponse,
  status: number,
  headers: Readonly<Record<string, string>>,
  body: Buffer | string,
  head: boolean,
): void => {
  const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : body;

  response.writeHead(status, { ...headers, "content-length": String(bytes.length) });
  response.end(head ? undefined : bytes);
};

const sendJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
  head: boolean,
  headers: Readonly<Record<string, string>> = {},
): void =>
  send(
    response,
    status,
    { ...headers, "content-type": TYPES[".json"] ?? "", "cache-control": "no-store" },
    JSON.stringify(body),
    head,
  );

/**
 * Whether the request said it reads gzip: named, in either case, and not with
 * a weight of nothing. `gzip;q=0` is how a caller says it does not read it,
 * and sent a compressed file it would have nothing it could show. The weight
 * is asked only whether it is nothing, as HTTP writes one (`q=0`, and a point
 * with up to three zeros): `q= 0` or `q=0.0000` is no weight, and no refusal.
 * Which coding a caller would rather have is no question here, where there are
 * two answers and one of them (the file as it is) every caller reads.
 *
 * Every naming of gzip is asked, and one refusal among them is a refusal:
 * `gzip, gzip;q=0` does not say which of the two was meant, and the file as
 * it is can be read by a caller that meant either. The first naming used to
 * settle it, and such a caller was sent the compressed copy.
 *
 * Read line by line, as the Rust server reads it: a line that is not printable
 * ASCII is no text to it, and says nothing, where `trim` here took \xa0 for a
 * blank and read gzip. The blanks about a part are spaces and tabs alone.
 */
const readsGzip = (request: IncomingMessage): boolean => {
  const named = (request.headersDistinct["accept-encoding"] ?? [])
    .filter((line) => /^[\t\x20-\x7e]*$/.test(line))
    .flatMap((line) => line.split(","))
    .map((coding) =>
      coding.split(";").map((part) =>
        part
          .replace(/^[ \t]+/, "")
          .replace(/([^ \t])[ \t]+$/, "$1")
          .toLowerCase(),
      ),
    )
    .filter(([name]) => name === "gzip");

  return (
    named.length > 0 &&
    named.every(([, ...said]) => !said.some((part) => /^q=0(?:\.0{0,3})?$/.test(part)))
  );
};

const sendFile = (
  request: IncomingMessage,
  response: ServerResponse,
  file: BuiltFile,
  head: boolean,
): void => {
  const zipped = readsGzip(request) ? file.zipped : undefined;

  send(
    response,
    200,
    {
      "content-type": file.type,
      // A file named after its contents is the same for ever, and a browser
      // need never ask again. Any other may be different after a deploy.
      "cache-control": file.lasting ? "public, max-age=31536000, immutable" : "no-cache",
      ...(file.zipped === undefined ? {} : { vary: "accept-encoding" }),
      ...(zipped === undefined ? {} : { "content-encoding": "gzip" }),
    },
    zipped ?? file.body,
    head,
  );
};

/**
 * Headers that are about one connection and not about the message on it. They
 * are not carried from one connection to the next.
 */
const OF_THE_CONNECTION = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/**
 * A header a caller asks one hop a question with, which that hop has
 * answered by the time anything here runs. `Expect: 100-continue` asks
 * whether to send the body, and Node says to go on as soon as the request's
 * head has arrived. Sent on, the service would be asked again, by a server
 * that is sending the body whatever it says.
 */
const ANSWERED_HERE = ["expect"];

/** The service's answer, less what was about its connection to this. */
const carried = (headers: IncomingHttpHeaders): Record<string, string | string[]> =>
  Object.fromEntries(
    Object.entries(headers).filter(
      (header): header is [string, string | string[]] =>
        header[1] !== undefined && !OF_THE_CONNECTION.includes(header[0]),
    ),
  );

// ---- What the service is sent ---------------------------------------------------
//
// The service finds out who is calling from a request's headers: a token, or
// what a proxy in front of all this wrote about a certificate. It has one
// rule about them, and the rule needs the header lines as they arrived. A
// header that says who is calling counts only when it arrived once, because a
// proxy that adds its header beside a caller's own hands on two, and one of
// them is the caller's. And none counts in a request with too many lines to
// be sure all of them are there.
//
// So this must not tidy a request on its way through. Node offers a
// request's headers already put together (`request.headers`): two of one
// name joined into one value, or the first kept and the second dropped. Sent
// on like that, two subjects are one subject that is nobody's and reads as
// somebody's, and of two tokens the service sees one. What is sent on
// instead is the lines themselves (`rawHeaders`): in the order they came,
// repeats included, each name spelled as it was written. The service then
// sees what this saw of a header and rules on it. This rules on nothing.
//
// Which lines, though, is decided here, and by name. The service is sent a
// header that is on a list (`sendsOn`, in the settings) and no other. Before
// there was a list, everything went on that was not taken off, and whatever
// a caller cared to write reached the service: this was a way through, and
// what the service might one day come to believe from a header was open to
// anybody who could reach the app. A header nobody named is now dropped
// here. That goes for the ones that say who is calling as for any other: a
// token goes on in a project that checks tokens, the headers a proxy writes
// of a certificate go on under the names this was told the service reads
// them by, and where it was told nothing, nothing that says who is calling
// goes on and every caller is nobody.
//
// A name is all the list holds. A header on it is sent on line for line,
// one line or five, and one that is off it is dropped line for line: never
// one line of two.
//
// Two kinds of header are no list's to name: what is about the connection
// and not the request, and what this writes itself.

/**
 * The headers this writes itself, one line of each, whatever arrived under
 * their names: who the request is addressed to, and the three that say where
 * it came from.
 */
const ITS_OWN = ["host", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"];

/**
 * The header that says how long a request's body is. It is no list's to name
 * and no caller's to have dropped: this writes it, from how the body arrived
 * (`framed`), because it is what tells the service where one request ends
 * and the next begins.
 */
const OF_THE_BODYS_END = ["content-length"];

/**
 * What every project's service is sent, whoever is calling and whatever the
 * deployment adds: the two headers that say what a request's body is, the
 * one that says which version of a record a write may go over, the one that
 * says what an answer is wanted as, and that is all. The body goes on
 * untouched, so what describes it goes with it, and each is read by something
 * a project is created with:
 *
 *   - `content-type`: what the body is. The generated client says it of
 *     every body it sends, and a server may read a body by it: Express's
 *     reader takes the body's character set from it.
 *   - `content-encoding`: whether the body is compressed. Express's reader
 *     undoes that, and without the header a compressed body would arrive
 *     saying it is not one.
 *   - `if-match`: the version of a record a save or a delete was made from.
 *     The generated routes write only over that version where one is named,
 *     and the generated page names one with every edit. Stopped here, the
 *     save would arrive naming none and go over whatever is there: somebody
 *     else's work undone, and nobody told, which is what the header is sent
 *     to prevent. It says nothing of who is calling and decides nothing but
 *     whether this caller's own write goes through, so one that was made up
 *     names a version the record is not, and is refused.
 *   - `accept`: what the answer is wanted as. The generated routes answer a
 *     list as CSV where it names `text/csv`, and as JSON for anything else,
 *     and the generated page's Export asks by it. Stopped here, the page
 *     would ask for a file and be handed JSON. It says nothing of who is
 *     calling, and chooses between two writings of what the caller may read
 *     either way.
 *
 * How long the body is goes on too, and is not here because it is not a
 * list's to give or take away: `framed` writes it, for every request.
 *
 * Nothing else is, because nothing else is read. The generated routes answer
 * in one language whatever `Accept-Language` says, and compress nothing
 * whatever `Accept-Encoding` says. They read no
 * cookie, no `If-None-Match` nor the rest of `If-Match`'s kin, and no
 * `User-Agent`. A header that nothing reads is one only an attacker has a
 * use for.
 *
 * Nor are `Origin` and `Sec-Fetch-Site`, which are read, and here: this
 * server is what a browser's request reaches, and a write a browser says
 * comes from another site is refused before anything is sent on
 * (`src/cross-site.ts`). The service asks the same of a request that reaches
 * it directly, and goes by the host the request is addressed to. Behind this
 * server that is the service's own host, which is no page's origin: an
 * `Origin` sent on by itself would have the service refuse every write a
 * browser makes.
 *
 * One thing the service reads them for is therefore kept here in its place:
 * its tools for an agent answer no request that carries either, and a
 * request to them that does is answered by this server (`toolsFromAPage`).
 * Whatever else comes to go by these two headers has to be kept here too.
 *
 * Two that the routes do read are left off on purpose: `X-Request-Id` and
 * `X-Amzn-Trace-Id`, an id something in front gave a request. The routes
 * put one on record beside the id the service makes for itself, as what a
 * header said and no more (`claimed`, in the service's `Arrived`), and
 * decide nothing by it. This server is what the internet reaches, so sent on
 * by default what went on record would be whatever a caller chose to write.
 * Where something in front of this server writes one and its ids are wanted
 * in the service's record, it is a header to name as the next paragraph
 * says. Where a request came from is on record either way: this server
 * writes `X-Forwarded-For` itself (`ITS_OWN`).
 *
 * So a header your own code comes to read is one to name: in
 * `API_FORWARD_HEADERS`, where the project is deployed, or here, for every
 * deployment of it. What says who is calling is not here either. It is
 * `src/front-settings.ts`'s to name, by how the project asks.
 */
export const SENT_ON: readonly string[] = [
  "content-type",
  "content-encoding",
  "if-match",
  "accept",
];

/** A header somebody named to be sent on, and who did: the setting it was read from, or the file. */
export type Named = Readonly<{ name: string; by: string }>;

/** Which headers the service is sent, by name. */
export type SendsOn =
  | Readonly<{ kind: "valid"; names: readonly string[] }>
  /** One line for each name that cannot be sent on. */
  | Readonly<{ kind: "invalid"; problems: readonly string[] }>;

/** What a header's name is made of (a token: RFC 9110, 5.6.2). */
const NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Why a header cannot be on the list, in the words that end the line which
 * refuses it, or `undefined` for one that can. Each is a name that would be
 * on the list and never sent on, which is a setting that reads as done and
 * does nothing: said when the process starts, it is a line to fix, and found
 * out later it is a service that knows nobody.
 */
const refusal = (name: string): string | undefined =>
  !NAME.test(name)
    ? "is not a header's name"
    : ITS_OWN.includes(name.toLowerCase())
      ? "is a header written here, over whatever arrived under its name, and is never sent on as it came"
      : OF_THE_BODYS_END.includes(name.toLowerCase())
        ? "is what says where a request's body ends, which is written here for every request and needs no naming"
        : OF_THE_CONNECTION.includes(name.toLowerCase())
          ? "is about one connection and not the request on it, and is never carried to the next"
          : ANSWERED_HERE.includes(name.toLowerCase())
            ? "is a question a caller asks before sending a body, which is answered here before the request is handed on"
            : undefined;

/**
 * The list of what the service is sent: `SENT_ON`, and each header that was
 * named, in lower case, once. Or what is wrong with the names, a line for
 * each, for the process to say and stop on.
 */
export const sendingOn = (named: readonly Named[]): SendsOn => {
  const problems = named.flatMap(({ name, by }) => {
    const why = refusal(name);

    return why === undefined
      ? []
      : [`${by} names ${JSON.stringify(name)} as a header to hand on to the service. It ${why}.`];
  });

  return problems.length > 0
    ? { kind: "invalid", problems }
    : {
        kind: "valid",
        names: [...new Set([...SENT_ON, ...named.map(({ name }) => name.toLowerCase())])],
      };
};

/**
 * How many header lines a request for the service may arrive with: this many
 * or more, and it is refused here (`431`) and the service never sees it.
 *
 * The service behind believes no header about who is calling in a request of
 * a hundred header lines or more, and a server may refuse such a request
 * altogether. This refuses first, for two reasons.
 *
 * A Node may keep a bounded number of a request's header lines and drop the
 * rest without a word (`server.maxHeadersCount`; 22.14 left as it comes was
 * seen to keep 1,023, where 22.23 and 26.13 refuse a request of more than a
 * thousand themselves). A caller who sends their own headers first
 * and enough others after them pushes what a proxy added at the end past that
 * bound. This would then send on a request that looks whole, with the
 * caller's header in it once, and the service's count would find a short
 * request and believe it. Past the bound this cannot know what it did not
 * keep, so it has to refuse well under it.
 *
 * And what is sent on can be longer than what arrived. The arithmetic: of a
 * request that is let through, at most 93 lines arrived, and at worst every
 * one is of a header that is sent on. Six are added: `Host`, `X-Forwarded-For`,
 * `X-Forwarded-Host` and `X-Forwarded-Proto` here, and by Node as it writes
 * the request, `Connection`, and `Transfer-Encoding` where a request that may
 * have a body does not say how long it is. 93 and 6 are 99, which is under
 * the service's hundred. So `SERVICE_LINES - ADDED` is the first count
 * refused, and a request this lets through is never one the service's own
 * limit turns away: the refusal a caller meets is this one, with its reason.
 *
 * It holds for as long as the server this is given to keeps at least that
 * many lines (`maxHeadersCount` not set below it), and for as long as nothing
 * is added to what is sent on without `ADDED` being raised to match.
 */
const SERVICE_LINES = 100;
const ADDED = 6;
const CROWD = SERVICE_LINES - ADDED;

/** One header line: its name as it was written, and its value. */
type Line = readonly [name: string, value: string];

/** A request's header lines out of `rawHeaders`, which is a name, its value, the next name. */
const linesOf = (raw: readonly string[]): readonly Line[] =>
  raw.flatMap((name, at) => (at % 2 === 0 ? [[name, raw[at + 1] ?? ""] as const] : []));

/** Every value among some lines under one name, whatever its case, in the order they came. */
const valuesOf = (lines: readonly Line[], name: string): readonly string[] =>
  lines.filter(([written]) => written.toLowerCase() === name).map(([, value]) => value);

/**
 * The headers a request's own `Connection` lines name. Those are about the
 * connection the request arrived on too, by the sender's own word (RFC 9110,
 * 7.6.1), and go no further: every `Connection` line is read, and a name is
 * one name whatever its case.
 *
 * A caller can name any header there, a token's or a certificate's among
 * them. It is then not sent on, and the service takes the caller for nobody,
 * which is the right answer to somebody who asked for it to be dropped.
 */
const namedByConnection = (lines: readonly Line[]): readonly string[] =>
  valuesOf(lines, "connection")
    .flatMap((value) => value.split(","))
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");

/**
 * Where the request's body ends, as the service is told it: written here,
 * from how the body arrived, and left neither to a list nor to Node.
 *
 * A body that came in chunks goes on in chunks, and one that came with its
 * length goes on with that length. A request that said neither has no body,
 * and is sent with neither.
 *
 * Why it is not left alone. `Transfer-Encoding` is the connection's and is
 * never carried, and Node, sending a request, makes up for that only for the
 * methods it expects a body with. For `GET`, `HEAD`, `DELETE` and
 * `OPTIONS` it writes no length and no `Transfer-Encoding`, and then the
 * body after all, as it came. Tried: a `GET` under /api with a body in
 * chunks reached a Node server behind as two requests, the second made of
 * the body's own bytes, with whatever headers its sender had written there.
 * Nothing here had read them, so no list had been asked: a certificate's
 * subject written in that body was a header to the service. And its answer
 * went to whoever was next on the connection.
 *
 * The same came of a length that was let go: a request that named
 * `Content-Length` in its `Connection` had it dropped as the connection's,
 * and its body went on unmeasured. So what arrived is read here before
 * anything is dropped (`arrived`, and not what is left of it), and a caller
 * can have any header dropped that way but this one.
 *
 * Node's own server lets in one `Content-Length` at most, and none beside a
 * `Transfer-Encoding`. Were more than one ever to arrive, there is no one
 * length to believe, and the body goes on in chunks, which need none.
 */
const framed = (arrived: readonly Line[]): readonly Line[] => {
  const [length, ...more] = valuesOf(arrived, "content-length");
  const inChunks = valuesOf(arrived, "transfer-encoding").length > 0 || more.length > 0;

  return inChunks
    ? [["Transfer-Encoding", "chunked"]]
    : length === undefined
      ? []
      : [["Content-Length", length]];
};

/**
 * Whether a request brings a body, by its own header lines: it says a
 * `Transfer-Encoding`, or a `Content-Length` that is not nothing. Read
 * from the lines as they arrived, as `framed` reads them and for its
 * reason: a header a caller has named in `Connection` is still what says
 * how much they are sending.
 *
 * More than one length is a body too. Node's own server lets in one at
 * most, and were two ever to arrive there is no saying how much follows.
 */
const bringsBody = (raw: readonly string[]): boolean => {
  const arrived = linesOf(raw);
  const lengths = valuesOf(arrived, "content-length");

  return (
    valuesOf(arrived, "transfer-encoding").length > 0 ||
    lengths.length > 1 ||
    lengths.some((length) => !/^0+$/.test(length.trim()))
  );
};

/**
 * Says how an answer leaves its connection: closed, when the answer begins
 * before the request's body has arrived to its end. Called once for each
 * request, before anything is answered.
 *
 * Nearly every answer this server gives of its own is such a one: a write
 * from another site (403), a write to the app (405), too many header lines
 * (431), a file, the page, its own health. None of them reads what the request brought. And one handed on
 * from the service is, when the service refused before reading (401, 413),
 * which it says by closing its own connection to here. That closing is
 * about the connection between this server and the service, and is not
 * carried to the caller's (`carried`), so nothing told the caller's.
 *
 * What is left of such a body is still on its way down a connection that
 * whatever stands in front (a load balancer, an ingress) keeps, and sends
 * the next caller's request down. Kept open, Node reads that request as the
 * rest of the body and throws it away, and its caller waits for an answer
 * that never comes. Tried: a hundred uploads refused early beside a hundred
 * plain requests, through a client that keeps its connections, left six of
 * the hundred unanswered. A request sent behind the body without waiting
 * was swallowed, and the one after it answered in its place. And a caller
 * who stopped mid-body was sent a 408 minutes later, on a connection that
 * by then was somebody else's.
 *
 * So every request that brings a body starts out as one whose answer
 * closes, and stops being one when its body has been read to the end with
 * nothing yet answered, which is what handing it to the service (`pass`)
 * does for a service that reads it. It is settled where Node settles it
 * (`shouldKeepAlive`), and not by a header: `closing`, in the service's
 * `src/timeout.ts`, is the same thing for the same reason and says why at
 * length, and what it costs. In short: a caller refused while still sending
 * a large body may see the connection reset before the refusal, and nobody
 * else's answer goes astray.
 */
const closesEarly = (request: IncomingMessage, response: ServerResponse): void => {
  const asked = response.shouldKeepAlive;

  // Node's own, and so written to: there is no other way to tell it.
  Object.assign(response, { shouldKeepAlive: false });
  request.once("end", () => {
    // Read whole, with no answer begun: as good as a request that brought
    // no body, and kept if the caller asked for that.
    if (!response.headersSent) Object.assign(response, { shouldKeepAlive: asked });
  });
};

/** Where a request came from, as this server knows it and not as the request says. */
export type CameFrom = Readonly<{
  /** The service's own host, which the request is now addressed to. */
  to: string;
  /** The address at the other end of the connection, where there is one. */
  peer: string | undefined;
  /** Whether that connection is encrypted here. */
  proto: "http" | "https";
}>;

/**
 * The header lines the service is sent, in `rawHeaders` form, given the ones
 * that arrived. Node's `request` takes them in that form and writes each as
 * it is given: asked over a socket, a stand-in service read back every line,
 * repeats and all, in order and spelled as written, with nothing added but
 * `Connection`. It adds no `Host` to lines given this way, so the one here
 * is the only one, and it is not left to say where the body ends: `framed`
 * says that, on the line after `Host`, and says why.
 *
 * Of what arrived, the lines of a header that `sendsOn` names are carried as
 * they are, and every other line is dropped. Never carried, whatever
 * `sendsOn` holds, are the headers of the connection and the ones the
 * request's `Connection` names: a caller can have any header dropped that
 * way and none let through. Nor is the body's length, which is written
 * here whatever a list or a `Connection` says. Nor are the four this writes:
 *
 *   - `Host` is the service's. What the request asked for is in
 *     `X-Forwarded-Host`, when it said so once. A request that named two
 *     hosts named none, and this does not choose.
 *   - `X-Forwarded-For` is one line: what arrived under that name, each line
 *     in turn, and then the address this was reached from. Everything before
 *     the last is somebody's word and may be the caller's own. The last is
 *     the one thing in it this knows.
 *   - `X-Forwarded-Proto` is what arrived when exactly one line did, which
 *     is a proxy in front saying how it was reached, and otherwise how this
 *     was: none, or more than one, says nothing that can be gone by.
 *
 * Nothing in this project decides anything from those three. The app reads
 * none of them, and the service reads one, for a log and for nothing else:
 * the end of `X-Forwarded-For` is copied into the record of a request, under
 * a name that says a header said it (`claimed.forwardedFor`). It is read
 * from the right, which is the end this writes at: the addresses it ends
 * with, five at most. So the address this was reached from is on record
 * whatever the caller sent to go ahead of it, of any length and of any
 * bytes: this sends on what arrived as it arrived, and to the service a
 * part that is no address is only where what it keeps begins. They are
 * there for that, and for whoever comes to need them, who should know that
 * only a proxy that writes over them makes them true. Nobody is let in, kept
 * out or sent anywhere on their word.
 *
 * Apart from `pass`, which sends them, so that a test can read them.
 */
export const sentOn = (
  raw: readonly string[],
  from: CameFrom,
  sendsOn: readonly string[],
): readonly string[] => {
  const arrived = linesOf(raw);
  const left = [...OF_THE_CONNECTION, ...namedByConnection(arrived)];
  // What goes no further is taken off before anything is read from the
  // rest: a line the sender called the connection's says nothing about where
  // the request came from either.
  const kept = arrived.filter(([name]) => !left.includes(name.toLowerCase()));
  const hosts = valuesOf(arrived, "host");
  const protos = valuesOf(kept, "x-forwarded-proto");
  const [host = ""] = hosts.length === 1 ? hosts : [];
  const [proto = from.proto] = protos.length === 1 ? protos : [];
  // On the list, and not one of this server's own: `sendingOn` lets none of
  // those four onto a list, and a list made some other way is held to the
  // same here, so that there is one line of each whatever it says.
  const named = (name: string): boolean =>
    sendsOn.includes(name) && !ITS_OWN.includes(name) && !OF_THE_BODYS_END.includes(name);

  return [
    ["Host", from.to] as const,
    ...framed(arrived),
    ...kept.filter(([name]) => named(name.toLowerCase())),
    [
      "X-Forwarded-For",
      [...valuesOf(kept, "x-forwarded-for"), from.peer ?? ""]
        .filter((address) => address !== "")
        .join(", "),
    ] as const,
    ["X-Forwarded-Host", host] as const,
    ["X-Forwarded-Proto", proto] as const,
  ].flat();
};

/** What comes of setting out to ask the service: a request under way, or none. */
type Asked =
  Readonly<{ kind: "asking"; outgoing: ClientRequest }> | Readonly<{ kind: "unaskable" }>;

/**
 * Starts the request to the service. Node writes the header lines as this is
 * called and throws on one it will not write: a character that is not a byte,
 * a control character. Its own server lets no such line in, so none arrives
 * here, unless the server this is given to was told to be lenient about what
 * it reads (`insecureHTTPParser`). A throw there would take the process down
 * for one caller's request, so it is caught at this one place and is an
 * answer like any other.
 */
const asking = (settings: FrontSettings, path: string, request: IncomingMessage): Asked => {
  const { api } = settings;

  try {
    return {
      kind: "asking",
      outgoing: (api.protocol === "https:" ? overHttps : overHttp)({
        // Each part given by name. The path is the request's own text, and is
        // never resolved against an address: `//elsewhere/` is then a strange
        // path of the service's, and not somewhere else to ask.
        protocol: api.protocol,
        hostname: api.hostname,
        port: api.port,
        path: `${api.pathname.replace(/\/$/, "")}${path}`,
        method: request.method,
        headers: sentOn(
          request.rawHeaders,
          {
            to: api.host,
            peer: request.socket.remoteAddress,
            proto: "encrypted" in request.socket ? "https" : "http",
          },
          settings.sendsOn,
        ),
      }),
    };
  } catch {
    return { kind: "unaskable" };
  }
};

/**
 * The methods that ask and change nothing (RFC 9110, 9.2.1), which are the
 * ones that may be asked twice.
 */
const ONLY_ASKS = ["GET", "HEAD", "OPTIONS"];

/** What a request written to a connection the other side has closed fails with. */
const CLOSED_UNDER = ["ECONNRESET", "EPIPE"];

/**
 * Whether a request to the service failed for the connection it was sent on
 * and for nothing the service made of it: a connection this server had kept
 * from an earlier request, closed at the other end by the time this one was
 * written to it.
 *
 * The service closes a connection on which it refused a request before
 * reading the body (`closing`, in its `src/timeout.ts`), and this server
 * keeps its connections to the service, as Node does unless told not to. So
 * there is a moment in which a connection is closed there and still held
 * here, and the next request to be handed it fails. Node's own page for
 * `reusedSocket` describes it and says to ask again.
 */
const closedUnder = (outgoing: ClientRequest, cause: unknown): boolean =>
  outgoing.reusedSocket &&
  CLOSED_UNDER.includes(String((cause as Readonly<{ code?: unknown }>).code));

/** Which time a request is being handed to the service. */
type Asking = "first" | "again";

/**
 * Hands a request to the service and its answer back, as they come: nothing
 * is read into memory, so a large upload or a long list passes through at the
 * pace of the slower side.
 */
const pass = (
  settings: FrontSettings,
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  time: Asking = "first",
): void => {
  const asked = asking(settings, path, request);

  if (asked.kind === "unaskable") {
    return sendJson(
      response,
      400,
      { message: "The request's headers cannot be sent on to the service." },
      request.method === "HEAD",
    );
  }

  const { outgoing } = asked;

  outgoing.setTimeout(settings.patienceMs, () => {
    outgoing.destroy(new Error("The service took too long to answer."));
  });

  outgoing.on("response", (answer) => {
    response.writeHead(answer.statusCode ?? 502, carried(answer.headers));
    answer.pipe(response);
    // The service went in the middle of its answer, and without a fault on
    // the connection: it closed, as a process that is stopped closes. Nothing
    // says so but this. No error is raised for it (`outgoing` has one only
    // for a connection that broke), and `pipe` ends what it writes to only
    // when what it reads ends, which this never does. As measured, the
    // caller was left waiting for the rest for as long as it cared to. So
    // the answer is cut short, which is what happened, and the caller's
    // client reads that as "not the answer".
    answer.on("close", () => {
      if (!answer.complete) response.destroy();
    });
  });

  // The service is not there, or went quiet. If nothing has been sent, the
  // browser is told so in a form the app's client reads as "not the answer".
  // If an answer was under way, it is cut short, which is what happened.
  //
  // One 502 from here is not the service being away. The service closes a
  // connection on which it refused a request before reading the body (401,
  // 413: `closing`, in `src/timeout.ts`), and an upload still being sent on
  // it then fails here, at times before the refusal has been read. The
  // browser is told 502 where the service said 401. As measured, 200 uploads
  // and twenty at a time: never at 100 kB and under, often above it, and at
  // 1 MB the service's own answer came back 9 times of 200. Nothing was
  // carried out either way. What the closing is for is everybody else: kept
  // open, that connection is handed the next caller's request with the rest
  // of the upload still on it, and 99 to 132 of 200 requests sent beside
  // such uploads were answered 502, one of them with an answer meant for
  // another. Closed, 198 to 200 of the 200 are answered rightly.
  //
  // And one failure is not told at all: a request that only asks, brought no
  // body, and met a connection the service had already closed (`closedUnder`)
  // is asked once more, on a connection of its own, and its caller never
  // knows. Once, since a second failure is no longer that moment. Only one
  // that asks, since nothing here can tell a connection closed before a
  // request from one closed after the service acted on it, and a create
  // asked twice may be made twice. And only for a caller who is still
  // there: this is also where a request ends that was let go because its
  // caller went.
  outgoing.on("error", (cause) => {
    if (response.headersSent) {
      response.destroy();
    } else if (
      time === "first" &&
      !response.destroyed &&
      ONLY_ASKS.includes(request.method ?? "") &&
      !bringsBody(request.rawHeaders) &&
      closedUnder(outgoing, cause)
    ) {
      pass(settings, path, request, response, "again");
    } else {
      sendJson(
        response,
        502,
        { message: "The service did not answer." },
        request.method === "HEAD",
      );
    }
  });

  // Whoever asked has gone: the service is not left working for nobody.
  response.on("close", () => {
    if (!response.writableFinished) outgoing.destroy();
  });

  // And a body that stopped arriving before its end, which is what closing
  // after an early answer makes of it (`closesEarly`): the request to the
  // service is half written and never will be whole, so its connection is
  // let go and not handed back to be used for another.
  request.on("close", () => {
    if (!request.complete) outgoing.destroy();
  });

  // Asked again, there is nothing to carry: it is asked again only where
  // the request brought no body, and its end has been and gone.
  if (time === "first") {
    request.pipe(outgoing);
  } else {
    outgoing.end();
  }
};

/** What listens: every request, to its answer. For `createServer`. */
export const front =
  (settings: FrontSettings) =>
  (request: IncomingMessage, response: ServerResponse): void => {
    const method = request.method ?? "GET";
    const head = method === "HEAD";
    const answer = answerTo(
      settings.app,
      method,
      request.url ?? "/",
      String(request.headers.accept ?? ""),
      request.rawHeaders.length / 2,
    );

    // Whatever sends requests here is told, on each, to open a new connection
    // next time: this process is on its way out.
    if (settings.leaving()) response.setHeader("connection", "close");
    // Or to open a new one because this one still has a body on its way:
    // nothing to settle where every answer closes already.
    if (!settings.leaving() && bringsBody(request.rawHeaders)) closesEarly(request, response);

    Object.entries(ALWAYS).forEach(([name, value]) => response.setHeader(name, value));

    // A write that a browser says a page of another site had it send, to
    // whatever path: answered here, and the service is not asked. Ahead of
    // every other answer, so that such a request is told this and learns
    // nothing else of what is at the address. See `src/cross-site.ts`.
    if (fromElsewhere(method, request.rawHeaders)) {
      return sendJson(response, REFUSED_STATUS, REFUSED, head);
    }
    // And a request to the service's tools that a browser sent, from any
    // page and by any method: answered here as the tools would answer it,
    // since the two headers they would go by are not sent on.
    if (toolsFromAPage(request.url ?? "/", request.rawHeaders)) {
      return sendJson(response, NOT_FOR_A_PAGE_STATUS, NOT_FOR_A_PAGE, head);
    }

    switch (answer.kind) {
      case "passed":
        return pass(settings, answer.path, request, response);
      case "crowded":
        return sendJson(
          response,
          431,
          {
            message: `The request has too many header lines to be handed to the service: ${CROWD} or more are refused.`,
          },
          head,
        );
      case "health":
        return sendJson(response, 200, { status: "ok" }, head);
      case "file":
        return sendFile(request, response, answer.file, head);
      case "page": {
        const nonce = randomBytes(18).toString("base64");

        return send(
          response,
          200,
          {
            "content-security-policy": policyFor(nonce, settings.speaksTo),
            "content-type": TYPES[".html"] ?? "",
            // The number is for this answer and no other, so the page is
            // asked for again each time. It is small: the app is in the files
            // it names, which are kept.
            "cache-control": "no-store",
          },
          pageFor(settings.app.page, nonce, settings.told),
          head,
        );
      }
      case "missing":
        return sendJson(response, 404, { message: "There is nothing at this address." }, head);
      case "read-only":
        return sendJson(
          response,
          405,
          { message: "The app can only be read. Requests to the service go under /api." },
          head,
          { allow: "GET, HEAD" },
        );
    }
  };

/**
 * How `server` is stopped, so that stopping ends. What is returned stops it:
 * no more connections are taken, and the promise resolves when every one
 * there was has closed.
 *
 * Left to Node, that can be never. Its `close` stops listening, closes the
 * connections nothing has been asked on, and waits for the rest. It also
 * stops the check that bounds how long a request may take to arrive, there
 * and then, so a client that has sent half of a request's header lines is
 * waited for with no limit at all, and so (on Node 22) is one that has
 * connected and sent nothing. What Node leaves open is closed here, in two
 * steps:
 *
 * - When nothing that was handed over is still being answered, every
 *   connection left is closed as it is. All that can be left by then is a
 *   client that has not finished asking, and that is not waited for.
 * - When `milliseconds` have passed, every connection left is closed,
 *   whatever is on it. That is as long as the service is waited for, so the
 *   service has answered by then or been given up on. What is cut off is
 *   something still passing through after all that time: a long upload, a
 *   long answer, or one its client is not reading.
 *
 * The service stops the same way (`stoppedWithin`, in its `src/timeout.ts`).
 *
 * What is being answered is counted from the first request on, so this is
 * called when the server is made and not when it is stopped. A request is
 * being answered from the moment Node hands it over until its answer has
 * been written or its connection has gone, and the connection is listened
 * to as well as the answer: an answer still waiting its turn behind another
 * on the same connection is not always told when that connection goes.
 */
export const stoppedWithin = (server: Server, milliseconds: number): (() => Promise<void>) => {
  const answering = new Set<ServerResponse>();
  const told = new AbortController();
  // Asked when the stop begins and each time an answer ends.
  const cut = (): void => {
    if (told.signal.aborted && answering.size === 0) server.closeAllConnections();
  };

  server.prependListener("request", (request: IncomingMessage, response: ServerResponse) => {
    const over = (): void => {
      request.socket.off("close", over);
      answering.delete(response);
      cut();
    };

    answering.add(response);
    response.once("close", over);
    request.socket.once("close", over);
  });

  return () =>
    new Promise<void>((stopped) => {
      const last = setTimeout(() => server.closeAllConnections(), milliseconds);

      told.abort();
      // Resolved either way: a server stopped twice says the second time
      // that it is not running, which is what was asked of it.
      server.close(() => {
        clearTimeout(last);
        stopped();
      });
      cut();
    });
};
