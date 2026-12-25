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
  changed: (noun) =>
    `Someone else has changed that ${noun} since this was opened, so nothing was saved. Close this and open it again to see it as it is now.`,
  // A write that would move a record's state where its schema lists no move.
  // It names neither word: this is said by whatever page holds the form, and
  // the reply itself has the words for one that wants them.
  not_a_move: (noun) =>
    `That ${noun} cannot go from the state it is in to the one asked for, so nothing was saved.`,
  referenced: (noun) =>
    `That ${noun} is still in use: another record points at it, so it was not deleted. Delete what points at it, or point it somewhere else, and try again.`,
  too_large: () => "That is more than the server takes in one request.",
  unreachable: () => "The server could not be reached. Check your connection and try again.",
  unexpected: () => "The server answered with something this page does not know what to do with.",
};

/**
 * What is said differently of a write over a record that is already there.
 * `conflict` is one word for two things: to a create, that its key is taken,
 * and to anything that writes over a record, that the record was written to
 * while the write was on its way. Whoever is told the second has not picked
 * a key, and is not told about one.
 */
const OF_A_WRITE: Readonly<Record<string, (noun: string) => string>> = {
  conflict: (noun) =>
    `That ${noun} was changed while this was on its way, so nothing was done. Try again.`,
};

/** What a reply to a write over a record is said as: its own sentence where it has one. */
export const sayingForWrite = (kind: string, noun: string): string =>
  OF_A_WRITE[kind]?.(noun) ?? sayingFor(kind, noun);

/**
 * A record that is not what the page that asked showed: one sentence for the
 * two replies that say so. The routes tell a version that is behind
 * (`changed`) from a write that lost a race (`conflict`), and whoever pressed
 * a button is told the same of both. It names nobody: the change may be
 * their own, made in another window.
 */
const behind = (noun: string): string =>
  `That ${noun} was changed since this page read it, so it was not moved. This page has asked for it again.`;

/**
 * What is said differently of a move of a record's state, made by a button on
 * the page for one record. That page stays where it is and reads the record
 * again where a reply says it is behind, so its sentences say that, where the
 * form's say to close a dialog there is none of here. None names a word: a
 * word is the schema's text, and the page shows the record's own beside this.
 */
const OF_A_MOVE: Readonly<Record<string, (noun: string) => string>> = {
  forbidden: () => "You are not permitted to make this move.",
  not_a_move: (noun) =>
    `That ${noun} cannot make this move from the state it is in, so nothing was changed. This page has asked for it again.`,
  conflict: behind,
  changed: behind,
};

/** What a reply to a move is said as: its own sentence where it has one. */
export const sayingForMove = (kind: string, noun: string): string =>
  OF_A_MOVE[kind]?.(noun) ?? sayingFor(kind, noun);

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
