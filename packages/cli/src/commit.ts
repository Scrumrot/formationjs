import * as fs from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import { encodingOf } from "@formationjs/project";

import type { Attempt } from "./cause.js";
import { attempt, codeOf, messageOf, sleep } from "./cause.js";

/**
 * Putting a set of files on disk, all or nothing as far as a file system
 * allows.
 *
 * Writing each file straight onto its destination, one after another, meant
 * that the first write to fail left everything before it replaced and
 * everything after it stale: a regenerated model beside an old repository,
 * which does not compile, and no record of which was which. So nothing is
 * written onto a destination here. Every file is first written whole under a
 * temporary name beside the one it will take, and only when all of those
 * writes have succeeded are they renamed into place, one rename each.
 *
 * What that buys: a full disk, a path that turns out to be a directory, a
 * read-only file or a missing permission all surface while the project is
 * still untouched, and the temporary files are removed again. What it cannot
 * buy is a set of renames that is itself atomic, which no file system offers.
 * A rename that fails part way (a file another program holds open) leaves the
 * earlier ones done, and the result says which, so the caller can record them.
 */

/** A file to put in place: where (absolute), and what. */
export type Staged = Readonly<{ destination: string; content: string }>;

export type Committed =
  | Readonly<{ kind: "committed" }>
  | Readonly<{
      kind: "failed";
      /** The path the file system refused. */
      destination: string;
      cause: string;
      /** Destinations already replaced when it stopped. Empty unless a rename failed part way. */
      replaced: readonly string[];
    }>;

/**
 * The file system calls a delivery makes. A parameter, so that a test can make
 * one of them fail at a chosen moment: a rename that fails half way through a
 * set cannot be arranged on a real disk in a way that holds on every platform.
 */
export type Disk = Pick<typeof fs, "access" | "mkdir" | "rename" | "rm" | "rmdir" | "writeFile">;

/** Beside its destination, so the rename never crosses a volume, and named for this process. */
const temporaryFor = (destination: string): string => `${destination}.${process.pid}.formation.tmp`;

// On Windows `mkdir` reports what it created as an extended-length path.
const plain = (path: string): string => resolve(path.startsWith("\\\\?\\") ? path.slice(4) : path);

// Windows paths name one directory in either case, and a drive letter arrives
// in whichever the caller typed.
const folded = (path: string): string => (process.platform === "win32" ? path.toLowerCase() : path);

/**
 * `from` and each directory above it, up to and including `top`. Only `from`
 * itself when `top` turns out not to be above it, so a path this cannot make
 * sense of is never a reason to walk towards the root.
 */
const upTo = (from: string, top: string): readonly string[] =>
  folded(from) === folded(top) ||
  dirname(from) === from ||
  !folded(from).startsWith(`${folded(top)}${sep}`)
    ? [from]
    : [from, ...upTo(dirname(from), top)];

/**
 * Removes the directories a `mkdir` created (`first` is what it returned: the
 * topmost new one), deepest first, stopping at the first that is not empty.
 * `rmdir`, never a recursive remove: only what is still empty goes.
 */
export const removeCreated = async (
  directory: string,
  first: string | undefined,
  disk: Pick<Disk, "rmdir"> = fs,
): Promise<void> => {
  if (first === undefined) return;

  await upTo(resolve(directory), plain(first)).reduce<Promise<boolean>>(
    async (previous, candidate) =>
      (await previous) &&
      disk.rmdir(candidate).then(
        () => true,
        () => false,
      ),
    Promise.resolve(true),
  );
};

// A rename onto a file that a virus scanner, an indexer or a sync client has
// open for a moment fails on Windows with one of these, and succeeds a few
// milliseconds later. Elsewhere they mean what they say, so nothing is retried.
const TRANSIENT: readonly string[] = ["EPERM", "EACCES", "EBUSY"];
const RETRY_AFTER: readonly number[] = process.platform === "win32" ? [20, 60, 180] : [];

const renamed = async (
  disk: Disk,
  from: string,
  to: string,
  waits: readonly number[] = RETRY_AFTER,
): Promise<Attempt<void>> => {
  const outcome = await attempt(() => disk.rename(from, to));
  const [wait, ...later] = waits;

  if (
    outcome.kind === "returned" ||
    wait === undefined ||
    !TRANSIENT.includes(codeOf(outcome.cause) ?? "")
  ) {
    return outcome;
  }

  await sleep(wait);
  return renamed(disk, from, to, later);
};

type Refusal = Readonly<{ destination: string; cause: string }>;

type Staging = Readonly<{
  /** Every temporary file a write was attempted for, complete or not. */
  temporaries: readonly string[];
  /** Each directory that had to be made, with what `mkdir` said it created. */
  made: readonly (readonly [directory: string, first: string])[];
  refusal?: Refusal;
}>;

const stage = (files: readonly Staged[], disk: Disk): Promise<Staging> =>
  // One after another, not all at once: the first failure is then the one
  // reported, and nothing is written after it.
  files.reduce<Promise<Staging>>(
    async (previous, file) => {
      const staging = await previous;

      if (staging.refusal !== undefined) return staging;

      const directory = dirname(file.destination);
      const temporary = temporaryFor(file.destination);
      const refused = (cause: unknown): Refusal => ({
        destination: file.destination,
        cause: messageOf(cause),
      });
      const created = await attempt(() => disk.mkdir(directory, { recursive: true }));

      if (created.kind === "threw") return { ...staging, refusal: refused(created.cause) };

      const made =
        created.value === undefined
          ? staging.made
          : [...staging.made, [directory, created.value] as const];
      // Asked now, while nothing has been replaced: a destination that cannot
      // be written to (read-only, most often) would otherwise only refuse at
      // its rename, with the files before it already in place.
      const writable = await attempt(() => disk.access(file.destination, fs.constants.W_OK));

      if (writable.kind === "threw" && codeOf(writable.cause) !== "ENOENT") {
        return { ...staging, made, refusal: refused(writable.cause) };
      }

      // A file that begins by naming its interpreter is one to be run, and a
      // new project's `./gradlew` has to run as it was written. Windows has no
      // such bit, and nothing here is lost by asking for it there.
      const written = await attempt(() =>
        disk.writeFile(temporary, file.content, {
          encoding: encodingOf(file.destination),
          ...(file.content.startsWith("#!") ? { mode: 0o755 } : {}),
        }),
      );

      return {
        temporaries: [...staging.temporaries, temporary],
        made,
        ...(written.kind === "threw" ? { refusal: refused(written.cause) } : {}),
      };
    },
    Promise.resolve({ temporaries: [], made: [] }),
  );

/** After a failure: no temporary file left behind, and no directory made for nothing. */
const discard = async (staging: Staging, disk: Disk): Promise<void> => {
  await Promise.all(
    staging.temporaries.map((temporary) => attempt(() => disk.rm(temporary, { force: true }))),
  );
  await [...staging.made].reverse().reduce<Promise<void>>(async (previous, [directory, first]) => {
    await previous;
    await removeCreated(directory, first, disk);
  }, Promise.resolve());
};

type Renaming = Readonly<{ replaced: readonly string[]; refusal?: Refusal }>;

export const commit = async (files: readonly Staged[], disk: Disk = fs): Promise<Committed> => {
  const staging = await stage(files, disk);

  if (staging.refusal !== undefined) {
    await discard(staging, disk);

    return { kind: "failed", ...staging.refusal, replaced: [] };
  }

  const renaming = await files.reduce<Promise<Renaming>>(
    async (previous, file) => {
      const progress = await previous;

      if (progress.refusal !== undefined) return progress;

      const moved = await renamed(disk, temporaryFor(file.destination), file.destination);

      return moved.kind === "returned"
        ? { replaced: [...progress.replaced, file.destination] }
        : {
            ...progress,
            refusal: { destination: file.destination, cause: messageOf(moved.cause) },
          };
    },
    Promise.resolve({ replaced: [] }),
  );

  if (renaming.refusal === undefined) return { kind: "committed" };

  // The temporaries not yet renamed, the failed one included. Those already
  // renamed are gone under that name, which `force` shrugs at.
  await discard(staging, disk);

  return { kind: "failed", ...renaming.refusal, replaced: renaming.replaced };
};
