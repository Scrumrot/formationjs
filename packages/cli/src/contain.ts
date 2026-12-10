import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Whether a path stays inside a directory: the one question behind "nothing
 * leaves the project", asked in one place so that every caller means the same
 * thing by it.
 *
 * It is asked twice, because a path can leave in two ways. As it is *spelt*
 * (`../elsewhere`), which costs nothing to check and is the answer for almost
 * every path that climbs. And as it *leads*: a junction or a symbolic link
 * inside the directory is spelt like any other folder and points wherever it
 * likes, so `link/out` passed a check of the spelling alone and was written to
 * a directory somewhere else on the disk.
 */

/** As the two are spelt: `path` is `root`, or beneath it. Both absolute. */
const beneath = (root: string, path: string): boolean => {
  const climbed = relative(root, path);

  // The parent directory, or a path through it. Not anything that merely
  // starts with two dots: `..drafts/order.json` is a file inside the project.
  // Absolute is what `relative` answers across two drives, where no number of
  // `..` leads from one to the other.
  return climbed !== ".." && !climbed.startsWith(`..${sep}`) && !isAbsolute(climbed);
};

/**
 * Where a path really is: its nearest ancestor that exists, with every link in
 * it followed, and the part that does not exist yet put back on the end. The
 * nearest *existing* ancestor because the path asked about is usually one that
 * is about to be created, and the file system can only resolve what is there.
 *
 * `undefined` for a path through a link whose target is missing. Such a link
 * cannot be followed, so the path cannot be shown to stay anywhere, and the
 * honest answer to "is it inside?" is then no.
 */
const located = async (path: string): Promise<string | undefined> => {
  const real = await realpath(path).catch(() => undefined);

  if (real !== undefined) return real;

  const link = await lstat(path).catch(() => undefined);

  if (link?.isSymbolicLink() === true) return undefined;

  const parent = dirname(path);

  // The top of a drive that is not there: nothing above it to ask.
  if (parent === path) return path;

  const above = await located(parent);

  return above === undefined ? undefined : join(above, basename(path));
};

/**
 * Whether `path`, resolved from `root`, is `root` itself or somewhere beneath
 * it, both as written and once every link on the way has been followed.
 *
 * The root is followed too. A temporary directory is routinely reached
 * through a link (`/var` on macOS, a short `PROGRA~1` name on Windows), and
 * comparing a followed path with an unfollowed root would refuse everything.
 */
/**
 * Whether `path` leads to `directory` or to somewhere beneath it, once every
 * link in both has been followed, however either is spelt.
 *
 * Not `staysInside`, which also asks how the path is spelt and is for a path
 * that has to be kept in. This is for a directory that has to be kept out
 * of: a path that reaches the migrations directory through a junction is
 * spelt as being somewhere else altogether, and is in it all the same.
 *
 * A path that cannot be followed (through a link whose target is missing)
 * is answered yes. It is asked before something is removed, and what cannot
 * be shown to be elsewhere is not removed. A directory that cannot be
 * followed has nothing in it to protect.
 */
export const leadsInto = async (directory: string, path: string): Promise<boolean> => {
  const [realDirectory, realPath] = await Promise.all([
    located(resolve(directory)),
    located(resolve(path)),
  ]);

  return (
    realDirectory !== undefined && (realPath === undefined || beneath(realDirectory, realPath))
  );
};

export const staysInside = async (root: string, path: string): Promise<boolean> => {
  const from = resolve(root);
  const target = resolve(from, path);

  if (!beneath(from, target)) return false;

  const [realRoot, realTarget] = await Promise.all([located(from), located(target)]);

  return realRoot !== undefined && realTarget !== undefined && beneath(realRoot, realTarget);
};
