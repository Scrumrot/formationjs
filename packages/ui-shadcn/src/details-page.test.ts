import type { DetailsPageSite, ElementNode, Expr, PropBinding } from "@formationjs/core";
import { element, lit, member, ref, text } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { shadcnAdapter } from "./index.js";

// The page for one record, as shadcn/ui draws it, where the record's state
// has moves: what is drawn under the record, and that nothing is where it has
// none.
//
// What is asserted here is the tree the adapter hands back. The same page as
// a file, compiled against the kit's own components and pressed, is
// `moves.test.tsx` in the golden project.

const handle = (name: string): Expr => member(ref("page"), name);

const site: DetailsPageSite = {
  title: "Expense",
  back: {
    label: "Expenses",
    given: lit(true),
    href: lit("/expenses"),
    follow: ref("follow"),
  },
  loading: { shown: handle("loading"), label: "Loading expense..." },
  problem: handle("problem"),
  reload: handle("reload"),
  body: element("ExpenseDetails", [], []),
};

const moves: NonNullable<DetailsPageSite["moves"]> = {
  label: "Move to",
  id: "expense-details-page-moves",
  items: handle("moves"),
  moving: handle("moving"),
  busy: handle("busy"),
  made: handle("moved"),
  refused: handle("unmoved"),
  said: handle("said"),
};

/** `page.name`, `a === b` and `a !== b` as they would be written; anything else by its kind. */
const written = (expr: Expr): string => {
  switch (expr.kind) {
    case "ref":
      return expr.name;
    case "member":
      return `${written(expr.object)}.${expr.property}`;
    case "lit":
      return JSON.stringify(expr.value);
    case "binary":
      return `${written(expr.left)} ${expr.operator} ${written(expr.right)}`;
    // Only what the page's moves are drawn with is spelled out here.
    default:
      return expr.kind;
  }
};

/** An element's props by name, each as it would be written. */
const propsOf = (node: ElementNode | undefined): Readonly<Record<string, unknown>> =>
  node?.kind === "element"
    ? Object.fromEntries(
        node.props.map((prop: PropBinding) => {
          switch (prop.kind) {
            case "static":
              return [prop.name, prop.value];
            case "expr":
              return [prop.name, written(prop.expr)];
            case "event":
              return [`on:${prop.name}`, written(prop.handler)];
            case "slot":
              return [prop.name, "slot"];
            case "spread":
              return ["...", written(prop.expr)];
          }
        }),
      )
    : {};

const childrenOf = (node: ElementNode | undefined): readonly ElementNode[] =>
  node?.kind === "element" ? node.children : [];

/** What a condition draws, with what it is drawn on. */
const drawnWhen = (
  node: ElementNode | undefined,
): Readonly<{ test: string; then: ElementNode | undefined }> =>
  node?.kind === "when"
    ? { test: written(node.test), then: node.then }
    : { test: "", then: undefined };

describe("a page for one record under shadcn/ui", () => {
  const { detailsPage } = shadcnAdapter();
  const without = childrenOf(detailsPage(site));
  const drawn = childrenOf(detailsPage({ ...site, moves }));
  const [made, refused, group] = drawn.slice(without.length);

  it("is the page it was for a record whose state has no moves", () => {
    expect(drawn.slice(0, without.length)).toEqual(without);
    // The record is the last thing on it.
    expect(without[without.length - 1]).toEqual(site.body);
  });

  it("draws what is listed under the record last of all, after its moves", () => {
    const lists = element("Lists", [], []);

    expect(childrenOf(detailsPage({ ...site, under: lists }))).toEqual([...without, lists]);
    expect(childrenOf(detailsPage({ ...site, moves, under: lists }))).toEqual([...drawn, lists]);
  });

  it("draws three things under the record, each only while there is something to draw", () => {
    expect(drawn).toHaveLength(without.length + 3);
    expect(drawnWhen(made).test).toBe("page.moved !== undefined");
    expect(drawnWhen(refused).test).toBe("page.unmoved !== undefined");
    expect(drawnWhen(group).test).toBe("page.moves.length !== 0");
  });

  it("says a move that was made in a status, and one that was not in an alert, either of which can hold focus", () => {
    const status = drawnWhen(made).then;
    const alert = drawnWhen(refused).then;

    // Both a `div`, so that the one ref the page's state hands over fits each.
    expect(status?.kind === "element" ? status.tag : undefined).toBe("div");
    expect(propsOf(status)).toMatchObject({ role: "status", tabIndex: -1, ref: "page.said" });
    expect(childrenOf(status)).toEqual([{ kind: "expr", expr: handle("moved") }]);
    expect(alert?.kind === "element" ? alert.tag : undefined).toBe("Alert");
    expect(propsOf(alert)).toEqual({
      variant: "destructive",
      role: "alert",
      tabIndex: -1,
      ref: "page.said",
    });
    // As every refusal on these pages is drawn: a description, and the sentence in it.
    expect(childrenOf(alert)).toEqual([
      element(
        "AlertDescription",
        [],
        [element("p", [], [{ kind: "expr", expr: handle("unmoved") }])],
      ),
    ]);
  });

  it("names the group of buttons by the words over it, and lets it wrap", () => {
    const row = drawnWhen(group).then;
    const [label] = childrenOf(row);

    expect(row?.kind === "element" ? row.tag : undefined).toBe("div");
    expect(propsOf(row)).toEqual({
      role: "group",
      "aria-labelledby": "expense-details-page-moves",
      className: "flex flex-wrap items-center gap-2",
    });
    expect(propsOf(label)).toMatchObject({ id: "expense-details-page-moves" });
    expect(childrenOf(label)).toEqual([text("Move to")]);
  });

  it("draws a real button for each move, disabled while any is under way, with the one pressed saying so", () => {
    const [, each] = childrenOf(drawnWhen(group).then);

    if (each?.kind !== "each") throw new Error("The moves are not drawn one for each.");

    expect(written(each.items)).toBe("page.moves");
    expect(written(each.key)).toBe("move.word");
    expect(each.body.kind === "element" ? each.body.tag : undefined).toBe("Button");
    expect(propsOf(each.body)).toEqual({
      // Never a submit, wherever the page is drawn.
      type: "button",
      variant: "outline",
      disabled: "page.busy",
      "aria-busy": "page.moving === move.word",
      "on:click": "move.make",
    });
    expect(childrenOf(each.body)).toEqual([{ kind: "expr", expr: member(ref("move"), "label") }]);
  });
});
