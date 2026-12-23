import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { Validator } from "@seriousme/openapi-schema-validator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  createApp as createExpressApp,
  memoryRepositories as memoryForExpress,
} from "../followed/express/src/app";
import { appRoutes, memoryRepositories as memoryForFastify } from "../followed/fastify/src/app";
import {
  createApp,
  memoryRepositories,
  openApi,
  postgresRepositories,
} from "../followed/hono/src/app";
import type {
  Audit,
  AuditEntry,
  Caller,
  Following,
  Identify,
  Repositories,
} from "../followed/hono/src/app";
import { createMessageClient } from "../followed/hono/src/messages";
import type { Message, MessageFollowEvent, SqlClient } from "../followed/hono/src/messages";
import {
  createMemoryNoticeRepository,
  createNoticeClient,
  createNoticeHandlers,
  createPostgresNoticeRepository,
} from "../followed/open/src/notices";
import type { Ask } from "./serving";
import { listening, registered } from "./serving";

// A list that is followed (followed/, made by `formation sync`): messages in
// threads, where a caller is given the messages of the threads they are in and
// has to hold a role to be given any, and where reads are put on record.
//
// What is under test is what a stream could get wrong that a page cannot. A page
// is asked for once and answered once. A stream is asked for once and answered
// for a quarter of an hour, during which its caller can lose a role, a thread or
// a token. So most cases open one, change something, let the server take another
// turn, and look at every byte that came.
//
// Every case runs on all three frameworks, over HTTP where the framework has no
// other way to be asked, because each of them hands a stream on in its own way.
// Which records are found by which turn is held for any order of writes in
// `laws/following.test.ts`, and here only over a database.
//
// Nothing sleeps. A turn begins when a case lets it (`time`).

const EVENTS = { accept: "text/event-stream" } as const;

type Time = Readonly<{
  /** Lets the wait before the next turn end, now or as soon as it is begun. */
  turn: () => void;
  /** Ends the life of every connection that is open. */
  end: () => void;
  /** Settles when a wait is given up, which is how a connection ends. */
  over: Promise<void>;
  following: Following;
}>;

const time = (now?: () => number): Time => {
  const turns = { allowed: 0 };
  const waiting = new Set<Readonly<{ milliseconds: number; go: () => void }>>();
  const ended = new Set<() => void>();
  const over = new Promise<void>((resolve) => ended.add(resolve));
  const isTurn = ({ milliseconds }: Readonly<{ milliseconds: number }>): boolean =>
    milliseconds < 60_000;

  return {
    turn: () => {
      const [next] = [...waiting].filter(isTurn);

      if (next === undefined) turns.allowed += 1;
      else next.go();
    },
    end: () => [...waiting].filter((one) => !isTurn(one)).forEach(({ go }) => go()),
    over,
    following: {
      ...(now === undefined ? {} : { now }),
      wait: (milliseconds, signal) =>
        new Promise((resolve) => {
          if (isTurn({ milliseconds }) && turns.allowed > 0) {
            turns.allowed -= 1;

            return resolve();
          }

          const one = {
            milliseconds,
            go: () => {
              waiting.delete(one);
              resolve();
            },
          };

          waiting.add(one);
          signal.addEventListener("abort", () => {
            one.go();
            ended.forEach((resolve) => resolve());
          });
        }),
    },
  };
};

type Given = Readonly<{
  audit?: Audit;
  following: Following;
}>;

const quiet: Audit = () => undefined;

const ADA: Caller = { kind: "identified", subject: "ada", roles: ["reader"] };
const EVE: Caller = { kind: "identified", subject: "eve", roles: ["reader"] };

/** Who is known, by the name they send. Changed by a case whose caller changes. */
const people = () => {
  const known = new Map<string, Caller>([
    ["ada", ADA],
    ["eve", EVE],
  ]);
  const identify: Identify = async (header) =>
    known.get(header("authorization") ?? "") ?? { kind: "anonymous" };

  return { known, identify };
};

type Framework = Readonly<{
  name: string;
  /** The framework's own app's repositories, in memory. */
  memory: () => Repositories;
  serve: (repositories: Repositories, given: Given, identify: Identify) => Promise<Ask>;
}>;

const INFO = { title: "Followed", version: "1.0.0" };

// The three projects are one but for `api`, and so are their repositories, but
// for a symbol each module makes for itself. So each app is only ever handed what
// its own module made, and the three are given one type here.
const FRAMEWORKS: readonly Framework[] = [
  {
    name: "on Hono",
    memory: memoryRepositories,
    serve: async (repositories, { audit = quiet, following }, identify) => {
      const app = createApp(repositories, INFO, identify, audit, following);

      return async (path, init) => app.request(path, init);
    },
  },
  {
    name: "on Express",
    memory: () => memoryForExpress() as unknown as Repositories,
    serve: (repositories, { audit = quiet, following }, identify) =>
      listening(
        createExpressApp(
          repositories as unknown as ReturnType<typeof memoryForExpress>,
          INFO,
          identify,
          audit,
          following,
        ),
      ),
  },
  {
    name: "on Fastify",
    memory: () => memoryForFastify() as unknown as Repositories,
    serve: (repositories, { audit = quiet, following }, identify) =>
      registered("", async (app) => {
        await app.register(
          appRoutes(
            repositories as unknown as ReturnType<typeof memoryForFastify>,
            INFO,
            identify,
            audit,
            following,
          ),
        );
      }),
  },
];

type Stream = Readonly<{
  status: number;
  headers: Headers;
  /** What comes next, or `undefined` where the connection was closed in order. */
  next: () => Promise<string | undefined>;
  hangUp: () => Promise<void>;
}>;

const streamed = (answer: Response): Stream => {
  const reader = answer.body?.getReader();
  const decoder = new TextDecoder();

  // Before the app is closed, which waits for whoever is still connected.
  onTestFinished(async () => {
    await reader?.cancel().catch(() => undefined);
  });

  return {
    status: answer.status,
    headers: answer.headers,
    next: async () => {
      const chunk = await reader?.read();

      return chunk === undefined || chunk.done
        ? undefined
        : decoder.decode(chunk.value, { stream: true });
    },
    hangUp: async () => {
      await reader?.cancel();
    },
  };
};

const as = (caller: string): Readonly<{ authorization: string }> => ({ authorization: caller });

/** Opens a stream of the messages, as somebody. */
const followed = async (ask: Ask, caller: string, query = ""): Promise<Stream> =>
  streamed(await ask(`/messages${query}`, { headers: { ...EVENTS, ...as(caller) } }));

const post = async (ask: Ask, caller: string, path: string, body: unknown): Promise<string> => {
  const answer = await ask(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...as(caller) },
    body: JSON.stringify(body),
  });

  expect(answer.status).toBe(201);

  return ((await answer.json()) as Readonly<{ id: string }>).id;
};

/** What the messages in some text say, in the order they came. */
const bodiesIn = (text: string | undefined): readonly string[] =>
  [...(text ?? "").matchAll(/^data: (\{.*"body".*\})$/gm)].map(
    ([, data]) => (JSON.parse(data ?? "") as Message).body,
  );

const placesIn = (text: string | undefined): readonly string[] =>
  [...(text ?? "").matchAll(/^id: (.*)$/gm)].map(([, place]) => place ?? "");

const NOTHING = ":\n\n";

describe.each(FRAMEWORKS)("a list that is followed, $name", ({ name, memory, serve }) => {
  /** An app with a thread of Ada's and one of Eve's, and a way to ask it things. */
  const started = async (given: Partial<Given & { repositories: Repositories }> = {}) => {
    const { turn, end, over, following } = time();
    const { known, identify } = people();
    const repositories = given.repositories ?? memory();
    const asked = vi.fn(repositories.messages.follow);
    const ask = await serve(
      { ...repositories, messages: { ...repositories.messages, follow: asked } },
      { ...given, following: { ...following, ...given.following } },
      identify,
    );
    const threadOf = (caller: string) =>
      post(ask, caller, "/threads", { subject: "Night shift", members: [caller] });
    const [hers, eves] = [await threadOf("ada"), await threadOf("eve")];
    const say = (caller: string, body: string) =>
      post(ask, caller, "/messages", { threadId: caller === "ada" ? hers : eves, body });

    return { ask, known, asked, repositories, turn, end, over, say };
  };

  it("is sent as the same bytes: what there is, that it is current, and what is new", async () => {
    const AT = Date.UTC(2026, 4, 1, 12);
    const THREAD = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";
    const message = (id: number, body: string, stamp: number): Message => ({
      id: `00000000-0000-4000-8000-00000000000${id}`,
      threadId: THREAD,
      body,
      author: "ada",
      createdAt: new Date(stamp).toISOString(),
    });
    const kept = new Set([
      message(1, 'Two\nlines, "quoted", \u2028 and :', AT - 90_000),
      message(2, "ä 漢 \u{1F600}", AT),
    ]);
    const repositories = memory();
    const { turn, following } = time(() => AT);
    const ask = await serve(
      { ...repositories, messages: { ...repositories.messages, follow: async () => [...kept] } },
      { following },
      people().identify,
    );
    const stream = await followed(ask, "ada");
    const first = (await stream.next()) ?? "";

    turn();
    expect(await stream.next()).toBe(NOTHING);
    kept.add(message(3, "New", AT));
    turn();

    const second = (await stream.next()) ?? "";
    const [one = "", two = ""] = placesIn(first);
    const [three = ""] = placesIn(second);

    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(stream.headers.get("cache-control")).toBe("no-store");
    expect(stream.headers.get("x-accel-buffering")).toBe("no");
    expect(first).toBe(
      [
        ": open\n\n",
        `id: ${one}\ndata: {"id":"00000000-0000-4000-8000-000000000001","threadId":"${THREAD}","body":"Two\\nlines, \\"quoted\\", \u2028 and :","author":"ada","createdAt":"2026-05-01T11:58:30.000Z"}\n\n`,
        `id: ${two}\ndata: {"id":"00000000-0000-4000-8000-000000000002","threadId":"${THREAD}","body":"ä 漢 \u{1F600}","author":"ada","createdAt":"2026-05-01T12:00:00.000Z"}\n\n`,
        "event: current\ndata: {}\n\n",
      ].join(""),
    );
    expect(second).toBe(
      `id: ${three}\ndata: {"id":"00000000-0000-4000-8000-000000000003","threadId":"${THREAD}","body":"New","author":"ada","createdAt":"2026-05-01T12:00:00.000Z"}\n\n`,
    );
    // A place is one line of plain letters, whatever the record says.
    expect([one, two, three].every((place) => /^[A-Za-z0-9_-]+$/.test(place))).toBe(true);
    // Half a minute after a record that is settled, and for one that is not, after
    // what is: so that going on half a minute before the place misses nothing.
    expect(
      [one, two, three].map((place) => JSON.parse(Buffer.from(place, "hex").toString()) as unknown),
    ).toEqual([
      [null, "00000000-0000-4000-8000-000000000001", "2026-05-01T11:59:00.000Z"],
      [null, "00000000-0000-4000-8000-000000000002", "2026-05-01T11:59:59.999Z"],
      [null, "00000000-0000-4000-8000-000000000003", "2026-05-01T11:59:59.999Z"],
    ]);
    await stream.hangUp();
  });

  it("tells a caller nothing of a record that is not theirs", async () => {
    const { ask, say, turn } = await started();

    await say("eve", "Hidden");

    const stream = await followed(ask, "ada");

    expect(await stream.next()).toBe(": open\n\nevent: current\ndata: {}\n\n");
    await say("eve", "Hidden too");
    turn();
    // Not a byte more or less than a turn in which nothing happened at all.
    expect(await stream.next()).toBe(NOTHING);
    await say("eve", "And again");
    await say("ada", "Shown");
    turn();
    expect(bodiesIn(await stream.next())).toEqual(["Shown"]);
    await stream.hangUp();
  });

  it("stops telling a caller who has left the thread", async () => {
    const { ask, turn } = await started();
    const thread = await post(ask, "ada", "/threads", {
      subject: "Both",
      members: ["ada", "eve"],
    });

    await post(ask, "ada", "/messages", { threadId: thread, body: "Before" });

    const stream = await followed(ask, "ada");

    expect(bodiesIn(await stream.next())).toEqual(["Before"]);

    const left = await ask(`/threads/${thread}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...as("eve") },
      body: JSON.stringify({ members: ["eve"] }),
    });

    expect(left.status).toBe(200);
    await post(ask, "eve", "/messages", { threadId: thread, body: "After" });
    turn();
    expect(await stream.next()).toBe(NOTHING);
    await stream.hangUp();
  });

  it.each([
    { what: "whose token has expired", then: { kind: "anonymous" } },
    { what: "who has lost the role", then: { ...ADA, roles: [] } },
    { what: "who has become somebody else", then: EVE },
  ] satisfies readonly Readonly<{ what: string; then: Caller }>[])(
    "closes on a caller $what, and does not ask the repository again",
    async ({ then }) => {
      const { ask, say, known, asked, turn } = await started();
      const stream = await followed(ask, "ada");

      await stream.next();
      known.set("ada", then);
      await say("eve", "Not for you");

      const before = asked.mock.calls.length;

      turn();
      expect(await stream.next()).toBeUndefined();
      expect(asked.mock.calls.length).toBe(before);
    },
  );

  it("asks as the caller, and never for more than a page", async () => {
    const { ask, asked, turn } = await started();
    const stream = await followed(ask, "ada", "?body=x");

    await stream.next();
    turn();
    await stream.next();
    expect(asked.mock.calls.map(([subject]) => subject)).toEqual(["ada", "ada"]);
    expect(asked.mock.calls[1]?.[1]).toMatchObject({ limit: 200, filter: { body: "x" } });
    await stream.hangUp();
  });

  it("sends a long list whole, a page at a time, before it says it is current", async () => {
    const { ask, repositories } = await started();
    const [thread] = (await repositories.threads.list("ada", { limit: 1, offset: 0 })).items;

    await repositories.messages.createAll(
      "ada",
      Array.from({ length: 450 }, (_, at) => ({ threadId: thread?.id ?? "", body: `${at}` })),
    );

    const stream = await followed(ask, "ada");
    const until = async (text: string): Promise<string> =>
      text.includes("event: current")
        ? text
        : until(`${text}${(await stream.next()) ?? "event: current"}`);
    const text = await until("");

    expect(new Set(bodiesIn(text)).size).toBe(450);
    expect(bodiesIn(text)).toHaveLength(450);
    await stream.hangUp();
  });

  it("goes on from the place an event gave, and from a page's own", async () => {
    const { ask, say, turn } = await started();

    await say("ada", "One");
    await say("ada", "Two");

    const stream = await followed(ask, "ada");
    const [, second = ""] = placesIn(await stream.next());

    await stream.hangUp();
    await say("ada", "Three");

    const again = await followed(ask, "ada", `?after=${second}`);

    // All made within half a minute of the place, so all of them are told again.
    // Two made in one millisecond are listed by their keys, so in either order.
    expect([...bodiesIn(await again.next())].sort()).toEqual(["One", "Three", "Two"]);
    turn();
    await again.hangUp();

    const page = await ask("/messages?limit=1", { headers: as("ada") });
    const { next } = (await page.json()) as Readonly<{ next: string }>;
    const on = await followed(ask, "ada", `?after=${next}`);

    expect(on.status).toBe(200);
    expect(bodiesIn(await on.next())).toContain("Three");
    await on.hangUp();
  });

  it("puts each batch on record before it is sent, and an empty one not at all", async () => {
    const entries: AuditEntry[] = [];
    const held = new Set<() => void>();
    const reached = new Set<() => void>();
    const { ask, say, turn } = await started({
      audit: (entry) => {
        if (entry.operation !== "list") return undefined;

        entries.push(entry);
        [...reached].forEach((go) => go());

        return new Promise<void>((resolve) => held.add(resolve));
      },
    });
    const recorded = () =>
      new Promise<void>((resolve) => {
        reached.add(resolve);
      });
    const letOn = () => {
      [...held].forEach((go) => go());
      held.clear();
      reached.clear();
    };
    /** Whether something has happened by the time the app has answered somebody else. */
    const settled = async (what: Promise<unknown>): Promise<boolean> => {
      const state = { done: false };

      void what.then(() => {
        state.done = true;
      });
      await ask("/health");

      return state.done;
    };

    await say("ada", "One");

    const opened = recorded();
    const opening = followed(ask, "ada");

    await opened;
    expect(await settled(opening)).toBe(false);
    letOn();

    const stream = await opening;

    expect(bodiesIn(await stream.next())).toEqual(["One"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
    await say("ada", "Two");

    const told = recorded();
    const next = stream.next();

    turn();
    await told;
    expect(await settled(next)).toBe(false);
    letOn();
    expect(bodiesIn(await next)).toEqual(["Two"]);
    expect(entries).toMatchObject([
      { resource: "messages", operation: "list", caller: ADA, status: 200, returned: 1 },
      { resource: "messages", operation: "list", caller: ADA, status: 200, returned: 1 },
    ]);
    // One request, however many batches it is answered with.
    expect(entries[0]?.request).toBe(entries[1]?.request);
    await stream.hangUp();
  });

  it("is cut off, with the record unsent, where a batch cannot be put on record", async () => {
    const failing = { now: false };
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { ask, say, turn } = await started({
      audit: async () => {
        if (failing.now) throw new Error("The disk is full");
      },
    });
    const stream = await followed(ask, "ada");

    await stream.next();
    await say("ada", "Never on record");
    failing.now = true;
    turn();

    const rest = await stream.next().catch(() => "cut");

    expect(rest).toBe("cut");
    expect(said.mock.calls.flat().map(String).join(" ")).toContain("The disk is full");
    failing.now = true;
    // And one that cannot be put on record to begin with is not begun.
    expect((await followed(ask, "ada")).status).toBe(500);
    said.mockRestore();
  });

  it("refuses what is no part of a list that is followed, as any answer is refused", async () => {
    const { ask, asked, known } = await started();
    const refused = await ask("/messages?sort=body&limit=5&nope=1&after=zz", {
      headers: { ...EVENTS, ...as("ada") },
    });
    const { issues } = (await refused.json()) as Readonly<{
      issues: readonly Readonly<{ path: string }>[];
    }>;

    known.set("ada", { ...ADA, roles: [] });
    expect(refused.status).toBe(422);
    expect(issues.map(({ path }) => path).sort()).toEqual(["after", "limit", "nope", "sort"]);
    expect((await followed(ask, "nobody")).status).toBe(401);
    expect((await followed(ask, "ada")).status).toBe(403);
    expect(asked).not.toHaveBeenCalled();
  });

  it("opens no stream for a HEAD, nor for a client that takes anything", async () => {
    const { ask, asked, turn } = await started();
    const head = await ask("/messages", { method: "HEAD", headers: { ...EVENTS, ...as("ada") } });
    const any = await ask("/messages", { headers: { accept: "*/*", ...as("ada") } });

    turn();
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toContain("application/json");
    expect(await head.text()).toBe("");
    expect(await any.json()).toMatchObject({ items: [], total: 0 });
    expect(asked).not.toHaveBeenCalled();
  });

  it("holds six of a caller's at once, and gives a place up when one hangs up", async () => {
    const { ask, over } = await started();
    const open = await Promise.all(Array.from({ length: 6 }, () => followed(ask, "ada")));
    const seventh = await ask("/messages", { headers: { ...EVENTS, ...as("ada") } });

    expect(open.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(seventh.status).toBe(429);
    expect(seventh.headers.get("retry-after")).toBe("5");
    expect(await seventh.json()).toEqual({ error: "too_many" });

    // Somebody else's are counted apart.
    const other = await followed(ask, "eve");

    expect(other.status).toBe(200);
    await open[0]?.next();
    await open[0]?.hangUp();
    await over;

    const instead = await followed(ask, "ada");

    expect(instead.status).toBe(200);
    await Promise.all([...open.slice(1), other, instead].map(({ hangUp }) => hangUp()));
  });

  // In process there is no connection to lose, so Hono is not asked.
  it.skipIf(name === "on Hono")(
    "gives a place up where its caller left before the first statement was answered",
    async () => {
      const repositories = memory();
      const reached = new Set<() => void>();
      const held = new Set<() => void>();
      const asked = new Promise<void>((resolve) => reached.add(resolve));
      const { ask, over } = await started({
        repositories: {
          ...repositories,
          messages: {
            ...repositories.messages,
            follow: async (...query) => {
              reached.forEach((go) => go());
              await new Promise<void>((resolve) => held.add(resolve));

              return repositories.messages.follow(...query);
            },
          },
        },
      });
      const leaving = new AbortController();
      const answer = ask("/messages", {
        headers: { ...EVENTS, ...as("ada") },
        signal: leaving.signal,
      }).catch(() => "left");

      await asked;
      leaving.abort();
      expect(await answer).toBe("left");
      // The app has heard of it by the time it has answered somebody else.
      await ask("/health");
      held.forEach((go) => go());
      await over;
    },
  );

  it("is closed in order when its life is over, and when the process is leaving", async () => {
    const leaving = new AbortController();
    const { ask, end } = await started({ following: { leaving: leaving.signal } });
    const first = await followed(ask, "ada");

    await first.next();
    end();
    expect(await first.next()).toBeUndefined();

    const second = await followed(ask, "ada");

    await second.next();
    leaving.abort();
    expect(await second.next()).toBeUndefined();

    // Asked of a process that is already on its way out: opened, and closed.
    const third = await followed(ask, "ada");

    expect(await third.next()).toBe(": open\n\nevent: current\ndata: {}\n\n");
    expect(await third.next()).toBeUndefined();
  });

  it("answers a failure of the repository as one, and cuts off a stream that meets one", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const repositories = memory();
    const failing = { now: false };
    const { ask, turn } = await started({
      repositories: {
        ...repositories,
        messages: {
          ...repositories.messages,
          follow: async (...asked) => {
            if (failing.now) throw new Error("No database");

            return repositories.messages.follow(...asked);
          },
        },
      },
    });
    const stream = await followed(ask, "ada");

    await stream.next();
    failing.now = true;
    turn();
    expect(await stream.next().catch(() => "cut")).toBe("cut");
    // Seven, so that one that kept its place after failing would show.
    const statuses = await Array.from({ length: 7 }).reduce<Promise<readonly number[]>>(
      async (before) => [...(await before), (await followed(ask, "ada")).status],
      Promise.resolve([]),
    );

    expect(new Set(statuses)).toEqual(new Set([500]));
    said.mockRestore();
  });
});

const THREAD = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

/** An app over a database, with one thread of Ada's, and a way to let it take a turn. */
const overDatabase = (client: SqlClient) => {
  const { turn, following } = time();
  const app = createApp(postgresRepositories(client), INFO, people().identify, quiet, following);

  return { ask: (async (path, init) => app.request(path, init)) satisfies Ask, turn };
};

const TABLES = new URL("../followed/hono/migrations/0001_create_tables.sql", import.meta.url);

describe("a list that is followed, in Postgres", () => {
  const database = new PGlite();
  /** A message stamped some seconds ago, as a write that began then would have been. */
  const written = (body: string, secondsAgo: number) =>
    database.query(
      `insert into "messages" ("thread_id", "body", "author", "created_at")
       values ($1, $2, 'ada', now() - make_interval(secs => $3))`,
      [THREAD, body, secondsAgo],
    );

  beforeAll(async () => {
    await database.exec(await readFile(TABLES, "utf8"));
    await database.exec(
      await readFile(new URL("../followed/open/src/notices/table.sql", import.meta.url), "utf8"),
    );
    await database.query(
      `insert into "threads" ("id", "subject", "members") values ($1, 'x', $2)`,
      [THREAD, ["ada"]],
    );
  });

  afterAll(() => database.close());

  it("sends a record that turned up behind one already sent, for thirty seconds", async () => {
    const { ask, turn } = overDatabase(database);

    await written("Long ago", 3_600);
    await written("Just now", 0);

    const stream = await followed(ask, "ada");

    expect(bodiesIn(await stream.next())).toEqual(["Long ago", "Just now"]);
    await written("Ten seconds late", 10);
    turn();
    expect(bodiesIn(await stream.next())).toEqual(["Ten seconds late"]);
    // What is promised ends at thirty, and the README says so.
    await written("Forty seconds late", 40);
    turn();
    expect(await stream.next()).toBe(NOTHING);
    await written("On time", 0);
    turn();
    expect(bodiesIn(await stream.next())).toEqual(["On time"]);
  });

  // The other form a stamp is held in: a `Date`, with a second stamp after it in the
  // list's order that a record may be without.
  it("follows a list whose records hold a date as a `Date`", async () => {
    const { turn, following } = time();
    const handlers = createNoticeHandlers(
      createPostgresNoticeRepository(database),
      undefined,
      following,
    );
    const insert = (text: string, inserted: string) =>
      database.query(
        `insert into "notices" ("text", "inserted_at") values ($1, ${inserted}) returning "id"`,
        [text],
      );

    await insert("One", "null");
    await insert("Two", "now()");

    const answer = await handlers.follow("/", { request: "a" });

    if (!("events" in answer)) throw new Error("Not followed");

    const stream = streamed(new Response(answer.events));
    const textsIn = (text: string | undefined) =>
      [...(text ?? "").matchAll(/"text":"(\w+)"/g)].map(([, said]) => said);
    const first = await stream.next();

    // By their keys where they were made in one millisecond, so in either order.
    expect(textsIn(first).sort()).toEqual(["One", "Two"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
    await insert("Three", "null");
    turn();
    expect(textsIn(await stream.next())).toEqual(["Three"]);

    const [, after = ""] = placesIn(first);
    const again = await handlers.follow(`/?after=${after}`, { request: "b" });

    if (!("events" in again)) throw new Error("Not followed");

    expect(textsIn(await streamed(new Response(again.events)).next()).sort()).toEqual([
      "One",
      "Three",
      "Two",
    ]);
  });
});

const SERVER_URL = process.env["GOLDEN_DATABASE_URL"];
const SCHEMA = "golden_followed";

// Two writes under way at once are what the window is for, and a database in this
// process has one connection and so never two. CI names a server.
describe.skipIf(SERVER_URL === undefined || SERVER_URL === "")(
  "a list that is followed, in a Postgres server",
  () => {
    const pool = new Pool({
      ...(SERVER_URL === undefined ? {} : { connectionString: SERVER_URL }),
      options: `-c search_path=${SCHEMA}`,
    });

    beforeAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`);
      await pool.query(await readFile(TABLES, "utf8"));
      await pool.query(`insert into "threads" ("id", "subject", "members") values ($1, 'x', $2)`, [
        THREAD,
        ["ada"],
      ]);
    });

    afterAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade`);
      await pool.end();
    });

    it("sends a record whose write began before another's and ended after it", async () => {
      const { ask, turn } = overDatabase(pool);
      const slow = await pool.connect();
      const say = `insert into "messages" ("thread_id", "body", "author") values ($1, $2, 'ada')`;
      const stream = await followed(ask, "ada");

      await stream.next();

      try {
        await slow.query("begin");
        await slow.query(say, [THREAD, "Began first"]);
        await pool.query(say, [THREAD, "Began second"]);
        turn();
        expect(bodiesIn(await stream.next())).toEqual(["Began second"]);
        await slow.query("commit");
      } finally {
        slow.release();
      }

      turn();
      expect(bodiesIn(await stream.next())).toEqual(["Began first"]);
      turn();
      expect(await stream.next()).toBe(NOTHING);

      const page = (await (await ask("/messages", { headers: as("ada") })).json()) as Readonly<{
        items: readonly Message[];
      }>;

      // The order they are listed in is not the order they were seen in.
      expect(page.items.map(({ body }) => body)).toEqual(["Began first", "Began second"]);
    });
  },
);

describe("a process that holds followed lists", () => {
  it("holds two hundred of a resource, with nobody named, and listens for the end of each", async () => {
    const warned = vi.fn();
    const leaving = new AbortController();
    const { following } = time();

    process.on("warning", warned);
    onTestFinished(() => void process.off("warning", warned));

    const handlers = createNoticeHandlers(createMemoryNoticeRepository(), undefined, {
      ...following,
      leaving: leaving.signal,
    });
    const answers = await Promise.all(
      Array.from({ length: 201 }, (_, at) => handlers.follow("/", { request: `${at}` })),
    );
    const last = answers[200];

    expect(answers.slice(0, 200).every((answer) => "events" in answer)).toBe(true);
    expect(last).toEqual({ status: 503, body: { error: "busy" }, retryAfter: 5 });
    leaving.abort();

    const room = await handlers.follow("/", { request: "after" });

    expect(room.status).toBe(200);
    // Node warns of a listener that is never taken away, on its next turn.
    await new Promise((resolve) => setImmediate(resolve));
    expect(warned).not.toHaveBeenCalled();
  });

  it("lets four statements through at a time, whichever list they are for", async () => {
    const { identify } = people();
    const { following } = time();
    const repositories = memoryRepositories();
    const counted = { now: 0, most: 0 };
    const waiting = new Set<() => void>();
    const app = createApp(
      {
        ...repositories,
        messages: {
          ...repositories.messages,
          follow: async () => {
            counted.now += 1;
            counted.most = Math.max(counted.most, counted.now);
            await new Promise<void>((resolve) => waiting.add(resolve));
            counted.now -= 1;

            return [];
          },
        },
      },
      INFO,
      identify,
      quiet,
      following,
    );
    const ask: Ask = async (path, init) => app.request(path, init);
    const all = Promise.all(
      ["ada", "ada", "ada", "ada", "eve", "eve", "eve"].map((caller) => followed(ask, caller)),
    );
    const letAll = async (rounds: number): Promise<void> => {
      if (rounds === 0) return;

      await new Promise((resolve) => setImmediate(resolve));
      [...waiting].forEach((go) => go());
      waiting.clear();

      return letAll(rounds - 1);
    };

    await letAll(20);
    expect((await all).map(({ status }) => status)).toEqual(Array.from({ length: 7 }, () => 200));
    expect(counted.most).toBe(4);
  });

  it("is described by a valid document, with the events and the two refusals in it", async () => {
    const document = JSON.parse(JSON.stringify(openApi(INFO))) as Readonly<{
      paths: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    }>;

    expect((await new Validator().validate(document)).valid).toBe(true);
    expect(document.paths["/messages"]?.["get"]).toMatchObject({
      responses: {
        "200": { content: { "text/event-stream": { schema: { type: "string" } } } },
        "429": { headers: { "Retry-After": {} } },
        "503": { headers: { "Retry-After": {} } },
      },
    });
    expect(JSON.stringify(document.paths["/threads"])).not.toContain("event-stream");
  });
});

describe("the client of a list that is followed", () => {
  const RECORD: Message = {
    id: THREAD,
    threadId: THREAD,
    body: "Zoë: 漢\n\n\u{1F600}\r\n\u2028",
    author: "ada",
    createdAt: "2026-05-01T12:00:00.000Z",
  };
  const TEXT = [
    ": open\n\n",
    `id: a1\ndata: ${JSON.stringify(RECORD)}\n\n`,
    ":\n\n",
    `id: a2\ndata: ${JSON.stringify({ ...RECORD, body: "" })}\n\n`,
    "event: current\ndata: {}\n\n",
    "event: later\ndata: of a kind there is not yet\n\n",
  ].join("");
  const TOLD: readonly MessageFollowEvent[] = [
    { kind: "record", record: RECORD, after: "a1" },
    { kind: "record", record: { ...RECORD, body: "" }, after: "a2" },
    { kind: "current" },
  ];

  /** A client of a service that answers with these pieces, and then does as it is told. */
  const answering = (
    pieces: readonly Uint8Array[],
    then: "ends" | "fails" | "waits" = "ends",
    init: ResponseInit = { headers: { "content-type": "text/event-stream; charset=utf-8" } },
  ) => {
    const left = pieces[Symbol.iterator]();
    const cancelled = vi.fn();
    const events = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          const next = left.next();

          if (next.done !== true) return controller.enqueue(next.value);
          if (then === "ends") return controller.close();
          if (then === "fails") return controller.error(new Error("Connection reset"));

          return new Promise(() => undefined);
        },
        cancel: cancelled,
      },
      { highWaterMark: 0 },
    );
    const asked = vi.fn(async (_url: string, _init?: RequestInit) => new Response(events, init));

    return { client: createMessageClient({ url: "/messages", fetch: asked }), asked, cancelled };
  };
  const heard = () => {
    const events: MessageFollowEvent[] = [];

    return { events, onEvent: (event: MessageFollowEvent) => void events.push(event) };
  };
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
  const oneByOne = (all: Uint8Array): readonly Uint8Array[] =>
    [...all].map((byte) => Uint8Array.of(byte));

  it.each([
    { how: "whole", pieces: [bytes(TEXT)] },
    // Inside a character, and between the two ends of a line.
    { how: "a byte at a time", pieces: oneByOne(bytes(TEXT)) },
    {
      how: "with its lines ended by CR LF, a byte at a time",
      pieces: oneByOne(bytes(TEXT.replaceAll("\n", "\r\n"))),
    },
    { how: "with its lines ended by CR", pieces: [bytes(`${TEXT.replaceAll("\n", "\r")}\r`)] },
  ])("reads the same events $how", async ({ pieces }) => {
    const { client, asked } = answering(pieces);
    const { events, onEvent } = heard();

    expect(await client.follow({ after: "a0", filter: { threadId: THREAD } }, onEvent)).toEqual({
      kind: "ended",
      after: "a2",
    });
    expect(events).toEqual(TOLD);
    expect(asked.mock.calls[0]?.[0]).toBe(`/messages?after=a0&threadId=${THREAD}`);
    expect(asked.mock.calls[0]?.[1]?.headers).toMatchObject({ accept: "text/event-stream" });
  });

  it("says a connection that failed was cut, and where to go on from", async () => {
    const { client } = answering([bytes(TEXT.slice(0, -10))], "fails");
    const { events, onEvent } = heard();

    expect(await client.follow({}, onEvent)).toEqual({ kind: "cut", after: "a2" });
    expect(events).toHaveLength(3);
    // Nothing was told, so it is the place it was given, or none.
    expect(await answering([], "fails").client.follow({}, onEvent)).toEqual({ kind: "cut" });
    expect(await answering([], "fails").client.follow({ after: "a0" }, onEvent)).toEqual({
      kind: "cut",
      after: "a0",
    });
  });

  it("waits for each event to be dealt with, and moves on only then", async () => {
    const { client } = answering([bytes(TEXT)]);
    const steps: string[] = [];

    await client.follow({}, async (event) => {
      steps.push(`${event.kind} begins`);
      await new Promise((resolve) => setImmediate(resolve));
      steps.push(`${event.kind} ends`);
    });
    expect(steps).toEqual([
      "record begins",
      "record ends",
      "record begins",
      "record ends",
      "current begins",
      "current ends",
    ]);
  });

  it("rejects with what its caller threw, having hung up", async () => {
    const { client, cancelled } = answering([bytes(TEXT)], "waits");

    await expect(
      client.follow({}, () => {
        throw new Error("Mine");
      }),
    ).rejects.toThrow("Mine");
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("stops when it is told to: before it asks, while it waits, and between two events", async () => {
    const signals = [new AbortController(), new AbortController(), new AbortController()] as const;
    const { events, onEvent } = heard();
    const waiting = answering([bytes(TEXT)], "waits");

    signals[0].abort();
    expect(
      await answering([bytes(TEXT)]).client.follow({ after: "a0" }, onEvent, signals[0].signal),
    ).toEqual({ kind: "stopped", after: "a0" });
    expect(events).toEqual([]);
    expect(
      await waiting.client.follow(
        {},
        (event) => {
          if (event.kind === "current") setImmediate(() => signals[1].abort());
        },
        signals[1].signal,
      ),
    ).toEqual({ kind: "stopped", after: "a2" });
    expect(waiting.cancelled).toHaveBeenCalledOnce();
    expect(
      await answering([bytes(TEXT)]).client.follow(
        {},
        (event) => {
          onEvent(event);
          signals[2].abort();
        },
        signals[2].signal,
      ),
    ).toEqual({ kind: "stopped", after: "a1" });
    expect(events).toHaveLength(1);
  });

  it.each([
    {
      what: "a page, from a service that does not know of following",
      init: { headers: { "content-type": "application/json" } },
      text: `{"items":[],"total":0}`,
      reply: { kind: "unexpected", status: 200 },
    },
    {
      what: "an event that is no record",
      init: { headers: { "content-type": "text/event-stream" } },
      text: "id: a1\ndata: <html>\n\n",
      reply: { kind: "unexpected", status: 200 },
    },
    {
      what: "a refusal of one more",
      init: { status: 429, headers: { "retry-after": "7" } },
      text: `{"error":"too_many"}`,
      reply: { kind: "busy", retryAfter: 7 },
    },
    {
      what: "a refusal whose header a browser does not show",
      init: { status: 503 },
      text: `{"error":"busy"}`,
      reply: { kind: "busy", retryAfter: 5 },
    },
    {
      what: "a gateway's own 503",
      init: { status: 503 },
      text: "<h1>Down</h1>",
      reply: { kind: "unexpected", status: 503 },
    },
    { what: "a 401", init: { status: 401 }, text: "", reply: { kind: "unauthenticated" } },
    { what: "a 403", init: { status: 403 }, text: "", reply: { kind: "forbidden" } },
  ] satisfies readonly Readonly<{
    what: string;
    init: ResponseInit;
    text: string;
    reply: unknown;
  }>[])("answers $what for what it is", async ({ init, text, reply }) => {
    const { events, onEvent } = heard();

    expect(await answering([bytes(text)], "ends", init).client.follow({}, onEvent)).toEqual(reply);
    expect(events).toEqual([]);
  });

  it("follows the real routes, and is told why it may not", async () => {
    const { turn, following } = time();
    const app = createApp(memoryRepositories(), INFO, people().identify, quiet, following);
    const fetching = async (url: string, init?: RequestInit) => app.request(url, init);
    const clientOf = (caller: string) =>
      createMessageClient({ url: "/messages", fetch: fetching, headers: as(caller) });
    const thread = await post(fetching, "ada", "/threads", { subject: "x", members: ["ada"] });
    const client = clientOf("ada");
    const stop = new AbortController();
    const { events, onEvent } = heard();

    await client.create({ threadId: thread, body: "One" });

    const reply = await client.follow(
      { filter: { threadId: thread } },
      async (event) => {
        onEvent(event);

        if (event.kind === "current") {
          await client.create({ threadId: thread, body: "Two" });
          turn();
        }
        if (event.kind === "record" && event.record.body === "Two") stop.abort();
      },
      stop.signal,
    );

    expect(
      events.map((event) => (event.kind === "record" ? event.record.body : "current")),
    ).toEqual(["One", "current", "Two"]);
    expect(reply).toMatchObject({ kind: "stopped", after: expect.any(String) });
    expect(await client.follow({ after: "nowhere" }, onEvent)).toMatchObject({ kind: "invalid" });
    expect(await clientOf("nobody").follow({}, onEvent)).toEqual({ kind: "unauthenticated" });
  });

  it("follows a list nobody has to be known for", async () => {
    const handlers = createNoticeHandlers(createMemoryNoticeRepository());
    const client = createNoticeClient({
      url: "/notices",
      fetch: async (url) => {
        const answer = await handlers.follow(url, { request: "a" });

        return "events" in answer
          ? new Response(answer.events, { headers: { "content-type": "text/event-stream" } })
          : Response.json("body" in answer ? answer.body : null, { status: answer.status });
      },
    });
    const stop = new AbortController();

    expect(await client.follow({}, () => stop.abort(), stop.signal)).toEqual({ kind: "stopped" });
  });
});
