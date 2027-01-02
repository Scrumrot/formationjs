import type { Diagnostic } from "@formationjs/core";
import type { ResourceEntry } from "@formationjs/project";
import type { CallerAuthId } from "@formationjs/registry";
import { authIds, auths } from "@formationjs/registry";
import type {
  Access,
  AccessRules,
  RecordRules,
  RecordScopes,
  RecordsStated,
  Resource,
} from "@formationjs/resource";
import { readRecords, resolveAccess, resolveRecords } from "@formationjs/resource";

/**
 * Which of its records a caller is given, from a project's config to what a
 * resource is generated with.
 *
 * What a rule may say, and what keeps one from being kept, is decided in
 * `@formationjs/resource` (`readRecords`, `resolveRecords`), which knows a
 * resource and nothing of a project. This is the part that takes a project:
 * whether it asks who is calling at all, where in the config file a problem
 * is, and holding each resource's rules against the others'. It is apart from
 * `project.ts` because the two steps are far apart there (one as each entry
 * is read, one when every schema has been), and the reasons for both are one
 * subject.
 */

/**
 * What stands for a way of identifying callers in a project that brings its own, where the
 * config has no word for it: a Java service asks a bean of the project's (`Identify`).
 */
export const OWN_IDENTIFY = "own-identify";

/** How callers are identified, where they are: a way the registry has, or the project's own. */
export type Asker = CallerAuthId | typeof OWN_IDENTIFY;

/** A problem with what a config says under `records`, once the file itself has been read. */
const unusable = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/records-unusable",
  message,
  path,
});

export type StatedRecords =
  | Readonly<{ kind: "stated"; rules: RecordRules | undefined }>
  | Readonly<{ kind: "refused"; diagnostics: readonly Diagnostic[] }>;

/**
 * What one entry of the config states under `records`, as rules, or what is
 * wrong with how it is written. Asked before the schema is opened, of the
 * entry alone.
 *
 * Rules in a project that asks nobody who they are stop the run, as `access`
 * does there and for its reason: a file that says "only its members" over
 * routes that give every record to whoever asks tells its reader something
 * untrue. Unlike `access`, leaving `records` out is never a problem here.
 * Whether a resource has to state them depends on what it points at, which is
 * known once every schema is read (`settleRecords`).
 */
export const statedRecords = (
  entry: ResourceEntry,
  auth: Asker | undefined,
  path: readonly string[],
): StatedRecords => {
  if (entry.records === undefined) return { kind: "stated", rules: undefined };

  if (auth === undefined) {
    return {
      kind: "refused",
      diagnostics: [
        unusable(
          `"records" says which of this resource's records a caller is given, and nothing asks who is calling: the server's "auth" is "none" or not set. Set "auth" (${authIds
            .filter((id) => id !== "none" && auths[id].status === "available")
            .join(", ")}), or take "records" out.`,
          [...path, "records"],
        ),
      ],
    };
  }

  const reading = readRecords(entry.records);

  return reading.kind === "read"
    ? { kind: "stated", rules: reading.rules }
    : {
        kind: "refused",
        diagnostics: reading.problems.map((problem) =>
          unusable(problem.message, [
            ...path,
            "records",
            ...(problem.rule === undefined ? [] : [problem.rule]),
          ]),
        ),
      };
};

/**
 * Who may ask a resource anything, operation by operation, where its config's
 * rules cover every operation it has. Nothing where they do not, or where the
 * project asks nobody who they are: the resource is then told so itself, and
 * a rule of another that reaches it is held against nothing.
 */
export const grantsOf = (
  rules: AccessRules | undefined,
  resource: Resource,
): Access | undefined => {
  const granted = rules === undefined ? undefined : resolveAccess(rules, resource.operations);

  return granted?.kind === "resolved" ? granted.access : undefined;
};

export type SettledRecords =
  | Readonly<{
      kind: "settled";
      /** Absent where the config states no `records` for the resource. */
      records?: RecordScopes;
      /** Warnings only: nothing here stops the run. */
      diagnostics: readonly Diagnostic[];
    }>
  | Readonly<{ kind: "refused"; diagnostics: readonly Diagnostic[] }>;

/**
 * One resource's record rules held against its schema, its access rules and
 * the rules of every other resource of the project: what it is generated
 * with, or everything that keeps the rules from being kept, each said at the
 * rule it is about.
 *
 * `access` is the rules as the config states them, or nothing in a project
 * that does not identify its callers (where no resource states `records`
 * either: `statedRecords` refused it). Rules that leave an operation uncovered
 * are refused where the resource is generated, in that refusal's own words,
 * so here they only mean that nothing is known to be open to `anyone`: every
 * other problem is still found, and that one is found on the run after.
 */
export const settleRecords = (
  own: RecordsStated,
  access: AccessRules | undefined,
  among: readonly RecordsStated[],
  path: readonly string[],
): SettledRecords => {
  const resolved = resolveRecords({ ...own, access: grantsOf(access, own.resource) ?? {} }, among);

  // No `default`: a new way for the rules to come out has to be answered here.
  switch (resolved.kind) {
    case "refused":
      return {
        kind: "refused",
        diagnostics: resolved.problems.map((problem) =>
          unusable(problem.message, [
            ...path,
            "records",
            ...(problem.rule === undefined ? [] : [problem.rule]),
          ]),
        ),
      };
    case "resolved":
      return {
        kind: "settled",
        ...(resolved.records === undefined ? {} : { records: resolved.records }),
        diagnostics: [
          ...resolved.unused.map((rule): Diagnostic => ({
            severity: "warning",
            code: "project/records-unusable",
            message: `The record rule "${rule}" for ${own.resource.name} covers no operation it has, and does nothing.`,
            path: [...path, "records", rule],
          })),
          // What the rules give away as they stand. They are kept as written:
          // it is said so that it has been read, and nothing is stopped.
          ...resolved.warnings.map((warning): Diagnostic => ({
            severity: "warning",
            code: "project/records-unusable",
            message: warning.message,
            // What a unique constraint shows is the doing of `access`, and an entry
            // that is told so may have no `records` to look at.
            path:
              warning.kind === "unique-shown"
                ? [...path, "access"]
                : [...path, "records", ...(warning.rule === undefined ? [] : [warning.rule])],
          })),
        ],
      };
  }
};
