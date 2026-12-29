import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Audit, Caller, Following, Identify, Repositories } from "../src/app";
import { createApp, memoryRepositories } from "../src/app";
import { listen } from "../src/listen";
import { createMessageClient } from "../src/resources/messages/client";
import { LOCAL } from "../src/settings";

// Whether a list that is followed is kept to its rules, asked of an app as it
// was created and then given messages in threads. `scripts/golden-app.mjs` puts
// this beside the app's own tests (`test/following.test.ts`) when it adds those
// two, and plants the faults this is there to notice.
//
// Not one of the template's own tests, which are written once, when a project
// is created, and are the same in every project: most have no list that is
// followed, and one that comes to have some later would not be given them.

type Message = Awaited<ReturnType<Repositories["messages"]["follow"]>>[number];

const READER: Caller = { kind: "identified", subject: "a reader", roles: ["reader"] };
const THREAD = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";
const NOTHING = ":\n\n";

// Whether reads are put on record is the config's to say, and the examples do not all
// say the same. So is whether a write ends the wait of whoever follows the messages: a
// message is not every caller's, so the list keeps to its turn unless it asks by name.
const { server, resources } = JSON.parse(
  readFileSync(new URL("../formation.config.json", import.meta.url), "utf8"),
) as Readonly<{
  server: Readonly<{ audit?: string; mcp?: string }>;
  resources: readonly Readonly<{ schema: string; wake?: unknown }>[];
}>;
const READS_KEPT = server.audit === "reads-and-writes";
const WOKEN =
  resources.find(({ schema }) => schema === "schemas/message.json")?.wake === "shows-writes";
// Whether the project answers an agent's tools, one of which then stores a message.
const TOOLED = server.mcp === "tools";

/** A message made some seconds from a moment, under a key that sorts as it is numbered. */
const message = (id: number, stamp: number): Message => ({
  id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
  threadId: THREAD,
  body: `Message ${id}`,
  author: "a reader",
  createdAt: new Date(stamp).toISOString(),
});

/** The first message after a place, as the list orders them. */
const following = (
  all: readonly Message[],
  after?: Readonly<{ id: string; createdAt?: unknown }>,
) =>
  [...all]
    .map((one) => ({ one, place: `${one.createdAt} ${one.id}` }))
    .filter(({ place }) => after === undefined || place > `${String(after.createdAt)} ${after.id}`)
    .sort((left, right) => (left.place < right.place ? -1 : 1))
    .map(({ one }) => one);

/** When everything that needs no waiting has happened. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

type Ask = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * A way to ask the project's app, whichever web framework it is on. Hono answers in
 * process (`app.request`), with nothing between the app and what is read here. Express
 * and Fastify have no such way that gives back an answer as it is being written, so they
 * are asked over HTTP, where the project's own `listen` puts them.
 */
const asking = async (app: ReturnType<typeof createApp>): Promise<Ask> => {
  // Looked up and not named: under Express it is there and is no function.
  const answering: unknown = Reflect.get(app, "request");

  if (typeof answering === "function") {
    return async (path, init) => Reflect.apply(answering, app, [path, init]) as Promise<Response>;
  }

  const listening = await listen(app, LOCAL);

  // Runs after the streams opened since have been let go of: the last said is first.
  onTestFinished(() => listening.close());

  return (path, init) => fetch(`http://127.0.0.1:${listening.port}${path}`, init);
};

const started = (
  given: Readonly<{ audit?: Audit; messages?: () => readonly Message[]; now?: () => number }> = {},
) => {
  const memory = memoryRepositories();
  const { messages } = given;
  const asked = vi.fn(
    messages === undefined
      ? memory.messages.follow
      : async (
          _subject: string,
          { after }: Parameters<Repositories["messages"]["follow"]>[1],
        ): Promise<readonly Message[]> => following(messages(), after),
  );
  const waits = new Set<Readonly<{ milliseconds: number; go: () => void }>>();
  const allowed = { turns: 0 };
  const begun = { turns: 0 };
  const isTurn = (milliseconds: number): boolean => milliseconds >= 1_000 && milliseconds < 60_000;
  // What is waited before a look of its own, by a connection that heard of a write.
  const isLook = (milliseconds: number): boolean => milliseconds < 1_000;
  // The clock the app is given where a case brings none: the real one, standing still
  // for as long as a turn's wait is pending. A connection that hears of a write leaves
  // the record to its turn where 1.9 seconds have gone since the turn began, so on the
  // real clock a runner that stalled that long found no look to let. It runs on between
  // turns: a clock behind the records' own leaves no floor under what is found.
  const real = (): number => performance.timeOrigin + performance.now();
  const stood: { at: number | undefined } = { at: undefined };
  const stand = (): void => {
    stood.at = [...waits].some(({ milliseconds }) => isTurn(milliseconds))
      ? (stood.at ?? real())
      : undefined;
  };
  const given_: Following = {
    now: given.now ?? (() => stood.at ?? real()),
    wait: (milliseconds, signal) =>
      new Promise((resolve) => {
        if (isTurn(milliseconds)) begun.turns += 1;
        if (isTurn(milliseconds) && allowed.turns > 0) {
          allowed.turns -= 1;

          return resolve();
        }

        const one = {
          milliseconds,
          go: () => {
            waits.delete(one);
            stand();
            resolve();
          },
        };

        waits.add(one);
        stand();
        signal.addEventListener("abort", one.go);
      }),
  };
  const caller = { now: READER };
  const identify: Identify = async () => caller.now;
  const askedChanged = vi.fn(memory.drafts.changed);
  const app = createApp(
    {
      ...memory,
      messages: { ...memory.messages, follow: asked },
      drafts: { ...memory.drafts, changed: askedChanged },
    },
    undefined,
    identify,
    given.audit ?? (() => undefined),
    given_,
  );
  const reached = asking(app);
  const inProcess = typeof Reflect.get(app, "request") === "function";
  const ask: Ask = async (path, init) => (await reached)(path, init);
  const open = async (query = "", list = "/messages") => {
    const answer = await ask(`${list}${query}`, {
      headers: { accept: "text/event-stream" },
    });
    const reader = answer.body?.getReader();
    const decoder = new TextDecoder();

    onTestFinished(async () => {
      await reader?.cancel().catch(() => undefined);
    });

    return {
      status: answer.status,
      next: async (): Promise<string | undefined> => {
        const chunk = await reader?.read();

        return chunk === undefined || chunk.done ? undefined : decoder.decode(chunk.value);
      },
      hangUp: async () => {
        await reader?.cancel();
      },
    };
  };

  return {
    ask,
    memory,
    asked,
    askedChanged,
    inProcess,
    caller,
    open,
    /** Lets the next turn be taken, now or when it is come to. */
    turn: () => {
      const next = [...waits].find(({ milliseconds }) => isTurn(milliseconds));

      if (next === undefined) allowed.turns += 1;
      else next.go();
    },
    /** How many turns have been waited for. */
    begun: () => begun.turns,
    /**
     * Lets every connection that heard of a write look for what is new, once each has
     * come to wait for it, and says how many there were.
     */
    wake: async (): Promise<number> => {
      await settled();

      const looks = [...waits].filter(({ milliseconds }) => isLook(milliseconds));

      looks.forEach(({ go }) => go());
      await settled();

      return looks.length;
    },
    /** Ends the life of every connection. */
    end: () =>
      [...waits]
        .filter(({ milliseconds }) => !isTurn(milliseconds) && !isLook(milliseconds))
        .forEach(({ go }) => go()),
  };
};

const placesIn = (text: string | undefined): readonly string[] =>
  [...(text ?? "").matchAll(/^id: (.*)$/gm)].map(([, place]) => place ?? "");

describe("a list that is followed", () => {
  it("sends a caller the messages of their own threads and no other", async () => {
    const { memory, open, turn } = started();
    const threadOf = async (subject: string): Promise<string> => {
      const created = await memory.threads.create(subject, {
        subject: "A thread",
        members: [subject],
      });

      if (created.kind !== "created") throw new Error(created.kind);

      return created.record.id;
    };
    const [mine, theirs] = [await threadOf("a reader"), await threadOf("a stranger")];
    const stream = await open();

    expect(await stream.next()).toBe(": open\n\nevent: current\ndata: {}\n\n");
    await memory.messages.create("a stranger", {
      threadId: theirs,
      body: "Hidden",
    });
    turn();
    expect(await stream.next()).toBe(NOTHING);
    await memory.messages.create("a reader", {
      threadId: mine,
      body: "Shown",
    });
    turn();
    expect(await stream.next()).toContain('"body":"Shown"');
  });

  /** Two people with a thread each, and what one of them says in theirs, over the routes. */
  const conversing = async () => {
    const app = started();
    const { ask, memory, caller } = app;
    const saying = async (subject: string) => {
      const created = await memory.threads.create(subject, {
        subject: "A thread",
        members: [subject],
      });

      if (created.kind !== "created") throw new Error(created.kind);

      return async (body: string): Promise<void> => {
        const before = caller.now;

        caller.now = { ...READER, subject };

        const answer = await ask("/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId: created.record.id, body }),
        });

        caller.now = before;
        expect(answer.status).toBe(201);
      };
    };

    return { ...app, mine: await saying("a reader"), theirs: await saying("a stranger") };
  };

  // The tools make handlers of their own from the repositories, so a message
  // one of them stored is to this list what another process stored: sent at the
  // list's turn, and no wait ended for it, also where a route's write ends one.
  // The README says as much of a project with both.
  it.skipIf(!TOOLED)(
    "sends a message an agent's tool stored at its next turn, and not before",
    async () => {
      const { ask, memory, open, turn, wake, asked } = started();
      const thread = await memory.threads.create("a reader", {
        subject: "A thread",
        members: ["a reader"],
      });

      if (thread.kind !== "created") throw new Error(thread.kind);

      const stream = await open();
      const heard: (string | undefined)[] = [];

      await stream.next();

      const next = stream.next().then((text) => heard.push(text));
      const answer = await ask("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "messages_create",
            arguments: { threadId: thread.record.id, body: "From a tool" },
          },
        }),
      });

      expect(answer.status).toBe(200);
      expect(await answer.json()).toMatchObject({
        result: { structuredContent: { body: "From a tool", author: "a reader" } },
      });
      // Stored, and nobody was told: nobody waits to look.
      expect(await wake()).toBe(0);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(heard).toEqual([]);
      turn();
      await next;
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain('"body":"From a tool"');
    },
  );

  // As the project is: `"follow": true` on a list whose records are not every caller's.
  it.skipIf(WOKEN)(
    "is asked for at its turn and at no other time, whatever this process stores",
    async () => {
      const { open, turn, wake, begun, asked, mine, theirs } = await conversing();
      const stream = await open();
      const heard: (string | undefined)[] = [];

      await stream.next();

      const next = stream.next().then((text) => heard.push(text));

      await mine("One");
      await theirs("Hidden");
      // Nobody was told, so nobody waits to look.
      expect(await wake()).toBe(0);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(heard).toEqual([]);
      expect(begun()).toBe(1);
      turn();
      await next;
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain('"body":"One"');
      expect(heard[0]).not.toContain("Hidden");
      expect(asked).toHaveBeenCalledTimes(2);
    },
  );

  // The two after this are of the same list having asked: `"wake": "shows-writes"`.
  it.runIf(WOKEN)(
    "sends a message this process stored before the next turn, and leaves the turn as it was",
    async () => {
      const { open, turn, wake, begun, asked, mine } = await conversing();
      const stream = await open();

      await stream.next();

      const next = stream.next();

      await mine("One");
      await settled();
      // Not yet: a burst would have the database asked once for each.
      expect(asked).toHaveBeenCalledTimes(1);
      expect(await wake()).toBe(1);
      expect(await next).toContain('"body":"One"');
      expect(asked).toHaveBeenCalledTimes(2);

      const rest = stream.next();

      await settled();
      // The wait that was begun before it, and no other.
      expect(begun()).toBe(1);
      turn();
      expect(await rest).toBe(NOTHING);
    },
  );

  it.runIf(WOKEN)(
    "gives no sign of a message that is not the caller's, before the turn or in it",
    async () => {
      const { open, turn, wake, begun, asked, theirs } = await conversing();
      const stream = await open();
      const heard: (string | undefined)[] = [];

      await stream.next();

      const next = stream.next().then((text) => heard.push(text));

      await theirs("Hidden");
      expect(await wake()).toBe(1);
      // It was looked for, and nothing was said.
      expect(asked).toHaveBeenCalledTimes(2);
      expect(heard).toEqual([]);
      expect(begun()).toBe(1);
      turn();
      await next;
      expect(heard).toEqual([NOTHING]);
    },
  );

  it.each([
    { who: "a caller whose token has expired", then: { kind: "anonymous" } },
    { who: "a caller who has lost the role", then: { ...READER, roles: [] } },
    { who: "somebody else", then: { ...READER, subject: "a stranger" } },
  ] satisfies readonly Readonly<{ who: string; then: Caller }>[])(
    "closes on $who, and does not ask for them",
    async ({ then }) => {
      const { open, turn, caller, asked } = started();
      const stream = await open();

      await stream.next();
      caller.now = then as typeof READER;
      turn();
      expect(await stream.next()).toBeUndefined();
      expect(asked).toHaveBeenCalledTimes(1);
    },
  );

  // A statement waits for room for as long as the process is busy, and then for the
  // database. Who was calling when it was asked may be nobody by the time its
  // messages have come, and here they change while it is with the database.
  it.each([
    { who: "a caller whose token has expired", then: { kind: "anonymous" } },
    { who: "a caller who has lost the role", then: { ...READER, roles: [] } },
    { who: "somebody else", then: { ...READER, subject: "a stranger" } },
  ] satisfies readonly Readonly<{ who: string; then: Caller }>[])(
    "sends $who nothing of what a turn found for who they were when it was asked",
    async ({ then }) => {
      const AT = Date.UTC(2026, 0, 5, 12);
      const all: { now: readonly Message[] } = { now: [] };
      const asking = { then: (): void => undefined };
      const { open, turn, caller, asked } = started({
        now: () => AT,
        messages: () => {
          asking.then();

          return all.now;
        },
      });
      const stream = await open();

      await stream.next();
      all.now = [message(1, AT)];
      asking.then = () => {
        caller.now = then as typeof READER;
      };
      turn();
      // Closed, with the message found and not sent.
      expect(await stream.next()).toBeUndefined();
      expect(asked).toHaveBeenCalledTimes(2);
    },
  );

  it("says only that the list is open to a caller who may no longer by the time its first messages have come", async () => {
    const AT = Date.UTC(2026, 0, 5, 12);
    const asking = { then: (): void => undefined };
    const { open, caller } = started({
      now: () => AT,
      messages: () => {
        asking.then();

        return [message(1, AT)];
      },
    });

    asking.then = () => {
      caller.now = { ...READER, roles: [] };
    };

    const stream = await open();

    expect(stream.status).toBe(200);
    expect(await stream.next()).toBe(": open\n\n");
    expect(await stream.next()).toBeUndefined();
    // And told why when they ask again.
    expect((await open()).status).toBe(403);
  });

  // An hour ahead of the database's clock, as a service's can be: how far back to
  // look is by the stamps that were read, and not by this process's own clock.
  it.each([0, 3_600_000])(
    "sends a message seen after a later one, by a clock %d milliseconds ahead",
    async (ahead) => {
      const AT = Date.UTC(2026, 0, 5, 12);
      const all = { now: [message(2, AT)] };
      const { open, turn } = started({ messages: () => all.now, now: () => AT + ahead });
      const stream = await open();

      expect(placesIn(await stream.next())).toHaveLength(1);
      turn();
      expect(await stream.next()).toBe(NOTHING);
      all.now = [message(2, AT), message(1, AT - 10_000)];
      turn();
      expect(await stream.next()).toContain("Message 1");
      turn();
      expect(await stream.next()).toBe(NOTHING);
    },
  );

  it("goes on from a place without passing over what was seen late meanwhile", async () => {
    const AT = Date.UTC(2026, 0, 5, 12);
    const all = { now: [message(2, AT)] };
    const { open } = started({ messages: () => all.now, now: () => AT });
    const first = await open();
    const [place = ""] = placesIn(await first.next());

    await first.hangUp();
    all.now = [message(2, AT), message(1, AT - 10_000)];
    expect(await (await open(`?after=${place}`)).next()).toContain("Message 1");
  });

  it("is cut off, with the message unsent, where reads are kept and this one cannot be", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const AT = Date.UTC(2026, 0, 5, 12);
    const all: { now: readonly Message[] } = { now: [] };
    const failing = { now: false };
    const { open, turn } = started({
      messages: () => all.now,
      now: () => AT,
      audit: async () => {
        if (failing.now) throw new Error("The disk is full");
      },
    });
    const stream = await open();

    onTestFinished(() => said.mockRestore());
    await stream.next();
    all.now = [message(1, AT)];
    failing.now = true;
    turn();

    const told = await stream.next().catch(() => "cut");

    // Where reads are not kept nothing is put on record, so nothing can fail to be.
    if (READS_KEPT) expect(told).toBe("cut");
    else expect(told).toContain("Message 1");
  });

  it("holds six of a caller's, and gives up the place of one that hangs up", async () => {
    const { open } = started();
    const streams = await Promise.all(Array.from({ length: 6 }, () => open()));

    expect((await open()).status).toBe(429);
    await streams[0]?.hangUp();
    // Over a connection the server hears of it a moment after it is done here.
    await vi.waitFor(async () => expect((await open()).status).toBe(200));
  });

  it("is closed when its life is over", async () => {
    const { open, end } = started();
    const stream = await open();

    await stream.next();
    end();
    expect(await stream.next()).toBeUndefined();
  });

  // What `src/server.ts` does when it is told to stop, over connections: the lines
  // `sync` gives for it, and then the server's own close, which waits for whatever is
  // being answered for as long as a request is given.
  it("is closed in order and at once by a process that is stopping", async () => {
    const leaving = new AbortController();
    const listening = await listen(
      createApp(
        memoryRepositories(),
        undefined,
        async () => READER,
        () => undefined,
        {
          leaving: leaving.signal,
        },
      ),
      LOCAL,
    );
    const readers = await Promise.all(
      [1, 2, 3].map(async () => {
        const answer = await fetch(`http://127.0.0.1:${listening.port}/messages`, {
          headers: { accept: "text/event-stream" },
        });

        return answer.body?.getReader();
      }),
    );

    await Promise.all(readers.map((reader) => reader?.read()));

    const began = performance.now();

    leaving.abort();

    const closing = listening.close();
    // To the end, which is an end and not a connection that broke: that would reject.
    const toTheEnd = async (reader: (typeof readers)[number]): Promise<boolean> =>
      (await reader?.read())?.done === true || toTheEnd(reader);

    expect(await Promise.all(readers.map(toTheEnd))).toEqual([true, true, true]);
    await closing;
    // Left open they are waited for, for `requestTimeout`, which is half a minute.
    expect(performance.now() - began).toBeLessThan(LOCAL.requestTimeout / 3);
  });

  it("is given up by the client when it has gone silent", async () => {
    const silences: number[] = [];
    const cancelled = vi.fn();
    // Open, and nothing more ever comes: a proxy that lost the service, and did not say.
    const client = createMessageClient({
      url: "/messages",
      fetch: async () =>
        new Response(new ReadableStream({ cancel: cancelled }), {
          headers: { "content-type": "text/event-stream" },
        }),
      wait: async (milliseconds) => {
        silences.push(milliseconds);
      },
    });

    expect(await client.follow({ after: "a place" }, () => undefined)).toEqual({
      kind: "cut",
      after: "a place",
    });
    expect(silences).toEqual([20_000]);
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("is not opened by a HEAD", async () => {
    const { ask, asked } = started();
    const answer = await ask("/messages", {
      method: "HEAD",
      headers: { accept: "text/event-stream" },
    });

    expect(answer.headers.get("content-type")).toContain("application/json");
    expect(asked).not.toHaveBeenCalled();
  });
});

// The drafts say when they were last changed, so whoever follows them can ask to be
// told of that as well. A draft is for the callers its own list names, and one that is
// kept from a caller is kept from them in both readings of the list.
describe("a followed list that is asked for changes", () => {
  // What stamps a record in memory reads the clock, which is the test's here. A draft
  // changed in the millisecond it was made in says that it was not changed.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const passes = (milliseconds: number): void => {
    vi.setSystemTime(Date.now() + milliseconds);
  };

  /** Two drafts made long ago, one of the caller's and one of a stranger's, and a way to write to either. */
  const drafting = async () => {
    // The connection's clock with it. One that stood still would hold a draft made long
    // ago to be a recent one, and leave its change to the reading of what is new.
    const app = started({ now: () => Date.now() });
    const { ask, caller } = app;
    const as = async (subject: string, method: string, path: string, body: unknown) => {
      const before = caller.now;

      caller.now = { ...READER, subject };

      const answer = await ask(path, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      caller.now = before;
      expect(answer.ok).toBe(true);

      return ((await answer.json()) as Readonly<{ id: string }>).id;
    };
    const make = (subject: string, text: string) =>
      as(subject, "POST", "/drafts", { text, readers: [subject] });
    const [mine, theirs] = [await make("a reader", "Mine"), await make("a stranger", "Theirs")];

    // Longer than a write may take, and one made since: a draft made a moment ago is
    // left to the reading of what is new, whoever it is.
    passes(60_000);
    await make("a reader", "Just now");

    return {
      ...app,
      as,
      make,
      change: async (subject: string, which: "mine" | "theirs", text: string): Promise<void> => {
        passes(5);
        await as(subject, "PATCH", `/drafts/${which === "mine" ? mine : theirs}`, { text });
        await settled();
      },
    };
  };
  const textsIn = (text: string | undefined): readonly string[] =>
    [...(text ?? "").matchAll(/"text":"([^"]*)"/g)].map(([, said]) => said ?? "");
  /**
   * What is new, and the reading of what was changed that follows it at once and finds
   * nothing. They are sent one after the other, and over a socket can come in one read.
   */
  const alone = async (
    stream: Readonly<{ next: () => Promise<string | undefined> }>,
  ): Promise<string> => {
    const first = (await stream.next()) ?? "";
    const text = first.endsWith(`\n\n${NOTHING}`) ? first : `${first}${await stream.next()}`;

    expect(text.endsWith(`\n\n${NOTHING}`)).toBe(true);

    return text;
  };

  it("tells what was changed of a draft that is the caller's, and of no other", async () => {
    const { open, change, turn, wake, begun, askedChanged } = await drafting();
    const stream = await open("?changes=true", "/drafts");
    const heard: (string | undefined)[] = [];

    expect(textsIn(await alone(stream))).toEqual(["Mine", "Just now"]);

    const quiet = stream.next().then((text) => heard.push(text));

    await settled();
    await change("a stranger", "theirs", "Not for them");
    // The list keeps to its turn: nobody looks, and nothing is said.
    expect(await wake()).toBe(0);
    expect(askedChanged).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([]);
    expect(begun()).toBe(1);
    turn();
    await quiet;
    expect(heard).toEqual([NOTHING]);

    // Changed twice before the next look: told once, as it is by then.
    await change("a reader", "mine", "Mine, once");
    await change("a reader", "mine", "Mine, twice");
    turn();

    const told = await stream.next();

    expect(told).toMatch(/^event: changed\nid: \S+\ndata: /);
    expect(textsIn(told)).toEqual(["Mine, twice"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
  });

  it("tells a draft that was made once, as new", async () => {
    const { open, make, turn } = await drafting();
    const stream = await open("?changes=true", "/drafts");

    await alone(stream);
    await make("a reader", "Another");
    turn();

    const told = await alone(stream);

    expect(told).not.toContain("event: changed");
    expect(textsIn(told)).toEqual(["Another"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
  });

  // The statement for what was changed waits for a place while the process is busy, and
  // who a draft is for is not asked again after it. So nothing new is kept for it.
  it("sends a new draft before it asks for what was changed, by when it may be kept from the caller", async () => {
    const { open, as, turn, askedChanged, inProcess } = await drafting();
    const stream = await open("?changes=true", "/drafts");
    const log: string[] = [];
    const unhooked = askedChanged.getMockImplementation();

    if (unhooked === undefined) throw new Error("Nothing answers for the changes");

    await stream.next();
    // For the reading that is owed, or for the turn before the next.
    turn();
    expect(await stream.next()).toBe(NOTHING);

    const both = ["a reader", "a stranger"];
    const id = await as("a stranger", "POST", "/drafts", { text: "For both", readers: both });

    askedChanged.mockImplementationOnce(async (...query) => {
      log.push("asked for what was changed");
      await as("a stranger", "PATCH", `/drafts/${id}`, { readers: ["a stranger"] });

      return unhooked(...query);
    });
    turn();
    log.push(...textsIn(await stream.next()));
    turn();
    // Nothing more is told. The reading that was owed says so at once and the turn after
    // it says so again: over a socket the two can come in one read.
    expect([NOTHING, `${NOTHING}${NOTHING}`]).toContain(await stream.next());

    const inOrder = ["For both", "asked for what was changed"];

    // Read from a socket, when it was sent is not to be seen.
    expect(inProcess ? log : [...log].sort()).toEqual(inOrder);
  });

  it("tells no change to whoever did not ask, nor to one who may no longer be told", async () => {
    const { open, change, turn, caller } = await drafting();
    const [plain, asking] = [await open("", "/drafts"), await open("?changes=true", "/drafts")];

    await plain.next();
    await alone(asking);
    await change("a reader", "mine", "Mine, changed");
    turn();
    turn();
    expect(await plain.next()).toBe(NOTHING);
    expect(textsIn(await asking.next())).toEqual(["Mine, changed"]);
    await change("a reader", "mine", "Mine, again");
    caller.now = { ...READER, subject: "a stranger" };
    turn();
    turn();
    expect(await asking.next()).toBeUndefined();
  });
});
