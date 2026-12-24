import { createServer, request } from "node:http";
import type { RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished } from "vitest";

import { REFUSED, fromElsewhere, fromHereOnly, refusingElsewhere } from "../src/cross-site";

// The rule that refuses a write from another site (`src/cross-site.ts`),
// case by case, and then asked over HTTP as a browser would ask.
//
// The cases are one list. The same rule is written in Rust for a project
// whose service is a Rust one (`src/cross_site.rs`), and its test holds this
// list too, line for line: formation's own tests refuse a change to one
// that is not made to the other. So a case added here is one to add there.
//
// A line is a request and what becomes of it:
//
//   its method | its Sec-Fetch-Site | its Origin | its Host | passes or refused
//
// `-` is a header that was not sent, `""` one sent with nothing in it, and
// ` & ` parts two lines of one header.
const CASES = `
  GET     | cross-site               | https://elsewhere.example           | app.test            | passes
  HEAD    | cross-site               | https://elsewhere.example           | app.test            | passes
  OPTIONS | cross-site               | https://elsewhere.example           | app.test            | passes
  GET     | same-site                | -                                   | app.test            | passes
  POST    | same-origin              | -                                   | app.test            | passes
  POST    | none                     | -                                   | app.test            | passes
  POST    | same-origin              | https://app.test                    | app.test            | passes
  POST    | same-origin              | https://elsewhere.example           | app.test            | passes
  POST    | same-origin              | https://app.test                    | service:3000        | passes
  PUT     | same-origin              | -                                   | app.test            | passes
  PATCH   | same-origin              | -                                   | app.test            | passes
  DELETE  | same-origin              | -                                   | app.test            | passes
  POST    | cross-site               | -                                   | app.test            | refused
  POST    | cross-site               | https://elsewhere.example           | app.test            | refused
  POST    | cross-site               | https://app.test                    | app.test            | refused
  POST    | same-site                | -                                   | app.test            | refused
  POST    | same-site                | https://other.app.test              | app.test            | refused
  POST    | same-site                | https://app.test                    | app.test            | refused
  PUT     | cross-site               | -                                   | app.test            | refused
  PATCH   | cross-site               | -                                   | app.test            | refused
  DELETE  | cross-site               | -                                   | app.test            | refused
  DELETE  | same-site                | -                                   | app.test            | refused
  TRACE   | cross-site               | -                                   | app.test            | refused
  get     | cross-site               | -                                   | app.test            | refused
  POST    | Same-Origin              | -                                   | app.test            | refused
  POST    | same-origin, same-origin | -                                   | app.test            | refused
  POST    | sameorigin               | -                                   | app.test            | refused
  POST    | ""                       | -                                   | app.test            | refused
  POST    | ""                       | https://app.test                    | app.test            | refused
  POST    | same-origin & same-origin | -                                  | app.test            | refused
  POST    | same-origin & cross-site | -                                   | app.test            | refused
  POST    | cross-site & same-origin | -                                   | app.test            | refused
  POST    | none & cross-site        | https://app.test                    | app.test            | refused
  POST    | -                        | -                                   | app.test            | passes
  POST    | -                        | -                                   | -                   | passes
  PUT     | -                        | -                                   | app.test            | passes
  DELETE  | -                        | -                                   | app.test            | passes
  POST    | -                        | https://app.test                    | app.test            | passes
  POST    | -                        | http://app.test                     | app.test            | passes
  POST    | -                        | HTTPS://APP.TEST                    | app.test            | passes
  POST    | -                        | https://app.test                    | APP.Test            | passes
  POST    | -                        | https://äpp.test                    | äpp.test            | passes
  POST    | -                        | https://Äpp.test                    | äpp.test            | refused
  POST    | -                        | https://app.test:8443               | app.test:8443       | passes
  POST    | -                        | http://localhost:5173               | localhost:5173      | passes
  POST    | -                        | http://127.0.0.1:3000               | 127.0.0.1:3000      | passes
  POST    | -                        | http://[::1]:3000                   | [::1]:3000          | passes
  DELETE  | -                        | https://app.test                    | app.test            | passes
  POST    | -                        | https://elsewhere.example           | app.test            | refused
  PUT     | -                        | https://elsewhere.example           | app.test            | refused
  PATCH   | -                        | https://elsewhere.example           | app.test            | refused
  DELETE  | -                        | https://elsewhere.example           | app.test            | refused
  POST    | -                        | https://other.app.test              | app.test            | refused
  POST    | -                        | https://app.test.elsewhere.example  | app.test            | refused
  POST    | -                        | https://elsewhere.example/app.test  | app.test            | refused
  POST    | -                        | https://elsewhere.example#app.test  | app.test            | refused
  POST    | -                        | https://app.test@elsewhere.example  | app.test            | refused
  POST    | -                        | https://elsewhere.example@app.test  | app.test            | refused
  POST    | -                        | https://app.test/                   | app.test            | refused
  POST    | -                        | https://app.test:8443               | app.test            | refused
  POST    | -                        | https://app.test                    | app.test:8443       | refused
  POST    | -                        | https://app.test:443                | app.test            | refused
  POST    | -                        | https://app.test                    | service:3000        | refused
  POST    | -                        | app.test                            | app.test            | refused
  POST    | -                        | //app.test                          | app.test            | refused
  POST    | -                        | ftp://app.test                      | app.test            | refused
  POST    | -                        | null                                | app.test            | refused
  POST    | -                        | null                                | null                | refused
  POST    | -                        | ""                                  | app.test            | refused
  POST    | -                        | ""                                  | ""                  | refused
  POST    | -                        | https://                            | ""                  | refused
  POST    | -                        | https://app.test                    | -                   | refused
  POST    | -                        | https://app.test & https://app.test | app.test            | refused
  POST    | -                        | https://app.test & https://elsewhere.example | app.test   | refused
  POST    | -                        | https://elsewhere.example & https://app.test | app.test   | refused
  POST    | -                        | https://app.test                    | app.test & app.test | refused
  POST    | -                        | https://app.test                    | elsewhere.example & app.test | refused
`;

/** One case: a request's method and what it sent under each of the three names, and what becomes of it. */
type Case = Readonly<{
  line: string;
  method: string;
  site: readonly string[];
  origin: readonly string[];
  host: readonly string[];
  refused: boolean;
}>;

/** What a cell holds: no line for `-`, and otherwise one for each part, `""` being a line of nothing. */
const linesIn = (cell: string): readonly string[] =>
  cell === "-" ? [] : cell.split(" & ").map((value) => (value === '""' ? "" : value));

const cases: readonly Case[] = CASES.split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "")
  .map((line) => {
    const [method = "", site = "", origin = "", host = "", verdict = ""] = line
      .split("|")
      .map((cell) => cell.trim());

    if (verdict !== "passes" && verdict !== "refused") {
      throw new Error(`A case ends with passes or refused, and this one does not: ${line}`);
    }

    return {
      line,
      method,
      site: linesIn(site),
      origin: linesIn(origin),
      host: linesIn(host),
      refused: verdict === "refused",
    };
  });

/** A case's header lines as Node hands a request's over: a name, its value, the next name. */
const rawOf = (
  { site, origin, host }: Case,
  names = { site: "Sec-Fetch-Site", origin: "Origin", host: "Host" },
): readonly string[] => [
  ...host.flatMap((value) => [names.host, value]),
  "Accept",
  "*/*",
  ...origin.flatMap((value) => [names.origin, value]),
  ...site.flatMap((value) => [names.site, value]),
];

describe("a write from another site", () => {
  it("is told from every other request by what a browser says of it, case by case", () => {
    // Each line with what the rule made of it, so that one that is wrong
    // is shown as the line it is.
    expect(cases.map((entry) => [entry.line, fromElsewhere(entry.method, rawOf(entry))])).toEqual(
      cases.map((entry) => [entry.line, entry.refused]),
    );
  });

  it("is held against requests of both kinds, by every way a request can be refused", () => {
    const refused = cases.filter((entry) => entry.refused);

    expect(cases.length - refused.length).toBeGreaterThan(20);
    // By what `Sec-Fetch-Site` says, and by what `Origin` says where there
    // is no such header.
    expect(refused.filter((entry) => entry.site.length > 0).length).toBeGreaterThan(15);
    expect(refused.filter((entry) => entry.site.length === 0).length).toBeGreaterThan(20);
    // A sibling of this site among them, which the rule has to name to refuse.
    expect(refused.some((entry) => entry.site.join() === "same-site")).toBe(true);
  });

  it("reads a header by its name in any case of letters", () => {
    const shouted = { site: "SEC-FETCH-SITE", origin: "ORIGIN", host: "HOST" };
    const whispered = { site: "sec-fetch-site", origin: "origin", host: "host" };

    [shouted, whispered].forEach((names) => {
      expect(
        cases.map((entry) => [entry.line, fromElsewhere(entry.method, rawOf(entry, names))]),
      ).toEqual(cases.map((entry) => [entry.line, entry.refused]));
    });
  });
});

// ---- Asked over HTTP -----------------------------------------------------------
//
// The rule in front of something that answers, as a service's `listen`
// module and what serves an app put it: a request that is refused is
// answered here, and what is behind never hears of it.

/** What a server was asked, and what it said. */
type Asked = Readonly<{ status: number; type: string; said: unknown }>;

/** A server that counts what reaches it, behind the rule, and a way to ask it. */
const guarded = async (
  put: "around the listener" | "on the server",
): Promise<
  Readonly<{
    ask: (method: string, lines: readonly string[], body?: string) => Promise<Asked>;
    reached: () => readonly string[];
  }>
> => {
  const reached = new Set<string>();
  const answering: RequestListener = (asked, response) => {
    void text(asked).then((body) => {
      reached.add(`${asked.method ?? ""} ${body}`);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ took: body }));
    });
  };
  const server =
    put === "around the listener" ? createServer(fromHereOnly(answering)) : createServer(answering);

  if (put === "on the server") refusingElsewhere(server);

  onTestFinished(
    () =>
      new Promise<void>((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      }),
  );
  await new Promise<void>((up) => {
    server.listen(0, "127.0.0.1", up);
  });

  const { port } = server.address() as AddressInfo;

  return {
    reached: () => [...reached],
    ask: (method, lines, body = "") =>
      new Promise((resolve, reject) => {
        request(
          {
            host: "127.0.0.1",
            port,
            method,
            path: "/anything",
            agent: false,
            // Given as lines, so that what is sent is what is written here.
            headers: ["Host", "app.test", ...lines, "Content-Length", String(body.length)],
          },
          (response) => {
            text(response).then(
              (said) =>
                resolve({
                  status: response.statusCode ?? 0,
                  type: response.headers["content-type"] ?? "",
                  said: said === "" ? undefined : (JSON.parse(said) as unknown),
                }),
              reject,
            );
          },
        )
          .on("error", reject)
          .end(body);
      }),
  };
};

describe.each(["around the listener", "on the server"] as const)("the rule, put %s", (put) => {
  it("answers a write from another site itself, 403 and a sentence, and nothing behind it is asked", async () => {
    const { ask, reached } = await guarded(put);
    const answer = await ask(
      "POST",
      ["Origin", "https://elsewhere.example", "Sec-Fetch-Site", "cross-site"],
      '{"title":"not theirs to make"}',
    );

    expect(answer).toEqual({
      status: 403,
      type: "application/json; charset=utf-8",
      said: REFUSED,
    });
    expect(REFUSED.error).toBe("cross_site");
    expect(REFUSED.message).toMatch(/another site/);
    expect(reached()).toEqual([]);
  });

  it("hands on what a page of this origin sent, what no browser sent, and every read", async () => {
    const { ask, reached } = await guarded(put);

    expect((await ask("POST", ["Sec-Fetch-Site", "same-origin"], "from here")).status).toBe(200);
    expect((await ask("POST", [], "from a program")).status).toBe(200);
    expect((await ask("POST", ["Origin", "http://app.test"], "from an old browser")).status).toBe(
      200,
    );
    expect((await ask("GET", ["Sec-Fetch-Site", "cross-site"])).status).toBe(200);
    expect(reached()).toEqual([
      "POST from here",
      "POST from a program",
      "POST from an old browser",
      "GET ",
    ]);
  });

  it("refuses a sibling of this site, and an origin that is not the one asked", async () => {
    const { ask, reached } = await guarded(put);

    expect((await ask("POST", ["Sec-Fetch-Site", "same-site"], "x")).status).toBe(403);
    expect((await ask("DELETE", ["Origin", "https://elsewhere.example"])).status).toBe(403);
    expect((await ask("PUT", ["Origin", "https://other.app.test"], "x")).status).toBe(403);
    expect(reached()).toEqual([]);
  });
});
