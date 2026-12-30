import { afterEach, describe, expect, it, vi } from "vitest";

import { refusedOnce } from "./in-browser.mjs";

// A journey runs a created project's own tests many times over, and on Windows
// one of those runs is now and then refused a port by the machine. The journey
// then stopped, or said of a planted fault that the tests noticed it when they
// had not run. So such a run is made once more. What is held here is that it is
// once, and only for that: a run that fails for any other reason is the
// project's to answer for, and so is one that is refused twice.

type Ran = Readonly<{ status: number | null; stdout: string; stderr: string }>;

const REFUSED = "Error: listen ENOBUFS: no buffer space available 127.0.0.1";

/** Runs that end as these do, in turn, and how many were asked for. */
const runs = (...ends: readonly Ran[]) => {
  const asked: number[] = [];

  return {
    asked,
    run: (): Ran => {
      asked.push(asked.length);

      const end = ends[asked.length - 1];

      if (end === undefined) throw new Error("Asked for more runs than there are.");

      return end;
    },
  };
};

describe("a run of a project's tests that the machine refused a port", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is made once more, and what the second came to is the answer", () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const passed: Ran = { status: 0, stdout: "Tests 3 passed", stderr: "" };
    const inErr = runs({ status: 1, stdout: "", stderr: REFUSED }, passed);
    const inOut = runs({ status: 1, stdout: `FAIL\n${REFUSED}`, stderr: "" }, passed);

    expect(refusedOnce(inErr.run)).toBe(passed);
    expect(refusedOnce(inOut.run)).toBe(passed);
    expect([inErr.asked.length, inOut.asked.length]).toEqual([2, 2]);
    // Said each time, so that nobody reads one run where there were two.
    expect(said.mock.calls.map(([text]) => String(text))).toEqual([
      expect.stringContaining("listen ENOBUFS"),
      expect.stringContaining("listen ENOBUFS"),
    ]);
  });

  it("is not made a third time: refused twice is what it came to", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const again: Ran = { status: 1, stdout: "", stderr: `${REFUSED} (again)` };
    const twice = runs({ status: 1, stdout: "", stderr: REFUSED }, again);

    expect(refusedOnce(twice.run)).toBe(again);
    expect(twice.asked).toHaveLength(2);
  });

  it("leaves alone a run that passed, and one that failed for a reason of its own", () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const passed: Ran = { status: 0, stdout: `a test of the words ${REFUSED}`, stderr: "" };
    const failed: Ran = { status: 1, stdout: "AssertionError: expected 1 to be 2", stderr: "" };
    const first = runs(passed);
    const second = runs(failed);

    expect(refusedOnce(first.run)).toBe(passed);
    expect(refusedOnce(second.run)).toBe(failed);
    expect([first.asked.length, second.asked.length]).toEqual([1, 1]);
    expect(said).not.toHaveBeenCalled();
  });
});
