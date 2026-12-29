import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { executeCreate } from "./project.js";
import type { RunResult } from "./run.js";

// What the tests of `project.ts` share: a throwaway directory, a project
// created in one, and how the result of a run is read.
//
// Whole projects, created and changed in throwaway directories. That a created
// project installs, typechecks, passes its tests and serves over HTTP is the
// golden app's job (examples/golden-app); here it is the commands' own rules:
// what each writes, what each refuses, and what each leaves untouched.
//
// These tests were one file, `project.test.ts`, and it took 11 to 20 minutes
// on CI, most of the `check` job. vitest gives a file one worker, so 278 tests
// that each create a project ran one after another while the other workers
// had nothing left to do. They are nine files now, cut between the `describe`
// blocks of the one, with no test changed:
//
//   project-create.test.ts    the frameworks a project is composed for, and `create`
//   project-deploy.test.ts    what a created project is deployed with
//   project-template.test.ts  a template of somebody's own, and the full-stack template
//   project-sync.test.ts      `sync`, names across a project, a confined run, migrations
//   project-removed.test.ts   files a project no longer generates
//   project-add.test.ts       `add`, for one resource and for a whole document
//   project-callers.test.ts   who is calling, what goes on record, whose records
//   project-browser.test.ts   the `web` section, and every refusal of one
//   project-pages.test.ts     the module of pages, and a list that is followed
//
// And eight written since, each as a file of its own from the start:
//
//   project-graphql.test.ts      a project that answers GraphQL
//   project-create-keys.test.ts  `create --data` and `create --graphql`
//   project-mcp.test.ts          a project with tools for an agent, and `create --mcp`
//   project-create-tests.test.ts `create --tests`, a browser's own run of the app
//   project-create-ui.test.ts    `create --ui`, what the app is drawn with
//   own-schemas.test.ts          `create --resources`, a project of one's own schemas
//   own-schemas-names.test.ts    what each of those is called, and what `create` refuses
//   project-list-pick.test.ts    the control over a list for a field that points at a record
//
// A file here should stay under a few minutes run alone. A `describe` that
// outgrows that goes into a file of its own, and is not added to a neighbour.
//
// Nothing is set up once and shared between tests, which is what lets them be
// cut anywhere: every test makes a directory of its own (`mkdtemp`, so no two
// files running side by side are handed the same one), creates its own
// project in it and removes it. A file runs alone, and in any order.
//
// Not a `.test.ts`, which vitest would run and find no test in. It is no part
// of the package either: `tsconfig.json` leaves `*.test-kit.ts` out of the
// build as it leaves the tests out, and `scripts/ci-jobs.mjs` counts a change
// to it a change to tests. Both hold only while nothing that is built imports
// it. Something that did would have it built with it, and
// `scripts/check-packages.mjs` refuses a package that ships one.
//
// `project-data.test.ts`, the `project-look-*.test.ts` files (with a kit of
// their own, `project-look.test-kit.ts`) and `project-web.test.ts` are older
// than this file and keep helpers of their own, which differ.

export const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/schemas/${name}`, import.meta.url));

export type Project = Readonly<{
  root: string;
  read: (path: string) => Promise<string | undefined>;
}>;

export const inDirectory = async (body: (directory: string) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-"));

  try {
    await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

export const run = { force: false, dryRun: false };
export const create = { ...run, template: "service", cli: "^0.0.0" };

/** A freshly created service project, handed to the test. */
export const inProject = (body: (project: Project) => Promise<void>): Promise<void> =>
  inDirectory(async (directory) => {
    const root = join(directory, "app");
    const created = await executeCreate("app", create, directory);

    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

    await body({ root, read: (path) => readFile(join(root, path), "utf8").catch(() => undefined) });
  });

export const paths = (result: RunResult): readonly string[] =>
  result.files.map((file) => file.path);

export const statuses = (result: RunResult): readonly string[] => [
  ...new Set(result.files.map((file) => file.status)),
];

/** What stopped a run. One that failed also carries the warnings it gathered on the way. */
export const errors = (result: RunResult): RunResult["diagnostics"] =>
  result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
