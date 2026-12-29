import type { ElementNode, PropBinding, StateBinding } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { shadcnAdapter } from "./index.js";

// The box that picks another record, as shadcn/ui draws it: over a list, and
// in a form. Beside the box is a button that empties it, and it is drawn only
// while the box holds something. So the press that empties the box takes the
// button away, with the keyboard's focus on it.
//
// What is asserted here is the tree the adapter hands back and the text of
// the hook it is drawn with. The control drawn and pressed is
// `list-picks.test.tsx` in `examples/golden`.

const adapter = shadcnAdapter();

/** A form's state as far as a pick reads it: the hook that holds its key, by the key's kind. */
const state = {
  hooks: {
    text: { name: "useTextField", pathType: "TextPath" },
    number: { name: "useNumberField", pathType: "NumberPath" },
  },
} as unknown as StateBinding;

/** Every element of a tree, the root first. */
const elements = (node: ElementNode): readonly ElementNode[] => {
  // No `default` arm: a new kind of node has to say where its elements are.
  switch (node.kind) {
    case "element":
      return [node, ...node.children.flatMap(elements)];
    case "when":
      return [
        ...elements(node.then),
        ...(node.otherwise === undefined ? [] : elements(node.otherwise)),
      ];
    case "each":
      return elements(node.body);
    case "fragment":
      return node.children.flatMap(elements);
    case "text":
    case "comment":
    case "expr":
      return [];
  }
};

/** What an element is told under a name: a fixed value, or code written out whole. */
const told = (props: readonly PropBinding[], name: string): string | undefined =>
  props.flatMap((prop) => {
    if (prop.kind === "spread" || prop.name !== name) return [];

    const expr =
      prop.kind === "expr" ? prop.expr : prop.kind === "event" ? prop.handler : undefined;

    return prop.kind === "static" ? [String(prop.value)] : expr?.kind === "raw" ? [expr.code] : [];
  })[0];

/** The buttons of a tree that empty the box, each with what a press on it does. */
const clears = (root: ElementNode): readonly (string | undefined)[] =>
  elements(root).flatMap((node) =>
    node.kind === "element" &&
    node.tag === "Button" &&
    told(node.props, "aria-label") === "`Clear ${label}`"
      ? [told(node.props, "click")]
      : [],
  );

describe("the button that empties a pick, under shadcn/ui", () => {
  it("puts the keyboard in the box as it empties it, over a list and in a form", () => {
    const drawn = [
      adapter.listPick?.("PurchaseListPick").root,
      ...(adapter.picks?.(["text", "number"], state) ?? []).map(({ root }) => root),
    ].flatMap((root) => (root === undefined ? [] : [root]));

    expect(drawn).toHaveLength(3);

    const presses = drawn.map(clears);

    // One such button to a pick. Emptied first, and then the box.
    expect(presses).toEqual([
      ["() => {\n  pick.choose(null);\n  anchor.toBox();\n}"],
      ["() => {\n  pick.choose(null);\n  anchor.toBox();\n}"],
      ["() => {\n  pick.choose(null);\n  anchor.toBox();\n}"],
    ]);
  });

  it("finds the box by the element the list is anchored to, and puts focus nowhere else", () => {
    const shared = (adapter.pickShared ?? []).map(({ code }) => code).join("\n");

    expect(shared).toMatch(
      /toBox: \(\): void => \{\s*ref\.current\?\.querySelector\("input"\)\?\.focus\(\);\s*\},/,
    );
    // One box to an anchor: what is beside it is a button, and no input.
    expect(shared.match(/\.focus\(\)/g) ?? []).toHaveLength(1);
  });
});
