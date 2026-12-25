import type {
  HiddenScope,
  ManagedField,
  OwnScope,
  RecordScopes,
  Resource,
  SeenReference,
} from "@formationjs/resource";
import { commentText } from "@formationjs/core";
import { fieldName, inputFields, managedWith, supports } from "@formationjs/resource";

/**
 * What a resource's generated code has to keep of who is calling, worked out
 * once for everything that writes it: the two repositories, the handlers, the
 * description.
 *
 * `Guard.records` is the rules as resolved, and says more than any one
 * resource's code can act on: a rule for an operation the resource does not
 * have, a field that points at a hidden record in a resource nobody can write
 * to. And it says less: a field the server fills with who is calling is in the
 * schema and in no rule. `Kept` is the two together, cut down to what is
 * generated from. One reading of it, so that a repository and the handlers in
 * front of it cannot come to different answers about which method is asked as
 * somebody: they are separate modules, and a handler that passed a subject a
 * repository did not take would be a compile error in a project nobody has
 * touched.
 */
export type Kept = Readonly<{
  /** Who is given a record, where not every caller is. */
  read: HiddenScope | undefined;
  /** Whose a record is to replace or revise, where that is narrower than who sees it. */
  update: OwnScope | undefined;
  /** Whose a record is to delete, where that is narrower than who sees it. */
  delete: OwnScope | undefined;
  /**
   * The fields a client writes that hold the key of a record not everybody
   * may see, in schema order: a write is asked of each whether its caller is
   * given the record it names.
   */
  seen: readonly SeenReference[];
  /** The fields a create fills with who is calling. */
  stamps: readonly ManagedField[];
}>;

/**
 * What is kept for a resource, or nothing where its code is the code written
 * before there was a choice: no rule narrows anything it can do, nothing it
 * writes points at a hidden record, and no field of it is filled with a
 * caller.
 *
 * Nothing, and not a `Kept` of blanks, so that "is this resource generated
 * differently at all" is one test and every emitter makes it the same way. A
 * resource it is nothing for must come out byte for byte as it did.
 */
export const keptOf = (resource: Resource, records: RecordScopes | undefined): Kept | undefined => {
  const writable = supports(resource, "create") || supports(resource, "update");
  const read = records === undefined || records.read.kind === "all" ? undefined : records.read;
  const update =
    records === undefined || records.update.kind === "all" || !supports(resource, "update")
      ? undefined
      : records.update;
  const remove =
    records === undefined || records.delete.kind === "all" || !supports(resource, "delete")
      ? undefined
      : records.delete;
  // Only a field a client writes. One the server fills is the app's to get
  // right, as it is for a foreign key (`pointingFields`): nobody's request
  // named the record.
  const seen = writable
    ? (records?.seen ?? []).filter((reference) =>
        inputFields(resource).some((field) => fieldName(field) === reference.field),
      )
    : [];
  const stamps = supports(resource, "create") ? managedWith(resource, "created-by") : [];

  return read === undefined &&
    update === undefined &&
    remove === undefined &&
    seen.length === 0 &&
    stamps.length === 0
    ? undefined
    : { read, update, delete: remove, seen, stamps };
};

/** What a repository can be asked to do, by the name of its method. */
export type Asking = "list" | "read" | "create" | "revise" | "remove";

/**
 * Which of a repository's methods are asked as somebody: handed the caller's
 * subject, first, and required.
 *
 * Exactly the methods that read it, in both repositories. The generated
 * project compiles with `noUnusedParameters`, and that is wanted here: a
 * method said to be asked as somebody that did nothing with who is asking is
 * a rule that is not kept, and it should not compile.
 *
 * - A list, a read and a remove look for the caller where not every record
 *   is every caller's.
 * - A create writes the caller into a field, or asks whether the caller is
 *   given what it points at.
 * - A revise finds the record as its caller, and asks of what it writes what a
 *   create asks.
 *
 * Wherever one of these is true the operation is not open to `anyone`
 * (`resolveRecords` and `callerUnknown` refuse the config that would have it
 * so), so there is always a subject to hand over.
 */
export const asksWho = (kept: Kept | undefined): Readonly<Record<Asking, boolean>> => {
  const hidden = kept?.read !== undefined;
  const points = (kept?.seen.length ?? 0) > 0;

  return {
    list: hidden,
    read: hidden,
    create: points || (kept?.stamps.length ?? 0) > 0,
    revise: hidden || points,
    remove: hidden,
  };
};

/**
 * A schema's own text where a block comment of a generated module shows it:
 * the name of a field, a word of a record's state.
 *
 * A comment has no escapes, so what cannot be seen is written as its number
 * (core's `commentText`). And the two characters that end a block comment
 * are written with a space between them: a word that is `*\/` would end the
 * comment it is shown in, and what came after it in the schema would be code
 * in a module that decides which writes are refused. The value itself is
 * never taken from a comment, so this is a way to look at the text and not
 * the text.
 */
export const inComment = (text: string): string => commentText(text).replace(/\*\//g, "* /");

/**
 * Whether a repository still has `update`, the replace that is told a key and
 * a body and shown nothing.
 *
 * Not where anything has to be asked of the record as it is held, or of who
 * is writing: whether they are given it, whether it is theirs to change,
 * whether what they point it at is theirs to see. Every one of those is asked
 * inside a revise, about the record that is then written over. A replace
 * beside it would be a second way in that asks none of them, so it is not on
 * the type, its statement is not written, and a PUT that names no version is
 * a revise like any other.
 *
 * A resource that only has a field filled with its creator keeps it: a
 * replace never writes that field, and nothing is asked.
 *
 * Nor where a field of the resource is a record's state (`Resource.moves`).
 * Whether a write is a move there is, is asked of the word the record holds,
 * and a replace that was shown nothing would put any word over any other.
 * That is read off the resource and not off `kept`, which is nothing in a
 * project that asks nobody who they are: the moves hold there too.
 */
export const replaces = (kept: Kept | undefined, resource: Pick<Resource, "moves">): boolean =>
  resource.moves === undefined &&
  (kept === undefined ||
    (kept.read === undefined && kept.update === undefined && kept.seen.length === 0));

/**
 * Whether a handler has to know who is calling before it does anything else,
 * by operation: its repository method is asked as somebody, or the handler
 * asks something of the caller itself (whether a record is theirs to change,
 * whether they are in the list a create or a write leaves).
 */
export const namesCaller = (
  kept: Kept | undefined,
): Readonly<Record<"list" | "read" | "create" | "update" | "delete", boolean>> => {
  const asks = asksWho(kept);

  return {
    list: asks.list,
    read: asks.read,
    create: asks.create || kept?.read?.kind === "list-field",
    update: asks.revise || kept?.update !== undefined,
    delete: asks.remove || kept?.delete !== undefined,
  };
};

/**
 * Whether a record rule can answer 403: the caller could not be told apart
 * from another (a subject storage cannot hold), or a record they see is not
 * theirs to change. Either is the `forbidden` a role rule already answers
 * with, so nothing new is answered, only in more places.
 */
export const forbidsByRecord = (kept: Kept | undefined): boolean =>
  Object.values(namesCaller(kept)).some((named) => named);

/**
 * Whether a caller is given a record, as a TypeScript expression over the
 * record and the caller's subject, for a rule the record answers from a field
 * of its own.
 */
export const ownHolds = (
  scope: OwnScope,
  held: (field: string) => string,
  subject: string,
): string => {
  // No `default`: a new kind of rule has to say what "theirs" means for it.
  switch (scope.kind) {
    case "caller-field":
      return `${held(scope.field)} === ${subject}`;
    case "list-field":
      return `${held(scope.field)}.includes(${subject})`;
  }
};

/** A rule in words, for the comment above the code that keeps it. */
export const ruleInWords = (scope: HiddenScope, noun: string): string => {
  // No `default`: a new kind of rule has to be said in words too.
  switch (scope.kind) {
    case "caller-field":
      return `the caller whose subject \`${scope.field}\` holds: whoever made the ${noun}`;
    case "list-field":
      return `the callers whose subject is in \`${scope.field}\``;
    case "through":
      return `whoever is given the record \`${scope.field}\` points at`;
  }
};
