import { EventEmitter } from "node:events";
import { createServer as createHttpServer, request } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { connect, createServer } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as pause } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Audit, AuditEntry, Identify, ResourceExample, Repositories } from "../src/app";
// The module as a whole too, for the one thing it publishes only where a
// schema says it: see `stating`.
import * as published from "../src/app";
import {
  authentication,
  callerPath,
  createApp,
  examples,
  grants,
  linked,
  listable,
  memoryRepositories,
  openApiPath,
  postgresRepositories,
  records,
  resources,
  roles,
  textAsJson,
} from "../src/app";
import type { Database, MigrationText, Session } from "../src/database";
import {
  AUDIT_ASKED,
  AUDIT_MADE,
  AUDIT_NOT_LOADED,
  AUDIT_REFUSED,
  CONNECTION_LOST,
  EMPTY_DATABASE_URL,
  MAKE_AUDIT,
  LOCK_MIGRATIONS,
  LOCK_NOT_LET_GO,
  LONGEST_PASSWORD,
  PASSWORD_FOR_NO_DATABASE,
  PASSWORD_FROM_FILE,
  PASSWORD_GIVEN_TWICE,
  SESSION_ENDED,
  STATEMENT_STOPPED,
  TRY_LOCK_MIGRATIONS,
  UNLOCK_MIGRATIONS,
  WAIT_FOR_MIGRATIONS,
  WAITING_TO_MIGRATE,
  applyingNotice,
  auditExtension,
  auditNotice,
  closedWithin,
  databasePasswordFrom,
  databaseUrlIsEmpty,
  destroyingAmong,
  destroyingNotice,
  inALine,
  migrate,
  migrateKeepingData,
  migratedByHand,
  migratesEmbedded,
  migrationStatus,
  openConfiguredDatabase,
  openDatabase,
  sayMigrated,
  setUp,
  unknownNotice,
  waitsForMigrations,
} from "../src/database";
import { listen } from "../src/listen";
import type { Listening } from "../src/listen";
import { LOCAL, listeningAt, settingsFrom, unbound } from "../src/settings";
import { answeredWithin, limitsOf, stoppedWithin } from "../src/timeout";

// The whole app, asked the way a client asks it: over HTTP, on a port of its
// own on this machine. These cases are about the project as a whole (every
// resource is mounted, every migration applies), and they ask `src/app.ts`
// what the project is (`resources`, `listable`, `openApiPath`, `examples`)
// instead of assuming it is as it was created. So they keep passing as
// resources are added, whatever operations each one has, and when the
// description is turned off in formation.config.json. And they write: each
// resource's generated example is created, read back, replaced and deleted,
// in memory and in Postgres, so a resource added tomorrow is written to by
// these tests without a line changing here. One change they do not survive: a resource
// with a required field only the server can fill. `memoryRepositories` and
// `postgresRepositories` then take the `managed` function that fills it, here
// and in `src/server.ts`, and the compiler says so. Tests of what one resource
// *means* are yours to write beside these.

type Page = Readonly<{ items: readonly unknown[]; total: number }>;

/** What a list says of a query parameter that is not one of its filters. */
const NOT_A_FILTER = "Not something this list can be narrowed by";

/** Text that is a uuid, in either case: what a list narrowed by one takes, and nothing else. */
const A_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a list says of a `sort` that names nothing it can be put in order of. */
const NOT_A_SORT = "Not something this list can be sorted by";

type Ask = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * A caller who holds every role the project's rules name, and so is let
 * through wherever anybody is. It is who these tests ask as, unless a test is
 * about being refused. In a project whose routes are open nobody is asked who
 * they are, and this is never called.
 */
const everyRole: Identify = () => Promise.resolve({ kind: "identified", subject: "a test", roles });

/** A caller the app could not identify: a request that says nothing of who sent it. */
const nobody: Identify = () => Promise.resolve({ kind: "anonymous" });

/** A caller the app knows, who holds no role at all. */
const noRoles: Identify = () =>
  Promise.resolve({ kind: "identified", subject: "a test", roles: [] });

/**
 * Keeps nothing of what the app puts on record. Left to itself the app prints
 * each entry, which is right for a server and is noise in a test that is about
 * something else.
 */
const unrecorded: Audit = () => {};

/** Starts the app on a free port for the length of one test, and returns a way to ask it. */
const serving = async (
  repositories: Repositories,
  identify: Identify = everyRole,
  audit: Audit = unrecorded,
): Promise<Ask> => {
  // `undefined` for the name: the app has a default, and these tests are not about it.
  const listening = await listen(createApp(repositories, undefined, identify, audit), LOCAL);

  onTestFinished(() => listening.close());
  return (path, init) => fetch(`http://127.0.0.1:${listening.port}${path}`, init);
};

type Answer = Readonly<{ status: number; body: unknown }>;

/**
 * A body as the value it holds, or as its text when it is not JSON. A server
 * that fails outright answers in plain words ("Internal Server Error"), and a
 * comparison that shows a 500 with those words says more than a parser
 * complaining about their first letter.
 */
const read = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

/** Sends a request, its body as JSON when it has one, and reads the whole answer. */
const send = async (ask: Ask, method: string, path: string, body?: unknown): Promise<Answer> => {
  const response = await ask(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const text = await response.text();

  return { status: response.status, body: text === "" ? undefined : read(text) };
};

/** A value as it travels: what JSON makes of it, a `Date` becoming its text. */
const onTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown;

/**
 * Everything a resource can do, done to one record: it is created from the
 * resource's example, and then read, listed, replaced and deleted, as far as
 * the resource has those operations.
 *
 * A status is compared together with its body, so that a refusal shows what
 * was refused: a 422 prints the issues the validator raised. If that is what
 * you see for an example you did not write, the schema has a rule the
 * generator could neither see nor ask about (a refinement on the record as a
 * whole, say). State an example in the schema itself and `npm run sync`: it
 * is then used as written.
 */
/** An `If-Match` that is the version of no record: a service makes its own, and not this one. */
const NO_VERSION = '"the-version-of-no-record"';

const lifeOf = async (ask: Ask, example: ResourceExample): Promise<void> => {
  const can = (operation: ResourceExample["operations"][number]): boolean =>
    example.operations.includes(operation);
  const at = `/${example.resource}`;
  const created = await send(ask, "POST", at, example.bodies.create);

  expect(created).toMatchObject({ status: 201 });
  // What a record holds is what its validator handed over: the body, with
  // defaults filled in, and nothing lost on the way to storage or back.
  expect(created.body).toMatchObject(
    onTheWire(await example.accepted(example.bodies.create)) as object,
  );

  const key = (created.body as Readonly<Record<string, unknown>>)[example.key];
  const one = `${at}/${encodeURIComponent(String(key))}`;

  if (can("read")) {
    expect(await send(ask, "GET", one)).toEqual({ status: 200, body: created.body });
  }
  if (can("list")) {
    expect(await send(ask, "GET", at)).toEqual({
      status: 200,
      body: { items: [created.body], total: 1 },
    });
    // A parameter the list does not have is refused. Passed over, a filter
    // that was misspelled would be answered with every record.
    expect(await send(ask, "GET", `${at}?no-such-field=1`)).toEqual({
      status: 422,
      body: { error: "invalid", issues: [{ path: "no-such-field", message: NOT_A_FILTER }] },
    });
    // Narrowed to a value the record holds, the list still has the record,
    // and narrowed to another it is empty. Which fields narrow a list is the
    // generator's to say, so every plain value is tried: each either finds
    // the record or is refused by name.
    await Object.entries(created.body as Readonly<Record<string, unknown>>)
      // The four a list reads for itself, which no field of the same name narrows.
      .filter(
        ([name]) => name !== "limit" && name !== "offset" && name !== "after" && name !== "sort",
      )
      .filter(
        ([, value]) =>
          typeof value === "string" || typeof value === "boolean" || Number.isSafeInteger(value),
      )
      .reduce<Promise<void>>(async (previous, [name, value]) => {
        await previous;

        const asked = (text: string): Promise<Answer> =>
          send(ask, "GET", `${at}?${encodeURIComponent(name)}=${encodeURIComponent(text)}`);
        const narrowed = await asked(String(value));
        // A value of the same kind that this record does not hold. Of a uuid
        // that is another uuid, with its last digit changed: a list narrowed
        // by a uuid refuses text that is not one, and this asks for a record
        // the list does not have.
        const another =
          typeof value === "boolean"
            ? String(!value)
            : typeof value === "number"
              ? String(value === 0 ? 1 : 0)
              : A_UUID.test(String(value))
                ? `${String(value).slice(0, -1)}${String(value).endsWith("0") ? "1" : "0"}`
                : `${String(value)}x`;

        expect(narrowed, `${at}?${name}`).toEqual(
          narrowed.status === 422
            ? {
                status: 422,
                body: { error: "invalid", issues: [{ path: name, message: NOT_A_FILTER }] },
              }
            : { status: 200, body: { items: [created.body], total: 1 } },
        );
        if (narrowed.status === 200) {
          expect(await asked(another), `${at}?${name}=${another}`).toEqual({
            status: 200,
            body: { items: [], total: 0 },
          });
        }
      }, Promise.resolve());

    // Narrowed to a range that starts and ends at a value the record holds,
    // the list still has the record: both ends are in the range. Which fields
    // have a range is the generator's to say too, so every number and every
    // text is tried: each either finds the record or is refused by name, at
    // both ends. One record tells little of where a range ends, and the
    // generator's own tests ask that. This asks that the two parameters are
    // read, here, in this service.
    await Object.entries(created.body as Readonly<Record<string, unknown>>)
      .filter(([, value]) => typeof value === "string" || typeof value === "number")
      .reduce<Promise<void>>(async (previous, [name, value]) => {
        await previous;

        const [from, to] = [`${name}.from`, `${name}.to`];
        const between = (least: unknown, most: unknown): Promise<Answer> =>
          send(
            ask,
            "GET",
            `${at}?${encodeURIComponent(from)}=${encodeURIComponent(String(least))}&${encodeURIComponent(to)}=${encodeURIComponent(String(most))}`,
          );
        const ranged = await between(value, value);

        expect(ranged, `${at}?${from}&${to}`).toEqual(
          ranged.status === 422
            ? {
                status: 422,
                body: {
                  error: "invalid",
                  issues: [
                    { path: from, message: NOT_A_FILTER },
                    { path: to, message: NOT_A_FILTER },
                  ],
                },
              }
            : { status: 200, body: { items: [created.body], total: 1 } },
        );
        // A whole number has a next one, and from there on the list is empty:
        // an end that was read and then passed over would still find the record.
        if (
          ranged.status === 200 &&
          typeof value === "number" &&
          Number.isSafeInteger(value) &&
          Number.isSafeInteger(value + 1)
        ) {
          expect(await between(value + 1, value + 1), `${at}?${from}=${value + 1}`).toEqual({
            status: 200,
            body: { items: [], total: 0 },
          });
        }
      }, Promise.resolve());
    expect(await send(ask, "GET", `${at}?no-such-field.from=1`)).toEqual({
      status: 422,
      body: { error: "invalid", issues: [{ path: "no-such-field.from", message: NOT_A_FILTER }] },
    });

    // Narrowed to the records whose text contains what the record holds, with
    // A to Z the other way round, the list still has the record: the letters
    // A to Z match in either case. With one more letter after it, it is empty.
    // Which fields can be asked is the generator's to say, so every text is
    // tried: each either finds the record or is refused by name.
    await Object.entries(created.body as Readonly<Record<string, unknown>>)
      .filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === "string" && [...entry[1]].length < 200,
      )
      .reduce<Promise<void>>(async (previous, [name, value]) => {
        await previous;

        const parameter = `${name}.contains`;
        const asked = (text: string): Promise<Answer> =>
          send(ask, "GET", `${at}?${encodeURIComponent(parameter)}=${encodeURIComponent(text)}`);
        const swapped = value.replace(/[A-Za-z]/g, (letter) =>
          letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase(),
        );
        const contained = await asked(swapped);

        expect(contained, `${at}?${parameter}=${swapped}`).toEqual(
          contained.status === 422
            ? {
                status: 422,
                body: { error: "invalid", issues: [{ path: parameter, message: NOT_A_FILTER }] },
              }
            : { status: 200, body: { items: [created.body], total: 1 } },
        );
        if (contained.status === 200) {
          expect(await asked(`${value}x`), `${at}?${parameter}=${value}x`).toEqual({
            status: 200,
            body: { items: [], total: 0 },
          });
        }
      }, Promise.resolve());

    // In the order of a field, from either end, the list still has the
    // record. Which fields a list can be sorted by is the generator's to say
    // as well, so every name is tried both ways: each either answers with the
    // record or is refused as an order, and never as anything else.
    const sortedBy = (order: string): Promise<Answer> =>
      send(ask, "GET", `${at}?sort=${encodeURIComponent(order)}`);
    const unsortable = {
      status: 422,
      body: { error: "invalid", issues: [{ path: "sort", message: NOT_A_SORT }] },
    };

    const answered = await Object.keys(created.body as Readonly<Record<string, unknown>>)
      .flatMap((name) => [name, `-${name}`])
      .reduce<Promise<number>>(async (previous, order) => {
        const answers = await previous;
        const sorted = await sortedBy(order);

        expect(sorted, `${at}?sort=${order}`).toEqual(
          sorted.status === 422
            ? unsortable
            : { status: 200, body: { items: [created.body], total: 1 } },
        );

        return sorted.status === 200 ? answers + 1 : answers;
      }, Promise.resolve(0));

    // Every list has something to be sorted by, so those were not all refusals.
    expect(answered, `${at}: nothing it can be sorted by`).toBeGreaterThan(0);
    expect(await sortedBy("")).toEqual(unsortable);
    expect(await sortedBy("no-such-field")).toEqual(unsortable);
  }
  if (can("update")) {
    const replaced = await send(ask, "PUT", one, example.bodies.replace);

    expect(replaced).toMatchObject({ status: 200 });
    expect(replaced.body).toMatchObject(
      onTheWire(await example.accepted(example.bodies.replace)) as object,
    );
    // Still found where it was, and what is found is what the replace wrote.
    if (can("read")) {
      expect(await send(ask, "GET", one)).toEqual({ status: 200, body: replaced.body });
    }

    // Revised with nothing named, it still holds what the replace wrote. Revised
    // with every field of the first body, it holds that again: a revise puts in
    // place what it is sent and keeps the rest.
    const untouched = await send(ask, "PATCH", one, {});

    expect(untouched).toMatchObject({ status: 200 });
    expect(untouched.body).toMatchObject(
      onTheWire(await example.accepted(example.bodies.replace)) as object,
    );

    const revised = await send(ask, "PATCH", one, example.bodies.create);

    expect(revised).toMatchObject({ status: 200 });
    expect(revised.body).toMatchObject(
      onTheWire(await example.accepted(example.bodies.create)) as object,
    );
    if (can("read")) {
      expect(await send(ask, "GET", one)).toEqual({ status: 200, body: revised.body });
    }
    // And what is no object names no fields: it is refused, as on a replace.
    expect(await send(ask, "PATCH", one, [])).toMatchObject({ status: 422 });
  }
  // A write may name the version of the record it means to go over: the
  // `ETag` an answer carried, sent back as `If-Match`. One that names a
  // version the record is not is refused and writes nothing, which is what
  // keeps a form that was opened an hour ago from undoing what somebody saved
  // since. And one that names the version the record is goes through.
  const held = async (method: string, version: string, body?: unknown): Promise<number> =>
    (
      await ask(one, {
        method,
        headers: {
          "if-match": version,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    ).status;

  if (can("update")) {
    expect(await held("PUT", NO_VERSION, example.bodies.replace), `PUT ${one}, held`).toBe(412);
    expect(await held("PATCH", NO_VERSION, {}), `PATCH ${one}, held`).toBe(412);
  }
  if (can("delete")) {
    expect(await held("DELETE", NO_VERSION), `DELETE ${one}, held`).toBe(412);
    // Still there, and deleted by a request that names no version.
    expect(await send(ask, "DELETE", one)).toEqual({ status: 204, body: undefined });

    if (can("read")) expect(await send(ask, "GET", one)).toMatchObject({ status: 404 });
    if (can("list")) {
      expect(await send(ask, "GET", at)).toEqual({ status: 200, body: { items: [], total: 0 } });
    }

    // And created again, to be deleted by a request that names the version
    // it is: the one its create was answered with. The two deletes are two
    // statements in a database, and each is run here.
    const again = await ask(at, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(example.bodies.create),
    });
    const version = again.headers.get("etag");
    const second = `${at}/${encodeURIComponent(
      String(((await again.json()) as Readonly<Record<string, unknown>>)[example.key]),
    )}`;

    expect(again.status, `${at}: created again`).toBe(201);
    expect(version, `${at}: a create answered with no ETag`).not.toBeNull();
    expect(
      (await ask(second, { method: "DELETE", headers: { "if-match": version ?? "" } })).status,
      `DELETE ${second}, held to the version it is`,
    ).toBe(204);
    if (can("read")) expect(await send(ask, "GET", second)).toMatchObject({ status: 404 });
  }
};

/**
 * A page from every resource that has one. A resource generated without the
 * `list` operation is mounted like the rest and answers 404 at its own path,
 * so it is `listable` that is walked here, not `resources`.
 */
const pagesOf = (ask: Ask): Promise<readonly Page[]> =>
  Promise.all(listable.map(async (resource) => (await (await ask(`/${resource}`)).json()) as Page));

/**
 * An embedded Postgres that keeps nothing ("memory://"): the same engine
 * `npm run dev` uses, without a folder to clean up.
 *
 * One, for every test in this file that asks what happens in an empty
 * database. Starting one takes half a second, two dozen tests ask, and none
 * of them is about the start: that is asked under "the database" below, of
 * a database of its own.
 *
 * It is up before the first test begins. Starting it is half a second of
 * this process's own work, and a test that is timing something must not
 * have that happen in the middle of it. On a cold machine it is a few
 * seconds, so the wait is given what a test is given (`vitest.config.ts`)
 * and not the ten seconds vitest gives a hook.
 */
const embedded = openDatabase({ url: undefined, dataDir: "memory://" });

beforeAll(async () => {
  await embedded;
}, 30_000);
afterAll(async () => (await embedded).close());

/**
 * That database, empty: every table, type and sequence a test before left in
 * it is gone (the schema they were made in is dropped and made again), and
 * so is every lock its one session held. The tests that use it run one
 * after another, never at the same time, because it is one database.
 */
const inDatabase = async (body: (database: Database) => Promise<void>): Promise<void> => {
  const database = await embedded;

  await database.run(
    "select pg_advisory_unlock_all(); drop schema public cascade; create schema public;",
  );
  await body(database);
};

/**
 * A value as a cell of the CSV a list is answered with, written here from the
 * rules and not taken from the app, which is what is held to them. Nothing is
 * an empty cell and empty text is `""`; a number and a true or false are as
 * the JSON has them; a list or an object is its JSON. Text a spreadsheet would
 * run as a formula (it starts with `=`, `+`, `-`, `@`, a tab or a carriage
 * return, with or without quotes of its own before that) has a `'` put
 * before it, and text is quoted where it holds a quote, a comma or a line
 * break, starts or ends with a space, or is empty.
 *
 * `asJson` is whether the column is one whose text is its JSON, quotes and
 * all, because it may hold something that is not text. The app says which those
 * are (`textAsJson`): a record does not, and either cell would be right in the
 * other's column.
 */
const csvCell = (value: unknown, asJson: boolean): string => {
  if (value === undefined || value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  const text = typeof value === "string" && !asJson ? value : JSON.stringify(value);
  const guarded = /^'*[=+\-@\t\r]/.test(text) ? `'${text}` : text;

  return guarded !== text || /[",\r\n]|^ | $|^$/.test(guarded)
    ? `"${guarded.replaceAll('"', '""')}"`
    : guarded;
};

/** Whether a column of a resource's CSV is one whose text is its JSON. */
const isTextAsJson = (resource: string, column: string): boolean =>
  Object.entries(textAsJson).some(([of, columns]) => of === resource && columns.includes(column));

/**
 * The cells of a CSV, a row at a time, each as the text it was written as:
 * every row ends with CR LF, the last one too, so each cell is followed by a
 * comma or by that. What is not a cell is matched by nothing, and is found
 * when the rows are put back together and compared with the file.
 */
const csvRows = (text: string): readonly (readonly string[])[] =>
  [...text.matchAll(/("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r\n)/g)]
    .reduce<readonly (readonly string[])[]>(
      (rows, [, cell = "", after]) => {
        const row = [...(rows.at(-1) ?? []), cell];

        return after === "\r\n" ? [...rows.slice(0, -1), row, []] : [...rows.slice(0, -1), row];
      },
      [[]],
    )
    .filter((row) => row.length > 0);

/** What a request for the list as CSV is answered with: the file and what is said of it. */
const exported = async (ask: Ask, path: string) => {
  const response = await ask(path, { headers: { accept: "text/csv" } });
  // As it came: `text()` would take the BOM off.
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());

  return {
    status: response.status,
    type: response.headers.get("content-type"),
    disposition: response.headers.get("content-disposition"),
    total: response.headers.get("x-total-count"),
    vary: response.headers.get("vary"),
    text,
  };
};

/**
 * A resource's list asked for as CSV, beside the same list as JSON: the
 * example's record, and as many again as its text fields have, each with one
 * of them holding what a spreadsheet would run. The file has to be the JSON
 * list written as CSV, row for row and cell for cell, for the whole list,
 * for the list narrowed by each field that narrows it and put in order by
 * each that orders it, and for a list narrowed to nothing.
 */
const exportOf = async (ask: Ask, example: ResourceExample): Promise<void> => {
  const at = `/${example.resource}`;
  const body = example.bodies.create as Readonly<Record<string, unknown>>;
  const created = await send(ask, "POST", at, body);

  expect(created).toMatchObject({ status: 201 });

  // A field of the example's that is text, holding a formula. One that is
  // the record's key, or that the schema holds to a pattern or a list of
  // values, may refuse it: such a body lists nothing, and is passed over.
  const guarded = await Object.entries(body)
    .filter(([, value]) => typeof value === "string")
    .reduce<Promise<readonly string[]>>(async (previous, [name]) => {
      const before = await previous;
      const answer = await another(ask, example, { [name]: "=SUM(1,2)" });

      return answer.status === 201 ? [...before, name] : before;
    }, Promise.resolve([]));

  const record = created.body as Readonly<Record<string, unknown>>;
  const queries = [
    "",
    // Narrowed to the example's own value of each plain field, which leaves
    // out a record whose text was changed for a formula. Refused by name
    // where the field does not narrow the list, as JSON and as CSV alike.
    ...Object.entries(record)
      .filter(
        ([name]) => name !== "limit" && name !== "offset" && name !== "after" && name !== "sort",
      )
      .filter(
        ([, value]) =>
          typeof value === "string" || typeof value === "boolean" || Number.isSafeInteger(value),
      )
      .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`),
    ...Object.keys(record).map((name) => `sort=-${encodeURIComponent(name)}`),
    "limit=1",
  ];

  await queries.reduce<Promise<void>>(async (previous, query) => {
    await previous;

    const path = query === "" ? at : `${at}?${query}`;
    const listed = await send(ask, "GET", path);
    const file = await exported(ask, path);

    if (listed.status !== 200) {
      // Refused as CSV in the words it is refused in as JSON.
      expect({ status: file.status, body: read(file.text) }, `${path} as CSV`).toEqual(listed);
      return;
    }

    const page = listed.body as Readonly<{
      items: readonly Readonly<Record<string, unknown>>[];
      total: number;
    }>;

    expect(file, `${path} as CSV`).toMatchObject({
      status: 200,
      type: "text/csv; charset=utf-8",
      disposition: `attachment; filename="${example.resource}.csv"`,
      total: String(page.total),
      vary: expect.stringMatching(/accept/i) as unknown,
    });
    expect(file.text.startsWith("\uFEFF"), `${path} as CSV, after a BOM`).toBe(true);

    const rows = csvRows(file.text.slice(1));
    const [columns = [], ...cells] = rows;

    // Every byte is in a cell, or between two.
    expect(rows.map((row) => `${row.join(",")}\r\n`).join("")).toBe(file.text.slice(1));
    // A column for every field a record shows, and the rows those records.
    expect(
      page.items.flatMap((item) => Object.keys(item).filter((name) => !columns.includes(name))),
    ).toEqual([]);
    expect(cells, `${path} as CSV`).toEqual(
      page.items.map((item) =>
        columns.map((column) => csvCell(item[column], isTextAsJson(example.resource, column))),
      ),
    );
  }, Promise.resolve());

  // The whole list holds every record that was made, the guarded ones too.
  const whole = await exported(ask, at);

  expect(whole.total).toBe(String(1 + guarded.length));
  // Guarded where it is written bare. As JSON it starts with a quote, which no
  // spreadsheet runs, and is held to its cell above.
  if (guarded.some((name) => !isTextAsJson(example.resource, name))) {
    expect(whole.text).toContain(`"'=SUM(1,2)"`);
  }
};

/**
 * Text a file has to carry back as it was: what a spreadsheet would run, with
 * and without the `'` the way out guards it with, a number written as text,
 * the characters CSV itself is made of, a space a reader might trim, and
 * empty text, which is not the same as nothing.
 */
const AWKWARD = ["=1+1", "'=1", "''-1", "-5", "a,b", 'a"b', "a\r\nb", " leading", ""];

/** Sends a file of records to a create, and reads the whole answer. */
const sendFile = async (ask: Ask, path: string, csv: string): Promise<Answer> => {
  const response = await ask(path, {
    method: "POST",
    headers: { "content-type": "text/csv; charset=utf-8" },
    body: csv,
  });
  const text = await response.text();

  return { status: response.status, body: text === "" ? undefined : read(text) };
};

/**
 * A file with the columns named taken out: what is left of it to send again
 * when the first try said those are not fields a record is created with.
 */
const withoutColumns = (csv: string, names: readonly string[]): string => {
  const [header = [], ...cells] = csvRows(csv);
  const kept = header.flatMap((name, index) => (names.includes(name) ? [] : [index]));

  return [header, ...cells]
    .map((row) => `${kept.map((index) => row[index] ?? "").join(",")}\r\n`)
    .join("");
};

/**
 * A record as it is compared once it has been through a file: the fields
 * the file did not carry (a key the server mints, the moments it stamps) are
 * not, and nothing is the same as null. A cell that is empty is a field left
 * out where the field may be, and so a null comes back as nothing there.
 */
const comparable = (
  record: Readonly<Record<string, unknown>>,
  carried: readonly string[],
): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(record)
        .filter(([name, value]) => carried.includes(name) && value !== null)
        .sort(([left], [right]) => (left < right ? -1 : 1)),
    ),
  );

/**
 * The way out, then the way back in: the example's record, and one for each
 * text field of it holding each of the awkward texts above, or null, are
 * listed as a file; the file is taken in by a service that holds nothing,
 * and that one's list is the first one's, record for record. A body a field
 * refuses (a key, a pattern, a list of values) lists nothing, and is passed
 * over. `emptied` is where the second service is: given the first, it
 * answers one that holds nothing.
 */
const roundTripOf = async (
  ask: Ask,
  example: ResourceExample,
  emptied: () => Promise<Ask>,
): Promise<void> => {
  const at = `/${example.resource}`;
  const body = example.bodies.create as Readonly<Record<string, unknown>>;

  expect(await send(ask, "POST", at, body)).toMatchObject({ status: 201 });

  const sent = await Object.entries(body)
    .filter(([, value]) => typeof value === "string")
    .flatMap(([name]) => [...AWKWARD, null].map((value) => ({ ...body, [name]: value })))
    .reduce<Promise<number>>(async (previous, record) => {
      const before = await previous;
      const answer = await send(ask, "POST", at, record);

      return answer.status === 201 ? before + 1 : before;
    }, Promise.resolve(1));

  // The longest page there is: more records than that are not made here.
  const listed = (await send(ask, "GET", `${at}?limit=200`)).body as Readonly<{
    items: readonly Readonly<Record<string, unknown>>[];
    total: number;
  }>;
  const file = (await exported(ask, at)).text;

  expect(listed.total).toBe(sent);

  const into = await emptied();
  // The first row alone, which stores nothing: a file of no records, or the
  // columns a record is shown with and not created with, named at row 1.
  const [header = [], ...rows] = csvRows(file.slice(1));
  const probe = await sendFile(into, at, `${header.join(",")}\r\n`);
  const shownOnly =
    probe.status === 422
      ? (
          probe.body as Readonly<{ issues: readonly Readonly<{ row: number; path: string }>[] }>
        ).issues
          .filter((issue) => issue.row === 1)
          .map((issue) => issue.path)
      : [];

  if (shownOnly.length === 0) expect(probe).toEqual({ status: 201, body: { created: 0 } });

  const carried = header.filter((name) => !shownOnly.includes(name));
  const sending = withoutColumns(file.slice(1), shownOnly);
  // The same file with one row too many cells long after the rest: refused,
  // at that row, and none of the good rows before it stored. A row is a
  // record and not a line, though a cell may hold a line break.
  const first = withoutColumns(
    `${header.join(",")}\r\n${(rows[0] ?? []).join(",")}\r\n`,
    shownOnly,
  );
  // The column names hold no line break: the row is what is after the first.
  const spoiled = await sendFile(
    into,
    at,
    `${sending}${first.slice(first.indexOf("\r\n") + 2, -2)},x\r\n`,
  );

  expect(rows).toHaveLength(sent);
  expect(spoiled).toEqual({
    status: 422,
    body: {
      error: "invalid",
      issues: [
        { row: sent + 2, path: "", message: "Has more cells than the first row has columns" },
      ],
      total: 1,
    },
  });
  expect(await send(into, "GET", at)).toMatchObject({ status: 200, body: { total: 0 } });
  expect(await sendFile(into, at, sending)).toEqual({ status: 201, body: { created: sent } });

  const again = (await send(into, "GET", `${at}?limit=200`)).body as Readonly<{
    items: readonly Readonly<Record<string, unknown>>[];
  }>;

  expect(again.items.map((item) => comparable(item, carried)).sort()).toEqual(
    listed.items.map((item) => comparable(item, carried)).sort(),
  );
};

type Linked = (typeof linked)[number];

/**
 * What a body is put through before it is sent, by the resource it is a
 * record of: nothing, unless a test is about who a record is made for.
 */
type Fit = (resource: string, body: unknown) => unknown;

/** A body as the app's example has it. */
const asIs: Fit = (_resource, body) => body;

/** A unique constraint, as `src/app.ts` publishes it: no two records have the same in all of `on`, and `field` is told. */
type Sole = Readonly<{ resource: string; field: string; on: readonly string[] }>;

/**
 * Every unique constraint the project's schemas state ("x-formation-unique").
 * `src/app.ts` has a `uniques` only where some schema states one, so a name
 * imported from it would not compile in a project with none: the module is asked
 * whether it has one, as it is for `moves`.
 */
const soles: readonly Sole[] = (published as Readonly<{ uniques?: readonly Sole[] }>).uniques ?? [];

const solesOf = (resource: string): readonly Sole[] =>
  soles.filter((sole) => sole.resource === resource);

/** The other values an example gives of each field no two records may share, by the field. */
const spareOf = (example: ResourceExample): Readonly<Record<string, readonly unknown[]>> =>
  (example.bodies as Readonly<{ spare?: Readonly<Record<string, readonly unknown[]>> }>).spare ??
  {};

/** Whether a write was refused for a value another record has: at a field that says it is unique, and for nothing else. */
const isTaken = (resource: string, answer: Answer): boolean => {
  const { issues = [] } = (answer.body ?? {}) as Readonly<{
    issues?: readonly Readonly<{ path: string }>[];
  }>;

  return (
    answer.status === 422 &&
    issues.length > 0 &&
    issues.every(({ path }) => solesOf(resource).some(({ field }) => field === path))
  );
};

/**
 * What a further record of a resource has that no other does, in the fields its
 * unique constraints are on: the example's other values. A constraint those set
 * nothing apart in goes by a field that points, and the record it points at is
 * made afresh.
 */
const setApart = async (
  ask: Ask,
  example: ResourceExample,
  nth: number,
  fit: Fit = asIs,
): Promise<Readonly<Record<string, unknown>>> => {
  const body = example.bodies.create as Readonly<Record<string, unknown>>;
  const values = Object.fromEntries(
    Object.entries(spareOf(example)).flatMap(([name, spare]) =>
      name in body && nth < spare.length ? [[name, spare[nth]]] : [],
    ),
  );
  const left = solesOf(example.resource).filter(({ on }) => !on.some((name) => name in values));

  return (linked.find((one) => one.resource === example.resource)?.needs ?? [])
    .filter((need) => left.some(({ on }) => on.includes(need.field)))
    .reduce<Promise<Readonly<Record<string, unknown>>>>(
      async (previous, need) => ({
        ...(await previous),
        [need.field]: await made(ask, need.of, [example.resource], fit),
      }),
      Promise.resolve(values),
    );
};

/** What a record holds in the fields of its resource's unique constraints, of those a client sends. */
const heldAlone = (
  example: ResourceExample,
  record: unknown,
): Readonly<Record<string, unknown>> => {
  const on = solesOf(example.resource).flatMap((sole) => sole.on);

  return Object.fromEntries(
    Object.entries(record as Readonly<Record<string, unknown>>).filter(
      ([name]) => on.includes(name) && name in (example.bodies.create as object),
    ),
  );
};

/**
 * Whether so many records of a resource can be made beside one another: its
 * unique constraints each go by a field with that many values, or by one that
 * points, whose record is made afresh. A closed set of three words, unique by
 * itself, makes three records.
 */
const takesMany = (example: ResourceExample, count: number): boolean =>
  solesOf(example.resource).every(
    ({ on }) =>
      on.some((name) => (spareOf(example)[name]?.length ?? 0) >= count - 1) ||
      linked.some(
        (one) =>
          one.resource === example.resource && one.needs.some(({ field }) => on.includes(field)),
      ),
  );

/**
 * Creates a record from an example that may have been made already: as it is, and
 * where a unique constraint refuses that, with values of its own. Every case that
 * makes two records of a resource makes the second through this. `change` is what
 * the case itself says of the record, and is sent as it stands.
 */
const another = async (
  ask: Ask,
  example: ResourceExample,
  change: Readonly<Record<string, unknown>> = {},
  fit: Fit = asIs,
): Promise<Answer> => {
  const at = `/${example.resource}`;
  const body = example.bodies.create as Readonly<Record<string, unknown>>;
  // One more than there are values: past the last of them what sets a record
  // apart is the record it points at, where it points at one.
  const tries = 1 + Math.max(0, ...Object.values(spareOf(example)).map(({ length }) => length));

  return Array.from({ length: tries }, (_, nth) => nth).reduce<Promise<Answer>>(
    async (previous, nth) => {
      const answer = await previous;

      return isTaken(example.resource, answer)
        ? send(ask, "POST", at, {
            ...body,
            ...(await setApart(ask, example, nth, fit)),
            ...change,
          })
        : answer;
    },
    send(ask, "POST", at, { ...body, ...change }),
  );
};

/**
 * Makes a record of a resource for another's to point at, from that
 * resource's own example, and answers its key.
 *
 * `making` is what is being made this for, outermost first. Two resources
 * that each need the other first have no first record, and a test that went
 * round after one would not end: it is said, with the way round.
 */
const made = async (
  ask: Ask,
  resource: string,
  making: readonly string[],
  fit: Fit = asIs,
): Promise<unknown> => {
  if (making.includes(resource)) {
    throw new Error(
      `${[...making, resource].join(" needs ")}: no record of any of them can be the first. Let one of the fields that point be null or left out, in its schema.`,
    );
  }

  const needing = linked.find((one) => one.resource === resource);
  const example =
    needing === undefined
      ? examples.find((one) => one.resource === resource)
      : await standing(ask, needing, making, fit);

  if (example === undefined) {
    throw new Error(
      `${making.join(" needs ")} needs a record of ${resource}, and src/app.ts publishes no example of one: it cannot be created through the API, or the run that generated it said what its schema left out.`,
    );
  }

  const fitted = {
    ...example,
    bodies: { ...example.bodies, create: fit(resource, example.bodies.create) },
  };
  const created = await another(ask, fitted, {}, fit);

  expect(created, `a record of ${resource}, for another to point at`).toMatchObject({
    status: 201,
  });

  return (created.body as Readonly<Record<string, unknown>>)[example.key];
};

/**
 * An example that needs other records first, made ready to send: a record of
 * each resource it needs is created, and its key is put in the field of both
 * bodies that points at it. What comes back is an example like any other.
 */
const standing = async (
  ask: Ask,
  example: Linked,
  making: readonly string[] = [],
  fit: Fit = asIs,
): Promise<ResourceExample> => {
  const keys = await example.needs.reduce<Promise<Readonly<Record<string, unknown>>>>(
    async (previous, need) => ({
      ...(await previous),
      [need.field]: await made(ask, need.of, [...making, example.resource], fit),
    }),
    Promise.resolve({}),
  );
  const pointed = (body: unknown): unknown => ({
    ...(body as Readonly<Record<string, unknown>>),
    ...keys,
  });

  return {
    ...example,
    bodies: {
      ...example.bodies,
      create: pointed(example.bodies.create),
      replace: pointed(example.bodies.replace),
    },
  };
};

/**
 * What holds one record to another, asked of a resource whose records point:
 * a record that names one there is not is refused, with the field, and a
 * record that is pointed at is not deleted, and the answer says what points.
 *
 * In Postgres a foreign key keeps both. In memory nothing would, so each
 * repository asks the next (`memoryRepositories`, in src/app.ts), and this is
 * asked of both: a test that passes in memory on a write the database refuses
 * is worse than no test.
 */
const heldTo = async (ask: Ask, example: Linked): Promise<void> => {
  const at = `/${example.resource}`;
  const [first] = example.needs;

  // As published, every field that points holds a key of the right kind and
  // of no record. The first of them, in the schema's order, is what is said.
  expect(await send(ask, "POST", at, example.bodies.create)).toMatchObject({
    status: 422,
    body: { error: "invalid", issues: [{ path: first?.field }] },
  });

  const ready = await standing(ask, example);
  const created = await send(ask, "POST", at, ready.bodies.create);

  expect(created).toMatchObject({ status: 201 });

  await example.needs.reduce<Promise<void>>(async (previous, need) => {
    await previous;

    const other = [...examples, ...linked].find((one) => one.resource === need.of);
    const key = (ready.bodies.create as Readonly<Record<string, unknown>>)[need.field];

    // Only where the other can be deleted at all: one that cannot is not
    // deleted from under anything.
    if (other?.operations.includes("delete") !== true) return;

    expect(
      await send(ask, "DELETE", `/${need.of}/${encodeURIComponent(String(key))}`),
      `DELETE of the ${need.of} record a ${example.resource} record points at`,
    ).toMatchObject({ status: 409, body: { error: "referenced", by: { field: need.field } } });
  }, Promise.resolve());

  // Still there, and still what it was made as.
  if (example.operations.includes("read")) {
    const key = (created.body as Readonly<Record<string, unknown>>)[example.key];

    expect(await send(ask, "GET", `${at}/${encodeURIComponent(String(key))}`)).toEqual({
      status: 200,
      body: created.body,
    });
  }
};

describe("the app", () => {
  it("answers its health check", async () => {
    const response = await (await serving(memoryRepositories()))("/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  // What `src/server.ts` has it do for as long as `DRAIN_SECONDS` says, when
  // a container is told to stop: still answer, and send every client away.
  it("asks each client to close its connection once it has been told to leave", async () => {
    const listening = await listen(createApp(memoryRepositories()), LOCAL);
    const asked = async (): Promise<readonly [number, string | null]> => {
      const response = await fetch(`http://127.0.0.1:${listening.port}/health`);

      await response.text();
      return [response.status, response.headers.get("connection")];
    };

    onTestFinished(() => listening.close());

    const staying = await asked();

    listening.leave();

    expect(staying).not.toEqual([200, "close"]);
    expect(await asked()).toEqual([200, "close"]);
  });

  // Skipped, not failed, when the app serves no description: taking "openapi"
  // out of formation.config.json is a supported way to run this project.
  it.skipIf(openApiPath === undefined)(
    "describes itself: every resource it serves is in its OpenAPI document",
    async () => {
      const response = await (await serving(memoryRepositories()))(openApiPath ?? "");
      const document = (await response.json()) as Readonly<{
        openapi: string;
        paths: Readonly<Record<string, unknown>>;
      }>;
      const described = Object.keys(document.paths);

      expect(document.openapi).toBe("3.1.0");
      // A resource is described at its own path (list, create), at paths
      // beneath it (`/tasks/{id}`), or both, depending on its operations.
      expect(
        resources.filter(
          (resource) =>
            !described.some((path) => path === `/${resource}` || path.startsWith(`/${resource}/`)),
        ),
      ).toEqual([]);
    },
  );

  it("serves every resource that can be listed, from memory", async () => {
    const pages = await pagesOf(await serving(memoryRepositories()));

    expect(pages).toEqual(listable.map(() => ({ items: [], total: 0 })));
  });

  it("serves every resource that can be listed, from a Postgres its own migrations set up", () =>
    inDatabase(async (database) => {
      const applied = await migrate(database, "migrations");
      const pages = await pagesOf(await serving(postgresRepositories(database.client)));

      expect(applied.length).toBeGreaterThan(0);
      expect(pages).toEqual(listable.map(() => ({ items: [], total: 0 })));
    }));

  // A key that is not text at all: an escape that is not one, and one that
  // escapes a byte no UTF-8 text holds. It names no record, and it is the
  // handlers that say so, in the words they use for any other key that names
  // none. A web framework left to itself answers such a path before a route is
  // asked, in words of its own, and which words depends on the framework.
  it.each(examples.filter((example) => example.operations.includes("read")))(
    "answers a key of $resource that cannot be decoded as a key that names no record",
    async (example) => {
      const ask = await serving(memoryRepositories());

      expect(await send(ask, "GET", `/${example.resource}/%zz`)).toEqual({
        status: 404,
        body: { error: "not_found" },
      });
      expect(await send(ask, "GET", `/${example.resource}/a%ff`)).toEqual({
        status: 404,
        body: { error: "not_found" },
      });
    },
  );

  // An address is spelled one way. Left to itself each web framework takes some
  // other spelling for it: a letter written as its code, any case, a slash after
  // the path. None of those gets past a rule of this project's, which the
  // handlers decide. They get past a rule made in front of it by the path: a
  // proxy that keeps a path to one network is never shown its other spellings.
  it("answers at a path as it is written, and at no other spelling of it", async () => {
    const ask = await serving(memoryRepositories());
    const written = ["/health", ...listable.map((resource) => `/${resource}`)];
    const others = written.flatMap((path) => [
      `/%${path.charCodeAt(1).toString(16)}${path.slice(2)}`,
      path.toUpperCase(),
      `${path}/`,
    ]);
    const statuses = (paths: readonly string[]): Promise<readonly number[]> =>
      Promise.all(paths.map(async (path) => (await ask(path)).status));

    expect(await statuses(written)).toEqual(written.map(() => 200));
    expect(await statuses(others)).toEqual(others.map(() => 404));
  });

  // One case per resource that has an example, and none for one that has not:
  // the run that generated such a resource said why, and what to add to its
  // schema so that it has one.
  it.each(examples)("keeps a record of $resource, in memory", async (example) =>
    lifeOf(await serving(memoryRepositories()), example),
  );

  // The other half of what a schema says: what is kept out. Each case is the
  // example with one thing wrong with it, and the answer has to name the field
  // it is wrong with, which is what puts a message beside the right control.
  // All of one resource's are asked before any is judged, so that a failure
  // lists every rule that is not held to and not only the first.
  it.each(
    examples.filter(
      (example) => example.refused.length > 0 && example.operations.includes("create"),
    ),
  )(
    "refuses for $resource a body that breaks any one rule of the schema, and says where",
    async (example) => {
      const ask = await serving(memoryRepositories());
      const answers = await Promise.all(
        example.refused.map(async ({ field, that, value }) => {
          const { [field]: _, ...rest } = example.bodies.create as Readonly<
            Record<string, unknown>
          >;
          const answer = await send(
            ask,
            "POST",
            `/${example.resource}`,
            value === undefined ? rest : { ...rest, [field]: value },
          );
          const { issues = [] } = answer.body as Readonly<{
            issues?: readonly Readonly<{ path: string }>[];
          }>;

          return {
            case: `${field}: ${that}`,
            status: answer.status,
            named: issues.some(({ path }) => path === field || path.startsWith(`${field}.`)),
          };
        }),
      );

      expect(answers).toEqual(
        example.refused.map(({ field, that }) => ({
          case: `${field}: ${that}`,
          status: 422,
          named: true,
        })),
      );
    },
  );

  it.each(examples)(
    "keeps a record of $resource, in a Postgres its own migrations set up",
    (example) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await lifeOf(await serving(postgresRepositories(database.client)), example);
      }),
  );

  // The list as a file, beside the list as JSON, for each resource that can be
  // listed and written to.
  const exporting = examples.filter(
    (example) => example.operations.includes("list") && example.operations.includes("create"),
  );

  it.each(exporting)("answers the list of $resource as CSV, in memory", async (example) =>
    exportOf(await serving(memoryRepositories()), example),
  );

  it.each(exporting)(
    "answers the list of $resource as CSV, in a Postgres its own migrations set up",
    (example) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await exportOf(await serving(postgresRepositories(database.client)), example);
      }),
  );

  // A resource with a unique constraint takes no file: which row of one a value
  // that is taken is in, nothing says yet. It is refused as what it is not.
  it.each(exporting.filter(({ resource }) => solesOf(resource).length > 0))(
    "takes no file of $resource, and stores nothing of one",
    async (example) => {
      const ask = await serving(memoryRepositories());
      const at = `/${example.resource}`;

      expect(
        await sendFile(ask, at, fileOf(example.resource, example.bodies.create)),
      ).toMatchObject({ status: 415 });
      expect(await send(ask, "GET", at)).toMatchObject({ status: 200, body: { total: 0 } });
    },
  );

  const importing = exporting.filter(({ resource }) => solesOf(resource).length === 0);

  // And what is listed as a file is taken back in as it was.
  it.each(importing)("takes the file $resource is listed as back in, in memory", async (example) =>
    roundTripOf(await serving(memoryRepositories()), example, () => serving(memoryRepositories())),
  );

  it.each(importing)(
    "takes the file $resource is listed as back in, in a Postgres its own migrations set up",
    (example) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await roundTripOf(
          await serving(postgresRepositories(database.client)),
          example,
          // The same database, emptied and set up again.
          async () => {
            await database.run("drop schema public cascade; create schema public;");
            await migrate(database, "migrations");

            return serving(postgresRepositories(database.client));
          },
        );
      }),
  );

  // And one case for each resource whose example needs another record first:
  // a field of it holds the key of another resource's record. That record is
  // made, and then everything above is asked of this one.
  it.each(linked)(
    "keeps a record of $resource, which points at others, in memory",
    async (example) => {
      const ask = await serving(memoryRepositories());

      await lifeOf(ask, await standing(ask, example));
    },
  );

  it.each(linked)(
    "keeps a record of $resource, which points at others, in a Postgres its own migrations set up",
    (example) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");

        const ask = await serving(postgresRepositories(database.client));

        await lifeOf(ask, await standing(ask, example));
      }),
  );

  it.each(linked)("holds a record of $resource to what it points at, in memory", async (example) =>
    heldTo(await serving(memoryRepositories()), example),
  );

  it.each(linked)(
    "holds a record of $resource to what it points at, in a Postgres its own migrations set up",
    (example) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await heldTo(await serving(postgresRepositories(database.client)), example);
      }),
  );
});

// Who may do what, where the project says. `grants` is what
// formation.config.json says of each resource, as `src/app.ts` publishes it,
// so these cases follow the rules as they are edited there: a rule changed
// from "signed-in" to a list of roles is held to a 403 on the next run. A
// project whose routes are open publishes no rules, and all that is asked of
// it here is that it publishes none.

type Operation = ResourceExample["operations"][number];

const OPERATIONS: readonly Operation[] = ["list", "read", "create", "update", "delete"];

/** How each operation is asked for: its method, and whether it is of one record. */
const ASKED: Readonly<Record<Operation, Readonly<{ method: string; one: boolean }>>> = {
  list: { method: "GET", one: false },
  read: { method: "GET", one: true },
  create: { method: "POST", one: false },
  update: { method: "PUT", one: true },
  delete: { method: "DELETE", one: true },
};

/** Every operation a rule is stated for, with the rule. */
const ruled = resources.flatMap((resource) =>
  OPERATIONS.flatMap((operation) => {
    const grant = grants[resource]?.[operation];

    return grant === undefined ? [] : [{ resource, operation, grant }];
  }),
);

/**
 * formation.config.json as it is written. Read here, and not taken from the
 * app: the app is what is being held to it, and whatever the app got wrong in
 * reading the file it would be asked and agreed with.
 *
 * Without the mark some editors begin a file with (U+FEFF), here and where a
 * schema is read below. formation takes it off the same files, and
 * `JSON.parse` refuses it: left on, no test of this file would load.
 */
const config = JSON.parse(
  readFileSync(new URL("../formation.config.json", import.meta.url), "utf8").replace(/^\uFEFF/, ""),
) as Readonly<{
  server?: Readonly<{ audit?: unknown }>;
  resources?: readonly Readonly<{
    schema?: string;
    operations?: readonly string[];
    access?: Readonly<Record<string, unknown>>;
    records?: Readonly<Record<string, unknown>>;
    moves?: Readonly<Record<string, unknown>>;
  }>[];
}>;

/** Which rule of a resource's "access" says who an operation is open to, nearest first. */
const COVERED_BY: Readonly<Record<Operation, readonly string[]>> = {
  list: ["list", "read"],
  read: ["read"],
  create: ["create", "write"],
  update: ["update", "write"],
  delete: ["delete", "write"],
};

/**
 * Every operation the config itself states a rule for, with the rule. It is
 * `ruled` counted a second way: the cases below are made of `ruled`, and a
 * group of no cases passes. An app that published no rule where the config
 * has one would be held to nothing and found to be fine. So the two are
 * compared, once, and each group is then of the cases the config says.
 */
const stated = (config.resources ?? []).flatMap((resource) =>
  OPERATIONS.filter(
    // No operations named is every operation.
    (operation) =>
      resource.operations === undefined ||
      resource.operations.length === 0 ||
      resource.operations.includes(operation),
  ).flatMap((operation) => {
    const grant = COVERED_BY[operation]
      .map((rule) => resource.access?.[rule])
      .find((found) => found !== undefined);

    return grant === undefined ? [] : [{ operation, grant }];
  }),
);

/** Rules as text that can be put in order and compared, whichever resource each is of. */
const inOrder = (
  rules: readonly Readonly<{ operation: Operation; grant: unknown }>[],
): readonly string[] =>
  [...rules.map(({ operation, grant }) => JSON.stringify([operation, grant]))].sort();

/**
 * Asks for an operation, as whoever `ask` asks as. The key names no record and
 * the body is empty, which is beside the point: a caller who may not is told
 * so before either is looked at, and that is what is being asked.
 */
const attempt = (ask: Ask, resource: string, operation: Operation): Promise<Answer> =>
  send(
    ask,
    ASKED[operation].method,
    ASKED[operation].one ? `/${resource}/00000000-0000-4000-8000-000000000000` : `/${resource}`,
    operation === "create" || operation === "update" ? {} : undefined,
  );

describe("who may", () => {
  it("has rules for every resource where callers are identified, and for none where they are not", () => {
    expect(
      resources.filter(
        (resource) => (grants[resource] === undefined) === (authentication !== undefined),
      ),
    ).toEqual([]);
  });

  // Every group below is made of the rules the app publishes, and passes when
  // it is given none. So a rule the config states and the app left out would
  // be a route nobody is refused at, with every test here green.
  it("is asked about every rule formation.config.json states, and about no other", () => {
    expect(inOrder(ruled)).toEqual(inOrder(stated));
  });

  it.each(ruled.filter(({ grant }) => grant !== "anyone"))(
    "does not let a caller it cannot identify $operation $resource, and says what to come back with",
    async ({ resource, operation }) => {
      const ask = await serving(memoryRepositories(), nobody);
      const response = await ask(
        ASKED[operation].one ? `/${resource}/00000000-0000-4000-8000-000000000000` : `/${resource}`,
        { method: ASKED[operation].method },
      );

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).not.toBeNull();
      expect(await response.json()).toEqual({ error: "unauthenticated" });
    },
  );

  it.each(ruled.filter(({ grant }) => Array.isArray(grant)))(
    "does not let a caller who holds none of its roles $operation $resource",
    async ({ resource, operation }) => {
      const ask = await serving(memoryRepositories(), noRoles);

      expect(await attempt(ask, resource, operation)).toEqual({
        status: 403,
        body: { error: "forbidden" },
      });
    },
  );

  it.each(ruled.filter(({ grant }) => grant === "signed-in"))(
    "lets a caller it can identify $operation $resource, whatever roles they hold",
    async ({ resource, operation }) => {
      const answer = await attempt(
        await serving(memoryRepositories(), noRoles),
        resource,
        operation,
      );

      expect([401, 403]).not.toContain(answer.status);
    },
  );

  it.each(ruled.filter(({ grant }) => grant === "anyone"))(
    "lets anyone $operation $resource",
    async ({ resource, operation }) => {
      const answer = await attempt(
        await serving(memoryRepositories(), nobody),
        resource,
        operation,
      );

      expect([401, 403]).not.toContain(answer.status);
    },
  );

  // The entry point hands the app how to find out who is calling. One that
  // forgot to has an app that knows nobody, and that has to mean every guarded
  // route is closed, not that every one is open.
  it("takes every caller for nobody when it is not handed a way to find out", async () => {
    const listening = await listen(
      createApp(memoryRepositories(), undefined, undefined, unrecorded),
      LOCAL,
    );

    onTestFinished(() => listening.close());

    const answers = await Promise.all(
      ruled
        .filter(({ grant }) => grant !== "anyone")
        .map(({ resource, operation }) =>
          attempt(
            (path, init) => fetch(`http://127.0.0.1:${listening.port}${path}`, init),
            resource,
            operation,
          ),
        ),
    );

    expect(answers.filter((answer) => answer.status !== 401)).toEqual([]);
  });

  it("answers who is calling exactly where callers are identified", () => {
    expect(callerPath !== undefined).toBe(authentication !== undefined);
  });

  // What an app in a browser asks before it draws anything for somebody. It
  // is told what the routes go by, and nobody is an answer like any other: a
  // page open to anyone is drawn for them too.
  it.skipIf(callerPath === undefined)(
    "says who it takes a caller to be, and never to keep a copy of the answer",
    async () => {
      const known = await (await serving(memoryRepositories(), noRoles))(callerPath ?? "");
      const unknown = await (await serving(memoryRepositories(), nobody))(callerPath ?? "");

      expect([known.status, unknown.status]).toEqual([200, 200]);
      expect(await known.json()).toEqual({ kind: "identified", subject: "a test", roles: [] });
      expect(await unknown.json()).toEqual({ kind: "anonymous" });
      // Who is asking changes from one request to the next.
      expect(known.headers.get("cache-control")).toBe("no-store");
    },
  );
});

// ---- Which records a caller is given -------------------------------------------
//
// Who may do what says nothing of which records. `records` is what
// formation.config.json says under each resource's "records", as `src/app.ts`
// publishes it: the field of a record that says whose it is to read, and
// whose to change. These cases are made of what it publishes, so they follow
// the rules as they are edited, and a project that states none is asked
// nothing here.
//
// What is promised is more than "a caller is not handed what is not theirs".
// It is that nothing they are answered says such a record is there: not a
// status, a total, a page that follows, a file, an `ETag`, or what a write
// that names it is refused with. So most of what follows compares answers
// whole, headers and all, between an app that holds somebody else's record
// and one that does not.

type Body = Readonly<Record<string, unknown>>;

/**
 * The name `everyRole` asks under. The generated examples put it in each
 * list a rule reads, so that what these tests create is theirs.
 */
const CALLER = "a test";

/** A caller no record of the tests' own names, and whose records name nobody else. */
const STRANGER = "somebody else";

/** A caller a record of the tests' own is shared with, where a record says who it is for. */
const FRIEND = "a friend";

/** A caller the app knows by a name, who holds every role the project's rules name. */
const calling =
  (subject: string): Identify =>
  () =>
    Promise.resolve({ kind: "identified", subject, roles });

/** A resource's record rules as published: none, for a resource that states none. */
const rulesOf = (resource: string): Readonly<Partial<Record<string, string>>> =>
  (records as Readonly<Record<string, Readonly<Partial<Record<string, string>>> | undefined>>)[
    resource
  ] ?? {};

/** The rule a write of one kind goes by: its own, or the one stated for both. */
const writeRule = (resource: string, operation: "update" | "delete"): string =>
  rulesOf(resource)[operation] ?? rulesOf(resource)["write"] ?? "all";

/**
 * A body as another caller would send it: their name where the examples'
 * caller was, in every list a rule of its resource reads.
 */
const sentBy =
  (subject: string): Fit =>
  (resource, body) => ({
    ...(body as Body),
    ...Object.fromEntries(
      Object.values(rulesOf(resource)).flatMap((field) => {
        const held = field === undefined ? undefined : (body as Body)[field];

        return field !== undefined && Array.isArray(held)
          ? [[field, held.map((name: unknown) => (name === CALLER ? subject : name))]]
          : [];
      }),
    ),
  });

/** A body that names one caller more in the list its resource's `read` rule reads, where that is a list. */
const namingToo =
  (subject: string): Fit =>
  (resource, body) => {
    const field = rulesOf(resource)["read"];
    const held = field === undefined ? undefined : (body as Body)[field];

    return field !== undefined && Array.isArray(held)
      ? { ...(body as Body), [field]: [...(held as readonly unknown[]), subject] }
      : body;
  };

/** Every example the app publishes, the ones that need another record first among them. */
const everyExample: readonly ResourceExample[] = [...examples, ...linked];

/**
 * Each resource that states record rules and has an example to create, with
 * the rules. A resource src/app.ts publishes no such example of is asked
 * nothing here. That is one nothing can be created in through the API, where
 * there would be no record of anybody's to ask about, and one whose schema
 * did not say enough to make an example of, where there is nothing to create
 * a record from.
 */
const withRules = resources.flatMap((resource) => {
  const example = everyExample.find((one) => one.resource === resource);

  return records[resource] === undefined ||
    example === undefined ||
    !example.operations.includes("create")
    ? []
    : [{ resource, operations: example.operations, key: example.key }];
});

/**
 * The resources that state rules and are asked nothing below, each a skipped
 * case of its own: a green run is no word on whether their records are kept
 * from anybody. The run counts them as skipped, and names them under
 * `--reporter verbose`.
 */
const unasked = resources.filter(
  (resource) =>
    records[resource] !== undefined && !withRules.some((one) => one.resource === resource),
);

/**
 * Whether a resource's example holds its own key: whoever creates a record
 * chooses it. The example is then one record and no more, since a second
 * create of the same body is answered 409, and a case that needs two records
 * of a resource cannot be asked of it.
 *
 * Never a resource whose records are hidden: a key a caller chooses would
 * tell them of a record they are not given, and `sync` refuses the two
 * together. So this is asked only where a case is run for every resource
 * with rules.
 */
const madeOnce = ({ resource, key }: (typeof withRules)[number]): boolean =>
  key in ((everyExample.find((one) => one.resource === resource)?.bodies.create ?? {}) as Body);

/** Those of them whose records are not every caller's to read. */
const hiding = withRules.filter(({ resource }) => (rulesOf(resource)["read"] ?? "all") !== "all");

/**
 * A resource's example made ready to send as somebody: each record it needs
 * first is created, by whoever `ask` asks as, and every body on the way is
 * put through `fit`.
 */
const readied = async (ask: Ask, resource: string, fit: Fit = asIs): Promise<ResourceExample> => {
  const needing = linked.find((one) => one.resource === resource);
  const example =
    needing === undefined
      ? everyExample.find((one) => one.resource === resource)
      : await standing(ask, needing, [], fit);

  if (example === undefined) throw new Error(`src/app.ts publishes no example of ${resource}.`);

  return {
    ...example,
    bodies: {
      ...example.bodies,
      create: fit(resource, example.bodies.create),
      replace: fit(resource, example.bodies.replace),
    },
  };
};

/**
 * How records are shared with a second caller, in this project: which
 * resources' records can name one more caller in the list that says who they
 * are for, the bodies that do, and which records that caller is then given.
 *
 * Asked of each resource's own validator, since a list may hold one name at
 * most, and a body that names two is then no body at all. Such a record is
 * shared with nobody, and its second caller is held to being a stranger.
 */
const sharing = async (): Promise<
  Readonly<{ fit: Fit; sees: (resource: string) => boolean; named: (resource: string) => boolean }>
> => {
  const naming = (
    await Promise.all(
      everyExample.map(async (example) => {
        const field = rulesOf(example.resource)["read"];
        const body = example.bodies.create as Body;

        return field !== undefined &&
          Array.isArray(body[field]) &&
          (await example.accepted(namingToo(FRIEND)(example.resource, body)).then(
            () => true,
            () => false,
          ))
          ? [example.resource as string]
          : [];
      }),
    )
  ).flat();
  const named = (resource: string): boolean => naming.includes(resource);
  // Given a record by being named in it, or by being given the record it
  // points at. A record that is its maker's alone is given to nobody else.
  const sees = (resource: string): boolean => {
    const read = rulesOf(resource)["read"] ?? "all";
    const through = linked
      .find((one) => one.resource === resource)
      ?.needs.find((need) => need.field === read);

    return read === "all" || named(resource) || (through !== undefined && sees(through.of));
  };

  return {
    fit: (resource, body) => (named(resource) ? namingToo(FRIEND)(resource, body) : body),
    sees,
    named,
  };
};

/** An answer whole: its status, every header that is not said afresh each time, and its body as it came. */
type Told = Readonly<{
  status: number;
  headers: readonly (readonly [string, string])[];
  text: string;
}>;

/** The headers no two answers agree in, whatever was asked. */
const SAID_EACH_TIME: readonly string[] = ["date", "x-request-id"];

/** Asks, and keeps the whole answer. */
const told = async (
  ask: Ask,
  method: string,
  path: string,
  body?: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<Told> => {
  const response = await ask(path, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  return {
    status: response.status,
    headers: [...response.headers]
      .filter(([name]) => !SAID_EACH_TIME.includes(name))
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    text: await response.text(),
  };
};

// The keys every uuid falls between. A resource whose records are not every
// caller's has a uuid for its key: sync refuses any other.
const FIRST_KEY = "00000000-0000-0000-0000-000000000000";
const LAST_KEY = "ffffffff-ffff-ffff-ffff-ffffffffffff";

/** Asks one thing after another, and keeps every answer in the order asked. */
const inTurn = <Value>(asks: readonly (() => Promise<Value>)[]): Promise<readonly Value[]> =>
  asks.reduce<Promise<readonly Value[]>>(
    async (previous, next) => [...(await previous), await next()],
    Promise.resolve([]),
  );

/** A list read a record at a time from its start, in an order, for as long as it says a page follows. */
const walked = async (
  ask: Ask,
  at: string,
  order: string | undefined,
  after?: string,
  left = 8,
): Promise<readonly Told[]> => {
  const page = await told(
    ask,
    "GET",
    `${at}?${[
      "limit=1",
      ...(order === undefined ? [] : [`sort=${encodeURIComponent(order)}`]),
      ...(after === undefined ? [] : [`after=${encodeURIComponent(after)}`]),
    ].join("&")}`,
  );
  const answered = read(page.text);
  const next =
    typeof answered === "object" && answered !== null ? (answered as Body)["next"] : undefined;

  return typeof next === "string" && left > 1
    ? [page, ...(await walked(ask, at, order, next, left - 1))]
    : [page];
};

/**
 * A list read on from a place nobody was handed: a cursor of the list's own,
 * rewritten to name another key. A cursor is not signed, so a caller can write
 * any place into one. What it names is a place and gives nothing: the page
 * after it is the caller's own records that follow, and no others.
 *
 * The cursor is taken from the list (a page of one, where another follows)
 * and its key swapped, and is not built here from nothing: how a cursor is
 * spelled is the routes' to change, and all this needs of it is that it is a
 * list in hexadecimal with the key second. Nothing where the list has no
 * second page to take one from.
 */
const fromNowhere = async (
  ask: Ask,
  at: string,
  order: string | undefined,
  key: string,
): Promise<readonly Told[]> => {
  // No order named is an order too, the list's own, with a statement of its own.
  const sorted = order === undefined ? "" : `&sort=${encodeURIComponent(order)}`;
  const first = read((await told(ask, "GET", `${at}?limit=1${sorted}`)).text);
  const next = typeof first === "object" && first !== null ? (first as Body)["next"] : undefined;
  const spelled: unknown =
    typeof next === "string" ? read(Buffer.from(next, "hex").toString("utf8")) : undefined;

  if (!Array.isArray(spelled) || typeof spelled[1] !== "string") return [];

  const forged = Buffer.from(
    JSON.stringify([spelled[0], key, ...(spelled as readonly unknown[]).slice(2)]),
    "utf8",
  ).toString("hex");
  const page = await told(ask, "GET", `${at}?limit=100${sorted}&after=${forged}`);

  // Read as a place, and not turned away: a cursor that was refused would
  // be the same answer in both worlds and say nothing of either.
  expect(page.status, `${at}, read on from a place nobody was handed`).toBe(200);

  // And the same page as a file, which is the same list by another way out.
  return [
    page,
    await told(ask, "GET", `${at}?limit=100${sorted}&after=${forged}`, undefined, {
      accept: "text/csv",
    }),
  ];
};

/**
 * Everything a caller can ask of a list, and what each was answered: the list
 * whole and in pages, narrowed by each value a record of theirs holds (which
 * a record made from the same example holds too, whoever made it), in each
 * order from either end, read on from each page to the next, and all of it
 * again as a file.
 */
const listsTold = (ask: Ask, at: string, key: string, record: Body): Promise<readonly Told[]> => {
  const plain = Object.entries(record).filter(
    ([, value]) =>
      typeof value === "string" || typeof value === "number" || typeof value === "boolean",
  );
  const queries = [
    "",
    "?limit=1",
    "?limit=1&offset=1",
    "?offset=1",
    "?limit=100",
    ...plain.flatMap(([name, value]) => {
      const [field, held] = [encodeURIComponent(name), encodeURIComponent(String(value))];

      return [
        `?${field}=${held}`,
        `?${field}.from=${held}&${field}.to=${held}`,
        `?${field}.contains=${held}`,
      ];
    }),
    ...Object.keys(record).flatMap((name) => [
      `?sort=${encodeURIComponent(name)}`,
      `?sort=-${encodeURIComponent(name)}`,
    ]),
  ];

  return inTurn<readonly Told[]>([
    ...queries.flatMap((query) => [
      async () => [await told(ask, "GET", `${at}${query}`)],
      async () => [await told(ask, "GET", `${at}${query}`, undefined, { accept: "text/csv" })],
    ]),
    // From either end by key: wherever a record that is not the caller's
    // falls among theirs, one of the two would come to it, or to a page that
    // says another follows and is followed by none.
    () => walked(ask, at, undefined),
    () => walked(ask, at, key),
    () => walked(ask, at, `-${key}`),
    // And from a place written into a cursor by hand: before every key there
    // is, and from the other end after every one, so that whichever record
    // is not the caller's lies in what follows.
    () => fromNowhere(ask, at, key, FIRST_KEY),
    () => fromNowhere(ask, at, `-${key}`, LAST_KEY),
    // The same in every other order a list can be asked for, and in its own
    // where none is named: each reads on by a comparison of its own, in a
    // statement of its own, and each has to say whose the rows are. The
    // place keeps what the record before it held and only its key is
    // rewritten, so a record made from the same example lies after it. A
    // field a list cannot be put in order by has no cursor to rewrite, and
    // is passed over.
    () => fromNowhere(ask, at, undefined, FIRST_KEY),
    ...Object.keys(record)
      .filter((name) => name !== key)
      .flatMap((name) => [
        () => fromNowhere(ask, at, name, FIRST_KEY),
        () => fromNowhere(ask, at, `-${name}`, LAST_KEY),
      ]),
  ]).then((answers) => answers.flat());
};

/**
 * Everything a caller can ask of one record, and what each was answered: read,
 * replaced, revised and deleted, naming no version, any, one that is no
 * record's, and `version`. The deletes last, so that one that went through
 * is found by what came before it having been answered.
 */
const oneTold = (
  ask: Ask,
  one: string,
  example: ResourceExample,
  version: string,
): Promise<readonly Told[]> => {
  const versions: readonly Readonly<Record<string, string>>[] = [
    {},
    { "if-match": "*" },
    { "if-match": NO_VERSION },
    { "if-match": version },
  ];

  return inTurn([
    () => told(ask, "GET", one),
    () => told(ask, "GET", one, undefined, { "if-none-match": version }),
    () => told(ask, "PUT", one, {}),
    () => told(ask, "PATCH", one, []),
    ...versions.flatMap((held) => [
      () => told(ask, "PUT", one, example.bodies.replace, held),
      () => told(ask, "PATCH", one, {}, held),
      () => told(ask, "PATCH", one, example.bodies.create, held),
    ]),
    ...versions.map((held) => () => told(ask, "DELETE", one, undefined, held)),
    () => told(ask, "GET", one),
  ]);
};

type WithRules = (typeof withRules)[number];

/** A body as a file of one record of a resource: a row naming its fields, and a row of what each holds. */
const fileOf = (resource: string, body: unknown): string =>
  [
    Object.keys(body as Body),
    Object.entries(body as Body).map(([name, value]) =>
      csvCell(value, isTextAsJson(resource, name)),
    ),
  ]
    .map((row) => `${row.join(",")}\r\n`)
    .join("");

const NOT_GIVEN: Answer = { status: 404, body: { error: "not_found" } };
const NOT_THEIRS: Answer = { status: 403, body: { error: "forbidden" } };

/**
 * Somebody else's record, asked about by a caller it is not for, every way
 * there is to ask. Nothing they are answered may differ from what they would
 * be answered were the record not there:
 *
 * - every list, total, page, order and file is what it was before the record
 *   was made;
 * - everything asked of its key is answered as the same thing asked of a key
 *   no record has, the version it really is named among the versions;
 * - a record of the caller's own that would point at it is refused as one
 *   that points at nothing;
 *
 * and the record is still there afterwards, as it was made.
 */
const notGiven = async (
  repositories: Repositories,
  { resource, operations, key }: WithRules,
): Promise<void> => {
  const mine = await serving(repositories);
  const theirs = await serving(repositories, calling(STRANGER));
  const at = `/${resource}`;
  const own = await readied(mine, resource);
  // Two of the caller's own, so that a list of theirs has a page that follows
  // and one that does not.
  const first = await send(mine, "POST", at, own.bodies.create);

  expect(first).toMatchObject({ status: 201 });
  expect(await another(mine, own)).toMatchObject({ status: 201 });

  const before = await listsTold(mine, at, key, first.body as Body);
  const other = await readied(theirs, resource, sentBy(STRANGER));
  const made = await theirs(at, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(other.bodies.create),
  });
  const hidden = (await made.json()) as Body;
  const version = made.headers.get("etag") ?? NO_VERSION;

  expect(made.status, `${at}, created by somebody else`).toBe(201);

  expect(await listsTold(mine, at, key, first.body as Body)).toEqual(before);

  const absent = crypto.randomUUID();
  const there = `${at}/${encodeURIComponent(String(hidden[key]))}`;

  expect(await oneTold(mine, there, own, version)).toEqual(
    await oneTold(mine, `${at}/${absent}`, own, version),
  );

  // Each resource whose records point at this one: a record of the caller's
  // own, made to point at the record they are not given, and one they have
  // already, pointed there by a write.
  //
  // What is handed on is the path of the one already made, by resource: a
  // record with two fields that point here is made once and asked about both.
  // Made again from the same body, one whose key its client chooses would be
  // a 409.
  await linked
    .flatMap((pointing) =>
      pointing.needs.filter((need) => need.of === resource).map((need) => ({ pointing, need })),
    )
    .reduce<Promise<Readonly<Record<string, string>>>>(async (previous, { pointing, need }) => {
      const had = await previous;
      const from = `/${pointing.resource}`;
      const ready = await readied(mine, pointing.resource);
      const aimed = (body: unknown, target: unknown): unknown => ({
        ...(body as Body),
        [need.field]: target,
      });

      // A list of them narrowed to the record: a question about it that
      // anybody can put, and one that is answered with a count. Asked where
      // the records that point are not every caller's either, and with one of
      // somebody else's pointing there, so that a count taken before whose
      // the rows are was asked would be one more than nothing. (Where they
      // are every caller's, whoever lists them is shown the key they hold,
      // and that is the rule as stated.)
      if (
        pointing.operations.includes("create") &&
        pointing.operations.includes("list") &&
        (rulesOf(pointing.resource)["read"] ?? "all") !== "all"
      ) {
        const elsewhere = await readied(theirs, pointing.resource, sentBy(STRANGER));

        expect(
          await send(theirs, "POST", from, aimed(elsewhere.bodies.create, hidden[key])),
          `POST ${from}, by whoever made the record of ${resource} it names`,
        ).toMatchObject({ status: 201 });

        const narrowedTo = (target: unknown, accept: string): Promise<Told> =>
          told(
            mine,
            "GET",
            `${from}?${encodeURIComponent(need.field)}=${encodeURIComponent(String(target))}`,
            undefined,
            { accept },
          );

        expect(
          await inTurn(
            ["application/json", "text/csv"].map((accept) => () => narrowedTo(hidden[key], accept)),
          ),
          `GET ${from}, narrowed to a record of ${resource} the caller is not given`,
        ).toEqual(
          await inTurn(
            ["application/json", "text/csv"].map((accept) => () => narrowedTo(absent, accept)),
          ),
        );
      }

      if (pointing.operations.includes("create")) {
        expect(
          await told(mine, "POST", from, aimed(ready.bodies.create, hidden[key])),
          `POST ${from}, with ${need.field} naming a record of ${resource} the caller is not given`,
        ).toEqual(await told(mine, "POST", from, aimed(ready.bodies.create, absent)));
        // And the same record as a file of one: a second way in, asked the same.
        expect(
          await sendFile(
            mine,
            from,
            fileOf(pointing.resource, aimed(ready.bodies.create, hidden[key])),
          ),
          `POST ${from}, a file with ${need.field} naming a record of ${resource} the caller is not given`,
        ).toEqual(
          await sendFile(mine, from, fileOf(pointing.resource, aimed(ready.bodies.create, absent))),
        );
      }
      if (!(pointing.operations.includes("create") && pointing.operations.includes("update"))) {
        return had;
      }

      const make = async (): Promise<string> => {
        const posted = await another(mine, ready);

        expect(posted).toMatchObject({ status: 201 });

        return `${from}/${encodeURIComponent(String((posted.body as Body)[pointing.key]))}`;
      };
      const one = had[pointing.resource] ?? (await make());

      // Neither write below changes the record, so the next field that points
      // can be asked of the same one: each names a record its caller cannot
      // name, and is refused.
      expect(
        await told(mine, "PUT", one, aimed(ready.bodies.replace, hidden[key])),
        `PUT ${one}, with ${need.field} naming a record of ${resource} the caller is not given`,
      ).toEqual(await told(mine, "PUT", one, aimed(ready.bodies.replace, absent)));
      expect(
        await told(mine, "PATCH", one, { [need.field]: hidden[key] }),
        `PATCH ${one}, with ${need.field} naming a record of ${resource} the caller is not given`,
      ).toEqual(await told(mine, "PATCH", one, { [need.field]: absent }));

      return { ...had, [pointing.resource]: one };
    }, Promise.resolve({}));

  if (operations.includes("read")) {
    expect(await send(theirs, "GET", there), `${there}, after all that`).toEqual({
      status: 200,
      body: hidden,
    });
  }
};

/**
 * One record, and three callers: whoever made it, a caller it is shared with
 * where a record can say so, and a caller it names nowhere. Each is given it,
 * or not, as the rules say, and each write is let through, refused (403) or
 * answered as for a record there is not (404), as they say.
 *
 * What the rules say is worked out here from what is published, and not
 * asked of the app: a rule's field is a list where the example holds one, it
 * points at another record where the example needs one first, and is
 * otherwise who made the record.
 */
const givenAsRuled = async (
  repositories: Repositories,
  { resource, operations, key }: WithRules,
): Promise<void> => {
  const shared = await sharing();
  const mine = await serving(repositories);
  const asking = {
    "a caller it is shared with": {
      ask: await serving(repositories, calling(FRIEND)),
      sees: shared.sees(resource),
      // Named in the list a `read` rule reads, and in no other.
      listed: (field: string): boolean =>
        shared.named(resource) && field === rulesOf(resource)["read"],
    },
    "a caller it names nowhere": {
      ask: await serving(repositories, calling(STRANGER)),
      sees: (rulesOf(resource)["read"] ?? "all") === "all",
      listed: (): boolean => false,
    },
  };
  const at = `/${resource}`;
  const own = await readied(mine, resource, shared.fit);
  const created = await send(mine, "POST", at, own.bodies.create);

  expect(created).toMatchObject({ status: 201 });

  const one = `${at}/${encodeURIComponent(String((created.body as Body)[key]))}`;
  const can = (operation: Operation): boolean => operations.includes(operation);
  // Whether a write is a caller's to make: every record's, the record's maker
  // alone, or whoever a list of the record's names.
  const lets = (operation: "update" | "delete", listed: (field: string) => boolean): boolean => {
    const rule = writeRule(resource, operation);

    return rule === "all" || (Array.isArray((own.bodies.create as Body)[rule]) && listed(rule));
  };

  await Object.entries(asking).reduce<Promise<void>>(
    async (previous, [who, { ask, sees, listed }]) => {
      await previous;

      if (can("read")) {
        expect(await send(ask, "GET", one), `GET ${one}, as ${who}`).toEqual(
          sees ? { status: 200, body: created.body } : NOT_GIVEN,
        );
      }
      if (can("list")) {
        expect(await send(ask, "GET", at), `GET ${at}, as ${who}`).toEqual({
          status: 200,
          body: sees ? { items: [created.body], total: 1 } : { items: [], total: 0 },
        });
      }

      const refused = (operation: "update" | "delete"): Answer | undefined =>
        !sees ? NOT_GIVEN : lets(operation, listed) ? undefined : NOT_THEIRS;
      const [unwritten, unremoved] = [refused("update"), refused("delete")];

      // With no version named and with one: whose a record is to change is
      // asked before which version it is, and a write that names none is
      // asked it all the same.
      if (can("update") && unwritten !== undefined) {
        expect(await send(ask, "PUT", one, own.bodies.replace), `PUT ${one}, as ${who}`).toEqual(
          unwritten,
        );
        expect(await send(ask, "PATCH", one, {}), `PATCH ${one}, as ${who}`).toEqual(unwritten);
        expect(
          (await told(ask, "PUT", one, own.bodies.replace, { "if-match": NO_VERSION })).status,
          `PUT ${one}, held to a version, as ${who}`,
        ).toBe(unwritten.status);
        expect(
          (await told(ask, "PATCH", one, {}, { "if-match": "*" })).status,
          `PATCH ${one}, held to any version, as ${who}`,
        ).toBe(unwritten.status);
      }
      if (can("delete") && unremoved !== undefined) {
        expect(await send(ask, "DELETE", one), `DELETE ${one}, as ${who}`).toEqual(unremoved);
        expect(
          (await told(ask, "DELETE", one, undefined, { "if-match": NO_VERSION })).status,
          `DELETE ${one}, held to a version, as ${who}`,
        ).toBe(unremoved.status);
        expect(
          (await told(ask, "DELETE", one, undefined, { "if-match": "*" })).status,
          `DELETE ${one}, held to any version, as ${who}`,
        ).toBe(unremoved.status);
      }
    },
    Promise.resolve(),
  );

  // Still there, and still what it was made as, after everything refused.
  if (can("read")) {
    expect(await send(mine, "GET", one), `${one}, after what was refused`).toEqual({
      status: 200,
      body: created.body,
    });
  }

  // And what the rules let through goes through: a rule that refused
  // everybody would have passed everything above.
  await Object.entries(asking).reduce<Promise<void>>(
    async (previous, [who, { ask, sees, listed }]) => {
      await previous;

      if (can("update") && sees && lets("update", listed)) {
        expect(
          await send(ask, "PUT", one, own.bodies.replace),
          `PUT ${one}, as ${who}`,
        ).toMatchObject({ status: 200 });
      }
    },
    Promise.resolve(),
  );
  if (can("update")) {
    expect(
      await send(mine, "PUT", one, own.bodies.replace),
      `PUT ${one}, as who made it`,
    ).toMatchObject({ status: 200 });
  }
  if (can("delete")) {
    expect(await send(mine, "DELETE", one), `DELETE ${one}, as who made it`).toEqual({
      status: 204,
      body: undefined,
    });
  }
};

/**
 * The resources whose two writes go by different rules, where a caller can
 * be found who passes one and not the other: a write rule reads a list of
 * its own (not the one `read` reads, which the server puts the maker in),
 * one write is every caller's and the other is not, or one write goes by the
 * list `read` reads and the other by who made the record. The last has such
 * a caller only where the list takes a second name: whoever a record is
 * shared with, who is no maker of it.
 *
 * Without such a caller nothing tells the rules apart. Whoever made a record
 * is, by the examples, in every list and its maker too, and passes both; a
 * caller it names nowhere passes neither; and a handler that asked the
 * delete rule of an update would answer every one of them the same.
 *
 * `apart` is those of them the case below is asked of. It deletes a record
 * of its own for each caller a delete is let through for, and a resource
 * whose example holds its own key has one record to give: `askedLess`.
 */
const toldApart = withRules.filter(({ resource, operations }) => {
  const body = (everyExample.find((one) => one.resource === resource)?.bodies.create ?? {}) as Body;
  const read = rulesOf(resource)["read"] ?? "all";
  const rules = [writeRule(resource, "update"), writeRule(resource, "delete")];
  const ownList = (rule: string): boolean => rule !== read && Array.isArray(body[rule]);

  return (
    operations.includes("update") &&
    operations.includes("delete") &&
    rules[0] !== rules[1] &&
    (rules.some(ownList) ||
      (rules.includes("all") &&
        rules.some((rule) => rule !== "all" && !(rule === read && Array.isArray(body[rule])))) ||
      (rules.some((rule) => rule === read && Array.isArray(body[rule])) &&
        rules.some((rule) => rule !== "all" && !Array.isArray(body[rule]))))
  );
});
const apart = toldApart.filter((entry) => !madeOnce(entry));

/**
 * Each write is asked by its own rule: an update by `update` and a delete by
 * `delete`, of callers who pass exactly one of the two.
 *
 * The record is made twice over. As published, shared with a second caller
 * where a record can say so: they are no maker of it, and are in no list but
 * the one `read` reads. And once for each list a write rule reads that is not
 * that one, handed over: the second caller named in it where the maker was.
 * That makes them, in a note changed by its author and deleted by its
 * editors, an editor who is not the author, and its maker an author who is no
 * editor. Each is then let through what their rule gives and refused (403)
 * the other, the delete on a record of its own, since it leaves none behind.
 */
const eachWriteByItsRule = async (
  repositories: Repositories,
  { resource, operations, key }: WithRules,
): Promise<void> => {
  const shared = await sharing();
  const mine = await serving(repositories);
  const example = everyExample.find((one) => one.resource === resource);
  const published = (example?.bodies.create ?? {}) as Body;
  const at = `/${resource}`;
  const read = rulesOf(resource)["read"] ?? "all";
  const rules = { update: writeRule(resource, "update"), delete: writeRule(resource, "delete") };
  const callers = [
    { who: "who made it", ask: mine, sees: true, maker: true },
    {
      who: "a caller it is shared with",
      ask: await serving(repositories, calling(FRIEND)),
      sees: shared.sees(resource),
      maker: false,
    },
  ];
  // Whether a rule lets a caller through, with one list handed over or none:
  // every record's, whoever that list now names, whoever a list of the
  // example's names (its maker, and the second caller where it is the list
  // records are shared by), or whoever made the record.
  const passes = (rule: string, maker: boolean, handed: string | undefined): boolean =>
    rule === "all" ||
    (rule === handed
      ? !maker
      : Array.isArray(published[rule])
        ? maker || (rule === read && shared.named(resource))
        : maker);
  const handedTo =
    (field: string | undefined): Fit =>
    (name, body) => {
      const fitted = shared.fit(name, body) as Body;
      const held = field === undefined ? undefined : fitted[field];

      return name === resource && field !== undefined && Array.isArray(held)
        ? {
            ...fitted,
            [field]: [...(held as readonly unknown[]).filter((one) => one !== CALLER), FRIEND],
          }
        : fitted;
    };
  const handable = [...new Set(Object.values(rules))].filter(
    (field) => field !== read && Array.isArray(published[field]),
  );

  await inTurn(
    [undefined, ...handable].map((handed) => async (): Promise<void> => {
      const fit = handedTo(handed);
      const how =
        handed === undefined
          ? "as published"
          : `with ${handed} naming ${FRIEND} in place of ${CALLER}`;
      const asked = callers.map((caller) => ({
        ...caller,
        update: caller.sees && passes(rules.update, caller.maker, handed),
        remove: caller.sees && passes(rules.delete, caller.maker, handed),
      }));
      const takes =
        handed === undefined ||
        (await (example?.accepted(fit(resource, published)) ?? Promise.reject()).then(
          () => true,
          () => false,
        ));

      // Asked only where somebody passes one rule and not the other: the rest
      // is what the cases above ask. And only of a body the resource takes.
      // So a resource nobody can be told apart in is asked nothing here, and
      // the case is green all the same: one whose list takes a single name,
      // or whose records no second caller is given. Which that is, is known
      // only once the validator has been asked, and a project with such a
      // resource is not wrong.
      if (!takes || !asked.some((caller) => caller.update !== caller.remove)) return;

      const own = await readied(mine, resource, fit);
      const made = async (): Promise<Answer> => {
        const created = await another(mine, own, {}, fit);

        expect(created, `POST ${at}, ${how}`).toMatchObject({ status: 201 });

        return created;
      };
      const pathOf = (created: Answer): string =>
        `${at}/${encodeURIComponent(String((created.body as Body)[key]))}`;
      const first = await made();
      const one = pathOf(first);
      const refusal = (caller: (typeof asked)[number]): Answer =>
        caller.sees ? NOT_THEIRS : NOT_GIVEN;

      // The refusals first, of the one record: nothing they are asked of changes it.
      await inTurn(
        asked.map((caller) => async (): Promise<void> => {
          const as = `as ${caller.who}, ${how}`;

          if (!caller.update) {
            expect(
              await send(caller.ask, "PUT", one, own.bodies.replace),
              `PUT ${one}, ${as}`,
            ).toEqual(refusal(caller));
            expect(await send(caller.ask, "PATCH", one, {}), `PATCH ${one}, ${as}`).toEqual(
              refusal(caller),
            );
          }
          if (!caller.remove) {
            expect(await send(caller.ask, "DELETE", one), `DELETE ${one}, ${as}`).toEqual(
              refusal(caller),
            );
            expect(
              (await told(caller.ask, "DELETE", one, undefined, { "if-match": "*" })).status,
              `DELETE ${one}, held to any version, ${as}`,
            ).toBe(refusal(caller).status);
          }
        }),
      );
      if (operations.includes("read")) {
        expect(await send(mine, "GET", one), `${one}, after what was refused`).toEqual({
          status: 200,
          body: first.body,
        });
      }

      // Then what each rule gives: the updates of that record, and each
      // delete of a record made for it.
      await inTurn(
        asked.map((caller) => async (): Promise<void> => {
          const as = `as ${caller.who}, ${how}`;

          if (caller.update) {
            expect(await send(caller.ask, "PATCH", one, {}), `PATCH ${one}, ${as}`).toMatchObject({
              status: 200,
            });
            expect(
              await send(caller.ask, "PUT", one, own.bodies.replace),
              `PUT ${one}, ${as}`,
            ).toMatchObject({ status: 200 });
          }
          if (caller.remove) {
            const another = pathOf(await made());

            expect(await send(caller.ask, "DELETE", another), `DELETE ${another}, ${as}`).toEqual({
              status: 204,
              body: undefined,
            });
            if (operations.includes("read")) {
              expect(await send(mine, "GET", another), `${another}, once deleted`).toEqual(
                NOT_GIVEN,
              );
            }
          }
        }),
      );
    }),
  );
};

/** The fields of a resource's records that a rule names and no example holds: who made the record, written by the server. */
const signedIn = (resource: string): readonly string[] => {
  const body = everyExample.find((one) => one.resource === resource)?.bodies.create as
    Body | undefined;
  const pointing = linked.find((one) => one.resource === resource)?.needs ?? [];

  return [
    ...new Set(
      Object.values(rulesOf(resource)).flatMap((field) =>
        field === undefined ||
        field === "all" ||
        body === undefined ||
        field in body ||
        pointing.some((need) => need.field === field)
          ? []
          : [field],
      ),
    ),
  ];
};

/**
 * The resources with such a field, each with the first of them, and not the
 * ones whose example holds its own key: the case below makes three records
 * from one body.
 */
const everySigned = withRules.flatMap((entry) =>
  signedIn(entry.resource)
    .slice(0, 1)
    .map((field) => ({ ...entry, field })),
);
const signed = everySigned.filter((entry) => !madeOnce(entry));

/**
 * The resources a case that needs more than one record is not asked of, each
 * a skipped case of its own, as `unasked` are. What is left unasked of them:
 * that each write goes by its own rule, where a caller passes one of the two,
 * and that the field for who made a record cannot be written by a body.
 */
const askedLess = [...toldApart, ...everySigned]
  .filter(madeOnce)
  .map(({ resource }) => resource)
  .filter((resource, at, all) => all.indexOf(resource) === at);

/**
 * The field that says who made a record holds who was calling, whatever a
 * body said of it, on the create and on every write after: a caller who could
 * write it could make a record somebody else's, or theirs.
 */
const signedByItsMaker = async (
  repositories: Repositories,
  { resource, operations, key, field }: (typeof signed)[number],
): Promise<void> => {
  const mine = await serving(repositories);
  const theirs = await serving(repositories, calling(STRANGER));
  const at = `/${resource}`;
  const own = await readied(mine, resource);
  const forging = (body: unknown): unknown => ({ ...(body as Body), [field]: STRANGER });
  const created = await send(mine, "POST", at, forging(own.bodies.create));
  // A body that names the field is refused, or stored without what it said.
  const held = (answer: Answer, stored: number, what: string): void => {
    expect([stored, 422], what).toContain(answer.status);
    if (answer.status === stored) expect((answer.body as Body)[field], what).toBe(CALLER);
  };

  held(created, 201, `POST ${at}, with ${field} naming somebody else`);

  const made = await another(mine, own);

  expect(made).toMatchObject({ status: 201, body: { [field]: CALLER } });

  const one = `${at}/${encodeURIComponent(String((made.body as Body)[key]))}`;

  if (operations.includes("update")) {
    held(
      await send(mine, "PUT", one, forging(own.bodies.replace)),
      200,
      `PUT ${one}, with ${field} naming somebody else`,
    );
    held(
      await send(mine, "PATCH", one, { [field]: STRANGER }),
      200,
      `PATCH ${one}, with ${field} naming somebody else`,
    );
    expect(await send(mine, "PUT", one, own.bodies.replace)).toMatchObject({
      status: 200,
      body: { [field]: CALLER },
    });
  }
  if (operations.includes("read")) {
    expect(await send(mine, "GET", one)).toMatchObject({ status: 200, body: { [field]: CALLER } });
  }

  // And a record somebody else makes says them, from the same body, sent as
  // a body and sent as a file.
  const other = await readied(theirs, resource, sentBy(STRANGER));
  const listed = async (): Promise<readonly Body[]> =>
    operations.includes("list")
      ? (
          (await send(theirs, "GET", `${at}?limit=100`)).body as Readonly<{
            items: readonly Body[];
          }>
        ).items
      : [];
  // What they are given before they have made anything: nothing, or what
  // others made, where every record is every caller's to read.
  const already = (await listed()).map((item) => item[key]);

  expect(await another(theirs, other, {}, sentBy(STRANGER))).toMatchObject({
    status: 201,
    body: { [field]: STRANGER },
  });
  if (operations.includes("list")) {
    const filed = await sendFile(theirs, at, fileOf(resource, other.bodies.create));

    // Every record that is new was made by them, however it was sent. A
    // resource that takes no file has stored none, and says so its own way.
    expect([201, 404, 405, 415, 422], `a file of ${resource}`).toContain(filed.status);
    expect(
      (await listed()).filter((item) => !already.includes(item[key])).map((item) => item[field]),
    ).toEqual(filed.status === 201 ? [STRANGER, STRANGER] : [STRANGER]);
  }
};

/** How long a list is tried at, to find the longest its schema takes. */
const LONGEST_TRIED = 100;

/** The resources whose records say who they are for in a list a client sends. */
const listing = hiding.filter(({ resource }) =>
  Array.isArray(
    (everyExample.find((one) => one.resource === resource)?.bodies.create as Body | undefined)?.[
      rulesOf(resource)["read"] ?? ""
    ],
  ),
);

/**
 * Whoever makes a record is among those it is for, whatever its list said: a
 * record made by somebody its list does not name would be made and then not
 * be theirs to read. And the list is still held to how many it may name: one
 * that is full without its maker is refused, at the field, and not stored
 * one longer than its schema allows.
 */
const madeForItsMaker = async (
  repositories: Repositories,
  { resource, operations, key }: WithRules,
): Promise<void> => {
  const mine = await serving(repositories);
  const at = `/${resource}`;
  const field = rulesOf(resource)["read"] ?? "";
  const own = await readied(mine, resource);
  const accepted = (body: unknown): Promise<boolean> =>
    (
      everyExample.find((one) => one.resource === resource)?.accepted(body) ?? Promise.reject()
    ).then(
      () => true,
      () => false,
    );
  const naming = (names: readonly string[]): Body => ({
    ...(own.bodies.create as Body),
    [field]: names,
  });
  const others = (count: number): readonly string[] =>
    Array.from({ length: count }, (_, at) => `somebody else ${at + 1}`);
  // How many names the list takes, none of them the caller's: every length
  // up to one more than the bound is asked of the validator, and not a few
  // of them, since the refusal below is only run where the longest it takes
  // is found. The one more tells a list that is full at the bound from a
  // list that takes more, which is passed over.
  const taken = (
    await Promise.all(
      Array.from({ length: LONGEST_TRIED + 1 }, async (_, at) =>
        (await accepted(naming(others(at + 1)))) ? [at + 1] : [],
      ),
    )
  ).flat();
  const [least] = taken;
  // The longest of the lengths taken that follow one another from the
  // shortest, and whether the validator refuses one more.
  const most = taken.find((count, at) => taken[at + 1] !== count + 1) ?? 0;
  const full = most > 0 && most <= LONGEST_TRIED;
  const mineNow = async (): Promise<readonly Body[]> =>
    operations.includes("list")
      ? ((await send(mine, "GET", `${at}?limit=100`)).body as Readonly<{ items: readonly Body[] }>)
          .items
      : [];

  // A list that names somebody else and not the caller, with room for one more.
  if (least !== undefined && (least < most || !full)) {
    const created = await send(mine, "POST", at, naming(others(least)));

    expect(created).toMatchObject({ status: 201 });
    expect((created.body as Body)[field]).toEqual([...others(least), CALLER]);
    if (operations.includes("read")) {
      expect(
        await send(mine, "GET", `${at}/${encodeURIComponent(String((created.body as Body)[key]))}`),
      ).toEqual({ status: 200, body: created.body });
    }

    // And the same as a row of a file: a row is a record made by whoever
    // sent the file, and is theirs to read like any other they make.
    if (operations.includes("list")) {
      const before = (await mineNow()).map((item) => item[key]);
      const filed = await sendFile(mine, at, fileOf(resource, naming(others(least))));

      // A resource that takes no file has stored none, and says so its own way.
      expect([201, 404, 405, 415, 422], `a file of ${resource}`).toContain(filed.status);
      expect(
        (await mineNow()).filter((item) => !before.includes(item[key])).map((item) => item[field]),
        `a file of ${resource}, with ${field} not naming the caller`,
      ).toEqual(filed.status === 201 ? [[...others(least), CALLER]] : []);
    }
  }
  if (full) {
    const before = await mineNow();

    expect(
      await send(mine, "POST", at, naming(others(most))),
      `POST ${at}, with ${field} full and not naming the caller`,
    ).toMatchObject({ status: 422, body: { error: "invalid", issues: [{ path: field }] } });
    if (operations.includes("list")) {
      // Not 201: a row is held to the same length, and nothing of it is stored.
      expect(
        [404, 405, 415, 422],
        `a file of ${resource}, with ${field} full and not naming the caller`,
      ).toContain((await sendFile(mine, at, fileOf(resource, naming(others(most))))).status);
      expect(await mineNow()).toEqual(before);
    }
  }
};

/** The resources a write could hand a record of away in: who reads one is said by a field a client writes. */
const handable = hiding.filter(
  ({ resource, operations }) =>
    operations.includes("update") && !signedIn(resource).includes(rulesOf(resource)["read"] ?? ""),
);

/**
 * A write that would leave a record its writer is not given is refused, at
 * the field, and writes nothing: a list that no longer names whoever writes
 * it, a record pointed at another its writer is given too. Nobody writes
 * themselves out of a record, and nobody moves one to where other callers
 * read it.
 */
const notHandedAway = async (
  repositories: Repositories,
  { resource, operations, key }: WithRules,
): Promise<void> => {
  const mine = await serving(repositories);
  const at = `/${resource}`;
  const field = rulesOf(resource)["read"] ?? "";
  const own = await readied(mine, resource);
  const created = await send(mine, "POST", at, own.bodies.create);

  expect(created).toMatchObject({ status: 201 });

  const one = `${at}/${encodeURIComponent(String((created.body as Body)[key]))}`;
  // Where the field is a list, a list without the caller; where it points, a
  // second record of the kind it points at, made by the caller and so theirs.
  const elsewhere = Array.isArray((own.bodies.create as Body)[field])
    ? [STRANGER]
    : ((await readied(mine, resource)).bodies.create as Body)[field];
  const refused = { status: 422, body: { error: "invalid", issues: [{ path: field }] } };

  expect(
    await send(mine, "PUT", one, { ...(own.bodies.replace as Body), [field]: elsewhere }),
    `PUT ${one}, with ${field} no longer the caller's`,
  ).toMatchObject(refused);
  expect(
    await send(mine, "PATCH", one, { [field]: elsewhere }),
    `PATCH ${one}, with ${field} no longer the caller's`,
  ).toMatchObject(refused);
  if (operations.includes("read")) {
    expect(await send(mine, "GET", one)).toEqual({ status: 200, body: created.body });
  }
};

/**
 * Names a record could not be found under again: storage holds some other
 * text in the place of each, or refuses it. One with U+0000 in it, half a
 * surrogate pair, one a character past the longest a record is signed
 * with, and one that begins with U+FEFF: the mark of a byte order, which the
 * embedded Postgres leaves off a column it reads back, so that the caller
 * the test calls as would be read as having made this one's records.
 */
const UNSTORABLE: readonly (readonly [string, string])[] = [
  ["has U+0000 in it", "a\u0000test"],
  ["is half a surrogate pair", "a test\ud83d"],
  ["begins with U+FEFF", `\ufeff${CALLER}`],
  ["is 513 characters long", "t".repeat(513)],
];

/** The operations of a resource that are asked as somebody: every one where its records are not everybody's, and else the writes a rule narrows. */
const askedAsSomebody = withRules.flatMap(({ resource, operations }) =>
  OPERATIONS.filter(
    (operation) =>
      operations.includes(operation) &&
      ((rulesOf(resource)["read"] ?? "all") !== "all" ||
        ((operation === "update" || operation === "delete") &&
          writeRule(resource, operation) !== "all")),
  ).map((operation) => ({ resource, operation })),
);

/** What a resource's config entry states under "records", as text that can be put in order and compared. */
const rulesInOrder = (
  rules: readonly (Readonly<Record<string, unknown>> | undefined)[],
): readonly string[] =>
  rules
    .flatMap((stated) =>
      stated === undefined
        ? []
        : [
            JSON.stringify(
              Object.entries(stated).sort(([left], [right]) => (left < right ? -1 : 1)),
            ),
          ],
    )
    .sort();

/** Whether a rule about an operation lets through a caller who holds these roles and no others. */
const letsThrough = (
  grant: (typeof ruled)[number]["grant"] | undefined,
  held: readonly string[],
): boolean =>
  grant !== undefined &&
  (typeof grant === "string" ? true : grant.some((role) => held.includes(role)));

/**
 * The resources a caller can be let write and not read, by the rules about
 * operations, where whose a record is to change is a rule too: each with the
 * roles of such a caller, and the writes those roles open. None, in a project
 * whose rules let every writer read.
 */
const writtenUnread = withRules.flatMap((entry) => {
  const granted = (operation: Operation): (typeof ruled)[number]["grant"] | undefined =>
    grants[entry.resource]?.[operation];
  // What a caller would read one by: `read`, or `list` where that is all there is.
  const reading = (["read", "list"] as const).find((operation) =>
    entry.operations.includes(operation),
  );
  const narrowed = (["update", "delete"] as const).filter(
    (operation) =>
      entry.operations.includes(operation) && writeRule(entry.resource, operation) !== "all",
  );
  // Nobody's roles, and each role by itself: enough to find a caller one
  // rule lets through and another does not, where there is one.
  const held = [[], ...roles.map((role) => [role])].find(
    (one) =>
      reading !== undefined &&
      !letsThrough(granted(reading), one) &&
      narrowed.some((operation) => letsThrough(granted(operation), one)),
  );

  return held === undefined
    ? []
    : [
        {
          ...entry,
          held,
          writes: narrowed.filter((operation) => letsThrough(granted(operation), held)),
        },
      ];
});

/** A key no record has, of the kind the key given is: another uuid, a number far past it, or longer text. */
const keyOfNone = (held: unknown): string =>
  typeof held === "number"
    ? String(held + 1_000_000)
    : /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(held))
      ? crypto.randomUUID()
      : `${String(held)}-of-no-record`;

/**
 * A caller the rules about operations let write a resource and not read it,
 * asking to write a record that is there and is not theirs to change. "You
 * may not" would tell them it is there, which is more than they could have
 * found out by asking for it. So each write is answered as the same write of
 * a record there is not, whole answer for whole answer, whatever version it
 * names.
 *
 * They are given the record where a record can say so, so that it is the
 * rule about changing it that turns them away and not the one about reading.
 */
const unreadNotTold = async (
  repositories: Repositories,
  { resource, operations, key, held, writes }: (typeof writtenUnread)[number],
): Promise<void> => {
  const shared = await sharing();
  const mine = await serving(repositories);
  // Named in the list `read` goes by, and so let change whatever goes by the
  // same list: those writes are theirs, and are not asked here.
  const refused = writes.filter(
    (operation) =>
      !shared.named(resource) || writeRule(resource, operation) !== rulesOf(resource)["read"],
  );
  const subject = shared.named(resource) && refused.length > 0 ? FRIEND : STRANGER;
  const turnedAway = subject === FRIEND ? refused : writes;
  const ask = await serving(repositories, () =>
    Promise.resolve({ kind: "identified", subject, roles: held }),
  );
  const at = `/${resource}`;
  const own = await readied(mine, resource, shared.fit);
  const created = await send(mine, "POST", at, own.bodies.create);

  expect(created).toMatchObject({ status: 201 });

  const made = (created.body as Body)[key];
  const there = `${at}/${encodeURIComponent(String(made))}`;
  const versions: readonly Readonly<Record<string, string>>[] = [
    {},
    { "if-match": "*" },
    { "if-match": NO_VERSION },
  ];
  const asked = (one: string): Promise<readonly Told[]> =>
    inTurn(
      versions.flatMap((version) => [
        ...(turnedAway.includes("update")
          ? [
              () => told(ask, "PUT", one, own.bodies.replace, version),
              () => told(ask, "PATCH", one, {}, version),
            ]
          : []),
        ...(turnedAway.includes("delete")
          ? [() => told(ask, "DELETE", one, undefined, version)]
          : []),
      ]),
    );
  // A body that is wrong, to change part of a record: every field of the
  // example holding what no field of it holds, and a body that is no object.
  // What is wrong with it is said of the record as it would become, which
  // only the record can say. Said before whose the record is was asked, "your
  // body is wrong" would be "there is such a record": a record there is not
  // is never held against a body at all.
  const misshapen = (one: string): Promise<readonly Told[]> =>
    inTurn(
      turnedAway.includes("update")
        ? [
            () =>
              told(
                ask,
                "PATCH",
                one,
                Object.fromEntries(
                  Object.keys(own.bodies.create as Body).map((name) => [name, { not: [null] }]),
                ),
              ),
            () => told(ask, "PATCH", one, []),
          ]
        : [],
    );
  const none = `${at}/${encodeURIComponent(keyOfNone(made))}`;
  const wrong = await misshapen(there);
  const answered = await asked(there);

  expect(wrong).toEqual(await misshapen(none));
  expect(wrong.map((answer) => answer.status)).toEqual(wrong.map(() => 404));
  // A body that replaces a record whole is judged before any record is looked
  // for, so what it is answered says nothing of one: the same for both, and
  // that is all that is asked of it.
  if (turnedAway.includes("update")) {
    expect(await told(ask, "PUT", there, {})).toEqual(await told(ask, "PUT", none, {}));
  }
  expect(answered).toEqual(await asked(none));
  expect(answered.map((answer) => answer.status)).toEqual(answered.map(() => 404));

  // Still there, and still what it was made as.
  if (operations.includes("read")) {
    expect(await send(mine, "GET", there)).toEqual({ status: 200, body: created.body });
  }
};

describe("which records a caller is given", () => {
  // Every group below is made of the rules the app publishes, and passes when
  // it is given none. So rules the config states and the app left out would be
  // records handed to everybody, with every test here green.
  it("is asked about every rule formation.config.json states under records, and about no other", () => {
    expect(rulesInOrder(Object.values(records))).toEqual(
      rulesInOrder((config.resources ?? []).map((resource) => resource.records)),
    );
  });

  // Skipped by name, and not left out: a resource whose records are hidden
  // and that these tests do not reach is then counted in the run as skipped,
  // and named under `vitest run --reporter verbose`.
  it.skip.each(unasked)(
    "asks nothing of %s: src/app.ts publishes no example to create a record of it from",
    () => undefined,
  );

  // The same for a resource the cases that make several records leave out.
  it.skip.each(askedLess)(
    "does not ask of %s what takes more than one record: its example holds its own key, and a second create of it is a 409",
    () => undefined,
  );

  it.each(hiding)(
    "tells a caller nothing of a record of $resource that is not theirs, in memory",
    async (entry) => notGiven(memoryRepositories(), entry),
  );

  it.each(hiding)(
    "tells a caller nothing of a record of $resource that is not theirs, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await notGiven(postgresRepositories(database.client), entry);
      }),
  );

  it.each(withRules)(
    "gives a record of $resource to whom its rules say, to read and to change, in memory",
    async (entry) => givenAsRuled(memoryRepositories(), entry),
  );

  it.each(withRules)(
    "gives a record of $resource to whom its rules say, to read and to change, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await givenAsRuled(postgresRepositories(database.client), entry);
      }),
  );

  it.each(apart)(
    "asks an update of $resource by one rule and a delete by the other, in memory",
    async (entry) => eachWriteByItsRule(memoryRepositories(), entry),
  );

  it.each(apart)(
    "asks an update of $resource by one rule and a delete by the other, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await eachWriteByItsRule(postgresRepositories(database.client), entry);
      }),
  );

  it.each(signed)(
    "writes who made a record of $resource into $field, whatever a body says, in memory",
    async (entry) => signedByItsMaker(memoryRepositories(), entry),
  );

  it.each(signed)(
    "writes who made a record of $resource into $field, whatever a body says, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await signedByItsMaker(postgresRepositories(database.client), entry);
      }),
  );

  it.each(listing)(
    "puts whoever makes a record of $resource among those it is for, in memory",
    async (entry) => madeForItsMaker(memoryRepositories(), entry),
  );

  it.each(listing)(
    "puts whoever makes a record of $resource among those it is for, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await madeForItsMaker(postgresRepositories(database.client), entry);
      }),
  );

  it.each(handable)(
    "refuses a write that would leave a record of $resource its writer is not given, in memory",
    async (entry) => notHandedAway(memoryRepositories(), entry),
  );

  it.each(handable)(
    "refuses a write that would leave a record of $resource its writer is not given, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await notHandedAway(postgresRepositories(database.client), entry);
      }),
  );

  it.each(writtenUnread)(
    "answers a caller who may write $resource and not read them as for a record there is not, in memory",
    async (entry) => unreadNotTold(memoryRepositories(), entry),
  );

  it.each(writtenUnread)(
    "answers a caller who may write $resource and not read them as for a record there is not, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await unreadNotTold(postgresRepositories(database.client), entry);
      }),
  );

  // Before anything is read: the body is empty and the key is no record's,
  // and a caller who got as far as either would be answered about that.
  it.each(
    askedAsSomebody.flatMap((asked) =>
      UNSTORABLE.map(([what, subject]) => ({ ...asked, what, subject })),
    ),
  )(
    "does not let a caller whose name $what $operation $resource",
    async ({ resource, operation, subject }) => {
      expect(
        await attempt(await serving(memoryRepositories(), calling(subject)), resource, operation),
      ).toEqual(NOT_THEIRS);
    },
  );
});

// ---- A record's state, and the moves between its words ------------------------
//
// A schema can say that a field is a record's state: which of its words a
// record starts as (its default), and which word may follow which
// ("x-formation-moves"). The routes hold every write to that. A create stores
// the word a record starts as and no other, from a body and from a row of a
// file. A replace and a revise change the word only by a move the schema
// lists, and any other is answered 409 with the words that may follow the one
// the record holds. formation.config.json can ask a role for a move besides
// ("moves", by the word moved to).
//
// These are asked of what `src/app.ts` publishes, as the rules above are, so
// a resource given a state tomorrow is held to it without a line changing
// here. What the cases cannot know is what a state means in your project:
// that an approved record is no longer changed, say. The moves hold one
// field, and tests of the rest are yours to write beside these.

type Stated = Readonly<{
  resource: string;
  field: string;
  start: string;
  words: readonly string[];
  follows: readonly Readonly<{ from: string; to: readonly string[] }>[];
  may: readonly Readonly<{ to: string; grant: unknown }>[];
}>;

/**
 * Every resource with a field that is a record's state, as the app publishes
 * it. `src/app.ts` has a `moves` only where some schema lists moves, so a
 * name imported from it would not compile in a project with none: the module
 * is asked whether it has one.
 */
const stating: readonly Stated[] =
  (published as Readonly<{ moves?: readonly Stated[] }>).moves ?? [];

/** The words that may follow one: none, for a word the schema lists nothing under. */
const followsOf = (stated: Stated, word: string): readonly string[] =>
  stated.follows.find(({ from }) => from === word)?.to ?? [];

/** What a write is answered that asks for a word that does not follow the one a record holds. */
const notAMove = (stated: Stated, from: string): Answer => ({
  status: 409,
  body: { error: "not_a_move", field: stated.field, from, moves: followsOf(stated, from) },
});

/** What a create is answered that names any word but the one a record starts as. */
const notTheStart = (stated: Stated): string => `A new record starts as "${stated.start}"`;

/**
 * Each of them that has an example to create a record from, with what can be
 * done to it. One with no example is asked nothing, and is a skipped case of
 * its own below.
 */
const moving = stating.flatMap((stated) => {
  const example = everyExample.find((one) => one.resource === stated.resource);

  return example === undefined || !example.operations.includes("create")
    ? []
    : [
        {
          ...stated,
          operations: example.operations,
          key: example.key,
          // One record and no more: a second create of the same body is a 409,
          // or there are fewer values to tell records apart by than a walk takes.
          once:
            example.key in (example.bodies.create as Body) ||
            !takesMany(
              example,
              stated.words.length + stated.follows.flatMap(({ to }) => to).length,
            ),
        },
      ];
});

type Moving = (typeof moving)[number];

/** A record a case made: where it is, and what it holds in the fields a unique constraint is on, which a replace of it keeps. */
type Brought = Readonly<{ one: string; own: Body }>;

const changing = moving.filter(({ operations }) => operations.includes("update"));

/**
 * Every property of every JSON Schema the config names, read from the files. A
 * schema written in Zod is not read here.
 */
const propertiesInSchemas = (config.resources ?? []).flatMap((resource) => {
  if (resource.schema === undefined || !resource.schema.endsWith(".json")) return [];

  const schema = JSON.parse(
    readFileSync(new URL(`../${resource.schema}`, import.meta.url), "utf8").replace(/^\uFEFF/, ""),
  ) as Readonly<{ properties?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }>;

  return Object.entries(schema.properties ?? {});
});

/**
 * The fields a JSON Schema the config names gives moves, read from the files:
 * the field, the word a record starts as, and what may follow each word. It
 * is `stating` counted a second way, for the reason `stated` is `ruled`
 * counted again: every group below is made of what the app publishes, and
 * passes when it publishes nothing. A schema written in Zod is not read
 * here, so this is every one that can be, and not every one there is.
 */
const statedInSchemas = propertiesInSchemas.flatMap(([field, property]) => {
  const listed = property["x-formation-moves"];

  return listed === undefined
    ? []
    : [
        {
          field,
          start: property["default"],
          follows: Object.entries(listed as Readonly<Record<string, readonly string[]>>)
            .filter(([, to]) => to.length > 0)
            .map(([from, to]) => ({ from, to })),
        },
      ];
});

/** A field's moves as text that can be compared, whatever order its words were listed in. */
const movesAsText = (
  stated: Readonly<{ field: string; start: unknown; follows: Stated["follows"] }>,
): string =>
  JSON.stringify([
    stated.field,
    stated.start,
    [...stated.follows.map(({ from, to }) => JSON.stringify([from, to]))].sort(),
  ]);

/** Every grant on a move, as text that can be put in order and compared. */
const moveGrantsInOrder = (
  all: readonly (readonly (readonly [string, unknown])[])[],
): readonly string[] =>
  [...all.flatMap((may) => may.map(([to, grant]) => JSON.stringify([to, grant])))].sort();

/** What an update of a resource asks of its caller, as the app publishes it. */
const updateGrant = (resource: string): unknown =>
  (grants as Readonly<Record<string, Readonly<Partial<Record<string, unknown>>> | undefined>>)[
    resource
  ]?.["update"];

/**
 * A way from the word a record starts as to a word that `to` may follow:
 * each word on it, the first being where a record starts. None, where no
 * moves lead to such a word.
 */
const wayTo = (stated: Stated, to: string): readonly string[] | undefined => {
  const last = (way: readonly string[]): string => way[way.length - 1] ?? stated.start;
  const reach = (
    ways: readonly (readonly string[])[],
    seen: readonly string[],
  ): readonly string[] | undefined => {
    const found = ways.find((way) => followsOf(stated, last(way)).includes(to));
    const further = ways.flatMap((way) =>
      followsOf(stated, last(way))
        .filter((word) => !seen.includes(word))
        .map((word) => [...way, word]),
    );

    return found !== undefined
      ? found
      : further.length === 0
        ? undefined
        : reach(further, [...seen, ...further.map(last)]);
  };

  return reach([[stated.start]], [stated.start]);
};

/**
 * Every move the config asks roles for, with a way to the word it is made
 * from, and whether these tests can ask as somebody an update lets through
 * who holds none of those roles. That is everybody known, where an update
 * asks only that; and whoever holds another of its roles, where it asks one.
 */
const granted = changing.flatMap((entry) =>
  entry.may.flatMap(({ to, grant }) => {
    if (!Array.isArray(grant)) return [];

    const lacking = grant as readonly string[];
    const update = updateGrant(entry.resource);
    const left: readonly string[] = roles.filter((role) => !lacking.includes(role));

    return [
      {
        ...entry,
        to,
        lacking,
        way: wayTo(entry, to),
        through: !Array.isArray(update) || left.some((role) => update.includes(role)),
      },
    ];
  }),
);

const askedOfARole = granted.filter(({ way, through }) => way !== undefined && through);

/** The caller the tests ask as, without the roles named. */
const without =
  (lacking: readonly string[]): Identify =>
  () =>
    Promise.resolve({
      kind: "identified",
      subject: CALLER,
      roles: roles.filter((role) => !lacking.includes(role)),
    });

/** Those whose records are not every caller's to change: where a 409 could tell of one. */
const movingAndRuled = changing.filter(
  ({ resource }) =>
    withRules.some((one) => one.resource === resource) && writeRule(resource, "update") !== "all",
);

/** One thing after another: a record has one state, and each write is asked of the one before. */
const eachInTurn = <Value>(
  values: readonly Value[],
  each: (value: Value) => Promise<void>,
): Promise<void> =>
  values.reduce<Promise<void>>(async (previous, value) => {
    await previous;
    await each(value);
  }, Promise.resolve());

/**
 * A create that names any word but the one a record starts as is refused, at
 * the field, and stores nothing: from a body, and from a row of a file where
 * the resource's example can be written as one.
 */
const startedWhereItStarts = async (repositories: Repositories, entry: Moving): Promise<void> => {
  const ask = await serving(repositories);
  const example = await readied(ask, entry.resource);
  const at = `/${entry.resource}`;
  const naming = (word: string): Body => ({
    ...(example.bodies.create as Body),
    [entry.field]: word,
  });
  // Whether the example can be sent as a file at all is asked of an app of its
  // own, in memory, so that nothing is stored here by the asking. A body that
  // holds what a cell cannot is refused for that, and says nothing of states.
  const elsewhere = await serving(memoryRepositories());
  const there = await readied(elsewhere, entry.resource);
  const filed =
    (await sendFile(elsewhere, at, fileOf(entry.resource, there.bodies.create))).status === 201;

  await eachInTurn(
    entry.words.filter((word) => word !== entry.start),
    async (word) => {
      expect(await send(ask, "POST", at, naming(word)), `POST ${at}, as ${word}`).toEqual({
        status: 422,
        body: {
          error: "invalid",
          issues: [{ path: entry.field, message: notTheStart(entry) }],
        },
      });
      if (filed) {
        // The header is row 1 of a file, and its one record row 2.
        expect(
          await sendFile(ask, at, fileOf(entry.resource, naming(word))),
          `a file to ${at}, as ${word}`,
        ).toEqual({
          status: 422,
          body: {
            error: "invalid",
            issues: [{ row: 2, path: entry.field, message: notTheStart(entry) }],
            total: 1,
          },
        });
      }
    },
  );
  if (entry.operations.includes("list")) {
    expect(await send(ask, "GET", at)).toEqual({ status: 200, body: { items: [], total: 0 } });
  }
  // And the word a record starts as is stored, named or not.
  expect(await send(ask, "POST", at, naming(entry.start))).toMatchObject({
    status: 201,
    body: { [entry.field]: entry.start },
  });
};

/**
 * The words a record can come to hold, each as a way there from the word a
 * record starts as. The first is that word alone.
 */
const reached = (stated: Stated): readonly (readonly string[])[] =>
  stated.words.flatMap((word) => {
    const way = word === stated.start ? [] : wayTo(stated, word);

    return way === undefined ? [] : [[...(word === stated.start ? [] : way), word]];
  });

/**
 * A record's state held to the moves its schema lists, at every word a record
 * can come to hold. A record is brought to the word by the moves that lead
 * there. Every word that does not follow it is then asked for, by a replace
 * and by a revise, and each is answered 409 with the words that do. Then each
 * word that does follow is asked for, of a record of its own, and stored.
 *
 * Every word, and not one walk: a walk goes one way at a fork, and a move the
 * handlers allowed from a word off it would be asked by nothing.
 *
 * Where the example holds its own key there is one record to ask (see
 * `madeOnce`), so that one is walked as far as the moves lead, and what is
 * off its way is not asked. Such a resource is a skipped case of its own.
 */
const movedAsListed = async (repositories: Repositories, entry: Moving): Promise<void> => {
  const ask = await serving(repositories);
  const example = await readied(ask, entry.resource);
  const replacing = (word: string, own: Body): Body => ({
    ...(example.bodies.replace as Body),
    ...own,
    [entry.field]: word,
  });
  /** A record of its own, brought to the last word of a way by the moves on it. */
  const brought = async (way: readonly string[]): Promise<Brought> => {
    const created = await another(ask, example);

    expect(created).toMatchObject({ status: 201, body: { [entry.field]: entry.start } });

    const one = `/${entry.resource}/${encodeURIComponent(String((created.body as Body)[entry.key]))}`;

    await eachInTurn(way.slice(1), async (word) => {
      expect(
        await send(ask, "PATCH", one, { [entry.field]: word }),
        `${one}, on the way, to ${word}`,
      ).toMatchObject({ status: 200, body: { [entry.field]: word } });
    });
    return { one, own: heldAlone(example, created.body) };
  };
  /** What is asked of a record that holds a word, short of moving it. */
  const held = async ({ one, own }: Brought, from: string): Promise<void> => {
    const listed = followsOf(entry, from);

    await eachInTurn(
      entry.words.filter((word) => word !== from && !listed.includes(word)),
      async (word) => {
        expect(
          await send(ask, "PUT", one, replacing(word, own)),
          `PUT ${one}, from ${from} to ${word}`,
        ).toEqual(notAMove(entry, from));
        expect(
          await send(ask, "PATCH", one, { [entry.field]: word }),
          `PATCH ${one}, from ${from} to ${word}`,
        ).toEqual(notAMove(entry, from));
      },
    );
    // Nothing of what was refused was written, and a write that leaves the
    // word as it is goes through in any state.
    expect(
      await send(ask, "PATCH", one, { [entry.field]: from }),
      `PATCH ${one}, staying ${from}`,
    ).toMatchObject({ status: 200, body: { [entry.field]: from } });
  };
  /** A listed move, made. By a revise and by a replace in turn, so that both make one. */
  const moved = async (
    { one, own }: Brought,
    from: string,
    next: string,
    revise: boolean,
  ): Promise<void> => {
    expect(
      revise
        ? await send(ask, "PATCH", one, { [entry.field]: next })
        : await send(ask, "PUT", one, replacing(next, own)),
      `${revise ? "PATCH" : "PUT"} ${one}, from ${from} to ${next}`,
    ).toMatchObject({ status: 200, body: { [entry.field]: next } });
  };
  /** The one record there is, walked: at each word, to the first word that follows and was not held yet. */
  const walked = async (one: Brought, from: string, been: readonly string[]): Promise<void> => {
    await held(one, from);

    const next = followsOf(entry, from).find((word) => !been.includes(word));

    if (next === undefined) return;

    await moved(one, from, next, been.length % 2 === 1);
    await walked(one, next, [...been, next]);
  };

  if (entry.once) {
    await walked(await brought([entry.start]), entry.start, [entry.start]);
    return;
  }

  await eachInTurn(reached(entry), async (way) => {
    const from = way[way.length - 1] ?? entry.start;
    const one = await brought(way);

    await held(one, from);
    await eachInTurn(
      followsOf(entry, from).map((next, index) => ({ next, index })),
      async ({ next, index }) =>
        // The record asked above makes the first move, and each other is made
        // by a record brought here for it: a record that moved is elsewhere.
        moved(index === 0 ? one : await brought(way), from, next, (way.length + index) % 2 === 0),
    );
  });
};

/**
 * A move the config asks roles for, asked by a caller an update lets through
 * who holds none of them: refused, by a replace and by a revise, and the
 * record is where it was. Then made by a caller who holds one.
 */
const moveAsksItsRole = async (
  repositories: Repositories,
  entry: (typeof askedOfARole)[number],
): Promise<void> => {
  const all = await serving(repositories);
  const less = await serving(repositories, without(entry.lacking));
  const example = await readied(all, entry.resource);
  const created = await send(all, "POST", `/${entry.resource}`, example.bodies.create);

  expect(created).toMatchObject({ status: 201 });

  const one = `/${entry.resource}/${encodeURIComponent(String((created.body as Body)[entry.key]))}`;
  const [, ...way] = entry.way ?? [];
  const from = way[way.length - 1] ?? entry.start;

  // To the word the move is made from, as somebody who may make every move.
  await eachInTurn(way, async (word) => {
    expect(
      await send(all, "PATCH", one, { [entry.field]: word }),
      `${one}, to ${word}`,
    ).toMatchObject({ status: 200 });
  });
  expect(
    await send(less, "PATCH", one, { [entry.field]: entry.to }),
    `PATCH ${one}, to ${entry.to}, without ${entry.lacking.join(", ")}`,
  ).toEqual(NOT_THEIRS);
  expect(
    await send(less, "PUT", one, { ...(example.bodies.replace as Body), [entry.field]: entry.to }),
    `PUT ${one}, to ${entry.to}, without ${entry.lacking.join(", ")}`,
  ).toEqual(NOT_THEIRS);
  // It is the move that was refused, and not the caller: the same caller
  // writes the record where it leaves the word as it is.
  expect(
    await send(less, "PATCH", one, { [entry.field]: from }),
    `PATCH ${one}, staying ${from}, without ${entry.lacking.join(", ")}`,
  ).toMatchObject({ status: 200, body: { [entry.field]: from } });
  expect(await send(all, "PATCH", one, { [entry.field]: entry.to })).toMatchObject({
    status: 200,
    body: { [entry.field]: entry.to },
  });
};

/**
 * Somebody else's record, asked to move by a caller it is not theirs to
 * change. What they are answered is what they are answered for a write that
 * leaves the word as it is: that the record is not theirs, or that there is
 * none. Never a 409, which would tell them the word it holds and what may
 * follow it.
 */
const notToldOfAMove = async (repositories: Repositories, entry: Moving): Promise<void> => {
  const mine = await serving(repositories);
  const theirs = await serving(repositories, calling(STRANGER));
  const example = await readied(mine, entry.resource);
  const created = await send(mine, "POST", `/${entry.resource}`, example.bodies.create);

  expect(created).toMatchObject({ status: 201 });

  const one = `/${entry.resource}/${encodeURIComponent(String((created.body as Body)[entry.key]))}`;
  const replacing = (word: string): Body => ({
    ...(example.bodies.replace as Body),
    [entry.field]: word,
  });
  const revised = await send(theirs, "PATCH", one, { [entry.field]: entry.start });
  const replaced = await send(theirs, "PUT", one, replacing(entry.start));

  // Refused for whose it is, or the comparisons below say nothing.
  expect([403, 404], `PATCH ${one}, as somebody else`).toContain(revised.status);
  expect([403, 404], `PUT ${one}, as somebody else`).toContain(replaced.status);
  await eachInTurn(
    entry.words.filter((word) => word !== entry.start),
    async (word) => {
      expect(
        await send(theirs, "PATCH", one, { [entry.field]: word }),
        `PATCH ${one}, to ${word}, as somebody else`,
      ).toEqual(revised);
      expect(
        await send(theirs, "PUT", one, replacing(word)),
        `PUT ${one}, to ${word}, as somebody else`,
      ).toEqual(replaced);
    },
  );
};

describe("a record's state, and the moves between its words", () => {
  // Every group below is made of the moves the app publishes, and passes when
  // it is given none. So moves a schema lists and the app left out would be a
  // state anybody may write over, with every test here green.
  it("is asked about every field a JSON Schema of formation.config.json gives moves", () => {
    // The word a record starts as is compared where the property states its
    // own default. One that takes it from a schema it refers to is read by
    // formation and not by the few lines above, which follow no reference.
    expect(
      statedInSchemas
        .filter(
          (said) =>
            !stating.some(
              (one) =>
                movesAsText({ ...one, start: said.start === undefined ? undefined : one.start }) ===
                movesAsText(said),
            ),
        )
        .map(movesAsText),
    ).toEqual([]);
  });

  it("is asked about every grant formation.config.json states under moves, and about no other", () => {
    expect(
      moveGrantsInOrder(stating.map(({ may }) => may.map(({ to, grant }) => [to, grant] as const))),
    ).toEqual(
      moveGrantsInOrder(
        (config.resources ?? []).map((resource) => Object.entries(resource.moves ?? {})),
      ),
    );
  });

  // Skipped by name, and not left out: see the same over the record rules.
  it.skip.each(
    stating
      .filter(({ resource }) => !moving.some((one) => one.resource === resource))
      .map(({ resource }) => resource),
  )(
    "asks nothing of the state of %s: src/app.ts publishes no example to create a record of it from",
    () => undefined,
  );

  it.skip.each(granted.filter((entry) => !askedOfARole.includes(entry)))(
    "does not ask whether a move of $resource to $to takes its role: no moves lead there from where a record starts, or an update asks the same role",
    () => undefined,
  );

  it.each(moving)(
    "does not let a record of $resource start as any word but the one its schema says, in memory",
    async (entry) => startedWhereItStarts(memoryRepositories(), entry),
  );

  it.each(moving)(
    "does not let a record of $resource start as any word but the one its schema says, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await startedWhereItStarts(postgresRepositories(database.client), entry);
      }),
  );

  it.skip.each(changing.filter(({ once }) => once).map(({ resource }) => resource))(
    "asks of the state of %s only the words one record passes through: its example makes one record, or too few for one to each word",
    () => undefined,
  );

  it.each(changing)(
    "changes the state of a record of $resource only by a move its schema lists, in memory",
    async (entry) => movedAsListed(memoryRepositories(), entry),
  );

  it.each(changing)(
    "changes the state of a record of $resource only by a move its schema lists, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await movedAsListed(postgresRepositories(database.client), entry);
      }),
  );

  it.each(askedOfARole)(
    "asks the role a move of $resource to $to takes, besides what an update takes, in memory",
    async (entry) => moveAsksItsRole(memoryRepositories(), entry),
  );

  it.each(askedOfARole)(
    "asks the role a move of $resource to $to takes, besides what an update takes, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await moveAsksItsRole(postgresRepositories(database.client), entry);
      }),
  );

  it.each(movingAndRuled)(
    "says nothing of a move of $resource to a caller the record is not theirs to change, in memory",
    async (entry) => notToldOfAMove(memoryRepositories(), entry),
  );

  it.each(movingAndRuled)(
    "says nothing of a move of $resource to a caller the record is not theirs to change, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await notToldOfAMove(postgresRepositories(database.client), entry);
      }),
  );
});

// ---- A value no two records share ---------------------------------------------
//
// A schema can say that no two records have one value in a field, or one in a
// field and others together ("x-formation-unique"). A write that would make two
// is answered 422, at the field that says so, and stores nothing. In Postgres a
// unique constraint keeps it, and in memory each repository looks before it
// stores, so both are asked.

/** What a write is answered that would make two records of one value. The words are the service's. */
const takenAt = (field: string): Answer => ({
  status: 422,
  body: { error: "invalid", issues: [{ path: field, message: expect.any(String) as unknown }] },
});

/**
 * Each constraint a record can be made to run into: its resource has an example to
 * create, and the example holds a value in every field the constraint is on,
 * but for who made the record, which the server writes.
 *
 * Not one that holds only where a smaller one of the same resource does: a name
 * unique alone is taken before the same name within a team is asked about.
 */
const colliding = soles.flatMap((sole) => {
  const example = everyExample.find((one) => one.resource === sole.resource);
  const body = (example?.bodies.create ?? {}) as Body;
  const given = sole.on.filter((name) => !signedIn(sole.resource).includes(name));

  return example === undefined ||
    !example.operations.includes("create") ||
    !given.every((name) => (body[name] ?? null) !== null) ||
    solesOf(sole.resource).some(
      (other) => other.field !== sole.field && other.on.every((name) => sole.on.includes(name)),
    )
    ? []
    : [{ ...sole, given, operations: example.operations, key: example.key }];
});

/** The constraints that are in a JSON Schema the config names, read from the files: `soles` counted a second way. */
const solesInSchemas = propertiesInSchemas.flatMap(([field, property]) => {
  const said = property["x-formation-unique"];

  return said === undefined
    ? []
    : [JSON.stringify([...(Array.isArray(said) ? (said as readonly string[]) : []), field])];
});

/**
 * One value, asked for twice: by a create, and by each write the resource has of a
 * record that was made with another. And a record keeps its own.
 */
const heldApart = async (
  repositories: Repositories,
  { resource, field, given, operations, key }: (typeof colliding)[number],
): Promise<void> => {
  const ask = await serving(repositories);
  const example = await readied(ask, resource);
  const at = `/${resource}`;
  const body = example.bodies.create as Body;
  const first = await send(ask, "POST", at, body);

  expect(first).toMatchObject({ status: 201 });

  const one = `${at}/${encodeURIComponent(String((first.body as Body)[key]))}`;
  const same = Object.fromEntries(given.map((name) => [name, body[name]]));
  // Apart in every other constraint the resource has, so that this one is what
  // refuses it.
  const beside = { ...body, ...(await setApart(ask, example, 0)) };
  const count = async (): Promise<unknown> =>
    operations.includes("list")
      ? ((await send(ask, "GET", at)).body as Readonly<{ total: number }>).total
      : undefined;
  const before = await count();

  expect(await send(ask, "POST", at, { ...beside, ...same }), `POST ${at}`).toEqual(takenAt(field));
  expect(await count(), `${at}, after a create that was refused`).toBe(before);

  if (!operations.includes("update")) return;

  // Its own value is no other record's.
  expect(await send(ask, "PUT", one, body), `PUT ${one}, as it is`).toMatchObject({ status: 200 });
  expect(await send(ask, "PATCH", one, same), `PATCH ${one}, as it is`).toMatchObject({
    status: 200,
  });

  const second = await send(ask, "POST", at, beside);

  expect(second, `POST ${at}, with values of its own`).toMatchObject({ status: 201 });

  // A field that says who a record is for stays as it was made, and a write
  // that changes it is refused for that.
  const stays = rulesOf(resource)["read"] ?? "all";

  if (given.includes(stays) && beside[stays as keyof typeof beside] !== same[stays]) return;

  const other = `${at}/${encodeURIComponent(String((second.body as Body)[key]))}`;
  // A key its client chose is in the body of a replace, and is the record's.
  const keyed = key in body ? { [key]: (second.body as Body)[key] } : {};

  expect(
    await send(ask, "PUT", other, { ...beside, ...same, ...keyed }),
    `PUT ${other}, with the value of another`,
  ).toEqual(takenAt(field));
  expect(
    await send(ask, "PATCH", other, same),
    `PATCH ${other}, with the value of another`,
  ).toEqual(takenAt(field));
  if (operations.includes("read")) {
    expect(await send(ask, "GET", other), `${other}, after what was refused`).toEqual({
      status: 200,
      body: second.body,
    });
  }
};

/** Those a record may be made without a value for: the field is not among those the validator refuses to have left out. */
const lackable = colliding.filter(
  ({ resource, field }) =>
    !everyExample
      .filter((one) => one.resource === resource)
      .some(({ refused }) => refused.some((one) => one.field === field && one.that === "left out")),
);

/**
 * Any number of records may have nothing in a field that is unique. One that
 * takes a default when it is left out is never without, and is held to that.
 */
const lackingIt = async (
  repositories: Repositories,
  { resource, field }: (typeof lackable)[number],
): Promise<void> => {
  const ask = await serving(repositories);
  const example = await readied(ask, resource);
  const without = (body: unknown): Body =>
    Object.fromEntries(Object.entries(body as Body).filter(([name]) => name !== field));
  const lacks = await example
    .accepted(without(example.bodies.create))
    .then((accepted) => ((accepted as Body)[field] ?? null) === null);

  const at = `/${resource}`;
  const first = await send(ask, "POST", at, without(example.bodies.create));

  expect(first).toMatchObject({ status: 201 });
  if (!lacks) {
    expect((first.body as Body)[field] ?? null, `${field}, by default`).not.toBeNull();
    return;
  }
  expect(
    await send(
      ask,
      "POST",
      at,
      without({ ...(example.bodies.create as Body), ...(await setApart(ask, example, 0)) }),
    ),
    `POST ${at}, a second with no ${field}`,
  ).toMatchObject({ status: 201 });
};

describe("a value no two records share", () => {
  // Made of what the app publishes, and passes when it is given none: see the
  // same over the record rules.
  it("is asked about every field a JSON Schema of formation.config.json says is unique", () => {
    const held = soles.map(({ on }) => JSON.stringify(on));
    const alike = (all: readonly string[], one: string): number =>
      all.filter((other) => other === one).length;

    // Counted and not only looked for: two resources may each have a unique "code".
    expect(
      solesInSchemas.filter(
        (said, at, all) => alike(all.slice(0, at + 1), said) > alike(held, said),
      ),
    ).toEqual([]);
  });

  it.skip.each(
    soles.filter(
      (sole) =>
        !colliding.some((one) => one.resource === sole.resource && one.field === sole.field),
    ),
  )(
    "does not ask whether $field of $resource is unique: src/app.ts publishes no example that holds a value of it, or a smaller constraint is told first",
    () => undefined,
  );

  it.each(colliding)(
    "refuses a $field of $resource that is taken, at the field, in memory",
    async (entry) => heldApart(memoryRepositories(), entry),
  );

  it.each(colliding)(
    "refuses a $field of $resource that is taken, at the field, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await heldApart(postgresRepositories(database.client), entry);
      }),
  );

  it.each(lackable)(
    "lets any number of $resource have no $field, where one may, in memory",
    async (entry) => lackingIt(memoryRepositories(), entry),
  );

  it.each(lackable)(
    "lets any number of $resource have no $field, where one may, in a Postgres its own migrations set up",
    (entry) =>
      inDatabase(async (database) => {
        await migrate(database, "migrations");
        await lackingIt(postgresRepositories(database.client), entry);
      }),
  );
});

// ---- A header that says who is calling, sent twice ----------------------------
//
// Whatever finds out who is calling (`src/auth.ts`) is handed a way to read a
// request's headers, and that way is the app's own: each resource's routes
// and the app's `/whoami` make it, out of the web framework underneath. What
// it has to get right is a header that arrives twice. Behind a proxy that
// adds its header where it should have written over the caller's, one of the
// two is the caller's own, and a framework left to itself hands over the
// first, or the two joined by a comma. So a header sent twice is read as one
// that was not sent.
//
// It is asked over a socket, with the header lines written out one by one,
// because that is the only place two lines are still two: `fetch` joins them
// before they leave, and a request made in process never had lines at all.

/**
 * The headers a way of finding out who is calling reads: a certificate's
 * subject, the proxy's verdict on it and its issuer, and a token. The first
 * three are made up, since which headers those are is a setting. The reading
 * is the same for any name.
 */
const SAYING_WHO: readonly string[] = [
  "x-test-client-subject",
  "x-test-client-verified",
  "x-test-client-issuer",
  "authorization",
];

/** One value, with commas in it as a certificate's subject has: not two values. */
const ONE_VALUE = "CN=TEST.A.0000000001,OU=One, OU=Two,C=US";

/**
 * Takes a caller for whoever one header names, with every role, and for
 * nobody when it reads none. What it reads with is the app's, which is what
 * these cases are about.
 */
const namedBy =
  (name: string): Identify =>
  (header) => {
    const said = header(name);

    return Promise.resolve(
      said === undefined ? { kind: "anonymous" } : { kind: "identified", subject: said, roles },
    );
  };

/**
 * Starts the app for one test and returns a way to ask it with header lines
 * exactly as given: a name, its value, the next name. Each request is on a
 * connection of its own, which the server is asked to close.
 */
const servingLines = async (
  identify: Identify,
): Promise<(path: string, lines: readonly string[]) => Promise<Answer>> => {
  const listening = await listen(
    createApp(memoryRepositories(), undefined, identify, unrecorded),
    LOCAL,
  );

  onTestFinished(() => listening.close());

  return (path, lines) =>
    new Promise<Answer>((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port: listening.port,
          path,
          agent: false,
          // Given as lines, nothing is added to them: the one header a
          // server will not do without is written here.
          headers: ["Host", `127.0.0.1:${listening.port}`, ...lines],
        },
        (response) => {
          text(response).then(
            (body) => resolve({ status: response.statusCode ?? 0, body: read(body) }),
            reject,
          );
        },
      )
        .once("error", reject)
        .end();
    });
};

/**
 * Every route that is not open to anyone and is asked without a body, with
 * the address it is asked at. The key names no record, which is beside the
 * point. All of them, in every resource: each resource's routes are a module
 * of their own, with a reader of headers of their own.
 */
const closed = ruled
  .filter(
    ({ operation, grant }) => grant !== "anyone" && (operation === "list" || operation === "read"),
  )
  .map(({ resource, operation }) => ({
    resource,
    at: ASKED[operation].one ? `/${resource}/00000000-0000-4000-8000-000000000000` : `/${resource}`,
  }));

/** What a route that is not open answers a caller it takes for nobody. */
const REFUSED: Answer = { status: 401, body: { error: "unauthenticated" } };

/** What the app answers of a caller it takes for nobody, asked who they are. */
const ANONYMOUS_BODY = { kind: "anonymous" };

// For as long as the app answers who is calling: a project whose routes are
// open reads no header to find that out, and has nothing here to get wrong.
describe.skipIf(callerPath === undefined)("a header that says who is calling", () => {
  it.each(SAYING_WHO)("is read whole when %s is sent once, commas and all", async (name) => {
    const ask = await servingLines(namedBy(name));

    expect(await ask(callerPath ?? "", [name, ONE_VALUE])).toEqual({
      status: 200,
      body: { kind: "identified", subject: ONE_VALUE, roles },
    });
  });

  it.each(SAYING_WHO)("names nobody when %s is sent twice", async (name) => {
    const ask = await servingLines(namedBy(name));

    // The caller's own first, and what a proxy added after it.
    expect(await ask(callerPath ?? "", [name, "somebody else", name, ONE_VALUE])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
    // The same thing twice is still two: nothing is believed for being said again.
    expect(await ask(callerPath ?? "", [name, ONE_VALUE, name, ONE_VALUE])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
  });

  it.each(SAYING_WHO)(
    "names nobody when %s is sent twice under names cased differently",
    async (name) => {
      const ask = await servingLines(namedBy(name));
      const shouted = name.toUpperCase();

      expect(await ask(callerPath ?? "", [shouted, ONE_VALUE])).toEqual({
        status: 200,
        body: { kind: "identified", subject: ONE_VALUE, roles },
      });
      expect(await ask(callerPath ?? "", [shouted, "somebody else", name, ONE_VALUE])).toEqual({
        status: 200,
        body: { kind: "anonymous" },
      });
    },
  );

  // The routes of a resource make their own way of reading a header, apart
  // from the app's and from one another's: every resource with a route that
  // is not open to anyone is held to the same answer.
  it.skipIf(closed.length === 0).each(SAYING_WHO)(
    "is refused by every resource's own routes when %s is sent twice, and let through when once",
    async (name) => {
      const ask = await servingLines(namedBy(name));
      const answers = await Promise.all(
        closed.map(async ({ resource, at }) => ({
          resource,
          once: (await ask(at, [name, ONE_VALUE])).status,
          twice: await ask(at, [name, "somebody else", name, ONE_VALUE]),
          mixed: await ask(at, [name.toUpperCase(), ONE_VALUE, name, ONE_VALUE]),
        })),
      );

      expect(answers.filter(({ once }) => once === 401 || once === 403)).toEqual([]);
      expect(answers.map(({ resource, twice, mixed }) => ({ resource, twice, mixed }))).toEqual(
        closed.map(({ resource }) => ({ resource, twice: REFUSED, mixed: REFUSED })),
      );
    },
  );
});

// ---- A request too long to be believed, and a header that is not plain text ---
//
// Two more ways for the header lines the app reads to say less than the
// request did, each found by sending one.
//
// A Node may keep a bounded number of a request's header lines and drop the
// rest without a word (22.14 does). A caller behind a proxy that adds its headers after the
// caller's own sends a subject of their choosing, then filler, and the
// proxy's lines fall past the bound: what Node hands over holds the name
// once, and it is the caller's. So the app believes no header of a request
// that arrives with a hundred lines or more (`HEADER_LINES` in the generated
// routes and in `src/app.ts`), which is far under where a Node starts dropping
// lines or refusing the request (22.23 and 26.13 refuse one of more than a
// thousand), and far over what a browser and a proxy send between them.
//
// And a header's bytes arrive as one character each, so a byte above ASCII is
// a character JavaScript has opinions about: 0xA0 is a no-break space, which
// trimming takes off. A value that holds one is not read at all.
//
// These are written to the socket byte for byte, so that the count is the
// count: an HTTP client adds lines of its own.

/** The app's limit, which it does not export: `HEADER_LINES` in `src/app.ts`. */
const HEADER_LINES = 100;

/**
 * Far past where a Node stops keeping lines (22.14 kept 1,023 of them) or
 * refuses the request itself (22.23 and 26.13, past a thousand), and still
 * under the size any of them refuses a request for.
 */
const FAR_PAST = 2000;

/**
 * The status of a server's own refusal of a request with more header lines
 * than it reads, which the app is never asked about and never answers with
 * itself. What follows the head is the framework's: nothing from Node's own
 * server, a body of its own from Fastify.
 */
const UNREAD = 431;

/**
 * An answer to a request far past the limit, with a server's own refusal of
 * it taken for `otherwise`.
 *
 * Such a request comes to that refusal or to the app's own answer, and which
 * is the Node's to say. One that kept the first lines and dropped the rest
 * hands the app something that looks whole, and it is the app's count that
 * makes its sender nobody. That it is one of the two, and never the caller's
 * choice of somebody else, is what is tested.
 */
const orUnread = (answer: Answer, otherwise: Answer): Answer =>
  answer.status === UNREAD ? otherwise : answer;

/**
 * Starts the app for one test and returns a way to ask it with a request
 * written out whole: a `GET`, then exactly the header lines given, each a
 * name and a value, as bytes (a character up to 0xFF is that byte).
 *
 * It is asked in HTTP/1.0, so that the answer's body is whatever follows its
 * head and the server closes the connection after it, with nothing to decode
 * and no line added here to ask for that.
 */
const servingBytes = async (
  identify: Identify,
): Promise<(path: string, lines: readonly (readonly [string, string])[]) => Promise<Answer>> => {
  const listening = await listen(
    createApp(memoryRepositories(), undefined, identify, unrecorded),
    LOCAL,
  );

  onTestFinished(() => listening.close());

  return (path, lines) =>
    new Promise<Answer>((resolve, reject) => {
      const socket = connect(listening.port, "127.0.0.1");

      socket.once("error", reject);
      text(socket).then((answer) => {
        const [head = "", ...body] = answer.split("\r\n\r\n");

        resolve({ status: Number(head.split(" ")[1]), body: read(body.join("\r\n\r\n")) });
      }, reject);
      socket.write(
        Buffer.from(
          `GET ${path} HTTP/1.0\r\n${lines.map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n`,
          "latin1",
        ),
      );
    });
};

/**
 * A request's header lines, so many of them in all: the one a server asks
 * for, then `first`, then filler, then `last`. What a caller writes goes
 * first and what a proxy adds goes last, which is the order that matters.
 */
const linesOf = (
  total: number,
  first: readonly (readonly [string, string])[],
  last: readonly (readonly [string, string])[] = [],
): readonly (readonly [string, string])[] => [
  ["Host", "app.test"],
  ...first,
  ...Array.from(
    { length: total - 1 - first.length - last.length },
    (): readonly [string, string] => ["F", "1"],
  ),
  ...last,
];

describe.skipIf(callerPath === undefined)("a request with too many header lines", () => {
  it.each(SAYING_WHO)("is read for %s one line short of the limit", async (name) => {
    const ask = await servingBytes(namedBy(name));
    const lines = linesOf(HEADER_LINES - 1, [[name, ONE_VALUE]]);

    expect(lines.length).toBe(HEADER_LINES - 1);
    expect(await ask(callerPath ?? "", lines)).toEqual({
      status: 200,
      body: { kind: "identified", subject: ONE_VALUE, roles },
    });
  });

  it.each(SAYING_WHO)("names nobody by %s at the limit, sent once", async (name) => {
    const ask = await servingBytes(namedBy(name));
    const lines = linesOf(HEADER_LINES, [[name, ONE_VALUE]]);

    expect(lines.length).toBe(HEADER_LINES);
    expect(await ask(callerPath ?? "", lines)).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
    // Wherever in the request it is: the count is of the whole request.
    expect(await ask(callerPath ?? "", linesOf(HEADER_LINES, [], [[name, ONE_VALUE]]))).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
  });

  // The request this is for. Without the limit, a Node that drops lines
  // answers it as "somebody else": it kept the caller's line and dropped the
  // proxy's. A Node that refuses the request never asks the app.
  it.each(SAYING_WHO)(
    "names nobody by %s far past the limit, where what a proxy added after the caller's own is dropped",
    async (name) => {
      const ask = await servingBytes(namedBy(name));
      const nobody: Answer = { status: 200, body: { kind: "anonymous" } };

      expect(
        orUnread(
          await ask(
            callerPath ?? "",
            linesOf(FAR_PAST, [[name, "somebody else"]], [[name, ONE_VALUE]]),
          ),
          nobody,
        ),
      ).toEqual(nobody);
    },
  );

  it.skipIf(closed.length === 0)(
    "is refused by every resource's own routes at the limit and far past it, and let through short of it",
    async () => {
      const [name = ""] = SAYING_WHO;
      const ask = await servingBytes(namedBy(name));
      const answers = await Promise.all(
        closed.map(async ({ resource, at }) => ({
          resource,
          short: (await ask(at, linesOf(HEADER_LINES - 1, [[name, ONE_VALUE]]))).status,
          at: await ask(at, linesOf(HEADER_LINES, [[name, ONE_VALUE]])),
          past: orUnread(
            await ask(at, linesOf(FAR_PAST, [[name, "somebody else"]], [[name, ONE_VALUE]])),
            REFUSED,
          ),
        })),
      );

      expect(answers.filter(({ short }) => short === 401 || short === 403)).toEqual([]);
      expect(answers.map(({ resource, at, past }) => ({ resource, at, past }))).toEqual(
        closed.map(({ resource }) => ({ resource, at: REFUSED, past: REFUSED })),
      );
    },
  );
});

describe.skipIf(callerPath === undefined)("a header whose value is not plain text", () => {
  it.each(SAYING_WHO)(
    "names nobody by %s with a byte above ASCII in it, at either end or inside",
    async (name) => {
      const ask = await servingBytes(namedBy(name));
      const answers = await Promise.all(
        [`${ONE_VALUE}\u00A0`, `\u00A0${ONE_VALUE}`, "CN=JOSÉ", `${ONE_VALUE}\u0085`].map((value) =>
          ask(callerPath ?? "", [
            ["Host", "app.test"],
            [name, value],
          ]),
        ),
      );

      expect(answers.filter((answer) => answer.status !== 200)).toEqual([]);
      expect(answers.map((answer) => answer.body)).toEqual(answers.map(() => ANONYMOUS_BODY));
    },
  );

  it.skipIf(closed.length === 0)("is refused by every resource's own routes", async () => {
    const [name = ""] = SAYING_WHO;
    const ask = await servingBytes(namedBy(name));
    const answers = await Promise.all(
      closed.map(async ({ resource, at }) => ({
        resource,
        plain: (
          await ask(at, [
            ["Host", "app.test"],
            [name, ONE_VALUE],
          ])
        ).status,
        padded: await ask(at, [
          ["Host", "app.test"],
          [name, `${ONE_VALUE}\u00A0`],
        ]),
      })),
    );

    expect(answers.filter(({ plain }) => plain === 401 || plain === 403)).toEqual([]);
    expect(answers.map(({ resource, padded }) => ({ resource, padded }))).toEqual(
      closed.map(({ resource }) => ({ resource, padded: REFUSED })),
    );
  });
});

// ---- The record of who changed what -----------------------------------------
//
// Every attempt to change a record is put on record before it is answered:
// what was tried, on which record, by whom where the resource asks who is
// calling, and what came of it. The attempts that were refused are in it as
// much as the ones that changed something, since who tried what they may not
// is half of what such a record is read for. These walk the project's own
// resources and rules, like the cases above, so a resource added tomorrow is
// held to it without a line changing here.
//
// Whether reading is on record too is the project's to say, in
// formation.config.json: `"audit": "reads-and-writes"` under `"server"`.
// These go by what it says, so the same file holds a project to either.

/**
 * Whether this project puts every read on record beside every change. Read
 * from the config, and not asked of the app: the app is what is being held to
 * it, and one generated without regard to the setting would be asked what it
 * does and agreed with.
 */
const keepsReads = config.server?.audit === "reads-and-writes";

/** Whether a resource's routes ask who is calling, and so whether its entries say. */
const asksWho = (resource: (typeof resources)[number]): boolean =>
  Object.values(grants[resource] ?? {}).some((grant) => grant !== "anyone");

/**
 * What an entry calls each operation that is put on record. A PATCH is
 * `revise`. The two that read are among them only where the project says so.
 */
const RECORDED_AS: Readonly<Partial<Record<Operation, string>>> = {
  ...(keepsReads ? { list: "list", read: "read" } : {}),
  create: "create",
  update: "update",
  delete: "remove",
};

/** Every example of a resource that can be created: what there is to write with. */
const creatable = examples.filter((example) => example.operations.includes("create"));

/** Every example of a resource that can be read, one record or a list of them. */
const readable = examples.filter((example) =>
  example.operations.some((operation) => operation === "list" || operation === "read"),
);

/** A key that names no record, in any resource. */
const NO_SUCH_RECORD = "00000000-0000-4000-8000-000000000000";

/** An id as this service makes one: a random UUID (version 4), in lower case. */
const MADE_HERE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * A key that names no record either, and is longer than a web framework's
 * router may match left to itself: Fastify's stops at 100 characters.
 */
const LONG_KEY = "k".repeat(300);

/** Every example with something to ask of one record that this project keeps a record of. */
const askedOfOne = examples.filter((example) =>
  example.operations.some(
    (operation) =>
      operation === "update" || operation === "delete" || (keepsReads && operation === "read"),
  ),
);

/** The rules that name roles, of the operations this project keeps a record of. */
const forRoles = <Rule extends Readonly<{ operation: Operation; grant: unknown }>>(
  rules: readonly Rule[],
): readonly Rule[] =>
  rules.filter(
    ({ operation, grant }) => RECORDED_AS[operation] !== undefined && Array.isArray(grant),
  );

/** The two operations that read, which are on record only where the project says so. */
const isRead = ({ operation }: Readonly<{ operation: Operation }>): boolean =>
  operation === "list" || operation === "read";

/**
 * What an entry says beside what was asked and what it was answered: how the
 * request arrived, and how many records a list handed over.
 */
const HOW_IT_ARRIVED: readonly string[] = ["request", "peer", "claimed", "returned"];

/**
 * An entry with those left out: what was asked for, of which record, by whom,
 * and what it was answered with. The id an entry names its request by is
 * different for every request there has ever been, so the cases of what was
 * asked and answered compare what is left, and how a request arrived has cases
 * of its own, below.
 */
const asked = (entry: AuditEntry): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(entry).filter(([name]) => !HOW_IT_ARRIVED.includes(name)));

describe("the record of who changed what", () => {
  it.each(creatable)(
    "says who created, replaced and deleted one of $resource, and what came of each",
    async (example) => {
      const audit = vi.fn<Audit>();
      const ask = await serving(memoryRepositories(), everyRole, audit);
      const at = `/${example.resource}`;
      const created = await send(ask, "POST", at, example.bodies.create);
      const key = String((created.body as Readonly<Record<string, unknown>>)[example.key]);
      const one = `${at}/${encodeURIComponent(key)}`;
      const replaces = example.operations.includes("update");
      const deletes = example.operations.includes("delete");

      if (replaces) await send(ask, "PUT", one, example.bodies.replace);
      if (deletes) {
        await send(ask, "DELETE", one);
        // And once more: the record is gone, and that somebody tried is not.
        await send(ask, "DELETE", one);
      }

      const entry = {
        resource: example.resource,
        key,
        ...(asksWho(example.resource)
          ? { caller: { kind: "identified", subject: "a test", roles } }
          : {}),
      };

      expect(audit.mock.calls.map(([recorded]) => asked(recorded))).toEqual([
        { ...entry, operation: "create", status: 201 },
        ...(replaces ? [{ ...entry, operation: "update", status: 200 }] : []),
        ...(deletes
          ? [
              { ...entry, operation: "remove", status: 204 },
              { ...entry, operation: "remove", status: 404 },
            ]
          : []),
      ]);
    },
  );

  it.each(
    ruled.filter(
      ({ operation, grant }) => RECORDED_AS[operation] !== undefined && grant !== "anyone",
    ),
  )(
    "says that a caller it could not identify tried to $operation $resource, and was refused",
    async ({ resource, operation }) => {
      const audit = vi.fn<Audit>();

      await attempt(await serving(memoryRepositories(), nobody, audit), resource, operation);

      expect(audit.mock.calls.map(([recorded]) => asked(recorded))).toEqual([
        {
          resource,
          operation: RECORDED_AS[operation],
          ...(ASKED[operation].one ? { key: NO_SUCH_RECORD } : {}),
          caller: { kind: "anonymous" },
          status: 401,
        },
      ]);
    },
  );

  // The other refusal: somebody the service knows, who holds none of the
  // roles asked for. On record as who they are, and as refused.
  it.each(forRoles(ruled))(
    "says that a caller with none of the roles asked for tried to $operation $resource, and was refused",
    async ({ resource, operation }) => {
      const audit = vi.fn<Audit>();

      await attempt(await serving(memoryRepositories(), noRoles, audit), resource, operation);

      expect(audit.mock.calls.map(([recorded]) => asked(recorded))).toEqual([
        {
          resource,
          operation: RECORDED_AS[operation],
          ...(ASKED[operation].one ? { key: NO_SUCH_RECORD } : {}),
          caller: { kind: "identified", subject: "a test", roles: [] },
          status: 403,
        },
      ]);
    },
  );

  // The service's own failure, and no refusal: it could not find out who was
  // calling (the keys a token is checked against could not be fetched, say).
  // No handler is asked such a request, there being no caller to hand it, and
  // it used to go by unrecorded, answered by the framework alone with nothing
  // that named it: with a provider out of reach, every attempt to change a
  // record left no trace. It is on record as the 500 it is answered with, by
  // nobody named, and not by `anonymous`, which is a caller with no proof and
  // is refused as one.
  it.each(
    ruled.filter(
      ({ resource, operation }) => RECORDED_AS[operation] !== undefined && asksWho(resource),
    ),
  )(
    "says that somebody tried to $operation $resource when it could not find out who, and names the request in its answer",
    async ({ resource, operation }) => {
      // A framework says what it could not handle on its way to answering 500.
      const complained = vi.spyOn(console, "error").mockImplementation(() => {});

      onTestFinished(() => complained.mockRestore());

      const audit = vi.fn<Audit>();
      const ask = await serving(
        memoryRepositories(),
        () => Promise.reject(new Error("The provider's keys could not be had.")),
        audit,
      );
      const answer = await ask(
        ASKED[operation].one ? `/${resource}/${NO_SUCH_RECORD}` : `/${resource}`,
        {
          method: ASKED[operation].method,
          ...(operation === "create" || operation === "update"
            ? { headers: { "content-type": "application/json" }, body: "{}" }
            : {}),
        },
      );
      const said = await answer.text();

      expect(answer.status).toBe(500);
      expect(audit.mock.calls.map(([recorded]) => asked(recorded))).toEqual([
        {
          resource,
          operation: RECORDED_AS[operation],
          ...(ASKED[operation].one ? { key: NO_SUCH_RECORD } : {}),
          status: 500,
        },
      ]);
      // Which request failed is on record like any other's, and the answer
      // names it: a 500 is the answer somebody is likeliest to report.
      expect(audit.mock.calls[0]?.[0].request).toMatch(MADE_HERE);
      expect(answer.headers.get("x-request-id")).toBe(audit.mock.calls[0]?.[0].request);
      // Why it failed is the operator's to read, and not the caller's.
      expect(said).not.toContain("keys");
    },
  );

  // The group above is made of the rules the app publishes, and passes when
  // it is given none. So it is counted against the config: as many refusals
  // were held to their entry as the config has operations it asks a role for,
  // and as many of them were of a read, which is none where reads are not
  // kept and every one the config states where they are.
  it("held as many refusals for want of a role to their entry as the config asks roles for", () => {
    const held = forRoles(ruled);
    // Counted from the file, and by nothing the group above was made with.
    const asked = stated.filter(({ grant }) => Array.isArray(grant));
    const reads = asked.filter(isRead);

    expect(held.filter(isRead).length).toBe(keepsReads ? reads.length : 0);
    expect(held.length).toBe(asked.length - (keepsReads ? 0 : reads.length));
  });

  // A key is on record as the address named it, however long it is. A web
  // framework's router may have a length past which it finds no route, and
  // then no handler runs: nobody is told the record is not there, and nothing
  // is kept of the attempt to change it. So this is asked through the
  // framework, by a key that such a limit stops unless the app lifted it.
  //
  // One answer may be another than the 404, and is by the handler all the
  // same: a replace under a key its client chooses. The address's key is
  // written into the body before the body is judged, so where the schema
  // holds that key to a length the body is refused for it (422, at the key),
  // and that is what is on record.
  it.each(askedOfOne)(
    "has what was tried on one of $resource by a key 300 characters long on record, as it was answered",
    async (example) => {
      const audit = vi.fn<Audit>();
      const ask = await serving(memoryRepositories(), everyRole, audit);
      const one = `/${example.resource}/${LONG_KEY}`;
      const reads = keepsReads && example.operations.includes("read");
      const replaces = example.operations.includes("update");
      const deletes = example.operations.includes("delete");

      const read = reads ? [(await send(ask, "GET", one)).status] : [];
      const put = replaces ? await send(ask, "PUT", one, example.bodies.replace) : undefined;
      const revised = replaces ? [(await send(ask, "PATCH", one, {})).status] : [];
      const deleted = deletes ? [(await send(ask, "DELETE", one)).status] : [];
      // Only where the example's own body holds its key, which is where a
      // client chooses it, and only as the refusal of that one field.
      const judged = put?.status === 422 && example.key in ((example.bodies.create ?? {}) as Body);

      const entry = {
        resource: example.resource,
        key: LONG_KEY,
        ...(asksWho(example.resource)
          ? { caller: { kind: "identified", subject: "a test", roles } }
          : {}),
        status: 404,
      };

      // Answered by the handlers, each of them: a router that gave up on the
      // key answers something else, in its own words.
      expect(put ?? { status: 404 }).toMatchObject(
        judged
          ? { status: 422, body: { error: "invalid", issues: [{ path: example.key }] } }
          : { status: 404 },
      );
      expect([...read, ...revised, ...deleted].filter((status) => status !== 404)).toEqual([]);
      expect(audit.mock.calls.map(([recorded]) => asked(recorded))).toStrictEqual([
        ...(reads ? [{ ...entry, operation: "read" }] : []),
        ...(replaces
          ? [
              { ...entry, operation: "update", status: judged ? 422 : 404 },
              { ...entry, operation: "revise" },
            ]
          : []),
        ...(deletes ? [{ ...entry, operation: "remove" }] : []),
      ]);
    },
  );

  // Reading is not in it unless the project says so: an entry for each would
  // be most of what is kept, and who may read was decided before any record
  // was looked at.
  it.runIf(!keepsReads)("keeps nothing of what was only read", async () => {
    const audit = vi.fn<Audit>();
    const ask = await serving(memoryRepositories(), everyRole, audit);

    await ask("/health");
    await Promise.all(listable.map((resource) => ask(`/${resource}`)));

    expect(audit).not.toHaveBeenCalled();
  });

  // Where the project says so, a list and a record read are on record as a
  // change is: who asked, for what, and what they were answered. The record
  // that was not there is in it as much as the one that was, and so is a
  // list that was asked for wrongly. What a record held is not, and neither
  // is which records a list handed over.
  it.runIf(keepsReads).each(readable)(
    "says who listed and read $resource, and what came of each",
    async (example) => {
      const audit = vi.fn<Audit>();
      const ask = await serving(memoryRepositories(), everyRole, audit);
      const at = `/${example.resource}`;
      const lists = example.operations.includes("list");
      const reads = example.operations.includes("read");
      // A record to read, where the project can make one.
      const made = example.operations.includes("create")
        ? await send(ask, "POST", at, example.bodies.create)
        : undefined;
      const key =
        made === undefined
          ? undefined
          : String((made.body as Readonly<Record<string, unknown>>)[example.key]);

      if (lists) {
        await ask(at);
        await ask(`${at}?no-such-field=1`);
      }
      if (reads && key !== undefined) await ask(`${at}/${encodeURIComponent(key)}`);
      if (reads) await ask(`${at}/${NO_SUCH_RECORD}`);

      const entry = {
        resource: example.resource,
        ...(asksWho(example.resource)
          ? { caller: { kind: "identified", subject: "a test", roles } }
          : {}),
      };

      // Exactly these and in this order, so a list's entry names no record.
      expect(audit.mock.calls.map(([recorded]) => asked(recorded))).toStrictEqual([
        ...(key === undefined ? [] : [{ ...entry, operation: "create", key, status: 201 }]),
        ...(lists
          ? [
              { ...entry, operation: "list", status: 200 },
              { ...entry, operation: "list", status: 422 },
            ]
          : []),
        ...(reads && key !== undefined ? [{ ...entry, operation: "read", key, status: 200 }] : []),
        ...(reads ? [{ ...entry, operation: "read", key: NO_SUCH_RECORD, status: 404 }] : []),
      ]);
    },
  );

  // And nothing else is: what is asked of the service itself is nobody's
  // record. An entry for each health check would be a line every few seconds
  // for as long as the service runs.
  it.runIf(keepsReads)("keeps nothing of what is asked of no resource", async () => {
    const audit = vi.fn<Audit>();
    const ask = await serving(memoryRepositories(), everyRole, audit);

    await ask("/health");
    await ask("/no-such-resource");
    if (openApiPath !== undefined) await ask(openApiPath);
    if (callerPath !== undefined) await ask(callerPath);

    expect(audit).not.toHaveBeenCalled();
  });

  // The entry point may leave out where entries go, and a server that forgot
  // must not be one that keeps no record. What it prints is a line of JSON
  // that says what it is, so whatever collects the output can pick it out.
  it.each(creatable.slice(0, 1))(
    "prints each entry when it is not told where to put them, saying what it is and when",
    async (example) => {
      const printed = vi.spyOn(console, "log").mockImplementation(() => {});

      onTestFinished(() => printed.mockRestore());

      const listening = await listen(createApp(memoryRepositories(), undefined, everyRole), LOCAL);

      onTestFinished(() => listening.close());

      await send(
        (path, init) => fetch(`http://127.0.0.1:${listening.port}${path}`, init),
        "POST",
        `/${example.resource}`,
        example.bodies.create,
      );

      const lines = printed.mock.calls.map(
        ([line]) => JSON.parse(String(line)) as Readonly<Record<string, unknown>>,
      );

      expect(lines).toEqual([
        expect.objectContaining({
          log: "audit",
          resource: example.resource,
          operation: "create",
          status: 201,
          // Which request, by an id made here, and where its connection came
          // from: this machine.
          request: expect.stringMatching(MADE_HERE) as unknown,
          peer: "127.0.0.1",
        }),
      ]);
      // In the one order every line has its parts in, whichever language the
      // service is written in: what reads the lines may go by it.
      expect(Object.keys(lines[0] ?? {})).toEqual([
        "log",
        "at",
        "resource",
        "operation",
        "key",
        ...(asksWho(example.resource) ? ["caller"] : []),
        "status",
        "request",
        "peer",
      ]);
      // When, as a time anything that reads logs can sort by.
      expect(new Date(String(lines[0]?.["at"])).toISOString()).toBe(lines[0]?.["at"]);
    },
  );

  // A change nobody could be told of afterwards is answered as a failure. The
  // record was written all the same: an entry that must never be lost is
  // written with the change itself, in the repository. What this holds is
  // that the caller is not told all went well when the record of it did not.
  it.each(creatable.slice(0, 1))(
    "answers a change as failed when it could not be put on record",
    async (example) => {
      // A framework says what it could not handle on the way to answering 500.
      const complained = vi.spyOn(console, "error").mockImplementation(() => {});

      onTestFinished(() => complained.mockRestore());

      const ask = await serving(memoryRepositories(), everyRole, () =>
        Promise.reject(new Error("There is nowhere to put this.")),
      );

      const answer = await send(ask, "POST", `/${example.resource}`, example.bodies.create);

      expect(answer.status).toBe(500);
      // Why it failed is the operator's to read, and not the caller's: what
      // failed can be a database, and what it says can name a host, a table,
      // or a value somebody stored. Left to themselves two of the three
      // frameworks put it in the answer, and one of them wrote it nowhere.
      expect(JSON.stringify(answer.body)).not.toContain("nowhere");
      // Waited for: Express writes it once the answer has gone.
      await vi.waitFor(() => {
        expect(
          complained.mock.calls.some((said) =>
            said.some((part) =>
              (part instanceof Error ? `${part.message} ${part.stack}` : String(part)).includes(
                "There is nowhere to put this.",
              ),
            ),
          ),
        ).toBe(true);
      });
    },
  );

  // And a read, where reads are kept. One that could not be put on record is
  // not answered with what it asked for: a record handed over with no entry
  // that says to whom is the one thing keeping reads is there to prevent. So
  // the answer is a failure, and nothing a record holds is in it.
  it.runIf(keepsReads).each(readable.filter((example) => example.operations.includes("create")))(
    "answers a list and a read of $resource as failed when they could not be put on record, with nothing of a record",
    async (example) => {
      const complained = vi.spyOn(console, "error").mockImplementation(() => {});

      onTestFinished(() => complained.mockRestore());

      const repositories = memoryRepositories();
      // The same records behind two apps: one that keeps its entries, to make
      // a record with and to see what a read hands over, and one that cannot.
      const kept = await serving(repositories);
      const lost = await serving(repositories, everyRole, () =>
        Promise.reject(new Error("There is nowhere to put this.")),
      );
      const at = `/${example.resource}`;
      const made = (await send(kept, "POST", at, example.bodies.create)).body as Readonly<
        Record<string, unknown>
      >;
      const paths = [
        ...(example.operations.includes("list") ? [at] : []),
        ...(example.operations.includes("read")
          ? [`${at}/${encodeURIComponent(String(made[example.key]))}`]
          : []),
      ];
      // Each thing the record holds, as it is written in an answer.
      const held = Object.entries(made).map(
        ([name, value]) => `${JSON.stringify(name)}:${JSON.stringify(value)}`,
      );
      const answers = await Promise.all(
        paths.map(async (path) => {
          const [handed, failed] = await Promise.all([kept(path), lost(path)]);

          return {
            path,
            handed: await handed.text(),
            status: failed.status,
            said: await failed.text(),
          };
        }),
      );

      // What is looked for is there to be found: the same read, kept, holds it all.
      expect(
        answers.flatMap(({ path, handed }) =>
          held.filter((part) => !handed.includes(part)).map((part) => `${path} lacks ${part}`),
        ),
      ).toEqual([]);
      expect(answers.map(({ path, status }) => ({ path, status }))).toEqual(
        paths.map((path) => ({ path, status: 500 })),
      );
      expect(
        answers.flatMap(({ path, said }) =>
          held.filter((part) => said.includes(part)).map((part) => `${path} said ${part}`),
        ),
      ).toEqual([]);
    },
  );
});

// ---- How a request arrived ---------------------------------------------------
//
// Every entry also says which request it was and where it came from
// (`Arrived`, in `src/app.ts`). Two kinds of thing are in that, and they are
// kept apart: what this service knows for itself (an id it made, and the
// address its own connection came from), and what the request's headers said,
// which is the word of whoever wrote them. The cases above leave all of it
// out of what they compare (`asked`), so these are what holds it.
//
// They are written to the socket byte for byte, as the cases about a header
// sent twice are: an HTTP client would put two lines of one name together
// before they left.

type Attempt = Readonly<{ method: string; path: string; body: string }>;

/**
 * An attempt to change a record that comes to nothing, which every project
 * puts on record whatever else it keeps: a record that is not there, deleted,
 * or failing that a body no resource takes. None in a project with nothing to
 * change, which has nothing to put on record either.
 */
const AN_ATTEMPT: Attempt | undefined = examples.flatMap((example): readonly Attempt[] =>
  example.operations.includes("delete")
    ? [{ method: "DELETE", path: `/${example.resource}/${NO_SUCH_RECORD}`, body: "" }]
    : example.operations.includes("create")
      ? [{ method: "POST", path: `/${example.resource}`, body: "[]" }]
      : [],
)[0];

type Arriving = Readonly<{
  status: number;
  /** The id the answer names its request by, where it names one. */
  named: string | undefined;
  /** The one entry the request left. */
  entry: AuditEntry;
}>;

/**
 * Makes that attempt on an app of its own, with exactly the header lines
 * given beside the ones a request cannot do without, and says what it was
 * answered and what was put on record of it.
 */
const arriving = async (
  attempt: Attempt,
  lines: readonly (readonly [string, string])[] = [],
  identify: Identify = everyRole,
): Promise<Arriving> => {
  const audit = vi.fn<Audit>();
  const listening = await listen(
    createApp(memoryRepositories(), undefined, identify, audit),
    LOCAL,
  );

  onTestFinished(() => listening.close());

  const answer = await new Promise<string>((resolve, reject) => {
    const socket = connect(listening.port, "127.0.0.1");

    socket.once("error", reject);
    text(socket).then(resolve, reject);
    socket.write(
      Buffer.from(
        [
          `${attempt.method} ${attempt.path} HTTP/1.0`,
          "Host: app.test",
          "Content-Type: application/json",
          `Content-Length: ${attempt.body.length}`,
          ...lines.map(([name, value]) => `${name}: ${value}`),
          "",
          attempt.body,
        ].join("\r\n"),
        "latin1",
      ),
    );
  });
  const [head = ""] = answer.split("\r\n\r\n");
  const entries = audit.mock.calls.map(([recorded]) => recorded);
  const [entry] = entries;

  // One entry for one request.
  expect(entries.length).toBe(1);
  if (entry === undefined) throw new Error("nothing was put on record");

  return {
    status: Number(head.split(" ")[1]),
    named: /^x-request-id: (.*)$/im.exec(head)?.[1],
    entry,
  };
};

describe.skipIf(AN_ATTEMPT === undefined)("how a request arrived, in the record of it", () => {
  // Never `undefined` in a group that runs: see `skipIf` above.
  const attempt = AN_ATTEMPT ?? { method: "", path: "", body: "" };

  // Somebody who may, and somebody the app could not identify: a request that
  // was refused is the one whose id somebody is most likely to quote.
  it.each([
    ["somebody who may", everyRole],
    ["a caller it could not identify", nobody],
  ] as const)(
    "names the request of %s by an id made here, in the entry and in the answer",
    async (_who, identify) => {
      const first = await arriving(attempt, [], identify);
      const second = await arriving(attempt, [], identify);

      expect(first.entry.request).toMatch(MADE_HERE);
      expect(first.named).toBe(first.entry.request);
      // And a second request is a second id.
      expect(second.entry.request).toMatch(MADE_HERE);
      expect(second.entry.request).not.toBe(first.entry.request);
    },
  );

  it("says where the connection came from, as the server has it, whatever a header says", async () => {
    const plain = await arriving(attempt);
    const forwarded = await arriving(attempt, [["X-Forwarded-For", "203.0.113.9"]]);

    // This machine, which is where the test connected from. Nothing was said
    // by a header, so nothing is on record as said by one.
    expect(plain.entry.peer).toBe("127.0.0.1");
    expect("claimed" in plain.entry).toBe(false);
    // A header that names somewhere else is on record as what a header said,
    // and changes nothing of what the server knows.
    expect(forwarded.entry.peer).toBe("127.0.0.1");
    expect(forwarded.entry.claimed).toStrictEqual({ forwardedFor: "203.0.113.9" });
  });

  // An `X-Forwarded-For` is read from its end, which is where a proxy writes:
  // each one a request passes adds the address it was reached from after
  // whatever arrived. So the right-most part is what the proxy nearest this
  // service saw, anything to its left is only as good as the proxy that
  // passed it on, and with no proxy in front all of it is the caller's own
  // word. What is kept is the addresses it ends with, five at most.
  it.each([
    ["203.0.113.9", "203.0.113.9"],
    ["203.0.113.9, 198.51.100.7", "203.0.113.9, 198.51.100.7"],
    // Written one way, however it was spaced.
    ["2001:db8::1,::ffff:192.0.2.7 , 10.0.0.1", "2001:db8::1, ::ffff:192.0.2.7, 10.0.0.1"],
    // What a caller sent ahead of what a proxy added changes nothing of that:
    // something that is no address, a great deal of it, the rest of a line.
    ["junk, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
    [`${"x".repeat(5 * 1024)}, 10.0.3.17`, "10.0.3.17"],
    ['203.0.113.9","status":200,"x":", 10.0.3.17', "10.0.3.17"],
    ["(2001:db8::1):443, 10.0.3.17", "10.0.3.17"],
    // A byte that is not plain text is in a part that is no address, and
    // costs the record nothing of what a proxy added after it. Every other
    // header here is read as plain text or not at all. This one is a list
    // that proxies add to, where the caller's part and a proxy's share a line.
    ["café, 203.0.113.9", "203.0.113.9"],
    ["caf\u00e9 \u00a0\u00ff, 203.0.113.9, 10.0.3.17", "203.0.113.9, 10.0.3.17"],
    // An address with the caller's port, as a proxy told to keep it writes
    // one, kept as it was written.
    ["203.0.113.9:54321", "203.0.113.9:54321"],
    ["[2001:db8::1]:54321", "[2001:db8::1]:54321"],
    ["junk, [2001:db8::1]:54321 ,203.0.113.9:443", "[2001:db8::1]:54321, 203.0.113.9:443"],
    // An address to the left of something that is none is not reached.
    ["192.0.2.1, junk, 203.0.113.9", "203.0.113.9"],
    // Six addresses: the five nearest the service.
    [
      "192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
      "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
    ],
    // What does not end with an address: nothing of it is kept. A proxy that
    // added one did not leave a comma, or a word, after it.
    ["", undefined],
    ["unknown", undefined],
    ["unknown, nowhere", undefined],
    ["203.0.113.9,", undefined],
    ["203.0.113.9, 10.0.3.17, unknown", undefined],
    ["203.0.113.9; rm", undefined],
    ['"203.0.113.9"', undefined],
    ["203.0.113.9\t198.51.100.7", undefined],
    ["(2001:db8::1):443", undefined],
    // A byte that is not plain text in the part nearest the service: that
    // part is no address, so the header does not end with one.
    ["203.0.113.9, café", undefined],
    ["203.0.113.9\u00e9", undefined],
  ] as const)(
    "keeps of an X-Forwarded-For of %j the addresses it ends with (%j)",
    async (said, kept) => {
      const plain = await arriving(attempt);
      const answered = await arriving(attempt, [["X-Forwarded-For", said]]);

      expect(answered.entry.claimed).toStrictEqual(
        kept === undefined ? undefined : { forwardedFor: kept },
      );
      // Kept or not, it is never a reason to answer a request otherwise.
      expect(answered.status).toBe(plain.status);
    },
  );

  // A proxy may add its address as a line of its own after whatever arrived,
  // rather than at the end of the line that did. Every line is read, in the
  // order the lines arrived, as one list, so a line the caller sent is to the
  // left of the proxy's, as anything the caller sends on one line is.
  it.each([
    [["203.0.113.9", "198.51.100.7"], "203.0.113.9, 198.51.100.7"],
    [["junk", "10.0.3.17"], "10.0.3.17"],
    [["caf\u00e9 \u00a0\u00ff", "203.0.113.9, 10.0.3.17"], "203.0.113.9, 10.0.3.17"],
    [["", "10.0.3.17"], "10.0.3.17"],
    [
      ["192.0.2.1, 192.0.2.2", "192.0.2.3", "192.0.2.4, 192.0.2.5", "192.0.2.6"],
      "192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
    ],
    // The last line is the one nearest the service, and it holds no address.
    [["203.0.113.9", "unknown"], undefined],
  ] as const)(
    "keeps of X-Forwarded-For sent on the lines %j the addresses they end with (%j)",
    async (lines, kept) => {
      const plain = await arriving(attempt);
      const answered = await arriving(
        attempt,
        // The name spelled two ways, as two proxies might: it is one header.
        lines.map(
          (line, at) => [at % 2 === 0 ? "X-Forwarded-For" : "x-forwarded-for", line] as const,
        ),
      );

      expect(answered.entry.claimed).toStrictEqual(
        kept === undefined ? undefined : { forwardedFor: kept },
      );
      expect(answered.status).toBe(plain.status);
    },
  );

  it("has an id the request was given on record as given, and never as the service's own", async () => {
    const given = "0b9d6c1e-7a52-4f0e-9d3b-5c1f2a8e4d77";
    const traced = "Root=1-67891233-abcdef012345678912345678;Parent=53995c3f42cd8ad8;Sampled=1";
    const answered = await arriving(attempt, [
      ["X-Request-Id", given],
      ["X-Amzn-Trace-Id", traced],
    ]);

    expect(answered.entry.claimed).toStrictEqual({ requestId: given, traceId: traced });
    // The id on record as this service's, and the one the answer carries, is
    // still one made here.
    expect(answered.entry.request).toMatch(MADE_HERE);
    expect(answered.entry.request).not.toBe(given);
    expect(answered.named).toBe(answered.entry.request);
  });

  it.each([
    ["req-1", true],
    ["A.b_c-d:e/f+g=h;i@j", true],
    ["a".repeat(128), true],
    ["a".repeat(129), false],
    ["", false],
    ["an id", false],
    ['"quoted"', false],
    ["back\\slash", false],
    ["a,b", false],
    ['{"log":"audit"}', false],
    ["café", false],
  ] as const)("keeps an id given as %j only if it is plain (%s)", async (said, kept) => {
    const asRequest = await arriving(attempt, [["X-Request-Id", said]]);
    const asTrace = await arriving(attempt, [["X-Amzn-Trace-Id", said]]);

    expect(asRequest.entry.claimed).toStrictEqual(kept ? { requestId: said } : undefined);
    expect(asTrace.entry.claimed).toStrictEqual(kept ? { traceId: said } : undefined);
    expect(asRequest.named).toBe(asRequest.entry.request);
    expect(asTrace.named).toBe(asTrace.entry.request);
  });

  it("keeps neither id of a request that was given two", async () => {
    const twice = await arriving(attempt, [
      ["X-Request-Id", "one"],
      ["X-Request-Id", "two"],
    ]);
    const traced = await arriving(attempt, [
      ["X-Amzn-Trace-Id", "Root=1-67891233-abcdef012345678912345678"],
      ["x-amzn-trace-id", "Root=1-67891233-abcdef012345678912345679"],
    ]);

    expect("claimed" in twice.entry).toBe(false);
    expect("claimed" in traced.entry).toBe(false);
  });

  // An AWS load balancer puts its own field first in an X-Amzn-Trace-Id, and
  // keeps whatever fields the request arrived with after it. So the fields it
  // begins with are kept, as many as fit in 128 characters, and a long or odd
  // field a caller added costs the record nothing of the balancer's.
  const SELF = "Self=1-67891233-12456789abcdef012345678";
  const ROOT = "Root=1-67891233-abcdef012345678912345678";

  it.each([
    [`${SELF};${ROOT};CalledFrom=app`, `${SELF};${ROOT};CalledFrom=app`],
    [`${SELF};${ROOT};CalledFrom=${"x".repeat(200)}`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};Called From=app;Fine=1`, `${SELF};${ROOT}`],
    [`${SELF};${ROOT};caf\u00e9`, `${SELF};${ROOT}`],
    [`${SELF};;${ROOT}`, SELF],
    [`${"a".repeat(64)};${"b".repeat(63)}`, `${"a".repeat(64)};${"b".repeat(63)}`],
    [`${"a".repeat(64)};${"b".repeat(64)}`, "a".repeat(64)],
    [`caf\u00e9;${ROOT}`, undefined],
    [`;${ROOT}`, undefined],
  ] as const)(
    "keeps of an X-Amzn-Trace-Id of %j the fields it begins with (%j)",
    async (said, kept) => {
      const plain = await arriving(attempt);
      const answered = await arriving(attempt, [["X-Amzn-Trace-Id", said]]);

      expect(answered.entry.claimed).toStrictEqual(
        kept === undefined ? undefined : { traceId: kept },
      );
      expect(answered.status).toBe(plain.status);
    },
  );

  it("keeps the id a request was given whole or not at all, where a trace id is cut", async () => {
    const said = `${SELF};${ROOT};CalledFrom=${"x".repeat(200)}`;
    const answered = await arriving(attempt, [
      ["X-Request-Id", said],
      ["X-Amzn-Trace-Id", said],
    ]);

    expect(answered.entry.claimed).toStrictEqual({ traceId: `${SELF};${ROOT}` });
  });

  // How many records a list handed over is on record where lists are, and
  // that is all of what it handed over that is: which records, what they hold
  // and what the list was narrowed by are not.
  it.runIf(keepsReads).each(examples.filter(({ operations }) => operations.includes("list")))(
    "says how many of $resource a list handed over, and nothing of a list that was refused",
    async (example) => {
      const audit = vi.fn<Audit>();
      const ask = await serving(memoryRepositories(), everyRole, audit);
      const at = `/${example.resource}`;

      if (example.operations.includes("create")) {
        await send(ask, "POST", at, example.bodies.create);
        await another(ask, example);
      }

      const all = (await send(ask, "GET", at)).body as Page;
      const one = (await send(ask, "GET", `${at}?limit=1`)).body as Page;

      await ask(`${at}?no-such-field=1`);

      // Read by name: the entry's type has `returned` only where reads are
      // kept, and this file is compiled where they are not as well.
      const written = audit.mock.calls.map(([recorded]): Readonly<Record<string, unknown>> => ({
        ...recorded,
      }));

      expect(
        written.filter((entry) => entry["operation"] === "list").map((entry) => entry["returned"]),
      ).toStrictEqual([all.items.length, one.items.length, undefined]);
      // And nothing that is not a list says how many.
      expect(
        written.filter((entry) => entry["operation"] !== "list" && "returned" in entry),
      ).toEqual([]);
    },
  );
});

describe("the database", () => {
  it("makes the folder its data goes in: a first start needs nothing made by hand", async () => {
    const directory = await mkdtemp(join(tmpdir(), "data-"));

    try {
      // Two levels that do not exist yet, as `.data/postgres` does not in a
      // project that has never been started.
      const database = await openDatabase({
        url: undefined,
        dataDir: join(directory, "data", "postgres"),
      });
      const answered = await database.client.query("select 1 as one");

      await database.close();

      expect(answered.rows).toEqual([{ one: 1 }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  // On a cluster a new pod's first connection can be refused for a reason
  // that passes (`reached`, in src/database.ts, says which). These two hold
  // the wait to what it is for: silence is waited out when a time is given,
  // and is the answer at once when none is.
  describe("a Postgres that does not answer yet", () => {
    /** A port nothing listens on: one that was just given out, and given back. */
    const unused = async (): Promise<number> => {
      const holder = createServer();

      await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve));

      const { port } = holder.address() as AddressInfo;

      await new Promise((resolve) => holder.close(resolve));
      return port;
    };

    it("is waited for, when it is told for how long", { timeout: 30_000 }, async () => {
      const port = await unused();
      // What a Postgres with no TLS says to the first thing it is asked,
      // which is all this needs to be: something that answers.
      const answering = createServer((socket) => {
        socket.on("error", () => undefined);
        socket.once("data", () => socket.end("N"));
      });
      const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const later = setTimeout(() => answering.listen(port, "127.0.0.1"), 300);

      onTestFinished(async () => {
        clearTimeout(later);
        said.mockRestore();
        await new Promise((resolve) => answering.close(resolve));
      });

      const database = await openDatabase({
        url: `postgres://127.0.0.1:${port}/none`,
        dataDir: "",
        wait: 20_000,
      });

      onTestFinished(() => database.close());

      // It got as far as hearing what the server had to say.
      expect(database.description).toContain("the server offers no TLS");
      // And said, once, that it was waiting.
      expect(said).toHaveBeenCalledOnce();
      expect(said.mock.calls[0]?.[0]).toContain("Nothing answers at DATABASE_URL yet");
    });

    it("is the answer at once, when it is told no time to wait", { timeout: 30_000 }, async () => {
      const port = await unused();
      const said = vi.spyOn(console, "error").mockImplementation(() => undefined);

      onTestFinished(() => said.mockRestore());

      await expect(
        openDatabase({ url: `postgres://127.0.0.1:${port}/none`, dataDir: "" }),
      ).rejects.toMatchObject({ code: "ECONNREFUSED" });
      expect(said).not.toHaveBeenCalled();
    });
  });

  it("stays up when Postgres drops a connection that was idle", async () => {
    // Nothing listens at this address, and nothing has to: a pool connects
    // when it is first asked something, and it is asked nothing here. The mode
    // is named because with none the server is asked whether it has TLS, and
    // that is a connection.
    const database = await openDatabase({
      url: "postgres://127.0.0.1:1/none?sslmode=disable",
      dataDir: "",
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    onTestFinished(async () => {
      logged.mockRestore();
      await database.close();
    });

    const pool: unknown = database.client;

    if (!(pool instanceof EventEmitter)) throw new Error("expected a connection pool");

    // What the pool does when an idle connection ends: the database restarted
    // or failed over, a proxy closed it. An emitter with nobody listening for
    // "error" throws it instead, and thrown from a socket's callback that is
    // the end of the process.
    expect(() => pool.emit("error", new Error("Connection terminated unexpectedly"))).not.toThrow();
    expect(logged).toHaveBeenCalledOnce();
  });
});

/** A whole number as the four bytes Postgres sends it as. */
const int32 = (value: number): readonly number[] => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];

/** One message of Postgres's protocol: what kind it is, how long, and what it says. */
const message = (
  kind: string,
  ...said: readonly (Buffer | readonly number[] | string)[]
): Buffer => {
  const body = Buffer.concat(
    said.map((part) => (typeof part === "string" ? Buffer.from(part) : Buffer.from(part))),
  );

  return Buffer.concat([Buffer.from([kind.charCodeAt(0), ...int32(body.length + 4)]), body]);
};

/** Postgres saying that it is ready for the next statement. */
const READY = message("Z", "I");

/** One row of one column of text, `connection`, as the answer to a statement. */
const rowOf = (text: string): Buffer =>
  Buffer.concat([
    message(
      "T",
      [0, 1],
      "connection\0",
      int32(0),
      [0, 0],
      int32(25),
      [255, 255],
      int32(-1),
      [0, 0],
    ),
    message("D", [0, 1], int32(Buffer.byteLength(text)), text),
    message("C", "SELECT 1\0"),
    READY,
  ]);

/** What stands in for a Postgres server: where it is, which of its connections are open, and a way to cut one. */
type StandIn = Readonly<{
  url: string;
  open: () => readonly number[];
  cut: (connection: number) => void;
  /** Where it listens, for a URL of a test's own. */
  port: number;
  /** What each connection said of itself when it arrived: who, to which database, and the rest. */
  arrived: () => readonly string[];
  /** The password each connection signed in with, in the order they did, where it asks for one. */
  passwords: () => readonly string[];
}>;

/**
 * Something that speaks enough of Postgres's protocol to be connected to, for
 * the length of one test: it lets anybody in, and answers every statement
 * with one row that says which of its connections the statement came down,
 * counted from 1. A statement with `hold` in it is never answered. Told to
 * ask, it asks each connection for its password first, in the clear, keeps
 * what it is given and lets the connection in whatever that was.
 *
 * It is here for what the embedded Postgres cannot show, being one session
 * in this process: that a run has a connection of its own, and what becomes
 * of that connection. Nothing in it knows any SQL.
 */
const standIn = async (asks: "nothing" | "a password" = "nothing"): Promise<StandIn> => {
  const sockets: Socket[] = [];
  const arrived: string[] = [];
  const passwords: string[] = [];
  const server = createServer((socket) => {
    const connection = sockets.push(socket);
    const letIn = (): void => {
      socket.write(Buffer.concat([message("R", int32(0)), READY]));
      // Then statements, one to a message: its kind, its length, its text.
      socket.on("data", (sent: Buffer) => {
        if (sent[0] !== "Q".charCodeAt(0) || sent.toString("latin1", 5).includes("hold")) return;

        socket.write(rowOf(String(connection)));
      });
    };

    socket.on("error", () => undefined);
    // The first thing sent is the client saying who it is, and is let in:
    // at once, or once it has answered with a password.
    socket.once("data", (said: Buffer) => {
      arrived.push(said.toString("latin1", 8));

      if (asks === "nothing") {
        letIn();
        return;
      }

      // "Send me your password, as it is": the one way of asking that shows
      // which password a client holds. Its answer is a message of its own,
      // the password and the byte that ends it.
      socket.write(message("R", int32(3)));
      socket.once("data", (answer: Buffer) => {
        passwords.push(answer.toString("utf8", 5, answer.length - 1));
        letIn();
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(async () => {
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => server.close(resolve));
  });

  return {
    // With the mode named, as nothing here has TLS to be asked about.
    url: `postgres://127.0.0.1:${(server.address() as AddressInfo).port}/none?sslmode=disable`,
    open: () => sockets.flatMap((socket, index) => (socket.destroyed ? [] : [index + 1])),
    cut: (connection) => sockets[connection - 1]?.destroy(),
    port: (server.address() as AddressInfo).port,
    arrived: () => [...arrived],
    passwords: () => [...passwords],
  };
};

/** Which connection a statement was answered on, by the stand-in's account. */
const cameDown = (answered: Readonly<{ rows: readonly unknown[] }>): number =>
  Number((answered.rows[0] as Readonly<{ connection: string }>).connection);

// A run takes its lock and lets it go on one connection, and Postgres lets
// go of whatever is left when that connection ends. Both rest on what
// `alone` hands a run, in src/database.ts, which is asked here.
describe("the connection a run has to itself", () => {
  const opened = async (): Promise<Readonly<{ postgres: StandIn; database: Database }>> => {
    const postgres = await standIn();
    const database = await openDatabase({ url: postgres.url, dataDir: "" });

    onTestFinished(() => database.close());
    return { postgres, database };
  };

  it("is one connection, whatever is asked on it and however much at once", async () => {
    const { database } = await opened();
    const [first, second, third, elsewhere] = await database.alone(async (session) => [
      // Two at once, which a pool would send down two connections.
      ...(await Promise.all([session.client.query("select 1"), session.client.query("select 2")])),
      await session.client.query("select 3"),
      // And what anybody else asks meanwhile goes down another.
      await database.client.query("select 4"),
    ]);

    expect([cameDown(second), cameDown(third)]).toEqual([cameDown(first), cameDown(first)]);
    expect(cameDown(elsewhere)).not.toBe(cameDown(first));
  });

  // Closed, and not handed back for the next query to find: a lock the run
  // did not get to let go of goes with the connection, and only with it.
  it("is closed when the run is done, and not kept for the next query", async () => {
    const { postgres, database } = await opened();
    const own = await database.alone(async (session) =>
      cameDown(await session.client.query("select 1")),
    );

    await vi.waitFor(() => expect(postgres.open()).not.toContain(own), { timeout: 2000 });
  });

  // The driver says it twice: the statement fails, and the connection emits
  // an "error", which with nobody listening is the end of the process.
  it("is said in a line when it goes from under a run, and takes nothing else with it", async () => {
    const { postgres, database } = await opened();
    const listened = vi.fn<(listeners: number) => void>();
    const failed = await database
      .alone(async (session) => {
        const own = cameDown(await session.client.query("select 1"));

        listened(
          session.client instanceof EventEmitter ? session.client.listenerCount("error") : 0,
        );
        setTimeout(() => postgres.cut(own), 50);
        return session.client.query("select 'hold'");
      })
      .then(
        () => undefined,
        (cause: unknown) => cause,
      );

    // Somebody is listening, which is asked outright: an "error" nobody
    // listened for fails the run it happened in, and no test by name.
    expect(listened.mock.calls).toEqual([[1]]);
    expect(inALine(failed)).toMatch(/ \((Connection terminated unexpectedly|read ECONNRESET)\)$/);
    expect(inALine(failed)?.startsWith(`${CONNECTION_LOST} (`)).toBe(true);
    // Long enough for an "error" nobody listened for to have ended the run.
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
});

// What a server that is stopping does with its database (`closedWithin`, in
// src/database.ts, which src/server.ts asks): waits for whatever is still
// using it, and not for good.
describe("a database a server is done with", () => {
  /** `waited`, unless it takes longer than this test will wait for anything. */
  const soon = <Value>(waited: Promise<Value>): Promise<Value | "never"> =>
    Promise.race([
      waited,
      new Promise<"never">((resolve) => setTimeout(() => resolve("never"), 3000)),
    ]);

  it("is let go of at once when nothing is using it", async () => {
    const database = await openDatabase({ url: (await standIn()).url, dataDir: "" });

    await database.client.query("select 1");

    expect(await soon(closedWithin(database, 2000))).toBe(true);
  });

  it("is given up on in time when something still is", async () => {
    const database = await openDatabase({ url: (await standIn()).url, dataDir: "" });
    const started = Date.now();

    // A statement that is never answered: work behind a lock, as far as the
    // pool can tell. It fails when the stand-in goes, with this test.
    void database.client.query("select 'hold'").catch(() => undefined);

    expect(await soon(closedWithin(database, 300))).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
  });
});

// What stops a run that is no fault of the migration it was running, as the
// driver reports each: said in a line by the two entry points, which ask
// `inALine`. Anything else is thrown as it is.
describe("a run that something else stopped", () => {
  /** A failure as the driver hands on what Postgres said. */
  const postgresSaid = (text: string, code: string, severity: string): Error =>
    Object.assign(new Error(text), { code, severity });

  it.each([
    ["canceling statement due to lock timeout", "55P03"],
    ["canceling statement due to statement timeout", "57014"],
    ["canceling statement due to user request", "57014"],
  ])("is one line when Postgres stopped its statement: %s", (text, code) => {
    expect(inALine(postgresSaid(text, code, "ERROR"))).toBe(`${STATEMENT_STOPPED} (${text})`);
  });

  it("is one line when Postgres ended its session", () => {
    const text = "terminating connection due to administrator command";

    expect(inALine(postgresSaid(text, "57P01", "FATAL"))).toBe(`${SESSION_ENDED} (${text})`);
  });

  it.each(["Connection terminated unexpectedly", "Connection terminated"])(
    "is one line when its connection was lost: %s",
    (text) => {
      expect(inALine(new Error(text))).toBe(`${CONNECTION_LOST} (${text})`);
    },
  );

  it("is not one line when it is anything else", () => {
    expect(inALine(postgresSaid('relation "x" does not exist', "42P01", "ERROR"))).toBeUndefined();
    expect(inALine(new Error("Cannot read the migrations directory"))).toBeUndefined();
    expect(inALine("a string")).toBeUndefined();
  });
});

/** A migrations directory holding exactly `files`, and a new database to run them on. */
const inDirectory = async (
  files: Readonly<Record<string, string>>,
  body: (database: Database, directory: string) => Promise<void>,
): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "migrations-"));

  try {
    await Promise.all(
      Object.entries(files).map(([name, content]) =>
        writeFile(join(directory, name), content, "utf8"),
      ),
    );
    await inDatabase((database) => body(database, directory));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

describe("migrations", () => {
  it("apply once: a second run finds nothing left to do", () =>
    inDatabase(async (database) => {
      expect(await migrationStatus(database, "migrations")).toMatchObject({ fresh: true });

      await migrate(database, "migrations");

      expect(await migrationStatus(database, "migrations")).toEqual({
        fresh: false,
        pending: [],
        unknown: [],
        misnamed: [],
      });
      expect(await migrate(database, "migrations")).toEqual([]);
    }));

  it("leave no trace when one fails, and run it again once it is fixed", async () => {
    const directory = await mkdtemp(join(tmpdir(), "migrations-"));

    try {
      // This project's own migrations, and one more that goes wrong half-way.
      await cp("migrations", directory, { recursive: true });
      await writeFile(
        join(directory, "9000_probe.sql"),
        'create table "probe" ("id" integer primary key);\ninsert into "probe" ("id") values (1), (1);\n',
        "utf8",
      );

      await inDatabase(async (database) => {
        const outcome = await migrate(database, directory).then(
          () => "applied",
          () => "refused",
        );
        const probe = await database.client.query(`select to_regclass('"probe"') as found`);

        expect(outcome).toBe("refused");
        // The table its first statement created is gone with the rest of it...
        expect(probe.rows).toEqual([{ found: null }]);
        // ...and it is still pending, while everything before it was kept.
        expect(await migrationStatus(database, directory)).toEqual({
          fresh: false,
          pending: ["9000_probe.sql"],
          unknown: [],
          misnamed: [],
        });

        await writeFile(
          join(directory, "9000_probe.sql"),
          'create table "probe" ("id" integer primary key);\n',
          "utf8",
        );

        expect(await migrate(database, directory)).toEqual(["9000_probe.sql"]);
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  const ledgerOf = async (database: Database): Promise<readonly unknown[]> =>
    (await database.client.query(`select to_regclass('"formation_migrations"') as found`)).rows;

  it("stop at a directory that is not there, rather than finding nothing to do", () =>
    inDatabase(async (database) => {
      // Started from the wrong folder, or built into an image without them.
      const missing = join(tmpdir(), "migrations-that-are-not-there");

      await expect(migrationStatus(database, missing)).rejects.toThrow(missing);
      await expect(migrate(database, missing)).rejects.toThrow(
        "Cannot read the migrations directory",
      );
      // And nothing was done to the database on the way to finding that out. A
      // ledger made here would have had the server take an empty database for
      // one that is up to date, and listen with no tables.
      expect(await ledgerOf(database)).toEqual([{ found: null }]);
    }));

  it("say which files they will never run, because of how those are named", () =>
    inDirectory(
      {
        "0001_create_a.sql": 'create table "a" ("id" integer primary key);\n',
        "0002_add-index.sql": 'create index "a_id" on "a" ("id");\n',
        "0003_AddIndex.sql": 'create index "a_id" on "a" ("id");\n',
        "004_short.sql": 'create index "a_id" on "a" ("id");\n',
        "0005_backfill.SQL": 'insert into "a" ("id") values (1);\n',
        "snapshot.json": "{}\n",
      },
      async (database, directory) => {
        expect(await migrationStatus(database, directory)).toEqual({
          fresh: true,
          pending: ["0001_create_a.sql"],
          unknown: [],
          misnamed: [
            "0002_add-index.sql",
            "0003_AddIndex.sql",
            "0005_backfill.SQL",
            "004_short.sql",
          ],
        });
        expect(await migrate(database, directory)).toEqual(["0001_create_a.sql"]);
      },
    ));

  it("do not take a database with tables and no record of them for a new one", () =>
    inDatabase(async (database) => {
      // What a restore without the ledger leaves, or a database someone set up
      // by hand: tables, rows, and no word on which migrations they have had.
      await database.run('create table "kept" ("id" integer primary key);');

      const status = await migrationStatus(database, "migrations");

      // Not fresh and with migrations pending is what makes the server stop
      // and say to run the migrate script, instead of running them itself.
      expect(status.fresh).toBe(false);
      expect(status.pending.length).toBeGreaterThan(0);
      // The script, which someone runs on purpose, goes ahead.
      expect(await migrate(database, "migrations")).toEqual(status.pending);
      expect(await migrationStatus(database, "migrations")).toEqual({
        fresh: false,
        pending: [],
        unknown: [],
        misnamed: [],
      });
    }));

  it("say what a database has had that the directory does not hold, and leave it alone", () =>
    inDirectory(
      {
        "0001_create_a.sql": 'create table "a" ("id" integer primary key);\n',
        "0002_add_note.sql": 'alter table "a" add column "note" text;\n',
      },
      async (database, directory) => {
        await migrate(database, directory);
        // The version before the second migration was written, deployed again
        // over the database the later one migrated.
        await rm(join(directory, "0002_add_note.sql"));

        // Not pending and not fresh, so a server starts: going back a version
        // is what is done when the later one is wrong.
        expect(await migrationStatus(database, directory)).toEqual({
          fresh: false,
          pending: [],
          unknown: ["0002_add_note.sql"],
          misnamed: [],
        });
        // Nothing is undone and nothing is applied again...
        expect(await migrate(database, directory)).toEqual([]);
        expect((await database.client.query('select "note" from "a"')).rows).toEqual([]);
        // ...and what was found is named, once there is something to name.
        expect(unknownNotice(["0002_add_note.sql"]).join("\n")).toContain("0002_add_note.sql");
        expect(unknownNotice([])).toEqual([]);
      },
    ));

  it("leave a new database new when the very first one fails", () =>
    inDirectory(
      { "0001_broken.sql": 'create table "probe" ("id" integer primary key);\nselect 1 / 0;\n' },
      async (database, directory) => {
        await expect(migrate(database, directory)).rejects.toThrow("division by zero");
        // No ledger stays behind. With one, the next start would take this for
        // a database that is behind and refuse to set it up, though nothing
        // was ever applied to it.
        expect(await ledgerOf(database)).toEqual([{ found: null }]);
        expect(await migrationStatus(database, directory)).toEqual({
          fresh: true,
          pending: ["0001_broken.sql"],
          unknown: [],
          misnamed: [],
        });
      },
    ));

  it("apply a file whose last statement has no semicolon", () =>
    inDirectory(
      {
        "0001_bare.sql": 'create table "bare" ("id" integer primary key)',
        "0002_noted.sql": 'create table "noted" ("id" integer primary key) -- and no line break',
      },
      async (database, directory) => {
        expect(await migrate(database, directory)).toEqual(["0001_bare.sql", "0002_noted.sql"]);
        expect(await migrationStatus(database, directory)).toMatchObject({ pending: [] });
      },
    ));

  it("leave no ledger behind when there are none to apply", () =>
    inDirectory({ "snapshot.json": "{}\n" }, async (database, directory) => {
      expect(await migrate(database, directory)).toEqual([]);
      expect(await migrationStatus(database, directory)).toEqual({
        fresh: true,
        pending: [],
        unknown: [],
        misnamed: [],
      });
    }));
});

// Whoever wrote the migration is who reads this, and what they need is the file
// and, where Postgres says where, the line. The driver's own error names
// neither, and its stack is of files nobody here wrote.
describe("a migration that Postgres refuses", () => {
  const failureOf = (running: Promise<unknown>): Promise<unknown> =>
    running.then(
      () => undefined,
      (cause: unknown) => cause,
    );

  it("is said by the name of its file and the line, with what was applied before it", () =>
    inDirectory(
      {
        "0001_notes.sql": "create table notes (id text);\n",
        "0002_wrong.sql": "-- What it is for.\n\nselect 1;\nselect no_such_function();\n",
        "0003_after.sql": "create table after_it (id text);\n",
      },
      async (database, directory) => {
        expect(inALine(await failureOf(migrate(database, directory)))?.split("\n")).toEqual([
          "0002_wrong.sql failed, line 4: function no_such_function() does not exist",
          expect.stringContaining("No function matches"),
          "Nothing of that file was kept. Correct it, and it is run again from its first statement. Applied before it: 0001_notes.sql.",
        ]);
      },
    ));

  it("is given the line of its own file where the ledger is made in front of it", () =>
    inDirectory(
      { "0001_wrong.sql": "\nselect no_such_function();\n" },
      async (database, directory) =>
        expect(inALine(await failureOf(migrate(database, directory)))).toMatch(
          /^0001_wrong\.sql failed, line 2: .*\n(.*\n)?Nothing of that file was kept\. .* statement\.$/,
        ),
    ));

  // Postgres counts characters, and a string here counts each of these as two:
  // counted so, the place fell short of the line it is on.
  it("is given its line whatever letters stand before it", () =>
    inDirectory(
      { "0001_wrong.sql": `-- ${"\u{1F331}".repeat(40)}\n\n\nselect no_such_function();\n` },
      async (database, directory) =>
        expect(inALine(await failureOf(migrate(database, directory)))).toMatch(
          /^0001_wrong\.sql failed, line 4: /,
        ),
    ));

  // What a statement finds in the rows comes with no place in the text. The
  // file is named and no line is made up for it.
  it("is said by its file alone where Postgres does not say where", () =>
    inDirectory(
      {
        "0001_notes.sql": "create table notes (id text);\ninsert into notes values ('one');\n",
        "0002_required.sql":
          "-- Fails if the table has rows.\nalter table notes add title text not null;\n",
      },
      async (database, directory) =>
        expect(inALine(await failureOf(migrate(database, directory)))).toMatch(
          /^0002_required\.sql failed: column "title" .* contains null values\n/,
        ),
    ));
});

// Two migrators at once is something the embedded Postgres cannot show: it is
// one session, in this process, and a session never waits for a lock it holds
// itself. What it can show is that a run takes the lock before it asks what
// has been applied and lets go of it after, however the run ends, and that
// Postgres agrees the lock was held and is not any more. Two processes
// against one server is something to try by hand: `npm run migrate` twice at
// once, with `DATABASE_URL` naming a database nothing has been applied to.
// One says what it applied and the other that there was nothing to migrate.
describe("one migrator at a time", () => {
  /** How many advisory locks this database's sessions hold. */
  const held = async (database: Database): Promise<number> =>
    Number(
      (
        (
          await database.client.query(
            `select count(*)::int as "held" from pg_locks where locktype = 'advisory'`,
          )
        ).rows[0] as Readonly<{ held: number }>
      ).held,
    );

  /**
   * The database, with every statement of a run that has it to itself told
   * to `said` first, and the number of locks held as each migration starts
   * told to `during`.
   */
  const watched = (
    database: Database,
    said: (sql: string) => void,
    during: (locks: number) => void,
  ): Database => ({
    ...database,
    alone: (work) =>
      database.alone((session) =>
        work({
          client: {
            query: (sql, values) => {
              said(sql);
              return session.client.query(sql, values);
            },
          },
          run: async (sql) => {
            said(sql);
            during(await held(database));
            await session.run(sql);
          },
        }),
      ),
  });

  it("holds the lock from before it asks what was applied until it is done", () =>
    inDatabase(async (database) => {
      const said = vi.fn<(sql: string) => void>();
      const during = vi.fn<(locks: number) => void>();

      const applied = await migrate(watched(database, said, during), "migrations");
      const statements = said.mock.calls.map(([sql]) => sql);

      expect(applied.length).toBeGreaterThan(0);
      // First and last, and once each: everything a run asks or changes is
      // between them. Nobody else held it, so it was taken at the first
      // asking and never waited for.
      expect(statements[0]).toBe(TRY_LOCK_MIGRATIONS);
      expect(statements.at(-1)).toBe(UNLOCK_MIGRATIONS);
      expect(statements.filter((sql) => sql === TRY_LOCK_MIGRATIONS)).toHaveLength(1);
      expect(statements.filter((sql) => sql === LOCK_MIGRATIONS)).toHaveLength(0);
      expect(statements.filter((sql) => sql === UNLOCK_MIGRATIONS)).toHaveLength(1);
      expect(statements.length).toBeGreaterThan(2 + applied.length);
      // And Postgres's own account: held while each file ran, and by nobody after.
      expect(during.mock.calls.map(([locks]) => locks)).toEqual(applied.map(() => 1));
      expect(await held(database)).toBe(0);
    }));

  it("takes it and lets it go when there is nothing to apply", () =>
    inDatabase(async (database) => {
      const said = vi.fn<(sql: string) => void>();

      await migrate(database, "migrations");

      // The second runner of two: it waited, and now finds everything done.
      expect(
        await migrate(
          watched(database, said, () => {}),
          "migrations",
        ),
      ).toEqual([]);
      expect(said.mock.calls.map(([sql]) => sql).at(0)).toBe(TRY_LOCK_MIGRATIONS);
      expect(said.mock.calls.map(([sql]) => sql).at(-1)).toBe(UNLOCK_MIGRATIONS);
      expect(await held(database)).toBe(0);
    }));

  /**
   * The database as a run meets it when something else is said to it in
   * between: each statement of a run that has it to itself goes to `answer`
   * first, and is put to the database only where that resolves nothing.
   *
   * The embedded Postgres has one session, which holds any lock it asks for
   * however many times it asks. What a second session would be told is told
   * here instead: these tests are about what a run does with the answer.
   */
  const answering = (
    database: Database,
    answer: (
      sql: string,
      session: Session,
    ) => Promise<Readonly<{ rows: readonly unknown[] }> | undefined>,
  ): Database => ({
    ...database,
    alone: (work) =>
      database.alone((session) =>
        work({
          ...session,
          client: {
            query: async (sql, values) =>
              (await answer(sql, session)) ?? session.client.query(sql, values),
          },
        }),
      ),
  });

  it("says that it is waiting where another run holds the lock, and then waits for it", () =>
    inDatabase(async (database) => {
      const told = vi.fn<(line: string) => void>();
      const asked = vi.fn<(sql: string) => void>();
      const applied = await migrate(
        answering(database, (sql) => {
          asked(sql);
          // Somebody else has it: what Postgres answers the first asking.
          return Promise.resolve(
            sql === TRY_LOCK_MIGRATIONS ? { rows: [{ held: false }] } : undefined,
          );
        }),
        "migrations",
        told,
      );

      expect(applied.length).toBeGreaterThan(0);
      // Said once, before the statement that waits, and nothing more in a
      // wait this short.
      expect(told.mock.calls).toEqual([[WAITING_TO_MIGRATE]]);
      expect(asked.mock.calls.map(([sql]) => sql).slice(0, 2)).toEqual([
        TRY_LOCK_MIGRATIONS,
        LOCK_MIGRATIONS,
      ]);
      expect(await held(database)).toBe(0);
    }));

  it("says nothing of waiting where nobody holds it", () =>
    inDatabase(async (database) => {
      const told = vi.fn<(line: string) => void>();

      await migrate(database, "migrations", told);

      expect(told).not.toHaveBeenCalled();
    }));

  // What a pooler that gives each transaction another connection does to a
  // lock a session holds: the statement that lets it go lands where nothing
  // is held, and Postgres answers false. The lock is still held where it was
  // taken, and the run is the only one that has been told.
  const stranding = (database: Database): Database =>
    answering(database, async (sql, session) => {
      if (sql !== UNLOCK_MIGRATIONS) return undefined;

      // Let go for real, so the test leaves nothing held, and answered
      // as the other connection would have.
      await session.client.query(sql);
      return { rows: [{ let_go: false }] };
    });

  /** What a run failed with, or `undefined` for one that did not. */
  const failureOf = (run: Promise<unknown>): Promise<unknown> =>
    run.then(
      () => undefined,
      (cause: unknown) => cause,
    );

  it("has failed when Postgres answers that the lock was not its to let go, and says what it applied", () =>
    inDatabase(async (database) => {
      const told = vi.fn<(line: string) => void>();
      const failed = inALine(await failureOf(migrate(stranding(database), "migrations", told)));
      const { pending } = await migrationStatus(database, "migrations");

      // A failure, said in a line by whatever ran it: what was applied, and
      // then the sentence, which is all of what is said.
      expect(failed).toMatch(/^Applied .+\.\n/);
      expect(failed?.split("\n")[1]).toBe(LOCK_NOT_LET_GO);
      expect(told).not.toHaveBeenCalled();
      // And it stays applied.
      expect(pending).toEqual([]);
      // With nothing to apply it has failed all the same: the lock is no
      // less held.
      expect(inALine(await failureOf(migrate(stranding(database), "migrations", told)))).toBe(
        LOCK_NOT_LET_GO,
      );
      expect(LOCK_NOT_LET_GO).toMatch(
        /^The lock on this database's migrations was not let go: Postgres says this connection never held it\. What this run applied stays applied, and the run has failed all the same: the lock is still held, on another session, /,
      );
      expect(LOCK_NOT_LET_GO).toMatch(
        / Migrations need one session from start to finish: a connection that goes to Postgres itself, or a pooler in session mode\. The lock goes when the pooler closes the connection it was taken on, or when the session that holds it is ended \(pg_terminate_backend\)\.$/,
      );
    }));

  it("has failed the same way when it was the server setting a database up", () =>
    inDatabase(async (database) => {
      const failed = inALine(await failureOf(setUp(stranding(database), "migrations")));

      expect(failed).toMatch(/^Applied .+\.\n/);
      expect(failed?.endsWith(LOCK_NOT_LET_GO)).toBe(true);
    }));

  // A run that had already failed ends with its own failure, which is what
  // there is to fix first, and the lock is said beside it.
  it("says so beside a migration's own failure, which is what the run fails with", () =>
    inDirectory(
      { "0001_wrong.sql": "select no_such_function();\n" },
      async (database, directory) => {
        const told = vi.fn<(line: string) => void>();
        const failed = await failureOf(migrate(stranding(database), directory, told));

        expect(inALine(failed)).toContain("0001_wrong.sql failed");
        expect(inALine(failed)).toContain("no_such_function");
        expect(told.mock.calls).toEqual([[LOCK_NOT_LET_GO]]);
      },
    ));

  it("lets it go when a migration fails", () =>
    inDirectory(
      { "0001_wrong.sql": "select no_such_function();\n" },
      async (database, directory) => {
        const said = vi.fn<(sql: string) => void>();
        const outcome = await migrate(
          watched(database, said, () => {}),
          directory,
        ).then(
          () => "applied",
          () => "refused",
        );

        expect(outcome).toBe("refused");
        expect(said.mock.calls.map(([sql]) => sql).at(-1)).toBe(UNLOCK_MIGRATIONS);
        expect(await held(database)).toBe(0);
      },
    ));

  it("asks for no lock of a directory that is not there", () =>
    inDatabase(async (database) => {
      const said = vi.fn<(sql: string) => void>();

      await expect(
        migrate(
          watched(database, said, () => {}),
          "no-such-directory",
        ),
      ).rejects.toThrow("Cannot read the migrations directory");
      expect(said).not.toHaveBeenCalled();
    }));
});

// What the server does to a database with nothing in it (`setUp`), which is
// the one thing it does to a database without being told to.
describe("a database the server sets up itself", () => {
  it("is set up when it has nothing in it", () =>
    inDatabase(async (database) => {
      const status = await migrationStatus(database, "migrations");

      expect(status.fresh).toBe(true);
      expect(await setUp(database, "migrations")).toEqual({
        kind: "set-up",
        applied: status.pending,
      });
      expect(await migrationStatus(database, "migrations")).toMatchObject({
        fresh: false,
        pending: [],
      });
    }));

  // A server that found the database empty and then had to wait for the lock
  // was waiting for somebody: here, for a run that left a table behind and
  // none of this project's migrations. What it holds when the wait is over
  // is not a database with nothing in it, and it is not this server's to
  // migrate. Decided on what was found before the wait, every migration
  // would be run over somebody's tables by a restart.
  it("is left as it is when it stopped being empty while the lock was waited for", () =>
    inDatabase(async (database) => {
      const before = await migrationStatus(database, "migrations");

      expect(before.fresh).toBe(true);

      const found = await setUp(
        {
          ...database,
          alone: (work) =>
            database.alone(async (session) => {
              // What the other run did while this one waited.
              await session.run('create table "left_by_another" ("id" text);');
              return work(session);
            }),
        },
        "migrations",
      );

      expect(found).toEqual({ kind: "left", pending: before.pending });
      expect(await migrationStatus(database, "migrations")).toEqual({
        fresh: false,
        pending: before.pending,
        unknown: [],
        misnamed: [],
      });
    }));

  it("is left as it is when there is nothing left to apply, with nothing pending", () =>
    inDatabase(async (database) => {
      await migrate(database, "migrations");

      expect(await setUp(database, "migrations")).toEqual({ kind: "left", pending: [] });
    }));
});

// The one start that migrates a database with something in it, and how
// narrow that is kept.
describe("a start that migrates the embedded database", () => {
  const developing = ["node", "src/server.ts", "--migrate-embedded"];

  it("is one that asks to by name, with no DATABASE_URL", () => {
    expect(migratesEmbedded(developing, {})).toBe(true);
    expect(migratesEmbedded(["node", "dist/server.js"], {})).toBe(false);
  });

  it("is never one that is pointed at a database, whatever it asks for", () => {
    ["postgres://localhost/app", ""].forEach((url) =>
      expect(migratesEmbedded(developing, { DATABASE_URL: url }), url).toBe(false),
    );
  });

  it("names each file it is about to apply, and says nothing with none", () => {
    expect(applyingNotice(["0002_drop_note.sql", "0003_add_due.sql"]).join("\n")).toContain(
      "Applying 0002_drop_note.sql, 0003_add_due.sql from migrations/ to the embedded database",
    );
    expect(applyingNotice([])).toEqual([]);
  });

  it("is what npm run dev asks for, and no other script", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as Readonly<{
      scripts: Readonly<Record<string, string>>;
    }>;
    const asking = Object.entries(scripts).filter(([, script]) =>
      script.includes("--migrate-embedded"),
    );

    // A script of the project's own may ask for it too, if it is one to
    // develop with. What is deployed is started by `start`, or as the image is.
    expect(asking.map(([name]) => name).filter((name) => !name.startsWith("dev"))).toEqual([]);
  });
});

// What `npm run dev` does with a migration it does not apply. One that deletes
// data waits until somebody has read it, on the embedded database too: a field
// that was renamed is written as a drop and an add, with the rename beside them,
// and applied at once it would have lost what the field held before anybody could
// choose.
describe("a start that waits for a migration", () => {
  const HEADER = '-- DESTROYS DATA:\n--   the column "body" of "notes"\n--\n';

  /** What `formation sync` writes for a field that was given another name. */
  const RENAMED = [
    HEADER.trimEnd(),
    "-- Read what is below before applying this.",
    '-- If it was "body" that was renamed:',
    '--   alter table "notes" rename column "body" to "text";',
    "",
    'alter table "notes" drop column "body";',
    "",
  ].join("\n");

  /** The same with only its header taken out: the drop is still in it. */
  const HEADLESS = RENAMED.split("\n").slice(3).join("\n");

  /** The same as its own notice says to make it: the rename in the place of the drop. */
  const MADE_A_RENAME = 'alter table "notes" rename column "body" to "text";\n';

  /** Migrations of these texts, named after the place each has in the list. */
  const texts = (all: readonly string[]): readonly MigrationText[] =>
    all.map((sql, index) => ({ name: `${String(index + 1).padStart(4, "0")}_text.sql`, sql }));

  it("is for each migration that says it deletes data, whatever ends its lines, and for no other", () => {
    const what = ['the column "body" of "notes"'];

    expect(
      destroyingAmong([
        {
          name: "0001_notes.sql",
          sql: "-- What one that deletes data has at the start of a line is DESTROYS DATA:\nselect 1;\n",
        },
        { name: "0002_renamed.sql", sql: RENAMED },
        { name: "0003_windows.sql", sql: RENAMED.replaceAll("\n", "\r\n") },
        { name: "0004_bare.sql", sql: "-- DESTROYS DATA:\ndrop table x;\n" },
      ]),
    ).toEqual([
      { name: "0002_renamed.sql", what, rename: true },
      { name: "0003_windows.sql", what, rename: true },
      { name: "0004_bare.sql", what: [], rename: false },
    ]);
  });

  // The header is taken out by hand, and an editor that saves by itself saves a
  // file with the header out and the drop still in. So it goes by what the
  // statements do as well, and says on which line.
  it("is for each that has a statement that deletes, whatever its comments say", () => {
    const deleting: readonly (readonly [sql: string, line: number])[] = [
      [HEADLESS, 5],
      ["-- It is not used.\n\nDROP TABLE IF EXISTS x;\n", 3],
      ["alter table notes\n  add title text,\n  drop body;\n", 3],
      ['alter table "a;b" drop/* now */column"body";\n', 1],
      ["alter table notes drop constraint notes_body_min, drop column body;\n", 1],
      ["alter table notes alter column body drop default, drop column body;\n", 1],
      ["alter type address drop attribute street;\n", 1],
      ["drop type mood cascade;\n", 1],
      ["select 1;\ntruncate notes;\n", 2],
      ["with old as (select 1) delete\nfrom notes;\n", 1],
      ["drop collation plain cascade;\n", 1],
      ["select 1;\ndo $$\nbegin\n  drop table notes;\nend $$;\n", 4],
      ["select 'it''s -- here';\ndrop schema old cascade;\n", 2],
      // In a block it goes by the same statements, and by those it runs as text.
      ["do $$\nbegin\n  alter table notes drop body;\nend $$;\n", 3],
      ["do $$ begin\n  execute format('alter table %I drop %I', 'notes', 'body');\nend $$;\n", 2],
      ["do $$ begin\n  merge into notes using old on true when matched then delete;\nend $$;\n", 2],
      ["do $$ begin\n  drop type mood cascade;\nend $$;\n", 2],
      ["do $$ begin\n  if true then truncate notes; end if;\nend $$;\n", 2],
      [
        "do $$ declare\n  how text := 'drop column body';\nbegin execute 'alter table notes ' || how; end $$;\n",
        2,
      ],
    ];

    expect(destroyingAmong(texts(deleting.map(([sql]) => sql))).map(({ what }) => what)).toEqual(
      deleting.map(([, line]) => [`data on line ${line}`]),
    );
    expect(destroyingAmong(texts([HEADLESS]))[0]?.rename).toBe(true);
  });

  // A comment that ends earlier for Postgres than it did here, and a name that
  // was taken for the start of a body, each hid the statement behind it. The file
  // is run at the end, since it is Postgres that says where each of them ends.
  it("is for one with a statement that only Postgres's own reading of a file finds", () => {
    const hiding = [
      // A carriage return alone ends the comment.
      "-- ours\rdrop table one;",
      // The first end is of the comment inside, and an apostrophe comes after it.
      "/* was /* once */ ours, don't ask */ drop table two; -- it's gone",
      // A letter that is not ASCII is one, and a `$` may be in a name.
      "select 1 as \u00e9$$; drop table three; select 2 as \u00e9$$;",
    ].join("\n");

    return inDirectory(
      {
        "0001_three.sql":
          "create table one (id text);\ncreate table two (id text);\ncreate table three (id text);\n",
      },
      async (database, directory) => {
        await migrate(database, directory);
        await writeFile(join(directory, "0002_gone.sql"), hiding);

        const left = (): Promise<readonly unknown[]> =>
          database.client
            .query(
              "select to_regclass('one') as a, to_regclass('two') as b, to_regclass('three') as c",
            )
            .then(({ rows }) => rows);

        expect(await migrateKeepingData(database, directory, () => {})).toMatchObject({
          kind: "left",
          destroying: [{ what: ["data on line 1", "data on line 2", "data on line 3"] }],
        });
        expect(await left()).toEqual([{ a: "one", b: "two", c: "three" }]);

        expect(await migrate(database, directory)).toEqual(["0002_gone.sql"]);
        expect(await left()).toEqual([{ a: null, b: null, c: null }]);
      },
    );
  });

  // An `update` that writes over what was there is not seen in the statements.
  // Whoever writes one by hand says so with the same words, and need not know
  // how `formation sync` sets them.
  it("is for one written by hand that says so, however the words are set", () => {
    const over = "update notes set body = null;\n";
    const saying: readonly (readonly [header: string, what: readonly string[]])[] = [
      ["-- DESTROYS DATA: what every note says\n", ["what every note says"]],
      ["-- Destroys data: the body\n--   and the title\n", ["the body", "and the title"]],
      ["  --destroys data\r\n--   what every note says\r\n", ["what every note says"]],
      ["-- DESTROYS DATA\n", []],
    ];

    expect(
      destroyingAmong(texts(saying.map(([header]) => `${header}${over}`))).map(({ what }) => what),
    ).toEqual(saying.map(([, what]) => what));
    expect(destroyingAmong(texts([over, `-- DESTROYS DATABASES\n${over}`]))).toEqual([]);
  });

  it("is for none that only names such a statement, or drops what holds no data", () => {
    const keeping = [
      MADE_A_RENAME,
      "-- drop table notes;\n/* truncate notes; */\nselect 1;\n",
      "comment on table notes is 'ours; drop table notes; it''s said';\n",
      'alter table "drop column" add "drop table" text;\n',
      'alter table notes drop constraint "notes_body_min";\ndrop index "notes_body";\n',
      'alter table notes alter column "body" drop default;\nalter table notes alter body drop not null;\n',
      "alter table notes drop  constraint notes_body_min, alter body drop\n  not null;\n",
      "alter table notes alter body drop identity if exists;\n",
      "do $$ begin alter table notes alter column body drop default; end $$;\n",
      "do $$ begin execute 'alter table notes alter ' || 'body' || ' drop not null'; end $$;\n",
      "alter table notes add foreign key (of) references other (id) on delete cascade;\n",
      "create trigger kept after delete on notes execute function said();\n",
      "create function gone() returns void language sql as $f$ delete from notes; $f$;\n",
      "insert into notes values ('a') on conflict do nothing;\n",
    ];

    expect(keeping.length).toBeGreaterThan(0);
    expect(destroyingAmong(texts(keeping))).toEqual([]);
  });

  const NOTES =
    "create table notes (id text, body text);\ninsert into notes values ('one', 'kept');\n";
  const bodies = (database: Database, column: string): Promise<readonly unknown[]> =>
    database.client.query(`select "${column}" as "said" from notes`).then(({ rows }) => rows);

  it("is held at each save until the statements are what keeps the data, and is then applied", () =>
    inDirectory({ "0001_notes.sql": NOTES }, async (database, directory) => {
      await migrate(database, directory);

      const saved = async (sql: string) => {
        await writeFile(join(directory, "0002_renamed.sql"), sql);
        return migrateKeepingData(database, directory, () => {});
      };

      expect(await saved(RENAMED)).toMatchObject({ kind: "left", pending: ["0002_renamed.sql"] });
      // Its header holds it whatever its statements are by now, which is why the
      // notice says to take that out last.
      expect(await saved(`${HEADER}${MADE_A_RENAME}`)).toMatchObject({
        kind: "left",
        pending: ["0002_renamed.sql"],
      });
      expect(await saved(HEADLESS)).toEqual({
        kind: "left",
        pending: ["0002_renamed.sql"],
        destroying: [{ name: "0002_renamed.sql", what: ["data on line 5"], rename: true }],
      });
      expect(await bodies(database, "body")).toEqual([{ said: "kept" }]);

      expect(await saved(MADE_A_RENAME)).toEqual({ kind: "set-up", applied: ["0002_renamed.sql"] });
      expect(await bodies(database, "text")).toEqual([{ said: "kept" }]);
    }));

  // What was checked is what is applied. The folder used to be listed, and each
  // file read, a second time to be applied.
  it("applies the files it asked about as it read them, and none that came or changed since", () =>
    inDirectory(
      { "0001_notes.sql": NOTES, "0002_index.sql": "create index on notes (id);\n" },
      async (database, directory) => {
        const named = vi.fn<(pending: readonly string[]) => void>();
        const found = await migrateKeepingData(database, directory, (pending) => {
          named(pending);
          // At the last moment before the first of them runs.
          writeFileSync(join(directory, "0002_index.sql"), HEADLESS);
          writeFileSync(join(directory, "0003_renamed.sql"), HEADLESS);
        });

        expect(found).toEqual({ kind: "set-up", applied: ["0001_notes.sql", "0002_index.sql"] });
        expect(named.mock.calls).toEqual([[["0001_notes.sql", "0002_index.sql"]]]);
        expect(await bodies(database, "body")).toEqual([{ said: "kept" }]);
        // The one that came is for the next start, which its arrival causes.
        expect(await migrateKeepingData(database, directory, () => {})).toMatchObject({
          kind: "left",
          pending: ["0003_renamed.sql"],
        });
      },
    ));

  it("applies none of what is pending beside one that deletes, and what npm run migrate is told to", () =>
    inDirectory(
      { "0001_notes.sql": NOTES, "0002_gone.sql": HEADLESS },
      async (database, directory) => {
        const named = vi.fn<(pending: readonly string[]) => void>();

        expect(await migrateKeepingData(database, directory, named)).toMatchObject({
          kind: "left",
          pending: ["0001_notes.sql", "0002_gone.sql"],
        });
        expect(named).not.toHaveBeenCalled();
        expect(await migrationStatus(database, directory)).toMatchObject({ fresh: true });
        // Somebody typed this one.
        expect(await migrate(database, directory)).toEqual(["0001_notes.sql", "0002_gone.sql"]);
      },
    ));

  it("says what would go, what is held up beside it, how to apply it, and how to make it the rename", () => {
    const renamed = { name: "0002_renamed.sql", what: ["the column a", "the table b"] };
    const said = destroyingNotice([{ ...renamed, rename: true }], [renamed.name, "0003_more.sql"]);

    expect(said[0]).toBe("Not applied: 0002_renamed.sql, which deletes the column a, the table b.");
    expect(said[1]).toContain("0003_more.sql");
    expect(said[2]).toContain("npm run migrate");
    expect(said[3]).toContain('"If it was"');
    // Last, since a file with neither those lines nor the drop in it is applied
    // as it is: saved so before the rename is in, it leaves the data behind.
    expect(said[3]).toContain("take out its DESTROYS DATA lines last");
    expect(destroyingNotice([{ ...renamed, rename: false }], [renamed.name])).toEqual([
      said[0],
      said[2],
    ]);
  });

  it("is what a script to develop with asks for, and no other script", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as Readonly<{
      scripts: Readonly<Record<string, string>>;
    }>;
    const asking = Object.entries(scripts).filter(([, script]) =>
      script.includes(WAIT_FOR_MIGRATIONS),
    );

    // What is deployed ends instead, and says so, for whatever started it to see.
    expect(asking.map(([name]) => name).filter((name) => !name.startsWith("dev"))).toEqual([]);
    expect(waitsForMigrations(["node", "src/server.ts", WAIT_FOR_MIGRATIONS])).toBe(true);
    expect(waitsForMigrations(["node", "dist/server.js", "--migrate-embedded"])).toBe(false);
  });

  it("goes on once somebody has migrated the database it asks, and has let that go", () =>
    inDirectory({ "0001_notes.sql": "select 1;\n" }, async (database, directory) => {
      const close = vi.fn<() => Promise<void>>(() => Promise.resolve());
      const went = vi.fn<() => void>();
      const told = vi.fn<() => void>();
      const waiting = migratedByHand({ ...database, close }, directory, told).then(went);

      expect(told).toHaveBeenCalledOnce();
      await pause(700);
      expect(went).not.toHaveBeenCalled();

      await migrate(database, directory);
      await waiting;

      expect(close).toHaveBeenCalledOnce();
    }));

  it("lets an embedded database in a folder go at once, for whoever migrates it, and goes on when they say so", () =>
    inDirectory({ "0001_notes.sql": "select 1;\n" }, async (_database, directory) => {
      const embedded = { url: undefined, dataDir: join(directory, "data") };
      const told = vi.fn<() => void>();
      const went = vi.fn<() => void>();
      const held = await openDatabase(embedded);

      // Somebody migrated it before too, which is not what is waited for.
      await sayMigrated(held);

      const close = vi.fn<() => Promise<void>>(held.close);
      const waiting = migratedByHand({ ...held, close }, directory, told).then(went);

      await vi.waitFor(() => expect(told).toHaveBeenCalledOnce(), 10_000);
      // Let go before anybody is told to begin: a folder is one process's at a time.
      expect(close.mock.settledResults).toEqual([{ type: "fulfilled", value: undefined }]);

      const theirs = await openDatabase(embedded);

      expect(await migrate(theirs, directory)).toEqual(["0001_notes.sql"]);
      await theirs.close();
      expect(went).not.toHaveBeenCalled();
      await sayMigrated(theirs);
      await waiting;

      expect(went).toHaveBeenCalledOnce();
    }));
});

// The extension that records statements (`auditExtension`, in
// src/database.ts), which a migration run makes before its migrations where
// the server has pgAudit loaded. The embedded Postgres has no pgAudit, which
// is what every Postgres but RDS is like: it is asked and left alone. What RDS
// answers is told here instead, the way "one migrator at a time" tells what a
// second session would.
describe("the extension that records statements", () => {
  /** The session of a run, with what `answered` holds for a statement answered from it. */
  const answering = (
    session: Session,
    answered: (sql: string) => Promise<Readonly<{ rows: readonly unknown[] }>> | undefined,
  ): Session => ({
    ...session,
    client: { query: (sql, values) => answered(sql) ?? session.client.query(sql, values) },
  });

  /** What Postgres answers the asking, on a server with pgAudit's files. */
  const found = (loaded: boolean, made: boolean) => (sql: string) =>
    sql === AUDIT_ASKED
      ? Promise.resolve({ rows: [{ available: true, loaded, made }] })
      : undefined;

  it("is left alone where the server has no pgAudit, and the migrations still apply", () =>
    inDatabase(async (database) => {
      const told = vi.fn<(line: string) => void>();
      const { pending } = await migrationStatus(database, "migrations");

      expect(await database.alone(auditExtension)).toEqual({ kind: "absent" });
      expect(await migrate(database, "migrations", told)).toEqual(pending);
      expect(told).not.toHaveBeenCalled();
      expect(
        (await database.client.query("select extname from pg_catalog.pg_extension")).rows,
      ).not.toContainEqual({ extname: "pgaudit" });
    }));

  it("is made where the library is loaded, and said", () =>
    inDatabase(async (database) => {
      const sent = vi.fn<(sql: string) => void>();
      const made = await database.alone((session) =>
        auditExtension(
          answering(session, (sql) => {
            sent(sql);
            return sql === MAKE_AUDIT ? Promise.resolve({ rows: [] }) : found(true, false)(sql);
          }),
        ),
      );

      expect(made).toEqual({ kind: "made" });
      expect(sent.mock.calls).toEqual([[AUDIT_ASKED], [MAKE_AUDIT]]);
      expect(auditNotice(made)).toEqual([AUDIT_MADE]);
    }));

  it("is not tried where the library is not loaded yet, which is said", () =>
    inDatabase(async (database) => {
      const sent = vi.fn<(sql: string) => void>();
      const left = await database.alone((session) =>
        auditExtension(
          answering(session, (sql) => {
            sent(sql);
            return found(false, false)(sql);
          }),
        ),
      );

      expect(left).toEqual({ kind: "not-loaded" });
      expect(sent.mock.calls).toEqual([[AUDIT_ASKED]]);
      expect(auditNotice(left)).toEqual([AUDIT_NOT_LOADED]);
    }));

  it("is not made twice, and nothing is said of it", () =>
    inDatabase(async (database) => {
      const there = await database.alone((session) =>
        auditExtension(answering(session, found(true, true))),
      );

      expect(there).toEqual({ kind: "there" });
      expect(auditNotice(there)).toEqual([]);
    }));

  // The run goes on: what is lost is the kind and name of what a change of
  // the database's shape changed, and a deploy that cannot migrate is worse.
  //
  // Whatever the database refused it with, and not the want of a right alone:
  // pgAudit's README says an extension made with `pgaudit.log` already set
  // can be refused, which is how the parameter group leaves it, and a first
  // deploy that could not migrate for that would be the worst of it.
  it.each([
    ["the user may not make it", "permission denied to create extension", "42501"],
    ["the database will not have it", "pgaudit.log must be unset", "XX000"],
  ])("is said and passed over when %s, and the migrations still apply", (_why, message, code) =>
    inDatabase(async (database) => {
      const told = vi.fn<(line: string) => void>();
      const refusal = Object.assign(new Error(message), { code, severity: "ERROR" });
      const { pending } = await migrationStatus(database, "migrations");
      const refusing: Database = {
        ...database,
        alone: (work) =>
          database.alone((session) =>
            work(
              answering(session, (sql) =>
                sql === MAKE_AUDIT ? Promise.reject(refusal) : found(true, false)(sql),
              ),
            ),
          ),
      };

      expect(await migrate(refusing, "migrations", told)).toEqual(pending);
      expect(told.mock.calls).toEqual([[`${AUDIT_REFUSED} (${refusal.message})`]]);
    }),
  );

  // A connection that broke carries no severity, and Postgres ending the
  // session says `FATAL`: either way there is nothing left to migrate on,
  // and saying "refused" of it would be saying the wrong thing went wrong.
  it.each([
    ["the connection breaks", Object.assign(new Error("could not open"), { code: "ECONNRESET" })],
    [
      "Postgres ends the session",
      Object.assign(new Error("could not open"), { code: "57P01", severity: "FATAL" }),
    ],
  ])("fails the run when %s under it, before any migration", (_why, failure) =>
    inDatabase(async (database) => {
      const broken: Database = {
        ...database,
        alone: (work) =>
          database.alone((session) =>
            work(
              answering(session, (sql) =>
                sql === MAKE_AUDIT ? Promise.reject(failure) : found(true, false)(sql),
              ),
            ),
          ),
      };

      await expect(migrate(broken, "migrations")).rejects.toThrow("could not open");
      expect(await migrationStatus(database, "migrations")).toMatchObject({ fresh: true });
    }),
  );
});

describe("a DATABASE_URL with nothing in it", () => {
  // What a secret that was not found hands a container. Taken for unset, the
  // server started on a database inside itself and said nothing was wrong.
  it.each(["", "  ", "\n"])("is refused, and not taken for one that was never set: %j", (url) =>
    expect(openConfiguredDatabase({ DATABASE_URL: url, DATA_DIR: "memory://" })).rejects.toThrow(
      EMPTY_DATABASE_URL,
    ),
  );

  // What the two entry points ask first, so as to say it in a line.
  it("is told apart from one that is set and from one that is not", () => {
    expect(["", "  ", "\n"].map((url) => databaseUrlIsEmpty({ DATABASE_URL: url }))).toEqual([
      true,
      true,
      true,
    ]);
    expect(databaseUrlIsEmpty({ DATABASE_URL: "postgres://localhost/app" })).toBe(false);
    expect(databaseUrlIsEmpty({})).toBe(false);
    // Empty is a space, a tab and the two that end a line, as the Rust
    // service has it. A no-break space is something, and is refused as a URL
    // that cannot be read by what tries to read it.
    expect(databaseUrlIsEmpty({ DATABASE_URL: " \t\r\n" })).toBe(true);
    expect(databaseUrlIsEmpty({ DATABASE_URL: "\u00a0" })).toBe(false);
    expect(databaseUrlIsEmpty({ DATABASE_URL: "\ufeff" })).toBe(false);
  });

  it("says what to do about it", () => {
    expect(EMPTY_DATABASE_URL).toMatch(/^DATABASE_URL is set and empty\. /);
    expect(EMPTY_DATABASE_URL).toContain("Give it a postgres:// URL, or unset it.");
  });

  it("is not what leaving it unset is", async () => {
    const database = await openConfiguredDatabase({ DATA_DIR: "memory://" });

    onTestFinished(() => database.close());

    expect(database.description).toBe("embedded Postgres in memory://");
  });
});

// DATABASE_PASSWORD_FILE: the password read from a file each time a
// connection is opened, and never from the URL beside it (src/database.ts,
// "The password, from a file"). What is held here is what a deployment
// leans on: that a password changed in the file is the one the next
// connection signs in with, that the file's bytes are the password as they
// are, and that a deployment which is not what somebody believes it is does
// not start.
describe("a database password in a file", () => {
  /** A folder for one test, with a file in it that holds `contents`. */
  const fileHolding = async (contents: string | Buffer): Promise<string> => {
    const directory = await mkdtemp(join(tmpdir(), "password-"));

    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, "password"), contents);
    return join(directory, "password");
  };

  /** A database opened as the environment says, at a stand-in that asks for a password. */
  const opened = async (
    path: string,
    query = "",
  ): Promise<Readonly<{ postgres: StandIn; database: Database }>> => {
    const postgres = await standIn("a password");
    const database = await openConfiguredDatabase({
      // No password in it. The mode is named, as nothing here has TLS.
      DATABASE_URL: `postgres://somebody@127.0.0.1:${postgres.port}/records?sslmode=disable${query}`,
      DATABASE_PASSWORD_FILE: path,
    });

    onTestFinished(() => database.close());
    return { postgres, database };
  };

  /** One statement on a connection that is opened for it and closed after it. */
  const onANewConnection = (database: Database): Promise<number> =>
    database.alone(async (session) => cameDown(await session.client.query("select 1")));

  // The point of the file: whatever keeps it (a mounted secret that follows
  // a database which changes its own password) changes it under a server
  // that is running, and nothing restarts the server.
  it("is read again for each connection that is opened, so a changed file is the next one's password", async () => {
    const path = await fileHolding("the first\n");
    const { postgres, database } = await opened(path);

    await onANewConnection(database);
    await writeFile(path, "the second\n");
    await onANewConnection(database);
    // And by the pool's own connections, which are what requests use.
    await database.client.query("select 1");

    expect(postgres.passwords()).toEqual(["the first", "the second", "the second"]);
    expect(database.description.endsWith(PASSWORD_FROM_FILE)).toBe(true);
  });

  // A password may begin with a space or a brace, and one a service made up
  // holds what ends a URL's password early. Only what ends a line is let go,
  // and only at the end.
  it.each([
    ["a line ending after it", "s3cret\n", "s3cret"],
    ["a line ending as Windows writes one", "s3cret\r\n", "s3cret"],
    ["no line ending at all", "s3cret", "s3cret"],
    ["spaces at both ends, which are the password's", "  s3cret \n", "  s3cret "],
    ["what looks like JSON", '{"password":"s3cret"}\n', '{"password":"s3cret"}'],
    ["what a URL cannot hold as it is", "p@ss/w:rd?#[%41]&=\n", "p@ss/w:rd?#[%41]&="],
    ["a line ending in the middle, which is the password's", "one\ntwo\n", "one\ntwo"],
  ])("is the file's bytes as they are, with %s", async (_what, contents, password) => {
    const { postgres, database } = await opened(await fileHolding(contents));

    await database.client.query("select 1");

    expect(postgres.passwords()).toEqual([password]);
  });

  // The URL is taken apart so that the password can be handed over beside
  // it (`inFields`, in src/database.ts, which leans on something
  // node-postgres does not document). This is what holds that nothing the
  // URL says is lost on the way.
  it("leaves everything else the URL says as it was", async () => {
    const { postgres, database } = await opened(
      await fileHolding("s3cret"),
      "&application_name=the-server",
    );

    await database.client.query("select 1");

    expect(postgres.arrived()).toHaveLength(1);
    expect(postgres.arrived()[0]).toContain("user\0somebody\0");
    expect(postgres.arrived()[0]).toContain("database\0records\0");
    expect(postgres.arrived()[0]).toContain("application_name\0the-server\0");
  });

  it.each([
    ["after the user's name", "postgres://somebody:s3cret@127.0.0.1:1/records"],
    ["in its query", "postgres://somebody@127.0.0.1:1/records?password=s3cret"],
  ])("is refused beside a password in the URL, %s", async (_where, url) => {
    const environment = { DATABASE_URL: url, DATABASE_PASSWORD_FILE: await fileHolding("other") };

    expect(await databasePasswordFrom(environment)).toEqual({
      kind: "refused",
      problem: PASSWORD_GIVEN_TWICE,
    });
    await expect(openConfiguredDatabase(environment)).rejects.toThrow(PASSWORD_GIVEN_TWICE);
    // It says which to take out, and is the Rust service's sentence too.
    expect(PASSWORD_GIVEN_TWICE).toMatch(/^DATABASE_PASSWORD_FILE is set, and DATABASE_URL has/);
    expect(PASSWORD_GIVEN_TWICE).toContain("Take it out of DATABASE_URL");
    expect(PASSWORD_GIVEN_TWICE).not.toContain("s3cret");
  });

  it("is refused with no DATABASE_URL: a password is for a database", async () => {
    const environment = {
      DATABASE_PASSWORD_FILE: await fileHolding("s3cret"),
      DATA_DIR: "memory://",
    };

    expect(await databasePasswordFrom(environment)).toEqual({
      kind: "refused",
      problem: PASSWORD_FOR_NO_DATABASE,
    });
    await expect(openConfiguredDatabase(environment)).rejects.toThrow(PASSWORD_FOR_NO_DATABASE);
  });

  // What a secret that has not arrived is: a file that is not there, or one
  // with nothing in it. Started all the same, the server would sign in with
  // no password, or be refused by its database at the first request.
  it.each([
    ["is not there", undefined, /could not be read from DATABASE_PASSWORD_FILE \(.+\): ENOENT/],
    ["holds nothing", "", /^DATABASE_PASSWORD_FILE \(.+\) is empty\. /],
    ["holds a line ending and nothing else", "\r\n", /^DATABASE_PASSWORD_FILE \(.+\) is empty\. /],
    [
      "is not text",
      Buffer.from([0x70, 0xff, 0xfe]),
      /^DATABASE_PASSWORD_FILE \(.+\) is not text: /,
    ],
    [
      "is longer than a password could be",
      Buffer.alloc(LONGEST_PASSWORD + 1, "a"),
      /^DATABASE_PASSWORD_FILE \(.+\) holds more than 65536 bytes\. /,
    ],
  ])("is refused when the file %s", async (_what, contents, said) => {
    const path = await fileHolding(contents ?? "");

    if (contents === undefined) await rm(path);

    const environment = {
      DATABASE_URL: "postgres://somebody@127.0.0.1:1/records?sslmode=disable",
      DATABASE_PASSWORD_FILE: path,
    };
    const found = await databasePasswordFrom(environment);

    expect(found).toMatchObject({ kind: "refused", problem: expect.stringMatching(said) });
    expect(found).toMatchObject({ problem: expect.stringContaining(path) });
    await expect(openConfiguredDatabase(environment)).rejects.toThrow(said);
  });

  // A server that is running when the file goes: the connection that needed
  // it fails, saying which file, and nothing signs in with no password or
  // with the last one. What is already open goes on answering.
  it("fails a new connection when the file goes, and never signs in without it", async () => {
    const path = await fileHolding("s3cret-and-long-enough-to-look-for\n");
    const { postgres, database } = await opened(path);

    await database.alone(async (session) => {
      await rm(path);

      // The one connection there is is in use here, so the pool opens
      // another for this.
      const failed: unknown = await database.client.query("select 1").then(
        () => undefined,
        (cause: unknown) => cause,
      );

      expect(failed).toBeInstanceOf(Error);
      expect(String(failed)).toContain(`could not be read from DATABASE_PASSWORD_FILE (${path})`);
      expect(String(failed)).not.toContain("s3cret");
      // One sign-in, the first. The connection that failed got as far as
      // being asked and said nothing.
      expect(postgres.passwords()).toEqual(["s3cret-and-long-enough-to-look-for"]);
      // The connection from before the file went is still there.
      expect(cameDown(await session.client.query("select 1"))).toBe(1);
    });
  });

  // A password pasted where the file's name goes is a path too, as far as
  // anything can tell, and a file of that name is not there. What is said of
  // that goes to a log.
  it.each(["s3cret-pasted-here", "secrets/s3cret", "./s3cret"])(
    "does not repeat what was given for the file's name where it is no path from a root: %s",
    async (given) => {
      const environment = {
        DATABASE_URL: "postgres://somebody@127.0.0.1:1/records?sslmode=disable",
        DATABASE_PASSWORD_FILE: given,
      };
      const found = await databasePasswordFrom(environment);

      expect(found).toMatchObject({
        kind: "refused",
        problem: expect.stringMatching(
          /could not be read from DATABASE_PASSWORD_FILE \(a path that /,
        ),
      });
      expect(JSON.stringify(found)).not.toContain("s3cret");
      await expect(openConfiguredDatabase(environment)).rejects.not.toThrow(/s3cret/);
    },
  );

  // The longest there may be is a password, whole. One byte more is not read
  // as one cut short.
  it("reads a password as long as one may be, and no file past that as a shorter one", async () => {
    const whole = await fileHolding(Buffer.alloc(LONGEST_PASSWORD, "a"));
    const found = await databasePasswordFrom({
      DATABASE_URL: "postgres://somebody@127.0.0.1:1/records?sslmode=disable",
      DATABASE_PASSWORD_FILE: whole,
    });

    expect(found.kind).toBe("in-a-file");
    expect(found.kind === "in-a-file" ? (await found.read()).length : 0).toBe(LONGEST_PASSWORD);

    await writeFile(whole, Buffer.alloc(LONGEST_PASSWORD * 4, "a"));

    const longer: unknown =
      found.kind === "in-a-file" ? await found.read().catch((cause: unknown) => cause) : found;

    expect(String(longer)).toMatch(/holds more than 65536 bytes\. /);
    expect(String(longer)).not.toContain("aaaa");
  });

  it("is not asked for when nobody set it: the URL is everything, as before", async () => {
    const postgres = await standIn("a password");
    const environment = {
      DATABASE_URL: `postgres://somebody:in-the-url@127.0.0.1:${postgres.port}/records?sslmode=disable`,
    };

    // Set and empty is nobody having set it, as for every setting but the URL.
    expect(await databasePasswordFrom(environment)).toEqual({ kind: "in-the-url" });
    expect(await databasePasswordFrom({ ...environment, DATABASE_PASSWORD_FILE: " " })).toEqual({
      kind: "in-the-url",
    });

    const database = await openConfiguredDatabase(environment);

    onTestFinished(() => database.close());
    await database.client.query("select 1");

    expect(postgres.passwords()).toEqual(["in-the-url"]);
    expect(database.description).not.toContain("DATABASE_PASSWORD_FILE");
  });
});

/** An IPv4 address of this machine that is not its loopback, where it has one. */
const reachable = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .find((address) => address.family === "IPv4" && !address.internal)?.address;

/**
 * Something to do when every test in this file is over: a server to close.
 *
 * In place of `onTestFinished`, for the tests from here down, which run at
 * the same time as one another. Each opens a port of its own on this machine
 * and shares nothing with the next, and most of what they take is waiting:
 * for a limit of a second, for a client that says nothing. Run in turn they
 * are a third of what this file takes. But `onTestFinished` belongs to
 * whichever test began last, so among tests that overlap it closes one
 * test's server when another test ends. Nothing is lost by a server staying
 * up until the end: nothing else asks it anything.
 *
 * So nothing from here down may share what vitest keeps one of: no
 * `vi.fn()`, no `vi.spyOn`, no stubbed clock, and nothing read from or
 * written to `process.env`.
 */
const leftOpen = new Set<() => unknown>();
const atTheEnd = (close: () => unknown): void => {
  leftOpen.add(close);
};

afterAll(() => Promise.all([...leftOpen].map((close) => close())));

/** What was put on record, and the `Audit` that put it there. */
type Kept = Readonly<{ audit: Audit; entries: () => readonly AuditEntry[] }>;

/**
 * A record of what was put on record, for the same tests. A list of this
 * file's own and not `vi.fn()`: each time a test begins vitest forgets what
 * every mock has been called with, and among tests that overlap that is the
 * record of another test, half way through it.
 */
const keeping = (): Kept => {
  const entries: AuditEntry[] = [];

  return {
    audit: (entry) => {
      entries.push(entry);
    },
    entries: () => entries,
  };
};

describe.concurrent("where the server listens, and for how long it gives a request", () => {
  it("has a default for each setting nobody set", () => {
    const unset = {
      kind: "valid",
      serving: { port: 3000, host: undefined, requestTimeout: 30_000, drain: 0 },
    };

    expect(settingsFrom({})).toEqual(unset);
    // There and empty is what a file that names a setting and gives it
    // nothing hands on: nobody set it.
    expect(
      settingsFrom({ PORT: "", HOST: " ", REQUEST_TIMEOUT_SECONDS: "", DRAIN_SECONDS: "\t" }),
    ).toEqual(unset);
    // And only those four characters are nothing: a no-break space is a
    // value, and no port.
    expect(settingsFrom({ PORT: "\u00a0" })).toMatchObject({ kind: "invalid" });
  });

  it("takes a port, an address and a number of seconds", () => {
    expect(
      settingsFrom({
        PORT: "0",
        HOST: "127.0.0.1",
        REQUEST_TIMEOUT_SECONDS: "5",
        DRAIN_SECONDS: " 15 ",
      }),
    ).toEqual({
      kind: "valid",
      serving: { port: 0, host: "127.0.0.1", requestTimeout: 5000, drain: 15_000 },
    });
    expect(settingsFrom({ PORT: " 8080 ", HOST: "::1" })).toMatchObject({
      serving: { port: 8080, host: "::1" },
    });
    expect(settingsFrom({ HOST: "0.0.0.0" })).toMatchObject({ serving: { host: "0.0.0.0" } });
  });

  it.each(["http", "80.0", "-1", "65536", "0x50", "8e1", "80 80"])(
    "refuses a PORT that is no port: %s",
    (port) => {
      expect(settingsFrom({ PORT: port })).toEqual({
        kind: "invalid",
        problems: [
          `PORT is ${JSON.stringify(port)}. It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for 3000.`,
        ],
      });
    },
  );

  // A name is refused too, `localhost` with the rest: it is two addresses on
  // most machines, and which one a server ends up on is not the server's choice.
  it.each(["localhost", "127.0.0.1:3000", "256.0.0.1", "127.1", "fe80::1%eth0", "[::1]", "*"])(
    "refuses a HOST that is not an address: %s",
    (host) => {
      expect(settingsFrom({ HOST: host })).toEqual({
        kind: "invalid",
        problems: [
          `HOST is ${JSON.stringify(host)}. It is the address to listen on, written as numbers: 127.0.0.1 for this machine alone, 0.0.0.0 for every address it has. Leave it unset for every address.`,
        ],
      });
    },
  );

  it.each(["0", "3601", "30s", "1.5", "-30"])(
    "refuses a REQUEST_TIMEOUT_SECONDS that is no number of seconds: %s",
    (seconds) => {
      expect(settingsFrom({ REQUEST_TIMEOUT_SECONDS: seconds })).toEqual({
        kind: "invalid",
        problems: [
          `REQUEST_TIMEOUT_SECONDS is ${JSON.stringify(seconds)}. It is how long one request may take, in whole seconds: from 1 to 3600. Leave it unset for 30.`,
        ],
      });
    },
  );

  // 0 is a time, the one that is to stop at once, and so is the hour at the
  // other end.
  it.each([
    ["0", 0],
    ["5", 5000],
    ["3600", 3_600_000],
  ])("takes a DRAIN_SECONDS that is a number of seconds: %s", (seconds, drain) => {
    expect(settingsFrom({ DRAIN_SECONDS: seconds })).toMatchObject({ serving: { drain } });
  });

  // What `Number(...)` made a time of (half a second, ten seconds), or no
  // time at all without a word: a server set to wait that does not is one
  // that drops requests each time it is replaced, and says nothing of why.
  it.each(["3601", "5000", "5s", "0.5", "-1", "+5", "1e1", "five"])(
    "refuses a DRAIN_SECONDS that is no number of seconds, and does not take it for none: %s",
    (seconds) => {
      expect(settingsFrom({ DRAIN_SECONDS: seconds })).toEqual({
        kind: "invalid",
        problems: [
          `DRAIN_SECONDS is ${JSON.stringify(seconds)}. It is how long to go on answering after being told to stop, in whole seconds: from 0 to 3600, where 0 is to stop at once. Leave it unset for 0.`,
        ],
      });
    },
  );

  it("says every setting that is wrong, and not the first alone", () => {
    const settings = settingsFrom({
      PORT: "http",
      HOST: "localhost",
      REQUEST_TIMEOUT_SECONDS: "0",
      DRAIN_SECONDS: "soon",
    });

    expect(settings.kind === "invalid" ? settings.problems.length : 0).toBe(4);
  });

  it("says in words which addresses a server is at", () => {
    expect(listeningAt(undefined)).toBe("at every address this machine has");
    expect(listeningAt("127.0.0.1")).toBe("at 127.0.0.1");
  });

  it("listens where it is told, and nowhere else", async () => {
    const listening = await listen(createApp(memoryRepositories()), LOCAL);

    atTheEnd(() => listening.close());

    expect((await fetch(`http://127.0.0.1:${listening.port}/health`)).status).toBe(200);
    // The same port at this machine's other loopback address is nobody's.
    await expect(fetch(`http://[::1]:${listening.port}/health`)).rejects.toThrow();
  });

  // The address that matters: one of this machine's that other machines
  // reach it at. A server at every address passes the test above, since
  // "every address" on most machines leaves out the IPv6 loopback, and
  // answers here. Skipped on a machine that has no such address.
  //
  // What is not done here is the other half, a server at every address
  // answering at this one: a test that listens there is offering what it
  // serves to the network it runs on, which is what `LOCAL` is for. The
  // address is this machine's own, so nothing is in the way of a connection
  // to it but there being no server.
  it.skipIf(reachable === undefined)(
    "does not answer at an address other machines reach this one at",
    async () => {
      const listening = await listen(createApp(memoryRepositories()), LOCAL);

      atTheEnd(() => listening.close());

      await expect(fetch(`http://${reachable}:${listening.port}/health`)).rejects.toThrow();
    },
  );

  it("says so in a line when it cannot listen there", async () => {
    // An address kept for documentation (RFC 5737), which no machine has.
    const elsewhere = { ...LOCAL, host: "192.0.2.1" };
    const cause = await listen(createApp(memoryRepositories()), elsewhere).then(
      (listening) => listening.close().then(() => undefined),
      (refused: unknown) => refused,
    );

    expect(cause).toBeInstanceOf(Error);
    expect(unbound(elsewhere, cause)).toMatch(
      /^Cannot listen at 192\.0\.2\.1, port 0 \(.+\)\. HOST has to be an address this machine has, and PORT a port nothing else has taken\.$/,
    );
  });
});

/** A promise nothing ever settles: an answer that does not come. */
const never = <Value>(): Promise<Value> => new Promise<Value>(() => {});

/** Storage in memory whose every list is still being waited for. */
const stalled = (): Repositories => {
  const repositories = memoryRepositories();

  return {
    ...repositories,
    ...Object.fromEntries(
      Object.entries(repositories).map(([name, repository]) => [
        name,
        { ...repository, list: never },
      ]),
    ),
  };
};

/** What a connection was sent back, and how long the server took to close it. */
type Heard = Readonly<{ wire: string; closedAfter: number }>;

/**
 * Opens a connection to a port on this machine and writes each of `steps`
 * to it: text at once, and a number is so many milliseconds to wait first.
 * Then `drip`, if there is one, again and again, so often. Resolves what the
 * server sent and when it closed the connection, which a server that never
 * does leaves to the test's own time limit. Unless `atMost` says how long to
 * wait before hanging up from this end: a test that asks whether the server
 * closed at once then has `closedAfter` no less than that, and fails there
 * and not half a minute on.
 */
const conversation = (
  port: number,
  steps: readonly (string | number)[],
  drip?: Readonly<{ every: number; text: string }>,
  atMost?: number,
): Promise<Heard> =>
  new Promise<Heard>((resolve) => {
    const started = Date.now();
    const socket = connect(port, "127.0.0.1");
    const heard: string[] = [];
    const patience = atMost === undefined ? undefined : setTimeout(() => socket.destroy(), atMost);
    const dripping =
      drip === undefined
        ? undefined
        : setInterval(() => {
            if (!socket.destroyed) socket.write(drip.text);
          }, drip.every);

    socket.setEncoding("latin1");
    socket.on("data", (chunk: string) => heard.push(chunk));
    // A connection the server cut off is a closed one, which is what is asked.
    socket.on("error", () => undefined);
    socket.once("close", () => {
      clearInterval(dripping);
      clearTimeout(patience);
      resolve({ wire: heard.join(""), closedAfter: Date.now() - started });
    });
    void steps.reduce<Promise<void>>(
      (sent, step) =>
        sent.then(() =>
          typeof step === "number"
            ? new Promise<void>((waited) => setTimeout(waited, step))
            : new Promise<void>((written) => {
                if (socket.destroyed) written();
                else socket.write(Buffer.from(step, "latin1"), () => written());
              }),
        ),
      Promise.resolve(),
    );
  });

/** A request written out whole, sent to a port on this machine: everything it is answered, until the server hangs up. */
const answeredBytes = (port: number, bytes: string): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");

    socket.once("error", reject);
    text(socket).then(resolve, reject);
    socket.write(Buffer.from(bytes, "latin1"));
  });

describe.skipIf(listable.length === 0).concurrent("a request that takes too long", () => {
  /** The app over storage that never answers a list, giving each request so long. */
  const impatient = async (milliseconds: number): Promise<number> => {
    const listening = await listen(createApp(stalled(), undefined, everyRole, unrecorded), {
      ...LOCAL,
      requestTimeout: milliseconds,
    });

    atTheEnd(() => listening.close());
    return listening.port;
  };

  it("is answered 408, with nothing after it, and its connection is closed", async () => {
    const port = await impatient(200);

    // Every byte of it: what Node's own server answers a request it gave up
    // on, so that a client sees one answer whichever of them ran out of time.
    expect(
      await answeredBytes(port, `GET /${listable[0]} HTTP/1.1\r\nHost: app.test\r\n\r\n`),
    ).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
  });

  it("is a 408 to a client that reads answers and not bytes", async () => {
    const response = await fetch(`http://127.0.0.1:${await impatient(200)}/${listable[0]}`);

    expect([response.status, response.headers.get("connection"), await response.text()]).toEqual([
      408,
      "close",
      "",
    ]);
  });

  it("leaves a request that is answered in time alone", async () => {
    const port = await impatient(200);
    const answered = await fetch(`http://127.0.0.1:${port}/health`);

    expect(answered.status).toBe(200);
    // Long enough for its time to have run out, had anything still been
    // counting: a connection kept open after an answer is not a request.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
  });

  // Two requests sent one behind the other on one connection, before either
  // is answered. Node hands both over at once and sends their answers in
  // order, so the connection is the first one's until that is sent whole.
  // The second runs out of time here while it is not its turn, and its 408
  // goes after the first answer and never into it.
  it("is answered after the request ahead of it on the same connection, and not into its answer", async () => {
    const port = await impatient(200);
    const { wire } = await conversation(port, [
      `GET /health HTTP/1.1\r\nHost: app.test\r\n\r\nGET /${listable[0]} HTTP/1.1\r\nHost: app.test\r\n\r\n`,
    ]);
    const second = wire.indexOf("HTTP/1.1 408 ");

    // One whole answer, then the other, and nothing after.
    expect(wire.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
    expect(wire.slice(0, second).endsWith('{"ok":true}')).toBe(true);
    expect(wire.slice(second)).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
  });

  it("ends the connection for the request behind it too, which is answered nothing", async () => {
    const port = await impatient(200);
    const { wire } = await conversation(port, [
      `GET /${listable[0]} HTTP/1.1\r\nHost: app.test\r\n\r\nGET /health HTTP/1.1\r\nHost: app.test\r\n\r\n`,
    ]);

    expect(wire).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
  });

  // The same wait, for an answer ahead that has begun and is not yet whole:
  // one that is written a piece at a time. Asked of `answeredWithin` itself,
  // around a server that does that, because nothing this project generates
  // answers in pieces. The 408 for the request behind goes after the last
  // piece, and never between two.
  it("waits for an answer ahead of it that is still being written", async () => {
    const server = createHttpServer((request, response) => {
      if (request.url !== "/first") return;

      response.write("one,");
      setTimeout(() => response.end("two"), 500);
    });

    server.prependListener("request", answeredWithin(200));
    await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
    atTheEnd(() => void server.close());

    const { wire } = await conversation((server.address() as AddressInfo).port, [
      "GET /first HTTP/1.1\r\nHost: app.test\r\n\r\nGET /second HTTP/1.1\r\nHost: app.test\r\n\r\n",
    ]);
    const second = wire.indexOf("HTTP/1.1 408 ");

    // Both pieces, the line that ends an answer sent in pieces, and then the
    // 408 and nothing else.
    expect(wire.slice(0, second)).toMatch(/\r\n4\r\none,\r\n3\r\ntwo\r\n0\r\n\r\n$/);
    expect(wire.slice(second)).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
  });

  // Not later than it says, either: an answer that came of a limit ten times
  // too long is still a 408.
  it("is answered when its time is up, and not long after", async () => {
    const { wire, closedAfter } = await conversation(await impatient(200), [
      `GET /${listable[0]} HTTP/1.1\r\nHost: app.test\r\n\r\n`,
    ]);

    expect(wire.startsWith("HTTP/1.1 408 ")).toBe(true);
    expect(closedAfter).toBeGreaterThanOrEqual(150);
    expect(closedAfter).toBeLessThan(1200);
  });
});

// The other half of the same limit, which is Node's to keep (`limitsOf`, in
// src/timeout.ts): how long a request may take to arrive. Node looks at its
// connections every so often and not at each as its time is up, a second
// apart at the least, so each of these is over within the limit and a
// second, and is given half a second more than that here.
describe.concurrent("a request that takes too long to arrive", () => {
  const LIMIT = 300;
  const OVER_BY = LIMIT + 1000 + 500;

  const impatient = async (): Promise<number> => {
    const listening = await listen(createApp(memoryRepositories()), {
      ...LOCAL,
      requestTimeout: LIMIT,
    });

    atTheEnd(() => listening.close());
    return listening.port;
  };

  it("is closed on a client that sends its header lines one at a time, for ever", async () => {
    const { wire, closedAfter } = await conversation(
      await impatient(),
      ["GET /health HTTP/1.1\r\nHost: app.test\r\n"],
      { every: 50, text: "X-More: 1\r\n" },
    );

    // Closed, in time, and what is promised of the answer is that it is no
    // other: Node's own, or the framework's in its place, 408 either way. A
    // client that is still sending when the connection goes can lose the
    // answer to the reset that follows it (on Windows, now and then), so that
    // it was read is not what is asked.
    expect(wire === "" || wire.startsWith("HTTP/1.1 408 Request Timeout\r\n")).toBe(true);
    expect(closedAfter).toBeGreaterThanOrEqual(LIMIT - 50);
    expect(closedAfter).toBeLessThan(OVER_BY);
  });

  // What Node is told, to the number: the header lines never have longer
  // than a minute, however long a request is given, and never no limit.
  it("gives header lines the request's time, and a minute at most", () => {
    expect(limitsOf(2000)).toEqual({
      requestTimeout: 2000,
      headersTimeout: 2000,
      connectionsCheckingInterval: 1000,
    });
    expect(limitsOf(300_000)).toEqual({
      requestTimeout: 300_000,
      headersTimeout: 60_000,
      connectionsCheckingInterval: 30_000,
    });
  });

  it("is closed on a client that connects and sends nothing", async () => {
    const { wire, closedAfter } = await conversation(await impatient(), []);

    expect(wire.startsWith("HTTP/1.1 408 Request Timeout\r\n")).toBe(true);
    expect(closedAfter).toBeLessThan(OVER_BY);
  });

  // An answer does not wait for a body nobody is going to read: a caller who
  // is turned away is answered at once, and so is anybody asking for
  // something that takes none. What becomes of the connection is `closing`,
  // in src/timeout.ts: the answer says it is the last on it, and it is. Asked
  // of a server that gives a request a long time, so that a connection closed
  // with its answer is told from one closed when the body's time ran out.
  describe("answered before its body has been read", () => {
    const patient = async (audit: Audit = unrecorded): Promise<number> => {
      const listening = await listen(createApp(memoryRepositories(), undefined, everyRole, audit), {
        ...LOCAL,
        requestTimeout: 30_000,
      });

      atTheEnd(() => listening.close());
      return listening.port;
    };

    /** How many answers a connection was sent. */
    const answers = (wire: string): number => wire.split("HTTP/1.1 ").length - 1;

    it("is told the connection is closing, and it closes, while the body is still on its way", async () => {
      const { wire, closedAfter } = await conversation(
        await patient(),
        ["GET /health HTTP/1.1\r\nHost: app.test\r\nContent-Length: 100000\r\n\r\n"],
        { every: 50, text: "x" },
        AT_ONCE,
      );

      expect(wire.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
      expect(wire).toMatch(/\r\nconnection: close\r\n/i);
      expect(wire).toContain('{"ok":true}');
      // One answer and nothing after it, on a connection that is gone long
      // before anything would have given up on the body.
      expect(answers(wire)).toBe(1);
      expect(closedAfter).toBeLessThan(AT_ONCE);
    });

    it("is told the same when the body had arrived whole, and was not read", async () => {
      const { wire, closedAfter } = await conversation(
        await patient(),
        ["GET /health HTTP/1.1\r\nHost: app.test\r\nContent-Length: 2\r\n\r\n{}"],
        undefined,
        AT_ONCE,
      );

      expect(wire.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
      expect(wire).toMatch(/\r\nconnection: close\r\n/i);
      expect(answers(wire)).toBe(1);
      expect(closedAfter).toBeLessThan(AT_ONCE);
    });

    // The rule asks whether a body is on its way and not what the method is.
    // A HEAD is the one request other than a GET that every project answers,
    // whatever its resources and whoever may write to them.
    it("is told the same whatever the method is", async () => {
      const { wire, closedAfter } = await conversation(
        await patient(),
        ["HEAD /health HTTP/1.1\r\nHost: app.test\r\nContent-Length: 100000\r\n\r\n"],
        { every: 50, text: "x" },
        AT_ONCE,
      );

      expect(wire.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
      expect(wire).toMatch(/\r\nconnection: close\r\n/i);
      expect(answers(wire)).toBe(1);
      expect(closedAfter).toBeLessThan(AT_ONCE);
    });

    // The other side of the rule: a body that was read to its end leaves the
    // connection as it found it, whatever the answer. Read whole and found
    // not to be JSON here, and the request behind it is answered too.
    it.skipIf(creatable.length === 0)(
      "keeps its connection when the body was read whole",
      async () => {
        const { wire } = await conversation(await patient(), [
          `POST /${creatable[0]?.resource} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 1\r\n\r\nx`,
          100,
          "GET /health HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\n\r\n",
        ]);
        const second = wire.indexOf("HTTP/1.1 200 OK\r\n");

        expect(wire.startsWith("HTTP/1.1 400 ")).toBe(true);
        expect(wire.slice(0, second)).not.toMatch(/\r\nconnection: close\r\n/i);
        // Kept, and said to be, with how long for: what a client that pools
        // its connections goes by, to send nothing down one about to close.
        expect(wire.slice(0, second)).toMatch(/\r\nkeep-alive: timeout=\d+\r\n/i);
        expect(second).toBeGreaterThan(0);
        expect(wire).toContain('{"ok":true}');
      },
    );
  });

  // What is put on record for a body that was cut off by time is what its
  // sender was told: 408, and not that the body was malformed, which is what
  // half a body looks like to whatever was reading it. Whichever clock gave
  // up on it, this file's or Node's own.
  describe.skipIf(creatable.length === 0)("with a body still to come when its time is up", () => {
    const recording = async (limit: number): Promise<Readonly<{ port: number; kept: Kept }>> => {
      const kept = keeping();
      const listening = await listen(
        createApp(memoryRepositories(), undefined, everyRole, kept.audit),
        { ...LOCAL, requestTimeout: limit },
      );

      atTheEnd(() => listening.close());
      return { port: listening.port, kept };
    };
    const at = `/${creatable[0]?.resource}`;
    const head = `POST ${at} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n`;
    /** What was put on record, once whatever was reading the body has been told it gets no more. */
    const recorded = async (kept: Kept): Promise<readonly unknown[]> => {
      await vi.waitFor(() => expect(kept.entries().length).toBeGreaterThan(0), { timeout: 2000 });

      return kept.entries().map((entry) => ({
        operation: entry.operation,
        status: entry.status,
      }));
    };

    it("is on record as 408 when this server's own clock gave up on it", async () => {
      const { port, kept } = await recording(300);
      const { wire, closedAfter } = await conversation(port, [`${head}{"`]);

      // If anything was said it was 408. (A client still sending can lose the
      // answer to the reset that follows it, on some systems.)
      expect(wire === "" || wire.startsWith("HTTP/1.1 408 Request Timeout\r\n")).toBe(true);
      expect(closedAfter).toBeLessThan(OVER_BY);
      expect(await recorded(kept)).toEqual([{ operation: "create", status: 408 }]);
    });

    // Node counts from a request's first byte and this server from its last
    // header line, so a request whose header lines took their time is one
    // Node gives up on first: a second and a half in all, of which the header
    // lines take most, and Node looks every second.
    it("is on record as 408 when Node's clock gave up on it", async () => {
      const { port, kept } = await recording(1500);
      const [line, ...lines] = head.split("\r\n");
      const { wire, closedAfter } = await conversation(port, [
        `${line}\r\n`,
        1200,
        `${lines.join("\r\n")}{"`,
      ]);

      expect(wire === "" || wire.startsWith("HTTP/1.1 408 Request Timeout\r\n")).toBe(true);
      // Before this server's own clock would have: 1.2 seconds, and 1.5 more.
      expect(closedAfter).toBeLessThan(2650);
      expect(await recorded(kept)).toEqual([{ operation: "create", status: 408 }]);
    });
  });
});

// How a server stops once `src/server.ts` is done draining: `close`, which
// is `stoppedWithin` (src/timeout.ts) under every framework. Node's own
// `close` waits for every connection that is in the middle of anything, and
// stops keeping time on them as it does. One client that had sent half of a
// request's header lines kept a stopping server up until its container was
// killed, and nothing that comes after the stop was reached: not the wait
// for the database, not the line that says what was left.
describe.concurrent("a server told to stop", () => {
  /** Far less than any limit here: a stop that ends this soon waited for nothing. */
  const SOON = 1000;

  /** A server that gives a request so long, and is stopped when the test is over if not before. */
  const stopping = async (
    limit: number,
    repositories: Repositories = memoryRepositories(),
  ): Promise<Listening> => {
    const listening = await listen(createApp(repositories, undefined, everyRole, unrecorded), {
      ...LOCAL,
      requestTimeout: limit,
    });

    atTheEnd(() => listening.close());
    return listening;
  };

  /** How long something took to resolve, and `Infinity` when it had not after `patience`. */
  const took = (ending: () => Promise<void>, patience: number): Promise<number> => {
    const started = Date.now();

    return Promise.race([
      ending().then(() => Date.now() - started),
      new Promise<number>((late) => setTimeout(() => late(Infinity), patience)),
    ]);
  };

  /** A moment for what was written to arrive. */
  const arrived = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100));

  it.each([
    ["is half way through its header lines", ["GET /health HTTP/1.1\r\nHost: app.test\r\n"]],
    // To Node 22 a connection nothing has been sent on is one in use.
    ["has connected and sent nothing", []],
  ])("does not wait for a client that %s", async (_, steps) => {
    const listening = await stopping(30_000);
    // Each client hangs up by itself in the end, so that a server which did
    // wait fails here and is not waited for in its turn.
    const client = conversation(listening.port, steps, undefined, 3 * SOON);

    await arrived();

    expect(await took(listening.close, 2 * SOON)).toBeLessThan(SOON);
    expect(await client).toMatchObject({ wire: "" });
  });

  // A request that had been handed over has its time, to the end of it, and
  // the client that had not finished asking is closed on when that one has
  // been answered: no sooner, and not a moment later.
  it.skipIf(listable.length === 0)(
    "answers what it had been asked, and then waits for nobody",
    async () => {
      const LIMIT = 400;
      const listening = await stopping(LIMIT, stalled());
      const asked = conversation(
        listening.port,
        [`GET /${listable[0]} HTTP/1.1\r\nHost: app.test\r\n\r\n`],
        undefined,
        3 * SOON,
      );
      const unfinished = conversation(
        listening.port,
        ["GET /health HTTP/1.1\r\nHost: app.test\r\n"],
        undefined,
        3 * SOON,
      );

      await arrived();

      const stopped = await took(listening.close, 3 * SOON);

      // The limit, less the moment waited above, and well short of the limit
      // and a tenth (a second, for a limit this short), which is when what
      // is left would have been closed whatever it was.
      expect(stopped).toBeGreaterThanOrEqual(LIMIT - 200);
      expect(stopped).toBeLessThan(LIMIT + 500);
      expect((await asked).wire).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
      expect(await unfinished).toMatchObject({ wire: "" });
    },
  );

  // The two steps themselves, asked of Node's server with nothing in front
  // of it and a listener that never answers: nothing but the last step ends
  // a request like that.
  const unanswering = async (
    limit: number,
  ): Promise<Readonly<{ port: number; stop: () => Promise<void> }>> => {
    const server = createHttpServer(() => undefined);
    const stop = stoppedWithin(server, limit);

    atTheEnd(() => {
      server.closeAllConnections();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    return { port: (server.address() as AddressInfo).port, stop };
  };

  it("closes whatever is left when a request's time and a tenth have passed", async () => {
    const { port, stop } = await unanswering(200);
    const client = conversation(
      port,
      ["GET / HTTP/1.1\r\nHost: app.test\r\n\r\n"],
      undefined,
      3000,
    );

    await arrived();

    const stopped = await took(stop, 3000);

    // 200 milliseconds, and a second: a tenth is never less.
    expect(stopped).toBeGreaterThanOrEqual(1150);
    expect(stopped).toBeLessThan(2200);
    expect(await client).toMatchObject({ wire: "" });
  });

  // Two requests on one connection, the second waiting its turn behind the
  // first, and a client that hangs up on both. On Node 22 the second answer
  // is never told that its connection has gone, and a count kept by answers
  // alone would say for good that something was still being answered.
  it("does not go on counting a request whose connection has gone", async () => {
    const { port, stop } = await unanswering(200);

    await conversation(
      port,
      ["GET /one HTTP/1.1\r\nHost: app.test\r\n\r\nGET /two HTTP/1.1\r\nHost: app.test\r\n\r\n"],
      undefined,
      100,
    );
    await arrived();

    const waiting = conversation(port, ["GET / HTTP/1.1\r\nHost: app.test\r\n"], undefined, 3000);

    await arrived();

    // At once, and not at the 1.2 seconds of the test above.
    expect(await took(stop, 3000)).toBeLessThan(SOON);
    expect(await waiting).toMatchObject({ wire: "" });
  });
});

/** Every write that is not open to anyone and takes a body, with the address it is asked at. */
const closedWrites = ruled
  .filter(
    ({ operation, grant }) =>
      grant !== "anyone" && (operation === "create" || operation === "update"),
  )
  .map(({ resource, operation }) => ({
    resource,
    method: ASKED[operation].method,
    at: ASKED[operation].one ? `/${resource}/00000000-0000-4000-8000-000000000000` : `/${resource}`,
  }));

/** Reads until an answer's head is whole, or until there is no more to read. */
const headFrom = async (chunks: AsyncIterator<unknown>, heard: string): Promise<string> => {
  if (heard.includes("\r\n\r\n")) return heard;

  const next = await chunks.next();

  return next.done === true ? heard : headFrom(chunks, heard + String(next.value));
};

/**
 * How long a refusal may take that does not wait for a body: far less than
 * any limit on a request, Node's own included, so that an answer which came
 * of giving up on the body is not taken for one that never waited for it.
 */
const AT_ONCE = 2000;

/**
 * Sends a request's head and whatever of its body is given, never ends it,
 * and resolves the status it is answered with and whether that was at once.
 * A server that waits for the rest of the body before it answers never
 * answers this until something gives up on the body, which is not at once.
 *
 * An answer is not waited for past that: nothing heard by then is no status
 * (`NaN`) and not at once. The server would say 408 in the end, half a
 * minute on, and what it says then is not what is being asked here.
 */
const statusOf = async (
  port: number,
  bytes: string,
): Promise<Readonly<{ status: number; atOnce: boolean }>> => {
  const started = Date.now();
  const socket = connect(port, "127.0.0.1");
  const patience = new AbortController();

  socket.setEncoding("latin1");
  socket.write(Buffer.from(bytes, "latin1"));

  try {
    const head = await Promise.race([
      // Cut off below once the wait is over, which is no answer and not a failure.
      headFrom(socket[Symbol.asyncIterator](), "").catch(() => ""),
      new Promise<string>((silent) => {
        const waited = setTimeout(() => silent(""), AT_ONCE);

        // Or the test's process would stay up for it after an answer came.
        patience.signal.addEventListener("abort", () => clearTimeout(waited));
      }),
    ]);

    return { status: Number(head.split(" ")[1]), atOnce: Date.now() - started < AT_ONCE };
  } finally {
    patience.abort();
    socket.destroy();
  }
};

// Who is asking is settled before a byte of what they sent is read. Read
// first, a body is taken in whole (up to the limit, for every caller there
// is) on behalf of somebody the next line turns away, and a caller who may
// not write learns from a 413 or a 400 what a caller who may would have.
// Nothing to try in a project whose routes are open: nobody is refused there.
describe.skipIf(closedWrites.length === 0).concurrent("a caller who may not write", () => {
  const refusing = async (identify: Identify): Promise<number> => {
    const listening = await listen(
      createApp(memoryRepositories(), undefined, identify, unrecorded),
      LOCAL,
    );

    atTheEnd(() => listening.close());
    return listening.port;
  };

  it.each(closedWrites)(
    "is refused $method $at before the body has arrived",
    async ({ method, at }) => {
      const port = await refusing(nobody);

      // A hundred bytes promised and two sent: the rest never comes.
      expect(
        await statusOf(
          port,
          `${method} ${at} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"`,
        ),
      ).toEqual({ status: 401, atOnce: true });
    },
  );

  it.each(closedWrites)(
    "is refused $method $at whatever the size of what they would send",
    async ({ method, at }) => {
      const port = await refusing(nobody);

      // Far more than any body may be, by its own account: answered as a
      // caller who may not, and not as one whose body is too large.
      expect(
        await statusOf(
          port,
          `${method} ${at} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 1000000000\r\n\r\n{"`,
        ),
      ).toEqual({ status: 401, atOnce: true });
    },
  );

  it.each(
    closedWrites.filter(({ resource, method }) =>
      ruled.some(
        (rule) =>
          rule.resource === resource &&
          ASKED[rule.operation].method === method &&
          rule.grant !== "signed-in",
      ),
    ),
  )(
    "is refused $method $at as somebody known who holds no role, the same",
    async ({ method, at }) => {
      const port = await refusing(noRoles);

      expect(
        await statusOf(
          port,
          `${method} ${at} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"`,
        ),
      ).toEqual({ status: 403, atOnce: true });
    },
  );

  // A caller who is let in, whose body arrived whole with the request, and
  // who took until after the time was up to identify (an identity provider
  // that is slow with its keys). They were answered 408. The body is there,
  // and it is not read: nothing is created, and what is on record is the 408.
  it.each(closedWrites.filter(({ method }) => method === "POST"))(
    "changes nothing with $method $at when they are only identified once the time is up",
    async ({ method, at, resource }) => {
      const kept = keeping();
      const slow: Identify = (...asked) =>
        new Promise((resolve) => setTimeout(resolve, 450)).then(() => everyRole(...asked));
      const listening = await listen(createApp(memoryRepositories(), undefined, slow, kept.audit), {
        ...LOCAL,
        requestTimeout: 300,
      });

      atTheEnd(() => listening.close());

      const body = JSON.stringify(
        creatable.find((example) => example.resource === resource)?.bodies.create ?? {},
      );
      const { wire } = await conversation(
        listening.port,
        [
          `${method} ${at} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
        ],
        undefined,
        AT_ONCE,
      );

      expect(wire).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
      await vi.waitFor(() => expect(kept.entries().length).toBeGreaterThan(0), { timeout: 2000 });
      expect(kept.entries().map((entry) => [entry.operation, entry.status])).toEqual([
        ["create", 408],
      ]);
    },
  );

  // And what becomes of the connection a refused caller is answered on, with
  // their body still on its way: it is closed with the answer, which says so,
  // and nothing is written on it afterwards. Left open, it is where the 408
  // for the abandoned body would be written later, to be read as the answer
  // to whatever that client, or a proxy sharing the connection, asked next.
  it.each(closedWrites)(
    "has the connection closed with the answer to $method $at, and nothing after it",
    async ({ method, at }) => {
      const { wire, closedAfter } = await conversation(
        await refusing(nobody),
        [
          `${method} ${at} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n{"`,
        ],
        { every: 50, text: "x" },
        AT_ONCE,
      );

      expect(wire.startsWith("HTTP/1.1 401 ")).toBe(true);
      expect(wire).toMatch(/\r\nconnection: close\r\n/i);
      expect(wire.split("HTTP/1.1 ").length - 1).toBe(1);
      expect(closedAfter).toBeLessThan(AT_ONCE);
    },
  );
});

// ---- A write from another site -----------------------------------------------
//
// A page on any site can have a browser send a write to an address it
// knows: a form, or a request that reads no answer (`fetch` with
// `mode: "no-cors"`). The browser sends it with whatever it holds for the
// address, a certificate first of all: with `"auth": "client-certificate"`
// who is calling is nothing the page has to know or send. Such a request
// carries a body of the page's choosing under one of three types, none of
// them JSON, and the browser says on it where it comes from
// (`Sec-Fetch-Site`, and `Origin`).
//
// Two things refuse it, each by itself, and these hold both, asked of this
// service directly, where a browser can be pointed as at any address:
//
// - what the service listens with takes no write that a browser says comes
//   from another site (`src/cross-site.ts`, which `test/cross-site.test.ts`
//   holds case by case);
// - the generated routes read a body as JSON only where it says it is JSON,
//   and answer any other 415 with nothing read.

/** A resource whose example can be created, and listed to see whether it was. */
const MADE = creatable.find(({ resource }) => listable.includes(resource));

/** What a browser writes on a request that a page of another site had it send. */
const FROM_ELSEWHERE = { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" };

/** What `fetch` calls a body of text it is given, with no type said. */
const AS_TEXT = "text/plain;charset=UTF-8";

describe.skipIf(MADE === undefined)(
  "a write that a page of another site had a browser send",
  () => {
    const path = `/${MADE?.resource ?? ""}`;
    const body = JSON.stringify(MADE?.bodies.create);
    /** The write, with these headers, and how many records there are afterwards. */
    const written = async (
      ask: Ask,
      headers: Readonly<Record<string, string>>,
      method = "POST",
      at = path,
    ): Promise<Readonly<{ status: number; error: unknown; held: unknown }>> => {
      const answer = await ask(at, { method, headers, body });
      const said = read(await answer.text());
      const listed = (await (await ask(path)).json()) as Page;

      return {
        status: answer.status,
        error:
          typeof said === "object" && said !== null && "error" in said ? said.error : undefined,
        held: listed.total,
      };
    };

    it("is taken from a page of this origin, and from what is no browser at all", async () => {
      const ask = await serving(memoryRepositories());

      expect(
        await written(ask, { "sec-fetch-site": "same-origin", "content-type": "application/json" }),
      ).toMatchObject({ status: 201, held: 1 });
      // A program says neither header, and is asked for nothing more than its
      // body's type. Of a service of its own: the same body twice may be one
      // value too many of a field that is unique.
      expect(
        await written(await serving(memoryRepositories()), { "content-type": "application/json" }),
      ).toMatchObject({ status: 201, held: 1 });
    });

    it("is refused where the browser says it comes from another site, and stores nothing", async () => {
      const ask = await serving(memoryRepositories());

      // As `fetch(url, { method: "POST", mode: "no-cors", credentials:
      // "include", body })` sends it: a body that reads as JSON, called text.
      expect(await written(ask, { ...FROM_ELSEWHERE, "content-type": AS_TEXT })).toEqual({
        status: 403,
        error: "cross_site",
        held: 0,
      });
      // And whatever it calls its body: the listener does not ask.
      expect(
        await written(ask, { ...FROM_ELSEWHERE, "content-type": "application/json" }),
      ).toMatchObject({ status: 403, held: 0 });
    });

    it("is refused from a sibling of this site too, which is somebody else", async () => {
      const ask = await serving(memoryRepositories());

      expect(
        await written(ask, { "sec-fetch-site": "same-site", "content-type": "application/json" }),
      ).toMatchObject({ status: 403, held: 0 });
    });

    it("is refused where a browser says only where the page is, and that is not here", async () => {
      const ask = await serving(memoryRepositories());

      // A browser too old for `Sec-Fetch-Site` still says `Origin` on a write.
      expect(
        await written(ask, {
          origin: "https://elsewhere.example",
          "content-type": "application/json",
        }),
      ).toMatchObject({ status: 403, held: 0 });
    });

    it("is refused by the routes for a body that does not say it is JSON, with nothing read", async () => {
      const ask = await serving(memoryRepositories());

      // What gets past the listener: a request with neither header on it.
      expect(await written(ask, { "content-type": AS_TEXT })).toEqual({
        status: 415,
        error: "unsupported_media_type",
        held: 0,
      });
      // A form's two other types, and no type at all.
      expect(
        await written(ask, { "content-type": "application/x-www-form-urlencoded" }),
      ).toMatchObject({ status: 415, held: 0 });
      expect(await written(ask, { "content-type": "multipart/form-data" })).toMatchObject({
        status: 415,
        held: 0,
      });
      // JSON under any other name is not what the routes were told to read.
      expect(await written(ask, { "content-type": "application/merge-patch+json" })).toMatchObject({
        status: 415,
        held: 0,
      });
      // And JSON said with a character set, in any case, is JSON.
      expect(
        await written(ask, { "content-type": "Application/JSON; charset=utf-8" }),
      ).toMatchObject({ status: 201, held: 1 });
    });

    // What is on record of such a write, which the README says in so many
    // words. One the routes refused is an attempt like any other, on record
    // as the 415 it was answered with. One refused where it arrived reached
    // no route, so nothing is on record of it: nothing was tried on a record.
    it("is on record as the 415 the routes answered with, and not at all where it reached no route", async () => {
      const kept = keeping();
      const ask = await serving(memoryRepositories(), everyRole, kept.audit);
      // The list that `written` reads after each write is on record too
      // where the project puts reads there, so the creates are picked out.
      const creates = (): readonly unknown[] =>
        kept
          .entries()
          .filter((entry) => entry.operation === "create")
          .map((entry) => entry.status);

      expect((await written(ask, { ...FROM_ELSEWHERE, "content-type": AS_TEXT })).status).toBe(403);
      expect(creates()).toEqual([]);
      expect((await written(ask, { "content-type": AS_TEXT })).status).toBe(415);
      expect(creates()).toEqual([415]);
    });

    // The routes' rule rests on one thing a browser does: a page of another
    // site that would send `application/json` has to ask first (`OPTIONS`,
    // a preflight), and goes on only where the answer names its origin.
    // Nothing in this project answers that way. Were something added that
    // does (a CORS package with every origin let in), JSON would stop being
    // a type that only this app's own pages can send, and what the service
    // listens with would be the one refusal left. So this fails on the day
    // that is added, and whoever added it reads this first.
    it("gives a page of another site that asks first no leave to send JSON", async () => {
      const ask = await serving(memoryRepositories());
      const lets = (answer: Response): readonly string[] =>
        [...answer.headers.keys()].filter((name) => name.startsWith("access-control-"));
      const asked = await ask(path, {
        method: "OPTIONS",
        headers: {
          origin: "https://elsewhere.example",
          "sec-fetch-site": "cross-site",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });
      // Nor is an answer to a read one that a page elsewhere is let look at.
      const listed = await ask(path, { headers: { origin: "https://elsewhere.example" } });

      expect(lets(asked)).toEqual([]);
      expect(lets(listed)).toEqual([]);
    });

    it.runIf(MADE?.operations.includes("update") === true)(
      "is refused the same for a body that replaces a record, or changes one",
      async () => {
        const ask = await serving(memoryRepositories());
        const made = await send(ask, "POST", path, MADE?.bodies.create);
        const key = (made.body as Readonly<Record<string, unknown>>)[MADE?.key ?? ""];
        const one = `${path}/${encodeURIComponent(String(key))}`;
        const replaced = JSON.stringify(MADE?.bodies.replace);
        const sent = async (method: string, headers: Readonly<Record<string, string>>) =>
          (await ask(one, { method, headers, body: replaced })).status;

        expect(made.status).toBe(201);
        expect(await sent("PUT", { "content-type": AS_TEXT })).toBe(415);
        expect(await sent("PATCH", { "content-type": AS_TEXT })).toBe(415);
        expect(await sent("PUT", { ...FROM_ELSEWHERE, "content-type": "application/json" })).toBe(
          403,
        );
        expect(await sent("PATCH", { ...FROM_ELSEWHERE, "content-type": "application/json" })).toBe(
          403,
        );
        // The record is as it was made.
        expect((await send(ask, "GET", one)).body).toEqual(made.body);
        // And the same body is taken from where the first was.
        expect(await sent("PUT", { "content-type": "application/json" })).toBe(200);
      },
    );
  },
);
