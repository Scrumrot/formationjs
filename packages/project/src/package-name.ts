import { builtinModules } from "node:module";

/**
 * npm's rules for the name of a new package.
 *
 * A project's name is written into its `package.json`, and npm holds the name
 * of a new package to rules: `npm init` will not write one that breaks them.
 * It is more forgiving of a manifest that is already there (an install goes
 * through under a name with a space in it), so nothing would say that a
 * created project had been given a name npm would not have given it. A
 * created project is a new package. Its name is held to the rules here, by
 * the one command that can say which was broken before anything is written.
 *
 * The rules are npm's own (`validate-npm-package-name`, the ones that make a
 * name "valid for new packages"), restated here rather than imported: they are
 * a dozen comparisons, and a dependency for them would be one more package in
 * the path of every `formation create`. `package-name.test.ts` has a case per
 * rule, which is where a restatement that drifted would show.
 *
 * They are also why the one place a template writes the name into code (a
 * string literal in `src/server.ts`) is safe: a name that passes holds no
 * double quote, no backslash and no line break. For a `.json` file that is a
 * consequence and not the guard. Those are protected by how a variable is
 * written into them (see `template.ts`), whatever the variable holds.
 */

/** The longest name npm takes for a new package. */
const MAX_LENGTH = 214;

/** Names that mean something else to npm, or to a web server in front of a registry. */
const RESERVED = ["node_modules", "favicon.ico"];

/** The characters npm stopped allowing in a package's own name, though a URL carries them. */
const NO_LONGER_ALLOWED = /[~'!()*]/;

/** `@scope/name`, each part with no slash in it. */
const SCOPED = /^@([^/]+)\/([^/]+)$/;

/** Whether text reaches a URL as it is written, with nothing escaped. */
const urlFriendly = (text: string): boolean => {
  // `encodeURIComponent` throws on half a surrogate pair, which is not
  // URL-friendly either. Here that is an answer like any other.
  try {
    return encodeURIComponent(text) === text;
  } catch {
    return false;
  }
};

type Rule = Readonly<{
  broken: (name: string) => boolean;
  /** Why not, as the rest of a sentence that begins with the name. */
  because: (name: string) => string;
}>;

/** The part after the scope, which is the package's own name; the whole of it when there is no scope. */
const ownName = (name: string): string => name.split("/").slice(-1)[0] ?? name;

// In the order a person would want them said: what is plainly not a name
// first, then what npm reserves, then what it stopped allowing, and last the
// one rule that needs explaining.
const RULES: readonly Rule[] = [
  { broken: (name) => name === "", because: () => "it is empty" },
  {
    broken: (name) => name.trim() !== name,
    because: () => "it has white space at either end",
  },
  {
    broken: (name) => name.startsWith(".") || ownName(name).startsWith("."),
    because: () => "a package name cannot start with a period",
  },
  {
    broken: (name) => name.startsWith("_"),
    because: () => "a package name cannot start with an underscore",
  },
  {
    broken: (name) => RESERVED.includes(name.toLowerCase()),
    because: (name) => `npm reserves the name "${name.toLowerCase()}"`,
  },
  {
    broken: (name) => builtinModules.includes(name.toLowerCase()),
    because: () => "it is the name of one of Node's own modules",
  },
  {
    broken: (name) => name.length > MAX_LENGTH,
    because: () => `a package name cannot be longer than ${MAX_LENGTH} characters`,
  },
  {
    broken: (name) => name.toLowerCase() !== name,
    because: () => "a package name cannot contain capital letters",
  },
  {
    broken: (name) => NO_LONGER_ALLOWED.test(ownName(name)),
    because: () => "a package name cannot contain any of ~ ' ! ( ) *",
  },
  {
    // A scope is the one place a name holds what a URL escapes: its `@` and
    // its `/`. So a scoped name is taken apart, and each part held to the rule.
    broken: (name) => {
      const scoped = SCOPED.exec(name);

      return !(scoped === null
        ? urlFriendly(name)
        : urlFriendly(scoped[1] ?? "") && urlFriendly(scoped[2] ?? ""));
    },
    because: () =>
      "a package name can only contain what a URL carries as it is written: lower-case letters, digits, hyphens, underscores and periods, after an @scope/ if it has one",
  },
];

/**
 * Why npm would refuse `name` for a new package, as the rest of a sentence
 * that begins with the name, or `undefined` when it would not.
 *
 * The first rule broken and not every one: it is a sentence for a person, and
 * a name with a space in it and a capital is fixed by reading either.
 */
export const packageNameProblem = (name: string): string | undefined =>
  RULES.find((rule) => rule.broken(name))?.because(name);
