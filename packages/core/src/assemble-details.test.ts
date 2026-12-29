import { describe, expect, it } from "vitest";

import type { DetailsPart, DetailsSite, UiAdapter } from "./adapters.js";
import { assembleDetails, detailFields } from "./assemble-details.js";
import { ref } from "./component-ir.js";
import type { FieldNode, FieldShape } from "./form-ir.js";

// What a record that leaves out its blanks is drawn as is run in
// `examples/golden` (`blank-details.test.tsx`), and so is a value of one of
// several shapes (`shape-details.test.tsx`). Here: what no schema there has,
// the groups that hold nothing that can be shown and the shapes that cannot be.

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

  return {
    site: asked[0],
    omitted: omitted.map((entry) => entry.field.path.join(".")),
    reasons: omitted.map((entry) => entry.reason),
  };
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

describe("a value that may have one of several shapes", () => {
  const word = (value: string): FieldShape => ({
    kind: "enum",
    options: [{ value, label: value }],
  });
  const shaped = (tag: string, ...fields: readonly FieldNode[]): FieldShape => ({
    kind: "object",
    fields: [field(["card", "kind"], word(tag)), ...fields],
  });
  const photo = field(["card", "photo"], { kind: "file", multiple: false });
  const card = field(["card"], {
    kind: "union",
    discriminator: "kind",
    variants: [shaped("poll", photo), shaped("done", photo)],
  });
  const list = (of: FieldShape): FieldShape => ({ kind: "array", of });
  const readers = field(["readers"], { kind: "union", variants: [word("anyone"), list(text)] });
  const untold = field(["untold"], { kind: "union", variants: [text, { kind: "boolean" }] });
  const grids = field(["grids"], { kind: "union", variants: [word("none"), list(list(text))] });

  it("can be chosen where the form can fill it in, and by itself in a list", () => {
    const all = [card, field(["cards"], list(card.shape)), readers, untold, grids];

    expect(detailFields(all, true)).toEqual(["card", "cards", "readers"]);
    expect(detailFields(all, true, true)).toEqual(["card", "cards", "readers"]);
  });

  it("is left out where nothing tells its shapes apart, and says why", () => {
    const { site, omitted, reasons } = drawn(false, [
      untold,
      field(["untolds"], list(untold.shape)),
    ]);

    expect(site?.parts).toEqual([]);
    expect(omitted).toEqual(["untold", "untolds"]);
    expect(reasons).toEqual(["one of several shapes", "a list of things of several shapes"]);
  });

  // Drawn for its word alone, one that holds the list would show nothing.
  it("is left out whole where it is a word or a list that cannot be drawn", () => {
    const { site, omitted, reasons } = drawn(false, [grids]);

    expect(site?.parts).toEqual([]);
    expect(omitted).toEqual(["grids"]);
    expect(reasons).toEqual(["a list of lists"]);
  });

  it("names a field that two shapes have, and neither can show, once", () => {
    const { site, omitted } = drawn(false, [card]);

    expect(headingsOf(site?.parts ?? [])).toEqual(["card"]);
    expect(omitted).toEqual(["card.photo"]);
  });

  // Each of its parts is on a condition, and between them one always holds.
  it("does not make a record that shows its blanks one that may show nothing", () => {
    expect(drawn(false, [readers]).site?.parts).toHaveLength(2);
    expect(drawn(false, [readers]).site?.blank).toBeUndefined();
    expect(drawn(true, [readers]).site?.blank).toBeDefined();
  });
});
