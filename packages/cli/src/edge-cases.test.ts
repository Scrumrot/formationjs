import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Outcome } from "@formationjs/core";
import type { Stack } from "@formationjs/registry";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseDocument } from "./parse-document.js";
import { generateForm } from "./pipeline.js";
import { generateResource } from "./resource.js";
import { reexport, schemaExportFor } from "./schema-export.js";

// Schemas nobody sets out to write and somebody does: each of these once came
// out as a module that does not compile, or as one that does and checks
// something other than what the schema says. They are asked here from the
// schema's file to the generated text, since most of them were right in each
// package and wrong between two.

const state: { directory: string } = { directory: "" };

beforeAll(async () => {
  state.directory = await mkdtemp(join(tmpdir(), "formation-edges-"));
});
afterAll(async () => {
  await rm(state.directory, { recursive: true, force: true });
});

type Written = Readonly<{ text: string; said: readonly string[] }>;

const written = (
  outcome: Outcome<Readonly<{ files: readonly Readonly<{ path: string; content: string }>[] }>>,
): Written => {
  const said = outcome.diagnostics.map((diagnostic) => diagnostic.message);

  if (outcome.kind === "failed") throw new Error(said.join("; "));

  // Whatever else is said of a file, the compiler has to be able to read it.
  const broken = outcome.value.files
    .filter(({ path }) => /\.tsx?$/.test(path))
    .flatMap(({ path, content }) =>
      (
        ts.transpileModule(content, {
          fileName: path,
          reportDiagnostics: true,
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX },
        }).diagnostics ?? []
      ).map((entry) => `${path}: ${ts.flattenDiagnosticMessageText(entry.messageText, " ")}`),
    );

  expect(broken).toEqual([]);

  return { text: outcome.value.files.map(({ content }) => content).join("\n"), said };
};

const fileOf = async (name: string, schema: unknown): Promise<string> => {
  const path = join(state.directory, name);

  await writeFile(path, JSON.stringify(schema));

  return path;
};

const object = (
  title: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): unknown => ({ title, type: "object", properties, required });

const form = async (
  schema: unknown,
  stateLibrary: Stack["stateLibrary"] = "zustand",
  uiLibrary: Stack["uiLibrary"] = "mui",
): Promise<Written> =>
  written(
    await generateForm({
      schemaPath: await fileOf("form.json", schema),
      stack: {
        framework: "react",
        stateLibrary,
        uiLibrary,
        uiMajor: 9,
        schemaLibrary: "json-schema",
        syntax: "ts",
        testRunners: [],
      },
      outDir: join(state.directory, "out"),
    }),
  );

const resource = async (schema: unknown, api: "hono" | "axum" = "hono"): Promise<Written> =>
  written(
    await generateResource({
      schemaPath: await fileOf("resource.json", schema),
      schemaLibrary: "json-schema",
      server: { api, database: "postgres" },
      outDir: join(state.directory, "out"),
    }),
  );

const text = { type: "string" };

describe("a schema whose name is a form library's own", () => {
  it("does not declare the function the module imports", async () => {
    expect((await form(object("Create", { a: text }), "formstand")).text).toContain(
      "export const createFormInstance = createForm(",
    );
    expect((await form(object("Use", { a: text }), "react-hook-form")).text).toContain(
      "export const useFormInstance",
    );
    // And every other schema's is called what it was.
    expect((await form(object("Order", { a: text }), "formstand")).text).toContain(
      "export const orderForm = createForm(",
    );
  });
});

describe("a pattern that is about characters and not about code units", () => {
  const schema = object("Person", { name: { type: "string", pattern: "^\\p{L}+$" } }, ["name"]);

  it("is asked with the flag it needs, in TypeScript and in Rust", async () => {
    expect((await form(schema)).text).toContain('new RegExp("^\\\\p{L}+$", "u")');
    expect((await resource(schema, "axum")).text).toContain(
      'Regex::with_flags("^\\\\p{L}+$", "u")',
    );
  });

  it("leaves a plain pattern as it was", async () => {
    const plain = object("Part", { code: { type: "string", pattern: "^[A-Z]{3}$" } });

    expect((await form(plain)).text).toContain('new RegExp("^[A-Z]{3}$")');
  });
});

describe("names that fold to one", () => {
  it("are two columns where they are two emoji", async () => {
    const { text: source } = await resource(
      object("Reaction", { "😀": { type: "integer" }, "😁": { type: "integer" } }),
    );
    const columns = new Set(source.match(/"field_[0-9a-f]{8}"/g) ?? []);

    expect(columns.size).toBe(2);
  });

  it("are two fields of a Rust struct, beside a key the schema does not have and between themselves", async () => {
    const { text: source } = await resource(
      object("Order", { ID: text, _: text, __: text }),
      "axum",
    );
    const record = /pub struct Order \{[\s\S]*?\n\}/.exec(source)?.[0] ?? "";
    const fields = record.match(/pub \w+(?=:)/g) ?? [];

    expect(fields.length).toBe(4);
    expect(new Set(fields).size).toBe(4);
  });

  it("are as many components as there are lists, past the ninth", async () => {
    const { text: source } = await form(
      object(
        "Survey",
        Object.fromEntries(
          [..."一二三四五六七八九十甲乙"].map((name) => [
            name,
            { type: "array", items: { type: "object", properties: { a: text } } },
          ]),
        ),
      ),
    );
    const components = source.match(/const Survey\w*List\d* = /g) ?? [];

    expect(components.length).toBe(12);
    expect(new Set(components).size).toBe(12);
  });
});

describe("an option that is the empty string", () => {
  it("is drawn by shadcn under a value Radix takes, and stored as itself", async () => {
    const { text: source } = await form(
      object("Build", { release: { enum: ["", "v1"] } }),
      "zustand",
      "shadcn",
    );

    // As emitted, before Prettier takes the brackets it does not need away.
    const bare = source.replace(/[()]/g, "");

    expect(bare).toContain('option.value === "" ? "__empty__" : Stringoption.value');
    expect(bare).toContain('value === "__none__" || value === "__empty__" ? "" : value');
  });

  it("is said to look like nothing chosen, under either kit, and only where there is one", async () => {
    const blank = object("Build", { release: { enum: ["", "v1"] }, channel: { enum: ["a", "b"] } });
    const warned = (said: readonly string[]): readonly string[] =>
      said.filter((message) => message.includes("also how the control holds nothing chosen"));

    // Once, for the field that has it: the form is written all the same.
    expect(warned((await form(blank)).said)).toHaveLength(1);
    expect(warned((await form(blank, "zustand", "shadcn")).said)).toHaveLength(1);
    // And nothing of a choice whose options all say something.
    expect(warned((await form(object("Build", { channel: { enum: ["a", "b"] } }))).said)).toEqual(
      [],
    );
  });
});

describe("a property called __proto__", () => {
  it("is a property of the form's values and not their prototype", async () => {
    const schema: unknown = JSON.parse(
      '{ "title": "Thing", "type": "object", "properties": { "__proto__": { "type": "string" }, "a": { "type": "string" } } }',
    );
    const { text: source } = await form(schema);

    expect(source).toContain('["__proto__"]: undefined');
    expect(source).not.toMatch(/[{,]\s*__proto__:/);
  });
});

describe("a YAML document", () => {
  const read = (source: string): ReturnType<typeof parseDocument> =>
    parseDocument("schema.yaml", source);

  it("that holds itself is refused, with where, and not followed until the stack is full", () => {
    const refused = read("properties:\n  node: &n\n    properties:\n      child: *n\n");

    expect(refused.kind).toBe("invalid");
    expect(refused.kind === "invalid" ? refused.message : "").toContain(
      '"properties.node.properties.child"',
    );
  });

  it("that uses one anchor in many places is read as any other", () => {
    expect(read("a: &a { type: string }\nb: *a\nc: [*a, *a]\n")).toEqual({
      kind: "parsed",
      document: {
        a: { type: "string" },
        b: { type: "string" },
        c: [{ type: "string" }, { type: "string" }],
      },
    });
  });
});

describe("the name an authored schema is known by", () => {
  it("is its own, where nothing generated has it", () => {
    expect(schemaExportFor("profileSchema", "Profile")).toBe("profileSchema");
    expect(schemaExportFor("signup", "Profile")).toBe("signup");
  });

  it("is the one a document's gets where its own is taken, or is none", () => {
    const taken = [
      "default",
      "Profile",
      "ProfileForm",
      "profileInputSchema",
      "z",
      "checked",
      "delete",
    ];

    expect(taken.map((name) => schemaExportFor(name, "Profile"))).toEqual(
      taken.map(() => "profileSchema"),
    );
    expect(reexport("delete", "profileSchema", '"./s"')).toBe(
      'export { delete as profileSchema } from "./s";\n',
    );
  });
});
