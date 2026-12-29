import type { FieldNode, FieldShape } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { detailsShownOf, listColumnsOf } from "./layout.js";

// What a layout may name is asked of a whole project in
// `project-look-fields.test.ts`. Here: a field that may have one of several
// shapes, which no schema there has.

const field = (path: readonly string[], shape: FieldShape): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional: false,
  nullable: false,
  shape,
});

const word = (value: string): FieldShape => ({ kind: "enum", options: [{ value, label: value }] });

const card = field(["card"], {
  kind: "union",
  discriminator: "kind",
  variants: [
    { kind: "object", fields: [field(["card", "kind"], word("poll"))] },
    { kind: "object", fields: [field(["card", "kind"], word("done"))] },
  ],
});
const untold = field(["untold"], {
  kind: "union",
  variants: [{ kind: "string" }, { kind: "boolean" }],
});
const FIELDS = [field(["body"], { kind: "string" }), card, untold];

describe("a layout that names a field of one of several shapes", () => {
  it("may have it among a record's details, and is told where it leaves it out", () => {
    const named = detailsShownOf(["card"], FIELDS, FIELDS, "Message", ["layout"]);
    const unnamed = detailsShownOf(["body"], FIELDS, FIELDS, "Message", ["layout"]);

    expect(named).toMatchObject({ kind: "ok", value: ["card"] });
    expect(unnamed.diagnostics.map(({ message }) => message)).toEqual([
      'A record of Message is shown without a field that its layout does not name: "card". Name it in "details" to show it.',
    ]);
  });

  it("is refused one whose shapes nothing tells apart, and a column of either", () => {
    const details = detailsShownOf(["untold"], FIELDS, FIELDS, "Message", ["layout"]);
    const columns = listColumnsOf(["card"], FIELDS, FIELDS, "Message", ["layout"]);

    expect(details.kind).toBe("failed");
    expect(details.diagnostics.map(({ message }) => message)).toEqual([
      '"untold" cannot be among Message\'s details. It holds nothing that can be shown as text. The fields that can be: "body", "card".',
    ]);
    expect(columns.kind).toBe("failed");
  });
});
