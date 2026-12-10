import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import type { CharacterClass } from "./characters.js";
import {
  LINE_FEED,
  PROSE_ALLOWS,
  asDrawn,
  blockCommentText,
  characterName,
  classOf,
  codePointLabel,
  commentText,
  holdsUnseen,
  PREPENDED,
  fileText,
  jsonEscaped,
  jsonText,
  legible,
  markedTwice,
  tsString,
  tsTemplateText,
  unseenEscaped,
  unseenIn,
  visibly,
  withoutByteOrderMark,
} from "./characters.js";

// Every character here is made from its number. A test about characters
// nobody can see that held them as themselves could not be reviewed, and
// would be the first thing its own subject broke.
const at = (point: number): string => String.fromCodePoint(point);

const BACKSLASH = "\\";

type Range = readonly [from: number, to: number];

const pointsOf = (ranges: readonly Range[]): readonly number[] =>
  ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => from + index));

/**
 * What each class holds, by number: the lists the rule was decided with, and
 * under them what was found to be missing from those lists.
 *
 * Held as "at least these". The classes are asked of the engine's own
 * tables, so a later Unicode may put more in one, and that is the point of
 * asking: a character that starts being invisible is refused from that day.
 * Only code points whose class no later Unicode can change are listed for
 * the class of what is not assigned: the noncharacters, which never will be.
 */
const HELD: Readonly<Record<CharacterClass, readonly Range[]>> = {
  control: [
    [0x0, 0x1f],
    [0x7f, 0x7f],
    [0x80, 0x9f],
  ],
  bidi: [
    [0x61c, 0x61c],
    [0x200e, 0x200f],
    [0x202a, 0x202e],
    [0x2066, 0x2069],
  ],
  invisible: [
    [0xad, 0xad],
    [0x34f, 0x34f],
    [0x180e, 0x180e],
    [0x200b, 0x200d],
    [0x2060, 0x2064],
    [0xfeff, 0xfeff],
    [0xfe00, 0xfe0f],
    [0xe0100, 0xe01ef],
    [0xe0001, 0xe0001],
    [0xe0020, 0xe007f],
    // Added to what was listed: ignorable by default, whatever else it is.
    [0x115f, 0x1160],
    [0x17b4, 0x17b5],
    [0x180b, 0x180d],
    [0x180f, 0x180f],
    [0x206a, 0x206f],
    [0x3164, 0x3164],
    [0xffa0, 0xffa0],
    [0x1bca0, 0x1bca3],
    [0x1d173, 0x1d17a],
    // Format characters that are not ignorable by default and draw nothing
    // all the same, and the symbol that stands for what is not there.
    [0xfff9, 0xfffb],
    [0x13430, 0x1343f],
    [0xfffc, 0xfffc],
  ],
  "odd-space": [
    [0xa0, 0xa0],
    [0x1680, 0x1680],
    [0x2000, 0x200a],
    [0x2028, 0x2029],
    [0x202f, 0x202f],
    [0x205f, 0x205f],
    [0x3000, 0x3000],
    // A symbol to Unicode, and a blank to the eye.
    [0x2800, 0x2800],
  ],
  "private-use": [
    [0xe000, 0xf8ff],
    [0xf0000, 0xf00ff],
    [0x10fff0, 0x10fffd],
  ],
  noncharacter: [
    [0xfdd0, 0xfdef],
    [0xfffe, 0xffff],
    [0x1fffe, 0x1ffff],
    [0x10fffe, 0x10ffff],
  ],
  surrogate: [
    [0xd800, 0xd800],
    [0xdbff, 0xdc00],
    [0xdfff, 0xdfff],
  ],
};

/** Every code point there is, halves of pairs among them, each as the one-character text it is. */
const EVERY: readonly string[] = Array.from({ length: 0x110000 }, (_, point) => at(point));

const CLASSES = Object.keys(HELD) as readonly CharacterClass[];

/** One of each, for where a rule is about the class and not the character. */
const SAMPLES: readonly number[] = [
  0x0, 0x9, 0xd, 0x1b, 0x7f, 0x85, 0x61c, 0x200e, 0x202e, 0x2066, 0xad, 0x200b, 0x200d, 0xfeff,
  0xfe0f, 0xe0001, 0xe0100, 0x3164, 0xa0, 0x2003, 0x2028, 0x2029, 0x202f, 0x3000,
];

/** What a language reads as its own, beside them. */
const AWKWARD: readonly string[] = [
  "",
  "plain",
  'he said "hi"',
  "it's",
  "`${process.exit(1)}`",
  "*/ </script> {{name}}",
  `${BACKSLASH}u0041 ${BACKSLASH}n ${BACKSLASH}`,
  "one\ntwo\r\nthree\tfour",
  `caf${at(0xe9)} ${at(0x540d)}${at(0x524d)} ${at(0x1f600)}`,
  // Half of a pair, which is text JavaScript holds and no file can.
  `half ${String.fromCharCode(0xd83d)} pair`,
  SAMPLES.map((point) => `a${at(point)}`).join(""),
];

describe("which characters are not seen", () => {
  it.each(CLASSES)("puts every listed character of the class %s in it", (name) => {
    expect(
      pointsOf(HELD[name])
        .filter((point) => classOf(at(point)) !== name)
        .map(codePointLabel),
    ).toEqual([]);
  });

  // The rule itself, asked of every code point and stated by general
  // category: a list of the characters known to be trouble is what this was
  // first, and it let through whatever its writer had not heard of.
  //
  // The categories are spelled out one by one, and "not assigned" (Cn) is
  // not among them: see the next test.
  it("is every control, format, private-use and surrogate character, every separator but the space, every noncharacter, and what is ignorable or blank beside them, but for the drawn format characters", () => {
    const drawn = PREPENDED.map(at);
    const wanted = (one: string): boolean =>
      one !== " " &&
      !drawn.includes(one) &&
      (/^[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\p{Noncharacter_Code_Point}]$/u.test(
        one,
      ) ||
        one === at(0x2800) ||
        one === at(0xfffc));

    expect(
      EVERY.filter((one) => (classOf(one) !== undefined) !== wanted(one)).map(
        (one) => one.codePointAt(0) ?? 0,
      ),
    ).toEqual([]);
  });

  it("is no code point for not being assigned, so that two versions of Node read one schema alike", () => {
    // What is not assigned is whatever the running Node's Unicode tables do
    // not know yet, and a later Node knows more. Were such a code point not
    // seen, a character added since (the riyal sign, U+20C1, in Unicode 17)
    // would be escaped by one developer's Node and written as itself by
    // another's, each rewriting the other's files.
    //
    // All that is left of "not assigned" among what is not seen is fixed for
    // good by Unicode's stability policies: the sixty-six noncharacters, and
    // the code points set aside for ignorable characters to come.
    const unassignedAndUnseen = EVERY.filter(
      (one) => /^\p{Cn}$/u.test(one) && classOf(one) !== undefined,
    );

    expect(
      unassignedAndUnseen.filter(
        (one) => !/^[\p{Noncharacter_Code_Point}\p{Default_Ignorable_Code_Point}]$/u.test(one),
      ),
    ).toEqual([]);
    expect(EVERY.filter((one) => /^\p{Noncharacter_Code_Point}$/u.test(one))).toHaveLength(66);
    // Unassigned in Unicode 16, in the middle of two blocks, and a sign
    // newer than some Nodes: each is written as it stands.
    expect([0x378, 0x20c1, 0x2fe0, 0x1ffff - 2].map((point) => classOf(at(point)))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(holdsUnseen(`a${at(0x378)}${at(0x20c1)}b`)).toBe(false);
  });

  it.each([
    ["control", /^\p{Cc}$/u],
    ["surrogate", /^\p{Cs}$/u],
    ["private-use", /^\p{Co}$/u],
    ["noncharacter", /^\p{Noncharacter_Code_Point}$/u],
  ] as const)("names every character of the one kind %s", (name, category) => {
    expect(EVERY.filter((one) => category.test(one) && classOf(one) !== name)).toEqual([]);
    expect(EVERY.filter((one) => classOf(one) === name && !category.test(one))).toEqual([]);
  });

  it("accounts for every format character the running Node knows that is not ignorable", () => {
    // What makes the one list of code points that decides anything safe to
    // keep. A format character is either ignorable by default, a direction
    // mark, drawn (`PREPENDED`), or one of the few others known to draw
    // nothing. One that is none of those is new to this file: look at what
    // it is, and put it where it belongs.
    const others = [0xfff9, 0xfffa, 0xfffb, ...pointsOf([[0x13430, 0x1343f]])];

    expect(
      EVERY.filter(
        (one) =>
          /^\p{Cf}$/u.test(one) &&
          !/^[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}]$/u.test(one),
      )
        .map((one) => one.codePointAt(0) ?? 0)
        .filter((point) => !PREPENDED.includes(point) && !others.includes(point))
        .map(codePointLabel),
    ).toEqual([]);
    // And each of the drawn ones is a format character, so the list holds
    // nothing that is there by mistake.
    expect(PREPENDED.filter((point) => !/^\p{Cf}$/u.test(at(point)))).toEqual([]);
    expect(PREPENDED.filter((point) => classOf(at(point)) !== undefined)).toEqual([]);
  });

  it("finds nothing in what anybody can see, nor in the space itself", () => {
    const seen = [
      ..."abcXYZ019 _-.,;:!?'\"`$%&()[]{}<>/|\\~^@#*+=",
      at(0xe9),
      at(0xdf),
      at(0x540d),
      at(0x44f),
      at(0x3c9),
      at(0x5d0),
      at(0x627),
      at(0x1f600),
      // A mark that combines is seen: it changes the letter it sits on.
      at(0x301),
      at(0x2013),
      // The replacement character is drawn, as a mark of something lost.
      at(0xfffd),
      // A number sign that is a format character to Unicode, and ink.
      at(0x600),
    ];

    expect(seen.filter((one) => classOf(one) !== undefined)).toEqual([]);
  });

  it("says where each is, counting characters as an editor's cursor does", () => {
    // The face is one character and two units of a string; what follows it
    // is the fourth character, and the sixth unit.
    const text = `a${at(0x1f600)}b${at(0x200b)}c${at(0xe0001)}\n`;

    expect(unseenIn(text)).toEqual([
      { at: 4, codePoint: 0x200b, class: "invisible" },
      { at: 6, codePoint: 0xe0001, class: "invisible" },
      { at: 7, codePoint: 0xa, class: "control" },
    ]);
    expect(unseenIn(text, [LINE_FEED]).map((found) => found.at)).toEqual([4, 6]);
    expect(unseenIn("plain text, as typed")).toEqual([]);
  });

  it("lets prose have its line breaks and tabs, and nothing else of the kind", () => {
    expect(PROSE_ALLOWS).toEqual(["\n", "\t"]);
    expect(holdsUnseen("one\n\ttwo", PROSE_ALLOWS)).toBe(false);
    expect(holdsUnseen("one\r\ntwo", PROSE_ALLOWS)).toBe(true);
    expect(holdsUnseen("one\ntwo")).toBe(true);
    expect(holdsUnseen("one two")).toBe(false);
  });
});

describe("what a character is called", () => {
  it("is its number as Unicode writes one, and its name", () => {
    expect(codePointLabel(0x9)).toBe("U+0009");
    expect(codePointLabel(0x200b)).toBe("U+200B");
    expect(codePointLabel(0xe0001)).toBe("U+E0001");
    expect(characterName(0x200b, "invisible")).toBe("zero-width space");
    expect(characterName(0x202e, "bidi")).toBe("right-to-left override");
    expect(characterName(0xa0, "odd-space")).toBe("no-break space");
    expect(characterName(0x0, "control")).toBe("null");
    expect(characterName(0xfeff, "invisible")).toBe(
      "zero-width no-break space, the byte-order mark",
    );
  });

  it("is the name of its range, or of its class, where it has none of its own", () => {
    expect(characterName(0xfe0f, "invisible")).toBe("variation selector");
    expect(characterName(0xe0101, "invisible")).toBe("variation selector");
    expect(characterName(0xe0041, "invisible")).toBe("tag character");
    expect(characterName(0x1, "control")).toBe("control character");
    expect(characterName(0x206a, "invisible")).toBe("invisible character");
    expect(characterName(0xe000, "private-use")).toBe(
      "private-use character, which means only what one font says it does",
    );
    expect(characterName(0xfdd0, "noncharacter")).toBe(
      "noncharacter, which Unicode has set aside never to be a character",
    );
    expect(characterName(0xd800, "surrogate")).toBe(
      "half of a surrogate pair, which is not a character",
    );
    expect(characterName(0x2800, "odd-space")).toBe("braille pattern blank");
    expect(characterName(0xfffc, "invisible")).toBe("object replacement character");
  });

  it("has a name that can itself be read, for every character listed", () => {
    expect(
      CLASSES.flatMap((name) =>
        pointsOf(HELD[name])
          .map((point) => characterName(point, name))
          .filter((said) => said.length === 0 || /[^ -~]/.test(said)),
      ),
    ).toEqual([]);
  });
});

describe("a text as a reader sees it", () => {
  const drawn = (...points: readonly (number | string)[]): string =>
    asDrawn(points.map((point) => (typeof point === "string" ? point : at(point))).join(""));

  it("reads every blank as one space, and none at either end", () => {
    // A no-break space, a blank braille cell, an ideographic space, a tab,
    // a line break of each kind, a Hangul filler, the object replacement
    // character: each is a gap to whoever reads it.
    expect(
      [0xa0, 0x2800, 0x3000, 0x9, 0xa, 0xd, 0x85, 0x2028, 0x3164, 0x115f, 0xffa0, 0xfffc].map(
        (point) => drawn("a", point, "b"),
      ),
    ).toEqual(Array.from({ length: 12 }, () => "a b"));
    expect(drawn("admin", 0xa0)).toBe("admin");
    expect(drawn(" ", 0x2800, "admin", 0x3000, " ")).toBe("admin");
    expect(drawn("a", 0xa0, " ", 0x9, "b")).toBe("a b");
  });

  it("takes out everything that cannot be seen", () => {
    // A zero-width space, a soft hyphen, a word joiner, a direction mark
    // and an override, a control, the byte-order mark, a grapheme joiner,
    // a private-use character, a noncharacter, a language tag.
    expect(
      [0x200b, 0xad, 0x2060, 0x200e, 0x202e, 0x7, 0xfeff, 0x34f, 0xe000, 0xfdd0, 0xe0001].map(
        (point) => drawn("ad", point, "min"),
      ),
    ).toEqual(Array.from({ length: 11 }, () => "admin"));
  });

  /** A joiner, a non-joiner, selectors of each kind, the Mongolian vowel separator, a tag letter and the tag that ends a flag. */
  const SHAPERS = [0x200c, 0x200d, 0xfe0e, 0xfe0f, 0x180b, 0x180e, 0xe0100, 0xe0067, 0xe007f];

  it("takes out what shapes other writing where it shapes nothing: Latin letters, digits, signs", () => {
    expect(
      ["ad|min", "1|", "|true", "caf|", `caf${at(0xe9)}|`, "10 %|", "a-|b"].flatMap((word) =>
        SHAPERS.map((point) => asDrawn(word.replace("|", at(point)))).filter(
          (read) => read !== word.replace("|", ""),
        ),
      ),
    ).toEqual([]);
  });

  it("keeps what shapes the writing beside it: a letter that is not Latin, a pictograph, a keycap", () => {
    // A Persian letter, a Devanagari one, a kanji, a Mongolian letter, a
    // Hebrew one, a heart, a face, a regional indicator, the black flag and
    // the keycap mark.
    const shaped = [0x6cc, 0x915, 0x8fbb, 0x182d, 0x5e9, 0x2764, 0x1f468, 0x1f1eb, 0x1f3f4, 0x20e3];

    expect(
      shaped.flatMap((letter) =>
        SHAPERS.map((point) => [letter, point, drawn(letter, point, "b")]).filter(
          ([, point, read]) => read !== `${at(letter)}${at(point as number)}b`,
        ),
      ),
    ).toEqual([]);
    // And only those: what cannot be seen and shapes nothing goes from
    // such a text as from any.
    expect(shaped.map((letter) => drawn(letter, 0x200b, 0x200f, 0xad, "b"))).toEqual(
      shaped.map((letter) => `${at(letter)}b`),
    );
  });

  it("keeps a format character that is drawn", () => {
    expect([0x600, 0x6dd, 0x70f].map((point) => drawn("a", point, "b"))).toEqual(
      [0x600, 0x6dd, 0x70f].map((point) => `a${at(point)}b`),
    );
  });

  it("is empty for a text that is all blank", () => {
    expect(["", " ", "\t", "\n", "\r\n", at(0xa0), ` ${at(0x2800)}\t`].map(asDrawn)).toEqual(
      Array.from({ length: 7 }, () => ""),
    );
  });

  it("is the text itself for what anybody can see", () => {
    const plain = ["admin", "two words", `caf${at(0xe9)}`, `m${at(0xb2)}`, at(0x1f600)];

    expect(plain.map(asDrawn)).toEqual(plain);
  });
});

describe("text shown to a person", () => {
  it("shows each such character as its number, where it stands", () => {
    expect(visibly(`na${at(0x200b)}me`)).toBe("na<U+200B>me");
    expect(visibly(`user${at(0x202e)}nimda`)).toBe("user<U+202E>nimda");
    expect(visibly("one\ntwo", [LINE_FEED])).toBe("one\ntwo");
    expect(visibly("one\ntwo")).toBe("one<U+000A>two");
    expect(visibly("as typed")).toBe("as typed");
  });

  it("is one line in a line comment, and keeps its lines in a block comment", () => {
    const said = `one\r\ntwo\tthree${at(0x202e)}\rfour\nfive`;

    expect(commentText(said)).toBe("one two three<U+202E> four five");
    expect(blockCommentText(said)).toBe("one\ntwo three<U+202E>\nfour\nfive");
    expect(AWKWARD.flatMap((text) => unseenIn(commentText(text)))).toEqual([]);
    expect(AWKWARD.flatMap((text) => unseenIn(blockCommentText(text), [LINE_FEED]))).toEqual([]);
  });
});

describe("text quoted in a message", () => {
  const ZERO_WIDTH = at(0x200b);

  it("is the text itself where it is short and plain", () => {
    expect(legible("status")).toBe("status");
    expect(legible("")).toBe("");
    expect(legible(`caf${at(0xe9)}`)).toBe(`caf${at(0xe9)}`);
  });

  it("shows what cannot be seen as its number, on one line", () => {
    expect(legible(`na${ZERO_WIDTH}me`)).toBe("na<U+200B>me");
    expect(legible("one\ntwo\tthree\r")).toBe("one<U+000A>two<U+0009>three<U+000D>");
    expect(legible(`a${String.fromCharCode(0xd800)}b`)).toBe("a<U+D800>b");
  });

  it("shows a combining mark that starts the text as its number, and no other", () => {
    expect(legible(`${at(0x301)}a`)).toBe("<U+0301>a");
    expect(legible(`e${at(0x301)}`)).toBe(`e${at(0x301)}`);
  });

  it("is no longer than a message can carry, however long the text", () => {
    const longest = [
      ZERO_WIDTH.repeat(10_000),
      "x".repeat(10_000),
      at(0x1f600).repeat(10_000),
      `${"x".repeat(59)}${ZERO_WIDTH.repeat(500)}`,
    ].map((text) => legible(text));

    expect(longest.map((said) => said.length <= 123)).toEqual([true, true, true, true]);
    expect(longest.map((said) => said.endsWith("..."))).toEqual([true, true, true, true]);
  });

  it("is cut between characters and never inside the number of one", () => {
    // Every length of a text made of nothing else, so that the cut falls at
    // every place it can.
    const cut = Array.from({ length: 80 }, (_, length) =>
      legible(`${"x".repeat(length % 7)}${ZERO_WIDTH.repeat(length)}`),
    );

    expect(cut.filter((said) => !/^x*(<U\+200B>)*(\.\.\.)?$/.test(said))).toEqual([]);
    // A pair is never cut in half either.
    expect(holdsUnseen(legible(at(0x1f600).repeat(200)))).toBe(false);
  });

  it("says a text is whole by not ending it in dots", () => {
    expect(legible("x".repeat(60))).toBe("x".repeat(60));
    expect(legible("x".repeat(61))).toBe(`${"x".repeat(60)}...`);
  });

  it("is bounded by what the caller asks for: that many characters, and twice as many written out", () => {
    const asked = [1, 10, 60, 200];
    const longest = asked.map((most) => [
      legible("x".repeat(10_000), most),
      legible(ZERO_WIDTH.repeat(10_000), most),
    ]);

    expect(longest.map(([plain]) => plain)).toEqual(asked.map((most) => `${"x".repeat(most)}...`));
    expect(
      longest.map(([, hidden], index) => (hidden?.length ?? 0) <= (asked[index] ?? 0) * 2 + 3),
    ).toEqual(asked.map(() => true));
  });
});

describe("text written into TypeScript", () => {
  it("is a literal that holds none of them, and is the same string when it is run", () => {
    expect(AWKWARD.flatMap((text) => unseenIn(tsString(text)))).toEqual([]);
    expect(AWKWARD.map((text) => runInNewContext(tsString(text)) as unknown)).toEqual(AWKWARD);
  });

  it("is, one character at a time, the character it was", () => {
    const every = CLASSES.flatMap((name) => pointsOf(HELD[name]));
    const read = runInNewContext(`[${every.map((point) => tsString(at(point))).join(",")}]`) as
      readonly string[] | undefined;

    expect(read?.map((one) => one.codePointAt(0))).toEqual(every);
  });

  it("is exactly what it always was, for text with nothing in it to escape", () => {
    // What keeps a run over a schema nobody pasted into from changing a byte.
    const clean = AWKWARD.filter((text) => !holdsUnseen(text));

    expect(clean.length).toBeGreaterThan(5);
    expect(clean.map(tsString)).toEqual(clean.map((text) => JSON.stringify(text)));
  });

  it("spells an escape with its number in braces, in capitals", () => {
    expect(tsString(`a${at(0x202e)}b`)).toBe(`"a${BACKSLASH}u{202E}b"`);
    expect(tsString(`a${at(0xe0001)}b`)).toBe(`"a${BACKSLASH}u{E0001}b"`);
    expect(tsString(`a${at(0xa0)}b`)).toBe(`"a${BACKSLASH}u{A0}b"`);
  });

  it("is the same string inside a template, with its line breaks kept as lines", () => {
    const read = (text: string): unknown => runInNewContext(`\`${tsTemplateText(text)}\``);

    expect(AWKWARD.flatMap((text) => unseenIn(tsTemplateText(text), [LINE_FEED]))).toEqual([]);
    // A template reads a carriage return in its source as a line feed, so
    // one that is kept has to be written as an escape, and is.
    expect(AWKWARD.map(read)).toEqual(AWKWARD);
    expect(tsTemplateText("one\ntwo")).toBe("one\ntwo");
  });
});

describe("text written into JSON", () => {
  const values: readonly unknown[] = [
    ...AWKWARD,
    { [`k${at(0x200b)}`]: [`v${at(0x202e)}`, 1, null, true, { deep: `${at(0xe0001)}` }] },
    [],
    {},
    0,
    null,
  ];

  it("holds none of them, and is the same value to whatever parses it", () => {
    expect(values.flatMap((value) => unseenIn(jsonText(value)))).toEqual([]);
    expect(values.flatMap((value) => unseenIn(jsonText(value, 2), [LINE_FEED]))).toEqual([]);
    expect(values.map((value) => JSON.parse(jsonText(value)) as unknown)).toEqual(values);
    expect(values.map((value) => JSON.parse(jsonText(value, 2)) as unknown)).toEqual(values);
  });

  it("is exactly what JSON.stringify writes, for a value with nothing in it to escape", () => {
    const clean = [{ a: ["b", 1, { c: "d e" }], "f g": null }, "plain", 'q"uo\\te', [1, 2]];

    expect(clean.map((value) => jsonText(value, 2))).toEqual(
      clean.map((value) => JSON.stringify(value, undefined, 2)),
    );
    expect(clean.map((value) => jsonText(value))).toEqual(
      clean.map((value) => JSON.stringify(value)),
    );
  });

  it("spells an escape as JSON has it: four digits, and two of them past the first plane", () => {
    expect(jsonText(`a${at(0x202e)}b`)).toBe(`"a${BACKSLASH}u202eb"`);
    expect(jsonText(`a${at(0xa0)}b`)).toBe(`"a${BACKSLASH}u00a0b"`);
    expect(jsonText(`a${at(0xe0001)}b`)).toBe(`"a${BACKSLASH}udb40${BACKSLASH}udc01b"`);
    // JSON that somebody else wrote, as text, is escaped the same way.
    expect(jsonEscaped(`{"a": "b${at(0x200b)}"}`)).toBe(`{"a": "b${BACKSLASH}u200b"}`);
  });

  it("is the same text whether or not it found something to escape on the way", () => {
    // The quick way out for a document with nothing to escape, and the slow
    // one, have to be one function to whoever calls it.
    const rows = Array.from({ length: 2_000 }, (_, id) => ({ id, name: `row ${id}`, tags: [] }));
    const marked = [...rows, { id: -1, name: `last${at(0x200b)}`, tags: [at(0x2800)] }];

    expect(jsonText(rows, 2)).toBe(JSON.stringify(rows, undefined, 2));
    expect(JSON.parse(jsonText(marked, 2))).toEqual(marked);
    expect(unseenIn(jsonText(marked, 2), [LINE_FEED])).toEqual([]);
    expect(jsonText(marked, 2).split("\n").slice(0, -9)).toEqual(
      JSON.stringify(rows, undefined, 2).split("\n").slice(0, -2),
    );
  });

  it("answers for a value JSON has no text for as JSON.stringify would in a template", () => {
    expect(jsonText(undefined)).toBe(String(JSON.stringify(undefined)));
  });
});

describe("an escape of the caller's own", () => {
  it("is asked for each such character and for no other", () => {
    const asked = unseenEscaped(
      `a${at(0x9)}b${at(0x1f600)}c${at(0xe0001)}d e`,
      (point) => `[${point}]`,
    );

    expect(asked).toBe(`a[9]b${at(0x1f600)}c[917505]d e`);
    expect(unseenEscaped("a\tb\nc", (point) => `[${point}]`, ["\n"])).toBe("a[9]b\nc");
  });
});

describe("the mark a file may begin with", () => {
  const MARK = at(0xfeff);

  it("is taken off, once, and only from the start", () => {
    expect(withoutByteOrderMark(`${MARK}{}`)).toBe("{}");
    expect(withoutByteOrderMark(`${MARK}${MARK}{}`)).toBe(`${MARK}{}`);
    expect(withoutByteOrderMark(`{"a": "${MARK}"}`)).toBe(`{"a": "${MARK}"}`);
    expect(withoutByteOrderMark("")).toBe("");
    expect(withoutByteOrderMark("{}")).toBe("{}");
  });
});

describe("a file's bytes, read as text", () => {
  const bytes = (...values: readonly number[]): Uint8Array => Uint8Array.from(values);
  const utf8 = (text: string): readonly number[] => [...new TextEncoder().encode(text)];
  const MARK = [0xef, 0xbb, 0xbf];

  it("is its text, with the one mark an editor begins a file with taken off", () => {
    expect(fileText(bytes(...utf8('{"a": 1}')))).toEqual({ kind: "text", text: '{"a": 1}' });
    expect(fileText(bytes(...MARK, ...utf8("{}")))).toEqual({ kind: "text", text: "{}" });
    expect(fileText(bytes())).toEqual({ kind: "text", text: "" });
    expect(fileText(bytes(...utf8(`caf${at(0xe9)} ${at(0x1f600)}`)))).toEqual({
      kind: "text",
      text: `caf${at(0xe9)} ${at(0x1f600)}`,
    });
  });

  it("refuses a second mark in words, and says what it is", () => {
    const read = fileText(bytes(...MARK, ...MARK, ...utf8("{}")));

    expect(read.kind).toBe("unreadable");
    expect(read.kind === "unreadable" ? read.why : "").toMatch(
      /^it begins with two byte-order marks/,
    );
    expect(markedTwice(withoutByteOrderMark(`${at(0xfeff)}${at(0xfeff)}{}`))).toBe(
      read.kind === "unreadable" ? read.why : "",
    );
    expect(markedTwice("{}")).toBeUndefined();
  });

  it("names UTF-16 for what it is, in either byte order, and says how to save the file", () => {
    // What Windows PowerShell 5.1 writes for `"{}" > schema.json`.
    const little = fileText(bytes(0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00));
    const big = fileText(bytes(0xfe, 0xff, 0x00, 0x7b, 0x00, 0x7d));

    expect([little.kind, big.kind]).toEqual(["unreadable", "unreadable"]);
    expect(little.kind === "unreadable" ? little.why : "").toMatch(
      /^it is UTF-16 and not UTF-8: .*PowerShell 5\.1.*Save it as UTF-8/,
    );
    expect(big).toEqual(little);
  });

  it("names UTF-32 for what it is, and not for UTF-16, whose mark its own begins with", () => {
    const little = fileText(bytes(0xff, 0xfe, 0x00, 0x00, 0x7b, 0x00, 0x00, 0x00));
    const big = fileText(bytes(0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x7b));

    expect(little).toEqual({
      kind: "unreadable",
      why: "it is UTF-32 and not UTF-8: it begins with the byte-order mark of that encoding. Save it as UTF-8.",
    });
    expect(big).toEqual(little);
  });

  it("says what a file with a null among its first bytes probably is, where nothing marks it", () => {
    // "{}" in UTF-16 and in UTF-32, in each byte order, with no mark: every
    // one of them is valid UTF-8, so nothing else would have refused it.
    const unmarked = [
      bytes(0x7b, 0x00, 0x7d, 0x00),
      bytes(0x00, 0x7b, 0x00, 0x7d),
      bytes(0x7b, 0x00, 0x00, 0x00, 0x7d, 0x00, 0x00, 0x00),
      bytes(0x00, 0x00, 0x00, 0x7b, 0x00, 0x00, 0x00, 0x7d),
    ].map(fileText);

    expect(unmarked).toEqual(
      unmarked.map(() => ({
        kind: "unreadable",
        why: "it has a null byte among its first four, which no text in UTF-8 that this reads begins with: it is probably UTF-16 or UTF-32 saved without a byte-order mark. Save it as UTF-8.",
      })),
    );
    // Further in, a null is a character like any other, and is whatever
    // reads the text's to refuse.
    expect(fileText(bytes(...utf8('{"a": "'), 0x00, ...utf8('"}'))).kind).toBe("text");
  });

  it("refuses bytes that are not UTF-8 and does not guess at them", () => {
    // Latin-1's e with an acute accent, a lone continuation byte, and half
    // of a surrogate pair written as UTF-8, which is not UTF-8.
    const refused = [
      bytes(...utf8('{"caf'), 0xe9, ...utf8('": 1}')),
      bytes(0x80),
      bytes(0xed, 0xa0, 0x80),
    ].map(fileText);

    expect(refused.map((read) => read.kind)).toEqual(["unreadable", "unreadable", "unreadable"]);
    expect(refused.map((read) => (read.kind === "unreadable" ? read.why : ""))).toEqual(
      refused.map(
        () =>
          "it is not UTF-8: it holds bytes that are no character in that encoding. Save it as UTF-8.",
      ),
    );
  });
});
