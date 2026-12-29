import { readFile, stat } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";

import type { Diagnostic } from "@formationjs/core";
import { hasErrors, jsonText } from "@formationjs/core";

import { codeOf, messageOf } from "./cause.js";
import { commit } from "./commit.js";
import { staysInside } from "./contain.js";
import type { DeliveredFile } from "./deliver.js";
import { listed } from "./deliver.js";
import type { SchemaHeld } from "./dump-check.js";
import { heldToFormation } from "./dump-check.js";
import { readDump } from "./dump-read.js";
import { said, schemasFrom } from "./dump-schema.js";
import { statementsOf } from "./dump-tokens.js";
import { formatFiles } from "./format.js";
import { notText, readText } from "./read-text.js";
import type { RunResult } from "./run.js";
import { failedRun } from "./run.js";

/**
 * `formation schemas <dump.sql>`: a JSON Schema for each table of a database
 * that exists, read from a dump of its schema and never from the database.
 *
 * A dump and not a connection, so that formation is never given a way into
 * a database: what it reads is a file the person made and can read first,
 * and holds no row. What is read is in `dump-tokens.ts` (the statements),
 * `dump-read.ts` (the tables they describe), `dump-schema.ts` (a schema for
 * each) and `dump-check.ts` (what formation makes of each). Here is the run.
 *
 * A schema written here is the person's own from then on, like the config
 * `create` and `adopt` write: it is where they say what the dump could not
 * (a format, a field's meaning), and `formation add` reads it as they left
 * it. So it is not recorded in formation's manifest, which is the record of
 * files formation regenerates and replaces when nobody edited them. A file
 * that is there already is never replaced without `--force`, edited or not:
 * the run cannot tell an edit from a schema somebody wrote by hand, and the
 * manifest is not there to ask. A run that would replace one writes nothing
 * at all, as a blocked run writes nothing.
 */

export type SchemasOptions = Readonly<{
  /** The directory the schemas are written in, from the working directory. */
  out: string;
  /** Only these tables, by name or `schema.name`. Every table where it is empty. */
  tables: readonly string[];
  force: boolean;
  dryRun: boolean;
}>;

/**
 * The largest dump read. A schema-only dump of a large database is a few
 * megabytes; this is ten times the largest there is reason to expect, and
 * far short of what reading one costs a machine.
 */
export const MOST_BYTES = 32 * 1024 * 1024;

const IDENTITY = { command: "schemas" } as const;

const refused = (problem: "usage" | "input", message: string, source?: string): RunResult =>
  failedRun(IDENTITY, problem, [
    {
      ...said("dump/unreadable", message),
      ...(source === undefined ? {} : { source }),
    },
  ]);

/** Forward slashes, from the working directory: the path a run names a file by. */
const shownPath = (cwd: string, path: string): string => relative(cwd, path).split("\\").join("/");

/** A word on a command line as a shell takes it whole. */
const word = (text: string): string =>
  /^[A-Za-z0-9_./@:+-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;

/**
 * What to type next: `formation add` for each schema, with the name, the key
 * and the plural it needs, and one that points at others after them, as `add`
 * needs the resource a field points at to be in the project already. Schemas
 * that point at each other cannot be added one at a time in any order, and
 * are said as what they are.
 */
const nextSteps = (
  schemas: readonly SchemaHeld[],
  path: (schema: SchemaHeld) => string,
): readonly string[] => {
  const titles = new Set(schemas.map((schema) => schema.title));
  const ready = (schema: SchemaHeld, placed: readonly SchemaHeld[]): boolean =>
    schema.references.every(
      (title) =>
        title === schema.title || !titles.has(title) || placed.some((each) => each.title === title),
    );
  // At most one pass a schema: each pass places at least one, or none ever will.
  const ordered = schemas.reduce<readonly SchemaHeld[]>((placed) => {
    const next = schemas.filter((schema) => !placed.includes(schema) && ready(schema, placed));

    return [...placed, ...next];
  }, []);
  const circling = schemas.filter((schema) => !ordered.includes(schema));
  const add = (schema: SchemaHeld): string =>
    [
      `formation add ${word(path(schema))}`,
      ...(schema.name === undefined ? [] : [`--name ${word(schema.name)}`]),
      ...(schema.key === "id" ? [] : [`--key ${word(schema.key)}`]),
      ...(schema.plural === undefined ? [] : [`--plural ${word(schema.plural)}`]),
    ].join(" ");

  return [
    ...ordered.map(add),
    ...(circling.length === 0
      ? []
      : [
          `# ${circling.map((schema) => schema.title).join(", ")} point at each other: list them in formation.config.json together and run formation sync`,
        ]),
  ];
};

type Existing =
  | Readonly<{ kind: "read"; text: string | undefined }>
  | Readonly<{ kind: "refused"; cause: string }>;

const existing = (path: string): Promise<Existing> =>
  readFile(path, "utf8").then(
    (text): Existing => ({ kind: "read", text }),
    (cause: unknown): Existing =>
      codeOf(cause) === "ENOENT"
        ? { kind: "read", text: undefined }
        : { kind: "refused", cause: messageOf(cause) },
  );

export const executeSchemas = async (
  dumpArgument: string,
  options: SchemasOptions,
  cwd: string = process.cwd(),
): Promise<RunResult> => {
  const dumpPath = resolve(cwd, dumpArgument);
  const size = await stat(dumpPath).then(
    (found) => (found.isFile() ? found.size : undefined),
    () => undefined,
  );

  if (size === undefined) {
    return refused(
      "usage",
      `${dumpArgument} is not a file that can be read. Name the file pg_dump --schema-only wrote.`,
      dumpArgument,
    );
  }
  if (size > MOST_BYTES) {
    return refused(
      "input",
      `${dumpArgument} is ${Math.ceil(size / 1024 / 1024)} MiB, and a dump read is at most ${MOST_BYTES / 1024 / 1024} MiB. A schema-only dump is a few megabytes: this one holds rows, or much more than tables. Dump the schema alone (pg_dump --schema-only), or the tables wanted alone (--table).`,
      dumpArgument,
    );
  }

  const text = await readText(dumpPath);
  const unreadable = notText(text, `The dump ${dumpArgument}`);

  if (unreadable !== undefined || text.kind !== "text") {
    return refused(
      "usage",
      unreadable ?? `The dump ${dumpArgument} could not be read.`,
      dumpArgument,
    );
  }

  const dump = readDump(statementsOf(text.text));
  const read = schemasFrom(dump, { only: options.tables });
  const held = heldToFormation(read.schemas);
  const diagnostics: readonly Diagnostic[] = [...read.diagnostics, ...held.diagnostics];
  const name = basename(dumpPath);

  if (hasErrors(diagnostics)) return failedRun({ ...IDENTITY, name }, "usage", diagnostics);
  if (held.schemas.length === 0) {
    return failedRun({ ...IDENTITY, name }, "input", [
      ...diagnostics,
      said(
        "dump/unreadable",
        dump.tables.length === 0
          ? `${dumpArgument} describes no table: it holds no CREATE TABLE this can read. Make it with pg_dump --schema-only, as plain SQL (the default format, not -Fc).`
          : `None of the tables ${dumpArgument} describes can be written as a schema: the warnings above say why of each.`,
      ),
    ]);
  }

  const folder = resolve(cwd, options.out);
  const destinations = held.schemas.map((schema) => ({
    schema,
    destination: join(folder, schema.file),
  }));
  // Every file's name is made of letters, digits and hyphens, whatever the
  // table was called, so none can be spelt to leave the folder. What can
  // lead out is a link: a file of that name in the folder that is a link
  // to somewhere else, which `staysInside` follows.
  const astray = (
    await Promise.all(
      destinations.map(async ({ destination }) =>
        (await staysInside(folder, destination)) ? [] : [destination],
      ),
    )
  ).flat();

  if (astray.length > 0) {
    return failedRun({ ...IDENTITY, name }, "usage", [
      ...diagnostics,
      {
        severity: "error",
        code: "run/outside",
        message: `${listed(astray.map((path) => shownPath(cwd, path)))} ${astray.length === 1 ? "leads" : "lead"} outside ${options.out}: a link on the way leads somewhere else. Nothing was written. Replace the link, or name another --out.`,
      },
    ]);
  }

  const formatted = await formatFiles(
    destinations.map(({ schema, destination }) => ({
      file: { path: schema.file, content: `${jsonText(schema.document, 2)}\n` },
      destination,
    })),
    cwd,
  );

  // A schema that does not parse is formation's fault; a Prettier setup that
  // cannot be loaded is the project's, as it is for every other command.
  if (formatted.kind !== "formatted") {
    return failedRun({ ...IDENTITY, name }, formatted.kind === "unformattable" ? "bug" : "usage", [
      ...diagnostics,
      ...formatted.diagnostics,
    ]);
  }

  const looked = await Promise.all(
    formatted.files.map(async (file) => ({ file, there: await existing(file.destination) })),
  );
  const unseen = looked.find(({ there }) => there.kind === "refused");

  if (unseen !== undefined && unseen.there.kind === "refused") {
    return failedRun({ ...IDENTITY, name }, "io", [
      ...diagnostics,
      {
        severity: "error",
        code: "run/io",
        message: `The file system refused ${shownPath(cwd, unseen.file.destination)}. Nothing was written. It said: ${unseen.there.cause}`,
      },
    ]);
  }

  const there = (entry: (typeof looked)[number]): string | undefined =>
    entry.there.kind === "read" ? entry.there.text : undefined;
  const same = (entry: (typeof looked)[number]): boolean => there(entry) === entry.file.content;
  const taken = looked.filter((entry) => there(entry) !== undefined && !same(entry));

  if (taken.length > 0 && !options.force) {
    const paths = taken.map((entry) => shownPath(cwd, entry.file.destination));

    return failedRun({ ...IDENTITY, name }, "usage", [
      ...diagnostics,
      said(
        "dump/schema-exists",
        `${listed(paths)} ${paths.length === 1 ? "is" : "are"} there already, and a schema is its owner's once it is written: it is not replaced. Nothing was written. Name another --out, or pass --force to replace ${paths.length === 1 ? "it" : "them"} (with --diff first, to see what would be lost).`,
      ),
    ]);
  }

  const status = (entry: (typeof looked)[number]): DeliveredFile["status"] =>
    same(entry) ? "unchanged" : options.dryRun ? "planned" : "written";
  const files: readonly DeliveredFile[] = looked.map((entry) => ({
    path: shownPath(cwd, entry.file.destination),
    content: entry.file.content,
    status: status(entry),
  }));
  const next = nextSteps(held.schemas, (schema) => shownPath(cwd, join(folder, schema.file)));
  const done: RunResult = { ...IDENTITY, name, ok: true, files, diagnostics, next };

  if (options.dryRun) return done;

  const committed = await commit(
    looked
      .filter((entry) => !same(entry))
      .map((entry) => ({ destination: entry.file.destination, content: entry.file.content })),
  );

  // No `default` arm: every way a commit can end is one of these.
  switch (committed.kind) {
    case "committed":
      return done;
    case "failed":
      return failedRun({ ...IDENTITY, name }, "io", [
        ...diagnostics,
        {
          severity: "error",
          code: "run/io",
          message:
            committed.replaced.length === 0
              ? `The file system refused ${shownPath(cwd, committed.destination)}. Nothing was written. It said: ${committed.cause}`
              : `The file system refused ${shownPath(cwd, committed.destination)} after ${committed.replaced.map((path) => shownPath(cwd, path)).join(", ")} had been written. Nothing else was written. It said: ${committed.cause}`,
        },
      ]);
  }
};
