import type { Diagnostic } from "@formationjs/core";
import { jsonText } from "@formationjs/core";
import type { TemplateChoices } from "@formationjs/project";
import pc from "picocolors";

import { messageOf } from "./cause.js";
import type { Belongs, DeliveredFile, Delivery, Standing, TemplateOutcome } from "./deliver.js";
import { listed } from "./deliver.js";
import { matters, notes, printDiagnostics } from "./report.js";
import { shownFirst } from "./shown.js";
import type { JevRequest, Suggestion } from "./suggest-questions.js";
import { writeStdout } from "./stdout.js";
import { complain, say, seen, seenCommand } from "./terminal.js";

/**
 * One run of a generator command, as data.
 *
 * A command has two audiences. A person wants colored lines on a terminal. An
 * agent, a script or an editor wants one document it can parse, with the
 * generated files in it. Both are renderings of this one value, so they cannot
 * disagree about what happened, and adding a third (the MCP server returns
 * this same value) costs no new logic.
 */

/**
 * Why a run that did not succeed did not, in the terms a caller can act on:
 *
 * - `usage`    the command cannot run as given: a flag or its value is wrong,
 *              the project's config or its Prettier setup is, or another run
 *              holds the project. Fix the command or the project.
 * - `input`    the schema could not be turned into what was asked for. Fix the schema.
 * - `blocked`  files edited since formation wrote them stand in the way. Decide about them.
 * - `io`       the file system refused a read or a write, or the service
 *              `suggest` asks did not answer. Nothing formation or the schema
 *              did wrong: fix what the message names and run again.
 * - `bug`      formation produced output that does not parse, or stopped on an
 *              error it did not expect. Report it.
 */
export type RunProblem = "usage" | "input" | "blocked" | "io" | "bug";

/** One way a template's options combine, and how the project it would make fared. */
export type CheckedChoices = Readonly<{
  /** One choice for each option the template leaves open. */
  choices: TemplateChoices;
  /** How many files the project would hold. 0 where it could not be put together at all. */
  files: number;
  errors: number;
  warnings: number;
}>;

/**
 * What `suggest` asked, and what came of it. The requests are here whole, as
 * they were sent: what left the machine is not something to take on trust,
 * and an answer that looks wrong is looked into by sending its request again.
 */
export type Suggested = Readonly<{
  /** Where the questions went, or under `--dry-run` would have. */
  endpoint: string;
  /** The model that answered; under `--dry-run`, the one that would be asked. */
  model: string;
  /**
   * Whether the requests left the machine. False under `--dry-run`, and
   * where a schema left nothing to ask. True on a run that failed for want of
   * an answer, which carries this too: what was sent was sent.
   */
  sent: boolean;
  requests: readonly JevRequest[];
  /** How many questions the requests hold between them. */
  questions: number;
  /** The yes-or-no questions answered neither way, by id. They suggest nothing. */
  unsettled: readonly string[];
  /** What the service counted the requests as, which is what it bills by. */
  inputTokens: number;
  suggestions: readonly Suggestion[];
}>;

export type RunResult = Readonly<{
  ok: boolean;
  /**
   * The command that ran. `formation` when the command line named none of
   * them: it was refused before any command began.
   */
  command:
    | "generate"
    | "resource"
    | "sync"
    | "add"
    | "create"
    | "upgrade"
    | "adopt"
    | "check-template"
    | "suggest"
    | "schemas"
    | "formation";
  /** What was generated (`ProfileForm`, `Order`). Absent when the run failed before it had a name. */
  name?: string;
  /** The stack it was generated for, as a label for people. */
  stack?: string;
  /** Every generated file with its content. Empty unless the run succeeded. */
  files: readonly DeliveredFile[];
  /** Everything the run has to say: errors when it failed, approximations when it did not. */
  diagnostics: readonly Diagnostic[];
  problem?: RunProblem;
  /** For `blocked`: the files that were edited, relative to the working directory. */
  blocked?: readonly string[];
  /**
   * For `blocked`: what stands in the way in each of those files, in their
   * order. The lines the file holds against what the run would write, where
   * a change like them belongs, and whether formation's own text for the file
   * has changed as well (`Standing` in `deliver.ts`). Whole here, however
   * long: only a terminal is shown the first lines of each.
   */
  standing?: readonly Standing[];
  /** The command line that reproduces this run. */
  reproduce?: string;
  /** What to type next, for a run that leaves the user somewhere new. */
  next?: readonly string[];
  /**
   * For `check-template`: every way the template's options combine, in the
   * order they were tried. Such a run writes nothing, so `files` is empty.
   */
  checked?: readonly CheckedChoices[];
  /** For `suggest`, which writes nothing either: what it asked and what it suggests. */
  suggested?: Suggested;
}>;

type Identity = Pick<RunResult, "command" | "name" | "stack" | "reproduce">;

export const failedRun = (
  identity: Identity,
  problem: RunProblem,
  diagnostics: readonly Diagnostic[],
): RunResult => ({ ...identity, ok: false, files: [], diagnostics, problem });

/**
 * A run that ended in an error nothing expected. Every failure with a known
 * cause is a value long before it gets here, so what is left is formation's
 * own: `bug`, with the error's message, as a run like any other. Without this
 * the caller of `--json` got a stack trace and no document, and an MCP client
 * a bare string where every other result is a run.
 */
export const crashedRun = (identity: Identity, cause: unknown): RunResult =>
  failedRun(identity, "bug", [
    {
      severity: "error",
      code: "run/unexpected",
      message: `formation stopped on an error it did not expect (this is a bug in formation): ${messageOf(cause)}`,
    },
  ]);

/** Folds a delivery into the run it ends, keeping the diagnostics gathered before it. */
export const deliveredRun = (
  identity: Identity,
  delivery: Delivery,
  diagnostics: readonly Diagnostic[],
): RunResult => {
  // No `default` arm: a new way for a delivery to end has to say what kind of
  // run it makes, or fail to compile.
  switch (delivery.kind) {
    case "delivered":
      return {
        ...identity,
        ok: true,
        files: delivery.files,
        diagnostics: [...diagnostics, ...delivery.diagnostics],
      };
    case "unformattable":
      return failedRun(identity, "bug", [...diagnostics, ...delivery.diagnostics]);
    case "misconfigured":
      // The project's Prettier setup is the project's to fix, like a wrong
      // flag: calling it a bug sent people to report their own config.
      return failedRun(identity, "usage", [...diagnostics, ...delivery.diagnostics]);
    case "blocked":
      return {
        ...failedRun(identity, "blocked", diagnostics),
        blocked: delivery.edited,
        standing: delivery.standing,
      };
    case "outside":
      // The caller's to fix, like a path of the config that leads out: the
      // checkout has a link in it, and the run was told where it may write.
      return failedRun(identity, "usage", [
        ...diagnostics,
        {
          severity: "error",
          code: "run/outside",
          message: `${listed(delivery.paths)} ${delivery.paths.length === 1 ? "leads" : "lead"} outside the directory this run may write in (${delivery.within}): a link on the way leads somewhere else. Nothing was written. Replace the link with a folder or a file of the project's own, or run formation yourself in that directory, where it writes wherever the project's own links lead.`,
        },
      ]);
    case "failed":
      return failedRun(identity, "io", [
        ...diagnostics,
        {
          severity: "error",
          code: "run/io",
          // What the file system said goes last: it is not formation's
          // sentence, and ends however the platform ends it.
          message:
            delivery.replaced.length === 0
              ? `The file system refused ${delivery.path}. Nothing was written. It said: ${delivery.cause}`
              : `The file system refused ${delivery.path} after ${delivery.replaced.length === 1 ? "this file" : "these files"} had already been replaced: ${delivery.replaced.join(", ")}. Nothing else was written. Fix the cause and run again to finish. It said: ${delivery.cause}`,
        },
      ]);
  }
};

// ---- Renderings -------------------------------------------------------------

const statusLine: Readonly<
  Record<DeliveredFile["status"], (path: string, dryRun: boolean) => string>
> = {
  written: (path) => `  ${pc.green("wrote")}  ${path}`,
  planned: (path) => `  ${pc.dim("write")}  ${path}`,
  unchanged: (path) => `  ${pc.dim(`same   ${path}`)}`,
  // The one status a dry run shares with a real one, so the line is where the
  // two are told apart: nothing has gone yet when nothing was written.
  removed: (path, dryRun) =>
    dryRun ? `  ${pc.dim("remove")} ${path}` : `  ${pc.yellow("gone")}   ${path}`,
};

/** What became of a template's file, after its path. Exhaustive, so that a new outcome has to have words. */
const upgradedAs: Readonly<Record<TemplateOutcome, string>> = {
  new: "new in the template",
  taken: "the template's, nobody had edited it",
  same: "already as the template has it",
  merged: "merged with the template's changes",
  "holds-it": "edited here, and the template's change was in it already",
  conflict: "merged, but for what both changed, which is as it was here",
  beside: "left as it was, with the template's beside it",
  kept: "edited here, and the template has not changed it",
};

const fileLine = (file: DeliveredFile, dryRun: boolean): string =>
  `${statusLine[file.status](seen(file.path), dryRun)}${
    file.upgraded === undefined ? "" : pc.dim(`  (${upgradedAs[file.upgraded]})`)
  }`;

/** Whether nothing happened to a file and there is nothing to say of that. */
const isAsItWas = (file: DeliveredFile): boolean =>
  file.status === "unchanged" && (file.upgraded === undefined || file.upgraded === "same");

/** How many files a run left as they were, where they are counted and not listed. */
export const unchangedLine = (count: number): string =>
  `  ${pc.dim(`same   ${countOf(count, "file")} as ${count === 1 ? "it was" : "they were"} (--verbose lists ${count === 1 ? "it" : "them"})`)}`;

/**
 * How many files a run wrote, where they are counted and not listed: the same words as
 * the line of one, so that the eye finds it where the list would have been.
 */
export const writtenLine = (count: number): string =>
  `  ${pc.green("wrote")}  ${countOf(count, "file")} ${pc.dim(`(--verbose lists ${count === 1 ? "it" : "them"})`)}`;

const countOf = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/**
 * A check's outcome: a line for each way the options combine, then the
 * verdict. Shown whether it passed or not, unlike a list of files written:
 * which combinations a fault is in is most of what a failed check has to say.
 */
const printChecked = (result: RunResult, checked: readonly CheckedChoices[]): number => {
  checked.forEach((entry) => {
    const flags = Object.entries(entry.choices)
      .map(([option, choice]) => `--${option} ${choice}`)
      .join(" ");
    const said = [
      ...(entry.errors > 0 ? [pc.red(countOf(entry.errors, "error"))] : []),
      ...(entry.warnings > 0 ? [pc.yellow(countOf(entry.warnings, "warning"))] : []),
      ...(entry.files > 0 ? [pc.dim(countOf(entry.files, "file"))] : []),
    ].join(pc.dim(", "));

    say(
      `  ${entry.errors > 0 ? pc.red("fails ") : pc.green("sound ")} ${flags === "" ? "as it is" : flags}  ${said}`,
    );
  });

  const failing = checked.filter((entry) => entry.errors > 0).length;
  // A check that passed with something to read has not passed in silence: the
  // warnings are above, on the other stream, and a terminal may have scrolled.
  const warned = result.diagnostics.filter((entry) => entry.severity === "warning").length;

  say(
    result.ok
      ? `${pc.green("Checked")} ${pc.bold(result.name ?? "")}${result.stack === undefined ? "" : ` ${pc.dim(`(${result.stack})`)}`}${warned === 0 ? "" : pc.yellow(`, with ${countOf(warned, "warning")} to read`)}`
      : pc.red(
          `${result.name ?? "The template"} would not make a sound project ${failing === checked.length ? "whatever is chosen" : `with ${failing} of the ${checked.length} ways its options combine`}. Nothing was written.`,
        ),
  );

  if (result.ok && result.next !== undefined) {
    say();
    say(pc.dim("Reading a project is not building it. Create one and run its own tests:"));
    result.next.forEach((line) => say(`  ${line}`));
  }

  return result.ok ? 0 : 1;
};

const SENT =
  "the record's name and description, and each field's name, what it holds, and the title and description the schema gives it";

const sentLine = (suggested: Suggested): string =>
  `Sent to ${suggested.endpoint}: ${SENT}. Nothing else.`;

/**
 * What `suggest` came to. Each suggestion is three lines: what it is about,
 * what was read and what formation does as things stand, and the change that
 * would have it otherwise, with the answers it rests on beside it.
 */
const printSuggested = (result: RunResult, suggested: Suggested): number => {
  const about = pc.bold(seen(result.name ?? ""));
  const count = `${suggested.questions} question${suggested.questions === 1 ? "" : "s"}`;

  if (suggested.questions === 0) {
    say(
      `Nothing to ask about ${about}: what the schema and the flags leave open is nothing a name would say more about.`,
    );

    return 0;
  }

  if (!suggested.sent) {
    say(
      `${pc.green("Would ask")} ${seen(suggested.model)} ${count} about ${about}. Nothing was sent. What would be, to ${seen(suggested.endpoint)}:`,
    );
    say(jsonText(suggested.requests, 2));

    return 0;
  }

  say(
    `${pc.green("Asked")} ${seen(suggested.model)} ${count} about ${about}${
      suggested.unsettled.length === 0
        ? ""
        : pc.dim(` (${suggested.unsettled.length} answered neither way, which suggests nothing)`)
    }`,
  );
  suggested.suggestions.forEach((suggestion) => {
    // What a model answered is somebody else's text like any other.
    const rests = seen(Object.values(suggestion.evidence).join(", "));

    say();
    say(
      `  ${pc.bold(suggestion.kind)}${suggestion.field === undefined ? "" : ` ${seen(suggestion.field)}`}`,
    );
    say(`    ${seen(suggestion.message)}`);
    say(`    ${pc.green(seen(suggestion.change))}  ${pc.dim(`(${rests})`)}`);
  });
  say();
  say(
    suggested.suggestions.length === 0
      ? "Nothing to suggest: no name here reads as other than what the schema already says."
      : "These are readings of names, and can be wrong. Nothing was written: a suggestion is taken by passing the flag or editing the schema.",
  );
  say(pc.dim(sentLine(suggested)));

  return 0;
};

/**
 * One line of a diff, coloured by what it says of its line. The text is a
 * file's, which is somebody else's: made visible before it is coloured, so
 * that a colour code a file holds is printed as its number and not obeyed.
 */
const painted = (line: string): string => {
  const text = seen(line);

  return line.startsWith("@@")
    ? pc.cyan(text)
    : line.startsWith("+")
      ? pc.green(text)
      : line.startsWith("-")
        ? pc.red(text)
        : pc.dim(text);
};

/**
 * Where a change like the one that stands belongs, said to a person. One
 * sentence for each answer, and no `default`: a new answer has to have words.
 *
 * Said two ways, because a run is asked for two ways. A project's run (`sync`,
 * `add`, `upgrade`, `create`) is told what to write by its config, so the
 * sentence names the keys. `generate` and `resource` are told by flags, and
 * a sentence that sent somebody to a formation.config.json would send them to
 * a file that is not there.
 *
 * Two things the project's sentences have to stay true of. "theme" reaches
 * less of shadcn/ui than of Material UI, whose every colour it can lead to: a
 * colour that is no token is in the app's own stylesheet there, so the
 * sentence of a drawing names that too. And the theme module is no drawing,
 * yet it follows from "theme" and from nothing of a resource, so what a file
 * follows from names that key too.
 */
const BELONGS: Readonly<Record<Belongs, (alone: boolean) => string>> = {
  drawn: (alone) =>
    alone
      ? "This file draws a screen. What it draws follows from the schema and the flags the command was given, and a part of your own goes in a component beside it."
      : 'This file draws a screen. Order, sections and columns are "layout" on the resource in formation.config.json. Colours are "theme" under "web", and with shadcn the app\'s own stylesheet as well. A part of your own goes in a component beside it.',
  derived: (alone) =>
    alone
      ? "It follows from the schema and the flags the command was given. Change those, or put code of your own in a file beside it."
      : 'It follows from the schema and from formation.config.json: "access", "records", "moves" and "operations" on a resource, and "theme" under "web" for the theme. Change those, or put code of your own in a file beside it.',
  unrecorded: () => "formation has no record of writing this file.",
};

const MOVED =
  "formation's own text for this file has changed too, so some of these lines may be formation's.";

/**
 * How many lines of one file a refusal prints before it gives a count of the
 * rest. A file rewritten from top to bottom is every line twice, and several
 * of those would push the sentence that says what to do off the screen. The
 * JSON document has them all.
 */
const SHOWN = 40;

/** What a sentence under a file is indented by, and how wide it is let run. */
const UNDER = "    ";
const WIDTH = 86;

/** A sentence as lines no wider than `WIDTH`, broken between words. */
const wrapped = (text: string): readonly string[] =>
  text.split(" ").reduce<readonly string[]>((lines, word) => {
    const last = lines[lines.length - 1];

    return last === undefined || `${last} ${word}`.length > WIDTH
      ? [...lines, word]
      : [...lines.slice(0, -1), `${last} ${word}`];
  }, []);

/**
 * One file that stands in the way: its lines, then where a change like them
 * belongs. The lines are the file's, which is somebody else's text, and go
 * through `painted`. The sentences are this program's own.
 */
const printStanding = (standing: Standing, alone: boolean): void => {
  const lines = standing.diff === "" ? [] : standing.diff.split("\n");
  const more = lines.length - SHOWN;

  complain(`  ${seen(standing.path)}`);
  lines.slice(0, SHOWN).forEach((line) => complain(`${UNDER}${painted(line)}`));
  if (more > 0) {
    complain(
      pc.dim(`${UNDER}and ${more} more line${more === 1 ? "" : "s"}. --json has all of them.`),
    );
  }
  [...wrapped(BELONGS[standing.belongs](alone)), ...(standing.moved ? wrapped(MOVED) : [])].forEach(
    (line) => complain(`${UNDER}${line}`),
  );
};

/**
 * For a terminal: diagnostics on stderr, the outcome on stdout. Returns the
 * exit code. `dryRun` is the caller's own flag: a run that only removes files
 * has no `planned` file to show that it was one.
 */
/**
 * The way on from a refusal that could show no lines: said by `generate` at a
 * terminal, and by a run that names the files and not what stands in them.
 *
 * It offered `--force` and nothing else, which is the one way on that loses
 * the edit, and it did not say so. Somebody who had put a line of their own
 * into a generated form met this first. So the same command with `--diff` is
 * named before it, since that shows what would be lost, and where code of
 * one's own goes is said last.
 */
export const blockedWithoutLines = (one: boolean): string =>
  `Nothing was written. Run it again with --diff to see the lines that would be lost. --force replaces the file${one ? "" : "s"} and discards them. Code of your own goes in a file beside a generated one.`;

export const printRun = (
  result: RunResult,
  dryRun: boolean = false,
  verbose: boolean = false,
): number => {
  // A sync that finds everything as it should be is run many times a day, and has the
  // same notes about the same config each time. They are counted then, below.
  const quiet =
    !verbose &&
    result.ok &&
    result.command === "sync" &&
    result.files.every((file) => file.status === "unchanged");

  if (!quiet) printDiagnostics(notes(result.diagnostics));

  // A run that did not go through ends with what stopped it. The rest of this function
  // is about files that stand in the way, which have more to say than a diagnostic has.
  if (!result.ok || result.checked !== undefined) printDiagnostics(matters(result.diagnostics));

  if (result.problem === "blocked") {
    const edited = result.blocked ?? [];
    const standing = result.standing;
    const one = edited.length === 1;

    complain(
      pc.red(
        `Refusing to overwrite ${one ? "a file" : "files"} changed since formation wrote ${one ? "it" : "them"}:`,
      ),
    );

    if (standing === undefined) {
      // A run that says which files and not what stands in them: none that
      // this program makes, and a value of this type may still be one.
      edited.forEach((path) => complain(`  ${seen(path)}`));
      complain(pc.dim(blockedWithoutLines(one)));
    } else {
      const alone = result.command === "generate" || result.command === "resource";

      standing.forEach((entry) => printStanding(entry, alone));
      // What `--force` costs is said where it is offered: the lines above.
      complain(
        pc.dim(
          `Nothing was written. --force replaces the file${one ? "" : "s"} and discards these lines.`,
        ),
      );
    }
  }

  if (result.checked !== undefined) return printChecked(result, result.checked);

  // A `suggest` that was sent and not answered says what it sent all the
  // same: that left the machine whether or not anything came back.
  if (!result.ok && result.suggested?.sent === true) {
    complain(pc.dim(sentLine(result.suggested)));
  }

  if (!result.ok) return 1;

  const last = matters(result.diagnostics);

  if (result.suggested !== undefined) {
    const code = printSuggested(result, result.suggested);

    printDiagnostics(last);

    return code;
  }

  const statuses = result.files.map((file) => file.status);
  const dry = dryRun || statuses.includes("planned");
  // "Generated" over untouched files would claim work that did not happen.
  const verb = statuses.every((status) => status === "unchanged")
    ? "Up to date:"
    : dry
      ? "Would generate"
      : "Generated";

  // An upgrade generates too, and so does adopting an app, and that is not
  // what either was run for. Nor is reading a dump: what it writes is schemas.
  const asked =
    result.command === "upgrade"
      ? { would: "Would upgrade", did: "Upgraded" }
      : result.command === "adopt"
        ? { would: "Would adopt", did: "Adopted" }
        : result.command === "schemas"
          ? { would: "Would write schemas from", did: "Wrote schemas from" }
          : undefined;
  const done =
    asked === undefined ? verb : dry ? asked.would : verb === "Generated" ? asked.did : verb;

  say(
    `${pc.green(done)} ${pc.bold(seen(result.name ?? ""))}${result.stack === undefined ? "" : ` ${pc.dim(`(${result.stack})`)}`}`,
  );
  // The files that changed, and how many did not: a list of a hundred files nothing
  // happened to is a list the four that changed are lost in. A file of the template's
  // that an upgrade left as it is because it was edited here is still named, since that
  // is news of a kind.
  const counted = result.files.filter((file) => !verbose && isAsItWas(file));
  // A project made new is every file written: a hundred lines that each say the same,
  // after which the lines to type next are all that is left on the screen. Not for a dry
  // run, which was asked what it would write, and not for any other command, where the
  // few files that were written are the news.
  const made = result.files.filter(
    (file) => !verbose && !dry && result.command === "create" && file.status === "written",
  );

  [
    ...result.files.filter((file) => file.status !== "unchanged" && !made.includes(file)),
    ...result.files.filter((file) => file.status === "unchanged" && !counted.includes(file)),
  ].forEach((file) => say(fileLine(file, dry)));
  if (made.length > 0) say(writtenLine(made.length));
  if (counted.length > 0) say(unchangedLine(counted.length));
  if (quiet && notes(result.diagnostics).length > 0) {
    say(
      pc.dim(
        `  ${countOf(notes(result.diagnostics).length, "note")} about this config, as before (--verbose shows them)`,
      ),
    );
  }

  // What each file would lose and gain, where the run was asked to show it.
  shownFirst(result.files).forEach((file) => {
    say();
    say(pc.bold(seen(file.path)));
    (file.diff ?? "").split("\n").forEach((line) => say(painted(line)));
  });

  if (result.reproduce !== undefined) {
    say();
    // The line to run again holds the schema's path as it was given, and a
    // file's name is somebody else's text: on Linux it may hold an escape.
    say(pc.dim(seenCommand(result.reproduce)));
  }
  if (result.next !== undefined) {
    say();
    result.next.forEach((line) => say(`  ${line}`));
  }
  if (last.length > 0) {
    complain("");
    printDiagnostics(last);
  }

  return 0;
};

/**
 * For a program: exactly one JSON document on stdout and nothing else there,
 * whether the run succeeded or not. Returns the exit code.
 *
 * Written through `writeStdout`, not `console.log`: under `--json` the
 * process's ordinary stdout is pointed at stderr, so that nothing a schema
 * module prints can land beside the document.
 *
 * With what cannot be seen escaped (`jsonText` in core). A diagnostic's path
 * is the schema's own text, and where that holds a zero-width space the
 * document is the one place it is reported: whoever reads the text of it, a
 * person or a model, is shown the escape and not a name that looks sound.
 * It is the same document to anything that parses it.
 */
export const printRunJson = (result: RunResult): number => {
  writeStdout(`${jsonText(result, 2)}\n`);

  return result.ok ? 0 : 1;
};
