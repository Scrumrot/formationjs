import { describe, expect, it } from "vitest";

import { columnFields } from "./assemble-table.js";
import type { FieldNode, FieldShape } from "./form-ir.js";
import type { FormLayout } from "./layout.js";
import { LAYOUT_COLUMNS, laidOut, widestOf } from "./layout.js";

/**
 * Where a layout puts a form's fields, as data and before anything is drawn:
 * the rule every UI kit's sections are then drawn from. What matters most is
 * the one thing a layout may never do, which is lose a field.
 */

const field = (name: string, shape: FieldShape = { kind: "string" }): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  shape,
});

const FIELDS = ["name", "taxId", "status", "email", "notes"].map((name) => field(name));

/** A laid-out form as names: each section's title, its columns, and its fields with which are wide. */
const shapeOf = (layout: FormLayout, fields: readonly FieldNode[] = FIELDS) =>
  laidOut(fields, layout).sections.map((section) => ({
    ...(section.title === undefined ? {} : { title: section.title }),
    columns: section.columns,
    cells: section.cells.map((cell) => `${cell.field.path.join(".")}${cell.wide ? "*" : ""}`),
  }));

describe("a form's fields, as a layout places them", () => {
  it("puts each section's fields in the layout's order, which need not be the schema's", () => {
    expect(
      shapeOf({
        sections: [
          { title: "Contact", columns: 2, fields: ["email", "name"], wide: [] },
          { columns: 3, fields: ["notes", "status", "taxId"], wide: ["notes"] },
        ],
      }),
    ).toEqual([
      { title: "Contact", columns: 2, cells: ["email", "name"] },
      { columns: 3, cells: ["notes*", "status", "taxId"] },
    ]);
  });

  it("never drops a field: what no section names comes last, untitled, in one column, in the schema's order", () => {
    const layout: FormLayout = {
      sections: [{ title: "Contact", columns: 2, fields: ["email"], wide: ["email"] }],
    };

    expect(shapeOf(layout)).toEqual([
      { title: "Contact", columns: 2, cells: ["email*"] },
      { columns: 1, cells: ["name", "taxId", "status", "notes"] },
    ]);
    expect(laidOut(FIELDS, layout).unplaced.map((left) => left.path[0])).toEqual([
      "name",
      "taxId",
      "status",
      "notes",
    ]);
    // Every field is in exactly one cell, whatever the layout says.
    expect(
      laidOut(FIELDS, layout)
        .sections.flatMap((section) => section.cells.map((cell) => cell.field.path[0]))
        .sort(),
    ).toEqual(FIELDS.map((each) => each.path[0]).sort());
  });

  it("adds no last section where every field has a place, and is all of them where there are no sections", () => {
    expect(
      shapeOf({
        sections: [{ columns: 1, fields: ["name", "taxId", "status", "email", "notes"], wide: [] }],
      }),
    ).toEqual([{ columns: 1, cells: ["name", "taxId", "status", "email", "notes"] }]);
    expect(shapeOf({ sections: [] })).toEqual([
      { columns: 1, cells: ["name", "taxId", "status", "email", "notes"] },
    ]);
    expect(laidOut(FIELDS, { sections: [] }).unplaced).toEqual(FIELDS);
  });

  it("places nothing for a name that is no field's, which whoever reads a layout refuses first", () => {
    expect(
      shapeOf({ sections: [{ columns: 2, fields: ["name", "phone"], wide: ["phone"] }] }),
    ).toEqual([
      { columns: 2, cells: ["name"] },
      { columns: 1, cells: ["taxId", "status", "email", "notes"] },
    ]);
  });

  it("places a group, a list or a choice of shapes whole, by its own name", () => {
    const nested = [
      field("name"),
      field("address", {
        kind: "object",
        fields: [{ ...field("city"), path: ["address", "city"] }],
      }),
      field("contacts", { kind: "array", of: { kind: "string" } }),
    ];

    expect(
      shapeOf(
        { sections: [{ columns: 2, fields: ["address", "name"], wide: ["address"] }] },
        nested,
      ),
    ).toEqual([
      { columns: 2, cells: ["address*", "name"] },
      { columns: 1, cells: ["contacts"] },
    ]);
  });

  it("is as wide as its widest section, and one column wide with none", () => {
    const section = (columns: 1 | 2 | 3) => ({ columns, fields: ["name"], wide: [] });

    expect(LAYOUT_COLUMNS).toEqual([1, 2, 3]);
    expect(widestOf({ sections: [] })).toBe(1);
    expect(widestOf({ sections: [section(1)] })).toBe(1);
    expect(widestOf({ sections: [section(2), section(1)] })).toBe(2);
    expect(widestOf({ sections: [section(1), section(3), section(2)] })).toBe(3);
  });
});

describe("the fields a table can have a column for", () => {
  it("are those with one line of text to show: not a list, and not a group that may be absent", () => {
    const fields = [
      field("name"),
      field("address", {
        kind: "object",
        fields: [{ ...field("city"), path: ["address", "city"] }],
      }),
      { ...field("billing", { kind: "object", fields: [field("city")] }), optional: true },
      field("contacts", { kind: "array", of: { kind: "string" } }),
      field("done", { kind: "boolean" }),
    ];
    const names = columnFields(fields, true);

    expect(names).toContain("name");
    expect(names).toContain("done");
    expect(names).not.toContain("contacts");
    // What a layout's `list` may name is exactly this, so the two cannot
    // come to disagree about which fields a table shows.
    expect(names.every((name) => fields.some((each) => each.path[0] === name))).toBe(true);
  });
});
