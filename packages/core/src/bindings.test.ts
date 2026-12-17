import { describe, expect, it } from "vitest";

import {
  alternativeFieldOf,
  collectBindings,
  mustBeFilled,
  pathTypeText,
  variantFieldOf,
  wordsOrListOf,
} from "./bindings.js";
import type { FieldNode } from "./form-ir.js";

const field = (
  path: readonly string[],
  shape: FieldNode["shape"],
  flags: Partial<Pick<FieldNode, "optional" | "nullable">> = {},
): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional: false,
  nullable: false,
  ...flags,
  shape,
});

describe("collectBindings", () => {
  const fields = [
    field(["email"], { kind: "string" }),
    field(["address"], {
      kind: "object",
      fields: [field(["address", "zip"], { kind: "string" })],
    }),
    field(["tags"], { kind: "array", of: { kind: "string" } }),
    field(["teams"], {
      kind: "array",
      of: {
        kind: "object",
        fields: [
          field(["teams", "*", "size"], { kind: "number", integer: true }),
          field(["teams", "*", "members"], { kind: "array", of: { kind: "string" } }),
        ],
      },
    }),
    field(["meta"], { kind: "unsupported", reason: "no shape" }),
  ];

  it("gives a list of scalars a control per row, addressed at the row itself", () => {
    const paths = collectBindings(fields).controls.map((control) => control.field.path.join("."));

    // `tags.*` and `teams.*.members.*` exist only as synthetic row nodes;
    // without them a list of strings would have nothing to bind.
    expect(paths).toEqual(["email", "address.zip", "tags.*", "teams.*.size", "teams.*.members.*"]);
  });

  it("finds lists at every depth, outermost first", () => {
    expect(collectBindings(fields).lists.map((list) => list.path.join("."))).toEqual([
      "tags",
      "teams",
      "teams.*.members",
    ]);
  });

  it("keeps a field with no control instead of dropping it", () => {
    expect(collectBindings(fields).unbound.map((entry) => entry.path.join("."))).toEqual(["meta"]);
  });
});

describe("discriminated unions", () => {
  const pin = (tag: string | number): FieldNode =>
    field(["pay", "kind"], { kind: "enum", options: [{ value: tag, label: String(tag) }] });
  const branch = (tag: string | number, extra: FieldNode): FieldNode["shape"] => ({
    kind: "object",
    fields: [pin(tag), extra],
  });
  const pay = field(["pay"], {
    kind: "union",
    discriminator: "kind",
    variants: [
      branch("card", field(["pay", "pan"], { kind: "string" })),
      branch("bank", field(["pay", "iban"], { kind: "string" })),
    ],
  });

  it("reads each branch's tag and takes the discriminator out of its fields", () => {
    expect(variantFieldOf(pay)?.variants).toMatchObject([
      { tag: "card", fields: [{ path: ["pay", "pan"] }] },
      { tag: "bank", fields: [{ path: ["pay", "iban"] }] },
    ]);
  });

  it("binds the union as a variant and its branch fields as ordinary controls", () => {
    const bindings = collectBindings([pay]);

    expect(bindings.variants.map((entry) => entry.field.path.join("."))).toEqual(["pay"]);
    // The discriminator is not a control of its own: the variant picker owns it.
    expect(bindings.controls.map((control) => control.field.path.join("."))).toEqual([
      "pay.pan",
      "pay.iban",
    ]);
    expect(bindings.unbound).toEqual([]);
  });

  it("refuses a union it cannot offer as a choice, leaving it unbound", () => {
    const noDiscriminator = field(["a"], { kind: "union", variants: [{ kind: "string" }] });
    // Two branches claiming the same tag would be two options that mean one thing.
    const sameTag = field(["b"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        branch("card", field(["b", "x"], { kind: "string" })),
        branch("card", field(["b", "y"], { kind: "string" })),
      ],
    });
    // A branch that leaves the discriminator open cannot be selected by it.
    const openTag = field(["c"], {
      kind: "union",
      discriminator: "kind",
      variants: [{ kind: "object", fields: [field(["c", "kind"], { kind: "string" })] }],
    });

    expect([noDiscriminator, sameTag, openTag].map(variantFieldOf)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(collectBindings([noDiscriminator]).unbound).toHaveLength(1);
  });

  it("counts a required union with no branch chosen as a gap", () => {
    expect(mustBeFilled(pay)).toBe(true);
    expect(mustBeFilled({ ...pay, optional: true })).toBe(false);
  });
});

describe("a union that is some words or a list", () => {
  const words = {
    kind: "enum",
    options: [
      { value: "anyone", label: "Anyone" },
      { value: "signed-in", label: "Signed in" },
    ],
  } as const;
  const roles = { kind: "array", of: { kind: "string" }, min: { value: 1 } } as const;
  const read = field(["access", "read"], {
    kind: "union",
    variants: [words, roles],
    labels: [undefined, "Named roles"],
  });

  it("reads the words as branches and the list as a field at the union's own path", () => {
    expect(alternativeFieldOf(read)).toEqual({
      field: read,
      words: words.options,
      list: {
        path: ["access", "read"],
        label: "Named roles",
        optional: false,
        nullable: false,
        shape: roles,
      },
      listTag: "list",
      listLabel: "Named roles",
    });
  });

  it("binds the union as an alternative, and its list and the list's rows as any list's", () => {
    const bindings = collectBindings([read]);

    expect(bindings.alternatives.map((entry) => entry.field.path)).toEqual([["access", "read"]]);
    expect(bindings.lists.map((list) => list.path)).toEqual([["access", "read"]]);
    expect(bindings.controls.map((control) => [control.kind, control.field.path])).toEqual([
      ["text", ["access", "read", "*"]],
    ]);
    expect(bindings.variants).toEqual([]);
    expect(bindings.unbound).toEqual([]);
  });

  it("names the list after the field where the schema did not name it", () => {
    const unnamed = field(["read"], { kind: "union", variants: [words, roles] });

    expect(alternativeFieldOf(unnamed)?.list.label).toBe("read");
    expect(alternativeFieldOf(unnamed)?.listLabel).toBe("A list");
  });

  it("gathers the words of several branches into one set of options", () => {
    const other = { kind: "enum", options: [{ value: 0, label: "Nobody" }] } as const;

    expect(
      wordsOrListOf({ kind: "union", variants: [words, roles, other] })?.words.map(
        (word) => word.value,
      ),
    ).toEqual(["anyone", "signed-in", 0]);
  });

  // The picker carries a branch as text, and the list's branch needs a text
  // of its own that is not the text of any word.
  it("does not call the list what a word is spelled as", () => {
    const listed = {
      kind: "enum",
      options: [
        { value: "list", label: "List" },
        { value: "a list", label: "A list" },
      ],
    } as const;

    expect(
      alternativeFieldOf(field(["view"], { kind: "union", variants: [listed, roles] }))?.listTag,
    ).toBe("the list");
  });

  it.each([
    ["two lists", [words, roles, roles]],
    ["a list and no word", [roles]],
    ["words and no list", [words]],
    ["free text beside the list", [{ kind: "string" }, roles]],
    ["an object beside the list", [words, roles, { kind: "object", fields: [] }]],
    [
      "a word that is the empty text, which is what nothing chosen is",
      [
        {
          kind: "enum",
          options: [
            { value: "", label: "" },
            { value: "all", label: "All" },
          ],
        },
        roles,
      ],
    ],
    [
      "a word spelled twice, once as a number",
      [
        words,
        roles,
        { kind: "enum", options: [{ value: "1", label: "One" }] },
        { kind: "enum", options: [{ value: 1, label: "One" }] },
      ],
    ],
  ] as const)("is not read of %s, which stays unbound", (_, variants) => {
    const refused = field(["view"], { kind: "union", variants });

    expect(alternativeFieldOf(refused)).toBeUndefined();
    expect(collectBindings([refused]).unbound).toEqual([refused]);
  });

  it("is not read of a union a property tells apart", () => {
    expect(
      wordsOrListOf({ kind: "union", discriminator: "kind", variants: [words, roles] }),
    ).toBeUndefined();
  });

  it("counts a required one with nothing chosen as a gap", () => {
    expect(mustBeFilled(read)).toBe(true);
    expect(mustBeFilled({ ...read, optional: true })).toBe(false);
  });
});

describe("pathTypeText", () => {
  it("is a string literal type for a static path", () => {
    expect(pathTypeText(["address", "zip"])).toBe('"address.zip"');
  });

  it("types row positions as ${number} so a row path still checks its field name", () => {
    expect(pathTypeText(["teams", "*", "members", "*"])).toBe(
      "`teams.${number}.members.${number}`",
    );
  });
});

describe("mustBeFilled", () => {
  it("does not mark a required string that accepts an empty value", () => {
    // The asterisk promises an error on blank; with no minimum length there is none.
    expect(mustBeFilled(field(["note"], { kind: "string" }))).toBe(false);
    expect(mustBeFilled(field(["name"], { kind: "string", min: { value: 1 } }))).toBe(true);
    expect(mustBeFilled(field(["email"], { kind: "string", format: "email" }))).toBe(true);
  });

  it("treats a blank number as a gap unless the schema allows it", () => {
    const age = { kind: "number", integer: true } as const;

    expect(mustBeFilled(field(["age"], age))).toBe(true);
    expect(mustBeFilled(field(["age"], age, { optional: true }))).toBe(false);
    expect(mustBeFilled(field(["age"], age, { nullable: true }))).toBe(false);
  });
});
