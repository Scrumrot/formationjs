import type { RunResult } from "@formationjs/cli";
import { jsonText, nearestName } from "@formationjs/cli";
import { z } from "zod";

/**
 * What a tool may be called with, and what is said to a call with anything else.
 *
 * An object schema drops a key it does not name, and the tool then runs
 * without it. `create_project` called with `dryRun: true` wrote a project and
 * answered ok: what was dropped was the request not to write. So an argument
 * no tool has is refused before the tool does anything, as an unknown key of
 * `formation.config.json` or of a template's manifest is.
 *
 * It is refused here and not by a strict schema. The SDK answers a strict
 * schema's refusal as a tool result, so a caller could read it, but as a bare
 * string that begins "MCP error -32602", where every failure of a tool is
 * promised to be a run with a `problem`. So the schema a call is held to lets
 * the argument through to `refusedArguments`, and the one a client is shown
 * (`additionalProperties`) says that nothing else is taken.
 */

/**
 * The command line's flags that are another argument here, by letters alone,
 * so that `dryRun`, `dry_run` and `dry-run` are one. An agent knows the flags
 * from `describe`, and none of these is a misspelling of what it is called here.
 */
const CALLED_HERE: Readonly<Record<string, Readonly<{ name: string; how?: string }>>> = {
  dryrun: { name: "write", how: '"write": false is the run that writes nothing.' },
  diff: { name: "changes", how: '"changes": true is the run that shows the lines.' },
  export: { name: "exportName" },
};

const lettersOf = (name: string): string => name.replace(/[-_\s]/g, "").toLowerCase();

const meantBy = (name: string, known: readonly string[]): string | undefined => {
  const letters = lettersOf(name);
  const flag = Object.hasOwn(CALLED_HERE, letters) ? CALLED_HERE[letters] : undefined;

  if (flag !== undefined && known.includes(flag.name)) {
    return `For ${jsonText(name)}, did you mean "${flag.name}"?${flag.how === undefined ? "" : ` ${flag.how}`}`;
  }

  const nearest =
    known.find((candidate) => lettersOf(candidate) === letters) ?? nearestName(name, known);

  return nearest === undefined ? undefined : `For ${jsonText(name)}, did you mean "${nearest}"?`;
};

/** What is wrong with a call's arguments by their names alone, or nothing. */
const unknownArguments = (args: unknown, shape: z.ZodRawShape): string | undefined => {
  const known = Object.keys(shape);
  const unknown =
    typeof args === "object" && args !== null
      ? Object.keys(args).filter((name) => !known.includes(name))
      : [];

  return unknown.length === 0
    ? undefined
    : [
        // Quoted as JSON, so that a character nobody can see is seen.
        `Unknown argument${unknown.length === 1 ? "" : "s"} ${unknown.map((name) => jsonText(name)).join(", ")}.`,
        known.length === 0 ? "This tool takes none." : `Known here: ${known.join(", ")}.`,
        ...unknown.flatMap((name) => meantBy(name, known) ?? []),
        "Nothing was run and nothing was written.",
      ].join(" ");
};

/** The schema of a tool that takes these arguments and no others. */
export const argumentsOf = (shape: z.ZodRawShape): z.ZodType =>
  z
    .looseObject(shape)
    .check(
      // Only where the SDK is about to refuse the call for something else, and
      // the tool will not be asked. A misspelt `schema` is also a `schema`
      // that is missing, and "missing" alone does not say why.
      z.refine(() => false, {
        when: ({ issues, value }) =>
          issues.length > 0 && unknownArguments(value, shape) !== undefined,
        error: ({ input }) => unknownArguments(input, shape),
      }),
    )
    .meta({ additionalProperties: false });

/** The run a call with an argument the tool does not have is answered with, or nothing where it has them all. */
export const refusedArguments = (
  command: RunResult["command"],
  args: unknown,
  shape: z.ZodRawShape,
): RunResult | undefined => {
  const message = unknownArguments(args, shape);

  return message === undefined
    ? undefined
    : {
        ok: false,
        command,
        files: [],
        problem: "usage",
        diagnostics: [{ severity: "error", code: "stack/unknown-option", message }],
      };
};
