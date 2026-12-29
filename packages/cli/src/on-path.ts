import { constants, promises as fs } from "node:fs";
import { posix, win32 } from "node:path";

import { attempt } from "./cause.js";

/**
 * Where a program is, asked of the search path alone and never of a folder
 * the run is working in.
 *
 * formation starts two programs it does not carry, `git` and `rustfmt`, and
 * starts them in the project so that each reads the project's own settings.
 * Started by name, a program is found by whoever starts it, and on Windows
 * the folder it is started in is looked in before the search path: a
 * `git.exe` or a `rustfmt.exe` lying in a project ran in place of the real
 * one. A project's files are not all the user's own. A template writes some,
 * and so does whoever the repository was cloned from, so that is a program of
 * somebody else's choosing run by `formation upgrade` or `formation sync`.
 *
 * So the program is looked for here and started by its whole path, which
 * nothing searches for. Windows has a variable that stops the folder being
 * looked in (`NoDefaultCurrentDirectoryInExePath`), and it was tried: it
 * counts only where it is set for the process that does the starting, and a
 * tool that changes its own environment changes it for everything it starts.
 *
 * An entry of the search path that is no whole path is passed over for the
 * same reason, on every system: `.`, an empty entry and `bin` all mean a
 * folder under wherever the run happens to be.
 */

export type Looked = Readonly<{ kind: "found"; path: string }> | Readonly<{ kind: "absent" }>;

/** What the search goes by, given so that Windows' rules can be asked on any system. */
export type Surroundings = Readonly<{
  platform: NodeJS.Platform;
  /** The search path as the environment holds it. */
  path: string | undefined;
  /** Whether a whole path is a file that can be started. */
  isProgram: (candidate: string) => Promise<boolean>;
}>;

/**
 * The endings a started program may have on Windows, and these two only:
 * they are the ones Node itself tries for a name with none, so a program
 * found here is one that was found before. A `.cmd` cannot be started without
 * a shell.
 */
const WINDOWS_ENDINGS = [".exe", ".com"];

/** `C:\tools` and `\\server\share`. `\tools` is on whichever disk the run is on, and `C:tools` under wherever it is there. */
const WHOLE_ON_WINDOWS = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/;

/** An entry as Windows reads it: one in quotes may hold a semicolon, and is rare enough to take plainly. */
const unquoted = (entry: string): string => entry.replace(/^"(.*)"$/, "$1");

/** The folders of a search path that are whole paths, in its order. */
export const foldersOf = (
  path: string | undefined,
  platform: NodeJS.Platform,
): readonly string[] =>
  platform === "win32"
    ? (path ?? "")
        .split(win32.delimiter)
        .map(unquoted)
        .filter((entry) => WHOLE_ON_WINDOWS.test(entry))
    : (path ?? "").split(posix.delimiter).filter((entry) => posix.isAbsolute(entry));

/** Every whole path a program of this name could be at, in the order they are tried. */
export const candidatesFor = (
  name: string,
  path: string | undefined,
  platform: NodeJS.Platform,
): readonly string[] =>
  foldersOf(path, platform).flatMap((folder) =>
    platform === "win32"
      ? WINDOWS_ENDINGS.map((ending) => win32.join(folder, `${name}${ending}`))
      : [posix.join(folder, name)],
  );

/** The first place on the search path a program of this name is. One after another: the first found is the one. */
export const programOn = async (name: string, surroundings: Surroundings): Promise<Looked> => {
  const found = await candidatesFor(name, surroundings.path, surroundings.platform).reduce<
    Promise<string | undefined>
  >(
    (before, candidate) =>
      before.then(
        (path) =>
          path ?? surroundings.isProgram(candidate).then((is) => (is ? candidate : undefined)),
      ),
    Promise.resolve(undefined),
  );

  return found === undefined ? { kind: "absent" } : { kind: "found", path: found };
};

/** A file, and on a system that marks what may be run, one that is marked. Windows marks none. */
const isProgram = async (candidate: string): Promise<boolean> => {
  const stat = await attempt(() => fs.stat(candidate));
  const may =
    process.platform === "win32"
      ? { kind: "returned" as const }
      : await attempt(() => fs.access(candidate, constants.X_OK));

  return stat.kind === "returned" && stat.value.isFile() && may.kind === "returned";
};

/** Where a program is on this machine's search path, for this run. */
export const onPath = (name: string): Promise<Looked> =>
  programOn(name, { platform: process.platform, path: process.env["PATH"], isProgram });
