import type { Bound, EnumOption, FieldNode, FieldShape, StringFormat } from "@formationjs/core";
import { wordsOrListOf } from "@formationjs/core";
import { z } from "zod";

import { isInheritedName } from "./emit-zod-schema.js";
import {
  DATE_MESSAGE,
  DATE_TIME_MESSAGE,
  FORMAT_MESSAGES,
  NUMBER_MESSAGE,
  OPTION_MESSAGE,
  WHOLE_NUMBER_MESSAGE,
  lowerBoundMessage,
  maxItemsMessage,
  maxLengthMessage,
  minItemsMessage,
  minLengthMessage,
  patternMessage,
  stepMessage,
  upperBoundMessage,
} from "./messages.js";

/**
 * FormIR → a Zod (v4) schema, the thing itself and not its source.
 *
 * `emitZodSchema` writes a schema down for a TypeScript project to run. This
 * builds the same schema where formation is running, for a target that has no
 * Zod to run: a Rust service is described by what Zod says of the schema a
 * TypeScript service would have had (`z.toJSONSchema`), and that can only be
 * asked of a schema that exists.
 *
 * It follows `emitZodSchema` construct for construct, messages included, and
 * a test holds the two together by running what the one writes and comparing
 * it with what the other builds. So read either beside the other: a change to
 * one is a change to both.
 *
 * Why not restate what Zod prints, with no Zod here at all? Because it prints
 * more than it seems to. A whole number comes with the bounds of a safe
 * integer, a format with Zod's own pattern for it, a second pattern turns the
 * two into an `allOf`, and a nullable is a list of types for some schemas and
 * an `anyOf` for others. Restated, each of those is a line to get wrong and
 * to chase at every release of Zod. Asked, none of them is.
 */

type Text = z.ZodString | z.ZodEmail | z.ZodURL | z.ZodUUID;

/** A schema taken through each step in turn: a chain, with the steps that do not apply left out. */
const through = <T>(schema: T, steps: readonly (((held: T) => T) | undefined)[]): T =>
  steps.reduce<T>((held, step) => (step === undefined ? held : step(held)), schema);

// Exhaustive on purpose, and the same answers as `FORMAT_VALIDATORS`: a
// format with no validator there is plain text here.
const FORMAT_SCHEMAS: Readonly<Record<StringFormat, ((message: string) => Text) | undefined>> = {
  email: (message) => z.email(message),
  url: (message) => z.url(message),
  uuid: (message) => z.uuid(message),
  password: undefined,
  phone: undefined,
  multiline: undefined,
  color: undefined,
};

const textBase = (shape: Extract<FieldShape, { kind: "string" }>): Text => {
  const made = shape.format === undefined ? undefined : FORMAT_SCHEMAS[shape.format];
  const message = shape.format === undefined ? undefined : FORMAT_MESSAGES[shape.format];

  return made === undefined || message === undefined ? z.string() : made(message);
};

/**
 * A schema's pattern as JavaScript compiles it, or nothing where it does not.
 *
 * The `try` is the whole reason this is a function. A pattern comes from a
 * schema file and need not be one JavaScript takes (`(?i)`, `a++`), and
 * the constructor says so by throwing. The written schema makes the same call
 * and does not load. Here that would end a run that is generating a service
 * in another language, so nothing is said of the pattern, which is all there
 * is to say of one that is not a pattern.
 *
 * A schema file never gets one this far: where it is read, such a pattern is
 * dropped and said to be (`fromJsonSchema`). This is for a field that came
 * some other way, and a Rust reader given one finds it in nothing and so
 * refuses every value, which no description could say either.
 */
const compiled = (pattern: string): RegExp | undefined => {
  try {
    return new RegExp(pattern);
  } catch {
    return undefined;
  }
};

const textSchema = (shape: Extract<FieldShape, { kind: "string" }>): Text => {
  const { min, max, pattern } = shape;
  const matcher = pattern === undefined ? undefined : compiled(pattern.value);

  return through(textBase(shape), [
    min === undefined || min.value <= 0
      ? undefined
      : (held) => held.min(min.value, minLengthMessage(min)),
    max === undefined ? undefined : (held) => held.max(max.value, maxLengthMessage(max)),
    pattern === undefined || matcher === undefined
      ? undefined
      : (held) => held.regex(matcher, patternMessage(pattern)),
  ]);
};

const above = (bound: Bound) => (held: z.ZodNumber) =>
  bound.exclusive === true
    ? held.gt(bound.value, lowerBoundMessage(bound))
    : held.min(bound.value, lowerBoundMessage(bound));

const below = (bound: Bound) => (held: z.ZodNumber) =>
  bound.exclusive === true
    ? held.lt(bound.value, upperBoundMessage(bound))
    : held.max(bound.value, upperBoundMessage(bound));

const numberSchema = (shape: Extract<FieldShape, { kind: "number" }>): z.ZodNumber => {
  const { step } = shape;

  return through(z.number(NUMBER_MESSAGE), [
    shape.integer ? (held) => held.int(WHOLE_NUMBER_MESSAGE) : undefined,
    shape.min === undefined ? undefined : above(shape.min),
    shape.max === undefined ? undefined : below(shape.max),
    step === undefined ? undefined : (held) => held.multipleOf(step, stepMessage(step)),
  ]);
};

const enumSchema = (options: readonly EnumOption[], message: string): z.ZodType => {
  const values = options.map((option) => option.value);
  const texts = values.filter((value) => typeof value === "string");
  const [only] = values;

  // `z.enum` is string-only; `z.literal([...])` (Zod 4) takes mixed values.
  return texts.length === values.length && values.length > 1
    ? z.enum(texts, message)
    : values.length === 1
      ? z.literal(only ?? "", message)
      : z.literal(values, message);
};

const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

const objectSchema = (fields: readonly FieldNode[]): z.ZodObject =>
  z.object(Object.fromEntries(fields.map((field) => [lastSegment(field), fieldSchema(field)])));

// No `default` arm: a new FieldShape must say what it is here too, or fail to compile.
const shapeSchema = (shape: FieldShape): z.ZodType => {
  switch (shape.kind) {
    case "string":
      return textSchema(shape);
    case "number":
      return numberSchema(shape);
    case "boolean":
      return z.boolean();
    case "enum":
      return enumSchema(shape.options, shape.message?.text ?? OPTION_MESSAGE);
    case "date":
      return shape.encoding === "date-object"
        ? z.date(DATE_MESSAGE)
        : shape.time
          ? z.iso.datetime(DATE_TIME_MESSAGE)
          : z.iso.date(DATE_MESSAGE);
    case "array": {
      const { min, max } = shape;

      return through(z.array(shapeSchema(shape.of)), [
        min === undefined || min.value <= 0
          ? undefined
          : (held) => held.min(min.value, minItemsMessage(min)),
        max === undefined ? undefined : (held) => held.max(max.value, maxItemsMessage(max)),
      ]);
    }
    case "object":
      return objectSchema(shape.fields);
    case "union": {
      const variants = shape.variants.map(shapeSchema);
      // What Zod's own types ask of a discriminated union's branches, which
      // the IR cannot promise: an object each, with the discriminator in it.
      // The emitted source makes the same call unchecked, being text.
      const [first, ...rest] = variants.filter((variant) => variant instanceof z.ZodObject);

      return shape.discriminator === undefined ||
        first === undefined ||
        rest.length + 1 !== variants.length
        ? // The message an unpicked select has, where the union is drawn as
          // one: the emitted source says the same.
          wordsOrListOf(shape) === undefined
          ? z.union(variants)
          : z.union(variants, OPTION_MESSAGE)
        : z.discriminatedUnion(shape.discriminator, [first, ...rest], OPTION_MESSAGE);
    }
    // Still part of the data, so it stays in the schema, as anything at all.
    case "file":
    case "unsupported":
      return z.unknown();
  }
};

const fieldSchema = (field: FieldNode): z.ZodType => {
  const name = lastSegment(field);

  return through<z.ZodType>(shapeSchema(field.shape), [
    // In the order the source is written in: nullable, then optional.
    field.nullable ? (held) => held.nullable() : undefined,
    field.optional ? (held) => held.optional() : undefined,
    // And last, as the source wraps it last: a field called what every
    // object already has is told only what was sent (see `sentOnly` beside
    // `emitZodSchema`, which says why and writes the same call).
    isInheritedName(name)
      ? (held) =>
          z.preprocess((value) => (value === Reflect.get({}, name) ? undefined : value), held)
      : undefined,
  ]);
};

/** The schema `emitZodSchema` writes the source of, for the same fields. */
export const zodSchemaOf = (fields: readonly FieldNode[]): z.ZodObject => objectSchema(fields);

/** A schema as JSON Schema says it: an object of keywords. */
export type SaidSchema = Readonly<{
  properties?: Readonly<Record<string, unknown>>;
  required?: readonly string[];
  [keyword: string]: unknown;
}>;

/**
 * A schema as the generated description asks for it: JSON Schema (the draft
 * OpenAPI 3.1 describes a body with), without the line that names the draft,
 * and with a value JSON Schema has no word for described as anything at all.
 * The same call, with the same options, as the `described` a TypeScript
 * resource's description module carries.
 */
const said = (schema: z.ZodType, io: "input" | "output"): SaidSchema => {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: "any" });

  return rest;
};

/**
 * What Zod says of a record and of what a client sends to make one, for
 * fields whose schema is generated.
 *
 * The record is the schema as it answers (`io: "output"`). The input is what
 * the generated model module derives from it, said as it is taken
 * (`io: "input"`): the schema without the fields the server owns
 * (`.omit()`), and with each default the document states applied
 * (`.extend({ f: schema.shape.f.default(v) })`). `server-kit`'s
 * `emit-model.ts` writes those two calls as source, and this makes them, so
 * the two are to be read together as the schema's own two are.
 *
 * `omitted` names the fields the server owns, and `defaults` gives each
 * defaulted field its value, in the order they are to be applied.
 */
export const saidOfFields = (
  fields: readonly FieldNode[],
  input: Readonly<{
    omitted: readonly string[];
    defaults: readonly (readonly [name: string, value: unknown])[];
  }>,
): Readonly<{ record: SaidSchema; input: SaidSchema }> => {
  const schema = zodSchemaOf(fields);
  // `omit` is typed for a schema whose keys are known where it is written,
  // and checks its argument names only those. These keys are known when this
  // runs, so the argument is handed over as what that check cannot fail.
  const mask: Readonly<Record<string, true>> = Object.fromEntries(
    input.omitted.map((name) => [name, true as const]),
  );
  const taken = input.omitted.length === 0 ? schema : schema.omit(mask as never);
  const filled = input.defaults.flatMap(([name, value]) => {
    const held = schema.shape[name];

    return held === undefined ? [] : [[name, held.default(value)] as const];
  });

  return {
    record: said(schema, "output"),
    input: said(filled.length === 0 ? taken : taken.extend(Object.fromEntries(filled)), "input"),
  };
};
