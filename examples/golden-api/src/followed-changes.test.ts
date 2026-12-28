import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createApp,
  memoryRepositories,
  openApi,
  postgresRepositories,
} from "../followed/hono/src/app";
import type { AuditEntry, Caller, Repositories } from "../followed/hono/src/app";
import { createRemarkClient } from "../followed/hono/src/remarks";
import type { Remark, RemarkFollowEvent, SqlClient } from "../followed/hono/src/remarks";
import {
  createBulletinHandlers,
  createMemoryBulletinRepository,
  createPostgresBulletinRepository,
} from "../followed/open/src/bulletins";
import type { Given, Listed, Stream } from "./followed-app";
import {
  ADA,
  EVE,
  FRAMEWORKS,
  INFO,
  NOTHING,
  as,
  followed as opened,
  people,
  placesIn,
  post,
  quiet,
  streamed,
  time,
} from "./followed-app";
import type { Ask } from "./serving";

// A list that is followed by somebody who asked to be told of changes as well
// (`changes`). Three lists whose records say when they were last changed, one for each
// way a record is kept from somebody: a remark is given to whoever is in the thread it
// points at, a memo to whoever made it, and a circular to whoever it lists. The first two
// keep to their turn. The circulars asked for the wake.
//
// What a stream of new records could get wrong it could get wrong a second time here,
// since a change is found by a statement of its own: asked for somebody who may no
// longer, sent on the word of an old answer, or left off the record. So those cases are
// held again, of the second statement.
//
// Which changes are found, by which turn, and that none is told twice, is held for any
// order of writes in `laws/changes.test.ts`.

type Event = Readonly<{ event: string; place?: string; data: Readonly<Record<string, unknown>> }>;

const eventsIn = (text: string | undefined): readonly Event[] =>
  (text ?? "")
    .split("\n\n")
    .filter((part) => part !== "" && !part.startsWith(":"))
    .map((part) => {
      const [, place] = /^id: (.*)$/m.exec(part) ?? [];

      return {
        event: /^event: (.*)$/m.exec(part)?.[1] ?? "record",
        ...(place === undefined ? {} : { place }),
        data: JSON.parse(/^data: (.*)$/m.exec(part)?.[1] ?? "null") as Event["data"],
      };
    });

/** What some text tells, as the kind of each event and what its record says. */
const toldIn = (text: string | undefined): readonly string[] =>
  eventsIn(text).map(({ event, data }) =>
    event === "current" ? event : `${event} ${String(data["body"] ?? data["text"])}`,
  );

/**
 * Lets the clock move on, which is the test's: what stamps a record in memory reads it.
 * A record that is changed in the millisecond it was made in holds two stamps that say
 * the same, and is told as it is, and not as changed.
 */
const passes = (milliseconds: number): void => {
  vi.setSystemTime(Date.now() + milliseconds);
};
/** Longer than a write may take, so that what is there by now is settled once a newer record is. */
const LONG = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const write = async (
  ask: Ask,
  caller: string,
  path: string,
  body: unknown,
  method: "PATCH" | "PUT" = "PATCH",
): Promise<void> => {
  passes(5);

  const answer = await ask(path, {
    method,
    headers: { "content-type": "application/json", ...as(caller) },
    body: JSON.stringify(body),
  });

  expect(answer.status).toBe(200);
};

/** The three lists, with what makes a record of each somebody's. */
const RULES = [
  { rule: "the record it points at", list: "/remarks", says: "body" },
  { rule: "whose it is", list: "/memos", says: "text" },
  { rule: "who is listed on it", list: "/circulars", says: "text" },
] as const satisfies readonly Readonly<{ rule: string; list: Listed; says: string }>[];

/**
 * What one read gives, as the batches it was sent in. A framework that writes to a socket
 * reads on ahead of whoever asks, so two batches sent one after the other can come in one
 * read: what is new, what was changed, and a turn's word that there is nothing.
 */
const batchesIn = (text: string): readonly string[] =>
  text.split(/(?<=\n\n)/).reduce<readonly string[]>((batches, part) => {
    const last = batches[batches.length - 1];
    const isChange = (one: string): boolean => one.startsWith("event: changed\n");

    return last === undefined ||
      last === NOTHING ||
      part === NOTHING ||
      isChange(last) !== isChange(part)
      ? [...batches, part]
      : [...batches.slice(0, -1), last + part];
  }, []);

/** Reads on until an event has all come: a large batch crosses a socket in pieces. */
const wholeOf = async (stream: Stream, before = ""): Promise<string | undefined> => {
  const piece = await stream.next();

  return piece === undefined || piece.endsWith("\n\n")
    ? piece && before + piece
    : wholeOf(stream, before + piece);
};

/** Opens a stream as the other tests do, and reads it a batch at a time. */
const followed = async (...asking: Parameters<typeof opened>): Promise<Stream> => {
  const stream = await opened(...asking);
  const held: { batches: readonly string[] } = { batches: [] };

  return {
    ...stream,
    next: async () => {
      const text = held.batches.length === 0 ? await wholeOf(stream) : undefined;
      const [next, ...rest] = text === undefined ? held.batches : batchesIn(text);

      held.batches = rest;

      return next;
    },
  };
};

/**
 * The next batch, and the reading of what was changed that follows it at once and finds
 * nothing. A batch with something new in it does not wait for that reading, which is why
 * the two come one after the other and not together.
 */
const alone = async (
  stream: Readonly<{ next: () => Promise<string | undefined> }>,
): Promise<string | undefined> => {
  const text = await stream.next();

  expect(await stream.next()).toBe(NOTHING);

  return text;
};

const FOUND = "found a new record";
const ASKED = "asked for changes";

/**
 * The same repositories, with a record taken from its caller at the worst moment: once a
 * statement has found it as new, and just before what was changed is asked for. Both are
 * written down as they come. A batch that waited for the second statement would be sent
 * after it, to somebody who is given the record no longer.
 */
const takenBetween = (
  repositories: Repositories,
  log: string[],
  take: () => Promise<void>,
): Repositories => {
  const { remarks, memos, circulars } = repositories;
  const found = <T>(records: readonly T[]): readonly T[] => {
    if (records.length > 0 && !log.includes(FOUND)) log.push(FOUND);

    return records;
  };
  const asked = async (): Promise<void> => {
    if (!log.includes(FOUND) || log.includes(ASKED)) return;

    log.push(ASKED);
    await take();
  };

  return {
    ...repositories,
    remarks: {
      ...remarks,
      follow: async (...query) => found(await remarks.follow(...query)),
      changed: async (...query) => asked().then(() => remarks.changed(...query)),
    },
    memos: {
      ...memos,
      follow: async (...query) => found(await memos.follow(...query)),
      changed: async (...query) => asked().then(() => memos.changed(...query)),
    },
    circulars: {
      ...circulars,
      follow: async (...query) => found(await circulars.follow(...query)),
      changed: async (...query) => asked().then(() => circulars.changed(...query)),
    },
  };
};

/** Reads on until the log has all of these, and writes down what is sent as it comes. */
const readUntil = async (
  stream: Readonly<{ next: () => Promise<string | undefined> }>,
  log: string[],
  all: readonly string[],
): Promise<readonly string[]> => {
  if (all.every((one) => log.includes(one))) return log;

  const text = await stream.next();

  log.push(...(text === undefined ? all : toldIn(text)).map((told) => `sent ${told}`));

  return text === undefined ? log : readUntil(stream, log, all);
};

/** What there is to read of a record that is taken from its caller once it was found. */
const IN_ORDER = ["sent current", FOUND, "kept 1", "sent record New", ASKED];

/**
 * The log without what was sent, where that is read from a socket: when it comes out of
 * one says nothing of when it went in. A batch is put on record just before it is sent, so
 * there that entry says when.
 */
const inPlace = (log: readonly string[], onSocket: boolean): readonly string[] =>
  onSocket ? log.filter((one) => !one.startsWith("sent")) : log;

/** An audit that writes down how many records each batch had, where it had any. */
const keptIn =
  (log: string[]) =>
  ({ operation, returned = 0 }: AuditEntry): void => {
    if (operation === "list" && returned > 0) log.push(`kept ${returned}`);
  };

describe.each(FRAMEWORKS)("a list followed with its changes, $name", ({ name, memory, serve }) => {
  const onSocket = name !== "on Hono";
  const started = async (
    given: Partial<Given & { repositories: Repositories; now: () => number }> = {},
  ) => {
    const { now = Date.now, repositories = memory(), ...rest } = given;
    const times = time(now);
    const { known, identify } = people();
    const asked = {
      follow: vi.fn(repositories.remarks.follow),
      changed: vi.fn(repositories.remarks.changed),
      circulars: vi.fn(repositories.circulars.changed),
      newCirculars: vi.fn(repositories.circulars.follow),
    };
    const ask = await serve(
      {
        ...repositories,
        remarks: { ...repositories.remarks, follow: asked.follow, changed: asked.changed },
        circulars: {
          ...repositories.circulars,
          follow: asked.newCirculars,
          changed: asked.circulars,
        },
      },
      { ...rest, following: { ...times.following, ...rest.following } },
      identify,
    );
    const threadOf = (caller: string) =>
      post(ask, caller, "/threads", { subject: "Night shift", members: [caller] });
    const threads: Readonly<Record<string, string>> = {
      ada: await threadOf("ada"),
      eve: await threadOf("eve"),
    };
    /** Makes a record that is this caller's and nobody else's, in any of the three lists. */
    const make = (caller: string, text: string, list: Listed = "/remarks"): Promise<string> =>
      post(
        ask,
        caller,
        list,
        list === "/remarks"
          ? { threadId: threads[caller], body: text }
          : list === "/memos"
            ? { text }
            : { text, readers: [caller] },
      );

    return { ...times, ask, known, asked, make };
  };

  it("is sent as the same bytes: a change under a name of its own, and the place it goes on from", async () => {
    const AT = Date.UTC(2026, 4, 1, 12);
    const THREAD = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";
    const ID = "00000000-0000-4000-8000-000000000001";
    const remark = (body: string, changedAt: number): Remark => ({
      id: ID,
      threadId: THREAD,
      body,
      author: "ada",
      createdAt: new Date(AT - 90_000).toISOString(),
      updatedAt: new Date(changedAt).toISOString(),
    });
    const held = { now: remark("Said", AT - 90_000) };
    const repositories = memory();
    const { ask, turn } = await started({
      now: () => AT,
      repositories: {
        ...repositories,
        remarks: {
          ...repositories.remarks,
          follow: async () => [held.now],
          changed: async () => [held.now],
        },
      },
    });
    const stream = await followed(ask, "ada", "?changes=true", "/remarks");
    const first = (await alone(stream)) ?? "";

    held.now = remark("Said otherwise", AT - 5);
    turn();

    const second = (await stream.next()) ?? "";
    const [one = ""] = placesIn(first);
    const [two = ""] = placesIn(second);
    const json = (body: string, changed: string) =>
      `{"id":"${ID}","threadId":"${THREAD}","body":"${body}","author":"ada","createdAt":"2026-05-01T11:58:30.000Z","updatedAt":"${changed}"}`;

    expect(first).toBe(
      `: open\n\nid: ${one}\ndata: ${json("Said", "2026-05-01T11:58:30.000Z")}\n\nevent: current\ndata: {}\n\n`,
    );
    expect(second).toBe(
      `event: changed\nid: ${two}\ndata: ${json("Said otherwise", "2026-05-01T11:59:59.995Z")}\n\n`,
    );
    turn();
    expect(await stream.next()).toBe(NOTHING);
    // Two places, one in each order, with a dot between. Neither record is settled by the
    // clock there is here, so each place is half a minute after what is: the newest stamp
    // there was to read in that order, less a millisecond.
    expect(
      [one, two].map((place) =>
        place.split(".").map((part) => JSON.parse(Buffer.from(part, "hex").toString()) as unknown),
      ),
    ).toEqual([
      [
        [null, ID, "2026-05-01T11:58:29.999Z"],
        ["updatedAt", ID, "2026-05-01T11:58:29.999Z"],
      ],
      [
        [null, ID, "2026-05-01T11:58:29.999Z"],
        ["updatedAt", ID, "2026-05-01T11:59:59.994Z"],
      ],
    ]);
  });

  it("is told of a change, once, as the record is by then, and only where it asked", async () => {
    const { ask, make, turn } = await started();
    const id = await make("ada", "First");
    const asking = await followed(ask, "ada", "?changes=true", "/remarks");
    const plain = await followed(ask, "ada", "", "/remarks");

    expect(toldIn(await alone(asking))).toEqual(["record First", "current"]);
    expect(toldIn(await plain.next())).toEqual(["record First", "current"]);
    await write(ask, "ada", `/remarks/${id}`, { body: "Second" });
    await write(ask, "ada", `/remarks/${id}`, { body: "Third" });
    await make("ada", "Another");
    turn();
    turn();
    // Each in a batch of its own, one after the other in the one turn.
    expect(toldIn(await asking.next())).toEqual(["record Another"]);
    expect(toldIn(await asking.next())).toEqual(["changed Third"]);
    // Whoever did not ask is sent what they were sent before there was anything to ask.
    expect(toldIn(await plain.next())).toEqual(["record Another"]);
    turn();
    turn();
    expect(await asking.next()).toBe(NOTHING);
    expect(await plain.next()).toBe(NOTHING);
  });

  it("tells a record that was made and changed between two turns once, as new", async () => {
    const { ask, make, turn } = await started();
    const stream = await followed(ask, "ada", "?changes=true", "/remarks");

    await alone(stream);

    const id = await make("ada", "Made");

    await write(ask, "ada", `/remarks/${id}`, { body: "And changed" });
    turn();
    expect(toldIn(await alone(stream))).toEqual(["record And changed"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
  });

  // The part a mistake would hurt most. A change is a second statement, so the rule has
  // to be in it as well, for each kind of rule there is. The hidden record is one made
  // long ago: of one made just now the first statement says whether it is hers, and the
  // second would be left to it, whatever that one answered.
  it.each(RULES)(
    "tells a caller nothing of a change to a record that is not theirs, by $rule",
    async ({ list, says }) => {
      const { ask, make, turn, wake } = await started();
      const eves = await make("eve", "Hidden", list);
      const hers = await make("ada", "Hers", list);

      passes(LONG);
      await make("ada", "Just now", list);

      const stream = await followed(ask, "ada", "?changes=true", list);
      const theirs = await followed(ask, "eve", "?changes=true", list);

      expect(toldIn(await alone(stream))).toEqual(["record Hers", "record Just now", "current"]);
      expect(toldIn(await alone(theirs))).toEqual(["record Hidden", "current"]);
      await write(ask, "eve", `${list}/${eves}`, { [says]: "Hidden, and changed" });
      wake();
      turn();
      turn();
      // Not a byte more or less than a turn in which nothing happened at all.
      expect(await stream.next()).toBe(NOTHING);
      // And there was something to hide: the one it is for was told.
      expect(toldIn(await theirs.next())).toEqual(["changed Hidden, and changed"]);
      await write(ask, "ada", `${list}/${hers}`, { [says]: "Hers, and changed" });
      wake();
      turn();
      turn();
      expect(toldIn(await stream.next())).toEqual(["changed Hers, and changed"]);
    },
  );

  // As a change where it was made long ago. One that was made a moment ago is among what
  // the first statement reads again, and so comes as new. Either is a record she does not
  // hold, which is why a reader keeps them by key.
  it.each([
    { made: "long ago", ago: LONG, comes: "changed For more" },
    { made: "just now", ago: 0, comes: "record For more" },
  ])(
    "tells a record made $made that became the caller's, and nothing of one that stopped being",
    async ({ ago, comes }) => {
      const { ask, make, turn, wake } = await started();
      const id = await make("eve", "For more", "/circulars");

      passes(ago);
      await make("ada", "Hers", "/circulars");

      const stream = await followed(ask, "ada", "?changes=true", "/circulars");

      expect(toldIn(await alone(stream))).toEqual(["record Hers", "current"]);
      await write(ask, "eve", `/circulars/${id}`, { readers: ["ada", "eve"] });
      wake();
      expect(toldIn(await stream.next())).toEqual([comes]);
      if (comes.startsWith("record")) expect(await stream.next()).toBe(NOTHING);
      await write(ask, "eve", `/circulars/${id}`, { readers: ["eve"], text: "Not for her" });
      wake();
      turn();
      expect(await stream.next()).toBe(NOTHING);
    },
  );

  it("is asked for at its turn and at no other time, whatever is changed, where records are kept from some", async () => {
    const { ask, make, turn, wake, asked } = await started();
    const [hers, eves] = [await make("ada", "Hers"), await make("eve", "Hidden")];
    const stream = await followed(ask, "ada", "?changes=true", "/remarks");

    await alone(stream);

    const next = stream.next();

    await write(ask, "eve", `/remarks/${eves}`, { body: "Otherwise" });
    await write(ask, "ada", `/remarks/${hers}`, { body: "Mine" });
    wake();
    await ask("/health");
    await ask("/health");
    expect([asked.follow, asked.changed].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
    turn();
    expect(toldIn(await next)).toEqual(["changed Mine"]);
    // Two statements a turn, and no more.
    expect([asked.follow, asked.changed].map(({ mock }) => mock.calls.length)).toEqual([2, 2]);
  });

  it.each(["PATCH", "PUT"] as const)(
    "is told of a %s before its next turn where its list asked for the wake, and only whoever asked looks",
    async (method) => {
      const { ask, make, turn, wake, asked } = await started();
      const id = await make("ada", "First", "/circulars");
      const plain = await followed(ask, "ada", "", "/circulars");

      await plain.next();

      const quiet = plain.next();

      await write(ask, "ada", `/circulars/${id}`, { text: "Second", readers: ["ada"] }, method);
      wake();
      // Time for a look to be made. Asked before the turn, whose own look one that was
      // begun early would be taken for.
      await ask("/health");
      await ask("/health");
      expect(asked.newCirculars).toHaveBeenCalledTimes(1);
      turn();
      expect(await quiet).toBe(NOTHING);
      // Nobody who follows asked for changes, so nobody looked: the first statement, and
      // the turn's.
      expect(asked.newCirculars).toHaveBeenCalledTimes(2);
      expect(asked.circulars).not.toHaveBeenCalled();

      const stream = await followed(ask, "ada", "?changes=true", "/circulars");

      await alone(stream);

      const next = stream.next();

      await write(ask, "ada", `/circulars/${id}`, { text: "Third", readers: ["ada"] }, method);
      wake();
      expect(toldIn(await next)).toEqual(["changed Third"]);
    },
  );

  const NO_LONGER = [
    { what: "whose token has expired", then: { kind: "anonymous" } },
    { what: "who has lost the role", then: { ...ADA, roles: [] } },
    { what: "who has become somebody else", then: EVE },
  ] satisfies readonly Readonly<{ what: string; then: Caller }>[];

  it.each(NO_LONGER)("closes on a caller $what, and asks for no change", async ({ then }) => {
    const { ask, make, known, asked, turn } = await started();
    const id = await make("ada", "Hers");
    const stream = await followed(ask, "ada", "?changes=true", "/remarks");

    await alone(stream);
    await write(ask, "ada", `/remarks/${id}`, { body: "Changed" });
    known.set("ada", then);
    turn();
    expect(await stream.next()).toBeUndefined();
    expect(asked.changed).toHaveBeenCalledTimes(1);
  });

  it.each(NO_LONGER)(
    "sends no change it found to a caller $what by the time it has come, and puts none on record",
    async ({ then }) => {
      const entries: AuditEntry[] = [];
      const repositories = memory();
      const asking = { then: (): void => undefined };
      const { ask, make, known, asked, turn } = await started({
        audit: (entry) => {
          if (entry.operation === "list") entries.push(entry);
        },
        repositories: {
          ...repositories,
          remarks: {
            ...repositories.remarks,
            // The caller changes while the second statement of a turn is under way.
            changed: async (...query: Parameters<Repositories["remarks"]["changed"]>) => {
              asking.then();

              return repositories.remarks.changed(...query);
            },
          },
        },
      });
      const id = await make("ada", "Hers");
      const stream = await followed(ask, "ada", "?changes=true", "/remarks");

      await alone(stream);
      await write(ask, "ada", `/remarks/${id}`, { body: "Found, and not sent" });
      asking.then = () => void known.set("ada", then);
      turn();
      expect(await stream.next()).toBeUndefined();
      expect(asked.changed).toHaveBeenCalledTimes(2);
      expect(entries.map(({ returned }) => returned)).toEqual([1]);
    },
  );

  // The first statement's records are not kept waiting for the second. Whoever calls is
  // asked again before a batch is sent, and whose each record is by then is not: so a
  // record read and then held back while the gate is busy could be sent to somebody it was
  // taken from. A memo's owner cannot be changed by a request, so in memory it is deleted.
  // In the database, below, its owner is.
  it.each([
    {
      ...RULES[0],
      when: "at a turn",
      taken: { by: "eve", method: "PATCH", body: { members: ["eve"] } },
    },
    { ...RULES[1], when: "at a turn", taken: { by: "ada", method: "DELETE" } },
    {
      ...RULES[2],
      when: "at a turn",
      taken: { by: "eve", method: "PATCH", body: { readers: ["eve"] } },
    },
    {
      ...RULES[2],
      when: "on a wake",
      taken: { by: "eve", method: "PATCH", body: { readers: ["eve"] } },
    },
  ])(
    "has sent a new record before it asks for a change, $when, where it is taken from the caller by $rule",
    async ({ list, when, taken }) => {
      const log: string[] = [];
      const taking = { path: "" };
      const { ask, turn, wake } = await started({
        audit: keptIn(log),
        repositories: takenBetween(memory(), log, async () => {
          const { by, method, body } = { body: undefined, ...taken };
          const answer = await ask(taking.path, {
            method,
            headers: { "content-type": "application/json", ...as(by) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });

          expect(answer.ok).toBe(true);
        }),
      });
      const members = ["ada", "eve"];
      const threadId = await post(ask, "ada", "/threads", { subject: "Both", members });
      const stream = await followed(ask, "ada", "?changes=true", list);

      await readUntil(stream, log, ["sent current"]);

      const id = await post(
        ask,
        "ada",
        list,
        {
          "/remarks": { threadId, body: "New" },
          "/memos": { text: "New" },
          "/circulars": { text: "New", readers: members },
        }[list],
      );

      taking.path = list === "/remarks" ? `/threads/${threadId}` : `${list}/${id}`;
      if (when === "at a turn") turn();
      else wake();

      const told = await readUntil(stream, log, IN_ORDER);

      expect(inPlace(told, onSocket)).toEqual(inPlace(IN_ORDER, onSocket));
      turn();
      expect(await stream.next()).toBe(NOTHING);
    },
  );

  // Told of between the two statements of a turn: after what is new was read, and before
  // what was changed is. The second does not look for it, so it is still to be looked for.
  it("looks for a record that was made while a batch was on its way, without waiting for its turn", async () => {
    const making = { next: async (): Promise<void> => undefined };
    const { ask, make, wake } = await started({
      audit: async ({ operation, returned = 0 }) => {
        if (operation === "list" && returned > 0) await making.next();
      },
    });
    const stream = await followed(ask, "ada", "?changes=true", "/circulars");

    await alone(stream);
    making.next = async () => {
      making.next = async () => undefined;
      await make("ada", "Made meanwhile", "/circulars");
    };
    await make("ada", "New", "/circulars");
    wake();
    expect(toldIn(await alone(stream))).toEqual(["record New"]);
    wake();
    expect(toldIn(await alone(stream))).toEqual(["record Made meanwhile"]);
  });

  // The one time a reading that is owed is waited for: neither order is read while the
  // connection rests, and to go straight on would be to go round without end.
  it("waits for its turn where a reading is owed and the connection has to rest", async () => {
    const repositories = memory();
    // One more than a page, which is the least a connection may remember.
    const many = Array.from({ length: 201 }, () => ({ text: "One of many", readers: ["ada"] }));

    await repositories.circulars.createAll(many);

    const { ask, turn, asked } = await started({ repositories, following: { room: () => 0 } });
    const stream = await followed(ask, "ada", "?changes=true", "/circulars");
    const log: string[] = [];

    await readUntil(stream, log, ["sent current"]);
    expect(log).toHaveLength(202);

    const next = stream.next();

    await ask("/health");
    await ask("/health");
    expect(await Promise.race([next, Promise.resolve("It waits")])).toBe("It waits");
    turn();
    expect(await next).toBe(NOTHING);
    expect(asked.circulars).not.toHaveBeenCalled();
    passes(36_000);
    turn();
    expect(await stream.next()).toBe(NOTHING);
    expect(asked.circulars).toHaveBeenCalled();
  });

  // One number for the two orders. A second store beside the one that is counted would let
  // a burst of changes take a process past what it has memory for.
  it("counts what it remembers of changes in the same room as of new records, and gives it back", async () => {
    const said: (readonly [number, number])[] = [];
    const held = { now: 0 };
    const room = (was: number, is: number): number => {
      said.push([was, is]);
      held.now = held.now - was + is;

      return 10_000;
    };
    const { ask, make, turn } = await started({ following: { room } });
    const old = [await make("ada", "One"), await make("ada", "Two")];

    passes(LONG);

    // New ones, so near the clock that each has to be remembered.
    await Promise.all(["Three", "Four", "Five"].map((text) => make("ada", text)));

    const stream = await followed(ask, "ada", "?changes=true", "/remarks");

    await alone(stream);

    const before = held.now;

    expect(before).toBeGreaterThanOrEqual(3);

    await Promise.all(old.map((id) => write(ask, "ada", `/remarks/${id}`, { body: "Changed" })));

    turn();
    expect(toldIn(await stream.next())).toEqual(["changed Changed", "changed Changed"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
    // Two more than there were, for the two that were told as changed.
    expect(held.now).toBe(before + 2);
    // Each time from the number that was said the time before, so that nothing is lost.
    expect(said.map(([was]) => was)).toEqual([0, ...said.slice(0, -1).map(([, is]) => is)]);
    await stream.hangUp();
    await ask("/health");
    expect(held.now).toBe(0);
  });

  it("puts what is new and what was changed on record as two entries, each before its own is sent", async () => {
    const log: string[] = [];
    const refusing = { now: false };
    const { ask, make, turn } = await started({
      audit: (entry) => {
        if (entry.operation === "list" && refusing.now) throw new Error("The record is full");

        keptIn(log)(entry);
      },
    });
    const id = await make("ada", "Hers");

    passes(5);

    const other = await make("ada", "Hers too");
    const stream = await followed(ask, "ada", "?changes=true", "/remarks");

    await readUntil(stream, log, ["sent current"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
    await write(ask, "ada", `/remarks/${id}`, { body: "Changed" });
    await write(ask, "ada", `/remarks/${other}`, { body: "Changed too" });
    await make("ada", "New");
    turn();
    await readUntil(stream, log, ["sent changed Changed too"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);

    const told = [
      "kept 2",
      "sent record Hers",
      "sent record Hers too",
      "sent current",
      "kept 1",
      "sent record New",
      "kept 2",
      "sent changed Changed",
      "sent changed Changed too",
    ];

    expect(inPlace(log, onSocket)).toEqual(inPlace(told, onSocket));
    expect(log.filter((one) => one.startsWith("sent"))).toEqual(
      told.filter((one) => one.startsWith("sent")),
    );

    // One that cannot be put on record is not sent.
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);

    refusing.now = true;
    await write(ask, "ada", `/remarks/${id}`, { body: "Off the record" });
    turn();
    expect(toldIn(await stream.next().catch(() => "event: cut\ndata: {}\n\n"))).toEqual([
      "cut undefined",
    ]);
    said.mockRestore();
  });

  it("goes on from the place an event gave, with what was changed while nobody was connected", async () => {
    const { ask, make, turn } = await started();
    const [one, two] = [await make("ada", "One"), await make("ada", "Two")];
    const stream = await followed(ask, "ada", "?changes=true", "/remarks");

    await alone(stream);
    await write(ask, "ada", `/remarks/${one}`, { body: "One, changed" });
    turn();

    const [place = ""] = placesIn(await stream.next());

    await stream.hangUp();
    await write(ask, "ada", `/remarks/${two}`, { body: "Two, changed" });

    const again = await followed(ask, "ada", `?changes=true&after=${place}`, "/remarks");
    const told = eventsIn(await again.next());

    // Some of it again, and each as it is: what was missed is among it.
    expect(new Map(told.map(({ data }) => [data["id"], data["body"]]))).toEqual(
      new Map([
        [one, "One, changed"],
        [two, "Two, changed"],
        [undefined, undefined],
      ]),
    );
    // And the same place is one to go on from without asking for changes.
    expect((await followed(ask, "ada", `?after=${place}`, "/remarks")).status).toBe(200);
  });

  it("begins at a moment, for whoever has the list already", async () => {
    const { ask, make, turn } = await started();
    const [one, two] = [await make("ada", "One"), await make("ada", "Two")];

    await write(ask, "ada", `/remarks/${one}`, { body: "One, changed" });
    passes(5);

    const since = new Date().toISOString();
    const stream = await followed(ask, "ada", `?changes=${since}`, "/remarks");

    expect(toldIn(await alone(stream))).toEqual(["current"]);
    await write(ask, "ada", `/remarks/${two}`, { body: "Two, changed" });
    turn();
    expect(toldIn(await stream.next())).toEqual(["changed Two, changed"]);
  });

  it("refuses what is no way to ask for changes, and any of it of a page or of a list that tells none", async () => {
    const { ask, make } = await started();

    await make("ada", "One");

    const stream = await followed(ask, "ada", "?changes=true", "/remarks");
    const [place = ""] = placesIn(await stream.next());
    const refused = async (path: string, accept: string): Promise<unknown> => {
      const answer = await ask(path, { headers: { accept, ...as("ada") } });

      expect(answer.status).toBe(422);

      return ((await answer.json()) as Readonly<{ issues: unknown }>).issues;
    };
    const EVENTS = "text/event-stream";
    const UNREADABLE =
      'Must be "true", or a date and time in UTC to begin at, as 2030-01-21T09:30:00Z';

    expect(await refused("/remarks?changes=yes", EVENTS)).toEqual([
      { path: "changes", message: UNREADABLE },
    ]);
    expect(await refused("/remarks?changes=", EVENTS)).toEqual([
      { path: "changes", message: UNREADABLE },
    ]);
    expect(await refused("/remarks?changes=true&changes=true", EVENTS)).toEqual([
      { path: "changes", message: "Given more than once" },
    ]);
    expect(
      await refused(`/remarks?changes=2030-01-21T09:30:00Z&after=${place}`, EVENTS),
    ).toMatchObject([{ path: "changes" }]);
    const [made = "", changed = ""] = place.split(".");

    expect(await refused(`/remarks?changes=true&after=${changed}.${made}`, EVENTS)).toMatchObject([
      { path: "after" },
    ]);
    expect(await refused(`/remarks?changes=true&after=${made}.`, EVENTS)).toMatchObject([
      { path: "after" },
    ]);
    // Of a page, and of a list whose records do not say when they were changed.
    expect(await refused("/remarks?changes=true", "application/json")).toMatchObject([
      { path: "changes" },
    ]);
    expect(await refused(`/remarks?after=${place}`, "application/json")).toMatchObject([
      { path: "after" },
    ]);
    expect(await refused("/messages?changes=true", EVENTS)).toMatchObject([{ path: "changes" }]);
  });
});

const THREADS = {
  hers: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b",
  eves: "0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e",
} as const;
const TABLES = new URL("../followed/hono/migrations/0001_create_tables.sql", import.meta.url);

const overDatabase = (
  client: SqlClient,
  around: (repositories: Repositories) => Repositories = (repositories) => repositories,
  audit: Given["audit"] = quiet,
) => {
  const { turn, following } = time();
  const app = createApp(
    around(postgresRepositories(client)),
    INFO,
    people().identify,
    audit,
    following,
  );

  return { ask: (async (path, init) => app.request(path, init)) satisfies Ask, turn };
};

describe("a list followed with its changes, in Postgres", () => {
  const database = new PGlite();

  beforeAll(async () => {
    await database.exec(await readFile(TABLES, "utf8"));
    await database.exec(
      await readFile(new URL("../followed/open/src/bulletins/table.sql", import.meta.url), "utf8"),
    );
    await database.query(
      `insert into "threads" ("id", "subject", "members") values ($1, 'x', '{ada}'), ($2, 'y', '{eve}')`,
      [THREADS.hers, THREADS.eves],
    );
  });

  afterAll(() => database.close());

  // The rule in the statement a database is asked, and not only in memory.
  it.each(RULES)(
    "keeps a change from whoever the record is kept from, by $rule",
    async ({ list, says }) => {
      const { ask, turn } = overDatabase(database);
      const make = (caller: "ada" | "eve") =>
        post(ask, caller, list, {
          ...(list === "/remarks"
            ? { threadId: caller === "ada" ? THREADS.hers : THREADS.eves }
            : {}),
          ...(list === "/circulars" ? { readers: [caller] } : {}),
          [says]: `Of ${caller}`,
        });
      const [hers, eves] = [await make("ada"), await make("eve")];

      // Made long ago, both, and one of hers since: see the same case in memory.
      await database.query(
        `update "${list.slice(1)}" set "created_at" = now() - interval '1 hour', "updated_at" = now() - interval '1 hour'`,
      );
      await make("ada");

      const stream = await followed(ask, "ada", "?changes=true", list);

      expect(toldIn(await alone(stream))).toEqual(["record Of ada", "record Of ada", "current"]);
      await write(ask, "eve", `${list}/${eves}`, { [says]: "Hidden" });
      turn();
      expect(await stream.next()).toBe(NOTHING);
      await write(ask, "ada", `${list}/${hers}`, { [says]: "Shown" });
      turn();
      expect(toldIn(await stream.next())).toEqual(["changed Shown"]);
      turn();
      expect(await stream.next()).toBe(NOTHING);
    },
  );

  // As in memory, with each record taken from her by the column its rule reads.
  it.each([
    { ...RULES[0], taken: `update "threads" set "members" = '{eve}' where "id" = $1` },
    { ...RULES[1], taken: `update "memos" set "owner" = 'eve' where "id" = $1` },
    { ...RULES[2], taken: `update "circulars" set "readers" = '{eve}' where "id" = $1` },
  ])(
    "has sent a new record before it asks for a change, where it is taken from the caller by $rule",
    async ({ list, taken }) => {
      const log: string[] = [];
      const taking = { id: "" };
      const { ask, turn } = overDatabase(
        database,
        (repositories) =>
          takenBetween(repositories, log, async () => {
            expect((await database.query(taken, [taking.id])).affectedRows).toBe(1);
          }),
        keptIn(log),
      );
      const threadId = await post(ask, "ada", "/threads", { subject: "Hers", members: ["ada"] });
      // From this moment, since the other cases left records of hers behind.
      const since = `?changes=${new Date(Date.now() + 1).toISOString()}`;

      passes(5);

      const stream = await followed(ask, "ada", since, list);

      await readUntil(stream, log, ["sent current"]);

      const id = await post(
        ask,
        "ada",
        list,
        {
          "/remarks": { threadId, body: "New" },
          "/memos": { text: "New" },
          "/circulars": { text: "New", readers: ["ada"] },
        }[list],
      );

      taking.id = list === "/remarks" ? threadId : id;
      turn();

      expect(await readUntil(stream, log, IN_ORDER)).toEqual(IN_ORDER);
      turn();
      expect(await stream.next()).toBe(NOTHING);
    },
  );

  // Stamps held as a `Date`, a key that is a number, and nobody asked who they are.
  it.each([
    { where: "in memory", create: () => createMemoryBulletinRepository() },
    { where: "in the database", create: () => createPostgresBulletinRepository(database) },
  ])("tells a change of a list that keeps its stamps as a `Date`, $where", async ({ create }) => {
    const { turn, wake, following } = time();
    const handlers = createBulletinHandlers(create(), undefined, following);
    const opened = await handlers.follow("/?changes=true", { request: "a" });

    if (!("events" in opened)) throw new Error("Not followed");

    const stream = streamed(new Response(opened.events));

    expect(toldIn(await alone(stream))).toEqual(["current"]);
    expect(
      (await handlers.create(async () => ({ number: 7, text: "Closed" }), { request: "b" })).status,
    ).toBe(201);
    wake();
    expect(toldIn(await alone(stream))).toEqual(["record Closed"]);
    passes(5);
    expect(
      (await handlers.revise("7", async () => ({ text: "Open" }), undefined, { request: "c" }))
        .status,
    ).toBe(200);
    wake();
    expect(toldIn(await stream.next())).toEqual(["changed Open"]);
    // Replaced whole, which is written by another method where no rule is asked of it.
    passes(5);
    expect(
      (
        await handlers.update("7", async () => ({ number: 7, text: "Shut" }), undefined, {
          request: "d",
        })
      ).status,
    ).toBe(200);
    wake();
    expect(toldIn(await stream.next())).toEqual(["changed Shut"]);
    turn();
    expect(await stream.next()).toBe(NOTHING);
  });
});

const SERVER_URL = process.env["GOLDEN_DATABASE_URL"];
const SCHEMA = "golden_followed_changes";

// Two writes under way at once, as `followed.test.ts` has it for new records.
describe.skipIf(SERVER_URL === undefined || SERVER_URL === "")(
  "a list followed with its changes, in a Postgres server",
  () => {
    const pool = new Pool({
      ...(SERVER_URL === undefined ? {} : { connectionString: SERVER_URL }),
      options: `-c search_path=${SCHEMA}`,
    });

    beforeAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`);
      await pool.query(await readFile(TABLES, "utf8"));
      await pool.query(
        `insert into "threads" ("id", "subject", "members") values ($1, 'x', '{ada}')`,
        [THREADS.hers],
      );
    });

    afterAll(async () => {
      await pool.query(`drop schema if exists ${SCHEMA} cascade`);
      await pool.end();
    });

    it("tells a change whose write began before another's and ended after it", async () => {
      const { ask, turn } = overDatabase(pool);
      const make = (body: string) => post(ask, "ada", "/remarks", { threadId: THREADS.hers, body });
      const [one, two] = [await make("One"), await make("Two")];
      const slow = await pool.connect();
      const say = `update "remarks" set "body" = $2, "updated_at" = now() where "id" = $1`;
      const stream = await followed(ask, "ada", "?changes=true", "/remarks");

      await alone(stream);

      try {
        await slow.query("begin");
        await slow.query(say, [one, "Began first"]);
        await pool.query(say, [two, "Began second"]);
        turn();
        expect(toldIn(await stream.next())).toEqual(["changed Began second"]);
        await slow.query("commit");
      } finally {
        slow.release();
      }

      turn();
      expect(toldIn(await stream.next())).toEqual(["changed Began first"]);
      turn();
      expect(await stream.next()).toBe(NOTHING);
    });
  },
);

describe("the client of a list followed with its changes", () => {
  it("asks for changes only when it is told to, and hands each on with the place after it", async () => {
    const { turn, following, end } = time();
    const app = createApp(memoryRepositories(), INFO, people().identify, quiet, following);
    const asked: string[] = [];
    const client = createRemarkClient({
      url: "/remarks",
      headers: () => as("ada"),
      fetch: async (url, init) => {
        asked.push(url);

        return app.request(url, init);
      },
      // The silence it gives up after, which never comes here.
      wait: () => new Promise(() => undefined),
    });
    const ask: Ask = async (path, init) => app.request(path, init);
    const thread = await post(ask, "ada", "/threads", { subject: "x", members: ["ada"] });
    const id = await post(ask, "ada", "/remarks", { threadId: thread, body: "Said" });
    const events: RemarkFollowEvent[] = [];
    const reply = client.follow({ changes: true }, async (event) => {
      events.push(event);
      if (event.kind === "current") {
        await write(ask, "ada", `/remarks/${id}`, { body: "Said otherwise" });
        turn();
      }
      if (event.kind === "changed") end();
    });
    const ended = await reply;

    expect(
      events.map((event) =>
        event.kind === "current" ? event.kind : `${event.kind} ${event.record.body}`,
      ),
    ).toEqual(["record Said", "current", "changed Said otherwise"]);

    const last = events[2];

    // Where to go on from is after the change, and is what the routes take.
    expect(ended).toEqual({
      kind: "ended",
      after: last?.kind === "changed" ? last.after : "",
    });
    expect(asked[0]).toBe("/remarks?changes=true");
  });

  it("is described where the list is, and in no list that tells no changes", () => {
    const { paths } = JSON.parse(JSON.stringify(openApi(INFO))) as Readonly<{
      paths: Readonly<
        Record<string, Readonly<{ get: Readonly<{ parameters: readonly { name: string }[] }> }>>
      >;
    }>;
    const asks = (path: string): boolean =>
      paths[path]?.get.parameters.some(({ name }) => name === "changes") ?? false;

    expect(["/remarks", "/memos", "/circulars", "/messages", "/threads"].map(asks)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(JSON.stringify(paths["/remarks"]?.get)).toContain("`changed`");
  });
});
