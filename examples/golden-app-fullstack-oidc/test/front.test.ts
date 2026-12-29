import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { Agent, createServer, request as overHttp } from "node:http";
import type { IncomingHttpHeaders, RequestListener, Server, ServerOptions } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  NOT_FOR_A_PAGE,
  SENT_ON,
  answerTo,
  front,
  pageFor,
  policyFor,
  readBuiltApp,
  sendingOn,
  sentOn,
  stoppedWithin,
  toolsFromAPage,
} from "../src/front";
import type { BuiltApp, FrontSettings } from "../src/front";
import { listeningFrom, sentOnFrom, speaksTo, unusable } from "../src/front-settings";

// What a browser meets once the app is deployed (`src/front.ts`): asked over
// HTTP, as a browser asks, with a stand-in where the service would be so that
// what reaches the service can be read back.

const PAGE = `<!doctype html>
<html>
  <head>
    <title>An app</title>
  </head>
  <body><div id="root"></div></body>
</html>
`;

const SCRIPT = `console.log("${"the app ".repeat(200)}");`;

/** An app as a build leaves one, written to a folder of its own. */
const builtIn = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), "front-"));

  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "assets"));
  Object.entries(files).forEach(([path, content]) => writeFileSync(join(root, path), content));

  return root;
};

const built = (): BuiltApp => {
  const read = readBuiltApp(
    builtIn({
      "index.html": PAGE,
      "assets/index-abc123.js": SCRIPT,
      "assets/logo-def456.png": "not really a picture",
      "robots.txt": "User-agent: *\nDisallow: /\n",
    }),
  );

  if (read.kind !== "read") throw new Error(read.why);

  return read.app;
};

const listening = (
  listener: RequestListener,
  options: ServerOptions = {},
): Promise<Readonly<{ at: string; server: Server }>> =>
  new Promise((resolve) => {
    const server = createServer(options, listener);

    onTestFinished(
      () =>
        new Promise<void>((closed) => {
          server.close(() => closed());
          server.closeAllConnections();
        }),
    );
    server.listen(0, "127.0.0.1", () => {
      resolve({ at: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server });
    });
  });

/** What reached the service, as it saw it. */
type Reached = Readonly<{
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  /**
   * Its header lines as they arrived, a name and then its value: what the
   * service decides who is calling from. `headers` is the same put together
   * by Node, in which two of one name can no longer be told from one.
   */
  raw: readonly string[];
  body: string;
}>;

/**
 * Where the service would be: answers with what it was asked. `asked` is
 * called for each request that gets this far, for a test of one that must
 * not.
 */
const service = (asked: () => void = () => undefined): Promise<Readonly<{ at: string }>> =>
  listening((request, response) => {
    asked();
    void text(request).then((body) => {
      const reached: Reached = {
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        raw: request.rawHeaders,
        body,
      };
      const said = JSON.stringify(reached);

      response.writeHead(request.url === "/teapot" ? 418 : 200, {
        "content-type": "application/json",
        // Said, so that the answer is not sent in chunks, which whoever
        // reads it off a socket by hand (`inBytes`) would have to undo.
        "content-length": Buffer.byteLength(said),
        "x-from-the-service": "yes",
      });
      response.end(said);
    });
  });

const staged = async (
  settings: Partial<FrontSettings> = {},
): Promise<Readonly<{ at: string; service: string }>> => {
  const behind = await service();
  const { at } = await listening(
    front({
      app: built(),
      api: new URL(behind.at),
      told: {},
      speaksTo: [],
      // What every project's service is sent and nothing more, unless a test
      // says: no header that says who is calling, and none of a test's own.
      sendsOn: SENT_ON,
      patienceMs: 2000,
      leaving: () => false,
      ...settings,
    }),
  );

  return { at, service: behind.at };
};

/**
 * The list a front is given when these headers are named to it beside its
 * own few, made the way `src/web-server.ts` has it made. A name of a test's
 * that could not be sent on fails the test with the line that says why.
 */
const naming = (...names: readonly string[]): readonly string[] => {
  const list = sendingOn(names.map((name) => ({ name, by: "A test" })));

  if (list.kind === "invalid") throw new Error(list.problems.join("\n"));

  return list.names;
};

const asPage = { headers: { accept: "text/html,application/xhtml+xml" } };

/**
 * A request written out by hand and sent down a socket, and its answer read
 * to the end. For what `fetch` will not send: one header twice, a name in a
 * case of the asker's choosing, a thousand lines, an exact count of them.
 * Nothing is added to what is given, so the lines given are the lines that
 * arrive.
 *
 * The answer ends where the connection does. So the request either asks for
 * that (`CLOSING`, which is one line of its own) or is HTTP/1.0, where it is
 * what happens anyway.
 */
const inBytes = async (
  at: string,
  start: string,
  lines: readonly string[],
  /** What follows the lines, as it is: a body, framed however the lines say. */
  after = "",
): Promise<Readonly<{ status: number; head: string; body: string }>> => {
  const socket = connect(Number(new URL(at).port), "127.0.0.1");

  onTestFinished(() => {
    socket.destroy();
  });
  socket.write(`${[start, ...lines, "", ""].join("\r\n")}${after}`);

  const [head = "", ...body] = (await text(socket)).split("\r\n\r\n");

  return { status: Number(head.split(" ")[1]), head, body: body.join("\r\n\r\n") };
};

/** Who the request is for, as a browser or a proxy says it. One line. */
const ASKING = "Host: app.test";

/** Asks for the connection to be closed after the answer. One line. */
const CLOSING = "Connection: close";

/** Header lines that say nothing, to make a number up. */
const filler = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, at) => `F${at}: 1`);

/** The names of those lines, for a front that is to send every one of them on. */
const fillers = (count: number): readonly string[] =>
  filler(count).map((line) => line.split(":")[0] ?? "");

/** `rawHeaders` as lines, less the one Node's client writes about its own connection. */
const linesOf = (raw: readonly string[]): readonly string[] =>
  raw
    .flatMap((name, at) => (at % 2 === 0 ? [`${name}: ${raw[at + 1] ?? ""}`] : []))
    .filter((line) => !line.startsWith("Connection: "));

/**
 * A front with a service behind it that says when it is asked anything.
 * `named` is what the front was told to send on beside its own few: nothing,
 * unless a test says.
 */
const watched = async (
  ...named: readonly string[]
): Promise<Readonly<{ at: string; to: string; asked: () => number }>> => {
  const asked = vi.fn();
  const behind = await service(asked);
  const { at } = await staged({ api: new URL(behind.at), sendsOn: naming(...named) });

  return { at, to: new URL(behind.at).host, asked: () => asked.mock.calls.length };
};

describe("which answer a request gets", () => {
  it("refuses a request for the service by how many header lines it arrived with, and no other request", () => {
    const app: BuiltApp = { page: PAGE, files: {} };

    expect(answerTo(app, "GET", "/api/tasks", "", 93)).toEqual({ kind: "passed", path: "/tasks" });
    expect(answerTo(app, "GET", "/api/tasks", "", 94)).toEqual({ kind: "crowded" });
    expect(answerTo(app, "POST", "/api", "", 2000)).toEqual({ kind: "crowded" });
    expect(answerTo(app, "GET", "/tasks", "text/html", 2000)).toEqual({ kind: "page" });
    expect(answerTo(app, "GET", "/health", "", 2000)).toEqual({ kind: "health" });
  });

  // Decided from the list of what was built and nothing else, so a list is
  // all this needs: no folder, and nothing listening.
  const some = { type: "text/plain; charset=utf-8", body: Buffer.from(""), lasting: false };
  const app: BuiltApp = {
    page: PAGE,
    files: { "/assets/index-abc123.js": some, "/robots.txt": some },
  };
  const kind = (method: string, url: string, accept?: string): string =>
    answerTo(app, method, url, accept).kind;

  it("is the app's page wherever the app might have a page", () => {
    expect(kind("GET", "/", "text/html")).toBe("page");
    expect(kind("GET", "/tasks", "text/html")).toBe("page");
    expect(kind("GET", "/tasks/41?tab=notes", "text/html")).toBe("page");
    expect(kind("GET", "/index.html", "text/html")).toBe("page");
    // Asked for by something that names no kind it wants: a health checker, curl.
    expect(kind("GET", "/tasks")).toBe("page");
    // A record whose name has a dot in it is still a page to a browser visiting it.
    expect(kind("GET", "/files/report.final", "text/html")).toBe("page");
  });

  it("is a file where the build left one", () => {
    expect(kind("GET", "/assets/index-abc123.js")).toBe("file");
    expect(kind("HEAD", "/robots.txt")).toBe("file");
    expect(kind("GET", "/robots.txt?anything=at-all")).toBe("file");
  });

  it("is nothing, and not the page, for a file that is not there", () => {
    // A script answered with a page fails in the browser as a script that
    // does not parse. Answered 404 it fails as what it is.
    expect(kind("GET", "/assets/index-old999.js")).toBe("missing");
    expect(kind("GET", "/favicon.ico", "image/avif,image/webp,*/*")).toBe("missing");
  });

  // The build's folder is `/assets/`, and so is where a resource called Asset
  // has its pages: the list at `/assets`, a record at `/assets/<key>`. Under
  // that folder nothing used to be a page, whatever was asked, so a record's
  // address answered 404 on a reload, in a new tab and from a link, in the
  // built app and never while developing (Vite answers it with the page).
  it("is the app's page for a browser visiting an address under the build's own folder, where a resource called Asset has its pages", () => {
    const visiting = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    const visited = [
      "/assets",
      "/assets/3f0c9a52-6d1e-4c57-9b1a-0d2f6a1c7e55",
      "/assets/41",
      "/assets/41?tab=notes",
      "/assets/new",
      // A key with a dot in it, as `/files/report.final` is a page above.
      "/assets/srv-01.example.com",
      "/assets/report.final",
      "/assets/a%20key/with%2Fa%20slash",
    ];

    expect(visited.map((url) => [url, kind("GET", url, visiting)])).toEqual(
      visited.map((url) => [url, "page"]),
    );
    expect(kind("HEAD", "/assets/41", visiting)).toBe("page");
    // A file the build left is still that file, to a visit as to anything.
    expect(kind("GET", "/assets/index-abc123.js", visiting)).toBe("file");
  });

  it("is still nothing under the build's folder for whatever loads a file: a script, a stylesheet, a picture, something that names no kind", () => {
    // What a browser says it wants when a page loads each, and none says HTML.
    const loading = [
      "",
      "*/*",
      "text/css,*/*;q=0.1",
      "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      "application/json",
    ];
    const gone = ["/assets/index-old999.js", "/assets/index-old999.css", "/assets/41", "/assets/"];
    const asked = gone.flatMap((url) => loading.map((accept) => [url, accept] as const));

    expect(asked.map(([url, accept]) => [url, accept, kind("GET", url, accept)])).toEqual(
      asked.map(([url, accept]) => [url, accept, "missing"]),
    );
  });

  it("never looks anywhere a request points to", () => {
    // Nothing is looked up on the disk at all: these are just names that are
    // not in the list.
    expect(kind("GET", "/../package.json")).toBe("missing");
    expect(kind("GET", "/assets/../../package.json")).toBe("missing");
    expect(kind("GET", "/%2e%2e/%2e%2e/etc/passwd", "*/*")).toBe("page");
    expect(kind("GET", "/constructor")).toBe("page");
    expect(kind("GET", "/__proto__")).toBe("page");
  });

  it("is the service's for everything under /api, whatever the method, with the prefix taken off", () => {
    expect(answerTo(app, "GET", "/api/tasks?limit=2")).toEqual({
      kind: "passed",
      path: "/tasks?limit=2",
    });
    expect(answerTo(app, "DELETE", "/api/tasks/41")).toEqual({ kind: "passed", path: "/tasks/41" });
    expect(answerTo(app, "GET", "/api")).toEqual({ kind: "passed", path: "/" });
    expect(answerTo(app, "GET", "/api?x=1")).toEqual({ kind: "passed", path: "/?x=1" });
    // Something that only starts the same is the app's.
    expect(kind("GET", "/apiary", "text/html")).toBe("page");
  });

  it("is a refusal for anything but reading, outside /api", () => {
    expect(kind("POST", "/tasks")).toBe("read-only");
    expect(kind("DELETE", "/assets/index-abc123.js")).toBe("read-only");
  });

  it("is its own health, which says nothing of the service's", () => {
    expect(kind("GET", "/health")).toBe("health");
    expect(answerTo(app, "GET", "/api/health")).toEqual({ kind: "passed", path: "/health" });
  });
});

// The service's tools for an agent (`"mcp": "tools"`, at `/mcp`) answer no
// request that carries `Origin` or `Sec-Fetch-Site`: no page is a client of
// them. Those are the two headers this server reads and leaves behind, so
// behind it the service's rule never fired, and a page of the app's own
// origin, or one under a name made to point at it, could call the tools at
// `/api/mcp`. Whether a request is such a one is asked here.
describe("whether a request is one to the tools from a browser", () => {
  const sameOrigin = ["Host", "app.example", "Origin", "https://app.example"];
  const fetched = ["Host", "app.example", "Sec-Fetch-Site", "same-origin"];

  it("is one that carries either header a browser writes, whatever the header says", () => {
    const said: readonly (readonly string[])[] = [
      // The app's own page, as a browser writes it.
      [...sameOrigin, "Sec-Fetch-Site", "same-origin", "Content-Type", "application/json"],
      // A name made to point at this address: the browser takes it for the same.
      ["Host", "evil.example", "Origin", "http://evil.example", "Sec-Fetch-Site", "same-origin"],
      // One of the two is enough, and so is one that says nothing.
      sameOrigin,
      fetched,
      ["Host", "app.example", "Sec-Fetch-Site", "none"],
      ["Host", "app.example", "Origin", "null"],
      ["Host", "app.example", "origin", ""],
      ["Host", "app.example", "SEC-FETCH-SITE", "cross-site"],
    ];

    expect(said.map((raw) => toolsFromAPage("/api/mcp", raw))).toEqual(said.map(() => true));
  });

  it("is not one that a program sent, which is who the tools are for", () => {
    const programs: readonly (readonly string[])[] = [
      [],
      ["Host", "app.example", "Content-Type", "application/json", "Authorization", "Bearer x"],
      // A header that says the word in its value, or only begins as one of the two.
      ["Host", "app.example", "X-Note", "origin", "Origin-Trial", "x", "Sec-Fetch-Mode", "cors"],
    ];

    expect(programs.map((raw) => toolsFromAPage("/api/mcp", raw))).toEqual(
      programs.map(() => false),
    );
  });

  it("is one however the address of the tools is spelt, for a service that may read the spelling as the address", () => {
    const spelt = [
      "/api/mcp",
      "/api/mcp/",
      "/api/mcp?session=1",
      "/api/mcp/anything/under/it",
      "/api/MCP",
      "/api/Mcp/",
      "/api//mcp",
      "/api/./mcp",
      "/api/tasks/../mcp",
      "/api/%6dcp",
      "/api/%6Dcp",
      "/api/mcp%2Fmessages",
      "/api/\\mcp",
      "/api/mcp#x",
      // An escape that stands for nothing beside one that does: a framework
      // reads what it can, so this does too.
      "/api/%zz/../%6dcp",
      "/api/%6dcp/%zz",
    ];

    expect(spelt.map((url) => [url, toolsFromAPage(url, fetched)])).toEqual(
      spelt.map((url) => [url, true]),
    );
  });

  it("is no other request: the app's own pages go on asking the service everything else", () => {
    const others = [
      "/api/tasks",
      "/api/tasks/mcp",
      "/api/tasks?next=/mcp",
      "/api/mcps",
      "/api/mcp-notes/1",
      "/api/graphql",
      "/api",
      // And nothing of the app's own, which the service is never asked.
      "/mcp",
      "/tasks/mcp",
      "/apiary/mcp",
      "/api/%zz/mcp",
    ];

    expect(others.map((url) => [url, toolsFromAPage(url, fetched)])).toEqual(
      others.map((url) => [url, false]),
    );
  });
});

describe("what the service is sent", () => {
  const from = { to: "service.internal:3000", peer: "10.1.2.3", proto: "http" } as const;
  /**
   * The value under one name among what is sent, every line of it. `named`
   * is what the front was told to send on, which is nothing unless said:
   * what it writes itself it writes whatever it was told.
   */
  const sent = (
    raw: readonly string[],
    name: string,
    came: typeof from | object = {},
    named: readonly string[] = [],
  ) => {
    const lines = sentOn(raw, { ...from, ...came }, named);

    return lines.filter((_, at) => at % 2 === 1 && lines[at - 1] === name);
  };

  it("is the lines of the headers it was told of, in the form they arrived in, between its own", () => {
    expect(
      sentOn(["Host", "app.test", "X-A", "1", "x-a", "2", "Accept", "a, b", "X-A", "3"], from, [
        "x-a",
        "accept",
      ]),
    ).toEqual([
      ...["Host", "service.internal:3000"],
      ...["X-A", "1", "x-a", "2", "Accept", "a, b", "X-A", "3"],
      ...["X-Forwarded-For", "10.1.2.3"],
      ...["X-Forwarded-Host", "app.test"],
      ...["X-Forwarded-Proto", "http"],
    ]);
  });

  // The finding this is for: what was not named used to go on, and whatever
  // a caller wrote reached the service.
  it("is nothing of a header it was not told of, whatever the header says", () => {
    const arrived = [
      ...["Host", "app.test", "Content-Type", "application/json"],
      ...["Authorization", "Bearer a-token", "Cookie", "session=1"],
      ...["X-Client-Subject", "CN=SOMEBODY.ELSE,OU=STAFF,C=US"],
      ...["X-Amzn-Mtls-Clientcert-Subject", "CN=SOMEBODY.ELSE,OU=STAFF,C=US"],
      ...["X-Forwarded-Client-Cert", "Subject=CN=SOMEBODY.ELSE", "Forwarded", "for=10.0.0.9"],
      ...["X-Real-Ip", "10.0.0.9", "User-Agent", "a browser", "X-Anything", "at all"],
      ...["content-length", "2"],
    ];
    const its = [
      ...["X-Forwarded-For", "10.1.2.3", "X-Forwarded-Host", "app.test"],
      ...["X-Forwarded-Proto", "http"],
    ];

    // Told of nothing, it sends what it writes itself and no line more:
    // where the body ends is among what it writes.
    expect(sentOn(arrived, from, [])).toEqual([
      ...["Host", "service.internal:3000", "Content-Length", "2"],
      ...its,
    ]);
    // Told what every project's service is sent, it sends what says what the
    // body is, and nothing that says who is calling.
    expect(sentOn(arrived, from, SENT_ON)).toEqual([
      ...["Host", "service.internal:3000", "Content-Length", "2"],
      ...["Content-Type", "application/json"],
      ...its,
    ]);
    // A name is the whole name: one that starts or ends as a listed one is another header's.
    expect(
      sentOn(["Host", "app.test", "X-Client-Subject-2", "a", "My-X-Client-Subject", "b"], from, [
        "x-client-subject",
      ]),
    ).toEqual(["Host", "service.internal:3000", ...its]);
  });

  it("leaves behind what was about the connection, by the fixed names and by the request's own word, whatever it was told to send on", () => {
    expect(
      sentOn(
        [
          ...["Host", "app.test", "Connection", "keep-alive, X-Hop", "Keep-Alive", "timeout=5"],
          ...["X-Hop", "1", "TE", "trailers", "Upgrade", "h2c", "Transfer-Encoding", "chunked"],
          ...["Proxy-Authorization", "Basic eA==", "x-hop", "2", "CONNECTION", "X-Other"],
          ...["X-Other", "3", "X-Kept", "4"],
        ],
        from,
        // Every one of them named. A list made by `sendingOn` never names
        // the connection's own, and one that did would change nothing.
        [
          ...["x-hop", "x-other", "x-kept", "connection", "keep-alive", "te", "upgrade"],
          ...["transfer-encoding", "proxy-authorization"],
        ],
      ),
    ).toEqual([
      // The body came in chunks and goes on in chunks: that line is this
      // server's own, and not the one that arrived carried over.
      ...["Host", "service.internal:3000", "Transfer-Encoding", "chunked", "X-Kept", "4"],
      ...["X-Forwarded-For", "10.1.2.3", "X-Forwarded-Host", "app.test"],
      ...["X-Forwarded-Proto", "http"],
    ]);
  });

  // Where a body ends is what tells the service one request from the next.
  // `framed`, in `src/front.ts`, says what came of leaving it to Node.
  describe("where the body ends", () => {
    const its = [
      ...["X-Forwarded-For", "10.1.2.3", "X-Forwarded-Host", "app.test"],
      ...["X-Forwarded-Proto", "http"],
    ];
    const framing = (...arrived: readonly string[]): readonly string[] =>
      sentOn(["Host", "app.test", ...arrived], from, []).slice(2, -its.length);

    it("is said in chunks for a body that came in chunks, by its length for one that came by that, and not at all where there is none", () => {
      expect(framing()).toEqual([]);
      expect(framing("Transfer-Encoding", "chunked")).toEqual(["Transfer-Encoding", "chunked"]);
      expect(framing("transfer-encoding", "gzip, chunked")).toEqual([
        "Transfer-Encoding",
        "chunked",
      ]);
      expect(framing("content-length", "12")).toEqual(["Content-Length", "12"]);
      expect(framing("Content-Length", "0")).toEqual(["Content-Length", "0"]);
    });

    it("is said whatever the request calls the connection's: a caller has any header dropped that way but this", () => {
      expect(framing("Content-Length", "12", "Connection", "content-length")).toEqual([
        "Content-Length",
        "12",
      ]);
      expect(framing("Connection", "Transfer-Encoding", "Transfer-Encoding", "chunked")).toEqual([
        "Transfer-Encoding",
        "chunked",
      ]);
    });

    it("is said once, by this, whatever a list names", () => {
      expect(
        sentOn(["Host", "app.test", "Content-Length", "12"], from, [
          "content-length",
          "transfer-encoding",
        ]),
      ).toEqual(["Host", "service.internal:3000", "Content-Length", "12", ...its]);
    });

    it("is in chunks where two lengths arrived, since there is no one length to believe", () => {
      expect(framing("Content-Length", "2", "Content-Length", "200")).toEqual([
        "Transfer-Encoding",
        "chunked",
      ]);
      expect(framing("Content-Length", "2", "Transfer-Encoding", "chunked")).toEqual([
        "Transfer-Encoding",
        "chunked",
      ]);
    });
  });

  it("writes one line of each of its own, whatever it was told to send on", () => {
    const told = ["host", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"];

    expect(
      sentOn(
        [
          ...["Host", "app.test", "X-Forwarded-For", "203.0.113.7"],
          ...["X-Forwarded-Host", "elsewhere.example", "X-Forwarded-Proto", "https"],
        ],
        from,
        told,
      ),
    ).toEqual([
      ...["Host", "service.internal:3000"],
      ...["X-Forwarded-For", "203.0.113.7, 10.1.2.3"],
      ...["X-Forwarded-Host", "app.test"],
      ...["X-Forwarded-Proto", "https"],
    ]);
  });

  it.each([
    { said: "nothing was said", raw: [], is: ["10.1.2.3"] },
    {
      said: "a proxy said",
      raw: ["X-Forwarded-For", "203.0.113.7"],
      is: ["203.0.113.7, 10.1.2.3"],
    },
    {
      said: "it was said on two lines",
      raw: ["x-forwarded-for", "203.0.113.7, 198.51.100.2", "X-FORWARDED-FOR", "10.0.0.9"],
      is: ["203.0.113.7, 198.51.100.2, 10.0.0.9, 10.1.2.3"],
    },
    { said: "it was said and was empty", raw: ["X-Forwarded-For", ""], is: ["10.1.2.3"] },
    {
      // Not read, as nothing else of that line is: it was for the hop before.
      said: "the request called it the connection's",
      raw: ["X-Forwarded-For", "203.0.113.7", "Connection", "x-forwarded-for"],
      is: ["10.1.2.3"],
    },
  ])("says who a request came from in one line, where $said", ({ raw, is }) => {
    expect(sent(raw, "X-Forwarded-For")).toEqual(is);
  });

  it.each([
    { said: "nothing was said", raw: [], is: ["http"] },
    { said: "one proxy said", raw: ["X-Forwarded-Proto", "https"], is: ["https"] },
    {
      said: "two things were said",
      raw: ["X-Forwarded-Proto", "https", "x-forwarded-proto", "https"],
      is: ["http"],
    },
  ])("says how it was reached in one line, where $said", ({ raw, is }) => {
    expect(sent(raw, "X-Forwarded-Proto")).toEqual(is);
  });

  it("says how it was itself reached where no one line said otherwise", () => {
    expect(sent([], "X-Forwarded-Proto", { proto: "https" })).toEqual(["https"]);
    expect(
      sent(["X-Forwarded-Proto", "http", "X-Forwarded-Proto", "http"], "X-Forwarded-Proto", {
        proto: "https",
      }),
    ).toEqual(["https"]);
  });

  it("names the host that was asked for only when one was, and never as the request says it was forwarded", () => {
    expect(sent(["Host", "app.test"], "X-Forwarded-Host")).toEqual(["app.test"]);
    expect(sent(["Host", "app.test", "host", "other.test"], "X-Forwarded-Host")).toEqual([""]);
    expect(
      sent(["Host", "app.test", "X-Forwarded-Host", "elsewhere.example"], "X-Forwarded-Host"),
    ).toEqual(["app.test"]);
    // And the service is asked as itself, whatever host was asked for.
    expect(sent(["Host", "app.test", "HOST", "other.test"], "Host")).toEqual([
      "service.internal:3000",
    ]);
  });

  it("says who it came from as nobody where the connection has no other end to name", () => {
    expect(sent([], "X-Forwarded-For", { peer: undefined })).toEqual([""]);
  });
});

describe("the page, as it is served", () => {
  it("is told what its styles must carry and what the settings say, before the head ends", () => {
    const page = pageFor(PAGE, "abc+/=", { "oidc-issuer": "https://sso.example/realms/app" });

    expect(page).toContain('<meta name="csp-nonce" content="abc+/=" />');
    expect(page).toContain('<meta name="oidc-issuer" content="https://sso.example/realms/app" />');
    expect(page.indexOf("oidc-issuer")).toBeLessThan(page.indexOf("</head>"));
    expect(page).toContain('<div id="root"></div>');
  });

  it("cannot be written into by a setting", () => {
    const page = pageFor(PAGE, "n", { said: '"><script>alert(1)</script>' });

    expect(page).not.toContain("<script>");
    expect(page).toContain("&#34;&#62;&#60;script&#62;");
  });

  it("is let load scripts from here only, and styles from here or carrying its number", () => {
    const policy = policyFor("abc123", ["https://sso.example"]);

    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("style-src 'self' 'nonce-abc123';");
    expect(policy).toContain("connect-src 'self' https://sso.example;");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe");
    expect(policy).not.toContain("*");
  });

  it("may speak to the origins its deployment adds, and no others", () => {
    expect(speaksTo({ WEB_CONNECT: " https://maps.example   https://files.example " })).toEqual(
      expect.arrayContaining(["https://maps.example", "https://files.example"]),
    );
    expect(policyFor("n", speaksTo({}))).toContain("connect-src 'self';");
  });

  it("is refused what its deployment adds that is not an origin, before any of it is in a policy", () => {
    expect(unusable({})).toEqual([]);
    expect(
      unusable({
        WEB_CONNECT:
          " https://maps.example  wss://live.example:8443 https://*.files.example http://10.0.0.7:9090\n",
      }),
    ).toEqual([]);

    // What ends one instruction of a policy and begins another: a line for
    // each piece, and the first names what was written.
    const another = unusable({ WEB_CONNECT: "https://maps.example; frame-ancestors *" });

    expect(another).toHaveLength(3);
    expect(another[0]).toContain('WEB_CONNECT lists "https://maps.example;". It is the origins');

    // And everything else an origin is not: a path, a name and a password, a
    // word of the policy's own, a character a header cannot carry. Held to
    // the letters the Rust program that serves an app holds one to, so the
    // first few are refused too: one setting, one meaning.
    [
      "http://[::1]:9090",
      "https://files.example:*",
      "https://files.example:65536",
      "HTTPS://files.example",
      "https://files.example/",
      "https://files.example/uploads",
      "https://jane:secret@files.example",
      "'unsafe-inline'",
      "*",
      "data:",
      "files.example",
      "https://files.example\u0001",
      "https://files.example,https://maps.example",
    ].forEach((entry) => {
      expect(unusable({ WEB_CONNECT: `https://maps.example ${entry}` })).toHaveLength(1);
    });
  });
});

describe("reading the built app", () => {
  it("says to build it where there is none", () => {
    const read = readBuiltApp(join(tmpdir(), "no-such-folder-for-a-front"));

    expect(read.kind).toBe("unusable");
    expect(read.kind === "unusable" ? read.why : "").toContain("npm run build");
  });

  it("refuses a page it could not tell anything", () => {
    const read = readBuiltApp(builtIn({ "index.html": "<div id=root></div>" }));

    expect(read.kind).toBe("unusable");
    expect(read.kind === "unusable" ? read.why : "").toContain("</head>");
  });

  it("goes on serving what it read, whatever becomes of the folder", () => {
    const root = builtIn({ "index.html": PAGE, "assets/index-abc123.js": SCRIPT });
    const read = readBuiltApp(root);

    rmSync(root, { recursive: true, force: true });

    expect(read.kind === "read" ? Object.keys(read.app.files) : []).toEqual([
      "/assets/index-abc123.js",
    ]);
    expect(read.kind === "read" ? read.app.page : "").toBe(PAGE);
  });
});

describe("the front, asked over HTTP", () => {
  it("serves the page with a number of its own each time, and the policy that names it", async () => {
    const { at } = await staged({
      told: { "oidc-client-id": "web" },
      speaksTo: ["https://sso.example"],
    });
    const first = await fetch(`${at}/tasks`, asPage);
    const second = await fetch(`${at}/tasks`, asPage);
    const page = await first.text();
    const nonce = /name="csp-nonce" content="([^"]+)"/.exec(page)?.[1] ?? "";

    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(nonce.length).toBeGreaterThan(20);
    expect(first.headers.get("content-security-policy")).toContain(`'nonce-${nonce}'`);
    expect(first.headers.get("content-security-policy")).toContain("https://sso.example");
    expect(page).toContain('<meta name="oidc-client-id" content="web" />');
    // Never kept: the next answer's number is another.
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(await second.text()).not.toContain(nonce);
  });

  it("says the same few things with every answer", async () => {
    const { at } = await staged();
    const answers = await Promise.all(
      ["/", "/assets/index-abc123.js", "/assets/gone.js", "/health"].map((path) =>
        fetch(`${at}${path}`),
      ),
    );

    answers.forEach((answer) => {
      expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
      expect(answer.headers.get("x-frame-options")).toBe("DENY");
      expect(answer.headers.get("referrer-policy")).toBe("no-referrer");
      expect(answer.headers.get("strict-transport-security")).toContain("max-age=");
      expect(answer.headers.get("content-security-policy")).toContain("default-src 'none'");
    });
  });

  it("lets a browser keep what the build named after its contents, and nothing else", async () => {
    const { at } = await staged();
    const script = await fetch(`${at}/assets/index-abc123.js`);
    const robots = await fetch(`${at}/robots.txt`);

    expect(script.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await script.text()).toBe(SCRIPT);
    expect(robots.headers.get("cache-control")).toBe("no-cache");
  });

  it("sends text compressed to whoever reads that, and as it is to whoever does not", async () => {
    const { at } = await staged();
    const path = "/assets/index-abc123.js";
    // Asked for by hand: `fetch` would undo the compression before it could be seen.
    const zipped = await fetch(`${at}${path}`, { headers: { "accept-encoding": "gzip" } });
    const plain = await fetch(`${at}${path}`, { headers: { "accept-encoding": "identity" } });
    const picture = await fetch(`${at}/assets/logo-def456.png`, {
      headers: { "accept-encoding": "gzip" },
    });

    expect(zipped.headers.get("content-encoding")).toBe("gzip");
    expect(zipped.headers.get("vary")).toBe("accept-encoding");
    expect(Number(zipped.headers.get("content-length"))).toBeLessThan(SCRIPT.length / 4);
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(Number(plain.headers.get("content-length"))).toBe(SCRIPT.length);
    expect(picture.headers.get("content-encoding")).toBeNull();
    // And it is the same file either way.
    expect(await zipped.text()).toBe(SCRIPT);
  });

  it("reads gzip named in capitals or with a space before its weight, and not gzip weighed at nothing", async () => {
    const { at } = await staged();
    const coded = async (reads: string): Promise<string | null> =>
      (
        await fetch(`${at}/assets/index-abc123.js`, { headers: { "accept-encoding": reads } })
      ).headers.get("content-encoding");

    expect(await coded("GZIP")).toBe("gzip");
    expect(await coded("br, gzip ;q=1.0")).toBe("gzip");
    expect(await coded("gzip; q=0.001")).toBe("gzip");
    // How a caller says it does not read it. Compressed all the same, the
    // file would be one it could not show.
    expect(await coded("gzip;q=0, identity")).toBeNull();
    expect(await coded("identity, GZIP ; Q=0.000")).toBeNull();
    // Named twice, and refused once. Which of the two was meant is not said,
    // and the file as it is can be read by a caller that meant either.
    expect(await coded("gzip, gzip;q=0")).toBeNull();
    expect(await coded("gzip;q=0, gzip;q=1")).toBeNull();
  });

  it("reads Accept-Encoding as the Rust server does: a weight as HTTP writes one, and a line of ASCII", async () => {
    const { at } = await staged();
    const coded = async (reads: string): Promise<string | null> =>
      (
        await fetch(`${at}/assets/index-abc123.js`, { headers: { "accept-encoding": reads } })
      ).headers.get("content-encoding");

    // No weight HTTP writes, and so no refusal: a weight is `q=` straight
    // before at most three decimals.
    expect(await coded("gzip;q=0.0000")).toBe("gzip");
    expect(await coded("gzip;q= 0")).toBe("gzip");
    expect(await coded("gzip;q=NaN")).toBe("gzip");
    // A byte past ASCII makes the line no text to the Rust server, which
    // reads it as nothing: `trim` took \xa0 for a blank, and read gzip.
    expect(await coded("\xa0gzip")).toBeNull();
    expect(await coded("gzip, caf\xe9")).toBeNull();
  });

  it("answers a question about a file without sending the file", async () => {
    const { at } = await staged();
    const head = await fetch(`${at}/assets/index-abc123.js`, {
      method: "HEAD",
      headers: { "accept-encoding": "identity" },
    });

    expect(head.status).toBe(200);
    expect(Number(head.headers.get("content-length"))).toBe(SCRIPT.length);
    expect(await head.text()).toBe("");
  });

  it("refuses, by name, what is not there and what cannot be done", async () => {
    const { at } = await staged();
    const gone = await fetch(`${at}/assets/gone.js`);
    const written = await fetch(`${at}/tasks`, { method: "POST", body: "{}" });

    expect(gone.status).toBe(404);
    expect(gone.headers.get("content-type")).toContain("application/json");
    expect(written.status).toBe(405);
    expect(written.headers.get("allow")).toBe("GET, HEAD");
  });

  it("hands the service what was asked under /api, and hands back what it said", async () => {
    const { at, service: behind } = await staged({
      sendsOn: naming("authorization", "if-none-match"),
    });
    const answer = await fetch(`${at}/api/tasks?limit=2&after=a%2Fb`, {
      method: "POST",
      headers: {
        authorization: "Bearer a-token",
        "content-type": "application/json",
        "if-none-match": '"3"',
      },
      body: JSON.stringify({ title: "Through the front" }),
    });
    const reached = (await answer.json()) as Reached;

    expect(answer.status).toBe(200);
    expect(answer.headers.get("x-from-the-service")).toBe("yes");
    expect(reached.method).toBe("POST");
    // The prefix off, and the rest exactly as it was written.
    expect(reached.url).toBe("/tasks?limit=2&after=a%2Fb");
    expect(reached.body).toBe('{"title":"Through the front"}');
    expect(reached.headers.authorization).toBe("Bearer a-token");
    expect(reached.headers["if-none-match"]).toBe('"3"');
    expect(reached.headers["content-type"]).toBe("application/json");
    // What it would take as an answer, which a list is answered by.
    expect(reached.headers.accept).toBe("*/*");
    // And nothing else of what `fetch` says of itself, which nobody named.
    expect(reached.headers["user-agent"]).toBeUndefined();
    expect(reached.headers["accept-language"]).toBeUndefined();
    expect(reached.headers["sec-fetch-mode"]).toBeUndefined();
    // Addressed to the service, and told who asked and what they asked for.
    expect(reached.headers.host).toBe(new URL(behind).host);
    expect(reached.headers["x-forwarded-host"]).toBe(new URL(at).host);
    expect(reached.headers["x-forwarded-for"]).toContain("127.0.0.1");
  });

  // Asked of a front that was told nothing but its own few: the one a project
  // that asks nobody is deployed with.
  it("hands the service no header it was not told of: not a token, not a proxy's, not a cookie", async () => {
    const { at, to } = await watched();
    const answer = await inBytes(at, "POST /api/tasks HTTP/1.1", [
      ASKING,
      "Authorization: Bearer a-token",
      "X-Client-Subject: CN=SOMEBODY.ELSE,OU=STAFF,C=US",
      "X-Amzn-Mtls-Clientcert-Subject: CN=SOMEBODY.ELSE,OU=STAFF,C=US",
      "Content-Type: application/json",
      "Cookie: session=1",
      // As the app's own page says them. They are read here, to refuse a
      // write from another site (`src/cross-site.ts`), and go no further.
      "Origin: http://app.test",
      "Sec-Fetch-Site: same-origin",
      "User-Agent: a browser",
      "Accept: */*",
      "X-Anything: at all",
      "Content-Length: 0",
      CLOSING,
    ]);
    const reached = JSON.parse(answer.body) as Reached;

    expect(answer.status).toBe(200);
    // All of what the service was sent: what says what the body is and what
    // an answer is wanted as, between the front's own lines, and not one line
    // more.
    expect(linesOf(reached.raw)).toEqual([
      `Host: ${to}`,
      "Content-Length: 0",
      "Content-Type: application/json",
      "Accept: */*",
      "X-Forwarded-For: 127.0.0.1",
      "X-Forwarded-Host: app.test",
      "X-Forwarded-Proto: http",
    ]);
  });

  // The finding these two are for. A request written inside another's body,
  // with a header in it that says whose certificate it came with: the front
  // never read that header, so no list was asked about it. It has to reach
  // the service as a body and as nothing else.
  const INSIDE = [
    "POST /tasks HTTP/1.1",
    "Host: service.internal",
    "X-Client-Subject: CN=SOMEBODY.ELSE,OU=STAFF,C=US",
    "Content-Type: application/json",
    "Content-Length: 2",
    "",
    "{}",
  ].join("\r\n");

  /** Long enough for a service to have started on a second request, had one reached it. */
  const settled = (): Promise<void> => new Promise((done) => setTimeout(done, 150));

  // A HEAD too, which is answered with no body to read back what arrived
  // from: so it is counted. One request reaches the service, and not a
  // second made of the first one's body.
  it("hands the service a HEAD whose body came in chunks as one request", async () => {
    const { at, asked } = await watched("x-client-subject");
    const answer = await inBytes(
      at,
      "HEAD /api/tasks HTTP/1.1",
      [ASKING, "Transfer-Encoding: chunked", CLOSING],
      `${INSIDE.length.toString(16)}\r\n${INSIDE}\r\n0\r\n\r\n`,
    );

    await settled();

    expect(answer.status).toBe(200);
    expect(asked()).toBe(1);
  });

  it.each(["GET", "DELETE", "OPTIONS", "POST"])(
    "hands the service a %s whose body came in chunks as one request, and what was written in the body as its body",
    async (method) => {
      const { at, asked } = await watched("x-client-subject");
      const answer = await inBytes(
        at,
        `${method} /api/tasks HTTP/1.1`,
        [ASKING, "Transfer-Encoding: chunked", CLOSING],
        `${INSIDE.length.toString(16)}\r\n${INSIDE}\r\n0\r\n\r\n`,
      );
      const reached = JSON.parse(answer.body) as Reached;

      await settled();

      expect(answer.status).toBe(200);
      expect(asked()).toBe(1);
      expect(reached.method).toBe(method);
      expect(reached.url).toBe("/tasks");
      expect(reached.body).toBe(INSIDE);
      expect(reached.headers["x-client-subject"]).toBeUndefined();
      expect(linesOf(reached.raw)).toContain("Transfer-Encoding: chunked");
    },
  );

  it.each(["GET", "DELETE", "POST"])(
    "hands the service a %s whose length the request calls the connection's as one request, with its length",
    async (method) => {
      const { at, asked } = await watched("x-client-subject");
      const answer = await inBytes(
        at,
        `${method} /api/tasks HTTP/1.1`,
        [ASKING, `Content-Length: ${INSIDE.length}`, "Connection: content-length, close"],
        INSIDE,
      );
      const reached = JSON.parse(answer.body) as Reached;

      await settled();

      expect(answer.status).toBe(200);
      expect(asked()).toBe(1);
      expect(reached.body).toBe(INSIDE);
      expect(reached.headers["x-client-subject"]).toBeUndefined();
      expect(linesOf(reached.raw)).toContain(`Content-Length: ${INSIDE.length}`);
    },
  );

  it("hands the service two headers of one name as two, and not as one made of both", async () => {
    const { at } = await watched("x-client-subject", "authorization");
    const answer = await inBytes(at, "GET /api/whoami HTTP/1.1", [
      ASKING,
      "X-Client-Subject: CN=SOMEBODY.ELSE,OU=STAFF,C=US",
      "Authorization: Bearer theirs",
      "x-client-subject: CN=THE.CALLER,OU=STAFF,C=US",
      "AUTHORIZATION: Bearer mine",
      CLOSING,
    ]);
    const reached = JSON.parse(answer.body) as Reached;
    const named = (name: string): readonly string[] =>
      linesOf(reached.raw).filter((line) => line.toLowerCase().startsWith(`${name}: `));

    expect(answer.status).toBe(200);
    // Two lines each, which the service's own rule then reads as nobody.
    // Joined they would be one subject that is neither caller's, and of the
    // two tokens the service would have been shown the first.
    expect(named("x-client-subject")).toEqual([
      "X-Client-Subject: CN=SOMEBODY.ELSE,OU=STAFF,C=US",
      "x-client-subject: CN=THE.CALLER,OU=STAFF,C=US",
    ]);
    expect(named("authorization")).toEqual([
      "Authorization: Bearer theirs",
      "AUTHORIZATION: Bearer mine",
    ]);
  });

  it("hands on every line of a header it was told of as it arrived: in order, each name as written, a value with commas whole", async () => {
    const { at, to } = await watched(
      // Told in a case of its own, which is no other header: a name is one
      // name however it is written, in a setting as in a request.
      "X-Amzn-Mtls-Clientcert-Subject",
      "accept",
      "x-custom-thing",
      "cookie",
      "if-none-match",
    );
    const sent = [
      "X-Amzn-Mtls-Clientcert-Subject: CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US",
      "accept: application/json, text/plain;q=0.5, */*;q=0.1",
      "X-CUSTOM-thing: b",
      "Cookie: a=1; b=2",
      "x-custom-THING: a",
      'If-None-Match: "1", "2"',
    ];
    const answer = await inBytes(at, "GET /api/tasks HTTP/1.1", [
      ASKING,
      // Among them, lines of headers nobody named, which leave no gap and
      // change no order.
      "X-Amzn-Mtls-Clientcert-Issuer: CN=An Authority,C=US",
      ...sent.slice(0, 3),
      "X-Custom-Other: c",
      ...sent.slice(3),
      "User-Agent: a browser",
      CLOSING,
    ]);
    const reached = JSON.parse(answer.body) as Reached;

    // All of what the service was sent, and so also all that was added: who
    // it is for at the top, where it came from at the bottom, one line each.
    expect(linesOf(reached.raw)).toEqual([
      `Host: ${to}`,
      ...sent,
      "X-Forwarded-For: 127.0.0.1",
      "X-Forwarded-Host: app.test",
      "X-Forwarded-Proto: http",
    ]);
  });

  it("does not hand on a header the request's own Connection names, on any of its lines, in any case", async () => {
    // Each of them a header this front was told to send on: being named
    // there lets a header through, and never past what the request says of it.
    const { at } = await watched("x-private", "x-client-subject", "authorization", "x-kept");
    const answer = await inBytes(at, "GET /api/whoami HTTP/1.1", [
      ASKING,
      "Connection: X-Private, x-client-SUBJECT",
      "X-Private: for the next hop only",
      "X-Client-Subject: CN=SOMEBODY.ELSE,C=US",
      "Authorization: Bearer theirs",
      "Keep-Alive: timeout=5",
      "X-Kept: yes",
      "connection: close , AUTHORIZATION",
    ]);
    const reached = JSON.parse(answer.body) as Reached;

    expect(answer.status).toBe(200);
    // A header that says who is calling is dropped like any other that is
    // named there: whoever asks for that is nobody to the service.
    expect(linesOf(reached.raw)).toEqual([
      expect.stringMatching(/^Host: /),
      "X-Kept: yes",
      "X-Forwarded-For: 127.0.0.1",
      "X-Forwarded-Host: app.test",
      "X-Forwarded-Proto: http",
    ]);
  });

  it("says where a request came from in one line of each, whatever arrived under those names", async () => {
    const { at } = await watched();
    const through = async (lines: readonly string[]): Promise<readonly string[]> => {
      const answer = await inBytes(at, "GET /api/tasks HTTP/1.1", [ASKING, ...lines, CLOSING]);

      return linesOf((JSON.parse(answer.body) as Reached).raw).filter((line) =>
        line.toLowerCase().startsWith("x-forwarded-"),
      );
    };

    // What a proxy in front said, with the address this was reached from
    // added at the end, which is the one part of it this knows.
    expect(
      await through([
        "X-Forwarded-For: 203.0.113.7, 198.51.100.2",
        "x-forwarded-proto: https",
        "X-FORWARDED-FOR: 10.0.0.9",
        "X-Forwarded-Host: elsewhere.example",
      ]),
    ).toEqual([
      "X-Forwarded-For: 203.0.113.7, 198.51.100.2, 10.0.0.9, 127.0.0.1",
      "X-Forwarded-Host: app.test",
      "X-Forwarded-Proto: https",
    ]);
    // Two answers to how it was reached are none: what is sent is how this was.
    expect(await through(["X-Forwarded-Proto: https", "X-Forwarded-Proto: http"])).toEqual([
      "X-Forwarded-For: 127.0.0.1",
      "X-Forwarded-Host: app.test",
      "X-Forwarded-Proto: http",
    ]);
  });

  // The count is the front's own (`CROWD` in `src/front.ts`, and the
  // arithmetic there): the service believes nothing in a request of a hundred
  // lines, and what is sent on is up to six lines longer than what arrived.
  it("refuses a request for the service that arrives with 94 header lines, and hands on one with 93", async () => {
    // Told to send on every line that makes the number up, so that what
    // arrives can be held to what was sent.
    const { at, asked } = await watched(...fillers(92));
    const crowd = await inBytes(at, "GET /api/whoami HTTP/1.1", [ASKING, ...filler(92), CLOSING]);

    expect(crowd.status).toBe(431);
    expect(crowd.head.toLowerCase()).toContain("content-type: application/json");
    expect(JSON.parse(crowd.body)).toEqual({
      message:
        "The request has too many header lines to be handed to the service: 94 or more are refused.",
    });
    expect(asked()).toBe(0);

    const under = await inBytes(at, "GET /api/whoami HTTP/1.1", [ASKING, ...filler(91), CLOSING]);
    const reached = JSON.parse(under.body) as Reached;

    expect(under.status).toBe(200);
    expect(asked()).toBe(1);
    expect(linesOf(reached.raw)).toEqual(expect.arrayContaining([...filler(91)]));
  });

  it("sends the service 99 lines at the very most, which is under its hundred", async () => {
    const { at } = await watched(...fillers(93));
    // The longest there can be: 93 lines arrive, every one of a header this
    // was told to send on and none of them one that is taken off (HTTP/1.0
    // asks for no Host), and the request may have a body whose length it
    // does not say.
    const answer = await inBytes(at, "POST /api/tasks HTTP/1.0", filler(93));
    const reached = JSON.parse(answer.body) as Reached;
    const names = reached.raw.filter((_, at) => at % 2 === 0);

    expect(answer.status).toBe(200);
    expect(names).toEqual([
      "Host",
      ...fillers(93),
      "X-Forwarded-For",
      "X-Forwarded-Host",
      "X-Forwarded-Proto",
      "Connection",
      "Transfer-Encoding",
    ]);
    expect(names).toHaveLength(99);
  });

  it("counts the lines of a request for the service only: the app is the same whoever asks", async () => {
    const { at } = await watched();
    const page = await inBytes(at, "GET /tasks HTTP/1.1", [
      ASKING,
      "Accept: text/html",
      ...filler(200),
      CLOSING,
    ]);

    expect(page.status).toBe(200);
    expect(page.body).toContain('<div id="root">');
  });

  // The attack this is for. A proxy in front adds what it found in the
  // caller's certificate after whatever the caller sent. Node 22.14 keeps the
  // first 1,023 lines of a request and says nothing of the rest, so behind enough
  // filler the proxy's lines are gone, and what is left reads as one subject
  // sent once: the caller's own choice of somebody else.
  it("hands the service nothing of a request so long that Node did not keep its end", async () => {
    const { at, asked } = await watched();
    const answer = await inBytes(at, "GET /api/whoami HTTP/1.0", [
      ASKING,
      "X-Client-Subject: CN=SOMEBODY.ELSE,OU=STAFF,C=US",
      "X-Client-Issuer: CN=An Authority,C=US",
      ...filler(1100),
      "X-Client-Subject: CN=THE.CALLER,OU=STAFF,C=US",
      "X-Client-Issuer: CN=An Authority,C=US",
    ]);

    // Refused, and the service never asked. By the front, in its own words,
    // where Node read the request and handed it over short of its last lines
    // (22.14). By Node, with nothing after the head, where it reads no request
    // of more than a thousand lines (22.23, 26.13).
    expect(answer.status).toBe(431);
    expect(answer.body).toMatch(/^$|too many header lines to be handed to the service/);
    expect(asked()).toBe(0);
  });

  // Node's server lets in no header line that Node will not write, as it
  // comes. One told to read leniently does, and writing such a line throws
  // where the request to the service is made: in the middle of answering,
  // where nothing would catch it and the process would go down for everyone.
  it("refuses a header line it cannot write on, and is still there for the next request", async () => {
    const asked = vi.fn();
    const behind = await service(asked);
    const { at } = await listening(
      front({
        app: built(),
        api: new URL(behind.at),
        told: {},
        speaksTo: [],
        // The header with the line that cannot be written is one to send
        // on. One that is not is dropped before anything is written, and
        // its request goes through without it.
        sendsOn: naming("x-client-subject"),
        patienceMs: 2000,
        leaving: () => false,
      }),
      { insecureHTTPParser: true },
    );
    const answer = await inBytes(at, "GET /api/whoami HTTP/1.1", [
      ASKING,
      "X-Client-Subject: CN=THE\u0001CALLER",
      CLOSING,
    ]);

    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toEqual({
      message: "The request's headers cannot be sent on to the service.",
    });
    expect(asked).not.toHaveBeenCalled();
    expect((await fetch(`${at}/api/tasks`)).status).toBe(200);
  });

  // A write that a page of another site had the browser send: a form, or a
  // request that reads no answer. The browser shows a certificate with it,
  // and sends a cookie, whichever page it was, and says on it where it comes
  // from. The rule is `src/cross-site.ts`, which `./cross-site.test.ts`
  // holds case by case. These are that the front keeps it, ahead of the
  // service.
  it("answers a write from another site itself, 403 and a sentence, and the service is never asked", async () => {
    const { at, asked } = await watched();
    const answer = await fetch(`${at}/api/tasks`, {
      method: "POST",
      headers: {
        origin: "https://elsewhere.example",
        "sec-fetch-site": "cross-site",
        "content-type": "text/plain;charset=UTF-8",
      },
      body: '{"title":"not theirs to make"}',
    });

    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual({
      error: "cross_site",
      message: expect.stringMatching(/another site/) as unknown,
    });
    expect(asked()).toBe(0);
    // Said with what every answer of this server's says.
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a sibling of this site, an origin that is not the one asked, and every method that changes something", async () => {
    const { at, asked } = await watched();
    const sent = async (method: string, headers: Readonly<Record<string, string>>) =>
      (await fetch(`${at}/api/tasks/1`, { method, headers })).status;

    expect(await sent("POST", { "sec-fetch-site": "same-site" })).toBe(403);
    expect(await sent("PUT", { "sec-fetch-site": "cross-site" })).toBe(403);
    expect(await sent("PATCH", { "sec-fetch-site": "cross-site" })).toBe(403);
    expect(await sent("DELETE", { "sec-fetch-site": "cross-site" })).toBe(403);
    // A browser too old to say the first still says where the page is.
    expect(await sent("POST", { origin: "https://elsewhere.example" })).toBe(403);
    expect(await sent("DELETE", { origin: "null" })).toBe(403);
    expect(asked()).toBe(0);
  });

  it("refuses such a write wherever it is addressed: it is told that, and nothing else of what is here", async () => {
    const { at } = await staged();
    const elsewhere = { "sec-fetch-site": "cross-site" };

    // Not that the app takes no write (405), nor that nothing is there.
    expect((await fetch(`${at}/tasks`, { method: "POST", headers: elsewhere })).status).toBe(403);
    expect((await fetch(`${at}/healthz`, { method: "POST", headers: elsewhere })).status).toBe(403);
  });

  it("hands on a write from the app's own page, one that no browser sent, and every read", async () => {
    const { at, asked } = await watched();
    const host = new URL(at).host;
    const sent = async (method: string, headers: Readonly<Record<string, string>>) => {
      const answer = await fetch(`${at}/api/tasks`, { method, headers });

      return { status: answer.status, reached: ((await answer.json()) as Reached).headers };
    };
    const own = await sent("POST", {
      origin: `http://${host}`,
      "sec-fetch-site": "same-origin",
    });

    expect(own.status).toBe(200);
    // Read here and left here: the service is addressed as itself, where an
    // origin of the app's is somebody else's.
    expect(own.reached).not.toHaveProperty("origin");
    expect(own.reached).not.toHaveProperty("sec-fetch-site");
    expect((await sent("POST", {})).status).toBe(200);
    expect((await sent("POST", { origin: `http://${host}` })).status).toBe(200);
    expect((await sent("POST", { "sec-fetch-site": "none" })).status).toBe(200);
    // A read is anybody's to ask: what it is answered is the service's to say.
    expect((await sent("GET", { "sec-fetch-site": "cross-site" })).status).toBe(200);
    expect(asked()).toBe(5);
  });

  // The front keeps the rule of the service's tools, in the service's
  // words, because the two headers the service would go by stop here. A
  // page of this very origin is refused as much as any other: the tools are
  // no page's to call.
  it("answers a request to the service's tools that a browser sent itself, 403 in the tools' own words, and the service is never asked", async () => {
    const { at, asked } = await watched();
    const host = new URL(at).host;
    const message = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const sent = async (
      path: string,
      method: string,
      headers: Readonly<Record<string, string>>,
    ): Promise<Readonly<{ status: number; body: unknown; kept: string | null }>> => {
      const answer = await fetch(`${at}${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        ...(method === "POST" ? { body: message } : {}),
      });

      return {
        status: answer.status,
        body: await answer.json(),
        kept: answer.headers.get("cache-control"),
      };
    };
    const refused = { status: 403, body: NOT_FOR_A_PAGE, kept: "no-store" };

    // The app's own page, and a page under a name made to point here.
    expect(
      await sent("/api/mcp", "POST", { origin: `http://${host}`, "sec-fetch-site": "same-origin" }),
    ).toEqual(refused);
    expect(await sent("/api/mcp", "POST", { "sec-fetch-site": "same-origin" })).toEqual(refused);
    expect(await sent("/api/mcp", "POST", { origin: `http://${host}` })).toEqual(refused);
    // By any method, and however the address is spelt.
    expect(await sent("/api/mcp", "GET", { "sec-fetch-site": "none" })).toEqual(refused);
    expect(await sent("/api/MCP/", "POST", { "sec-fetch-site": "same-origin" })).toEqual(refused);
    expect(NOT_FOR_A_PAGE.error.message).toContain("not for a page in a browser");
    expect(asked()).toBe(0);

    // A program is who the tools are for, and is handed on as it always was.
    const program = await sent("/api/mcp", "POST", {});

    expect(program.status).toBe(200);
    expect(program.body).toMatchObject({ method: "POST", url: "/mcp", body: message });
    // And the same page goes on asking the service for everything else.
    expect(
      (
        await sent("/api/tasks", "POST", {
          origin: `http://${host}`,
          "sec-fetch-site": "same-origin",
        })
      ).status,
    ).toBe(200);
    expect(asked()).toBe(2);
  });

  it("hands back the service's refusals as they are", async () => {
    const { at } = await staged();

    expect((await fetch(`${at}/api/teapot`)).status).toBe(418);
  });

  it("asks only the service, whatever a path under /api looks like", async () => {
    const { at } = await staged();
    const answer = await fetch(`${at}/api//elsewhere.example/tasks`);
    const reached = (await answer.json()) as Reached;

    // Reached the service, as a strange path of its own.
    expect(answer.headers.get("x-from-the-service")).toBe("yes");
    expect(reached.url).toBe("//elsewhere.example/tasks");
  });

  it("asks the service under its own prefix, where it has one", async () => {
    const behind = await service();
    const { at } = await staged({ api: new URL(`${behind.at}/v1/`) });
    const reached = (await (await fetch(`${at}/api/tasks`)).json()) as Reached;

    expect(reached.url).toBe("/v1/tasks");
  });

  it("says that the service did not answer, where there is none", async () => {
    // A port nothing listens on: one that was given out, and is given up
    // only once every server this test starts has a port of its own. Given
    // up first, it is free to be handed out again, and `staged` starts two
    // servers. The one that stands in for a service was once handed this
    // very port, on a runner, and "nowhere" answered 200.
    const { at: nowhere, server } = await listening(() => undefined);
    const { at } = await staged({ api: new URL(nowhere) });

    await new Promise<void>((closed) => {
      server.close(() => closed());
    });

    const answer = await fetch(`${at}/api/tasks`);

    expect(answer.status).toBe(502);
    expect(await answer.json()).toEqual({ message: "The service did not answer." });
  });

  // The service closes a connection on which it refused a request before
  // reading its body, and this server keeps its connections to the service
  // for the next request. Between the two, a request is at times written to
  // a connection the service has just closed. Measured by a second pair of
  // hands, twenty at a time: 16 of 500 plain requests sent beside as many
  // refused uploads were answered 502 for it.
  describe("on a connection the service had closed", () => {
    /**
     * A service that answers the first request on each connection and
     * closes the connection under any after it, as one that had closed it
     * already would: `asked` is called for each request that arrives.
     */
    const closingAfterOne = (asked: () => void): Promise<Readonly<{ at: string }>> => {
      const answered = new WeakSet<object>();

      return listening((request, response) => {
        asked();

        if (answered.has(request.socket)) {
          request.socket.destroy();
        } else {
          answered.add(request.socket);
          request.resume();
          response.end("answered");
        }
      });
    };

    it("asks again, once, for a request that only asks", async () => {
      const asked = vi.fn<() => void>();
      const behind = await closingAfterOne(asked);
      const { at } = await staged({ api: new URL(behind.at) });

      expect((await fetch(`${at}/api/tasks`)).status).toBe(200);

      const second = await fetch(`${at}/api/tasks`);

      expect(second.status).toBe(200);
      expect(await second.text()).toBe("answered");
      // The first, the one that met the closed connection, and the one
      // asked again on a connection of its own.
      expect(asked).toHaveBeenCalledTimes(3);
    });

    // Asked twice, a create might be carried out twice: nothing here can
    // tell a connection closed before the request from one closed after it
    // was acted on.
    it.each(["POST", "PUT", "PATCH", "DELETE"])(
      "does not ask again for a %s, which is answered 502",
      async (method) => {
        const asked = vi.fn<() => void>();
        const behind = await closingAfterOne(asked);
        const { at } = await staged({ api: new URL(behind.at) });

        expect((await fetch(`${at}/api/tasks`)).status).toBe(200);
        expect((await fetch(`${at}/api/tasks/1`, { method })).status).toBe(502);
        expect(asked).toHaveBeenCalledTimes(2);
      },
    );
  });

  it("does not wait for ever on a service that has gone quiet", async () => {
    const quiet = await listening(() => undefined);
    const { at } = await staged({ api: new URL(quiet.at), patienceMs: 100 });

    expect((await fetch(`${at}/api/tasks`)).status).toBe(502);
  });

  it("cuts its answer short when the service goes in the middle of one, and leaves nobody waiting", async () => {
    // A service that is stopped closes its connections, and the one it was
    // answering on closes with the answer half said. No fault on the
    // connection: an end, before the length it promised.
    const half = await listening((_request, response) => {
      response.writeHead(200, { "content-type": "application/json", "content-length": "1000" });
      response.write('{"half":');
      setTimeout(() => response.socket?.end(), 20);
    });
    const { at } = await staged({ api: new URL(half.at) });
    const answer = await fetch(`${at}/api/tasks`);

    expect(answer.status).toBe(200);
    // Left open, this is a test that never ends: the rest never comes.
    await expect(answer.text()).rejects.toThrow();
  });

  it("tells whoever asks to connect afresh next time, once it is on its way out", async () => {
    const staying = await staged();
    const going = await staged({ leaving: () => true });

    expect((await fetch(`${staying.at}/health`)).headers.get("connection")).not.toBe("close");
    expect((await fetch(`${going.at}/health`)).headers.get("connection")).toBe("close");
  });
});

// How `src/web-server.ts` stops once it is done draining (`stoppedWithin`).
// Node's own `close` waits for every connection that is in the middle of
// anything, and stops keeping time on them as it does: one client that had
// sent half of a request's header lines kept a stopping front up until its
// container was killed.
describe("a front told to stop", () => {
  /** Far less than any wait here: a stop that ends this soon waited for nothing. */
  const SOON = 1000;

  /** A front before `behind`, and the way it is stopped: `within` is how long it gives what it is answering. */
  const stoppable = async (
    behind: string,
    within: number,
  ): Promise<Readonly<{ port: number; stop: () => Promise<void> }>> => {
    const { at, server } = await listening(
      front({
        app: built(),
        api: new URL(behind),
        told: {},
        speaksTo: [],
        sendsOn: SENT_ON,
        // Longer than any test: nothing here ends because the service was given up on.
        patienceMs: 30_000,
        leaving: () => false,
      }),
    );

    return { port: Number(new URL(at).port), stop: stoppedWithin(server, within) };
  };

  /**
   * A connection that is sent `bytes`, and what it had heard by the time the
   * front closed it. It hangs up by itself after three seconds, so that a
   * front which waited for it fails its test and is not waited for in turn.
   */
  const client = (port: number, bytes: string): Promise<string> =>
    new Promise((resolve) => {
      const socket = connect(port, "127.0.0.1");
      const heard: string[] = [];
      const patience = setTimeout(() => socket.destroy(), 3 * SOON);

      socket.setEncoding("latin1");
      socket.on("data", (chunk: string) => heard.push(chunk));
      // A connection that was cut is a closed one, which is what is asked.
      socket.on("error", () => undefined);
      socket.once("close", () => {
        clearTimeout(patience);
        resolve(heard.join(""));
      });
      if (bytes !== "") socket.write(bytes);
    });

  /** How long a stop took, and `Infinity` when it had not ended after `patience`. */
  const took = (stop: () => Promise<void>, patience: number): Promise<number> => {
    const started = Date.now();

    return Promise.race([
      stop().then(() => Date.now() - started),
      new Promise<number>((late) => setTimeout(() => late(Infinity), patience)),
    ]);
  };

  /** A moment for what was written to arrive. */
  const arrived = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100));

  it.each([
    ["is half way through its header lines", `GET /health HTTP/1.1\r\n${ASKING}\r\n`],
    // To Node 22 a connection nothing has been sent on is one in use.
    ["has connected and sent nothing", ""],
  ])("does not wait for a client that %s", async (_, bytes) => {
    const { port, stop } = await stoppable((await service()).at, 30_000);
    const heard = client(port, bytes);

    await arrived();

    expect(await took(stop, 2 * SOON)).toBeLessThan(SOON);
    expect(await heard).toBe("");
  });

  it("hands back what the service was already asked, and then waits for nobody", async () => {
    // A service that takes 400 milliseconds over every answer.
    const slow = await listening((_, response) => {
      setTimeout(() => response.end("in the end"), 400);
    });
    const { port, stop } = await stoppable(slow.at, 30_000);
    const asked = client(port, `GET /api/tasks HTTP/1.1\r\n${ASKING}\r\n\r\n`);
    const unfinished = client(port, `GET /health HTTP/1.1\r\n${ASKING}\r\n`);

    await arrived();

    const stopped = await took(stop, 3 * SOON);

    // As long as the answer took, less the moment waited above, and no longer.
    expect(stopped).toBeGreaterThanOrEqual(200);
    expect(stopped).toBeLessThan(400 + SOON / 2);
    expect(await asked).toMatch(/^HTTP\/1\.1 200 OK\r\n[^]*in the end/);
    expect(await unfinished).toBe("");
  });

  it("closes whatever is still passing through when it has waited as long as it waits for the service", async () => {
    // A service that never answers, and a front that gives it 300 milliseconds once told to stop.
    const quiet = await listening(() => undefined);
    const { port, stop } = await stoppable(quiet.at, 300);
    const asked = client(port, `GET /api/tasks HTTP/1.1\r\n${ASKING}\r\n\r\n`);

    await arrived();

    const stopped = await took(stop, 3 * SOON);

    expect(stopped).toBeGreaterThanOrEqual(250);
    expect(stopped).toBeLessThan(300 + SOON);
    expect(await asked).toBe("");
  });
});

// Where the process that serves the app listens, and how long it takes to
// leave (`listeningFrom`), read as the service reads its own PORT, HOST and
// DRAIN_SECONDS and refused in the same words.
describe("where the front listens", () => {
  it("is port 8080 at every address, and stops at once, where nothing is set", () => {
    const unset = { kind: "valid", port: 8080, host: undefined, drain: 0 };

    expect(listeningFrom({})).toEqual(unset);
    // There and empty is what a file that names a setting and gives it
    // nothing hands on: nobody set it.
    expect(listeningFrom({ PORT: "", HOST: " \t\r\n", DRAIN_SECONDS: " " })).toEqual(unset);
  });

  it("takes a port, an address and a number of seconds", () => {
    expect(listeningFrom({ PORT: " 0 ", HOST: "127.0.0.1", DRAIN_SECONDS: " 5 " })).toEqual({
      kind: "valid",
      port: 0,
      host: "127.0.0.1",
      drain: 5000,
    });
    expect(listeningFrom({ PORT: "65535", HOST: "::1", DRAIN_SECONDS: "3600" })).toEqual({
      kind: "valid",
      port: 65_535,
      host: "::1",
      drain: 3_600_000,
    });
    expect(listeningFrom({ DRAIN_SECONDS: "0" })).toMatchObject({ kind: "valid", drain: 0 });
  });

  // What `Number(...)` made a time of, or no time at all without a word: a
  // process set to wait that does not drops requests each time it is replaced.
  it.each(["3601", "5000", "5s", "0.5", "-1", "+5", "1e1", "five"])(
    "refuses a DRAIN_SECONDS that is no number of seconds: %j",
    (seconds) => {
      expect(listeningFrom({ DRAIN_SECONDS: seconds })).toEqual({
        kind: "invalid",
        problems: [
          `DRAIN_SECONDS is ${JSON.stringify(seconds)}. It is how long to go on answering after being told to stop, in whole seconds: from 0 to 3600, where 0 is to stop at once. Leave it unset for 0.`,
        ],
      });
    },
  );

  // What `Number(...)` makes a port of, or any free port of: each of these
  // started a server somewhere nobody meant.
  it.each(["http", "80.0", "-1", "65536", "0x50", "8e1", "80 80", "\u00a0"])(
    "refuses a PORT that is no port: %j",
    (port) => {
      expect(listeningFrom({ PORT: port })).toEqual({
        kind: "invalid",
        problems: [
          `PORT is ${JSON.stringify(port)}. It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for 8080.`,
        ],
      });
    },
  );

  it("refuses a HOST that is a name, and says every setting that is wrong", () => {
    expect(listeningFrom({ PORT: "eighty", HOST: "localhost" })).toEqual({
      kind: "invalid",
      problems: [
        'PORT is "eighty". It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for 8080.',
        'HOST is "localhost". It is the address to listen on, written as numbers: 127.0.0.1 for this machine alone, 0.0.0.0 for every address it has. Leave it unset for every address.',
      ],
    });
    // An IPv6 address with a zone, which Node takes and the service's Rust
    // twin does not.
    expect(listeningFrom({ HOST: "fe80::1%eth0" })).toMatchObject({ kind: "invalid" });
  });
});

// Which of a request's headers the service is sent: a list of names
// (`sendingOn`), made from the settings when the process starts
// (`sentOnFrom`). What is here holds whichever way the project asks who is
// calling. What each way adds to the list is `front-settings.test.ts`.
describe("which headers the service is sent", () => {
  const A_TEST = "A test";
  const named = (...names: readonly string[]) =>
    sendingOn(names.map((name) => ({ name, by: A_TEST })));

  it("is what says what a request's body is, which version a write may go over and what an answer is wanted as, and nothing else, until something is named", () => {
    expect(SENT_ON).toEqual(["content-type", "content-encoding", "if-match", "accept"]);
    expect(named()).toEqual({ kind: "valid", names: SENT_ON });
  });

  it("hands on the version a save names with nothing named: stopped here, the save would go over anything", async () => {
    const { at } = await staged({ sendsOn: SENT_ON });
    const answer = await fetch(`${at}/api/tasks/41`, {
      method: "PUT",
      // Twice over, as a header that is a list may be sent.
      headers: [
        ["content-type", "application/json"],
        ["if-match", '"b894c9e978966eae"'],
        ["if-match", 'W/"0000000000000000"'],
      ],
      body: "{}",
    });
    const reached = (await answer.json()) as Reached;

    // Every line of it, as one list: half of it would be another question.
    expect(reached.headers["if-match"]).toBe('"b894c9e978966eae", W/"0000000000000000"');
  });

  it("hands on what an answer is wanted as with nothing named: stopped here, a list asked for as a file would come back as JSON", async () => {
    const { at } = await staged({ sendsOn: SENT_ON });
    const answer = await fetch(`${at}/api/tasks?done=true`, {
      // Twice over, as a header that is a list may be sent.
      headers: [
        ["accept", "text/csv"],
        ["accept", "application/json;q=0.5"],
      ],
    });
    const reached = (await answer.json()) as Reached;

    // Every line of it, as one list: the service reads all of it.
    expect(reached.headers.accept).toBe("text/csv, application/json;q=0.5");
  });

  it("is also each header that was named, in lower case, once", () => {
    expect(named("If-None-Match", "X-Request-Id", "if-none-match", "Content-Type")).toEqual({
      kind: "valid",
      names: [...SENT_ON, "if-none-match", "x-request-id"],
    });
  });

  // Each would be a name on the list and a header never sent on: a setting
  // that reads as done and does nothing.
  it.each([
    ["host", "written here"],
    ["Host", "written here"],
    ["x-forwarded-for", "written here"],
    ["X-Forwarded-Host", "written here"],
    ["x-forwarded-proto", "written here"],
    ["content-length", "where a request's body ends"],
    ["Content-Length", "where a request's body ends"],
    ["connection", "about one connection"],
    ["Keep-Alive", "about one connection"],
    ["proxy-authenticate", "about one connection"],
    ["proxy-authorization", "about one connection"],
    ["te", "about one connection"],
    ["trailer", "about one connection"],
    ["Transfer-Encoding", "about one connection"],
    ["upgrade", "about one connection"],
    ["x client subject", "not a header's name"],
    ["x-client-subject:", "not a header's name"],
    ["x-client-subject\r\nx-injected", "not a header's name"],
    ["sujet-du-certificat-é", "not a header's name"],
    ["", "not a header's name"],
  ])("refuses to send on %j, which is %s", (name, why) => {
    const refused = named("if-none-match", name);

    expect(refused.kind).toBe("invalid");
    expect(refused.kind === "invalid" ? refused.problems : []).toEqual([
      expect.stringContaining(
        `${A_TEST} names ${JSON.stringify(name)} as a header to hand on to the service. It is `,
      ),
    ]);
    expect(refused.kind === "invalid" ? refused.problems[0] : "").toContain(why);
  });

  it("says every name that is wrong, each by who named it", () => {
    expect(
      sendingOn([
        { name: "host", by: "ONE_SETTING" },
        { name: "if-none-match", by: "ONE_SETTING" },
        { name: "upgrade", by: "ANOTHER_SETTING" },
      ]),
    ).toEqual({
      kind: "invalid",
      problems: [
        'ONE_SETTING names "host" as a header to hand on to the service. It is a header written here, over whatever arrived under its name, and is never sent on as it came.',
        'ANOTHER_SETTING names "upgrade" as a header to hand on to the service. It is about one connection and not the request on it, and is never carried to the next.',
      ],
    });
  });

  /** What the settings make the list, for a test of settings that are not refused. */
  const from = (settings: Readonly<Record<string, string | undefined>>): readonly string[] => {
    const list = sentOnFrom(settings);

    return list.kind === "valid" ? list.names : [];
  };

  it("is, from the settings, those few and what the deployment adds with commas between", () => {
    expect(from({})).toEqual(expect.arrayContaining([...SENT_ON]));
    // Nothing a deployment did not name, and nothing a browser sends of itself.
    ["cookie", "accept-language", "origin", "user-agent", "x-anything", "if-none-match"].forEach(
      (name) => {
        expect(from({})).not.toContain(name);
      },
    );
    // There and empty is unset, as for every other setting.
    expect(from({ API_FORWARD_HEADERS: " \t" })).toEqual(from({}));
    expect(
      from({ API_FORWARD_HEADERS: " If-None-Match ,x-request-id,\tIF-NONE-MATCH,, " }),
    ).toEqual([...from({}), "if-none-match", "x-request-id"]);
  });

  it("is refused, from the settings, for a name the deployment adds that could never be sent on", () => {
    expect(sentOnFrom({ API_FORWARD_HEADERS: "Expect" })).toEqual({
      kind: "invalid",
      problems: [
        'API_FORWARD_HEADERS names "Expect" as a header to hand on to the service. It is a question a caller asks before sending a body, which is answered here before the request is handed on.',
      ],
    });
    expect(
      sentOnFrom({ API_FORWARD_HEADERS: "if-none-match, Host, x-forwarded-for,upgrade" }),
    ).toEqual({
      kind: "invalid",
      problems: [
        'API_FORWARD_HEADERS names "Host" as a header to hand on to the service. It is a header written here, over whatever arrived under its name, and is never sent on as it came.',
        'API_FORWARD_HEADERS names "x-forwarded-for" as a header to hand on to the service. It is a header written here, over whatever arrived under its name, and is never sent on as it came.',
        'API_FORWARD_HEADERS names "upgrade" as a header to hand on to the service. It is about one connection and not the request on it, and is never carried to the next.',
      ],
    });
    // Spaces between, where commas go, is one name that is no header's.
    expect(sentOnFrom({ API_FORWARD_HEADERS: "if-none-match x-request-id" })).toEqual({
      kind: "invalid",
      problems: [
        'API_FORWARD_HEADERS names "if-none-match x-request-id" as a header to hand on to the service. It is not a header\'s name.',
      ],
    });
  });

  it("reaches the service when the deployment names it, and not before", async () => {
    const asking = async (sendsOn: readonly string[]): Promise<Reached> => {
      const { at } = await staged({ sendsOn });
      const answer = await fetch(`${at}/api/tasks/41`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-none-match": '"3"' },
        body: "{}",
      });

      return (await answer.json()) as Reached;
    };

    expect((await asking(from({}))).headers["if-none-match"]).toBeUndefined();
    expect(
      (await asking(from({ API_FORWARD_HEADERS: "If-None-Match" }))).headers["if-none-match"],
    ).toBe('"3"');
  });
});

// An answer that begins before the request's body has arrived, and what
// becomes of the connection it was asked on. Whatever stands in front of this
// server (a load balancer, an ingress) keeps its connections here and sends
// one caller's request down a connection another's was answered on. Kept
// open with the rest of a body still on its way, such a connection takes the
// next caller's request for more of that body: found by sending a hundred
// uploads that were refused early beside a hundred plain requests, of which
// six were never answered.
describe("how an answer leaves its connection", () => {
  /** A request for the front's own health, as the bytes it is. */
  const NEXT = "GET /health HTTP/1.1\r\nHost: app.test\r\n\r\n";

  /**
   * What a connection said, and whether the server closed it, once the head
   * of a request has been written with only the first of the bytes its
   * `Content-Length` promises. `open` is how long a connection that is
   * not closed is waited on before it is called kept.
   */
  const early = async (
    at: string,
    start: string,
    lines: readonly string[],
    open = 1000,
  ): Promise<Readonly<{ said: string; closed: boolean }>> => {
    const socket = connect(Number(new URL(at).port), "127.0.0.1");

    onTestFinished(() => {
      socket.destroy();
    });
    // Ten bytes now, and the rest never: as many more as the next request
    // is long, so that a server which kept the connection would take that
    // request for them.
    socket.write(
      `${[start, ASKING, ...lines, `Content-Length: ${10 + NEXT.length}`, "", ""].join("\r\n")}0123456789`,
    );

    return Promise.race([
      text(socket).then((said) => ({ said, closed: true })),
      new Promise<Readonly<{ said: string; closed: boolean }>>((resolve) =>
        setTimeout(() => resolve({ said: "", closed: false }), open),
      ),
    ]);
  };

  /** What a request made by Node's own client was answered, with the connection kept if it may be. */
  const kept = (
    at: string,
    method: string,
    path: string,
    body?: string,
  ): Promise<Readonly<{ status: number; connection: string | undefined }>> =>
    new Promise((resolve, reject) => {
      const agent = new Agent({ keepAlive: true });

      onTestFinished(() => {
        agent.destroy();
      });
      overHttp(`${at}${path}`, { method, agent }, (answer) => {
        answer.resume();
        answer.on("end", () =>
          resolve({ status: answer.statusCode ?? 0, connection: answer.headers.connection }),
        );
      })
        .on("error", reject)
        .end(body);
    });

  it.each([
    ["a write to the app, which is refused", "POST / HTTP/1.1", [], 405],
    ["more header lines than are handed on", "POST /api/tasks HTTP/1.1", filler(100), 431],
    ["its own health", "GET /health HTTP/1.1", [], 200],
    ["a file that is not there", "GET /assets/gone.js HTTP/1.1", [], 404],
  ] as const)(
    "closes the connection it answered %s on, when the body had not arrived",
    async (_what, start, lines, status) => {
      const { at } = await staged();
      const { said, closed } = await early(at, start, lines);

      expect(closed).toBe(true);
      expect(said).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `));
      expect(said).toMatch(/\r\nconnection: close\r\n/i);
      // One answer, and nothing after it: no 408 from a server that gave up
      // waiting for the rest.
      expect(said.match(/HTTP\/1\.1 /g)).toHaveLength(1);
    },
  );

  it("closes the connection it handed on the service's answer on, when the service answered before the body had arrived", async () => {
    // A service that refuses without reading, as one does that asks who is
    // calling first.
    const refusing = await listening((_request, response) => {
      response.writeHead(401, { "content-length": 0 });
      response.end();
    });
    const { at } = await staged({ api: new URL(refusing.at) });
    const { said, closed } = await early(at, "POST /api/tasks HTTP/1.1", []);

    expect(closed).toBe(true);
    expect(said).toMatch(/^HTTP\/1\.1 401 /);
    expect(said).toMatch(/\r\nconnection: close\r\n/i);
    expect(said.match(/HTTP\/1\.1 /g)).toHaveLength(1);
  });

  it("does not take a request sent behind such a body for a request", async () => {
    const { at, asked } = await watched();
    const socket = connect(Number(new URL(at).port), "127.0.0.1");

    onTestFinished(() => {
      socket.destroy();
    });
    socket.write(
      `${["POST / HTTP/1.1", ASKING, `Content-Length: ${10 + NEXT.length}`, "", ""].join("\r\n")}0123456789`,
    );
    // What a proxy that took the connection for kept would send next: one
    // caller's request, which is the rest of that body, and then another's.
    socket.write(NEXT);
    socket.write("GET /api/after HTTP/1.1\r\nHost: app.test\r\n\r\n");

    const said = await text(socket);

    // The one refusal. Neither of the two behind it is answered, and so
    // neither is answered with what was meant for the other.
    expect(said).toMatch(/^HTTP\/1\.1 405 /);
    expect(said.match(/HTTP\/1\.1 /g)).toHaveLength(1);
    expect(asked()).toBe(0);
  });

  it("keeps the connection of a request whose body arrived whole before it was answered", async () => {
    const { at } = await staged();

    expect(
      await kept(at, "POST", "/api/tasks", JSON.stringify({ title: "Water the plants" })),
    ).toEqual({
      status: 200,
      connection: "keep-alive",
    });
  });

  it("keeps the connection of a request that brought no body, and of one that said its body was nothing", async () => {
    const { at } = await staged();

    expect(await kept(at, "GET", "/health")).toEqual({ status: 200, connection: "keep-alive" });
    expect(await kept(at, "POST", "/", "")).toEqual({ status: 405, connection: "keep-alive" });
  });

  it("answers a caller who asked whether to go on, and then the request", async () => {
    const { at, asked } = await watched();
    const answer = await inBytes(
      at,
      "POST /api/tasks HTTP/1.1",
      [ASKING, "Expect: 100-continue", "Content-Length: 2", CLOSING],
      "{}",
    );

    // Node says to go on before this server's code is asked anything, and
    // the header is not handed on: the service is asked once, with the body.
    expect(answer.status).toBe(100);
    expect(answer.body).toMatch(/^HTTP\/1\.1 200 /);
    expect(asked()).toBe(1);
  });
});
