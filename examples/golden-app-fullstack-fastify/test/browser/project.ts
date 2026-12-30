import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Where this project is, for a browser's run: the package the app is in, and
// the folder of formation.config.json, which every path that file names is
// read from. The two are one folder where the service is TypeScript, and the
// second is a folder up where it is not.

const CONFIG_FILE = "formation.config.json";

/** The package the app is in: this one. */
export const PACKAGE = resolve(import.meta.dirname, "..", "..");

/** The project's root. */
export const PROJECT =
  [PACKAGE, dirname(PACKAGE)].find((folder) => existsSync(join(folder, CONFIG_FILE))) ?? PACKAGE;

/**
 * A file of the project as JSON: the config, or a schema it names. Without
 * the mark some editors begin a file with (U+FEFF), which formation takes
 * off where it reads the same file and `JSON.parse` refuses. Left on, a
 * schema saved from such an editor would stop every test here from loading.
 */
export const written = (path: string): unknown =>
  JSON.parse(readFileSync(join(PROJECT, path), "utf8").replace(/^\uFEFF/, ""));

/** What formation.config.json says, for whoever asks to say what they read of it. */
export const configured = <Read>(): Read => written(CONFIG_FILE) as Read;

/** What one record's page draws under it: another resource, the field of its records that points here, and how. */
type Under = Readonly<{ list: string; by: string; as?: "list" | "stream" }>;

/** An entry of the config, as far as where its fields go on a record's own page. */
type Entry = Readonly<{
  layout?: Readonly<{
    details?: readonly string[];
    under?: readonly Under[];
  }>;
}>;

/**
 * What the config says of how a resource is laid out, or nothing where it says none.
 *
 * `mounted` is the service's resources, in the order it mounts them, and
 * `resource` is one of them. That is the order the config lists them in, one
 * for each entry, so an entry is found by its place: it has no name of its
 * own to be found by. Where the two are not of one length no place says
 * whose an entry is, and nothing is read.
 */
const layoutOf = (resource: string, mounted: readonly string[]): Entry["layout"] => {
  const entries = configured<Readonly<{ resources?: readonly Entry[] }>>().resources ?? [];

  return entries.length === mounted.length ? entries[mounted.indexOf(resource)]?.layout : undefined;
};

/**
 * The fields one record of a resource shows where it is read on its own, as
 * the config chooses them ("details", under "layout"): those and no others
 * are drawn. Nothing where it chooses none, and the page shows every field.
 */
export const detailsOf = (
  resource: string,
  mounted: readonly string[],
): readonly string[] | undefined => layoutOf(resource, mounted)?.details;

/**
 * What is drawn under one record of a resource, on its own page ("under", in
 * "layout"): each another resource, as its list or as a stream of its records.
 */
export const underOf = (resource: string, mounted: readonly string[]): readonly Under[] =>
  layoutOf(resource, mounted)?.under ?? [];
