import type { Manifest } from "./write.js";
import { fingerprintOf, isUntouched } from "./write.js";

/**
 * What an upgrade does with each file a template has, decided from texts alone.
 *
 * A project is created from a template once, and its files are the project's
 * from then on. So a later version of the template is carried in the way a
 * colleague's change would be: where nobody here changed a file it is taken,
 * where nobody there did it is left, and where both did the two are merged, if
 * what both started from is known. Nothing is ever replaced that somebody
 * edited and that could not be merged.
 *
 * What both started from is known by its hash, which the manifest has held
 * for every file since the first version that wrote one. The text behind the
 * hash is found elsewhere (`base`), and is only used if it has that hash.
 *
 * Everything here is pure. The disk, the project's history and the program
 * that merges text are the caller's (`upgrade.ts`).
 */

export type TemplateFile = Readonly<{
  /** Manifest key: relative to the project's root, forward slashes. */
  key: string;
  /** What the template holds now, formatted as the project formats. Absent, it has no such file any more. */
  next?: string;
  /** What is on disk, or nothing. */
  existing?: string;
}>;

export type Step =
  /** Nobody edited it, or there was none: the template's file is written. */
  | Readonly<{ kind: "take"; key: string; next: string; existing?: string }>
  /** It already holds what the template has. */
  | Readonly<{ kind: "same"; key: string; next: string }>
  /** Edited here, and the template did not change: nothing to carry. */
  | Readonly<{ kind: "keep"; key: string; existing: string }>
  /** The project deleted it, and goes on without it. */
  | Readonly<{ kind: "deleted"; key: string }>
  /** Changed on both sides since `recorded`, the fingerprint of what both started from. */
  | Readonly<{ kind: "both"; key: string; next: string; existing: string; recorded: string }>
  /** A file of that name formation has no record of writing: what it started from is not known. */
  | Readonly<{ kind: "stranger"; key: string; next: string; existing: string }>
  /** The template no longer has it, and nobody edited it. */
  | Readonly<{ kind: "drop"; key: string }>
  /** The template no longer has it, and somebody edited it: it stays, as the project's own. */
  | Readonly<{ kind: "release"; key: string }>
  /**
   * The template no longer has it, and the project's config reads a resource
   * from it: it stays, edited or not, as the project's own.
   */
  | Readonly<{ kind: "schema"; key: string }>;

/**
 * `schemas` is the files the project's config names as its resources' schemas.
 * A starter schema is the project's once it is created: its config says what
 * is made of it, and no upgrade changes that file. One the template dropped was
 * removed all the same, and the resource went on being listed: the project
 * no longer synced, and one with a database had a table with nothing left
 * that said what it was.
 */
export const stepFor = (
  { key, next, existing }: TemplateFile,
  manifest: Manifest,
  schemas: ReadonlySet<string> = new Set(),
): Step | undefined => {
  const recorded = manifest.files[key];

  if (next === undefined) {
    return existing === undefined
      ? undefined
      : schemas.has(key)
        ? { kind: "schema", key }
        : isUntouched(key, existing, manifest)
          ? { kind: "drop", key }
          : { kind: "release", key };
  }
  if (existing === undefined) {
    return recorded === undefined ? { kind: "take", key, next } : { kind: "deleted", key };
  }
  if (fingerprintOf(key, existing) === fingerprintOf(key, next)) return { kind: "same", key, next };
  if (isUntouched(key, existing, manifest)) return { kind: "take", key, next, existing };
  if (recorded === undefined) return { kind: "stranger", key, next, existing };

  return recorded === fingerprintOf(key, next)
    ? { kind: "keep", key, existing }
    : { kind: "both", key, next, existing, recorded };
};

/**
 * The record with some files' conflicts settled. `settled` is the template's
 * text of each, by path, that the project was shown and has dealt with.
 *
 * Settling one by hand is a merge somebody made, so it is recorded as one:
 * what both sides start from is now the text that was shown. Then nothing
 * else has to know of it. The template unchanged, the file is one edited here
 * alone (`keep`), and the template changed again, only what it changed since
 * is merged, and a conflict is a new one.
 */
export const withSettled = (
  manifest: Manifest,
  settled: Readonly<Record<string, string>>,
): Manifest => ({
  ...manifest,
  files: {
    ...manifest.files,
    ...Object.fromEntries(
      Object.entries(settled).map(([key, shown]) => [key, fingerprintOf(key, shown)]),
    ),
  },
});

// ---- JSON, merged as the value it is ------------------------------------------
//
// The one file of a template nearly every project edits is its `package.json`,
// and merged as text it conflicts for nothing: a dependency added on the line
// below one whose version moved is two changes to neighbouring lines. As a
// value it is two changes to two names.

type Json = null | boolean | number | string | readonly Json[] | Readonly<{ [key: string]: Json }>;
type JsonObject = Readonly<{ [key: string]: Json }>;

export type JsonMerge = Readonly<{
  /** The project's value with the template's changes in it, the project's own kept where both changed one. */
  value: Json | undefined;
  /** What both changed, differently: the path of names to each. */
  conflicts: readonly (readonly string[])[];
}>;

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Equal as values, whatever order an object's names are in. */
const same = (left: Json | undefined, right: Json | undefined): boolean =>
  left === right ||
  (Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && left.every((item, at) => same(item as Json, right[at]))
    : isObject(left) &&
      isObject(right) &&
      Object.keys(left).length === Object.keys(right).length &&
      Object.keys(left).every(
        (name) => Object.hasOwn(right, name) && same(left[name], right[name]),
      ));

const member = (value: JsonObject, name: string): Json | undefined =>
  Object.hasOwn(value, name) ? value[name] : undefined;

export const mergeJson = (
  base: Json | undefined,
  mine: Json | undefined,
  theirs: Json | undefined,
  at: readonly string[] = [],
): JsonMerge => {
  if (same(mine, theirs) || same(base, theirs)) return { value: mine, conflicts: [] };
  if (same(base, mine)) return { value: theirs, conflicts: [] };

  // An array is one value. Two lists that each gained an item could be put
  // together, and whether their order means something is not ours to know.
  if (!isObject(mine) || !isObject(theirs)) return { value: mine, conflicts: [at] };

  const from = isObject(base) ? base : {};
  // The project's own order, and what only the template has after it.
  const names = [
    ...Object.keys(mine),
    ...Object.keys(theirs).filter((name) => !Object.hasOwn(mine, name)),
  ];
  const merged = names.map((name) => ({
    name,
    ...mergeJson(member(from, name), member(mine, name), member(theirs, name), [...at, name]),
  }));

  return {
    value: Object.fromEntries(
      merged.flatMap(({ name, value }) => (value === undefined ? [] : [[name, value] as const])),
    ),
    conflicts: merged.flatMap(({ conflicts }) => conflicts),
  };
};

/** One thing a JSON file says differently: the path of names to it, and the value on each side. */
export type JsonChange = Readonly<{
  at: readonly string[];
  from: Json | undefined;
  to: Json | undefined;
}>;

/**
 * What differs between two values, each named as deep as it can be: a version
 * that moved is that dependency and not "dependencies". An object that is only
 * on one side is gone into as well, so that a section that arrives is every
 * name in it.
 */
export const jsonChanges = (
  from: Json | undefined,
  to: Json | undefined,
  at: readonly string[] = [],
): readonly JsonChange[] => {
  if (same(from, to)) return [];
  if (
    (isObject(from) && (isObject(to) || to === undefined)) ||
    (from === undefined && isObject(to))
  ) {
    const [before, after] = [isObject(from) ? from : {}, isObject(to) ? to : {}];
    const names = [
      ...Object.keys(before),
      ...Object.keys(after).filter((name) => !Object.hasOwn(before, name)),
    ];

    // An empty object that comes or goes has no name in it to say it by.
    return names.length === 0
      ? [{ at, from, to }]
      : names.flatMap((name) =>
          jsonChanges(member(before, name), member(after, name), [...at, name]),
        );
  }

  return [{ at, from, to }];
};

/** How much of a value a line of a list has room for, and how much of that comes before where two differ. */
const SHOWN = 100;
const LEAD = 40;
const CUT = "...";

/**
 * A value of a JSON file, short enough to be read in a list. `beside` is the
 * value the same line shows with it: what it was, beside what it is.
 *
 * One that is too long is cut, and cut at its end only where that is where the
 * two differ. A script of 111 characters that gained a flag after the last of
 * them was shown as the same 97 twice, so the one line an upgrade from 0.7.0
 * had to say of a `package.json` said nothing. So what is shown starts a
 * little before the first character that differs, at the same place in both,
 * and the cut at the front is marked as the one at the end is.
 *
 * From its start where the two differ in the first half of what there is room
 * for: the start is what says which value it is, and is not given up for
 * nothing.
 */
export const shownValue = (value: Json | undefined, beside?: Json): string => {
  const text = JSON.stringify(value);

  if (text.length <= SHOWN) return text;

  // With nothing beside it there is nowhere it differs, and its start is what is shown.
  const other = beside === undefined ? "" : JSON.stringify(beside);
  const shared = Math.min(text.length, other.length);
  // Where one is the beginning of the other, they differ where it ends.
  const differs =
    Array.from({ length: shared }, (_, at) => at).find((at) => text[at] !== other[at]) ?? shared;
  const start = differs <= SHOWN / 2 ? 0 : differs - LEAD;
  const front = start === 0 ? "" : CUT;
  const rest = text.slice(start);
  const room = SHOWN - front.length;

  return `${front}${rest.length <= room ? rest : `${rest.slice(0, room - CUT.length)}${CUT}`}`;
};

/** The program that writes the rest of a project, as the package it is. */
const CLI_PACKAGE = "@formationjs/cli";

type CliNamed = Readonly<{ value: JsonObject; section: string; held: JsonObject; range: string }>;

/** Where a `package.json` names formation's own command, and by what range. */
const cliNamedIn = (text: string | undefined): CliNamed | undefined => {
  const value = ((): Json | undefined => {
    try {
      return text === undefined ? undefined : (JSON.parse(text) as Json);
    } catch {
      return undefined;
    }
  })();

  if (!isObject(value)) return undefined;

  return ["devDependencies", "dependencies", "optionalDependencies"].flatMap((section) => {
    const held = member(value, section);
    const range = isObject(held) ? member(held, CLI_PACKAGE) : undefined;

    return isObject(held) && typeof range === "string" ? [{ value, section, held, range }] : [];
  })[0];
};

/** The range a `package.json` names formation's own command by, wherever in it that is. */
export const cliRangeIn = (text: string | undefined): string | undefined => cliNamedIn(text)?.range;

/**
 * The path of the `package.json` that names formation's own command, among a
 * template's files, and the range it names it by. The project's own is asked
 * first. It is another where the root is a crate and the app beside it has a
 * package of its own (`web/package.json`), which names it for the run that
 * goes through the app in a browser.
 */
export const cliNamedAmong = (
  files: readonly Readonly<{ path: string; content: string }>[],
): Readonly<{ path: string; range: string }> | undefined =>
  files
    .filter(({ path }) => path === "package.json" || path.endsWith("/package.json"))
    .flatMap(({ path, content }) => {
      const range = cliRangeIn(content);

      return range === undefined ? [] : [{ path, range }];
    })
    .sort((one, other) => one.path.split("/").length - other.path.split("/").length)[0];

/**
 * A `package.json` with another range for formation's own command, in the
 * section it is already in, and the path of names to it. Nothing where the
 * file does not name the command: which section it would go in is not ours to
 * choose.
 */
export const withCliRange = (
  text: string,
  range: string,
): Readonly<{ content: string; at: readonly string[] }> | undefined => {
  const named = cliNamedIn(text);

  return named === undefined
    ? undefined
    : {
        content: `${JSON.stringify(
          { ...named.value, [named.section]: { ...named.held, [CLI_PACKAGE]: range } },
          null,
          2,
        )}\n`,
        at: [named.section, CLI_PACKAGE],
      };
};

/**
 * Whether a range leaves a version out, where that can be told: a version by
 * itself, or one with `^` or `~` before it, which is every range formation
 * writes. Of anything else (`workspace:*`, a path, a tag, two ranges) it is
 * not said, since npm's whole grammar is not worth a guess.
 */
export const leavesOut = (range: string, version: string): boolean => {
  const asked = /^([\^~]?)(\d+)\.(\d+)\.(\d+)$/.exec(range);
  const held = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);

  if (asked === null || held === null) return false;

  const [major = 0, minor = 0, patch = 0] = asked.slice(2).map(Number);
  const [heldMajor = 0, heldMinor = 0, heldPatch = 0] = held.slice(1).map(Number);
  const older =
    heldMajor < major ||
    (heldMajor === major && (heldMinor < minor || (heldMinor === minor && heldPatch < patch)));

  if (asked[1] === "") return range !== version;
  if (older || heldMajor !== major) return true;
  // Below 1.0 a caret holds the minor, and below 0.1 the patch.
  return asked[1] === "~" || major === 0
    ? heldMinor !== minor || (asked[1] === "^" && minor === 0 && heldPatch !== patch)
    : false;
};
