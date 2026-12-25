import { describe, expect, it } from "vitest";

import type { DetailsPageBinding, DetailsPageSite, UiAdapter } from "./adapters.js";
import type { DetailsPageInput } from "./assemble-details-page.js";
import { assembleDetailsPage } from "./assemble-details-page.js";
import { member, ref } from "./component-ir.js";

// The page for one record, before a UI kit has drawn it: what the component
// takes, what it hands the state, and what a kit is asked to draw. That the
// page works is run in `examples/golden`. Here: what a record whose state has
// moves adds, and that a record with none is asked of as it was.

const state: DetailsPageBinding = {
  module: "usePurchaseOrderDetailsPage",
  hook: "usePurchaseOrderDetailsPage",
};

const input = (binding: DetailsPageBinding = state): DetailsPageInput => ({
  name: "PurchaseOrder",
  title: "Purchase order",
  noun: "purchase order",
  listTitle: "Purchase orders",
  client: { type: "PurchaseOrderClient", from: "./client" },
  details: { component: "PurchaseOrderDetails", from: "./PurchaseOrderDetails" },
  state: binding,
});

/** The page assembled, with what the UI adapter was asked to draw. */
const assembled = (binding?: DetailsPageBinding) => {
  const asked: DetailsPageSite[] = [];
  const ui = {
    imports: {},
    detailsPage: (site: DetailsPageSite) => {
      asked.push(site);

      return ref("drawn");
    },
  } as unknown as UiAdapter;
  const page = assembleDetailsPage(input(binding), ui);

  return { page, site: asked[0], component: page.module.components[0] };
};

const moving: DetailsPageBinding = { ...state, moves: { mayType: "PurchaseOrderDetailsPageMay" } };

describe("a page for one record whose state has moves", () => {
  it("takes who may make which, optional, and hands it to the state", () => {
    const { component, page } = assembled(moving);

    expect(component?.props.map(({ name }) => name)).toEqual(["client", "id", "back", "may"]);
    expect(component?.props.find(({ name }) => name === "may")).toMatchObject({
      type: "PurchaseOrderDetailsPageMay | undefined",
      optional: true,
      uses: ["PurchaseOrderDetailsPageMay"],
    });
    expect(component?.setup[0]?.init).toMatchObject({
      args: [
        {
          entries: [
            ["client", ref("client")],
            ["id", ref("id")],
            ["may", ref("may")],
          ],
        },
      ],
    });
    expect(page.imports["PurchaseOrderDetailsPageMay"]).toEqual({
      from: "./usePurchaseOrderDetailsPage",
      typeOnly: true,
    });
  });

  it("asks the kit for a group named in words, with an id of the page's own and what the state holds of a move", () => {
    const page = ref("page");

    expect(assembled(moving).site?.moves).toEqual({
      label: "Move to",
      id: "purchase-order-details-page-moves",
      items: member(page, "moves"),
      moving: member(page, "moving"),
      busy: member(page, "busy"),
      made: member(page, "moved"),
      refused: member(page, "unmoved"),
      said: member(page, "said"),
    });
  });

  it("says in its own words that there are buttons under the record", () => {
    expect(assembled(moving).component?.doc).toContain(
      "Under the purchase order is a button for each move its state allows now",
    );
  });
});

describe("a page for one record whose state has none", () => {
  it("takes no `may`, hands the state none, and asks the kit for no moves", () => {
    const { component, site, page } = assembled();

    expect(component?.props.map(({ name }) => name)).toEqual(["client", "id", "back"]);
    expect(component?.setup[0]?.init).toMatchObject({
      args: [
        {
          entries: [
            ["client", ref("client")],
            ["id", ref("id")],
          ],
        },
      ],
    });
    expect(site === undefined ? undefined : "moves" in site).toBe(false);
    expect(Object.keys(page.imports)).not.toContain("PurchaseOrderDetailsPageMay");
    expect(component?.doc).not.toContain("move");
  });
});
