import type { CharacterClass, Unseen } from "./characters.js";
import {
  PROSE_ALLOWS,
  TYPED_BLANKS,
  asDrawn,
  characterName,
  className,
  classOf,
  codePointLabel,
  holdsUnseen,
  legible,
  unseenIn,
} from "./characters.js";
import type { Diagnostic, DiagnosticCode } from "./diagnostics.js";
import type { FieldNode, FieldShape, FormIR, Message } from "./form-ir.js";

/**
 * What a schema's text may hold, asked of a schema once it has been read.
 *
 * Asked of the IR and not of a document, which is what lets one function
 * answer for every way a schema arrives: a JSON Schema file, a schema inside
 * an OpenAPI document and a Zod module are all read into the same `FormIR`,
 * and by then each piece of text is in the place that says what it is for.
 * That is the whole question. Text is one of two things here:
 *
 * - **A name.** A property's name, a file type. People type it: into a
 *   query, a column list, another schema, the code that calls the generated
 *   code. A character nobody can see in one is a name that cannot be typed
 *   back, so it is refused, with where it is, what it is and the way out,
 *   and nothing is written.
 * - **Data.** A label, a description, a message; and an option, a constant,
 *   a default, an example. Nobody types these into source: they are legible,
 *   stored and sent. Marks that cannot be seen have honest uses there
 *   (Persian is written with a zero-width non-joiner inside its words, Arabic
 *   and Hebrew text is full of direction marks, an emoji family is held
 *   together by joiners, French puts a no-break space before a colon), and a
 *   schema's options are as often in one of those languages as its labels
 *   are. So data is kept exactly as written, the emitters write those
 *   characters as escapes (see `characters.ts`), and the run says once where
 *   they are.
 *
 * Nothing is refused among data for what it looks like. Two names that
 * read as one are refused, because a name can be renamed for nothing. Two
 * options that are drawn alike are two values somebody may have stored, so
 * they are written as given and the run says which two: see `alikeValues`.
 */

// ---- One text -----------------------------------------------------------------

/** Where a name stands, for the one message about it. */
export type TextSite = Readonly<{
  /**
   * The place in words, as the message begins: `The property name "a"`. The
   * caller writes the text into it with `legible`, so that what cannot be
   * seen in the text can be seen in the message, and a text of any length
   * is a message of a readable one.
   */
  place: string;
  code: DiagnosticCode;
  path?: readonly string[] | undefined;
  /** The file it was read from. Takes `undefined`, so a caller hands on what it was given. */
  source?: string | undefined;
  /**
   * What to do about it, as a sentence, where the place has a better answer
   * than writing the name plainly. A property has one: its `title`.
   */
  wayOut?: string | undefined;
}>;

const named = (found: Unseen): string =>
  `${codePointLabel(found.codePoint)} (${characterName(found.codePoint, found.class)})`;

/** As many as a message can list and still be read. The count says how many there were. */
const MOST_LISTED = 6;

const listed = (found: readonly Unseen[]): string =>
  [
    ...found.slice(0, MOST_LISTED).map((entry) => `${named(entry)} at character ${entry.at}`),
    ...(found.length > MOST_LISTED ? [`and ${found.length - MOST_LISTED} more`] : []),
  ].join(", ");

const located = (site: Pick<TextSite, "path" | "source">): Partial<Diagnostic> => ({
  ...(site.path === undefined || site.path.length === 0 ? {} : { path: site.path }),
  ...(site.source === undefined ? {} : { source: site.source }),
});

const COMBINING_FIRST = /^\p{M}/u;

/**
 * The replacement character, U+FFFD: what a decoder writes where bytes were
 * not text in the encoding it was told. It is ink, a question mark in a
 * diamond, so it is not among what cannot be seen. In a name it is something
 * else again: proof that the name is not the one somebody wrote.
 */
const REPLACEMENT = String.fromCodePoint(0xfffd);

/**
 * A code point the Unicode of the running Node has given to no character.
 *
 * Nothing hides in one: it is drawn as a font's box for a missing glyph. It
 * is refused in a name for another reason. What is written from a name
 * depends on what its characters are: a column's name is split where a
 * lower-case letter meets a capital, a Rust identifier holds what Unicode
 * calls a letter. A code point this Node does not know is none of those
 * things here and a letter to a Node with a later Unicode (4,644 of them
 * between Unicode 16 and 17), so the same schema would name a column one
 * way on one machine and another way on the next. Refused, the difference
 * between two Nodes is that one writes and the other says why it does not,
 * and never that both write and disagree.
 *
 * In a value it is kept and written as itself: a value names nothing.
 */
const UNASSIGNED = /\p{Cn}/u;

/**
 * Whether a name is one `hiddenCharacters` has nothing to say about. For a
 * caller that has thousands of names and puts a place into words for each:
 * asked first, the words are only made for the name that needs them.
 */
export const isSoundName = (text: string): boolean =>
  !holdsUnseen(text) &&
  !COMBINING_FIRST.test(text) &&
  !text.includes(REPLACEMENT) &&
  !UNASSIGNED.test(text);

/**
 * What is wrong with a name: nothing, or the one error that names every
 * character in it that cannot be seen.
 *
 * The one function every reader asks: the three ways a schema is read ask it
 * through `schemaTextDiagnostics`, and whatever reads a name from somewhere
 * else (a project's config file, a flag, a keyword of the schema document)
 * asks it directly. So a zero-width space is the same refusal, in the same
 * words, wherever it was pasted.
 *
 * An error and not a repair. Taking the character out would be a guess at
 * what was meant, made in silence, about text that names somebody's column;
 * and the file it came from would still hold it, for the next tool.
 *
 * The advice says the way out before it says what probably happened. A name
 * in Persian has a zero-width non-joiner in it because that is how the word
 * is spelled, and "retype it" is no answer to that. The answer is that the
 * name and the words are two things: the property gets a name that can be
 * typed, and its `title` holds the words exactly, which is data and is kept.
 *
 * A name that begins with a combining mark is refused here too. Such a mark
 * is ink, but ink drawn on whatever stands before it, and before the first
 * character of a name stands a quotation mark, a dot or a bracket: nobody
 * can see where the name starts, or that it is not the empty one.
 *
 * And so is a name with the replacement character in it. Every file this
 * reads itself is read strictly, and one that is not UTF-8 is refused whole.
 * A Zod module's own imports are not read by this: the loader reads them,
 * leniently, and a file in another encoding arrives with U+FFFD wherever a
 * letter with an accent was. As a value that is at least what it shows. As
 * a name it would become a column and a property called something nobody
 * wrote, in a dozen files, without a word.
 *
 * And so is a name with a code point this Node's Unicode does not have: see
 * `UNASSIGNED`.
 */
export const hiddenCharacters = (text: string, site: TextSite): readonly Diagnostic[] => {
  if (isSoundName(text)) return [];

  const found = unseenIn(text);
  const them = found.length === 1 ? "that character" : "those characters";
  const mark = COMBINING_FIRST.test(text) ? (text.codePointAt(0) ?? 0) : undefined;
  const replaced = [...text].indexOf(REPLACEMENT);
  const unknown = [...text].flatMap((character, index) =>
    UNASSIGNED.test(character)
      ? [`${codePointLabel(character.codePointAt(0) ?? 0)} at character ${index + 1}`]
      : [],
  );

  if (found.length === 0 && replaced < 0 && unknown.length > 0) {
    const [it, letters] = unknown.length === 1 ? ["it", "a letter"] : ["them", "letters"];

    return [
      {
        severity: "error",
        code: site.code,
        message: `${site.place} holds ${unknown.length === 1 ? "a code point" : `${unknown.length} code points`} that the Unicode this Node carries has no character for: ${[
          ...unknown.slice(0, MOST_LISTED),
          ...(unknown.length > MOST_LISTED ? [`and ${unknown.length - MOST_LISTED} more`] : []),
        ].join(
          ", ",
        )}. A newer Node may know ${it} as ${letters}, and what is written from a name (a column, a file, an identifier) depends on what its characters are, so the same schema would be written differently by two versions of Node. Nothing was written. ${site.wayOut ?? `Write the name without ${it}.`} Or run formation with a Node whose Unicode has ${it}, on every machine that generates this project.`,
        ...located(site),
      },
    ];
  }

  if (found.length === 0 && replaced >= 0) {
    return [
      {
        severity: "error",
        code: site.code,
        message: `${site.place} holds the replacement character, U+FFFD, at character ${replaced + 1}. That is what is written in place of bytes that were not text in the encoding a file was read in, so this is not the name somebody wrote: a file it came from, or one that file imports, is not saved as UTF-8. Nothing was written. Save that file as UTF-8 and run again.`,
        ...located(site),
      },
    ];
  }

  return found.length > 0
    ? [
        {
          severity: "error",
          code: site.code,
          message: `${site.place} holds ${found.length === 1 ? "a character" : `${found.length} characters`} that cannot be seen, or cannot be told from a plain space: ${listed(found)}. A name is typed by people and compared exactly, so nothing was written. ${site.wayOut ?? `Write it without ${them}.`} Where ${found.length === 1 ? "the character was" : "the characters were"} not meant: text like this has often been pasted, or marked by the tool that wrote it, and typing the name by hand leaves ${found.length === 1 ? "it" : "them"} out.`,
          ...located(site),
        },
      ]
    : mark !== undefined
      ? [
          {
            severity: "error",
            code: site.code,
            message: `${site.place} begins with a combining mark, ${codePointLabel(mark)}. Such a mark is drawn on the character before it, and before the first character of a name there is only whatever the name happens to be written after, so nobody can see where this name starts. Nothing was written. ${site.wayOut ?? "Begin it with a letter."}`,
            ...located(site),
          },
        ]
      : [];
};

// ---- Two forms of one text ----------------------------------------------------

const quoted = (text: string): string => `"${legible(text)}"`;

const dotted = (path: readonly string[]): string => quoted(path.join("."));

/** A field as a message names it, or the schema itself for what belongs to no field. */
const ofField = (path: readonly string[]): string =>
  path.length === 0 ? "the schema" : dotted(path);

/**
 * Half of a surrogate pair, in text that is data. The one character data
 * may not hold, and it is not a character.
 *
 * Everything else that cannot be seen is kept in data and written as an
 * escape. This cannot be kept, because there is nowhere to keep it: a file
 * in UTF-8 has no bytes for it, Postgres refuses it in any spelling, and a
 * Rust string literal with it does not compile. Each of those would put
 * U+FFFD in its place, or fail, later and without saying why. It reaches a
 * schema one way only, as an escape in JSON whose other half is missing,
 * which is a mistake every time.
 */
const unpaired = (
  text: string,
  // Asked for only when there is something to say: see `isSoundName`.
  place: () => string,
  path: readonly string[],
  source: string | undefined,
): readonly Diagnostic[] => {
  const found = unseenIn(text).filter((entry) => entry.class === "surrogate");

  return found.length === 0
    ? []
    : [
        {
          severity: "error",
          code: "schema/hidden-character",
          message: `${place()} holds ${found.length === 1 ? "half of a surrogate pair" : `${found.length} halves of surrogate pairs`}: ${[
            ...found
              .slice(0, MOST_LISTED)
              .map((entry) => `${codePointLabel(entry.codePoint)} at character ${entry.at}`),
            ...(found.length > MOST_LISTED ? [`and ${found.length - MOST_LISTED} more`] : []),
          ].join(
            ", ",
          )}. That is not a character. No file in UTF-8, no column in Postgres and no string in Rust can hold it, and each would put another character in its place without a word, so nothing was written. It can only have been written as an escape whose other half is missing: write the character that was meant.`,
          ...located({ path, source }),
        },
      ];
};

const PLAIN = /^[\x20-\x7e]*$/;

/**
 * As long, in UTF-16 units, as a text may be and still be put into a normal
 * form. A longer name is compared as it is written, and a value that is
 * longer once it is drawn (`drawnOf`) is compared with nothing: past this
 * bound a pair is not judged.
 *
 * `String.prototype.normalize` reorders a run of combining marks by sorting
 * it, and takes time in the square of the run's length: one letter followed
 * by two hundred thousand marks, which is a schema of 400 KB that anything
 * able to send a schema can send, took twelve seconds as an option and
 * twenty-five as a name. No name and no option a person reads is a thousand
 * characters long, so nothing honest is compared differently for this, and
 * a look-alike made of a thousand characters is not one anybody is deceived
 * by at a glance.
 */
const MOST_NORMALIZED = 1024;

const normal = (text: string, form: "NFC" | "NFKC"): string =>
  text.length > MOST_NORMALIZED ? text : text.normalize(form);

/**
 * How two names are said to read as one. A name cannot hold what cannot be
 * seen (it was refused before it got here), so all that is left to set
 * aside is Unicode's compatibility forms (NFKC): a ligature is its letters,
 * a full-width letter the plain one, a superscript two a two. Two property
 * names that differ only so are one name to whoever types them, and the way
 * out costs nothing: rename one. So two such names are refused
 * (`lookAlikes`).
 *
 * Case is not set aside. This once folded case as well, and it was wrong
 * twice over. It refused honest pairs nobody mistakes for one another: an
 * upper-case and a lower-case option in French, a German word with a sharp
 * s beside the one with two, a Turkish dotless i beside a dotted one. And
 * it could not be applied evenly, since two ASCII names that differ in case
 * have always generated and must go on doing so.
 *
 * What is not judged, of names or of values: letters and punctuation of
 * different scripts or blocks that are drawn alike. A Cyrillic word that
 * looks like a Latin one, a hyphen-minus beside a hyphen (U+2010). That
 * needs Unicode's table of confusable characters; see `mixedScripts`.
 */
const NAMES_READ_AS_ONE = "they are equal once Unicode's compatibility forms are set aside (NFKC)";

/** A value made of nothing but what a keyboard types: plain, whatever its spacing. */
const TYPED = /^[\t\n\r\x20-\x7e]*$/;

/** Plain ASCII with nothing at either end and no two spaces together: a value that is drawn exactly as it is written, and is its own key. */
const TIDY = /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/;

const VALUES_DRAWN_ALIKE =
  "with what leaves no mark taken out, every blank read as one space and none counted at either end, they are equal in Unicode's normal form (NFC)";

/** As many code points as a message spells out before it stops. */
const MOST_SPELLED = 16;

/** A text by its code points, which is the one way to show how two that look alike differ. */
const spelled = (text: string): string => {
  const points = [...text.slice(0, MOST_SPELLED * 2 + 2)].map((character) =>
    codePointLabel(character.codePointAt(0) ?? 0),
  );

  return [...points.slice(0, MOST_SPELLED), ...(points.length > MOST_SPELLED ? ["..."] : [])].join(
    " ",
  );
};

/** What kind of text stands side by side with others of its kind. */
type KinKind = "name" | "file-type" | "option" | "tag";

/**
 * Texts that stand side by side, and so can be taken for one another: the
 * names of one object's properties, the options of one enum, the values that
 * tell the variants of one union apart.
 */
type Kin = Readonly<{
  kind: KinKind;
  /** The field they belong to: the object whose properties they name, the enum they are options of. */
  owner: readonly string[];
  members: readonly Readonly<{ text: string; path: readonly string[] }>[];
}>;

/**
 * Which of the things a text can be a kind is:
 *
 * - `name`: typed by people and compared exactly, so refused when it holds
 *   what cannot be seen;
 * - `data`: kept as it is, and told of in the one warning;
 * - `data-seen-elsewhere`: data that is also a member of another kind,
 *   where each text is asked about. A discriminator value is an option of
 *   its own variant's field, and is here a second time only to be compared
 *   with the other variants' values. Asking about it here as well said
 *   everything about it twice.
 */
type Held = "name" | "data" | "data-seen-elsewhere";

/**
 * What each kind is called, one and several, and which of the things a text
 * can be it is. A `Record` over the kinds, so that one added without its
 * words, or without saying how it is held, does not compile.
 */
const KINDS: Readonly<Record<KinKind, Readonly<{ one: string; many: string; held: Held }>>> = {
  name: { one: "property name", many: "property names", held: "name" },
  "file-type": { one: "file type", many: "file types", held: "name" },
  option: { one: "option", many: "options", held: "data" },
  tag: {
    one: "discriminator value",
    many: "discriminator values",
    held: "data-seen-elsewhere",
  },
};

/** One of them as a message begins with it: `The property name "a.b"`, `The option "x" of "a"`. */
const placeOf = (kin: Kin, member: Kin["members"][number]): string =>
  kin.kind === "name"
    ? `The ${KINDS[kin.kind].one} ${dotted(member.path)}`
    : `The ${KINDS[kin.kind].one} ${quoted(member.text)} of ${ofField(kin.owner)}`;

/**
 * What is given, in the groups its members fall into by a key, and only the
 * groups of more than one.
 *
 * One pass, each put straight into its group. Comparing every name with
 * every other took seconds for a schema of thousands of them, which a
 * schema in Japanese or Russian may well be.
 */
const grouped = <T>(
  entries: readonly T[],
  keyOf: (entry: T) => string,
): readonly (readonly T[])[] =>
  [
    ...entries
      .reduce((groups, entry) => {
        const key = keyOf(entry);
        const group = groups.get(key);

        if (group === undefined) groups.set(key, [entry]);
        else group.push(entry);

        return groups;
      }, new Map<string, T[]>())
      .values(),
  ].filter((group) => group.length > 1);

/** Sibling names that are different texts and read as one, as the groups they fall into. */
const alikeNames = (texts: readonly string[]): readonly (readonly string[])[] => {
  const distinct = [...new Set(texts)];

  // Most schemas are plain ASCII from end to end, where two different names
  // are never one to the eye: they are answered here, before anything is
  // put into its form.
  return distinct.every((text) => PLAIN.test(text))
    ? []
    : grouped(distinct, (text) => (PLAIN.test(text) ? text : normal(text, "NFKC")));
};

/** As many of a group as a message spells out. A group is nearly always two. */
const MOST_ALIKE = 4;

/** Where names stand side by side, for the one message about those of them that read as one. */
export type AlikeSite = Readonly<{
  /** What they are, several of them: `property names`, `entries`. */
  many: string;
  /** What they are all of, as the message says it: `"status"`, `the schema`. */
  of: string;
  /** What comes of it and what to do, as sentences that end the message. */
  then: string;
  code: DiagnosticCode;
  path?: readonly string[] | undefined;
  source?: string | undefined;
}>;

/** A group of texts as a message spells each out: `"a" is U+0061; "b" is U+0062`. */
const eachSpelled = (told: readonly string[]): string =>
  told
    .map((entry) => `${quoted(entry)} is ${entry === "" ? "no character at all" : spelled(entry)}`)
    .join("; ");

/**
 * The refusal of every group of names, among those given, that are
 * different and read as one. The one function that asks, for a schema's
 * property names and for whatever else is a name listed beside others (the
 * roles in a project's config file).
 */
export const lookAlikes = (texts: readonly string[], site: AlikeSite): readonly Diagnostic[] =>
  alikeNames(texts).map((group) => {
    const told = group.slice(0, MOST_ALIKE);
    const more = group.length > told.length ? ` and ${group.length - told.length} more` : "";

    return {
      severity: "error",
      code: site.code,
      message: `${told.map(quoted).join(" and ")}${more} are ${group.length === 2 ? "two" : group.length} ${site.many} of ${site.of} that read as one and are not: ${NAMES_READ_AS_ONE}, and different as written (${eachSpelled(told)}). ${site.then}`,
      ...located(site),
    };
  });

/**
 * Whether a value is plain: nothing in it but what is drawn and the blanks
 * a keyboard types (a space, a tab, a line break), and already in Unicode's
 * normal form NFC.
 *
 * Asked of every option of every schema, so it is asked cheaply: one pass
 * for what cannot be seen, and `normalize`, which hands back a text that is
 * in the form already without building another. A text too long to be put
 * into a form is measured as it is drawn, as `drawnOf` measures it, and is
 * plain where it is still too long: it is compared with nothing either way.
 */
const isPlain = (text: string): boolean => {
  if (TYPED.test(text)) return true;
  if (holdsUnseen(text, TYPED_BLANKS)) return false;

  const measured = text.length > MOST_NORMALIZED ? asDrawn(text) : text;

  return measured.length > MOST_NORMALIZED || measured.normalize("NFC") === measured;
};

/** A value as it is compared: what is seen of it, and whether it is plain. */
type Drawn = Readonly<{ text: string; key: string; plain: boolean }>;

/**
 * A value as it is compared with its siblings, or nothing for one that is
 * too long to be.
 *
 * The key is what a reader sees of the value (`asDrawn`), in Unicode's
 * normal form NFC and not NFKC: a compatibility form is visibly different
 * text, and `m2` beside a superscript two, a trade mark sign beside "TM",
 * a half-width kana beside a full-width one are pairs of honest values.
 *
 * Drawn first, and only then measured. Drawing is linear, and what it takes
 * out is what somebody would pad a value with to get past the bound: a
 * thousand zero-width spaces after `admin` is `admin`, five characters.
 * What is still longer than the bound is not put into a normal form (see
 * `MOST_NORMALIZED`), has no key, and is compared with nothing.
 */
const drawnOf = (text: string, plain: boolean): readonly Drawn[] => {
  if (TIDY.test(text)) return [{ text, key: text, plain }];

  const drawn = asDrawn(text);

  return drawn.length > MOST_NORMALIZED ? [] : [{ text, key: drawn.normalize("NFC"), plain }];
};

/**
 * Sibling values that are different and drawn alike, as the groups they
 * fall into: every group that holds a value which is not plain.
 *
 * Two plain values are never compared. `a b` beside the same with two
 * spaces, `admin` beside `admin` and a space, a paragraph beside the same
 * words on one line: each is what its author typed and can see, a schema on
 * disk has had them for years, and the generated code tells them apart as
 * it always did. Whether two such values ought to be two is the schema's
 * business. So a schema of plain text gets nothing from this, and costs
 * next to nothing: where no sibling is other than plain, nothing is drawn
 * and no key is made at all (forty thousand options of a thousand
 * characters took twenty-two seconds when each was).
 *
 * A value with nothing to see in it has the empty key, and is compared like
 * any other: an option that is one zero-width space reads as the empty
 * option beside it, and as the option that is one word joiner.
 */
const alikeValueGroups = (texts: readonly string[]): readonly (readonly string[])[] => {
  const distinct = [...new Set(texts)];
  const plain = distinct.map(isPlain);

  return plain.every((is) => is)
    ? []
    : grouped(
        distinct.flatMap((text, at) => drawnOf(text, plain[at] === true)),
        (entry) => entry.key,
      )
        .filter((group) => group.some((entry) => !entry.plain))
        .map((group) => group.map((entry) => entry.text));
};

/** Where values stand side by side, for the one message about those of them that are drawn alike. */
export type ValuesSite = Readonly<{
  /** What they are, several of them: `options`, `keys of the discriminator's mapping`. */
  many: string;
  /** What they are all of, as the message says it: `"status"`. */
  of: string;
  path?: readonly string[] | undefined;
  source?: string | undefined;
}>;

/**
 * A diagnostic with the texts of the schema it is about. The texts are for
 * the one line that counts what a cap leaves out (`fewest`), which has to
 * be able to say what was in them.
 */
export type Told = Readonly<{ diagnostic: Diagnostic; texts: readonly string[] }>;

/**
 * The warning about every group of values, among those given, that are
 * different and drawn alike: two options of one enum, the values two
 * variants of one union are told apart by, two keys of a discriminator's
 * mapping.
 *
 * A warning, and both are written as given. It was a refusal for three
 * rounds, by three keys, and each was wrong in one direction or the other:
 * the first refused `m2` beside a superscript two, the second let `admin`
 * through beside `admin` and a blank braille cell, the third refused
 * `a b` beside the same with two spaces. No key is right both ways as an
 * error, because the way out of an error here is to change a value, and a
 * value is stored: rows hold it, other systems send it. A name is renamed
 * for nothing, which is why two names that read as one are still refused.
 *
 * A code of its own (`schema/look-alike-values`): one code is one severity.
 */
export const alikeValues = (texts: readonly string[], site: ValuesSite): readonly Told[] =>
  alikeValueGroups(texts).map((group) => {
    const told = group.slice(0, MOST_ALIKE);
    const more = group.length > told.length ? ` and ${group.length - told.length} more` : "";
    const [count, each] =
      group.length === 2 ? ["two", "Both are"] : [String(group.length), "Each is"];

    return {
      diagnostic: {
        severity: "warning",
        code: "schema/look-alike-values",
        message: `${told.map(quoted).join(" and ")}${more} are ${count} ${site.many} of ${site.of} that are different values and are drawn alike: ${VALUES_DRAWN_ALIKE}, and they differ as written (${eachSpelled(told)}). ${each} written as given, and they stay ${count} values: whatever sends one has to send it character for character. If one of them was not meant, take it out of the schema.`,
        ...located(site),
      },
      texts: group,
    };
  });

/**
 * A name that is not in Unicode's normal form NFC.
 *
 * `e` followed by a combining acute accent draws as the one letter and is
 * two code points, and the same name spelled the other way is one. Read from
 * the screen and typed into a query or another schema, it may not match the
 * one here, and nothing shows why.
 *
 * A warning, and the name is written as it stands. It was an error once, on
 * the claim that NFC is "what a keyboard types", which is not so: macOS file
 * names are decomposed, Vietnamese and Korean input methods differ, and a
 * name in an Indic script can have no composed form at all. Which spelling
 * the rest of somebody's system uses is theirs to know. And only of names:
 * an option is data, and stored as it was given.
 */
export const notNormalized = (
  text: string,
  place: string,
  path: readonly string[],
  source: string | undefined,
): readonly Diagnostic[] => {
  // Not asked of a name too long to put into a normal form in good time:
  // see `MOST_NORMALIZED`.
  const composed = normal(text, "NFC");
  const [written, wanted] = [[...text], [...composed]];
  const at = written.findIndex((character, index) => character !== wanted[index]);

  return composed === text
    ? []
    : [
        {
          severity: "warning",
          code: "schema/not-normalized",
          message: `${place} is not in Unicode's normal form NFC: from character ${at + 1} it is ${spelled(written.slice(at).join(""))}, where the NFC spelling is ${spelled(wanted.slice(at).join(""))}. The two spellings draw alike and do not compare equal, so the name typed somewhere else may not be this one. It is written as it stands. The NFC spelling is ${quoted(composed)}.`,
          ...located({ path, source }),
        },
      ];
};

/**
 * What to do about a property's name that cannot be typed. See
 * `hiddenCharacters` for why this comes before anything about pasting.
 */
const PROPERTY_WAY_OUT =
  'Give the property a plain name, and put the text as it is written in its "title": a title is data, and is kept exactly.';

/** The refusal of each member of a kind that is a name, in the members' order; empty for one that is sound. */
const hiddenOf = (kin: Kin, source: string | undefined): readonly (readonly Diagnostic[])[] =>
  kin.members.map((member): readonly Diagnostic[] => {
    // No `default` arm: a way of holding text added above has to say here
    // what it is refused for.
    switch (KINDS[kin.kind].held) {
      case "name":
        return isSoundName(member.text)
          ? []
          : hiddenCharacters(member.text, {
              place: placeOf(kin, member),
              code: "schema/hidden-character",
              path: member.path,
              source,
              ...(kin.kind === "name" ? { wayOut: PROPERTY_WAY_OUT } : {}),
            });
      case "data":
        return unpaired(member.text, () => placeOf(kin, member), member.path, source);
      case "data-seen-elsewhere":
        return [];
    }
  });

/**
 * Everything that stops a run about texts that stand side by side, each
 * text spoken of once:
 *
 * - a name with a character that cannot be seen is told that;
 * - of the rest, those that read as one another are named together.
 *
 * In that order because the first is the better thing to hear when both
 * apply: a name with a zero-width space in it reads as the one without, and
 * what its author needs told is that the character is there.
 */
const kinRefusals = (kin: Kin, source: string | undefined): readonly Diagnostic[] => {
  const hidden = hiddenOf(kin, source);
  const sound = kin.members.filter((_, at) => (hidden[at] ?? []).length === 0);

  return [
    ...hidden.flat(),
    // Only names. Values that are drawn alike are written, and told of
    // beside what was written: see `alikeValues`.
    ...(KINDS[kin.kind].held === "name"
      ? lookAlikes(
          sound.map((member) => member.text),
          {
            many: KINDS[kin.kind].many,
            of: ofField(kin.owner),
            then: "Generated code would hold both, and nobody reading it could tell which was which, so nothing was written. Rename one of them, or take it out.",
            code: "schema/look-alike",
            path: kin.owner,
            source,
          },
        )
      : []),
  ];
};

/**
 * The alphabets whose letters are drawn like Latin ones often enough to be
 * taken for them. A `Record` so that each has its name for the message.
 */
const LATIN_LIKE: Readonly<Record<"Cyrillic" | "Greek", RegExp>> = {
  Cyrillic: /^\p{Script=Cyrillic}$/u,
  Greek: /^\p{Script=Greek}$/u,
};

const LATIN = /\p{Script=Latin}/u;

/**
 * A property's name with Latin letters and Cyrillic or Greek ones in one
 * word: `admin` with a Cyrillic first letter.
 *
 * A warning, and only that. Nothing here can prove intent: a name may mix
 * alphabets and mean to, and the commoner trouble, a whole word in another
 * alphabet that draws like a Latin one, mixes nothing and is not seen by
 * this at all. Telling such a word from the Latin word it looks like is a
 * confusables check, which needs Unicode's table of which characters are
 * drawn alike. JavaScript has no such table and this takes no dependency
 * for one, so this is not that check and does not claim to be. It is the
 * one case that can be seen without a table: two alphabets inside one word
 * is rare in honest names and is what a substituted letter looks like.
 */
const mixedScripts = (
  name: string,
  path: readonly string[],
  source: string | undefined,
): readonly Diagnostic[] => {
  const foreign = (name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .filter((word) => LATIN.test(word))
    .flatMap((word) =>
      [...word].flatMap((letter) =>
        Object.entries(LATIN_LIKE).flatMap(([script, pattern]) =>
          pattern.test(letter) ? [{ letter, script }] : [],
        ),
      ),
    );
  const scripts = foreign
    .map((entry) => entry.script)
    .filter((script, at, all) => all.indexOf(script) === at);

  return foreign.length === 0
    ? []
    : [
        {
          severity: "warning",
          code: "schema/mixed-script",
          message: `The property name ${dotted(path)} has Latin letters and ${scripts.join(" and ")} ones in one word: ${foreign
            .slice(0, MOST_LISTED)
            .map(
              (entry) =>
                `"${entry.letter}" is ${entry.script} (${codePointLabel(entry.letter.codePointAt(0) ?? 0)})`,
            )
            .join(
              ", ",
            )}. Some letters of those alphabets are drawn exactly like Latin ones, so this may not be the name it looks like. It is written as it stands. If it was not meant, retype the name.`,
          ...located({ path, source }),
        },
      ];
};

// ---- Every text of a schema ---------------------------------------------------

/** A piece of a schema's text, or several that stand together, with the kind of place it is. */
type Site =
  /** Names or values side by side. */
  | Readonly<{ kind: "kin"; kin: Kin }>
  /** One text that is data: legible, stored or sent, and never typed as a name. */
  | Readonly<{ kind: "data"; text: string; of: string; path: readonly string[] }>;

/** Every string inside a value, keys among them: what a default or an example is made of. */
const stringsIn = (value: unknown): readonly string[] =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? (value as readonly unknown[]).flatMap(stringsIn)
      : typeof value === "object" && value !== null
        ? Object.entries(value).flatMap(([key, held]) => [key, ...stringsIn(held)])
        : [];

const messageOf = (message: Message | undefined): readonly string[] =>
  // Only what the schema's author wrote. A message made up here is this
  // generator's own words, which hold nothing but what is typed in its source.
  message === undefined || !message.authored ? [] : [message.text];

const lastOf = (path: readonly string[]): string => path[path.length - 1] ?? "";

const optionsOf = (shape: FieldShape): readonly string[] =>
  shape.kind === "enum"
    ? shape.options.flatMap((option) => (typeof option.value === "string" ? [option.value] : []))
    : [];

/**
 * The values that tell the variants of one union apart, every variant's
 * together.
 *
 * Each variant holds its own as an enum of one option, which is compared
 * with nothing there. They are siblings all the same, and the ones a look
 * alike does the most with: a value that reads as another variant's sends a
 * document down the wrong arm of every generated `switch`.
 */
const tagsOf = (
  shape: Extract<FieldShape, { kind: "union" }>,
  path: readonly string[],
): readonly Site[] =>
  shape.discriminator === undefined
    ? []
    : [
        {
          kind: "kin",
          kin: {
            kind: "tag",
            owner: path,
            members: shape.variants
              .flatMap((variant) => (variant.kind === "object" ? variant.fields : []))
              .filter((field) => lastOf(field.path) === shape.discriminator)
              .flatMap((field) => optionsOf(field.shape))
              .map((text) => ({ text, path })),
          },
        },
      ];

// No `default` arm: a new kind of field has to say what text it holds, or
// this fails to compile and a place a schema's text reaches goes unasked.
const shapeSites = (shape: FieldShape, path: readonly string[]): readonly Site[] => {
  const data = (of: string, texts: readonly string[]): readonly Site[] =>
    texts.map((text) => ({ kind: "data", text, of, path }));
  const kin = (kind: KinKind, texts: readonly string[]): Site => ({
    kind: "kin",
    kin: { kind, owner: path, members: texts.map((text) => ({ text, path })) },
  });

  switch (shape.kind) {
    case "string":
      return [
        ...data("a message", [
          ...messageOf(shape.min?.message),
          ...messageOf(shape.max?.message),
          ...messageOf(shape.pattern?.message),
        ]),
        // A pattern is matched and not compared, and may mean to match one of
        // these characters, so it is kept and escaped as all data is. Whoever
        // writes one has the escape a regular expression gives them for it.
        ...(shape.pattern === undefined ? [] : data("the pattern", [shape.pattern.value])),
      ];
    case "number":
    case "date":
      return data("a message", [
        ...messageOf(shape.min?.message),
        ...messageOf(shape.max?.message),
      ]);
    case "enum":
      return [
        kin("option", optionsOf(shape)),
        ...data(
          "an option's label",
          // Only a label that says something of its own. One that is the
          // option, which is what a schema that gives no labels gets, is the
          // text just asked about: asked again, a fault in it was told twice.
          shape.options
            .filter((option) => option.label !== option.value)
            .map((option) => option.label),
        ),
        ...data("a message", messageOf(shape.message)),
      ];
    case "file":
      return [kin("file-type", shape.accept ?? [])];
    case "array":
      return [
        ...data("a message", [...messageOf(shape.min?.message), ...messageOf(shape.max?.message)]),
        ...shapeSites(shape.of, path),
      ];
    case "object":
      return fieldSites(shape.fields, path);
    case "union":
      // Each variant's fields are siblings of one another and not of another
      // variant's: two variants are meant to have a field of one name. What
      // is compared across them is the value that says which one it is.
      return [
        ...tagsOf(shape, path),
        // What the picker calls each branch, where the schema gives it a title.
        ...data(
          "a branch's title",
          (shape.labels ?? []).filter((label) => label !== undefined),
        ),
        ...shape.variants.flatMap((variant) => shapeSites(variant, path)),
      ];
    case "boolean":
      return [];
    case "unsupported":
      // The reason quotes the schema (a `type` nobody knows, a `$ref` that
      // leads nowhere), so it is the schema's text and not this generator's.
      // It is not asked about here, since whatever it quotes was not read as
      // anything; what matters is that whoever writes it into a file or a
      // message does so as they write any other text of the schema.
      return [];
  }
};

const fieldSites = (fields: readonly FieldNode[], owner: readonly string[]): readonly Site[] => [
  {
    kind: "kin",
    kin: {
      kind: "name",
      owner,
      members: fields.map((field) => ({ text: lastOf(field.path), path: field.path })),
    },
  },
  ...fields.flatMap((field): readonly Site[] => [
    { kind: "data", text: field.label, of: "the label", path: field.path },
    ...(field.description === undefined
      ? []
      : [
          {
            kind: "data" as const,
            text: field.description,
            of: "the description",
            path: field.path,
          },
        ]),
    ...stringsIn(field.defaultValue).map((text): Site => ({
      kind: "data",
      text,
      of: "the default",
      path: field.path,
    })),
    ...(field.examples ?? [])
      .flatMap(stringsIn)
      .map((text): Site => ({ kind: "data", text, of: "an example", path: field.path })),
    ...shapeSites(field.shape, field.path),
  ]),
];

const formSites = (form: FormIR): readonly Site[] => [
  ...(form.description === undefined
    ? []
    : [{ kind: "data" as const, text: form.description, of: "the description", path: [] }]),
  ...(form.examples ?? [])
    .flatMap(stringsIn)
    .map((text): Site => ({ kind: "data", text, of: "an example", path: [] })),
  ...fieldSites(form.fields, []),
];

const capitalized = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

// No `default` arm: a kind of place added above has to be judged here.
const refusals = (site: Site, source: string | undefined): readonly Diagnostic[] => {
  switch (site.kind) {
    case "kin":
      return kinRefusals(site.kin, source);
    case "data":
      return unpaired(
        site.text,
        () => `${capitalized(site.of)} of ${ofField(site.path)}, ${quoted(site.text)},`,
        site.path,
        source,
      );
  }
};

const cautions = (site: Site, source: string | undefined): readonly Told[] => {
  if (site.kind !== "kin") return [];

  const { kin } = site;

  // No `default` arm: a kind of text that stands beside others has to say
  // here what is said of it once it has been written.
  switch (kin.kind) {
    case "name":
      // Only a property's name is looked at for two alphabets and for its
      // form. An option is data and stored as given, and is as often a unit
      // or a symbol (a micro sign before a Latin "m", an omega after a "k")
      // as a word; a warning on every one of those would teach people to
      // stop reading warnings.
      return kin.members.flatMap((member) =>
        // Neither is ever true of plain ASCII, which most names are.
        PLAIN.test(member.text)
          ? []
          : [
              ...notNormalized(member.text, placeOf(kin, member), member.path, source),
              ...mixedScripts(member.text, member.path, source),
            ].map((diagnostic) => ({ diagnostic, texts: [member.text] })),
      );
    case "file-type":
      return [];
    case "option":
    case "tag":
      return alikeValues(
        kin.members.map((member) => member.text),
        { many: KINDS[kin.kind].many, of: ofField(kin.owner), path: kin.owner, source },
      );
  }
};

type Kept = Readonly<{ where: string; found: readonly Unseen[] }>;

/**
 * Where data holds what cannot be seen. A line break and a tab are not
 * counted anywhere: a description has paragraphs, a default may be one, and
 * both are written by every language's own escape for them without anybody
 * needing told.
 */
const keptIn = (sites: readonly Site[]): readonly Kept[] =>
  sites
    .flatMap((site): readonly Readonly<{ text: string; where: string }>[] => {
      switch (site.kind) {
        case "data":
          return [{ text: site.text, where: `${site.of} of ${ofField(site.path)}` }];
        case "kin":
          // Only what is data and is asked about here: a name with such a
          // character was refused, and a discriminator value is listed as
          // the option it also is.
          return KINDS[site.kin.kind].held === "data"
            ? site.kin.members.map((member) => ({
                text: member.text,
                where: `an option of ${ofField(site.kin.owner)}`,
              }))
            : [];
      }
    })
    .flatMap((entry) => {
      const found = unseenIn(entry.text, PROSE_ALLOWS);

      return found.length === 0 ? [] : [{ where: entry.where, found }];
    });

/**
 * How much each class matters to somebody reading a warning, least number
 * first. A mark that turns the reading round is how a line of code is made
 * to show one thing and say another; a control can do as much to a terminal;
 * an invisible character changes what a value is and shows nothing; a blank
 * that is not the space is, nearly always, French or Japanese.
 *
 * A `Record` over the classes, so one added has to be given its place.
 */
const GRAVITY: Readonly<Record<CharacterClass, number>> = {
  bidi: 0,
  control: 2,
  surrogate: 2,
  invisible: 3,
  noncharacter: 4,
  "private-use": 4,
  "odd-space": 5,
};

/** Whether a code point is a tag character (U+E0000 to U+E007F). */
const isTag = (codePoint: number): boolean => codePoint >= 0xe0000 && codePoint <= 0xe007f;

/**
 * How much one character matters: its class's place, but for a tag
 * character, which is graver than its class. By its category it is one more
 * invisible character, and what it does is spell ASCII nobody sees, which is
 * how a word is carried in a value unread. It comes straight after the
 * marks that turn the reading round, the place left for it above.
 *
 * It was sorted with the invisible ones by number once, and its numbers are
 * the highest there are: forty labels with a soft hyphen or a selector used
 * up everything a warning names, and an option with a hidden word in it was
 * "and 16 others".
 */
const gravityOf = (entry: Unseen): number => (isTag(entry.codePoint) ? 1 : GRAVITY[entry.class]);

const gravest = (found: readonly Unseen[]): number => Math.min(...found.map(gravityOf));

/** Each distinct character of some, the gravest first and then by number. */
const distinctOf = (found: readonly Unseen[]): readonly Unseen[] =>
  [...new Map(found.map((entry) => [entry.codePoint, entry])).values()].sort(
    (one, other) => gravityOf(one) - gravityOf(other) || one.codePoint - other.codePoint,
  );

const sorts = (found: readonly Unseen[]): string => {
  const all = distinctOf(found).map(
    (entry) => `${codePointLabel(entry.codePoint)} ${characterName(entry.codePoint, entry.class)}`,
  );

  return [
    ...all.slice(0, MOST_LISTED),
    ...(all.length > MOST_LISTED ? [`and ${all.length - MOST_LISTED} more kinds`] : []),
  ].join(", ");
};

/** As many places as the one warning names before it sums up the rest. */
const MOST_PLACES = 8;

/** As many distinct code points as the summary of the rest names. */
const MOST_POINTS = 24;

/**
 * What the places that are not named hold, between them: how many hold each
 * class, and every distinct code point found in them.
 *
 * "And 40 more" was all this said once, and it hid whatever was in the
 * forty. The count by class says whether any of them is a direction mark,
 * and the code points say which characters, so nothing a reader would want
 * to look for is only a number.
 */
const summed = (rest: readonly Kept[]): string => {
  const classes = [...new Set(rest.flatMap((entry) => entry.found.map((one) => one.class)))].sort(
    (one, other) => GRAVITY[one] - GRAVITY[other],
  );
  const counts = classes.map((name) => {
    const holding = rest.filter((entry) => entry.found.some((one) => one.class === name)).length;

    return `${holding} with ${/^[aeiou]/.test(className(name)) ? "an" : "a"} ${className(name)}`;
  });
  const points = distinctOf(rest.flatMap((entry) => entry.found));

  return `and ${rest.length} more (${counts.join(", ")}; the characters in them are ${[
    ...points.slice(0, MOST_POINTS).map((entry) => codePointLabel(entry.codePoint)),
    ...(points.length > MOST_POINTS ? [`and ${points.length - MOST_POINTS} others`] : []),
  ].join(", ")})`;
};

/**
 * The one warning about data: where a schema's text holds characters that
 * cannot be seen. One for the whole schema and not one for each, by the rule
 * `schema/blank-allowed` follows: a schema in Arabic has such a mark in
 * every label, and forty warnings that say one thing are not read.
 *
 * The places are named gravest first and not in the schema's order. Eight
 * labels with a no-break space, which is what a French schema has, must not
 * be able to push one option with a direction override out of what is named.
 */
const keptWarning = (kept: readonly Kept[], source: string | undefined): readonly Diagnostic[] => {
  // The sort is stable, so places of one gravity stay in the schema's order.
  const ordered = [...kept].sort((one, other) => gravest(one.found) - gravest(other.found));

  return kept.length === 0
    ? []
    : [
        {
          severity: "warning",
          code: "schema/text-escaped",
          message: `${kept.length === 1 ? "One piece" : `${kept.length} pieces`} of the schema's text ${kept.length === 1 ? "holds" : "hold"} characters that cannot be seen, or cannot be told from a plain space: ${[
            ...ordered
              .slice(0, MOST_PLACES)
              .map((entry) => `${entry.where} (${sorts(entry.found)})`),
            ...(ordered.length > MOST_PLACES ? [summed(ordered.slice(MOST_PLACES))] : []),
          ].join(
            "; ",
          )}. Such characters have honest uses (a joiner inside a Persian word or an emoji, a direction mark in Arabic or Hebrew, a no-break space in French), so the text is kept exactly as it is. Every generated file writes them as escapes and never as themselves, so that whoever reviews the code can see them. Where the text is a value that is compared (an option, a constant, a default), they are part of the value: whoever types it back must type these characters too. If they were not meant, retype the text.`,
          ...located({ source }),
        },
      ];
};

/** As many diagnostics of one code as are listed before the rest are counted. */
const MOST_OF_A_CODE = 20;

/** As many characters as the names of what a count stands for may take. */
const MOST_NAMED = 1000;

/** As many of a text's characters outside ASCII as are given by number beside it. */
const MOST_NUMBERED = 3;

/**
 * How much a character outside plain ASCII matters to somebody who is told
 * of it by number and nothing else, least number first:
 *
 * 0. a mark that turns the reading round;
 * 1. a tag character, which spells ASCII nobody sees;
 * 2. anything else that leaves no mark (a zero-width space, a control, a
 *    private-use character);
 * 3. a blank that is not the plain one;
 * 4. a letter of an alphabet drawn like Latin (Cyrillic, Greek);
 * 5. any other letter or sign that is not Latin;
 * 6. a Latin letter with an accent, which is what most of a schema in
 *    French or Vietnamese is.
 */
const dangerOf = (character: string): number => {
  const found = classOf(character);
  const point = character.codePointAt(0) ?? 0;

  if (found === "bidi") return 0;
  if (isTag(point)) return 1;
  if (found === "odd-space") return 3;
  if (found !== undefined) return 2;
  if (Object.values(LATIN_LIKE).some((pattern) => pattern.test(character))) return 4;

  return LATIN.test(character) ? 6 : 5;
};

/** Each distinct character of some texts that is not plain ASCII, the gravest first and then by number. */
const foreignIn = (texts: readonly string[]): readonly string[] =>
  [...new Set(texts.flatMap((text) => [...text]))]
    .filter((character) => !PLAIN.test(character))
    .map((character) => ({ character, danger: dangerOf(character) }))
    .sort(
      (one, other) =>
        one.danger - other.danger ||
        (one.character.codePointAt(0) ?? 0) - (other.character.codePointAt(0) ?? 0),
    )
    .map((entry) => entry.character);

const numbered = (characters: readonly string[], most: number, rest: string): readonly string[] => [
  ...characters.slice(0, most).map((character) => codePointLabel(character.codePointAt(0) ?? 0)),
  ...(characters.length > most ? [rest.replace("N", String(characters.length - most))] : []),
];

/**
 * What a diagnostic is about, as briefly as it can be said: the field it is
 * of, and the gravest few characters of its texts that are not ASCII, by
 * number.
 *
 * The numbers are what make the name worth giving. The warnings counted
 * here are about a Cyrillic letter in a Latin word or a mark nobody sees,
 * and such a text printed alone looks exactly like the plain one it was
 * planted to pass for.
 */
const aboutOf = (diagnostic: Diagnostic, texts: readonly string[]): readonly string[] => {
  const path = diagnostic.path ?? [];
  const foreign = foreignIn(texts);

  return path.length === 0
    ? []
    : [
        `${dotted(path)}${
          foreign.length === 0 ? "" : ` (${numbered(foreign, MOST_NUMBERED, "...").join(" ")})`
        }`,
      ];
};

/** As many of some names as fit a budget of characters, and how many did not. */
const fitted = (names: readonly string[]): string => {
  const lengths = names.reduce<readonly number[]>(
    (sums, name) => sums.concat((sums[sums.length - 1] ?? 0) + name.length + 2),
    [],
  );
  const fitting = Math.max(1, lengths.filter((sum) => sum <= MOST_NAMED).length);

  return [
    ...names.slice(0, fitting),
    ...(names.length > fitting ? [`and ${names.length - fitting} more`] : []),
  ].join(", ");
};

/**
 * Diagnostics with no more than a readable number of any one code: the
 * first of each, and then one that counts the rest.
 *
 * A document a tool wrote can have the same fault ten thousand times, and
 * ten thousand refusals are three megabytes nobody reads, printed by a
 * terminal for a minute. The twenty-first says the same as the twentieth
 * about another name; what somebody needs is the first few and the size of
 * what is left.
 *
 * For an error that is all the count says: the run stopped, and the next
 * run shows the next twenty. A warning is different, because nothing stops
 * and nobody is made to come back: twenty warnings about texts somebody
 * planted would bury the twenty-first, which is the one that mattered. So
 * the line that counts warnings is a summary of what it leaves out, and
 * does not say to run again. First every distinct character outside ASCII
 * in all of them, by number and the gravest first (`dangerOf`), because a
 * direction mark in the ninetieth is what a reader most needs and a list of
 * names would run out of room long before it. Then what each is about, as
 * far as a budget of characters goes.
 *
 * `about` gives the texts a diagnostic is about where they are not the
 * name its path ends in: two options that are drawn alike are about the
 * options, and stand at the field's path.
 *
 * The bound is on each list this is given, and a caller gives it one schema
 * read once: it is per schema and per pass (what a document's keywords are
 * called, what the schema's text holds), and not per run. A project of
 * thirty schemas can say thirty times this much. That is on purpose: which
 * schema a refusal is about is the first thing its reader needs, and a
 * count across schemas would hide it.
 */
export const fewest = (
  diagnostics: readonly Diagnostic[],
  about: ReadonlyMap<Diagnostic, readonly string[]> = new Map(),
): readonly Diagnostic[] => {
  // Which of its code each one is, counted from 0, in one pass: a document
  // with ten thousand of them is exactly the one this must be quick for.
  const nth = diagnostics.reduce<Readonly<{ seen: Map<DiagnosticCode, number>; ranks: number[] }>>(
    (counted, diagnostic) => {
      const rank = counted.seen.get(diagnostic.code) ?? 0;

      counted.seen.set(diagnostic.code, rank + 1);
      counted.ranks.push(rank);

      return counted;
    },
    { seen: new Map(), ranks: [] },
  );
  const textsOf = (diagnostic: Diagnostic): readonly string[] =>
    about.get(diagnostic) ?? (diagnostic.path ?? []).slice(-1);
  const rest = (code: DiagnosticCode, source: string | undefined): Diagnostic => {
    const count = nth.seen.get(code) ?? 0;
    const dropped = diagnostics
      .filter((diagnostic) => diagnostic.code === code)
      .slice(MOST_OF_A_CODE);
    const stops = dropped.some((diagnostic) => diagnostic.severity === "error");
    const named = dropped.flatMap((diagnostic) => aboutOf(diagnostic, textsOf(diagnostic)));
    const foreign = foreignIn(dropped.flatMap(textsOf));
    const counted = `${count - MOST_OF_A_CODE} more like the ${MOST_OF_A_CODE} above (${code}) are not listed: ${count} in all. Each says the same about another text.`;

    return {
      // As grave as the gravest of what it stands for, so that a run these
      // would have stopped is still stopped.
      severity: stops ? "error" : (dropped[0]?.severity ?? "warning"),
      code,
      message: stops
        ? `${counted} Put these right and run again to be shown the next.`
        : [
            counted,
            ...(foreign.length === 0
              ? []
              : [
                  `The characters in them that are not plain ASCII, the gravest first: ${numbered(foreign, MOST_POINTS, "and N others").join(", ")}.`,
                ]),
            ...(named.length === 0 ? [] : [`They are about ${fitted(named)}.`]),
          ].join(" "),
      ...(source === undefined ? {} : { source }),
    };
  };

  return diagnostics.flatMap((diagnostic, at) => {
    const rank = nth.ranks[at] ?? 0;

    // The one that counts the rest stands where the first of them stood.
    return rank < MOST_OF_A_CODE
      ? [diagnostic]
      : rank === MOST_OF_A_CODE
        ? [rest(diagnostic.code, diagnostic.source)]
        : [];
  });
};

/**
 * Everything there is to say about the text of a schema that has been read.
 *
 * Errors alone where there are any: the run stops on them, and a warning
 * about a label beside the refusal of the name it was made from would be the
 * same character reported twice.
 */
export const schemaTextDiagnostics = (form: FormIR, source?: string): readonly Diagnostic[] => {
  const sites = formSites(form);
  const refused = sites.flatMap((site) => refusals(site, source));

  if (refused.length > 0) return fewest(refused);

  const told = sites.flatMap((site) => cautions(site, source));

  return fewest(
    [...told.map((entry) => entry.diagnostic), ...keptWarning(keptIn(sites), source)],
    new Map(told.map((entry) => [entry.diagnostic, entry.texts])),
  );
};
