import type { Diagnostic } from "@formationjs/core";

import type {
  DataLibraryId,
  FrameworkId,
  SchemaLibraryId,
  StateLibraryId,
  Status,
  TestRunnerId,
  UiLibraryId,
} from "./catalog.js";
import {
  dataLibraries,
  dataLibraryIds,
  frameworkIds,
  frameworks,
  schemaLibraries,
  schemaLibraryIds,
  stateLibraries,
  stateLibraryIds,
  testRunnerIds,
  testRunners,
  uiLibraries,
  uiLibraryIds,
} from "./catalog.js";
import type { AuthId } from "./server.js";

export type Syntax = "ts" | "js";

export type StackSelection = Readonly<{
  framework: string;
  stateLibrary: string;
  /** A UI library id, optionally pinned to a major: `mui` or `mui@7`. */
  uiLibrary: string;
  schemaLibrary: string;
  syntax: string;
  testRunners: readonly string[];
}>;

export type Stack = Readonly<{
  framework: FrameworkId;
  stateLibrary: StateLibraryId;
  uiLibrary: UiLibraryId;
  /** The major the output targets; absent for a library with nothing to pin. */
  uiMajor?: number;
  schemaLibrary: SchemaLibraryId;
  syntax: Syntax;
  testRunners: readonly TestRunnerId[];
}>;

/**
 * Callers `switch` on `kind` rather than catching — an unsupported stack is an
 * ordinary answer to "is this combination legal?", not an exception.
 */
export type StackResolution =
  | Readonly<{ kind: "valid"; stack: Stack }>
  | Readonly<{ kind: "invalid"; diagnostics: readonly Diagnostic[] }>;

type Lookup<Id extends string> =
  Readonly<{ kind: "found"; id: Id }> | Readonly<{ kind: "problem"; problem: Diagnostic }>;

const unknownOption = (kind: string, value: string, known: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "stack/unknown-option",
  message: `Unknown ${kind} "${value}". Known: ${known.join(", ")}.`,
});

const notYetImplemented = (kind: string, value: string): Diagnostic => ({
  severity: "error",
  code: "stack/incompatible",
  message: `${kind} "${value}" is on the roadmap but not implemented yet.`,
});

const incompatible = (message: string): Diagnostic => ({
  severity: "error",
  code: "stack/incompatible",
  message,
});

/**
 * Looks a value up in a catalog, distinguishing "no such thing" from "planned".
 * Takes the id list and a status accessor rather than the catalog itself, so
 * `find` narrows to `Id` without an assertion.
 */
const pick = <Id extends string>(
  kind: string,
  value: string,
  ids: readonly Id[],
  statusOf: (id: Id) => Status,
): Lookup<Id> => {
  const match = ids.find((id) => id === value);

  if (match === undefined) return { kind: "problem", problem: unknownOption(kind, value, ids) };
  if (statusOf(match) !== "available") {
    return { kind: "problem", problem: notYetImplemented(kind, value) };
  }
  return { kind: "found", id: match };
};

const problemOf = <Id extends string>(lookup: Lookup<Id>): readonly Diagnostic[] =>
  lookup.kind === "problem" ? [lookup.problem] : [];

/** Splits `mui@7` into the library id and the pinned major, if any. */
export const uiSelection = (value: string): Readonly<{ id: string; major: string | undefined }> => {
  const at = value.indexOf("@");

  return at === -1
    ? { id: value, major: undefined }
    : { id: value.slice(0, at), major: value.slice(at + 1) };
};

type MajorLookup =
  | Readonly<{ kind: "found"; major: number | undefined }>
  | Readonly<{ kind: "problem"; problem: Diagnostic }>;

/**
 * An unsupported major is refused rather than approximated. Output is verified
 * against each listed major's real type declarations; emitting for an unlisted
 * one would be claiming a check that was never run.
 */
const pickMajor = (id: UiLibraryId, requested: string | undefined): MajorLookup => {
  const library = uiLibraries[id];
  const majors = library.majors;

  if (majors === undefined) {
    return requested === undefined
      ? { kind: "found", major: undefined }
      : {
          kind: "problem",
          problem: incompatible(
            `UI library "${id}" takes no version; write "${id}", not "${id}@${requested}".`,
          ),
        };
  }
  if (requested === undefined) return { kind: "found", major: majors.current };

  const major = majors.supported.find((supported) => String(supported) === requested);

  return major === undefined
    ? {
        kind: "problem",
        problem: incompatible(
          `${library.label} ${requested} is not a supported target. Supported: ${majors.supported
            .map((supported) => `${id}@${supported}`)
            .join(", ")} (bare "${id}" means ${id}@${majors.current}).`,
        ),
      }
    : { kind: "found", major };
};

export const resolveStack = (selection: StackSelection): StackResolution => {
  const ui = uiSelection(selection.uiLibrary);

  const framework = pick(
    "framework",
    selection.framework,
    frameworkIds,
    (id) => frameworks[id].status,
  );
  const stateLibrary = pick(
    "state library",
    selection.stateLibrary,
    stateLibraryIds,
    (id) => stateLibraries[id].status,
  );
  const uiLibrary = pick("UI library", ui.id, uiLibraryIds, (id) => uiLibraries[id].status);
  const schemaLibrary = pick(
    "schema library",
    selection.schemaLibrary,
    schemaLibraryIds,
    (id) => schemaLibraries[id].status,
  );
  const runners = selection.testRunners.map((runner): Lookup<TestRunnerId> => {
    const picked = pick("test runner", runner, testRunnerIds, (id) => testRunners[id].status);

    // A stack is what one form is made with, and a browser's run is of an app.
    return picked.kind === "found" && testRunners[picked.id].style === "browser"
      ? {
          kind: "problem",
          problem: incompatible(
            `${testRunners[picked.id].label} runs a whole app in a browser, and one form is no app to start. It is asked for where a project is created: formation create --tests ${picked.id}.`,
          ),
        }
      : picked;
  });

  // "js" is a real option the flag accepts, but no printer emits it yet. Saying
  // so beats silently writing TypeScript for someone who asked for JavaScript.
  const syntaxProblems: readonly Diagnostic[] =
    selection.syntax === "ts"
      ? []
      : selection.syntax === "js"
        ? [notYetImplemented("syntax", "js")]
        : [unknownOption("syntax", selection.syntax, ["ts", "js"])];

  const majorLookup: MajorLookup =
    uiLibrary.kind === "found"
      ? pickMajor(uiLibrary.id, ui.major)
      : { kind: "found", major: undefined };

  const lookupProblems = [
    ...problemOf(framework),
    ...problemOf(stateLibrary),
    ...problemOf(uiLibrary),
    ...(majorLookup.kind === "problem" ? [majorLookup.problem] : []),
    ...problemOf(schemaLibrary),
    ...runners.flatMap(problemOf),
  ];

  // Cross-checks only run once every individual option is known — otherwise
  // "vue is not implemented" would be followed by a bogus "mui doesn't
  // support vue", which reads like two problems when there is one.
  if (
    lookupProblems.length > 0 ||
    syntaxProblems.length > 0 ||
    framework.kind !== "found" ||
    stateLibrary.kind !== "found" ||
    uiLibrary.kind !== "found" ||
    majorLookup.kind !== "found" ||
    schemaLibrary.kind !== "found"
  ) {
    return { kind: "invalid", diagnostics: [...lookupProblems, ...syntaxProblems] };
  }

  const stack: Stack = {
    framework: framework.id,
    stateLibrary: stateLibrary.id,
    uiLibrary: uiLibrary.id,
    ...(majorLookup.major === undefined ? {} : { uiMajor: majorLookup.major }),
    schemaLibrary: schemaLibrary.id,
    syntax: "ts",
    testRunners: runners.flatMap((runner) => (runner.kind === "found" ? [runner.id] : [])),
  };

  const crossChecks: readonly Diagnostic[] = [
    ...(stateLibraries[stack.stateLibrary].frameworks.includes(stack.framework)
      ? []
      : [
          incompatible(
            `State library "${stack.stateLibrary}" does not support ${frameworks[stack.framework].label}.`,
          ),
        ]),
    ...(uiLibraries[stack.uiLibrary].frameworks.includes(stack.framework)
      ? []
      : [
          incompatible(
            `UI library "${stack.uiLibrary}" does not support ${frameworks[stack.framework].label}.`,
          ),
        ]),
  ];

  return crossChecks.length > 0
    ? { kind: "invalid", diagnostics: crossChecks }
    : { kind: "valid", stack };
};

/** Options the wizard should offer, given what has been chosen so far. */
export const compatibleStateLibraries = (framework: FrameworkId): readonly StateLibraryId[] =>
  stateLibraryIds.filter(
    (id) =>
      stateLibraries[id].status === "available" &&
      stateLibraries[id].frameworks.includes(framework),
  );

export const compatibleUiLibraries = (framework: FrameworkId): readonly UiLibraryId[] =>
  uiLibraryIds.filter(
    (id) =>
      uiLibraries[id].status === "available" && uiLibraries[id].frameworks.includes(framework),
  );

/**
 * A UI library and its major, for a caller with nothing else to resolve: a
 * component that is only drawn (a table) has no state library, so there is no
 * whole stack to ask about.
 */
export type UiChoice = Pick<Stack, "uiLibrary" | "uiMajor">;

export type UiResolution =
  | Readonly<{ kind: "valid"; ui: UiChoice }>
  | Readonly<{ kind: "invalid"; diagnostics: readonly Diagnostic[] }>;

/**
 * `resolveStack`'s answer about the UI library alone, by the same three
 * checks in the same words: it is one the registry has, the major asked for is
 * one it supports, and it runs under the framework.
 */
export const resolveUi = (value: string, framework: FrameworkId): UiResolution => {
  const asked = uiSelection(value);
  const library = pick("UI library", asked.id, uiLibraryIds, (id) => uiLibraries[id].status);

  if (library.kind === "problem") return { kind: "invalid", diagnostics: [library.problem] };

  const major = pickMajor(library.id, asked.major);

  if (major.kind === "problem") return { kind: "invalid", diagnostics: [major.problem] };

  return uiLibraries[library.id].frameworks.includes(framework)
    ? {
        kind: "valid",
        ui: {
          uiLibrary: library.id,
          ...(major.major === undefined ? {} : { uiMajor: major.major }),
        },
      }
    : {
        kind: "invalid",
        diagnostics: [
          incompatible(
            `UI library "${library.id}" does not support ${frameworks[framework].label}.`,
          ),
        ],
      };
};

export type TestsResolution =
  | Readonly<{ kind: "valid"; runner: TestRunnerId }>
  | Readonly<{ kind: "invalid"; diagnostics: readonly Diagnostic[] }>;

/**
 * Whether a created project can be given a browser's run by this runner, when
 * its callers are identified this way: the runner is one the registry has and
 * something writes, it is a browser's and not a component's, and it is
 * written for that way of asking who is calling. Playwright's is written for
 * each there is today, so the last refuses nothing until there is another.
 *
 * Which templates have the files is not asked here. That is a template's to
 * offer, and the registry knows none of them.
 */
export const resolveTests = (value: string, auth: AuthId): TestsResolution => {
  const picked = pick("test runner", value, testRunnerIds, (id) => testRunners[id].status);

  if (picked.kind === "problem") return { kind: "invalid", diagnostics: [picked.problem] };

  const runner = testRunners[picked.id];
  const written = runner.auths ?? [];

  return runner.style === "browser" && !written.includes(auth)
    ? {
        kind: "invalid",
        diagnostics: [
          incompatible(
            `${runner.label}'s run of an app is not written for one created with --auth ${auth}. It is written for --auth: ${written.join(", ")}.`,
          ),
        ],
      }
    : { kind: "valid", runner: picked.id };
};

export type DataResolution =
  | Readonly<{ kind: "valid"; library: DataLibraryId }>
  | Readonly<{ kind: "invalid"; diagnostics: readonly Diagnostic[] }>;

/**
 * Whether a name is a data library a project can be generated with today, by
 * the lookup every other choice goes through and so in its words: one the
 * registry does not have is unknown, and one it has and nothing writes yet is
 * on the roadmap.
 *
 * Asked by itself and not as part of a stack. A stack is what one form is
 * made with, and this is the app's: it says nothing about a form, and a
 * project may leave it out.
 */
export const resolveData = (value: string): DataResolution => {
  const library = pick("data library", value, dataLibraryIds, (id) => dataLibraries[id].status);

  return library.kind === "problem"
    ? { kind: "invalid", diagnostics: [library.problem] }
    : { kind: "valid", library: library.id };
};
