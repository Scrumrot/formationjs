import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Access, Operation, ResourceOptions } from "@formationjs/resource";
import {
  FOLLOWED_NAMES,
  isReservedName,
  operations,
  resourceFromForm,
} from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { HELPER_FUNCTIONS, HELPER_STATICS, HELPER_TYPES } from "./helpers.js";
import type { AxumInput, AxumOutput } from "./index.js";
import { FOLLOWED_TYPE_NAMES, emitAxumResource } from "./index.js";
import { TAKEN_TYPE_NAMES, isTakenTypeName } from "./names.js";

// The names a generated module means something by, read off what is
// generated, and held against the lists that keep a schema's names off them.
//
// A list of such names is right on the day it is written. The emitters go on
// being edited after it: an import is added, a helper, a type parameter. What
// the list then lacks is a resource of that name, or a field, that no longer
// compiles, and nothing says so until somebody has one. So nothing here is
// asked about a list. The modules are generated for a resource that reaches
// every branch of every emitter, the names in them are read, and each has to
// be one the lists know. An emitter that starts using a name shows up here as
// a failing test and a line to add, on the day it starts.
//
// And the other way about. A list like that only grows, and what it holds
// that no module means anything by is a resource somebody is refused for no
// reason: a project with a `Query` in it that generated yesterday and does
// not today. So each name on the list has to be one the modules are read to
// use where the record is in scope, and an emitter that stops using a name
// shows up as a line to take out.
//
// Whether what is generated *compiles* is asked where there is a compiler:
// `examples/golden-rust/spec/subsets.test.ts`, and for these names
// `spec/shapes.test.ts` beside it, which gives a record each name refused
// here and each name that nearly is, and holds the compiler to both.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<FieldNode, "optional" | "nullable" | "readOnly" | "defaultValue" | "description">
  > = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
const untyped: FieldShape = { kind: "unsupported", reason: "no type" };

const options = (...values: readonly (string | number)[]): FieldShape => ({
  kind: "enum",
  options: values.map((value) => ({ value, label: String(value) })),
});

const object = (...fields: readonly FieldNode[]): FieldShape => ({ kind: "object", fields });

/**
 * A resource's own name in these tests: one no emitter could have written for
 * a reason of its own, so that a name with it in is the resource's and any
 * other is the module's.
 */
const NAME = "Zyx";

/**
 * A field of every kind a model holds, read every way a reader reads one, so
 * that every helper is emitted and every import is reached: a pattern, each
 * format, each kind of option, both kinds of date, a list, a document with
 * what may be left out or null inside it, a value with no type, a default,
 * and the stamps a server keeps.
 */
const EVERYTHING: readonly FieldNode[] = [
  field("label", {
    kind: "string",
    min: { value: 1 },
    max: { value: 80 },
    pattern: { value: "^[a-z]" },
  }),
  field("contact", { kind: "string", format: "email" }),
  field("site", { kind: "string", format: "url" }, { optional: true }),
  field("owner", { kind: "string", format: "uuid" }),
  field("watchers", { kind: "array", of: { kind: "string", format: "uuid" } }),
  field("count", { kind: "number", integer: true, min: { value: 0 }, max: { value: 9 } }),
  field("ratio", { kind: "number", integer: false, step: 0.5 }, { nullable: true }),
  field("urgent", { kind: "boolean" }, { optional: true }),
  field("status", options("open", "shipped"), { optional: true, defaultValue: "open" }),
  field("spelling", options("in-progress", "in_progress")),
  field("size", options(1, 2, 3)),
  field("mixed", options("auto", 1)),
  field("due", { kind: "date", time: false, encoding: "iso-string" }),
  field("placedAt", instant),
  field("remindAt", instant, { optional: true, nullable: true }),
  field("tags", { kind: "array", of: text, min: { value: 1 }, max: { value: 5 } }),
  field("lines", {
    kind: "array",
    of: object(field("sku", { kind: "string", pattern: { value: "^[A-Z]" } }), field("of", whole)),
  }),
  field(
    "address",
    object(
      field("city", text),
      field("nickname", text, { optional: true, nullable: true }),
      field("anything", untyped, { optional: true }),
    ),
  ),
  field("payload", untyped),
  field("extra", untyped, { optional: true }),
  field("note", text, { optional: true, nullable: true }),
  field("stock", whole, { optional: true, defaultValue: 0 }),
  field("createdAt", instant, { readOnly: true }),
  field("updatedAt", instant, { readOnly: true }),
];

/** Each way a record is keyed, which is what the emitters branch on beside the operations. */
const KEYS: readonly Readonly<{ fields: readonly FieldNode[]; options: ResourceOptions }>[] = [
  // A uuid the schema does not declare, added and minted by the server.
  { fields: EVERYTHING, options: {} },
  // Text the client mints.
  { fields: [field("code", text), ...EVERYTHING], options: { key: "code" } },
  // A number storage hands out.
  { fields: [field("id", whole, { readOnly: true }), ...EVERYTHING], options: {} },
  // A uuid the client mints.
  { fields: [field("id", { kind: "string", format: "uuid" }), ...EVERYTHING], options: {} },
];

/** Every subset of the operations but the empty one, which means "all of them". */
const SUBSETS: readonly (readonly Operation[])[] = Array.from(
  { length: 2 ** operations.length - 1 },
  (_, index) => operations.filter((_operation, bit) => ((index + 1) >> bit) % 2 === 1),
);

const guarded: Access = {
  list: { kind: "anyone" },
  read: { kind: "signed-in" },
  create: { kind: "roles", roles: ["maintainer"] },
  update: { kind: "roles", roles: ["maintainer"] },
  delete: { kind: "roles", roles: ["maintainer"] },
};

/**
 * What stands over a resource: nothing, as when it is generated on its own
 * and declares what it records with for itself, or a project's app module,
 * with and without rules about who may call.
 */
const SETTINGS: readonly Pick<AxumInput, "audit" | "access" | "library">[] = [
  {},
  { audit: { from: "crate::app" }, library: true },
  {
    audit: { from: "crate::app" },
    access: { from: "crate::app", challenge: "ClientCertificate", access: guarded },
    library: true,
  },
];

const emitted = (
  fields: readonly FieldNode[],
  resourceOptions: ResourceOptions = {},
  setting: Pick<AxumInput, "audit" | "access" | "library" | "audited"> = {},
  name = NAME,
): AxumOutput => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, resourceOptions);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return emitAxumResource({
    resource: outcome.value,
    schemaOrigin: "generated",
    database: "postgres",
    openapi: true,
    ...setting,
  });
};

/**
 * The keys a list that can be followed may have: a cursor has to hold one, and
 * text with no maximum length does not fit.
 */
const FOLLOWABLE = KEYS.filter(
  (key) =>
    resourceFromForm(
      { name: NAME, fields: key.fields, diagnostics: [] },
      { ...key.options, follow: true },
    ).kind !== "failed",
);

/** The ways a project stands over a followed list: as over any resource, and where its list asks who is calling and is put on record. */
const FOLLOWED_SETTINGS: readonly Pick<AxumInput, "audit" | "access" | "library" | "audited">[] = [
  ...SETTINGS,
  ...(["writes", "reads-and-writes"] as const).map((audited) => ({
    audit: { from: "crate::app" },
    access: {
      from: "crate::app",
      challenge: "ClientCertificate",
      access: { ...guarded, list: { kind: "signed-in" as const } },
    },
    library: true as const,
    audited,
  })),
];

/** Every Rust file of every way the sample resource can be generated, each once. */
const SAMPLES: readonly string[] = [
  ...new Set(
    KEYS.flatMap((key) =>
      SUBSETS.flatMap((subset) =>
        SETTINGS.flatMap((setting) =>
          emitted(key.fields, { ...key.options, operations: subset }, setting)
            .files.filter((file) => file.path.endsWith(".rs"))
            .map((file) => file.content),
        ),
      ),
    ),
  ),
];

/**
 * Rust source with what is not code taken out: what a literal holds, and
 * comments. A raw string first, since it may hold quotes and lines; then a
 * string, then a character (which a lifetime is not: `'a` has no quote after
 * its one letter); then what is left of each line after `//`.
 */
const codeOf = (source: string): string =>
  source
    .replace(/r(#+)"[\s\S]*?"\1/g, '""')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\(?:u\{[0-9A-Fa-f]+\}|.))'/g, "''")
    .replace(/\/\/[^\n]*/g, "");

/**
 * The same with the variants an enum declares taken out. A variant is not a
 * name in the module's scope: it is only ever written after its enum's
 * (`ZyxCreated::Conflict`). The emitters write one to a line, so a variant is
 * what a line of an enum's body begins with.
 */
const withoutVariants = (code: string): string =>
  code.replace(
    /(\benum \w+(?:<[^>\n]*>)? \{\n)([\s\S]*?)(\n\}\n)/g,
    (_whole, open: string, body: string, close: string) =>
      `${open}${body.replace(/^[A-Z]\w*/gm, "")}${close}`,
  );

/** The names a `use` brings into scope: the last of a path, or each of a braced list, by what it is called here. */
const imported = (code: string): readonly string[] =>
  [...code.matchAll(/^(?:pub )?use ([^;]+);/gm)].flatMap(([, path = ""]) => {
    const braced = /\{([^}]*)\}/.exec(path)?.[1];
    const entries = braced === undefined ? [path] : braced.split(",");

    return entries.flatMap((entry) => {
      const name = entry
        .trim()
        .split(/\s+as\s+/)
        .at(-1)
        ?.split("::")
        .at(-1);

      return name === undefined || name === "" ? [] : [name];
    });
  });

/** Whether a module has the record in scope under its own name: it declares it, or imports it. */
const hasRecord = (code: string): boolean =>
  new RegExp(`^pub struct ${NAME} \\{`, "m").test(code) || imported(code).includes(NAME);

/** Whether text names the record itself, and not a type named after it (`ZyxInput`). */
const namesRecord = (text: string): boolean => new RegExp(`(?<!\\w)${NAME}(?!\\w)`).test(text);

/**
 * The type parameters a list of them declares: `'de, T, D` and
 * `R: ZyxRepository, F: Fn(&Zyx) -> Result<ZyxInput, E>` are `T`, `D` and
 * `R`, `F`. What stands in brackets inside the list is a bound and declares
 * nothing, so it is taken out first, innermost first, as many times as
 * anything here nests; an arrow's `>` closes no bracket.
 */
const parametersOf = (list: string): readonly string[] =>
  Array.from({ length: 8 })
    .reduce<string>(
      (text) => text.replace(/<[^<>]*>|\([^()]*\)/g, ""),
      list.replaceAll("->", " to "),
    )
    .split(",")
    .flatMap((entry) => /^\s*([A-Z]\w*)/.exec(entry)?.[1] ?? []);

type Extent = Readonly<{ parameters: readonly string[]; start: number; end: number }>;

/** Where the bracket opened at `open` is closed, counting the ones opened inside it. */
const closeOf = (code: string, open: number, opens: string, closes: string): number =>
  [...code.slice(open)].reduce<Readonly<{ depth: number; at: number | undefined }>>(
    (state, character, offset) =>
      state.at !== undefined
        ? state
        : character === opens
          ? { depth: state.depth + 1, at: undefined }
          : character === closes && code[open + offset - 1] !== "-"
            ? { depth: state.depth - 1, at: state.depth === 1 ? open + offset : undefined }
            : state,
    { depth: 0, at: undefined },
  ).at ?? code.length;

/**
 * Every item that declares type parameters, with the stretch of the module
 * they are in scope for: from the item's first word to the brace that closes
 * its body, or to its semicolon where it has no body (a method a trait only
 * declares).
 */
const extentsOf = (code: string): readonly Extent[] =>
  [...code.matchAll(/\b(?:fn \w+|impl|trait \w+|struct \w+|enum \w+)</g)].map((head) => {
    const open = head.index + head[0].length - 1;
    const close = closeOf(code, open, "<", ">");
    const body = code.indexOf("{", close);
    const stop = code.indexOf(";", close);

    return {
      parameters: parametersOf(code.slice(open + 1, close)),
      start: head.index,
      end: body !== -1 && (stop === -1 || body < stop) ? closeOf(code, body, "{", "}") : stop,
    };
  });

/**
 * The four names the prelude gives a *value* by. A record is a struct with
 * named fields, which is a type and no value, so one called `Some` takes
 * nothing from `Some(…)`: the two are looked up in different namespaces.
 * `examples/golden-rust/spec/shapes.test.ts` compiles a record of each name.
 */
const PRELUDE_VALUES = ["Some", "None", "Ok", "Err"];

/**
 * Every name a record could not have in this module, because the module
 * already means something by it that the record would take the place of.
 *
 * Only a module that has the record in scope under its own name has any:
 * the model, which declares it, and the modules that import it. `routes.rs`
 * imports axum's `Query` and never names the record, so a record called
 * `Query` takes nothing from it.
 *
 * In such a module they are:
 *
 * - what it imports and what it declares, which a record of the same name
 *   would be a second definition of;
 * - what it writes with no path before it, which is the prelude's (`Option`,
 *   `Send`, `Fn`) and would be the record instead. A name after `::` is
 *   looked up in what stands before it, and the name of a type a trait has
 *   (`Future<Output = …>`) is the trait's;
 * - a type parameter, where the item that declares it also names the record.
 *   Inside that item the name is the parameter, so the record there would be
 *   the parameter too (`F: Fn(&E) -> Result<EInput, E>`). An item that never
 *   names the record loses nothing: `fn present<'de, T, D>` in a module whose
 *   record is `T` is still about its own `T`.
 *
 * Not what stands in an attribute. `#[derive(Debug, Clone)]` names macros,
 * which are looked up apart from types, and what they expand to names the
 * traits by their whole paths: a record called `Debug` derives `Debug`.
 *
 * Capitalised and not all capitals: a type, a trait, a type parameter. A
 * constant (`MAX_BODY_BYTES`) is a value. A single capital is a type
 * parameter and is kept.
 */
const collisionsIn = (source: string): readonly string[] => {
  const code = withoutVariants(codeOf(source)).replace(/^#\[[^\n]*\]$/gm, "");

  if (!hasRecord(code)) return [];

  // What a `use` names is read by what it is called here. Left in, a name it
  // renames would be read a second time by the one it is not.
  const written = code
    .replace(/^(?:pub )?use [^;]+;/gm, (line) => " ".repeat(line.length))
    .replace(/<[A-Z]\w* = /g, (binding) => `<${" ".repeat(binding.length - 1)}`);
  const extents = extentsOf(written);
  // A parameter of an item that never names the record: the one case in
  // which a name the module writes is not one the record would take.
  const harmless = (name: string, at: number): boolean =>
    extents.some(
      (extent) =>
        extent.parameters.includes(name) &&
        extent.start <= at &&
        at < extent.end &&
        !namesRecord(written.slice(extent.start, extent.end)),
    );

  return [
    ...imported(code),
    ...[...written.matchAll(/(?<![\w:.'])[A-Z]\w*/g)].flatMap((found) =>
      harmless(found[0], found.index) ? [] : [found[0]],
    ),
  ].filter(
    (name) =>
      /^[A-Z]/.test(name) &&
      !/^[A-Z][A-Z0-9_]+$/.test(name) &&
      !name.includes(NAME) &&
      !PRELUDE_VALUES.includes(name),
  );
};

const sorted = (names: Iterable<string>): readonly string[] => [...new Set(names)].toSorted();

describe("the names a module uses, which no resource is called", () => {
  it("reads out of Rust source the names a record there could not have", () => {
    const source = [
      "use std::sync::{Mutex, MutexGuard as Guard};",
      "use serde::Serialize;",
      "/// Mentions Commented.",
      "#[derive(Debug, Clone, PartialEq)]",
      "pub struct Zyx {",
      "pub label: Option<String>,",
      "}",
      "",
      "pub enum ZyxCreated<E> {",
      "Created(Zyx),",
      "Refused(E),",
      "Missing,",
      "}",
      "",
      'const LIST: &str = r#"select "Quoted" from Table"#;',
      "fn revise<F: Fn(&Zyx) -> Result<ZyxInput, G> + Send, G>(key: Key) -> Option<&'static str> {",
      'let text = "Stringed"; // Trailing',
      "Some(Value::Null)",
      "}",
      "fn present<'de, T, D>(deserializer: D) -> Result<Option<T>, D::Error> {",
      "T::deserialize(deserializer).map(Some)",
      "}",
      "fn list<R: ZyxRepository>(&self) -> impl Future<Output = Page>;",
    ].join("\n");

    // Not `MutexGuard`, which is called `Guard` here; not what is derived; not
    // a variant, a constant, or `Null` and `Output`, which are looked up in
    // something else; not `Some`, which is a value. `E`, `F` and `G` are
    // parameters of items that name the record, and `T`, `D` and `R` of items
    // that do not.
    expect(sorted(collisionsIn(source))).toEqual(
      sorted([
        ...["Mutex", "Guard", "Serialize", "Option", "String", "E", "F", "Fn", "Result", "G"],
        ...["Send", "Key", "Value", "Future", "Page"],
      ]),
    );
    // And nothing at all in a module the record is not in scope in.
    expect(collisionsIn(source.replace("pub struct Zyx {", "pub struct Other {"))).toEqual([]);
  });

  it("generates the sample every way a resource can be, every helper among it", () => {
    // What the scan below is worth is what it scans.
    expect(SAMPLES.length).toBeGreaterThan(500);

    const all = SAMPLES.join("\n");

    HELPER_FUNCTIONS.filter((name) => name !== "of").forEach((name) => {
      expect(all).toContain(`fn ${name}`);
    });
    expect(all).toContain("fn present<'de, T, D>");
    expect(all).toContain("use time::format_description::well_known::Rfc3339;");
    expect(all).toContain("pub struct AuditEntry {");
    expect(all).toContain("pub use crate::app::{Caller, Identify};");
    expect(all).toContain("self.held(HELD_TO_REVISE,");
  });

  it("refuses a resource every name its record would take from a module, and no other", () => {
    const taken = sorted(SAMPLES.flatMap(collisionsIn));

    // Each of the kinds the hunt for these found one of.
    expect(taken).toEqual(expect.arrayContaining(["Deserializer", "E", "PoisonError", "Pattern"]));
    // Every one is refused, here or before this target is reached.
    expect(taken.filter((name) => !isTakenTypeName(name) && !isReservedName(name))).toEqual([]);
    // And nothing is refused here that is not one: a name on the list that no
    // module means anything by is a resource somebody is told they cannot
    // have for no reason.
    expect(TAKEN_TYPE_NAMES.filter((name) => !taken.includes(name))).toEqual([]);
  });

  // The same question of a list that can be followed, which is written with
  // more: what its modules use besides is refused of a followed resource and of
  // no other (`FOLLOWED_TYPE_NAMES`, and `FOLLOWED_NAMES` for what every
  // language's output uses). The sample is generated twice, followed and not,
  // and the names are the ones only the first has.
  it("refuses a followed resource every name its modules take besides, and no other", () => {
    const sampled = (follow: boolean): readonly string[] =>
      sorted(
        FOLLOWABLE.flatMap((key) =>
          FOLLOWED_SETTINGS.flatMap((setting) =>
            emitted(key.fields, { ...key.options, operations: ["list", "create"], follow }, setting)
              .files.filter((file) => file.path.endsWith(".rs"))
              .flatMap((file) => collisionsIn(file.content)),
          ),
        ),
      );
    const plain = sampled(false);
    const besides = sampled(true).filter((name) => !plain.includes(name));

    // What the scan is worth is what it scans: every way a followed list is written.
    expect(FOLLOWABLE.length).toBe(3);
    expect(besides).toEqual(expect.arrayContaining(["Allowed", "Followed", "Following"]));
    expect(
      besides.filter(
        (name) =>
          !FOLLOWED_TYPE_NAMES.includes(name) &&
          !FOLLOWED_NAMES.includes(name) &&
          !isTakenTypeName(name) &&
          !isReservedName(name),
      ),
    ).toEqual([]);
    expect(FOLLOWED_TYPE_NAMES.filter((name) => !besides.includes(name))).toEqual([]);
    // And none of them is refused of a resource nobody follows.
    expect(FOLLOWED_TYPE_NAMES.filter(isTakenTypeName)).toEqual([]);
  });

  it.each(["Query", "Uri", "Debug", "Default", "T", "R", "Grant", "StatusCode", "Some"])(
    "generates a resource called %s, which no module's record takes the place of",
    (name) => {
      expect(isTakenTypeName(name)).toBe(false);
      expect(
        emitted([field("label", text)], {}, SETTINGS[2], name).diagnostics.filter(
          (diagnostic) => diagnostic.severity === "error",
        ),
      ).toEqual([]);
    },
  );

  it("refuses the types the helpers declare without being told them", () => {
    expect(HELPER_TYPES).toEqual(
      expect.arrayContaining(["Pattern", "Format", "Text", "Number", "List"]),
    );
    expect(HELPER_TYPES.filter((name) => !isTakenTypeName(name))).toEqual([]);
  });

  it.each(["Pattern", "Format", "Deserialize", "Clone", "MutexGuard", "Rfc3339", "E", "F"])(
    "says so by name for a resource called %s, and writes nothing",
    (name) => {
      const output = emitted([field("label", text)], {}, {}, name);

      expect(output.files).toEqual([]);
      expect(output.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
        `A Rust module cannot declare a type named "${name}" beside the types it uses of that name. Choose another with --name (or "name" in a project's config).`,
      ]);
    },
  );
});

describe("the names a model module declares, each once", () => {
  const models = (): readonly string[] =>
    KEYS.map(
      (key) =>
        emitted(key.fields, key.options).files.find((file) => file.path === "model.rs")?.content ??
        "",
    );

  it("declares no function twice, and none it does not keep a field's local off", () => {
    models().forEach((model) => {
      const functions = [
        ...codeOf(model).matchAll(/^(?:pub )?(?:const )?(?:async )?fn (\w+)/gm),
      ].map(([, name = ""]) => name);

      expect(functions.filter((name, index) => functions.indexOf(name) !== index)).toEqual([]);
      // A helper, the one function beside them, or one named for the resource.
      expect(
        functions.filter(
          (name) => !HELPER_FUNCTIONS.includes(name) && name !== "present" && !name.includes("zyx"),
        ),
      ).toEqual([]);
    });
  });

  it("declares no static or constant but a helper's and the resource's own patterns", () => {
    expect(HELPER_STATICS).toEqual(
      expect.arrayContaining(["EMAIL", "UUID", "DATE", "DATE_TIME", "MAX_SAFE_INTEGER"]),
    );
    models().forEach((model) => {
      // The module's own: one that an `impl` opens with is that type's
      // (`Text::ANY` beside `List::ANY`), and shares a name with nothing.
      const own = codeOf(model).replace(/^(impl [^\n]*\{\n)const \w+:/gm, "$1");
      const statics = [...own.matchAll(/^(?:pub )?(?:static|const) (\w+):/gm)].map(
        ([, name = ""]) => name,
      );

      expect(statics.filter((name, index) => statics.indexOf(name) !== index)).toEqual([]);
      expect(
        statics.filter((name) => !HELPER_STATICS.includes(name) && !name.startsWith("ZYX_")),
      ).toEqual([]);
    });
  });
});

describe("a field named for something a reader calls", () => {
  // What a reader has in scope beside the module's functions: its own
  // parameters, and the object it reads its fields out of.
  const READER_NAMES = ["path", "issues", "value", "fields"];

  // A field under each of those names, and then a field read by every helper
  // there is: so each name stands before a statement that calls what it names.
  const SHADOWS = [...HELPER_FUNCTIONS, "present", "dateTime", ...READER_NAMES];
  const model = (): string =>
    emitted([...SHADOWS.map((name) => field(name, text)), ...EVERYTHING]).files.find(
      (file) => file.path === "model.rs",
    )?.content ?? "";

  /** The local each field of a reader is read into: `let total = whole(fields.get("total"), …`. */
  const localsOf = (source: string): readonly string[] =>
    [...source.matchAll(/^let (\w+) = \w+\(fields\.get\(/gm)].map(([, name = ""]) => name);

  it("reads the field into a local no function of the module is called, whichever helper it is named for", () => {
    const source = model();
    const functions = [...codeOf(source).matchAll(/^(?:pub )?fn (\w+)/gm)].map(
      ([, name = ""]) => name,
    );
    const locals = localsOf(source);

    // Every helper is declared, so every one of the names is a function here.
    expect(functions).toEqual(
      expect.arrayContaining(HELPER_FUNCTIONS.filter((name) => name !== "of")),
    );
    // Every field of the record is among the locals: nothing is read another way.
    expect(locals.length).toBeGreaterThanOrEqual(SHADOWS.length + EVERYTHING.length - 2);
    expect(
      locals.filter((local) => functions.includes(local) || READER_NAMES.includes(local)),
    ).toEqual([]);
    // What it is called instead, and that the struct's field keeps its name.
    expect(source).toContain('let text_ = text(fields.get("text"), &under(path, "text"), issues');
    expect(source).toContain(
      'let under_ = text(fields.get("under"), &under(path, "under"), issues',
    );
    expect(source).toContain("text: text_?,");
    expect(source).toContain("pub text: String,");
  });

  it("does the same for a field named for a reader of the resource's own, which is a function too", () => {
    // Not a helper's name: the names of the functions that read this record
    // and the documents inside it, which are made from the resource's name
    // and so are different for every resource.
    const source =
      emitted([
        field("zyxInput", text),
        field("parseZyxInput", text),
        field("zyxLine", text),
        field("lines", { kind: "array", of: object(field("zyxLine", text), field("sku", text)) }),
        field("line", object(field("a", text))),
      ]).files.find((file) => file.path === "model.rs")?.content ?? "";
    const functions = [...codeOf(source).matchAll(/^(?:pub )?fn (\w+)/gm)].map(
      ([, name = ""]) => name,
    );
    const locals = [...source.matchAll(/^let (\w+) = /gm)].map(([, name = ""]) => name);

    // The three are functions here, and each is called beside a field of its name.
    expect(functions).toEqual(
      expect.arrayContaining(["zyx_input", "parse_zyx_input", "zyx_line", "zyx_line2"]),
    );
    expect(locals).toEqual(
      expect.arrayContaining(["zyx_input_", "parse_zyx_input_", "zyx_line_", "lines", "line"]),
    );
    expect(locals.filter((local) => functions.includes(local))).toEqual([]);
    // In the record and in the document of a list alike, and the struct's
    // field keeps its name in both.
    expect(source.match(/^let zyx_line_ = /gm)).toHaveLength(2);
    expect(source.match(/^zyx_line: zyx_line_\?,$/gm)).toHaveLength(2);
    expect(source).toContain("pub zyx_input: String,");
  });

  it("makes no two locals of one reader the same, where one field is named for what another's is renamed to", () => {
    // `text` is read into `text_`. A field called `text_` is no field Rust
    // has: a name is words joined by underscores, so it folds to `text` and,
    // being the second of that name, is numbered. The one underscore is
    // therefore never a name another field already has.
    const source =
      emitted([field("text", text), field("text_", text), field("label", text)]).files.find(
        (file) => file.path === "model.rs",
      )?.content ?? "";

    expect(localsOf(source)).toEqual(["text_", "text_2", "label"]);
    expect(source).toContain("pub text: String,");
    expect(source).toContain("pub text_2: String,");
  });
});

describe("text a schema may hold and Rust source may not", () => {
  const at = (point: number): string => String.fromCodePoint(point);

  // One of each kind the compiler refuses somewhere: a carriage return, a
  // control character, two that turn the direction of the text, the two
  // separators that end a line, and a tab. And what ends a comment, a string
  // or a raw string in one language or another.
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

  // The same as an option may hold it. U+0000 is text no storage takes, and
  // an option that holds it is refused for every target before this one is
  // asked (`resource/option-unstorable`).
  const OPTION = ODD.replaceAll(at(0), "");

  // The same with half a surrogate pair, for what is said and never matched:
  // a description. As data (a property's name, an option, a default) the half
  // is refused, which `emit.test.ts` asserts.
  const SAID = `${ODD}c${String.fromCharCode(0xd83d)}`;

  /** What no Rust file may hold as itself: all of the above but the last, and any other control character. */
  const REFUSED = new RegExp(
    `[\\p{Cc}\\p{Zl}\\p{Zp}\\p{Cs}${[
      0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
    ]
      .map(at)
      .join("")}]`,
    "u",
  );

  // In every place a schema's text is written from: what the resource and
  // its fields are described as, what a property is called (a stamp the
  // server keeps among them, which the input's comment names), the options,
  // a default, a pattern, and the plural somebody passed.
  const fields: readonly FieldNode[] = [
    field(ODD, text, { description: SAID }),
    field(`${ODD}Stamp`, text, { readOnly: true, optional: true, defaultValue: ODD }),
    field("choice", options(OPTION, `${OPTION}2`), { description: `- ${SAID}` }),
    field("mixed", options(OPTION, 1)),
    field(
      "stated",
      { kind: "string", pattern: { value: `^${at(0x202e)}\r` } },
      {
        optional: true,
        defaultValue: ODD,
      },
    ),
    field("inner", object(field(ODD, text, { description: SAID }))),
  ];

  const files = (setting: Pick<AxumInput, "audit" | "access" | "library">): AxumOutput => {
    const outcome = resourceFromForm(
      { name: NAME, description: `${SAID}\n- ${SAID}\n> ${SAID}`, fields, diagnostics: [] },
      { plural: "ZyxThings" },
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitAxumResource({
      // A plural is said too: its words name the module, and it is itself
      // only ever written into a comment. One like this is refused where a
      // plural is asked for (`schema/hidden-character`), as the names above
      // are refused where a schema is read. It is put in here past that, as
      // they are, because what an emitter writes for text it should never be
      // handed is this suite's whole question.
      resource: { ...outcome.value, plural: `Zyx${SAID}Things` },
      schemaOrigin: "generated",
      database: "postgres",
      openapi: true,
      ...setting,
    });
  };

  it("writes none of it into a Rust file as itself, in any module", () => {
    SETTINGS.forEach((setting) => {
      const output = files(setting);

      expect(output.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual(
        [],
      );
      expect(output.files.map((file) => file.path)).toContain("postgres.rs");
      expect(
        output.files
          .filter((file) => file.path.endsWith(".rs"))
          .filter((file) => REFUSED.test(file.content.replaceAll("\n", "")))
          .map((file) => file.path),
      ).toEqual([]);
    });
  });
});
