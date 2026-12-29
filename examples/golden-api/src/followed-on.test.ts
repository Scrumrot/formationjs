import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createApp, memoryRepositories } from "../followed/hono/src/app";
import { createMessageClient } from "../followed/hono/src/messages";
import type { Message, MessageFollowOnEvent } from "../followed/hono/src/messages";
import { createRemarkClient } from "../followed/hono/src/remarks";
import type { Remark, RemarkFollowOnEvent } from "../followed/hono/src/remarks";
import { INFO, as, people, post, quiet, time } from "./followed-app";
import type { Ask } from "./serving";

// `followOn`: a list followed by a program, for as long as it runs. One connection is
// `followed.test.ts`'s to hold. What is under test here is what comes between two of
// them: where the next goes on from, how long it waits, and that a program that acts on
// what it is told is not told it twice.
//
// Most cases are a service that answers as it is written down, since a busy one, a
// connection that is cut and a record told again are not to be had of a real one when a
// test wants them. The first are the real routes. Nothing sleeps: a pause is over as soon
// as it is asked for, and is written down.

/** How long a client reads nothing before it gives a connection up. No case waits for it. */
const SILENCE = 20_000;

/** One answer of the service that is written down: what it says, or that it cannot be reached. */
type Answer = Response | "unreachable";

const THREAD = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";
const START = Date.UTC(2026, 4, 1, 12);
const at = (seconds: number): string => new Date(START + seconds * 1_000).toISOString();
const idOf = (number: number): string =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

const remark = (number: number, body: string, changed: number, made = number): Remark => ({
  id: idOf(number),
  threadId: THREAD,
  body,
  author: "ada",
  createdAt: at(made),
  updatedAt: at(changed),
});
const message = (number: number, made = number): Message => ({
  id: idOf(number),
  threadId: THREAD,
  body: `Number ${number}`,
  author: "ada",
  createdAt: at(made),
});

const CURRENT = "event: current\ndata: {}\n\n";
const news = (after: string, record: Remark | Message): string =>
  `id: ${after}\ndata: ${JSON.stringify(record)}\n\n`;
const change = (after: string, record: Remark): string => `event: changed\n${news(after, record)}`;

/** A connection that tells this, and is then closed in order or cut. */
const telling = (text: string, then: "ends" | "cut" = "ends"): Response => {
  const pieces = [new TextEncoder().encode(text)][Symbol.iterator]();

  return new Response(
    new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          const next = pieces.next();

          if (next.done !== true) return controller.enqueue(next.value);

          return then === "ends"
            ? controller.close()
            : controller.error(new Error("Connection reset"));
        },
      },
      { highWaterMark: 0 },
    ),
    { headers: { "content-type": "text/event-stream" } },
  );
};
const page = (...items: readonly (Remark | Message)[]): Response =>
  Response.json({ items, total: items.length });
const busy = (seconds: number): Response =>
  Response.json({ error: "busy" }, { status: 503, headers: { "retry-after": String(seconds) } });

/** A service that gives these answers, one after the other, and then has its caller stop. */
const answering = (...answers: readonly Answer[]) => {
  const left = answers[Symbol.iterator]();
  const stop = new AbortController();
  const asked: string[] = [];
  const waits: number[] = [];
  const options = {
    fetch: async (url: string): Promise<Response> => {
      const next = left.next();

      if (next.done === true) {
        stop.abort();
        throw new Error("Hung up");
      }

      asked.push(decodeURIComponent(url));

      if (next.value === "unreachable") throw new Error("Connection refused");

      return next.value;
    },
    wait: (milliseconds: number): Promise<void> => {
      if (milliseconds === SILENCE) return new Promise(() => undefined);

      waits.push(milliseconds);

      return Promise.resolve();
    },
  };

  return {
    remarks: createRemarkClient({ url: "/remarks", ...options }),
    messages: createMessageClient({ url: "/messages", ...options }),
    stop,
    asked,
    waits,
  };
};

const heard = () => {
  const told: string[] = [];

  return {
    told,
    onEvent: ({ kind, record }: RemarkFollowOnEvent | MessageFollowOnEvent): void =>
      void told.push(`${kind} ${record.body}`),
  };
};

/** Whether each wait is what it should be, and up to a quarter more. */
const expectWaits = (waits: readonly number[], seconds: readonly number[]): void => {
  expect(waits).toHaveLength(seconds.length);
  seconds.forEach((second, index) => {
    expect(waits[index]).toBeGreaterThanOrEqual(second * 1_000);
    expect(waits[index]).toBeLessThanOrEqual(second * 1_250);
  });
};

describe("a list followed for as long as a program runs, on the real routes", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The app, a client whose token is fetched for each request, and all that was sent to it. */
  const started = async () => {
    const times = time(Date.now);
    const { known, identify } = people();
    const app = createApp(memoryRepositories(), INFO, identify, quiet, times.following);
    const ask: Ask = async (path, init) => app.request(path, init);
    // Each connection that was opened, with who asked, and what it was sent.
    const connections: { url: string; token: string | null; sent: string }[] = [];
    const tokens = { given: 0 };
    const options = {
      // A token is good for one request, so one that is used again is refused.
      headers: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        tokens.given += 1;
        known.set(`token ${tokens.given}`, {
          kind: "identified",
          subject: "ada",
          roles: ["reader"],
        });
        known.delete(`token ${tokens.given - 1}`);

        return { authorization: `token ${tokens.given}` };
      },
      fetch: async (url: string, init?: RequestInit): Promise<Response> => {
        const answer = await app.request(url, init);

        if (answer.headers.get("content-type")?.startsWith("text/event-stream") !== true) {
          return answer;
        }

        const connection = {
          url: decodeURIComponent(url),
          token: new Headers(init?.headers).get("authorization"),
          sent: "",
        };
        const decoder = new TextDecoder();

        connections.push(connection);

        return new Response(
          answer.body?.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform: (chunk, controller) => {
                connection.sent += decoder.decode(chunk, { stream: true });
                controller.enqueue(chunk);
              },
            }),
          ),
          answer,
        );
      },
      wait: (milliseconds: number): Promise<void> =>
        milliseconds === SILENCE ? new Promise(() => undefined) : Promise.resolve(),
    };
    const thread = await post(ask, "ada", "/threads", { subject: "x", members: ["ada"] });
    const passes = (milliseconds: number): void => {
      vi.setSystemTime(Date.now() + milliseconds);
    };
    const say = async (list: "/remarks" | "/messages", body: string): Promise<string> => {
      passes(5);

      return post(ask, "ada", list, { threadId: thread, body });
    };
    const correct = async (id: string, body: string): Promise<void> => {
      passes(5);

      const answer = await ask(`/remarks/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", ...as("ada") },
        body: JSON.stringify({ body }),
      });

      expect(answer.status).toBe(200);
    };
    /** Waits until the last of so many connections has told what the list has. */
    const caughtUp = (count: number): Promise<void> =>
      vi.waitFor(() => {
        expect(connections).toHaveLength(count);
        expect(connections[count - 1]?.sent).toContain("event: current");
      });

    return { ...times, options, connections, thread, say, correct, caughtUp };
  };

  it("tells each state of a record once, over connections the service closes in order", async () => {
    const { options, connections, thread, say, correct, caughtUp, turn, end } = await started();
    const { told, onEvent } = heard();
    const stop = new AbortController();

    // Also where the case fails, or it would go on following beside the next.
    onTestFinished(() => stop.abort());

    await say("/remarks", "Before");

    const over = createRemarkClient({ url: "/remarks", ...options }).followOn(
      { filter: { threadId: thread } },
      onEvent,
      stop.signal,
    );

    await caughtUp(1);

    const id = await say("/remarks", "One");

    turn();
    await vi.waitFor(() => expect(told).toEqual(["record One"]));
    await correct(id, "One, corrected");
    turn();
    await vi.waitFor(() => expect(told).toHaveLength(2));
    end();
    await caughtUp(2);
    // The service told it again, which is what a program is not to hear of.
    expect(connections[1]?.sent).toContain(id);
    expect(told).toEqual(["record One", "changed One, corrected"]);
    // And a state it has not told comes, on this connection as on the last.
    await correct(id, "One, once more");
    turn();
    await vi.waitFor(() => expect(told).toHaveLength(3));
    await say("/remarks", "Two");
    turn();
    await vi.waitFor(() => expect(told).toHaveLength(4));
    stop.abort();
    expect(await over).toEqual({ kind: "stopped" });
    expect(told).toEqual([
      "record One",
      "changed One, corrected",
      "changed One, once more",
      "record Two",
    ]);
    // The first began at a moment, and the second went on from a place.
    expect(connections[0]?.url).toMatch(/[?&]changes=\d{4}-/);
    expect(connections[0]?.url).not.toContain("after=");
    expect(connections[1]?.url).toMatch(/[?&]after=/);
    expect(connections[1]?.url).toContain("changes=true");
    // Each was asked with a token of its own, which was a promise.
    expect(new Set(connections.map(({ token }) => token)).size).toBe(2);
  });

  it("does the same for a list that tells no changes", async () => {
    const { options, connections, say, caughtUp, turn, end } = await started();
    const { told, onEvent } = heard();
    const stop = new AbortController();

    // Also where the case fails, or it would go on following beside the next.
    onTestFinished(() => stop.abort());

    await say("/messages", "Before");

    const over = createMessageClient({ url: "/messages", ...options }).followOn(
      {},
      onEvent,
      stop.signal,
    );

    await caughtUp(1);

    const id = await say("/messages", "One");

    turn();
    await vi.waitFor(() => expect(told).toEqual(["record One"]));
    end();
    await caughtUp(2);
    expect(connections[1]?.sent).toContain(id);
    await say("/messages", "Two");
    turn();
    await vi.waitFor(() => expect(told).toHaveLength(2));
    stop.abort();
    expect(await over).toEqual({ kind: "stopped" });
    expect(told).toEqual(["record One", "record Two"]);
  });

  it("waits for headers that are a promise in every call, and sends the body as it was", async () => {
    const { options, thread } = await started();
    const client = createRemarkClient({ url: "/remarks", ...options });
    const body = { threadId: thread, body: "As it was" };
    const created = client.create(body);

    // Whoever called has its body back at once, as it always had.
    body.body = "Changed since";
    expect(await created).toMatchObject({ kind: "created", record: { body: "As it was" } });
    expect(await client.createFromCsv(`threadId,body\r\n${thread},In a file\r\n`)).toEqual({
      kind: "ok",
      created: 1,
    });
    expect(await client.list()).toMatchObject({ kind: "ok", page: { total: 2 } });
    // One that comes to nothing is a request that never arrived, and no rejection.
    expect(
      await createRemarkClient({
        ...options,
        url: "/remarks",
        headers: () => Promise.reject(new Error("No token")),
      }).list(),
    ).toMatchObject({ kind: "unreachable", cause: new Error("No token") });
  });
});

describe("a list followed for as long as a program runs", () => {
  it("goes on from the place it got to, through a cut, a busy service and one that is away", async () => {
    const one = remark(1, "One", 1);
    const changed = remark(1, "One, changed", 5);
    const service = answering(
      telling(news("a1", one) + CURRENT, "cut"),
      busy(7),
      "unreachable",
      // Told again as it was, then as it is by now: as new, and as a change.
      telling(news("a2", one) + news("a3", changed) + change("a4", changed) + CURRENT),
      new Response("<h1>Down</h1>", { status: 502 }),
      telling(change("a5", changed) + news("a6", remark(2, "Two", 6)) + CURRENT),
    );
    const { told, onEvent } = heard();

    expect(await service.remarks.followOn({ from: "start" }, onEvent, service.stop.signal)).toEqual(
      { kind: "stopped" },
    );
    expect(told).toEqual(["record One", "changed One, changed", "record Two"]);
    expect(service.asked).toEqual([
      "/remarks?changes=true",
      "/remarks?after=a1&changes=true",
      "/remarks?after=a1&changes=true",
      "/remarks?after=a1&changes=true",
      "/remarks?after=a4&changes=true",
      "/remarks?after=a4&changes=true",
    ]);
    // The cut, what the busy service said, the one that was away as the third in a row,
    // and the 502. None after the two that were closed in order.
    expectWaits(service.waits, [1, 7, 4, 1]);
  });

  it("waits longer each time, and no longer than half a minute", async () => {
    const service = answering(
      ...Array.from({ length: 8 }, () => "unreachable" as const),
      telling(CURRENT, "cut"),
      "unreachable",
    );

    await service.remarks.followOn({ from: "start" }, () => undefined, service.stop.signal);
    // From the start again once a connection has told something.
    expectWaits(service.waits, [1, 2, 4, 8, 16, 30, 30, 30, 1, 2]);
  });

  it("goes on at once after a connection that was closed in order, but not round and round", async () => {
    const service = answering(
      telling(CURRENT),
      telling(CURRENT),
      telling(CURRENT),
      telling(news("a1", remark(1, "One", 1)) + CURRENT),
      telling(CURRENT),
      // Closed before it said anything, which is no such end.
      telling(""),
    );

    await service.remarks.followOn({ from: "start" }, () => undefined, service.stop.signal);
    expect(service.asked).toHaveLength(6);
    expectWaits(service.waits, [1, 1, 1]);
  });

  it("begins from now: by the newest there are, whatever it takes to be told them", async () => {
    const [one, two] = [remark(1, "One", 90), remark(2, "Two", 60)];
    const service = answering(
      "unreachable",
      page(one, two),
      "unreachable",
      // Known, unknown and from before, known and changed, and new.
      telling(
        change("a1", one) +
          change("a2", remark(3, "Three, long ago", 59)) +
          change("a3", remark(2, "Two, changed", 95)) +
          news("a4", remark(4, "Four", 96)),
      ),
    );
    const { told, onEvent } = heard();

    await service.remarks.followOn({ filter: { threadId: THREAD } }, onEvent, service.stop.signal);
    expect(told).toEqual(["changed Two, changed", "record Four"]);
    expect(service.asked).toEqual([
      `/remarks?limit=20&threadId=${THREAD}&sort=-updatedAt`,
      `/remarks?limit=20&threadId=${THREAD}&sort=-updatedAt`,
      // Half a minute before the last that was changed.
      `/remarks?changes=${at(60)}&threadId=${THREAD}`,
      `/remarks?changes=${at(60)}&threadId=${THREAD}`,
    ]);
  });

  it("does not reach back past the newest it knows, and takes an empty list from its start", async () => {
    const twenty = Array.from({ length: 20 }, (_, index) => message(100 - index));
    const many = answering(page(...twenty), telling(CURRENT));
    const none = answering(page(), telling(news("a1", message(1))));
    const { told, onEvent } = heard();

    await many.messages.followOn({}, onEvent, many.stop.signal);
    expect(many.asked).toEqual([
      "/messages?limit=20&sort=-createdAt",
      `/messages?createdAt.from=${new Date(START + 81_001).toISOString()}`,
    ]);
    await none.messages.followOn({ from: "now" }, onEvent, none.stop.signal);
    expect(none.asked[1]).toBe("/messages");
    expect(told).toEqual(["record Number 1"]);
  });

  it("begins at a moment, and keeps to it on every connection", async () => {
    const changing = answering(telling(CURRENT), telling(CURRENT));
    const plain = answering(telling(news("a1", message(5))), telling(CURRENT));

    await changing.remarks.followOn({ from: at(3) }, () => undefined, changing.stop.signal);
    expect(changing.asked).toEqual([`/remarks?changes=${at(3)}`, `/remarks?changes=${at(3)}`]);
    // Of two moments, the later.
    await plain.messages.followOn(
      { from: at(3), filter: { "createdAt.from": at(1) } },
      () => undefined,
      plain.stop.signal,
    );
    expect(plain.asked).toEqual([
      `/messages?createdAt.from=${at(3)}`,
      `/messages?after=a1&createdAt.from=${at(3)}`,
    ]);

    const later = answering(telling(CURRENT));

    await later.messages.followOn(
      { from: at(3), filter: { "createdAt.from": at(9) } },
      () => undefined,
      later.stop.signal,
    );
    expect(later.asked).toEqual([`/messages?createdAt.from=${at(9)}`]);
  });

  it.each([
    {
      what: "a 401",
      answer: () => new Response("", { status: 401 }),
      reply: { kind: "unauthenticated" },
    },
    {
      what: "a 403",
      answer: () => new Response("", { status: 403 }),
      reply: { kind: "forbidden" },
    },
    {
      what: "a question that cannot be read",
      answer: () =>
        Response.json(
          { error: "invalid", issues: [{ path: "changes", message: "No" }] },
          { status: 422 },
        ),
      reply: { kind: "invalid", issues: [{ path: "changes", message: "No" }] },
    },
    {
      what: "a page to sign in on",
      answer: () => new Response("<form>", { headers: { "content-type": "text/html" } }),
      reply: { kind: "unexpected", status: 200 },
    },
  ])("is over at $what, from the list or from a connection", async ({ answer, reply }) => {
    const first = answering(answer());
    const later = answering(page(), telling(CURRENT), answer());

    expect(await first.remarks.followOn({}, () => undefined, first.stop.signal)).toEqual(reply);
    expect(await later.remarks.followOn({}, () => undefined, later.stop.signal)).toEqual(reply);
    expect(later.asked).toHaveLength(3);
    expect([...first.waits, ...later.waits]).toEqual([]);
  });

  it("waits for each to be dealt with, and rejects with what its caller threw", async () => {
    const service = answering(
      telling(news("a1", remark(1, "One", 1)) + news("a2", remark(2, "Two", 2))),
      telling(news("a3", remark(3, "Three", 3))),
    );
    const steps: string[] = [];

    await expect(
      service.remarks.followOn(
        { from: "start" },
        async ({ record }) => {
          steps.push(`${record.body} begins`);
          await new Promise((resolve) => setImmediate(resolve));
          steps.push(`${record.body} ends`);

          if (record.body === "Three") throw new Error("Mine");
        },
        service.stop.signal,
      ),
    ).rejects.toThrow("Mine");
    expect(steps).toEqual([
      "One begins",
      "One ends",
      "Two begins",
      "Two ends",
      "Three begins",
      "Three ends",
    ]);
  });

  it("stops when it is told to: before it asks, while the list is asked for, and while it waits", async () => {
    const before = answering(page());

    before.stop.abort();
    expect(await before.remarks.followOn({}, () => undefined, before.stop.signal)).toEqual({
      kind: "stopped",
    });

    // A service that never answers, over a `fetch` that looks at the signal as the
    // platform's does.
    const asking = new AbortController();
    const silent = createRemarkClient({
      url: "/remarks",
      fetch: (_url, init) =>
        new Promise((_, refuse) => {
          init?.signal?.addEventListener("abort", () => refuse(new Error("Aborted")));
          setImmediate(() => asking.abort());
        }),
    });

    expect(await silent.followOn({}, () => undefined, asking.signal)).toEqual({ kind: "stopped" });

    const waiting = new AbortController();
    const tried = vi.fn(() => Promise.reject(new Error("Connection refused")));
    const away = createRemarkClient({
      url: "/remarks",
      fetch: tried,
      wait: (_milliseconds, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve());
          setImmediate(() => waiting.abort());
        }),
    });

    expect(await away.followOn({}, () => undefined, waiting.signal)).toEqual({ kind: "stopped" });
    expect(tried).toHaveBeenCalledOnce();
  });

  it("remembers the newest that were made and the newest that were changed, and no more", async () => {
    const MANY = 60_001;
    // The first was made before all the others and changed after them. The second is as old
    // and was not.
    const all = Array.from({ length: MANY }, (_, index) =>
      remark(index, `${index}`, index === 0 ? MANY : index, index),
    );
    const again = [0, 1, MANY - 20_000, MANY - 1].flatMap((number) => all[number] ?? []);
    const service = answering(
      telling(all.map((record, index) => news(`a${index}`, record)).join("")),
      telling(again.map((record) => news("b", record)).join("")),
    );
    const told: string[] = [];

    await service.remarks.followOn(
      { from: "start" },
      ({ record }) => void told.push(record.body),
      service.stop.signal,
    );
    expect(told.slice(0, MANY)).toEqual(all.map(({ body }) => body));
    // Only what no connection goes back so far as to tell is forgotten.
    expect(told.slice(MANY)).toEqual(["1"]);

    const messages = Array.from({ length: MANY }, (_, index) => message(index));
    const plain = answering(
      telling(messages.map((record, index) => news(`a${index}`, record)).join("")),
      telling(
        [0, MANY - 20_000, MANY - 1]
          .flatMap((number) => messages[number] ?? [])
          .map((record) => news("b", record))
          .join(""),
      ),
    );
    const { told: heardOf, onEvent } = heard();

    await plain.messages.followOn({ from: "start" }, onEvent, plain.stop.signal);
    expect(heardOf.slice(MANY)).toEqual(["record Number 0"]);
  });
});
