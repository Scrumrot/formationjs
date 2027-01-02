import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { annotationOf, failureNoted, stepBegun, stepEnded, summarised } from "./job-summary.mjs";

// What a journey leaves on a job's summary page, which is all there is to read
// when the job's log is lost. The page is a file here, as it is on a runner.

const folder = mkdtempSync(join(tmpdir(), "formation-summary-"));
const pageOf = (name: string): string => {
  const page = join(folder, name);

  writeFileSync(page, "");
  return page;
};

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("a journey's steps on the job's summary page", () => {
  it("writes a step as it begins and how it ended after it, one line a step", () => {
    const page = pageOf("walked.md");

    stepBegun("creates the project", page);
    stepEnded("ok (1.2s)", page);
    stepBegun("builds the image", page);
    stepEnded("skipped", page);

    expect(readFileSync(page, "utf8")).toBe(
      "- creates the project: ok (1.2s)\n- builds the image: skipped\n",
    );
  });

  it("leaves the step that never ended as the last line, with no end to it", () => {
    const page = pageOf("hung.md");

    stepBegun("creates the project", page);
    stepEnded("ok (1.2s)", page);
    // The journey is stopped from outside here: nothing more is written.
    stepBegun("waits for the cluster", page);

    const lines = readFileSync(page, "utf8").split("\n");

    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("- waits for the cluster");
  });

  it("says what failed, with the words about it, under the steps", () => {
    const page = pageOf("failed.md");

    stepBegun("builds the image", page);
    failureNoted(
      "builds the image",
      "It was still running after 900 seconds and was stopped.",
      page,
      false,
    );

    const written = readFileSync(page, "utf8");

    expect(written).toContain("**FAILED** builds the image");
    expect(written).toContain("It was still running after 900 seconds and was stopped.");
    // Under the line of the step, and not on it.
    expect(written.startsWith("- builds the image\n")).toBe(true);
  });

  it("keeps the end of what was said where it is long, since that is where a failure says why", () => {
    const page = pageOf("long.md");
    const words = `${"a build's first lines\n".repeat(5_000)}error: the last line says why`;

    failureNoted("builds the image", words, page, false);

    const written = readFileSync(page, "utf8");

    expect(written.length).toBeLessThan(21_000);
    expect(written).toContain("error: the last line says why");
    expect(written).toContain("(the last 20000 characters)");
  });

  it("does not throw where there is no page, or none that can be written", () => {
    expect(() => summarised("- a step", "")).not.toThrow();
    // A folder is no file to add to: the journey goes on as if nothing was asked.
    expect(() => summarised("- a step", folder)).not.toThrow();
  });
});

// A third record, for when the page is lost with the log, which has happened: a
// workflow command, which the runner reads off the output as it is printed and
// keeps with the job. It is one line, so what it says is written to fit one.
describe("a failure as an annotation of the job", () => {
  it("is one line that names the step and ends with the end of what was said", () => {
    const line = annotationOf(
      "builds the image",
      "first line\nerror: the last line says why",
      "/dev/root 72G 70G 2.0G 98% /",
    );

    expect(line.split("\n")).toHaveLength(1);
    expect(line.startsWith("::error title=FAILED builds the image::")).toBe(true);
    expect(line).toContain("first line%0Aerror: the last line says why");
    // Before the words, and with its percent sign as the runner reads one back.
    expect(line).toContain("::Disk: /dev/root 72G 70G 2.0G 98%25 /%0Afirst line");
  });

  it("writes what would end the command, or a property of it, as the runner reads it back", () => {
    const line = annotationOf("a step: one, two", "100% done\r\nnext", "");

    // In the title a colon or a comma would end it.
    expect(line.startsWith("::error title=FAILED a step%3A one%2C two::")).toBe(true);
    expect(line).toContain("100%25 done%0D%0Anext");
    // Nothing is said of a disk that could not be asked.
    expect(line).not.toContain("Disk:");
  });

  it("keeps the end where what was said is long, and stays short enough to be kept whole", () => {
    const words = `${"a build\x27s first lines\n".repeat(5_000)}error: the last line says why`;
    const line = annotationOf("builds the image", words, "");

    expect(line.length).toBeLessThan(4_000);
    expect(line.endsWith("error: the last line says why")).toBe(true);
    expect(line).not.toContain("first lines%0Aa build\x27s first lines".repeat(100));
  });
});
