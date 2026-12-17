import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { importSpecifier } from "./import-specifier.js";

// That a specifier written here *resolves* is the compiler's to say, and it
// says so in the golden project (examples/golden-api/src/extensions.test.ts).
// Here: which specifier each kind of module gets.

const folder = join("project", "src", "server", "readings");
const schema = (file: string): string => join("project", "schemas", file);

describe("the path from a generated folder back to an authored schema", () => {
  it("leaves off the extensions an import finds without being told", () => {
    expect(
      ["reading.ts", "reading.tsx", "reading.js"].map((file) =>
        importSpecifier(folder, schema(file)),
      ),
    ).toEqual(Array.from({ length: 3 }, () => "../../../schemas/reading"));
  });

  it("writes the extension a module has to be imported by", () => {
    // Dropped like the rest, each of these was a re-export of a module the
    // compiler could not find.
    expect(
      ["reading.mts", "reading.cts", "reading.mjs", "reading.cjs", "reading.MTS"].map((file) =>
        importSpecifier(folder, schema(file)),
      ),
    ).toEqual([
      "../../../schemas/reading.mjs",
      "../../../schemas/reading.cjs",
      "../../../schemas/reading.mjs",
      "../../../schemas/reading.cjs",
      "../../../schemas/reading.mjs",
    ]);
  });

  it("is a relative specifier even for a schema inside the folder itself", () => {
    expect(importSpecifier(folder, join(folder, "reading.ts"))).toBe("./reading");
    expect(importSpecifier(folder, join(folder, "reading.mts"))).toBe("./reading.mjs");
  });

  it("is relative for a folder or a file whose name begins with a dot", () => {
    // `.schemas/task` began with a dot, which was taken for "already
    // relative". To whatever resolves it, it is a package called `.schemas`.
    expect(importSpecifier(folder, join(folder, ".schemas", "task.ts"))).toBe("./.schemas/task");
    expect(importSpecifier(folder, join(folder, ".task.ts"))).toBe("./.task");
    expect(importSpecifier(folder, join(folder, "..schemas", "task.ts"))).toBe("./..schemas/task");
    // One that climbs is relative already, into such a folder or not.
    expect(importSpecifier(folder, join(folder, "..", ".schemas", "task.ts"))).toBe(
      "../.schemas/task",
    );
  });

  it("keeps a dot that is part of the name and not an extension to drop", () => {
    expect(importSpecifier(folder, schema("reading.schema.ts"))).toBe(
      "../../../schemas/reading.schema",
    );
  });
});
