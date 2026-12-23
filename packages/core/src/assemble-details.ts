import type { DetailsPart, UiAdapter } from "./adapters.js";
import type { DateFormat } from "./cell.js";
import { absent, cellOf, dateFormatSetup, lastSegment, reasonFor } from "./cell.js";
import type { ComponentIR, ComponentModule, Expr, ImportMap } from "./component-ir.js";
import { array, binary, lit, member, ref, undefinedExpr } from "./component-ir.js";
import type { FieldNode, FieldShape } from "./form-ir.js";
import { pointedComponent, relatedContent, relatedFields, relatedProp } from "./related.js";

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
  /**
   * The top-level fields that point at another resource's record and are
   * shown as that record where the component is told what it is (`related`,
   * a prop it then takes). Absent or empty, it takes no such prop.
   */
  related?: readonly string[];
  /**
   * The sections the record's form is laid out in, where it was given a
   * layout: a title, where one has it, and the top-level fields in it, by
   * name. The record is then read in the same sections, each under its
   * title, so that somebody who filled the form in finds a value where they
   * typed it. A field no section names comes after them, in the schema's
   * order, and those are more here than in the form: what the server fills
   * in is in no form. Absent, every field is in the schema's order.
   */
  sections?: readonly Readonly<{ title?: string; fields: readonly string[] }>[];
  /**
   * The top-level fields that are shown, by name, in the order they are
   * shown: a layout's choice. A field not named is not shown, and is not said
   * to have been left out, since leaving it out is what naming the others
   * means. Each named has to be one `detailFields` lists. It stands in place
   * of `sections`: a record's own choice of fields is not the form's.
   * Absent, every field is shown.
   */
  shown?: readonly string[];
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
  /**
   * The fields shown as the record they point at. Where there are none the
   * component takes no `related`, and whatever draws it must hand it none.
   */
  related: readonly string[];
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

/**
 * The fields shown as the record they point at, and the component that draws
 * one. Only ever top-level fields: a field inside a nested value cannot point.
 */
type Pointing = Readonly<{ fields: readonly FieldNode[]; component: string }>;

const NOT_POINTING: Pointing = { fields: [], component: "" };

/** Every field as a part, or as an omission with its reason, in the schema's order. */
const walk = (
  fields: readonly FieldNode[],
  holder: Expr,
  wire: boolean,
  depth: number,
  pointing: Pointing = NOT_POINTING,
): Walked => {
  const walked = together(
    fields.map((field): Walked => {
      const access = member(holder, lastSegment(field));
      const line = cellOf(field, access, wire, ABSENT);

      if (line !== undefined) {
        return {
          parts: [
            {
              kind: "entries",
              entries: [
                {
                  term: field.label,
                  value: line.cell,
                  ...(pointing.fields.includes(field)
                    ? { content: relatedContent(field, access, line.cell, pointing.component) }
                    : {}),
                },
              ],
            },
          ],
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

/**
 * The record's fields in the sections its form has. A titled section is a
 * group, which is what a kit already draws a name over some fields as, and
 * one with no title is its fields where they stand. Then the fields no
 * section names.
 */
const walkSections = (
  input: DetailsInput,
  sections: NonNullable<DetailsInput["sections"]>,
  pointing: Pointing,
): Walked => {
  const named = sections.flatMap((section) => section.fields);
  const walkOf = (fields: readonly FieldNode[]): Walked =>
    walk(fields, ref(RECORD), input.record.wire, 0, pointing);
  const walked = together([
    ...sections.map((section): Walked => {
      const inside = walkOf(
        section.fields.flatMap((name) =>
          input.fields.filter((field) => lastSegment(field) === name),
        ),
      );

      return section.title === undefined || inside.parts.length === 0
        ? inside
        : { ...inside, parts: [{ kind: "group", heading: section.title, parts: inside.parts }] };
    }),
    walkOf(input.fields.filter((field) => !named.includes(lastSegment(field)))),
  ]);

  // Two sections with no title, one after the other, are one run of values.
  return { ...walked, parts: merged(walked.parts) };
};

/**
 * The top-level fields a record read on its own can show, by name, in the
 * schema's order. For whoever reads a choice of them from a file, to refuse
 * a name that is none of these and say which there are. A group is one of
 * them whatever is in it: its name is drawn, and what is missing under it is
 * reported.
 */
export const detailFields = (fields: readonly FieldNode[], wire: boolean): readonly string[] =>
  fields.filter((field) => walk([field], ref(RECORD), wire, 0).parts.length > 0).map(lastSegment);

/** `fields` as a choice of them has them: those named, in the order named. */
const chosen = (
  fields: readonly FieldNode[],
  shown: readonly string[] | undefined,
): readonly FieldNode[] =>
  shown === undefined
    ? fields
    : shown.flatMap((name) => fields.filter((field) => lastSegment(field) === name));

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
  const pointed = `${componentName}Related`;
  const fields = chosen(input.fields, input.shown);
  const pointing = relatedFields(fields, input.related).filter(
    // One with no line of its own is not shown at all, let alone as a record.
    (field) =>
      cellOf(field, member(ref(RECORD), lastSegment(field)), input.record.wire) !== undefined,
  );
  const shownAs: Pointing = { fields: pointing, component: pointed };
  const walked =
    input.sections === undefined || input.shown !== undefined
      ? walk(fields, ref(RECORD), input.record.wire, 0, shownAs)
      : walkSections(input, input.sections, shownAs);
  const record = input.record.type;
  const related = pointing.length > 0;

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
      ...(related ? [relatedProp(pointing, input.noun)] : []),
    ],
    setup: dateFormatSetup(walked.formats),
    root: ui.details({ parts: walked.parts, absent: ABSENT, none: NONE }),
  };

  return {
    componentName,
    module: {
      name: componentName,
      components: related ? [pointedComponent(pointed, ui), root] : [root],
    },
    imports: {
      ...ui.imports,
      [record]: { from: input.record.from, typeOnly: true },
      ...(related ? { MouseEvent: { from: "react", typeOnly: true } } : {}),
    },
    omitted: walked.omitted,
    related: pointing.map(lastSegment),
  };
};
