import { describe, expect, it } from "vitest";

import { BLACK, WHITE, channelsOf, contrast, hexOf, mixed, seenOn } from "./contrast.js";

describe("how far one colour stands out from another", () => {
  it("is WCAG's measure: 21 to 1 at the most, 1 for a colour on itself, whichever comes first", () => {
    expect(contrast(BLACK, WHITE)).toBeCloseTo(21, 5);
    expect(contrast(WHITE, BLACK)).toBeCloseTo(21, 5);
    expect(contrast(channelsOf("#777"), channelsOf("#777777"))).toBe(1);
    // The pair the guideline itself is taught by: the first passes and the second does not.
    expect(contrast(channelsOf("#767676"), WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(channelsOf("#777777"), WHITE)).toBeLessThan(4.5);
  });

  it("reads a colour in both of the forms a token is written in, and writes the long one", () => {
    expect(channelsOf("#0bF")).toEqual([0x00, 0xbb, 0xff]);
    expect(hexOf(channelsOf("#0bF"))).toBe("#00bbff");
    expect(hexOf(mixed(BLACK, WHITE, 0.5))).toBe("#808080");
  });

  it("leaves a colour that can be seen as it was written, and moves one that cannot only as far as it has to", () => {
    const page = channelsOf("#262626");

    expect(seenOn("#90CAF9", page, WHITE)).toBe("#90CAF9");

    const moved = seenOn("#1e3a8a", page, WHITE);

    expect(contrast(channelsOf(moved), page)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(channelsOf(moved), page)).toBeLessThan(5.5);
    // Asked for less, it moves less.
    expect(contrast(channelsOf(seenOn("#1e3a8a", page, WHITE, 3)), page)).toBeLessThan(4);
  });
});
