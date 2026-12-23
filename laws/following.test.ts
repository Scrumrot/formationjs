import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { FOLLOWED_NAMES, isReservedName } from "@formationjs/resource";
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
// The second half reads the generated text, for the other promise: that nothing but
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

const folder = mkdtempSync(join(tmpdir(), "formation-laws-following-"));
const loaded = {} as { create: Factory };

beforeAll(async () => {
  // A resource that can be listed and nothing else: its handlers import nothing
  // that is not a type, and so run where they are written.
  const outcome = await made(
    {
      title: "Reading",
      type: "object",
      required: ["celsius", "createdAt"],
      properties: {
        celsius: { type: "number" },
        createdAt: { type: "string", format: "date-time", readOnly: true },
      },
    },
    { server: SERVED, operations: ["list"], follow: true },
  );

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

  const handlers = outcome.value.files.find((file) => file.path.endsWith("handlers.ts"));
  const path = join(folder, "handlers.mjs");

  writeFileSync(
    path,
    ts.transpileModule(handlers?.content ?? "", {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText,
  );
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

// ---- Where a stream's records come from -------------------------------------

/** What a followed project can be made with that changes the text of its handlers. */
const PROJECTS = (["hono", "express", "fastify"] as const).flatMap((api) =>
  (["writes", "reads-and-writes"] as const).flatMap((audit) =>
    (
      [undefined, { read: "members", write: "all" }, { read: "threadId", write: "all" }] as const
    ).map((records) => ({
      api,
      audit,
      records,
    })),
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
  { api, audit, records }: (typeof PROJECTS)[number],
  follow = true,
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
    "is a statement asked for whoever is calling by then: $api, $audit, $records",
    async (project) => {
      const files = await followedProject(project);

      expect(
        unfounded(handlersOf(files), [
          "who(",
          "refusal(caller, MAY.list)",
          ...(project.records === undefined ? [] : ["subjectOf(caller)"]),
        ]),
      ).toEqual([]);
    },
  );

  it("is a law that can fail", async () => {
    const [project] = PROJECTS.filter(({ records }) => records?.read === "threadId");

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
  });

  it("leans on no name a resource that is followed could have", async () => {
    const namesOf = async (follow: boolean): Promise<ReadonlySet<string>> => {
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
