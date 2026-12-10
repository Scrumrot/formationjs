import { tsString } from "@formationjs/core";

/**
 * What a generated page says for each reply a client can give that is not the
 * one a call was made for.
 *
 * In a module of its own because more than one page says them: the list's
 * page and the page for one record are told of the same refusals, and whoever
 * is turned away should read the same sentence wherever it happens.
 */

/**
 * What is said for each kind of reply. A function of the noun because two of
 * them are about a particular record.
 *
 * None of these says how to sign in or names what somebody signs in with: a
 * page generated for a project that reads a certificate and one that sends a
 * bearer token are told the same thing, and whoever owns the app knows which
 * it is.
 */
const SAYINGS: Readonly<Record<string, (noun: string) => string>> = {
  unauthenticated: () =>
    "You are not signed in, or your sign-in has run out. Sign in and try again.",
  forbidden: () => "You are not permitted to do that.",
  invalid: () => "The server did not take what this page asked it for.",
  not_found: (noun) => `That ${noun} is not there any more. Someone else may have removed it.`,
  conflict: (noun) => `That ${noun} is already there: another one has its key.`,
  too_large: () => "That is more than the server takes in one request.",
  unreachable: () => "The server could not be reached. Check your connection and try again.",
  unexpected: () => "The server answered with something this page does not know what to do with.",
};

/** For a kind no saying was written for: still said, in the client's own word for it. */
export const sayingFor = (kind: string, noun: string): string =>
  SAYINGS[kind]?.(noun) ?? `The request ended with "${kind}".`;

/** The order the sayings are written out in: who you are, what you sent, what is there, the wire. */
const KNOWN = Object.keys(SAYINGS);

/** Each kind once, in the order they are written out in. */
export const inOrder = (kinds: readonly string[]): readonly string[] =>
  [...kinds.filter((kind, at) => kinds.indexOf(kind) === at)].sort(
    (one, other) =>
      (KNOWN.includes(one) ? KNOWN.indexOf(one) : KNOWN.length) -
        (KNOWN.includes(other) ? KNOWN.indexOf(other) : KNOWN.length) || one.localeCompare(other),
  );

/** Text as a string literal, with what cannot be seen in it escaped: see `tsString` in core. */
export const quoted = (text: string): string => tsString(text);
