import { basename, relative } from "node:path";

import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import { clearConfigCache, format, getFileInfo, resolveConfig, resolveConfigFile } from "prettier";

import { attempt, messageOf } from "./cause.js";
import { formatRust } from "./rustfmt.js";

/**
 * Formatting generated files, the way the project they go into formats its
 * own.
 *
 * Formatting is not cosmetic for the TypeScript the emitters produce: they
 * emit parseable-but-unindented source on purpose and rely on this pass. A
 * file Prettier has no parser for (SQL, in a project with no plugin for it) is
 * written as emitted, which is why the SQL emitter indents its own output.
 *
 * "The way the project formats its own" is the part that is easy to get
 * almost right. A generated file that the project's formatter would lay out
 * differently gets rewritten by it on the next save or commit, no longer
 * matches what formation recorded writing, and from then on blocks every run
 * as "edited". So the options are resolved exactly as the project's own
 * Prettier resolves them, `.editorconfig` included (the API leaves that off
 * unless asked; the command line, editors and lint-staged all turn it on),
 * and a configuration that cannot be applied stops the run. Falling back to
 * defaults would write precisely the files the project's formatter rewrites.
 *
 * Rust is formatted on the same terms by the project's own `rustfmt`, which
 * is what `cargo fmt` runs: see `rustfmt.ts`.
 */

type Formatted =
  | Readonly<{ kind: "formatted"; content: string }>
  /** formation's output does not parse with nothing of the project's applied: a generator bug. */
  | Readonly<{ kind: "unparseable"; message: string }>
  /** The project's Prettier setup could not be loaded, or could not format the file: the project's to fix. */
  | Readonly<{ kind: "misconfigured"; message: string }>
  /** A Rust file, and no `rustfmt` to format it with. */
  | Readonly<{ kind: "unequipped" }>
  /** The project's `rustfmt` refused a Rust file that a plain one takes: the project's to fix. */
  | Readonly<{ kind: "rust-misconfigured"; message: string }>;

const formatRustFile = async (
  file: GeneratedFile,
  destination: string,
  manifests: Readonly<Record<string, string>>,
): Promise<Formatted> => {
  const formatted = await formatRust(file.content, destination, manifests);

  // No `default` arm: every way `rustfmt` can answer is one of these.
  switch (formatted.kind) {
    case "formatted":
      return formatted;
    case "absent":
      return { kind: "unequipped" };
    case "refused":
      return formatted.ownFault
        ? { kind: "unparseable", message: formatted.message }
        : { kind: "rust-misconfigured", message: formatted.message };
  }
};

/** The most passes a file is given to settle. Two has been enough for everything seen. */
const PASSES = 3;

/**
 * Text formatted until formatting it again changes nothing.
 *
 * Prettier does not always land where it would leave its own output alone. A
 * union with a function type in it that returns a long object type was laid
 * out one way from one line and another way from that, so a file written by
 * one pass failed the project's own `prettier --check` the day it was
 * written: the type of `related`, in every table and details view of a
 * resource with a field that points at another. What is promised of
 * generated code is that it is formatted as the project formats, and the
 * project's check is what holds that, so the pass that counts is the one
 * after which the check has nothing to say.
 *
 * Bounded, so that two layouts Prettier might swap between for ever are a
 * file that is formatted and not a run that never ends.
 *
 * It costs a second pass over every file, since the only way to know a
 * layout is settled is to format it again: measured over one app's generated
 * files, 0.7 of a second for the first pass and 0.5 for the second. Worth it
 * to a person, who waits that once, for a file their own check never
 * refuses. It is felt in this repository's tests, which create projects by
 * the hundred, and their time limit says so (`vitest.config.ts`).
 */
const settled = async (
  content: string,
  options: Parameters<typeof format>[1],
  passes: number = PASSES,
): Promise<string> => {
  const once = await format(content, options);

  return once === content || passes <= 1 ? once : settled(once, options, passes - 1);
};

const formatFile = async (
  file: GeneratedFile,
  destination: string,
  manifests: Readonly<Record<string, string>>,
): Promise<Formatted> => {
  // Prettier has no parser for Rust, and Rust has a formatter of its own.
  if (destination.endsWith(".rs")) return formatRustFile(file, destination, manifests);
  // The schema a service in Java answers GraphQL by is written as it came. It is
  // laid out as Prettier would lay it out already, and Prettier writes a
  // description back with its escapes undone: a character nobody can see as
  // itself, and a carriage return as one, which ends the text early.
  if (destination.endsWith(".graphqls")) return { kind: "formatted", content: file.content };

  const misconfigured = (cause: unknown): Formatted => ({
    kind: "misconfigured",
    message: messageOf(cause),
  });
  // A config file that does not parse fails here.
  const style = await attempt(() => resolveConfig(destination, { editorconfig: true }));

  if (style.kind === "threw") return misconfigured(style.cause);

  const plugins = style.value?.plugins;
  // A plugin the config names that is not installed, or does not load under
  // this Prettier, fails here. The plugins are passed so that a project which
  // formats SQL has its generated SQL formatted too, like the rest.
  const info = await attempt(() =>
    getFileInfo(destination, plugins === undefined ? {} : { plugins }),
  );

  if (info.kind === "threw") return misconfigured(info.cause);
  if (info.value.inferredParser === null) return { kind: "formatted", content: file.content };

  // `filepath`, not a fixed parser: a `.ts` file formatted as TSX comes out
  // with `<T,>` on every generic arrow function.
  const styled = await attempt(() =>
    settled(file.content, { ...style.value, filepath: destination }),
  );

  if (styled.kind === "returned") return { kind: "formatted", content: styled.value };
  // Nothing of the project's was applied, so the output itself does not parse.
  if (style.value === null) return { kind: "unparseable", message: messageOf(styled.cause) };

  // Whose fault? Formatted again with formation's own defaults. Only if that
  // fails too, on a file Prettier can parse without the project's help, is it
  // the output that is wrong. Otherwise it is an option of the project's (a
  // top-level `parser`, a plugin's own parser) that this file does not survive.
  const plain = await attempt(() => format(file.content, { filepath: destination }));
  const builtIn = await attempt(() => getFileInfo(destination, { resolveConfig: false }));

  return plain.kind === "threw" &&
    builtIn.kind === "returned" &&
    builtIn.value.inferredParser !== null
    ? { kind: "unparseable", message: messageOf(plain.cause) }
    : misconfigured(styled.cause);
};

export type Unformatted = Readonly<{ file: GeneratedFile; destination: string }>;

/** A file that did not parse, by the path it was handed over under, and what its parser said. */
export type Unparsed = Readonly<{ path: string; message: string }>;

export type FormattedFiles =
  | Readonly<{
      kind: "formatted";
      files: readonly (Unformatted & Readonly<{ content: string }>)[];
    }>
  /**
   * A file did not parse. `diagnostics` say it of one formation generated,
   * which is a bug in formation and never in the user's schema. A run that
   * also hands over files somebody else wrote (a template's) says it of
   * those itself, from `unparsed`: here nobody knows whose a file is.
   */
  | Readonly<{
      kind: "unformattable";
      diagnostics: readonly Diagnostic[];
      unparsed: readonly Unparsed[];
    }>
  /** The project's own Prettier configuration or plugins could not be used. */
  | Readonly<{ kind: "misconfigured"; diagnostics: readonly Diagnostic[] }>;

const shown = (path: string): string => path.split("\\").join("/");

/** What is said of a file formation generated that does not parse: a generator bug, never the user's schema. */
export const generatedUnparsed = ({ path, message }: Unparsed): Diagnostic => ({
  severity: "error",
  code: "run/output-unparseable",
  message: `Generated ${path} did not parse (this is a bug in formation): ${message}`,
});

/**
 * Has the next file formatted by the configuration there is then.
 *
 * Prettier keeps what it found for as long as the process lives, "there is
 * none" included, and the MCP server is one process for many runs: a
 * `.prettierrc` added after its first run was ignored until it was started
 * again, and the files it wrote by then were ones the project's own Prettier
 * rewrites. Only a configuration that is a module stays as it was first read,
 * since Node keeps what it imported.
 *
 * For where a run begins, and never within one. An upgrade formats what is
 * generated again once it has written the template's files. Asked for there,
 * a configuration the template had just brought was found, and one that is a
 * module was run by the command that brought it.
 */
export const forgetFormatterConfig = (): Promise<void> => clearConfigCache();

/** Every file formatted, or the reason none of them can be written. */
export const formatFiles = async (
  files: readonly Unformatted[],
  cwd: string,
): Promise<FormattedFiles> => {
  // The crate manifests this very run is writing, by where each will be: a
  // project being created has its edition nowhere else yet.
  const manifests = Object.fromEntries(
    files
      .filter((entry) => basename(entry.destination) === "Cargo.toml")
      .map((entry) => [entry.destination, entry.file.content]),
  );
  const results = await Promise.all(
    files.map(async (entry) => ({
      entry,
      result: await formatFile(entry.file, entry.destination, manifests),
    })),
  );
  const misconfigured = results.flatMap(({ entry, result }) =>
    result.kind === "misconfigured" ? [{ entry, message: result.message }] : [],
  );
  const first = misconfigured[0];

  // Reported before anything about the output: until the project's formatter
  // loads, nothing has been learned about whether the output parses with it.
  if (first !== undefined) {
    const config = await resolveConfigFile(first.entry.destination).catch(() => null);
    const where =
      config === null ? "its .editorconfig and Prettier options" : shown(relative(cwd, config));

    return {
      kind: "misconfigured",
      // Once per distinct failure, not once per file: one broken config fails
      // every file the same way.
      diagnostics: [...new Set(misconfigured.map((failure) => failure.message))].map((message) => ({
        severity: "error",
        code: "run/formatter-config",
        // What Prettier said goes last: it is somebody else's sentence, and
        // may end in a path, a line break or nothing at all.
        message: `Prettier could not format the generated files with this project's configuration (${where}). Fix it, or install what it names, and run again. formation formats what it writes as the project's own Prettier would and does not fall back to defaults: files formatted any other way would be rewritten by the project's formatter and then count as edited. Prettier said: ${message}`,
      })),
    };
  }

  if (results.some(({ result }) => result.kind === "unequipped")) {
    return {
      kind: "misconfigured",
      diagnostics: [
        {
          severity: "error",
          code: "run/formatter-config",
          message:
            "rustfmt was not found, and generated Rust is formatted with it: it is what `cargo fmt` runs, so files laid out any other way would be rewritten by the project's next `cargo fmt` and then count as edited. Install it (`rustup component add rustfmt`) and run again.",
        },
      ],
    };
  }

  const refused = [
    ...new Set(
      results.flatMap(({ result }) =>
        result.kind === "rust-misconfigured" ? [result.message] : [],
      ),
    ),
  ];

  if (refused.length > 0) {
    return {
      kind: "misconfigured",
      diagnostics: refused.map((message) => ({
        severity: "error",
        code: "run/formatter-config",
        message: `rustfmt could not format the generated files in this project, though it formats them with nothing of the project's applied. Fix the project's rustfmt.toml or toolchain and run again. rustfmt said: ${message}`,
      })),
    };
  }

  const unparsed = results.flatMap(({ entry, result }) =>
    result.kind === "unparseable" ? [{ path: entry.file.path, message: result.message }] : [],
  );

  if (unparsed.length > 0) {
    return { kind: "unformattable", diagnostics: unparsed.map(generatedUnparsed), unparsed };
  }

  return {
    kind: "formatted",
    files: results.flatMap(({ entry, result }) =>
      result.kind === "formatted" ? [{ ...entry, content: result.content }] : [],
    ),
  };
};
