import { posix } from "node:path";

import type { Diagnostic, GeneratedFile, ThemeMode, ThemeTokens } from "@formationjs/core";
import type { UiLibraryId } from "@formationjs/registry";
import { uiLibraryIds, uiSelection } from "@formationjs/registry";
import { emitMuiTheme } from "@formationjs/ui-mui";

/**
 * A project's theme, from the tokens under `web` in its config to the one
 * module they are written as.
 *
 * The tokens are the config's and are the same whatever draws the app. The
 * module is a UI library's own (its theme, made by its own function), so
 * which library it is decides what is written, and whether anything can be.
 *
 * The module goes beside the one that lists the pages (`app` under `web`),
 * because that is where the app that draws those pages is: its entry imports
 * `./theme` as it imports `./pages`. So a theme needs `app`, and a project
 * that mounts its pages some other way has nowhere a theme would be found.
 */

/** The module's name, with no extension: what the app's entry imports it by. */
export const THEME_MODULE = "theme";

const forward = (path: string): string => path.split("\\").join("/");

/** Where the theme is written, as a path from the project's root: beside `app`. */
export const themePath = (app: string): string =>
  posix.join(posix.dirname(forward(app)), `${THEME_MODULE}.ts`);

/**
 * Why each UI library has no theme written for it, or nothing for one that
 * has. A record with an entry for every library the registry names, so that
 * one added there has to say here whether the tokens reach it.
 *
 * shadcn is refused and not attempted. Its theme is the CSS variables of the
 * app's own stylesheet, a file the app owns from the day shadcn is set up,
 * and what a colour is written as there differs between the versions of
 * Tailwind an app may be on. Tokens written into it would be an edit to
 * somebody's file, which is the thing layout and theme as data are for
 * avoiding.
 */
const NO_THEME: Readonly<Record<UiLibraryId, string | undefined>> = {
  mui: undefined,
  shadcn:
    'whose colours and corners are the CSS variables of the app\'s own stylesheet, which formation does not write: leave "theme" out, and set them there',
  mantine: 'for which no theme is written yet: leave "theme" out',
  vuetify: 'for which no theme is written yet: leave "theme" out',
};

const invalid = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  path,
});

/**
 * Everything wrong with asking for a theme in this project, each at the key
 * that holds it. `library` is absent where `ui` itself was refused: that is
 * said at its own key, and a second sentence here about the same mistake
 * would be noise.
 */
export const themeProblems = (
  web: Readonly<{ ui: string; app?: string; theme?: ThemeTokens }>,
  library: UiLibraryId | undefined,
): readonly Diagnostic[] => {
  if (web.theme === undefined) return [];

  const refused = library === undefined ? undefined : NO_THEME[library];

  return [
    ...(refused === undefined
      ? []
      : [
          invalid(
            `"theme" is written as a Material UI theme, and "ui" is ${JSON.stringify(web.ui)}, ${refused}.`,
            ["web", "theme"],
          ),
        ]),
    ...(web.app === undefined
      ? [
          invalid(
            `"theme" is written as a module beside the one "app" names (${THEME_MODULE}.ts, which the app's entry imports), and this project has no "app" under "web": set "app" as well, or leave "theme" out.`,
            ["web", "theme"],
          ),
        ]
      : // Two modules one import could mean: `./theme` is `theme.ts` and
        // `theme.tsx` alike, and which a bundler picks is its own business.
        posix.basename(forward(web.app)).replace(/\.[^.]+$/, "") === THEME_MODULE
        ? [
            invalid(
              `"app" is ${JSON.stringify(web.app)}, and the theme is written beside it as ${THEME_MODULE}.ts: an import of "./${THEME_MODULE}" could then mean either. Give the module of pages another name, such as "pages.tsx".`,
              ["web", "app"],
            ),
          ]
        : []),
  ];
};

/**
 * The theme's module, where the project asks for one: not yet formatted, and
 * with no header. Nothing for a project with no theme, which is every
 * project made before there were tokens: such a project is written as it
 * always was, and its app keeps the entry it has.
 *
 * No `default`: a library given a theme has to be given a writer here.
 */
export const themeFile = (
  web: Readonly<{ app?: string; theme?: ThemeTokens }>,
  library: UiLibraryId,
): GeneratedFile | undefined => {
  if (web.theme === undefined || web.app === undefined) return undefined;

  switch (library) {
    case "mui":
      return { path: themePath(web.app), content: emitMuiTheme(web.theme) };
    case "shadcn":
    case "mantine":
    case "vuetify":
      return undefined;
  }
};

/**
 * The theme a project's config asks for, as it would be written were its mode
 * this one: the module's path and its source. Nothing where the config has no
 * theme, or names a library none is written for.
 *
 * For a run that has to see an app both ways (the browser's run a project is
 * created with, `--tests playwright`), and exported for it. A mode is one
 * token of a config, so an app created light is never drawn dark until
 * somebody changes the token, which is the day a colour that cannot be read
 * is found. Handed what the generator writes and not a dark palette of its
 * own, the run measures the colours that day would bring.
 *
 * `web` is the config's section as it was parsed from the file, `ui` with the
 * major it may be pinned to.
 */
export const themeAs = (
  web: Readonly<{ ui: string; app?: string; theme?: ThemeTokens }>,
  mode: ThemeMode,
): GeneratedFile | undefined => {
  const { id } = uiSelection(web.ui);
  const library = uiLibraryIds.find((known) => known === id);

  return web.theme === undefined || library === undefined
    ? undefined
    : themeFile({ ...web, theme: { ...web.theme, mode } }, library);
};
