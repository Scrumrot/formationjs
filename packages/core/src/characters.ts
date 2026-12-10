/**
 * What a character is, decided in one place.
 *
 * A schema is somebody else's text, and more and more often text a tool
 * wrote. Such text can hold characters nobody can see: a zero-width space in
 * the middle of a property's name, a mark that makes the rest of a line read
 * backwards, a space that is not the space bar's. None of them is an
 * injection, and escaping a quote does nothing about them. What they break is
 * the reading: a reviewer is shown one name and the compiler, the database
 * and the wire are given another.
 *
 * So every place that reads a schema and every place that writes a file asks
 * here what a character is, and nothing decides it a second time. Two things
 * follow from the answer, and they are different on purpose:
 *
 * - text that is a name is refused when it holds one (`unseenIn`, and
 *   `schema-text.ts` for where that is asked): a name is typed by people;
 * - every other text (a label, a description, an option, a default) is data.
 *   It is kept as it is, and written as an escape of the language it lands
 *   in (`tsString`, `jsonEscaped`, `unseenEscaped`), because a bidi mark and
 *   a joiner have honest uses in real languages and in emoji.
 *
 * The one predicate serves both. What a name may not hold is exactly what no
 * writer leaves in a file as itself, so there is no character that is let
 * into a schema and then written raw.
 *
 * Almost no table of Unicode is kept here and no library is asked. The
 * classes are the engine's own (the property escapes of a regular
 * expression), so they are whatever the Unicode tables of the running Node
 * say. That is the price of holding no table, and what it costs has to be
 * known exactly, because two people who generate from one schema with two
 * versions of Node should get the same bytes, and where they cannot, one of
 * them should be told why.
 *
 * So a code point that is not assigned is NOT among what cannot be seen. It
 * once was, and a character a later Unicode added (the riyal sign, U+20C1,
 * in Unicode 17) was then escaped in a value by a Node that did not know it
 * and written as itself by one that did: each developer's run rewrote the
 * other's files. An unassigned code point is drawn as the box a font has for
 * a missing glyph, which hides nothing. What is asked for instead is fixed
 * for good by Unicode's own stability policies: the noncharacters, private
 * use, the surrogates, and everything ignorable by default, which includes
 * the ranges reserved for ignorable characters not yet assigned.
 *
 * What depends on the Unicode the running Node carries, all of it. This
 * once said "a new format character or a new space, and only that", which
 * was false: it counted what this file asks of the engine and forgot what
 * the writers ask of it. Measured by listing every property asked anywhere
 * in this repository, code point by code point, under Node 22.14.0 (Unicode
 * 16.0) and under Node 22.23.5 and 26.13.1 (both Unicode 17.0; the Unicode
 * changes inside the Node 22 line):
 *
 *     assigned (not `Cn`)            +4,803
 *     letters (`L`)                  +4,644
 *     marks (`M`)                    +42
 *     numbers (`N`)                  +13
 *     `XID_Start`                    +4,647
 *     `XID_Continue`                 +4,699
 *     `Cc`, `Cf`, `Co`, `Cs`, `Z`, `Default_Ignorable_Code_Point`,
 *     `Noncharacter_Code_Point`, `Bidi_Control`      unchanged
 *     `Extended_Pictographic`        -689
 *     capitals given to letters Unicode 16 already had   2 (U+A7D3, U+A7D5)
 *     letters moved from `Ll` to `Lo`                    1 (U+0295)
 *
 * A letter is what a name is made of. A column's name is split where a
 * lower-case letter meets a capital (`emit-table.ts` in db-postgres), and a
 * Rust identifier is a run of `XID_Continue` (`rust.ts` in api-axum). So a
 * project generated again under a different Node can differ in these cases,
 * and in no others:
 *
 * 1. A name with a code point the older Node does not know. The older Node
 *    refuses it, saying that its Unicode has no such character and a newer
 *    one may (`hiddenCharacters` in `schema-text.ts`), and the newer writes
 *    it. One writes and one refuses; they do not both write, differently,
 *    which is what happened when such a name was let through: U+323B0 in a
 *    property's name made the column `ab_cd` under one and kept the letter
 *    under the other.
 * 2. A value with such a code point. Both Nodes write the same string. A
 *    Rust service holds the field as an enum where the option's letters are
 *    ones this Node knows and as `String` checked against the list where
 *    they are not, as it did before any of this.
 * 3. A value with a code point a later Unicode makes a format character
 *    outside the ranges reserved for ignorable ones, or a space. The Node
 *    that knows it writes an escape and says the schema holds one; the
 *    older Node writes the character itself. The same string, in other
 *    bytes. None was added between 16 and 17; it is rare and it is not
 *    never, since the Egyptian format controls were added in 2019 and 2022.
 * 4. A letter Unicode already had and then changed, which between 16 and 17
 *    is the three above. A property name with a capital straight after
 *    U+0295 is one word in a column's name under the newer Node and two
 *    under the older; a Rust type or variant named for a word that begins
 *    with U+A7D3 or U+A7D5 has the capital under the newer. Nothing here
 *    can know which letters a later Unicode will change, so this is not
 *    refused and is said instead.
 * 5. Which pairs of values are warned of as drawn alike, where one is a
 *    symbol with a variation selector after it (`SHAPED`, below): a
 *    warning, and nothing that is written.
 *
 * The one table that is kept is `PREPENDED`, and why is said there.
 *
 * This file is ASCII, and has to stay so: a character it is about, written
 * here as itself, would be one more that nobody can see. They are made from
 * their numbers (`String.fromCodePoint`) wherever one is needed.
 */

/**
 * The kinds of character that cannot be told from nothing, or from a plain
 * space, by reading. What a message calls each is in `CLASS_NAMES`.
 */
export type CharacterClass =
  "control" | "bidi" | "invisible" | "odd-space" | "private-use" | "noncharacter" | "surrogate";

/** Every class, for whoever has to try each of them. */
export const CHARACTER_CLASSES: readonly CharacterClass[] = [
  "control",
  "bidi",
  "invisible",
  "odd-space",
  "private-use",
  "noncharacter",
  "surrogate",
];

const hex = (codePoint: number): string => codePoint.toString(16).toUpperCase();

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH_U = ["\\", "u"].join("");

/**
 * A code point as JavaScript and TypeScript write one in a string or a
 * template, and as a regular expression with the `u` flag reads one:
 * `\u{202E}`.
 */
const braced = (codePoint: number): string => `${BACKSLASH_U}{${hex(codePoint)}}`;

const SPACE = " ";

/** The line feed: the one such character every text file is made of. */
export const LINE_FEED = "\n";

/** What prose may hold beside what can be seen: a line break and a tab. */
export const PROSE_ALLOWS: readonly string[] = [LINE_FEED, "\t"];

/**
 * The blanks a keyboard types beside the space: a tab and both halves of a
 * line break. A value that holds these and nothing else unseen is plain
 * text, however it is spaced: see `alikeValues` in `schema-text.ts`.
 */
export const TYPED_BLANKS: readonly string[] = [LINE_FEED, "\t", "\r"];

/**
 * The format characters that are drawn: Unicode's
 * `Prepended_Concatenation_Mark`. The Arabic number sign and its like
 * (U+0600 to U+0605), the end of ayah (U+06DD), the Syriac abbreviation mark
 * (U+070F), the Arabic pound and piastre marks (U+0890, U+0891), the
 * disputed end of ayah (U+08E2) and the two Kaithi number signs (U+110BD,
 * U+110CD). Each has the general category of a format character and is ink
 * on the page, so it is not among what cannot be seen.
 *
 * Written out, and the only list of code points here that decides anything:
 * a regular expression in JavaScript does not know this property by name.
 * It does not go stale in silence. A test (`characters.test.ts`) asks the
 * running Node for every format character that is neither ignorable nor a
 * direction mark and fails when one is not accounted for, so a Unicode that
 * adds one of these stops the suite until somebody has looked at it.
 */
export const PREPENDED: readonly number[] = [
  0x600, 0x601, 0x602, 0x603, 0x604, 0x605, 0x6dd, 0x70f, 0x890, 0x891, 0x8e2, 0x110bd, 0x110cd,
];

/** The braille pattern with no dot raised: a symbol to Unicode, and a blank to the eye. */
const BRAILLE_BLANK = 0x2800;

/** The object replacement character: a symbol to Unicode that stands for something not in the text, and draws as nothing or as a box. */
const OBJECT_REPLACEMENT = 0xfffc;

/**
 * What cannot be seen, as one pattern: the whole question, asked of a
 * character or of a text.
 *
 * - controls (Cc), format characters (Cf), private use (Co) and halves of
 *   surrogate pairs (Cs);
 * - the noncharacters, sixty-six code points Unicode has promised never to
 *   make a character of, and so not "unassigned" in the way that changes;
 * - every separator (Z) but the space;
 * - everything Unicode says is ignorable by default, whatever its category:
 *   a Hangul filler is a letter, a variation selector is a mark, and a code
 *   point reserved for an ignorable character is not assigned at all;
 * - the two symbols above, which are in none of those and are blank;
 * - and not the format characters that are drawn (`PREPENDED`), nor whatever
 *   the place a text is in is said to hold all the same (`allowed`).
 *
 * By general category and not by a list of the characters known to be
 * trouble. A list is what this was first, and it let through a blank braille
 * cell, a private-use character and half a surrogate pair, each written raw
 * into generated source: a list is only ever as long as what its writer had
 * heard of.
 *
 * Not the general category C whole, which this was second: that holds
 * every code point not yet assigned, and what is not assigned depends on
 * which Unicode the running Node carries. See the top of this file.
 */
const unseenSource = (allowed: readonly string[]): string => {
  const kept = [SPACE, ...allowed].map((character) => character.codePointAt(0) ?? 0);

  return `(?![${[...kept, ...PREPENDED].map(braced).join("")}])[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\p{Z}\\p{Default_Ignorable_Code_Point}\\p{Noncharacter_Code_Point}${braced(BRAILLE_BLANK)}${braced(OBJECT_REPLACEMENT)}]`;
};

/**
 * The pattern twice: once to ask whether a text holds any, once to find
 * every one. Two objects because a pattern that finds every match remembers
 * where it stopped, and asking it a yes-or-no question twice in a row gives
 * two answers.
 */
type Patterns = Readonly<{ any: RegExp; every: RegExp }>;

const patternsBut = (allowed: readonly string[]): Patterns => ({
  any: RegExp(unseenSource(allowed), "u"),
  every: RegExp(unseenSource(allowed), "gu"),
});

// Compiled once each. These four are every set a caller in this repository
// asks with, and they are asked for every literal of every generated file
// and of every option of a schema.
const COMPILED: readonly (readonly [readonly string[], Patterns])[] = [
  [[], patternsBut([])],
  [[LINE_FEED], patternsBut([LINE_FEED])],
  [PROSE_ALLOWS, patternsBut(PROSE_ALLOWS)],
  [TYPED_BLANKS, patternsBut(TYPED_BLANKS)],
];

const patternsFor = (allowed: readonly string[]): Patterns =>
  COMPILED.find(
    ([set]) => set.length === allowed.length && set.every((entry) => allowed.includes(entry)),
  )?.[1] ?? patternsBut(allowed);

const STRICT = patternsFor([]);

/**
 * Which class a character that cannot be seen is of, in the order they are
 * asked in. The order matters: a direction mark is also a format character,
 * and a control is also what its category says. Each is named for the
 * narrower thing it is.
 *
 * - `control`: general category Cc, which is C0 (U+0000 to U+001F), DEL
 *   (U+007F) and C1 (U+0080 to U+009F). A line feed and a tab are in it; who
 *   may hold one is the caller's to say (`allowed` in `unseenIn`).
 * - `bidi`: Unicode's `Bidi_Control`, which is exactly U+061C, U+200E,
 *   U+200F, U+202A to U+202E and U+2066 to U+2069.
 * - `surrogate`: general category Cs, a half of a surrogate pair standing
 *   alone. Not a character at all: no text in UTF-8 can hold one, and it is
 *   only ever reached as an escape in JSON.
 * - `private-use`: general category Co. It means what a font says it means
 *   and nothing anywhere else.
 * - `noncharacter`: Unicode's `Noncharacter_Code_Point`, which is U+FDD0
 *   to U+FDEF and the last two code points of every plane. Set aside for
 *   good, and the same in every version.
 * - `odd-space`: general category Z but the space itself (U+00A0, U+1680,
 *   U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000), and the blank
 *   braille cell. Each draws as a space or as a line break and is neither to
 *   anything that compares text.
 * - `invisible`: whatever is left, which is every other format character
 *   and everything ignorable by default. The soft hyphen (U+00AD), the
 *   grapheme joiner (U+034F), the Mongolian vowel separator (U+180E), the
 *   zero-width space and the two joiners (U+200B to U+200D), the word joiner
 *   and the invisible operators (U+2060 to U+2064), the byte-order mark
 *   (U+FEFF), the variation selectors, the tag characters, the Hangul
 *   fillers, the interlinear annotation marks (U+FFF9 to U+FFFB), the
 *   controls of Egyptian hieroglyphs, the code points reserved for
 *   ignorable characters to come, and the object replacement character.
 */
const CLASSED: readonly (readonly [CharacterClass, RegExp])[] = [
  ["control", /^\p{Cc}$/u],
  ["bidi", /^\p{Bidi_Control}$/u],
  ["surrogate", /^\p{Cs}$/u],
  ["private-use", /^\p{Co}$/u],
  ["noncharacter", /^\p{Noncharacter_Code_Point}$/u],
  ["odd-space", RegExp(`^[\\p{Z}${braced(BRAILLE_BLANK)}]$`, "u")],
];

/** The class of one character (a whole code point), or `undefined` for one that can be seen. */
export const classOf = (character: string): CharacterClass | undefined =>
  STRICT.any.test(character)
    ? (CLASSED.find(([, pattern]) => pattern.test(character))?.[0] ?? "invisible")
    : undefined;

/** One character of a text that cannot be seen. */
export type Unseen = Readonly<{
  /** Which character of the text it is, counted from 1 and by code point: what an editor's cursor counts. */
  at: number;
  codePoint: number;
  class: CharacterClass;
}>;

/**
 * Every character of a text that cannot be seen, in order.
 *
 * `allowed` is what the place the text is in may hold all the same: nothing
 * for a name, a line feed and a tab for prose and for a default that is
 * prose.
 */
export const unseenIn = (text: string, allowed: readonly string[] = []): readonly Unseen[] =>
  // Asked of the whole text first: nearly every text there is holds none,
  // and is not taken apart to find that out.
  patternsFor(allowed).any.test(text)
    ? [...text].flatMap((character, index) => {
        const found = allowed.includes(character) ? undefined : classOf(character);

        return found === undefined
          ? []
          : [{ at: index + 1, codePoint: character.codePointAt(0) ?? 0, class: found }];
      })
    : [];

/** Whether a text holds a character that cannot be seen. See `unseenIn`. */
export const holdsUnseen = (text: string, allowed: readonly string[] = []): boolean =>
  patternsFor(allowed).any.test(text);

/** A text with every character that cannot be seen taken out. */
export const withoutUnseen = (text: string): string => text.replace(STRICT.every, "");

/** The four Hangul fillers: letters to Unicode, ignorable by default, and drawn as a blank the width of a syllable. */
const HANGUL_FILLERS: readonly number[] = [0x115f, 0x1160, 0x3164, 0xffa0];

/**
 * Everything that is drawn as a blank: what Unicode calls white space (the
 * space, a tab, every line break, the controls that separate, every
 * separator), the blank braille cell, the Hangul fillers and the object
 * replacement character. One or more of them together.
 */
const BLANKS = RegExp(
  `[\\p{White_Space}\\p{Z}${[BRAILLE_BLANK, OBJECT_REPLACEMENT, ...HANGUL_FILLERS].map(braced).join("")}]+`,
  "gu",
);

const between = (from: number, to: number): readonly string[] =>
  Array.from({ length: to - from + 1 }, (_, at) => String.fromCodePoint(from + at));

/**
 * What is no ink itself and changes the ink beside it, in the writing that
 * uses it:
 *
 * - the two join controls (U+200C, U+200D), which decide how Persian, Arabic
 *   and every Indic script shape the letters either side, and hold an emoji
 *   sequence together;
 * - a variation selector (U+FE00 to U+FE0F, U+E0100 to U+E01EF, and the four
 *   of Mongolian), which picks the glyph of the character before it: a heart
 *   as text or as an emoji, one form of a kanji or another;
 * - the Mongolian vowel separator (U+180E), which is in the middle of those
 *   four and reshapes the letters either side as they do;
 * - a tag character (U+E0020 to U+E007F), which is what tells the flag of
 *   England from Scotland's and from Wales's.
 *
 * By number and not by Unicode's properties of those names: the ranges are
 * closed for good, and written out they are the same under every Node.
 */
const SHAPERS: readonly string[] = [
  ...between(0x200c, 0x200d),
  ...between(0x180b, 0x180f),
  ...between(0xfe00, 0xfe0f),
  ...between(0xe0100, 0xe01ef),
  ...between(0xe0020, 0xe007f),
];

const BUT_SHAPERS = patternsBut(SHAPERS);

/**
 * Whether a text is in writing where the shapers above do something: it has
 * a letter that is not Latin, or a pictograph (an emoji, a regional
 * indicator, the black flag every flag made of tags starts from, the keycap
 * mark that makes an emoji of a digit).
 *
 * In anything else they do nothing at all. A Latin word with a non-joiner
 * after it, a digit with an emoji selector and no keycap, `admin` followed
 * by tag letters that spell another word: each is drawn exactly as the text
 * without them, and is what a value made to pass for another looks like.
 *
 * `Extended_Pictographic` is the engine's table, and Unicode 17 took 689
 * symbols out of it that 16 had (a black star, the chess pieces). So one of
 * those with a selector after it and no letter beside it is read here as
 * shaped by a Node that carries Unicode 16 and as plain by one that carries
 * 17. Only a warning turns on this, and nothing that is written.
 */
const SHAPED = RegExp(
  `[\\p{Extended_Pictographic}\\p{Regional_Indicator}${braced(0x1f3f4)}${braced(0x20e3)}]|(?!\\p{Script=Latin})\\p{L}`,
  "u",
);

/**
 * A text as a reader sees it, for asking whether two different texts would
 * be taken for one: every run of blanks is one space, what leaves no mark is
 * gone, and nothing stands at either end.
 *
 * Blanks first, because several of them are controls or ignorable (a tab, a
 * Hangul filler) and would otherwise be taken for nothing. Then everything
 * that cannot be seen goes, but for the shapers where the text is in writing
 * that they shape (`SHAPED`): a Persian word with and without its non-joiner
 * are two words, a heart with and without a variation selector two pictures,
 * and `admin` with either after it is `admin`.
 *
 * A text that is all blank, or all marks nobody can see, comes out empty.
 *
 * Linear in the text, and not a normal form of any kind: `normalize` is the
 * caller's to apply, and to bound, to what this returns.
 */
export const asDrawn = (text: string): string =>
  text
    .replace(BLANKS, SPACE)
    .replace((SHAPED.test(text) ? BUT_SHAPERS : STRICT).every, "")
    .replace(/ {2,}/g, SPACE)
    .trim();

/** A code point the way Unicode writes one: `U+200B`. */
export const codePointLabel = (codePoint: number): string => `U+${hex(codePoint).padStart(4, "0")}`;

/**
 * The plain names of the characters a person is most likely to be told
 * about. Written out by hand because JavaScript knows a character's class
 * and not its name, and a table of names is a dependency this does not take.
 * What is not here is named by its class (`CLASS_NAMES`), which is still
 * true, and its number says the rest. Nothing is decided by this table: a
 * character missing from it is refused or escaped all the same.
 */
const NAMES: Readonly<Record<number, string>> = {
  0x0: "null",
  0x8: "backspace",
  0x9: "tab",
  0xa: "line feed",
  0xb: "vertical tab",
  0xc: "form feed",
  0xd: "carriage return",
  0x1b: "escape",
  0x7f: "delete",
  0x85: "next line",
  0xa0: "no-break space",
  0xad: "soft hyphen",
  0x34f: "combining grapheme joiner",
  0x61c: "Arabic letter mark",
  0x115f: "Hangul filler",
  0x1160: "Hangul filler",
  0x1680: "ogham space mark",
  0x180e: "Mongolian vowel separator",
  0x2000: "en quad",
  0x2001: "em quad",
  0x2002: "en space",
  0x2003: "em space",
  0x2004: "three-per-em space",
  0x2005: "four-per-em space",
  0x2006: "six-per-em space",
  0x2007: "figure space",
  0x2008: "punctuation space",
  0x2009: "thin space",
  0x200a: "hair space",
  0x200b: "zero-width space",
  0x200c: "zero-width non-joiner",
  0x200d: "zero-width joiner",
  0x200e: "left-to-right mark",
  0x200f: "right-to-left mark",
  0x2028: "line separator",
  0x2029: "paragraph separator",
  0x202a: "left-to-right embedding",
  0x202b: "right-to-left embedding",
  0x202c: "pop directional formatting",
  0x202d: "left-to-right override",
  0x202e: "right-to-left override",
  0x202f: "narrow no-break space",
  0x205f: "medium mathematical space",
  0x2060: "word joiner",
  0x2061: "function application",
  0x2062: "invisible times",
  0x2063: "invisible separator",
  0x2064: "invisible plus",
  0x2066: "left-to-right isolate",
  0x2067: "right-to-left isolate",
  0x2068: "first strong isolate",
  0x2069: "pop directional isolate",
  0x2800: "braille pattern blank",
  0x3000: "ideographic space",
  0x3164: "Hangul filler",
  0xfeff: "zero-width no-break space, the byte-order mark",
  0xffa0: "halfwidth Hangul filler",
  0xfff9: "interlinear annotation anchor",
  0xfffa: "interlinear annotation separator",
  0xfffb: "interlinear annotation terminator",
  0xfffc: "object replacement character",
};

/** Characters named as a range: each is one of many that do one thing. */
const RANGE_NAMES: readonly Readonly<{ from: number; to: number; name: string }>[] = [
  { from: 0xfe00, to: 0xfe0f, name: "variation selector" },
  { from: 0xe0100, to: 0xe01ef, name: "variation selector" },
  { from: 0xe0000, to: 0xe007f, name: "tag character" },
];

/**
 * What a character is called when it has no name of its own here. A `Record`
 * over the classes, so a class added without words for it does not compile.
 */
const CLASS_NAMES: Readonly<Record<CharacterClass, string>> = {
  control: "control character",
  bidi: "mark that changes the direction text is read in",
  invisible: "invisible character",
  "odd-space": "space that is not the plain one",
  "private-use": "private-use character, which means only what one font says it does",
  noncharacter: "noncharacter, which Unicode has set aside never to be a character",
  surrogate: "half of a surrogate pair, which is not a character",
};

/** What a character of a class is called, for a count of them: "invisible character". */
export const className = (found: CharacterClass): string => CLASS_NAMES[found];

/** A character's plain name: "zero-width space", "right-to-left override". */
export const characterName = (codePoint: number, found: CharacterClass): string =>
  NAMES[codePoint] ??
  RANGE_NAMES.find((range) => codePoint >= range.from && codePoint <= range.to)?.name ??
  CLASS_NAMES[found];

const labelled = (character: string): string =>
  `<${codePointLabel(character.codePointAt(0) ?? 0)}>`;

/**
 * A text with every character that cannot be seen written as its number in
 * angle brackets: `na<U+200B>me`.
 *
 * For a message a person reads, and for a comment in generated source, which
 * has no escapes of its own. Not for a literal: this is not the text any
 * more, only a way to look at it.
 */
export const visibly = (text: string, allowed: readonly string[] = []): string =>
  text.replace(patternsFor(allowed).every, labelled);

/** As many characters of a text as a message shows. */
const MOST_SHOWN = 60;

const COMBINING = /^\p{M}$/u;

const SHORT_AND_PLAIN = /^[\x20-\x7e]*$/;

/**
 * A text as a message quotes it: what cannot be seen written as its number
 * (`visibly`), on one line, and no longer than a message can carry.
 *
 * Cut before it is written out and never after: a name of ten thousand
 * zero-width spaces is eighty thousand characters once each is legible, and a
 * cut made in that could end in the middle of `<U+200B>`. So whole
 * characters are counted in, each written out, until the next would pass the
 * bound, and three dots say there was more. What is written out may be twice
 * as long as the number of characters asked for and no longer: a character
 * that cannot be seen is eight when it is shown.
 *
 * A combining mark at the very start is written as its number too. It is
 * ink, but ink that is drawn on whatever stands before it, and what stands
 * before it in a message is the quotation mark.
 */
export const legible = (text: string, most: number = MOST_SHOWN): string => {
  // Nearly every name there is: short, plain, and shown as it stands. Asked
  // first because a message's words are put together for every name of a
  // schema, the sound ones too, and there may be thousands.
  if (text.length <= most && SHORT_AND_PLAIN.test(text)) return text;

  // Twice as many UTF-16 units as characters wanted always holds that many
  // characters, if the text has them, and the text is not walked past there.
  const characters = [...text.slice(0, most * 2)].slice(0, most);
  const written = characters.map((character, at) =>
    (at === 0 && COMBINING.test(character)) || classOf(character) !== undefined
      ? labelled(character)
      : character,
  );
  const lengths = written.reduce<readonly number[]>(
    (sums, piece) => sums.concat((sums[sums.length - 1] ?? 0) + piece.length),
    [],
  );
  const fitting = lengths.filter((sum) => sum <= most * 2).length;
  const whole = fitting === written.length && characters.join("").length === text.length;

  return `${written.slice(0, fitting).join("")}${whole ? "" : "..."}`;
};

/**
 * A text with every character that cannot be seen written by `escape`, and
 * the rest as it was. What each language's literal is built on: the caller
 * says how its language spells a code point, and this says which ones to
 * spell.
 */
export const unseenEscaped = (
  text: string,
  escape: (codePoint: number) => string,
  allowed: readonly string[] = [],
): string =>
  text.replace(patternsFor(allowed).every, (character) => escape(character.codePointAt(0) ?? 0));

/**
 * A code point as JSON writes one: four hexadecimal digits per UTF-16 unit,
 * so a character past the basic plane is the two escapes of its pair. In
 * lower case, which is how `JSON.stringify` writes the escapes it writes
 * itself.
 */
const fourDigits = (codePoint: number): string =>
  String.fromCodePoint(codePoint)
    .split("")
    .map((unit) => `${BACKSLASH_U}${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");

/**
 * Text as a TypeScript string literal, double-quoted.
 *
 * `JSON.stringify` and then one thing more. JSON already escapes a quote, a
 * backslash, the C0 controls and half a surrogate pair, and what it writes
 * is a JavaScript literal too. It leaves everything else as it found it,
 * which is right for JSON and wrong for source somebody reviews: a
 * right-to-left override inside a literal makes the line read as other code
 * than it is ("Trojan Source"), and a zero-width space makes two different
 * strings one to the eye. So those are written as code point escapes, and
 * the literal still evaluates to exactly the text it was given.
 *
 * Applied to the stringified text and not before it: every character this
 * replaces is one `JSON.stringify` passes through untouched, so none of them
 * is half of an escape, and a backslash before one is the second of a pair.
 *
 * For a text with none of these characters this is `JSON.stringify` to the
 * byte, so nothing that was generated before is generated differently.
 */
export const tsString = (text: string): string => unseenEscaped(JSON.stringify(text), braced);

/**
 * The text of a template literal's fixed part: a backslash, a backtick and
 * `${` escaped, and what cannot be seen written as code point escapes. A
 * template may hold a real line break, and keeps it.
 */
export const tsTemplateText = (text: string): string =>
  unseenEscaped(text.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${"), braced, [
    LINE_FEED,
  ]);

/**
 * JSON text with every character that cannot be seen written as JSON's own
 * escape. Given what `JSON.stringify` returned, indented or not.
 *
 * Sound over the whole text at once, and for one reason: outside a string,
 * JSON that `JSON.stringify` wrote holds only spaces and line feeds, and
 * inside one it has already escaped every line feed. So any such character
 * left is inside a string, where an escape is the same value, and the line
 * feeds left are the layout, which is kept.
 */
export const jsonEscaped = (json: string): string => unseenEscaped(json, fourDigits, [LINE_FEED]);

const JSON_HOLDS = patternsFor([LINE_FEED]).any;

/**
 * A value as JSON text, with what cannot be seen in it escaped: for every
 * JSON file an emitter writes, and for a JSON value written into TypeScript
 * source as a literal, where JSON's own escapes mean what they mean in JSON.
 */
export const jsonText = (value: unknown, indent?: number): string => {
  // `String`, for the one value `JSON.stringify` has no text for and answers
  // `undefined` to, whatever its type says. A caller that put that answer in
  // a template wrote the word, and still does.
  const json = String(JSON.stringify(value, undefined, indent));

  // Asked first, and the text handed back untouched when the answer is no,
  // which it is for nearly every document. Taking ten megabytes apart
  // character by character to find nothing in it took seconds; one pass of
  // one pattern does not.
  return JSON_HOLDS.test(json) ? jsonEscaped(json) : json;
};

/**
 * Text for a place in generated source that has no escapes: a comment.
 *
 * Each character that cannot be seen is written as its number in angle
 * brackets, and a line break of any kind becomes a space, since a comment on
 * one line ends at the first of them. Written and not dropped: a comment is
 * where a description is shown to whoever reviews the code, and a mark that
 * was in it is something they should be shown too. The value itself is never
 * taken from a comment, so nothing is lost by its being a way to look at the
 * text and not the text.
 */
export const commentText = (text: string): string =>
  visibly(text.replace(/\r\n|[\r\n]/g, " ").replace(/\t/g, " "));

/**
 * The same for a comment that may run over several lines (`/* ... *\/`): its
 * line breaks are kept, each as the line feed a text file is made of, so
 * that a description written as paragraphs is still read as them. A carriage
 * return is a line break written another way and a tab is a space; neither
 * says more than that in prose, and neither is left in a file as itself.
 *
 * What ends such a comment early (`*\/`) is the caller's to see to: that is
 * about the comment's own syntax, which differs by language, and not about
 * what a character is.
 */
export const blockCommentText = (text: string): string =>
  visibly(text.replace(/\r\n|\r/g, LINE_FEED).replace(/\t/g, " "), [LINE_FEED]);

// ---- A file's bytes as text ---------------------------------------------------

const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

/**
 * A text without the byte-order mark some editors begin a file with.
 *
 * Notepad has written it on Windows for years, and Windows PowerShell 5.1
 * writes it for `Out-File -Encoding utf8`. No parser of JSON takes it, and
 * it says nothing about the document. One is taken, from the very start, and no more: a second is
 * a character in the text like any other (`markedTwice`).
 */
export const withoutByteOrderMark = (text: string): string =>
  text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;

/** What a file's bytes are: its text, or why they are not text this reads. */
export type FileText =
  | Readonly<{ kind: "text"; text: string }>
  /** `why` finishes the sentence "<the file> cannot be read:". */
  | Readonly<{ kind: "unreadable"; why: string }>;

const MARKED_TWICE =
  "it begins with two byte-order marks (U+FEFF). One is what an editor writes at the start of a file and is taken as that. The second is a character nobody can see, in front of the document. Take it out.";

/**
 * Why a text whose one byte-order mark has been taken still cannot be read,
 * or `undefined` when it can: it begins with a second. For whoever is handed
 * a text and not bytes, so that the answer is the same words either way.
 */
export const markedTwice = (text: string): string | undefined =>
  text.startsWith(BYTE_ORDER_MARK) ? MARKED_TWICE : undefined;

const startsWith = (bytes: Uint8Array, start: readonly number[]): boolean =>
  start.every((byte, at) => bytes[at] === byte);

/**
 * A file's bytes as its text, read as UTF-8 and as nothing else.
 *
 * Strictly: bytes that are not UTF-8 are a refusal and not a guess. Read
 * leniently, each of them becomes U+FFFD, the document parses or does not
 * for a reason nobody is told, and where it parses a name has quietly become
 * another name. The one encoding that turns up in practice is UTF-16, which
 * Windows PowerShell 5.1 writes for `>` and for `Out-File`, and its
 * byte-order mark says so in the first two bytes, so that case is named.
 *
 * UTF-32 is asked first, because its mark in the order Windows writes it
 * (FF FE 00 00) begins with UTF-16's (FF FE): asked second, such a file was
 * told it was UTF-16 and how to save one from PowerShell, which is not what
 * wrote it.
 *
 * A file in either with no mark at all cannot be known for what it is. Where
 * it is plain ASCII it is even valid UTF-8, every other byte a null, and a
 * parser said "unexpected character" of a file that shows none. No schema,
 * config or module has a null among its first four bytes, and both
 * encodings put one there for any text that starts with an ASCII character,
 * so that is said, as a likelihood.
 *
 * One byte-order mark of UTF-8 is taken (see `withoutByteOrderMark`), and a
 * second is refused in words: left in, it reaches a JSON parser as a syntax
 * error at character 1, a YAML parser as part of the first key, and a
 * TypeScript compiler as nothing at all, three answers to one mistake.
 */
export const fileText = (bytes: Uint8Array): FileText => {
  const utf32 = startsWith(bytes, [0xff, 0xfe, 0, 0]) || startsWith(bytes, [0, 0, 0xfe, 0xff]);

  if (utf32) {
    return {
      kind: "unreadable",
      why: "it is UTF-32 and not UTF-8: it begins with the byte-order mark of that encoding. Save it as UTF-8.",
    };
  }

  const utf16 = startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff]);

  if (utf16) {
    return {
      kind: "unreadable",
      why: 'it is UTF-16 and not UTF-8: it begins with the byte-order mark of that encoding. Windows PowerShell 5.1 writes a file this way with ">" and with Out-File. Save it as UTF-8 (in PowerShell: Out-File -Encoding utf8).',
    };
  }

  try {
    // `fatal` is what makes this strict. The decoder takes one byte-order
    // mark itself.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const twice = markedTwice(text);

    if ([...bytes.subarray(0, 4)].includes(0)) {
      return {
        kind: "unreadable",
        why: "it has a null byte among its first four, which no text in UTF-8 that this reads begins with: it is probably UTF-16 or UTF-32 saved without a byte-order mark. Save it as UTF-8.",
      };
    }

    return twice === undefined ? { kind: "text", text } : { kind: "unreadable", why: twice };
  } catch {
    return {
      kind: "unreadable",
      why: "it is not UTF-8: it holds bytes that are no character in that encoding. Save it as UTF-8.",
    };
  }
};
