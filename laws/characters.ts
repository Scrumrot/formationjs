import type { CharacterClass } from "@formationjs/core";
import { CHARACTER_CLASSES } from "@formationjs/core";

import type { Gen } from "./kit.js";
import { between, derive, listOf, oneOf } from "./kit.js";
import type { JsonSchema } from "./schemas.js";

/**
 * Text with characters in it that nobody can see, and schemas that carry
 * such text in every place a schema has for words.
 *
 * Every character here is written as its number. One written as itself would
 * be a line of this file that does not say what it holds, which is the fault
 * these fixtures are for.
 */

export const character = (point: number): string =>
  // Half of a surrogate pair is no code point to `String.fromCodePoint`'s
  // taste on some engines and is one unit to all of them.
  point >= 0xd800 && point <= 0xdfff ? String.fromCharCode(point) : String.fromCodePoint(point);

/**
 * The format characters that are drawn, which a file may hold as themselves
 * (Unicode's `Prepended_Concatenation_Mark`). Written out here a second time,
 * apart from core's list, so that the law does not take the generator's word
 * for which they are.
 */
const DRAWN: readonly number[] = [
  0x600, 0x601, 0x602, 0x603, 0x604, 0x605, 0x6dd, 0x70f, 0x890, 0x891, 0x8e2, 0x110bd, 0x110cd,
];

const SPACE = 0x20;
const BRAILLE_BLANK = 0x2800;
const OBJECT_REPLACEMENT = 0xfffc;

/**
 * Every code point nobody can see, asked of Unicode's general categories and
 * of nothing the generator says, each category spelled out: controls (Cc),
 * format characters (Cf) but the ones that are drawn, private use (Co),
 * halves of surrogate pairs (Cs), every separator (Zs, Zl, Zp) but the
 * space, everything ignorable by default, the noncharacters, and the two
 * symbols that are blank.
 *
 * Not what is not assigned (Cn). That is whatever the running Node's tables
 * do not know yet, so a law that held the generator to it would hold two
 * versions of Node to two different answers.
 *
 * Derived, and not a list of the characters a design named. A list is what
 * this was, and the generator's classes were held against it, so a class
 * that was too narrow agreed with a list that was too short: a blank braille
 * cell, a private-use character and half a surrogate pair were in neither
 * and went into generated files raw. What the engine's tables say is not
 * something the generator can be narrow about.
 */
const CATEGORIES =
  "\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\p{Zs}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}\\p{Noncharacter_Code_Point}";

const UNSEEN = RegExp(`^[${CATEGORIES}]$`, "u");

const EVERY_UNSEEN: readonly number[] = Array.from(
  { length: 0x110000 },
  (_, point) => point,
).filter(
  (point) =>
    point !== SPACE &&
    !DRAWN.includes(point) &&
    (UNSEEN.test(character(point)) || point === BRAILLE_BLANK || point === OBJECT_REPLACEMENT),
);

const ANYWHERE = RegExp(
  `[${CATEGORIES}\\u{${BRAILLE_BLANK.toString(16)}}\\u{${OBJECT_REPLACEMENT.toString(16)}}]`,
  "gu",
);

/**
 * Each character of a text that nobody can see, by this file's reckoning
 * and not the generator's: where it is, counted in characters from 1, and
 * which it is.
 *
 * What a law looks through generated files with. It once asked the
 * generator's own `unseenIn`, so a hole in that answer was the same hole in
 * the law that was there to find it.
 */
export const unseenBy = (
  text: string,
  allowed: readonly string[] = [],
): readonly Readonly<{ codePoint: number; at: number }>[] =>
  [...text.matchAll(ANYWHERE)].flatMap((found) => {
    const point = found[0].codePointAt(0) ?? 0;

    return point === SPACE || DRAWN.includes(point) || allowed.includes(found[0])
      ? []
      : [{ codePoint: point, at: [...text.slice(0, found.index)].length + 1 }];
  });

/**
 * Which class each is of, by general category again, in the order the
 * narrower name wins in. A `Record` over the classes, so one added to the
 * generator without a rule here does not compile.
 */
const OF_CLASS: Readonly<Record<CharacterClass, (one: string) => boolean>> = {
  control: (one) => /^\p{Cc}$/u.test(one),
  bidi: (one) => /^\p{Bidi_Control}$/u.test(one),
  surrogate: (one) => /^\p{Cs}$/u.test(one),
  "private-use": (one) => /^\p{Co}$/u.test(one),
  noncharacter: (one) => /^\p{Noncharacter_Code_Point}$/u.test(one),
  "odd-space": (one) => /^\p{Z}$/u.test(one) || one === character(BRAILLE_BLANK),
  invisible: () => true,
};

const ORDER: readonly CharacterClass[] = [
  "control",
  "bidi",
  "surrogate",
  "private-use",
  "noncharacter",
  "odd-space",
  "invisible",
];

const classFor = (point: number): CharacterClass =>
  ORDER.find((name) => OF_CLASS[name](character(point))) ?? "invisible";

type ByClass = Readonly<Record<CharacterClass, readonly number[]>>;

/** A list for each class, each class named: one added to the generator has to be given its list here. */
const byClass = (of: (name: CharacterClass) => readonly number[]): ByClass => ({
  control: of("control"),
  bidi: of("bidi"),
  invisible: of("invisible"),
  "odd-space": of("odd-space"),
  "private-use": of("private-use"),
  noncharacter: of("noncharacter"),
  surrogate: of("surrogate"),
});

const CLASSED = EVERY_UNSEEN.map((point) => ({ point, name: classFor(point) }));

/** Every code point of each class: for the law that asks what a character is, of all of them. */
export const ALL_POINTS: ByClass = byClass((name) =>
  CLASSED.filter((entry) => entry.name === name).map((entry) => entry.point),
);

/**
 * The characters a schema is likeliest to arrive with, and the ones that
 * were once let through. Always among those a law tries, whatever else is
 * drawn: each must be in the class it is listed under, and a law says so.
 */
export const KNOWN: ByClass = {
  // C0, DEL and C1. Not the line feed or the tab, which any text may hold.
  control: [0x0, 0x7, 0x8, 0xb, 0xc, 0xd, 0x1b, 0x7f, 0x80, 0x85, 0x9f],
  bidi: [
    0x61c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
  ],
  invisible: [
    0xad, 0x34f, 0x180e, 0x200b, 0x200c, 0x200d, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0xfeff,
    // Variation selectors, the first and last of each run, and tag characters.
    0xfe00, 0xfe0f, 0xe0100, 0xe01ef, 0xe0001, 0xe007f,
    // A Hangul filler draws nothing and is a letter.
    0x115f, 0x3164, 0xffa0,
    // Format characters that are not ignorable by default, and the symbol
    // that stands for something that is not in the text.
    0xfff9, 0xfffa, 0xfffb, 0x13430, 0xfffc,
  ],
  "odd-space": [
    0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009,
    0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0x2800,
  ],
  "private-use": [0xe000, 0xf8ff, 0xf0000, 0x10fffd],
  // Which no Unicode will ever assign: the first and last of the run in the
  // Arabic block, and the last two of a plane.
  noncharacter: [0xfdd0, 0xfdef, 0xfffe, 0xffff, 0x1fffe, 0x10ffff],
  surrogate: [0xd800, 0xdbff, 0xdc00, 0xdfff],
};

/** As many of a class as a law writes into every place of a schema. */
const MOST_TRIED = 48;

/** A spread of a list: its first, its last, and evenly between. */
const spread = (points: readonly number[], most: number): readonly number[] =>
  points.length <= most
    ? points
    : Array.from(
        { length: most },
        (_, index) => points[Math.round((index * (points.length - 1)) / (most - 1))] ?? 0,
      );

/**
 * Characters of each class to try: the known ones, and a spread of every
 * other the engine's tables put in the class, so that a law is held against
 * characters nobody thought to list. A line feed and a tab are left out,
 * since any text may hold them.
 */
export const POINTS: ByClass = byClass((name) =>
  [...new Set([...KNOWN[name], ...spread(ALL_POINTS[name], MOST_TRIED)])].filter(
    (point) => point !== 0xa && point !== 0x9,
  ),
);

/**
 * The classes text that is kept may hold. All but one: half of a surrogate
 * pair is refused wherever text is kept, because nothing that is written
 * can hold it (see `unpaired` in core's `schema-text.ts`). Where a schema's
 * text is only quoted back in a reason it is shown by its number, and
 * nothing is refused for it.
 */
export const KEPT_CLASSES: readonly CharacterClass[] = CHARACTER_CLASSES.filter(
  (name) => name !== "surrogate",
);

/** Every character above that text may be kept with. */
export const EVERY_POINT: readonly number[] = KEPT_CLASSES.flatMap((name) => POINTS[name]);

/** And every one a name is refused for, which is those and the halves of pairs. */
export const EVERY_REFUSED: readonly number[] = CHARACTER_CLASSES.flatMap((name) => POINTS[name]);

/**
 * One of each class, and the one of it a schema is likeliest to arrive with:
 * enough to try a place with, where every one of them is too many.
 */
export const ONE_OF_EACH: Readonly<Record<CharacterClass, number>> = {
  control: 0x1b,
  bidi: 0x202e,
  invisible: 0x200b,
  "odd-space": 0xa0,
  "private-use": 0xe000,
  noncharacter: 0xfffe,
  surrogate: 0xd800,
};

/**
 * What else a schema's text may hold that a language reads as its own: the
 * end of a comment, a template's hole, a tag, each kind of quote, a
 * backslash, a brace, a run of `#` after a quote (which ends a Rust raw
 * string), and the three whitespace characters that are not a space.
 */
const SYNTAX = [
  "*/",
  "/*",
  "`${process.exit(1)}`",
  "</script>",
  '"q"',
  "'a'",
  "\\",
  "{b}",
  "<i>",
  "&amp;",
  '"#',
  "-- ",
  "\ttab",
  "\nline",
  "\r\nline",
] as const;

/** A piece of prose with one to three such characters in it, and now and then something a language would read. */
export const anyProse =
  (word: string): Gen<string> =>
  (seed, size) => {
    const marks = listOf(oneOf(EVERY_POINT as [number, ...number[]]), 3, 1)(derive(seed, 0), 8);
    const syntax = listOf(oneOf(SYNTAX), 2)(derive(seed, 1), between(0, 2)(derive(seed, 2), size));

    return [word, ...marks.map(character), ...syntax, "end"].join(" ");
  };

/** The places of a prose schema that hold words: each is given its text by name. */
export type Said = (place: string) => string;

const KINDS = ["name", "code", "status", "kind", "count", "done", "due", "at"] as const;

/**
 * The places whose text a generated form or page shows as a value, whole: a
 * scalar field's label and its description, an option's label, and what the
 * schema says of itself. A law that asks whether text arrived unchanged asks
 * it of these.
 */
export const SHOWN: readonly string[] = [
  "root",
  ...KINDS.map((name) => `${name}.title`),
  "name.description",
  "count.description",
  "status.open",
  "status.closed",
  "kind.a",
  "kind.b",
];

/** The one pattern a prose schema has, with a character of the caller's choosing in its class. */
export const patternWith = (held: string): string => `^[a-z${held}]+$`;

/**
 * The places whose text is a value: an option, a constant, a default, an
 * example, what a union's shapes are told apart by. Each is data, kept and
 * compared exactly, so a law that asks whether text arrived unchanged asks
 * it of these as well.
 */
export const VALUED: readonly string[] = [
  "mood.calm",
  "mood.loud",
  "shade.dark",
  "shade.light",
  "notes.default",
  "rank.high",
];

/** And those only a schema with a union has. */
export const VALUED_IN_UNION: readonly string[] = ["pay.card", "pay.bank"];

/**
 * The default of the one field that has a long one: a line break and a tab,
 * which any text may hold and every language spells its own way, and then
 * the value.
 */
const notesDefault = (valued: Said): string => `one\ntwo\tthree ${valued("notes.default")}`;

/** Every value of a prose schema, each whole as the schema holds it. */
export const valuesOf = (valued: Said): readonly string[] =>
  [...VALUED, ...VALUED_IN_UNION].map((place) =>
    place === "notes.default" ? notesDefault(valued) : valued(place),
  );

/**
 * A schema with a field of every kind the generator draws, and text in
 * every place a schema has for it: titles, descriptions, the labels of
 * options given both ways a schema can give them, a pattern, and (from
 * `valued`) the options, constants, defaults and examples themselves.
 *
 * Its names are plain, because those are refused when they are not (see the
 * refusals in `characters.test.ts`). This is what is left, which is
 * everything a generator may write and must not write raw.
 *
 * `union` is for the targets that draw a choice between shapes. The others
 * refuse the schema for having one, and a law about what is written has then
 * been held against nothing. With it come the fields nothing can be drawn
 * for, whose reason quotes the schema: a `type` nobody knows, a reference
 * to another document, and one to nothing.
 */
export const proseSchema = (
  said: Said,
  options: Readonly<{ union: boolean; pattern: string; valued?: Said }>,
): JsonSchema => {
  const described = (place: string): JsonSchema => ({
    title: said(`${place}.title`),
    description: said(`${place}.description`),
  });
  // Plain where the caller gives no values: the place's own name.
  const valued: Said = options.valued ?? ((place) => place);

  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Thing",
    description: said("root"),
    type: "object",
    required: ["name", "status"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 50, ...described("name") },
      code: { type: "string", pattern: patternWith(options.pattern), ...described("code") },
      status: {
        type: "string",
        enum: ["open", "closed"],
        "x-enumNames": [said("status.open"), said("status.closed")],
        ...described("status"),
      },
      kind: {
        oneOf: [
          { const: "a", title: said("kind.a") },
          { const: "b", title: said("kind.b") },
        ],
        ...described("kind"),
      },
      count: { type: "integer", minimum: 0, maximum: 100, ...described("count") },
      done: { type: "boolean", ...described("done") },
      due: { type: "string", format: "date", ...described("due") },
      at: { type: "string", format: "date-time", ...described("at") },
      // Filled by the server from its default, so the default is written
      // into the table: with a line break, which a file may hold as itself,
      // and a tab, which it may not.
      notes: {
        type: "string",
        readOnly: true,
        default: notesDefault(valued),
        examples: [valued("notes.example")],
        ...described("notes"),
      },
      // Values, in each way a schema states them: the options of an enum
      // and its default, constants with titles, and an enum of text and
      // numbers, which a table holds as a document and so defaults as JSON.
      mood: {
        type: "string",
        enum: [valued("mood.calm"), valued("mood.loud")],
        default: valued("mood.calm"),
        ...described("mood"),
      },
      shade: {
        oneOf: [
          { const: valued("shade.dark"), title: said("shade.dark") },
          { const: valued("shade.light"), title: said("shade.light") },
        ],
        ...described("shade"),
      },
      rank: {
        enum: [1, valued("rank.high")],
        readOnly: true,
        default: valued("rank.high"),
        ...described("rank"),
      },
      tags: { type: "array", items: { type: "string", ...described("tag") }, ...described("tags") },
      lines: {
        type: "array",
        items: {
          type: "object",
          ...described("line"),
          properties: { sku: { type: "string", ...described("sku") } },
        },
        ...described("lines"),
      },
      address: {
        type: "object",
        properties: { street: { type: "string", ...described("street") } },
        ...described("address"),
      },
      ...(options.union
        ? {
            pay: {
              ...described("pay"),
              oneOf: [
                {
                  type: "object",
                  ...described("card"),
                  required: ["type"],
                  properties: {
                    type: { const: valued("pay.card") },
                    number: { type: "string", ...described("number") },
                  },
                },
                {
                  type: "object",
                  ...described("bank"),
                  required: ["type"],
                  properties: {
                    type: { const: valued("pay.bank") },
                    iban: { type: "string", ...described("iban") },
                  },
                },
              ],
            },
            // No type: a field the generator keeps and cannot draw, whose
            // words go into the note it leaves in place of a control.
            blob: described("blob"),
            // And three whose reason for not being drawn quotes the schema.
            odd: { type: said("odd.type"), ...described("odd") },
            far: { $ref: `${said("far.ref")}.json` },
            gone: { $ref: `#/$defs/${said("gone.ref")}` },
          }
        : {}),
    },
  };
};

/** A number for a place's name, so that each place of one schema draws its own characters. */
const partOf = (place: string): number =>
  [...place].reduce((sum, letter) => (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973, 7);

/** What a place says in a schema made from a seed. */
export const saidBy =
  (seed: number, size: number): Said =>
  (place) =>
    anyProse(place)(derive(seed, partOf(place)), size);

/** What a place says in the schema that has every character of one class in every place. */
export const saidOf =
  (name: CharacterClass): Said =>
  (place) =>
    `${place} ${POINTS[name].map(character).join("")} end`;

/**
 * The same for a place that holds a value. All but U+0000, which no
 * database stores and which is refused in an option for that reason, by
 * another rule than these (`resource/option-unstorable`).
 */
export const valuedOf =
  (name: CharacterClass): Said =>
  (place) =>
    `${place} ${POINTS[name]
      .filter((point) => point !== 0)
      .map(character)
      .join("")} end`;

/** A value in a schema made from a seed: a few such characters, and what a language reads as its own. */
export const valuedBy =
  (seed: number, size: number): Said =>
  (place) =>
    anyProse(place)(derive(seed, partOf(`value ${place}`)), size)
      .split(character(0))
      .join("");

/**
 * Code points that are not assigned in some Unicode a supported Node
 * carries, and are no noncharacter and nothing ignorable: one that no
 * Unicode has assigned yet, and the riyal sign, which Unicode 17 added. Not
 * among what cannot be seen, so that every Node reads them alike.
 */
export const UNASSIGNED: readonly number[] = [0x378, 0x20c1];

// ---- Words with no ASCII letter in them ------------------------------------------

/**
 * Four words in each of six scripts, none with an ASCII letter. A value made
 * of ASCII words has ASCII identifiers made from it whatever stands between
 * the words, which is why every value above let a raw character in a Rust
 * variant's name go by: it took an option in Persian to find it.
 */
const WORDS: Readonly<Record<string, readonly (readonly number[])[]>> = {
  persian: [
    [0x645, 0x6cc],
    [0x62e, 0x648, 0x627, 0x647, 0x645],
    [0x62f, 0x648, 0x633, 0x62a],
    [0x62e, 0x627, 0x646, 0x647],
  ],
  devanagari: [[0x930, 0x915, 0x94d], [0x924], [0x928, 0x92e], [0x918, 0x930]],
  hangul: [[0xb300], [0xae30], [0xd55c, 0xad6d], [0xc11c, 0xc6b8]],
  cyrillic: [
    [0x430, 0x431],
    [0x432, 0x433],
    [0x434, 0x435],
    [0x436, 0x437],
  ],
  han: [[0x8fbb], [0x5cf6], [0x5c71, 0x7530], [0x592a, 0x90ce]],
  mongolian: [[0x182d, 0x1820], [0x1837], [0x1820, 0x182f], [0x1828, 0x1822]],
};

const SCRIPTS = Object.keys(WORDS);

/**
 * The characters that Unicode lets an identifier hold or begin with
 * (`XID_Continue`, `XID_Start`) and that nobody can see: the ones a
 * generator that asked only Unicode wrote into a name. Tried in every
 * script, where the rest are tried in one each.
 */
const IN_IDENTIFIERS: readonly number[] = [
  0x200c, 0x200d, 0x34f, 0x180b, 0x180c, 0x180d, 0x180f, 0xfe00, 0xfe0f, 0xe0100, 0xe01ef, 0x115f,
  0x1160, 0x3164, 0xffa0,
];

/** One field of a wordless schema: the options it has, and whether each names a variant by its letters. */
export type Wordless = Readonly<{ name: string; options: readonly string[]; named: boolean }>;

const wordOf = (script: string, at: number): string =>
  (WORDS[script]?.[at] ?? []).map(character).join("");

/**
 * Fields whose options are words with no ASCII letter and one character
 * nobody can see: inside a word, before one and after one, in one list; and
 * the character alone beside a plain word, in another.
 *
 * The three of the first list are three different words once the character
 * is out, so each names a variant by its letters. The character alone names
 * none, and that list is held as text.
 */
export const wordless = (points: readonly number[]): readonly Wordless[] =>
  [
    ...points.map((point, index) => ({ point, script: SCRIPTS[index % SCRIPTS.length] ?? "" })),
    ...IN_IDENTIFIERS.flatMap((point) => SCRIPTS.map((script) => ({ point, script }))),
  ].flatMap(({ point, script }, index) => [
    {
      name: `w${index}`,
      options: [
        `${wordOf(script, 0)}${character(point)}${wordOf(script, 1)}`,
        `${character(point)}${wordOf(script, 2)}`,
        `${wordOf(script, 3)}${character(point)}`,
      ],
      named: true,
    },
    { name: `a${index}`, options: [character(point), wordOf(script, 0)], named: false },
  ]);

/** The schema with those fields. */
export const wordlessSchema = (fields: readonly Wordless[]): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Thing",
  type: "object",
  properties: Object.fromEntries(
    fields.map(({ name, options }) => [name, { type: "string", enum: options }]),
  ),
});
