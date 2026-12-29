import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { GeneratedFile } from "@formationjs/core";
import { withoutByteOrderMark } from "@formationjs/core";
import type { SchemaLibraryId, Stack } from "@formationjs/registry";
import { resolveStack, stateLibraries, uiLibraries } from "@formationjs/registry";
import pc from "picocolors";

import { formatFiles } from "./format.js";
import { locked } from "./lock.js";
import type { GeneratedForm } from "./pipeline.js";
import { generateForm } from "./pipeline.js";
import { readText as readSchemaText } from "./read-text.js";
import { matters, notes, printDiagnostics } from "./report.js";
import { blockedWithoutLines, printRun, unchangedLine } from "./run.js";
import { stackToCommand, toSelection } from "./stack-command.js";
import type { PendingFile } from "./write.js";
import { parseManifest, planWrites } from "./write.js";
import { complain, say, seen, seenCommand } from "./terminal.js";

export type GenerateOptions = Readonly<{
  framework: string;
  state: string;
  ui: string;
  /** Inferred from the file when omitted. */
  schema?: string;
  syntax: string;
  tests: readonly string[];
  out: string;
  select?: string;
  exportName?: string;
  name?: string;
  force: boolean;
  dryRun: boolean;
  /** Whether to list the files that are as they were, and not count them. */
  verbose?: boolean;
}>;

const MANIFEST = join(".formation", "manifest.json");

/** shadcn's own project file. Where its components were copied to is recorded here. */
const COMPONENTS_JSON = "components.json";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The import specifier of the project's copied-in components folder, from the
 * text of its components.json. `aliases.ui` when the project sets it; shadcn's
 * own fallback (`aliases.components` + "/ui") when it does not. `undefined`
 * for no file, an unreadable one or neither alias — the adapter's default
 * then applies, which is also what `shadcn init` writes.
 */
export const componentsAliasOf = (componentsJson: string | undefined): string | undefined => {
  const parsed = ((): unknown => {
    try {
      // Without the mark some editors begin a file with: no parser of JSON
      // takes it, and a file saved from Notepad is not a broken one.
      return componentsJson === undefined
        ? undefined
        : (JSON.parse(withoutByteOrderMark(componentsJson)) as unknown);
    } catch {
      // A broken components.json is shadcn's to report, not a reason to fail here.
      return undefined;
    }
  })();
  const aliases = isRecord(parsed) && isRecord(parsed["aliases"]) ? parsed["aliases"] : {};
  const ui = aliases["ui"];
  const components = aliases["components"];

  return typeof ui === "string"
    ? ui
    : typeof components === "string"
      ? `${components}/ui`
      : undefined;
};

const readText = (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").catch(() => undefined);

/**
 * Where this project keeps a copy-in kit's components, for the stack about to
 * be generated. Read for a copy-in library only: a components.json beside a
 * MUI app is not ours to interpret. Shared by both ways of running `generate`
 * (printed here, as data in `execute-generate.ts`), so a form cannot import
 * from one alias on a terminal and another under `--json`.
 */
export const componentsAliasFor = async (
  // Only where the kit's components live is asked, so a table's target, which
  // has no state library, is as good an answer to give as a form's.
  stack: Pick<Stack, "uiLibrary">,
  cwd: string,
): Promise<string | undefined> =>
  uiLibraries[stack.uiLibrary].distribution === "copy-in"
    ? componentsAliasOf(await readText(join(cwd, COMPONENTS_JSON)))
    : undefined;

/**
 * The directories from a folder up to the working directory, nearest first,
 * both included. A folder that is not under the working directory has none of
 * its own to offer: only the working directory is looked in, as it always was.
 */
export const upTo = (folder: string, cwd: string): readonly string[] => {
  const path = relative(cwd, folder);
  const under = path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
  const segments = under && path !== "" ? path.split(sep) : [];

  return segments
    .map((_, at) => join(cwd, ...segments.slice(0, segments.length - at)))
    .concat([cwd]);
};

/**
 * The same question, asked for files that are written into a second place: the
 * web side of a resource whose routes are in another language (`--web-out`).
 *
 * That folder is in a front end of its own, and the front end is where shadcn
 * was set up: its `components.json` is beside its `package.json`, not beside
 * the service's. So the file is looked for from the folder upwards, and the
 * nearest one answers, as the nearest `package.json` would. The search stops
 * at the working directory, which is as far as this command has been told
 * anything is its business: a `components.json` above it belongs to some other
 * project. A project run asks the same of its own second folder (`out` under
 * `web`), and its working directory is the project's root, so the search
 * stops there. The nearest file answers even when it names no alias. It is that
 * front end's, and what it does not say is shadcn's default, not something for
 * a file further up to say for it.
 */
export const componentsAliasNear = async (
  stack: Pick<Stack, "uiLibrary">,
  folder: string,
  cwd: string,
): Promise<string | undefined> =>
  uiLibraries[stack.uiLibrary].distribution === "copy-in"
    ? componentsAliasOf(
        (
          await Promise.all(
            upTo(folder, cwd).map((directory) => readText(join(directory, COMPONENTS_JSON))),
          )
        ).find((text) => text !== undefined),
      )
    : undefined;

/**
 * The command that adds the components a form imports, or `undefined` when
 * the kit is installed and there is nothing to add. It is the one thing
 * generating cannot do for a copy-in kit: the components only exist in the
 * app if someone added them, and that someone is shadcn's CLI, not this one.
 */
export const copyInCommand = (form: Pick<GeneratedForm, "copyIn">): string | undefined =>
  form.copyIn === undefined || form.copyIn.components.length === 0
    ? undefined
    : `npx shadcn@latest add ${form.copyIn.components.join(" ")}`;

/**
 * Where a copied-in component would be, as paths from the folder its alias is
 * resolved in: `@/components/ui` is `src/components/ui` in most projects and
 * `components/ui` in one with no `src`. Those two are what `shadcn init`
 * sets up. An alias of another kind has no path here.
 */
export const componentPaths = (alias: string, name: string): readonly string[] => {
  const within = /^[@~]\/(.+)$/.exec(alias)?.[1];

  return within === undefined
    ? []
    : ["src/", ""].flatMap((under) => [
        `${under}${within}/${name}.tsx`,
        `${under}${within}/${name}.jsx`,
      ]);
};

/**
 * Those of the components that none of the folders has yet, which are the ones
 * to add. Adding one that is there writes over what the project has made of
 * it, so a project that has them all is given no command. Where an alias
 * leads nowhere this can follow, every component is one to add, as before.
 */
export const componentsLacked = async (
  names: readonly string[],
  alias: string,
  folders: readonly string[],
): Promise<readonly string[]> => {
  const there = await Promise.all(
    names.map(async (name) =>
      (
        await Promise.all(
          folders.flatMap((folder) =>
            componentPaths(alias, name).map((path) => readText(join(folder, path))),
          ),
        )
      ).some((found) => found !== undefined),
    ),
  );

  return names.filter((_, at) => there[at] !== true);
};

const posix = (path: string): string => path.split("\\").join("/");

const MODULE_EXTENSIONS: readonly string[] = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".tsx"];
const DOCUMENT_EXTENSIONS: readonly string[] = [".json", ".yaml", ".yml"];

/** The keys at the top of a document that is JSON, and nothing for one that is not. */
const topKeysOf = (text: string): readonly string[] | undefined => {
  // A document that does not parse is not an operator's error here: it may be
  // YAML, and if it is neither, reading it says so with the line it fails at.
  try {
    const document: unknown = JSON.parse(text);

    return typeof document === "object" && document !== null && !Array.isArray(document)
      ? Object.keys(document)
      : [];
  } catch {
    return undefined;
  }
};

const ANNOUNCING: readonly string[] = ["openapi", "swagger"];

/**
 * Whether a document says at its top that it is OpenAPI. At its top only: a
 * JSON Schema may describe an object that has a property named `openapi`, and
 * formation's own config schema does. Looked for on any line, that property
 * made a JSON Schema an OpenAPI document, and the command printed for running
 * the same thing again said `--schema openapi`.
 *
 * JSON is asked for its keys. YAML is not read here, so its top is taken to be
 * what starts a line with nothing before it, which is where YAML puts a key of
 * the outermost map.
 */
const announcesOpenApi = (text: string): boolean => {
  const keys = topKeysOf(text);

  return keys === undefined
    ? /^["']?(openapi|swagger)["']?\s*:/m.test(text)
    : keys.some((key) => ANNOUNCING.includes(key));
};

/**
 * A module is a Zod schema; a document is JSON Schema unless it announces
 * itself as OpenAPI. Both document kinds take the same ingest route, so the
 * distinction only matters for echoing an honest `--schema` back to the user.
 */
export const inferSchemaLibrary = async (
  schemaPath: string,
): Promise<SchemaLibraryId | undefined> => {
  const extension = extname(schemaPath).toLowerCase();

  if (MODULE_EXTENSIONS.includes(extension)) return "zod";
  if (!DOCUMENT_EXTENSIONS.includes(extension)) return undefined;

  // Read as every schema is (`read-text.ts`), so that what is asked of the
  // text here is asked of the text that is then ingested: without the mark
  // some editors begin a file with. Left on, an OpenAPI document saved from
  // such an editor was no JSON to this and announced nothing, was read as
  // OpenAPI all the same, and was printed as `--schema json-schema`. A file
  // that is not there, or is not text, is for whoever reads it next to say.
  const read = await readSchemaText(schemaPath);

  return announcesOpenApi(read.kind === "text" ? read.text : "") ? "openapi" : "json-schema";
};

const stackLabel = (stack: Stack): string =>
  `${stateLibraries[stack.stateLibrary].label} + ${uiLibraries[stack.uiLibrary].label}${
    stack.uiMajor === undefined ? "" : ` ${stack.uiMajor}`
  }`;

const reportSuccess = (
  form: GeneratedForm,
  stack: Stack,
  written: readonly string[],
  unchanged: readonly string[],
  dryRun: boolean,
  verbose: boolean,
): void => {
  // "Generated" over five untouched files would claim work that did not happen.
  const verb = written.length === 0 ? "Up to date:" : dryRun ? "Would generate" : "Generated";

  say(`${pc.green(verb)} ${pc.bold(seen(form.componentName))} ${pc.dim(`(${stackLabel(stack)})`)}`);
  written.forEach((path) =>
    say(`  ${dryRun ? pc.dim("write") : pc.green("wrote")}  ${seen(path)}`),
  );
  if (verbose) unchanged.forEach((path) => say(`  ${pc.dim("same   " + seen(path))}`));
  else if (unchanged.length > 0) say(unchangedLine(unchanged.length));
};

const generateAndReport = async (
  schemaArgument: string,
  options: GenerateOptions,
  cwd: string,
): Promise<number> => {
  const schemaPath = resolve(cwd, schemaArgument);
  const schemaLibrary = options.schema ?? (await inferSchemaLibrary(schemaPath));

  if (schemaLibrary === undefined) {
    printDiagnostics([
      {
        severity: "error",
        code: "stack/unknown-option",
        message: `Cannot tell what kind of schema "${schemaArgument}" is from its extension; pass --schema.`,
      },
    ]);
    return 1;
  }

  const resolution = resolveStack(toSelection({ ...options, schema: schemaLibrary }));

  if (resolution.kind === "invalid") {
    printDiagnostics(resolution.diagnostics);
    return 1;
  }

  const stack = resolution.stack;
  const outDir = resolve(cwd, options.out);
  const componentsAlias = await componentsAliasFor(stack, cwd);
  const outcome = await generateForm({
    schemaPath,
    stack,
    outDir,
    ...(componentsAlias === undefined ? {} : { componentsAlias }),
    ...(options.select === undefined ? {} : { select: options.select }),
    ...(options.exportName === undefined ? {} : { exportName: options.exportName }),
    ...(options.name === undefined ? {} : { name: options.name }),
  });

  if (outcome.kind === "failed") {
    printDiagnostics(outcome.diagnostics);
    return 1;
  }

  printDiagnostics(notes(outcome.diagnostics));

  // What the schema has that no form is made of. Said last by a run that goes
  // through, and by one that is refused before what refused it: whoever
  // decides whether to pass --force is deciding about these fields too, and a
  // refused run that left them out (0.8.0) said nothing of them at all.
  const leftOut = matters(outcome.diagnostics);
  const form = outcome.value;
  const destinationOf = (file: GeneratedFile): string => join(outDir, form.folder, file.path);
  // Formatting is not cosmetic here: the printers emit parseable-but-unindented
  // source on purpose and rely on this pass (docs/plan.md §6). It is the same
  // pass every other command's delivery makes (`format.ts`), with the project's
  // own Prettier options, `.editorconfig` included, so generated files match
  // the code around them and the project's formatter leaves them alone.
  const formatted = await formatFiles(
    form.files.map((file) => ({ file, destination: destinationOf(file) })),
    cwd,
  );

  // Output that does not parse, or a Prettier setup of the project's that
  // could not be applied. Either way the diagnostics say which and whose it
  // is to fix, and nothing is written.
  if (formatted.kind !== "formatted") {
    printDiagnostics(matters([...leftOut, ...formatted.diagnostics]));
    return 1;
  }

  const pending: readonly (PendingFile & Readonly<{ destination: string }>)[] = await Promise.all(
    formatted.files.map(async (entry) => ({
      key: posix(relative(cwd, entry.destination)),
      destination: entry.destination,
      content: entry.content,
      existing: await readText(entry.destination),
    })),
  );
  const manifestPath = join(cwd, MANIFEST);
  const plan = planWrites(pending, parseManifest(await readText(manifestPath)), options.force);

  if (plan.kind === "blocked") {
    printDiagnostics(leftOut);
    complain(
      pc.red(
        `Refusing to overwrite ${plan.edited.length === 1 ? "a file" : "files"} changed since formation wrote ${plan.edited.length === 1 ? "it" : "them"}:`,
      ),
    );
    plan.edited.forEach((path) => complain(`  ${seen(path)}`));
    complain(pc.dim(blockedWithoutLines(plan.edited.length === 1)));
    return 1;
  }

  const destinations = new Map(pending.map((file) => [file.key, file.destination]));

  if (!options.dryRun) {
    // Writes are sequential on purpose: the form folder is created by the
    // first, and a failure part-way reports the path that actually failed.
    await plan.writes.reduce<Promise<void>>(async (previous, file) => {
      await previous;
      const destination = destinations.get(file.key) ?? join(cwd, file.key);

      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, file.content, "utf8");
    }, Promise.resolve());
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(plan.manifest, null, 2)}\n`, "utf8");
  }

  reportSuccess(
    form,
    stack,
    plan.writes.map((file) => file.key),
    plan.unchanged.map((file) => file.key),
    options.dryRun,
    options.verbose === true,
  );
  const add = copyInCommand(form);

  if (add !== undefined) {
    say();
    say(
      `Uses these ${uiLibraries[stack.uiLibrary].label} components: ${form.copyIn?.components.join(" ") ?? ""}`,
    );
    say(pc.dim(`Add any your project lacks: ${seen(add)}`));
  }

  say();
  // The line holds the schema's path as it was given, and a file's name is
  // somebody else's text.
  say(pc.dim(seenCommand(stackToCommand(schemaArgument, stack, options.out))));
  printDiagnostics(leftOut);

  return 0;
};

/**
 * Exit code, returned rather than thrown so the wizard can reuse this path.
 *
 * The only run in its working directory while it lasts, like every command
 * that writes the manifest (`lock.ts`): this path keeps its own copy of the
 * writing steps, but the manifest it reads and writes back is the one the
 * others share. Not getting the lock is printed like any other failed run.
 */
export const runGenerate = (
  schemaArgument: string,
  options: GenerateOptions,
  cwd: string = process.cwd(),
): Promise<number> =>
  locked(
    { root: cwd, command: "generate", dryRun: options.dryRun },
    () => generateAndReport(schemaArgument, options, cwd),
    (refusal) => printRun(refusal),
  );
