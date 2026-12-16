import { extname, posix } from "node:path";

import type { GeneratedFile } from "@formationjs/core";

/**
 * What a relative import in a generated file ends in, for a project whose
 * modules are not found without it.
 *
 * The emitters write `./schema`, which every bundler finds and TypeScript
 * does under `"moduleResolution": "bundler"`, the setting each of formation's
 * templates has. An app that was there before formation may have another.
 * Under `"module": "NodeNext"` an import says the file it will be when it is
 * built (`./schema.js`), and a program Node runs with no build at all says the
 * file it is (`./schema.ts`). In either, every file formation wrote was an
 * error, in a project with nothing wrong with it.
 *
 * It is done to the text of the files and not by the emitters. Which file an
 * import means is known only once every file of the run is side by side:
 * `./TaskForm` is a folder with an index in it, `./controls` is a `.tsx`, and
 * nine packages write imports. None of them has to know of it this way.
 */

export const IMPORT_ENDINGS = ["js", "ts"] as const;

export type ImportEnding = (typeof IMPORT_ENDINGS)[number];

export const isImportEnding = (value: string): value is ImportEnding =>
  IMPORT_ENDINGS.some((ending) => ending === value);

/** What each kind of module is once it is built, which is what an import of `js` names. */
const BUILT: Readonly<Record<string, string>> = {
  ".ts": ".js",
  ".tsx": ".js",
  ".mts": ".mjs",
  ".cts": ".cjs",
  ".js": ".js",
  ".jsx": ".jsx",
  ".mjs": ".mjs",
  ".cjs": ".cjs",
};

const stemOf = (path: string): string => path.slice(0, path.length - extname(path).length);

/**
 * The line an import or an export ends on, as the emitters write it. Not one
 * that is a comment's, and not one with a quote before `from`: a sentence
 * about an import is not an import.
 */
const IMPORTED = /^(?!\s*(?:\/\/|\/?\*))((?:[^"'`\n]*\bfrom|import) )"(\.{1,2}\/[^"\n]+)";$/gm;

const specifierFrom = (
  file: string,
  specifier: string,
  modules: ReadonlyMap<string, string>,
  ending: ImportEnding,
): string => {
  // A module that says its kind in its name (`reading.mts`) is imported with
  // the ending already there: see `import-specifier.ts`.
  const named = /\.[cm]js$/.test(specifier) ? stemOf(specifier) : specifier;
  const target = posix.normalize(posix.join(posix.dirname(file), named));
  const direct = modules.get(target);
  const index = modules.get(`${target}/index`);
  const written = (extension: string): string =>
    ending === "ts" ? extension : (BUILT[extension] ?? extension);

  return direct !== undefined
    ? `${named}${written(direct)}`
    : index !== undefined
      ? `${named}/index${written(index)}`
      : specifier;
};

/**
 * The files with every relative import ended. `beside` is the project's own
 * modules that generated ones import: a Zod schema is re-exported from where
 * it was written. Every path is from the project's root, forward slashes.
 */
export const withImportsEnded = (
  files: readonly GeneratedFile[],
  beside: readonly string[],
  ending: ImportEnding,
): readonly GeneratedFile[] => {
  const modules = new Map(
    [...files.map((file) => file.path), ...beside]
      .filter((path) => Object.hasOwn(BUILT, extname(path)))
      .map((path) => [posix.normalize(stemOf(path)), extname(path)] as const),
  );

  return files.map((file) =>
    /\.tsx?$/.test(file.path)
      ? {
          ...file,
          content: file.content.replace(
            IMPORTED,
            (_line, start: string, specifier: string) =>
              `${start}"${specifierFrom(file.path, specifier, modules, ending)}";`,
          ),
        }
      : file,
  );
};
