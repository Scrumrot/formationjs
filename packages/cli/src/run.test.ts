import { afterEach, describe, expect, it, vi } from "vitest";

import type { Delivery } from "./deliver.js";
import type { RunResult } from "./run.js";
import { crashedRun, deliveredRun, printRun } from "./run.js";

// A delivery ends in one of a few ways, and each has to become a run a caller
// can act on: which `problem` it is told, and what the message gives it to go
// on. Then the one rendering that is for a person.

const identity = { command: "sync", name: "shop" } as const;

const run = (delivery: Delivery): RunResult => deliveredRun(identity, delivery, []);

describe("how a delivery ends, as a run", () => {
  it("is a success that carries what the delivery had to say", () => {
    const result = run({
      kind: "delivered",
      files: [{ path: "src/app.ts", content: "", status: "removed" }],
      diagnostics: [{ severity: "warning", code: "run/left-in-place", message: "left" }],
      displaced: [],
    });

    expect(result.ok).toBe(true);
    expect(result.files.map((file) => file.status)).toEqual(["removed"]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["run/left-in-place"]);
  });

  it("calls a refusal by the file system io, naming the path and what was said", () => {
    const result = run({
      kind: "failed",
      path: "src/resources/tasks/table.sql",
      cause: "EPERM: operation not permitted",
      replaced: [],
    });

    // Not `bug` and not `input`: nothing formation or the schema did wrong.
    expect(result).toMatchObject({ ok: false, problem: "io", files: [] });
    expect(result.diagnostics[0]).toMatchObject({ severity: "error", code: "run/io" });
    expect(result.diagnostics[0]?.message).toContain("src/resources/tasks/table.sql");
    expect(result.diagnostics[0]?.message).toContain("Nothing was written");
    expect(result.diagnostics[0]?.message).toContain("EPERM: operation not permitted");
  });

  it("calls a file that leads out of where a confined run may write usage, and says what to do", () => {
    const result = run({
      kind: "outside",
      paths: ["src/tasks/model.ts", "src/tasks/routes.ts"],
      within: "/work/app",
    });

    // Not `io`: the file system refused nothing, and would have written it.
    expect(result).toMatchObject({ ok: false, problem: "usage", files: [] });
    expect(result.diagnostics[0]).toMatchObject({ severity: "error", code: "run/outside" });
    expect(result.diagnostics[0]?.message).toBe(
      "src/tasks/model.ts, src/tasks/routes.ts lead outside the directory this run may write in (/work/app): a link on the way leads somewhere else. Nothing was written. Replace the link with a folder or a file of the project's own, or run formation yourself in that directory, where it writes wherever the project's own links lead.",
    );
  });

  it("says which files had already been replaced when it stopped part way", () => {
    const result = run({
      kind: "failed",
      path: "src/resources/tasks/table.sql",
      cause: "EBUSY: resource busy",
      replaced: ["src/resources/tasks/schema.ts", "src/resources/tasks/model.ts"],
    });

    expect(result.problem).toBe("io");
    expect(result.diagnostics[0]?.message).toContain(
      "src/resources/tasks/schema.ts, src/resources/tasks/model.ts",
    );
    expect(result.diagnostics[0]?.message).not.toContain("Nothing was written.");
  });

  it("calls a Prettier setup that cannot be used the caller's to fix, not a bug", () => {
    const diagnostics = [
      { severity: "error", code: "run/formatter-config", message: "broken" },
    ] as const;

    expect(run({ kind: "misconfigured", diagnostics })).toMatchObject({
      ok: false,
      problem: "usage",
      diagnostics,
    });
    expect(run({ kind: "unformattable", diagnostics }).problem).toBe("bug");
  });

  it("reports an error nothing expected as a bug, as a run", () => {
    expect(crashedRun(identity, new Error("boom"))).toMatchObject({
      ok: false,
      command: "sync",
      problem: "bug",
      files: [],
      diagnostics: [{ severity: "error", code: "run/unexpected" }],
    });
  });
});

describe("a run on a terminal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const printed = (result: RunResult, dryRun: boolean): string => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    printRun(result, dryRun);

    return log.mock.calls.map((call) => String(call[0] ?? "")).join("\n");
  };

  const removal: RunResult = {
    ok: true,
    command: "sync",
    name: "shop",
    diagnostics: [],
    files: [
      { path: "src/app.ts", content: "app", status: "unchanged" },
      { path: "src/resources/customers/model.ts", content: "", status: "removed" },
    ],
  };

  it("shows what each file would lose and gain after the list, the SQL first", () => {
    const text = printed(
      {
        ok: true,
        command: "sync",
        name: "shop",
        diagnostics: [],
        files: [
          {
            path: "src/model.ts",
            content: "a\nB\n",
            status: "planned",
            diff: "@@ -1,2 +1,2 @@\n a\n-b\n+B",
          },
          { path: "src/new.ts", content: "export {};\n", status: "planned" },
          {
            path: "migrations/0002.sql",
            content: "alter table t add b int;\n",
            status: "planned",
            diff: "@@ -0,0 +1 @@\n+alter table t add b int;",
          },
        ],
      },
      true,
    );
    const lines = text.split("\n").map((line) => line.replace(/\u001b\[\d+m/g, ""));

    expect(lines.slice(lines.indexOf("migrations/0002.sql") - 1)).toEqual([
      "",
      "migrations/0002.sql",
      "@@ -0,0 +1 @@",
      "+alter table t add b int;",
      "",
      "src/model.ts",
      "@@ -1,2 +1,2 @@",
      " a",
      "-b",
      "+B",
    ]);
    // The list is above them, and a new file that is not SQL is only in it.
    expect(lines.filter((line) => line.includes("src/new.ts"))).toHaveLength(1);
    expect(lines.indexOf("  write  src/model.ts")).toBeLessThan(lines.indexOf("src/model.ts"));
  });

  it("prints a colour code that a file's line holds as its number, and does not obey it", () => {
    const text = printed(
      {
        ok: true,
        command: "sync",
        name: "shop",
        diagnostics: [],
        files: [
          {
            path: "src/model.ts",
            content: "x\n",
            status: "planned",
            diff: "@@ -1 +1 @@\n-a\n+\u001b[31mred\u001b[39m",
          },
        ],
      },
      true,
    );

    expect(text).toContain("<U+001B>[31mred<U+001B>[39m");
  });

  it("shows a removed file as gone", () => {
    const text = printed(removal, false);

    expect(text).toContain("Generated");
    expect(text).toMatch(/gone\S*\s+src\/resources\/customers\/model\.ts/);
  });

  const asked = {
    endpoint: "https://service.example/ask",
    model: "a-model",
    requests: [{ model: "a-model", state: {}, questions: {} }],
    questions: 3,
    unsettled: ["box:notes"],
    inputTokens: 40,
  };

  it("shows a suggestion as what it is about, what was read, and the change", () => {
    const text = printed(
      {
        ok: true,
        command: "suggest",
        name: "Employee",
        files: [],
        diagnostics: [],
        suggested: {
          ...asked,
          sent: true,
          suggestions: [
            {
              kind: "key",
              field: "employeeNumber",
              message: "It reads as the key.",
              change: "--key employeeNumber",
              evidence: { "key:employeeNumber": 0.74 },
            },
          ],
        },
      },
      false,
    );

    expect(text).toContain("3 questions");
    expect(text).toContain("1 answered neither way");
    expect(text).toMatch(
      /key\S* employeeNumber\n\s+It reads as the key\.\n\s+\S*--key employeeNumber/,
    );
    expect(text).toContain("0.74");
    expect(text).toContain("Nothing was written");
    expect(text).toContain("Sent to https://service.example/ask");
  });

  it("prints the request and claims nothing was asked where nothing was sent", () => {
    const text = printed(
      {
        ok: true,
        command: "suggest",
        name: "Employee",
        files: [],
        diagnostics: [],
        suggested: { ...asked, sent: false, suggestions: [] },
      },
      true,
    );

    expect(text).toContain("Would ask");
    expect(text).toContain("Nothing was sent");
    expect(text).toContain('"model": "a-model"');
    expect(text).not.toContain("Sent to");
  });

  it("says what a suggest that was not answered had sent", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const text = printed(
      {
        ok: false,
        command: "suggest",
        name: "Employee",
        problem: "io",
        files: [],
        diagnostics: [{ severity: "error", code: "suggest/unanswered", message: "no answer" }],
        suggested: { ...asked, sent: true, suggestions: [] },
      },
      false,
    );
    const said = error.mock.calls.map((call) => String(call[0] ?? "")).join("\n");

    // Nothing on stdout: there is no outcome, and no list of suggestions to mistake for one.
    expect(text).toBe("");
    expect(said).toContain("no answer");
    expect(said).toContain("Sent to https://service.example/ask");
  });

  it("does not claim a removal a dry run did not make", () => {
    // A run that only removes files has no planned file to show it was a dry
    // run, so the caller's own flag decides how it is worded.
    const text = printed(removal, true);

    expect(text).toContain("Would generate");
    expect(text).toMatch(/remove\S*\s+src\/resources\/customers\/model\.ts/);
    expect(text).not.toContain("gone");
  });
});
