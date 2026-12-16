import { describe, expect, it } from "vitest";

import { unseenIn } from "./characters.js";
import type { Diagnostic } from "./diagnostics.js";
import type { FieldNode, FieldShape, FormIR } from "./form-ir.js";
import {
  fewest,
  hiddenCharacters,
  isSoundName,
  lookAlikes,
  schemaTextDiagnostics,
} from "./schema-text.js";

// Every character here is made from its number, so that the file can be
// reviewed: see `characters.test.ts`.
const at = (...points: readonly number[]): string => String.fromCodePoint(...points);

const ZERO_WIDTH_SPACE = at(0x200b);
const NON_JOINER = at(0x200c);
const JOINER = at(0x200d);
const OVERRIDE = at(0x202e);
const NO_BREAK_SPACE = at(0xa0);
const E_ACUTE = at(0xe9);
const COMBINING_ACUTE = at(0x301);
const FULL_WIDTH_N = at(0xff4e);
const CYRILLIC_A = at(0x430);
const GREEK_OMICRON = at(0x3bf);
const HALF = String.fromCharCode(0xd800);

/** A Persian word that is spelled with a zero-width non-joiner inside it: "books". */
const PERSIAN = at(0x6a9, 0x62a, 0x627, 0x628, 0x200c, 0x647, 0x627);

const text: FieldShape = { kind: "string" };

const field = (
  path: readonly string[],
  shape: FieldShape = text,
  extra: Partial<FieldNode> = {},
): FieldNode => ({
  path,
  label: "Label",
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const options = (...values: readonly (string | number)[]): FieldShape => ({
  kind: "enum",
  options: values.map((value) => ({ value, label: "Option" })),
});

const form = (fields: readonly FieldNode[], extra: Partial<FormIR> = {}): FormIR => ({
  name: "Thing",
  fields,
  diagnostics: [],
  ...extra,
});

const said = (diagnostics: readonly Diagnostic[]): readonly string[] =>
  diagnostics.map((entry) => `${entry.severity} ${entry.code} ${(entry.path ?? []).join(".")}`);

const WAY_OUT =
  ' A name is typed by people and compared exactly, so nothing was written. Give the property a plain name, and put the text as it is written in its "title": a title is data, and is kept exactly.';
const PASTED_ONE =
  " Where the character was not meant: text like this has often been pasted, or marked by the tool that wrote it, and typing the name by hand leaves it out.";
const PASTED_MANY =
  " Where the characters were not meant: text like this has often been pasted, or marked by the tool that wrote it, and typing the name by hand leaves them out.";

describe("a character nobody can see, in a name", () => {
  it("is refused once for the name, saying which character, where, and the way out before the guess", () => {
    expect(schemaTextDiagnostics(form([field([`na${ZERO_WIDTH_SPACE}me`])]), "thing.json")).toEqual(
      [
        {
          severity: "error",
          code: "schema/hidden-character",
          message: `The property name "na<U+200B>me" holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 3.${WAY_OUT}${PASTED_ONE}`,
          path: [`na${ZERO_WIDTH_SPACE}me`],
          source: "thing.json",
        },
      ],
    );
  });

  it("is refused in a name that is honest too, and the message is an answer to that", () => {
    // The word is spelled with the character. The answer is not "retype it"
    // but that the name and the words are two things.
    const [refusal] = schemaTextDiagnostics(form([field([PERSIAN])]));

    expect(refusal?.message).toContain("U+200C (zero-width non-joiner) at character 5");
    expect(refusal?.message.indexOf('in its "title"')).toBeGreaterThan(0);
    expect(refusal?.message.indexOf('in its "title"')).toBeLessThan(
      refusal?.message.indexOf("has often been pasted") ?? 0,
    );
    // And the way out is one: the same word as a title stops nothing.
    expect(
      schemaTextDiagnostics(form([field(["books"], text, { label: PERSIAN })])).filter(
        (entry) => entry.severity === "error",
      ),
    ).toEqual([]);
  });

  it("names every such character of the one name in one message, and stops at six", () => {
    const two = schemaTextDiagnostics(
      form([
        field(["address"], {
          kind: "object",
          fields: [field(["address", `st${OVERRIDE}re${NO_BREAK_SPACE}et`])],
        }),
      ]),
    );
    const many = hiddenCharacters(ZERO_WIDTH_SPACE.repeat(9), {
      place: "The name",
      code: "schema/hidden-character",
    });

    expect(two.map((entry) => entry.message)).toEqual([
      `The property name "address.st<U+202E>re<U+00A0>et" holds 2 characters that cannot be seen, or cannot be told from a plain space: U+202E (right-to-left override) at character 3, U+00A0 (no-break space) at character 6.${WAY_OUT}${PASTED_MANY}`,
    ]);
    expect(many.map((entry) => entry.message)).toEqual([
      `The name holds 9 characters that cannot be seen, or cannot be told from a plain space: ${Array.from({ length: 6 }, (_, index) => `U+200B (zero-width space) at character ${index + 1}`).join(", ")}, and 3 more. A name is typed by people and compared exactly, so nothing was written. Write it without those characters.${PASTED_MANY}`,
    ]);
  });

  it("is refused whatever kind it is of: what was let through for want of being on a list", () => {
    // A blank braille cell, the object replacement character, an interlinear
    // annotation mark, a private-use character, two noncharacters, and half
    // a surrogate pair.
    const once = [0x2800, 0xfffc, 0xfff9, 0xe000, 0xfdd0, 0xfffe].map((point) => at(point));
    const refused = [...once, HALF].map((one) =>
      said(schemaTextDiagnostics(form([field([`a${one}b`])]))),
    );

    expect(refused).toEqual(
      [...once, HALF].map((one) => [`error schema/hidden-character a${one}b`]),
    );
  });

  it("is refused for a code point this Node's Unicode has no character for, with a sentence of its own", () => {
    // U+0378 and U+0530 have been holes in their blocks since the blocks
    // were made, and are unassigned in every Unicode a supported Node
    // carries. One that a later Unicode did assign would make this test
    // depend on the Node that runs it, which is the very thing refused.
    expect(
      [0x378, 0x530].map((point) => said(schemaTextDiagnostics(form([field([`a${at(point)}b`])])))),
    ).toEqual([
      [`error schema/hidden-character a${at(0x378)}b`],
      [`error schema/hidden-character a${at(0x530)}b`],
    ]);
    expect(schemaTextDiagnostics(form([field([`a${at(0x378)}b${at(0x530)}`])]))[0]?.message).toBe(
      `The property name "a${at(0x378)}b${at(0x530)}" holds 2 code points that the Unicode this Node carries has no character for: U+0378 at character 2, U+0530 at character 4. A newer Node may know them as letters, and what is written from a name (a column, a file, an identifier) depends on what its characters are, so the same schema would be written differently by two versions of Node. Nothing was written. Give the property a plain name, and put the text as it is written in its "title": a title is data, and is kept exactly. Or run formation with a Node whose Unicode has them, on every machine that generates this project.`,
    );
  });

  it("is not refused for such a code point in a value, which names nothing and is written as itself", () => {
    expect(
      [0x378, 0x530].map((point) =>
        schemaTextDiagnostics(form([field(["status"], options(`c${at(point)}d`, "cd", "e"))])),
      ),
    ).toEqual([[], []]);
  });

  it("is refused for the replacement character, with a sentence of its own: some file was not UTF-8", () => {
    const name = `caf${at(0xfffd)}`;

    expect(isSoundName(name)).toBe(false);
    expect(schemaTextDiagnostics(form([field([name])]), "t.ts")).toEqual([
      {
        severity: "error",
        code: "schema/hidden-character",
        message: `The property name "${name}" holds the replacement character, U+FFFD, at character 4. That is what is written in place of bytes that were not text in the encoding a file was read in, so this is not the name somebody wrote: a file it came from, or one that file imports, is not saved as UTF-8. Nothing was written. Save that file as UTF-8 and run again.`,
        path: [name],
        source: "t.ts",
      },
    ]);
    // In a value it is what it shows, and is kept: nothing is said.
    expect(
      schemaTextDiagnostics(
        form([field(["status"], options(name, "other"), { label: name, defaultValue: name })]),
      ),
    ).toEqual([]);
  });

  it("is refused in a file type, which is a name as much as a property's is", () => {
    expect(
      schemaTextDiagnostics(
        form([
          field(["scan"], {
            kind: "file",
            multiple: false,
            accept: [`image/png${ZERO_WIDTH_SPACE}`],
          }),
        ]),
      ).map((entry) => entry.message),
    ).toEqual([
      `The file type "image/png<U+200B>" of "scan" holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 10. A name is typed by people and compared exactly, so nothing was written. Write it without that character.${PASTED_ONE}`,
    ]);
  });

  it("is refused for beginning with a combining mark, which nobody can see the start of", () => {
    expect(
      schemaTextDiagnostics(form([field([`${COMBINING_ACUTE}a`]), field([COMBINING_ACUTE])])).map(
        (entry) => entry.message,
      ),
    ).toEqual(
      ["<U+0301>a", "<U+0301>"].map(
        (name) =>
          `The property name "${name}" begins with a combining mark, U+0301. Such a mark is drawn on the character before it, and before the first character of a name there is only whatever the name happens to be written after, so nobody can see where this name starts. Nothing was written. Give the property a plain name, and put the text as it is written in its "title": a title is data, and is kept exactly.`,
      ),
    );
    // One that follows a letter is the letter's, and is seen.
    expect(isSoundName(`e${COMBINING_ACUTE}`)).toBe(true);
    expect(isSoundName(COMBINING_ACUTE)).toBe(false);
    expect(isSoundName(`a${ZERO_WIDTH_SPACE}`)).toBe(false);
  });

  it("stops the run alone: nothing else is said of a schema that has to be put right first", () => {
    expect(
      said(
        schemaTextDiagnostics(
          form([
            field([`a${ZERO_WIDTH_SPACE}`], text, { label: `L${OVERRIDE}` }),
            field([`${CYRILLIC_A}dmin`]),
          ]),
        ),
      ),
    ).toEqual([`error schema/hidden-character a${ZERO_WIDTH_SPACE}`]);
  });
});

describe("a character nobody can see, in text that is data", () => {
  /** Honest text of the kinds a schema's options and defaults are written in. */
  const HONEST: Readonly<Record<string, string>> = {
    "a Persian word with its non-joiner": PERSIAN,
    "a Hindi conjunct held apart by a joiner": at(0x915, 0x94d, 0x200d, 0x937),
    "Arabic with a direction mark": `${at(0x645, 0x631, 0x62d, 0x628, 0x627)}${at(0x200f)}!`,
    "an emoji family, joined": at(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
    "a heart with its variation selector": at(0x2764, 0xfe0f),
    "French spacing before a colon": `Nom${at(0x202f)}:`,
    "Japanese with an ideographic space": `${at(0x5c71, 0x7530)}${at(0x3000)}${at(0x592a, 0x90ce)}`,
    "a word with a soft hyphen": `co${at(0xad)}operate`,
    "a form feed": "page\fbreak",
    "Windows line ends": "one\r\ntwo",
  };

  it("is kept, wherever a value can be: an option, a default, an example", () => {
    const honest = Object.values(HONEST);
    const read = schemaTextDiagnostics(
      form(
        [
          field(["status"], options(...honest)),
          field(["note"], text, { defaultValue: honest[0], examples: honest }),
          field(["tags"], text, { defaultValue: { [honest[1] ?? ""]: [honest[2]] } }),
        ],
        { examples: [{ note: honest[3] }] },
      ),
    );

    expect(read.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(said(read)).toEqual(["warning schema/text-escaped "]);
  });

  it("is said once for the whole schema, with where, what, and what it means for a value", () => {
    const read = schemaTextDiagnostics(
      form(
        [
          field(["status"], options("open", `clo${NON_JOINER}sed`), {
            label: `Sta${OVERRIDE}tus`,
            description: "plain",
            defaultValue: `a${NO_BREAK_SPACE}b\r`,
          }),
        ],
        { description: `About${ZERO_WIDTH_SPACE}` },
      ),
      "thing.json",
    );

    expect(read).toEqual([
      {
        severity: "warning",
        code: "schema/text-escaped",
        message:
          '4 pieces of the schema\'s text hold characters that cannot be seen, or cannot be told from a plain space: the label of "status" (U+202E right-to-left override); the default of "status" (U+000D carriage return, U+00A0 no-break space); the description of the schema (U+200B zero-width space); an option of "status" (U+200C zero-width non-joiner). Such characters have honest uses (a joiner inside a Persian word or an emoji, a direction mark in Arabic or Hebrew, a no-break space in French), so the text is kept exactly as it is. Every generated file writes them as escapes and never as themselves, so that whoever reviews the code can see them. Where the text is a value that is compared (an option, a constant, a default), they are part of the value: whoever types it back must type these characters too. If they were not meant, retype the text.',
        source: "thing.json",
      },
    ]);
  });

  it("is not said of a line break or a tab, which every text may have", () => {
    expect(
      schemaTextDiagnostics(
        form([
          field(["note"], options("one\ttwo", "three\nfour"), {
            description: "one\n\ttwo",
            defaultValue: "a\n\tb",
          }),
        ]),
      ),
    ).toEqual([]);
  });

  it("names no more than eight places, and counts the rest", () => {
    const [warning] = schemaTextDiagnostics(
      form(
        Array.from({ length: 12 }, (_, index) =>
          field([`f${index}`], text, { label: `L${OVERRIDE}` }),
        ),
      ),
    );

    expect(warning?.message).toMatch(/^12 pieces of the schema's text hold /);
    expect(warning?.message).toContain(
      'the label of "f7" (U+202E right-to-left override); and 4 more (4 with a mark that changes the direction text is read in; the characters in them are U+202E).',
    );
  });

  it("names the gravest places first, so that what is common cannot hide what is not", () => {
    // What a French schema has, a no-break space in every label, and after
    // them one option that turns its line round. In the schema's order the
    // eight named were all labels, and the option was "and 4 more".
    const [warning] = schemaTextDiagnostics(
      form([
        ...Array.from({ length: 11 }, (_, index) =>
          field([`f${index}`], text, { label: `Nom${NO_BREAK_SPACE}:` }),
        ),
        field(["role"], options(`user${OVERRIDE}nimda`, "other"), { description: `a${at(0x7)}b` }),
        field(["last"], text, { label: `a${ZERO_WIDTH_SPACE}${at(0xe000)}b` }),
      ]),
    );

    expect(warning?.message.split(". Such characters")[0]).toBe(
      '14 pieces of the schema\'s text hold characters that cannot be seen, or cannot be told from a plain space: an option of "role" (U+202E right-to-left override); the description of "role" (U+0007 control character); the label of "last" (U+200B zero-width space, U+E000 private-use character, which means only what one font says it does); the label of "f0" (U+00A0 no-break space); the label of "f1" (U+00A0 no-break space); the label of "f2" (U+00A0 no-break space); the label of "f3" (U+00A0 no-break space); the label of "f4" (U+00A0 no-break space); and 6 more (6 with a space that is not the plain one; the characters in them are U+00A0)',
    );
  });

  it("says of the places it does not name how many hold each kind, and every character in them", () => {
    const marks = [0x202e, 0x7, 0x200b, 0xa0, 0x2003, 0xe000, 0xfdd0];
    const [warning] = schemaTextDiagnostics(
      form([
        ...Array.from({ length: 8 }, (_, index) =>
          field([`f${index}`], text, { label: `L${OVERRIDE}` }),
        ),
        ...marks.map((point, index) => field([`g${index}`], text, { label: `L${at(point)}` })),
      ]),
    );

    expect(warning?.message).toContain(
      "; and 7 more (1 with a mark that changes the direction text is read in, 1 with a control character, 1 with an invisible character, 1 with a private-use character, which means only what one font says it does, 1 with a noncharacter, which Unicode has set aside never to be a character, 2 with a space that is not the plain one; the characters in them are U+202E, U+0007, U+200B, U+E000, U+FDD0, U+00A0, U+2003).",
    );
  });

  it("puts tag letters straight after the direction marks, ahead of every other invisible character", () => {
    // Forty labels with a selector each, every one a different character, and
    // after them one option with a word spelled in tag letters. By class they
    // are all invisible, and by number the tag letters come last: the eight
    // places named were labels and the twenty-four characters were selectors.
    const [warning] = schemaTextDiagnostics(
      form([
        ...Array.from({ length: 40 }, (_, index) =>
          field([`f${index}`], text, {
            label: `L${at(0xfe00 + (index % 16))}${at(0xe0100 + index)}`,
          }),
        ),
        field(["role"], options("user", `admin${at(0xe0072, 0xe006f)}`)),
        field(["turned"], text, { label: `L${OVERRIDE}` }),
      ]),
    );

    expect(warning?.message.split("; ").slice(0, 2)).toEqual([
      '42 pieces of the schema\'s text hold characters that cannot be seen, or cannot be told from a plain space: the label of "turned" (U+202E right-to-left override)',
      'an option of "role" (U+E006F tag character, U+E0072 tag character)',
    ]);

    // And where the option is itself among what is not named, its characters
    // are the first of those given by number.
    const [buried] = schemaTextDiagnostics(
      form([
        ...Array.from({ length: 8 }, (_, index) =>
          field([`t${index}`], text, { label: `L${OVERRIDE}` }),
        ),
        ...Array.from({ length: 40 }, (_, index) =>
          field([`f${index}`], text, { label: `L${at(0xe0100 + index)}` }),
        ),
        field(["role"], options("user", `admin${at(0xe0072, 0xe006f)}`)),
      ]),
    );

    expect(buried?.message).toContain(
      "; and 41 more (41 with an invisible character; the characters in them are U+E006F, U+E0072, U+E0100, ",
    );
  });

  it("is bounded, whatever a schema holds: a thousand places with a thousand different characters", () => {
    const [warning] = schemaTextDiagnostics(
      form(
        Array.from({ length: 1000 }, (_, index) =>
          field([`f${index}`], text, { label: `L${at(0xe000 + index)}${at(0xf0000 + index)}` }),
        ),
      ),
    );

    expect(warning?.message).toContain("; and 992 more (992 with a private-use character");
    expect(warning?.message).toContain("U+E01F, and 1960 others).");
    expect(warning?.message.length).toBeLessThan(3000);
  });

  it("is refused where it is half of a surrogate pair, which nothing can hold", () => {
    const read = schemaTextDiagnostics(
      form([
        field(["status"], options(`a${HALF}`), {
          label: `L${HALF}`,
          defaultValue: `d${HALF}${HALF}`,
        }),
      ]),
    );
    const AFTER =
      " That is not a character. No file in UTF-8, no column in Postgres and no string in Rust can hold it, and each would put another character in its place without a word, so nothing was written. It can only have been written as an escape whose other half is missing: write the character that was meant.";

    expect(read.map((entry) => entry.message)).toEqual([
      `The label of "status", "L<U+D800>", holds half of a surrogate pair: U+D800 at character 2.${AFTER}`,
      `The default of "status", "d<U+D800><U+D800>", holds 2 halves of surrogate pairs: U+D800 at character 2, U+D800 at character 3.${AFTER}`,
      `The option "a<U+D800>" of "status" holds half of a surrogate pair: U+D800 at character 2.${AFTER}`,
    ]);
    expect(read.map((entry) => `${entry.severity} ${entry.code}`)).toEqual(
      read.map(() => "error schema/hidden-character"),
    );
  });

  it("is told once of an option whose label is the option itself", () => {
    // What an option gets for a label where the schema gives none and
    // nothing better can be made of it. The label is the text just asked
    // about, and asking again said the same thing of it twice.
    const labelled = (value: string, label: string): FieldShape => ({
      kind: "enum",
      options: [{ value, label }],
    });
    const refused = schemaTextDiagnostics(form([field(["status"], labelled(HALF, HALF))]));
    const kept = schemaTextDiagnostics(
      form([field(["status"], labelled(`a${JOINER}b`, `a${JOINER}b`))]),
    );
    const apart = schemaTextDiagnostics(
      form([field(["status"], labelled(`a${JOINER}b`, `A${JOINER}B`))]),
    );

    expect(refused.map((entry) => entry.message.slice(0, 34))).toEqual([
      'The option "<U+D800>" of "status" ',
    ]);
    expect(kept.map((entry) => entry.message.split(" of the schema's text ")[0])).toEqual([
      "One piece",
    ]);
    // A label of its own is its own text, and is told of beside the option.
    expect(apart.map((entry) => entry.message.split(" of the schema's text ")[0])).toEqual([
      "2 pieces",
    ]);
  });
});

describe("two texts that read as one", () => {
  const THEN_NAMES =
    " Generated code would hold both, and nobody reading it could tell which was which, so nothing was written. Rename one of them, or take it out.";
  const THEN_VALUES =
    " Both are written as given, and they stay two values: whatever sends one has to send it character for character. If one of them was not meant, take it out of the schema.";
  const EQUAL_NAMES =
    "that read as one and are not: they are equal once Unicode's compatibility forms are set aside (NFKC), and different as written";
  const EQUAL_VALUES =
    "that are different values and are drawn alike: with what leaves no mark taken out, every blank read as one space and none counted at either end, they are equal in Unicode's normal form (NFC), and they differ as written";
  const TOLD = "warning schema/look-alike-values status";

  const asOptions = (left: string, right: string): readonly string[] =>
    said(schemaTextDiagnostics(form([field(["status"], options(left, right, "other"))])));
  /** Whether the two are told of as options that are drawn alike. Either may also be said to be kept. */
  const isTold = (left: string, right: string): boolean => asOptions(left, right).includes(TOLD);
  const asNames = (left: string, right: string): readonly string[] =>
    schemaTextDiagnostics(form([field([left]), field([right])]))
      .filter((entry) => entry.severity === "error")
      .map((entry) => entry.code);

  /**
   * Pairs a reader takes for one text, each a different string, and one of
   * each not plain. Told of as options, and written; refused as names, by
   * this rule or, where one holds what a name may not, by that one.
   */
  const ALIKE: Readonly<Record<string, readonly [string, string]>> = {
    "a no-break space after": ["admin", `admin${NO_BREAK_SPACE}`],
    "a blank braille cell after": ["admin", `admin${at(0x2800)}`],
    "a zero-width space after": ["admin", `admin${ZERO_WIDTH_SPACE}`],
    "a zero-width space inside": ["closed", `clo${ZERO_WIDTH_SPACE}sed`],
    "a no-break space for a space": ["a b", `a${NO_BREAK_SPACE}b`],
    "a no-break space for one of two spaces": ["a  b", `a${NO_BREAK_SPACE} b`],
    "a Hangul filler for a space": ["a b", `a${at(0x3164)}b`],
    "an ogham space for a space": ["a b", `a${at(0x1680)}b`],
    "a thin space for a space": ["a b", `a${at(0x2009)}b`],
    "a narrow no-break space for a space": ["10 000", `10${at(0x202f)}000`],
    "composed and not": [`caf${E_ACUTE}`, `cafe${COMBINING_ACUTE}`],
    "a letter and the sign Unicode made of it": ["K", at(0x212a)],
    "a soft hyphen inside": ["cooperate", `co${at(0xad)}operate`],
    "a direction mark after": ["admin", `admin${at(0x200e)}`],
    "a direction mark after a Hebrew word": [
      `${at(0x5e9, 0x5dc, 0x5d5, 0x5dd)}!`,
      `${at(0x5e9, 0x5dc, 0x5d5, 0x5dd, 0x200f)}!`,
    ],
    "an override inside": ["admin", `ad${OVERRIDE}min`],
    "a byte-order mark before": ["admin", `${at(0xfeff)}admin`],
    "a private-use character inside": ["ab", `a${at(0xe000)}b`],
    "a noncharacter inside": ["ab", `a${at(0xfdd0)}b`],
    "an escape inside": ["ab", `a${at(0x1b)}b`],
    "a code point kept for an ignorable character": ["ab", `a${at(0xe0fff)}b`],
    // What shapes other writing and does nothing to this: a joiner, a
    // selector and a tag after a Latin word or a digit.
    "a non-joiner after a Latin word": ["admin", `admin${NON_JOINER}`],
    "a joiner inside a Latin word": ["ab", `a${JOINER}b`],
    "an emoji selector after a Latin word": ["admin", `admin${at(0xfe0f)}`],
    "an emoji selector after a digit, with no keycap": ["1", `1${at(0xfe0f)}`],
    "an ideographic selector inside a Latin word": ["admin", `ad${at(0xe01ef)}min`],
    "a Mongolian selector after a Latin word": ["admin", `admin${at(0x180b)}`],
    "tag letters after, which spell another word": [
      "admin",
      `admin${at(0xe0072, 0xe006f, 0xe006f, 0xe0074)}`,
    ],
    "a language tag after": ["admin", `admin${at(0xe0001)}`],
    // Nothing to see in either, or in one.
    "nothing, and a zero-width space": ["", ZERO_WIDTH_SPACE],
    "nothing, and an override": ["", OVERRIDE],
    "nothing, and a no-break space": ["", NO_BREAK_SPACE],
    "nothing, and an emoji selector": ["", at(0xfe0f)],
    "a zero-width space, and a word joiner": [ZERO_WIDTH_SPACE, at(0x2060)],
    "a non-joiner, and a joiner": [NON_JOINER, JOINER],
  };

  /**
   * Pairs of plain text: what a keyboard types, and nothing else. They are
   * never compared, as options or as anything, whatever their spacing. The
   * third rule refused every one, and a schema that had held them for years
   * stopped generating.
   */
  const TYPED: Readonly<Record<string, readonly [string, string]>> = {
    "two spaces for one": ["a b", "a  b"],
    "a list item, and the same indented": ["- item", "  - item"],
    "a plain space after": ["admin", "admin "],
    "a plain space before": ["admin", " admin"],
    "two lines, and the same words on one": ["one\ntwo", "one two"],
    "a tab for a space, between words": ["a\tb", "a b"],
    "a tab beside a space": ["\t", " "],
    "a line feed beside a space": ["\n", " "],
    "a line feed beside a carriage return": ["\n", "\r"],
    "a line feed beside both": ["\n", "\r\n"],
    "nothing, and a space": ["", " "],
  };

  /**
   * Pairs that are two honest values, each visibly another text or another
   * drawing. Nothing is said of them as options. The first rule refused
   * every one.
   */
  const HONEST: Readonly<Record<string, readonly [string, string]>> = {
    "square metres, two ways": ["m2", `m${at(0xb2)}`],
    "water, two ways": ["H2O", `H${at(0x2082)}O`],
    "a half, two ways": ["1/2", at(0xbd)],
    "a trade mark, two ways": ["TM", at(0x2122)],
    "three dots and an ellipsis": ["...", at(0x2026)],
    "four, in letters and as a numeral": ["IV", at(0x2163)],
    "kilograms, two ways": ["kg", at(0x338f)],
    "degrees Celsius, two ways": [`${at(0xb0)}C`, at(0x2103)],
    "kana, half-width and full": [at(0xff76), at(0x30ab)],
    "a letter, full-width and plain": ["name", `${FULL_WIDTH_N}ame`],
    "a ligature and its letters": ["fi", at(0xfb01)],
    "the flags of England and Scotland": [
      at(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f),
      at(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f),
    ],
    "the flags of Scotland and Wales": [
      at(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f),
      at(0x1f3f4, 0xe0067, 0xe0062, 0xe0077, 0xe006c, 0xe0073, 0xe007f),
    ],
    "a heart, as text and as an emoji": [at(0x2764), at(0x2764, 0xfe0f)],
    "a family, and its three people": [
      at(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
      at(0x1f468, 0x1f469, 0x1f467),
    ],
    "a Persian word, with its non-joiner and without": [PERSIAN, PERSIAN.replace(NON_JOINER, "")],
    "Devanagari, with a joiner and without": [
      at(0x915, 0x94d, 0x200d, 0x937),
      at(0x915, 0x94d, 0x937),
    ],
    "Devanagari, with a non-joiner and without": [
      at(0x915, 0x94d, 0x200c, 0x937),
      at(0x915, 0x94d, 0x937),
    ],
    "Devanagari, with a joiner and with a non-joiner": [
      at(0x915, 0x94d, 0x200d, 0x937),
      at(0x915, 0x94d, 0x200c, 0x937),
    ],
    "a kanji, in two registered forms": [at(0x8fbb, 0xe0100), at(0x8fbb, 0xe0101)],
    "a kanji, in a registered form and plain": [at(0x8fbb, 0xe0100), at(0x8fbb)],
    "a Mongolian letter, with a variation selector and without": [at(0x182d, 0x180b), at(0x182d)],
    "Mongolian letters, with their vowel separator and without": [
      at(0x182e, 0x180e, 0x1820),
      at(0x182e, 0x1820),
    ],
    "a keycap, with its emoji selector and without": [`1${at(0xfe0f, 0x20e3)}`, `1${at(0x20e3)}`],
    "a rainbow flag, and a white flag beside a rainbow": [
      at(0x1f3f3, 0xfe0f, 0x200d, 0x1f308),
      at(0x1f3f3, 0x1f308),
    ],
    "an Arabic letter, and one of its presentation forms": [at(0xfe8d), at(0x627)],
    "a sharp s, and two": [`stra${at(0xdf)}e`, "strasse"],
    "a dotless i, and a dotted one": ["i", at(0x131)],
    "a letter, and the bold one of mathematics": ["A", at(0x1d400)],
    "a letter, and the sign of multiplication": ["x", at(0xd7)],
    "a number, grouped by a narrow space and not grouped": ["10000", `10${at(0x202f)}000`],
    // Drawn alike or nearly, and not by anything this compares: Unicode's
    // table of confusable characters is what would say so.
    "a word, and the same in Cyrillic letters": ["admin", `${CYRILLIC_A}dmin`],
    "a micro sign, and a Greek mu": [`${at(0xb5)}m`, `${at(0x3bc)}m`],
    "a hyphen-minus, and a hyphen": ["a-b", `a${at(0x2010)}b`],
    "a code point not assigned, and nothing": ["ab", `a${at(0x378)}b`],
    // Read as a blank, so it is the first of these it is drawn like and
    // not the second.
    "an object replacement character, and nothing": ["ab", `a${at(0xfffc)}b`],
  };

  it("are told of as options, for every pair a reader takes for one, and stop nothing", () => {
    const read = Object.entries(ALIKE).map(([what, [left, right]]) => ({
      what,
      said: asOptions(left, right),
    }));

    expect(read.filter((entry) => !entry.said.includes(TOLD)).map((entry) => entry.what)).toEqual(
      [],
    );
    expect(read.filter((entry) => entry.said.some((line) => !line.startsWith("warning ")))).toEqual(
      [],
    );
  });

  it("are never compared where both are plain text, whatever their spacing: nothing at all is said", () => {
    expect(
      Object.entries(TYPED).flatMap(([what, [left, right]]) =>
        schemaTextDiagnostics(form([field(["status"], options(left, right))]))
          // A carriage return is said to be kept, as it is in any text. Of
          // how two of them look, nothing.
          .filter((entry) => entry.code !== "schema/text-escaped")
          .map((entry) => [what, entry.code]),
      ),
    ).toEqual([]);
    // The five that stopped a schema generating, by name: not one word.
    const five: readonly (readonly [string, string])[] = [
      ["a b", "a  b"],
      ["- item", "  - item"],
      ["admin", "admin "],
      ["one\ntwo", "one two"],
      ["a\tb", "a b"],
    ];

    expect(
      five.map(([left, right]) =>
        schemaTextDiagnostics(form([field(["status"], options(left, right))])),
      ),
    ).toEqual([[], [], [], [], []]);
  });

  it("are not told of as options where each is an honest value of its own", () => {
    expect(
      Object.entries(HONEST)
        .filter(([, [left, right]]) => isTold(left, right))
        .map(([what]) => what),
    ).toEqual([]);
    // Said of the ones that hold a joiner or a selector, once, as of any
    // text that is kept, and nothing else of any.
    expect([
      ...new Set(Object.values(HONEST).flatMap(([left, right]) => asOptions(left, right))),
    ]).toEqual(["warning schema/text-escaped "]);
  });

  it("are refused as names, each pair of both lists, by this rule or by the one about what a name may hold", () => {
    // A name is typed, and the way out costs nothing: rename one. So what
    // is two honest values is still one name, where Unicode's compatibility
    // forms make it one, and a name may hold none of what the rest differ
    // by.
    const hidden = ["schema/hidden-character"];
    const alike = ["schema/look-alike"];
    const read = Object.fromEntries(
      Object.entries({ ...ALIKE, ...TYPED, ...HONEST }).map(([what, [left, right]]) => [
        what,
        [...new Set(asNames(left, right))],
      ]),
    );

    expect(read).toEqual({
      "a no-break space after": hidden,
      "a blank braille cell after": hidden,
      "a zero-width space after": hidden,
      "a zero-width space inside": hidden,
      "a no-break space for a space": hidden,
      "a no-break space for one of two spaces": hidden,
      "a Hangul filler for a space": hidden,
      "an ogham space for a space": hidden,
      "a thin space for a space": hidden,
      "a narrow no-break space for a space": hidden,
      "composed and not": alike,
      "a letter and the sign Unicode made of it": alike,
      "a soft hyphen inside": hidden,
      "a direction mark after": hidden,
      "a direction mark after a Hebrew word": hidden,
      "an override inside": hidden,
      "a byte-order mark before": hidden,
      "a private-use character inside": hidden,
      "a noncharacter inside": hidden,
      "an escape inside": hidden,
      "a code point kept for an ignorable character": hidden,
      "a non-joiner after a Latin word": hidden,
      "a joiner inside a Latin word": hidden,
      "an emoji selector after a Latin word": hidden,
      "an emoji selector after a digit, with no keycap": hidden,
      "an ideographic selector inside a Latin word": hidden,
      "a Mongolian selector after a Latin word": hidden,
      "tag letters after, which spell another word": hidden,
      "a language tag after": hidden,
      "nothing, and a zero-width space": hidden,
      "nothing, and an override": hidden,
      "nothing, and a no-break space": hidden,
      "nothing, and an emoji selector": hidden,
      "a zero-width space, and a word joiner": hidden,
      "a non-joiner, and a joiner": hidden,
      // A plain space is no hidden character, and two names that differ by
      // one have always generated: nothing here is about what can be seen.
      "two spaces for one": [],
      "a list item, and the same indented": [],
      "a plain space after": [],
      "a plain space before": [],
      "two lines, and the same words on one": hidden,
      "a tab for a space, between words": hidden,
      "a tab beside a space": hidden,
      "a line feed beside a space": hidden,
      "a line feed beside a carriage return": hidden,
      "a line feed beside both": hidden,
      "nothing, and a space": [],
      "square metres, two ways": alike,
      "water, two ways": alike,
      "a half, two ways": [],
      "a trade mark, two ways": alike,
      "three dots and an ellipsis": alike,
      "four, in letters and as a numeral": alike,
      "kilograms, two ways": alike,
      "degrees Celsius, two ways": alike,
      "kana, half-width and full": alike,
      "a letter, full-width and plain": alike,
      "a ligature and its letters": alike,
      "the flags of England and Scotland": hidden,
      "the flags of Scotland and Wales": hidden,
      "a heart, as text and as an emoji": hidden,
      "a family, and its three people": hidden,
      "a Persian word, with its non-joiner and without": hidden,
      "Devanagari, with a joiner and without": hidden,
      "Devanagari, with a non-joiner and without": hidden,
      "Devanagari, with a joiner and with a non-joiner": hidden,
      "a kanji, in two registered forms": hidden,
      "a kanji, in a registered form and plain": hidden,
      "a Mongolian letter, with a variation selector and without": hidden,
      "Mongolian letters, with their vowel separator and without": hidden,
      "a keycap, with its emoji selector and without": hidden,
      "a rainbow flag, and a white flag beside a rainbow": hidden,
      "an Arabic letter, and one of its presentation forms": alike,
      "a sharp s, and two": [],
      "a dotless i, and a dotted one": [],
      "a letter, and the bold one of mathematics": alike,
      "a letter, and the sign of multiplication": [],
      "a number, grouped by a narrow space and not grouped": hidden,
      "a word, and the same in Cyrillic letters": [],
      "a micro sign, and a Greek mu": alike,
      "a hyphen-minus, and a hyphen": [],
      // Not hidden, and refused in a name for what it is: a code point this
      // Node has no character for.
      "a code point not assigned, and nothing": hidden,
      "an object replacement character, and nothing": hidden,
    });
  });

  it("say, of two names, that the way out is to rename one", () => {
    const [refusal] = schemaTextDiagnostics(form([field(["m2"]), field([`m${at(0xb2)}`])]));

    expect(refusal?.message).toBe(
      `"m2" and "m${at(0xb2)}" are two property names of the schema ${EQUAL_NAMES} ("m2" is U+006D U+0032; "m${at(0xb2)}" is U+006D U+00B2).${THEN_NAMES}`,
    );
  });

  it("say nothing of blanks a keyboard types, and compare a blank it does not with them", () => {
    // What a field that picks a delimiter offers.
    expect(
      schemaTextDiagnostics(form([field(["delimiter"], options("\t", " ", "\n", ",", ""))])),
    ).toEqual([]);
    // A line separator and a next-line control are drawn as a line break
    // is, and are not typed: with them among the options it is said that
    // these are drawn alike, and once that the schema holds what is kept.
    expect(
      said(
        schemaTextDiagnostics(
          form([field(["ending"], options("\n", "\r\n", "\r", at(0x2028), at(0x85)))]),
        ),
      ),
    ).toEqual(["warning schema/look-alike-values ending", "warning schema/text-escaped "]);
  });

  it("are refused as names, with both spelled out by their code points", () => {
    expect(
      schemaTextDiagnostics(form([field(["name"]), field([`${FULL_WIDTH_N}ame`])]), "t.json"),
    ).toEqual([
      {
        severity: "error",
        code: "schema/look-alike",
        message: `"name" and "${FULL_WIDTH_N}ame" are two property names of the schema ${EQUAL_NAMES} ("name" is U+006E U+0061 U+006D U+0065; "${FULL_WIDTH_N}ame" is U+FF4E U+0061 U+006D U+0065).${THEN_NAMES}`,
        source: "t.json",
      },
    ]);
  });

  it("are told of as options, by a code of their own, with both spelled out and both written", () => {
    expect(asOptions("closed", `clo${ZERO_WIDTH_SPACE}sed`)).toEqual([
      TOLD,
      "warning schema/text-escaped ",
    ]);
    expect(
      schemaTextDiagnostics(
        form([field(["status"], options("closed", `clo${ZERO_WIDTH_SPACE}sed`))]),
        "t.json",
      )[0],
    ).toEqual({
      severity: "warning",
      code: "schema/look-alike-values",
      message: `"closed" and "clo<U+200B>sed" are two options of "status" ${EQUAL_VALUES} ("closed" is U+0063 U+006C U+006F U+0073 U+0065 U+0064; "clo<U+200B>sed" is U+0063 U+006C U+006F U+200B U+0073 U+0065 U+0064).${THEN_VALUES}`,
      path: ["status"],
      source: "t.json",
    });
  });

  it("say of a value with nothing in it that it is no character at all", () => {
    expect(
      schemaTextDiagnostics(form([field(["status"], options("", ZERO_WIDTH_SPACE))]))[0]?.message,
    ).toBe(
      `"" and "<U+200B>" are two options of "status" ${EQUAL_VALUES} ("" is no character at all; "<U+200B>" is U+200B).${THEN_VALUES}`,
    );
  });

  it("are not told of beside a refusal: a schema that has to be put right is told that alone", () => {
    expect(
      said(
        schemaTextDiagnostics(
          form([
            field(["status"], options("closed", `clo${ZERO_WIDTH_SPACE}sed`)),
            field([`na${ZERO_WIDTH_SPACE}me`]),
          ]),
        ),
      ),
    ).toEqual([`error schema/hidden-character na${ZERO_WIDTH_SPACE}me`]);
  });

  it("are told of as the values that tell a union's variants apart, which stand in no one list", () => {
    const variant = (tag: string): FieldShape => ({
      kind: "object",
      fields: [field(["pay", "type"], options(tag)), field(["pay", "number"])],
    });
    const union = (...tags: readonly string[]): FormIR =>
      form([field(["pay"], { kind: "union", discriminator: "type", variants: tags.map(variant) })]);

    expect(said(schemaTextDiagnostics(union("card", "bank")))).toEqual([]);
    expect(
      schemaTextDiagnostics(union("card", `ca${ZERO_WIDTH_SPACE}rd`))
        .filter((entry) => entry.code === "schema/look-alike-values")
        .map((entry) => [entry.severity, entry.message]),
    ).toEqual([
      [
        "warning",
        `"card" and "ca<U+200B>rd" are two discriminator values of "pay" ${EQUAL_VALUES} ("card" is U+0063 U+0061 U+0072 U+0064; "ca<U+200B>rd" is U+0063 U+0061 U+200B U+0072 U+0064).${THEN_VALUES}`,
      ],
    ]);
  });

  it("are not two that differ in case, whatever the alphabet: a reader can see that", () => {
    const pairs: readonly (readonly [string, string])[] = [
      ["Name", "name"],
      [`${at(0xc9)}tat`, `${E_ACUTE}tat`],
      ["Masse", `Ma${at(0xdf)}e`],
      [`k${at(0x131)}z`, "kiz"],
      [at(0x3a3), at(0x3c3)],
    ];

    expect(
      pairs.flatMap(([left, right]) => [
        ...schemaTextDiagnostics(form([field([left]), field([right])])),
        ...schemaTextDiagnostics(form([field(["f"], options(left, right))])),
      ]),
    ).toEqual([]);
  });

  it("are not a word and the same word in another alphabet: that takes a table this does not hold", () => {
    // Said by the warning about one name, and by nothing about a value.
    expect(
      said(schemaTextDiagnostics(form([field(["admin"]), field([`${CYRILLIC_A}dmin`])]))),
    ).toEqual([`warning schema/mixed-script ${CYRILLIC_A}dmin`]);
    expect(
      schemaTextDiagnostics(form([field(["role"], options("admin", `${CYRILLIC_A}dmin`))])),
    ).toEqual([]);
  });

  it("are asked of any list by the same function, in the caller's own words", () => {
    expect(
      lookAlikes(["admin", `${at(0xff41)}dmin`, "editor"], {
        many: "entries",
        of: '"access.write" in the config file',
        then: "Change one of them.",
        code: "project/config-invalid",
        path: ["access", "write"],
      }),
    ).toEqual([
      {
        severity: "error",
        code: "project/config-invalid",
        message: `"admin" and "${at(0xff41)}dmin" are two entries of "access.write" in the config file ${EQUAL_NAMES} ("admin" is U+0061 U+0064 U+006D U+0069 U+006E; "${at(0xff41)}dmin" is U+FF41 U+0064 U+006D U+0069 U+006E). Change one of them.`,
        path: ["access", "write"],
      },
    ]);
  });

  it("spell out four of a group and count the rest, however many there are", () => {
    const [refusal] = schemaTextDiagnostics(
      form([
        field(
          ["status"],
          options(
            ...Array.from({ length: 500 }, (_, count) => `a${ZERO_WIDTH_SPACE.repeat(count)}b`),
          ),
        ),
      ]),
    );

    expect(refusal?.message).toMatch(
      /^"ab" and "a<U\+200B>b" and .* and 496 more are 500 options of "status" /,
    );
    expect(refusal?.message.length).toBeLessThan(2500);
  });

  it("are found among thousands of names in time that grows with their number", () => {
    const count = 8000;
    const names = Array.from({ length: count }, (_, index) => `${at(0x540d)}${index}`);
    const started = performance.now();
    const read = schemaTextDiagnostics(
      form([...names.map((name) => field([name])), field([`${at(0x540d)}7${ZERO_WIDTH_SPACE}`])]),
    );
    const took = performance.now() - started;

    expect(said(read)).toEqual([`error schema/hidden-character ${at(0x540d)}7${ZERO_WIDTH_SPACE}`]);
    expect(took).toBeLessThan(1500);
  });

  it("are asked in time that does not grow with the square of one text's length", () => {
    // One letter and two hundred thousand combining marks: a schema of
    // 400 KB. Putting that into a normal form took twelve seconds as an
    // option and twenty-five as a name, since `normalize` sorts a run of
    // marks in the square of its length. A text past a thousand units is
    // compared as it is written, and not put into a form at all.
    const long = `a${at(0x301, 0x323).repeat(100_000)}`;
    const started = performance.now();
    const asOption = schemaTextDiagnostics(form([field(["status"], options(long, "other"))]));
    const asName = schemaTextDiagnostics(form([field([long]), field(["other"])]));
    const took = performance.now() - started;

    expect(asOption.filter((entry) => entry.severity === "error")).toEqual([]);
    // Nothing is said of the name's form either: it was not looked for.
    expect(asName).toEqual([]);
    expect(took).toBeLessThan(2000);
  });

  it("are still found where each is as long as a text may be and be compared by its form", () => {
    const long = (last: string): string => `${"a".repeat(1000)}${last}`;

    expect(isTold(long(E_ACUTE), long(`e${COMBINING_ACUTE}`))).toBe(true);
  });

  it("are found whatever one is padded with: a text is measured as it is drawn", () => {
    // The bound is on what is put into a normal form. Measured as written,
    // five thousand zero-width spaces after a word took the word past it,
    // and the pair was not compared at all.
    expect(isTold("admin", `admin${ZERO_WIDTH_SPACE.repeat(5000)}`)).toBe(true);
    expect(isTold("admin", `${" ".repeat(3000)}admin${NO_BREAK_SPACE.repeat(3000)}`)).toBe(true);
  });

  it("are not judged where what is drawn of one is longer than that bound", () => {
    const long = (last: string): string => `${"a".repeat(2000)}${last}`;

    expect(isTold(long(E_ACUTE), long(`e${COMBINING_ACUTE}`))).toBe(false);
  });

  it("cost a schema of plain text nothing: where no option is other than typed, nothing is computed", () => {
    // Forty thousand options of a thousand characters took twenty-two
    // seconds when each was drawn and put into a form to be compared.
    const many = Array.from(
      { length: 40_000 },
      (_, index) => `${String(index).padStart(8, "0")} ${"word ".repeat(203)}`,
    );
    const started = performance.now();
    const read = schemaTextDiagnostics(form([field(["status"], options(...many))]));
    const took = performance.now() - started;

    expect(read).toEqual([]);
    expect(took).toBeLessThan(2000);
  });

  it("are found among thousands of options that are not plain in time that grows with their number", () => {
    const many = Array.from({ length: 8000 }, (_, index) => `${at(0x540d)}${index}`);
    const started = performance.now();
    const read = schemaTextDiagnostics(
      form([field(["status"], options(...many, `${at(0x540d)}7${ZERO_WIDTH_SPACE}`))]),
    );
    const took = performance.now() - started;

    expect(said(read)).toEqual([TOLD, "warning schema/text-escaped "]);
    expect(took).toBeLessThan(1500);
  });
});

describe("warnings past the twentieth", () => {
  it("are named by the line that counts them, so that twenty planted names cannot bury the next", () => {
    // Twenty names with a Cyrillic letter in a Latin word, and then the one
    // that matters, which was "1 more like the 20 above".
    const planted = Array.from({ length: 20 }, (_, index) => `n${CYRILLIC_A}me${index}`);
    const read = schemaTextDiagnostics(
      form([...planted, `${CYRILLIC_A}dmin`, `p${at(0x430)}yee`].map((name) => field([name]))),
    );

    expect(read).toHaveLength(21);
    expect(read[20]).toEqual({
      severity: "warning",
      code: "schema/mixed-script",
      message: `2 more like the 20 above (schema/mixed-script) are not listed: 22 in all. Each says the same about another text. The characters in them that are not plain ASCII, the gravest first: U+0430. They are about "${CYRILLIC_A}dmin" (U+0430), "p${CYRILLIC_A}yee" (U+0430).`,
    });
  });

  it("say first every character of what they leave out, the gravest first, however far down it is", () => {
    // A thousand fields whose options are drawn alike for a no-break
    // space, and then, last of all, one whose option holds an override and
    // one with tag letters. The names ran out of room long before them.
    const alike = (name: string, hidden: string): FieldNode =>
      field([name], options("admin", `admin${hidden}`));
    const read = schemaTextDiagnostics(
      form([
        ...Array.from({ length: 1000 }, (_, index) =>
          alike(`a-field-with-a-long-name-${index}`, NO_BREAK_SPACE),
        ),
        alike("soft", at(0xad)),
        alike("thin", at(0x2009)),
        alike("tagged", at(0xe0072, 0xe006f)),
        alike("turned", OVERRIDE),
      ]),
    ).filter((entry) => entry.code === "schema/look-alike-values");
    const last = read[20]?.message ?? "";

    expect(read).toHaveLength(21);
    expect(last).toMatch(
      /^984 more like the 20 above \(schema\/look-alike-values\) are not listed: 1004 in all\. Each says the same about another text\. The characters in them that are not plain ASCII, the gravest first: U\+202E, U\+E006F, U\+E0072, U\+00AD, U\+00A0, U\+2009\. They are about "a-field-with-a-long-name-20" \(U\+00A0\), .*, and 9\d\d more\.$/,
    );
    expect(last.length).toBeLessThan(1500);
  });

  it("number no more than twenty-four characters, and count the rest", () => {
    const read = schemaTextDiagnostics(
      form(
        Array.from({ length: 80 }, (_, index) =>
          field([`f${index}`], options("admin", `admin${at(0xe000 + index)}`)),
        ),
      ),
    ).filter((entry) => entry.code === "schema/look-alike-values");

    expect(read[20]?.message).toContain(
      `the gravest first: ${Array.from({ length: 24 }, (_, index) => `U+E0${(0x14 + index).toString(16).toUpperCase().padStart(2, "0")}`).join(", ")}, and 36 others. They are about "f20" (U+E014), `,
    );
  });

  it("are named as far as a budget of characters goes, and counted past it", () => {
    const read = schemaTextDiagnostics(
      form(Array.from({ length: 5000 }, (_, index) => field([`n${CYRILLIC_A}me${index}`]))),
    );
    const last = read[20]?.message ?? "";

    expect(read).toHaveLength(21);
    expect(last).toMatch(
      /^4980 more like the 20 above \(schema\/mixed-script\) are not listed: 5000 in all\. Each says the same about another text\. The characters in them that are not plain ASCII, the gravest first: U\+0430\. They are about "n.me20" \(U\+0430\), .*, and 49\d\d more\.$/,
    );
    expect(last.length).toBeLessThan(1300);
    expect(last).not.toContain("run again");
  });
});

describe("a name that is not in Unicode's normal form", () => {
  it("is warned about and written as it stands, with both spellings by their code points", () => {
    expect(schemaTextDiagnostics(form([field([`caf${`e${COMBINING_ACUTE}`}`])]), "t.json")).toEqual(
      [
        {
          severity: "warning",
          code: "schema/not-normalized",
          message: `The property name "cafe${COMBINING_ACUTE}" is not in Unicode's normal form NFC: from character 4 it is U+0065 U+0301, where the NFC spelling is U+00E9. The two spellings draw alike and do not compare equal, so the name typed somewhere else may not be this one. It is written as it stands. The NFC spelling is "caf${E_ACUTE}".`,
          path: [`cafe${COMBINING_ACUTE}`],
          source: "t.json",
        },
      ],
    );
  });

  it("is not said of an option, a default or a label: those are data, stored as they are given", () => {
    const loose = `cafe${COMBINING_ACUTE}`;

    expect(
      schemaTextDiagnostics(
        form([field(["drink"], options(loose), { label: loose, defaultValue: loose })]),
      ),
    ).toEqual([]);
  });

  it("gives way to the refusal where both spellings are there: those are two names that read as one", () => {
    expect(
      said(
        schemaTextDiagnostics(form([field([`caf${E_ACUTE}`]), field([`cafe${COMBINING_ACUTE}`])])),
      ),
    ).toEqual(["error schema/look-alike "]);
  });
});

describe("a name in two alphabets", () => {
  it("is warned about, with each letter that is not Latin and its alphabet", () => {
    expect(
      schemaTextDiagnostics(
        form([field([`${CYRILLIC_A}dmin`]), field([`r${GREEK_OMICRON}le`])]),
      ).map((entry) => `${entry.severity} ${entry.code}: ${entry.message}`),
    ).toEqual([
      `warning schema/mixed-script: The property name "${CYRILLIC_A}dmin" has Latin letters and Cyrillic ones in one word: "${CYRILLIC_A}" is Cyrillic (U+0430). Some letters of those alphabets are drawn exactly like Latin ones, so this may not be the name it looks like. It is written as it stands. If it was not meant, retype the name.`,
      `warning schema/mixed-script: The property name "r${GREEK_OMICRON}le" has Latin letters and Greek ones in one word: "${GREEK_OMICRON}" is Greek (U+03BF). Some letters of those alphabets are drawn exactly like Latin ones, so this may not be the name it looks like. It is written as it stands. If it was not meant, retype the name.`,
    ]);
  });

  it("is not said of a name wholly in one alphabet, nor of two words in two", () => {
    expect(
      schemaTextDiagnostics(
        form([
          field([at(0x438, 0x43c, 0x44f)]),
          field([`name_${at(0x438, 0x43c, 0x44f)}`]),
          field([at(0x540d, 0x524d)]),
        ]),
      ),
    ).toEqual([]);
  });
});

describe("how much is said", () => {
  it("is bounded for one text, however long: a name of ten thousand characters is one readable message", () => {
    const [refusal] = schemaTextDiagnostics(form([field([ZERO_WIDTH_SPACE.repeat(10_000)])]));

    expect(refusal?.message).toMatch(
      /^The property name "(<U\+200B>){15}\.\.\." holds 10000 characters that cannot be seen/,
    );
    expect(refusal?.message.length).toBeLessThan(1200);
    // And nothing it says holds what it is about as itself.
    expect(unseenIn(refusal?.message ?? "")).toEqual([]);
  });

  it("is bounded for one fault, however often: twenty of a kind, and one that counts the rest", () => {
    const read = schemaTextDiagnostics(
      form(Array.from({ length: 10_000 }, (_, index) => field([`n${index}${ZERO_WIDTH_SPACE}`]))),
      "big.json",
    );

    expect(read).toHaveLength(21);
    expect(read.slice(0, 20).map((entry) => entry.path?.[0])).toEqual(
      Array.from({ length: 20 }, (_, index) => `n${index}${ZERO_WIDTH_SPACE}`),
    );
    expect(read[20]).toEqual({
      severity: "error",
      code: "schema/hidden-character",
      message:
        "9980 more like the 20 above (schema/hidden-character) are not listed: 10000 in all. Each says the same about another text. Put these right and run again to be shown the next.",
      source: "big.json",
    });
    expect(JSON.stringify(read).length).toBeLessThan(20_000);
  });

  it("counts each code apart, keeps the order, and leaves a short list as it was", () => {
    const one = (code: Diagnostic["code"], index: number, severity: Diagnostic["severity"]) =>
      ({ severity, code, message: `${code} ${index}` }) satisfies Diagnostic;
    const few = Array.from({ length: 20 }, (_, index) => one("schema/look-alike", index, "error"));
    const mixed = Array.from({ length: 50 }, (_, index) =>
      index % 2 === 0
        ? one("schema/mixed-script", index, "warning")
        : one("schema/not-normalized", index, index === 49 ? "error" : "warning"),
    );

    expect(fewest(few)).toEqual(few);
    expect(fewest(mixed).map((entry) => entry.message)).toEqual([
      ...mixed.slice(0, 40).map((entry) => entry.message),
      "5 more like the 20 above (schema/mixed-script) are not listed: 25 in all. Each says the same about another text.",
      "5 more like the 20 above (schema/not-normalized) are not listed: 25 in all. Each says the same about another text. Put these right and run again to be shown the next.",
    ]);
    // A count of warnings does not say to put them right and run again:
    // nothing stopped, so nobody is coming back to be shown the next.
    // As grave as the gravest of what it stands for.
    expect(
      fewest(mixed)
        .slice(-2)
        .map((entry) => entry.severity),
    ).toEqual(["warning", "error"]);
  });
});

describe("the title of a union's branch", () => {
  it("is asked about as any other text the schema has a form show", () => {
    const union: FieldShape = {
      kind: "union",
      labels: [`a${OVERRIDE}b`, undefined],
      variants: [options("x"), { kind: "array", of: text }],
    };

    expect(
      schemaTextDiagnostics(form([field(["read"], union)]))
        .map((entry) => entry.message)
        .join(" "),
    ).toContain("a branch's title");
  });
});
