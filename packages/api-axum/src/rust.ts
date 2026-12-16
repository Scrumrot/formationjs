import { classOf, holdsUnseen, splitWords, withoutUnseen } from "@formationjs/core";

/**
 * Writing Rust source as text: literals and names.
 *
 * A schema's property names, option values, patterns and messages are all
 * somebody else's text, and each ends up inside Rust source: as a string
 * literal, or as the name of a field, a type or a variant. Everything that
 * crosses that line crosses it here.
 */

/** A character as the code point escape a Rust string literal spells it by: `\u{202e}`. */
const codePointEscape = (character: string): string =>
  `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`;

/**
 * What stands in for half of a surrogate pair that has no other half: U+FFFD,
 * the replacement character, as its escape. JavaScript text can hold such a
 * half (a schema's `"\ud83d"` is one), and Rust text cannot: `\u{d83d}` is
 * not an escape Rust has, and the literal does not compile.
 *
 * It stands in only for text that is said and never matched: a description,
 * in a comment or in the document that describes the routes (`wellFormed` in
 * `emit-openapi.ts`). Where the half is data (a property's name, an option, a
 * default, a pattern) nothing is written at all, because a service that
 * matched this character in its place would be serving another schema: see
 * `halfPairs` in `emit-model.ts`. So a literal is still never one that does
 * not compile, and none that is read as data has this in it.
 */
const REPLACEMENT = codePointEscape(String.fromCodePoint(0xfffd));

/** Whether a character is half of a surrogate pair, on its own. Iterated by code point, a whole pair is one character and is not this. */
const isLoneSurrogate = (character: string): boolean => /^\p{Cs}$/u.test(character);

/**
 * Whether a character is one that Rust source does not hold as itself: every
 * place here that writes somebody's text asks this, and nothing else decides
 * it.
 *
 * Two rules, either of which is enough. The older one is Rust's: a control,
 * a format character, a private-use one, half a surrogate pair, and every
 * separator but the space, which takes in what the compiler refuses outright
 * and what no source file should rely on an editor to show. The other is the
 * generator's own (`classOf` in core's `characters.ts`), which every
 * language's emitter shares, and which knows of characters that are in none
 * of those categories and still draw nothing: a variation selector and the
 * grapheme joiner are marks, and a Hangul filler is a letter.
 *
 * The older rule was the whole of Unicode's "other" category once, which
 * holds every code point not yet assigned. What is assigned depends on the
 * Unicode the running Node carries, so a character a later Unicode added
 * was an escape under one Node and itself under another, and the same
 * schema made two different `model.rs`. An unassigned code point is drawn
 * as a font's box for a missing glyph, which hides nothing, and is written
 * as it stands: see the top of core's `characters.ts`.
 */
export const isUnseen = (character: string): boolean =>
  character !== " " &&
  (/^[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Z}]$/u.test(character) || classOf(character) !== undefined);

/**
 * Text as a Rust string literal.
 *
 * Not `JSON.stringify`: the two languages escape differently. JSON writes a
 * control character as `\u0000`, which Rust reads as an error (it wants
 * `\u{0}`), and has `\b` and `\f`, which Rust has not. Anything that is not
 * plainly printable is written as a code point escape, so the literal reads
 * the same in any editor and holds exactly the text it was given. All but
 * half a surrogate pair, which no Rust text holds: see `REPLACEMENT`.
 */
export const rustString = (text: string): string =>
  `"${[...text]
    .map((character) => {
      switch (character) {
        case "\\":
          return "\\\\";
        case '"':
          return '\\"';
        case "\n":
          return "\\n";
        case "\r":
          return "\\r";
        case "\t":
          return "\\t";
        // A subset on purpose: every other character is either printable, and
        // written as it is, or written as its code point.
        default:
          return isLoneSurrogate(character)
            ? REPLACEMENT
            : isUnseen(character)
              ? codePointEscape(character)
              : character;
      }
    })
    .join("")}"`;

/**
 * The characters that change the direction text is read in. Rust refuses a
 * comment that holds one (`text_direction_codepoint_in_comment`, an error by
 * default), because the source would not say what it looks like it says.
 * These nine and no others are what Rust refuses: a left-to-right mark
 * (U+200E) it takes, and prose in Arabic or Hebrew is full of them. What a
 * comment here is written without is wider than what Rust refuses, and is
 * `isUnseen`; this list is kept as what the compiler itself will not have.
 */
const DIRECTION_CONTROLS: ReadonlySet<string> = new Set(
  [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069].map((point) =>
    String.fromCodePoint(point),
  ),
);

/**
 * A character of somebody's prose as a comment holds it. A comment has no
 * escapes, so what cannot stand in one as itself is spelled the way a string
 * literal would spell it, which a reader of the source can at least see:
 *
 * - a control character, a carriage return among them, which Rust refuses in
 *   a doc comment when it stands alone ("bare CR not allowed");
 * - a character that changes the direction of the text (`DIRECTION_CONTROLS`),
 *   which Rust refuses in a comment;
 * - any other character nobody can see, or tell from a plain space
 *   (`isUnseen`). Rust would take these, and a reviewer would not see them:
 *   a comment is where a description is shown to whoever reads the code;
 * - half a surrogate pair, as what Rust would make of it (`REPLACEMENT`).
 *
 * Spelled as the escape and not as `<U+202E>`, which is how the TypeScript
 * and SQL this generator writes show one in a comment: a doc comment is
 * Markdown, where a word in angle brackets is an HTML tag, and rustdoc
 * reports a tag it does not know.
 *
 * A tab is a space. It means nothing more in prose, and clippy reports one
 * in a doc comment (`tabs_in_doc_comments`), which a project that denies
 * warnings does not build with.
 */
const inComment = (character: string): string =>
  character === "\t"
    ? " "
    : isLoneSurrogate(character)
      ? REPLACEMENT
      : DIRECTION_CONTROLS.has(character) || isUnseen(character)
        ? codePointEscape(character)
        : character;

/**
 * A line of prose with what would begin something other than prose escaped.
 *
 * A doc comment is Markdown, and a schema's description is written by
 * someone who was not thinking of rustdoc. Three things they may write stop a
 * project building, and none of them is a mistake in the description:
 *
 * - `- one` begins a list, and a line of plain prose after it is a "lazy
 *   continuation", which clippy reports (`doc_lazy_continuation`). So does a
 *   line after `> quoted`. Blank lines are not kept between the lines of a
 *   description (see `docLines`), so every list is followed that way.
 * - A fence (three backticks, or tildes) begins code, and unmarked code in a
 *   doc comment is Rust that `cargo test` compiles and runs.
 * - `[^1]` is a footnote with no text for it (`doc_suspicious_footnotes`).
 *
 * Markdown reads a backslash before punctuation as that character and nothing
 * more. So the mark that begins each of those is escaped: a bullet, the mark
 * after an item's number, a quote's `>`, the first character of a fence, the
 * bracket of a footnote. The line then says what its author wrote, as a line
 * of a paragraph. Nothing else is touched, because nothing else stops a
 * build: a heading is still a heading, and what is written inside a line
 * (emphasis, a code span, a link) is what it was.
 */
const asProse = (line: string): string =>
  line
    // A bullet is one only before a space or the end of the line: `*twice*`
    // and `-1` begin with neither.
    .replace(/^(?=[-+*](?:\s|$))/, "\\")
    .replace(/^(\d+)(?=[.)](?:\s|$))/, "$1\\")
    .replace(/^(?=>|```|~~~)/, "\\")
    .replace(/\[(?=\^)/g, "\\[");

/**
 * Somebody's prose as the lines of a doc comment: a schema's description, or
 * a line of this generator's own that holds a name a schema or a flag gave.
 *
 * Every place such text becomes a comment goes through here, because a
 * comment is the one place in Rust source that text cannot be escaped into:
 * a line break in it ends the comment, and what follows is read as code. So
 * it is cut into lines wherever the text breaks one (a carriage return alone
 * and Unicode's two separators included), each is trimmed, and a line with
 * nothing on it is left out, as one always was. Each character is then made
 * one a comment can hold (`inComment`) and each line one that is prose
 * (`asProse`).
 */
export const docLines = (text: string): readonly string[] =>
  text
    .split(/\r\n|[\r\n\p{Zl}\p{Zp}]/u)
    .map((line) => [...line].map(inComment).join("").trim())
    .filter((line) => line.length > 0)
    .map((line) => `/// ${asProse(line)}`);

/**
 * A number as an `f64` literal. Rust reads `5` as an integer and will not
 * compare it with a float, so a whole number is written with its `.0`.
 */
export const rustFloat = (value: number): string => {
  const text = String(value);

  return /[.e]/.test(text) ? text : `${text}.0`;
};

// Words Rust keeps for itself. A field called `type` is written `r#type`, which
// is still the field `type`. Four of them cannot be written that way at all.
const KEYWORDS = new Set([
  "abstract",
  "as",
  "async",
  "await",
  "become",
  "box",
  "break",
  "const",
  "continue",
  "do",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "final",
  "fn",
  "for",
  "gen",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "macro",
  "match",
  "mod",
  "move",
  "mut",
  "override",
  "priv",
  "pub",
  "ref",
  "return",
  "static",
  "struct",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "unsafe",
  "unsized",
  "use",
  "virtual",
  "where",
  "while",
  "yield",
]);

const UNRAWABLE = new Set(["self", "Self", "super", "crate", "_"]);

/**
 * As long, in UTF-16 units, as text may be and still be made a name of.
 *
 * No name anybody reads is a thousand characters. And asking whether a
 * longer one is in its composed form costs the square of its length where
 * it is a run of combining marks, which are letters enough to be part of an
 * identifier: one Cyrillic letter and two hundred thousand marks, as an
 * option, held this for half a minute, and as a property's name for a whole
 * one. Core bounds the same question the same way (`MOST_NORMALIZED` in
 * `schema-text.ts`). Text past the bound makes no name, and is held as any
 * option or property is that makes none.
 */
const LONGEST_NAME = 1024;

/**
 * Whether text can be a Rust identifier as it stands. Rust takes the letters
 * of any alphabet (`XID_Start`, `XID_Continue`), in the composed form
 * (NFC) it compares identifiers in.
 *
 * And nothing that cannot be seen, which is a rule of this generator's and
 * not of Unicode's. `XID_Continue` holds the two joiners, the grapheme
 * joiner, the variation selectors and the Mongolian ones, and `XID_Start`
 * holds the Hangul fillers, so asking Unicode alone called a Persian word
 * with its zero-width non-joiner an identifier. It was then written as one,
 * raw: the one place a schema's text reached generated source as itself, in
 * the name of an enum's variant, beside a string literal that escaped the
 * same character. The compiler refuses most of those too.
 *
 * Asked in NFC because that is how Rust compares identifiers: two that are
 * equal there are one name to the compiler. Every identifier this lets
 * through is in NFC already, so two that differ here differ to Rust.
 *
 * And nothing longer than `LONGEST_NAME`, which is asked first.
 */
const isRustIdentifier = (name: string): boolean =>
  name.length <= LONGEST_NAME &&
  /^[\p{XID_Start}_][\p{XID_Continue}]*$/u.test(name) &&
  !holdsUnseen(name) &&
  name.normalize("NFC") === name;

/**
 * Text as the words a name is made of. ASCII names are split the way every
 * other generated name is (`displayName`, `display_name` and `display-name`
 * are the same two words). A name in another alphabet has no capitals to
 * split on and is one word, kept whole.
 *
 * Whole but for what cannot be seen in it, which is taken out first. A
 * property's name never holds such a character (it is refused), but an
 * option does, honestly: Persian and Hindi words are spelled with joiners.
 * The variant is named by the letters, and the value it stands for is the
 * string beside it, which keeps every character as an escape. Where what is
 * left is no identifier (an emoji, a tab), or is the name another option
 * makes, there is no word here and the caller does what it does for any
 * option that names nothing: see `variantsOf`.
 */
const wordsOf = (name: string): readonly string[] => {
  const words = splitWords(name);
  const bare = withoutUnseen(name);

  return words.length > 0 ? words : isRustIdentifier(bare) ? [bare] : [];
};

/**
 * `placedAt` → `placed_at`: a property's name in snake case, before anything
 * is done about the words Rust keeps for itself. A name with nothing a Rust
 * identifier can hold (`"+"`, `""`) becomes the fallback.
 */
export const snakeWords = (name: string, fallback: string): string => {
  const joined = wordsOf(name)
    .map((word) => word.toLowerCase())
    .join("_");

  return joined === "" ? fallback : /^[0-9]/.test(joined) ? `_${joined}` : joined;
};

/** Whether a name is a word Rust keeps for itself, and so not one for a module or a crate. */
export const isRustWord = (name: string): boolean => KEYWORDS.has(name) || UNRAWABLE.has(name);

/**
 * Snake case as a name Rust takes: `type` is written `r#type`, which is still
 * the field `type`, and the four words that cannot be written that way get an
 * underscore (`self_`).
 */
export const asIdentifier = (snake: string): string =>
  UNRAWABLE.has(snake) ? `${snake}_` : KEYWORDS.has(snake) ? `r#${snake}` : snake;

/** A property's name as a struct field's. */
export const snakeName = (name: string, fallback: string): string =>
  asIdentifier(snakeWords(name, fallback));

/**
 * Snake case as the name of a module or of a function: a word Rust keeps
 * gets an underscore (`type_`, `as_`, `self_`), every one of them alike.
 *
 * Not the raw identifier a field is written as. A field is `r#type` so that
 * it is still the property `type`, which is what serde reads its name as.
 * Nothing reads a module's name or a function's, so there is nothing for the
 * raw spelling to keep; a module's name is also its folder's, which `r#`
 * could not be part of; and four of the words cannot be written raw at all,
 * so there would be two rules where one does.
 */
export const asPlainName = (snake: string): string =>
  KEYWORDS.has(snake) || UNRAWABLE.has(snake) ? `${snake}_` : snake;

/**
 * The lines that declare a module inside the module called `parent`:
 * `pub mod routes;`.
 *
 * Under an attribute where the two have one name. A resource's folder is
 * named for its plural and the files in it for what they hold, so a resource
 * called `Route` is `routes/routes.rs`, and a project declares its resources
 * in a folder of its own choosing, so one called `Resource` may be
 * `resources/resources`. Clippy reports a module inside one of its own name
 * (`module_inception`), and a project that denies warnings does not build.
 *
 * Neither name is changed for it. The folder's is the route's and the table's
 * to everyone who reads the project, and the file's is what that file is
 * called in every other resource. The attribute goes on that one line and no
 * other, so that the lint still speaks for what the project writes itself,
 * and under a comment that says why, because an `allow` nobody explains is
 * the first thing a reviewer of generated code asks about.
 */
/** The first character of a text, whole: one code point, which may be two units. */
export const firstOf = (text: string): string => [...text.slice(0, 2)][0] ?? "";

/**
 * The three lints rustc keeps for identifiers that are not ASCII. Each
 * speaks for some writing and not for other: `uncommon_codepoints` for a
 * script Unicode calls limited in use or a letter it calls a compatibility
 * form (Cherokee, Mongolian, a full-width or a mathematical letter),
 * `mixed_script_confusables` for a word wholly of letters another script
 * draws alike (a Greek word of alpha, omicron and nu), `confusable_idents`
 * for two names so drawn.
 */
export const IDENTIFIER_LINTS: readonly string[] = [
  "uncommon_codepoints",
  "mixed_script_confusables",
  "confusable_idents",
];

export const moduleDeclaration = (name: string, parent: string | undefined): readonly string[] => [
  ...(name === parent
    ? [
        "// A module of the same name as the one it is in, and meant. One of the two",
        "// names is a resource's own and the other is not, so neither gives way.",
        "#[allow(clippy::module_inception)]",
      ]
    : []),
  `pub mod ${name};`,
];

/**
 * A word with its first letter a capital and the rest small.
 *
 * By code point. `charAt(0)` is half of a letter outside the basic plane,
 * and half a letter has no capital: a word in Deseret came out all small,
 * as a type's name that rustc's `non_camel_case_types` then refused, three
 * hundred times in one generated module.
 */
const capitalized = (word: string): string => {
  const first = firstOf(word);

  return first.toUpperCase() + word.slice(first.length).toLowerCase();
};

/**
 * `gift-wrap` → `GiftWrap`: text as a type's or a variant's name, or
 * `undefined` when it has nothing such a name can be made of. A word in
 * capitals is one word (`USD` → `Usd`), which is how Rust spells an acronym.
 */
export const pascalName = (name: string): string | undefined => {
  const joined = wordsOf(name).map(capitalized).join("");

  return joined === "" ||
    /^[0-9]/.test(joined) ||
    UNRAWABLE.has(joined) ||
    // Underscores and nothing else are a name, and not one in camel case: a
    // project that denies warnings does not build with it.
    /^_+$/.test(joined) ||
    !isRustIdentifier(joined)
    ? undefined
    : joined;
};

/**
 * Names made unique in the order they are asked for: the second `display_name`
 * is `display_name_2`. Two properties can fold to one field name
 * (`displayName` beside `display_name`), and a struct holds one field of a
 * name.
 */
export const uniquely = (
  names: readonly string[],
  taken: readonly string[] = [],
): readonly string[] =>
  names.reduce<readonly string[]>((chosen, name) => {
    const used = (candidate: string): boolean =>
      taken.includes(candidate) || chosen.includes(candidate);
    const numbered = (count: number): string => `${name}_${count}`;
    const free = (count: number): string =>
      used(numbered(count)) ? free(count + 1) : numbered(count);

    return [...chosen, used(name) ? free(2) : name];
  }, []);
