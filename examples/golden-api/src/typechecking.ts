import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

// Typechecking generated text without writing it.
//
// Two specs ask the compiler about output that is not the committed golden
// trees: `names.test.ts`, for resources under other names, and
// `subsets.test.ts`, for resources with fewer than all five operations. Both
// hand it files that exist only in memory, at paths inside this project, so
// that the modules they import (zod, hono, express, an authored schema) resolve
// exactly as they do for the committed output.

/** This project's folder: where a generated path is relative to. */
export const project = fileURLToPath(new URL("../", import.meta.url));

/** A file that is not on disk: its path relative to the project, and its text. */
export type Unwritten = Readonly<{ path: string; content: string }>;

/** One thing the compiler said, about a file named relative to the project. */
export type Complaint = Readonly<{ file: string; message: string }>;

const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

const absolute = (path: string): string => canonical(join(project, path));

/**
 * Compiles files that exist only here, beside the project's real ones, under
 * the project's own `tsconfig.json`. Nothing is written: a folder of probes
 * left on disk by a failed run would be typechecked, and fail, ever after.
 */
export const typecheck = (files: readonly Unwritten[]): readonly Complaint[] => {
  const config = ts.readConfigFile(join(project, "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, project);
  const texts = new Map(files.map((file) => [absolute(file.path), file.content]));
  const folders = new Set(
    [...texts.keys()].flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join("/")),
    ),
  );
  const real = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...real,
    fileExists: (path) => texts.has(canonical(path)) || real.fileExists(path),
    readFile: (path) => texts.get(canonical(path)) ?? real.readFile(path),
    directoryExists: (path) =>
      folders.has(canonical(path)) || (real.directoryExists?.(path) ?? false),
    getSourceFile: (path, version, ...rest) => {
      const text = texts.get(canonical(path));

      return text === undefined
        ? real.getSourceFile(path, version, ...rest)
        : ts.createSourceFile(path, text, version, true);
    },
  };
  const program = ts.createProgram({
    rootNames: files.map((file) => join(project, file.path)),
    options,
    host,
  });

  return ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.file !== undefined)
    .map((diagnostic) => ({
      file: canonical(diagnostic.file?.fileName ?? "").replace(canonical(project), ""),
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    }));
};
