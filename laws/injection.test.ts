import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { GeneratedFile } from "@formationjs/core";
import type { ServerStack } from "@formationjs/registry";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import type { ResourceRequest } from "../packages/cli/src/resource.js";
import {
  EVERYTHING,
  SERVED,
  made,
  rustStrings,
  stringsOf,
  unreadable,
  withoutZodScratch,
  zodScratch,
} from "./made.js";
import type { JsonSchema } from "./schemas.js";

/**
 * What a schema says is data in what is generated, and never code.
 *
 * A schema is text somebody else wrote: a vendor's API description, a file a
 * model drafted, a column list pasted out of a spreadsheet. Whatever it calls
 * a property, and whatever it says about one, ends up between quotes in five
 * languages (TypeScript, JSX, SQL, Rust and JSON), each with its own idea of
 * where a string ends.
 *
 * So the text here is what ends a string, a comment, a template or a tag in
 * one language or another, in every place a schema has for text. Reading the
 * output for it proves little: an escape can look right and be wrong. What
 * is asked is what the output *is* once a compiler and an engine have read
 * it. Every file parses. Every such text is a string of the code, the same
 * string. And the validator, run, is the schema's: it has those properties,
 * takes those values, and does nothing else.
 *
 * What a database takes the same text to be is asked where there is a
 * database, in `packages/db-postgres/src/text.test.ts`. That JSON written
 * with an escape is the JSON it was is asked of the one function that writes
 * it, in `packages/core/src/characters.test.ts`.
 */

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH = "\\";

/** What some language would read as its own, were it ever written outside a string. */
const TEXTS: readonly string[] = [
  'x"; DROP TABLE things;--',
  "a'); DROP TABLE things;--",
  "`${process.exit(1)}`",
  "${x}",
  "*/ alert(1) /*",
  "</script><script>alert(1)</script>",
  "</option><script>",
  `he said "hi" ${BACKSLASH} \`\${1}\``,
  "{{name}}",
  "{b}",
  "<!-- -->",
  "&lt;&amp;",
  `${BACKSLASH}u0041`,
  `${BACKSLASH}n`,
  `ends in one ${BACKSLASH}`,
  '"#',
  "-- ",
  "__proto__",
  "constructor",
];

/**
 * The same as a property may be called: without a dot, which makes a name a
 * path and is refused as one, and without the two names every object has,
 * which are held below. With the words each language keeps for itself.
 */
const NAMES: readonly string[] = [
  'x"; DROP TABLE things;--',
  "a'); DROP TABLE things;--",
  "`${x}`",
  "*/",
  "</script>",
  `a${BACKSLASH}b`,
  "{b}",
  "due date",
  "due-date",
  "select",
  "class",
  "fn",
  "function",
  "default",
  "await",
  "type",
  "self",
  "crate",
  "table",
];

const short = { type: "string", maxLength: 80 };

/** A schema with that text everywhere a schema has a place for text. */
const hostile: JsonSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Thing",
  description: TEXTS.join(" "),
  type: "object",
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    ...Object.fromEntries(NAMES.map((name) => [name, short])),
    described: { ...short, description: TEXTS.join(" ") },
    titled: { ...short, title: TEXTS[4] },
    chosen: { type: "string", enum: TEXTS },
    labelled: {
      oneOf: TEXTS.slice(0, 6).map((text, at) => ({ const: `v${at}`, title: text })),
    },
    filled: { ...short, default: TEXTS[7] },
    matched: { ...short, pattern: "^(a+)+/$" },
    quoted: { ...short, pattern: '^["`$]{1,3}$' },
  },
  required: ["id"],
};

const RUST: ServerStack = { api: "axum", database: "postgres" };

const ASKED: readonly Partial<ResourceRequest>[] = [
  ...(["hono", "express", "fastify"] as const).map((api) => ({
    ...EVERYTHING,
    server: { ...SERVED, api },
  })),
  {
    ...EVERYTHING,
    form: { stack: { stateLibrary: "tanstack-form", uiLibrary: "shadcn" } },
    listPage: { stack: { uiLibrary: "shadcn" } },
  },
];

const filesFor = async (
  schema: JsonSchema,
  asked: Partial<ResourceRequest> = EVERYTHING,
): Promise<readonly GeneratedFile[]> => {
  const outcome = await made(schema, asked);

  if (outcome.kind === "failed") {
    throw new Error(
      outcome.diagnostics.map((entry) => `${entry.code}: ${entry.message}`).join("\n"),
    );
  }

  return outcome.value.files;
};

// Generated modules import zod, so one that is run has to be somewhere zod
// can be found from: see `zodScratch`.
const runDirectory = zodScratch("formation-laws-run-");

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => withoutZodScratch(runDirectory));

type Validator = Readonly<{
  shape: Readonly<Record<string, unknown>>;
  safeParse: (value: unknown) => Readonly<{ success: boolean; data?: unknown }>;
}>;

/**
 * The validator and the input's validator of a generated resource, built by
 * running the two modules that state them: compiled as the project would
 * compile them, and imported.
 */
const validatorsOf = async (
  files: readonly GeneratedFile[],
): Promise<Readonly<{ whole: Validator; input: Validator }>> => {
  const folder = mkdtempSync(join(runDirectory, "run-"));

  ["schema.ts", "model.ts"].forEach((path) => {
    const content = files.find((file) => file.path === path)?.content ?? "";
    const compiled = ts.transpileModule(content, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;

    // Node asks for the extension a bundler would have supplied.
    writeFileSync(
      join(folder, path.replace(/\.ts$/, ".mjs")),
      compiled.replace('from "./schema"', 'from "./schema.mjs"'),
    );
  });

  const [schema, model] = (await Promise.all(
    ["schema.mjs", "model.mjs"].map(
      (path) => import(/* @vite-ignore */ pathToFileURL(join(folder, path)).href),
    ),
  )) as readonly Readonly<Record<string, Validator>>[];

  return {
    whole: schema?.["thingSchema"] as Validator,
    input: model?.["thingInputSchema"] as Validator,
  };
};

const ID = "5f0c2f0e-3b1a-4c7e-9d2b-8a6f4e1c0b7d";

describe("what a schema says is data in what is generated, and never code", () => {
  it("is TypeScript a compiler reads, whichever framework, state library and UI kit it is for", async () => {
    const written = await Promise.all(ASKED.map((asked) => filesFor(hostile, asked)));

    expect(
      written.flatMap((files) =>
        files
          .filter((file) => /\.tsx?$/.test(file.path))
          .flatMap((file) => unreadable(file.path, file.content)),
      ),
    ).toEqual([]);
  });

  it("is a string of the code wherever it is a value, and the same string", async () => {
    const written = await Promise.all(ASKED.map((asked) => filesFor(hostile, asked)));

    expect(
      written.map((files) => {
        const strings = new Set(
          files.filter((file) => /\.tsx?$/.test(file.path)).flatMap(stringsOf),
        );

        // Each option, each name, the default, the patterns, and the labels
        // somebody gave.
        return [...TEXTS, ...NAMES, "^(a+)+/$", '^["`$]{1,3}$'].filter(
          (text) => !strings.has(text),
        );
      }),
    ).toEqual(written.map(() => []));
  });

  it("is the schema's validator when it is run: those properties, those options, that default", async () => {
    const { whole, input } = await validatorsOf(await filesFor(hostile));
    const body = {
      ...Object.fromEntries(NAMES.map((name, at) => [name, TEXTS[at % TEXTS.length]])),
      described: "d",
      titled: "t",
      labelled: "v3",
      matched: "aaa/",
      quoted: '"`$',
    };

    expect(Object.keys(whole.shape)).toEqual(Object.keys(hostile["properties"] as object));
    // Every option is taken, as itself, and nothing near one is.
    expect(
      TEXTS.map((text) => whole.safeParse({ id: ID, chosen: text })).map((read) =>
        read.success ? (read.data as { chosen: string }).chosen : "refused",
      ),
    ).toEqual(TEXTS);
    expect(
      ["x", "A", "n", "process.exit(1)", "", "1"].map(
        (text) => whole.safeParse({ id: ID, chosen: text }).success,
      ),
    ).toEqual([false, false, false, false, false, false]);
    // A body is read back as the body it was, under every name.
    expect(input.safeParse(body)).toEqual({
      success: true,
      data: { ...body, filled: TEXTS[7] },
    });
    // The patterns are the schema's: they take what it takes and no more.
    expect(
      [{ matched: "aaa" }, { matched: "aaa/x" }, { quoted: "abc" }, { quoted: '""""' }].map(
        (part) => input.safeParse(part).success,
      ),
    ).toEqual([false, false, false, false]);
  });

  it("writes Rust that holds each option and each name as the text it was", async () => {
    // Read by Rust's rules for a string and not compiled: cargo is run over
    // the golden Rust project, and not from here.
    const strings = new Set(
      (await filesFor(hostile, { server: RUST })).flatMap((file) => rustStrings(file.content)),
    );

    expect([...TEXTS, ...NAMES].filter((text) => !strings.has(text))).toEqual([]);
  });
});

/**
 * The names every JavaScript object already has. A property called one of
 * them is not refused, and is not generated as a field either: no rule of the
 * schema's is kept for it, the table holds it as a document, and the run
 * says so with a warning at that property. That is a decision and not an
 * accident (see `INHERITED_NAMES` in core, and where
 * `@formationjs/ingest-json-schema` reads a property): a rule kept for
 * `constructor` would be held against the function every object answers with
 * when a body leaves the field out.
 */
describe("a property called what every object already has", () => {
  const inherited: JsonSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Thing",
    type: "object",
    properties: {
      id: { type: "string", format: "uuid", readOnly: true },
      title: short,
      ["__proto__"]: short,
      constructor: short,
      toString: short,
      hasOwnProperty: short,
    },
    required: ["id"],
  };

  // `__proto__` between braces is the one key that is not a key, and a spread
  // would lose it, so the schema is checked to hold what it was written with.
  const NAMED = ["__proto__", "constructor", "toString", "hasOwnProperty"];

  it("is written with a warning at that property, in TypeScript and in Rust", async () => {
    const outcomes = await Promise.all([made(inherited), made(inherited, { server: RUST })]);

    expect(Object.keys(inherited["properties"] as object)).toEqual(["id", "title", ...NAMED]);
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["ok", "ok"]);
    expect(
      outcomes.map((outcome) =>
        outcome.diagnostics
          .filter((entry) => entry.code === "schema/unsupported-node")
          .map((entry) => `${entry.severity} ${(entry.path ?? []).join(".")}`),
      ),
    ).toEqual(outcomes.map(() => NAMED.map((name) => `warning ${name}`)));
  });

  it("generates a validator that leaves every object as it was, whatever a body sends under those names", async () => {
    const files = await filesFor(inherited);
    const { whole } = await validatorsOf(files);
    const before = Object.getOwnPropertyNames(Object.prototype);
    // As it arrives: parsed from text, which is the one way `__proto__` is
    // an ordinary key of an object.
    const sent = JSON.parse(
      `{"id":"${ID}","title":"t","__proto__":{"planted":true},"constructor":{"prototype":{"planted":true}},"toString":"s"}`,
    ) as unknown;
    const read = whole.safeParse(sent);
    const empty = whole.safeParse({ id: ID });

    expect(
      files
        .filter((file) => /.tsx?$/.test(file.path))
        .flatMap((file) => unreadable(file.path, file.content)),
    ).toEqual([]);
    expect(read.success).toBe(true);
    expect(({} as Record<string, unknown>)["planted"]).toBeUndefined();
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before);
    expect(Object.getPrototypeOf(read.data)).toBe(Object.prototype);
    // Nothing was sent under them, so nothing is held under them: not the
    // function every object has, and nothing that a record written out as
    // JSON would carry.
    expect(
      NAMED.map((name) => Object.getOwnPropertyDescriptor(empty.data as object, name)?.value),
    ).toEqual(NAMED.map(() => undefined));
    expect(JSON.stringify(empty.data)).toBe(JSON.stringify({ id: ID }));
  });
});

/**
 * The words of a record's state, which a schema lists three times over: as
 * the field's closed set, as its default, and under `x-formation-moves` as
 * what may follow what. The third is the one place a schema's text is a key
 * of an object, and the handlers, the client and the description each write
 * the words out again: as a table of moves, as the type of a refusal, and as
 * the body of a 409.
 *
 * A word that ended the string it is written in would be code in a file that
 * decides which writes are refused. So each word here ends something, and
 * what is asked is what is asked above: every file parses, and each word is
 * a string of the code, the same string, in each file that names the moves.
 */
describe("the words of a record's state", () => {
  // The first is the word a record starts as, which the handlers also show in
  // a comment: the one place a word is written where nothing is escaped.
  // Each that could be code, were it ever written outside a string, would
  // call one function (`planted`), which nothing generated is called.
  const WORDS: readonly string[] = [
    "*/ planted(1) /*",
    'x"; planted(2); "',
    "a'); planted(3); ('",
    "`${planted(4)}`",
    "${planted(5)}",
    "</script><script>planted(6)</script>",
    `he said "hi" ${BACKSLASH} \`\${1}\``,
    `${BACKSLASH}u0041`,
    `${BACKSLASH}n`,
    `ends in one ${BACKSLASH}`,
    "__proto__",
    "constructor",
    "toString",
  ];
  // What the field itself is called, which the handlers show in comments too.
  const FIELD = "sta*/ planted(0) /*te";

  /** A schema whose state has these words: each may be followed by the next, and the last by the first. */
  const statedWith = (words: readonly string[]): JsonSchema => ({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Thing",
    type: "object",
    properties: {
      id: { type: "string", format: "uuid", readOnly: true },
      title: short,
      [FIELD]: {
        type: "string",
        enum: words,
        default: words[0],
        // Every word is a key and every word is listed. From entries, which
        // is the one way `__proto__` is a key of an object written here.
        "x-formation-moves": Object.fromEntries(
          words.map((word, at) => [word, [words[(at + 1) % words.length]]]),
        ),
      },
    },
    required: ["id", FIELD],
  });
  const stated = statedWith(WORDS);
  const TYPESCRIPT = ASKED.slice(0, 3);
  // The files that write the moves out: what refuses a write, what reads the
  // refusal, and what describes it.
  const NAMING = ["handlers.ts", "client.ts", "openapi.ts"];

  it("holds every word as a key of the schema it was written with", () => {
    expect(
      Object.keys(
        (stated["properties"] as Readonly<Record<string, JsonSchema>>)[FIELD]?.[
          "x-formation-moves"
        ] as object,
      ),
    ).toEqual(WORDS);
  });

  it("is TypeScript a compiler reads, whichever framework it is for", async () => {
    const written = await Promise.all(TYPESCRIPT.map((asked) => filesFor(stated, asked)));

    expect(
      written.flatMap((files) =>
        files
          .filter((file) => /\.tsx?$/.test(file.path))
          .flatMap((file) => unreadable(file.path, file.content)),
      ),
    ).toEqual([]);
  });

  // Parsing is not enough. A word that ends the comment it is shown in and
  // opens another before that comment's own end leaves a file that parses,
  // with a call in it that the schema wrote.
  it("is never code: no file calls what a word says", async () => {
    const written = await Promise.all(TYPESCRIPT.map((asked) => filesFor(stated, asked)));
    const identifiers = (node: ts.Node): readonly string[] => [
      ...(ts.isIdentifier(node) ? [node.text] : []),
      ...node.getChildren().flatMap(identifiers),
    ];

    expect(
      written.flatMap((files) =>
        files
          .filter((file) => /\.tsx?$/.test(file.path))
          .filter((file) =>
            identifiers(
              ts.createSourceFile(file.path, file.content, ts.ScriptTarget.ES2022, true),
            ).includes("planted"),
          )
          .map((file) => file.path),
      ),
    ).toEqual([]);
  });

  it("is a string of the code in each file that names the moves, and the same string", async () => {
    const written = await Promise.all(TYPESCRIPT.map((asked) => filesFor(stated, asked)));

    expect(
      written.flatMap((files) =>
        NAMING.flatMap((path) => {
          const file = files.find((one) => one.path === path);
          const strings = new Set(file === undefined ? [] : stringsOf(file));

          return [...WORDS, "not_a_move"]
            .filter((text) => !strings.has(text))
            .map((text) => `${path}: ${JSON.stringify(text)}`);
        }),
      ),
    ).toEqual([]);
  });

  // The browser's side writes the words out a fourth time: the page for one
  // record holds the table, to know which buttons to draw, and the list's
  // page holds the word a new record starts as, which it gives the form. Each
  // is held under both kits, and with the pages reading through a cache,
  // where the page's state is another text.
  it("is a string of the code where a page holds the table, in each kit and with a cache or without", async () => {
    const kits = [EVERYTHING, ASKED[3] ?? EVERYTHING];
    const asked = kits.flatMap((kit) => [
      kit,
      { ...kit, data: { library: "tanstack-query" as const } },
    ]);
    const written = await Promise.all(asked.map((request) => filesFor(stated, request)));
    const identifiers = (node: ts.Node): readonly string[] => [
      ...(ts.isIdentifier(node) ? [node.text] : []),
      ...node.getChildren().flatMap(identifiers),
    ];

    expect(
      written.flatMap((files) =>
        files
          .filter((file) => /\.tsx?$/.test(file.path))
          .flatMap((file) => [
            ...unreadable(file.path, file.content),
            ...(identifiers(
              ts.createSourceFile(file.path, file.content, ts.ScriptTarget.ES2022, true),
            ).includes("planted")
              ? [`${file.path} calls what a word says`]
              : []),
          ]),
      ),
    ).toEqual([]);
    expect(
      written.flatMap((files) =>
        (
          [
            // Every word, the field, and the refusal the page has a sentence for.
            ["useThingDetailsPage.ts", [...WORDS, FIELD]],
            // The word a record starts as, under the field's name.
            ["useThingListPage.ts", [WORDS[0] ?? "", FIELD]],
          ] as const
        ).flatMap(([path, texts]) => {
          const file = files.find((one) => one.path === path);
          const strings = new Set(file === undefined ? [] : stringsOf(file));

          return texts
            .filter((text) => !strings.has(text))
            .map((text) => `${path}: ${JSON.stringify(text)}`);
        }),
      ),
    ).toEqual([]);
  });

  // What ends a line is not written anywhere a word is, in any language: a
  // word that holds one is refused where the schema is read, as a name with a
  // character nobody can see is, and no file is written to ask about.
  it("is refused where a word holds a line break, with nothing written", async () => {
    const outcomes = await Promise.all(
      ["line\nbreak", "line\rbreak", "tab\tbed"].map((word) =>
        made(statedWith(["draft", word]), TYPESCRIPT[0]),
      ),
    );

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["failed", "failed", "failed"]);
    expect(
      outcomes.map((outcome) =>
        outcome.diagnostics
          .filter((entry) => entry.severity === "error")
          .map((entry) => entry.code),
      ),
    ).toEqual(outcomes.map(() => ["schema/hidden-character"]));
  });

  it("is not written in Rust at all, and the run says why", async () => {
    const outcome = await made(stated, { server: RUST });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((entry) => entry.code)).toContain("emit/capability-unsupported");
  });
});
