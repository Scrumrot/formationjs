import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Outcome } from "@formationjs/core";
import type { Stack } from "@formationjs/registry";
import { reactHookFormAdapter } from "@formationjs/state-react-hook-form";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { saidTwice } from "../../framework-react/src/said-twice.test-kit.js";
import { parseDocument } from "./parse-document.js";
import { generateForm } from "./pipeline.js";
import { generateProject } from "./project.js";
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
      "export const createFormInstance: typeof createFormInstanceMade = {",
    );
    expect((await form(object("Use", { a: text }), "react-hook-form")).text).toContain(
      "export const useFormInstance",
    );
    // And every other schema's is called what it was.
    expect((await form(object("Order", { a: text }), "formstand")).text).toContain(
      "export const orderForm: typeof orderFormMade = {",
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

describe("two resources whose names meet in the API's description", () => {
  // A description has one schema to a name, and every resource files several
  // under names made of its own: the record, what is sent, a page, an issue,
  // an issue of a row in a file, and the record without the key the server
  // adds. A project checks the names its resources say they file. They said
  // five, and filed up to seven.
  const project = async (
    folder: string,
    names: readonly string[],
    api: "hono" | "axum" = "hono",
    // What the first of them does, where it is not everything.
    operations?: readonly string[],
  ): Promise<Awaited<ReturnType<typeof generateProject>>> => {
    const root = join(state.directory, folder);

    await mkdir(join(root, "schemas"), { recursive: true });
    await Promise.all(
      names.map((name) =>
        writeFile(
          join(root, "schemas", `${name}.json`),
          JSON.stringify(object(name, { label: text }, ["label"])),
        ),
      ),
    );

    return generateProject(
      {
        server: {
          api,
          out: "src/resources",
          // The module that mounts them all, which is where their schemas meet.
          app: api === "axum" ? "src/app.rs" : "src/app.ts",
          openapi: "/openapi.json",
        },
        resources: names.map((name, at) => ({
          schema: `schemas/${name}.json`,
          ...(at === 0 && operations !== undefined ? { operations } : {}),
        })),
      },
      root,
    );
  };
  const errors = (outcome: Awaited<ReturnType<typeof generateProject>>): readonly string[] =>
    outcome.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error")
      .map((diagnostic) => diagnostic.message);

  it("are refused where one is the other's issue of a row, and both are named", async () => {
    // `Order` takes a file of records, and an issue of one of its rows is an
    // `OrderRowIssue`: the name of the other resource's record. The app
    // spread both into one object, and the second replaced the first.
    const refused = await project("row-issue", ["Order", "OrderRowIssue"]);

    expect(refused.kind).toBe("failed");
    expect(errors(refused)).toHaveLength(1);
    expect(errors(refused)[0]).toContain('"Order" and "OrderRowIssue"');
    expect(errors(refused)[0]).toContain('both call a schema "OrderRowIssue"');
    expect(errors(refused)[0]).toContain('Give one a different "name".');
  });

  it("are refused where one is the other's record without its key", async () => {
    const refused = await project("without-key", ["Order", "OrderWithoutKey"]);

    expect(refused.kind).toBe("failed");
    expect(errors(refused)[0]).toContain('both call a schema "OrderWithoutKey"');
  });

  it("are refused the same way where the routes are Rust", async () => {
    const refused = await project("row-issue-rust", ["Order", "OrderRowIssue"], "axum");

    expect(refused.kind).toBe("failed");
    expect(errors(refused)[0]).toContain('both call a schema "OrderRowIssue"');
  });

  it("are refused where one's issue of a row is the other's issue, in either language", async () => {
    // An `Order`'s issue of a row and an `OrderRow`'s issue: two shapes, one
    // name. The Rust output listed what it files and has always refused the
    // pair; the TypeScript output filed the same and listed less.
    const refused = await Promise.all([
      project("row", ["Order", "OrderRow"]),
      project("row-rust", ["Order", "OrderRow"], "axum"),
    ]);

    expect(refused.map((outcome) => outcome.kind)).toEqual(["failed", "failed"]);
    expect(refused.map((outcome) => errors(outcome)[0])).toEqual(
      refused.map(
        () =>
          '"Order" and "OrderRow" both call a schema "OrderRowIssue" in the API\'s description, where there is one schema to a name: the second would replace the first, and the document would describe one of them wrongly without being invalid. Give one a different "name".',
      ),
    );
  });

  it("are let through where the first takes no file, and so files no issue of a row", async () => {
    const through = await Promise.all(
      (["hono", "axum"] as const).map((api) =>
        project(`row-read-only-${api}`, ["Order", "OrderRow"], api, ["list", "read"]),
      ),
    );

    expect(through.map(errors)).toEqual([[], []]);
  });

  it("are let through where no name of one is a name of the other", async () => {
    expect(errors(await project("apart", ["Order", "OrderLine"]))).toEqual([]);
    expect(errors(await project("apart-rust", ["Order", "OrderLine"], "axum"))).toEqual([]);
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

  // `export const profileForm = z.object(...)` is read as Profile, and the
  // form's own module calls react-hook-form's object `profileForm`.
  it("is no name the form's own module declares", () => {
    const written = (exportName: string): string =>
      reactHookFormAdapter({
        form: {
          name: "Profile",
          fields: [
            {
              path: ["name"],
              label: "Name",
              optional: false,
              nullable: false,
              shape: { kind: "string" },
            },
          ],
          diagnostics: [],
        },
        schemaModule: "schema",
        schemaExport: schemaExportFor(exportName, "Profile"),
      }).files[0]?.content ?? "";

    ["profileForm", "profileFormSchema", "profileSchema", "signup"].forEach((exportName) => {
      const module = written(exportName);

      expect(module).toContain("export const profileForm: ");
      expect(saidTwice(module, "form.ts")).toEqual([]);
    });
  });
});
