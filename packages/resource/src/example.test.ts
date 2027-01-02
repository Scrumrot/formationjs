import type { FieldNode, FieldShape, FormIR, ValidatorIssue } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import type { ExampleBodies } from "./example.js";
import { EXAMPLE_SUBJECT, exampleOf } from "./example.js";
import type { Resource, ResourceOptions } from "./resource.js";
import { resourceFromForm } from "./resource.js";

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<FieldNode, "optional" | "nullable" | "readOnly" | "examples" | "unique">
  > = {},
): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

/** A field one level down: its path runs through its parent. */
const within = (parent: string, node: FieldNode): FieldNode => ({
  ...node,
  path: [parent, ...node.path],
});

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const untyped: FieldShape = { kind: "unsupported", reason: "the schema sets no type" };

const resource = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  examples?: readonly unknown[],
): Resource => {
  const form: FormIR = {
    name: "Order",
    fields,
    ...(examples === undefined ? {} : { examples }),
    diagnostics: [],
  };
  const outcome = resourceFromForm(form, options);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

const bodiesOf = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  examples?: readonly unknown[],
): ExampleBodies => {
  const exampled = exampleOf(resource(fields, options, examples));

  if (exampled.kind === "none") {
    throw new Error(exampled.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return exampled.bodies;
};

/** The two values chosen for one field of one shape: what a create sends, and a replace. */
const valuesOf = (
  shape: FieldShape,
  extra: Parameters<typeof field>[2] = {},
): readonly unknown[] => {
  const bodies = bodiesOf([field("it", shape, extra)]);

  return [bodies.create["it"], bodies.replace["it"]];
};

describe("a value chosen from a field's rules", () => {
  it("is a plain phrase for text, made as long as a minimum asks and no longer than a maximum allows", () => {
    // Named after the field (these are all called "it"), so that two text
    // fields of one record never hold the same words.
    expect(valuesOf(text)).toEqual(["first it", "second it"]);
    expect(valuesOf({ kind: "string", min: { value: 12 } })).toEqual([
      "first it first it",
      "second it second it",
    ]);
    expect(valuesOf({ kind: "string", max: { value: 3 } })).toEqual(["fir", "sec"]);
    expect(valuesOf({ kind: "string", min: { value: 8 }, max: { value: 8 } })).toEqual([
      "first it",
      "second i",
    ]);
  });

  it("has the look its format names, where the format has one", () => {
    expect(valuesOf({ kind: "string", format: "uuid" })).toEqual([
      "11111111-1111-4111-8111-000000000001",
      "22222222-2222-4222-8222-000000000001",
    ]);
    expect(valuesOf({ kind: "string", format: "email" })).toEqual([
      "first.it@example.com",
      "second.it@example.com",
    ]);
    expect(valuesOf({ kind: "string", format: "url" })).toEqual([
      "https://example.com/first/it",
      "https://example.com/second/it",
    ]);
    // A format that only picks a control checks nothing, so a word is one.
    expect(valuesOf({ kind: "string", format: "multiline" })).toEqual(["first it", "second it"]);
  });

  it("matches the field's pattern, and its lengths with it", () => {
    expect(valuesOf({ kind: "string", pattern: { value: "^[A-Z]{3}-\\d{4}$" } })).toEqual([
      "ABC-4567",
      "BCD-5678",
    ]);
    // A plain word where the pattern takes one: it reads better than a sample.
    expect(valuesOf({ kind: "string", pattern: { value: "^[a-z]+$" } })).toEqual([
      "first",
      "second",
    ]);
    // Long enough for the minimum, which the shortest sample is not.
    expect(
      valuesOf({ kind: "string", min: { value: 3 }, pattern: { value: "^[A-Z0-9-]+$" } }),
    ).toEqual(["ABC", "BCD"]);
  });

  it("is a small number, moved inside the bounds where there are any", () => {
    expect(valuesOf(whole)).toEqual([1, 8]);
    expect(valuesOf({ kind: "number", integer: true, min: { value: 5 } })).toEqual([5, 11]);
    expect(valuesOf({ kind: "number", integer: true, max: { value: -3 } })).toEqual([-3, -9]);
    expect(
      valuesOf({ kind: "number", integer: false, min: { value: 0, exclusive: true } }),
    ).toEqual([1, 7]);
    expect(
      valuesOf({
        kind: "number",
        integer: false,
        min: { value: 0, exclusive: true },
        max: { value: 1, exclusive: true },
      }),
    ).toEqual([0.125, 0.625]);
    // The first number that fits, and the one half the list of them further
    // on. And the only number there is, twice.
    expect(
      valuesOf({ kind: "number", integer: true, min: { value: 7 }, max: { value: 7 } }),
    ).toEqual([7, 7]);
  });

  it("is a multiple of the step, without the drift of adding fractions", () => {
    expect(valuesOf({ kind: "number", integer: false, step: 0.5 })).toEqual([0.5, 4]);
    expect(valuesOf({ kind: "number", integer: false, step: 0.1, min: { value: 0.25 } })).toEqual([
      0.3, 1,
    ]);
    expect(valuesOf({ kind: "number", integer: true, step: 25, min: { value: 60 } })).toEqual([
      75, 250,
    ]);
  });

  it("is each of two options, or the one there is", () => {
    const options = [
      { value: "draft", label: "Draft" },
      { value: "live", label: "Live" },
    ];

    expect(valuesOf({ kind: "enum", options })).toEqual(["draft", "live"]);
    expect(valuesOf({ kind: "enum", options: options.slice(0, 1) })).toEqual(["draft", "draft"]);
    expect(valuesOf({ kind: "boolean" })).toEqual([true, false]);
  });

  it("is a date spelled the way a server answers one: in UTC, to the millisecond, or the day alone", () => {
    expect(valuesOf({ kind: "date", time: true, encoding: "iso-string" })).toEqual([
      "2030-01-15T09:30:00.000Z",
      "2031-06-20T14:45:00.000Z",
    ]);
    expect(valuesOf({ kind: "date", time: false, encoding: "iso-string" })).toEqual([
      "2030-01-15",
      "2031-06-20",
    ]);
  });

  it("is a moment for a Date that converts text, whatever control a form would draw for it", () => {
    // A `z.coerce.date()` is stored as an instant. A bare day would never
    // show that the time of day survives.
    expect(valuesOf({ kind: "date", time: false, encoding: "date-object", coerce: true })).toEqual([
      "2030-01-15T09:30:00.000Z",
      "2031-06-20T14:45:00.000Z",
    ]);
  });

  it("falls between a date's bounds", () => {
    expect(
      valuesOf({
        kind: "date",
        time: false,
        encoding: "iso-string",
        min: { value: "2040-03-01" },
      }),
    ).toEqual(["2040-03-02", "2040-04-01"]);
    expect(
      valuesOf({
        kind: "date",
        time: true,
        encoding: "iso-string",
        max: { value: "2001-01-01T00:00:00Z" },
      }),
    ).toEqual(["2000-12-31T00:00:00.000Z", "2000-12-01T00:00:00.000Z"]);
  });

  it("is a list of one item, or of as many as the list must have", () => {
    expect(valuesOf({ kind: "array", of: text })).toEqual([["first it"], ["second it"]]);
    expect(valuesOf({ kind: "array", of: whole, min: { value: 3 } })).toEqual([
      [1, 1, 1],
      [8, 8, 8],
    ]);
    expect(valuesOf({ kind: "array", of: text, max: { value: 0 } })).toEqual([[], []]);
    // Nothing can be written for an item, and the list may be empty.
    expect(valuesOf({ kind: "array", of: untyped })).toEqual([[], []]);
  });

  it("is an object with every field a value can be written for", () => {
    const address: FieldShape = {
      kind: "object",
      fields: [
        within("it", field("street", text)),
        within("it", field("floor", whole, { optional: true })),
        // May be left out, and nothing can be written for it: it is left out.
        within("it", field("extra", untyped, { optional: true })),
      ],
    };

    expect(valuesOf(address)).toEqual([
      { street: "first street", floor: 2 },
      { street: "second street", floor: 9 },
    ]);
  });

  it("is the first alternative of a union that a value can be written for", () => {
    const union: FieldShape = {
      kind: "union",
      discriminator: "kind",
      variants: [
        { kind: "object", fields: [within("it", field("blob", untyped))] },
        {
          kind: "object",
          fields: [
            within(
              "it",
              field("kind", { kind: "enum", options: [{ value: "card", label: "Card" }] }),
            ),
            within("it", field("last4", { kind: "string", pattern: { value: "^\\d{4}$" } })),
          ],
        },
      ],
    };

    expect(valuesOf(union)).toEqual([
      { kind: "card", last4: "1234" },
      { kind: "card", last4: "2345" },
    ]);
  });

  it("is null for a field that must be there, allows null, and has no other value to give", () => {
    expect(valuesOf(untyped, { nullable: true })).toEqual([null, null]);
    // Where another value can be written, it is: null says less.
    expect(valuesOf(text, { nullable: true })).toEqual(["first it", "second it"]);
  });
});

describe("two fields of one kind", () => {
  // The mistake an example is most there to show is a value stored under the
  // wrong field: two parameters in the wrong order, a column read back under
  // its neighbour's name. A record whose fields all held one value would come
  // back from that exactly as it was sent.
  const pairs: readonly (readonly [string, FieldShape])[] = [
    ["text", text],
    ["whole number", whole],
    ["fraction", { kind: "number", integer: false, min: { value: 0 }, max: { value: 100 } }],
    ["stepped number", { kind: "number", integer: false, step: 0.25 }],
    ["flag", { kind: "boolean" }],
    ["day", { kind: "date", time: false, encoding: "iso-string" }],
    ["moment", { kind: "date", time: true, encoding: "iso-string" }],
    [
      "day after a bound",
      { kind: "date", time: false, encoding: "iso-string", min: { value: "2040-01-01" } },
    ],
    ["uuid", { kind: "string", format: "uuid" }],
    ["email", { kind: "string", format: "email" }],
    ["url", { kind: "string", format: "url" }],
    ["phone", { kind: "string", format: "phone" }],
    ["code", { kind: "string", pattern: { value: "^[A-Z]{3}-\\d{4}$" } }],
    [
      "option",
      {
        kind: "enum",
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ],
      },
    ],
    ["list", { kind: "array", of: text }],
  ];

  it.each(pairs)("are given two values, in both bodies: %s", (_, shape) => {
    const bodies = bodiesOf([field("left", shape), field("right", shape)]);

    expect(bodies.create["left"]).not.toEqual(bodies.create["right"]);
    expect(bodies.replace["left"]).not.toEqual(bodies.replace["right"]);
    // And each field's own two values differ, so a replace has to write.
    expect(bodies.replace["left"]).not.toEqual(bodies.create["left"]);
    expect(bodies.replace["right"]).not.toEqual(bodies.create["right"]);
  });

  it("are told apart by name and not by label, which two fields can share", () => {
    const labelled = (name: string): FieldNode => ({ ...field(name, text), label: "Display Name" });

    expect(bodiesOf([labelled("displayName"), labelled("display_name")]).create).toEqual({
      displayName: "first displayName",
      display_name: "first display_name",
    });
  });

  it("are told apart inside an object too, each object counting its own fields", () => {
    const pair: FieldShape = {
      kind: "object",
      fields: [within("it", field("width", whole)), within("it", field("height", whole))],
    };

    expect(valuesOf(pair)).toEqual([
      { width: 1, height: 2 },
      { width: 8, height: 9 },
    ]);
  });
});

describe("the two bodies", () => {
  const fields = [
    field("id", { kind: "string", format: "uuid" }, { readOnly: true }),
    field("sku", { kind: "string", pattern: { value: "^[A-Z]{3}$" } }),
    field("name", text),
    field("note", text, { optional: true }),
    field("createdAt", { kind: "date", time: true, encoding: "iso-string" }, { readOnly: true }),
  ];

  it("are what a client sends: nothing the server owns is in them", () => {
    expect(bodiesOf(fields)).toEqual({
      create: { sku: "ABC", name: "first name", note: "first note" },
      replace: { sku: "BCD", name: "second name", note: "second note" },
    });
  });

  it("carry one key where the client mints it: a replace is sent to the record the create made", () => {
    expect(bodiesOf(fields.slice(1), { key: "sku" })).toEqual({
      create: { sku: "ABC", name: "first name", note: "first note" },
      replace: { sku: "ABC", name: "second name", note: "second note" },
    });
  });

  it("are accepted back as the schema's own examples, unchanged: a chosen value fits every rule it was chosen from", () => {
    // The same rules are read twice, by two pieces of code: once to choose a
    // value and once to check a stated one. Whatever one chooses the other
    // has to accept, or one of them has a rule wrong.
    const everything = [
      field("code", { kind: "string", min: { value: 4 }, pattern: { value: "^[A-Z0-9-]+$" } }),
      field("email", { kind: "string", format: "email" }),
      field("amount", { kind: "number", integer: false, step: 0.05, min: { value: 0.01 } }),
      field("count", { kind: "number", integer: true, min: { value: 2 }, max: { value: 9 } }),
      field("paid", { kind: "boolean" }),
      field("on", { kind: "date", time: false, encoding: "iso-string" }),
      field("at", { kind: "date", time: true, encoding: "date-object", coerce: true }),
      field("tags", { kind: "array", of: text, min: { value: 2 } }),
      field("lines", {
        kind: "array",
        of: { kind: "object", fields: [within("lines", field("quantity", whole))] },
      }),
      field("closedOn", { kind: "date", time: false, encoding: "iso-string" }, { nullable: true }),
    ];
    const chosen = bodiesOf(everything);

    expect(bodiesOf(everything, {}, [chosen.create, chosen.replace])).toEqual(chosen);
  });
});

describe("a schema an example cannot be made from", () => {
  const missing = (fields: readonly FieldNode[], options: ResourceOptions = {}) => {
    const exampled = exampleOf(resource(fields, options));

    return {
      kind: exampled.kind,
      said: exampled.diagnostics.map((entry) => [entry.severity, entry.code, entry.path]),
      message: exampled.diagnostics.map((entry) => entry.message).join(" "),
    };
  };

  it("says which field stopped it, and how to supply one", () => {
    const outcome = missing([field("name", text), field("reading", untyped)]);

    expect(outcome.kind).toBe("none");
    expect(outcome.said).toEqual([["warning", "resource/example-missing", ["reading"]]]);
    expect(outcome.message).toContain('"reading" has no type a value can be chosen for');
    // The remedy, in both dialects.
    expect(outcome.message).toContain('"examples"');
    expect(outcome.message).toContain(".meta({ examples: [...] })");
  });

  it.each([
    [
      "a Date no JSON body can carry",
      field("due", { kind: "date", time: false, encoding: "date-object" }),
      "which no JSON body can carry",
    ],
    ["a file", field("scan", { kind: "file", multiple: false }), "is a file"],
    [
      "a number no rule allows",
      field("level", { kind: "number", integer: true, min: { value: 5 }, max: { value: 4 } }),
      "no number meets the rules",
    ],
    [
      "a pattern that cannot be read",
      field("code", { kind: "string", pattern: { value: "^(?=.*\\d)\\w{8,}$" } }),
      "no text could be written that matches the pattern",
    ],
    [
      "a pattern no text of the allowed length matches",
      field("code", { kind: "string", max: { value: 2 }, pattern: { value: "^[A-Z]{3}$" } }),
      "no text could be written that matches the pattern",
    ],
    [
      "a list that must hold more items than it may",
      field("tags", { kind: "array", of: text, min: { value: 3 }, max: { value: 2 } }),
      "no list meets the rules",
    ],
    // A schema is somebody's document, and a number in it is any number.
    // The text was built all the same and the run ended out of memory; the
    // list, with a RangeError.
    [
      "text that must be longer than an example is written out",
      field("essay", { kind: "string", min: { value: 5_000_000_000 } }),
      '"essay" has to be at least 5000000000 characters long, and an example is written out no longer than 10000',
    ],
    [
      "a list that must hold more items than an example is written out with",
      field("tags", { kind: "array", of: text, min: { value: 5_000_000_000 } }),
      '"tags" has to have at least 5000000000 items, and an example is written out with no more than 1000',
    ],
    [
      "a list that must hold what cannot be written",
      field("readings", { kind: "array", of: untyped, min: { value: 1 } }),
      "has no type a value can be chosen for",
    ],
  ])("is stopped by %s, when the field must be there", (_, stopping, because) => {
    const outcome = missing([field("name", text), stopping]);

    expect(outcome.kind).toBe("none");
    expect(outcome.said).toEqual([["warning", "resource/example-missing", stopping.path]]);
    expect(outcome.message).toContain(because);
  });

  it("still writes out the longest text and the longest list it has a limit for", () => {
    const [essay] = valuesOf({ kind: "string", min: { value: 10_000 } });
    const [tags] = valuesOf({ kind: "array", of: text, min: { value: 1_000 } });

    expect(typeof essay === "string" && essay.length).toBeGreaterThanOrEqual(10_000);
    expect(tags).toHaveLength(1_000);
  });

  it("is not stopped by such a field when it may be left out: the example leaves it out", () => {
    expect(
      bodiesOf([
        field("name", text),
        field("reading", untyped, { optional: true }),
        field("due", { kind: "date", time: false, encoding: "date-object" }, { optional: true }),
      ]),
    ).toEqual({ create: { name: "first name" }, replace: { name: "second name" } });
  });

  it("names the field inside the object it is in", () => {
    const outcome = missing([
      field("customer", {
        kind: "object",
        fields: [within("customer", field("photo", { kind: "file", multiple: false }))],
      }),
    ]);

    expect(outcome.said).toEqual([["warning", "resource/example-missing", ["customer", "photo"]]]);
  });

  it("has none, and nothing to say, when it cannot be created: there is no record to try anything on", () => {
    expect(missing([field("reading", untyped)], { operations: ["list", "read"] })).toEqual({
      kind: "none",
      said: [],
      message: "",
    });
  });
});

describe("an example the schema states for a field", () => {
  it("is used as written, the first for a create and the second for a replace", () => {
    const fields = [
      field(
        "code",
        { kind: "string", pattern: { value: "^(?=.*\\d)\\w{8,}$" } },
        {
          examples: ["abcdefg1", "hijklmn2"],
        },
      ),
      // One example is both bodies' value.
      field("name", text, { examples: ["Ada"] }),
    ];

    expect(bodiesOf(fields)).toEqual({
      create: { code: "abcdefg1", name: "Ada" },
      replace: { code: "hijklmn2", name: "Ada" },
    });
  });

  it("is not used where it is off the field's step by less than the validator allows", () => {
    // To within a billionth of a step it used to be on it, and the routes'
    // validator, made from the same schema, does not round.
    const stepped: FieldShape = { kind: "number", integer: false, step: 1 };

    expect(valuesOf(stepped, { examples: [1.0000000005] })).not.toContain(1.0000000005);
    expect(valuesOf(stepped, { examples: [3, 7] })).toEqual([3, 7]);
    // And a step that floating point cannot hold exactly is still met by
    // its own multiples, written as anybody writes them.
    expect(
      valuesOf({ kind: "number", integer: false, step: 0.1 }, { examples: [0.3, 0.7] }),
    ).toEqual([0.3, 0.7]);
    expect(
      valuesOf({ kind: "number", integer: false, step: 1e-7 }, { examples: [0.0000003] }),
    ).toEqual([0.0000003, 0.0000003]);
  });

  it("is not used for a field with no type where it holds what no table can", () => {
    // Every route refuses text with U+0000 in it, wherever in a body it is.
    // As given, it was an example of a 422.
    const outcome = exampleOf(
      resource([
        field("name", text),
        field("reading", untyped, {
          optional: true,
          examples: ["hello\u0000world", { note: ["fine", "not\u0000fine"] }],
        }),
      ]),
    );

    expect(outcome.kind === "made" && outcome.bodies).toEqual({
      create: { name: "first name" },
      replace: { name: "second name" },
    });
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "resource/example-ignored",
      "resource/example-ignored",
    ]);
    expect(outcome.diagnostics[0]?.message).toContain(
      "which is not used: it has a character in it that no table can hold.",
    );
  });

  it("is how a field with no type gets a value: any JSON, as given", () => {
    const fields = [field("reading", untyped, { examples: [{ celsius: 21.5, at: [1, 2] }, null] })];

    expect(bodiesOf(fields)).toEqual({
      create: { reading: { celsius: 21.5, at: [1, 2] } },
      replace: { reading: null },
    });
  });

  it("is passed over, and the run says so, when the field's own rules do not allow it", () => {
    const fields = [
      field("code", { kind: "string", max: { value: 3 } }, { examples: ["TOO-LONG", "OK"] }),
      field("count", whole, { examples: ["three"] }),
    ];
    const exampled = exampleOf(resource(fields));

    // The one that fits is used for both; the field with none is chosen for.
    expect(exampled).toMatchObject({
      kind: "made",
      bodies: { create: { code: "OK", count: 2 }, replace: { code: "OK", count: 9 } },
    });
    expect(exampled.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/example-ignored", ["code"]],
      ["resource/example-ignored", ["count"]],
    ]);
    expect(exampled.diagnostics[0]?.message).toContain('"TOO-LONG"');
    expect(exampled.diagnostics[0]?.message).toContain("it is not text the field's rules allow");
  });

  it.each([
    ["text for a number", whole, "12"],
    ["a number off its step", { kind: "number", integer: false, step: 0.5 } as const, 0.75],
    [
      "a value that is not an option",
      { kind: "enum", options: [{ value: "a", label: "A" }] } as const,
      "b",
    ],
    [
      "a day with a time, for a day",
      { kind: "date", time: false, encoding: "iso-string" } as const,
      "2030-01-15T00:00:00Z",
    ],
    ["text that is no date", { kind: "date", time: true, encoding: "iso-string" } as const, "soon"],
    ["a list too short", { kind: "array", of: text, min: { value: 2 } } as const, ["one"]],
    ["a list with an item of the wrong kind", { kind: "array", of: whole } as const, [1, "2"]],
    ["null, where null is not allowed", text, null],
    [
      "an object missing what it must have",
      { kind: "object", fields: [within("it", field("street", text))] } as const,
      {},
    ],
  ])("passes over %s", (_, shape: FieldShape, example: unknown) => {
    const exampled = exampleOf(
      resource([field("it", shape, { examples: [example], optional: true })]),
    );

    expect(exampled.diagnostics.map((entry) => entry.code)).toEqual(["resource/example-ignored"]);
  });

  // The format is a rule like a length is, and the generated validator checks
  // it: each of these was once written into a body its own service refused.
  it.each([
    [
      "a host with no scheme, for a URL",
      { kind: "string", format: "url" } as const,
      "www.example.com",
    ],
    [
      "a name beside the address, for an email address",
      { kind: "string", format: "email" } as const,
      "Jane Doe <jane@example.com>",
    ],
    [
      "text shaped like a uuid that is of no version, for a uuid",
      { kind: "string", format: "uuid" } as const,
      "11111111-1111-1111-1111-111111111111",
    ],
    [
      // Accepted, and kept without the spaces: what is read back is not what
      // was sent, which is the one thing an example is compared for.
      "a URL with space around it, which is kept without",
      { kind: "string", format: "url" } as const,
      " https://example.com/docs ",
    ],
    [
      // `Date` reads it as the first of March. The validator does not.
      "the 30th of February, for a day",
      { kind: "date", time: false, encoding: "iso-string" } as const,
      "2024-02-30",
    ],
    [
      "the 29th of February of a year that has none, for an instant",
      { kind: "date", time: true, encoding: "iso-string" } as const,
      "2023-02-29T10:00:00Z",
    ],
  ])("passes over %s", (_, shape: FieldShape, example: unknown) => {
    const exampled = exampleOf(
      resource([field("it", shape, { examples: [example], optional: true })]),
    );

    expect(exampled.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/example-ignored", ["it"]],
    ]);
    // And the body carries a value chosen for the field in its place.
    expect(exampled).toMatchObject({ kind: "made" });
    expect(bodiesOf([field("it", shape, { examples: [example] })]).create["it"]).not.toBe(example);
  });

  it("is used as written where it is text of the field's format, and where the format checks nothing", () => {
    const fields = [
      field("site", { kind: "string", format: "url" }, { examples: ["https://example.com/docs"] }),
      field("contact", { kind: "string", format: "email" }, { examples: ["jane@example.com"] }),
      field(
        "ref",
        { kind: "string", format: "uuid" },
        { examples: ["0123ABCD-4567-489a-9bcd-ef0123456789"] },
      ),
      // A phone number is a control, not a check: the validator takes any text.
      field("phone", { kind: "string", format: "phone" }, { examples: ["ask at the desk"] }),
      // The last day of a leap February is a day.
      field(
        "on",
        { kind: "date", time: false, encoding: "iso-string" },
        { examples: ["2024-02-29"] },
      ),
    ];
    const exampled = exampleOf(resource(fields));

    expect(exampled.diagnostics).toEqual([]);
    expect(bodiesOf(fields).create).toEqual({
      site: "https://example.com/docs",
      contact: "jane@example.com",
      ref: "0123ABCD-4567-489a-9bcd-ef0123456789",
      phone: "ask at the desk",
      on: "2024-02-29",
    });
  });

  it("refuses, for a field with no type, what JSON cannot carry", () => {
    const exampled = exampleOf(
      resource([
        field("name", text),
        field("reading", untyped, { optional: true, examples: [{ at: new Date(0) }, Number.NaN] }),
      ]),
    );

    expect(exampled).toMatchObject({ kind: "made", bodies: { create: { name: "first name" } } });
    expect(exampled.diagnostics.map((entry) => entry.code)).toEqual([
      "resource/example-ignored",
      "resource/example-ignored",
    ]);
  });

  it("is respelled where it is a date-time, the way the server will answer it", () => {
    // A record is compared with what was sent. Storage keeps an instant and
    // reads it back in one spelling, so an example in another would look
    // like a lost value.
    const fields = [
      field(
        "at",
        { kind: "date", time: true, encoding: "iso-string" },
        {
          examples: ["2026-11-27T10:00:00+01:00"],
        },
      ),
      field(
        "on",
        { kind: "date", time: false, encoding: "iso-string" },
        {
          examples: ["2026-11-27"],
        },
      ),
    ];

    expect(bodiesOf(fields).create).toEqual({ at: "2026-11-27T09:00:00.000Z", on: "2026-11-27" });
  });
});

describe("an example the routes would refuse", () => {
  it("is not used for a date in a year no database keeps", () => {
    const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
    const moment: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
    const { create } = bodiesOf([
      { ...field("on", day), examples: ["0000-01-01"] },
      { ...field("at", moment), examples: ["+010000-01-01T00:00:00Z"] },
    ]);

    expect(create["on"]).toMatch(/^2\d{3}-/);
    expect(create["at"]).toMatch(/^2\d{3}-/);
  });

  it("is not used for a key no URL can end in", () => {
    const whole: FieldShape = { kind: "number", integer: true };

    expect(
      bodiesOf([{ ...field("slug", text), examples: ["."] }], { key: "slug" }).create["slug"],
    ).not.toBe(".");
    expect(
      bodiesOf([{ ...field("code", whole), examples: [-1] }], { key: "code" }).create["code"],
    ).toBeGreaterThanOrEqual(0);
    // Any other field may be what it says.
    expect(bodiesOf([{ ...field("note", text), examples: ["."] }]).create["note"]).toBe(".");
  });

  it("is a multiple of a step so small that it is written with an exponent", () => {
    const { create } = bodiesOf([
      field("rate", {
        kind: "number",
        integer: false,
        step: 1e-7,
        min: { value: 0, exclusive: true },
      }),
    ]);

    expect(create["rate"]).toBeGreaterThan(0);
  });
});

describe("an example the schema states of itself as a whole", () => {
  const fields = [
    field("id", { kind: "string", format: "uuid" }, { readOnly: true }),
    field("name", text),
    field("size", whole, { optional: true }),
  ];

  it("is used before anything chosen: as a create, with the next as its replace", () => {
    const stated = [
      // As a record is: the server's own fields are in it, and are left out.
      { id: "0f285604-1739-4711-a2a2-fbaad5e66e80", name: "Ada", size: 3 },
      { name: "Grace" },
    ];

    expect(bodiesOf(fields, {}, stated)).toEqual({
      create: { name: "Ada", size: 3 },
      replace: { name: "Grace" },
    });
  });

  it("is both bodies when it is the only one", () => {
    expect(bodiesOf(fields, {}, [{ name: "Ada" }])).toEqual({
      create: { name: "Ada" },
      replace: { name: "Ada" },
    });
  });

  it("leaves out what the schema does not list: a validator drops it or refuses it", () => {
    expect(bodiesOf(fields, {}, [{ name: "Ada", nickname: "the countess" }]).create).toEqual({
      name: "Ada",
    });
  });

  it("is passed over when it does not fit, said once, and the next that fits is used", () => {
    const exampled = exampleOf(resource(fields, {}, [{ size: 3 }, "Ada", { name: "Grace" }]));

    expect(exampled).toMatchObject({
      kind: "made",
      bodies: { create: { name: "Grace" }, replace: { name: "Grace" } },
    });
    expect(exampled.diagnostics.map((entry) => entry.code)).toEqual([
      "resource/example-ignored",
      "resource/example-ignored",
    ]);
    expect(exampled.diagnostics[0]?.message).toContain('it has no "name", which is required');
    expect(exampled.diagnostics[1]?.message).toContain("it is not an object");
  });

  it("gives way to values chosen from the rules when none of them fits", () => {
    const exampled = exampleOf(resource(fields, {}, [{ name: 7 }]));

    expect(exampled).toMatchObject({
      kind: "made",
      bodies: {
        create: { name: "first name", size: 2 },
        replace: { name: "second name", size: 9 },
      },
    });
  });

  it("keeps the client's key the same in both, whichever two examples were stated", () => {
    const keyed = [field("sku", text), field("name", text)];

    expect(
      bodiesOf(keyed, { key: "sku" }, [
        { sku: "A-1", name: "Ada" },
        { sku: "B-2", name: "Grace" },
      ]),
    ).toEqual({ create: { sku: "A-1", name: "Ada" }, replace: { sku: "A-1", name: "Grace" } });
  });
});

describe("putting the example to the schema's own validator", () => {
  const fields = [
    field("id", { kind: "string", format: "uuid" }, { readOnly: true }),
    field("code", { kind: "string", pattern: { value: "^[A-Z]{4}\\d$" } }),
    field("percentOff", whole),
  ];
  const accepting = (): readonly ValidatorIssue[] => [];

  it("keeps an example the validator accepts", () => {
    expect(exampleOf(resource(fields), accepting)).toMatchObject({
      kind: "made",
      bodies: { create: { code: "ABCD4", percentOff: 2 } },
    });
  });

  it("makes none of one the validator refuses, and says what it had against it", () => {
    const exampled = exampleOf(resource(fields), (value) =>
      (value as Readonly<{ code?: string }>).code === "ABCD4"
        ? [{ path: ["code"], message: "The check digit is wrong" }]
        : [],
    );

    expect(exampled.kind).toBe("none");
    expect(exampled.diagnostics.map((entry) => [entry.severity, entry.code, entry.path])).toEqual([
      ["warning", "resource/example-missing", ["code"]],
    ]);
    expect(exampled.diagnostics[0]?.message).toContain(
      'the schema\'s own validator refuses the one its rules led to (at "code": "The check digit is wrong")',
    );
    // And the way out is the same as for any other missing example.
    expect(exampled.diagnostics[0]?.message).toContain(".meta({ examples: [...] })");
  });

  it("is refused for the body a replace sends as much as for the one a create sends", () => {
    const exampled = exampleOf(resource(fields), (value) =>
      (value as Readonly<{ code?: string }>).code === "BCDE5"
        ? [{ path: ["code"], message: "The check digit is wrong" }]
        : [],
    );

    expect(exampled.kind).toBe("none");
  });

  it("does not count what the validator says of the fields the server owns", () => {
    // The validator is the whole record's. A body has no `id` by design, and
    // "id is required" is not something wrong with the example.
    const asked: unknown[] = [];
    const exampled = exampleOf(resource(fields), (value) => {
      asked.push(value);
      return [{ path: ["id"], message: "Required" }];
    });

    expect(exampled.kind).toBe("made");
    // Both bodies were put to it, as a client would send them.
    expect(asked).toEqual([
      { code: "ABCD4", percentOff: 2 },
      { code: "BCDE5", percentOff: 9 },
    ]);
  });

  it("says so when it is the record as a whole that is refused", () => {
    const exampled = exampleOf(resource(fields), () => [
      { path: [], message: "A voucher over 50% needs a manager" },
    ]);

    expect(exampled.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/example-missing", undefined],
    ]);
    expect(exampled.diagnostics[0]?.message).toContain("of the record as a whole");
  });

  it("keeps the example when the validator could not be asked", () => {
    expect(exampleOf(resource(fields), () => undefined).kind).toBe("made");
  });

  it("holds the author's own examples to it too: a stated one the schema refuses is not written", () => {
    const stated = [{ ...fields[1], examples: ["SAVE4"] } as FieldNode, ...fields.slice(2)];
    const exampled = exampleOf(resource(stated), (value) =>
      (value as Readonly<{ code?: string }>).code === "SAVE4"
        ? [{ path: ["code"], message: "The check digit is wrong" }]
        : [],
    );

    expect(exampled.kind).toBe("none");
  });

  it("is not asked about a resource nothing can create", () => {
    const asked: unknown[] = [];

    exampleOf(resource(fields, { operations: ["list"] }), (value) => {
      asked.push(value);
      return [];
    });

    expect(asked).toEqual([]);
  });
});

describe("an example of a record that is for the callers a list names", () => {
  // `readers` is the lists a rule reads (`records` in a project's config). A
  // project's tests make the example, read it back, replace it and delete it
  // as one caller, so that caller is in each list, in both bodies.
  const names = (max?: number): FieldShape => ({
    kind: "array",
    of: text,
    ...(max === undefined ? {} : { max: { value: max } }),
  });
  const listsOf = (
    shape: FieldShape,
    extra: Parameters<typeof field>[2] = {},
    readers: readonly string[] = ["members"],
  ): readonly unknown[] => {
    const exampled = exampleOf(
      resource([field("title", text), field("members", shape, extra)]),
      undefined,
      readers,
    );

    return exampled.kind === "none"
      ? []
      : [exampled.bodies.create["members"], exampled.bodies.replace["members"]];
  };

  /** The two lists as they are made up with nobody to name. */
  const bodiesListed = (): readonly unknown[] => {
    const bodies = bodiesOf([field("title", text), field("members", names())]);

    return [bodies.create["members"], bodies.replace["members"]];
  };

  it("has the caller the tests call as in the list, in the body that creates and the one that replaces", () => {
    expect(EXAMPLE_SUBJECT).toBe("a test");
    expect(
      listsOf(names()).map((list) => (list as readonly string[]).includes(EXAMPLE_SUBJECT)),
    ).toEqual([true, true]);
  });

  it("is as it always was where no rule reads a list", () => {
    expect(listsOf(names(), {}, [])).toEqual(bodiesListed());
    expect(
      listsOf(names(), {}, []).flatMap((list) =>
        (list as readonly string[]).includes(EXAMPLE_SUBJECT),
      ),
    ).toEqual([false, false]);
  });

  it("puts the caller in place of the last name where the list is as long as it may be", () => {
    const [create, replace] = listsOf(names(1));

    expect(create).toEqual([EXAMPLE_SUBJECT]);
    expect(replace).toEqual([EXAMPLE_SUBJECT]);
  });

  it("adds to a list the schema's author gave as an example, and leaves one that names the caller already", () => {
    expect(listsOf(names(), { examples: [["ada", "grace"]] })[0]).toEqual([
      "ada",
      "grace",
      EXAMPLE_SUBJECT,
    ]);
    expect(listsOf(names(), { examples: [[EXAMPLE_SUBJECT, "grace"]] })[0]).toEqual([
      EXAMPLE_SUBJECT,
      "grace",
    ]);
  });
});

describe("an example of a record whose state has moves", () => {
  // A create stores the word a record starts as and no other, and a replace
  // that names another word is a move. A project's tests create the example,
  // replace it and put it back, knowing nothing of the moves.
  const words: FieldShape = {
    kind: "enum",
    options: ["draft", "submitted", "approved"].map((value) => ({ value, label: value })),
  };
  const status = (extra: Partial<FieldNode> = {}): FieldNode => ({
    ...field("status", words),
    defaultValue: "submitted",
    moves: [{ from: "submitted", to: "approved" }],
    ...extra,
  });
  const { moves: _moves, ...plain } = status();

  it("starts where a record starts, in the body that creates and the one that replaces", () => {
    const bodies = bodiesOf([field("title", text), status()]);

    expect([bodies.create["status"], bodies.replace["status"]]).toEqual(["submitted", "submitted"]);
    // The rest still differs wherever the schema allows two values.
    expect(bodies.create["title"]).not.toEqual(bodies.replace["title"]);
  });

  it("is as it always was for the same field with no moves: two words", () => {
    const bodies = bodiesOf([field("title", text), plain]);

    expect(bodies.create["status"]).not.toEqual(bodies.replace["status"]);
  });

  it("holds the starting word where the field may be left out and would not have been made up", () => {
    const bodies = bodiesOf([field("title", text), status({ optional: true })]);

    expect([bodies.create["status"], bodies.replace["status"]]).toEqual(["submitted", "submitted"]);
  });

  it("changes that one field of an example the schema states, which the routes would refuse as written", () => {
    const bodies = bodiesOf([field("title", text), status()], {}, [
      { title: "A claim", status: "approved" },
      { title: "Another", status: "draft" },
    ]);

    expect(bodies).toEqual({
      create: { title: "A claim", status: "submitted" },
      replace: { title: "Another", status: "submitted" },
    });
  });
});

describe("what a second record of a unique constraint takes", () => {
  const alone = { unique: { within: [] } } as const;
  const short: FieldShape = { kind: "string", max: { value: 12 } };

  it("is other values of each field the constraint is on, no two alike and none in a body", () => {
    const { create, replace, spare } = bodiesOf([
      field("slug", short, alone),
      field("seat", whole, { unique: { within: ["day"] } }),
      field("day", { kind: "date", time: false, encoding: "iso-string" }),
      field("note", text),
    ]);

    expect(Object.keys(spare ?? {})).toEqual(["slug", "seat", "day"]);
    Object.entries(spare ?? {}).forEach(([name, values]) => {
      expect(values.length, name).toBeGreaterThanOrEqual(6);
      expect(new Set([...values, create[name], replace[name]]).size, name).toBe(values.length + 2);
    });
    // Within the field's own rules, cut to twelve.
    expect(spare?.["slug"]?.slice(0, 2)).toEqual(["other 1 slug", "other 2 slug"]);
  });

  it("is what is left of a closed set, and is not there where nothing is", () => {
    const set = (...values: readonly string[]): FieldShape => ({
      kind: "enum",
      options: values.map((value) => ({ value, label: value })),
    });

    expect(bodiesOf([field("colour", set("red", "green", "blue"), alone)]).spare).toEqual({
      colour: ["blue"],
    });
    expect(bodiesOf([field("colour", set("red", "green"), alone)]).spare).toEqual({});
    expect("spare" in bodiesOf([field("colour", set("red", "green"))])).toBe(false);
  });

  it("meets a pattern, and holds another of a key its client chooses", () => {
    const code: FieldShape = {
      kind: "string",
      max: { value: 6 },
      pattern: { value: "^[A-Z]{2}-[0-9]{3}$" },
    };
    const { spare } = bodiesOf([field("sku", whole), field("code", code, alone)], { key: "sku" });

    expect(spare?.["code"]?.length).toBeGreaterThan(1);
    expect(spare?.["code"]?.every((value) => /^[A-Z]{2}-[0-9]{3}$/.test(String(value)))).toBe(true);
    expect(spare?.["sku"]?.length).toBeGreaterThan(1);
  });

  it("holds nothing the schema's own validator refuses", () => {
    const exampled = exampleOf(resource([field("slug", short, alone)]), (body) =>
      /[3-5]/.test(String((body as Readonly<Record<string, unknown>>)["slug"]))
        ? [{ path: ["slug"], message: "no" }]
        : undefined,
    );

    expect(exampled.kind === "made" ? exampled.bodies.spare?.["slug"]?.slice(0, 3) : []).toEqual([
      "other 1 slug",
      "other 2 slug",
      "other 6 slug",
    ]);
  });
});
