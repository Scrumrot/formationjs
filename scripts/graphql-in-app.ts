import { readFileSync } from "node:fs";
import { request } from "node:http";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished } from "vitest";

import type { Audit, AuditEntry, Identify, Repositories } from "../src/app";
import { authentication, createApp, memoryRepositories } from "../src/app";
import { REFUSED } from "../src/cross-site";
import { schemaText } from "../src/graphql/schema";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";
import { callers } from "./callers";

// What `POST /graphql` answers in a project as it is created and served: on a
// port, through the project's own `src/listen.ts`, under whichever web
// framework the project was created on. `scripts/golden-app.mjs` puts this
// beside the app's own tests (`test/graphql.test.ts`) when it turns the
// surface on ("graphql": "graph" under "server"), and plants the faults this
// is there to notice.
//
// Who is calling is found as the project's own `test/callers.ts` says, which
// its template wrote: by `src/auth.ts`, from a token signed for the test, in a
// project created checking tokens, and by taking a caller at their word in one
// created asking nobody.
//
// Not one of the template's own tests, which are written once, when a project
// is created, and are the same in every project: most answer no GraphQL.
//
// What is asked here is what only a project put together shows: that the app
// mounts the route and hands it the app's own way of finding a caller and the
// app's own record, that the rule about other sites stands in front of it as
// it stands in front of every write, and that a request's id and address are
// the ones the server gave it. What a query may ask, and what each field
// answers, is held where the generated modules are tested by themselves.
//
// It asks about tasks, the one resource the project is created with, so it
// goes on passing whatever is added beside them. And it reads the config for
// what the project was told: whether callers are asked who they are, and
// whether reads are put on record.

const { server } = JSON.parse(
  readFileSync(new URL("../formation.config.json", import.meta.url), "utf8"),
) as Readonly<{ server: Readonly<{ audit?: string; graphql?: string }> }>;
const READS_KEPT = server.audit === "reads-and-writes";
const ASKED_WHO = authentication !== undefined;

/**
 * An entry with how many records a list handed over. The app's own type says
 * that only in a project that keeps its reads, and this is compiled in one
 * that does not too.
 */
type Kept = AuditEntry & Readonly<{ returned?: number }>;

/** The handlers that only read: as text, since a project that keeps no read has no entry of one to compare with. */
const READING: readonly string[] = ["read", "list"];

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

/**
 * The app on a port of its own, for the length of one test: its storage, what
 * it put on record, how often it asked who was calling, and a way to ask it.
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
  const listening = await listen(createApp(repositories, undefined, identify, audit), LOCAL);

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
  const JSON_SENT = ["Content-Type", "application/json"];

  return {
    entries,
    identified,
    ask,
    /** The header lines of somebody who may do everything the project lets anybody do. */
    bearer,
    /** And of somebody the project must not take for them. */
    mistaken,
    /** A query, as a program sends one: JSON, and whatever lines say who it is from. */
    query: (document: string, lines: readonly string[] = []) =>
      ask("/graphql", {
        lines: [...JSON_SENT, ...lines],
        body: JSON.stringify({ query: document }),
      }),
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

const TASKS = "{ tasks { total items { id title } } }";

describe("GraphQL, in the project as it is served", () => {
  it("is turned on in this project, and the schema it answers says so", () => {
    expect(server.graphql).toBe("graph");
    expect(schemaText).toContain("type Query {");
    expect(schemaText).toMatch(/^ {2}tasks\(/m);
    expect(schemaText).toMatch(/^ {2}task\(/m);
  });

  it("answers a query at POST /graphql with what the routes answer the same caller", async () => {
    const { ask, bearer, made, query } = await started();
    const first = await made("Write the docs");
    const second = await made("Read them");
    const who = await bearer();
    const answer = await query(
      `{ tasks(sort: { by: title }) { total items { id title done } } task(id: "${String(first["id"])}") { id title } }`,
      who,
    );
    const listed = await ask("/tasks?sort=title", { method: "GET", lines: who });
    const page = listed.body as Readonly<{
      total: number;
      items: readonly Readonly<Record<string, unknown>>[];
    }>;

    expect(answer.status).toBe(200);
    // The media type. Express and Fastify say the charset after it, and Hono does not.
    expect(String(answer.headers["content-type"]).split(";")[0]).toBe("application/json");
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(page.total).toBe(2);
    expect(answer.body).toEqual({
      data: {
        tasks: {
          total: page.total,
          items: page.items.map(({ id, title, done }) => ({ id, title, done })),
        },
        task: { id: first["id"], title: "Write the docs" },
      },
    });
    expect(page.items.map((item) => item["id"])).toEqual([second["id"], first["id"]]);
  });

  it("is not answered to a GET, whatever its address holds", async () => {
    const { ask, bearer, identified } = await started();
    const answer = await ask(`/graphql?query=${encodeURIComponent(TASKS)}`, {
      method: "GET",
      lines: await bearer(),
    });

    expect(answer.status).toBe(404);
    expect(identified.times).toBe(0);
  });

  it("asks who is calling as the routes do, by the way the app was handed to find out", async () => {
    const { ask, bearer, mistaken, made, query } = await started();
    const { id } = await made("Only for whoever may read it");
    // One record, and not the list: a project may open its list to anyone and
    // still ask who reads a record, and every project that asks at all asks that.
    const one = `{ task(id: "${String(id)}") { id } }`;
    const unsigned = await query(one);
    const other = await query(one, await mistaken());
    const signed = await query(one, await bearer());
    const route = await ask(`/tasks/${String(id)}`, { method: "GET" });

    expect(signed.body).toEqual({ data: { task: { id } } });

    if (!ASKED_WHO) {
      // A project that asks nobody answers everybody, here as on its routes.
      expect(route.status).toBe(200);
      expect(unsigned.body).toEqual(signed.body);

      return;
    }

    expect(route.status).toBe(401);
    [unsigned, other].forEach((answer) => {
      // The request was a query and was run, so it is a 200, and the field
      // says what the route says: its words, and how to come back.
      expect(answer.status).toBe(200);
      expect(answer.headers["www-authenticate"]).toBe(route.headers["www-authenticate"]);
      expect(answer.body).toEqual({
        data: { task: null },
        errors: [
          expect.objectContaining({
            path: ["task"],
            extensions: route.body,
          }),
        ],
      });
    });
  });

  it("is asked who is calling once for a request, however many fields ask", async () => {
    const { bearer, identified, made, query } = await started();
    const { id } = await made("One");
    const before = identified.times;
    const answer = await query(
      `{ tasks { total } a: tasks(limit: 1) { total } task(id: "${String(id)}") { id } }`,
      await bearer(),
    );

    expect(answer.body).toMatchObject({ data: { tasks: { total: 1 }, a: { total: 1 } } });
    expect(identified.times - before).toBe(ASKED_WHO ? 1 : 0);
  });

  it("refuses a query a page of another site had a browser send, before the app hears of it", async () => {
    const { ask, bearer, entries, identified, made } = await started();

    await made("Not for another site's page");

    const before = { entries: entries.length, identified: identified.times };
    const body = JSON.stringify({ query: TASKS });
    const who = await bearer();
    const elsewhere = await ask("/graphql", {
      lines: [
        "Content-Type",
        "application/json",
        "Origin",
        "https://elsewhere.example",
        "Sec-Fetch-Site",
        "cross-site",
        ...who,
      ],
      body,
    });
    const sibling = await ask("/graphql", {
      lines: ["Content-Type", "application/json", "Sec-Fetch-Site", "same-site", ...who],
      body,
    });

    expect([elsewhere.status, sibling.status]).toEqual([403, 403]);
    expect(elsewhere.body).toEqual(REFUSED);
    expect(sibling.body).toEqual(REFUSED);
    expect(identified.times).toBe(before.identified);
    expect(entries.length).toBe(before.entries);
  });

  it("refuses a mutation a page of another site had a browser send, and stores nothing", async () => {
    const { ask, bearer, entries, identified } = await started();
    const who = await bearer();
    const send = (site: readonly string[]) =>
      ask("/graphql", {
        lines: ["Content-Type", "application/json", ...site, ...who],
        body: JSON.stringify({
          query: `mutation { createTask(input: { title: "Forged" }) { title } }`,
        }),
      });
    const total = async (): Promise<unknown> =>
      ((await ask("/tasks", { method: "GET", lines: who })).body as Readonly<{ total: unknown }>)
        .total;
    const refused = [
      await send(["Origin", "https://elsewhere.example", "Sec-Fetch-Site", "cross-site"]),
      await send(["Sec-Fetch-Site", "same-site"]),
    ];

    expect(refused.map((answer) => [answer.status, answer.body])).toEqual([
      [403, REFUSED],
      [403, REFUSED],
    ]);
    // Before the app heard of either: nobody was asked who it was from.
    expect([identified.times, entries.length]).toEqual([0, 0]);
    expect(await total()).toBe(0);
    // The same request from a page of the app's own is what it was refused.
    expect((await send(["Sec-Fetch-Site", "same-origin"])).body).toEqual({
      data: { createTask: { title: "Forged" } },
    });
    expect(await total()).toBe(1);
  });

  it("writes for whom the routes write, and puts a write on record as they do, in every project", async () => {
    const { ask, bearer, entries, query } = await started();
    const who = await bearer();
    const writes = (written: readonly Kept[]): readonly Kept[] =>
      written.filter(({ operation }) => !READING.includes(operation));
    const said = ({ request: _under, key: _which, ...entry }: Kept): unknown => entry;
    const sent = ["Content-Type", "application/json", ...who];
    const taskIn = (answer: Answer): Readonly<Record<string, unknown>> =>
      answer.body as Readonly<Record<string, unknown>>;

    // The routes first: made, changed, held to a version it is not at, removed.
    const routed = taskIn(
      await ask("/tasks", { lines: sent, body: JSON.stringify({ title: "Routed" }) }),
    );
    const at = `/tasks/${String(routed["id"])}`;

    await ask(at, { method: "PATCH", lines: sent, body: JSON.stringify({ title: "Changed" }) });
    await ask(at, {
      method: "PATCH",
      lines: [...sent, "If-Match", '"0000000000000000"'],
      body: JSON.stringify({ title: "Late" }),
    });
    await ask(at, { method: "DELETE", lines: who });

    const byRoutes = writes(entries.splice(0));
    const made = await query(
      `mutation { createTask(input: { title: "Graphed" }) { id title etag } }`,
      who,
    );
    const task = (
      made.body as Readonly<{ data: Readonly<{ createTask: Readonly<Record<string, unknown>> }> }>
    ).data.createTask;
    const id = JSON.stringify(task["id"]);
    const held = await ask(`/tasks/${String(task["id"])}`, { method: "GET", lines: who });
    const changed = await query(
      `mutation {
        reviseTask(id: ${id}, input: { title: "Changed" }) { title }
        late: reviseTask(id: ${id}, input: { title: "Late" }, ifMatch: "0") { title }
        deleteTask(id: ${id})
      }`,
      who,
    );
    const byGraph = writes(entries.splice(0));

    expect(held.body).toMatchObject({ id: task["id"], title: "Graphed" });
    expect(held.headers["etag"]).toBe(task["etag"]);
    expect(changed.body).toMatchObject({
      data: { reviseTask: { title: "Changed" }, late: null, deleteTask: true },
      errors: [{ path: ["late"], extensions: { error: "changed" } }],
    });
    expect((await ask(`/tasks/${String(task["id"])}`, { method: "GET", lines: who })).status).toBe(
      404,
    );
    expect(byRoutes.map(({ operation, status }) => [operation, status])).toEqual([
      ["create", 201],
      ["revise", 200],
      ["revise", 412],
      ["remove", 204],
    ]);
    expect(byGraph.map(said)).toEqual(byRoutes.map(said));
    // The three of one request are under the id it was answered with.
    expect(byGraph.slice(1).map((entry) => entry.request)).toEqual(
      Array.from({ length: 3 }, () => changed.headers["x-request-id"]),
    );

    // And nobody the project does not know writes anything.
    const unsigned = await query(`mutation { createTask(input: { title: "Whose" }) { id } }`);
    const { total } = (await ask("/tasks", { method: "GET", lines: who })).body as Readonly<{
      total: unknown;
    }>;

    expect(unsigned.status).toBe(200);
    expect(unsigned.body).toMatchObject(
      ASKED_WHO
        ? { data: { createTask: null }, errors: [{ extensions: { error: "unauthenticated" } }] }
        : { data: { createTask: { id: expect.any(String) as unknown } } },
    );
    expect(total).toBe(ASKED_WHO ? 0 : 1);
  });

  it("reads no body that is not said to be JSON, which is all a page of another site can send unasked", async () => {
    const { ask, bearer, identified } = await started();
    const who = await bearer();
    // A route asks who is calling before it looks at a body, so it is asked
    // first: what is counted below is what the queries had the app ask.
    const route = await ask("/tasks", {
      lines: ["Content-Type", "text/plain", ...who],
      body: JSON.stringify({ title: "Not JSON, by what it says" }),
    });
    const before = identified.times;
    // The three kinds of body a browser sends for a form or a script without
    // asking the server first.
    const answers = await Promise.all(
      ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"].map(
        (type) =>
          ask("/graphql", {
            lines: ["Content-Type", type, ...who],
            body: JSON.stringify({ query: TASKS }),
          }),
      ),
    );

    expect(route.status).toBe(415);
    expect(answers.map((answer) => answer.status)).toEqual([415, 415, 415]);
    answers.forEach((answer) => {
      // The routes' word for it. The sentence beside it is this address's
      // own: what to send here is a query, and never a file of records.
      expect(answer.body).toMatchObject({
        errors: [{ extensions: { error: (route.body as Readonly<{ error: string }>).error } }],
      });
      expect(answer.body).not.toHaveProperty("data");
    });
    expect(identified.times).toBe(before);
  });

  it("puts what a query read on record as the routes do, under the request the server gave an id", async () => {
    const { ask, bearer, entries, made, query } = await started();
    const { id } = await made("On record");
    const who = await bearer();
    /** What an entry says, without the id of the request it is under. */
    const said = ({ request: _under, ...entry }: Kept): unknown => entry;
    const inOrder = (written: readonly Kept[]): readonly Kept[] =>
      [...written].sort((one, other) => (one.operation < other.operation ? -1 : 1));
    // The routes first, asked the same two things by the same caller: what
    // they put on record is what the query has to.
    const before = entries.length;
    const listed = await ask("/tasks", { method: "GET", lines: who });
    const read = await ask(`/tasks/${String(id)}`, { method: "GET", lines: who });
    const routed: readonly Kept[] = entries.slice(before);
    const answer = await query(`{ tasks { total } task(id: "${String(id)}") { id } }`, who);
    const written: readonly Kept[] = entries.slice(before + routed.length);
    const given = answer.headers["x-request-id"];

    expect([listed.status, read.status]).toEqual([200, 200]);
    expect(answer.body).toMatchObject({ data: { tasks: { total: 1 }, task: { id } } });

    if (!READS_KEPT) {
      // Nothing is written. A read on the routes of such a project is given
      // no id. A query is given one all the same: it is told before the body
      // is read, which may as well have held a mutation, and that has entries.
      expect(routed).toEqual([]);
      expect(written).toEqual([]);
      expect(listed.headers["x-request-id"]).toBeUndefined();
      expect(given).toMatch(/^[0-9a-f-]{36}$/);

      return;
    }

    expect(given).toMatch(/^[0-9a-f-]{36}$/);
    // Each entry under the one id the answer carries, which is this request's
    // and neither of the routes'.
    expect(written.map((entry) => entry.request)).toEqual([given, given]);
    expect(routed.map((entry) => entry.request)).toEqual([
      listed.headers["x-request-id"],
      read.headers["x-request-id"],
    ]);
    expect(new Set([given, ...routed.map((entry) => entry.request)]).size).toBe(3);
    // And saying what the routes' say: what was asked for, of which record, by
    // whom where the project asks, what it was answered, and where it came from.
    expect(inOrder(written).map(said)).toEqual(inOrder(routed).map(said));
    expect(
      inOrder(written).map(({ operation, key, status, returned, peer }) => ({
        operation,
        key,
        status,
        returned,
        peer,
      })),
    ).toEqual([
      { operation: "list", key: undefined, status: 200, returned: 1, peer: "127.0.0.1" },
      { operation: "read", key: id, status: 200, returned: undefined, peer: "127.0.0.1" },
    ]);
  });

  it("puts a query refused for what it asks on record as a refusal, and asks storage nothing", async () => {
    const memory = memoryRepositories();
    const asked = { times: 0 };
    const counted: Repositories = {
      ...memory,
      tasks: {
        ...memory.tasks,
        list: (...given: Parameters<Repositories["tasks"]["list"]>) => {
          asked.times += 1;

          return memory.tasks.list(...given);
        },
      },
    };
    const { bearer, entries, query } = await started(counted);
    // A page of the most a list gives, and of each task in it as many fields
    // as put the whole over what one request may ask for.
    const fields = Array.from({ length: 20 }, () => "id title done").join(" ");
    const answer = await query(`{ tasks(limit: 200) { items { ${fields} } } }`, await bearer());

    expect(answer.status).toBe(422);
    expect(answer.body).toMatchObject({ errors: [{ extensions: { error: "invalid" } }] });
    expect(answer.body).not.toHaveProperty("data");
    expect(asked.times).toBe(0);
    expect(
      entries.map(({ resource, operation, status }) => ({ resource, operation, status })),
    ).toEqual(READS_KEPT ? [{ resource: "tasks", operation: "list", status: 422 }] : []);
  });

  it("says nothing of its schema to a caller who asks for it, signed in or not", async () => {
    const { bearer, query } = await started();
    const answers = await Promise.all([
      query("{ __schema { types { name } } }", await bearer()),
      query('{ __type(name: "Task") { fields { name } } }'),
      query("{ tasks { items { titel } } }", await bearer()),
    ]);

    answers.forEach((answer) => {
      expect(answer.status).toBe(422);
      expect(JSON.stringify(answer.body)).not.toMatch(/Did you mean|title|Task\b/);
    });
  });
});
