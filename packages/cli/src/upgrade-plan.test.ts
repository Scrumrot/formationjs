import { describe, expect, it } from "vitest";

import { mergeJson, stepFor } from "./upgrade-plan.js";
import { fingerprintOf } from "./write.js";

const KEY = "src/server.ts";
const manifest = {
  version: 1 as const,
  files: { [KEY]: fingerprintOf(KEY, "as it was\n") },
};
const kindOf = (next?: string, existing?: string, known = true): string | undefined =>
  stepFor(
    {
      key: KEY,
      ...(next === undefined ? {} : { next }),
      ...(existing === undefined ? {} : { existing }),
    },
    known ? manifest : { version: 1, files: {} },
  )?.kind;

describe("what is done with a file of the template", () => {
  it("takes the template's where nobody here edited it, whatever git made of its line ends", () => {
    expect(kindOf("new\n", "as it was\n")).toBe("take");
    expect(kindOf("new\n", "as it was\r\n")).toBe("take");
    expect(kindOf("new\n", undefined, false)).toBe("take");
  });

  it("leaves one edited here where the template did not change it, and merges where it did", () => {
    expect(kindOf("as it was\n", "mine\n")).toBe("keep");
    expect(kindOf("new\n", "mine\n")).toBe("both");
    expect(kindOf("new\n", "new\n")).toBe("same");
  });

  it("does not bring back what the project deleted, nor take a file it has no record of", () => {
    expect(kindOf("new\n")).toBe("deleted");
    expect(kindOf("new\n", "mine\n", false)).toBe("stranger");
  });

  it("drops what the template no longer has only where nobody edited it", () => {
    expect(kindOf(undefined, "as it was\n")).toBe("drop");
    expect(kindOf(undefined, "mine\n")).toBe("release");
    expect(kindOf()).toBeUndefined();
  });
});

describe("JSON merged as a value", () => {
  it("takes a version that moved beside a dependency the project added, which as text are one conflict", () => {
    expect(
      mergeJson(
        { name: "app", dependencies: { hono: "^4.1.0", zod: "^4.0.0" } },
        { name: "app", dependencies: { hono: "^4.1.0", ky: "^1.0.0", zod: "^4.0.0" } },
        { name: "app", dependencies: { hono: "^4.9.0", pg: "^8.0.0", zod: "^4.0.0" } },
      ),
    ).toEqual({
      value: {
        name: "app",
        dependencies: { hono: "^4.9.0", ky: "^1.0.0", zod: "^4.0.0", pg: "^8.0.0" },
      },
      conflicts: [],
    });
  });

  it("removes what one side removed and the other left alone", () => {
    expect(mergeJson({ a: 1, b: 1, c: 1 }, { b: 1, c: 1 }, { a: 1, b: 1 })).toEqual({
      value: { b: 1 },
      conflicts: [],
    });
  });

  it("keeps the project's where both changed one thing, and says which", () => {
    expect(
      mergeJson(
        { s: { dev: "a", x: [1] } },
        { s: { dev: "b", x: [1, 2] } },
        { s: { dev: "c", x: [1, 3] } },
      ),
    ).toEqual({
      value: { s: { dev: "b", x: [1, 2] } },
      conflicts: [
        ["s", "dev"],
        ["s", "x"],
      ],
    });
    // Removed here and changed there is a change on both sides too.
    expect(mergeJson({ a: 1 }, {}, { a: 2 })).toEqual({ value: {}, conflicts: [["a"]] });
  });
});
