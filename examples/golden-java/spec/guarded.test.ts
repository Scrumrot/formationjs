import { afterAll, describe, expect, it } from "vitest";

import { grants, resources } from "../guarded/src/app";
import { DATABASE_URL } from "../../golden-rust/spec/serving";
import type { Request, Said, Service, Who } from "./asking";
import { BOOM, NO_KEY, SECRET, bothInMemory, bothInPostgres, inTurn, sent, told } from "./asking";
import { dropSchemas, inMemory, javaHeardOn, queried, schemaIn } from "./service";

// Who may do what, and whose each record is. The Java service is asked what the
// one on Hono is asked, whose schemas and rules are the same files, and is held
// to its answers: the status, the headers that mean something, the body, and
// what is put on record. The answers are written down here too, so that two
// services which agreed to let everybody in would not pass.

const ANN: Who = { subject: "ann", roles: ["reader"] };
/** Signed in as the one who made the records, and with no role. */
const ANN_ALONE: Who = { subject: "ann", roles: [] };
const MIA: Who = { subject: "mia", roles: ["reader"], issuer: "https://issuer.example" };
const BOB: Who = { subject: "bob", roles: ["reader", "editor"] };
const SAM: Who = { subject: "sam", roles: [] };
/** Every role there is, and a name longer than any a record is kept under. */
const LONG: Who = { subject: "l".repeat(513), roles: ["reader", "editor"] };

const CALLERS = {
  nobody: undefined,
  sam: SAM,
  annAlone: ANN_ALONE,
  bob: BOB,
  mia: MIA,
  ann: ANN,
  long: LONG,
} as const;

type Slug = (typeof resources)[number];

const at = (said: Said | undefined): string => said?.headers["location"] ?? "/nothing-was-made";
const keyOf = (path: string): string => path.split("/").at(-1) ?? "";
const post = (as: Who, path: string, body: unknown): Request => ({
  as,
  method: "POST",
  path,
  body,
});

/** A thread of Ann's that Mia is in. */
const threadOf = async (service: Service): Promise<string> =>
  at(await sent(service, post(ANN, "/threads", { subject: "ours", members: ["ann", "mia"] })));

const messageIn = async (service: Service): Promise<string> =>
  at(
    await sent(
      service,
      post(ANN, "/messages", { threadId: keyOf(await threadOf(service)), body: "hello" }),
    ),
  );

type Made = Readonly<{ path: string; body: unknown; changed: unknown }>;

/** A record of each kind that Ann made, by its address, with a body that would make one like it. */
const MAKE: Readonly<Record<Slug, (service: Service, round: number) => Promise<Made>>> = {
  threads: async (service) => ({
    path: await threadOf(service),
    body: { subject: "another", members: ["ann", "mia"] },
    changed: { subject: "changed" },
  }),
  messages: async (service) => {
    const threadId = keyOf(await threadOf(service));
    const body = { threadId, body: "hello" };

    return {
      path: at(await sent(service, post(ANN, "/messages", body))),
      body,
      changed: { body: "changed" },
    };
  },
  reactions: async (service) => {
    const body = { messageId: keyOf(await messageIn(service)), mark: "yes" };

    return {
      path: at(await sent(service, post(ANN, "/reactions", body))),
      body,
      changed: { mark: "no" },
    };
  },
  notes: async (service) => {
    const body = { text: "a note", editors: ["mia"] };

    return {
      path: at(await sent(service, post(ANN, "/notes", body))),
      body,
      changed: { text: "changed" },
    };
  },
  shelves: async (service, round) => {
    const body = { code: `shelf/${round}`, keepers: ["mia"] };

    return {
      path: at(await sent(service, post(ANN, "/shelves", body))),
      body: { ...body, code: `another ${round}` },
      changed: { keepers: ["mia", "eve"] },
    };
  },
  notices: async (service) => {
    const body = { title: "a notice", weight: 1 };

    return {
      path: at(await sent(service, post(BOB, "/notices", body))),
      body,
      changed: { weight: 2 },
    };
  },
};

const OPERATIONS = {
  list: (slug, _made) => ({ method: "GET", path: `/${slug}` }),
  read: (_slug, { path }) => ({ method: "GET", path }),
  create: (slug, { body }) => ({ method: "POST", path: `/${slug}`, body }),
  update: (_slug, { path, body }) => ({ method: "PUT", path, body }),
  revise: (_slug, { path, changed }) => ({ method: "PATCH", path, body: changed }),
  remove: (_slug, { path }) => ({ method: "DELETE", path }),
} as const satisfies Readonly<Record<string, (slug: Slug, made: Made) => Request>>;

type OperationName = keyof typeof OPERATIONS;

const OPERATION_NAMES = Object.keys(OPERATIONS) as readonly OperationName[];
const CALLER_NAMES = Object.keys(CALLERS) as readonly (keyof typeof CALLERS)[];

/** What each caller is answered, in the order of `CALLERS`. After a list's status, how many it shows. */
const ANSWERS: Readonly<Record<Slug, Readonly<Record<OperationName, string>>>> = {
  // Seen by its members, who have to be readers to ask. Changed by its owner, who need not be.
  threads: {
    list: "401 403 403 200:0 200:1 200:1 403",
    read: "401 403 403 404 200 200 403",
    create: "401 201 201 201 201 201 403",
    update: "401 404 200 404 403 200 403",
    revise: "401 404 200 404 403 200 403",
    remove: "401 404 204 404 403 204 403",
  },
  // Seen by whoever is given its thread, and written into one only by them.
  messages: {
    list: "401 403 403 200:0 200:1 200:1 403",
    read: "401 403 403 404 200 200 403",
    create: "401 403 403 422 201 201 403",
    update: "401 403 403 404 403 200 403",
    revise: "401 403 403 404 403 200 403",
    remove: "401 403 403 404 403 204 403",
  },
  // Seen by its author alone, and pointed at a message by whoever is given that.
  reactions: {
    list: "401 403 403 200:0 200:0 200:1 403",
    read: "401 403 403 404 404 200 403",
    create: "401 403 403 422 201 201 403",
    update: "401 403 403 404 404 200 403",
    revise: "401 403 403 404 404 200 403",
    remove: "401 403 403 404 404 204 403",
  },
  // Seen by whoever is signed in, changed by its author, deleted by its editors.
  notes: {
    list: "401 200:1 200:1 200:1 200:1 200:1 200:1",
    read: "401 200 200 200 200 200 200",
    create: "401 201 201 201 201 201 403",
    update: "401 403 200 403 403 200 403",
    revise: "401 403 200 403 403 200 403",
    remove: "401 403 403 403 204 403 403",
  },
  shelves: {
    list: "401 200:1 200:1 200:1 200:1 200:1 200:1",
    read: "401 200 200 200 200 200 200",
    create: "401 201 409 409 409 409 403",
    update: "401 403 200 403 403 200 403",
    revise: "401 403 200 403 403 200 403",
    remove: "401 403 403 403 204 403 403",
  },
  // Nobody's in particular, so a name no record is kept under is as good as any.
  notices: {
    list: "200:1 200:1 200:1 200:1 200:1 200:1 200:1",
    read: "200 200 200 200 200 200 200",
    create: "401 201 201 201 201 201 201",
    update: "401 403 403 200 403 403 200",
    revise: "401 403 403 200 403 403 200",
    remove: "401 403 403 204 403 403 204",
  },
};

const inShort = ({ status, body }: Said): string => {
  const items = (body as Readonly<{ items?: readonly unknown[] }> | undefined)?.items;

  return items === undefined ? String(status) : `${status}:${items.length}`;
};

const STORAGES = [
  bothInMemory,
  ...(DATABASE_URL === undefined ? [] : [bothInPostgres(DATABASE_URL)]),
];

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

describe.each(STORAGES)("$name, the Java service", ({ java, typescript }) => {
  /** Tells both the same, and holds what they said to each other. The Java one's is given back. */
  const agreed = async (
    tell: (service: Service) => Promise<readonly Said[]>,
  ): Promise<readonly Said[]> => {
    const [ours, theirs] = [await tell(await java()), await tell(await typescript())];

    expect(ours.length).toBeGreaterThan(0);
    expect(told(ours)).toEqual(told(theirs));
    return ours;
  };

  it.each(resources)("%s: lets in whom the rules let in, operation by operation", async (slug) => {
    // Every caller asks for the list while there is one record. For everything
    // else each has a record of its own, since most of it changes the record.
    const answers = await agreed(async (service) => {
      const one = await MAKE[slug](service, 0);

      return (
        await inTurn(OPERATION_NAMES, (name, column) =>
          inTurn(CALLER_NAMES, async (caller, row) => {
            const round = 1 + column * CALLER_NAMES.length + row;
            const shared = name === "list" || name === "create";
            const made = shared ? one : await MAKE[slug](service, round);
            const as = CALLERS[caller];

            return sent(service, {
              ...OPERATIONS[name](slug, made),
              ...(as === undefined ? {} : { as }),
            });
          }),
        )
      ).flat();
    });

    expect(answers).toHaveLength(OPERATION_NAMES.length * CALLER_NAMES.length);
    expect(
      Object.fromEntries(
        OPERATION_NAMES.map((name, column) => [
          name,
          answers
            .slice(column * CALLER_NAMES.length, (column + 1) * CALLER_NAMES.length)
            .map(inShort)
            .join(" "),
        ]),
      ),
    ).toEqual(ANSWERS[slug]);
    // Every one of them is on record, with what it was answered, and with who
    // asked wherever that was asked: a refusal as much as an answer.
    expect(answers.map(({ entry }) => entry?.["status"])).toEqual(
      answers.map(({ status }) => status),
    );
    expect(
      answers.map(
        ({ entry }) => (entry?.["caller"] as Readonly<{ subject?: string }> | undefined)?.subject,
      ),
    ).toEqual(OPERATION_NAMES.flatMap(() => CALLER_NAMES.map((name) => CALLERS[name]?.subject)));
    // How to say who one is, wherever that is what was missing.
    expect(
      answers
        .filter(({ status }) => status === 401)
        .every(({ headers }) => headers["www-authenticate"] === "Bearer"),
    ).toBe(true);
  });

  it("is asked about every operation the config has a rule for", () => {
    expect(Object.keys(ANSWERS).sort()).toEqual([...resources].sort());
    expect(resources.length).toBeGreaterThan(0);
    resources.forEach((slug) =>
      expect(Object.keys(grants[slug] ?? {}).length).toBeGreaterThanOrEqual(5),
    );
  });

  it("widens no list for a filter, an order or a page that asks about what is hidden", async () => {
    const answers = await agreed(async (service) => {
      const threadId = keyOf(await threadOf(service));
      const his = keyOf(
        at(await sent(service, post(BOB, "/threads", { subject: "his", members: [] }))),
      );

      await sent(service, post(ANN, "/messages", { threadId, body: "hello" }));
      // Listed by the moment each was made, to the millisecond, and by a key
      // nobody chose where two share one: so the second waits for the next.
      await new Promise((next) => setTimeout(next, 5));
      await sent(service, post(ANN, "/messages", { threadId, body: "hello again" }));
      await sent(service, post(BOB, "/messages", { threadId: his, body: "alone" }));

      const first = await sent(service, { as: ANN, method: "GET", path: "/messages?limit=1" });
      const { next } = first.body as Readonly<{ next?: string }>;

      expect(next).toMatch(/^[0-9a-f]+$/);
      return [
        // Ann's own place in the list, to Ann and then to Bob.
        ...(await inTurn([ANN, BOB], (as) =>
          sent(service, { as, method: "GET", path: `/messages?after=${next ?? ""}` }),
        )),
        ...(await inTurn(
          [
            "/threads?subject=ours",
            "/threads?subject.contains=o",
            "/threads?sort=-owner&limit=5",
            "/threads?owner=ann",
            "/threads?members=ann",
            "/threads?formation.caller=ann",
            "/threads?offset=1",
            "/threads?limit=0",
            "/messages?body=hello",
            "/messages?sort=author",
            "/reactions?mark=yes",
          ],
          (path) => sent(service, { as: BOB, method: "GET", path }),
        )),
      ];
    });
    const [anns, bobs, ...asked] = answers.map(({ body }) => JSON.stringify(body));

    expect(anns).toContain('"body":"hello again"');
    // Bob is shown nothing of Ann's from her place on, and told of his one record.
    expect(bobs).not.toContain('"author":"ann"');
    expect(bobs).toContain('"total":1');
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((body) => /ours|hello|"total":[2-9]/.test(body ?? ""))).toEqual([]);
  });

  it("decides a write on the record as it is held and as it would be", async () => {
    const answers = await agreed(async (service) => {
      const thread = await threadOf(service);
      const elsewhere = keyOf(
        at(await sent(service, post(BOB, "/threads", { subject: "his", members: [] }))),
      );
      const own = keyOf(
        at(await sent(service, post(ANN, "/threads", { subject: "mine", members: [] }))),
      );
      const message = at(
        await sent(service, post(ANN, "/messages", { threadId: keyOf(thread), body: "hello" })),
      );
      const reaction = at(
        await sent(service, post(ANN, "/reactions", { messageId: keyOf(message), mark: "yes" })),
      );
      const revised = (path: string, body: unknown, as = ANN): Request => ({
        as,
        method: "PATCH",
        path,
        body,
      });

      return inTurn<Request, Said>(
        [
          // Out of its writer's sight: by the list it is seen by, and by where it hangs.
          revised(thread, { members: ["mia"] }),
          revised(thread, { members: [] }),
          { as: ANN, method: "PUT", path: thread, body: { subject: "ours", members: ["mia"] } },
          revised(message, { threadId: elsewhere }),
          revised(message, { threadId: own }),
          { as: ANN, method: "PUT", path: message, body: { threadId: own, body: "moved" } },
          // Into the hands of whoever asks: it is not theirs as it is held.
          revised(thread, { members: ["bob"] }, BOB),
          revised(message, { threadId: elsewhere }, BOB),
          revised(thread, { owner: "bob" }, MIA),
          // Pointed at a record that is there and hidden, and at one that is not there.
          revised(reaction, { messageId: elsewhere }),
          revised(reaction, { messageId: NO_KEY }),
          post(BOB, "/messages", { threadId: keyOf(thread), body: "in" }),
          post(BOB, "/messages", { threadId: NO_KEY, body: "in" }),
          // A key in the other case is the same key, and changes nothing.
          revised(message, { threadId: keyOf(thread).toUpperCase(), body: "still here" }),
          // Its writer added to it, by the server and once, and one too many for it.
          post(BOB, "/threads", { subject: "his", members: ["mia"] }),
          post(BOB, "/threads", { subject: "his", members: ["bob"] }),
          post(BOB, "/threads", {
            subject: "",
            members: Array.from({ length: 20 }, (_, n) => `member ${n}`),
          }),
          post(BOB, "/threads", {
            subject: "full",
            members: Array.from({ length: 20 }, (_, n) => `member ${n}`),
          }),
          post(BOB, "/threads", {
            subject: "a\u0000b",
            members: Array.from({ length: 20 }, (_, n) => `member ${n}`),
          }),
          // Whom a record was made by is the server's to say.
          post(BOB, "/notes", { text: "a", editors: [], author: "ann" }),
          // Ann leaves Mia out, and Mia's sight of the thread goes and of what hangs in it.
          revised(thread, { members: ["ann"] }),
          { as: MIA, method: "GET", path: thread },
          { as: MIA, method: "GET", path: message },
          { as: ANN, method: "GET", path: message },
          // What points at a record keeps it.
          { as: ANN, method: "DELETE", path: thread },
        ],
        (request) => sent(service, request),
      );
    });

    expect(answers.map(({ status }) => status).join(" ")).toBe(
      [
        ...["422 422 422", "422 422 422", "404 404 403"],
        ...["422 422 422 422", "200", "201 201 422 422 422", "201", "200 404 404 200 409"],
      ].join(" "),
    );
    // Said to be Ann's, and Bob's all the same.
    expect((answers[19]?.body as Readonly<{ author: string }>).author).toBe("bob");
  });

  it("says of a record nobody may change only what its reader knows, before its version", async () => {
    const answers = await agreed(async (service) => {
      const note = at(await sent(service, post(ANN, "/notes", { text: "a", editors: ["mia"] })));
      const thread = await threadOf(service);
      const stale = { "if-match": '"stale"' };

      return (
        await inTurn([note, thread], (path) =>
          inTurn([BOB, MIA, ANN], (as) =>
            inTurn<Request, Said>(
              [
                { as, method: "PATCH", path, body: {}, headers: stale },
                { as, method: "PUT", path, body: { nothing: true }, headers: stale },
                { as, method: "DELETE", path, headers: stale },
              ],
              (request) => sent(service, request),
            ),
          ),
        )
      )
        .flat()
        .flat();
    });

    expect(answers.map(({ status }) => status).join(" ")).toBe(
      [
        // A note: seen by all three, Ann's to change and Mia's to delete.
        ...["403 422 403", "403 422 412", "412 422 403"],
        // A thread: hidden from Bob, seen by Mia, Ann's to do anything with.
        ...["404 422 404", "403 422 403", "412 422 412"],
      ].join(" "),
    );
  });

  it("is the same record to a caller in every letter of their name, and to no other", async () => {
    const answers = await agreed(async (service) => {
      // Hers to change as its owner and to remove as a keeper of it, which a
      // service decides for itself, where the rule for reading is the database's.
      const shelf = at(await sent(service, post(ANN, "/shelves", { code: "s", keepers: ["ann"] })));

      return (
        await inTurn(
          ["ann ", "Ann", "a\nn", 'a"n', "a\\n", "\u00e4nn", "a\u0308nn", "\u{1f600}", "null", "%"],
          async (subject) => {
            const who = { subject, roles: ["reader"] };
            const made = await sent(service, post(who, "/threads", { subject: "s", members: [] }));

            return [
              made,
              await sent(service, { as: who, method: "GET", path: at(made) }),
              await sent(service, { as: ANN, method: "GET", path: at(made) }),
              await sent(service, { as: who, method: "PATCH", path: shelf, body: {} }),
              await sent(service, { as: who, method: "DELETE", path: shelf }),
            ];
          },
        )
      ).flat();
    });

    expect(answers.map(({ status }) => status).join(" ")).toBe(
      Array.from({ length: 10 }, () => "201 200 404 403 403").join(" "),
    );
  });

  it("keeps nothing under a name that is none, or that no column holds", async () => {
    const subjects = [
      "",
      "a\u0000b",
      "\ufeffann",
      "\ud800",
      "l".repeat(513),
      "\u{1f600}".repeat(513),
    ];
    const answers = await agreed(async (service) =>
      (
        await inTurn(subjects, async (subject) => {
          const as = { subject, roles: ["reader"] };

          return [
            await sent(service, post(as, "/threads", { subject: "s", members: [] })),
            await sent(service, { as, method: "GET", path: "/threads" }),
            await sent(service, post(as, "/notices", { title: "t", weight: 1 })),
          ];
        })
      ).flat(),
    );

    expect(answers.map(({ status }) => status).join(" ")).toBe(
      subjects.map(() => "403 403 201").join(" "),
    );
  });
});

describe("an address spelled some other way", () => {
  /** With its first letter written as its code. */
  const coded = (word: string): string => `%${word.charCodeAt(0).toString(16)}${word.slice(1)}`;
  /** Ways to say `/threads/<key>` that a server may read as it, or as something else. */
  const SPELLED: readonly ((slug: string, key: string) => string)[] = [
    (slug, key) => `/${coded(slug)}/${key}`,
    (slug, key) => `/${slug}%2F${key}`,
    (slug, key) => `/${slug}%2f${key}`,
    (slug, key) => `/${slug}/${key}/`,
    (slug, key) => `/${slug}/${key};a=b`,
    (slug, key) => `/${slug};a=b/${key}`,
    (slug, key) => `/${slug}//${key}`,
    (slug, key) => `//${slug}/${key}`,
    (slug, key) => `/./${slug}/${key}`,
    (slug, key) => `/${slug}/./${key}`,
    (slug, key) => `/books/../${slug}/${key}`,
    (slug, key) => `/books/%2e%2e/${slug}/${key}`,
    (slug, key) => `/books/..%2F${slug}%2F${key}`,
    (slug, key) => `/books/..;/${slug}/${key}`,
    (slug, key) => `/${slug.toUpperCase()}/${key}`,
    (slug, key) => `/${slug}/${key}%00`,
    (slug, key) => `/${slug}/${key}%20`,
    (slug, key) => `/${slug}/${key}.json`,
    (slug, key) => `/${slug}/${key}?a=%2e%2e`,
    (slug, key) => `/${slug}/${coded(key)}`,
    (slug) => `/${slug}/%2e%2e`,
    (slug) => `/${slug}/%2e`,
    (slug) => `/${slug}/..`,
    (slug) => `/${slug}/a%2Fb`,
    (slug) => `/${slug}/%2E%2E%2Fbooks`,
    (slug) => `/${slug}/%6Fpenapi.json`,
    (slug) => `/${coded(slug)}`,
    (slug) => `/${slug}/`,
    (slug) => `/${slug};a=b`,
  ];

  it("reaches no handler without its rule, whoever asks and whatever they ask for", async () => {
    const { ask, inLines, entry } = await inMemory.heard();
    const path = await threadOf({ ask, entry });
    const key = keyOf(path);
    const asked = (as: Who | undefined, method: string) =>
      inTurn(SPELLED, (spell) =>
        inLines(
          spell("threads", key),
          method,
          [
            ...(as === undefined ? [] : [["Authorization", JSON.stringify(as)] as const]),
            ["Content-Type", "application/json"],
          ],
          method === "GET" || method === "DELETE" ? "" : "{}",
        ),
      );
    const answers = await inTurn([undefined, SAM, BOB], (as) =>
      inTurn(["GET", "HEAD", "PATCH", "PUT", "POST", "DELETE"], (method) => asked(as, method)),
    );

    expect(answers.flat().flat()).toHaveLength(SPELLED.length * 18);
    // Of Bob's, only the list is his to be given, and it has nothing of Ann's.
    expect(
      answers
        .slice(0, 2)
        .flat()
        .flat()
        .filter((status) => status < 300),
    ).toEqual([]);
    expect(
      answers[2]
        ?.slice(2)
        .flat()
        .filter((status) => status < 300),
    ).toEqual([]);
    // Some of them do reach one, and are refused there: a key may hold any character.
    expect(answers[0]?.flat().filter((status) => status === 401).length).toBeGreaterThan(10);
    // Nothing came of any of it.
    expect((await sent({ ask, entry }, { as: ANN, method: "GET", path })).status).toBe(200);
    // And some of the spellings are the record's own address, to whoever is
    // given it. At those everybody else is told what they are told at the plain one.
    const given = (await asked(ANN, "GET")).flatMap((status, at) => (status === 200 ? [at] : []));

    expect(given.length).toBeGreaterThan(1);
    answers[0]?.forEach((statuses, method) =>
      // But for POST, which no address of a record has.
      expect(given.map((at) => statuses[at])).toEqual(given.map(() => (method === 4 ? 405 : 401))),
    );
  });

  it("finds no way around the rule where nothing else is in the way", async () => {
    // A notice is everybody's to read, so no rule about the record would hide
    // that the one about its operation had not been asked.
    const { ask, inLines, entry } = await inMemory.heard();
    const service = { ask, entry };
    const made = await sent(service, post(BOB, "/notices", { title: "hello", weight: 1 }));
    const key = keyOf(at(made));
    const answers = await inTurn([undefined, SAM], (as) =>
      inTurn(["PATCH", "PUT", "DELETE"], (method) =>
        inTurn(SPELLED, (spell) =>
          inLines(
            spell("notices", key),
            method,
            [
              ...(as === undefined ? [] : [["Authorization", JSON.stringify(as)] as const]),
              ["Content-Type", "application/json"],
            ],
            method === "DELETE" ? "" : '{"title":"mine","weight":2}',
          ),
        ),
      ),
    );
    const all = answers.flat().flat();

    expect(made.status).toBe(201);
    expect(all).toHaveLength(SPELLED.length * 6);
    expect(all.filter((status) => status < 400)).toEqual([]);
    expect(all.filter((status) => status === 401).length).toBeGreaterThan(0);
    expect(all.filter((status) => status === 403).length).toBeGreaterThan(0);
    expect((await sent(service, { method: "GET", path: at(made) })).body).toEqual(made.body);
  });

  it("says no more to HEAD or OPTIONS than to a GET", async () => {
    const { ask, entry } = await inMemory.heard();
    const service = { ask, entry };
    const path = await threadOf(service);
    const none = `/threads/${NO_KEY}`;
    const paths = [path, none, "/threads", "/threads?subject=ours", "/notices"];
    const callers = [undefined, SAM, BOB, ANN];
    const pairs = await inTurn(callers, (as) =>
      inTurn(paths, (one) =>
        inTurn(["GET", "HEAD"], (method) =>
          sent(service, { ...(as === undefined ? {} : { as }), method, path: one }),
        ),
      ),
    );

    expect(pairs.flat()).toHaveLength(callers.length * paths.length);
    pairs.flat().forEach(([got, headed]) => {
      expect([headed?.status, headed?.headers]).toEqual([got?.status, got?.headers]);
      expect(headed?.body).toBeUndefined();
      // On record as a read, which it is.
      expect(headed?.entry?.["status"]).toBe(got?.status);
      expect(headed?.entry?.["caller"]).toEqual(got?.entry?.["caller"]);
    });

    // OPTIONS is Spring's own to answer: the methods there are, the same of any
    // record and to anybody, and there is nothing to put on record.
    const options = await inTurn(callers, (as) =>
      inTurn([path, none], (one) =>
        sent(service, { ...(as === undefined ? {} : { as }), method: "OPTIONS", path: one }),
      ),
    );

    expect(new Set(options.flat().map((said) => JSON.stringify(said))).size).toBe(1);
    expect(options[0]?.[0]?.status).toBe(200);
    expect(options[0]?.[0]?.body).toBeUndefined();
    expect(options[0]?.[0]?.headers["allow"]?.split(",").sort()).toEqual(
      ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "PUT"].sort(),
    );
  });
});

describe("where the Java service differs, by name", () => {
  it("a fault is answered as JSON, and says no more than Hono's text does", async () => {
    const answers = await inTurn(
      [await bothInMemory.java(), await bothInMemory.typescript()],
      (service) =>
        inTurn(["/threads", "/notices"], (path) =>
          sent(service, { as: BOOM, method: "GET", path }),
        ),
    );
    const [java, typescript] = answers;

    expect(java?.map(({ status, body }) => [status, body])).toEqual(
      java?.map(() => [500, { error: "internal" }]),
    );
    expect(typescript?.map(({ status, body }) => [status, body])).toEqual(
      typescript?.map(() => [500, "Internal Server Error"]),
    );
    expect(JSON.stringify(answers)).not.toContain(SECRET);
    // Both have it on record, as a request of nobody known that failed. It is
    // so of the one that anyone may list, since who is calling is found out first.
    expect(told(java ?? []).map((said) => (said as Said).entry)).toEqual(
      told(typescript ?? []).map((said) => (said as Said).entry),
    );
    expect(java?.map(({ entry }) => entry?.["status"])).toEqual([500, 500]);
    expect(java?.some(({ entry }) => "caller" in (entry ?? {}))).toBe(false);
  });

  it("OPTIONS has an answer, where Hono has no route for it", async () => {
    const request: Request = { method: "OPTIONS", path: "/threads" };

    expect((await sent(await bothInMemory.java(), request)).status).toBe(200);
    expect((await sent(await bothInMemory.typescript(), request)).status).toBe(404);
  });

  it("nothing says who one is: /whoami comes with a sign-in, which this target has not", async () => {
    const request: Request = { as: ANN, method: "GET", path: "/whoami" };

    expect((await sent(await bothInMemory.java(), request)).status).toBe(404);
    expect((await sent(await bothInMemory.typescript(), request)).body).toEqual({
      kind: "identified",
      ...ANN,
    });
  });
});

describe.skipIf(DATABASE_URL === undefined)("in Postgres, by itself", () => {
  const server = DATABASE_URL ?? "";

  it("writes nothing of a caller who lost the thread while many wrote at once", async () => {
    const { url } = await schemaIn(server);
    const service = await javaHeardOn(url);
    const thread = await threadOf(service);
    const threadId = keyOf(thread);
    const writes = Array.from({ length: 40 }, (_, round) =>
      round === 20
        ? sent(service, { as: ANN, method: "PATCH", path: thread, body: { members: ["ann"] } })
        : sent(service, post(MIA, "/messages", { threadId, body: `message ${round}` })),
    );
    const said = await Promise.all(writes);
    const made = said.filter(({ status }) => status === 201);

    // Each was stored or refused in the words for a thread that is not there, and nothing else.
    expect(said.filter(({ status }) => ![200, 201, 422].includes(status))).toEqual([]);
    expect(said[20]?.status).toBe(200);
    expect((await sent(service, post(MIA, "/messages", { threadId, body: "after" }))).status).toBe(
      422,
    );
    expect(
      await queried(url, async (client) =>
        Number((await client.query("select count(*) from messages")).rows[0]?.count),
      ),
    ).toBe(made.length);
  });
});
