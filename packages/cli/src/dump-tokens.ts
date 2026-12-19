/**
 * The statements of a plain-SQL dump, as tokens: what `pg_dump --schema-only`
 * prints, read without a database and without a parser of anybody else's.
 *
 * A dump is somebody else's file, and possibly a hostile one. So this reads
 * it in one pass that is linear in its length, whatever it holds: a string
 * that never ends, a comment that never closes, a million parentheses, a
 * megabyte of one word. Nothing here throws on what a file says, and nothing
 * recurses on how deeply it nests.
 *
 * The pass is a reduce over "atoms": the shortest pieces that every mode of
 * the reader can agree on (a run of letters, a run of blanks, one quote, one
 * `/*`, one dollar tag). Atoms are found by one regular expression whose
 * every branch either matches a run of one class of character or a fixed
 * string, so it cannot backtrack into the input. What the atoms mean depends
 * on where the reader is (inside a string a quote ends it, inside a comment
 * nothing but a comment's own marks matters), and that is the state the
 * reduce carries.
 *
 * Statements end where psql ends them: at a `;` outside every string,
 * comment and parenthesis. A line that starts a backslash command (pg_dump
 * 17.6 and later writes `\restrict <token>` and `\unrestrict <token>`) is
 * psql's and not SQL, and is passed over to the end of its line, as psql
 * passes over it.
 */

export type TokenKind =
  /** A keyword or a name as written, unquoted: `CREATE`, `public`, `customers`. */
  | "word"
  /** A name in double quotes, with `""` read as one quote: `"Order Archive"`. */
  | "quoted"
  /** A string constant's value, with its quotes and escapes taken away. */
  | "string"
  /**
   * An escape string (`E'...'`) holding an escape that is no character this
   * can say, as it is written, quotes and all: a byte past ASCII (`\xe9`),
   * which is part of a character only with the bytes around it in the
   * database's encoding, and a NUL or half a surrogate pair, which Postgres
   * refuses. Nothing is guessed at: no rule, default or comment is read from it.
   */
  | "unread"
  | "number"
  /** A dollar-quoted body, `$$...$$` or `$tag$...$tag$`, as its text: a function's, nearly always. */
  | "dollar"
  /** Anything else, one piece at a time: `(`, `,`, `.`, `::`, `>=`. */
  | "symbol";

export type Token = Readonly<{
  kind: TokenKind;
  text: string;
  /**
   * How many parentheses are open around it. A `(` and the `)` that closes
   * it stand at the depth outside them, and what is between them one deeper.
   */
  depth: number;
}>;

export type Statement = Readonly<{
  tokens: readonly Token[];
  /**
   * `semicolon`: ended as a statement ends. `input`: the file ended after
   * it with no `;`. `unterminated`: the file ended inside a string, a quoted
   * name, a comment or a dollar-quoted body that was never closed, so where
   * the statement was meant to end cannot be known.
   */
  end: "semicolon" | "input" | "unterminated";
  /**
   * Whether the statement held more tokens than are kept of one (`KEPT`). A
   * statement cut short is not one to read: its end is missing.
   */
  cut: boolean;
}>;

/**
 * As many tokens as are kept of one statement. The longest `CREATE TABLE`
 * Postgres allows has 1600 columns, which at a generous thirty tokens a
 * column is under fifty thousand. Past this a statement is a file built to
 * make this program hold the whole of it in memory.
 */
export const KEPT = 200_000;

/**
 * The statements whose tokens are kept past the first: the ones anything
 * here goes on to read. A view's query, a grant or a `SET` is counted to its
 * end and not held, so the memory a dump costs is the memory of its tables.
 */
const READ = new Set(["create", "alter", "comment"]);

// The characters a name may hold unquoted: ASCII letters, `_`, and every
// character past ASCII, as Postgres allows; digits and `$` after the first.
const START = "A-Za-z_\\u0080-\\uffff";
const PART = "A-Za-z0-9_$\\u0080-\\uffff";

/**
 * One atom. In this order at each place, the first that matches taken:
 *
 * - a number, `12`, `1.5`, `.5`, `1e9`
 * - a word, which may hold `$` past its first character (`a$b` is a name)
 * - a run of blanks, and a line break alone, which ends a `--` comment
 * - the marks of a comment, `/*`, `*\/` and `--`
 * - a dollar quote's tag, `$$` or `$tag$`: its own atom, so that the reader
 *   can look for the same tag closing it
 * - the operators of two characters a check is written with
 * - any one character at all, so that every place has an atom and the
 *   expression never has to look further for one
 *
 * Each branch is a run of one class or a fixed string, and the classes in a
 * branch do not overlap where one ends and the next begins, so a failed try
 * gives back at most what it took, once.
 */
const ATOM = new RegExp(
  [
    "\\d+(?:\\.\\d*)?(?:[eE][+-]?\\d+)?",
    "\\.\\d+(?:[eE][+-]?\\d+)?",
    `[${START}][${PART}]*`,
    "[ \\t\\r\\f\\v]+",
    "\\n",
    "\\/\\*",
    "\\*\\/",
    "--",
    `\\$(?:[${START}][A-Za-z0-9_\\u0080-\\uffff]*)?\\$`,
    "::",
    "<=",
    ">=",
    "<>",
    "!=",
    "!~\\*?",
    "~\\*",
    // One token, so that a message quoting a default says `||` as the file
    // does and not `| |`, which nobody searching the file would find.
    "\\|\\|",
    "[\\s\\S]",
  ].join("|"),
  "g",
);

const BLANK = /^[ \t\r\f\v]+$/;
const NUMBER = /^(?:\d|\.\d)/;
const WORD = new RegExp(`^[${START}]`);

type Atom = Readonly<{ text: string; at: number }>;

/** The atoms of a short piece of the file, `offset` where it starts. */
const atomsOf = (text: string, offset: number): readonly Atom[] =>
  Array.from(text.matchAll(ATOM), (found) => ({ text: found[0], at: found.index + offset }));

/** Where the reader is. Each mode is a place where the atoms mean something different. */
type Mode =
  | Readonly<{ kind: "code" }>
  /** A `--` comment, or a psql backslash command: both run to the end of the line. */
  | Readonly<{ kind: "line" }>
  /**
   * A `/* *\/` comment. They nest in Postgres, which is why it has a depth.
   *
   * The other two fields are for the marks an atom cuts in half. Atoms are
   * found without knowing the mode, and an operator's atom may end in the
   * `*` of a `*\/` (`~*` then `/`), or a `*\/` atom may hold the `/` of a
   * `/*` (`2*` then `/* note *\/`).
   *
   * `star`: the atom before ended in a `*`, so a `/` at the front of the
   * next closes the comment. `slash`: the atom before ended in a `/` that
   * closed nothing, so a `*` at the front of the next opens a comment inside
   * this one (`1*\/*\/* *\/`: the inner opening's `/` is what is left of the
   * outer one's atom). `half`: the comment was opened by the `/` that ended
   * the atom before, so the first character of the next is the `*` of that
   * opening and nothing else.
   */
  | Readonly<{ kind: "block"; depth: number; star: boolean; slash: boolean; half: boolean }>
  /**
   * A string. `escapes` for an escape string (`E'...'`), where a backslash
   * makes the next character itself; `escaping` once one has been seen.
   */
  | Readonly<{
      kind: "string";
      escapes: boolean;
      escaping: boolean;
      text: string;
      /** Where it was opened, its `E` included: what an `unread` token is written as starts here. */
      start: number;
      /** An escape in it was no character: see `unread`. */
      unread: boolean;
    }>
  /**
   * A string that a quote may have closed: it has, unless the next atom is
   * a quote too, which makes the two one quote inside the string.
   */
  | Readonly<{
      kind: "string-closing";
      escapes: boolean;
      text: string;
      start: number;
      unread: boolean;
      /** Just past the quote that may have closed it. */
      end: number;
    }>
  | Readonly<{ kind: "quoted"; text: string }>
  | Readonly<{ kind: "quoted-closing"; text: string }>
  /**
   * Inside a dollar-quoted body, whose token has already been made: every
   * atom before `until` is part of it and passed over.
   */
  | Readonly<{ kind: "dollar"; until: number; closed: boolean }>;

/**
 * What the reduce carries. The two arrays are this reduce's own, made fresh
 * for each statement, and the one place anything here is pushed to: every
 * other field is replaced, not written.
 */
type Reading = Readonly<{
  source: string;
  mode: Mode;
  depth: number;
  tokens: Token[];
  statements: Statement[];
  cut: boolean;
  /**
   * The token an `E` just before a quote would be, and where it ended: an
   * escape string is a word `E` with a quote straight after it, no blank
   * between.
   */
  prefix: Readonly<{ token: Token; end: number }> | undefined;
}>;

const CODE: Mode = { kind: "code" };

/** Inside a comment `depth` deep; `half` where the `*` of its opening is still to come. */
const blockAt = (depth: number, half: boolean): Mode => ({
  kind: "block",
  depth,
  star: false,
  slash: false,
  half,
});

/** Whether this statement keeps another token: see `READ` and `KEPT`. */
const keeps = (reading: Reading): boolean => {
  const first = reading.tokens[0];

  return (
    first === undefined ||
    (first.kind === "word" && READ.has(first.text.toLowerCase()) && reading.tokens.length < KEPT)
  );
};

const emit = (reading: Reading, token: Token): Reading => {
  if (keeps(reading)) {
    reading.tokens.push(token);

    return { ...reading, prefix: undefined };
  }

  // Cut where a statement that is read was too long, and nothing said where
  // one that is not read ran on: it was never going to be held.
  const first = reading.tokens[0];
  const read = first?.kind === "word" && READ.has(first.text.toLowerCase());

  return { ...reading, cut: reading.cut || read, prefix: undefined };
};

const ended = (reading: Reading, end: Statement["end"]): Reading => {
  // One that is empty is no statement, unless the file ended inside
  // something that never closed: a comment opened at the top of a file and
  // never closed swallows every statement after it, and that is said.
  if (reading.tokens.length > 0 || end === "unterminated") {
    reading.statements.push({ tokens: reading.tokens, end, cut: reading.cut });
  }

  return { ...reading, tokens: [], cut: false, depth: 0, prefix: undefined };
};

const symbol = (reading: Reading, text: string): Reading =>
  emit(reading, { kind: "symbol", text, depth: reading.depth });

/** What follows a backslash in an escape string, as the character it stands for. */
const ESCAPED: Readonly<Record<string, string>> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/** A byte an escape makes, as a character where it is one by itself: ASCII, and not a NUL. */
const byteOf = (value: number): string | undefined =>
  value >= 1 && value <= 0x7f ? String.fromCharCode(value) : undefined;

/** A code point an escape names, where Postgres takes it as one: not a NUL, nor half a pair. */
const pointOf = (value: number): string | undefined =>
  value >= 1 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
    ? String.fromCodePoint(value)
    : undefined;

/**
 * What a backslash in an escape string makes of what follows it, read off
 * the front of the atom after it, and how much of that atom it took. As
 * Postgres's own lexer reads one: one to three octal digits and `x` with one
 * or two hex digits are a byte (an octal past 255 kept to its low byte), `u`
 * with four hex digits and `U` with eight are a code point, five letters are
 * the controls in `ESCAPED`, and anything else is itself, `x` with no digit
 * after it included. `value` is `undefined` where what is made is no
 * character this can say: see the `unread` token.
 *
 * The digits are always the one atom's: a word holds every letter and digit
 * after the `x`, `u` or `U`, and a number every digit after the backslash.
 */
const escapeOf = (text: string): Readonly<{ value: string | undefined; used: number }> => {
  const first = text.charAt(0);
  const octal = /^[0-7]{1,3}/.exec(text)?.[0];
  const hex = first === "x" ? /^[0-9A-Fa-f]{1,2}/.exec(text.slice(1))?.[0] : undefined;
  const wide = first === "u" ? 4 : first === "U" ? 8 : undefined;
  const point = wide === undefined ? undefined : text.slice(1, 1 + wide);

  return octal !== undefined
    ? { value: byteOf(Number.parseInt(octal, 8) % 256), used: octal.length }
    : hex !== undefined
      ? { value: byteOf(Number.parseInt(hex, 16)), used: 1 + hex.length }
      : point !== undefined
        ? // Fewer digits than the escape takes is an error to Postgres, so a
          // dump it wrote holds none: such a string is read as unread.
          new RegExp(`^[0-9A-Fa-f]{${wide}}$`).test(point)
          ? { value: pointOf(Number.parseInt(point, 16)), used: 1 + point.length }
          : { value: undefined, used: 1 }
        : {
            value: Object.hasOwn(ESCAPED, first) ? ESCAPED[first] : first,
            used: 1,
          };
};

/** An atom where the reader is in plain SQL. */
const inCode = (reading: Reading, atom: Atom): Reading => {
  const text = atom.text;

  if (text === "\n" || BLANK.test(text)) return reading;
  if (text === "--" || text === "\\") return { ...reading, mode: { kind: "line" } };
  if (text === "/*") return { ...reading, mode: blockAt(1, false) };
  // `*/*` is a `*` and then a comment's opening, as Postgres reads it: an
  // operator ends where a `/*` begins. The atom took the `/` with the `*`
  // before it, so the comment is opened here and the `*` of its opening,
  // which is the front of the next atom, is passed over there.
  if (text === "*/" && reading.source.charAt(atom.at + text.length) === "*") {
    return { ...symbol(reading, "*"), mode: blockAt(1, true) };
  }
  if (text === "'") {
    const prefix = reading.prefix;
    // Asked of a statement that is not kept too: an escape string read as a
    // plain one ends at its first `\'`, and every quote after it in the file
    // is then read the wrong way round.
    const escaped = prefix !== undefined && prefix.end === atom.at;

    // The `E` was a token on its own until the quote came: it is taken back.
    if (escaped && reading.tokens[reading.tokens.length - 1] === prefix.token) {
      reading.tokens.pop();
    }

    return {
      ...reading,
      mode: {
        kind: "string",
        escapes: escaped,
        escaping: false,
        text: "",
        start: escaped ? prefix.end - 1 : atom.at,
        unread: false,
      },
      prefix: undefined,
    };
  }
  if (text === '"') return { ...reading, mode: { kind: "quoted", text: "" } };
  if (text.startsWith("$") && text.endsWith("$") && text.length >= 2) {
    const start = atom.at + text.length;
    const close = reading.source.indexOf(text, start);
    const closed = close !== -1;
    const until = closed ? close + text.length : reading.source.length;
    const body = reading.source.slice(start, closed ? close : reading.source.length);

    return {
      ...emit(reading, { kind: "dollar", text: body, depth: reading.depth }),
      mode: { kind: "dollar", until, closed },
    };
  }
  if (text === "(") return { ...symbol(reading, text), depth: reading.depth + 1 };
  if (text === ")") {
    const depth = Math.max(0, reading.depth - 1);

    return symbol({ ...reading, depth }, text);
  }
  if (text === ";") {
    // At depth 0 only, as psql splits: a `;` inside parentheses is not the
    // end of anything, and a file whose parentheses never close is one
    // statement to its end, cut short where it is too long to keep.
    return reading.depth === 0 ? ended(reading, "semicolon") : symbol(reading, text);
  }
  if (NUMBER.test(text)) return emit(reading, { kind: "number", text, depth: reading.depth });
  if (WORD.test(text)) {
    const token: Token = { kind: "word", text, depth: reading.depth };
    const next = emit(reading, token);

    return text === "E" || text === "e"
      ? { ...next, prefix: { token, end: atom.at + text.length } }
      : next;
  }

  return symbol(reading, text);
};

/**
 * An atom inside a string. A quote may end it (see `string-closing`); in an
 * escape string a backslash makes the next character itself, which is read
 * off the front of the next atom, whatever that atom is.
 */
const inString = (
  reading: Reading,
  mode: Extract<Mode, { kind: "string" }>,
  atom: Atom,
): Reading => {
  if (mode.escaping) {
    const escape = escapeOf(atom.text);
    const rest = atom.text.slice(escape.used);
    const taken: Reading = {
      ...reading,
      mode: {
        ...mode,
        escaping: false,
        text: mode.text + (escape.value ?? ""),
        unread: mode.unread || escape.value === undefined,
      },
    };

    return rest === "" ? taken : step(taken, { text: rest, at: atom.at + escape.used });
  }
  if (atom.text === "'") {
    return {
      ...reading,
      mode: {
        kind: "string-closing",
        escapes: mode.escapes,
        text: mode.text,
        start: mode.start,
        unread: mode.unread,
        end: atom.at + 1,
      },
    };
  }
  if (atom.text === "\\" && mode.escapes) return { ...reading, mode: { ...mode, escaping: true } };

  return { ...reading, mode: { ...mode, text: mode.text + atom.text } };
};

/** A string's value, made a token, and the reader back in plain SQL. */
const closeString = (
  reading: Reading,
  mode: Extract<Mode, { kind: "string-closing" }>,
): Reading => ({
  ...emit(
    reading,
    mode.unread
      ? { kind: "unread", text: reading.source.slice(mode.start, mode.end), depth: reading.depth }
      : { kind: "string", text: mode.text, depth: reading.depth },
  ),
  mode: CODE,
});

const closeQuoted = (reading: Reading, text: string): Reading => ({
  ...emit(reading, { kind: "quoted", text, depth: reading.depth }),
  mode: CODE,
});

/**
 * An atom inside a comment. Nothing there is an operator, a string or a
 * name: only the comment's own two marks mean anything, and they are looked
 * for as Postgres looks for them, a character at a time, whatever atoms the
 * characters came in. So `~*` followed by `/` closes the comment, where
 * reading the atoms alone would see an operator and a slash and leave every
 * statement after it inside a comment that never ends.
 *
 * What is left of an atom after the mark it was cut by is read again, as an
 * atom of its own, wherever that mark left the reader.
 */
const inBlock = (reading: Reading, mode: Extract<Mode, { kind: "block" }>, atom: Atom): Reading => {
  const text = atom.text;
  const after = (next: Reading): Reading =>
    text.length === 1 ? next : step(next, { text: text.slice(1), at: atom.at + 1 });
  const out: Mode = mode.depth === 1 ? CODE : blockAt(mode.depth - 1, false);

  // The `*` of the opening itself: it cannot also close what it opened
  // (`/*/` is a comment still open), so it is passed over and not looked at.
  if (mode.half) return after({ ...reading, mode: { ...mode, half: false } });
  if (mode.star && text.startsWith("/")) return after({ ...reading, mode: out });
  // The `*` of this opening cannot also close it, as above: it is passed over.
  if (mode.slash && text.startsWith("*")) {
    return after({ ...reading, mode: blockAt(mode.depth + 1, false) });
  }
  if (text === "/*") return { ...reading, mode: blockAt(mode.depth + 1, false) };
  if (text === "*/") return { ...reading, mode: out };

  const star = text.endsWith("*");
  const slash = text.endsWith("/");

  // Most atoms of a comment change nothing, and a comment may be most of a
  // file: the reading is only made again where `star` or `slash` turns.
  return star === mode.star && slash === mode.slash
    ? reading
    : { ...reading, mode: { ...mode, star, slash } };
};

/** One atom, wherever the reader is. */
const step = (reading: Reading, atom: Atom): Reading => {
  const mode = reading.mode;

  // No `default` arm: a new place to be has to say what an atom means there.
  switch (mode.kind) {
    case "code":
      return inCode(reading, atom);
    case "line":
      return atom.text === "\n" ? { ...reading, mode: CODE } : reading;
    case "block":
      return inBlock(reading, mode, atom);
    case "string":
      return inString(reading, mode, atom);
    case "string-closing":
      // Two quotes are one quote inside the string. Anything else means the
      // first one closed it, and is read again as plain SQL.
      return atom.text === "'"
        ? {
            ...reading,
            mode: {
              kind: "string",
              escapes: mode.escapes,
              escaping: false,
              text: `${mode.text}'`,
              start: mode.start,
              unread: mode.unread,
            },
          }
        : step(closeString(reading, mode), atom);
    case "quoted":
      return atom.text === '"'
        ? { ...reading, mode: { kind: "quoted-closing", text: mode.text } }
        : { ...reading, mode: { kind: "quoted", text: mode.text + atom.text } };
    case "quoted-closing":
      return atom.text === '"'
        ? { ...reading, mode: { kind: "quoted", text: `${mode.text}"` } }
        : step(closeQuoted(reading, mode.text), atom);
    case "dollar": {
      const end = atom.at + atom.text.length;

      if (end <= mode.until) return reading;

      // The body's closing tag ended inside this atom (`$a$b$` closed by
      // `$b$`, or a name with a `$` in it running past the tag): what is
      // after the tag is read again as atoms of its own, in plain SQL.
      const after = atom.at >= mode.until ? atom : undefined;
      const back: Reading = { ...reading, mode: CODE };

      return after !== undefined
        ? step(back, after)
        : atomsOf(reading.source.slice(mode.until, end), mode.until).reduce(step, back);
    }
  }
};

/** Where the file ends: a string or a name still open is closed, and the last statement ended. */
const finish = (reading: Reading): readonly Statement[] => {
  const mode = reading.mode;
  const closed =
    mode.kind === "string-closing"
      ? closeString(reading, mode)
      : mode.kind === "quoted-closing"
        ? closeQuoted(reading, mode.text)
        : reading;
  const open =
    mode.kind === "string" ||
    mode.kind === "quoted" ||
    mode.kind === "block" ||
    (mode.kind === "dollar" && !mode.closed);

  return ended(closed, open ? "unterminated" : "input").statements;
};

/**
 * How many atoms are taken from the file at a time. All of a file's atoms at
 * once would be an object for each, and a file of nothing but parentheses
 * has one atom a byte. A batch at a time, the batches are taken by calling
 * this once more per batch, so the deepest it goes is the file's size over
 * this many atoms, which for the largest file a run reads is a few hundred.
 */
const BATCH = 65_536;

type Found = IteratorResult<RegExpExecArray, unknown>;

const isAtom = (found: Found): found is IteratorYieldResult<RegExpExecArray> => found.done !== true;

/**
 * The rest of the file's atoms, read into what has been read so far. The
 * iterator is the one thing here that moves as it is read: it is what
 * `matchAll` answers with, and asking it for the next match is how it is
 * read without holding every match at once.
 */
const readOn = (reading: Reading, atoms: Iterator<RegExpExecArray, unknown>): Reading => {
  const batch = Array.from({ length: BATCH }, () => atoms.next()).filter(isAtom);
  const read = batch.reduce<Reading>(
    (sofar, found) => step(sofar, { text: found.value[0], at: found.value.index }),
    reading,
  );

  return batch.length < BATCH ? read : readOn(read, atoms);
};

/** Every statement in a dump, in the order it holds them. */
export const statementsOf = (source: string): readonly Statement[] =>
  finish(
    readOn(
      {
        source,
        mode: CODE,
        depth: 0,
        tokens: [],
        statements: [],
        cut: false,
        prefix: undefined,
      },
      source.matchAll(ATOM),
    ),
  );
