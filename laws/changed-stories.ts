import { expect } from "vitest";

import type { Gen } from "./kit.js";
import { between, derive, oneOf, sometimes } from "./kit.js";
import type { Connection, Factory, Made, Place, Story } from "./stories.js";
import {
  HOUR,
  LATE,
  START,
  anyConnection,
  anyMade,
  eventsIn,
  numbered,
  quick,
  steady,
} from "./stories.js";

// The stories of a followed list whose records are changed while it is followed, and
// what is held of each. They are the stories of `stories.ts` with a second thing that
// can happen to a record: a write that changes it, which is stamped at one moment and
// seen at another as the write that made it was.
//
// Each telling is asked for changes (`changes=true`), and held to what somebody who
// asks is promised. They end with every record as it is by then. No version of a record
// is sent twice on a connection, no record is told as new twice, and none is told as
// changed that this client had not been given. What they are sent never goes back to
// an older version.
//
// They are apart from the others for the same reason those are apart from their law:
// the Rust handlers are told them too (`examples/golden-rust/spec/following.test.ts`).

/** A write that changed a record: when it was stamped, and when a statement first sees it. */
export type Change = Readonly<{ stamp: number; seen: number }>;
/** A record and what became of it, in the order the changes were seen. */
export type Kept = Made & Readonly<{ changes: readonly Change[] }>;
/** The record a story is about. `celsius` is which version it is: none for as it was made. */
export type Gauge = Readonly<{
  id: string;
  celsius: number;
  createdAt: string;
  updatedAt: string;
}>;
export type GaugePlace = Place & Readonly<{ updatedAt?: string }>;
type Asked = Readonly<{ limit: number; after?: GaugePlace }>;

export type ChangedStory = Readonly<
  Omit<Story, "made"> & {
    made: readonly Kept[];
    /** Follows from a moment and not from the start: what was made or changed since is promised. */
    since?: number;
  }
>;

export type ChangedFactory = (
  repository: Readonly<{
    follow: (asked: Asked) => Promise<readonly Gauge[]>;
    changed: (asked: Asked) => Promise<readonly Gauge[]>;
  }>,
  following: Parameters<Factory>[1],
) => ReturnType<Factory>;

/** `SCHEMA` of `stories.ts` with a second stamp, which the server renews at every write. */
export const CHANGED_SCHEMA = {
  title: "Gauge",
  type: "object",
  required: ["celsius", "createdAt", "updatedAt"],
  properties: {
    celsius: { type: "number" },
    createdAt: { type: "string", format: "date-time", readOnly: true },
    updatedAt: { type: "string", format: "date-time", readOnly: true },
  },
};

/** One event a client took. */
export type Told = Readonly<{ id: string; version: number; changed: boolean }>;
export type HeardChanges = Readonly<{
  told: readonly Told[];
  currents: number;
  /** How many events came before it was said to be current. */
  before: number;
  at: number;
  chunks: readonly Readonly<{ text: string; at: number }>[];
}>;

type Row = Readonly<{ id: string; made: number; stamp: number; version: number }>;

/** The records there are at a moment, each as it is by then. */
const at = (made: readonly Kept[], moment: number): readonly Row[] =>
  made
    .filter(({ seen }) => seen <= moment)
    .map(({ id, stamp, changes }) => {
      const seen = changes.filter((change) => change.seen <= moment);

      return {
        id,
        made: stamp,
        stamp: seen[seen.length - 1]?.stamp ?? stamp,
        version: seen.length,
      };
    });

const byOrder =
  (stampOf: (row: Row) => number) =>
  (left: Row, right: Row): number =>
    stampOf(left) - stampOf(right) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

const asGauge = ({ id, made, stamp, version }: Row): Gauge => ({
  id,
  celsius: version,
  createdAt: new Date(made).toISOString(),
  updatedAt: new Date(stamp).toISOString(),
});

/** Tells a story from its beginning and says what each connection was sent. */
export const toldChanges = async (
  create: ChangedFactory,
  { made, cut, last, there, back, room, since }: ChangedStory,
): Promise<readonly HeardChanges[]> => {
  const clock = { at: START };
  const settledBy =
    made
      .flatMap((one) => [one, ...one.changes])
      .reduce((most, { seen }) => Math.max(most, seen), START) +
    2 * LATE;
  const statement =
    (stampOf: (row: Row) => number, held: "createdAt" | "updatedAt") =>
    async ({ limit, after }: Asked): Promise<readonly Gauge[]> => {
      clock.at += there;

      const inOrder = byOrder(stampOf);
      const moment = Date.parse(after?.[held] ?? "");
      const from: Row | undefined =
        after === undefined ? undefined : { id: after.id, made: moment, stamp: moment, version: 0 };
      const shown = [...at(made, clock.at)]
        .filter((row) => from === undefined || inOrder(from, row) < 0)
        .sort(inOrder)
        .slice(0, limit);

      clock.at += back;

      return shown.map(asGauge);
    };
  const repository = {
    follow: statement((row) => row.made, "createdAt"),
    changed: statement((row) => row.stamp, "updatedAt"),
  };
  const asks = (after: string | undefined): string =>
    after !== undefined
      ? `changes=true&after=${after}`
      : since === undefined
        ? "changes=true"
        : `changes=${encodeURIComponent(new Date(since).toISOString())}`;
  const heardOn = async (
    { offset, chunks, kept, stalls }: Connection,
    after: string | undefined,
    toTheEnd: boolean,
  ): Promise<Readonly<{ heard: HeardChanges; after: string | undefined }>> => {
    const { events } = await create(repository, {
      now: () => clock.at + offset,
      wait: (milliseconds) =>
        milliseconds > 10 * LATE
          ? new Promise(() => undefined)
          : Promise.resolve(void (clock.at += milliseconds)),
      ...(room === undefined ? {} : { room: () => room }),
    }).follow(`/gauges?${asks(after)}`, { request: "a" });
    const reader = events.getReader();
    const decoder = new TextDecoder();
    const next = async (
      count: number,
      quiet: number,
      heard: HeardChanges,
      reached: string | undefined,
    ): Promise<Readonly<{ heard: HeardChanges; after: string | undefined }>> => {
      const { value } = await reader.read();
      const text = decoder.decode(value);
      const said = eventsIn(text);
      const ending = !toTheEnd && count + 1 >= chunks;
      const taken = ending ? said.slice(0, kept) : said;
      const records = taken.filter(({ event }) => event !== "current");
      const now: HeardChanges = {
        told: [
          ...heard.told,
          ...records.map(({ event, data }) => ({
            id: (data as Gauge).id,
            version: (data as Gauge).celsius,
            changed: event === "changed",
          })),
        ],
        currents: heard.currents + taken.length - records.length,
        before: heard.before + (heard.currents === 0 ? records.length : 0),
        at: clock.at,
        chunks: [...heard.chunks, { text, at: clock.at }],
      };
      const place = records[records.length - 1]?.place ?? reached;

      clock.at += stalls[count % stalls.length] ?? 0;

      if (
        ending ||
        (toTheEnd && clock.at > settledBy && quiet > 40 + Math.ceil(made.length / 100))
      ) {
        await reader.cancel();

        return { heard: now, after: place };
      }

      return next(count + 1, said.length === 0 ? quiet + 1 : 0, now, place);
    };

    return next(0, 0, { told: [], currents: 0, before: 0, at: clock.at, chunks: [] }, after);
  };
  const first = await cut.reduce<
    Promise<Readonly<{ heard: readonly HeardChanges[]; after: string | undefined }>>
  >(
    (before, connection) =>
      before.then(async ({ heard, after }) => {
        const one = await heardOn(connection, after, false);

        return { heard: [...heard, one.heard], after: one.after };
      }),
    Promise.resolve({ heard: [], after: undefined }),
  );

  return [...first.heard, (await heardOn(last, first.after, true)).heard];
};

/** What is wrong with what a client was sent, in words. Nothing, where the promises are kept. */
export const wrongIn = (story: ChangedStory, heard: readonly HeardChanges[]): readonly string[] => {
  const all = heard.flatMap(({ told }) => told);
  const lastOf = new Map(all.map(({ id, version }) => [id, version]));
  const { since = Number.NEGATIVE_INFINITY } = story;
  const promised = story.made.filter(
    ({ stamp, changes }) =>
      [stamp, ...changes.map((change) => change.stamp)].every((one) => one >= since) ||
      (changes[changes.length - 1]?.stamp ?? stamp) >= since,
  );
  const repeated = (keys: readonly string[]): readonly string[] =>
    keys.length === new Set(keys).size ? [] : keys.filter((key, one) => keys.indexOf(key) !== one);
  const older = heard.flatMap(({ told }) => {
    const seen = new Map<string, number>();

    return told.flatMap(({ id, version }) => {
      const before = seen.get(id) ?? -1;

      seen.set(id, version);

      return version < before ? [`${id} went back to ${version}`] : [];
    });
  });
  const known = new Set<string>();
  const strange = all.flatMap(({ id, changed }) => {
    const stranger = changed && !known.has(id);

    known.add(id);

    return stranger && story.since === undefined ? [`${id} is changed, and was never new`] : [];
  });

  return [
    ...promised.flatMap(({ id, changes }) =>
      lastOf.get(id) === changes.length
        ? []
        : [`${id} is known as ${lastOf.get(id) ?? "nothing"} and is ${changes.length}`],
    ),
    ...heard.flatMap(({ told }) =>
      repeated(told.map(({ id, version }) => `${id} at ${version}`)).map((one) => `${one} twice`),
    ),
    ...heard.flatMap(({ told }) =>
      repeated(told.filter(({ changed }) => !changed).map(({ id }) => id)).map(
        (id) => `${id} is new twice`,
      ),
    ),
    ...older,
    ...strange,
    ...(heard[heard.length - 1]?.currents === 1 ? [] : ["not said to be current once"]),
  ];
};

export const keptChanges = async (
  create: ChangedFactory,
  story: ChangedStory,
): Promise<readonly HeardChanges[]> => {
  const heard = await toldChanges(create, story);

  expect(wrongIn(story, heard).slice(0, 5)).toEqual([]);

  return heard;
};

/** What becomes of a record: nothing mostly, or up to three changes, each seen up to half a minute late. */
const changesOf = (one: Made, seed: number): readonly Change[] =>
  Array.from({ length: oneOf([0, 0, 0, 1, 1, 2, 3])(derive(seed, 1), 1) }, (_, nth) => nth).reduce<
    readonly Change[]
  >((before, nth) => {
    const own = derive(seed, 10 + nth);
    // Never as it was made, nor twice in one millisecond: that is a change no stamp tells of.
    const least = before[before.length - 1]?.seen ?? one.seen;
    const from = Math.max(least + 1, START - 60_000);
    const stamp =
      from + oneOf([0, 1, 40, 3_000, 20_000, 60_000])(derive(own, 1), 1) + (derive(own, 2) % 50);

    return [
      ...before,
      { stamp, seen: stamp + (derive(own, 3) % oneOf([1, 20, 2_500, LATE])(derive(own, 4), 1)) },
    ];
  }, []);

export const anyChangedStory: Gen<ChangedStory> = (seed, size) => {
  const made = anyMade(derive(seed, 1), size).map((one, nth) => ({
    ...one,
    changes: changesOf(one, derive(seed, 1_000 + nth)),
  }));
  // Many changed at one moment by one write, as a statement by hand does.
  const sweep = START + between(-20_000, 60_000)(derive(seed, 8), size);
  const swept = sometimes(40)(derive(seed, 9), size)
    ? made.map((one) =>
        one.changes.length === 0 && one.seen < sweep
          ? { ...one, changes: [{ stamp: sweep, seen: sweep + 5 }] }
          : one,
      )
    : made;

  return {
    made: swept,
    cut: Array.from({ length: between(0, 4)(derive(seed, 2), size) }, (_, nth) =>
      anyConnection(derive(seed, 20 + nth), size),
    ),
    last: anyConnection(derive(seed, 3), size),
    there: oneOf([0, 1, 30, 1_500])(derive(seed, 4), size),
    back: oneOf([0, 1, 30, 1_500])(derive(seed, 5), size),
    ...(sometimes(25)(derive(seed, 6), size)
      ? { room: oneOf([0, 200, 450, 3_000])(derive(seed, 7), size) }
      : {}),
    ...(sometimes(25)(derive(seed, 10), size)
      ? { since: START - between(0, 5_000)(derive(seed, 11), size) }
      : {}),
  };
};

export type NamedChange = Readonly<{
  name: string;
  story: ChangedStory;
  also?: (heard: readonly HeardChanges[]) => void;
}>;

const old = (nth: number, changes: readonly Change[]): Kept => ({
  id: numbered(nth),
  stamp: START - HOUR,
  seen: START - HOUR,
  changes,
});

export const NAMED_CHANGES: readonly NamedChange[] = [
  {
    name: "tells of a record that was changed, once, as it is by then",
    story: {
      made: [
        old(1, [
          { stamp: START + 5_100, seen: START + 5_100 },
          { stamp: START + 5_200, seen: START + 5_200 },
          { stamp: START + 5_300, seen: START + 5_300 },
        ]),
        old(2, []),
      ],
      cut: [],
      last: steady,
      ...quick,
    },
    also: (heard) =>
      expect(heard[0]?.told).toEqual([
        { id: numbered(1), version: 0, changed: false },
        { id: numbered(2), version: 0, changed: false },
        { id: numbered(1), version: 3, changed: true },
      ]),
  },
  {
    name: "tells a creation once, and not a second time as a change",
    story: {
      made: [
        { id: numbered(1), stamp: START + 5_000, seen: START + 5_000, changes: [] },
        // Made and changed between two looks: new, as it is by then, and nothing else.
        {
          id: numbered(2),
          stamp: START + 5_010,
          seen: START + 5_010,
          changes: [{ stamp: START + 5_020, seen: START + 5_020 }],
        },
      ],
      cut: [],
      last: steady,
      ...quick,
    },
    also: (heard) =>
      expect(heard[0]?.told).toEqual([
        { id: numbered(1), version: 0, changed: false },
        { id: numbered(2), version: 1, changed: false },
      ]),
  },
  {
    // The first statement of a turn has been asked when the record is made, and the
    // second finds it. It is new, and the next turn says so.
    name: "leaves to the new ones what was made and changed between the two statements of a turn",
    story: {
      made: [
        old(1, []),
        {
          id: numbered(2),
          stamp: START + 2_045,
          seen: START + 2_045,
          changes: [{ stamp: START + 2_050, seen: START + 2_050 }],
        },
      ],
      cut: [],
      last: steady,
      there: 0,
      back: 20,
    },
    also: (heard) =>
      expect(heard[0]?.told).toEqual([
        { id: numbered(1), version: 0, changed: false },
        { id: numbered(2), version: 1, changed: false },
      ]),
  },
  {
    // What was changed just before the list was opened is told by the reading of the
    // list, and lies inside the half minute the other order goes back over.
    name: "tells as new, and not again, what was changed just before the list was opened",
    story: {
      made: Array.from({ length: 450 }, (_, nth) =>
        old(nth, [{ stamp: START - 1_000 - nth, seen: START - 1_000 - nth }]),
      ),
      cut: [],
      last: steady,
      ...quick,
    },
    also: (heard) => {
      expect(heard[0]?.told).toHaveLength(450);
      expect(heard[0]?.told.filter(({ changed }) => changed)).toEqual([]);
    },
  },
  {
    name: "takes up again where it was cut, between two changes that came late",
    story: {
      made: [
        old(1, [{ stamp: START + 20_000, seen: START + 20_000 }]),
        old(2, [{ stamp: START + 1_000, seen: START + 21_000 }]),
        old(3, [{ stamp: START + 1_500, seen: START + 21_000 }]),
      ],
      cut: [
        { ...steady, chunks: 11, kept: 1 },
        { ...steady, chunks: 2, kept: 1 },
      ],
      last: steady,
      ...quick,
    },
  },
  ...[undefined, 600].map((room): NamedChange => ({
    name: `gets through more changes of one moment than it will remember${room === undefined ? "" : `, with room for ${room}`}`,
    story: {
      made: Array.from({ length: room === undefined ? 10_600 : 2_600 }, (_, nth) =>
        old(nth + 10, [{ stamp: START + 9_000, seen: START + 9_000 }]),
      ).concat(old(1, [{ stamp: START + 5_000, seen: START + 34_000 }]), {
        id: numbered(2),
        stamp: START + 9_500,
        seen: START + 30_000,
        changes: [],
      }),
      cut: [],
      last: steady,
      ...quick,
      ...(room === undefined ? {} : { room }),
    },
  })),
  {
    name: "begins at a moment, and says nothing of what was there before it",
    story: {
      made: [
        old(1, [{ stamp: START - 10_000, seen: START - 10_000 }]),
        old(2, [{ stamp: START + 3_000, seen: START + 3_000 }]),
        { id: numbered(3), stamp: START - 500, seen: START - 500, changes: [] },
        { id: numbered(4), stamp: START - 1_500, seen: START - 1_500, changes: [] },
        old(5, [{ stamp: START - 700, seen: START - 700 }]),
      ],
      since: START - 1_000,
      cut: [],
      last: steady,
      ...quick,
    },
    also: (heard) =>
      expect(heard[0]?.told).toEqual([
        { id: numbered(3), version: 0, changed: false },
        { id: numbered(5), version: 1, changed: true },
        { id: numbered(2), version: 1, changed: true },
      ]),
  },
];
