import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { landing, published } from "./landing.js";

// Where a template's file would be written, asked of its name alone. A
// template is somebody else's, and the name of a file in it is theirs to
// choose: what is held here is that no name they choose is written anywhere
// but at that name, inside the project, on whatever disk the project is on.

const kindOf = (path: string): string => landing(path).kind;

describe("a path a template's file is written at", () => {
  it("has a dot where a name in the template begins with an underscore", () => {
    expect(published("_gitignore")).toBe(".gitignore");
    expect(published("_github/workflows/ci.yml")).toBe(".github/workflows/ci.yml");
    expect(published("src/_env/local_settings.ts")).toBe("src/.env/local_settings.ts");
  });

  it("is inside the project for the names a project is made of", () => {
    const ordinary = [
      "README.md",
      ".gitignore",
      ".github/workflows/ci.yml",
      "src/app.ts",
      "src/routes/[id].tsx",
      "docs/Design notes.md",
      "..drafts/order.json",
      "src/three.dots/deep.ts",
      ".gitattributes",
      ".git-blame-ignore-revs",
      "git/hooks/pre-commit",
      "node_modules_notes.md",
      "console.ts",
      "auxiliary.rs",
      "com10.txt",
      "notes~.md",
      "src/component~2.test.tsx",
      "report~1.json",
      "caf\u00e9/\u65e5\u672c\u8a9e.md",
    ];

    expect(ordinary.map((path) => [path, kindOf(path)])).toEqual(
      ordinary.map((path) => [path, "inside"]),
    );
  });

  it("is refused where a name is the folder itself or the one above, which is how one is written outside", () => {
    // Said as what it is, and not as the dot a name may not end in.
    expect(landing(published("_./ESCAPED.txt"))).toEqual({
      kind: "outside",
      segment: "..",
      why: "is the folder above, so the file would be written outside the project",
    });
    expect(landing(published("src/_./_./_./elsewhere/x"))).toMatchObject({
      kind: "outside",
      segment: "..",
    });
    expect(landing(published("_/x"))).toMatchObject({
      kind: "outside",
      segment: ".",
      why: expect.stringContaining("is the folder it is in") as string,
    });
    expect(kindOf("/etc/passwd")).toBe("outside");
    expect(kindOf("src//app.ts")).toBe("outside");
    expect(kindOf("")).toBe("outside");
  });

  it("is refused where it lands in git's record or an install's, however the name is spelt", () => {
    const spelt: readonly (readonly [string, string])[] = [
      [".git/hooks/pre-commit", ".git"],
      ["_git/hooks/pre-commit", ".git"],
      ["_GIT/hooks/pre-commit", ".git"],
      ["_Git/info/exclude", ".git"],
      ["web/_gIt/config", ".git"],
      // A Mac's older disk leaves these characters out of a name it compares.
      ["_g\u200cit/hooks/pre-commit", ".git"],
      ["_git\ufeff/hooks/pre-commit", ".git"],
      ["node_modules/zod/index.js", "node_modules"],
      ["Node_Modules/zod/index.js", "node_modules"],
      ["web/NODE_MODULES/.bin/tsc", "node_modules"],
      // The long s has `S` for its capital, so a disk that compares capitals reads an s.
      ["node_module\u017f/zod/index.js", "node_modules"],
    ];

    expect(
      spelt.map(([path]) => {
        const lands = landing(published(path));

        return [path, lands.kind === "kept" ? lands.name : lands.kind];
      }),
    ).toEqual(spelt);
  });

  it("says of a name that is not spelt as the folder is which folder a disk reads it as", () => {
    expect(landing(".git/HEAD")).toEqual({ kind: "kept", name: ".git", segment: ".git" });
    expect(landing(".GIT/HEAD")).toEqual({ kind: "kept", name: ".git", segment: ".GIT" });
  });

  it("is refused where Windows reads the name as another: a short name, a stream, a drive, a device, a dot or a space at the end, a backslash", () => {
    const refused = [
      // `.git` and `node_modules` by the short names this disk gave them.
      "git~1/hooks/pre-commit",
      "GIT~1/hooks/pre-commit",
      "node_m~1/zod/index.js",
      "GI1A2B~1/hooks/pre-commit",
      "packag~1.jso",
      // A stream of another file, which is the folder itself for one of these names.
      ".git::$INDEX_ALLOCATION/hooks/pre-commit",
      "README.md:hidden",
      "C:/Windows/x",
      "nul",
      "NUL.txt",
      "src/aux.ts",
      "con",
      "COM1",
      "lpt9.log",
      "com\u00b9",
      ".git./hooks/pre-commit",
      ".git /hooks/pre-commit",
      ".. /x",
      ".../x",
      "notes.",
      "notes ",
      "src\\..\\..\\x",
      "a\\b",
    ];

    expect(refused.map((path) => [path, kindOf(path)])).toEqual(
      refused.map((path) => [path, "outside"]),
    );
    // And each says why in words of its own, with the name it is about.
    expect(
      refused.every((path) => {
        const lands = landing(path);

        return lands.kind === "outside" && lands.why.length > 20 && lands.segment !== "";
      }),
    ).toBe(true);
  });

  // The rule above is about names. This is the same rule asked of the disk
  // the tests run on: a name that is let through is written where it says,
  // and nowhere else. On a Windows disk `git~1`, `.GIT` and
  // `.git::$INDEX_ALLOCATION` are each the folder `.git`, which is how this
  // fails there for a name the rule lets through and should not.
  it("is, for every name let through, where this disk writes the file", async () => {
    const project = await realpath(await mkdtemp(join(tmpdir(), "formation-landing-")));
    const tried = [
      "README.md",
      ".github",
      "git",
      "node_modules_notes",
      ".GIT",
      ".Git",
      "git~1",
      "GIT~1",
      "node_m~1",
      "NODE_M~1",
      "Node_Modules",
      ".git::$INDEX_ALLOCATION",
      "..",
      ".",
    ];

    try {
      // What a project has once it is a repository with its packages installed.
      await mkdir(join(project, ".git", "hooks"), { recursive: true });
      await mkdir(join(project, "node_modules"), { recursive: true });

      const through = tried.filter((name) => kindOf(name) === "inside");
      const written = await Promise.all(
        through.map(async (name) => {
          const folder = join(project, name);

          await mkdir(folder, { recursive: true });
          await writeFile(join(folder, "probe.txt"), "x\n");

          return [name, relative(project, await realpath(join(folder, "probe.txt")))];
        }),
      );

      expect(through).toContain("README.md");
      expect(through.length).toBeGreaterThan(3);
      expect(written).toEqual(through.map((name) => [name, `${name}${sep}probe.txt`]));
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });
});
