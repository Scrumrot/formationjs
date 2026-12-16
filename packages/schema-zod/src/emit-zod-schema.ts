import type {
  Bound,
  EnumOption,
  FieldNode,
  FieldShape,
  FormIR,
  StringFormat,
} from "@formationjs/core";
import {
  blockCommentText,
  commentText,
  INHERITED_NAMES,
  isIdentifier,
  patternFlags,
  tsString,
  wordsOrListOf,
} from "@formationjs/core";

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
 * FormIR → the source of a Zod (v4) schema.
 *
 * Needed whenever the input carried no runtime validator of its own: a JSON
 * Schema or an OpenAPI document describes the data but cannot check it, and
 * the generated store validates through Zod. A Zod *input* never comes through
 * here — its own schema is imported as-is, refinements and messages intact.
 *
 * Messages: the IR carries the author's wording when there was one, and
 * every other check gets a short synthesized one. The wording is in
 * `./messages`, which says why it is kept apart.
 */

/**
 * Text as a string literal. Core's `tsString`, so that an authored message
 * or a pattern that holds a character nobody can see is written with that
 * character as its escape: the validator still says and matches exactly what
 * the schema gave, and the file shows what that is.
 */
const quote = (value: string): string => tsString(value);

const literal = (value: string | number): string =>
  typeof value === "string" ? quote(value) : String(value);

/**
 * A field's name as the key of an object literal.
 *
 * `__proto__` is the one name a literal does not take as a property, quoted
 * or not: it sets the object's prototype, and the shape handed to `z.object`
 * would have no such key and so no rule for it. Computed, it is a key like
 * any other. A schema file with a property of that name is refused where it
 * is read; this is for a field that got here some other way.
 */
const key = (name: string): string =>
  name === "__proto__" ? `[${quote(name)}]` : isIdentifier(name) ? name : quote(name);

const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

const lowerBound = (bound: Bound): string =>
  bound.exclusive === true
    ? `.gt(${bound.value}, ${quote(lowerBoundMessage(bound))})`
    : `.min(${bound.value}, ${quote(lowerBoundMessage(bound))})`;

const upperBound = (bound: Bound): string =>
  bound.exclusive === true
    ? `.lt(${bound.value}, ${quote(upperBoundMessage(bound))})`
    : `.max(${bound.value}, ${quote(upperBoundMessage(bound))})`;

// Exhaustive on purpose: a new StringFormat has to say here which of Zod's
// validators checks it. `undefined` means the format changes the control, not
// what counts as valid text, and it agrees with `FORMAT_MESSAGES` on which
// those are: a test holds the two lists to each other.
export const FORMAT_VALIDATORS: Readonly<Record<StringFormat, string | undefined>> = {
  email: "z.email",
  url: "z.url",
  uuid: "z.uuid",
  password: undefined,
  phone: undefined,
  multiline: undefined,
  color: undefined,
};

const stringBase = (shape: Extract<FieldShape, { kind: "string" }>): string => {
  const validator = shape.format === undefined ? undefined : FORMAT_VALIDATORS[shape.format];
  const message = shape.format === undefined ? undefined : FORMAT_MESSAGES[shape.format];

  return validator === undefined || message === undefined
    ? "z.string()"
    : `${validator}(${quote(message)})`;
};

const stringSchema = (shape: Extract<FieldShape, { kind: "string" }>): string => {
  const min = shape.min;
  const max = shape.max;
  const pattern = shape.pattern;

  return [
    stringBase(shape),
    min === undefined || min.value <= 0
      ? ""
      : `.min(${min.value}, ${quote(minLengthMessage(min))})`,
    max === undefined ? "" : `.max(${max.value}, ${quote(maxLengthMessage(max))})`,
    // `new RegExp(source)` rather than a `/literal/`: a JSON Schema pattern may
    // hold an unescaped `/`, which a literal would end early.
    pattern === undefined
      ? ""
      : `.regex(new RegExp(${quote(pattern.value)}${patternFlags(pattern.value) === "" ? "" : `, ${quote(patternFlags(pattern.value))}`}), ${quote(patternMessage(pattern))})`,
  ].join("");
};

const numberSchema = (shape: Extract<FieldShape, { kind: "number" }>): string =>
  [
    // The message on the base type is what a blank required number reports:
    // the store holds `undefined` there, which fails the type check itself.
    `z.number(${quote(NUMBER_MESSAGE)})`,
    shape.integer ? `.int(${quote(WHOLE_NUMBER_MESSAGE)})` : "",
    shape.min === undefined ? "" : lowerBound(shape.min),
    shape.max === undefined ? "" : upperBound(shape.max),
    shape.step === undefined ? "" : `.multipleOf(${shape.step}, ${quote(stepMessage(shape.step))})`,
  ].join("");

const enumSchema = (options: readonly EnumOption[], message: string): string => {
  const values = options.map((option) => option.value);

  // `z.enum` is string-only; `z.literal([...])` (Zod 4) takes mixed values.
  return values.every((value) => typeof value === "string") && values.length > 1
    ? `z.enum([${values.map(literal).join(", ")}], ${quote(message)})`
    : `z.literal(${values.length === 1 ? literal(values[0] ?? "") : `[${values.map(literal).join(", ")}]`}, ${quote(message)})`;
};

const objectSchema = (fields: readonly FieldNode[]): string =>
  `z.object({\n${fields.map((field) => `${key(lastSegment(field))}: ${fieldSchema(field)},`).join("\n")}\n})`;

// No `default` arm: a new FieldShape must say how it validates, or fail to compile.
const shapeSchema = (shape: FieldShape): string => {
  switch (shape.kind) {
    case "string":
      return stringSchema(shape);
    case "number":
      return numberSchema(shape);
    case "boolean":
      return "z.boolean()";
    case "enum":
      return enumSchema(shape.options, shape.message?.text ?? OPTION_MESSAGE);
    case "date":
      return shape.encoding === "date-object"
        ? `z.date(${quote(DATE_MESSAGE)})`
        : shape.time
          ? `z.iso.datetime(${quote(DATE_TIME_MESSAGE)})`
          : `z.iso.date(${quote(DATE_MESSAGE)})`;
    case "array":
      return [
        `z.array(${shapeSchema(shape.of)})`,
        shape.min === undefined || shape.min.value <= 0
          ? ""
          : `.min(${shape.min.value}, ${quote(minItemsMessage(shape.min))})`,
        shape.max === undefined
          ? ""
          : `.max(${shape.max.value}, ${quote(maxItemsMessage(shape.max))})`,
      ].join("");
    case "object":
      return objectSchema(shape.fields);
    case "union": {
      const variants = shape.variants.map(shapeSchema).join(",\n");

      return shape.discriminator === undefined
        ? // Some words or a list is drawn as a select, and with nothing picked
          // it is told what an unpicked select is. Once a branch is picked,
          // what Zod reports is that branch's own (a list with no row, a row
          // with nothing in it), since it is the one branch the value could be.
          wordsOrListOf(shape) === undefined
          ? `z.union([\n${variants}\n])`
          : `z.union([\n${variants}\n], ${quote(OPTION_MESSAGE)})`
        : // The message is what a union with no branch chosen reports, so it
          // reads like the unpicked select it is shown under.
          `z.discriminatedUnion(${quote(shape.discriminator)}, [\n${variants}\n], ${quote(OPTION_MESSAGE)})`;
    }
    // The value is still part of the data, so it stays in the schema — as
    // "anything", with the reason beside it — rather than being stripped on parse.
    case "file":
      return "z.unknown() /* TODO(formation): file upload — tighten once the control is bound */";
    case "unsupported":
      // The reason quotes the schema (a `type` nobody knows, a `$ref` that
      // leads nowhere), so it is written as a schema's text is written into
      // any comment: what cannot be seen in it as its number. How long it
      // can be is decided where it is made (`cited` in the ingester's
      // `from-json-schema.ts`), so this line is as bounded as the message.
      return `z.unknown() /* TODO(formation): ${commentText(shape.reason).replace(/\*\//g, "* /")} */`;
  }
};

/**
 * Whether a field is called what every object already has (`constructor`,
 * `toString`, `valueOf`), so that reading it off a body that did not send it
 * finds the inherited function and not nothing.
 *
 * `__proto__` is one of those names and is left out: Zod neither reads a key
 * of that name off its input nor writes one to its output, sent or not, so
 * there is nothing of it to keep out. A test parses with it to hold Zod to
 * that.
 */
export const isInheritedName = (name: string): boolean =>
  name !== "__proto__" && INHERITED_NAMES.includes(name);

/**
 * A field's schema, for a field of an inherited name, told only what was
 * sent.
 *
 * Zod reads a key as `input[key]`, and for these names that is never
 * `undefined`: a body with no `constructor` in it still answers with the
 * function every object has. Left alone, that function is parsed as the
 * field's value: a field held as anything at all takes it and hands it on as
 * data, in a record whose body never mentioned the field. So the value is
 * looked at first, and where it is the very thing a new object has under that
 * name, the field is read as not sent.
 *
 * Compared by identity with what an empty object answers, and not by being a
 * function: that is exactly the inherited value and nothing else, and a body
 * read from JSON cannot hold it. What a client does send under the name
 * reaches the field's own schema as it is.
 */
const sentOnly = (name: string, schema: string): string =>
  `z.preprocess((value) => (value === Reflect.get({}, ${quote(name)}) ? undefined : value), ${schema})`;

const fieldSchema = (field: FieldNode): string => {
  const name = lastSegment(field);
  const schema = [
    shapeSchema(field.shape),
    // `.nullable()` before `.optional()`: Zod reads the chain inside-out, and
    // this order yields `T | null | undefined` either way but keeps the output
    // stable for snapshotting.
    field.nullable ? ".nullable()" : "",
    field.optional ? ".optional()" : "",
  ].join("");

  return isInheritedName(name) ? sentOnly(name, schema) : schema;
};

/** The schema module's source. Unformatted; the CLI runs Prettier over it. */
export const emitZodSchema = (form: FormIR, exportName: string): string =>
  [
    `import { z } from "zod";`,
    "",
    ...(form.description === undefined
      ? []
      : [`/** ${blockCommentText(form.description).replace(/\*\//g, "* /")} */`]),
    `export const ${exportName} = ${objectSchema(form.fields)};`,
    "",
  ].join("\n");
