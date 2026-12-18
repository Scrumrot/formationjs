import type { FieldNode, StateAdapterInput } from "@formationjs/core";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { checkedSchema, leftOutOf } from "./sent.js";

// What a form leaves out of what it checks: which parts of a schema those
// are, and what the source written for them does with a form's values. The
// second is asked of the source itself, compiled and run, since a list of
// paths that is right and a walk that misreads it is the same bug again.

type Shape = FieldNode["shape"];

const at = (
  path: readonly string[],
  shape: Shape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable">> = {},
): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const text: Shape = { kind: "string" };
const optional = { optional: true };

/** A section at a path, with a street it requires and a floor it does not. */
const address = (
  path: readonly string[],
  extra: Partial<Pick<FieldNode, "optional" | "nullable">>,
): FieldNode =>
  at(
    path,
    {
      kind: "object",
      fields: [
        at([...path, "street"], { kind: "string", min: { value: 1 } }),
        at([...path, "floor"], text, optional),
      ],
    },
    extra,
  );

const patterns = (fields: readonly FieldNode[]): readonly string[] =>
  leftOutOf(fields, "prefer-null").map((part) => part.pattern);

describe("which parts of a form are left out while they hold nothing", () => {
  it("a section the schema lets be left out", () => {
    expect(leftOutOf([address(["address"], optional)], "prefer-null")).toEqual([
      { pattern: "address", as: undefined },
    ]);
  });

  it("not a section the schema requires", () => {
    expect(patterns([address(["address"], {})])).toEqual([]);
  });

  it("a section the schema requires and takes null for, as null", () => {
    expect(leftOutOf([address(["address"], { nullable: true })], "prefer-null")).toEqual([
      { pattern: "address", as: null },
    ]);
  });

  it("one that may be either, as the adapter's own blank for a field that may be either", () => {
    const both = [address(["address"], { optional: true, nullable: true })];

    expect(leftOutOf(both, "prefer-null")).toEqual([{ pattern: "address", as: null }]);
    expect(leftOutOf(both, "prefer-undefined")).toEqual([{ pattern: "address", as: undefined }]);
  });

  it("a list only where the schema wants a row in it", () => {
    const tags = (min: number | undefined): FieldNode =>
      at(
        ["tags"],
        { kind: "array", of: text, ...(min === undefined ? {} : { min: { value: min } }) },
        optional,
      );

    // An empty list is a value, and the one that says "none": it is sent.
    expect(patterns([tags(undefined)])).toEqual([]);
    expect(patterns([tags(0)])).toEqual([]);
    expect(patterns([tags(1)])).toEqual(["tags"]);
  });

  it("a section in every row of a list, and one inside another", () => {
    const lines = at(["lines"], {
      kind: "array",
      of: {
        kind: "object",
        fields: [at(["lines", "*", "sku"], text), address(["lines", "*", "from"], optional)],
      },
    });
    const outer = at(
      ["billing"],
      { kind: "object", fields: [address(["billing", "address"], optional)] },
      optional,
    );

    expect(patterns([lines, outer])).toEqual(["lines.*.from", "billing", "billing.address"]);
  });

  it("a section in a branch of a union", () => {
    const branch = (tag: string, fields: readonly FieldNode[]): Shape => ({
      kind: "object",
      fields: [
        at(["pay", "kind"], { kind: "enum", options: [{ value: tag, label: tag }] }),
        ...fields,
      ],
    });
    const pay = (card: FieldNode, bank: FieldNode): FieldNode =>
      at(["pay"], {
        kind: "union",
        discriminator: "kind",
        variants: [branch("card", [card]), branch("bank", [bank])],
      });

    expect(
      patterns([pay(address(["pay", "billing"], optional), at(["pay", "iban"], text))]),
    ).toEqual(["pay.billing"]);
    // Two branches, one path, and only one of them lets it be left out: what
    // is done at a path is done in both, so it is done in neither.
    expect(
      patterns([pay(address(["pay", "billing"], optional), address(["pay", "billing"], {}))]),
    ).toEqual([]);
  });
});

const input = (fields: readonly FieldNode[]): StateAdapterInput => ({
  form: { name: "Order", fields, diagnostics: [] },
  schemaModule: "schema",
  schemaExport: "orderSchema",
});

describe("the schema a form is checked by", () => {
  it("is the schema itself, with nothing written, where nothing is left out", () => {
    expect(checkedSchema(input([address(["address"], {})]), "prefer-null")).toEqual({
      schema: "orderSchema",
      source: "",
      callsZod: false,
    });
  });

  it("is one that leaves parts out first, where something is", () => {
    const checked = checkedSchema(input([address(["address"], optional)]), "prefer-null");

    expect(checked.schema).toBe("checked");
    expect(checked.callsZod).toBe(true);
    expect(checked.source).toContain('const leftOutAt: readonly string[] = ["address"];');
    // No table of nulls where no part is one: an unused one does not compile
    // under `noUnusedLocals`.
    expect(checked.source).not.toContain("nullAt");
  });
});

/**
 * What the written source hands the schema for a form's values: the source
 * compiled, and run with a stand-in for zod that gives back the function it
 * was handed.
 */
const sentBy = (fields: readonly FieldNode[]): ((values: unknown) => unknown) => {
  const { source } = checkedSchema(input(fields), "prefer-null");
  const compiled = ts.transpileModule(`${source}\nreturn checked;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const zod = { preprocess: (before: (values: unknown) => unknown) => before };

  // The one way to run source that exists only as text. It is this package's
  // own output, written a few lines up.
  return new Function("z", "orderSchema", compiled)(zod, undefined) as (values: unknown) => unknown;
};

describe("a section one branch of a union may leave out and another requires", () => {
  const branch = (
    tag: string,
    extra: Partial<Pick<FieldNode, "optional" | "nullable">>,
  ): Shape => ({
    kind: "object",
    fields: [
      at(["way", "kind"], { kind: "enum", options: [{ value: tag, label: tag }] }),
      address(["way", "address"], extra),
    ],
  });
  const sent = sentBy([
    at(["way"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        branch("pickup", optional),
        branch("ship", {}),
        branch("post", { nullable: true }),
      ],
    }),
  ]);
  const blank = { street: "", floor: undefined };

  it("is left out in the one, as that branch has it, and stays in the other", () => {
    expect(sent({ way: { kind: "pickup", address: blank } })).toEqual({
      way: { kind: "pickup", address: undefined },
    });
    expect(sent({ way: { kind: "post", address: blank } })).toEqual({
      way: { kind: "post", address: null },
    });
    expect(sent({ way: { kind: "ship", address: blank } })).toEqual({
      way: { kind: "ship", address: blank },
    });
  });

  it("is sent in either once something is in it", () => {
    const filled = { street: "High Street", floor: undefined };

    expect(sent({ way: { kind: "pickup", address: filled } })).toEqual({
      way: { kind: "pickup", address: filled },
    });
  });
});

describe("a section further down in one branch than a branch's own fields", () => {
  // `shipping` is in both, and required in both. What differs is the
  // address inside it, which only the branch above can say.
  const branch = (
    tag: string,
    extra: Partial<Pick<FieldNode, "optional" | "nullable">>,
  ): Shape => ({
    kind: "object",
    fields: [
      at(["way", "kind"], { kind: "enum", options: [{ value: tag, label: tag }] }),
      at(["way", "shipping"], {
        kind: "object",
        fields: [address(["way", "shipping", "address"], extra)],
      }),
    ],
  });
  const sent = sentBy([
    at(["way"], {
      kind: "union",
      discriminator: "kind",
      variants: [branch("pickup", optional), branch("delivery", {})],
    }),
  ]);
  const blank = { street: "", floor: undefined };

  it("is left out in the branch that lets it be, and stays in the one that does not", () => {
    // Asked of neither, a pickup could not be sent without a street.
    expect(sent({ way: { kind: "pickup", shipping: { address: blank } } })).toEqual({
      way: { kind: "pickup", shipping: { address: undefined } },
    });
    expect(sent({ way: { kind: "delivery", shipping: { address: blank } } })).toEqual({
      way: { kind: "delivery", shipping: { address: blank } },
    });
  });

  it("is asked of the union it is in, where that is a row of a list", () => {
    const rows = sentBy([
      at(["ways"], {
        kind: "array",
        of: {
          kind: "union",
          discriminator: "kind",
          variants: [
            {
              kind: "object",
              fields: [
                at(["ways", "*", "kind"], { kind: "enum", options: [{ value: "a", label: "a" }] }),
                at(["ways", "*", "shipping"], {
                  kind: "object",
                  fields: [address(["ways", "*", "shipping", "address"], optional)],
                }),
              ],
            },
            {
              kind: "object",
              fields: [
                at(["ways", "*", "kind"], { kind: "enum", options: [{ value: "b", label: "b" }] }),
                at(["ways", "*", "shipping"], {
                  kind: "object",
                  fields: [address(["ways", "*", "shipping", "address"], {})],
                }),
              ],
            },
          ],
        },
      }),
    ]);

    // Each row by its own branch, and not by the one beside it.
    expect(
      rows({
        ways: [
          { kind: "a", shipping: { address: blank } },
          { kind: "b", shipping: { address: blank } },
        ],
      }),
    ).toEqual({
      ways: [
        { kind: "a", shipping: { address: undefined } },
        { kind: "b", shipping: { address: blank } },
      ],
    });
  });
});

describe("a section in a union that is itself in a branch of another", () => {
  // `customs` is in the `std` branch of the carrier whichever way the
  // shipment goes. Whether it may be left out is the outer branch's to say:
  // a local shipment may go without, and one abroad may not.
  const tagged = (path: readonly string[], tag: string): FieldNode =>
    at(path, { kind: "enum", options: [{ value: tag, label: tag }] });
  const carrier = (customs: Partial<Pick<FieldNode, "optional" | "nullable">>): FieldNode =>
    at(["shipment", "carrier"], {
      kind: "union",
      discriminator: "tier",
      variants: [
        {
          kind: "object",
          fields: [
            tagged(["shipment", "carrier", "tier"], "std"),
            address(["shipment", "carrier", "customs"], customs),
          ],
        },
        { kind: "object", fields: [tagged(["shipment", "carrier", "tier"], "exp")] },
      ],
    });
  const shipment = (abroad: Partial<Pick<FieldNode, "optional" | "nullable">>): FieldNode =>
    at(["shipment"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        { kind: "object", fields: [tagged(["shipment", "kind"], "local"), carrier(optional)] },
        { kind: "object", fields: [tagged(["shipment", "kind"], "intl"), carrier(abroad)] },
      ],
    });
  const blank = { street: "", floor: undefined };
  const going = (kind: string, tier: string): unknown => ({
    shipment: { kind, carrier: { tier, customs: blank } },
  });

  it("is left out by every branch it stands under, and not by the nearest alone", () => {
    const sent = sentBy([shipment({})]);

    expect(sent(going("local", "std"))).toEqual({
      shipment: { kind: "local", carrier: { tier: "std", customs: undefined } },
    });
    // Asked of the carrier's branch alone, this was left out too: what a
    // shipment abroad requires was taken out of it, and the schema refused
    // a form with nothing wrong in it that anybody could see.
    expect(sent(going("intl", "std"))).toEqual(going("intl", "std"));
  });

  it("is left out as each of them has it, where both let it be", () => {
    const sent = sentBy([shipment({ nullable: true })]);

    expect(sent(going("local", "std"))).toEqual({
      shipment: { kind: "local", carrier: { tier: "std", customs: undefined } },
    });
    expect(sent(going("intl", "std"))).toEqual({
      shipment: { kind: "intl", carrier: { tier: "std", customs: null } },
    });
  });

  it("names every union it is in, outermost first, in what is written", () => {
    expect(checkedSchema(input([shipment({})]), "prefer-null").source).toContain(
      '[{ at: "shipment.carrier.customs", within: [{ under: "shipment", tag: "kind", is: "local" }, { under: "shipment.carrier", tag: "tier", is: "std" }], as: undefined }]',
    );
  });
});

describe("what the written source does with a form's values", () => {
  const fields = [
    at(["name"], text),
    address(["address"], optional),
    address(["office"], { nullable: true }),
    at(["lines"], {
      kind: "array",
      of: {
        kind: "object",
        fields: [at(["lines", "*", "sku"], text), address(["lines", "*", "from"], optional)],
      },
    }),
    at(["tags"], { kind: "array", of: text, min: { value: 1 } }, optional),
  ];
  const sent = sentBy(fields);
  const blank = { street: "", floor: undefined };

  it("leaves out a blank section, as undefined or as null, and a list with no rows", () => {
    expect(sent({ name: "Ada", address: blank, office: blank, lines: [], tags: [] })).toEqual({
      name: "Ada",
      address: undefined,
      office: null,
      // Not one of the parts: a list that needs no row is sent empty.
      lines: [],
      tags: undefined,
    });
  });

  it("keeps a section once anything in it is filled in", () => {
    const office = { street: "", floor: "3" };

    expect(sent({ name: "", address: blank, office, lines: [], tags: ["a"] })).toEqual({
      name: "",
      address: undefined,
      office,
      lines: [],
      tags: ["a"],
    });
  });

  it("does it in every row", () => {
    const from = { street: "1 High St", floor: undefined };

    expect(
      sent({
        name: "",
        address: blank,
        office: blank,
        lines: [
          { sku: "a", from: blank },
          { sku: "b", from },
        ],
        tags: [],
      }),
    ).toMatchObject({
      lines: [
        { sku: "a", from: undefined },
        { sku: "b", from },
      ],
    });
  });

  it("takes a date for a value and not for a section with nothing in it", () => {
    const when = new Date(0);
    const dated = sentBy([
      at(["visit"], { kind: "object", fields: [at(["visit", "on"], text, optional)] }, optional),
    ]);

    expect(dated({ visit: { on: when } })).toEqual({ visit: { on: when } });
    expect(dated({ visit: { on: undefined } })).toEqual({ visit: undefined });
  });

  it("counts a switch that is off as nothing, and one that is on as something", () => {
    const flagged = sentBy([
      at(
        ["gift"],
        { kind: "object", fields: [at(["gift", "wrapped"], { kind: "boolean" })] },
        optional,
      ),
    ]);

    expect(flagged({ gift: { wrapped: false } })).toEqual({ gift: undefined });
    expect(flagged({ gift: { wrapped: true } })).toEqual({ gift: { wrapped: true } });
  });
});
