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

/** What formation.config.json says, for whoever asks to say what they read of it. */
export const configured = <Read>(): Read =>
  JSON.parse(readFileSync(join(PROJECT, CONFIG_FILE), "utf8")) as Read;
