import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";

import { codeOf, messageOf } from "./cause.js";
import { foldersAbove, within } from "./write.js";

/**
 * What the disk has to be asked before a run removes anything.
 *
 * A manifest key is a string, and two strings can be one file. `src/Resources`
 * and `src/resources` are one directory on a disk that folds case, which is
 * every Windows disk and by default every macOS one, and two on a disk that
 * does not. `src/linked/model.ts` is a file in the project, or a file
 * anywhere at all if `src/linked` is a junction. A run that went by the
 * strings alone removed the files it had just reported as current, when a
 * config's `out` changed only in case, and removed a file outside the project
 * that a link inside it led to.
 *
 * So the disk is asked, and nothing is assumed about its kind. Folding case
 * in the comparison instead would have been a guess: right on Windows, and on
 * a case-sensitive disk it takes a real second folder for the first and
 * leaves it there for good. What tells one file from another is what the
 * file system itself goes by, which a name on any disk leads to: the device
 * it is on and its number there.
 *
 * The asking is kept apart from the deciding. Everything a decision needs is
 * looked at once (`surveyOf`), and the decisions are then functions of what
 * was seen, so they are tested against a disk that folds case and one that
 * does not without either being the disk the tests happen to run on.
 */

/** What is at a path, without following a link at its end. */
export type Seen =
  | Readonly<{ kind: "absent" }>
  /** A symbolic link or a junction: a name for somewhere else. */
  | Readonly<{ kind: "link" }>
  /** `identity` is the same for two paths exactly when they are one file. */
  | Readonly<{ kind: "file" | "directory"; identity: string }>
  /** It could not be looked at, which is not the same as nothing being there. */
  | Readonly<{ kind: "unknown"; cause: string }>;

/** A disk, as far as these questions go: what is at a manifest key. */
export type Look = (key: string) => Promise<Seen>;

/** What was seen at each key that was asked about. */
export type Survey = ReadonlyMap<string, Seen>;

/**
 * The real disk, with keys resolved from a project's root.
 *
 * `lstat`, so that a link at the end is seen as one and not as what it leads
 * to. Links before the end are followed, as they are by anything that then
 * opens or removes the path, which is why each directory on the way is asked
 * about by itself (`verdictOn`).
 */
export const lookFrom =
  (root: string): Look =>
  (key) => {
    const path = resolve(root, key);

    return lstat(path, { bigint: true }).then(
      async (stats): Promise<Seen> =>
        stats.isSymbolicLink()
          ? { kind: "link" }
          : {
              kind: stats.isDirectory() ? "directory" : "file",
              identity:
                // A file system that numbers nothing (some network shares)
                // says zero for every file, which would make them all one.
                // There the path with its links followed stands in.
                stats.ino === 0n
                  ? `at:${await realpath(path).catch(() => path)}`
                  : `${stats.dev}:${stats.ino}`,
            },
      (cause: unknown): Seen =>
        // A directory on the way that is not there, or is a file, leaves
        // nothing at the path as surely as a missing file does.
        codeOf(cause) === "ENOENT" || codeOf(cause) === "ENOTDIR"
          ? { kind: "absent" }
          : { kind: "unknown", cause: messageOf(cause) },
    );
  };

/** Each key looked at once, however many of the questions below ask about it. */
export const surveyOf = async (keys: readonly string[], look: Look): Promise<Survey> =>
  new Map(
    await Promise.all([...new Set(keys)].map(async (key) => [key, await look(key)] as const)),
  );

/** Every key that has to be seen to judge `candidates` and the folders they are in. */
export const keysToSee = (
  candidates: readonly string[],
  /** What this run writes, and the directories it names: compared with, never judged. */
  compared: readonly string[],
): readonly string[] => [...candidates.flatMap((key) => [key, ...foldersAbove(key)]), ...compared];

/** The identities of the keys among `keys` where a file or a directory was seen. */
export const identitiesOf = (keys: readonly string[], survey: Survey): ReadonlySet<string> =>
  new Set(
    keys.flatMap((key) => {
      const seen = survey.get(key);

      return seen?.kind === "file" || seen?.kind === "directory" ? [seen.identity] : [];
    }),
  );

export type Verdict =
  /** Nothing the disk says stands in the way. Whether it was edited is still to be asked. */
  | Readonly<{ kind: "removable" }>
  /** One file with something this run writes, under another spelling of its path. */
  | Readonly<{ kind: "same" }>
  /** In a directory nothing is removed from, under another spelling of its path. */
  | Readonly<{ kind: "apart" }>
  /** `through` is a link on the way there, or the file itself is one. */
  | Readonly<{ kind: "linked"; through: string }>
  /** Not a file at all: the record names a directory, which no run records. */
  | Readonly<{ kind: "directory" }>
  /** Something on the way could not be looked at. */
  | Readonly<{ kind: "unknown"; cause: string }>;

type Disks = Readonly<{
  survey: Survey;
  /** What this run writes, as the disk tells files apart. */
  written: ReadonlySet<string>;
  /** The directories nothing is removed from, likewise. */
  apart: ReadonlySet<string>;
}>;

/**
 * The directories on the way to `key` that must not be links: every one
 * from the project's root down, or, for a path beneath a directory the
 * config names (`from`), every one strictly beneath that directory.
 *
 * Not the named directory, and not what is above it. The config is the
 * person's own word for where their generated files are, and it is taken as
 * given, a link or not, exactly as the writes take it: `"out": "gen"` where
 * `gen` is a junction to a package beside the project is written through
 * on every run, and a run that then refused to remove through it left each
 * dropped resource there for good. What is above a named directory outside
 * the project is `..` and what it leads to, which a project reached
 * through a link (a temporary directory on macOS is) finds one in every
 * time. Where the named directory really is, is asked apart, of the
 * resolved path (`staysInside`).
 */
const onTheWay = (key: string, from: string | undefined): readonly string[] =>
  foldersAbove(key).filter((directory) => from === undefined || within(from, directory));

/**
 * Whether a file the record says to remove may be, as far as the disk can
 * say. `key` is a path in a form formation records (`keyKind`), and `from`
 * is the directory the config names now that it is beneath, where there is
 * one (`namedTop`). As it is spelt it is where a run may remove. This asks
 * where it leads.
 *
 * The file itself first: if it is one this run writes, it is not an orphan
 * at all. It is the current file, recorded last time under a spelling the
 * config no longer uses, or by a path through a link that the config now
 * names the far end of, and there is nothing to say of it.
 *
 * Then from the top down, and the first thing in the way decides. A link
 * below what the config names is never gone through: it may lead out of the
 * project, and a file reached through one inside it is still not at the
 * path the record names. A directory that is the migrations directory or
 * formation's own, whatever it is called here, ends it as that directory's
 * own name would have.
 *
 * That last is asked of the directories on the way that are directories. A
 * link on the way that is taken as given, which a directory the config
 * names is, has no identity here to compare: it is a name for somewhere
 * else. So this is not the whole of what keeps a run out of those two
 * directories. `"out": "gen"` where `gen` is a junction to `migrations`
 * passed it, and a migration recorded as `gen/0001_create_tasks.sql` was
 * removed. Where a path really leads is asked of the path with every link
 * followed (`leadsInto`), by whoever removes, and that is the test no
 * shape of link gets round.
 *
 * A key that was not looked at is taken for one that could not be: nothing
 * is removed on the strength of a question nobody asked.
 */
export const verdictOn = (
  key: string,
  { survey, written, apart }: Disks,
  from?: string,
): Verdict => {
  const seenAt = (at: string): Seen =>
    survey.get(at) ?? { kind: "unknown", cause: "it was not looked at" };
  const seen = seenAt(key);

  if (seen.kind === "file" && written.has(seen.identity)) return { kind: "same" };

  const walked = onTheWay(key, from);
  const blocked = [...foldersAbove(key)].reverse().flatMap((directory): readonly Verdict[] => {
    const seen = seenAt(directory);

    // No `default`: a new answer from the disk has to be given a meaning here.
    switch (seen.kind) {
      case "link":
        return walked.includes(directory) ? [{ kind: "linked", through: directory }] : [];
      case "unknown":
        return walked.includes(directory) ? [{ kind: "unknown", cause: seen.cause }] : [];
      case "directory":
        // Asked of every directory above that is one, what holds a named
        // directory included. One that is a link has no identity to ask
        // of, and is answered for by the resolved path (see above).
        return apart.has(seen.identity) ? [{ kind: "apart" }] : [];
      case "file":
      case "absent":
        // Nothing can be beneath either, so the file is not there, and that
        // is found out where the file is read.
        return [];
    }
  })[0];

  if (blocked !== undefined) return blocked;

  switch (seen.kind) {
    case "link":
      return { kind: "linked", through: key };
    case "unknown":
      return { kind: "unknown", cause: seen.cause };
    case "file":
      return { kind: "removable" };
    case "directory":
      // It used to go on to be read as a file, which failed, and a failure
      // to read is tried again: a warning on every run, for ever.
      return { kind: "directory" };
    case "absent":
      // Nothing to compare, and reading it finds as much.
      return { kind: "removable" };
  }
};

/**
 * Whether a directory emptied by a run's removals may be removed, as far as
 * the disk can say. `kept` is the directories that never are, as the disk
 * tells them apart: the ones the config names now, every directory above
 * those, the project's root and the ones nothing is removed from.
 *
 * Only a directory that was looked at and seen to be one. Not a link, which
 * is a name for a directory somewhere else and was never formation's to
 * remove; not one reached through a link; and not one of `kept` under a
 * spelling the config no longer uses. `from` is as for `verdictOn`: the
 * directory the config names that this one is beneath, which is taken as
 * given. It is never itself removed, and that is settled before this is
 * asked (`emptiedBy`).
 */
export const mayRemoveFolder = (
  directory: string,
  survey: Survey,
  kept: ReadonlySet<string>,
  from?: string,
): boolean => {
  const seen = survey.get(directory);

  return (
    seen?.kind === "directory" &&
    !kept.has(seen.identity) &&
    onTheWay(directory, from).every((above) => survey.get(above)?.kind === "directory")
  );
};
