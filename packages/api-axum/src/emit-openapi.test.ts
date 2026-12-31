import type { FieldNode, FieldShape } from "@formationjs/core";
import type { ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describeResource, serverNames } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { jsonConstant, rustRawString } from "./emit-openapi.js";
import type { AxumInput, AxumOutput } from "./index.js";
import { emitAxumResource } from "./index.js";

// A resource's description, as the Rust module that holds it. That the module
// compiles, and that a running service says what the TypeScript one says, is
// asserted where there is a compiler and a service: `examples/golden-rust`.
// Here it is what is written, and that the text in it is the description.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "readOnly" | "description">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };

const resourceOf = (fields: readonly FieldNode[], options: ResourceOptions = {}) => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const emit = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  extra: Partial<AxumInput> = { openapi: true },
): AxumOutput =>
  emitAxumResource({ resource: resourceOf(fields, options), schemaOrigin: "generated", ...extra });

const fileOf = (output: AxumOutput, path: string): string =>
  output.files.find((file) => file.path === path)?.content ?? "";

/**
 * What a constant of a generated module holds, read as the module reads it:
 * the text between a raw string's fences, as JSON.
 */
const held = (source: string, name: string): unknown => {
  const found = new RegExp(`const ${name}: &str = r(#+)"([\\s\\S]*?)"\\1;`).exec(source);

  if (found === null) throw new Error(`no constant ${name}`);
  return JSON.parse(found[2] ?? "");
};

describe("a raw string", () => {
  it("is fenced with one more `#` than any run of them after a quote inside", () => {
    expect(rustRawString("plain")).toBe('r#"plain"#');
    expect(rustRawString('a "quoted" word')).toBe('r#"a "quoted" word"#');
    // A reference into a document is the usual case: `"#/components/…"`.
    expect(rustRawString('{"$ref":"#/a"}')).toBe('r##"{"$ref":"#/a"}"##');
    expect(rustRawString('"### and "#')).toBe('r####""### and "#"####');
    // A `#` with no quote before it ends nothing.
    expect(rustRawString("### heading")).toBe('r#"### heading"#');
  });
});

describe("JSON held as text", () => {
  const source = (value: unknown): string =>
    jsonConstant("HELD", ["What it is."], value).join("\n");

  it("is the value, read back", () => {
    const value = { a: [1, 2.5, null, true], b: { "c d": 'e\nf\t"g" \\h' }, n: 9007199254740991 };

    expect(held(source(value), "HELD")).toEqual(value);
    expect(source(value)).toContain('/// What it is.\nconst HELD: &str = r#"{');
  });

  it("spells what Rust refuses in a literal as JSON spells it, and reads back the same", () => {
    // A mark that turns the direction text is read in, one that cannot be
    // seen, a line separator, a character past the basic plane that is
    // nothing printable, and a carriage return: each refused or changed in a
    // raw string as it stands.
    const value = { odd: "a\u202eb\u200bc\u2028d\u{e0001}e\rf", plain: "é ü 日本 😀" };
    const written = source(value);

    expect(held(written, "HELD")).toEqual(value);
    expect(written).toContain("a\\u202eb\\u200bc\\u2028d\\udb40\\udc01e\\rf");
    // What can be seen is left to be read.
    expect(written).toContain("é ü 日本 😀");
    expect(/[\u202e\u200b\u2028\r]/u.test(written)).toBe(false);
  });
});

describe("what the Rust reader would not read", () => {
  const source = (value: unknown): string =>
    jsonConstant("HELD", ["What it is."], value).join("\n");
  const half = String.fromCharCode(0xd800);
  const replacement = String.fromCodePoint(0xfffd);

  it("half a surrogate pair is written as the character Rust text would hold in its place", () => {
    // JavaScript writes it into JSON as an escape, which the Rust reader
    // refuses, and with it the whole constant.
    const written = source({ [`a${half}`]: `b${half}c`, whole: "😀" });

    expect(held(written, "HELD")).toEqual({
      [`a${replacement}`]: `b${replacement}c`,
      whole: "😀",
    });
    expect(written).not.toContain("d800");
  });

  it("a long run of `#` after a quote is broken, so that the fence stays one Rust allows", () => {
    const value = { few: "###", many: "#".repeat(300), inside: `a "${"#".repeat(40)}` };
    const written = source(value);
    const fence = /const HELD: &str = r(#+)"/.exec(written)?.[1] ?? "";

    expect(held(written, "HELD")).toEqual(value);
    expect(fence.length).toBeLessThanOrEqual(16);
    // The usual case is left to be read as it is.
    expect(source({ $ref: "#/components/schemas/Order" })).toContain(
      '"#/components/schemas/Order"',
    );
  });

  it("a description nested past what it reads is refused by name, and nothing is written", () => {
    const nested = (levels: number): FieldShape =>
      levels === 0
        ? text
        : { kind: "object", fields: [{ ...field("in", nested(levels - 1)), path: ["in"] }] };
    const shallow = emit([field("deep", nested(20))]);
    const deep = emit([field("deep", nested(70))]);

    expect(shallow.files.map((file) => file.path)).toContain("openapi.rs");
    expect(deep.files).toEqual([]);
    expect(deep.diagnostics.map((diagnostic) => diagnostic.message).join(" ")).toMatch(
      /The description of "Order" nests \d+ levels deep/,
    );
    // Asked for no description, the same resource is written as before.
    expect(emit([field("deep", nested(70))], {}, {}).files.length).toBeGreaterThan(0);
  });

  it("describes documents 47 deep and refuses the 48th, which is sooner than the types are refused", () => {
    const nested = (levels: number, nullable: boolean): FieldShape =>
      levels === 0
        ? text
        : {
            kind: "object",
            fields: [{ ...field("in", nested(levels - 1, nullable), { nullable }), path: ["in"] }],
          };
    const errors = (levels: number, nullable = false): readonly string[] =>
      emit([field("deep", nested(levels, nullable))])
        .diagnostics.filter((diagnostic) => diagnostic.severity === "error")
        .map((diagnostic) => diagnostic.message);

    // Two levels of the description to a document, and six around the record.
    expect(errors(47)).toEqual([]);
    expect(errors(48)).toEqual([
      'The description of "Order" nests 102 levels deep, and the JSON reader a Rust service has stops at 128. Generate it without --openapi (in a project, without "openapi" under "server"), or flatten the schema.',
    ]);
    // Four to one that may be null.
    expect(errors(23, true)).toEqual([]);
    expect(errors(24, true).join(" ")).toContain("nests 101 levels deep");
    // The types of all four are within what compiles: only the description
    // is refused, so without one each is generated.
    expect(emit([field("deep", nested(48, false))], {}, {}).files.length).toBeGreaterThan(0);
    expect(emit([field("deep", nested(24, true))], {}, {}).files.length).toBeGreaterThan(0);
  });

  it("a pattern JavaScript cannot compile stops nothing, and is not described", () => {
    const output = emit([field("code", { kind: "string", pattern: { value: "(?i)^a[" } })]);
    const schemas = held(fileOf(output, "openapi.rs"), "SCHEMAS") as Readonly<
      Record<string, Readonly<{ properties: Readonly<Record<string, unknown>> }>>
    >;

    expect(output.files.map((file) => file.path)).toContain("openapi.rs");
    expect(schemas["OrderInput"]?.properties["code"]).toEqual({ type: "string" });
  });
});

describe("a resource's description", () => {
  it("is written only when asked for, and then the module declares it", () => {
    const fields = [field("total", text)];
    const plain = emit(fields, {}, {});
    const asked = emit(fields);

    expect(plain.files.map((file) => file.path)).not.toContain("openapi.rs");
    expect(fileOf(plain, "mod.rs")).not.toContain("openapi");
    expect(plain.mount?.openapi).toBeUndefined();
    expect(plain.components).toBeUndefined();

    expect(asked.files.map((file) => file.path)).toContain("openapi.rs");
    expect(fileOf(asked, "mod.rs")).toContain("pub mod openapi;");
    expect(asked.mount?.openapi).toBe("order_open_api");
  });

  it("holds the description a TypeScript resource gives, but for a revise that lost a race", () => {
    const fields = [field("total", { kind: "number", integer: true }), field("note", text)];
    const resource = resourceOf(fields);
    const source = fileOf(emit(fields), "openapi.rs");
    const part = describeResource(resource, serverNames(resource), undefined, {
      reviseConflicts: false,
      files: true,
    });
    const asTypeScript = describeResource(resource, serverNames(resource), undefined, {
      reviseConflicts: true,
      files: true,
    });

    expect(held(source, "TAG")).toEqual(part.tag);
    expect(held(source, "COLLECTION")).toEqual(part.collection);
    expect(held(source, "ONE")).toEqual(part.one);
    expect(held(source, "SCHEMAS")).toEqual(part.schemas);
    expect(held(source, "ONE")).not.toEqual(asTypeScript.one);
    expect(source).not.toContain('"409"');
  });

  it("files its schemas under the names a TypeScript description uses, and lists them", () => {
    const output = emit([field("total", text)]);

    expect(output.components).toEqual([
      "Order",
      "OrderInput",
      "OrderPatch",
      "OrderPage",
      "OrderIssue",
      "OrderWithoutKey",
      // An issue at a row of a file of records, which a create takes.
      "OrderRowIssue",
    ]);
    expect(Object.keys(held(fileOf(output, "openapi.rs"), "SCHEMAS") as object).toSorted()).toEqual(
      output.components?.toSorted(),
    );
  });

  it("lists every name it could file a schema under, whatever the operations", () => {
    // A resource that is only read describes no body. Its name for one is
    // listed all the same: a second resource called `OrderInput` is refused
    // today, and not on the day a create is added.
    const output = emit([field("total", text)], { operations: ["list", "read"] });

    expect(output.components).toEqual(
      expect.arrayContaining(["Order", "OrderInput", "OrderPatch", "OrderPage", "OrderIssue"]),
    );
    expect(Object.keys(held(fileOf(output, "openapi.rs"), "SCHEMAS") as object)).not.toContain(
      "OrderInput",
    );
  });

  it("puts the two paths under where it is mounted, the second at the resource's own parameter", () => {
    const source = fileOf(emit([field("total", text)]), "openapi.rs");

    expect(source).toContain("pub fn order_open_api(mount: &str) -> Value {");
    expect(source).toContain("(mount.to_string(), read(COLLECTION)),");
    expect(source).toContain('([mount, "/{orderKey}"].concat(), read(ONE)),');
    expect(source).toContain(
      'json!({ "tag": read(TAG), "paths": paths, "schemas": read(SCHEMAS) })',
    );
  });

  it("declares and tests only the paths the operations use", () => {
    const listed = fileOf(emit([field("total", text)], { operations: ["list"] }), "openapi.rs");
    const read = fileOf(emit([field("total", text)], { operations: ["read"] }), "openapi.rs");

    expect(listed).toContain("const COLLECTION: &str");
    expect(listed).not.toContain("ONE");
    expect(listed).toContain("assert!(serde_json::from_str::<Value>(COLLECTION).is_ok());");

    expect(read).toContain("const ONE: &str");
    expect(read).not.toContain("COLLECTION");
    expect(read).toContain("assert!(serde_json::from_str::<Value>(ONE).is_ok());");
  });

  it("cannot panic on what it holds, and tests that it never has reason to", () => {
    const source = fileOf(emit([field("total", text)]), "openapi.rs");

    expect(source).toContain("serde_json::from_str(text).unwrap_or(Value::Null)");
    expect(source).not.toMatch(/\.unwrap\(\)|\.expect\(/);
    ["TAG", "COLLECTION", "ONE", "SCHEMAS"].forEach((name) =>
      expect(source).toContain(`assert!(serde_json::from_str::<Value>(${name}).is_ok());`),
    );
    // A function and not a module: see `jsonTests`.
    expect(source).toContain("#[test]\nfn every_text_held_here_is_json() {");
    expect(source).not.toContain("mod tests");
  });

  it("says which operations ask who is calling, by the rules the handlers go by", () => {
    const rules: NonNullable<AxumInput["access"]> = {
      from: "crate::app",
      challenge: "Bearer",
      access: { list: { kind: "anyone" }, create: { kind: "signed-in" } },
    };
    const guarded = fileOf(
      emit(
        [field("total", text)],
        {},
        { openapi: true, audit: { from: "crate::app" }, access: rules },
      ),
      "openapi.rs",
    );
    const collection = held(guarded, "COLLECTION") as Readonly<
      Record<string, Readonly<{ security?: unknown; responses: Readonly<Record<string, unknown>> }>>
    >;

    expect(collection["get"]?.security).toBeUndefined();
    expect(collection["post"]?.security).toEqual([{ caller: [] }]);
    expect(Object.keys(collection["post"]?.responses ?? {})).toContain("401");
    // An operation the rules leave out is closed, here as in the handlers.
    expect(
      Object.keys((held(guarded, "ONE") as typeof collection)["delete"]?.responses ?? {}),
    ).toContain("401");
  });

  it("says nothing of callers for a resource open to anyone throughout", () => {
    const open: NonNullable<AxumInput["access"]> = {
      from: "crate::app",
      challenge: "Bearer",
      access: {
        list: { kind: "anyone" },
        read: { kind: "anyone" },
        create: { kind: "anyone" },
        update: { kind: "anyone" },
        delete: { kind: "anyone" },
      },
    };
    const source = fileOf(
      emit(
        [field("total", text)],
        {},
        { openapi: true, audit: { from: "crate::app" }, access: open },
      ),
      "openapi.rs",
    );

    expect(source).not.toContain('"security"');
    expect(source).not.toContain('"401"');
  });

  it("is not written beside a refusal", () => {
    const output = emitAxumResource({
      resource: resourceOf([field("total", text)]),
      schemaOrigin: "authored",
      openapi: true,
    });

    expect(output.files).toEqual([]);
    expect(output.components).toBeUndefined();
  });
});
