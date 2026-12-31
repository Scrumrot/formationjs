import type { DetailsPart, UiAdapter } from "./adapters.js";
import type { AlternativeField, ListField, VariantField } from "./bindings.js";
import { alternativeFieldOf, rowField, variantFieldOf } from "./bindings.js";
import type { DateFormat } from "./cell.js";
import { absent, cellOf, dateFormatSetup, lastSegment, madeKey, reasonFor } from "./cell.js";
import type { ComponentIR, ComponentModule, Expr, ImportMap } from "./component-ir.js";
import {
  array,
  binary,
  call,
  lit,
  member,
  object,
  ref,
  text,
  undefinedExpr,
  when,
} from "./component-ir.js";
import type { FieldNode, FieldShape, StringFormat } from "./form-ir.js";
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
 * A value that may have one of several shapes is drawn as the one it has, and
 * read by the readers the form's picker is made with (`variantFieldOf`,
 * `alternativeFieldOf`): what somebody could fill in, somebody can read back.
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
  /**
   * The field a record is found by. Where it is a key the service makes (see
   * `madeKey`), nobody chose the fields (`shown`) and no section names it, it
   * is left out, as a table leaves its column out: it was the first line of
   * every record's page, 36 characters over whatever the record is about. The
   * page's address still has it. Absent, nothing is left out for being a key.
   */
  key?: string;
  /**
   * Whether a field that holds nothing is left out, its name with it, in
   * place of being shown as not set. For the whole record, down to what is in
   * its groups and lists: see `heldIn` for what holding nothing is.
   */
  hideBlank?: boolean;
  /**
   * Set for a record drawn among others of its kind, one under another (a stream).
   * What it says beside its first words is then only what sets it apart: blanks are
   * left out whatever `hideBlank` says, and so is a switch that is off where off is
   * what the schema starts it as. A record with nothing left to say is drawn as
   * nothing. `without` is the fields one of which may be the same on all of them: the
   * component then takes `without`, the name of that one, and leaves it out.
   */
  among?: Readonly<{ without: readonly string[] }>;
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

const allOf = (tests: readonly Expr[]): Expr | undefined =>
  tests.length === 0 ? undefined : tests.reduce((all, test) => binary("&&", all, test));

const anyOf = (tests: readonly Expr[]): Expr | undefined =>
  tests.length === 0 ? undefined : tests.reduce((any, test) => binary("||", any, test));

/** Both ways of not being there ruled out, spelled so that TypeScript narrows on it. */
const thereTests = (field: FieldNode, access: Expr): readonly Expr[] => [
  ...(field.optional ? [binary("!==", access, undefinedExpr)] : []),
  ...(field.nullable ? [binary("!==", access, lit(null))] : []),
];

/** The formats a validator holds text to, and that no empty text has. The rest say how it is typed. */
const NEVER_EMPTY: readonly StringFormat[] = ["email", "url", "uuid"];

/**
 * When a field holds something, for a record that leaves out what does not.
 * `undefined` for one that always does, by what its schema says.
 *
 * Nothing is: no value, `null`, text with no characters in it, a list with no
 * rows, and a group with nothing in it that would be drawn. A switch that is
 * off and a zero are values, and somebody's answer: they are shown. `inside`
 * is what is drawn of a group.
 */
export const heldIn = (
  field: FieldNode,
  access: Expr,
  inside: readonly DetailsPart[] = [],
): Expr | undefined => {
  const { shape } = field;
  // Only text its schema lets be empty is asked about: a title of at least
  // one character is never "", and nor is a UUID.
  const mayBeEmpty =
    shape.kind === "string" &&
    (shape.format === undefined || !NEVER_EMPTY.includes(shape.format)) &&
    (shape.min?.value ?? 0) === 0;
  const within = shape.kind === "object" ? anyShown(inside) : undefined;

  return allOf([
    ...thereTests(field, access),
    ...(mayBeEmpty ? [binary("!==", access, lit(""))] : []),
    ...(shape.kind === "array" ? [binary("!==", member(access, "length"), lit(0))] : []),
    ...(within === undefined ? [] : [within]),
  ]);
};

/** When a part is drawn, where that is ever in question. */
const shownWhen = (part: DetailsPart): Expr | undefined => {
  switch (part.kind) {
    case "held":
      return part.present;
    case "entries": {
      const tests = part.entries.flatMap(({ present }) => (present === undefined ? [] : [present]));

      return tests.length < part.entries.length ? undefined : anyOf(tests);
    }
    case "group":
    case "list":
      return undefined;
  }
};

/** When any of some parts is drawn: `undefined` where one always is, or where there are none. */
const anyShown = (parts: readonly DetailsPart[]): Expr | undefined => {
  const tests = parts.flatMap((part) => {
    const test = shownWhen(part);

    return test === undefined ? [] : [test];
  });

  return tests.length < parts.length ? undefined : anyOf(tests);
};

/**
 * When any of some parts is drawn, for a record that leaves out its blanks.
 * One that shows them has parts on a condition too, one for each shape a
 * value may have, and there it is never in question that something is drawn.
 */
const blankable = (parts: readonly DetailsPart[], hides: boolean): Expr | undefined =>
  hides ? anyShown(parts) : undefined;

/** A field as it is once it is known to hold something, which is how it is drawn there. */
const asHeld = (field: FieldNode): FieldNode => ({ ...field, optional: false, nullable: false });

/** A part on one more condition, asked before whatever condition it has of its own. */
const heldOn = (test: Expr, part: DetailsPart): DetailsPart =>
  part.kind === "held"
    ? { kind: "held", present: binary("&&", test, part.present), part: part.part }
    : { kind: "held", present: test, part };

const heldPart = (present: Expr | undefined, part: DetailsPart): DetailsPart =>
  present === undefined ? part : { kind: "held", present, part };

/**
 * A run of values every one of which may be left out is left out whole where
 * they all are: a description list with nothing in it is still announced as
 * one. Of a run of one, the run's own condition is the value's.
 */
const settled = (part: DetailsPart): DetailsPart => {
  const present = part.kind === "entries" ? shownWhen(part) : undefined;

  return part.kind !== "entries" || present === undefined
    ? part
    : heldPart(
        present,
        part.entries.length > 1
          ? part
          : {
              kind: "entries",
              entries: part.entries.map(({ term, value, content }) => ({
                term,
                value,
                ...(content === undefined ? {} : { content }),
              })),
            },
      );
};

/** What walking some fields came to, where nothing more is to be joined to it. */
const whole = (walked: Walked): Walked => ({ ...walked, parts: walked.parts.map(settled) });

/**
 * The parts under a heading that is only drawn where one of them is. Where
 * there is one, the heading's condition is its own, and is not asked twice.
 */
const underHeld = (parts: readonly DetailsPart[]): readonly DetailsPart[] => {
  const [only] = parts;

  return parts.length === 1 && only?.kind === "held" ? [only.part] : parts;
};

const omit = (field: FieldNode, reason: string): Walked => ({
  ...NOTHING,
  omitted: [{ field, reason }],
});

/**
 * A group none of whose fields can be shown, or a list of such groups, in a
 * record that leaves out what is blank. It is left out as well: its heading
 * would stand over nothing, for a record that has it and for one that has not,
 * and nothing in the record says which. Named as not shown beside whichever of
 * its fields are, since a reader who looks for the heading looks for its name.
 *
 * A record that shows what is blank draws the heading, as it always has.
 */
const nothingUnder = (field: FieldNode, inside: Walked): Walked =>
  together([omit(field, NOTHING_UNDER[field.shape.kind === "array" ? "list" : "group"]), inside]);

const NOTHING_UNDER: Readonly<Record<"group" | "list", string>> = {
  group: "a group with nothing in it that can be shown",
  list: "a list of groups with nothing in them that can be shown",
};

/**
 * Why a list is not shown, from what it is a list of. The `default` arm is
 * the shapes that never reach here: a group is drawn, and a value with a line
 * of its own is too. A union that reaches here is one no form can draw either.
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
 * The parts of a value a property tells the shape of: for each shape, which
 * one it is and then that shape's fields, all of it on the property holding
 * that shape's word. Nothing is read outside its own test, which is also what
 * tells the compiler that the value has the field.
 *
 * Which shape it is, is said first and in the form's words. Two shapes may
 * have the same fields, and one may have none, and the fields alone would
 * then not say it.
 */
const shapesOf = (
  { discriminator, variants }: VariantField,
  access: Expr,
  wire: boolean,
  depth: number,
  hides: boolean,
): Walked => {
  const walked = together(
    variants.map((variant): Walked => {
      const named: DetailsPart = {
        kind: "entries",
        entries: [
          {
            term: variant.discriminatorLabel,
            value: lit(variant.label),
            content: text(variant.label),
          },
        ],
      };
      const fields = walk(variant.fields, access, wire, depth, hides);
      const inside = whole({ ...fields, parts: merged([named, ...fields.parts]) });
      const test = binary("===", member(access, discriminator), lit(variant.tag));

      return { ...inside, parts: inside.parts.map((part) => heldOn(test, part)) };
    }),
  );

  // A field two shapes both have is at one path, and is left out once.
  return {
    ...walked,
    omitted: walked.omitted.filter(
      (entry, place, all) =>
        all.findIndex(
          (other) =>
            other.reason === entry.reason &&
            other.field.path.join(".") === entry.field.path.join("."),
        ) === place,
    ),
  };
};

/**
 * A value that is a word or a list: the word beside the field's name, or the
 * list under it. A list the schema gave a name of its own is under both, the
 * field's and then the list's, since two fields may each hold a list of one
 * name ("Named roles", under who may read and under who may write).
 *
 * One whose list cannot be drawn is left out whole. Drawn for its words
 * alone, a record that holds the list would read as one that holds nothing.
 */
const wordOrListOf = (
  { field, words, list }: AlternativeField,
  access: Expr,
  wire: boolean,
  depth: number,
  hides: boolean,
): Walked => {
  const listed = listOf(list, access, wire, depth, hides);

  if (listed.parts.length === 0) return listed;

  const isList = call(ref("Array.isArray"), [access]);
  const word = cellOf(
    { ...(hides ? asHeld(field) : field), shape: { kind: "enum", options: words } },
    access,
    wire,
    ABSENT,
  );
  const underName = (part: DetailsPart): DetailsPart =>
    list.label === field.label
      ? part
      : part.kind === "held"
        ? { ...part, part: underName(part.part) }
        : { kind: "group", heading: field.label, parts: [part] };

  return {
    ...listed,
    parts: [
      ...(word === undefined
        ? []
        : [
            {
              kind: "entries" as const,
              entries: [
                {
                  term: field.label,
                  value: word.cell,
                  // Neither a word nor a list is not a list: where blanks are
                  // shown, the word's place is where "not set" is said.
                  present: (hides ? thereTests(field, access) : []).reduceRight<Expr>(
                    (rest, test) => binary("&&", test, rest),
                    binary("===", isList, lit(false)),
                  ),
                },
              ],
            },
          ]),
      ...listed.parts.map((part) => heldOn(isList, underName(part))),
    ],
  };
};

/**
 * A list, item by item. What an item is decides how: a line of text for a
 * value that has one, parts of its own for a group and for a value of one of
 * several shapes. A list of lists or of files has no way to be drawn yet, and
 * is reported.
 */
const listOf = (
  field: ListField,
  access: Expr,
  wire: boolean,
  depth: number,
  hides: boolean,
): Walked => {
  const { of } = field.shape;
  const item = itemAt(depth);
  // An absent list and an empty one are told apart by nobody reading a record.
  const items =
    hides || absent(field, access) === undefined ? access : binary("??", access, array([]));
  const part = (each: Extract<DetailsPart, { kind: "list" }>["each"]): DetailsPart =>
    heldPart(hides ? heldIn(field, access) : undefined, {
      kind: "list",
      heading: field.label,
      items,
      ...(hides ? { filled: true as const } : {}),
      item,
      index: indexAt(depth),
      each,
    });

  const inParts = (inside: Walked, present: Expr | undefined): Walked => ({
    ...inside,
    parts: [
      part({
        kind: "parts",
        parts: inside.parts,
        ...(present === undefined ? {} : { present }),
      }),
    ],
  });

  if (of.kind === "object") {
    const inside = whole(walk(of.fields, ref(item), wire, depth + 1, hides));

    return hides && inside.parts.length === 0
      ? nothingUnder(field, inside)
      : inParts(
          { ...inside, parts: hides ? underHeld(inside.parts) : inside.parts },
          blankable(inside.parts, hides),
        );
  }

  // The item as a field of its own, called what the form's row is called.
  const row = rowField(field);
  const variants = variantFieldOf(row);

  // Never blank, whatever it holds: which shape it is, is something to say.
  if (variants !== undefined) {
    return inParts(shapesOf(variants, ref(item), wire, depth + 1, hides), undefined);
  }

  const alternative = alternativeFieldOf(row);

  if (alternative !== undefined) {
    const inside = whole(wordOrListOf(alternative, ref(item), wire, depth + 1, hides));

    return inside.parts.length === 0 ? inside : inParts(inside, blankable(inside.parts, hides));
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
type Pointing = Readonly<{
  fields: readonly FieldNode[];
  component: string;
  /** What else is asked before a top-level field is drawn, in a record among others. */
  also?: (field: FieldNode, access: Expr) => readonly Expr[];
}>;

const NOT_POINTING: Pointing = { fields: [], component: "" };

/** Every field as a part, or as an omission with its reason, in the schema's order. */
const walk = (
  fields: readonly FieldNode[],
  holder: Expr,
  wire: boolean,
  depth: number,
  hides: boolean,
  pointing: Pointing = NOT_POINTING,
): Walked => {
  const walked = together(
    fields.map((field): Walked => {
      const access = member(holder, lastSegment(field));
      // Left out where it is blank, a value is only ever drawn as one.
      const drawn = hides ? asHeld(field) : field;
      const line = cellOf(drawn, access, wire, ABSENT);

      if (line !== undefined) {
        const present = hides
          ? allOf([
              ...(pointing.also?.(field, access) ?? []),
              ...[heldIn(field, access)].flatMap((test) => (test === undefined ? [] : [test])),
            ])
          : undefined;

        return {
          parts: [
            {
              kind: "entries",
              entries: [
                {
                  term: field.label,
                  value: line.cell,
                  ...(pointing.fields.includes(field)
                    ? { content: relatedContent(drawn, access, line.cell, pointing.component) }
                    : {}),
                  ...(present === undefined ? {} : { present }),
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
          const inside = whole(walk(field.shape.fields, access, wire, depth, hides));

          if (hides && inside.parts.length === 0) return nothingUnder(field, inside);

          // Both ways of not being there are ruled out in one test, which is
          // also what tells the compiler the parts below read something that
          // is there.
          const there = hides ? undefined : allOf(thereTests(field, access));

          return {
            ...inside,
            parts: [
              heldPart(hides ? heldIn(field, access, inside.parts) : undefined, {
                kind: "group",
                heading: field.label,
                ...(there === undefined ? {} : { present: there }),
                parts: hides ? underHeld(inside.parts) : inside.parts,
              }),
            ],
          };
        }
        case "array":
          return listOf({ ...field, shape: field.shape }, access, wire, depth, hides);
        case "union": {
          const variants = variantFieldOf(field);
          const alternative = alternativeFieldOf(field);

          if (alternative !== undefined) {
            return wordOrListOf(alternative, access, wire, depth, hides);
          }

          // Told apart by nothing, it has no picker in the form either.
          if (variants === undefined) return omit(field, reasonFor(field));

          const there = allOf(thereTests(field, access));
          const inside = shapesOf(variants, access, wire, depth, hides);

          return {
            ...inside,
            parts: [
              // One that is there always says which shape it is, so its being
              // there is all that is asked before its name is drawn.
              heldPart(hides ? there : undefined, {
                kind: "group",
                heading: field.label,
                ...(hides || there === undefined ? {} : { present: there }),
                parts: inside.parts,
              }),
            ],
          };
        }
        default:
          return omit(field, reasonFor(field));
      }
    }),
  );

  // Not settled here: a run at the end of one untitled section may yet be
  // joined to the run that begins the next. Whoever has the whole of a run
  // settles it.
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
  const hides = input.hideBlank === true;
  const named = sections.flatMap((section) => section.fields);
  const walkOf = (fields: readonly FieldNode[]): Walked =>
    walk(fields, ref(RECORD), input.record.wire, 0, hides, pointing);
  const walked = together([
    ...sections.map((section): Walked => {
      const inside = walkOf(
        section.fields.flatMap((name) =>
          input.fields.filter((field) => lastSegment(field) === name),
        ),
      );

      return section.title === undefined || inside.parts.length === 0
        ? inside
        : {
            ...inside,
            parts: [
              // A title over nothing goes with what was under it.
              heldPart(blankable(inside.parts, hides), {
                kind: "group",
                heading: section.title,
                parts: hides ? underHeld(inside.parts.map(settled)) : inside.parts.map(settled),
              }),
            ],
          };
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
 * reported. Except in a record that leaves out its blanks (`hides`): there a
 * group with nothing to show is never drawn, and a choice of nothing else
 * would be a record that shows nothing whatever it holds.
 */
export const detailFields = (
  fields: readonly FieldNode[],
  wire: boolean,
  hides = false,
): readonly string[] =>
  fields
    .filter((field) => walk([field], ref(RECORD), wire, 0, hides).parts.length > 0)
    .map(lastSegment);

/** The key a record's page leaves out: see `DetailsInput.key`. */
const keptBack = (input: DetailsInput): FieldNode | undefined => {
  const { key } = input;

  if (key === undefined || input.shown !== undefined) return undefined;

  const made = input.fields.find((field) => madeKey(field, key));
  const named = (input.sections ?? []).some((section) => section.fields.includes(key));
  const others = input.fields.filter((field) => field !== made);

  // Only in a record that has something else to show: one that is its key is shown as that.
  return made !== undefined &&
    !named &&
    detailFields(others, input.record.wire, input.hideBlank === true).length > 0
    ? made
    : undefined;
};

/** `fields` as a choice of them has them: those named, in the order named. */
const chosen = (
  fields: readonly FieldNode[],
  shown: readonly string[] | undefined,
): readonly FieldNode[] =>
  shown === undefined
    ? fields
    : shown.flatMap((name) => fields.filter((field) => lastSegment(field) === name));

const docOf = (
  noun: string,
  omitted: readonly Omitted[],
  hides: boolean,
  among: boolean,
  back: FieldNode | undefined,
): string =>
  [
    among
      ? `What one ${noun} holds beside its first words, drawn among the others: each field's name beside its value, and only what sets it apart.`
      : `One ${noun}, read on its own: each field's name beside what it holds, a group under its own name, and a list item by item. It draws the record it is handed and nothing else. Where that record came from, and what may be done with it, are whoever draws this one's to decide.`,
    ...(hides ? ["A field that holds nothing is left out, and its name with it."] : []),
    ...(omitted.length === 0
      ? []
      : [
          `Not shown: ${omitted
            .map((entry) => `${entry.field.path.join(".")} (${entry.reason})`)
            .join(", ")}.`,
        ]),
    // For whoever reads the file and wonders where the key went.
    ...(back === undefined
      ? []
      : [
          `Not shown: ${back.path.join(".")}, the key the service makes. Name it in the resource's "layout" (under "details") to have it shown.`,
        ]),
  ].join(" ");

/** Name of the prop that says which field the records it is drawn among all share. */
const WITHOUT = "without";
/**
 * And of what it comes to for each of them. Worked out before anything is drawn: two of
 * the comparisons beside each other are one the compiler can tell is never true.
 */
const SAYS = "says";

/** What a record among others asks of a field before it is drawn: see `DetailsInput.among`. */
const amongTests =
  (among: NonNullable<DetailsInput["among"]>) =>
  (field: FieldNode, access: Expr): readonly Expr[] => [
    ...(among.without.includes(lastSegment(field)) ? [member(ref(SAYS), lastSegment(field))] : []),
    ...(field.shape.kind === "boolean" && field.defaultValue === false
      ? [binary("===", access, lit(true))]
      : []),
  ];

export const assembleDetails = (input: DetailsInput, ui: UiAdapter): AssembledDetails => {
  const componentName = `${input.name}Details`;
  const pointed = `${componentName}Related`;
  const back = keptBack(input);
  const held =
    back === undefined
      ? input
      : { ...input, fields: input.fields.filter((field) => field !== back) };
  const fields = chosen(held.fields, input.shown);
  const pointing = relatedFields(fields, input.related).filter(
    // One with no line of its own is not shown at all, let alone as a record.
    (field) =>
      cellOf(field, member(ref(RECORD), lastSegment(field)), input.record.wire) !== undefined,
  );
  const { among } = input;
  const shownAs: Pointing = {
    fields: pointing,
    component: pointed,
    ...(among === undefined ? {} : { also: amongTests(among) }),
  };
  const hides = input.hideBlank === true || among !== undefined;
  const walked = whole(
    input.sections === undefined || input.shown !== undefined
      ? walk(fields, ref(RECORD), input.record.wire, 0, hides, shownAs)
      : walkSections(held, input.sections, shownAs),
  );
  const present = blankable(walked.parts, hides);
  const record = input.record.type;
  const related = pointing.length > 0;
  const without = (among?.without ?? []).filter((name) =>
    fields.some((field) => lastSegment(field) === name),
  );
  const drawn = ui.details({
    parts: walked.parts,
    absent: ABSENT,
    none: NONE,
    ...(present === undefined || among !== undefined
      ? {}
      : {
          blank: {
            when: binary("===", present, lit(false)),
            words: `Nothing in this ${input.noun} is filled in.`,
          },
        }),
  });

  const root: ComponentIR = {
    name: componentName,
    doc: docOf(input.noun, walked.omitted, hides, among !== undefined, back),
    props: [
      {
        name: RECORD,
        type: record,
        uses: [record],
        optional: false,
        doc: `The ${input.noun} to show, as the client hands one back.`,
      },
      ...(related ? [relatedProp(pointing, input.noun)] : []),
      ...(without.length === 0
        ? []
        : [
            {
              name: WITHOUT,
              type: `${without.map((name) => JSON.stringify(name)).join(" | ")} | undefined`,
              optional: true,
              doc: `The field that is the same on every ${input.noun} this one is drawn among, which is left out.`,
            },
          ]),
    ],
    setup: [
      ...(without.length === 0
        ? []
        : [
            {
              name: SAYS,
              init: object(
                Object.fromEntries(
                  without.map((name) => [name, binary("!==", ref(WITHOUT), lit(name))]),
                ),
              ),
            },
          ]),
      ...dateFormatSetup(walked.formats),
    ],
    root: among === undefined || present === undefined ? drawn : when(present, drawn),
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
