import type { ComponentIR, Expr, SetupBinding } from "./component-ir.js";
import { binary, call, cond, lit, member, object, ref, undefinedExpr } from "./component-ir.js";
import type { FieldNode } from "./form-ir.js";

/**
 * One field of a stored record as one line of text: what a table shows in a
 * cell and what a record read on its own shows beside the field's name.
 *
 * In a module of its own because those two must not disagree. A date written
 * one way down a column and another way in the record opened from that row
 * reads as two different values.
 */

/**
 * Whether a field is a key nobody reads: a UUID no client sends, which is one
 * the service makes. A number is read ("order 42"), and so is a key somebody
 * wrote. Asked by a table, a stream and a record's page, which each leave such
 * a key out where nobody chose what they show.
 */
export const madeKey = (field: FieldNode, key: string): boolean =>
  lastSegment(field) === key &&
  field.readOnly === true &&
  field.shape.kind === "string" &&
  field.shape.format === "uuid";

export const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/**
 * How a date is written. Three, because two facts decide it: whether there is
 * a time of day to show, and whether the value is a calendar date kept as text.
 * That last one is parsed as midnight UTC, so shown in the reader's own zone
 * it would be the day before for everyone west of Greenwich; it is shown in
 * UTC, where it is the date that was written.
 */
export type DateFormat = "day" | "writtenDay" | "moment";

const DATE_FORMATS: Readonly<
  Record<DateFormat, Readonly<{ name: string; options: Readonly<Record<string, string>> }>>
> = {
  day: { name: "dayFormat", options: { dateStyle: "medium" } },
  writtenDay: { name: "writtenDayFormat", options: { dateStyle: "medium", timeZone: "UTC" } },
  moment: { name: "momentFormat", options: { dateStyle: "medium", timeStyle: "short" } },
};

const dateFormats: readonly DateFormat[] = ["day", "writtenDay", "moment"];

export type Cell = Readonly<{ cell: Expr; numeric: boolean; format?: DateFormat }>;

/**
 * One formatter for each way a date is written among `used`, as the `const`s
 * a component declares before its markup: made where the component is and not
 * once per value. In a fixed order, whatever order they were met in.
 */
export const dateFormatSetup = (used: readonly (DateFormat | undefined)[]): ComponentIR["setup"] =>
  dateFormats
    .filter((format) => used.includes(format))
    .map((format): SetupBinding => ({
      name: DATE_FORMATS[format].name,
      init: call(member(ref("Intl"), "DateTimeFormat"), [
        undefinedExpr,
        object(
          Object.fromEntries(
            Object.entries(DATE_FORMATS[format].options).map(([name, value]) => [name, lit(value)]),
          ),
        ),
      ]),
    }));

/**
 * "There is no value here", spelled so that TypeScript narrows on it: the
 * other arm of the conditional is then handed a value and not a maybe. Asked
 * only of a field the schema lets be absent or null. `undefined` when the
 * field is neither.
 */
export const absent = (field: FieldNode, access: Expr): Expr | undefined => {
  const tests = [
    ...(field.optional ? [binary("===", access, undefinedExpr)] : []),
    ...(field.nullable ? [binary("===", access, lit(null))] : []),
  ];

  return tests.length === 0 ? undefined : tests.reduce((any, test) => binary("||", any, test));
};

/** A missing value is `blank`, not the word "undefined" and not a crash. */
const blankWhenAbsent = (field: FieldNode, access: Expr, shown: Expr, blank: string): Expr => {
  const missing = absent(field, access);

  return missing === undefined ? shown : cond(missing, lit(blank), shown);
};

/**
 * One field as one line of text, or `undefined` for a field that has none.
 * `blank` is what stands in for a value that is not there: nothing in a cell,
 * which has a heading over it, and a word where the value stands alone.
 *
 * The `default` arm is deliberate: this handles the shapes a single line can
 * show (text, a number, yes or no, a choice, a date) and leaves the rest (a
 * list, a group, a union, a file, anything unreadable) to whoever asked, which
 * either draws them some other way or reports them as not shown. A new shape
 * is one of those until it is given a line here.
 */
export const cellOf = (
  field: FieldNode,
  access: Expr,
  wire: boolean,
  blank = "",
): Cell | undefined => {
  const shape = field.shape;

  // A list is read over someone's shoulder and pasted into tickets. What a
  // form takes behind dots is not shown by either.
  if (shape.kind === "string" && shape.format === "password") return undefined;

  switch (shape.kind) {
    case "string":
    case "number":
      return {
        // A number is drawn as it is; only its absence needs a stand-in.
        cell: absent(field, access) === undefined ? access : binary("??", access, lit(blank)),
        numeric: shape.kind === "number",
      };
    case "boolean":
      return {
        cell: blankWhenAbsent(field, access, cond(access, lit("Yes"), lit("No")), blank),
        numeric: false,
      };
    case "enum": {
      const stored = call(ref("String"), [access]);
      // A choice is stored as its value and read by its label. Where the two
      // are the same text there is nothing to look up.
      const labelled = shape.options.some((option) => option.label !== String(option.value));

      return {
        cell: blankWhenAbsent(
          field,
          access,
          labelled
            ? shape.options.reduceRight<Expr>(
                (otherwise, option) =>
                  cond(binary("===", access, lit(option.value)), lit(option.label), otherwise),
                // A value the schema does not list (a record written before an
                // option was removed) is still shown, as what is stored.
                stored,
              )
            : stored,
          blank,
        ),
        numeric: false,
      };
    }
    case "date": {
      const format: DateFormat = shape.time
        ? "moment"
        : shape.encoding === "iso-string"
          ? "writtenDay"
          : "day";
      // Text has to be read before it can be written out again; a `Date` is
      // taken as it is.
      const written = wire || shape.encoding === "iso-string";
      const moment = written ? call(member(ref("Date"), "parse"), [access]) : access;
      const shown = call(member(ref(DATE_FORMATS[format].name), "format"), [moment]);

      return {
        cell: blankWhenAbsent(
          field,
          access,
          // Text that is no date is shown as it is. A record may be older than
          // the rule that refuses it, and `format` throws at one: a single
          // such row took the whole page with it.
          written ? cond(call(ref("Number.isNaN"), [moment]), access, shown) : shown,
          blank,
        ),
        numeric: false,
        format,
      };
    }
    default:
      return undefined;
  }
};

/** Why a field is not shown, in words that go into the component's comment. */
export const reasonFor = (field: FieldNode): string => {
  switch (field.shape.kind) {
    case "array":
      return "a list";
    case "object":
      // A group that is always there is flattened where it is top-level, so
      // one that reaches here is either not always there or one level too deep.
      return field.optional || field.nullable
        ? "a group that may be absent"
        : "a group inside a group";
    case "union":
      return "one of several shapes";
    case "file":
      return "a file";
    case "unsupported":
      return field.shape.reason;
    // The one string `cellOf` will not draw.
    case "string":
      return "a secret";
    // The other shapes `cellOf` draws, none of which it turns away: listed
    // so that a new shape has to be given its reason here.
    case "number":
    case "boolean":
    case "enum":
    case "date":
      return "not something a line of text can show";
  }
};
