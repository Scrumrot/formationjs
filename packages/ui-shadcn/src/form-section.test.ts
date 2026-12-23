import type { ElementNode } from "@formationjs/core";
import { element, text } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { shadcnAdapter } from "./index.js";

// One section of a form that was given a layout, as shadcn/ui draws it.
//
// What is asserted here is the tree the adapter hands back, and the classes
// on it. The same sections as files a project is written are
// `project-look.test.ts` in the CLI.

const control = (name: string): ElementNode => element("TextControl", [], [text(name)]);

const cells = (...names: readonly string[]) =>
  names.map((name) => ({ node: control(name), wide: false }));

/** An element's tag with its class where it has one, and its children's: the shape of a tree. */
const shape = (node: ElementNode): unknown => {
  if (node.kind === "text") return node.value;
  if (node.kind !== "element") return node.kind;

  const named = node.props.flatMap((prop) =>
    prop.kind === "static" && prop.name === "className" ? [String(prop.value)] : [],
  );
  const tag = named.length === 0 ? node.tag : `${node.tag}.${named.join(" ")}`;

  return node.children.length === 0 ? tag : { [tag]: node.children.map(shape) };
};

const { formSection } = shadcnAdapter();

const TWO = "grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2";
const THREE = "grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3";

describe("a form's section under shadcn/ui", () => {
  it("is a grid of its cells: one column on a phone, two from sm", () => {
    expect(shape(formSection({ columns: 2, cells: cells("name", "email") }))).toEqual({
      [`div.${TWO}`]: [{ TextControl: ["name"] }, { TextControl: ["email"] }],
    });
  });

  it("has a third column only from lg, in class names written out whole", () => {
    // Whole names, since Tailwind finds a class by reading the source for it.
    expect(shape(formSection({ columns: 3, cells: cells("a", "b", "c") }))).toEqual({
      [`div.${THREE}`]: [{ TextControl: ["a"] }, { TextControl: ["b"] }, { TextControl: ["c"] }],
    });
  });

  it("puts a wide cell across every column, and leaves the others as they are", () => {
    expect(
      shape(
        formSection({
          columns: 2,
          cells: [
            { node: control("name"), wide: false },
            { node: control("notes"), wide: true },
          ],
        }),
      ),
    ).toEqual({
      [`div.${TWO}`]: [
        { TextControl: ["name"] },
        { "div.col-span-full": [{ TextControl: ["notes"] }] },
      ],
    });
  });

  it("stands its title over the grid as a field set's legend, as a group of the schema's own has", () => {
    expect(
      shape(formSection({ title: "Company", columns: 2, cells: cells("name", "email") })),
    ).toEqual({
      FieldSet: [
        { FieldLegend: ["Company"] },
        { [`div.${TWO}`]: [{ TextControl: ["name"] }, { TextControl: ["email"] }] },
      ],
    });
  });

  it("is a field group under the title where it has one column", () => {
    expect(
      shape(formSection({ title: "Company", columns: 1, cells: cells("name", "email") })),
    ).toEqual({
      FieldSet: [
        { FieldLegend: ["Company"] },
        { FieldGroup: [{ TextControl: ["name"] }, { TextControl: ["email"] }] },
      ],
    });
  });
});
