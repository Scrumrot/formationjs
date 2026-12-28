import { HandoverListPage as CachedHandoverListPage } from "@generated/followed-cached/resources/handovers/HandoverListPage";
import { DataProvider, cacheFor } from "@generated/followed-cached/web/data";
import { HandoverListPage } from "@generated/followed/resources/handovers/HandoverListPage";
import {
  createHandoverClient,
  type HandoverClient,
  type HandoverFollowEvent,
  type HandoverFollowReply,
  type HandoverWire,
} from "@generated/followed/resources/handovers/client";
import {
  type HandoverFollowOptions,
  useHandoverFollow,
} from "@generated/followed/resources/handovers/useHandoverFollow";
import type { Api, Viewer } from "@generated/followed/web/pages";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A list that is followed and says when its records were last changed: what the
 * generated hook does with `onChanged`, and what the generated page counts. What a
 * hook does of a connection that is lost, of a hidden tab and of a refusal is held
 * in `follow.test.tsx`, and is the same code.
 */

afterEach(cleanup);

const FIRST = Date.parse("2026-12-01T09:00:00.000Z");
const at = (second: number): string => new Date(FIRST + second * 1_000).toISOString();

/** The handover made so many seconds after nine, and last changed at another where that is given. */
const handover = (made: number, changed = made, body = `Handover ${made}`): HandoverWire => ({
  id: `00000000-0000-4000-8000-${String(made).padStart(12, "0")}`,
  body,
  kind: "news",
  createdAt: at(made),
  updatedAt: at(changed),
});

type Query = Parameters<HandoverClient["follow"]>[0];
type Listed = NonNullable<Parameters<HandoverClient["list"]>[0]>;
type Stream = Readonly<{
  query: Query;
  signal: AbortSignal | undefined;
  tell: (event: HandoverFollowEvent) => Promise<void>;
  end: (reply: HandoverFollowReply) => Promise<void>;
}>;

/** A client with a list of its own, whose every connection is held open until the test ends it. */
const following = (stored: readonly HandoverWire[] = []) => {
  const held: { stored: readonly HandoverWire[] } = { stored };
  const streams: Stream[] = [];
  const asked: Listed[] = [];
  // The answer to a save waits for the one of these, and that of the list for the
  // other, where a test has shut it.
  const door = { saves: Promise.resolve(), lists: Promise.resolve() };
  const store = (record: HandoverWire): void => {
    held.stored = [...held.stored.filter(({ id }) => id !== record.id), record];
  };
  const client: HandoverClient = {
    ...createHandoverClient({
      url: "/api/handovers",
      fetch: () => Promise.reject(new Error("Not asked for here.")),
    }),
    list: (query = {}) => {
      asked.push(query);

      const by = query.sort?.by === "updatedAt" ? "updatedAt" : "createdAt";
      const kept = [...held.stored].sort((left, right) => (left[by] < right[by] ? -1 : 1));
      const inOrder = query.sort?.descending === true ? kept.reverse() : kept;
      const offset = query.offset ?? 0;

      return door.lists.then(() => ({
        kind: "ok",
        page: {
          items: inOrder.slice(offset, offset + (query.limit ?? 50)),
          total: kept.length,
          limit: query.limit ?? 50,
          offset,
        },
      }));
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
    read: (id) => {
      const record = held.stored.find((one) => one.id === id);

      return Promise.resolve(
        record === undefined ? { kind: "not_found" } : { kind: "found", record, version: '"1"' },
      );
    },
    create: ({ body }) => {
      const record = handover(500, 500, body);

      store(record);

      return Promise.resolve({ kind: "created", record });
    },
    update: (id, { body }) => {
      const before = held.stored.find((one) => one.id === id);

      if (before === undefined) return Promise.resolve({ kind: "not_found" });

      const record = { ...before, body, updatedAt: at(600) };

      store(record);

      return door.saves.then(() => ({ kind: "replaced", record }));
    },
  };

  return {
    client,
    streams,
    asked,
    store,
    /** Keeps every answer of one kind back from here on, until what this hands back is called. */
    hold: (which: "saves" | "lists"): (() => Promise<void>) => {
      const opening: { open: () => void } = { open: () => undefined };

      door[which] = new Promise((resolve) => {
        opening.open = resolve;
      });

      return () => act(async () => opening.open());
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

const told = (kind: "record" | "changed", record: HandoverWire): HandoverFollowEvent => ({
  kind,
  record,
  after: `${kind} ${record.id} ${record.updatedAt}`,
});
const CURRENT: HandoverFollowEvent = { kind: "current" };

const drawn = (
  fake: ReturnType<typeof following>,
  options: Partial<HandoverFollowOptions> = {},
  changes = true,
) => {
  const heard: string[] = [];
  const hearing = (kind: string) => (record: HandoverWire) => {
    heard.push(`${kind} ${record.body} at ${(Date.parse(record.updatedAt) - FIRST) / 1_000}`);
  };
  const hook = renderHook(
    (given: Partial<HandoverFollowOptions>) =>
      useHandoverFollow({
        client: fake.client,
        onRecord: hearing("new"),
        ...(changes ? { onChanged: hearing("changed") } : {}),
        wait: () => Promise.resolve(),
        ...options,
        ...given,
      }),
    { initialProps: {} },
  );

  return { ...hook, heard };
};

describe("the hook that follows a list, given what is to be done with a change", () => {
  it("begins from what there is now, and leaves the filter as it was given", async () => {
    const fake = following([handover(1), handover(2, 100), handover(3)]);
    const hook = drawn(fake, { filter: { kind: "news" } });
    const stream = await fake.stream(1);

    expect(fake.asked[0]?.sort).toEqual({ by: "updatedAt", descending: true });
    // Half a minute back from the last change. Asked as a filter it would be when
    // one was made, and the first of these could change and never be told.
    expect(stream.query).toEqual({ filter: { kind: "news" }, changes: at(70) });
    // Known as it is.
    await stream.tell(told("changed", handover(2, 100)));
    await stream.tell(CURRENT);
    await stream.tell(told("changed", handover(1, 101)));
    await stream.tell(told("record", handover(102)));
    await stream.tell(told("changed", handover(102, 103)));
    // One it was never told of, which became the caller's.
    await stream.tell(told("changed", handover(50, 104)));

    expect(hook.heard).toEqual([
      "changed Handover 1 at 101",
      "new Handover 102 at 102",
      "changed Handover 102 at 103",
      "changed Handover 50 at 104",
    ]);
  });

  it("asks for no change where nothing is to be done with one", async () => {
    const fake = following([handover(1), handover(2, 100)]);
    const hook = drawn(fake, {}, false);
    const stream = await fake.stream(1);

    expect(fake.asked[0]?.sort).toEqual({ by: "createdAt", descending: true });
    expect(Object.keys(stream.query)).toEqual(["filter"]);
    await stream.tell(told("record", handover(2, 101)));
    await stream.tell(told("record", handover(3)));
    expect(hook.heard).toEqual(["new Handover 3 at 3"]);

    // Asked for from here on: another following, from what there is then.
    hook.rerender({ onChanged: () => undefined });
    expect((await fake.stream(2)).query).toHaveProperty("changes");
    expect(stream.signal?.aborted).toBe(true);
  });

  it("tells each change once, over a connection that is lost", async () => {
    const fake = following([handover(1)]);
    const hook = drawn(fake, { from: "start" });
    const first = await fake.stream(1);

    expect(first.query).toEqual({ changes: true });
    await first.tell(told("record", handover(1)));
    await first.tell(told("changed", handover(1, 10)));
    await first.end({ kind: "cut" });

    const second = await fake.stream(2);

    expect(second.query).toEqual({
      after: told("changed", handover(1, 10)).kind + ` ${handover(1).id} ${at(10)}`,
      changes: true,
    });
    // What comes again, as it was, and as new though it was changed since.
    await second.tell(told("changed", handover(1, 10)));
    await second.tell(told("record", handover(1, 20)));
    await second.tell(told("changed", handover(1, 30)));
    expect(hook.heard).toEqual([
      "new Handover 1 at 1",
      "changed Handover 1 at 10",
      "changed Handover 1 at 20",
      "changed Handover 1 at 30",
    ]);
  });

  it("says nothing of what is older than where it began, also when it goes on from a place", async () => {
    // Twenty are asked for, so it begins just after the oldest of those.
    const fake = following(Array.from({ length: 30 }, (_, second) => handover(second)));
    const hook = drawn(fake);
    const first = await fake.stream(1);

    expect(first.query.changes).toBe(new Date(FIRST + 10_001).toISOString());
    await first.tell(told("changed", handover(3, 40)));
    await first.end({ kind: "ended" });

    const second = await fake.stream(2);

    // From its place, and with no moment beside it, which the routes refuse.
    expect(second.query).toMatchObject({ after: expect.any(String) as string, changes: true });
    await second.tell(told("record", handover(9)));
    expect(hook.heard).toEqual(["changed Handover 3 at 40"]);
  });

  it("begins at its moment again where nothing was told before it was cut", async () => {
    const fake = following([handover(100)]);

    drawn(fake);
    await (await fake.stream(1)).end({ kind: "cut" });
    expect((await fake.stream(2)).query).toEqual({ changes: at(70) });
  });
});

const API: Api = { url: "/api", fetch: () => Promise.reject(new Error("Not asked for here.")) };
const ANA: Viewer = { kind: "signed-in", subject: "ana", roles: [] };

const rows = (): readonly string[] =>
  screen.queryAllByText(/^Handover \d+/).map((cell) => cell.textContent ?? "");

const said = (): string => document.querySelector('p[aria-live="polite"]')?.textContent ?? "none";

describe.each([
  {
    how: "asks the client itself",
    page: (client: HandoverClient) => <HandoverListPage client={client} pageSize={2} />,
  },
  {
    how: "reads through a cache",
    page: (client: HandoverClient) => (
      <DataProvider api={API} viewer={ANA}>
        <CachedHandoverListPage client={client} pageSize={2} />
      </DataProvider>
    ),
  },
])("a page of a list whose changes are told, which $how", ({ page }) => {
  afterEach(() => cacheFor(API, ANA).clear());

  const opened = async (stored: readonly HandoverWire[]) => {
    const fake = following(stored);
    const user = userEvent.setup();

    render(page(fake.client));

    const stream = await fake.stream(1);

    await stream.tell(CURRENT);
    await waitFor(() => expect(rows()).toHaveLength(Math.min(2, stored.length)));

    return { fake, user, stream };
  };

  it("says how many are new and how many were changed, and moves no row by itself", async () => {
    const { fake, user, stream } = await opened([handover(1), handover(2)]);
    const tell = async (kind: "record" | "changed", one: HandoverWire): Promise<void> => {
      fake.store(one);
      await stream.tell(told(kind, one));
    };

    expect(stream.query).toHaveProperty("changes");
    await tell("changed", handover(2, 100, "Handover 2, put right"));
    expect(said()).toBe("1 changed");
    // The same one again is one that was changed, and not two.
    await tell("changed", handover(2, 101, "Handover 2, put right again"));
    expect(said()).toBe("1 changed");
    await tell("record", handover(102));
    // New, and changed before anybody asked for it: new.
    await tell("changed", handover(102, 103));
    await tell("record", handover(104));
    expect(said()).toBe("2 new, 1 changed");
    expect(rows()).toEqual(["Handover 1", "Handover 2"]);

    const before = fake.asked.length;

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(rows()).toEqual(["Handover 1", "Handover 2, put right again"]));
    expect(said()).toBe("");
    expect(fake.asked).toHaveLength(before + 1);
    expect(fake.streams).toHaveLength(1);
  });

  it("does not count a change that the rows in view have", async () => {
    const { fake, user, stream } = await opened([handover(1), handover(2)]);

    fake.store(handover(2, 100, "Handover 2, put right"));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(rows()).toEqual(["Handover 1", "Handover 2, put right"]));
    await stream.tell(told("changed", handover(2, 100, "Handover 2, put right")));
    expect(said()).toBe("");
    // And one that came to the rows as new and was changed since is a change.
    await stream.tell(told("record", handover(1, 101)));
    expect(said()).toBe("1 changed");
  });

  it("does not count what was made or changed on it, and does when somebody else has written since", async () => {
    const { fake, user, stream } = await opened([handover(1), handover(2)]);

    await user.click(screen.getAllByRole("button", { name: /^Edit/ })[1] as HTMLElement);

    const dialog = await screen.findByRole("dialog");
    const body = within(dialog).getByLabelText(/Body/);

    await waitFor(() => expect((body as HTMLInputElement).value).toBe("Handover 2"));
    await user.clear(body);
    await user.type(body, "Handover 2, mine");

    // Told before the answer to the save is here, and so counted until it is.
    const mine = handover(2, 600, "Handover 2, mine");
    const answer = fake.hold("saves");

    await user.click(within(dialog).getByRole("button", { name: /save|submit|update/i }));
    await stream.tell(told("changed", mine));
    expect(said()).toBe("1 changed");
    // Off the count for being hers, and not for the list having it: that is not here yet.
    const listed = fake.hold("lists");

    await answer();
    await waitFor(() => expect(said()).toBe(""));
    expect(rows()).toEqual(["Handover 1", "Handover 2"]);
    await listed();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(rows()).toEqual(["Handover 1", "Handover 2, mine"]));
    expect(said()).toBe("");
    await stream.tell(told("changed", handover(2, 601, "Handover 2, theirs")));
    expect(said()).toBe("1 changed");

    await user.click(screen.getByRole("button", { name: "New handover" }));

    const another = await screen.findByRole("dialog");

    await user.type(within(another).getByLabelText(/Body/), "Handover 500");
    await user.click(within(another).getByRole("button", { name: /save|submit|create/i }));
    await waitFor(() => expect(screen.getByText(/of 3$/).textContent).toBe("1 to 2 of 3"));
    expect(said()).toBe("");
    await stream.tell(told("record", handover(500, 500)));
    expect(said()).toBe("");
    // Made here, and written to by somebody else before it was told: changed, not new.
    await stream.tell(told("record", handover(500, 700)));
    expect(said()).toBe("1 changed");
  });
});

describe("a change and the app's cache", () => {
  afterEach(() => cacheFor(API, ANA).clear());

  it("marks what the cache holds as behind, and asks for nothing by itself", async () => {
    const fake = following([handover(1)]);

    render(
      <DataProvider api={API} viewer={ANA}>
        <CachedHandoverListPage client={fake.client} pageSize={2} />
      </DataProvider>,
    );

    const stream = await fake.stream(1);

    await waitFor(() => expect(rows()).toEqual(["Handover 1"]));

    const stale = () =>
      cacheFor(API, ANA)
        .getQueryCache()
        .getAll()
        .map(({ state }) => state.isInvalidated);
    const asked = fake.asked.length;

    await stream.tell(CURRENT);
    expect(stale()).toEqual([false]);
    await stream.tell(told("changed", handover(1, 9)));
    expect(stale()).toEqual([true]);
    expect(fake.asked).toHaveLength(asked);
  });
});

vi.spyOn(document, "visibilityState", "get").mockImplementation(() => "visible");
