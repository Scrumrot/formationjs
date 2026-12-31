import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { CharacterClass, Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import {
  CHARACTER_CLASSES,
  LINE_FEED,
  classOf,
  codePointLabel,
  hasErrors,
} from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { fromZodModule } from "@formationjs/ingest-zod";
import type { ProjectConfig } from "@formationjs/project";
import { encodingOf, parseConfig } from "@formationjs/project";
import type { ServerStack, StateLibraryId } from "@formationjs/registry";
import { resourceFromForm } from "@formationjs/resource";
import { afterAll, describe, expect, it } from "vitest";

import { ingestSchema } from "../packages/cli/src/ingest.js";
import type { GenerateRequest } from "../packages/cli/src/pipeline.js";
import { generateForm } from "../packages/cli/src/pipeline.js";
import { generateProject } from "../packages/cli/src/project.js";
import type { ResourceRequest } from "../packages/cli/src/resource.js";
import { generateResource } from "../packages/cli/src/resource.js";
import {
  ALL_POINTS,
  EVERY_POINT,
  EVERY_REFUSED,
  KEPT_CLASSES,
  KNOWN,
  ONE_OF_EACH,
  POINTS,
  SHOWN,
  UNASSIGNED,
  character,
  patternWith,
  proseSchema,
  saidBy,
  saidOf,
  unseenBy,
  valuedBy,
  valuedOf,
  valuesOf,
  wordless,
  wordlessSchema,
} from "./characters.js";
import type { Gen } from "./kit.js";
import { holds, oneOf } from "./kit.js";
import {
  EVERYTHING,
  FORMED,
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
 * No character nobody can see travels from a schema into what is generated.
 *
 * Escaping a quote is one promise, and the laws about generating hold it. This
 * is another. A zero-width space, a mark that turns a line round, a space
 * that is not the space bar's: none of them breaks a string, and each of them
 * makes a file say something other than what a reviewer reads in it. Text
 * written by a tool can carry them without the person who asked for it ever
 * having seen one.
 *
 * So where text is a name, it is refused, whichever way the schema came in.
 * Where it is data (a label, an option, a default) it is kept as it is and
 * written as an escape. And no file that comes out holds one raw.
 */

const directory = mkdtempSync(join(tmpdir(), "formation-laws-characters-"));

// A Zod module is read with the zod of the project it is in, so one made up
// here has to be somewhere zod can be found from: see `zodScratch`.
const zodDirectory = zodScratch("formation-laws-zod-");

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
  withoutZodScratch(zodDirectory);
});

const mark = (point: number): string => character(point);

/**
 * Each place a character was found raw in a file, as a line a failure can
 * be read from.
 *
 * Found by this law's own reckoning of what cannot be seen (`unseenBy`,
 * which asks Unicode's general categories) and not by the generator's. It
 * asked the generator once, and then whatever the generator did not take
 * for such a character the law did not either.
 */
const rawIn = (files: readonly GeneratedFile[]): readonly string[] =>
  files.flatMap((file) =>
    // The line feed and nothing else. No format written here needs a tab or a
    // carriage return: TypeScript, Rust, SQL and JSON are all indented with
    // spaces and broken with line feeds, so either of those in a file came
    // from a schema.
    //
    // But for a tab in SQL, which has no way to write one inside a standard
    // string but as itself, and always did: a default spelled another way
    // would be, to a project written before, a default that changed. And for
    // a tab in a component, where an attribute's quotes hold one exactly and
    // always did: an option with a tab in it is plain text, and plain text is
    // written to the bytes it was written to before any of this.
    unseenBy(file.content, /\.(sql|tsx)$/.test(file.path) ? [LINE_FEED, "\t"] : [LINE_FEED])
      .slice(0, 5)
      .map((found) => `${file.path}: ${codePointLabel(found.codePoint)} at character ${found.at}`),
  );

const errorsOf = (outcome: Outcome<unknown>): readonly Diagnostic[] =>
  outcome.diagnostics.filter((entry) => entry.severity === "error");

// ---- What a character is --------------------------------------------------------

describe("what a character is", () => {
  it("is of the class its general category puts it in, for every code point there is", () => {
    // All of them, and not the ones a design listed: the classes were once
    // held against a list, and were as narrow as the list was short.
    expect(
      CHARACTER_CLASSES.flatMap((name) =>
        ALL_POINTS[name]
          .filter((point) => classOf(mark(point)) !== name)
          .slice(0, 5)
          .map(
            (point) => `${codePointLabel(point)} is ${String(classOf(mark(point)))}, not ${name}`,
          ),
      ),
    ).toEqual([]);
    expect(CHARACTER_CLASSES.map((name) => ALL_POINTS[name].length > 0)).toEqual(
      CHARACTER_CLASSES.map(() => true),
    );
  });

  it("is of the class it is known by, for each one a schema is likely to arrive with", () => {
    expect(
      CHARACTER_CLASSES.flatMap((name) =>
        KNOWN[name]
          .filter((point) => !ALL_POINTS[name].includes(point))
          .map((point) => `${codePointLabel(point)} is not ${name}`),
      ),
    ).toEqual([]);
  });

  it("is nothing, for a code point that is not assigned: a later Unicode may make it a letter", () => {
    // What is not assigned depends on the Unicode the running Node carries.
    // Counted among what cannot be seen, it made one schema two different
    // sets of files under two versions of Node.
    expect(UNASSIGNED.map((point) => classOf(mark(point)))).toEqual(
      UNASSIGNED.map(() => undefined),
    );
    expect(UNASSIGNED.flatMap((point) => unseenBy(`a${mark(point)}b`))).toEqual([]);
  });

  it("is nothing, for what anybody can see and for the space itself", () => {
    const seen = ["a", "Z", "0", " ", "-", "_", '"', "\\", "é", "ß", "名", "я", "ω", "😀", "–"];

    expect(seen.filter((one) => classOf(one) !== undefined)).toEqual([]);
    // And for nothing else at all: what the classes hold between them is
    // every character that is not seen, and no other.
    const classed = new Set(CHARACTER_CLASSES.flatMap((name) => ALL_POINTS[name]));

    expect(
      Array.from({ length: 0x110000 }, (_, point) => point)
        .filter((point) => !classed.has(point) && classOf(mark(point)) !== undefined)
        .slice(0, 5)
        .map(codePointLabel),
    ).toEqual([]);
  });
});

// ---- What is written ------------------------------------------------------------

const RUST: ServerStack = { api: "axum", database: "postgres" };

const STATES: readonly StateLibraryId[] = [
  "zustand",
  "formstand",
  "react-hook-form",
  "tanstack-form",
];

/**
 * Every way a resource is asked for that the other laws ask for it: each API
 * framework with everything beside it, each state library under each UI kit,
 * a table without its page, and Rust with and without a description and a
 * web side.
 *
 * Not every framework under every kit under every state library. The laws
 * about choices hold that those do not meet (a framework changes `routes.ts`
 * and nothing else), so each is tried once and the product is not.
 */
const ASKED: readonly Readonly<{
  label: string;
  union: boolean;
  asked: Partial<ResourceRequest>;
}>[] = [
  ...(["hono", "express", "fastify"] as const).map((api) => ({
    label: `${api}, with everything`,
    union: true,
    asked: { ...EVERYTHING, server: { ...SERVED, api } },
  })),
  ...STATES.flatMap((stateLibrary) =>
    ([{ uiLibrary: "mui", uiMajor: 9 }, { uiLibrary: "shadcn" }] as const).map((ui) => ({
      label: `${stateLibrary} under ${ui.uiLibrary}`,
      union: true,
      asked: {
        ...EVERYTHING,
        form: { stack: { stateLibrary, ...ui } },
        listPage: { stack: ui },
      },
    })),
  ),
  {
    label: "a table without its page",
    union: true,
    asked: { server: SERVED, listTable: { stack: FORMED.stack } },
  },
  { label: "axum", union: false, asked: { server: RUST } },
  { label: "axum, described", union: false, asked: { server: RUST, openapi: true } },
  {
    label: "axum, with a web side",
    union: false,
    asked: {
      ...EVERYTHING,
      server: { ...RUST, client: "fetch" },
      webOutDir: join(directory, "web"),
    },
  },
];

/** Every file a run wrote, the web side's among them. */
const writtenBy = async (
  schema: (union: boolean) => JsonSchema,
  { union, asked }: (typeof ASKED)[number],
): Promise<readonly GeneratedFile[]> => {
  const outcome = await made(schema(union), asked);

  // A fixture that is refused has been held against nothing, so it is a
  // failure of the law and not a case it passes.
  if (outcome.kind === "failed") {
    throw new Error(
      errorsOf(outcome)
        .map((entry) => `${entry.code}: ${entry.message}`)
        .join("\n"),
    );
  }

  return [...outcome.value.files, ...(outcome.value.web?.files ?? [])];
};

const UNMARKED = "a";

/** A schema whose every place for words holds every character of one class. */
const schemaOf =
  (name: CharacterClass) =>
  (union: boolean): JsonSchema =>
    proseSchema(saidOf(name), {
      union,
      // A pattern is a regular expression, and one of these characters in it
      // is still one. A control character is left out of it: U+0000 in a
      // pattern is text no Rust service and no table could be asked to match.
      pattern: name === "control" ? UNMARKED : POINTS[name].map(mark).join(""),
      valued: valuedOf(name),
    });

/** A schema with a few such characters, of any class, in each place. */
const anyProseSchema: Gen<(union: boolean) => JsonSchema> = (seed, size) => (union) =>
  proseSchema(saidBy(seed, size), {
    union,
    valued: valuedBy(seed, size),
    pattern: mark(
      oneOf(EVERY_POINT.filter((point) => point > 0x9f) as [number, ...number[]])(seed, size),
    ),
  });

describe("no file that is generated holds a character nobody can see", () => {
  it.each(KEPT_CLASSES)(
    "for every character of the class %s, in every place a schema has for words and for values",
    async (name) => {
      const written = await Promise.all(
        ASKED.map(async (entry) => ({
          label: entry.label,
          raw: rawIn(await writtenBy(schemaOf(name), entry)),
        })),
      );

      expect(written.filter((entry) => entry.raw.length > 0)).toEqual([]);
    },
  );

  it("for any mixture of them, beside whatever else a language reads as its own", async () => {
    await holds(
      anyProseSchema,
      async (schema) => {
        const written = await Promise.all(
          ASKED.map(async (entry) => ({
            label: entry.label,
            raw: rawIn(await writtenBy(schema, entry)),
          })),
        );

        expect(written.filter((entry) => entry.raw.length > 0)).toEqual([]);
      },
      16,
    );
  });

  it("nor a name that is only pointed at: what a part is filed under, a path, an operation", async () => {
    // Nothing is derived from any of these, so none of them is refused. A
    // part is read into the place that points at it, and what an OpenAPI
    // document says of its routes is not read at all. Held here so that the
    // day something is derived from one, this says it is written raw.
    const filed = `Ad${mark(0x200b)}dress`;
    const part = { type: "object", properties: { street: { type: "string" } } };
    const pointing = (at: string): JsonSchema => ({
      title: "Thing",
      type: "object",
      properties: { title: { type: "string" }, address: { $ref: `${at}/${filed}` } },
    });
    const documents: readonly JsonSchema[] = [
      { ...pointing("#/$defs"), $defs: { [filed]: part } },
      {
        openapi: "3.1.0",
        info: { title: `Thi${mark(0x202e)}ngs`, version: "1", description: `Said${mark(0x200b)}` },
        tags: [{ name: `ta${mark(0x200b)}g` }],
        paths: {
          [`/thi${mark(0x200b)}ngs`]: {
            get: {
              operationId: `list${mark(0x202e)}Things`,
              summary: `Li${mark(0xa0)}st`,
              responses: { 200: { description: `o${mark(0x200b)}k` } },
            },
          },
        },
        components: { schemas: { Thing: pointing("#/components/schemas"), [filed]: part } },
      },
    ];
    const written = await Promise.all(
      documents.flatMap((document) =>
        [EVERYTHING, { server: RUST, openapi: true }].map(async (asked) => {
          const outcome = await made(document, {
            ...asked,
            ...("openapi" in document ? { select: "Thing" } : {}),
          });

          return outcome.kind === "ok" ? rawIn(outcome.value.files) : errorsOf(outcome);
        }),
      ),
    );

    expect(written).toEqual(written.map(() => []));

    // And where one of them is listed for somebody to choose from, it is
    // shown as its number.
    const missing = fromJsonSchema(documents[1], { select: "Nothing" });

    expect(missing.kind).toBe("failed");
    expect(missing.diagnostics.map((entry) => entry.message)).toEqual([
      'No schema named "Nothing". Available: "Thing", "Ad<U+200B>dress". Use a "#/\u2026" pointer to reach anything else.',
    ]);
  });

  // Options in scripts with no ASCII letter, one such character in each:
  // every kept character in one script, and those an identifier may hold
  // (the joiners, the selectors, the fillers) in all six.
  const WORDLESS = wordless(EVERY_POINT.filter((point) => point !== 0));
  const WORDLESS_ASKED = ASKED.filter(({ label }) =>
    ["hono, with everything", "axum, described", "axum, with a web side"].includes(label),
  );

  it("nor in a name made from an option, where the option has no ASCII letter in it", async () => {
    // The hole every law above left. Their values are ASCII words round
    // the characters, and a name made from ASCII words is ASCII whatever
    // stood between them. A Persian option is one word, and Unicode lets an
    // identifier hold the non-joiner it is spelled with: the variant was
    // named with it, raw, beside a string that escaped it.
    const written = await Promise.all(
      WORDLESS_ASKED.map(async (entry) => ({
        label: entry.label,
        raw: rawIn(await writtenBy(() => wordlessSchema(WORDLESS), entry)),
      })),
    );

    expect(WORDLESS_ASKED).toHaveLength(3);
    expect(written.filter((entry) => entry.raw.length > 0)).toEqual([]);
  });

  it("and each such option is still the value it was, in Rust, whether it names a variant or is held as text", async () => {
    const files = await writtenBy(() => wordlessSchema(WORDLESS), {
      label: "",
      union: false,
      asked: { server: RUST },
    });
    const model = files.find((file) => file.path === "model.rs")?.content ?? "";
    const strings = new Set(rustStrings(model));
    const declared = (name: string): boolean =>
      model.includes(`pub enum Thing${name.charAt(0).toUpperCase()}${name.slice(1)} {`);

    expect(
      WORDLESS.flatMap((field) => field.options).filter((option) => !strings.has(option)),
    ).toEqual([]);
    // And not held against nothing: a list whose options are three words
    // names three variants by their letters, and one with the character
    // alone names none and is held as text.
    expect(
      WORDLESS.filter((field) => field.named !== declared(field.name)).map((field) => field.name),
    ).toEqual([]);
    expect(WORDLESS.filter((field) => field.named).length).toBeGreaterThan(300);
  });

  it("but a code point that is not assigned is written as it stands in a value, by every Node alike", async () => {
    const texts = UNASSIGNED.map(mark);
    const schema = thing(
      Object.fromEntries(
        texts.map((one, at) => [
          `name${at}`,
          { type: "string", title: `T${one}`, enum: [`o${one}`, "p"] },
        ]),
      ),
    );
    const written = await Promise.all(
      [EVERYTHING, { server: RUST }].map(async (asked) => {
        const outcome = await made(schema, asked);
        const contents = outcome.kind === "ok" ? outcome.value.files.map((one) => one.content) : [];

        return {
          said: outcome.diagnostics
            .filter((entry) => entry.severity !== "info")
            .map((entry) => entry.code)
            .filter((code) => code.startsWith("schema/")),
          // As itself, in what is written.
          raw: texts.map((one) => contents.some((content) => content.includes(`o${one}`))),
          // And nowhere as an escape, which is what another Node would
          // then have written differently.
          escaped: contents.filter((content) => /u\{?0*(?:378|20c1)\b/i.test(content)).length,
        };
      }),
    );

    expect(written).toEqual(
      written.map(() => ({ said: [], raw: texts.map(() => true), escaped: 0 })),
    );
  });

  it("and in a name it is refused by a Node that has no character for it, so that no two Nodes write one schema two ways", async () => {
    // What is written from a name depends on what its characters are (a
    // column's name is split where a small letter meets a capital), and a
    // code point one Node does not know is a letter to the next. So one
    // refuses and says why, where the other writes: never both writing,
    // and differently. Which of the two this Node is, for each code point,
    // is asked of it here and not assumed: the riyal sign is not assigned
    // in Unicode 16 and is in 17, and both run this.
    const known = UNASSIGNED.map((point) => !/\p{Cn}/u.test(mark(point)));
    const outcomes = await Promise.all(
      UNASSIGNED.flatMap((point) =>
        [EVERYTHING, { server: RUST }].map((asked) =>
          made(thing({ [`na${mark(point)}me`]: { type: "string" } }), asked),
        ),
      ),
    );
    const read = outcomes.map((outcome) => ({
      kind: outcome.kind,
      said: outcome.diagnostics
        .filter((entry) => entry.code.startsWith("schema/"))
        .map(
          (entry) =>
            `${entry.code}: ${/has no character for: U\+[0-9A-F]+/.exec(entry.message)?.[0] ?? ""}`,
        ),
    }));

    expect(read).toEqual(
      UNASSIGNED.flatMap((point, at) =>
        [0, 1].map(() =>
          known[at] === true
            ? { kind: "ok", said: [] }
            : {
                kind: "failed",
                said: [`schema/hidden-character: has no character for: ${codePointLabel(point)}`],
              },
        ),
      ),
    );
    // One no Unicode has assigned is refused by this Node, whichever it is.
    expect(known[0]).toBe(false);
  });

  it("and says once that the schema holds them, as a warning", async () => {
    const outcome = await made(schemaOf("bidi")(true));

    expect(outcome.kind).toBe("ok");
    expect(
      outcome.diagnostics
        .filter((entry) => entry.code === "schema/text-escaped")
        .map((entry) => entry.severity),
    ).toEqual(["warning"]);
  });

  it("nor does a form generated alone, under any state library and UI kit", async () => {
    const schemaPath = join(directory, "form-alone.json");

    writeFileSync(schemaPath, JSON.stringify(schemaOf("invisible")(true)));

    const forms = await Promise.all(
      STATES.flatMap((stateLibrary) =>
        ([{ uiLibrary: "mui", uiMajor: 9 }, { uiLibrary: "shadcn" }] as const).map(async (ui) => {
          const request: GenerateRequest = {
            schemaPath,
            stack: {
              framework: "react",
              schemaLibrary: "json-schema",
              syntax: "ts",
              // With its tests, which say the schema's words too.
              testRunners: ["vitest"],
              stateLibrary,
              ...ui,
            },
            outDir: directory,
          };
          const outcome = await generateForm(request);

          return outcome.kind === "ok" ? rawIn(outcome.value.files) : errorsOf(outcome);
        }),
      ),
    );

    expect(forms.flat()).toEqual([]);
  });
});

// ---- A project ------------------------------------------------------------------

const project = (
  server: ProjectConfig["server"],
  web: ProjectConfig["web"] | undefined,
): ProjectConfig => ({
  server,
  ...(web === undefined ? {} : { web }),
  resources: [
    { schema: "schemas/thing.json", access: { read: "signed-in", write: ["maintainer"] } },
  ],
});

const PROJECTS: readonly Readonly<{ label: string; union: boolean; config: ProjectConfig }>[] = [
  {
    label: "a TypeScript service and its pages",
    union: true,
    config: project(
      {
        api: "hono",
        db: "postgres",
        client: "fetch",
        auth: "oidc",
        out: "src/resources",
        app: "src/app.ts",
        migrations: "migrations",
        openapi: "/openapi.json",
      },
      { ui: "mui", state: "zustand", list: "page", app: "src/web/pages.tsx" },
    ),
  },
  {
    label: "a Rust service",
    union: false,
    config: project(
      {
        api: "axum",
        db: "postgres",
        auth: "oidc",
        out: "src/resources",
        app: "src/app.rs",
        migrations: "migrations",
        openapi: "/openapi.json",
      },
      undefined,
    ),
  },
];

describe("nor does what a project adds round its resources", () => {
  it.each(PROJECTS)(
    "$label: the module that mounts them, the migration and the description",
    async ({ label, union, config }) => {
      const written = await Promise.all(
        KEPT_CLASSES.map(async (name) => {
          const root = mkdtempSync(join(directory, "project-"));

          mkdirSync(join(root, "schemas"));
          writeFileSync(join(root, "schemas/thing.json"), JSON.stringify(schemaOf(name)(union)));

          const outcome = await generateProject(config, root);

          if (outcome.kind === "failed") {
            throw new Error(
              `${label}: ${errorsOf(outcome)
                .map((entry) => `${entry.code}: ${entry.message}`)
                .join("\n")}`,
            );
          }

          return { name, files: outcome.value.files.length, raw: rawIn(outcome.value.files) };
        }),
      );

      expect(written.filter((entry) => entry.raw.length > 0 || entry.files === 0)).toEqual([]);
    },
  );
});

// ---- What it still says ---------------------------------------------------------

/** Every string inside a JSON value. */
const stringsIn = (value: unknown): readonly string[] =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? (value as readonly unknown[]).flatMap(stringsIn)
      : typeof value === "object" && value !== null
        ? Object.entries(value).flatMap(([key, held]) => [key, ...stringsIn(held)])
        : [];

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * Every string a Rust file holds inside JSON text it keeps as a raw string
 * (`r#"..."#`), which is how a described resource keeps its description.
 * Read as JSON, which is what the service reads it as. Rust itself is not
 * run here; a raw string has no escapes of its own to get wrong.
 */
const rustJsonStrings = (content: string): readonly string[] =>
  [...content.matchAll(/r(#+)"([^]*?)"\1/g)].flatMap((match) => stringsIn(parsed(match[2] ?? "")));

describe("what is shown is still exactly what the schema said", () => {
  it.each(KEPT_CLASSES)(
    "in TypeScript, for the class %s: every label, description and value is a string of the generated code, whole",
    async (name) => {
      const said = saidOf(name);
      const valued = valuedOf(name);
      const schema = schemaOf(name);
      const kept = await Promise.all(
        ASKED.filter((entry) => entry.asked.form !== undefined && entry.union).map(
          async (entry) => {
            const files = (await writtenBy(schema, entry)).filter((file) =>
              /\.tsx?$/.test(file.path),
            );
            const strings = new Set(files.flatMap(stringsOf));

            return {
              label: entry.label,
              unreadable: files.flatMap((file) => unreadable(file.path, file.content)),
              lost: [...SHOWN.map(said), ...valuesOf(valued)].filter((text) => !strings.has(text)),
            };
          },
        ),
      );

      expect(kept.filter((entry) => entry.unreadable.length > 0 || entry.lost.length > 0)).toEqual(
        [],
      );
    },
  );

  it("a pattern is the pattern it was, in TypeScript and in Rust", async () => {
    const held = POINTS.invisible.map(mark).join("");
    const pattern = patternWith(held);
    const schema = schemaOf("invisible");
    const [typescript, rust] = await Promise.all([
      writtenBy(schema, { label: "", union: true, asked: EVERYTHING }),
      writtenBy(schema, { label: "", union: false, asked: { server: RUST } }),
    ]);

    expect(
      typescript
        .filter((file) => file.path === "schema.ts")
        .flatMap(stringsOf)
        .filter((text) => text === pattern),
    ).toEqual([pattern]);
    expect(rust.flatMap((file) => rustStrings(file.content))).toContain(pattern);
  });

  it("the description a Rust service publishes says what the schema said of itself", async () => {
    const outcomes = await Promise.all(
      KEPT_CLASSES.map(async (name) => {
        const files = await writtenBy(schemaOf(name), {
          label: "",
          union: false,
          asked: { server: RUST, openapi: true },
        });

        return {
          name,
          lost: [saidOf(name)("root")].filter(
            (text) => !files.flatMap((file) => rustJsonStrings(file.content)).includes(text),
          ),
        };
      }),
    );

    expect(outcomes.filter((entry) => entry.lost.length > 0)).toEqual([]);
  });

  it.each(KEPT_CLASSES)(
    "the JSON a project keeps says what its SQL says, for the class %s, in escapes of JSON's own",
    async (name) => {
      // The record of each table as it was last migrated: SQL, inside JSON.
      // That it parses is the least of it. What it holds has to be the SQL
      // the migration beside it runs, letter for letter, since the next
      // migration is planned by comparing the two; and neither the file nor
      // any text in it may hold what cannot be seen.
      const root = mkdtempSync(join(directory, "project-"));
      const [first] = PROJECTS;

      mkdirSync(join(root, "schemas"));
      writeFileSync(join(root, "schemas/thing.json"), JSON.stringify(schemaOf(name)(true)));

      const outcome = first === undefined ? undefined : await generateProject(first.config, root);
      const files = outcome?.kind === "ok" ? outcome.value.files : [];
      const json = files.filter((entry) => entry.path.endsWith(".json"));
      const sql = files
        .filter((entry) => entry.path.endsWith(".sql"))
        .map((entry) => entry.content)
        .join("\n");
      const strings = json.flatMap((entry) => stringsIn(parsed(entry.content)));
      const defaults = strings.filter((text) => text.includes("notes.default"));

      expect(json.map((entry) => entry.path)).toEqual(["migrations/snapshot.json"]);
      expect(json.filter((entry) => parsed(entry.content) === undefined)).toEqual([]);
      expect(strings.flatMap((text) => unseenBy(text, [LINE_FEED, "\t"]))).toEqual([]);
      // An escape in the file is JSON's: a backslash, a "u" and four digits,
      // or a backslash before a backslash or a quote. Never TypeScript's
      // braces, which a JSON parser refuses.
      expect(
        json
          // Each escape whole and in turn, so that the second backslash of
          // a pair is never read as the start of another.
          .flatMap((entry) => entry.content.match(/\\(?:u[0-9a-fA-F]{0,4}|[^])/g) ?? [])
          .filter((escape) => !/^\\(?:["\\nrt]|u[0-9a-f]{4})$/.test(escape)),
      ).toEqual([]);
      // And the SQL it records is the SQL that is run.
      expect(defaults).toHaveLength(1);
      expect(defaults.filter((text) => !sql.includes(`default ${text}`))).toEqual([]);
      expect(
        strings
          .filter((text) => text.includes("mood.calm") || text.includes("rank.high"))
          .filter((text) => !sql.includes(text)),
      ).toEqual([]);
    },
  );

  it("nor is the path of a Zod module written raw, where the schema is used from where it is", async () => {
    // A module is not copied: what is generated imports it, by a path, and
    // a file's name is somebody else's text too.
    const schemaPath = join(zodDirectory, `sch${mark(0x200b)}ema${mark(0x202e)}.ts`);

    writeFileSync(
      schemaPath,
      'import { z } from "zod";\n\nexport const thing = z.object({ title: z.string() });\n',
    );

    const resource = await generateResource({
      schemaPath,
      schemaLibrary: "zod",
      server: SERVED,
      outDir: join(zodDirectory, "out"),
      ...EVERYTHING,
    });
    const form = await generateForm({
      schemaPath,
      stack: {
        framework: "react",
        schemaLibrary: "zod",
        syntax: "ts",
        testRunners: ["vitest"],
        stateLibrary: "zustand",
        uiLibrary: "mui",
        uiMajor: 9,
      },
      outDir: join(zodDirectory, "out"),
    });
    const written = [resource, form].map((outcome) =>
      outcome.kind === "ok"
        ? { files: outcome.value.files.length > 0, raw: rawIn(outcome.value.files) }
        : { files: false, raw: errorsOf(outcome).map((entry) => entry.message) },
    );
    const imports = [resource, form].flatMap((outcome) =>
      outcome.kind === "ok"
        ? outcome.value.files
            .filter((entry) => entry.path === "schema.ts")
            .flatMap(stringsOf)
            .filter((text) => text.includes(`sch${mark(0x200b)}ema`))
        : [],
    );

    expect(written).toEqual([
      { files: true, raw: [] },
      { files: true, raw: [] },
    ]);
    // Escaped and still the path: the module each one imports is the file.
    expect(imports).toHaveLength(2);
  });
});

// ---- What is refused ------------------------------------------------------------

/**
 * A place in a schema where text is a name, or a value that is compared, and
 * a schema with a given text in that place. Each is a kind of place, and the
 * refusal is held for each kind under each way a schema is read.
 */
type Place = Readonly<{ place: string; schema: (text: string) => JsonSchema }>;

const thing = (properties: JsonSchema, extra: JsonSchema = {}): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Thing",
  type: "object",
  properties: { title: { type: "string" }, ...properties },
  ...extra,
});

/** The one place that is a name only where nothing else names the schema. */
const TITLE = "the schema's title";

/**
 * The one place that points from the top of the document it is in, and so
 * points at nothing once that document is filed inside another.
 */
const POINTED_AT = "a keyword of a schema that is pointed at";

/**
 * A keyword spelled with the character a text hides: `max`, the character,
 * `Length`. A key is only asked about where it would be a keyword without
 * the character, so a place for a keyword has to hold one.
 */
const keyworded = (text: string): string => text.replace(/^na/, "max").replace(/me$/, "Length");

const CARD = { type: "object", properties: { type: { const: "card" } } };
const BANK = { type: "object", properties: { type: { const: "bank" } } };

/** Where text is a name: typed by people, and refused when it hides a character. */
const NAME_PLACES: readonly Place[] = [
  { place: "a property's name", schema: (text) => thing({ [text]: { type: "string" } }) },
  {
    place: "the name of a property of a nested object",
    schema: (text) =>
      thing({ address: { type: "object", properties: { [text]: { type: "string" } } } }),
  },
  {
    place: "the name of a property of a list's items",
    schema: (text) =>
      thing({
        lines: {
          type: "array",
          items: { type: "object", properties: { [text]: { type: "string" } } },
        },
      }),
  },
  {
    place: "the name of a property of one shape of a union",
    schema: (text) =>
      thing({
        pay: {
          oneOf: [
            { type: "object", properties: { type: { const: "card" }, [text]: { type: "string" } } },
            BANK,
          ],
        },
      }),
  },
  // The names a document is written in, which never reach a field: each of
  // these was once read as nothing, without a word. An entry of `required`
  // that matches no property made the field it meant optional and nullable,
  // and a keyword that is not found is a rule that is not kept.
  {
    place: "a name in a list of what is required",
    schema: (text) =>
      thing({ [text.replace(/[^a-z]/g, "")]: { type: "string" } }, { required: [text] }),
  },
  {
    place: "a name in what a nested object requires",
    schema: (text) =>
      thing({
        address: { type: "object", properties: { street: { type: "string" } }, required: [text] },
      }),
  },
  {
    place: "a keyword of a property",
    schema: (text) => thing({ code: { type: "string", [keyworded(text)]: 5 } }),
  },
  { place: "a keyword of the schema", schema: (text) => thing({}, { [keyworded(text)]: 5 }) },
  {
    place: "a keyword of a list's items",
    schema: (text) =>
      thing({ tags: { type: "array", items: { type: "string", [keyworded(text)]: 5 } } }),
  },
  {
    place: POINTED_AT,
    schema: (text) =>
      thing(
        { address: { $ref: "#/$defs/Address" } },
        { $defs: { Address: { type: "object", properties: {}, [keyworded(text)]: 1 } } },
      ),
  },
  {
    place: "the property a union is told apart by, where the document names it",
    schema: (text) =>
      thing({ pay: { oneOf: [CARD, BANK], discriminator: { propertyName: text } } }),
  },
  { place: TITLE, schema: (text) => thing({}, { title: text }) },
];

/** Where text is a value: data, which is kept, and written as an escape. */
const VALUE_PLACES: readonly Place[] = [
  {
    place: "an enum's value",
    schema: (text) => thing({ status: { type: "string", enum: ["open", text] } }),
  },
  {
    place: "the value of a list's enum",
    schema: (text) =>
      thing({ tags: { type: "array", items: { type: "string", enum: ["open", text] } } }),
  },
  { place: "a const", schema: (text) => thing({ status: { const: text } }) },
  {
    place: "a const among titled ones",
    schema: (text) =>
      thing({
        status: {
          oneOf: [
            { const: "a", title: "A" },
            { const: text, title: "B" },
          ],
        },
      }),
  },
  {
    place: "the value a union is told apart by",
    schema: (text) =>
      thing({
        pay: { oneOf: [CARD, { type: "object", properties: { type: { const: text } } }] },
      }),
  },
  {
    place: "a default",
    schema: (text) => thing({ status: { type: "string", default: text } }),
  },
  {
    place: "text inside a default",
    schema: (text) =>
      thing({
        address: {
          type: "object",
          properties: { street: { type: "string" } },
          default: { street: text },
        },
      }),
  },
  {
    place: "an example of a property",
    schema: (text) => thing({ status: { type: "string", examples: ["open", text] } }),
  },
  {
    place: "an example of the schema",
    schema: (text) => thing({}, { examples: [{ title: text }] }),
  },
  // Words, which are data as much as a value is.
  { place: "a label", schema: (text) => thing({ status: { type: "string", title: text } }) },
  {
    place: "a description",
    schema: (text) => thing({ status: { type: "string", description: text } }),
  },
];

/** Text with one character in it that cannot be seen. */
const hiding = (point: number): string => `na${mark(point)}me`;

/** What a refusal has to say: one error, of the one code, that names the character. */
const refusedFor = (outcome: Outcome<unknown>, point: number): readonly string[] => {
  const errors = errorsOf(outcome);
  const [only] = errors;

  return [
    ...(outcome.kind === "failed" ? [] : ["was read"]),
    ...(errors.length === 1
      ? []
      : [`${errors.length} errors: ${errors.map((entry) => entry.code).join(", ")}`]),
    ...(only === undefined || only.code === "schema/hidden-character" ? [] : [only.code]),
    ...(only === undefined || only.message.includes(codePointLabel(point))
      ? []
      : [`does not name ${codePointLabel(point)}`]),
    // The message is where a person finds out, so it must not itself hold
    // what it is about.
    ...(only === undefined || unseenBy(only.message).length === 0 ? [] : ["holds it raw"]),
  ];
};

const asOpenApi = (schema: JsonSchema): JsonSchema => ({
  openapi: "3.1.0",
  info: { title: "Things", version: "1" },
  paths: {},
  components: { schemas: { Thing: schema } },
});

type ZodPlace = Readonly<{ place: string; module: (text: string) => string }>;

/**
 * A JSON Schema document as the Zod module that says the same, for the
 * places a Zod schema has. Written as source, the text inside a string
 * literal as JSON spells it: a module somebody pasted into is what is being
 * stood in for, and that holds the character itself.
 */
const ZOD_NAME_PLACES: readonly ZodPlace[] = [
  {
    place: "a property's name",
    module: (text) => `z.object({ title: z.string(), ${JSON.stringify(text)}: z.string() })`,
  },
  {
    place: "the name of a property of a nested object",
    module: (text) => `z.object({ address: z.object({ ${JSON.stringify(text)}: z.string() }) })`,
  },
];

const ZOD_VALUE_PLACES: readonly ZodPlace[] = [
  {
    place: "an enum's value",
    module: (text) => `z.object({ status: z.enum(["open", ${JSON.stringify(text)}]) })`,
  },
  {
    place: "a literal",
    module: (text) => `z.object({ status: z.literal(${JSON.stringify(text)}) })`,
  },
  {
    place: "the value a union is told apart by",
    module: (text) =>
      `z.object({ pay: z.discriminatedUnion("type", [z.object({ type: z.literal("card") }), z.object({ type: z.literal(${JSON.stringify(text)}) })]) })`,
  },
  {
    place: "a default",
    module: (text) => `z.object({ status: z.string().default(${JSON.stringify(text)}) })`,
  },
  {
    place: "an example",
    module: (text) =>
      `z.object({ status: z.string().meta({ examples: [${JSON.stringify(text)}] }) })`,
  },
];

const zodModule = (name: string, schema: string): string => {
  const path = join(zodDirectory, `${name}.ts`);

  writeFileSync(path, `import { z } from "zod";\n\nexport const thing = ${schema};\n`);

  return path;
};

/** What keeping has to look like: read, with no error, and the one warning that names the character. */
const keptFor = (outcome: Outcome<unknown>, point: number): readonly string[] => {
  const warnings = outcome.diagnostics.filter((entry) => entry.code === "schema/text-escaped");

  return [
    ...(outcome.kind === "ok" ? [] : errorsOf(outcome).map((entry) => `refused: ${entry.code}`)),
    ...(warnings.length === 1 ? [] : [`${warnings.length} warnings`]),
    ...warnings
      .filter(
        (entry) =>
          entry.severity !== "warning" ||
          !entry.message.includes(codePointLabel(point)) ||
          unseenBy(entry.message).length > 0,
      )
      .map(() => `the warning does not name ${codePointLabel(point)}, or holds it raw`),
  ];
};

/** What every place of a document is tried under: the document itself, and filed in an OpenAPI one. */
const DOCUMENTS: readonly Readonly<{ as: string; of: (schema: JsonSchema) => JsonSchema }>[] = [
  { as: "JSON Schema", of: (schema) => schema },
  { as: "OpenAPI", of: asOpenApi },
];

describe("a name is refused when it hides a character, however the schema is read", () => {
  it("in a document: in each kind of place a name has, for every such character", () => {
    expect(
      DOCUMENTS.flatMap(({ as, of }) =>
        // All but the title, in an OpenAPI document. A schema there is named
        // by what it is filed under, which is the place tried below; its
        // title names nothing and is written nowhere.
        //
        // Nor the schema that is pointed at, whose pointer starts from the
        // top of a document this one is no longer the top of: the next law
        // asks it the way an OpenAPI document points.
        NAME_PLACES.filter(
          ({ place }) => as !== "OpenAPI" || (place !== TITLE && place !== POINTED_AT),
        ).flatMap(({ place, schema }) =>
          EVERY_REFUSED.flatMap((point) =>
            refusedFor(fromJsonSchema(of(schema(hiding(point)))), point).map(
              (problem) => `${as}, ${place}, ${codePointLabel(point)}: ${problem}`,
            ),
          ),
        ),
      ),
    ).toEqual([]);
  });

  it("in the name an OpenAPI document files a schema under, and in a keyword of another it files", () => {
    expect(
      EVERY_REFUSED.flatMap((point) =>
        [
          {
            openapi: "3.1.0",
            components: { schemas: { [hiding(point)]: thing({}, { title: undefined }) } },
          },
          {
            openapi: "3.1.0",
            components: {
              schemas: {
                Thing: thing({ address: { $ref: "#/components/schemas/Address" } }),
                Address: { type: "object", properties: {}, [keyworded(hiding(point))]: 1 },
              },
            },
          },
        ].flatMap((document, at) =>
          refusedFor(fromJsonSchema(document, at === 0 ? {} : { select: "Thing" }), point).map(
            (problem) => `${at}, ${codePointLabel(point)}: ${problem}`,
          ),
        ),
      ),
    ).toEqual([]);
  });

  it("in a Zod module: in each kind of place, for a character of each class", async () => {
    const problems = await Promise.all(
      ZOD_NAME_PLACES.flatMap(({ place, module }, at) =>
        CHARACTER_CLASSES.map(async (name) => {
          const point = ONE_OF_EACH[name];
          const outcome = await fromZodModule(
            zodModule(`name-${at}-${name}`, module(hiding(point))),
          );

          return refusedFor(outcome, point).map(
            (problem) => `${place}, ${codePointLabel(point)}: ${problem}`,
          );
        }),
      ),
    );

    expect(problems.flat()).toEqual([]);
  });

  it("in a name given for the schema, and in a plural given for it", () => {
    const read = fromJsonSchema(thing({}));

    expect(
      EVERY_REFUSED.flatMap((point) => [
        ...refusedFor(fromJsonSchema(thing({}), { name: hiding(point) }), point),
        ...(read.kind === "ok"
          ? refusedFor(resourceFromForm(read.value, { plural: hiding(point) }), point)
          : ["could not be read"]),
      ]),
    ).toEqual([]);
  });

  it("where it begins with a mark that is drawn on whatever stands before it", () => {
    const marked = `${mark(0x301)}name`;
    const refused = [
      fromJsonSchema(thing({ [marked]: { type: "string" } })),
      fromJsonSchema(thing({}), { name: marked }),
      fromJsonSchema(thing({}, { required: [marked] })),
    ];

    expect(
      refused.map((outcome) =>
        errorsOf(outcome).map(
          (entry) =>
            `${entry.code}: ${entry.message.includes("begins with a combining mark, U+0301")}`,
        ),
      ),
    ).toEqual(refused.map(() => ["schema/hidden-character: true"]));
  });

  it("and what is required stays required: a name that hides a character is not read as no name", () => {
    // The hole this closes. The entry matched no property, so the field it
    // was written for was generated optional and nullable, in silence.
    const email = `email${mark(0x200b)}`;
    const read = fromJsonSchema(
      thing({ email: { type: "string", format: "email" } }, { required: [email] }),
    );

    expect(read.kind).toBe("failed");
    expect(errorsOf(read).map((entry) => entry.message.slice(0, 62))).toEqual([
      'The name "email<U+200B>" in "required" of the schema holds a c',
    ]);
  });

  it("and is said once where the entry is a property's own name: of the property, which is what to rename", async () => {
    // A schema that came from Zod has a list of what is required that
    // nobody wrote, so the second refusal was about nothing its author
    // could find.
    const email = `email${mark(0x200b)}`;
    const outcomes = await readings(
      thing({ [email]: { type: "string" } }, { required: [email] }),
      `z.object({ title: z.string().optional(), ${JSON.stringify(email)}: z.string() })`,
      "required-own",
    );

    expect(
      outcomes.map((outcome) => errorsOf(outcome).map((entry) => entry.message.slice(0, 34))),
    ).toEqual(outcomes.map(() => ['The property name "email<U+200B>" ']));
  });

  it("but a key that is no keyword is the document's own, in any language and whatever it holds", () => {
    // An extension keyword in French with a no-break space refused a whole
    // schema once. Asked for every such character, in a key with the word
    // "name" and in one in Persian, on the schema and on a property.
    const persian = [0x645, 0x6cc, 0x200c, 0x62e, 0x648, 0x627, 0x647, 0x645].map(mark).join("");

    expect(
      DOCUMENTS.flatMap(({ as, of }) =>
        EVERY_REFUSED.flatMap((point) =>
          errorsOf(
            fromJsonSchema(
              of(
                thing(
                  {
                    code: {
                      type: "string",
                      [`x-${hiding(point)}`]: 1,
                      [hiding(point)]: 1,
                      [`x-${persian}${mark(point)}`]: 1,
                    },
                  },
                  { [`x-libell${mark(0xe9)}${mark(point)}court`]: "Code" },
                ),
              ),
            ),
          ).map((entry) => `${as}, ${codePointLabel(point)}: ${entry.message.slice(0, 60)}`),
        ),
      ),
    ).toEqual([]);
  });

  it("and a key of what a union's values are mapped to is a value: kept, and told of beside one it is drawn like", () => {
    const mapped = (...keys: readonly string[]): JsonSchema =>
      thing({
        pay: {
          oneOf: [CARD, BANK],
          discriminator: {
            propertyName: "type",
            mapping: Object.fromEntries(keys.map((key) => [key, "#/$defs/Card"])),
          },
        },
      });

    expect(
      EVERY_POINT.flatMap((point) =>
        errorsOf(fromJsonSchema(mapped(hiding(point), "bank"))).map(
          (entry) => `${codePointLabel(point)}: ${entry.code}`,
        ),
      ),
    ).toEqual([]);
    // Told of, and read: in a document, and in the same one as OpenAPI
    // files it. (A Zod module has no mapping to write.)
    const alike = [mapped("card", `card${mark(0x200b)}`), mapped("card", `card${mark(0xa0)}`)];
    const outcomes = alike.flatMap((document) => [
      fromJsonSchema(document),
      fromJsonSchema(asOpenApi(document)),
    ]);

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(
      outcomes.map((outcome) =>
        outcome.diagnostics
          .filter((entry) => entry.code.startsWith("schema/look-alike"))
          .map((entry) => `${entry.severity}:${entry.code}:${(entry.path ?? []).join(".")}`),
      ),
    ).toEqual(outcomes.map(() => ["warning:schema/look-alike-values:pay"]));
    // And two keys of plain text are the document's own business.
    expect(fromJsonSchema(mapped("card", "card ")).diagnostics).toEqual([]);
  });

  it("and then nothing is written, in any language", async () => {
    const outcomes = await Promise.all(
      NAME_PLACES.flatMap(({ place, schema }) =>
        CHARACTER_CLASSES.flatMap((name) =>
          [EVERYTHING, { server: RUST }].map(async (asked) => ({
            place,
            name,
            outcome: await made(schema(hiding(ONE_OF_EACH[name])), asked),
          })),
        ),
      ),
    );

    expect(
      outcomes
        .filter(({ outcome }) => outcome.kind !== "failed" || !hasErrors(outcome.diagnostics))
        .map(({ place, name }) => `${place}, ${name}`),
    ).toEqual([]);
  });
});

describe("a value is kept when it holds such a character, however the schema is read", () => {
  it("in a document: in each kind of place a value has, for every such character, and the run says so once", () => {
    expect(
      DOCUMENTS.flatMap(({ as, of }) =>
        VALUE_PLACES.flatMap(({ place, schema }) =>
          EVERY_POINT.flatMap((point) =>
            keptFor(fromJsonSchema(of(schema(hiding(point)))), point).map(
              (problem) => `${as}, ${place}, ${codePointLabel(point)}: ${problem}`,
            ),
          ),
        ),
      ),
    ).toEqual([]);
  });

  it("in a Zod module: in each kind of place, for a character of each class", async () => {
    const problems = await Promise.all(
      ZOD_VALUE_PLACES.flatMap(({ place, module }, at) =>
        KEPT_CLASSES.map(async (name) => {
          const point = ONE_OF_EACH[name];
          const outcome = await fromZodModule(
            zodModule(`value-${at}-${name}`, module(hiding(point))),
          );

          return keptFor(outcome, point).map(
            (problem) => `${place}, ${codePointLabel(point)}: ${problem}`,
          );
        }),
      ),
    );

    expect(problems.flat()).toEqual([]);
  });

  it("but for half of a surrogate pair, which is refused wherever it is: nothing written can hold it", async () => {
    const inDocuments = DOCUMENTS.flatMap(({ as, of }) =>
      VALUE_PLACES.flatMap(({ place, schema }) =>
        POINTS.surrogate.flatMap((point) =>
          refusedFor(fromJsonSchema(of(schema(hiding(point)))), point).map(
            (problem) => `${as}, ${place}, ${codePointLabel(point)}: ${problem}`,
          ),
        ),
      ),
    );
    const inModules = await Promise.all(
      ZOD_VALUE_PLACES.map(async ({ place, module }, at) =>
        refusedFor(
          await fromZodModule(zodModule(`half-${at}`, module(hiding(0xd800)))),
          0xd800,
        ).map((problem) => `Zod, ${place}: ${problem}`),
      ),
    );

    expect([...inDocuments, ...inModules.flat()]).toEqual([]);
  });

  it("a line break and a tab are any text's to hold, and nothing is said of them", () => {
    const outcome = fromJsonSchema(
      thing({
        notes: { type: "string", default: "one\n\ttwo", examples: ["three\nfour"] },
        status: { type: "string", enum: ["a\tb", "c\nd"] },
      }),
    );

    expect(outcome.diagnostics.filter((entry) => entry.code.startsWith("schema/text"))).toEqual([]);
    expect(errorsOf(outcome)).toEqual([]);
  });
});

describe("how much a run says is bounded, whatever a document holds", () => {
  it("one name of ten thousand characters is one message a person can read", () => {
    const read = fromJsonSchema(thing({ [mark(0x200b).repeat(10_000)]: { type: "string" } }));

    expect(errorsOf(read)).toHaveLength(1);
    expect(errorsOf(read)[0]?.message.length).toBeLessThan(1500);
  });

  it("ten thousand such names, keywords or required entries are twenty refusals and a count", () => {
    const names = Array.from({ length: 10_000 }, (_, index) => `n${index}${mark(0x200b)}`);
    // A keyword has to be one, so there are fewer ways to spell ten
    // thousand of them: each of a few, with each such character at each
    // place inside it.
    const keywords = ["minLength", "maxLength", "pattern", "format", "multipleOf", "uniqueItems"]
      .flatMap((keyword) =>
        EVERY_REFUSED.flatMap((point) =>
          Array.from(
            { length: keyword.length - 1 },
            (_, at) => `${keyword.slice(0, at + 1)}${mark(point)}${keyword.slice(at + 1)}`,
          ),
        ),
      )
      .slice(0, 10_000);
    const documents: readonly JsonSchema[] = [
      thing(Object.fromEntries(names.map((name) => [name, { type: "string" }]))),
      thing({}, Object.fromEntries(keywords.map((keyword) => [keyword, 1]))),
      thing({}, { required: names }),
    ];
    const said = documents.map((document) => errorsOf(fromJsonSchema(document)));

    expect(keywords).toHaveLength(10_000);
    expect(said.map((errors) => errors.length)).toEqual([21, 21, 21]);
    expect(said.map((errors) => errors[20]?.message.slice(0, 68))).toEqual(
      said.map(() => "9980 more like the 20 above (schema/hidden-character) are not listed"),
    );
    expect(said.map((errors) => JSON.stringify(errors).length < 20_000)).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe("and what a run takes is bounded too", () => {
  // One letter and two hundred thousand combining marks: 400 KB, which
  // anything that can send a schema can send.
  const marks = `${mark(0x301)}${mark(0x323)}`.repeat(100_000);

  it.each([
    ["a Latin letter", "a"],
    ["a Cyrillic one", mark(0x430)],
  ])(
    "a text of 400 KB is read and generated from in seconds, as a value and as a name: %s and marks",
    async (_, letter) => {
      // Twelve seconds as an option and twenty-five as a name, to put it
      // into a normal form for comparing; and for Rust, where the marks are
      // letters enough to be part of a name, half a minute and a whole one.
      const long = `${letter}${marks}`;
      const started = performance.now();
      const outcomes = await Promise.all(
        [
          thing({ status: { type: "string", enum: [long, "x"] } }),
          thing({ [long]: { type: "string" } }),
        ].flatMap((schema) => [made(schema, EVERYTHING), made(schema, { server: RUST })]),
      );
      const took = performance.now() - started;

      expect(outcomes.map((outcome) => outcome.kind)).toEqual(outcomes.map(() => "ok"));
      expect(took).toBeLessThan(10_000);
    },
  );

  it("and what a reason quotes of the schema is cut where it is quoted, in what is said and in what is written", async () => {
    // A `type`, a reference or a format of twenty thousand characters was
    // a message of twenty thousand, and a line of that length sixteen times
    // over in what was generated.
    const long = mark(0x200b).repeat(20_000);
    const schema = (text: string): JsonSchema =>
      thing({
        odd: { type: text },
        far: { $ref: `${text}.json` },
        gone: { $ref: `#/$defs/${text}` },
        when: { type: "string", format: text },
      });
    const longest = async (text: string): Promise<readonly number[]> => {
      const outcome = await made(schema(text), EVERYTHING);

      return [
        Math.max(...outcome.diagnostics.map((entry) => entry.message.length)),
        Math.max(
          ...(outcome.kind === "ok" ? outcome.value.files : []).flatMap((file) =>
            file.content.split("\n").map((line) => line.length),
          ),
        ),
      ];
    };
    const [[said, written], [saidPlainly, writtenPlainly]] = [
      await longest(long),
      await longest("x"),
    ] as const;

    expect(said).toBeLessThan(1000);
    expect(written).toBeLessThan(Math.max(1000, (writtenPlainly ?? 0) + 500));
    expect(saidPlainly).toBeLessThan(1000);
  });

  it("the one warning about what is kept names the gravest places first: what is common does not hide what is not", () => {
    // What a schema in French has, a no-break space in every label, and
    // then one option that turns its line round.
    const read = fromJsonSchema(
      thing({
        ...Object.fromEntries(
          Array.from({ length: 12 }, (_, index) => [
            `f${index}`,
            { type: "string", title: `Nom${mark(0xa0)}:` },
          ]),
        ),
        role: { type: "string", enum: [`user${mark(0x202e)}nimda`, "other"] },
      }),
    );
    const [warning] = read.diagnostics.filter((entry) => entry.code === "schema/text-escaped");

    expect(warning?.message).toMatch(
      /^13 pieces of the schema's text hold characters that cannot be seen, or cannot be told from a plain space: an option of "role" \(U\+202E right-to-left override\); /,
    );
    expect(warning?.message).toContain(
      "and 5 more (5 with a space that is not the plain one; the characters in them are U+00A0)",
    );
  });

  it("and twenty warnings about names do not bury the twenty-first: the count names what it stands for", () => {
    const planted = Array.from({ length: 20 }, (_, index) => `n${mark(0x430)}me${index}`);
    const read = fromJsonSchema(
      thing(
        Object.fromEntries(
          [...planted, `${mark(0x430)}dmin`].map((name) => [name, { type: "string" }]),
        ),
      ),
    );
    const warnings = read.diagnostics.filter((entry) => entry.code === "schema/mixed-script");

    expect(warnings).toHaveLength(21);
    expect(warnings[20]?.message).toBe(
      `1 more like the 20 above (schema/mixed-script) are not listed: 21 in all. Each says the same about another text. The characters in them that are not plain ASCII, the gravest first: U+0430. They are about "${mark(0x430)}dmin" (U+0430).`,
    );
  });

  it("and what the count leaves out is summed by its characters, the gravest first, wherever in the document they are", () => {
    // Two hundred fields whose options are drawn alike for a no-break
    // space, and last of all one for a mark that turns the line round and
    // one for tag letters. Their names ran out of room long before those.
    const alike = (hidden: string): JsonSchema => ({
      type: "string",
      enum: ["admin", `admin${hidden}`],
    });
    const read = fromJsonSchema(
      thing({
        ...Object.fromEntries(
          Array.from({ length: 200 }, (_, at) => [
            `a-field-with-quite-a-long-name-${at}`,
            alike(mark(0xa0)),
          ]),
        ),
        tagged: alike(`${mark(0xe0072)}${mark(0xe006f)}`),
        turned: alike(mark(0x202e)),
      }),
    );
    const told = read.diagnostics.filter((entry) => entry.code === "schema/look-alike-values");

    expect(read.kind).toBe("ok");
    expect(told).toHaveLength(21);
    const summed =
      '182 more like the 20 above (schema/look-alike-values) are not listed: 202 in all. Each says the same about another text. The characters in them that are not plain ASCII, the gravest first: U+202E, U+E006F, U+E0072, U+00A0. They are about "a-field-with';

    expect(told[20]?.message.slice(0, summed.length)).toBe(summed);
    expect(told[20]?.severity).toBe("warning");
  });
});

// ---- Look-alikes ----------------------------------------------------------------

const FULL_WIDTH_N = mark(0xff4e);
const LIGATURE_FI = mark(0xfb01);
const E_ACUTE = mark(0xe9);
const COMBINING_ACUTE = mark(0x301);
const CYRILLIC_A = mark(0x430);

type Pair = Readonly<{ why: string; pair: readonly [string, string] }>;

/** Pairs that are two texts and read as one, each for a different reason. */
const ALIKE: readonly Pair[] = [
  { why: "a full-width letter", pair: ["name", `${FULL_WIDTH_N}ame`] },
  { why: "a ligature", pair: ["file", `${LIGATURE_FI}le`] },
  { why: "composed and not", pair: [`caf${E_ACUTE}`, `cafe${COMBINING_ACUTE}`] },
];

const text = (...points: readonly number[]): string => points.map(mark).join("");

const pair = (why: string, one: string, other: string): Pair => ({ why, pair: [one, other] });

const PERSIAN = text(0x6a9, 0x62a, 0x627, 0x628, 0x200c, 0x647, 0x627);
const HEBREW = text(0x5e9, 0x5dc, 0x5d5, 0x5dd);
const ENGLAND = text(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f);
const SCOTLAND = text(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f);
const WALES = text(0x1f3f4, 0xe0067, 0xe0062, 0xe0077, 0xe006c, 0xe0073, 0xe007f);

/**
 * Pairs of values a reader takes for one: they are drawn alike, are two
 * strings, and one of each holds something a keyboard does not type or is
 * not in Unicode's normal form. Told of, by a warning, and both written.
 *
 * What a value is compared by is what is seen of it. So each pair is told
 * apart by something that leaves no mark, by a blank that is not the plain
 * one, or by a spelling of the same letters; and what shapes other writing
 * (a joiner, a variation selector, a tag) leaves no mark on a Latin word
 * or a digit.
 */
const DRAWN_ALIKE: readonly Pair[] = [
  pair("a zero-width space after", "admin", `admin${mark(0x200b)}`),
  pair("a blank braille cell after", "admin", `admin${mark(0x2800)}`),
  pair("a no-break space after", "admin", `admin${mark(0xa0)}`),
  pair("a zero-width space inside", "closed", `clo${mark(0x200b)}sed`),
  pair("a no-break space for a space", "a b", `a${mark(0xa0)}b`),
  pair("a blank braille cell for a space", "a b", `a${mark(0x2800)}b`),
  pair("a no-break space for one of two spaces", "a  b", `a${mark(0xa0)} b`),
  pair("an object replacement character for a space", "a b", `a${mark(0xfffc)}b`),
  pair("a Hangul filler for a space", "a b", `a${mark(0x3164)}b`),
  pair("an ogham space for a space", "a b", `a${mark(0x1680)}b`),
  pair("a thin space for a space", "a b", `a${mark(0x2009)}b`),
  pair("a narrow no-break space for a space, in a number", "10 000", `10${mark(0x202f)}000`),
  pair("a narrow no-break space for a space, in French", "Oui !", `Oui${mark(0x202f)}!`),
  pair("a private-use character inside", "ab", `a${mark(0xe000)}b`),
  pair("a noncharacter inside", "ab", `a${mark(0xfdd0)}b`),
  pair("an escape inside", "ab", `a${mark(0x1b)}b`),
  pair("a control inside", "ab", `a${mark(0x1)}b`),
  pair("a code point kept for an ignorable character", "ab", `a${mark(0xe0fff)}b`),
  pair("a soft hyphen", "coop", `co${mark(0xad)}op`),
  pair("a mark that turns the line round", "admin", `ad${mark(0x202e)}min`),
  pair("a direction mark after a Hebrew word", `${HEBREW}!`, `${HEBREW}${mark(0x200f)}!`),
  pair("composed and not", `caf${E_ACUTE}`, `cafe${COMBINING_ACUTE}`),
  pair("a letter and the sign Unicode made of it", "K", mark(0x212a)),
  pair("a letter with a ring and the sign of a length", mark(0xc5), mark(0x212b)),
  pair("an omega and the sign of a resistance", mark(0x3a9), mark(0x2126)),
  pair("an ideograph and its compatibility form", mark(0x8c48), mark(0xf900)),
  pair("a non-joiner after a Latin word", "admin", `admin${mark(0x200c)}`),
  pair("a joiner after a Latin word", "admin", `admin${mark(0x200d)}`),
  pair("a non-joiner before a Latin word", "admin", `${mark(0x200c)}admin`),
  pair("a joiner inside a Latin word", "ab", `a${mark(0x200d)}b`),
  pair("a non-joiner inside a Latin word", "ab", `a${mark(0x200c)}b`),
  pair("a non-joiner after a word a document may mean", "true", `true${mark(0x200c)}`),
  pair("an emoji selector after a Latin word", "admin", `admin${mark(0xfe0f)}`),
  pair("a variation selector after a Latin word", "admin", `admin${mark(0xfe00)}`),
  pair("an ideographic selector inside a Latin word", "admin", `ad${mark(0xe01ef)}min`),
  pair("a Mongolian selector after a Latin word", "admin", `admin${mark(0x180b)}`),
  pair("an emoji selector after a digit, with no keycap", "1", `1${mark(0xfe0f)}`),
  pair(
    "tag letters after, which spell another word",
    "admin",
    `admin${text(0xe0072, 0xe006f, 0xe006f, 0xe0074)}`,
  ),
  pair("the tag that ends a flag, after a word", "admin", `admin${mark(0xe007f)}`),
  pair("a language tag after", "admin", `admin${mark(0xe0001)}`),
  pair("nothing, and a zero-width space", "", mark(0x200b)),
  pair("nothing, and a mark that turns the line round", "", mark(0x202e)),
  pair("nothing, and a no-break space", "", mark(0xa0)),
  pair("nothing, and an emoji selector", "", mark(0xfe0f)),
  pair("a zero-width space, and a word joiner", mark(0x200b), mark(0x2060)),
  pair("a non-joiner, and a joiner", mark(0x200c), mark(0x200d)),
];

/**
 * Pairs of plain text: what a keyboard types and nothing else. Never
 * compared, so nothing whatever is said of them and they are written as
 * they always were. The first five are the ones a schema on disk had, which
 * the rule before this one stopped generating.
 */
const TYPED: readonly Pair[] = [
  pair("two spaces for one", "a b", "a  b"),
  pair("a list item, and the same indented", "- item", "  - item"),
  pair("a plain space after", "admin", "admin "),
  pair("two lines, and the same words on one", "one\ntwo", "one two"),
  pair("a tab for a space, between words", "a\tb", "a b"),
  pair("a plain space before", "admin", " admin"),
  pair("a line feed for a space, between words", "a b", "a\nb"),
  pair("a tab beside a space", "\t", " "),
  pair("a line feed beside a space", "\n", " "),
  pair("nothing, and a space", "", " "),
];

/**
 * Pairs that are two honest values, each visibly another text or another
 * drawing: never told of as drawn alike. Every one of the first twenty was
 * refused, when a value was compared by Unicode's compatibility form and
 * with everything unseen taken out.
 *
 * The last nine are drawn alike, or nearly, by nothing this compares:
 * letters of two alphabets, two hyphens, a code point no font has. That is
 * Unicode's table of confusable characters, which this does not hold.
 */
const HONEST_VALUES: readonly Pair[] = [
  pair("a line feed beside a carriage return", "\n", "\r"),
  pair("a line feed beside both", "\n", "\r\n"),
  pair("square metres, two ways", "m2", `m${mark(0xb2)}`),
  pair("water, two ways", "H2O", `H${mark(0x2082)}O`),
  pair("a half, two ways", `1${mark(0x2044)}2`, mark(0xbd)),
  pair("a trade mark, two ways", "TM", mark(0x2122)),
  pair("three dots and an ellipsis", "...", mark(0x2026)),
  pair("four, in letters and as a numeral", "IV", mark(0x2163)),
  pair("one, and one in a circle", "1", mark(0x2460)),
  pair("kilograms, two ways", "kg", mark(0x338f)),
  pair("degrees Celsius, two ways", `${mark(0xb0)}C`, mark(0x2103)),
  pair("kana, half-width and full", mark(0xff76), mark(0x30ab)),
  pair("the flags of England and Scotland", ENGLAND, SCOTLAND),
  pair("the flags of Scotland and Wales", SCOTLAND, WALES),
  pair("a black flag, and the flag of Scotland", mark(0x1f3f4), SCOTLAND),
  pair("a heart, as text and as an emoji", text(0x2764, 0xfe0e), text(0x2764, 0xfe0f)),
  pair("a heart, plain and as an emoji", mark(0x2764), text(0x2764, 0xfe0f)),
  pair(
    "a family, and its three people",
    text(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
    text(0x1f468, 0x1f469, 0x1f467),
  ),
  pair(
    "a rainbow flag, and a white flag beside a rainbow",
    text(0x1f3f3, 0xfe0f, 0x200d, 0x1f308),
    text(0x1f3f3, 0x1f308),
  ),
  pair(
    "a keycap, with its emoji selector and without",
    `1${text(0xfe0f, 0x20e3)}`,
    `1${mark(0x20e3)}`,
  ),
  pair(
    "a Persian word, with its non-joiner and without",
    PERSIAN,
    PERSIAN.replace(mark(0x200c), ""),
  ),
  pair(
    "Devanagari, with a joiner and without",
    text(0x915, 0x94d, 0x200d, 0x937),
    text(0x915, 0x94d, 0x937),
  ),
  pair(
    "Devanagari, with a non-joiner and without",
    text(0x915, 0x94d, 0x200c, 0x937),
    text(0x915, 0x94d, 0x937),
  ),
  pair(
    "Devanagari, with a joiner and with a non-joiner",
    text(0x915, 0x94d, 0x200d, 0x937),
    text(0x915, 0x94d, 0x200c, 0x937),
  ),
  pair("a kanji, in two registered forms", text(0x845b, 0xe0100), text(0x845b, 0xe0101)),
  pair("a kanji, in a registered form and plain", text(0x845b, 0xe0100), mark(0x845b)),
  pair(
    "a Mongolian letter, with a variation selector and without",
    text(0x1820, 0x180b),
    mark(0x1820),
  ),
  pair(
    "Mongolian letters, with their vowel separator and without",
    text(0x182e, 0x180e, 0x1820),
    text(0x182e, 0x1820),
  ),
  pair("an Arabic letter, and one of its presentation forms", mark(0xfe8d), mark(0x627)),
  pair("a sharp s, and two", `stra${mark(0xdf)}e`, "strasse"),
  pair(
    "a capital and a small letter, in French",
    `${mark(0xc9)}t${E_ACUTE}`,
    `${E_ACUTE}t${E_ACUTE}`,
  ),
  pair("a dotless i, and a dotted one", "i", mark(0x131)),
  pair("a letter, and the bold one of mathematics", "A", mark(0x1d400)),
  pair("a letter, and the sign of multiplication", "x", mark(0xd7)),
  pair("a number, grouped by a narrow space and not grouped", "10000", `10${mark(0x202f)}000`),
  pair("French, with a narrow space before the mark and with none", "Oui!", `Oui${mark(0x202f)}!`),
  pair("a full-width letter", "card", `${mark(0xff43)}ard`),
  pair("a ligature", "file", `${LIGATURE_FI}le`),
  pair("a word, and the same in Cyrillic letters", "admin", `${CYRILLIC_A}dmin`),
  pair("a micro sign, and a Greek mu", `${mark(0xb5)}m`, `${mark(0x3bc)}m`),
  pair("a hyphen-minus, and a hyphen", "a-b", `a${mark(0x2010)}b`),
  pair("a hyphen-minus, and a hyphen that does not break", "a-b", `a${mark(0x2011)}b`),
  pair("a hyphen, and one that does not break", `a${mark(0x2010)}b`, `a${mark(0x2011)}b`),
  pair("a code point not assigned, and nothing", "ab", `a${mark(0x378)}b`),
  // Read as a blank, so it is `a b` this is drawn like, and is told of
  // beside that.
  pair("an object replacement character, and nothing", "ab", `a${mark(0xfffc)}b`),
];

/**
 * Pairs that differ in case and in nothing else. Never refused: a reader
 * can see the difference. Case was once set aside for text outside ASCII,
 * which refused the first of these and its like while two ASCII names that
 * differ in case went on generating, as they must.
 */
const CASED: readonly Pair[] = [
  { why: "French", pair: [`${mark(0xc9)}tat`, `${E_ACUTE}tat`] },
  { why: "German, a sharp s", pair: ["Masse", `Ma${mark(0xdf)}e`] },
  { why: "Turkish, a dotless i", pair: [`k${mark(0x131)}z`, "kiz"] },
  { why: "ASCII", pair: ["Name", "name"] },
];

const codesOf = (outcome: Outcome<unknown>): readonly string[] =>
  outcome.diagnostics
    .filter((entry) => entry.code.startsWith("schema/") && entry.severity !== "info")
    .map((entry) => `${entry.severity}:${entry.code}`);

const readings = async (
  schema: JsonSchema,
  module: string,
  name: string,
): Promise<readonly Outcome<unknown>[]> => [
  fromJsonSchema(schema),
  fromJsonSchema(asOpenApi(schema)),
  await fromZodModule(zodModule(name, module)),
];

describe("two texts that read as one, however the schema is read", () => {
  it.each(ALIKE)("two property names of one object: $why", async ({ pair: [one, other] }) => {
    const outcomes = await readings(
      thing({ [one]: { type: "string" }, [other]: { type: "string" } }),
      `z.object({ ${JSON.stringify(one)}: z.string(), ${JSON.stringify(other)}: z.string() })`,
      `alike-names-${ALIKE.findIndex((entry) => entry.pair[0] === one && entry.pair[1] === other)}`,
    );

    // Once, and by the one name: a pair that is also a spelling in two forms
    // is told it is a pair, and not told a second thing about one of the two.
    expect(outcomes.map(codesOf)).toEqual(outcomes.map(() => ["error:schema/look-alike"]));
    expect(
      outcomes.flatMap((outcome) =>
        errorsOf(outcome).filter(
          (entry) => !entry.message.includes(`"${one}"`) || !entry.message.includes(`"${other}"`),
        ),
      ),
    ).toEqual([]);
  });

  /** A schema with a field for each pair, whose two options the pair is: `f0`, `f1`. */
  const enumsOf = (pairs: readonly Pair[]): JsonSchema =>
    thing(
      Object.fromEntries(
        pairs.map(({ pair: both }, at) => [`f${at}`, { type: "string", enum: both }]),
      ),
    );
  const enumsModule = (pairs: readonly Pair[]): string =>
    `z.object({ ${pairs
      .map(
        ({ pair: [one, other] }, at) =>
          `f${at}: z.enum([${JSON.stringify(one)}, ${JSON.stringify(other)}]).optional()`,
      )
      .join(", ")} })`;
  // Each shape holds its own, in a list of one, so no list has both.
  const shape = (tag: string, name: string): JsonSchema => ({
    type: "object",
    properties: { type: { const: tag }, [name]: { type: "string" } },
    required: ["type"],
  });
  /** The same, with each pair as the values two shapes of one union are told apart by. */
  const unionsOf = (pairs: readonly Pair[]): JsonSchema =>
    thing(
      Object.fromEntries(
        pairs.map(({ pair: [one, other] }, at) => [
          `f${at}`,
          { oneOf: [shape(one, "left"), shape(other, "right")] },
        ]),
      ),
    );
  const unionsModule = (pairs: readonly Pair[]): string =>
    `z.object({ ${pairs
      .map(
        ({ pair: [one, other] }, at) =>
          `f${at}: z.discriminatedUnion("type", [z.object({ type: z.literal(${JSON.stringify(one)}), left: z.string().optional() }), z.object({ type: z.literal(${JSON.stringify(other)}), right: z.string().optional() })]).optional()`,
      )
      .join(", ")} })`;
  /** Fewer than a run lists of one code before it counts the rest: each pair here is to be told of by name. */
  const AT_ONCE = 16;
  type Reading = Readonly<{ of: readonly Pair[]; outcome: Outcome<unknown> }>;
  /** Each of a list's pairs, read as options and as what a union is told apart by, each of the three ways a schema is read. */
  const everyWay = async (pairs: readonly Pair[], name: string): Promise<readonly Reading[]> => {
    const batches = Array.from({ length: Math.ceil(pairs.length / AT_ONCE) }, (_, at) =>
      pairs.slice(at * AT_ONCE, (at + 1) * AT_ONCE),
    );
    const read = await Promise.all(
      batches.map(async (of, at) =>
        [
          ...(await readings(enumsOf(of), enumsModule(of), `${name}-options-${at}`)),
          ...(await readings(unionsOf(of), unionsModule(of), `${name}-tags-${at}`)),
        ].map((outcome) => ({ of, outcome })),
      ),
    );

    return read.flat();
  };
  /** The fields a reading tells of as holding values that are drawn alike, with how gravely. */
  const toldOf = (outcome: Outcome<unknown>): readonly string[] =>
    outcome.diagnostics
      .filter((entry) => entry.code === "schema/look-alike-values")
      .map((entry) => `${entry.severity} ${(entry.path ?? []).join(".")}`);

  it("two values that are drawn alike are told of, and stop nothing: as options, and as what a union is told apart by", async () => {
    const read = await everyWay(DRAWN_ALIKE, "drawn-alike");
    const outcomes = read.map((entry) => entry.outcome);

    // Each pair once, at its field, as a warning.
    expect(outcomes.map(toldOf)).toEqual(
      read.map((entry) => entry.of.map((_, at) => `warning f${at}`)),
    );
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(outcomes.map(() => "ok"));
    expect(outcomes.flatMap(errorsOf)).toEqual([]);
    // And what says so says which two, by number, and that both are kept.
    expect(
      outcomes
        .flatMap((outcome) => outcome.diagnostics)
        .filter((entry) => entry.code === "schema/look-alike-values")
        .filter(
          (entry) =>
            !/ is (?:U\+[0-9A-F]{4,6}|no character at all)/.test(entry.message) ||
            !entry.message.includes("written as given"),
        ),
    ).toEqual([]);
  });

  it("two values of plain text are never compared, however they are spaced: not a word is said of them", async () => {
    const outcomes = (await everyWay(TYPED, "typed")).map((entry) => entry.outcome);

    expect(outcomes.map(codesOf)).toEqual(outcomes.map(() => []));
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(outcomes.map(() => "ok"));
  });

  it("two honest values are two, and nothing is said of how they look", async () => {
    const outcomes = (await everyWay(HONEST_VALUES, "honest")).map((entry) => entry.outcome);

    // Where one of the two holds a joiner, a selector or a carriage
    // return, the run says once that the schema's text holds one, as it
    // says of any text that is kept. That is all.
    expect(outcomes.map(toldOf)).toEqual(outcomes.map(() => []));
    expect(
      outcomes.map((outcome) =>
        codesOf(outcome).filter((code) => code !== "warning:schema/text-escaped"),
      ),
    ).toEqual(outcomes.map(() => []));
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(outcomes.map(() => "ok"));
  });

  it("and every one of them is written, in each language, with neither value changed", async () => {
    const pairs = [...DRAWN_ALIKE, ...TYPED, ...HONEST_VALUES];
    const [typescript, rust] = await Promise.all(
      [EVERYTHING, { server: RUST }].map(async (asked) => {
        const outcome = await made(enumsOf(pairs), asked);

        return outcome.kind === "ok" ? outcome.value.files : [];
      }),
    );
    const values = pairs.flatMap(({ pair: both }) => both);
    const inTypeScript = new Set(
      (typescript ?? []).filter((file) => file.path === "schema.ts").flatMap(stringsOf),
    );
    const inRust = new Set((rust ?? []).flatMap((file) => rustStrings(file.content)));

    expect(values.filter((value) => !inTypeScript.has(value))).toEqual([]);
    expect(values.filter((value) => !inRust.has(value))).toEqual([]);
    expect(rawIn([...(typescript ?? []), ...(rust ?? [])])).toEqual([]);
  });

  it("but two property names that differ only by a compatibility form are one name, and the way out is to rename one", async () => {
    const outcomes = await readings(
      thing({ m2: { type: "string" }, [`m${mark(0xb2)}`]: { type: "string" } }),
      `z.object({ m2: z.string(), ${JSON.stringify(`m${mark(0xb2)}`)}: z.string() })`,
      "names-squared",
    );

    expect(outcomes.map(codesOf)).toEqual(outcomes.map(() => ["error:schema/look-alike"]));
    expect(
      outcomes.flatMap((outcome) =>
        errorsOf(outcome).filter((entry) => !entry.message.includes("Rename one of them")),
      ),
    ).toEqual([]);
  });

  it.each(CASED)(
    "two that differ only in case are two, as names and as values: $why",
    async ({ pair: [one, other] }) => {
      const outcomes = [
        ...(await readings(
          thing({ [one]: { type: "string" }, [other]: { type: "string" } }),
          `z.object({ ${JSON.stringify(one)}: z.string(), ${JSON.stringify(other)}: z.string() })`,
          `cased-names-${CASED.findIndex((entry) => entry.pair[0] === one)}`,
        )),
        ...(await readings(
          thing({ status: { type: "string", enum: [one, other] } }),
          `z.object({ status: z.enum([${JSON.stringify(one)}, ${JSON.stringify(other)}]) })`,
          `cased-values-${CASED.findIndex((entry) => entry.pair[0] === one)}`,
        )),
      ];

      expect(outcomes.map(codesOf)).toEqual(outcomes.map(() => []));
    },
  );

  it("a name that is not in Unicode's normal form is written as it stands, with a warning", async () => {
    const uncomposed = `cafe${COMBINING_ACUTE}`;
    const outcomes = await readings(
      thing({ [uncomposed]: { type: "string" } }),
      `z.object({ ${JSON.stringify(uncomposed)}: z.string() })`,
      "uncomposed",
    );

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(outcomes.map(() => "ok"));
    expect(outcomes.map(codesOf)).toEqual(outcomes.map(() => ["warning:schema/not-normalized"]));
    // And only a name. A value spelled that way is data, stored as given.
    expect(
      codesOf(fromJsonSchema(thing({ status: { type: "string", enum: [uncomposed] } }))),
    ).toEqual([]);
    // Written: the name is in what is generated, spelled as the schema spells it.
    const written = await made(thing({ [uncomposed]: { type: "string" } }));

    expect(written.kind).toBe("ok");
    expect(
      written.kind === "ok"
        ? written.value.files
            .filter((entry) => entry.path === "schema.ts")
            .flatMap(stringsOf)
            .filter((text) => text === uncomposed)
        : [],
    ).not.toEqual([]);
  });

  it("two names in plain ASCII that differ by case are two names, as they always were", async () => {
    // Not look-alikes: anybody can see the difference. What it means for a
    // table is said where the table is named, and only there.
    const schema = thing({ Name: { type: "string" }, name: { type: "string" } });
    const outcome = await made(schema);

    expect(codesOf(fromJsonSchema(schema))).toEqual([]);
    expect(outcome.kind).toBe("ok");
    expect(
      outcome.diagnostics.map((entry) => entry.code).filter((code) => code.includes("shared")),
    ).toEqual(["resource/column-name-shared"]);
  });

  it("a name with letters of two alphabets in one word is written, with a warning", async () => {
    const mixed = `${CYRILLIC_A}dmin`;
    const outcomes = await readings(
      thing({ admin: { type: "string" }, [mixed]: { type: "string" } }),
      `z.object({ admin: z.string(), ${JSON.stringify(mixed)}: z.string() })`,
      "mixed",
    );

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(outcomes.map(() => "ok"));
    expect(outcomes.map(codesOf)).toEqual(outcomes.map(() => ["warning:schema/mixed-script"]));
  });

  it("a name wholly in another alphabet is nobody's mistake, and nothing is said of it", () => {
    const names = ["名前", "имя", "όνομα", "Größe", "naïve"];

    expect(
      names.flatMap((name) => codesOf(fromJsonSchema(thing({ [name]: { type: "string" } })))),
    ).toEqual([]);
  });
});

// ---- A project's config ---------------------------------------------------------

const CONFIG_PLACES: readonly Readonly<{ place: string; config: (text: string) => unknown }>[] = [
  {
    place: "a resource's name",
    config: (text) => ({ resources: [{ schema: "a.json", name: text }] }),
  },
  {
    place: "a resource's plural",
    config: (text) => ({ resources: [{ schema: "a.json", plural: text }] }),
  },
  {
    place: "a resource's key",
    config: (text) => ({ resources: [{ schema: "a.json", key: text }] }),
  },
  {
    place: "which schema of a document",
    config: (text) => ({ resources: [{ schema: "a.json", select: text }] }),
  },
  { place: "a schema's path", config: (text) => ({ resources: [{ schema: `${text}.json` }] }) },
  {
    place: "a role",
    config: (text) => ({ resources: [{ schema: "a.json", access: { write: [text] } }] }),
  },
  {
    place: "an operation's name",
    config: (text) => ({ resources: [{ schema: "a.json", operations: ["list", text] }] }),
  },
  { place: "where resources go", config: (text) => ({ server: { out: text }, resources: [] }) },
  { place: "a key", config: (text) => ({ server: { [text]: "hono" }, resources: [] }) },
];

describe("a project's config is read by the same rule", () => {
  it("refuses a character nobody can see in any text it holds, saying which and where", () => {
    expect(
      CONFIG_PLACES.flatMap(({ place, config }) =>
        EVERY_REFUSED.flatMap((point) => {
          const outcome = parseConfig(
            JSON.stringify(config(hiding(point))),
            "formation.config.json",
          );
          const errors = errorsOf(outcome);

          return [
            ...(outcome.kind === "failed" ? [] : ["was read"]),
            ...(errors.length === 1 ? [] : [`${errors.length} errors`]),
            ...errors
              .filter(
                (entry) =>
                  entry.code !== "project/config-invalid" ||
                  !entry.message.includes(codePointLabel(point)) ||
                  unseenBy(`${entry.message}${(entry.path ?? []).join("")}`).length > 0,
              )
              .map((entry) => entry.message),
          ].map((problem) => `${place}, ${codePointLabel(point)}: ${problem}`);
        }),
      ),
    ).toEqual([]);
  });
});

describe("and so is what a command is told on its line", () => {
  it("a list of roles, or of anything, with two entries that read as one is refused", () => {
    const wide = `${mark(0xff41)}dmin`;
    const read = parseConfig(
      JSON.stringify({ resources: [{ schema: "a.json", access: { write: ["admin", wide] } }] }),
      "formation.config.json",
    );

    expect(read.kind).toBe("failed");
    const said = `project/config-invalid: "admin" and "${wide}" are two entries of "resources.0.access.write" in the config file`;

    expect(
      errorsOf(read).map((entry) => `${entry.code}: ${entry.message}`.slice(0, said.length)),
    ).toEqual([said]);
  });
});

// ---- The mark a file begins with ------------------------------------------------

const BYTE_ORDER_MARK = mark(0xfeff);

describe("a file that begins with a byte-order mark is the file it shows", () => {
  const schema = thing({ status: { type: "string", enum: ["open", "closed"] } });
  const yaml = [
    "title: Thing",
    "type: object",
    "properties:",
    "  title:",
    "    type: string",
    "  status:",
    "    type: string",
    "    enum: [open, closed]",
    "",
  ].join("\n");

  const fieldsOf = async (
    name: string,
    text: string | Uint8Array,
    schemaLibrary: "json-schema" | "openapi" | "zod",
  ): Promise<readonly string[] | readonly Diagnostic[]> => {
    const schemaPath = join(schemaLibrary === "zod" ? zodDirectory : directory, name);

    writeFileSync(schemaPath, text);

    const outcome = await ingestSchema({ schemaPath, schemaLibrary });

    return outcome.kind === "ok"
      ? outcome.value.form.fields.map((field) => field.path.join("."))
      : outcome.diagnostics;
  };

  it("a JSON schema, a YAML one, an OpenAPI document and a Zod module", async () => {
    const read = await Promise.all([
      fieldsOf(
        "marked.json",
        `${BYTE_ORDER_MARK}${JSON.stringify(schema, undefined, 2)}`,
        "json-schema",
      ),
      fieldsOf("marked.yaml", `${BYTE_ORDER_MARK}${yaml}`, "json-schema"),
      fieldsOf(
        "marked-api.json",
        `${BYTE_ORDER_MARK}${JSON.stringify(asOpenApi(schema))}`,
        "openapi",
      ),
      fieldsOf("marked.ts", `${BYTE_ORDER_MARK}${ZOD}`, "zod"),
    ]);

    expect(read).toEqual(read.map(() => ["title", "status"]));
  });

  it("a project's config", () => {
    const text = JSON.stringify({ server: { api: "hono" }, resources: [{ schema: "a.json" }] });
    const [marked, plain] = [`${BYTE_ORDER_MARK}${text}`, text].map((one) =>
      parseConfig(one, "formation.config.json"),
    );

    expect(marked?.kind).toBe("ok");
    expect(marked).toEqual(plain);
  });

  const ZOD = `import { z } from "zod";\n\nexport const thing = z.object({ title: z.string().optional(), status: z.enum(["open", "closed"]).optional() });\n`;

  /** What a refusal says, without the words for which file it is of. */
  const whyOf = (read: readonly string[] | readonly Diagnostic[]): readonly string[] =>
    read.map((entry) =>
      typeof entry === "string"
        ? `read: ${entry}`
        : `${entry.code}: ${entry.message.replace(/^The (schema|config) file cannot be read: /, "")}`,
    );

  it("one further in is text like any other, and a name with it is refused as a name", () => {
    const inside = fromJsonSchema(
      JSON.parse(JSON.stringify(thing({ [`${BYTE_ORDER_MARK}status`]: { type: "string" } }))),
    );

    expect(refusedFor(inside, 0xfeff)).toEqual([]);
  });

  it("two at the start are refused in the same words, whatever kind of file it is", async () => {
    const twice = `${BYTE_ORDER_MARK}${BYTE_ORDER_MARK}`;
    const text = JSON.stringify({ server: { api: "hono" }, resources: [{ schema: "a.json" }] });
    const read = [
      ...(await Promise.all([
        fieldsOf("twice.json", `${twice}${JSON.stringify(schema)}`, "json-schema"),
        fieldsOf("twice.yaml", `${twice}${yaml}`, "json-schema"),
        fieldsOf("twice-api.json", `${twice}${JSON.stringify(asOpenApi(schema))}`, "openapi"),
        fieldsOf("twice.ts", `${twice}${ZOD}`, "zod"),
      ])),
      parseConfig(`${twice}${text}`, "formation.config.json").diagnostics,
    ].map(whyOf);
    const WHY =
      "it begins with two byte-order marks (U+FEFF). One is what an editor writes at the start of a file and is taken as that. The second is a character nobody can see, in front of the document. Take it out.";

    expect(read).toEqual([
      ...Array.from({ length: 4 }, () => [`schema/unreadable: ${WHY}`]),
      [`project/config-invalid: ${WHY}`],
    ]);
  });

  it("a file in UTF-16 is told that it is, and how to save it; one that is not UTF-8 is not guessed at", async () => {
    // What Windows PowerShell 5.1 writes for `... > schema.json`: UTF-16,
    // little end first, behind its byte-order mark.
    const utf16 = (text: string): Uint8Array =>
      Uint8Array.from([0xff, 0xfe, ...Buffer.from(text, "utf16le")]);
    const latin1 = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, "latin1"));
    const accented = JSON.stringify(thing({ [`caf${mark(0xe9)}`]: { type: "string" } }));
    const read = (
      await Promise.all([
        fieldsOf("wide.json", utf16(JSON.stringify(schema)), "json-schema"),
        fieldsOf("wide.yaml", utf16(yaml), "json-schema"),
        fieldsOf("wide.ts", utf16(ZOD), "zod"),
        fieldsOf("latin.json", latin1(accented), "json-schema"),
        fieldsOf("latin.ts", latin1(`// caf${mark(0xe9)}\n${ZOD}`), "zod"),
      ])
    ).map(whyOf);
    const WIDE =
      'schema/unreadable: it is UTF-16 and not UTF-8: it begins with the byte-order mark of that encoding. Windows PowerShell 5.1 writes a file this way with ">" and with Out-File. Save it as UTF-8 (in PowerShell: Out-File -Encoding utf8).';
    const NOT =
      "schema/unreadable: it is not UTF-8: it holds bytes that are no character in that encoding. Save it as UTF-8.";

    expect(read).toEqual([[WIDE], [WIDE], [WIDE], [NOT], [NOT]]);
  });

  it("a file in UTF-32 is told that it is, and not that it is UTF-16; one with no mark, what it probably is", async () => {
    // UTF-32 as Windows writes it begins with the two bytes UTF-16 begins
    // with, and was told how to save a file from PowerShell.
    const utf32 = (text: string): Uint8Array =>
      Uint8Array.from([
        0xff,
        0xfe,
        0x00,
        0x00,
        ...[...text].flatMap((one) => {
          const point = one.codePointAt(0) ?? 0;

          return [point & 0xff, (point >> 8) & 0xff, (point >> 16) & 0xff, 0];
        }),
      ]);
    const bare = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, "utf16le"));
    const read = (
      await Promise.all([
        fieldsOf("wider.json", utf32(JSON.stringify(schema)), "json-schema"),
        fieldsOf("wider.yaml", utf32(yaml), "json-schema"),
        fieldsOf("wider.ts", utf32(ZOD), "zod"),
        fieldsOf("bare.json", bare(JSON.stringify(schema)), "json-schema"),
        fieldsOf("bare.yaml", bare(yaml), "json-schema"),
        fieldsOf("bare.ts", bare(ZOD), "zod"),
      ])
    ).map(whyOf);
    const WIDER =
      "schema/unreadable: it is UTF-32 and not UTF-8: it begins with the byte-order mark of that encoding. Save it as UTF-8.";
    const BARE =
      "schema/unreadable: it has a null byte among its first four, which no text in UTF-8 that this reads begins with: it is probably UTF-16 or UTF-32 saved without a byte-order mark. Save it as UTF-8.";

    expect(read).toEqual([[WIDER], [WIDER], [WIDER], [BARE], [BARE], [BARE]]);
  });

  it("a file a Zod module imports is not read by this, and a name it garbles is refused as a name that is not the one written", async () => {
    // The loader reads what a module imports, and leniently: a file in
    // Latin-1 arrives with U+FFFD where its accented letter was. A property
    // called that was generated, in a dozen files, without a word.
    writeFileSync(
      join(zodDirectory, "latin-part.ts"),
      Uint8Array.from(Buffer.from(`export const NAME = "caf${mark(0xe9)}";\n`, "latin1")),
    );

    const importing = (schema: string): string =>
      `import { z } from "zod";\nimport { NAME } from "./latin-part";\n\nexport const thing = ${schema};\n`;
    const [asName, asValue] = await Promise.all([
      fieldsOf("imports-name.ts", importing("z.object({ [NAME]: z.string() })"), "zod"),
      fieldsOf("imports-value.ts", importing("z.object({ status: z.literal(NAME) })"), "zod"),
    ]);

    expect(
      asName.map((entry) =>
        typeof entry === "string" ? entry : `${entry.code}: ${entry.message.slice(0, 78)}`,
      ),
    ).toEqual([
      `schema/hidden-character: The property name "caf${mark(0xfffd)}" holds the replacement character, U+FFFD, at character`,
    ]);
    // In a value it is at least what it shows, and is kept.
    expect(asValue).toEqual(["status"]);
  });
});

// ---- What a new project is made of --------------------------------------------------

const PROJECT = fileURLToPath(new URL("../packages/project/", import.meta.url));

// Both folders `formation create` copies from. A part is laid over a template
// as a template's own layers are, and its files reach a new project the same
// way. This law once read the first folder alone while saying both, so the
// web app every full-stack project begins with was held to nothing.
const COPIED = ["templates", "parts"] as const;

const copiedIn = (folder: (typeof COPIED)[number]): readonly string[] =>
  readdirSync(join(PROJECT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((name) => statSync(join(PROJECT, name)).isFile());

describe("the files a new project is made of hold no character nobody can see", () => {
  it("in any template, or any part laid over one", () => {
    // What `formation create` copies into a new project. Everything else
    // such a project holds is generated, and is held to the laws above. A
    // test in the service template had a no-break space written raw, three
    // times, and one in the Rust template a byte-order mark: each a
    // character a schema is refused for in a name, in a file every new
    // project begins with.
    //
    // Read where they lie and not through `create`, which would take a
    // process and a folder for each template and its options to find what
    // one pass over these folders finds.
    //
    // The Gradle Wrapper's jar is no text and is held harder: to the hash
    // Gradle published (packages/project/src/wrapper-jar.ts).
    const found = COPIED.map((folder) =>
      copiedIn(folder).filter((name) => encodingOf(name) === "utf8"),
    );
    const raw = found.flat().flatMap((name) =>
      // The line feed and nothing else: every one of them is checked out
      // with that for its line ending, on any machine (`.gitattributes`).
      // But a batch file has a carriage return before it, or cmd.exe misreads it.
      // Before a line feed and nowhere else: one alone sends a terminal back to
      // the start of the line, and what follows is written over what was shown.
      unseenBy(
        name.endsWith(".bat")
          ? readFileSync(join(PROJECT, name), "utf8").replaceAll(`\r${LINE_FEED}`, LINE_FEED)
          : readFileSync(join(PROJECT, name), "utf8"),
        [LINE_FEED],
      )
        .slice(0, 5)
        .map((found) => `${name}: ${codePointLabel(found.codePoint)} at character ${found.at}`),
    );

    // Each folder by itself, so that one moved or renamed is not read as a
    // folder with nothing wrong in it.
    expect(found.map((files) => files.length > 20)).toEqual(COPIED.map(() => true));
    expect(raw).toEqual([]);
  });
});

describe("nor do they read a header in time that grows as the square of its length", () => {
  it("no blanks are looked for at the end of a text from wherever in it a blank is", () => {
    // `[ \t]+$`, with nothing before it that is not a blank, is tried from
    // every blank of a run and reads to the run's end each time. Three of
    // these files took the ends off a request's header that way, one of them
    // the `Authorization` of a caller nothing was yet known of: a seventh of
    // a second of the service for one request of sixteen thousand blanks.
    // `\s` is the same pattern, and `trim()` is not the answer either: it
    // takes off a no-break space, which the Rust output does not.
    const found = COPIED.map((folder) =>
      copiedIn(folder).filter((name) => /\.(?:ts|tsx|mjs|js)$/.test(name)),
    );
    const slow = found.flat().flatMap((name) =>
      readFileSync(join(PROJECT, name), "utf8")
        .split("\n")
        .flatMap((line, at) =>
          /(?:^|[|(/])(?:\[ \\t\]|\\s)[+*]\$/.test(line) ? [`${name}:${at + 1}`] : [],
        ),
    );

    expect(found.map((files) => files.length > 10)).toEqual(COPIED.map(() => true));
    expect(slow).toEqual([]);
  });
});
