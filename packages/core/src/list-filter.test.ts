import { describe, expect, it } from "vitest";

import type { ListRangeKind } from "./adapters.js";
import {
  LIST_FILTERS_ROW,
  LIST_RANGE_DAYS,
  foldedListFilters,
  listFilterControl,
  listRangeControl,
} from "./assemble-page.js";
import { isProse } from "./bindings.js";
import type { FieldNode, FieldShape } from "./form-ir.js";

/**
 * Which control a field a list can be narrowed by is asked for with. Which
 * fields a list can be narrowed by at all is the routes' to say, and is pinned
 * with them; this is the half that is about a person: whether "exactly this
 * value" is something anyone would type or pick.
 */

const field = (shape: FieldShape): FieldNode => ({
  path: ["it"],
  label: "It",
  optional: false,
  nullable: false,
  shape,
});

describe("the control a list is narrowed with", () => {
  it("is typed, for a short piece of text", () => {
    expect(listFilterControl(field({ kind: "string" }))).toEqual({ kind: "text" });
    expect(listFilterControl(field({ kind: "string", format: "email" }))).toEqual({ kind: "text" });
  });

  it("is typed as a number, for a number", () => {
    expect(listFilterControl(field({ kind: "number", integer: true }))).toEqual({ kind: "number" });
  });

  it("is picked from the schema's own values, by their labels, and held as text", () => {
    expect(
      listFilterControl(
        field({
          kind: "enum",
          options: [
            { value: "eur", label: "Euro" },
            { value: 3, label: "Three" },
          ],
        }),
      ),
    ).toEqual({
      kind: "choice",
      options: [
        { value: "eur", label: "Euro" },
        { value: "3", label: "Three" },
      ],
    });
  });

  it("is picked from yes and no, for true or false, spelled as the routes read them", () => {
    expect(listFilterControl(field({ kind: "boolean" }))).toEqual({
      kind: "choice",
      options: [
        { value: "true", label: "Yes" },
        { value: "false", label: "No" },
      ],
    });
  });

  it("is nothing for prose, which nobody types to the letter", () => {
    expect(listFilterControl(field({ kind: "string", format: "multiline" }))).toBeUndefined();
    expect(listFilterControl(field({ kind: "string", max: { value: 1000 } }))).toBeUndefined();
  });

  it("is typed for prose where the routes look in its text: part of a paragraph is what somebody knows", () => {
    expect(listFilterControl(field({ kind: "string", format: "multiline" }), true)).toEqual({
      kind: "text",
    });
    expect(listFilterControl(field({ kind: "string", max: { value: 1000 } }), true)).toEqual({
      kind: "text",
    });
    // Never a secret, whatever the routes are said to do.
    expect(listFilterControl(field({ kind: "string", format: "password" }), true)).toBeUndefined();
  });

  it("is nothing for a secret", () => {
    expect(listFilterControl(field({ kind: "string", format: "password" }))).toBeUndefined();
  });

  it("is nothing for what no list is narrowed by", () => {
    const shapes: readonly FieldShape[] = [
      { kind: "date", time: false, encoding: "iso-string" },
      { kind: "array", of: { kind: "string" } },
      { kind: "object", fields: [] },
      { kind: "file", multiple: false },
      { kind: "unsupported", reason: "unreadable" },
    ];

    expect(shapes.map((shape) => listFilterControl(field(shape)))).toEqual(
      shapes.map(() => undefined),
    );
  });
});

describe("the control one end of a range is asked for with", () => {
  it("is typed, for a number, and says which kind so that a kit can offer the keys for it", () => {
    expect(listRangeControl("integer")).toEqual({ kind: "whole" });
    expect(listRangeControl("number")).toEqual({ kind: "decimal" });
  });

  it("is a day picked, for a day, from the first day there is to ask about to the last", () => {
    expect(listRangeControl("date")).toEqual({
      kind: "day",
      first: "0001-01-01",
      last: "9999-12-31",
    });
    // The years ISO text spells in four digits, but for the one no calendar
    // a database keeps has. Left untold, a browser's control lets a year run
    // to six.
    expect(LIST_RANGE_DAYS).toEqual({ first: "0001-01-01", last: "9999-12-31" });
  });

  it("is a day picked for a point in time as well: nobody narrows a list to the second", () => {
    expect(listRangeControl("instant")).toEqual(listRangeControl("date"));
  });

  it("is one of three a kit has to draw, whatever the routes have a range of", () => {
    const kinds: readonly ListRangeKind[] = ["integer", "number", "date", "instant"];

    expect([...new Set(kinds.map((kind) => listRangeControl(kind).kind))].sort()).toEqual([
      "day",
      "decimal",
      "whole",
    ]);
  });
});

describe("the controls of a list that are folded away", () => {
  const range = (name: string) => ({ from: `${name}.from`, to: `${name}.to` });

  it("are none while a row holds them all: a field is one box and a range is two", () => {
    expect(LIST_FILTERS_ROW).toBe(4);
    expect(foldedListFilters(["a", "b", "c", "d"], [])).toEqual([]);
    expect(foldedListFilters(["a", "b"], [range("made")])).toEqual([]);
    expect(foldedListFilters([], [range("made"), range("changed")])).toEqual([]);
    expect(foldedListFilters([], [])).toEqual([]);
  });

  it("are the first that would take the row past what it holds, and every one after it", () => {
    expect(foldedListFilters(["a", "b", "c", "d", "e"], [])).toEqual(["e"]);
    // Both ends of a range, or neither: three fields leave room for half of one.
    expect(foldedListFilters(["a", "b", "c"], [range("made"), range("changed")])).toEqual([
      "made.from",
      "made.to",
      "changed.from",
      "changed.to",
    ]);
    expect(foldedListFilters(["a"], [range("made"), range("changed")])).toEqual([
      "changed.from",
      "changed.to",
    ]);
  });
});

describe("prose", () => {
  it("is text marked as several lines, or let run long enough to be a paragraph", () => {
    expect(isProse({ kind: "string", format: "multiline" })).toBe(true);
    expect(isProse({ kind: "string", max: { value: 256 } })).toBe(true);
  });

  it("is not a value with a short limit, or with none said", () => {
    expect(isProse({ kind: "string", max: { value: 255 } })).toBe(false);
    expect(isProse({ kind: "string" })).toBe(false);
  });
});
