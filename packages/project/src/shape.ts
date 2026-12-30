import type { Diagnostic, LayoutColumns, ThemeTokens } from "@formationjs/core";
import {
  LAYOUT_COLUMNS,
  THEME_COLOR,
  THEME_DENSITIES,
  THEME_FONT,
  THEME_KEYS,
  THEME_MODES,
  THEME_RADIUS_MAX,
} from "@formationjs/core";

/**
 * The two parts of a project file that say what an app looks like and not
 * what it is: `theme` under `web`, and `layout` on a resource.
 *
 * Apart from the rest of the file's reading (`config.ts`) because they are
 * read differently. Every other name in the file is judged where the project
 * is generated, by whoever knows what the name could be. These two are closed
 * and need nobody else: a colour is a colour and a section has one, two or
 * three columns whatever the stack is, so each value is held to its rule
 * here, where the file is read, and a config that parses has a theme and a
 * layout that mean something.
 *
 * What does need somebody else is left to them, as it is for the rest:
 * whether a field a layout names is one the resource has (its schema is not
 * read here), and whether the UI library is one a theme is written for.
 *
 * Both are data for a tool to write as much as a person. So neither has a
 * shorthand, and each is written back as it was read: nothing left out is
 * filled in, and a file read and written again is the same file.
 */

type JsonRecord = Readonly<Record<string, unknown>>;

type Checked<T> = Readonly<{ value: T | undefined; problems: readonly Diagnostic[] }>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const invalid = (message: string, path: readonly string[], source: string): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  path,
  source,
});

const unknownKeys = (
  record: JsonRecord,
  known: readonly string[],
  path: readonly string[],
  source: string,
): readonly Diagnostic[] =>
  Object.keys(record)
    .filter((key) => !known.includes(key))
    .map((key) =>
      invalid(`Unknown key "${key}". Known here: ${known.join(", ")}.`, [...path, key], source),
    );

/** A value as a message quotes it: the JSON it was written as. */
const shown = (value: unknown): string => JSON.stringify(value) ?? String(value);

const defined = <T extends JsonRecord>(record: T): T =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;

// ---- Theme ---------------------------------------------------------------------

/** The app's theme tokens, as the file holds them. Each is optional, and one left out is the UI library's own. */
export type ThemeConfig = ThemeTokens;

type ThemeKey = (typeof THEME_KEYS)[number];

const oneOf =
  (choices: readonly string[]) =>
  (value: unknown): string | undefined =>
    typeof value === "string" && choices.includes(value)
      ? undefined
      : `must be one of ${choices.map((choice) => `"${choice}"`).join(", ")}. ${shown(value)} is not.`;

const colour = (value: unknown): string | undefined =>
  typeof value === "string" && THEME_COLOR.test(value)
    ? undefined
    : `must be a colour as #rgb or #rrggbb, such as "#0b5fff". ${shown(value)} is not one.`;

/**
 * What is wrong with each token's value, or nothing. A record with an entry
 * for every token, so that one added to the set has to say here what it may
 * hold.
 */
const THEME_RULES: Readonly<Record<ThemeKey, (value: unknown) => string | undefined>> = {
  mode: oneOf(THEME_MODES),
  primary: colour,
  secondary: colour,
  radius: (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= THEME_RADIUS_MAX
      ? undefined
      : `must be a whole number of pixels from 0 to ${THEME_RADIUS_MAX}. ${shown(value)} is not.`,
  density: oneOf(THEME_DENSITIES),
  font: (value) =>
    typeof value === "string" && THEME_FONT.test(value)
      ? undefined
      : `must be a font family as CSS writes one, such as "Inter, system-ui, sans-serif": names made of letters, digits, spaces, hyphens, underscores and periods, quoted or not, with commas between. ${shown(value)} is not.`,
};

export const parseTheme = (
  value: unknown,
  path: readonly string[],
  source: string,
): Checked<ThemeConfig> => {
  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalid(
          `"theme" must be an object of tokens: ${THEME_KEYS.join(", ")}. Each may be left out.`,
          path,
          source,
        ),
      ],
    };
  }

  const problems = [
    ...unknownKeys(value, THEME_KEYS, path, source),
    ...THEME_KEYS.flatMap((key) => {
      const held = value[key];
      const wrong = held === undefined ? undefined : THEME_RULES[key](held);

      return wrong === undefined ? [] : [invalid(`"${key}" ${wrong}`, [...path, key], source)];
    }),
  ];

  return {
    value: problems.length > 0 ? undefined : (value as ThemeConfig),
    problems,
  };
};

/** The tokens in one fixed order, as every part of the file is written back. */
export const orderedTheme = (theme: ThemeConfig): JsonRecord =>
  Object.fromEntries(
    THEME_KEYS.filter((key) => theme[key] !== undefined).map((key) => [key, theme[key]]),
  );

// ---- Layout --------------------------------------------------------------------

/** One section of a resource's form, as the file holds it. */
export type FormSectionConfig = Readonly<{
  /** What stands over the section. Left out, nothing does. */
  title?: string;
  /** 1, 2 or 3. Left out, it is 1. */
  columns?: LayoutColumns;
  /** The top-level fields in it, by name, in the order they are drawn. */
  fields: readonly string[];
  /** Those of `fields` that take a whole row of the section. */
  wide?: readonly string[];
}>;

/**
 * Where a resource's fields go: in its form, in the table of its records,
 * and in one record read on its own. Structure and never position. See `layout.ts` in `@formationjs/core`.
 */
export type ResourceLayout = Readonly<{
  /**
   * The form's sections, in order. A field of the form that no section
   * names is not dropped: it comes after them, and the run says which.
   */
  form?: readonly FormSectionConfig[];
  /**
   * The top-level fields the form has no control for, because the screen that
   * draws it knows their values and gives them to it.
   */
  given?: readonly string[];
  /** The top-level fields that are the table's columns, in order. One not named has no column. */
  list?: readonly string[];
  /** The top-level fields one record read on its own shows, in order. One not named is not shown. */
  details?: readonly string[];
  /**
   * What becomes of a field that holds nothing, in one record read on its
   * own: shown as not set, which is what it is left out, or not shown.
   *
   * One answer for the record and not one for each field. Somebody reading a
   * record cannot see which rule a field was given: with some left out where
   * they are blank and others said to be, a name that is missing means
   * "blank" beside one that says so in words, or that nobody chose to show it.
   */
  detailsBlank?: DetailsBlank;
  /** The lists drawn under one record on its own page, in order: each of another resource's records that point at it. */
  under?: readonly UnderConfig[];
}>;

/** One list drawn under a record, as the file holds it. */
export type UnderConfig = Readonly<{
  /** The resource whose records are listed, by its path: `purchase-orders`. */
  list: string;
  /** The field of those records that holds this record's key. */
  by: string;
  /** What it is drawn as. Left out, it is "list". */
  as?: UnderAs;
}>;

/**
 * What the records under a record are drawn as. `list` is their own page: the table,
 * with what narrows it. `stream` is the records themselves, oldest first, each new one
 * as it comes, with the form under them.
 */
export type UnderAs = "list" | "stream";

export const UNDER_AS: readonly UnderAs[] = ["list", "stream"];

export type DetailsBlank = "show" | "hide";

export const DETAILS_BLANK: readonly DetailsBlank[] = ["show", "hide"];

export const LAYOUT_KEYS = ["form", "given", "list", "details", "detailsBlank", "under"] as const;
export const UNDER_KEYS = ["list", "by", "as"] as const;
export const FORM_SECTION_KEYS = ["title", "columns", "fields", "wide"] as const;

/**
 * A list of field names, or what is wrong with it: a list, of names, each
 * once. Whether each is a field is asked where the schema has been read.
 */
const names = (
  value: unknown,
  key: string,
  path: readonly string[],
  source: string,
  least: number,
): Checked<readonly string[]> => {
  if (!Array.isArray(value)) {
    return {
      value: undefined,
      problems: [invalid(`"${key}" must be a list of field names.`, path, source)],
    };
  }

  const entries = value as readonly unknown[];
  const problems = [
    ...(entries.length < least
      ? [invalid(`"${key}" names no field. Name at least one, or leave it out.`, path, source)]
      : []),
    ...entries.flatMap((entry, index) =>
      typeof entry !== "string" || entry === ""
        ? [
            invalid(
              `A field is named by its name, as text. ${shown(entry)} is not one.`,
              [...path, String(index)],
              source,
            ),
          ]
        : entries.indexOf(entry) !== index
          ? [
              invalid(
                `"${entry}" is named twice in "${key}". A field is named once.`,
                [...path, String(index)],
                source,
              ),
            ]
          : [],
    ),
  ];

  return {
    value: problems.length > 0 ? undefined : (entries as readonly string[]),
    problems,
  };
};

const parseSection = (
  value: unknown,
  path: readonly string[],
  source: string,
): Checked<FormSectionConfig> => {
  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalid(
          'A section of a form must be an object, such as { "title": "Contact", "columns": 2, "fields": ["email", "phone"] }.',
          path,
          source,
        ),
      ],
    };
  }

  const { title, columns, wide } = value;
  const fields = names(value["fields"], "fields", [...path, "fields"], source, 1);
  const widened =
    wide === undefined ? undefined : names(wide, "wide", [...path, "wide"], source, 0);
  const problems = [
    ...unknownKeys(value, FORM_SECTION_KEYS, path, source),
    ...(title === undefined || (typeof title === "string" && title !== "")
      ? []
      : [
          invalid(
            '"title" must be a non-empty string. Leave it out for a section with nothing over it.',
            [...path, "title"],
            source,
          ),
        ]),
    ...(columns === undefined || LAYOUT_COLUMNS.some((count) => count === columns)
      ? []
      : [
          invalid(
            `"columns" must be 1, 2 or 3. ${shown(columns)} is not.`,
            [...path, "columns"],
            source,
          ),
        ]),
    ...fields.problems,
    ...(widened?.problems ?? []),
    // A field that takes a whole row of a section it is not in is a name
    // somebody moved out of `fields` and forgot here.
    ...(widened?.value ?? []).flatMap((name, index) =>
      fields.value === undefined || fields.value.includes(name)
        ? []
        : [
            invalid(
              `"wide" names "${name}", which is not among this section's "fields". It says which of those take a whole row.`,
              [...path, "wide", String(index)],
              source,
            ),
          ],
    ),
  ];

  return {
    value:
      problems.length > 0 || fields.value === undefined
        ? undefined
        : (defined({
            title: title as string | undefined,
            columns: columns as LayoutColumns | undefined,
            fields: fields.value,
            wide: widened?.value,
          }) as FormSectionConfig),
    problems,
  };
};

const parseForm = (
  value: unknown,
  path: readonly string[],
  source: string,
): Checked<readonly FormSectionConfig[]> => {
  if (!Array.isArray(value)) {
    return {
      value: undefined,
      problems: [invalid('"form" must be a list of sections.', path, source)],
    };
  }

  const sections = (value as readonly unknown[]).map((section, index) =>
    parseSection(section, [...path, String(index)], source),
  );
  // Each name with where it was written, across every section: a field is
  // drawn once, so the second section to name it is the one that is wrong.
  const placed = sections.flatMap((section, at) =>
    (section.value?.fields ?? []).map((name, index) => ({ name, at, index })),
  );
  const problems = [
    ...sections.flatMap((section) => section.problems),
    ...placed.flatMap((entry, position) => {
      const first = placed.findIndex((other) => other.name === entry.name);

      return first === position || placed[first]?.at === entry.at
        ? []
        : [
            invalid(
              `"${entry.name}" is already in section ${(placed[first]?.at ?? 0) + 1} of this form. A field is drawn once: take it out of one of them.`,
              [...path, String(entry.at), "fields", String(entry.index)],
              source,
            ),
          ];
    }),
  ];

  return {
    value:
      problems.length > 0
        ? undefined
        : sections.flatMap((section) => (section.value === undefined ? [] : [section.value])),
    problems,
  };
};

/**
 * The lists under a record, or what is wrong with them. Whether each names a
 * resource, and a field of it that points here, is asked where every schema of
 * the project has been read.
 *
 * One resource is listed once under a record, also where two of its fields point
 * there. The component that draws the list is named after the two resources, and
 * two of one name on a page would share the ids their labels are tied by.
 */
const parseUnder = (
  value: unknown,
  path: readonly string[],
  source: string,
): Checked<readonly UnderConfig[]> => {
  if (!Array.isArray(value) || value.length === 0) {
    return {
      value: undefined,
      problems: [
        invalid(
          '"under" must be a list of at least one of { "list": "replies", "by": "noticeId" }: the resource whose records are listed under one of these, by its path, and the field of theirs that points at it. Leave it out to list nothing.',
          path,
          source,
        ),
      ],
    };
  }

  const entries = value as readonly unknown[];
  const listOf = (entry: unknown): unknown => (isRecord(entry) ? entry["list"] : undefined);
  const problems = entries.flatMap((entry, index) => {
    const at = [...path, String(index)];

    if (!isRecord(entry)) {
      return [
        invalid(
          `A list under a record is an object, such as { "list": "replies", "by": "noticeId" }. ${shown(entry)} is not one.`,
          at,
          source,
        ),
      ];
    }

    const { list, as } = entry;
    const drawnWrong = as === undefined ? undefined : oneOf(UNDER_AS)(as);
    const text = (key: "list" | "by", meaning: string) =>
      typeof entry[key] === "string" && entry[key] !== ""
        ? []
        : [invalid(`"${key}" must be ${meaning}, as text.`, [...at, key], source)];

    return [
      ...unknownKeys(entry, UNDER_KEYS, at, source),
      ...text("list", 'the path of the resource whose records are listed, such as "replies"'),
      ...text("by", 'the field of those records that points at this one, such as "noticeId"'),
      ...(drawnWrong === undefined ? [] : [invalid(`"as" ${drawnWrong}`, [...at, "as"], source)]),
      ...(typeof list === "string" && entries.findIndex((other) => listOf(other) === list) !== index
        ? [
            invalid(
              `"${list}" is already listed under this record. A resource is listed there once, by one field.`,
              [...at, "list"],
              source,
            ),
          ]
        : []),
    ];
  });

  return {
    value: problems.length > 0 ? undefined : (entries as readonly UnderConfig[]),
    problems,
  };
};

export const parseLayout = (
  value: unknown,
  path: readonly string[],
  source: string,
): Checked<ResourceLayout> => {
  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalid(
          '"layout" must be an object: "form" for the sections of the resource\'s form, "given" for the fields its form is given and does not ask for, "list" for the columns of its table, "details" for what a record read on its own shows, "detailsBlank" for whether it shows a field that holds nothing, "under" for the lists of other records drawn under it. Each may be left out.',
          path,
          source,
        ),
      ],
    };
  }

  const form =
    value["form"] === undefined ? undefined : parseForm(value["form"], [...path, "form"], source);
  const named = (key: "given" | "list" | "details"): Checked<readonly string[]> | undefined =>
    value[key] === undefined ? undefined : names(value[key], key, [...path, key], source, 1);
  const given = named("given");
  const list = named("list");
  const details = named("details");
  const under =
    value["under"] === undefined
      ? undefined
      : parseUnder(value["under"], [...path, "under"], source);
  const blank = value["detailsBlank"];
  const blankWrong = blank === undefined ? undefined : oneOf(DETAILS_BLANK)(blank);
  const problems = [
    ...unknownKeys(value, LAYOUT_KEYS, path, source),
    ...(form?.problems ?? []),
    // Said at the section and not at `given`: a field is most often moved out
    // of a form by naming it as given, and the section is what was forgotten.
    // A section with nothing left once its given fields are out is refused in
    // its turn, so for one of those the way out is to take out the section.
    ...(form?.value ?? []).flatMap((section, at) =>
      section.fields.flatMap((name, index) =>
        given?.value?.includes(name) === true
          ? [
              invalid(
                `"${name}" is in "given", so the form has no control for it to place. Take ${section.fields.every((one) => given.value?.includes(one)) ? "this section out" : "it out of this section"}, or take it out of "given" to have it asked for.`,
                [...path, "form", String(at), "fields", String(index)],
                source,
              ),
            ]
          : [],
      ),
    ),
    ...(given?.problems ?? []),
    ...(list?.problems ?? []),
    ...(details?.problems ?? []),
    ...(blankWrong === undefined
      ? []
      : [invalid(`"detailsBlank" ${blankWrong}`, [...path, "detailsBlank"], source)]),
    ...(under?.problems ?? []),
  ];

  return {
    value:
      problems.length > 0
        ? undefined
        : (defined({
            form: form?.value,
            given: given?.value,
            list: list?.value,
            details: details?.value,
            detailsBlank: blank as DetailsBlank | undefined,
            under: under?.value,
          }) as ResourceLayout),
    problems,
  };
};

const ordered = (record: JsonRecord, order: readonly string[]): JsonRecord =>
  Object.fromEntries(
    order.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]),
  );

/** A layout with its keys, and each section's, in one fixed order. */
export const orderedLayout = (layout: ResourceLayout): JsonRecord =>
  ordered(
    {
      ...layout,
      ...(layout.form === undefined
        ? {}
        : { form: layout.form.map((section) => ordered(section, FORM_SECTION_KEYS)) }),
      ...(layout.under === undefined
        ? {}
        : { under: layout.under.map((entry) => ordered(entry, UNDER_KEYS)) }),
    },
    LAYOUT_KEYS,
  );
