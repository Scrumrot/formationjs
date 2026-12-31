import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";

import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, ok } from "@formationjs/core";
import type { ProjectConfig, TemplateChoices, TemplateSource } from "@formationjs/project";
import {
  chooseOptions,
  compared,
  configFor,
  encodingOf,
  isModule,
  readTemplate,
  templateIds,
} from "@formationjs/project";
import { uiSelection } from "@formationjs/registry";

import { attempt, codeOf, messageOf } from "./cause.js";
import { staysInside } from "./contain.js";
import { NO_KEY, configWith, keyFlags, withPackages } from "./create-keys.js";
import type { DeliveredFile, TemplateOutcome } from "./deliver.js";
import { deliver, forget } from "./deliver.js";
import { formatFiles } from "./format.js";
import { javaNameProblem } from "./java.js";
import { exclusively } from "./lock.js";
import { speakingOf, withoutExample } from "./own-schemas.js";
import { onPath } from "./on-path.js";
import type { ProjectRunOptions } from "./project.js";
import {
  calledAs,
  claimedTwice,
  crateNameProblem,
  isTemplatePath,
  languageOf,
  missingConfig,
  readConfig,
  refusedCliRange,
  syncProject,
  templateFor,
  kitOnRecord,
  uiLabel,
  unparsedIn,
  variablesFor,
} from "./project.js";
import type { RunResult } from "./run.js";
import { deliveredRun, failedRun } from "./run.js";
import { THEME_MODULE, themePath } from "./theme.js";
import type { Step, TemplateFile } from "./upgrade-plan.js";
import {
  cliNamedAmong,
  cliRangeIn,
  jsonChanges,
  leavesOut,
  mergeJson,
  shownValue,
  stepFor,
  withCliRange,
  withSettled,
} from "./upgrade-plan.js";
import type { Manifest, TemplateRecord } from "./write.js";
import { fingerprintOf, keyKind, parseManifest } from "./write.js";

/**
 * `formation upgrade`: the template a project was created from, as this
 * version of formation has it, carried into the project.
 *
 * `sync` brings what is generated up to date and always has. What a template
 * gave a project (its entry point, how it finds out who is calling, its
 * deployment) was written once, so a fix to any of it reached the next
 * project and none of the ones already made.
 *
 * What is done with each file is decided in `upgrade-plan.ts`. Here is what
 * that needs of the world: the template read and formatted, the text both
 * sides started from, and something to merge with. The last two are the
 * project's own git. A project is committed soon after it is created, so the
 * text formation wrote is nearly always in its history, and the manifest's
 * hash says which text that is. Nothing is fetched, and a project with no git
 * is still brought up to date wherever nobody edited.
 */

export type UpgradeOptions = ProjectRunOptions &
  Readonly<{
    /**
     * The template to carry in: where the project's record does not say which
     * made it, and every time for one of somebody's own, whose directory is
     * not recorded.
     */
    template?: string;
    /** That `template` is another than the one on record, on purpose: the project goes by it from now on. */
    changeTemplate?: boolean;
    /**
     * A fresh project from the version this one was created with, as the
     * texts to merge from that its history does not hold. Each is only used
     * if it is, by its hash, what formation wrote here.
     */
    from?: string;
    /** This version of formation, for the record. */
    version?: string;
    /**
     * The range of `@formationjs/cli` the project is to depend on. Left out,
     * it keeps the one it has, whatever kind that is: the range is the
     * project's, and a `workspace:*` was once made a release's with no word
     * said.
     */
    cli?: string;
  }>;

const CLI = "@formationjs/cli";
const PACKAGE = "package.json";
const RECORDS = ".formation";
const MANIFEST = `${RECORDS}/manifest.json`;
/**
 * The template's text of each file that was merged, by path. The next upgrade
 * starts from it: after a merge no commit holds that text by itself. One JSON
 * file and not a folder of them, since a test runner looks in folders, hidden
 * ones too, and would run a kept copy of a test.
 *
 * Under the path of a copy (`asideOf`) it holds the text that copy was
 * written with: the template's side of a conflict the project has been shown
 * and has not settled yet. See `settledIn`. Here and not in the manifest,
 * since the text itself is what the next merge starts from once it is settled.
 */
const BASES = `${RECORDS}/merged-from.json`;
const COPIES = `${RECORDS}/upgrade`;
const COPY = ".new";
/** Where the template's version of a file that could not be merged is put. */
const asideOf = (key: string): string => `${COPIES}/${key}${COPY}`;

type Ran = Readonly<{ code: number; out: string }>;

/**
 * Git, run in the project. Not there, or not run, it answers -1.
 *
 * A folder that is a repository only by what is in it, with no `.git`, is told
 * to count as none. Its `config` is a file of the project like any other, a
 * template's perhaps, and can name a program that asking for the status runs.
 *
 * Started by its whole path (`on-path.ts`): by name, a `git.exe` lying in the
 * project was the one Windows started.
 */
const git = async (cwd: string, args: readonly string[]): Promise<Ran> => {
  const found = await onPath("git");

  return found.kind === "absent" ? { code: -1, out: "" } : gitAt(found.path, cwd, args);
};

const gitAt = (path: string, cwd: string, args: readonly string[]): Promise<Ran> =>
  new Promise((done) => {
    execFile(
      path,
      ["-c", "safe.bareRepository=explicit", ...args],
      { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (cause, out) => {
        const code = cause === null ? 0 : typeof cause.code === "number" ? cause.code : -1;

        done({ code, out });
      },
    );
  });

const textAt = async (path: string): Promise<string | undefined> => {
  const read = await attempt(() => fs.readFile(path, encodingOf(path)));

  if (read.kind === "returned") return read.value;
  // Only what is not there reads as absent: what may not be read is for the
  // run to stop at, before it takes a file for one it may create.
  if (codeOf(read.cause) === "ENOENT") return undefined;

  return Promise.reject(read.cause as Error);
};

/**
 * The files whose copy lies in the project, read off the folder of copies and
 * not off the template. A file the template no longer has left its copy there
 * all the same: the run that let the file go named the copy, said that every
 * upgrade would, and none did.
 *
 * No link in it is followed: what is behind one is not where a copy was put.
 */
const copiesIn = async (cwd: string, under = ""): Promise<readonly string[]> => {
  const read = await attempt(() => fs.readdir(join(cwd, COPIES, under), { withFileTypes: true }));

  // As for a file (`textAt`): not there is none, and one that may not be read
  // is for the run to stop at.
  if (read.kind === "threw") {
    return codeOf(read.cause) === "ENOENT" ? [] : Promise.reject(read.cause as Error);
  }

  const found = await Promise.all(
    read.value.map((entry) => {
      const path = posix.join(under, entry.name);

      return entry.isDirectory()
        ? copiesIn(cwd, path)
        : entry.isFile() && path.endsWith(COPY)
          ? [path.slice(0, -COPY.length)]
          : [];
    }),
  );

  return found.flat();
};

/**
 * The commits that changed a file, newest first, with those of every branch
 * that was merged. Git leaves such a branch out where the merge came to the
 * same file as before it. That is what a pull request does that adds a copy,
 * deletes it once it was dealt with, and is merged: no commit had ever had the
 * copy, by what git answered, and in every clone a settled conflict was open.
 */
const commitsOf = async (cwd: string, key: string): Promise<readonly string[]> => {
  const log = await git(cwd, ["log", "--full-history", "--format=%H", "--", key]);

  return log.code === 0 ? log.out.split("\n").filter(Boolean) : [];
};

/** The first of the revisions whose text of a file is the one recorded. */
const committedAs = async (
  cwd: string,
  key: string,
  recorded: string,
  revisions: readonly string[],
): Promise<string | undefined> => {
  const [revision, ...later] = revisions;

  if (revision === undefined) return undefined;

  // `cat-file` and not `show`: what is stored, with no filter run over it.
  const held = await git(cwd, ["cat-file", "blob", `${revision}:./${key}`]);

  return held.code === 0 && fingerprintOf(key, held.out) === recorded
    ? held.out
    : committedAs(cwd, key, recorded, later);
};

/** Where else than in the project's history the text of a file may be. */
type Started = Readonly<{ kept: Readonly<Record<string, string>>; from?: string }>;

/**
 * What both sides started from, if it can be found: kept by an earlier
 * upgrade, in the project somebody made again for it, or committed.
 */
const baseOf = async (
  cwd: string,
  key: string,
  recorded: string,
  { kept, from }: Started,
): Promise<string | undefined> => {
  const before = [kept[key], from === undefined ? undefined : await textAt(join(from, key))].find(
    (text) => text !== undefined && fingerprintOf(key, text) === recorded,
  );

  if (before !== undefined) return before;

  // Oldest first: the text is usually the one the project was created with.
  return committedAs(cwd, key, recorded, [...(await commitsOf(cwd, key))].reverse());
};

/** Whether the project's git passes a path over. Asked of git, and not read from a `.gitignore`: there may be several, one above the project and one that is only this machine's. */
const ignores = async (cwd: string, key: string): Promise<boolean> =>
  (await git(cwd, ["check-ignore", "-q", "--", key])).code === 0;

/**
 * What a checkout knows that no clone of it does: which copies an upgrade
 * wrote in it. Kept in the checkout's own git folder, which is the one place
 * that is in every checkout and in no commit.
 *
 * A copy is a file nobody is asked to commit, and the record of it
 * (`merged-from.json`) is one everybody is. So a clone may have the record and
 * no copy, and the same is on disk where somebody read the copy and deleted
 * it. Nothing committed tells the two apart: they are one commit. This does.
 */
type Checkout = Readonly<{
  /** The file it is kept in. */
  path: string;
  /** Where the project is in its repository, which may hold several. */
  place: string;
}>;

const WRITTEN_HERE = join("formation", "upgrade-copies.json");

/** Nothing where there is no git to ask, or one too old to say where its folder is. */
const checkoutOf = async (cwd: string): Promise<Checkout | undefined> => {
  const [folder, prefix] = await Promise.all([
    git(cwd, ["rev-parse", "--absolute-git-dir"]),
    git(cwd, ["rev-parse", "--show-prefix"]),
  ]);

  return folder.code === 0 && prefix.code === 0
    ? { path: join(folder.out.trim(), WRITTEN_HERE), place: prefix.out.trim() || "." }
    : undefined;
};

/** Every project's copies that were written in a checkout, by the project's place. Nothing where it cannot be read. */
const writtenIn = async (checkout: Checkout): Promise<Readonly<Record<string, unknown>>> => {
  // Not there, not to be read, or not JSON: all one, a checkout that says nothing.
  const read = await attempt(
    async () => JSON.parse(await fs.readFile(checkout.path, "utf8")) as unknown,
  );
  const held = read.kind === "returned" ? read.value : undefined;

  return typeof held === "object" && held !== null && !Array.isArray(held)
    ? (held as Readonly<Record<string, unknown>>)
    : {};
};

/**
 * Puts on the checkout's own record the copies a run wrote, each by its path
 * with the hash of its text, in place of the ones the last run did.
 *
 * Not being able to write it stops nothing: a copy with no note is one whose
 * going is not believed, and the cost of that is a conflict that is said again
 * until a commit has had its copy.
 */
const noteWritten = async (
  checkout: Checkout | undefined,
  copies: Readonly<Record<string, string>>,
): Promise<void> => {
  if (checkout === undefined) return;

  const before = await writtenIn(checkout);
  const others = Object.fromEntries(
    Object.entries(before).filter(([place]) => place !== checkout.place),
  );
  const after = Object.keys(copies).length === 0 ? others : { ...others, [checkout.place]: copies };

  // Also where there is no such file and nothing to put in one.
  if (JSON.stringify(after) === JSON.stringify(before)) return;

  await attempt(async () => {
    await fs.mkdir(dirname(checkout.path), { recursive: true });
    await fs.writeFile(checkout.path, `${JSON.stringify(after, null, 2)}\n`);
  });
};

/** What is known of the copies of earlier upgrades that are not there now. */
type Dealt = Readonly<{
  /** The conflicts the project has settled, each file with the template's text it was shown. */
  settled: Readonly<Record<string, string>>;
  /** The files whose copy is on record and, by all that can be asked, was never in this checkout. */
  neverHere: readonly string[];
}>;

/**
 * The conflicts of earlier upgrades the project has settled, each file with
 * the template's text it was shown.
 *
 * What says so is that the copy is gone, which is what the warning asks for
 * last. The file having changed would not do: to keep what one has is an
 * answer too. While the copy is there it is said again, whatever else was
 * done, and so is one with no record of having been shown.
 *
 * Gone has to mean deleted, and deleted here or in a checkout this one has
 * the commits of. A copy that was never committed is in no clone: the clone
 * took that for somebody having dealt with it, put the conflict on record as
 * settled, and the template's change was never spoken of again, also where
 * the copy still lay. So a copy that is not there counts only where it is
 * known to have been:
 *
 * - an upgrade wrote it in this checkout (`Checkout`), which holds where it
 *   was read and deleted before anything was committed;
 * - or a commit has it, with the text on record. With the text, since the
 *   path of a copy is the same for every conflict of one file;
 * - or there is no git to ask. A folder copied whole has its copies.
 *
 * Anywhere else it is not known, and the conflict is open: the run puts the
 * copy back and says so (`neverHere`). That is so once for a copy 0.8.0 wrote,
 * which left no note of it, where it was deleted before anything was committed.
 *
 * Where git ignores the copies and not the record of them, no commit has one
 * and every clone is without. There it never counts, and the run says why
 * (`copiesTold`). Where git ignores both, a clone has neither, and it is said.
 *
 * A file that is not there is left out: with a copy that is gone as well
 * nothing says which of the two was wanted.
 */
const settledIn = async (
  cwd: string,
  files: readonly TemplateFile[],
  kept: Readonly<Record<string, string>>,
  recordIgnored: boolean,
  /** The files whose copy is on disk. */
  lying: ReadonlySet<string>,
): Promise<Dealt> => {
  const gone = files.flatMap(({ key, existing }) => {
    const shown = kept[asideOf(key)];

    return shown === undefined || existing === undefined || lying.has(key)
      ? []
      : [{ key, aside: asideOf(key), shown }];
  });

  if (gone.length === 0) return { settled: {}, neverHere: [] };

  const checkout = await checkoutOf(cwd);
  const written =
    checkout === undefined ? {} : strings((await writtenIn(checkout))[checkout.place]);
  const asked = await Promise.all(
    gone.map(async ({ key, aside, shown }) => {
      if (!recordIgnored && (await ignores(cwd, aside)))
        return { key, shown, was: "ignored" as const };

      const recorded = fingerprintOf(aside, shown);

      if (checkout === undefined || written[aside] === recorded) {
        return { key, shown, was: "here" as const };
      }

      const committed = await committedAs(cwd, aside, recorded, await commitsOf(cwd, aside));

      return { key, shown, was: committed === undefined ? ("never" as const) : ("here" as const) };
    }),
  );

  return {
    settled: Object.fromEntries(
      asked.flatMap(({ key, shown, was }) => (was === "here" ? [[key, shown] as const] : [])),
    ),
    neverHere: asked.flatMap(({ key, was }) => (was === "never" ? [key] : [])),
  };
};

type Merged =
  | Readonly<{ kind: "merged"; content: string; kept: readonly string[] }>
  | Readonly<{ kind: "conflict" }>;

const parsed = (text: string): Parameters<typeof mergeJson>[0] => {
  try {
    return JSON.parse(text) as Parameters<typeof mergeJson>[0];
  } catch {
    return undefined;
  }
};

const unix = (text: string): string => text.replace(/\r\n/g, "\n");

/** The three texts merged by `git merge-file`, which works on files and not on a repository. */
const mergeText = async (base: string, mine: string, theirs: string): Promise<Merged> => {
  const folder = await fs.mkdtemp(join(tmpdir(), "formation-upgrade-"));
  const result = await attempt(async () => {
    await Promise.all([
      fs.writeFile(join(folder, "mine"), unix(mine)),
      fs.writeFile(join(folder, "base"), unix(base)),
      fs.writeFile(join(folder, "theirs"), unix(theirs)),
    ]);

    return git(folder, ["merge-file", "-p", "mine", "base", "theirs"]);
  });

  await fs.rm(folder, { recursive: true, force: true });

  // Any other code is a number of conflicts, or git failing.
  return result.kind === "returned" && result.value.code === 0
    ? {
        kind: "merged",
        content: mine.includes("\r\n") ? result.value.out.replace(/\n/g, "\r\n") : result.value.out,
        kept: [],
      }
    : { kind: "conflict" };
};

const merge = async (key: string, base: string, mine: string, theirs: string): Promise<Merged> => {
  const values = key.endsWith(".json") ? [base, mine, theirs].map(parsed) : [];

  // A `.json` that is not JSON (a tsconfig with comments) is text.
  if (values.length === 0 || values.includes(undefined)) return mergeText(base, mine, theirs);

  const { value, conflicts } = mergeJson(values[0], values[1], values[2]);

  return {
    kind: "merged",
    content: `${JSON.stringify(value, null, 2)}\n`,
    kept: conflicts.map((path) => path.join(".")),
  };
};

type Settled =
  | Exclude<Step, Readonly<{ kind: "both" }>>
  | Readonly<{
      kind: "merged";
      key: string;
      next: string;
      existing: string;
      content: string;
      kept: readonly string[];
    }>
  | Readonly<{
      kind: "unmerged";
      key: string;
      next: string;
      existing: string;
      why: string;
      lost?: true;
    }>;

/**
 * Whether a merge gave the project anything. One that did not is of a file
 * that already held what the template changed, or whose every change was kept
 * as it was here, and is not written again: a JSON file would only be laid
 * out another way.
 */
const gave = (step: Readonly<{ key: string; existing: string; content: string }>): boolean =>
  fingerprintOf(step.key, step.content) !== fingerprintOf(step.key, step.existing);

const settle = async (step: Step, cwd: string, started: Started): Promise<Settled> => {
  if (step.kind !== "both") return step;

  const { key, next, existing, recorded } = step;
  const base = await baseOf(cwd, key, recorded, started);

  if (base === undefined) {
    return {
      kind: "unmerged",
      key,
      next,
      existing,
      why: "it was edited here, and what formation first wrote is not at hand to merge from",
      lost: true,
    };
  }

  const merged = await merge(key, base, existing, next);

  return merged.kind === "merged"
    ? { kind: "merged", key, next, existing, content: merged.content, kept: merged.kept }
    : {
        kind: "unmerged",
        key,
        next,
        existing,
        why: "it was edited here in the same lines the template changed",
      };
};

/**
 * The `package.json` that names formation (`named`) with the range `--cli`
 * asked for, where the merge kept another. To a merge a range moved by hand is a change of the project's, and
 * is kept. The flag is the same person's later word on that one name, and it
 * was dropped for a warning that did not mention it.
 *
 * A `keep` is changed too: the run that dropped the flag had put the range
 * on record as the template's, so the next run given the same flag found
 * nothing new in the template and said nothing at all. As a `merged` step it
 * has to be committed first, and is reported, written and recorded like any
 * other merge.
 *
 * Every other kind is left. A file that is taken, or the same, has the range
 * from the template already, and one that is put beside is said to be as it
 * was, which has to stay true.
 */
const withRangeAsked = (
  step: Settled,
  asked: string,
  named: string,
  next: string | undefined,
): Settled => {
  if (step.key !== named || next === undefined) return step;
  if (step.kind !== "merged" && step.kind !== "keep") return step;

  const before = step.kind === "merged" ? step.content : step.existing;
  const moved = cliRangeIn(before) === asked ? undefined : withCliRange(before, asked);

  return moved === undefined
    ? step
    : {
        kind: "merged",
        key: step.key,
        next,
        existing: step.existing,
        content: moved.content,
        // What else both sides changed is still the project's, and still said.
        kept: step.kind === "merged" ? step.kept.filter((path) => path !== moved.at.join(".")) : [],
      };
};

/**
 * A file somebody made the template's own by hand while settling a conflict,
 * and that the template changed since: there is nothing of theirs in it, so
 * the plan takes the new text. To the delivery, which goes by the record on
 * disk, it is an edited file and would stop the run, so it goes the way a
 * merge does, and is one: of a side that changed nothing.
 */
const asMerge = (step: Settled, settled: Readonly<Record<string, string>>): Settled =>
  step.kind === "take" && step.existing !== undefined && settled[step.key] !== undefined
    ? {
        kind: "merged",
        key: step.key,
        next: step.next,
        existing: step.existing,
        content: step.next,
        kept: [],
      }
    : step;

/**
 * A schema of the config's that is read by running it, where the template has
 * changed it: it stays as it is, with the template's beside it.
 *
 * The run ends in a sync, which reads every schema. A template can be somebody
 * else's, and what it has just brought is there to be read before it is run.
 * One used to be run before that too, to ask whether it goes with the config
 * (`askedWith`), from a folder everybody on the machine may write in and so
 * with the `zod` that was to be found there.
 */
const leftUnrun = (step: Settled, modules: ReadonlySet<string>): Settled => {
  const brings = step.kind === "take" || (step.kind === "merged" && gave(step));

  return brings && step.existing !== undefined && modules.has(compared(step.key))
    ? {
        kind: "unmerged",
        key: step.key,
        next: step.next,
        existing: step.existing,
        why: "formation.config.json reads it as a schema and it is a module, which the sync of this run would run before anybody had read it",
      }
    : step;
};

/** A problem that stops the run before anything is written. */
const refused = (message: string): Outcome<never> =>
  failed([{ severity: "error", code: "project/upgrade-refused", message }]);

/**
 * The choices the project was created with, as far as each is still said. Two
 * are read from the config, and two from the record (`recorded`).
 *
 * `tests` is no key of the config. Nothing on record means the project has no
 * such files: said as `none`, and not left to a default another version may
 * have moved.
 *
 * `ui` is a key of the config and is not read from it. There it says what the
 * resources' components are drawn with, and somebody may change it on any day.
 * The files round them stay the kit's they were written for: read from the
 * config, a project made with one kit was given the other's a file at a time,
 * and lost the packages an entry it had edited still imported. Nothing on
 * record is the first kit the template offers.
 */
const choicesIn = (
  source: TemplateSource,
  config: ProjectConfig,
  recorded: Pick<TemplateRecord, "tests" | "ui">,
): Outcome<TemplateChoices> => {
  const { api, auth } = config.server;
  const { tests } = source.template.options;
  const chosen = chooseOptions(source.template, {
    ...(source.template.options.api === undefined || api === undefined ? {} : { api }),
    ...(source.template.options.auth === undefined || auth === undefined ? {} : { auth }),
    ...(recorded.ui === undefined ? {} : { ui: recorded.ui }),
    ...(tests === undefined || (recorded.tests === undefined && !tests.includes(NO_KEY))
      ? {}
      : { tests: recorded.tests ?? NO_KEY }),
  });

  return chosen.kind === "not-offered"
    ? refused(
        `The ${calledAs(source)} does not offer ${chosen.option} "${chosen.value}", which is what ${chosen.option === "tests" || chosen.option === "ui" ? "this project was created with" : "formation.config.json says"}. It offers: ${chosen.offered.join(", ")}.`,
      )
    : ok(chosen.choices);
};

/** The name a project was created with, read from its own manifest where no record says it. */
const nameIn = async (cwd: string): Promise<string> => {
  const [node, cargo] = await Promise.all([
    textAt(join(cwd, "package.json")),
    textAt(join(cwd, "Cargo.toml")),
  ]);
  const manifest = node === undefined ? undefined : parsed(node);
  const named =
    typeof manifest === "object" && manifest !== null && "name" in manifest
      ? manifest.name
      : /^\s*name\s*=\s*"([^"]+)"/m.exec(cargo ?? "")?.[1];

  return typeof named === "string" ? named : basename(resolve(cwd));
};

/** Which template the project's record says it came from. */
type Origin =
  | Readonly<{ kind: "built-in"; id: string }>
  /** One of somebody's own, by its label. A record made before 0.8.0 has none. */
  | Readonly<{ kind: "own"; label?: string }>
  /** No record: created before 0.4, or not from a template at all. */
  | Readonly<{ kind: "unknown" }>;

/** An id has been recorded for every template of formation's since there was a record, so none means somebody's own. */
const originIn = (record: TemplateRecord | undefined): Origin =>
  record === undefined
    ? { kind: "unknown" }
    : record.id !== undefined
      ? { kind: "built-in", id: record.id }
      : { kind: "own", ...(record.label === undefined ? {} : { label: record.label }) };

/** The template on record, in words. */
const originSaid = (origin: Exclude<Origin, Readonly<{ kind: "unknown" }>>): string =>
  origin.kind === "built-in"
    ? `formation's own ${origin.id} template`
    : origin.label === undefined
      ? "a template of your own (its label was not recorded before version 0.8)"
      : `a template of your own, "${origin.label}"`;

/** Whether a template is, by what the record holds, another than the one the project came from. */
const isAnother = (origin: Origin, source: TemplateSource): boolean => {
  const own = isTemplatePath(source.name);

  switch (origin.kind) {
    case "unknown":
      return false;
    case "built-in":
      return own || origin.id !== source.name;
    case "own":
      return !own || (origin.label !== undefined && origin.label !== source.template.label);
  }
};

const sourceFor = async (
  { template: stated, changeTemplate = false }: UpgradeOptions,
  origin: Origin,
  cwd: string,
): Promise<Outcome<TemplateSource>> => {
  if (stated === undefined && changeTemplate) {
    return refused(
      "--change-template has the project go by another template from now on, and --template says which: give both.",
    );
  }
  if (stated === undefined && origin.kind === "own") {
    return refused(
      `This project was created from ${originSaid(origin)}. Where that is differs from one machine to the next, so it is not recorded and is given each time: --template <its directory>.`,
    );
  }

  const named = stated ?? (origin.kind === "built-in" ? origin.id : undefined);

  if (named === undefined) {
    return refused(
      `Nothing here says which template this project was created from: it is recorded since version 0.4. Say which it was. One of formation's own is recorded then, and need not be said again: --template ${templateIds.join(", ")}. A template of your own is given by its directory, each time. An app brought in with "formation adopt" came from none, and "formation sync" is all it needs.`,
    );
  }

  const source = await templateFor(named, cwd);

  // Before anything is planned. A template that is not this project's reads as
  // one that dropped every file and has as many new ones, and all of that was
  // carried out: a mistyped path took a project's own files away.
  return source.kind === "failed" ||
    origin.kind === "unknown" ||
    changeTemplate ||
    !isAnother(origin, source.value)
    ? source
    : refused(
        `This project was created from ${originSaid(origin)}, and --template names another: ${isTemplatePath(named) ? `"${source.value.template.label}" (${named})` : `formation's own ${named} template`}. Nothing was planned and nothing was written. Give the template it was created from. If the project is to go by this one from now on, or it is the same one under a new label, add --change-template: files only the old one had are then removed where nobody edited them, and the new one is put on record.`,
      );
};

const info = (message: string): Diagnostic => ({
  severity: "info",
  code: "project/upgraded",
  message,
});
const warning = (message: string): Diagnostic => ({
  severity: "warning",
  code: "project/upgrade-left",
  message,
});

/** One path a line, below the sentence they are about: a list of forty is read, and a line of forty is not. */
const below = (lines: readonly string[]): string => lines.map((line) => `\n  ${line}`).join("");

/**
 * A value of a flag, as a command to paste holds it. In double quotes unless
 * it is plain: `*` is a pattern to one shell and `^` an escape to another,
 * and both are ranges. It is read from a file of the checkout, so one with a
 * character that still means something inside the quotes is not put in a
 * command at all.
 */
const quoted = (value: string): string =>
  /^[\w./@:-]+$/.test(value)
    ? value
    : /^[\w./@:~^*<>=|#+, -]+$/.test(value)
      ? `"${value}"`
      : "<as it was>";

/** A range no registry answers: the package is in the same workspace, or in a folder. */
const inCheckout = (range: string): boolean => /^(workspace|file|link|portal):/.test(range);

/**
 * How to have the texts a merge needs, where the project never committed
 * them: the version that wrote them still can. It is for a person to run,
 * since it fetches that version.
 *
 * Every flag the project's record holds is in it. A text is used only if it
 * is, by its hash, what was written here, so one flag left out makes a file
 * that can never match: `--cli` was, and a project created with it was sent
 * to make a `package.json` that was not its own.
 *
 * `range` is what the project was created with, or for a record made before
 * that was kept, what it names now.
 *
 * `keys` is the flags for the three keys that are no template's choice
 * (`--data`, `--graphql`, `--mcp`), as the create put them on record. Unlike the
 * choices they are not read from the config as it is now: a key can be set
 * there at any time, and a flag for one that was set later made a
 * `package.json` with a package this project's first one never had. It also
 * sent somebody to type a flag at a version that has none: 0.7.0 refuses
 * both.
 */
const againWith = (
  manifest: Manifest,
  { origin, given, changed }: Readonly<{ origin: Origin; given: string; changed: boolean }>,
  choices: TemplateChoices,
  keys: readonly (readonly [string, string])[],
  range: string | undefined,
): string => {
  const { version, name, ui, starter } = manifest.template ?? {};
  // The template that wrote those texts, which is not the one given where the
  // project is being moved to another.
  const own = origin.kind === "own" || (origin.kind === "unknown" && isTemplatePath(given));
  const flags = [
    [
      "template",
      origin.kind === "built-in" ? origin.id : changed ? "<the directory of that one>" : given,
    ],
    // `--tests none`, and the kit where the record says none, are not said: each
    // is what leaving the flag out means, and the version the command is typed
    // at may have no such flag.
    ...Object.entries(choices).filter(
      ([option, choice]) =>
        !(option === "tests" && choice === NO_KEY) && !(option === "ui" && ui === undefined),
    ),
    ...keys,
    // From here, where the project keeps them: a README is of the first of them.
    ...(starter === undefined ? [] : [["resources", starter.schemas]]),
    ...(name === undefined ? [] : [["name", name]]),
    ...(range === undefined ? [] : [["cli", range]]),
  ]
    .map(([flag = "", value = ""]) => ` --${flag} ${quoted(value)}`)
    .join("");
  const make = `create ../as-created${flags}`;
  // A checkout carries the number of the release before it, and that release
  // may never have written what the checkout did.
  const by =
    range !== undefined && inCheckout(range)
      ? `with the formation that created this project, and say where. Its range for ${CLI} is ${range}, which no release answers, so that was likely a checkout of formation${version === undefined ? "" : ` (one that calls itself ${version})`}: in that checkout, as it was then and built, the command is packages/cli/dist/bin.js. Run from here: node <that checkout>/packages/cli/dist/bin.js ${make}`
      : `with the version that created this project, and say where: npx ${CLI}@${version === undefined ? "<that version>" : quoted(version)} ${make}`;
  const guessed =
    range !== undefined && manifest.template?.cli === undefined
      ? " The range after --cli is the one package.json has now: if that was changed since, give the one it was created with."
      : "";

  // A template of one's own is not recorded, so the upgrade has to be told it
  // again. And what formation's version says nothing of is the version of the
  // template: made from the one there is now, every file it changed differs
  // from what was written here, and those are the files this is about.
  const then = `formation upgrade --from ../as-created${isTemplatePath(given) || changed ? ` --template ${quoted(given)}` : ""}${changed ? " --change-template" : ""}`;
  const asItWas = own
    ? ` For the create, ${changed ? "--template has to be the template this project was created from, as it" : "the template has to be as it"} was when it last wrote this project's files: check out that commit of it. The version of formation says nothing of that.`
    : "";

  return `What formation first wrote is not in this project's git history, as when it was edited before its first commit. Make it again somewhere else ${by}, then ${then}.${asItWas} A text is only used if it is exactly what was written here.${guessed}`;
};

/**
 * What this run changes in a `package.json`, each name with what it was and
 * what it is. The one file of the template's that says what is installed and
 * run, and a merge of it is by name: nothing marks the place, and "merged"
 * alone left it to whoever read the diff to find that a range had moved.
 */
const packagesChanged = (steps: readonly Settled[]): readonly Diagnostic[] =>
  steps.flatMap((step) => {
    if (posix.basename(step.key) !== "package.json") return [];

    const after = step.kind === "take" ? step.next : step.kind === "merged" ? step.content : "";
    const before = step.kind === "take" || step.kind === "merged" ? step.existing : undefined;

    if (before === undefined) return [];

    const changes = jsonChanges(parsed(before), parsed(after));

    return changes.length === 0
      ? []
      : [
          info(
            `What changes in ${step.key}:${below(
              changes.map(({ at, from, to }) =>
                from === undefined
                  ? `${at.join(".")}: added, ${shownValue(to)}`
                  : to === undefined
                    ? `${at.join(".")}: removed, it was ${shownValue(from)}`
                    : `${at.join(".")}: ${shownValue(from, to)} is now ${shownValue(to, from)}`,
              ),
            )}`,
          ),
        ];
  });

/** What the `package.json` at `named` holds once a run is over, or nothing where the project has none. */
const packageAfter = (steps: readonly Settled[], named: string): string | undefined =>
  steps.flatMap((step) =>
    step.key !== named
      ? []
      : step.kind === "merged"
        ? [step.content]
        : step.kind === "take" || step.kind === "same"
          ? [step.next]
          : step.kind === "keep" || step.kind === "stranger" || step.kind === "unmerged"
            ? [step.existing]
            : [],
  )[0];

/**
 * The range is the project's and is kept, and below 1.0 that is a range the
 * next minor is not in: the `sync` the project runs is then the older
 * version's, and writes over what this one generated.
 *
 * Where the range is the one `--cli` asked for, it is not as it was, and a
 * line that moves it would undo what was asked: then only what follows from
 * it is said.
 */
const rangeLeft = (
  steps: readonly Settled[],
  version: string | undefined,
  asked: string | undefined,
  named: string,
): readonly Diagnostic[] => {
  const range = cliRangeIn(packageAfter(steps, named));
  // A crate's app has no such script, and names formation for one thing.
  const older =
    named === PACKAGE
      ? '"npm run sync" would write the generated files as the version it installs does'
      : "the app's run in a browser would read the project as the version it installs does";

  return range === undefined || version === undefined || !leavesOut(range, version)
    ? []
    : [
        warning(
          range === asked
            ? `${named} now asks for ${CLI} ${range}, as --cli said, which leaves out ${version}, the version this run was made with, so ${older}.`
            : `${named} asks for ${CLI} ${range}, which leaves out ${version}, the version this run was made with. The range is the project's, so it is as it was, and ${older}. To move it${named === PACKAGE ? "" : `, in ${dirname(named)}/`}: npm install --save-dev "${CLI}@^${version}".`,
        ),
      ];
};

/**
 * The texts the next upgrade starts from are in one file, which nothing else
 * of the project would miss. So a run that writes it says to commit it, and
 * says so louder where the project's git is told to pass it over: it is then
 * on one machine, and every merge after the next clone has nothing to start
 * from.
 */
const basesTold = (written: boolean, ignored: boolean): readonly Diagnostic[] =>
  !written
    ? []
    : ignored
      ? [
          warning(
            `${BASES} holds the template's text of each file that was merged or is in a copy beside it, which is what the next upgrade merges from, and this project's git ignores it. Take it out of the .gitignore that names it (a line after that one, "!${BASES}", or "!${RECORDS}/" where the folder is ignored) and commit it.`,
          ),
        ]
      : [
          info(
            `${BASES} holds the template's text of each file that was merged or is in a copy beside it, which is what the next upgrade merges from. Commit it with the rest.`,
          ),
        ];

/** That a copy cannot be told to have been dealt with, where git ignores the copies alone: see `settledIn`. */
const copiesTold = (ignored: boolean): readonly Diagnostic[] =>
  ignored
    ? [
        warning(
          `This project's git ignores ${RECORDS}/upgrade/, where the template's copies are put. A clone then has no copy whether or not anybody read it, so one that is gone does not count as dealt with, and every upgrade says the same again. Take the folder out of the .gitignore that names it.`,
        ),
      ]
    : [];

/**
 * The one thing a template's file can need that an upgrade cannot carry: a
 * key in the config, which is the project's and no template's.
 *
 * A template's entry point imports `./theme`, the module a sync writes from
 * `theme` under `web`, and writes only where the key is. A project created
 * before there was such a key has none, so the entry this run carried in
 * imports a module the sync that follows does not write. The config is not
 * changed for it (nothing here ever writes that file), so it is said, with
 * the line to add: an app that stopped compiling and a run that said nothing
 * of it would be the worst of the three.
 *
 * Said of the files this run wrote and of no others. One that already had
 * the import is the project's own business, and so is a project that took
 * the key out on purpose.
 */
const themeLeft = (
  steps: readonly Settled[],
  config: ProjectConfig,
  template: ProjectConfig,
): readonly Diagnostic[] => {
  const app = config.web?.app;

  if (app === undefined || config.web?.theme !== undefined) return [];

  const beside = posix.dirname(themePath(app));
  const importing = steps.flatMap((step) => {
    const text = step.kind === "take" ? step.next : step.kind === "merged" ? step.content : "";

    return posix.dirname(step.key) === beside && text.includes(`from "./${THEME_MODULE}"`)
      ? [step.key]
      : [];
  });

  return importing.length === 0
    ? []
    : [
        warning(
          `${importing.join(", ")} now ${importing.length === 1 ? "imports" : "import"} ./${THEME_MODULE}, the module formation writes from "theme" under "web" in formation.config.json, and this project's config has no such key: there is no such module, and the app does not compile until there is. Add "theme": ${JSON.stringify(template.web?.theme ?? {})} under "web" and run formation sync.`,
        ),
      ];
};

/**
 * That the config names another kit than the one the template's files are
 * written for, where it does. Nothing is wrong with that and nothing stops: the
 * key was changed by hand, and the upgrade is where somebody would look for the
 * rest of the app to follow it. Said on every run for as long as it is so.
 */
const kitApart = (config: ProjectConfig, { ui: frame }: TemplateChoices): readonly Diagnostic[] => {
  const named = config.web === undefined ? undefined : uiSelection(config.web.ui).id;

  return frame === undefined || named === undefined || named === frame
    ? []
    : [
        info(
          `formation.config.json names ${uiLabel(named)}, and this project was created with ${uiLabel(frame)}: the template's files stay ${uiLabel(frame)}'s, and what is written from the config (the resources' components, and the app's theme) is ${uiLabel(named)}'s.`,
        ),
      ];
};

/** What follows from leaving a copy where it is, and from deleting it. */
const UNTIL_DELETED =
  "Carry over what is wanted and delete that copy. While it is there every upgrade says this again.";

const toldOf = (
  steps: readonly Settled[],
  settled: Readonly<Record<string, string>>,
  again: string,
): readonly Diagnostic[] => {
  const merged = steps.flatMap((step) => (step.kind === "merged" ? [step] : []));
  const changed = merged.filter(gave);
  const held = merged.filter((step) => !gave(step) && step.kept.length === 0);
  const deleted = steps.flatMap((step) => (step.kind === "deleted" ? [step.key] : []));
  const released = steps.flatMap((step) => (step.kind === "release" ? [step.key] : []));
  const schemas = steps.flatMap((step) => (step.kind === "schema" ? [step.key] : []));
  // Once, by the run that puts it on record: from then on it is a file edited
  // here and nothing more.
  const dealtWith = steps.flatMap((step) =>
    step.kind === "keep" && settled[step.key] !== undefined ? [step.key] : [],
  );

  return [
    ...(changed.length === 0
      ? []
      : [
          info(
            `Edited here and changed in the template, and merged. A merge is of lines and not of meaning, so read each before it is committed:${below(changed.map(({ key }) => key))}`,
          ),
        ]),
    ...(held.length === 0
      ? []
      : [
          info(
            `Edited here and changed in the template, and what the template changed was in it already, so it is as it was:${below(held.map(({ key }) => key))}`,
          ),
        ]),
    ...packagesChanged(steps),
    ...merged.flatMap(({ key, kept }) =>
      kept.length === 0
        ? []
        : [
            warning(
              `${key}: ${kept.join(", ")} changed both here and in the template. What this project says was kept; compare it with the template's, which is in ${asideOf(key)}.`,
            ),
          ],
    ),
    ...steps.flatMap((step) =>
      step.kind === "unmerged"
        ? [
            warning(
              `${step.key} is as it was: ${step.why}. What the template has now is in ${asideOf(step.key)}. ${UNTIL_DELETED}`,
            ),
          ]
        : step.kind === "stranger"
          ? [
              warning(
                `${step.key} is new in the template, and this project has a file of that name already. It is as it was, and the template's is in ${asideOf(step.key)}. ${UNTIL_DELETED}`,
              ),
            ]
          : [],
    ),
    ...(steps.some((step) => step.kind === "unmerged" && step.lost === true) ? [info(again)] : []),
    ...(dealtWith.length === 0
      ? []
      : [
          info(
            `Settled here since an earlier upgrade: the template's copy was deleted, and the template has not changed the file again. It is as it was, and is not spoken of again until the template changes it:${below(dealtWith)}`,
          ),
        ]),
    ...(deleted.length === 0 ? [] : [info(`Deleted here, and not brought back:${below(deleted)}`)]),
    ...(released.length === 0
      ? []
      : [
          info(
            `No longer in the template, and edited here, so left in place, the project's own from now on:${below(released)}`,
          ),
        ]),
    ...(schemas.length === 0
      ? []
      : [
          info(
            `No longer in the template, and kept: formation.config.json reads a resource from ${schemas.length === 1 ? "it" : "each"}, and that is the project's to say. To let a resource go as well, take its entry out of the config, run formation sync, and delete the file:${below(schemas)}`,
          ),
        ]),
  ];
};

/** Whether a run puts the template's copy beside a file, or leaves the one that is there. */
const putsBeside = (step: Settled): boolean =>
  step.kind === "unmerged" ||
  step.kind === "stranger" ||
  (step.kind === "merged" && step.kept.length > 0);

/**
 * What a run says of the copies themselves, apart from the files they are of.
 *
 * One that the record has and this checkout never did (`settledIn`) is put
 * back by the step that finds the conflict open, and that step's warning reads
 * as if nothing had gone before. So the run says what it went by, and what
 * ends it: whoever dealt with the conflict in another checkout is otherwise
 * shown it again with no reason given, and so is every clone after this one.
 *
 * And one that lies there with nothing left to settle. "While the copy is
 * there every upgrade says so again" is what the README says, and it was not
 * so for a file that had come to hold what the template changed, nor for a
 * conflict another checkout had settled and this one pulled, nor for a
 * `package.json` whose own lines were kept, nor for a file the template no
 * longer has: no step looked for the copy. It is said, and never removed:
 * whether anybody has read it is not for a run to say.
 */
const copiesSaid = (
  steps: readonly Settled[],
  neverHere: readonly string[],
  lying: ReadonlySet<string>,
): readonly Diagnostic[] => {
  const beside = new Set(steps.filter(putsBeside).map(({ key }) => key));
  const back = neverHere.filter((key) => beside.has(key));

  return [
    ...(back.length === 0
      ? []
      : [
          info(
            `Still open, and the template's copy is put back beside each. The record has that copy, but no commit here has it and there is no note that an upgrade wrote it here (0.8.1 is the first to leave one), so nothing says it was read and deleted, which is what settles a conflict. A clone finds it so where ${BASES} was committed and the copy was not. Where it was dealt with already, delete the copy and run the upgrade once more, which puts that on record for every clone:${below(back)}`,
          ),
        ]),
    ...[...lying]
      .filter((key) => !beside.has(key))
      // In one order wherever it is run: a disk lists a folder as it likes.
      .sort()
      .map((key) =>
        warning(
          `${asideOf(key)} is the template's copy of ${key} from an earlier upgrade, and this one found nothing left to settle in that file. Once it has been read, delete it. While it is there every upgrade says this again.`,
        ),
      ),
  ];
};

/** What is written beside the template's own files, and what is recorded of them all. */
const carried = (
  steps: readonly Settled[],
  kept: Readonly<Record<string, string>>,
  settled: Readonly<Record<string, string>>,
): Readonly<{
  alongside: readonly GeneratedFile[];
  recorded: Readonly<Record<string, string>>;
}> => {
  const merged = steps.flatMap((step) => (step.kind === "merged" ? [step] : []));
  // A base is kept for as long as the file differs from it.
  const still = steps.flatMap((step) =>
    (step.kind === "keep" || step.kind === "unmerged") && kept[step.key] !== undefined
      ? [[step.key, kept[step.key] ?? ""] as const]
      : [],
  );
  // The template's text of each file it was put beside, until it is settled.
  const shown = steps.flatMap((step) =>
    step.kind === "unmerged" || step.kind === "stranger"
      ? [[asideOf(step.key), step.next] as const]
      : [],
  );
  const bases = Object.fromEntries(
    [...still, ...shown, ...merged.map(({ key, next }) => [key, next] as const)].sort(
      ([left], [right]) => (left < right ? -1 : 1),
    ),
  );

  return {
    alongside: [
      ...merged.filter(gave).map(({ key, content }) => ({ path: key, content })),
      ...steps.flatMap((step) =>
        step.kind === "unmerged" ||
        step.kind === "stranger" ||
        (step.kind === "merged" && step.kept.length > 0)
          ? [{ path: asideOf(step.key), content: step.next }]
          : [],
      ),
      ...(Object.keys(bases).length === 0 && Object.keys(kept).length === 0
        ? []
        : [{ path: BASES, content: `${JSON.stringify(bases, null, 2)}\n` }]),
    ],
    recorded: Object.fromEntries([
      ...merged.map(({ key, next }) => [key, fingerprintOf(key, next)] as const),
      ...steps.flatMap((step) => {
        const text = settled[step.key];

        return (step.kind === "keep" || step.kind === "unmerged") && text !== undefined
          ? [[step.key, fingerprintOf(step.key, text)] as const]
          : [];
      }),
    ]),
  };
};

/** What became of each file, for the run's own list of them. */
const outcomeOf = (step: Settled): TemplateOutcome | undefined => {
  switch (step.kind) {
    case "take":
      return step.existing === undefined ? "new" : "taken";
    case "same":
      return "same";
    case "merged":
      return step.kept.length > 0 ? "conflict" : gave(step) ? "merged" : "holds-it";
    case "unmerged":
    case "stranger":
      return "beside";
    case "keep":
      return "kept";
    // Not there when the run is over, or no file of the template's any more.
    case "deleted":
    case "drop":
    case "release":
    case "schema":
      return undefined;
  }
};

const strings = (value: unknown): Readonly<Record<string, string>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : {};

/** Of the files a merge would rewrite, the ones whose text is nowhere but on this disk. */
const uncommitted = async (cwd: string, keys: readonly string[]): Promise<readonly string[]> => {
  if (keys.length === 0) return [];

  const status = await git(cwd, ["status", "--porcelain", "-z", "--", ...keys]);

  // With no answer nothing is known to be committed.
  return status.code !== 0 ? keys : status.out === "" ? [] : keysIn(status.out, keys);
};

/** Git names a file from the repository's root, which is not always the project's. */
const keysIn = (status: string, keys: readonly string[]): readonly string[] => {
  const changed = status
    .split("\0")
    .filter(Boolean)
    .map((line) => line.slice(3));

  return keys.filter((key) => changed.some((path) => path === key || path.endsWith(`/${key}`)));
};

/** The files the config reads its resources from, each by its manifest key, with the config's own spelling. */
const schemasIn = (config: ProjectConfig, cwd: string): ReadonlyMap<string, string> =>
  new Map(
    config.resources.map(({ schema }) => [
      relative(cwd, resolve(cwd, schema)).split(sep).join("/"),
      schema,
    ]),
  );

/** The ones of them that are modules, each as a disk that ignores case compares its name. */
const modulesIn = (config: ProjectConfig, cwd: string): ReadonlySet<string> =>
  new Set(
    [...schemasIn({ ...config, resources: config.resources.filter(isModule) }, cwd).keys()].map(
      compared,
    ),
  );

/**
 * What a sync would do with the schemas as this run is about to leave them,
 * asked before it leaves them so.
 *
 * The run ends in a sync, and a schema the template changed is read by it. One
 * that does not go with this project's config (it points at a resource the
 * config does not have, or lost the field the config names as its key) failed
 * there, with the template's files already written, after a dry run that had
 * said all was well. So the new texts are read from a folder of their own
 * first, and what comes back names the project's file and not that one. They
 * are documents, every one: a module is not changed (`leftUnrun`).
 */
const askedWith = async (
  schemas: Readonly<Record<string, Readonly<{ spelt: string; content: string }>>>,
  force: boolean,
  cwd: string,
): Promise<RunResult> => {
  const folder = await fs.mkdtemp(join(tmpdir(), "formation-upgrade-"));
  const asked = await attempt(async () => {
    const placed = await Promise.all(
      Object.entries(schemas).map(async ([key, { spelt, content }], at) => {
        // By number, with its own ending, which says how it is read.
        const path = join(folder, `${at}${posix.extname(key)}`);

        await fs.writeFile(path, content);

        return { key, spelt, path };
      }),
    );
    const run = await syncProject(
      { force, dryRun: true },
      cwd,
      undefined,
      new Map(placed.map(({ spelt, path }) => [spelt, path])),
    );

    return {
      ...run,
      diagnostics: run.diagnostics.map((diagnostic) => {
        const from = placed.find(({ path }) => path === diagnostic.source);

        return from === undefined ? diagnostic : { ...diagnostic, source: join(cwd, from.key) };
      }),
    };
  });

  await fs.rm(folder, { recursive: true, force: true });

  return asked.kind === "returned" ? asked.value : Promise.reject(asked.cause as Error);
};

const upgradeProject = async (options: UpgradeOptions, cwd: string): Promise<RunResult> => {
  const named = basename(resolve(cwd));
  const identity = { command: "upgrade" as const, name: named };
  const config = await readConfig(cwd);

  if (config === undefined) return missingConfig("upgrade");
  if (config.kind === "failed") return failedRun(identity, "usage", config.diagnostics);

  const unranged = options.cli === undefined ? [] : refusedCliRange(options.cli);

  if (unranged.length > 0) return failedRun(identity, "usage", unranged);

  const manifest = parseManifest(await textAt(join(cwd, MANIFEST)));
  const origin = originIn(manifest.template);
  const source = await sourceFor(options, origin, cwd);

  if (source.kind === "failed") return failedRun(identity, "usage", source.diagnostics);

  const choices = choicesIn(source.value, config.value, manifest.template ?? {});

  if (choices.kind === "failed") return failedRun(identity, "usage", choices.diagnostics);

  const frame = choices.value.ui;
  const name = manifest.template?.name ?? (await nameIn(cwd));
  // At a create the name is typed, and checked there. Here it is read from a
  // file of the project, which somebody may have changed since, and a Rust or
  // a Java template has it between two quotes of a file that is a program's
  // settings (Cargo.toml, settings.gradle, application.properties). So it is
  // asked again, in the same words, before a template is read with it.
  const language = languageOf(config.value);
  const unusable =
    language === "rust"
      ? crateNameProblem(name)
      : language === "java"
        ? javaNameProblem(name)
        : undefined;

  if (unusable !== undefined) {
    return failedRun(identity, "usage", [
      {
        severity: "error",
        code: "project/name-invalid",
        message: `${JSON.stringify(name.length > 100 ? `${name.slice(0, 100)}...` : name)} cannot be this project's name: ${unusable}. It is read from ${manifest.template?.name === undefined ? "the project's own manifest, or its directory's name" : `"name" under "template" in ${MANIFEST}`}, and the template's files (${language === "rust" ? "Cargo.toml" : "settings.gradle"} among them) are written with it as it is. Put the project's name back there, then run upgrade again.`,
      },
    ]);
  }
  // With no range asked for, the template is written with the one the project
  // was, so that the line is the same on both sides of a merge and whatever
  // the project says there now is kept. No record of it, and it is the range
  // the project names; none there either, and it is what a create gives.
  const range = manifest.template?.cli ?? cliRangeIn(await textAt(join(cwd, PACKAGE)));
  const cli =
    options.cli ?? range ?? `^${manifest.template?.version ?? options.version ?? "0.0.0"}`;
  // A project that began with its own schemas has none of the template's, and its
  // files speak of its own resource. Read without this, an upgrade brought in the
  // schema of a task nobody asked for, and turned the README's examples back.
  const starter = manifest.template?.starter;
  const read = await readTemplate(
    source.value.root,
    {
      ...variablesFor(config.value, name, cli),
      // As the create wrote it, whatever kit the config names by now.
      ...(frame === undefined ? {} : { ui: uiLabel(frame) }),
    },
    choices.value,
    source.value.below,
    starter === undefined ? undefined : speakingOf(starter),
  );

  // Whose fault it is follows from whose template it is, as for a file that
  // does not parse below: a link or a name that leads out of the project, in
  // a template of somebody's own, is its author's to mend and no bug here.
  if (read.kind === "failed") {
    return failedRun(
      identity,
      isTemplatePath(source.value.name) ? "usage" : "bug",
      read.diagnostics,
    );
  }

  // Before anything is planned, since what is planned goes by these files.
  // Nobody had edited the project's config, so a template's was taken like
  // any other file, and the sync at the end of the same run went by it.
  const claimed = claimedTwice(source.value, read.value, []);

  if (claimed.length > 0) {
    return failedRun(identity, isTemplatePath(source.value.name) ? "usage" : "bug", claimed);
  }

  // As the create wrote them: with the package of each key it wrote the
  // config with listed. Without this the template's manifest would be one
  // package short of the one this project was created with, and the merge
  // below would take the package out as something the template had dropped.
  //
  // Which keys those were is on record, and is not read from the config as
  // it is now. A key set there since, with its package installed by hand, is
  // the project's own change: read as the template's, it made a file no
  // template had changed into a merge, with a warning that both sides had
  // changed a package, or with the package listed a second time. No record
  // is a project of 0.7.0 or earlier, which listed neither package.
  const keys = manifest.template?.keys;
  const packaged = withPackages(
    read.value,
    configWith(configFor(source.value.template, choices.value), keys ?? {}),
  ).files;
  const template =
    starter === undefined
      ? packaged
      : withoutExample(packaged, source.value.template.config.resources);

  // What is generated comes first, as a question: a project whose generated
  // files cannot be written again would be left with a template's new entry
  // point beside the old app module it no longer fits.
  const asked = await syncProject({ force: options.force, dryRun: true }, cwd, undefined);

  if (!asked.ok) return { ...asked, command: "upgrade" };

  const formatted = await formatFiles(
    template.map((file) => ({ file, destination: join(cwd, file.path) })),
    cwd,
  );

  if (formatted.kind === "unformattable") {
    // Every file here is the template's, so whose fault it is follows from
    // whose template it is.
    return failedRun(
      identity,
      isTemplatePath(source.value.name) ? "usage" : "bug",
      await unparsedIn(
        source.value,
        choices.value,
        new Set(template.map((file) => file.path)),
        formatted.unparsed,
      ),
    );
  }
  if (formatted.kind === "misconfigured") {
    return failedRun(identity, "usage", formatted.diagnostics);
  }

  const next = new Map(formatted.files.map(({ file, content }) => [file.path, content] as const));
  const naming =
    cliNamedAmong([...next].map(([path, content]) => ({ path, content })))?.path ?? PACKAGE;
  // The manifest is a file in a checkout, so a path in it is followed only in
  // the form formation records one in, and only to somewhere in the project.
  const before = (manifest.template?.files ?? []).filter(
    (key) => !next.has(key) && keyKind(key) === "inside" && !key.startsWith(`${RECORDS}/`),
  );
  const files = await Promise.all(
    [...next.keys(), ...before].map(async (key): Promise<TemplateFile> => {
      const [text, existing] = [next.get(key), await textAt(join(cwd, key))];

      return {
        key,
        ...(text === undefined ? {} : { next: text }),
        ...(existing === undefined ? {} : { existing }),
      };
    }),
  );
  const basesBefore = await textAt(join(cwd, BASES));
  const keptBefore = strings(parsed(basesBefore ?? "{}"));
  const recordIgnored = await ignores(cwd, BASES);
  // Read once, for the two that ask: a copy that is there keeps its conflict
  // open, and is itself something to say where no conflict is left. By name
  // for the template's files, however a disk spells or reaches one, and off
  // the folder for the copies of files it no longer has.
  const lying = new Set([
    ...(
      await Promise.all(
        files.map(async ({ key }) =>
          (await textAt(join(cwd, asideOf(key)))) === undefined ? [] : [key],
        ),
      )
    ).flat(),
    ...(await copiesIn(cwd)),
  ]);
  const { settled: dealtWith, neverHere } = await settledIn(
    cwd,
    files,
    keptBefore,
    recordIgnored,
    lying,
  );
  // From here on a conflict that was settled is a merge that was made: what
  // both sides start from is what the project was shown.
  const goingBy = withSettled(manifest, dealtWith);
  const kept = { ...keptBefore, ...dealtWith };
  const schemas = schemasIn(config.value, cwd);
  const modules = modulesIn(config.value, cwd);
  const settled = await Promise.all(
    files.flatMap((file) => {
      const step = stepFor(file, goingBy, new Set(schemas.keys()));

      return step === undefined
        ? []
        : [
            settle(step, cwd, {
              kept,
              ...(options.from === undefined ? {} : { from: resolve(cwd, options.from) }),
            }).then((done) => leftUnrun(asMerge(done, dealtWith), modules)),
          ];
    }),
  );
  const { cli: wanted } = options;
  const steps =
    wanted === undefined
      ? settled
      : settled.map((step) => withRangeAsked(step, wanted, naming, next.get(naming)));
  const atRisk = await uncommitted(
    cwd,
    steps.flatMap((step) => (step.kind === "merged" && gave(step) ? [step.key] : [])),
  );

  if (atRisk.length > 0) {
    return failedRun(
      identity,
      "usage",
      refusedDiagnostics(
        `${atRisk.join(", ")} would be merged with what the template has now, and ${atRisk.length === 1 ? "has" : "have"} changes that are not committed. Commit them first, so that a merge can be read as a change and undone. Nothing was written.`,
      ),
    );
  }

  const changing = Object.fromEntries(
    steps.flatMap((step) => {
      const spelt = schemas.get(step.key);
      const content =
        step.kind === "take" ? step.next : step.kind === "merged" ? step.content : undefined;

      return spelt === undefined || content === undefined
        ? []
        : [[step.key, { spelt, content }] as const];
    }),
  );
  const planned =
    Object.keys(changing).length === 0 ? asked : await askedWith(changing, options.force, cwd);

  if (!planned.ok) {
    return {
      ...planned,
      ...identity,
      diagnostics: [
        ...refusedDiagnostics(
          `What the template now has in ${Object.keys(changing).join(", ")} does not go with this project, so nothing was written. An upgrade does not change formation.config.json, and a schema that changed may need a change there first. What follows is what a sync would say.`,
        ),
        ...planned.diagnostics,
      ],
    };
  }

  const { alongside, recorded } = carried(steps, kept, dealtWith);
  const styled = await formatFiles(
    alongside
      .filter(({ path }) => path.endsWith(".json") && !path.startsWith(`${RECORDS}/`))
      .map((file) => ({ file, destination: join(cwd, file.path) })),
    cwd,
  );
  const layout = new Map(
    styled.kind === "formatted"
      ? styled.files.map(({ file, content }) => [file.path, content] as const)
      : [],
  );
  const bases = alongside.find(({ path }) => path === BASES)?.content;
  const basesHeld = bases !== undefined && Object.keys(strings(parsed(bases))).length > 0;
  const basesIgnored = basesHeld && recordIgnored;
  const besides = steps.flatMap((step) =>
    step.kind === "unmerged" || step.kind === "stranger" ? [asideOf(step.key)] : [],
  );
  const copiesIgnored =
    !recordIgnored &&
    (await Promise.all(besides.map((aside) => ignores(cwd, aside)))).some((passed) => passed);
  // Where a file was left for want of a merge, what it started from is still
  // what the older version wrote, and the record goes on saying which that
  // was: it is the one that can make the text again.
  const behind = steps.some((step) => step.kind === "unmerged");
  const version = behind ? manifest.template?.version : options.version;
  const packageBehind = steps.some((step) => step.kind === "unmerged" && step.key === naming);
  const recordedRange = packageBehind ? manifest.template?.cli : cliRangeIn(next.get(naming));
  const delivery = await deliver({
    files: steps.flatMap((step) =>
      step.kind === "take" || step.kind === "same" ? [{ path: step.key, content: step.next }] : [],
    ),
    folder: cwd,
    cwd,
    force: false,
    dryRun: options.dryRun,
    alongside: alongside.map((file) => ({
      ...file,
      content: layout.get(file.path) ?? file.content,
    })),
    template: {
      // A directory is somewhere on this machine, and is said each time. What
      // the template calls itself is the same on every one.
      ...(isTemplatePath(source.value.name)
        ? { label: source.value.template.label }
        : { id: source.value.name }),
      ...(version === undefined ? {} : { version }),
      ...(recordedRange === undefined ? {} : { cli: recordedRange }),
      // Carried on, or the next upgrade would read the template without the
      // packages and take them out. Where there was no record, one is begun
      // once every file is this version's (`version` above moves on the
      // same condition): it says the files were written with none of the keys.
      ...(keys !== undefined ? { keys } : behind ? {} : { keys: {} }),
      ...(choices.value.tests === undefined || choices.value.tests === NO_KEY
        ? {}
        : { tests: choices.value.tests }),
      ...kitOnRecord(source.value.template, choices.value),
      ...(starter === undefined ? {} : { starter }),
      name,
      // With the files this run is about to remove: they are the template's
      // until they are gone, which is after the record is written. One that
      // cannot be removed, or a run that stops before it gets there, leaves
      // them on the list the next upgrade reads what to remove from. Left
      // out, as they were, such a file was warned of once and then never
      // looked at again.
      files: [...next.keys(), ...steps.flatMap((step) => (step.kind === "drop" ? [step.key] : []))],
      recorded,
    },
  });
  const said = [
    ...toldOf(
      steps,
      dealtWith,
      againWith(
        manifest,
        { origin, given: source.value.name, changed: isAnother(origin, source.value) },
        choices.value,
        keyFlags(keys, source.value.template.config),
        // Only where the template has the line: a project in Rust names no CLI,
        // but for its app's run in a browser.
        cliRangeIn(next.get(naming)) === undefined ? undefined : range,
      ),
    ),
    ...copiesSaid(steps, neverHere, lying),
    ...rangeLeft(steps, options.version, options.cli, naming),
    // Every time where git passes it over, and otherwise when it changed.
    ...basesTold(basesHeld && (basesIgnored || bases !== basesBefore), basesIgnored),
    ...copiesTold(copiesIgnored),
    ...themeLeft(steps, config.value, source.value.template.config),
    ...kitApart(config.value, choices.value),
  ];
  const written = deliveredRun(identity, delivery, said);

  if (!written.ok) return written;

  // The copies this run wrote, on the one record no clone has: see `Checkout`.
  // After they are written, so that a note is never of a copy that is not there.
  if (!options.dryRun) {
    await noteWritten(
      await checkoutOf(cwd),
      Object.fromEntries(
        steps.flatMap((step) =>
          step.kind === "unmerged" || step.kind === "stranger"
            ? [[asideOf(step.key), fingerprintOf(asideOf(step.key), step.next)] as const]
            : [],
        ),
      ),
    );
  }

  const dropped = await Promise.all(
    steps
      .flatMap((step) => (step.kind === "drop" ? [step.key] : []))
      .map(async (key) => {
        const path = join(cwd, key);
        const inside = await staysInside(cwd, path);
        const gone =
          options.dryRun || !inside ? undefined : await attempt(() => fs.rm(path, { force: true }));

        return { key, ok: inside && gone?.kind !== "threw" };
      }),
  );
  // Off the record with them, and off the template's list on it: the ones
  // that are gone, and the ones the template no longer has that somebody
  // edited, which are the project's own from here on. Not one that could not
  // be removed, which the next upgrade has to find on that list to try again
  // (the delivery above put it there). Before the sync, which reads the
  // record this leaves.
  if (!options.dryRun) {
    await forget(cwd, [
      ...dropped.filter((entry) => entry.ok).map(({ key }) => key),
      ...steps.flatMap((step) =>
        step.kind === "release" || step.kind === "schema" ? [step.key] : [],
      ),
    ]);
  }

  const { next: _next, ...synced } = options.dryRun
    ? planned
    : await syncProject({ force: options.force, dryRun: false }, cwd, undefined);
  const became = new Map(
    steps.flatMap((step) => {
      const outcome = outcomeOf(step);

      return outcome === undefined ? [] : [[step.key, outcome] as const];
    }),
  );
  const marked = (file: DeliveredFile): DeliveredFile => {
    const outcome = became.get(file.path);

    return outcome === undefined ? file : { ...file, upgraded: outcome };
  };

  const reported: readonly DeliveredFile[] = [
    ...written.files.map(marked),
    // The ones the delivery was not handed as the template's.
    ...steps.flatMap((step) =>
      step.kind === "merged" && gave(step)
        ? [
            marked({
              path: step.key,
              content: layout.get(step.key) ?? step.content,
              status: options.dryRun ? "planned" : "written",
            }),
          ]
        : step.kind === "merged" ||
            step.kind === "unmerged" ||
            step.kind === "stranger" ||
            step.kind === "keep"
          ? [marked({ path: step.key, content: step.existing, status: "unchanged" })]
          : [],
    ),
    ...dropped
      .filter((entry) => entry.ok)
      .map(({ key }) => ({ path: key, content: "", status: "removed" as const })),
    ...synced.files,
  ];

  return {
    ...synced,
    ...identity,
    name,
    stack: `${source.value.template.label} template`,
    files: reported,
    diagnostics: [
      ...written.diagnostics,
      ...dropped
        .filter((entry) => !entry.ok)
        .map(({ key }) =>
          warning(`${key} is no longer in the template and could not be removed. Delete it.`),
        ),
      ...synced.diagnostics,
    ],
    // What this did is somebody's to read before it is anything else. Where it
    // did nothing (a dry run, or all of it up to date) there is no diff to read
    // and nothing to install. Nor is there where package.json is as it was:
    // named whenever the template had one, the install was run to learn that
    // it had nothing to do.
    ...(options.dryRun || reported.every(({ status }) => status === "unchanged")
      ? {}
      : {
          next: [
            "git diff",
            ...(reported.some(
              ({ path, status }) => path === "package.json" && status !== "unchanged",
            )
              ? ["npm install"]
              : []),
          ],
        }),
  };
};

const refusedDiagnostics = (message: string): readonly Diagnostic[] => [
  { severity: "error", code: "project/upgrade-refused", message },
];

export const executeUpgrade = (
  options: UpgradeOptions,
  cwd: string = process.cwd(),
): Promise<RunResult> =>
  exclusively({ root: cwd, command: "upgrade", dryRun: options.dryRun }, async () => {
    const run = await attempt(() => upgradeProject(options, cwd));

    return run.kind === "returned"
      ? run.value
      : failedRun({ command: "upgrade" }, "io", [
          {
            severity: "error",
            code: "run/io",
            message: `The file system refused a file of this project. It said: ${messageOf(run.cause)}`,
          },
        ]);
  });
