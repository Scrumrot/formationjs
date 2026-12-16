import type { AskValidator, FieldNode, FieldShape, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { exampleOf } from "./example.js";
import type { Refused } from "./refused.js";
import { changedBy, refusedOf } from "./refused.js";
import { resourceFromForm } from "./resource.js";

const field = (
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "readOnly">> = {},
): FieldNode => ({
  path: ["it"],
  label: "It",
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const casesOf = (node: FieldNode, ask?: AskValidator): readonly Refused[] => {
  const form: FormIR = { name: "Order", fields: [node], diagnostics: [] };
  const outcome = resourceFromForm(form, {});

  if (outcome.kind === "failed") throw new Error("the form is not a resource");

  const exampled = exampleOf(outcome.value);

  if (exampled.kind === "none") throw new Error("the form has no example");

  return refusedOf(outcome.value, exampled.bodies, ask);
};

/** The cases but for the two a required field has whatever its shape. */
const brokenFor = (shape: FieldShape): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    casesOf(field(shape, { optional: true })).map(({ that, value }) => [that, value]),
  );

describe("the cases a field's rules make", () => {
  it("leave a required field out and send it null, and do neither to one that may be missing", () => {
    expect(casesOf(field({ kind: "boolean" })).map(({ that }) => that)).toEqual([
      "left out",
      "null",
      "neither true nor false",
    ]);
    expect(casesOf(field({ kind: "boolean" }, { optional: true })).map(({ that }) => that)).toEqual(
      ["neither true nor false"],
    );
  });

  it("are one past each bound of a text, and nothing for a bound it has not", () => {
    expect(brokenFor({ kind: "string", min: { value: 3 }, max: { value: 5 } })).toEqual({
      "not a text": 7,
      "shorter than 3": expect.stringMatching(/^.{2}$/) as string,
      "longer than 5": "xxxxxx",
    });
    expect(brokenFor({ kind: "string" })).toEqual({ "not a text": 7 });
  });

  it("break a format only where the format is a rule", () => {
    expect(brokenFor({ kind: "string", format: "email" })).toHaveProperty("not an email");
    expect(brokenFor({ kind: "string", format: "multiline" })).toEqual({ "not a text": 7 });
  });

  it("sit on a number's bound where the bound itself is out, and one past it where it is in", () => {
    expect(
      brokenFor({
        kind: "number",
        integer: true,
        min: { value: 0, exclusive: true },
        max: { value: 10 },
      }),
    ).toEqual({
      "not a number": "none of these",
      "not a whole number": 1.5,
      "too small": 0,
      "too large": 11,
    });
  });

  it("are one item under a list's least and one over its most", () => {
    const cases = brokenFor({
      kind: "array",
      of: { kind: "string" },
      min: { value: 2 },
      max: { value: 3 },
    });

    expect(cases["fewer than 2"]).toHaveLength(1);
    expect(cases["more than 3"]).toHaveLength(4);
  });

  it("say nothing of a field the server sets, which no body carries", () => {
    const form: FormIR = {
      name: "Order",
      fields: [
        field({ kind: "string" }),
        { ...field({ kind: "string" }), path: ["at"], readOnly: true },
      ],
      diagnostics: [],
    };
    const outcome = resourceFromForm(form, {});

    if (outcome.kind === "failed") throw new Error("the form is not a resource");

    expect(
      refusedOf(outcome.value, { create: { it: "a" }, replace: { it: "b" } }).map(
        (one) => one.field,
      ),
    ).not.toContain("at");
  });

  // An authored validator may turn what it is sent into what it wants, and
  // then what the rules call wrong is let in: not a case, or a project nobody
  // has touched would have a test that fails.
  it("are kept only where the schema's own validator refuses them by that field", () => {
    const asked = (issues: ReturnType<AskValidator>): number =>
      casesOf(field({ kind: "boolean" }), () => issues).length;

    expect(asked([])).toBe(0);
    expect(asked([{ path: ["other"], message: "no" }])).toBe(0);
    expect(asked([{ path: ["it"], message: "no" }])).toBe(3);
  });
});

describe("the body a case stands for", () => {
  it("has the one field changed, or left out, and the rest as it was", () => {
    expect(changedBy({ a: 1, b: 2 }, { field: "a", that: "null", value: null })).toEqual({
      a: null,
      b: 2,
    });
    expect(changedBy({ a: 1, b: 2 }, { field: "a", that: "left out" })).toEqual({ b: 2 });
  });
});
