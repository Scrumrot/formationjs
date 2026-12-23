import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, posix, resolve } from "node:path";

import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, ok } from "@formationjs/core";
import type { ProjectConfig, TemplateChoices, TemplateSource } from "@formationjs/project";
import { chooseOptions, readTemplate, templateIds } from "@formationjs/project";

import { attempt, codeOf, messageOf } from "./cause.js";
import { staysInside } from "./contain.js";
import { deliver, forget } from "./deliver.js";
import { formatFiles } from "./format.js";
import { exclusively } from "./lock.js";
import type { ProjectRunOptions } from "./project.js";
import {
  isTemplatePath,
  missingConfig,
  readConfig,
  syncProject,
  templateFor,
  variablesFor,
} from "./project.js";
import type { RunResult } from "./run.js";
import { deliveredRun, failedRun } from "./run.js";
import { THEME_MODULE, themePath } from "./theme.js";
import type { Step, TemplateFile } from "./upgrade-plan.js";
import { mergeJson, stepFor } from "./upgrade-plan.js";
import type { Manifest } from "./write.js";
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
    /** The template to carry in, where the project's record does not say which made it. */
    template?: string;
    /**
     * A fresh project from the version this one was created with, as the
     * texts to merge from that its history does not hold. Each is only used
     * if it is, by its hash, what formation wrote here.
     */
    from?: string;
    /** This version of formation, for the record. */
    version?: string;
    /** The version range of `@formationjs/cli` the template's `package.json` names. */
    cli: string;
  }>;

const RECORDS = ".formation";
const MANIFEST = `${RECORDS}/manifest.json`;
/**
 * The template's text of each file that was merged, by path. The next upgrade
 * starts from it: after a merge no commit holds that text by itself. One JSON
 * file and not a folder of them, since a test runner looks in folders, hidden
 * ones too, and would run a kept copy of a test.
 */
const BASES = `${RECORDS}/merged-from.json`;
/** Where the template's version of a file that could not be merged is put. */
const asideOf = (key: string): string => `${RECORDS}/upgrade/${key}.new`;

type Ran = Readonly<{ code: number; out: string }>;

/** Git, run in the project. Not there, or not run, it answers -1. */
const git = (cwd: string, args: readonly string[]): Promise<Ran> =>
  new Promise((done) => {
    execFile(
      "git",
      [...args],
      { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (cause, out) => {
        const code = cause === null ? 0 : typeof cause.code === "number" ? cause.code : -1;

        done({ code, out });
      },
    );
  });

const textAt = async (path: string): Promise<string | undefined> => {
  const read = await attempt(() => fs.readFile(path, "utf8"));

  if (read.kind === "returned") return read.value;
  // Only what is not there reads as absent: what may not be read is for the
  // run to stop at, before it takes a file for one it may create.
  if (codeOf(read.cause) === "ENOENT") return undefined;

  return Promise.reject(read.cause as Error);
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
  const log = await git(cwd, ["log", "--reverse", "--format=%H", "--", key]);

  return log.code === 0
    ? committedAs(cwd, key, recorded, log.out.split("\n").filter(Boolean))
    : undefined;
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
      content: string;
      kept: readonly string[];
    }>
  | Readonly<{ kind: "unmerged"; key: string; next: string; why: string; lost?: true }>;

const settle = async (step: Step, cwd: string, started: Started): Promise<Settled> => {
  if (step.kind !== "both") return step;

  const { key, next, existing, recorded } = step;
  const base = await baseOf(cwd, key, recorded, started);

  if (base === undefined) {
    return {
      kind: "unmerged",
      key,
      next,
      why: "it was edited here, and what formation first wrote is not at hand to merge from",
      lost: true,
    };
  }

  const merged = await merge(key, base, existing, next);

  return merged.kind === "merged"
    ? { kind: "merged", key, next, content: merged.content, kept: merged.kept }
    : {
        kind: "unmerged",
        key,
        next,
        why: "it was edited here in the same lines the template changed",
      };
};

/** A problem that stops the run before anything is written. */
const refused = (message: string): Outcome<never> =>
  failed([{ severity: "error", code: "project/upgrade-refused", message }]);

const choicesIn = (source: TemplateSource, config: ProjectConfig): Outcome<TemplateChoices> => {
  const { api, auth } = config.server;
  const chosen = chooseOptions(source.template, {
    ...(source.template.options.api === undefined || api === undefined ? {} : { api }),
    ...(source.template.options.auth === undefined || auth === undefined ? {} : { auth }),
  });

  return chosen.kind === "not-offered"
    ? refused(
        `The ${source.name} template does not offer ${chosen.option} "${chosen.value}", which is what formation.config.json says. It offers: ${chosen.offered.join(", ")}.`,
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

const sourceFor = (
  stated: string | undefined,
  manifest: Manifest,
  cwd: string,
): Promise<Outcome<TemplateSource>> => {
  const named = stated ?? manifest.template?.id;

  return named === undefined
    ? Promise.resolve(
        refused(
          `Nothing here says which template this project was created from: it is recorded since version 0.4. Say it once and it is recorded: --template ${templateIds.join(", ")}, or the directory of a template of your own. An app brought in with "formation adopt" came from none, and "formation sync" is all it needs.`,
        ),
      )
    : templateFor(named, cwd);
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

/**
 * How to have the texts a merge needs, where the project never committed
 * them: the version that wrote them still can. It is for a person to run,
 * since it fetches that version.
 */
const againWith = (manifest: Manifest, template: string, choices: TemplateChoices): string => {
  const { version, name } = manifest.template ?? {};
  const flags = Object.entries(choices)
    .map(([option, choice]) => ` --${option} ${choice}`)
    .join("");

  return `What formation first wrote is not in this project's git history, as when it was edited before its first commit. Make it again somewhere else with the version that created this project, and say where: npx @formationjs/cli@${version ?? "<that version>"} create ../as-created --template ${template}${flags}${name === undefined ? "" : ` --name ${name}`}, then formation upgrade --from ../as-created. A text is only used if it is exactly what was written here.`;
};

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

const toldOf = (steps: readonly Settled[], again: string): readonly Diagnostic[] => {
  const merged = steps.flatMap((step) => (step.kind === "merged" ? [step] : []));
  const deleted = steps.flatMap((step) => (step.kind === "deleted" ? [step.key] : []));
  const released = steps.flatMap((step) => (step.kind === "release" ? [step.key] : []));

  return [
    ...(merged.length === 0
      ? []
      : [
          info(
            `Edited here and changed in the template, and merged: ${merged.map(({ key }) => key).join(", ")}. A merge is of lines and not of meaning, so read each before it is committed.`,
          ),
        ]),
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
              `${step.key} is as it was: ${step.why}. What the template has now is in ${asideOf(step.key)}. Carry over what is wanted and delete that copy.`,
            ),
          ]
        : step.kind === "stranger"
          ? [
              warning(
                `${step.key} is new in the template, and this project has a file of that name already. It is as it was, and the template's is in ${asideOf(step.key)}.`,
              ),
            ]
          : [],
    ),
    ...(steps.some((step) => step.kind === "unmerged" && step.lost === true) ? [info(again)] : []),
    ...(deleted.length === 0
      ? []
      : [info(`Deleted here, and not brought back: ${deleted.join(", ")}.`)]),
    ...(released.length === 0
      ? []
      : [
          info(
            `No longer in the template, and edited here, so left in place: ${released.join(", ")}. From now on the project's own.`,
          ),
        ]),
  ];
};

/** What is written beside the template's own files, and what is recorded of them all. */
const carried = (
  steps: readonly Settled[],
  kept: Readonly<Record<string, string>>,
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
  const bases = Object.fromEntries(
    [...still, ...merged.map(({ key, next }) => [key, next] as const)].sort(([left], [right]) =>
      left < right ? -1 : 1,
    ),
  );

  return {
    alongside: [
      ...merged.map(({ key, content }) => ({ path: key, content })),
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
    recorded: Object.fromEntries(merged.map(({ key, next }) => [key, fingerprintOf(key, next)])),
  };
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

const upgradeProject = async (options: UpgradeOptions, cwd: string): Promise<RunResult> => {
  const named = basename(resolve(cwd));
  const identity = { command: "upgrade" as const, name: named };
  const config = await readConfig(cwd);

  if (config === undefined) return missingConfig("upgrade");
  if (config.kind === "failed") return failedRun(identity, "usage", config.diagnostics);

  const manifest = parseManifest(await textAt(join(cwd, MANIFEST)));
  const source = await sourceFor(options.template, manifest, cwd);

  if (source.kind === "failed") return failedRun(identity, "usage", source.diagnostics);

  const choices = choicesIn(source.value, config.value);

  if (choices.kind === "failed") return failedRun(identity, "usage", choices.diagnostics);

  const name = manifest.template?.name ?? (await nameIn(cwd));
  const read = await readTemplate(
    source.value.root,
    variablesFor(config.value, name, options.cli),
    choices.value,
    source.value.below,
  );

  if (read.kind === "failed") return failedRun(identity, "bug", read.diagnostics);

  // What is generated comes first, as a question: a project whose generated
  // files cannot be written again would be left with a template's new entry
  // point beside the old app module it no longer fits.
  const asked = await syncProject({ force: options.force, dryRun: true }, cwd, undefined);

  if (!asked.ok) return { ...asked, command: "upgrade" };

  const formatted = await formatFiles(
    read.value.map((file) => ({ file, destination: join(cwd, file.path) })),
    cwd,
  );

  if (formatted.kind !== "formatted") {
    return failedRun(
      identity,
      formatted.kind === "unformattable" ? "bug" : "usage",
      formatted.diagnostics,
    );
  }

  const next = new Map(formatted.files.map(({ file, content }) => [file.path, content] as const));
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
  const kept = strings(parsed((await textAt(join(cwd, BASES))) ?? "{}"));
  const steps = await Promise.all(
    files.flatMap((file) => {
      const step = stepFor(file, manifest);

      return step === undefined
        ? []
        : [
            settle(step, cwd, {
              kept,
              ...(options.from === undefined ? {} : { from: resolve(cwd, options.from) }),
            }),
          ];
    }),
  );
  const atRisk = await uncommitted(
    cwd,
    steps.flatMap((step) => (step.kind === "merged" ? [step.key] : [])),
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

  const { alongside, recorded } = carried(steps, kept);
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
      // A directory is somewhere on this machine, and is said each time.
      ...(isTemplatePath(options.template ?? "")
        ? {}
        : { id: options.template ?? manifest.template?.id ?? source.value.name }),
      ...(options.version === undefined ? {} : { version: options.version }),
      name,
      files: [...next.keys()],
      recorded,
    },
  });
  const said = [
    ...toldOf(
      steps,
      againWith(
        manifest,
        options.template ?? manifest.template?.id ?? source.value.name,
        choices.value,
      ),
    ),
    ...themeLeft(steps, config.value, source.value.template.config),
  ];
  const written = deliveredRun(identity, delivery, said);

  if (!written.ok) return written;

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
  // Off the record with them: the ones that are gone, and the ones the
  // template no longer has that somebody edited, which are the project's own
  // from here on. Not one that could not be removed, which the next upgrade
  // has to find on record to try again. Before the sync, which reads the
  // record this leaves.
  if (!options.dryRun) {
    await forget(cwd, [
      ...dropped.filter((entry) => entry.ok).map(({ key }) => key),
      ...steps.flatMap((step) => (step.kind === "release" ? [step.key] : [])),
    ]);
  }

  const synced = options.dryRun
    ? asked
    : await syncProject({ force: options.force, dryRun: false }, cwd, undefined);
  return {
    ...synced,
    ...identity,
    name,
    stack: `${source.value.template.label} template`,
    files: [
      ...written.files,
      ...steps.flatMap((step) =>
        step.kind === "merged"
          ? [
              {
                path: step.key,
                content: layout.get(step.key) ?? step.content,
                status: options.dryRun ? ("planned" as const) : ("written" as const),
              },
            ]
          : [],
      ),
      ...dropped
        .filter((entry) => entry.ok)
        .map(({ key }) => ({ path: key, content: "", status: "removed" as const })),
      ...synced.files,
    ],
    diagnostics: [
      ...written.diagnostics,
      ...dropped
        .filter((entry) => !entry.ok)
        .map(({ key }) =>
          warning(`${key} is no longer in the template and could not be removed. Delete it.`),
        ),
      ...synced.diagnostics,
    ],
    // What this did is somebody's to read before it is anything else.
    next: ["git diff", ...(next.has("package.json") ? ["npm install"] : [])],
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
