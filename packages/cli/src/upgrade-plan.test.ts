import { describe, expect, it } from "vitest";

import {
  cliRangeIn,
  jsonChanges,
  leavesOut,
  mergeJson,
  stepFor,
  withCliRange,
} from "./upgrade-plan.js";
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

describe("a schema the project's config names", () => {
  const schemas = new Set([KEY]);

  it("is never dropped, edited or not, and is taken and merged as any other file is", () => {
    expect(stepFor({ key: KEY, existing: "as it was\n" }, manifest, schemas)?.kind).toBe("schema");
    expect(stepFor({ key: KEY, existing: "mine\n" }, manifest, schemas)?.kind).toBe("schema");
    expect(
      stepFor({ key: KEY, next: "new\n", existing: "as it was\n" }, manifest, schemas)?.kind,
    ).toBe("take");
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

describe("what a package.json says differently", () => {
  it("names each value as deep as it is, in a section that arrives as well", () => {
    expect(
      jsonChanges(
        { name: "a", scripts: { dev: "x", old: "y" }, files: [1] },
        { name: "a", scripts: { dev: "z" }, files: [1, 2], extra: { b: "c" } },
      ),
    ).toEqual([
      { at: ["scripts", "dev"], from: "x", to: "z" },
      { at: ["scripts", "old"], from: "y", to: undefined },
      { at: ["files"], from: [1], to: [1, 2] },
      { at: ["extra", "b"], from: undefined, to: "c" },
    ]);
    expect(jsonChanges({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual([]);
  });

  it("holds formation's own range in whichever section it is", () => {
    expect(cliRangeIn('{"devDependencies":{"@formationjs/cli":"workspace:*"}}')).toBe(
      "workspace:*",
    );
    expect(cliRangeIn('{"dependencies":{"@formationjs/cli":"^1.0.0"}}')).toBe("^1.0.0");
    expect(cliRangeIn('{"dependencies":{}}')).toBeUndefined();
    expect(cliRangeIn("not json")).toBeUndefined();
    expect(cliRangeIn(undefined)).toBeUndefined();
  });

  it("moves the range in the section it is in, and puts it in none where it is in none", () => {
    const moved = withCliRange(
      '{"name":"app","dependencies":{"@formationjs/cli":"~0.6.0","zod":"^4.0.0"}}',
      "^0.7.0",
    );

    expect(moved?.at).toEqual(["dependencies", "@formationjs/cli"]);
    expect(JSON.parse(moved?.content ?? "")).toEqual({
      name: "app",
      dependencies: { "@formationjs/cli": "^0.7.0", zod: "^4.0.0" },
    });
    expect(withCliRange('{"dependencies":{}}', "^0.7.0")).toBeUndefined();
  });

  it("tells a range that leaves a version out, and says nothing of one it cannot read", () => {
    const pairs = [
      ["^0.6.2", "0.6.2", false],
      ["^0.6.2", "0.6.9", false],
      ["^0.6.2", "0.7.0", true],
      ["^0.6.2", "0.6.1", true],
      ["^0.0.2", "0.0.3", true],
      ["^1.2.0", "1.9.0", false],
      ["^1.2.0", "2.0.0", true],
      ["~1.2.0", "1.3.0", true],
      ["0.6.2", "0.6.3", true],
      ["workspace:*", "0.7.0", false],
      ["latest", "0.7.0", false],
      [">=0.6 <1", "0.7.0", false],
    ] as const;

    expect(pairs.map(([range, version]) => leavesOut(range, version))).toEqual(
      pairs.map(([, , left]) => left),
    );
  });
});
