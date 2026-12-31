import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { Committed, Disk, Staged } from "./commit.js";
import { commit } from "./commit.js";

// The writing itself, on a real disk: that a set of files arrives whole, and
// that when the file system refuses one of them the rest have not arrived
// either. The one case a real disk cannot be made to produce on every platform
// (a rename that fails after others succeeded) is made with a `rename` that
// fails on purpose.

type Scratch = Readonly<{
  root: string;
  at: (path: string) => string;
  read: (path: string) => Promise<string | undefined>;
  /** Every file under the root, relative to it, forward slashes, sorted. */
  listing: () => Promise<readonly string[]>;
}>;

const inScratch = async (body: (scratch: Scratch) => Promise<void>): Promise<void> => {
  const root = await fs.mkdtemp(join(tmpdir(), "formation-commit-"));

  try {
    await body({
      root,
      at: (path) => join(root, path),
      read: (path) => fs.readFile(join(root, path), "utf8").catch(() => undefined),
      listing: async () =>
        (
          await Promise.all(
            (await fs.readdir(root, { recursive: true })).map(async (entry) =>
              (await fs.stat(join(root, entry))).isFile() ? [entry.split("\\").join("/")] : [],
            ),
          )
        )
          .flat()
          .sort(),
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
};

const staged = (scratch: Scratch, files: Readonly<Record<string, string>>): readonly Staged[] =>
  Object.entries(files).map(([path, content]) => ({ destination: scratch.at(path), content }));

/** A disk whose `rename` refuses one destination, as a file held open elsewhere would. */
const refusing = (destination: string): Disk => ({
  ...fs,
  rename: (from, to) =>
    String(to) === destination
      ? Promise.reject(Object.assign(new Error("ENOSPC: held open elsewhere"), { code: "ENOSPC" }))
      : fs.rename(from, to),
});

const replacedIn = (scratch: Scratch, outcome: Committed): readonly string[] =>
  outcome.kind === "failed"
    ? outcome.replaced.map((path) =>
        path
          .slice(scratch.root.length + 1)
          .split("\\")
          .join("/"),
      )
    : [];

describe("committing a set of files", () => {
  it("puts every file in place, making the directories they need, and leaves nothing else", () =>
    inScratch(async (scratch) => {
      const outcome = await commit(
        staged(scratch, { "src/orders/model.ts": "model", "src/app.ts": "app" }),
      );

      expect(outcome).toEqual({ kind: "committed" });
      expect(await scratch.listing()).toEqual(["src/app.ts", "src/orders/model.ts"]);
      expect(await scratch.read("src/orders/model.ts")).toBe("model");
    }));

  // Asked of the write and not of the disk: Windows has no such bit to look at.
  it("writes a script as one that may be run, and a wrapper jar as its bytes", () =>
    inScratch(async (scratch) => {
      const asked: unknown[] = [];
      const jar = "gradle/wrapper/gradle-wrapper.jar";
      const outcome = await commit(
        staged(scratch, {
          gradlew: "#!/bin/sh\n",
          "notes.txt": "not #! at its start",
          [jar]: Buffer.from([0, 255, 1]).toString("base64"),
        }),
        {
          ...fs,
          writeFile: (path, content, how) => {
            asked.push(how);
            return fs.writeFile(path, content, how);
          },
        } as Disk,
      );

      expect(outcome.kind).toBe("committed");
      expect(asked).toEqual([
        { encoding: "utf8", mode: 0o755 },
        { encoding: "utf8" },
        { encoding: "base64" },
      ]);
      expect([...(await fs.readFile(scratch.at(jar)))]).toEqual([0, 255, 1]);
    }));

  it("replaces nothing when one of the files cannot be staged", () =>
    inScratch(async (scratch) => {
      await fs.mkdir(scratch.at("src"));
      await fs.writeFile(scratch.at("src/model.ts"), "old model", "utf8");
      // A file where a directory has to be made: the third write cannot happen.
      await fs.writeFile(scratch.at("blocker"), "in the way", "utf8");

      const outcome = await commit(
        staged(scratch, {
          "src/model.ts": "new model",
          "fresh/deep/routes.ts": "routes",
          "blocker/table.sql": "table",
        }),
      );

      expect(outcome.kind).toBe("failed");
      expect(outcome.kind === "failed" && outcome.destination).toBe(
        scratch.at("blocker/table.sql"),
      );
      expect(replacedIn(scratch, outcome)).toEqual([]);
      // As it was found: the old model, no temporary beside it, and none of
      // the directories that were made for files that never arrived.
      expect(await scratch.listing()).toEqual(["blocker", "src/model.ts"]);
      expect(await scratch.read("src/model.ts")).toBe("old model");
      expect(await fs.readdir(scratch.root)).not.toContain("fresh");
    }));

  it.skipIf(process.getuid?.() === 0)(
    "refuses a read-only destination before anything has been replaced",
    () =>
      inScratch(async (scratch) => {
        await fs.writeFile(scratch.at("a.ts"), "old a", "utf8");
        await fs.writeFile(scratch.at("b.ts"), "old b", "utf8");
        await fs.chmod(scratch.at("b.ts"), 0o444);

        const outcome = await commit(staged(scratch, { "a.ts": "new a", "b.ts": "new b" }));

        // Without the check made while staging, the rename onto `b.ts` is
        // what fails on Windows, with `a.ts` already replaced.
        expect(outcome.kind).toBe("failed");
        expect(replacedIn(scratch, outcome)).toEqual([]);
        expect(await scratch.read("a.ts")).toBe("old a");
        expect(await scratch.listing()).toEqual(["a.ts", "b.ts"]);
      }),
  );

  it("says what was already replaced when a rename fails part way, and tidies up", () =>
    inScratch(async (scratch) => {
      await fs.writeFile(scratch.at("b.ts"), "old b", "utf8");

      const outcome = await commit(
        staged(scratch, { "a.ts": "new a", "b.ts": "new b", "c.ts": "new c" }),
        refusing(scratch.at("b.ts")),
      );

      expect(outcome.kind).toBe("failed");
      expect(outcome.kind === "failed" && outcome.destination).toBe(scratch.at("b.ts"));
      expect(outcome.kind === "failed" && outcome.cause).toContain("held open elsewhere");
      expect(replacedIn(scratch, outcome)).toEqual(["a.ts"]);
      // The one before it is in, the one it failed on and the one after are
      // as they were, and no temporary file is left for either.
      expect(await scratch.listing()).toEqual(["a.ts", "b.ts"]);
      expect(await scratch.read("b.ts")).toBe("old b");
    }));
});
