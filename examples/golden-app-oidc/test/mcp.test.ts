import { readFileSync } from "node:fs";
import { request } from "node:http";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished } from "vitest";

import type { Audit, AuditEntry, Identify, ResourceExample, Repositories } from "../src/app";
import {
  authentication,
  createApp,
  examples,
  grants,
  linked,
  listable,
  memoryRepositories,
  resources,
} from "../src/app";
import { REFUSED } from "../src/cross-site";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";
import { callers } from "./callers";

// What `POST /mcp` answers in this project as it is served: on a port, through
// its own `src/listen.ts`. The endpoint is there once formation.config.json
// says `"mcp": "tools"` under "server" and `npm run sync` has run. Until then
// every case here is skipped, and from then on every case is asked: the config
// alone decides, so a project told to have the tools and left without them fails.
//
// Nothing here is imported from `src/mcp/`, which most projects do not have:
// this file has to compile in those too. What the tools are is asked of the
// endpoint, as a client asks it.
//
// Who is calling is found as `test/callers.ts` says.
//
// What is asked is what only a project put together shows: that the app
// mounts the route and hands it the app's own way of finding a caller, the
// app's own record and the name the app was given, that the rule about other
// sites stands in front of it as it stands in front of every write, and that
// a request's id and address are the ones the server gave it. So a tool is
// held to its route: asked the same by the same caller, each answers the same
// and leaves the same on record.
//
// It asks about one resource, whichever this project has that will do (see
// `suited`), and so goes on passing as resources are added and taken out.

/**
 * formation.config.json as it is written, without the mark some editors begin
 * a file with (U+FEFF), as `test/app.test.ts` reads it. Read for what the
 * project was told: whether it has the tools, and whether reads are put on record.
 */
const { server } = JSON.parse(
  readFileSync(new URL("../formation.config.json", import.meta.url), "utf8").replace(/^\uFEFF/, ""),
) as Readonly<{ server: Readonly<{ audit?: string; mcp?: string }> }>;
const TOOLS_ON = server.mcp === "tools";
const READS_KEPT = server.audit === "reads-and-writes";
const ASKED_WHO = authentication !== undefined;

/** What an agent may do to a resource, where the resource has it, in the order the cases prefer. */
const OPERATIONS = ["read", "list", "create"] as const;

type Operation = (typeof OPERATIONS)[number];

/** The first of them a caller has to be known for, or none where anyone may do all three. */
const guardedIn = ({ resource }: ResourceExample): Operation | undefined =>
  OPERATIONS.find((operation) => (grants[resource]?.[operation] ?? "anyone") !== "anyone");

/**
 * The resources these cases can ask about: one that can be created, read and
 * listed, has an example that can be sent as it stands, and has a rule of its
 * schema's to break.
 */
const suited = examples.filter(
  (example) =>
    OPERATIONS.every((operation) => example.operations.includes(operation)) &&
    example.refused.length > 0,
);

/**
 * The one they do ask about: one that asks who is calling, where there is one.
 * In a project with none that will do, the cases that need a record are
 * skipped. Those that need none are still asked.
 */
const chosen = suited.find((example) => guardedIn(example) !== undefined) ?? suited[0];
const NONE_SUITED = chosen === undefined;

/** The one asked about, in a case that is skipped where there is none. */
const asked = (): ResourceExample => {
  if (chosen === undefined) throw new Error("This case is for a project with a resource to ask.");

  return chosen;
};

/** What a tool is called: the resource's path with its hyphens as underscores, and the operation. */
const toolOf = (resource: string, operation: Operation): string =>
  `${resource.replaceAll("-", "_")}_${operation}`;

type Body = Readonly<Record<string, unknown>>;

/** A body that creates a record of the resource. */
const accepted = (): Body => asked().bodies.create as Body;

/** The same with one thing wrong with it, which the schema refuses. */
const broken = (): Body => {
  const [wrong] = asked().refused;
  const { [wrong?.field ?? ""]: _, ...rest } = accepted();

  return wrong?.value === undefined ? rest : { ...rest, [wrong.field]: wrong.value };
};

/** Where a record made of the resource is, and what names it to the tool that reads one. */
const addressOf = (record: Body): string =>
  `/${asked().resource}/${encodeURIComponent(String(record[asked().key]))}`;
const keyOf = (record: Body): Body => ({ [asked().key]: record[asked().key] });

/** A call of a tool, as the message a client sends. */
const calling = (operation: Operation, given: Body): string =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: toolOf(asked().resource, operation), arguments: given },
  });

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

/** A tool, as far as these cases read one. */
type Tool = Readonly<{
  name: string;
  inputSchema: Readonly<{ type?: unknown }>;
  annotations: Readonly<{ readOnlyHint?: unknown }>;
}>;

const JSON_SENT = ["Content-Type", "application/json"];

const INFO = { title: "Tasks for a test", version: "9.9.9" } as const;

/** One question, as a tool is given it and as its route is sent it. */
const putTo = (
  operation: Operation,
  record: Body = {},
): Readonly<{ given: Body; path: string; sent: Given }> => {
  switch (operation) {
    case "read":
      return { given: keyOf(record), path: addressOf(record), sent: { method: "GET" } };
    case "list":
      return { given: {}, path: `/${asked().resource}`, sent: { method: "GET" } };
    case "create":
      return {
        given: accepted(),
        path: `/${asked().resource}`,
        sent: { lines: JSON_SENT, body: JSON.stringify(accepted()) },
      };
  }
};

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
    called: async (operation: Operation, given: Body, lines: readonly string[] = []) => {
      const answer = await ask("/mcp", {
        lines: [...JSON_SENT, ...lines],
        body: calling(operation, given),
      });

      return {
        answer,
        result: ((answer.body as Readonly<{ result?: Called }>).result ?? {}) as Called,
      };
    },
    /** A record made through the routes, by somebody the project lets write. */
    made: async (): Promise<Body> => {
      const answer = await ask(`/${asked().resource}`, {
        lines: [...JSON_SENT, ...(await bearer())],
        body: JSON.stringify(accepted()),
      });

      expect(answer).toMatchObject({ status: 201 });

      return answer.body as Body;
    },
    /** How many records are stored, as the route tells somebody who may be told of each. */
    stored: async (): Promise<unknown> => {
      const answer = await ask(`/${asked().resource}`, { method: "GET", lines: await bearer() });

      return (answer.body as Readonly<{ total?: unknown }>).total;
    },
  };
};

/** What an entry says, without the id of the request it is under. */
const said = ({ request: _under, ...entry }: AuditEntry): unknown => entry;

// Skipped as a whole in a project that has no tools, which is most: nothing
// answers at `/mcp` there.
describe.skipIf(!TOOLS_ON)("tools for an agent, in the project as it is served", () => {
  it("are one for each of list, read and create that a resource has, and none for what it has not", async () => {
    const { told } = await started();
    const listed = await told({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const { tools } = (listed.body as Readonly<{ result: Readonly<{ tools: readonly Tool[] }> }>)
      .result;
    const published = [...examples, ...linked];
    // What the app publishes of each resource. One it has no example of says
    // no more of itself than whether it can be listed.
    const unsaid = resources.filter(
      (resource) => !published.some((example) => example.resource === resource),
    );
    const expected = [
      ...published.flatMap(({ resource, operations }) =>
        OPERATIONS.filter((operation) => operations.includes(operation)).map((operation) =>
          toolOf(resource, operation),
        ),
      ),
      ...unsaid
        .filter((resource) => listable.includes(resource))
        .map((resource) => toolOf(resource, "list")),
    ];
    const unknown = unsaid.flatMap((resource) => [
      toolOf(resource, "read"),
      toolOf(resource, "create"),
    ]);

    expect(
      [...tools.map((tool) => tool.name).filter((name) => !unknown.includes(name))].sort(),
    ).toEqual([...expected].sort());
    // Each says what it takes, and whether it only reads, which is what a
    // client goes by when it asks somebody before a call.
    tools.forEach((tool) => {
      expect(tool.inputSchema.type, tool.name).toBe("object");
      expect(tool.annotations.readOnlyHint, tool.name).toBe(!tool.name.endsWith("_create"));
    });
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
        serverInfo: { name: INFO.title, version: INFO.version },
      },
    });
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ id: 2, result: { tools: expect.any(Array) } });
    expect(listed.headers["cache-control"]).toBe("no-store");
  });

  it.skipIf(NONE_SUITED)(
    "answers a call at POST /mcp with what the route answers the same caller",
    async () => {
      const { ask, bearer, called } = await started();
      const { resource } = asked();
      const who = await bearer();
      // Made by the tool, so that what the routes answer below is what it stored.
      const created = await called("create", accepted(), who);

      expect(created.answer.status).toBe(200);
      expect(created.result.isError, JSON.stringify(created.result)).toBeUndefined();

      const record = created.result.structuredContent as Body;
      const from = (path: string): Promise<Answer> => ask(path, { method: "GET", lines: who });
      const read = await from(addressOf(record));
      const listed = await from(`/${resource}`);
      // Past the one record there is: a list that lost what it was asked holds it.
      const past = await from(`/${resource}?offset=1`);
      const one = await called("read", keyOf(record), who);
      const list = await called("list", {}, who);
      const further = await called("list", { offset: 1 }, who);

      expect(read).toMatchObject({ status: 200, body: record });
      expect(listed).toMatchObject({ status: 200, body: { items: [record], total: 1 } });
      expect(past).toMatchObject({ status: 200, body: { items: [], total: 1 } });
      expect([one, list, further].map(({ answer }) => answer.status)).toEqual([200, 200, 200]);
      expect([one, list, further].map(({ result }) => result.isError)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      expect(one.result.structuredContent).toEqual(read.body);
      expect(list.result.structuredContent).toEqual(listed.body);
      expect(further.result.structuredContent).toEqual(past.body);
      // Once as data, and once as the same JSON in text.
      expect(JSON.parse(list.result.content?.[0]?.text ?? "null")).toEqual(listed.body);

      // And what the route refuses, the tool refuses in the route's words.
      const refused = await ask(`/${resource}`, {
        lines: [...JSON_SENT, ...who],
        body: JSON.stringify(broken()),
      });
      const same = await called("create", broken(), who);

      expect(refused.status).toBe(422);
      expect(same.result).toMatchObject({ isError: true, structuredContent: refused.body });
      expect((await from(`/${resource}`)).body).toEqual(listed.body);
    },
  );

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

  it.skipIf(NONE_SUITED)(
    "asks who is calling as the routes do, by the way the app was handed to find out",
    async () => {
      const { ask, bearer, mistaken, made, stored, called } = await started();
      const guarded = guardedIn(asked());
      const operation = guarded ?? "read";
      // A create is asked about with nothing stored: a key its body names
      // would be taken by a record made first.
      const record = operation === "create" ? undefined : await made();
      const before = await stored();
      const { given, path, sent } = putTo(operation, record);
      const route = await ask(path, sent);
      const unsigned = await called(operation, given);
      const other = await called(operation, given, await mistaken());
      const unchanged = await stored();
      const signed = await called(operation, given, await bearer());

      expect(signed.result.isError, JSON.stringify(signed.result)).toBeUndefined();
      expect(signed.result.structuredContent).toBeDefined();

      if (guarded === undefined) {
        // Where anybody may, everybody is answered, here as on the routes.
        expect(route.status).toBe(200);
        expect(unsigned.result).toEqual(signed.result);

        return;
      }

      expect(route.status).toBe(401);
      expect(unchanged).toBe(before);
      [unsigned, other].forEach(({ answer, result }) => {
        // The status the route gives, since a client signs in again on a 401 and
        // on nothing a result says. The result says the rest: the route's own
        // words, and how to come back.
        expect(answer.status).toBe(401);
        expect(answer.headers["www-authenticate"]).toBe(route.headers["www-authenticate"]);
        expect(result).toMatchObject({ isError: true, structuredContent: route.body });
      });
    },
  );

  it.skipIf(NONE_SUITED)(
    "is asked who is calling once for a call, and not at all for what asks no handler",
    async () => {
      const { bearer, identified, told, called } = await started();
      const who = await bearer();

      await told({ jsonrpc: "2.0", id: 1, method: "ping" }, who);
      await told({ jsonrpc: "2.0", id: 2, method: "tools/list" }, who);
      await told({ jsonrpc: "2.0", method: "notifications/initialized" }, who);
      expect(identified.times).toBe(0);
      await called("list", {}, who);
      expect(identified.times).toBe(ASKED_WHO ? 1 : 0);
    },
  );

  it.skipIf(NONE_SUITED)(
    "refuses a call a page of another site had a browser send, before the app hears of it",
    async () => {
      const { ask, bearer, entries, identified, stored } = await started();
      const body = calling("create", accepted());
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
      expect(identified.times).toBe(0);
      expect(entries).toEqual([]);
      expect(await stored()).toBe(0);
    },
  );

  it.skipIf(NONE_SUITED)(
    "refuses a call any page had a browser send, one that says it is this service's own too",
    async () => {
      const { ask, bearer, entries, identified, port, stored } = await started();
      const body = calling("create", accepted());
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
      expect(identified.times).toBe(0);
      expect(entries).toEqual([]);
      expect(await stored()).toBe(0);
      // The same call with neither line, which is what a program sends, is answered.
      expect((await ask("/mcp", { lines: [...JSON_SENT, ...who], body })).status).toBe(200);
      expect(await stored()).toBe(1);
    },
  );

  it.skipIf(NONE_SUITED)(
    "reads no body that is not said to be JSON, which is all a page of another site can send unasked",
    async () => {
      const { ask, bearer, identified, entries, stored } = await started();
      const who = await bearer();
      const body = calling("create", accepted());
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
      expect(await stored()).toBe(0);
    },
  );

  it.skipIf(NONE_SUITED)(
    "puts what a call did on record as the route does, under the request the server gave an id",
    async () => {
      const { ask, bearer, entries, made, called } = await started();
      const { resource } = asked();
      const record = await made();
      const who = await bearer();
      // The routes first, asked the same three things by the same caller: what
      // they put on record is what the calls have to.
      const before = entries.length;
      const listed = await ask(`/${resource}`, { method: "GET", lines: who });
      const read = await ask(addressOf(record), { method: "GET", lines: who });
      const refused = await ask(`/${resource}`, {
        lines: [...JSON_SENT, ...who],
        body: JSON.stringify(broken()),
      });
      const routed = entries.slice(before);
      const calls = [
        await called("list", {}, who),
        await called("read", keyOf(record), who),
        await called("create", broken(), who),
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
      expect(written.at(-1)).toMatchObject({ resource, operation: "create", status: 422 });
      // Each under the id its own answer carries, which is that request's and no other's.
      expect(written.map((entry) => entry.request)).toEqual(READS_KEPT ? given : given.slice(-1));
      given.slice(READS_KEPT ? 0 : -1).forEach((under) => expect(under).toMatch(/^[0-9a-f-]{36}$/));
      expect(new Set([...given, ...routed.map((entry) => entry.request)]).size).toBe(
        given.length + routed.length,
      );
    },
  );
});
