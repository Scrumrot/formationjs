import { describe, expect, it, vi } from "vitest";

import {
  afterEvent,
  nextAfter,
  NOTHING,
  readAll,
  recordsOf,
  SLOWLY,
  triedAgainIn,
  waitAfter,
} from "../src/web/inbox/follow";
import type { Followed, FollowEvent, Stamped } from "../src/web/inbox/follow";
import type { ListReply } from "../src/web/inbox/kinds";
import { problemIn } from "../src/web/inbox/words";

// How a list is kept up to date, with no timer, no browser and no service.

const told = (id: string): FollowEvent<Stamped> => ({
  kind: "record",
  record: { id },
  after: `after ${id}`,
});

const afterAll = (...events: readonly FollowEvent<Stamped>[]): Followed<Stamped> =>
  events.reduce<Followed<Stamped>>(afterEvent, NOTHING);

const ids = (held: Followed<Stamped>): readonly string[] => recordsOf(held).map(({ id }) => id);

const page = (items: readonly Stamped[], next?: string): ListReply<Stamped> => ({
  kind: "ok",
  page: { items, ...(next === undefined ? {} : { next }) },
});

describe("what is held of a list that is followed", () => {
  it("is each record once, however often it is told", () => {
    const held = afterAll(told("a"), told("b"));
    const next = afterEvent(held, told("c"));

    expect(ids(next)).toEqual(["a", "b", "c"]);
    // Nothing new: the same thing, so that nothing is drawn or read again for it.
    expect(afterEvent(next, told("a"))).toBe(next);
    // And what was held is as it was, for whoever still has it.
    expect(ids(held)).toEqual(["a", "b"]);
  });

  it("is news with each record and with each connection that has caught up", () => {
    const held = afterAll(told("a"), { kind: "current" });

    expect(NOTHING.current).toBe(false);
    expect(held).toMatchObject({ current: true, heard: 2 });
    // A second connection tells nothing new, and the lists beside it may have
    // gained something while there was none.
    expect(afterEvent(held, { kind: "current" }).heard).toBe(3);
  });

  it("is reached again once a connection has caught up", () => {
    const away = { ...afterAll(told("a")), failures: 2, unreachable: true };

    expect(afterEvent(away, { kind: "current" }).failures).toBe(0);
  });
});

describe("a connection that is over", () => {
  it("goes on from its place, at once when it was closed in order", () => {
    expect(nextAfter({ kind: "ended", after: "x" }, 0)).toMatchObject({ in: 0, after: "x" });
    expect(nextAfter({ kind: "cut", after: "x" }, 0)).toMatchObject({ in: 1000, after: "x" });
  });

  it("waits as long as a service with no room says, and says so", () => {
    const next = nextAfter({ kind: "busy", retryAfter: 5 }, 2);

    // The service's wait and not the one a third failure is given.
    expect(next).toMatchObject({ kind: "again", in: 5000, failures: 3 });
    expect(next.kind === "again" ? problemIn(next) : undefined).toBe(
      "The service has no room to keep this up to date. Trying again in 5 seconds.",
    );
  });

  it("says nothing of room once it fails for another reason", () => {
    const next = nextAfter({ kind: "unexpected" }, 1);

    expect(next.kind === "again" ? problemIn(next) : undefined).toBe(
      "The service could not answer. Trying again in 12 seconds.",
    );
  });

  it("begins again from the start after a failure, later each time and then no later", () => {
    const next = nextAfter({ kind: "unexpected" }, 1);

    expect(next).toEqual({ kind: "again", in: 12_000, failures: 2, unreachable: false });
    expect(nextAfter({ kind: "unreachable" }, 0)).toMatchObject({ failures: 1, unreachable: true });
    expect([1, 2, 3, 9].map(triedAgainIn)).toEqual([6000, 12_000, 30_000, 30_000]);
  });

  it("is not made again where the answer would be the same", () => {
    (["stopped", "unauthenticated", "forbidden", "invalid"] as const).forEach((kind) =>
      expect(nextAfter({ kind }, 0), kind).toEqual({ kind: "over" }),
    );
  });
});

describe("a list that is read", () => {
  it("is read on to its end, narrowed the same way throughout", async () => {
    const list = vi
      .fn<Parameters<typeof readAll<Stamped, object>>[0]>()
      .mockResolvedValueOnce(page([{ id: "a" }], "on"))
      .mockResolvedValueOnce(page([{ id: "b" }]));
    const filter = { threadId: "t" };

    expect(await readAll(list, filter)).toEqual({
      kind: "read",
      records: [{ id: "a" }, { id: "b" }],
    });
    expect(list.mock.calls).toEqual([
      [{ limit: 200, filter }],
      [{ limit: 200, filter, after: "on" }],
    ]);
  });

  it("is a failure where it fails half way, and nothing of it is kept", async () => {
    const list = vi
      .fn<Parameters<typeof readAll<Stamped, object>>[0]>()
      .mockResolvedValueOnce(page([{ id: "a" }], "on"))
      .mockResolvedValueOnce({ kind: "unreachable" });

    expect(await readAll(list, {})).toEqual({ kind: "failed", unreachable: true });
  });
});

describe("the wait before the next look", () => {
  const last = { at: 100_000, failures: 0, heard: 4 };
  const pace = { now: 100_000, shownAt: 0, heard: 4 };

  it("is none for the first, for news, and when the tab was shown again since the last", () => {
    expect(waitAfter(undefined, pace)).toBe(0);
    expect(waitAfter(last, { ...pace, heard: 5 })).toBe(0);
    expect(waitAfter(last, { ...pace, shownAt: 100_001 })).toBe(0);
  });

  it("is a slow one otherwise, counted from the end of the last", () => {
    expect(waitAfter(last, pace)).toBe(SLOWLY);
    expect(waitAfter(last, { ...pace, now: 102_000 })).toBe(SLOWLY - 2000);
    expect(waitAfter(last, { ...pace, now: 200_000 })).toBe(0);
  });

  it("is the one a service that is away is given, after a look that failed", () => {
    expect(waitAfter({ ...last, failures: 1 }, pace)).toBe(6000);
  });
});
