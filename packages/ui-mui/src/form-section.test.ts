import type { ElementNode, Expr, UiAdapter } from "@formationjs/core";
import { element, text } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { muiAdapter } from "./index.js";

// One section of a form that was given a layout, as Material UI draws it.
//
// What is asserted here is the tree the adapter hands back: which element is
// the grid, what stands over it and what a wide field is put in. The same
// sections as files a project is written, under each major and compiled
// against MUI's own types, are `project-look.test.ts` in the CLI.

const control = (name: string): ElementNode => element("TextControl", [], [text(name)]);

const cells = (...names: readonly string[]) =>
  names.map((name) => ({ node: control(name), wide: false }));

/** An element's tag and its children's, a level at a time: the shape of a tree with its props left out. */
const shape = (node: ElementNode): unknown =>
  node.kind === "element"
    ? node.children.length === 0
      ? node.tag
      : { [node.tag]: node.children.map(shape) }
    : node.kind === "text"
      ? node.value
      : node.kind;

/**
 * An expression of literals and objects of them as the value it writes.
 * Anything else is its kind: nothing a section's `sx` holds is computed.
 */
const valueOf = (expr: Expr): unknown =>
  expr.kind === "lit"
    ? expr.value
    : expr.kind === "object"
      ? Object.fromEntries(expr.entries.map(([name, held]) => [name, valueOf(held)]))
      : expr.kind;

/** An element's props by name: a static one's value, and an expression's as `valueOf` reads it. */
const propsOf = (node: ElementNode | undefined): Readonly<Record<string, unknown>> =>
  node?.kind === "element"
    ? Object.fromEntries(
        node.props.flatMap((prop) =>
          prop.kind === "static"
            ? [[prop.name, prop.value]]
            : prop.kind === "expr"
              ? [[prop.name, valueOf(prop.expr)]]
              : [],
        ),
      )
    : {};

const childrenOf = (node: ElementNode): readonly ElementNode[] =>
  node.kind === "element" ? node.children : [];

describe.each([7, 9] as const)("a form's section under MUI %i", (major) => {
  const { formSection }: UiAdapter = muiAdapter(major);

  it("is a grid of its cells, with nothing round it where it has no title", () => {
    const drawn = formSection({ columns: 2, cells: cells("name", "email") });

    expect(shape(drawn)).toEqual({ Box: [{ TextControl: ["name"] }, { TextControl: ["email"] }] });
    expect(propsOf(drawn)).toEqual({
      sx: {
        display: "grid",
        gap: 2,
        alignItems: "start",
        // One column on a phone, two from `sm`. A share of the row each,
        // whatever is in it.
        gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" },
      },
    });
  });

  it("has a third column only from md, where there is room for three", () => {
    const drawn = formSection({ columns: 3, cells: cells("a", "b", "c") });

    expect(propsOf(drawn)).toMatchObject({
      sx: {
        gridTemplateColumns: {
          xs: "minmax(0, 1fr)",
          sm: "repeat(2, minmax(0, 1fr))",
          md: "repeat(3, minmax(0, 1fr))",
        },
      },
    });
  });

  it("puts a wide cell in a box that spans every column, and leaves the others as they are", () => {
    const drawn = formSection({
      columns: 2,
      cells: [
        { node: control("name"), wide: false },
        { node: control("notes"), wide: true },
      ],
    });

    expect(shape(drawn)).toEqual({
      Box: [{ TextControl: ["name"] }, { Box: [{ TextControl: ["notes"] }] }],
    });
    expect(childrenOf(drawn).map(propsOf)).toEqual([{}, { sx: { gridColumn: "1 / -1" } }]);
  });

  it("stands its title over the grid as a heading, a size up from a group's own", () => {
    const drawn = formSection({ title: "Company", columns: 2, cells: cells("name", "email") });

    expect(shape(drawn)).toEqual({
      Stack: [
        { Typography: ["Company"] },
        { Box: [{ TextControl: ["name"] }, { TextControl: ["email"] }] },
      ],
    });
    expect(propsOf(childrenOf(drawn)[0])).toEqual({ variant: "h6", component: "h3" });
  });

  it("is its fields one under another, under the title, where it has one column", () => {
    expect(
      shape(formSection({ title: "Company", columns: 1, cells: cells("name", "email") })),
    ).toEqual({
      Stack: [{ Typography: ["Company"] }, { TextControl: ["name"] }, { TextControl: ["email"] }],
    });
  });
});
