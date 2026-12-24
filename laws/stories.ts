import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import ts from "typescript";
import { expect } from "vitest";

import type { Gen } from "./kit.js";
import { between, derive, oneOf, sometimes } from "./kit.js";

// The stories a followed list is told, and what is held of each.
//
// A story is some records, each stamped at one moment and first seen at
// another, and the connections that follow the list while they turn up: how far
// each one's clock is from the database's, how it reads, and where it is cut.
// `told` tells one to the handlers it is handed, over a repository that shows
// each record at its moment and a clock that the story moves, and says what
// every connection was sent. `kept` holds the two promises of what was sent:
// every record, and none twice on a connection.
//
// They are here, and not in the law that states them (`following.test.ts`),
// because they are told to two servers. The handlers a TypeScript API
// generates run them where they are written. The handlers a Rust one generates
// are a program that is asked the same things over a pipe
// (`examples/golden-rust/src/bin/stories.rs`), and the Rust spec tells both the
// same stories and holds what they send to each other, chunk for chunk
// (`examples/golden-rust/spec/following.test.ts`). So what is handed over is
// what makes the handlers (`Factory`), and nothing here knows which they are.
//
// Nothing here sleeps. A wait moves the clock, and so does a statement.

export const HOUR = 3_600_000;
export const LATE = 30_000;
/** Some moment, by the database's clock: where every story begins. */
export const START = Date.UTC(2026, 0, 5, 12);

/** A record, when it was stamped, and when a statement first sees it: both by the database's clock. */
export type Made = Readonly<{ id: string; stamp: number; seen: number }>;
/** The record a story is about, in the order its schema has it: the key, and then each property. */
export type Reading = Readonly<{ id: string; celsius: number; createdAt: string }>;
export type Place = Readonly<{ id: string; createdAt?: string }>;
export type Asked = Readonly<{ limit: number; after?: Place }>;

/** One connection as a client has it: how far ahead this process's clock is, and how it reads. */
export type Connection = Readonly<{
  /** This process's clock less the database's. */
  offset: number;
  /** How many chunks are read before the client is cut off, and how many events of the last one it keeps. */
  chunks: number;
  kept: number;
  /** How long the client takes over each chunk, by turns. */
  stalls: readonly number[];
}>;

export type Story = Readonly<{
  made: readonly Made[];
  /** The connections that are cut, one after another. One more is read to the end. */
  cut: readonly Connection[];
  last: Connection;
  /** How long a statement takes to reach the database, and its records to come back. */
  there: number;
  back: number;
  /**
   * How many sent records the process has room to remember, where a story says:
   * what the others who follow have left of it. Left out, a connection has all
   * the room one may have.
   */
  room?: number;
}>;

export type Handlers = Readonly<{
  follow: (
    url: string,
    arrived: Readonly<{ request: string }>,
  ) => Promise<Readonly<{ status: number; events: ReadableStream<Uint8Array> }>>;
}>;

/** What makes the handlers a story is told to: over this repository, by this clock. */
export type Factory = (
  repository: Readonly<{ follow: (asked: Asked) => Promise<readonly Reading[]> }>,
  following: Readonly<{
    wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
    now: () => number;
    /**
     * How many sent records a connection may remember, told how many it did and
     * does, and whether it is somebody's. A list that asks nobody who they are
     * says nothing of that.
     */
    room?: (was: number, is: number, named?: boolean) => number;
  }>,
) => Handlers;

/**
 * The schema of the record: a number, and when it was made. It has no key, so
 * the server mints one (`id`), and a list of it is in the order of `createdAt`.
 * The Rust project's own copy of it is held to this one by its spec.
 */
export const SCHEMA = {
  title: "Reading",
  type: "object",
  required: ["celsius", "createdAt"],
  properties: {
    celsius: { type: "number" },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
};

/** A handlers module as JavaScript, with a stand-in for the validators it takes from its model. */
export const runnable = (files: readonly Readonly<{ path: string; content: string }>[]): string =>
  ts
    .transpileModule(files.find((file) => file.path.endsWith("handlers.ts"))?.content ?? "", {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(
      /import \{([^}]+)\} from "\.\/model";/,
      (_all, names: string) =>
        `const [${names}] = Array(9).fill({ safeParseAsync: async (data) => ({ success: true, data }) });`,
    );

/**
 * The handlers a TypeScript API generates for `SCHEMA`, listed and followed and
 * nothing else, as what makes them: written as JavaScript into `folder` under
 * `name`, and loaded from there. Such handlers import nothing that is not a
 * type, and so run where they are written.
 *
 * `changed` is what is done to their text first, which is how a fault is
 * planted in them.
 */
export const typescriptFactory = async (
  files: readonly Readonly<{ path: string; content: string }>[],
  folder: string,
  name: string = "handlers",
  changed: (text: string) => string = (text) => text,
): Promise<Factory> => {
  const path = join(folder, `${name}.mjs`);

  writeFileSync(path, changed(runnable(files)));

  return ((await import(pathToFileURL(path).href)) as { createReadingHandlers: Factory })
    .createReadingHandlers;
};

export const inOrder = (left: Made, right: Made): number =>
  left.stamp - right.stamp || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

/** What a chunk says, an event at a time. A comment is none. */
export const eventsIn = (text: string) =>
  text
    .split("\n\n")
    .filter((part) => part !== "" && !part.startsWith(":"))
    .map((part) => {
      const line = (name: string): string | undefined =>
        part
          .split("\n")
          .find((one) => one.startsWith(`${name}: `))
          ?.slice(name.length + 2);

      return { event: line("event"), place: line("id"), data: JSON.parse(line("data") ?? "null") };
    });

export type Heard = Readonly<{
  ids: readonly string[];
  /** How many of them came in the first half minute. */
  early: number;
  currents: number;
  /** The database's clock when the last chunk came. */
  at: number;
  /** Every chunk as it was sent, to the byte, and the database's clock when it came. */
  chunks: readonly Readonly<{ text: string; at: number }>[];
}>;

/** Tells a story from its beginning and says what each connection was sent, in the order it was. */
export const told = async (
  create: Factory,
  { made: all, cut, last, there, back, room }: Story,
): Promise<readonly Heard[]> => {
  // The database's clock. Everything that takes time moves it.
  const clock = { at: START };
  const rows = [...all].sort(inOrder);
  const settledBy = Math.max(START, ...rows.map(({ seen }) => seen)) + 2 * LATE;
  const repository = {
    follow: async ({ limit, after }: Asked): Promise<readonly Reading[]> => {
      clock.at += there;

      const from =
        after === undefined
          ? undefined
          : {
              id: after.id,
              stamp: Date.parse(after.createdAt ?? ""),
              seen: 0,
            };
      const shown = rows
        .filter((row) => row.seen <= clock.at && (from === undefined || inOrder(from, row) < 0))
        .slice(0, limit);

      clock.at += back;

      // In the order the schema has them, which is the order a repository of
      // any language hands a record over in.
      return shown.map(({ id, stamp }) => ({
        id,
        celsius: 20,
        createdAt: new Date(stamp).toISOString(),
      }));
    },
  };
  const heardOn = async (
    { offset, chunks, kept: keeps, stalls }: Connection,
    after: string | undefined,
    toTheEnd: boolean,
  ): Promise<Readonly<{ heard: Heard; after: string | undefined }>> => {
    const { events } = await create(repository, {
      now: () => clock.at + offset,
      // The life of a connection is not told of here, so that wait never ends.
      wait: (milliseconds) =>
        milliseconds > 10 * LATE
          ? new Promise(() => undefined)
          : Promise.resolve(void (clock.at += milliseconds)),
      // As much room as the story says there is, whatever this connection holds:
      // the others have the rest, and keep it.
      ...(room === undefined ? {} : { room: () => room }),
    }).follow(`/readings${after === undefined ? "" : `?after=${after}`}`, { request: "a" });
    const reader = events.getReader();
    const decoder = new TextDecoder();
    const next = async (
      count: number,
      quiet: number,
      heard: Heard,
      reached: string | undefined,
    ): Promise<Readonly<{ heard: Heard; after: string | undefined }>> => {
      const { value } = await reader.read();
      const text = decoder.decode(value);
      const said = eventsIn(text);
      const ending = !toTheEnd && count + 1 >= chunks;
      const taken = ending ? said.slice(0, keeps) : said;
      const records = taken.filter(({ event }) => event === undefined);
      const now: Heard = {
        ids: [...heard.ids, ...records.map(({ data }) => (data as Reading).id)],
        early: heard.early + (clock.at < START + LATE ? records.length : 0),
        currents: heard.currents + taken.filter(({ event }) => event === "current").length,
        at: clock.at,
        chunks: [...heard.chunks, { text, at: clock.at }],
      };
      const place = records[records.length - 1]?.place ?? reached;

      clock.at += stalls[count % stalls.length] ?? 0;

      // Ended by its client, or once everything has long been there to see and
      // nothing has come for longer than a connection ever rests. A pass over
      // what was already sent says nothing for as many chunks as it has pages,
      // so a long list is waited on for longer: a story that ended inside such a
      // pass would call a record missing that the next page holds.
      if (
        ending ||
        (toTheEnd && clock.at > settledBy && quiet > 40 + Math.ceil(rows.length / 200))
      ) {
        await reader.cancel();

        return { heard: now, after: place };
      }

      return next(count + 1, said.length === 0 ? quiet + 1 : 0, now, place);
    };

    return next(0, 0, { ids: [], early: 0, currents: 0, at: clock.at, chunks: [] }, after);
  };
  const first = await cut.reduce<
    Promise<Readonly<{ heard: readonly Heard[]; after: string | undefined }>>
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

export const missing = (story: Story, heard: readonly Heard[]): readonly Made[] => {
  const sent = new Set(heard.flatMap(({ ids }) => ids));

  return story.made.filter(({ id }) => !sent.has(id));
};

export const twice = ({ ids }: Heard): number => ids.length - new Set(ids).size;

/** The two promises, of one story. */
export const kept = async (create: Factory, story: Story): Promise<readonly Heard[]> => {
  const heard = await told(create, story);

  expect(missing(story, heard)).toEqual([]);
  expect(heard.map(twice)).toEqual(heard.map(() => 0));
  // Told once that it has caught up, on a connection that was let catch up.
  expect(heard[heard.length - 1]?.currents).toBe(1);

  return heard;
};

export const idOf = (seed: number): string => {
  const hex = (part: number): string => derive(seed, part).toString(16).padStart(8, "0");
  const [a, b, c] = [hex(1), hex(2), hex(3)];

  return `${a}-${b.slice(0, 4)}-4${b.slice(5)}-8${c.slice(0, 3)}-${c.slice(3)}${a.slice(0, 7)}`;
};

export const OFFSETS = [
  0,
  40,
  -40,
  700,
  -700,
  9_000,
  -9_000,
  45_000,
  -45_000,
  HOUR,
  -HOUR,
] as const;

export const anyConnection: Gen<Connection> = (seed, size) => ({
  offset: oneOf([...OFFSETS])(derive(seed, 1), size),
  chunks: between(1, 12)(derive(seed, 2), size),
  kept: between(0, 200)(derive(seed, 3), size),
  stalls: Array.from({ length: between(1, 5)(derive(seed, 4), size) }, (_, at) =>
    oneOf([0, 0, 0, 5, 900, 4_000, 31_000, 70_000])(derive(seed, 50 + at), size),
  ),
});

/**
 * Records in bursts: some long before the story begins, most while it is told,
 * many at one moment, each seen up to just under thirty seconds after its stamp.
 * And now and then one from the future, as an import can make.
 */
export const anyMade: Gen<readonly Made[]> = (seed, size) =>
  Array.from({ length: between(1, 1 + size)(derive(seed, 1), size) }, (_, burst) => {
    const own = derive(seed, 10 + burst);
    const old = sometimes(25)(derive(own, 1), size);
    const at = old
      ? START - between(0, 48)(derive(own, 2), size) * HOUR - between(0, 90_000)(own, size)
      : START + between(-40_000, 150_000)(derive(own, 2), size);
    const over = oneOf([1, 1, 50, 3_000, 40_000])(derive(own, 3), size);
    const many = oneOf([1, 2, 7, 60, 199, 200, 201, 650])(derive(own, 4), size);
    const late = oneOf([1, 20, 2_500, LATE])(derive(own, 5), size);

    return Array.from({ length: many }, (_unused, one): Made => {
      const stamp = at + (derive(own, 1_000 + one) % over);

      return {
        id: idOf(derive(own, 100_000 + one)),
        stamp,
        seen: stamp + (derive(own, 200_000 + one) % late),
      };
    });
  })
    .flat()
    .concat(
      sometimes(10)(derive(seed, 2), size)
        ? [{ id: idOf(derive(seed, 3)), stamp: START + 400 * 24 * HOUR, seen: START + 20_000 }]
        : [],
    );

export const anyStory: Gen<Story> = (seed, size) => ({
  made: anyMade(derive(seed, 1), size),
  cut: Array.from({ length: between(0, 4)(derive(seed, 2), size) }, (_, at) =>
    anyConnection(derive(seed, 20 + at), size),
  ),
  last: anyConnection(derive(seed, 3), size),
  there: oneOf([0, 1, 30, 1_500])(derive(seed, 4), size),
  back: oneOf([0, 1, 30, 1_500])(derive(seed, 5), size),
  // Now and then in a process whose others have left little room or none.
  ...(sometimes(25)(derive(seed, 6), size)
    ? { room: oneOf([0, 200, 450, 3_000])(derive(seed, 7), size) }
    : {}),
});

export const steady: Connection = { offset: 0, chunks: 1, kept: 200, stalls: [0] };
export const quick = { there: 1, back: 1 } as const;
/** Records with ids that sort as they are numbered. */
export const numbered = (at: number): string =>
  `00000000-0000-4000-8000-${at.toString(16).padStart(12, "0")}`;

/** A burst of more records at one moment than a connection will remember, and two that turn up late behind it. */
const restedIn = (cut: readonly Connection[], offset: number): Story => ({
  made: [
    ...Array.from({ length: 10_600 }, (_, at): Made => ({
      id: numbered(at + 10),
      stamp: START - 1_000,
      seen: START - 1_000,
    })),
    { id: numbered(1), stamp: START - 5_000, seen: START + 20_000 },
    { id: numbered(2), stamp: START - 2_000, seen: START + 27_900 },
  ],
  cut,
  last: { ...steady, offset },
  ...quick,
});

/** Two records that come late together, behind one that was seen at once. */
const LATE_TOGETHER: readonly Made[] = [
  { id: numbered(1), stamp: START + 20_000, seen: START + 20_000 },
  { id: numbered(2), stamp: START + 1_000, seen: START + 21_000 },
  { id: numbered(3), stamp: START + 1_500, seen: START + 21_000 },
];

/**
 * A story with a name: one that a design was once wrong about, or a fault was
 * found by. `stories` is every telling of it, each held by `kept`, and `also`
 * what is held besides of the last telling.
 */
export type Named = Readonly<{
  name: string;
  stories: readonly Story[];
  also?: (heard: readonly Heard[]) => void;
}>;

export const NAMED: readonly Named[] = [
  // The first design read the clock when a statement was asked, and took it to say
  // how far the last one had seen. A reader that stalls for a minute has then moved
  // past whatever was written meanwhile.
  {
    name: "does not pass over what was written while its reader stood still",
    stories: [
      {
        made: [
          { id: numbered(1), stamp: START - 1_000, seen: START - 1_000 },
          // Stamped before the one the next statement sees first, and seen after it.
          { id: numbered(2), stamp: START + 5_000, seen: START + 34_900 },
          { id: numbered(3), stamp: START + 34_000, seen: START + 34_000 },
        ],
        cut: [],
        last: { ...steady, stalls: [32_400, 61_000] },
        ...quick,
      },
    ],
  },
  // It went back only after a statement that came back short. A long run of full
  // pages at the live end is then one pass whose beginning it had forgotten.
  {
    name: "goes back to where a long run of full pages began",
    stories: [
      {
        made: [
          ...Array.from({ length: 4_000 }, (_, at): Made => {
            const stamp = START - 1_000 + at * 20;

            return { id: numbered(at + 10), stamp, seen: stamp };
          }),
          { id: numbered(1), stamp: START + 1_000, seen: START + 30_900 },
        ],
        cut: [],
        last: { ...steady, stalls: [3_900] },
        ...quick,
      },
    ],
  },
  // And it took up again from the last record's own stamp. Cut between two records
  // that turned up late together, a client never saw the second; and after a record
  // from the future it saw nothing at all.
  {
    name: "takes up again where it was cut, between two records that came late",
    stories: Array.from({ length: 16 }, (_, chunks) => ({
      made: LATE_TOGETHER,
      cut: [{ ...steady, chunks: chunks + 1, kept: 1 }],
      last: steady,
      ...quick,
    })),
  },
  {
    name: "goes on after a record that is dated next year",
    stories: [
      {
        made: [
          { id: numbered(1), stamp: START + 400 * 24 * HOUR, seen: START },
          { id: numbered(2), stamp: START + 9_000, seen: START + 12_000 },
          { id: numbered(3), stamp: START + 50_000, seen: START + 79_000 },
        ],
        cut: [{ ...steady, chunks: 1 }],
        last: steady,
        ...quick,
      },
    ],
  },
  // Found while this was written. A column added to a table that has records gives
  // every one of them the moment it was added. None is settled until the clock has
  // moved on, so a connection that remembered each would remember without end, and
  // one that closed when it held ten thousand would be opened again at the same place
  // and never get past it.
  {
    name: "gets through more records of one moment than it will remember",
    stories: [
      {
        made: Array.from({ length: 10_600 }, (_, at): Made => ({
          id: numbered(at),
          stamp: START - 48 * HOUR,
          seen: START - 48 * HOUR,
        })),
        cut: [],
        last: steady,
        ...quick,
      },
    ],
    also: (heard) => {
      // Stopped when it had sent ten thousand, rested once, and then done.
      expect(heard[0]?.early).toBeGreaterThanOrEqual(10_000);
      expect(heard[0]?.early).toBeLessThan(10_400);
      expect((heard[0]?.at ?? 0) - START).toBeLessThan(5 * 60_000);
    },
  },
  // The rest ends a pass early and starts it again, which is where a late record
  // could be passed over. The story above rests with nothing at stake: every record
  // is seen at its stamp. Here two become visible behind the burst, up to just under
  // the window late, and a pass that went on from where it had reached, and not from
  // before the floor, loses them with every other case green.
  {
    name: "misses no late record behind a burst it rests in, on one connection",
    stories: [restedIn([], 0)],
  },
  {
    name: "misses no late record behind a burst it rests in, with this clock 45 seconds ahead of the database's",
    stories: [restedIn([], 45_000)],
  },
  {
    name: "misses no late record behind a burst it rests in, with this clock 45 seconds behind it",
    stories: [restedIn([], -45_000)],
  },
  {
    name: "misses no late record behind a burst it rests in, cut twice on the way",
    stories: [
      restedIn(
        [
          { ...steady, chunks: 20, kept: 100 },
          { ...steady, chunks: 60, kept: 7 },
        ],
        0,
      ),
    ],
  },
  // One connection remembers up to ten thousand records, and a process has room for
  // so many between all who follow. Where the others have left room for 600, a
  // connection rests when it has sent about that many, in the way it rests at ten
  // thousand, and has to miss nothing for it: the same burst, and the same two late
  // records behind it.
  {
    name: "misses no late record behind a burst it rests in sooner, the process having room for 600",
    stories: [
      {
        ...restedIn(
          [
            { ...steady, chunks: 20, kept: 100 },
            { ...steady, chunks: 60, kept: 7 },
          ],
          0,
        ),
        room: 600,
      },
      { ...restedIn([], 0), room: 600 },
    ],
    also: (heard) => {
      // Stopped at the page that took it past the room there was, and the one before.
      expect(heard[0]?.early).toBeGreaterThanOrEqual(600);
      expect(heard[0]?.early).toBeLessThanOrEqual(600 + 2 * 200);
    },
  },
  {
    // Three records a millisecond for longer than a turn, so that the place some pass
    // begins at is among them. That place has the key of the last record, which is
    // the smallest there is, so all three come after it.
    name: "repeats nothing where a record shares the moment the next pass begins at",
    stories: [
      {
        made: [
          ...Array.from({ length: 6_600 }, (_, at): Made => {
            const stamp = START + Math.floor(at / 3);

            return { id: idOf(at), stamp, seen: stamp };
          }),
          { id: numbered(0), stamp: START + 2_300, seen: START + 2_300 },
        ],
        cut: [],
        last: steady,
        ...quick,
      },
    ],
  },
];

/** Every telling of a named story, each held by `kept`, and what the name holds besides. */
export const keptNamed = async (create: Factory, { stories, also }: Named): Promise<void> => {
  const heard = await stories.reduce<Promise<readonly Heard[]>>(
    (before, story) => before.then(() => kept(create, story)),
    Promise.resolve([]),
  );

  also?.(heard);
};

/**
 * Whether the two promises are broken for some telling of a named story: a
 * record missing, or one sent twice on a connection. What a fault is found by.
 */
export const breaks = async (create: Factory, { stories }: Named): Promise<boolean> =>
  stories.reduce<Promise<boolean>>(
    async (before, story) =>
      (await before) ||
      (await told(create, story).then(
        (heard) => missing(story, heard).length > 0 || heard.some((one) => twice(one) > 0),
      )),
    Promise.resolve(false),
  );

/**
 * The three ways the window was once wrong, each as the name of a story that
 * finds it. With the fault in the handlers, that story loses a record or sends
 * one twice, and without it every story is kept. `typescript` is the fault as
 * it is planted in the TypeScript handlers: what is taken out of their text,
 * and what is put there. The Rust spec plants the same three in the Rust
 * handlers, in that language's words, and is held to the same stories.
 */
export const WINDOW_FAULTS = [
  {
    fault: "the thirty seconds are none",
    typescript: { from: "const FOLLOW_LATE = 30_000;", to: "const FOLLOW_LATE = 0;" },
    found: "does not pass over what was written while its reader stood still",
  },
  {
    fault: "the floor is worked out from this process's clock alone",
    typescript: {
      from: "Math.floor(began + lead) - FOLLOW_LATE",
      to: "Math.floor(began) - FOLLOW_LATE",
    },
    found:
      "misses no late record behind a burst it rests in, with this clock 45 seconds ahead of the database's",
  },
  {
    fault: "the place sent with a record is its own stamp",
    typescript: {
      from: "(stamp < floor ? stamp : floor - 1) + FOLLOW_LATE",
      to: "stamp + FOLLOW_LATE",
    },
    found: "takes up again where it was cut, between two records that came late",
  },
] as const;

/** The named story a fault is found by. */
export const foundBy = (name: string): Named => {
  const found = NAMED.find((one) => one.name === name);

  if (found === undefined) throw new Error(`No story is called "${name}".`);

  return found;
};
