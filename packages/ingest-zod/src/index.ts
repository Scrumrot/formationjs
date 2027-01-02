import { createRequire } from "node:module";
import { basename, extname } from "node:path";
import { pathToFileURL } from "node:url";

import type { AskValidator, Diagnostic, FormIR, Outcome } from "@formationjs/core";
import { failed } from "@formationjs/core";
import type { JsonSchemaIngestOptions } from "@formationjs/ingest-json-schema";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { createJiti } from "jiti";

/**
 * A module exporting a Zod schema → FormIR.
 *
 * Structure comes from Zod's own JSON Schema export, then through the JSON
 * Schema ingest (docs/plan.md §4). Two details carry most of the weight:
 *
 * 1. The export is produced by the *user's* copy of zod, resolved from their
 *    schema file — never one bundled here. A schema built by zod 4.1 handed to
 *    a zod 4.6 `toJSONSchema` is the dual-package hazard: `instanceof` checks
 *    miss and internals drift. It also means this package has no zod dependency
 *    to fall out of step with the user's.
 * 2. What JSON Schema cannot say (refinements, transforms, custom messages) is
 *    not lost, because the generated form does not validate against the JSON
 *    Schema: it imports the original Zod schema and parses with that.
 */

export type ZodIngestOptions = Readonly<{
  /** Which export holds the schema. Defaults to the default export, then the only schema export. */
  exportName?: string;
  /** Overrides the name derived from the export. */
  name?: string;
  /** Set where the schema is read as a resource and not as one form: see `JsonSchemaIngestOptions`. */
  record?: true;
}>;

export type ZodIngestResult = Readonly<{
  form: FormIR;
  /** The export the schema was found under; `"default"` for a default export. */
  exportName: string;
  /**
   * The schema itself, asked about a value: what `form` could not carry (a
   * refinement, a format the IR has no name for) it still enforces, and
   * whoever makes a value up from `form` can check it here before relying on
   * it.
   */
  askValidator: AskValidator;
}>;

type Loaded = Readonly<Record<string, unknown>>;

type ZodLike = Readonly<{ toJSONSchema?: (schema: unknown, options: unknown) => unknown }>;

const error = (message: string, source: string): Diagnostic => ({
  severity: "error",
  code: "schema/unreadable",
  message,
  source,
});

/**
 * Duck-typed: a schema built by the user's zod is not an `instanceof` anything
 * this process imported. Zod 4 schemas carry a `def` payload and `safeParse`.
 */
const isZodSchema = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Readonly<{ safeParse?: unknown }>).safeParse === "function" &&
  typeof (value as Readonly<{ def?: unknown }>).def === "object";

type Parsed = Readonly<{
  success: boolean;
  error?: Readonly<{
    issues?: readonly Readonly<{ path?: readonly PropertyKey[]; message?: unknown }>[];
  }>;
}>;

/**
 * A schema as something that can be asked about a value.
 *
 * The `try` is the reason this is a function. A schema with an asynchronous
 * refinement cannot answer `safeParse` and says so by throwing, and that is
 * an answer here like any other: "could not be asked".
 */
const asking =
  (schema: unknown): AskValidator =>
  (value) => {
    try {
      const parsed = (schema as Readonly<{ safeParse: (value: unknown) => Parsed }>).safeParse(
        value,
      );

      return parsed.success
        ? []
        : (parsed.error?.issues ?? []).map((issue) => ({
            path: (issue.path ?? []).map(String),
            message: typeof issue.message === "string" ? issue.message : "Invalid",
          }));
    } catch {
      return undefined;
    }
  };

type Picked =
  | Readonly<{ kind: "found"; exportName: string; schema: unknown }>
  | Readonly<{ kind: "missing"; message: string }>;

const pickExport = (module: Loaded, requested: string | undefined): Picked => {
  const named = Object.entries(module).filter(
    ([name, value]) => name !== "default" && isZodSchema(value),
  );
  const names = named.map(([name]) => name);
  const listed = names.length === 0 ? "none" : names.join(", ");

  if (requested !== undefined) {
    return isZodSchema(module[requested])
      ? { kind: "found", exportName: requested, schema: module[requested] }
      : {
          kind: "missing",
          message: `Export "${requested}" is not a Zod schema. Schema exports found: ${listed}.`,
        };
  }
  if (isZodSchema(module["default"])) {
    return { kind: "found", exportName: "default", schema: module["default"] };
  }

  const only = named[0];

  return named.length === 1 && only !== undefined
    ? { kind: "found", exportName: only[0], schema: only[1] }
    : {
        kind: "missing",
        message:
          named.length === 0
            ? "The module exports no Zod schema."
            : `The module exports ${named.length} Zod schemas; pick one with --export. Found: ${listed}.`,
      };
};

type OverrideContext = Readonly<{
  zodSchema: Readonly<{
    _zod?: Readonly<{ def?: Readonly<{ type?: unknown; coerce?: unknown }> }>;
    safeParse?: (value: unknown) => Readonly<{ success: boolean; data?: unknown }>;
  }>;
  // Zod's `override` hook works by mutating this object in place; there is no
  // return value to use instead. This is the one sanctioned mutation in the
  // package, and it is confined to an object Zod created for that purpose.
  jsonSchema: Record<string, unknown>;
}>;

const CHECKED_FORMATS: readonly unknown[] = ["email", "uri", "uuid", "date", "date-time"];

const CHECK_NAMES: readonly unknown[] = [
  "starts_with",
  "ends_with",
  "includes",
  "lowercase",
  "uppercase",
  "regex",
];

type Filled = Readonly<{ kind: "filled"; value: unknown }> | Readonly<{ kind: "unasked" }>;

/**
 * What a schema makes of a value that is not there, where it accepts that.
 *
 * Asked of the validator and not read off its parts: `.default()`,
 * `.prefault()`, `.optional()` and `.catch()` can be laid over each other in
 * any order, and only running them says which one answers. A schema that
 * cannot be asked (an asynchronous refinement throws) or that refuses a
 * missing value leaves the description as Zod wrote it. So does one that
 * answers with what JSON has no plain word for (a `Date`, an object): Zod
 * writes those into a document its own way, and only text, a number, a
 * boolean and null are the same thing in both.
 */
const missing = (schema: OverrideContext["zodSchema"]): Filled => {
  try {
    const parsed = schema.safeParse?.(undefined);

    return parsed?.success === true &&
      (parsed.data === undefined ||
        parsed.data === null ||
        ["string", "number", "boolean"].includes(typeof parsed.data))
      ? { kind: "filled", value: parsed.data }
      : { kind: "unasked" };
  } catch {
    return { kind: "unasked" };
  }
};

/** What every keyword of formation's own begins with, as the JSON Schema ingest reads one. */
const OURS = "x-formation-";

/** The keyword a schema says a field's moves under. */
const MOVES = "x-formation-moves";
const UNIQUE = "x-formation-unique";

/**
 * Whether a value is an object as a document holds one: made by `{}`, or with
 * no prototype at all. Asked of the prototype's own prototype and not of
 * `Object.prototype`, since the module that made the value may have been run
 * with another copy of it.
 */
const isPlain = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === null || Object.getPrototypeOf(prototype) === null;
};

/** What a value that JSON drops is called, in a message, or nothing for one it keeps. */
const dropped = (value: unknown): string | undefined =>
  value === undefined
    ? "undefined"
    : typeof value === "function"
      ? "a function"
      : typeof value === "symbol"
        ? "a symbol"
        : undefined;

/**
 * The moves a schema's metadata says, as something JSON holds without changing
 * what they say.
 *
 * Metadata takes any value, and Zod writes its JSON Schema through JSON
 * (`JSON.parse(JSON.stringify(...))`), which has no form for some of them and
 * says nothing when it meets one. A `Map` becomes `{}`, and `{}` is a state
 * with no moves at all: every change of the word a 409, and the table its
 * author wrote dropped unsaid. A key that is a symbol is left out with its
 * list, and so is a word whose list is `undefined`, which is what a name that
 * is misspelt gives (`{ draft: LISTS.submited }`): a record then never leaves
 * that word. A function is left out whole, and the keyword with it, so the
 * field is no state and anybody changes it to anything.
 *
 * Each is replaced here, while the value is still what was written, by text
 * that says what it was. Text is not an object of lists, so the ingest that
 * reads the document refuses it as it refuses any other value of the wrong
 * shape, in its own words and with the text in them (`schema/keyword-unusable`).
 * What JSON keeps is handed on untouched: a plain object, frozen or with no
 * prototype, and anything else a document could hold, right or wrong.
 *
 * Of the fields a unique value is unique within as well (`x-formation-unique`):
 * that is a list or `true`, and text is neither.
 *
 * Of these two alone. The other two a schema's author writes are one word
 * each, and a wrong word of either is already refused. Only what JSON drops is
 * replaced under those, and under one that is misspelt (`override`): a keyword
 * that is gone is refused by nobody.
 */
const kept = (said: unknown): unknown => {
  const named = dropped(said);

  if (named !== undefined) return named;
  // A list is refused by what reads the document, which shows what it holds.
  if (typeof said !== "object" || said === null || Array.isArray(said)) return said;

  if (!isPlain(said)) {
    const made: unknown = (said as Readonly<{ constructor?: unknown }>).constructor;
    const name = typeof made === "function" ? made.name : "";

    return name === "" ? "an object that is not a plain one" : `an instance of ${name}`;
  }

  // One that is not enumerable is no key of a table, and nobody wrote it: the
  // table a module exports (`import * as MOVES from "./moves.mjs"`) has one.
  if (
    Object.getOwnPropertySymbols(said).some((key) =>
      Object.prototype.propertyIsEnumerable.call(said, key),
    )
  ) {
    return "an object with a key that is a symbol";
  }

  // A word whose list JSON would drop keeps its place, with what is no list.
  return Object.fromEntries(
    Object.entries(said).map(([word, listed]) => [word, dropped(listed) ?? listed]),
  );
};

const override = (context: OverrideContext): void => {
  const target = context.jsonSchema;
  const def = context.zodSchema._zod?.def;

  // `undefined` is the keyword not said: `.meta({ "x-formation-moves": undefined })`.
  Object.entries(target)
    .filter(([keyword, said]) => keyword.startsWith(OURS) && said !== undefined)
    .forEach(([keyword, said]) => {
      const named = dropped(said);

      // In a list, since text would be read as the word these hold: a resource
      // called "a function".
      target[keyword] =
        keyword === MOVES || keyword === UNIQUE ? kept(said) : named === undefined ? said : [named];
    });

  // Zod describes `.catch()` by writing the caught value over `default`. A
  // default is read here as what a missing value becomes, and under
  // `.default("draft").catch("void")` that is "draft": the catch only answers
  // for a value that is there and wrong. Read as Zod writes it, a record's
  // state would start at the word a broken value falls back to
  // (`x-formation-moves`), and a form would open on it.
  if (def?.type === "catch") {
    const filled = missing(context.zodSchema);

    if (filled.kind === "filled" && filled.value === undefined) delete target["default"];
    if (filled.kind === "filled" && filled.value !== undefined) target["default"] = filled.value;
  }

  // `z.date()` has no JSON Schema form. Marking it lets the JSON Schema ingest
  // produce a date field whose value is a `Date`, where the default
  // ("unrepresentable") would have dropped the field to an untyped blob.
  //
  // It is marked `format: "date"` and not "date-time" on purpose, although a
  // `Date` is an instant: `format` is what a form picks its control by, and a
  // `z.date()` field has always drawn a date picker. Storage does not read the
  // format for such a field. It reads the marker (see db-postgres `isInstant`).
  if (def?.type === "date") {
    target["type"] = "string";
    target["format"] = "date";
    target["x-formation-date"] = "object";
    // `z.coerce.date()` is the same kind of schema with one flag set, and the
    // flag decides whether a JSON body can satisfy it: coercing, it accepts ISO
    // text; not coercing, it accepts a `Date` and so nothing a request carries.
    // A second marker rather than a second value of the first, so that the
    // first keeps meaning exactly what it meant.
    if (def.coerce === true) target["x-formation-coerce"] = true;
  }
  // Zod restates each built-in format as a regex beside `format`. Of the ones
  // formation checks itself, the copy is noise in the IR. Of any other it is
  // the only statement of the rule there is for whatever is not checked with
  // the real schema: a service in Rust, an example.
  if (CHECKED_FORMATS.includes(target["format"])) delete target["pattern"];
  // And these are no formats, but Zod's names for its own checks.
  if (CHECK_NAMES.includes(target["format"])) delete target["format"];
  // `z.int()` documents the float-safe range as bounds; they are not limits
  // anyone chose.
  if (target["maximum"] === Number.MAX_SAFE_INTEGER) delete target["maximum"];
  if (target["minimum"] === Number.MIN_SAFE_INTEGER) delete target["minimum"];
};

/** The user's own zod, resolved from where their schema file lives. */
const loadUserZod = async (
  jiti: ReturnType<typeof createJiti>,
  schemaFile: string,
): Promise<ZodLike | undefined> => {
  try {
    const resolved = createRequire(pathToFileURL(schemaFile)).resolve("zod");
    const module = await jiti.import<Readonly<{ z?: ZodLike }> & ZodLike>(
      pathToFileURL(resolved).href,
    );

    return module.z ?? module;
  } catch {
    return undefined;
  }
};

type Described =
  Readonly<{ kind: "ok"; document: unknown }> | Readonly<{ kind: "threw"; message: string }>;

/** One side of the schema as JSON Schema. Zod refuses by throwing, so that is caught here, once. */
const describe = (
  toJsonSchema: NonNullable<ZodLike["toJSONSchema"]>,
  schema: unknown,
  io: "input" | "output",
): Described => {
  try {
    return { kind: "ok", document: toJsonSchema(schema, { io, unrepresentable: "any", override }) };
  } catch (cause) {
    return { kind: "threw", message: cause instanceof Error ? cause.message : String(cause) };
  }
};

/**
 * The schema's own fields that every value the validator *returns* has.
 *
 * Read with the same ingest as the input side, so that a root that is not a
 * plain object (an intersection, a reference) is resolved by one rule on both
 * sides. An output side that cannot be read names no fields: the input side is
 * the reading every generator is built on, and this one only refines it.
 */
const presentInOutput = (
  document: unknown,
  ingestOptions: JsonSchemaIngestOptions,
): readonly string[] => {
  const outcome = fromJsonSchema(document, ingestOptions);

  return outcome.kind === "failed"
    ? []
    : outcome.value.fields.filter((field) => !field.optional).map((field) => field.path[0] ?? "");
};

/**
 * Marks the fields that are optional going in and always there coming out
 * (`.default()`, `.prefault()`): see `FieldNode.requiredInOutput`.
 *
 * Zod is asked, through its output-side `required` list. Inferring it from a
 * field having a default would be wrong in both directions: `.default(0)
 * .optional()` has one and stays optional, and a validator can fill a value in
 * without stating a default at all.
 */
const withOutputSide = (form: FormIR, present: readonly string[]): FormIR => ({
  ...form,
  fields: form.fields.map((field) =>
    field.optional && present.includes(field.path[0] ?? "")
      ? { ...field, requiredInOutput: true }
      : field,
  ),
});

/**
 * @param schemaFile Absolute path to the module. TypeScript is fine — it is
 *   loaded through jiti, so no build step is needed first.
 */
export const fromZodModule = async (
  schemaFile: string,
  options: ZodIngestOptions = {},
): Promise<Outcome<ZodIngestResult>> => {
  // No module cache: in a long-lived process (a watch mode, the wizard) the
  // second run must see the edited schema, not the first run's copy.
  //
  // And none on disk. The loader's is in the folder for temporary files, which
  // on a machine with several users is one they all write in, and it runs a
  // compiled copy it finds there by the module's name and text, whoever's it is.
  const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false });

  // Loading user code is a process boundary, and it can fail in ways only the
  // user can fix (a syntax error, a missing import). The failure is still
  // returned as a diagnostic so the CLI reports it like every other problem.
  const loaded = await jiti
    .import<Loaded>(pathToFileURL(schemaFile).href)
    .then((module) => ({ kind: "loaded" as const, module }))
    .catch((cause: unknown) => ({
      kind: "threw" as const,
      message: cause instanceof Error ? cause.message : String(cause),
    }));

  if (loaded.kind === "threw") {
    return failed([error(`Could not load the schema module: ${loaded.message}`, schemaFile)]);
  }

  const picked = pickExport(loaded.module, options.exportName);

  if (picked.kind === "missing") return failed([error(picked.message, schemaFile)]);

  const zod = await loadUserZod(jiti, schemaFile);

  if (zod?.toJSONSchema === undefined) {
    return failed([
      error(
        zod === undefined
          ? 'Could not resolve "zod" from the schema\'s folder. Install zod (v4) in that project.'
          : "The project's zod has no toJSONSchema(); Zod 4 or newer is required.",
        schemaFile,
      ),
    ]);
  }

  const toJsonSchema = zod.toJSONSchema;
  // `io: "input"`: a form collects what goes *into* the schema. For a
  // `.transform()` the output side is whatever the transform returns, which no
  // control can produce.
  const converted = describe(toJsonSchema, picked.schema, "input");

  if (converted.kind === "threw") {
    return failed([
      error(`Zod could not describe the schema as JSON Schema: ${converted.message}`, schemaFile),
    ]);
  }

  const ingestOptions: JsonSchemaIngestOptions = {
    // A default export has no name of its own, so the file's name stands in:
    // `profile.ts` → `ProfileForm`.
    exportedAs:
      picked.exportName === "default"
        ? basename(schemaFile, extname(schemaFile))
        : picked.exportName,
    ...(options.name === undefined ? {} : { name: options.name }),
    ...(options.record === undefined ? {} : { record: options.record }),
    source: schemaFile,
  };
  const outcome = fromJsonSchema(converted.document, ingestOptions);

  if (outcome.kind === "failed") return outcome;

  // The other side, for the one thing a stored record needs that a form does
  // not: which fields the validator fills in. A schema Zod can describe going
  // in and not coming out keeps its input-side reading, unrefined.
  const output = describe(toJsonSchema, picked.schema, "output");
  const form =
    output.kind === "ok"
      ? withOutputSide(outcome.value, presentInOutput(output.document, ingestOptions))
      : outcome.value;

  return {
    kind: "ok",
    value: { form, exportName: picked.exportName, askValidator: asking(picked.schema) },
    diagnostics: outcome.diagnostics,
  };
};
