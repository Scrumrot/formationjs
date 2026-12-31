import * as fs from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import { encodingOf } from "@formationjs/project";

import { attempt, codeOf, messageOf } from "./cause.js";
import type { Disk } from "./commit.js";
import { commit } from "./commit.js";
import { leadsInto, staysInside } from "./contain.js";
import { unified } from "./diff.js";
import type { Unparsed } from "./format.js";
import { formatFiles } from "./format.js";
import type { Survey } from "./reach.js";
import {
  identitiesOf,
  keysToSee,
  lookFrom,
  mayRemoveFolder,
  surveyOf,
  verdictOn,
} from "./reach.js";
import type { Manifest, PendingFile, PruneScope, TemplateRecord } from "./write.js";
import {
  emptiedBy,
  fingerprintOf,
  foldersAbove,
  isUntouched,
  keyKind,
  namedTop,
  orphansOf,
  parseManifest,
  placeKind,
  planRemovals,
  planWrites,
  settleManifest,
  straysOf,
  within,
} from "./write.js";

/**
 * Getting generated files onto disk: format, check ownership, write.
 *
 * Everything a generator command does after its pipeline returns files is the
 * same whatever was generated, so it lives here once. The rules are the ones
 * `write.ts` decides and docs/plan.md §8 states: a file formation wrote and
 * nobody touched is regenerated silently, an edited one blocks the whole run
 * unless forced, and a blocked run writes nothing at all. How the files then
 * reach the disk, so that a run the file system refuses part way has not
 * half happened, is `commit.ts`.
 *
 * `generate.ts` still carries its own copy of the ownership and writing steps
 * for forms. It predates this module and was left alone while a parallel
 * branch was changing it; moving it onto `deliver` is the follow-up.
 */

/** Where formation keeps its own record of a project: the manifest, and the lock a run holds. */
export const RECORDS = ".formation";

const MANIFEST = join(RECORDS, "manifest.json");

type Read =
  | Readonly<{ kind: "read"; text: string | undefined }>
  | Readonly<{ kind: "refused"; cause: string }>;

/**
 * What is at a path, where "nothing" is an answer and "could not look" is not.
 *
 * Only a missing file reads as absent. A destination that is a directory, or
 * that may not be read, used to read as absent too, was planned as a file to
 * create, and then failed at the write with half the run already on disk.
 */
const readText = (path: string): Promise<Read> =>
  fs.readFile(path, encodingOf(path)).then(
    (text): Read => ({ kind: "read", text }),
    (cause: unknown): Read =>
      codeOf(cause) === "ENOENT"
        ? { kind: "read", text: undefined }
        : { kind: "refused", cause: messageOf(cause) },
  );

const posix = (path: string): string => path.split("\\").join("/");

/**
 * `written`: the content on disk changed. `unchanged`: it was already what
 * would have been written. `planned`: a dry run, so nothing was written, and
 * this is what would have been. `removed`: a file an earlier run generated
 * from the project's config and this one no longer does, deleted because
 * nobody had edited it, wherever in the project the earlier run put it, or
 * outside the project under a directory the config still names;
 * under a dry run, one that would be.
 */
export type FileStatus = "written" | "unchanged" | "planned" | "removed";

/**
 * What an upgrade did with a file of the template's, which its status does not
 * say: a file that was written may have been taken whole or merged, and one
 * that was not may hold the template's text or somebody's own.
 *
 * - `new`       the project had no such file, and has the template's now.
 * - `taken`     nobody had edited it, and it is the template's now.
 * - `same`      it already was what the template has.
 * - `merged`    edited here and changed there, and it holds both.
 * - `holds-it`  edited here, and what the template changed was in it already.
 * - `conflict`  merged but for what both sides changed, which is as it was here.
 * - `beside`    left as it was, with the template's put in `.formation/upgrade/`.
 * - `kept`      edited here, and the template has not changed it.
 */
export type TemplateOutcome =
  "new" | "taken" | "same" | "merged" | "holds-it" | "conflict" | "beside" | "kept";

export type DeliveredFile = Readonly<{
  /** Relative to `cwd`, forward slashes: the same spelling the manifest keys files by. */
  path: string;
  /**
   * As formatted: what is on disk, or under a dry run what would be. Empty
   * for a removed file, where that is nothing.
   */
  content: string;
  status: FileStatus;
  /** On a file of the template's, in an `upgrade`. A delivery never sets it. */
  upgraded?: TemplateOutcome;
  /**
   * The lines this file would lose and gain, as a unified diff without its
   * two file lines. Only on a file a run would write, and only where the run
   * was asked to show its changes (`--diff`): a delivery never sets it, and
   * `withChanges` in `shown.ts` does, after the run.
   */
  diff?: string;
}>;

/**
 * Where a change somebody made to a file formation writes belongs, since it
 * cannot stay in the file:
 *
 * - `drawn`       the file only draws a screen (`draws` on `GeneratedFile`).
 *                 How a screen is laid out and coloured is said in the config,
 *                 and a part of the project's own is a component beside it.
 * - `derived`     the file follows from the schema and the config: a handler,
 *                 a repository, a client, a validator, a hook. Its lines are
 *                 changed by changing those.
 * - `unrecorded`  formation has no record of writing the file at all. It was
 *                 there before, or the manifest was not committed with it.
 *
 * Which of the first two a file is comes from what generated it at this run,
 * and never from its name or from anything the project holds.
 */
export type Belongs = "drawn" | "derived" | "unrecorded";

/**
 * One file that stands in the way of a run, with what stands: the lines, and
 * where a change like them belongs.
 *
 * A refusal used to name the file and stop there. Whoever met it had a path
 * and one way on that the message offered, `--force`, which discards lines
 * it had not shown.
 */
export type Standing = Readonly<{
  /** Relative to `cwd`, forward slashes: the path as `edited` has it. */
  path: string;
  /**
   * What the file holds set against what this run would write, as a unified
   * diff without its two file lines: a line that begins "-" is formation's,
   * and one that begins "+" is the project's.
   */
  diff: string;
  belongs: Belongs;
  /**
   * formation's own text for the file is not what the manifest records, so
   * some of the lines may be formation's: a schema, the config or the version
   * changed since the file was written. False where there is no record to
   * hold the text against.
   */
  moved: boolean;
}>;

/**
 * What happened, as data. Nothing here prints: a person's terminal and an
 * agent's JSON document are two renderings of the same outcome, and the
 * caller picks which (see `run.ts`).
 */
export type Delivery =
  | Readonly<{
      kind: "delivered";
      files: readonly DeliveredFile[];
      /**
       * What the run has to say of files it no longer generates and did not
       * remove: warnings, and for one that was handed to the project on
       * purpose, a note.
       */
      diagnostics: readonly Diagnostic[];
      /**
       * Files that were there before, that formation had no record of writing,
       * and that `--force` replaced (under a dry run: would replace).
       */
      displaced: readonly string[];
    }>
  /** A file did not parse. See `FormattedFiles` for whose fault that is. Nothing was written. */
  | Readonly<{
      kind: "unformattable";
      diagnostics: readonly Diagnostic[];
      unparsed: readonly Unparsed[];
    }>
  /** The project's own Prettier configuration or plugins could not be used. Nothing was written. */
  | Readonly<{ kind: "misconfigured"; diagnostics: readonly Diagnostic[] }>
  /**
   * Files edited since formation wrote them stand in the way. Nothing was
   * written. `standing` says of each file in `edited`, in that order, what
   * stands.
   */
  | Readonly<{ kind: "blocked"; edited: readonly string[]; standing: readonly Standing[] }>
  /**
   * A confined run (`DeliverRequest.within`) had a file to write that leads
   * out of the directory it is confined to. Nothing was read or written.
   */
  | Readonly<{
      kind: "outside";
      /** Every file that leads out, relative to `cwd`. */
      paths: readonly string[];
      within: string;
    }>
  /**
   * The file system refused: a path that cannot be read, created, written or
   * replaced. Nothing formation or the schema did wrong.
   */
  | Readonly<{
      kind: "failed";
      /** The path it refused, relative to `cwd`. */
      path: string;
      cause: string;
      /**
       * Files already replaced when it stopped. Empty in every case but one:
       * a rename that failed after others had succeeded.
       */
      replaced: readonly string[];
    }>;

export type DeliverRequest = Readonly<{
  /** Files with paths relative to `folder`. More may go to a second folder: see `beside`. */
  files: readonly GeneratedFile[];
  /** Absolute directory the files are written into. */
  folder: string;
  /**
   * A second folder of the same run, and the files that go in it, their paths
   * relative to that folder: the web side of a resource whose routes are in
   * another language, which is written somewhere a folder of Rust is not.
   *
   * One delivery and not two, because it is one run. The files of both folders
   * are planned together, so one edited file in either blocks all of them and
   * `force` replaces it wherever it is; they are written together, recorded in
   * the one manifest, and reported in one list, the first folder's first.
   * Delivered one after the other, a run blocked in the second folder would
   * already have written the first, and "a blocked run writes nothing" would
   * be true of half of it.
   *
   * A project run does not pass it. `project.generated` names files by the
   * path they were handed over under, and two folders can each hold a file of
   * one name.
   */
  beside?: Readonly<{ folder: string; files: readonly GeneratedFile[] }>;
  cwd: string;
  force: boolean;
  dryRun: boolean;
  /**
   * A directory the run is confined to, when it is: what the MCP server
   * starts every run with, because there the checkout was not necessarily
   * written by whoever asked for the run.
   *
   * Nothing is written that does not resolve to somewhere inside it, every
   * link on the way followed, and nothing is removed that does not. Asked of
   * each file and not of the folders the run was given, which its caller has
   * already asked about: `src` is in the project, and `src/tasks` in it can
   * be a junction to anywhere. A run that asked only about `src` wrote a
   * resource's files through one, into a directory outside the one it was
   * confined to.
   */
  within?: string;
  /**
   * Files of the project's own that have to change together with this
   * delivery, paths relative to `cwd`. Written as given: not formatted, never
   * held to the ownership rule, not recorded in the manifest, and not reported
   * among the delivered files. `add` saves the config this way, so that a
   * config naming a resource and that resource's files arrive together or not
   * at all.
   */
  alongside?: readonly GeneratedFile[];
  /**
   * Set by a run that writes a template's files (`create`, `upgrade`): what
   * the manifest is to hold of it. `recorded` are fingerprints for files of
   * the template this delivery does not itself write, or writes as
   * `alongside`: a merged file is recorded as what the template had, which is
   * what the next upgrade starts from, and so still counts as edited.
   */
  template?: TemplateRecord & Readonly<{ recorded?: Readonly<Record<string, string>> }>;
  /** Set by a project run (`create`, `sync`, `add`). */
  project?: Readonly<{
    /**
     * Of `files`, by path, the ones generated from the project's config, the
     * migrations directory apart: what the next run answers for.
     */
    generated: readonly string[];
    /**
     * The directories the config names for what is generated from it, as
     * manifest keys. Recorded, so that a run after one of them moved knows
     * the old one was formation's to fill (see `Manifest.folders`). Left
     * out, they are `prune`'s; a run that removes nothing (`create`) has
     * no `prune` and says them here.
     */
    folders?: readonly string[];
    /**
     * The single files the config names by a key, each under a name for the
     * key, as manifest keys. Recorded (see `Manifest.named`), so that the
     * next run can tell the module a key used to name from everything else
     * it stops writing.
     */
    named?: Readonly<Record<string, string>>;
    /**
     * What the config's resources are called in this run, in its order.
     * Recorded (see `Manifest.resources`), so that a run by a release that
     * reads a name otherwise knows these were not read its way.
     */
    resources?: readonly string[];
    /**
     * Given, a file the last run generated from the config and this one does
     * not is removed, if nobody edited it, wherever in the project the last
     * run put it, and outside the project under a directory `prune.under`
     * names. Left out, nothing is removed.
     */
    prune?: PruneScope;
  }>;
}>;

/** A pending file, with the path it was handed over under: how a caller names the ones it generated. */
type Pending = PendingFile & Readonly<{ path: string }>;

const serialized = (manifest: Manifest): string => `${JSON.stringify(manifest, null, 2)}\n`;

const leftInPlace = (message: string): Diagnostic => ({
  severity: "warning",
  code: "run/left-in-place",
  message,
});

/**
 * What stands in the way in one file. Read off what the run already holds:
 * the text it would write, the text that is there, and the record. Nothing
 * is decided here. That the file blocks the run is `planWrites`'s to say.
 */
const standingIn = (file: PendingFile, draws: boolean, manifest: Manifest): Standing => {
  const recorded = manifest.files[file.key] !== undefined;

  return {
    path: file.key,
    diff: unified(file.content, file.existing ?? "").join("\n"),
    // No record comes first. A file formation never wrote is not a drawing
    // of formation's that somebody changed, whatever would be written there.
    belongs: !recorded ? "unrecorded" : draws ? "drawn" : "derived",
    // Asked as an edit is asked, so that a JSON file recorded by an older
    // version, by a hash of its text, is not said to have moved.
    moved: recorded && !isUntouched(file.key, file.content, manifest),
  };
};

/** "it is" or "they are", and the like: a sentence about one file or about several. */
const told = (count: number, one: string, several: string): string => (count === 1 ? one : several);

const NOTHING_SEEN: Survey = new Map();

/** How many paths a message names before it says how many more there are. */
const LISTED = 5;

/** Paths for a sentence: all of a few, and the first of many with a count of the rest. */
export const listed = (keys: readonly string[]): string =>
  keys.length > LISTED
    ? `${keys.slice(0, LISTED).join(", ")} and ${keys.length - LISTED} more`
    : keys.join(", ");

/**
 * Takes files off the record, for a run that removed them itself or handed
 * them to the project after its delivery was made (`upgrade`, for what a
 * template no longer has). Says nothing where there is no record, or none
 * that can be read or written: the files are gone either way, and the worst
 * that is left is what was there before this.
 *
 * Without it a file an upgrade removed stayed on record with what it had
 * held. When a later version of the template had the file again, a record
 * and no file read as "somebody deleted this", and it was never put back.
 */
export const forget = async (
  cwd: string,
  keys: readonly string[],
  disk: Disk = fs,
): Promise<void> => {
  const path = join(cwd, MANIFEST);
  const recorded = keys.length === 0 ? undefined : await readText(path);

  if (recorded?.kind !== "read" || recorded.text === undefined) return;

  const manifest = parseManifest(recorded.text);
  const kept = Object.fromEntries(
    Object.entries(manifest.files).filter(([key]) => !keys.includes(key)),
  );
  // Off the list of the template's files too. An upgrade keeps on it a file
  // it is about to remove, so that one it could not remove is found there by
  // the next run, and takes it off here once the file is gone.
  const template =
    manifest.template === undefined
      ? undefined
      : {
          ...manifest.template,
          files: manifest.template.files.filter((key) => !keys.includes(key)),
        };

  if (
    Object.keys(kept).length === Object.keys(manifest.files).length &&
    template?.files.length === manifest.template?.files.length
  ) {
    return;
  }

  await commit(
    [
      {
        destination: path,
        content: serialized({
          ...manifest,
          files: kept,
          ...(template === undefined ? {} : { template }),
        }),
      },
    ],
    disk,
  );
};

export const deliver = async (request: DeliverRequest, disk: Disk = fs): Promise<Delivery> => {
  const beside = request.beside;
  const formatted = await formatFiles(
    [
      ...request.files.map((file) => ({ file, destination: join(request.folder, file.path) })),
      // After the first folder's, and from here on files like any other: each
      // is known by where it goes, and nothing below asks which folder that is in.
      ...(beside === undefined
        ? []
        : beside.files.map((file) => ({ file, destination: join(beside.folder, file.path) }))),
    ],
    request.cwd,
  );

  if (formatted.kind !== "formatted") return formatted;

  const keyOf = (destination: string): string => posix(relative(request.cwd, destination));
  // And back. `resolve`, not `join`: a destination on another drive than the
  // project has an absolute path for a key, which `join` would bury under `cwd`.
  const atKey = (key: string): string => resolve(request.cwd, key);
  const manifestPath = join(request.cwd, MANIFEST);
  const confined = request.within;
  // Before any of them is so much as read: where each file this run would
  // write really is. The record is one of them, and so is whatever changes
  // with the delivery. Asked of a dry run too, which is how a caller finds
  // out what a run would do.
  const leading =
    confined === undefined
      ? []
      : await Promise.all(
          [
            ...formatted.files.map((entry) => entry.destination),
            ...(request.alongside ?? []).map((file) => join(request.cwd, file.path)),
            manifestPath,
          ].map(async (destination) => ({
            key: keyOf(destination),
            stays: await staysInside(confined, destination),
          })),
        );
  const astray = leading.filter(({ stays }) => !stays).map(({ key }) => key);

  if (confined !== undefined && astray.length > 0) {
    return { kind: "outside", paths: astray, within: confined };
  }

  const recorded = await readText(manifestPath);
  const looked = await Promise.all(
    formatted.files.map(async (entry) => ({
      entry,
      existing: await readText(entry.destination),
    })),
  );
  const unreadable = looked.flatMap(({ entry, existing }) =>
    existing.kind === "refused" ? [{ path: keyOf(entry.destination), cause: existing.cause }] : [],
  )[0];

  // Before anything is planned, let alone written: a destination that cannot
  // be read cannot be told apart from one somebody edited, and a manifest that
  // cannot be read says nothing about any of them.
  if (recorded.kind === "refused") {
    return { kind: "failed", path: posix(MANIFEST), cause: recorded.cause, replaced: [] };
  }
  if (unreadable !== undefined) return { kind: "failed", ...unreadable, replaced: [] };

  const pending: readonly Pending[] = looked.flatMap(({ entry, existing }) =>
    existing.kind === "read"
      ? [
          {
            key: keyOf(entry.destination),
            path: entry.file.path,
            content: entry.content,
            existing: existing.text,
          },
        ]
      : [],
  );
  const manifest = parseManifest(recorded.text);
  const plan = planWrites(pending, manifest, request.force);

  if (plan.kind === "blocked") {
    // The mark is on the file as it was handed over, which formatting keeps
    // beside the text it made of it.
    const drawing = new Set(
      formatted.files
        .filter((entry) => entry.file.draws === true)
        .map((entry) => keyOf(entry.destination)),
    );

    return {
      kind: "blocked",
      edited: plan.edited,
      // In the order of `edited`, which is the order the files were planned in.
      standing: pending
        .filter((file) => plan.edited.includes(file.key))
        .map((file) => standingIn(file, drawing.has(file.key), manifest)),
    };
  }

  // ---- What this run no longer generates --------------------------------------
  //
  // The manifest says which files those are, and a manifest is a file in a
  // checkout: merged, edited by hand, sent in a pull request. So it is
  // believed this far and no further. An entry is followed only if it is a
  // path in the project, or a path outside it under a directory this run's
  // config names (`out` under `server` or `web`), in the one form a run
  // records each in (`keyKind`, `outsideTop`). The disk is then asked where
  // that path leads (`reach.ts`), and nothing is removed that is one of this
  // run's own files under another name, that is in the migrations directory
  // or in formation's own (by whatever spelling or link it is reached: that
  // is asked of the resolved path), that is a directory, that is reached
  // through a link, or that does not resolve to somewhere inside the project
  // or inside a directory the config names. A confined run removes nothing outside the
  // directory it is confined to, whatever the config names and wherever a
  // link leads.
  //
  // A directory the config names is the one thing taken as given: a link or
  // not, in the project or not, as the writes of the same run take it. The
  // config is the person's own statement of where their generated files
  // live. So "reached through a link" is asked from the nearest named
  // directory down, that directory excluded, and from the project's root
  // for a file no named directory holds; and outside the project a
  // directory the manifest says the config used to name is not followed.
  //
  // What that leaves a manifest able to get removed is a file, inside the
  // project or under a directory the config names now (wherever that
  // directory is, and wherever it leads if it is a link), whose content is
  // exactly what the manifest records for it; and, once it is empty, a
  // directory in the project under one the config names or the manifest
  // says it named, or outside it strictly beneath one the config names now.
  // Never a named directory itself, and never a link. Anything not followed
  // is said, once, and dropped from the record.

  const asked = request.project?.prune;
  // Formation's own records are never a file "this run stopped producing",
  // whatever a manifest says of itself. Added here and not by the caller:
  // where they are kept is this module's to know.
  const prune: PruneScope | undefined =
    asked === undefined ? undefined : { ...asked, apart: [...asked.apart, RECORDS] };
  const produced = pending.map((file) => file.key);
  // What the record says this run stopped writing: the ones that are paths in
  // the project, and the ones no run acts on (`straysOf`).
  const candidates = prune === undefined ? [] : orphansOf(manifest, produced, prune);
  const current = prune?.under ?? [];
  const strays =
    prune === undefined ? { outside: [], malformed: [] } : straysOf(manifest, produced, current);
  // What is never removed, however it is spelt: the directories the config
  // names now, everything above them, the project's root (the empty key) and
  // the directories that are kept apart.
  const keptKeys = [...current, ...current.flatMap(foldersAbove), "", ...(prune?.apart ?? [])];
  // The disk is asked only when the record names something to ask about, so
  // a run with nothing to remove costs what it did.
  const survey =
    candidates.length === 0 && strays.outside.length === 0
      ? NOTHING_SEEN
      : await surveyOf(
          keysToSee(candidates, [...produced, ...keptKeys, ...strays.outside]),
          lookFrom(request.cwd),
        );
  // As the disk tells them apart, and not as they are spelt: this run's own
  // files, and the directories nothing is removed from.
  const ownFiles = identitiesOf(produced, survey);
  const setApart = identitiesOf(prune?.apart ?? [], survey);
  const verdicts = candidates.map((key) => ({
    key,
    verdict: verdictOn(key, { survey, written: ownFiles, apart: setApart }, namedTop(key, current)),
  }));
  // And once more by where the path resolves to, for each one nothing stood
  // in the way of: inside the project or inside a directory the config
  // names, as that directory resolves (a named `gen` that is a junction
  // holds what is under where it leads), and inside the directory the run is
  // confined to where it is. With no link below a named directory and a key
  // in a form that is followed, the first cannot fail, which is the reason
  // to ask it of the disk and not to conclude it. The second is what keeps a
  // confined run, which is what the MCP server starts, from removing under a
  // directory its config could not have named or through a link that leads
  // out of where it is confined.
  const roots = [
    request.cwd,
    ...current.filter((top) => top !== "" && placeKind(top) !== "malformed").map(atKey),
  ];
  const mayReach = async (path: string): Promise<boolean> =>
    (await Promise.all(roots.map((directory) => staysInside(directory, path)))).some(
      (stays) => stays,
    ) &&
    (confined === undefined || (await staysInside(confined, path)));
  // And whether it leads into a directory nothing is removed from, by the
  // path with every link followed. The identities above settle it for a
  // spelling and for a link below what the config names. They cannot for a
  // named directory that is itself a link, which is taken as given and has
  // no identity of its own: `"out": "gen"`, `gen` a junction to
  // `migrations`, and a migration recorded as `gen/0001_create_tasks.sql`
  // was removed with `migrations` still in the config. Asked of where the
  // path ends up, no shape of link gets round it.
  const keptApart = (prune?.apart ?? []).map(atKey);
  const setAside = async (path: string): Promise<boolean> =>
    (await Promise.all(keptApart.map((directory) => leadsInto(directory, path)))).some(
      (leads) => leads,
    );
  const located = await Promise.all(
    verdicts
      .filter(({ verdict }) => verdict.kind === "removable")
      .map(async ({ key }) => ({
        key,
        aside: await setAside(atKey(key)),
        inside: await mayReach(atKey(key)),
      })),
  );
  const led = located.filter(({ aside }) => aside).map(({ key }) => key);
  const beyond = located.filter(({ aside, inside }) => !aside && !inside).map(({ key }) => key);
  const reachable = located.filter(({ aside, inside }) => !aside && inside).map(({ key }) => key);
  // A file the config named by a key that is now gone from it, where the
  // caller said such a file is the project's to keep (`PruneScope.yielded`).
  const yielded = prune?.yielded ?? [];
  const recordedNames = manifest.named;
  const yieldedBy = (key: string): PruneScope["yielded"][number] | undefined =>
    recordedNames === undefined
      ? undefined
      : yielded.find((entry) => recordedNames[entry.name] === key);
  const present = (key: string): boolean => survey.get(key)?.kind === "file";
  const handed = reachable.filter((key) => yieldedBy(key) !== undefined && present(key));
  // And where the manifest was written before it recorded which file a key
  // named, which is every manifest an earlier version wrote: it cannot tell
  // that module from anything else this run stopped writing. So nothing
  // outside the directories the config names now is removed, as none was by
  // the version that wrote the record, and it is said once, as what it is.
  // It used to be said of each file that it was the module, which was false
  // of all of them but one, and of all of them in a project that never had
  // the key.
  const unrecorded =
    recordedNames === undefined && yielded.length > 0
      ? reachable.filter((key) => namedTop(key, current) === undefined && present(key))
      : [];
  const orphans = await Promise.all(
    reachable
      .filter((key) => !handed.includes(key) && !unrecorded.includes(key))
      .map(async (key) => ({ key, existing: await readText(atKey(key)) })),
  );
  // Named as files, and directories: no run records one among its files.
  const directories = verdicts
    .filter(({ verdict }) => verdict.kind === "directory")
    .map(({ key }) => key);
  const linked = verdicts.flatMap(({ key, verdict }) =>
    verdict.kind === "linked" ? [{ key, through: verdict.through }] : [],
  );
  // The current files, recorded under a spelling the config no longer uses.
  const same = verdicts.filter(({ verdict }) => verdict.kind === "same").map(({ key }) => key);
  const apart = [
    ...verdicts.filter(({ verdict }) => verdict.kind === "apart").map(({ key }) => key),
    ...led,
  ];
  const unseen = verdicts.flatMap(({ key, verdict }) =>
    verdict.kind === "unknown" ? [{ key, cause: verdict.cause }] : [],
  );
  // Outside the project, under no directory the config names now, and not
  // a file this run writes there itself under another spelling.
  const outside = strays.outside.filter((key) => {
    const seen = survey.get(key);

    return !(seen?.kind === "file" && ownFiles.has(seen.identity));
  });
  // Named by the directory the config had put them in, where the record or
  // the config says which that was: a label, and nothing is done by it.
  const directoryOf = (key: string): string =>
    [...(manifest.folders ?? []), ...current]
      .filter((top) => top !== "" && within(top, key))
      .sort((left, right) => right.length - left.length)[0] ?? posix(dirname(key));
  const outsideBy = [...new Set(outside.map(directoryOf))].map((directory) => ({
    directory,
    count: outside.filter((key) => directoryOf(key) === directory).length,
  }));
  // A dry run says what a run would do, and leaves the record as it is too.
  const dropping = request.dryRun ? "to be dropped from the record" : "dropped from the record";
  const notices: readonly Diagnostic[] = [
    ...(linked.length === 0
      ? []
      : [
          leftInPlace(
            // Never gone through, wherever it leads: a link inside the
            // project can point anywhere on the disk, and a file reached by
            // one is not at the path the record names.
            `formation no longer generates ${linked.map(({ key }) => key).join(", ")}, and ${[...new Set(linked.map(({ through }) => through))].join(", ")} on the way there ${told(new Set(linked.map(({ through }) => through)).size, "is a link", "are links")} (a symbolic link or a junction), which can lead anywhere. A run removes nothing through a link, so ${told(linked.length, "it is", "they are")} left in place and ${dropping}: the project's to keep or to delete.`,
          ),
        ]),
    ...(beyond.length === 0
      ? []
      : [
          leftInPlace(
            `formation no longer generates ${beyond.join(", ")}, and ${told(beyond.length, "it does", "they do")} not lead to somewhere inside the directory this run may write in. ${told(beyond.length, "It is", "They are")} left in place and ${dropping}: the project's to keep or to delete.`,
          ),
        ]),
    ...outsideBy.map(({ directory, count }) =>
      leftInPlace(
        `formation no longer generates ${count} ${told(count, "file", "files")} in ${directory}, which is outside this project and is not a directory the config names now. Outside the project a run removes only under a directory the config still names, so ${told(count, "it is", "they are")} left in place and ${dropping}: the project's to keep or to delete.`,
      ),
    ),
    ...(strays.malformed.length === 0
      ? []
      : [
          leftInPlace(
            // Quoted as JSON, so a backslash or a doubled slash reads as it
            // is written in the file the person is being sent to.
            `${posix(MANIFEST)} names ${strays.malformed.map((key) => JSON.stringify(key)).join(", ")} among the files generated from the config, and ${told(strays.malformed.length, "that is not a path", "those are not paths")} as formation records one (from the project's root, forward slashes, no "." or ".." and no empty part), so the file was edited or merged by hand. Nothing was removed for ${told(strays.malformed.length, "it", "them")}, and ${told(strays.malformed.length, "it is", "they are")} ${dropping}: if a generated file is left behind by this, it is the project's to delete.`,
          ),
        ]),
    ...(directories.length === 0
      ? []
      : [
          leftInPlace(
            `${posix(MANIFEST)} names ${directories.map((key) => JSON.stringify(key)).join(", ")} among the files generated from the config, and ${told(directories.length, "that is a directory", "those are directories")}. A run records files there and never a directory, so the file was edited or merged by hand. Nothing was removed for ${told(directories.length, "it", "them")}, and ${told(directories.length, "it is", "they are")} ${dropping}.`,
          ),
        ]),
    ...yielded
      .slice(0, unrecorded.length === 0 ? 0 : 1)
      .map((entry) => leftInPlace(entry.unrecorded(unrecorded.length, listed(unrecorded)))),
    ...handed.flatMap((key): readonly Diagnostic[] => {
      const entry = yieldedBy(key);

      return entry === undefined
        ? []
        : [{ severity: "info", code: "run/left-in-place", message: entry.said(key) }];
    }),
  ];
  // No longer in the record, whatever else became of them: each was either
  // said above, once, or is one of this run's own files under an old name.
  const dropped = [
    ...linked.map(({ key }) => key),
    ...beyond,
    ...same,
    ...apart,
    ...handed,
    ...unrecorded,
    ...directories,
    ...strays.outside,
    ...strays.malformed,
  ];
  const removals = planRemovals(
    orphans.flatMap((orphan) =>
      orphan.existing.kind === "read" ? [{ key: orphan.key, existing: orphan.existing.text }] : [],
    ),
    manifest,
  );
  const unchecked = [
    ...unseen,
    ...orphans.flatMap((orphan) =>
      orphan.existing.kind === "refused" ? [{ key: orphan.key, cause: orphan.existing.cause }] : [],
    ),
  ];
  const one = removals.edited.length === 1;
  const edited: readonly Diagnostic[] =
    removals.edited.length === 0
      ? []
      : [
          leftInPlace(
            // An edited file is somebody's work whether or not formation
            // still has a use for it, so it is never removed, forced or not.
            `formation no longer generates ${removals.edited.join(", ")}, and ${one ? "it was" : "they were"} edited after formation wrote ${one ? "it" : "them"}, so ${one ? "it is" : "they are"} left in place. ${one ? "It is" : "They are"} the project's to keep or to delete.`,
          ),
        ];
  const changed = (file: PendingFile): boolean =>
    !plan.unchanged.some((same) => same.key === file.key);
  const delivered = (
    status: "written" | "planned",
    gone: readonly string[],
    stuck: readonly Readonly<{ key: string; cause: string }>[],
  ): Delivery => ({
    kind: "delivered",
    // In the order the files were handed over, not grouped by what happened
    // to them, so a caller's list reads like the folder does.
    files: [
      ...pending.map((file) =>
        changed(file)
          ? { path: file.key, content: file.content, status }
          : {
              path: file.key,
              // What is on disk, which for a JSON file equal in value is the
              // project's own layout of it and not formation's.
              content: file.existing ?? file.content,
              status: "unchanged" as const,
            },
      ),
      ...gone.map((key) => ({ path: key, content: "", status: "removed" as const })),
    ],
    diagnostics: [
      ...edited,
      ...stuck.map(({ key, cause }) =>
        leftInPlace(
          `formation no longer generates ${key}. It could not be checked or removed, so it is left in place, and the next run will try again. The file system said: ${cause}`,
        ),
      ),
      ...notices,
    ],
    displaced: plan.displaced,
  });

  if (request.dryRun) return delivered("planned", removals.remove, unchecked);

  // ---- Writing ----------------------------------------------------------------

  const written = await commit(
    [
      // First, so that a set of renames that stops part way stops with a
      // config the next `sync` completes the project from, never with files
      // the config does not know about, which that `sync` would remove.
      ...(request.alongside ?? []).map((file) => ({
        destination: join(request.cwd, file.path),
        content: file.content,
      })),
      ...plan.writes.map((file) => ({
        destination: atKey(file.key),
        content: file.content,
      })),
    ],
    disk,
  );

  if (written.kind === "failed") {
    const replaced = written.replaced.map(keyOf);

    // The files that did get replaced are formation's as much as before, and
    // have to be recorded as such, or the next run takes what this one wrote
    // for somebody's edits. If the manifest cannot be written either there is
    // nothing more to try, and the delivery says what was replaced regardless.
    if (replaced.length > 0) {
      await commit(
        [
          {
            destination: manifestPath,
            content: serialized({
              ...manifest,
              files: {
                ...manifest.files,
                ...Object.fromEntries(
                  plan.writes
                    .filter((file) => replaced.includes(file.key))
                    .map((file) => [file.key, fingerprintOf(file.key, file.content)]),
                ),
              },
            }),
          },
        ],
        disk,
      );
    }

    return { kind: "failed", path: keyOf(written.destination), cause: written.cause, replaced };
  }

  // After the files that replace them, so the project never lacks both, and
  // before the manifest, which has to know which of them are really gone.
  const attempted = await Promise.all(
    removals.remove.map(async (key) => ({
      key,
      // `force`: one that vanished since it was read is as gone as one removed.
      outcome: await attempt(() => disk.rm(atKey(key), { force: true })),
    })),
  );
  const gone = attempted.flatMap(({ key, outcome }) => (outcome.kind === "returned" ? [key] : []));
  const stuck = [
    ...unchecked,
    ...attempted.flatMap(({ key, outcome }) =>
      outcome.kind === "threw" ? [{ key, cause: messageOf(outcome.cause) }] : [],
    ),
  ];

  // A removed resource's folder, once its files are gone, and a directory
  // the config used to name, once everything under it is. `rmdir` only takes
  // an empty directory, so each is tried and a refusal means it is in use.
  // Which are tried, and why never a directory the config names now or one
  // above what formation fills, is `emptiedBy`. Then the disk's own answer:
  // never a link, never through one, and never a directory that is one of
  // those under another spelling (`mayRemoveFolder`).
  //
  // Deepest first, and one at a time. A resource's folder holds another where
  // it has a form (`products/ProductForm`), and the outer one is empty only
  // once the inner one is gone. Tried all at once, the outer `rmdir` was
  // refused for the folder still in it, and a removed resource left an empty
  // folder of its name behind in a project that draws forms: nothing in it
  // to compile, and still there to be taken for a resource.
  const kept = identitiesOf(keptKeys, survey);
  const emptied = await Promise.all(
    (prune === undefined
      ? []
      : emptiedBy(gone, prune, manifest.folders ?? [], Object.values(manifest.named ?? {}))
    )
      .filter((directory) => mayRemoveFolder(directory, survey, kept, namedTop(directory, current)))
      .map(async (directory) => ({
        directory,
        // As for the files: where it resolves to, and not only how it is
        // spelt, and never into a directory nothing is removed from.
        inside: (await mayReach(atKey(directory))) && !(await setAside(atKey(directory))),
      })),
  );

  await emptied
    .filter(({ inside }) => inside)
    .map(({ directory }) => directory)
    .reduce<Promise<unknown>>(
      (before, directory) => before.then(() => attempt(() => disk.rmdir(atKey(directory)))),
      Promise.resolve(),
    );

  const origin = request.template;
  const generated = request.project?.generated;
  const folders = request.project?.folders ?? asked?.under;
  const settled = settleManifest(
    origin === undefined
      ? plan.manifest
      : {
          ...plan.manifest,
          files: { ...plan.manifest.files, ...origin.recorded },
          template: {
            ...(origin.id === undefined ? {} : { id: origin.id }),
            ...(origin.label === undefined ? {} : { label: origin.label }),
            ...(origin.version === undefined ? {} : { version: origin.version }),
            ...(origin.cli === undefined ? {} : { cli: origin.cli }),
            ...(origin.keys === undefined ? {} : { keys: origin.keys }),
            ...(origin.tests === undefined ? {} : { tests: origin.tests }),
            ...(origin.ui === undefined ? {} : { ui: origin.ui }),
            ...(origin.starter === undefined ? {} : { starter: origin.starter }),
            name: origin.name,
            files: origin.files,
          },
        },
    // No longer formation's: removed, already gone, or edited and so the
    // project's own from here on. One that could not be removed stays on
    // record, which is what makes the next run try again.
    [...gone, ...removals.gone, ...removals.edited, ...dropped],
    generated === undefined
      ? undefined
      : [
          ...pending.filter((file) => generated.includes(file.path)).map((file) => file.key),
          ...stuck.map(({ key }) => key),
        ],
    // What the config names now, for the run that finds it named otherwise.
    // A run of another kind says nothing, and the record stays as it was.
    request.project === undefined
      ? undefined
      : {
          ...(folders === undefined
            ? {}
            : {
                folders: [
                  ...folders,
                  // And a directory it named before, for as long as a file
                  // that could not be removed is still on record under it.
                  // The next run tries that file again, and has to know the
                  // directory for formation's when it succeeds.
                  ...(manifest.folders ?? []).filter(
                    (top) =>
                      keyKind(top) === "inside" &&
                      !folders.includes(top) &&
                      stuck.some(({ key }) => within(top, key)),
                  ),
                ],
              }),
          ...(request.project.named === undefined ? {} : { named: request.project.named }),
          ...(request.project.resources === undefined
            ? {}
            : { resources: request.project.resources }),
        },
  );
  const record = serialized(settled);
  // Last, and on its own: its content depends on what was removed. Until it
  // is written, a run that stops here leaves files identical to what the next
  // run generates, which that run reads as unchanged and records. Not written
  // at all when it would say what it already says, so a run with nothing to
  // do has nothing it can fail at.
  const saved = await commit(
    record === recorded.text ? [] : [{ destination: manifestPath, content: record }],
    disk,
  );

  if (saved.kind === "failed") {
    return {
      kind: "failed",
      path: keyOf(saved.destination),
      cause: saved.cause,
      replaced: plan.writes.map((file) => file.key),
    };
  }

  return delivered("written", gone, stuck);
};
