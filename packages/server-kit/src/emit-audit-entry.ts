import { tsString } from "@formationjs/core";

import { ARRIVED_TYPE, AUDIT_ENTRY_TYPE, CALLER_TYPE } from "./names.js";

/**
 * The entry a request is put on record as, as a type: written here once, for
 * the two modules that declare it.
 *
 * Each resource's handlers declare the entry they write, and the app declares
 * the entry whatever a project hands it as its `audit` is written against.
 * The two are one shape seen from two places, and they were two lists of
 * members. The handlers gained `created` (how many records a file of them
 * stored) and the app's list did not, so code that read `entry.created`, as
 * the handlers write it, did not compile against the type it is told to use.
 *
 * So what an entry can hold is said here and nowhere else: which parts there
 * are, the order they are in, and how each is typed. A module that declares
 * the entry says only what differs between the two, and has to say it of
 * every part.
 */

/** The parts of an entry beside how the request arrived, in the order they are written. */
const AUDIT_PARTS = [
  "resource",
  "operation",
  "key",
  "caller",
  "status",
  "returned",
  "created",
] as const;

type AuditPart = (typeof AUDIT_PARTS)[number];

/** The comment over one part, as lines. Empty for a part whose name says it. */
type Doc = readonly string[];

/**
 * What a module that declares the entry says of each part: its comment, and
 * for the three that are not in every module's entry, whether it is in this
 * one. `undefined` is "not in this entry".
 *
 * No member is optional, on purpose. A part added to `AUDIT_PARTS` is then a
 * compile error in the handlers' emitter and in the app's until each has said
 * whether its entry holds it, which is exactly the question that went unasked.
 */
export type AuditEntrySaid = Readonly<{
  resource: Doc;
  /** What can be asked for, as the entry names each: its members are these, as text. */
  operation: Readonly<{ doc: Doc; attempts: readonly string[] }>;
  key: Doc;
  /**
   * `optional` where some entries have a caller and some do not: the app's,
   * which stands for every resource's, of which only some ask who is calling.
   */
  caller: Readonly<{ doc: Doc; optional: boolean }> | undefined;
  status: Doc;
  /** How many records a list handed over. */
  returned: Doc | undefined;
  /** How many records a file of them stored. */
  created: Doc | undefined;
}>;

// A table, and no `switch` with a `default`: a new part has to say here how
// it is typed, or this does not compile.
const MEMBERS: Readonly<Record<AuditPart, (said: AuditEntrySaid) => readonly string[]>> = {
  resource: (said) => [...said.resource, "  resource: string;"],
  operation: ({ operation }) => [
    ...operation.doc,
    `  operation: ${operation.attempts.map((attempt) => tsString(attempt)).join(" | ")};`,
  ],
  // Left out of an entry and not `undefined` in it: a list names no record.
  key: (said) => [...said.key, "  key?: string;"],
  caller: ({ caller }) =>
    caller === undefined
      ? []
      : [...caller.doc, `  caller${caller.optional ? "?" : ""}: ${CALLER_TYPE};`],
  status: (said) => [...said.status, "  status: number;"],
  returned: ({ returned }) => (returned === undefined ? [] : [...returned, "  returned?: number;"]),
  created: ({ created }) => (created === undefined ? [] : [...created, "  created?: number;"]),
};

/** The declaration of the entry: its parts as one module says them, and how the request arrived. */
export const auditEntryType = (said: AuditEntrySaid): readonly string[] => [
  `export type ${AUDIT_ENTRY_TYPE} = Readonly<{`,
  ...AUDIT_PARTS.flatMap((part) => MEMBERS[part](said)),
  `}> & ${ARRIVED_TYPE};`,
];
