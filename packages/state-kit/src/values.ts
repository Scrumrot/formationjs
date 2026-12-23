import type { FieldNode, ListField, Variant, VariantField } from "@formationjs/core";
import {
  alternativeFieldOf,
  isIdentifier,
  isListField,
  rowField,
  tsString,
  variantFieldOf,
} from "@formationjs/core";

/**
 * A form's *working* values: what their type is, and what a blank form starts
 * as.
 *
 * These are deliberately not the schema's input type. A form begins empty, and
 * "empty" has no honest spelling for a required number or a required choice —
 * so the working type admits `undefined` there, the form starts with it, and
 * validation reports the gap. The alternative (starting a required number at
 * `0`) submits a value the user never entered.
 */

/**
 * Which blank a field that is both optional and nullable holds — the one case
 * where the schema accepts two, so "blank" has no single right answer.
 *
 * It is a parameter rather than a constant because a state library may already
 * answer it. formstand's `useField` says `undefined`; a store this generator
 * writes itself has no opinion and gets `null`, on the reasoning that an API
 * which bothered to declare a field nullable wants to be sent the null. An
 * adapter must use one policy for everything it emits: the blank a form starts
 * with and the blank a cleared control writes have to be the same value, or
 * typing into a field and deleting it again leaves the form reading as edited.
 */
export type BlankPolicy = "prefer-null" | "prefer-undefined";

const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/**
 * A property's name where an object or a type is written. `__proto__` in
 * brackets: written bare it sets an object's prototype and makes no property,
 * and the form's values then lacked one their own type has.
 */
const key = (name: string): string =>
  name === "__proto__" ? `[${tsString(name)}]` : isIdentifier(name) ? name : tsString(name);

/** `null` or `undefined`: what "no value" is for a field, where it is not `""`. */
export const emptyOf = (field: FieldNode, policy: BlankPolicy): null | undefined =>
  field.nullable && !(field.optional && policy === "prefer-undefined") ? null : undefined;

/**
 * What a cleared control writes back, and what a blank field starts as:
 * `null` or `undefined` as the schema allows — except a required string, which
 * stays `""` because that is a value the schema can judge, where `undefined`
 * would trade it for a type error the user cannot act on.
 */
export const blankOf = (field: FieldNode, policy: BlankPolicy): unknown =>
  blankFrom(field, policy, true);

/**
 * `seeds` is whether the defaults the schema states inside a section are in
 * it from the start, and they are not in one that may be left out. Such a
 * section is sent once something in it is filled in (`./sent`), and a country
 * that began as "US" was something: the address nobody typed was an address,
 * and its street was required of everybody. Nor can the form ask instead
 * whether the section is still as it began, since a record's own may say just
 * what the defaults say, and would be dropped from it on the next save.
 */
const blankFrom = (field: FieldNode, policy: BlankPolicy, seeds: boolean): unknown => {
  const seeded = seeds && !field.optional && !field.nullable;

  switch (field.shape.kind) {
    case "string":
      return field.nullable || field.optional ? emptyOf(field, policy) : "";
    case "number":
    case "enum":
    case "date":
    case "file":
    case "union":
    case "unsupported":
      return emptyOf(field, policy);
    case "boolean":
      return false;
    case "array":
      return [];
    case "object":
      return Object.fromEntries(
        field.shape.fields.map((child) => [
          lastSegment(child),
          seeded ? initialOf(child, policy) : blankFrom(child, policy, false),
        ]),
      );
  }
};

/**
 * A schema default seeds the form only when it is a plain value of the field's
 * own kind. Anything else (an object default, a number on a string field) is
 * ignored rather than trusted: a wrong-typed initial value would sit in a
 * control that cannot display it.
 */
const usableDefault = (field: FieldNode): readonly [unknown] | undefined => {
  const value = field.defaultValue;

  switch (field.shape.kind) {
    case "string":
      return typeof value === "string" ? [value] : undefined;
    case "number":
      // A whole number is one a double holds exactly, which is the validator's
      // test for one (Zod's `.int()`) and the one a resource applies to the
      // same default. `1e21` on a whole-number field would seed the form with
      // a value its own validator refuses before anyone has typed anything.
      return typeof value === "number" &&
        Number.isFinite(value) &&
        (!field.shape.integer || Number.isSafeInteger(value))
        ? [value]
        : undefined;
    case "boolean":
      return typeof value === "boolean" ? [value] : undefined;
    case "enum":
      return field.shape.options.some((option) => option.value === value) ? [value] : undefined;
    case "date":
      // A `Date` default has no source literal to print, so only ISO text seeds.
      return field.shape.encoding === "iso-string" && typeof value === "string"
        ? [value]
        : undefined;
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return undefined;
  }
};

export const initialOf = (field: FieldNode, policy: BlankPolicy): unknown => {
  const seeded = usableDefault(field);

  return seeded === undefined ? blankOf(field, policy) : seeded[0];
};

/**
 * What a union becomes when one of its branches is chosen: the branch's tag,
 * and every other field of that branch blank. Fields of the branch that was
 * active before are deliberately not carried over — they are not part of this
 * branch's shape, and a strict schema would reject them.
 */
export const blankVariantOf = (
  union: VariantField,
  variant: Variant,
  policy: BlankPolicy,
): unknown => ({
  [union.discriminator]: variant.tag,
  ...Object.fromEntries(
    variant.fields.map((child) => [lastSegment(child), initialOf(child, policy)]),
  ),
});

/** What `append` adds to a list. */
export const blankRowOf = (list: ListField, policy: BlankPolicy): unknown =>
  initialOf(rowField(list), policy);

const literalType = (value: string | number): string =>
  typeof value === "string" ? tsString(value) : String(value);

/**
 * The blank's own type, as a suffix. Under `prefer-undefined` an optional and
 * nullable field admits both: it starts `undefined`, and `null` is still what
 * an edit form seeded from the server may hand it.
 */
const blankType = (field: FieldNode, policy: BlankPolicy): string =>
  !field.nullable
    ? " | undefined"
    : field.optional && policy === "prefer-undefined"
      ? " | null | undefined"
      : " | null";

/** The working type of one field, with the blank representation `blankOf` uses folded in. */
export const typeOf = (field: FieldNode, policy: BlankPolicy): string => {
  const blank = blankType(field, policy);

  switch (field.shape.kind) {
    case "string":
      return field.nullable || field.optional ? `string${blank}` : "string";
    case "number":
      return `number${blank}`;
    case "enum":
      return `${field.shape.options.map((option) => literalType(option.value)).join(" | ")}${blank}`;
    case "date":
      return `${field.shape.encoding === "date-object" ? "Date" : "string"}${blank}`;
    case "boolean":
      return "boolean";
    case "array": {
      const row = isListField(field) ? typeOf(rowField(field), policy) : "unknown";

      return `readonly (${row})[]`;
    }
    case "object":
      return objectType(field.shape.fields, policy);
    case "union": {
      const union = variantFieldOf(field);
      const alternative = alternativeFieldOf(field);

      // A word or a list is held as whichever it is, with nothing around it.
      if (alternative !== undefined) {
        return `${[
          ...alternative.words.map((word) => literalType(word.value)),
          typeOf(alternative.list, policy),
        ].join(" | ")}${blank}`;
      }

      // A union the generator cannot offer as a choice is typed like any other
      // field it could not model: wide, so nothing pretends to know its shape.
      return union === undefined
        ? "unknown"
        : `${union.variants.map((variant) => variantType(union, variant, policy)).join(" | ")}${blank}`;
    }
    // Left wide on purpose: nothing generated reads these, and a precise type
    // would be a guess about a shape ingest already said it could not model.
    case "file":
    case "unsupported":
      return "unknown";
  }
};

/** One branch as an object type whose tag is its literal, so narrowing on the tag works. */
const variantType = (union: VariantField, variant: Variant, policy: BlankPolicy): string =>
  `Readonly<{\n${key(union.discriminator)}: ${literalType(variant.tag)};\n${variant.fields
    .map((child) => `${key(lastSegment(child))}: ${typeOf(child, policy)};`)
    .join("\n")}\n}>`;

export const objectType = (fields: readonly FieldNode[], policy: BlankPolicy): string =>
  fields.length === 0
    ? "Readonly<Record<string, never>>"
    : `Readonly<{\n${fields.map((field) => `${key(lastSegment(field))}: ${typeOf(field, policy)};`).join("\n")}\n}>`;

/** A runtime value as source text. Only the JSON-ish values `initialOf` can produce. */
export const printValue = (value: unknown): string =>
  value === undefined
    ? "undefined"
    : value === null || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : typeof value === "string"
        ? tsString(value)
        : Array.isArray(value)
          ? `[${value.map(printValue).join(", ")}]`
          : `{ ${Object.entries(value as Readonly<Record<string, unknown>>)
              .map(([name, entry]) => `${key(name)}: ${printValue(entry)}`)
              .join(", ")} }`;

export const initialValuesOf = (fields: readonly FieldNode[], policy: BlankPolicy): string =>
  printValue(
    Object.fromEntries(fields.map((field) => [lastSegment(field), initialOf(field, policy)])),
  );

// ---- From a stored record ----------------------------------------------------

/**
 * A form that edits has to open on a record, and a record is not the form's
 * working values: it may lack what the form holds a blank for, it may carry
 * what the form has no field for, and if it came over the wire its dates are
 * text whatever the schema calls them. What follows writes the type a record
 * may arrive as and the function that turns one into working values.
 *
 * Both are generated as plain source and not as a table walked at run time.
 * The function is the one place a maintainer looks when a field opens blank
 * that should not have, and a literal with one line per field answers that by
 * being read.
 */

/** Name of the helper a form with a `Date`-held date uses to read a stored one. */
export const DATE_FROM = "dateFrom";

const MAYBE = " | null | undefined";

/** A property reached from something that may itself be missing, or from something sure. */
const reach = (from: string, name: string, sure: boolean): string =>
  isIdentifier(name)
    ? `${from}${sure ? "." : "?."}${name}`
    : `${from}${sure ? "" : "?."}[${tsString(name)}]`;

/**
 * What one field may arrive as. Looser than the schema on purpose: `null` and
 * a missing key are both taken for "no value", because which of the two a
 * stored record uses is the storage's habit and not something a form should
 * fail to open over.
 */
export const storedTypeOf = (field: FieldNode): string => {
  switch (field.shape.kind) {
    case "string":
      return `string${MAYBE}`;
    case "number":
      return `number${MAYBE}`;
    case "boolean":
      return `boolean${MAYBE}`;
    case "enum":
      return `${field.shape.options.map((option) => literalType(option.value)).join(" | ")}${MAYBE}`;
    case "date":
      // JSON has no date. One the form holds as a `Date` is text by the time a
      // page has fetched it, so both are taken.
      return `${field.shape.encoding === "date-object" ? "Date | string" : "string"}${MAYBE}`;
    case "array":
      return `readonly (${isListField(field) ? storedTypeOf(rowField(field)) : "unknown"})[]${MAYBE}`;
    case "object":
      return `${storedObjectType(field.shape.fields)}${MAYBE}`;
    case "union": {
      const union = variantFieldOf(field);
      const alternative = alternativeFieldOf(field);

      // The list's own stored type ends in "or nothing", which is the union's too.
      if (alternative !== undefined) {
        return [
          ...alternative.words.map((word) => literalType(word.value)),
          storedTypeOf(alternative.list),
        ].join(" | ");
      }

      return union === undefined
        ? "unknown"
        : `${union.variants
            .map(
              (variant) =>
                `Readonly<{\n${key(union.discriminator)}: ${literalType(variant.tag)};\n${variant.fields
                  .map((child) => `${key(lastSegment(child))}?: ${storedTypeOf(child)};`)
                  .join("\n")}\n}>`,
            )
            .join(" | ")}${MAYBE}`;
    }
    case "file":
    case "unsupported":
      return "unknown";
  }
};

/** Every key optional: a record that lacks one opens with that field blank. */
export const storedObjectType = (fields: readonly FieldNode[]): string =>
  fields.length === 0
    ? "Readonly<Record<string, unknown>>"
    : `Readonly<{\n${fields.map((field) => `${key(lastSegment(field))}?: ${storedTypeOf(field)};`).join("\n")}\n}>`;

/** Whether reading these fields needs `dateFrom`: any date the form holds as a `Date`. */
export const readsDates = (fields: readonly FieldNode[]): boolean =>
  fields.some((field) => {
    switch (field.shape.kind) {
      case "date":
        return field.shape.encoding === "date-object";
      case "object":
        return readsDates(field.shape.fields);
      case "array":
        return isListField(field) && readsDates([rowField(field)]);
      case "union": {
        const alternative = alternativeFieldOf(field);

        return (
          (variantFieldOf(field)?.variants ?? []).some((variant) => readsDates(variant.fields)) ||
          (alternative !== undefined && readsDates([alternative.list]))
        );
      }
      // The rest hold no date. Listed, so that a new shape has to say.
      case "string":
      case "number":
      case "boolean":
      case "enum":
      case "file":
      case "unsupported":
        return false;
    }
  });

/**
 * One field's working value, read from `access`.
 *
 * What is missing becomes the field's blank and never the schema's default. A
 * default is for a value nobody has chosen yet. On a record it would be a
 * choice the form made for its owner, and saving would write it.
 *
 * `depth` only names things: each list's row and each union gets a variable,
 * and one inside another must not take the outer one's name.
 */
const fromStored = (
  field: FieldNode,
  access: string,
  policy: BlankPolicy,
  depth: number,
): string => {
  const blank = printValue(blankOf(field, policy));

  switch (field.shape.kind) {
    case "string":
    case "number":
    case "boolean":
    case "enum":
      return `${access} ?? ${blank}`;
    case "date":
      return field.shape.encoding === "date-object"
        ? // `dateFrom` answers `undefined` for no date and for text that is not one.
          blank === "undefined"
          ? `${DATE_FROM}(${access})`
          : `${DATE_FROM}(${access}) ?? ${blank}`
        : `${access} ?? ${blank}`;
    case "array": {
      if (!isListField(field)) return `${access} ?? []`;

      const row = depth === 0 ? "row" : `row${depth + 1}`;

      return `(${access} ?? []).map((${row}) => (${fromStored(rowField(field), row, policy, depth + 1)}))`;
    }
    case "object":
      return objectFrom(field.shape.fields, access, false, policy, depth);
    case "union": {
      const union = variantFieldOf(field);
      const alternative = alternativeFieldOf(field);
      const held = depth === 0 ? "union" : `union${depth + 1}`;

      if (alternative !== undefined) {
        const word = alternative.words
          .map((option) => `${held} === ${literalType(option.value)}`)
          .join(" || ");

        // The words are asked after first, by name, which is what leaves the
        // compiler knowing the rest is the list. `Array.isArray` is asked all
        // the same: a record may hold a word the schema no longer lists, and
        // that one opens blank, as a tag nobody recognises does, and does not
        // stop the form opening by being read as rows.
        // Its rows are read as any list's are. Written here and not by the
        // list's own case, which first asks whether there is a list at all:
        // that has just been asked.
        const row = `row${depth + 2}`;
        const rows = `${held}.map((${row}) => (${fromStored(rowField(alternative.list), row, policy, depth + 2)}))`;

        return `((${held}) => ${held} === undefined || ${held} === null ? ${blank} : ${word} ? ${held} : Array.isArray(${held}) ? ${rows} : ${blank})(${access})`;
      }

      // A union the form cannot offer as a choice is held as it came.
      if (union === undefined) return access;

      const branches = union.variants.map(
        (variant) =>
          `${reach(held, union.discriminator, true)} === ${literalType(variant.tag)} ? { ${key(union.discriminator)}: ${literalType(variant.tag)} as const, ${variant.fields
            .map(
              (child) =>
                `${key(lastSegment(child))}: ${fromStored(child, reach(held, lastSegment(child), true), policy, depth + 1)}`,
            )
            .join(", ")} }`,
      );

      // Called where it is written, so that `${held}` is one name the compiler
      // can narrow by its tag. A tag the schema does not list opens blank: the
      // form has no branch to show it in.
      return `((${held}) => ${held} === undefined || ${held} === null ? ${blank} : ${[...branches, blank].join(" : ")})(${access})`;
    }
    case "file":
    case "unsupported":
      return access;
  }
};

const objectFrom = (
  fields: readonly FieldNode[],
  from: string,
  sure: boolean,
  policy: BlankPolicy,
  depth: number,
): string =>
  `{ ${fields
    .map(
      (field) =>
        `${key(lastSegment(field))}: ${fromStored(field, reach(from, lastSegment(field), sure), policy, depth)}`,
    )
    .join(", ")} }`;

/**
 * One given field's value, read from `access`: what the record holds, as it
 * holds it.
 *
 * Not `fromStored`, which fills what is missing with the blank a control
 * needs. A given field has no control, so nobody sees that blank or chose it,
 * and it would be sent: editing one field wrote `false` and `[]` into others
 * the record never had. Here what is missing is `undefined` at every depth,
 * which is no key by the time it is sent, and where the schema requires it
 * validation says so.
 *
 * Two things are changed. A `null` the schema does not take is a storage's
 * way to say "missing", and is read as that. A date the schema holds as a
 * `Date` is made one, since a record off the wire has it as text.
 *
 * Fields are still named one by one, and a group is not handed on whole: a
 * record's may hold what the server writes and no client may send.
 *
 * `access` is always something sure: a group, a row and a union's value are
 * each asked for before anything in them is read.
 */
const passedOn = (field: FieldNode, access: string, depth: number): string => {
  const asHeld = field.nullable ? access : `${access} ?? undefined`;
  /** What is made of the value where there is one, and the empty it is where there is none. */
  const whereThere = (made: string): string =>
    field.nullable ? `${access} && ${made}` : `${access} ? ${made} : undefined`;

  switch (field.shape.kind) {
    case "string":
    case "number":
    case "boolean":
    case "enum":
      return asHeld;
    case "date":
      return field.shape.encoding !== "date-object"
        ? asHeld
        : field.nullable
          ? `${access} === null ? null : ${DATE_FROM}(${access})`
          : `${DATE_FROM}(${access})`;
    case "array": {
      const row = depth === 0 ? "row" : `row${depth + 1}`;

      return isListField(field)
        ? whereThere(`${access}.map((${row}) => (${passedOn(rowField(field), row, depth + 1)}))`)
        : asHeld;
    }
    case "object":
      return whereThere(passedObject(field.shape.fields, access, depth));
    case "union": {
      const union = variantFieldOf(field);
      const alternative = alternativeFieldOf(field);
      const held = depth === 0 ? "union" : `union${depth + 1}`;
      const none = field.nullable ? held : `${held} ?? undefined`;

      // A word goes on as it is, one the schema no longer lists too, for
      // validation to name. Only the list is an object.
      if (alternative !== undefined) {
        const row = `row${depth + 2}`;

        return `((${held}) => typeof ${held} === "object" && ${held} !== null ? ${held}.map((${row}) => (${passedOn(rowField(alternative.list), row, depth + 2)})) : ${none})(${access})`;
      }

      if (union === undefined) return access;

      const branches = union.variants.map(
        (variant) =>
          `${reach(held, union.discriminator, true)} === ${literalType(variant.tag)} ? { ${key(union.discriminator)}: ${literalType(variant.tag)} as const, ${variant.fields
            .map(
              (child) =>
                `${key(lastSegment(child))}: ${passedOn(child, reach(held, lastSegment(child), true), depth + 1)}`,
            )
            .join(", ")} }`,
      );

      // A branch the schema does not list goes on as it came, and validation
      // says so. Left blank, an optional union would be taken off the record.
      return `((${held}) => ${held} === undefined || ${held} === null ? ${none} : ${[...branches, held].join(" : ")})(${access})`;
    }
    case "file":
    case "unsupported":
      return access;
  }
};

const passedObject = (fields: readonly FieldNode[], from: string, depth: number): string =>
  `{ ${fields
    .map(
      (field) =>
        `${key(lastSegment(field))}: ${passedOn(field, reach(from, lastSegment(field), true), depth)}`,
    )
    .join(", ")} }`;

/** The body of the function that reads the given fields off a stored record, bound to `from`. */
export const givenFromOf = (fields: readonly FieldNode[], from: string): string =>
  passedObject(fields, from, 0);

/** The body of the function that turns a stored record, bound to `from`, into working values. */
export const valuesFromOf = (
  fields: readonly FieldNode[],
  from: string,
  policy: BlankPolicy,
): string => objectFrom(fields, from, true, policy, 0);
