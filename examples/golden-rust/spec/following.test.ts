import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { generateResource } from "@formationjs/cli";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ChangedFactory, ChangedStory, HeardChanges } from "../../../laws/changed-stories";
import {
  CHANGED_SCHEMA,
  NAMED_CHANGES,
  anyChangedStory,
  keptChanges,
  toldChanges,
  wrongIn,
} from "../../../laws/changed-stories";
import { holds } from "../../../laws/kit";
import type { Factory, Heard, Story } from "../../../laws/stories";
import {
  NAMED,
  SCHEMA,
  anyStory,
  breaks,
  foundBy,
  missing,
  runnable,
  told,
  twice,
  typescriptFactory,
} from "../../../laws/stories";
import type { Identify } from "../typescript/followed/src/app";
import { createApp, memoryRepositories } from "../typescript/followed/src/app";
import type { ScratchCrate } from "./crate";
import { SLOW, scratchCrate } from "./crate";
import type { Ask } from "./serving";
import { DATABASE_URL, isBuilt, rustService } from "./serving";
import type { Program } from "./stories";
import { storiesBuilt, storiesProgram } from "./stories";

// A list that is followed, in Rust, held to the one a TypeScript API generates.
//
// What somebody who follows a list is promised is stated once, as stories
// (laws/stories.ts): records that turn up at moments of their own, clocks that
// disagree, readers that stall, connections that are cut and taken up again.
// The law tells them to the TypeScript handlers (laws/following.test.ts). Here
// they are told to the Rust handlers too (src/bin/stories.rs runs them, and
// spec/stories.ts is the other end of its pipe), and the two are held to each
// other chunk for chunk: the same bytes, at the same moments of the story's
// clock. So the Rust turn is the TypeScript turn, and not one that is nearly it.

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const folder = mkdtempSync(join(tmpdir(), "formation-golden-rust-following-"));
const made = {} as { typescript: Factory; changed: ChangedFactory; rust: Program };

/** The TypeScript of a resource a law is stated over: listed, followed, and nothing else. */
const listed = async (name: string, schema: unknown) => {
  const schemaPath = join(folder, `${name}.json`);
  const outDir = join(folder, name);

  mkdirSync(outDir);
  writeFileSync(schemaPath, JSON.stringify(schema));

  const outcome = await generateResource({
    schemaPath,
    schemaLibrary: "json-schema",
    server: { api: "hono", database: "postgres", client: "fetch" },
    operations: ["list"],
    follow: true,
    outDir,
  });

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

  return outcome.value.files;
};

beforeAll(async () => {
  made.typescript = await typescriptFactory(await listed("reading", SCHEMA), folder);

  const path = join(folder, "gauges.mjs");

  writeFileSync(path, runnable(await listed("gauge", CHANGED_SCHEMA)));
  made.changed = (
    (await import(pathToFileURL(path).href)) as { createGaugeHandlers: ChangedFactory }
  ).createGaugeHandlers;

  if (storiesBuilt()) made.rust = storiesProgram();
});

afterAll(() => {
  made.rust?.stop();
  rmSync(folder, { recursive: true, force: true });
});

/** The two promises of a story, of what one server sent. */
const keeps = (story: Story, heard: readonly Heard[]): void => {
  expect(missing(story, heard)).toEqual([]);
  expect(heard.map(twice)).toEqual(heard.map(() => 0));
  expect(heard[heard.length - 1]?.currents).toBe(1);
};

/** A story told to both, and what the Rust handlers sent: the promises kept, and the TypeScript handlers' bytes. */
const toldToBoth = async (story: Story): Promise<readonly Heard[]> => {
  const rust = await told(made.rust.create, story);

  keeps(story, rust);
  expect(rust).toEqual(await told(made.typescript, story));

  return rust;
};

describe("the stories of a followed list, told to the Rust handlers", () => {
  it("has the stories program to tell them to, which cargo build makes", () => {
    expect(storiesBuilt()).toBe(true);
  });

  it("is told of the records the laws are stated over", () => {
    const written = (name: string) => {
      const { required, properties } = JSON.parse(
        readFileSync(here(`../followed/schemas/${name}.json`), "utf8"),
      ) as { required: unknown; properties: unknown };

      return { required, properties };
    };

    expect(written("sighting")).toEqual({
      required: SCHEMA.required,
      properties: SCHEMA.properties,
    });
    expect(written("gauge")).toEqual({
      required: CHANGED_SCHEMA.required,
      properties: CHANGED_SCHEMA.properties,
    });
  });

  it("sends every record once a connection, in the bytes the TypeScript handlers send, at the same moments", async () => {
    await holds(
      anyStory,
      async (story) => {
        await toldToBoth(story);
      },
      120,
    );
  });

  it.each(NAMED)("$name", async ({ stories, also }) => {
    const heard = await stories.reduce<Promise<readonly Heard[]>>(
      (before, story) => before.then(() => toldToBoth(story)),
      Promise.resolve([]),
    );

    also?.(heard);
  });
});

/** A story with changes in it, told to both: the promises kept, and the TypeScript handlers' bytes. */
const changesToldToBoth = async (story: ChangedStory): Promise<readonly HeardChanges[]> => {
  const rust = await keptChanges(made.rust.createChanged, story);

  expect(rust).toEqual(await toldChanges(made.changed, story));

  return rust;
};

// What was changed is a second statement, told through the same turn, so there is a
// second way for the two to differ (laws/changes.test.ts).
describe("the stories of a followed list with changes in them, told to the Rust handlers", () => {
  it("tells what is new and what was changed in the bytes the TypeScript handlers do, at the same moments", async () => {
    await holds(
      anyChangedStory,
      async (story) => {
        await changesToldToBoth(story);
      },
      120,
    );
  });

  it.each(NAMED_CHANGES)("$name", async ({ story, also }) => {
    also?.(await changesToldToBoth(story));
  });
});

// ---- The service itself -------------------------------------------------------
//
// The stories are told to the handlers. This asks the services: the Rust one
// over HTTP, as the binary serves the project in followed/ (`GOLDEN_APP=followed`),
// and the Hono one in process, as generated from the same schemas and the same
// rules (typescript/followed). What a client is answered has to be the same:
// the status, the headers that say what kind of answer it is, and the events,
// with what each server made up for itself (a key, a moment) named by where it
// first appeared.
//
// Both keep to their turns here: the Rust server has no wake, and the Hono
// project says `"wake": "never"`. So a record written while a list is followed
// is sent at the next turn, which is up to two seconds of real time. That is
// the one wait in this file.

/** A caller, as both services are told of one here: by two headers. */
const as = (name: string, roles: string = ""): Readonly<Record<string, string>> => ({
  "x-golden-caller": name,
  "x-golden-roles": roles,
});

const ANN = as("ann", "reader");
const EVENTS = { accept: "text/event-stream" };

const byHeader: Identify = async (header) => {
  const subject = header("x-golden-caller");

  return subject === undefined
    ? { kind: "anonymous" }
    : {
        kind: "identified",
        subject,
        roles: (header("x-golden-roles") ?? "").split(",").filter((role) => role !== ""),
      };
};

/** The Hono app over nothing stored, putting nothing on record. */
const hono = (): Ask => {
  const app = createApp(memoryRepositories(), undefined, byHeader, () => undefined);

  return async (url, init) => app.request(url, init);
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const MOMENT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;

/**
 * Events with what a server made up named and not spelled: a place is read out
 * of its hexadecimal, each key is the number of its first appearance, and a
 * moment is a moment. The comment a turn with nothing in it sends is left out,
 * since how many turns passed is the clock's to say.
 */
const plain = (text: string): string => {
  const read = text
    .split("\n\n")
    .filter((part) => part !== ":")
    .join("\n\n")
    .replace(
      // One place, or one in each of two orders with a dot between.
      /^id: ([0-9a-f.]+)$/gm,
      (_all, place: string) =>
        `id: ${place
          .split(".")
          .map((hex) => Buffer.from(hex, "hex").toString("utf8"))
          .join(" . ")}`,
    )
    // A record with its members in the order of their names. The order they are
    // written in is each repository's own, in a page as much as here, and the
    // two differ in it: what is held is the record.
    .replace(/^data: (.+)$/gm, (_all, json: string) => {
      const record = JSON.parse(json) as Readonly<Record<string, unknown>>;

      return `data: ${JSON.stringify(
        Object.fromEntries(
          Object.entries(record).sort(([left], [right]) => (left < right ? -1 : 1)),
        ),
      )}`;
    });

  return [...new Set(read.match(UUID) ?? [])]
    .reduce((named, id, at) => named.replaceAll(id, `<key ${at + 1}>`), read)
    .replace(MOMENT, "<moment>");
};

/** The records in some events, each as it was sent. */
const dataIn = (text: string): readonly Readonly<Record<string, unknown>>[] =>
  [...text.matchAll(/^id: .+\ndata: (.+)$/gm)].map(
    ([, json = "{}"]) => JSON.parse(json) as Readonly<Record<string, unknown>>,
  );

/** Reads on until all that has come is `enough`, or the answer ends. */
const readUntil = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  enough: (text: string) => boolean,
  text: string = "",
): Promise<string> => {
  if (enough(text)) return text;

  const { value, done } = await reader.read();

  return done ? text : readUntil(reader, enough, text + new TextDecoder().decode(value));
};

const write = (ask: Ask, text: string): Promise<Response> =>
  ask("/notes", {
    method: "POST",
    headers: { "content-type": "application/json", ...as("wren") },
    body: JSON.stringify({ text }),
  });

/** The headers that say what kind of answer one is. An id of its own is there or not. */
const kind = (answer: Response) => ({
  status: answer.status,
  type: answer.headers.get("content-type"),
  cache: answer.headers.get("cache-control"),
  buffering: answer.headers.get("x-accel-buffering"),
  vary: answer.headers.get("vary"),
  retry: answer.headers.get("retry-after"),
  challenge: answer.headers.get("www-authenticate"),
  named: answer.headers.get("x-request-id") !== null,
});

/** A list followed from before a record is written until after: what the client was answered. */
const followedThrough = async (ask: Ask) => {
  expect((await write(ask, "before")).status).toBe(201);

  const answer = await ask("/notes", { headers: { ...EVENTS, ...ANN } });
  const reader = (answer.body ?? new ReadableStream<Uint8Array>()).getReader();
  const head = await readUntil(reader, (text) => text.includes("event: current\ndata: {}\n\n"));

  expect((await write(ask, "after")).status).toBe(201);

  // One real turn: the record comes at the next one.
  const turn = await readUntil(reader, (text) => text.includes('"after"') && text.endsWith("\n\n"));

  await reader.cancel();

  return { kind: kind(answer), head: plain(head), turn: plain(`${head}${turn}`) };
};

/** A draft written, with what it says: made at `/drafts`, or changed where it is. */
const drafted = async (ask: Ask, method: string, path: string, body: unknown): Promise<string> => {
  const answer = await ask(path, {
    method,
    headers: { "content-type": "application/json", ...as("wren") },
    body: JSON.stringify(body),
  });

  expect(answer.ok).toBe(true);

  return ((await answer.json()) as { id: string }).id;
};

const AN_HOUR_ON = encodeURIComponent(new Date(Date.now() + 3_600_000).toISOString());

/** A list followed by somebody who asked to be told of changes, through a PATCH, a create and a PUT. */
const changedThrough = async (ask: Ask) => {
  const first = await drafted(ask, "POST", "/drafts", { text: "at first" });
  const answer = await ask("/drafts?changes=true", { headers: { ...EVENTS, ...ANN } });
  const reader = (answer.body ?? new ReadableStream<Uint8Array>()).getReader();
  const until = (said: string) => (text: string) => text.includes(said) && text.endsWith("\n\n");
  const head = await readUntil(reader, until("event: current"));

  await drafted(ask, "PATCH", `/drafts/${first}`, { text: "patched" });

  const patched = await readUntil(reader, until('"patched"'));

  await drafted(ask, "POST", "/drafts", { text: "another" });

  const another = await readUntil(reader, until('"another"'));

  await drafted(ask, "PUT", `/drafts/${first}`, { text: "replaced" });

  const replaced = await readUntil(reader, until('"replaced"'));

  await reader.cancel();

  // Taken up again from the last place, which is one in each order: nothing before
  // it is lost, and what comes a second time comes as what it is.
  const [last = ""] = (replaced.match(/^id: .+$/gm) ?? []).slice(-1);
  const again = await ask(`/drafts?changes=true&after=${last.slice(4)}`, {
    headers: { ...EVENTS, ...ANN },
  });
  const onward = (again.body ?? new ReadableStream<Uint8Array>()).getReader();
  const caught = await readUntil(onward, until("event: current"));

  await onward.cancel();

  // And begun at a moment that is still to come: nothing of what is there.
  const since = await ask(`/drafts?changes=${AN_HOUR_ON}`, { headers: { ...EVENTS, ...ANN } });
  const later = (since.body ?? new ReadableStream<Uint8Array>()).getReader();
  const none = await readUntil(later, until("event: current"));

  await later.cancel();

  return {
    kind: kind(answer),
    told: plain(`${head}${patched}${another}${replaced}`),
    again: plain(caught),
    // The reading of changes that follows at once finds nothing, and says so. That can
    // come in the same read, or after it.
    none: plain(none),
  };
};

/** What asks for changes and is refused for how it asks. */
const ASKED_WRONGLY = [
  "/drafts?changes=maybe",
  "/drafts?changes=true&changes=true",
  "/drafts?changes=2026-02-30T00:00:00Z",
  "/drafts?changes=2026-02-03T00:00:00Z&after=zz",
  "/drafts?changes=true&after=zz.zz",
  "/drafts?changes=true&after=5b5d.zz",
  "/drafts?changes=true&after=zz&after=zz",
  "/drafts?changes=true&colour=red&sort=createdAt",
];

/** What a request that is not answered with events is answered: its kind, and its body. */
const answered = async (ask: Ask, path: string, init: RequestInit) => {
  const answer = await ask(path, init);
  const text = await answer.text();

  return { kind: kind(answer), body: text === "" ? undefined : (JSON.parse(text) as unknown) };
};

describe.skipIf(!isBuilt())("a followed list, as the Rust service answers it", () => {
  const rust = (): Promise<Ask> => rustService({ GOLDEN_APP: "followed" });

  it("answers with the events the Hono service answers with", async () => {
    const [ours, theirs] = [await followedThrough(await rust()), await followedThrough(hono())];

    expect(ours.kind).toEqual({
      status: 200,
      type: "text/event-stream; charset=utf-8",
      cache: "no-store",
      buffering: "no",
      vary: "Accept",
      retry: null,
      challenge: null,
      named: true,
    });
    // What was there, and then that it has caught up. Then the record that was
    // written, once, at its turn.
    expect(ours.head).toBe(
      [
        ": open",
        'id: [null,"<key 1>","<moment>"]\ndata: {"createdAt":"<moment>","id":"<key 1>","text":"before"}',
        "event: current\ndata: {}",
        "",
      ].join("\n\n"),
    );
    expect(ours.turn.match(/^data: /gm)).toHaveLength(3);
    expect(ours).toEqual(theirs);
  });

  it("tells of what was changed with the events the Hono service does", async () => {
    const [ours, theirs] = [await changedThrough(await rust()), await changedThrough(hono())];

    expect(ours.kind.status).toBe(200);
    expect(ours.told.match(/^(event: .+|data: .+)$/gm)).toEqual([
      'data: {"createdAt":"<moment>","id":"<key 1>","text":"at first","updatedAt":"<moment>"}',
      "event: current",
      "data: {}",
      "event: changed",
      'data: {"createdAt":"<moment>","id":"<key 1>","text":"patched","updatedAt":"<moment>"}',
      'data: {"createdAt":"<moment>","id":"<key 2>","text":"another","updatedAt":"<moment>"}',
      "event: changed",
      'data: {"createdAt":"<moment>","id":"<key 1>","text":"replaced","updatedAt":"<moment>"}',
    ]);
    // Each place is one in the order they were made and one in the order they were changed.
    expect(ours.told.match(/^id: \[.+\] \. \["updatedAt",.+\]$/gm)).toHaveLength(4);
    expect(ours.again).toContain('"replaced"');
    expect(ours.none).toBe(": open\n\nevent: current\ndata: {}\n\n");
    expect(ours).toEqual(theirs);
  });

  it("refuses what the Hono service refuses, in its words", async () => {
    const asks: readonly (readonly [string, RequestInit])[] = [
      ["/notes", { headers: EVENTS }],
      ["/notes", { headers: { ...EVENTS, ...as("ann", "writer") } }],
      ["/notes?sort=createdAt", { headers: { ...EVENTS, ...ANN } }],
      ["/notes?limit=5&offset=1", { headers: { ...EVENTS, ...ANN } }],
      ["/notes?after=zz", { headers: { ...EVENTS, ...ANN } }],
      ["/notes?colour=red", { headers: { ...EVENTS, ...ANN } }],
      // Changes asked of a list that cannot tell of any, and asked wrongly.
      ...["/notes?changes=true", ...ASKED_WRONGLY].map(
        (path) => [path, { headers: { ...EVENTS, ...ANN } }] as const,
      ),
      // And of a page, which has none.
      ["/drafts?changes=true", { headers: ANN }],
      // Not a request to follow: a HEAD, and a client that takes anything.
      ["/notes", { method: "HEAD", headers: { ...EVENTS, ...ANN } }],
      ["/notes", { headers: { accept: "*/*", ...ANN } }],
      ["/notes", { headers: { accept: "text/event-stream;q=0.5, */*", ...ANN } }],
    ];
    const told = async (ask: Ask) =>
      asks.reduce<Promise<readonly unknown[]>>(
        async (before, [path, init]) => [...(await before), await answered(ask, path, init)],
        Promise.resolve([]),
      );
    const [ours, theirs] = [await told(await rust()), await told(hono())];

    expect(ours.map((one) => (one as { kind: { status: number } }).kind.status)).toEqual([
      401,
      403,
      422,
      422,
      422,
      422,
      422,
      ...ASKED_WRONGLY.map(() => 422),
      422,
      200,
      200,
      200,
    ]);
    expect(ours).toEqual(theirs);
  });

  it("refuses the seventh connection of a caller as the Hono service does", async () => {
    const seventh = async (ask: Ask) => {
      const open = await Promise.all(
        Array.from({ length: 6 }, () => ask("/notes", { headers: { ...EVENTS, ...ANN } })),
      );
      const refused = await answered(ask, "/notes", { headers: { ...EVENTS, ...ANN } });

      await Promise.all(open.map((answer) => answer.body?.cancel()));

      return { opened: open.map(({ status }) => status), refused };
    };
    const [ours, theirs] = [await seventh(await rust()), await seventh(hono())];

    expect(ours.refused).toEqual({
      kind: {
        status: 429,
        type: "application/json",
        cache: null,
        buffering: null,
        vary: "Accept",
        retry: "5",
        challenge: null,
        named: true,
      },
      body: { error: "too_many" },
    });
    expect(ours).toEqual(theirs);
  });

  it("describes its routes as the Hono service describes them", async () => {
    const described = async (ask: Ask) =>
      ((await (await ask("/openapi.json")).json()) as { paths: unknown }).paths;

    // But for the one answer only the Hono service has: it writes over a record as it
    // read it and gives up when that changed each time, and the Rust one holds the row.
    const ours = JSON.stringify(await described(await rust()));
    const theirs = JSON.stringify(await described(hono()), (name, value: unknown) =>
      name === "409" ? undefined : value,
    );

    expect(ours).toContain('"changes"');
    expect(ours).not.toContain('"409"');
    expect(JSON.parse(ours)).toEqual(JSON.parse(theirs));
  });
});

// The same list over Postgres, where the statement a turn asks is SQL: the
// list's own, from the place the connection has reached. There when a database
// is named, as for every spec here that asks one.
//
// And where the hard case of the stories is real. A database stamps a record
// when its transaction begins and shows it when that is done, so a write that
// begins first and commits last turns up behind a record that was already sent.
describe.skipIf(!isBuilt() || DATABASE_URL === undefined)("a followed list, over Postgres", () => {
  const url = DATABASE_URL ?? "";
  const schema = `golden_rust_following_${process.pid}`;
  // Each service sets up a schema that is not there yet, so a second has one of its own.
  const changing = `${schema}_changes`;
  const beside = new Client({ connectionString: url });

  beforeAll(async () => {
    await beside.connect();
  });

  afterAll(async () => {
    await beside.query(`drop schema if exists "${schema}", "${changing}" cascade`);
    await beside.end();
  });

  it("sends a record that was begun first and committed last, behind one it has sent", async () => {
    const ask = await rustService({
      GOLDEN_APP: "followed",
      GOLDEN_DATABASE_URL: url,
      GOLDEN_SCHEMA: schema,
    });

    expect((await write(ask, "before")).status).toBe(201);

    const answer = await ask("/notes", { headers: { ...EVENTS, ...ANN } });
    const reader = (answer.body ?? new ReadableStream<Uint8Array>()).getReader();
    const head = await readUntil(reader, (text) => text.includes("event: current\ndata: {}\n\n"));

    // Begun, and so stamped, and not yet there for anybody else to see.
    await beside.query("begin");
    await beside.query(`insert into "${schema}"."notes" ("text") values ('slow')`);

    expect((await write(ask, "quick")).status).toBe(201);

    const quick = await readUntil(reader, (text) => text.includes('"quick"'));

    expect(quick).not.toContain('"slow"');
    await beside.query("commit");

    const slow = await readUntil(
      reader,
      (text) => text.includes('"slow"') && text.endsWith("\n\n"),
    );

    await reader.cancel();

    // Each once, in the order they were seen and not the order they were stamped.
    expect(plain(`${head}${quick}${slow}`)).toBe(
      [
        ": open",
        'id: [null,"<key 1>","<moment>"]\ndata: {"createdAt":"<moment>","id":"<key 1>","text":"before"}',
        "event: current\ndata: {}",
        'id: [null,"<key 2>","<moment>"]\ndata: {"createdAt":"<moment>","id":"<key 2>","text":"quick"}',
        'id: [null,"<key 3>","<moment>"]\ndata: {"createdAt":"<moment>","id":"<key 3>","text":"slow"}',
        "",
      ].join("\n\n"),
    );

    // Taken up from the place sent with the last record. A place goes back as far
    // as a write may still turn up behind it, so what was made in the last half
    // minute is sent again on the new connection, each once, and then what is
    // written next. Nothing is lost by being cut. What may come twice is what a
    // client is told to expect: twice over two connections, never on one.
    const [last = ""] = (`${quick}${slow}`.match(/^id: ([0-9a-f]+)$/gm) ?? []).slice(-1);
    const again = await ask(`/notes?after=${last.slice(4)}`, { headers: { ...EVENTS, ...ANN } });
    const onward = (again.body ?? new ReadableStream<Uint8Array>()).getReader();
    const caught = await readUntil(onward, (text) => text.includes("event: current\ndata: {}\n\n"));

    expect((await write(ask, "later")).status).toBe(201);

    const later = await readUntil(
      onward,
      (text) => text.includes('"later"') && text.endsWith("\n\n"),
    );

    await onward.cancel();

    const texts = dataIn(`${caught}${later}`).map(({ text }) => text);

    expect(texts.at(-1)).toBe("later");
    expect([...texts].sort()).toEqual(["before", "later", "quick", "slow"]);
  });

  // The same of a change, whose stamp is the moment its transaction began too. By then
  // the connection has been told of a change that was begun after it.
  it("tells a change that was begun first and committed last, behind one it has told", async () => {
    const ask = await rustService({
      GOLDEN_APP: "followed",
      GOLDEN_DATABASE_URL: url,
      GOLDEN_SCHEMA: changing,
    });
    const slowly = await drafted(ask, "POST", "/drafts", { text: "one" });
    const quickly = await drafted(ask, "POST", "/drafts", { text: "two" });
    const until = (said: string) => (text: string) => text.includes(said) && text.endsWith("\n\n");
    const answer = await ask("/drafts?changes=true", { headers: { ...EVENTS, ...ANN } });
    const reader = (answer.body ?? new ReadableStream<Uint8Array>()).getReader();
    const head = await readUntil(reader, until("event: current"));

    await beside.query("begin");
    await beside.query(
      `update "${changing}"."drafts" set "text" = 'slow', "updated_at" = now() where "id" = $1`,
      [slowly],
    );
    await drafted(ask, "PATCH", `/drafts/${quickly}`, { text: "quick" });

    const quick = await readUntil(reader, until('"quick"'));

    expect(quick).not.toContain('"slow"');
    await beside.query("commit");

    const slow = await readUntil(reader, until('"slow"'));

    await reader.cancel();
    expect(dataIn(head).map(({ text }) => text)).toEqual(["one", "two"]);
    // Each once, and as what it is.
    expect(`${quick}${slow}`.match(/^event: .+$/gm)).toEqual(["event: changed", "event: changed"]);
    expect(dataIn(`${quick}${slow}`).map(({ text }) => text)).toEqual(["quick", "slow"]);
  });
});

// ---- What the tests and the stories are worth --------------------------------
//
// Each promise above, and each in tests/following.rs, is held by something in
// the generated Rust. Here each of those is taken out, one at a time, in a copy
// of the followed project (a crate of its own under target/, as crate.ts makes
// them), and what is there to find it has to: a Rust test that fails by name, a
// story that loses a record or sends one twice, or a compiler that refuses.
//
// A fault whose text is no longer in the generated source fails here. It is not
// passed for having changed nothing. And the copy is put back after each, so
// that every fault is alone.

/** What finds a fault. */
type Found =
  | Readonly<{ by: "the compiler"; saying: string }>
  | Readonly<{ by: "a test"; called: string }>
  | Readonly<{ by: "a story"; called: string }>
  /** One with changes in it, and what is then wrong with what was heard. */
  | Readonly<{ by: "a story of changes"; called: string; says: RegExp }>;

type Fault = Readonly<{
  fault: string;
  /** The files it is planted in, from the followed project's `src/followed`, and the text it replaces in each. */
  files: readonly string[];
  from: string;
  to: string;
  found: Found;
}>;

const DRAFTS = "resources/drafts/handlers.rs";
const GAUGES = "resources/gauges/handlers.rs";
const NOTES = "resources/notes/handlers.rs";
const READINGS = "resources/readings/handlers.rs";
const NOTES_ROUTES = "resources/notes/routes.rs";

const FAULTS: readonly Fault[] = [
  {
    fault: "one answer to who may list is used for two looks",
    files: [NOTES],
    from: "        let (caller, seen) = self.look(by).await;\n",
    to: "        let _ = self.look(by).await;\n        let (caller, seen) = self.look(by).await;\n",
    found: { by: "the compiler", saying: "E0382" },
  },
  {
    fault: "a turn does not ask again whether the caller may list",
    files: [NOTES],
    from: "        Ok(may_follow(caller).ok())\n",
    to: "        Ok(Some(Allowed(caller)))\n",
    found: { by: "a test", called: "sends_nothing_more_to_whoever_has_lost_the_role" },
  },
  {
    fault: "a turn does not ask again who the caller is",
    files: [NOTES],
    from: "        if whose_is(&caller) != self.whose {\n            return Ok(None);\n        }\n",
    to: "",
    found: {
      by: "a test",
      called: "sends_nothing_more_when_the_credential_is_somebody_elses_by_now",
    },
  },
  {
    // The look waited for room at the gate, and for the database. What was asked
    // before it may be minutes old by the time its records are there to send.
    fault: "a turn sends what it found on the word of who was calling before it looked",
    files: [NOTES],
    from: "        let caller = if seen.text.is_empty() {\n",
    to: "        let caller = if true {\n",
    found: {
      by: "a test",
      called: "sends_nothing_to_whoever_may_no_longer_by_the_time_the_records_have_come",
    },
  },
  {
    fault: "the first records are sent on the word of who was calling before they were asked for",
    files: [NOTES],
    from: [
      "    let Some(Allowed(caller)) = still else {",
      "        follow_recorded(&turns.audit, &caller, &turns.arrived, 200, Some(0)).await?;",
      "",
      '        return Ok(NoteFollowed::Events(": open\\n\\n".to_string(), None));',
      "    };",
      "",
    ].join("\n"),
    to: "    let _ = still;\n",
    found: {
      by: "a test",
      called:
        "says_only_that_the_list_is_open_to_whoever_may_no_longer_by_the_time_its_first_records_have_come",
    },
  },
  {
    fault: "a connection remembers as many as it would with the process to itself",
    files: [READINGS],
    from: "    let most = room.clamp(FOLLOW_PAGE, FOLLOW_SENT);\n",
    to: "    let most = room.max(FOLLOW_SENT);\n",
    found: {
      by: "a test",
      called: "remembers_no_more_between_all_who_follow_than_the_process_has_room_for",
    },
  },
  {
    fault: "what a connection remembers is not counted",
    files: [READINGS],
    from: "        self.following.remembers(false, self.remembered, count);\n        self.remembered = count;\n",
    to: "        let _ = count;\n",
    found: {
      by: "a test",
      called: "remembers_no_more_between_all_who_follow_than_the_process_has_room_for",
    },
  },
  {
    fault: "what a connection remembered is not given back when it is gone",
    files: [READINGS],
    from: "        self.following.remembers(false, self.remembered, 0);\n",
    to: "",
    found: {
      by: "a test",
      called: "has_room_again_for_what_a_connection_remembered_once_it_has_hung_up",
    },
  },
  // The room is one number for every list of a process, and a list anybody may
  // follow filled it: connections that read a little and stopped kept what they
  // held, and followers of a list that asks for a sign-in were sent a page or two
  // each half minute. So those with no name have half of it between them. Three
  // things hold that, and one test finds each taken out.
  {
    fault: "a connection of somebody's is counted with those that are nobody's",
    files: [NOTES],
    from: "            named: whose.is_some(),\n",
    to: "            named: false,\n",
    found: {
      by: "a test",
      called: "keeps_room_for_whoever_has_a_name_from_followers_who_have_none",
    },
  },
  {
    fault: "followers with no name may hold all the room that is free",
    files: ["app.rs"],
    from: "                .min(half)\n",
    to: "",
    found: {
      by: "a test",
      called: "keeps_room_for_whoever_has_a_name_from_followers_who_have_none",
    },
  },
  {
    // Each connection may go two pages past its room. Twenty with no name are then
    // 9,800 where their half is 2,000, and counted in full they leave nothing.
    fault: "what followers with no name hold past their half is taken from the others",
    files: ["app.rs"],
    from: "            (self.most - of_nameless.min(half)).saturating_sub(of_named.saturating_sub(mine))\n",
    to: "            self.most.saturating_sub(of_nameless).saturating_sub(of_named.saturating_sub(mine))\n",
    found: {
      by: "a test",
      called: "keeps_room_for_whoever_has_a_name_from_followers_who_have_none",
    },
  },
  {
    // A reader that has stopped reading is not polled, so nothing in the body ends it.
    fault: "what a connection holds is ended by nothing but being read",
    files: [NOTES_ROUTES],
    from: "                        (slot.turn.take(), slot.waker.take())\n",
    to: "                        (None::<Turn>, slot.waker.take())\n",
    found: {
      by: "a test",
      called: "gives_up_what_a_connection_holds_at_the_end_of_its_life_though_nobody_reads_it",
    },
  },
  {
    fault: "whoever waits for a chunk is not told that the life is over",
    files: [NOTES_ROUTES],
    from: "                        waker.wake();\n",
    to: "                        drop(waker);\n",
    found: {
      by: "a test",
      called: "closes_a_connection_that_waits_for_its_turn_at_the_end_of_its_life",
    },
  },
  {
    fault: "the thirty seconds are none",
    files: ["resources/sightings/handlers.rs"],
    from: "const FOLLOW_LATE: f64 = 30_000.0;",
    to: "const FOLLOW_LATE: f64 = 0.0;",
    found: {
      by: "a story",
      called: "does not pass over what was written while its reader stood still",
    },
  },
  {
    fault: "the floor is worked out from this process's clock alone",
    files: ["resources/sightings/handlers.rs"],
    from: "(began + lead).floor() - FOLLOW_LATE",
    to: "began.floor() - FOLLOW_LATE",
    found: {
      by: "a story",
      called:
        "misses no late record behind a burst it rests in, with this clock 45 seconds ahead of the database's",
    },
  },
  {
    fault: "the place sent with a record is its own stamp",
    files: ["resources/sightings/handlers.rs"],
    from: "(if *stamp < floor { *stamp } else { floor - 1.0 }) + FOLLOW_LATE,",
    to: "*stamp + FOLLOW_LATE,",
    found: {
      by: "a story",
      called: "takes up again where it was cut, between two records that came late",
    },
  },
  {
    fault: "a batch is sent whether or not it was put on record",
    files: [NOTES],
    from: "            follow_recorded(&self.audit, &caller, &self.arrived, 200, Some(seen.fresh)).await?;\n",
    to: "            let _ = follow_recorded(&self.audit, &caller, &self.arrived, 200, Some(seen.fresh)).await;\n",
    found: { by: "a test", called: "cuts_the_connection_where_a_batch_cannot_be_put_on_record" },
  },
  {
    fault: "a hang-up keeps its place",
    files: [NOTES],
    from: "            .remove(&self.id);\n",
    to: "            .get(&self.id);\n",
    found: { by: "a test", called: "gives_up_a_place_when_whoever_held_it_hangs_up" },
  },
  {
    fault: "a request dropped before it is answered keeps its place",
    files: ["resources/readings/handlers.rs"],
    from: "            .remove(&self.id);\n",
    to: "            .get(&self.id);\n",
    found: {
      by: "a test",
      called: "holds_no_place_for_a_request_that_was_dropped_before_it_was_answered",
    },
  },
  {
    fault: "the life of a connection never ends",
    files: [NOTES],
    from: "                if std::future::Future::poll(life.as_mut(), context).is_ready()\n                    || std::future::Future::poll(leaving.as_mut(), context).is_ready()\n",
    to: "                if std::future::Future::poll(leaving.as_mut(), context).is_ready()\n",
    found: { by: "a test", called: "closes_in_order_when_the_life_of_a_connection_is_over" },
  },
  {
    fault: "a HEAD opens a stream",
    files: ["resources/notes/routes.rs"],
    from: "    if method == Method::GET && handlers::asks_for_events(",
    to: "    if handlers::asks_for_events(",
    found: {
      by: "a test",
      called: "opens_nothing_for_a_head_or_for_a_client_that_takes_anything",
    },
  },
  {
    fault: "the gate's place is given up when whoever asked hangs up",
    files: ["app.rs"],
    from: "        tokio::spawn(async move {\n            let answer = statement.await;\n\n            drop(place);\n            answer\n        })\n        .await?\n",
    to: "        let answer = statement.await;\n\n        drop(place);\n        answer\n",
    found: { by: "a test", called: "keeps_four_statements_in_flight_whoever_hangs_up" },
  },
  {
    fault: "the first batch is left out of the answer",
    files: [NOTES],
    from: '        format!(": open\\n\\n{}", first.text),\n',
    to: '        ": open\\n\\n".to_string(),\n',
    found: { by: "a test", called: "sends_what_is_there_and_then_each_record_that_is_made" },
  },
  {
    fault: "a caller has as many connections as the list has",
    files: [NOTES],
    from: "                >= FOLLOW_EACH\n",
    to: "                >= FOLLOW_OPEN\n",
    found: { by: "a test", called: "refuses_the_seventh_of_a_caller_and_the_201st_of_a_list" },
  },
  {
    fault: "a parameter that says how long a page is, is passed over",
    files: [NOTES],
    from: '        ["sort", "offset", "limit"]\n',
    to: '        ["sort", "offset"]\n',
    found: { by: "a test", called: "refuses_what_a_list_refuses_in_the_lists_own_words" },
  },
  {
    fault: "a follower is sent what the list was not narrowed to",
    files: [NOTES],
    from: "            contains: self.contains.clone(),\n",
    to: "            contains: Default::default(),\n",
    found: { by: "a test", called: "follows_only_what_the_list_is_narrowed_to" },
  },
  {
    fault: "the process leaving ends no connection",
    files: [NOTES],
    from: "                if std::future::Future::poll(life.as_mut(), context).is_ready()\n                    || std::future::Future::poll(leaving.as_mut(), context).is_ready()\n",
    to: "                if std::future::Future::poll(life.as_mut(), context).is_ready()\n",
    found: { by: "a test", called: "closes_in_order_when_the_process_is_about_to_stop" },
  },
  {
    fault: "a place is counted past its life",
    files: [NOTES],
    from: "        let live = |lapses: f64| lapses > now;\n",
    to: "        let live = |_lapses: f64| true;\n",
    found: { by: "a test", called: "does_not_count_a_connection_past_its_life" },
  },
  // What was changed: a second statement, and so each of these a second time.
  {
    fault: "a turn does not ask again whether the caller may list, and there is a change",
    files: [DRAFTS],
    from: "        Ok(may_follow(caller).ok())\n",
    to: "        Ok(Some(Allowed(caller)))\n",
    found: { by: "a test", called: "tells_no_change_to_whoever_may_no_longer_be_told" },
  },
  {
    fault: "a turn does not ask again who the caller is, and there is a change",
    files: [DRAFTS],
    from: "        if whose_is(&caller) != self.whose {\n            return Ok(None);\n        }\n",
    to: "",
    found: { by: "a test", called: "tells_no_change_to_whoever_may_no_longer_be_told" },
  },
  {
    fault: "a turn tells a change on the word of who was calling before it looked",
    files: [DRAFTS],
    from: "        let caller = if seen.text.is_empty() {\n",
    to: "        let caller = if true {\n",
    found: {
      by: "a test",
      called: "tells_no_change_to_whoever_may_no_longer_by_the_time_it_has_come",
    },
  },
  {
    fault: "whoever follows is told of changes, asked for or not",
    files: [DRAFTS],
    from: "    let second = asked.map(|_| match placed {",
    to: '    let second = asked.or(Some("true")).map(|_| match placed {',
    found: { by: "a test", called: "tells_no_change_to_whoever_did_not_ask" },
  },
  {
    fault: "what was changed is not counted in what is put on record",
    files: [DRAFTS],
    from: "        fresh: turn.fresh,\n",
    to: "        fresh: 0,\n",
    found: { by: "a test", called: "tells_what_was_changed_once_and_puts_it_on_record" },
  },
  {
    // The second statement waits for a place at the gate, and a record the first one found
    // may be deleted, or taken from the caller, in that time.
    fault: "a new record is held back until what was changed has been asked for",
    files: [DRAFTS],
    from: "            Some(of) if first.is_none() || (reached.began.is_none() && !reached.owed) => of,\n",
    to: [
      "            Some(of) if first.is_some() && reached.began.is_none() && reached.rest.is_none() => {",
      "                let then = self.changed(reached, of).await?;",
      "",
      "                return Ok(match &first {",
      "                    None => then,",
      "                    Some(first) => FollowedTurn {",
      '                        text: format!("{}{}", first.text, then.text),',
      "                        fresh: first.fresh + then.fresh,",
      "                        state: then.state,",
      "                    },",
      "                });",
      "            }",
      "            Some(of) if first.is_none() => of,",
      "",
    ].join("\n"),
    found: { by: "a test", called: "has_sent_a_new_record_before_it_asks_for_what_was_changed" },
  },
  {
    fault: "the changes are asked for without what the list is narrowed to",
    files: [DRAFTS],
    from: "            after: of.from.clone(),\n            filter: self.filter.clone(),\n",
    to: "            after: of.from.clone(),\n            filter: Default::default(),\n",
    found: { by: "a test", called: "tells_only_the_changes_of_what_the_list_is_narrowed_to" },
  },
  {
    fault: "a change is never told",
    files: [GAUGES],
    from: "            stamp_of(&record.updated_at) != made\n",
    to: "            false && stamp_of(&record.updated_at) != made\n",
    found: {
      by: "a story of changes",
      called: "tells of a record that was changed, once, as it is by then",
      says: /1 is known as 0 and is 3/,
    },
  },
  {
    fault: "what was told as new is not noted as told",
    files: [GAUGES],
    from: "                    && *stamp >= done\n",
    to: "                    && false\n",
    found: {
      by: "a story of changes",
      called: "tells as new, and not again, what was changed just before the list was opened",
      says: /twice/,
    },
  },
];

/** The followed project as a crate of its own, with the tests and the stories program that ask it. */
const copied = async (): Promise<ScratchCrate> => {
  const crate = await scratchCrate("faults");
  // The crate is called something else, and so is what its tests name it by.
  const renamed = (path: string): string =>
    readFileSync(here(path), "utf8").replaceAll("golden_rust::", "golden_rust_faults::");

  await cp(here("../followed/src/followed"), join(crate.root, "src/followed"), { recursive: true });
  await crate.write([
    {
      path: "src/lib.rs",
      content: "pub mod followed {\n    pub mod app;\n    pub mod resources;\n}\n",
    },
    { path: "tests/following.rs", content: renamed("../tests/following.rs") },
    // Under a name of its own: built into the golden project's target directory,
    // it would otherwise be written over the stories program the stories above
    // are told to.
    { path: "src/bin/stories_faulty.rs", content: renamed("../src/bin/stories.rs") },
  ]);

  return crate;
};

/** What cargo's tests said of each test by name: whether it failed. */
const failed = (output: string, test: string): boolean =>
  new RegExp(`^test ${test} \\.\\.\\. FAILED$`, "m").test(output);

describe("a fault planted in the generated Rust", () => {
  const scratch = {} as { crate: ScratchCrate };
  const FAULTY = join(
    here("../target/debug"),
    `stories_faulty${process.platform === "win32" ? ".exe" : ""}`,
  );
  /** The stories program of the crate as it is by now, started. */
  const built = async (): Promise<Program> => {
    const ran = await scratch.crate.cargo(["build", "--offline", "--bin", "stories_faulty"]);

    expect(ran.code).toBe(0);

    return storiesProgram(FAULTY);
  };

  beforeAll(async () => {
    scratch.crate = await copied();
  }, SLOW);

  it(
    "is not there to begin with: the copy passes every test",
    async () => {
      const ran = await scratch.crate.cargo(["test", "--offline", "--test", "following"]);

      expect(ran.output).toMatch(/test result: ok\. \d+ passed; 0 failed/);
      expect(ran.code).toBe(0);
    },
    SLOW,
  );

  it.each(FAULTS)(
    "is found: $fault",
    async ({ files, from, to, found }) => {
      const paths = files.map((file) => join(scratch.crate.root, "src/followed", file));
      const texts = paths.map((path) => readFileSync(path, "utf8"));

      // Once in each file, or the fault is not the one that was meant.
      expect(texts.map((text) => text.split(from).length - 1)).toEqual(texts.map(() => 1));
      paths.forEach((path, at) =>
        writeFileSync(
          path,
          (texts[at] ?? "").replace(from, () => to),
        ),
      );

      try {
        switch (found.by) {
          case "the compiler": {
            const ran = await scratch.crate.cargo(["check", "--offline", "--lib"]);

            expect(ran.code).not.toBe(0);
            expect(ran.output).toContain(found.saying);
            break;
          }
          case "a test": {
            const ran = await scratch.crate.cargo([
              "test",
              "--offline",
              "--test",
              "following",
              found.called,
            ]);

            expect(failed(ran.output, found.called)).toBe(true);
            break;
          }
          case "a story of changes": {
            const faulty = await built();
            const { story } = NAMED_CHANGES.find(({ name }) => name === found.called) ?? {
              story: undefined,
            };

            if (story === undefined) throw new Error(`No story is called "${found.called}".`);

            try {
              expect(
                wrongIn(story, await toldChanges(faulty.createChanged, story)).join("\n"),
              ).toMatch(found.says);
            } finally {
              faulty.stop();
            }

            expect(wrongIn(story, await toldChanges(made.rust.createChanged, story))).toEqual([]);
            break;
          }
          case "a story": {
            const faulty = await built();

            try {
              expect(await breaks(faulty.create, foundBy(found.called))).toBe(true);
            } finally {
              faulty.stop();
            }

            // And not by the story being one that nothing keeps: the handlers as
            // generated keep it.
            expect(await breaks(made.rust.create, foundBy(found.called))).toBe(false);
            break;
          }
        }
      } finally {
        paths.forEach((path, at) => writeFileSync(path, texts[at] ?? ""));
      }
    },
    SLOW,
  );
});
