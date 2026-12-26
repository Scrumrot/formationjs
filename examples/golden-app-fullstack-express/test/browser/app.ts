import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { themeAs } from "@formationjs/cli";
import type { Plugin } from "vite";
import { build, mergeConfig, normalizePath } from "vite";

import { APP, HOST, SERVICE } from "./addresses";
import { TOLD_APP } from "./callers";
import { tell } from "./settings";

// The app as it is deployed, for a browser's run: built by the project's own
// `vite.config.ts`, and served by its own `src/web-server.ts` with the policy
// that server sends. A style the policy keeps out of the page is then missing
// here too, which no development server would show.
//
// One thing is not as deployed. A theme is light, or dark, or whichever the
// reader's system prefers (`"mode"`, in formation.config.json), and this run
// looks at both. So the app is built with the theme formation would write for
// the last of the three, and the browser says which it prefers. Everything
// else of the theme is the project's own. A project that keeps its theme some
// other way is built as it is.

const ROOT = resolve(import.meta.dirname, "..", "..");

/** Under `dist/`, and not where `npm run build` leaves the app. */
const BUILT = join(ROOT, "dist", "browser");

const { web } = JSON.parse(readFileSync(join(ROOT, "formation.config.json"), "utf8")) as Readonly<{
  web?: Parameters<typeof themeAs>[0];
}>;
const both = web === undefined ? undefined : themeAs(web, "system");

/** The theme's module, read as the one that follows the browser. */
const followsTheBrowser = (path: string, content: string): Plugin => {
  const module = normalizePath(join(ROOT, path));

  return {
    name: "follows-the-browser",
    enforce: "pre",
    load: (id) => (normalizePath(id) === module ? content : null),
  };
};

// Where the pages ask, said before the build reads it. A terminal or an env
// file that names a service somewhere else would have the browser make and
// remove its records there, and what a process is told comes before a file.
// Where somebody signs in is said the same way, and again to what serves the
// app, whose word the page takes over what it was built with.
//
// And whatever this terminal has set, the pages may ask this origin and where
// somebody signs in, and the service is sent no header but the project's own.
tell({ ...TOLD_APP, VITE_API_URL: "/api" }, ["WEB_CONNECT", "API_FORWARD_HEADERS"]);

// Loaded after that and not with the rest above: it is the project's own file
// and may read a setting as it is loaded.
const { default: app } = await import("../../vite.config");

await build(
  mergeConfig(app, {
    configFile: false,
    root: ROOT,
    logLevel: "error",
    plugins: both === undefined ? [] : [followsTheBrowser(both.path, both.content)],
    build: { outDir: join(BUILT, "dist", "web"), emptyOutDir: true },
  }),
);

Object.assign(process.env, { PORT: String(APP.port), HOST, API_URL: SERVICE.url });
// It serves `dist/web` of wherever it is started.
process.chdir(BUILT);

await import("../../src/web-server");
