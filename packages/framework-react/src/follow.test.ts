import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { FollowInput } from "./follow.js";
import { emitFollow } from "./follow.js";

/**
 * The hook that follows a list, run. The golden project draws it with React
 * and a page around it. What is held here is what it keeps for as long as it
 * is drawn, which takes more records than a page is given there, and what a
 * tab that comes back does to one that is over.
 */

const input = (extra: Partial<FollowInput> = {}): FollowInput => ({
  name: "Notice",
  noun: "notice",
  plural: "notices",
  key: "id",
  stamp: { name: "createdAt", from: "createdAt.from" },
  late: 30_000,
  sent: 2,
  client: {
    from: "./client",
    type: "NoticeClient",
    record: "NoticeWire",
    list: { name: "list", done: "ok", others: ["unauthenticated", "unreachable", "unexpected"] },
    follow: {
      name: "follow",
      done: "ended",
      others: ["cut", "stopped", "busy", "invalid", "unauthenticated", "unreachable", "unexpected"],
      reply: "NoticeFollowReply",
    },
  },
  filter: { type: "NoticeFilter", from: "./repository" },
  ...extra,
});

/** A list that can tell of a change as well. */
const CHANGING: Partial<FollowInput> = { change: "updatedAt" };

type Notice = Readonly<{ id: string; createdAt: string; updatedAt: string }>;

/** The moment so many seconds after nine. */
const at = (second: number): string =>
  new Date(Date.parse("2026-12-01T09:00:00.000Z") + second * 1_000).toISOString();

/** The one made at a second, and changed at another where that is said. */
const notice = (made: number, changed = made): Notice => ({
  id: `n${made}`,
  createdAt: at(made),
  updatedAt: at(changed),
});

type Stream = Readonly<{
  query: unknown;
  tell: (kind: "record" | "changed", record: Notice) => void;
  /** That there are no more for now, which the routes say once on each connection. */
  caughtUp: () => void;
  end: (kind: string) => Promise<void>;
}>;
type Following = Readonly<{ kind: string; because?: string; again?: () => void }>;
type Cell = { value: unknown; deps?: readonly unknown[] | undefined; leave?: unknown };

const same = (one: readonly unknown[] | undefined, other: readonly unknown[]): boolean =>
  one !== undefined && one.length === other.length && one.every((held, i) => held === other[i]);

/** Until everything that was answered has been heard. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The hook over a stand-in for React: a cell for each state, reference and
 * memo, and each effect run where what it depends on is another. No wait takes
 * any time, and `streams` is every connection it made.
 */
const run = (extra: Partial<FollowInput> = {}, options: Readonly<Record<string, unknown>> = {}) => {
  const script = ts.transpileModule(emitFollow(input(extra)).content, {
    fileName: "hook.ts",
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const cells: Cell[] = [];
  const turn = { cell: 0, tab: "visible", given: {} as Readonly<Record<string, unknown>> };
  const told: string[] = [];
  const streams: Stream[] = [];
  const effects: (() => void)[] = [];
  const cellOf = (first: () => unknown): Cell => {
    const index = turn.cell;

    turn.cell += 1;
    cells[index] ??= { value: first() };

    return cells[index];
  };
  const react = {
    useState: (initial: unknown) => {
      const cell = cellOf(() => initial);

      return [
        cell.value,
        (next: unknown) => {
          cell.value =
            typeof next === "function" ? (next as (held: unknown) => unknown)(cell.value) : next;
        },
      ];
    },
    useRef: (initial: unknown) => cellOf(() => ({ current: initial })).value,
    useMemo: (make: () => unknown, deps: readonly unknown[]) => {
      const cell = cellOf(() => undefined);

      if (!same(cell.deps, deps)) {
        cell.value = make();
        cell.deps = deps;
      }

      return cell.value;
    },
    useEffect: (effect: () => unknown, deps?: readonly unknown[]) => {
      const cell = cellOf(() => undefined);

      if (deps !== undefined && same(cell.deps, deps)) return;

      cell.deps = deps;
      effects.push(() => {
        if (typeof cell.leave === "function") (cell.leave as () => void)();
        cell.leave = effect();
      });
    },
    useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  };
  const client = {
    list: () => Promise.resolve({ kind: "ok", page: { items: [] } }),
    follow: (query: unknown, onEvent: (event: unknown) => void, signal: AbortSignal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve({ kind: "stopped" }));
        streams.push({
          query,
          tell: (kind, record) => onEvent({ kind, record, after: `after ${record.id}` }),
          caughtUp: () => onEvent({ kind: "current" }),
          end: async (kind) => {
            resolve({ kind, issues: [] });
            await settled();
          },
        });
      }),
  };
  const exported: Record<string, unknown> = {};

  new Function("require", "exports", "document", script)(() => react, exported, {
    get visibilityState() {
      return turn.tab;
    },
  });

  const hook = exported["useNoticeFollow"] as (options: unknown) => Following;
  const onRecord = ({ id }: Notice): void => {
    told.push(id);
  };
  const draw = async (): Promise<Following> => {
    turn.cell = 0;
    hook({ client, onRecord, wait: () => Promise.resolve(), ...options, ...turn.given });
    effects.splice(0).forEach((effect) => effect());
    await settled();
    turn.cell = 0;

    const stood = hook({
      client,
      onRecord,
      wait: () => Promise.resolve(),
      ...options,
      ...turn.given,
    });

    effects.splice(0).forEach((effect) => effect());

    return stood;
  };

  return {
    draw,
    told,
    streams,
    last: (): Stream => {
      const stream = streams[streams.length - 1];

      if (stream === undefined) throw new Error("There is no connection.");

      return stream;
    },
    tab: (state: "visible" | "hidden"): Promise<Following> => {
      turn.tab = state;

      return draw();
    },
    given: (given: Readonly<Record<string, unknown>>): Promise<Following> => {
      turn.given = given;

      return draw();
    },
  };
};

const SECONDS = [1, 2, 3, 4, 5, 6, 7];

describe("what the hook that follows a list keeps of what it told", () => {
  // A connection of these routes remembers two (`sent`), so the hook keeps four.
  it.each([
    { how: "of a list that tells no change", extra: {} },
    { how: "of one that can", extra: CHANGING },
  ])("is the newest and no more, $how", async ({ extra }) => {
    const hook = run(extra, { from: "start" });

    await hook.draw();
    SECONDS.forEach((second) => hook.last().tell("record", notice(second)));
    hook.last().caughtUp();
    await hook.last().end("ended");
    expect(hook.streams).toHaveLength(2);
    expect(hook.last().query).toEqual({ after: "after n7" });
    // What the routes could send again is known still, and is not told again.
    [4, 5, 6, 7].forEach((second) => hook.last().tell("record", notice(second)));
    expect(hook.told).toEqual(["n1", "n2", "n3", "n4", "n5", "n6", "n7"]);
    // And the oldest is not known any more, which no place goes back to.
    hook.last().tell("record", notice(1));
    expect(hook.told).toHaveLength(8);
  });

  it("is all of it where there is no more than that, and a place that is refused is then left for the start", async () => {
    const hook = run({}, { from: "start" });

    await hook.draw();
    [1, 2, 3, 4].forEach((second) => hook.last().tell("record", notice(second)));
    hook.last().caughtUp();
    await hook.last().end("ended");
    await hook.last().end("invalid");
    expect(hook.last().query).toEqual({});
    [1, 2, 3, 4, 5].forEach((second) => hook.last().tell("record", notice(second)));
    expect(hook.told).toEqual(["n1", "n2", "n3", "n4", "n5"]);
  });

  it("is enough where the place itself is refused: it begins where all it is sent is known", async () => {
    const hook = run({}, { from: "start", filter: { kind: "news" } });

    await hook.draw();
    SECONDS.forEach((second) => hook.last().tell("record", notice(second)));
    hook.last().caughtUp();
    await hook.last().end("ended");
    await hook.last().end("invalid");
    // Just after the oldest it knows, and still narrowed as it was.
    expect(hook.last().query).toEqual({
      filter: { kind: "news", "createdAt.from": at(4).replace(".000Z", ".001Z") },
    });
    [5, 6, 7, 8].forEach((second) => hook.last().tell("record", notice(second)));
    expect(hook.told).toEqual(["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"]);
  });

  it("begins at that moment in both orders, where it asks for changes", async () => {
    const changed: string[] = [];
    const hook = run(CHANGING, {
      from: "start",
      onChanged: ({ id }: Notice) => {
        changed.push(id);
      },
    });

    await hook.draw();
    SECONDS.forEach((second) => hook.last().tell("record", notice(second)));
    hook.last().caughtUp();
    await hook.last().end("ended");
    await hook.last().end("invalid");
    expect(hook.last().query).toEqual({ changes: at(4).replace(".000Z", ".001Z") });
    expect(changed).toEqual([]);
  });

  it("keeps the newest made beside many that were changed, since the routes read back in both orders", async () => {
    const changed: string[] = [];
    const hook = run(CHANGING, {
      from: "start",
      onChanged: ({ id }: Notice) => {
        changed.push(id);
      },
    });

    await hook.draw();
    // The last one made, which nobody touches again, and older ones that are
    // changed one after another for hours after it.
    hook.last().tell("record", notice(100));
    SECONDS.forEach((second) => hook.last().tell("changed", notice(second, 1_000 + second)));
    hook.last().caughtUp();
    await hook.last().end("ended");
    hook.last().tell("record", notice(100));
    hook.last().tell("changed", notice(7, 1_007));
    expect(hook.told).toEqual(["n100"]);
    expect(changed).toEqual(["n1", "n2", "n3", "n4", "n5", "n6", "n7"]);
    // One that is changed once more is news, as it was before.
    hook.last().tell("changed", notice(7, 2_000));
    expect(changed.slice(7)).toEqual(["n7"]);
  });

  it("keeps the ones changed last beside the newest made, and begins again where it knows both", async () => {
    const changed: string[] = [];
    const hook = run(CHANGING, {
      from: "start",
      onChanged: ({ id }: Notice) => {
        changed.push(id);
      },
    });

    await hook.draw();
    SECONDS.forEach((second) => hook.last().tell("record", notice(second)));
    // Each is changed long after, the newest first: what is last in one order
    // is first in the other.
    SECONDS.forEach((second) => hook.last().tell("changed", notice(8 - second, 1_000 + second)));
    expect(changed).toEqual(["n7", "n6", "n5", "n4", "n3", "n2", "n1"]);
    hook.last().caughtUp();
    await hook.last().end("ended");
    // The two changed last, which are the two made first.
    [2, 1].forEach((second) => hook.last().tell("changed", notice(second, 1_008 - second)));
    expect(changed).toHaveLength(7);
    await hook.last().end("invalid");
    // Just after the oldest of the four changed last. From just after the
    // oldest of the four made last, it would be told changes it does not know.
    expect(hook.last().query).toEqual({ changes: at(1_004).replace(".000Z", ".001Z") });
  });

  it.each([
    { how: "asking for changes", asked: { onChanged: () => undefined }, start: { changes: true } },
    { how: "asking for none", asked: {}, start: {} },
  ])(
    "is all of it until it has caught up, since what is still to come may be older: $how",
    async ({ asked, start }) => {
      const hook = run(CHANGING, { from: "start", ...asked });

      await hook.draw();
      // Made one after another, and each changed long after the last was made.
      SECONDS.forEach((second) => hook.last().tell("record", notice(second, 1_000 + second)));
      // Cut there, by a service that is started anew and refuses the place. One
      // that nobody was told of was made before the oldest change that is kept.
      await hook.last().end("cut");
      await hook.last().end("invalid");
      expect(hook.last().query).toEqual(start);
      [...SECONDS, 8].forEach((second) =>
        hook.last().tell("record", notice(second, 1_000 + second)),
      );
      expect(hook.told).toEqual(["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"]);
    },
  );

  it("goes back to the moment it had last caught up by, from a later connection that was cut on the way", async () => {
    const hook = run(CHANGING, { from: "start", onChanged: () => undefined });

    await hook.draw();
    SECONDS.forEach((second) => hook.last().tell("record", notice(second)));
    hook.last().caughtUp();
    await hook.last().end("ended");
    // As a tab that was hidden for a day finds it: more than is kept, and not all.
    [8, 9, 10, 11, 12].forEach((second) =>
      hook.last().tell("record", notice(second, 1_000 + second)),
    );
    await hook.last().end("cut");
    await hook.last().end("invalid");
    expect(hook.last().query).toEqual({ changes: at(4).replace(".000Z", ".001Z") });
  });
});

describe("a followed list that is over", () => {
  it("is not tried again by a tab that is hidden and shown, until it is asked to", async () => {
    const hook = run();

    await hook.draw();
    await hook.last().end("unauthenticated");

    const over = await hook.draw();

    expect(over).toMatchObject({ kind: "ended", because: "unauthenticated" });
    expect(await hook.tab("hidden")).toEqual({ kind: "hidden" });
    expect(await hook.tab("visible")).toMatchObject({ kind: "ended", because: "unauthenticated" });
    expect(hook.streams).toHaveLength(1);
    over.again?.();
    await hook.draw();
    expect(hook.streams).toHaveLength(2);
  });

  it("is tried again where it is another list, or was put off and on by whoever draws it", async () => {
    const hook = run();

    await hook.draw();
    await hook.last().end("unauthenticated");
    await hook.given({ viewer: "ben" });
    expect(hook.streams).toHaveLength(2);
    await hook.last().end("unauthenticated");
    expect(await hook.given({ viewer: "ben", enabled: false })).toEqual({ kind: "off" });
    await hook.given({ viewer: "ben", enabled: true });
    expect(hook.streams).toHaveLength(3);
  });

  it("still goes on by itself from a tab that was hidden while it was following", async () => {
    const hook = run();

    await hook.draw();
    hook.last().tell("record", notice(1));
    await hook.tab("hidden");
    expect(hook.streams).toHaveLength(1);
    await hook.tab("visible");
    expect(hook.streams).toHaveLength(2);
    expect(hook.last().query).toEqual({ after: "after n1" });
  });
});
