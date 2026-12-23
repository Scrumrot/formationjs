import { useCallback, useEffect, useState } from "react";

import type { FailureKind, ListReply } from "./kinds";

// How news arrives. A list agents write into is followed: the service keeps a
// connection open and sends each new record on it. The rest are read again
// when one of those has something to tell, and on a slow timer for what no
// stream tells. This is the one file that knows of either. What it gives the
// rest is records, and whether the service could be reached.

/** What every record that is followed has. */
export type Stamped = Readonly<{ id: string }>;

/** Whether the service was reached, by whatever asks it for something. */
export type Reached = Readonly<{
  /** How many times in a row it has not worked, the last one included. */
  failures: number;
  /** Whether the last failed for want of a service, and not at its hands. */
  unreachable: boolean;
  /**
   * Where the last was turned away for want of room: how long the service asked
   * to be left alone, in milliseconds. It is the real wait, whatever `failures` says.
   */
  busyFor?: number | undefined;
}>;

// ---- Following a list ---------------------------------------------------------------

/** What is held of one list that is followed. */
export type Followed<T> = Reached &
  Readonly<{
    byId: ReadonlyMap<string, T>;
    /** Whether everything the list had has been told, at least once. */
    current: boolean;
    /** Goes up with each thing worth looking at the other lists for. */
    heard: number;
  }>;

export const NOTHING: Followed<never> = {
  byId: new Map<string, never>(),
  current: false,
  heard: 0,
  failures: 0,
  unreachable: false,
};

export const recordsOf = <T>({ byId }: Pick<Followed<T>, "byId">): readonly T[] => [
  ...byId.values(),
];

/** What a generated client's `follow` tells. */
export type FollowEvent<T> =
  Readonly<{ kind: "record"; record: T; after: string }> | Readonly<{ kind: "current" }>;

/** How it ended, as every generated client answers it. */
export type FollowReply =
  | Readonly<{ kind: "ended" | "cut" | "stopped"; after?: string }>
  | Readonly<{ kind: "busy"; retryAfter: number }>
  | Readonly<{ kind: Exclude<FailureKind, "too_large"> | "invalid" }>;

/** One connection to a list, narrowed already. */
export type Follow<T> = (
  place: Readonly<{ after?: string }>,
  onEvent: (event: FollowEvent<T>) => void,
  signal: AbortSignal,
) => Promise<FollowReply>;

/**
 * What is held once something was told. A record that is held already is told
 * again after a reconnect, and is dropped: nothing that is followed here is
 * ever changed once it is written.
 */
export const afterEvent = <T extends Stamped>(
  was: Followed<T>,
  event: FollowEvent<T>,
): Followed<T> => {
  switch (event.kind) {
    case "current":
      // Counted as news: what the other lists gained while nobody was
      // connected is told by nothing else.
      return { ...was, current: true, heard: was.heard + 1, failures: 0 };
    case "record":
      return was.byId.has(event.record.id)
        ? was
        : {
            ...was,
            byId: new Map([...was.byId, [event.record.id, event.record]]),
            heard: was.heard + 1,
          };
  }
};

/** After a connection that broke. Short: most often the service is only starting again. */
const CUT = 1000;
/** After the first failure, the second, and every one from then on. */
const AWAY = [6000, 12_000, 30_000] as const;

/** How long until the service is tried again, once that many tries in a row have failed. */
export const triedAgainIn = (failures: number): number => AWAY[failures - 1] ?? AWAY[2];

/** The next connection, and how long until it, or none. */
export type Next =
  Readonly<{ kind: "over" }> | (Reached & Readonly<{ kind: "again"; in: number; after?: string }>);

/**
 * What to do about a connection that is over. Only one that was open goes on
 * from its place. Any other begins again from the start, since the place may be
 * what was refused, and what is told twice is kept once.
 */
export const nextAfter = (reply: FollowReply, failures: number): Next => {
  switch (reply.kind) {
    case "ended":
    case "cut":
      return {
        kind: "again",
        in: reply.kind === "cut" ? CUT : 0,
        ...(reply.after === undefined ? {} : { after: reply.after }),
        failures: 0,
        unreachable: false,
      };
    case "busy":
      // A failure like any other to whoever is looking: nothing is told until
      // there is room. Only the wait is the service's to say.
      return {
        kind: "again",
        in: reply.retryAfter * 1000,
        failures: failures + 1,
        unreachable: false,
        busyFor: reply.retryAfter * 1000,
      };
    case "unreachable":
    case "unexpected":
      return {
        kind: "again",
        in: triedAgainIn(failures + 1),
        failures: failures + 1,
        unreachable: reply.kind === "unreachable",
      };
    // Asking again would be answered the same. A sign-in that has run out is
    // the whole app's to say: see `session.ts`.
    case "stopped":
    case "unauthenticated":
    case "forbidden":
    case "invalid":
      return { kind: "over" };
  }
};

type Showing = Readonly<{ kind: "hidden" }> | Readonly<{ kind: "shown"; since: number }>;

const showingNow = (since: number): Showing =>
  document.visibilityState === "hidden" ? { kind: "hidden" } : { kind: "shown", since };

/** Whether this tab can be seen, and since when. */
const useShowing = (): Showing => {
  const [showing, setShowing] = useState<Showing>(() => showingNow(0));

  useEffect(() => {
    const changed = (): void => setShowing(showingNow(Date.now()));

    document.addEventListener("visibilitychange", changed);

    return () => document.removeEventListener("visibilitychange", changed);
  }, []);

  return showing;
};

/** A pause that ends early when the signal is aborted. */
const pause = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  new Promise((done) => {
    const timer = setTimeout(done, milliseconds);

    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      done();
    });
  });

export type FollowedList<T> = Followed<T> &
  Readonly<{
    /** Has the list told from its start again, for a viewer who has been given older records. */
    again: () => void;
  }>;

/**
 * A list, followed for as long as it is drawn and the tab can be seen. A tab
 * that is hidden has no connection open: a browser gives a site six in all where
 * nothing in front of it speaks HTTP/2. One that is shown again has the list told
 * from its start, which brings a record whose write was too slow to be told.
 *
 * `follow` has to be the same function for as long as it follows the same list.
 */
export const useFollowed = <T extends Stamped>(
  follow: Follow<T>,
  paused = false,
): FollowedList<T> => {
  const [held, setHeld] = useState<Followed<T>>(NOTHING);
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((was) => was + 1), []);
  const showing = useShowing();
  const closed = paused || showing.kind === "hidden";

  useEffect(() => {
    if (closed) return undefined;

    const leaving = new AbortController();
    const { signal } = leaving;
    const connected = async (failures: number, after?: string): Promise<void> => {
      const reply = await follow(
        after === undefined ? {} : { after },
        (event) => setHeld((was) => afterEvent(was, event)),
        signal,
      );
      const next = nextAfter(reply, failures);

      if (signal.aborted || next.kind === "over") return undefined;

      setHeld((was) => ({
        ...was,
        failures: next.failures,
        unreachable: next.unreachable,
        // Written where there is none as well, or the last one would stay.
        busyFor: next.busyFor,
      }));
      await pause(next.in, signal);

      return signal.aborted ? undefined : connected(next.failures, next.after);
    };

    void connected(0);

    return () => leaving.abort();
  }, [follow, closed, turn]);

  return { ...held, again };
};

// ---- Reading the rest ---------------------------------------------------------------

/** The most the routes give at once. */
const PAGE = 200;

type List<T, Filter> = (
  query: Readonly<{ limit: number; after?: string; filter: Filter }>,
) => Promise<ListReply<T>>;

export type Read<T> =
  | Readonly<{ kind: "read"; records: readonly T[] }>
  | Readonly<{ kind: "failed"; unreachable: boolean }>;

/** A list to its end, or nothing of it. */
export const readAll = async <T, Filter>(
  list: List<T, Filter>,
  filter: Filter,
  after?: string,
): Promise<Read<T>> => {
  const reply = await list({ limit: PAGE, filter, ...(after === undefined ? {} : { after }) });

  if (reply.kind !== "ok") return { kind: "failed", unreachable: reply.kind === "unreachable" };
  if (reply.page.next === undefined) return { kind: "read", records: reply.page.items };

  const rest = await readAll(list, filter, reply.page.next);

  return rest.kind === "read"
    ? { kind: "read", records: [...reply.page.items, ...rest.records] }
    : rest;
};

/**
 * Between two looks when no stream has told anything: how late the screen is
 * with what none of them tells, such as a viewer who was taken out of a thread.
 */
export const SLOWLY = 10_000;

/** One look at the lists that are not followed. */
export type Look = Reached &
  Readonly<{
    /** When it ended, by this browser's clock. */
    at: number;
  }>;

/** What the timing needs to know of the last look. */
export type Looked = Pick<Look, "at" | "failures"> & Readonly<{ heard: number }>;

/** How long to wait before the next look. Nothing, where there is news or the tab is shown again. */
export const waitAfter = (
  last: Looked | undefined,
  { now, shownAt, heard }: Readonly<{ now: number; shownAt: number; heard: number }>,
): number =>
  last === undefined || shownAt >= last.at || heard !== last.heard
    ? 0
    : Math.max(0, last.at + (last.failures > 0 ? triedAgainIn(last.failures) : SLOWLY) - now);

export type Looking<S> = Readonly<{
  /**
   * One look, given what the last one ended with. It has to be the same function
   * for as long as it looks at the same thing.
   */
  look: (was: S | undefined) => Promise<S>;
  /** What the streams beside this have told so far. */
  heard: number;
  /** Whether to look at all. What is held is kept meanwhile. */
  paused?: boolean;
}>;

/** A look that is under way: what the one before it ended with, and what had been told by then. */
type Begun<S> = Readonly<{ was: S | undefined; heard: number }>;

/**
 * What the last look ended with. Each wait begins when a look has ended, so
 * there are never two at once.
 *
 * News does not drop a look that is under way. Where reading takes longer than
 * the gap between two pieces of news, no look would ever end. It is kept with
 * the `heard` it began with, so what was told meanwhile begins the next at once.
 * A look is dropped when it is of something else, or nobody is to see it.
 */
export const useLooked = <S extends Look>({
  look,
  heard,
  paused = false,
}: Looking<S>): S | undefined => {
  const [last, setLast] = useState<(S & Looked) | undefined>(undefined);
  const [begun, setBegun] = useState<Begun<S> | undefined>(undefined);
  const showing = useShowing();

  // The wait, which news cuts short.
  useEffect(() => {
    if (paused || showing.kind === "hidden" || begun !== undefined) return undefined;

    const timer = setTimeout(
      () => setBegun({ was: last, heard }),
      waitAfter(last, { now: Date.now(), shownAt: showing.since, heard }),
    );

    return () => clearTimeout(timer);
  }, [heard, paused, showing, last, begun]);

  // The look, in an effect of its own so that `heard` is not among what drops
  // it. One that was dropped is still `begun`, and so is made again from here.
  useEffect(() => {
    if (paused || showing.kind === "hidden" || begun === undefined) return undefined;

    const leaving = new AbortController();

    void look(begun.was).then((next) => {
      if (leaving.signal.aborted) return;

      setLast({ ...next, heard: begun.heard });
      setBegun(undefined);
    });

    return () => leaving.abort();
  }, [look, paused, showing, begun]);

  return last;
};
