import { withArticle, startingWithArticle } from "@formationjs/core";
import type { Operation, Resource } from "./resource.js";
import {
  CALLER_SUBJECT_MAX,
  movedTo,
  fieldName,
  holdsNull,
  kindNamed,
  refusesNames,
  requiredInRecord,
  uniqueFields,
} from "./resource.js";

/**
 * Who may do what to a resource.
 *
 * A schema says what a record is and nothing about who may touch it, so this
 * is the one part of a resource that is written down beside the schema and not
 * read out of it: in the project's config, as a rule per operation.
 *
 * Two decisions shape everything below.
 *
 * Nothing is granted by leaving it out. Once a project identifies its callers,
 * every operation of every resource has to say who it is open to, and an
 * operation no rule covers stops the run (`resolveAccess`). The alternatives
 * were both worse: an unstated operation that is open is the mistake access
 * rules exist to prevent, and one that is closed to everybody is a route that
 * answers 403 forever and looks like a bug in whatever calls it.
 *
 * And an open operation is said out loud, as `"anyone"`. It is a word and not
 * an empty list, because an empty list of roles reads equally well as "nobody"
 * and as "no restriction", and a file that decides who reads a record should
 * not have a spelling that means both.
 */

/** Who an operation is open to. */
export type Grant =
  /** Whoever asks, identified or not. */
  | Readonly<{ kind: "anyone" }>
  /** Whoever the app could identify, whatever roles they hold. */
  | Readonly<{ kind: "signed-in" }>
  /** Whoever holds at least one of these roles. Never empty. */
  | Readonly<{ kind: "roles"; roles: readonly string[] }>;

/** A grant as a config file spells it: one of the two words, or a list of roles. */
export type GrantText = "anyone" | "signed-in" | readonly string[];

/**
 * What a rule can be written for: an operation, or `write`, which stands for
 * the three that change a record. `read` is an operation and also stands for
 * `list`, since a caller who may read every record one at a time has been
 * told nothing new by a page of them.
 */
export type AccessRule = Operation | "write";

/** Every rule name, in the order a config file is written back in. */
export const accessRules: readonly AccessRule[] = [
  "read",
  "write",
  "list",
  "create",
  "update",
  "delete",
];

/** The rules as written: any of the six names, each with a grant. */
export type AccessRules = Readonly<Partial<Record<AccessRule, GrantText>>>;

/** A grant for each operation a resource has. */
export type Access = Readonly<Partial<Record<Operation, Grant>>>;

/**
 * Where each operation's grant is looked for, nearest first. Exhaustive on
 * purpose: a new operation has to say which rule covers it, or it would be an
 * operation no config could open.
 */
const COVERED_BY: Readonly<Record<Operation, readonly AccessRule[]>> = {
  list: ["list", "read"],
  read: ["read"],
  create: ["create", "write"],
  update: ["update", "write"],
  delete: ["delete", "write"],
};

/** One thing wrong with the rules as written, and the rule it is wrong with, if it is one. */
export type AccessProblem = Readonly<{ rule?: string; message: string }>;

export type AccessReading =
  | Readonly<{ kind: "read"; rules: AccessRules }>
  | Readonly<{ kind: "unreadable"; problems: readonly AccessProblem[] }>;

const WORDS: readonly string[] = ["anyone", "signed-in"];

const isRule = (name: string): name is AccessRule => accessRules.some((rule) => rule === name);

/** What an author is told to do about a rule nobody could pass, where the rule is for an operation. */
const LEAVE_OPERATION_OUT = 'leave the operation out of "operations"';

/**
 * What is wrong with one rule's grant, in the words a config file's author is
 * told. `otherwise` is the way out of a rule that names no role, which is not
 * the same for an operation and for a move.
 */
const grantProblems = (
  rule: string,
  value: unknown,
  otherwise: string = LEAVE_OPERATION_OUT,
): readonly AccessProblem[] => {
  if (typeof value === "string") {
    return WORDS.includes(value)
      ? []
      : [
          {
            rule,
            message: `"${rule}" is "${value}", which is neither "anyone" nor "signed-in". A role is written in a list: ["${value}"].`,
          },
        ];
  }

  if (!Array.isArray(value) || !value.every((role): role is string => typeof role === "string")) {
    return [{ rule, message: `"${rule}" must be "anyone", "signed-in" or a list of role names.` }];
  }

  return [
    // Nobody holds one of no roles. That is a route nobody can call, which is
    // an operation to leave out of "operations", not a rule to write.
    ...(value.length === 0
      ? [
          {
            rule,
            message: `"${rule}" lists no roles, so nobody could do it. Name a role, or ${otherwise}.`,
          },
        ]
      : []),
    ...value
      .filter((role) => role.trim() === "")
      .slice(0, 1)
      .map(() => ({ rule, message: `"${rule}" has a role with no name.` })),
    // The two words mean something only on their own. In a list, "anyone" is a
    // role called anyone, which is not what whoever wrote it meant.
    ...value
      .filter((role) => WORDS.includes(role))
      .map((role) => ({
        rule,
        message: `"${rule}" lists "${role}" as a role. To open it to ${role === "anyone" ? "everybody" : "everybody who is signed in"}, write "${role}" on its own, without the brackets.`,
      })),
    ...[...new Set(value.filter((role, index) => value.indexOf(role) !== index))].map((role) => ({
      rule,
      message: `"${rule}" lists the role "${role}" more than once.`,
    })),
  ];
};

/**
 * The rules out of whatever a config file held under `access`, or everything
 * wrong with it. Everything, and not the first thing: a file is fixed in one
 * edit when it is told all of what is wrong with it.
 */
export const readAccess = (value: unknown): AccessReading => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      kind: "unreadable",
      problems: [
        {
          message: `"access" must be an object of rules, such as { "read": "signed-in", "write": ["maintainer"] }.`,
        },
      ],
    };
  }

  const entries = Object.entries(value);
  const problems: readonly AccessProblem[] = entries.flatMap(([rule, grant]) =>
    isRule(rule)
      ? grantProblems(rule, grant)
      : [
          {
            rule,
            message: `"${rule}" is not something a rule can be written for. Known: ${accessRules.join(", ")}.`,
          },
        ],
  );

  return problems.length > 0
    ? { kind: "unreadable", problems }
    : // Every entry was just checked: a known rule, holding a word or a list of names.
      { kind: "read", rules: Object.fromEntries(entries) as AccessRules };
};

const grantOf = (text: GrantText): Grant =>
  text === "anyone" || text === "signed-in"
    ? { kind: text }
    : { kind: "roles", roles: [...(text as readonly string[])] };

export type ResolvedAccess =
  | Readonly<{
      kind: "resolved";
      access: Access;
      /**
       * Rules that cover no operation the resource has: a `delete` rule for a
       * resource that cannot be deleted from. Harmless, and worth saying,
       * because it is what a rule written for the wrong resource looks like.
       */
      unused: readonly AccessRule[];
    }>
  /** Operations no rule covers. Nothing is granted by leaving it out: see the top of this file. */
  | Readonly<{ kind: "unstated"; operations: readonly Operation[] }>;

/** The grant each of a resource's operations has under the rules, looked for nearest rule first. */
export const resolveAccess = (
  rules: AccessRules,
  operations: readonly Operation[],
): ResolvedAccess => {
  const found = operations.map((operation) => {
    const rule = COVERED_BY[operation].find((name) => rules[name] !== undefined);
    const text = rule === undefined ? undefined : rules[rule];

    return { operation, rule, grant: text === undefined ? undefined : grantOf(text) };
  });
  const unstated = found.filter((entry) => entry.grant === undefined);
  const used = found.flatMap((entry) => (entry.rule === undefined ? [] : [entry.rule]));

  return unstated.length > 0
    ? { kind: "unstated", operations: unstated.map((entry) => entry.operation) }
    : {
        kind: "resolved",
        access: Object.fromEntries(
          found.flatMap((entry) =>
            entry.grant === undefined ? [] : [[entry.operation, entry.grant]],
          ),
        ),
        unused: accessRules.filter((rule) => rules[rule] !== undefined && !used.includes(rule)),
      };
};

/**
 * Whether any operation asks who is calling. A resource open to anyone in
 * every operation is not guarded: its routes need no caller, and are generated
 * as they would be for a project with no rules at all.
 */
export const isGuarded = (access: Access): boolean =>
  Object.values(access).some((grant) => grant.kind !== "anyone");

/**
 * A grant nobody holds: named roles, and none named. It is what an operation
 * is given when rules that should have covered it did not (see
 * `closedWhereUnstated`), and it is never what a config can state, since
 * `readAccess` refuses an empty list.
 */
export const NO_ONE: Grant = { kind: "roles", roles: [] };

/**
 * The access with every one of a resource's operations stated. An operation
 * the map leaves out is closed to everybody, not open to anybody.
 *
 * The commands never hand over such a map: `resolveAccess` reports an
 * operation no rule covers, and they stop. This is for whoever calls an
 * emitter without going through it. What they get for an omission then is a
 * route that answers 403 until somebody says who may use it, where reading a
 * missing grant as `anyone` would have served it to the world in silence.
 */
export const closedWhereUnstated = (access: Access, operations: readonly Operation[]): Access =>
  Object.fromEntries(operations.map((operation) => [operation, access[operation] ?? NO_ONE]));

/**
 * Every role the rules name, each once, in alphabetical order: the roles an
 * operation is open to, and the roles a move of a record's state is
 * (`MoveGrants`). One list, because whatever reads it asks one question:
 * which roles does somebody need to be let through everywhere.
 */
export const rolesNamed = (access: Access, moves: MoveGrants = []): readonly string[] =>
  [
    ...new Set(
      [...Object.values(access), ...moves.map((move) => move.grant)].flatMap((grant) =>
        grant.kind === "roles" ? grant.roles : [],
      ),
    ),
  ].sort();

// ---- Who may make a move ------------------------------------------------------------

/**
 * Who may move a record to a word of its state, where the schema gives a
 * field moves (`Resource.moves`).
 *
 * Which moves there are is the schema's to say: it is what a record is. Who
 * may make one is said here, beside `access` and for its reason: a schema
 * says nothing about who may touch a record. So the config has a third key
 * per resource, `moves`, with a grant for a word, written as `access` writes
 * one: `{ "approved": ["approver"], "rejected": ["approver"] }`.
 *
 * By the word a record is moved to, and not by the pair of words. "Who may
 * approve" is the question people ask, and it has one answer however a record
 * came to be where it is. A project that needs the pair has no way to say it.
 *
 * It narrows and opens nothing, as `records` does. A move is an update: its
 * caller needs the grant for `update` and has to pass the rule for whose the
 * record is, as for any update, and where a word is named here its grant as
 * well. A word with no entry asks nothing more. And nothing here makes a move
 * there is not: one the schema does not list is refused whoever asks.
 *
 * A list of pairs and never an object keyed by the words, in both types
 * below, for the reason `Moves` gives: the words are the schema author's.
 */

/** The grants as a config states them: for each word it names, who may move a record to it. */
export type MoveRules = readonly Readonly<{ to: string; grant: GrantText }>[];

/** The same, resolved: what a resource is generated with. Empty where the config states none. */
export type MoveGrants = readonly Readonly<{ to: string; grant: Grant }>[];

export type MovesReading =
  | Readonly<{ kind: "read"; rules: MoveRules }>
  | Readonly<{ kind: "unreadable"; problems: readonly AccessProblem[] }>;

/**
 * The grants out of whatever a config file held under `moves`, or everything
 * wrong with how it is written. Only how it is written: whether a word is one
 * a move leads to is known where the schema is (`resolveMoves`).
 *
 * The keys are read with `Object.entries`, an object's own keys, so a config
 * that names `__proto__` or `constructor` names a word.
 */
export const readMoves = (value: unknown): MovesReading => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      kind: "unreadable",
      problems: [
        {
          message: `"moves" must be an object of grants by the word a record is moved to, such as { "approved": ["approver"] }: each "anyone", "signed-in" or a list of role names.`,
        },
      ],
    };
  }

  const entries = Object.entries(value);
  const problems = entries.flatMap(([word, grant]) =>
    grantProblems(
      word,
      grant,
      'take the move out of "x-formation-moves" in the schema, where nobody is to make it',
    ),
  );

  return problems.length > 0
    ? { kind: "unreadable", problems }
    : // Every entry was just checked: a word or a list of names.
      {
        kind: "read",
        rules: entries.map(([to, grant]) => ({ to, grant: grant as GrantText })),
      };
};

export type ResolvedMoves =
  | Readonly<{ kind: "resolved"; moves: MoveGrants }>
  | Readonly<{ kind: "refused"; problems: readonly AccessProblem[] }>;

/**
 * The grants on moves held against the resource they are written for, and
 * against who may ask it anything: what it is generated with, or everything
 * that keeps a grant from meaning what it says.
 *
 * Each is refused and not passed over, for the reason a record rule is: a
 * grant that does nothing is one its author believes is asked.
 *
 * - The resource has no field with moves, or cannot be updated: nothing moves
 *   a record, so nothing would ask.
 * - A word no move leads to: it is not a word of the field, or no word lists
 *   it. Nobody is ever moved there, so nobody would ever be asked.
 * - An update is open to anyone, and a move asks for more. A move is an
 *   update first, and one that anyone may send is described, sent and read
 *   as a request that need not say who is calling: the description leaves
 *   the 401 out and the client sends no credentials. Which operations ask is
 *   read by operation in each of those, so this is refused here once and
 *   not taught to each.
 */
export const resolveMoves = (
  rules: MoveRules,
  resource: Pick<Resource, "name" | "moves" | "operations">,
  access: Access,
): ResolvedMoves => {
  const moves = resource.moves;

  if (moves === undefined) {
    return {
      kind: "refused",
      problems: [
        {
          message: `"moves" says who may move ${withArticle(resource.name)} to a word of its state, and its schema gives no field moves: none has "x-formation-moves". Add the keyword to the field that is the state, or take "moves" out.`,
        },
      ],
    };
  }

  if (!resource.operations.includes("update")) {
    return {
      kind: "refused",
      problems: [
        {
          message: `"moves" says who may move ${withArticle(resource.name)} to a word of "${moves.field}", and ${resource.name} has no "update" operation, so no route moves one. Add "update" to its "operations", or take "moves" out.`,
        },
      ],
    };
  }

  const reached = movedTo(moves);
  // An empty object is a rule too (no word follows any other), and then
  // there is no word to list: "Known: ." would say nothing.
  const known =
    reached.length === 0
      ? `The schema lists no move of "${moves.field}" at all, so there is no word to write a grant for: take "moves" out.`
      : `Known: ${quoted(reached)}.`;
  const asks = rules.filter((rule) => rule.grant !== "anyone");
  const problems: readonly AccessProblem[] = [
    ...rules
      .filter((rule) => !reached.includes(rule.to))
      .map((rule) => ({
        rule: rule.to,
        message: moves.words.includes(rule.to)
          ? `"moves" names "${rule.to}", and no move of "${moves.field}" leads to it: no word lists it under "x-formation-moves" in the schema. Nobody would ever be asked. ${known}`
          : `"moves" names "${rule.to}", which is not a word of "${moves.field}". A grant is written for the word a record is moved to. ${known}`,
      })),
    // A move is an update first. Where anyone may update, the routes, their
    // description and the client all take an update to be a request that need
    // not say who sent it, and a grant here would be asked of nobody.
    ...(asks.length > 0 && access.update?.kind === "anyone"
      ? [
          {
            message: `"moves" asks who is calling (${quoted(asks.map((rule) => rule.to))}), and "access" opens "update" of ${resource.name} to "anyone": a move is an update, and one that anyone may send is sent with nothing to say who is calling. Open "update" to "signed-in" or to roles, or take the grant off the move.`,
          },
        ]
      : []),
  ];

  return problems.length > 0
    ? { kind: "refused", problems }
    : {
        kind: "resolved",
        moves: rules.map((rule) => ({ to: rule.to, grant: grantOf(rule.grant) })),
      };
};

/** The grant a move to a word asks for besides the one for an update, or nothing where none is stated. */
export const moveGrant = (moves: MoveGrants, to: string): Grant | undefined =>
  moves.find((move) => move.to === to)?.grant;

// ---- Which records -----------------------------------------------------------------

/**
 * Which records a caller is given, among those the rules above let them ask
 * for.
 *
 * `access` says who may ask. It knows a caller and an operation and nothing
 * of the record, so "only its author" and "the members of its thread" cannot
 * be written there. This is the other half, written beside it in the config
 * under `records`: for seeing a record and for changing one, either every
 * record (`"all"`) or the name of one field of the record that says whose it
 * is.
 *
 * It is a key of its own, and not a new kind of grant, so that it can only
 * narrow. Nothing written under `records` opens an operation `access` closes,
 * and nothing about `access` moves: every grant, every published rule and
 * every refusal for who is calling is what it was before there was this.
 *
 * Three kinds of field say whose a record is:
 *
 * - one the server fills with who created the record (`created-by`, a field
 *   that says `x-formation-caller`): the record is that one caller's;
 * - a list of text: the record is for the callers it names;
 * - a field that points at another record: the record is for whoever may see
 *   that one. For seeing only, and one step only.
 *
 * A caller is known by their subject and nothing else. Text a client sends
 * in one field is never one of the three: whoever writes a record could
 * write somebody else's name there.
 *
 * As with `access`, nothing is settled by leaving it out. A resource that
 * states `records` says `"all"` aloud wherever it means it, and one that
 * points at a resource whose records are not everybody's has to state
 * `records` of its own (`resolveRecords`): the child nobody thought about is
 * where a record that was hidden is usually read.
 */

/**
 * What a record rule can be written for: seeing a record, or `write`, which
 * stands for the two that change one. There is no rule for `list`, which is
 * given the records `read` gives and no others, and none for `create`, where
 * there is no record yet to ask whose it is.
 */
export type RecordRule = "read" | "write" | "update" | "delete";

/** Every record rule's name, in the order a config file is written back in. */
export const recordRules: readonly RecordRule[] = ["read", "write", "update", "delete"];

/** What a record rule says where every record is meant. A word, as `"anyone"` is, and for its reason. */
export const ALL_RECORDS = "all";

/** The record rules as written: any of the four names, each `"all"` or the name of a field. */
export type RecordRules = Readonly<Partial<Record<RecordRule, string>>>;

export type RecordsReading =
  | Readonly<{ kind: "read"; rules: RecordRules }>
  | Readonly<{ kind: "unreadable"; problems: readonly AccessProblem[] }>;

const isRecordRule = (name: string): name is RecordRule =>
  recordRules.some((rule) => rule === name);

/**
 * What is said of a name `access` has a rule for and `records` has not. Both
 * are operations somebody would reasonably look for here, so each is told
 * where its answer is and not only that it is unknown.
 */
const NO_RECORD_RULE: Readonly<Record<Exclude<AccessRule, RecordRule>, string>> = {
  list: 'A list holds the records "read" gives a caller, and no others, so "read" is the rule for it.',
  create:
    'A create has no record yet to ask whose it is. Who may create one is said under "access".',
};

const isUnruled = (name: string): name is keyof typeof NO_RECORD_RULE =>
  Object.hasOwn(NO_RECORD_RULE, name);

/**
 * The record rules out of whatever a config file held under `records`, or
 * everything wrong with how it is written. Only how it is written: whether a
 * field it names is one a rule can go by is known where the schema is
 * (`resolveRecords`).
 */
export const readRecords = (value: unknown): RecordsReading => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      kind: "unreadable",
      problems: [
        {
          message: `"records" must be an object of rules, such as { "read": "members", "write": "author" }: each "${ALL_RECORDS}", or the name of the field that says whose a record is.`,
        },
      ],
    };
  }

  const entries = Object.entries(value);
  const problems: readonly AccessProblem[] = entries.flatMap(([rule, named]) =>
    !isRecordRule(rule)
      ? [
          {
            rule,
            message: `"${rule}" is not something a record rule can be written for. Known: ${recordRules.join(", ")}.${isUnruled(rule) ? ` ${NO_RECORD_RULE[rule]}` : ""}`,
          },
        ]
      : typeof named === "string" && named.trim() !== ""
        ? []
        : [
            {
              rule,
              message: `"${rule}" must be "${ALL_RECORDS}" or the name of one of the record's own fields.`,
            },
          ],
  );

  return problems.length > 0
    ? { kind: "unreadable", problems }
    : // Every entry was just checked: a known rule, holding some text.
      { kind: "read", rules: Object.fromEntries(entries) as RecordRules };
};

/** A rule a record answers from a field of its own. */
export type OwnScope =
  /** The record is the one caller's whose subject the server wrote into this field when it was made. */
  | Readonly<{ kind: "caller-field"; field: string }>
  /** The record is for every caller whose subject this field, a list of text, holds. */
  | Readonly<{ kind: "list-field"; field: string }>;

/**
 * Which records a caller may change, of the ones they may see: every one, or
 * the ones a field of the record's own says are theirs. Not through another
 * record. "Whoever owns the thread may delete its messages" is a rule nobody
 * can write yet, and until one can, no emitter has that case to answer.
 */
export type WriteScope = Readonly<{ kind: "all" }> | OwnScope;

/**
 * Which records a caller may see: every one, the ones a field of the
 * record's own says are theirs, or the ones that point at a record they may
 * see.
 *
 * `through` carries the resource pointed at whole, and that resource's own
 * rule, already read. Whole, because what stores it names a column by all of
 * the resource's fields and not by one field's name, so the name of the
 * field alone would not say where to look. And already read, so that nothing
 * generated has to find another resource's rules for itself: that rule is
 * always a field of the other record's own, since a rule follows one step
 * and a record that is everybody's is not one to go through.
 */
export type RecordScope =
  | WriteScope
  | Readonly<{
      kind: "through";
      /** This resource's field that holds the other record's key. One of its `references`. */
      field: string;
      /** The resource pointed at, as it is generated. */
      to: Resource;
      /** Who may see a record of `to`, by a field of that record. */
      scope: OwnScope;
    }>;

/**
 * Who may see a record of a resource whose records are not everybody's: by a
 * field of the record's own, or by the record it points at.
 */
export type HiddenScope = Exclude<RecordScope, Readonly<{ kind: "all" }>>;

/**
 * A field of a resource that points at a record not everybody may see: the
 * field, the resource pointed at, and who may see one of its records.
 *
 * The record pointed at may itself be seen through another (a reaction
 * points at a message, which is seen by its thread's members), and that is
 * carried here as it is in `read`. Leaving it out would leave the one
 * question unasked that tells a caller a hidden record is there.
 *
 * What a create and an update of the pointing resource have to ask, whatever
 * its own rules are: a caller who names a record they cannot see is answered
 * as one who names a record that is not there, or the answer would say that
 * it is.
 */
export type SeenReference = Readonly<{ field: string; to: Resource; scope: HiddenScope }>;

/**
 * A resource's record rules, held against its schema and against the rules
 * of the resources it points at: what its config states under `records`, as
 * something to `switch` on.
 *
 * `update` and `delete` are asked only of a record the caller already sees,
 * so each narrows `read` and never widens it. One that the resource has no
 * operation for, and that no rule was written for, is `all`: there is nothing
 * to narrow, and nothing is generated that would read it.
 *
 * Where any of this narrows an operation, that operation is not open to
 * `anyone` (`resolveRecords` refuses it), so a caller there always has a
 * subject to be looked for.
 */
export type RecordScopes = Readonly<{
  read: RecordScope;
  update: WriteScope;
  delete: WriteScope;
  /**
   * The fields that point at a record not everybody may see, in schema
   * order. The field `read` goes through, where it goes through one, is
   * among them.
   */
  seen: readonly SeenReference[];
}>;

/**
 * A resource of a project as another one's record rules have to know it:
 * itself, the rules its config states, and who may ask it anything.
 *
 * `access` is the grant of each of its operations, as `resolveAccess` gave
 * it. A rule of one resource that reaches another is held against it: a
 * record rule is asked of the record, and says nothing of whether the caller
 * may ask that resource at all. Left out where the rules could not be read
 * that way (nothing is then generated for the project, and that resource says
 * why), and nothing is held against a grant that is not known.
 */
export type RecordsStated = Readonly<{
  resource: Resource;
  rules: RecordRules | undefined;
  access?: Access;
}>;

/**
 * What is wrong with a resource's record rules, one word for each thing that
 * can be, so that whoever is handed one can tell them apart without reading
 * the sentence.
 */
export type RecordProblemKind =
  /** `read`, or a rule for a write the resource has, is not stated. */
  | "unstated"
  /** The field named is not there, may be blank, or is not one of the three kinds. */
  | "field-unusable"
  /** The field named is text a client sends. */
  | "field-sent"
  /** `"all"`, in a resource with a field of that name a rule could have meant. */
  | "all-ambiguous"
  /** A rule for a write names a field that points at another record. */
  | "write-through"
  /** `read` goes through to a resource whose records are everybody's. */
  | "target-open"
  /** `read` goes through to a resource whose own `read` goes through again. */
  | "target-through"
  /** `read` goes through to a resource whose own rules cannot be used. */
  | "target-unusable"
  /** An operation a rule narrows is open to `anyone`. */
  | "anonymous"
  /** Records that are not everybody's, under a key that tells of them. */
  | "key-tells"
  /** Records that are not everybody's, with a value no two share: a taken one tells of them. */
  | "unique-tells"
  /** The resource points at one whose records are not everybody's, and states no rules. */
  | "records-unstated"
  /** An operation is open to callers the resource it reaches would not let read. */
  | "access-wider"
  /** The resource reaches hidden records of one that nobody may read or list at all. */
  | "target-unread"
  /** A warning: a record shows the key of one its reader may not be given. */
  | "key-shown"
  /** A warning: a read-only field points at a hidden record, and nothing asks whose that one is. */
  | "reference-unasked"
  /** A warning: a value no two share is told to a caller who may write a record and read none. */
  | "unique-shown";

export type RecordProblem = Readonly<{
  kind: RecordProblemKind;
  /** The rule it is wrong with, if it is one. */
  rule?: RecordRule;
  message: string;
}>;

export type ResolvedRecords =
  | Readonly<{
      kind: "resolved";
      /** Absent where the config states no `records` for the resource, and nothing asks it to. */
      records?: RecordScopes;
      /** Rules that cover no operation the resource has. Said, and harmless: see `ResolvedAccess`. */
      unused: readonly RecordRule[];
      /**
       * What the rules give away as they stand, and are kept all the same:
       * said, so that whoever wrote them has read it once. Never anything
       * that keeps a rule from being kept (that is `refused`).
       */
      warnings: readonly RecordProblem[];
    }>
  /** Everything wrong with the rules, and not the first thing. */
  | Readonly<{ kind: "refused"; problems: readonly RecordProblem[] }>;

/** What one field is to a rule that names it. */
type Place =
  | OwnScope
  | Readonly<{ kind: "reference"; field: string; to: string }>
  | Readonly<{ kind: "sent"; field: string }>
  | Readonly<{ kind: "unusable"; because: string }>;

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/**
 * What the field of a resource that a rule names is, for the rule's purpose.
 *
 * A field a record may hold nothing in is refused whatever kind it is. A
 * record with no list of callers, or one that points at nothing, would be
 * nobody's or everybody's, and neither is what "its members" says.
 */
const placeOf = (resource: Resource, name: string): Place => {
  const field = resource.fields.find((candidate) => fieldName(candidate) === name);

  if (field === undefined) {
    return {
      kind: "unusable",
      because: name.includes(".")
        ? "a rule reads one of the record's own fields, and not one inside another"
        : `${withArticle(resource.name)} has no field of that name`,
    };
  }

  // Held to being required, read-only, plain text where the resource was
  // read (`resource/caller-unusable`), so there is nothing left to ask.
  if (resource.managed.some((entry) => entry.name === name && entry.role === "created-by")) {
    return { kind: "caller-field", field: name };
  }

  const blank = !requiredInRecord(field) || holdsNull(field);
  const reference = resource.references.find((candidate) => candidate.field === name);

  if (reference !== undefined) {
    if (blank) {
      return {
        kind: "unusable",
        because:
          "a record may hold nothing in it, and a record that points at nothing would be nobody's to see",
      };
    }

    // As for a read-only list below, and worse. What fills the field is the
    // app's own function, which is handed the body and not the caller: a
    // create would be asked nothing about the record it lands under, and
    // would leave a record its own maker is not given.
    return resource.managed.some((entry) => entry.name === name)
      ? {
          kind: "unusable",
          because:
            "it is read-only, so no request names the record it points at, and what fills it is not told who is calling",
        }
      : { kind: "reference", field: name, to: reference.to.name };
  }

  if (field.shape.kind === "array") {
    const items = field.shape.of;

    if (items.kind !== "string") {
      return {
        kind: "unusable",
        because: `it is a list, and not one of text: a caller is named by their subject, which is text`,
      };
    }
    if (blank) {
      return {
        kind: "unusable",
        because: "a record may hold nothing in it, and a record with no list would be nobody's",
      };
    }
    // What fills a read-only list is the app's own function, and that is not
    // told who is calling, so nothing could put whoever creates a record
    // into the list that decides who sees it.
    if (resource.managed.some((entry) => entry.name === name)) {
      return {
        kind: "unusable",
        because:
          "it is read-only, so no caller is put in it by a request, and what fills it is not told who is calling",
      };
    }

    const refused = refusesNames(items);

    return refused.length > 0
      ? {
          kind: "unusable",
          because: `its items' own rules refuse some callers' names (${refused.join(", ")}; a name is any text of up to ${CALLER_SUBJECT_MAX} characters), and the server adds the name of whoever creates a record to the list a "read" rule names`,
        }
      : { kind: "list-field", field: name };
  }

  return field.shape.kind === "string"
    ? { kind: "sent", field: name }
    : {
        kind: "unusable",
        because: `it holds ${kindNamed(field.shape)}, which does not say whose a record is`,
      };
};

const isOwn = (place: Place): place is OwnScope =>
  place.kind === "caller-field" || place.kind === "list-field";

/** The fields of a resource a rule can name: all three kinds for `read`, and a record's own two for a write. */
const nameable = (resource: Resource, rule: RecordRule): readonly string[] =>
  resource.fields
    .map(fieldName)
    // The word for every record is never read as a field: see `all-ambiguous`.
    .filter((name) => name !== ALL_RECORDS)
    .filter((name) => {
      const place = placeOf(resource, name);

      return isOwn(place) || (rule === "read" && place.kind === "reference");
    });

/** What a rule may say instead, as the last sentence of a refusal. */
const canName = (resource: Resource, rule: RecordRule): string => {
  const names = nameable(resource, rule);

  return names.length === 0
    ? `${startingWithArticle(resource.name)} has no field "${rule}" can name: one the server fills with who created the record ("x-formation-caller": "creator" on required, read-only text), or a required list of text${rule === "read" ? ", or a required field that points at another record" : ""}. Until it has, the rule is "${ALL_RECORDS}".`
    : `"${rule}" can be "${ALL_RECORDS}", or name ${quoted(names)}.`;
};

/** The operations each rule narrows, and so the ones that must know who is calling where it is not `all`. */
const NARROWED_BY: Readonly<Record<Exclude<RecordRule, "write">, readonly Operation[]>> = {
  // Every one of them: a list and a read are given only what it gives, an
  // update and a delete are asked only of a record it gives, and a create
  // has to leave a record its creator can see.
  read: ["list", "read", "create", "update", "delete"],
  update: ["update"],
  delete: ["delete"],
};

type Settled<S> = Readonly<{ scope?: S; problems: readonly RecordProblem[] }>;

/**
 * Whether everybody one grant lets through is let through by another: whether
 * the first is no wider. `anyone` admits anything. `signed-in` admits
 * whoever is somebody, with roles or without. Roles admit only roles that
 * are all among them, since a caller needs one role and not every one.
 */
const noWider = (grant: Grant, than: Grant): boolean => {
  // No `default`: a new kind of grant has to say what it admits.
  switch (than.kind) {
    case "anyone":
      return true;
    case "signed-in":
      return grant.kind !== "anyone";
    case "roles":
      return grant.kind === "roles" && grant.roles.every((role) => than.roles.includes(role));
  }
};

/** A grant as a sentence says it, in the config file's own spelling. */
const grantInWords = (grant: Grant): string => {
  switch (grant.kind) {
    case "anyone":
    case "signed-in":
      return `"${grant.kind}"`;
    case "roles":
      return `the role${grant.roles.length === 1 ? "" : "s"} ${quoted(grant.roles)}`;
  }
};

/**
 * The operation a caller reads one record of a resource by, for the rule
 * under `access` that says who may: `read`, or `list` for a resource that
 * can only be listed. Generated routes ask the same one where they answer a
 * caller who may write and not read as for a record there is not.
 */
const readingOf = (resource: Resource): "read" | "list" | undefined =>
  (["read", "list"] as const).find((operation) => resource.operations.includes(operation));

/**
 * Whether everybody one grant lets through is let through by one of several.
 * Roles are asked one by one: two roles may each be let through by another of
 * them, and whoever holds either is then let through.
 */
const admittedBy = (grant: Grant, among: readonly Grant[]): boolean =>
  grant.kind === "roles"
    ? grant.roles.every((role) =>
        among.some((than) => noWider({ kind: "roles", roles: [role] }, than)),
      )
    : among.some((than) => noWider(grant, than));

/**
 * What a unique constraint tells of a resource's records to callers `access`
 * lets write one and read none: who may read is asked of a read, and whether
 * a value is taken is answered to whoever writes. Said and not refused. A form
 * to sign up with, open to anyone, may want exactly this, and nothing else
 * answers it at the field.
 *
 * Asked whatever `records` says, and where it says nothing. It is about the
 * callers who are given no record at all, which that key is not.
 *
 * Not of a constraint that is also on the field the server signs with who
 * made the record: a caller then only ever meets a value of their own.
 */
const shownByUnique = (resource: Resource, access: Access): readonly RecordProblem[] => {
  const signed = resource.managed
    .filter((entry) => entry.role === "created-by")
    .map((entry) => entry.name);
  const told = (resource.uniques ?? []).filter(
    (unique) => !uniqueFields(unique).some((name) => signed.includes(name)),
  );
  const grantOf = (operation: Operation) => {
    const grant = resource.operations.includes(operation) ? access[operation] : undefined;

    return grant === undefined ? [] : [{ operation, grant }];
  };
  const reading = (["read", "list"] as const).flatMap(grantOf);
  const open = (["create", "update"] as const).flatMap(grantOf).filter(
    ({ grant }) =>
      !admittedBy(
        grant,
        reading.map((one) => one.grant),
      ),
  );
  const single = told.length === 1;

  return told.length === 0 || open.length === 0
    ? []
    : [
        {
          kind: "unique-shown",
          message: `"access" opens ${open.map(({ operation, grant }) => `${operation} of ${resource.name} to ${grantInWords(grant)}`).join(", and ")}, and ${
            reading.length === 0
              ? "nobody may read one"
              : reading
                  .map(({ operation, grant }) => `${operation} only to ${grantInWords(grant)}`)
                  .join(", and ")
          }. No two records share ${quoted(told.map((unique) => unique.field))} ("x-formation-unique"), so a caller who may write ${withArticle(resource.name)} and read none learns from the answer which values are taken: a 422 at the field says there is ${withArticle(resource.name)} with that value. A value that is free is stored by the attempt. Nothing else of a record is told them. Where that is not meant, open ${open.map(({ operation }) => operation).join(" and ")} to nobody who may not read one, or make ${single ? "the value" : "each value"} unique within a field the server signs with who created the record ("x-formation-caller": "creator").`,
        },
      ];
};

/**
 * Whether a resource's records are not everybody's to see, by what its config
 * states and before any of it is checked: a rule that names anything at all.
 * Unchecked on purpose. A resource whose rule is wrong is told so itself, and
 * what points at it must not be let off for that.
 */
const narrowsRead = (stated: RecordsStated): boolean =>
  stated.rules?.read !== undefined && stated.rules.read !== ALL_RECORDS;

/**
 * A resource's record rules held against its schema, its access rules and
 * the rules of the project's other resources: what generated code goes by,
 * or everything that keeps the rules from being kept.
 *
 * `others` is every resource of the project with what its config states
 * under `records`, and its grants. This one may be among them, and is looked
 * for first where a field of its own points at it.
 *
 * `access` is the grant of each operation, as `resolveAccess` gave it. A rule
 * that narrows an operation open to `anyone` is refused: nobody anonymous has
 * a name to be looked for, so the operation would be closed to them by a
 * config that says in so many words it is open.
 */
export const resolveRecords = (
  self: RecordsStated & Readonly<{ access: Access }>,
  others: readonly RecordsStated[],
): ResolvedRecords => {
  const { resource, rules, access } = self;
  const statedOf = (name: string): RecordsStated | undefined =>
    name === resource.name ? self : others.find((other) => other.resource.name === name);
  const open = (operation: Operation): boolean => access[operation]?.kind === "anyone";
  const has = (operation: Operation): boolean => resource.operations.includes(operation);

  /**
   * Who may see a record of another resource, by what its config states: a
   * field of its own, or one step through the record it points at. Nothing
   * where its rule is wrong or goes further than a step: it is told so where
   * it is stated, and nothing is generated for a project any resource of
   * which was refused.
   */
  const hiddenBy = (target: RecordsStated): HiddenScope | undefined => {
    const named = target.rules?.read;

    if (named === undefined || named === ALL_RECORDS) return undefined;

    const place = placeOf(target.resource, named);

    if (isOwn(place)) return place;
    if (place.kind !== "reference") return undefined;

    const far = statedOf(place.to);
    const theirs = far?.rules?.read;

    if (far === undefined || theirs === undefined || theirs === ALL_RECORDS) return undefined;

    const their = placeOf(far.resource, theirs);

    return isOwn(their)
      ? { kind: "through", field: named, to: far.resource, scope: their }
      : undefined;
  };
  // The fields that point at a record not everybody may see, with what there
  // is to say of each.
  const seen: readonly SeenReference[] = resource.references.flatMap((reference) => {
    const target = statedOf(reference.to.name);
    const scope = target === undefined ? undefined : hiddenBy(target);

    return target === undefined || scope === undefined
      ? []
      : [{ field: reference.field, to: target.resource, scope }];
  });
  const pointsAtHidden = resource.references.filter((reference) => {
    const target = statedOf(reference.to.name);

    return target !== undefined && narrowsRead(target);
  });

  // Whether the key would tell of a record under a `read` that hides some:
  // one its client chooses, or a whole number the server counts up. Asked in
  // one place for the refusal (`keyed`) and for what a resource with no rules
  // is offered, so that the second cannot offer what the first refuses.
  const keyTells = !(resource.key.mintedBy === "server" && resource.key.type !== "integer");

  if (rules === undefined) {
    const [first] = pointsAtHidden;
    // The pointer `read` could go through, where there is one: offered only
    // where the field can be the rule. That is a field a rule can name and
    // that is not called by the word for every record, at a resource whose
    // own rule is a field of its own, in a resource whose key tells nothing.
    // `access` is not asked here. It is held after, once the rule is stated:
    // an offered field can still be refused for what `access` opens
    // (`access-wider`, `target-unread`), and that refusal says what to open.
    const offered = pointsAtHidden.find((reference) => {
      const theirs = statedOf(reference.to.name);
      const named = theirs?.rules?.read;

      return (
        !keyTells &&
        reference.field !== ALL_RECORDS &&
        placeOf(resource, reference.field).kind === "reference" &&
        theirs !== undefined &&
        named !== undefined &&
        isOwn(placeOf(theirs.resource, named))
      );
    });
    // Why the first of them cannot be the rule, where none can: what the
    // rule would be refused for, in the refusal's own words, cut short.
    const unfit = ((): string => {
      if (first === undefined) return "";

      const place = placeOf(resource, first.field);

      if (place.kind === "unusable") return place.because;
      if (keyTells) {
        return resource.key.mintedBy === "client"
          ? `${withArticle(resource.name)}'s key "${resource.key.name}" is chosen by whoever creates one, and a key that is taken would tell them of a record they may not see`
          : `${withArticle(resource.name)}'s key "${resource.key.name}" is a whole number the server counts up, which tells how many there are`;
      }
      if (first.field === ALL_RECORDS) {
        return `a field called "${ALL_RECORDS}" cannot be told from the word for every record: rename it`;
      }

      const theirs = statedOf(first.to.name);
      const named = theirs?.rules?.read;
      const their =
        theirs === undefined || named === undefined ? undefined : placeOf(theirs.resource, named);

      // Two steps only where the other's rule goes through a record itself.
      // Where it is simply wrong (text a client sends, no such field), no
      // second step is the trouble, and the pointer can be the rule once
      // that rule is put right: said as `target-unusable` says it.
      return their?.kind === "reference"
        ? `${withArticle(first.to.name)}'s own "read" is not a field of its own, and a rule follows one step and no further`
        : `${first.to.name}'s own "read" rule cannot be used: see what is said of ${first.to.name}`;
    })();

    return first === undefined
      ? { kind: "resolved", unused: [], warnings: shownByUnique(resource, access) }
      : {
          kind: "refused",
          problems: [
            {
              kind: "records-unstated",
              // "Is given", and not "may see": the rule goes by the other
              // record's own rule. Who may ask for one at all is `access`,
              // which is held against this resource's own below.
              message: `${startingWithArticle(resource.name)} points at ${withArticle(first.to.name)} ("${first.field}"), and not every ${first.to.name} is every caller's to see ("records" of ${first.to.name}). A resource that points at one says which of its own records a caller is given, and this one does not: add "records" to it, with "read" as ${
                offered === undefined
                  ? `"${ALL_RECORDS}", said aloud ("read" cannot be "${first.field}": ${unfit})`
                  : `"${offered.field}" (whoever is given the ${offered.to.name} is given the ${resource.name}) or as "${ALL_RECORDS}", said aloud`
              }. Under "${ALL_RECORDS}" every caller is shown every ${resource.name} whole, the key in "${first.field}" with it: that ${withArticle(first.to.name)} with that key is there, and whatever the ${resource.name} says of it, to callers who are not given the ${first.to.name}.`,
            },
          ],
        };
  }

  // What each write the resource has goes by: its own rule, or `write`.
  const stated = {
    read: rules.read,
    update: rules.update ?? rules.write,
    delete: rules.delete ?? rules.write,
  };
  const missing: readonly RecordRule[] = [
    ...(stated.read === undefined ? ["read" as const] : []),
    ...(has("update") && stated.update === undefined && has("delete") && stated.delete === undefined
      ? ["write" as const]
      : [
          ...(has("update") && stated.update === undefined ? ["update" as const] : []),
          ...(has("delete") && stated.delete === undefined ? ["delete" as const] : []),
        ]),
  ];
  const unstated: readonly RecordProblem[] =
    missing.length === 0
      ? []
      : [
          {
            kind: "unstated",
            message: `The record rules for ${resource.name} leave out ${quoted(missing)}. Nothing is settled by leaving it out, in either direction: say "${ALL_RECORDS}" where every record is meant, or name the field that says whose a record is.`,
          },
        ];

  // Whether the word for every record is also the name of a field a rule
  // could go by. Only such a field: one called `all` that holds a number was
  // never what a rule meant.
  const wordIsAField = ((place: Place): boolean => isOwn(place) || place.kind === "reference")(
    placeOf(resource, ALL_RECORDS),
  );
  const every = (rule: RecordRule): Settled<Readonly<{ kind: "all" }>> =>
    wordIsAField
      ? {
          problems: [
            {
              kind: "all-ambiguous",
              rule,
              message: `"${rule}" is "${ALL_RECORDS}", which means every record, and ${withArticle(resource.name)} has a field called "${ALL_RECORDS}" that a rule could have meant. Which was meant cannot be told from the file, and one of the two gives every record to every caller. Rename the field.`,
            },
          ],
        }
      : { scope: { kind: "all" }, problems: [] };

  const refuse = (kind: RecordProblemKind, rule: RecordRule, message: string): Settled<never> => ({
    problems: [{ kind, rule, message }],
  });

  /** What a field named by a rule cannot be, said the same way for every rule. */
  const notAField = (
    rule: RecordRule,
    named: string,
    place: Extract<Place, { kind: "unusable" | "sent" }>,
  ): Settled<never> =>
    place.kind === "unusable"
      ? refuse(
          "field-unusable",
          rule,
          `"${rule}" names "${named}", and ${place.because}. ${canName(resource, rule)}`,
        )
      : refuse(
          "field-sent",
          rule,
          `"${rule}" names "${named}", which is text a client sends: whoever writes a record could write somebody else's name there, and the rule would take their word for it. A field that names one caller is the server's to fill: make it required and read-only, and say "x-formation-caller": "creator" of it. ${canName(resource, rule)}`,
        );

  const writeOf = (rule: "update" | "delete"): Settled<WriteScope> => {
    const named = stated[rule];
    // Said of the rule as it was written, which is `write` where that is
    // what covered the operation.
    const written: RecordRule = rules[rule] === undefined ? "write" : rule;

    if (named === undefined) return { scope: { kind: "all" }, problems: [] };
    if (named === ALL_RECORDS) return every(written);

    const place = placeOf(resource, named);

    // No `default`: a new kind of place has to say whether a write can go by it.
    switch (place.kind) {
      case "unusable":
      case "sent":
        return notAField(written, named, place);
      case "caller-field":
      case "list-field":
        return { scope: place, problems: [] };
      case "reference":
        return refuse(
          "write-through",
          written,
          `"${written}" names "${named}", which points at ${withArticle(place.to)}. Only "read" can go through another record: who may change a record is said by a field of the record's own. ${canName(resource, written)}`,
        );
    }
  };

  const readOf = (): Settled<RecordScope> => {
    const named = stated.read;

    if (named === undefined) return { problems: [] };
    if (named === ALL_RECORDS) return every("read");

    const place = placeOf(resource, named);

    if (place.kind === "unusable" || place.kind === "sent") return notAField("read", named, place);
    if (place.kind !== "reference") return { scope: place, problems: [] };

    const target = statedOf(place.to);
    const through = `"read" goes through "${named}" to ${withArticle(place.to)}`;

    if (target === undefined) {
      return refuse(
        "target-unusable",
        "read",
        `${through}, which could not be read as a resource: see what is said of it.`,
      );
    }

    const theirs = target.rules?.read;

    if (theirs === undefined || theirs === ALL_RECORDS) {
      return refuse(
        "target-open",
        "read",
        `${through}, and ${
          theirs === undefined
            ? `nothing says ${withArticle(place.to)} is anybody's in particular (it states no "read" under "records")`
            : `every ${place.to} is every caller's to see (its own "read" is "${ALL_RECORDS}")`
        }. The rule would read as one that hides records and hide none. Give ${place.to} a "read" that names a field of its own, or say "${ALL_RECORDS}" here.`,
      );
    }

    const their = placeOf(target.resource, theirs);

    if (their.kind === "reference") {
      return refuse(
        "target-through",
        "read",
        `${through}, whose own "read" goes through "${theirs}" to ${their.to === place.to ? "another of them" : `${withArticle(their.to)}`}. A rule follows one step and no further: name a field of ${place.to}'s own in its "read", or a field of ${resource.name}'s own here.`,
      );
    }

    return isOwn(their)
      ? {
          scope: { kind: "through", field: named, to: target.resource, scope: their },
          problems: [],
        }
      : refuse(
          "target-unusable",
          "read",
          `${through}, whose own "read" rule cannot be used: see what is said of ${place.to}.`,
        );
  };

  const read = readOf();
  const update = writeOf("update");
  const remove = writeOf("delete");
  // A rule that covers no operation is still held to naming a field: it is a
  // mistake in the file either way, and is found now and not on the day the
  // operation is added.
  const scopes = { read: read.scope, update: update.scope, delete: remove.scope };
  const narrowed = (rule: keyof typeof NARROWED_BY): readonly Operation[] => {
    const scope = scopes[rule];

    return scope === undefined || scope.kind === "all"
      ? []
      : NARROWED_BY[rule].filter((operation) => has(operation) && open(operation));
  };
  const anonymous: readonly RecordProblem[] = [
    ...(["read", "update", "delete"] as const).flatMap((rule): readonly RecordProblem[] => {
      const operations = narrowed(rule);
      const written: RecordRule = rule !== "read" && rules[rule] === undefined ? "write" : rule;

      return operations.length === 0
        ? []
        : [
            {
              kind: "anonymous",
              rule: written,
              message: `"${written}" says not every ${resource.name} is every caller's${rule === "read" ? " to see" : ` to ${rule}`}, and "access" opens ${operations.join(", ")} to "anyone". Nobody anonymous has a name to be looked for, so ${operations.length === 1 ? "that operation" : "those operations"} would be closed to them by a file that says ${operations.length === 1 ? "it is" : "they are"} open. Open ${operations.length === 1 ? "it" : "them"} to "signed-in" or to roles, or make the rule "${ALL_RECORDS}".`,
            },
          ];
    }),
    // Asked whatever this resource's own rules are, and only where `read`
    // has not already said it of the same operations.
    ...((): readonly RecordProblem[] => {
      const operations = (["create", "update"] as const).filter(
        (operation) => has(operation) && open(operation) && !narrowed("read").includes(operation),
      );
      // Not a field that is read-only: no caller names a record in it, so
      // nothing is asked of who they are on its account (and a create open
      // to anyone, whose only pointer is one, is generated as it was before
      // there were rules). Of everything that points at a resource whose
      // rule hides, checked or not: a target whose own rule is wrong does
      // not let this one off.
      const [first] = pointsAtHidden.filter(
        (reference) => !resource.managed.some((entry) => entry.name === reference.field),
      );

      return first === undefined || operations.length === 0
        ? []
        : [
            {
              kind: "anonymous",
              message: `${startingWithArticle(resource.name)} points at ${withArticle(first.to.name)} ("${first.field}"), not every one of which is every caller's to see, and "access" opens ${operations.join(", ")} to "anyone". Whether a caller may see the ${first.to.name} they name is asked of who they are, and nobody anonymous is anybody. Open ${operations.length === 1 ? "it" : "them"} to "signed-in" or to roles.`,
            },
          ];
    })(),
  ];
  const keyed: readonly RecordProblem[] =
    scopes.read === undefined || scopes.read.kind === "all" || !keyTells
      ? []
      : [
          {
            kind: "key-tells",
            rule: "read",
            message: `"read" says not every ${resource.name} is every caller's to see, and its key "${resource.key.name}" ${
              resource.key.mintedBy === "client"
                ? "is chosen by whoever creates one: a key that is taken is refused, which tells them of a record they may not see"
                : "is a whole number the server counts up: the next one made tells how many there are"
            }. A resource whose records are not everybody's is known by a UUID the server mints: leave "key" out for one that is added, or make the key a read-only UUID.`,
          },
        ];
  /**
   * The same of a value no two records share, which `keyed` refuses of a key a
   * client chooses: a write is told the value is taken, and so that there is a
   * record with it, whoever that record is for.
   *
   * Not where the constraint is also on the field `read` goes by. Two records
   * that agree on that field are given to the same callers: both hold one
   * creator, or both point at one record, and a write that names a record its
   * caller is not given is refused for that before its values are looked at. So
   * whoever is told a value is taken is given the record that has it. A list
   * of callers is never such a field, since no constraint is on a list.
   */
  const goesBy =
    scopes.read === undefined || scopes.read.kind === "all" ? undefined : scopes.read.field;
  const told: readonly RecordProblem[] =
    goesBy === undefined
      ? []
      : (resource.uniques ?? [])
          .filter((unique) => !uniqueFields(unique).includes(goesBy))
          .map((unique) => ({
            kind: "unique-tells",
            rule: "read",
            message: `"read" says not every ${resource.name} is every caller's to see, and "${unique.field}" is unique across all of them ("x-formation-unique"${unique.within.length === 0 ? "" : `, within ${quoted(unique.within)}`}): a value that is taken is refused, which tells whoever sent it of a record they may not see. ${
              scopes.read?.kind === "list-field"
                ? `"${goesBy}" is a list, which no value can be unique within. Take "x-formation-unique" off the field, or go by another field in "read".`
                : `Make it unique within the field "read" goes by, whose records each caller sees all or none of: "x-formation-unique": [${quoted([...unique.within, goesBy].filter((name) => name !== unique.field))}]. Or take the keyword off.`
            }`,
          }));
  // The field `read` goes through, where it goes through one.
  const reached = scopes.read?.kind === "through" ? scopes.read.field : undefined;
  /**
   * A rule that reaches another resource is asked of that resource's records
   * and never of its `access`. So where this resource is open to somebody
   * the other would not let read, they are told of the other's records by
   * this one's answers: handed the messages of a thread whose routes turn
   * them away, answered 201 against 422 by whether the thread they name is
   * there, or 204 against 404 by whether the thread a message is in names
   * them. Nothing generated asks the other's `access` on that path, and the
   * file is refused in place of a route that would have to.
   *
   * A delete is held only for the field `read` goes through, which is what
   * decides it. Under any other rule a delete is asked of a record the
   * caller is already given, and names nothing.
   *
   * A resource reached that nobody may read or list is not one with nothing
   * to hold: it is one every caller is turned away from. Its rule still
   * decides these answers, and nothing under its `access` says who may be
   * told of one of its records. That is refused too, and not guessed at
   * from its other grants: who may write a record says nothing of who may
   * be told one is there.
   *
   * Said once for each resource reached: of the field `read` goes through
   * where one of the fields that reach it is that one, since that field is
   * held for more (reading, and not only writing), and else of the first.
   * Not of a field that is read-only: no request fills it, so no answer to
   * a write turns on the record it names (the warning below is for those).
   * An operation open to `anyone` is left to the refusal above, which says
   * more of it.
   */
  const written = seen.filter((one) => !resource.managed.some((entry) => entry.name === one.field));
  const wider: readonly RecordProblem[] = written
    .filter((one, at) => written.findIndex((other) => other.to.name === one.to.name) === at)
    .map(
      (one) =>
        written.find((other) => other.to.name === one.to.name && other.field === reached) ?? one,
    )
    .flatMap((one): readonly RecordProblem[] => {
      const target = statedOf(one.to.name);
      const reading = readingOf(one.to);
      const asked: readonly Operation[] =
        one.field === reached
          ? ["list", "read", "create", "update", "delete"]
          : ["create", "update"];

      // Nothing to hold where the other's grants are not known.
      if (target?.access === undefined) return [];

      if (reading === undefined) {
        const answering = asked.filter((operation) => has(operation) && !open(operation));

        return answering.length === 0
          ? []
          : [
              {
                kind: "target-unread",
                ...(one.field === reached ? { rule: "read" as const } : {}),
                message: `${
                  one.field === reached
                    ? `"read" gives ${withArticle(resource.name)} to whoever is given the ${one.to.name} it points at ("${one.field}")`
                    : `A write of ${withArticle(resource.name)} that names ${withArticle(one.to.name)} ("${one.field}") is answered by whether its caller is given that ${one.to.name}`
                }, and not every ${one.to.name} is every caller's to see. That asks the "records" of ${one.to.name}, and ${one.to.name} has no "read" and no "list" among its operations: every caller is turned away from reading one, and nothing under its "access" says who may be told of one of its records. Whoever ${answering.join(", ")} of ${resource.name} ${answering.length === 1 ? "is" : "are"} open to would be told. Give ${one.to.name} a "read" or a "list", open to whoever may be told of one: what ${resource.name} opens is then held against it.`,
              },
            ];
      }

      const theirs = target.access[reading];

      if (theirs === undefined) return [];

      const opened = asked.flatMap((operation) => {
        const grant = access[operation];

        return has(operation) && grant !== undefined && grant.kind !== "anyone"
          ? noWider(grant, theirs)
            ? []
            : [{ operation, grant }]
          : [];
      });
      const [first] = opened;

      if (first === undefined) return [];

      const operations = opened.map(({ operation }) => operation).join(", ");
      // Each grant said with its operations, since `read` and `write` may
      // be open to different callers.
      const worded = opened.map(({ operation, grant }) => ({
        operation,
        words: grantInWords(grant),
      }));
      const granted = worded
        .filter((entry, at) => worded.findIndex((other) => other.words === entry.words) === at)
        .map(
          ({ words }) =>
            `${worded
              .filter((entry) => entry.words === words)
              .map(({ operation }) => operation)
              .join(", ")} of ${resource.name} to ${words}`,
        )
        .join(" and ");
      const single = opened.length === 1;
      // What its other answers tell, of the operations the resource has: a
      // resource that is only listed and read tells nothing by a write.
      const answers = [
        ...(has("create") || has("update")
          ? [`by a write whether the ${one.to.name} it names is there`]
          : []),
        ...(has("delete")
          ? [
              `by a delete whether the ${one.to.name} ${withArticle(resource.name)} points at names them`,
            ]
          : []),
      ];
      const told =
        one.field === reached
          ? `"read" gives ${withArticle(resource.name)} to whoever is given the ${one.to.name} it points at ("${one.field}"), which asks that ${one.to.name}'s "records" and not its "access": somebody "access" turns away from every ${one.to.name} would be handed what points at the ones that name them, with their keys${answers.length === 0 ? "" : `, and told ${answers.join(" and ")}`}`
          : `a write of ${withArticle(resource.name)} that names ${withArticle(one.to.name)} ("${one.field}") is answered by whether its caller is given that ${one.to.name}, which asks its "records" and not its "access": somebody "access" would not let ${reading} ${withArticle(one.to.name)} would be told that one is there`;

      return [
        {
          kind: "access-wider",
          ...(one.field === reached ? { rule: "read" as const } : {}),
          message: `"access" opens ${granted}, and ${reading} of ${one.to.name} only to ${grantInWords(theirs)}. Not every ${one.to.name} is every caller's to see, and ${told}. Open ${reading} of ${one.to.name} to whoever ${operations} of ${resource.name} ${single ? "is" : "are"} open to, or open ${single ? "it" : "them"} to nobody ${reading} of ${one.to.name} is not open to.`,
        },
      ];
    });
  const problems = [
    ...unstated,
    ...read.problems,
    ...update.problems,
    // Said once where `write` covers both and is wrong for both.
    ...remove.problems.filter(
      (problem) => !update.problems.some((said) => said.message === problem.message),
    ),
    ...anonymous,
    ...keyed,
    ...told,
    ...wider,
  ];
  /**
   * What the rules give away, kept as they are written.
   *
   * Whether a caller is given the record a field points at is asked of
   * whoever writes the field, and of nobody who reads it. A record is shown
   * whole to whoever is given it, the key with it, so a reader who is not
   * given the record pointed at learns that it is there (a foreign key holds
   * it there while the pointer stands) and whatever this record says of it.
   * Under a `read` of every record that is every caller. Not so for the one
   * field `read` goes through: whoever is given this record is given that
   * one.
   *
   * A field that is read-only is asked of nobody at all. What fills it is
   * the app's own function, which is handed the body and not the caller.
   */
  const shown: readonly RecordProblem[] = seen
    .filter((one) => one.field !== reached)
    .map((one): RecordProblem => {
      const everybody = scopes.read?.kind === "all";
      const readOnly = resource.managed.some((entry) => entry.name === one.field);

      return readOnly
        ? {
            kind: "reference-unasked",
            message: `"${one.field}" of ${resource.name} points at ${withArticle(one.to.name)}, not every one of which is every caller's to see, and it is read-only: what fills it is the app's own function, which is not told who is calling, so nothing asks whether whoever creates ${withArticle(resource.name)} is given the ${one.to.name} it is filled with. The record shows them its key. Fill it only with ${withArticle(one.to.name)} its caller is given, by something the body carries, or let the caller send it.`,
          }
        : {
            kind: "key-shown",
            message: `${startingWithArticle(resource.name)} shows whoever is given it the key in "${one.field}", and they may not be given the ${one.to.name} it names: whether a caller is given that ${one.to.name} is asked of whoever writes the field, and not of whoever reads it${everybody ? ` ("read" is "${ALL_RECORDS}", so that is every caller)` : ""}. They learn that ${withArticle(one.to.name)} with that key is there, and whatever the ${resource.name} says of it. Nothing else of it is told them.`,
          };
    });

  return problems.length > 0 ||
    scopes.read === undefined ||
    scopes.update === undefined ||
    scopes.delete === undefined
    ? { kind: "refused", problems }
    : {
        kind: "resolved",
        records: { read: scopes.read, update: scopes.update, delete: scopes.delete, seen },
        warnings: [...shown, ...shownByUnique(resource, access)],
        unused: recordRules.filter(
          (rule) =>
            rules[rule] !== undefined &&
            (rule === "write"
              ? !(has("update") && rules.update === undefined) &&
                !(has("delete") && rules.delete === undefined)
              : rule !== "read" && !has(rule)),
        ),
      };
};

/**
 * The rules of a resource whose config states none, said aloud: every record
 * is every caller's that `access` lets through, and it points at nothing
 * that is hidden. For whoever asks a resource for its rules and wants an
 * answer in every case, so that "no rules" is not a second thing to test for
 * beside `all`.
 */
export const EVERY_RECORD: RecordScopes = {
  read: { kind: "all" },
  update: { kind: "all" },
  delete: { kind: "all" },
  seen: [],
};
