import { promises as fs } from "node:fs";
import { resolve } from "node:path";

import { encodingOf } from "@formationjs/project";

import type { DeliveredFile } from "./deliver.js";
import { allAdded, unified } from "./diff.js";
import type { RunResult } from "./run.js";

/**
 * What a run would change, as lines: `--diff`.
 *
 * A dry run names the files it would write. Before taking a new version of
 * formation, or a schema somebody else changed, what a person wants to read
 * is what each file would lose and gain, and first of all the SQL that would
 * run against a database. So a run that was asked to show its changes is
 * given them here, after it has run and before it is printed: each file it
 * planned is read as it stands and set beside what would be written.
 *
 * After the run and not inside the delivery, which already read the same
 * files: a delivery's result is compared whole by everything that tests one,
 * and is what the MCP server hands on. What is on disk has not moved in
 * between, because a run that shows its changes writes nothing.
 */

/** SQL is what runs against a database, so a new file of it is shown whole. */
const isSql = (path: string): boolean => path.endsWith(".sql");

/** What is at a path now, or `undefined` where nothing can be read there. */
const held = (path: string): Promise<string | undefined> =>
  fs.readFile(path, "utf8").then(
    (text): string | undefined => text,
    (): string | undefined => undefined,
  );

const changesTo = async (file: DeliveredFile, cwd: string): Promise<DeliveredFile> => {
  // Only what would be written. A file that would be removed is named in the
  // run's list and has no lines to set beside anything; one that is the same
  // has none that differ.
  if (file.status !== "planned") return file;
  // Nor has one that is no text: its content is its bytes in base64.
  if (encodingOf(file.path) !== "utf8") return file;

  const before = await held(resolve(cwd, file.path));
  const lines =
    before === undefined
      ? // A new file is in the run's list as one to write, and its text is in
        // the JSON document. Printed whole, a first run would be thousands of
        // lines nobody asked to read: all but the SQL.
        isSql(file.path)
        ? allAdded(file.content)
        : []
      : unified(before, file.content);

  return lines.length === 0 ? file : { ...file, diff: lines.join("\n") };
};

/** The run, with the lines each file it would write differs by. */
export const withChanges = async (result: RunResult, cwd: string): Promise<RunResult> => ({
  ...result,
  files: await Promise.all(result.files.map((file) => changesTo(file, cwd))),
});

/** Whether a file's lines are all new ones: it is not there yet. */
const isNew = (file: DeliveredFile): boolean => (file.diff ?? "").startsWith("@@ -0,0 ");

/**
 * The files of a run that have lines to show, in the order they are shown:
 * SQL first, since it is what cannot be taken back, and of the SQL a new
 * file first, which is a migration and is what will run. Then the rest as
 * the run listed them.
 */
export const shownFirst = (files: readonly DeliveredFile[]): readonly DeliveredFile[] => {
  const shown = files.filter((file) => file.diff !== undefined);
  const sql = shown.filter((file) => isSql(file.path));

  return [
    ...sql.filter(isNew),
    ...sql.filter((file) => !isNew(file)),
    ...shown.filter((file) => !isSql(file.path)),
  ];
};
