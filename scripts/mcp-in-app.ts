import { readFileSync } from "node:fs";
import { request } from "node:http";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished } from "vitest";

import type { Audit, AuditEntry, Identify, Repositories } from "../src/app";
import { authentication, createApp, memoryRepositories } from "../src/app";
import { REFUSED } from "../src/cross-site";
import { listen } from "../src/listen";
import { TOOLS } from "../src/mcp/tools";
import { LOCAL } from "../src/settings";
import { callers } from "./graphql-callers";

// What `POST /mcp` answers in a project as it is created and served: on a
// port, through the project's own `src/listen.ts`. `scripts/golden-app.mjs`
// puts this beside the app's own tests (`test/mcp.test.ts`) in the app it
// creates with `--mcp tools`, and plants the faults this is there to notice.
//
// Who is calling is found as `test/graphql-callers.ts` says, which the same
// script puts there: by the project's own `src/auth.ts`, from a token signed
// for the test, in a project created checking tokens, and by taking a caller
// at their word in one created asking nobody.
//
// Not one of the template's own tests, which are written once, when a project
// is created, and are the same in every project: most have no such endpoint.
//
// What is asked here is what only a project put together shows: that the app
// mounts the route and hands it the app's own way of finding a caller, the
// app's own record and the name the app was given, that the rule about other
// sites stands in front of it as it stands in front of every write, and that
// a request's id and address are the ones the server gave it. What a message
// may be, and what each tool answers, is held where the generated modules are
// tested by themselves (`examples/golden-api/src/mcp.test.ts`).
//
// It asks about tasks, the one resource the project is created with, so it
// goes on passing whatever is added beside them. And it reads the config for
// what the project was told: whether callers are asked who they are, and
// whether reads are put on record.

const { server } = JSON.parse(
  readFileSync(new URL("../formation.config.json", import.meta.url), "utf8"),
) as Readonly<{ server: Readonly<{ audit?: string; mcp?: string }> }>;
const READS_KEPT = server.audit === "reads-and-writes";
const ASKED_WHO = authentication !== undefined;

type Answer = Readonly<{
  status: number;
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  body: unknown;
}>;

type Given = Readonly<{
  method?: string;
  /** Header lines as they are sent: a name, its value, the next name. */
  lines?: readonly string[];
  body?: string;
}>;

/** What a call of a tool came back with. */
type Called = Readonly<{
  isError?: boolean;
  structuredContent?: unknown;
  content?: readonly Readonly<{ type: string; text: string }>[];
}>;

const JSON_SENT = ["Content-Type", "application/json"];

const INFO = { title: "Tasks for a test", version: "9.9.9" } as const;

/**
 * The app on a port of its own, for the length of one test: what it put on
 * record, how often it asked who was calling, and a way to ask it.
 */
const started = async (repositories: Repositories = memoryRepositories()) => {
  const { identify: checked, known: bearer, mistaken } = await callers();
  const identified = { times: 0 };
  const identify: Identify = (header) => {
    identified.times += 1;

    return checked(header);
  };
  const entries: AuditEntry[] = [];
  const audit: Audit = (entry) => {
    entries.push(entry);
  };
  const listening = await listen(createApp(repositories, INFO, identify, audit), LOCAL);

  onTestFinished(() => listening.close());

  const ask = (path: string, { method = "POST", lines = [], body = "" }: Given = {}) =>
    new Promise<Answer>((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port: listening.port,
          method,
          path,
          agent: false,
          // Given as lines, so that what is sent is what is written here.
          headers: [
            "Host",
            `127.0.0.1:${listening.port}`,
            ...lines,
            "Content-Length",
            String(Buffer.byteLength(body)),
          ],
        },
        (response) => {
          text(response).then((said) => {
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              // A path the app has nothing at is answered in plain words.
              body: String(response.headers["content-type"]).startsWith("application/json")
                ? (JSON.parse(said) as unknown)
                : said,
            });
          }, reject);
        },
      )
        .on("error", reject)
        .end(body);
    });
  /** One message, as a program sends one: JSON, and whatever lines say who it is from. */
  const told = (message: unknown, lines: readonly string[] = []) =>
    ask("/mcp", { lines: [...JSON_SENT, ...lines], body: JSON.stringify(message) });

  return {
    port: listening.port,
    entries,
    identified,
    ask,
    told,
    /** The header lines of somebody who may do everything the project lets anybody do. */
    bearer,
    /** And of somebody the project must not take for them. */
    mistaken,
    /** One call of one tool, and the answer with what the tool said taken out of it. */
    called: async (
      name: string,
      given: Readonly<Record<string, unknown>>,
      lines: readonly string[] = [],
    ) => {
      const answer = await told(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: given } },
        lines,
      );

      return {
        answer,
        result: ((answer.body as Readonly<{ result?: Called }>).result ?? {}) as Called,
      };
    },
    /** A task made through the routes, by somebody the project lets write. */
    made: async (title: string): Promise<Readonly<Record<string, unknown>>> => {
      const answer = await ask("/tasks", {
        lines: [...JSON_SENT, ...(await bearer())],
        body: JSON.stringify({ title }),
      });

      expect(answer.status).toBe(201);

      return answer.body as Readonly<Record<string, unknown>>;
    },
  };
};

/** What an entry says, without the id of the request it is under. */
const said = ({ request: _under, ...entry }: AuditEntry): unknown => entry;

describe("tools for an agent, in the project as it is served", () => {
  it("are turned on in this project, and there is one for each thing an agent may do to a task", () => {
    expect(server.mcp).toBe("tools");
    // The tasks', whatever has been added beside them.
    expect(TOOLS.map((tool) => tool.name).filter((name) => name.startsWith("tasks_"))).toEqual([
      "tasks_list",
      "tasks_read",
      "tasks_create",
    ]);
  });

  it("says hello at POST /mcp as the service the app was told it is, and lists its tools", async () => {
    const { told } = await started();
    const hello = await told({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
      },
    });
    const listed = await told({ jsonrpc: "2.0", id: 2, method: "tools/list" });

    expect(hello.status).toBe(200);
    expect(hello.body).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "Tasks for a test", version: "9.9.9" },
      },
    });
    expect(listed.body).toMatchObject({ id: 2, result: { tools: TOOLS } });
    expect(listed.headers["cache-control"]).toBe("no-store");
  });

  it("answers a call at POST /mcp with what the route answers the same caller", async () => {
    const { ask, bearer, called, made } = await started();
    const first = await made("Write the docs");
    const who = await bearer();
    const listed = await ask("/tasks?sort=title", { method: "GET", lines: who });
    const read = await ask(`/tasks/${String(first["id"])}`, { method: "GET", lines: who });
    const list = await called("tasks_list", { sort: "title" }, who);
    const one = await called("tasks_read", { id: first["id"] }, who);
    const created = await called("tasks_create", { title: "Read them" }, who);
    const made2 = created.result.structuredContent as Readonly<Record<string, unknown>>;

    expect([list.answer.status, one.answer.status, created.answer.status]).toEqual([200, 200, 200]);
    expect(list.result.isError).toBeUndefined();
    expect(list.result.structuredContent).toEqual(listed.body);
    // Once as data, and once as the same JSON in text.
    expect(JSON.parse(list.result.content?.[0]?.text ?? "null")).toEqual(listed.body);
    expect(one.result.structuredContent).toEqual(read.body);
    expect(created.result.isError).toBeUndefined();
    expect(made2).toMatchObject({ title: "Read them" });
    // What the tool created is there for the route to read.
    expect(
      (await ask(`/tasks/${String(made2["id"])}`, { method: "GET", lines: who })).body,
    ).toEqual(made2);
    // And what the route refuses, the tool refuses in the route's words.
    const refused = await ask("/tasks", { lines: [...JSON_SENT, ...who], body: "{}" });
    const same = await called("tasks_create", {}, who);

    expect(refused.status).toBe(422);
    expect(same.result).toMatchObject({ isError: true, structuredContent: refused.body });
  });

  it("answers no stream and no session: a GET or a DELETE is told that POST is the one method", async () => {
    const { ask, bearer, identified } = await started();
    const who = await bearer();
    const answers = await Promise.all(
      ["GET", "DELETE"].map((method) => ask("/mcp", { method, lines: who })),
    );

    expect(answers.map((answer) => [answer.status, answer.headers["allow"]])).toEqual([
      [405, "POST"],
      [405, "POST"],
    ]);
    expect(identified.times).toBe(0);
  });

  it("asks who is calling as the routes do, by the way the app was handed to find out", async () => {
    const { ask, bearer, mistaken, made, called } = await started();
    const { id } = await made("Only for whoever may read it");
    const unsigned = await called("tasks_read", { id });
    const other = await called("tasks_read", { id }, await mistaken());
    const signed = await called("tasks_read", { id }, await bearer());
    const route = await ask(`/tasks/${String(id)}`, { method: "GET" });

    expect(signed.result.structuredContent).toMatchObject({ id });
    expect(signed.result.isError).toBeUndefined();

    if (!ASKED_WHO) {
      // A project that asks nobody answers everybody, here as on its routes.
      expect(route.status).toBe(200);
      expect(unsigned.result).toEqual(signed.result);

      return;
    }

    expect(route.status).toBe(401);
    [unsigned, other].forEach(({ answer, result }) => {
      // The request was a message and was read, so it is a 200, and the
      // result says what the route says: its words, and how to come back.
      expect(answer.status).toBe(200);
      expect(answer.headers["www-authenticate"]).toBe(route.headers["www-authenticate"]);
      expect(result).toMatchObject({ isError: true, structuredContent: route.body });
    });
  });

  it("is asked who is calling once for a call, and not at all for what asks no handler", async () => {
    const { bearer, identified, told, called } = await started();
    const who = await bearer();

    await told({ jsonrpc: "2.0", id: 1, method: "ping" }, who);
    await told({ jsonrpc: "2.0", id: 2, method: "tools/list" }, who);
    await told({ jsonrpc: "2.0", method: "notifications/initialized" }, who);
    expect(identified.times).toBe(0);
    await called("tasks_list", {}, who);
    expect(identified.times).toBe(ASKED_WHO ? 1 : 0);
  });

  it("refuses a call a page of another site had a browser send, before the app hears of it", async () => {
    const { ask, bearer, entries, identified, made } = await started();

    await made("Not for another site's page");

    const before = { entries: entries.length, identified: identified.times };
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "tasks_create", arguments: { title: "Planted" } },
    });
    const who = await bearer();
    const elsewhere = await ask("/mcp", {
      lines: [
        ...JSON_SENT,
        "Origin",
        "https://elsewhere.example",
        "Sec-Fetch-Site",
        "cross-site",
        ...who,
      ],
      body,
    });
    const sibling = await ask("/mcp", {
      lines: [...JSON_SENT, "Sec-Fetch-Site", "same-site", ...who],
      body,
    });

    expect([elsewhere.status, sibling.status]).toEqual([403, 403]);
    // The project's own rule, where it listens: its words, and not the tools'.
    expect(elsewhere.body).toEqual(REFUSED);
    expect(sibling.body).toEqual(REFUSED);
    expect(identified.times).toBe(before.identified);
    expect(entries.length).toBe(before.entries);
  });

  it("refuses a call any page had a browser send, one that says it is this service's own too", async () => {
    const { ask, bearer, entries, identified, port, made } = await started();

    await made("Not for a page at all");

    const before = { entries: entries.length, identified: identified.times };
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "tasks_list" },
    });
    const who = await bearer();
    // What the rule where the project listens lets through, since a page of
    // this origin may write to its routes: a name made to point at this
    // address is "this origin" to a browser (DNS rebinding). No page is a
    // client of this endpoint, so here each is refused.
    const answers = await Promise.all(
      [
        ["Origin", `http://127.0.0.1:${port}`, "Sec-Fetch-Site", "same-origin"],
        ["Origin", `http://127.0.0.1:${port}`],
        ["Sec-Fetch-Site", "same-origin"],
        ["Sec-Fetch-Site", "none"],
      ].map((lines) => ask("/mcp", { lines: [...JSON_SENT, ...lines, ...who], body })),
    );

    answers.forEach((answer) => {
      expect(answer.status).toBe(403);
      expect(answer.body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32000 } });
    });
    expect(identified.times).toBe(before.identified);
    expect(entries.length).toBe(before.entries);
    // The same call with neither line, which is what a program sends, is answered.
    expect((await ask("/mcp", { lines: [...JSON_SENT, ...who], body })).body).toMatchObject({
      result: { structuredContent: { total: 1 } },
    });
  });

  it("reads no body that is not said to be JSON, which is all a page of another site can send unasked", async () => {
    const { ask, bearer, identified, entries } = await started();
    const who = await bearer();
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "tasks_create", arguments: { title: "Not JSON, by what it says" } },
    });
    // The three kinds of body a browser sends for a form or a script without
    // asking the server first, and one sent as nothing at all.
    const answers = await Promise.all(
      [
        ["Content-Type", "text/plain"],
        ["Content-Type", "application/x-www-form-urlencoded"],
        ["Content-Type", "multipart/form-data; boundary=x"],
        [],
      ].map((type) => ask("/mcp", { lines: [...type, ...who], body })),
    );

    expect(answers.map((answer) => answer.status)).toEqual([415, 415, 415, 415]);
    answers.forEach((answer) =>
      expect(answer.body).toMatchObject({
        jsonrpc: "2.0",
        id: null,
        error: { data: { error: "unsupported_media_type" } },
      }),
    );
    expect(identified.times).toBe(0);
    expect(entries).toEqual([]);
  });

  it("puts what a call did on record as the route does, under the request the server gave an id", async () => {
    const { ask, bearer, entries, made, called } = await started();
    const { id } = await made("On record");
    const who = await bearer();
    // The routes first, asked the same three things by the same caller: what
    // they put on record is what the calls have to.
    const before = entries.length;
    const listed = await ask("/tasks", { method: "GET", lines: who });
    const read = await ask(`/tasks/${String(id)}`, { method: "GET", lines: who });
    const refused = await ask("/tasks", { lines: [...JSON_SENT, ...who], body: "{}" });
    const routed = entries.slice(before);
    const calls = [
      await called("tasks_list", {}, who),
      await called("tasks_read", { id }, who),
      await called("tasks_create", {}, who),
    ];
    const written = entries.slice(before + routed.length);
    const given = calls.map(({ answer }) => answer.headers["x-request-id"]);

    expect([listed.status, read.status, refused.status]).toEqual([200, 200, 422]);
    // A write is on record in every project, and a read where the project keeps its reads.
    expect(written.map((entry) => entry.operation)).toEqual(
      READS_KEPT ? ["list", "read", "create"] : ["create"],
    );
    // Saying what the routes' say: what was asked for, of which record, by
    // whom where the project asks, what it was answered, and where it came from.
    expect(written.map(said)).toEqual(routed.map(said));
    expect(written.map((entry) => entry.peer)).toEqual(written.map(() => "127.0.0.1"));
    expect(written.at(-1)).toMatchObject({ resource: "tasks", operation: "create", status: 422 });
    // Each under the id its own answer carries, which is that request's and no other's.
    expect(written.map((entry) => entry.request)).toEqual(READS_KEPT ? given : given.slice(-1));
    given.slice(READS_KEPT ? 0 : -1).forEach((under) => expect(under).toMatch(/^[0-9a-f-]{36}$/));
    expect(new Set([...given, ...routed.map((entry) => entry.request)]).size).toBe(
      given.length + routed.length,
    );
  });
});
