import type { Operation, Resource } from "./resource.js";

/**
 * What a generated service puts on record of what it is asked.
 *
 * - `writes`: every attempt to change a record, those that were refused as
 *   much as those that changed something. It is what is written when nobody
 *   chose, and what was written before there was a choice, so a project that
 *   says nothing is regenerated to the code it has, to the character.
 * - `reads-and-writes`: those, and every request to read: a list, and one
 *   record by its key, refused or answered. An entry for each read is most of
 *   what such a record then holds, and every entry names who asked. That is a
 *   cost in storage and a question of who may read the record, and neither is
 *   the generator's to answer for a project. So it is asked for and never
 *   assumed.
 *
 * Here, and not in an emitter, because every emitter is held to it: the
 * TypeScript handlers every web framework binds, and the Rust ones. One list
 * of the values is what makes "all four record the same entries" a thing the
 * compiler holds them to.
 */
export const AUDITED = ["writes", "reads-and-writes"] as const;

export type Audited = (typeof AUDITED)[number];

/** What is put on record when nobody chose. */
export const DEFAULT_AUDITED: Audited = "writes";

/** Whether a name is one of the two: what a flag or a config key is held to. */
export const isAudited = (value: string): value is Audited =>
  AUDITED.some((known) => known === value);

/**
 * Whether an operation changes nothing, and only reads. Exhaustive on
 * purpose: a new operation has to say here which it is, or it would be one
 * that a project asking for its reads on record never sees there.
 */
const READS: Readonly<Record<Operation, boolean>> = {
  list: true,
  read: true,
  create: false,
  update: false,
  delete: false,
};

/** Whether an operation only reads: a list, or one record by its key. */
export const isRead = (operation: Operation): boolean => READS[operation];

/** Whether a resource can be asked to read anything at all. */
export const readsRecords = (resource: Resource): boolean => resource.operations.some(isRead);
