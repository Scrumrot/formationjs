/**
 * Two texts set side by side, a line at a time: what a run would take out of a
 * file and what it would put in, written as `diff -u` writes it.
 *
 * Here and not from a package, because it is a hundred lines and the CLI's
 * dependencies are what every project that installs it carries. And small on
 * purpose: what is compared is a generated file against the one generated
 * before it, formatted alike, so the two agree nearly everywhere and what
 * differs is found between a shared beginning and a shared end.
 */

/** One line of the two texts: in both, or in one of them. */
export type DiffLine = Readonly<{ kind: "same" | "added" | "removed"; text: string }>;

/**
 * A line without its end, and which end it had: a line break alone, one
 * with a carriage return before it (CRLF, as Windows and a checkout that
 * converts write it), or none, which only the last line of a text that does
 * not end with a break has.
 */
type Line = Readonly<{ text: string; end: "lf" | "crlf" | "none" }>;

/**
 * A text's lines. The break that ends the last one ends it and is not a line
 * after it, so a file is as many lines as an editor counts.
 *
 * The carriage return of a CRLF is taken off the line and kept beside it.
 * Left on, a file checked out with CRLF set beside the same file generated
 * with LF differs on every line, and is shown as every line gone and the
 * same line come: a screen of pairs nobody can tell apart, with whatever
 * did change somewhere among them.
 */
const linesOf = (text: string): readonly Line[] => {
  const ended = text.endsWith("\n");

  return text === ""
    ? []
    : (ended ? text.slice(0, -1) : text).split("\n").map((line, at, lines) =>
        // A last line with no break after it has no end to take off: a
        // carriage return there is a character of the line.
        !ended && at === lines.length - 1
          ? { text: line, end: "none" }
          : line.endsWith("\r")
            ? { text: line.slice(0, -1), end: "crlf" }
            : { text: line, end: "lf" },
      );
};

const textOf = (line: Line): string => line.text;

const same = (text: string): DiffLine => ({ kind: "same", text });
const added = (text: string): DiffLine => ({ kind: "added", text });
const removed = (text: string): DiffLine => ({ kind: "removed", text });

/**
 * How many cells of the table below are worked out before it is given up.
 * Two thousand lines that differ against two thousand: a file rewritten from
 * top to bottom, where "all of that went and all of this came" is as much as
 * a closer reading would say, and is said at once.
 */
const CELLS = 4_000_000;

/**
 * For every place in the two texts, read backwards, how many lines the two
 * share in order up to there: `table[i][j]` is of the last `i` lines of one
 * and the last `j` of the other. Built forwards over the reversed texts so
 * that a row is made by adding to it, each cell from the one before it and
 * the two above.
 */
const shared = (
  before: readonly string[],
  after: readonly string[],
): readonly (readonly number[])[] => {
  const backBefore = [...before].reverse();
  const backAfter = [...after].reverse();

  return backBefore.reduce<number[][]>(
    (rows, line) => {
      const above = rows[rows.length - 1] ?? [];

      rows.push(
        backAfter.reduce<number[]>(
          (cells, other, at) => {
            cells.push(
              line === other ? (above[at] ?? 0) + 1 : Math.max(above[at + 1] ?? 0, cells[at] ?? 0),
            );

            return cells;
          },
          [0],
        ),
      );

      return rows;
    },
    // The first row, of nothing left of one text: made in one step. Made a
    // cell at a time by `concat`, it was copied once for every line of the
    // other text, and one line against twelve thousand was a third of a
    // second of copying before anything was compared.
    [Array.from({ length: after.length + 1 }, () => 0)],
  );
};

type Walk = Readonly<{ i: number; j: number; lines: DiffLine[] }>;

/** The lines between a shared beginning and a shared end, which is where two texts differ. */
const between = (before: readonly string[], after: readonly string[]): readonly DiffLine[] => {
  if (before.length === 0) return after.map(added);
  if (after.length === 0) return before.map(removed);
  if (before.length * after.length > CELLS) return [...before.map(removed), ...after.map(added)];

  const table = shared(before, after);
  // What is left of the two from a place on: the table was built backwards.
  const left = (i: number, j: number): number => table[before.length - i]?.[after.length - j] ?? 0;

  // One step for each line of either text at most, and no recursion: a file
  // of several thousand lines is deeper than a stack.
  return Array.from({ length: before.length + after.length }).reduce<Walk>(
    (walk) => {
      const { i, j, lines } = walk;
      const one = before[i];
      const other = after[j];

      if (one === undefined && other === undefined) return walk;

      if (one !== undefined && one === other) {
        lines.push(same(one));

        return { i: i + 1, j: j + 1, lines };
      }

      // What goes is said before what comes, as it is read: a line that
      // changed is its old text and then its new.
      if (one !== undefined && (other === undefined || left(i + 1, j) >= left(i, j + 1))) {
        lines.push(removed(one));

        return { i: i + 1, j, lines };
      }

      lines.push(added(other ?? ""));

      return { i, j: j + 1, lines };
    },
    { i: 0, j: 0, lines: [] },
  ).lines;
};

/** How many lines two lists begin with alike. */
const alikeFrom = (one: readonly string[], other: readonly string[]): number => {
  const differs = one.findIndex((line, at) => line !== other[at]);

  return differs === -1 ? Math.min(one.length, other.length) : differs;
};

/** Every line of two lists, in order, with what became of it. */
const diffOf = (old: readonly string[], now: readonly string[]): readonly DiffLine[] => {
  const head = alikeFrom(old, now);
  const tail = alikeFrom([...old.slice(head)].reverse(), [...now.slice(head)].reverse());

  return [
    ...old.slice(0, head).map(same),
    ...between(old.slice(head, old.length - tail), now.slice(head, now.length - tail)),
    ...old.slice(old.length - tail).map(same),
  ];
};

/**
 * Every line of the two texts, in order, with what became of it. Lines are
 * set side by side without their ends: see `linesOf`.
 */
export const lineDiff = (before: string, after: string): readonly DiffLine[] =>
  diffOf(linesOf(before).map(textOf), linesOf(after).map(textOf));

/** Lines either side of a change that are shown with it, as `diff -u` shows three. */
const CONTEXT = 3;

type Range = Readonly<{ start: number; end: number }>;

const MARK: Readonly<Record<DiffLine["kind"], string>> = { same: " ", added: "+", removed: "-" };

/** `12,3` for three lines from the twelfth; and for none, the line they would come after. */
const span = (first: number, count: number): string =>
  count === 0 ? `${first},0` : count === 1 ? String(first + 1) : `${first + 1},${count}`;

/**
 * What changes between two texts, as a unified diff without its two file
 * lines: each run of changes under an `@@` line that says where it is, with
 * the lines around it. Empty where no line differs.
 *
 * Two texts can differ and have the same lines: one ends with a line break
 * and the other does not, or one ends its lines CRLF and the other LF. That
 * is said in words, since no line shows it: the bytes do differ, so saying
 * nothing would be false, and no pair of lines would show how.
 *
 * Where lines differ too, they are shown as ever, and that the line ends
 * or how the file ends differ is said once, after them: the last line and
 * not the first, so that what begins the list is still its first `@@`. How
 * the file ends is said of two texts that both have lines: a text with none
 * has no end, and every line of the other is shown.
 */
export const unified = (before: string, after: string): readonly string[] => {
  const old = linesOf(before);
  const now = linesOf(after);
  const lines = diffOf(old.map(textOf), now.map(textOf));
  const changed = lines.flatMap((line, at) => (line.kind === "same" ? [] : [at]));

  // The lines of each text there are before a place in the list.
  const counts = lines.reduce<{ old: number[]; now: number[] }>(
    (counted, line) => {
      const old = counted.old[counted.old.length - 1] ?? 0;
      const now = counted.now[counted.now.length - 1] ?? 0;

      counted.old.push(old + (line.kind === "added" ? 0 : 1));
      counted.now.push(now + (line.kind === "removed" ? 0 : 1));

      return counted;
    },
    { old: [0], now: [0] },
  );
  // A line both texts have, ended CRLF in one and LF in the other. A last
  // line with no end is not one of them: that is how the file ends, which
  // has its own sentence. Asked of the lines the two share, since those are
  // the ones that would have been shown as changed with nothing to see; a
  // line whose text changed is shown as changed either way.
  const ends = lines.some((line, at) => {
    const one = old[counts.old[at] ?? 0]?.end;
    const other = now[counts.now[at] ?? 0]?.end;

    return line.kind === "same" && one !== other && one !== "none" && other !== "none";
  });

  const last = before.endsWith("\n") !== after.endsWith("\n");
  // Said beside lines shown only where both texts have one to end.
  const ending = last && old.length > 0 && now.length > 0;

  if (changed.length === 0) {
    return before === after
      ? []
      : ends && last
        ? [
            "Only the line ends differ (CRLF, or LF), and how the file ends (with a line break, or without).",
          ]
        : ends
          ? ["Only the line ends differ: CRLF, or LF."]
          : ["Only how the file ends differs: with a line break, or without."];
  }

  // Each change with what is around it, and two that touch as one.
  const ranges = changed.reduce<readonly Range[]>((ranges, at) => {
    const start = Math.max(0, at - CONTEXT);
    const end = Math.min(lines.length, at + CONTEXT + 1);
    const last = ranges[ranges.length - 1];

    return last !== undefined && start <= last.end
      ? [...ranges.slice(0, -1), { start: last.start, end }]
      : [...ranges, { start, end }];
  }, []);

  return [
    ...ranges.flatMap(({ start, end }) => {
      const gone = (counts.old[end] ?? 0) - (counts.old[start] ?? 0);
      const come = (counts.now[end] ?? 0) - (counts.now[start] ?? 0);

      return [
        `@@ -${span(counts.old[start] ?? 0, gone)} +${span(counts.now[start] ?? 0, come)} @@`,
        ...lines.slice(start, end).map((line) => `${MARK[line.kind]}${line.text}`),
      ];
    }),
    ...(ends && ending
      ? [
          "The line ends differ too (CRLF, or LF), and how the file ends (with a line break, or without).",
        ]
      : ends
        ? ["The line ends differ too: CRLF, or LF."]
        : ending
          ? ["How the file ends differs too: with a line break, or without."]
          : []),
  ];
};

/** A whole text as one that was not there before: every line of it added. */
export const allAdded = (text: string): readonly string[] => {
  const lines = linesOf(text).map(textOf);

  return lines.length === 0
    ? []
    : [`@@ -0,0 +${span(0, lines.length)} @@`, ...lines.map((line) => `+${line}`)];
};
