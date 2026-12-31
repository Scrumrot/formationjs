import { readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import type { Diagnostic } from "@formationjs/core";
import { CONFIG_FILE } from "@formationjs/project";
import { apiFrameworkIds, apiFrameworks } from "@formationjs/registry";

import type { AdoptChoices, Found, FoundPackage, PackageManager } from "./adopt-plan.js";
import { outFor, planAdoption } from "./adopt-plan.js";
import { staysInside } from "./contain.js";
import { RECORDS } from "./deliver.js";
import { exclusively } from "./lock.js";
import { JAVA_TEMPLATE } from "./java.js";
import { looseJson } from "./loose-json.js";
import { startProject } from "./project.js";
import { notText, readText } from "./read-text.js";
import type { ImportEnding } from "./relative-imports.js";
import type { RunResult } from "./run.js";
import { failedRun } from "./run.js";

/**
 * `formation adopt`: the config, the record and the generated folder that
 * `add` and `sync` need, for an app formation did not create.
 *
 * It reads what the app already says about itself (its package.json or its
 * Cargo.toml, its tsconfig, the versions installed) and writes three things:
 * `formation.config.json`, `.formation/` and one folder. No file that was
 * there is opened for writing. The line that mounts the routes, and the
 * packages that are missing, are said and left to whoever owns the app.
 *
 * What it decides is in `adopt-plan.ts`. Here is what that needs to be told.
 */

export type AdoptOptions = AdoptChoices &
  Readonly<{
    dryRun: boolean;
    /** The version range of @formationjs/cli the project is told to install. */
    cli: string;
  }>;

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOrNothing = (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").catch(() => undefined);

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

/** A directory and each one above it, nearest first. */
const upward = (directory: string): readonly string[] => {
  const parent = dirname(directory);

  return parent === directory ? [directory] : [directory, ...upward(parent)];
};

const firstOf = async <T>(
  directories: readonly string[],
  look: (directory: string) => Promise<T | undefined>,
): Promise<T | undefined> =>
  (await Promise.all(directories.map(look))).find((found) => found !== undefined);

// ---- A Node package -----------------------------------------------------------

/** The lists that say a package is there. A peer is somebody else's to bring, so it is not one. */
const LISTS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/**
 * The version of a package that is installed, which is what generated code
 * will meet: a range says what would be acceptable, and `catalog:` not even
 * that. Looked for upwards, as Node does, since a workspace keeps most of its
 * packages at its root.
 */
const installedVersion = (name: string, cwd: string): Promise<string | undefined> =>
  firstOf(upward(cwd), async (directory) => {
    const text = await textOrNothing(join(directory, "node_modules", name, "package.json"));
    const manifest = text === undefined ? undefined : looseJson(text);

    return isRecord(manifest) && typeof manifest["version"] === "string"
      ? manifest["version"]
      : undefined;
  });

const LOCKS: Readonly<Record<string, PackageManager>> = {
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "package-lock.json": "npm",
};

/** Which package manager keeps this project, by the nearest lock file. npm where there is none. */
const managerOf = async (cwd: string): Promise<PackageManager> =>
  (await firstOf(upward(cwd), async (directory) => {
    const kept = await Promise.all(
      Object.entries(LOCKS).map(async ([file, manager]) =>
        (await exists(join(directory, file))) ? manager : undefined,
      ),
    );

    return kept.find((manager) => manager !== undefined);
  })) ?? "npm";

/** As many tsconfigs as one is followed through. One that extends itself has to end somewhere. */
const FOLLOWED = 8;

/**
 * A tsconfig's compiler options, with those of every config it extends under
 * its own. One that cannot be found or read says nothing.
 */
const compilerOptions = async (path: string, left: number = FOLLOWED): Promise<JsonRecord> => {
  const text = await textOrNothing(path);
  const config = text === undefined ? undefined : looseJson(text);

  if (!isRecord(config) || left === 0) return {};

  const extended = [config["extends"]]
    .flat()
    .filter((entry): entry is string => typeof entry === "string");
  const from = dirname(path);
  const above = await Promise.all(
    extended.map(async (entry) => {
      const near = entry.startsWith(".") || isAbsolute(entry);
      const places = near
        ? [resolve(from, entry)]
        : upward(from).map((directory) => join(directory, "node_modules", entry));
      // Written with its extension or without, or as the package that holds one.
      const files = places.flatMap((place) => [
        place,
        `${place}.json`,
        join(place, "tsconfig.json"),
      ]);
      const found = await firstOf(files, async (file) =>
        (await stat(file).then(
          (entry) => entry.isFile(),
          () => false,
        ))
          ? file
          : undefined,
      );

      return found === undefined ? {} : compilerOptions(found, left - 1);
    }),
  );
  const own = config["compilerOptions"];

  return Object.assign({}, ...above, isRecord(own) ? own : {}) as JsonRecord;
};

/**
 * How relative imports have to end, by the options TypeScript is given. Only
 * Node's own way of finding a module needs an ending. A bundler's does not,
 * and a tsconfig that says neither belongs to one (Vite's root config holds
 * references and no options) or to a project from before the question.
 */
const importsFor = (options: JsonRecord): ImportEnding | undefined => {
  const said = (key: string): string =>
    typeof options[key] === "string" ? options[key].toLowerCase() : "";
  // The one follows from the other unless it is said.
  const resolution = said("moduleResolution") === "" ? said("module") : said("moduleResolution");

  return !/^node(16|18|20|next)$/.test(resolution)
    ? undefined
    : options["allowImportingTsExtensions"] === true ||
        options["rewriteRelativeImportExtensions"] === true
      ? "ts"
      : "js";
};

const foundPackage = async (manifest: JsonRecord, cwd: string): Promise<FoundPackage> => {
  const ranges = Object.assign(
    {},
    ...LISTS.map((list) => (isRecord(manifest[list]) ? manifest[list] : {})),
  ) as JsonRecord;
  const packages = await Promise.all(
    Object.entries(ranges).map(
      async ([name, range]) =>
        [name, (await installedVersion(name, cwd)) ?? String(range)] as const,
    ),
  );
  const tsconfig = join(cwd, "tsconfig.json");
  const [sources, shadcn, hasTsconfig, options, manager] = await Promise.all([
    exists(join(cwd, "src")),
    exists(join(cwd, "components.json")),
    exists(tsconfig),
    compilerOptions(tsconfig),
    managerOf(cwd),
  ]);

  return {
    kind: "package",
    packages: Object.fromEntries(packages),
    sources: sources ? "src" : "",
    shadcn,
    typescript: hasTsconfig || Object.hasOwn(ranges, "typescript"),
    imports: importsFor(options),
    manager,
  };
};

// ---- A crate ------------------------------------------------------------------

const quoted = (text: string): readonly string[] =>
  [...text.matchAll(/"([^"]*)"/g)].map(([, inside]) => inside ?? "");

/** What an entry says of a crate: `"0.8"`, or a table's `version` and `features`. */
const crateFrom = (entry: string): Readonly<{ version?: string; features?: readonly string[] }> => {
  const version = /^\s*"([^"]*)"/.exec(entry)?.[1] ?? /\bversion\s*=\s*"([^"]*)"/.exec(entry)?.[1];
  const features = /\bfeatures\s*=\s*\[([^\]]*)\]/.exec(entry)?.[1];
  const elsewhere = /\bworkspace\s*=\s*true/.test(entry);

  return {
    ...(version === undefined ? {} : { version }),
    // An entry that names none has none. One the workspace holds the rest of
    // may have any, and says nothing here.
    ...(elsewhere ? {} : { features: quoted(features ?? "") }),
  };
};

/** A crate's edition: 2015 where it states none, and nothing where its workspace does. */
const editionOf = (body: string): string | undefined => {
  const stated = /^\s*edition\b([^\n]*)/m.exec(body)?.[1];

  return stated === undefined ? "2015" : /"(\d+)"/.exec(stated)?.[1];
};

/**
 * What a Cargo.toml says, by its lines and tables. Not a reader of TOML: there
 * is none among this package's dependencies, and the parts read here are ones
 * `cargo` itself writes in two or three shapes. An entry in another shape is
 * one that was not found, and the run then says to add it.
 */
const foundCrate = (manifest: string): Found => {
  // Each table's text under its header. The comments go first: one of them
  // may hold a header, or a crate somebody took out.
  const tables = manifest
    .replace(/"[^"\n]*"|#[^\n]*/g, (match) => (match.startsWith("#") ? "" : match))
    .split(/^\s*(?=\[)/m)
    .map((table) => ({
      name: /^\[+\s*([^\]]+?)\s*\]+/.exec(table)?.[1] ?? "",
      body: table.replace(/^\[[^\n]*\n?/, ""),
    }));
  const listed = tables.filter((table) => table.name === "dependencies");
  const stated = listed.flatMap((table) =>
    [
      ...table.body.matchAll(
        // A list among the values, for a key of its own: `serde.features = [...]`.
        /^[ \t]*"?([\w-]+)"?(?:\.(\w+))?[ \t]*=[ \t]*("[^"\n]*"|\{[^}]*\}|\[[^\]]*\]|true)/gm,
      ),
    ].map(([, name = "", key, value = ""]) => ({
      name,
      // `axum.workspace = true` is the entry `{ workspace = true }`.
      entry: key === undefined ? value : `${key} = ${value}`,
    })),
  );
  // One entry a crate, of every line that is about it. A crate written a key
  // to a line (`serde.version = "1"` and `serde.features = ["derive"]`) was
  // read as its last line alone, and a list was no value at all: the features
  // it has were then asked for again.
  const inline = [...new Set(stated.map(({ name }) => name))].map(
    (name) =>
      [
        name,
        crateFrom(
          stated
            .filter((line) => line.name === name)
            .map(({ entry }) => entry)
            .join(", "),
        ),
      ] as const,
  );
  const apart = tables.flatMap((table) => {
    const name = /^dependencies\.([\w-]+)$/.exec(table.name)?.[1];

    return name === undefined ? [] : [[name, crateFrom(table.body)] as const];
  });

  return {
    kind: "crate",
    crates: Object.fromEntries([...inline, ...apart]),
    edition: editionOf(tables.find((table) => table.name === "package")?.body ?? ""),
  };
};

// ---- The run ------------------------------------------------------------------

const refused = (message: string, source?: string): RunResult =>
  failedRun({ command: "adopt" }, "usage", [
    {
      severity: "error",
      code: "project/adopt-refused",
      message,
      ...(source === undefined ? {} : { source }),
    } satisfies Diagnostic,
  ]);

const lookAround = async (cwd: string, choices: AdoptChoices): Promise<Found | RunResult> => {
  const [node, cargo] = await Promise.all([
    readText(join(cwd, "package.json")),
    readText(join(cwd, "Cargo.toml")),
  ]);
  const crate =
    cargo.kind === "text" && /^\s*\[package\]/m.test(cargo.text)
      ? foundCrate(cargo.text)
      : undefined;

  if (node.kind === "unreadable" || (node.kind === "missing" && cargo.kind === "unreadable")) {
    const file = node.kind === "unreadable" ? "package.json" : "Cargo.toml";

    return refused(notText(node.kind === "unreadable" ? node : cargo, file) ?? "", file);
  }

  const manifest = node.kind === "text" ? looseJson(node.text) : undefined;

  if (node.kind === "text" && !isRecord(manifest)) {
    return refused(
      "package.json is not a JSON object, so what this app is built with cannot be read.",
      "package.json",
    );
  }

  const found = isRecord(manifest) ? await foundPackage(manifest, cwd) : undefined;

  // A crate with a package.json beside it (for its scripts, or its front end)
  // is a crate, unless what was asked for is the other one's.
  if (crate?.kind === "crate" && (found === undefined || choices.api === "axum")) return crate;
  if (crate?.kind === "crate" && choices.api === undefined && Object.hasOwn(crate.crates, "axum")) {
    return crate;
  }

  return (
    found ??
    refused(
      `There is no package.json here, and no Cargo.toml with a package in it. Run this in the directory of the app to adopt: in a workspace, the package's own. To start a new one, "formation create <directory>".`,
    )
  );
};

const isRun = (value: Found | RunResult): value is RunResult => "command" in value;

const alreadyOne = refused(
  `There is a ${CONFIG_FILE} here, so this is a formation project already. "formation add <schema>" adds a resource to it, and "formation sync" regenerates it.`,
);

export const executeAdopt = async (
  options: AdoptOptions,
  cwd: string = process.cwd(),
): Promise<RunResult> => {
  if (await exists(join(cwd, CONFIG_FILE))) return alreadyOne;

  // Before the project is looked at: a Gradle project has neither of the files
  // it is told by, and would be answered with their names.
  const asked = apiFrameworkIds.find((id) => id === options.api);

  if (asked !== undefined && apiFrameworks[asked].language === "java") {
    return refused(
      `formation adopt does not write into a Java project yet. Create one beside it with formation create <directory> --template ${JAVA_TEMPLATE}, or have formation write the routes in one of: ${apiFrameworkIds.filter((id) => apiFrameworks[id].language !== "java").join(", ")}.`,
    );
  }

  const found = await lookAround(cwd, options);

  if (isRun(found)) return found;

  const out = outFor(found, options.out);

  if (out === "" || out === "." || !(await staysInside(cwd, resolve(cwd, out)))) {
    return refused(
      `--out is a folder of its own inside this project, such as src/formation. "${options.out ?? out}" is not one.`,
    );
  }

  // Formation's own: where the record of a project is kept, and where no
  // run removes anything. The config is refused for it too (`inRecords`),
  // in the words of a config; this is said of the flag that was typed.
  if (relative(cwd, resolve(cwd, out)).split(/[\\/]/)[0]?.toLowerCase() === RECORDS) {
    return refused(
      `--out is a folder of the project's own, such as src/formation. "${options.out ?? out}" is in ${RECORDS}, where formation keeps its record of the project and generates nothing.`,
    );
  }

  // A folder that is there has files in it that are the project's, and this is
  // the one that a run from here on removes files from.
  if (await exists(resolve(cwd, out))) {
    return refused(
      `${out} is already here, and formation writes into a folder of its own. Name another one: --out ${out}-generated.`,
    );
  }

  const adoption = planAdoption(found, options, options.cli);

  if (adoption.kind === "refused") {
    return failedRun({ command: "adopt" }, "usage", adoption.diagnostics);
  }

  return exclusively({ root: cwd, command: "adopt", dryRun: options.dryRun }, async () => {
    // Again, now that nobody else can write one: two at once would each have
    // found none.
    if (await exists(join(cwd, CONFIG_FILE))) return alreadyOne;

    const run = await startProject(adoption.config, options, cwd);

    return run.ok
      ? {
          ...run,
          name: basename(cwd),
          diagnostics: [...run.diagnostics, ...adoption.said],
          next: adoption.next,
        }
      : run;
  });
};
