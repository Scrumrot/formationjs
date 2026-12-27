import type { Bound, Constraint, StringFormat } from "@formationjs/core";

/**
 * What each check says when a value fails it.
 *
 * The IR carries the author's wording when there was one. JSON Schema has
 * none, and Zod's defaults ("Too small: expected string to have >=1
 * characters") are written for developers, not for the person filling in the
 * form, so every check gets a short synthesized message instead.
 *
 * They are here, apart from the emitter that writes them into a Zod schema,
 * because that emitter is no longer the only thing that states a schema's
 * rules. A service generated in a language Zod does not run in restates them
 * in its own code, and has to answer a rejected body in the same words. Two
 * lists of wording would be two lists to keep in step. This is the one.
 */

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

export const lowerBoundMessage = (bound: Bound): string =>
  bound.message?.text ??
  (bound.exclusive === true
    ? `Must be greater than ${bound.value}`
    : `Must be at least ${bound.value}`);

export const upperBoundMessage = (bound: Bound): string =>
  bound.message?.text ??
  (bound.exclusive === true
    ? `Must be less than ${bound.value}`
    : `Must be at most ${bound.value}`);

export const minLengthMessage = (min: Constraint<number>): string =>
  min.message?.text ??
  (min.value === 1 ? "Required" : `Must be at least ${plural(min.value, "character")}`);

export const maxLengthMessage = (max: Constraint<number>): string =>
  max.message?.text ?? `Must be at most ${plural(max.value, "character")}`;

export const patternMessage = (pattern: Constraint<string>): string =>
  pattern.message?.text ?? "Invalid format";

export const minItemsMessage = (min: Constraint<number>): string =>
  min.message?.text ?? `Add at least ${plural(min.value, "item")}`;

export const maxItemsMessage = (max: Constraint<number>): string =>
  max.message?.text ?? `No more than ${plural(max.value, "item")}`;

export const stepMessage = (step: number): string => `Must be a multiple of ${step}`;

/** What anything that is not a number at all is answered with. */
export const NUMBER_MESSAGE = "Enter a number";
export const WHOLE_NUMBER_MESSAGE = "Must be a whole number";
/** A value that is none of the options, and a union with no branch chosen. */
export const OPTION_MESSAGE = "Select an option";

/**
 * What a service answers in the place of that one, for a choice among values.
 * The other is a form's sentence, read under a control that lists them. Whoever
 * sent the request has no such list in front of them, so they are told it.
 *
 * The generated handlers in TypeScript say it of the values Zod names in its
 * issue (`optionSaid`, in `@formationjs/server-kit`), and are held to this.
 */
export const optionsMessage = (values: readonly (string | number)[]): string =>
  `Must be ${values.length === 1 ? "" : "one of: "}${values.map(String).join(", ")}`;
export const DATE_MESSAGE = "Enter a date";
export const DATE_TIME_MESSAGE = "Enter a date and time";

// Exhaustive on purpose: a new StringFormat has to say here whether a
// validator checks it. `undefined` means the format changes the control, not
// what counts as valid text.
export const FORMAT_MESSAGES: Readonly<Record<StringFormat, string | undefined>> = {
  email: "Enter a valid email address",
  url: "Enter a valid URL",
  uuid: "Enter a valid UUID",
  password: undefined,
  phone: undefined,
  multiline: undefined,
  color: undefined,
};
