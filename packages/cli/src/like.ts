import type { Diagnostic, FieldNode, Outcome } from "@formationjs/core";
import { failed, legible, ok } from "@formationjs/core";
import type { ResourceEntry, ResourceLayout } from "@formationjs/project";

/**
 * `formation add <schema> --like <resource>`: what an entry of the config says
 * that its schema does not, taken from another entry.
 *
 * A project settles once who may do what with a kind of record, which of them
 * each caller is given and how one is laid out, and the next kind is often the
 * same again. `add` has a flag for hardly any of it, and a resource that
 * points at records not everybody may see is refused without `records`, so
 * such a one could only be added by writing the config by hand.
 *
 * What is copied is a line of the config and nothing more. It is held to the
 * new schema as a line written by hand is, by the same generation, and nothing
 * that does not fit is dropped to make the rest pass: a rule left out unsaid
 * is one its author believes is kept. `--without` is how a person leaves a
 * part out, by name.
 *
 * Everything here is pure. Finding what each entry generates, which takes its
 * schema, is `project.ts`'s.
 */

/**
 * The keys that are copied. Exhaustive, so that a key added to an entry has to
 * say here which it is, and the reason for each that is not:
 *
 * - what says which schema this is and how to read it is the new one's;
 * - what the resource is called and what identifies a record are read from
 *   the schema or given with a flag of their own. Two resources of one name
 *   are refused, and a copied `key` would add a field the schema never had;
 * - `wake` is a choice somebody made about one list: that a write may show to
 *   callers who are not given it, in exchange for speed. The new resource is
 *   followed as the other is, at the default, and gets the wake only where
 *   that shows nothing. Whoever wants the trade for it too says so in its entry.
 */
const COPIED: Readonly<Record<keyof ResourceEntry, boolean>> = {
  schema: false,
  library: false,
  select: false,
  export: false,
  name: false,
  key: false,
  plural: false,
  label: true,
  operations: true,
  access: true,
  records: true,
  moves: true,
  follow: true,
  wake: false,
  layout: true,
};

const LAYOUT: Readonly<Record<keyof ResourceLayout, boolean>> = {
  form: true,
  given: true,
  list: true,
  details: true,
  // Names no field of the other schema, so there is nothing of it to check.
  detailsBlank: true,
  // Names the resources whose records point at the other one. None of them
  // points at the new one, so copied it would be refused every time.
  under: false,
};

const copiedKeys = (Object.keys(COPIED) as readonly (keyof ResourceEntry)[]).filter(
  (key) => COPIED[key],
);
const layoutKeys = (Object.keys(LAYOUT) as readonly (keyof ResourceLayout)[]).filter(
  (key) => LAYOUT[key],
);

/** Every part `--without` can name: a key, or one part of the layout. */
export const likeParts: readonly string[] = [
  ...copiedKeys,
  ...layoutKeys.map((part) => `layout.${part}`),
];

/**
 * The same parts as a sentence, for the help of `--without` and the
 * description an agent's tool gives of it. Written from the lists above: each
 * of the two said the parts again by hand, and both went without
 * `layout.detailsBlank` when it was added here.
 */
export const likePartsSaid: string = `${copiedKeys.join(", ")}, or one part of it: ${layoutKeys
  .map((part) => `layout.${part}`)
  .join(", ")}`;

const quoted = (names: readonly string[]): string =>
  names.map((name) => `"${legible(name)}"`).join(", ");

const refused = (message: string): Outcome<never> =>
  failed([{ severity: "error", code: "project/config-invalid", message }]);

// ---- Which entry --------------------------------------------------------------

/** An entry of the config, with the name of the resource its schema makes where it makes one. */
export type Known = Readonly<{ entry: ResourceEntry; name?: string }>;

const stemOf = (path: string): string => (path.split("/").at(-1) ?? path).replace(/\.[^.]*$/, "");

/** `spend-decision`, `SpendDecision` and `spendDecision` are one name, typed three ways. */
const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** What to call an entry in a message: its resource, or its schema where that makes none. */
export const calledOf = ({ entry, name }: Known): string => name ?? entry.name ?? entry.schema;

/**
 * The entry `--like` names: by its schema's path as the config writes it, by
 * the resource's name, or by its schema's file. In that order, and the first
 * that finds any decides: a name somebody gave a resource goes before the name
 * a file happens to have. Two found the same way are not chosen between.
 */
export const entryLike = (asked: string, known: readonly Known[]): Outcome<Known> => {
  const ways: readonly ((one: Known) => boolean)[] = [
    ({ entry }) => entry.schema === asked && asked !== "",
    ({ entry, name }) =>
      [name, entry.name].some((own) => own !== undefined && plain(own) === plain(asked)),
    ({ entry }) => plain(stemOf(entry.schema)) === plain(asked),
  ];
  const found = ways.map((way) => known.filter(way)).find((entries) => entries.length > 0) ?? [];
  const [only] = found;

  return only === undefined || plain(asked) === ""
    ? refused(
        `--like names "${legible(asked)}", and the config has no resource called that. ${
          known.length === 0 ? "It has none yet." : `It has: ${quoted(known.map(calledOf))}.`
        }`,
      )
    : found.length > 1
      ? refused(
          `--like "${legible(asked)}" could be any of ${found.length} resources: ${quoted(found.map(calledOf))}. Say which by its name.`,
        )
      : ok(only);
};

// ---- What is copied -----------------------------------------------------------

/** The parts an entry states, as `--without` names them. */
const statedIn = (entry: ResourceEntry): readonly string[] => [
  // A layout of nothing but what is not copied is none to copy.
  ...copiedKeys.filter(
    (key) =>
      entry[key] !== undefined &&
      (key !== "layout" || layoutKeys.some((part) => entry.layout?.[part] !== undefined)),
  ),
  ...layoutKeys
    .filter((part) => entry.layout?.[part] !== undefined)
    .map((part) => `layout.${part}`),
];

export type Copied = Readonly<{
  /** The new entry, with what was copied under what it says itself. */
  entry: ResourceEntry;
  /** The keys that came from the other one, for the run to say. */
  parts: readonly string[];
}>;

/**
 * An entry with what another one states, less the parts left out. What the new
 * entry says itself was given with a flag, and stands.
 */
export const copyFrom = (
  from: Known,
  into: ResourceEntry,
  without: readonly string[],
): Outcome<Copied> => {
  const stated = statedIn(from.entry);
  const unknown = without.filter((part) => !likeParts.includes(part));
  const absent = without.filter((part) => likeParts.includes(part) && !stated.includes(part));

  if (unknown.length > 0) {
    return refused(
      `--without names ${quoted(unknown)}, which --like does not copy. It copies: ${likeParts.join(", ")}.`,
    );
  }
  // As for any flag that would do nothing: whoever typed it believes the
  // other one says something it does not.
  if (absent.length > 0) {
    return refused(
      `--without names ${quoted(absent)}, and ${calledOf(from)} has none to leave out. It has: ${stated.length === 0 ? "nothing --like copies" : stated.join(", ")}.`,
    );
  }

  const layout = Object.fromEntries(
    layoutKeys
      .filter((part) => !without.includes(`layout.${part}`))
      .flatMap((part) => {
        const held = from.entry.layout?.[part];

        return held === undefined ? [] : [[part, held] as const];
      }),
  ) as ResourceLayout;
  const parts = copiedKeys.filter(
    (key) =>
      from.entry[key] !== undefined &&
      into[key] === undefined &&
      !without.includes(key) &&
      (key !== "layout" || Object.keys(layout).length > 0),
  );

  return ok({
    entry: {
      ...into,
      ...(Object.fromEntries(
        parts.map((key) => [key, key === "layout" ? layout : from.entry[key]]),
      ) as Partial<ResourceEntry>),
    },
    parts,
  });
};

/**
 * What a run says it copied, with the three that decide who sees and does
 * what written out: `access`, `records`, and `moves`, which gives a move to
 * the roles it names.
 */
export const copiedSaid = (
  from: Known,
  { entry, parts }: Copied,
  path: readonly string[],
): Diagnostic => ({
  severity: "info",
  code: "project/copied",
  message:
    parts.length === 0
      ? `Nothing was copied from ${calledOf(from)}: it states nothing that --like copies and no flag gave.`
      : `Copied from ${calledOf(from)}: ${parts
          .map((key) =>
            key === "access" || key === "records" || key === "moves"
              ? `${key} ${JSON.stringify(entry[key])}`
              : key,
          )
          .join(
            ", ",
          )}. It is the new entry's own from here on: a change to one is no change to the other.`,
  path,
});

// ---- Whether it fits ----------------------------------------------------------

/** Every field a copied part names, by the part as `--without` names it. */
const namedBy = (entry: ResourceEntry): readonly Readonly<{ part: string; field: string }>[] => {
  const { layout } = entry;
  const under = (part: string, fields: readonly string[]) =>
    fields.map((field) => ({ part, field }));

  return [
    ...under("label", entry.label === undefined ? [] : [entry.label]),
    ...under(
      "records",
      // "all" is the one rule that names no field.
      Object.values(entry.records ?? {}).filter(
        (rule): rule is string => typeof rule === "string" && rule !== "all",
      ),
    ),
    ...under(
      "layout.form",
      (layout?.form ?? []).flatMap(({ fields }) => fields),
    ),
    ...under("layout.given", layout?.given ?? []),
    ...under("layout.list", layout?.list ?? []),
    ...under("layout.details", layout?.details ?? []),
  ];
};

/** `--without`, with the parts an earlier one left out still in it: the line to run next. */
const flagFor = (parts: readonly string[], without: readonly string[]): string =>
  `--without ${[...new Set([...without, ...parts])].join(",")}`;

/**
 * What a copied entry names that the new schema does not have, in a sentence,
 * or nothing.
 *
 * Asked of every part at once and before anything is generated. Generation
 * would refuse most of it, one name at a time, and not all: a layout is only
 * held to a schema where the thing it lays out is written.
 */
export const lacking = (
  from: Known,
  { entry, parts }: Copied,
  resource: Readonly<{ name: string; fields: readonly FieldNode[] }>,
  without: readonly string[],
): readonly Diagnostic[] => {
  const has = resource.fields.map((field) => field.path[field.path.length - 1]);
  const missing = namedBy(entry).filter(
    ({ part, field }) =>
      parts.includes(part.split(".")[0] as (typeof parts)[number]) && !has.includes(field),
  );
  const named = [...new Set(missing.map(({ part }) => part))];

  return missing.length === 0
    ? []
    : [
        {
          severity: "error",
          code: "project/config-invalid",
          message: `${resource.name} is not like ${calledOf(from)} in every part --like copies. ${named
            .map(
              (part) =>
                `"${part}" names ${quoted([...new Set(missing.filter((one) => one.part === part).map(({ field }) => field))])}`,
            )
            .join(
              "; ",
            )}: ${resource.name} has no field of ${missing.length === 1 ? "that name" : "those names"}. Nothing was left out for it. Leave ${named.length === 1 ? "that part" : "those parts"} out yourself, and write ${named.length === 1 ? "it" : "them"} in the config afterwards if one is wanted: ${flagFor(named, without)}`,
        },
      ];
};

/**
 * After a refusal: which of the parts it is about were copied, since whoever
 * reads it did not write them. By where in the config each refusal says it is.
 */
export const copiedRefused = (
  from: Known,
  { parts }: Copied,
  diagnostics: readonly Diagnostic[],
  at: readonly string[],
  without: readonly string[],
): readonly Diagnostic[] => {
  const about = diagnostics.flatMap(({ severity, path = [] }) =>
    severity === "error" && at.every((part, index) => path[index] === part)
      ? [path.slice(at.length)]
      : [],
  );
  const named = [
    ...new Set(
      about.flatMap(([key = "", part]) =>
        !parts.some((copied) => copied === key)
          ? []
          : [key === "layout" && part !== undefined ? `layout.${part}` : key],
      ),
    ),
  ];

  return named.length === 0
    ? []
    : [
        {
          severity: "info",
          code: "project/copied",
          message: `What is refused in ${quoted(named)} was copied from ${calledOf(from)} by --like. Nothing was added. Mend the schema, or leave it out and write the config's own: ${flagFor(named, without)}`,
        },
      ];
};
