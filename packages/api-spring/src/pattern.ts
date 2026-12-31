import { patternRegExp } from "@formationjs/core";

/**
 * A schema's pattern, in the words `java.util.regex` has for it.
 *
 * A pattern is JavaScript's (JSON Schema says so), and Java's expressions look
 * the same and are not. `$` is also before a last line break, `.` stops at one
 * more line end, `\s` leaves out most of Unicode's spaces, `\b` changed its
 * mind in JDK 19, and `[a&&b]` is an intersection. Handed over as it is, a
 * pattern compiles and means something else, which nobody is told.
 *
 * So each piece is written again, as something the two languages read alike,
 * and a piece there is no such writing for is refused by name. What comes out
 * is only ever escaped literals, explicit sets, groups that keep nothing,
 * counts, `|`, `^`, `\z` and lookahead.
 *
 * With no flag, JavaScript reads text by UTF-16 unit. Java cannot be told to,
 * so the kit's `TextPattern` gives each half of a pair a character of its own
 * (`APART`), and a half in the pattern is written as that character here.
 */
export type Translated =
  | Readonly<{ kind: "translated"; expression: string; byUnit: boolean }>
  | Readonly<{ kind: "refused"; because: string }>;

/** What a surrogate is moved by where text is read by unit: `TextPattern.APART` in the kit. */
const APART = 0x100000;

const LAST = 0x10ffff;
const HALVES = [0xd800, 0xdfff] as const;

type Range = readonly [from: number, to: number];

/** One thing in a set: characters, or what Java itself has a name for. */
type Member =
  | Readonly<{ kind: "ranges"; ranges: readonly Range[] }>
  | Readonly<{ kind: "property"; text: string }>;

const DIGITS: readonly Range[] = [[0x30, 0x39]];
const WORD: readonly Range[] = [
  [0x30, 0x39],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
];
/** JavaScript's white space and line ends, in order. */
const SPACE: readonly Range[] = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];
const LINE_ENDS: readonly Range[] = [
  [0x0a, 0x0a],
  [0x0d, 0x0d],
  [0x2028, 0x2029],
];

/** Everything outside a set of ranges that are in order and do not meet. */
const outside = (ranges: readonly Range[]): readonly Range[] => {
  const starts = [0, ...ranges.map(([, to]) => to + 1)];
  const ends = [...ranges.map(([from]) => from - 1), LAST];

  return starts.flatMap((from, at): readonly Range[] => {
    const to = ends[at] ?? LAST;

    return from > to ? [] : [[from, to]];
  });
};

const SHORTHANDS: Readonly<Record<string, readonly Range[]>> = {
  d: DIGITS,
  D: outside(DIGITS),
  w: WORD,
  W: outside(WORD),
  s: SPACE,
  S: outside(SPACE),
};

const CONTROLS: Readonly<Record<string, number>> = { t: 9, n: 10, v: 11, f: 12, r: 13 };

/**
 * The general categories, by the short names both languages have. Others
 * (scripts, `Alphabetic`) are spelled or drawn differently in the two. `C`,
 * `Cn` and `Cs` are left out as well: they hold what no version of Unicode has
 * yet given a character to, and halves.
 */
const CATEGORY =
  /^(?:(?:gc|General_Category)=)?(L[ultmo]?|M[nce]?|N[dlo]?|P[cdseifo]?|S[mcko]?|Z[slp]?|C[cfo])$/;

const one = (point: number): string =>
  /[A-Za-z0-9]/.test(String.fromCodePoint(point))
    ? String.fromCodePoint(point)
    : point > 0x20 && point < 0x7f
      ? `\\${String.fromCodePoint(point)}`
      : `\\x{${point.toString(16)}}`;

const shown = ([from, to]: Range): string => (from === to ? one(from) : `${one(from)}-${one(to)}`);

/** Characters as the text a pattern is asked of has them: a half is moved where it is read by unit. */
const moved = (ranges: readonly Range[], byUnit: boolean): readonly Range[] =>
  !byUnit
    ? ranges
    : ranges.flatMap(([from, to]): readonly Range[] => {
        const low = Math.max(from, HALVES[0]);
        const high = Math.min(to, HALVES[1]);

        return low > high
          ? [[from, to]]
          : [
              ...(from < low ? [[from, low - 1] as const] : []),
              [low + APART, high + APART],
              ...(to > high ? [[high + 1, to] as const] : []),
            ];
      });

const setOf = (members: readonly Member[], negated: boolean, byUnit: boolean): string => {
  const inner = members
    .map((member) =>
      member.kind === "property" ? member.text : moved(member.ranges, byUnit).map(shown).join(""),
    )
    .join("");

  // A set of nothing holds no character, and everything but nothing is any.
  return inner === ""
    ? negated
      ? `[${shown([0, LAST])}]`
      : "(?!)"
    : `[${negated ? "^" : ""}${inner}]`;
};

const WORD_SET = setOf([{ kind: "ranges", ranges: WORD }], false, false);

/** A pattern in the pieces it is read by. The order matters: the longest reading of each comes first. */
const PIECES =
  /\\u\{[0-9a-fA-F]+\}|\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}|\\c[A-Za-z]|\\[pP]\{[^}]*\}|\\[\s\S]|\(\?(?::|=|!|<=|<!|<[^>]*>)|\(\?|[*+?]\??|\{\d+(?:,\d*)?\}\??|[\s\S]/gu;

const SET = /\[(?:\\[\s\S]|[^\]\\])*\]/gu;

type Piece = Readonly<{ kind: "set" | "piece"; text: string }>;

/** Without the flag, a piece that is a pair is two: JavaScript reads each half for itself. */
const byHalves = (text: string, byUnit: boolean): readonly string[] =>
  byUnit && /^[\u{10000}-\u{10ffff}]$/u.test(text)
    ? text.split("")
    : byUnit && /^\\u[^{]{4}\\u/.test(text)
      ? [text.slice(0, 6), text.slice(6)]
      : [text];

const pieces = (text: string, byUnit: boolean): readonly string[] =>
  (text.match(PIECES) ?? []).flatMap((piece) => byHalves(piece, byUnit));

const piecesOf = (pattern: string, byUnit: boolean): readonly Piece[] => {
  // An escaped bracket opens no set, so what is escaped is stepped over first.
  const tokens = pattern.match(new RegExp(`\\\\[\\s\\S]|${SET.source}|[^\\\\[]+`, "gu")) ?? [];
  const runs = tokens.reduce<readonly Piece[]>((all, text) => {
    const last = all.at(-1);

    return text.startsWith("[")
      ? [...all, { kind: "set", text }]
      : last?.kind === "piece"
        ? [...all.slice(0, -1), { kind: "piece", text: last.text + text }]
        : [...all, { kind: "piece", text }];
  }, []);

  return runs.flatMap((run): readonly Piece[] =>
    run.kind === "set" ? [run] : pieces(run.text, byUnit).map((text) => ({ kind: "piece", text })),
  );
};

type Read =
  | Readonly<{ kind: "character"; point: number }>
  | Readonly<{ kind: "member"; member: Member }>
  | Readonly<{ kind: "refused"; because: string }>;

const character = (point: number): Read => ({ kind: "character", point });
const refused = (because: string) => ({ kind: "refused", because }) as const;

/** An escape that stands for a character, or for a set of them, inside brackets and out. */
const escapeRead = (text: string, byUnit: boolean): Read => {
  const letter = text.charAt(1);
  const shorthand = SHORTHANDS[letter];
  const control = CONTROLS[letter];

  if (/^\\u\{/.test(text) && byUnit) return refused(`"${text}" without the u flag`);
  if (/^\\u\{/.test(text)) return character(Number.parseInt(text.slice(3, -1), 16));
  if (/^\\u.{4}\\u/.test(text)) {
    return character(
      0x10000 +
        (Number.parseInt(text.slice(2, 6), 16) - 0xd800) * 0x400 +
        (Number.parseInt(text.slice(8), 16) - 0xdc00),
    );
  }
  if (/^\\(?:u.{4}|x..)$/.test(text)) return character(Number.parseInt(text.slice(2), 16));
  if (/^\\c.$/.test(text)) return character(text.charCodeAt(2) % 32);
  if (/^\\[pP]\{/.test(text)) {
    const category = byUnit ? undefined : CATEGORY.exec(text.slice(3, -1))?.[1];

    return category === undefined
      ? refused(`the property ${text}`)
      : { kind: "member", member: { kind: "property", text: `\\${letter}{${category}}` } };
  }
  if (shorthand !== undefined) {
    return { kind: "member", member: { kind: "ranges", ranges: shorthand } };
  }
  if (control !== undefined) return character(control);
  if (letter === "0") return character(0);
  // A number is a group read again, or an octal, by what else the pattern
  // holds. `\c` and `\k` that are not whole mean one thing or another too.
  return /[1-9ck]/.test(letter) ? refused(`"${text}"`) : character(text.codePointAt(1) ?? 0);
};

const readPiece = (text: string, byUnit: boolean): Read =>
  text.startsWith("\\") && text.length > 1
    ? escapeRead(text, byUnit)
    : character(text.codePointAt(0) ?? 0);

/** Half a pair in a pattern read by character: each language finds it in different places. */
const isLoneHalf = (read: Read, byUnit: boolean): boolean =>
  !byUnit && read.kind === "character" && read.point >= HALVES[0] && read.point <= HALVES[1];

const translatedSet = (
  text: string,
  byUnit: boolean,
): string | Extract<Read, { kind: "refused" }> => {
  const negated = text.startsWith("[^");
  // What is one piece outside brackets (a count, the start of a group) is its
  // characters inside them.
  const bare = pieces(text.slice(negated ? 2 : 1, -1), byUnit).flatMap((piece) =>
    piece.startsWith("\\") ? [piece] : [...piece],
  );
  const inner = bare.map((piece): Read =>
    piece === "\\b" ? character(8) : readPiece(piece, byUnit),
  );
  const bad = inner.find((read) => read.kind === "refused");
  const half = inner.some((read) => isLoneHalf(read, byUnit));

  if (bad?.kind === "refused") return bad;
  if (half) return refused("half of a surrogate pair");

  // A hyphen between two characters is a range. Anywhere else it is itself,
  // and so is one beside a shorthand, which has no first or last character.
  const read = inner.reduce<Readonly<{ members: readonly Member[]; skip: number }>>(
    ({ members, skip }, item, at) => {
      const end = inner[at + 2];

      return skip > 0
        ? { members, skip: skip - 1 }
        : item.kind === "character" && bare[at + 1] === "-" && end?.kind === "character"
          ? {
              members: [...members, { kind: "ranges", ranges: [[item.point, end.point]] }],
              skip: 2,
            }
          : item.kind === "character"
            ? {
                members: [...members, { kind: "ranges", ranges: [[item.point, item.point]] }],
                skip: 0,
              }
            : item.kind === "member"
              ? { members: [...members, item.member], skip: 0 }
              : { members, skip };
    },
    { members: [], skip: 0 },
  );

  return setOf(read.members, negated, byUnit);
};

type Walk = Readonly<{
  out: readonly string[];
  /** What each open group is: whether it only looks. */
  open: readonly boolean[];
  /** Whether the piece before was the end of a group that only looks. */
  looked: boolean;
  because?: string;
}>;

/** The most a count may say. Java holds one in an int. */
const MOST_COUNTED = 2 ** 31 - 1;

const step =
  (byUnit: boolean) =>
  (walk: Walk, piece: Piece): Walk => {
    const { text } = piece;
    const add = (written: string): Walk => ({
      ...walk,
      out: [...walk.out, written],
      looked: false,
    });
    const refuse = (because: string): Walk => ({ ...walk, because });

    if (walk.because !== undefined) return walk;
    if (piece.kind === "set") {
      const set = translatedSet(text, byUnit);

      return typeof set === "string" ? add(set) : refuse(set.because);
    }
    if (/^(?:[*+?]|\{\d+)/.test(text)) {
      const counts = (text.match(/\d+/g) ?? []).map(Number);

      return walk.looked
        ? refuse("a lookahead that is counted")
        : counts.some((count) => count > MOST_COUNTED)
          ? refuse(`the count ${text}`)
          : add(text);
    }
    if (text === "(?<=" || text === "(?<!") return refuse("a lookbehind");
    if (text === "(?") return refuse("a group with flags of its own");
    if (text.startsWith("(")) {
      const looks = text === "(?=" || text === "(?!";

      // Nothing reads a group again, so none has to be kept, or named.
      return { ...add(looks ? text : "(?:"), open: [...walk.open, looks] };
    }
    switch (text) {
      case ")":
        return { ...add(text), open: walk.open.slice(0, -1), looked: walk.open.at(-1) === true };
      case "|":
      case "^":
        return add(text);
      case "$":
        return add("\\z");
      case ".":
        return add(setOf([{ kind: "ranges", ranges: LINE_ENDS }], true, byUnit));
      case "\\b":
        return add(`(?:(?<=${WORD_SET})(?!${WORD_SET})|(?<!${WORD_SET})(?=${WORD_SET}))`);
      case "\\B":
        return add(`(?:(?<=${WORD_SET})(?=${WORD_SET})|(?<!${WORD_SET})(?!${WORD_SET}))`);
      // Every other piece is a character, or an escape that is one or a set.
      default: {
        const read = readPiece(text, byUnit);

        if (read.kind === "refused") return refuse(read.because);
        if (isLoneHalf(read, byUnit)) return refuse("half of a surrogate pair");
        return add(
          read.kind === "character"
            ? moved([[read.point, read.point]], byUnit)
                .map(shown)
                .join("")
            : setOf([read.member], false, byUnit),
        );
      }
    }
  };

export const translatePattern = (pattern: string): Translated => {
  const expression = patternRegExp(pattern);

  if (expression === undefined) return refused("it is no pattern to JavaScript either");
  // An octal, which is what a nought before another digit is.
  if (/\\0\d/.test(pattern.replace(/\\\\/g, ""))) return refused("an octal escape");

  const byUnit = expression.flags === "";
  const walked = piecesOf(pattern, byUnit).reduce(step(byUnit), {
    out: [],
    open: [],
    looked: false,
  });

  return walked.because === undefined
    ? { kind: "translated", expression: walked.out.join(""), byUnit }
    : refused(walked.because);
};
