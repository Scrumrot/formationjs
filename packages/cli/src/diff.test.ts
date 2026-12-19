import { describe, expect, it } from "vitest";

import { allAdded, lineDiff, unified } from "./diff.js";

const text = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");

/** The text a list of lines came from, by its kept and removed lines, and the one it became. */
const rebuilt = (before: string, after: string): readonly [string, string] => {
  const lines = lineDiff(before, after);

  return [
    text(lines.filter((line) => line.kind !== "added").map((line) => line.text)),
    text(lines.filter((line) => line.kind !== "removed").map((line) => line.text)),
  ];
};

describe("two texts, a line at a time", () => {
  it("says nothing of two that are the same", () => {
    expect(unified("a\nb\n", "a\nb\n")).toEqual([]);
    expect(unified("", "")).toEqual([]);
  });

  it("shows a changed line as what went and then what came, with three lines around it", () => {
    const before = text(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]);
    const after = text(["one", "two", "three", "four", "FIVE", "six", "seven", "eight", "nine"]);

    expect(unified(before, after)).toEqual([
      "@@ -2,7 +2,7 @@",
      " two",
      " three",
      " four",
      "-five",
      "+FIVE",
      " six",
      " seven",
      " eight",
    ]);
  });

  it("puts two changes that are near each other under one heading, and two that are not under two", () => {
    const lines = Array.from({ length: 30 }, (_, at) => `line ${at + 1}`);
    const near = lines.map((line, at) => (at === 9 || at === 13 ? `${line}!` : line));
    const far = lines.map((line, at) => (at === 2 || at === 25 ? `${line}!` : line));

    expect(unified(text(lines), text(near)).filter((line) => line.startsWith("@@"))).toEqual([
      "@@ -7,11 +7,11 @@",
    ]);
    expect(unified(text(lines), text(far)).filter((line) => line.startsWith("@@"))).toEqual([
      "@@ -1,6 +1,6 @@",
      "@@ -23,7 +23,7 @@",
    ]);
  });

  it("counts lines that only came, and lines that only went", () => {
    expect(unified("a\nb\n", "a\nx\ny\nb\n")).toEqual(["@@ -1,2 +1,4 @@", " a", "+x", "+y", " b"]);
    expect(unified("a\nx\ny\nb\n", "a\nb\n")).toEqual(["@@ -1,4 +1,2 @@", " a", "-x", "-y", " b"]);
    // Nothing of the old text is in the heading's count where none of it is shown.
    expect(unified("", "a\n")).toEqual(["@@ -0,0 +1 @@", "+a"]);
    expect(unified("a\n", "")).toEqual(["@@ -1 +0,0 @@", "-a"]);
  });

  it("finds what two texts share between the places they differ", () => {
    const before = text([
      "import a",
      "import b",
      "",
      "const x = 1;",
      "const y = 2;",
      "export { x, y };",
    ]);
    const after = text([
      "import a",
      "import c",
      "",
      "const x = 1;",
      "const z = 3;",
      "export { x, z };",
    ]);

    expect(unified(before, after)).toEqual([
      "@@ -1,6 +1,6 @@",
      " import a",
      "-import b",
      "+import c",
      " ",
      " const x = 1;",
      "-const y = 2;",
      "-export { x, y };",
      "+const z = 3;",
      "+export { x, z };",
    ]);
  });

  it("gives back both texts, whatever they are: every line of each is in the list once", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["", "a\nb\n"],
      ["a\nb\n", ""],
      ["a\nb\nc\n", "c\nb\na\n"],
      ["a\na\na\n", "a\na\n"],
      ["x\na\nb\nc\ny\n", "a\nq\nc\n"],
      [
        text(Array.from({ length: 400 }, (_, at) => `l${at % 7}`)),
        text(Array.from({ length: 380 }, (_, at) => `l${at % 5}`)),
      ],
    ];

    cases.forEach(([before, after]) => expect(rebuilt(before, after)).toEqual([before, after]));
  });

  it("is said in words where two texts differ only in how the last line ends", () => {
    expect(unified("a\nb", "a\nb\n")).toEqual([
      "Only how the file ends differs: with a line break, or without.",
    ]);
  });

  it("is said in one line where two texts differ only in their line ends, with no pair of lines", () => {
    // A checkout that converts line ends, set beside what is generated:
    // every line differs by a character nobody sees, and none by its text.
    expect(unified("line1\r\nline2\r\nline3\r\n", "line1\nline2\nline3\n")).toEqual([
      "Only the line ends differ: CRLF, or LF.",
    ]);
    expect(unified("a\nb\nc\n", "a\nb\r\nc\n")).toEqual([
      "Only the line ends differ: CRLF, or LF.",
    ]);
    expect(unified("a\r\nb\r\n", "a\nb")).toEqual([
      "Only the line ends differ (CRLF, or LF), and how the file ends (with a line break, or without).",
    ]);
    // The same ends in both is no difference, whichever they are.
    expect(unified("a\r\nb\r\n", "a\r\nb\r\n")).toEqual([]);
    expect(unified("a\r\nb", "a\r\nb\r\n")).toEqual([
      "Only how the file ends differs: with a line break, or without.",
    ]);
  });

  it("sets lines side by side without their ends where more differs, and says once that the ends differ too", () => {
    expect(unified("a\r\nb\r\nc\r\n", "a\nB\nc\n")).toEqual([
      "@@ -1,3 +1,3 @@",
      " a",
      "-b",
      "+B",
      " c",
      "The line ends differ too: CRLF, or LF.",
    ]);
    // It is said of the lines the two share. A line whose text changed is
    // shown as changed, which it is, and without its end like the rest.
    expect(unified("a\r\n", "b\n")).toEqual(["@@ -1 +1 @@", "-a", "+b"]);
    // A last line with no break has no end to differ by, and how the file
    // ends is said of it instead.
    expect(unified("a\r\nb", "A\r\nb\n")).toEqual([
      "@@ -1,2 +1,2 @@",
      "-a",
      "+A",
      " b",
      "How the file ends differs too: with a line break, or without.",
    ]);
    // Two texts that end their lines alike are shown as ever, CRLF or not,
    // and no line shown holds a carriage return.
    expect(unified("a\r\nb\r\n", "a\r\nB\r\n")).toEqual(["@@ -1,2 +1,2 @@", " a", "-b", "+B"]);
    expect(unified("", "a\r\n")).toEqual(["@@ -0,0 +1 @@", "+a"]);
  });

  it("says once, after the lines, that how the file ends differs too, where more differs", () => {
    // No line shows a last line break gone: set beside the same change with
    // the break kept, the two lists were the same.
    expect(unified("a\nb\n", "x\nb")).toEqual([
      "@@ -1,2 +1,2 @@",
      "-a",
      "+x",
      " b",
      "How the file ends differs too: with a line break, or without.",
    ]);
    expect(unified("a\nb\n", "x\nb\n")).toEqual(["@@ -1,2 +1,2 @@", "-a", "+x", " b"]);
    expect(unified("a", "b\n")).toEqual([
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "How the file ends differs too: with a line break, or without.",
    ]);
    expect(unified("a\r\nb\r\nc\r\n", "a\nB\nc")).toEqual([
      "@@ -1,3 +1,3 @@",
      " a",
      "-b",
      "+B",
      " c",
      "The line ends differ too (CRLF, or LF), and how the file ends (with a line break, or without).",
    ]);
    // A text with no lines has no end, and every line of the other is shown.
    expect(unified("", "a")).toEqual(["@@ -0,0 +1 @@", "+a"]);
    expect(unified("a\n", "")).toEqual(["@@ -1 +0,0 @@", "-a"]);
  });

  it("reads a file rewritten from top to bottom at once, as all of one gone and all of the other come", () => {
    const before = text(Array.from({ length: 2500 }, (_, at) => `old ${at}`));
    const after = text(Array.from({ length: 2500 }, (_, at) => `new ${at}`));
    const lines = unified(before, after);

    expect(lines[0]).toBe("@@ -1,2500 +1,2500 @@");
    expect(lines).toHaveLength(5001);
  });

  it("is quick on a long file that changed in one place", () => {
    const lines = Array.from({ length: 20000 }, (_, at) => `line ${at}`);
    const started = Date.now();

    expect(
      unified(text(lines), text(lines.map((line, at) => (at === 10000 ? "changed" : line)))),
    ).toHaveLength(9);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("is quick on one line set beside a great many", () => {
    // The table's first row is as long as the longer text. Made a cell at a
    // time by copying, it took time that grew with the square of that.
    const many = text(Array.from({ length: 60_000 }, (_, at) => `line ${at}`));
    const started = Date.now();

    expect(unified("only\n", many)).toHaveLength(60_002);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("writes a new file as every line of it added", () => {
    expect(allAdded("create table t ();\n-- done\n")).toEqual([
      "@@ -0,0 +1,2 @@",
      "+create table t ();",
      "+-- done",
    ]);
    expect(allAdded("")).toEqual([]);
  });
});
