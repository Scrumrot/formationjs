/**
 * Blocks: how a layer adds to a Markdown file where every other file it has
 * replaces the base's whole.
 *
 * A README is the one file of a template that every choice has something to
 * say in and nobody can merge by key. Replaced whole, each choice carried a
 * copy of it: a way of signing in was a README of some 1,900 lines of which
 * 1,400 were the base's, kept in step with it and with the other copies by
 * hand and by tests that compared them. A fix to the base's text was a fix
 * to make three times, and the third was the one forgotten.
 *
 * So a Markdown file may mark places in itself, each with a name:
 *
 *     <!-- formation:block who-is-calling -->
 *     Nobody is asked who they are.
 *     <!-- formation:end -->
 *
 * and a layer's file at the same path may be those places and nothing else:
 *
 *     <!-- formation:blocks -->
 *
 *     <!-- formation:block who-is-calling -->
 *     Every request carries a token, and ...
 *     <!-- formation:end -->
 *
 * Laid over the first, the second puts its lines where the first has that
 * name, and leaves the rest of the file as it is. When every layer has been
 * laid the marks are taken out, so the project's file has none: what was
 * between them stays, as text like the text around it.
 *
 * What it is deliberately not:
 *
 * - Not sections by heading, which was the first idea. Measured on the two
 *   READMEs there were copies of, most headings had a changed line somewhere
 *   under them, and a section replaced whole is still most of the file
 *   copied. A named place is as small as what differs.
 * - Not a condition inside the file (`{{#if oidc}}`). A template has no `if`
 *   in it (see `template.ts`), and this keeps that: the base's file is a
 *   whole document that reads as the default choice with its marks left in
 *   or taken out, and a layer's blocks are whole paragraphs that say what
 *   they say.
 * - Not nested, and not ordered by the layer. Where a block goes is the
 *   base's to say, once.
 *
 * The marks are HTML comments so that the file is still Markdown, to a
 * formatter and to somebody reading it on a forge, before a project is made
 * from it. Each is a line of its own, starting in the first column, with an
 * empty line on either side of it as a formatter leaves one (`finished` says
 * what becomes of those). A block's lines are every line between its marks,
 * as they are: a layer's replace the base's, empty lines and all.
 *
 * Laying is total and keeps the laws every layer is held to
 * (`laws/layering.test.ts`): it never fails, a layer laid twice is laid once,
 * and three group freely. What is wrong with a file is found by asking, in
 * `strangers` and in `finished`, and reported by whoever reads the template.
 */

/** The first line of a file that is a layer's blocks and not a document. */
export const BLOCKS = "<!-- formation:blocks -->";

/** The line a block ends at. Blocks do not nest, so it names nothing. */
const CLOSES = "<!-- formation:end -->";

/** The line a block begins at, and its name: lower-case words with hyphens between them. */
const OPENS = /^<!-- formation:block ([a-z0-9]+(?:-[a-z0-9]+)*) -->$/;

/**
 * A line as it is compared with a mark. A file saved with Windows line
 * endings has a carriage return at the end of each line once it is split at
 * the line feeds, and a mark is a mark either way. The line itself is kept
 * as it came, so the file is written back with the endings it had.
 */
const bare = (line: string): string => (line.endsWith("\r") ? line.slice(0, -1) : line);

/**
 * The mark some editors begin a file with (a byte order mark, which Notepad
 * writes and which reading a file as text keeps). It is not a character of
 * the first line to anybody who wrote the file.
 */
const BOM = "\uFEFF";

/**
 * A file's text with that mark taken off, and the mark beside it to be put
 * back where the file is written again.
 *
 * Everything below that reads a text takes one of these and not a string,
 * and `stripped` is the only thing that makes one. The mark was first
 * taken off where a file is asked whether it is blocks, and not where its
 * lines are read: so a document that began with the mark and then, on the
 * same line, with a block's opening had no block there to anything that
 * looked, its layer's lines went nowhere, and the closing line was one with
 * nothing open. A reader that cannot be handed the text with the mark on
 * cannot be the next one to forget it.
 */
type Stripped = Readonly<{ bom: "" | typeof BOM; text: string }>;

const stripped = (text: string): Stripped =>
  text.startsWith(BOM) ? { bom: BOM, text: text.slice(BOM.length) } : { bom: "", text };

type Block = Readonly<{
  kind: "block";
  name: string;
  /** The two marks as the file has them, to be written back as they were. */
  opens: string;
  closes: string;
  lines: readonly string[];
}>;

type Segment = Readonly<{ kind: "text"; lines: readonly string[] }> | Block;

type Read =
  | Readonly<{ kind: "read"; segments: readonly Segment[] }>
  | Readonly<{ kind: "broken"; why: string }>;

type Reading = Readonly<{
  segments: readonly Segment[];
  /** The block whose opening mark has been read and whose closing mark has not. */
  open: Readonly<{ name: string; opens: string; at: number; lines: readonly string[] }> | undefined;
  why: string | undefined;
}>;

const isBlock = (segment: Segment): segment is Block => segment.kind === "block";

/**
 * A text as the runs of lines outside any block and the blocks between them,
 * in order, or what is wrong with its marks. Joined back line by line it is
 * the text it was read from, to the byte.
 *
 * Four things make marks wrong, and each leaves no sensible reading of which
 * lines a name stands for: a block opened inside another, a closing mark
 * with nothing open, a block still open where the text ends, and a name
 * used twice.
 */
const segmentsOf = (file: Stripped): Read => {
  const end = file.text.split("\n").reduce<Reading>(
    (so, line, at) => {
      if (so.why !== undefined) return so;

      const plain = bare(line);
      const name = OPENS.exec(plain)?.[1];

      if (name !== undefined) {
        if (so.open !== undefined) {
          return {
            ...so,
            why: `line ${at + 1} opens the block "${name}" inside "${so.open.name}", which line ${so.open.at + 1} opened and nothing has closed`,
          };
        }

        return so.segments.some((segment) => isBlock(segment) && segment.name === name)
          ? { ...so, why: `line ${at + 1} opens a second block named "${name}"` }
          : { ...so, open: { name, opens: line, at, lines: [] } };
      }

      if (plain === CLOSES) {
        return so.open === undefined
          ? { ...so, why: `line ${at + 1} closes a block, and none is open there` }
          : {
              segments: [
                ...so.segments,
                {
                  kind: "block",
                  name: so.open.name,
                  opens: so.open.opens,
                  closes: line,
                  lines: so.open.lines,
                },
              ],
              open: undefined,
              why: undefined,
            };
      }

      if (so.open !== undefined) {
        return { ...so, open: { ...so.open, lines: [...so.open.lines, line] } };
      }

      const last = so.segments.at(-1);

      return last?.kind === "text"
        ? {
            ...so,
            segments: [...so.segments.slice(0, -1), { kind: "text", lines: [...last.lines, line] }],
          }
        : { ...so, segments: [...so.segments, { kind: "text", lines: [line] }] };
    },
    { segments: [], open: undefined, why: undefined },
  );

  if (end.why !== undefined) return { kind: "broken", why: end.why };

  return end.open === undefined
    ? { kind: "read", segments: end.segments }
    : {
        kind: "broken",
        why: `line ${end.open.at + 1} opens the block "${end.open.name}", and nothing closes it`,
      };
};

const linesOf = (segments: readonly Segment[]): readonly string[] =>
  segments.flatMap((segment) =>
    isBlock(segment) ? [segment.opens, ...segment.lines, segment.closes] : segment.lines,
  );

/**
 * Whether a text begins with the line that says it is blocks, whatever follows.
 *
 * With a byte order mark before it or not, which is why it is asked of a
 * text with that taken off. A layer's file saved with one did not begin
 * with the line, so it was a document: it replaced the base's whole, and
 * the project's README was the layer's few paragraphs under a comment that
 * says "blocks", with nothing said. `finished` asks this too, which is what
 * would have said so.
 */
const saysBlocks = (file: Stripped): boolean => bare(file.text.split("\n", 1)[0] ?? "") === BLOCKS;

/**
 * The blocks of a text that is blocks and nothing else, or nothing where it
 * is not that: its first line says so, its marks are sound, and outside the
 * blocks there are only empty lines. A line of words between two blocks
 * would be words that go nowhere, so a file with one is not read as blocks.
 */
const blocksOf = (file: Stripped): readonly Block[] | undefined => {
  if (!saysBlocks(file)) return undefined;

  // What is after the first line begins with no mark, whatever the file did.
  const read = segmentsOf({ bom: "", text: file.text.split("\n").slice(1).join("\n") });

  return read.kind === "read" &&
    read.segments.every(
      (segment) => isBlock(segment) || segment.lines.every((line) => line.trim() === ""),
    )
    ? read.segments.filter(isBlock)
    : undefined;
};

/** Whether a path is a Markdown file's, which is where blocks are read. */
export const hasBlocks = (path: string): boolean => path.toLowerCase().endsWith(".md");

/**
 * A layer's Markdown file laid over the one below it at the same path.
 *
 * A layer's file that is not blocks replaces the one below, as any file
 * does. One that is blocks is put into the one below:
 *
 * - Below is a document: each block there that the layer names gets the
 *   layer's lines, and everything else is as it was. A name the document
 *   does not have changes nothing here, and is reported (`strangers`).
 * - Below is blocks too, from an earlier layer with no document under it
 *   yet: the two become one file of blocks, the later layer's lines where
 *   both name a block, and its other blocks after the earlier's. That is
 *   what lets two layers be laid over each other ahead of the base.
 * - Below has marks that cannot be read: it is left as it is. It is already
 *   something `finished` refuses, and putting lines into it would be a guess.
 */
export const withBlocks = (below: string, layer: string): string => {
  const blocks = blocksOf(stripped(layer));

  if (blocks === undefined) return layer;

  const under = stripped(below);
  const read = segmentsOf(under);

  if (read.kind === "broken") return below;

  const put = read.segments.map((segment) =>
    isBlock(segment)
      ? {
          ...segment,
          lines: blocks.find((block) => block.name === segment.name)?.lines ?? segment.lines,
        }
      : segment,
  );
  const lines = linesOf(put);
  const added =
    blocksOf(under) === undefined
      ? []
      : blocks.filter(
          (block) =>
            !read.segments.some((segment) => isBlock(segment) && segment.name === block.name),
        );

  // The mark the file below began with begins what it becomes: the layer's
  // own, if it had one, was its file's and is not laid anywhere.
  if (added.length === 0) return `${under.bom}${lines.join("\n")}`;

  // After the last block and before the line break the file ends with, an
  // empty line and then each: so that it comes to the same file whether
  // two layers' blocks were added one after the other or already as one.
  const ended = lines.at(-1) === "";

  return `${under.bom}${[
    ...(ended ? lines.slice(0, -1) : lines),
    ...added.flatMap((block) => ["", block.opens, ...block.lines, block.closes]),
    ...(ended ? [""] : []),
  ].join("\n")}`;
};

/**
 * The blocks a layer's file names that the document below it does not have.
 *
 * A layer that names a place the base does not mark has lines that would be
 * dropped without a word: a block renamed in the base and not in the layer
 * is how. Empty wherever that is not the question: the layer's file is not
 * blocks, or what is below is blocks too (its names are an earlier layer's
 * and not the document's), or below cannot be read (which `finished` says).
 */
export const strangers = (below: string, layer: string): readonly string[] => {
  const blocks = blocksOf(stripped(layer));
  const under = stripped(below);
  const read = segmentsOf(under);

  return blocks === undefined || read.kind === "broken" || blocksOf(under) !== undefined
    ? []
    : blocks
        .map((block) => block.name)
        .filter(
          (name) => !read.segments.some((segment) => isBlock(segment) && segment.name === name),
        );
};

/** The names of the blocks a document marks, for a message that says which there are. */
export const blockNames = (text: string): readonly string[] => {
  const read = segmentsOf(stripped(text));

  return read.kind === "read" ? read.segments.filter(isBlock).map((block) => block.name) : [];
};

export type Finished =
  Readonly<{ kind: "finished"; text: string }> | Readonly<{ kind: "unfinished"; why: string }>;

/**
 * A Markdown file as a project gets it, once every layer has been laid: the
 * marks taken out, and the lines that were between them kept.
 *
 * One empty line goes with a mark, where the mark stood between two: a
 * formatter keeps an HTML comment apart from the paragraphs on either side
 * of it, so a mark is written with an empty line before it and one after,
 * and taking out the mark alone would leave two where the author's text has
 * one. So where the line before a mark is empty (or the mark begins the
 * file) and the line after it is empty too, that second one is the mark's
 * and goes with it. A mark written tight against its text takes nothing.
 *
 * Or why it cannot be written. A file that still begins as blocks never met
 * a document: no layer under it has that file, or the file it was meant as
 * blocks for was not read as blocks and replaced what was there. And marks
 * that cannot be read are not taken out by guessing which lines they meant.
 *
 * A file with no marks comes back as it went in, to the byte, which is every
 * Markdown file of a template written before there were blocks.
 */
export const finished = (text: string): Finished => {
  const file = stripped(text);
  const read = segmentsOf(file);

  if (saysBlocks(file)) {
    return {
      kind: "unfinished",
      why:
        blocksOf(file) !== undefined
          ? `it is blocks ("${BLOCKS}" is its first line), and nothing it is laid over has a file at this path for them to go in`
          : `its first line says it is blocks ("${BLOCKS}"), and it is not only that: ${read.kind === "broken" ? read.why : "there are words outside its blocks, which would go nowhere"}`,
    };
  }

  if (read.kind === "broken") return { kind: "unfinished", why: read.why };

  // Every line in order, with a mark as nothing: where one stood is all that
  // is kept of it, for the empty line that goes with it.
  const marked = read.segments.flatMap((segment): readonly (string | undefined)[] =>
    isBlock(segment) ? [undefined, ...segment.lines, undefined] : segment.lines,
  );
  const kept = marked.reduce<Readonly<{ lines: readonly string[]; closing: boolean }>>(
    (so, line) => {
      const last = so.lines.at(-1);

      if (line === undefined)
        return { lines: so.lines, closing: last === undefined || bare(last) === "" };

      return so.closing && bare(line) === ""
        ? { lines: so.lines, closing: false }
        : { lines: [...so.lines, line], closing: false };
    },
    { lines: [], closing: false },
  );

  // With the mark the file began with, which is the file's and not its
  // first line's: it stays where a mark that stood on that line is taken out.
  return { kind: "finished", text: `${file.bom}${kept.lines.join("\n")}` };
};
