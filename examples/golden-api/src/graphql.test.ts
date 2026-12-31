import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  createApp as createFollowed,
  memoryRepositories as memoryFollowed,
} from "../followed/hono/src/app";
import type {
  Audit,
  AuditEntry,
  Caller,
  Identify,
  Repositories as FollowedRepositories,
} from "../followed/hono/src/app";
import {
  MAX_BODY_BYTES,
  MAX_CALLS,
  MAX_COST,
  MAX_DEPTH,
  MAX_DOCUMENT,
  MAX_KEY,
  MAX_LISTS,
  MAX_MATCH,
  MAX_WRITES,
} from "../followed/hono/src/graphql/graph";
import { schemaText as followedSchema } from "../followed/hono/src/graphql/schema";
import {
  createApp as createGuarded,
  memoryRepositories as memoryGuarded,
} from "../guarded/src/app";
import type { Repositories as GuardedRepositories } from "../guarded/src/app";
import {
  createApp as createLinked,
  memoryRepositories as memoryLinked,
  postgresRepositories as postgresLinked,
} from "../linked/src/app";
import type { Repositories as LinkedRepositories } from "../linked/src/app";
import { schemaText as linkedSchema } from "../linked/src/graphql/schema";
import { SHAPES } from "./graphql-shapes";
import type { Ask } from "./serving";
import { hosted } from "./serving";

// GraphQL beside the routes (`"graphql": "graph"` under `server`), in three
// projects that were made by `formation sync` and have it turned on. What writes
// is asked in `graphql-writes.test.ts`.
//
// `linked/` is open to anyone and keeps no record of reads: a member holds the
// key of a team, of another member, of a badge and of a desk, which are the
// three kinds of key there are and a record of its own kind. It is asked in
// memory and in Postgres, since a query's answer is the handlers' answer and
// the handlers are asked over either.
//
// `followed/hono/` asks who is calling, gives a caller the threads they are a
// member of and the messages of those, asks a role of whoever lists messages,
// and puts every read on record.
//
// `guarded/` is the one where a record is harder to read than what points at
// it: anyone may list the receipts, and reading the ledger one is entered in
// asks a role. It is asked in memory, and puts every read on record.
//
// Every request here is a real one: sent over HTTP to Node's own server, which
// hands the app the request as a created project's server does (`hosted`, in
// `./serving`). So what is asked about is the route as it is served, with
// header lines as they arrived and a body that is counted as it comes.
//
// Each case names what it is there for. Each was seen to fail with that thing
// taken out of the generated module, and passes with it put back.

type Failure = Readonly<{
  message: string;
  locations?: readonly Readonly<{ line: number; column: number }>[];
  path?: readonly (string | number)[];
  extensions: Readonly<Record<string, unknown>>;
}>;

type Answer = Readonly<{
  status: number;
  headers: Headers;
  /** The body as it came, to look for what must not be in it. */
  text: string;
  data: unknown;
  errors: readonly Failure[] | undefined;
}>;

type Sending = Readonly<{
  variables?: unknown;
  operationName?: unknown;
  headers?: Readonly<Record<string, string>>;
}>;

const JSON_TYPE = { "content-type": "application/json" } as const;

/** Sends a body to the one address, as it is given, and reads what came back as an answer where it is one. */
const posted = async (
  ask: Ask,
  body: string,
  headers: Readonly<Record<string, string>> = JSON_TYPE,
): Promise<Answer> => {
  const answer = await ask("/graphql", { method: "POST", headers, body });
  const text = await answer.text();
  const read: unknown = text.startsWith("{") ? JSON.parse(text) : {};
  const { data, errors } = read as Readonly<{ data?: unknown; errors?: readonly Failure[] }>;

  return { status: answer.status, headers: answer.headers, text, data, errors };
};

/** One query, sent as a client sends one. */
const queried = (ask: Ask, query: string, more: Sending = {}): Promise<Answer> =>
  posted(
    ask,
    JSON.stringify({
      query,
      ...(more.variables === undefined ? {} : { variables: more.variables }),
      ...(more.operationName === undefined ? {} : { operationName: more.operationName }),
    }),
    { ...JSON_TYPE, ...more.headers },
  );

/** The repositories of an app, with every call of every one of them written down. */
const watched = <T extends object>(
  repositories: T,
): Readonly<{ repositories: T; calls: string[] }> => {
  const calls: string[] = [];

  return {
    calls,
    repositories: Object.fromEntries(
      Object.entries(repositories).map(([name, repository]) => [
        name,
        Object.fromEntries(
          Object.entries(repository as Readonly<Record<string, unknown>>).map(([method, held]) => [
            method,
            typeof held === "function"
              ? (...given: readonly unknown[]): unknown => {
                  calls.push(`${name}.${method}`);

                  return (held as (...given: readonly unknown[]) => unknown)(...given);
                }
              : held,
          ]),
        ),
      ]),
    ) as T,
  };
};

/** What a refusal of a whole request looks like: one error, the routes' words under it, and no data. */
const refusedWith = (status: number, extensions: Readonly<Record<string, unknown>>) =>
  expect.objectContaining({
    status,
    data: undefined,
    errors: [expect.objectContaining({ extensions })],
  });

const invalidAt = (path: string, message: string) =>
  refusedWith(422, { error: "invalid", issues: [{ path, message }] });

const quiet: Audit = () => undefined;

// ---- The open project: reads, references, limits ---------------------------------

const database = new PGlite();
const statements: string[] = [];

type Backend = Readonly<{ name: string; repositories: () => Promise<LinkedRepositories> }>;

const BACKENDS: readonly Backend[] = [
  { name: "in memory", repositories: async () => memoryLinked() },
  {
    name: "in Postgres",
    repositories: async () => {
      await database.exec(`truncate "members", "teams", "badges", "desks" restart identity`);

      return postgresLinked({
        // Every statement the repositories ask, written down: what a query
        // costs the database is counted from here.
        query: (text, values) => {
          statements.push(text);

          return database.query(text, values);
        },
      });
    },
  },
];

beforeAll(async () => {
  await database.exec(
    await readFile(new URL("../linked/migrations/0001_create_tables.sql", import.meta.url), "utf8"),
  );
});

/** The linked app over some repositories, served, with what is in it to ask about. */
const linked = async (repositories: LinkedRepositories) => {
  const seen = watched(repositories);
  const { ask, raw } = await hosted(createLinked(seen.repositories, undefined, undefined, quiet));
  const made = async (path: string, body: unknown): Promise<Readonly<Record<string, unknown>>> => {
    const answer = await ask(path, {
      method: "POST",
      headers: JSON_TYPE,
      body: JSON.stringify(body),
    });

    expect(answer.status).toBe(201);

    return (await answer.json()) as Readonly<Record<string, unknown>>;
  };

  return { ask, raw, made, calls: seen.calls };
};

/** A team, a badge, a desk, and three members who point at them and at each other. */
const staffed = async (repositories: LinkedRepositories) => {
  const app = await linked(repositories);
  const team = await app.made("/teams", { name: "Night shift" });

  await app.made("/badges", { code: "B-7", colour: "green" });
  await app.made("/desks", { number: 12, floor: 3 });

  const ada = await app.made("/members", {
    name: "Ada",
    teamId: team.id,
    mentorId: null,
    badgeCode: "B-7",
    deskNumber: 12,
  });
  const grace = await app.made("/members", { name: "Grace", teamId: team.id, mentorId: ada.id });
  const edsger = await app.made("/members", { name: "Edsger", teamId: team.id, mentorId: ada.id });

  // Nothing above is what a case asks about.
  app.calls.length = 0;
  statements.length = 0;

  return { ...app, team, ada, grace, edsger };
};

describe("the schema that is served", () => {
  it.each([
    ["linked", linkedSchema, "linked.graphql"],
    ["followed/hono", followedSchema, "followed.graphql"],
  ])("is the document the project's schema is written as: %s", async (_project, served, file) => {
    // The one description of the schema: what a client is given, word for word.
    expect(served).toBe(
      await readFile(new URL(`../../../packages/cli/src/graphql/${file}`, import.meta.url), "utf8"),
    );
  });

  it("is what answers: a field the document has is answered, and one it does not have is refused", async () => {
    const { ask, team } = await staffed(memoryLinked());

    expect(linkedSchema).toContain("type Team {\n  id: ID!\n  name: String!\n");
    expect(await queried(ask, `{ team(id: "${String(team.id)}") { id name } }`)).toMatchObject({
      status: 200,
      data: { team: { id: team.id, name: "Night shift" } },
    });
    // Not in the document, so not in the schema that runs.
    expect(linkedSchema).not.toContain("colour: String\n  floor");
    expect(await queried(ask, `{ team(id: "${String(team.id)}") { colour } }`)).toEqual(
      invalidAt("query", "Does not fit the schema"),
    );
  });
});

describe.each(BACKENDS)("a query, $name", (backend) => {
  it("answers one record by its key, whatever kind of key it is, and null where there is none", async () => {
    const { ask, team, ada } = await staffed(await backend.repositories());
    const answer = await queried(
      ask,
      `query ($team: ID!, $member: ID!) {
        team(id: $team) { id name __typename }
        badge(id: "B-7") { code colour }
        desk(id: 12) { number floor }
        member(id: $member) { id name teamId mentorId badgeCode deskNumber }
        nobody: member(id: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b") { id }
        nothing: desk(id: "twelve") { number }
      }`,
      { variables: { team: team.id, member: ada.id } },
    );

    expect(answer.errors).toBeUndefined();
    expect(answer.data).toEqual({
      team: { id: team.id, name: "Night shift", __typename: "Team" },
      badge: { code: "B-7", colour: "green" },
      desk: { number: 12, floor: 3 },
      member: {
        id: ada.id,
        name: "Ada",
        teamId: team.id,
        mentorId: null,
        badgeCode: "B-7",
        deskNumber: 12,
      },
      // No record of that key, and a key that could be no record's: null, and no error.
      nobody: null,
      nothing: null,
    });
  });

  it("answers the record a field points at, and null where it points at none", async () => {
    const { ask, team, ada, grace } = await staffed(await backend.repositories());
    const answer = await queried(
      ask,
      `{ member(id: "${String(grace.id)}") {
          name
          team { id name }
          mentor { name mentor { name } badgeCodeRecord { code colour } deskNumberRecord { number floor } }
          badgeCodeRecord { code }
          deskNumberRecord { number }
      } }`,
    );

    expect(answer.errors).toBeUndefined();
    expect(answer.data).toEqual({
      member: {
        name: "Grace",
        team: { id: team.id, name: "Night shift" },
        mentor: {
          name: "Ada",
          mentor: null,
          badgeCodeRecord: { code: "B-7", colour: "green" },
          deskNumberRecord: { number: 12, floor: 3 },
        },
        badgeCodeRecord: null,
        deskNumberRecord: null,
      },
    });
    expect(ada.mentorId).toBeNull();
  });

  it("answers a list as the routes answer it: the same filters, the same order, the same cursor", async () => {
    const { ask } = await staffed(await backend.repositories());
    // The route's page, with the fields of each record that the query asks for.
    const routed = async (query: string): Promise<unknown> => {
      const { items, ...page } = (await (await ask(`/members?${query}`)).json()) as Readonly<{
        items: readonly Readonly<Record<string, unknown>>[];
      }>;

      return {
        ...page,
        items: items.map(({ id, name, teamId, mentorId }) => ({ id, name, teamId, mentorId })),
      };
    };
    const first = await queried(
      ask,
      `{ members(filter: { name: { contains: "a" } }, sort: { by: id, descending: true }, limit: 1) {
          items { id name teamId mentorId } total next
      } }`,
    );
    const page = (first.data as Readonly<{ members: Readonly<{ next: string; items: unknown }> }>)
      .members;

    expect(first.errors).toBeUndefined();
    // Ada and Grace hold an "a", and Edsger does not.
    expect(page).toMatchObject({ total: 2 });
    expect(page).toEqual(await routed("name.contains=a&sort=-id&limit=1"));

    const second = await queried(
      ask,
      `query ($after: String) {
        members(filter: { name: { contains: "a" } }, sort: { by: id, descending: true }, limit: 1, after: $after) {
          items { id name teamId mentorId } total
        }
      }`,
      { variables: { after: page.next } },
    );

    expect(second.data).toEqual({
      members: await routed(
        `name.contains=a&sort=-id&limit=1&after=${encodeURIComponent(page.next)}`,
      ),
    });
    // The other ways of narrowing and of starting a page, each as its parameter.
    expect(
      (
        await queried(
          ask,
          `{ members(filter: { name: { is: "Edsger" } }, offset: 0) { items { name } total }
             desks(filter: { number: { is: 12 } }) { total }
             badges(filter: { colour: { contains: "REE" } }, sort: { by: colour }) { items { code } } }`,
        )
      ).data,
    ).toEqual({
      members: { items: [{ name: "Edsger" }], total: 1 },
      desks: { total: 1 },
      badges: { items: [{ code: "B-7" }] },
    });
  });

  it("refuses a list as the routes refuse it, under the field, and answers the rest", async () => {
    const { ask } = await staffed(await backend.repositories());
    const routed = await ask("/members?after=nowhere");
    const answer = await queried(ask, `{ members(after: "nowhere") { total } teams { total } }`);

    expect(routed.status).toBe(422);
    // A partial answer, which is what GraphQL asks for here: the field that was
    // refused is null and says why, and the one beside it is answered.
    expect(answer).toMatchObject({
      status: 200,
      data: { members: null, teams: { total: 1 } },
      errors: [
        {
          message: "Not answered: what was asked for could not be read.",
          path: ["members"],
          // The route's own body, word for word.
          extensions: await routed.json(),
        },
      ],
    });
  });

  it("refuses a filter that names a field and gives it nothing, which would narrow nothing", async () => {
    const { ask, calls } = await staffed(await backend.repositories());
    const answer = await queried(ask, `{ members(filter: { name: {} }) { total } }`);

    expect(answer).toMatchObject({
      status: 200,
      data: { members: null },
      errors: [
        {
          path: ["members"],
          extensions: {
            error: "invalid",
            issues: [
              { path: "filter.name", message: "Given with nothing in it, which narrows nothing" },
            ],
          },
        },
      ],
    });
    // Nothing was listed for it.
    expect(calls).toEqual([]);
  });
});

describe("a request that is not a query", () => {
  const some = `{ teams { total } }`;

  it("is not served to a GET, whatever its address holds", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const answers = await Promise.all([
      ask("/graphql"),
      ask(`/graphql?query=${encodeURIComponent(some)}`),
      ask("/graphql", { method: "HEAD" }),
    ]);

    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404]);
    expect(calls).toEqual([]);
  });

  it("is refused for a body that does not say it is JSON, which is then not read at all", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const body = JSON.stringify({ query: some });
    // What a page of another site can have a browser send without asking first.
    const answers = await Promise.all(
      ["text/plain", "application/x-www-form-urlencoded", "application/graphql", undefined].map(
        (type) => posted(ask, body, type === undefined ? {} : { "content-type": type }),
      ),
    );
    // A route's own refusal of such a body: the same status, and the same word.
    const routed = await ask("/teams", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body,
    });

    expect(routed.status).toBe(415);
    expect(((await routed.json()) as Readonly<{ error: string }>).error).toBe(
      "unsupported_media_type",
    );
    answers.forEach((answer) => {
      expect(answer).toEqual(
        refusedWith(415, {
          error: "unsupported_media_type",
          message:
            "The body was not read: the request's Content-Type does not say it is one this takes. Send the query as JSON, with Content-Type: application/json.",
        }),
      );
    });
    expect(calls).toEqual([]);
  });

  it("is refused for a body over the size the routes read, and for one that is not JSON", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const large = JSON.stringify({ query: some, variables: { pad: "x".repeat(MAX_BODY_BYTES) } });
    const fits = JSON.stringify({ query: some, extensions: { pad: "" } });

    expect(MAX_BODY_BYTES).toBe(102_400);
    expect(await posted(ask, large)).toEqual(refusedWith(413, { error: "too_large" }));
    expect(await posted(ask, `{"query": `)).toEqual(refusedWith(400, { error: "malformed" }));
    expect(calls).toEqual([]);
    // Up to the limit it is read: a body of exactly that many bytes is answered.
    expect(
      await posted(
        ask,
        fits.replace(`"pad":""`, `"pad":"${"x".repeat(MAX_BODY_BYTES - fits.length)}"`),
      ),
    ).toMatchObject({ status: 200, data: { teams: { total: 1 } } });
  });

  it("is refused for a list of queries, and for a body that is not a request", async () => {
    const { ask, calls } = await staffed(memoryLinked());

    expect(await posted(ask, JSON.stringify([{ query: some }, { query: some }]))).toEqual(
      invalidAt("", "A list of queries: one request is one query"),
    );
    expect(await posted(ask, JSON.stringify("query"))).toEqual(
      invalidAt("", "Must be an object that holds a query"),
    );
    expect(await posted(ask, JSON.stringify({}))).toEqual(
      invalidAt("query", "Must be text: a GraphQL document"),
    );
    expect(await posted(ask, JSON.stringify({ query: some, variable: {} }))).toEqual(
      invalidAt("variable", "Not something a request here has"),
    );
    expect(await queried(ask, some, { variables: [1] })).toEqual(
      invalidAt("variables", "Must be an object: a value for each variable, by name"),
    );
    expect(await queried(ask, some, { operationName: 1 })).toEqual(
      invalidAt("operationName", "Must be text: the name of an operation of the document"),
    );
    expect(calls).toEqual([]);
  });

  it("is refused for a document that is not GraphQL, and told where", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const answer = await queried(ask, `{ teams { total }`);

    expect(answer).toEqual(refusedWith(400, { error: "malformed" }));
    expect(answer.errors?.[0]).toMatchObject({
      message: "The query is not a GraphQL document.",
      locations: [{ line: 1, column: 18 }],
    });
    expect(calls).toEqual([]);
  });

  it("is refused for a subscription: nothing is followed here, alone or named beside a query", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const only = "Only a query or a mutation is answered here: nothing is followed over GraphQL";

    expect(linkedSchema).not.toMatch(/^type Subscription\b/m);
    expect(await queried(ask, `subscription { teams { total } }`)).toEqual(
      invalidAt("query", only),
    );
    // And one that is named beside a query is not run in its place.
    expect(
      await queried(ask, `query A { teams { total } } subscription B { teams { total } }`, {
        operationName: "B",
      }),
    ).toEqual(invalidAt("query", only));
    expect(calls).toEqual([]);
  });

  it("runs the one operation it names, and is refused where it names none of several", async () => {
    const { ask } = await staffed(memoryLinked());
    const two = `query A { teams { total } } query B { badges { total } }`;

    expect((await queried(ask, two, { operationName: "B" })).data).toEqual({
      badges: { total: 1 },
    });
    expect(await queried(ask, two)).toEqual(
      invalidAt("operationName", "Must name one operation, where the document has several"),
    );
    expect(await queried(ask, two, { operationName: "C" })).toEqual(
      invalidAt(
        "operationName",
        "Must name one operation of the document, and names none or several",
      ),
    );
    expect(await queried(ask, `fragment F on Team { id }`)).toEqual(
      invalidAt("operationName", "The document has no operation to run"),
    );
  });
});

// ---- The limits -----------------------------------------------------------------

/** A page of the largest size, with so many fields of each record, and so many more beside it. */
const costing = (inEach: number, beside: number): string =>
  `{ teams(limit: 200) { items { ${"id ".repeat(inEach)}} ${"total ".repeat(beside)}} }`;

describe("what one request may ask for", () => {
  it("is fixed, at numbers that come from a page of a list on the routes", () => {
    // A page is 200 records at most, and a list as a file 10,000.
    // Ten lists, and a key as long as the first lines of a request may be.
    // Ten writes, which wait on one another as the lists do.
    expect({
      MAX_DEPTH,
      MAX_CALLS,
      MAX_LISTS,
      MAX_WRITES,
      MAX_COST,
      MAX_DOCUMENT,
      MAX_KEY,
      MAX_MATCH,
    }).toEqual({
      MAX_DEPTH: 12,
      MAX_CALLS: 201,
      MAX_LISTS: 10,
      MAX_WRITES: 10,
      MAX_COST: 10_000,
      MAX_DOCUMENT: 8_000,
      MAX_KEY: 16_384,
      MAX_MATCH: 1_024,
    });
  });

  it("goes twelve fields deep and no deeper", async () => {
    const { ask, ada, calls } = await staffed(memoryLinked());
    // `member`, then so many records one after another, then a field of the last.
    const deep = (mentors: number): string =>
      `{ member(id: "${String(ada.id)}") { ${"mentor { ".repeat(mentors)}id${" }".repeat(mentors)} } }`;

    expect((await queried(ask, deep(MAX_DEPTH - 2))).status).toBe(200);
    calls.length = 0;
    expect(await queried(ask, deep(MAX_DEPTH - 1))).toEqual(
      invalidAt("query", "Goes more than 12 fields deep"),
    );
    // And through a fragment as much as written out.
    expect(
      await queried(
        ask,
        `{ member(id: "${String(ada.id)}") { ...M } } fragment M on Member { ${"mentor { ".repeat(MAX_DEPTH - 1)}id${" }".repeat(MAX_DEPTH - 1)} }`,
      ),
    ).toEqual(invalidAt("query", "Goes more than 12 fields deep"));
    expect(calls).toEqual([]);
  });

  it("follows fragments written inside one another twelve deep and no deeper, which are no fields", async () => {
    const { ask, ada, calls } = await staffed(memoryLinked());
    const nested = invalidAt("query", "Has more than 12 fragments written inside one another");
    // So many fragments written where they stand, one inside the other, and
    // something inside the last.
    const wrapped = (many: number, inside: string, open = "... { "): string =>
      `${open.repeat(many)}${inside}${" }".repeat(many)}`;
    const member = `member(id: "${String(ada.id)}")`;

    // Twelve are followed, and are no depth: twelve at the top, a field as
    // deep as fields go inside them, and twelve more around its last field.
    const full = await queried(
      ask,
      `{ ${wrapped(MAX_DEPTH, `${member} { ${"mentor { ".repeat(MAX_DEPTH - 2)}${wrapped(MAX_DEPTH, "id")}${" }".repeat(MAX_DEPTH - 2)} }`)} }`,
    );

    expect(full.errors).toBeUndefined();
    expect(full.data).toEqual({ member: { mentor: null } });
    calls.length = 0;
    // Thirteen are not, at the top, below a field, with a type or a
    // directive said on each, and where a fragment that is spread has some of
    // the thirteen.
    expect(await queried(ask, `{ ${wrapped(MAX_DEPTH + 1, `${member} { id }`)} }`)).toEqual(nested);
    expect(await queried(ask, `{ ${member} { ${wrapped(MAX_DEPTH + 1, "id")} } }`)).toEqual(nested);
    expect(
      await queried(
        ask,
        `{ ${wrapped(MAX_DEPTH + 1, `${member} { id }`, "... on Query @include(if: true) { ")} }`,
      ),
    ).toEqual(nested);
    expect(
      await queried(
        ask,
        `{ ${wrapped(7, "...F")} } fragment F on Query { ${wrapped(6, `${member} { id }`)} }`,
      ),
    ).toEqual(nested);
    // And as many as a document has room for, which every walk of it went a
    // call deeper for each of: the count, the look over what a query hands
    // on, and the executor. With less stack than a process starts with, each
    // of them ran out of it there, and that was a failure of the service.
    const most = Math.floor((MAX_DOCUMENT - `{teams{total}}`.length) / `...{}`.length);
    const deepest = `{${"...{".repeat(most)}teams{total}${"}".repeat(most)}}`;

    expect([most, deepest.length]).toEqual([1_597, MAX_DOCUMENT - 1]);
    expect(await queried(ask, deepest)).toEqual(nested);
    expect(calls).toEqual([]);
  });

  it("counts every field for every record it is asked of, and a page's records asked for or not", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const over = invalidAt(
      "query",
      "Asks for more than 10000 fields in all, counting each for every record it is asked of",
    );

    // The field, the page's 200 records, `items`, 48 fields of each of 200
    // records, and 198 more: 1 + 200 + 1 + 9,600 + 198 is 10,000.
    expect((await queried(ask, costing(48, 198))).status).toBe(200);
    calls.length = 0;
    expect(await queried(ask, costing(48, 199))).toEqual(over);
    // A page nothing is asked of is read all the same, and counts. Nine of
    // them are 9 fields, 9 times 200 records and 9 totals, which is 1,818, and
    // leave 8,182 for a tenth: its 202, 39 fields of each record, and 180 more.
    const pages = (beside: number): string =>
      `{ ${Array.from({ length: 9 }, (_, at) => `p${at}: teams(limit: 200) { total }`).join(" ")} ${costing(39, beside).slice(1)}`;

    expect((await queried(ask, pages(180))).status).toBe(200);
    calls.length = 0;
    expect(await queried(ask, pages(181))).toEqual(over);
    expect(calls).toEqual([]);
  });

  it("asks for ten lists at the most, and reads them one after another", async () => {
    // Storage that writes down when a list is begun and when it is done, and
    // takes a moment over each: read together, two would be begun before one
    // was done.
    const held = memoryLinked();
    const marks: string[] = [];
    const slow = {
      ...held,
      teams: {
        ...held.teams,
        list: async (...given: Parameters<typeof held.teams.list>) => {
          marks.push("begun");
          await new Promise((done) => setTimeout(done, 3));

          const page = await held.teams.list(...given);

          marks.push("done");

          return page;
        },
      },
    };
    const { ask, calls } = await linked(slow);
    const lists = (many: number): string =>
      `{ ${Array.from({ length: many }, (_, at) => `l${at}: teams(limit: 1) { total }`).join(" ")} }`;
    const most = await queried(ask, lists(MAX_LISTS));

    expect(most.status).toBe(200);
    expect(most.errors).toBeUndefined();
    expect(marks).toEqual(Array.from({ length: MAX_LISTS }, () => ["begun", "done"]).flat());
    // One more is refused, and nothing is read for it.
    calls.length = 0;
    expect(await queried(ask, lists(MAX_LISTS + 1))).toEqual(
      invalidAt("query", "Asks for more than 10 lists, which are read one after another"),
    );
    // Through a fragment as much as written out.
    expect(
      await queried(
        ask,
        `{ ${Array.from({ length: MAX_LISTS + 1 }, (_, at) => `l${at}: teams { ...T }`).join(" ")} } fragment T on TeamPage { total }`,
      ),
    ).toEqual(invalidAt("query", "Asks for more than 10 lists, which are read one after another"));
    expect(calls).toEqual([]);
    // Records are not lists: as many of those as there are reads.
    expect(
      (
        await queried(
          ask,
          `{ ${Array.from({ length: MAX_CALLS - 1 }, (_, at) => `r${at}: team(id: "${at}") { id }`).join(" ")} l: teams { total } }`,
        )
      ).status,
    ).toBe(200);
  });

  it("counts a field again for another name, for a fragment and for being said twice", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const over = invalidAt(
      "query",
      "Asks for more than 10000 fields in all, counting each for every record it is asked of",
    );
    // 50 fields of each of 200 records is 10,000 before anything else is counted.
    const fields = "id name ".repeat(25);

    // Said twice in one place: one field of the answer, and counted fifty times.
    expect(await queried(ask, `{ teams(limit: 200) { items { ${fields} } } }`)).toEqual(over);
    // Through fragments, each spread counted where it is spread.
    expect(
      await queried(
        ask,
        `{ teams(limit: 200) { items { ${"...F ".repeat(10)} } } } fragment F on Team { id name id name id }`,
      ),
    ).toEqual(over);
    // Under other names, where a field may have one: the fields of Query.
    expect(
      await queried(
        ask,
        `{ ${Array.from({ length: 5 }, (_, at) => `a${at}: teams(limit: 200) { items { ${"id ".repeat(10)} } }`).join(" ")} }`,
      ),
    ).toEqual(over);
    // The limit a variable gives is the limit that is counted.
    expect(
      await queried(ask, `query ($n: Int) { teams(limit: $n) { items { ${fields} } } }`, {
        variables: { n: 200 },
      }),
    ).toEqual(over);
    expect(
      await queried(ask, `query ($n: Int = 200) { teams(limit: $n) { items { ${fields} } } }`),
    ).toEqual(over);
    expect(calls).toEqual([]);
    // And the same fields of a page of one are a query like any other.
    expect(
      (
        await queried(ask, `query ($n: Int) { teams(limit: $n) { items { ${fields} } } }`, {
          variables: { n: 1 },
        })
      ).status,
    ).toBe(200);
  });

  it("refuses a field below Query under another name, where it could only be the same value again", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const renamed = invalidAt(
      "query",
      "Asks for a field below Query or Mutation under another name, which only a field of theirs may be",
    );

    expect(await queried(ask, `{ teams { items { a: name b: name } } }`)).toEqual(renamed);
    expect(await queried(ask, `{ teams { count: total } }`)).toEqual(renamed);
    expect(
      await queried(ask, `{ teams { items { ...F } } } fragment F on Team { a: name }`),
    ).toEqual(renamed);
    expect(calls).toEqual([]);
    // A field of Query takes arguments, so two of one name are two questions.
    expect((await queried(ask, `{ a: teams { total } b: teams { total } }`)).data).toEqual({
      a: { total: 1 },
      b: { total: 1 },
    });
  });

  it("answers one record under as many names as a request has reads, and reads it once", async () => {
    const { ask, calls, team } = await staffed(memoryLinked());
    const named = (many: number): string =>
      `query ($i: ID!) { ${Array.from({ length: many }, (_, at) => `n${at}: team(id: $i) { id name }`).join(" ")} }`;
    const most = await queried(ask, named(MAX_CALLS), { variables: { i: team.id } });
    const answered = Object.values(most.data as Readonly<Record<string, unknown>>);

    // What is not bounded by a name: the record is answered 201 times, which
    // a page of 200 records that all point at it would do with no name
    // changed. It is one read all the same.
    expect(named(MAX_CALLS).length).toBeLessThan(MAX_DOCUMENT);
    expect(most.errors).toBeUndefined();
    expect(answered).toHaveLength(MAX_CALLS);
    expect(answered).toEqual(answered.map(() => ({ id: team.id, name: "Night shift" })));
    expect(calls).toEqual(["teams.read"]);
    // What is bounded: how many times, by how many reads a request has.
    calls.length = 0;
    expect(await queried(ask, named(MAX_CALLS + 1), { variables: { i: team.id } })).toEqual(
      invalidAt(
        "query",
        "Asks for more than 201 reads, counting one for every record that points at another and one for every etag",
      ),
    );
    expect(calls).toEqual([]);
  });

  it("asks the handlers 201 times and no more: a page, and one record for each of its records", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const over = invalidAt(
      "query",
      "Asks for more than 201 reads, counting one for every record that points at another and one for every etag",
    );

    // The page is one, and the team of each of its 200 records another.
    expect((await queried(ask, `{ members(limit: 200) { items { team { id } } } }`)).status).toBe(
      200,
    );
    calls.length = 0;
    // Two records for each is 401.
    expect(
      await queried(ask, `{ members(limit: 200) { items { team { id } mentor { id } } } }`),
    ).toEqual(over);
    // And one more of anything is 202.
    expect(
      await queried(ask, `{ members(limit: 200) { items { team { id } } } teams { total } }`),
    ).toEqual(over);
    // A record's version is made of the whole record, and counts as a read of one.
    expect((await queried(ask, `{ members(limit: 200) { items { etag } } }`)).status).toBe(200);
    calls.length = 0;
    expect(await queried(ask, `{ members(limit: 200) { items { etag team { id } } } }`)).toEqual(
      over,
    );
    // A page left at the size it is when none is asked for is counted as that: 50.
    expect(
      (
        await queried(
          ask,
          `{ members { items { team { id } mentor { id } badgeCodeRecord { code } deskNumberRecord { number } } } }`,
        )
      ).status,
    ).toBe(200);
    calls.length = 0;
    expect(
      await queried(
        ask,
        `{ members { items { team { id } mentor { id team { id } } badgeCodeRecord { code } deskNumberRecord { number } } } }`,
      ),
    ).toEqual(over);
    expect(calls).toEqual([]);
  });

  it("reads no more than 8,000 characters of query, counted before it is parsed", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const padded = (length: number): string => `{ teams { total } }`.padEnd(length, " ");

    expect((await queried(ask, padded(MAX_DOCUMENT))).status).toBe(200);
    calls.length = 0;
    expect(await queried(ask, padded(MAX_DOCUMENT + 1))).toEqual(
      invalidAt("query", "Must be at most 8000 characters"),
    );
    // Before it is parsed: one that is too long and is not GraphQL either is too long.
    expect(await queried(ask, "{".repeat(MAX_DOCUMENT + 1))).toEqual(
      invalidAt("query", "Must be at most 8000 characters"),
    );
    expect(calls).toEqual([]);
  });

  it("is not got past by fragments that unfold without end, and says so quickly", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    // Each spreads the next twice: twenty-four of them unfold to sixteen million
    // fields, which a walk that did not stop at the limit would take seconds over.
    const unfolding = `{ ...F0 } ${Array.from(
      { length: 24 },
      (_, at) => `fragment F${at} on Query { ...F${at + 1} ...F${at + 1} }`,
    ).join(" ")} fragment F24 on Query { teams { total } }`;
    const started = performance.now();
    const answer = await queried(ask, unfolding);

    expect(answer).toEqual(
      invalidAt(
        "query",
        "Asks for more than 10000 fields in all, counting each for every record it is asked of",
      ),
    );
    expect(performance.now() - started).toBeLessThan(1_000);
    // One that spreads itself is refused where the document is held to the schema.
    expect(
      await queried(
        ask,
        `{ teams { items { ...A } } } fragment A on Team { id ...B } fragment B on Team { name ...A }`,
      ),
    ).toEqual(invalidAt("query", "Does not fit the schema"));
    expect(calls).toEqual([]);
  });
});

// ---- What is not said -----------------------------------------------------------

describe("what an answer does not say", () => {
  it("never names what a query might have meant, nor a type or a field of the schema", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const answers = await Promise.all([
      queried(ask, `{ teams { items { nam } } }`),
      queried(ask, `{ team(idd: "x") { id } }`),
      queried(ask, `{ team { id } }`),
      queried(ask, `{ teams }`),
      queried(ask, `{ teams(filter: { nam: { is: "x" } }) { total } }`),
      queried(ask, `{ teems { total } }`),
      queried(ask, `{ teams(limit: "many") { total } }`),
    ]);

    answers.forEach((answer) => {
      expect(answer).toEqual(invalidAt("query", "Does not fit the schema"));
      expect(answer.errors?.[0]?.message).toBe("query: Does not fit the schema");
      // Where, which is the sender's own document, and nothing of ours.
      expect(answer.errors?.[0]?.locations).toEqual([
        { line: 1, column: expect.any(Number) as number },
      ]);
      expect(answer.text).not.toMatch(/Did you mean|TeamPage|TeamFilter|"name"|String|ID!/);
    });
    expect(calls).toEqual([]);
  });

  it("does not say what a variable should have been, only that it does not fit", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const answers = await Promise.all([
      queried(ask, `query ($f: TeamFilter) { teams(filter: $f) { total } }`, {
        variables: { f: { nam: { is: "x" } } },
      }),
      queried(ask, `query ($n: Int) { teams(limit: $n) { total } }`, { variables: { n: "x" } }),
      queried(ask, `query ($id: ID!) { team(id: $id) { id } }`),
    ]);

    answers.forEach((answer) => {
      expect(answer).toEqual(invalidAt("variables", "Do not fit what the query declares them as"));
      expect(answer.text).not.toMatch(/Did you mean|TeamNameFilter|"name"|cannot represent/);
    });
    expect(calls).toEqual([]);
  });

  it("does not describe the schema: __schema and __type are refused, and __typename is answered", async () => {
    const { ask, calls } = await staffed(memoryLinked());
    const inward = invalidAt(
      "query",
      "Asks the schema about itself, which this service does not answer",
    );

    expect(await queried(ask, `{ __schema { types { name } } }`)).toEqual(inward);
    expect(await queried(ask, `{ __type(name: "Team") { fields { name } } }`)).toEqual(inward);
    expect(
      await queried(ask, `{ ...S } fragment S on Query { __schema { queryType { name } } }`),
    ).toEqual(inward);
    expect(
      (
        await Promise.all([
          queried(ask, `{ __schema { types { name } } }`),
          queried(ask, `{ __type(name: "Team") { fields { name } } }`),
        ])
      )
        .map((answer) => answer.text)
        .join(""),
    ).not.toMatch(/TeamPage|queryType|"fields"/);
    expect(calls).toEqual([]);
    expect((await queried(ask, `{ __typename teams { __typename } }`)).data).toEqual({
      __typename: "Query",
      teams: { __typename: "TeamPage" },
    });
  });

  it("says nothing of a failure but that there was one, and writes it where the service's errors go", async () => {
    const repositories = memoryLinked();
    const secret = "connect ECONNREFUSED 10.1.2.3:5432 as app_user password=hunter2";
    const { ask } = await staffed({
      ...repositories,
      teams: {
        ...repositories.teams,
        list: () => Promise.reject(new Error(secret)),
      },
    });
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A route that fails the same way, for what it is answered with.
    const routed = await ask("/teams");
    const answer = await posted(
      ask,
      JSON.stringify({ query: `{ badges { total } teams { total } }` }),
    );

    expect(routed.status).toBe(500);
    // The routes' own words for a failure, and none of what the field beside
    // it answered: a failure is not a partial answer.
    expect({ status: answer.status, text: answer.text }).toEqual({
      status: 500,
      text: await routed.text(),
    });
    expect(answer.text).not.toMatch(/ECONNREFUSED|hunter2|app_user|badges|at /);
    // A line for each of the two, on standard error, with the failure itself.
    expect(written.mock.calls.map(([cause]) => (cause as Error).message)).toEqual([secret, secret]);
    written.mockRestore();
  });
});

// ---- How it is answered ---------------------------------------------------------

describe("an answer", () => {
  it("is JSON that nothing may keep a copy of, refused or not", async () => {
    const { ask } = await staffed(memoryLinked());
    const answers = await Promise.all([
      queried(ask, `{ teams { total } }`),
      queried(ask, `{ teams { nothing } }`),
      posted(ask, "{", JSON_TYPE),
      posted(ask, "{}", { "content-type": "text/plain" }),
    ]);

    expect(answers.map((answer) => answer.status)).toEqual([200, 422, 400, 415]);
    answers.forEach((answer) => {
      expect(answer.headers.get("content-type")).toMatch(/^application\/json\b/);
      expect(answer.headers.get("cache-control")).toBe("no-store");
    });
  });

  it("holds data and errors together only where a field was refused and the rest was answered", async () => {
    const { ask } = await staffed(memoryLinked());
    const whole = await posted(ask, JSON.stringify({ query: `{ teams { total } }` }));
    const partial = await posted(
      ask,
      JSON.stringify({ query: `{ teams { total } members(after: "nowhere") { total } }` }),
    );
    const refused = await posted(ask, JSON.stringify({ query: `{ teams { nothing } }` }));

    expect(Object.keys(JSON.parse(whole.text) as object)).toEqual(["data"]);
    expect(Object.keys(JSON.parse(partial.text) as object)).toEqual(["data", "errors"]);
    expect(Object.keys(JSON.parse(refused.text) as object)).toEqual(["errors"]);
  });
});

// ---- The project that asks who is calling, and keeps its reads -------------------

const ADA: Caller = { kind: "identified", subject: "ada", roles: ["reader"] };
const EVE: Caller = { kind: "identified", subject: "eve", roles: ["reader"] };
// Signed in, and without the role a list of messages asks.
const BOB: Caller = { kind: "identified", subject: "bob", roles: [] };

const KNOWN: ReadonlyMap<string, Caller> = new Map([
  ["ada", ADA],
  ["eve", EVE],
  ["bob", BOB],
]);

const identify: Identify = async (header) =>
  KNOWN.get(header("authorization") ?? "") ?? { kind: "anonymous" };

const as = (caller: string): Readonly<Record<string, string>> => ({ authorization: caller });

/** The followed app, served, with a thread of Ada's and one of Eve's and a message in each. */
const threaded = async (given: Readonly<{ identify?: Identify }> = {}) => {
  const entries: AuditEntry[] = [];
  const seen = watched<FollowedRepositories>(memoryFollowed());
  const { ask, raw } = await hosted(
    createFollowed(
      seen.repositories,
      { title: "Followed", version: "1.0.0" },
      given.identify ?? identify,
      (entry) => {
        entries.push(entry);
      },
    ),
  );
  const made = async (caller: string, path: string, body: unknown): Promise<string> => {
    // Made as the known caller whatever the case identifies its own by.
    const answer = await ask(path, {
      method: "POST",
      headers: { ...JSON_TYPE, ...as(caller) },
      body: JSON.stringify(body),
    });

    return ((await answer.json()) as Readonly<{ id: string }>).id;
  };

  return { ask, raw, made, entries, calls: seen.calls };
};

const conversing = async () => {
  const app = await threaded();
  const adas = await app.made("ada", "/threads", { subject: "Night shift", members: ["ada"] });
  const eves = await app.made("eve", "/threads", { subject: "Day shift", members: ["eve"] });

  await app.made("ada", "/messages", { threadId: adas, body: "first" });
  await app.made("ada", "/messages", { threadId: adas, body: "second" });
  await app.made("eve", "/messages", { threadId: eves, body: "theirs" });
  app.entries.length = 0;
  app.calls.length = 0;

  return { ...app, adas, eves };
};

const everything = `{
  threads { items { id subject members } total }
  messages { items { body author thread { id subject } } total }
}`;

describe("who is asking", () => {
  it("is asked of the request as the routes ask it, and decides what each field answers", async () => {
    const { ask, adas, eves } = await conversing();
    const answer = await queried(ask, everything, { headers: as("ada") });

    expect(answer.errors).toBeUndefined();
    expect(answer.data).toEqual({
      threads: { items: [{ id: adas, subject: "Night shift", members: ["ada"] }], total: 1 },
      messages: {
        items: [
          { body: "first", author: "ada", thread: { id: adas, subject: "Night shift" } },
          { body: "second", author: "ada", thread: { id: adas, subject: "Night shift" } },
        ],
        total: 2,
      },
    });
    // A thread that is somebody else's is no thread, asked for by its key: null,
    // with no error to say that it is there.
    expect(
      await queried(
        ask,
        `{ theirs: thread(id: "${eves}") { subject } mine: thread(id: "${adas}") { subject } }`,
        {
          headers: as("ada"),
        },
      ),
    ).toMatchObject({
      status: 200,
      data: { theirs: null, mine: { subject: "Night shift" } },
      errors: undefined,
    });
  });

  it("gives nobody what the routes give nobody: each field refused, and told what to come back with", async () => {
    const { ask } = await conversing();
    const routed = await ask("/threads");
    const answer = await queried(ask, everything);

    expect(routed.status).toBe(401);
    expect(answer).toMatchObject({
      status: 200,
      data: { threads: null, messages: null },
      errors: [
        {
          message: "Not answered: the service could not identify who is asking.",
          path: ["threads"],
          extensions: { error: "unauthenticated" },
        },
        { path: ["messages"], extensions: { error: "unauthenticated" } },
      ],
    });
    expect(answer.errors?.[0]?.extensions).toEqual(await routed.json());
    expect(answer.headers.get("www-authenticate")).toBe(routed.headers.get("www-authenticate"));
    expect(answer.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("gives a caller without the role what the routes give them, and answers what they may read", async () => {
    const { ask, made } = await conversing();
    const bobs = await made("bob", "/threads", { subject: "Lunch", members: ["bob"] });
    const routed = await ask("/messages", { headers: as("bob") });
    const answer = await queried(ask, everything, { headers: as("bob") });

    expect(routed.status).toBe(403);
    expect(answer).toMatchObject({
      status: 200,
      data: { threads: { items: [{ id: bobs }], total: 1 }, messages: null },
      errors: [
        {
          message: "Not answered: this is not open to whoever is asking.",
          path: ["messages"],
          extensions: await routed.json(),
        },
      ],
    });
    // Refused, and so told nothing to come back with.
    expect(answer.headers.get("www-authenticate")).toBeNull();
  });

  it("takes a header that says who is calling, sent twice, for one that was not sent", async () => {
    const { raw } = await conversing();
    const body = JSON.stringify({ query: `{ threads { total } }` });
    const sent = (lines: readonly string[]) =>
      raw("/graphql", "POST", ["content-type", "application/json", ...lines], body);
    const once = JSON.parse((await sent(["authorization", "ada"])).text) as Answer;
    const twice = JSON.parse(
      (await sent(["authorization", "ada", "Authorization", "ada"])).text,
    ) as Answer;

    expect(once.data).toEqual({ threads: { total: 1 } });
    expect(twice).toMatchObject({
      data: { threads: null },
      errors: [{ extensions: { error: "unauthenticated" } }],
    });
  });

  it("fails as a route fails where who is asking could not be found out, before anything is read", async () => {
    const unreachable = new Error("the provider's keys could not be fetched from 10.9.8.7");
    const { ask, calls, entries } = await threaded({
      identify: () => Promise.reject(unreachable),
    });
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const routed = await ask("/threads");
    const before = entries.splice(0);
    const answer = await posted(ask, JSON.stringify({ query: everything }));

    expect({ status: answer.status, text: answer.text }).toEqual({
      status: 500,
      text: await routed.text(),
    });
    expect(answer.text).not.toMatch(/provider|10\.9\.8\.7/);
    expect(calls).toEqual([]);
    expect(written.mock.calls.map(([cause]) => cause)).toEqual([unreachable, unreachable]);
    written.mockRestore();
    // On record as a route puts it: what was asked for, the 500, and nobody named.
    expect(before).toEqual([
      {
        resource: "threads",
        operation: "list",
        status: 500,
        request: routed.headers.get("x-request-id"),
        peer: "127.0.0.1",
      },
    ]);
    expect(entries).toEqual([
      {
        resource: "threads",
        operation: "list",
        status: 500,
        request: answer.headers.get("x-request-id"),
        peer: "127.0.0.1",
      },
      {
        resource: "messages",
        operation: "list",
        status: 500,
        request: answer.headers.get("x-request-id"),
        peer: "127.0.0.1",
      },
    ]);
  });

  it("does not ask who is calling of a request it refuses before it knows what was asked for", async () => {
    const asked = vi.fn(identify);
    const { ask } = await threaded({ identify: asked });

    await posted(ask, JSON.stringify({ query: `{ threads { total }` }), {
      ...JSON_TYPE,
      ...as("ada"),
    });
    await posted(ask, JSON.stringify([{ query: everything }]), { ...JSON_TYPE, ...as("ada") });
    await posted(ask, JSON.stringify({ query: everything }), {
      "content-type": "text/plain",
      ...as("ada"),
    });
    expect(asked).not.toHaveBeenCalled();
    // And once for a query, however many handlers it asks.
    await queried(ask, everything, { headers: as("ada") });
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe("what a query reads, on record", () => {
  /** What the entries say, without how the request arrived: that is asked apart. */
  // In the order they were asked for: an entry is written as its handler
  // answers, and which of two that are asked together answers first is not
  // something a query decides.
  const ORDER = ["threads.read", "threads.list", "messages.list"];
  const said = (entries: readonly AuditEntry[]) =>
    entries
      .map(({ request: _request, peer: _peer, claimed: _claimed, ...entry }) => entry)
      .sort(
        (one, other) =>
          ORDER.indexOf(`${one.resource}.${one.operation}`) -
          ORDER.indexOf(`${other.resource}.${other.operation}`),
      );

  it("is an entry for each handler asked, as a route writes it, all under the one request", async () => {
    const { ask, entries, adas } = await conversing();

    // What the routes put on record of the same reads.
    await ask("/threads", { headers: as("ada") });
    await ask("/messages", { headers: as("ada") });
    await ask(`/threads/${adas}`, { headers: as("ada") });

    const routed = entries.splice(0);
    const answer = await queried(ask, everything, {
      headers: { ...as("ada"), "x-request-id": "from-a-proxy", "x-forwarded-for": "203.0.113.9" },
    });

    expect(answer.status).toBe(200);
    // The two lists, and one read of the one thread both messages point at.
    expect(said(entries)).toEqual(said(routed));
    expect(said(entries)).toEqual([
      { resource: "threads", operation: "read", key: adas, caller: ADA, status: 200 },
      { resource: "threads", operation: "list", caller: ADA, status: 200, returned: 1 },
      { resource: "messages", operation: "list", caller: ADA, status: 200, returned: 2 },
    ]);
    // One request: one id, which is the one the answer carries, and what the
    // request's own headers said of it beside that.
    expect(new Set(entries.map((entry) => entry.request))).toEqual(
      new Set([answer.headers.get("x-request-id")]),
    );
    expect(entries.map((entry) => [entry.peer, entry.claimed])).toEqual(
      entries.map(() => ["127.0.0.1", { forwardedFor: "203.0.113.9", requestId: "from-a-proxy" }]),
    );
  });

  it("is what each handler answered: a refusal as much as a page, and a record that is not there", async () => {
    const { ask, entries, eves } = await conversing();

    await queried(
      ask,
      `{ thread(id: "${eves}") { subject } threads(after: "nowhere") { total } messages { total } }`,
      { headers: as("bob") },
    );
    expect(said(entries)).toEqual([
      // Somebody else's thread: not found, as far as this caller is told.
      { resource: "threads", operation: "read", key: eves, caller: BOB, status: 404 },
      { resource: "threads", operation: "list", caller: BOB, status: 422 },
      { resource: "messages", operation: "list", caller: BOB, status: 403 },
    ]);
  });

  it("is what a route writes for a refusal, where a request is refused at a limit, and nothing more", async () => {
    const { ask, entries, calls, adas } = await conversing();
    const deep = `{ thread(id: "${adas}") { id } messages { items { ${"thread { ".repeat(1)}id${" }".repeat(1)} } } ${Array.from({ length: 50 }, (_, at) => `t${at}: threads(limit: 200) { total }`).join(" ")} }`;
    const answer = await queried(ask, deep, { headers: as("ada") });

    expect(answer.status).toBe(422);
    expect(calls).toEqual([]);
    // One for each thing it asked of Query, however many times it asked it:
    // by whom, the 422 it was answered with, and of which record where it
    // named one.
    expect(said(entries)).toEqual([
      { resource: "threads", operation: "read", key: adas, caller: ADA, status: 422 },
      { resource: "threads", operation: "list", caller: ADA, status: 422 },
      { resource: "messages", operation: "list", caller: ADA, status: 422 },
    ]);
    expect(new Set(entries.map((entry) => entry.request))).toEqual(
      new Set([answer.headers.get("x-request-id")]),
    );
    entries.length = 0;
    // The same for one that does not fit the schema, and for a list refused
    // for a filter with nothing in it.
    await queried(ask, `{ threads { items { nothing } } }`, { headers: as("ada") });
    await queried(ask, `{ threads(filter: { subject: {} }) { total } }`, { headers: as("ada") });
    expect(said(entries)).toEqual([
      { resource: "threads", operation: "list", caller: ADA, status: 422 },
      { resource: "threads", operation: "list", caller: ADA, status: 422 },
    ]);
  });

  it("is what a request asked above more fragments than are followed, where it is refused for having them", async () => {
    const { ask, entries, calls } = await conversing();
    const nested = invalidAt("query", "Has more than 12 fragments written inside one another");
    const wrapped = (many: number, inside: string): string =>
      `${"... { ".repeat(many)}${inside}${" }".repeat(many)}`;

    // Twelve are gone into for the record as they are for the count: the
    // list inside all twelve is on record, and the one inside a thirteenth
    // is not looked for.
    expect(
      await queried(
        ask,
        `{ ${wrapped(MAX_DEPTH, `threads { total } ${wrapped(1, "messages { total }")}`)} }`,
        { headers: as("ada") },
      ),
    ).toEqual(nested);
    expect(said(entries)).toEqual([
      { resource: "threads", operation: "list", caller: ADA, status: 422 },
    ]);
    entries.length = 0;
    expect(
      await queried(
        ask,
        `{ thread(id: "x") { id } ${wrapped(MAX_DEPTH + 1, "messages { total }")} }`,
        {
          headers: as("ada"),
        },
      ),
    ).toEqual(nested);
    expect(said(entries)).toEqual([
      { resource: "threads", operation: "read", key: "x", caller: ADA, status: 422 },
    ]);
    entries.length = 0;
    // As many as a document has room for, from nobody: refused the same,
    // with nothing on record, since what it asks for is below where a
    // request is read.
    expect(
      await queried(ask, `{${"...{".repeat(1_590)}threads{total}${"}".repeat(1_590)}}`),
    ).toEqual(nested);
    expect(entries).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("is nothing for a request refused before what it asked for was known", async () => {
    const { ask, entries } = await conversing();

    await posted(ask, JSON.stringify({ query: everything }), {
      "content-type": "text/plain",
      ...as("ada"),
    });
    await posted(ask, `{"query": `, { ...JSON_TYPE, ...as("ada") });
    await posted(ask, JSON.stringify([{ query: everything }]), { ...JSON_TYPE, ...as("ada") });
    await queried(ask, `{ threads { total }`, { headers: as("ada") });
    await queried(ask, `mutation { threads { total } }`, { headers: as("ada") });
    expect(entries).toEqual([]);
  });
});

// ---- What the review found --------------------------------------------------------
//
// The cases below were written for what a review of this surface found, each
// against the fault as it was: a request answered as a failure of the service
// that was the sender's own mistake, a refusal out of the order the routes
// refuse in, and a refusal nothing held.

const NOBODY: Caller = { kind: "anonymous" };

/** What entries say, without how the request arrived, in an order that is theirs whichever was written first. */
const plain = (entries: readonly AuditEntry[]) =>
  entries
    .map(({ request: _request, peer: _peer, claimed: _claimed, ...entry }) => entry)
    .sort((one, other) =>
      `${one.resource}.${one.operation}` < `${other.resource}.${other.operation}` ? -1 : 1,
    );

/** What the service wrote where its own errors go, while something was asked. */
const complaints = () => {
  const written = vi.spyOn(console, "error").mockImplementation(() => undefined);

  onTestFinished(() => {
    written.mockRestore();
  });

  return written;
};

describe("a request its sender got wrong", () => {
  const unusable = invalidAt("variables", "Do not fit where the query uses them");

  it("is refused whole where a variable holds nothing and the query needs a value there, before anything is asked", async () => {
    const { ask, entries, calls } = await conversing();
    const written = complaints();
    // Each is a document the language allows: a variable that may hold
    // nothing and has a default may stand where a value is needed. Sent as
    // null, it holds nothing there after all.
    const sent: readonly (readonly [string, Readonly<Record<string, unknown>>])[] = [
      // An argument that has to have a value.
      [`query ($i: ID = "x") { thread(id: $i) { id } }`, { i: null }],
      // The same beside a list, which was read and put on record as answered.
      [`query ($i: ID = "x") { threads { total } thread(id: $i) { id } }`, { i: null }],
      // What a directive is told, on a field, on a field below one, on an
      // inline fragment and where a fragment is spread.
      [`query ($b: Boolean = true) { threads @include(if: $b) { total } }`, { b: null }],
      [`query ($b: Boolean = true) { threads { total @skip(if: $b) } }`, { b: null }],
      [`query ($b: Boolean = true) { ... @include(if: $b) { threads { total } } }`, { b: null }],
      [
        `query ($b: Boolean = true) { ...T @skip(if: $b) } fragment T on Query { threads { total } }`,
        { b: null },
      ],
      // A field of an input object that has to have a value.
      [`query ($s: ThreadSortField = id) { threads(sort: { by: $s }) { total } }`, { s: null }],
      // And any of them inside a fragment, however far in.
      [
        `query ($i: ID = "x") { ...A } fragment A on Query { ...B } fragment B on Query { threads { total } thread(id: $i) { id } }`,
        { i: null },
      ],
      [
        `query ($b: Boolean = true) { messages { items { thread { ...S } } } } fragment S on Thread { subject @include(if: $b) }`,
        { b: null },
      ],
    ];

    await sent.reduce(async (before, [query, variables]) => {
      await before;
      entries.length = 0;

      const answer = await queried(ask, query, { variables, headers: as("ada") });

      expect([query, answer]).toEqual([query, unusable]);
      expect(answer.text).not.toMatch(/must not be null|non-null|Argument|invalid value/);
      // Told where, which is the sender's own document.
      expect(answer.errors?.[0]?.locations).toEqual([
        { line: 1, column: expect.any(Number) as number },
      ]);
      // On record as a refusal, for each thing it asked of Query, and as
      // nothing else: the list beside it was not read.
      expect(entries.map((entry) => entry.status)).toEqual(entries.map(() => 422));
      expect(entries.length).toBeGreaterThan(0);
    }, Promise.resolve());
    expect(calls).toEqual([]);
    // Nobody is told more, and nothing was a failure of the service.
    expect(
      await queried(ask, `query ($i: ID = "x") { thread(id: $i) { id } }`, {
        variables: { i: null },
      }),
    ).toEqual(unusable);
    expect(written).not.toHaveBeenCalled();
  });

  it("runs a query whose variables hold nothing only where nothing is allowed", async () => {
    const { ask, adas } = await conversing();
    const asked = (query: string, variables?: Readonly<Record<string, unknown>>, name?: string) =>
      queried(ask, query, {
        ...(variables === undefined ? {} : { variables }),
        ...(name === undefined ? {} : { operationName: name }),
        headers: as("ada"),
      });

    // Left out, a variable is its default.
    expect(
      (await asked(`query ($b: Boolean = true) { threads @include(if: $b) { total } }`)).data,
    ).toEqual({ threads: { total: 1 } });
    expect((await asked(`query ($i: ID = "x") { thread(id: $i) { id } }`)).data).toEqual({
      thread: null,
    });
    // Null where an argument may be left out is the argument left out.
    expect(
      (
        await asked(
          `query ($n: Int, $d: Boolean) { threads(limit: $n, sort: { by: id, descending: $d }) { total } }`,
          { n: null, d: null },
        )
      ).data,
    ).toEqual({ threads: { total: 1 } });
    // What `@skip` and `@include` leave out is never run, so what it would
    // have been handed is not read: a field, and a fragment where it is spread.
    expect(
      (
        await asked(
          `query ($i: ID = "x", $out: Boolean!) { thread(id: $i) @skip(if: $out) { id } threads { total } }`,
          { i: null, out: true },
        )
      ).data,
    ).toEqual({ threads: { total: 1 } });
    expect(
      (
        await asked(
          `query ($i: ID = "x", $in: Boolean!) { ...T @include(if: $in) threads { total } } fragment T on Query { thread(id: $i) { id } }`,
          { i: null, in: false },
        )
      ).data,
    ).toEqual({ threads: { total: 1 } });
    // A fragment only another operation of the document spreads is read with
    // that operation's variables, and so not at all for this one.
    const two = `query One { threads { total } } query Other ($i: ID!) { ...T } fragment T on Query { thread(id: $i) { subject } }`;

    expect((await asked(two, {}, "One")).data).toEqual({ threads: { total: 1 } });
    expect((await asked(two, { i: adas }, "Other")).data).toEqual({
      thread: { subject: "Night shift" },
    });
  });

  it("is never answered as a failure of the service, whatever its variables, arguments and directives hold", async () => {
    const { ask, entries, calls } = await conversing();
    const written = complaints();
    const deep = (depth: number): string => `${"[".repeat(depth)}${"]".repeat(depth)}`;
    const list = `query ($v: Int) { threads(limit: $v) { total } }`;
    // Two fields of one name, and what one of them is handed nested deeper
    // than the library can follow. To say whether two fields may be answered
    // as one it writes what each is handed out as text, going one call deeper
    // for each level, and from about 800 lists inside one another it ran out
    // of stack. Nothing caught that: 1,700 characters from anybody were a
    // failure of the service, with a stack written where its errors go and
    // nothing on record of a query that named a list.
    const twice: readonly Readonly<{ said: string; query: string; names: boolean }>[] = [
      ...[300, 800, 1_500, 3_500].map((depth) => [`a list ${depth} deep`, deep(depth)] as const),
      ...[300, 600, 1_500].map(
        (depth) =>
          [`an object ${depth} deep`, `${"{a:".repeat(depth)}1${"}".repeat(depth)}`] as const,
      ),
    ].flatMap(([value, literal]) => [
      // In the operation that runs: a field of the schema, and one it does
      // not have, which is a document that names nothing to put on record.
      {
        said: `${value}, in the operation, threads`,
        query: `{ threads(after: 1) { total } threads(after: ${literal}) { total } }`,
        names: true,
      },
      {
        said: `${value}, in the operation, x`,
        query: `{ x(a: 1) x(a: ${literal}) }`,
        names: false,
      },
      // And in a fragment nothing spreads, which is checked all the same,
      // beside an operation that names a list.
      {
        said: `${value}, in a fragment nothing spreads, threads`,
        query: `{ threads { total } } fragment F on Query { threads(after: 1) { total } threads(after: ${literal}) { total } }`,
        names: true,
      },
      {
        said: `${value}, in a fragment nothing spreads, x`,
        query: `{ threads { total } } fragment F on Query { x(a: 1) x(a: ${literal}) }`,
        names: true,
      },
    ]);
    // A request as its text, so that a value JSON may hold and this file
    // could not build is sent as it is.
    const requests: readonly string[] = [
      // Each kind of variable, sent as each kind of value it is not.
      ...[`1.5`, `"x"`, `3000000000`, `1e30`, `true`, `[]`, `{}`, `[[1]]`].map(
        (value) => `{"query": ${JSON.stringify(list)}, "variables": {"v": ${value}}}`,
      ),
      ...[`{}`, `[]`, `true`, `1.5`, deep(5_000)].map(
        (value) =>
          `{"query": "query ($v: ID!) { thread(id: $v) { id } }", "variables": {"v": ${value}}}`,
      ),
      ...[`"x"`, `1`, `[]`, `{}`].map(
        (value) =>
          `{"query": "query ($v: Boolean!) { threads @skip(if: $v) { total } }", "variables": {"v": ${value}}}`,
      ),
      ...[`"nothing"`, `1`, `true`, `["id"]`, `{"by": "id"}`].map(
        (value) =>
          `{"query": "query ($v: ThreadSortField!) { threads(sort: { by: $v }) { total } }", "variables": {"v": ${value}}}`,
      ),
      ...[
        `[]`,
        `"id"`,
        `{}`,
        `{"by": null}`,
        `{"by": "id", "also": 1}`,
        `{"descending": true}`,
      ].map(
        (value) =>
          `{"query": "query ($v: ThreadSort) { threads(sort: $v) { total } }", "variables": {"v": ${value}}}`,
      ),
      ...[
        `[]`,
        `"x"`,
        `{"subject": []}`,
        `{"subject": {"is": {}}}`,
        `{"subject": {"is": ${deep(5_000)}}}`,
      ].map(
        (value) =>
          `{"query": "query ($v: ThreadFilter) { threads(filter: $v) { total } }", "variables": {"v": ${value}}}`,
      ),
      // A date, as everything a date is not written as, however it is nested.
      ...[
        `1`,
        `true`,
        `[]`,
        `{}`,
        `["2026-12-24T00:00:00Z"]`,
        deep(10),
        deep(3_000),
        deep(40_000),
      ].map(
        (value) =>
          `{"query": "query ($v: DateTime) { messages(filter: { createdAt: { from: $v } }) { total } }", "variables": {"v": ${value}}}`,
      ),
      `{"query": "query ($v: MessageFilter) { messages(filter: $v) { total } }", "variables": {"v": {"createdAt": {"to": ${deep(40_000)}}}}}`,
      // Names a careless reader would find on every object.
      `{"query": "query ($__proto__: Int, $constructor: Int) { threads(limit: $__proto__, offset: $constructor) { total } }", "variables": {"__proto__": {"x": 1}, "constructor": "y"}}`,
      `{"query": "query ($toString: ID!) { thread(id: $toString) { id } }", "variables": {}}`,
      `{"query": "{ threads { constructor } }"}`,
      // The values of variables as anything but an object of them.
      ...[`[]`, `"x"`, `1`, deep(40_000)].map(
        (value) => `{"query": "{ threads { total } }", "variables": ${value}}`,
      ),
      // And the document itself: what a variable is declared as, where it is
      // used, and what a directive is told.
      ...[
        `query ($v: Int = "x") { threads(limit: $v) { total } }`,
        `query ($v: Int = 3000000000) { threads(limit: $v) { total } }`,
        `query ($v: String) { threads(limit: $v) { total } }`,
        `query ($v: Int) { threads(sort: { by: $v }) { total } }`,
        `query ($v: Nothing) { threads { total } }`,
        `query ($v: Int, $v: Int) { threads(limit: $v) { total } }`,
        `query ($v: Int) { threads { total } }`,
        `query ($v: [Int!]) { threads(limit: $v) { total } }`,
        `{ threads(limit: $v) { total } }`,
        `{ threads(limit: 99999999999999999999) { total } }`,
        `{ threads(limit: 1.5) { total } }`,
        `{ threads(sort: { by: nothing }) { total } }`,
        `{ threads(sort: {}) { total } }`,
        `{ threads(filter: { subject: { is: null, contains: 5 } }) { total } }`,
        `{ thread(id: null) { id } }`,
        `{ thread(id: [1]) { id } }`,
        `{ thread { id } }`,
        `{ threads @include(if: 5) { total } }`,
        `{ threads @include { total } }`,
        `{ threads @skip(if: true) @skip(if: false) { total } }`,
        `{ threads @nothing { total } }`,
        `{ threads @deprecated { total } }`,
        `{ threads { total @include(if: $v) } }`,
        `{ messages(filter: { createdAt: { from: 5 } }) { total } }`,
        `{ messages(filter: { createdAt: { from: ["2026-12-24T00:00:00Z"] } }) { total } }`,
        `{ messages(filter: { createdAt: { from: { at: "2026-12-24T00:00:00Z" } } }) { total } }`,
        `{ messages(filter: { createdAt: { from: true } }) { total } }`,
        `query ($v: DateTime = 5) { messages(filter: { createdAt: { from: $v } }) { total } }`,
      ].map((query) => JSON.stringify({ query, variables: { v: null } })),
    ];
    const answers = await requests.reduce<Promise<readonly Answer[]>>(async (before, body) => {
      const so = await before;

      return [...so, await posted(ask, body, { ...JSON_TYPE, ...as("ada") })];
    }, Promise.resolve([]));

    // Refused, each of them, as the sender's: with a status that says so and
    // one error, and never the 500 a failure of the service is.
    expect(
      answers.flatMap((answer, at) =>
        (answer.status === 422 || answer.status === 400) && answer.errors?.length === 1
          ? []
          : [`${requests[at]?.slice(0, 160)} -> ${answer.status} ${answer.text.slice(0, 160)}`],
      ),
    ).toEqual([]);
    // In words of this service's own, with nothing of the library's in them.
    expect(answers.map((answer) => answer.text).join("\n")).not.toMatch(
      /Did you mean|cannot represent|Expected type|must not be null|ThreadSortField|ThreadFilter|RangeError|stack/,
    );

    // The two fields of one name, each as somebody signed in and as nobody.
    const nested = await twice
      .flatMap((one) => [
        { ...one, said: `${one.said}, as ada`, caller: ADA, headers: as("ada") },
        { ...one, said: `${one.said}, as nobody`, caller: NOBODY, headers: {} },
      ])
      .reduce<Promise<readonly Readonly<{ text: string; seen: unknown; due: unknown }>[]>>(
        async (before, { said, query, names, caller, headers }) => {
          const so = await before;

          entries.length = 0;

          const answer = await queried(ask, query, { headers });
          const seen = [said, answer.status, answer.errors?.map(({ message }) => message)];

          return [
            ...so,
            {
              text: answer.text,
              seen: [...seen, plain(entries)],
              due:
                // A document the parser itself cannot follow to the end is not
                // one, and so nothing is known of what it asked. How deep that
                // is depends on how much stack is left, so either is right.
                answer.status === 400
                  ? [said, 400, ["The query is not a GraphQL document."], []]
                  : [
                      said,
                      422,
                      ["query: Does not fit the schema"],
                      // On record as any refusal is: the list the operation
                      // named, by whom, and nothing where it named nothing
                      // the schema has.
                      names
                        ? [{ resource: "threads", operation: "list", caller, status: 422 }]
                        : [],
                    ],
            },
          ];
        },
        Promise.resolve([]),
      );

    expect(twice.every(({ query }) => query.length <= MAX_DOCUMENT)).toBe(true);
    expect(nested.map(({ seen }) => seen)).toEqual(nested.map(({ due }) => due));
    expect(nested).toHaveLength(7 * 4 * 2);
    expect(nested.map(({ text }) => text).join("\n")).not.toMatch(/RangeError|stack|Internal/);
    expect(written).not.toHaveBeenCalled();
    // And nothing was read for any of them.
    expect(calls).toEqual([]);
  });

  it("takes a date as the text one is written as, and refuses anything else as a variable that does not fit", async () => {
    const { ask, entries, calls } = await conversing();
    const written = complaints();
    const unfit = invalidAt("variables", "Do not fit what the query declares them as");
    const between = `query ($d: DateTime) { messages(filter: { createdAt: { from: $d } }) { total } }`;
    const nested = (depth: number): string =>
      `{"query": ${JSON.stringify(between)}, "variables": {"d": ${"[".repeat(depth)}${"]".repeat(depth)}}}`;

    // The depths the review sent: the first three were handed to the handler
    // as text of their JSON, and from the fourth on the stack ran out.
    await [500, 1_000, 2_000, 3_000, 10_000, 40_000].reduce(async (before, depth) => {
      await before;
      entries.length = 0;
      expect([depth, await posted(ask, nested(depth), { ...JSON_TYPE, ...as("ada") })]).toEqual([
        depth,
        unfit,
      ]);
      expect(plain(entries)).toEqual([
        { resource: "messages", operation: "list", caller: ADA, status: 422 },
      ]);
      // And from nobody, who is told no more and is on record as nobody.
      entries.length = 0;
      expect(await posted(ask, nested(depth))).toEqual(unfit);
      expect(plain(entries)).toEqual([
        { resource: "messages", operation: "list", caller: NOBODY, status: 422 },
      ]);
    }, Promise.resolve());
    expect(await queried(ask, between, { variables: { d: 5 }, headers: as("ada") })).toEqual(unfit);
    expect(await queried(ask, between, { variables: { d: {} }, headers: as("ada") })).toEqual(
      unfit,
    );
    expect(calls).toEqual([]);
    expect(written).not.toHaveBeenCalled();
    // Text is the handler's to judge, as it judges a parameter of the route:
    // its own refusal under the field, in the route's words.
    const routed = await ask("/messages?createdAt.from=yesterday", { headers: as("ada") });
    const judged = await queried(ask, between, {
      variables: { d: "yesterday" },
      headers: as("ada"),
    });

    expect(routed.status).toBe(422);
    expect(judged).toMatchObject({
      status: 200,
      data: { messages: null },
      errors: [{ path: ["messages"], extensions: await routed.json() }],
    });
    // And a date is a date.
    expect(
      (
        await queried(ask, between, {
          variables: { d: "2000-01-01T00:00:00.000Z" },
          headers: as("ada"),
        })
      ).data,
    ).toEqual({ messages: { total: 2 } });
  });

  it("puts no more of a key on record than a route could have been sent, and reads nothing for one that long", async () => {
    const { ask, entries, calls } = await conversing();
    const long = "k".repeat(90_000);
    const one = `query ($i: ID!) { thread(id: $i) { id } }`;

    expect(MAX_KEY).toBe(16_384);
    // Refused whole, by nobody: what was asked for is on record, cut.
    expect(
      (
        await queried(ask, `query ($i: ID!) { thread(id: $i) { nothing } }`, {
          variables: { i: long },
        })
      ).status,
    ).toBe(422);
    // Run, by nobody and by somebody: a key that long names nothing, which
    // is what its handler says of it, after asking who is calling.
    expect(await queried(ask, one, { variables: { i: long } })).toMatchObject({
      status: 200,
      data: { thread: null },
      errors: [{ extensions: { error: "unauthenticated" } }],
    });
    expect(await queried(ask, one, { variables: { i: long }, headers: as("ada") })).toMatchObject({
      status: 200,
      data: { thread: null },
      errors: undefined,
    });
    expect(entries.map((entry) => [entry.operation, entry.status])).toEqual([
      ["read", 422],
      ["read", 401],
      ["read", 404],
    ]);
    entries.forEach((entry) => {
      expect(entry.key?.length).toBeLessThanOrEqual(MAX_KEY + 1);
      expect(entry.key?.startsWith("k".repeat(MAX_KEY))).toBe(true);
    });
    expect(calls).toEqual([]);
  });

  it("does not take a key that is too long for the record its first characters name", async () => {
    // A badge whose code is as long as a key may be: text, and the client's
    // to choose. Put into storage itself, since the answer to making one over
    // a route says where it is, in a header no client reads at that length.
    const code = "c".repeat(MAX_KEY);
    const one = `query ($i: ID!) { badge(id: $i) { colour } }`;
    const held = memoryLinked();

    expect((await held.badges.create({ code, colour: "red" })).kind).toBe("created");

    const { ask, calls } = await linked(held);

    expect((await queried(ask, one, { variables: { i: code } })).data).toEqual({
      badge: { colour: "red" },
    });
    expect(calls).toEqual(["badges.read"]);
    calls.length = 0;
    // One character more is a key no address could hold, and names nothing:
    // not the badge its first characters are the code of.
    expect(await queried(ask, one, { variables: { i: `${code}c` } })).toMatchObject({
      status: 200,
      data: { badge: null },
      errors: undefined,
    });
    expect(calls).toEqual([]);
  });
});

// ---- The project where one record is harder to read than what points at it ------

// Signed in, with the role reading a ledger asks.
const IVY: Caller = { kind: "identified", subject: "ivy", roles: ["auditor"] };

const guardedBy: Identify = async (header) =>
  header("authorization") === "ivy" ? IVY : identify(header);

/** The guarded app, served: a ledger, and two receipts entered in it. */
const entered = async (
  changed: (repositories: GuardedRepositories) => GuardedRepositories = (as) => as,
) => {
  const entries: AuditEntry[] = [];
  const seen = watched<GuardedRepositories>(changed(memoryGuarded()));
  const { ask } = await hosted(
    createGuarded(seen.repositories, undefined, guardedBy, (entry) => {
      entries.push(entry);
    }),
  );
  const made = async (path: string, body: unknown): Promise<string> => {
    const answer = await ask(path, {
      method: "POST",
      headers: { ...JSON_TYPE, ...as("ivy") },
      body: JSON.stringify(body),
    });

    expect(answer.status).toBe(201);

    return ((await answer.json()) as Readonly<{ id: string }>).id;
  };
  const ledger = await made("/ledgers", { name: "Petty cash" });
  const stamps = await made("/receipts", { ledgerId: ledger, label: "Stamps", state: "open" });
  const tea = await made("/receipts", {
    ledgerId: ledger,
    label: "Tea",
    state: "settled",
    paidOn: "2026-12-24",
  });

  entries.length = 0;
  seen.calls.length = 0;

  return { ask, entries, calls: seen.calls, ledger, stamps, tea };
};

describe("a record its handler refuses", () => {
  it.each([
    ["a caller without the role it asks", "bob", 403, "forbidden", BOB],
    ["nobody", undefined, 401, "unauthenticated", NOBODY],
  ] as const)(
    "is answered %s as its route answers them: an error under the field, and not a record that is not there",
    async (_who, caller, status, error, known) => {
      const { ask, entries, calls, ledger } = await entered();
      const headers = caller === undefined ? {} : as(caller);
      const routed = await ask(`/ledgers/${ledger}`, { headers });
      const before = entries.splice(0);
      const answer = await queried(ask, `{ ledger(id: "${ledger}") { name } receipts { total } }`, {
        headers,
      });

      expect(routed.status).toBe(status);
      // The field is null and says why, and what may be read beside it is.
      expect(answer).toMatchObject({ status: 200, data: { ledger: null, receipts: { total: 2 } } });
      expect(answer.errors).toHaveLength(1);
      expect(answer.errors?.[0]).toMatchObject({ path: ["ledger"], extensions: { error } });
      expect(answer.errors?.[0]?.extensions).toEqual(await routed.json());
      // Told what to come back with exactly where the route says so.
      expect(answer.headers.get("www-authenticate")).toBe(routed.headers.get("www-authenticate"));
      expect(routed.headers.get("www-authenticate")).toBe(status === 401 ? "Bearer" : null);
      // On record as the route put it, and nothing was read of the ledger.
      expect(plain(entries).filter((entry) => entry.resource === "ledgers")).toEqual(plain(before));
      expect(plain(before)).toEqual([
        {
          resource: "ledgers",
          operation: "read",
          key: ledger,
          caller: known,
          status,
        },
      ]);
      expect(calls.filter((call) => call.startsWith("ledgers."))).toEqual([]);
    },
  );

  it.each([
    ["a caller without the role it asks", "bob", 403, "forbidden"],
    ["nobody", undefined, 401, "unauthenticated"],
  ] as const)(
    "is answered %s the same under a list, for each record of the list that points at it",
    async (_who, caller, status, error) => {
      const { ask, entries, calls, ledger } = await entered();
      const headers = caller === undefined ? {} : as(caller);
      const routed = await ask(`/ledgers/${ledger}`, { headers });

      entries.length = 0;

      const answer = await queried(
        ask,
        `{ receipts(sort: { by: label }) { items { label ledger { name } } total } }`,
        { headers },
      );

      expect(routed.status).toBe(status);
      // The list is anyone's, and is answered: each of its records with null
      // where the ledger would be.
      expect(answer).toMatchObject({
        status: 200,
        data: {
          receipts: {
            items: [
              { label: "Stamps", ledger: null },
              { label: "Tea", ledger: null },
            ],
            total: 2,
          },
        },
      });
      // And an error for each, in the route's words, at the field it is under.
      const refusal = await routed.json();

      expect(answer.errors?.map((failure) => [failure.path, failure.extensions])).toEqual([
        [["receipts", "items", 0, "ledger"], refusal],
        [["receipts", "items", 1, "ledger"], refusal],
      ]);
      expect(refusal).toEqual({ error });
      expect(answer.headers.get("www-authenticate")).toBe(routed.headers.get("www-authenticate"));
      // Asked of its handler once, however many records point at it.
      expect(
        entries
          .filter((entry) => entry.resource === "ledgers")
          .map((entry) => [entry.operation, entry.key, entry.status]),
      ).toEqual([["read", ledger, status]]);
      expect(calls.filter((call) => call.startsWith("ledgers."))).toEqual([]);
    },
  );

  it("is answered whoever has the role, alone and under the list", async () => {
    const { ask, ledger } = await entered();
    const answer = await queried(
      ask,
      `{ ledger(id: "${ledger}") { name } receipts { items { ledger { name } } } }`,
      { headers: as("ivy") },
    );

    expect(answer.errors).toBeUndefined();
    expect(answer.data).toEqual({
      ledger: { name: "Petty cash" },
      receipts: { items: [{ ledger: { name: "Petty cash" } }, { ledger: { name: "Petty cash" } }] },
    });
  });
});

describe("a filter with nothing in it", () => {
  const empty = `{ ledgers(filter: { name: {} }) { total } }`;

  it.each([
    ["nobody", undefined, 401],
    ["a caller without the role the list asks", "bob", 403],
  ] as const)(
    "is not what %s is told is wrong: the route asks who is calling first, and so does this",
    async (_who, caller, status) => {
      const { ask, entries, calls } = await entered();
      const headers = caller === undefined ? {} : as(caller);
      // A list the route refuses for what it is narrowed by, asked by the same caller.
      const routed = await ask("/ledgers?name=x&name=y", { headers });
      const before = entries.splice(0);
      const answer = await queried(ask, empty, { headers });

      expect(routed.status).toBe(status);
      expect(answer).toMatchObject({ status: 200, data: { ledgers: null } });
      expect(answer.errors?.map((failure) => [failure.path, failure.extensions])).toEqual([
        [["ledgers"], await routed.json()],
      ]);
      expect(answer.headers.get("www-authenticate")).toBe(routed.headers.get("www-authenticate"));
      // One entry, and it is the one the route wrote.
      expect(plain(entries)).toEqual(plain(before));
      expect(plain(entries)).toHaveLength(1);
      expect(calls).toEqual([]);
    },
  );

  it("is refused, for a caller the list is open to, in one entry and with nothing read", async () => {
    const { ask, entries, calls } = await entered();
    const answer = await queried(ask, empty, { headers: as("ivy") });

    expect(answer).toMatchObject({ status: 200, data: { ledgers: null } });
    expect(answer.errors?.map((failure) => [failure.path, failure.extensions])).toEqual([
      [
        ["ledgers"],
        {
          error: "invalid",
          issues: [
            { path: "filter.name", message: "Given with nothing in it, which narrows nothing" },
          ],
        },
      ],
    ]);
    expect(plain(entries)).toEqual([
      { resource: "ledgers", operation: "list", caller: IVY, status: 422 },
    ]);
    expect(calls).toEqual([]);
  });
});

// ---- What storage holds that the schema says it does not ---------------------------

/**
 * Storage that holds the receipt for tea as no route would have let it be
 * written: what a table is left with after its schema has moved on, or after
 * something else wrote to it.
 */
const spoiled =
  (wrong: Readonly<Record<string, unknown>>) =>
  (held: GuardedRepositories): GuardedRepositories => {
    const spoil = <T extends Readonly<{ label: unknown }>>(receipt: T): T =>
      receipt.label === "Tea" ? ({ ...receipt, ...wrong } as T) : receipt;

    return {
      ...held,
      receipts: {
        ...held.receipts,
        read: async (id) => {
          const receipt = await held.receipts.read(id);

          return receipt === undefined ? undefined : spoil(receipt);
        },
        list: async (query) => {
          const page = await held.receipts.list(query);

          return { ...page, items: page.items.map(spoil) };
        },
      },
    };
  };

describe("a value that is held and is not what the schema says", () => {
  it.each([
    ["a state no receipt may be in", { state: "void" }, "state"],
    ["nothing, where a receipt always has a label", { label: null }, "label"],
    ["a list, where a receipt has one state", { state: ["open"] }, "state"],
  ] as const)(
    "is %s: the route hands it over, and the query says which field and answers the rest",
    async (_what, wrong, field) => {
      const { ask, entries, calls, stamps, tea } = await entered(spoiled(wrong));
      const written = complaints();
      // The route has nothing to hold a record to, and answers it as it is held.
      const routed = await ask(`/receipts/${tea}`);
      const before = entries.splice(0);

      expect(routed.status).toBe(200);
      expect(await routed.json()).toMatchObject(wrong);

      // One record: null, since the field always holds something, with the
      // field named. The record beside it is answered.
      const one = await queried(
        ask,
        `{ tea: receipt(id: "${tea}") { id label state } stamps: receipt(id: "${stamps}") { label state } }`,
      );

      expect(one.status).toBe(200);
      expect(one.data).toEqual({ tea: null, stamps: { label: "Stamps", state: "open" } });
      expect(one.errors).toEqual([
        {
          message: "Not answered: what is held here is not what the schema says this field holds.",
          locations: [expect.anything()],
          path: ["tea", field],
          extensions: { error: "unfit" },
        },
      ]);
      // Nothing to sign in for, and nothing of the library's in it.
      expect(one.headers.get("www-authenticate")).toBeNull();
      expect(one.text).not.toMatch(/cannot represent|non-nullable|Enum|ReceiptState/);
      // On record as the route put it: the record was read, and was.
      expect(plain(entries).filter((entry) => entry.key === tea)).toEqual(plain(before));
      expect(plain(before)).toEqual([
        { resource: "receipts", operation: "read", key: tea, caller: NOBODY, status: 200 },
      ]);
      // A query that does not ask for the field is answered whole.
      expect(await queried(ask, `{ receipt(id: "${tea}") { id paidOn } }`)).toMatchObject({
        status: 200,
        data: { receipt: { id: tea, paidOn: "2026-12-24" } },
        errors: undefined,
      });

      // Under a list the route answers the page with the value in it. The
      // query says which record of the page and which field. The page is null
      // with it, since a page has no record that is not there, and what is
      // asked beside the list is answered.
      const listed = await ask("/receipts?sort=label");

      entries.length = 0;
      calls.length = 0;

      const page = await queried(
        ask,
        `{ receipts(sort: { by: label }) { items { label state } total } stamps: receipt(id: "${stamps}") { label } }`,
      );

      expect(listed.status).toBe(200);
      expect(
        ((await listed.json()) as Readonly<{ items: readonly unknown[] }>).items[1],
      ).toMatchObject(wrong);
      expect(page.status).toBe(200);
      expect(page.data).toEqual({ receipts: null, stamps: { label: "Stamps" } });
      expect(page.errors?.map((failure) => [failure.path, failure.extensions])).toEqual([
        [["receipts", "items", 1, field], { error: "unfit" }],
      ]);
      // Both on record as read, which they were, in whichever order they came.
      expect(
        entries.map((entry) => `${entry.resource} ${entry.operation} ${entry.status}`).sort(),
      ).toEqual(["receipts list 200", "receipts read 200"]);
      // And the records of the page that are what the schema says are there
      // to be read: the field left out, every one of them is answered.
      expect(
        (await queried(ask, `{ receipts(sort: { by: label }) { items { id paidOn } } }`)).errors,
      ).toBeUndefined();
      expect(written).not.toHaveBeenCalled();
    },
  );

  it("is handed over as it is held where the schema has nothing to hold it to: a day that is not text", async () => {
    const { ask, tea } = await entered(spoiled({ paidOn: 20_261_224 }));
    const routed = (await (await ask(`/receipts/${tea}`)).json()) as Readonly<{
      paidOn: unknown;
    }>;
    const answer = await queried(ask, `{ receipt(id: "${tea}") { paidOn } }`);

    expect(routed.paidOn).toBe(20_261_224);
    expect(answer.errors).toBeUndefined();
    expect(answer.data).toEqual({ receipt: { paidOn: routed.paidOn } });
  });
});

// ---- What the largest query costs -----------------------------------------------

describe("the largest query that passes", () => {
  it("asks the database one statement for each record it reads, and two for a page", async () => {
    const { ask, made, ada } = await staffed(await BACKENDS[1]!.repositories());

    // A full page, and the worst one there is: two hundred members, no two of
    // one team, so that the team of each is a read of its own. All but the
    // first are shown around by her.
    await Array.from({ length: 197 }, (_, at) => at).reduce(async (before, at) => {
      await before;

      const team = await made("/teams", { name: `Team ${at}` });

      await made("/members", { name: `Member ${at}`, teamId: team.id, mentorId: ada.id });
    }, Promise.resolve());
    statements.length = 0;

    const widest = `{ members(limit: 200) { items { id name teamId mentorId badgeCode deskNumber team { id name } } total next } }`;
    const started = performance.now();
    const wide = await queried(ask, widest);
    const took = performance.now() - started;
    const items = (wide.data as Readonly<{ members: Readonly<{ items: readonly unknown[] }> }>)
      .members.items;

    expect(wide.errors).toBeUndefined();
    expect(items).toHaveLength(200);
    // 201 handlers asked, which is as many as one request may ask: the page,
    // which is its records and how many there are in all, and 198 teams, each
    // read once though three members point at the first.
    expect(statements).toHaveLength(2 + 198);
    console.log(
      `GraphQL, largest that passes: 201 reads counted, ${statements.length} statements, ${statements.filter((text) => /limit/i.test(text)).length} of them a page, ${wide.text.length} bytes answered, ${took.toFixed(0)} ms`,
    );
    statements.length = 0;

    // A record that many point at is read once in a request: 199 members
    // point at the one who shows them around, and she at nobody.
    const shared = await queried(ask, `{ members(limit: 200) { items { mentor { name } } } }`);

    expect(shared.errors).toBeUndefined();
    expect(statements).toHaveLength(2 + 1);
  });

  it("refuses a document over a limit in a few milliseconds, checks the costliest it will run in a few more, and gives the costliest there is up in tens", async () => {
    const { ask, ada } = await staffed(memoryLinked());
    type Timed = Readonly<{ status: number; said: string | undefined; took: number }>;

    const timed = async (query: string): Promise<Timed> => {
      // Once to warm what is compiled as it is first used, and then for the time.
      await queried(ask, query);

      const started = performance.now();
      const answer = await queried(ask, query);

      return {
        status: answer.status,
        said: answer.errors?.[0]?.message,
        took: performance.now() - started,
      };
    };
    const filled = (open: string, unit: string, close: string): string =>
      `${open}${unit.repeat(Math.floor((MAX_DOCUMENT - open.length - close.length) / unit.length))}${close}`;
    const member = `{ member(id: "${String(ada.id)}") { `;
    const refused = {
      // As long as a document may be, and over a limit in each of the ways there are.
      "too many fields": await timed(filled(`{ teams(limit: 200) { items { `, "id ", "} } }")),
      "too deep": await timed(
        `{ members { items ${"{ mentor ".repeat(700)}{ id }${" }".repeat(700)} } }`,
      ),
      "fragments unfolding": await timed(
        `{ ...F0 } ${Array.from({ length: 24 }, (_, at) => `fragment F${at} on Query { ...F${at + 1} ...F${at + 1} }`).join(" ")} fragment F24 on Query { teams { total } }`,
      ),
      // Fragments asked for again at every level of something nested: the
      // document a review sent, which took a second where each level was
      // counted from nothing, and the shapes near it.
      ...(await SHAPES.reduce<Promise<Readonly<Record<string, Timed>>>>(
        async (before, [name, document]) => ({ ...(await before), [name]: await timed(document) }),
        Promise.resolve({}),
      )),
      "does not fit the schema": await timed(filled(member, "nothing ", "} }")),
      // Under every limit of ours, and more than the library will compare with
      // itself: it gives the check up, which is a document that does not fit.
      "one field, as often as fits": await timed(filled(member, "id ", "} }")),
    };
    const run = {
      // And the documents that pass every limit and take the longest to check:
      // one field said again and again, fragments spread beside each other, and
      // as many records by their keys as a document has room for.
      "one field, six hundred times": await timed(`${member}${"id ".repeat(600)}} }`),
      "a hundred fragments": await timed(
        `${member}${Array.from({ length: 100 }, (_, at) => `...F${at}`).join(" ")} } } ${Array.from({ length: 100 }, (_, at) => `fragment F${at} on Member { id name mentor { id } }`).join(" ")}`,
      ),
      "120 records by key": await timed(
        `{ ${Array.from({ length: 120 }, (_, at) => `m${at}: member(id: "${String(ada.id)}") { id }`).join(" ")} }`,
      ),
    };

    // And what is under every limit of ours and costs the check the most
    // that was found: one name nested in itself, as often as fits. The library
    // compares the fields of one name with each other, and for each pair what
    // is inside them, until its own budget of comparisons is spent. Then it
    // gives the check up, which is a document that does not fit. It is the
    // costliest thing a request can have done here, and it is done before any
    // handler asks who is calling.
    const within = (depth: number): string => `${"a{".repeat(depth)}a${"}".repeat(depth)}`;
    const given = {
      "one name nested four deep, as often as fits": await timed(filled("{", within(4), "}")),
      "the same eight deep": await timed(filled("{", within(8), "}")),
      "the same in a fragment nothing spreads": await timed(
        filled(`{team(id:"x"){id}}fragment F on Query{`, within(4), "}"),
      ),
    };

    console.log(
      `GraphQL, time to give up the costliest to check (ms): ${Object.entries(given)
        .map(([name, { took }]) => `${name} ${took.toFixed(1)}`)
        .join(", ")}`,
    );
    // Not over a limit of ours: each got as far as the check, and was
    // refused there.
    expect(Object.values(given).map(({ status, said }) => [status, said])).toEqual(
      Object.values(given).map(() => [422, "query: Does not fit the schema"]),
    );
    console.log(
      `GraphQL, time to refuse (ms): ${Object.entries(refused)
        .map(([name, { took }]) => `${name} ${took.toFixed(1)}`)
        .join(", ")}`,
    );
    console.log(
      `GraphQL, time to answer the costliest to check (ms): ${Object.entries(run)
        .map(([name, { took }]) => `${name} ${took.toFixed(1)}`)
        .join(", ")}`,
    );
    expect(Object.values(refused).map(({ status }) => status)).toEqual(
      Object.values(refused).map(() => 422),
    );
    expect(Object.values(refused)).toHaveLength(5 + SHAPES.length);
    expect(Object.values(run).map(({ status }) => status)).toEqual([200, 200, 200]);
    // Generous, for a machine that is doing something else: what is held is
    // that none of them is the seconds a document without limits can take.
    [...Object.values(refused), ...Object.values(run), ...Object.values(given)].forEach(
      ({ took }) => {
        expect(took).toBeLessThan(1_000);
      },
    );
  });
});
