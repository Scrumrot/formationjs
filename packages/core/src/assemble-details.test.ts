import { describe, expect, it } from "vitest";

import type { DetailsPart, DetailsSite, UiAdapter } from "./adapters.js";
import { assembleDetails, detailFields } from "./assemble-details.js";
import { ref } from "./component-ir.js";
import type { FieldNode, FieldShape } from "./form-ir.js";

// What a record that leaves out its blanks is drawn as is run in
// `examples/golden` (`blank-details.test.tsx`). Here: the groups no schema
// there has, which hold nothing that can be shown.

const field = (path: readonly string[], shape: FieldShape, optional = false): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional,
  nullable: false,
  shape,
});

const text: FieldShape = { kind: "string" };
const empty: FieldShape = { kind: "object", fields: [] };
const grid = (path: readonly string[]): FieldNode =>
  field(path, { kind: "array", of: { kind: "array", of: text } });

const FIELDS: readonly FieldNode[] = [
  field(["note"], text, true),
  field(["must"], empty),
  field(["may"], empty, true),
  field(["plan"], { kind: "object", fields: [grid(["plan", "cells"])] }),
  field(["outer"], { kind: "object", fields: [field(["outer", "inner"], empty)] }),
  field(["rows"], { kind: "array", of: empty }),
];

/** What the UI adapter is asked to draw, and what the record says it leaves out. */
const drawn = (hideBlank: boolean, fields: readonly FieldNode[] = FIELDS) => {
  const asked: DetailsSite[] = [];
  const ui = {
    imports: {},
    details: (site: DetailsSite) => {
      asked.push(site);

      return ref("drawn");
    },
  } as unknown as UiAdapter;
  const { omitted } = assembleDetails(
    {
      name: "Visit",
      noun: "visit",
      fields,
      record: { type: "Visit", from: "./model", wire: true },
      hideBlank,
    },
    ui,
  );

  return { site: asked[0], omitted: omitted.map((entry) => entry.field.path.join(".")) };
};

const headingsOf = (parts: readonly DetailsPart[]): readonly string[] =>
  parts.flatMap((part) =>
    part.kind === "held"
      ? headingsOf([part.part])
      : part.kind === "group"
        ? [part.heading, ...headingsOf(part.parts)]
        : part.kind === "list"
          ? [part.heading]
          : [],
  );

describe("a group with nothing in it that can be shown", () => {
  it("is left out of a record that leaves out its blanks, and named as not shown", () => {
    const { site, omitted } = drawn(true);

    expect(headingsOf(site?.parts ?? [])).toEqual([]);
    expect(omitted).toEqual(["must", "may", "plan", "plan.cells", "outer", "outer.inner", "rows"]);
    // A required one was counted as always shown, and the line that says
    // nothing is filled in was never written.
    expect(site?.blank?.words).toBe("Nothing in this visit is filled in.");
  });

  // Chosen alone, it was a component that never read the record it is handed.
  it("cannot be chosen for a record that leaves out its blanks, and can for one that does not", () => {
    expect(detailFields(FIELDS, true, true)).toEqual(["note"]);
    expect(detailFields(FIELDS, true)).toEqual(["note", "must", "may", "plan", "outer", "rows"]);
  });

  it("takes nothing with it from a group that also holds something", () => {
    const { site, omitted } = drawn(true, [
      field(["place"], {
        kind: "object",
        fields: [field(["place", "town"], text), field(["place", "map"], empty)],
      }),
    ]);

    expect(headingsOf(site?.parts ?? [])).toEqual(["place"]);
    expect(omitted).toEqual(["place.map"]);
  });

  it("keeps its heading where blanks are shown", () => {
    const { site, omitted } = drawn(false);

    expect(headingsOf(site?.parts ?? [])).toEqual([
      "must",
      "may",
      "plan",
      "outer",
      "inner",
      "rows",
    ]);
    expect(omitted).toEqual(["plan.cells"]);
    expect(site?.blank).toBeUndefined();
  });
});
