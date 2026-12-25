import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { componentsAliasOf, inferSchemaLibrary } from "./generate.js";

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
