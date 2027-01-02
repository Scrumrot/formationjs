import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { UniqueRequest } from "../../golden-rust/spec/unique-requests";
import { UNIQUE_REQUESTS } from "../../golden-rust/spec/unique-requests";
import {
  createApp as createExpressApp,
  memoryRepositories as memoryForExpress,
} from "../unique/express/src/app";
import { appRoutes, memoryRepositories as memoryForFastify } from "../unique/fastify/src/app";
import {
  createApp,
  memoryRepositories,
  openApi,
  postgresRepositories,
  uniques,
} from "../unique/hono/src/app";
import type { Audit, Identify, Repositories } from "../unique/hono/src/app";
import { createCourseClient, createPostgresCourseRepository } from "../unique/hono/src/courses";
import type { Ask } from "./serving";
import { listening, registered } from "./serving";

// Unique constraints (`unique/`, made by `formation sync`): a field whose value
// no two records share, alone or beside others (`x-formation-unique`). A value
// that is taken is the request's fault at that field, a 422 as a reference to
// nothing is, and never a 500 from the table.
//
// One story is sent to five services (`UNIQUE_REQUESTS`): the three frameworks in
// memory, and the one on Hono over Postgres besides. The two repositories are
// two programs that keep one rule, and where they part an app's tests pass on
// writes its database refuses.

/** Whoever the header names is known, and holds no role. */
const identify: Identify = async (header) => {
  const subject = header("authorization");

  return subject === undefined ? { kind: "anonymous" } : { kind: "identified", subject, roles: [] };
};

const MIGRATION = new URL("../unique/hono/migrations/0001_create_tables.sql", import.meta.url);

/** A database with the tables the migration makes, and nothing in them. */
const database = async (): Promise<PGlite> => {
  const client = new PGlite();

  await client.exec(await readFile(MIGRATION, "utf8"));

  return client;
};

const quiet: Audit = () => undefined;

const INFO = { title: "Unique", version: "1.0.0" };

const onHono = (repositories: Repositories): Ask => {
  const app = createApp(repositories, INFO, identify, quiet);

  return async (path, init) => app.request(path, init);
};

const SERVICES: readonly (readonly [name: string, start: () => Promise<Ask>])[] = [
  ["Hono in memory", async () => onHono(memoryRepositories())],
  ["Hono over Postgres", async () => onHono(postgresRepositories(await database()))],
  [
    "Express in memory",
    () => listening(createExpressApp(memoryForExpress(), INFO, identify, quiet)),
  ],
  [
    "Fastify in memory",
    () =>
      registered("", async (app) => {
        await app.register(appRoutes(memoryForFastify(), INFO, identify, quiet));
      }),
  ],
];

type Answer = Readonly<{ status: number; body: unknown }>;

const sent = async (
  ask: Ask,
  as: string,
  method: string,
  path: string,
  body?: unknown,
  ifMatch?: string,
): Promise<Answer> => {
  const answer = await ask(path, {
    method,
    headers: {
      authorization: as,
      ...(ifMatch === undefined ? {} : { "if-match": ifMatch }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await answer.text();

  return { status: answer.status, body: text === "" ? undefined : (JSON.parse(text) as unknown) };
};

type Keys = Readonly<Record<string, string>>;

/** A request with the keys the steps before it were given in the place of their names. */
const withKeys = (request: UniqueRequest, keys: Keys): UniqueRequest =>
  JSON.parse(
    JSON.stringify(request).replace(/<(\w+)>/g, (name, key: string) => keys[key] ?? name),
  ) as UniqueRequest;

const memberOf = (body: unknown, name: string): unknown =>
  typeof body === "object" && body !== null
    ? (body as Readonly<Record<string, unknown>>)[name]
    : undefined;

/** The whole story, one request after another: each step's words, what was due and what came. */
const told = async (
  ask: Ask,
): Promise<readonly Readonly<{ said: string; due: unknown; came: unknown }>[]> =>
  (
    await UNIQUE_REQUESTS.reduce(
      async (before, stated) => {
        const { keys, steps } = await before;
        const request = withKeys(stated, keys);
        const { status, body } = await sent(
          ask,
          request.as,
          request.method,
          request.path,
          request.body,
          request.ifMatch,
        );
        const holds = request.holds ?? {};

        return {
          keys:
            request.keeps === undefined
              ? keys
              : { ...keys, [request.keeps]: String(memberOf(body, "id")) },
          steps: [
            ...steps,
            {
              said: request.said,
              due: { status: request.due, refusal: request.answered, holds },
              came: {
                status,
                refusal: request.answered === undefined ? undefined : body,
                holds: Object.fromEntries(
                  Object.keys(holds).map((name) => [name, memberOf(body, name)]),
                ),
              },
            },
          ],
        };
      },
      Promise.resolve<
        Readonly<{
          keys: Keys;
          steps: readonly Readonly<{ said: string; due: unknown; came: unknown }>[];
        }>
      >({ keys: {}, steps: [] }),
    )
  ).steps;

const ALONE = "Is already taken: send another value";

const TAKEN = { error: "invalid", issues: [{ path: "title", message: ALONE }] };

describe("a value no two records share", () => {
  it.each(SERVICES)("is held by every write, on %s", async (_name, start) => {
    const steps = await told(await start());

    expect(steps.length).toBeGreaterThan(50);
    expect(steps.map(({ said, came }) => ({ said, came }))).toEqual(
      steps.map(({ said, due }) => ({ said, came: due })),
    );
  });

  it.each(SERVICES)("is stored once of many creates at one moment, on %s", async (_name, start) => {
    const ask = await start();
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => sent(ask, "ada", "POST", "/courses", { title: "Maths" })),
    );

    expect(answers.map(({ status }) => status).sort()).toEqual([201, ...Array(7).fill(422)]);

    const list = await sent(ask, "ada", "GET", "/courses");

    expect(memberOf(list.body, "total")).toBe(1);
  });

  it("is published, with every field each constraint is on", () => {
    expect(uniques).toEqual([
      { resource: "courses", field: "title", on: ["title"] },
      { resource: "courses", field: "code", on: ["code"] },
      { resource: "sections", field: "name", on: ["courseId", "name"] },
      { resource: "sections", field: "startsAt", on: ["room", "startsAt"] },
      { resource: "lockers", field: "label", on: ["label"] },
      { resource: "folders", field: "name", on: ["owner", "name"] },
      { resource: "papers", field: "label", on: ["folderId", "label"] },
      { resource: "posters", field: "title", on: ["clubId", "title"] },
    ]);
  });
});

describe("a taken value, by the other ways in", () => {
  const STORES: readonly (readonly [name: string, start: () => Promise<Repositories>])[] = [
    ["in memory", async () => memoryRepositories()],
    ["over Postgres", async () => postgresRepositories(await database())],
  ];

  const asked = async (ask: Ask, query: string, variables: unknown): Promise<unknown> =>
    (await sent(ask, "ada", "POST", "/graphql", { query, variables })).body;

  it.each(STORES)("is a GraphQL mutation's error, with the field, %s", async (_name, start) => {
    const ask = onHono(await start());
    const create = "mutation ($input: CourseInput!) { createCourse(input: $input) { id title } }";
    const first = await asked(ask, create, { input: { title: "Maths" } });

    expect(first).toMatchObject({ data: { createCourse: { title: "Maths" } } });

    const second = await asked(ask, create, { input: { title: "Maths" } });

    expect(second).toMatchObject({
      data: { createCourse: null },
      errors: [
        {
          message: "Not written: what was sent is not what this takes.",
          path: ["createCourse"],
          extensions: TAKEN,
        },
      ],
    });
    expect(memberOf((await sent(ask, "ada", "GET", "/courses")).body, "total")).toBe(1);
  });

  it.each(STORES)("is a tool's error, with the field, %s", async (_name, start) => {
    const ask = onHono(await start());
    const called = async (): Promise<unknown> =>
      memberOf(
        (
          await sent(ask, "ada", "POST", "/mcp", {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "courses_create", arguments: { title: "Maths" } },
          })
        ).body,
        "result",
      );

    expect(await called()).toMatchObject({ structuredContent: { title: "Maths" } });
    expect(await called()).toEqual({
      content: [{ type: "text", text: JSON.stringify(TAKEN) }],
      structuredContent: TAKEN,
      isError: true,
    });
  });

  it("is what the client calls invalid, with the field", async () => {
    const ask = onHono(memoryRepositories());
    const client = createCourseClient({
      url: "/courses",
      fetch: ask,
      headers: { authorization: "ada" },
    });

    expect(await client.create({ title: "Maths", status: "draft" })).toMatchObject({
      kind: "created",
    });
    expect(await client.create({ title: "Maths", status: "draft" })).toEqual({
      kind: "invalid",
      issues: TAKEN.issues,
    });
  });
});

describe("the file a create of such a resource does not take", () => {
  it.each(SERVICES)("is a 415 and stores nothing, on %s", async (_name, start) => {
    const ask = await start();
    const answer = await ask("/courses", {
      method: "POST",
      headers: { authorization: "ada", "content-type": "text/csv" },
      body: "title\r\nMaths\r\nMaths\r\n",
    });

    expect(answer.status).toBe(415);
    expect(memberOf((await sent(ask, "ada", "GET", "/courses")).body, "total")).toBe(0);
  });

  it("is in no description of a create, and the list is still a file", () => {
    const { paths } = JSON.parse(JSON.stringify(openApi(INFO))) as Readonly<{
      paths: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    }>;
    const { get, post } = paths["/courses"] ?? {};

    expect(Object.keys(memberOf(memberOf(post, "requestBody"), "content") as object)).toEqual([
      "application/json",
    ]);
    expect(JSON.stringify(post)).not.toContain("file");
    expect(JSON.stringify(get)).toContain("text/csv");
  });
});

describe("what Postgres refuses for a reason of its own", () => {
  const state: { client?: PGlite } = {};

  beforeAll(async () => {
    state.client = await database();
  });

  // The code is the same, and the index is one an owner added by hand.
  it("is thrown on, and not laid at a field the schema calls unique", async () => {
    const client = state.client as PGlite;
    const courses = createPostgresCourseRepository(client);

    await client.exec(`create unique index "by_hand" on "courses" (lower("title"))`);

    expect(await courses.create({ title: "Maths", status: "draft" })).toMatchObject({
      kind: "created",
    });
    await expect(courses.create({ title: "MATHS", status: "draft" })).rejects.toMatchObject({
      code: "23505",
      constraint: "by_hand",
    });
  });
});

describe("what Postgres says of a write, read by a repository", () => {
  const FIRST = { title: "Maths", status: "draft" } as const;
  const ROW = { id: "1", title: "Maths", code: null, status: "draft", created_at: "", xmin: "1" };

  /** A client whose writes throw what is given, one after another, and then store. */
  const throwing = (...thrown: readonly unknown[]) => {
    const left = [...thrown];
    const writes: string[] = [];

    return {
      writes,
      client: {
        query: async (text: string) => {
          if (/^(insert|update)/.test(text)) {
            writes.push(text);

            if (left.length > 0) throw left.shift();
          }

          return { rows: [ROW] };
        },
      },
    };
  };
  const taken = (table?: string) => ({
    code: "23505",
    constraint: "courses_title_key",
    ...(table === undefined ? {} : { table }),
  });
  const deadlock = { code: "40P01" };

  it("is a value that is taken where the table is this one, or none is named", async () => {
    const answers = await Promise.all(
      [taken("courses"), taken()].map((thrown) =>
        createPostgresCourseRepository(throwing(thrown).client).create(FIRST),
      ),
    );

    expect(answers).toEqual([
      { kind: "taken", field: "title" },
      { kind: "taken", field: "title" },
    ]);
  });

  it("is thrown on where another table has a constraint of the same name", async () => {
    await expect(
      createPostgresCourseRepository(throwing(taken("archived")).client).create(FIRST),
    ).rejects.toEqual(taken("archived"));
  });

  it("is a race that was lost where the database ended the write, and is made again", async () => {
    const creating = throwing(deadlock);
    const revising = throwing(deadlock, taken("courses"));
    const asked: string[] = [];

    expect(await createPostgresCourseRepository(creating.client).create(FIRST)).toMatchObject({
      kind: "created",
    });
    expect(creating.writes).toHaveLength(2);
    expect(
      await createPostgresCourseRepository(revising.client).revise("1", async ({ title }) => {
        asked.push(title);

        return { kind: "write", input: FIRST };
      }),
    ).toEqual({ kind: "taken", field: "title" });
    // Asked of the record again, as of one that was written over.
    expect(asked).toEqual(["Maths", "Maths"]);
  });

  it("gives up after five, as a write that is always overtaken does", async () => {
    const always = Array.from({ length: 9 }, () => deadlock);
    const creating = throwing(...always);
    const revising = throwing(...always);

    expect(
      await createPostgresCourseRepository(revising.client).revise("1", async () => ({
        kind: "write",
        input: FIRST,
      })),
    ).toEqual({ kind: "contended" });
    expect(revising.writes).toHaveLength(5);
    // A create has no such answer: there is no record somebody else wrote to.
    await expect(createPostgresCourseRepository(creating.client).create(FIRST)).rejects.toEqual(
      deadlock,
    );
    expect(creating.writes).toHaveLength(5);
  });
});

const SERVER_URL = process.env["GOLDEN_DATABASE_URL"];
const SCHEMA = "golden_unique";

// Writes under way at once, which a database in this process never has: it has
// one connection, so there every write finds the one before it stored. Here a
// write waits inside the constraint for another's end, and the error it is then
// given is read through the driver a created project runs on. CI names a server.
describe.skipIf(SERVER_URL === undefined || SERVER_URL === "")(
  "a value no two records share, in a Postgres server",
  () => {
    const pool = new Pool({
      ...(SERVER_URL === undefined ? {} : { connectionString: SERVER_URL }),
      options: `-c search_path=${SCHEMA}`,
    });

    beforeEach(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`);
      await pool.query(await readFile(MIGRATION, "utf8"));
    });

    afterAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade`);
      await pool.end();
    });

    it("is held by every write", async () => {
      const steps = await told(onHono(postgresRepositories(pool)));

      expect(steps.length).toBeGreaterThan(50);
      expect(steps.map(({ said, came }) => ({ said, came }))).toEqual(
        steps.map(({ said, due }) => ({ said, came: due })),
      );
    });

    it("is stored once of many creates at one moment, and given to one of two records that ask for it", async () => {
      const ask = onHono(postgresRepositories(pool));
      const creates = await Promise.all(
        Array.from({ length: 8 }, () => sent(ask, "ada", "POST", "/courses", { title: "Maths" })),
      );
      const others = await Promise.all(
        ["Latin", "Greek"].map((title) => sent(ask, "ada", "POST", "/courses", { title })),
      );
      const both = await Promise.all(
        others.map(({ body }) =>
          sent(ask, "ada", "PATCH", `/courses/${String(memberOf(body, "id"))}`, {
            title: "Music",
          }),
        ),
      );
      const stored = await pool.query<{ title: string }>(
        "select title from courses order by title",
      );

      expect(creates.map(({ status }) => status).sort()).toEqual([201, ...Array(7).fill(422)]);
      expect(creates.filter(({ status }) => status === 422).map(({ body }) => body)).toEqual(
        Array(7).fill(TAKEN),
      );
      expect(both.map(({ status }) => status).sort()).toEqual([200, 422]);
      expect(stored.rows.filter(({ title }) => title === "Maths")).toHaveLength(1);
      expect(stored.rows.filter(({ title }) => title === "Music")).toHaveLength(1);
      expect(stored.rows).toHaveLength(3);
    });

    // Each waits inside the constraint for the other to end, so Postgres ends one
    // of the two after its `deadlock_timeout`, which is cut short here. That takes
    // both to have written their row before either looks the title up, a moment too
    // short to be met every time. So an index that takes its time stands before the
    // constraint, where Postgres fills them in the order they were made.
    it("answers two who swap their values at one moment, and neither with a fault", async () => {
      const swapping = new Pool({
        ...(SERVER_URL === undefined ? {} : { connectionString: SERVER_URL }),
        options: `-c search_path=${SCHEMA} -c deadlock_timeout=20ms`,
      });
      const ended: string[] = [];

      await pool.query(`
        create function slowly(held text) returns text immutable language plpgsql
          as $$ begin perform pg_sleep(0.05); return held; end $$;
        create index slow on courses (slowly(title));
        alter table courses drop constraint courses_title_key;
        alter table courses add constraint courses_title_key unique (title);
      `);

      const counting = {
        query: (text: string, values?: unknown[]) =>
          swapping.query(text, values).catch((thrown: unknown) => {
            ended.push(String(memberOf(thrown, "code")));

            throw thrown;
          }),
      };

      try {
        const ask = onHono(postgresRepositories(counting));
        const rounds = await Array.from({ length: 20 }).reduce<
          Promise<readonly (readonly number[])[]>
        >(async (before, _, at) => {
          const done = await before;
          const titles = [`Left ${at}`, `Right ${at}`];
          const made = await Promise.all(
            titles.map((title) => sent(ask, "ada", "POST", "/courses", { title })),
          );
          const both = await Promise.all(
            made.map(({ body }, which) =>
              sent(ask, "ada", "PATCH", `/courses/${String(memberOf(body, "id"))}`, {
                title: titles[1 - which],
              }),
            ),
          );

          return [...done, both.map(({ status }) => status)];
        }, Promise.resolve([]));

        expect(rounds).toHaveLength(20);
        // Or the rounds met nothing, and asked nothing.
        expect(ended.filter((code) => code === "40P01").length).toBeGreaterThan(10);
        expect(rounds.flat().filter((status) => status !== 422)).toEqual([]);
      } finally {
        await swapping.end();
      }
    }, 60_000);
  },
);
