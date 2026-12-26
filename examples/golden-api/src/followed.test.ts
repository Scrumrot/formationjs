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
import { createAlertHandlers } from "../followed/hono/src/alerts";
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
import { createMessageClient, createMessageHandlers } from "../followed/hono/src/messages";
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
// Nothing sleeps. A turn begins when a case lets it (`time`), and so does a look
// before one, by a connection that heard of a new record. Where the times
// themselves are what is asked about, the clock is the test's (`transcripts`).
//
// Three lists, for the three things a followed list can be. A message is not every
// caller's, and its list says `"follow": true`: it is asked for at its turn and at no
// other time, so that a write makes nobody look. An alert is not every caller's
// either, and its list says `"wake": "shows-writes"` beside it: a write ends the wait
// of whoever follows. A notice (`open`) is everybody's, and is woken without asking.

const EVENTS = { accept: "text/event-stream" } as const;

type Time = Readonly<{
  /** Lets the wait before the next turn end, now or as soon as it is begun. */
  turn: () => void;
  /** Lets every connection that heard of a new record look for it, before its turn. */
  wake: () => void;
  /** Ends the life of every connection that is open. */
  end: () => void;
  /** Settles when a wait is given up, which is how a connection ends. */
  over: Promise<void>;
  /** What the app is waiting for by now, and what it has been let, for a case that says where it stopped. */
  held: () => string;
  following: Following;
}>;

const time = (now?: () => number): Time => {
  const turns = { allowed: 0 };
  const waiting = new Set<Readonly<{ milliseconds: number; go: () => void }>>();
  const ended = new Set<() => void>();
  const over = new Promise<void>((resolve) => ended.add(resolve));
  const isTurn = ({ milliseconds }: Readonly<{ milliseconds: number }>): boolean =>
    milliseconds >= 1_000 && milliseconds < 60_000;
  const looks = { allowed: 0 };
  const isLook = ({ milliseconds }: Readonly<{ milliseconds: number }>): boolean =>
    milliseconds < 1_000;

  return {
    turn: () => {
      const [next] = [...waiting].filter(isTurn);

      if (next === undefined) turns.allowed += 1;
      else next.go();
    },
    wake: () => {
      const waits = [...waiting].filter(isLook);

      if (waits.length === 0) looks.allowed += 1;
      else waits.forEach(({ go }) => go());
    },
    end: () => [...waiting].filter((one) => !isTurn(one) && !isLook(one)).forEach(({ go }) => go()),
    over,
    held: () =>
      `It waits for [${[...waiting].map(({ milliseconds }) => Math.round(milliseconds)).join(", ")}] milliseconds, and was let ${looks.allowed} looks and ${turns.allowed} turns it has not taken.`,
    following: {
      ...(now === undefined ? {} : { now }),
      wait: (milliseconds, signal) =>
        new Promise((resolve) => {
          if (isTurn({ milliseconds }) && turns.allowed > 0) {
            turns.allowed -= 1;

            return resolve();
          }
          if (isLook({ milliseconds }) && looks.allowed > 0) {
            looks.allowed -= 1;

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

type Listed = "/messages" | "/alerts";

/** Opens a stream of the messages, or of the alerts, as somebody. */
const followed = async (
  ask: Ask,
  caller: string,
  query = "",
  list: Listed = "/messages",
): Promise<Stream> =>
  streamed(await ask(`${list}${query}`, { headers: { ...EVENTS, ...as(caller) } }));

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

/**
 * What is coming, or a failure that says where the case stopped, where nothing
 * came in ten seconds. For a case that has timed out in CI and on no machine
 * where anybody could watch: a timeout names the case, and not which of its
 * steps the app never answered or what it was waiting for instead.
 */
const inTime = async <Coming>(coming: Promise<Coming>, where: () => string): Promise<Coming> => {
  const came = new AbortController();

  try {
    return await Promise.race([
      coming,
      new Promise<never>((_, refuse) => {
        const timer = setTimeout(
          () => refuse(new Error(`Nothing came in ten seconds. ${where()}`)),
          10_000,
        );

        came.signal.addEventListener("abort", () => clearTimeout(timer));
      }),
    ]);
  } finally {
    came.abort();
  }
};

describe.each(FRAMEWORKS)("a list that is followed, $name", ({ name, memory, serve }) => {
  /** An app with a thread of Ada's and one of Eve's, and a way to ask it things. */
  const started = async (given: Partial<Given & { repositories: Repositories }> = {}) => {
    const { turn, wake, end, over, held, following } = time();
    const { known, identify } = people();
    const repositories = given.repositories ?? memory();
    const asked = vi.fn(repositories.messages.follow);
    const sought = vi.fn(repositories.alerts.follow);
    const ask = await serve(
      {
        ...repositories,
        messages: { ...repositories.messages, follow: asked },
        alerts: { ...repositories.alerts, follow: sought },
      },
      { ...given, following: { ...following, ...given.following } },
      identify,
    );
    const threadOf = (caller: string) =>
      post(ask, caller, "/threads", { subject: "Night shift", members: [caller] });
    const [hers, eves] = [await threadOf("ada"), await threadOf("eve")];
    const say = (caller: string, body: string, list: Listed = "/messages") =>
      post(ask, caller, list, { threadId: caller === "ada" ? hers : eves, body });

    return { ask, known, asked, sought, repositories, turn, wake, end, over, held, say, hers };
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

  // A message is not every caller's, and its list says no more than that it is
  // followed. So nothing a write does reaches a stream: there is no look to let go.
  it("is asked for at its turn and at no other time, where records are kept from some", async () => {
    const { ask, say, turn, wake, asked, hers } = await started();
    const stream = await followed(ask, "ada");

    await stream.next();

    const state = { over: false };
    const next = stream.next().then((text) => {
      state.over = true;

      return text;
    });

    await say("ada", "Now");
    await say("eve", "Hidden");

    const taken = await ask("/messages", {
      method: "POST",
      headers: { "content-type": "text/csv", ...as("ada") },
      body: `threadId,body\r\n${hers},Two\r\n`,
    });

    expect(taken.status).toBe(201);
    // Whatever is let go: nothing was waiting to look.
    wake();
    await ask("/health");
    await ask("/health");
    expect(state.over).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
    turn();
    expect([...bodiesIn(await next)].sort()).toEqual(["Now", "Two"]);
    expect(asked).toHaveBeenCalledTimes(2);
    await stream.hangUp();
  });

  it("sends a record this process stored before the next turn, where its list asked for that", async () => {
    const { ask, say, turn, wake, held, sought, hers } = await started();
    // Timed out twice on Express in CI (2026-12-26), each time alone among the
    // cases around it, and not once in eighty runs under load here. So each step
    // says where it stopped: what the app waits for, and how often it has looked.
    const at = (step: string) => () =>
      `${step}. ${held()} The alerts were asked for ${sought.mock.calls.length} times.`;
    const stream = await inTime(followed(ask, "ada", "", "/alerts"), at("Opening the stream"));

    await inTime(stream.next(), at("What there is to begin with"));

    const next = stream.next();

    await inTime(say("ada", "Now", "/alerts"), at("Storing a record"));
    wake();
    expect(bodiesIn(await inTime(next, at("The record, after a look was let")))).toEqual(["Now"]);

    // A file of them is stored as one, and told of as one.
    const both = stream.next();
    const taken = await inTime(
      ask("/alerts", {
        method: "POST",
        headers: { "content-type": "text/csv", ...as("ada") },
        body: `threadId,body\r\n${hers},Two\r\n${hers},Three\r\n`,
      }),
      at("Storing a file of records"),
    );

    expect(taken.status).toBe(201);
    wake();
    expect(
      [...bodiesIn(await inTime(both, at("The file's records, after a look was let")))].sort(),
    ).toEqual(["Three", "Two"]);
    // And the turn it was waiting for is still to come, with nothing left for it.
    turn();
    expect(await inTime(stream.next(), at("The turn, with nothing in it"))).toBe(NOTHING);
    await inTime(stream.hangUp(), at("Hanging up"));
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

  /**
   * Repositories whose statement for the messages does something first, once a case
   * says what: the moment a caller changes while their statement is under way.
   */
  const interrupted = () => {
    const repositories = memory();
    const asking = { then: (): void => undefined };

    return {
      asking,
      repositories: {
        ...repositories,
        messages: {
          ...repositories.messages,
          follow: async (...query: Parameters<Repositories["messages"]["follow"]>) => {
            asking.then();

            return repositories.messages.follow(...query);
          },
        },
      },
    };
  };
  const NO_LONGER = [
    { what: "whose token has expired", then: { kind: "anonymous" } },
    { what: "who has lost the role", then: { ...ADA, roles: [] } },
    { what: "who has become somebody else", then: EVE },
  ] satisfies readonly Readonly<{ what: string; then: Caller }>[];

  // A statement waits for room for as long as the process is busy, and then for the
  // database. What was asked before it is old by the time its records have come, so
  // it is asked again then, before any of them is put on record or sent.
  it.each(NO_LONGER)(
    "sends nothing a turn found to a caller $what by the time it has come, and puts none on record",
    async ({ then }) => {
      const entries: AuditEntry[] = [];
      const { asking, repositories } = interrupted();
      const { ask, say, known, asked, turn } = await started({
        repositories,
        audit: (entry) => {
          if (entry.operation === "list") entries.push(entry);
        },
      });
      const stream = await followed(ask, "ada");

      await stream.next();
      await say("ada", "Found, and not sent");
      asking.then = () => void known.set("ada", then);
      turn();
      expect(await stream.next()).toBeUndefined();
      // The statement was asked, as her, and what it found is on record nowhere.
      expect(asked).toHaveBeenCalledTimes(2);
      expect(entries.map(({ returned }) => returned)).toEqual([0]);
    },
  );

  it.each(NO_LONGER)(
    "says only that the list is open to a caller $what by the time its first records have come",
    async ({ then }) => {
      const entries: AuditEntry[] = [];
      const { asking, repositories } = interrupted();
      const { ask, say, known } = await started({
        repositories,
        audit: (entry) => {
          if (entry.operation === "list") entries.push(entry);
        },
      });

      await say("ada", "There from the start");
      asking.then = () => void known.set("ada", then);

      const stream = await followed(ask, "ada");

      expect(stream.status).toBe(200);
      expect(await stream.next()).toBe(": open\n\n");
      expect(await stream.next()).toBeUndefined();
      // On record as a list that gave nothing, for whoever asked.
      expect(entries).toMatchObject([
        { resource: "messages", operation: "list", caller: ADA, status: 200, returned: 0 },
      ]);
      expect(entries).toHaveLength(1);
    },
  );

  it("says nothing to a caller who may no longer until their turn, however much is written", async () => {
    const { ask, say, known, sought: asked, turn, wake } = await started();
    const stream = await followed(ask, "ada", "", "/alerts");

    await stream.next();

    const state = { over: false };
    const next = stream.next().then((text) => {
      state.over = true;

      return text;
    });

    known.set("ada", { ...ADA, roles: [] });
    await say("eve", "Not for you", "/alerts");
    wake();
    await ask("/health");
    await ask("/health");
    // Closed now, it would say that somebody had just written something.
    expect(state.over).toBe(false);
    turn();
    expect(await next).toBeUndefined();
    expect(asked).toHaveBeenCalledTimes(1);
  });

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

/** Something that happens at a moment, in milliseconds after the lists were opened. */
type Happens = Readonly<{
  at: number;
  /** Stores a message somebody is given, or does something else. */
  what: Readonly<{ body: string; for: string }> | (() => void);
}>;

type Said = Readonly<{ at: number; text: string }>;

/**
 * What two followers of one list are sent and when, to the millisecond, while
 * things happen to it. The clock is the test's, so the pause the handlers make for
 * themselves runs on it, and two runs differ in nothing but what happened.
 *
 * The repository is this file's own: a record is somebody's by name, a statement
 * takes seven milliseconds where nothing else is said, and what is stored is stamped
 * by the same clock. The handlers are the messages' or the alerts', which are one
 * shape and differ in whether a write ends a wait.
 */
const transcripts = async (
  happenings: readonly Happens[],
  until: number,
  create: typeof createMessageHandlers = createMessageHandlers,
  back = 7,
): Promise<
  Readonly<{
    ada: readonly Said[];
    eve: readonly Said[];
    /** When each statement was asked, and for whom. */
    asked: readonly Readonly<{ at: number; subject: string }>[];
  }>
> => {
  const START = Date.UTC(2026, 4, 1, 12);

  vi.useFakeTimers({ now: START, toFake: ["setTimeout", "clearTimeout", "Date"] });

  try {
    const kept: Readonly<{ whose: string; message: Message }>[] = [];
    const asked: Readonly<{ at: number; subject: string }>[] = [];
    const memory = memoryRepositories().messages;
    const whose = { next: "" };
    const { known } = people();
    const handlers = create(
      {
        ...memory,
        create: async (_subject, input) => {
          const id = `00000000-0000-4000-8000-${String(Date.now()).padStart(12, "0").slice(-12)}`;
          const record: Message = {
            ...input,
            id,
            author: "somebody",
            createdAt: new Date(Date.now()).toISOString(),
          };

          kept.push({ whose: whose.next, message: record });

          return { kind: "created", record };
        },
        follow: async (subject, { limit, after }) => {
          asked.push({ at: Date.now() - START, subject });

          const found = kept
            .filter((one) => one.whose === subject)
            .map(({ message }) => message)
            .filter(
              ({ id, createdAt }) =>
                after === undefined ||
                `${createdAt} ${id}` > `${String(after.createdAt)} ${after.id}`,
            )
            .slice(0, limit);

          await new Promise((resolve) => setTimeout(resolve, back));

          return found;
        },
      },
      undefined,
      { now: Date.now },
    );
    const heard = async (subject: string): Promise<Said[]> => {
      const said: Said[] = [];
      const answer = handlers.follow(
        async () => known.get(subject) ?? { kind: "anonymous" },
        "/messages",
        { request: subject },
      );

      await vi.advanceTimersByTimeAsync(back);

      const opened = await answer;

      if (!("events" in opened)) throw new Error(`Not followed: ${opened.status}`);

      const reader = opened.events.getReader();
      const decoder = new TextDecoder();
      const read = async (): Promise<void> => {
        const { done, value } = await reader.read();

        said.push({ at: Date.now() - START, text: done ? "closed" : decoder.decode(value) });

        return done ? undefined : read();
      };

      void read();
      onTestFinished(async () => {
        await reader.cancel();
      });

      return said;
    };
    const ada = await heard("ada");
    const eve = await heard("eve");
    const change = (subject: string): void => {
      whose.next = subject;
    };

    await happenings.reduce(
      (before, { at, what }) =>
        before.then(async () => {
          // At once where its moment went by while the two lists were opened.
          await vi.advanceTimersByTimeAsync(Math.max(0, START + at - Date.now()));
          if (typeof what === "function") return what();

          change(what.for);

          const { status } = await handlers.create(
            known.get("eve") ?? { kind: "anonymous" },
            async () => ({ threadId: THREAD, body: what.body }),
            { request: "x" },
          );

          expect(status).toBe(201);
        }),
      Promise.resolve(),
    );
    await vi.advanceTimersByTimeAsync(START + until - Date.now());

    return { ada: [...ada], eve: [...eve], asked };
  } finally {
    vi.useRealTimers();
  }
};

describe("a list that is followed, by when its records come", () => {
  const forAda = (at: number, body: string): Happens => ({ at, what: { body, for: "ada" } });
  const forEve = (at: number, body: string): Happens => ({ at, what: { body, for: "eve" } });
  const hers = [forAda(730, "One"), forAda(4_444, "Two"), forAda(4_446, "Three")];
  // In a moment with nothing else in it, in the same tenth of a second as one of
  // Ada's and before it and after it, just before a turn, while a turn's statement
  // is under way, and many at once.
  const hidden = [300, 701, 760, 1_950, 2_016, 4_401, 4_445, 4_460, 5_000, 5_001, 5_020, 6_300].map(
    (at) => forEve(at, `Hidden at ${at}`),
  );
  const inOrder = (all: readonly Happens[]): readonly Happens[] =>
    [...all].sort((left, right) => left.at - right.at);
  // The two are one shape: what an alert holds is what a message holds.
  const alerts = createAlertHandlers as unknown as typeof createMessageHandlers;
  const asksFor = (asked: readonly Readonly<{ at: number; subject: string }>[], subject: string) =>
    asked.filter((one) => one.subject === subject).map(({ at }) => at);

  // The default, where records are kept from some: `"follow": true`. No statement time
  // is left out, since nothing is asked for a write whatever a statement takes.
  it.each([7, 150, 400])(
    "says nothing of a record that is kept from its caller, in what comes or in when: statements of %i ms",
    async (back) => {
      const without = await transcripts(hers, 9_000, createMessageHandlers, back);
      const withThem = await transcripts(
        inOrder([...hers, ...hidden]),
        9_000,
        createMessageHandlers,
        back,
      );

      // The same bytes at the same moments, and the same statements asked at the same
      // moments: nothing was done for a write.
      expect(withThem.ada).toEqual(without.ada);
      expect(asksFor(withThem.asked, "ada")).toEqual(asksFor(without.asked, "ada"));
      // And there was something to hide: the one they were for was sent them, at a turn.
      expect(withThem.eve.flatMap(({ text }) => bodiesIn(text))).toHaveLength(hidden.length);
      // What Ada has: a turn every two seconds and a statement, from the one before it,
      // and each of her own records with the first turn asked after it was stored.
      const turns = Array.from({ length: 5 }, (_, turn) => turn * (2_000 + back));
      const stored = [
        { body: "One", at: 730 },
        { body: "Two", at: 4_444 },
        { body: "Three", at: 4_446 },
      ];

      expect(without.ada.map(({ at, text }) => [at, bodiesIn(text).join(" and ")])).toEqual(
        turns
          .map((asked, turn) => [
            asked + back,
            stored
              .filter(({ at }) => at <= asked && at > (turns[turn - 1] ?? -1))
              .map(({ body }) => body)
              .join(" and "),
          ])
          .filter(([sent = 0]) => Number(sent) <= 9_000),
      );
    },
  );

  // One other follower, who is given all 900, and quick statements: her pages find
  // room among the four places and move nothing of Ada's. With many who are given
  // them they do, which `laws/following.test.ts` holds as the limit it is.
  it("is asked for every two seconds and at no other time, though 900 are written for one other", async () => {
    const burst = Array.from({ length: 900 }, (_, at) => forEve(100 + at, `${at}`));
    const { asked, eve } = await transcripts(burst, 9_000);

    // Ada's first, and her turns. Eve's are more than a statement asks for, so her
    // turn reads on until there are no more, and each record is sent her once.
    expect(asksFor(asked, "ada")).toEqual([0, 2_007, 4_014, 6_021, 8_028]);
    expect(new Set(eve.flatMap(({ text }) => bodiesIn(text))).size).toBe(900);
    expect(eve.flatMap(({ text }) => bodiesIn(text))).toHaveLength(900);
  });

  // The list that asked for it: `"wake": "shows-writes"`.
  it("says nothing by what it sends of a record that is kept from its caller, where a write ends the wait, nor by when while statements are quick", async () => {
    const without = await transcripts(hers, 9_000, alerts);
    const withThem = await transcripts(inOrder([...hers, ...hidden]), 9_000, alerts);

    // The same bytes at the same moments, whether or not the others were written. The
    // moments are the same because a statement here sees what is there when it is asked
    // and is over in seven milliseconds. How far they part where it takes longer is held
    // in `laws/following.test.ts`, and is what the name of the choice says.
    expect(withThem.ada).toEqual(without.ada);
    // And there was something to hide: the one they were for was sent them, early.
    expect(withThem.eve.flatMap(({ text }) => bodiesIn(text))).toHaveLength(hidden.length);
    expect(asksFor(withThem.asked, "ada").length).toBeGreaterThan(
      asksFor(without.asked, "ada").length,
    );
    // What Ada has: the comment every two seconds and a statement, from the one
    // before it, and her own records within a tenth of a second and a statement.
    expect(without.ada.map(({ at, text }) => [at, bodiesIn(text).join(" and ")])).toEqual([
      [7, ""],
      [807 + 7, "One"],
      [2_014, ""],
      [4_021, ""],
      [4_521 + 7, "Two and Three"],
      [6_028, ""],
      [8_035, ""],
    ]);
  });

  // What the same list gives away where a statement is slow: the bytes are the same
  // and the moments are not. Both lists are open by 300 and Ada's moments to look are
  // at 250, 350 and so on. The look for Eve's leaves at 450 and is back at 600, so the
  // look for Ada's own, which would have left at 550, leaves at 650.
  it("shows that something was written in when a record comes, where a write ends the wait and statements are slow", async () => {
    const own = [forAda(460, "Mine")];
    const without = await transcripts(own, 3_000, alerts, 150);
    const withIt = await transcripts(inOrder([...own, forEve(400, "Hidden")]), 3_000, alerts, 150);
    const cameAt = (said: readonly Said[]): readonly number[] =>
      said.filter(({ text }) => bodiesIn(text).length > 0).map(({ at }) => at);

    expect(withIt.ada.flatMap(({ text }) => bodiesIn(text))).toEqual(["Mine"]);
    expect(without.ada.flatMap(({ text }) => bodiesIn(text))).toEqual(["Mine"]);
    expect(cameAt(without.ada)).toEqual([700]);
    expect(cameAt(withIt.ada)).toEqual([800]);
  });

  it("asks for a burst of writes ten times a second and no more, where a write ends the wait", async () => {
    const burst = Array.from({ length: 900 }, (_, at) => forEve(100 + at, `${at}`));
    const { asked, eve } = await transcripts(burst, 9_000, alerts);
    const hersAsked = asksFor(asked, "ada").filter((at) => at < 1_900);
    const apart = hersAsked.slice(1).map((at, before) => at - (hersAsked[before] ?? 0));

    // Its first, and one for each tenth of a second that had a write in it.
    expect(hersAsked).toHaveLength(1 + 10);
    expect(Math.min(...apart.slice(1))).toBeGreaterThanOrEqual(100);
    // Each of them once, for all the looking. They are more than a statement asks for,
    // so the last of them come with the turn, which reads on until there are no more.
    expect(new Set(eve.flatMap(({ text }) => bodiesIn(text))).size).toBe(900);
    expect(eve.flatMap(({ text }) => bodiesIn(text))).toHaveLength(900);
  });
});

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

  const PAGE = 200;
  /** So many messages of one moment, as a statement of a followed list finds them. */
  const burstOf = (count: number) => {
    const MADE = new Date().toISOString();
    const all = Array.from({ length: count }, (_, at) => ({
      id: `00000000-0000-4000-8000-${String(at + 1).padStart(12, "0")}`,
      threadId: THREAD,
      body: "One of many",
      author: "ada",
      createdAt: MADE,
    }));

    // The list's own order: by the moment, which they share, and then by the key.
    return async (
      _subject: string,
      { limit, after }: Parameters<Repositories["messages"]["follow"]>[1],
    ) => {
      const from =
        after === undefined || String(after.createdAt) < MADE ? 0 : Number(after.id.slice(-12));

      return all.slice(from, from + limit);
    };
  };
  /** How many records a connection is sent before a turn comes with nothing in it: it rests. */
  const toARest = async (stream: Stream, sent: number = 0): Promise<number> => {
    const text = await stream.next();

    if (text === undefined) throw new Error("Closed before it rested");

    return text === NOTHING
      ? sent
      : toARest(stream, sent + (text.match(/^data: \{"id"/gm) ?? []).length);
  };

  // One connection remembers up to 10,000 of the records it sent, and 200 may follow
  // each list. With nothing counted for the process, followers and one large import
  // hold more than a container is given. So the app has one number for all its lists.
  // Eleven follow each of two here, and each list holds 12,000 records of one moment:
  // 224,400 remembered where each connection has what it would alone, which is under
  // what either list could have with a room of its own. Every one of them has a name,
  // so all of the room is theirs: those with none would have half of it between them
  // (`laws/following.test.ts`).
  it("remembers no more between the followers of all its lists than a process has room for", async () => {
    const ROOM = 200_000;
    const { identify } = people();
    const { following, turn } = time();
    const repositories = memoryRepositories();
    const burst = burstOf(12_000);
    const app = createApp(
      {
        ...repositories,
        messages: { ...repositories.messages, follow: burst },
        alerts: { ...repositories.alerts, follow: burst },
      },
      INFO,
      identify,
      quiet,
      following,
    );
    const ask: Ask = async (path, init) => app.request(path, init);
    const eleven = ["ada", "ada", "ada", "ada", "ada", "ada", "eve", "eve", "eve", "eve", "eve"];
    /** Eleven follow each list until they rest, and then hang up: how many each was sent by then. */
    const round = async (): Promise<readonly number[]> => {
      const streams = await Promise.all(
        (["/messages", "/alerts"] as const).flatMap((list) =>
          eleven.map((caller) => followed(ask, caller, "", list)),
        ),
      );

      // A turn each, for when it rests.
      streams.forEach(turn);

      const remembered = await Promise.all(streams.map((stream) => toARest(stream)));

      await Promise.all(streams.map(({ hangUp }) => hangUp()));
      await new Promise((resolve) => setImmediate(resolve));

      return remembered;
    };
    const remembered = await round();
    const total = remembered.reduce((sum, count) => sum + count, 0);

    // All the room there is was used, and no more than two pages a connection past it:
    // the page that found the room gone, and the one before it.
    expect(total).toBeGreaterThanOrEqual(ROOM);
    expect(total).toBeLessThanOrEqual(ROOM + 2 * PAGE * remembered.length);
    // Nobody is left with nothing: a page at the least.
    expect(Math.min(...remembered)).toBeGreaterThanOrEqual(PAGE);
    // They have gone, and all of the room is there again for as many more.
    expect((await round()).reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(ROOM);
  });

  // A deployment may hand the app a room of its own (`following.room`). A connection
  // says whether it is somebody's as a third thing, which the app's own room goes by.
  // One written to take two is still what an app is handed, and the typecheck of this
  // file is what holds that. It is told what each connection held and holds, and what
  // it answers is what that connection may remember.
  it("takes a room of a deployment's own that is told nothing of who has a name", async () => {
    const counted = { now: 0 };
    const room = (was: number, is: number): number => {
      counted.now += is - was;

      return PAGE;
    };
    const { identify } = people();
    const { following, turn } = time();
    const repositories = memoryRepositories();
    const app = createApp(
      { ...repositories, messages: { ...repositories.messages, follow: burstOf(1_000) } },
      INFO,
      identify,
      quiet,
      { ...following, room },
    );
    const stream = await followed(async (path, init) => app.request(path, init), "ada");

    // A turn, for when it rests.
    turn();

    // Room for a page: it rests at the page that took it past that.
    expect(await toARest(stream)).toBe(2 * PAGE);
    expect(counted.now).toBe(2 * PAGE);

    await stream.hangUp();
    await new Promise((resolve) => setImmediate(resolve));

    // Gone, and what it held is given back to the deployment's count.
    expect(counted.now).toBe(0);
  });

  /** An app whose statements for either list go on until they are let end, in the order they were asked. */
  const gated = () => {
    const { identify } = people();
    const { following, wake, turn } = time();
    const repositories = memoryRepositories();
    const counted = { now: 0, most: 0 };
    const order: Listed[] = [];
    const waiting = new Set<() => void>();
    const slow = (list: Listed) => async () => {
      order.push(list);
      counted.now += 1;
      counted.most = Math.max(counted.most, counted.now);
      await new Promise<void>((resolve) => waiting.add(resolve));
      counted.now -= 1;

      return [];
    };
    const app = createApp(
      {
        ...repositories,
        messages: { ...repositories.messages, follow: slow("/messages") },
        alerts: { ...repositories.alerts, follow: slow("/alerts") },
      },
      INFO,
      identify,
      quiet,
      following,
    );
    const ask: Ask = async (path, init) => app.request(path, init);
    const settled = () => new Promise((resolve) => setImmediate(resolve));
    /** Lets the statements under way end, one round after another. */
    const letAll = async (rounds: number): Promise<void> => {
      if (rounds === 0) return;

      await settled();
      [...waiting].forEach((go) => go());
      waiting.clear();

      return letAll(rounds - 1);
    };
    /** Lets one of them end. */
    const letOne = async (): Promise<void> => {
      const [go] = waiting;

      if (go === undefined) throw new Error("No statement is under way");

      waiting.delete(go);
      go();
      await settled();
      await settled();
    };
    /** A thread of both, and an alert in it: every follower of the alerts hears. */
    const alert = async (): Promise<void> => {
      const thread = await post(ask, "ada", "/threads", { subject: "x", members: ["ada", "eve"] });

      await post(ask, "ada", "/alerts", { threadId: thread, body: "To all" });
      await settled();
    };

    return { ask, counted, order, letAll, letOne, settled, alert, wake, turn };
  };

  it("lets four statements through at a time, whichever list they are for", async () => {
    const { ask, counted, letAll, alert, wake } = gated();
    const all = Promise.all([
      ...["ada", "ada", "eve", "eve"].map((caller) => followed(ask, caller)),
      ...["ada", "ada", "ada", "eve", "eve"].map((caller) => followed(ask, caller, "", "/alerts")),
    ]);

    await letAll(20);
    const streams = await all;

    expect(streams.map(({ status }) => status)).toEqual(Array.from({ length: 9 }, () => 200));
    expect(counted.most).toBe(4);
    counted.most = 0;

    // And no more where all who follow the alerts look at once, on hearing of a new one.
    await Promise.all(streams.map(({ next }) => next()));
    streams.forEach(({ next }) => void next().catch(() => undefined));
    await alert();
    wake();
    await letAll(20);
    expect(counted.most).toBe(4);
  });

  // All the lists of an app wait for the same four places. In the order they came, a
  // look for an alert stood ahead of the turn of somebody following the messages, and
  // what was written to the one list moved the turns of the other.
  it("lets a turn that waits through before a look that waits, though the look came first", async () => {
    const { ask, order, letAll, letOne, settled, alert, wake, turn } = gated();
    // The messages first, so that the first turn let go below is one of theirs.
    const messages = Promise.all(["ada", "eve"].map((caller) => followed(ask, caller)));

    await letAll(20);

    const first = await messages;

    await Promise.all(first.map(({ next }) => next()));
    first.forEach(({ next }) => void next().catch(() => undefined));
    await settled();

    const alerts = Promise.all(
      ["ada", "ada", "ada", "eve", "eve", "eve"].map((caller) =>
        followed(ask, caller, "", "/alerts"),
      ),
    );

    await letAll(20);

    const second = await alerts;

    await Promise.all(second.map(({ next }) => next()));
    second.forEach(({ next }) => void next().catch(() => undefined));

    const before = order.length;

    // Six look. Four are let through, and two wait.
    await alert();
    wake();
    await settled();
    await settled();
    expect(order.slice(before)).toEqual(["/alerts", "/alerts", "/alerts", "/alerts"]);
    // Then a turn of the messages comes, and waits behind them.
    turn();
    await settled();
    await settled();
    expect(order.slice(before)).toHaveLength(4);
    // The first place that is free is the turn's.
    await letOne();
    expect(order.slice(before + 4)).toEqual(["/messages"]);
    await letOne();
    expect(order.slice(before + 4)).toEqual(["/messages", "/alerts"]);
    await letAll(20);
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

  // What is generated for each, and not what a setting makes of it: a list that keeps
  // records from some and did not ask has none of what a write ends a wait by.
  it("has what ends a wait where its list hides nothing or asked for it, and none of it otherwise", async () => {
    const WAKE = /\b(hearers|heard|hear|hint|tell|FOLLOW_WAKE|untilTurn|looking|beat|early)\b/g;
    const wordsOf = async (path: string): Promise<readonly string[]> => {
      const text = await readFile(
        new URL(`../followed/${path}/handlers.ts`, import.meta.url),
        "utf8",
      );
      // The code and not its comments, which say "tell" and "early" of other things.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

      return [...new Set(code.match(WAKE) ?? [])].sort();
    };
    const all = [
      "FOLLOW_WAKE",
      "beat",
      "early",
      "hear",
      "heard",
      "hearers",
      "hint",
      "looking",
      "tell",
      "untilTurn",
    ];

    // A record rule, and `"follow": true`.
    expect(await wordsOf("hono/src/messages")).toEqual([]);
    expect(await wordsOf("express/src/messages")).toEqual([]);
    expect(await wordsOf("fastify/src/messages")).toEqual([]);
    // A record rule, and `"wake": "shows-writes"` beside `"follow": true`.
    expect(await wordsOf("hono/src/alerts")).toEqual(all);
    // No rule, and `"follow": true`.
    expect(await wordsOf("open/src/notices")).toEqual(all);
    // Nothing these routes write.
    expect(await wordsOf("open/src/readings")).toEqual([]);

    // And the client of each says that a record can come sooner than its turn exactly
    // where the list is woken. It said "at once" of all four.
    const saysSooner = async (path: string): Promise<boolean> =>
      (await readFile(new URL(`../followed/${path}/client.ts`, import.meta.url), "utf8"))
        .replace(/\n\s*\*\s*/g, " ")
        .includes("within about a tenth of a second where the process that answers");

    expect(await saysSooner("hono/src/messages")).toBe(false);
    expect(await saysSooner("hono/src/alerts")).toBe(true);
    expect(await saysSooner("open/src/notices")).toBe(true);
    expect(await saysSooner("open/src/readings")).toBe(false);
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
    wait?: Following["wait"],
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

    return {
      client: createMessageClient({
        url: "/messages",
        fetch: asked,
        ...(wait === undefined ? {} : { wait }),
      }),
      asked,
      cancelled,
    };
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

  // What a proxy that lost the service leaves of a connection: open, with nothing
  // more to come, and no word of it. The page looks as it does when nothing is new.
  it("gives up on a connection that has gone silent, and says where to go on from", async () => {
    const waits: Readonly<{ milliseconds: number; signal: AbortSignal; end: () => void }>[] = [];
    const { client, cancelled } = answering(
      [bytes(TEXT), bytes(NOTHING)],
      "waits",
      undefined,
      (milliseconds, signal) =>
        new Promise((resolve) => void waits.push({ milliseconds, signal, end: resolve })),
    );
    const { events, onEvent } = heard();
    const reply = client.follow({}, onEvent);

    // One for each read, given up when it brought something: two did, if only a
    // comment, and the third is still to.
    await vi.waitFor(() => expect(waits).toHaveLength(3));
    expect(waits.map(({ milliseconds }) => milliseconds)).toEqual([20_000, 20_000, 20_000]);
    expect(waits.map(({ signal }) => signal.aborted)).toEqual([true, true, false]);
    expect(cancelled).not.toHaveBeenCalled();
    waits[2]?.end();
    expect(await reply).toEqual({ kind: "cut", after: "a2" });
    expect(events).toEqual(TOLD);
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("does not count what its caller takes over an event as silence", async () => {
    const waiting = new Set<AbortSignal>();
    const { client } = answering([bytes(TEXT)], "ends", undefined, (_milliseconds, signal) => {
      waiting.add(signal);

      return new Promise(() => undefined);
    });
    const running: number[] = [];

    await client.follow({}, () => {
      running.push([...waiting].filter(({ aborted }) => !aborted).length);
    });
    expect(running).toEqual([0, 0, 0]);
  });

  it("keeps time by itself where it is given nothing to, and leaves no timer behind", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    try {
      const { client } = answering([bytes(TEXT)], "waits");
      const reply = client.follow({}, () => undefined);

      await vi.advanceTimersByTimeAsync(19_999);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await reply).toEqual({ kind: "cut", after: "a2" });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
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
