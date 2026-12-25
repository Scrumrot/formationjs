import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import type { GeneratedFile, Outcome } from "@formationjs/core";
import type { ServerStack } from "@formationjs/registry";
import ts from "typescript";
import { afterAll } from "vitest";

import type { FormTarget, ViewTarget } from "../packages/cli/src/pipeline.js";
import type { GeneratedResource, ResourceRequest } from "../packages/cli/src/resource.js";
import { generateResource } from "../packages/cli/src/resource.js";
import type { JsonSchema } from "./schemas.js";

/**
 * A schema, generated from: what `formation resource` does with a file, short
 * of writing anything. The laws about what is generated are all stated over
 * this one function, so "the generator" means one thing in every one of them.
 */

// The generator reads a schema from a file, so each one is written to one.
// Named by its content: the same schema is the same file, and a law that asks
// twice is asking about the same thing twice.
const directory = mkdtempSync(join(tmpdir(), "formation-laws-"));

// When the tests of the file that imported this are done, and not when the
// process ends: a test file is run by a worker, which is stopped without being
// asked to tidy up, so a folder left for `exit` was left for good, one for
// every law on every run. Only a law's file imports this module, and each
// gets its own copy of it, so this is that file's own hook.
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** Everything a resource can be written with, on the stack a created project starts with. */
export const SERVED: ServerStack = { api: "hono", database: "postgres", client: "fetch" };

export const FORMED: FormTarget = {
  stack: { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 },
};

export const DRAWN: ViewTarget = { stack: { uiLibrary: "mui", uiMajor: 9 } };

/** Asked for everything: routes, a table, a client, a description, a form and a page. */
export const EVERYTHING: Partial<ResourceRequest> = {
  server: SERVED,
  openapi: true,
  form: FORMED,
  listPage: DRAWN,
};

export const made = (
  schema: JsonSchema,
  asked: Partial<ResourceRequest> = EVERYTHING,
): Promise<Outcome<GeneratedResource>> => {
  const text = JSON.stringify(schema);
  const schemaPath = join(
    directory,
    `${createHash("sha256").update(text).digest("hex").slice(0, 24)}.json`,
  );

  writeFileSync(schemaPath, text);

  return generateResource({
    schemaPath,
    schemaLibrary: "json-schema",
    server: SERVED,
    outDir: directory,
    ...asked,
  });
};

/**
 * What a compiler's parser has against a file. Whether its types hold is the
 * golden projects' to say. Here because more than one law asks it: that
 * generated TypeScript can be read is held for awkward names and for awkward
 * characters alike.
 */
export const unreadable = (path: string, content: string): readonly string[] =>
  (
    ts.transpileModule(content, {
      fileName: path,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022 },
    }).diagnostics ?? []
  ).map((diagnostic) => `${path}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);

/**
 * Every string a TypeScript file holds, as the value it has when the file
 * runs: asked of the JavaScript engine, one literal at a time, and not read
 * off the text. A file that wrote an escape wrongly holds a different string
 * here, however right it looks.
 *
 * A literal that stands as a JSX attribute is the exception, and is taken as
 * the compiler reads it: JSX has no escapes there, so the engine would read
 * a backslash in one as something the attribute does not mean.
 */
export const stringsOf = (file: GeneratedFile): readonly string[] => {
  const source = ts.createSourceFile(
    file.path,
    file.content,
    ts.ScriptTarget.ES2022,
    true,
    file.path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const literals = (node: ts.Node): readonly ts.Node[] => [
    ...(ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)
      ? [node]
      : []),
    ...node.getChildren(source).flatMap(literals),
  ];
  const found = literals(source);
  const asked = found.filter((node) => !ts.isJsxText(node) && !ts.isJsxAttribute(node.parent));
  // One question to the engine for the whole file: a list of its literals.
  const answered = runInNewContext(
    `[${asked.map((node) => node.getText(source)).join(",\n")}]`,
  ) as readonly string[];

  return found.map((node) =>
    ts.isJsxText(node)
      ? node.text
      : ts.isStringLiteral(node) && ts.isJsxAttribute(node.parent)
        ? node.text
        : (answered[asked.indexOf(node)] ?? ""),
  );
};

/**
 * An ordinary Rust string literal as the text it holds, by Rust's own rules
 * for escapes. A reading and not a run, since nothing here compiles Rust;
 * the rules are few enough to write down: a quote, a backslash, three named
 * characters, and a code point in braces.
 */
const unrust = (literal: string): string =>
  literal
    .slice(1, -1)
    .replace(/\\(?:u\{([0-9a-fA-F]+)\}|(.))/g, (_, point: string | undefined, named: string) =>
      point !== undefined
        ? String.fromCodePoint(parseInt(point, 16))
        : named === "n"
          ? "\n"
          : named === "r"
            ? "\r"
            : named === "t"
              ? "\t"
              : named,
    );

/** Every ordinary string literal of a Rust file, as the text it holds. */
export const rustStrings = (content: string): readonly string[] =>
  (content.match(/"(?:[^"\\\n]|\\.)*"/g) ?? []).map(unrust);

/** What was written, by path. */
export const filesOf = (resource: GeneratedResource): ReadonlyMap<string, string> =>
  new Map(resource.files.map((file) => [file.path, file.content]));

/** The paths two runs wrote differently, or that only one of them wrote. */
export const differing = (left: GeneratedResource, right: GeneratedResource): readonly string[] => {
  const [here, there] = [filesOf(left), filesOf(right)];

  return [...new Set([...here.keys(), ...there.keys()])].filter(
    (path) => here.get(path) !== there.get(path),
  );
};

// ---- Somewhere zod can be found from ---------------------------------------------

const ZOD = fileURLToPath(new URL("../packages/schema-zod/node_modules/zod", import.meta.url));

/**
 * A new folder, outside the repository, that a module can import `zod`
 * from: for a Zod module a law makes up, and for a generated validator a law
 * runs.
 *
 * Either has to be somewhere zod resolves from, and zod is installed only in
 * the packages that use it. These folders used to be made inside one of
 * those packages' `node_modules`, which is in the repository's tree: a run
 * that was stopped left them there, where every other tool walks. So the
 * folder is in the system's temporary directory, with a `node_modules` of
 * its own that holds one link, to the zod the package that writes validators
 * has.
 *
 * A junction on Windows, which is the kind of link that needs neither
 * administrator rights nor developer mode; everywhere else the third
 * argument is ignored and it is a symbolic link.
 */
export const zodScratch = (prefix: string): string => {
  const folder = mkdtempSync(join(tmpdir(), prefix));

  mkdirSync(join(folder, "node_modules"));
  symlinkSync(ZOD, join(folder, "node_modules", "zod"), "junction");

  return folder;
};

/**
 * Takes such a folder away again. The link first and as a link, so that
 * nothing ever walks through it into the package it points at.
 *
 * Unlinked, and not removed as a directory: that is what takes a symbolic
 * link away where the link is one, and Node unlinks a junction on Windows
 * as it does a link.
 */
export const withoutZodScratch = (folder: string): void => {
  unlinkSync(join(folder, "node_modules", "zod"));
  rmSync(folder, { recursive: true, force: true });
};
