import { randomUUID } from "node:crypto";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import { withoutByteOrderMark } from "@formationjs/core";
import type { TemplateChoices, TemplateOptions, TemplateSource } from "@formationjs/project";
import { CONFIG_FILE, configFor, templateOptionNames } from "@formationjs/project";

import { draftProject, isTemplatePath, templateFor, variablesFor } from "./project.js";
import type { CheckedChoices, RunResult } from "./run.js";
import { failedRun } from "./run.js";

/**
 * `formation check-template <template>`: what is wrong with a template, said
 * before anybody creates a project from it.
 *
 * A template is written by somebody other than whoever wrote the generators,
 * and may be written where nobody who wrote them can look: that is the point
 * of a template being a directory. So what a template owes the code generated
 * into it has to be something a command can hold it to, and not something a
 * person learns by reading both. This is that command.
 *
 * It does what `create --dry-run` does, for every combination of the choices
 * the template offers, since a layer is only read when its choice is made and
 * a fault in `auth/oidc` shows in no project created without it. Then it reads
 * the project each combination would make, the template's files and the
 * generated ones together, for the four faults that leave a project that is
 * created without a word and does not build:
 *
 * - a file that imports another that is not there;
 * - a file of the template's that takes from a generated one a name it does
 *   not export, which is what a template written for one stack and given
 *   another comes to: the generated app is the one thing every template's
 *   entry point is written against, and what it exports follows the config;
 * - a package imported and not listed as a dependency;
 * - a `{{variable}}` formation does not know, written out as it stands.
 *
 * Nothing is run, installed or written. The imports are found by reading the
 * text, which is a narrower thing than compiling it and is said to be: what
 * this passes still has its own tests to pass, in a project created for real.
 */

// ---- Every combination ------------------------------------------------------------

/**
 * One set of choices for each way the template's options combine, in the
 * order the manifest lists them, the defaults first. A template that leaves
 * nothing open has the one empty set.
 *
 * Every combination and not each choice once: two layers are laid over the
 * same base, so a file one of them replaces and the other imports is a fault
 * of the pair, and neither alone shows it.
 */
export const combinations = (options: TemplateOptions): readonly TemplateChoices[] =>
  templateOptionNames.reduce<readonly TemplateChoices[]>(
    (sofar, option) => {
      const offered = options[option] ?? [];

      return offered.length === 0
        ? sofar
        : sofar.flatMap((choices) => offered.map((choice) => ({ ...choices, [option]: choice })));
    },
    [{}],
  );

/** A set of choices as the flags that make it: `--api express --auth oidc`. */
const flagsOf = (choices: TemplateChoices): string =>
  templateOptionNames
    .flatMap((option) => (choices[option] === undefined ? [] : [`--${option} ${choices[option]}`]))
    .join(" ");

// ---- Reading a drafted project ----------------------------------------------------

type Authored = Readonly<{ file: GeneratedFile; by: "template" | "formation" }>;

type Drafted = Readonly<{
  files: readonly Authored[];
  /** Every path the project would hold. */
  paths: ReadonlySet<string>;
}>;

/**
 * Comments taken out, so that a sentence in one is not read as code.
 *
 * A block comment only where it begins a line, which is where one that holds
 * a line of code is. Taken out wherever a slash and a star are found, the
 * route `"/tasks/*"` in a string would open one that runs to the end of the next
 * real comment, and every export between the two would go with it: a name a
 * template rightly takes would be reported as one the file does not have. What
 * is read for is always at the start of a line, so a comment in the middle of
 * one has nothing to hide. A `://` is spared, for an address in a string.
 */
const uncommented = (content: string): string =>
  content.replace(/^[ \t]*\/\*[^]*?\*\//gm, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** A file's directory and each one above it, the project's root last. */
const directoriesAbove = (path: string): readonly string[] => {
  const directory = posix.dirname(path);

  return directory === "." ? [""] : [`${directory}/`, ...directoriesAbove(directory)];
};

/**
 * The files of one name beside a file or above it. A package is whatever
 * manifest is nearest, and one further up counts as well: in a project with
 * workspaces what the root lists can be imported from anywhere in it.
 */
const manifestsFor = (drafted: Drafted, path: string, name: string): readonly GeneratedFile[] =>
  directoriesAbove(path).flatMap((directory) =>
    drafted.files
      .filter((entry) => entry.file.path === `${directory}${name}`)
      .map((entry) => entry.file),
  );

const whose = (entry: Authored): string =>
  entry.by === "formation"
    ? `formation generates "${entry.file.path}"`
    : `the template's "${entry.file.path}"`;

/**
 * How bad a fault is, by whose file it is in.
 *
 * In a generated file it is certain: the generators write only what the
 * registry's adapters emit, and every import of theirs is either a file they
 * also wrote, a file the template owes them, or a package the template has to
 * list. In a file of the template's own it is likely and not certain. A
 * template's author may import what a build step writes (a route tree, a
 * client generated from a schema) or reach a package by an alias this does
 * not know, and is told rather than refused.
 */
const severityFor = (entry: Authored): Diagnostic["severity"] =>
  entry.by === "formation" ? "error" : "warning";

const found = (entry: Authored, message: string): Diagnostic => ({
  severity: severityFor(entry),
  code: "project/template-invalid",
  message,
  source: entry.file.path,
});

// ---- TypeScript and JavaScript ----------------------------------------------------

const SCRIPT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/**
 * What a module imports, read from its text.
 *
 * Three shapes: `import … from "x"` and `export … from "x"`, which may run
 * over several lines; `import "x"`; and `import("x")`. The first is matched
 * from a line that begins with the keyword to the nearest `from`, crossing no
 * quote and no semicolon on the way, so that the word in a string (a SQL
 * statement has `from "tasks"` in it) is not taken for one.
 *
 * Not told apart: a line of code quoted inside a string that runs over
 * several lines, where a line of the string begins with `import`. It is read
 * as an import. Emptying such strings first was the alternative, and a lone
 * backtick in a regular expression would then have hidden real code up to the
 * next one, exports included, which turns a spare warning into a false error.
 */
const specifiersOf = (content: string): readonly string[] => {
  const code = uncommented(content);

  return [
    ...new Set(
      [
        ...code.matchAll(/^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']/gm),
        ...code.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm),
        ...code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
      ].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
    ),
  ];
};

const ENDINGS = [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"];

/**
 * The file of the project a relative import leads to, if it holds one.
 * `./app.js` is `app.ts` to the compiler, `./TaskForm` is whichever of the
 * endings is there, and a directory is its `index`. What follows a `?` is a
 * bundler's instruction about the file and not part of its name.
 */
const resolved = (drafted: Drafted, from: string, specifier: string): string | undefined => {
  const target = posix.normalize(posix.join(posix.dirname(from), specifier.replace(/[?#].*$/, "")));
  const stem = target.replace(/\.(?:js|jsx|mjs|cjs)$/, "");

  return [
    target,
    ...ENDINGS.map((ending) => `${stem}${ending}`),
    ...ENDINGS.map((ending) => `${target}/index${ending}`),
  ].find((candidate) => drafted.paths.has(candidate));
};

/** `a`, `a as b` and `type a` in a list between braces, as the names on the side asked for. */
const listedNames = (list: string, side: "theirs" | "ours"): readonly string[] =>
  list
    .split(",")
    .map((entry) => entry.trim().replace(/^type\s+/, ""))
    .filter((entry) => entry !== "")
    .map((entry) => {
      const [theirs = "", ours] = entry.split(/\s+as\s+/);

      return side === "theirs" ? theirs : (ours ?? theirs);
    });

/** Every bracketed stretch closed up, innermost first, until none is left. */
const levelled = (code: string): string => {
  const closed = code.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, " 0 ");

  return closed === code ? code : levelled(closed);
};

/**
 * Every name one `export const` declares: `export const a = 1, b = 2` exports
 * both, and reading the first alone made taking `b` an error in a project
 * that compiles.
 *
 * Strings are emptied and brackets closed up, so that a comma left standing
 * is one between two declarations, and each piece begins with its name. Where
 * that goes wrong (a quote or a bracket inside a regular expression) it finds
 * a name too many and never one too few, which is the side to err on: a name
 * that is not there says nothing, and a name missed is a false error.
 */
const declaredTogether = (code: string): readonly string[] =>
  [
    ...levelled(
      code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""'),
    ).matchAll(/^[ \t]*export\s+(?:declare\s+)?(?:const|let|var)\s+([^;]*)/gm),
  ].flatMap(([, declarations = ""]) =>
    declarations.split(",").flatMap((piece) => {
      const name = /^\s*([A-Za-z_$][\w$]*)/.exec(piece)?.[1];

      return name === undefined ? [] : [name];
    }),
  );

/**
 * The names a module exports, read from its text. Not known, and so nothing,
 * for a module that hands on all of another's (`export * from`) or that takes
 * its exports apart from a value (`export const { a, b } = …`): those say
 * what is exported somewhere this does not read.
 */
const exportsOf = (content: string): ReadonlySet<string> | undefined => {
  const code = uncommented(content);

  return /^[ \t]*export\s+\*\s+from\b|^[ \t]*export\s+(?:const|let|var)\s*[{[]/m.test(code)
    ? undefined
    : new Set([
        ...[
          ...code.matchAll(
            // `const enum` before `const`, or the enum's name is read as `enum`.
            /^[ \t]*export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|const|let|var|function\*?|class|type|interface|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm,
          ),
          ...code.matchAll(/^[ \t]*export\s+\*\s+as\s+([A-Za-z_$][\w$]*)/gm),
        ].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
        ...declaredTogether(code),
        ...[...code.matchAll(/^[ \t]*export\s+(?:type\s+)?\{([^}]*)\}/gm)].flatMap((match) =>
          listedNames(match[1] ?? "", "ours"),
        ),
        ...(/^[ \t]*export\s+default\b/m.test(code) ? ["default"] : []),
      ]);
};

type Taken = Readonly<{ specifier: string; names: readonly string[] }>;

/**
 * What a module takes by name, and from where: `import { a, b as c } from`,
 * and a default import as the name `default`. A whole module taken under one
 * name (`* as app`) takes no name that can be held to anything here.
 */
const takenBy = (content: string): readonly Taken[] =>
  [
    ...uncommented(content).matchAll(
      /^[ \t]*import\s+(?:type\s+)?([^;'"`]*?)\s*\bfrom\s*["']([^"']+)["']/gm,
    ),
  ].map(([, clause = "", specifier = ""]) => ({
    specifier,
    names: [
      ...(/^[A-Za-z_$]/.test(clause) ? ["default"] : []),
      ...listedNames(/\{([^}]*)\}/.exec(clause)?.[1] ?? "", "theirs"),
    ],
  }));

/**
 * A file of the template's that takes from a generated one a name it does not
 * export.
 *
 * An error where the other faults in a template's own file are warnings,
 * because nothing can answer for it: the file it reaches is written by
 * formation, whole, and what it exports is on the page. The usual cause is a
 * template whose entry point was written against one stack (an app that has
 * `postgresRepositories`) and whose manifest names another.
 */
const takenProblems = (drafted: Drafted): readonly Diagnostic[] =>
  drafted.files
    .filter((entry) => entry.by === "template" && SCRIPT.test(entry.file.path))
    .flatMap((entry) =>
      takenBy(entry.file.content).flatMap((taken) => {
        const path = taken.specifier.startsWith(".")
          ? resolved(drafted, entry.file.path, taken.specifier)
          : undefined;
        const target = drafted.files.find(
          (candidate) => candidate.by === "formation" && candidate.file.path === path,
        );
        const exported = target === undefined ? undefined : exportsOf(target.file.content);

        return target === undefined || exported === undefined
          ? []
          : taken.names
              .filter((name) => !exported.has(name))
              .map((name): Diagnostic => ({
                severity: "error",
                code: "project/template-invalid",
                message: `The template's "${entry.file.path}" takes "${name}" from "${taken.specifier}", which is "${target.file.path}", a file formation generates, and that file exports no such name. It exports: ${[...exported].sort().join(", ")}. What it exports follows the config in the template's manifest.`,
                source: entry.file.path,
              }));
      }),
    );

/** The package a specifier names: `hono/cors` is `hono`, `@mui/material/Button` is `@mui/material`. */
const packageOf = (specifier: string): string =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

const strictly = (content: string): unknown => {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * A JSON document with what a tsconfig is allowed and JSON is not taken out:
 * comments, and a comma before a closing bracket. Each pattern matches a
 * whole string first and puts it back, so that `"@/*"`, which is what an
 * alias looks like, is not read as a comment's beginning.
 */
const relaxed = (content: string): string =>
  content
    .replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[^]*?\*\//g, (match) =>
      match.startsWith('"') ? match : "",
    )
    .replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (match) => (match === "," ? "" : match));

/**
 * A manifest's document, or undefined where it cannot be read.
 *
 * Read as JSON, and failing that as a tsconfig may be written: the one Vite
 * writes opens with a comment. Read strictly alone, that file had no aliases,
 * and a generated page that imported through one was reported as importing a
 * package nobody listed, as an error, in a project that builds. The mark some
 * editors begin a file with is not part of the document either.
 */
const parsed = (content: string): unknown => {
  const text = withoutByteOrderMark(content);

  return strictly(text) ?? strictly(relaxed(text));
};

const keysOf = (value: unknown): readonly string[] =>
  typeof value === "object" && value !== null ? Object.keys(value) : [];

const at = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;

const LISTS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** Every package the manifests beside a file and above it list, and each one's own name. */
const listedFor = (drafted: Drafted, path: string): ReadonlySet<string> | undefined => {
  const manifests = manifestsFor(drafted, path, "package.json").map((file) => parsed(file.content));

  return manifests.length === 0
    ? undefined
    : new Set(
        manifests.flatMap((manifest) => [
          ...LISTS.flatMap((list) => keysOf(at(manifest, list))),
          ...(typeof at(manifest, "name") === "string" ? [String(at(manifest, "name"))] : []),
        ]),
      );
};

/**
 * The names a project resolves by a rule of its own and not as packages:
 * `paths` in a tsconfig, `aliases` in a `components.json`. `@/components/ui`
 * is a directory of the project's to a compiler told so, and a package that
 * is missing to one that was not.
 */
const aliasesOf = (drafted: Drafted): readonly string[] =>
  drafted.files.flatMap(({ file }) => {
    const name = posix.basename(file.path);
    const document = /^tsconfig(?:\.[a-z]+)?\.json$|^components\.json$/.test(name)
      ? parsed(file.content)
      : undefined;

    return [
      ...keysOf(at(at(document, "compilerOptions"), "paths")),
      ...Object.values((at(document, "aliases") ?? {}) as Readonly<Record<string, unknown>>).filter(
        (alias): alias is string => typeof alias === "string",
      ),
    ].map((alias) => alias.replace(/\*$/, ""));
  });

/**
 * Whether a specifier is one this cannot judge: a module of Node's own, one a
 * bundler or a runtime makes up (`virtual:…`, `bun:…`), a subpath import
 * (`#…`), or a name the project resolves by a rule of its own.
 */
const outsidePackages = (specifier: string, aliases: readonly string[]): boolean =>
  specifier.includes(":") ||
  specifier.startsWith("#") ||
  builtinModules.includes(specifier) ||
  // The two aliases a project has before any file says so: both are what the
  // tools that set one up write, and neither can be a package's name.
  specifier.startsWith("@/") ||
  specifier.startsWith("~/") ||
  aliases.some((alias) => alias !== "" && specifier.startsWith(alias));

/** A package is listed under its own name, or as the types written for it. */
const isListed = (listed: ReadonlySet<string>, name: string): boolean =>
  listed.has(name) || listed.has(`@types/${name.replace(/^@/, "").replace("/", "__")}`);

const scriptProblems = (drafted: Drafted): readonly Diagnostic[] => {
  const aliases = aliasesOf(drafted);

  return drafted.files
    .filter((entry) => SCRIPT.test(entry.file.path))
    .flatMap((entry) => {
      const listed = listedFor(drafted, entry.file.path);

      return specifiersOf(entry.file.content).flatMap((specifier) => {
        if (specifier.startsWith(".")) {
          return resolved(drafted, entry.file.path, specifier) !== undefined
            ? []
            : [
                found(
                  entry,
                  entry.by === "formation"
                    ? `${whose(entry)}, which imports "${specifier}", and the project would hold no such file. It is one the template owes what is generated: add it, or the project is created and does not build.`
                    : `${whose(entry)} imports "${specifier}", and the project would hold no such file. If a build step writes it, this is as it should be.`,
                ),
              ];
        }

        // A project with no package.json is not one whose packages can be
        // counted, whatever it is.
        if (listed === undefined || outsidePackages(specifier, aliases)) return [];

        const name = packageOf(specifier);

        return isListed(listed, name)
          ? []
          : [
              found(
                entry,
                entry.by === "formation"
                  ? `${whose(entry)}, which imports "${name}", and no package.json of the template lists that package. List it, with the version the template is written for, or the project is created and does not build.`
                  : `${whose(entry)} imports "${name}", and no package.json of the template lists that package. If the project reaches it by an alias, this is as it should be.`,
              ),
            ];
      });
    });
};

// ---- Rust -------------------------------------------------------------------------

/** The directories of a crate whose every file is the root of a crate of its own, as Cargo finds them. */
const CRATE_ROOTS = ["tests", "examples", "benches", "src/bin"];

/**
 * The directory a file's `mod x;` is looked for in. For a file that stands
 * for its directory it is that directory, and for any other it is the
 * directory named after the file.
 *
 * Standing for their directory: `main.rs`, `lib.rs` and `mod.rs` wherever
 * they are, and what Cargo builds as a crate of its own, which is `build.rs`
 * and each file directly in `tests`, `examples`, `benches` and `src/bin`.
 * `tests/app.rs` with `mod common;` means `tests/common/mod.rs`, and looked
 * for under `tests/app/` it was a fault found in a crate whose tests pass.
 * Those four are counted from the crate's own directory, where its
 * `Cargo.toml` is: `src/tests/app.rs` is a module like any other.
 */
const moduleDirectory = (drafted: Drafted, path: string): string => {
  const directory = posix.dirname(path);
  const stem = posix.basename(path, ".rs");
  const manifest = manifestsFor(drafted, path, "Cargo.toml")[0];
  const within = posix.relative(manifest === undefined ? "." : posix.dirname(manifest.path), path);

  return ["main", "lib", "mod"].includes(stem) ||
    within === "build.rs" ||
    CRATE_ROOTS.includes(posix.dirname(within))
    ? directory
    : posix.join(directory, stem);
};

/** What Cargo's manifest lists, as Rust spells a crate in a path (`serde-json` is `serde_json`). */
const cratesOf = (manifest: string): ReadonlySet<string> => {
  const read = manifest
    .split(/\r?\n/)
    .reduce<Readonly<{ section: string; names: readonly string[] }>>(
      (sofar, line) => {
        const header = /^\s*\[+\s*([^\]]+?)\s*\]+/.exec(line)?.[1];

        if (header !== undefined) {
          // `[dependencies.serde]` names its crate in the header itself.
          const named = /dependencies\.([A-Za-z0-9_-]+)$/.exec(header)?.[1];

          return {
            section: header,
            names: named === undefined ? sofar.names : [...sofar.names, named],
          };
        }

        const key = /^\s*([A-Za-z0-9_-]+)\s*[=.]/.exec(line)?.[1];

        return key !== undefined && /dependencies$/.test(sofar.section)
          ? { section: sofar.section, names: [...sofar.names, key] }
          : sofar;
      },
      { section: "", names: [] },
    );
  // A crate with a library is used by its own program and tests under its name.
  const own = /^\s*name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];

  return new Set(
    [...read.names, ...(own === undefined ? [] : [own])].map((name) => name.replace(/-/g, "_")),
  );
};

/** The roots a `use` may begin with that are no crate's name. */
const NOT_CRATES = ["crate", "self", "super", "std", "core", "alloc", "proc_macro", "test"];

const rustProblems = (drafted: Drafted): readonly Diagnostic[] =>
  drafted.files
    .filter((entry) => entry.file.path.endsWith(".rs"))
    .flatMap((entry) => {
      const code = uncommented(entry.file.content);
      const declared = [
        ...code.matchAll(
          /^([ \t]*#\[path[^\n]*\n)?[ \t]*(?:pub(?:\([^)]*\))?\s+)?mod\s+([a-z_][a-z0-9_]*)\s*([;{])/gm,
        ),
      ].flatMap(([, redirected, name, ending]) =>
        name === undefined ? [] : [{ name, file: ending === ";" && redirected === undefined }],
      );
      const directory = moduleDirectory(drafted, entry.file.path);
      const missing = declared
        .filter(
          (module) =>
            module.file &&
            ![`${module.name}.rs`, `${module.name}/mod.rs`].some((candidate) =>
              drafted.paths.has(posix.join(directory, candidate)),
            ),
        )
        .map((module) =>
          found(
            entry,
            entry.by === "formation"
              ? `${whose(entry)}, which declares the module "${module.name}", and the project would hold neither "${posix.join(directory, `${module.name}.rs`)}" nor "${posix.join(directory, module.name, "mod.rs")}". It is one the template owes what is generated: add it, or the crate is created and does not build.`
              : `${whose(entry)} declares the module "${module.name}", and the project would hold neither "${posix.join(directory, `${module.name}.rs`)}" nor "${posix.join(directory, module.name, "mod.rs")}".`,
          ),
        );
      const manifest = manifestsFor(drafted, entry.file.path, "Cargo.toml")[0];

      // No manifest, no list to hold a `use` to.
      if (manifest === undefined) return missing;

      const listed = cratesOf(manifest.content);
      const local = new Set(declared.map((module) => module.name));
      const unlisted = [
        ...new Set(
          [
            ...code.matchAll(
              /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?use\s+(?:::)?([a-z_][a-z0-9_]*)\s*(?:::|;|\s+as\b)/gm,
            ),
          ].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
        ),
      ]
        .filter((root) => !NOT_CRATES.includes(root) && !local.has(root) && !listed.has(root))
        .map((root) =>
          found(
            entry,
            entry.by === "formation"
              ? `${whose(entry)}, which uses the crate "${root}", and the template's Cargo.toml does not list it. List it, with the version the template is written for, or the crate is created and does not build.`
              : `${whose(entry)} uses "${root}", which the template's Cargo.toml does not list as a crate. If it is a module in scope, this is as it should be.`,
          ),
        );

      return [...missing, ...unlisted];
    });

// ---- Variables --------------------------------------------------------------------

/**
 * A `{{word}}` still in a file after its variables were written in is one
 * formation does not have: `{{nmae}}`, or one a later version adds. It is
 * written into the project as it stands, which nothing else would say.
 *
 * A warning, since some files are meant to hold exactly that: a page of a
 * framework that writes its own values that way has every one of them.
 */
const variableProblems = (drafted: Drafted): readonly Diagnostic[] =>
  drafted.files
    .filter((entry) => entry.by === "template")
    .flatMap((entry) =>
      [
        ...new Set(
          [...entry.file.content.matchAll(/\{\{([a-z][a-z0-9_]*)\}\}/g)].flatMap((match) =>
            match[1] === undefined ? [] : [match[1]],
          ),
        ),
      ].map((name): Diagnostic => ({
        severity: "warning",
        code: "project/template-invalid",
        message: `The template's "${entry.file.path}" has "{{${name}}}" in it, which is not a variable formation writes in: those are {{name}}, {{slug}}, {{crate}}, {{api}} and {{cli}}. It would be written into the project as it stands.`,
        source: entry.file.path,
      })),
    );

/** What makes two findings the same finding. */
const keyOf = (diagnostic: Diagnostic): string =>
  JSON.stringify([diagnostic.severity, diagnostic.code, diagnostic.message, diagnostic.source]);

/**
 * Each finding once. A file that imports `hono` and `hono/cors` has one
 * package missing and is told so once: said twice, a project's count of
 * faults was one too many, and a fault in every project had more findings
 * than there were projects, which is how it was told from one in every
 * project.
 */
const distinct = (diagnostics: readonly Diagnostic[]): readonly Diagnostic[] => [
  ...new Map(diagnostics.map((diagnostic) => [keyOf(diagnostic), diagnostic])).values(),
];

/**
 * What is wrong with the project one set of choices would make, beyond what
 * creating it already refuses. Exported for its tests, which hand it files.
 */
export const draftProblems = (
  skeleton: readonly GeneratedFile[],
  generated: readonly GeneratedFile[],
): readonly Diagnostic[] => {
  const files: readonly Authored[] = [
    ...skeleton.map((file) => ({ file, by: "template" as const })),
    ...generated.map((file) => ({ file, by: "formation" as const })),
  ];
  const drafted: Drafted = { files, paths: new Set(files.map((entry) => entry.file.path)) };

  return distinct([
    ...scriptProblems(drafted),
    ...takenProblems(drafted),
    ...rustProblems(drafted),
    ...variableProblems(drafted),
  ]);
};

// ---- The command ------------------------------------------------------------------

/** One way a template's options combine, and what is said of the project it comes to. */
export type Checked = Readonly<{
  choices: TemplateChoices;
  /**
   * Every file the project would hold, by its path: the template's, the
   * generated ones and the config. None where the project could not be put
   * together at all.
   */
  paths: readonly string[];
  diagnostics: readonly Diagnostic[];
}>;

const count = (diagnostics: readonly Diagnostic[], severity: Diagnostic["severity"]): number =>
  diagnostics.filter((diagnostic) => diagnostic.severity === severity).length;

/** How many combinations are named before the rest are counted. */
const NAMED = 4;

/**
 * Every finding once, with the choices it was found under where those are not
 * all of them. A fault in the base is in every project and is said once and
 * plainly. One in a layer, or between two, is said with what to pass to
 * `create` to see it.
 */
const gathered = (checked: readonly Checked[]): readonly Diagnostic[] =>
  distinct(checked.flatMap((entry) => entry.diagnostics)).map((finding) => {
    // Counted in projects, not in findings: a project that says a thing twice
    // is still one project it was found in.
    const under = checked
      .filter((entry) =>
        entry.diagnostics.some((diagnostic) => keyOf(diagnostic) === keyOf(finding)),
      )
      .map((entry) => flagsOf(entry.choices));
    const named = [
      ...under.slice(0, NAMED),
      ...(under.length > NAMED ? [`${under.length - NAMED} more`] : []),
    ];

    return under.length === checked.length
      ? finding
      : { ...finding, message: `${finding.message} Found with: ${named.join("; ")}.` };
  });

/** The name a project is drafted under: one every template's rules for a name take. */
const DRAFT_NAME = "checked-project";

export type CheckTemplateOptions = Readonly<{
  /** The version range of @formationjs/cli a project would depend on. */
  cli: string;
}>;

/**
 * A template put together and generated from once for every combination of
 * its options, with what is wrong with each project.
 *
 * Apart from the command so that what it read can be held to what `create`
 * writes, path for path: the command reports a count for each combination
 * and no more, and a count is the same for a file read from the wrong place.
 */
export const checkedProjects = async (
  source: TemplateSource,
  options: CheckTemplateOptions,
  ours: boolean,
): Promise<readonly Checked[]> => {
  // Where the project would go: nowhere. A draft reads its starter schemas
  // from the template, and nothing is written, so this only has to be a
  // directory that is not there, as an empty one being created into is not.
  const root = join(tmpdir(), `formation-check-template-${randomUUID()}`);

  return Promise.all(
    combinations(source.template.options).map(async (choices): Promise<Checked> => {
      const config = configFor(source.template, choices);
      const drafted = await draftProject(
        source,
        config,
        choices,
        variablesFor(config, DRAFT_NAME, options.cli),
        root,
        ours,
      );

      return drafted.kind === "failed"
        ? { choices, paths: [], diagnostics: drafted.diagnostics }
        : {
            choices,
            // The config is the one file of a project that is in neither half.
            paths: [
              ...drafted.value.skeleton.map((file) => file.path),
              ...drafted.value.project.files.map((file) => file.path),
              CONFIG_FILE,
            ],
            diagnostics: distinct([
              ...drafted.value.diagnostics,
              ...draftProblems(drafted.value.skeleton, drafted.value.project.files),
            ]),
          };
    }),
  );
};

export const executeCheckTemplate = async (
  named: string,
  options: CheckTemplateOptions,
  cwd: string = process.cwd(),
): Promise<RunResult> => {
  const located = await templateFor(named, cwd);

  if (located.kind === "failed") {
    return failedRun({ command: "check-template" }, "usage", located.diagnostics);
  }

  const source = located.value;
  const ours = !isTemplatePath(named);
  const checked = await checkedProjects(source, options, ours);
  const diagnostics = gathered(checked);
  const sound = count(diagnostics, "error") === 0;
  const summary: readonly CheckedChoices[] = checked.map((entry) => ({
    choices: entry.choices,
    files: entry.paths.length,
    errors: count(entry.diagnostics, "error"),
    warnings: count(entry.diagnostics, "warning"),
  }));

  return {
    ok: sound,
    command: "check-template",
    name: source.name,
    stack: `${source.template.label} template, ${checked.length === 1 ? "which leaves nothing open" : `every one of the ${checked.length} ways its options combine`}`,
    files: [],
    diagnostics,
    checked: summary,
    // A fault in one of formation's own templates is formation's.
    ...(sound ? {} : { problem: ours ? ("bug" as const) : ("usage" as const) }),
    ...(sound
      ? {
          next: [
            // What this did not do, as the next thing to: a project created
            // for real, and its own tests run.
            `formation create ./try --template ${named}`,
          ],
        }
      : {}),
  };
};
