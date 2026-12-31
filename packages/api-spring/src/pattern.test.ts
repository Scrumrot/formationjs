import { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { translatePattern } from "./pattern.js";

// What each piece is written as, and what is refused. That what is written
// means the same is asked where there is a JVM: `examples/golden-java` holds a
// table of patterns and texts, with what JavaScript answers for each
// (`tables.mjs`, `TablesTest`).

const written = (pattern: string): string => {
  const translated = translatePattern(pattern);

  return translated.kind === "translated"
    ? `${translated.byUnit ? "unit" : "character"} ${translated.expression}`
    : `refused: ${translated.because}`;
};

const ANY = "[\\x{0}-\\x{10ffff}]";

describe("a pattern Java reads as JavaScript does", () => {
  it.each([
    // Java's `$` is also before a last line break.
    ["^[A-Z0-9-]+$", "unit ^[A-Z0-9\\-]+\\z"],
    // Java's `.` stops at U+0085 too.
    ["a.b", "unit a[^\\x{a}\\x{d}\\x{2028}-\\x{2029}]b"],
    ["\\d\\w", "unit [0-9][0-9A-Z\\_a-z]"],
    // Both of these are one set to JavaScript and a set operation to Java.
    ["[a&&b]", "unit [a\\&\\&b]"],
    ["[a[b]", "unit [a\\[b]"],
    ["[]", "unit (?!)"],
    ["[^]", `unit ${ANY}`],
    ["(?<year>\\d)(b)", "unit (?:[0-9])(?:b)"],
    ["a{,2}{", "unit a\\{\\,2\\}\\{"],
    ["\\/\\#", "unit \\/\\#"],
    ["^\\p{Lu}\\P{L}$", "character ^[\\p{Lu}][\\P{L}]\\z"],
    // Halves of a pair, moved to where the kit moves the text's.
    ["\\ud83d", "unit \\x{10d83d}"],
    ["[\\ud7ff-\\ue000]", "unit [\\x{d7ff}\\x{10d800}-\\x{10dfff}\\x{e000}]"],
    ["[\u{1f600}]", "character [\\x{1f600}]"],
  ])("%s", (pattern, expression) => {
    expect(written(pattern)).toBe(expression);
  });

  it("spells out a word's edge, which JDK 19 changed the meaning of", () => {
    expect(written("\\b")).toBe(
      "unit (?:(?<=[0-9A-Z\\_a-z])(?![0-9A-Z\\_a-z])|(?<![0-9A-Z\\_a-z])(?=[0-9A-Z\\_a-z]))",
    );
  });

  it("has a writing for every pattern the validator tests a format with", () => {
    [ZOD_EMAIL, ZOD_UUID, ZOD_DATE, ZOD_DATE_TIME].forEach((pattern) =>
      expect(translatePattern(pattern)).toMatchObject({ kind: "translated", byUnit: true }),
    );
  });
});

describe("a pattern there is no such writing for", () => {
  it.each([
    ["(a)\\1", '"\\1"'],
    ["(?<a>b)\\k<a>", '"\\k"'],
    ["(?<=a)b", "a lookbehind"],
    ["(?<!a)b", "a lookbehind"],
    ["(?=a)*b", "a lookahead that is counted"],
    ["(?=(a))+b", "a lookahead that is counted"],
    ["\\p{Script=Greek}", "the property \\p{Script=Greek}"],
    ["[\\p{Alphabetic}]", "the property \\p{Alphabetic}"],
    ["\\p{Cn}", "the property \\p{Cn}"],
    ["\\p{L}\\ud83d", "half of a surrogate pair"],
    ["\\01", "an octal escape"],
    ["\\c", '"\\c"'],
    ["a{99999999999}", "the count {99999999999}"],
    ["(?i)a", "it is no pattern to JavaScript either"],
  ])("%s is refused, and says which piece", (pattern, because) => {
    expect(written(pattern)).toBe(`refused: ${because}`);
  });
});
