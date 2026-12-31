import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { Validator } from "@seriousme/openapi-schema-validator";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createApp as createExpressApp,
  memoryRepositories as memoryForExpress,
} from "../moved/express/src/app";
import { appRoutes, memoryRepositories as memoryForFastify } from "../moved/fastify/src/app";
import {
  createApp,
  grants,
  memoryRepositories,
  moves,
  openApi,
  postgresRepositories,
  roles,
} from "../moved/hono/src/app";
import type { Audit, Caller, Identify, Repositories, SqlClient } from "../moved/hono/src/app";
import { createClaimClient, createMemoryClaimRepository } from "../moved/hono/src/claims";
import type { Claim } from "../moved/hono/src/claims";
import { createPermitClient } from "../moved/hono/src/permits";
import {
  createApp as createOpenApp,
  memoryRepositories as memoryForOpen,
  moves as openMoves,
  openApi as openOpenApi,
  postgresRepositories as postgresForOpen,
} from "../moved/open/src/app";
import type { Repositories as OpenRepositories } from "../moved/open/src/app";
import { createParcelClient } from "../moved/open/src/parcels";
import type { Ask } from "./serving";
import { listening, registered } from "./serving";

// A record's state, and the moves between its words (`moved/`, made by
// `formation sync`). A schema says which word of a field may follow which
// (`x-formation-moves`), and the routes hold every write to that: a create
// stores the word a record starts as, and a replace or a revise changes the
// word only by a move that is listed.
//
// Four projects. Three are one but for `api` (Hono, Express, Fastify), and ask
// who is calling: a claim is its owner's to change, and approving or rejecting
// one asks a role besides (`moves` in the config); a permit is anybody's who
// holds a role, and granting one asks another. The fourth (`open`) asks nobody
// anything, which is where a rule that hung on there being a guard would not
// be held at all. Its parcel has for states the three names every object has.
//
// Every case names what it is there for. Each was seen to fail with that thing
// taken out of the generated handlers, and to pass with it put back.

const INFO = { title: "Moved", version: "1.0.0" };

const quiet: Audit = () => undefined;

// Holds every role: the owner of the claims the cases about moves walk, so
// that nothing but a move is what is asked about.
const BOSS: Caller = { kind: "identified", subject: "boss", roles: [...roles] };
// Signed in, and no more: may update a claim of his own and approve nothing.
const OWEN: Caller = { kind: "identified", subject: "owen", roles: [] };
// May approve, and owns none of Owen's claims.
const ANNA: Caller = { kind: "identified", subject: "anna", roles: ["approver"] };
// May write a permit, and may not grant one.
const CARL: Caller = { kind: "identified", subject: "carl", roles: ["clerk"] };

const KNOWN: ReadonlyMap<string, Caller> = new Map([
  ["boss", BOSS],
  ["owen", OWEN],
  ["anna", ANNA],
  ["carl", CARL],
]);

const identify: Identify = async (header) =>
  KNOWN.get(header("authorization") ?? "") ?? { kind: "anonymous" };

type Sent = Readonly<{ status: number; body: unknown; etag: string | null }>;

/** One request as one caller (`undefined` is nobody), and what came back. */
type Send = (
  as: string | undefined,
  method: string,
  path: string,
  body?: unknown,
  headers?: Readonly<Record<string, string>>,
) => Promise<Sent>;

const sending =
  (ask: Ask): Send =>
  async (as, method, path, body, headers = {}) => {
    const answer = await ask(path, {
      method,
      headers: {
        ...(as === undefined ? {} : { authorization: as }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      // Text is sent as it is: a body whose keys JSON.stringify would not write.
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const text = await answer.text();

    return {
      status: answer.status,
      body: text === "" ? undefined : (JSON.parse(text) as unknown),
      // A record's version, which only an answer that holds a record has.
      // Express gives every body a tag of its own making, a refusal's too.
      etag: answer.ok ? answer.headers.get("etag") : null,
    };
  };

const notAMove = (field: string, from: string, to: readonly string[]): Sent => ({
  status: 409,
  body: { error: "not_a_move", field, from, moves: to },
  etag: null,
});

const FORBIDDEN: Sent = { status: 403, body: { error: "forbidden" }, etag: null };
const UNAUTHENTICATED: Sent = { status: 401, body: { error: "unauthenticated" }, etag: null };
const CHANGED: Sent = { status: 412, body: { error: "changed" }, etag: null };

const unstarted = (path: string, start: string): Sent => ({
  status: 422,
  body: { error: "invalid", issues: [{ path, message: `A new record starts as "${start}"` }] },
  etag: null,
});

type Changed = (repositories: Repositories) => Repositories;

type World = Readonly<{
  name: string;
  /** The app over storage that holds nothing, and that storage. */
  started: (changed?: Changed) => Promise<Readonly<{ ask: Ask; repositories: Repositories }>>;
}>;

const database = new PGlite();

const emptied = async (): Promise<SqlClient> => {
  await database.exec(`truncate "claims", "permits", "parcels", "stages"`);

  return database;
};

const onHono = (repositories: Repositories): Ask => {
  const app = createApp(repositories, INFO, identify, quiet);

  return async (path, init) => app.request(path, init);
};

// The three projects are one but for `api`, and so are their repositories. Each
// app is handed what its own module made, and the three are given one type here.
const WORLDS: readonly World[] = [
  {
    name: "on Hono, in memory",
    started: async (changed = (all) => all) => {
      const repositories = changed(memoryRepositories());

      return { ask: onHono(repositories), repositories };
    },
  },
  {
    name: "on Hono, in Postgres",
    started: async (changed = (all) => all) => {
      const repositories = changed(postgresRepositories(await emptied()));

      return { ask: onHono(repositories), repositories };
    },
  },
  {
    name: "on Express, in memory",
    started: async (changed = (all) => all) => {
      const repositories = changed(memoryForExpress() as unknown as Repositories);

      return {
        ask: await listening(
          createExpressApp(
            repositories as unknown as ReturnType<typeof memoryForExpress>,
            INFO,
            identify,
            quiet,
          ),
        ),
        repositories,
      };
    },
  },
  {
    name: "on Fastify, in memory",
    started: async (changed = (all) => all) => {
      const repositories = changed(memoryForFastify() as unknown as Repositories);

      return {
        ask: await registered("", async (app) => {
          await app.register(
            appRoutes(
              repositories as unknown as ReturnType<typeof memoryForFastify>,
              INFO,
              identify,
              quiet,
            ),
          );
        }),
        repositories,
      };
    },
  },
];

beforeAll(async () => {
  // Each project's own migration, as `formation sync` wrote it.
  await database.exec(
    await readFile(
      new URL("../moved/hono/migrations/0001_create_tables.sql", import.meta.url),
      "utf8",
    ),
  );
  await database.exec(
    await readFile(
      new URL("../moved/open/migrations/0001_create_tables.sql", import.meta.url),
      "utf8",
    ),
  );
});

const idOf = (sent: Sent): string => String((sent.body as Readonly<{ id: unknown }>).id);
const wordOf = (sent: Sent, field = "status"): unknown =>
  (sent.body as Readonly<Record<string, unknown>> | undefined)?.[field];

/** A claim of one caller's, walked through listed moves to the last word named. */
const claimed = async (
  send: Send,
  as: string,
  ...through: readonly string[]
): Promise<Readonly<{ at: string; id: string }>> => {
  const made = await send(as, "POST", "/claims", { title: "Train to Leeds", status: "draft" });

  expect(made.status).toBe(201);

  const at = `/claims/${idOf(made)}`;

  await through.reduce<Promise<void>>(async (before, status) => {
    await before;
    expect((await send(as, "PATCH", at, { status })).status).toBe(200);
  }, Promise.resolve());

  return { at, id: idOf(made) };
};

/** How a write is sent: every field again, or the ones that change. */
const WRITES = [
  {
    name: "a replace (PUT)",
    method: "PUT",
    // Every field a claim's body has, with the word asked for.
    moving: (status: string): unknown => ({ title: "Train to Leeds", status }),
  },
  {
    name: "a revise (PATCH)",
    method: "PATCH",
    moving: (status: string): unknown => ({ status }),
  },
] as const;

describe.each(WORLDS)("a record's state $name", (world) => {
  const begun = async (changed?: Changed) => {
    const { ask, repositories } = await world.started(changed);

    return { ask, send: sending(ask), repositories };
  };

  describe("where a record starts", () => {
    it("stores the word a record starts as, named or filled in by the validator", async () => {
      const { send } = await begun();
      const claim = await send("owen", "POST", "/claims", { title: "Taxi", status: "draft" });
      const permit = await send("carl", "POST", "/permits", { code: "AB-123", holder: "Ada" });

      expect(claim.status).toBe(201);
      expect(wordOf(claim)).toBe("draft");
      expect(permit.status).toBe(201);
      // Left out of the body, and there in the record: the default.
      expect(wordOf(permit, "state")).toBe("requested");
    });

    it.each(["submitted", "approved", "rejected"])(
      "refuses a create that names %s, at the field, and stores nothing",
      async (status) => {
        const { send } = await begun();

        // Whoever asks: somebody who could have moved one there is told the same.
        expect(await send("boss", "POST", "/claims", { title: "Taxi", status })).toEqual(
          unstarted("status", "draft"),
        );
        expect((await send("boss", "GET", "/claims")).body).toMatchObject({ total: 0 });
      },
    );

    it("refuses a create that names another word of a field a body may leave out", async () => {
      const { send } = await begun();

      expect(
        await send("boss", "POST", "/permits", { code: "AB-123", holder: "Ada", state: "granted" }),
      ).toEqual(unstarted("state", "requested"));
      expect((await send(undefined, "GET", "/permits")).body).toMatchObject({ total: 0 });
    });

    it("holds every row of a file to it, each at its row, and stores none of the file", async () => {
      const { ask, send } = await begun();
      const filed = async (file: string): Promise<Sent> => {
        const answer = await ask("/claims", {
          method: "POST",
          headers: { authorization: "boss", "content-type": "text/csv; charset=utf-8" },
          body: file,
        });

        return { status: answer.status, body: await answer.json(), etag: null };
      };

      // The header is row 1. The second and fourth rows start a record elsewhere.
      expect(
        await filed(
          ["title,status", "Taxi,draft", "Train,approved", "Bus,draft", "Tram,submitted"].join(
            "\r\n",
          ),
        ),
      ).toEqual({
        status: 422,
        body: {
          error: "invalid",
          issues: [
            { row: 3, path: "status", message: 'A new record starts as "draft"' },
            { row: 5, path: "status", message: 'A new record starts as "draft"' },
          ],
          total: 2,
        },
        etag: null,
      });
      expect((await send("boss", "GET", "/claims")).body).toMatchObject({ total: 0 });
      // And a file whose every row starts where a record starts is stored.
      expect(await filed(["title,status", "Taxi,draft", "Bus,draft"].join("\r\n"))).toMatchObject({
        status: 201,
        body: { created: 2 },
      });
    });
  });

  describe.each(WRITES)("$name", (write) => {
    it("makes a move the schema lists, and stores it", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss");
      const moved = await send("boss", write.method, at, write.moving("submitted"));

      expect(moved.status).toBe(200);
      expect(wordOf(moved)).toBe("submitted");
      expect(wordOf(await send("boss", "GET", at))).toBe("submitted");
      // And on from there, and back by the one move that leads back.
      expect((await send("boss", write.method, at, write.moving("rejected"))).status).toBe(200);
      expect((await send("boss", write.method, at, write.moving("draft"))).status).toBe(200);
    });

    it.each([
      ["draft", "approved", [], ["submitted"]],
      ["draft", "rejected", [], ["submitted"]],
      ["submitted", "draft", ["submitted"], ["approved", "rejected"]],
      ["rejected", "approved", ["submitted", "rejected"], ["draft"]],
      ["rejected", "submitted", ["submitted", "rejected"], ["draft"]],
    ] as const)(
      "refuses %s to %s with the words that may follow, and writes nothing",
      async (from, to, through, listed) => {
        const { send } = await begun();
        const { at } = await claimed(send, "boss", ...through);
        const before = await send("boss", "GET", at);

        expect(await send("boss", write.method, at, write.moving(to))).toEqual(
          notAMove("status", from, listed),
        );
        // Not a word of it: the record is the one it was, version and all.
        expect(await send("boss", "GET", at)).toEqual(before);
      },
    );

    it("refuses every change of a word nothing follows, with no words", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss", "submitted", "approved");

      await ["draft", "submitted", "rejected"].reduce<Promise<void>>(async (before, to) => {
        await before;
        expect(await send("boss", write.method, at, write.moving(to))).toEqual(
          notAMove("status", "approved", []),
        );
      }, Promise.resolve());
    });

    it("lets a write through that leaves the word as it is, in any state", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss", "submitted", "approved");
      const kept = await send("boss", write.method, at, { title: "Coach", status: "approved" });

      // Known and not closed: the moves hold the word, and no other field.
      expect(kept.status).toBe(200);
      expect(kept.body).toMatchObject({ title: "Coach", status: "approved" });
    });

    it("is held to the version it names before it is asked about the move", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss");
      const read = await send("boss", "GET", at);
      const current = { "if-match": read.etag ?? "" };

      // The record as it was read: a move that is none is said so.
      expect(await send("boss", write.method, at, write.moving("approved"), current)).toEqual(
        notAMove("status", "draft", ["submitted"]),
      );
      // And a listed one is made, which changes the version.
      expect(
        (await send("boss", write.method, at, write.moving("submitted"), current)).status,
      ).toBe(200);
      // Written for a record that has since changed: told that, and nothing of
      // where the record now is, though the move asked for is none from there.
      expect(await send("boss", write.method, at, write.moving("draft"), current)).toEqual(CHANGED);
    });

    it("is asked about the move with no version named: there is no replace that is shown nothing", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss", "submitted", "approved");

      expect(await send("boss", write.method, at, write.moving("draft"))).toEqual(
        notAMove("status", "approved", []),
      );
      expect(wordOf(await send("boss", "GET", at))).toBe("approved");
    });
  });

  describe("a field left out of a write", () => {
    it("is not changed by a revise, in any state", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss", "submitted", "approved");
      const renamed = await send("boss", "PATCH", at, { title: "Coach" });

      expect(renamed.status).toBe(200);
      expect(renamed.body).toMatchObject({ title: "Coach", status: "approved" });
    });

    it("is refused by a replace where the schema says every record has it", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "boss");

      expect(await send("boss", "PUT", at, { title: "Coach" })).toMatchObject({
        status: 422,
        body: { error: "invalid", issues: [{ path: "status" }] },
      });
    });

    it("asks a replace for the default where the validator fills it in, which is a move like any other", async () => {
      const { send } = await begun();
      const at = "/permits/AB-123";

      await send("boss", "POST", "/permits", { code: "AB-123", holder: "Ada" });
      // From where a record starts, the default is where it is: no move.
      expect((await send("boss", "PUT", at, { code: "AB-123", holder: "Bea" })).body).toMatchObject(
        {
          holder: "Bea",
          state: "requested",
        },
      );
      expect((await send("boss", "PATCH", at, { state: "granted" })).status).toBe(200);
      // From anywhere else it is a move, and this one is not listed.
      expect(await send("boss", "PUT", at, { code: "AB-123", holder: "Cy" })).toEqual(
        notAMove("state", "granted", ["revoked"]),
      );
      // A revise that blanks it asks the same, since a blank is filled the same way.
      expect(await send("boss", "PATCH", at, { state: null })).toEqual(
        notAMove("state", "granted", ["revoked"]),
      );
      expect((await send("boss", "GET", at)).body).toMatchObject({
        holder: "Bea",
        state: "granted",
      });
    });
  });

  describe("who may make a move", () => {
    it("asks a listed move for its grant besides the update's, by the word moved to", async () => {
      const { send } = await begun();
      const mine = await claimed(send, "owen", "submitted");

      // His own claim, and he may update it: approving it asks a role he lacks.
      expect(await send("owen", "PATCH", mine.at, { status: "approved" })).toEqual(FORBIDDEN);
      expect(await send("owen", "PUT", mine.at, { title: "Taxi", status: "rejected" })).toEqual(
        FORBIDDEN,
      );
      expect(wordOf(await send("owen", "GET", mine.at))).toBe("submitted");

      // The same move, by an owner who holds the role.
      const hers = await claimed(send, "boss", "submitted");

      expect((await send("boss", "PATCH", hers.at, { status: "approved" })).status).toBe(200);
    });

    it("asks nothing more for a word the config names no grant for", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");

      // "submitted" and "draft" have none: whoever may update may move there.
      expect((await send("owen", "PATCH", at, { status: "submitted" })).status).toBe(200);
    });

    it("refuses a move that is not listed before anybody is asked for a grant", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");

      // To "approved", which asks a role he lacks: from "draft" it is no move,
      // and that is what he is told. Which moves there are is no secret.
      expect(await send("owen", "PATCH", at, { status: "approved" })).toEqual(
        notAMove("status", "draft", ["submitted"]),
      );
    });

    it("holds a grant that is whoever is signed in, and one that is a role, on one field", async () => {
      const { send } = await begun();
      const at = "/permits/AB-123";

      await send("carl", "POST", "/permits", { code: "AB-123", holder: "Ada" });
      // A clerk may write a permit and may not grant one.
      expect(await send("carl", "PATCH", at, { state: "granted" })).toEqual(FORBIDDEN);
      expect((await send("boss", "PATCH", at, { state: "granted" })).status).toBe(200);
      // Revoking asks only that the caller is known, which a clerk is.
      expect((await send("carl", "PATCH", at, { state: "revoked" })).status).toBe(200);
    });

    it("still asks the update's own grant first, of everybody", async () => {
      const { send } = await begun();
      const at = "/permits/AB-123";

      await send("carl", "POST", "/permits", { code: "AB-123", holder: "Ada" });
      // Nobody at all, and somebody with no role a permit's write is open to.
      const answers = await Promise.all([
        send(undefined, "PATCH", at, { state: "granted" }),
        send(undefined, "PATCH", at, { state: "revoked" }),
        send("owen", "PATCH", at, { state: "granted" }),
        // Not a move, and he is not told so: he may not ask.
        send("owen", "PATCH", at, { state: "revoked" }),
      ]);

      expect(answers).toEqual([UNAUTHENTICATED, UNAUTHENTICATED, FORBIDDEN, FORBIDDEN]);
    });
  });

  describe("what a caller learns, in order", () => {
    it("tells a caller the record is not theirs to change before anything of its state", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");
      const read = await send("anna", "GET", at);

      // She may read it, holds the role, and it is not hers. A move that is
      // none, a move that is listed, a version that is stale, a body that is
      // not valid: each is answered as not hers, and never as a 409.
      const answers = await Promise.all([
        send("anna", "PATCH", at, { status: "approved" }),
        send("anna", "PATCH", at, { status: "submitted" }),
        send("anna", "PUT", at, { title: "Taxi", status: "approved" }),
        send("anna", "PATCH", at, { status: "approved" }, { "if-match": '"stale"' }),
        send("anna", "PATCH", at, { status: "approved", title: "" }),
      ]);

      expect(answers).toEqual([FORBIDDEN, FORBIDDEN, FORBIDDEN, FORBIDDEN, FORBIDDEN]);
      expect(await send("anna", "GET", at)).toEqual(read);
    });

    it("tells a caller their version is stale before it says what is wrong with the body or the move", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");
      const stale = { "if-match": '"stale"' };

      expect(await send("owen", "PATCH", at, { status: "approved" }, stale)).toEqual(CHANGED);
      expect(await send("owen", "PATCH", at, { status: "approved", title: "" }, stale)).toEqual(
        CHANGED,
      );
      expect(await send("owen", "PUT", at, { title: "Taxi", status: "approved" }, stale)).toEqual(
        CHANGED,
      );
    });

    it("says what is wrong with the body before it says the move is none", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");
      const answers = await Promise.all([
        send("owen", "PATCH", at, { status: "approved", title: "" }),
        send("owen", "PUT", at, { title: "", status: "approved" }),
        // A word the field does not have is the validator's to refuse.
        send("owen", "PATCH", at, { status: "archived" }),
      ]);

      expect(answers.map((answer) => answer.status)).toEqual([422, 422, 422]);
      expect(answers.map((answer) => answer.body)).toMatchObject([
        { issues: [{ path: "title" }] },
        { issues: [{ path: "title" }] },
        { issues: [{ path: "status" }] },
      ]);
    });

    it("says a revise's move is none before what storage could not hold of it", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");
      // A character no table holds, in a body the validator passes.
      const unheld = { title: "Tax\u0000i" };

      expect(await send("owen", "PATCH", at, { ...unheld, status: "approved" })).toEqual(
        notAMove("status", "draft", ["submitted"]),
      );
      expect(await send("owen", "PATCH", at, { ...unheld, status: "submitted" })).toMatchObject({
        status: 422,
        body: { issues: [{ path: "title", message: "Holds a character that cannot be stored" }] },
      });
    });

    // A replace is the other order, and the one it had before there were
    // moves: its body is whole, so what it cannot be and what storage could
    // not hold are known before any record is asked for. The answer is then
    // about the request alone, and tells of no record: not whose it is, not
    // its version, not the word it holds.
    it("says what storage could not hold of a replace before it asks for the record", async () => {
      const { send } = await begun();
      const { at } = await claimed(send, "owen");
      const unheld = { title: "Tax\u0000i" };
      const notStored = {
        status: 422,
        body: { issues: [{ path: "title", message: "Holds a character that cannot be stored" }] },
      };
      const answers = await Promise.all([
        // A move that is none.
        send("owen", "PUT", at, { ...unheld, status: "approved" }),
        // A version that is stale.
        send("owen", "PUT", at, { ...unheld, status: "draft" }, { "if-match": '"stale"' }),
        // A record that is not the caller's to change.
        send("anna", "PUT", at, { ...unheld, status: "approved" }),
      ]);

      expect(answers).toMatchObject([notStored, notStored, notStored]);
      expect(await send("owen", "GET", at)).toMatchObject({
        status: 200,
        body: { title: "Train to Leeds", status: "draft" },
      });
    });
  });

  describe("a record written to while a write is deciding", () => {
    type Other = (inner: Repositories, id: string) => Promise<unknown>;

    /**
     * The repositories, with a claim's revise made to lose a race: after each
     * decision it is asked for, the next of another writer's writes lands. So
     * what was decided is about a record that is gone, and the repository asks
     * again. The other writer has nothing to write until a case says
     * (`meanwhile`), so that a case can first put its record where it wants it.
     */
    const racing = () => {
      // The one thing kept: what the other writer has still to write.
      const left: { others: readonly Other[] } = { others: [] };
      const changed: Changed = (inner) => ({
        ...inner,
        claims: {
          ...inner.claims,
          revise: (id, change) =>
            inner.claims.revise(id, async (current) => {
              const decided = await change(current);
              const [next, ...rest] = left.others;

              left.others = rest;
              if (next !== undefined) await next(inner, id);

              return decided;
            }),
        },
      });

      return {
        changed,
        meanwhile: (others: readonly Other[]): void => {
          left.others = others;
        },
      };
    };
    const setTo =
      (status: Claim["status"]) =>
      (inner: Repositories, id: string): Promise<unknown> =>
        inner.claims.revise(id, async (current) => ({
          kind: "write",
          input: {
            title: current.title,
            ...(current.amount === undefined ? {} : { amount: current.amount }),
            status,
          },
        }));

    it.each(WRITES)(
      "asks $name about the move again, of the record as it is now",
      async (write) => {
        // Approving a submitted claim, while somebody else rejects it.
        const race = racing();
        const { send } = await begun(race.changed);
        const { at } = await claimed(send, "boss", "submitted");

        race.meanwhile([setTo("rejected")]);
        // Listed when it was decided, and none from where the record now is.
        expect(await send("boss", write.method, at, write.moving("approved"))).toEqual(
          notAMove("status", "rejected", ["draft"]),
        );
        expect(wordOf(await send("boss", "GET", at))).toBe("rejected");
      },
    );

    it("writes where what is asked is no refusal from where the record now is", async () => {
      const race = racing();
      const { send } = await begun(race.changed);
      const { at } = await claimed(send, "boss", "submitted", "rejected");

      // Sent back to "draft" by the other writer first. Asked again, the write
      // leaves the word as it is, and its other field is written.
      race.meanwhile([setTo("draft")]);
      expect(await send("boss", "PATCH", at, { status: "draft", title: "Coach" })).toMatchObject({
        status: 200,
        body: { status: "draft", title: "Coach" },
      });
      // And a move that is one from there too is made from there.
      race.meanwhile([setTo("draft")]);
      expect(await send("boss", "PATCH", at, { status: "submitted" })).toMatchObject({
        status: 200,
        body: { status: "submitted" },
      });
    });

    it("gives up as a write always did where it loses every time, and says nothing of a move", async () => {
      // The other writer leaves the word alone and writes each time.
      const same = setTo("submitted");
      const race = racing();
      const { send } = await begun(race.changed);
      const { at } = await claimed(send, "boss", "submitted");

      race.meanwhile([same, same, same, same, same, same]);
      expect(await send("boss", "PATCH", at, { status: "approved" })).toEqual({
        status: 409,
        body: { error: "conflict" },
        etag: null,
      });
      expect(wordOf(await send("boss", "GET", at))).toBe("submitted");
    });
  });
});

// An address is spelled one way. Each framework, left to itself, takes some
// other spelling for it: Hono and Fastify decode a path before they look for a
// route (`/%63laims`), Express takes any case and a slash after a path, and
// Fastify adds a slash after the path routes are registered under. None of
// those gets past a rule of formation's, which the handlers decide. They get
// past a rule made in front of the service by the path: a proxy that keeps
// `/claims` to one network is never shown `/CLAIMS`.
describe.each(WORLDS)("an address spelled another way, $name", (world) => {
  const CLAIM = { title: "Taxi", status: "draft" };

  /** What a path is answered with, and no more: what a 404 says is the framework's. */
  const statusOf = async (ask: Ask, as: string, method: string, path: string, body?: unknown) =>
    (
      await ask(path, {
        method,
        headers: {
          authorization: as,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    ).status;

  const OTHERWISE = [
    "/%63laims",
    "/%63%6C%61%69%6D%73",
    "/CLAIMS",
    "/Claims",
    "/claims/",
    "/claims//",
  ] as const;

  it.each(OTHERWISE)("has no list and takes no record at %s", async (path) => {
    const { ask } = await world.started();
    const send = sending(ask);

    expect(await statusOf(ask, "owen", "GET", path)).toBe(404);
    expect(await statusOf(ask, "owen", "POST", path, CLAIM)).toBe(404);
    // And as it is written it has both, so the 404s above were about the spelling.
    expect((await send("owen", "POST", "/claims", CLAIM)).status).toBe(201);
    expect((await send("boss", "GET", "/claims")).body).toMatchObject({ total: 1 });
  });

  it("has no record at a record's address spelled another way, and removes none", async () => {
    const { ask } = await world.started();
    const send = sending(ask);
    const made = await send("owen", "POST", "/claims", CLAIM);
    const { id } = made.body as { id: string };
    const others = [`/CLAIMS/${id}`, `/%63laims/${id}`, `/claims/${id}/`, `/claims//${id}`];

    expect(made.status).toBe(201);
    expect(
      await Promise.all(others.map(async (path) => statusOf(ask, "boss", "GET", path))),
    ).toEqual([404, 404, 404, 404]);
    expect(
      await Promise.all(others.map(async (path) => statusOf(ask, "boss", "DELETE", path))),
    ).toEqual([404, 404, 404, 404]);
    expect((await send("boss", "GET", `/claims/${id}`)).status).toBe(200);
  });

  it.each(["/%6Fpenapi.json", "/OPENAPI.JSON", "/openapi.json/", "/HEALTH", "/health/"])(
    "publishes nothing at %s",
    async (path) => {
      const { ask } = await world.started();

      expect(await statusOf(ask, "boss", "GET", path)).toBe(404);
      expect(
        await statusOf(
          ask,
          "boss",
          "GET",
          path.toLowerCase().replace(/\/$/, "").replace("%6f", "o"),
        ),
      ).toBe(200);
    },
  );

  it.each(["/GRAPHQL", "/graphql/", "/%67raphql"])("answers no query at %s", async (path) => {
    const { ask } = await world.started();
    const query = { query: "{ __typename }" };

    expect(await statusOf(ask, "boss", "POST", path, query)).toBe(404);
    expect(await statusOf(ask, "boss", "POST", "/graphql", query)).toBe(200);
  });

  // A key is not a word of the route. A client may encode more of it than it has
  // to, and it is the same key.
  it("reads a key that is sent encoded as the key it is", async () => {
    const { ask } = await world.started();
    const send = sending(ask);

    expect((await send("carl", "POST", "/permits", { code: "AB-123", holder: "Ada" })).status).toBe(
      201,
    );
    expect((await send("boss", "GET", "/permits/%41B%2D123")).body).toMatchObject({
      code: "AB-123",
    });
    expect(await statusOf(ask, "boss", "GET", "/permits/ab-123")).toBe(404);
  });
});

describe("a word the schema does not know, held by a record", () => {
  // Written by SQL, or from before the schema changed. Such a word has no
  // move out of it: nothing lists one.
  const ARCHIVED = {
    id: "0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a",
    title: "Old",
    status: "archived",
    owner: "boss",
  };
  const stores = [
    {
      name: "in memory",
      held: async (): Promise<Repositories> => ({
        ...memoryRepositories(),
        claims: createMemoryClaimRepository({ seed: [ARCHIVED as unknown as Claim] }),
      }),
    },
    {
      name: "in Postgres",
      held: async (): Promise<Repositories> => {
        // A database of its own: the check that keeps the word out is dropped.
        const own = new PGlite();

        await own.exec(
          await readFile(
            new URL("../moved/hono/migrations/0001_create_tables.sql", import.meta.url),
            "utf8",
          ),
        );
        await own.exec(`alter table "claims" drop constraint "claims_status_in"`);
        await own.query(
          `insert into "claims" ("id", "title", "status", "owner") values ($1, $2, $3, $4)`,
          [ARCHIVED.id, ARCHIVED.title, ARCHIVED.status, ARCHIVED.owner],
        );

        return postgresRepositories(own);
      },
    },
  ];

  it.each(stores)("refuses every change of it with no words, $name", async (store) => {
    const send = sending(onHono(await store.held()));
    const at = `/claims/${ARCHIVED.id}`;

    expect(wordOf(await send("boss", "GET", at))).toBe("archived");
    await ["draft", "submitted", "approved", "rejected"].reduce<Promise<void>>(
      async (before, status) => {
        await before;
        expect(await send("boss", "PATCH", at, { status })).toEqual(
          notAMove("status", "archived", []),
        );
        expect(await send("boss", "PUT", at, { title: "Old", status })).toEqual(
          notAMove("status", "archived", []),
        );
      },
      Promise.resolve(),
    );
    // A revise that leaves the word out is refused too, by the validator: the
    // whole record is validated, and it does not know the word.
    expect(await send("boss", "PATCH", at, { title: "Older" })).toMatchObject({
      status: 422,
      body: { issues: [{ path: "status" }] },
    });
    expect((await send("boss", "GET", at)).body).toMatchObject({
      title: "Old",
      status: "archived",
    });
  });
});

describe("a record that has no word, where the schema lets a record lack one", () => {
  it("is taken to hold the word a record starts as", async () => {
    await emptied();
    // By SQL: the column may be null, and a row from before it had a default is.
    await database.query(
      `insert into "permits" ("code", "holder", "state") values ($1, $2, null)`,
      ["AB-123", "Ada"],
    );

    const send = sending(onHono(postgresRepositories(database)));
    const at = "/permits/AB-123";

    expect(wordOf(await send("boss", "GET", at), "state")).toBeUndefined();
    // "revoked" does not follow "requested", which is where it is taken to be.
    expect(await send("boss", "PATCH", at, { state: "revoked" })).toEqual(
      notAMove("state", "requested", ["granted"]),
    );
    expect((await send("boss", "PATCH", at, { state: "granted" })).status).toBe(200);
  });
});

describe("the tools for an agent, over a resource with moves", () => {
  // The tools were not changed for this: a tool's create is the route's
  // create, by the same handler, and is held to where a record starts by it.
  const called = async (ask: Ask, as: string, name: string, given: unknown) => {
    const answer = await ask("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: as },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: given },
      }),
    });
    const reply = (await answer.json()) as Readonly<{
      result?: Readonly<{ isError?: boolean; structuredContent?: unknown }>;
    }>;

    return { isError: reply.result?.isError, structured: reply.result?.structuredContent };
  };

  it("refuses a create that starts a record anywhere else, as the route does, and stores nothing", async () => {
    const ask = onHono(memoryRepositories());
    const send = sending(ask);
    const route = await send("boss", "POST", "/claims", { title: "Taxi", status: "approved" });

    expect(
      await called(ask, "boss", "claims_create", { title: "Taxi", status: "approved" }),
    ).toEqual({ isError: true, structured: route.body });
    expect(route).toEqual(unstarted("status", "draft"));
    expect((await send("boss", "GET", "/claims")).body).toMatchObject({ total: 0 });
  });

  it("creates one that starts where a record starts", async () => {
    const ask = onHono(memoryRepositories());
    const made = await called(ask, "boss", "claims_create", { title: "Taxi", status: "draft" });

    expect(made.isError).toBeUndefined();
    expect(made.structured).toMatchObject({ title: "Taxi", status: "draft", owner: "boss" });
  });

  it("has no tool that changes a record, so none that could move one", async () => {
    const ask = onHono(memoryRepositories());
    const answer = await ask("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const listed = (await answer.json()) as Readonly<{
      result: Readonly<{ tools: readonly Readonly<{ name: string }>[] }>;
    }>;

    expect(listed.result.tools.map((tool) => tool.name).sort()).toEqual([
      "claims_create",
      "claims_list",
      "claims_read",
      "permits_create",
      "permits_list",
      "permits_read",
    ]);
  });
});

describe("what the client makes of a write's answers", () => {
  const clients = (ask: Ask, as: string) => {
    const options = {
      fetch: (url: string, init?: RequestInit) => ask(url, init),
      headers: { authorization: as },
    };

    return {
      claims: createClaimClient({ url: "/claims", ...options }),
      permits: createPermitClient({ url: "/permits", ...options }),
    };
  };

  it("hands back the field, the word held and the words that may follow, for a replace and a revise", async () => {
    const ask = onHono(memoryRepositories());
    const { id } = await claimed(sending(ask), "boss");
    const { claims } = clients(ask, "boss");
    const told = { kind: "not_a_move", field: "status", from: "draft", moves: ["submitted"] };

    expect(await claims.revise(id, { status: "approved" })).toEqual(told);
    expect(await claims.update(id, { title: "Taxi", status: "rejected" })).toEqual(told);
    expect(await claims.revise(id, { status: "submitted" })).toMatchObject({
      kind: "revised",
      record: { status: "submitted" },
    });
    expect(await claims.update(id, { title: "Taxi", status: "approved" })).toMatchObject({
      kind: "replaced",
      record: { status: "approved" },
    });
    // Where a record ends: no words.
    expect(await claims.revise(id, { status: "draft" })).toEqual({
      kind: "not_a_move",
      field: "status",
      from: "approved",
      moves: [],
    });
  });

  it("says `forbidden` for a move its caller may not make, and `changed` for a stale version", async () => {
    const ask = onHono(memoryRepositories());
    const { id } = await claimed(sending(ask), "owen", "submitted");
    const { claims, permits } = clients(ask, "owen");

    expect(await claims.revise(id, { status: "approved" })).toEqual({ kind: "forbidden" });
    expect(await claims.revise(id, { status: "approved" }, '"stale"')).toEqual({ kind: "changed" });
    // And of another field: each client is typed by its own.
    await sending(ask)("boss", "POST", "/permits", { code: "AB-123", holder: "Ada" });
    expect(await clients(ask, "boss").permits.revise("AB-123", { state: "revoked" })).toEqual({
      kind: "not_a_move",
      field: "state",
      from: "requested",
      moves: ["granted"],
    });
    expect(await permits.revise("AB-123", { state: "granted" })).toEqual({ kind: "forbidden" });
  });

  it("says `conflict` for the lost race, which is the routes' other 409", async () => {
    const claims = createClaimClient({
      url: "/claims",
      fetch: async () => Response.json({ error: "conflict" }, { status: 409 }),
    });

    expect(await claims.revise("a", { status: "approved" })).toEqual({ kind: "conflict" });
    expect(await claims.update("a", { title: "Taxi", status: "approved" })).toEqual({
      kind: "conflict",
    });
  });

  it.each([
    [
      "another resource's field",
      '{"error":"not_a_move","field":"state","from":"draft","moves":[]}',
    ],
    [
      "a word the field does not have",
      '{"error":"not_a_move","field":"status","from":"draft","moves":["granted"]}',
    ],
    [
      "markup where a word is",
      '{"error":"not_a_move","field":"status","from":"draft","moves":["<b>approved</b>"]}',
    ],
    [
      "a word held that is an object",
      '{"error":"not_a_move","field":"status","from":{"toString":"draft"},"moves":[]}',
    ],
    [
      "moves that are text",
      '{"error":"not_a_move","field":"status","from":"draft","moves":"submitted"}',
    ],
    ["a page somebody else answered with", "<html><body>Conflict</body></html>"],
  ])("takes a 409 that is not the routes' own as the lost race: %s", async (_name, body) => {
    const claims = createClaimClient({
      url: "/claims",
      fetch: async () =>
        new Response(body, { status: 409, headers: { "content-type": "application/json" } }),
    });

    expect(await claims.revise("a", { status: "approved" })).toEqual({ kind: "conflict" });
    expect(await claims.update("a", { title: "Taxi", status: "approved" })).toEqual({
      kind: "conflict",
    });
  });
});

describe("the description of a resource with moves", () => {
  const document = openApi(INFO);
  const ajv = new Ajv2020({ strict: false, allErrors: true });

  addFormats(ajv);
  ajv.addSchema(document, "moved");

  const segment = (text: string): string =>
    encodeURIComponent(text.replace(/~/g, "~0").replace(/\//g, "~1"));

  type Operation = Readonly<{
    responses: Readonly<Record<string, Readonly<{ content?: unknown; description?: string }>>>;
  }>;

  const operationAt = (template: string, method: string): Operation | undefined =>
    (document.paths as Readonly<Record<string, Readonly<Record<string, Operation>>>>)[template]?.[
      method
    ];

  /** Asks the app, and holds the answer to what the document says of that path, method and status. */
  const held =
    (send: Send) =>
    async (
      as: string | undefined,
      method: string,
      path: string,
      template: string,
      body?: unknown,
      headers?: Readonly<Record<string, string>>,
    ): Promise<Sent> => {
      const sent = await send(as, method, path, body, headers);
      const documented = operationAt(template, method.toLowerCase())?.responses[
        String(sent.status)
      ];

      expect(documented, `${method} ${template} answered ${sent.status}`).toBeDefined();

      const valid = ajv.compile({
        $ref: `moved#/${["paths", template, method.toLowerCase(), "responses", String(sent.status), "content", "application/json", "schema"].map(segment).join("/")}`,
      });

      expect(valid(sent.body), JSON.stringify(valid.errors)).toBe(true);

      return sent;
    };

  it("is a valid OpenAPI 3.1 document", async () => {
    const result = await new Validator().validate(structuredClone(document));

    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
    expect((await new Validator().validate(structuredClone(openOpenApi(INFO)))).valid).toBe(true);
  });

  it("says both things a write's 409 can be, and each real answer is one of them", async () => {
    const send = sending(onHono(memoryRepositories()));
    const asked = held(send);
    const { at } = await claimed(send, "boss");
    const one = "/claims/{claimKey}";
    const answers = [
      await asked("boss", "PATCH", at, one, { status: "approved" }),
      await asked("boss", "PUT", at, one, { title: "Taxi", status: "approved" }),
      // A word nothing follows: an empty list is described too.
      await asked("boss", "PATCH", at, one, { status: "submitted" }),
      await asked("boss", "PATCH", at, one, { status: "approved" }),
      await asked("boss", "PATCH", at, one, { status: "draft" }),
      await asked("boss", "PUT", at, one, { title: "Taxi", status: "draft" }),
    ];

    expect(answers.map((answer) => answer.status)).toEqual([409, 409, 200, 200, 409, 409]);

    // The other body the status has: the lost race.
    const lost = ajv.compile({
      $ref: `moved#/${["paths", one, "patch", "responses", "409", "content", "application/json", "schema"].map(segment).join("/")}`,
    });

    expect(lost({ error: "conflict" })).toBe(true);
    // And neither is anything else: a word that is not the field's, another
    // field, a body with only the error.
    expect(lost({ error: "not_a_move", field: "status", from: "draft", moves: ["granted"] })).toBe(
      false,
    );
    expect(lost({ error: "not_a_move", field: "state", from: "draft", moves: [] })).toBe(false);
    expect(lost({ error: "not_a_move" })).toBe(false);
    expect(lost({ error: "referenced" })).toBe(false);
  });

  it("describes the refusals a move can add, and each real one is as described", async () => {
    const send = sending(onHono(memoryRepositories()));
    const asked = held(send);
    const { at } = await claimed(send, "owen", "submitted");
    const one = "/claims/{claimKey}";

    expect((await asked("owen", "PATCH", at, one, { status: "approved" })).status).toBe(403);
    expect((await asked(undefined, "PATCH", at, one, { status: "approved" })).status).toBe(401);
    expect(
      (await asked("owen", "PATCH", at, one, { status: "approved" }, { "if-match": '"stale"' }))
        .status,
    ).toBe(412);
    expect(
      (await asked("owen", "POST", "/claims", "/claims", { title: "Taxi", status: "approved" }))
        .status,
    ).toBe(422);
    // A permit's update asks a role already, and a move another: one 403.
    await send("carl", "POST", "/permits", { code: "AB-123", holder: "Ada" });
    expect(
      (
        await asked("carl", "PATCH", "/permits/AB-123", "/permits/{permitKey}", {
          state: "granted",
        })
      ).status,
    ).toBe(403);
    expect(operationAt(one, "patch")?.responses["403"]?.description).toContain(
      "holds no role that may move it to the word asked for",
    );
  });

  it("says nothing of moves for an operation that makes none", () => {
    const one = "/claims/{claimKey}";
    const said = (method: string): string =>
      JSON.stringify(operationAt(one, method)?.responses["409"] ?? {});

    expect(said("patch")).toContain("not_a_move");
    expect(said("put")).toContain("not_a_move");
    expect(said("delete")).not.toContain("not_a_move");
    expect(JSON.stringify(operationAt("/claims", "post")?.responses)).not.toContain("not_a_move");
  });
});

describe("what the app publishes of its moves", () => {
  type Stated = Readonly<{
    properties: Readonly<
      Record<
        string,
        Readonly<{
          enum?: readonly string[];
          default?: string;
          "x-formation-moves"?: Readonly<Record<string, readonly string[]>>;
        }>
      >
    >;
  }>;
  type Config = Readonly<{
    resources: readonly Readonly<{ schema: string; moves?: Readonly<Record<string, unknown>> }>[];
  }>;

  const read = async <T>(path: string): Promise<T> =>
    JSON.parse(await readFile(new URL(path, import.meta.url), "utf8")) as T;

  it("is what the schemas list and the config grants, as lists", async () => {
    const config = await read<Config>("../moved/hono/formation.config.json");
    const expected = await Promise.all(
      [
        ["claims", "claim", "status"],
        ["permits", "permit", "state"],
      ].map(async ([resource = "", file = "", field = ""], at) => {
        const stated = (await read<Stated>(`../moved/schemas/${file}.json`)).properties[field];

        return {
          resource,
          field,
          start: stated?.default,
          words: stated?.enum,
          follows: Object.entries(stated?.["x-formation-moves"] ?? {}).map(([from, to]) => ({
            from,
            to,
          })),
          may: Object.entries(config.resources[at]?.moves ?? {}).map(([to, grant]) => ({
            to,
            grant,
          })),
        };
      }),
    );

    expect(moves).toEqual(expected);
    // The roles a move names are among the roles somebody needs everywhere.
    expect(roles).toEqual(["approver", "clerk", "officer"]);
    expect(grants.permits?.update).toEqual(["clerk", "officer"]);
  });

  it("is published where nobody is asked who they are too, with no grants", () => {
    expect(openMoves.map((entry) => [entry.resource, entry.field, entry.start, entry.may])).toEqual(
      [
        ["parcels", "state", "__proto__", []],
        ["stages", "stage", "idea", []],
      ],
    );
    expect(openMoves[0]?.follows).toEqual([
      { from: "__proto__", to: ["constructor"] },
      { from: "constructor", to: ["toString", "__proto__"] },
    ]);
  });
});

type OpenWorld = Readonly<{ name: string; repositories: () => Promise<OpenRepositories> }>;

const OPEN: readonly OpenWorld[] = [
  { name: "in memory", repositories: async () => memoryForOpen() },
  { name: "in Postgres", repositories: async () => postgresForOpen(await emptied()) },
];

describe.each(OPEN)("a project that asks nobody who they are, $name", (world) => {
  // No rule, no caller, no guard of any kind: the moves are the schema's and
  // are held all the same.
  const begun = async () => {
    const app = createOpenApp(await world.repositories(), INFO, undefined, quiet);
    const ask: Ask = async (path, init) => app.request(path, init);

    return { ask, send: sending(ask) };
  };
  /** A parcel's body as text: an object written here could not hold the first word as a value's key. */
  const parcel = (state: string): string => JSON.stringify({ label: "Books", state });

  it("holds states that are the names every object has to the moves between them", async () => {
    const { send } = await begun();
    const made = await send(undefined, "POST", "/parcels", parcel("__proto__"));
    const at = `/parcels/${idOf(made)}`;

    expect(made.status).toBe(201);
    expect(wordOf(made, "state")).toBe("__proto__");
    // Not listed from where it starts.
    expect(await send(undefined, "PATCH", at, parcel("toString"))).toEqual(
      notAMove("state", "__proto__", ["constructor"]),
    );
    expect(await send(undefined, "PUT", at, parcel("toString"))).toEqual(
      notAMove("state", "__proto__", ["constructor"]),
    );
    // Listed, there and back, and on to the word nothing follows.
    expect((await send(undefined, "PATCH", at, parcel("constructor"))).status).toBe(200);
    expect((await send(undefined, "PUT", at, parcel("__proto__"))).status).toBe(200);
    expect((await send(undefined, "PUT", at, parcel("constructor"))).status).toBe(200);
    expect((await send(undefined, "PATCH", at, parcel("toString"))).status).toBe(200);
    // A lookup that read an object's own names would find moves for this
    // word: every object has a `toString`. It has none.
    await ["__proto__", "constructor"].reduce<Promise<void>>(async (before, state) => {
      await before;
      expect(await send(undefined, "PATCH", at, parcel(state))).toEqual(
        notAMove("state", "toString", []),
      );
    }, Promise.resolve());
    expect(wordOf(await send(undefined, "GET", at), "state")).toBe("toString");
    // And nothing every object has was written to.
    expect(Object.keys(Object.prototype)).toEqual([]);
  });

  it.each(["constructor", "toString"])(
    "refuses a create that names %s, which is not where a parcel starts",
    async (state) => {
      const { send } = await begun();

      expect(await send(undefined, "POST", "/parcels", parcel(state))).toEqual(
        unstarted("state", "__proto__"),
      );
    },
  );

  it("refuses a replace with no version named, which was a write shown nothing before there were moves", async () => {
    const { send } = await begun();
    const made = await send(undefined, "POST", "/parcels", parcel("__proto__"));
    const at = `/parcels/${idOf(made)}`;

    expect(await send(undefined, "PUT", at, parcel("toString"))).toEqual(
      notAMove("state", "__proto__", ["constructor"]),
    );
    expect(
      await send(
        undefined,
        "PUT",
        `/parcels/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`,
        parcel("__proto__"),
      ),
    ).toMatchObject({ status: 404 });
  });

  it("hands the client words that are names every object has, as words", async () => {
    const { ask, send } = await begun();
    const made = await send(undefined, "POST", "/parcels", parcel("__proto__"));
    const parcels = createParcelClient({ url: "/parcels", fetch: (url, init) => ask(url, init) });

    expect(await parcels.revise(idOf(made), { state: "toString" })).toEqual({
      kind: "not_a_move",
      field: "state",
      from: "__proto__",
      moves: ["constructor"],
    });
    expect(await parcels.revise(idOf(made), { state: "constructor" })).toMatchObject({
      kind: "revised",
    });
    expect(await parcels.revise(idOf(made), { label: "Maps" })).toMatchObject({
      kind: "revised",
      record: { state: "constructor" },
    });
  });

  it("holds a state said in Zod, whose default the validator fills in", async () => {
    const { send } = await begun();
    const made = await send(undefined, "POST", "/stages", { name: "Standing desks" });
    const at = `/stages/${idOf(made)}`;

    expect(made.status).toBe(201);
    expect(wordOf(made, "stage")).toBe("idea");
    expect(await send(undefined, "POST", "/stages", { name: "Hats", stage: "trial" })).toEqual(
      unstarted("stage", "idea"),
    );
    expect(await send(undefined, "PATCH", at, { stage: "kept" })).toEqual(
      notAMove("stage", "idea", ["trial", "dropped"]),
    );
    expect((await send(undefined, "PATCH", at, { stage: "trial" })).status).toBe(200);
    // A replace that leaves it out asks for "idea", and nothing leads back there.
    expect(await send(undefined, "PUT", at, { name: "Standing desks" })).toEqual(
      notAMove("stage", "trial", ["kept", "dropped"]),
    );
    expect((await send(undefined, "PUT", at, { name: "Desks", stage: "kept" })).status).toBe(200);
    expect(await send(undefined, "PATCH", at, { stage: "dropped" })).toEqual(
      notAMove("stage", "kept", []),
    );
  });
});

const SERVER_URL = process.env["GOLDEN_DATABASE_URL"];
const SCHEMA = "golden_moved";

// Two writes under way at once, which a database in this process never has:
// it has one connection. CI names a server.
describe.skipIf(SERVER_URL === undefined || SERVER_URL === "")(
  "two moves of one record at once, in a Postgres server",
  () => {
    const pool = new Pool({
      ...(SERVER_URL === undefined ? {} : { connectionString: SERVER_URL }),
      options: `-c search_path=${SCHEMA}`,
    });

    beforeAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`);
      await pool.query(
        await readFile(
          new URL("../moved/hono/migrations/0001_create_tables.sql", import.meta.url),
          "utf8",
        ),
      );
    });

    afterAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade`);
      await pool.end();
    });

    it("makes one of them, and tells the other where the record now is", async () => {
      const send = sending(onHono(postgresRepositories(pool)));
      const rounds = await Array.from({ length: 12 }).reduce<Promise<readonly (readonly Sent[])[]>>(
        async (before) => {
          const done = await before;
          const { at } = await claimed(send, "boss", "submitted");
          // Both listed from "submitted", and neither from the other.
          const both = await Promise.all([
            send("boss", "PATCH", at, { status: "approved" }),
            send("boss", "PATCH", at, { status: "rejected" }),
          ]);
          const stored = wordOf(await send("boss", "GET", at));
          const [won] = both.filter((answer) => answer.status === 200);
          const [lost] = both.filter((answer) => answer.status !== 200);

          // Never both: the second is asked again of the record the first wrote.
          expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
          expect(wordOf(won ?? CHANGED)).toBe(stored);
          expect(lost).toEqual(
            notAMove("status", String(stored), stored === "rejected" ? ["draft"] : []),
          );

          return [...done, both];
        },
        Promise.resolve([]),
      );

      expect(rounds).toHaveLength(12);
    });
  },
);
