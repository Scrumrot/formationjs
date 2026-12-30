import { afterEach, describe, expect, it, vi } from "vitest";

import type { Delivery, Standing } from "./deliver.js";
import type { RunResult } from "./run.js";
import { blockedWithoutLines, crashedRun, deliveredRun, printRun } from "./run.js";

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
    expect(run({ kind: "unformattable", diagnostics, unparsed: [] }).problem).toBe("bug");
  });

  it("carries what stands in the way of a refused run, beside the paths", () => {
    const standing: readonly Standing[] = [
      {
        path: "src/tasks/TaskListPage.tsx",
        diff: "@@ -1 +1 @@\n-a\n+b",
        belongs: "drawn",
        moved: false,
      },
    ];
    const result = run({ kind: "blocked", edited: ["src/tasks/TaskListPage.tsx"], standing });

    expect(result).toMatchObject({ ok: false, problem: "blocked", files: [] });
    // The paths are still a list of paths: what read `blocked` before reads it now.
    expect(result.blocked).toEqual(["src/tasks/TaskListPage.tsx"]);
    expect(result.standing).toEqual(standing);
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

  /** Everything a run prints, on either stream, a line at a time and in the order it comes. */
  const told = (result: RunResult, verbose: boolean = false): readonly string[] => {
    const lines: string[] = [];
    const hear = (text: unknown = ""): void => {
      lines.push(
        ...String(text)
          .replace(/\u001b\[\d+m/g, "")
          .split("\n"),
      );
    };

    vi.spyOn(console, "log").mockImplementation(hear);
    vi.spyOn(console, "error").mockImplementation(hear);
    printRun(result, false, verbose);

    return lines;
  };

  const noisy: RunResult = {
    ok: true,
    command: "sync",
    name: "shop",
    diagnostics: [
      { severity: "warning", code: "project/follow-unclosed", message: "Close what is open." },
      { severity: "info", code: "project/upgraded", message: "A note." },
    ],
    files: [
      { path: "src/app.ts", content: "app", status: "unchanged" },
      { path: "src/server.ts", content: "server", status: "unchanged" },
      { path: "src/routes.ts", content: "routes", status: "written" },
    ],
  };

  it("counts the files nothing happened to, and ends with what somebody has to act on", () => {
    const lines = told(noisy);

    expect(lines.filter((line) => line.includes("src/"))).toEqual(["  wrote  src/routes.ts"]);
    expect(lines).toContain("  same   2 files as they were (--verbose lists them)");
    expect(lines[0]).toContain("A note.");
    expect(lines.at(-1)).toContain("Close what is open.");
  });

  it("lists every file and every note where it is asked to", () => {
    const lines = told(noisy, true);

    expect(lines).toContain("  same   src/app.ts");
    expect(lines).toContain("  same   src/server.ts");
    expect(lines.join("\n")).not.toContain("--verbose");
    expect(lines.at(-1)).toContain("Close what is open.");
  });

  const made: RunResult = {
    ok: true,
    command: "create",
    name: "shop",
    diagnostics: [],
    files: [
      { path: "package.json", content: "{}", status: "written" },
      { path: "src/app.ts", content: "app", status: "written" },
      { path: "src/server.ts", content: "server", status: "written" },
    ],
    next: ["cd shop", "npm install", "npm run dev"],
  };

  it("counts the files of a project made new, so that what to type next is what is read", () => {
    const lines = told(made);

    expect(lines.filter((line) => line.includes("src/") || line.includes("package.json"))).toEqual(
      [],
    );
    expect(lines).toContain("  wrote  3 files (--verbose lists them)");
    expect(lines.slice(-3)).toEqual(["  cd shop", "  npm install", "  npm run dev"]);
    // One file is one file.
    expect(told({ ...made, files: made.files.slice(0, 1) })).toContain(
      "  wrote  1 file (--verbose lists it)",
    );
  });

  it("lists them where it is asked to, and for a dry run, which is asked what it would write", () => {
    const all = ["package.json", "src/app.ts", "src/server.ts"];

    expect(
      told(made, true)
        .filter((line) => line.startsWith("  wrote  "))
        .map((line) => line.slice(9)),
    ).toEqual(all);
    expect(
      printed({ ...made, files: made.files.map((file) => ({ ...file, status: "planned" })) }, true)
        .replace(/\u001b\[\d+m/g, "")
        .split("\n")
        .filter((line) => line.startsWith("  write  "))
        .map((line) => line.slice(9)),
    ).toEqual(all);
  });

  it("still names each file a sync wrote: there the few that changed are the news", () => {
    expect(
      told({ ...made, command: "sync" }).filter((line) => line.startsWith("  wrote  ")),
    ).toHaveLength(3);
  });

  it("counts the notes of a sync that changed nothing, and still says its warning", () => {
    const still = { ...noisy, files: noisy.files.slice(0, 2) };
    const lines = told(still);

    expect(lines).toContain("  1 note about this config, as before (--verbose shows them)");
    expect(lines.join("\n")).not.toContain("A note.");
    expect(lines.at(-1)).toContain("Close what is open.");
    expect(told(still, true).join("\n")).toContain("A note.");
  });

  it("says the error of a run that did not go through after its warnings", () => {
    const lines = told({
      ...noisy,
      ok: false,
      files: [],
      diagnostics: [
        { severity: "error", code: "project/config-invalid", message: "It is wrong." },
        ...noisy.diagnostics,
      ],
    });

    expect(lines.map((line) => line.split(" ")[0])).toEqual(["info", "warn", "error"]);
  });

  it("names a file of the template's that was edited here, which an upgrade leaves", () => {
    const lines = told({
      ...noisy,
      command: "upgrade",
      files: [
        { path: "README.md", content: "", status: "unchanged", upgraded: "kept" },
        { path: "src/server.ts", content: "", status: "unchanged", upgraded: "same" },
      ],
    });

    expect(lines.filter((line) => line.startsWith("  same"))).toEqual([
      "  same   README.md  (edited here, and the template has not changed it)",
      "  same   1 file as it was (--verbose lists it)",
    ]);
  });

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

  /** What a refusal says, which is on the stream a pipe does not take: colours off, a line each. */
  const complained = (result: RunResult): readonly string[] => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.spyOn(console, "log").mockImplementation(() => undefined);
    // One spy for the whole test, so what an earlier run said is put away.
    error.mockClear();
    expect(printRun(result)).toBe(1);

    return error.mock.calls.map((call) => String(call[0] ?? "").replace(/\u001b\[\d+m/g, ""));
  };

  const refused = (
    standing: readonly Standing[],
    command: RunResult["command"] = "sync",
  ): RunResult => ({
    ok: false,
    command,
    files: [],
    diagnostics: [],
    problem: "blocked",
    blocked: standing.map((entry) => entry.path),
    standing,
  });

  const page: Standing = {
    path: "src/resources/tasks/TaskListPage.tsx",
    diff: "@@ -69,3 +69,3 @@\n             >\n-              New task\n+              Start a task\n             </Button>",
    belongs: "drawn",
    moved: false,
  };

  it("shows a refused file's lines under its path, then where such a change belongs", () => {
    expect(complained(refused([page]))).toEqual([
      "Refusing to overwrite a file changed since formation wrote it:",
      "  src/resources/tasks/TaskListPage.tsx",
      "    @@ -69,3 +69,3 @@",
      "                 >",
      "    -              New task",
      "    +              Start a task",
      "                 </Button>",
      '    This file draws a screen. Order, sections and columns are "layout" on the resource in',
      '    formation.config.json. Colours are "theme" under "web", and with shadcn the app\'s own',
      "    stylesheet as well. A part of your own goes in a component beside it.",
      // What `--force` costs, said where it is offered.
      "Nothing was written. --force replaces the file and discards these lines.",
    ]);
  });

  it("says of each file what it is: a drawing, what follows from the schema, or no file of formation's", () => {
    const lines = complained(
      refused([
        page,
        {
          path: "src/resources/tasks/handlers.ts",
          diff: "@@ -1 +1 @@\n-a\n+b",
          belongs: "derived",
          moved: false,
        },
        { path: "src/app.ts", diff: "@@ -1 +1 @@\n-a\n+b", belongs: "unrecorded", moved: false },
      ]),
    );
    const under = (path: string, many: number): readonly string[] =>
      lines.slice(lines.indexOf(`  ${path}`) + 4, lines.indexOf(`  ${path}`) + 4 + many);

    expect(lines[0]).toBe("Refusing to overwrite files changed since formation wrote them:");
    // Every key a file that is no drawing can follow from, the theme's among
    // them: the theme module is such a file, and nothing of a resource feeds it.
    expect(under("src/resources/tasks/handlers.ts", 3)).toEqual([
      '    It follows from the schema and from formation.config.json: "access", "records",',
      '    "moves" and "operations" on a resource, and "theme" under "web" for the theme. Change',
      "    those, or put code of your own in a file beside it.",
    ]);
    expect(under("src/app.ts", 2)).toEqual([
      "    formation has no record of writing this file.",
      "Nothing was written. --force replaces the files and discards these lines.",
    ]);
    // A handler is never told that its lines are a matter of layout.
    expect(lines.filter((line) => line.includes("draws a screen"))).toHaveLength(1);
  });

  it("says so where formation's own text for the file has changed as well", () => {
    const sentence =
      "    formation's own text for this file has changed too, so some of these lines may be";

    expect(complained(refused([page])).includes(sentence)).toBe(false);
    expect(complained(refused([{ ...page, moved: true }])).slice(-4)).toEqual([
      "    stylesheet as well. A part of your own goes in a component beside it.",
      sentence,
      "    formation's.",
      "Nothing was written. --force replaces the file and discards these lines.",
    ]);
  });

  it("shows forty lines of a file and counts the rest, so that the way on stays in sight", () => {
    const diff = ["@@ -1,50 +1,50 @@", ...Array.from({ length: 50 }, (_, at) => `+line ${at}`)];
    const lines = complained(refused([{ ...page, diff: diff.join("\n") }]));

    expect(lines.slice(2, 4)).toEqual(["    @@ -1,50 +1,50 @@", "    +line 0"]);
    // Forty of the fifty-one, the last of them the thirty-ninth line added.
    expect(lines.slice(41, 44)).toEqual([
      "    +line 38",
      "    and 11 more lines. --json has all of them.",
      '    This file draws a screen. Order, sections and columns are "layout" on the resource in',
    ]);
    expect(lines.filter((line) => line.startsWith("    +line"))).toHaveLength(39);

    // Forty is shown whole, and one over is one line more.
    expect(
      complained(refused([{ ...page, diff: diff.slice(0, 40).join("\n") }])).some((line) =>
        line.includes("more line"),
      ),
    ).toBe(false);
    expect(complained(refused([{ ...page, diff: diff.slice(0, 41).join("\n") }]))).toContain(
      "    and 1 more line. --json has all of them.",
    );
  });

  it("names no config where the run had none: a form or a resource written by flags", () => {
    const told = (command: RunResult["command"], belongs: Standing["belongs"]): string =>
      complained(refused([{ ...page, belongs }], command))
        // After the headline, the path and the five lines of the file.
        .slice(7, -1)
        .map((line) => line.trim())
        .join(" ");

    expect(told("generate", "drawn")).toBe(
      "This file draws a screen. What it draws follows from the schema and the flags the command was given, and a part of your own goes in a component beside it.",
    );
    expect(told("resource", "derived")).toBe(
      "It follows from the schema and the flags the command was given. Change those, or put code of your own in a file beside it.",
    );
    expect(told("add", "derived")).toContain("formation.config.json");
  });

  it("prints what a refused file's line holds as its number, and does not obey it", () => {
    const lines = complained(
      refused([
        { ...page, path: "src/a\u001b[2Jb.tsx", diff: "@@ -1 +1 @@\n-a\n+\u001b[8mhidden" },
      ]),
    );

    expect(lines[1]).toBe("  src/a<U+001B>[2Jb.tsx");
    expect(lines[4]).toBe("    +<U+001B>[8mhidden");
  });

  it("names the files and no more for a refusal that says nothing of what stands", () => {
    const { standing: _standing, ...bare } = refused([page]);

    expect(complained(bare)).toEqual([
      "Refusing to overwrite a file changed since formation wrote it:",
      "  src/resources/tasks/TaskListPage.tsx",
      // The way on that keeps the edit is named before the one that loses it,
      // and what `--force` costs is said: this line once offered only that.
      "Nothing was written. Run it again with --diff to see the lines that would be lost. --force replaces the file and discards them. Code of your own goes in a file beside a generated one.",
    ]);
    expect(blockedWithoutLines(false)).toContain("--force replaces the files and discards them.");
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
