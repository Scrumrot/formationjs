import { join } from "node:path";

import { FOLLOWED_TYPE_NAMES, TAKEN_TYPE_NAMES } from "@formationjs/api-axum";
import { generateProject, generateResource } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import type { ScratchCrate, SourceFile } from "./crate";
import { CLIPPY, SLOW, complaintsOf, declaring, scratchCrate } from "./crate";

// Schemas that are valid, and that once came out as Rust that did not build.
//
// The golden resources are schemas somebody would write on a good day: a few
// fields, named for what they hold, described in a sentence. What is here is
// every way a schema has been found to be valid and still break the build,
// each as the smallest schema that does it: a property named for a function
// the reader calls, a record too wide for a macro, a name Rust keeps or will
// not start with, two names that fold to one, text that Rust source cannot
// hold as itself, types deeper than a lint or the compiler follows, and a
// resource named as something its own modules, or the app's, already are.
//
// Three crates, because there are three questions:
//
//   1. Each shape generated on its own, as `formation resource` writes it,
//      the modules of one crate.
//   2. A project: resources under `src/resources` with the module that
//      declares them and the app that mounts them, as `formation sync` writes
//      one, with rules about who may call. What only a project has is only
//      asked here: the app naming every resource's module, and a folder of
//      resources that has a name of its own.
//   3. The names a resource is refused (`TAKEN_TYPE_NAMES`), each given to a
//      record all the same. Every one has to fail: a name refused that would
//      have built is a resource somebody is told they cannot have for nothing.
//
// The first two are handed to clippy with warnings denied and then to `cargo
// test`, which runs what each module generates to test itself. The unit tests
// in `packages/api-axum` say what text is emitted for each. This is where a
// compiler says the text is Rust.
//
// Each crate is the one `crate.ts` makes: under `target`, with the golden
// project's manifest and lock, in the edition before its own.

type Json = Readonly<Record<string, unknown>>;

const object = (properties: Json, required: readonly string[] = Object.keys(properties)): Json => ({
  type: "object",
  properties,
  required,
});

const string: Json = { type: "string" };

const at = (point: number): string => String.fromCodePoint(point);

/** `depth` of something, one inside another, round a string. */
const nested = (depth: number, level: (inner: Json) => Json): Json =>
  depth === 0 ? string : level(nested(depth - 1, level));

// A field read by each helper a reader has, so that whatever stands before
// them in a record stands before a call of every one. All but a value with
// no type, which no example is made for, and the example's own test is part
// of what is asked here.
const EVERY_HELPER: Json = {
  aLabel: { type: "string", minLength: 1, maxLength: 80 },
  aContact: { type: "string", format: "email" },
  aSite: { type: "string", format: "uri" },
  anOwner: { type: "string", format: "uuid" },
  aDay: { type: "string", format: "date" },
  anInstant: { type: "string", format: "date-time" },
  aRatio: { type: "number", minimum: 0 },
  aCount: { type: "integer" },
  aFlag: { type: "boolean" },
  aStatus: { enum: ["open", "shipped"], default: "open" },
  aSize: { enum: [1, 2, 3] },
  aMixture: { enum: ["auto", 1] },
  someTags: { type: "array", items: string },
  anAddress: object({ city: string, nickname: { type: ["string", "null"] } }, ["city"]),
  aNote: { type: ["string", "null"] },
};

// The functions a model module declares and a reader's own names, each as a
// property. `names.test.ts` in the emitter walks the list the helpers are
// read off; these are the ones that list held on the day this was written.
const CALLED = [
  ...["text", "date", "email", "url", "uuid", "number", "whole", "boolean", "list", "object"],
  ...["optional", "nullable", "named", "numbered", "listed", "blank", "defaulted", "under"],
  ...["dateTime", "date_time", "kind_of", "is_space", "refuse", "mistyped", "found", "anything"],
  ...["something", "present", "path", "issues", "value", "fields"],
];

// Text JSON allows and Rust source does not take as itself: a carriage
// return, a control character, two that turn the direction of the text, the
// two separators that end a line, a tab, and what ends a comment or a string
// in one language or another.
const ODD = [
  "a\rb",
  at(0),
  at(0x202e),
  at(0x2066),
  at(0x2028),
  at(0x2029),
  "\t",
  "*/ \"# \\ '",
].join("c");

// The same as an option may hold it. U+0000 is text no storage takes, and a
// schema with an option that holds it is refused whatever it is generated
// for (`resource/option-unstorable`), so there is nothing to compile.
const OPTION = ODD.replaceAll(at(0), "");

// The same as a description holds it: text that is said, in a comment, and
// never matched. Not with half a surrogate pair, which this once had: no file
// can hold one, so a schema with one anywhere is refused and nothing is
// generated to compile (the laws assert it, in `laws/characters.test.ts`).
const SAID = ODD;

// What is left of it for a name. A property's name is refused for a character
// nobody can see (`schema/hidden-character`), so none of those can reach a
// field's `rename` any more; what ends a comment or a string still can.
const NAMED = "ab*/ \"# \\ '";

// A description as somebody writes one who is not thinking of rustdoc: a list
// with prose after it, a quote, a fence round what is not Rust, a footnote.
const MARKDOWN = [
  "What it is:",
  "- one thing",
  "* another",
  "1. and a first",
  "and then a line of prose.",
  "> quoted",
  "and prose again.",
  "```",
  '{ "not": "rust" }',
  "```",
  "See the note[^1].",
].join("\n");

const OPERATIONS = ["list", "read", "create", "update", "delete"] as const;

type Operation = (typeof OPERATIONS)[number];

type Shape = Readonly<{
  /** What a failure is reported under. */
  name: string;
  schema: Json;
  plural?: string;
  /** All five, where none are named. */
  operations?: readonly Operation[];
  /** Left out for a record too deep to be described: see `MAX_JSON_DEPTH` in the emitter. */
  openapi?: false;
}>;

// The files a resource's folder holds, each of which is a module inside the
// module the folder is. A resource whose folder has one of these names is a
// module inside one of its own name, which clippy reports (`module_inception`).
// The first two get there by the plural of an ordinary name, the others by a
// plural somebody passed.
const NAMED_AS_A_FILE: readonly Shape[] = [
  ...["Route", "Handler"].map((title) => ({
    name: `a resource whose plural is a file of its own folder: ${title}`,
    schema: { title, ...object({ label: string }) },
  })),
  ...["Model", "Example", "Repository", "Openapi", "Postgres"].map((plural) => ({
    name: `a plural that is a file of its own folder: ${plural}`,
    schema: { title: `Filed${plural}`, ...object({ label: string }) },
    plural,
  })),
];

// Names a generated module uses, and that a resource may have all the same,
// because no module uses one where the record is in scope: what the routes
// import (they never name the record), what a `derive` lists (macros, which
// are looked up apart from types), a type parameter of a function that is
// not about the record, a value the prelude gives, and `Grant`, which the
// handlers of a project with rules write by its whole path.
//
// They are the other half of the third crate below. Each was refused once,
// by a list written from every name the modules mention, and a project with
// a `Query` in it stopped generating.
const NEAR: readonly string[] = [
  ...["Query", "Uri", "HeaderMap", "HeaderValue", "IntoResponse", "OriginalUri"],
  ...["QueryRejection", "StatusCode", "State", "Body", "RawQuery", "RawPathParams"],
  ...["Debug", "Default", "Copy", "Eq", "PartialEq"],
  ...["T", "D", "A", "I", "R"],
  ...["Some", "None", "Ok", "Err"],
  ...["Arc", "Grant"],
];

const NEARLY_TAKEN: readonly Shape[] = NEAR.map((title) => ({
  name: `a record named as something a module uses elsewhere: ${title}`,
  // Every helper, so that each import a model and its neighbours can have is
  // there for the name to meet.
  schema: { title, ...object(EVERY_HELPER) },
}));

const SHAPES: readonly Shape[] = [
  {
    name: "a property named for each function a reader calls",
    schema: {
      title: "Shadow",
      ...object({ ...Object.fromEntries(CALLED.map((name) => [name, string])), ...EVERY_HELPER }),
    },
  },
  {
    // Not a helper's name: the readers of this record and of the documents
    // in it, which are named after the resource.
    name: "a property named for a reader of the resource's own",
    schema: {
      title: "Order",
      ...object({
        orderInput: string,
        parseOrderInput: string,
        orderLine: string,
        lines: { type: "array", items: object({ orderLine: string, sku: string }) },
        line: object({ a: string }),
      }),
    },
  },
  {
    name: "a record wider than `json!` compiles",
    schema: {
      title: "Wide",
      ...object(
        Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`field${index}`, string])),
      ),
    },
  },
  {
    name: "a name that starts with a digit",
    schema: { title: "3D Model", ...object({ label: string }) },
  },
  // `as` is kept too, and is the plural of `A`, which is among the names
  // below: one module to a name in this crate.
  ...["Type", "Self"].map((plural) => ({
    name: `a plural Rust keeps: ${plural}`,
    schema: { title: `Kept${plural}`, ...object({ label: string }) },
    plural,
  })),
  {
    name: "a nested type named as an import is",
    schema: { title: "Lazy", ...object({ lock: object({ held: string }) }) },
  },
  {
    name: "two paths that spell one reader",
    schema: {
      title: "Reader",
      ...object({ a: object({ b: object({ c: string }) }), ab: object({ c: string }) }),
    },
  },
  {
    name: "a reader named as a helper is",
    schema: { title: "Kind", ...object({ of: object({ c: string }) }) },
  },
  {
    name: "a pattern named as a helper's constant is",
    schema: {
      title: "Max",
      ...object({ safeInteger: { type: "string", pattern: "^a" }, count: { type: "integer" } }),
    },
  },
  {
    name: "text Rust source cannot hold as itself",
    schema: {
      title: "Odd",
      description: `${SAID}\n${MARKDOWN}`,
      ...object(
        {
          [NAMED]: { type: "string", description: SAID },
          // The server's own, so that the input's comment names it.
          [`${NAMED}Stamp`]: { type: "string", readOnly: true, default: ODD },
          choice: { enum: [OPTION, `${OPTION}2`], description: MARKDOWN },
          mixed: { enum: [OPTION, 1] },
          stated: { type: "string", default: ODD },
          inner: object({ [NAMED]: { type: "string", description: `- ${SAID}` } }),
        },
        [NAMED, "choice", "mixed", "inner"],
      ),
    },
  },
  {
    name: "lists of lists past what clippy calls simple",
    schema: {
      title: "Grid",
      ...object(
        {
          cells: nested(6, (inner) => ({ type: "array", items: inner })),
          maybe: nested(5, (inner) => ({ type: "array", items: inner })),
        },
        ["cells"],
      ),
    },
  },
  {
    name: "every rule a list and a text can be held to",
    schema: {
      title: "Ruled",
      ...object({
        tags: { type: "array", items: { type: "boolean" }, minItems: 1, maxItems: 3 },
        mail: { type: "string", format: "email", minLength: 3, maxLength: 80, pattern: "^a" },
      }),
    },
  },
  {
    // Nothing here reads a body, so nothing in the model is held as JSON, and
    // the type of the document under `value` is `StockValue`: an import of
    // `serde_json::Value` decided by that spelling was one nothing used.
    name: "a type with `Value` in its name, and no value held as JSON",
    schema: { title: "Stock", ...object({ value: object({ amount: { type: "integer" } }) }) },
    operations: ["list", "read"],
  },
  {
    name: "a resource with `Value` in its name, and an option",
    schema: { title: "KeyValue", ...object({ status: { enum: ["open", "shut"] } }) },
    operations: ["list", "read", "delete"],
  },
  {
    // As deep as a record is described: see `MAX_JSON_DEPTH` in the emitter.
    name: "documents as deep as a description goes",
    schema: {
      title: "Nest",
      ...object({ inner: nested(47, (inner) => object({ a: inner })) }),
    },
  },
  {
    // The deepest the generator writes, of each kind: see `MAX_TYPE_DEPTH`.
    // Without a description, which is refused well before this.
    name: "documents and lists as deep as are generated",
    schema: {
      title: "Deepest",
      ...object({
        documents: nested(100, (inner) => object({ a: inner })),
        lists: nested(33, (inner) => ({ type: "array", items: inner })),
        both: nested(20, (inner) => ({
          type: "array",
          items: { ...object({ a: inner }, []), type: ["object", "null"] },
        })),
      }),
    },
    openapi: false,
  },
  ...NAMED_AS_A_FILE,
  ...NEARLY_TAKEN,
];

type Written = Readonly<{
  shape: string;
  module: string;
  ok: boolean;
  files: readonly SourceFile[];
  problems: readonly string[];
}>;

/** A schema as the file the generator reads, under the crate and out of the way of its sources. */
const schemaFile = async (crate: ScratchCrate, name: string, schema: Json): Promise<string> => {
  const path = `schemas/${name}.json`;

  // `JSON.stringify` writes half a surrogate pair as its escape, so the file
  // is the valid JSON a schema with one in it is.
  await crate.write([{ path, content: JSON.stringify(schema) }]);

  return join(crate.root, path);
};

/** One run of the generator for a resource on its own: its files, under the folder it names itself. */
const generated = async (crate: ScratchCrate, shape: Shape, index: number): Promise<Written> => {
  const outcome = await generateResource({
    schemaPath: await schemaFile(crate, `shape-${index}`, shape.schema),
    schemaLibrary: "json-schema",
    server: { api: "axum", database: "postgres" },
    openapi: shape.openapi ?? true,
    outDir: join(crate.root, "src"),
    ...(shape.plural === undefined ? {} : { plural: shape.plural }),
    ...(shape.operations === undefined ? {} : { operations: shape.operations }),
  });

  return outcome.kind === "failed"
    ? {
        shape: shape.name,
        module: "",
        ok: false,
        files: [],
        // What stopped it, and not what it remarked on by the way.
        problems: outcome.diagnostics
          .filter((diagnostic) => diagnostic.severity === "error")
          .map((diagnostic) => diagnostic.message),
      }
    : {
        shape: shape.name,
        module: outcome.value.folder,
        ok: true,
        files: outcome.value.files,
        problems: [],
      };
};

const has = (run: Written, file: string): boolean =>
  run.files.some((written) => written.path === file);

/** How many times the test every example module carries ran and passed. */
const examplesPassed = (output: string): number =>
  output.match(/example::tests::the_reader_accepts_both_bodies \.\.\. ok/g)?.length ?? 0;

describe("schemas that once did not build, in Rust", () => {
  it(
    "compile with warnings denied, and pass the tests they generate",
    async () => {
      const crate = await scratchCrate("shapes");
      const runs = await Promise.all(SHAPES.map((shape, index) => generated(crate, shape, index)));

      // Each is generated and not refused: a shape that was refused would
      // compile by having nothing in it.
      expect(runs.filter((run) => !run.ok).map((run) => [run.shape, run.problems])).toEqual([]);
      expect(runs.filter((run) => !has(run, "postgres.rs")).map((run) => run.shape)).toEqual([]);
      expect(new Set(runs.map((run) => run.module)).size).toBe(SHAPES.length);
      // The folders that are themselves what is under test.
      expect(runs.map((run) => run.module)).toEqual(
        expect.arrayContaining([
          ...["_3_d_models", "as_", "type_", "self_"],
          ...["routes", "handlers", "model", "example", "repository", "openapi", "postgres"],
        ]),
      );

      await crate.write([
        ...runs.flatMap((run) =>
          run.files.map((file) => ({ ...file, path: `src/${run.module}/${file.path}` })),
        ),
        declaring(runs.map((run) => run.module)),
      ]);

      const checked = await crate.cargo(CLIPPY);

      expect(complaintsOf(checked.output).slice(0, 40)).toEqual([]);
      expect(checked.code).toBe(0);

      // What each module generates to test itself: that its reader accepts
      // its own example, and that the JSON it holds as text is JSON. And no
      // description is run as the code a fence in it would have been.
      const tested = await crate.cargo(["test", "--offline"]);

      expect(complaintsOf(tested.output).slice(0, 40)).toEqual([]);
      expect(tested.output).not.toMatch(/test result: FAILED/);
      // All have an example but the one whose text is held to a pattern,
      // which none is made for (the generator says so), and the two that
      // read no body, which have no use for one.
      expect(
        runs
          .filter((run) => !has(run, "example.rs"))
          .map((run) => run.module)
          .sort(),
      ).toEqual(["key_values", "ruleds", "stocks"]);
      expect(examplesPassed(tested.output)).toBe(SHAPES.length - 3);
      expect(tested.code).toBe(0);
    },
    SLOW,
  );
});

// ---- A project -----------------------------------------------------------------

type Entry = Readonly<{ name: string; plural?: string; schema: Json }>;

// Plurals that are somebody else's name where an app is written: a crate the
// app reads from (`time`, `serde_json`), a module it imports (`header`, where
// callers are identified), the root of every path (`std`, `core`), and words
// Rust keeps for a path's own parts. A resource's module brought into the
// app's scope under such a name took that name's place, and nothing in the
// app compiled; it is named by its whole path instead.
const SOMEBODY_ELSES = [
  ...["Time", "Std", "Core", "Axum", "Serde", "Sqlx", "Serde Json", "Header", "Tokio", "Uuid"],
  ...["Crate", "Super", "Self"],
];

const PROJECT: readonly Entry[] = [
  ...SOMEBODY_ELSES.map((plural) => ({
    name: `Named${plural.replaceAll(" ", "")}`,
    plural,
    schema: object({ label: string }),
  })),
  // `src/resources/resources`: a module of the name of the folder a project
  // keeps its resources in, which is the default one.
  { name: "Resource", schema: object({ label: string }) },
  // And the two kinds of module inside one of its own name that a resource
  // generated on its own has, here under a project's lints too.
  { name: "Route", schema: object({ label: string }) },
  { name: "FiledModel", plural: "Model", schema: object({ label: string }) },
  ...NEAR.map((name) => ({ name, schema: object(EVERY_HELPER) })),
];

const PROJECT_FOLDERS = [
  ...["time", "std", "core", "axum", "serde", "sqlx", "serde_json", "header", "tokio", "uuid"],
  ...["crate_", "super_", "self_", "resources", "routes", "model"],
];

describe("a project of resources whose names are somebody else's too", () => {
  it(
    "compiles with warnings denied, under the app that mounts them, and passes its tests",
    async () => {
      const crate = await scratchCrate("shapes-project");
      const schemas = await Promise.all(
        PROJECT.map((entry, index) => schemaFile(crate, `resource-${index}`, entry.schema)),
      );
      // What `formation sync` does with a project's config file: every
      // resource, the module that declares them, and the app. The paths are
      // the ones a Rust project is created with.
      const outcome = await generateProject(
        {
          server: {
            api: "axum",
            db: "postgres",
            // With rules: a resource's handlers then take the app's access
            // types, and the app imports what it reads a caller's proof with.
            auth: "client-certificate",
            out: "src/resources",
            app: "src/app.rs",
            openapi: "/openapi.json",
          },
          resources: PROJECT.map((entry, index) => ({
            schema: schemas[index] ?? "",
            name: entry.name,
            ...(entry.plural === undefined ? {} : { plural: entry.plural }),
            access: { list: "anyone", read: "signed-in", write: ["maintainer"] },
          })),
        },
        crate.root,
      );

      expect(
        outcome.diagnostics
          .filter((diagnostic) => diagnostic.severity === "error")
          .map((diagnostic) => diagnostic.message),
      ).toEqual([]);

      const files = outcome.kind === "ok" ? outcome.value.files : [];
      const contentOf = (path: string): string =>
        files.find((file) => file.path === path)?.content ?? "";

      // Every resource is there to be compiled, under the folder its plural
      // names, and the two files only a project has.
      expect(
        PROJECT_FOLDERS.filter((folder) => contentOf(`src/resources/${folder}/handlers.rs`) === ""),
      ).toEqual([]);
      expect(files.filter((file) => file.path.endsWith("/handlers.rs"))).toHaveLength(
        PROJECT.length,
      );
      expect(contentOf("src/app.rs")).toContain("crate::resources::time::routes::");
      expect(contentOf("src/resources/mod.rs")).toContain("pub mod resources;");
      // Rules reach the handlers, and `Grant` is a record among them.
      expect(contentOf("src/resources/grants/handlers.rs")).toContain("crate::app::Grant::");

      await crate.write([
        ...files,
        // The rest of a project's crate is its template's and is not generated.
        { path: "src/lib.rs", content: "pub mod app;\npub mod resources;\n" },
      ]);

      const checked = await crate.cargo(CLIPPY);

      expect(complaintsOf(checked.output).slice(0, 40)).toEqual([]);
      expect(checked.code).toBe(0);

      const tested = await crate.cargo(["test", "--offline"]);

      expect(complaintsOf(tested.output).slice(0, 40)).toEqual([]);
      expect(tested.output).not.toMatch(/test result: FAILED/);
      expect(examplesPassed(tested.output)).toBe(PROJECT.length);
      expect(tested.code).toBe(0);
    },
    SLOW,
  );
});

// ---- A list that can be followed ----------------------------------------------
//
// A followed list is written with more names: a body, a gate, a clock, a turn.
// Most are written by their whole paths, or are named after the resource, so
// that a record may still be called them. These are the ones that look taken
// and are not: what the routes import (`Method`, `Body`, `Extension`), what
// the handlers reach by a path (`Semaphore`, `Receiver`, `Drop`, `Pin`), and
// the words the types of a followed list are made of. Each is a resource whose
// list is followed, under an app that asks who is calling and puts reads on
// record, and again on its own, where its handlers declare what an app would.
// The three a followed resource is refused are held with the others below.

const FOLLOWED_NEAR: readonly string[] = [
  ...["Method", "Body", "Extension", "Frame", "Semaphore", "Receiver", "Drop", "Default", "Pin"],
  ...["Poll", "Turn", "Turned", "Turns", "Events", "Followers", "Next", "Place", "Clock"],
  ...["Follow", "FollowQuery", "FollowProblem", "Allow", "Lapse", "Gate"],
];

/** A record a list can be followed of: it says when it was made. */
const STAMPED: Json = object({
  label: string,
  createdAt: { type: "string", format: "date-time", readOnly: true },
});

describe("followed lists of resources named as something a followed module uses elsewhere", () => {
  it(
    "compile with warnings denied, under an app and each on its own",
    async () => {
      const crate = await scratchCrate("shapes-followed");
      const schemas = await Promise.all(
        FOLLOWED_NEAR.map((title, index) =>
          schemaFile(crate, `followed-${index}`, { title, ...STAMPED }),
        ),
      );
      const project = await generateProject(
        {
          server: {
            api: "axum",
            db: "postgres",
            auth: "oidc",
            out: "src/resources",
            app: "src/app.rs",
            openapi: "/openapi.json",
            audit: "reads-and-writes",
          },
          resources: schemas.map((schema) => ({
            schema,
            access: { read: ["reader"], write: "signed-in" },
            follow: true,
          })),
        },
        crate.root,
      );

      expect(
        project.diagnostics
          .filter((diagnostic) => diagnostic.severity === "error")
          .map((diagnostic) => diagnostic.message),
      ).toEqual([]);

      const alone = await Promise.all(
        schemas.map((schemaPath) =>
          generateResource({
            schemaPath,
            schemaLibrary: "json-schema",
            server: { api: "axum", database: "postgres" },
            openapi: true,
            outDir: join(crate.root, "src"),
            follow: true,
          }),
        ),
      );

      expect(
        alone.flatMap((outcome) =>
          outcome.diagnostics
            .filter((diagnostic) => diagnostic.severity === "error")
            .map((diagnostic) => diagnostic.message),
        ),
      ).toEqual([]);

      const modules = alone.flatMap((outcome, index) =>
        outcome.kind === "ok" ? [{ module: `alone_${index}`, files: outcome.value.files }] : [],
      );
      const projected = project.kind === "ok" ? project.value.files : [];

      // Every one is there to be compiled, both ways.
      expect(projected.filter((file) => file.path.endsWith("/handlers.rs"))).toHaveLength(
        FOLLOWED_NEAR.length,
      );
      expect(modules).toHaveLength(FOLLOWED_NEAR.length);
      expect(
        modules.filter(
          ({ files }) =>
            !files.some(
              (file) =>
                file.path === "handlers.rs" && file.content.includes("pub struct Following {"),
            ),
        ),
      ).toEqual([]);

      await crate.write([
        ...projected,
        ...modules.flatMap(({ module, files }) =>
          files.map((file) => ({ ...file, path: `src/${module}/${file.path}` })),
        ),
        {
          path: "src/lib.rs",
          content: [
            "pub mod app;",
            "pub mod resources;",
            ...modules.map(({ module }) => `pub mod ${module};`),
            "",
          ].join("\n"),
        },
      ]);

      const checked = await crate.cargo(CLIPPY);

      expect(complaintsOf(checked.output).slice(0, 40)).toEqual([]);
      expect(checked.code).toBe(0);
    },
    SLOW,
  );
});

// ---- The names a resource is refused ---------------------------------------------

/** A name no emitter has a use for: what the sample record is generated as, and then respelled from. */
const STAND_IN = "Zyx";

/** One that is as free, which the record is respelled to as well: it has to build, or nothing below says anything. */
const CONTROL = "Qux";

// A record that reaches every part of a model: each helper, a pattern, a
// field that may be left out or null, and a value with no type. So that
// every name a module imports or declares is there to be met.
const FULL: Json = object(
  {
    ...EVERY_HELPER,
    aCode: { type: "string", pattern: "^[a-z]" },
    aReminder: { type: ["string", "null"], format: "date-time" },
    aPayload: {},
  },
  [...Object.keys(EVERY_HELPER), "aCode"],
);

type Settled =
  | Readonly<{ kind: "built"; modules: readonly string[]; rounds: number }>
  | Readonly<{ kind: "stuck"; output: string }>;

/**
 * The modules of a crate that build, found by taking out the ones that do
 * not until what is left does.
 *
 * Round by round, because the compiler works in stages and stops at the
 * first that fails: a name defined twice is reported when names are resolved,
 * and a type used as the wrong thing only once every name has resolved. So
 * one build of all of them names the modules that fail soonest and says
 * nothing yet of the others, which are not thereby sound.
 */
const building = async (
  crate: ScratchCrate,
  modules: readonly string[],
  rounds = 1,
): Promise<Settled> => {
  await crate.write([declaring(modules)]);

  const checked = await crate.cargo(["check", "--offline", "--message-format", "short"]);

  if (checked.code === 0) return { kind: "built", modules, rounds };

  const broken = new Set(
    [...checked.output.matchAll(/src[\\/](\w+)[\\/]\w+\.rs:\d+:\d+: error/g)].map(
      ([, module = ""]) => module,
    ),
  );

  // A failure that names no module would be gone round for ever.
  return broken.size === 0
    ? { kind: "stuck", output: checked.output }
    : building(
        crate,
        modules.filter((module) => !broken.has(module)),
        rounds + 1,
      );
};

describe("the names a resource is refused in Rust", () => {
  it("are refused by the generator, which says how to call the resource something else", async () => {
    const crate = await scratchCrate("shapes-refused");
    const refused = await generated(
      crate,
      { name: "refused", schema: { title: "Option", ...object({ label: string }) } },
      0,
    );

    expect(refused.ok).toBe(false);
    expect(refused.problems).toEqual([
      'A Rust module cannot declare a type named "Option" beside the types it uses of that name. Choose another with --name (or "name" in a project\'s config).',
    ]);
  });

  it(
    "each fail to build as the name of a record, and a name that is nobody's builds",
    async () => {
      const crate = await scratchCrate("shapes-taken");
      // Generated under a name that is free, since under one of these it is
      // refused, and then given each of them: the record's type, and every
      // type named after it, as the generator would have named them.
      const sample = await generated(
        crate,
        { name: "the sample", schema: { title: STAND_IN, ...FULL } },
        0,
      );

      expect(sample.problems).toEqual([]);
      expect(sample.files.map((file) => file.path)).toEqual(
        expect.arrayContaining(["model.rs", "handlers.rs", "repository.rs", "postgres.rs"]),
      );

      const names = [...TAKEN_TYPE_NAMES, CONTROL];
      const moduleOf = (name: string): string => `named_${names.indexOf(name)}`;

      // Each of the names is one, and the list is not empty: the kinds the
      // hunt for them found, one of each.
      expect(new Set(names).size).toBe(names.length);
      expect(names).toEqual(
        expect.arrayContaining([
          "Option",
          "Deserialize",
          "MutexGuard",
          "E",
          "F",
          "Clone",
          "Pattern",
        ]),
      );

      await crate.write(
        names.flatMap((name) =>
          sample.files.map((file) => ({
            path: `src/${moduleOf(name)}/${file.path}`,
            content: file.content.replaceAll(STAND_IN, name),
          })),
        ),
      );

      const settled = await building(crate, names.map(moduleOf));

      expect(settled.kind === "stuck" ? settled.output.slice(0, 4000) : "").toBe("");
      // The one free name is all that builds. A refused name among these is
      // one a resource could have had.
      expect(
        names.filter(
          (name) => settled.kind === "built" && settled.modules.includes(moduleOf(name)),
        ),
      ).toEqual([CONTROL]);
    },
    SLOW,
  );

  // The names a followed resource is refused besides (`FOLLOWED_TYPE_NAMES`),
  // which a resource nobody follows may have. Held to the compiler the same
  // way, for the ones a resource generated on its own declares in its handlers.
  // `Allowed` is declared only where callers are asked who they are, which is a
  // project, and a project cannot be respelled a module at a time: that the
  // modules of one use the name is read out of them (`names.test.ts`).
  it(
    "each fail to build as the name of a followed record, the ones a resource on its own declares",
    async () => {
      const crate = await scratchCrate("shapes-followed-taken");
      const outcome = await generateResource({
        schemaPath: await schemaFile(crate, "followed-sample", { title: STAND_IN, ...STAMPED }),
        schemaLibrary: "json-schema",
        server: { api: "axum", database: "postgres" },
        openapi: true,
        outDir: join(crate.root, "src"),
        follow: true,
      });
      const files = outcome.kind === "ok" ? outcome.value.files : [];

      expect(outcome.kind).toBe("ok");

      const declared = FOLLOWED_TYPE_NAMES.filter((name) => name !== "Allowed");
      const names = [...declared, CONTROL];
      const moduleOf = (name: string): string => `named_${names.indexOf(name)}`;

      expect(declared).toEqual(["Elapsed", "FollowClock"]);

      await crate.write(
        names.flatMap((name) =>
          files.map((file) => ({
            path: `src/${moduleOf(name)}/${file.path}`,
            content: file.content.replaceAll(STAND_IN, name),
          })),
        ),
      );

      const settled = await building(crate, names.map(moduleOf));

      expect(settled.kind === "stuck" ? settled.output.slice(0, 4000) : "").toBe("");
      expect(
        names.filter(
          (name) => settled.kind === "built" && settled.modules.includes(moduleOf(name)),
        ),
      ).toEqual([CONTROL]);

      // And refused by the generator, of a followed resource alone.
      const refused = (follow: boolean): Promise<readonly string[]> =>
        schemaFile(crate, "followed-refused", { title: "Elapsed", ...STAMPED })
          .then((schemaPath) =>
            generateResource({
              schemaPath,
              schemaLibrary: "json-schema",
              server: { api: "axum", database: "postgres" },
              outDir: join(crate.root, "src"),
              ...(follow ? { follow: true } : {}),
            }),
          )
          .then((made) =>
            made.diagnostics
              .filter((diagnostic) => diagnostic.severity === "error")
              .map((diagnostic) => diagnostic.message),
          );

      expect(await refused(true)).toEqual([
        '"follow" cannot be set for a resource called "Elapsed" in a Rust project: the modules generated for a followed list already use that name for something else. Choose another "name" in the project\'s config, or leave "follow" out.',
      ]);
      expect(await refused(false)).toEqual([]);
    },
    SLOW,
  );
});
