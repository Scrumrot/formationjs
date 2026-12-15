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
  | Readonly<{ kind: "take"; key: string; next: string }>
  /** It already holds what the template has. */
  | Readonly<{ kind: "same"; key: string; next: string }>
  /** Edited here, and the template did not change: nothing to carry. */
  | Readonly<{ kind: "keep"; key: string }>
  /** The project deleted it, and goes on without it. */
  | Readonly<{ kind: "deleted"; key: string }>
  /** Changed on both sides since `recorded`, the fingerprint of what both started from. */
  | Readonly<{ kind: "both"; key: string; next: string; existing: string; recorded: string }>
  /** A file of that name formation has no record of writing: what it started from is not known. */
  | Readonly<{ kind: "stranger"; key: string; next: string }>
  /** The template no longer has it, and nobody edited it. */
  | Readonly<{ kind: "drop"; key: string }>
  /** The template no longer has it, and somebody edited it: it stays, as the project's own. */
  | Readonly<{ kind: "release"; key: string }>;

export const stepFor = (
  { key, next, existing }: TemplateFile,
  manifest: Manifest,
): Step | undefined => {
  const recorded = manifest.files[key];

  if (next === undefined) {
    return existing === undefined
      ? undefined
      : isUntouched(key, existing, manifest)
        ? { kind: "drop", key }
        : { kind: "release", key };
  }
  if (existing === undefined) {
    return recorded === undefined ? { kind: "take", key, next } : { kind: "deleted", key };
  }
  if (fingerprintOf(key, existing) === fingerprintOf(key, next)) return { kind: "same", key, next };
  if (isUntouched(key, existing, manifest)) return { kind: "take", key, next };
  if (recorded === undefined) return { kind: "stranger", key, next };

  return recorded === fingerprintOf(key, next)
    ? { kind: "keep", key }
    : { kind: "both", key, next, existing, recorded };
};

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
