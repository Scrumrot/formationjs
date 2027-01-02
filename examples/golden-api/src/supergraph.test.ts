import { describe, expect, it, vi } from "vitest";

import { isNotesBuilt, javaNotes } from "../../golden-java/spec/service";
import type { Keys } from "../../golden-rust/spec/graphql-asking";
import { inTurn, made } from "../../golden-rust/spec/graphql-asking";
import { inRust } from "../../golden-rust/spec/graphql-services";
import { isBuilt } from "../../golden-rust/spec/serving";
import { SAID } from "../../golden-rust/spec/subgraph-requests";
import type { Answered, Sent } from "./gateway";
import { answering, entities, gatewayOver, minted, nothingAt, runnable, unkeyed } from "./gateway";
import type { Headers } from "./joined";
import {
  as,
  bare,
  BOTH,
  CALLERS,
  codesOf,
  composed,
  filled,
  inOrder,
  sdlOf,
  talks,
} from "./joined";
import type { Ask } from "./serving";

// One supergraph over a generated service in each language: the gateway of
// `gateway.test.ts`, with a subgraph in Rust, one in Java and one in TypeScript
// behind it, and one written by hand that holds keys of the records of all three.
//
//   rust        Team, Badge, Desk, Member   `golden-rust/joined`
//   java        Note, Shelf                 `golden-java/notes`
//   typescript  Thread, Message             `joined/talks`
//   agenda      Meeting                     written here
//
// Each has types of its own, because two services cannot both answer a field that
// is no key: that takes `@shareable`, which formation does not write.
//
// The Rust program and the jar are running programs, asked over HTTP on ports of
// their own. The TypeScript service is asked in process, as in `gateway.test.ts`.
// The gateway passes on the two headers by which the services in Rust and Java are
// told who is calling. In a project it is `Authorization`, and as much as here it
// is the service that reads it and decides.
//
// `pnpm golden:supergraph` builds both programs, sets GOLDEN_SUPERGRAPH and runs this
// file, here and on CI. With that set a program that is not built is a failure. Without
// it the cases are skipped, whether or not there are programs: this example's own run
// builds neither, and one left from another branch answers what that branch did.

// A JVM is started by the first case, which a CI runner takes its time over.
vi.setConfig({ testTimeout: 120_000 });

const ASKED_FOR = (process.env["GOLDEN_SUPERGRAPH"] ?? "") !== "";

const MISSING: readonly string[] = [
  ...(isBuilt() ? [] : ["the program in Rust (golden-rust)"]),
  ...(isNotesBuilt() ? [] : ["the program in Java (golden-java/notes)"]),
];

it.runIf(ASKED_FOR)("has a program in Rust and one in Java to ask", () => {
  expect(MISSING).toEqual([]);
});

// ---- The service written by hand ---------------------------------------------------------

const AGENDA = `extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])
  type Team @key(fields: "id", resolvable: false) { id: ID! }
  type Badge @key(fields: "code", resolvable: false) { code: ID! }
  type Note @key(fields: "id", resolvable: false) { id: ID! }
  type Shelf @key(fields: "code", resolvable: false) { code: ID! }
  type Thread @key(fields: "id", resolvable: false) { id: ID! }
  type Meeting { day: String! team: Team badge: Badge note: Note shelf: Shelf thread: Thread }
  type Query { agenda: [Meeting!]! }`;

/** A meeting, by the keys of what it is about: what a gateway reads of them it asks each service for. */
type Meeting = Readonly<{
  day: string;
  team: string;
  badge: string;
  note: string;
  shelf: string;
  thread: string;
}>;

const agendaOf = (meetings: readonly Meeting[]) => ({
  agenda: meetings.map(({ day, team, badge, note, shelf, thread }) => ({
    day,
    team: { id: team },
    badge: { code: badge },
    note: { id: note },
    shelf: { code: shelf },
    thread: { id: thread },
  })),
});

const NOT_THERE = "00000000-0000-4000-8000-000000000000";

/** One of records there are, and one of records there are not. */
const MEETINGS: readonly Meeting[] = [
  {
    day: "mon",
    team: "<core>",
    badge: "B-1",
    note: "<note>",
    shelf: "S-1",
    thread: "<thread>",
  },
  {
    day: "tue",
    team: NOT_THERE,
    badge: "B-9",
    note: NOT_THERE,
    shelf: "S-9",
    thread: NOT_THERE,
  },
];

/** The type a field of a meeting is of. */
const typeOf = (field: string): string => `${field.charAt(0).toUpperCase()}${field.slice(1)}`;

// ---- The supergraph ------------------------------------------------------------------------

const LANGUAGES = ["java", "rust", "typescript"] as const;

type Language = (typeof LANGUAGES)[number];

type Supergraph = Readonly<{
  /** What each running service answers a gateway that means to compose it. */
  sdls: Readonly<Record<Language, string>>;
  sent: readonly Sent[];
  ask: (query: string, caller?: Headers) => Promise<Answered>;
  /** A service by itself, as its routes are asked. */
  routes: Readonly<Record<Language, Ask>>;
  /** What was put on record while something was done, by each service. */
  during: <T>(
    act: () => Promise<T>,
  ) => Promise<Readonly<{ done: T; entries: Readonly<Record<Language, readonly string[]>> }>>;
}>;

const CORE = "Core \u{1f600} \u{e9}";

const NOTE = "Bring \u{e9}clairs \u{1f600}";

/** Who may read one of everything, and makes the note and the thread: each names whom it is given to. */
const ADA = as("ada", "auditor");

const from =
  (ask: Ask, headers: Headers): Ask =>
  (path, init) =>
    ask(path, { ...init, headers: { ...(init?.headers as Headers | undefined), ...headers } });

const supergraph = async (): Promise<Supergraph> => {
  const rust = await inRust({ GOLDEN_APP: "joined" });
  const java = await javaNotes();
  const typescript = await talks();
  const routes = { java: java.ask, rust: rust.ask, typescript: typescript.ask };
  const staffed = await filled({ ask: rust.ask, entries: [], asked: [] });
  const note = await made(from(java.ask, ADA), "/notes", {
    text: NOTE,
    editors: ["ada", "sam"],
  });
  const thread = await made(from(typescript.ask, ADA), "/threads", {
    subject: "Lunch",
    members: ["ada", "cleo"],
  });
  const keys: Keys = {
    ...staffed,
    "<note>": String(note["id"]),
    "<thread>": String(thread["id"]),
  };

  await made(from(java.ask, BOTH), "/shelves", { code: "S-1", keepers: ["ada"] });

  const sdlFrom = (language: Language): Promise<string> =>
    sdlOf({ ask: routes[language], entries: [], asked: [] });
  const sdls = {
    java: await sdlFrom("java"),
    rust: await sdlFrom("rust"),
    typescript: await sdlFrom("typescript"),
  };
  const result = composed({ ...sdls, agenda: AGENDA });

  expect(codesOf(result)).toEqual([]);

  const agenda = answering(
    runnable(unkeyed(AGENDA)),
    agendaOf(JSON.parse(minted(keys, JSON.stringify(MEETINGS))) as readonly Meeting[]),
  );
  const isLanguage = (to: string): to is Language => LANGUAGES.some((one) => one === to);
  const { sent, ask } = gatewayOver(result.supergraphSdl ?? "", keys, async (to, init) =>
    isLanguage(to) ? routes[to]("/graphql", init) : agenda(init),
  );
  // All on record so far. Each program is asked by a read of its own that goes on
  // record: a badge nobody has, and a shelf nobody has.
  const recorded = async () => ({
    java: await java.entries("/shelves/the-last-one"),
    rust: await rust.entries(),
    typescript: [...typescript.entries],
  });

  return {
    sdls,
    sent,
    routes: {
      java: (path, init) => java.ask(minted(keys, path), init),
      rust: (path, init) => rust.ask(minted(keys, path), init),
      typescript: (path, init) => typescript.ask(minted(keys, path), init),
    },
    ask: (query, caller = ADA) => ask(query, caller),
    during: async (act) => {
      const before = await recorded();
      const done = await act();
      const after = await recorded();
      const since = (language: Language, asked: number): readonly string[] =>
        inOrder(
          after[language].slice(before[language].length + asked).map((entry) => {
            const { log: _, ...rest } = entry as Readonly<Record<string, unknown>>;

            return bare(keys, rest as Parameters<typeof bare>[1]);
          }),
        );

      // The read that `recorded` itself asks is the first of what came after it.
      return {
        done,
        entries: {
          java: since("java", 1),
          rust: since("rust", 1),
          typescript: since("typescript", 0),
        },
      };
    },
  };
};

/** By name: the gateway asks its services side by side, and which answers first is theirs to say. */
const byService = (sent: readonly Sent[]): readonly Sent[] =>
  [...sent].sort((one, other) => one.to.localeCompare(other.to));

/** A record by its key, as the gateway names one to the service that has it. */
const team = (id: string) => ({ __typename: "Team", id });
const badge = (code: string) => ({ __typename: "Badge", code });
const note = (id: string) => ({ __typename: "Note", id });
const shelf = (code: string) => ({ __typename: "Shelf", code });
const thread = (id: string) => ({ __typename: "Thread", id });

/** A fetch of records by their keys, as the gateway makes one. */
const fetched = (to: Language, selection: string, representations: readonly unknown[]): Sent => ({
  to,
  query: entities(selection),
  variables: { representations },
  status: 200,
});

// ---- What is asked through it ------------------------------------------------------------------

describe.skipIf(!ASKED_FOR || MISSING.length > 0)(
  "a gateway over a service in each language",
  () => {
    it("has a schema composed from what each running service says its own is", async () => {
      const { sdls } = await supergraph();
      const result = composed({ ...sdls, agenda: AGENDA });
      // Every type with a key that can be asked for, and by which service under which key.
      const owned = Object.fromEntries(
        [...(result.supergraphSdl ?? "").matchAll(/^type (\w+)([^{]*)\{/gm)].flatMap(
          ([, type = "", said = ""]) => {
            const by = [...said.matchAll(/@join__type\(graph: (\w+), key: "(\w+)"\)/g)];

            return by.length === 0 ? [] : [[type, by.map(([, graph, key]) => `${graph} ${key}`)]];
          },
        ),
      );

      expect(result.errors ?? []).toEqual([]);
      expect(owned).toEqual({
        Team: ["RUST id"],
        Badge: ["RUST code"],
        Desk: ["RUST number"],
        Member: ["RUST id"],
        Note: ["JAVA id"],
        Shelf: ["JAVA code"],
        Thread: ["TYPESCRIPT id"],
      });
    });

    it("answers one query from all three, and asks each for its own part", async () => {
      const { ask, sent } = await supergraph();

      expect(
        await ask(
          '{ team(id: "<core>") { name } note(id: "<note>") { text } thread(id: "<thread>") { subject } }',
        ),
      ).toEqual({
        data: { team: { name: CORE }, note: { text: NOTE }, thread: { subject: "Lunch" } },
      });
      expect(byService(sent)).toEqual([
        { to: "java", query: '{note(id:"<note>"){text __typename id}}', status: 200 },
        { to: "rust", query: '{team(id:"<core>"){name __typename id}}', status: 200 },
        { to: "typescript", query: '{thread(id:"<thread>"){subject __typename id}}', status: 200 },
      ]);
    });

    it("asks each for records by key, and has null for a key that nothing has", async () => {
      const { ask, sent } = await supergraph();
      const { data, errors = [] } = await ask(
        "{ agenda { day team { name } note { text } shelf { owner } thread { subject } } }",
      );

      expect(data).toEqual({
        agenda: [
          {
            day: "mon",
            team: { name: CORE },
            note: { text: NOTE },
            shelf: { owner: "bo" },
            thread: { subject: "Lunch" },
          },
          { day: "tue", team: null, note: null, shelf: null, thread: null },
        ],
      });
      // No service says anything of a record that is not there. These fields are never
      // null, so the library says this of them, in the order the services answered.
      expect(errors).toHaveLength(4);
      expect(errors).toEqual(
        expect.arrayContaining([
          nothingAt("Team.name", "agenda", 1, "team", "name"),
          nothingAt("Note.text", "agenda", 1, "note", "text"),
          nothingAt("Shelf.owner", "agenda", 1, "shelf", "owner"),
          nothingAt("Thread.subject", "agenda", 1, "thread", "subject"),
        ]),
      );
      expect(byService(sent)).toEqual([
        {
          to: "agenda",
          query:
            "{agenda{day team{__typename id}note{__typename id}shelf{__typename code}thread{__typename id}}}",
          status: 200,
        },
        fetched("java", "...on Note{text}...on Shelf{owner}", [
          note("<note>"),
          note(NOT_THERE),
          shelf("S-1"),
          shelf("S-9"),
        ]),
        fetched("rust", "...on Team{name}", [team("<core>"), team(NOT_THERE)]),
        fetched("typescript", "...on Thread{subject}", [thread("<thread>"), thread(NOT_THERE)]),
      ]);
    });

    // One name for a field of each of two types, which a service is asked for in one
    // fetch. The gateway makes names of its own for the two where one may be null and
    // the other may not, and passes its caller's on where they are alike.
    it("is answered under the names its caller gave, and under ones it makes up", async () => {
      const { ask, sent } = await supergraph();
      const { data } = await ask(
        "{ agenda { team { is: name } badge { is: colour } note { is: text } shelf { is: owner } } }",
      );

      expect(data).toEqual({
        agenda: [
          { team: { is: CORE }, badge: { is: "red" }, note: { is: NOTE }, shelf: { is: "bo" } },
          { team: null, badge: { is: null }, note: null, shelf: null },
        ],
      });
      expect(byService(sent).slice(1)).toEqual([
        fetched("java", "...on Note{is:text}...on Shelf{is:owner}", [
          note("<note>"),
          note(NOT_THERE),
          shelf("S-1"),
          shelf("S-9"),
        ]),
        fetched("rust", "...on Team{a0_is:name}...on Badge{a1_is:colour}", [
          team("<core>"),
          team(NOT_THERE),
          badge("B-1"),
          badge("B-9"),
        ]),
      ]);
    });

    it("writes to all three in one mutation, in the order its caller wrote, as that caller", async () => {
      const { ask, sent, routes } = await supergraph();
      const { data, errors } = await ask(
        `mutation {
        thread: createThread(input: { subject: "Tea", members: ["ada"] }) { id }
        badge: createBadge(input: { code: "B-3", colour: "blue" }) { code }
        note: createNote(input: { text: "Milk", editors: ["ada"] }) { id }
      }`,
      );

      expect(errors).toBeUndefined();
      expect(sent.map(({ to, status }) => [to, status])).toEqual([
        ["typescript", 200],
        ["rust", 200],
        ["java", 200],
      ]);

      const written = data as Readonly<Record<"thread" | "note", Readonly<{ id: string }>>>;
      const stored = async (language: Language, path: string): Promise<unknown> =>
        (await routes[language](path, { headers: ADA })).json();

      expect(await stored("typescript", `/threads/${written.thread.id}`)).toMatchObject({
        subject: "Tea",
      });
      expect(await stored("rust", "/badges/B-3")).toMatchObject({ colour: "blue" });
      // Who wrote it is the service's own to fill in, from who was calling.
      expect(await stored("java", `/notes/${written.note.id}`)).toMatchObject({
        text: "Milk",
        author: "ada",
      });
    });
  },
);

// ---- Who is calling ------------------------------------------------------------------------------

/** One record of each type that is asked for, by its route and by where the gateway has it. */
const RECORDS = [
  { of: "rust", field: "team", value: "name", path: "/teams/<core>" },
  { of: "rust", field: "badge", value: "colour", path: "/badges/B-1" },
  { of: "java", field: "note", value: "text", path: "/notes/<note>" },
  { of: "java", field: "shelf", value: "owner", path: "/shelves/S-1" },
  { of: "typescript", field: "thread", value: "subject", path: "/threads/<thread>" },
] as const satisfies readonly Readonly<{
  of: Language;
  field: keyof Meeting;
  value: string;
  path: string;
}>[];

/**
 * What the route of each answers each caller, in that order. Said here as well as
 * asked, so that services that refused everybody alike would not pass for a match.
 */
const STATUSES: Readonly<Record<string, readonly number[]>> = {
  nobody: [401, 200, 401, 401, 401],
  "a caller with no role": [403, 200, 200, 403, 404],
  "a clerk": [403, 200, 404, 403, 200],
  "an auditor": [200, 200, 200, 200, 200],
  "a clerk who is an auditor": [200, 200, 404, 200, 404],
};

type Routed = Readonly<{ status: number; body: Readonly<Record<string, unknown>> }>;

const routed = (routes: Supergraph["routes"], headers: Headers): Promise<readonly Routed[]> =>
  Promise.all(
    RECORDS.map(async ({ of, path }) => {
      const answer = await routes[of](path, { headers });

      return { status: answer.status, body: (await answer.json()) as Routed["body"] };
    }),
  );

describe.skipIf(!ASKED_FOR || MISSING.length > 0).each(CALLERS)(
  "a gateway over a service in each language, asked by %s",
  (name, headers, caller) => {
    it("has of each record what its route answers them, and each is on record as theirs", async () => {
      const { ask, routes, during } = await supergraph();
      const answers = await routed(routes, headers);

      expect(answers.map(({ status }) => status)).toEqual(STATUSES[name]);

      const { done, entries } = await during(() =>
        ask(
          `{ agenda { ${RECORDS.map(({ field, value }) => `${field} { ${value} }`).join(" ")} } }`,
          headers,
        ),
      );
      const [first] = (done.data as Readonly<{ agenda: readonly unknown[] }>).agenda;

      expect(first).toEqual(
        Object.fromEntries(
          RECORDS.map(({ field, value }, at) => [
            field,
            answers[at]?.status === 200 ? { [value]: answers[at].body[value] } : null,
          ]),
        ),
      );

      // Each service was told who was calling, and not only refused alike. A badge is
      // anybody's to read, and its handler is told of no caller.
      LANGUAGES.forEach((language) => {
        const due = RECORDS.flatMap(({ of, path }, at) => {
          const [, resource, key] = path.split("/");

          return of === language
            ? [
                {
                  resource,
                  operation: "read",
                  key,
                  ...(resource === "badges" ? {} : { caller }),
                  status: answers[at]?.status,
                },
              ]
            : [];
        });
        const read = entries[language].map((entry) => JSON.parse(entry) as unknown);

        expect(due.length).toBeGreaterThan(0);
        // And one more of each type, for the key nothing has.
        expect(read).toHaveLength(due.length * 2);
        expect(read).toEqual(expect.arrayContaining(due));
      });
    });

    // One type at a time: of a fetch of several the library keeps what was answered and
    // drops what was said of the rest.
    it("is told of a refusal in the words of the service that refused", async () => {
      const { ask, routes } = await supergraph();
      const answers = await routed(routes, headers);

      const said = await inTurn(RECORDS, async ({ field, value }) => {
        const { errors = [] } = await ask(`{ agenda { ${field} { ${value} } } }`, headers);

        return errors
          .filter(({ path }) => path?.[1] === 0)
          .map(({ message, path, extensions }) => ({ message, path, extensions }));
      });

      expect(said).toEqual(
        RECORDS.map(({ field, value }, at) => {
          const { status, body } = answers[at] ?? { status: 0, body: {} };
          const path = ["agenda", 0, field, value];

          // A record that is not the caller's is one that is not there: nothing is said
          // by the service, and the library says its own.
          return status === 200
            ? []
            : status === 404
              ? [nothingAt(`${typeOf(field)}.${value}`, ...path)]
              : [{ message: SAID.get(status), path, extensions: { error: body["error"] } }];
        }),
      );
    });
  },
);
