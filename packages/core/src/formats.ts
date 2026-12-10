import type { StringFormat } from "./form-ir.js";

/**
 * What text each checked format accepts, stated once.
 *
 * The validator a schema is given checks a format with Zod: `z.email()`,
 * `z.uuid()`, `z.url()`, `z.iso.date()`. That is the definition, and other
 * things have to agree with it without being able to run it. A service
 * generated in Rust restates each check in its own code. A value written
 * from a schema before any service exists (an example body, a default) is
 * only worth writing if the service will take it. Each of them asking in its
 * own words is how `www.example.com` came to be a field's example in a body
 * its own service answered with a refusal.
 *
 * So the patterns are Zod's own (zod/v4/core/regexes), kept here as source
 * text, below everything that needs them. A copy can fall behind what it
 * copies, and the tripwire is a test in `@formationjs/schema-zod`, the one
 * package that has Zod to compare with: a release of Zod that changes a
 * pattern fails there, by name.
 *
 * Here and not in an emitter because the Resource IR asks too, and it may
 * depend on no emitter.
 */

export const ZOD_EMAIL =
  "^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$";

/** A uuid of any version the standard defines, in either case, and the two that are all zeros and all ones. */
export const ZOD_UUID =
  "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$";

/** A day a calendar has, as `YYYY-MM-DD`: the 30th of February is not one, nor the 29th outside a leap year. */
export const ZOD_DATE =
  "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))$";

/** An instant as the generated schema asks for one: such a day, a time to the second or finer, and `Z`. */
export const ZOD_DATE_TIME = `${ZOD_DATE.slice(0, -1)}T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z))$`;

const EMAIL = new RegExp(ZOD_EMAIL);
const UUID = new RegExp(ZOD_UUID);
const DATE = new RegExp(ZOD_DATE);

/** Whether text is a day a calendar has, written `YYYY-MM-DD`. */
export const isCalendarDay = (text: string): boolean => DATE.test(text);

/**
 * A URL as Zod's `z.url()` keeps one, or `undefined` where it refuses the
 * text: read without the whitespace around it, by the URL standard's own
 * parser, and kept without the tabs and line breaks that parser ignores.
 *
 * `URL.canParse` and not `new URL` in a `try`: it is the question Zod itself
 * asks where the runtime has it, every Node this package runs on does, and
 * "not a URL" is then an answer like any other and nothing thrown.
 */
const urlKept = (text: string): string | undefined => {
  const trimmed = text.trim();

  return URL.canParse(trimmed) ? trimmed.replace(/[\t\n\r]/g, "") : undefined;
};

// Exhaustive on purpose: a new format has to say here what text is one, or
// fail to compile. `undefined` is a format that picks a control and checks
// nothing, so any text is one, and it has to be the same list of formats the
// validator's emitter leaves unchecked: a test holds the two to each other.
const KEPT: Readonly<Record<StringFormat, ((text: string) => string | undefined) | undefined>> = {
  email: (text) => (EMAIL.test(text) ? text : undefined),
  uuid: (text) => (UUID.test(text) ? text : undefined),
  url: urlKept,
  password: undefined,
  phone: undefined,
  multiline: undefined,
  color: undefined,
};

/**
 * Whether a format is one the generated validator holds text to. The others
 * pick a control and check nothing.
 *
 * Asked where two statements of a format meet: two that are both checked and
 * differ are two rules no one text meets, and one that is not checked is a
 * note beside the other.
 */
export const isCheckedFormat = (format: StringFormat): boolean => KEPT[format] !== undefined;

/**
 * Text of a format as the generated validator keeps it, or `undefined` where
 * the validator refuses it.
 *
 * What is kept and not only whether, because for one format the two differ:
 * a URL sent with a space after it is accepted and stored without the space.
 * Whoever means to write a value and read the same value back (an example
 * body is exactly that) asks whether what is kept is what was written.
 */
export const keptAs = (format: StringFormat, text: string): string | undefined => {
  const kept = KEPT[format];

  return kept === undefined ? text : kept(text);
};
