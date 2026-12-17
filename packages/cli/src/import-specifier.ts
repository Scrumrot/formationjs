import { extname, relative } from "node:path";

/**
 * How a generated folder imports the user's own schema module.
 *
 * An authored Zod schema is re-exported, never copied, so the folder that is
 * generated from it holds a path back to the file it was read from. Both
 * generators that start from a schema write that path (a form's folder and a
 * resource's), and both held this function, word for word. It is one function
 * here so that the two cannot come to disagree about a specifier.
 */

/**
 * The extension a module is imported by, for the extensions that have to be
 * written at all.
 *
 * `./profile` finds `profile.ts`, `profile.tsx` and `profile.js`, so those are
 * left off, as a person would write the import. It does not find the other
 * four. An ES or a CommonJS module that says so in its extension is imported
 * by that extension under every way TypeScript resolves a module, and the
 * TypeScript ones by the extension of what they compile to: `reading.mts` is
 * `./reading.mjs`. The extension used to be dropped whatever it was, and a
 * schema kept in such a module generated a re-export that did not resolve.
 */
const WRITTEN: Readonly<Record<string, string>> = {
  ".mts": ".mjs",
  ".cts": ".cjs",
  ".mjs": ".mjs",
  ".cjs": ".cjs",
};

/** `../../schemas/profile` for `profile.ts`; `../../schemas/reading.mjs` for `reading.mts`. */
export const importSpecifier = (fromDir: string, target: string): string => {
  const path = relative(fromDir, target).split("\\").join("/");
  const extension = extname(path);
  const bare = path.slice(0, path.length - extension.length);
  const specifier = `${bare}${WRITTEN[extension.toLowerCase()] ?? ""}`;

  // A path that climbs is relative as it stands. Any other is one from here,
  // and says so: `.schemas/task` begins with a dot and is still a package's
  // name to whatever resolves it, as `schemas/task` is.
  return specifier.startsWith("../") ? specifier : `./${specifier}`;
};
