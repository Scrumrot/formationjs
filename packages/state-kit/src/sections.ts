import type { FieldNode, FormBindings, StateAdapterInput } from "@formationjs/core";
import { jsonText, pathPattern, pathTypeText, tsString } from "@formationjs/core";

import { defaultBlank, effectiveBlank } from "./conflicts.js";
import { section, table, tableKey, union, when } from "./emit.js";
import { OF_GIVEN, givenOf } from "./given.js";
import type { StateNames } from "./names.js";
import { SUBMIT_ISSUE_TYPE, SUBMIT_OUTCOME_TYPE } from "./names.js";
import { STILL, STILL_TYPE } from "./submits.js";
import type { Usage } from "./usage.js";
import type { BlankPolicy } from "./values.js";
import { CONTROL_KINDS } from "./usage.js";
import {
  DATE_FROM,
  blankOf,
  blankRowOf,
  blankVariantOf,
  initialValuesOf,
  objectType,
  printValue,
  readsDates,
  storedObjectType,
  valuesFromOf,
} from "./values.js";

/**
 * The parts of a state module that are the same whichever library holds the
 * state: the working values, the typed path unions, the handle types the UI
 * binds to, and the tables that describe the form's shape.
 *
 * These are the generated half of the state/UI contract (see `adapters.ts` in
 * core). Emitting them from one place is what makes "every state adapter
 * exports the same hooks over the same paths" true by construction rather than
 * by two emitters being kept in step.
 */

export const valuesSection = (
  input: StateAdapterInput,
  names: StateNames,
  policy: BlankPolicy,
): string => {
  const read = valuesFromOf(input.form.fields, "stored", policy);
  // A form with no field takes nothing from the record, and a parameter that
  // is never read does not compile where `noUnusedParameters` is on, unless
  // its name says it is meant to be there: the function is still called with one.
  const stored = /\bstored\b/.test(read) ? "stored" : "_stored";

  return `${section("Values")}
/**
 * The form's working values. Deliberately looser than the schema's input: a
 * number, choice or date the user has not filled in yet is \`undefined\` (or
 * \`null\` where the schema allows it), and validation reports the gap. Starting
 * a required number at 0 instead would submit a value nobody entered.
 */
export type ${names.valuesType} = ${objectType(input.form.fields, policy)};

/** What \`onSubmit\` receives: the schema's parsed output. */
export type ${names.dataType} = z.output<typeof ${input.schemaExport}>;

export const ${names.initialValues}: ${names.valuesType} = ${initialValuesOf(input.form.fields, policy)};

/**
 * A record this form can open on, taken as loosely as one may arrive: the
 * schema's own output, or one off the wire, where JSON has made text of every
 * date. Any field may be missing or null. It may also carry what the form has
 * no field for (an id, a timestamp the server writes); that is left behind.
 */
export type ${names.storedType} = ${storedObjectType(input.form.fields)};
${when(
  // A given date is read off a record by the same helper, in the section after.
  readsDates([...input.form.fields, ...givenOf(input)]),
  `
/** A stored date as the form holds one. Text that is not a date is no date. */
const ${DATE_FROM} = (value: Date | string | null | undefined): Date | undefined => {
  // A day with no time is that day here, as a day the form is given is
  // (\`textToDate\`). Handed to Date as it is, it is midnight in Greenwich,
  // which west of there is the evening before: a record's 15th opened as the
  // 14th, and was saved as it.
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ? \`\${value}T00:00\` : value)
        : undefined;

  return date === undefined || Number.isNaN(date.getTime()) ? undefined : date;
};
`,
)}
/**
 * The form's values for an existing record. To open the form on one, for
 * editing: \`${names.form}().reset(${names.valuesFrom}(record))\`.
 *
 * What the record lacks is blank here, and not the schema's default. A default
 * is for a value nobody has chosen yet; on a record it would be a choice the
 * form made for its owner, and saving would write it.
 */
export const ${names.valuesFrom} = (${stored}: ${names.storedType}): ${names.valuesType} => (${read});
`;
};

export const pathsSection = (
  bindings: FormBindings,
  names: StateNames,
  usage: Usage,
  /** Where a field with no control can still be reached, as a sentence for its doc comment. */
  unboundHint: string,
): string => {
  const kinds = CONTROL_KINDS.filter((kind) => usage[kind]);
  const perKind = kinds.map(
    (kind) =>
      `export type ${names.hooks[kind].pathType} =\n${union(
        bindings.controls
          .filter((control) => control.kind === kind)
          .map((control) => pathTypeText(control.field.path)),
      )};`,
  );
  const lists = when(
    usage.list,
    `export type ${names.list.pathType} =\n${union(bindings.lists.map((list) => pathTypeText(list.path)))};`,
  );
  const unbound = when(
    bindings.unbound.length > 0,
    `/** Fields with no generated control. ${unboundHint} */
export type ${names.unboundPathType} =\n${union(bindings.unbound.map((field) => pathTypeText(field.path)))};`,
  );
  const variants = when(
    usage.variant,
    `export type ${names.variant.pathType} =\n${union(
      [...bindings.variants, ...bindings.alternatives].map((entry) =>
        pathTypeText(entry.field.path),
      ),
    )};`,
  );
  const all = [
    ...kinds.map((kind) => names.hooks[kind].pathType),
    ...(usage.list ? [names.list.pathType] : []),
    ...(usage.variant ? [names.variant.pathType] : []),
    ...(bindings.unbound.length > 0 ? [names.unboundPathType] : []),
  ];

  return `${section("Paths")}
// One union per kind of control, so a typo'd path — or a number path handed to
// a text control — fails to compile at the hook instead of rendering blank.
${perKind.join("\n\n")}

${lists}

${variants}

${unbound}

export type ${names.pathType} = ${all.length === 0 ? "never" : all.join(" | ")};
`;
};

/** The lookup type every table below is declared with. */
export const DICT_TYPE = "type Dict<T> = Readonly<Record<string, T | undefined>>;";

/** Text kinds blank to `""` and the rest to `undefined`; only exceptions are tabled. */
const emptyEntries = (
  bindings: FormBindings,
  policy: BlankPolicy,
): readonly (readonly [string, string])[] => [
  ...bindings.controls
    .filter((control) => control.kind !== "boolean")
    .filter((control) => blankOf(control.field, policy) !== defaultBlank(control))
    .map((control) => {
      // Branches of a union can share this path; they get one entry between
      // them (see ./conflicts), and `table` drops the repeats.
      const sharing = bindings.controls.filter(
        (other) => pathPattern(other.field.path) === pathPattern(control.field.path),
      );

      return [tableKey(control.field.path), printValue(effectiveBlank(sharing, policy))] as const;
    }),
  // A union clears like a choice does: to undefined unless the schema allows null.
  ...[...bindings.variants, ...bindings.alternatives]
    .filter((entry) => blankOf(entry.field, policy) !== undefined)
    .map(
      (entry) => [tableKey(entry.field.path), printValue(blankOf(entry.field, policy))] as const,
    ),
];

/**
 * What a cleared control writes back.
 *
 * For an adapter whose state library has no answer of its own: a store this
 * generator writes, or a form library that does not read blanks off the
 * schema. An adapter over a library that does (formstand) asks the library
 * instead and emits no table.
 */
export const emptyValuesTable = (bindings: FormBindings, policy: BlankPolicy): string => `
/**
 * What a cleared control writes back, where that is not the default for its
 * kind ("" for text, undefined for everything else). Keyed by path pattern:
 * "*" stands for any row.
 */
const emptyValues: Dict<null | undefined> = ${table(emptyEntries(bindings, policy))};
`;

/** A concrete path's key in the tables above. */
export const PATTERN_OF = `
/** A concrete path's table key: row indexes become "*". */
const patternOf = (path: string): string =>
  path
    .split(".")
    .map((segment) => (/^\\d+$/.test(segment) ? "*" : segment))
    .join(".");
`;

export const EMPTY_OF = `
const emptyOf = <Fallback extends "" | undefined>(
  path: string,
  fallback: Fallback,
): Fallback | null | undefined => {
  const key = patternOf(path);

  return key in emptyValues ? emptyValues[key] : fallback;
};
`;

const encodingOf = (field: FieldNode): string =>
  field.shape.kind !== "date"
    ? "iso-date"
    : field.shape.encoding === "date-object"
      ? field.shape.time
        ? "datetime"
        : "date"
      : field.shape.time
        ? "iso-datetime"
        : "iso-date";

export const dateEncodingsTable = (bindings: FormBindings): string => `
type DateEncoding = "iso-date" | "iso-datetime" | "date" | "datetime";

/** How each date is stored, where it is not plain "YYYY-MM-DD" text. */
const dateEncodings: Dict<DateEncoding> = ${table(
  bindings.controls
    .filter((control) => control.kind === "date" && encodingOf(control.field) !== "iso-date")
    .map((control) => [tableKey(control.field.path), tsString(encodingOf(control.field))]),
)};
`;

export const blankRowsTable = (bindings: FormBindings, policy: BlankPolicy): string => `
/** The row \`append\` adds to each list. */
const blankRows: Dict<unknown> = ${table(
  bindings.lists.map((list) => [tableKey(list.path), printValue(blankRowOf(list, policy))]),
)};
`;

/**
 * Each union's tag and branch blanks, and the two functions that say which
 * branch a union is in.
 *
 * A union is one of two things. Its branches are objects told apart by a
 * property (`tag`), or they are some words and a list, told apart by the
 * value itself (`list`, which is what the picker calls the list's branch).
 * Choosing a branch is the same either way, which is why one table holds
 * both: the union is replaced by that branch's blank, and for a word that is
 * the word.
 *
 * `withEmpty` adds what the union itself clears to. An adapter that emits
 * `emptyValuesTable` reads it from there; one that leaves field blanks to its
 * library still needs it here, because the union is the one value the
 * generated code writes whole rather than through the library's field hook.
 */
export const unionsTable = (
  bindings: FormBindings,
  policy: BlankPolicy,
  withEmpty: boolean,
): string => `
/**
 * How each union says which branch it is in, ${when(withEmpty, "what it clears to, ")}and the value each of its
 * branches starts from. \`tag\` names the property that says, where the
 * branches are objects. \`list\` is what the picker calls the list, where a
 * union is one of some words or a list and the value itself says.
 */
const unions: Dict<Readonly<{ tag?: string; list?: string; ${when(withEmpty, "empty: null | undefined; ")}blanks: Readonly<Record<string, unknown>> }>> = ${table(
  [
    ...bindings.variants.map((entry): readonly [string, string] => [
      tableKey(entry.field.path),
      `{ tag: ${tsString(entry.discriminator)}, ${when(
        withEmpty,
        `empty: ${printValue(blankOf(entry.field, policy))}, `,
      )}blanks: ${printValue(
        Object.fromEntries(
          entry.variants.map((variant) => [
            String(variant.tag),
            blankVariantOf(entry, variant, policy),
          ]),
        ),
      )} }`,
    ]),
    ...bindings.alternatives.map((entry): readonly [string, string] => [
      tableKey(entry.field.path),
      `{ list: ${tsString(entry.listTag)}, ${when(
        withEmpty,
        `empty: ${printValue(blankOf(entry.field, policy))}, `,
      )}blanks: ${printValue(
        Object.fromEntries([
          ...entry.words.map((word) => [String(word.value), word.value] as const),
          [entry.listTag, blankOf(entry.list, policy)] as const,
        ]),
      )} }`,
    ]),
  ],
)};

/** Where the value that says a union's branch is: at its tag, or the union's own where the value itself says. */
const branchPath = (path: string): string => {
  const tag = unions[patternOf(path)]?.tag;

  return tag === undefined ? path : \`\${path}.\${tag}\`;
};

/**
 * The branch a union is in, as its picker names it, from what was read at
 * \`branchPath\`. "" is none of them, which is what a blank union is and what
 * a word nobody lists is taken for.
 */
const branchOf = (path: string, read: unknown): string => {
  const union = unions[patternOf(path)];
  const spelled = typeof read === "string" || typeof read === "number" ? String(read) : "";

  return union === undefined
    ? ""
    : union.tag !== undefined
      ? spelled
      : Array.isArray(read)
        ? (union.list ?? "")
        : spelled !== union.list && Object.hasOwn(union.blanks, spelled)
          ? spelled
          : "";
};

/**
 * Whether the branch a union is in is its list. What is wrong at the union's
 * path is then the list's to say, under its rows, and a picker that said it
 * too would say it twice.
 */
const listChosen = (path: string, branch: string): boolean =>
  branch !== "" && branch === unions[patternOf(path)]?.list;
`;

/** Reads what was typed into a number control, for an adapter whose library has no reader of its own. */
export const NUMBER_HELPERS = `
// Plain decimal notation only. Number() alone also reads "0x10" and "Infinity",
// neither of which anyone means in a form.
//
// The fraction's digits sit behind the dot, in one optional group. Written as
// \\d+\\.?\\d* a run of digits can be split between the two quantifiers at every
// position, and a long run that then fails to match is retried at each one:
// 80,000 pasted digits and a letter held the tab for nine seconds.
const DECIMAL_TEXT = /^[+-]?(\\d+(\\.\\d*)?|\\.\\d+)([eE][+-]?\\d+)?$/;

const parseNumber = (text: string): number | "empty" | "unfinished" => {
  const trimmed = text.trim();

  return trimmed === ""
    ? "empty"
    : DECIMAL_TEXT.test(trimmed) && Number.isFinite(Number(trimmed))
      ? Number(trimmed)
      : "unfinished";
};
`;

/** Converts between a date control's local text and whatever the schema stores. */
export const DATE_HELPERS = `
const pad = (part: number): string => String(part).padStart(2, "0");

// Four digits of a year, as a date control and \`Date\` both want them: the
// year 800 written "800" is a date to neither.
const localDate = (date: Date): string =>
  \`\${String(date.getFullYear()).padStart(4, "0")}-\${pad(date.getMonth() + 1)}-\${pad(date.getDate())}\`;

const localDateTime = (date: Date): string =>
  \`\${localDate(date)}T\${pad(date.getHours())}:\${pad(date.getMinutes())}\`;

// Date controls speak local "YYYY-MM-DD" / "YYYY-MM-DDTHH:mm" text. These two
// convert between that and whatever the schema stores.
const dateToText = (value: unknown, encoding: DateEncoding): string => {
  if (encoding === "iso-date") return typeof value === "string" ? value : "";

  // A day with no time is that day here: see \`textToDate\`, which reads the
  // control's own text the same way.
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ? \`\${value}T00:00\` : value)
        : undefined;

  return date === undefined || Number.isNaN(date.getTime())
    ? ""
    : encoding === "date"
      ? localDate(date)
      : localDateTime(date);
};

const textToDate = (text: string, encoding: DateEncoding): unknown => {
  if (encoding === "iso-date") return text;

  // "T00:00" pins a bare date to local midnight; without it the Date
  // constructor reads "YYYY-MM-DD" as UTC and the day can shift by one.
  const date = new Date(encoding === "date" ? \`\${text}T00:00\` : text);

  return Number.isNaN(date.getTime())
    ? undefined
    : encoding === "iso-datetime"
      ? date.toISOString()
      : date;
};
`;

/**
 * Every path a form shows an error at: its controls, its lists and its unions'
 * pickers. A picker stands for two paths, the union's own and its
 * discriminator's, since a branch nobody recognises is reported at the second.
 */
const shownAt = (bindings: FormBindings): readonly string[] => [
  ...new Set(
    [
      ...bindings.controls.map((control) => control.field.path),
      ...bindings.lists.map((list) => list.path),
      ...bindings.variants.flatMap((entry) => [
        entry.field.path,
        [...entry.field.path, entry.discriminator],
      ]),
      // A word or a list is shown at its own path, which its list has too.
      ...bindings.alternatives.map((entry) => entry.field.path),
    ].map(pathPattern),
  ),
];

/**
 * Where a server's issues go in a form.
 *
 * A server names a value by its dotted path (`lines.0.sku`), which is the
 * spelling the generated hooks bind fields by, so an issue about a field the
 * form draws goes to that field. An issue about anything else must not be
 * dropped: a form that swallowed it would sit there, unsaved and saying
 * nothing. It becomes the form's own error, with the path named, since a
 * message written to stand beside a field ("Required") says nothing without
 * one.
 *
 * It carries its own way of matching a row's index, and does not use the
 * tables' `patternOf`: every form has this, and only some have tables.
 */
const placedIssuesHelper = (bindings: FormBindings, given: boolean): string => `
/** Every path this form shows an error at. "*" stands for any row. */
const SHOWN_AT: readonly string[] = ${jsonText(shownAt(bindings))};

/**
 * What a submit was answered with, as this form shows it: one message for
 * each path, and under "" the form's own. The first issue at a path is the
 * one shown, as it is for the schema's own. An issue about something this
 * form has no control for is shown as the form's, with its path named, and is
 * never dropped. An answer that is no list of issues holds none.${when(given, "\n * One about a field the form is given is named by the field's label.")}
 */
const placedIssues = (outcome: ${SUBMIT_OUTCOME_TYPE}): Readonly<Record<string, string>> =>
  (Array.isArray(outcome) ? (outcome as readonly ${SUBMIT_ISSUE_TYPE}[]) : []).reduce<
    Readonly<Record<string, string>>
  >((placed, issue) => {
    const pattern = issue.path
      .split(".")
      .map((segment) => (/^\\d+$/.test(segment) ? "*" : segment))
      .join(".");
    const shown = issue.path === "" || SHOWN_AT.includes(pattern);
    const at = shown ? issue.path : "";

    // Asked of the object's own keys: "constructor" is a path a server can name.
    return Object.hasOwn(placed, at)
      ? placed
      : { ...placed, [at]: shown ? issue.message : ${when(given, `${OF_GIVEN}(issue.path, issue.message) ?? `)}\`\${issue.path}: \${issue.message}\` };
  }, {});
`;

export const handlesSection = (
  names: StateNames,
  usage: Usage,
  bindings: FormBindings,
  /** Whether the form has fields whoever draws it gives the values of. */
  given = false,
): string => `
${section("Handles")}
// What the hooks below return. The controls bind to these shapes and nothing
// else, so swapping the UI kit never touches this file.
${when(
  usage.control || usage.variant,
  `
export type FieldHandle<Value> = Readonly<{
  name: string;
  /** Always the control's own type: text for inputs, a boolean for a switch. */
  value: Value;
  /** Set once the field has been left or a submit was attempted. */
  error: string | undefined;
  setValue: (next: Value) => void;
  onBlur: () => void;
}>;
`,
)}${when(
  usage.choice,
  `
export type ${names.optionType} = Readonly<{ value: string | number; label: string }>;
`,
)}${when(
  usage.list,
  `
export type ListHandle = Readonly<{
  /** One stable key per row, in order. */
  ids: readonly string[];
  error: string | undefined;
  append: () => void;
  remove: (index: number) => void;
}>;
`,
)}
/**
 * What a server said is wrong with what the form sent: a message, at the
 * dotted path of the value it is about ("lines.0.sku"), or at "" for one
 * about the form as a whole. It is the shape a generated client's \`invalid\`
 * reply carries its issues in, so those can be handed back as they are.
 */
export type ${SUBMIT_ISSUE_TYPE} = Readonly<{ path: string; message: string }>;

/**
 * What \`onSubmit\` may answer with: nothing, when what was sent was taken, or
 * what the server found wrong with it. Each issue is then shown beside the
 * field at its path until that field is edited.
 */
export type ${SUBMIT_OUTCOME_TYPE} = void | readonly ${SUBMIT_ISSUE_TYPE}[];

export type FormHandle = Readonly<{
  submitting: boolean;
  /**
   * Whether anything has been changed since the form was last reset: by
   * typing, picking, adding a row or taking one out. For whoever opened it on
   * a record, to tell a form somebody is working in from one that is only
   * open, before putting other values in front of them.
   */
  edited: boolean;
  /** An error that belongs to no single field. */
  error: string | undefined;
  /**
   * \`${STILL}\` answers whether the form still holds what was sent: it has not been
   * reset since, and nothing in it is other than it was. Ask it before
   * emptying the form after a save. The form may be on something else by then,
   * or somebody may have typed on, and that is not what was saved.
   *
   * What the handler answers with is shown only while the form has not been
   * reset since the submit. After a reset it would be about something else.
   */
  handleSubmit: (
    onValid: (data: ${names.dataType}, ${STILL}: ${STILL_TYPE}) => ${SUBMIT_OUTCOME_TYPE} | Promise<${SUBMIT_OUTCOME_TYPE}>,
  ) => (event: Readonly<{ preventDefault: () => void }>) => void;
  /**
   * Back to a blank form, or to the values given: \`reset(${names.valuesFrom}(record))\`
   * opens the form on a stored record. Either way nothing is touched, nothing
   * is in error, and what a server said about the last submit is gone.
   */
  reset: (values?: ${names.valuesType}) => void;
}>;
${placedIssuesHelper(bindings, given)}`;
