import type { FieldNode, StateAdapterInput } from "@formationjs/core";
import {
  alternativeFieldOf,
  isListField,
  jsonText,
  pathPattern,
  rowField,
  variantFieldOf,
} from "@formationjs/core";

import { section } from "./emit.js";
import type { BlankPolicy } from "./values.js";
import { emptyOf } from "./values.js";

/**
 * What a form checks and hands over, where that is not what it holds.
 *
 * A form holds a value for every field it draws, so a section of it is always
 * there: an object of blanks before anybody has typed. The schema may say the
 * section can be left out, and that is not the same thing. Checked as held, a
 * blank section is a section, and whatever it requires is required: an
 * optional address with a required street made the street required of
 * everybody, and a form nobody could submit without one. The schema took a
 * value with no address and the form could not produce it.
 *
 * So what is checked is the values with every such part left out while it
 * holds nothing: the one reading of "optional" a form can give without a
 * control of its own for "this section, or none". Once anything in the
 * section is filled in, it is there, and what it requires is required.
 *
 * Every state adapter writes this the same way, as a schema that does the
 * leaving out before it checks, and uses it wherever it used the schema. The
 * schema's own module is not touched: a server that validates with it has to
 * go on refusing an empty section somebody actually sent.
 */

/**
 * Whether a field is a part the schema lets be left out and a blank form
 * cannot leave blank.
 *
 * A section always is: blank, it is still an object. A list is only where the
 * schema wants a row in it. An empty list is otherwise a value like any
 * other, and the one a form sends to say "none of them": on a record being
 * edited, leaving it out instead would be the difference between clearing a
 * list and not touching it.
 */
const mayBeLeftOut = (field: FieldNode): boolean =>
  (field.optional || field.nullable) &&
  (field.shape.kind === "object" ||
    (field.shape.kind === "array" && (field.shape.min?.value ?? 0) > 0));

/**
 * A field and every field under it: through sections, rows, and the branches
 * of a union. Of a word or a list, that is the list's rows: the list itself
 * is the union's own value, at the union's own path, and is not a second
 * field there.
 */
const everyField = (field: FieldNode): readonly FieldNode[] =>
  everyPlaced(field).map((placed) => placed.field);

/**
 * A field, with the branch of a union it is declared in, where it is in one:
 * straight in it, or further down, in a section or a row of the branch's.
 *
 * Further down too, because that is where two branches differ as often as
 * not: a pickup's `shipping.address` that may be left out beside a
 * delivery's that may not. Kept only for a branch's own fields, such an
 * address was asked of neither branch, and what it requires was required of
 * a pickup.
 */
type Placed = Readonly<{ field: FieldNode; branch?: Branch }>;

/**
 * Which union, by its path pattern, the property that says which branch it is
 * in, and what that says of this one.
 */
type Branch = Readonly<{ under: string; tag: string; is: string | number }>;

const everyPlaced = (field: FieldNode, branch?: Branch): readonly Placed[] => {
  const variant = variantFieldOf(field);
  const alternative = alternativeFieldOf(field);

  return [
    { field, ...(branch === undefined ? {} : { branch }) },
    ...(field.shape.kind === "object"
      ? field.shape.fields.flatMap((child) => everyPlaced(child, branch))
      : isListField(field)
        ? everyPlaced(rowField(field), branch)
        : variant !== undefined
          ? variant.variants.flatMap((one) =>
              one.fields.flatMap((child) =>
                // The nearest union is the one whose branches declare it.
                everyPlaced(child, {
                  under: pathPattern(field.path),
                  tag: variant.discriminator,
                  is: one.tag,
                }),
              ),
            )
          : alternative !== undefined
            ? everyPlaced(rowField(alternative.list), branch)
            : []),
  ];
};

export type LeftOut = Readonly<{
  /** The part's path pattern: `address`, or `lines.*.note` for one in every row. */
  pattern: string;
  /** What stands in its place: `null` where the schema takes that and not `undefined`. */
  as: null | undefined;
}>;

/**
 * Every part of a form that is left out while it holds nothing.
 *
 * Two branches of a union may declare a field of the same name, which is then
 * one path (see `./conflicts`). A path is listed only when every declaration
 * of it may be left out, and in the same way: what is done at a path is done
 * whichever branch is chosen, and leaving a section out of a branch that
 * requires it would refuse a value the schema takes.
 */
export const leftOutOf = (
  fields: readonly FieldNode[],
  policy: BlankPolicy,
): readonly LeftOut[] => {
  const all = fields.flatMap(everyField);
  const patterns = [...new Set(all.map((field) => pathPattern(field.path)))];

  return patterns.flatMap((pattern) => {
    const sharing = all.filter((field) => pathPattern(field.path) === pattern);
    const first = sharing[0];

    return first !== undefined &&
      sharing.every(
        (field) => mayBeLeftOut(field) && emptyOf(field, policy) === emptyOf(first, policy),
      )
      ? [{ pattern, as: emptyOf(first, policy) }]
      : [];
  });
};

type BranchLeftOut = LeftOut & Branch;

/**
 * The parts left out in some branches of a union and not in others that
 * declare a field of the same name: an address a pickup may have and a
 * delivery must. These are asked of the branch that is chosen. Left to the
 * rule above, such a part was left out of neither, and what the optional one
 * requires was required of a pickup too.
 */
export const branchLeftOutOf = (
  fields: readonly FieldNode[],
  policy: BlankPolicy,
): readonly BranchLeftOut[] => {
  const everywhere = leftOutOf(fields, policy).map((part) => part.pattern);

  return fields
    .flatMap((field) => everyPlaced(field))
    .flatMap(({ field, branch }) => {
      const pattern = pathPattern(field.path);

      return branch !== undefined && mayBeLeftOut(field) && !everywhere.includes(pattern)
        ? [{ pattern, as: emptyOf(field, policy), ...branch }]
        : [];
    });
};

const branchTable = (parts: readonly BranchLeftOut[]): string =>
  `[${parts
    .map(
      (part) =>
        `{ at: ${jsonText(part.pattern)}, under: ${jsonText(part.under)}, tag: ${jsonText(part.tag)}, is: ${jsonText(part.is)}, as: ${String(part.as)} }`,
    )
    .join(", ")}]`;

const patternList = (parts: readonly LeftOut[]): string =>
  `[${parts.map((part) => jsonText(part.pattern)).join(", ")}]`;

/** The name the schema is used by once it leaves parts out. No schema is exported under it: those end in `Schema`. */
const CHECKED = "checked";

export type Checked = Readonly<{
  /** What a state module validates with: `checked`, or the schema's own export where nothing is left out. */
  schema: string;
  /** The source that declares it. Empty where nothing is left out. */
  source: string;
  /** Whether the source calls zod, so that a module importing only its types has to import it whole. */
  callsZod: boolean;
}>;

/**
 * The schema a form is checked by, and the source that makes it.
 *
 * A form with no part to leave out gets no source and is checked by the
 * schema as it is, so its module is the one it always was.
 */
export const checkedSchema = (input: StateAdapterInput, policy: BlankPolicy): Checked => {
  const parts = leftOutOf(input.form.fields, policy);
  const branched = branchLeftOutOf(input.form.fields, policy);
  const inBranch = branched.length > 0;
  const asNull = parts.filter((part) => part.as === null);

  return parts.length === 0 && !inBranch
    ? { schema: input.schemaExport, source: "", callsZod: false }
    : {
        schema: CHECKED,
        callsZod: true,
        source: `${section("What is checked")}
/**
 * The parts of this form the schema lets be left out, by path ("*" stands for
 * any row). The form holds each of them always, blank until somebody fills it
 * in, and a blank one is left out of what is checked and handed to
 * \`onSubmit\`. Without that, whatever such a part requires would be required
 * of everybody, and the form could not be submitted without it.
 */
const leftOutAt: readonly string[] = ${patternList(parts)};
${
  asNull.length === 0
    ? ""
    : `
/** Of those, the ones the schema takes \`null\` for, and not \`undefined\`. */
const nullAt: readonly string[] = ${patternList(asNull)};
`
}${
          inBranch
            ? `
/**
 * The parts only some branches of a union let be left out, where another
 * declares a field of the same name: which union, which property of it says
 * the branch, and what it says of the one that does.
 */
const leftOutInBranch: readonly Readonly<{
  at: string;
  under: string;
  tag: string;
  is: string | number;
  as: null | undefined;
}>[] = ${branchTable(branched)};
`
            : ""
        }
/** A section, as opposed to a date or a file, which are objects too and are values. */
const isSection = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/**
 * Whether nobody has filled anything in: no text, nothing chosen, no switch
 * on, no rows, and so on down. A switch that is off counts as nothing, since
 * it is what a switch nobody touched holds.
 */
const nothingIn = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  value === false ||
  (Array.isArray(value)
    ? value.length === 0
    : isSection(value) && Object.values(value).every(nothingIn));

${
  inBranch
    ? `
/** The sections a value is in, outermost first, each with the path it is at. */
type Above = readonly (readonly [at: string, section: Readonly<Record<string, unknown>>])[];
`
    : ""
}
/** A value as it is checked: from the inside out, so a section of blank sections is blank. */
const sentAt = (value: unknown, pattern: string${inBranch ? ", above: Above = []" : ""}): unknown => {
  const held = Array.isArray(value)
    ? value.map((row) => sentAt(row, \`\${pattern}.*\`${inBranch ? ", above" : ""}))
    : isSection(value)
      ? Object.fromEntries(
          Object.entries(value).map(([key, child]) => [
            key,
            sentAt(child, pattern === "" ? key : \`\${pattern}.\${key}\`${inBranch ? ", [...above, [pattern, value]]" : ""}),
          ]),
        )
      : value;
${
  inBranch
    ? `  // Asked of the union the part is in, however far above it that is: a
  // part may be a section of a section of the branch.
  const branch = leftOutInBranch.find(
    (part) =>
      part.at === pattern &&
      above.some(([at, section]) => at === part.under && section[part.tag] === part.is),
  );

  if (branch !== undefined && nothingIn(held)) return branch.as;
`
    : ""
}
  return leftOutAt.includes(pattern) && nothingIn(held)
    ? ${asNull.length === 0 ? "undefined" : "nullAt.includes(pattern)\n      ? null\n      : undefined"}
    : held;
};

/**
 * The schema, as this form is checked by it: the same rules, asked of the
 * values with every blank part above left out. The cast says it is the same
 * schema to everything that uses it, which it is but for what it is handed.
 */
const ${CHECKED} = z.preprocess(
  (values) => sentAt(values, ""),
  ${input.schemaExport},
) as unknown as typeof ${input.schemaExport};
`,
      };
};
