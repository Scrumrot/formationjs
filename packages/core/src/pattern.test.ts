import { describe, expect, it } from "vitest";

import { patternFlags, patternRegExp } from "./pattern.js";

describe("a schema's pattern, as JavaScript is asked it", () => {
  it("is read by Unicode character where it says so, and took p{L} for a letter where it was not", () => {
    expect(patternRegExp("^\\p{L}+$")?.test("Zoë")).toBe(true);
    expect(patternRegExp("^\\p{L}+$")?.test("p{L}")).toBe(false);
    expect(patternRegExp("^\\u{1F600}$")?.test("😀")).toBe(true);
    expect(patternRegExp("^[😀😁]$")?.test("😁")).toBe(true);
  });

  it("is left without the flag everywhere else, since the flag refuses what documents are full of", () => {
    expect(patternFlags("^[A-Z]{3}\\-\\d+$")).toBe("");
    expect(patternRegExp("^a\\-b$")?.test("a-b")).toBe(true);
    // An escaped backslash, and then a p.
    expect(patternFlags("^\\\\p{2}$")).toBe("");
    expect(patternRegExp("^\\\\p{2}$")?.test("\\pp")).toBe(true);
  });

  it("is nothing where there is no such pattern, and not what it would be taken for", () => {
    expect(patternRegExp("(?i)^a")).toBeUndefined();
    expect(patternRegExp("^\\p{NoSuchThing}$")).toBeUndefined();
  });
});
