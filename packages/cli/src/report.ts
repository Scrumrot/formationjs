import { isAbsolute, relative } from "node:path";

import type { Diagnostic, DiagnosticSeverity } from "@formationjs/core";
import { visibly } from "@formationjs/core";
import pc from "picocolors";
import { complain, seen } from "./terminal.js";

// Side effects live here at the edge; everything upstream returns diagnostics
// as data so it stays testable without capturing stdout.

const paint: Readonly<Record<DiagnosticSeverity, (text: string) => string>> = {
  error: pc.red,
  warning: pc.yellow,
  info: pc.dim,
};

const label: Readonly<Record<DiagnosticSeverity, string>> = {
  error: "error",
  warning: "warn",
  info: "info",
};

// Diagnostics carry absolute paths (the pipeline does not know the working
// directory); shown that way they bury the message under a home-directory
// prefix. Relative to where the command ran is what the user typed.
const shown = (source: string): string =>
  isAbsolute(source) ? relative(process.cwd(), source).split("\\").join("/") : source;

const format = (diagnostic: Diagnostic): string => {
  // A path is the schema's own names, and one of them may be what the
  // message is about: a name with a character in it that a terminal would
  // draw as nothing, or obey. Shown as its number, as the message shows it.
  const where =
    diagnostic.path === undefined ? "" : pc.dim(` at ${seen(diagnostic.path.join("."))}`);
  // The file it is about, by its path, which is as much somebody else's
  // text as what is in it.
  const source =
    diagnostic.source === undefined ? "" : pc.dim(` (${seen(shown(diagnostic.source))})`);
  const tag = paint[diagnostic.severity](label[diagnostic.severity]);
  // And the message, whoever wrote it. Those about a schema's text already
  // show such a character as its number. One that quotes what a parser said
  // of a file it could not read may not, and this is the last place before a
  // terminal, which draws some of these as nothing and obeys others.
  const message = visibly(diagnostic.message, ["\n"]);

  return `${tag} ${message}${where}${source} ${pc.dim(`[${diagnostic.code}]`)}`;
};

export const printDiagnostics = (diagnostics: readonly Diagnostic[]): void => {
  diagnostics.forEach((diagnostic) => complain(format(diagnostic)));
};

/** Those of the severities named, in the order the severities are and then their own. */
const only = (
  diagnostics: readonly Diagnostic[],
  severities: readonly DiagnosticSeverity[],
): readonly Diagnostic[] =>
  severities.flatMap((severity) =>
    diagnostics.filter((diagnostic) => diagnostic.severity === severity),
  );

/** What a run has to say that asks nothing of anybody. Printed before what it did. */
export const notes = (diagnostics: readonly Diagnostic[]): readonly Diagnostic[] =>
  only(diagnostics, ["info"]);

/**
 * What it says that somebody has to act on, or decide about: the warnings, then the
 * errors. Printed after everything else, since the end of what a run prints is what is
 * on the screen when it stops. Printed first, as they were until 0.8.0, a sync's one
 * warning stood above a hundred lines of files.
 */
export const matters = (diagnostics: readonly Diagnostic[]): readonly Diagnostic[] =>
  only(diagnostics, ["warning", "error"]);
