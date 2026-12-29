import { NoticeListPage as CachedNoticeListPage } from "@generated/followed-cached/resources/notices/NoticeListPage";
import { DataProvider, cacheFor } from "@generated/followed-cached/web/data";
import { NoticeListPage } from "@generated/followed/resources/notices/NoticeListPage";
import {
  createNoticeClient,
  type NoticeClient,
  type NoticeFollowEvent,
  type NoticeFollowReply,
  type NoticeWire,
} from "@generated/followed/resources/notices/client";
import {
  type NoticeFollowOptions,
  type NoticeFollowing,
  useNoticeFollow,
} from "@generated/followed/resources/notices/useNoticeFollow";
import { type Api, type Viewer, pages } from "@generated/followed/web/pages";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A list that is followed: the generated hook, over a client that answers as
 * a test tells it to, and the generated page over the same.
 *
 * The hook is held by what it asks the client for and what it hands on. The
 * waits are the test's own (`wait`), so that how long one is can be read and
 * nothing here sleeps for it. The page is held by what it says and by which
 * rows it shows, since the one thing it must never do is move them by itself.
 */

const seen = { state: "visible" };

vi.spyOn(document, "visibilityState", "get").mockImplementation(
  () => seen.state as DocumentVisibilityState,
);

/** The tab goes behind another, or comes back. */
const tabIs = (state: "visible" | "hidden"): void =>
  act(() => {
    seen.state = state;
    document.dispatchEvent(new Event("visibilitychange"));
  });

afterEach(() => {
  cleanup();
  seen.state = "visible";
});

const FIRST = Date.parse("2026-12-01T09:00:00.000Z");

/** The notice made so many seconds after nine, whose key says which. */
const notice = (second: number, body = `Notice ${second}`): NoticeWire => ({
  id: `00000000-0000-4000-8000-${String(second).padStart(12, "0")}`,
  body,
  kind: "news",
  createdAt: new Date(FIRST + second * 1_000).toISOString(),
});

type Query = Parameters<NoticeClient["follow"]>[0];
type Listed = NonNullable<Parameters<NoticeClient["list"]>[0]>;
type ListReply = Awaited<ReturnType<NoticeClient["list"]>>;

/** One connection, as the service would see it: what it was asked, and what to do with it. */
type Stream = Readonly<{
  query: Query;
  signal: AbortSignal | undefined;
  tell: (event: NoticeFollowEvent) => Promise<void>;
  end: (reply: NoticeFollowReply) => Promise<void>;
}>;

/**
 * A client with a list of its own, whose every connection is held open until
 * the test ends it. As the generated one does, it answers `stopped` when its
 * signal is aborted and rejects with what `onEvent` threw.
 */
const following = (
  options: Readonly<{ stored?: readonly NoticeWire[]; list?: () => ListReply | undefined }> = {},
) => {
  const held: { stored: readonly NoticeWire[] } = { stored: options.stored ?? [] };
  const streams: Stream[] = [];
  const asked: Listed[] = [];
  const client: NoticeClient = {
    ...createNoticeClient({
      url: "/api/notices",
      fetch: () => Promise.reject(new Error("Not asked for here.")),
    }),
    list: (query = {}) => {
      asked.push(query);

      const since = query.filter?.["createdAt.from"];
      const kept = held.stored.filter(
        (one) =>
          (since === undefined || one.createdAt >= since) &&
          (query.filter?.kind === undefined || one.kind === query.filter.kind),
      );
      const inOrder = query.sort?.descending === true ? [...kept].reverse() : kept;
      const offset = query.offset ?? 0;

      return Promise.resolve(
        options.list?.() ?? {
          kind: "ok",
          page: {
            items: inOrder.slice(offset, offset + (query.limit ?? 50)),
            total: kept.length,
            limit: query.limit ?? 50,
            offset,
          },
        },
      );
    },
    follow: (query, onEvent, signal) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener("abort", () => resolve({ kind: "stopped" }));
        streams.push({
          query,
          signal,
          tell: (event) =>
            act(async () => {
              try {
                await onEvent(event);
              } catch (cause) {
                reject(cause as Error);
              }
            }),
          end: (reply) => act(async () => resolve(reply)),
        });
      }),
    create: (body) => {
      const record = notice(held.stored.length + 1, body.body);

      held.stored = [...held.stored, record];

      return Promise.resolve({ kind: "created", record });
    },
    read: () => Promise.resolve({ kind: "not_found" }),
  };

  return {
    client,
    /** Every connection made, in order, those that are over among them. */
    streams,
    /** Every question put to the list. */
    asked,
    /** The connections nobody has let go of. */
    open: (): readonly Stream[] => streams.filter(({ signal }) => signal?.aborted !== true),
    /** A notice somebody else stores. */
    store: (record: NoticeWire): void => {
      held.stored = [...held.stored, record];
    },
    /** The last connection, once there are `count` of them. */
    stream: async (count: number): Promise<Stream> => {
      await waitFor(() => expect(streams).toHaveLength(count));

      const last = streams[count - 1];

      if (last === undefined) throw new Error("There is no such connection.");

      return last;
    },
  };
};

type Fake = ReturnType<typeof following>;

const record = (one: NoticeWire): NoticeFollowEvent => ({
  kind: "record",
  record: one,
  after: `after ${one.body}`,
});
const CURRENT: NoticeFollowEvent = { kind: "current" };

/** The hook, drawn on its own, with waits that are over when the test says. */
const drawn = (
  fake: Fake,
  options: Partial<NoticeFollowOptions> = {},
  wrapper?: typeof StrictMode,
) => {
  const told: string[] = [];
  const waits: Readonly<{ milliseconds: number; over: () => Promise<void> }>[] = [];
  const hook = renderHook(
    (changes: Partial<NoticeFollowOptions>) =>
      useNoticeFollow({
        client: fake.client,
        onRecord: ({ body }) => {
          told.push(body);
        },
        wait: (milliseconds, signal) =>
          new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve());
            waits.push({ milliseconds, over: () => act(async () => resolve()) });
          }),
        ...options,
        ...changes,
      }),
    { initialProps: {}, ...(wrapper === undefined ? {} : { wrapper }) },
  );

  return {
    ...hook,
    told,
    waits,
    now: (): NoticeFollowing => hook.result.current,
    /** The last wait, once there are `count`: how long it is, and then over. */
    waited: async (count: number): Promise<number> => {
      await waitFor(() => expect(waits).toHaveLength(count));
      await waits[count - 1]?.over();

      return waits[count - 1]?.milliseconds ?? 0;
    },
  };
};

/** A wait of so long, or up to a quarter more. */
const about = (waited: number, milliseconds: number): void => {
  expect(waited).toBeGreaterThanOrEqual(milliseconds);
  expect(waited).toBeLessThanOrEqual(milliseconds * 1.25);
};

const settled = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("the hook that follows a list", () => {
  it("begins from what there is now, and hands on only what comes after it", async () => {
    const fake = following({ stored: [notice(1), notice(100)] });
    const hook = drawn(fake, { filter: { kind: "news" } });

    expect(hook.now()).toEqual({ kind: "starting" });

    const stream = await fake.stream(1);

    // Half a minute back from the newest, by the service's own stamp.
    expect(stream.query).toEqual({
      filter: { kind: "news", "createdAt.from": notice(70).createdAt },
    });
    await stream.tell(record(notice(100)));
    // Stored before the newest, and seen after it: new all the same.
    await stream.tell(record(notice(99)));
    await stream.tell(CURRENT);
    await stream.tell(record(notice(101)));

    expect(hook.now()).toEqual({ kind: "following" });
    expect(hook.told).toEqual(["Notice 99", "Notice 101"]);
  });

  it("does not take for new what there was before the records it asked about", async () => {
    const fake = following({ stored: Array.from({ length: 30 }, (_, at) => notice(at)) });
    drawn(fake);

    // Thirty in as many seconds, and twenty were asked for: 10 is the oldest.
    expect((await fake.stream(1)).query.filter?.["createdAt.from"]).toBe(
      new Date(Date.parse(notice(10).createdAt) + 1).toISOString(),
    );
  });

  it("begins at the start of the list where it is asked to", async () => {
    const fake = following({ stored: [notice(1)] });
    const hook = drawn(fake, { from: "start" });
    const stream = await fake.stream(1);

    expect(stream.query).toEqual({});
    expect(fake.asked).toEqual([]);
    await stream.tell(record(notice(1)));
    expect(hook.told).toEqual(["Notice 1"]);
    expect(hook.now()).toEqual({ kind: "starting" });
    await stream.tell(CURRENT);
    expect(hook.now()).toEqual({ kind: "following" });
  });

  it("goes on from the last place when a connection ends, and tells nothing twice", async () => {
    const fake = following();
    const hook = drawn(fake);
    const first = await fake.stream(1);

    await first.tell(CURRENT);
    await first.tell(record(notice(1)));
    await first.end({ kind: "ended", after: "after Notice 1" });

    // In order, so nobody is told that anything is wrong.
    expect(hook.now()).toEqual({ kind: "following" });
    about(await hook.waited(1), 1_000);

    const second = await fake.stream(2);

    expect(second.query).toEqual({ after: "after Notice 1" });
    await second.tell(record(notice(1)));
    await second.tell(record(notice(2)));
    expect(hook.told).toEqual(["Notice 1", "Notice 2"]);
    expect(fake.open()).toHaveLength(2);
  });

  it("waits longer after each failure, and from the start again once it has heard something", async () => {
    const fake = following();
    const hook = drawn(fake);

    await (await fake.stream(1)).end({ kind: "unreachable", cause: undefined });
    expect(hook.now()).toEqual({ kind: "waiting", because: "unreachable", failures: 1 });
    about(await hook.waited(1), 1_000);
    await (await fake.stream(2)).end({ kind: "unexpected", status: 502 });
    expect(hook.now()).toEqual({ kind: "waiting", because: "unexpected", failures: 2 });
    about(await hook.waited(2), 2_000);
    await (await fake.stream(3)).end({ kind: "cut" });
    expect(hook.now()).toEqual({ kind: "waiting", because: "cut", failures: 3 });
    about(await hook.waited(3), 4_000);

    const fourth = await fake.stream(4);

    // Not following until it has caught up.
    expect(hook.now()).toEqual({ kind: "waiting", because: "cut", failures: 3 });
    await fourth.tell(CURRENT);
    expect(hook.now()).toEqual({ kind: "following" });
    await fourth.end({ kind: "cut" });
    expect(hook.now()).toEqual({ kind: "waiting", because: "cut", failures: 1 });
    about(await hook.waited(4), 1_000);
  });

  it("waits no more than half a minute", async () => {
    const fake = following();
    const hook = drawn(fake);
    const times = [1, 2, 3, 4, 5, 6, 7];
    const waited = await times.reduce<Promise<readonly number[]>>(async (before, time) => {
      const so = await before;

      await (await fake.stream(time)).end({ kind: "cut" });

      return [...so, await hook.waited(time)];
    }, Promise.resolve([]));

    expect(waited).toHaveLength(7);
    about(waited[6] ?? 0, 30_000);
  });

  it("waits as long as a service that is full says", async () => {
    const fake = following();
    const hook = drawn(fake);

    await (await fake.stream(1)).end({ kind: "busy", retryAfter: 45 });
    expect(hook.now()).toEqual({ kind: "waiting", because: "busy", failures: 1 });
    about(await hook.waited(1), 45_000);
    await (await fake.stream(2)).end({ kind: "busy", retryAfter: 0 });
    about(await hook.waited(2), 1_000);
  });

  it.each([
    [{ kind: "unauthenticated" }, "unauthenticated"],
    [{ kind: "invalid", issues: [] }, "invalid"],
    [{ kind: "unexpected", status: 404 }, "unexpected"],
  ] as const)("ends where the answer is %o, and goes on when it is told to", async (reply, why) => {
    const fake = following();
    const hook = drawn(fake);

    await (await fake.stream(1)).end(reply);
    await settled();

    const now = hook.now();

    expect(now).toMatchObject({ kind: "ended", because: why });
    expect(hook.waits).toHaveLength(0);
    expect(fake.streams).toHaveLength(1);

    act(() => (now.kind === "ended" ? now.again() : undefined));
    await fake.stream(2);
    expect(hook.now()).toEqual({ kind: "starting" });
  });

  it("does not try again because the tab was hidden and shown, once it has ended", async () => {
    const fake = following();
    const hook = drawn(fake);

    await (await fake.stream(1)).end({ kind: "unauthenticated" });
    await waitFor(() => expect(hook.now()).toMatchObject({ kind: "ended" }));

    const asked = fake.asked.length;

    tabIs("hidden");
    await settled();
    tabIs("visible");
    await settled();

    const now = hook.now();

    // What it ended with stands, and nothing was sent to be refused again.
    expect(now).toMatchObject({ kind: "ended", because: "unauthenticated" });
    expect(fake.streams).toHaveLength(1);
    expect(fake.asked).toHaveLength(asked);

    act(() => (now.kind === "ended" ? now.again() : undefined));
    await fake.stream(2);
    expect(hook.now()).toEqual({ kind: "starting" });
  });

  it("tries again where it is put off and on, once it has ended", async () => {
    const fake = following();
    const hook = drawn(fake);

    await (await fake.stream(1)).end({ kind: "unauthenticated" });
    await waitFor(() => expect(hook.now()).toMatchObject({ kind: "ended" }));
    hook.rerender({ enabled: false });
    expect(hook.now()).toEqual({ kind: "off" });
    hook.rerender({ enabled: true });
    await fake.stream(2);
    expect(fake.open()).toHaveLength(1);
  });

  it("ends where the list itself is refused, and opens no connection", async () => {
    const fake = following({ list: () => ({ kind: "unauthenticated" }) });
    const hook = drawn(fake);

    await waitFor(() =>
      expect(hook.now()).toMatchObject({ kind: "ended", because: "unauthenticated" }),
    );
    expect(fake.streams).toHaveLength(0);
  });

  it("lets go of a place the service no longer takes, once", async () => {
    const fake = following();
    const hook = drawn(fake, { from: "start" });
    const first = await fake.stream(1);

    await first.tell(record(notice(1)));
    await first.end({ kind: "cut", after: "after Notice 1" });
    await hook.waited(1);

    const second = await fake.stream(2);

    expect(second.query).toEqual({ after: "after Notice 1" });
    await second.end({ kind: "invalid", issues: [] });

    const third = await fake.stream(3);

    expect(third.query).toEqual({});
    await third.tell(record(notice(1)));
    await third.tell(record(notice(2)));
    expect(hook.told).toEqual(["Notice 1", "Notice 2"]);
  });

  it("says that it failed where what it hands a record to throws, and lets that be heard", async () => {
    const heard: unknown[] = [];
    const hear = (cause: unknown): void => {
      heard.push(cause);
    };
    const thrown = new Error("Not a record this screen can draw.");
    // The runner's own listeners would fail the test for what it is about.
    const others = process.listeners("unhandledRejection");

    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", hear);

    try {
      const fake = following();
      const hook = drawn(fake, {
        onRecord: () => {
          throw thrown;
        },
      });

      await (await fake.stream(1)).tell(record(notice(1)));
      await settled();
      expect(hook.now()).toMatchObject({ kind: "ended", because: "failed" });
      expect(heard).toEqual([thrown]);
    } finally {
      process.removeListener("unhandledRejection", hear);
      others.forEach((listener) => process.on("unhandledRejection", listener));
    }
  });

  it.each(["now", "start"] as const)(
    "holds one connection where React draws it twice, from %s",
    async (from) => {
      const fake = following({ stored: [notice(1)] });
      // Itself and not in a component of its own: React draws twice only what is
      // new under a `StrictMode` that is the first thing there is.
      drawn(fake, { from }, StrictMode);

      await fake.stream(1);
      await settled();
      // Not one of two that is still open: the first drawing never made one.
      expect(fake.streams).toHaveLength(1);
      expect(fake.open()).toHaveLength(1);
    },
  );

  it("lets go of its connection when what draws it leaves", async () => {
    const fake = following();
    const hook = drawn(fake);

    await fake.stream(1);
    hook.unmount();
    await settled();
    expect(fake.open()).toHaveLength(0);
    expect(fake.streams).toHaveLength(1);
  });

  it("does not try again once what draws it has left", async () => {
    const fake = following();
    const hook = drawn(fake);

    await (await fake.stream(1)).end({ kind: "cut" });
    await waitFor(() => expect(hook.waits).toHaveLength(1));
    hook.unmount();
    await settled();
    expect(fake.streams).toHaveLength(1);
  });

  it("begins anew for another viewer, and lets go of the last one's first", async () => {
    const fake = following();
    const hook = drawn(fake, { viewer: "ana" });
    const first = await fake.stream(1);

    await first.tell(CURRENT);
    await first.tell(record(notice(1)));
    hook.rerender({ viewer: "ben" });
    expect(first.signal?.aborted).toBe(true);
    expect(hook.now()).toEqual({ kind: "starting" });

    // From no place: that one was ana's.
    expect((await fake.stream(2)).query).toEqual({});
    // Hers, on its way when she left.
    await first.tell(record(notice(2)));
    expect(hook.told).toEqual(["Notice 1"]);
    expect(fake.open()).toHaveLength(1);
  });

  it("begins anew for another filter, and not for the same one made again", async () => {
    const fake = following();
    const hook = drawn(fake, { filter: { kind: "news" } });

    await fake.stream(1);
    hook.rerender({ filter: { kind: "news" } });
    await settled();
    expect(fake.streams).toHaveLength(1);
    hook.rerender({ filter: { kind: "warning" } });
    expect((await fake.stream(2)).query).toEqual({ filter: { kind: "warning" } });
    expect(fake.open()).toHaveLength(1);
  });

  it("follows nothing where it is not to", async () => {
    const fake = following();
    const hook = drawn(fake, { enabled: false });

    await settled();
    expect(hook.now()).toEqual({ kind: "off" });
    expect(fake.asked).toEqual([]);
    expect(fake.streams).toEqual([]);
  });

  it("holds no connection while nobody can see the tab, and goes on from its place", async () => {
    const fake = following();
    const hook = drawn(fake);
    const first = await fake.stream(1);

    await first.tell(CURRENT);
    await first.tell(record(notice(1)));
    tabIs("hidden");
    expect(first.signal?.aborted).toBe(true);
    expect(hook.now()).toEqual({ kind: "hidden" });
    await settled();
    expect(fake.streams).toHaveLength(1);
    tabIs("visible");
    expect((await fake.stream(2)).query).toEqual({ after: "after Notice 1" });
  });

  it("knows what there was when a tab was opened that nobody could see", async () => {
    seen.state = "hidden";

    const fake = following({ stored: [notice(1)] });
    const hook = drawn(fake);

    await waitFor(() => expect(fake.asked).toHaveLength(1));
    await settled();
    expect(fake.streams).toHaveLength(0);
    fake.store(notice(2));
    tabIs("visible");

    const stream = await fake.stream(1);

    await stream.tell(record(notice(1)));
    await stream.tell(record(notice(2)));
    expect(hook.told).toEqual(["Notice 2"]);
    expect(fake.asked).toHaveLength(1);
  });
});

const API: Api = { url: "/api", fetch: () => Promise.reject(new Error("Not asked for here.")) };
const ANA: Viewer = { kind: "signed-in", subject: "ana", roles: [] };

const rows = (): readonly string[] =>
  screen.queryAllByText(/^Notice \d+$/).map((cell) => cell.textContent ?? "");

/** The line over the table, which is read out once a screen reader is idle. */
const line = (): Element => {
  const [only, ...others] = document.querySelectorAll('p[aria-live="polite"]');

  if (only === undefined || others.length > 0) throw new Error("not one line");

  return only;
};

const said = (): string => line().textContent ?? "";

/** Every answer of the list, from here on, waits until what this hands back is called. */
const heldAtTheDoor = (fake: Fake): (() => Promise<void>) => {
  const list = fake.client.list;
  const door: { open: () => void } = { open: () => undefined };
  const shut = new Promise<void>((resolve) => {
    door.open = resolve;
  });

  vi.spyOn(fake.client, "list").mockImplementation(async (query) => {
    const reply = await list(query);

    await shut;

    return reply;
  });

  return () => act(async () => door.open());
};

describe.each([
  {
    how: "asks the client itself",
    page: (client: NoticeClient) => <NoticeListPage client={client} pageSize={2} />,
  },
  {
    how: "reads through a cache",
    page: (client: NoticeClient) => (
      <DataProvider api={API} viewer={ANA}>
        <CachedNoticeListPage client={client} pageSize={2} />
      </DataProvider>
    ),
  },
])("a page of a list that is followed, which $how", ({ page }) => {
  afterEach(() => cacheFor(API, ANA).clear());

  const opened = async (stored: readonly NoticeWire[]) => {
    const fake = following({ stored });
    const user = userEvent.setup();

    render(page(fake.client));

    const stream = await fake.stream(1);

    await stream.tell(CURRENT);
    await waitFor(() => expect(rows()).toHaveLength(Math.min(2, stored.length)));

    return { fake, user, stream };
  };

  it("says how many are new, moves no row by itself, and asks when it is told to", async () => {
    const { fake, user, stream } = await opened([notice(1)]);

    expect(said()).toBe("");
    fake.store(notice(2));
    await stream.tell(record(notice(2)));
    fake.store(notice(3));
    await stream.tell(record(notice(3)));
    expect(said()).toBe("2 new");
    expect(rows()).toEqual(["Notice 1"]);

    const before = fake.asked.length;

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(rows()).toEqual(["Notice 1", "Notice 2"]));
    expect(fake.asked).toHaveLength(before + 1);
    // The third is on the next page of it, and is no news any more: the list
    // was asked and says that there are three.
    expect(said()).toBe("");
    expect(fake.streams).toHaveLength(1);
  });

  it("keeps the newest thousand it was told, and says where there are more", async () => {
    const { user, stream } = await opened([notice(1)]);
    // Drawn once for all of them, and not once for each.
    const told = (from: number, count: number): Promise<void> =>
      act(() =>
        Array.from({ length: count }, (_, place) => notice(from + place)).reduce(
          (before, one) => before.then(() => stream.tell(record(one))),
          Promise.resolve(),
        ),
      );

    await told(2, 999);
    expect(said()).toBe("999 new");
    await told(1_001, 6);
    expect(said()).toBe("1000+ new");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(said()).toBe(""));
    await stream.tell(record(notice(2_000)));
    expect(said()).toBe("1 new");
  });

  it("asks again as the page is asking: the same filter, order and place", async () => {
    const { fake, user, stream } = await opened([notice(1), notice(2), notice(3)]);

    await user.click(screen.getByRole("button", { name: "Body" }));
    await waitFor(() => expect(fake.asked.at(-1)?.sort).toEqual({ by: "body" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(rows()).toEqual(["Notice 3"]));

    const shown = fake.asked.at(-1);

    expect(shown).toMatchObject({ offset: 2, sort: { by: "body" } });
    await stream.tell(record(notice(4)));
    expect(said()).toBe("1 new");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(said()).toBe(""));
    expect(fake.asked.at(-1)).toEqual(shown);
  });

  it("counts what is told while the list is being asked for", async () => {
    const { fake, user, stream } = await opened([notice(1)]);

    fake.store(notice(2));
    await stream.tell(record(notice(2)));

    // One is told between the question and its answer.
    const open = heldAtTheDoor(fake);

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await stream.tell(record(notice(9)));
    await open();
    await waitFor(() => expect(rows()).toEqual(["Notice 1", "Notice 2"]));
    expect(said()).toBe("1 new");
  });

  it("does not call new what was made on it", async () => {
    const { fake, user, stream } = await opened([notice(1), notice(2)]);

    await user.click(screen.getByRole("button", { name: "New notice" }));

    const dialog = await screen.findByRole("dialog");

    await user.type(within(dialog).getByLabelText(/Body/), "Notice 3");
    await user.click(within(dialog).getByRole("button", { name: /save|submit|create/i }));
    await waitFor(() => expect(screen.getByText(/of 3$/).textContent).toBe("1 to 2 of 3"));
    // On the next page, so that no row in view is why it is not counted.
    expect(rows()).toEqual(["Notice 1", "Notice 2"]);
    await stream.tell(record(notice(3)));
    expect(said()).toBe("");
    await stream.tell(record(notice(4)));
    expect(said()).toBe("1 new");
    expect(fake.streams).toHaveLength(1);
  });

  it("follows the list as it is narrowed, and drops the count of the last one", async () => {
    const { fake, user, stream } = await opened([notice(1)]);

    await stream.tell(record(notice(2)));
    expect(said()).toBe("1 new");

    const open = heldAtTheDoor(fake);

    await user.type(screen.getByLabelText("Body"), "ice");
    await user.keyboard("{Enter}");
    // At once, and not when the new list is here: it is another list's.
    expect(said()).toBe("");
    await open();

    const second = await fake.stream(2);

    expect(second.query.filter).toMatchObject({ "body.contains": "ice" });
    expect(said()).toBe("");
    expect(fake.open()).toHaveLength(1);
  });

  it("says when nobody is counting, and counts again from the button", async () => {
    const { fake, user, stream } = await opened([notice(1)]);

    await stream.end({ kind: "invalid", issues: [] });
    await waitFor(() => expect(said()).toBe("Stopped checking for new ones"));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await fake.stream(2);
    expect(said()).toBe("");
  });

  it("draws its line before there is anything to say", async () => {
    await opened([notice(1)]);

    // An element that is put in the page with its text is often not read out.
    expect(line().textContent).toBe("");
    // The pager's is still the one status there is, as in every created
    // project's own test of its pages.
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Refresh" }).disabled).toBe(false);
  });
});

describe("a followed list and the app's cache", () => {
  afterEach(() => cacheFor(API, ANA).clear());

  it("is told that what it holds is behind, and asks for nothing by itself", async () => {
    const fake = following({ stored: [notice(1)] });

    render(
      <DataProvider api={API} viewer={ANA}>
        <CachedNoticeListPage client={fake.client} pageSize={2} />
      </DataProvider>,
    );

    const stream = await fake.stream(1);

    await waitFor(() => expect(rows()).toEqual(["Notice 1"]));

    const queries = () => cacheFor(API, ANA).getQueryCache().getAll();
    const asked = fake.asked.length;

    expect(queries().map(({ state }) => state.isInvalidated)).toEqual([false]);
    await stream.tell(record(notice(2)));
    expect(queries().map(({ state }) => state.isInvalidated)).toEqual([true]);
    await settled();
    expect(fake.asked).toHaveLength(asked);
    // And what it holds is still what the routes answered.
    expect(JSON.stringify(queries().map(({ state }) => state.data))).not.toContain("Notice 2");
  });

  it("drops what it holds where the one who follows is no longer known", async () => {
    const fake = following({ stored: [notice(1)] });

    render(
      <DataProvider api={API} viewer={ANA}>
        <CachedNoticeListPage client={fake.client} pageSize={2} />
      </DataProvider>,
    );

    const stream = await fake.stream(1);

    await waitFor(() => expect(rows()).toEqual(["Notice 1"]));
    await stream.end({ kind: "unauthenticated" });
    await settled();
    expect(
      JSON.stringify(
        cacheFor(API, ANA)
          .getQueryCache()
          .getAll()
          .map(({ state }) => state.data ?? null),
      ),
    ).not.toContain("Notice 1");
  });
});

describe("the page of a followed list in the app", () => {
  const found = pages.find(({ path }) => path === "/notices");

  if (found === undefined) throw new Error("There is no page of notices.");

  const { Page, shownTo } = found;

  it("follows as whoever is looking, and as nobody once they leave", async () => {
    const asked: Readonly<{ url: string; signal: AbortSignal }>[] = [];
    const api: Api = {
      url: "/api",
      fetch: (url, init) => {
        const stream = new Headers(init?.headers).get("accept") === "text/event-stream";

        if (!stream) {
          return Promise.resolve(
            Response.json({ items: [notice(1)], total: 1, limit: 25, offset: 0 }),
          );
        }
        if (init?.signal != null) asked.push({ url: String(url), signal: init.signal });

        return Promise.resolve(
          new Response(new ReadableStream(), {
            headers: { "content-type": "text/event-stream" },
          }),
        );
      },
    };
    const view = render(<Page api={api} viewer={ANA} />);

    await waitFor(() => expect(asked).toHaveLength(1));
    // The same `api`, as where a card says who it is.
    view.rerender(<Page api={api} viewer={{ kind: "signed-in", subject: "ben", roles: [] }} />);
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    view.unmount();
    await waitFor(() => expect(asked.map(({ signal }) => signal.aborted)).toEqual([true, true]));
    expect(shownTo({ kind: "anonymous" })).toBe(false);
  });
});
