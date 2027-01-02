import type { AskValidator, Diagnostic, FieldNode, FieldShape } from "@formationjs/core";
import { flattenFields, isCalendarDay, keptAs } from "@formationjs/core";

import { samplesOf } from "./pattern-sample.js";
import type { ReferenceTarget, Resource } from "./resource.js";
import {
  fieldName,
  inputFields,
  numberRulesBrokenBy,
  supports,
  textRulesBrokenBy,
  uniqueFields,
  unstorable,
} from "./resource.js";

/**
 * An example of a resource: two request bodies its own validator accepts.
 *
 * Generated code is only known to work once something has been written
 * through it, and nothing can be written without a record the validator lets
 * in. A person writes that record by reading the schema. So can this: every
 * rule the IR carries (a length, a bound, a set of options, a pattern) is one
 * a value can be chosen to meet. A project's own tests then create, read,
 * replace and delete a record of every resource, on every kind of storage,
 * from the day the resource is added.
 *
 * Two bodies, because a replace that sends back what is already stored proves
 * nothing: `replace` differs from `create` wherever the schema allows two
 * values. One field apart: the one that is a record's state, which both bodies
 * hold the starting word of (`startingOut`).
 *
 * Three sources, most trusted first:
 *
 *   1. an example the schema gives of itself as a whole (`FormIR.examples`)
 *   2. an example it gives of one field (`FieldNode.examples`)
 *   3. a value chosen from the field's rules
 *
 * The first two are the author's, and are the remedy for everything the third
 * cannot see: a refinement, a format the IR has no name for, a field with no
 * type. They are used only where they fit the rules the IR does carry, and a
 * run says when one was passed over.
 *
 * And it is allowed to fail. A required field with no type, a `Date` no JSON
 * body can carry, a pattern this cannot write text for: then there is no
 * example, the run says which field stopped it and how to supply one, and
 * nothing is generated on a guess. A wrong example is a failing test in a
 * project nobody has touched yet, which is worse than no test.
 *
 * What the rules cannot rule out is a rule the IR never saw: a refinement can
 * refuse a value that every stated rule allows. So where the schema is an
 * authored validator, the validator is asked (`AskValidator`), and an example
 * it refuses is not generated either. The run says what it had against it,
 * and the cure is the same: the author's example, in the schema.
 */

export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | Readonly<{ [key: string]: JsonValue }>;

export type ExampleBodies = Readonly<{
  /** What a create is sent. */
  create: Readonly<Record<string, JsonValue>>;
  /** What a replace of that record is sent. A key the client mints is the same in both. */
  replace: Readonly<Record<string, JsonValue>>;
  /**
   * More values of each field a unique constraint is on, by the field: no two
   * alike, and none of them in `create` or `replace`. A second record made from
   * `create` takes one, or it is refused as the first one over again. Only for a
   * resource with a unique constraint. A field is left out where there is none to
   * give: a closed set the two bodies used up, or one that holds another
   * record's key, whose values are records to make.
   */
  spare?: Readonly<Record<string, readonly JsonValue[]>>;
}>;

/**
 * A field of an example that holds the key of another resource's record. The
 * value written there is a key of the right kind and of no record: before the
 * example is sent, a record of that resource has to be made, and its key put
 * in the field.
 */
export type ExampleNeed = Readonly<{ field: string; to: ReferenceTarget }>;

export type Exampled =
  | Readonly<{
      kind: "made";
      bodies: ExampleBodies;
      /** Empty for an example that can be sent as it stands, which is most. */
      needs: readonly ExampleNeed[];
      diagnostics: readonly Diagnostic[];
    }>
  | Readonly<{ kind: "none"; diagnostics: readonly Diagnostic[] }>;

/** Which of the two bodies a value is for. */
type Variant = 0 | 1;

type Made =
  | Readonly<{ kind: "value"; value: JsonValue }>
  /**
   * `because` finishes the sentence "No example could be made: ...". `path` is
   * the field that stopped it, where it was one field of the schema.
   */
  | Readonly<{ kind: "none"; because: string; path?: readonly string[] }>;

const value = (made: JsonValue): Made => ({ kind: "value", value: made });
const none = (because: string, path?: readonly string[]): Made => ({
  kind: "none",
  because,
  ...(path === undefined ? {} : { path }),
});

const quoted = (path: readonly string[]): string => `"${path.join(".")}"`;

type TextShape = Extract<FieldShape, { kind: "string" }>;
type NumberShape = Extract<FieldShape, { kind: "number" }>;
type DateShape = Extract<FieldShape, { kind: "date" }>;

// ---- Where a value is going ---------------------------------------------------

/**
 * The field a value is chosen for: its path, and where it stands among the
 * fields beside it.
 *
 * Its own name and its place are what keep two fields of one kind from being
 * given one value. The name and not the label: two fields can share a label
 * (`displayName` and `display_name` are both "Display Name"), and no two
 * fields of one object share a name. That matters more than it looks. An example is there to show that
 * what was sent is what was stored, and the mistake most worth showing is a
 * value stored under the wrong field: two parameters in the wrong order, a
 * column read back under its neighbour's name. If `title` and `notes` both
 * held "first", that record would come back exactly as it was sent.
 */
type Place = Readonly<{ path: readonly string[]; ordinal: number }>;

const nameAt = (place: Place): string => place.path[place.path.length - 1] ?? "";

/** A field's own name as letters and digits a URL or an address takes anywhere. */
const tagOf = (place: Place): string => {
  const plain = nameAt(place)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

  return plain === "" ? `field${place.ordinal + 1}` : plain;
};

// ---- Text ---------------------------------------------------------------------

const WORDS = ["first", "second"] as const;

/**
 * The longest text, and the longest list, an example is written out to meet
 * a minimum. A schema is somebody's document, and `minLength: 5000000000`
 * is a number like any other in one: the text was built all the same, and
 * the run ended when Node ran out of memory, and for a list of that many
 * items with a `RangeError`. Past these an example is not made, which is
 * said like any other field no example can be made for: a megabyte of the
 * word "first" in a test file shows nobody anything.
 */
const MOST_CHARACTERS = 10_000;
const MOST_ITEMS = 1_000;

/** A phrase made as long as a minimum asks and no longer than a maximum allows. */
const fitted = (phrase: string, shape: TextShape): string => {
  const least = shape.min?.value ?? 0;
  const repeated =
    phrase.length >= least
      ? phrase
      : Array.from({ length: Math.ceil((least + 1) / (phrase.length + 1)) }, () => phrase).join(
          " ",
        );

  return shape.max === undefined ? repeated : repeated.slice(0, Math.max(shape.max.value, 0));
};

const padded = (count: number, width: number): string => String(count).padStart(width, "0");

// Exhaustive on purpose: a new format has to say here what a value of it
// looks like, or fail to compile. `undefined` is "no look of its own": the
// format picks a control and checks nothing, so a phrase is one.
const FORMATTED: Readonly<
  Record<NonNullable<TextShape["format"]>, ((variant: Variant, place: Place) => string) | undefined>
> = {
  // Version 4, lower case, as a server would mint one; the last group counts
  // the fields, so that two uuids in one record are two.
  uuid: (variant, place) => {
    const digit = String(variant + 1);

    return `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${padded(place.ordinal + 1, 12)}`;
  },
  // example.com is reserved for exactly this (RFC 2606): it is nobody's address.
  email: (variant, place) => `${WORDS[variant]}.${tagOf(place)}@example.com`,
  url: (variant, place) => `https://example.com/${WORDS[variant]}/${tagOf(place)}`,
  // 555-0100 to 555-0199 is the range set aside for numbers that reach no one.
  phone: (variant, place) => `+120255501${padded((place.ordinal * 2 + variant) % 100, 2)}`,
  color: (variant) => (variant === 0 ? "#336699" : "#996633"),
  password: undefined,
  multiline: undefined,
};

const textCandidates = (shape: TextShape, variant: Variant, place: Place): readonly string[] => {
  const formatted = shape.format === undefined ? undefined : FORMATTED[shape.format];
  const word = WORDS[variant];

  return [
    ...(formatted === undefined
      ? // "first title", then "first": the second is what a pattern like
        // `^[a-z]+$` is met by, and both read better than anything written
        // from a pattern.
        [fitted(`${word} ${nameAt(place)}`, shape), fitted(word, shape)]
      : [formatted(variant, place)]),
    ...(shape.pattern === undefined ? [] : samplesOf(shape.pattern.value, variant + place.ordinal)),
  ];
};

const textOf = (shape: TextShape, variant: Variant, place: Place): Made => {
  if ((shape.min?.value ?? 0) > MOST_CHARACTERS) {
    return none(
      `${quoted(place.path)} has to be at least ${shape.min?.value} characters long, and an example is written out no longer than ${MOST_CHARACTERS}`,
      place.path,
    );
  }

  // Tested and not assumed: against the real pattern, and the real lengths.
  const found = textCandidates(shape, variant, place).find(
    (candidate) => textRulesBrokenBy(shape, candidate).length === 0,
  );

  return found !== undefined
    ? value(found)
    : none(
        shape.pattern === undefined
          ? `no text meets the rules of ${quoted(place.path)}`
          : `no text could be written that matches the pattern ${shape.pattern.value} of ${quoted(place.path)}`,
        place.path,
      );
};

// ---- Numbers ------------------------------------------------------------------

const decimalsOf = (step: number): number => {
  // A small step is written `1e-7`, where the exponent moves the point. And no
  // more than `toFixed` takes.
  const [digits = "", exponent = "0"] = String(step).split("e");

  return Math.min(100, Math.max(0, (digits.split(".")[1] ?? "").length - Number(exponent)));
};

/**
 * Whether a number is a multiple of a step, as the validator generated from
 * the same schema finds out: both written to as many decimal places as the
 * longer of them has, and the one divided by the other as whole numbers.
 *
 * It was "as near as floating point can say", to within a billionth of a
 * step, which the validator does not allow: `1.0000000005` stated as an
 * example of a whole number was written into a test that the routes then
 * refused.
 */
const onStep = (candidate: number, step: number): boolean => {
  const places = Math.max(decimalsOf(candidate), decimalsOf(step));
  const whole = (part: number): number => Number(part.toFixed(places).replace(".", ""));

  return whole(step) !== 0 && whole(candidate) % whole(step) === 0;
};

/** How many numbers are tried from each end: enough that a dozen fields each get their own. */
const SPREAD = Array.from({ length: 12 }, (_, offset) => offset);

/**
 * Numbers worth trying, plainest first: small ones, then the ones beside each
 * bound. Each is tested against the field's rules afterwards, so this only
 * has to contain numbers that pass, not avoid the ones that do not.
 */
const numberCandidates = (shape: NumberShape): readonly number[] => {
  const low = shape.min?.value;
  const high = shape.max?.value;
  const step = shape.step;

  if (step !== undefined && step > 0) {
    const from = low === undefined ? 1 : Math.ceil(low / step);
    const to = high === undefined ? from + SPREAD.length : Math.floor(high / step);

    return [
      ...SPREAD.map((offset) => offset + 1),
      0,
      ...SPREAD.map((offset) => from + offset),
      ...SPREAD.map((offset) => to - offset),
    ].map((times) => Number((times * step).toFixed(decimalsOf(step))));
  }

  return [
    ...SPREAD.map((offset) => offset + 1),
    0,
    ...(low === undefined ? [] : SPREAD.map((offset) => low + offset)),
    ...(high === undefined ? [] : SPREAD.map((offset) => high - offset)),
    // Between two bounds that leave no whole number between them.
    ...(low === undefined || high === undefined
      ? []
      : SPREAD.slice(1, 8).map((eighths) => low + ((high - low) * eighths) / 8)),
  ];
};

const numberOf = (shape: NumberShape, variant: Variant, place: Place): Made => {
  const allowed = [...new Set(numberCandidates(shape))].filter(
    (candidate) =>
      Number.isSafeInteger(Math.trunc(candidate)) &&
      numberRulesBrokenBy(shape, candidate).length === 0 &&
      (shape.step === undefined || shape.step <= 0 || onStep(candidate, shape.step)),
  );
  // Each field starts where it stands among its neighbours, and the second
  // body takes the number half the list further on: two fields of one body
  // differ, and so do the two bodies of one field, wherever there are numbers
  // enough for both.
  const at = (place.ordinal + variant * Math.ceil(allowed.length / 2)) % allowed.length;
  const chosen = allowed[at];

  return chosen === undefined
    ? none(`no number meets the rules of ${quoted(place.path)}`, place.path)
    : value(chosen);
};

// ---- Dates --------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;

const INSTANTS = [Date.UTC(2030, 0, 15, 9, 30), Date.UTC(2031, 5, 20, 14, 45)] as const;

const timeOf = (text: string | undefined): number | undefined => {
  const time = text === undefined ? Number.NaN : new Date(text).getTime();

  return Number.isNaN(time) ? undefined : time;
};

/**
 * Whether a value of the shape is a moment and not a day. A `Date` object is
 * one whatever control a form would draw for it: it is stored as an instant,
 * and an example that sent it a bare day would never show that the time of
 * day survives.
 */
const isMoment = (shape: DateShape): boolean => shape.time || shape.encoding === "date-object";

/**
 * A date as storage reads it back: in UTC, to the millisecond, or the day
 * alone. An example is compared with what a server answers, and a server
 * answers a date-time in this one spelling however it was sent.
 */
const spelled = (time: number, shape: DateShape): string =>
  isMoment(shape) ? new Date(time).toISOString() : new Date(time).toISOString().slice(0, 10);

const dateOf = (shape: DateShape, variant: Variant, place: Place): Made => {
  if (shape.encoding === "date-object" && shape.coerce !== true) {
    return none(
      `${quoted(place.path)} is a Date object (z.date()), which no JSON body can carry; z.coerce.date() accepts the text one does carry`,
      place.path,
    );
  }

  const earliest = timeOf(shape.min?.value);
  const latest = timeOf(shape.max?.value);
  // A day further on for each field, so that two dates in one record are two.
  // Beside a bound, the second body stands a month further in than the first.
  const days = (place.ordinal + 1 + variant * 30) * DAY;
  const chosen = [
    INSTANTS[variant] + place.ordinal * DAY,
    ...(earliest === undefined ? [] : [earliest + days, earliest + (variant + 1) * DAY, earliest]),
    ...(latest === undefined ? [] : [latest - days, latest - (variant + 1) * DAY, latest]),
  ].find(
    (time) =>
      inFourDigits(time) &&
      (earliest === undefined || time >= earliest) &&
      (latest === undefined || time <= latest),
  );

  return chosen === undefined
    ? none(`no date falls between the bounds of ${quoted(place.path)}`, place.path)
    : value(spelled(chosen, shape));
};

// ---- Stated examples ----------------------------------------------------------

/**
 * An object as JSON has them: properties and nothing else. A `Date`, a `Map`
 * or an instance of a class is an object to `typeof` and has no properties of
 * its own to list, so it would be written down as `{}`: a value the author
 * never stated, under their example's name.
 */
const isObject = (candidate: unknown): candidate is Readonly<Record<string, unknown>> => {
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return false;

  const prototype: unknown = Object.getPrototypeOf(candidate);

  return prototype === Object.prototype || prototype === null;
};

const has = (record: Readonly<Record<string, unknown>>, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, name);

/**
 * Deep enough for any record, and an end to a value that contains itself: an
 * example reaches here from a Zod schema's metadata too, which is not JSON
 * until something has checked that it is.
 */
const MAX_DEPTH = 32;

/** Every item's value as one list, or the first reason there is none. */
const all = (items: readonly Made[]): Made => {
  const failed = items.find((item) => item.kind === "none");

  return failed !== undefined
    ? failed
    : value(items.flatMap((item) => (item.kind === "value" ? [item.value] : [])));
};

/** The value itself when it is JSON all the way down, for a field whose shape says nothing. */
const json = (candidate: unknown, depth = 0): Made => {
  const refused = none("it is not a value JSON can carry");

  if (depth > MAX_DEPTH) return refused;
  // Text a database cannot hold is refused by every route when it arrives
  // (`unstorable`), wherever in a body it is: an example with it in is an
  // example of a 422.
  if (unstorable(candidate)) return none("it has a character in it that no table can hold");
  if (candidate === null || typeof candidate === "string" || typeof candidate === "boolean") {
    return value(candidate);
  }
  if (typeof candidate === "number") return Number.isFinite(candidate) ? value(candidate) : refused;
  if (Array.isArray(candidate)) {
    return all(candidate.map((item: unknown) => json(item, depth + 1)));
  }
  if (!isObject(candidate)) return refused;

  const entries = Object.entries(candidate).map(
    ([name, held]) => [name, json(held, depth + 1)] as const,
  );
  const failed = entries.find(([, made]) => made.kind === "none");

  return failed !== undefined
    ? failed[1]
    : value(
        Object.fromEntries(
          entries.flatMap(([name, made]) => (made.kind === "value" ? [[name, made.value]] : [])),
        ),
      );
};

/** The day an ISO date or date-time starts with, whatever follows it. */
const LEADING_DAY = /^\d{4}-\d{2}-\d{2}/;

/**
 * Whether the day a text starts with is one no calendar has: the 30th of
 * February, the 31st of April, the 29th of February outside a leap year.
 *
 * Asked apart from `timeOf`, because `Date` does not ask it. It reads
 * `2024-02-30` as the first of March, so such an example passed as a date and
 * was written into a body that the service's own validator, which checks the
 * day against the calendar, then refused.
 */
const offTheCalendar = (text: string): boolean => {
  const day = LEADING_DAY.exec(text)?.[0];

  return day !== undefined && !isCalendarDay(day);
};

const inFourDigits = (time: number): boolean => {
  const year = new Date(time).getUTCFullYear();

  return year >= 1 && year <= 9999;
};

const statedDate = (shape: DateShape, stated: unknown): Made => {
  const time = typeof stated === "string" ? timeOf(stated) : undefined;

  if (
    typeof stated !== "string" ||
    time === undefined ||
    (shape.encoding === "date-object" && shape.coerce !== true)
  ) {
    return none("it is not a date the field can be sent");
  }
  if (offTheCalendar(stated)) return none("it names a day no calendar has");
  // ISO text can spell the year 0000 and years of five digits, and the routes
  // refuse both: no database keeps the one, or reads the other.
  if (!inFourDigits(time)) return none("its year is not one from 1 to 9999");
  // A day stays as it was written, once it is a day. A date-time is respelled:
  // see `spelled`.
  if (!isMoment(shape)) {
    return isCalendarDay(stated) ? value(stated) : none("it is not a date written as YYYY-MM-DD");
  }

  return value(spelled(time, shape));
};

/**
 * Whether a text of a format is held as it is written. A URL is the one that
 * may not be: the validator takes it with whitespace around it and keeps it
 * without. An example is sent and then compared with what is read back, so
 * one the service respells would fail the test it was written into, with
 * nothing wrong on either side.
 */
const heldAsWritten = (shape: TextShape, text: string): boolean =>
  shape.format === undefined || keptAs(shape.format, text) === text;

/**
 * An example the schema states, as the value a body carries for it: checked
 * against every rule the IR has for the shape, and with any date-time in it
 * spelled the way a server answers one.
 *
 * Checked, because it is about to be written into a file that is compiled and
 * a test that is run: an example of the wrong kind is a type error in
 * generated code, and one that breaks a rule is a failing test. Neither is
 * what the author asked for by documenting a field.
 */
const statedOf = (shape: FieldShape, stated: unknown): Made => {
  switch (shape.kind) {
    case "string":
      // The format is one of the rules: an example that is no email address
      // is refused by the validator of a field that is one, whatever else it
      // meets.
      return typeof stated !== "string" || textRulesBrokenBy(shape, stated).length > 0
        ? none("it is not text the field's rules allow")
        : heldAsWritten(shape, stated)
          ? value(stated)
          : none("it is text the field keeps in another spelling than it is written in");
    case "number":
      return typeof stated === "number" &&
        Number.isFinite(stated) &&
        numberRulesBrokenBy(shape, stated).length === 0 &&
        (shape.step === undefined || shape.step <= 0 || onStep(stated, shape.step))
        ? value(stated)
        : none("it is not a number the field's rules allow");
    case "boolean":
      return typeof stated === "boolean" ? value(stated) : none("it is not true or false");
    case "enum":
      return (typeof stated === "string" || typeof stated === "number") &&
        shape.options.some((option) => option.value === stated)
        ? value(stated)
        : none("it is not one of the field's options");
    case "date":
      return statedDate(shape, stated);
    case "file":
      return none("a file cannot be written in a JSON body");
    case "array": {
      if (!Array.isArray(stated)) return none("it is not a list");
      if (
        (shape.min !== undefined && stated.length < shape.min.value) ||
        (shape.max !== undefined && stated.length > shape.max.value)
      ) {
        return none("it does not have a number of items the field allows");
      }

      return all(stated.map((item: unknown) => statedOf(shape.of, item)));
    }
    case "object":
      return isObject(stated) ? statedRecord(shape.fields, stated) : none("it is not an object");
    case "union": {
      const fitting = shape.variants
        .map((variant) => statedOf(variant, stated))
        .find((made) => made.kind === "value");

      return fitting ?? none("it fits none of the field's alternatives");
    }
    // Nothing is known of it, which is why the author's word is wanted: this
    // is the one way such a field gets an example at all.
    case "unsupported":
      return json(stated);
  }
};

const statedField = (field: FieldNode, stated: unknown): Made =>
  stated === null
    ? field.nullable || field.shape.kind === "unsupported"
      ? value(null)
      : none("it is null, and the field does not allow null")
    : statedOf(field.shape, stated);

/**
 * A stated object as the fields the IR knows, each checked. A property the
 * schema does not list is left out rather than refused: a validator drops it
 * or rejects it, and only leaving it out is right for both.
 */
const statedRecord = (
  fields: readonly FieldNode[],
  stated: Readonly<Record<string, unknown>>,
): Made => {
  const entries = fields.flatMap((field) => {
    const name = fieldName(field);

    return has(stated, name)
      ? [[name, statedField(field, stated[name])] as const]
      : field.optional
        ? []
        : [[name, none(`it has no ${quoted(field.path)}, which is required`)] as const];
  });
  const failed = entries.find(([, made]) => made.kind === "none");

  return failed !== undefined
    ? failed[1]
    : value(
        Object.fromEntries(
          entries.flatMap(([name, made]) => (made.kind === "value" ? [[name, made.value]] : [])),
        ),
      );
};

// ---- A value for any shape ----------------------------------------------------

const objectOf = (fields: readonly FieldNode[], variant: Variant): Made => {
  const entries = fields.map(
    (field, ordinal) => [field, fieldValue(field, variant, ordinal)] as const,
  );
  // A field that may be left out is left out when nothing can be written for
  // it. Only one that must be there stops the whole object.
  const stopped = entries.find(([field, made]) => made.kind === "none" && !field.optional);

  return stopped !== undefined
    ? stopped[1]
    : value(
        Object.fromEntries(
          entries.flatMap(([field, made]) =>
            made.kind === "value" ? [[fieldName(field), made.value]] : [],
          ),
        ),
      );
};

// No `default` arm: a new shape has to say here what a value of it is, or
// fail to compile.
const shapeValue = (shape: FieldShape, variant: Variant, place: Place): Made => {
  const path = place.path;

  switch (shape.kind) {
    case "string":
      return textOf(shape, variant, place);
    case "number":
      return numberOf(shape, variant, place);
    case "boolean":
      // By turns, so that two flags side by side are not both true.
      return value((place.ordinal + variant) % 2 === 0);
    case "enum": {
      const option = shape.options[(place.ordinal + variant) % Math.max(shape.options.length, 1)];

      return option === undefined
        ? none(`${quoted(path)} lists no options`, path)
        : value(option.value);
    }
    case "date":
      return dateOf(shape, variant, place);
    case "file":
      return none(`${quoted(path)} is a file, which a JSON body cannot carry`, path);
    case "array": {
      const least = shape.min?.value ?? 0;
      const most = shape.max?.value;

      // At least more items than it may have at most: no list is both, as no
      // text or number is within crossed bounds. One was written all the
      // same, of the least number of items, and the validator generated from
      // the same schema refused its own example.
      if (most !== undefined && least > most) {
        return none(`no list meets the rules of ${quoted(path)}`, path);
      }

      if (least > MOST_ITEMS) {
        return none(
          `${quoted(path)} has to have at least ${least} items, and an example is written out with no more than ${MOST_ITEMS}`,
          path,
        );
      }

      const item = shapeValue(shape.of, variant, place);
      // One item where one is allowed, so that a list is written as a list;
      // more only where the schema asks for more.
      const count = Math.max(least, most === undefined ? 1 : Math.min(1, most));

      return item.kind === "value"
        ? value(Array.from({ length: count }, () => item.value))
        : // Nothing to put in it, and it may be empty.
          least === 0
          ? value([])
          : item;
    }
    case "object":
      return objectOf(shape.fields, variant);
    case "union": {
      // The first alternative a value can be written for. Both bodies take
      // the same one: which alternative a record is, is not a thing a replace
      // has to change to prove it wrote.
      const made = shape.variants.map((alternative) => shapeValue(alternative, variant, place));

      return (
        made.find((candidate) => candidate.kind === "value") ??
        made[0] ??
        none(`${quoted(path)} lists no alternatives`, path)
      );
    }
    case "unsupported":
      return none(`${quoted(path)} has no type a value can be chosen for (${shape.reason})`, path);
  }
};

/** The field's own example for this body, when it states one that fits. */
const ownExample = (field: FieldNode, variant: Variant): Made | undefined => {
  const examples = field.examples ?? [];
  const fitting = examples
    .map((example) => statedField(field, example))
    .filter((made) => made.kind === "value");

  return fitting[variant] ?? fitting[0];
};

// A function declaration, because an object's fields are fields again:
// `objectOf` calls this and this, through `shapeValue`, calls `objectOf`.
function fieldValue(field: FieldNode, variant: Variant, ordinal: number): Made {
  const made =
    ownExample(field, variant) ?? shapeValue(field.shape, variant, { path: field.path, ordinal });

  // Null is a value of a field that allows it, and the one value there is for
  // such a field when no other can be written. Not for one that may be left
  // out: its blank is being left out, and storage keeps it that way.
  return made.kind === "none" && field.nullable && !field.optional ? value(null) : made;
}

// ---- Values to spare ----------------------------------------------------------

/**
 * How many records a walk through the moves of a resource can take, each one of
 * its own: one for each word, and one for each move. None without moves.
 */
const walkOf = (resource: Resource): number =>
  (resource.moves?.words.length ?? 0) + (resource.moves?.moves.length ?? 0);

/** The values kept beside those: a second record, a third, and what each is changed to. */
const SPARE = 6;

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

const spareText = (shape: TextShape, at: number, place: Place): readonly string[] => {
  const tag = tagOf(place);
  const letter = LETTERS[at % LETTERS.length] ?? "a";

  // No default arm: a format added to the IR has to say here what other values of it look like, or fail to compile.
  switch (shape.format ?? "plain") {
    case "uuid":
      return [`99999999-9999-4999-8999-${padded(at + 1, 12)}`];
    case "email":
      return [`other${at + 1}.${tag}@example.com`];
    case "url":
      return [`https://example.com/other${at + 1}/${tag}`];
    case "phone":
      return [`+120255501${padded((place.ordinal * 2 + 2 + at) % 100, 2)}`];
    case "color":
      return [`#${padded(at + 1, 6)}`];
    case "password":
    case "multiline":
    case "plain":
      // The number before the name: cut to a maximum, it is what is left.
      return [
        fitted(`other ${at + 1} ${nameAt(place)}`, shape),
        fitted(`${at + 1}`, shape),
        fitted(letter, shape),
        ...(shape.pattern === undefined ? [] : samplesOf(shape.pattern.value, at + 2)),
      ];
  }
};

/** Values worth trying of a shape one column holds, plainest first. Each is held to the field's rules afterwards. */
const spareValues = (shape: FieldShape, count: number, place: Place): readonly JsonValue[] => {
  // Two over, for the two the bodies may have taken already.
  const each = Array.from({ length: count + 2 }, (_, at) => at);

  // A subset, with the rest named: nothing else is in a unique constraint.
  switch (shape.kind) {
    case "string":
      // Every text of the first way of writing one, then those of the next.
      return each
        .flatMap((at) => spareText(shape, at, place).map((text, way) => ({ text, way })))
        .sort((left, right) => left.way - right.way)
        .map(({ text }) => text);
    case "number":
      return [...numberCandidates(shape), ...each.map((at) => at + 100)];
    case "boolean":
      return [true, false];
    case "enum":
      return shape.options.map((option) => option.value);
    case "date": {
      const from = timeOf(shape.min?.value) ?? INSTANTS[0];
      const until = timeOf(shape.max?.value);

      return [
        ...each.map((at) => from + (at + 1) * DAY),
        ...(until === undefined ? [] : each.map((at) => until - (at + 1) * DAY)),
      ]
        .filter(inFourDigits)
        .map((time) => spelled(time, shape));
    }
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return [];
  }
};

/** `ExampleBodies.spare` of a resource. Each value is put to the schema's own validator too, in the body that creates one. */
const spareOf = (
  resource: Resource,
  bodies: ExampleBodies,
  ask: AskValidator | undefined,
): Readonly<Record<string, readonly JsonValue[]>> => {
  const on = (resource.uniques ?? []).flatMap(uniqueFields);
  const points = resource.references.map((reference) => reference.field);
  // And a key its client chooses, which a second record needs another of too.
  const keyed = resource.key.mintedBy === "client" ? [resource.key.name] : [];
  const count = SPARE + walkOf(resource);

  return Object.fromEntries(
    inputFields(resource).flatMap((field, ordinal) => {
      const name = fieldName(field);

      if (![...on, ...keyed].includes(name) || points.includes(name)) return [];

      const values = [
        ...new Set(
          [
            ...(field.examples ?? []),
            ...spareValues(field.shape, count, { path: field.path, ordinal }),
          ].flatMap((candidate) => {
            const made = statedField(field, candidate);

            return made.kind === "value" && made.value !== null ? [made.value] : [];
          }),
        ),
      ]
        .filter(
          (candidate) =>
            candidate !== bodies.create[name] &&
            candidate !== bodies.replace[name] &&
            !(name === resource.key.name && offTheUrl(resource, candidate)) &&
            (ask === undefined ||
              refusalOf(resource, ask, { ...bodies.create, [name]: candidate }) === undefined),
        )
        .slice(0, count);

      return values.length === 0 ? [] : [[name, values] as const];
    }),
  );
};

/** An example with what a second record takes, where the resource has a unique constraint. */
const withSpare = (
  resource: Resource,
  made: Extract<Exampled, { kind: "made" }>,
  ask: AskValidator | undefined,
): Exampled =>
  (resource.uniques ?? []).length === 0
    ? made
    : { ...made, bodies: { ...made.bodies, spare: spareOf(resource, made.bodies, ask) } };

// ---- The resource -------------------------------------------------------------

const ignored = (message: string, path?: readonly string[]): Diagnostic => ({
  severity: "warning",
  code: "resource/example-ignored",
  message,
  ...(path === undefined ? {} : { path }),
});

/**
 * One warning per example the schema states that was passed over. Said for
 * every field of what a client sends, nested ones included, and once each
 * however many bodies it would have been used in.
 */
const ignoredFieldExamples = (fields: readonly FieldNode[]): readonly Diagnostic[] =>
  flattenFields(fields).flatMap((field) =>
    (field.examples ?? []).flatMap((example) => {
      const made = statedField(field, example);

      return made.kind === "value"
        ? []
        : [
            ignored(
              `The schema gives ${quoted(field.path)} the example ${JSON.stringify(example)}, which is not used: ${made.because}.`,
              field.path,
            ),
          ];
    }),
  );

type Whole = Readonly<{
  bodies: readonly Readonly<Record<string, JsonValue>>[];
  diagnostics: readonly Diagnostic[];
}>;

/** The schema's examples of itself, as request bodies: each one that fits, in order. */
const wholeExamples = (resource: Resource, fields: readonly FieldNode[]): Whole => {
  const read = (resource.examples ?? []).map((example) => ({
    example,
    made: !isObject(example)
      ? none("it is not an object")
      : offTheUrl(resource, example[resource.key.name])
        ? none(`of its ${JSON.stringify(resource.key.name)}, ${OFF_THE_URL}`)
        : statedRecord(fields, example),
  }));

  return {
    bodies: read.flatMap(({ made }) =>
      made.kind === "value" && isObject(made.value) ? [made.value] : [],
    ),
    diagnostics: read.flatMap(({ example, made }) =>
      made.kind === "none"
        ? [
            ignored(
              `The schema gives an example of a whole ${resource.name} that is not used: ${made.because}. The example was ${JSON.stringify(example)}.`,
            ),
          ]
        : [],
    ),
  };
};

const OFF_THE_URL = "it cannot be the last part of a URL, which is where the key of a record is";

/**
 * Whether a key the client mints is one the routes refuse, since no URL could
 * lead to its record: the handlers' `unaddressable`, asked of an example.
 */
const offTheUrl = (resource: Resource, key: unknown): boolean =>
  resource.key.mintedBy === "client" &&
  (key === "" || key === "." || key === ".." || (typeof key === "number" && key < 0));

/**
 * The key's field without the examples no record could be found under, and a
 * number's without the negative half. Every other field is as it was.
 */
const addressed = (resource: Resource, field: FieldNode): FieldNode => {
  if (resource.key.mintedBy !== "client" || fieldName(field) !== resource.key.name) return field;

  const { examples, shape } = field;

  return {
    ...field,
    ...(examples === undefined
      ? {}
      : { examples: examples.filter((example) => !offTheUrl(resource, example)) }),
    shape:
      shape.kind === "number" && (shape.min === undefined || shape.min.value < 0)
        ? { ...shape, min: { value: 0 } }
        : shape,
  };
};

const missing = (
  resource: Resource,
  because: string,
  path: readonly string[] | undefined,
): Diagnostic => ({
  severity: "warning",
  code: "resource/example-missing",
  ...(path === undefined ? {} : { path }),
  message: `No example ${resource.name} could be made from the schema: ${because}. So nothing generated can show that one is stored and read back: a project's own tests check that its routes answer, and write nothing to them. Give the schema an example of its own and one is used as written. In a document, "examples" on the field or on the schema itself; in Zod, .meta({ examples: [...] }).`,
});

/**
 * A replace is sent to the address of the record the create made. Where the
 * client mints the key, the key is in the body too, and the two bodies would
 * otherwise carry two keys for one record.
 */
const sameKey = (
  resource: Resource,
  create: Readonly<Record<string, JsonValue>>,
  replace: Readonly<Record<string, JsonValue>>,
): Readonly<Record<string, JsonValue>> => {
  const held = create[resource.key.name];

  return resource.key.mintedBy === "client" && held !== undefined
    ? { ...replace, [resource.key.name]: held }
    : replace;
};

/**
 * What the schema's own validator has against a body, if anything, leaving
 * out what it says of the fields the server owns. Those are missing from a
 * body by design: the validator asked here is the whole record's, and it
 * calls each of them required.
 *
 * Which has a cost worth knowing. A validator that finds a field missing does
 * not go on to run a rule about the record as a whole, so a refinement on the
 * object is only asked when the server owns nothing in the schema. A rule on
 * one field is always asked.
 */
const refusalOf = (
  resource: Resource,
  ask: AskValidator,
  body: Readonly<Record<string, JsonValue>>,
): Readonly<{ path: readonly string[]; message: string }> | undefined =>
  (ask(body) ?? []).find(
    (issue) => !resource.managed.some((entry) => entry.name === issue.path[0]),
  );

/**
 * The example for a resource, or the reason there is none.
 *
 * Only for a resource that can be created: an example is what gets a record
 * into storage, and every other operation is tried on that record.
 *
 * `ask` is the schema's own validator, where there is one to ask. Both bodies
 * are put to it, and an example it refuses is no example: whatever rule it
 * broke is one only the schema's code states, and a test built on it would
 * fail in a project nobody has touched.
 */
export const exampleOf = (
  resource: Resource,
  ask?: AskValidator,
  readers: readonly string[] = [],
): Exampled => {
  const made = chosenFor(resource);

  if (made.kind === "none") return made;

  const chosen = {
    ...made,
    bodies: startingOut(resource, namingCaller(resource, made.bodies, readers)),
  };

  // A record that has to point at another of its own kind has no first one:
  // nothing can be made for the example to point at but the example.
  const own = chosen.needs.find((need) => need.to.name === resource.name);

  if (own !== undefined) {
    return {
      kind: "none",
      diagnostics: [
        ...chosen.diagnostics,
        missing(
          resource,
          `${quoted([own.field])} holds the key of another ${resource.name}, and the example is the first there is. Where the field may be null or left out, an example leaves it so`,
          [own.field],
        ),
      ],
    };
  }

  if (ask === undefined) return withSpare(resource, chosen, ask);

  const refusal =
    refusalOf(resource, ask, chosen.bodies.create) ??
    refusalOf(resource, ask, chosen.bodies.replace);

  return refusal === undefined
    ? withSpare(resource, chosen, ask)
    : {
        kind: "none",
        diagnostics: [
          ...chosen.diagnostics,
          missing(
            resource,
            `the schema's own validator refuses the one its rules led to (${refusal.path.length === 0 ? "of the record as a whole" : `at ${quoted(refusal.path)}`}: ${JSON.stringify(refusal.message)}), so it has a rule that only its code states`,
            refusal.path.length === 0 ? undefined : refusal.path,
          ),
        ],
      };
};

/**
 * Two bodies that both hold the word a record starts as, in the field that is
 * its state (`Resource.moves`), where the resource has one.
 *
 * A create stores that word and no other, so a body made up with another (the
 * second option, as any closed set is made up) would be refused. And the
 * replace keeps it. Two bodies differ wherever the schema allows two values,
 * and here it does not: a replace that names another word is a move, which
 * the schema may not list from where a record starts, and a test that walks
 * create, replace, and back again would be refused in a project nobody has
 * touched. What a move is answered is for tests that know the moves.
 *
 * An example the schema states is otherwise used as written, and is changed
 * here in that one field: as written it would be an example the routes refuse.
 */
const startingOut = (resource: Resource, bodies: ExampleBodies): ExampleBodies => {
  const moves = resource.moves;

  return moves === undefined
    ? bodies
    : {
        create: { ...bodies.create, [moves.field]: moves.start },
        replace: { ...bodies.replace, [moves.field]: moves.start },
      };
};

/**
 * The subject a created project's own tests call as, and so the one name an
 * example puts in a list that says whose a record is.
 *
 * A resource may say that a record is for the callers a list of its own
 * names (`records` in a project's config). An example is what the tests
 * create, read back, replace and delete, as one caller: left as it was made
 * up, the list would name somebody else, the record would be made and then
 * not be its maker's to read, and the body that replaces it would take the
 * writer out of it, which is refused. So the name is fixed here, and the
 * tests are written to it (`everyRole` in a project's `test/app.test.ts`).
 */
export const EXAMPLE_SUBJECT = "a test";

/**
 * Two bodies with `EXAMPLE_SUBJECT` in each list named, where the body has
 * the list and it does not hold the name already.
 *
 * Added at the end, and in place of the last item where the list is as long
 * as it may be: an example the schema states is otherwise used as written,
 * and one more name is the least that can be done to it. A field that is not
 * a list in a body (an example stated for it holds something else) is left
 * alone, and the validator says what it makes of that.
 */
const namingCaller = (
  resource: Resource,
  bodies: ExampleBodies,
  readers: readonly string[],
): ExampleBodies => {
  const most = (name: string): number | undefined => {
    const shape = resource.fields.find((field) => fieldName(field) === name)?.shape;

    return shape?.kind === "array" ? shape.max?.value : undefined;
  };
  const named = (body: Readonly<Record<string, JsonValue>>): Readonly<Record<string, JsonValue>> =>
    readers.reduce((held, name) => {
      const list = held[name];
      const limit = most(name);

      return !Array.isArray(list) || list.includes(EXAMPLE_SUBJECT)
        ? held
        : {
            ...held,
            [name]: [
              ...(limit !== undefined && list.length >= limit
                ? list.slice(0, Math.max(limit - 1, 0))
                : list),
              EXAMPLE_SUBJECT,
            ],
          };
    }, body);

  return readers.length === 0
    ? bodies
    : { create: named(bodies.create), replace: named(bodies.replace) };
};

/** The fields of two bodies that hold a key, and so need the record it is the key of. */
const needsOf = (resource: Resource, bodies: ExampleBodies): readonly ExampleNeed[] =>
  resource.references
    .filter((reference) =>
      [bodies.create, bodies.replace].some((body) => {
        const held = body[reference.field];

        return held !== undefined && held !== null;
      }),
    )
    .map((reference) => ({ field: reference.field, to: reference.to }));

/**
 * Whether a field holds another record's key and says nothing of what an
 * example of it is. A value made up for it would be the key of no record.
 */
const pointsUnstated = (resource: Resource, field: FieldNode): boolean =>
  (field.examples ?? []).length === 0 &&
  resource.references.some((reference) => reference.field === fieldName(field));

/**
 * A made-up body with each such field left blank where it can be: null where
 * that is a value of it, and otherwise not there (a field that may be left
 * out is never made up at all: see `chosenFor`). What is left pointing is
 * what every record has to have, and is the example's to say it needs.
 */
const unpointed = (
  resource: Resource,
  fields: readonly FieldNode[],
  body: Readonly<Record<string, JsonValue>>,
): Readonly<Record<string, JsonValue>> => ({
  ...body,
  ...Object.fromEntries(
    fields
      .filter((field) => pointsUnstated(resource, field) && field.nullable)
      .map((field) => [fieldName(field), null]),
  ),
});

const chosenFor = (resource: Resource): Exampled => {
  if (!supports(resource, "create")) return { kind: "none", diagnostics: [] };

  const fields = inputFields(resource);
  const whole = wholeExamples(resource, fields);
  const passedOver = [
    ...whole.diagnostics,
    ...ignoredFieldExamples(fields),
    ...fields.flatMap((field) =>
      (fieldName(field) === resource.key.name ? (field.examples ?? []) : [])
        .filter((example) => offTheUrl(resource, example))
        .map((example) =>
          ignored(
            `The schema gives ${quoted(field.path)} the example ${JSON.stringify(example)}, which is not used: ${OFF_THE_URL}.`,
            field.path,
          ),
        ),
    ),
  ];
  const addressable = fields.map((field) => addressed(resource, field));
  const first = whole.bodies[0];

  if (first !== undefined) {
    const bodies = { create: first, replace: sameKey(resource, first, whole.bodies[1] ?? first) };

    // Used as written, a key it states included: the record that is the key
    // of is then the example's to say it needs.
    return { kind: "made", bodies, needs: needsOf(resource, bodies), diagnostics: passedOver };
  }

  // Not a field that points and may be left out: there is no key to write in
  // it until a record is made, and an example that needs none is one every
  // test can send as it stands.
  const written = addressable.filter(
    (field) => !(field.optional && pointsUnstated(resource, field)),
  );
  const create = objectOf(written, 0);
  const replace = objectOf(written, 1);

  if (
    create.kind === "value" &&
    replace.kind === "value" &&
    isObject(create.value) &&
    isObject(replace.value)
  ) {
    const made = unpointed(resource, written, create.value);
    const bodies = {
      create: made,
      replace: sameKey(resource, made, unpointed(resource, written, replace.value)),
    };

    return { kind: "made", bodies, needs: needsOf(resource, bodies), diagnostics: passedOver };
  }

  return {
    kind: "none",
    diagnostics: [
      ...passedOver,
      create.kind === "none"
        ? missing(resource, create.because, create.path)
        : missing(resource, "nothing could be written", undefined),
    ],
  };
};
