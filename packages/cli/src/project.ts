import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";

import type { AxumGraphMount, AxumLogs, AxumMounted } from "@formationjs/api-axum";
import {
  AXUM_LOGS,
  GRAPH_CRATES,
  composeAxumApp,
  composeResourcesModule,
  emitAxumGraph,
  isAxumLogs,
  isRustWord,
} from "@formationjs/api-axum";
import {
  composeApp as composeExpressApp,
  emitGraphRoutes as emitExpressGraphRoutes,
} from "@formationjs/api-express";
import {
  composeApp as composeFastifyApp,
  emitGraphRoutes as emitFastifyGraphRoutes,
} from "@formationjs/api-fastify";
import {
  composeApp as composeHonoApp,
  emitGraphRoutes as emitHonoGraphRoutes,
  emitToolRoutes as emitHonoToolRoutes,
} from "@formationjs/api-hono";
import { planMigration, tableName } from "@formationjs/db-postgres";
import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, hasErrors, legible, ok } from "@formationjs/core";
import type { TextRead } from "./read-text.js";
import { looseJson } from "./loose-json.js";
import { readText } from "./read-text.js";
import type { AppPageInput, PageOperation, ResourceMapEntry } from "@formationjs/framework-react";
import { EXTENSION as TSX, emitAppPages, emitResourceMap } from "@formationjs/framework-react";
import type {
  ProjectConfig,
  ResourceEntry,
  Template,
  TemplateChoices,
  TemplateOption,
  TemplateSource,
  TemplateVariables,
  UnderAs,
} from "@formationjs/project";
import {
  CONFIG_FILE,
  RESOURCE_KEYS,
  STARTER_ACCESS,
  builtIn,
  chooseOptions,
  compared,
  configFor,
  layerFileOf,
  loadTemplate,
  packageNameProblem,
  parseConfig,
  readTemplate,
  serializeConfig,
  slugOf,
  templateDirectory,
  templateIds,
  templates,
  withResource,
  sameResource,
  withStarterAccess,
} from "@formationjs/project";
import type {
  ApiFrameworkId,
  CallerAuthId,
  DatabaseId,
  SchemaLibraryId,
  ServerLanguage,
  ServerSelection,
  ServerStack,
} from "@formationjs/registry";
import {
  apiFrameworkIds,
  apiFrameworks,
  authIds,
  auths,
  resolveServer,
  resolveStack,
  resolveUi,
  schemaLibraries,
  schemaLibraryIds,
  uiLibraries,
  uiLibraryIds,
  uiSelection,
} from "@formationjs/registry";
import type {
  Access,
  AccessRules,
  Audited,
  MoveRules,
  Operation,
  RecordRules,
  RecordsStated,
  ReferenceTarget,
  Resource,
} from "@formationjs/resource";
import {
  AUDITED,
  operations as allOperations,
  isAudited,
  isGuarded,
  readAccess,
} from "@formationjs/resource";
import type {
  AppComposer,
  GraphRoutesInput,
  MigrationOutput,
  MigrationPlanner,
  Mounted,
  ToolRoutesInput,
} from "@formationjs/server-kit";
import {
  CALLER_PATH,
  GRAPH_DEPENDENCY,
  GRAPH_FOLDER,
  GRAPH_MODULE,
  GRAPH_PATH,
  GRAPH_ROUTES_MODULE,
  GRAPH_SCHEMA_MODULE,
  HANDLERS_MODULE,
  HEALTH_PATH,
  MIGRATION_SNAPSHOT,
  MODEL_MODULE,
  TOOLS_FOLDER,
  TOOLS_MODULE,
  TOOLS_PATH,
  TOOLS_ROUTES_MODULE,
  emitGraph,
  emitGraphSchema,
  emitTools,
  graphIdentifies,
  graphRecords,
  graphSchemaOf,
  toolProblems,
  toolsIdentify,
  toolsRecord,
} from "@formationjs/server-kit";
import { DEFAULT_UI_ALIAS } from "@formationjs/ui-shadcn";

import { everyEntry } from "./add-all.js";
import { CARGO_MANIFEST, listsCrate } from "./cargo.js";
import { attempt, codeOf, messageOf } from "./cause.js";
import { staysInside } from "./contain.js";
import {
  NO_KEY,
  PACKAGE_CODES,
  configAsked,
  keysOf,
  testsRefusals,
  isHeld,
  shutOption,
  uiRefusals,
  withPackages,
} from "./create-keys.js";
import type { DataLayer } from "./data.js";
import { dataLayer, dataProblems, dataUninstalled } from "./data.js";
import type { DeliveredFile } from "./deliver.js";
import { RECORDS, deliver } from "./deliver.js";
import {
  componentsAliasFor,
  componentsAliasNear,
  componentPaths,
  componentsLacked,
  copyInCommand,
  inferSchemaLibrary,
  upTo,
} from "./generate.js";
import type { IngestedSchema } from "./ingest.js";
import { ingestSchema, schemasInDocument } from "./ingest.js";
import { underProblems } from "./layout.js";
import {
  BUILD_SCRIPT,
  GRADLE_LOCK,
  GRAPH_LIBRARY,
  WRITE_LOCKS,
  listsGraphLibrary,
  locksGraphLibrary,
} from "./gradle.js";
import { withHeader } from "./header.js";
import type { JavaResource } from "./java.js";
import {
  ERROR_PATH,
  OWN_CHALLENGE,
  READY_PATH,
  javaFiles,
  javaFolders,
  javaProblems,
  packageFor,
  packageOf,
  refusedJavaName,
  refusedPackage,
  underPackage,
  JAVA_TEMPLATE,
  javaNameProblem,
} from "./java.js";
import { LOCK_FILE, exclusively } from "./lock.js";
import type { Copied, Known as KnownEntry } from "./like.js";
import { copiedRefused, copiedSaid, copyFrom, entryLike, lacking } from "./like.js";
import type { ViewTarget } from "./pipeline.js";
import type { Unparsed } from "./format.js";
import { generatedUnparsed } from "./format.js";
import { settleMoves, statedMoves } from "./moves.js";
import type { Asker } from "./records.js";
import { OWN_IDENTIFY, grantsOf, settleRecords, statedRecords } from "./records.js";
import type { ImportEnding } from "./relative-imports.js";
import { IMPORT_ENDINGS, isImportEnding, withImportsEnded } from "./relative-imports.js";
import type { GeneratedResource, ListKind, ResourceRequest } from "./resource.js";
import {
  LIST_PAGE,
  generateResource,
  knownAs,
  pointingFrom,
  readAs,
  holds,
  listKindOf,
  listKinds,
  resourceEmitters,
  viewOf,
} from "./resource.js";
import type { RunProblem, RunResult } from "./run.js";
import { deliveredRun, failedRun } from "./run.js";
import { toSelection } from "./stack-command.js";
import { themeFile, themeNotes, themeProblems } from "./theme.js";
import { cliNamedAmong } from "./upgrade-plan.js";
import type { OwnSchema, Starter } from "./own-schemas.js";
import { ownSchemas, speakingOf, starterOf, withoutExample } from "./own-schemas.js";
import type { Published } from "./published.js";
import { publishedFrom } from "./published.js";
import type { PruneScope } from "./write.js";
import { parseManifest } from "./write.js";

/**
 * A project: several resources that have to stay in step, described by one
 * config file.
 *
 *   formation.config.json → every resource's folder ┐
 *                         → the module mounting them ┴→ one delivery
 *
 * `formation resource` generates one entity from its flags. Here the flags are
 * written down (the config), every entity is generated in one run, and so is
 * the one file that is about all of them at once. The whole project is
 * delivered together, under the same rule as a single form: if any generated
 * file was edited, nothing is written, so a project is never left half
 * regenerated.
 *
 * A project whose service is in another language can have two folders for
 * every resource, the module and the TypeScript that calls it (`out` under
 * `server`, `out` under `web`). They are still one project and one delivery:
 * both are generated by the one call that generates the resource, laid out as
 * paths from the one root, and written, recorded and removed together.
 */

// Partial, not exhaustive, like the adapter maps in `resource.ts`: a planned
// API framework has no composer. `project-create.test.ts` pins the other
// direction.
export const appComposers: Readonly<Partial<Record<ApiFrameworkId, AppComposer>>> = {
  hono: composeHonoApp,
  express: composeExpressApp,
  fastify: composeFastifyApp,
};

/**
 * How a request reaches the module that answers GraphQL, for each framework a
 * binding is written for. Partial like the composers: the registry names the
 * frameworks a graph is built beside (`graphs`), and refuses the others
 * before this is asked.
 */
export const graphBindings: Readonly<
  Partial<Record<ApiFrameworkId, (input: GraphRoutesInput) => string>>
> = {
  hono: emitHonoGraphRoutes,
  express: emitExpressGraphRoutes,
  fastify: emitFastifyGraphRoutes,
};

/**
 * How a request reaches the module that answers an agent's tools, for each
 * framework a binding is written for. Partial like the graph's: the registry
 * names the frameworks the tools are built beside (`agentSurfaces`), and
 * refuses the others before this is asked.
 */
export const toolBindings: Readonly<
  Partial<Record<ApiFrameworkId, (input: ToolRoutesInput) => string>>
> = {
  hono: emitHonoToolRoutes,
};

export const migrationPlanners: Readonly<Partial<Record<DatabaseId, MigrationPlanner>>> = {
  postgres: planMigration,
};

const posixPath = (path: string): string => path.split("\\").join("/");

/** A path under `src` as the module it is: `src/resources` is `crate::resources`. */
const cratePath = (path: string): string =>
  ["crate", ...posixPath(path).replace(/\.rs$/, "").split("/").slice(1)].join("::");

const RUST_MODULE = /^src(\/[a-z_][a-z0-9_]*)+$/;

/** Whether a path is one of a crate's modules, each part of it a name Rust leaves to others: `src/gen` is not. */
const isRustModule = (path: string): boolean =>
  RUST_MODULE.test(path) && !path.split("/").some(isRustWord);

/**
 * Where a Rust project's generated modules may not go. A crate's modules are
 * its files under `src`, each folder and file a module named for it, so a
 * path that is not one of those is a file the compiler never reads.
 */
const rustLayoutProblems = (config: ProjectConfig): readonly Diagnostic[] => [
  ...(isRustModule(posixPath(config.server.out))
    ? []
    : [
        invalidConfig(
          `"out" is where a Rust project's resources go, each a module of the crate: a path under src whose every part is a module name (lower case, digits and underscores, and no word Rust keeps for itself), such as "src/resources". ${JSON.stringify(config.server.out)} is not one.`,
          ["server", "out"],
        ),
      ]),
  ...(config.server.app === undefined ||
  isRustModule(posixPath(config.server.app).replace(/\.rs$/, ""))
    ? []
    : [
        invalidConfig(
          `"app" is the module that mounts a Rust project's resources: a .rs file under src named as a module is, such as "src/app.rs". ${JSON.stringify(config.server.app)} is not one.`,
          ["server", "app"],
        ),
      ]),
  ...(config.server.app !== undefined && !posixPath(config.server.app).endsWith(".rs")
    ? [
        invalidConfig(
          `"app" is a Rust module in this project, so its file ends in .rs. ${JSON.stringify(config.server.app)} does not.`,
          ["server", "app"],
        ),
      ]
    : []),
];

/**
 * How a project's routes say why they answered 500, where its config says
 * ("logs" under "server"), held against the language they are written in.
 *
 * Only a Rust project has the choice: an event needs a crate among the
 * project's dependencies and a subscriber set up when the program starts,
 * and the config is where the project says it has both. Nothing is chosen
 * for a project that does not say. One created before the key existed is
 * regenerated to the lines it has always had, and goes on compiling.
 *
 * In a TypeScript project the key is refused and not passed over, as "out"
 * under "web" is there: accepted and ignored, it would be a line in a config
 * that somebody later takes to mean something.
 */
const logsOf = (config: ProjectConfig, language: ServerLanguage): Checked<AxumLogs | undefined> => {
  const logs = config.server.logs;

  if (logs === undefined) return { kind: "ok", value: undefined };

  // No `default`: another language has to say how its routes say it.
  switch (language) {
    // Refused with the rest of what a Java project does not have (`javaProblems`),
    // which is asked before this.
    case "java":
      return { kind: "ok", value: undefined };
    case "typescript":
      return {
        kind: "problem",
        problem: invalidConfig(
          `"logs" is how the routes of a project written in another language (${inAnotherLanguage()}) say why they answered 500. ${
            config.server.api === undefined
              ? "This project writes no routes in one"
              : `This project's routes are TypeScript (${JSON.stringify(config.server.api)})`
          }, and there is nothing for it to choose between: leave "logs" out.`,
          ["server", "logs"],
        ),
      };
    case "rust":
      return isAxumLogs(logs)
        ? { kind: "ok", value: logs }
        : {
            kind: "problem",
            problem: invalidConfig(
              `"logs" is how this project's routes say why they answered 500: "stderr" for a line on standard error, which is what leaving it out means, or "tracing" for an event of the tracing crate, which Cargo.toml then has to list and the program has to set up a subscriber for. ${JSON.stringify(logs)} is not one of them (${AXUM_LOGS.join(", ")}).`,
              ["server", "logs"],
            ),
          };
  }
};

/**
 * What a project's routes put on record, where its config says ("audit" under
 * "server"): every attempt to change a record, or every request to read one
 * as well.
 *
 * It is a choice in every language, so unlike "logs" there is none it is
 * refused in. It is refused in a project that writes no routes, for the
 * reason "logs" is refused where it means nothing: accepted and ignored, it
 * would be a line in a config that somebody later takes to mean their reads
 * are on record.
 *
 * Nothing is chosen for a project that does not say. One created before the
 * key existed is regenerated to the code it has always had.
 */
const auditedOf = (config: ProjectConfig): Checked<Audited | undefined> => {
  const audit = config.server.audit;

  if (audit === undefined) return { kind: "ok", value: undefined };

  if (config.server.api === undefined) {
    return {
      kind: "problem",
      problem: invalidConfig(
        `"audit" is what a project's routes put on record, and this project writes no routes ("api" under "server" is left out): leave "audit" out.`,
        ["server", "audit"],
      ),
    };
  }

  return isAudited(audit)
    ? { kind: "ok", value: audit }
    : {
        kind: "problem",
        problem: invalidConfig(
          `"audit" is what this project's routes put on record: "writes" for an entry of every attempt to change a record, which is what leaving it out means, or "reads-and-writes" for an entry of every request to read one as well, which makes the record much larger. ${JSON.stringify(audit)} is not one of them (${AUDITED.join(", ")}).`,
          ["server", "audit"],
        ),
      };
};

/** How a project's relative imports end, where its config says ("imports" under "server"). */
const importsOf = (config: ProjectConfig): Checked<ImportEnding | undefined> => {
  const imports = config.server.imports;

  return imports === undefined || isImportEnding(imports)
    ? { kind: "ok", value: imports }
    : {
        kind: "problem",
        problem: invalidConfig(
          `"imports" is what a relative import in a generated TypeScript file ends in: "js" for a project TypeScript checks with "module": "NodeNext", or "ts" for one Node runs unbuilt. Left out, it is nothing. ${JSON.stringify(imports)} is not one of them (${IMPORT_ENDINGS.join(", ")}).`,
          ["server", "imports"],
        ),
      };
};

/**
 * One file of a project run, with what it is and the key of the config that
 * put it where it is: what a message needs when two of them are put in one
 * place (`collisionsAmong`).
 */
type Placed = Readonly<{
  /** Its path is from the project's root. */
  file: GeneratedFile;
  /** What it is, as a sentence names it: `"Task"'s TaskListPage.tsx`. */
  what: string;
  /** The key that says where it goes. */
  key: readonly string[];
  /**
   * Whether that key is the path of this one file (a module's) and not a
   * directory that files are put in. Of two files at one path, the one a key
   * names outright is the one to move: the other is where it is because of
   * what it is called.
   */
  named: boolean;
}>;

const APP_MODULE = "the module that mounts every resource";

/**
 * The two modules of a Rust project that belong to no one resource: the one
 * that declares the resources' modules, and the app that mounts them.
 */
const rustModules = (
  config: ProjectConfig,
  resources: readonly GeneratedResource[],
  // How callers are identified, where they are: `none` and nothing alike are
  // no way at all, and the app then answers nobody who they are.
  auth: CallerAuthId | undefined,
  // How the app says why it answered 500, where the config says: the same
  // way its resources' routes do, which were written from the same key.
  logs: AxumLogs | undefined,
  // What is put on record, where the config says: what every resource's
  // routes were written with, from the same key.
  audited: Audited | undefined,
  // How the app mounts GraphQL, where the config asks for it.
  graph: AxumGraphMount | undefined,
): readonly Placed[] => {
  const mounted: readonly AxumMounted[] = resources.flatMap((resource) =>
    resource.module === undefined ? [] : [resource.module],
  );
  const out = posixPath(config.server.out);

  return [
    {
      file: withHeader({
        path: `${out}/mod.rs`,
        content: composeResourcesModule(mounted, cratePath(out)),
      }),
      what: "the module that declares every resource's module (mod.rs)",
      key: ["server", "out"],
      named: false,
    },
    ...(config.server.app === undefined
      ? []
      : [
          {
            file: withHeader({
              path: posixPath(config.server.app),
              content: composeAxumApp(mounted, {
                resources: cratePath(out),
                database: config.server.db !== undefined,
                ...(logs === undefined ? {} : { logs }),
                ...(audited === undefined ? {} : { audited }),
                ...(graph === undefined ? {} : { graph }),
                ...(auth === undefined
                  ? {}
                  : { identifies: { authentication: auth, callerPath: CALLER_PATH } }),
                ...(config.server.openapi === undefined
                  ? {}
                  : {
                      openapi: {
                        path: config.server.openapi,
                        ...(auth === undefined ? {} : { securityScheme: SECURITY_SCHEMES[auth] }),
                      },
                    }),
              }),
            }),
            what: APP_MODULE,
            key: ["server", "app"],
            named: true,
          },
        ]),
  ];
};

const invalidConfig = (message: string, path?: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  ...(path === undefined ? {} : { path }),
});

type Checked<T> =
  Readonly<{ kind: "ok"; value: T }> | Readonly<{ kind: "problem"; problem: Diagnostic }>;

const schemaLibraryOf = async (
  entry: ResourceEntry,
  schemaPath: string,
  path: readonly string[],
): Promise<Checked<SchemaLibraryId>> => {
  const named = entry.library ?? (await inferSchemaLibrary(schemaPath));
  const match = schemaLibraryIds.find((id) => id === named);

  return match !== undefined && schemaLibraries[match].status === "available"
    ? { kind: "ok", value: match }
    : {
        kind: "problem",
        problem: invalidConfig(
          named === undefined
            ? `Cannot tell what kind of schema "${entry.schema}" is from its extension; set "library".`
            : `"${named}" is not a schema library this CLI can read. Available: ${schemaLibraryIds.filter((id) => schemaLibraries[id].status === "available").join(", ")}.`,
          [...path, "library"],
        ),
      };
};

const operationsOf = (
  entry: ResourceEntry,
  path: readonly string[],
): Checked<readonly Operation[] | undefined> => {
  const named = entry.operations ?? [];
  const unknown = named.filter((value) => !allOperations.some((known) => known === value));

  return unknown.length > 0
    ? {
        kind: "problem",
        problem: invalidConfig(
          `Unknown ${unknown.length === 1 ? "operation" : "operations"} ${unknown.map((value) => `"${value}"`).join(", ")}. Known: ${allOperations.join(", ")}.`,
          [...path, "operations"],
        ),
      }
    : {
        kind: "ok",
        value:
          named.length === 0
            ? undefined
            : allOperations.filter((operation) => named.includes(operation)),
      };
};

/**
 * How an OpenAPI document describes each way of identifying callers: a
 * Security Scheme Object. Exhaustive on purpose: a new way has to say how it
 * is described, or a project that used it would serve a description whose
 * guarded operations point at a scheme the document does not declare.
 */
const SECURITY_SCHEMES: Readonly<Record<CallerAuthId, unknown>> = {
  oidc: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
  // Checked by a proxy before a request reaches the service: nothing a client
  // sends in the request itself, which is what the other kinds describe.
  "client-certificate": { type: "mutualTLS" },
};

/**
 * A resource's rules as the project's way of identifying callers needs them,
 * or what is wrong with how the config states them.
 *
 * Both mismatches stop the run. A project that identifies callers and has a
 * resource with no rules would have to open it or close it by default, and
 * neither is anybody's decision. A project that does not and has a resource
 * with rules holds a file that says who may delete a record over routes that
 * ask nobody anything, and whoever reads the file is told something untrue.
 */
const rulesOf = (
  entry: ResourceEntry,
  auth: Asker | undefined,
  path: readonly string[],
): Checked<AccessRules | undefined> => {
  if (auth === undefined) {
    return entry.access === undefined
      ? { kind: "ok", value: undefined }
      : {
          kind: "problem",
          problem: invalidConfig(
            `"access" says who may do what to this resource, and nothing asks who is calling: the server's "auth" is "none" or not set. Set "auth" (${authIds
              .filter((id) => id !== "none" && auths[id].status === "available")
              .join(", ")}), or take "access" out.`,
            [...path, "access"],
          ),
        };
  }

  if (entry.access === undefined) {
    return {
      kind: "problem",
      problem: invalidConfig(
        `${
          auth === OWN_IDENTIFY
            ? "Another resource of this project has rules about who is calling"
            : `This project identifies its callers ("auth": "${auth}")`
        }, so every resource says who each of its operations is open to, and this one does not. Add "access", such as ${JSON.stringify(STARTER_ACCESS)}: each rule is "anyone", "signed-in" or a list of roles.`,
        [...path, "access"],
      ),
    };
  }

  const reading = readAccess(entry.access);

  return reading.kind === "read"
    ? { kind: "ok", value: reading.rules }
    : {
        kind: "problem",
        // One diagnostic for the resource, saying all of it: a file is fixed in
        // one edit when it is told everything that is wrong with it.
        problem: invalidConfig(reading.problems.map((problem) => problem.message).join(" "), [
          ...path,
          "access",
        ]),
      };
};

/**
 * `src/app.ts` and `src/resources/tasks` → `./resources/tasks`.
 *
 * And `.` for a module that is in the folder itself, which has no path to
 * it at all: with nothing before the slash a caller adds, a page was imported
 * from `.//TaskListPage`. A folder whose name begins with a period is one
 * like any other, and is not taken for a path that already climbs.
 */
const importFrom = (module: string, folder: string): string => {
  const path = posix.relative(posix.dirname(posixPath(module)), posixPath(folder));

  return path === "" ? "." : path === ".." || path.startsWith("../") ? path : `./${path}`;
};

// ---- Staying inside a directory ----------------------------------------------

/**
 * A key of the config as a message names it: `"out" under "web"`, and a
 * resource's `"schema"` by itself.
 *
 * With its section, because two sections have a key of one name. There is an
 * `out` and an `app` under `server` and under `web`, and a message that
 * names one bare leaves which to the diagnostic's path, which a person
 * reading a terminal is not shown.
 */
/**
 * The paths of the service that formation writes to and that are in the
 * folder it keeps its own record in, each as a diagnostic at its key. The
 * web side's were refused already, where they are read (`webOf`).
 *
 * That folder is set apart from every run: nothing in it is ever removed as
 * "a file this run no longer generates", whatever a record says. So a
 * project generated into it was written and never tidied, a resource taken
 * out of the config stayed there for good, and `adopt --out .formation`
 * made such a project without a word.
 */
const inRecords = (config: ProjectConfig, root: string): readonly Diagnostic[] =>
  [
    { key: ["server", "out"], path: config.server.out },
    { key: ["server", "app"], path: config.server.app },
    { key: ["server", "migrations"], path: config.server.migrations },
  ].flatMap(({ key, path }) => {
    const [top] = path === undefined ? [] : relative(root, resolve(root, path)).split(/[\\/]/);

    // However it is cased: on most disks a person has, `.Formation` is the
    // same folder.
    return path !== undefined && top?.toLowerCase() === RECORDS
      ? [
          invalidConfig(
            `${keyNamed(key)} is "${path}", which is in ${RECORDS}: the folder formation keeps its own record of the project in. Nothing is generated there, because nothing there is ever removed by a run. Name a folder of the project's own, such as src/formation.`,
            key,
          ),
        ]
      : [];
  });

const keyNamed = (key: readonly string[]): string => {
  const [section, name] = key;

  return key.length === 2 && (section === "server" || section === "web") && name !== undefined
    ? `"${name}" under "${section}"`
    : `"${key[key.length - 1] ?? ""}"`;
};

/**
 * The paths of a config that lead outside `within`, each as a diagnostic at
 * the key that holds it.
 *
 * These are every place a project run reads, runs or writes that the config
 * chooses: where the resources' folders go, the module that mounts them, the
 * migrations, where each resource's web side goes beside a service in another
 * language, the module that lists their pages, and each schema, which for a
 * Zod module means running it. A caller that promises "nothing leaves this
 * directory" (the MCP server) kept that promise for the paths it was handed
 * as arguments and not for these, so a `sync` in a checkout somebody else
 * wrote ran a module from anywhere on the disk and wrote files wherever the
 * config pointed.
 */
const escapes = async (
  config: ProjectConfig,
  root: string,
  schemaRoot: string,
  within: string,
): Promise<readonly Diagnostic[]> => {
  const named: readonly Readonly<{ key: readonly string[]; path: string; from: string }>[] = [
    { key: ["server", "out"], path: config.server.out, from: root },
    ...(config.server.app === undefined
      ? []
      : [{ key: ["server", "app"], path: config.server.app, from: root }]),
    ...(config.server.migrations === undefined
      ? []
      : [{ key: ["server", "migrations"], path: config.server.migrations, from: root }]),
    // A second folder of resources, written into as the first is: a front end
    // is a package beside the service, and "beside" is one `..` from "outside".
    ...(config.web?.out === undefined
      ? []
      : [{ key: ["web", "out"], path: config.web.out, from: root }]),
    ...(config.web?.app === undefined
      ? []
      : [{ key: ["web", "app"], path: config.web.app, from: root }]),
    ...config.resources.map((entry, index) => ({
      key: ["resources", String(index), "schema"],
      path: entry.schema,
      from: schemaRoot,
    })),
  ];
  const checked = await Promise.all(
    named.map(async (entry) => ({
      ...entry,
      stays: await staysInside(within, resolve(entry.from, entry.path)),
    })),
  );

  return checked
    .filter((entry) => !entry.stays)
    .map((entry) =>
      invalidConfig(
        // "Or through a link" is said because a path spelt `link/out` reads
        // as inside: called outside with no reason given, it looks like a
        // mistake in this check and not in the config.
        //
        // A key under `web` is named with its section: `"out" is "../front"`
        // read as the server's, which is the `out` every project has. The
        // server's own keep the words they have always been refused in.
        `${entry.key[0] === "web" ? keyNamed(entry.key) : `"${entry.key[entry.key.length - 1] ?? ""}"`} is "${entry.path}", which is outside the directory this run may read and write in (${within}), as it is written or through a link. Every path in ${CONFIG_FILE} has to stay inside it.`,
        entry.key,
      ),
    );
};

// ---- One path, one file ----------------------------------------------------------

/**
 * Two files of one run that would be written to one path, each pair as the
 * config's problem.
 *
 * A config chooses several places, and nothing made them different places.
 * `"app": "src/resources/tasks/TaskListPage.tsx"` under `web` was accepted:
 * the module of pages was written over the page, the run after found the
 * path holding what it had last written there, and every file was reported
 * unchanged in a project whose page for tasks was a list of pages.
 *
 * Asked once, of everything a run is about to hand over, and not key by key:
 * the next collision will be between two things nobody thought to compare.
 * The diagnostic goes to the key that can be told to have caused it, which
 * is the one that names a single file where there is one, and otherwise the
 * key of the second.
 *
 * Paths are compared once `.` and `..` are taken out, and without regard to
 * case, on every platform. Two names that differ only in case are two files
 * on the machine that builds the image and one file on a Windows disk and on
 * most macOS ones: there `tasklistpage.tsx` was written over
 * `TaskListPage.tsx`, the next run found a file it had no record of writing
 * and was blocked, and with `--force` each run replaced the other's file. A
 * project that only works on a disk of one kind is a trap for whoever clones
 * it onto the other, so it is refused on both, and the message says the two
 * differ only in case, which nobody sees by looking.
 */
const collisionsAmong = (placed: readonly Placed[]): readonly Diagnostic[] => {
  const at = (entry: Placed): string => posix.normalize(posixPath(entry.file.path));
  const folded = (entry: Placed): string => at(entry).toLowerCase();

  return placed.flatMap((entry, position) => {
    const earlier = placed.slice(0, position).filter((other) => folded(other) === folded(entry));
    const [first] = earlier;

    // Said once for a path, at the second thing put there: a third is the
    // same mistake, and is found when the first two are apart.
    if (first === undefined || earlier.length > 1) return [];

    const moved = entry.named || !first.named ? entry : first;
    const fix = moved.named
      ? `Give ${keyNamed(moved.key)} a path nothing else is written to.`
      : `Change ${keyNamed(moved.key)} so that the two are written to different places.`;

    return [
      invalidConfig(
        at(first) === at(entry)
          ? `Two things would be written to "${at(entry)}": ${first.what} (${keyNamed(first.key)}), and ${entry.what} (${keyNamed(entry.key)}). A run writes one file to a path, so the second would replace the first, and every later run would find there what it last wrote and report nothing changed. ${fix}`
          : `Two things would be written to paths that differ only in case, "${at(first)}" and "${at(entry)}": ${first.what} (${keyNamed(first.key)}), and ${entry.what} (${keyNamed(entry.key)}). On a disk that does not tell upper case from lower, which is every Windows disk and most macOS ones, those are one file: the second would replace the first, and each later run would find the other's file where its own should be. ${fix}`,
        moved.key,
      ),
    ];
  });
};

// ---- Names across a project ----------------------------------------------------

/** One resource of the config, generated: where it is in the list, and what came of it. */
type Entry = Readonly<{ index: number; resource: GeneratedResource }>;

/**
 * A namespace every resource of a project puts something in, and so one where
 * two of them can meet. Each resource's names are unique within its own
 * folder; these are the places where the folders are put side by side.
 */
type SharedSpace = Readonly<{
  /** What a resource puts there. */
  names: (resource: GeneratedResource) => readonly string[];
  /**
   * The one config key that tells two resources apart there. A message offers
   * this and nothing else: the old one offered `"name" or "plural"` for a
   * clash of folders, and a different plural left two resources of one name
   * whose every identifier still collided.
   */
  key: "name" | "plural";
  /** What it means that both put `name` there, up to and not including what to do. */
  clash: (name: string, first: string, second: string) => string;
}>;

/** The identifiers the module that mounts the resources imports from a resource's folder. */
const importedBy = (mount: Omit<Mounted, "from">): readonly string[] => [
  mount.repositoryType,
  mount.memoryRepository,
  mount.routes,
  ...(mount.openapi === undefined ? [] : [mount.openapi]),
  ...(mount.example === undefined
    ? []
    : [mount.example.bodies, mount.example.refused, mount.example.inputSchema]),
  // Not the client type beside it: that one is the same type whichever
  // resource it comes from, and the app imports it once.
  ...(mount.database === undefined ? [] : [mount.database.factory]),
  ...(mount.managed === undefined ? [] : [mount.managed.inputType, mount.managed.managedType]),
];

const FOLDERS: SharedSpace = {
  names: (resource) => [resource.folder],
  key: "plural",
  clash: (name, first, second) =>
    `"${first}" and "${second}" would both be written into the folder "${name}", which is also the path a resource is served under: the second would replace the first.`,
};

const REPOSITORIES: SharedSpace = {
  names: (resource) => (resource.mount === undefined ? [] : [resource.mount.name]),
  key: "plural",
  clash: (name, first, second) =>
    `"${first}" and "${second}" would both be "${name}" among the repositories the app is handed, though their folders differ.`,
};

/** The name of a table, as its database's adapter describes it. The project reads no more of it than that. */
const tableNames = (table: unknown): readonly string[] =>
  typeof table === "object" && table !== null && "name" in table && typeof table.name === "string"
    ? [table.name]
    : [];

const TABLES: SharedSpace = {
  names: (resource) => tableNames(resource.table),
  key: "plural",
  clash: (name, first, second) =>
    `"${first}" and "${second}" would both be kept in the table "${name}", though their folders differ: the migration would create it twice, and every run after would change one into the other.`,
};

const IMPORTS: SharedSpace = {
  names: (resource) => (resource.mount === undefined ? [] : importedBy(resource.mount)),
  key: "name",
  clash: (name, first, second) =>
    `"${first}" and "${second}" both export "${name}", and the module that mounts them imports it from each.`,
};

const COMPONENTS: SharedSpace = {
  names: (resource) => resource.components ?? [],
  key: "name",
  clash: (name, first, second) =>
    `"${first}" and "${second}" both call a schema "${name}" in the API's description, where there is one schema to a name: the second would replace the first, and the document would describe one of them wrongly without being invalid.`,
};

/**
 * Two resources that cannot be in one project, as the config's problem.
 *
 * A shared name is reported first and alone. Everything generated for a
 * resource is named after it, so two of one name meet in every space below,
 * and a dozen messages about one cause would bury what to change.
 */
const clashesAmong = (
  entries: readonly Entry[],
  spaces: readonly SharedSpace[],
): readonly Diagnostic[] => {
  const repeated = entries.filter((entry, position) =>
    entries.slice(0, position).some((other) => other.resource.name === entry.resource.name),
  );
  const distinct = entries.filter((entry) => !repeated.includes(entry));
  const met = spaces.flatMap((space) =>
    distinct.flatMap((entry, position) => {
      // The first name it shares with a resource before it. One is enough to
      // say what is wrong, and a different name or plural moves them all.
      const shared = space.names(entry.resource).flatMap((name) =>
        distinct
          .slice(0, position)
          .filter((other) => space.names(other.resource).includes(name))
          .map((other) => ({ name, other })),
      )[0];

      return shared === undefined
        ? []
        : [
            {
              index: entry.index,
              key: space.key,
              message: `${space.clash(shared.name, shared.other.resource.name, entry.resource.name)} Give one a different "${space.key}".`,
            },
          ];
    }),
  );

  return [
    ...repeated.map(({ index, resource }) =>
      invalidConfig(
        `Two resources are both named "${resource.name}". Everything generated for a resource is named after it (${resource.name}Repository, create${resource.name}Routes, the ${resource.name} schema in the API's description), so a different "plural" does not tell them apart. Give one a different "name".`,
        ["resources", String(index), "name"],
      ),
    ),
    ...met
      // Once per key of an entry: two resources in one folder are in one slot
      // of the repositories too, and that is one thing to change, said once.
      .filter(
        (clash, position) =>
          !met
            .slice(0, position)
            .some((before) => before.index === clash.index && before.key === clash.key),
      )
      .map((clash) => invalidConfig(clash.message, ["resources", String(clash.index), clash.key])),
  ];
};

/**
 * Two indexes of a project that would have one name, as the config's problem.
 *
 * Postgres names an index among all of a schema's, and not among its table's.
 * So the second of the two fails the migration, or a later one that adds it to
 * a database that has the first. Told apart from the spaces above because
 * what is at fault is a field of each, and either can be renamed.
 */
const indexesTwice = (entries: readonly Entry[]): readonly Diagnostic[] =>
  entries.flatMap(({ index, resource }, position) =>
    (resource.indexes ?? [])
      .flatMap((one) =>
        entries.slice(0, position).flatMap((other) =>
          // Two of one table are two of everything, and that is said already.
          tableNames(other.resource.table)[0] === tableNames(resource.table)[0]
            ? []
            : (other.resource.indexes ?? [])
                .filter((theirs) => theirs.name === one.name)
                .map((theirs) => ({ one, theirs, other: other.resource.name })),
        ),
      )
      .map(({ one, theirs, other }) =>
        invalidConfig(
          `"${legible(theirs.field)}" of ${other} and "${legible(one.field)}" of ${resource.name} would each have an index called "${legible(one.name)}". An index is named after its table and its column, and Postgres has one of a name in a schema, whichever table it is on: the migration would fail at the second. Rename one of the two fields, or give one resource a different "plural".`,
          ["resources", String(index)],
        ),
      ),
  );

/**
 * Whether text is a path that is served as it is written: a slash and a name,
 * once or more, each name made of what a URL carries unescaped.
 *
 * "Not a path" used to mean only "does not start with a slash, or holds a
 * space". But the path is handed to a router, which reads `*`, `:` and braces
 * as a pattern and not as themselves (Express 5 refuses a bare `*` when the
 * app starts), and it is quoted in the doc comment over `createApp`, which a path
 * holding the end of a comment closed: the module did not parse, and that was
 * reported as a bug in formation. A dot segment is refused for another reason:
 * whatever asks for it resolves it away first, so nothing is ever asked there.
 */
const servedAsWritten = (path: string): boolean =>
  /^(\/[A-Za-z0-9._~-]+)+$/.test(path) &&
  !path.split("/").some((segment) => segment === "." || segment === "..");

/**
 * Paths of the generated app that two things would answer at, as the config's
 * problem.
 *
 * The app answers its health check first, then its description, then each
 * resource in turn, and whichever is asked first answers. So a resource served
 * under the health check's path never lists, a description served there is
 * never served, and a description served at or under a resource's path takes
 * that resource's list, or the record whose key is the rest of the path. None
 * of these stopped a run: the project was generated, and one of the two
 * answers was simply not there.
 */
/**
 * The path a resource is served under. Its folder's name, except in Rust,
 * where a folder is a module and is named as one: `purchase_orders`, served
 * under `/purchase-orders`.
 */
const servedAt = (resource: GeneratedResource): string =>
  `/${resource.module?.slug ?? resource.folder}`;

/** The paths a Java service answers at itself, and what it answers there. */
const takenInSpring: readonly Readonly<{ path: string; by: string }>[] = [
  { path: ERROR_PATH, by: "Spring answers a request no route took" },
  { path: HEALTH_PATH, by: "the service answers its health check" },
  { path: READY_PATH, by: "the service answers whether it is ready" },
];

const answeredTwice = (
  openapi: string | undefined,
  entries: readonly Entry[],
  /** Whether the project identifies its callers, and so answers who is calling at a path of its own. */
  asks: boolean,
  /** Whether its app is a Java service, which has more paths of its own and starts with no two answers at one. */
  spring = false,
): readonly Diagnostic[] => {
  const elsewhere = 'Serve the description at a path of its own, such as "/openapi.json".';

  return [
    // Only where the app answers there: a project with open routes has no
    // such path, and a resource of that name is served like any other. It is
    // found here on the day the project starts asking.
    ...(asks
      ? [
          ...entries
            .filter(({ resource }) => servedAt(resource) === CALLER_PATH)
            .map(({ index, resource }) =>
              invalidConfig(
                `"${resource.name}" would be served under ${CALLER_PATH}, which an app that identifies its callers answers itself, with who is calling. It answers before any resource is asked, so a list of these would never be reached. Give the resource a different "plural".`,
                ["resources", String(index), "plural"],
              ),
            ),
          ...(openapi === CALLER_PATH
            ? [
                invalidConfig(
                  `"openapi" is "${openapi}", where an app that identifies its callers answers who is calling. That answers first, so the description would never be served. ${elsewhere}`,
                  ["server", "openapi"],
                ),
              ]
            : []),
        ]
      : []),
    ...(spring ? takenInSpring : []).flatMap(({ path, by }) => [
      ...entries
        .filter(({ resource }) => servedAt(resource) === path)
        .map(({ index, resource }) =>
          invalidConfig(
            `"${resource.name}" would be served under ${path}, where ${by}, and a service with two answers at one path does not start. Give the resource a different "plural".`,
            ["resources", String(index), "plural"],
          ),
        ),
      ...(openapi === path
        ? [
            invalidConfig(
              `"openapi" is "${openapi}", where ${by}, and a service with two answers at one path does not start. ${elsewhere}`,
              ["server", "openapi"],
            ),
          ]
        : []),
    ]),
    ...entries
      .filter(({ resource }) => !spring && servedAt(resource) === HEALTH_PATH)
      .map(({ index, resource }) =>
        invalidConfig(
          `"${resource.name}" would be served under ${HEALTH_PATH}, which the app answers itself: it is its health check, and it answers before any resource is asked, so a list of these would never be reached. Give the resource a different "plural".`,
          ["resources", String(index), "plural"],
        ),
      ),
    ...(!spring && openapi === HEALTH_PATH
      ? [
          invalidConfig(
            `"openapi" is "${openapi}", which is the app's own health check. That answers first, so the description would never be served. ${elsewhere}`,
            ["server", "openapi"],
          ),
        ]
      : []),
    ...(openapi === undefined
      ? []
      : entries
          .filter(
            ({ resource }) =>
              openapi === servedAt(resource) || openapi.startsWith(`${servedAt(resource)}/`),
          )
          .map(({ resource }) =>
            invalidConfig(
              `"openapi" is "${openapi}", which is at or under ${servedAt(resource)}, where "${resource.name}" is served. The description answers first, so a request there that was meant for the resource would never reach it. ${elsewhere}`,
              ["server", "openapi"],
            ),
          )),
  ];
};

export type GeneratedProject = Readonly<{
  /** Paths relative to the project root; content not yet formatted. */
  files: readonly GeneratedFile[];
  /** The resources generated, by name, in config order. */
  resources: readonly string[];
  /**
   * The components a copy-in UI kit still has to add for what was written for
   * a browser, each once, in order. Empty where nothing was, and where the kit
   * is one that is installed.
   */
  copyIn: readonly string[];
}>;

// ---- What is written for a browser --------------------------------------------

/**
 * The operations an app draws something for, each of which a rule may
 * withhold: the list's page and its buttons, and `read` for the page for one
 * record, where a resource has that page. In the order the rules are written
 * out in, which is the order a person meets them.
 */
const pageOperations = (recorded: boolean): readonly PageOperation[] => [
  "list",
  ...(recorded ? (["read"] as const) : []),
  "create",
  "update",
  "delete",
];

/**
 * The folder of a resource's web side beside routes in another language, as
 * a path from the project's root, or nothing for a resource that has none.
 * `webOut` is the config's `out` under `web`, with forward slashes.
 *
 * Asked in two places, where the files are laid out and where the pages
 * module imports them from, and answered in one: the two have to agree to
 * the character, or the module imports from a folder nothing was written to.
 */
const webFolderOf = (
  resource: GeneratedResource,
  webOut: string | undefined,
): string | undefined =>
  resource.web === undefined || webOut === undefined
    ? undefined
    : `${webOut}/${resource.web.folder}`;

/** The files of that folder, each by its path from the project's root. */
const webFilesOf = (
  resource: GeneratedResource,
  webOut: string | undefined,
): readonly GeneratedFile[] => {
  const folder = webFolderOf(resource, webOut);

  return folder === undefined
    ? []
    : (resource.web?.files ?? []).map((file) => ({ ...file, path: `${folder}/${file.path}` }));
};

/**
 * A resource as the module that lists the pages has to find it: the folder
 * its client and its pages are in, and what its routes say of it that a page
 * is held to.
 */
type Browsed = Readonly<{
  /** The folder its web side is in, as a path from the project's root. */
  folder: string;
  /** The path it is served under, by the API and in the app alike: `purchase-orders`. */
  slug: string;
  /** Where an API that is somebody else's has it, when it is not served under `slug`. */
  path?: string;
  /** Who each of its operations is open to, as its routes hold it. */
  access?: Access;
}>;

/**
 * Where a browser's half of a resource is, in either kind of project, or
 * nothing for a resource that has none.
 *
 * Beside TypeScript routes it is the resource's one folder, and what mounts
 * the routes (`mount`) says the rest. Beside routes in another language it is
 * a second folder, under `webOut`, and the rest is said by what that
 * language's app mounts the resource by (`module`). A Rust resource has no
 * `mount` at all. Asked of `mount` alone, as this used to be, every resource
 * of a Rust project had no page, and its pages module came out as an empty
 * list: valid, compiled, and an app with nothing in its navigation.
 *
 * The slug and the rules are read from whichever the routes were written
 * from, in both cases, and not worked out again here: a page's address and
 * what it withholds are then the ones the service answers by.
 */
const browsedAt = (
  resource: GeneratedResource,
  out: string,
  webOut: string | undefined,
): Browsed | undefined => {
  const { mount, module, called } = resource;

  if (called !== undefined) {
    return { folder: `${out}/${resource.folder}`, slug: resource.folder, path: called.path };
  }

  if (mount !== undefined) {
    return {
      folder: `${out}/${resource.folder}`,
      slug: mount.slug,
      ...(mount.access === undefined ? {} : { access: mount.access }),
    };
  }

  const folder = webFolderOf(resource, webOut);

  return module === undefined || folder === undefined
    ? undefined
    : {
        folder,
        slug: module.slug,
        ...(module.access === undefined ? {} : { access: module.access }),
      };
};

/**
 * Every resource that has a page, as the module that lists them is told of
 * it: in config order, which is the order a navigation shows them in.
 *
 * A resource's rules are handed over as its routes hold them, already
 * resolved to a grant for each operation, so the page a viewer is shown and
 * the route that answers them cannot have been told two things.
 *
 * Each import is the path from the module to the resource's folder, wherever
 * the two are (`importFrom`). In a TypeScript project that is from `web.app`
 * to a folder under the server's `out`, and in a Rust one to a folder under
 * the web side's. Nothing else here knows which: the same resources, rules
 * and web settings give the same module in both, down to the specifiers
 * where the two folders are as far apart.
 */
const pagesOf = (
  resources: readonly GeneratedResource[],
  module: string,
  out: string,
  webOut: string | undefined,
): readonly AppPageInput[] =>
  resources.flatMap((resource) => {
    const page = resource.listPage;
    const browsed = browsedAt(resource, out, webOut);

    if (page === undefined || browsed === undefined) return [];

    const folder = importFrom(module, browsed.folder);
    const access = browsed.access;

    return [
      {
        name: resource.name,
        title: page.title,
        slug: browsed.slug,
        ...(browsed.path === undefined ? {} : { path: browsed.path }),
        client: {
          from: `${folder}/${page.client.module}`,
          factory: page.client.factory,
          record: page.client.record,
          // Where the project keeps a cache: how a page whose records point
          // at this resource is handed a client of it that reads through.
          ...(page.queries === undefined
            ? {}
            : {
                through: {
                  from: `${folder}/${page.queries.module}`,
                  name: page.queries.through,
                },
              }),
        },
        ...(page.theirs === undefined ? {} : { theirs: page.theirs }),
        ...(page.followed === undefined ? {} : { followed: page.followed }),
        ...(page.stream === undefined
          ? {}
          : {
              stream: {
                from: `${folder}/${page.stream.componentName}`,
                component: page.stream.componentName,
                related: page.stream.related,
                ...(page.stream.create === undefined ? {} : { create: page.stream.create }),
                ...(page.stream.me === undefined ? {} : { me: page.stream.me }),
              },
            }),
        page: {
          from: `${folder}/${page.componentName}`,
          component: page.componentName,
          can: page.can,
          ...(page.createsUnder === undefined ? {} : { createsUnder: page.createsUnder }),
        },
        ...(page.record === undefined
          ? {}
          : {
              record: {
                from: `${folder}/${page.record.componentName}`,
                component: page.record.componentName,
                key: page.record.key,
                related: page.record.related,
                // Who may make each move, as the routes were written with it:
                // the page for one record offers no more than they allow.
                ...(page.record.moves === undefined
                  ? {}
                  : { moves: { grants: resource.mount?.moves?.may ?? [] } }),
                ...(page.record.under === undefined ? {} : { under: page.record.under }),
              },
            }),
        ...(page.related.length === 0 ? {} : { related: page.related }),
        ...(access === undefined
          ? {}
          : {
              access: Object.fromEntries(
                pageOperations(page.record !== undefined).flatMap((operation) => {
                  const grant = access[operation];

                  return grant === undefined ? [] : [[operation, grant] as const];
                }),
              ),
            }),
      },
    ];
  });

/** The module that maps every resource to what is generated for it: beside `app`, by this name. */
const RESOURCE_MAP = "resource-map";

const mapPath = (app: string): string => posixPath(join(dirname(app), `${RESOURCE_MAP}.${TSX}`));

/**
 * Every resource with a client, as the map is told of it: in config order,
 * and by the segment and the path the module of pages has it at (`browsedAt`).
 */
const mappedIn = (
  resources: readonly GeneratedResource[],
  module: string,
  out: string,
  webOut: string | undefined,
): readonly ResourceMapEntry[] => {
  const placed = resources.flatMap((resource) => {
    const browsed = browsedAt(resource, out, webOut);

    return resource.mapped === undefined || browsed === undefined
      ? []
      : [{ mapped: resource.mapped, browsed }];
  });

  return placed.map(({ mapped: { references, ...mapped }, browsed }) => {
    const folder = importFrom(module, browsed.folder);
    const at = <Part extends Readonly<{ from: string }>>(part: Part): Part => ({
      ...part,
      from: `${folder}/${part.from}`,
    });

    return {
      ...mapped,
      slug: browsed.slug,
      path: browsed.path ?? `/${browsed.slug}`,
      pointsAt: references.flatMap(({ field, to }) => {
        const pointed = placed.find((other) => other.mapped.name === to);

        return pointed === undefined ? [] : [{ field, to: pointed.browsed.slug }];
      }),
      client: at(mapped.client),
      ...(mapped.form === undefined ? {} : { form: at(mapped.form) }),
      ...(mapped.outcome === undefined ? {} : { outcome: at(mapped.outcome) }),
      ...(mapped.details === undefined ? {} : { details: at(mapped.details) }),
      ...(mapped.listPage === undefined ? {} : { listPage: at(mapped.listPage) }),
      ...(mapped.recordPage === undefined ? {} : { recordPage: at(mapped.recordPage) }),
    };
  });
};

/**
 * The config's `web` section, checked against the rest of the config: what
 * draws, and which of a form and a list every resource is to get.
 */
type Web = Readonly<{
  /** As the config spells them, which is how the registry is asked. */
  state?: string;
  ui: string;
  list?: ListKind;
  /**
   * The directory each resource's web side goes in, as the config spells its
   * path, in a project whose service is in another language. Absent in a
   * TypeScript project, where it goes beside the routes: what is asked of
   * this is "is there a second folder", and the answer is this being there.
   */
  out?: string;
  /** The module that lists every page, as the config spells its path. */
  app?: string;
  /** The app's theme, as a module beside `app`, where the project asks for one: not yet formatted. */
  theme?: GeneratedFile;
  /**
   * What the pages keep answers in, where the project asks for a cache and
   * can have one: the library, what the module of pages is told of the
   * provider, and the provider's module beside `app`, not yet formatted.
   */
  data?: DataLayer;
  /** The library that draws, resolved, and where a copy-in kit's components are. */
  view: ViewTarget;
}>;

/** The frameworks whose routes are not TypeScript, as a config names them: `"axum"`. */
const inAnotherLanguage = (): string =>
  apiFrameworkIds
    .filter((id) => id in resourceEmitters)
    .map((id) => JSON.stringify(id))
    .join(", ");

/**
 * `out` under `web`, held against what the project's routes are written in
 * and against where they go: nothing wrong with it, or why it cannot be what
 * it is, each time at that key.
 *
 * It names a second folder, and there is a second folder only where the
 * first is one a browser's files cannot go in. So it is needed in a Rust
 * project and refused in a TypeScript one, where it would be read, kept in
 * the file, and written into by nothing: somebody would look for a client in
 * a folder that was never made. The same reasoning as `checkWebOut`, which
 * holds the flag to it.
 *
 * And the two folders are two, neither inside the other, by the rule and for
 * the reasons of `checkWebPlace`. In a project there is one reason more.
 * Neither folder is ever removed while the config names it, and each is
 * removed once the config stops naming it and it is empty (`emptiedBy`):
 * with one inside the other, moving the outer one would never find it empty.
 *
 * It is kept apart from two more places, for what a run answers for. Nothing
 * beneath the migrations directory is ever a file "this run stopped
 * producing" (`generatedFrom`), so a web side written there would never be
 * cleared of a resource taken out of the config; and `.formation` is where
 * formation keeps its own record, which is no part of what a project
 * compiles. Anywhere else in the project is the project's to choose: beside
 * its schemas, or a folder inside the crate's `src` that is not the
 * resources', are odd places for a front end and break nothing here.
 *
 * Paths are compared as they resolve from the project's root and not as the
 * file system has them, as `checkWebPlace` compares them.
 */
const webPlaceProblems = (
  config: ProjectConfig,
  language: ServerLanguage,
  root: string,
): readonly Diagnostic[] => {
  const out = config.web?.out;
  const migrations = config.server.migrations;
  /** Two folders, neither the other nor inside it. */
  const apart = (one: string, other: string): boolean =>
    !holds(resolve(root, one), resolve(root, other)) &&
    !holds(resolve(root, other), resolve(root, one));

  // No `default`: another language has to say where its web side goes.
  switch (language) {
    // It has none, and a config that asks for one has been refused (`javaProblems`).
    case "java":
      return [];
    case "typescript":
      return out === undefined
        ? []
        : [
            invalidConfig(
              `"out" under "web" is the directory each resource's web side is written in when the project's routes are in another language (${inAnotherLanguage()}). ${
                config.server.api === undefined
                  ? "This project writes no routes in one"
                  : `This project's routes are TypeScript too (${JSON.stringify(config.server.api)})`
              }, and what is written for a browser goes into each resource's folder under the server's "out" (${JSON.stringify(config.server.out)}), beside the routes: leave "out" out of "web".`,
              ["web", "out"],
            ),
          ];
    case "rust":
      return out === undefined
        ? [
            invalidConfig(
              `"web" writes TypeScript for each resource (its client, its form, its table, its pages), and this project's routes are written in Rust (${JSON.stringify(config.server.api)}), each resource a module of the crate, which is not where TypeScript goes. Add "out" under "web": the directory each resource's web side is written in, such as "web/src/resources". The front end that folder is in (a package with its React app) is the project's own to provide.`,
              ["web", "out"],
            ),
          ]
        : [
            ...(apart(config.server.out, out)
              ? []
              : [
                  invalidConfig(
                    `"out" under "web" (${JSON.stringify(out)}) and "out" under "server" (${JSON.stringify(config.server.out)}) have to be two folders, neither inside the other: one holds each resource's Rust module and the other the TypeScript that calls it, each in a folder named for the resource, and here one would be written into the other's. Give the web side a place of its own, such as "web/src/resources".`,
                    ["web", "out"],
                  ),
                ]),
            ...(migrations === undefined || apart(migrations, out)
              ? []
              : [
                  invalidConfig(
                    `"out" under "web" (${JSON.stringify(out)}) and "migrations" under "server" (${JSON.stringify(migrations)}) have to be two folders, neither inside the other: a migration is written once and is the project's from then on, so nothing in or under the migrations directory is ever removed by a run, and a web side written there would keep the client and the pages of every resource taken out of the config. Give the web side a place of its own, such as "web/src/resources".`,
                    ["web", "out"],
                  ),
                ]),
            ...(holds(resolve(root, dirname(LOCK_FILE)), resolve(root, out))
              ? [
                  invalidConfig(
                    `"out" under "web" (${JSON.stringify(out)}) is in ${posixPath(dirname(LOCK_FILE))}, where formation keeps its own record of what it wrote. Nothing there is the project's to compile, and nothing there is ever removed by a run. Give the web side a place of its own, such as "web/src/resources".`,
                    ["web", "out"],
                  ),
                ]
              : []),
          ];
  }
};

/**
 * What `web` asks for, or everything wrong with it, each at the key that
 * holds it.
 *
 * Judged once for the project and before any resource is generated. The same
 * section applies to every resource, so a mistake in it found there would be
 * reported once for each.
 *
 * The section means the same in either language: what draws, and which of a
 * form and a list each resource gets. What differs is where it is written,
 * which is `out`'s to say (`webPlaceProblems`), and so where a copy-in kit's
 * components are looked for.
 */
const webOf = async (
  config: ProjectConfig,
  language: ServerLanguage,
  root: string,
): Promise<Outcome<Web | undefined>> => {
  const web = config.web;

  if (web === undefined) return ok(undefined);

  const list = listKindOf(web.list);
  const ui = resolveUi(web.ui, "react");
  // Asked with a schema library that every state library takes. Whether the
  // one a resource is written in suits is that resource's to find out, and is
  // reported at its own entry.
  const stack =
    web.state === undefined || ui.kind === "invalid"
      ? undefined
      : resolveStack(
          toSelection({
            framework: "react",
            state: web.state,
            ui: web.ui,
            schema: "zod",
            syntax: "ts",
            tests: [],
          }),
        );
  const problems = [
    ...(web.state === undefined && web.list === undefined
      ? [
          invalidConfig(
            '"web" says what draws ("ui") and nothing to draw. Add "state" for each resource\'s form, "list" for a table or a page of its records, or both.',
            ["web"],
          ),
        ]
      : []),
    ...(ui.kind === "invalid"
      ? ui.diagnostics.map((diagnostic) => invalidConfig(diagnostic.message, ["web", "ui"]))
      : []),
    ...(stack?.kind === "invalid"
      ? stack.diagnostics.map((diagnostic) => invalidConfig(diagnostic.message, ["web", "state"]))
      : []),
    // A client with no API calls somebody else's routes, and the form is for what those accept.
    ...(web.state !== undefined &&
    config.server.api === undefined &&
    config.server.client === undefined
      ? [
          invalidConfig(
            '"state" writes the form for what each resource\'s routes accept, and is checked by their validator: set "api" under "server" as well.',
            ["web", "state"],
          ),
        ]
      : []),
    ...(web.list !== undefined && list === undefined
      ? [
          invalidConfig(
            `Unknown "list" ${JSON.stringify(web.list)}. Known: ${listKinds.join(", ")}.`,
            ["web", "list"],
          ),
        ]
      : []),
    ...(web.list !== undefined && config.server.client === undefined
      ? [
          invalidConfig(
            '"list" shows what a resource\'s client returns, and is typed by it: set "client" under "server" as well.',
            ["web", "list"],
          ),
        ]
      : []),
    // Among the rest and not before them: a section that is wrong in two
    // ways is told both, and fixed in one edit.
    ...webPlaceProblems(config, language, root),
    // A module of pages, in a project that writes none, would be an empty
    // list that looks like a mistake somewhere else.
    ...(web.app !== undefined && list !== LIST_PAGE
      ? [
          invalidConfig(
            '"app" is the module that lists every resource\'s page, and no pages are written: set "list" to "page" as well, or leave "app" out.',
            ["web", "app"],
          ),
        ]
      : []),
    // It holds markup, and a file of another kind would not be compiled as
    // such by anything.
    ...(web.app !== undefined && !web.app.endsWith(`.${TSX}`)
      ? [
          invalidConfig(
            `"app" is ${JSON.stringify(web.app)}, and the module it names holds markup: give it a path that ends in .${TSX}, such as "src/web/pages.${TSX}".`,
            ["web", "app"],
          ),
        ]
      : []),
    ...themeProblems(web, ui.kind === "invalid" ? undefined : ui.ui.uiLibrary),
    ...dataProblems(web, LIST_PAGE),
  ];

  if (problems.length > 0 || ui.kind === "invalid") return failed(problems);

  const theme = themeFile(web, ui.ui.uiLibrary);
  const data = dataLayer(web);

  const asked: Web = {
    ...(web.app === undefined ? {} : { app: web.app }),
    ...(theme === undefined ? {} : { theme }),
    ...(data === undefined ? {} : { data }),
    ...(web.out === undefined ? {} : { out: web.out }),
    ...(web.state === undefined ? {} : { state: web.state }),
    ui: web.ui,
    ...(list === undefined ? {} : { list }),
    // Where a copy-in kit's components were copied to is the project's to say
    // (components.json), and it is read from the project's root: a project
    // that is being created has none yet, and gets the kit's own default.
    //
    // But for a web side that goes into a second folder, which is in a front
    // end of its own: shadcn was set up there, and its components.json is
    // beside that package's manifest and not beside the crate's. So it is
    // looked for from that folder upwards, as far as the project's root, and
    // the nearest answers, as it does for `formation resource --web-out`.
    // Read from the root alone, a table written into `web/src/resources`
    // would import its buttons from shadcn's default alias, whatever the
    // front end calls its own, and nothing would say so until it was built.
    view: viewOf(
      ui.ui,
      web.out === undefined
        ? await componentsAliasFor(ui.ui, root)
        : await componentsAliasNear(ui.ui, resolve(root, web.out), root),
    ),
  };

  return ok(asked, themeNotes(web, ui.ui.uiLibrary));
};

/**
 * What one resource is asked for out of `web`, given what it can do.
 *
 * The section is the project's and the operations are each resource's, so
 * this is where the two meet. A resource that takes no writes has no use for
 * a form, and one that cannot be listed has nothing to fill a table. Neither
 * is a mistake in a config that asks for forms and pages, so neither is
 * reported: the resource gets what it can use.
 */
const webRequest = (
  web: Web | undefined,
  operations: readonly Operation[] | undefined,
  schemaLibrary: SchemaLibraryId,
  path: readonly string[],
): Outcome<Pick<ResourceRequest, "form" | "listTable" | "listPage" | "data" | "web">> => {
  if (web === undefined) return ok({});

  // No list of operations is all of them.
  const can = (operation: Operation): boolean =>
    operations === undefined || operations.includes(operation);
  const stack =
    web.state === undefined || !(can("create") || can("update"))
      ? undefined
      : resolveStack(
          toSelection({
            framework: "react",
            state: web.state,
            ui: web.ui,
            schema: schemaLibrary,
            syntax: "ts",
            tests: [],
          }),
        );

  if (stack?.kind === "invalid") {
    // The section was found sound, so this is about the one thing that is
    // this resource's own: what its schema is written in.
    return failed(stack.diagnostics.map((diagnostic) => invalidConfig(diagnostic.message, path)));
  }

  return ok({
    web: true,
    ...(stack === undefined
      ? {}
      : {
          form: {
            stack: stack.stack,
            ...(web.view.componentsAlias === undefined
              ? {}
              : { componentsAlias: web.view.componentsAlias }),
          },
        }),
    ...(web.list === undefined || !can("list")
      ? {}
      : web.list === LIST_PAGE
        ? {
            listPage: web.view,
            // With the page and only with it: the page is what reads
            // through the cache.
            ...(web.data === undefined ? {} : { data: { library: web.data.library } }),
          }
        : { listTable: web.view }),
  });
};

/**
 * What the resources of a project are to one another, before any is
 * generated: what a field can point at, and which records of each a caller
 * is given, as its config states it. The second because a rule of one
 * resource may go through a field that points at another, and because a
 * resource that points at records not everybody may see has to say so of its
 * own.
 */
type Known = Readonly<{
  targets: readonly ReferenceTarget[];
  records: readonly RecordsStated[];
}>;

/** What a config settles before any schema is read, and how one entry is then generated. */
type SettledProject = Readonly<{
  server: ServerStack;
  language: ServerLanguage;
  logs: AxumLogs | undefined;
  audited: Audited | undefined;
  imports: ImportEnding | undefined;
  web: Web | undefined;
  webOut: string | undefined;
  /**
   * Every one of a list of entries, generated as the resources of one
   * project. Each schema is read once, and each resource is told what the
   * others are, so that a field of one can point at a record of another.
   */
  resources: (entries: readonly ResourceEntry[]) => Promise<readonly Outcome<GeneratedResource>[]>;
  /**
   * What each of a list of entries is to the others. One that reads as no
   * resource is left out, and generating it says why.
   */
  known: (entries: readonly ResourceEntry[]) => Promise<Known>;
  /**
   * The resource each of a list of entries reads as beside the others, in
   * their order, and nothing for one that reads as none. Beside the others,
   * since a field that points at a record of one needs it to be there.
   */
  readAs: (entries: readonly ResourceEntry[]) => Promise<readonly (Resource | undefined)[]>;
  /** One entry, generated as a resource beside the ones it is told of. */
  resource: (
    entry: ResourceEntry,
    index: number,
    others: Known,
  ) => Promise<Outcome<GeneratedResource>>;
}>;

/**
 * One entry of a config on its way to being a resource: what will be asked
 * for it, and its schema as read. Held between the two, because what a
 * resource is to the others is known from the first reading and is needed by
 * every one of them before the second step.
 */
type Asked = Readonly<{
  request: Outcome<ResourceRequest>;
  /** Absent where the request was refused: a schema nothing will be asked of is not read. */
  ingested?: Outcome<IngestedSchema>;
  /**
   * Which records a caller is given, as the entry states it and before it is
   * held against any schema: that takes every resource of the project, read.
   */
  records?: RecordRules;
  /**
   * Who may move a record to a word of its state, as the entry states it and
   * before it is held against the schema, whose words they are.
   */
  moves?: MoveRules;
  /** Where the entry is in the config, for what is said of it once the others are known. */
  path: readonly string[];
}>;

/** What each option of a server is called in a config. A key missing here is one a mistake could not be put at. */
const SERVER_KEY_OF: Readonly<Record<keyof ServerSelection, keyof ProjectConfig["server"]>> = {
  api: "api",
  database: "db",
  client: "client",
  auth: "auth",
  graphql: "graphql",
  mcp: "mcp",
};

/**
 * A message of the registry's in a config's words. It names the options by
 * their flags, and neither `sync` nor `add` has them: there each is a key.
 */
const inConfigWords = (message: string): string =>
  message.replace(/--(api|db|client|auth)\b/g, '"$1"');

/**
 * Everything about a project that is not a resource, held to the config's
 * rules. Apart from `generateProject` so that `add --all` can ask one schema
 * at a time whether it can be a resource in this project, by the very call
 * that will generate it.
 */
const settleProject = async (
  config: ProjectConfig,
  root: string,
  schemaRoot: string,
  within: string | undefined,
): Promise<Outcome<SettledProject>> => {
  const resolution = resolveServer({
    ...(config.server.api === undefined ? {} : { api: config.server.api }),
    ...(config.server.db === undefined ? {} : { database: config.server.db }),
    ...(config.server.client === undefined ? {} : { client: config.server.client }),
    ...(config.server.auth === undefined ? {} : { auth: config.server.auth }),
    // Held to the registry's words like the four above: which word is built,
    // and beside which framework, is said there, and "none" resolves as
    // saying nothing.
    ...(config.server.graphql === undefined ? {} : { graphql: config.server.graphql }),
    ...(config.server.mcp === undefined ? {} : { mcp: config.server.mcp }),
  });

  if (resolution.kind === "invalid") {
    // Reported as the config's problem, at the key that holds it: in a project
    // there are no flags to have got wrong.
    return failed(
      resolution.problems.map(({ option, diagnostic }) =>
        invalidConfig(
          inConfigWords(diagnostic.message),
          option === undefined ? ["server"] : ["server", SERVER_KEY_OF[option]],
        ),
      ),
    );
  }

  // What the project is written in follows from what answers HTTP in it. A
  // Rust project is a crate, and where its generated modules may go is the
  // crate's to say: under `src`, each folder a module.
  const language =
    resolution.server.api === undefined
      ? "typescript"
      : apiFrameworks[resolution.server.api].language;
  const misplaced =
    language === "rust"
      ? rustLayoutProblems(config)
      : language === "java"
        ? javaProblems(config)
        : [];

  if (misplaced.length > 0) return failed(misplaced);

  const logs = logsOf(config, language);

  if (logs.kind === "problem") return failed([logs.problem]);

  const audited = auditedOf(config);

  if (audited.kind === "problem") return failed([audited.problem]);

  const imports = importsOf(config);

  if (imports.kind === "problem") return failed([imports.problem]);

  // A client is TypeScript whatever the routes are written in, and beside
  // Rust routes it goes in a second folder, with the rest of what a browser
  // is sent. A project names that folder by "out" under "web", so a client
  // with no "web" has nowhere to go. It is refused here, once and at its key,
  // where it would otherwise be refused once for each resource and in the
  // words of a flag (`--web-out`) this config does not have.
  //
  // And it stays refused, with no key for a client alone. "web" is the
  // section that says what is drawn: it needs "ui", and "state" or "list". A
  // config cannot say "a client and nothing drawn with it" for a Rust
  // project without a section that means something else in every other
  // project, so the message says what the section takes, and that there is
  // no having the client without it.
  if (language === "rust" && config.server.client !== undefined && config.web === undefined) {
    return failed([
      invalidConfig(
        `"client" writes the TypeScript that calls each resource's routes, and this project's routes are written in Rust (${JSON.stringify(config.server.api)}), each resource a module of the crate, which is not where TypeScript goes. It is written with the rest of a resource's web side, into the directory "out" under "web" names: add a "web" section with "out" (such as "web/src/resources"), "ui", and "state" or "list". That section says what is drawn as well, so a Rust project cannot ask for a client and nothing drawn with it: to have neither, leave "client" out.`,
        ["server", "client"],
      ),
    ]);
  }

  // It is served as a path of the app, so it has to be one, and one a router
  // reads as itself.
  if (config.server.openapi !== undefined && !servedAsWritten(config.server.openapi)) {
    return failed([
      invalidConfig(
        `"openapi" is the path the app serves its description at, such as "/openapi.json": a slash and a name, once or more, each name made of letters, digits, periods, hyphens, underscores and tildes. ${JSON.stringify(config.server.openapi)} is not such a path.`,
        ["server", "openapi"],
      ),
    ]);
  }

  const recorded = inRecords(config, root);

  if (recorded.length > 0) return failed(recorded);

  // Before the schemas are read: telling what kind of schema a file is opens
  // it, and reading a Zod schema runs it.
  const escaped = within === undefined ? [] : await escapes(config, root, schemaRoot, within);

  if (escaped.length > 0) return failed(escaped);

  const web = await webOf(config, language, root);

  if (web.kind === "failed") return failed(web.diagnostics);

  const outDir = resolve(root, config.server.out);
  // Only a project whose service is in another language has one: `webOf`
  // refused the key everywhere else. Each resource is then generated in its
  // two halves by the one call that generates it, which is what hands the
  // web side the rules the routes were written with (`guard`, below): a
  // client beside guarded Rust routes has the replies of a request refused
  // for who is calling, and its page withholds what the service denies.
  const webOut = web.value?.out === undefined ? undefined : posixPath(web.value.out);
  // Set only when callers are identified: `none` and nothing resolve alike.
  const auth = resolution.server.auth;
  // Who says who is calling, where anybody does. A Java project can bring a way of
  // its own (an `Identify` bean), which no config can name: it leaves "auth" out,
  // and there the rules are what says that callers are asked. One rule is enough,
  // and every resource then has to have them. "none" written out is a project that
  // says nobody is asked.
  const asks: Asker | undefined =
    language === "java" &&
    config.server.auth === undefined &&
    config.resources.some(
      ({ access, records, moves }) =>
        access !== undefined || records !== undefined || moves !== undefined,
    )
      ? OWN_IDENTIFY
      : auth;
  const challenge = asks === OWN_IDENTIFY ? OWN_CHALLENGE : (auths[asks ?? "none"].challenge ?? "");
  const requested = async (
    entry: ResourceEntry,
    index: number,
  ): Promise<Outcome<ResourceRequest>> => {
    const path = ["resources", String(index)];
    const schemaPath = resolve(schemaRoot, entry.schema);
    const library = await schemaLibraryOf(entry, schemaPath, path);
    const operations = operationsOf(entry, path);
    const rules = rulesOf(entry, asks, path);

    if (library.kind === "problem") return failed<never>([library.problem]);
    if (operations.kind === "problem") return failed<never>([operations.problem]);
    if (rules.kind === "problem") return failed<never>([rules.problem]);

    const forBrowser = webRequest(web.value, operations.value, library.value, path);

    if (forBrowser.kind === "failed") return failed<never>(forBrowser.diagnostics);

    return ok({
      ...forBrowser.value,
      schemaPath,
      schemaLibrary: library.value,
      server: resolution.server,
      outDir,
      ...(webOut === undefined ? {} : { webOutDir: resolve(root, webOut) }),
      ...(entry.select === undefined ? {} : { select: entry.select }),
      ...(entry.export === undefined ? {} : { exportName: entry.export }),
      ...(entry.name === undefined ? {} : { name: entry.name }),
      ...(entry.key === undefined ? {} : { key: entry.key }),
      ...(entry.plural === undefined ? {} : { plural: entry.plural }),
      ...(entry.label === undefined ? {} : { label: entry.label }),
      ...(entry.follow === undefined ? {} : { follow: entry.follow }),
      ...(entry.wake === undefined ? {} : { wake: entry.wake }),
      ...(entry.layout === undefined
        ? {}
        : { layout: { ...entry.layout, at: [...path, "layout"] } }),
      ...(operations.value === undefined ? {} : { operations: operations.value }),
      ...(config.server.openapi === undefined ? {} : { openapi: true }),
      ...(logs.value === undefined ? {} : { logs: logs.value }),
      ...(audited.value === undefined ? {} : { audited: audited.value }),
      ...(rules.value === undefined || asks === undefined
        ? {}
        : { guard: { rules: rules.value, challenge } }),
      project: true,
      // A Rust project's app module declares what its resources share. One
      // with no app module has nowhere that does, and each declares its own.
      ...(language === "rust" && config.server.app !== undefined
        ? { appModule: cratePath(config.server.app) }
        : {}),
      // And a Java project's classes are under one package.
      ...(language === "java" ? { basePackage: packageOf(config) ?? "" } : {}),
    });
  };
  const asked = async (entry: ResourceEntry, index: number): Promise<Asked> => {
    const path = ["resources", String(index)];
    const request = await requested(entry, index);
    const records = statedRecords(entry, asks, path);
    const moves = statedMoves(entry, asks, path);

    // All said where more than one is wrong: they are keys of one entry, and
    // none is fixed by fixing another.
    if (records.kind === "refused" || moves.kind === "refused") {
      return {
        request: failed<never>([
          ...(request.kind === "failed" ? request.diagnostics : []),
          ...(records.kind === "refused" ? records.diagnostics : []),
          ...(moves.kind === "refused" ? moves.diagnostics : []),
        ]),
        path,
      };
    }

    return request.kind === "failed"
      ? { request, path }
      : {
          request,
          ingested: await ingestSchema(request.value),
          ...(records.rules === undefined ? {} : { records: records.rules }),
          ...(moves.rules === undefined ? {} : { moves: moves.rules }),
          path,
        };
  };
  const targetOf = (read: Asked): readonly ReferenceTarget[] =>
    read.request.kind === "failed" || read.ingested === undefined
      ? []
      : knownAs(read.request.value, read.ingested);
  /**
   * One entry as the resource it will be generated as, with the record rules
   * its config states. Nothing where it reads as no resource: generating it
   * says why, and a rule of another that goes through to it is told to look
   * there.
   */
  const statedOf = (read: Asked, others: readonly ReferenceTarget[]): readonly RecordsStated[] => {
    const resource =
      read.request.kind === "failed" || read.ingested === undefined
        ? undefined
        : readAs(read.request.value, read.ingested, others);

    if (resource === undefined || read.request.kind === "failed") return [];

    // With who may ask it anything, since a rule of another resource that
    // reaches this one is held against that too.
    const access = grantsOf(read.request.value.guard?.rules, resource);

    return [{ resource, rules: read.records, ...(access === undefined ? {} : { access }) }];
  };
  /** Every field of one entry that points at a record, with the name of the resource pointed at. */
  const pointing = (read: Asked, others: readonly ReferenceTarget[]) =>
    read.request.kind === "failed" || read.ingested === undefined
      ? []
      : pointingFrom(read.request.value, read.ingested, others);
  /** What is wrong with the lists each entry's layout draws under a record, by the entry. */
  const underRefused = (
    read: readonly Asked[],
    resources: readonly (Resource | undefined)[],
  ): readonly (readonly Diagnostic[])[] => {
    const found = resources.flatMap((resource) => (resource === undefined ? [] : [resource]));

    return read.map((one, index) => {
      const own = resources[index];
      const layout = one.request.kind === "failed" ? undefined : one.request.value.layout;

      // A schema that reads as no resource is refused for that.
      return own === undefined || layout?.under === undefined
        ? []
        : underProblems(
            layout.under,
            own,
            found,
            {
              app: web.value?.app !== undefined,
              ownRoutes: resolution.server.api !== undefined,
              whole: found.length === resources.length,
              // Of what the entries ask, since a resource read here is not yet told.
              followed: read.flatMap(({ request }, at) => {
                const slug = resources[at]?.slug;

                return request.kind === "failed" ||
                  request.value.follow !== true ||
                  slug === undefined
                  ? []
                  : [slug];
              }),
            },
            [...layout.at, "under"],
          );
    });
  };
  /** The fields of one resource the others' pages draw it by, as a list or as a stream, each once, in the order the config has them. */
  const drawnBy = (
    slug: string | undefined,
    read: readonly Asked[],
    drawn: UnderAs,
  ): readonly string[] => [
    ...new Set(
      read.flatMap(({ request }) =>
        request.kind === "failed"
          ? []
          : (request.value.layout?.under ?? []).flatMap(({ list, by, as = "list" }) =>
              list === slug && as === drawn ? [by] : [],
            ),
      ),
    ),
  ];
  const generated = async (
    read: Asked,
    others: Known,
    pointed: ReturnType<typeof pointing>,
    under: Readonly<{
      refused: readonly Diagnostic[];
      listedBy: readonly string[];
      streamedBy: readonly string[];
    }> = { refused: [], listedBy: [], streamedBy: [] },
  ): Promise<Outcome<GeneratedResource>> => {
    if (read.request.kind === "failed") return failed<never>(read.request.diagnostics);

    const request = read.request.value;
    // What this one is known as, to find what points at it. By name, which
    // is how a field says what it points at.
    const [self] = targetOf(read);
    const [own] = statedOf(read, others.targets);
    // Held against the others before anything is generated, and nothing is
    // where they cannot be kept: a resource written without its rules gives
    // every record to every caller, which is the one thing they are there to
    // stop. A schema that reads as no resource has no rules to hold, and
    // generating it says what is wrong with it.
    const records =
      own === undefined
        ? undefined
        : settleRecords(own, request.guard?.rules, others.records, read.path);

    // The grants on moves, held against the schema that lists the moves, for
    // the same reason: a resource written without them lets whoever may
    // update a record approve it.
    const moves =
      own === undefined || read.moves === undefined
        ? undefined
        : settleMoves(own.resource, read.moves, request.guard?.rules, read.path);

    if (records?.kind === "refused" || moves?.kind === "refused" || under.refused.length > 0) {
      return failed<never>([
        ...(records?.kind === "refused" ? records.diagnostics : []),
        ...(moves?.kind === "refused" ? moves.diagnostics : []),
        ...under.refused,
      ]);
    }

    const outcome = await generateResource({
      ...request,
      ...(read.ingested === undefined ? {} : { ingested: read.ingested }),
      ...(request.guard === undefined || (records?.records === undefined && moves === undefined)
        ? {}
        : {
            guard: {
              ...request.guard,
              ...(records?.records === undefined ? {} : { records: records.records }),
              // Settled means stated: `records` is there exactly where the entry has the key.
              ...(records?.records === undefined || read.records === undefined
                ? {}
                : { stated: read.records }),
              ...(moves === undefined ? {} : { moves: moves.moves }),
            },
          }),
      ...(under.listedBy.length === 0 ? {} : { listedBy: under.listedBy }),
      ...(under.streamedBy.length === 0 ? {} : { streamedBy: under.streamedBy }),
      others: others.targets,
      referrers: pointed.filter((one) => one.to === self?.name).map((one) => one.referrer),
    });
    const said = [...(records?.diagnostics ?? []), ...outcome.diagnostics];

    return outcome.kind === "failed" ? failed<never>(said) : ok(outcome.value, said);
  };
  const knownOf = (read: readonly Asked[]): Known => {
    const targets = read.flatMap(targetOf);

    return { targets, records: read.flatMap((one) => statedOf(one, targets)) };
  };

  return ok(
    {
      server: resolution.server,
      language,
      logs: logs.value,
      audited: audited.value,
      imports: imports.value,
      web: web.value,
      webOut,
      resources: async (entries) => {
        const read = await Promise.all(entries.map(asked));
        const others = knownOf(read);
        const pointed = read.flatMap((one) => pointing(one, others.targets));

        const resources = read.map((one) => statedOf(one, others.targets)[0]?.resource);
        const refused = underRefused(read, resources);

        return Promise.all(
          read.map((one, index) =>
            generated(one, others, pointed, {
              refused: refused[index] ?? [],
              listedBy: drawnBy(resources[index]?.slug, read, "list"),
              streamedBy: drawnBy(resources[index]?.slug, read, "stream"),
            }),
          ),
        );
      },
      known: async (entries) => knownOf(await Promise.all(entries.map(asked))),
      readAs: async (entries) => {
        const read = await Promise.all(entries.map(asked));
        const targets = read.flatMap(targetOf);

        return read.map((one) => statedOf(one, targets)[0]?.resource);
      },
      // Tried alone, to learn whether it can be a resource of this project:
      // what points at it from the others is nothing that could stop it.
      resource: async (entry, index, others) => generated(await asked(entry, index), others, []),
    },
    web.diagnostics,
  );
};

/**
 * What a resource's folder and the migrations directory would share, as the
 * config's problem.
 *
 * A migration is written once and is the project's from then on: a runner
 * reads that directory, and nothing in it is ever removed by a run. A resource
 * written into it leaves its modules there for good, and its `table.sql`, a
 * second `create table`, beside the migrations that made the table. `adopt`
 * keeps the migrations in the folder the resources are in, so there it took no
 * more than a resource called Migration.
 *
 * Compared with case set aside, since a disk that does so has the two as one.
 *
 * 0.8.0 wrote a project so. Its resource has a table with rows in it, and the
 * way out for a new one, another plural, is a migration that drops that table.
 * So the refusal has a way out for that project too, and says which files go:
 * with the directory named and nothing moved, the next run finds no snapshot
 * and writes a first migration for tables that are there.
 */
const amongMigrations = (
  config: ProjectConfig,
  root: string,
  entries: readonly Entry[],
): readonly Diagnostic[] => {
  const { migrations, out } = config.server;

  if (migrations === undefined) return [];

  const placeOf = (...path: readonly string[]): string => resolve(root, ...path).toLowerCase();
  const kept = placeOf(migrations);
  const moved =
    "Move any migrations there are to the new directory (the numbered files and snapshot.json), and have what applies them read that one.";

  // No resource's name is at fault then, and no other name moves one out.
  if (holds(kept, placeOf(out))) {
    return [
      invalidConfig(
        `"migrations" under "server" (${JSON.stringify(posixPath(migrations))}) is or holds "out" under "server" (${JSON.stringify(posixPath(out))}), the directory each resource's folder is written in. Nothing in or under the migrations directory is ever removed by a run, and what applies them reads it, so no resource can be written there. Give each a directory of its own, such as "src/resources" and "migrations". ${moved}`,
        ["server", "migrations"],
      ),
    ];
  }

  return entries.flatMap(({ index, resource }) => {
    const folder = placeOf(out, resource.folder);

    return holds(folder, kept)
      ? [
          invalidConfig(
            `"${resource.name}" would be written into "${posixPath(out)}/${resource.folder}", which ${folder === kept ? "is" : "holds"} the directory "migrations" under "server" names (${JSON.stringify(posixPath(migrations))}). What applies migrations reads that directory, and nothing there is ever removed by a run. Give the resource a different "plural". Where its table is in use already, name another directory as "migrations" instead: a different plural is a different table, and the migration to it deletes this one with its rows. ${moved}`,
            ["resources", String(index), "plural"],
          ),
        ]
      : [];
  });
};

/** What a name that ends so was read without, before 0.8.1: its schema's name or one its entry gave. */
const READ_WITHOUT = /(Form|Schema)$/;

/**
 * Resources this run would rename though nobody asked it to, as the config's
 * problem.
 *
 * Until 0.8.1 a `Form` or a `Schema` at the end of a resource's name was
 * left off, whether the name was its schema's or its entry's. So a schema
 * titled `Consent Form` is the resource `Consent` in every project generated
 * until then: in the folder `consents`, served at `/consents`, kept in the
 * table `consents`. Read now, the same entry is `ConsentForm`. A run that
 * took that for a change would remove the one folder and write the other, and
 * write a migration that makes one table and drops the other with every row
 * in it. A migration that drops a table is otherwise written, with a warning,
 * since somebody took a resource out or renamed it. Here nobody did: a newer
 * formation read the same config, and a warning is too little. So the run is
 * refused until the entry says which is meant, which is one line.
 *
 * Told in two ways, and either is enough.
 *
 * By the migration this run would write: it makes the table of the name as it
 * is read now, and drops the one of the name as it was read. That is the loss
 * itself, and it is seen where nothing else is left to see: a project that
 * keeps what is generated out of its repository has its migrations and no
 * folder.
 *
 * And by the folders, which a project with no migrations has too: the one the
 * old name gave is in formation's record of what it generated from the
 * config, and the one the new name gives is not. Where there is no such list
 * (the record deleted, or kept out of a repository and the project cloned),
 * the folders themselves are asked for.
 *
 * Where another resource of this run has what the old name had, nothing would
 * go, and something else may: until 0.8.1 no project could hold a Consent
 * and a Consent Form, so one of the two is new, and nothing here says which.
 * If the new one is the Consent, it would take the folder, the path and the
 * table that the other one's records are in. So that is asked too, once.
 *
 * Only of a project whose record does not say what its resources were called
 * (`Manifest.resources`). From 0.8.1 a run writes that down, so a record
 * that has it was written by a run that read names as this one does: what is
 * renamed there was renamed by somebody, and is told as every other rename
 * is, by the migration's own warning. That is what lets this stop asking, and
 * the next release that reads a name another way has the old names to go by.
 *
 * An entry that gives the plural is never stopped. The plural is what the
 * table, the folder and the path are named by, and one that is written down
 * is not changed by how a name is read. So it is also how to say that the new
 * ones are meant, for a name the entry gives as for the schema's own: an
 * entry's `"name": "ConsentForm"` was read without its last word too, and
 * cannot be what says so.
 */
const renamedUnasked = async (
  config: ProjectConfig,
  root: string,
  entries: readonly Entry[],
  known: SettledProject["known"],
  tables: MigrationOutput["tables"],
): Promise<readonly Diagnostic[]> => {
  const candidates = entries.flatMap(({ index, resource }) => {
    const entry = config.resources[index];
    const formerly = resource.name.replace(READ_WITHOUT, "");

    return entry === undefined ||
      entry.plural !== undefined ||
      formerly === resource.name ||
      formerly === ""
      ? []
      : [{ index, entry, resource, formerly }];
  });

  // Nothing is read for a project with no such name, which is nearly all.
  if (candidates.length === 0) return [];

  const record = await readText(join(root, RECORDS, "manifest.json"));
  const manifest = record.kind === "text" ? parseManifest(record.text) : undefined;

  // Written by a run that read names as this one does: nothing to ask.
  if (manifest?.resources !== undefined) return [];

  const listed = manifest?.fromConfig;
  const out = keyAt(root, config.server.out);
  const there = (folder: string): Promise<boolean> =>
    listed === undefined
      ? readdir(resolve(root, config.server.out, folder)).then(
          () => true,
          () => false,
        )
      : Promise.resolve(listed.some((path) => path.startsWith(`${out}/${folder}/`)));
  /** The folder the old name gave, where it is there and the new name's is not. */
  const folderOf = async (
    resource: GeneratedResource,
    was: ReferenceTarget,
  ): Promise<string | undefined> => {
    if (await there(resource.folder)) return undefined;

    // As a TypeScript resource's folder is spelt, and as a Rust module is.
    const spelt = [was.slug, was.slug.replaceAll("-", "_")];

    return (
      await Promise.all(spelt.map(async (one) => ((await there(one)) ? [one] : [])))
    ).flat()[0];
  };
  const found = await Promise.all(
    candidates.map(async ({ index, entry, resource, formerly }) => {
      // Read again under the old name, for the plural that name gave: it is
      // a word's own (`PlanY` is `PlanYs`, where the rule for one word
      // would say `Planies`), and what the table and the folder were called
      // by is not to be guessed.
      const [was] = (await known([{ ...entry, name: formerly }])).targets;

      if (was === undefined) return [];

      const had = tableName({ plural: was.plural });
      const made = tableNames(resource.table).find((table) => tables?.made.includes(table));
      const dropped = made !== undefined && tables?.dropped.includes(had) === true;
      const folder = await folderOf(resource, was);
      // The table of the old name, where this run makes the new one's and
      // not that one: it is there already, and stays.
      const kept = made !== undefined && tables?.made.includes(had) === false;
      // Another resource of this run that has what the old name had: the
      // folder, the table, or both. Which of the two it has is said.
      const others = entries.flatMap((one) => {
        const takes = {
          folder: folder !== undefined && one.resource.folder === folder,
          table: kept && tableNames(one.resource.table).includes(had),
        };

        return one.index !== index && (takes.folder || takes.table) ? [{ ...one, takes }] : [];
      });
      const [other] = others;
      // The whole name ends in Form or in Schema, and the plural of either is
      // made with an s.
      const plural = `${resource.name}s`;

      if (other !== undefined) {
        const schema = legible(entry.schema);
        const theirs = legible(config.resources[other.index]?.schema ?? other.resource.name);
        const places = [
          ...(folder === undefined ? [] : [`${out}/${folder}`]),
          ...(other.takes.table ? [`the table "${had}"`] : []),
        ];
        const both = places.length > 1;
        const which = both ? "both" : folder === undefined ? "that table" : "that folder";

        return [
          invalidConfig(
            `"${schema}" is the resource "${resource.name}" in this run. Until 0.8.1 a "Form" or a "Schema" at the end of a resource's name was left off, so a project synced before then would have it as "${formerly}", in ${places.join(" and in ")}. This project has ${which}, this run gives ${both ? "them" : "it"} to "${theirs}" (the resource "${other.resource.name}"), and formation's record of the project does not say it was synced since 0.8.1. So one of the two is new here, and nothing says which. Say it in ${CONFIG_FILE}. If "${schema}" is the new one, give its entry "plural": "${plural}" (--plural ${plural} where formation add writes the entry). If it is the one the project has had, give its entry "name": "${formerly}", which leaves it as it is, and give the other entry another name: as the two stand, the other one takes ${other.takes.table ? "its table with every row in it, and " : ""}its folder and its path.`,
            ["resources", String(index)],
          ),
        ];
      }

      if (!dropped && folder === undefined) return [];

      const would = [
        ...(dropped
          ? [`the next migration would make "${made}" and would drop "${had}" with every row in it`]
          : []),
        ...(folder === undefined
          ? []
          : [`${out}/${resource.folder} would be written in place of ${out}/${folder}`]),
      ].join(", and ");

      return [
        invalidConfig(
          `"${legible(entry.schema)}" would be the resource "${resource.name}" from this run on, and the "${formerly}" this project has would go: ${would}. Until 0.8.1 a "Form" or a "Schema" at the end of a resource's name was left off, so in a project synced before then the two are one resource, which nobody asked to rename. Say in its entry in ${CONFIG_FILE} which is meant: "name": "${formerly}" leaves everything as it is, and "plural": "${plural}" has the new ${dropped ? "table, folder and path" : "folder and path"} made and the old ones removed.`,
          ["resources", String(index)],
        ),
      ];
    }),
  );

  return found.flat();
};

/**
 * Every resource in the config, and the module that mounts them.
 *
 * `schemaRoot` is where the config's schema paths are resolved from. It is the
 * project root in every case but one: a project that is being created does not
 * exist yet, so its starter schemas are read from the template they will be
 * copied from.
 *
 * `within`, when given, is a directory no path of the config may leave. A
 * config that names one outside it is refused before any schema is opened,
 * which for a Zod module means before it is run. Left out, nothing is
 * confined: a person at a terminal may keep a schema beside the project, in a
 * sibling package say, and that is theirs to decide.
 */
export const generateProject = async (
  config: ProjectConfig,
  root: string,
  schemaRoot: string = root,
  within?: string,
): Promise<Outcome<GeneratedProject>> => {
  const settled = await settleProject(config, root, schemaRoot, within);

  if (settled.kind === "failed") return settled;

  const { server, language, logs, audited, imports, web, webOut } = settled.value;
  // Set only when callers are identified: `none` and nothing resolve alike.
  const auth = server.auth;
  const generated = await settled.value.resources(config.resources);
  const diagnostics = generated.flatMap((outcome) => outcome.diagnostics);
  const resources = generated.flatMap((outcome) => (outcome.kind === "ok" ? [outcome.value] : []));
  const entries: readonly Entry[] = generated.flatMap((outcome, index) =>
    outcome.kind === "ok" ? [{ index, resource: outcome.value }] : [],
  );
  // Two resources that would be written into one folder and mounted under one
  // path, where the second would silently replace the first; and two whose
  // names meet where the project puts its resources side by side. The app's
  // imports are such a place only when an app is written, and the description
  // only when that app serves one.
  const clashes = clashesAmong(entries, [
    FOLDERS,
    TABLES,
    ...(config.server.app === undefined ? [] : [REPOSITORIES, IMPORTS]),
    ...(config.server.app === undefined || config.server.openapi === undefined ? [] : [COMPONENTS]),
  ]);
  // The app's own paths are in the way only where an app is written, and only
  // of the resources it mounts.
  const taken =
    config.server.app === undefined
      ? []
      : answeredTwice(
          config.server.openapi,
          // What an app mounts: a resource with routes, in either language.
          entries.filter(
            (entry) =>
              entry.resource.mount !== undefined ||
              entry.resource.module !== undefined ||
              entry.resource.java !== undefined,
          ),
          auth !== undefined,
          language === "java",
        );
  const first = [
    ...diagnostics,
    ...clashes,
    ...indexesTwice(entries),
    ...taken,
    ...amongMigrations(config, root, entries),
    ...(server.graphql === undefined || config.server.app === undefined
      ? []
      : graphAnsweredTwice(
          config.server.openapi,
          entries.filter(
            ({ resource }) =>
              resource.mount !== undefined ||
              resource.module !== undefined ||
              resource.java !== undefined,
          ),
          language,
        )),
    ...(server.mcp === undefined || config.server.app === undefined
      ? []
      : toolsAnsweredTwice(
          config.server.openapi,
          entries.filter((entry) => entry.resource.mount !== undefined),
        )),
  ];

  if (hasErrors(first) || resources.length !== generated.length) return failed(first);

  // The second surface, where the config asks for one: the schema of what was
  // just generated, and the modules that answer it. After the resources and
  // only when every one of them was generated, since it is a schema of all of
  // them and its fields ask their handlers.
  //
  // Both surfaces are told of each resource as it was read, so the resources
  // are read once for the two, and not at all for a project with neither.
  //
  // A Rust module says what it was written from, and is not read again. Nor is
  // a Java resource, whose GraphQL is written with the other files that are
  // about all of them (`javaFiles`).
  const overRust = server.graphql !== undefined && language === "rust";
  const overKit = server.graphql !== undefined && language === "typescript";
  const read =
    !overKit && server.mcp === undefined ? [] : await settled.value.readAs(config.resources);
  const graph = overKit ? graphOf(config, server.api, read, resources, audited) : undefined;
  const axumGraph = overRust ? axumGraphOf(config, resources) : undefined;
  // And the tools for an agent, where the config asks for them: one more
  // surface over what was just generated, made the same way and for the same
  // reason after it.
  const tools =
    server.mcp === undefined ? undefined : toolsFor(config, server.api, read, resources, audited);
  const all = [
    ...first,
    ...(graph?.diagnostics ?? []),
    ...(axumGraph?.diagnostics ?? []),
    ...(tools?.diagnostics ?? []),
  ];

  if (hasErrors(all)) return failed(all);

  const out = posixPath(config.server.out);
  const composer =
    config.server.app === undefined || server.api === undefined
      ? undefined
      : appComposers[server.api];
  const appModule = config.server.app;
  const mounted: readonly Mounted[] =
    appModule === undefined
      ? []
      : resources.flatMap((resource) =>
          resource.mount === undefined
            ? []
            : [{ ...resource.mount, from: importFrom(appModule, `${out}/${resource.folder}`) }],
        );

  // What changed since the last migration was written. The snapshot and the
  // names of the files beside it are the two things here that are read from
  // the project rather than derived from the config, because they are the two
  // that are about the past.
  const migrationsDir = config.server.migrations;
  const planner =
    migrationsDir === undefined || server.database === undefined
      ? undefined
      : migrationPlanners[server.database];
  // Only "it is not there" reads as "there is none". Any other failure (no
  // permission, a directory where the file should be) is a past that exists
  // and could not be read, and a planner told there is none starts over: 0001
  // again, from today's tables, over the 0001 that databases have already run.
  const fromThePast = <T>(reading: Promise<T>, none: T, what: string): Promise<Outcome<T>> =>
    reading.then(
      (value) => ok(value),
      (cause: unknown) =>
        typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT"
          ? ok(none)
          : failed<T>([
              {
                severity: "error",
                code: "migration/snapshot-invalid",
                message: `${what} could not be read (${cause instanceof Error ? cause.message : String(cause)}). The next migration is worked out from it, so none was planned.`,
              },
            ]),
    );
  const past =
    planner === undefined || migrationsDir === undefined
      ? undefined
      : {
          previous: await fromThePast<string | undefined>(
            readFile(join(root, migrationsDir, MIGRATION_SNAPSHOT), "utf8"),
            undefined,
            `${posixPath(migrationsDir)}/${MIGRATION_SNAPSHOT}`,
          ),
          // Every name, not only the ones that look like migrations: which of
          // them hold a number is the planner's to say. A directory that is not
          // there yet is a project that has never had one written.
          existing: await fromThePast<readonly string[]>(
            readdir(join(root, migrationsDir)),
            [],
            `The directory ${posixPath(migrationsDir)}`,
          ),
        };
  const planned =
    planner === undefined ||
    past === undefined ||
    past.previous.kind === "failed" ||
    past.existing.kind === "failed"
      ? undefined
      : planner({
          previous: past.previous.value,
          existing: past.existing.value,
          tables: resources.flatMap((resource) =>
            resource.table === undefined ? [] : [resource.table],
          ),
        });
  // Not asked of a project that is being created, whose schemas are read from
  // its template: what is on record there, and in its migrations, is of
  // whatever stood in the directory before, and a create writes a config of
  // its own.
  const unasked =
    schemaRoot === root
      ? await renamedUnasked(config, root, entries, settled.value.known, planned?.tables)
      : [];
  const everything = [
    // What was said of the config itself, and stopped nothing.
    ...settled.diagnostics,
    ...all,
    ...(past?.previous.diagnostics ?? []),
    ...(past?.existing.diagnostics ?? []),
    // The migration's own are about a file, and none is written by a run that
    // is stopped over it.
    ...(unasked.length > 0 ? unasked : (planned?.diagnostics ?? [])),
  ];

  if (hasErrors(everything)) return failed(everything);

  // What a Java project has beside its resources, its migrations among it:
  // the same plan, as Liquibase reads one.
  const java =
    language === "java"
      ? javaFiles(
          config,
          packageOf(config) ?? "",
          resources.flatMap((resource): readonly JavaResource[] =>
            resource.java === undefined ? [] : [resource.java],
          ),
          planned,
          auth === undefined ? undefined : SECURITY_SCHEMES[auth],
          server.graphql,
        )
      : undefined;

  if (java?.kind === "failed") return failed([...everything, ...java.diagnostics]);

  const inMigrations = (file: GeneratedFile): GeneratedFile => ({
    ...file,
    path: `${posixPath(migrationsDir ?? "")}/${file.path}`,
  });
  // Everything the run hands over, gathered once, each with what put it where
  // it is: this is the one place all of it is side by side, and so the one
  // place two of them can be seen to have been given one path.
  const placed: readonly Placed[] = [
    ...resources.flatMap((resource): readonly Placed[] => [
      ...resource.files.map((file) => ({
        // A Java resource is in three places (its classes, their tests, what the
        // tests read), so its files have their paths from the root already.
        file:
          resource.java === undefined
            ? { ...file, path: `${out}/${resource.folder}/${file.path}` }
            : file,
        what: `"${resource.name}"'s ${file.path}`,
        key: ["server", "out"],
        named: false,
      })),
      // Its other half, where it has one, as files of the project like the
      // rest and not as a second folder of the delivery (`beside`, which a
      // project run does not pass): each is named by its path from the root,
      // so it is recorded, held to "nobody edited this" and removed when the
      // config stops asking for it by the rules the module's files are.
      ...webFilesOf(resource, webOut).map((file, index) => ({
        file,
        what: `"${resource.name}"'s ${resource.web?.files[index]?.path ?? file.path}`,
        key: ["web", "out"],
        named: false,
      })),
    ]),
    ...(composer === undefined || appModule === undefined
      ? []
      : [
          {
            file: withHeader({
              path: posixPath(appModule),
              content: composer(mounted, {
                ...(config.server.openapi === undefined ? {} : { openapi: config.server.openapi }),
                ...(audited === undefined ? {} : { audited }),
                ...(graph?.kind === "ok" ? { graph: graph.value.mount } : {}),
                ...(tools?.kind === "ok" ? { tools: tools.value.mount } : {}),
                ...(auth === undefined
                  ? {}
                  : { auth: { id: auth, securityScheme: SECURITY_SCHEMES[auth] } }),
              }),
            }),
            what: APP_MODULE,
            key: ["server", "app"],
            named: true,
          },
        ]),
    ...[graph, axumGraph]
      .flatMap((surface) => (surface?.kind === "ok" ? surface.value.files : []))
      .map((file) => ({
        file: withHeader(file),
        what: "a module that answers GraphQL",
        // Beside the app module, which is the key that says where that is.
        key: ["server", "app"],
        named: false,
      })),
    ...(tools?.kind === "ok"
      ? tools.value.files.map((file) => ({
          file: withHeader(file),
          what: "a module that answers an agent's tools",
          // Beside the app module too.
          key: ["server", "app"],
          named: false,
        }))
      : []),
    ...(web?.app === undefined
      ? []
      : [
          {
            file: withHeader({
              path: posixPath(web.app),
              content: emitAppPages({
                ...(auth === undefined ? {} : { authentication: auth, callerPath: CALLER_PATH }),
                pages: pagesOf(resources, web.app, out, webOut),
                ...(web.data === undefined ? {} : { data: web.data.provider }),
              }),
            }),
            what: "the module that lists every resource's page",
            key: ["web", "app"],
            named: true,
          },
          {
            file: withHeader({
              path: mapPath(web.app),
              content: emitResourceMap({
                pages: `./${basename(web.app).replace(/\.[^.]+$/, "")}`,
                resources: mappedIn(resources, web.app, out, webOut),
              }),
            }),
            what: "the module that maps every resource to what is generated for it",
            key: ["web", "app"],
            named: false,
          },
        ]),
    ...(web?.theme === undefined
      ? []
      : [
          {
            file: withHeader(web.theme),
            what: "the app's theme",
            key: ["web", "theme"],
            named: false,
          },
        ]),
    ...(web?.data === undefined
      ? []
      : [
          {
            file: withHeader(web.data.file),
            what: "the module that holds the cache the pages read through",
            key: ["web", "data"],
            named: false,
          },
        ]),
    ...(language === "rust"
      ? rustModules(
          config,
          resources,
          auth,
          logs,
          audited,
          axumGraph?.kind === "ok" ? axumGraph.value.mount : undefined,
        )
      : []),
    ...(java?.value ?? []),
    ...(planned?.migration === undefined || java !== undefined
      ? []
      : [
          {
            file: withHeader(inMigrations(planned.migration), "once"),
            what: "the next migration",
            key: ["server", "migrations"],
            named: false,
          },
        ]),
    ...(planned?.snapshot === undefined || java !== undefined
      ? []
      : [
          {
            file: inMigrations(planned.snapshot),
            what: "the record of the tables the last migration left",
            key: ["server", "migrations"],
            named: false,
          },
        ]),
  ];
  const collisions = collisionsAmong(placed);

  if (collisions.length > 0) return failed([...everything, ...collisions]);

  const files = placed.map((entry) => entry.file);
  const unclosed =
    appModule !== undefined && mounted.some((entry) => entry.followed === true)
      ? await followsUnclosed(root, appModule)
      : [];
  const uninstalled =
    web?.data === undefined || web.app === undefined
      ? []
      : await dataUnlisted(root, web.app, web.data.library);
  const unlisted =
    graph?.kind === "ok"
      ? await graphUnlisted(root)
      : axumGraph?.kind === "ok"
        ? await cratesUnlisted(root)
        : java !== undefined && server.graphql !== undefined
          ? await libraryUnlisted(root)
          : [];
  // One list for the project: every resource's form shares a button with
  // every other's, and a component named twice would be added twice.
  const copied = resources
    .flatMap((resource) => [
      ...(resource.form?.copyIn?.components ?? []),
      ...(resource.listTable?.copyIn?.components ?? []),
      ...(resource.listPage?.copyIn?.components ?? []),
    ])
    .filter((name, at, all) => all.indexOf(name) === at)
    .sort();
  const copyIn = await componentsLacked(
    copied,
    web?.view.componentsAlias ?? DEFAULT_UI_ALIAS,
    web?.out === undefined ? [root] : upTo(resolve(root, web.out), root),
  );

  return ok(
    {
      files:
        imports === undefined
          ? files
          : withImportsEnded(
              files,
              config.resources.map((entry) => posixPath(entry.schema)),
              imports,
            ),
      resources: resources.map((resource) => resource.name),
      copyIn,
    },
    [...everything, ...(java?.diagnostics ?? []), ...unclosed, ...uninstalled, ...unlisted],
  );
};

/**
 * What a Rust project says of itself, for its run in a browser: see
 * `published.ts`. `root` is where its formation.config.json is.
 *
 * It throws, with what a sync would have said, where the project cannot be
 * read: a run that went on with no resources would find nothing to try and
 * pass.
 */
export const publishedOf = async (root: string): Promise<Published> => {
  const file = join(root, CONFIG_FILE);
  const config = await readConfig(root);

  if (config === undefined) throw new Error(`There is no ${file}.`);

  const settled =
    config.kind === "failed" ? config : await settleProject(config.value, root, root, undefined);

  if (config.kind === "failed" || settled.kind === "failed") {
    throw new Error(`${file}: ${settled.diagnostics.map(({ message }) => message).join(" ")}`);
  }

  if (settled.value.language === "java") {
    throw new Error(
      `${file}: the service is Java, and there is no run in a browser for one yet, so nothing is published for it.`,
    );
  }

  if (settled.value.language !== "rust") {
    throw new Error(
      `${file}: the service is TypeScript, and publishes this itself, from the module "app" under "server" names.`,
    );
  }

  const { records } = await settled.value.known(config.value.resources);

  if (records.length !== config.value.resources.length) {
    throw new Error(
      `${file}: a resource it lists cannot be read. Run formation sync, which says which and why.`,
    );
  }

  return publishedFrom(records, settled.value.server.auth);
};

/**
 * What would be answered at the path GraphQL is, as the config's problem: a
 * resource served under it, which is mounted first and would answer every
 * query as a create, and a description served at it. The one address is the
 * surface's own (`GRAPH_PATH`), so it is the other that moves.
 */
const graphAnsweredTwice = (
  openapi: string | undefined,
  entries: readonly Entry[],
  language: ServerLanguage,
): readonly Diagnostic[] => [
  ...entries
    .filter(({ resource }) => servedAt(resource) === GRAPH_PATH)
    .map(({ index, resource }) =>
      invalidConfig(
        `"${resource.name}" would be served under ${GRAPH_PATH}, which is where a project that sets "graphql" answers its queries. ${
          language === "typescript"
            ? "A resource is mounted first, so a query sent there would be taken for a record to create."
            : "Two things at one path are a service that stops as it starts."
        } Give the resource a different "plural", or set "graphql" to "none".`,
        ["resources", String(index), "plural"],
      ),
    ),
  ...(openapi === GRAPH_PATH
    ? [
        invalidConfig(
          `"openapi" is "${openapi}", which is where a project that sets "graphql" answers its queries. Serve the description at a path of its own, such as "/openapi.json".`,
          ["server", "openapi"],
        ),
      ]
    : []),
];

/**
 * What would be answered at the path the tools are, as the config's problem:
 * a resource served under it, which is mounted first and would take every
 * message for a record to create, and a description served at it. The one
 * address is the surface's own (`TOOLS_PATH`), so it is the other that moves.
 */
const toolsAnsweredTwice = (
  openapi: string | undefined,
  entries: readonly Entry[],
): readonly Diagnostic[] => [
  ...entries
    .filter(({ resource }) => servedAt(resource) === TOOLS_PATH)
    .map(({ index, resource }) =>
      invalidConfig(
        `"${resource.name}" would be served under ${TOOLS_PATH}, which is where a project that sets "mcp" answers an agent. A resource is mounted first, so a message sent there would be taken for a record to create. Give the resource a different "plural", or set "mcp" to "none".`,
        ["resources", String(index), "plural"],
      ),
    ),
  ...(openapi === TOOLS_PATH
    ? [
        invalidConfig(
          `"openapi" is "${openapi}", which is where a project that sets "mcp" answers an agent. Serve the description at a path of its own, such as "/openapi.json".`,
          ["server", "openapi"],
        ),
      ]
    : []),
];

/** The modules that answer an agent's tools, from the project's root, and how the app module mounts them. */
type Tooled = Readonly<{
  files: readonly GeneratedFile[];
  mount: Readonly<{ from: string; identifies: boolean; records: boolean }>;
}>;

/**
 * A project's tools for an agent: the module that answers a message, and the
 * framework's route to it, written beside the app module that mounts them.
 *
 * `read` and `resources` are as `graphOf` takes them: every resource of the
 * config as it was read, and what was generated for each, in one order.
 */
const toolsFor = (
  config: ProjectConfig,
  api: ApiFrameworkId | undefined,
  read: readonly (Resource | undefined)[],
  resources: readonly GeneratedResource[],
  audited: Audited | undefined,
): Outcome<Tooled> => {
  const appModule = config.server.app;
  const binding = api === undefined ? undefined : toolBindings[api];

  // The route is one more thing the app module mounts, as the graph's is. A
  // project without one would be written two modules that nothing reaches.
  if (appModule === undefined || binding === undefined) {
    return failed([
      invalidConfig(
        `"mcp" is set, and the route that answers it is mounted by the project's app module, which this project has none of. Set "app" under "server" to the module to write, or set "mcp" to "none".`,
        ["server", "mcp"],
      ),
    ]);
  }

  const out = posixPath(config.server.out);
  const served = resources.flatMap((resource, index) => {
    const one = read[index];

    return resource.mount === undefined || one === undefined
      ? []
      : [{ generated: resource, mount: resource.mount, resource: one }];
  });
  const problems = toolProblems(served.map((one) => one.resource));

  if (problems.length > 0) return failed(problems);

  const folder = posix.join(posix.dirname(posixPath(appModule)), TOOLS_FOLDER);
  const module = (name: string): string => posix.join(folder, name);
  // Each as the import that reaches it from the tools' own folder, without an
  // extension: what ends a relative import is the delivery's to settle.
  const from = (path: string): string => importFrom(module(TOOLS_MODULE), path);
  const input = {
    served: served.map(({ generated, mount, resource }) => ({
      resource,
      name: mount.name,
      handlers: from(`${out}/${generated.folder}/${HANDLERS_MODULE}`),
      model: from(`${out}/${generated.folder}/${MODEL_MODULE}`),
      guarded: mount.access !== undefined && isGuarded(mount.access),
    })),
    ...(audited === undefined ? {} : { audited }),
    app: from(posixPath(appModule).replace(/\.[^./]+$/, "")),
  };
  const identifies = toolsIdentify(input);
  const records = toolsRecord(input);

  return ok({
    files: [
      { path: `${module(TOOLS_MODULE)}.ts`, content: emitTools(input) },
      {
        path: `${module(TOOLS_ROUTES_MODULE)}.ts`,
        content: binding({ app: input.app, identifies, records }),
      },
    ],
    mount: {
      from: importFrom(appModule, module(TOOLS_ROUTES_MODULE)),
      identifies,
      records,
    },
  });
};

/** What a project with no app module is told where it asks for GraphQL. */
const GRAPH_UNMOUNTED = invalidConfig(
  `"graphql" is set, and the route that answers it is mounted by the project's app module, which this project has none of. Set "app" under "server" to the module to write, or set "graphql" to "none".`,
  ["server", "graphql"],
);

/** The modules that answer GraphQL, from the project's root, and how the app module mounts them. */
type Graphed = Readonly<{
  files: readonly GeneratedFile[];
  mount: Readonly<{ from: string; identifies: boolean; records: boolean }>;
}>;

/**
 * A project's GraphQL surface: its schema as a module, the module that
 * answers a request, and the framework's route to it, written beside the app
 * module that mounts them.
 *
 * `read` is every resource of the config as it was read, in the config's
 * order, and `resources` what was generated for each, in the same order: one
 * says what the schema holds, and the other where a resource's handlers are.
 */
const graphOf = (
  config: ProjectConfig,
  api: ApiFrameworkId | undefined,
  read: readonly (Resource | undefined)[],
  resources: readonly GeneratedResource[],
  audited: Audited | undefined,
): Outcome<Graphed> => {
  const appModule = config.server.app;
  const binding = api === undefined ? undefined : graphBindings[api];

  // The route is one more thing the app module mounts. A project without one
  // mounts its resources itself, and would be written three modules that
  // nothing reaches: a surface asked for and not served.
  if (appModule === undefined || binding === undefined) {
    return failed([GRAPH_UNMOUNTED]);
  }

  const out = posixPath(config.server.out);
  // Every resource that has routes, each with the resource it was read as. A
  // run that gets here generated every entry, so the two lists are in step.
  const served = resources.flatMap((resource, index) => {
    const one = read[index];

    return resource.mount === undefined || one === undefined
      ? []
      : [{ generated: resource, mount: resource.mount, resource: one }];
  });
  // A subgraph is the same schema with what a gateway asks besides, and the same
  // modules: which of the two a project asked for is in the schema from here on.
  const schema = graphSchemaOf(
    served.map((one) => one.resource),
    { subgraph: config.server.graphql === "subgraph" },
  );

  if (schema.kind === "failed") return failed(schema.diagnostics);

  const folder = posix.join(posix.dirname(posixPath(appModule)), GRAPH_FOLDER);
  const module = (name: string): string => posix.join(folder, name);
  // Each as the import that reaches it from the graph's own folder, without
  // an extension: what ends a relative import is the delivery's to settle.
  const from = (path: string): string => importFrom(module(GRAPH_MODULE), path);
  const input = {
    schema: schema.value,
    served: served.map(({ generated, mount, resource }) => ({
      resource,
      name: mount.name,
      handlers: from(`${out}/${generated.folder}/${HANDLERS_MODULE}`),
      guarded: mount.access !== undefined && isGuarded(mount.access),
    })),
    ...(audited === undefined ? {} : { audited }),
    app: from(posixPath(appModule).replace(/\.[^./]+$/, "")),
  };
  const identifies = graphIdentifies(input);
  const records = graphRecords(input);

  return ok(
    {
      files: [
        { path: `${module(GRAPH_SCHEMA_MODULE)}.ts`, content: emitGraphSchema(schema.value) },
        { path: `${module(GRAPH_MODULE)}.ts`, content: emitGraph(input) },
        {
          path: `${module(GRAPH_ROUTES_MODULE)}.ts`,
          content: binding({ app: input.app, identifies, records }),
        },
      ],
      mount: {
        from: importFrom(appModule, module(GRAPH_ROUTES_MODULE)),
        identifies,
        records,
      },
    },
    schema.diagnostics,
  );
};

/**
 * A Rust project's GraphQL surface: the modules `emitAxumGraph` writes, as
 * modules of the app's own, and what the app mounts them by.
 *
 * Every resource is handed over with what its own module was written with
 * (`written`), and so are the audit and the logs, off the first of them: one
 * project writes all of its resources with the same. The emitter refuses by
 * name what no Rust graph does, and what it says is the run's to report, with
 * nothing written.
 *
 * A module of a crate has to be declared by another. `src/lib.rs` is the
 * project's own file, which no sync writes, so the app module declares it, and
 * a child of `src/app.rs` is in `src/app/`.
 *
 * A subgraph is the same modules with what a gateway asks besides, as it is of a
 * TypeScript project.
 */
const axumGraphOf = (
  config: ProjectConfig,
  resources: readonly GeneratedResource[],
): Outcome<Readonly<{ files: readonly GeneratedFile[]; mount: AxumGraphMount }>> => {
  const { app } = config.server;

  if (app === undefined) return failed([GRAPH_UNMOUNTED]);

  const out = cratePath(config.server.out);
  const written = resources.flatMap(({ folder, written: using }) =>
    using === undefined ? [] : [{ ...using, module: `${out}::${folder}` }],
  );
  const { audit, audited, logs } = written[0] ?? {};
  const { files, folder, mount, diagnostics } = emitAxumGraph({
    subgraph: config.server.graphql === "subgraph",
    served: written.map(({ resource, module, access, records }) => ({
      resource,
      module,
      ...(access === undefined ? {} : { access }),
      ...(records === undefined ? {} : { records }),
    })),
    ...(audit === undefined ? {} : { audit }),
    ...(audited === undefined ? {} : { audited }),
    ...(logs === undefined ? {} : { logs }),
  });

  return mount === undefined
    ? failed(diagnostics)
    : ok(
        {
          files: files.map((file) => ({
            ...file,
            path: posix.join(posixPath(app).replace(/\.rs$/, ""), folder, file.path),
          })),
          mount,
        },
        diagnostics,
      );
};

/**
 * What a Rust project that serves GraphQL is told where its `Cargo.toml` does
 * not list the crates its generated modules use: what `graphUnlisted` says of
 * a `package.json`, for the same reason and as often.
 *
 * A crate under `[dev-dependencies]` alone is one the service does not build
 * with, so it is not listed as far as this goes.
 */
const cratesUnlisted = async (root: string): Promise<readonly Diagnostic[]> => {
  const read = await readText(join(root, CARGO_MANIFEST));

  if (read.kind !== "text") return [];

  const missing = GRAPH_CRATES.filter(({ name }) => !listsCrate(read.text, name));

  return missing.length === 0
    ? []
    : [
        {
          severity: "warning",
          code: "graphql/package-missing",
          message: `"graphql" is set, and what answers it uses the ${missing.length === 1 ? "crate" : "crates"} ${missing.map(({ name }) => name).join(" and ")}, which ${CARGO_MANIFEST} does not list: the project will not build until it does. Add ${missing.length === 1 ? "it" : "them"}: cargo add ${missing.map(({ name, range }) => `${name}@${range}`).join(" ")}`,
          source: CARGO_MANIFEST,
        },
      ];
};

/**
 * The same of a Java project, whose build is two files: `build.gradle`, which
 * asks for the library, and the lock file beside it, which says what the build
 * may use. Gradle refuses a library the second does not hold, and writing it
 * takes a resolution over the network, which is why it is a command to run and
 * nothing a sync does. So each is said on its own: the library with what follows
 * it, and, once it is asked for, the lock file until that holds it too. A
 * project with no lock file builds without one, and is told nothing of it.
 *
 * The line has no version. Spring Boot's list has one, as for every library
 * beside it, and one written here would stay when that moved.
 */
const libraryUnlisted = async (root: string): Promise<readonly Diagnostic[]> => {
  const build = await readText(join(root, BUILD_SCRIPT));

  if (build.kind !== "text") return [];

  const warned = (message: string, source: string): readonly Diagnostic[] => [
    { severity: "warning", code: "graphql/package-missing", message, source },
  ];

  if (!listsGraphLibrary(build.text)) {
    return warned(
      `"graphql" is set, and what answers it uses the library ${GRAPH_LIBRARY.name}, which ${BUILD_SCRIPT} does not ask for: the project will not build until it does. Add a line under "dependencies", with no version, since Spring Boot's list has it: implementation '${GRAPH_LIBRARY.name}'. Then write the lock files again, which the build is held to: ${WRITE_LOCKS}`,
      BUILD_SCRIPT,
    );
  }

  const lock = await readText(join(root, GRADLE_LOCK));

  return lock.kind !== "text" || locksGraphLibrary(lock.text)
    ? []
    : warned(
        `"graphql" is set, and ${BUILD_SCRIPT} asks for the library ${GRAPH_LIBRARY.name}, which ${GRADLE_LOCK} does not hold: the project will not build until it does. Write the lock files again: ${WRITE_LOCKS}`,
        GRADLE_LOCK,
      );
};

/**
 * What a project that serves GraphQL is told when the package its generated
 * modules import is not among its dependencies.
 *
 * `sync` writes modules and never a `package.json`, which is its owner's. So
 * a project that turns the surface on gets three modules that import a
 * package it does not have, and would learn that from a failed build. It is
 * told here, with the command, on the run that makes it wanted and on each
 * one after it until it is there.
 *
 * Only of a `package.json` at the project's root that could be read: where
 * there is none, the project's dependencies are kept somewhere this does not
 * know of, and nothing is said of a file that was not read.
 *
 * Listed for development only, it is there for `npm run dev`, the tests and
 * the typecheck, and not in an image installed without development packages
 * around a bundle that leaves packages out, which is how a created service
 * is built: the service starts and has no `graphql` to import. That is said
 * too, as a note and not a warning, since a project that bundles its packages
 * keeps it there rightly and this cannot tell the two apart. The command
 * says `--save-prod`: without it npm keeps a package in the section it is
 * already listed in.
 */
const graphUnlisted = async (root: string): Promise<readonly Diagnostic[]> => {
  const read = await readText(join(root, "package.json"));
  // A file that is not JSON, or not an object, is one this cannot speak of:
  // whatever reads it for the project says what is wrong with it.
  const manifestOf = (text: string): Readonly<Record<string, unknown>> | undefined => {
    try {
      const parsed: unknown = JSON.parse(text);

      return typeof parsed === "object" && parsed !== null
        ? (parsed as Readonly<Record<string, unknown>>)
        : undefined;
    } catch {
      return undefined;
    }
  };
  const lists = (section: unknown): boolean =>
    typeof section === "object" &&
    section !== null &&
    Object.hasOwn(section, GRAPH_DEPENDENCY.name);
  const manifest = read.kind === "text" ? manifestOf(read.text) : undefined;

  if (manifest === undefined || lists(manifest.dependencies)) return [];

  return lists(manifest.devDependencies)
    ? [
        {
          severity: "info",
          code: "graphql/package-missing",
          message: `"graphql" is set, and what answers it imports the package ${GRAPH_DEPENDENCY.name} when the service runs. package.json lists it under devDependencies only, and an install without those (npm ci --omit=dev, which a created service's image runs) leaves it out. Unless the build bundles it, move it: npm install --save-prod ${GRAPH_DEPENDENCY.name}@${GRAPH_DEPENDENCY.range}`,
          source: "package.json",
        },
      ]
    : [
        {
          severity: "warning",
          code: "graphql/package-missing",
          message: `"graphql" is set, and what answers it imports the package ${GRAPH_DEPENDENCY.name}, which package.json does not list: the project will not build until it does. Add it: npm install ${GRAPH_DEPENDENCY.name}@${GRAPH_DEPENDENCY.range}`,
          source: "package.json",
        },
      ];
};

/**
 * What a project with a followed list is told to add to its entry point.
 *
 * A project created from 0.8.0 on has them: `createApp` takes the signal to close
 * the streams by whether or not a list is followed, and the template passes it.
 * Before that it was taken only where one is, so the template could not, and the
 * entry point is written once and is its owner's from then on. So the lines are
 * given here to a project of that age, on the run that makes them wanted, and on
 * each one after it until they are there.
 *
 * Looked for where the templates put it: `server.ts`, beside the app module. One
 * that is somewhere else, or does not call `createApp`, is a project that starts
 * its own way, and nothing is said of a file that was not read.
 */
const followsUnclosed = async (root: string, appModule: string): Promise<readonly Diagnostic[]> => {
  const path = posixPath(join(dirname(appModule), "server.ts"));
  const read = await readText(join(root, path));

  return read.kind !== "text" ||
    !read.text.includes("createApp(") ||
    // The property, and not the word: the file says "leaving" in its comments.
    /\bleaving\s*[:,}]/.test(read.text)
    ? []
    : [
        {
          severity: "warning",
          code: "project/follow-unclosed",
          message: `A list is followed, and ${path} does not close its streams when the process stops: a stop waits for them and then cuts them off. Three lines there do it. Above the call of createApp: const leaving = new AbortController(); As the last argument of createApp, with undefined for any it is not given before that one (identify, audit): { leaving: leaving.signal } And first in what stops the server: leaving.abort();`,
          source: path,
        },
      ];
};

const MANIFEST = "package.json";

/**
 * What a project whose pages read through a cache is told of the package
 * they import (`dataUninstalled`), by the manifest that is nearest the
 * module of pages: looked for from that module's folder upwards, as far as
 * the project's root, since a front end in a folder of its own has a
 * manifest of its own. Not above the root: what is there is not this
 * project's to be told about.
 */
const dataUnlisted = async (
  root: string,
  app: string,
  library: DataLayer["library"],
): Promise<readonly Diagnostic[]> => {
  const found = (
    await Promise.all(
      upTo(dirname(resolve(root, app)), root).map(async (directory) => {
        const read = await readText(join(directory, MANIFEST));

        return read.kind === "text" ? { directory, text: read.text } : undefined;
      }),
    )
  ).find((read) => read !== undefined);

  return found === undefined
    ? []
    : dataUninstalled(
        library,
        looseJson(found.text),
        posixPath(join(relative(root, found.directory), MANIFEST)),
      );
};

// ---- Commands ----------------------------------------------------------------

export const readConfig = async (root: string): Promise<Outcome<ProjectConfig> | undefined> => {
  const read = await readText(join(root, CONFIG_FILE));

  return configRead(read)?.parsed;
};

/**
 * A config file that was read, as its text and what it says, or `undefined`
 * for one that is not there. One that is there and is not text (UTF-16, or
 * not UTF-8 at all) is a config that failed, in the words a schema file in
 * that state is refused in.
 */
const configRead = (
  read: TextRead,
): Readonly<{ text: string | undefined; parsed: Outcome<ProjectConfig> }> | undefined => {
  // No `default` arm: a new answer from reading a file has to be an answer here.
  switch (read.kind) {
    case "missing":
      return undefined;
    case "unreadable":
      return {
        text: undefined,
        parsed: failed([
          {
            severity: "error",
            code: "project/config-invalid",
            message: `The config file cannot be read: ${read.why}`,
            source: CONFIG_FILE,
          },
        ]),
      };
    case "text":
      return { text: read.text, parsed: parseConfig(read.text, CONFIG_FILE) };
  }
};

export const missingConfig = (command: RunResult["command"]): RunResult =>
  failedRun({ command }, "usage", [
    {
      severity: "error",
      code: "project/config-missing",
      message: `There is no ${CONFIG_FILE} in this directory. Run this from a project's root, start one with "formation create <directory>", or bring formation into an app that is already here with "formation adopt".`,
    },
  ]);

/**
 * Why a project could not be generated, as the caller has to act on it. A
 * config that parses can still be wrong (a framework that does not exist, two
 * resources in one folder), and that is the config's to fix, as much as when
 * it does not parse at all. So is what it says of which records a caller is
 * given, and of who may move one: the rule is a line of the config, whichever
 * of the two files is changed to make it one that can be kept. Anything else
 * is about a schema.
 */
const generationProblem = (diagnostics: readonly Diagnostic[]): RunProblem =>
  diagnostics.some(
    (diagnostic) =>
      diagnostic.severity === "error" &&
      (diagnostic.code === "project/config-invalid" ||
        diagnostic.code === "project/records-unusable" ||
        diagnostic.code === "project/moves-unusable"),
  )
    ? "usage"
    : "input";

export type ProjectRunOptions = Readonly<{ force: boolean; dryRun: boolean }>;

const label = (config: ProjectConfig, count: number): string =>
  `${count} ${count === 1 ? "resource" : "resources"}${config.server.api === undefined ? "" : `, ${config.server.api}`}${config.server.db === undefined ? "" : ` + ${config.server.db}`}${
    config.web === undefined
      ? ""
      : `, ${[config.web.state, config.web.ui, config.web.list, config.web.data].filter((part) => part !== undefined).join(" + ")}`
  }`;

/**
 * What a Rust or a Java service from a template of ours has to be told before
 * it will start, for each way of identifying callers: the settings its own
 * `src/auth.rs` stops for the want of, or its `ByToken.java` or
 * `ByCertificate.java` (`templates/<id>/auth/<way>`, which a test holds these
 * names to). Exhaustive on purpose: a new way has to say what it will not
 * start without, or a create with it prints a line that ends in the service's
 * own refusal.
 */
const TOLD_BEFORE_IT_STARTS: Readonly<Record<CallerAuthId, readonly string[]>> = {
  oidc: ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"],
  "client-certificate": ["CLIENT_CERT_SUBJECT_HEADER"],
};

/**
 * The line that starts a Rust or a Java service, as the last of the steps a create
 * prints. With nobody identified it is the command and no more. A service
 * that identifies its callers stops at once when it has not been told how,
 * and no value the CLI could print is the answer: a provider's addresses are
 * the user's own, and a header's name is their proxy's. So the line is still
 * the command, and says after it what has to be set first and where the
 * project says what each is. It was once the bare command there too, which
 * is a next step that fails.
 *
 * A comment on the line and not a line of its own: every line of these is
 * something to type, and this one can still be typed as it stands.
 *
 * Asked of the files the template wrote and not of whose template it is, as
 * the other steps are. Somebody's own class or module may ask for other things
 * or for nothing, and then nothing is said of it. A copy of ours asks for the
 * same, and is told the same.
 */
const startedWith = (
  command: string,
  auth: string | undefined,
  skeleton: readonly GeneratedFile[],
  /** Whether a file is among the ones that may read the settings. */
  reads: (path: string) => boolean,
): string => {
  const readers = skeleton.filter(({ path }) => reads(path));
  const reader = (name: string): GeneratedFile | undefined =>
    readers.find(({ content }) => content.includes(`"${name}"`));
  const readme = skeleton.find(({ path }) => path === "README.md")?.content;
  // Found by name: a config says how callers are identified in a word, and
  // `none`, nothing at all and a word that is no way of these all come to
  // nothing to set.
  const settings = Object.entries(TOLD_BEFORE_IT_STARTS).find(([way]) => way === auth)?.[1] ?? [];
  // Where the project says what each one is: its README, where that has the
  // section ours have, and otherwise the file that reads them.
  const where =
    readme?.includes("\n## Who is calling\n") === true
      ? '"Who is calling" in README.md'
      : `${reader(settings[0] ?? "")?.path ?? ""} says what each is`;

  return settings.length > 0 && settings.every((name) => reader(name) !== undefined)
    ? `${command}  # set ${settings.join(", ")} first: ${where}`
    : command;
};

/**
 * The step a run cannot take for a copy-in UI kit: adding the components what
 * it wrote imports. None where nothing needs adding.
 */
const copyInSteps = (
  project: GeneratedProject,
  skeleton: readonly GeneratedFile[] = [],
): readonly string[] => {
  // A project that is being created has nothing on disk to find them in, and
  // a template may bring them: ours does, for the kit it was made with. The
  // default alias, because that is what these files were written with.
  const brought = (name: string): boolean =>
    componentPaths(DEFAULT_UI_ALIAS, name).some((path) =>
      skeleton.some((file) => file.path === path || file.path.endsWith(`/${path}`)),
    );
  const command = copyInCommand({
    copyIn: { components: project.copyIn.filter((name) => !brought(name)) },
  });

  return command === undefined ? [] : [command];
};

/**
 * A run with those steps after it, where it delivered. A command to add
 * components for files that were refused would send the caller to fix the
 * wrong thing.
 */
const withCopyIn = (run: RunResult, project: GeneratedProject): RunResult => {
  const steps = copyInSteps(project);

  return run.ok && steps.length > 0 ? { ...run, next: [...(run.next ?? []), ...steps] } : run;
};

/** Whether `path` is somewhere beneath `directory`, however either was spelt. */
const beneath = (directory: string, path: string): boolean => {
  const climbed = posix.relative(posix.normalize(directory), posix.normalize(path));

  return (
    climbed !== "" && climbed !== ".." && !climbed.startsWith("../") && !posix.isAbsolute(climbed)
  );
};

/**
 * Of a generated project's files, the ones the next run answers for: all of
 * them but the migrations directory. A migration is written once and is the
 * project's from then on, and the snapshot beside it is the one record of what
 * the database holds, so neither is ever a file "this run stopped producing".
 */
const generatedFrom = (
  config: ProjectConfig,
  files: readonly GeneratedFile[],
): readonly string[] => {
  const migrations = config.server.migrations;

  return files
    .map((file) => file.path)
    .filter((path) => migrations === undefined || !beneath(posixPath(migrations), path));
};

/** The names the manifest records the config's two modules under (`Manifest.named`). */
const SERVER_APP = "server.app";
const WEB_APP = "web.app";

/** A path of the config as the manifest keys a file: from the project's root, forward slashes. */
const keyAt = (cwd: string, path: string): string => posixPath(relative(cwd, resolve(cwd, path)));

/**
 * The directories the config names for what is generated from it: where the
 * resources' folders go, and where their web sides go in a project that has
 * a second place for them. Recorded by every project run, so that the run
 * after one of them moved knows the old one for formation's.
 */
const foldersOf = (config: ProjectConfig, cwd: string): readonly string[] => [
  // A Java resource's tests are in a second folder, of the same package.
  ...(languageOf(config) === "java" ? javaFolders(config) : [config.server.out]).map((folder) =>
    keyAt(cwd, folder),
  ),
  ...(config.web?.out === undefined ? [] : [keyAt(cwd, config.web.out)]),
];

/**
 * What a run that removes is told of the project. Not where it may remove
 * from: that is whatever the last run recorded as generated from the config
 * and this one does not generate, wherever in the project the last run put
 * it. Outside the project a file is removed only under a directory the
 * config names now (`under`): an `out` may be anywhere, a monorepo puts one
 * beside the project, and a resource taken out of the config loses its
 * files there as it does here. What an `out` outside the project left
 * behind when it *moved* stays, and the run says where and how much.
 *
 * It used to be a list of places, read off this run's config: the directory
 * the resources are in, the module that mounts them, the directory of the
 * web sides and the module of pages. That is right for a resource taken out
 * of the config, and wrong for every edit that changes a place. Move `out`
 * under `web` and the old folders were outside what the new config named,
 * so they stayed, with a client for every resource in a folder nothing
 * regenerates; drop `app` under `web` and the module of pages stayed and
 * imported pages that the same run had removed; take the section out and
 * nothing it had written was looked at. Each was then dropped from the
 * record as well, so no later run removed it either.
 *
 * What is left to say is what is never removed: the directories the config
 * names now, however empty, and anything in the migrations directory, by the
 * rule `generatedFrom` states. A config whose `migrations` has come to
 * point at something an earlier run generated does not hand it over.
 *
 * And the one file that is handed to the project instead of removed: the
 * module that mounts the resources, when `app` is taken out of `server`.
 * Taking that key out says "I mount them myself from here on", and the
 * generated module is what a person starts that from: the entry point, the
 * tests and the modules beside it all still import it, and a run that
 * removed it left a project that did not compile and said only that a file
 * was gone. A module that has *moved* is another matter: it is written at
 * the new path by the same run, and the old one is removed like anything
 * else.
 *
 * The module of pages (`app` under `web`) is not handed over, and that
 * difference is deliberate. What it imports is each resource's pages, which
 * the same run removes when the section or its pages go, so left behind it
 * is a module importing files that are not there. The app module imports
 * routes and repositories, which are still generated.
 */
const pruneScope = (config: ProjectConfig, cwd: string): PruneScope => ({
  under: foldersOf(config, cwd),
  apart: config.server.migrations === undefined ? [] : [keyAt(cwd, config.server.migrations)],
  yielded:
    config.server.app === undefined
      ? [
          {
            name: SERVER_APP,
            // One sentence for however many files, and true of each: which
            // of them was the module is what such a record cannot say, and
            // in a project that never had the key none of them was.
            unrecorded: (count, files) =>
              `formation no longer generates ${count} ${count === 1 ? "file" : "files"} that this run leaves where ${count === 1 ? "it is" : "they are"}: ${files}. This project's record (.formation/manifest.json) was written by a version of formation that did not note which file was the app module, the one "app" under "server" names, and ${CONFIG_FILE} has no such key now. So a run cannot tell a module the project has taken over from any other file it has stopped generating, and what that version wrote outside the directories the config names now is left in place: the project's to keep or to delete. A run that writes brings the record up to date, and this is not said again.`,
            said: (key) =>
              `formation no longer generates ${key}: "app" was taken out of "server" in ${CONFIG_FILE}, which says the project mounts its resources itself from here on. The module is left in place as what to start that from, and is the project's own now: no later run regenerates it or removes it. Put "app" back to have it generated again.`,
          },
        ]
      : [],
});

/**
 * What every project run tells the delivery of the project, for the record
 * the next run goes by: which files came from the config, which directories
 * the config named for them, which single files it named by a key, and what
 * it called each resource. `create` records it and removes nothing; `sync`
 * and `add` add what removing needs.
 */
const recordOf = (
  config: ProjectConfig,
  cwd: string,
  { files, resources }: GeneratedProject,
): Readonly<{
  generated: readonly string[];
  folders: readonly string[];
  named: Readonly<Record<string, string>>;
  resources: readonly string[];
}> => ({
  generated: generatedFrom(config, files),
  folders: foldersOf(config, cwd),
  named: {
    ...(config.server.app === undefined ? {} : { [SERVER_APP]: keyAt(cwd, config.server.app) }),
    ...(config.web?.app === undefined ? {} : { [WEB_APP]: keyAt(cwd, config.web.app) }),
  },
  resources,
});

/**
 * What `sync` does once it holds the lock, for a run that already does (`upgrade`).
 *
 * `instead` is for asking what a sync would do once some schemas have changed,
 * before they have: for a schema as the config spells it, the file to read in
 * its place. Only documents, which are read by themselves. A Zod module
 * imports others from where it is.
 */
export const syncProject = async (
  options: ProjectRunOptions,
  cwd: string,
  within: string | undefined,
  instead: ReadonlyMap<string, string> = new Map(),
): Promise<RunResult> => {
  const config = await readConfig(cwd);

  if (config === undefined) return missingConfig("sync");
  if (config.kind === "failed") return failedRun({ command: "sync" }, "usage", config.diagnostics);

  const read =
    instead.size === 0
      ? config.value
      : {
          ...config.value,
          resources: config.value.resources.map((entry) => ({
            ...entry,
            schema: instead.get(entry.schema) ?? entry.schema,
          })),
        };
  const project = await generateProject(read, cwd, cwd, within);

  if (project.kind === "failed") {
    return failedRun(
      { command: "sync" },
      generationProblem(project.diagnostics),
      project.diagnostics,
    );
  }

  return withCopyIn(
    deliveredRun(
      {
        command: "sync",
        name: basename(cwd),
        stack: label(config.value, project.value.resources.length),
      },
      await deliver({
        files: project.value.files,
        folder: cwd,
        cwd,
        ...options,
        ...(within === undefined ? {} : { within }),
        project: {
          ...recordOf(config.value, cwd, project.value),
          prune: pruneScope(config.value, cwd),
        },
      }),
      project.diagnostics,
    ),
    project.value,
  );
};

/**
 * `formation sync`: regenerate everything the config describes.
 *
 * The lock is held from before the config is read until after the manifest is
 * written. A second run that began in between would otherwise read the same
 * snapshot and plan the same migration number.
 *
 * `within` confines the run to a directory: see `generateProject`. The command
 * line passes none. The MCP server passes the directory it was started in,
 * because there the config was not necessarily written by whoever asked for
 * the run.
 */
export const executeSync = (
  options: ProjectRunOptions,
  cwd: string = process.cwd(),
  within?: string,
): Promise<RunResult> =>
  exclusively({ root: cwd, command: "sync", dryRun: options.dryRun }, () =>
    syncProject(options, cwd, within),
  );

/**
 * A project's first run, for one whose config was worked out a moment ago and
 * is not on the disk (`adopt`): the config goes there with what is generated
 * from it, or neither does, as `add` has it.
 */
export const startProject = async (
  config: ProjectConfig,
  options: Readonly<{ dryRun: boolean }>,
  cwd: string,
): Promise<RunResult> => {
  const project = await generateProject(config, cwd);

  if (project.kind === "failed") {
    return failedRun({ command: "adopt" }, "usage", project.diagnostics);
  }

  const content = serializeConfig(config);
  const run = deliveredRun(
    { command: "adopt", name: basename(cwd), stack: label(config, 0) },
    await deliver({
      files: project.value.files,
      folder: cwd,
      cwd,
      // Never: nothing here is formation's yet, so a file in the way is the
      // project's, and there is no flag that hands one over.
      force: false,
      dryRun: options.dryRun,
      alongside: [{ path: CONFIG_FILE, content }],
      project: recordOf(config, cwd, project.value),
    }),
    project.diagnostics,
  );

  return run.ok
    ? { ...run, files: [configFile(content, undefined, options.dryRun), ...run.files] }
    : run;
};

export type AddOptions = ProjectRunOptions &
  Readonly<{
    schema?: string;
    select?: string;
    exportName?: string;
    name?: string;
    key?: string;
    plural?: string;
    operations: readonly string[];
    /** Every schema the document holds, where it is otherwise the one `select` names. */
    all?: boolean;
    /** With `all`: schemas to leave out, by name or pointer. */
    except?: readonly string[];
    /** A resource of the config to copy from what a schema does not say: see `like.ts`. */
    like?: string;
    /** With `like`: parts of that entry to leave out. */
    without?: readonly string[];
  }>;

/** The config file itself as a run reports it: it travels beside the delivery, not in it. */
const configFile = (
  content: string,
  existing: string | undefined,
  dryRun: boolean,
): DeliveredFile => ({
  path: CONFIG_FILE,
  content,
  status: existing === content ? "unchanged" : dryRun ? "planned" : "written",
});

/**
 * The flags `--all` cannot be given with, each about one schema: a name every
 * resource would share, or a choice of the one to read. Refused and not passed
 * over, like any flag that would do nothing.
 */
const notWithAll = (options: AddOptions): readonly string[] =>
  (
    [
      ["--select", options.select],
      ["--export", options.exportName],
      ["--name", options.name],
      ["--plural", options.plural],
    ] as const
  ).flatMap(([flag, value]) => (value === undefined ? [] : [flag]));

/** What `--like` came to for a run: whom it copied from, what, and whether that fits a schema. */
type Likened = Readonly<{
  from: KnownEntry;
  copied: Copied;
  /** What the copied parts name that an entry's schema does not have, read beside the entries given. */
  unfit: (entry: ResourceEntry, beside: readonly ResourceEntry[]) => Promise<readonly Diagnostic[]>;
}>;

/**
 * The entry a run's flags describe, with what `--like` copies under it, or
 * nothing where the flag was not given.
 *
 * Not for a schema that is in the config already. Adding one again changes
 * the options its flags name and keeps the rest, which somebody wrote by hand,
 * and this would put another resource's rules over them.
 */
const likenedTo = async (
  config: ProjectConfig,
  stated: ResourceEntry,
  options: AddOptions,
  cwd: string,
  within: string | undefined,
): Promise<Outcome<Likened | undefined>> => {
  const without = options.without ?? [];

  if (options.like === undefined) {
    return without.length === 0
      ? ok(undefined)
      : failed([invalidConfig("--without says what --like leaves out, and --like was not given.")]);
  }

  if (options.all !== true && config.resources.some((entry) => sameResource(entry, stated))) {
    return failed([
      invalidConfig(
        `"${legible(stated.schema)}" is in the config already, with what it says of itself. --like is for a new resource, and would replace that with another's: change the entry in ${CONFIG_FILE}, then run sync.`,
      ),
    ]);
  }

  // With the new entry in it, so that a run that is confined has refused its
  // path before any schema is opened.
  const settled = await settleProject(
    { ...config, resources: [...config.resources, stated] },
    cwd,
    cwd,
    within,
  );

  if (settled.kind === "failed") return settled;

  // With rules, since without any a project that identifies its callers reads
  // no entry at all, and what is asked here is only names and fields.
  const read = (entries: readonly ResourceEntry[]) =>
    settled.value.readAs(withStarterAccess({ ...config, resources: entries }).resources);
  const names = (await read(config.resources)).map((resource) => resource?.name);
  const known = config.resources.map((entry, index): KnownEntry => {
    const name = names[index];

    return { entry, ...(name === undefined ? {} : { name }) };
  });
  const from = entryLike(options.like, known);

  if (from.kind === "failed") return from;

  const copied = copyFrom(from.value, stated, without);

  return copied.kind === "failed"
    ? copied
    : ok({
        from: from.value,
        copied: copied.value,
        unfit: async (entry, beside) => {
          // Read without what was copied, some of which is what may not fit.
          // One that is no resource is left to generation to say so of.
          const [own] = await read([
            { ...stated, ...(entry.select === undefined ? {} : { select: entry.select }) },
            ...beside,
          ]);

          return own === undefined ? [] : lacking(from.value, copied.value, own, without);
        },
      });
};

/**
 * The entries a run adds: the one its flags describe, or with `--all` one for
 * each of the document's schemas that can be a resource here.
 */
const entriesToAdd = async (
  config: ProjectConfig,
  stated: ResourceEntry,
  options: AddOptions,
  likened: Likened | undefined,
  cwd: string,
  within: string | undefined,
): Promise<Outcome<readonly ResourceEntry[]>> => {
  const except = options.except ?? [];

  if (options.all !== true) {
    if (except.length > 0) {
      return failed([
        invalidConfig("--except says what --all leaves out, and --all was not given."),
      ]);
    }

    const unfit = (await likened?.unfit(stated, config.resources)) ?? [];

    return unfit.length > 0 ? failed(unfit) : ok([stated]);
  }

  const unfit = notWithAll(options);

  if (unfit.length > 0) {
    return failed([
      invalidConfig(
        `${unfit.join(", ")} ${unfit.length === 1 ? "is" : "are"} about one schema, and --all adds every one. Leave that one out with --except and add it by itself.`,
      ),
    ]);
  }

  // With the new entry in it, so that a run that is confined has refused the
  // document's path before the document is opened.
  const path = ["resources", String(config.resources.length)];
  const settled = await settleProject(
    { ...config, resources: [...config.resources, stated] },
    cwd,
    cwd,
    within,
  );

  if (settled.kind === "failed") return settled;

  // Asked once and here. Each is the same for every schema, so left to be
  // found schema by schema it would pass over the whole document, in as many
  // warnings as there are schemas.
  const file = resolve(cwd, stated.schema);
  const library = await schemaLibraryOf(stated, file, path);
  const operations = operationsOf(stated, path);

  if (library.kind === "problem") return failed([library.problem]);
  if (operations.kind === "problem") return failed([operations.problem]);

  if (library.value === "zod") {
    return failed([
      invalidConfig(
        "--all reads a JSON Schema or OpenAPI document. A Zod module's schemas are added one at a time, with --export.",
      ),
    ]);
  }

  const read = await schemasInDocument(file);

  if (read.kind === "failed") return read;

  // What a field of one of them may point at: the project's resources, and
  // every schema of the document, since two of those may point at each other
  // and each is tried alone. Asked once, and not once for each one tried.
  const beside = [
    ...config.resources,
    ...read.value.schemas
      .filter((schema) => schema.object)
      .map((schema) => ({
        ...stated,
        ...(schema.select === undefined ? {} : { select: schema.select }),
      })),
  ];
  const others = await settled.value.known(beside);

  return everyEntry({
    path: stated.schema,
    read: read.value,
    shared: stated,
    present: config.resources.filter((entry) => resolve(cwd, entry.schema) === file),
    except,
    // With the starter rules it will be given: without any, a project that
    // identifies its callers refuses every one.
    attempt: async (entry) => {
      const lacks = (await likened?.unfit(entry, beside)) ?? [];

      return lacks.length > 0
        ? failed(lacks)
        : settled.value.resource(
            withStarterAccess({ ...config, resources: [entry] }).resources[0] ?? entry,
            0,
            others,
          );
    },
  });
};

/** The keys of an entry a flag of `add` writes. The rest are written by hand, or copied by `--like`. */
const BY_FLAG: ReadonlySet<string> = new Set([
  "schema",
  "library",
  "select",
  "export",
  "name",
  "key",
  "plural",
  "operations",
] satisfies readonly (keyof ResourceEntry)[]);

/**
 * What an entry that was there already kept, since no flag of this run named
 * it. Said, because the run was asked about one key of it and the others
 * decide the table and who may write to it.
 */
const keptSaid = (
  before: ProjectConfig,
  added: readonly ResourceEntry[],
  source: string,
): readonly Diagnostic[] =>
  before.resources.flatMap((existing, index) => {
    const entry = added.find((one) => sameResource(existing, one));
    const kept =
      entry === undefined
        ? []
        : RESOURCE_KEYS.filter(
            (key) =>
              existing[key] !== undefined &&
              entry[key] === undefined &&
              // Goes with the `follow` it is said of: see `withResource`.
              !(key === "wake" && entry.follow !== undefined),
          );

    return kept.length === 0
      ? []
      : [
          {
            severity: "info" as const,
            code: "project/entry-kept" as const,
            message: `"${legible(existing.schema)}" is in the config already, and what this run did not name is as the entry had it: ${kept
              .map((key) => {
                const value = existing[key];

                // A name is short and says which table it is. A rule or a layout is read in the file.
                return typeof value === "string"
                  ? `"${key}" (${JSON.stringify(value)})`
                  : `"${key}"`;
              })
              .join(
                ", ",
              )}. A flag changes the one it names, and any of them is changed or taken out in ${source}, then formation sync.`,
            path: ["resources", String(index)],
          },
        ];
  });

/**
 * After a refusal of a new entry: that it was not written, and how to write it.
 *
 * A refusal says which key of the entry to add or change, and puts it at the
 * entry's place in the config. For a key no flag writes ("records", which a
 * resource that points at hidden records has to have) that is advice `add`
 * cannot be given, at a place that is not in the file. So the entry is given,
 * as it would have been written, for whoever goes on by hand.
 */
const byHandSaid = (
  before: ProjectConfig,
  config: ProjectConfig,
  diagnostics: readonly Diagnostic[],
  liked: boolean,
): readonly Diagnostic[] => {
  const refused = config.resources.flatMap((entry, index) => {
    const keys = diagnostics.flatMap(({ severity, path = [] }) =>
      severity === "error" &&
      path[0] === "resources" &&
      path[1] === String(index) &&
      path[2] !== undefined &&
      !BY_FLAG.has(path[2])
        ? [path[2]]
        : [],
    );

    return keys.length === 0 || before.resources.some((one) => sameResource(one, entry))
      ? []
      : [{ entry, keys }];
  });
  const keys = [...new Set(refused.flatMap((one) => one.keys))].map((key) => `"${key}"`);

  return refused.length === 0
    ? []
    : [
        {
          severity: "info",
          code: "project/schema-passed-over",
          message: `Nothing was written, so ${CONFIG_FILE} has no such ${refused.length === 1 ? "entry" : "entries"} yet, and add has no flag for ${keys.join(" or ")}. ${liked ? "Write" : "Where another resource has rules that fit, --like copies them. Otherwise write"} ${refused.length === 1 ? "it" : "each"} under "resources" by hand, with ${keys.join(" and ")} as the refusal says, then run formation sync:\n${refused
            .map(({ entry }) => `  ${JSON.stringify(entry)}`)
            .join("\n")}`,
        },
      ];
};

const addResource = async (
  schemaArgument: string,
  options: AddOptions,
  cwd: string,
  within: string | undefined,
): Promise<RunResult> => {
  const found = configRead(await readText(join(cwd, CONFIG_FILE)));

  if (found === undefined) return missingConfig("add");

  const { parsed, text: existing } = found;

  if (parsed.kind === "failed") return failedRun({ command: "add" }, "usage", parsed.diagnostics);

  const described: ResourceEntry = {
    // Relative to the config file, whatever directory the path was typed from.
    schema: posixPath(relative(cwd, resolve(cwd, schemaArgument))),
    ...(options.schema === undefined ? {} : { library: options.schema }),
    ...(options.select === undefined ? {} : { select: options.select }),
    ...(options.exportName === undefined ? {} : { export: options.exportName }),
    ...(options.name === undefined ? {} : { name: options.name }),
    ...(options.key === undefined ? {} : { key: options.key }),
    ...(options.plural === undefined ? {} : { plural: options.plural }),
    ...(options.operations.length === 0 ? {} : { operations: options.operations }),
  };
  const likened = await likenedTo(parsed.value, described, options, cwd, within);

  if (likened.kind === "failed") {
    return failedRun(
      { command: "add" },
      generationProblem(likened.diagnostics),
      likened.diagnostics,
    );
  }

  const like = likened.value;
  const adding = await entriesToAdd(
    parsed.value,
    like?.copied.entry ?? described,
    options,
    like,
    cwd,
    within,
  );

  if (adding.kind === "failed") {
    return failedRun({ command: "add" }, generationProblem(adding.diagnostics), adding.diagnostics);
  }

  const added = adding.value;
  const stated = added.reduce(withResource, parsed.value);
  // The entry is about to be written into the config, so it is held to what
  // the config is held to, by reading back what would be written. Without
  // this a path with a zero-width space in it was added without a word, and
  // the next `sync` refused the file `add` had just made.
  const reread = parseConfig(serializeConfig(stated), CONFIG_FILE);

  if (reread.kind === "failed") return failedRun({ command: "add" }, "usage", reread.diagnostics);

  // In a project that identifies its callers a resource has to state its
  // rules, and `add` has no flag to state them with. So the entry being added
  // is given the starter rules if it has none, written into the config where
  // they are read and changed, and the run says that it did. Only that entry:
  // another one with no rules is refused below, by name, as `sync` refuses it.
  const config = withStarterAccess(stated, (entry) =>
    added.some((one) => sameResource(entry, one)),
  );
  const given = config.resources.flatMap((entry, index) =>
    entry.access !== undefined && stated.resources[index]?.access === undefined
      ? [{ entry, index }]
      : [],
  );
  const [first] = given;
  // Once, however many were added: the rules are the same for each, and one
  // line apiece would bury what the run says of the schemas themselves.
  const started: readonly Diagnostic[] =
    first === undefined
      ? []
      : [
          {
            severity: "info",
            code: "project/access-started",
            message: `This project identifies its callers, and ${
              given.length === 1
                ? `"${first.entry.schema}" came with no access rules, so it was given the starter ones`
                : `the ${given.length} resources added came with no access rules, so each was given the starter ones`
            }: ${JSON.stringify(STARTER_ACCESS)}. Change them in ${CONFIG_FILE}, then run sync.`,
            path: given.length === 1 ? ["resources", String(first.index), "access"] : ["resources"],
          },
        ];
  const places = config.resources.flatMap((entry, index) =>
    added.some((one) => sameResource(entry, one)) ? [["resources", String(index)]] : [],
  );
  // The new entry's schema is one of the config's paths by now, so a run that
  // is confined holds it to the same rule as the ones that were there before.
  const project = await generateProject(config, cwd, cwd, within);

  if (project.kind === "failed") {
    return failedRun({ command: "add" }, generationProblem(project.diagnostics), [
      ...project.diagnostics,
      ...(like === undefined
        ? []
        : places
            .flatMap((at) =>
              copiedRefused(like.from, like.copied, project.diagnostics, at, options.without ?? []),
            )
            .slice(0, 1)),
      ...byHandSaid(parsed.value, config, project.diagnostics, like !== undefined),
      // Each schema was fine by itself, so unless something was wrong before
      // this run, it is two of them together. The message above then asks for
      // a key of a config entry that was never written.
      ...(options.all === true && added.length > 0
        ? [
            {
              severity: "info" as const,
              code: "project/schema-passed-over" as const,
              message:
                "Nothing was added. Where it is two of the document's schemas that cannot stand side by side, leave one out with --except, then add it by itself with a --name or --plural of its own.",
            },
          ]
        : []),
    ]);
  }

  const content = serializeConfig(config);
  const run = deliveredRun(
    { command: "add", name: basename(cwd), stack: label(config, project.value.resources.length) },
    await deliver({
      files: project.value.files,
      folder: cwd,
      cwd,
      force: options.force,
      dryRun: options.dryRun,
      alongside: content === existing ? [] : [{ path: CONFIG_FILE, content }],
      ...(within === undefined ? {} : { within }),
      project: {
        ...recordOf(config, cwd, project.value),
        prune: pruneScope(config, cwd),
      },
    }),
    [
      ...adding.diagnostics,
      ...(like === undefined || added.length === 0
        ? []
        : [
            copiedSaid(
              like.from,
              like.copied,
              places.length === 1 ? (places[0] ?? ["resources"]) : ["resources"],
            ),
          ]),
      ...keptSaid(parsed.value, added, CONFIG_FILE),
      ...started,
      ...project.diagnostics,
    ],
  );

  if (!run.ok) return run;

  return withCopyIn(
    { ...run, files: [configFile(content, existing, options.dryRun), ...run.files] },
    project.value,
  );
};

/**
 * `formation add <schema>`: put a resource in the config, then sync.
 *
 * The project is generated from the *new* config before anything is saved, so
 * a schema that cannot be read leaves the config as it was. The config is the
 * project's own file, edited by hand all the time, so it is never held to the
 * "nobody touched this" rule generated files are held to. But it must not be
 * saved without them, nor they without it: a config naming a resource whose
 * files were refused is a project that does not compile, and files the config
 * does not name are ones the next `sync` removes. So it is handed to the
 * delivery and reaches the disk with the files, or not at all.
 *
 * The lock is held from before the config is read. Two `add`s at once each
 * read the same config, and the second to save it wrote the first one's
 * resource out of the project.
 *
 * `within` confines the run to a directory, as it does for `executeSync`.
 */
export const executeAdd = (
  schemaArgument: string,
  options: AddOptions,
  cwd: string = process.cwd(),
  within?: string,
): Promise<RunResult> =>
  exclusively({ root: cwd, command: "add", dryRun: options.dryRun }, () =>
    addResource(schemaArgument, options, cwd, within),
  );

export type CreateOptions = ProjectRunOptions &
  Readonly<{
    template: string;
    /**
     * The package name, held to npm's rules for a new package's name (see
     * `refusedName`). Default: the directory's name, made into one.
     */
    name?: string;
    /**
     * The package a Java project's classes are under, for a template in Java.
     * Default: the project's name, made into one.
     */
    basePackage?: string;
    /** The version range of @formationjs/cli the project depends on. */
    cli: string;
    /** This version of formation, exactly, for the project's record of what made it. */
    version?: string;
    /** What answers HTTP, where the template leaves that open. Default: the template's first. */
    api?: string;
    /** How callers are identified, where the template leaves that open. Default: the template's first. */
    auth?: string;
    /**
     * What draws the app ("ui" under "web"), where the template leaves that
     * open. Default: the template's first, which is MUI in ours.
     */
    ui?: string;
    /**
     * What runs the app in a browser, where the template has the files for
     * it, or `none`. Default: the template's first, which is none in ours.
     */
    tests?: string;
    /**
     * What the app's pages read and write through ("data" under "web"), for a
     * template with a web app: a data library of the registry's, or `none`.
     * Not a template's option: see `create-keys.ts`.
     */
    data?: string;
    /**
     * A second surface beside the routes ("graphql" under "server"): a graph
     * of the registry's, beside an API it is built for, or `none`.
     */
    graphql?: string;
    /**
     * A surface for an agent beside the routes ("mcp" under "server"): one of
     * the registry's, beside an API it is built for, or `none`.
     */
    mcp?: string;
    /**
     * The schemas the project begins with, in place of the template's example: paths
     * from the working directory, in the order the config is to list them. Left out,
     * the example. See `own-schemas.ts`.
     */
    resources?: readonly string[];
  }>;

/** `Hono` for `hono`; an id the registry does not know is shown as it was typed. */
const apiLabel = (id: string | undefined): string => {
  const known = apiFrameworkIds.find((candidate) => candidate === id);

  return known === undefined ? (id ?? "") : apiFrameworks[known].label;
};

/**
 * The kit a template's files are written for, as a project's record holds it:
 * nothing where it is the first the template offers, so that a record that says
 * nothing, as every one made before there was a choice, is read as that one.
 */
export const kitOnRecord = (
  template: Template,
  { ui }: TemplateChoices,
): Readonly<{ ui?: string }> => (ui === undefined || ui === template.options.ui?.[0] ? {} : { ui });

/** `MUI` for `mui` and for `mui@7`, and nothing for a project that draws nothing. */
export const uiLabel = (value: string | undefined): string => {
  const id = value === undefined ? undefined : uiSelection(value).id;
  const known = uiLibraryIds.find((candidate) => candidate === id);

  return known === undefined ? (id ?? "") : uiLibraries[known].label;
};

/**
 * A directory name as a package name: lower case, and nothing npm would refuse.
 *
 * Folding the case and dropping the odd characters covers most of npm's rules
 * and not all of them: a directory called `node_modules` or `http` came
 * through as it was, and so does one whose name is longer than a package's may
 * be. So what is left is asked the question a `--name` is asked, and a name
 * that still breaks a rule is not used. Nobody typed it, so there is nobody to
 * tell: the project is called what one with no usable name at all is called.
 */
const packageName = (directory: string): string => {
  const name = basename(directory)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "");

  return packageNameProblem(name) === undefined ? name : "app";
};

/**
 * A `--name` that breaks one of npm's rules for a new package's name, as the
 * command's problem.
 *
 * The name goes into `package.json` and into the entry point, as the title the
 * API describes itself under. It was written into both as it was typed. One
 * with a quote in it broke the manifest (a `SyntaxError` out of the merge,
 * reported as a bug in formation), and one that only broke a rule gave a new
 * package a name `npm init` itself would have refused to write.
 */
const refusedName = (name: string | undefined): readonly Diagnostic[] => {
  const problem = name === undefined ? undefined : packageNameProblem(name);

  return problem === undefined
    ? []
    : [
        {
          severity: "error",
          code: "project/name-invalid",
          message: `--name ${JSON.stringify(name)} cannot be the project's package name: ${problem}. That is one of npm's rules for the name of a new package, and the name is written into package.json as it is given. Leave --name out to have the name taken from the directory's.`,
        },
      ];
};

/** The language a project is written in, which is its API framework's. */
export const languageOf = (config: ProjectConfig): ServerLanguage => {
  const id = apiFrameworkIds.find((candidate) => candidate === config.server.api);

  return id === undefined ? "typescript" : apiFrameworks[id].language;
};

/**
 * What stops a name from being a crate's, in Cargo's own terms, or nothing.
 * A Rust project's name is written into `Cargo.toml`, into the paths its own
 * code names the crate by, and into its image as the program's name.
 */
export const crateNameProblem = (name: string): string | undefined =>
  /^[a-z][a-z0-9_-]*$/.test(name)
    ? isRustWord(name)
      ? "that is a word Rust keeps for itself, and its code has to name the crate"
      : undefined
    : "a crate's name starts with a lower-case letter and holds only lower-case letters, digits, hyphens and underscores";

const refusedCrateName = (name: string | undefined): readonly Diagnostic[] => {
  const problem = name === undefined ? undefined : crateNameProblem(name);

  return problem === undefined
    ? []
    : [
        {
          severity: "error",
          code: "project/name-invalid",
          message: `--name ${JSON.stringify(name)} cannot be this project's name: ${problem}. A Rust project's name is its crate's, and is written into Cargo.toml as it is given. Leave --name out to have the name taken from the directory's.`,
        },
      ];
};

/**
 * A `--cli` that is not plain text: the version of this program a new
 * project is to depend on, written into its `package.json` as it is given.
 *
 * A range, a tag, a path or a URL, and every one of those is printable
 * ASCII. Held to that and to nothing narrower, since which of them npm will
 * take is npm's to say. What this stops is the one thing npm would not
 * notice: a character nobody can see, in the first file of a project anybody
 * reads, naming what the project installs. The JSON would be sound either
 * way (see `written` in `@formationjs/project`); it is the reading that
 * would not be.
 */
export const refusedCliRange = (cli: string): readonly Diagnostic[] =>
  /^[\x20-\x7e]+$/.test(cli)
    ? []
    : [
        {
          severity: "error",
          code: "project/cli-range-invalid",
          message: `--cli "${legible(cli)}" cannot be written into the project: it is empty, or holds a character that is not plain printable ASCII. It becomes the version of formation the project depends on, in its package.json, exactly as it is given, and a version range, a tag, a path and a URL are all plain text. Nothing was written. Type it by hand, or leave --cli out to depend on this version.`,
        },
      ];

/**
 * What `--force` did, or under a dry run would do, to files that were in the
 * directory already and that formation never wrote.
 *
 * Everywhere else `--force` answers a refusal that lists the files in the
 * way. Here it answers "this directory has files in it", which names none, so
 * a README or a package.json of the same name was replaced whole with nothing
 * saying so, and a dry run could not tell a file it would create from one it
 * would replace.
 */
const replacedWarning = (
  directory: string,
  displaced: readonly string[],
  dryRun: boolean,
): readonly Diagnostic[] => {
  const one = displaced.length === 1;

  return displaced.length === 0
    ? []
    : [
        {
          severity: "warning",
          code: "run/replaced",
          message: `--force ${dryRun ? "would replace" : "replaced"} ${one ? "a file" : "files"} that ${one ? "was" : "were"} already in "${directory}" and that formation had not written: ${displaced.join(", ")}.${dryRun ? "" : ` What ${one ? "it" : "they"} held before is gone unless version control has it.`}`,
        },
      ];
};

/**
 * Whether what `--template` was given is a directory and not the id of one of
 * formation's own templates.
 *
 * It is told by how it is written, never by what happens to be on the disk: a
 * path starts with a dot or is absolute (`./my-template`, `../shared/api`,
 * `/srv/templates/api`). A bare word is always an id, so a mistyped id is
 * reported as an unknown template and cannot turn into whatever directory of
 * that name the command was run beside.
 */
export const isTemplatePath = (value: string): boolean =>
  value.startsWith(".") || isAbsolute(value);

/** The template `--template` names: one of formation's own by id, any other by its directory. */
export const templateFor = async (named: string, cwd: string): Promise<Outcome<TemplateSource>> => {
  const id = templateIds.find((candidate) => candidate === named);

  if (id !== undefined) {
    return templates[id].status === "available"
      ? ok(builtIn(id))
      : failed([
          {
            severity: "error",
            code: "stack/incompatible",
            message: `template "${named}" is on the roadmap but not implemented yet.`,
          },
        ]);
  }

  return isTemplatePath(named)
    ? loadTemplate(resolve(cwd, named), named)
    : failed([
        {
          severity: "error",
          code: "stack/unknown-option",
          message: `Unknown template "${named}". Known: ${templateIds.join(", ")}. A template of your own is given as its directory, written as a path: --template ./my-template.`,
        },
      ]);
};

/**
 * What a sentence calls a template, after "the": one of formation's own by its
 * id, and one of somebody's own by the name its manifest gives it, with the
 * directory it was read from behind that. A path by itself said where it is
 * and not which it is, and the label is required for this.
 */
export const calledAs = (source: TemplateSource): string => {
  const { label: given } = source.template;

  return isTemplatePath(source.name)
    ? `${/\btemplate$/i.test(given) ? given : `${given} template`} (${source.name})`
    : `${source.name} template`;
};

/**
 * What is said of a project's files that did not parse, each by whoever wrote
 * it. `own` is the paths that came from the template. One of those is named as
 * the file its author has, in its layer, and is the template's to mend. It
 * was once called generated, and a bug in formation, to somebody whose
 * `tsconfig.json` had a comma missing.
 */
export const unparsedIn = (
  source: TemplateSource,
  choices: TemplateChoices,
  own: ReadonlySet<string>,
  unparsed: readonly Unparsed[],
): Promise<readonly Diagnostic[]> =>
  Promise.all(
    unparsed.map(async (entry): Promise<Diagnostic> => {
      const held = own.has(entry.path) ? await layerFileOf(source, choices, entry.path) : undefined;

      return held === undefined
        ? generatedUnparsed(entry)
        : {
            severity: "error",
            code: "project/template-invalid",
            message: `"${held.name}" of the ${calledAs(source)} does not parse. Every file is formatted as a project is created, and one that does not parse cannot be. The parser said: ${entry.message}`,
            source: held.source,
          };
    }),
  );

/** A file formation writes itself, and what it writes it from. */
type Claim = Readonly<{ path: string; from: string }>;

/**
 * The template's files that formation writes itself in every project: the
 * config, its own records, and whatever the template's schemas generate. A
 * template that ships one of those has two authors for one file, and whichever
 * was written second would win without a word.
 *
 * However it is spelt: `src/App.ts` is the app module on a disk that ignores
 * case. A create stopped there halfway through writing the project, and a
 * check had called the template sound.
 *
 * An upgrade asks it of the first two, with nothing generated. It ends in a
 * sync, which goes by both: the config says where formation writes and what it
 * reads, and the record what is its own to replace. A template that brought a
 * config of its own had the sync write above the project, and run a module the
 * template held. What the project's schemas generate is not asked there. They
 * are not the template's, so its author cannot know, and the sync writes it.
 */
export const claimedTwice = (
  source: TemplateSource,
  skeleton: readonly GeneratedFile[],
  generated: readonly GeneratedFile[],
): readonly Diagnostic[] => {
  const written = new Map(
    [
      ...generated.map(
        // A config may say "./src/app.ts", and no file of a template is spelt so.
        ({ path }): Claim => ({
          path: posix.normalize(posixPath(path)),
          from: "from the template's schemas",
        }),
      ),
      { path: CONFIG_FILE, from: "from the template's manifest" },
    ].map((claim) => [compared(claim.path), claim]),
  );
  const claimOn = (path: string): Claim | undefined => {
    const [top = "", ...rest] = path.split("/");

    return compared(top) === RECORDS
      ? { path: [RECORDS, ...rest].join("/"), from: "its own record of what it generated" }
      : written.get(compared(path));
  };

  return skeleton.flatMap(({ path }) => {
    const claim = claimOn(path);

    return claim === undefined
      ? []
      : [
          {
            severity: "error" as const,
            code: "project/template-invalid" as const,
            message: `The ${calledAs(source)} holds "${path}", which formation writes itself in a project created from it (${claim.from}${claim.path === path ? "" : `, as "${claim.path}": one file to a disk that ignores case`}). Take the file out of the template.`,
            source: source.root,
          },
        ];
  });
};

/**
 * What `npm run` can be told to do in the project the template's files make:
 * at its root, or in the package a folder of it is.
 */
const scriptsOf = (
  skeleton: readonly GeneratedFile[],
  folder?: string,
): readonly string[] | undefined => {
  const manifest = skeleton.find(
    (file) => file.path === (folder === undefined ? "package.json" : `${folder}/package.json`),
  );

  if (manifest === undefined) return undefined;

  try {
    const scripts = (JSON.parse(manifest.content) as Readonly<{ scripts?: unknown }>).scripts;

    return typeof scripts === "object" && scripts !== null ? Object.keys(scripts) : [];
  } catch {
    return [];
  }
};

/**
 * The folder of the package that what is written for a browser goes into,
 * where that is a package of its own and not the project's root: a crate
 * keeps the root, so its app is beside it. Found from the template's files
 * and the config, and not from a name: it is the folder with a manifest that
 * the config's `web.out` is under. None where nothing is written for a
 * browser, or where no folder above it is a package.
 */
const appFolderOf = (
  skeleton: readonly GeneratedFile[],
  config: ProjectConfig,
): string | undefined => {
  const out = config.web?.out;

  return out === undefined
    ? undefined
    : skeleton
        .flatMap((file) => {
          const folder = /^(.+)\/package\.json$/.exec(file.path)?.[1];

          return folder === undefined ? [] : [folder];
        })
        .find((folder) => beneath(folder, out));
};

/** What a template's files are rendered with, for a project of this name and this config. */
export const variablesFor = (
  config: ProjectConfig,
  name: string,
  cli: string,
): TemplateVariables => ({
  name,
  cli,
  api: apiLabel(config.server.api),
  ui: uiLabel(config.web?.ui),
  crate: name.replace(/-/g, "_"),
  slug: slugOf(name),
  // From the config and not from the name: it is what was asked for at the
  // create, and an upgrade has the config and nothing else that says it.
  package: languageOf(config) === "java" ? (packageOf(config) ?? "") : "",
});

/** A project as it would be written, in its two halves: whose file each is stays known. */
export type Draft = Readonly<{
  /** The template's own files for the choices made, rendered. */
  skeleton: readonly GeneratedFile[];
  /** What the generators made of the template's starter schemas. */
  project: GeneratedProject;
  /** What the generators said that did not stop them. */
  diagnostics: readonly Diagnostic[];
  /** What the template's files say of the resource it begins with, where that is not the template's. */
  starter?: Starter;
}>;

/**
 * What is added where a document holds several schemas. The reader says to pick one
 * with `--select`, which `add` has and `create` has not: it takes files, and one flag
 * could not say which of several documents it picked from.
 */
const severalIn = (diagnostics: readonly Diagnostic[]): readonly Diagnostic[] =>
  diagnostics.some(({ message }) => message.includes("--select"))
    ? [
        {
          severity: "error",
          code: "project/resources-unusable",
          message:
            "create has no --select: --resources takes documents that hold one schema each. Put the schemas in files of their own, or begin with one that has its own file and add the rest from the document with formation add, which has --select and --all.",
        },
      ]
    : [];

/**
 * What a refusal's advice asks to be set on one resource: by a flag of `add`, or by a key
 * of its entry. With the word before the key, since a schema's own field may be called
 * `name`, and a refusal about that field asks for nothing of the kind.
 */
const SET_ON_ONE = /--(?:name|plural|key)\b|\b(?:another|different|shorter) "(?:name|plural|key)"/;

/**
 * What is added where a refusal says to give one resource another name, plural or key.
 * The generators say it to whoever runs `add`, which has a flag for each, or keeps a
 * config, which has a key for each. `create` has neither: its `--name` is the package's,
 * and the config it would have written is not there. So whoever did as they were told
 * was told the same again.
 *
 * Asked of the advice and not of the diagnostic's code, as `severalIn` is: the codes
 * are of what is wrong, and one of them is on refusals of both kinds.
 */
const saidToCreate = (
  diagnostics: readonly Diagnostic[],
  own: readonly OwnSchema[],
): readonly Diagnostic[] => {
  const asking = diagnostics.filter(
    ({ severity, message }) => severity === "error" && SET_ON_ONE.test(message),
  );
  // The files it is about, where the refusal says which entry it is at.
  const about = own.filter(({ from }, at) =>
    asking.some(
      ({ path, source }) =>
        source === from || (path?.[0] === "resources" && path[1] === String(at)),
    ),
  );
  // With one schema it can be no other. With several and none of them named, the reader
  // is told what to run and not on which.
  const [named] = about.length === 1 ? about : own.length === 1 ? own : [];
  const file = named === undefined ? "<schema>" : `schemas/${legible(basename(named.path))}`;

  return asking.length === 0
    ? []
    : [
        {
          severity: "error",
          code: "project/resources-unusable",
          message: `create sets no name, plural or key for one resource: its --name is the package's, and no formation.config.json was written. ${
            about.length === 0
              ? ""
              : `This is about ${about.map(({ path }) => `"${legible(basename(path))}"`).join(" and ")}. `
          }A resource is named by its schema's "title", or after its file where there is none, its plural is made from that name, and its key is the property "id": change the schema. Or create the project without that schema, then put it in the project and add it with the flag for what has to differ: formation add ${file} --name <Name>, --plural <Plural> or --key <field>.`,
        },
      ];
};

/**
 * The resource a template's files are to speak of in a project that begins with its
 * own schemas. Read as the generators read them, beside each other.
 */
const starterFor = async (
  config: ProjectConfig,
  root: string,
  own: readonly OwnSchema[],
): Promise<Starter | undefined> => {
  const settled = await settleProject(config, root, root, undefined);

  return settled.kind === "failed"
    ? undefined
    : starterOf(own, await settled.value.readAs(config.resources));
};

/**
 * A template read for one set of choices and generated from: everything of a
 * new project but the writing of it.
 *
 * `create` and `check-template` both go through here, so that a template the
 * check passes is one `create` takes, by construction and not by two pieces
 * of code agreeing.
 *
 * `ours` is whether the template is one formation ships. It decides only how
 * a failure to generate is worded: for a template of somebody's own, as a
 * fault of the template, with what the generator said after it.
 *
 * `own` is the schemas the project begins with in place of the template's, where it
 * was given some. The config lists them where the project will have them, and here
 * they are read from where they were given, since the project is not there yet. What
 * is generated from a document says nothing of where it was read from.
 */
export const draftProject = async (
  source: TemplateSource,
  config: ProjectConfig,
  choices: TemplateChoices,
  variables: TemplateVariables,
  root: string,
  ours: boolean,
  own?: readonly OwnSchema[],
): Promise<Outcome<Draft>> => {
  const reading =
    own === undefined
      ? config
      : {
          ...config,
          resources: config.resources.map((entry) => ({
            ...entry,
            schema: own.find(({ path }) => path === entry.schema)?.from ?? entry.schema,
          })),
        };
  // Known before the template is read, since its files are asked what they say of
  // their example as they are read, and not once the project's name is in them
  // (`speakingOf`). Nothing where the schemas read as no resource: generating
  // from them says why, below.
  const starter = own === undefined ? undefined : await starterFor(reading, root, own);
  const read = await readTemplate(
    source.root,
    variables,
    choices,
    source.below,
    starter === undefined ? undefined : speakingOf(starter),
  );

  if (read.kind === "failed") return read;

  // With the packages the config's keys need listed, before anything reads
  // the manifest: what is created, what is checked and what a later upgrade
  // expects are then one text.
  const packaged = withPackages(read.value, config);
  const project = await generateProject(reading, root, templateDirectory(source.root));

  // The schemas are whoever ran this's, and so is what is wrong with one.
  if (project.kind === "failed" && own !== undefined) {
    return failed([
      ...project.diagnostics,
      ...severalIn(project.diagnostics),
      ...saidToCreate(project.diagnostics, own),
    ]);
  }

  if (project.kind === "failed") {
    // A template's own schemas failing to generate is a broken template.
    return failed(
      ours
        ? project.diagnostics
        : [
            {
              severity: "error",
              code: "project/template-invalid",
              message: `Nothing can be generated from the ${calledAs(source)} as it stands. What follows is said of the config in its manifest and the schemas in its base.`,
              source: source.root,
            },
            ...project.diagnostics,
          ],
    );
  }

  const skeleton =
    own === undefined
      ? packaged.files
      : withoutExample(packaged.files, source.template.config.resources);
  const twice = claimedTwice(source, skeleton, project.value.files);

  return twice.length > 0
    ? failed(twice)
    : ok({
        skeleton,
        project: project.value,
        ...(starter === undefined ? {} : { starter }),
        // What the generators say of a package that is not listed, they say
        // of the manifest on disk, and a project that is being created has
        // none of its own there yet: with --force it is the one this create
        // replaces, and a warning about it was a warning about a file that
        // was gone a moment later. The template's manifest is what counts,
        // and `withPackages` has said what there is to say of it.
        diagnostics: [
          ...project.diagnostics.filter((diagnostic) => !PACKAGE_CODES.includes(diagnostic.code)),
          ...packaged.diagnostics,
        ],
      });
};

/**
 * A directory as a step to paste names it. Bare where every shell reads it as it is, and
 * between double quotes where one would not: a space ends a word in all of them, and a
 * backslash outside quotes is taken out by a POSIX shell. Double quotes are the ones that
 * `cmd` reads too. What is still read inside them (`$`, a backtick, `!`, a double quote)
 * goes between single quotes, which a POSIX shell and PowerShell read.
 */
const quotedForShells = (directory: string): string =>
  /^[\p{L}\p{N}._/][\p{L}\p{N}._/:-]*$/u.test(directory)
    ? directory
    : /[$`!"]/.test(directory)
      ? `'${directory.replaceAll("'", `'\\''`)}'`
      : `"${directory}"`;

/**
 * Where a word that a template does not offer is what another of ours is written for: axum and
 * spring are each a language, and so a template and not a choice of one. Nothing where none is.
 */
const writtenFor = (option: TemplateOption, value: string): string => {
  const id = templateIds.find(
    (each) =>
      templates[each].status === "available" &&
      templates[each].options[option] === undefined &&
      isHeld(templates[each], option, value),
  );

  return option !== "api" || id === undefined ? "" : ` For ${apiLabel(value)}, create from ${id}.`;
};

/**
 * `formation create <directory>`: a new project, from a template.
 *
 * The template supplies what is decided once (layout, toolchain, the entry
 * point), with the layer for each option chosen laid over its base; the
 * generators supply everything that follows from its starter schemas. Both arrive in one delivery, so a project is created whole or not
 * at all, and `--dry-run` shows every file it would hold.
 *
 * The template is one of formation's own, named by id, or a directory of
 * anybody's (see `isTemplatePath`). Either way nothing in it is run: its
 * files are read and written, and its schemas are documents.
 */
export const executeCreate = async (
  directory: string,
  options: CreateOptions,
  cwd: string = process.cwd(),
  // A directory the run is confined to: see `executeSync`. A directory that
  // is created into can already be there, with a link in it.
  within?: string,
): Promise<RunResult> => {
  const found = await templateFor(options.template, cwd);

  if (found.kind === "failed") {
    return failedRun({ command: "create" }, "usage", found.diagnostics);
  }

  const source = found.value;
  const template = source.template;
  // Whose mistake a template that cannot be generated from is: ours for one
  // of ours, and for any other its author's, who is told what to fix.
  const ours = !isTemplatePath(options.template);
  const untested = [
    ...uiRefusals(calledAs(source), template, options.ui),
    ...testsRefusals(calledAs(source), template, options.tests, options.auth, ours),
  ];

  // Asked first, so that a template with no such option is answered with the
  // ones that have it, and not with only that this one leaves it shut.
  if (untested.length > 0) return failedRun({ command: "create" }, "usage", untested);

  const chosen = chooseOptions(template, {
    // One that names what a template is written for, where it leaves that option shut, is
    // let through as what leaving it out means, as a kit is below.
    ...(options.api === undefined || isHeld(template, "api", options.api)
      ? {}
      : { api: options.api }),
    ...(options.auth === undefined || isHeld(template, "auth", options.auth)
      ? {}
      : { auth: options.auth }),
    // One that names the kit a template is drawn with, where it leaves none
    // open, has been let through as what leaving it out means.
    ...(options.ui === undefined || template.options.ui === undefined ? {} : { ui: options.ui }),
    // `none` is what leaving it out means, of a template with no such option too.
    ...(options.tests === undefined || template.options.tests === undefined
      ? {}
      : { tests: options.tests }),
  });

  // Before the lock, which makes the directory: a command refused for how it
  // was typed should not leave one behind.
  if (chosen.kind === "not-offered") {
    return failedRun({ command: "create" }, "usage", [
      {
        severity: "error",
        code: "stack/unknown-option",
        message:
          chosen.offered.length === 0
            ? shutOption(calledAs(source), template, chosen.option)
            : `The ${calledAs(source)} does not offer --${chosen.option} "${chosen.value}". It offers: ${chosen.offered.join(", ")}.${writtenFor(chosen.option, chosen.value)}`,
      },
    ]);
  }

  // Before the lock too, for the same reason. Not of a project in Rust,
  // whose name is its crate's and is asked about as one below: `events` is
  // a module of Node's and a crate like any other, and a service in Rust was
  // refused it for a package.json it does not have. Where such a project
  // has one all the same (its browser's half), that is found out from the
  // files it is made of, further down.
  // A Java project's name is its jar's and Gradle's, and is held to what those take.
  const language = languageOf(configFor(template, chosen.choices));
  const misnamed = [
    ...(language === "rust"
      ? []
      : language === "java"
        ? refusedJavaName(options.name)
        : refusedName(options.name)),
    // It goes into the paths of every class and into their text, so nothing
    // else is looked at while it is wrong.
    ...(options.basePackage === undefined
      ? []
      : language === "java"
        ? refusedPackage(options.basePackage)
        : [
            {
              severity: "error" as const,
              code: "stack/incompatible" as const,
              message: `--java-package is the Java package a project's classes are under, and the ${calledAs(source)} is not written in Java. Leave --java-package out, or create from ${JAVA_TEMPLATE}.`,
            },
          ]),
  ];

  if (misnamed.length > 0) return failedRun({ command: "create" }, "usage", misnamed);

  // And the three keys that are not a template's to offer, held to the registry
  // and to what the template is, before the lock for the same reason.
  const asked = configAsked(calledAs(source), configFor(template, chosen.choices), {
    ...(options.data === undefined ? {} : { data: options.data }),
    ...(options.graphql === undefined ? {} : { graphql: options.graphql }),
    ...(options.mcp === undefined ? {} : { mcp: options.mcp }),
  });

  if (asked.kind === "failed") {
    return failedRun({ command: "create" }, "usage", asked.diagnostics);
  }

  // The schemas the project begins with, where it was given some. Refused of a
  // template of somebody's own, whose files nobody here has read: one that imports
  // what is generated from its own example would be a project that does not build,
  // and its README would go on speaking of a resource that is not there.
  const given =
    options.resources === undefined
      ? undefined
      : ours
        ? await ownSchemas(options.resources, cwd)
        : failed<never>([
            {
              severity: "error",
              code: "project/resources-unusable",
              message: `The ${calledAs(source)} begins with resources of its own, and its files may be written for them, so --resources is refused: it is for formation's own templates (${templateIds.join(", ")}). Put the schemas in the template and list them in the "config" of its formation.template.json, or create the project and add them with formation add.`,
            },
          ]);

  if (given?.kind === "failed") {
    return failedRun({ command: "create" }, "usage", given.diagnostics);
  }

  const own = given?.value;
  // What a resource was called where its schema does not say. Beside a refusal too,
  // which may be about that very name.
  const called = given?.diagnostics ?? [];
  const root = resolve(cwd, directory);

  return exclusively({ root, command: "create", dryRun: options.dryRun }, async () => {
    const listed = await attempt(() => readdir(root));

    // Only "not there yet" reads as empty. A target that is a file, or that
    // may not be listed, used to read as empty too, and a dry run then
    // reported a whole project it could never have written.
    if (listed.kind === "threw" && codeOf(listed.cause) !== "ENOENT") {
      return failedRun({ command: "create" }, "io", [
        {
          severity: "error",
          code: "run/io",
          message: `The file system refused "${directory}", where the project was to go. Nothing was written. It said: ${messageOf(listed.cause)}`,
        },
      ]);
    }

    const present = (listed.kind === "returned" ? listed.value : []).filter(
      // This run's own lock is in there by now, and is not somebody's files.
      (entry) => entry !== dirname(LOCK_FILE),
    );

    if (present.length > 0 && !options.force) {
      return failedRun({ command: "create" }, "usage", [
        {
          severity: "error",
          code: "project/directory-in-use",
          message: `"${directory}" already has files in it. Choose an empty directory, or pass --force to write into this one, replacing files of the same name.`,
        },
      ]);
    }

    // A name taken from the directory is used only where it can be the
    // name: nobody typed it, so there is nobody to tell that it cannot.
    const named = options.name ?? packageName(root);
    const usable =
      language === "rust"
        ? crateNameProblem(named) === undefined
        : language === "java"
          ? javaNameProblem(named) === undefined
          : true;
    const name = options.name === undefined && !usable ? "app" : named;
    // Where the project's own files go, which for Java is the one thing a
    // template's config cannot say ahead of time.
    const placed =
      language === "java"
        ? underPackage(asked.value, options.basePackage ?? packageFor(name))
        : asked.value;
    const config =
      own === undefined
        ? placed
        : withStarterAccess({
            ...placed,
            resources: own.map(({ path, name: from }) => ({
              schema: path,
              // Of a document that says no name of its own (`namingOf`).
              ...(from === undefined ? {} : { name: from }),
            })),
          });
    const rust = language === "rust";
    const uncrated = rust ? refusedCrateName(options.name) : [];

    if (uncrated.length > 0) return failedRun({ command: "create" }, "usage", uncrated);

    const unranged = refusedCliRange(options.cli);

    if (unranged.length > 0) return failedRun({ command: "create" }, "usage", unranged);

    const drafted = await draftProject(
      source,
      config,
      chosen.choices,
      variablesFor(config, name, options.cli),
      root,
      ours,
      own,
    );

    if (drafted.kind === "failed") {
      // Whose mistake a template that cannot be read or generated from is:
      // ours for one of ours, and for any other its author's. With schemas
      // of their own it is said of those.
      return failedRun(
        { command: "create", name },
        own !== undefined ? generationProblem(drafted.diagnostics) : ours ? "bug" : "usage",
        [...called, ...drafted.diagnostics],
      );
    }

    const { skeleton } = drafted.value;
    // A project in Rust with a package of its own in it, which the name is
    // written into as it is into the crate.
    const unpackaged =
      rust && skeleton.some((file) => basename(file.path) === "package.json")
        ? refusedName(options.name)
        : [];

    if (unpackaged.length > 0) return failedRun({ command: "create" }, "usage", unpackaged);

    const project = { value: drafted.value.project, diagnostics: drafted.value.diagnostics };
    const scripts = scriptsOf(skeleton);
    const app = appFolderOf(skeleton, config);
    const range = cliNamedAmong(skeleton)?.range;
    const delivery = await deliver({
      files: [
        ...skeleton,
        ...(own ?? []).map(({ path, content }) => ({ path, content })),
        { path: CONFIG_FILE, content: serializeConfig(config) },
        ...project.value.files,
      ],
      folder: root,
      cwd: root,
      force: options.force,
      dryRun: options.dryRun,
      ...(within === undefined ? {} : { within }),
      // And which template it was, so that `upgrade` need not be told, or
      // for one of somebody's own, can tell it from another.
      template: {
        ...(ours ? { id: options.template } : { label: template.label }),
        ...(options.version === undefined ? {} : { version: options.version }),
        ...(range === undefined ? {} : { cli: range }),
        // Which of the three keys the skeleton's files were written with, so
        // that an upgrade lists the same packages and not the ones of a key
        // somebody sets later. Empty says none, and is still written: it
        // is how a record of this version is told from an older one.
        keys: keysOf(config),
        // No key of the config says this one (`isConfigured`), so the record is
        // the one place an upgrade can learn that the project has these files.
        ...(chosen.choices.tests === undefined || chosen.choices.tests === NO_KEY
          ? {}
          : { tests: chosen.choices.tests }),
        // The config says this one, and it may say another tomorrow.
        ...kitOnRecord(template, chosen.choices),
        ...(drafted.value.starter === undefined ? {} : { starter: drafted.value.starter }),
        name,
        files: skeleton.map((file) => file.path),
      },
      // Recorded, so that the project's first `sync` already knows which files
      // came from the config, which directories it named for them, and
      // which file each `app` was. Nothing is removed by a create.
      project: recordOf(config, root, project.value),
    });

    if (delivery.kind === "unformattable") {
      const theirs = new Set(skeleton.map((file) => file.path));

      return failedRun(
        { command: "create", name },
        // A file of formation's own that does not parse is formation's fault,
        // whatever else is wrong beside it.
        ours || delivery.unparsed.some(({ path }) => !theirs.has(path)) ? "bug" : "usage",
        [
          ...project.diagnostics,
          ...(await unparsedIn(source, chosen.choices, theirs, delivery.unparsed)),
        ],
      );
    }

    const run = deliveredRun(
      {
        command: "create",
        name,
        stack: `${template.label} template, ${label(config, project.value.resources.length)}`,
      },
      delivery,
      [
        ...called,
        ...project.diagnostics,
        ...replacedWarning(
          directory,
          delivery.kind === "delivered" ? delivery.displaced : [],
          options.dryRun,
        ),
      ],
    );

    // After a dry run there is no project to do any of it in, and the first
    // line of it, `cd`, already fails. After a refused one there is none either.
    if (options.dryRun || !run.ok) return run;

    return {
      ...run,
      // Only what the project can do: a template of somebody's own need not
      // have the script ours have, or be a package at all.
      next:
        language === "java"
          ? [
              `cd ${quotedForShells(directory)}`,
              // What there is to run them with, in a template of anybody's.
              ...(skeleton.some(({ path }) => path === "gradlew")
                ? [
                    "./gradlew check",
                    startedWith("./gradlew bootRun", config.server.auth, skeleton, (path) =>
                      path.startsWith(config.server.out),
                    ),
                  ]
                : []),
            ]
          : rust
            ? [
                `cd ${quotedForShells(directory)}`,
                "cargo test",
                // A crate with an app in a package beside it is run from there,
                // where the one script starts both: the tests first all the
                // same, since they build the service the app's own tests ask.
                ...(app === undefined
                  ? [
                      startedWith(
                        "cargo run",
                        config.server.auth,
                        skeleton,
                        (path) => path === "src/auth.rs",
                      ),
                    ]
                  : [
                      `cd ${app}`,
                      "npm install",
                      ...copyInSteps(project.value, skeleton),
                      ...(scriptsOf(skeleton, app)?.includes("dev") === true
                        ? ["npm run dev"]
                        : []),
                    ]),
              ]
            : [
                `cd ${quotedForShells(directory)}`,
                ...(scripts === undefined ? [] : ["npm install"]),
                // Before the app is run: it imports them.
                ...copyInSteps(project.value, skeleton),
                ...(scripts?.includes("dev") === true ? ["npm run dev"] : []),
              ],
    };
  });
};
