import { describe, expect, it } from "vitest";

import { BLOCKS, blockNames, finished, hasBlocks, strangers, withBlocks } from "./blocks.js";

/** Lines as a file: each ended by a line break, the last one too. */
const file = (...lines: readonly string[]): string => `${lines.join("\n")}\n`;

const OPEN = (name: string): string => `<!-- formation:block ${name} -->`;
const CLOSE = "<!-- formation:end -->";

/** A document that marks two places, written as a formatter leaves it. */
const DOCUMENT = file(
  "# depot",
  "",
  "What it is.",
  "",
  OPEN("who-is-calling"),
  "",
  "Nobody is asked who they are.",
  "",
  CLOSE,
  "",
  "## Deploying",
  "",
  OPEN("signing-in"),
  CLOSE,
  "",
  "The last of it.",
);

/** What a text comes to, or the reason it comes to nothing, so that a test reads one value. */
const written = (text: string): string => {
  const end = finished(text);

  return end.kind === "finished" ? end.text : `UNFINISHED: ${end.why}`;
};

describe("a Markdown file with blocks in it", () => {
  it("is the file without its marks once it is finished, with one empty line where the author wrote one", () => {
    expect(written(DOCUMENT)).toBe(
      file(
        "# depot",
        "",
        "What it is.",
        "",
        "Nobody is asked who they are.",
        "",
        "## Deploying",
        "",
        "The last of it.",
      ),
    );
  });

  it("comes back to the byte where it marks nothing, which is every file written before there were blocks", () => {
    [
      "",
      "\n",
      "one line and no break",
      file("# a", "", "", "two empty lines kept", "", ""),
      `${String.fromCharCode(0xfeff)}a mark at the start that an editor put there\r\nand the line endings of Windows\r\n`,
      file(
        "<!-- a comment that is nobody's mark -->",
        "<!-- formation:blocks, said in passing -->",
      ),
    ].forEach((text) => {
      expect(written(text)).toBe(text);
    });
  });

  it("takes an empty line with a mark only where the mark stood between two", () => {
    // Tight against its text, a mark takes nothing with it: the empty lines
    // here are the author's, one before the paragraph and one after.
    expect(written(file("Above.", "", OPEN("a"), "Inside.", CLOSE, "", "Below."))).toBe(
      file("Above.", "", "Inside.", "", "Below."),
    );
    // A mark that begins the file is between the start and an empty line.
    expect(written(file(OPEN("a"), "", "First.", "", CLOSE, "", "Below."))).toBe(
      file("First.", "", "Below."),
    );
    // And one that ends it leaves the file ending in one line break.
    expect(written(file("Above.", "", OPEN("a"), "", "Last.", "", CLOSE))).toBe(
      file("Above.", "", "Last."),
    );
  });

  it("keeps the line endings it was written with", () => {
    const windows = ["Above.", "", OPEN("a"), "", "Inside.", "", CLOSE, "", "Below.", ""].join(
      "\r\n",
    );

    expect(written(windows)).toBe(["Above.", "", "Inside.", "", "Below.", ""].join("\r\n"));
  });

  it("says which places it marks", () => {
    expect(blockNames(DOCUMENT)).toEqual(["who-is-calling", "signing-in"]);
    expect(blockNames(file("No marks."))).toEqual([]);
  });

  it("is not finished while its marks cannot be read, and says which line", () => {
    expect(written(file(OPEN("a"), "never closed"))).toBe(
      'UNFINISHED: line 1 opens the block "a", and nothing closes it',
    );
    expect(written(file("text", CLOSE))).toBe(
      "UNFINISHED: line 2 closes a block, and none is open there",
    );
    expect(written(file(OPEN("a"), OPEN("b"), CLOSE, CLOSE))).toBe(
      'UNFINISHED: line 2 opens the block "b" inside "a", which line 1 opened and nothing has closed',
    );
    expect(written(file(OPEN("a"), CLOSE, OPEN("a"), CLOSE))).toBe(
      'UNFINISHED: line 3 opens a second block named "a"',
    );
  });

  it("reads a mark only as a whole line in the first column, named in lower case", () => {
    const text = file(
      `  ${OPEN("indented")}`,
      `said in a sentence: ${CLOSE}`,
      "<!-- formation:block Capital -->",
      "<!-- formation:block two words -->",
    );

    expect(blockNames(text)).toEqual([]);
    expect(written(text)).toBe(text);
  });
});

describe("a layer's file that is blocks", () => {
  const layer = file(
    BLOCKS,
    "",
    OPEN("who-is-calling"),
    "",
    "Every request carries a token.",
    "",
    "It is checked against the provider.",
    "",
    CLOSE,
    "",
    OPEN("signing-in"),
    "",
    "### Signing in",
    "",
    "The app sends somebody to the provider.",
    "",
    CLOSE,
  );

  it("puts its lines where the document below names them, and leaves the rest as it was", () => {
    expect(written(withBlocks(DOCUMENT, layer))).toBe(
      file(
        "# depot",
        "",
        "What it is.",
        "",
        "Every request carries a token.",
        "",
        "It is checked against the provider.",
        "",
        "## Deploying",
        "",
        "### Signing in",
        "",
        "The app sends somebody to the provider.",
        "",
        "The last of it.",
      ),
    );
  });

  it("leaves a block it does not name as the document has it, and can empty one", () => {
    const emptied = file(BLOCKS, "", OPEN("who-is-calling"), CLOSE);

    expect(written(withBlocks(DOCUMENT, emptied))).toBe(
      file("# depot", "", "What it is.", "", "## Deploying", "", "The last of it."),
    );
  });

  it("keeps the marks until the file is finished, so that a later layer finds the places too", () => {
    const later = file(
      BLOCKS,
      "",
      OPEN("who-is-calling"),
      "",
      "A certificate says who.",
      "",
      CLOSE,
    );
    const twice = withBlocks(withBlocks(DOCUMENT, layer), later);

    expect(blockNames(twice)).toEqual(["who-is-calling", "signing-in"]);
    expect(written(twice)).toContain("A certificate says who.\n\n## Deploying\n\n### Signing in\n");
    expect(written(twice)).not.toContain("Every request carries a token.");
  });

  it("is laid once however often it is laid", () => {
    const once = withBlocks(DOCUMENT, layer);

    expect(withBlocks(once, layer)).toBe(once);
  });

  it("is one file of blocks with an earlier layer's, where no document is under them yet", () => {
    const earlier = file(BLOCKS, "", OPEN("who-is-calling"), "", "The earlier words.", "", CLOSE);
    const both = withBlocks(earlier, layer);

    // The later layer's lines where both name a block, and its other block
    // after: laid over the document, the two come to what they would have
    // come to one after the other.
    expect(both.startsWith(`${BLOCKS}\n`)).toBe(true);
    expect(withBlocks(DOCUMENT, both)).toBe(withBlocks(withBlocks(DOCUMENT, earlier), layer));
  });

  it("names a place the document does not mark, which is found by asking", () => {
    const renamed = file(
      BLOCKS,
      "",
      OPEN("who-calls"),
      "",
      "Words that would go nowhere.",
      "",
      CLOSE,
    );

    expect(strangers(DOCUMENT, layer)).toEqual([]);
    expect(strangers(DOCUMENT, renamed)).toEqual(["who-calls"]);
    // Laying it changes nothing, and does not fail.
    expect(withBlocks(DOCUMENT, renamed)).toBe(DOCUMENT);
    // Over another layer's blocks it is that layer's names it would be held
    // to, which says nothing of the document: not asked there.
    expect(strangers(layer, renamed)).toEqual([]);
  });

  it("replaces the file below, as any file does, where it is not only blocks", () => {
    const whole = file("# Another README", "", "With nothing marked.");
    const wordy = file(BLOCKS, "", "Words outside any block.", "", OPEN("signing-in"), CLOSE);

    expect(withBlocks(DOCUMENT, whole)).toBe(whole);
    expect(withBlocks(DOCUMENT, wordy)).toBe(wordy);
    // And then cannot be written: it says it is blocks, and is not.
    expect(written(wordy)).toBe(
      `UNFINISHED: its first line says it is blocks ("${BLOCKS}"), and it is not only that: there are words outside its blocks, which would go nowhere`,
    );
  });

  it("is blocks with the mark some editors begin a file with before its first line", () => {
    // A byte order mark, which Notepad writes. The file did not begin with
    // the line that says it is blocks, so it replaced the document whole:
    // the README was the layer's paragraphs under that line, with nothing
    // said, because what says so asks the same question.
    const marked = `\uFEFF${layer}`;

    expect(withBlocks(DOCUMENT, marked)).toBe(withBlocks(DOCUMENT, layer));
    expect(strangers(file("# depot"), marked)).toEqual(["who-is-calling", "signing-in"]);
    expect(written(marked)).toBe(written(layer));
    // With the line endings of the same editor, too.
    expect(written(withBlocks(DOCUMENT, marked.split("\n").join("\r\n")))).toContain(
      "# depot\n\nWhat it is.\n\nEvery request carries a token.\r\n",
    );
    // And a document that begins with one is still a document.
    expect(withBlocks(`\uFEFF${DOCUMENT}`, layer)).toBe(`\uFEFF${withBlocks(DOCUMENT, layer)}`);
  });

  it("finds a block on a document's first line with that mark before it", () => {
    // The mark was taken off where a file is asked whether it is blocks and
    // not where its lines are read: the opening on the first line was no
    // opening, the layer's lines went nowhere, and the closing line closed
    // nothing, which is all that was said.
    const opening = file(OPEN("intro"), "", "The base's words.", "", CLOSE, "", "The rest.");
    const intro = file(BLOCKS, "", OPEN("intro"), "", "The layer's words.", "", CLOSE);
    const marked = `\uFEFF${opening}`;

    expect(blockNames(marked)).toEqual(["intro"]);
    expect(strangers(marked, intro)).toEqual([]);
    expect(written(marked)).toBe(`\uFEFF${file("The base's words.", "", "The rest.")}`);
    // Laid over, it is the same file as without the mark, with the mark.
    expect(withBlocks(marked, intro)).toBe(`\uFEFF${withBlocks(opening, intro)}`);
    expect(written(withBlocks(marked, intro))).toBe(
      `\uFEFF${file("The layer's words.", "", "The rest.")}`,
    );
    // With the line endings of the editor that writes the mark, and with a
    // layer that has one too: the layer's is its own file's and goes nowhere.
    expect(written(withBlocks(marked.split("\n").join("\r\n"), `\uFEFF${intro}`))).toBe(
      "\uFEFFThe layer's words.\n\nThe rest.\r\n",
    );
    // Two layers' blocks with no document under them yet, the earlier with the mark.
    expect(blockNames(withBlocks(`\uFEFF${intro}`, layer))).toEqual([
      "intro",
      "who-is-calling",
      "signing-in",
    ]);
    // Only at the start of the file is it that mark: anywhere else it is a
    // character of its line, and the line is not a block's.
    expect(blockNames(file("# depot", `\uFEFF${OPEN("intro")}`, CLOSE))).toEqual([]);
  });

  it("cannot be written with no document under it", () => {
    expect(written(layer)).toBe(
      `UNFINISHED: it is blocks ("${BLOCKS}" is its first line), and nothing it is laid over has a file at this path for them to go in`,
    );
  });

  it("changes nothing in a file whose marks cannot be read", () => {
    const broken = file("# depot", "", OPEN("who-is-calling"), "never closed");

    expect(withBlocks(broken, layer)).toBe(broken);
    expect(strangers(broken, layer)).toEqual([]);
  });
});

describe("where blocks are read", () => {
  it("is a Markdown file, by its name", () => {
    expect(["README.md", "docs/DEPLOY.MD", "web/README.md"].map(hasBlocks)).toEqual([
      true,
      true,
      true,
    ]);
    expect(
      ["README", "readme.txt", "src/app.ts", "notes.mdx", "package.json"].map(hasBlocks),
    ).toEqual([false, false, false, false, false]);
  });
});
