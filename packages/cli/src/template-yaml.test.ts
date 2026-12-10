import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";

// Every YAML file a template or a part holds, read the way a cluster reads
// it: a key written twice in one mapping is an error, and not the second one
// winning. Two changes that each add a `volumes:` to the same pod merge
// without a conflict and leave a manifest that `kubectl` refuses, and nothing
// short of a cluster said so until this did. The files are read as they are
// kept and not as a project has them, so a layer's file is read whether or
// not any example is created with that layer.

const PROJECT = fileURLToPath(new URL("../../project/", import.meta.url));

const yamlUnder = async (directory: string): Promise<readonly string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const found = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory()
        ? yamlUnder(join(directory, entry.name))
        : Promise.resolve(/\.ya?ml$/.test(entry.name) ? [join(directory, entry.name)] : []),
    ),
  );

  return found.flat();
};

const files = [
  ...(await yamlUnder(join(PROJECT, "templates"))),
  ...(await yamlUnder(join(PROJECT, "parts"))),
].map((file) => [file.slice(PROJECT.length).replaceAll("\\", "/"), file] as const);

describe("the YAML a template is made of", () => {
  it("is found", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(files)("%s is read without a fault", async (_name, file) => {
    // The project's name stands where a created project has it. Without one
    // the two braces are a mapping inside a mapping, wherever they are not
    // in quotes.
    const text = (await readFile(file, "utf8")).replaceAll("{{slug}}", "tasks");
    const faults = parseAllDocuments(text, { uniqueKeys: true }).flatMap((document) =>
      document.errors.map((fault) => fault.message),
    );

    expect(faults).toEqual([]);
  });
});
