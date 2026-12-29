import { createHash } from "node:crypto";

import type { Starter } from "./own-schemas.js";
import { starterIn } from "./own-schemas.js";

/**
 * Deciding what may be written, kept apart from the writing.
 *
 * The ownership model is "generate once, then the file is yours" (docs/plan.md
 * §8). So a re-run has to tell a file it wrote and nobody touched (safe to
 * regenerate) from one a person has since edited (never clobbered without
 * `--force`). The manifest is how: it records a hash of what was last written
 * to each path. Everything here is pure — the caller supplies what is on disk
 * and performs the writes — so the rule can be tested without a filesystem.
 */

export type Manifest = Readonly<{
  version: 1;
  /**
   * Path (relative to the project root, forward slashes) → hash of what was
   * written there: of its text, or for a JSON file of the value it holds (see
   * `fingerprintOf`).
   */
  files: Readonly<Record<string, string>>;
  /**
   * The files the last project run (`create`, `sync`, `add`) generated from
   * the config, migrations apart. It is what lets the next run tell a file it
   * stopped producing from everything else the manifest records: a template's
   * own files, and what `generate` and `resource` wrote into the same
   * project. Absent until a project run has written the manifest.
   */
  fromConfig?: readonly string[];
  /**
   * The directories the config named, at that run, for what is generated from
   * it (`out` under `server`, `out` under `web`), as paths like the ones above.
   * A run after the config moved one of them finds here that the old one was
   * formation's to fill, and so its to remove once it is empty: a folder
   * above it was made by the project, and is not. One it named before stays
   * listed for as long as a file under it could not be removed, so that the
   * run that does remove the file still knows the directory. An entry that
   * is not a path in the project (`keyKind`) is not gone by. Absent in a
   * manifest written before this was recorded, and then no folder outside the
   * ones the config names now is removed.
   */
  folders?: readonly string[];
  /**
   * The single files the config named by a key at that run, each under a name
   * for the key (`server.app`, `web.app`), as paths like the ones above. It
   * is how a run tells the module an `app` used to name from every other
   * file it has stopped writing: that one may be handed to the project and
   * not removed, and its folder is the project's and never formation's to
   * clear. Absent in a manifest written before this was recorded.
   */
  named?: Readonly<Record<string, string>>;
  /**
   * What each resource of the config was called at that run, in the config's
   * order. Kept for the release that reads a name another way than the one
   * before it did: 0.8.1 stopped leaving a `Form` or a `Schema` off the end
   * of a name, and a project whose record has no such list was last written
   * by a release that left it off, so its `Consent` may be what this release
   * calls a `ConsentForm` (`renamedUnasked`). A record that has the list was
   * written by a release that reads names as 0.8.1 does, and whatever is
   * renamed in it since was renamed by somebody. Absent in a manifest written
   * before 0.8.1.
   */
  resources?: readonly string[];
  /**
   * The template the project was created from, for `upgrade`. Absent in a
   * project created before this was recorded, until an upgrade is told it.
   */
  template?: TemplateRecord;
}>;

export type TemplateRecord = Readonly<{
  /** One of formation's own, by id. Absent for a template of somebody's own, whose directory only they know. */
  id?: string;
  /**
   * What a template of somebody's own calls itself (`label` in its
   * manifest), where it is one. It is what tells the template a project came
   * from from another that is handed to an upgrade. Its directory is not
   * recorded: it differs by machine, and a path that is right on one is
   * another template, or none, on the next. Absent for one of formation's
   * own, and in a record made before 0.8.0.
   */
  label?: string;
  /**
   * The version of formation that wrote the template's files last, exactly.
   * It is what makes them again, for an upgrade that has to merge (`--from`).
   */
  version?: string;
  /**
   * The range of `@formationjs/cli` the template's `package.json` was written
   * with. What the project names now is the project's; this is what makes the
   * template's text again, and what an upgrade writes it with unless it is
   * told another. Absent where the template has no such line (a project in
   * Rust), and in a record made before this was kept.
   */
  cli?: string;
  /**
   * The three keys of a config that no template offers (`data` under `web`,
   * `graphql` and `mcp` under `server`), as the config had them when the
   * template's files were written: a create's flags, or what the template's
   * own config set. The first two each have a package the template's
   * `package.json` was then written with (`create-keys.ts`), so this says
   * which packages in that file were the template's doing. `mcp` has none,
   * and is kept so that the command that makes the first files again makes
   * the same config. An upgrade reads the template with these and with
   * no others: a key somebody set in the config since, and installed the
   * package for, is the project's.
   *
   * Empty where the files were written with neither. Absent in a record made
   * by 0.7.0 or earlier, which had no such flags and listed no such package,
   * so absent reads as neither.
   */
  keys?: TemplateKeys;
  /**
   * What runs the app in a browser, where the project was created with
   * something that does (`--tests`). It is the one choice of a template's
   * that no config holds, and an upgrade that did not find it here would take
   * the project's browser tests for files the template had dropped. Absent
   * where there is none, which is every record made before there was a flag.
   */
  tests?: string;
  /**
   * The kit the template's files were written for (`--ui`), where it is not
   * the first one the template offers. The config says a kit too, and it is
   * another thing: what the resources' components are drawn with, which the
   * project may change on any day. The files round them were written once, and
   * an upgrade that took their kit from the config would carry another kit's
   * into a project one at a time, among those it had edited. Absent where the
   * first is what they were written for, which is every record made before
   * there was a flag.
   */
  ui?: string;
  /**
   * What the template's files say of the resource the project began with, where that
   * was not the template's own example but schemas a create was given
   * (`--resources`). An upgrade reads the template without its example by this, and
   * would bring a task's schema into the project if it did not find it. Absent where
   * the project began with the example, which is every record made before 0.8.0.
   */
  starter?: Starter;
  /** The name the template's files were written with, which the project's package may have changed since. */
  name: string;
  /**
   * The template's files, as paths like the ones above, so that one a later
   * version no longer has is told from every other file on record.
   */
  files: readonly string[];
}>;

/** What `keys` of a template's record holds: see there. */
export type TemplateKeys = Readonly<{ data?: string; graphql?: string; mcp?: string }>;

export const emptyManifest: Manifest = { version: 1, files: {} };

export const hashOf = (content: string): string =>
  createHash("sha256").update(content).digest("hex");

const strings = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : undefined;

/** An object's members that are strings, by name, or nothing for what is not an object. */
const paths = (value: unknown): Readonly<Record<string, string>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : undefined;

const templateIn = (value: unknown): TemplateRecord | undefined => {
  if (typeof value !== "object" || value === null) return undefined;

  const { id, label, version, cli, keys, tests, ui, starter, name, files } = value as Readonly<
    Partial<Record<keyof TemplateRecord, unknown>>
  >;
  // Only the three names, and only as strings: anything else in there was not
  // written by formation, and is not passed on to a command line.
  const held = paths(keys);
  const begun = starterIn(paths(starter) ?? {});

  return typeof name === "string"
    ? {
        ...(typeof id === "string" ? { id } : {}),
        ...(typeof label === "string" ? { label } : {}),
        ...(typeof version === "string" ? { version } : {}),
        ...(typeof cli === "string" ? { cli } : {}),
        ...(held === undefined
          ? {}
          : {
              keys: {
                ...(held["data"] === undefined ? {} : { data: held["data"] }),
                ...(held["graphql"] === undefined ? {} : { graphql: held["graphql"] }),
                ...(held["mcp"] === undefined ? {} : { mcp: held["mcp"] }),
              },
            }),
        ...(typeof tests === "string" ? { tests } : {}),
        ...(typeof ui === "string" ? { ui } : {}),
        ...(begun === undefined ? {} : { starter: begun }),
        name,
        files: strings(files) ?? [],
      }
    : undefined;
};

/** A manifest read from disk is untrusted input: anything malformed reads as "no record". */
export const parseManifest = (text: string | undefined): Manifest => {
  if (text === undefined) return emptyManifest;

  try {
    const parsed = JSON.parse(text) as unknown;
    const record =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Readonly<{
            files?: unknown;
            fromConfig?: unknown;
            folders?: unknown;
            named?: unknown;
            resources?: unknown;
            template?: unknown;
          }>)
        : undefined;
    const files = record?.files;
    const fromConfig = strings(record?.fromConfig);
    const folders = strings(record?.folders);
    const named = paths(record?.named);
    const resources = strings(record?.resources);
    const template = templateIn(record?.template);

    return typeof files === "object" && files !== null
      ? {
          version: 1,
          // Checked to be an object, and `paths` reads one as this is read.
          files: paths(files) ?? {},
          ...(fromConfig === undefined ? {} : { fromConfig }),
          ...(folders === undefined ? {} : { folders }),
          ...(named === undefined ? {} : { named }),
          ...(resources === undefined ? {} : { resources }),
          ...(template === undefined ? {} : { template }),
        }
      : emptyManifest;
  } catch {
    return emptyManifest;
  }
};

// Line endings are normalized before hashing: git's autocrlf can rewrite a
// file's bytes on checkout without anyone having edited it.
const normalize = (content: string): string => content.replace(/\r\n/g, "\n");

/** The same value whatever order an object's keys were written in. */
const ordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(ordered)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
            .map(([name, member]) => [name, ordered(member)]),
        )
      : value;

/**
 * A JSON file's content as the value it holds, written one canonical way, or
 * `undefined` for anything else.
 *
 * A JSON file is data, and the same data can be laid out in many ways. A
 * formatter that reflows `migrations/snapshot.json` has changed its bytes and
 * nothing else, and a rule that read that as an edit blocked every later run
 * of a project whose formatter and formation disagreed about a line break. So
 * a JSON file is compared, and recorded, by the value it parses to.
 */
const valueOf = (key: string, content: string): string | undefined => {
  if (!key.endsWith(".json")) return undefined;

  try {
    return JSON.stringify(ordered(JSON.parse(content) as unknown));
  } catch {
    // A `.json` file that is not JSON (a tsconfig with comments) is compared
    // as text, like any other file.
    return undefined;
  }
};

/** What the manifest records for a file: a hash of its value if it is JSON, of its text if not. */
export const fingerprintOf = (key: string, content: string): string =>
  hashOf(valueOf(key, content) ?? normalize(content));

/** Whether what is on disk is what formation recorded writing there. */
export const isUntouched = (key: string, existing: string, manifest: Manifest): boolean => {
  const recorded = manifest.files[key];

  return (
    recorded !== undefined &&
    // The second test is the first again for every file but a JSON one. There
    // it accepts a manifest written before JSON files were recorded by value,
    // which holds a hash of their text.
    (recorded === fingerprintOf(key, existing) || recorded === hashOf(normalize(existing)))
  );
};

export type PendingFile = Readonly<{
  /** Manifest key: relative to the project root, forward slashes. */
  key: string;
  content: string;
  /** What is at that path now, or `undefined` when nothing is. */
  existing: string | undefined;
}>;

export type WritePlan =
  | Readonly<{
      kind: "ready";
      /** Files whose content will change on disk. */
      writes: readonly PendingFile[];
      /** Files already identical to what would be written. */
      unchanged: readonly PendingFile[];
      /**
       * Of `writes`, the files that were already there with no record of
       * formation having written them. Only `--force` gets them this far, and
       * a command whose `--force` was not prompted by a list of these files
       * (`create`) has to say which they were.
       */
      displaced: readonly string[];
      manifest: Manifest;
    }>
  /** Nothing is written: all-or-nothing, so a half-regenerated form never exists. */
  | Readonly<{ kind: "blocked"; edited: readonly string[] }>;

type Disposition = "create" | "unchanged" | "regenerate" | "edited";

/** The text differs and the value does not: a JSON file some formatter laid out its own way. */
const sameValue = (file: PendingFile, existing: string): boolean => {
  const value = valueOf(file.key, file.content);

  return value !== undefined && value === valueOf(file.key, existing);
};

const dispositionOf = (file: PendingFile, manifest: Manifest): Disposition =>
  file.existing === undefined
    ? "create"
    : // A file equal in value is left as it is. Rewriting it in formation's
      // layout would only be undone by the formatter that changed it, on
      // every run.
      //
      // And one that differs only in how its lines end, which is a checkout
      // on Windows where git writes them its own way (`normalize`). The
      // fingerprint has always read the two as one file, and this did not:
      // every run rewrote every file of such a checkout and said it had, and
      // a file with no record (a template's, at an upgrade that found it "the
      // same") stood in the way as somebody's edit.
      normalize(file.existing) === normalize(file.content) || sameValue(file, file.existing)
      ? "unchanged"
      : isUntouched(file.key, file.existing, manifest)
        ? "regenerate"
        : "edited";

export const planWrites = (
  files: readonly PendingFile[],
  manifest: Manifest,
  force: boolean,
): WritePlan => {
  const sorted = files.map((file) => ({ file, disposition: dispositionOf(file, manifest) }));
  const edited = sorted.filter((entry) => entry.disposition === "edited");

  if (edited.length > 0 && !force) {
    return { kind: "blocked", edited: edited.map((entry) => entry.file.key) };
  }

  return {
    kind: "ready",
    writes: sorted.filter((entry) => entry.disposition !== "unchanged").map((entry) => entry.file),
    unchanged: sorted
      .filter((entry) => entry.disposition === "unchanged")
      .map((entry) => entry.file),
    displaced: edited
      .map((entry) => entry.file.key)
      .filter((key) => manifest.files[key] === undefined),
    manifest: {
      ...manifest,
      files: {
        ...manifest.files,
        ...Object.fromEntries(
          files.map((file) => [file.key, fingerprintOf(file.key, file.content)]),
        ),
      },
    },
  };
};

// ---- Files a run stopped producing --------------------------------------------

/**
 * What a project run that removes needs to know of the project to do it.
 * Paths are manifest keys: relative to the project root, forward slashes.
 *
 * It no longer says where a file may be removed from. It used to, as the
 * directories and the modules the config named at this run, and a file was
 * removed only from there. So a config whose `out` had moved, or whose `app`
 * or whole `web` section had gone, left everything the last run wrote at the
 * old place: out of scope by the very edit that made it stale, and then
 * dropped from the record, so that no later run removed it either. What a
 * run answers for is now what the last one recorded (`orphansOf`), wherever
 * in the project that is, and outside it under a directory the config still
 * names.
 */
export type PruneScope = Readonly<{
  /**
   * The directories the config names for what is generated from it. They are
   * never removed themselves, however empty. The empty key is the project
   * root.
   */
  under: readonly string[];
  /**
   * Directories nothing is removed from, whatever a manifest says of them:
   * the migrations directory, where a file is written once and is the
   * project's from then on.
   */
  apart: readonly string[];
  /**
   * The single files (by the name `Manifest.named` records each under) that
   * are handed to the project, and not removed, when this run does not write
   * them, with what the run says of one. Empty where every file a run stops
   * writing is removed.
   *
   * `unrecorded` is what the run says instead, once, where the manifest was
   * written before it recorded which file a name was. Such a record cannot
   * tell the file to hand over from any other the run stopped writing, so
   * everything outside the directories the config names is left, and the
   * run is given how many files that was and their paths, cut short, to say
   * so truthfully. It says it of none of them that it was the module.
   */
  yielded: readonly Readonly<{
    name: string;
    said: (key: string) => string;
    unrecorded: (count: number, listed: string) => string;
  }>[];
}>;

/** Whether `key` names something inside `directory`, both as manifest keys. */
export const within = (directory: string, key: string): boolean =>
  directory === ""
    ? // The root holds everything with a name that does not climb out of it.
      key !== "" && key !== "." && key !== ".." && !key.startsWith("../")
    : // A drive's root is the one directory spelt with its slash (`D:/`).
      key.startsWith(directory.endsWith("/") ? directory : `${directory}/`);

/** A part of a path that is a name, and not a way of going somewhere else. */
const isName = (part: string): boolean => part !== "" && part !== "." && part !== "..";

/**
 * A manifest key, read as what it can be:
 *
 * - `inside`: a path in the project, in the one form formation records one
 *   in. Forward slashes, every part a name, nothing before the first part.
 * - `outside`: the form formation records a file outside the project in,
 *   which a config can ask for (`"out": "../shared"`): one or more `..`, then
 *   names, or the same after a drive.
 * - `malformed`: anything else. A backslash, an empty part, a `.`, a `..`
 *   after a name, a leading slash. No run of formation wrote it, so the
 *   manifest was edited or merged by hand.
 *
 * The first is acted on. The second is acted on only under a directory this
 * run's config names (`outsideTop`), and the third never. The form is strict
 * because every looser one was a way out of the project:
 * `src/../../x`, `..\x`, `\x` and `src/resources/../../../x` all passed "does
 * not begin with `../`", and `./src/a.ts` and `src//a.ts` passed "is not one
 * of the files this run writes" while naming one of them.
 */
export const keyKind = (key: string): "inside" | "outside" | "malformed" => {
  const parts = key.split("/");
  const [first = "", ...after] = parts;
  const climbs = parts.findIndex((part) => part !== "..");
  const rest = parts.slice(Math.max(climbs, 0));

  if (key.includes("\\") || key === "") return "malformed";

  // A drive, before anything else is asked: `C:/Users/x` is three names by
  // the test below, and is nowhere in the project. With the whole path after
  // it, it is what `relative` gives for a file on another drive; with
  // anything else (`C:x`, which is wherever that drive's own directory is)
  // nobody wrote it but by hand.
  if (/^[A-Za-z]:/.test(first)) {
    return first.length === 2 && after.length > 0 && after.every(isName) ? "outside" : "malformed";
  }

  if (parts.every(isName)) return "inside";

  // What `relative` gives for a file above the project.
  return climbs > 0 && rest.length > 0 && rest.every(isName) ? "outside" : "malformed";
};

/**
 * A directory the config names, read as what it can be. Not `keyKind`, which
 * reads a file: a directory may be the project's root (the empty key), the
 * directory above it (`"out": ".."`), or the root of a drive, and none of
 * those is a file.
 *
 * - `inside`: the root, or names.
 * - `outside`: one or more `..` and then names or none, or a drive's root
 *   (`D:` or `D:/`, both of which `relative` gives) and then names or none.
 * - `malformed`: anything else.
 */
export const placeKind = (directory: string): "inside" | "outside" | "malformed" => {
  const parts = directory.split("/");
  const [first = "", ...after] = parts;
  const climbs = parts.findIndex((part) => part !== "..");

  if (directory.includes("\\")) return "malformed";
  if (directory === "") return "inside";

  if (/^[A-Za-z]:/.test(first)) {
    return first.length === 2 && (after.every(isName) || (after.length === 1 && after[0] === ""))
      ? "outside"
      : "malformed";
  }

  if (parts.every(isName)) return "inside";

  // All `..`, or some and then names. With a name first it goes somewhere
  // and comes back, which no config's path does once it is resolved.
  return climbs === -1 || (climbs > 0 && parts.slice(climbs).every(isName))
    ? "outside"
    : "malformed";
};

/**
 * Whether a key is beneath a directory, by names alone from the directory
 * down. `within` says as much of a prefix, and a prefix is not enough for a
 * directory that is all `..`: `../../x` begins with `../` and is not in the
 * directory above the project.
 */
const holds = (directory: string, key: string): boolean => {
  const prefix = directory === "" || directory.endsWith("/") ? directory : `${directory}/`;

  return key.startsWith(prefix) && key.slice(prefix.length).split("/").every(isName);
};

/**
 * The directory this run's config names that a key is beneath: the nearest,
 * where one holds another, and nothing for a key no named directory holds
 * or for the directory itself. A path in the project is matched with a
 * directory in it, and one outside with one outside.
 *
 * It is where the config's own word reaches. A directory the config names is
 * taken as the person gave it, a link or not, exactly as the writes take it:
 * a run that writes through `gen`, a junction to a package beside the
 * project, and then would not remove through it left every dropped
 * resource there for good. So what the disk is asked about a file under a
 * named directory, it is asked from that directory down (`reach.ts`).
 */
export const namedTop = (key: string, under: readonly string[]): string | undefined => {
  const kind = keyKind(key);

  return kind === "malformed"
    ? undefined
    : under
        .filter((top) => placeKind(top) === kind && holds(top, key))
        .sort((left, right) => right.length - left.length)[0];
};

/**
 * The directory this run's config names, itself outside the project, that a
 * key in the form of a file outside the project is spelt as being under. The
 * nearest, where one such directory holds another; nothing for any other
 * key, and nothing for the directory itself.
 *
 * It is the one way a run acts outside the project. A config may put what
 * it generates anywhere (`"out": "../shared/resources"`, as a monorepo
 * does), and that is the person's own statement of where their generated
 * files live: a resource taken out of the config loses its files there as it
 * does in the project. A manifest's statement is not enough for that. A
 * path outside the project that no named directory holds is left, whatever
 * is recorded of it, and so is everything under a directory the config
 * named once and no longer does.
 */
export const outsideTop = (key: string, under: readonly string[]): string | undefined =>
  keyKind(key) === "outside" ? namedTop(key, under) : undefined;

/**
 * The files the last project run generated from the config that this one
 * does not, as far as the record alone can say: a removed or renamed
 * resource's folder, the file a dropped option used to add, and everything
 * under a directory the config has stopped naming or names differently.
 *
 * Read off `fromConfig`, not off the manifest as a whole. The manifest also
 * records a template's own files and whatever `generate` and `resource` wrote,
 * and "recorded, not produced by this run" describes those as well. Going by
 * that alone would delete the entry point and every generated form.
 *
 * These are candidates and no more. Whether one is a file this run writes
 * under another spelling, is reached through a link, or is in a directory
 * nothing is removed from is a question for the disk, which is asked before
 * anything is removed (`reach.ts`). What is settled here is what needs no
 * disk: a candidate is a path in the project, or a path outside it under a
 * directory the config names now (`outsideTop`), in the form formation
 * records each in, and is not spelt as being in a directory that is kept
 * apart.
 */
export const orphansOf = (
  manifest: Manifest,
  produced: readonly string[],
  scope: PruneScope,
): readonly string[] =>
  (manifest.fromConfig ?? []).filter(
    (key) =>
      (keyKind(key) === "inside" || outsideTop(key, scope.under) !== undefined) &&
      manifest.files[key] !== undefined &&
      !produced.includes(key) &&
      !scope.apart.some((directory) => directory === key || within(directory, key)),
  );

/**
 * What the record names that no run will act on: files outside the project
 * that no directory the config names now (`under`) holds, and entries that
 * are not paths as formation writes them. Both are said to whoever ran the
 * command and then dropped, so that each is said once.
 */
export const straysOf = (
  manifest: Manifest,
  produced: readonly string[],
  under: readonly string[],
): Readonly<{ outside: readonly string[]; malformed: readonly string[] }> => {
  const unwritten = (manifest.fromConfig ?? []).filter((key) => !produced.includes(key));

  return {
    outside: unwritten.filter(
      (key) => keyKind(key) === "outside" && outsideTop(key, under) === undefined,
    ),
    malformed: unwritten.filter((key) => keyKind(key) === "malformed"),
  };
};

/** Every directory a file is in, the nearest first: `a/b/c.ts` is in `a/b` and in `a`. */
export const foldersAbove = (key: string): readonly string[] => {
  const parts = key.split("/").slice(0, -1);

  return parts.map((_part, index) => parts.slice(0, parts.length - index).join("/"));
};

/**
 * The directories to try removing once the files in `gone` are, deepest
 * first, each to be removed only if it turns out empty, as far as their
 * names can say. The disk is asked the rest (`reach.ts`): one that is a link,
 * or is reached through one, or is a directory the config names under
 * another spelling, is not removed either.
 *
 * Every directory a removed file was in, up to the top of what formation
 * fills, and not only the one it was directly in: a folder that held nothing
 * but folders (`products/ProductForm/fields`) is emptied without a file of
 * its own being removed, and was left behind when only direct parents were
 * tried.
 *
 * The top is a directory the config names for its resources, now or at the
 * last run (`before`, the manifest's `folders`). One it names now is never
 * removed, and nothing that holds one is: it is where the next resource
 * goes. One it named last time and no longer does is removed with the rest
 * once it is empty, since formation made it and nothing will fill it again.
 * Above that nothing is tried. The folders over an old `web/src/resources`
 * are the project's, made for a front end that may be about to have other
 * things in it, and an empty one of those is not formation's to clear away.
 *
 * And a file the config named by itself (`modules`: an `app`, as the last
 * run recorded it) brings none of its folders with it, wherever it was. It
 * was put among the project's own files, in a folder the project chose for
 * it. That has to be said apart from the rule above for a project whose
 * `out` is the root: there every folder is "under a directory the config
 * names", and a moved `lib/mod/app.ts` took `lib/mod` and `lib` with it.
 *
 * So a directory outside every such top is left, and every directory of a
 * module's own path, and every old directory of a manifest that recorded
 * none.
 *
 * Outside the project the top is only ever a directory the config names
 * now (`outsideTop`), and never one the manifest says it named: what is
 * tried there is strictly beneath that directory.
 */
export const emptiedBy = (
  gone: readonly string[],
  scope: PruneScope,
  before: readonly string[],
  modules: readonly string[] = [],
): readonly string[] => {
  // Read as the files are: a directory in the project, in the form formation
  // records one in, or it is not gone by.
  const old = before.filter((top) => top === "" || keyKind(top) === "inside");
  const kept = (directory: string): boolean =>
    scope.under.some((top) => top === directory || within(directory, top));
  const filled = (directory: string): boolean =>
    scope.under.some((top) => within(top, directory)) ||
    old.some((top) => top === directory || within(top, directory));

  return [...new Set(gone.filter((key) => !modules.includes(key)).flatMap(foldersAbove))]
    .filter(
      (directory) =>
        keyKind(directory) === "inside" || outsideTop(directory, scope.under) !== undefined,
    )
    .filter((directory) => filled(directory) && !kept(directory))
    .sort((left, right) => right.split("/").length - left.split("/").length);
};

export type RemovalPlan = Readonly<{
  /** Still as formation wrote them: nobody's work is lost by removing them. */
  remove: readonly string[];
  /** Edited since: left where they are, and from now on the project's own. */
  edited: readonly string[];
  /** Already deleted by hand: only the record of them is left to drop. */
  gone: readonly string[];
}>;

export const planRemovals = (
  orphans: readonly Readonly<{ key: string; existing: string | undefined }>[],
  manifest: Manifest,
): RemovalPlan => {
  const present = orphans.flatMap((orphan) =>
    orphan.existing === undefined ? [] : [{ key: orphan.key, existing: orphan.existing }],
  );

  return {
    remove: present
      .filter((orphan) => isUntouched(orphan.key, orphan.existing, manifest))
      .map((orphan) => orphan.key),
    edited: present
      .filter((orphan) => !isUntouched(orphan.key, orphan.existing, manifest))
      .map((orphan) => orphan.key),
    gone: orphans.filter((orphan) => orphan.existing === undefined).map((orphan) => orphan.key),
  };
};

/** What a project run records of where the config puts things, beside the files themselves. */
export type Places = Readonly<{
  /** See `Manifest.folders`. Left out, they stay as the manifest had them. */
  folders?: readonly string[];
  /** See `Manifest.named`. Left out, likewise. */
  named?: Readonly<Record<string, string>>;
  /** See `Manifest.resources`. Left out, likewise. */
  resources?: readonly string[];
}>;

/**
 * The manifest as a run leaves it: the planned one, without the files that are
 * no longer formation's (`forgotten`), and, after a project run, naming what
 * that run generated from the config (`fromConfig`), where the config put it
 * and what it called each resource (`places`). A run of another kind says
 * none of them, and they stay as they were.
 */
export const settleManifest = (
  planned: Manifest,
  forgotten: readonly string[],
  fromConfig: readonly string[] | undefined,
  places?: Places,
): Manifest => {
  const generated = fromConfig ?? planned.fromConfig;
  const folders = places?.folders ?? planned.folders;
  const modules = places?.named ?? planned.named;
  const resources = places?.resources ?? planned.resources;

  return {
    version: 1,
    files: Object.fromEntries(
      Object.entries(planned.files).filter(([key]) => !forgotten.includes(key)),
    ),
    // Left out when there is nothing to name, so a project that only ever
    // generates forms keeps the manifest it always had.
    ...(generated === undefined || generated.length === 0 ? {} : { fromConfig: generated }),
    ...(folders === undefined || folders.length === 0 ? {} : { folders }),
    // Kept when a project run has none to name: that it named none is what
    // tells the next run this manifest knows which file an `app` was.
    ...(modules === undefined ? {} : { named: modules }),
    // Kept when it is empty too: that there is a list is what says which
    // release read the names.
    ...(resources === undefined ? {} : { resources }),
    ...(planned.template === undefined ? {} : { template: planned.template }),
  };
};
