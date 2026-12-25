import { posix } from "node:path";

import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import {
  DATA_CACHE,
  DATA_PROVIDER,
  emitDataProvider,
  emitQueries,
} from "@formationjs/framework-react";
import type { AppPagesData, Queries, QueriesInput } from "@formationjs/framework-react";
import type { DataLibraryId } from "@formationjs/registry";
import { resolveData } from "@formationjs/registry";

/**
 * A project's data layer, from the name under `web` in its config to the
 * modules it is written as.
 *
 * The name is a library: what the generated pages keep answers in, one cache
 * for a caller, where a project wants its pages to share what the routes
 * answered. Left out, each page keeps what it was answered for itself, and
 * nothing here is reached.
 *
 * Two kinds of module follow from it. One for each resource, in its folder
 * (`queries.ts`), which its pages read and write through. And one for the
 * app, beside the module that lists the pages (`app` under `web`), which is
 * where the app that draws those pages is: the provider every page is drawn
 * under. So it needs `app`, and it needs pages for anything to read through
 * it, which is `list` as `page`.
 *
 * Nothing is installed for it. The modules import the library, and the
 * project adds the package: a run says which and at what version, for as
 * long as the project's manifest does not list it (`dataUninstalled`).
 */

/** The app's module, with no extension: what the module of pages imports it by. */
export const DATA_MODULE = "data";

/** What it ends in: it holds markup, as the module of pages does. */
const DATA_EXTENSION = "tsx";

const forward = (path: string): string => path.split("\\").join("/");

/** Where the app's module is written, as a path from the project's root: beside `app`. */
export const dataPath = (app: string): string =>
  posix.join(posix.dirname(forward(app)), `${DATA_MODULE}.${DATA_EXTENSION}`);

/** A module's name as another beside it imports it: with no folder and no extension. */
const beside = (path: string): string =>
  `./${posix.basename(forward(path)).replace(/\.[^.]+$/, "")}`;

/**
 * What writes each library's two modules, or nothing for one that is named
 * and not written yet. A record with an entry for every library the registry
 * names, so that one added there has to say here whether anything writes it.
 */
type DataEmitter = Readonly<{
  queries: (input: QueriesInput) => Queries;
  provider: (input: Readonly<{ pages: string }>) => string;
}>;

const EMITTERS: Readonly<Record<DataLibraryId, DataEmitter | undefined>> = {
  "tanstack-query": { queries: emitQueries, provider: emitDataProvider },
  // Its own design: one store serves an app and is the project's, so a cache
  // for each caller cannot be made beside the pages as it is above.
  "redux-toolkit": undefined,
};

/** A package the generated modules import, and the range they are written against. */
export type DataNeed = Readonly<{ name: string; range: string }>;

/**
 * What each library's modules import. The range is the one the examples
 * hold, which is the one generated code is compiled and run against, and a
 * test keeps the two the same. So it is also one `pnpm check:advisories`
 * has looked up.
 *
 * One package and not two: the library brings its core with it.
 */
export const DATA_NEEDS: Readonly<Record<DataLibraryId, readonly DataNeed[]>> = {
  "tanstack-query": [{ name: "@tanstack/react-query", range: "^5.108.9" }],
  "redux-toolkit": [],
};

/** The lists of a manifest that say a package is there to be imported. */
const LISTS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listedIn = (manifest: Readonly<Record<string, unknown>>, list: string): readonly string[] => {
  const packages = manifest[list];

  return isRecord(packages) ? Object.keys(packages) : [];
};

/**
 * What a project is told to add, where its pages read through a library its
 * manifest does not list.
 *
 * The key is set in a config that is there already, by hand or by
 * `formation add`, and nothing formation runs installs a package: so the
 * run that first writes the modules is where the project learns what they
 * import, and each run after it says so again until the manifest lists it.
 * Without this the first anybody hears is a build that cannot find a module.
 *
 * The manifest is handed in as it was read (`undefined` for one that is not
 * there or is not JSON), and nothing is said of a file that was not read: a
 * project that keeps its packages somewhere else is one this cannot speak for.
 *
 * It goes where React is listed. A front end that is bundled keeps what it
 * draws with among its development packages, and one that is not keeps it
 * among the others: the library is drawn with, so it is wanted beside React.
 */
export const dataUninstalled = (
  library: DataLibraryId,
  manifest: unknown,
  // The manifest's path, as the project says it: package.json.
  path: string,
): readonly Diagnostic[] => {
  if (!isRecord(manifest)) return [];

  const listed = LISTS.flatMap((list) => listedIn(manifest, list));
  const dev = listedIn(manifest, "devDependencies").includes("react");

  return DATA_NEEDS[library]
    .filter((need) => !listed.includes(need.name))
    .map((need) => ({
      severity: "warning",
      code: "project/data-uninstalled",
      message: `The pages read through ${need.name} ("data" under "web"), and ${path} does not list it: the generated modules import it and will not build until it is there. Add it, with the package manager the project is kept with: npm install ${dev ? "--save-dev " : ""}${need.name}@${need.range}`,
      source: path,
    }));
};

const invalid = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  path,
});

/**
 * Everything wrong with asking for a data layer in this project, each at the
 * key that holds it.
 *
 * The library first, and alone where it is refused: one the registry does
 * not have, or has and nothing writes yet, in the registry's own words for
 * either. What else the key needs is not said of a library that cannot be
 * had: "set app as well" is advice for a project that could then be written.
 */
export const dataProblems = (
  web: Readonly<{ list?: string; app?: string; data?: string }>,
  // What `list` has to be for pages to be written, as the project says it.
  page: string,
): readonly Diagnostic[] => {
  if (web.data === undefined) return [];

  const resolution = resolveData(web.data);

  if (resolution.kind === "invalid") {
    return resolution.diagnostics.map((diagnostic) => invalid(diagnostic.message, ["web", "data"]));
  }

  return [
    ...(web.list === page
      ? []
      : [
          invalid(
            `"data" is what the generated pages read through, and no pages are written: set "list" to ${JSON.stringify(page)} as well, or leave "data" out.`,
            ["web", "data"],
          ),
        ]),
    ...(web.app === undefined
      ? [
          invalid(
            `"data" keeps one cache for each caller in a module beside the one "app" names (${DATA_MODULE}.${DATA_EXTENSION}), and this project has no "app" under "web": set "app" as well, or leave "data" out.`,
            ["web", "data"],
          ),
        ]
      : // Two modules one import could mean, as with the theme's.
        beside(web.app) === `./${DATA_MODULE}`
        ? [
            invalid(
              `"app" is ${JSON.stringify(web.app)}, and the cache's module is written beside it as ${DATA_MODULE}.${DATA_EXTENSION}: the two would be one file. Give the module of pages another name, such as "pages.${DATA_EXTENSION}".`,
              ["web", "app"],
            ),
          ]
        : []),
    // Named, available, and with nothing here to write it: the registry was
    // changed and this was not.
    ...(EMITTERS[resolution.library] === undefined
      ? [
          invalid(
            `The registry lists data library "${resolution.library}" as available, but this CLI has nothing that writes it.`,
            ["web", "data"],
          ),
        ]
      : []),
  ];
};

/**
 * A project's data layer, once nothing is wrong with asking for it: which
 * library, what the module of pages is told of the provider, and the app's
 * module, not yet formatted and with no header.
 */
export type DataLayer = Readonly<{
  library: DataLibraryId;
  provider: AppPagesData;
  file: GeneratedFile;
}>;

/**
 * The data layer of a project that asks for one and can have it, and
 * nothing for every other: a project with no `data`, which is written as it
 * always was, and one whose `data` was refused, which is said elsewhere
 * (`dataProblems`).
 */
export const dataLayer = (
  web: Readonly<{ app?: string; data?: string }>,
): DataLayer | undefined => {
  if (web.data === undefined || web.app === undefined) return undefined;

  const resolution = resolveData(web.data);
  const emitter = resolution.kind === "valid" ? EMITTERS[resolution.library] : undefined;

  return resolution.kind === "invalid" || emitter === undefined
    ? undefined
    : {
        library: resolution.library,
        provider: { from: `./${DATA_MODULE}`, provider: DATA_PROVIDER, cache: DATA_CACHE },
        file: {
          path: dataPath(web.app),
          content: emitter.provider({ pages: beside(web.app) }),
        },
      };
};

/**
 * One resource's module of hooks, written for a library, or `undefined` for
 * a library nothing writes yet.
 */
export const queriesFor = (library: DataLibraryId, input: QueriesInput): Queries | undefined =>
  EMITTERS[library]?.queries(input);
