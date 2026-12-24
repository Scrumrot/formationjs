import { describe, expect, it } from "vitest";

import { emitOutcome } from "./outcome.js";

// What it does with a reply is run in `examples/golden` (`given-form.test.tsx`).
// Here: what it says for each shape of client.

const CREATE = {
  name: "create",
  done: "created",
  others: ["invalid", "too_large", "unreachable", "unexpected"],
};
const UPDATE = {
  name: "update",
  done: "replaced",
  others: ["invalid", "not_found", "conflict", "changed", "unreachable", "unexpected"],
};

const emitted = (client: Partial<Parameters<typeof emitOutcome>[0]["client"]>): string =>
  emitOutcome({
    name: "PurchaseOrder",
    noun: "purchase order",
    client: { from: "./client", type: "PurchaseOrderClient", ...client },
  }).file.content;

describe("what a save came to, as a form's outcome", () => {
  it("is of the calls the client has, and has a sentence for each other kind of answer", () => {
    const both = emitted({ create: CREATE, update: UPDATE });

    expect(both).toContain("export const purchaseOrderOutcome = (");
    expect(both).toContain('case "created":\n    case "replaced":');
    ["not_found", "conflict", "changed", "too_large", "unreachable", "unexpected"].forEach((kind) =>
      expect(both.split(`\n  ${kind}: `)).toHaveLength(2),
    );
    expect(both).not.toContain("\n  invalid: ");

    const made = emitted({ create: CREATE });

    expect(made).not.toContain('"update"');
    expect(made).not.toContain("not_found");
    expect(emitted({ update: UPDATE })).toContain("client.update(purchaseorderId, data)");
  });

  it("says of a conflict only what is so of every call that could have answered it", () => {
    const taken = { ...CREATE, others: [...CREATE.others, "conflict"] };

    expect(emitted({ create: taken })).toContain("another one has its key.");
    expect(emitted({ create: CREATE, update: UPDATE })).toContain("nothing was done. Try again.");
    expect(emitted({ create: taken, update: UPDATE })).toContain(
      "another one has its key, or it was changed while this was on its way.",
    );
  });

  it("asks nothing about issues of a client that has none to give", () =>
    expect(emitted({ create: { ...CREATE, others: ["unreachable"] } })).not.toContain("issues"));
});
