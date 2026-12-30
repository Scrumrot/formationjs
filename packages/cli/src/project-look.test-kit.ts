import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Diagnostic } from "@formationjs/core";
import ts from "typescript";

import { executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";

// What an app looks like, as data in its config: `layout` on a resource and
// `theme` under `web`.
//
// What is asserted here is a project, synced: what a layout does to the form,
// the table, the page and the record's own page under each library that
// draws; what is said and what is refused, at the place in the config it was
// written; and the theme's module, written, changed and taken away. That
// each key's own shape is held to its rules is `shape.test.ts` in
// `@formationjs/project`, where the file is read.
//
// Two things are held with it that are not about what a layout does. With no
// `layout` a resource is written as it always was, byte for byte: against
// what `examples/golden` has committed, and against a layout that says
// nothing. And what is written compiles, under the settings and against the
// libraries a created app has.
//
// These tests were one file, `project-look.test.ts`, the slowest left once
// `project.test.ts` was cut: eight minutes run alone, and vitest gives a file
// one worker. They are four files now, cut between the `describe` blocks of
// the one, with no test changed:
//
//   project-look-layout.test.ts    a layout, drawn by each library
//   project-look-fields.test.ts    a form given its fields, columns, and what a layout cannot place
//   project-look-theme.test.ts     the theme's module, written, changed and refused
//   project-look-compiles.test.ts  that what is written compiles, and that no layout is what it was
//
// As in `project.test-kit.ts`: nothing is set up once and shared, every test
// makes a project of its own in a directory of its own, so a file runs alone
// and in any order.

export type Config = Readonly<{
  server: Readonly<Record<string, unknown>>;
  web?: Readonly<Record<string, unknown>>;
  resources: readonly Readonly<Record<string, unknown>>[];
}>;

export type Project = Readonly<{
  root: string;
  read: (path: string) => Promise<string | undefined>;
  /** The project's config changed, written back, and the project synced. */
  synced: (change: (config: Config) => Config) => Promise<RunResult>;
}>;

export const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

export const run = { force: false, dryRun: false };

/**
 * A supplier: fields of every kind a layout has to place or refuse. Two the
 * server fills (`id`, `createdAt`), a group that is always there (`address`),
 * a list (`contacts`), and plain ones to put in sections.
 */
export const SUPPLIER = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Supplier",
  type: "object",
  required: ["id", "name", "status", "email", "address", "createdAt"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    name: { type: "string", minLength: 1, maxLength: 200 },
    taxId: { type: "string", maxLength: 40, title: "Tax ID" },
    status: { type: "string", enum: ["prospect", "approved"], default: "prospect" },
    rating: { type: "integer", minimum: 1, maximum: 5 },
    email: { type: "string", format: "email" },
    notes: { type: "string", maxLength: 2000 },
    address: {
      type: "object",
      required: ["city"],
      properties: {
        city: { type: "string", minLength: 1, maxLength: 100 },
        postcode: { type: "string", maxLength: 20 },
      },
    },
    contacts: {
      type: "array",
      items: {
        type: "object",
        required: ["name"],
        properties: { name: { type: "string", minLength: 1, maxLength: 100 } },
      },
    },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
} as const;

export const SCHEMA = "schemas/supplier.json";
export const FOLDER = "src/resources/suppliers";
export const FORM = `${FOLDER}/SupplierForm/SupplierForm.tsx`;
export const TABLE = `${FOLDER}/SupplierListTable.tsx`;
export const PAGE = `${FOLDER}/SupplierListPage.tsx`;
export const DETAILS = `${FOLDER}/SupplierDetails.tsx`;
export const PAGES = "src/web/pages.tsx";
export const THEME = "src/web/theme.ts";

/** Everything a project can be asked to draw, and the module that lists the pages. */
export const web = (ui: string, more: Readonly<Record<string, unknown>> = {}) => ({
  state: "zustand",
  ui,
  list: "page",
  app: PAGES,
  ...more,
});

/**
 * A config with the supplier in it, with this layout. The template's own
 * resource stays where it is, first: the supplier is `resources.1`.
 */
export const laidOut =
  (layout: unknown, ui = "mui") =>
  (config: Config): Config => ({
    ...config,
    server: { ...config.server, client: "fetch" },
    web: web(ui),
    resources: [
      ...config.resources.filter((entry) => entry["schema"] !== SCHEMA),
      { schema: SCHEMA, ...(layout === undefined ? {} : { layout }) },
    ],
  });

/** A config with this theme, and whatever else is to be different under `web`. */
export const themed =
  (theme: unknown, more: Readonly<Record<string, unknown>> = {}, ui = "mui") =>
  (config: Config): Config => ({
    ...config,
    server: { ...config.server, client: "fetch" },
    web: { ...web(ui, more), ...(theme === undefined ? {} : { theme }) },
    resources: [
      ...config.resources.filter((entry) => entry["schema"] !== SCHEMA),
      { schema: SCHEMA },
    ],
  });

/**
 * A TypeScript service, created from the template and given the supplier's
 * schema. A new one for each test: a run leaves a manifest, and what the
 * next run does depends on it.
 */
export const inProject = async (body: (project: Project) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-look-"));
  const root = join(directory, "app");
  const path = join(root, "formation.config.json");

  try {
    // How the repository formats, above the project as it is above every
    // example: what is asserted of a file's text is that text at that width.
    await copyFile(join(REPOSITORY, ".prettierrc.json"), join(directory, ".prettierrc.json"));

    const created = await executeCreate(
      "app",
      { ...run, cli: "^0.0.0", template: "service", auth: "none" },
      directory,
    );

    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

    await writeFile(join(root, SCHEMA), JSON.stringify(SUPPLIER, null, 2), "utf8");
    await body({
      root,
      read: (file) => readFile(join(root, file), "utf8").catch(() => undefined),
      synced: async (change) => {
        await writeFile(
          path,
          JSON.stringify(change(JSON.parse(await readFile(path, "utf8")) as Config), null, 2),
          "utf8",
        );

        return executeSync(run, root);
      },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/** A run that has to have worked for the test to mean anything, or why it did not. */
export const sound = (result: RunResult): RunResult => {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));

  return result;
};

export const said = (
  result: RunResult,
  severity: Diagnostic["severity"],
): readonly (readonly [string, string, string])[] =>
  result.diagnostics
    .filter((diagnostic) => diagnostic.severity === severity)
    .map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join("."), diagnostic.message]);

/** What a run says of the fields one part of the layout leaves out. */
export const unplaced = (
  result: RunResult,
  part: "form" | "list" | "details",
): readonly (readonly [string, string, string])[] =>
  said(result, "info").filter(
    ([code, path]) => code === "project/layout-unplaced" && path.endsWith(`.layout.${part}`),
  );

export const HOOK = `${FOLDER}/useSupplierListPage.ts`;

export const written = (result: RunResult, path: string): string =>
  result.files.find((file) => file.path === path)?.content ?? "";

/** Where each of these is in a text, in the order given: ascending where the text has them in that order. */
export const placesOf = (text: string, parts: readonly string[]): readonly number[] =>
  parts.map((part) => text.indexOf(part));

export const ascending = (places: readonly number[]): boolean =>
  places.every((place, index) => place >= 0 && (index === 0 || place > (places[index - 1] ?? -1)));

/** The four ways a project names what draws: each has to lay a form out. */
export const LIBRARIES = ["mui", "mui@7", "mui@9", "shadcn"] as const;

export const TWO_SECTIONS = {
  form: [
    { title: "Company", columns: 2, fields: ["name", "taxId", "notes"], wide: ["notes"] },
    { title: "Reaching them", columns: 3, fields: ["email", "address"] },
  ],
  list: ["status", "name", "email"],
} as const;

// ---- Whether it compiles ------------------------------------------------------

/**
 * A project with everything a generated web side imports installed, and the
 * settings a created app is checked under. The files of a synced project are
 * compiled as if they were in it, from memory: nothing is written there, so
 * a failed run leaves nothing in a committed example. The way
 * `project-web.test.ts` asks the same question of a Rust project's web side.
 */
export const EXAMPLE = join(REPOSITORY, "examples/golden-app-fullstack/");
export const AT = "unwritten-look";

export const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

/** The same with the other kit, whose components are files of the project. */
export const EXAMPLE_SHADCN = join(REPOSITORY, "examples/golden-app-fullstack-shadcn/");

export const complaintsOf = (
  files: readonly Readonly<{ path: string; content: string }>[],
  example = EXAMPLE,
): readonly string[] => {
  const settings = join(example, "tsconfig.json");
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(settings, ts.sys.readFile).config,
    ts.sys,
    example,
    undefined,
    settings,
  );
  const texts = new Map(
    files.map((file) => [canonical(join(example, AT, file.path)), file.content]),
  );
  const folders = new Set(
    [...texts.keys()].flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join("/")),
    ),
  );
  const real = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...real,
    fileExists: (path) => texts.has(canonical(path)) || real.fileExists(path),
    readFile: (path) => texts.get(canonical(path)) ?? real.readFile(path),
    directoryExists: (path) =>
      folders.has(canonical(path)) || (real.directoryExists?.(path) ?? false),
    getSourceFile: (path, version, ...rest) => {
      const text = texts.get(canonical(path));

      return text === undefined
        ? real.getSourceFile(path, version, ...rest)
        : ts.createSourceFile(path, text, version, true);
    },
  };

  return ts
    .getPreEmitDiagnostics(
      ts.createProgram({
        rootNames: files.map((file) => join(example, AT, file.path)),
        options,
        host,
      }),
    )
    .map(
      (diagnostic) =>
        `${canonical(diagnostic.file?.fileName ?? "").replace(canonical(join(example, AT)), "")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
};

/** The TypeScript a browser is sent, of what a run wrote: every resource's folder and the two modules beside the pages. */
export const forBrowser = (
  result: RunResult,
): readonly Readonly<{ path: string; content: string }>[] =>
  result.files.filter(
    (file) =>
      /\.tsx?$/.test(file.path) &&
      (file.path.startsWith("src/resources/") || file.path.startsWith("src/web/")),
  );

export const TOKENS = {
  mode: "system",
  primary: "#0b6e4f",
  secondary: "#c2410c",
  radius: 10,
  density: "compact",
  font: '"Segoe UI", system-ui, sans-serif',
} as const;
