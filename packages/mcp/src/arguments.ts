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
 * An argument of the wrong kind, and a required one left out, are refused
 * here too, and none of it by the schema the SDK holds a call to. The SDK
 * answers what its schema refuses as a tool result, so a caller could read
 * it, but as a bare string that begins "MCP error -32602", where every
 * failure of a tool is promised to be a run with a `problem`. So the schema a
 * call is held to there takes any object, the one a client is shown says
 * what the tool takes, and `heldTo` holds the call to that.
 *
 * One name is refused by nobody: `__proto__`. The SDK reads a call through
 * zod, which leaves a key of that name out of what it hands on, so it is
 * gone before any of this is asked. The value goes nowhere, and the run is
 * the one that would have been without it.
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

const NOTHING_DONE = "Nothing was run and nothing was written.";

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
        NOTHING_DONE,
      ].join(" ");
};

/** What is wrong with each argument the tool has, by the kind of its value or for want of one. */
const wrongKinds = (args: unknown, issues: readonly z.core.$ZodIssue[]): readonly string[] =>
  issues.map(({ path: [name, ...inside], message }) => {
    const argument = jsonText(String(name ?? ""));
    const given = typeof args === "object" && args !== null && Object.hasOwn(args, name ?? "");

    if (!given) return `The argument ${argument} is required and was not given. ${NOTHING_DONE}`;

    // An entry of a list, by its place from nought.
    const where = inside.length === 0 ? "" : ` at ${inside.map(String).join(".")}`;

    return `The argument ${argument} is not of the kind it takes${where}. ${message}. ${NOTHING_DONE}`;
  });

/**
 * The schema the SDK holds a call to: any object. What a client is shown is
 * the tool's own, with nothing else taken. It is said as metadata, which is
 * what a listing prints and nothing is held to.
 */
export const argumentsOf = (shape: z.ZodRawShape): z.ZodType => {
  const { $schema: _, ...shown } = z.toJSONSchema(z.object(shape), { io: "input" });

  return z.looseObject({}).meta({ ...shown, additionalProperties: false });
};

export type Held<Shape extends z.ZodRawShape> =
  | Readonly<{ kind: "taken"; args: z.infer<z.ZodObject<Shape>> }>
  /** The run a call with other arguments than the tool's is answered with. */
  | Readonly<{ kind: "refused"; run: RunResult }>;

/**
 * A call's arguments held to a tool's. Everything wrong with them is said at
 * once, the names first: a misspelt `schema` is also a `schema` that is
 * missing, and "missing" alone does not say why.
 */
export const heldTo = <Shape extends z.ZodRawShape>(
  command: RunResult["command"],
  args: unknown,
  shape: Shape,
): Held<Shape> => {
  const unknown = unknownArguments(args, shape);
  const read = z.object(shape).safeParse(args);

  if (unknown === undefined && read.success) return { kind: "taken", args: read.data };

  const messages = [
    ...(unknown === undefined ? [] : [unknown]),
    ...(read.success ? [] : wrongKinds(args, read.error.issues)),
  ];

  return {
    kind: "refused",
    run: {
      ok: false,
      command,
      files: [],
      problem: "usage",
      diagnostics: messages.map((message) => ({
        severity: "error",
        code: "stack/unknown-option",
        message,
      })),
    },
  };
};
