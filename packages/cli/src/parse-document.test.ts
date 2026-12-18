import { describe, expect, it } from "vitest";

import { parseDocument } from "./parse-document.js";

// A YAML merge key (`<<`), which is how a YAML schema says "everything that
// one has, and these". What is asked: that it is read as one, that what
// stops a document holding itself or growing without end still does when
// the alias is merged and not just used, and that a property that really is
// called `<<` is still a property.

const yaml = (...lines: readonly string[]): ReturnType<typeof parseDocument> =>
  parseDocument("schema.yaml", `${lines.join("\n")}\n`);

const documentOf = (parsed: ReturnType<typeof parseDocument>): unknown =>
  parsed.kind === "parsed" ? parsed.document : parsed.message;

const messageOf = (parsed: ReturnType<typeof parseDocument>): string =>
  parsed.kind === "invalid" ? parsed.message : "";

describe("a YAML merge key", () => {
  it("gives a map what the one it names holds, and is no property called <<", () => {
    // What it was read as before: a property named "<<" holding the whole
    // of the base, and none of the base's own properties.
    expect(
      documentOf(
        yaml(
          "$defs:",
          "  base: &base",
          "    id: { type: string }",
          "    name: { type: string }",
          "type: object",
          "properties:",
          "  <<: *base",
          "  count: { type: integer }",
        ),
      ),
    ).toEqual({
      $defs: { base: { id: { type: "string" }, name: { type: "string" } } },
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        count: { type: "integer" },
      },
    });
  });

  it("gives way to what the map says itself, and takes several in the order they are named", () => {
    expect(
      documentOf(
        yaml(
          "a: &a { x: 1 }",
          "b: &b { x: 2, y: 2 }",
          "own: { x: 9, <<: *a }",
          "both: { <<: [*a, *b], z: 3 }",
          "written: { <<: { x: 4 }, z: 3 }",
        ),
      ),
    ).toMatchObject({
      own: { x: 9 },
      both: { x: 1, y: 2, z: 3 },
      written: { x: 4, z: 3 },
    });
  });

  it("is a property where it is written as one: quoted in YAML, or in a JSON document", () => {
    const properties = { "<<": { type: "string" }, count: { type: "integer" } };

    expect(
      documentOf(yaml("properties:", '  "<<": { type: string }', "  count: { type: integer }")),
    ).toEqual({ properties });
    expect(documentOf(parseDocument("schema.json", JSON.stringify({ properties })))).toEqual({
      properties,
    });
    // JSON in a file called YAML is YAML, and its keys are quoted.
    expect(documentOf(parseDocument("schema.yaml", JSON.stringify({ properties })))).toEqual({
      properties,
    });
  });

  it("does not let a document hold itself: one merged into itself is refused, with where", () => {
    expect(messageOf(yaml("node: &n", "  <<: *n", "  a: 1"))).toContain(
      'the value at "node.<<" is one it is itself inside of',
    );
    expect(messageOf(yaml("a: &a", "  b:", "    <<: *a"))).toContain(
      'the value at "a.b.<<" is one it is itself inside of',
    );
    // And one that holds itself by a plain alias is refused as it was,
    // merged somewhere else or not.
    expect(messageOf(yaml("a: &a", "  b: *a", "c:", "  <<: *a"))).toContain(
      'the value at "a.b" is one it is itself inside of',
    );
  });

  it("does not get round the limit on how far aliases are expanded", () => {
    // Each level merges the one before twice: four thousand maps from
    // thirteen lines, if it were followed.
    const levels = Array.from({ length: 12 }, (_, at) => {
      const [before, name] = [String.fromCharCode(97 + at), String.fromCharCode(98 + at)];

      return `${name}: &${name} { l: { <<: *${before} }, r: { <<: *${before} } }`;
    });

    expect(messageOf(yaml("a: &a { k: { v: 1 } }", ...levels))).toContain("Excessive alias count");
  });

  it("is refused, and not read as a property, where what it names is no map", () => {
    expect(messageOf(yaml("properties:", "  <<: 3"))).toContain("Merge sources must be maps");
  });
});
