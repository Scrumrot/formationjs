import { afterAll, describe, expect, it } from "vitest";

import type { Said } from "../../golden-rust/spec/graphql-asking";
import { settled } from "../../golden-rust/spec/graphql-services";
import { DATABASE_URL } from "../../golden-rust/spec/serving";
import type { Recorded, Who } from "./asking";
import { authorization, BOOM, bothInMemory, bothInPostgres, inTurn, NO_KEY } from "./asking";
import type { Entry } from "./service";
import { dropSchemas, isBuilt } from "./service";

// Whose each record is, asked through GraphQL: a record that is not the caller's
// is as one there is none of, by its key, behind a field that points at it, and
// in what a list shows, counts and goes on from. The Java service is held to the
// one on Hono, which the CLI made from the same schemas and rules (`guarded/`):
// its answers to the character, and what each put on record, entry for entry.

const ANN: Who = { subject: "ann", roles: ["reader"] };
const MIA: Who = { subject: "mia", roles: ["reader"], issuer: "https://issuer.example" };
const BOB: Who = { subject: "bob", roles: ["reader", "editor"] };
const SAM: Who = { subject: "sam", roles: [] };
/** Every role there is, and a name longer than any a record is kept under. */
const LONG: Who = { subject: "l".repeat(513), roles: ["reader", "editor"] };

const CALLERS: readonly (readonly [string, Who | undefined])[] = [
  ["nobody", undefined],
  ["a caller with no role", SAM],
  ["one who owns them all", ANN],
  ["one who was let in to some", MIA],
  ["one who was let in to none", BOB],
  ["one whose name no record is kept under", LONG],
];

/** Each record by what it is called here. */
type Keys = Readonly<Record<string, string>>;

const make = async (
  { ask }: Recorded,
  as: Who,
  path: string,
  body: unknown,
  method = "POST",
): Promise<Readonly<Record<string, unknown>>> => {
  const answer = await ask(path, {
    method,
    headers: { ...authorization(as), "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  expect([path, answer.status]).toEqual([path, method === "POST" ? 201 : 200]);

  return (await answer.json()) as Readonly<Record<string, unknown>>;
};

const keyOf = (made: Readonly<Record<string, unknown>>): string => String(made["id"]);

/**
 * Three threads of Ann's with a message in each. Mia was let in to the first two
 * and has reacted to what is said in both, and the second was closed to her since:
 * so her own reaction points at a message that is no longer hers to read.
 */
const filled = async (service: Recorded): Promise<Keys> => {
  const threads = await inTurn(
    [
      ["ours", ["ann", "mia"]],
      ["closed", ["ann", "mia"]],
      ["mine", ["ann"]],
      ["also ours", ["ann", "mia"]],
    ] as const,
    async ([subject, members]) => keyOf(await make(service, ANN, "/threads", { subject, members })),
  );
  const messages = await inTurn(threads, async (threadId) =>
    keyOf(
      await make(service, ANN, "/messages", { threadId, body: `in ${threads.indexOf(threadId)}` }),
    ),
  );
  const [ours = "", closed = "", mine = ""] = threads;
  const [inOurs = "", inClosed = "", inMine = ""] = messages;
  const react = async (as: Who, messageId: string, mark = "yes"): Promise<string> =>
    keyOf(await make(service, as, "/reactions", { messageId, mark }));
  const hers = await react(MIA, inOurs);
  const behind = await react(MIA, inClosed, "no");
  const anns = await react(ANN, inOurs);

  await make(service, ANN, `/threads/${closed}`, { members: ["ann"] }, "PATCH");

  const note = keyOf(await make(service, ANN, "/notes", { text: "a note", editors: ["mia"] }));

  await make(service, ANN, "/shelves", { code: "shelf/1", keepers: ["mia"] });

  return {
    "<ours>": ours,
    "<closed>": closed,
    "<mine>": mine,
    "<also>": threads[3] ?? "",
    "<in-ours>": inOurs,
    "<in-closed>": inClosed,
    "<in-mine>": inMine,
    "<in-also>": messages[3] ?? "",
    "<hers>": hers,
    "<behind>": behind,
    "<anns>": anns,
    "<note>": note,
  };
};

const named = (keys: Keys, text: string): string =>
  Object.entries(keys).reduce((said, [name, key]) => said.replaceAll(key, name), text);

type Answered = Readonly<{
  /** Its errors in the order of where they are: see `settled`. */
  said: Said;
  /** What is on record of it, in the order of its text: see `put` in the shared services. */
  entries: readonly string[];
  /** The id the answer says it had, which its entries were found by. */
  request: string | null;
}>;

/** An entry with nothing of when, of which request and of where from. */
const bare = ({ log: _l, at: _a, request: _r, peer: _p, ...kept }: Entry): string =>
  JSON.stringify(kept);

const asked = async (
  service: Recorded,
  keys: Keys,
  as: Who | string | undefined,
  documents: readonly string[],
): Promise<readonly Answered[]> => {
  const answers = await inTurn(documents, async (document) => {
    const answer = await service.ask("/graphql", {
      method: "POST",
      headers: { ...authorization(as), "content-type": "application/json" },
      body: JSON.stringify({
        query: Object.entries(keys).reduce((t, [name, key]) => t.replaceAll(name, key), document),
      }),
    });

    return {
      request: answer.headers.get("x-request-id"),
      said: settled({
        status: answer.status,
        type: answer.headers.get("content-type"),
        cache: answer.headers.get("cache-control"),
        challenge: answer.headers.get("www-authenticate"),
        body: named(keys, await answer.text()),
      }),
    };
  });
  const all = await service.entries("/notices/the-last-one");

  return answers.map((answer) => ({
    ...answer,
    entries: all
      .filter((entry) => entry["request"] === answer.request)
      .map((entry) => named(keys, bare(entry)))
      .sort(),
  }));
};

const DOCUMENTS: readonly string[] = [
  // By its key: theirs, somebody else's, and one there is not.
  `{ a: thread(id: "<ours>") { subject } b: thread(id: "<mine>") { subject } c: thread(id: "${NO_KEY}") { subject } }`,
  `{ a: message(id: "<in-ours>") { body } b: message(id: "<in-closed>") { body } }`,
  `{ a: reaction(id: "<hers>") { mark } b: reaction(id: "<anns>") { mark } }`,
  // Behind a field that points at it, one step away and two.
  `{ reactions(sort: { by: mark }) { items { mark messageId message { body thread { subject } } } total } }`,
  `{ reaction(id: "<behind>") { messageId message { body } } }`,
  `{ messages(sort: { by: body }) { items { threadId thread { subject members } } total } }`,
  // In a list, its total and where it goes on from.
  `{ threads(sort: { by: subject }) { items { id subject } total next } messages(sort: { by: body }) { items { id } total } }`,
  `{ threads(limit: 1, sort: { by: subject }) { items { id } total } more: threads(limit: 1, offset: 1, sort: { by: subject }) { items { id } total } }`,
  `{ messages(filter: { threadId: { is: "<mine>" } }) { items { id } total } }`,
  `{ messages(filter: { threadId: { is: "<ours>" } }) { items { id } total } }`,
  // Everybody's who is signed in, and everybody's.
  `{ note(id: "<note>") { text author } notes { total } shelf(id: "shelf/1") { code owner } }`,
  `{ notices { total } thread(id: "<ours>") { subject } }`,
  `{ notices { total } }`,
  // Refused whole.
  `{ thread(id: "<mine>") { nobody } threads { total } notices { total } }`,
];

const storages = [
  bothInMemory,
  ...(DATABASE_URL === undefined ? [] : [bothInPostgres(DATABASE_URL)]),
];

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

const without = ({ request: _, ...rest }: Answered): Omit<Answered, "request"> => rest;

/** The data of an answer that is one, with no error in it. */
const dataOf = ({ said }: Answered): unknown => {
  const { data, errors } = JSON.parse(said.body) as Readonly<{ data: unknown; errors?: unknown }>;

  expect([said.status, errors]).toEqual([200, undefined]);

  return data;
};

describe.skipIf(!isBuilt()).each(storages)(
  "records through GraphQL, $name",
  ({ java, typescript }) => {
    it("answers and puts on record as the TypeScript service does, for every caller", async () => {
      const [ts = [], ours = []] = await inTurn([typescript, java], async (start) => {
        const service: Recorded = await start();
        const keys = await filled(service);

        return inTurn(CALLERS, async ([name, as]) => ({
          name,
          answers: (await asked(service, keys, as, DOCUMENTS)).map(without),
        }));
      });

      // Each is run, but for the last: two services that refuse one alike hold nothing down.
      expect(ts.map(({ answers }) => answers.map(({ said }) => said.status))).toEqual(
        CALLERS.map(() => DOCUMENTS.map((_, at) => (at === DOCUMENTS.length - 1 ? 422 : 200))),
      );
      // All under one request: an entry that named another would be missing here.
      expect(ts.map(({ answers }) => answers.flatMap(({ entries }) => entries).length)).toSatisfy(
        (many: readonly number[]) => many.length > 0 && many.every((each) => each > 20),
      );
      expect(ours).toEqual(ts);
    });

    it("gives a caller their own, and says nothing of the rest", async () => {
      const service: Recorded = await java();
      const keys = await filled(service);
      const [byKey, behind, gone, list, narrowed] = await asked(service, keys, MIA, [
        `{ a: thread(id: "<ours>") { subject } b: thread(id: "<mine>") { subject } }`,
        `{ reactions(sort: { by: mark, descending: true }) { items { messageId message { body } } total } }`,
        `{ reaction(id: "${NO_KEY}") { mark } message(id: "<in-closed>") { body } }`,
        `{ threads { items { subject } total } messages { total } }`,
        `{ messages(filter: { threadId: { is: "<mine>" } }) { items { id } total } }`,
      ]);

      if (!byKey || !behind || !gone || !list || !narrowed)
        throw new Error("not all were answered");
      expect(dataOf(byKey)).toEqual({ a: { subject: "ours" }, b: null });
      expect(dataOf(behind)).toEqual({
        reactions: {
          items: [
            { messageId: "<in-ours>", message: { body: "in 0" } },
            { messageId: "<in-closed>", message: null },
          ],
          total: 2,
        },
      });
      expect(dataOf(gone)).toEqual({ reaction: null, message: null });
      expect(dataOf(list)).toMatchObject({ threads: { total: 2 }, messages: { total: 2 } });
      expect(dataOf(narrowed)).toEqual({ messages: { items: [], total: 0 } });
      // On record as a record there is none of, by whoever asked for it.
      expect(behind.entries.filter((entry) => entry.includes(`"status":404`))).toEqual([
        `{"resource":"messages","operation":"read","key":"<in-closed>","caller":{"kind":"identified","subject":"mia","roles":["reader"],"issuer":"https://issuer.example"},"status":404}`,
      ]);
    });

    it("goes on from a page to the next with none of anybody else's between", async () => {
      const service: Recorded = await java();
      const keys = await filled(service);
      const pagesFrom = async (
        after: string | undefined,
        left: number,
      ): Promise<readonly string[]> => {
        const at = after === undefined ? "" : `, after: "${after}"`;
        const [page] = await asked(service, keys, MIA, [
          `{ threads(limit: 1${at}) { items { subject } total next } }`,
        ]);

        if (!page) throw new Error("no page was answered");

        const { threads } = dataOf(page) as Readonly<{
          threads: Readonly<{
            items: readonly Readonly<{ subject: string }>[];
            total: number;
            next: string | null;
          }>;
        }>;

        expect(threads.total).toBe(2);

        const here = threads.items.map(({ subject }) => subject);

        return threads.next === null || left === 0
          ? here
          : [...here, ...(await pagesFrom(threads.next, left - 1))];
      };

      expect([...(await pagesFrom(undefined, 5))].sort()).toEqual(["also ours", "ours"]);
    });

    it("says nothing of why it could not find out who is calling", async () => {
      const service: Recorded = await java();
      const keys = await filled(service);
      const [failed, open] = await asked(service, keys, BOOM, [
        `{ notices { total } thread(id: "<ours>") { subject } }`,
        `{ notices { total } }`,
      ]);

      expect(failed).toMatchObject({
        said: { status: 500, body: `{"error":"internal"}` },
        entries: [
          `{"resource":"notices","operation":"list","status":500}`,
          `{"resource":"threads","operation":"read","key":"<ours>","status":500}`,
        ],
      });
      expect(open?.said.status).toBe(500);
    });
  },
);
