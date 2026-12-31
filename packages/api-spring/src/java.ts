import { camelCase, pascalCase, withoutUnseen } from "@formationjs/core";

/**
 * Java text: literals, names, comments, and how a long expression is broken.
 *
 * There is no formatter to hand this output to. google-java-format is a jar,
 * and running one needs a JDK where the files are written, so what the emitter
 * prints is the layout itself: four spaces, and eight more for the rest of a
 * line, at a hundred characters.
 */

/** Words Java keeps, the three literals, and `_`, none of which can name anything. */
const KEYWORDS: ReadonlySet<string> = new Set(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null _".split(
    " ",
  ),
);

/**
 * What a record's component cannot be called: the methods of `Object` that
 * take nothing, which its accessor would hide.
 */
const OBJECT_METHODS: ReadonlySet<string> = new Set([
  "clone",
  "finalize",
  "getClass",
  "hashCode",
  "notify",
  "notifyAll",
  "toString",
  "wait",
]);

export const isKeyword = (word: string): boolean => KEYWORDS.has(word);

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  "\\": "\\\\",
  "\b": "\\b",
  "\f": "\\f",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/**
 * Text as a Java literal. What is not printable ASCII is written as its
 * escape, so that a file means the same whatever encoding a compiler reads it
 * in, and shows whoever reads it what it holds.
 */
export const javaString = (text: string): string =>
  `"${text.replace(
    /["\\]|[^\x20-\x7e]/g,
    (unit) => ESCAPES[unit] ?? `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )}"`;

/**
 * Text of several lines as a Java text block, each line under `indent`, which
 * the compiler takes off again. It ends in a new line, whatever the text did.
 */
export const javaTextBlock = (text: string, indent: string): readonly string[] => [
  `${indent}"""`,
  ...text.split("\n").map((line) =>
    line === ""
      ? ""
      : `${indent}${line
          .replace(
            /\\|"(?="")|[^\x20-\x7e]/g,
            (unit) =>
              // A quote as itself, unless two more follow it and would end the block.
              ESCAPES[unit] ?? `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
          )
          // A space at the end of a line is taken off, unless it is written so.
          .replace(/ $/, "\\s")}`,
  ),
  `${indent}"""`,
];

/** A number as a `double` literal. */
export const javaDouble = (value: number): string =>
  Number.isInteger(value) && Math.abs(value) < 1e15 ? `${value}.0` : String(value);

const asName = (words: string, fallback: string): string => {
  const ascii = words.replace(/[^A-Za-z0-9]/g, "");

  return ascii === "" ? fallback : /^[0-9]/.test(ascii) ? `${fallback}${ascii}` : ascii;
};

/** A property's name as a record's component. The name itself is kept beside it, for the JSON. */
export const componentName = (name: string): string => {
  const ident = asName(camelCase(name), "field");

  return isKeyword(ident) || OBJECT_METHODS.has(ident) ? `${ident}Value` : ident;
};

export const typeName = (name: string): string => asName(pascalCase(name), "Field");

/** An option as an enum's constant: `in-progress` is `IN_PROGRESS`. */
export const constantName = (value: string): string => {
  const words = value
    .split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/)
    .filter((word) => word !== "")
    .join("_")
    .toUpperCase();

  return /^[A-Z]/.test(words) ? words : words === "" ? "OPTION" : `OPTION_${words}`;
};

/**
 * Names told apart, each by the first number that does it. Without regard to
 * case where `folded`: a type is a file, and two files that differ in case are
 * one file on Windows and on a Mac.
 */
export const uniquely = (
  names: readonly string[],
  taken: readonly string[] = [],
  folded = false,
): readonly string[] => {
  const key = (name: string): string => (folded ? name.toLowerCase() : name);

  return names.reduce<readonly string[]>((told, name) => {
    const used = new Set([...taken, ...told].map(key));
    const count = Array.from({ length: used.size + 1 }, (_, at) => at + 2).find(
      (at) => !used.has(key(`${name}${at}`)),
    );

    return [...told, used.has(key(name)) ? `${name}${count}` : name];
  }, []);
};

/** How wide a line of Java is let be. */
const WIDTH = 100;

/** What the rest of a broken line stands in by. */
const REST = "        ";

const wrapped = (words: readonly string[], width: number): readonly string[] =>
  words.reduce<readonly string[]>((lines, word) => {
    const last = lines.at(-1);

    return last === undefined || last.length + word.length + 1 > width
      ? [...lines, word]
      : [...lines.slice(0, -1), `${last} ${word}`];
  }, []);

/**
 * Prose as it can stand in a Javadoc comment: nothing that closes the
 * comment, that Javadoc reads as a tag, or that the compiler reads as an
 * escape, which it does in a comment too (`\u` with no digits after it does
 * not compile).
 */
const inComment = (text: string): string =>
  withoutUnseen(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\\/g, "&#92;")
    .replace(/@/g, "&#64;")
    .replace(/\*\//g, "*&#47;");

/** Prose of a schema's, in lines for a Javadoc comment, after a tag of the comment's own. */
export const proseLines = (text: string, tag?: string): readonly string[] =>
  wrapped(
    [
      ...(tag === undefined ? [] : [tag]),
      ...inComment(text)
        .split(/\s+/)
        .filter((word) => word !== ""),
    ],
    WIDTH - 12,
  );

/** A Javadoc comment, on one line where it fits. */
export const javadoc = (lines: readonly string[], indent = ""): readonly string[] =>
  lines.length === 0
    ? []
    : lines.length === 1
      ? [`${indent}/** ${lines[0]} */`]
      : [
          `${indent}/**`,
          ...lines.map((line) => `${indent} *${line === "" ? "" : ` ${line}`}`),
          `${indent} */`,
        ];

/**
 * An expression, as far as laying it out needs to know one: text that is not
 * broken, a call that breaks between its arguments, and a chain of calls that
 * breaks before each.
 */
export type Expression =
  | string
  | Readonly<{ kind: "call"; head: string; args: readonly Expression[] }>
  | Readonly<{ kind: "chain"; on: Expression; calls: readonly Expression[] }>;

export const call = (head: string, args: readonly Expression[]): Expression => ({
  kind: "call",
  head,
  args,
});

export const chain = (on: Expression, calls: readonly Expression[]): Expression =>
  calls.length === 0 ? on : { kind: "chain", on, calls };

const flat = (expression: Expression): string => {
  if (typeof expression === "string") return expression;
  switch (expression.kind) {
    case "call":
      return `${expression.head}(${expression.args.map(flat).join(", ")})`;
    case "chain":
      return `${flat(expression.on)}${expression.calls.map((each) => `.${flat(each)}`).join("")}`;
  }
};

/**
 * An expression in lines, the first of them to follow `before` and the last to
 * be followed by `after`. Whole where it fits.
 */
export const laidOut = (
  expression: Expression,
  before: string,
  after: string,
  indent: string,
): readonly string[] => {
  const whole = `${before}${flat(expression)}${after}`;

  if (typeof expression === "string" || whole.length <= WIDTH) return [whole];

  const inner = `${indent}${REST}`;

  switch (expression.kind) {
    case "call":
      return expression.args.length === 0
        ? [whole]
        : [
            `${before}${expression.head}(`,
            ...expression.args.flatMap((arg, at, all) =>
              laidOut(arg, inner, at === all.length - 1 ? `)${after}` : ",", inner),
            ),
          ];
    case "chain":
      return [
        ...laidOut(expression.on, before, "", indent),
        ...expression.calls.flatMap((each, at, all) =>
          laidOut(each, `${inner}.`, at === all.length - 1 ? after : "", inner),
        ),
      ];
  }
};
