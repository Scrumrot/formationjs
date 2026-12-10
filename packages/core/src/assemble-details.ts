import type { DetailsPart, UiAdapter } from "./adapters.js";
import type { DateFormat } from "./cell.js";
import { absent, cellOf, dateFormatSetup, lastSegment, reasonFor } from "./cell.js";
import type { ComponentIR, ComponentModule, Expr, ImportMap } from "./component-ir.js";
import { array, binary, lit, member, ref, undefinedExpr } from "./component-ir.js";
import type { FieldNode, FieldShape } from "./form-ir.js";

/**
 * One record read on its own, assembled the way a table of them is: this
 * module decides what is shown and in what order, and asks the UI adapter only
 * what a name beside its value, a group and a list look like in its kit.
 *
 * It shows what a table cannot. A table has one line for each record, so a
 * list and a group that may be absent have no column; here a record has the
 * whole component, so a group is drawn under its own name and a list item by
 * item. A value is the same text in both, because both read it through
 * `cellOf`.
 *
 * Like the table, the component draws and nothing else. It is handed a record
 * and has no idea where it came from: a page that already holds the row and
 * one that fetched it by its key use the same component.
 */

export type DetailsInput = Readonly<{
  /** The entity's name, which the component's is built on: `Order`. */
  name: string;
  /** One of them, as it is said mid-sentence: `order`, `purchase order`. */
  noun: string;
  /** The record's fields, the server's own among them: this is of what is stored. */
  fields: readonly FieldNode[];
  /**
   * The type of one record and the module it is imported from. `wire` says it
   * has been through JSON on its way, so every date is ISO text whatever the
   * schema's own type for it.
   */
  record: Readonly<{ type: string; from: string; wire: boolean }>;
}>;

export type AssembledDetails = Readonly<{
  /** Name of the component, and of the file that holds it. */
  componentName: string;
  module: ComponentModule;
  /** Every identifier the module may reference, and where it comes from. */
  imports: ImportMap;
  /**
   * The fields that are not shown, and why. Reported, and written into the
   * component's own comment: a record drawn without one of its fields would
   * otherwise read as a record that did not have it.
   */
  omitted: readonly Readonly<{ field: FieldNode; reason: string }>[];
}>;

const RECORD = "record";

/** What stands for a value, or a group, that is not there. A word, since there is no heading row to leave a gap under. */
const ABSENT = "Not set";

/** What stands under a list's name where the list is empty. */
const NONE = "None";

type Omitted = AssembledDetails["omitted"][number];

/** What walking some fields came to: the parts to draw, the date formats they use, and what was left out. */
type Walked = Readonly<{
  parts: readonly DetailsPart[];
  formats: readonly DateFormat[];
  omitted: readonly Omitted[];
}>;

const NOTHING: Walked = { parts: [], formats: [], omitted: [] };

const together = (walks: readonly Walked[]): Walked =>
  walks.reduce(
    (all, walk) => ({
      parts: [...all.parts, ...walk.parts],
      formats: [...all.formats, ...walk.formats],
      omitted: [...all.omitted, ...walk.omitted],
    }),
    NOTHING,
  );

/**
 * Entries that follow one another are one part. Fields are walked in the
 * schema's order, and a run of plain values between two groups is one block
 * of names and values, not one block for each.
 */
const merged = (parts: readonly DetailsPart[]): readonly DetailsPart[] =>
  parts.reduce<readonly DetailsPart[]>((out, part) => {
    const last = out[out.length - 1];

    return part.kind === "entries" && last?.kind === "entries"
      ? [...out.slice(0, -1), { kind: "entries", entries: [...last.entries, ...part.entries] }]
      : [...out, part];
  }, []);

/** The name an item of a list at this depth is bound to. Each list inside another needs one of its own. */
const itemAt = (depth: number): string => (depth === 0 ? "item" : `item${depth + 1}`);

const indexAt = (depth: number): string => (depth === 0 ? "index" : `index${depth + 1}`);

const omit = (field: FieldNode, reason: string): Walked => ({
  ...NOTHING,
  omitted: [{ field, reason }],
});

/**
 * Why a list is not shown, from what it is a list of. The `default` arm is
 * the shapes that never reach here: a group is drawn, and a value with a line
 * of its own is too.
 */
const listReason = (of: FieldShape): string => {
  switch (of.kind) {
    case "array":
      return "a list of lists";
    case "union":
      return "a list of things of several shapes";
    case "file":
      return "a list of files";
    case "unsupported":
      return `a list of something unreadable: ${of.reason}`;
    case "string":
      return "a list of secrets";
    default:
      return "a list of something with no line of text to show";
  }
};

/**
 * A list, item by item. What an item is decides how: a line of text for a
 * value that has one, parts of its own for a group. A list of lists, of
 * unions or of files has no way to be drawn yet, and is reported.
 */
const listOf = (
  field: FieldNode,
  of: FieldShape,
  access: Expr,
  wire: boolean,
  depth: number,
): Walked => {
  const item = itemAt(depth);
  // An absent list and an empty one are told apart by nobody reading a record.
  const items = absent(field, access) === undefined ? access : binary("??", access, array([]));
  const part = (each: Extract<DetailsPart, { kind: "list" }>["each"]): DetailsPart => ({
    kind: "list",
    heading: field.label,
    items,
    item,
    index: indexAt(depth),
    each,
  });

  if (of.kind === "object") {
    const inside = walk(of.fields, ref(item), wire, depth + 1);

    return { ...inside, parts: [part({ kind: "parts", parts: inside.parts })] };
  }

  // An item is always there: a list holds no gaps. So the field it is read as
  // is neither optional nor nullable, whatever the list itself is.
  const line = cellOf({ ...field, shape: of, optional: false, nullable: false }, ref(item), wire);

  return line === undefined
    ? omit(field, listReason(of))
    : {
        parts: [part({ kind: "value", value: line.cell })],
        formats: line.format === undefined ? [] : [line.format],
        omitted: [],
      };
};

/** Every field as a part, or as an omission with its reason, in the schema's order. */
const walk = (fields: readonly FieldNode[], holder: Expr, wire: boolean, depth: number): Walked => {
  const walked = together(
    fields.map((field): Walked => {
      const access = member(holder, lastSegment(field));
      const line = cellOf(field, access, wire, ABSENT);

      if (line !== undefined) {
        return {
          parts: [{ kind: "entries", entries: [{ term: field.label, value: line.cell }] }],
          formats: line.format === undefined ? [] : [line.format],
          omitted: [],
        };
      }

      // No `default` that draws: what is left is what has no line of its own,
      // and each of those is drawn its own way or said to be left out.
      switch (field.shape.kind) {
        case "object": {
          const inside = walk(field.shape.fields, access, wire, depth);
          const missing = absent(field, access);

          return {
            ...inside,
            parts: [
              {
                kind: "group",
                heading: field.label,
                ...(missing === undefined
                  ? {}
                  : // Both ways of not being there are ruled out in one test,
                    // which is also what tells the compiler the parts below
                    // read something that is there.
                    {
                      present: [
                        ...(field.optional ? [binary("!==", access, undefinedExpr)] : []),
                        ...(field.nullable ? [binary("!==", access, lit(null))] : []),
                      ].reduce((all, test) => binary("&&", all, test)),
                    }),
                parts: inside.parts,
              },
            ],
          };
        }
        case "array":
          return listOf(field, field.shape.of, access, wire, depth);
        default:
          return omit(field, reasonFor(field));
      }
    }),
  );

  return { ...walked, parts: merged(walked.parts) };
};

const docOf = (noun: string, omitted: readonly Omitted[]): string =>
  [
    `One ${noun}, read on its own: each field's name beside what it holds, a group under its own name, and a list item by item. It draws the record it is handed and nothing else. Where that record came from, and what may be done with it, are whoever draws this one's to decide.`,
    ...(omitted.length === 0
      ? []
      : [
          `Not shown: ${omitted
            .map((entry) => `${entry.field.path.join(".")} (${entry.reason})`)
            .join(", ")}.`,
        ]),
  ].join(" ");

export const assembleDetails = (input: DetailsInput, ui: UiAdapter): AssembledDetails => {
  const componentName = `${input.name}Details`;
  const walked = walk(input.fields, ref(RECORD), input.record.wire, 0);
  const record = input.record.type;

  const root: ComponentIR = {
    name: componentName,
    doc: docOf(input.noun, walked.omitted),
    props: [
      {
        name: RECORD,
        type: record,
        uses: [record],
        optional: false,
        doc: `The ${input.noun} to show, as the client hands one back.`,
      },
    ],
    setup: dateFormatSetup(walked.formats),
    root: ui.details({ parts: walked.parts, absent: ABSENT, none: NONE }),
  };

  return {
    componentName,
    module: { name: componentName, components: [root] },
    imports: { ...ui.imports, [record]: { from: input.record.from, typeOnly: true } },
    omitted: walked.omitted,
  };
};
