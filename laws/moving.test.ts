import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { generateProject } from "../packages/cli/src/project.js";
import type { Gen } from "./kit.js";
import { between, casesOf, derive, holds, oneOf, sometimes } from "./kit.js";
import type { JsonSchema } from "./schemas.js";
import { runnable } from "./stories.js";

/**
 * Moving: the word a record's state holds, and how it came to hold it.
 *
 * A schema that lists moves under `x-formation-moves` makes a promise about
 * every record there will ever be: the word it holds was reached from the word
 * a record starts as, one listed move after another. A promise like that is
 * as good as the one way of writing that was not asked. There are four: a
 * create, a row of a file, a replace and a revise. And a word is the schema's
 * own text, so a lookup that reads it as anything but text (a key of an
 * object, where the word is `constructor`) keeps another rule than the one
 * that was written.
 *
 * So the resources here are made at random: a field with an awkward name, two
 * to six words drawn from ones that are somebody's trouble, any of them the
 * start, and any moves between them. And so is what is done to them: any
 * sequence of the four writes, each naming any word of the field or none.
 * What is run is the handlers and the repository a project is generated with,
 * as they are written. What is held is each answer and each record after each
 * write, against the schema's own list read here as a list: so no sequence
 * stores a record whose history is not a path through the moves.
 *
 * The validator is stood in for by one that passes every body, as it is where
 * a list is followed (`runnable`). The moves are asked after it and do not
 * lean on it: a body is only ever sent a word of the field here, or none.
 * That a server built from these files holds the same over HTTP, with its
 * validator and its database, is asked of running ones: by
 * `examples/golden-api/src/moved.test.ts`, and by a created project's own
 * tests, which `scripts/golden-app.mjs` runs with six faults planted.
 */

const directory = mkdtempSync(join(tmpdir(), "formation-laws-moving-"));

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => rmSync(directory, { recursive: true, force: true }));

// ---- Resources with a state ---------------------------------------------------

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH = "\\";

// What the field may be called: an ordinary name, and the ones that are
// somebody's trouble in a line of TypeScript or in the header of a file.
const FIELDS = [
  "status",
  "state",
  "class",
  'quo"te',
  "with space",
  "naïve",
  `back${BACKSLASH}slash`,
  "due-date",
  "default",
  "a,b",
] as const;

// The words a state may have. Three ordinary ones, the three names every
// object has, and what ends a string, a template, a comment or a cell.
const WORDS = [
  "draft",
  "sent",
  "done",
  "__proto__",
  "constructor",
  "toString",
  'say "hi"',
  `back${BACKSLASH}slash`,
  "${x}",
  "*/",
  "it's",
  "a,b",
  "two words",
  "über",
  "hasOwnProperty",
  "</script>",
] as const;

type Follows = Readonly<{ from: string; to: readonly string[] }>;

type Step =
  | Readonly<{ kind: "create"; word: string | undefined }>
  | Readonly<{ kind: "file"; words: readonly string[] }>
  | Readonly<{ kind: "replace"; record: number; word: string | undefined }>
  | Readonly<{ kind: "revise"; record: number; word: string | undefined }>;

type Moved = Readonly<{
  field: string;
  words: readonly string[];
  start: string;
  /** Whether the schema says every record has the field. */
  required: boolean;
  follows: readonly Follows[];
  steps: readonly Step[];
}>;

/** Values from a list, in its order, each kept about `outOf` times in a hundred. */
const someFrom = <T>(
  values: readonly T[],
  outOf: number,
  seed: number,
  size: number,
): readonly T[] => values.filter((_, at) => sometimes(outOf)(derive(seed, at), size));

const anyStep =
  (words: readonly [string, ...string[]]): Gen<Step> =>
  (seed, size) => {
    // A word of the field, or none: a body that leaves the field out.
    const word = sometimes(15)(derive(seed, 1), size)
      ? undefined
      : oneOf(words)(derive(seed, 2), size);
    const record = between(0, 50)(derive(seed, 3), size);

    return oneOf<Step>([
      { kind: "create", word },
      {
        kind: "file",
        words: Array.from({ length: between(1, 3)(derive(seed, 4), size) }, (_, at) =>
          oneOf(words)(derive(seed, 10 + at), size),
        ),
      },
      { kind: "replace", record, word },
      { kind: "replace", record, word },
      { kind: "revise", record, word },
      { kind: "revise", record, word },
      { kind: "revise", record, word },
    ])(derive(seed, 5), size);
  };

const anyMoved: Gen<Moved> = (seed, size) => {
  const count = between(2, 6)(derive(seed, 1), size);
  // That many words from a place in the list, round and round: no word twice.
  const from = between(0, WORDS.length - 1)(derive(seed, 2), size);
  const stride = oneOf([1, 3, 5, 7] as const)(derive(seed, 3), size);
  const [first = "draft", ...rest] = Array.from(
    { length: count },
    (_, at) => WORDS[(from + at * stride) % WORDS.length] ?? "draft",
  );
  const words = [first, ...rest] as const;
  // Few moves or many: a state that goes nowhere, and one that goes anywhere.
  const density = oneOf([15, 40, 40, 70] as const)(derive(seed, 4), size);

  return {
    field: oneOf(FIELDS)(derive(seed, 5), size),
    words,
    start: oneOf(words)(derive(seed, 6), size),
    required: sometimes(50)(derive(seed, 7), size),
    follows: words.flatMap((word, at) => {
      const to = someFrom(
        words.filter((other) => other !== word),
        density,
        derive(seed, 100 + at),
        size,
      );

      return to.length === 0 ? [] : [{ from: word, to }];
    }),
    steps: Array.from({ length: 6 + 3 * size }, (_, at) =>
      anyStep(words)(derive(seed, 1000 + at), size),
    ),
  };
};

/** The schema of such a resource: its state, and one more field so that a write can change something else. */
const schemaOf = (moved: Moved): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Thing",
  type: "object",
  properties: {
    note: { type: "string" },
    [moved.field]: {
      type: "string",
      enum: moved.words,
      default: moved.start,
      // From entries, which is the one way a word that is `__proto__` is a
      // key of an object written here.
      "x-formation-moves": Object.fromEntries(moved.follows.map(({ from, to }) => [from, to])),
    },
  },
  ...(moved.required ? { required: [moved.field] } : {}),
});

type Answer = Readonly<{ status: number; body?: unknown }>;

/** The handlers of such a resource, as its routes call them where nobody is asked who they are. */
type Handlers = Readonly<{
  list: (url: string, accept: string | undefined) => Promise<Answer>;
  create: (sent: () => Promise<unknown>, arrived: unknown) => Promise<Answer>;
  createFromCsv: (sent: () => Promise<Uint8Array>, arrived: unknown) => Promise<Answer>;
  update: (
    id: string,
    sent: () => Promise<unknown>,
    ifMatch: string | undefined,
    arrived: unknown,
  ) => Promise<Answer>;
  revise: (
    id: string,
    sent: () => Promise<unknown>,
    ifMatch: string | undefined,
    arrived: unknown,
  ) => Promise<Answer>;
}>;

/**
 * What makes the handlers of a resource over a repository of its own that
 * holds nothing: the two modules a project is generated with, written as
 * JavaScript and loaded. Neither imports anything that is not a type but the
 * validators, which are stood in for.
 *
 * `changed` is what is done to the handlers' text first, which is how a fault
 * is planted in them.
 */
const loaded = async (
  moved: Moved,
  changed: (text: string) => string = (text) => text,
): Promise<() => Handlers> => {
  const root = mkdtempSync(join(directory, "project-"));

  mkdirSync(join(root, "schemas"));
  writeFileSync(join(root, "schemas/thing.json"), JSON.stringify(schemaOf(moved)));

  const outcome = await generateProject(
    {
      server: { api: "hono", out: "src/resources", app: "src/app.ts" },
      resources: [{ schema: "schemas/thing.json" }],
    },
    root,
  );

  // Every case is a resource the generator takes: one that it refused would
  // be a case in which nothing was asked.
  if (outcome.kind !== "ok") {
    throw new Error(
      outcome.diagnostics.map((entry) => `${entry.code}: ${entry.message}`).join("\n"),
    );
  }

  const repository = ts.transpileModule(
    outcome.value.files.find((file) => file.path.endsWith("/repository.ts"))?.content ?? "",
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
  ).outputText;

  writeFileSync(join(root, "handlers.mjs"), changed(runnable(outcome.value.files)));
  writeFileSync(join(root, "repository.mjs"), repository);

  const loading = (path: string): Promise<unknown> =>
    import(/* @vite-ignore */ pathToFileURL(join(root, path)).href);
  const handlers = (await loading("handlers.mjs")) as Readonly<{
    createThingHandlers: (repository: unknown) => Handlers;
  }>;
  const held = (await loading("repository.mjs")) as Readonly<{
    createMemoryThingRepository: () => unknown;
  }>;

  return () => handlers.createThingHandlers(held.createMemoryThingRepository());
};

// ---- What a sequence of writes does ----------------------------------------

const ARRIVED = { request: "a law" };

/** A cell of a file: in quotes, a quote inside it doubled, so that any text is one cell. */
const cell = (text: string): string => `"${text.replaceAll('"', '""')}"`;

/** The words that may follow one, by the schema's list read as a list. */
const followsOf = (moved: Moved, word: string): readonly string[] =>
  moved.follows.find(({ from }) => from === word)?.to ?? [];

type Held = Readonly<{ id: string; word: string }>;

/** Every record there is, with the word each holds: the start, for one that holds none. */
const heldBy = async (handlers: Handlers, moved: Moved): Promise<readonly Held[]> => {
  const listed = await handlers.list("/things?limit=200", undefined);

  expect(listed.status).toBe(200);

  return (
    listed.body as Readonly<{ items: readonly Readonly<Record<string, unknown>>[] }>
  ).items.map((item) => ({
    id: String(item["id"]),
    // Asked as an own property: a field is never one of the names every object
    // has, and a record is read here as the routes hand it over.
    word: Object.hasOwn(item, moved.field) ? String(item[moved.field]) : moved.start,
  }));
};

/** A body that names a word, or leaves the field out. */
const naming = (moved: Moved, word: string | undefined): Readonly<Record<string, unknown>> =>
  word === undefined ? { note: "n" } : { note: "n", [moved.field]: word };

/**
 * One write, sent, with what it should be answered and what the records
 * should then be: both said from the schema's list, and neither from anything
 * the handlers said.
 */
const taken = async (
  handlers: Handlers,
  moved: Moved,
  before: readonly Held[],
  step: Step,
): Promise<Readonly<{ answer: Answer; status: number; after: readonly Held[]; made: number }>> => {
  // No default arm: a way of writing added to `Step` is a compile error here.
  switch (step.kind) {
    case "create": {
      const starts = step.word === undefined || step.word === moved.start;

      return {
        answer: await handlers.create(async () => naming(moved, step.word), ARRIVED),
        status: starts ? 201 : 422,
        after: before,
        made: starts ? 1 : 0,
      };
    }
    case "file": {
      const starts = step.words.every((word) => word === moved.start);
      const file = [cell(moved.field), ...step.words.map(cell)].map((row) => `${row}\r\n`).join("");

      return {
        answer: await handlers.createFromCsv(async () => new TextEncoder().encode(file), ARRIVED),
        status: starts ? 201 : 422,
        after: before,
        // All of a file or none of it.
        made: starts ? step.words.length : 0,
      };
    }
    case "replace":
    case "revise": {
      const target = before[step.record % Math.max(1, before.length)];

      // Nothing to write over yet: asked of a key no record has.
      if (target === undefined) {
        const nowhere = "00000000-0000-4000-8000-000000000000";

        return {
          answer:
            step.kind === "replace"
              ? await handlers.update(
                  nowhere,
                  async () => naming(moved, step.word),
                  undefined,
                  ARRIVED,
                )
              : await handlers.revise(
                  nowhere,
                  async () => naming(moved, step.word),
                  undefined,
                  ARRIVED,
                ),
          status: 404,
          after: before,
          made: 0,
        };
      }

      // A replace that leaves the field out asks for the word a record starts
      // as, and a revise that leaves it out asks for the word the record holds.
      const asked = step.word ?? (step.kind === "replace" ? moved.start : target.word);
      const moves = asked === target.word || followsOf(moved, target.word).includes(asked);

      return {
        answer:
          step.kind === "replace"
            ? await handlers.update(
                target.id,
                async () => naming(moved, step.word),
                undefined,
                ARRIVED,
              )
            : await handlers.revise(
                target.id,
                async () => naming(moved, step.word),
                undefined,
                ARRIVED,
              ),
        status: moves ? 200 : 409,
        after: before.map((held) =>
          held.id === target.id && moves ? { ...held, word: asked } : held,
        ),
        made: 0,
      };
    }
  }
};

/**
 * Every write of a case, one after another, each held to the schema's list:
 * its answer, the records that were there before it, and the records it made.
 */
const lived = async (handlers: Handlers, moved: Moved): Promise<void> => {
  await moved.steps.reduce<Promise<readonly Held[]>>(async (previous, step, at) => {
    const before = await previous;
    const { answer, status, after, made } = await taken(handlers, moved, before, step);
    const now = await heldBy(handlers, moved);
    const said = `step ${at + 1}, ${JSON.stringify(step)}`;

    expect(answer.status, said).toBe(status);
    // A move that is none says which word is held and what may follow it.
    if (status === 409) {
      const target = before[(step as Readonly<{ record: number }>).record % before.length];

      expect(answer.body, said).toEqual({
        error: "not_a_move",
        field: moved.field,
        from: target?.word,
        moves: followsOf(moved, target?.word ?? ""),
      });
    }

    const known = new Set(before.map(({ id }) => id));
    const fresh = now.filter(({ id }) => !known.has(id));

    // The records there were are the records the list says they should be.
    expect(
      [...now.filter(({ id }) => known.has(id))].sort((left, right) =>
        left.id < right.id ? -1 : 1,
      ),
      said,
    ).toEqual([...after].sort((left, right) => (left.id < right.id ? -1 : 1)));
    // And each record made starts where a record starts.
    expect(
      fresh.map(({ word }) => word),
      said,
    ).toEqual(Array.from({ length: made }, () => moved.start));

    return now;
  }, Promise.resolve([]));
};

/** Whether some case's writes are answered or stored other than the schema's list says. */
const broken = async (changed: (text: string) => string, count: number): Promise<boolean> =>
  casesOf(anyMoved, count).reduce<Promise<boolean>>(async (previous, { value }) => {
    if (await previous) return true;

    // Made outside what is caught: a fault that no longer fits the handlers'
    // text is this file's to fix, and is not a case that came out differently.
    const handlers = (await loaded(value, changed))();

    try {
      await lived(handlers, value);

      return false;
    } catch {
      return true;
    }
  }, Promise.resolve(false));

/** A change to the handlers' text that has to find what it changes, exactly once. */
const planted =
  (from: string, to: string) =>
  (text: string): string => {
    expect(text.split(from), `the handlers hold ${JSON.stringify(from)} once`).toHaveLength(2);

    return text.replace(from, () => to);
  };

describe("a record's state, and the moves between its words", () => {
  it("is written only as the schema's moves allow, by any sequence of creates, files, replaces and revises", async () => {
    await holds(anyMoved, async (moved) => {
      await lived((await loaded(moved))(), moved);
    });
  });

  it("is tried on states that go nowhere and states that go on, with the names every object has among the words", () => {
    const cases = casesOf(anyMoved).map(({ value }) => value);
    const refused = (moved: Moved): boolean =>
      moved.steps.some(
        (step) => step.kind === "create" && step.word !== undefined && step.word !== moved.start,
      );

    // What the law is there to be tried on is in the cases it is tried on.
    expect(cases.some((moved) => moved.follows.length === 0)).toBe(true);
    expect(cases.some((moved) => moved.follows.length > 2)).toBe(true);
    expect(cases.some(refused)).toBe(true);
    expect(
      ["__proto__", "constructor", "toString"].filter(
        (word) => !cases.some((moved) => moved.words.includes(word)),
      ),
    ).toEqual([]);
    expect(cases.some((moved) => moved.steps.some((step) => step.kind === "file"))).toBe(true);
  });

  // The law is only worth what it notices. Each of these is the handlers with
  // one question taken out, and some case has to come out differently.
  it.each([
    [
      "a write that is not asked whether its change is a move",
      planted("moves.includes(to)", "true"),
    ],
    [
      "a lookup of a word among the names of an object",
      planted(
        "const moves = MOVES_FROM.get(from) ?? [];",
        "const moves = Object.fromEntries(MOVES_FROM)[from] ?? [];",
      ),
    ],
    [
      "a record that starts wherever a body or a row says",
      planted("stateOf(input) === STARTS_AS", "true"),
    ],
    [
      // A body of the law's that leaves the field out holds one field.
      "a replace that leaves the field out and is taken to ask for the word held",
      planted(
        "const to = stateOf(input);",
        "const to = Object.keys(input).length < 2 ? from : stateOf(input);",
      ),
    ],
  ])("does not hold for %s", async (_what, changed) => {
    expect(await broken(changed, 40)).toBe(true);
  });
});
