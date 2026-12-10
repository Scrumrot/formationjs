/**
 * Text that might match a pattern, written by reading the pattern.
 *
 * A schema says `^[A-Z]{3}-\d{4}$` and an example record needs a value for
 * that field. Guessing ("example") fails every pattern worth writing, and a
 * library that samples any regular expression is a dependency for one line of
 * one generated file. So this reads the part of the syntax that schemas
 * actually use (literals, classes, groups, alternatives, counts) and writes
 * the plainest text that follows it.
 *
 * It is allowed to be wrong, and it is allowed to give up. Nothing here is
 * trusted: the caller tests every sample against the real `RegExp` and against
 * the field's other rules, and a sample that fails is no sample. What this
 * cannot read (a lookahead, a backreference, a Unicode property) comes back
 * as `undefined`, and the field then has no example the generator can make,
 * which the run says.
 */

type Node =
  /** One character, any of these. In the order they are preferred. */
  | Readonly<{ kind: "chars"; among: readonly string[] }>
  /** Matches without taking a character: an anchor, a word boundary. */
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "sequence"; parts: readonly Node[] }>
  | Readonly<{ kind: "choice"; options: readonly Node[] }>
  | Readonly<{ kind: "repeat"; of: Node; min: number; max: number | undefined }>;

type Parsed<T> = Readonly<{ value: T; next: number }> | undefined;

const range = (from: string, to: string): readonly string[] => {
  const first = from.codePointAt(0) ?? 0;
  const last = to.codePointAt(0) ?? 0;

  // A class like `[\u0000-￿]` is "anything". Its first hundred members
  // are no better a sample than a letter, and the list is only ever indexed.
  return last < first
    ? []
    : Array.from({ length: Math.min(last - first + 1, 96) }, (_, offset) =>
        String.fromCodePoint(first + offset),
      );
};

const LOWER = range("a", "z");
const UPPER = range("A", "Z");
const DIGITS = range("0", "9");
const WORD = [...LOWER, ...UPPER, ...DIGITS, "_"];
/** What a negated class or a "not a digit" is answered from, plainest first. */
const ANY = [...LOWER, ...UPPER, ...DIGITS, " ", "_", "-", "."];

/** The characters a class escape stands for, or `undefined` for one that is not a class. */
const CLASS_ESCAPES: Readonly<Record<string, readonly string[]>> = {
  d: DIGITS,
  w: WORD,
  s: [" "],
  D: LOWER,
  S: LOWER,
  W: ["-", " ", "."],
};

const CONTROL_ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  r: "\r",
  t: "\t",
  f: "\f",
  v: "\v",
  0: "\0",
};

const hex = (source: string, at: number, digits: number): Parsed<readonly string[]> => {
  const text = source.slice(at, at + digits);

  return text.length === digits && /^[0-9a-fA-F]+$/.test(text)
    ? { value: [String.fromCodePoint(Number.parseInt(text, 16))], next: at + digits }
    : undefined;
};

/**
 * What follows a backslash, as the characters it can stand for. `at` is the
 * index after the backslash. A backreference (`\1`, `\k<name>`) and a Unicode
 * property (`\p{L}`) are not read: neither is a set of characters that can be
 * written down here.
 */
const escapeAt = (source: string, at: number): Parsed<readonly string[]> => {
  const char = source[at];

  if (char === undefined) return undefined;

  const stands = CLASS_ESCAPES[char];

  if (stands !== undefined) return { value: stands, next: at + 1 };
  if (char === "x") return hex(source, at + 1, 2);
  if (char === "u") return hex(source, at + 1, 4);

  const control = CONTROL_ESCAPES[char];

  if (control !== undefined) return { value: [control], next: at + 1 };

  // Any other letter or digit after a backslash means something (a boundary is
  // handled by the caller, the rest are not handled at all). Punctuation
  // escaped is that punctuation.
  return /[A-Za-z0-9]/.test(char) ? undefined : { value: [char], next: at + 1 };
};

type ClassItems = Readonly<{ members: readonly string[]; next: number }>;

/** One member of a class, or a range of them, starting at `at`. */
const classItemAt = (source: string, at: number): Parsed<readonly string[]> => {
  const char = source[at];

  if (char === undefined) return undefined;

  const first =
    char === "\\" ? escapeAt(source, at + 1) : { value: [char] as readonly string[], next: at + 1 };

  if (first === undefined) return undefined;

  const from = first.value.length === 1 ? first.value[0] : undefined;
  const to = source[first.next + 1];

  // `a-z`, and not the hyphen that ends a class (`[a-]`).
  return from !== undefined &&
    source[first.next] === "-" &&
    to !== undefined &&
    to !== "]" &&
    to !== "\\"
    ? { value: range(from, to), next: first.next + 2 }
    : first;
};

const classItemsFrom = (
  source: string,
  at: number,
  members: readonly string[],
): Parsed<ClassItems> => {
  if (source[at] === undefined) return undefined;
  if (source[at] === "]") return { value: { members, next: at + 1 }, next: at + 1 };

  const item = classItemAt(source, at);

  return item === undefined
    ? undefined
    : classItemsFrom(source, item.next, [...members, ...item.value]);
};

/** A class, from the character after its `[`. */
const classAt = (source: string, at: number): Parsed<Node> => {
  const negated = source[at] === "^";
  const items = classItemsFrom(source, negated ? at + 1 : at, []);

  if (items === undefined) return undefined;

  const among = negated
    ? ANY.filter((char) => !items.value.members.includes(char))
    : items.value.members;

  return among.length === 0 ? undefined : { value: { kind: "chars", among }, next: items.next };
};

/** How a group opens, as the index its contents start at. Lookarounds are not read. */
const groupStart = (source: string, at: number): number | undefined => {
  if (source[at] !== "?") return at;
  if (source[at + 1] === ":") return at + 2;

  // `(?<name>` and not `(?<=` or `(?<!`.
  const named = /^\?<[A-Za-z_$][\w$]*>/.exec(source.slice(at));

  return named === null ? undefined : at + named[0].length;
};

const atomAt = (source: string, at: number): Parsed<Node> => {
  const char = source[at];

  switch (char) {
    case undefined:
    case "|":
    case ")":
    // A count with nothing before it to count.
    case "*":
    case "+":
    case "?":
      return undefined;
    case "^":
    case "$":
      return { value: { kind: "empty" }, next: at + 1 };
    case ".":
      return { value: { kind: "chars", among: LOWER }, next: at + 1 };
    case "[":
      return classAt(source, at + 1);
    case "(": {
      const start = groupStart(source, at + 1);
      const inner = start === undefined ? undefined : choiceAt(source, start);

      return inner === undefined || source[inner.next] !== ")"
        ? undefined
        : { value: inner.value, next: inner.next + 1 };
    }
    case "\\": {
      if (source[at + 1] === "b" || source[at + 1] === "B") {
        return { value: { kind: "empty" }, next: at + 2 };
      }

      const escaped = escapeAt(source, at + 1);

      return escaped === undefined
        ? undefined
        : { value: { kind: "chars", among: escaped.value }, next: escaped.next };
    }
    // Everything else is itself, a brace that opens no count included.
    default:
      return { value: { kind: "chars", among: [char] }, next: at + 1 };
  }
};

type Count = Readonly<{ min: number; max: number | undefined }>;

const countAt = (source: string, at: number): Parsed<Count> => {
  const char = source[at];
  const simple: Readonly<Record<string, Count>> = {
    "*": { min: 0, max: undefined },
    "+": { min: 1, max: undefined },
    "?": { min: 0, max: 1 },
  };
  const braces = /^\{(\d+)(?:(,)(\d*))?\}/.exec(source.slice(at));
  const found: Parsed<Count> =
    char !== undefined && simple[char] !== undefined
      ? { value: simple[char], next: at + 1 }
      : braces === null
        ? undefined
        : {
            value: {
              min: Number(braces[1]),
              max:
                braces[2] === undefined
                  ? Number(braces[1])
                  : braces[3] === undefined || braces[3] === ""
                    ? undefined
                    : Number(braces[3]),
            },
            next: at + braces[0].length,
          };

  // A trailing `?` makes a count lazy, which changes what a match takes and
  // not whether there is one.
  return found !== undefined && source[found.next] === "?"
    ? { ...found, next: found.next + 1 }
    : found;
};

const sequenceFrom = (source: string, at: number, parts: readonly Node[]): Parsed<Node> => {
  const char = source[at];

  if (char === undefined || char === "|" || char === ")") {
    return { value: { kind: "sequence", parts }, next: at };
  }

  const atom = atomAt(source, at);

  if (atom === undefined) return undefined;

  const count = countAt(source, atom.next);

  // An anchor cannot be counted: `^*` is not a pattern at all.
  if (count !== undefined && atom.value.kind === "empty") return undefined;

  return count === undefined
    ? sequenceFrom(source, atom.next, [...parts, atom.value])
    : sequenceFrom(source, count.next, [
        ...parts,
        { kind: "repeat", of: atom.value, min: count.value.min, max: count.value.max },
      ]);
};

const optionsFrom = (source: string, at: number, options: readonly Node[]): Parsed<Node> => {
  const sequence = sequenceFrom(source, at, []);

  if (sequence === undefined) return undefined;

  const all = [...options, sequence.value];

  return source[sequence.next] === "|"
    ? optionsFrom(source, sequence.next + 1, all)
    : {
        value: all.length === 1 ? sequence.value : { kind: "choice", options: all },
        next: sequence.next,
      };
};

// A function declaration and not a `const`, because a group's contents are
// alternatives again: `atomAt` calls this and this calls `atomAt`.
function choiceAt(source: string, at: number): Parsed<Node> {
  return optionsFrom(source, at, []);
}

type Writing = Readonly<{
  /** How many times an open-ended count is taken. */
  want: number;
  /** Which of two samples this is: where it starts in every list it picks from. */
  shift: number;
}>;

/**
 * Writes one text a node matches. `at` is how much has been written before
 * it, which is what makes `[A-Z]+` come out as "ABC" and not "AAA": each
 * character is picked by its position, so a sample reads as an example and
 * two samples of one pattern differ.
 */
const write = (node: Node, at: number, how: Writing): string => {
  switch (node.kind) {
    case "empty":
      return "";
    case "chars":
      return node.among[(at + how.shift) % node.among.length] ?? "";
    case "sequence":
      return node.parts.reduce(
        (written, part) => written + write(part, at + written.length, how),
        "",
      );
    case "choice":
      return write(node.options[how.shift % node.options.length] ?? { kind: "empty" }, at, how);
    case "repeat": {
      const times = Math.max(node.min, Math.min(how.want, node.max ?? how.want));

      return Array.from({ length: times }).reduce<string>(
        (written) => written + write(node.of, at + written.length, how),
        "",
      );
    }
  }
};

/**
 * How many times an open-ended count is tried at, shortest first. A minimum
 * length is met by trying longer, not by working out which count to raise.
 */
const WANTS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64, 100, 128, 200, 256] as const;

/**
 * Samples of a pattern, plainest first, for the caller to test: none when the
 * pattern is not one this reads. `shift` is 0 for a first sample and 1 for a
 * second that differs from it wherever the pattern allows two texts.
 */
export const samplesOf = (pattern: string, shift: number): readonly string[] => {
  const parsed = choiceAt(pattern, 0);

  return parsed === undefined || parsed.next !== pattern.length
    ? []
    : [...new Set(WANTS.map((want) => write(parsed.value, 0, { want, shift })))];
};
