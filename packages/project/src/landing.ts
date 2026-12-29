/**
 * Where a file of a template lands: the path it is written at in a project,
 * and whether that path is the project's to have.
 *
 * A template can be somebody else's, and the name of each file in it is
 * theirs to choose. The name is all that is asked here, before anything is
 * read or written, and on every system alike: a template is checked on one
 * machine and used on another, and a name that is harmless where it was
 * checked is not let through to the disk where it is not.
 *
 * A name is refused for one of two reasons. It is somewhere a template has
 * no business writing (`kept`): git's own record, where a file in `hooks` is
 * one git runs, or an install's packages. Or it is not the name of one place
 * inside the project (`outside`): the folder above, or a name some system
 * reads as another name than the one that is spelt. Counted among the second is
 * one name that a folder may have and a file may not (`landingOfFile`).
 */

/**
 * npm leaves `.gitignore` out of a published package (it is read as the
 * package's own ignore file), so a template cannot ship one under that name.
 * A leading underscore stands for the dot.
 *
 * Which is also how a name no folder can have comes to be written: `_.` is
 * `..`. So what is asked of a path below is asked of this one, the path as
 * it would be written, and not of the name in the template.
 */
export const published = (path: string): string =>
  path
    .split("/")
    .map((segment) => (segment.startsWith("_") ? `.${segment.slice(1)}` : segment))
    .join("/");

/** The folders of a project that no template writes into. */
export type Kept = ".git" | "node_modules";

const KEPT: readonly Kept[] = [".git", "node_modules"];

export type Landing =
  | Readonly<{ kind: "inside" }>
  /** In a folder that is kept from templates. `segment` is the name as it is spelt. */
  | Readonly<{ kind: "kept"; name: Kept; segment: string }>
  /** Not a name that a file or a folder of a template may have. `why` ends a sentence that begins with the name. */
  | Readonly<{ kind: "outside"; segment: string; why: string }>;

/**
 * Characters the older disk format of a Mac leaves out of a name when it
 * compares two, so that `.g`, one of these and `it` is the folder `.git`
 * there. They are the ones git itself looks for. Nobody can see them, which
 * is why they are escapes here.
 */
const LEFT_OUT = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;

/**
 * A name as a disk that ignores case compares it, or a whole path. Capitals
 * first and then small letters, so that a letter with a second small form (the
 * long s, whose capital is `S`) comes out as the plain one. A disk that keeps
 * case is asked the same: a project is moved between the two kinds.
 */
export const compared = (path: string): string =>
  path.replace(LEFT_OUT, "").toUpperCase().toLowerCase();

/**
 * Names Windows keeps for devices, which a file cannot have there with any
 * extension: `aux.ts` is the device `aux`. The last three digits are the
 * superscript ones, which it reads as digits.
 */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])$/i;

/**
 * The shape of the second name Windows gives a file whose own does not fit
 * eight characters and three: at most eight that end in `~` and digits, and
 * an extension of at most three. `git~1` is `.git` by that name, and
 * `node_m~1` is `node_modules`. Which file such a name is depends on what
 * else is in the folder, so no name of the shape is let through, whichever
 * file it would be today.
 */
const SHORT_NAME = /^(?=[^.]{2,8}(?:\.[^.]{0,3})?$)[^.]*~[0-9]+(?:\.|$)/;

const outside = (segment: string, why: string): Landing => ({ kind: "outside", segment, why });

const segmentLanding = (segment: string): Landing => {
  if (segment === "") {
    return outside(
      segment,
      "is no name at all: a path begins at the project and has a name between every two slashes",
    );
  }
  if (segment === "..") {
    return outside(
      segment,
      "is the folder above, so the file would be written outside the project",
    );
  }
  if (segment === ".") {
    return outside(
      segment,
      "is the folder it is in and not a name of its own, so the file would be at another path than the one recorded for it",
    );
  }
  if (segment.includes("\\")) {
    return outside(
      segment,
      "has a backslash in it, which Windows reads as the end of a folder's name: the file would be at one path there and at another everywhere else",
    );
  }
  if (segment.includes(":")) {
    return outside(
      segment,
      "has a colon in it, which Windows reads as a drive or as a hidden part of another file: of the folder .git, for one",
    );
  }
  if (segment.endsWith(".") || segment.endsWith(" ")) {
    return outside(
      segment,
      "ends in a dot or a space, which Windows leaves off a name: its programs would read another file than the one written",
    );
  }
  if (DEVICE.test((segment.split(".")[0] ?? "").trimEnd())) {
    return outside(
      segment,
      "is a name Windows keeps for a device, with any extension: no file can be written under it there",
    );
  }
  if (SHORT_NAME.test(segment)) {
    return outside(
      segment,
      'has the shape of the short name Windows also knows a file by ("git~1" is the folder .git), so it can be another file than the one it names',
    );
  }

  const name = KEPT.find((kept) => compared(segment) === kept);

  return name === undefined ? { kind: "inside" } : { kind: "kept", name, segment };
};

/**
 * Where a path lands, as it would be written: relative to the project, with
 * forward slashes. The first name that is not the project's to have decides,
 * since nothing after it is anywhere the project knows.
 */
export const landing = (path: string): Landing =>
  path
    .split("/")
    .map(segmentLanding)
    .find((lands) => lands.kind !== "inside") ?? { kind: "inside" };

/**
 * The same of a path a file is written at, which has one name more that is not
 * the project's to have.
 *
 * Git takes a folder for a repository by what is in it and not by its name: a
 * file `HEAD`, with the folders `objects` and `refs` beside it or named by it.
 * It then goes by the `config` there, which can name a program that a
 * `git status` runs. An upgrade asks for the status, so a template of four
 * text files had its program run by it. With no `HEAD` none of it is a
 * repository. A folder of that name is a folder.
 */
export const landingOfFile = (path: string): Landing => {
  const lands = landing(path);
  const name = path.split("/").at(-1) ?? "";

  return lands.kind === "inside" && compared(name) === "head"
    ? outside(
        name,
        'is the one git knows a repository by ("HEAD"), so git would go by a config beside it, which can name a program to run',
      )
    : lands;
};
