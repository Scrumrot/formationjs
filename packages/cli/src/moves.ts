import type { Diagnostic } from "@formationjs/core";
import type { ResourceEntry } from "@formationjs/project";
import type { CallerAuthId } from "@formationjs/registry";
import { authIds, auths } from "@formationjs/registry";
import type { AccessRules, MoveGrants, MoveRules, Resource } from "@formationjs/resource";
import { readMoves, resolveMoves } from "@formationjs/resource";

import { grantsOf } from "./records.js";

/**
 * Who may move a record to a word of its state, from a project's config to
 * what a resource is generated with.
 *
 * What a grant may say, and what keeps one from being asked, is decided in
 * `@formationjs/resource` (`readMoves`, `resolveMoves`), which knows a
 * resource and nothing of a project. This is the part that takes a project:
 * whether it asks who is calling at all, and where in the config file a
 * problem is. In two steps, as `records.ts` has two and for its reason: the
 * key is read as each entry is, and held against the schema when that has
 * been read as a resource.
 *
 * Which moves there are is not here at all. That is the schema's to say
 * (`x-formation-moves`), and it is held whether or not a project asks who is
 * calling: a resource with moves and no `moves` in its config is one whose
 * every listed move is whoever's may update the record.
 */

/** A problem with what a config says under `moves`, once the file itself has been read. */
const unusable = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/moves-unusable",
  message,
  path,
});

export type StatedMoves =
  | Readonly<{ kind: "stated"; rules: MoveRules | undefined }>
  | Readonly<{ kind: "refused"; diagnostics: readonly Diagnostic[] }>;

/**
 * What one entry of the config states under `moves`, as grants, or what is
 * wrong with how it is written. Asked before the schema is opened, of the
 * entry alone.
 *
 * Grants in a project that asks nobody who they are stop the run, as
 * `records` does there and for its reason: a file that says "only an
 * approver" over routes that let whoever asks approve tells its reader
 * something untrue.
 */
export const statedMoves = (
  entry: ResourceEntry,
  auth: CallerAuthId | undefined,
  path: readonly string[],
): StatedMoves => {
  if (entry.moves === undefined) return { kind: "stated", rules: undefined };

  if (auth === undefined) {
    return {
      kind: "refused",
      diagnostics: [
        unusable(
          `"moves" says who may move one of this resource's records to a word of its state, and nothing asks who is calling: the server's "auth" is "none" or not set. Set "auth" (${authIds
            .filter((id) => id !== "none" && auths[id].status === "available")
            .join(
              ", ",
            )}), or take "moves" out. Which moves there are is the schema's to say, and is held either way.`,
          [...path, "moves"],
        ),
      ],
    };
  }

  const reading = readMoves(entry.moves);

  return reading.kind === "read"
    ? { kind: "stated", rules: reading.rules }
    : {
        kind: "refused",
        diagnostics: reading.problems.map((problem) =>
          unusable(problem.message, [
            ...path,
            "moves",
            ...(problem.rule === undefined ? [] : [problem.rule]),
          ]),
        ),
      };
};

export type SettledMoves =
  | Readonly<{ kind: "settled"; moves: MoveGrants }>
  | Readonly<{ kind: "refused"; diagnostics: readonly Diagnostic[] }>;

/**
 * One resource's grants on moves held against its schema and its access
 * rules: what it is generated with, or everything that keeps a grant from
 * being asked, each said at the word it is about.
 *
 * `access` is the rules as the config states them. Rules that leave an
 * operation uncovered are refused where the resource is generated, in that
 * refusal's own words, so here they only mean that an update is not known to
 * be open to `anyone`: every other problem is still found.
 */
export const settleMoves = (
  resource: Resource,
  rules: MoveRules,
  access: AccessRules | undefined,
  path: readonly string[],
): SettledMoves => {
  const resolved = resolveMoves(rules, resource, grantsOf(access, resource) ?? {});

  // No `default`: a new way for the grants to come out has to be answered here.
  switch (resolved.kind) {
    case "refused":
      return {
        kind: "refused",
        diagnostics: resolved.problems.map((problem) =>
          unusable(problem.message, [
            ...path,
            "moves",
            ...(problem.rule === undefined ? [] : [problem.rule]),
          ]),
        ),
      };
    case "resolved":
      return { kind: "settled", moves: resolved.moves };
  }
};
