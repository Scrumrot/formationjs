import { describe, expect, it } from "vitest";

import { samplesOf } from "./pattern-sample.js";

/** The first sample that the real pattern accepts: what a caller ends up using. */
const sample = (pattern: string, shift = 0): string | undefined =>
  samplesOf(pattern, shift).find((candidate) => new RegExp(pattern).test(candidate));

describe("a sample of a pattern", () => {
  // The patterns schemas actually carry: codes, identifiers, numbers as text.
  it.each([
    ["^[A-Z0-9-]+$", "A"],
    ["^[0-9]{13}$", "0123456789012"],
    ["^[A-Z]{3}-\\d{4}$", "ABC-4567"],
    ["^\\d{3}-\\d{2}-\\d{4}$", "012-45-7890"],
    ["^[a-z][a-z0-9_]*$", "ab"],
    ["^(draft|live|retired)$", "draft"],
    ["^(?:INV|ORD)-[0-9]{6}$", "INV-456789"],
    ["^(?<prefix>[A-Z]{2})(?<digits>\\d{2})$", "AB23"],
    ["^\\+?[1-9]\\d{1,14}$", "+22"],
    ["^#[0-9a-fA-F]{6}$", "#123456"],
    ["^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$", "a@c.ef"],
    ["^\\w+$", "a"],
    ["^v\\d+\\.\\d+\\.\\d+$", "v1.3.5"],
    ["^.{2,5}$", "ab"],
    ["^\\u0041\\x42$", "AB"],
    ["^[\\]\\-a]{3}$", "]-a"],
  ])("%s is matched by %s", (pattern, expected) => {
    expect(sample(pattern)).toBe(expected);
  });

  it("is one of several, each longer: a minimum length is met by trying the next", () => {
    const samples = samplesOf("^[A-Z0-9-]+$", 0);

    expect(samples.slice(0, 3)).toEqual(["A", "AB", "ABC"]);
    expect(samples.every((candidate) => /^[A-Z0-9-]+$/.test(candidate))).toBe(true);
    // Long enough for any length a schema asks of a code.
    expect(Math.max(...samples.map((candidate) => candidate.length))).toBeGreaterThanOrEqual(256);
  });

  it("differs from the first when it is the second, wherever the pattern allows two texts", () => {
    expect(sample("^[A-Z]{3}-\\d{4}$", 1)).toBe("BCD-5678");
    expect(sample("^(draft|live|retired)$", 1)).toBe("live");
    // And is the same text where it allows one.
    expect(sample("^fixed$", 1)).toBe("fixed");
  });

  it("is written for an unanchored pattern too, which any text containing a match meets", () => {
    expect(sample("[A-Z]")).toBe("A");
  });

  // What is not read comes back as no samples at all, and never as a guess.
  it.each([
    ["a lookahead", "^(?=.*\\d).{8,}$"],
    ["a lookbehind", "(?<=a)b"],
    ["a backreference", "^(a)\\1$"],
    ["a Unicode property", "^\\p{L}+$"],
    ["a class that is never closed", "^[a-z+$"],
    ["a group that is never closed", "^(abc$"],
    ["a count with nothing to count", "^*a$"],
    ["a class that excludes every plain character", "^[^\\w \\-.]$"],
  ])("gives none for %s", (_, pattern) => {
    expect(samplesOf(pattern, 0)).toEqual([]);
  });

  it("is only ever a candidate: what it writes for a pattern it misreads is caught by the pattern", () => {
    // `\b` is read as taking no character, which is right, but a sample that
    // has no boundary there does not match. The caller's test is what says so.
    expect(samplesOf("^a\\Bb\\b$", 0).some((candidate) => /^a\Bb\b$/.test(candidate))).toBe(true);
    expect(sample("^\\b\\d\\b\\d$")).toBeUndefined();
  });
});
