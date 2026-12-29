/**
 * One word-splitting rule for every identifier and label the generator derives
 * from a schema key. Labels, component names and hook names all start from the
 * same split, so `first_name` cannot become "First Name" in the UI and
 * `Firstname` in an identifier.
 */

export const capitalize = (word: string): string =>
  word.length === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1);

/**
 * camelCase, acronym (`APIKey` → `API | Key`) and separator boundaries.
 *
 * A word is ASCII letters and digits and nothing else, and that is relied
 * on: it is why no identifier made here (`pascalCase`, `camelCase`, and
 * every TypeScript name built from them) can hold a character nobody can
 * see, whatever text it was made from. An option spelled with a joiner or a
 * no-break space is split at it, or leaves no word at all. So TypeScript
 * needs no rule of its own for identifiers, where Rust does: its emitter
 * also names a variant by a word in another alphabet, and has to take such
 * characters out itself (`wordsOf` in api-axum's `rust.ts`). Widen what a
 * word is here, and that has to be done here too.
 */
export const splitWords = (name: string): readonly string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part.length > 0);

// Schema keys may start with a digit ("2fa"); identifiers may not. Prefixing
// here, once, beats remembering to do it at every emission site.
const identifierSafe = (name: string): string => (/^[0-9]/.test(name) ? `_${name}` : name);

export const pascalCase = (name: string): string =>
  identifierSafe(splitWords(name).map(capitalize).join(""));

export const camelCase = (name: string): string => {
  const pascal = splitWords(name).map(capitalize).join("");

  return identifierSafe(pascal.charAt(0).toLowerCase() + pascal.slice(1));
};

/** `firstName` / `first_name` / `APIKey` → "First Name" / "First Name" / "API Key". */
export const labelFromName = (name: string): string => splitWords(name).map(capitalize).join(" ");

/**
 * Words that end in s and are one thing, where no ending says so: `ss`, `us`
 * and `is` are told by the rule below, and these have to be named. Without
 * them a list called `series` had the button "Add sery", and a table called
 * `canvas` was read as holding a Canva. The list is short on purpose. A word
 * it lacks keeps a letter too few, which reads slightly off and breaks
 * nothing, and whoever minds gives the name outright.
 */
const ONE_THING: ReadonlySet<string> = new Set([
  "alias",
  "analytics",
  "atlas",
  "bias",
  "canvas",
  "chaos",
  "gas",
  "lens",
  "logistics",
  "means",
  "news",
  "series",
  "species",
]);

/** Words whose one is spelled with `ie`: a movie, where a category is spelled with `y`. */
const ENDS_IN_IE: ReadonlySet<string> = new Set(["calorie", "cookie", "movie", "selfie", "zombie"]);

/**
 * "es" is the plural's ending only after a hiss the word already ends in: a
 * box, a batch, an address, a status, a waltz. After any other letter the
 * "e" is the word's own (an expense, a case, a size), and taking it with the
 * "s" gave "Add expens". A single `s` or `z` before it is the word's own
 * last consonant with its own `e`, unless the word is one of `ONE_THING`.
 */
const HISS = /(x|ch|sh|ss|us|zz|tz)$/;

const oneOf = (word: string): string => {
  const lower = word.toLowerCase();

  if (
    lower.length <= 3 ||
    !lower.endsWith("s") ||
    /(ss|us|is)$/.test(lower) ||
    ONE_THING.has(lower)
  ) {
    return word;
  }

  const withoutS = lower.slice(0, -1);
  const withoutEs = lower.slice(0, -2);

  // A tie and a pie are four letters with their "s", and a category is longer.
  return lower.endsWith("ies") && lower.length > 4 && !ENDS_IN_IE.has(withoutS)
    ? `${word.slice(0, -3)}y`
    : lower.endsWith("es") && (HISS.test(withoutEs) || ONE_THING.has(withoutEs))
      ? word.slice(0, -2)
      : word.slice(0, -1);
};

/**
 * "Emergency Contacts" → "Emergency Contact", for the add-row button ("Add
 * emergency contact" reads as the action; the plural reads like a bulk import).
 *
 * Deliberately conservative: only the common English plurals reverse, and
 * anything unclassifiable passes through unchanged. A plural that survives is
 * lost polish; a mangled singular ("Statu") would be a bug in someone's UI.
 */
export const singularize = (label: string): string => {
  const words = label.split(" ");
  const last = words[words.length - 1] ?? "";

  return [...words.slice(0, -1), oneOf(last)].join(" ");
};

/**
 * A vowel letter said as "you" (User, Unit, URL, Euro). After "uni" the words
 * are named, because "un" before an "i" is as often the negative, said as a
 * vowel: an UnimprovedLot, an UnidentifiedVehicle.
 */
const SAID_AS_YOU =
  /^(uni(t|on|que|vers|form|code|f[iy]|corn|son|lateral|cycle|x)|us[aeu]|util|ur[il]|uuid|eu)/i;

/**
 * "One" and "once", said as "won". The case is read, which the other lists do
 * not do: a name is written in words that each start with a capital, and
 * "OnEvent" is "on" and "event".
 */
const SAID_AS_WON = /^([Oo]n(e|ce)(?![a-z])|ONE)/;

/** An "h" that is not said at all. */
const SILENT_H = /^(hour|honest|heir|honou?r)/i;

/**
 * "a" or "an", by the first letter of what follows it. Messages and generated
 * comments are read by people, and a name put after a fixed "a" was "A Order"
 * for every resource that begins with a vowel.
 *
 * By the letter, but for the three lists above. They are the beginnings that
 * names of resources, fields and kinds of value really have ("an User", "an
 * URL" and "an union" are what the letter alone wrote), and they are short on
 * purpose. They are not English: a name neither has goes by its letter and may
 * come out wrong, which costs a sentence its polish and nothing else.
 */
export const article = (name: string): "a" | "an" =>
  SILENT_H.test(name) ||
  (/^[aeiou]/i.test(name) && !SAID_AS_YOU.test(name) && !SAID_AS_WON.test(name))
    ? "an"
    : "a";

/** A name with its article, inside a sentence: "an Order". */
export const withArticle = (name: string): string => `${article(name)} ${name}`;

/** The same where the sentence starts with it: "An Order". */
export const startingWithArticle = (name: string): string => capitalize(withArticle(name));

/** Whether `name` can be written bare as an object key or a member access. */
export const isIdentifier = (name: string): boolean => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);
