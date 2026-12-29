import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GenerateOptions } from "./generate.js";
import { componentsAliasOf, inferSchemaLibrary, runGenerate } from "./generate.js";

describe("inferSchemaLibrary", () => {
  /** What a file of this name and text is taken for. The folder is removed again. */
  const taken = async (name: string, text: string): Promise<string | undefined> => {
    const folder = await mkdtemp(join(tmpdir(), "formation-kind-"));

    try {
      await writeFile(join(folder, name), text);

      return await inferSchemaLibrary(join(folder, name));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };

  const describing = (property: string): string =>
    JSON.stringify(
      { type: "object", properties: { [property]: { type: "string" } }, required: [property] },
      null,
      2,
    );

  it("takes a document for OpenAPI when it says so at its top", async () => {
    expect(await taken("api.json", JSON.stringify({ openapi: "3.1.0", paths: {} }, null, 2))).toBe(
      "openapi",
    );
    expect(await taken("api.json", '{"swagger":"2.0"}')).toBe("openapi");
    expect(await taken("api.yaml", "openapi: 3.1.0\npaths: {}\n")).toBe("openapi");
    expect(await taken("api.yml", '"openapi": "3.1.0"\n')).toBe("openapi");
  });

  it("does not take a JSON Schema for OpenAPI because an object it describes has that property", async () => {
    // formation's own config schema is one: `server` has a property named
    // `openapi`, on a line of its own. The command printed for running the
    // same thing again then said `--schema openapi`.
    expect(await taken("config.json", describing("openapi"))).toBe("json-schema");
    expect(await taken("config.json", describing("swagger"))).toBe("json-schema");
    expect(
      await taken(
        "config.yaml",
        "type: object\nproperties:\n  openapi:\n    type: string\n  swagger:\n    type: string\n",
      ),
    ).toBe("json-schema");
  });

  it("goes by the extension for anything else", async () => {
    expect(await taken("signup.ts", "export const signup = 1;")).toBe("zod");
    expect(await taken("signup.json", "not json at all")).toBe("json-schema");
    expect(await taken("signup.txt", "openapi: 3.1.0")).toBeUndefined();
  });
});

describe("componentsAliasOf", () => {
  it("reads where the app keeps its copied-in components", () => {
    expect(
      componentsAliasOf(JSON.stringify({ aliases: { ui: "~/ui", components: "~/components" } })),
    ).toBe("~/ui");
  });

  it("falls back the way shadcn does when only the components alias is set", () => {
    expect(componentsAliasOf(JSON.stringify({ aliases: { components: "#app/components" } }))).toBe(
      "#app/components/ui",
    );
  });

  it("answers nothing, so the default applies, when the file does not say", () => {
    expect(componentsAliasOf(undefined)).toBeUndefined();
    expect(componentsAliasOf(JSON.stringify({ style: "new-york" }))).toBeUndefined();
    expect(componentsAliasOf(JSON.stringify({ aliases: { ui: 3 } }))).toBeUndefined();
    expect(componentsAliasOf(JSON.stringify(["aliases"]))).toBeUndefined();
  });

  it("does not fail generation over a components.json that is not JSON", () => {
    // shadcn's own CLI is the one to complain about that file.
    expect(componentsAliasOf("{ aliases: ")).toBeUndefined();
  });
});

describe("what a run at a terminal says of what it did not generate", () => {
  // Two fields no form is made for, and one that is only approximated.
  const SIGNUP = JSON.stringify({
    title: "Signup",
    type: "object",
    required: ["email"],
    properties: {
      email: { type: "string", format: "email" },
      x: { type: "null" },
      u: { oneOf: [{ type: "string" }, { type: "number" }] },
      w: { type: "string", format: "weird-format" },
    },
  });
  const FORM = "forms/SignupForm/SignupForm.tsx";
  const options: GenerateOptions = {
    framework: "react",
    state: "zustand",
    ui: "mui",
    syntax: "ts",
    tests: [],
    out: "./forms",
    force: false,
    dryRun: false,
  };
  /** One run, with every line it sent to either stream, in the order they were sent. */
  const heard = async (
    cwd: string,
    more: Partial<GenerateOptions> = {},
  ): Promise<Readonly<{ code: number; lines: readonly string[] }>> => {
    const lines: string[] = [];
    const hear = (text: unknown = ""): void => {
      lines.push(
        ...String(text)
          .replace(/\u001b\[\d+m/g, "")
          .split("\n"),
      );
    };

    vi.spyOn(console, "log").mockImplementation(hear);
    vi.spyOn(console, "error").mockImplementation(hear);

    const code = await runGenerate("f.json", { ...options, ...more }, cwd);

    vi.restoreAllMocks();

    return { code, lines };
  };
  const warned = (lines: readonly string[]): readonly string[] =>
    lines.filter((line) => line.startsWith("warn Not generated:"));
  const inFolder = async (body: (cwd: string) => Promise<void>): Promise<void> => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-generate-said-"));

    try {
      // A project's own formatter options, which a folder outside any project has none of.
      await writeFile(join(cwd, ".prettierrc.json"), "{}", "utf8");
      await writeFile(join(cwd, "f.json"), SIGNUP, "utf8");
      await body(cwd);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says each field it left out after everything else, where the run went through", () =>
    inFolder(async (cwd) => {
      const { code, lines } = await heard(cwd);

      expect(code).toBe(0);
      expect(warned(lines)).toHaveLength(2);
      expect(lines.slice(-2)).toEqual(warned(lines));
      expect(await readFile(join(cwd, FORM), "utf8")).toContain("email");
    }));

  // Whoever decides whether to pass --force was not told that two fields are
  // in no form: the warnings were printed after the files, which a refused run
  // never reached.
  it("says them in a run refused for a file somebody edited too, before what stopped it", () =>
    inFolder(async (cwd) => {
      await heard(cwd);
      await appendFile(join(cwd, FORM), "// mine\n", "utf8");

      const before = await readFile(join(cwd, FORM), "utf8");
      const { code, lines } = await heard(cwd);
      const stopped = lines.findIndex((line) => line.startsWith("Refusing to overwrite a file"));

      expect(code).toBe(1);
      expect(stopped).toBeGreaterThan(-1);
      expect(warned(lines)).toHaveLength(2);
      expect(warned(lines.slice(0, stopped))).toHaveLength(2);
      // The note comes once, and first, as it does in a run that goes through.
      expect(lines.filter((line) => line.startsWith("info String format"))).toHaveLength(1);
      expect(lines[0]).toMatch(/^info String format/);
      // And nothing was written over the edit.
      expect(await readFile(join(cwd, FORM), "utf8")).toBe(before);
    }));

  it("says them once where --force lets the run through", () =>
    inFolder(async (cwd) => {
      await heard(cwd);
      await appendFile(join(cwd, FORM), "// mine\n", "utf8");

      const { code, lines } = await heard(cwd, { force: true });

      expect(code).toBe(0);
      expect(warned(lines)).toHaveLength(2);
      expect(await readFile(join(cwd, FORM), "utf8")).not.toContain("// mine");
    }));

  it("says them in a run that could not be laid out by the project's own formatter", () =>
    inFolder(async (cwd) => {
      await writeFile(
        join(cwd, ".prettierrc.json"),
        '{ "plugins": ["no-such-plugin-of-anybody"] }',
      );

      const { code, lines } = await heard(cwd);

      expect(code).toBe(1);
      expect(warned(lines)).toHaveLength(2);
      expect(lines.filter((line) => line.startsWith("error "))).not.toEqual([]);
      // What stopped it is the last thing said.
      expect(lines[lines.length - 1]).toMatch(/^error /);
    }));
});
