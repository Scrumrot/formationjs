import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { ResourceMapEntry } from "./resource-map.js";
import { emitResourceMap } from "./resource-map.js";

// What an app does with the map is run, and its types are held, in
// `examples/golden` (`resource-map.test.tsx`) and in the projects the CLI's
// tests compile. Here: that it holds what a resource has and nothing else,
// for the shapes those projects do not have.

const bare: ResourceMapEntry = {
  name: "PurchaseOrder",
  title: "Purchase orders",
  slug: "purchase-orders",
  path: "/purchase-orders",
  key: "id",
  followed: false,
  given: [],
  pointsAt: [],
  client: { from: "../resources/purchase-orders/client", factory: "createPurchaseOrderClient" },
};

const whole: ResourceMapEntry = {
  ...bare,
  given: ["supplierId"],
  pointsAt: [{ field: "supplierId", to: "suppliers" }],
  client: {
    ...bare.client,
    record: "PurchaseOrderWire",
    create: { name: "create", done: "created" },
  },
  form: {
    from: "../resources/purchase-orders/PurchaseOrderForm",
    component: "PurchaseOrderForm",
    hook: "usePurchaseOrderForm",
  },
  outcome: { from: "../resources/purchase-orders/outcome", name: "purchaseOrderOutcome" },
  details: {
    from: "../resources/purchase-orders/PurchaseOrderDetails",
    name: "PurchaseOrderDetails",
  },
};

const emitted = (...resources: readonly ResourceMapEntry[]): string =>
  emitResourceMap({ pages: "./pages", resources });

/** Every name a module imports and does not use again, and whether it parses at all. */
const wrongWith = (source: string): readonly string[] => {
  const { diagnostics = [] } = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
  });
  const names = [...source.matchAll(/^import (?:type )?\{ ([^}]*) \}/gm)].flatMap(([, list = ""]) =>
    list.split(",").map((name) => name.trim()),
  );

  return [
    ...diagnostics.map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, " ")),
    ...names.filter((name) => (source.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length < 2),
  ];
};

describe("what an app is made of", () => {
  it("has for a resource what was generated for it, and no key for the rest", () => {
    const without = emitted(bare);

    expect(without).toContain('"purchase-orders": {');
    expect(without).toContain("clientFor:");
    expect(without).not.toMatch(
      /^ {4}(Form|useForm|outcomeOf|Create|Details|ListPage|RecordPage):/m,
    );
    expect(without).not.toContain("DetailsOf");

    const all = emitted(whole);

    ["Form", "useForm", "outcomeOf", "Create", "Details"].forEach((key) =>
      expect(all).toMatch(new RegExp(`^ {4}${key}:`, "m")),
    );
    expect(all).toContain('given: ["supplierId"]');
    expect(all).toMatch(/"?supplierId"?: "suppliers"/);
  });

  it("makes no form that saves for a resource that has no way to be created", () => {
    const { create: _create, ...client } = whole.client;
    const source = emitted({ ...whole, client });

    expect(source).not.toContain("PurchaseOrderCreate");
    expect(source).toMatch(/^ {4}Form:/m);
  });

  it("empties the form after a save only where it still holds what was saved", () => {
    expect(emitted(whole)).toContain("if (still()) reset();");
    expect(emitted(whole).match(/\breset\(\)/g)).toHaveLength(1);
  });

  it("imports nothing it does not use, whichever resources there are", () =>
    [
      emitted(),
      emitted(bare),
      emitted(whole),
      emitted(bare, { ...whole, name: "Bid", slug: "bids" }),
    ]
      .map(wrongWith)
      .forEach((wrong) => expect(wrong).toEqual([])));

  it("asks for no cast and gives no any to whoever reads it", () =>
    expect(emitted(whole)).not.toMatch(/: any\b|as any|as unknown/));
});
