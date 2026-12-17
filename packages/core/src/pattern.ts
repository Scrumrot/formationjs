/**
 * A schema's pattern as JavaScript has to be asked it: with the `u` flag
 * where the pattern only means what it says with it.
 *
 * JSON Schema's patterns are ECMA-262's, read by Unicode character. Written
 * with no flag, JavaScript reads some of them as something else and does not
 * complain: `\p{L}` is then the letter p and `{L}`, so `^\p{L}+$` refused
 * "Alice" and took "p{L}", in the validator, the example and the service in
 * Rust alike. The flag is not given to every pattern, because it is stricter
 * too: `\-` outside a set is an error with it, and documents are full of
 * those.
 */

/** With each escaped backslash taken out, so that `\\p{` (a backslash, then `p{`) is not `\p{`. */
const unescaped = (pattern: string): string => pattern.replace(/\\\\/g, "");

/** What a pattern without the flag reads as other characters altogether. */
const saysUnicode = (pattern: string): boolean => /\\[pP]\{|\\u\{/.test(unescaped(pattern));

/**
 * A character of two halves, which without the flag is two: in a set each
 * half is a member, and a count after one counts its second half.
 */
const hasAstral = (pattern: string): boolean => /[\u{10000}-\u{10FFFF}]/u.test(pattern);

/** A pattern in the pieces that matter here: an escape, a whole set, or one character (of two halves or not). */
const PIECES = /\\[\s\S]|\[(?:\\[\s\S]|[^\]\\])*\]|[\s\S]/gu;

/**
 * Whether a character of two halves stands where the halves are read apart
 * without the flag: in a set, or with a count after it. Anywhere else the
 * two halves in a row are found exactly where the character is, so the
 * pattern means the same with the flag and without.
 */
const halved = (pattern: string): boolean => {
  const pieces = pattern.match(PIECES) ?? [];

  return pieces.some((piece, at) =>
    piece.startsWith("[")
      ? hasAstral(piece)
      : /[\u{10000}-\u{10FFFF}]$/u.test(piece) && /^[*+?{]$/.test(pieces[at + 1] ?? ""),
  );
};

const compiled = (pattern: string, flags: "" | "u"): RegExp | undefined => {
  // The constructor says a pattern is not one by throwing, and a document's
  // pattern need not be one JavaScript takes: `(?i)^a` is Python's and Java's.
  try {
    return new RegExp(pattern, flags);
  } catch {
    return undefined;
  }
};

/**
 * The pattern as an expression, or nothing where JavaScript has none for it.
 * One that names characters by a property and is no pattern with the flag is
 * nothing, and not what it would be taken for without it.
 *
 * Nor is one with a character of two halves that the flag refuses, where
 * the halves would be read apart (`halved`). `^[😀😁]\-a$` is no pattern
 * with the flag, for its `\-`, and without it the set is four halves: it
 * refused "😀-a" and took half of it and "-a". Where the halves stay
 * together (`^😀\-a$`) the pattern without the flag is the pattern.
 */
export const patternRegExp = (pattern: string): RegExp | undefined =>
  saysUnicode(pattern)
    ? compiled(pattern, "u")
    : hasAstral(pattern)
      ? (compiled(pattern, "u") ?? (halved(pattern) ? undefined : compiled(pattern, "")))
      : compiled(pattern, "");

/** The flags generated code has to give the pattern: what `patternRegExp` gave it. */
export const patternFlags = (pattern: string): string => patternRegExp(pattern)?.flags ?? "";
