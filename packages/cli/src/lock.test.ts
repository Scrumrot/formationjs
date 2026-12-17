import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sleep } from "./cause.js";
import { CLEARING, LOCK_FILE, bury, exclusively, holdLock } from "./lock.js";
import type { RunResult } from "./run.js";

// One run at a time per project: that a second run waits for the first, takes
// over from one that died, gives up on one that does not finish, and that the
// lock leaves nothing behind in a project a run did not write to.

const inDirectory = async (body: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "formation-lock-"));

  try {
    await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const ok: RunResult = { ok: true, command: "sync", files: [], diagnostics: [] };

/** A lock file as another process would have left it. */
const lockHeldBy = async (root: string, pid: number): Promise<void> => {
  await mkdir(join(root, ".formation"), { recursive: true });
  await writeFile(join(root, LOCK_FILE), `${JSON.stringify({ pid, command: "sync" })}\n`, "utf8");
};

// No process has this id: it is above what any platform hands out.
const NOBODY = 2 ** 30;

describe("holding a project's lock", () => {
  it("names its holder while it is held, and leaves nothing behind when released", () =>
    inDirectory(async (root) => {
      const lock = await holdLock(root, "sync");

      expect(lock.kind).toBe("held");
      expect(JSON.parse(await readFile(join(root, LOCK_FILE), "utf8"))).toEqual({
        pid: process.pid,
        command: "sync",
      });

      if (lock.kind === "held") await lock.release();

      // Not even the directory it had to make: a run that wrote nothing
      // should not be visible in the project afterwards.
      expect(await readdir(root)).toEqual([]);
    }));

  it("keeps the directory when the run left something in it", () =>
    inDirectory(async (root) => {
      const lock = await holdLock(root, "sync");

      await writeFile(join(root, ".formation", "manifest.json"), "{}", "utf8");
      if (lock.kind === "held") await lock.release();

      expect(await readdir(join(root, ".formation"))).toEqual(["manifest.json"]);
    }));

  it("takes over from a run that died without releasing it", () =>
    inDirectory(async (root) => {
      await lockHeldBy(root, NOBODY);

      const lock = await holdLock(root, "add", 200);

      expect(lock.kind).toBe("held");
      expect(JSON.parse(await readFile(join(root, LOCK_FILE), "utf8"))).toMatchObject({
        pid: process.pid,
      });
      if (lock.kind === "held") await lock.release();
      // The dead run's lock is not left lying beside the new one either.
      expect(await readdir(join(root, ".formation")).catch(() => [])).toEqual([]);
    }));

  // A dead run's lock used to be moved aside, looked at, and put back if it
  // was not the one judged dead. By then the one at that name could be a
  // live run's, taken since: for as long as it was aside the project had no
  // lock, a third run could take one beside the run whose lock it was, and
  // the lock put back was written over the third's.
  describe("clearing a dead run's lock", () => {
    const dead = `${JSON.stringify({ pid: NOBODY, command: "sync" })}\n`;
    const live = `${JSON.stringify({ pid: process.pid, command: "add" })}\n`;

    it("leaves a lock that is no longer the dead one exactly where it is", () =>
      inDirectory(async (root) => {
        // What a slower run finds: it read the dead lock, and by now a
        // quicker one has cleared that and taken its own.
        await mkdir(join(root, ".formation"), { recursive: true });
        await writeFile(join(root, LOCK_FILE), live, "utf8");

        expect(await bury(join(root, LOCK_FILE), dead)).toBe(false);
        expect(await readFile(join(root, LOCK_FILE), "utf8")).toBe(live);
        expect(await readdir(join(root, ".formation"))).toEqual(["lock"]);
      }));

    it("removes the dead one, and nothing of the clearing is left", () =>
      inDirectory(async (root) => {
        await lockHeldBy(root, NOBODY);

        expect(await bury(join(root, LOCK_FILE), dead)).toBe(true);
        expect(await readdir(join(root, ".formation"))).toEqual([]);
      }));

    it("is one run's to do at a time: a second leaves it to the first", () =>
      inDirectory(async (root) => {
        await lockHeldBy(root, NOBODY);
        // Another run is clearing this instant.
        await writeFile(join(root, `${LOCK_FILE}${CLEARING}`), "1\n", "utf8");

        expect(await bury(join(root, LOCK_FILE), dead)).toBe(false);
        expect(await readFile(join(root, LOCK_FILE), "utf8")).toBe(dead);
        // And it is not this run's file to remove.
        expect((await readdir(join(root, ".formation"))).sort()).toEqual(["lock", "lock.clearing"]);
        // So a run that wants the lock waits, as for any run in its way.
        expect((await holdLock(root, "sync", 150)).kind).toBe("busy");
      }));

    it("takes over from a run that died while clearing, once that is plain", () =>
      inDirectory(async (root) => {
        const clearing = join(root, `${LOCK_FILE}${CLEARING}`);
        const long = new Date(Date.now() - 60_000);

        await lockHeldBy(root, NOBODY);
        await writeFile(clearing, "1\n", "utf8");
        // Clearing is two reads and a delete: a minute old, it is nobody's.
        await utimes(clearing, long, long);

        const lock = await holdLock(root, "sync", 1_000);

        expect(lock.kind).toBe("held");
        expect(await readdir(join(root, ".formation"))).toEqual(["lock"]);
        if (lock.kind === "held") await lock.release();
      }));
  });

  it("gives up on a live run that does not finish in time, and says who it is", () =>
    inDirectory(async (root) => {
      // This process is as alive as any.
      await lockHeldBy(root, process.pid);

      const lock = await holdLock(root, "add", 150);

      expect(lock).toMatchObject({ kind: "busy", holder: { pid: process.pid, command: "sync" } });
      // Somebody else's lock is not this run's to remove.
      expect(await readdir(join(root, ".formation"))).toEqual(["lock"]);
    }));

  it("says so when the lock cannot be created at all", () =>
    inDirectory(async (root) => {
      // A file where the project's directory should be.
      await writeFile(join(root, "afile.txt"), "not a directory", "utf8");

      const lock = await holdLock(join(root, "afile.txt"), "create", 150);

      expect(lock.kind).toBe("refused");
    }));
});

describe("running exclusively", () => {
  it("runs two runs in one project one after the other, never both at once", () =>
    inDirectory(async (root) => {
      const run = (name: string) => async (): Promise<RunResult> => {
        const before = await readFile(join(root, "log"), "utf8").catch(() => "");

        // Long enough for the other to start, were it not made to wait.
        await sleep(120);
        await writeFile(join(root, "log"), `${before}${name}`, "utf8");

        return ok;
      };
      const project = { root, command: "sync", dryRun: false } as const;
      const results = await Promise.all([
        exclusively(project, run("a")),
        exclusively(project, run("b")),
      ]);

      expect(results.map((result) => result.ok)).toEqual([true, true]);
      // Read-then-write, as a run does to the manifest. Run at once, each
      // reads an empty log and the second overwrites the first.
      expect([...(await readFile(join(root, "log"), "utf8"))].sort()).toEqual(["a", "b"]);
    }));

  it("fails as a usage problem that names the lock file when another run holds the project", () =>
    inDirectory(async (root) => {
      await lockHeldBy(root, process.pid);

      const result = await exclusively(
        { root, command: "sync", dryRun: false, patience: 150 },
        () => Promise.resolve(ok),
      );

      expect(result.ok).toBe(false);
      expect(result.problem).toBe("usage");
      expect(result.diagnostics[0]?.code).toBe("run/in-progress");
      expect(result.diagnostics[0]?.message).toContain(".formation/lock");
      expect(result.diagnostics[0]?.message).toContain(`process ${process.pid}`);
    }));

  it("reports a lock the file system refuses as io, not as anybody's mistake", () =>
    inDirectory(async (root) => {
      await writeFile(join(root, "afile.txt"), "not a directory", "utf8");

      const result = await exclusively(
        { root: join(root, "afile.txt"), command: "create", dryRun: false },
        () => Promise.resolve(ok),
      );

      expect(result.problem).toBe("io");
      expect(result.diagnostics[0]?.code).toBe("run/io");
    }));

  it("releases the lock when the run throws", () =>
    inDirectory(async (root) => {
      await expect(
        exclusively({ root, command: "sync", dryRun: false }, () =>
          Promise.reject(new Error("unexpected")),
        ),
      ).rejects.toThrow("unexpected");

      expect(await readdir(root)).toEqual([]);
    }));

  it("takes no lock for a dry run, which must leave no trace at all", () =>
    inDirectory(async (root) => {
      const seen = await exclusively({ root, command: "sync", dryRun: true }, async () => ({
        ...ok,
        name: (await readdir(root)).join(","),
      }));

      expect(seen.name).toBe("");
      expect(await readdir(root)).toEqual([]);
    }));
});
