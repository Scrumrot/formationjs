import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { FOLLOWED_NAMES, isReservedName } from "@formationjs/resource";
import { FOLLOW } from "@formationjs/server-kit";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateProject } from "../packages/cli/src/project.js";
import type { Gen } from "./kit.js";
import { between, derive, holds, oneOf, sometimes } from "./kit.js";
import { SERVED, made } from "./made.js";

// What somebody who follows a list is promised, held for any order of writes.
//
// Every record that becomes visible within thirty seconds of its stamp is sent,
// and sent once on a connection, whatever the two clocks say and however the
// connection is cut and taken up again. What decides it is one pure function of
// the generated handlers (`turnOf`), and it is easy to write one that is nearly
// right: three were found wrong on paper before this was written, and each of
// those is a case of its own below. So the function is not tested alone. The
// generated handler is run as a service would run it, over a repository that
// shows each record at a moment of its own and a clock this file moves.
//
// Nothing here sleeps. A wait moves the clock, and so does a statement.
//
// Then the same handler with writes made through it, which end the wait of whoever
// follows (the wake). Nothing is lost by that either, and a follower who is not given
// the record that was written is sent the same records as if it had not been. Where
// statements are quick they come in the same bytes at the same moments. Where they are
// not, when a record comes can differ, and by how much is held to the bound the README
// states. And however much is written, everybody's turn comes round as often as without,
// and no look is left waiting at the gate that nobody needs.
//
// That difference is why a list that keeps records from some of its callers has no wake
// unless its config asks for one by name. So next comes such a list as it is generated
// with nothing asked: its text holds none of what a wake is made of, and a write makes
// nobody look. What a follower is sent, and when, is the same to the byte and the
// millisecond whatever is written that nobody following is given, at any speed of
// statement and with many of them at the gate; and whatever the others are given, short
// of a page of it. From a page on it is load, and the limit is held too: a file of
// 1,000 records moves the turns of a follower who is given none of them. And the list
// that asked for the wake is said to have, on every run.
//
// The last part reads the generated text, for the other promise: that nothing but
// a statement, asked for whoever is calling by then, is a source of records.

const HOUR = 3_600_000;
const LATE = 30_000;
/** Some moment, by the database's clock: where every case begins. */
const START = Date.UTC(2026, 0, 5, 12);

/** A record, when it was stamped, and when a statement first sees it: both by the database's clock. */
type Made = Readonly<{ id: string; stamp: number; seen: number }>;
type Reading = Readonly<{ id: string; createdAt: string; celsius: number }>;
type Place = Readonly<{ id: string; createdAt?: string }>;
type Asked = Readonly<{ limit: number; after?: Place }>;

/** One connection as a client has it: how far ahead this process's clock is, and how it reads. */
type Connection = Readonly<{
  /** This process's clock less the database's. */
  offset: number;
  /** How many chunks are read before the client is cut off, and how many events of the last one it keeps. */
  chunks: number;
  kept: number;
  /** How long the client takes over each chunk, by turns. */
  stalls: readonly number[];
}>;

type Story = Readonly<{
  made: readonly Made[];
  /** The connections that are cut, one after another. One more is read to the end. */
  cut: readonly Connection[];
  last: Connection;
  /** How long a statement takes to reach the database, and its records to come back. */
  there: number;
  back: number;
}>;

type Handlers = Readonly<{
  follow: (
    url: string,
    arrived: Readonly<{ request: string }>,
  ) => Promise<Readonly<{ status: number; events: ReadableStream<Uint8Array> }>>;
}>;
type Factory = (
  repository: Readonly<{ follow: (asked: Asked) => Promise<readonly Reading[]> }>,
  following: Readonly<{
    wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
    now: () => number;
  }>,
) => Handlers;

/** The handlers of a resource that this process makes records of too. */
type Telling = Readonly<{
  follow: Handlers["follow"];
  create: (
    sent: () => Promise<unknown>,
    arrived: Readonly<{ request: string }>,
  ) => Promise<Readonly<{ status: number }>>;
  update: (
    raw: string,
    sent: () => Promise<unknown>,
    ifMatch: string | undefined,
    arrived: Readonly<{ request: string }>,
  ) => Promise<Readonly<{ status: number }>>;
  remove: (
    raw: string,
    ifMatch: string | undefined,
    arrived: Readonly<{ request: string }>,
  ) => Promise<Readonly<{ status: number }>>;
}>;
type TellingFactory = (
  repository: Readonly<{
    follow: (asked: Asked) => Promise<readonly Reading[]>;
    create: () => Promise<Readonly<{ kind: "created"; record: Reading }>>;
    update: () => Promise<Readonly<{ kind: "updated"; record: Reading }>>;
    remove: () => Promise<Readonly<{ kind: "removed" }>>;
  }>,
  audit: undefined,
  following: Parameters<Factory>[1],
  /** What finding out who is calling takes, for handlers that ask. The others are never told. */
  identifying?: () => Promise<void>,
) => Telling;

/** Somebody who is known, as the handlers of a project that asks are handed them. */
type Caller = Readonly<{ kind: "identified"; subject: string; roles: readonly string[] }>;

/** The handlers of a resource whose records are not every caller's: each is asked as somebody. */
type KeptFactory = (
  repository: Readonly<{
    follow: (subject: string, asked: Asked) => Promise<readonly Reading[]>;
    create: (subject: string) => Promise<Readonly<{ kind: "created"; record: Reading }>>;
  }>,
  audit: undefined,
  following: Parameters<Factory>[1],
) => Readonly<{
  follow: (
    who: () => Promise<Caller>,
    url: string,
    arrived: Readonly<{ request: string }>,
  ) => ReturnType<Handlers["follow"]>;
  create: (
    caller: Caller,
    sent: () => Promise<unknown>,
    arrived: Readonly<{ request: string }>,
  ) => Promise<Readonly<{ status: number }>>;
}>;

const folder = mkdtempSync(join(tmpdir(), "formation-laws-following-"));
const loaded = {} as {
  create: Factory;
  telling: string;
  /** A list that keeps records from some, as written and as run: with nothing asked, and with a wake asked for. */
  kept: Readonly<{ text: string; runs: string }>;
  asked: Readonly<{ text: string; runs: string }>;
};

const SCHEMA = {
  title: "Reading",
  type: "object",
  required: ["celsius", "createdAt"],
  properties: {
    celsius: { type: "number" },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
};

/** A handlers module as JavaScript, with a stand-in for the validators it takes from its model. */
const runnable = (files: readonly Readonly<{ path: string; content: string }>[]): string =>
  ts
    .transpileModule(files.find((file) => file.path.endsWith("handlers.ts"))?.content ?? "", {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(
      /import \{([^}]+)\} from "\.\/model";/,
      (_all, names: string) =>
        `const [${names}] = Array(9).fill({ safeParseAsync: async (data) => ({ success: true, data }) });`,
    );

/** The handlers that tell, as they are written or with something in them changed. */
const tellingFrom = async (name: string, text: string): Promise<TellingFactory> => {
  const path = join(folder, `${name}.mjs`);

  writeFileSync(path, text);

  return ((await import(pathToFileURL(path).href)) as { createReadingHandlers: TellingFactory })
    .createReadingHandlers;
};

/** A reading that is its maker's alone: the one rule that hides a record and needs no other resource. */
const OWNED = {
  ...SCHEMA,
  required: [...SCHEMA.required, "owner"],
  properties: {
    ...SCHEMA.properties,
    owner: { type: "string", readOnly: true, "x-formation-caller": "creator" },
  },
};

/** What a config says of a wake beside `"follow": true`, or nothing. */
type Wake = "never" | "shows-writes" | undefined;

/**
 * A project of that one resource, followed, with what is said of a wake: what was
 * written, and what the run said. `records` left out is the same resource with every
 * record everybody's.
 */
const ownedProject = async (wake?: Wake, records: boolean = true) => {
  const root = mkdtempSync(join(folder, "owned-"));

  mkdirSync(join(root, "schemas"));
  writeFileSync(join(root, "schemas/reading.json"), JSON.stringify(OWNED));

  const outcome = await generateProject(
    {
      server: {
        api: "hono",
        client: "fetch",
        auth: "oidc",
        out: "src/resources",
        app: "src/app.ts",
      },
      resources: [
        {
          schema: "schemas/reading.json",
          operations: ["list", "create"],
          access: { read: "signed-in", write: "signed-in" },
          ...(records ? { records: { read: "owner", write: "owner" } } : {}),
          follow: true,
          ...(wake === undefined ? {} : { wake }),
        },
      ],
    },
    root,
  );

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

  return { files: outcome.value.files, diagnostics: outcome.diagnostics };
};

/** The handlers of such a project, as they are written and as they run. */
const handlersIn = (
  files: readonly Readonly<{ path: string; content: string }>[],
): Readonly<{ text: string; runs: string }> => ({
  text: files.find((file) => file.path.endsWith("handlers.ts"))?.content ?? "",
  runs: runnable(files),
});

beforeAll(async () => {
  // A resource that can be listed and nothing else: its handlers import nothing
  // that is not a type, and so run where they are written.
  const [outcome, telling, kept, asked] = await Promise.all([
    made(SCHEMA, { server: SERVED, operations: ["list"], follow: true }),
    made(SCHEMA, { server: SERVED, follow: true }),
    ownedProject(),
    ownedProject("shows-writes"),
  ]);

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));
  if (telling.kind === "failed") throw new Error(JSON.stringify(telling.diagnostics));

  const path = join(folder, "handlers.mjs");

  loaded.telling = runnable(telling.value.files);
  loaded.kept = handlersIn(kept.files);
  loaded.asked = handlersIn(asked.files);
  writeFileSync(path, runnable(outcome.value.files));
  loaded.create = (
    (await import(pathToFileURL(path).href)) as { createReadingHandlers: Factory }
  ).createReadingHandlers;
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const inOrder = (left: Made, right: Made): number =>
  left.stamp - right.stamp || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

/** What a chunk says, an event at a time. A comment is none. */
const eventsIn = (text: string) =>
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

type Heard = Readonly<{
  ids: readonly string[];
  /** How many of them came in the first half minute. */
  early: number;
  currents: number;
  /** The database's clock when the last chunk came. */
  at: number;
}>;

/** Tells a story from its beginning and says what each connection was sent, in the order it was. */
const told = async ({ made: all, cut, last, there, back }: Story): Promise<readonly Heard[]> => {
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

      return shown.map(({ id, stamp }) => ({
        id,
        createdAt: new Date(stamp).toISOString(),
        celsius: 20,
      }));
    },
  };
  const heardOn = async (
    { offset, chunks, kept, stalls }: Connection,
    after: string | undefined,
    toTheEnd: boolean,
  ): Promise<Readonly<{ heard: Heard; after: string | undefined }>> => {
    const { events } = await loaded
      .create(repository, {
        now: () => clock.at + offset,
        // The life of a connection is not told of here, so that wait never ends.
        wait: (milliseconds) =>
          milliseconds > 10 * LATE
            ? new Promise(() => undefined)
            : Promise.resolve(void (clock.at += milliseconds)),
      })
      .follow(`/readings${after === undefined ? "" : `?after=${after}`}`, { request: "a" });
    const reader = events.getReader();
    const decoder = new TextDecoder();
    const next = async (
      count: number,
      quiet: number,
      heard: Heard,
      reached: string | undefined,
    ): Promise<Readonly<{ heard: Heard; after: string | undefined }>> => {
      const { value } = await reader.read();
      const said = eventsIn(decoder.decode(value));
      const ending = !toTheEnd && count + 1 >= chunks;
      const taken = ending ? said.slice(0, kept) : said;
      const records = taken.filter(({ event }) => event === undefined);
      const now: Heard = {
        ids: [...heard.ids, ...records.map(({ data }) => (data as Reading).id)],
        early: heard.early + (clock.at < START + LATE ? records.length : 0),
        currents: heard.currents + taken.filter(({ event }) => event === "current").length,
        at: clock.at,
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

    return next(0, 0, { ids: [], early: 0, currents: 0, at: clock.at }, after);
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

const missing = (story: Story, heard: readonly Heard[]): readonly Made[] => {
  const sent = new Set(heard.flatMap(({ ids }) => ids));

  return story.made.filter(({ id }) => !sent.has(id));
};

const twice = ({ ids }: Heard): number => ids.length - new Set(ids).size;

/** The two promises, of one story. */
const kept = async (story: Story): Promise<readonly Heard[]> => {
  const heard = await told(story);

  expect(missing(story, heard)).toEqual([]);
  expect(heard.map(twice)).toEqual(heard.map(() => 0));
  // Told once that it has caught up, on a connection that was let catch up.
  expect(heard[heard.length - 1]?.currents).toBe(1);

  return heard;
};

const idOf = (seed: number): string => {
  const hex = (part: number): string => derive(seed, part).toString(16).padStart(8, "0");
  const [a, b, c] = [hex(1), hex(2), hex(3)];

  return `${a}-${b.slice(0, 4)}-4${b.slice(5)}-8${c.slice(0, 3)}-${c.slice(3)}${a.slice(0, 7)}`;
};

const OFFSETS = [0, 40, -40, 700, -700, 9_000, -9_000, 45_000, -45_000, HOUR, -HOUR] as const;

const anyConnection: Gen<Connection> = (seed, size) => ({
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
const anyMade: Gen<readonly Made[]> = (seed, size) =>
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

const anyStory: Gen<Story> = (seed, size) => ({
  made: anyMade(derive(seed, 1), size),
  cut: Array.from({ length: between(0, 4)(derive(seed, 2), size) }, (_, at) =>
    anyConnection(derive(seed, 20 + at), size),
  ),
  last: anyConnection(derive(seed, 3), size),
  there: oneOf([0, 1, 30, 1_500])(derive(seed, 4), size),
  back: oneOf([0, 1, 30, 1_500])(derive(seed, 5), size),
});

const steady: Connection = { offset: 0, chunks: 1, kept: 200, stalls: [0] };
const quick = { there: 1, back: 1 } as const;
/** Records with ids that sort as they are numbered. */
const numbered = (at: number): string =>
  `00000000-0000-4000-8000-${at.toString(16).padStart(12, "0")}`;

describe("following a list", () => {
  it("sends every record that is seen within thirty seconds of its stamp, once a connection", async () => {
    await holds(
      anyStory,
      async (story) => {
        await kept(story);
      },
      200,
    );
  });

  // The first design read the clock when a statement was asked, and took it to say
  // how far the last one had seen. A reader that stalls for a minute has then moved
  // past whatever was written meanwhile.
  it("does not pass over what was written while its reader stood still", async () => {
    await kept({
      made: [
        { id: numbered(1), stamp: START - 1_000, seen: START - 1_000 },
        // Stamped before the one the next statement sees first, and seen after it.
        { id: numbered(2), stamp: START + 5_000, seen: START + 34_900 },
        { id: numbered(3), stamp: START + 34_000, seen: START + 34_000 },
      ],
      cut: [],
      last: { ...steady, stalls: [32_400, 61_000] },
      ...quick,
    });
  });

  // It went back only after a statement that came back short. A long run of full
  // pages at the live end is then one pass whose beginning it had forgotten.
  it("goes back to where a long run of full pages began", async () => {
    await kept({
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
    });
  });

  // And it took up again from the last record's own stamp. Cut between two records
  // that turned up late together, a client never saw the second; and after a record
  // from the future it saw nothing at all.
  it("takes up again where it was cut, between two records that came late", async () => {
    const made: readonly Made[] = [
      { id: numbered(1), stamp: START + 20_000, seen: START + 20_000 },
      { id: numbered(2), stamp: START + 1_000, seen: START + 21_000 },
      { id: numbered(3), stamp: START + 1_500, seen: START + 21_000 },
    ];

    await Array.from({ length: 16 }, (_, chunks) => chunks + 1).reduce(
      (before, chunks) =>
        before.then(async () => {
          await kept({ made, cut: [{ ...steady, chunks, kept: 1 }], last: steady, ...quick });
        }),
      Promise.resolve(),
    );
  });

  it("goes on after a record that is dated next year", async () => {
    await kept({
      made: [
        { id: numbered(1), stamp: START + 400 * 24 * HOUR, seen: START },
        { id: numbered(2), stamp: START + 9_000, seen: START + 12_000 },
        { id: numbered(3), stamp: START + 50_000, seen: START + 79_000 },
      ],
      cut: [{ ...steady, chunks: 1 }],
      last: steady,
      ...quick,
    });
  });

  // Found while this was written. A column added to a table that has records gives
  // every one of them the moment it was added. None is settled until the clock has
  // moved on, so a connection that remembered each would remember without end, and
  // one that closed when it held ten thousand would be opened again at the same place
  // and never get past it.
  it("gets through more records of one moment than it will remember", async () => {
    const heard = await kept({
      made: Array.from({ length: 10_600 }, (_, at): Made => ({
        id: numbered(at),
        stamp: START - 48 * HOUR,
        seen: START - 48 * HOUR,
      })),
      cut: [],
      last: steady,
      ...quick,
    });

    // Stopped when it had sent ten thousand, rested once, and then done.
    expect(heard[0]?.early).toBeGreaterThanOrEqual(10_000);
    expect(heard[0]?.early).toBeLessThan(10_400);
    expect((heard[0]?.at ?? 0) - START).toBeLessThan(5 * 60_000);
  });

  // The rest ends a pass early and starts it again, which is where a late record
  // could be passed over. The story above rests with nothing at stake: every record
  // is seen at its stamp. Here two become visible behind the burst, up to just under
  // the window late, and a pass that went on from where it had reached, and not from
  // before the floor, loses them with every other case green.
  it.each([
    { name: "on one connection", cut: [], offset: 0 },
    { name: "with this clock 45 seconds ahead of the database's", cut: [], offset: 45_000 },
    { name: "with this clock 45 seconds behind it", cut: [], offset: -45_000 },
    {
      name: "cut twice on the way",
      cut: [
        { ...steady, chunks: 20, kept: 100 },
        { ...steady, chunks: 60, kept: 7 },
      ],
      offset: 0,
    },
  ])("misses no late record behind a burst it rests in, $name", async ({ cut, offset }) => {
    await kept({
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
  });

  it("repeats nothing where a record shares the moment the next pass begins at", async () => {
    // Three records a millisecond for longer than a turn, so that the place some pass
    // begins at is among them. That place has the key of the last record, which is
    // the smallest there is, so all three come after it.
    await kept({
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
    });
  });
});

// ---- A write that ends the wait ---------------------------------------------

/** What happens to a list while it is followed. Every moment is counted from its opening. */
type Lively = Readonly<{
  made: readonly Made[];
  /** Which of those are made through these handlers, which then tell of them. */
  told: ReadonlySet<string>;
  /** When these handlers make a record this follower is not given. */
  hidden: readonly number[];
  offset: number;
  there: number;
  back: number;
  /** One statement that takes longer to come back, by which it is, counted from one. */
  slow?: Readonly<{ nth: number; back: number }>;
  /** How long finding out who is calling takes, where handlers ask. None where it is left out. */
  who?: number;
  stalls: readonly number[];
  /** After how many chunks the first connection is cut. Not at all where it is left out. */
  cut?: number;
}>;

type Chunk = Readonly<{ at: number; text: string }>;
type Moment = Readonly<{ at: number; go: () => void }>;

/**
 * A clock that is a list of moments: nothing passes until everything that can
 * happen in this one has.
 */
const timeline = () => {
  const clock = { at: START };
  const moments = new Set<Moment>();
  const at = (when: number, go: () => void) => {
    const moment = { at: when, go };

    moments.add(moment);

    return moment;
  };
  const passes = (milliseconds: number): Promise<void> =>
    milliseconds === 0
      ? Promise.resolve()
      : new Promise((resolve) => void at(clock.at + milliseconds, resolve));
  /** The wait that handlers are given. */
  const wait = (milliseconds: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const moment = at(clock.at + milliseconds, resolve);

      signal.addEventListener("abort", () => {
        moments.delete(moment);
        resolve();
      });
    });
  /** Lets time pass until something is so. */
  const until = async (done: () => boolean): Promise<void> => {
    await new Promise((resolve) => setImmediate(resolve));

    if (done()) return;

    // The first of the earliest: two of one moment happen in the order they were set.
    const next = [...moments].reduce<Moment | undefined>(
      (first, moment) => (first === undefined || moment.at < first.at ? moment : first),
      undefined,
    );

    if (next === undefined) throw new Error("Nothing is left to happen");

    moments.delete(next);
    clock.at = Math.max(clock.at, next.at);
    next.go();

    return until(done);
  };

  return { clock, at, passes, wait, until };
};

/** What the repositories here have besides, which no story turns on. */
const UNTOLD = {
  // What is made is in the story already, or is somebody else's.
  create: async () => ({
    kind: "created",
    record: { id: numbered(1), createdAt: new Date(START).toISOString(), celsius: 20 },
  }),
  update: async () => {
    throw new Error("Nothing is changed here");
  },
  remove: async () => ({ kind: "removed" }),
} as const;

/** Makes a record through the handlers, which then tell of it. */
const tellOf = (handlers: Telling): void =>
  void handlers
    .create(async () => ({ celsius: 20 }), { request: "b" })
    .then(({ status }) => {
      if (status !== 201) throw new Error(`Not created: ${status}`);
    });

/** What a follower is sent, and when, a connection at a time. */
const lived = async (
  create: TellingFactory,
  story: Lively,
  /** Where each statement's moment is put down, for a law that asks when they were. */
  asks: number[] = [],
): Promise<readonly (readonly Chunk[])[]> => {
  const { clock, at, passes, wait, until } = timeline();
  const asked = { times: 0 };
  const rows = [...story.made].sort(inOrder);
  const handlers = create(
    {
      ...UNTOLD,
      follow: async ({ limit, after }) => {
        asked.times += 1;
        asks.push(clock.at - START);

        const back = asked.times === story.slow?.nth ? story.slow.back : story.back;

        await passes(story.there);

        const from =
          after === undefined
            ? undefined
            : { id: after.id, stamp: Date.parse(after.createdAt ?? ""), seen: 0 };
        const shown = rows
          .filter((row) => row.seen <= clock.at && (from === undefined || inOrder(from, row) < 0))
          .slice(0, limit);

        await passes(back);

        return shown.map(({ id, stamp }) => ({
          id,
          createdAt: new Date(stamp).toISOString(),
          celsius: 20,
        }));
      },
    },
    undefined,
    { now: () => clock.at + story.offset, wait },
    () => passes(story.who ?? 0),
  );
  const tell = () => tellOf(handlers);

  rows.filter(({ id }) => story.told.has(id)).forEach(({ seen }) => at(seen, tell));
  story.hidden.forEach((when) => at(START + when, tell));

  const end = Math.max(START, ...rows.map(({ seen }) => seen)) + 3 * LATE;
  const connected = async (after: string | undefined, most: number): Promise<readonly Chunk[]> => {
    const { events } = await handlers.follow(
      `/readings${after === undefined ? "" : `?after=${after}`}`,
      { request: "a" },
    );
    const reader = events.getReader();
    const decoder = new TextDecoder();
    const next = async (chunks: readonly Chunk[]): Promise<readonly Chunk[]> => {
      if (chunks.length >= most || clock.at > end) {
        await reader.cancel();

        return chunks;
      }

      const { value } = await reader.read();
      const all = [...chunks, { at: clock.at - START, text: decoder.decode(value) }];

      await passes(story.stalls[chunks.length % story.stalls.length] ?? 0);

      return next(all);
    };

    return next([]);
  };
  const placeIn = (chunks: readonly Chunk[]): string | undefined =>
    chunks
      .flatMap(({ text }) => eventsIn(text))
      .flatMap(({ place }) => (place === undefined ? [] : [place]))
      .slice(-1)[0];
  const outcome = { done: false };
  const all = (async () => {
    if (story.cut === undefined) return [await connected(undefined, Infinity)];

    const first = await connected(undefined, story.cut);

    return [first, await connected(placeIn(first), Infinity)];
  })().finally(() => {
    outcome.done = true;
  });

  await until(() => outcome.done);

  return all;
};

const idsIn = (chunks: readonly Chunk[]): readonly string[] =>
  chunks
    .flatMap(({ text }) => eventsIn(text))
    .filter(({ event }) => event === undefined)
    .map(({ data }) => (data as Reading).id);

// Everything happens at half past a millisecond, and every wait is a whole number of
// them, so no write falls in the very moment a connection looks.
//
// `asking` is `slow` for handlers that ask who is calling, which takes time too. `every`
// is `any` with nothing left out of how long things take: statements that are long on
// the way there, a tenth of a second and far more on the way back, and a time for
// finding out who is calling. It is for a list of which nothing may show at any of them.
const anyLively =
  (kind: "any" | "on time" | "slow" | "asking" | "every"): Gen<Lively> =>
  (seed, size) => {
    const loose = kind === "any" || kind === "every";
    const made = Array.from({ length: between(1, 12)(derive(seed, 1), size) }, (_, one): Made => {
      const own = derive(seed, 100 + one);
      const stamp = START + between(-5_000, 14_000)(derive(own, 1), size);
      const late = !loose ? 0 : oneOf([0, 0, 3, 900, 29_000])(derive(own, 2), size);

      return { id: idOf(own), stamp, seen: stamp + late + 0.5 };
    });

    return {
      made,
      // One that others made is not told of here, and comes with a turn.
      told: new Set(
        made
          .filter((_, one) => !loose || sometimes(70)(derive(seed, 500 + one), size))
          .map(({ id }) => id),
      ),
      hidden: Array.from(
        { length: between(1, 25)(derive(seed, 2), size) },
        (_, one) => between(0, 15_000)(derive(seed, 300 + one), size) + 0.5,
      ),
      offset: oneOf([...OFFSETS])(derive(seed, 3), size),
      // The limits of "on time", and what is past them is "slow". A record that becomes
      // visible while a statement is on its way to the database is found by it, so there
      // a look for one that is hidden can find one that is not before its own would. And a
      // statement that takes a tenth of a second is still under way at the next moment to
      // look, which then waits for it.
      there: kind === "on time" ? 0 : oneOf([0, 1, 40, 250])(derive(seed, 4), size),
      back: oneOf(
        kind === "on time"
          ? [0, 1, 7, 60]
          : kind === "every"
            ? [0, 1, 7, 60, 100, 150, 250, 900]
            : [0, 1, 7, 60, 150, 250],
      )(derive(seed, 5), size),
      // Only where it is asked for by name: handlers that do not ask who is calling take
      // no time over it, and the stories that were here before say what they said.
      ...(kind === "every" || kind === "asking"
        ? { who: oneOf([0, 0, 3, 80, 300])(derive(seed, 9), size) }
        : {}),
      stalls: !loose ? [0] : oneOf([[0], [0, 900], [5_000, 0, 0], [40]])(derive(seed, 6), size),
      ...(loose && sometimes(50)(derive(seed, 7), size)
        ? { cut: between(1, 9)(derive(seed, 8), size) }
        : {}),
    };
  };

/** The records that took longer to come than they may, where statements are quick. */
const tardy = (story: Lively, chunks: readonly Chunk[]): readonly string[] => {
  const seenAt = new Map(story.made.map(({ id, seen }) => [id, seen - START]));

  return chunks.flatMap((chunk) =>
    idsIn([chunk])
      .filter((id) => {
        const from = Math.max(seenAt.get(id) ?? 0, chunks[0]?.at ?? 0);

        // The moment to look at, or the turn where that is as near; and a statement, behind
        // one that was under way.
        return chunk.at - from > 200 + 2 * story.back;
      })
      .map((id) => `${id} came late`),
  );
};

/** What is said against handlers whose followers hear of writes: nothing, where they are right. */
const observable = async (create: TellingFactory, story: Lively): Promise<readonly string[]> => {
  const [[without = []], [withThem = []]] = await Promise.all([
    lived(create, { ...story, hidden: [] }),
    lived(create, story),
  ]);

  return [
    ...(JSON.stringify(without) === JSON.stringify(withThem) ? [] : ["a hidden write shows"]),
    ...tardy(story, withThem),
  ];
};

/** By how much a hidden write moves each record a follower is sent: later, or less than nothing where sooner. */
const moved = async (
  create: TellingFactory,
  story: Lively,
): Promise<Readonly<{ same: boolean; by: readonly number[] }>> => {
  const [[without = []], [withThem = []]] = await Promise.all([
    lived(create, { ...story, hidden: [] }),
    lived(create, story),
  ]);
  const cameAt = (chunks: readonly Chunk[]): ReadonlyMap<string, number> =>
    new Map(chunks.flatMap((chunk) => idsIn([chunk]).map((id) => [id, chunk.at] as const)));
  const [before, after] = [cameAt(without), cameAt(withThem)];

  return {
    same: JSON.stringify(idsIn(without)) === JSON.stringify(idsIn(withThem)),
    by: [...before].map(([id, at]) => (after.get(id) ?? Infinity) - at),
  };
};

/**
 * What the README says a hidden write can move a record by, either way: a tenth of a
 * second, and what two looks take. A look is finding out who is calling and then the
 * statement. The wait for one of the four places is the third part, and is nothing for
 * the one follower these stories have.
 */
const mostMoved = ({ there, back, who = 0 }: Lively): number =>
  FOLLOW.wake + 2 * (who + there + back);

const EVE: Caller = { kind: "identified", subject: "eve", roles: [] };

/**
 * Handlers that ask who is calling, as the stories here know handlers: what is made
 * through them is made by Eve, and each connection that follows is somebody else's,
 * since one caller may have only so many open. Which records a follower is given is
 * the story's to say, as it is for the others, so the repository answers what the
 * story holds whoever it is asked as.
 */
const asTwo =
  (kept: KeptFactory): TellingFactory =>
  (repository, audit, following, identifying = async () => undefined) => {
    const handlers = kept(
      {
        follow: (_subject, asked) => repository.follow(asked),
        create: () => repository.create(),
      },
      audit,
      following,
    );
    const absent = async (): Promise<never> => {
      throw new Error("These handlers list and create, and nothing else");
    };

    const opened = { count: 0 };

    return {
      follow: (url, arrived) => {
        opened.count += 1;

        const caller: Caller = {
          kind: "identified",
          subject: `follower-${opened.count}`,
          roles: [],
        };

        return handlers.follow(
          async () => {
            await identifying();

            return caller;
          },
          url,
          arrived,
        );
      },
      create: (sent, arrived) => handlers.create(EVE, sent, arrived),
      update: absent,
      remove: absent,
    };
  };

/** The handlers of a list that keeps records from some, as they are written or with something changed. */
const keptAs = async (name: string, text: string): Promise<KeptFactory> => {
  const path = join(folder, `${name}.mjs`);

  writeFileSync(path, text);

  return ((await import(pathToFileURL(path).href)) as { createReadingHandlers: KeptFactory })
    .createReadingHandlers;
};

/** The same, as the stories here know handlers (`asTwo`). */
const keptFrom = async (name: string, text: string): Promise<TellingFactory> =>
  asTwo(await keptAs(name, text));

describe("following a list this process writes to", () => {
  it("sends every record once a connection, whoever made it and whatever else was written", async () => {
    const create = await tellingFrom("telling", loaded.telling);

    await holds(
      anyLively("any"),
      async (story) => {
        const connections = await lived(create, story);
        const sent = new Set(connections.flatMap(idsIn));

        expect(story.made.filter(({ id }) => !sent.has(id))).toEqual([]);
        expect(connections.map(idsIn).map((ids) => ids.length - new Set(ids).size)).toEqual(
          connections.map(() => 0),
        );
      },
      100,
    );
  });

  // To the byte and the millisecond, and only within the limits of "on time": statements
  // that reach the database at once and are over in less than a tenth of a second, for
  // one follower with the gate to itself. Past any of the three a hidden write shows in
  // when a record comes, which is what the two laws after this one are about.
  it("tells a follower nothing by what it sends, or when, of a write that is not theirs, where statements are quick", async () => {
    const create = await tellingFrom("telling", loaded.telling);

    await holds(
      anyLively("on time"),
      async (story) => {
        expect(await observable(create, story)).toEqual([]);
      },
      100,
    );
  });

  it("sends the same records whatever else was written, and moves none by more than it says", async () => {
    const create = await tellingFrom("telling", loaded.telling);

    await holds(
      anyLively("slow"),
      async (story) => {
        const { same, by } = await moved(create, story);

        expect(same).toBe(true);
        expect(Math.max(...by.map(Math.abs))).toBeLessThanOrEqual(mostMoved(story));
      },
      100,
    );
  });

  // The two ways a hidden write moves the follower's own next record, each made to
  // happen, so that what the README admits is what there is. The moments to look at are
  // a tenth of a second apart, counted from when the first statement was over.
  it.each([
    // The look for it leaves at 107, and is on its way until 112. Theirs is stored at 110.5.
    { name: "sooner", there: 5, back: 2, hidden: 50.5, own: 110.5, by: -100 },
    // The look for it leaves at 250 and is back at 400. Their own would have left at 350.
    { name: "later", there: 0, back: 150, hidden: 200.5, own: 260.5, by: 100 },
  ])("lets a hidden write move the next record $name, and says so", async (one) => {
    const create = await tellingFrom("telling", loaded.telling);
    const story: Lively = {
      made: [{ id: numbered(1), stamp: START + one.own - 0.5, seen: START + one.own }],
      told: new Set([numbered(1)]),
      hidden: [one.hidden],
      offset: 0,
      there: one.there,
      back: one.back,
      stalls: [0],
    };
    // A look that found nothing is the last before the turn.
    const LOOKED = "return seen === undefined || seen.fresh === 0 ? looking() : seen;";
    const lastly = await tellingFrom(
      "lastly",
      loaded.telling.replace(
        LOOKED,
        () => "return seen === undefined || seen.fresh === 0 ? over : seen;",
      ),
    );

    expect(await moved(create, story)).toEqual({ same: true, by: [one.by] });
    expect(Math.abs(one.by)).toBeLessThanOrEqual(mostMoved(story));
    // It can fail: a second record, stored after the look, then waits out the turn.
    const next: Lively = {
      ...story,
      made: [{ id: numbered(1), stamp: START + 700, seen: START + 700.5 }],
    };

    expect(loaded.telling.split(LOOKED)).toHaveLength(2);
    expect(Math.max(...(await moved(lastly, next)).by)).toBeGreaterThan(mostMoved(next));
  });

  // A look that found nothing went on waiting to hear of a write, though its turn had
  // come and gone while it was asked. It then heard the next one in place of the wait
  // that was under way, and a record stored in that turn came with the turn after.
  it("hears of a write in the turn after one that a look outlived", async () => {
    const story: Lively = {
      made: [{ id: numbered(1), stamp: START + 2_500, seen: START + 2_500.5 }],
      told: new Set([numbered(1)]),
      // Looked for at 1,907, which comes back at 2,307. The turn is asked at 2,007.
      hidden: [1_850.5],
      offset: 0,
      there: 0,
      back: 7,
      slow: { nth: 2, back: 400 },
      stalls: [0],
    };
    const LEFT =
      "if (stop.signal.aborted || held.beat !== beat)\n                    return undefined;";
    const LOOK = "const seen = await look(() => held.beat !== beat).catch(() => undefined);";
    const [before = "", after = "", ...others] = loaded.telling.split(LOOK);
    const outliving = await tellingFrom("outliving", `${before}${LOOK}${after.replace(LEFT, "")}`);
    const [heard = []] = await lived(await tellingFrom("telling", loaded.telling), story);
    const [unheard = []] = await lived(outliving, story);

    expect(others).toEqual([]);
    expect(after).toContain(LEFT);
    expect(idsIn(heard)).toEqual([numbered(1)]);
    expect(tardy(story, heard)).toEqual([]);
    expect(tardy(story, unheard)).toEqual([`${numbered(1)} came late`]);
  });

  it("is a law that can fail", async () => {
    const story: Lively = {
      made: [
        // One that is stamped a moment ahead of this clock, so that when it is read decides
        // what is made of its stamp; and two in the ordinary way.
        { id: numbered(1), stamp: START + 1_450, seen: START + 700.5 },
        { id: numbered(2), stamp: START + 5_140, seen: START + 5_140.5 },
        { id: numbered(3), stamp: START + 9_330, seen: START + 9_330.5 },
      ],
      told: new Set([numbered(1), numbered(2), numbered(3)]),
      hidden: [1_460.5, 5_090.5, 5_135.5, 7_000.5, 9_300.5],
      offset: 0,
      there: 0,
      back: 7,
      stalls: [0],
    };
    const against = async (name: string, from: string, to: string): Promise<readonly string[]> => {
      expect(loaded.telling.split(from)).toHaveLength(2);

      return observable(
        await tellingFrom(
          name,
          loaded.telling.replace(from, () => to),
        ),
        story,
      );
    };
    const LOOKED = "return seen === undefined || seen.fresh === 0 ? looking() : seen;";

    expect(await observable(await tellingFrom("telling", loaded.telling), story)).toEqual([]);
    // A look that found nothing says so.
    expect(await against("says", LOOKED, "return seen;")).toContain("a hidden write shows");
    // The turn is waited for afresh, from the look.
    expect(
      await against(
        "afresh",
        LOOKED,
        "if (seen.fresh > 0) return seen; await wait(FOLLOW_TURN, stop.signal); return undefined;",
      ),
    ).not.toEqual([]);
    // A look that found nothing moves on where the connection has got to.
    expect(
      await against("moves", LOOKED, `if (seen !== undefined) held.state = seen.state; ${LOOKED}`),
    ).toContain("a hidden write shows");
    // The next moment to look at is counted from the last look.
    expect(
      await against(
        "counted",
        "await wait(next - gone, stop.signal);",
        "await wait(next - gone, stop.signal); held.beat = beat; await wait(FOLLOW_WAKE - 10, stop.signal);",
      ),
    ).not.toEqual([]);
    // Nobody is told.
    expect(
      await against("untold", 'if (result.kind === "created")\n            tell();', ""),
    ).not.toEqual([]);
  });

  it("is looked at again for a new record, and not for one that was changed or deleted", async () => {
    const asked = { times: 0 };
    const settled = () => new Promise((resolve) => setImmediate(resolve));
    const record: Reading = {
      id: numbered(1),
      createdAt: new Date(START).toISOString(),
      celsius: 20,
    };
    const handlers = (await tellingFrom("telling", loaded.telling))(
      {
        follow: async () => {
          asked.times += 1;

          return [];
        },
        create: async () => ({ kind: "created", record }),
        update: async () => ({ kind: "updated", record }),
        remove: async () => ({ kind: "removed" }),
      },
      undefined,
      {
        now: () => START,
        // A look comes at once, and a turn never.
        wait: (milliseconds) =>
          milliseconds < 1_000 ? Promise.resolve() : new Promise(() => undefined),
      },
    );
    const { events } = await handlers.follow("/readings", { request: "a" });
    const reader = events.getReader();
    const sent = async () => ({ celsius: 20 });

    await reader.read();
    void reader.read();
    await settled();
    expect(asked.times).toBe(1);
    expect((await handlers.update(record.id, sent, undefined, { request: "b" })).status).toBe(200);
    expect((await handlers.remove(record.id, undefined, { request: "c" })).status).toBe(204);
    await settled();
    expect(asked.times).toBe(1);
    expect((await handlers.create(sent, { request: "d" })).status).toBe(201);
    await settled();
    expect(asked.times).toBe(2);
    await reader.cancel();
  });
});

// ---- Many who follow, and one gate -------------------------------------------

/** How long a statement takes in the stories below. */
const SLOW = 200;

/** Many who follow one list, whose statements wait for the four places of one process. */
const crowd = (create: TellingFactory, size: number, slow: number = SLOW) => {
  const { clock, at, passes, wait, until } = timeline();
  const asked: number[] = [];
  const handlers = create(
    {
      ...UNTOLD,
      follow: async () => {
        asked.push(clock.at - START);
        await passes(slow);

        return [];
      },
    },
    undefined,
    { now: () => clock.at, wait },
  );
  const heard = Array.from({ length: size }, (): number[] => []);
  const readers = new Set<ReadableStreamDefaultReader<Uint8Array>>();

  heard.forEach((times) => {
    void handlers.follow("/readings", { request: "a" }).then(async ({ events }) => {
      const reader = events.getReader();
      const read = async (): Promise<void> => {
        const { done } = await reader.read();

        if (done) return;

        times.push(clock.at - START);

        return read();
      };

      readers.add(reader);
      await read();
    });
  });

  return {
    at: (when: number, go: () => void) => void at(START + when, go),
    /** Lets the clock run to a moment. */
    until: async (when: number): Promise<void> => {
      const reached = { yet: false };

      at(START + when, () => {
        reached.yet = true;
      });
      await until(() => reached.yet);
    },
    tell: () => tellOf(handlers),
    hangUp: () => Promise.all([...readers].map((reader) => reader.cancel())),
    asked: (): readonly number[] => [...asked],
    /** When each of them was sent something. */
    heard: (): readonly (readonly number[])[] => heard.map((times) => [...times]),
    /** The longest any of them went without a byte. */
    longest: (): number =>
      Math.max(
        ...heard.flatMap((times) => times.slice(1).map((time, one) => time - (times[one] ?? 0))),
      ),
  };
};

describe("following a list with many others", () => {
  const OVER = "stop.signal.aborted || over?.() === true";
  /** The longest anybody goes without a byte, with a write that is nobody's as often as is said. */
  const longest = async (create: TellingFactory, size: number, every?: number): Promise<number> => {
    const all = crowd(create, size);
    const TOLD = 30_000;

    if (every !== undefined) {
      Array.from({ length: Math.floor(TOLD / every) }, (_, one) => one * every + 0.5).forEach(
        (when) => all.at(when, all.tell),
      );
    }
    await all.until(TOLD);
    await all.hangUp();

    return all.longest();
  };

  // A client gives up on a connection that has been silent for twenty seconds. A look
  // waits for the same places as a turn, so with a write in every tenth of a second there
  // was one ahead of each turn, for an answer nobody needed when its place came, and
  // everybody's turn came half as often however long that was. Two things keep that
  // from happening, and either is enough for this: a turn that waits goes before a look
  // that waits, and a look still waiting when its turn comes is not asked. So writes add
  // nothing to the time between two turns but a statement that was already under way.
  it.each([60, 120])("has its turn in time though much is written, one of %i", async (size) => {
    const TURNS_FIRST = "over === undefined ? turns.add(go) : looks.set(go, over)";
    const create = await tellingFrom("telling", loaded.telling);
    const neither = await tellingFrom(
      "neither",
      loaded.telling
        .replace(TURNS_FIRST, () => "turns.add(go)")
        .replace(OVER, () => "stop.signal.aborted"),
    );
    const quiet = await longest(create, size);
    const most = quiet + SLOW;

    expect(loaded.telling.split(OVER)).toHaveLength(2);
    expect(loaded.telling.split(TURNS_FIRST)).toHaveLength(2);
    // What the process has room for: all of them, four at a time.
    expect(quiet).toBeGreaterThanOrEqual((size * SLOW) / FOLLOW.atOnce);
    expect(await longest(create, size, 20)).toBeLessThanOrEqual(most);
    expect(await longest(neither, size, 20)).toBeGreaterThan(2 * quiet);
  });

  // A look waits behind every turn that waits. Where a process has more turns than it
  // keeps up with, one always does: 198 connections at 60 milliseconds take three
  // seconds to go round, and a turn is every two. So no look was ever let through, and
  // when its turn came each connection left the look where it stood and set off the
  // next at the next write. Nothing took them away, and each held what its connection
  // had sent. Now a look that waits carries what says whether anybody still needs it,
  // and one that nobody does is let go first whenever a place is handed on. What can
  // wait is then about one look a connection.
  it("lets no look wait that nobody needs, though a turn always waits", async () => {
    const SIZE = 198;
    const GONE = "[...looks].find(([, past]) => past())?.[0]";
    const LOOKS = "const looks = new Map();";
    const counted = globalThis as unknown as Record<string, ReadonlyMap<unknown, unknown>>;
    /**
     * The most looks that waited at the gate at any second of a minute, with a write
     * every half second. Each module under a name of its own: one imported before
     * under the same name is what the import would hand back.
     */
    const mostWaiting = async (name: string, text: string): Promise<number> => {
      const all = crowd(
        await tellingFrom(
          name,
          text.replace(
            LOOKS,
            () => `const looks = (globalThis[${JSON.stringify(name)}] = new Map());`,
          ),
        ),
        SIZE,
        60,
      );

      Array.from({ length: 118 }, (_, one) => 1_000.5 + one * 500).forEach((when) =>
        all.at(when, all.tell),
      );

      const most = await Array.from({ length: 60 }, (_, one) => (one + 1) * 1_000).reduce(
        async (before, when) => {
          const so = await before;

          await all.until(when);

          return Math.max(so, counted[name]?.size ?? Infinity);
        },
        Promise.resolve(0),
      );

      await all.hangUp();
      Reflect.deleteProperty(counted, name);

      return most;
    };

    expect(loaded.telling.split(LOOKS)).toHaveLength(2);
    expect(loaded.telling.split(GONE)).toHaveLength(2);
    expect(await mostWaiting("looks-let-go", loaded.telling)).toBeLessThanOrEqual(2 * SIZE);
    // It can fail: with none let go, they pile up for as long as the list is written to.
    expect(
      await mostWaiting(
        "looks-piled",
        loaded.telling.replace(GONE, () => "undefined"),
      ),
    ).toBeGreaterThan(5 * SIZE);
  });

  it("has nothing asked for it once it has hung up, though its statement was waiting", async () => {
    // By then four statements are under way and most of the others wait for a place.
    const after = async (create: TellingFactory): Promise<number> => {
      const all = crowd(create, 120);

      await all.until(10_100);

      const before = all.asked().length;

      await all.hangUp();
      await all.until(20_000);

      return all.asked().length - before;
    };

    expect(await after(await tellingFrom("telling", loaded.telling))).toBe(0);
    expect(
      await after(
        await tellingFrom(
          "hung-up",
          loaded.telling.replace(OVER, () => "over?.() === true"),
        ),
      ),
    ).toBeGreaterThan(20);
  });

  // All who follow wait for the same four places, turns and looks alike. In the order
  // they came, the looks that a burst of writes set off stood ahead of the turns that
  // came due meanwhile, and a turn was put off by as many statements as there were
  // looks ahead of it. Now a turn that waits goes before a look that waits. What is
  // left is the statements already under way when a turn comes, which is what any load
  // on the database does: with four places, less than one statement's time a turn.
  it.each([15, 30])(
    "puts a turn off by no look that was not already under way: statements of %i ms",
    async (slow) => {
      /** When everybody was sent something, with a burst of writes around the second turn or without. */
      const heard = async (
        create: TellingFactory,
        burst: boolean,
      ): Promise<readonly (readonly number[])[]> => {
        const all = crowd(create, 61, slow);

        if (burst) {
          Array.from({ length: 400 }, (_, one) => 1_800.5 + one).forEach((when) =>
            all.at(when, all.tell),
          );
        }
        await all.until(7_000);
        await all.hangUp();

        return all.heard();
      };
      /** By how much the burst moved the first answer or either of the two turns after it, for anybody. */
      const most = async (create: TellingFactory): Promise<number> => {
        const [without, withIt] = await Promise.all([heard(create, false), heard(create, true)]);

        return Math.max(
          ...without.flatMap((times, one) =>
            times.slice(0, 3).map((time, nth) => Math.abs((withIt[one]?.[nth] ?? Infinity) - time)),
          ),
        );
      };
      const TURNS_FIRST = "over === undefined ? turns.add(go) : looks.set(go, over)";
      const inOrder = await tellingFrom(
        "in-order",
        loaded.telling.replace(TURNS_FIRST, () => "turns.add(go)"),
      );

      expect(loaded.telling.split(TURNS_FIRST)).toHaveLength(2);
      // Two turns, so two statements' time at the most.
      expect(await most(await tellingFrom("telling", loaded.telling))).toBeLessThanOrEqual(
        2 * slow,
      );
      // It can fail: with one line for both, sixty looks stand ahead of a turn.
      expect(await most(inOrder)).toBeGreaterThan(4 * slow);
    },
  );
});

// ---- A list that keeps records from some of its callers ----------------------

/**
 * What a wake is made of: the names a handlers module holds where a write ends a
 * wait, and does not hold where a list keeps to its turn. A name and not a string, so
 * that a comment or a message may say any of them.
 */
const WAKE = [
  "FOLLOW_WAKE",
  "beat",
  "early",
  "hear",
  "heard",
  "hearers",
  "hint",
  "looking",
  "tell",
  "told",
  "untilTurn",
] as const;

/** Which of them a file holds. */
const wakeIn = (content: string): readonly string[] => {
  const names = new Set(
    nodesOf(ts.createSourceFile("handlers.ts", content, ts.ScriptTarget.ES2022, true))
      .filter(ts.isIdentifier)
      .map(({ text }) => text),
  );

  return WAKE.filter((name) => names.has(name));
};

const SHOWS = "resource/follow-shows-writes";

/**
 * What is wrong with what a run said of a followed list, given what it wrote: a wake
 * for a list that keeps records from some is said, once, by the name of the resource
 * and with what can show. And it is said of no other list.
 */
const unsaid = (
  { files, diagnostics }: Awaited<ReturnType<typeof ownedProject>>,
  hides: boolean,
): readonly string[] => {
  const woken = wakeIn(handlersIn(files).text).length > 0;
  const said = diagnostics.filter(({ code }) => code === SHOWS);

  return woken && hides
    ? [
        ...(said.length === 1 ? [] : [`said ${said.length} times of a wake that shows writes`]),
        ...said.flatMap(({ severity, message }) => [
          ...(severity === "warning" ? [] : [`said as ${severity}`]),
          ...(message.includes("Reading") ? [] : ["the resource is not named"]),
          ...(/something was written, and about when/.test(message)
            ? []
            : ["what can show is not said"]),
        ]),
      ]
    : said.map(() => "said of a list a write shows nothing of");
};

/** Somebody whose records are her own, among others who are given what else is stored. */
const ADA = "ada";

/**
 * What one follower of a list that keeps records from some is sent, and when, while
 * `others` follow it too. `hidden` records are stored at one moment, as a file of them
 * is, and the others are given them where she is not. Two of her own are stored on the
 * way, so that there is a record of hers to be early or late.
 *
 * Nothing is made through the handlers: this is the list with nothing asked, which a
 * write does nothing to, and a record is only there for the next statement to find.
 */
const amongOthers = async (
  kept: KeptFactory,
  others: number,
  slow: number,
  hidden: number,
): Promise<readonly Chunk[]> => {
  const { clock, at, passes, wait, until } = timeline();
  const rows = [
    { id: numbered(1), stamp: START + 730, seen: START + 730.5, hers: true },
    { id: numbered(2), stamp: START + 4_444, seen: START + 4_444.5, hers: true },
    ...Array.from({ length: hidden }, (_, one) => ({
      id: numbered(10 + one),
      stamp: START + 500,
      seen: START + 500.5,
      hers: false,
    })),
  ].sort(inOrder);
  const handlers = kept(
    {
      follow: async (subject, { limit, after }) => {
        const from =
          after === undefined
            ? undefined
            : { id: after.id, stamp: Date.parse(after.createdAt ?? ""), seen: 0 };
        const shown = rows
          .filter(
            (row) =>
              row.hers === (subject === ADA) &&
              row.seen <= clock.at &&
              (from === undefined || inOrder(from, row) < 0),
          )
          .slice(0, limit);

        await passes(slow);

        return shown.map(({ id, stamp }) => ({
          id,
          createdAt: new Date(stamp).toISOString(),
          celsius: 20,
        }));
      },
      create: async () => {
        throw new Error("Nothing is made through these handlers");
      },
    },
    undefined,
    { now: () => clock.at, wait },
  );
  const readers = new Set<ReadableStreamDefaultReader<Uint8Array>>();
  const follow = (subject: string, sent: (text: string) => void): void =>
    void handlers
      .follow(async () => ({ kind: "identified", subject, roles: [] }), "/readings", {
        request: "a",
      })
      .then(async ({ events }) => {
        const reader = events.getReader();
        const decoder = new TextDecoder();
        const read = async (): Promise<void> => {
          const { done, value } = await reader.read();

          if (done) return;

          sent(decoder.decode(value));

          return read();
        };

        readers.add(reader);
        await read();
      });
  const hers: Chunk[] = [];
  const reached = { yet: false };

  follow(ADA, (text) => hers.push({ at: clock.at - START, text }));
  // Each of the others is somebody else: one caller may have only so many open.
  Array.from({ length: others }, (_, one) => follow(`other-${one}`, () => undefined));
  at(START + 18_000, () => {
    reached.yet = true;
  });
  await until(() => reached.yet);
  await Promise.all([...readers].map((reader) => reader.cancel()));

  return hers;
};

describe("following a list that keeps records from some of its callers", () => {
  /** The same story with the writes that are not this follower's, and without: all that is sent, and each statement's moment. */
  const bothWays = async (create: TellingFactory, story: Lively) => {
    const [asksWithout, asksWith]: [number[], number[]] = [[], []];
    const [without, withThem] = await Promise.all([
      lived(create, { ...story, hidden: [] }, asksWithout),
      lived(create, story, asksWith),
    ]);

    return {
      sent: [JSON.stringify(without), JSON.stringify(withThem)] as const,
      asked: [asksWithout, asksWith] as const,
    };
  };
  /** Many of them at the gate, with a write every fiftieth of a second, and without. */
  const crowded = async (create: TellingFactory, size: number, slow: number) => {
    const run = async (written: boolean) => {
      const all = crowd(create, size, slow);

      if (written) {
        Array.from({ length: 600 }, (_, one) => one * 20 + 0.5).forEach((when) =>
          all.at(when, all.tell),
        );
      }
      await all.until(12_000);
      await all.hangUp();

      return { heard: all.heard(), asked: all.asked() };
    };

    return Promise.all([run(false), run(true)]);
  };
  // The look for the hidden one leaves at 250 and is back at 400. The follower's own
  // look would have left at 350, and leaves at 450.
  const LATER: Lively = {
    made: [{ id: numbered(1), stamp: START + 260, seen: START + 260.5 }],
    told: new Set([numbered(1)]),
    hidden: [200.5],
    offset: 0,
    there: 0,
    back: 150,
    stalls: [0],
  };

  it("has no wake in what is generated for it, where nothing was asked", () => {
    expect(wakeIn(loaded.kept.text)).toEqual([]);
    // And the names are the ones a wake is made of: the list that asked holds them all.
    expect(wakeIn(loaded.asked.text)).toEqual(WAKE);
  });

  // What a generated client's comment says of how soon a record comes. It said "at
  // once where the process that answers is the one that stored it" of every followed
  // list, and so of one that keeps to its turn: whoever wrote a page against that was
  // promised a record two seconds before it came.
  it("says in its client that a record comes sooner than a turn only where a write wakes the list", async () => {
    type Files = readonly Readonly<{ path: string; content: string }>[];
    const TURN = "usually within about two seconds of its being stored";
    const SOONER =
      "within about a tenth of a second where the process that answers is the one that stored it";
    /** A client's comments as sentences: without the line breaks and the stars between. */
    const said = (files: Files): string =>
      (files.find(({ path }) => path.endsWith("client.ts"))?.content ?? "").replace(
        /\n\s*\*\s*/g,
        " ",
      );
    const [onlyRead, written] = await Promise.all([
      made(SCHEMA, { server: SERVED, operations: ["list"], follow: true }),
      made(SCHEMA, { server: SERVED, follow: true }),
    ]);

    if (onlyRead.kind === "failed") throw new Error(JSON.stringify(onlyRead.diagnostics));
    if (written.kind === "failed") throw new Error(JSON.stringify(written.diagnostics));

    const all: readonly Files[] = [
      // Records kept from some: nothing said of a wake, never, and asked for.
      ...(
        await Promise.all([ownedProject(), ownedProject("never"), ownedProject("shows-writes")])
      ).map(({ files }) => files),
      // None kept from anybody: the same three.
      ...(
        await Promise.all([
          ownedProject(undefined, false),
          ownedProject("never", false),
          ownedProject("shows-writes", false),
        ])
      ).map(({ files }) => files),
      // A list its own routes store nothing in, and one they do.
      onlyRead.value.files,
      written.value.files,
    ];

    expect(all.map((files) => said(files).includes(SOONER))).toEqual([
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
    ]);
    // Which is exactly where its handlers hold a wake.
    expect(all.map((files) => said(files).includes(SOONER))).toEqual(
      all.map((files) => wakeIn(handlersIn(files).text).length > 0),
    );
    // Every one of them says the turn, and none says "at once".
    expect(all.map((files) => said(files).includes(TURN))).toEqual(all.map(() => true));
    expect(all.filter((files) => /\bat once where\b/.test(said(files)))).toEqual([]);
  });

  // Not "where statements are quick": at every speed of statement, with a time for
  // finding out who is calling, connections that stall and are cut, and records that
  // come late. Nothing is done for a write, so there is nothing for one to move. What
  // is written here is given to nobody who follows. Where it is, see `amongOthers`.
  it("sends the same bytes at the same moments whatever else was written, however long a statement takes", async () => {
    const create = await keptFrom("kept", loaded.kept.runs);

    await holds(
      anyLively("every"),
      async (story) => {
        const { sent, asked } = await bothWays(create, story);

        expect(sent[1]).toBe(sent[0]);
        // And asks the same statements at the same moments: no look was made.
        expect(asked[1]).toEqual(asked[0]);
      },
      150,
    );
  });

  it.each([
    { size: 61, slow: 7 },
    { size: 61, slow: 200 },
    { size: 200, slow: 40 },
  ])(
    "sends the same at the same moments to $size at the gate, with statements of $slow ms",
    async ({ size, slow }) => {
      const [without, withThem] = await crowded(
        await keptFrom("kept", loaded.kept.runs),
        size,
        slow,
      );

      expect(withThem.heard).toEqual(without.heard);
      expect(withThem.asked).toEqual(without.asked);
      // Everybody had turns to compare.
      expect(Math.min(...without.heard.map(({ length }) => length))).toBeGreaterThan(1);
    },
  );

  // What the crowd above cannot see: there a write gives nobody a record. Here the
  // others are given what is stored and one follower is not. Short of a page of them
  // (`FOLLOW.page`) each of the others still asks one statement a turn, so nothing of
  // hers moves, at any of these loads.
  it.each([
    { others: 60, slow: 40 },
    { others: 60, slow: 120 },
    { others: 198, slow: 40 },
  ])(
    "sends one follower the same at the same moments whatever $others others are given, short of a page: statements of $slow ms",
    async ({ others, slow }) => {
      const kept = await keptAs("kept", loaded.kept.runs);
      const quiet = await amongOthers(kept, others, slow, 0);

      expect(await amongOthers(kept, others, slow, 1)).toEqual(quiet);
      expect(await amongOthers(kept, others, slow, 150)).toEqual(quiet);
      expect(await amongOthers(kept, others, slow, FOLLOW.page - 1)).toEqual(quiet);
      // Her own two, and turns to compare.
      expect(idsIn(quiet)).toEqual([numbered(1), numbered(2)]);
      expect(quiet.length).toBeGreaterThan(5);
    },
  );

  // And the limit of that, held so that the words about it stay true. A page of
  // records or more, stored within the half minute a pass goes back over, is read by
  // whoever is given it a page after another, and again each turn. Those statements
  // wait for the same four places as everybody's turns, so the turns of a follower who
  // is given none of it come later. She is sent the same records and nothing of the
  // others'. When shows that a lot was written. It is load, and is not closed: putting
  // the later pages behind the turns was measured, and a later page then never got in
  // while turns kept waiting.
  it("shows a large import to a follower who is not given it, in when her turns come", async () => {
    const PAGE = `const FOLLOW_PAGE = ${FOLLOW.page};`;
    const kept = await keptAs("kept", loaded.kept.runs);
    const at = (chunks: readonly Chunk[]): readonly number[] => chunks.map((chunk) => chunk.at);
    /** The longest she went without a byte. */
    const longest = (chunks: readonly Chunk[]): number =>
      Math.max(
        ...at(chunks)
          .slice(1)
          .map((time, one) => time - (chunks[one]?.at ?? 0)),
      );
    const [quiet, laden, many, manyLaden, page] = await Promise.all([
      amongOthers(kept, 60, 40, 0),
      amongOthers(kept, 60, 40, 1_000),
      amongOthers(kept, 198, 40, 0),
      amongOthers(kept, 198, 40, 1_000),
      amongOthers(kept, 198, 40, FOLLOW.page),
    ]);

    // 1,000 records and 60 others at 40 milliseconds: the same records, at other moments.
    expect(idsIn(laden)).toEqual(idsIn(quiet));
    expect(at(laden)).not.toEqual(at(quiet));
    // Not by a statement's time. A turn came 480 milliseconds later than the last allowed.
    expect(longest(quiet)).toBe(FOLLOW.turn + 40);
    expect(longest(laden) - longest(quiet)).toBeGreaterThan(10 * 40);
    // With 198 others it is seconds: a turn every three and a half to four, where it was two.
    expect(longest(many)).toBe(FOLLOW.turn + 40);
    expect(longest(manyLaden)).toBeGreaterThan(FOLLOW.turn + 1_500);
    expect(idsIn(manyLaden)).toEqual(idsIn(many));
    // And a page exactly is enough: a full one is followed by a statement for the next.
    expect(at(page)).not.toEqual(at(many));

    // That the pages are the cause, and that the law above can fail: where a page
    // holds them all, 1,000 move nothing, and where it holds 100, 150 do.
    expect(loaded.kept.runs.split(PAGE)).toHaveLength(2);

    const [wide, narrow] = await Promise.all([
      keptAs(
        "kept-wide",
        loaded.kept.runs.replace(PAGE, () => "const FOLLOW_PAGE = 2_000;"),
      ),
      keptAs(
        "kept-narrow",
        loaded.kept.runs.replace(PAGE, () => "const FOLLOW_PAGE = 100;"),
      ),
    ]);

    expect(await amongOthers(wide, 60, 40, 1_000)).toEqual(await amongOthers(wide, 60, 40, 0));
    expect(await amongOthers(narrow, 198, 40, 150)).not.toEqual(
      await amongOthers(narrow, 198, 40, 0),
    );
  });

  // The fault: a wake generated for such a list though nothing asked for one. It is
  // what the list that asked is given, so that is what is held to this law.
  it("is a law that can fail", async () => {
    const woken = await keptFrom("asked", loaded.asked.runs);
    const kept = await keptFrom("kept", loaded.kept.runs);
    const one = await bothWays(woken, LATER);
    // Statements quick enough that a look is asked before its turn comes round.
    const [without, withThem] = await crowded(woken, 61, 7);

    expect(wakeIn(loaded.asked.text)).not.toEqual([]);
    expect(one.sent[1]).not.toBe(one.sent[0]);
    expect(one.asked[1]).not.toEqual(one.asked[0]);
    expect(withThem.asked).not.toEqual(without.asked);
    expect(withThem.heard).not.toEqual(without.heard);
    // And the same story shows nothing in the list as it is generated.
    expect((await bothWays(kept, LATER)).sent[1]).toBe((await bothWays(kept, LATER)).sent[0]);
  });

  // The list that asked: `"wake": "shows-writes"`. What a write that is not the
  // follower's can move is bounded as the README says, and here the bound has all
  // three of its parts but the wait for a place, since finding out who is calling
  // takes time too.
  it("sends the same records whatever else was written and moves none by more than it says, where it asked for the wake", async () => {
    const create = await keptFrom("asked", loaded.asked.runs);

    await holds(
      anyLively("asking"),
      async (story) => {
        const { same, by } = await moved(create, story);

        expect(same).toBe(true);
        expect(Math.max(...by.map(Math.abs))).toBeLessThanOrEqual(mostMoved(story));
      },
      100,
    );
  });

  // Why the bound counts finding out who is calling. That is done before each look's
  // statement, so a look takes a quarter of a second here though its statement takes
  // none. The first answer is at 250 and the moments to look are a tenth of a second
  // apart from there. The look for the hidden one leaves at 350 and reads at 600, by
  // when the follower's own is stored: it comes at 600, and would have at 900, from a
  // look that left at 650.
  it("lets a hidden write move the next record by what finding out who is calling takes, and says so", async () => {
    const create = await keptFrom("asked", loaded.asked.runs);
    const story: Lively = {
      ...LATER,
      made: [{ id: numbered(1), stamp: START + 560, seen: START + 560.5 }],
      hidden: [300.5],
      back: 0,
      who: 250,
    };
    const { same, by } = await moved(create, story);

    expect(same).toBe(true);
    expect(by).toEqual([-300]);
    // More than a bound that left it out would allow, and no more than the one stated.
    expect(300).toBeGreaterThan(mostMoved({ ...story, who: 0 }));
    expect(300).toBeLessThanOrEqual(mostMoved(story));
  });

  it("is said to show writes on every run, where it asked for the wake, and of no other list", async () => {
    const asked = await ownedProject("shows-writes");

    expect(unsaid(asked, true)).toEqual([]);
    // Each run, and not the first alone.
    expect(unsaid(await ownedProject("shows-writes"), true)).toEqual([]);
    // It can fail: the same project, with the notice not given.
    expect(
      unsaid(
        { ...asked, diagnostics: asked.diagnostics.filter(({ code }) => code !== SHOWS) },
        true,
      ),
    ).toEqual(["said 0 times of a wake that shows writes"]);
    // A list on the default has no wake and nothing said of it.
    expect(unsaid(await ownedProject(), true)).toEqual([]);
    // A list that hides nothing is woken, asked or not, and nothing is said. Nor of
    // one that is never to be woken.
    const [open, openAsked, openTurns] = await Promise.all([
      ownedProject(undefined, false),
      ownedProject("shows-writes", false),
      ownedProject("never", false),
    ]);

    expect([open, openAsked, openTurns].map((project) => unsaid(project, false))).toEqual([
      [],
      [],
      [],
    ]);
    expect(
      [open, openAsked, openTurns].map(({ files }) => wakeIn(handlersIn(files).text).length > 0),
    ).toEqual([true, true, false]);
    // It can fail the other way: said of a list that hides nothing.
    expect(unsaid({ ...open, diagnostics: asked.diagnostics }, false)).toEqual([
      "said of a list a write shows nothing of",
    ]);
  });
});

// ---- Where a stream's records come from -------------------------------------

/**
 * What a followed project can be made with that changes the text of its handlers. A
 * list that keeps records from some is there twice: as it is with nothing asked, which
 * has no wake, and having asked for one.
 */
const PROJECTS = (["hono", "express", "fastify"] as const).flatMap((api) =>
  (["writes", "reads-and-writes"] as const).flatMap((audit) =>
    (
      [undefined, { read: "members", write: "all" }, { read: "threadId", write: "all" }] as const
    ).flatMap((records) =>
      (records === undefined ? ([undefined] as const) : ([undefined, "shows-writes"] as const)).map(
        (wake) => ({ api, audit, records, wake }),
      ),
    ),
  ),
);

const NAMES = { type: "array", items: { type: "string" } };
const STAMPED = { createdAt: { type: "string", format: "date-time", readOnly: true } };
const SCHEMAS = {
  thread: {
    title: "Thread",
    type: "object",
    required: ["members"],
    properties: { members: NAMES },
  },
  message: {
    title: "Message",
    type: "object",
    required: ["threadId", "members", "createdAt"],
    properties: {
      threadId: { type: "string", format: "uuid", "x-formation-references": "Thread" },
      members: NAMES,
      ...STAMPED,
    },
  },
};

const followedProject = async (
  { api, audit, records, wake }: (typeof PROJECTS)[number],
  /** Followed, with what the project says of a wake; or not at all, and then nothing is said of one. */
  follow: boolean = true,
) => {
  const root = mkdtempSync(join(folder, "project-"));

  mkdirSync(join(root, "schemas"));
  Object.entries(SCHEMAS).forEach(([name, schema]) =>
    writeFileSync(join(root, `schemas/${name}.json`), JSON.stringify(schema)),
  );

  const signedIn = { read: "signed-in", write: "signed-in" } as const;
  const outcome = await generateProject(
    {
      server: {
        api,
        db: "postgres",
        client: "fetch",
        auth: "oidc",
        audit,
        out: "src/resources",
        app: "src/app.ts",
      },
      resources: [
        {
          schema: "schemas/thread.json",
          access: signedIn,
          ...(records === undefined ? {} : { records: { read: "members", write: "all" } }),
        },
        {
          schema: "schemas/message.json",
          access: signedIn,
          follow,
          ...(follow && wake !== undefined ? { wake } : {}),
          ...(records === undefined ? {} : { records }),
        },
      ],
    },
    root,
  );

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

  return outcome.value.files.filter((file) => file.path.endsWith(".ts"));
};

const nodesOf = (node: ts.Node): readonly ts.Node[] => [
  node,
  ...node.getChildren().flatMap(nodesOf),
];

const functionAround = (node: ts.Node): ts.Node =>
  ts.isArrowFunction(node) || node.parent === undefined ? node : functionAround(node.parent);

/**
 * What is wrong with how a handlers module comes by the records it sends to
 * somebody who follows: the repository is asked in one place, the function `turn`,
 * and in each function that takes a turn, what has to be asked first is asked
 * first, in that function and not in the one around it, whose answers are old.
 */
const unfounded = (content: string, first: readonly string[]): readonly string[] => {
  const nodes = nodesOf(ts.createSourceFile("handlers.ts", content, ts.ScriptTarget.ES2022, true));
  // Taking in a file of records has turns of its own, which are not these.
  const following = nodes
    .filter(ts.isVariableDeclaration)
    .filter((declaration) => declaration.name.getText() === "followed")
    .flatMap(nodesOf);
  const calls = following.filter(ts.isCallExpression);
  const asked = nodes.filter(
    (node) => ts.isPropertyAccessExpression(node) && node.getText() === "repository.follow",
  );
  const turns = calls.filter((call) => call.expression.getText() === "turn");
  const inTurn = following
    .filter(ts.isVariableDeclaration)
    .filter((declaration) => declaration.name.getText() === "turn")
    .flatMap(nodesOf);

  return [
    ...(asked.length === 1 && asked.every((node) => inTurn.includes(node))
      ? []
      : [`asked in ${asked.length} places`]),
    ...(turns.length === 2 ? [] : [`${turns.length} turns`]),
    ...turns.flatMap((call) => {
      const around = functionAround(call);
      const before = calls
        .filter((one) => functionAround(one) === around && one.end <= call.pos)
        .map((one) => one.getText());

      return first
        .filter((text) => !before.some((one) => one.startsWith(text)))
        .map((text) => `a turn without ${text}`);
    }),
  ];
};

/**
 * What is wrong with what a connection hears of a write: that there was one is all
 * it may. So what is called takes nothing and is given nothing, wherever it is
 * called, and is called for a new record alone.
 */
const overheard = (content: string): readonly string[] => {
  const nodes = nodesOf(ts.createSourceFile("handlers.ts", content, ts.ScriptTarget.ES2022, true));
  const typed = (name: string): readonly string[] =>
    nodes
      .filter(ts.isParameter)
      .filter((parameter) => parameter.name.getText() === name)
      .map((parameter) => parameter.type?.getText() ?? "of no type");
  const heard = nodes.filter(
    (node): node is ts.ArrowFunction =>
      ts.isArrowFunction(node) &&
      ts.isVariableDeclaration(node.parent) &&
      node.parent.name.getText() === "heard",
  );
  const calls = nodes.filter(ts.isCallExpression);
  const told = calls.filter((call) => call.expression.getText() === "tell");
  const hearing = calls.filter((call) =>
    ["hear", "heard", "hint.hear"].includes(call.expression.getText()),
  );

  return [
    ...(typed("tell").join() === "() => void" ? [] : ["what tells takes something"]),
    ...(typed("hearers").join() === "Set<() => void>" ? [] : ["what hears takes something"]),
    ...(heard.length === 1 && heard.every(({ parameters }) => parameters.length === 0)
      ? []
      : ["a connection hears something"]),
    ...[...told, ...hearing]
      .filter((call) => call.arguments.length > 0)
      .map((call) => `${call.getText()} says something`),
    ...(told.length === 2 &&
    told.every((call) => /repository\.create(All)?\(/.test(functionAround(call).getText()))
      ? []
      : [`told of in ${told.length} places`]),
  ];
};

const handlersOf = (files: readonly Readonly<{ path: string; content: string }>[]): string =>
  files.find((file) => file.path.endsWith("messages/handlers.ts"))?.content ?? "";

/** The names that begin a type or a value in a file, that a resource could be called. */
const leanedOn = (path: string, content: string): readonly string[] =>
  nodesOf(ts.createSourceFile(path, content, ts.ScriptTarget.ES2022, true))
    .flatMap((node) =>
      ts.isTypeReferenceNode(node)
        ? [node.typeName.getText()]
        : ts.isNewExpression(node) || ts.isPropertyAccessExpression(node)
          ? [node.expression.getText()]
          : [],
    )
    .filter((name) => /^[A-Z][A-Za-z0-9]+$/.test(name) && !/Thread|Message/.test(name));

describe("where the records of a followed list come from", () => {
  it.each(PROJECTS)(
    "is a statement asked for whoever is calling by then: $api, $audit, $records, $wake",
    async (project) => {
      const files = await followedProject(project);
      // A write ends a wait where no record is kept from anybody, or where it was asked for.
      const woken = project.records === undefined || project.wake === "shows-writes";

      expect(
        unfounded(handlersOf(files), [
          "who(",
          "refusal(caller, MAY.list)",
          ...(project.records === undefined ? [] : ["subjectOf(caller)"]),
        ]),
      ).toEqual([]);
      expect(wakeIn(handlersOf(files))).toEqual(woken ? WAKE : []);
      // What a connection hears of a write, where it hears of any.
      if (woken) expect(overheard(handlersOf(files))).toEqual([]);
    },
  );

  it("is a law that can fail", async () => {
    const [project] = PROJECTS.filter(
      ({ records, wake }) => records?.read === "threadId" && wake === "shows-writes",
    );

    if (project === undefined) throw new Error("No project with a rule");

    const text = handlersOf(await followedProject(project));
    const first = ["who(", "refusal(caller, MAY.list)", "subjectOf(caller)"];
    // The second of each is the one asked at a turn: the caller kept, the role
    // asked once, the subject of the one who opened the connection.
    const without = (what: string, instead: string): string => {
      const at = text.lastIndexOf(what, text.lastIndexOf("controller.enqueue("));

      return `${text.slice(0, at)}${instead}${text.slice(at + what.length)}`;
    };

    expect(unfounded(text, first)).toEqual([]);
    expect(unfounded(without("await who()", "opened"), first)).toHaveLength(1);
    expect(unfounded(without("refusal(caller, MAY.list)", "undefined"), first)).toHaveLength(1);
    expect(unfounded(without("subjectOf(caller)", "subject"), first)).toHaveLength(1);
    expect(unfounded(without("repository.follow(", "repository.list("), first)).toHaveLength(1);

    const instead = (what: string, other: string): readonly string[] => {
      expect(text.split(what)).toHaveLength(2);

      return overheard(text.replace(what, () => other));
    };

    // The record handed to whoever hears, its key, and whose it is; and an entry of
    // everything that is asked, which would tell of a read.
    expect(instead("hear()))", "hear(record)))")).toHaveLength(1);
    expect(instead("hearers: Set<() => void>", "hearers: Set<(id: string) => void>")).toHaveLength(
      1,
    );
    expect(instead("const heard = (): void", "const heard = (subject: string): void")).toHaveLength(
      1,
    );
    expect(
      instead("const result = await repository.create(", "tell();\nconst result = await ("),
    ).toHaveLength(1);
  });

  it("leans on no name a resource that is followed could have", async () => {
    const namesOf = async (follow: boolean): Promise<ReadonlySet<string>> => {
      // Followed as each says, or not at all.
      const files = await Promise.all(PROJECTS.map((project) => followedProject(project, follow)));

      return new Set(files.flat().flatMap(({ path, content }) => leanedOn(path, content)));
    };
    const [names, without] = await Promise.all([namesOf(true), namesOf(false)]);

    // What following adds. The rest is `examples/golden-api/src/names.test.ts`'s to hold.
    expect(
      [...names]
        .filter((name) => !without.has(name))
        .filter((name) => !isReservedName(name) && !FOLLOWED_NAMES.includes(name)),
    ).toEqual([]);
    // And none is refused for nothing.
    expect(FOLLOWED_NAMES.filter((name) => !names.has(name) || without.has(name))).toEqual([]);
  });
});
