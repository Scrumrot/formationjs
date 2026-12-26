import type { AuthId } from "./server.js";

/**
 * The single source of truth for what stacks exist. Both CLI surfaces read it:
 * the wizard filters each question's options against it, the raw CLI validates
 * flags against it. That shared dependency is what keeps the two modes from
 * drifting into two products with different ideas of what's supported.
 */

/**
 * `planned` entries are listed on purpose. A user who types `--framework vue`
 * deserves "planned, not yet implemented" rather than "unknown framework" —
 * the first is a roadmap, the second looks like a typo. The wizard hides
 * planned entries; the flag parser names them.
 */
export type Status = "available" | "planned";

// Ids are declared as unions rather than inferred from the objects below with
// `as const`. Inference would type each entry's `frameworks` as a literal tuple
// (`readonly ["react"]`), so `.includes(someFrameworkId)` would not typecheck.
// The duplication is checked in both directions: `Record` demands every id, and
// excess-property checking rejects any that isn't declared.

export type FrameworkId = "react" | "vue" | "svelte" | "solid" | "preact" | "angular" | "lit";

/**
 * What holds the form's state. One axis for both a bare state library (zustand,
 * where the generator emits the whole store) and a form library (formstand,
 * react-hook-form, where it emits calls into one): to the generator they answer
 * the same question — where values live and how a field binds — and a project
 * picks exactly one of them.
 */
export type StateLibraryId =
  "zustand" | "formstand" | "react-hook-form" | "tanstack-form" | "formik" | "final-form";

export type UiLibraryId = "mui" | "shadcn" | "mantine" | "vuetify";

/**
 * What the generated pages keep answers in, where a project wants one cache
 * for all of them. A second choice beside the state library and not a value
 * of it: that one holds what a form is typed into, and this one holds what
 * the routes answered.
 */
export type DataLibraryId = "tanstack-query" | "redux-toolkit";

export type SchemaLibraryId =
  "zod" | "json-schema" | "openapi" | "typebox" | "valibot" | "arktype" | "yup";

export type TestRunnerId = "vitest" | "jest" | "playwright";

export type Framework = Readonly<{
  label: string;
  status: Status;
  /** Peer range the generated code targets. */
  versions: string;
  /** Extension for generated component files. */
  extension: string;
  /** Which ComponentIR printer serializes for this framework. */
  printer: "jsx" | "vue-sfc" | "svelte" | "angular" | "lit";
  /** Testing Library binding used by the component-spec emitters. */
  testingLibrary: string;
}>;

export type StateLibrary = Readonly<{
  label: string;
  status: Status;
  package: string;
  frameworks: readonly FrameworkId[];
}>;

export type UiLibrary = Readonly<{
  label: string;
  status: Status;
  frameworks: readonly FrameworkId[];
  /**
   * shadcn is copy-in source rather than a dependency, so "generate a form"
   * means something different on a fresh repo (see docs/plan.md §12). The
   * emitter needs to know which model it's dealing with.
   */
  distribution: "dependency" | "copy-in";
  /**
   * Majors the generated output is verified against, for libraries selected as
   * `id@major`. Absent for a library with nothing to pin (copy-in source has
   * no installed version to target).
   */
  majors?: Readonly<{ supported: readonly number[]; current: number }>;
}>;

export type DataLibrary = Readonly<{
  label: string;
  status: Status;
  /** The package a generated module imports it from, which the project installs. */
  package: string;
}>;

export type SchemaLibrary = Readonly<{
  label: string;
  status: Status;
  package: string;
  /** How ingest reaches FormIR — see docs/plan.md §4. */
  route: "native-json-schema" | "to-json-schema" | "introspection";
}>;

export type TestRunner = Readonly<{
  label: string;
  status: Status;
  /**
   * Component specs render and assert; browser specs navigate and assert. Not
   * the same test emitted twice, which is why `generate --tests` takes a list.
   *
   * It also says where a runner can be asked for. A component spec goes beside
   * one form (`generate`). A browser spec needs an app to start and an address
   * to open, which one form has not, so it is a created project's (`create`).
   */
  style: "component" | "browser";
  /**
   * For a browser's run, the ways of asking who is calling it is written for.
   * A run that does not know how to be somebody is shown an app that asks who
   * it is, and nothing else. Absent for a component's, which meets no service.
   */
  auths?: readonly AuthId[];
}>;

export const frameworks: Readonly<Record<FrameworkId, Framework>> = {
  react: {
    label: "React",
    status: "available",
    versions: ">=18",
    extension: "tsx",
    printer: "jsx",
    testingLibrary: "@testing-library/react",
  },
  vue: {
    label: "Vue",
    status: "planned",
    versions: ">=3.4",
    extension: "vue",
    printer: "vue-sfc",
    testingLibrary: "@testing-library/vue",
  },
  svelte: {
    label: "Svelte",
    status: "planned",
    versions: ">=5",
    extension: "svelte",
    printer: "svelte",
    testingLibrary: "@testing-library/svelte",
  },
  solid: {
    label: "Solid",
    status: "planned",
    versions: ">=1.8",
    extension: "tsx",
    printer: "jsx",
    testingLibrary: "@solidjs/testing-library",
  },
  preact: {
    label: "Preact",
    status: "planned",
    versions: ">=10",
    extension: "tsx",
    printer: "jsx",
    testingLibrary: "@testing-library/preact",
  },
  angular: {
    label: "Angular",
    status: "planned",
    versions: ">=17",
    extension: "ts",
    printer: "angular",
    testingLibrary: "@testing-library/angular",
  },
  lit: {
    label: "Lit",
    status: "planned",
    versions: ">=3",
    extension: "ts",
    printer: "lit",
    testingLibrary: "@testing-library/dom",
  },
};

export const stateLibraries: Readonly<Record<StateLibraryId, StateLibrary>> = {
  zustand: {
    label: "Zustand",
    status: "available",
    package: "zustand",
    frameworks: ["react"],
  },
  formstand: {
    label: "formstand",
    status: "available",
    package: "formstand",
    frameworks: ["react"],
  },
  "react-hook-form": {
    label: "React Hook Form",
    status: "available",
    package: "react-hook-form",
    frameworks: ["react"],
  },
  "tanstack-form": {
    label: "TanStack Form",
    status: "available",
    package: "@tanstack/react-form",
    frameworks: ["react", "vue", "solid", "svelte"],
  },
  formik: {
    label: "Formik",
    status: "planned",
    package: "formik",
    frameworks: ["react"],
  },
  "final-form": {
    label: "React Final Form",
    status: "planned",
    package: "react-final-form",
    frameworks: ["react"],
  },
};

export const uiLibraries: Readonly<Record<UiLibraryId, UiLibrary>> = {
  mui: {
    label: "MUI",
    status: "available",
    frameworks: ["react"],
    distribution: "dependency",
    // No 8: @mui/material went from 7.x straight to 9.
    majors: { supported: [7, 9], current: 9 },
  },
  shadcn: {
    label: "shadcn/ui",
    status: "available",
    frameworks: ["react"],
    distribution: "copy-in",
  },
  mantine: {
    label: "Mantine",
    status: "planned",
    frameworks: ["react"],
    distribution: "dependency",
  },
  vuetify: { label: "Vuetify", status: "planned", frameworks: ["vue"], distribution: "dependency" },
};

// TanStack Query is written: its package has the owner's yes at the range
// the CLI names (`DATA_NEEDS`), and the pages that read through it are run
// against it in `examples/golden`. Redux Toolkit is planned: the key is read
// and the choice is named, and it is not written for a project until its
// package has the same yes and its pages have been run the same way.
export const dataLibraries: Readonly<Record<DataLibraryId, DataLibrary>> = {
  "tanstack-query": {
    label: "TanStack Query",
    status: "available",
    package: "@tanstack/react-query",
  },
  "redux-toolkit": {
    label: "Redux Toolkit",
    status: "planned",
    package: "@reduxjs/toolkit",
  },
};

export const schemaLibraries: Readonly<Record<SchemaLibraryId, SchemaLibrary>> = {
  zod: { label: "Zod", status: "available", package: "zod", route: "to-json-schema" },
  "json-schema": {
    label: "JSON Schema",
    status: "available",
    package: "",
    route: "native-json-schema",
  },
  openapi: {
    // A document format rather than a library, but it sits on this axis
    // because it answers the same question: what is the input written in.
    label: "OpenAPI",
    status: "available",
    package: "",
    route: "native-json-schema",
  },
  typebox: {
    label: "TypeBox",
    status: "planned",
    package: "@sinclair/typebox",
    route: "native-json-schema",
  },
  valibot: { label: "Valibot", status: "planned", package: "valibot", route: "to-json-schema" },
  arktype: { label: "ArkType", status: "planned", package: "arktype", route: "to-json-schema" },
  yup: {
    // No JSON Schema export exists; ingest reads `schema.describe()` directly.
    label: "Yup",
    status: "planned",
    package: "yup",
    route: "introspection",
  },
};

export const testRunners: Readonly<Record<TestRunnerId, TestRunner>> = {
  vitest: { label: "Vitest", status: "planned", style: "component" },
  jest: { label: "Jest", status: "planned", style: "component" },
  // Each way of asking is a run of its own: one that signs somebody in at a
  // provider, one behind something that says whose certificate it was, and one
  // that is asked nothing. A new way is not in this list until it has its own.
  playwright: {
    label: "Playwright",
    status: "available",
    style: "browser",
    auths: ["none", "oidc", "client-certificate"],
  },
};

// Typed key lists. `Object.keys` widens to `string[]`, and every consumer needs
// the narrow id type, so the assertion happens once here rather than at each
// call site.
export const frameworkIds = Object.keys(frameworks) as readonly FrameworkId[];
export const stateLibraryIds = Object.keys(stateLibraries) as readonly StateLibraryId[];
export const uiLibraryIds = Object.keys(uiLibraries) as readonly UiLibraryId[];
export const dataLibraryIds = Object.keys(dataLibraries) as readonly DataLibraryId[];
export const schemaLibraryIds = Object.keys(schemaLibraries) as readonly SchemaLibraryId[];
export const testRunnerIds = Object.keys(testRunners) as readonly TestRunnerId[];
