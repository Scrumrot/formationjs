import type { Operation } from "./resource.js";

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

/** What is wrong with one rule's grant, in the words a config file's author is told. */
const grantProblems = (rule: string, value: unknown): readonly AccessProblem[] => {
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
            message: `"${rule}" lists no roles, so nobody could do it. Name a role, or leave the operation out of "operations".`,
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

/** Every role the rules name, each once, in alphabetical order. */
export const rolesNamed = (access: Access): readonly string[] =>
  [
    ...new Set(
      Object.values(access).flatMap((grant) => (grant.kind === "roles" ? grant.roles : [])),
    ),
  ].sort();
