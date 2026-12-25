import { readFileSync } from "node:fs";
import { request } from "node:http";
import { text } from "node:stream/consumers";

import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { JWK } from "jose";
import { describe, expect, it, onTestFinished } from "vitest";

import type { Audit, AuditEntry, Identify, Repositories } from "../src/app";
import { authentication, createApp, memoryRepositories, roles } from "../src/app";
import { identifyWith } from "../src/auth";
import { REFUSED } from "../src/cross-site";
import { schemaText } from "../src/graphql/schema";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";

// What `POST /graphql` answers in a project as it is created and served: on a
// port, through the project's own `src/listen.ts`, with a caller found by the
// project's own `src/auth.ts` from a token signed here. `scripts/golden-app.mjs`
// puts this beside the app's own tests (`test/graphql.test.ts`) when it turns
// the surface on ("graphql": "graph" under "server"), and plants the faults
// this is there to notice.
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

const ISSUER = "https://sso.example.test/realms/app";
const AUDIENCE = "this-api";

/** A provider for one test: its keys, and a token it signed for somebody. */
const provider = async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const kid = "test-key";
  const published: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };

  return {
    keys: createLocalJWKSet({ keys: [published] }),
    token: (audience = AUDIENCE): Promise<string> =>
      new SignJWT({ sub: "alice", resource_access: { [AUDIENCE]: { roles } } })
        .setProtectedHeader({ alg: "RS256", kid })
        .setIssuer(ISSUER)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime(Math.floor(Date.now() / 1000) + 300)
        .sign(privateKey),
  };
};

/**
 * An entry with how many records a list handed over. The app's own type says
 * that only in a project that keeps its reads, and this is compiled in one
 * that does not too.
 */
type Kept = AuditEntry & Readonly<{ returned?: number }>;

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
  const { keys, token } = await provider();
  const checked = identifyWith({
    issuer: ISSUER,
    audience: AUDIENCE,
    keys,
    rolesClaim: ["resource_access", AUDIENCE, "roles"],
  });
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
  const bearer = async (audience?: string): Promise<readonly string[]> => [
    "Authorization",
    `Bearer ${await token(audience)}`,
  ];
  const JSON_SENT = ["Content-Type", "application/json"];

  return {
    entries,
    identified,
    ask,
    bearer,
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
    expect(answer.headers["content-type"]).toBe("application/json");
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

  it("asks who is calling as the routes do, by the project's own check of a token", async () => {
    const { ask, bearer, made, query } = await started();

    await made("Only for whoever is signed in");

    const unsigned = await query(TASKS);
    const mistaken = await query(TASKS, await bearer("another-api"));
    const signed = await query(TASKS, await bearer());
    const route = await ask("/tasks", { method: "GET" });

    expect(signed.body).toMatchObject({ data: { tasks: { total: 1 } } });

    if (!ASKED_WHO) {
      // A project that asks nobody answers everybody, here as on its routes.
      expect(route.status).toBe(200);
      expect(unsigned.body).toEqual(signed.body);

      return;
    }

    expect(route.status).toBe(401);
    [unsigned, mistaken].forEach((answer) => {
      // The request was a query and was run, so it is a 200, and the field
      // says what the route says: its words, and how to come back.
      expect(answer.status).toBe(200);
      expect(answer.headers["www-authenticate"]).toBe(route.headers["www-authenticate"]);
      expect(answer.body).toEqual({
        data: { tasks: null },
        errors: [
          expect.objectContaining({
            path: ["tasks"],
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
    const { bearer, entries, made, query } = await started();
    const { id } = await made("On record");
    const before = entries.length;
    const answer = await query(
      `{ tasks { total } task(id: "${String(id)}") { id } }`,
      await bearer(),
    );
    const written: readonly Kept[] = entries.slice(before);
    const given = answer.headers["x-request-id"];

    expect(answer.body).toMatchObject({ data: { tasks: { total: 1 }, task: { id } } });

    if (!READS_KEPT) {
      // Nothing is written, and so there is no id to join it to: a read on
      // the routes of such a project is given none either.
      expect(written).toEqual([]);
      expect(given).toBeUndefined();

      return;
    }

    expect(given).toMatch(/^[0-9a-f-]{36}$/);

    expect(
      [...written]
        .sort((one, other) => (one.operation < other.operation ? -1 : 1))
        .map(({ resource, operation, key, status, returned, request: under, peer, caller }) => ({
          resource,
          operation,
          key,
          status,
          returned,
          under,
          peer,
          subject: caller?.kind === "identified" ? caller.subject : undefined,
        })),
    ).toEqual([
      {
        resource: "tasks",
        operation: "list",
        key: undefined,
        status: 200,
        returned: 1,
        under: given,
        peer: "127.0.0.1",
        subject: ASKED_WHO ? "alice" : undefined,
      },
      {
        resource: "tasks",
        operation: "read",
        key: id,
        status: 200,
        returned: undefined,
        under: given,
        peer: "127.0.0.1",
        subject: ASKED_WHO ? "alice" : undefined,
      },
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
