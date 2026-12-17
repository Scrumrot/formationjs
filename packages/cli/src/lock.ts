import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { attempt, codeOf, messageOf, sleep } from "./cause.js";
import { removeCreated } from "./commit.js";
import type { RunResult } from "./run.js";
import { failedRun } from "./run.js";

/**
 * One run at a time per project.
 *
 * Every run reads state it then writes back: the manifest, in `add` the
 * config, in a project the migration snapshot. Two runs at once each read the
 * same state, and the second to finish wrote its own view over the first's:
 * a resource gone from the config and the app while its folder and its
 * migration stayed on disk, and both runs reporting success. A lock around the
 * writes alone would not help, because the damage is done by then: both runs
 * have already planned migration 0002 from the same snapshot. So the lock is
 * held for the whole of a command, from the first read to the last write.
 *
 * It is a file, because the two runs are often two processes (an agent's MCP
 * server and a person's terminal). Created exclusively, which the file system
 * arbitrates; holding the process id of its owner, so that a run that died
 * without removing it does not lock the project for good.
 */

export const LOCK_FILE = join(".formation", "lock");

/** How long a run waits for another to finish before giving up, in milliseconds. */
const PATIENCE = 10_000;
const POLL = 50;
// How long a refusal that may clear by itself is given to do so. See `UNSETTLED`.
const DOUBT = 1_000;

/** What is put after the lock's name for the file a run holds while it clears a dead lock. See `bury`. */
export const CLEARING = ".clearing";
// How old that file is before it is taken for one a run died holding. Clearing
// is two reads and a delete.
const ABANDONED = 10_000;

type Holder = Readonly<{ pid: number; command: string }>;

export type Lock =
  | Readonly<{ kind: "held"; release: () => Promise<void> }>
  /** Another run holds it, and did not finish in time. `holder` is absent when the file does not say. */
  | Readonly<{ kind: "busy"; path: string; holder?: Holder }>
  /** The lock could not be created at all: the file system refused. */
  | Readonly<{ kind: "refused"; path: string; cause: string }>;

const parseHolder = (text: string): Holder | undefined => {
  try {
    const parsed = JSON.parse(text) as unknown;
    const pid =
      typeof parsed === "object" && parsed !== null && "pid" in parsed ? parsed.pid : undefined;
    const command =
      typeof parsed === "object" && parsed !== null && "command" in parsed
        ? parsed.command
        : undefined;

    return typeof pid === "number" && Number.isInteger(pid) && pid > 0
      ? { pid, command: typeof command === "string" ? command : "" }
      : undefined;
  } catch {
    // Being written this instant, or not a lock at all. Either way it does
    // not name a process that could be found dead.
    return undefined;
  }
};

/** Whether a process with this id exists. Signal 0 delivers nothing; it only asks. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);

    return true;
  } catch (cause) {
    // No permission to signal it means it is there, and somebody else's.
    return codeOf(cause) === "EPERM";
  }
};

/**
 * Takes a dead run's lock out of the way. Returns whether the way is now clear.
 *
 * One run at a time, by a file of its own beside the lock that is created as
 * the lock is: exclusively. The run that made it reads the lock again and
 * removes it only if it is still the one judged dead. Nothing else can have
 * changed it in between: its owner is dead, a lock that exists cannot be
 * created over, and no other run is clearing.
 *
 * Not deleted on the first reading, because two runs that find the same dead
 * lock would each delete "it", and the slower one would delete the lock the
 * faster had by then created for itself. And not moved aside to be looked at
 * and put back if it was the wrong one, which is what this did: the wrong
 * one was then a live run's lock, and for as long as it was aside the
 * project had none. A third run could take it, beside the run whose lock it
 * was, and the lock put back was written over the third's.
 *
 * A run that died clearing leaves its file. One older than clearing could
 * take (two reads and a delete) is nobody's, and is removed for the attempt
 * after this one.
 */
export const bury = async (path: string, dead: string): Promise<boolean> => {
  const clearing = `${path}${CLEARING}`;
  const mine = await attempt(() =>
    writeFile(clearing, `${process.pid}\n`, { encoding: "utf8", flag: "wx" }),
  );

  if (mine.kind === "threw") {
    const made = await stat(clearing).then(
      (found) => found.mtimeMs,
      () => undefined,
    );

    if (made !== undefined && Date.now() - made > ABANDONED) {
      await attempt(() => rm(clearing, { force: true }));
    }

    return false;
  }

  const found = await readFile(path, "utf8").catch(() => undefined);
  const removed = found === dead && (await attempt(() => rm(path, { force: true })));

  await attempt(() => rm(clearing, { force: true }));

  return removed !== false && removed.kind === "returned";
};

type Taken =
  | Readonly<{ kind: "held" }>
  | Readonly<{ kind: "busy"; holder?: Holder }>
  | Readonly<{ kind: "refused"; cause: string }>;

// Refusals that can clear by themselves within a moment, so are tried again
// before they are believed. On Windows a file that was just deleted (the lock,
// by the run that held it) keeps its name for an instant, and creating it
// again is refused as if for lack of permission. And a run that ends without
// having written anything removes the `.formation` directory it made, which
// the run waiting behind it then finds missing.
const UNSETTLED: readonly string[] = ["EPERM", "EACCES", "EBUSY", "ENOENT"];

/** The higher of two directories `mkdir` reported creating, on different attempts. */
const topmost = (earlier: string | undefined, later: string | undefined): string | undefined =>
  earlier === undefined || (later !== undefined && later.length < earlier.length) ? later : earlier;

/** What one attempt hands the next. */
type Waiting = Readonly<{
  /** When to stop waiting for a run that holds the lock. */
  deadline: number;
  /** When to stop doubting an unsettled refusal. Absent while there is none. */
  doubt?: number;
  /** The topmost directory made for the lock so far, as `mkdir` reported it. */
  made?: string;
}>;

type Attempted = Taken & Readonly<{ made: string | undefined }>;

const take = async (path: string, holder: Holder, waiting: Waiting): Promise<Attempted> => {
  // On every attempt, not once before the first: see `UNSETTLED`. A new
  // project has no `.formation` yet, and `create` not even a directory.
  const directory = await attempt(() => mkdir(dirname(path), { recursive: true }));
  const made = topmost(waiting.made, directory.kind === "returned" ? directory.value : undefined);
  const again = async (doubt: number | undefined): Promise<Attempted> => {
    await sleep(POLL);

    return take(path, holder, {
      deadline: waiting.deadline,
      ...(doubt === undefined ? {} : { doubt }),
      ...(made === undefined ? {} : { made }),
    });
  };

  if (directory.kind === "threw") {
    // Doubted as a refusal to create the lock is, and for the same reason:
    // the directory is the one the run before this is removing as it ends,
    // and on Windows a name being removed can be neither used nor made again
    // for an instant. Believed at once, that was "the file system refused"
    // for a run that only had to wait its turn.
    const doubt = waiting.doubt ?? Date.now() + DOUBT;

    return UNSETTLED.includes(codeOf(directory.cause) ?? "") && Date.now() < doubt
      ? again(doubt)
      : { kind: "refused", cause: messageOf(directory.cause), made };
  }

  // `wx`: create, and fail if it exists. The one step two runs cannot both win.
  const written = await attempt(() =>
    writeFile(path, `${JSON.stringify(holder)}\n`, { encoding: "utf8", flag: "wx" }),
  );

  if (written.kind === "returned") return { kind: "held", made };

  const code = codeOf(written.cause) ?? "";

  if (code !== "EEXIST") {
    // A real lack of permission gives the same code as a name not yet free,
    // so it is given a second, counted from when it first appeared, to turn
    // out to be the latter.
    const doubt = waiting.doubt ?? Date.now() + DOUBT;

    return UNSETTLED.includes(code) && Date.now() < doubt
      ? again(doubt)
      : { kind: "refused", cause: messageOf(written.cause), made };
  }

  const text = await readFile(path, "utf8").catch(() => undefined);
  const other = text === undefined ? undefined : parseHolder(text);
  const cleared =
    text !== undefined && other !== undefined && !alive(other.pid) && (await bury(path, text));

  // Straight away, with no pause: nothing is in the way any more.
  if (cleared) return take(path, holder, { ...waiting, ...(made === undefined ? {} : { made }) });

  return Date.now() < waiting.deadline
    ? again(undefined)
    : { kind: "busy", ...(other === undefined ? {} : { holder: other }), made };
};

/**
 * Takes the lock of the project at `root`, waiting up to `patience` for a
 * run that holds it. The caller releases it, whatever happens in between.
 */
export const holdLock = async (
  root: string,
  command: string,
  patience: number = PATIENCE,
): Promise<Lock> => {
  const path = join(root, LOCK_FILE);
  const { made, ...taken } = await take(
    path,
    { pid: process.pid, command },
    { deadline: Date.now() + patience },
  );
  // A run that ends without having written anything (refused, blocked) should
  // leave no trace, so what was made for the lock goes again with it. Only
  // directories still empty are removed: a manifest keeps `.formation`.
  const tidy = (): Promise<void> => removeCreated(dirname(path), made);

  if (taken.kind !== "held") {
    await tidy();

    return { ...taken, path };
  }

  return {
    kind: "held",
    release: async () => {
      await attempt(() => rm(path, { force: true }));
      await tidy();
    },
  };
};

export type Exclusive = Readonly<{
  /** The project's root: where its `.formation` directory is. */
  root: string;
  command: RunResult["command"];
  dryRun: boolean;
  /** How long to wait for another run, in milliseconds. Default: ten seconds. */
  patience?: number;
}>;

const shown = (path: string): string => path.split("\\").join("/");

/**
 * Runs `body` as the only run in its project. When the lock cannot be had,
 * `body` does not run, and `refused` turns the run that says why into
 * whatever the caller answers with.
 *
 * A dry run takes no lock. It writes nothing, which has to include a lock
 * file and the directory for it, and what it reports is a plan, which another
 * run finishing a moment later would have changed anyway.
 */
export const locked = async <T>(
  run: Exclusive,
  body: () => Promise<T>,
  refused: (refusal: RunResult) => T,
): Promise<T> => {
  if (run.dryRun) return body();

  const lock = await holdLock(run.root, run.command, run.patience);

  // No `default` arm: a new way for taking the lock to end has to say what
  // kind of run it makes, or fail to compile.
  switch (lock.kind) {
    case "busy":
      // The caller's to resolve, not the schema's and not formation's: wait,
      // or clear away a lock that a reused process id keeps looking alive.
      return refused(
        failedRun({ command: run.command }, "usage", [
          {
            severity: "error",
            code: "run/in-progress",
            message: `Another formation run${
              lock.holder === undefined
                ? ""
                : ` (process ${lock.holder.pid}${lock.holder.command === "" ? "" : `, formation ${lock.holder.command}`})`
            } is working in this project and did not finish within ${(run.patience ?? PATIENCE) / 1000} seconds. Run again when it has. If no run is in progress, delete ${shown(LOCK_FILE)} in the project (${shown(lock.path)}).`,
          },
        ]),
      );
    case "refused":
      return refused(
        failedRun({ command: run.command }, "io", [
          {
            severity: "error",
            code: "run/io",
            message: `The file system refused ${shown(lock.path)}, which a run creates before it reads or writes anything else. Nothing was written. It said: ${lock.cause}`,
          },
        ]),
      );
    case "held":
      // The one `finally` here: whatever `body` does, throwing included, the
      // next run must not find this one's lock.
      try {
        return await body();
      } finally {
        await lock.release();
      }
  }
};

/** `locked`, for a body that is itself a run: not getting the lock is then just another run. */
export const exclusively = (run: Exclusive, body: () => Promise<RunResult>): Promise<RunResult> =>
  locked(run, body, (refusal) => refusal);
