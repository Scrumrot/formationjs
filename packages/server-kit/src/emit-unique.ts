import type { Resource, Unique } from "@formationjs/resource";
import { uniqueFields } from "@formationjs/resource";

/**
 * What a write is told of a value another record has, at the field that says it
 * is unique. One wording for every language a service is written in, as the
 * messages of a file are (`CSV_MESSAGES`).
 *
 * Short, and what to do. It does not repeat the value, which the sender has,
 * and it does not say which record has it, which may be more than they may know.
 */
export const takenMessage = (unique: Unique): string =>
  unique.within.length === 0
    ? "Is already taken: send another value"
    : `Is already taken for the same ${unique.within.join(" and ")}: send another value`;

/**
 * The constraints of a resource as an app publishes them: each field that says
 * so, and every field its constraint is on.
 */
export const publishedUniques = (
  resource: Resource,
): readonly Readonly<{ field: string; on: readonly string[] }>[] =>
  (resource.uniques ?? []).map((unique) => ({ field: unique.field, on: uniqueFields(unique) }));
