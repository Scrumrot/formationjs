import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import {
  createApp as createFollowed,
  memoryRepositories as memoryFollowed,
} from "../followed/hono/src/app";
import {
  createApp as createLinked,
  memoryRepositories as memoryLinked,
  postgresRepositories as postgresLinked,
} from "../linked/src/app";
import type { Repositories as LinkedRepositories } from "../linked/src/app";
import {
  createApp as createExpressApp,
  memoryRepositories as memoryForExpress,
} from "../moved/express/src/app";
import { appRoutes, memoryRepositories as memoryForFastify } from "../moved/fastify/src/app";
import { createApp, memoryRepositories, postgresRepositories } from "../moved/hono/src/app";
import { MAX_KEY } from "../moved/hono/src/graphql/graph";
import type { AuditEntry, Caller, Identify, Repositories, SqlClient } from "../moved/hono/src/app";
import {
  createApp as createOpenApp,
  memoryRepositories as memoryForOpen,
} from "../moved/open/src/app";
import type { Ask } from "./serving";
import { hosted, listening, registered } from "./serving";

// What GraphQL writes (`"graphql": "graph"` under `server`): a mutation for
// each write a resource has, through the handler its route asks.
//
// Most of it is asked of `moved/`, which is one project made three times with
// nothing different but `api`. A claim is its owner's to change, and approving
// one asks a role besides; a permit is anybody's who holds a role, known by a
// code its client chooses; and each has a state with the moves it may make. So
// every rule a write is held to is there to be broken. It is asked over HTTP
// under all three frameworks, in memory and in Postgres.
//
// Every case asks what was stored, and asks the routes for it: an answer that
// says a record was written is not a record that was written.
//
// Each case names what it is there for. Each was seen to fail with that thing
// taken out of the generated module, and passes with it put back.

const INFO = { title: "Moved", version: "1.0.0" };
const JSON_TYPE = { "content-type": "application/json" } as const;

// Signed in, with no role: may write a claim, his own, and approve none.
const OWEN: Caller = { kind: "identified", subject: "owen", roles: [] };
// May approve, and may write a permit.
const ANNA: Caller = { kind: "identified", subject: "anna", roles: ["approver", "clerk"] };
// Holds every role.
const BOSS: Caller = {
  kind: "identified",
  subject: "boss",
  roles: ["approver", "clerk", "officer"],
};

const KNOWN: ReadonlyMap<string, Caller> = new Map([
  ["owen", OWEN],
  ["anna", ANNA],
  ["boss", BOSS],
]);

const identify: Identify = async (header) =>
  KNOWN.get(header("authorization") ?? "") ?? { kind: "anonymous" };

type Fields = Readonly<Record<string, unknown>>;

type Failure = Readonly<{
  message: string;
  path?: readonly (string | number)[];
  extensions: Fields;
}>;

type Answer = Readonly<{
  status: number;
  headers: Headers;
  data: Fields | null | undefined;
  errors: readonly Failure[] | undefined;
}>;

type Routed = Readonly<{ status: number; body: unknown; etag: string | null }>;

/** An app under test: its GraphQL, its routes to read back by, and what it put on record. */
type Began = Readonly<{
  graph: (
    as: string | undefined,
    query: string,
    variables?: Fields,
    headers?: Readonly<Record<string, string>>,
  ) => Promise<Answer>;
  route: (
    as: string | undefined,
    method: string,
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ) => Promise<Routed>;
  entries: AuditEntry[];
}>;

/** A way to ask an app, as the two ways a case asks it. */
const asking = (ask: Ask, entries: AuditEntry[]): Began => ({
  entries,
  graph: async (as, query, variables = {}, headers = JSON_TYPE) => {
    const answer = await ask("/graphql", {
      method: "POST",
      headers: { ...(as === undefined ? {} : { authorization: as }), ...headers },
      body: JSON.stringify({ query, variables }),
    });
    const text = await answer.text();
    const { data, errors } = (text.startsWith("{") ? JSON.parse(text) : {}) as Pick<
      Answer,
      "data" | "errors"
    >;

    return { status: answer.status, headers: answer.headers, data, errors };
  },
  route: async (as, method, path, body, headers = {}) => {
    const answer = await ask(path, {
      method,
      headers: {
        ...(as === undefined ? {} : { authorization: as }),
        ...(body === undefined ? {} : JSON_TYPE),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await answer.text();

    return {
      status: answer.status,
      body: text === "" ? undefined : (JSON.parse(text) as unknown),
      etag: answer.headers.get("etag"),
    };
  },
});

const database = new PGlite();

beforeAll(async () => {
  await ["moved/hono", "linked"].reduce<Promise<void>>(async (before, project) => {
    await before;
    await database.exec(
      await readFile(
        new URL(`../${project}/migrations/0001_create_tables.sql`, import.meta.url),
        "utf8",
      ),
    );
  }, Promise.resolve());
});

const emptied = async (): Promise<SqlClient> => {
  await database.exec(`truncate "claims", "permits"`);

  return database;
};

type Changed = (repositories: Repositories) => Repositories;

type World = Readonly<{ name: string; began: (changed?: Changed) => Promise<Began> }>;

const STORAGES: readonly Readonly<{ name: string; made: () => Promise<Repositories> }>[] = [
  { name: "in memory", made: async () => memoryRepositories() },
  { name: "in Postgres", made: async () => postgresRepositories(await emptied()) },
];

/** The three frameworks. Their repositories are one but for the module that names them. */
const BINDINGS: readonly Readonly<{
  name: string;
  served: (repositories: Repositories, entries: AuditEntry[]) => Promise<Ask>;
}>[] = [
  {
    name: "on Hono",
    served: async (repositories, entries) =>
      (await hosted(createApp(repositories, INFO, identify, (entry) => void entries.push(entry))))
        .ask,
  },
  {
    name: "on Express",
    served: (repositories, entries) =>
      listening(
        createExpressApp(
          repositories as unknown as ReturnType<typeof memoryForExpress>,
          INFO,
          identify,
          (entry) => void entries.push(entry),
        ),
      ),
  },
  {
    name: "on Fastify",
    served: (repositories, entries) =>
      registered("", async (app) => {
        await app.register(
          appRoutes(
            repositories as unknown as ReturnType<typeof memoryForFastify>,
            INFO,
            identify,
            (entry) => void entries.push(entry),
          ),
        );
      }),
  },
];

const WORLDS: readonly World[] = BINDINGS.flatMap((binding) =>
  STORAGES.map((storage) => ({
    name: `${binding.name}, ${storage.name}`,
    began: async (changed: Changed = (all) => all) => {
      const entries: AuditEntry[] = [];

      return asking(await binding.served(changed(await storage.made()), entries), entries);
    },
  })),
);

const NO_SUCH = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

const CREATE = `mutation ($input: ClaimInput!) {
  createClaim(input: $input) { id title amount status owner etag }
}`;
const REPLACE = `mutation ($id: ID!, $input: ClaimInput!, $ifMatch: String) {
  replaceClaim(id: $id, input: $input, ifMatch: $ifMatch) { id title amount status owner etag }
}`;
const REVISE = `mutation ($id: ID!, $input: ClaimChanges!, $ifMatch: String) {
  reviseClaim(id: $id, input: $input, ifMatch: $ifMatch) { id title amount status owner etag }
}`;
const DELETE = `mutation ($id: ID!, $ifMatch: String) { deleteClaim(id: $id, ifMatch: $ifMatch) }`;

/** A claim made through its route, as whoever is to own it. */
const claimed = async (
  { route, entries }: Began,
  as = "owen",
  fields: Fields = {},
): Promise<Readonly<{ id: string; at: string; etag: string; record: Fields }>> => {
  const made = await route(as, "POST", "/claims", {
    title: "Taxi",
    amount: 12,
    status: "draft",
    ...fields,
  });

  expect(made.status).toBe(201);

  const record = made.body as Fields;
  const id = String(record["id"]);

  // What was made to ask about is not what a case asks about.
  entries.length = 0;

  return { id, at: `/claims/${id}`, etag: made.etag ?? "", record };
};

/** What an entry says of the write, without what is the request's own. */
const said = (entries: readonly AuditEntry[]): readonly Fields[] =>
  entries.map(({ resource, operation, key, caller, status }) => ({
    resource,
    operation,
    ...(key === undefined ? {} : { key }),
    ...(caller === undefined ? {} : { by: caller.kind === "identified" ? caller.subject : "?" }),
    status,
  }));

describe.each(WORLDS)("a mutation $name", (world) => {
  it("creates a record, and answers it as it was stored", async () => {
    const app = await world.began();
    const { status, data, errors } = await app.graph("owen", CREATE, {
      input: { title: "Train", amount: 40, status: "draft" },
    });
    const made = data?.["createClaim"] as Fields;

    expect([status, errors]).toEqual([200, undefined]);
    // The key, the state it starts in and whose it is are the server's.
    expect(made).toMatchObject({ title: "Train", amount: 40, status: "draft", owner: "owen" });

    const held = await app.route("owen", "GET", `/claims/${String(made["id"])}`);
    const { etag, ...record } = made;

    expect(held.body).toEqual(record);
    // And the version it says it is, is the one its route says it is.
    expect(held.etag).toBe(etag);
  });

  it("replaces a whole record: a field left out is gone", async () => {
    const app = await world.began();
    const { id, at } = await claimed(app);
    const { data, errors } = await app.graph("owen", REPLACE, {
      id,
      input: { title: "Coach", status: "draft" },
    });

    expect(errors).toBeUndefined();
    expect(data?.["replaceClaim"]).toMatchObject({ id, title: "Coach", amount: null });

    const held = (await app.route("owen", "GET", at)).body as Fields;

    expect(held["title"]).toBe("Coach");
    expect(held["amount"] ?? null).toBeNull();
  });

  it("revises the fields it is sent, and keeps the rest", async () => {
    const app = await world.began();
    const { id, at, record } = await claimed(app);
    const { data, errors } = await app.graph("owen", REVISE, { id, input: { title: "Coach" } });

    expect(errors).toBeUndefined();
    expect(data?.["reviseClaim"]).toMatchObject({ title: "Coach", amount: 12 });
    expect((await app.route("owen", "GET", at)).body).toEqual({ ...record, title: "Coach" });
  });

  it("deletes a record and answers true, and null for one that is not there", async () => {
    const app = await world.began();
    const { id, at } = await claimed(app);
    const other = await claimed(app);

    expect(await app.graph("owen", DELETE, { id })).toMatchObject({
      status: 200,
      data: { deleteClaim: true },
      errors: undefined,
    });
    expect((await app.route("owen", "GET", at)).status).toBe(404);
    // It took the one it was asked for and no other.
    expect((await app.route("owen", "GET", other.at)).body).toEqual(other.record);
    expect(await app.graph("owen", DELETE, { id })).toMatchObject({
      data: { deleteClaim: null },
      errors: undefined,
    });
    expect(await app.graph("owen", REVISE, { id: NO_SUCH, input: { title: "x" } })).toMatchObject({
      data: { reviseClaim: null },
      errors: undefined,
    });
  });

  it("is held to what a body is held to: the route's own 422, issues and all, and nothing stored", async () => {
    const app = await world.began();
    const input = { title: "", amount: 100_001, status: "draft" };
    const routed = await app.route("owen", "POST", "/claims", input);
    const { status, data, errors } = await app.graph("owen", CREATE, { input });

    expect(routed.status).toBe(422);
    expect((routed.body as Readonly<{ issues: unknown[] }>).issues).toHaveLength(2);
    expect(status).toBe(200);
    expect(data).toEqual({ createClaim: null });
    expect(errors?.map((one) => [one.path, one.extensions])).toEqual([
      [["createClaim"], routed.body],
    ]);
    // Not the library's words, nor any of what was sent.
    expect(errors?.[0]?.message).toBe("Not written: what was sent is not what this takes.");
    expect((await app.route("owen", "GET", "/claims")).body).toMatchObject({ total: 0 });
  });

  it("tells nobody to sign in, and a caller without the role that it is not open to them, and stores nothing", async () => {
    const app = await world.began();
    const nobody = await app.graph(undefined, CREATE, {
      input: { title: "Train", status: "draft" },
    });

    expect(nobody.status).toBe(200);
    expect(nobody.data).toEqual({ createClaim: null });
    expect(nobody.errors?.map((one) => one.extensions)).toEqual([{ error: "unauthenticated" }]);
    // What to come back with, as the route says it.
    expect(nobody.headers.get("www-authenticate")).toBe("Bearer");
    expect((await app.route("owen", "GET", "/claims")).body).toMatchObject({ total: 0 });

    const permit = `mutation { createPermit(input: { code: "AB-123", holder: "Ada" }) { code } }`;
    const unheld = await app.graph("owen", permit);

    expect(unheld.data).toEqual({ createPermit: null });
    expect(unheld.errors?.map((one) => one.extensions)).toEqual([{ error: "forbidden" }]);
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({ total: 0 });
    // The same write by whoever holds the role.
    expect((await app.graph("anna", permit)).data).toEqual({ createPermit: { code: "AB-123" } });
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({ total: 1 });
  });

  it("does not change a record that is another's, by any of the ways one is changed", async () => {
    const app = await world.began();
    const { id, at, record } = await claimed(app);
    const answers = [
      await app.graph("anna", REPLACE, { id, input: { title: "Hers", status: "draft" } }),
      await app.graph("anna", REVISE, { id, input: { title: "Hers" } }),
    ];

    expect(answers.map((one) => one.errors?.map((error) => error.extensions))).toEqual([
      [{ error: "forbidden" }],
      [{ error: "forbidden" }],
    ]);
    expect((await app.route("owen", "GET", at)).body).toEqual(record);
  });

  it("writes only over the version it names, and says the record has changed", async () => {
    const app = await world.began();
    const { id, at } = await claimed(app);
    const read = await app.graph("owen", `query ($id: ID!) { claim(id: $id) { etag } }`, { id });
    const etag = (read.data?.["claim"] as Fields)["etag"];

    // Somebody else's write, between the read and this one.
    expect((await app.route("owen", "PATCH", at, { title: "Coach" })).status).toBe(200);

    const before = await app.route("owen", "GET", at);
    const stale = [
      await app.graph("owen", REVISE, { id, input: { title: "Late" }, ifMatch: etag }),
      await app.graph("owen", REPLACE, {
        id,
        input: { title: "Late", status: "draft" },
        ifMatch: etag,
      }),
      await app.graph("owen", DELETE, { id, ifMatch: etag }),
    ];

    expect(stale.map((one) => one.errors?.map((error) => error.extensions))).toEqual([
      [{ error: "changed" }],
      [{ error: "changed" }],
      [{ error: "changed" }],
    ]);
    expect(await app.route("owen", "GET", at)).toEqual(before);

    // The version it is now, as the route says it, and then as a mutation answered it.
    const first = await app.graph("owen", REVISE, {
      id,
      input: { title: "In time" },
      ifMatch: before.etag,
    });
    const next = (first.data?.["reviseClaim"] as Fields)["etag"];

    expect(first.errors).toBeUndefined();
    expect((await app.graph("owen", DELETE, { id, ifMatch: next })).data).toEqual({
      deleteClaim: true,
    });
    expect((await app.route("owen", "GET", at)).status).toBe(404);
  });

  it("makes only the moves a state may make, and only for whoever may make them", async () => {
    const app = await world.began();
    const { id, at, record } = await claimed(app);
    const move = (as: string, status: string): Promise<Answer> =>
      app.graph(
        as,
        `mutation ($id: ID!) { reviseClaim(id: $id, input: { status: ${status} }) { status } }`,
        { id },
      );
    const extensions = async (answer: Promise<Answer>): Promise<unknown> =>
      (await answer).errors?.map((one) => one.extensions);

    expect(await extensions(move("owen", "approved"))).toEqual([
      { error: "not_a_move", field: "status", from: "draft", moves: ["submitted"] },
    ]);
    expect((await app.route("owen", "GET", at)).body).toEqual(record);
    expect((await move("owen", "submitted")).data).toEqual({
      reviseClaim: { status: "submitted" },
    });
    // His to change, and this move asks a role he does not hold.
    expect(await extensions(move("owen", "approved"))).toEqual([{ error: "forbidden" }]);
    expect((await app.route("owen", "GET", at)).body).toEqual({ ...record, status: "submitted" });
    // Nor does a record start anywhere but where one starts.
    expect(
      await extensions(app.graph("boss", CREATE, { input: { title: "x", status: "approved" } })),
    ).toEqual([
      {
        error: "invalid",
        issues: [{ path: "status", message: 'A new record starts as "draft"' }],
      },
    ]);
    expect((await app.route("owen", "GET", "/claims")).body).toMatchObject({ total: 1 });
  });

  it("writes the record its id names, whatever key the input holds", async () => {
    const app = await world.began();
    const permits = ["AB-123", "CD-456"].map((code) => ({
      code,
      holder: "Ada",
      state: "requested",
    }));

    await permits.reduce<Promise<void>>(async (before, permit) => {
      await before;
      expect((await app.route("anna", "POST", "/permits", permit)).status).toBe(201);
    }, Promise.resolve());

    const replaced = await app.graph(
      "anna",
      `mutation { replacePermit(id: "AB-123", input: { code: "CD-456", holder: "Eve" }) { code holder } }`,
    );

    expect(replaced.data).toEqual({ replacePermit: { code: "AB-123", holder: "Eve" } });
    expect((await app.route(undefined, "GET", "/permits/AB-123")).body).toMatchObject({
      holder: "Eve",
    });
    expect((await app.route(undefined, "GET", "/permits/CD-456")).body).toEqual(permits[1]);
  });

  it("makes the writes of one request one after another, in the order they are written", async () => {
    const running = { now: 0, most: 0 };
    const order: string[] = [];
    // Each write is made to take its time, the first the longest: begun
    // together they would overlap, and end the other way round.
    const slowed =
      <Given extends readonly unknown[], Answered>(
        name: string,
        wait: number,
        write: (...given: Given) => Promise<Answered>,
      ) =>
      async (...given: Given): Promise<Answered> => {
        running.now += 1;
        running.most = Math.max(running.most, running.now);
        await new Promise((resolve) => setTimeout(resolve, wait));

        const answered = await write(...given);

        running.now -= 1;
        order.push(name);

        return answered;
      };
    const app = await world.began((all) => ({
      ...all,
      permits: {
        ...all.permits,
        create: slowed("create", 40, all.permits.create),
        revise: slowed("revise", 20, all.permits.revise) as typeof all.permits.revise,
        remove: slowed("remove", 0, all.permits.remove) as typeof all.permits.remove,
      },
    }));
    const { data, errors } = await app.graph(
      "boss",
      `mutation {
        createPermit(input: { code: "AB-123", holder: "Ada" }) { state }
        revisePermit(id: "AB-123", input: { state: granted }) { state }
        gone: deletePermit(id: "AB-123")
        createPermit2: createPermit(input: { code: "CD-456", holder: "Eve" }) { code }
      }`,
    );

    expect(errors).toBeUndefined();
    // Each found what the one before it left.
    expect(data).toEqual({
      createPermit: { state: "requested" },
      revisePermit: { state: "granted" },
      gone: true,
      createPermit2: { code: "CD-456" },
    });
    expect(order).toEqual(["create", "revise", "remove", "create"]);
    expect(running.most).toBe(1);
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({ total: 1 });
  });

  it("is not atomic: a write that is refused leaves the ones before it and after it made", async () => {
    const app = await world.began();
    const { status, data, errors } = await app.graph(
      "boss",
      `mutation {
        a: createPermit(input: { code: "AB-123", holder: "Ada" }) { code }
        b: createPermit(input: { code: "nothing", holder: "Eve" }) { code }
        c: createPermit(input: { code: "CD-456", holder: "Cy" }) { code }
      }`,
    );

    expect(status).toBe(200);
    expect(data).toEqual({ a: { code: "AB-123" }, b: null, c: { code: "CD-456" } });
    expect(errors?.map((one) => one.path)).toEqual([["b"]]);
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({ total: 2 });
  });

  it("makes no write after one that failed, answers as a failed route does, and says so on record", async () => {
    const asked: string[] = [];
    const app = await world.began((all) => ({
      ...all,
      permits: {
        ...all.permits,
        create: async (input) => {
          asked.push(input.code);

          if (input.code === "CD-456") throw new Error("the disk is full of secrets");

          return all.permits.create(input);
        },
      },
    }));
    const { status, data, errors } = await app.graph(
      "boss",
      `mutation {
        a: createPermit(input: { code: "AB-123", holder: "Ada" }) { code }
        b: createPermit(input: { code: "CD-456", holder: "Eve" }) { code }
        c: createPermit(input: { code: "EF-789", holder: "Cy" }) { code }
        revisePermit(id: "AB-123", input: { holder: "Late" }) { code }
      }`,
    );

    expect([status, data, errors]).toEqual([500, undefined, undefined]);
    expect(asked).toEqual(["AB-123", "CD-456"]);
    // The first stands, and nothing after the failure was made.
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({
      total: 1,
      items: [{ code: "AB-123", holder: "Ada" }],
    });
    expect(said(app.entries).map((entry) => [entry["operation"], entry["key"], entry["status"]]))
      // The key of a create that made nothing is not said.
      .toEqual([
        ["create", "AB-123", 201],
        ["create", undefined, 500],
        ["create", undefined, 500],
        ["revise", "AB-123", 500],
      ]);
  });

  it("makes ten writes for one request, and refuses eleven before any is made", async () => {
    const app = await world.began();
    const writes = (many: number): string =>
      `mutation { ${Array.from({ length: many }, (_, at) => `w${at}: createPermit(input: { code: "AB-${100 + at}", holder: "Ada" }) { code }`).join(" ")} }`;
    const over = await app.graph("boss", writes(11));

    expect(over.status).toBe(422);
    expect(over.data).toBeUndefined();
    expect(over.errors?.map((one) => one.extensions)).toEqual([
      {
        error: "invalid",
        issues: [
          {
            path: "query",
            message: "Asks for more than 10 writes, which are made one after another",
          },
        ],
      },
    ]);
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({ total: 0 });
    // Refused whole, and on record as what it asked for: one thing, by whoever asked.
    expect(said(app.entries)).toEqual([
      { resource: "permits", operation: "create", by: "boss", status: 422 },
    ]);
    expect((await app.graph("boss", writes(10))).errors).toBeUndefined();
    expect((await app.route(undefined, "GET", "/permits")).body).toMatchObject({ total: 10 });
  });

  it("is on record once for each write, as its route puts it there, all under the one request", async () => {
    const app = await world.began();
    const { id } = await claimed(app);

    await app.graph(
      "owen",
      `mutation ($id: ID!) {
        reviseClaim(id: $id, input: { title: "Coach" }) { id title etag }
        createPermit(input: { code: "AB-123", holder: "Ada" }) { code }
        replaceClaim(id: $id, input: { title: "", status: draft }) { id }
        deleteClaim(id: $id)
        again: deleteClaim(id: $id)
      }`,
      { id },
    );

    expect(said(app.entries)).toEqual([
      { resource: "claims", operation: "revise", key: id, by: "owen", status: 200 },
      { resource: "permits", operation: "create", by: "owen", status: 403 },
      { resource: "claims", operation: "update", key: id, by: "owen", status: 422 },
      { resource: "claims", operation: "remove", key: id, by: "owen", status: 204 },
      { resource: "claims", operation: "remove", key: id, by: "owen", status: 404 },
    ]);
    expect(new Set(app.entries.map((entry) => entry.request)).size).toBe(1);

    // And what only reads is on record nowhere, in a project that keeps its writes.
    app.entries.length = 0;
    await app.graph("owen", `{ claims { total } }`);
    expect(app.entries).toEqual([]);
  });

  it("is not made for a body that is not said to be JSON, which another site can have a browser send", async () => {
    const app = await world.began();
    const sent = await app.graph(
      "owen",
      CREATE,
      { input: { title: "Forged", status: "draft" } },
      { "content-type": "text/plain" },
    );

    expect(sent.status).toBe(415);
    expect((await app.route("owen", "GET", "/claims")).body).toMatchObject({ total: 0 });
  });

  it("reads no more of a version than one could be, and writes nothing for one that long", async () => {
    const app = await world.began();
    const { id, at, etag, record } = await claimed(app);
    const began = performance.now();
    // The right one, with room after it: a run of blanks this long takes the
    // handler's own reading of a header five seconds.
    const { errors } = await app.graph("owen", REVISE, {
      id,
      input: { title: "Late" },
      ifMatch: `${etag}${" ".repeat(90_000)}x`,
    });

    expect(performance.now() - began).toBeLessThan(1_000);
    expect(errors?.map((one) => one.extensions)).toEqual([{ error: "changed" }]);
    // Nor is what is cut off taken for one that ended there.
    expect(
      (
        await app.graph("owen", REVISE, {
          id,
          input: { title: "Late" },
          ifMatch: `${etag}${" ".repeat(2_000)}`,
        })
      ).errors?.map((one) => one.extensions),
    ).toEqual([{ error: "changed" }]);
    expect((await app.route("owen", "GET", at)).body).toEqual(record);
  });

  it("puts on record of one request that is refused no more than a key for each field it named, and a key is short", async () => {
    const app = await world.began();
    // One variable as the key of every field that takes one, and each character of
    // it six on record. Over ten writes, so refused whole, by nobody in particular.
    const fields = ["deleteClaim", "deletePermit"].flatMap((field) =>
      Array.from({ length: 4 }, (_, at) => `d${at}${field}: ${field}(id: $i)`),
    );
    const changes = ["reviseClaim", "revisePermit", "replaceClaim", "replacePermit"].map(
      (field) => `${field}(id: $i, input: {}) { id }`,
    );
    const { status } = await app.graph(
      undefined,
      `mutation ($i: ID!) { ${[...fields, ...changes].join(" ")} }`,
      { i: "\u0001".repeat(16_000) },
    );
    const written = JSON.stringify(app.entries);

    expect(status).toBe(422);
    // One for each handler it named, however often.
    expect(app.entries.map((entry) => entry.status)).toEqual([422, 422, 422, 422, 422, 422]);
    // What went over the wire was 96,000 bytes of key. At the length a key once
    // had, this was six times that on record.
    expect(written.length).toBeLessThan(40_000);
    expect(written.length).toBeLessThan(6 * 6 * (MAX_KEY + 1) + 2_000);
    app.entries.forEach((entry) => expect(entry.key).toHaveLength(MAX_KEY + 1));
  });
});

describe("a record that is not the caller's to read", () => {
  it("is null to whoever would change it, as one that is not there is, and is not changed", async () => {
    const entries: AuditEntry[] = [];
    const { ask } = await hosted(
      createFollowed(
        memoryFollowed(),
        { title: "Followed", version: "1.0.0" },
        async (header) => ({
          kind: "identified",
          subject: header("authorization") ?? "",
          roles: ["reader"],
        }),
        (entry) => void entries.push(entry as AuditEntry),
      ),
    );
    const app = asking(ask, entries);
    const made = await app.route("ada", "POST", "/threads", { subject: "Hers", members: ["ada"] });
    const { id } = made.body as Readonly<{ id: string }>;
    const change = (key: string): Promise<Answer> =>
      app.graph(
        "eve",
        `mutation ($id: ID!) { reviseThread(id: $id, input: { subject: "Mine" }) { id } deleteThread(id: $id) }`,
        { id: key },
      );
    const [hers, none] = [await change(id), await change(NO_SUCH)];

    expect(made.status).toBe(201);
    expect(hers.data).toEqual({ reviseThread: null, deleteThread: null });
    // Nothing tells one from the other: not an error, not a word.
    expect([hers.errors, hers.data]).toEqual([none.errors, none.data]);
    expect((await app.route("ada", "GET", `/threads/${id}`)).body).toEqual(made.body);
  });

  it("is held to what a body may be once its variables are written in, as the route's 413", async () => {
    // A request is held to its length as it was sent, and a document may name
    // one variable as often as it likes: each naming is the whole value again
    // by the time a handler has it. Three of forty thousand characters are
    // more than a body may be, in a request a third of that. Four thousand
    // fit in a document, and were hundreds of megabytes written out.
    const entries: AuditEntry[] = [];
    const { ask } = await hosted(
      createFollowed(
        memoryFollowed(),
        { title: "Followed", version: "1.0.0" },
        async (header) => ({
          kind: "identified",
          subject: header("authorization") ?? "",
          roles: ["reader"],
        }),
        (entry) => void entries.push(entry as AuditEntry),
      ),
    );
    const app = asking(ask, entries);
    const long = "m".repeat(40_000);
    const create = (members: string): string =>
      `mutation ($long: String!) { createThread(input: { subject: "Loud", members: [${members}] }) { id } }`;
    const routed = await app.route("ada", "POST", "/threads", {
      subject: "Loud",
      members: [long, long, long],
    });
    const byRoute = said(entries);

    entries.length = 0;

    const { status, data, errors } = await app.graph("ada", create("$long$long$long"), { long });
    const byGraph = said(entries);
    // Two namings are under it, and are judged as any input is: stored, with
    // the caller as the third member.
    const twice = await app.graph("ada", create("$long $long"), { long });

    expect(routed.status).toBe(413);
    expect(status).toBe(200);
    expect(data).toEqual({ createThread: null });
    expect(errors?.map((one) => [one.message, one.path, one.extensions])).toEqual([
      ["Not written: what was sent is more than this takes.", ["createThread"], routed.body],
    ]);
    // On record as the route's refusal is, and as nothing else.
    expect(byRoute).toEqual([{ resource: "threads", operation: "create", by: "ada", status: 413 }]);
    expect(byGraph).toEqual(byRoute);
    expect(twice.errors?.map((one) => one.extensions["error"])).not.toEqual(["too_large"]);
    expect(
      (
        (await app.route("ada", "GET", "/threads")).body as Readonly<{ items: Fields[] }>
      ).items.filter((thread) => (thread["members"] as readonly string[]).length > 3),
    ).toEqual([]);

    // And the writes of one request have one body's worth between them. Each of
    // these alone is under it, and the two together are over: the second is
    // refused as too large, and the third, which is small, is made.
    entries.length = 0;

    const thread = (name: string, members: string): string =>
      `${name}: createThread(input: { subject: "${name}", members: [${members}] }) { subject }`;
    const shared = await app.graph(
      "ada",
      `mutation ($long: String!) { ${thread("a", "$long $long")} ${thread("b", "$long $long")} ${thread("c", "")} }`,
      { long },
    );

    expect(shared.data).toEqual({ a: { subject: "a" }, b: null, c: { subject: "c" } });
    expect(shared.errors?.map((one) => [one.path, one.extensions["error"]])).toEqual([
      [["b"], "too_large"],
    ]);
    expect(said(entries).map((entry) => entry["status"])).toEqual([201, 413, 201]);
  });
});

describe.each([
  { name: "in memory", made: async (): Promise<LinkedRepositories> => memoryLinked() },
  {
    name: "in Postgres",
    made: async (): Promise<LinkedRepositories> => {
      await database.exec(`truncate "members", "teams", "badges", "desks" restart identity`);

      return postgresLinked(database);
    },
  },
])("what a mutation answers of the records beside its own, $name", ({ made }) => {
  it("writes no record by a key that is not the one that was sent: a number that was rounded, half a character", async () => {
    const entries: AuditEntry[] = [];
    const app = asking(
      (
        await hosted(
          createLinked(
            await made(),
            undefined,
            undefined,
            (entry) => void entries.push(entry as AuditEntry),
          ),
        )
      ).ask,
      entries,
    );
    // The first is what 9007199254740993 is read as, being the nearest number
    // there is. The second is what a driver sends for half a surrogate pair.
    const codes = ["9007199254740992", "half?", "half\ufffd"];
    const remove = "mutation ($i: ID!) { deleteBadge(id: $i) }";

    await codes.reduce<Promise<void>>(async (before, code) => {
      await before;
      expect((await app.route(undefined, "POST", "/badges", { code })).status).toBe(201);
    }, Promise.resolve());
    entries.length = 0;

    const rounded = await app.graph(undefined, remove, { i: 9007199254740993 });
    const inside = await app.graph(
      undefined,
      "mutation ($b: BadgeInput!) { createBadge(input: $b) { code } }",
      { b: { code: 9007199254740993 } },
    );
    const half = await app.graph(undefined, remove, { i: "half\ud83d" });
    const stored = (await app.route(undefined, "GET", "/badges?limit=200")).body as Readonly<{
      items: readonly Fields[];
    }>;

    expect([rounded.status, inside.status, half.status]).toEqual([422, 422, 200]);
    expect(half.data).toEqual({ deleteBadge: null });
    expect(half.errors).toBeUndefined();
    expect(stored.items.map((badge) => badge["code"]).sort()).toEqual(codes);
    expect(said(entries)).toEqual([
      { resource: "badges", operation: "remove", status: 422 },
      { resource: "badges", operation: "create", status: 422 },
      { resource: "badges", operation: "remove", key: "half\ud83d", status: 404 },
    ]);

    // Written in the document a number is its digits, and names the record it says.
    expect(
      (await app.graph(undefined, "mutation { deleteBadge(id: 9007199254740992) }")).data,
    ).toEqual({ deleteBadge: true });
  });

  it("is read after the write: nothing read before one is used again", async () => {
    const repositories = await made();
    const reads: string[] = [];
    const app = asking(
      (
        await hosted(
          createLinked(
            {
              ...repositories,
              teams: {
                ...repositories.teams,
                read: async (id) => {
                  reads.push(id);

                  return repositories.teams.read(id);
                },
              },
            },
            undefined,
            undefined,
            () => undefined,
          ),
        )
      ).ask,
      [],
    );
    const team = (await app.route(undefined, "POST", "/teams", { name: "Night" })).body as Fields;
    const members = await ["Ada", "Grace"].reduce<Promise<readonly string[]>>(
      async (before, name) => {
        const so = await before;
        const member = await app.route(undefined, "POST", "/members", {
          name,
          teamId: team["id"],
          mentorId: so[0] ?? null,
        });

        return [...so, String((member.body as Fields)["id"])];
      },
      Promise.resolve([]),
    );

    reads.length = 0;

    const { data, errors } = await app.graph(
      undefined,
      `mutation ($member: ID!, $team: ID!) {
        before: reviseMember(id: $member, input: { name: "Grace H" }) {
          team { name } mentor { team { name } }
        }
        reviseTeam(id: $team, input: { name: "Day" }) { name }
        after: reviseMember(id: $member, input: { name: "Grace" }) { name team { name } }
      }`,
      { member: members[1], team: team["id"] },
    );

    expect(errors).toBeUndefined();
    expect(data).toEqual({
      before: { team: { name: "Night" }, mentor: { team: { name: "Night" } } },
      reviseTeam: { name: "Day" },
      after: { name: "Grace", team: { name: "Day" } },
    });
    // Within one answer a record is still read once, however many point at it.
    expect(reads).toEqual([team["id"], team["id"]]);
    expect((await app.route(undefined, "GET", `/teams/${String(team["id"])}`)).body).toEqual({
      ...team,
      name: "Day",
    });
  });

  it("takes a field that has to be sent and may be null as null, and not as left out", async () => {
    const app = asking(
      (await hosted(createLinked(await made(), undefined, undefined, () => undefined))).ask,
      [],
    );
    const team = (await app.route(undefined, "POST", "/teams", { name: "Night" })).body as Fields;
    const create = `mutation ($input: MemberInput!) { createMember(input: $input) { name mentorId } }`;
    const unsaid = await app.graph(undefined, create, {
      input: { name: "Ada", teamId: team["id"] },
    });

    expect(unsaid.data).toEqual({ createMember: null });
    expect(unsaid.errors?.map((one) => one.extensions)).toMatchObject([
      { error: "invalid", issues: [{ path: "mentorId" }] },
    ]);
    expect(
      (
        await app.graph(undefined, create, {
          input: { name: "Ada", teamId: team["id"], mentorId: null },
        })
      ).data,
    ).toEqual({ createMember: { name: "Ada", mentorId: null } });
    expect((await app.route(undefined, "GET", "/members")).body).toMatchObject({ total: 1 });
  });

  it("refuses a number that is not finite, as the route does, and does not blank the field", async () => {
    // `1e999` is a number to the library and is more than a number holds. Written
    // out as JSON it was null, which to a revise is a field to blank.
    const app = asking(
      (await hosted(createLinked(await made(), undefined, undefined, () => undefined))).ask,
      [],
    );
    const desk = await app.route(undefined, "POST", "/desks", { number: 7, floor: 2 });
    const { data, errors } = await app.graph(
      undefined,
      `mutation { reviseDesk(id: "7", input: { floor: 1e999 }) { number floor } }`,
    );

    expect(desk.status).toBe(201);
    expect(data).toEqual({ reviseDesk: null });
    expect(errors?.map((one) => one.extensions)).toMatchObject([
      { error: "invalid", issues: [{ path: "floor" }] },
    ]);
    expect((await app.route(undefined, "GET", "/desks/7")).body).toEqual(desk.body);
  });
});

describe("a project that asks nobody who they are", () => {
  it("is held to its moves and puts its writes on record all the same", async () => {
    const entries: AuditEntry[] = [];
    const app = asking(
      (
        await hosted(
          createOpenApp(
            memoryForOpen(),
            INFO,
            undefined,
            (entry) => void entries.push(entry as AuditEntry),
          ),
        )
      ).ask,
      entries,
    );
    const made = await app.graph(
      undefined,
      `mutation { createParcel(input: { label: "Books", state: "__proto__" }) { id state } }`,
    );
    const parcel = made.data?.["createParcel"] as Fields;
    const move = (state: string): Promise<Answer> =>
      app.graph(
        undefined,
        `mutation ($id: ID!, $state: String) { reviseParcel(id: $id, input: { state: $state }) { state } }`,
        { id: parcel["id"], state },
      );

    expect(parcel["state"]).toBe("__proto__");
    expect((await move("toString")).errors?.map((one) => one.extensions)).toEqual([
      { error: "not_a_move", field: "state", from: "__proto__", moves: ["constructor"] },
    ]);
    expect((await move("constructor")).data).toEqual({ reviseParcel: { state: "constructor" } });
    expect(
      (await app.route(undefined, "GET", `/parcels/${String(parcel["id"])}`)).body,
    ).toMatchObject({ state: "constructor" });
    expect(said(entries).map((entry) => [entry["operation"], entry["status"]])).toEqual([
      ["create", 201],
      ["revise", 409],
      ["revise", 200],
    ]);
  });
});
