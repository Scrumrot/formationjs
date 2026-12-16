import type { AskValidator, FieldNode, FieldShape } from "@formationjs/core";

import type { ExampleBodies, JsonValue } from "./example.js";
import type { Resource } from "./resource.js";
import { holdsNull, inputFields, numberRulesBrokenBy, textRulesBrokenBy } from "./resource.js";

/**
 * A case for each rule a resource's own fields state: the example, with one
 * field changed so that one thing is wrong with it.
 *
 * The example shows that what should be let in is. Nothing showed that what
 * should not be is kept out, and a validator that checks nothing passes every
 * test made of good records. So a generated project is asked both.
 *
 * Each case is a change to the body that creates the example, and not a body
 * of its own: what is wrong is then the one thing written down, for a reader
 * and for whoever sends it. The answer has to name the field.
 *
 * Only a record's own fields, and only the rules the IR carries. A case has to
 * be certain, since a wrong one is a failing test in a project nobody has
 * touched. So a value is put to the same functions that choose the example
 * (it has to break the rule it is for), and where the schema is an authored
 * validator, to that: it may coerce a number into a text, and then a number
 * is nothing to refuse.
 */
export type Refused = Readonly<{
  field: string;
  /** The rule that is broken, to finish "refuses a title that is ...". */
  that: string;
  /** What the field is sent instead. Absent, the field is left out. */
  value?: JsonValue;
}>;

type Broken = Omit<Refused, "field">;

type TextShape = Extract<FieldShape, { kind: "string" }>;
type NumberShape = Extract<FieldShape, { kind: "number" }>;

/** Past this a case is more text to keep than the rule is worth. */
const MOST_SENT = 1000;

const NOT_A_VALUE = "none of these";

const breaks = (rules: readonly string[], rule: string): boolean => rules.includes(rule);

const textBroken = (shape: TextShape, held: string): readonly Broken[] => {
  const least = shape.min?.value ?? 0;
  const most = shape.max?.value;
  const pattern = shape.pattern?.value;
  // A value of no format there is, and not one of a pattern's: each is tried.
  const unformatted = shape.format === undefined ? undefined : "not one";
  const candidates: readonly Broken[] = [
    ...(least > 0 && least <= MOST_SENT
      ? [
          {
            that: `shorter than ${least}`,
            value: [...held].slice(0, least - 1).join(""),
          },
        ]
      : []),
    ...(most !== undefined && most < MOST_SENT
      ? [{ that: `longer than ${most}`, value: "x".repeat(most + 1) }]
      : []),
  ];
  const mismatch =
    pattern === undefined
      ? undefined
      : ["?", " ", "0", "a", "~~~"].find((text) =>
          breaks(textRulesBrokenBy(shape, text), `the pattern ${pattern}`),
        );

  return [
    { that: "not a text", value: 7 },
    ...candidates.filter(
      ({ value }) => typeof value === "string" && textRulesBrokenBy(shape, value).length > 0,
    ),
    ...(mismatch === undefined ? [] : [{ that: "not of its pattern", value: mismatch }]),
    // Some formats pick a control and check nothing, and break no rule here.
    ...(unformatted !== undefined &&
    textRulesBrokenBy({ kind: "string", format: shape.format ?? "multiline" }, unformatted).length >
      0
      ? [
          {
            that: `not ${shape.format === "email" || shape.format === "url" ? "an" : "a"} ${shape.format}`,
            value: unformatted,
          },
        ]
      : []),
  ];
};

const numberBroken = (shape: NumberShape): readonly Broken[] => {
  const under =
    shape.min === undefined ? undefined : shape.min.value - (shape.min.exclusive === true ? 0 : 1);
  const over =
    shape.max === undefined ? undefined : shape.max.value + (shape.max.exclusive === true ? 0 : 1);

  return [
    { that: "not a number", value: NOT_A_VALUE },
    ...(shape.integer ? [{ that: "not a whole number", value: 1.5 }] : []),
    ...(under === undefined ? [] : [{ that: "too small", value: under }]),
    ...(over === undefined ? [] : [{ that: "too large", value: over }]),
  ].filter(
    ({ value }) => typeof value !== "number" || numberRulesBrokenBy(shape, value).length > 0,
  );
};

const DAY = 24 * 60 * 60 * 1000;

/** A bound's day, so many days on, as text: or nothing where the bound is no date. */
const daysFrom = (bound: string | undefined, days: number, whole: boolean): readonly string[] => {
  const time = bound === undefined ? Number.NaN : new Date(bound).getTime();

  return Number.isNaN(time)
    ? []
    : [new Date(time + days * DAY).toISOString().slice(0, whole ? 10 : undefined)];
};

// No `default` arm: a new shape has to say what is certainly not one of it.
const brokenOf = (shape: FieldShape, held: JsonValue | undefined): readonly Broken[] => {
  switch (shape.kind) {
    case "string":
      return textBroken(shape, typeof held === "string" ? held : "");
    case "number":
      return numberBroken(shape);
    case "boolean":
      return [{ that: "neither true nor false", value: NOT_A_VALUE }];
    case "enum":
      return shape.options.some((option) => option.value === NOT_A_VALUE)
        ? []
        : [{ that: "none of its options", value: NOT_A_VALUE }];
    case "date": {
      const day = !shape.time && shape.encoding === "iso-string";

      return [
        { that: "not a date", value: NOT_A_VALUE },
        ...daysFrom(shape.min?.value, -2, day).map((value) => ({ that: "too early", value })),
        ...daysFrom(shape.max?.value, 2, day).map((value) => ({ that: "too late", value })),
      ];
    }
    case "array": {
      const items = Array.isArray(held) ? (held as readonly JsonValue[]) : [];
      const [item] = items;
      const least = shape.min?.value ?? 0;
      const most = shape.max?.value;

      return [
        { that: "not a list", value: NOT_A_VALUE },
        ...(least > 0 ? [{ that: `fewer than ${least}`, value: items.slice(0, least - 1) }] : []),
        ...(most !== undefined && most < 100 && item !== undefined
          ? [{ that: `more than ${most}`, value: Array.from({ length: most + 1 }, () => item) }]
          : []),
      ];
    }
    case "object":
      return [{ that: "not an object", value: NOT_A_VALUE }];
    // What is none of several alternatives, or of a type nothing here can
    // read, is not certain from the rules.
    case "union":
    case "file":
    case "unsupported":
      return [];
  }
};

const fieldBroken = (field: FieldNode, held: JsonValue | undefined): readonly Broken[] => {
  // A field with no type takes anything, and being left out may be among it.
  const needed = !field.optional && !holdsNull(field);

  return [
    ...(needed ? [{ that: "left out" }, { that: "null", value: null }] : []),
    ...brokenOf(field.shape, held),
  ];
};

/**
 * The cases for a resource, in the order of its fields. Given the example's
 * bodies, since a case is a change to one: where there is no example there is
 * nothing to change, and the run has said why.
 */
export const refusedOf = (
  resource: Resource,
  bodies: ExampleBodies,
  ask?: AskValidator,
): readonly Refused[] =>
  inputFields(resource).flatMap((node) => {
    const field = node.path[node.path.length - 1] ?? "";
    const cases = fieldBroken(node, bodies.create[field]).map((broken) => ({ field, ...broken }));

    return ask === undefined
      ? cases
      : cases.filter((one) =>
          (ask(changedBy(bodies.create, one)) ?? []).some((issue) => issue.path[0] === field),
        );
  });

/** The body a case stands for. */
export const changedBy = (
  body: Readonly<Record<string, JsonValue>>,
  { field, value }: Refused,
): Readonly<Record<string, JsonValue>> =>
  Object.fromEntries([
    ...Object.entries(body).filter(([name]) => name !== field),
    ...(value === undefined ? [] : [[field, value] as const]),
  ]);
