import { randomUUID } from "node:crypto";
import { builtinModules } from "node:module";
import { join, posix } from "node:path";

import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type {
  ProjectConfig,
  TemplateChoices,
  TemplateOptions,
  TemplateSource,
} from "@formationjs/project";
import {
  CONFIG_FILE,
  NO_AUTH,
  configFor,
  readTemplate,
  templateOptionNames,
} from "@formationjs/project";

import { testsRefusals } from "./create-keys.js";
import type { Unparsed } from "./format.js";
import { formatFiles } from "./format.js";
import { looseJson } from "./loose-json.js";
import type { Draft } from "./project.js";
import {
  calledAs,
  draftProject,
  isTemplatePath,
  templateFor,
  unparsedIn,
  variablesFor,
} from "./project.js";
import type { CheckedChoices, RunResult } from "./run.js";
import { failedRun } from "./run.js";
import { TOP } from "./rustfmt.js";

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
 * It also formats every file as `create` does, which is where one that does
 * not parse is found out: `create` stopped at a `tsconfig.json` with a comma
 * missing, in a template this had just called sound.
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

const keysOf = (value: unknown): readonly string[] =>
  typeof value === "object" && value !== null ? Object.keys(value) : [];

const at = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;

const LISTS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** Every package the manifests beside a file and above it list, and each one's own name. */
const listedFor = (drafted: Drafted, path: string): ReadonlySet<string> | undefined => {
  const manifests = manifestsFor(drafted, path, "package.json").map((file) =>
    looseJson(file.content),
  );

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
      ? looseJson(file.content)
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

/**
 * A package that no manifest beside a file or above it lists, with every
 * file of one author's that imports it.
 *
 * One value for the package and not one for each file. A template whose base
 * lost its `package.json` had eighteen errors that all said `zod`, six more
 * with each starter schema, and the one thing to do was in none of them more
 * than in another.
 */
export type Missing = Readonly<{
  by: Authored["by"];
  /** What it is listed in: npm's manifest, or Cargo's. */
  among: "package.json" | "Cargo.toml";
  name: string;
  files: readonly string[];
}>;

/** What makes two findings of a missing package the same finding. */
const packageKey = ({ by, among, name }: Missing): string => JSON.stringify([by, among, name]);

/** Findings of one package put together, the files of each in the order they were found. */
const together = (missing: readonly Missing[]): readonly Missing[] => [
  ...missing
    .reduce<ReadonlyMap<string, Missing>>((sofar, entry) => {
      const key = packageKey(entry);
      const files = [...(sofar.get(key)?.files ?? []), ...entry.files];

      return new Map([...sofar, [key, { ...entry, files: [...new Set(files)] }]]);
    }, new Map())
    .values(),
];

/** A missing package as it is said: one of the files that import it, and how many others do. */
const missingSaid = ({ by, among, name, files }: Missing): Diagnostic => {
  const [first = "", ...others] = files;
  const more =
    others.length === 0
      ? ""
      : ` and ${others.length} other ${others.length === 1 ? "file" : "files"}`;
  const several = others.length > 0;
  const rust = among === "Cargo.toml";
  const uses = rust ? (several ? "use" : "uses") : several ? "import" : "imports";

  return {
    severity: by === "formation" ? "error" : "warning",
    code: "project/template-invalid",
    message:
      by === "formation"
        ? `formation generates "${first}"${more}, which ${rust ? `${uses} the crate "${name}", and the template's Cargo.toml does not list it` : `${uses} "${name}", and no package.json of the template lists that package`}. List it, with the version the template is written for, or the ${rust ? "crate" : "project"} is created and does not build.`
        : `the template's "${first}"${more} ${uses} "${name}", ${rust ? "which the template's Cargo.toml does not list as a crate. If it is a module in scope, this is as it should be." : "and no package.json of the template lists that package. If the project reaches it by an alias, this is as it should be."}`,
    source: first,
  };
};

type Found = Readonly<{ diagnostics: readonly Diagnostic[]; missing: readonly Missing[] }>;

const scriptProblems = (drafted: Drafted): Found => {
  const aliases = aliasesOf(drafted);
  const read = drafted.files
    .filter((entry) => SCRIPT.test(entry.file.path))
    .map((entry) => ({ entry, specifiers: specifiersOf(entry.file.content) }));
  const absent = read.flatMap(({ entry, specifiers }) =>
    specifiers
      .filter(
        (specifier) =>
          specifier.startsWith(".") && resolved(drafted, entry.file.path, specifier) === undefined,
      )
      .map((specifier) =>
        found(
          entry,
          entry.by === "formation"
            ? `${whose(entry)}, which imports "${specifier}", and the project would hold no such file. It is one the template owes what is generated: add it, or the project is created and does not build.`
            : `${whose(entry)} imports "${specifier}", and the project would hold no such file. If a build step writes it, this is as it should be.`,
        ),
      ),
  );
  const imported = read.map(({ entry, specifiers }) => ({
    entry,
    listed: listedFor(drafted, entry.file.path),
    names: [
      ...new Set(
        specifiers
          .filter((specifier) => !specifier.startsWith(".") && !outsidePackages(specifier, aliases))
          .map(packageOf),
      ),
    ],
  }));

  return {
    diagnostics: [
      ...absent,
      ...unlistable(
        "package.json",
        imported.flatMap(({ entry, listed, names }) =>
          entry.by === "formation" && listed === undefined && names.length > 0
            ? [{ path: entry.file.path, names }]
            : [],
        ),
      ),
    ],
    // With no manifest at all there is no list for a package to be missing
    // from, and what is wrong is that, said once above.
    missing: imported.flatMap(({ entry, listed, names }) =>
      listed === undefined
        ? []
        : names
            .filter((name) => !isListed(listed, name))
            .map((name) => ({
              by: entry.by,
              among: "package.json" as const,
              name,
              files: [entry.file.path],
            })),
    ),
  };
};

/**
 * Generated files with no manifest beside them or above: the file every
 * project of the language has to have, and the one the template owes it. It
 * is what somebody's first template is missing, and it was called sound,
 * since with no list there is no package that is not on it.
 */
const unlistable = (
  among: Missing["among"],
  files: readonly Readonly<{ path: string; names: readonly string[] }>[],
): readonly Diagnostic[] => {
  const [first] = files;

  return first === undefined
    ? []
    : [
        {
          severity: "error",
          code: "project/template-invalid",
          message: `The project would hold no ${among} beside what formation generates ("${first.path}") or above it, so nothing says what to install. It is the template's to have, in "base": add one that lists ${[...new Set(files.flatMap(({ names }) => names))].sort().join(", ")}, each with the version the template is written for.`,
          source: first.path,
        },
      ];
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

const rustProblems = (drafted: Drafted): Found => {
  const read = drafted.files
    .filter((entry) => entry.file.path.endsWith(".rs"))
    .map((entry) => {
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

      const listed = manifest === undefined ? undefined : cratesOf(manifest.content);
      const local = new Set(declared.map((module) => module.name));
      const unlisted = [
        ...new Set(
          [
            ...code.matchAll(
              /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?use\s+(?:::)?([a-z_][a-z0-9_]*)\s*(?:::|;|\s+as\b)/gm,
            ),
          ].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
        ),
      ].filter(
        (root) => !NOT_CRATES.includes(root) && !local.has(root) && listed?.has(root) !== true,
      );

      return { entry, missing, unlisted, manifest };
    });

  return {
    diagnostics: [
      ...read.flatMap(({ missing }) => missing),
      ...unlistable(
        "Cargo.toml",
        read.flatMap(({ entry, manifest, unlisted }) =>
          entry.by === "formation" && manifest === undefined && unlisted.length > 0
            ? [{ path: entry.file.path, names: unlisted }]
            : [],
        ),
      ),
    ],
    missing: read.flatMap(({ entry, manifest, unlisted }) =>
      manifest === undefined
        ? []
        : unlisted.map((name) => ({
            by: entry.by,
            among: "Cargo.toml" as const,
            name,
            files: [entry.file.path],
          })),
    ),
  };
};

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
        message: `The template's "${entry.file.path}" has "{{${name}}}" in it, which is not a variable formation writes in: those are {{name}}, {{slug}}, {{crate}}, {{api}}, {{ui}} and {{cli}}. It would be written into the project as it stands.`,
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

/** What one project is found to have wrong, a missing package kept apart: see `Missing`. */
const problemsIn = (
  skeleton: readonly GeneratedFile[],
  generated: readonly GeneratedFile[],
): Found => {
  const files: readonly Authored[] = [
    ...skeleton.map((file) => ({ file, by: "template" as const })),
    // At the path it would be at, and not as the config spells that one.
    ...generated.map((file) => ({
      file: { ...file, path: posix.normalize(file.path) },
      by: "formation" as const,
    })),
  ];
  const drafted: Drafted = { files, paths: new Set(files.map((entry) => entry.file.path)) };

  const [scripts, rust] = [scriptProblems(drafted), rustProblems(drafted)];

  return {
    diagnostics: distinct([
      ...scripts.diagnostics,
      ...takenProblems(drafted),
      ...rust.diagnostics,
      ...variableProblems(drafted),
    ]),
    missing: together([...scripts.missing, ...rust.missing]),
  };
};

/**
 * What is wrong with the project one set of choices would make, beyond what
 * creating it already refuses. Exported for its tests, which hand it files.
 */
export const draftProblems = (
  skeleton: readonly GeneratedFile[],
  generated: readonly GeneratedFile[],
): readonly Diagnostic[] => {
  const { diagnostics, missing } = problemsIn(skeleton, generated);

  return [...diagnostics, ...missing.map(missingSaid)];
};

// ---- The compiler's settings -------------------------------------------------------

/** The settings under which a relative import has to say how its file ends. */
const NODE_RESOLVES = /^node(?:16|18|20|next)$/i;

/**
 * A tsconfig over the generated code that has TypeScript resolve imports as
 * Node does, and a config that does not have them written for it. Every
 * relative import of every generated file is then an error to the compiler,
 * and the key that ends it is one that whoever writes a tsconfig has no
 * reason to know of.
 *
 * A warning, since what is read is the one file: a tsconfig it `extends` may
 * say otherwise, and nothing says the project checks its types with this one.
 */
const resolutionProblems = (
  skeleton: readonly GeneratedFile[],
  generated: readonly GeneratedFile[],
  config: ProjectConfig,
): readonly Diagnostic[] => {
  const script = generated.find((file) => SCRIPT.test(file.path));
  const tsconfig =
    script === undefined
      ? undefined
      : directoriesAbove(script.path)
          .flatMap((directory) =>
            skeleton.filter((file) => file.path === `${directory}tsconfig.json`),
          )
          .at(0);
  const settings = at(looseJson(tsconfig?.content ?? "{}"), "compilerOptions");
  // Left out, the resolution is the one `module` brings.
  const [key, value] =
    at(settings, "moduleResolution") === undefined
      ? ["module", at(settings, "module")]
      : ["moduleResolution", at(settings, "moduleResolution")];

  return tsconfig === undefined ||
    typeof value !== "string" ||
    !NODE_RESOLVES.test(value) ||
    config.server.imports !== undefined
    ? []
    : [
        {
          severity: "warning",
          code: "project/template-invalid",
          message: `The template's "${tsconfig.path}" has "${key}": "${value}", under which a relative import has to end in .js, and the generated ones end in nothing: the project's type check would refuse each. Add "imports": "js" under "server" in the manifest's "config".`,
          source: tsconfig.path,
        },
      ];
};

// ---- Formatting --------------------------------------------------------------------

type Whole = Readonly<{ choices: TemplateChoices; draft: Draft }>;

/**
 * The files of each project that do not parse, by the set of choices the
 * project is made with: found by the formatter `create` hands every file to.
 *
 * Most files are the same text in every project, and formatting is most of
 * what a check costs, so each text is formatted once for each path it goes
 * to. A Rust file is held together with the manifests of its project, which
 * say the edition it is read as.
 *
 * Markdown is left out: any text at all is Markdown, so none fails to parse,
 * and a README that is one text per set of choices was three quarters of what
 * checking the full-stack template took.
 *
 * Rust is formatted apart from the rest. Where a machine has no `rustfmt`,
 * `create` stops, and says so. That is no fault of the template, and what
 * else does not parse is still wanted: so here it is said and not refused.
 */
const unparsedAmong = async (
  wholes: readonly Whole[],
  root: string,
): Promise<
  Readonly<{ unparsed: ReadonlyMap<Whole, readonly Unparsed[]>; unread: readonly Diagnostic[] }>
> => {
  const cargoOf = (files: readonly GeneratedFile[]): readonly GeneratedFile[] =>
    files.filter((file) => posix.basename(file.path) === "Cargo.toml");
  const listed = wholes.map((whole) => {
    const files = [...whole.draft.skeleton, ...whole.draft.project.files];
    const crates = cargoOf(files);
    const edition = JSON.stringify(crates.map(({ content }) => content));

    return {
      whole,
      crates,
      files: files
        .filter((file) => !file.path.endsWith(".md"))
        .map((file) => ({
          file,
          rust: file.path.endsWith(".rs"),
          key: JSON.stringify([
            file.path,
            file.content,
            ...(file.path.endsWith(".rs") ? [edition] : []),
          ]),
        })),
    };
  });
  // The first project with a text is the one it is formatted for.
  const first = new Map(
    [...listed].reverse().flatMap(({ whole, files }) => files.map(({ key }) => [key, whole])),
  );
  const asked = await Promise.all(
    listed.flatMap(({ whole, crates, files }) =>
      [false, true].map(async (rust) => {
        const own = files.filter((entry) => entry.rust === rust && first.get(entry.key) === whole);
        const formatted = await formatFiles(
          [...own.map(({ file }) => file), ...(rust && own.length > 0 ? crates : [])].map(
            (file) => ({ file, destination: join(root, file.path) }),
          ),
          root,
        );
        const failures = formatted.kind === "unformattable" ? formatted.unparsed : [];

        return {
          unread: formatted.kind === "misconfigured" ? formatted.diagnostics : [],
          failed: failures.flatMap((failure) =>
            own
              .filter(({ file }) => file.path === failure.path)
              .map(({ key }) => [key, failure] as const),
          ),
        };
      }),
    ),
  );
  const failed = new Map(asked.flatMap((entry) => entry.failed));

  return {
    unparsed: new Map(
      listed.map(({ whole, files }) => [
        whole,
        files.flatMap(({ key }) => {
          const failure = failed.get(key);

          return failure === undefined ? [] : [failure];
        }),
      ]),
    ),
    unread: distinct(
      asked.flatMap((entry) =>
        entry.unread.map((diagnostic): Diagnostic => ({
          ...diagnostic,
          severity: "warning",
          message: `Some files were not read for whether they parse. ${diagnostic.message}`,
        })),
      ),
    ),
  };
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
  /** The packages the project imports and does not list: findings too, said by `gathered`. */
  missing: readonly Missing[];
  /** Whether `auth`'s layer adds or changes a file. Left out where the choice is none, or none was made. */
  identifies?: boolean;
}>;

const count = (diagnostics: readonly Diagnostic[], severity: Diagnostic["severity"]): number =>
  diagnostics.filter((diagnostic) => diagnostic.severity === severity).length;

/** How many combinations are named before the rest are counted. */
const NAMED = 4;

/** A finding, with the choices it was found under where those are not all there are. */
const foundWith = (
  finding: Diagnostic,
  under: readonly Checked[],
  checked: readonly Checked[],
): Diagnostic => {
  const flags = under.map((entry) => flagsOf(entry.choices));
  const named = [
    ...flags.slice(0, NAMED),
    ...(flags.length > NAMED ? [`${flags.length - NAMED} more`] : []),
  ];

  // A parser's message ends in the lines it quotes: what is said after them
  // begins a line of its own.
  const after = finding.message.includes("\n") ? "\n" : " ";

  return under.length === checked.length
    ? finding
    : { ...finding, message: `${finding.message}${after}Found with: ${named.join("; ")}.` };
};

/**
 * Every finding once, with the choices it was found under where those are not
 * all of them. A fault in the base is in every project and is said once and
 * plainly. One in a layer, or between two, is said with what to pass to
 * `create` to see it.
 */
const gathered = (checked: readonly Checked[]): readonly Diagnostic[] => [
  ...distinct(checked.flatMap((entry) => entry.diagnostics)).map((finding) =>
    foundWith(
      finding,
      // Counted in projects, not in findings: a project that says a thing twice
      // is still one project it was found in.
      checked.filter((entry) =>
        entry.diagnostics.some((diagnostic) => keyOf(diagnostic) === keyOf(finding)),
      ),
      checked,
    ),
  ),
  // A package is one finding whichever files import it in each project: with
  // two frameworks the files differ, and so did the count of them.
  ...together(checked.flatMap((entry) => entry.missing)).map((missing) =>
    foundWith(
      missingSaid(missing),
      checked.filter((entry) =>
        entry.missing.some((candidate) => packageKey(candidate) === packageKey(missing)),
      ),
      checked,
    ),
  ),
];

/**
 * A way of finding out who is calling that no layer has a file for. It is
 * allowed, since a choice may be the base as it stands. Of `auth` that is
 * hardly ever meant: the routes ask who is calling and the base's entry point,
 * written for nobody, answers that nobody is, so every request is refused.
 * Said for the choice and not for each project made with it.
 */
const unidentified = (source: TemplateSource, checked: readonly Checked[]): readonly Diagnostic[] =>
  (source.template.options.auth ?? [])
    .filter((choice) => {
      const made = checked.filter(
        (entry) => entry.choices.auth === choice && entry.identifies !== undefined,
      );

      return made.length > 0 && made.every((entry) => entry.identifies === false);
    })
    .map((choice): Diagnostic => ({
      severity: "info",
      code: "project/template-invalid",
      message: `No layer has a file for --auth ${choice}: a project created with it has the same template files as one created without. The layer would be "auth/${choice}". If the base finds out who is calling by itself, this is as it should be.`,
      source: source.root,
    }));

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
  const settled = await everyProject(source, options, ours);

  return settled.checked;
};

/** Whether the layers for the `auth` chosen give the project a file it would not have, or another text of one. */
const authAdds = async (
  source: TemplateSource,
  config: ProjectConfig,
  choices: TemplateChoices,
  cli: string,
): Promise<boolean | undefined> => {
  const { auth, ...rest } = choices;

  if (auth === undefined || auth === NO_AUTH) return undefined;

  const variables = variablesFor(config, DRAFT_NAME, cli);
  const [read, without] = await Promise.all([
    readTemplate(source.root, variables, choices, source.below),
    readTemplate(source.root, variables, rest, source.below),
  ]);

  // One that cannot be read is said to be that, and nothing is known of it here.
  return read.kind === "failed" || without.kind === "failed"
    ? undefined
    : JSON.stringify(read.value) !== JSON.stringify(without.value);
};

/** Every combination's project, and what the machine could not read of them. */
const everyProject = async (
  source: TemplateSource,
  options: CheckTemplateOptions,
  ours: boolean,
): Promise<Readonly<{ checked: readonly Checked[]; unread: readonly Diagnostic[] }>> => {
  // Where the project would go: nowhere. A draft reads its starter schemas
  // from the template, and nothing is written, so this only has to be a
  // directory that is not there, as an empty one being created into is not.
  // With nothing above it that a formatter could find: see `TOP`.
  const root = join(TOP, `formation-check-template-${randomUUID()}`);

  const drafts = await Promise.all(
    // As `create` would: one it refuses is a project nobody can have.
    combinations(source.template.options)
      .filter(
        ({ tests, auth }) =>
          testsRefusals(calledAs(source), source.template, tests, auth, ours).length === 0,
      )
      .map(async (choices) => {
        const config = configFor(source.template, choices);
        const drafted = await draftProject(
          source,
          config,
          choices,
          variablesFor(config, DRAFT_NAME, options.cli),
          root,
          ours,
        );

        return { choices, config, drafted };
      }),
  );
  const wholes = drafts.flatMap(({ choices, drafted }): readonly Whole[] =>
    drafted.kind === "failed" ? [] : [{ choices, draft: drafted.value }],
  );
  const { unparsed, unread } = await unparsedAmong(wholes, root);

  return {
    unread,
    checked: await Promise.all(
      drafts.map(async ({ choices, config, drafted }): Promise<Checked> => {
        if (drafted.kind === "failed") {
          return { choices, paths: [], diagnostics: drafted.diagnostics, missing: [] };
        }

        const { skeleton, project, diagnostics } = drafted.value;
        const whole = wholes.find((entry) => entry.choices === choices);
        const { diagnostics: problems, missing } = problemsIn(skeleton, project.files);
        const identifies = await authAdds(source, config, choices, options.cli);

        return {
          choices,
          // The config is the one file of a project that is in neither half.
          paths: [
            ...skeleton.map((file) => file.path),
            ...project.files.map((file) => file.path),
            CONFIG_FILE,
          ],
          diagnostics: distinct([
            ...diagnostics,
            ...(await unparsedIn(
              source,
              choices,
              new Set(skeleton.map((file) => file.path)),
              (whole === undefined ? undefined : unparsed.get(whole)) ?? [],
            )),
            ...problems,
            ...resolutionProblems(skeleton, project.files, config),
          ]),
          missing,
          ...(identifies === undefined ? {} : { identifies }),
        };
      }),
    ),
  };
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
  const { checked, unread } = await everyProject(source, options, ours);
  const diagnostics = [...gathered(checked), ...unidentified(source, checked), ...unread];
  const sound = count(diagnostics, "error") === 0;
  const summary: readonly CheckedChoices[] = checked.map((entry) => ({
    choices: entry.choices,
    files: entry.paths.length,
    errors: count([...entry.missing.map(missingSaid), ...entry.diagnostics], "error"),
    warnings: count([...entry.missing.map(missingSaid), ...entry.diagnostics], "warning"),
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
