import { section } from "./emit.js";

/**
 * A submit that is still out when its form moves on.
 *
 * A form is one object for the module and outlives what draws it, so between
 * a submit and its answer it may be reset: put on another thread, opened on
 * another record, emptied. What the answer says is then about something the
 * form no longer holds. Shown on it, somebody is told that what they have not
 * sent was refused, and taken for the end of whatever is being sent now, it
 * offers a button for something that is still on its way.
 *
 * So every reset is counted, a submit notes the count it began under, and an
 * answer that finds another count is dropped whole. The same count is half of
 * what `onSubmit` is told when it asks whether the form still holds what was
 * sent (its second argument); the other half is that nobody has typed since.
 *
 * Typed, and not only changed a value: a number field holds text that is not
 * yet a number ("3e", a lone "-") as its control's own, and the form's values
 * do not have it. Those are counted as well, so that a form emptied after its
 * save does not take half a number from under whoever is typing it. A count,
 * and not the texts themselves: it has nothing to clear when a field goes
 * away, and errs only by leaving a form as it is.
 *
 * How a dropped answer is kept from each library's own "submitting" is the
 * adapter's: zustand's store is this generator's and simply asks, formstand
 * counts what is out and is told, and TanStack Form takes any submit that ends
 * for the one on screen, so there it is not let end (`UNLESS_RESET`). Nor
 * under react-hook-form. The release this is tested with counts its resets
 * itself, and that is not a thing it documents.
 *
 * The counts are the module's own where a library holds the form, under names
 * made from the form's (`instanceNames`). A store of ours has them in its
 * state.
 */

/** What `onSubmit`'s second argument is called wherever one is written. */
export const STILL = "still";

/** Its type. */
export const STILL_TYPE = "() => boolean";

/** The function that compares two of a form's values. */
export const SAME_VALUES = "sameValues";

/** The function that lets an answer through only to the form it is about. */
export const UNLESS_RESET = "unlessReset";

/** What a submit calls the count of unfinished numbers it began under. */
export const HALF_TYPED = "halfTyped";

const SAME_VALUES_HELPER = `
/** A section or a row, as opposed to a date or a file, which are objects too and are values. */
const isGroup = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/**
 * Whether two of the form's values hold the same: a section or a row by what
 * is in it, a date by its time, and a file by being that very file. What is
 * missing and what is \`undefined\` are one blank.
 */
const ${SAME_VALUES} = (one: unknown, other: unknown): boolean =>
  Object.is(one, other) ||
  (one instanceof Date && other instanceof Date
    ? one.getTime() === other.getTime()
    : Array.isArray(one) && Array.isArray(other)
      ? one.length === other.length &&
        one.every((row: unknown, index) => ${SAME_VALUES}(row, other[index]))
      : isGroup(one) &&
        isGroup(other) &&
        Object.keys({ ...one, ...other }).every((key) => ${SAME_VALUES}(one[key], other[key])));
`;

const resetsHelper = (resets: string): string => `
/**
 * How many times the form has been reset. A submit notes it, and an answer
 * that arrives under a later count is about what the form held before: it is
 * dropped, and nothing of it is shown on what the form holds now.
 */
const ${resets} = { count: 0 };
`;

const unfinishedHelper = (unfinished: string): string => `
/**
 * How many times a number field has been left holding text that is not yet a
 * number ("3e", a lone "-"). That text is the control's own, and the form's
 * values do not have it: so this is what tells a save that is still out that
 * somebody has typed on.
 */
const ${unfinished} = { count: 0 };
`;

const unlessResetHelper = (why: string, resets: string): string => `
/**
 * What a submit is answered with, handed on only while the form has not been
 * reset since.
 *
 * ${why}
 * Taken for the one on screen, it would offer the button again with another
 * still out. So one the form has left behind does not end, as far as the
 * library is told. One that fails is still a rejection nobody handles, which
 * reaches the console and any error reporting.
 */
const ${UNLESS_RESET} = <Answer>(
  begun: number,
  ask: () => Answer | Promise<Answer>,
): Promise<Answer> =>
  new Promise<Answer>((resolve, reject) => {
    void (async () => ask())().then(
      (answer) => {
        if (begun === ${resets}.count) resolve(answer);
      },
      (error: unknown) => {
        if (begun !== ${resets}.count) throw error;
        reject(error);
      },
    );
  });
`;

/** What a state module needs of the above, each written only where it is used. */
export const submitsSection = (
  uses: Readonly<{
    /**
     * What the module calls its count of resets, where the count is the
     * module's own to hold.
     */
    resets?: string;
    /**
     * What it calls its count of unfinished numbers, where that is the
     * module's own to hold and the form has a number field. A module with none
     * would declare a constant nothing reads, which a strict project refuses.
     */
    unfinished?: string;
    /**
     * What the library makes of a submit that ends after a reset, as a line of
     * the comment, where such a one is not let end.
     */
    holdsBack?: string;
  }>,
): string =>
  `${section("Submits")}${uses.resets === undefined ? "" : resetsHelper(uses.resets)}${
    uses.unfinished === undefined ? "" : unfinishedHelper(uses.unfinished)
  }${SAME_VALUES_HELPER}${
    uses.holdsBack === undefined || uses.resets === undefined
      ? ""
      : unlessResetHelper(uses.holdsBack, uses.resets)
  }`;
