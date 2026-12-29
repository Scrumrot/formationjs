import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { componentsAliasOf, inferSchemaLibrary } from "./generate.js";

// A file that begins with the mark some editors begin one with (U+FEFF) is
// the document it shows: every schema and config is read through
// `read-text.ts`, which takes the mark off. Two readers here went round it.
// What kind of document a schema is was asked of its text with the mark left
// on, so an OpenAPI document saved from such an editor was read as one and
// then printed as `--schema json-schema` in the command that runs the same
// thing again. And a `components.json` saved the same way was taken for a
// broken one, so a form imported the kit's components from the default place.

const MARK = "\uFEFF";

describe("a file that begins with a byte order mark", () => {
  /** What a file of this name and text is taken for. The folder is removed again. */
  const taken = async (name: string, text: string): Promise<string | undefined> => {
    const folder = await mkdtemp(join(tmpdir(), "formation-marked-"));

    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    await writeFile(join(folder, name), text, "utf8");

    return inferSchemaLibrary(join(folder, name));
  };

  const api = JSON.stringify({ openapi: "3.1.0", paths: {} }, null, 2);

  it("is the kind of schema it is without the mark", async () => {
    expect(await taken("api.json", api)).toBe("openapi");
    expect(await taken("api.json", `${MARK}${api}`)).toBe("openapi");
    expect(await taken("api.json", `${MARK}{"swagger":"2.0"}`)).toBe("openapi");
    // YAML's top is what starts a line, and the mark was in front of the first.
    expect(await taken("api.yaml", `${MARK}openapi: 3.1.0\npaths: {}\n`)).toBe("openapi");
    // And one that is no OpenAPI document is not made one by it.
    expect(
      await taken(
        "config.json",
        `${MARK}${JSON.stringify({ type: "object", properties: { openapi: { type: "string" } } })}`,
      ),
    ).toBe("json-schema");
    // One that is not text at all is still its extension's: reading it says why.
    expect(await taken("api.json", `${MARK}${MARK}${api}`)).toBe("json-schema");
  });

  it("is the components.json it is without the mark", () => {
    const written = JSON.stringify({ aliases: { ui: "@/kit/ui" } });

    expect(componentsAliasOf(written)).toBe("@/kit/ui");
    expect(componentsAliasOf(`${MARK}${written}`)).toBe("@/kit/ui");
    // One mark is an editor's. What follows a second is not the document.
    expect(componentsAliasOf(`${MARK}${MARK}${written}`)).toBeUndefined();
    expect(componentsAliasOf(`${MARK}not json`)).toBeUndefined();
  });
});
