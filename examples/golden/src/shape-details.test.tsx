import { BriefBulletinDetails } from "@generated/given/resources/brief-bulletins/BriefBulletinDetails";
import type { BriefBulletinWire } from "@generated/given/resources/brief-bulletins/client";
import { BulletinDetails } from "@generated/given/resources/bulletins/BulletinDetails";
import type { BulletinWire } from "@generated/given/resources/bulletins/client";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

/**
 * A field that may have one of several shapes, read on a record's page, by
 * every target. The form fills one in, and what somebody can fill in the page
 * shows: the shape the value has, called what the form's picker calls it, with
 * that shape's fields and no other's.
 *
 * `Bulletin` says what is not set, and `BriefBulletin` is the same schema with
 * its blanks left out.
 */

afterEach(cleanup);

const LEAST = {
  id: "11111111-1111-4111-8111-111111111111",
  body: "Lift is out",
  card: { kind: "done" },
  readers: "anyone",
} as const satisfies BulletinWire & BriefBulletinWire;

const textOf = (within: Element, selector: string): readonly string[] =>
  [...within.querySelectorAll(selector)].map((found) => found.textContent ?? "");

/** What stands under a heading: everything in the element the heading begins. */
const under = (container: HTMLElement, heading: string): Element => {
  const found = [...container.querySelectorAll("h3")].find(
    ({ textContent }) => textContent === heading,
  );

  if (found?.parentElement == null) throw new Error(`Nothing is headed "${heading}".`);

  return found.parentElement;
};

/** Each name with its value, in the order they are drawn. */
const pairs = (within: Element): readonly (readonly [string, string])[] =>
  textOf(within, "dt").map((term, place) => [term, textOf(within, "dd")[place] ?? ""]);

const headings = (container: HTMLElement): readonly string[] => textOf(container, "h3, h4");

const drawn = (record: Partial<BulletinWire>): HTMLElement =>
  render(<BulletinDetails record={{ ...LEAST, ...record }} />).container;

const brief = (record: Partial<BriefBulletinWire>): HTMLElement =>
  render(<BriefBulletinDetails record={{ ...LEAST, ...record }} />).container;

describe("a value told apart by a property", () => {
  it("is drawn as the shape it has, and nothing of another", () => {
    const poll = under(
      drawn({ card: { kind: "poll", question: "Stairs or wait?", options: ["Stairs", "Wait"] } }),
      "Card",
    );

    expect(pairs(poll)).toEqual([
      ["Kind", "Poll"],
      ["Question", "Stairs or wait?"],
      ["Closes", "Not set"],
    ]);
    expect(textOf(poll, "h4")).toEqual(["Options"]);
    expect(textOf(poll, "li")).toEqual(["Stairs", "Wait"]);
    cleanup();

    const handoff = under(
      drawn({ card: { kind: "handoff", to: "Ada", place: { room: "B12" } } }),
      "Card",
    );

    expect(pairs(handoff)).toEqual([
      ["Kind", "Handoff"],
      ["To", "Ada"],
      ["Note", "Not set"],
      ["Room", "B12"],
    ]);
    expect(textOf(handoff, "h4")).toEqual(["Place"]);
  });

  it("says which shape it is of one that has no fields", () => {
    expect(pairs(under(drawn({}), "Card"))).toEqual([["Kind", "Done"]]);
  });

  it("is said to be not set where it may be left out, or null, and is", () => {
    const without = drawn({ pinned: null });

    expect(under(without, "Reply").textContent).toBe("ReplyNot set");
    expect(under(without, "Pinned").textContent).toBe("PinnedNot set");
    cleanup();

    const held = drawn({
      reply: { kind: "done" },
      pinned: { kind: "handoff", to: "Grace", note: "By noon" },
    });

    expect(pairs(under(held, "Reply"))).toEqual([["Kind", "Done"]]);
    expect(pairs(under(held, "Pinned")).slice(0, 3)).toEqual([
      ["Kind", "Handoff"],
      ["To", "Grace"],
      ["Note", "By noon"],
    ]);
  });

  it("is drawn item by item where a list holds several", () => {
    const items = [
      ...under(
        drawn({
          links: [
            { via: "web", url: "https://example.com/lift" },
            { via: "paper", shelf: 0 },
          ],
        }),
        "Links",
      ).querySelectorAll("ol > li"),
    ];

    expect(items.map(pairs)).toEqual([
      [
        ["Kept as", "Web"],
        ["Address", "https://example.com/lift"],
      ],
      [
        ["Kept as", "Paper"],
        ["Shelf", "0"],
      ],
    ]);
  });
});

describe("a value that is a word or a list", () => {
  it("is the word beside the field's name where it is a word", () => {
    const container = drawn({ readers: "signed-in" });

    expect(pairs(container)).toContainEqual(["Who may read", "Signed In"]);
    expect(pairs(container)).toContainEqual(["Who may answer", "Not set"]);
    expect(headings(container)).not.toContain("Who may read");
    expect(headings(container)).not.toContain("Who may answer");
  });

  it("is the list under the field's name where it is a list", () => {
    const container = drawn({ readers: ["editor", "admin"], writers: ["owner"] });

    expect(textOf(under(container, "Who may read"), "h3, h4, li")).toEqual([
      "Who may read",
      // The list's own name, which the schema gave it.
      "Named roles",
      "editor",
      "admin",
    ]);
    expect(textOf(under(container, "Who may answer"), "h3, h4, li")).toEqual([
      "Who may answer",
      "owner",
    ]);
    expect(textOf(container, "dt")).not.toContain("Who may read");
    expect(textOf(container, "dt")).not.toContain("Who may answer");
  });

  it("is either, item by item, where a list holds several", () => {
    const items = [
      ...under(drawn({ shifts: ["night", [9, 17]] }), "Shifts").querySelectorAll("ol > li"),
    ];

    expect(items.map((item) => item.textContent)).toEqual(["ShiftNight", "ShiftHours917"]);
  });
});

describe("a record that leaves out what is blank", () => {
  it("leaves out a value of several shapes that is not there, with its name", () => {
    const container = brief({ pinned: null, links: [], readers: [] });

    expect(headings(container)).toEqual(["Card"]);
    // And not the key the service makes, which a record's page leaves out where
    // no layout names it: it is in the page's address and nobody reads it.
    expect(pairs(container)).toEqual([
      ["Body", "Lift is out"],
      ["Kind", "Done"],
    ]);
    expect(container.textContent).not.toContain(LEAST.id);
    expect(container.textContent).not.toMatch(/Not set|None/);
  });

  it("shows the shape a value has, without what is blank in it", () => {
    const container = brief({
      card: { kind: "poll", question: "Stairs or wait?", options: [] },
      reply: { kind: "handoff", to: "Ada", note: "", place: {} },
      pinned: { kind: "done" },
      writers: "anyone",
      readers: ["editor"],
    });

    expect(headings(container)).toEqual(["Card", "Reply", "Pinned", "Who may read", "Named roles"]);
    expect(pairs(under(container, "Card"))).toEqual([
      ["Kind", "Poll"],
      ["Question", "Stairs or wait?"],
    ]);
    expect(pairs(under(container, "Reply"))).toEqual([
      ["Kind", "Handoff"],
      ["To", "Ada"],
    ]);
    expect(pairs(under(container, "Pinned"))).toEqual([["Kind", "Done"]]);
    expect(pairs(container)).toContainEqual(["Who may answer", "Anyone"]);
  });

  it("keeps an item of a list that holds an empty list, so that the rest keep their numbers", () => {
    const items = [
      ...under(brief({ shifts: [[], "day", [9]] }), "Shifts").querySelectorAll("ol > li"),
    ];

    expect(items.map((item) => item.textContent)).toEqual(["Not set", "ShiftDay", "ShiftHours9"]);
  });
});
