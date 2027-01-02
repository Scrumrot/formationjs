import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { AxumInput, AxumLogs, AxumMounted } from "@formationjs/api-axum";
import { AXUM_LOGS, emitAxumResource, isAxumLogs } from "@formationjs/api-axum";
import { emitSpringResource } from "@formationjs/api-spring";
import { expressAdapter } from "@formationjs/api-express";
import { fastifyAdapter } from "@formationjs/api-fastify";
import { honoAdapter } from "@formationjs/api-hono";
import { fetchAdapter } from "@formationjs/client-fetch";
import type {
  ByRecord,
  Diagnostic,
  FieldNode,
  FormIR,
  FormLayout,
  GeneratedFile,
  Outcome,
  RemoteRoutes,
} from "@formationjs/core";
import {
  camelCase,
  failed,
  hasErrors,
  legible,
  listFilterControl,
  ok,
  streamFields,
  tsString,
  widestOf,
} from "@formationjs/core";
import { indexNames, postgresAdapter, tableDefinition } from "@formationjs/db-postgres";
import type {
  DetailsPageMoves,
  ListPageFilterKind,
  ListPageFilterRules,
  ListPageRelated,
  AppPageInput,
  EmittedOutcome,
  ResourceMapEntry,
} from "@formationjs/framework-react";
import { emitFollow, emitOutcome, followBinding } from "@formationjs/framework-react";
import type {
  ApiClientId,
  ApiFrameworkId,
  DataLibraryId,
  DatabaseId,
  SchemaLibraryId,
  ServerStack,
  Stack,
  StackResolution,
  UiResolution,
} from "@formationjs/registry";
import {
  apiClients,
  apiFrameworkIds,
  apiFrameworks,
  authIds,
  auths,
  databases,
  resolveServer,
  resolveStack,
  resolveUi,
  schemaLibraries,
  schemaLibraryIds,
  stateLibraries,
  uiLibraries,
} from "@formationjs/registry";
import { CONFIG_FILE, identifiesCallers, parseConfig } from "@formationjs/project";
import type { ProjectConfig, UnderConfig } from "@formationjs/project";
import { readText } from "./read-text.js";
import type {
  AccessRules,
  Audited,
  FilterKind,
  Operation,
  RecordRules,
  MoveGrants,
  RecordScopes,
  ReferenceTarget,
  Referrer,
  Resource,
  Wake,
} from "@formationjs/resource";
import {
  AUDITED,
  DEFAULT_AUDITED,
  FILTER_MESSAGES,
  operations as allOperations,
  changeField,
  containsFields,
  fieldName,
  filterFields,
  inputFields,
  isAudited,
  managedWith,
  movesFrom,
  rangeFields,
  readsRecords,
  resolveAccess,
  referrersAmong,
  resourceFromForm,
  ownOrderFields,
  sortFields,
  supports,
  targetFromForm,
} from "@formationjs/resource";
import type {
  ApiAdapter,
  ApiAdapterOutput,
  ClientAdapter,
  ClientAdapterOutput,
  ClientCall,
  DatabaseAdapter,
  DatabaseAdapterOutput,
  Guard,
  Mounted,
  ServerBinding,
} from "@formationjs/server-kit";
import {
  DECIMAL_PATTERN,
  FOLLOW,
  MAX_CSV_BYTES,
  MAX_LIMIT,
  UUID_SPELLING,
  WHOLE_PATTERN,
  componentNames,
  csvFilename,
  csvSpelled,
  emitServerKit,
  emitWebKit,
  keptOf,
  mountedAsks,
  needsManaged,
  ownHolds,
  serverNames,
  follows,
  publishedUniques,
  tells,
  writes,
} from "@formationjs/server-kit";

import { deliver } from "./deliver.js";
import { withHeader } from "./header.js";
import {
  componentsAliasFor,
  componentsAliasNear,
  copyInCommand,
  inferSchemaLibrary,
} from "./generate.js";
import type { IngestedSchema } from "./ingest.js";
import { SCHEMA_MODULE, ingestSchema } from "./ingest.js";
import type { AskedLayout } from "./layout.js";
import {
  detailsShownOf,
  formLayoutOf,
  givenFieldsOf,
  layoutUnused,
  listColumnsOf,
} from "./layout.js";
import type { JavaResource } from "./java.js";
import { JAVA_TEMPLATE, headedJava, javaLayoutUnused } from "./java.js";
import { exclusively } from "./lock.js";
import type {
  FormTarget,
  GeneratedForm,
  GeneratedListPage,
  GeneratedStream,
  GeneratedListTable,
  ViewTarget,
} from "./pipeline.js";
import { formFrom, listPageFrom, listTableFrom, streamFrom } from "./pipeline.js";
import type { RunResult } from "./run.js";
import { deliveredRun, failedRun, printRun, printRunJson } from "./run.js";
import { withChanges } from "./shown.js";
import { toSelection } from "./stack-command.js";
import { CONTINUED } from "./terminal.js";

/**
 * A schema read as a stored entity, and the server code for it:
 *
 *   schema file → ingest → FormIR → Resource ┬→ server kit (model, repository, handlers)
 *                                            ├→ API adapter (routes)
 *                                            └→ database adapter (table)
 *
 * A resource whose routes are in another language (`resourceEmitters`) can
 * have a second half, in a second place: the TypeScript a browser is sent to
 * call those routes with, written by the emitters that write it beside
 * TypeScript routes and typed by a module of types in place of the server's
 * own (`emitBrowsed`).
 *
 * As with forms, reading the schema is the only I/O in the pipeline itself;
 * `runResource` is the edge that formats, writes and reports.
 */

// Partial, not exhaustive: the registry also lists *planned* entries, which
// have no adapter by definition. `adapters.test.ts` pins the other direction.
//
// These are the bindings over the TypeScript server kit. A framework in
// another language is not one of them: it has no kit to bind, and emits the
// whole of a resource itself (see `resourceEmitters`).
export const apiAdapters: Readonly<Partial<Record<ApiFrameworkId, ApiAdapter>>> = {
  hono: honoAdapter,
  express: expressAdapter,
  fastify: fastifyAdapter,
};

/**
 * The frameworks a resource is written for in Java, by the function that writes it. Apart from
 * `resourceEmitters`, because a Java resource is not a folder: its classes, their tests and
 * what the tests read are in three places, each under the project's one package. So it is
 * written for a project and never by itself (`checkJava`).
 */
export const javaEmitters: Readonly<Partial<Record<ApiFrameworkId, typeof emitSpringResource>>> = {
  spring: emitSpringResource,
};

/** A resource emitted whole, in a language the server kit is not written in. */
type ResourceEmitter = (
  input: Readonly<{
    resource: Resource;
    schemaOrigin: IngestedSchema["origin"];
    database?: "postgres";
    library?: boolean;
    openapi?: boolean;
    logs?: AxumLogs;
    audited?: Audited;
    records?: RecordScopes;
  }>,
) => Readonly<{
  folder: string;
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  mount?: AxumMounted;
  components?: readonly string[];
}>;

export const resourceEmitters: Readonly<Partial<Record<ApiFrameworkId, ResourceEmitter>>> = {
  axum: emitAxumResource,
};

export const databaseAdapters: Readonly<Partial<Record<DatabaseId, DatabaseAdapter>>> = {
  postgres: postgresAdapter,
};

export const clientAdapters: Readonly<Partial<Record<ApiClientId, ClientAdapter>>> = {
  fetch: fetchAdapter,
};

export type ResourceRequest = Readonly<{
  /** Absolute path of the schema file. */
  schemaPath: string;
  schemaLibrary: SchemaLibraryId;
  /**
   * The schema, where whoever asks has read it already. A project reads each
   * of its schemas once, to learn what every resource is before any is
   * generated (`knownAs`), and a Zod module read is a module run: it is not
   * run a second time to generate from.
   */
  ingested?: Outcome<IngestedSchema>;
  /**
   * The resources a field of this one may point at: the project's others, or
   * the ones a command names beside it. Left out, a field that names another
   * resource is refused (`resourceFromForm`).
   */
  others?: readonly ReferenceTarget[];
  /** The fields of those resources that point at a record of this one. */
  referrers?: readonly Referrer[];
  server: ServerStack;
  /** Absolute directory the resource's folder is created in. */
  outDir: string;
  /**
   * Absolute directory the folder of the resource's web side is created in,
   * for a resource whose routes are in another language: the client that
   * calls them and what is drawn with it, which are TypeScript and have no
   * place in a folder of Rust. Asked for any of those without it, such a
   * resource is refused, since there is nowhere to write them.
   *
   * Only such a resource reads it. Beside TypeScript routes the same files
   * are written beside the routes, under `outDir`, and the command refuses
   * the flag before a request is made of it, as a project refuses the key
   * of its config that this is made from (`out` under `web`).
   */
  webOutDir?: string;
  select?: string;
  exportName?: string;
  name?: string;
  key?: string;
  plural?: string;
  /** The top-level field a record is shown by where another points at it (`Resource.label`). */
  label?: string;
  /** Whether the list can be followed (`Resource.followed`). Needs an API of formation's own. */
  follow?: boolean;
  /**
   * Whether a write wakes a followed list (`Resource.wake`), where the config says.
   * The config's own words, handed on: this does not compile if the config has a
   * word that a resource lacks.
   */
  wake?: Wake;
  operations?: readonly Operation[];
  /** Also describe the routes, as part of an OpenAPI document. Needs an API. */
  openapi?: boolean;
  /**
   * Also write the form for what a client may send, in a folder of its own
   * inside the resource's: what holds its values and what draws them. Needs an
   * API, since the form is checked by the input validator that is written
   * with the routes, or beside routes in another language with the rest of
   * the web side (`webOutDir`).
   */
  form?: FormTarget;
  /**
   * Also write a table of the resource's records, one file beside the client:
   * what draws it. Needs a client, since a row is typed as the client hands a
   * record back, and a `list` operation, since that is what fills it.
   *
   * `listTable` and not `table`: that name is taken, here and in the result,
   * by the database's table.
   */
  listTable?: ViewTarget;
  /**
   * Also write the page those records are managed on: the table, a page of it
   * at a time, with the form in a dialog to add a record and to change one.
   * Two files beside the client, what the page does and what it looks like.
   *
   * It draws the table, so it writes that too, whether or not `listTable` asks
   * for it. It does not write the form: it opens one where `form` asked for
   * one, and where none was asked for it is a page that lists and removes.
   */
  listPage?: ViewTarget;
  /**
   * What its pages keep answers in, where the project keeps them in one
   * cache for a caller: the library. Given with `listPage`, a module of
   * hooks is written beside the pages and both read through it. Read only
   * with `listPage`, since the pages are what reads through it.
   *
   * An object, and not the library's name alone, so that what a second
   * library has to be told (where the project's own store is) is a key
   * added and not a shape changed.
   *
   * It is not judged here. Whether the library is one a project may name
   * today is the project's to ask of the registry, before any resource is
   * generated (`dataProblems`): here it is written with, where anything
   * writes it.
   */
  data?: Readonly<{ library: DataLibraryId }>;
  /**
   * Set where the project has a web side at all, whatever of it this resource
   * has a use for. A list that is followed then gets the hook that follows it,
   * with a page or without one.
   */
  web?: true;
  /**
   * Where its fields go in its form, in its table and in one record read on
   * its own, and which of them its form is given, as a project's config says, and where in the config that is said. Held against the resource's
   * fields here, where those are first known: a name that is no field's
   * stops the run, at the place it was written. Left out, a form's fields
   * and a table's columns are in the schema's order, as they always were.
   */
  layout?: AskedLayout;
  /**
   * The fields of this resource that another one's page for one record lists it by,
   * under that record: what the `under` of the project's other layouts comes to for
   * this one. Already held to being fields that point at a record and narrow the list
   * (`underProblems`). Left out, nothing lists it, and its files are as they were.
   */
  listedBy?: readonly string[];
  /**
   * And those another one's page draws it as a stream by, under the record each points
   * at ("as": "stream"). Its records are then drawn by a component of their own as well,
   * written beside its page. Read only with `listPage` and `follow`.
   */
  streamedBy?: readonly string[];
  /**
   * Who may do what to it, in a project that identifies its callers: the rules
   * as its config states them, already read, and the scheme a 401 names. The
   * rules are held against the resource's operations here, where those are
   * first known: an operation no rule covers stops the run.
   *
   * `records` is which of its records a caller is given, where the config
   * says. Unlike the rules it comes already settled: it is held against the
   * project's other resources as well as this one (a rule may go through a
   * field that points at one of them), and they are only side by side where
   * the project is read (`settleRecords` in `records.ts`). `stated` is the
   * same rules as the config spells them, which nothing is generated from: the
   * app module publishes them, for a project's own tests to hold to the file.
   */
  guard?: Readonly<{
    rules: AccessRules;
    challenge: string;
    records?: RecordScopes;
    stated?: RecordRules;
    /**
     * Who may move a record to a word of its state, besides whoever may
     * update one. Settled like `records`, where the project is read
     * (`settleMoves` in `moves.ts`): held against the schema's moves, and
     * against who may update.
     */
    moves?: MoveGrants;
  }>;
  /**
   * The resource is one of a project's, and is mounted by the project's own
   * app module. Only a language whose output depends on that reads it: a Rust
   * module compiles its example for everyone, and not for tests alone, when it
   * is part of a library.
   */
  project?: boolean;
  /**
   * Where that project's app module is, as a path from the crate
   * (`crate::app`), in a project that has one. Only a Rust resource reads it:
   * it takes from there the types every resource of the project shares, which
   * a resource generated on its own declares for itself.
   */
  appModule?: string;
  /**
   * The package the project's classes are under: `com.example.shop`. Only a Java resource
   * reads it, and none is written without it.
   */
  basePackage?: string;
  /**
   * How its routes say why they answered 500, where whoever asks has said:
   * a line on standard error, or an event of the `tracing` crate. Only a Rust
   * resource reads it. Left out, it is the line, which asks nothing of the
   * crate the module is written into.
   */
  logs?: AxumLogs;
  /**
   * What its routes put on record, where whoever asks has said: every attempt
   * to change a record, or every request to read one as well. Routes in every
   * language read it. Left out, it is the writes, and every file is the one
   * written before there was a choice.
   */
  audited?: Audited;
}>;

/** `ResourceMapEntry` as the resource itself knows it: without where it is, or what is in the project. */
export type MappedResource = Omit<ResourceMapEntry, "slug" | "path" | "pointsAt"> &
  Readonly<{
    /** Every field that points at another resource, with that one's name. */
    references: readonly Readonly<{ field: string; to: string }>[];
  }>;

/** The part of what a Rust resource is emitted from that anything over its module has to share. */
export type WrittenWith = Readonly<
  Pick<AxumInput, "resource" | "access" | "records" | "audit" | "audited" | "logs">
>;

export type GeneratedResource = Readonly<{
  /** The resource's name: `Order`. */
  name: string;
  /** Folder name inside `outDir`: the resource's URL segment. */
  folder: string;
  /** Paths relative to that folder; content not yet formatted. */
  files: readonly GeneratedFile[];
  /**
   * What an app needs in order to mount this resource, apart from where its
   * folder is. Present when routes were generated.
   */
  mount?: Omit<Mounted, "from">;
  /** The same, for a resource written as a Rust module: what its project's app mounts it by. */
  module?: AxumMounted;
  /**
   * And what that module was written with: the resource, its rules, what is put
   * on record and where both are declared. Whatever else is written over the
   * module (GraphQL) is written with these, and not with a second reading of
   * the config: one that differed would read past a rule the routes hold, or
   * leave off the record what they put on it.
   */
  written?: WrittenWith;
  /**
   * The same, for a resource written as Java classes: the resource itself and the rules it was
   * written with, since what a Java project has around its resources is written from both. Its
   * `files` then have their paths from the project's root and not from `folder`, which is
   * the path it is served under and nothing on the disk.
   */
  java?: JavaResource;
  /**
   * The web side of a resource whose routes are in another language, when one
   * was asked for and given a place: its folder inside `webOutDir`, and the
   * files in it, paths relative to that folder and content not yet formatted.
   *
   * The folder is named as a TypeScript resource's is, by the URL segment
   * (`purchase-orders`), and not as the Rust module beside it has to be
   * (`purchase_orders`): it is the folder the same flags write beside a
   * TypeScript API, less what is a server, and a front end should not have to
   * be told what its service is written in to find it.
   *
   * Where this is present, `form`, `listTable` and `listPage` below speak
   * of files in this folder and not in `folder`.
   */
  web?: Readonly<{ folder: string; files: readonly GeneratedFile[] }>;
  /**
   * The names its description may file a schema under: the record, what a
   * client sends, a page of records, one thing wrong with a body, and the
   * rest of what `componentNames` lists. Present when a description was
   * generated. Within one resource they cannot meet. They are listed for the
   * project, where every resource's schemas go into one document
   * (`components.schemas`) and two of one name cannot both be there. All of
   * them are listed whatever the operations: which of them a description
   * uses today changes with `operations`, and a clash should not wait for that.
   */
  components?: readonly string[];
  /** The database adapter's own description of the table, for its migration planner. */
  table?: unknown;
  /**
   * What the table's indexes are called, each with the field it is for. A
   * database keeps them beside every other table's, where two can meet.
   */
  indexes?: ReturnType<typeof indexNames>;
  /**
   * Where the API that has its records has them, for a resource whose routes
   * are somebody else's: the collection's path, under the API's own address.
   */
  called?: Readonly<{ path: string }>;
  /**
   * The form that was written for it, when one was asked for: its component,
   * the folder inside the resource's that holds it, and what a copy-in UI kit
   * still has to add. Its files are among `files`, under that folder.
   */
  form?: Pick<GeneratedForm, "componentName" | "folder" | "copyIn">;
  /**
   * What was written for it that a browser can use, for the module that maps
   * an app's resources to theirs. Modules are relative to the resource's
   * folder. Present where there is a client: everything else here calls one.
   */
  mapped?: MappedResource;
  /**
   * The table that was written for it, when one was asked for: its component,
   * the one file among `files` that holds it, and what a copy-in UI kit still
   * has to add.
   */
  listTable?: Pick<GeneratedListTable, "componentName" | "copyIn"> & Readonly<{ file: string }>;
  /**
   * The page that was written for it, when one was asked for: its component,
   * the files among `files` that hold it and its state, and what a copy-in UI
   * kit still has to add.
   */
  listPage?: Pick<
    GeneratedListPage,
    "componentName" | "copyIn" | "can" | "createsUnder" | "queries"
  > &
    Readonly<{
      files: readonly string[];
      /** What its heading says, and what a navigation would call it: `Purchase orders`. */
      title: string;
      /**
       * The client it calls: its module, relative to the resource's folder,
       * and the function that makes one. For whatever mounts the page, which
       * has to hand it a client.
       */
      client: Readonly<{ module: string; factory: string; record: string }>;
      /**
       * Whether a record is somebody's to change and to delete, where its
       * rules say that turns on the record: an expression over `record` and
       * `subject`. For whatever mounts the page, which knows who is looking.
       */
      theirs?: NonNullable<AppPageInput["theirs"]>;
      /** Set where the page follows its list, for whatever mounts it. */
      followed?: true;
      /**
       * The component its records are drawn as a stream by, where some other resource's
       * page names them so: what it takes, for whatever mounts it.
       */
      stream?: Readonly<{
        componentName: string;
        related: readonly string[];
        create?: true;
        me?: true;
      }>;
      /**
       * The page for one record, where one was written: its component, which
       * is among `files`, and the property of a record that is its key. For
       * whatever routes an app: the first is what it draws at a record's
       * address, and the second is what that address is made from.
       */
      record?: Readonly<{
        componentName: string;
        key: string;
        /** Those of `related` that page takes, by field: fewer where what it shows was chosen. */
        related: readonly string[];
        /**
         * Set where that page makes the moves of its record's state, and so
         * takes `may`: which of them whoever is looking may make.
         */
        moves?: true;
        /**
         * The lists that page draws under its record, as the layout names them:
         * each resource by its path, and the field of its records that points
         * here. The page is handed what draws them (`drawUnder`).
         */
        under?: readonly UnderConfig[];
      }>;
      /**
       * The fields its records point at other resources' records by, each
       * with the name of the resource pointed at, where the page and its page
       * for one record take that resource (`related`). For whatever mounts
       * them, which hands each the other resource's client. Empty where they
       * take none.
       */
      related: readonly Readonly<{ field: string; to: string }>[];
    }>;
}>;

const missingAdapter = (kind: string, id: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message: `The registry lists ${kind} "${id}" as available, but this CLI has no adapter for it.`,
});

const exportLine = (
  names: readonly string[],
  module: string,
  typeOnly: boolean,
): readonly string[] =>
  names.length === 0
    ? []
    : [`export ${typeOnly ? "type " : ""}{ ${names.join(", ")} } from "./${module}";`];

/**
 * The folder's index: everything in it that something outside would import.
 *
 * With no `api`, it is the index of a web side: the routes are in another
 * language and in another folder, and what is left to export is the schema,
 * the model, the types and the client. That one a browser can be sent whole.
 */
const indexFile = (
  schemaExport: string,
  server: ServerBinding,
  api: ApiAdapterOutput | undefined,
  database: DatabaseAdapterOutput | undefined,
  client: ClientAdapterOutput | undefined,
): GeneratedFile => ({
  path: "index.ts",
  content: [
    `export { ${schemaExport} } from "./${SCHEMA_MODULE}";`,
    ...[
      server.modelModule,
      server.repositoryModule,
      server.handlersModule,
      ...(server.openapiModule === undefined ? [] : [server.openapiModule]),
      ...(server.exampleModule === undefined ? [] : [server.exampleModule]),
    ]
      // Once each: a web side's binding names one module of types in the
      // repository's place and in the handlers', and its exports are one line.
      .filter((module, at, modules) => modules.indexOf(module) === at)
      .flatMap((module) => [
        ...exportLine(server.publicValues[module] ?? [], module, false),
        ...exportLine(server.publicTypes[module] ?? [], module, true),
      ]),
    ...(database?.exports === undefined
      ? []
      : [
          ...exportLine(database.exports.values, database.exports.module, false),
          ...exportLine(database.exports.types, database.exports.module, true),
        ]),
    ...(api === undefined
      ? []
      : [
          ...exportLine(api.publicValues, api.module, false),
          ...exportLine(api.publicTypes, api.module, true),
        ]),
    ...(client === undefined
      ? []
      : [
          ...exportLine(client.publicValues, client.module, false),
          ...exportLine(client.publicTypes, client.module, true),
        ]),
    "",
  ].join("\n"),
});

type Guarded =
  | Readonly<{ kind: "settled"; guard: Guard | undefined; diagnostics: readonly Diagnostic[] }>
  | Readonly<{ kind: "refused"; diagnostics: readonly Diagnostic[] }>;

/**
 * The rules that would cover what is unstated, widest first: `read` for the
 * two operations that read, `write` for the three that change a record.
 */
const rulesFor = (unstated: readonly Operation[]): readonly string[] => [
  ...(unstated.some((operation) => operation === "list" || operation === "read") ? ["read"] : []),
  ...(unstated.some((operation) => operation !== "list" && operation !== "read") ? ["write"] : []),
];

const listed = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/**
 * The rules held against the operations the resource turned out to have.
 *
 * An operation no rule covers stops the run, and is not opened or closed by
 * default: see `@formationjs/resource`'s `access.ts` for why neither default is
 * one to pick on somebody's behalf. A rule that covers no operation is said
 * and does not stop anything. It is what a rule looks like that was written
 * for another resource, or kept after its operation was taken out.
 */
const guardOf = (request: ResourceRequest["guard"], resource: Resource): Guarded => {
  if (request === undefined) return { kind: "settled", guard: undefined, diagnostics: [] };

  const resolved = resolveAccess(request.rules, resource.operations);

  // No `default`: a new way for the rules to come out has to be answered here.
  switch (resolved.kind) {
    case "unstated":
      return {
        kind: "refused",
        diagnostics: [
          {
            severity: "error",
            code: "project/config-invalid",
            message: `The access rules for ${resource.name} do not say who may ${resolved.operations.join(", ")}. Nothing is granted by leaving it out: add ${listed(rulesFor(resolved.operations))}, or leave the operation out of "operations".`,
          },
        ],
      };
    case "resolved":
      return {
        kind: "settled",
        guard: {
          access: resolved.access,
          challenge: request.challenge,
          ...(request.records === undefined ? {} : { records: request.records }),
          ...(request.stated === undefined ? {} : { stated: request.stated }),
          ...(request.moves === undefined ? {} : { moves: request.moves }),
        },
        diagnostics: resolved.unused.map((rule) => ({
          severity: "warning",
          code: "project/config-invalid",
          message: `The access rule "${rule}" for ${resource.name} covers no operation it has, and does nothing.`,
        })),
      };
  }
};

/**
 * The fields the server is to fill with who is calling, where nothing could
 * tell it who that is.
 *
 * What the field itself has to be was asked where the schema was read as a
 * resource (`resource/caller-unusable` there). This is the other half, which
 * takes knowing the project: that anything asks who is calling at all, and
 * that a record cannot be made by somebody who was never asked. Each is
 * refused and not passed over, for the reason a reference to a resource the
 * project does not have is: the field would be generated as one the server
 * vouches for, holding nothing, or whatever was sent.
 */
const callerUnknown = (
  resource: Resource,
  request: Pick<ResourceRequest, "project" | "basePackage">,
  guard: Guard | undefined,
): readonly Diagnostic[] =>
  managedWith(resource, "created-by").flatMap((entry): readonly Diagnostic[] => {
    const said = `"${legible(entry.name)}" is filled by the server with who is calling ("x-formation-caller")`;
    const refuse = (message: string): readonly Diagnostic[] => [
      { severity: "error", code: "resource/caller-unusable", message, path: entry.field.path },
    ];

    if (guard === undefined && request.basePackage !== undefined) {
      return refuse(
        `${said}, and nothing asks who is calling. Say who may do what under "access" in the entry of each of this project's resources, and give the service an Identify bean of its own, which finds out who is calling; or take the keyword off the field.`,
      );
    }

    if (guard === undefined) {
      return refuse(
        request.project === true
          ? `${said}, and nothing asks who is calling: the server's "auth" is "none" or not set. Set "auth" (${authIds
              .filter((id) => id !== "none" && auths[id].status === "available")
              .join(", ")}), or take the keyword off the field.`
          : `${said}, and nothing asks who is calling: this schema was read alone, and how a caller is identified is a project's to say ("auth" under "server" in ${CONFIG_FILE}). List the schema in such a project and run \`formation sync\`, or take the keyword off the field.`,
      );
    }

    return supports(resource, "create") && guard.access.create?.kind === "anyone"
      ? refuse(
          `${said}, and "access" opens create to "anyone": a record made by nobody in particular has nobody to be filled with. Open create to "signed-in" or to roles, or take the keyword off the field.`,
        )
      : [];
  });

type Emitted = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  /** Where the validator of what a client may send is, for whatever else has to check that. */
  input?: Readonly<{ module: string; schemaExport: string }>;
  /** Where the client is and what it calls a record it returns, for whatever shows one. */
  client?: Readonly<{
    module: string;
    recordType?: string;
    calls?: ClientAdapterOutput["calls"];
  }>;
  mount?: Omit<Mounted, "from">;
  components?: readonly string[];
  table?: unknown;
}>;

/**
 * Whether each operation changes what is stored. A record over the
 * operations, so that one added to them has to say here which it is: left
 * out of a list of the ones that write, a new one would be a write no cache
 * is told of.
 */
const WRITES: Readonly<Record<Operation, boolean>> = {
  list: false,
  read: false,
  create: true,
  update: true,
  delete: true,
};

/**
 * Every method of a client that writes, as the client's own adapter names
 * them, in the order the client has them: the method of each operation that
 * writes, and after a create and an update the second method each may have
 * (a file of records, a revision). For a cache, which every one of them has
 * to tell.
 */
const writingCalls = (calls: NonNullable<ClientAdapterOutput["calls"]>): readonly ClientCall[] =>
  allOperations.flatMap((operation) => {
    const call = calls.methods[operation];

    return call === undefined || !WRITES[operation]
      ? []
      : [
          call,
          ...(operation === "create" && calls.imported !== undefined ? [calls.imported] : []),
          ...(operation === "update" && calls.revised !== undefined ? [calls.revised] : []),
        ];
  });

/** A client as the views are told of it: see `Emitted.client`. */
const clientOf = (client: ClientAdapterOutput | undefined): Pick<Emitted, "client"> =>
  client === undefined
    ? {}
    : {
        client: {
          module: client.module,
          ...(client.recordType === undefined ? {} : { recordType: client.recordType }),
          ...(client.calls === undefined ? {} : { calls: client.calls }),
        },
      };

/**
 * The whole server side: the schema, the kit's three modules, the routes, the
 * storage, and the folder's index over all of it. The database adapter is
 * handed the kit's binding here, which is what lets it implement the
 * repository type rather than only describe a table.
 */
const emitServed = (
  resource: Resource,
  ingested: IngestedSchema,
  folderDir: string,
  adapter: ApiAdapter,
  database: DatabaseAdapter | undefined,
  clientAdapter: ClientAdapter | undefined,
  openapi: boolean,
  guard: Guard | undefined,
  audited: Audited | undefined,
): Emitted => {
  const kit = emitServerKit({
    resource,
    schemaModule: SCHEMA_MODULE,
    schemaExport: ingested.schemaExport,
    schemaOrigin: ingested.origin,
    openapi,
    ...(guard === undefined ? {} : { guard }),
    ...(audited === undefined ? {} : { audited }),
    ...(ingested.askValidator === undefined ? {} : { askValidator: ingested.askValidator }),
  });
  const api = adapter({ resource, server: kit.binding });
  const stored = database?.({ resource, server: kit.binding });
  const client = clientAdapter?.({ resource, server: kit.binding });

  return {
    files: [
      ingested.schemaFile(folderDir),
      ...kit.files,
      ...api.files,
      ...(stored?.files ?? []),
      ...(client?.files ?? []),
      indexFile(ingested.schemaExport, kit.binding, api, stored, client),
    ],
    diagnostics: [
      ...kit.diagnostics,
      ...api.diagnostics,
      ...(stored?.diagnostics ?? []),
      ...(client?.diagnostics ?? []),
    ],
    input: { module: kit.binding.modelModule, schemaExport: kit.binding.names.inputSchema },
    ...clientOf(client),
    ...(stored?.table === undefined ? {} : { table: stored.table, indexes: indexNames(resource) }),
    ...(kit.binding.openapiModule === undefined
      ? {}
      : // Every name the description may file a schema under, as the module
        // that files them lists them. Written out here it was five names, and
        // up to two short of what is filed: those two met in silence.
        { components: componentNames(resource, kit.binding.names) }),
    mount: {
      slug: resource.slug,
      name: camelCase(resource.plural),
      listable: supports(resource, "list"),
      textAsJson: csvSpelled(resource),
      writes: writes(resource),
      reads: readsRecords(resource),
      ...(follows(resource) ? { followed: true as const } : {}),
      ...(tells(resource, kit.binding.kept) ? { woken: true as const } : {}),
      routes: api.routes,
      // The rules as resolved, whether or not any of them asks who is calling:
      // the app publishes every resource's, the open ones included.
      ...(guard === undefined ? {} : { access: guard.access }),
      repositoryType: kit.binding.names.repositoryType,
      memoryRepository: kit.binding.names.memoryRepository,
      ...mountedAsks(resource, kit.binding.kept),
      // As the config spells them, for the app to publish beside the grants.
      ...(guard?.stated === undefined ? {} : { records: guard.stated }),
      // The moves the schema lists, with who may make each: published where
      // there are any, in a project that asks nobody who they are as well.
      ...(resource.moves === undefined
        ? {}
        : { moves: { ...resource.moves, may: guard?.moves ?? [] } }),
      ...(resource.uniques === undefined ? {} : { uniques: publishedUniques(resource) }),
      ...(kit.binding.openapiModule === undefined
        ? {}
        : { openapi: kit.binding.names.openApiFactory }),
      ...(kit.binding.exampleModule === undefined
        ? {}
        : {
            example: {
              bodies: kit.binding.names.example,
              refused: kit.binding.names.refused,
              inputSchema: kit.binding.names.inputSchema,
              key: resource.key.name,
              operations: resource.operations,
              ...(kit.binding.exampleNeeds === undefined
                ? {}
                : { needs: kit.binding.exampleNeeds }),
            },
          }),
      ...(stored?.repository === undefined ? {} : { database: stored.repository }),
      ...(needsManaged(resource)
        ? {
            managed: {
              inputType: kit.binding.names.inputType,
              managedType: kit.binding.names.managedType,
            },
          }
        : {}),
    },
  };
};

/**
 * The web side of a resource whose routes are in another language: the
 * schema, the model, the types a client is written in terms of, the client,
 * and an index over them. Everything a browser needs of the resource before
 * anything is drawn, and nothing that answers a request.
 *
 * Each file is written by what writes it beside TypeScript routes, from the
 * same resource. The schema and the model are those files. The client is the
 * client adapter's, handed a binding that names the types module where the
 * server kit's names the repository and the handlers (`emitWebKit`), so it is
 * the same client down to the two specifiers it imports its types from. What
 * is drawn with it (`viewsOf`) is then written from this as it is from
 * `emitServed`'s, and cannot tell the two apart.
 *
 * That the routes answer as this client expects is not established here. It
 * is what holds a language's emitter to the TypeScript one (the golden Rust
 * project's specs), and what makes it safe to put one's client before the
 * other's routes.
 */
const emitBrowsed = (
  resource: Resource,
  ingested: IngestedSchema,
  folderDir: string,
  clientAdapter: ClientAdapter | undefined,
  guard: Guard | undefined,
  routes?: RemoteRoutes,
): Emitted => {
  const kit = emitWebKit({
    resource,
    schemaModule: SCHEMA_MODULE,
    schemaExport: ingested.schemaExport,
    schemaOrigin: ingested.origin,
    ...(guard === undefined ? {} : { guard }),
    // Routes that were described to us are an adopted API's, and its page is
    // typed as its client builds it, not by formation's rule for cursors.
    adopted: routes !== undefined,
  });
  const client = clientAdapter?.({
    resource,
    server: kit.binding,
    ...(routes === undefined ? {} : { routes }),
  });

  return {
    files: [
      ingested.schemaFile(folderDir),
      ...kit.files,
      ...(client?.files ?? []),
      indexFile(ingested.schemaExport, kit.binding, undefined, undefined, client),
    ],
    diagnostics: [...kit.diagnostics, ...(client?.diagnostics ?? [])],
    input: { module: kit.binding.modelModule, schemaExport: kit.binding.names.inputSchema },
    ...clientOf(client),
  };
};

/**
 * The form for what a client may send.
 *
 * Not the form `formation generate` would write from the same schema, in two
 * ways. Its fields are the resource's less the ones the server owns (an id it
 * mints, a `readOnly` timestamp): a control for one of those would collect a
 * value the routes then refuse. And its validator is the resource's own input
 * validator, re-exported from the model one folder up, so the form and the
 * route cannot come to disagree about what is acceptable: they ask one object.
 *
 * The folder's index is left alone. It exports the handlers and the
 * repository, and a page that imported its form from there would pull the
 * server's modules into what a browser is sent.
 */
const formOf = (
  resource: Resource,
  described: FormIR,
  input: Emitted["input"],
  target: FormTarget,
  layout: FormLayout | undefined,
  // The fields it is given and draws no control for, already held to being
  // ones a client may send.
  given: readonly string[],
): Outcome<GeneratedForm> =>
  input === undefined
    ? failed([
        {
          severity: "error",
          code: "emit/capability-unsupported",
          message:
            "A resource's form is checked by the resource's own input validator, which is written with its routes: ask for an API framework as well.",
        },
      ])
    : formFrom(
        {
          form: {
            name: resource.name,
            ...(described.description === undefined ? {} : { description: described.description }),
            fields: inputFields(resource),
            diagnostics: [],
          },
          schemaExport: input.schemaExport,
          schemaFile: {
            path: `${SCHEMA_MODULE}.ts`,
            content: `export { ${input.schemaExport} } from "../${input.module}";\n`,
          },
        },
        target,
        [],
        layout,
        given,
      );

/** `PurchaseOrders` as a person reads it: "Purchase orders". */
const spoken = (pascal: string): string => {
  const words = pascal.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/**
 * A record's state as the page for one record is told of it, where that page
 * makes the moves: for a resource with such a field whose client can read one
 * record and change one field of it. Anywhere else there is no button to
 * make a move with, and nothing here is said.
 *
 * Each word goes with what a record shows for it, which is its option's
 * label: the button that moves a record to a word says what the record will
 * then say.
 */
const pageMovesOf = (
  resource: Resource,
  client: Emitted["client"],
  byRecord: ByRecord | undefined,
): DetailsPageMoves | undefined => {
  const moves = resource.moves;
  const revise = client?.calls?.revised;

  if (moves === undefined || revise === undefined || client?.calls?.methods.read === undefined) {
    return undefined;
  }

  const field = resource.fields.find((candidate) => fieldName(candidate) === moves.field);
  const options = field?.shape.kind === "enum" ? field.shape.options : [];

  return {
    field: moves.field,
    words: moves.words.map((word) => ({
      word,
      label: options.find((option) => option.value === word)?.label ?? word,
      moves: movesFrom(moves, word),
    })),
    // A stored record's type leaves the field out where the schema does not
    // require it and its validator does not fill it in, and holds `null`
    // where the schema lets it. The routes read such a record as at the start
    // word, so the page is told the word and reads it the same way.
    ...(field !== undefined &&
    ((field.optional && field.requiredInOutput !== true) || field.nullable)
      ? { start: moves.start }
      : {}),
    revise,
    ...(byRecord?.edit === true ? { byRecord: true } : {}),
  };
};

/**
 * A form's layout with one field taken out of its sections, and a section
 * that held nothing else taken out with it. For the form of a resource whose
 * state the form is given: a section may still name the state, which places
 * it where the record is read.
 */
const withoutField = (layout: FormLayout, name: string): FormLayout => ({
  sections: layout.sections
    .map((section) => ({
      ...section,
      fields: section.fields.filter((field) => field !== name),
      wide: section.wide.filter((field) => field !== name),
    }))
    .filter((section) => section.fields.length > 0),
});

const unlisted = (message: string): Outcome<GeneratedListTable> =>
  failed([{ severity: "error", code: "emit/capability-unsupported", message }]);

/**
 * The table of what the client's `list` returns.
 *
 * Its columns are the schema's fields, the server's own among them: a form is
 * of what a client may send and leaves those out, a list is of what is stored.
 * A key the schema did not declare gets no column (nobody described it, and a
 * minted id is not something to read down a column of), but it is still what
 * tells one row from another, for React and in each button's name.
 *
 * A row is typed as the client's record and not the model's. The two differ
 * exactly where a table would get it wrong: a date that was a `Date` on the
 * server is text by the time a page has it.
 *
 * A column of a field the routes sort a list by gets a heading that sorts,
 * where the client says what its `list` takes for an order. The routes decide
 * which fields those are (`sortFields`) and the table which of them it has a
 * column for, so a heading can ask for nothing the routes would refuse. The
 * table is the same file whether a page was asked for round it or not: alone,
 * its headings are plain until whoever draws it hands it `onSort`.
 *
 * But for one prop, where the page round it reads through a cache (`held`).
 * Such a page draws what the cache held while the routes are asked, and the
 * table is told so, to disable what acts on a row until they have answered.
 */
const listTableOf = (
  resource: Resource,
  client: Emitted["client"],
  target: ViewTarget,
  related: readonly ListPageRelated[],
  // The columns a layout chose, already held to being ones the table can have.
  columns: readonly string[] | undefined,
  byRecord: ByRecord | undefined,
  // Whether a page is drawn round it that reads through a cache.
  held: boolean,
  // The fields the page may be held by, whose column it then leaves out.
  listedBy: readonly string[],
): Outcome<GeneratedListTable> =>
  !resource.operations.includes("list")
    ? unlisted(
        `${resource.name} has no list operation, so nothing would fill a table of it: add "list" to its operations, or leave the table out.`,
      )
    : client?.recordType === undefined
      ? unlisted(
          "A resource's table shows what its client's list returns, and is typed by it: ask for a client as well.",
        )
      : listTableFrom(
          {
            name: resource.name,
            label: spoken(resource.plural),
            fields: resource.fields,
            key: resource.key.name,
            record: { type: client.recordType, from: `./${client.module}`, wire: true },
            ...(related.length === 0 ? {} : { related: related.map(({ field }) => field) }),
            ...(columns === undefined ? {} : { columns }),
            ...(byRecord === undefined ? {} : { byRecord }),
            ...(held ? { held: true as const } : {}),
            ...(listedBy.length === 0 ? {} : { without: listedBy }),
            ...(client.calls?.sort === undefined
              ? {}
              : {
                  sort: {
                    type: client.calls.sort.type,
                    from: `./${client.calls.sort.module}`,
                    fields: sortFields(resource).map(({ name }) => name),
                  },
                }),
          },
          target,
        );

/**
 * How the routes read what is typed to narrow a list, a field's value or an
 * end of a range, and what they say of something they cannot read: the
 * patterns their handlers match a number against and the words every
 * generator answers in, as each is exported and not as a copy of any. The
 * page is handed them so that what it refuses beside a control is what the
 * routes would have refused of the whole request, in their words.
 *
 * A point in time has no entry. Its control is a day, and it is a day that a
 * person is told it must be.
 */
const FILTER_RULES: ListPageFilterRules = {
  whole: WHOLE_PATTERN,
  decimal: DECIMAL_PATTERN,
  uuid: UUID_SPELLING,
  said: {
    integer: FILTER_MESSAGES.integer,
    number: FILTER_MESSAGES.number,
    day: FILTER_MESSAGES.day,
    uuid: FILTER_MESSAGES.uuid,
  },
};

/**
 * How the page reads what a control holds, for each kind of value the routes
 * narrow a list by.
 *
 * A uuid is text, and has a control only where it is picked: where it points at a
 * record of a resource whose records can be listed, by what that one is called
 * (`pick`, below). A box for a uuid is one nobody can use: a key is not something a
 * person knows, and one half typed is refused by the routes and shown as a list
 * that could not be read. So there is none for a uuid that points at nothing, or
 * where the page is handed nothing to pick from. The routes narrow by one all the
 * same, and whoever calls the client can ask.
 *
 * It is told to the page as a uuid and not as text, from 0.8.1. The pick takes what
 * is typed for the key once a question of its own was refused, so that a list that
 * would not load locks nobody out of the field. What is typed there is held to the
 * routes' rule for a uuid (`FILTER_RULES`), said beside the control, and not sent.
 */
// Exhaustive on purpose: a new kind of filter has to say how a page reads its control.
const PAGE_FILTER_KINDS: Readonly<Record<FilterKind, ListPageFilterKind>> = {
  text: "text",
  boolean: "boolean",
  integer: "integer",
  uuid: "uuid",
};

/**
 * Whether a field is text that is a secret: `format: "password"`.
 *
 * The question the form, the table and the record's own component each ask
 * before they draw a field (`pickKindOf`, `cellOf`), written again here
 * because `@formationjs/core` asks it in line in each of those and exports
 * no name for it. It has to stay the same question: what this says is a
 * secret and they do not, or the other way about, is a page handing a
 * component a prop it does not declare.
 */
const isSecret = (field: FieldNode): boolean =>
  field.shape.kind === "string" && field.shape.format === "password";

/**
 * The fields of a resource whose value is another resource's record's key,
 * as its page asks that resource about them: every reference to a resource
 * whose records can be listed, which is what the page asks first. A
 * resource generated alone has none: a field that names another is refused
 * outside a project, where nothing says what the other is.
 *
 * Asked of a page only. What hands the page the other resources is the app a
 * project writes round its pages (`pages.tsx`), and a table or a record drawn
 * without a page has nobody to hand it anything.
 *
 * A field that is a secret is left out (`isSecret`). Nothing the page draws
 * has it to show as a record: the table gives it no column, the record read
 * on its own no line, and the form types it behind dots and picks nothing. So
 * none of the three declares the `related` or the `choices` a page would
 * hand it for that field, and where it was the only field that points, a page
 * that handed them did not compile. Nor should it be asked about: the page
 * asks for the record under each key in view, by an address the key is in.
 */
const relatedOf = (
  resource: Resource,
  // What the form is given: nothing is picked for it.
  given: readonly string[],
): readonly ListPageRelated[] => {
  const sent = inputFields(resource)
    .map(fieldName)
    .filter((name) => !given.includes(name));
  const secret = resource.fields.filter(isSecret).map(fieldName);

  return resource.references.flatMap((reference) =>
    reference.to.operations.includes("list") && !secret.includes(reference.field)
      ? [
          {
            field: reference.field,
            key: reference.to.key.type === "integer" ? "number" : "string",
            to: {
              noun: spoken(reference.to.name).toLowerCase(),
              key: reference.to.key.name,
              ...(reference.to.label === undefined ? {} : { label: reference.to.label }),
              // Where its label can be asked about, a form's pick of one of
              // more records than a page holds asks as somebody types; where
              // not, the key past those is typed.
              ...(reference.to.labelContains === undefined
                ? {}
                : { contains: reference.to.labelContains }),
              // And where its list has the label's order, the records are
              // asked for in it: a list to look down for a name.
              ...(reference.to.labelSort === undefined ? {} : { sort: reference.to.labelSort }),
            },
            // Picked in the form where the form has the field: one the
            // server fills is not in it.
            picked: sent.includes(reference.field),
            // A record that points at another of its own kind: what the page
            // writes is then what its own form picks from.
            own: reference.to.name === resource.name,
          },
        ]
      : [],
  );
};

/**
 * The page the records are managed on.
 *
 * Made of what was written for the resource already and of nothing of its
 * own: the client it calls, the table it draws, and the form it opens. So it
 * is handed those as they came out, and asks each only for the names it
 * exports.
 *
 * A page with no form is still a page. It lists, and removes where the
 * resource can be removed, and says that it was written without the buttons
 * a form would have given it, since a run that asked for a page and got less
 * of one than the resource allows should not have to be read to find that out.
 */
const listPageOf = (
  resource: Resource,
  client: Emitted["client"],
  listTable: GeneratedListTable,
  form: GeneratedForm | undefined,
  target: ViewTarget,
  // How a form is asked for where this run was asked for: by a flag, or in a
  // project's config. The warning below ends by saying which.
  inProject: boolean,
  related: readonly ListPageRelated[],
  // The form's layout, where it was given one: the record is then read in
  // the same sections, and the dialog the form opens in is as wide as its
  // columns need.
  layout: FormLayout | undefined,
  given: readonly string[],
  // The fields a record read on its own shows, where a layout chose them.
  shown: readonly string[] | undefined,
  // Whether it leaves out a field that holds nothing.
  hideBlank: boolean,
  byRecord: ByRecord | undefined,
  // What the pages keep answers in, where the project keeps them in a cache.
  data: ResourceRequest["data"],
  // The fields other resources' pages list this one by.
  listedBy: readonly string[],
  // And draw it as a stream by, under the record each points at.
  streamedBy: readonly string[],
  // Whether its own page for one record has lists drawn under the record.
  holds: boolean,
): Outcome<GeneratedListPage> => {
  // The record's state, where the page for one record makes its moves.
  const moved = pageMovesOf(resource, client, byRecord);
  // The fields the form is given that the page cannot say a new record's
  // value of. The state is not one of them: a record starts as one word.
  const unknown = given.filter((name) => moved === undefined || name !== moved.field);
  // Unless it is the one record the list may be drawn under: there the page knows.
  const [parent] = unknown;
  const givenUnder =
    unknown.length === 1 && parent !== undefined && listedBy.includes(parent) ? parent : undefined;
  const asked = inputFields(resource)
    .map(fieldName)
    .filter((name) => !given.includes(name));
  const calls = client?.calls;
  const list = calls?.methods.list;

  if (client?.recordType === undefined || calls === undefined || list === undefined) {
    // The table was written, so there is a client and a list: this is a
    // client adapter that does not say what its methods answer.
    return failed([
      {
        severity: "error",
        code: "emit/capability-unsupported",
        message:
          "A resource's page has to have something to say for every reply its client can give, and this client does not say what those are.",
      },
    ]);
  }

  const noun = spoken(resource.name).toLowerCase();
  const widest = layout === undefined ? 1 : widestOf(layout);
  // Two controls for each field the routes narrow a list to a range of: the
  // least a record may hold, and the most. The routes decide which fields
  // those are and what the two ends are called (`rangeFields`), and the names
  // go to the page as they come: none is put together from a field's name
  // on the way.
  //
  // The server's own stamps are among them, since "made since Monday" is the
  // range most often asked for. The key is not, where it is a number: a
  // record is found by its key at an address of its own, and "orders 40 to
  // 60" is a question about when they were made, which the stamp answers.
  const ranged = rangeFields(resource).flatMap((range) => {
    const field = resource.fields.find((candidate) => fieldName(candidate) === range.name);

    return field === undefined || range.name === resource.key.name
      ? []
      : [{ ...range, label: field.label }];
  });
  const paged = listPageFrom(
    {
      name: resource.name,
      title: spoken(resource.plural),
      noun,
      key: resource.key.name,
      client: {
        from: `./${client.module}`,
        type: calls.clientType,
        record: client.recordType,
        calls: {
          list,
          ...(calls.methods.read === undefined ? {} : { read: calls.methods.read }),
          ...(calls.methods.create === undefined ? {} : { create: calls.methods.create }),
          ...(calls.methods.update === undefined ? {} : { update: calls.methods.update }),
          ...(calls.methods.delete === undefined ? {} : { delete: calls.methods.delete }),
        },
      },
      table: {
        component: listTable.componentName,
        from: `./${listTable.componentName}`,
        // Only a table whose columns were chosen can lack one for a field
        // that points at another record, and so take nothing for it.
        ...(related.length === 0 || listTable.related ? {} : { related: false as const }),
        // The table was written to take `held` exactly where the page has
        // one to hand it: where there is a cache.
        ...(data === undefined ? {} : { held: true as const }),
        ...(listTable.without ? { without: true as const } : {}),
      },
      ...(listedBy.length === 0
        ? {}
        : {
            under: listedBy.map((field) => ({
              field,
              key:
                resource.references.find((reference) => reference.field === field)?.to.key.type ===
                "integer"
                  ? ("number" as const)
                  : ("string" as const),
              ...(form !== undefined && asked.includes(field) ? { asked: true as const } : {}),
            })),
          }),
      ...(calls.uncounted === true ? { uncounted: true } : {}),
      // A line that says what is new, where the list is followed. The hook it
      // is counted by is written by `viewsOf`, page or no page.
      ...(calls.followed === undefined
        ? {}
        : {
            followed: {
              call: calls.followed,
              from: `./${followBinding(resource.name).module}`,
              hook: followBinding(resource.name).hook,
              following: followBinding(resource.name).following,
              ...(changeField(resource) === undefined
                ? {}
                : { change: changeField(resource)?.name ?? "" }),
            },
          }),
      ...(byRecord === undefined ? {} : { byRecord }),
      // Under its URL segment, which no two resources of a project share.
      ...(data === undefined
        ? {}
        : { data: { library: data.library, slug: resource.slug, writes: writingCalls(calls) } }),
      ...(related.length === 0 ? {} : { related: { fields: related, limit: MAX_LIMIT } }),
      // An Export button, where the client can ask for the list as a file: the
      // file is named as the routes name it, and what is said of one that holds
      // fewer records than the list has says what they are.
      ...(calls.exported === undefined
        ? {}
        : {
            exported: {
              call: calls.exported,
              filename: csvFilename(resource),
              plural: spoken(resource.plural).toLowerCase(),
            },
          }),
      // An Import button, where the client can send the create a file of
      // records (the page draws it only where it creates): what is said of
      // how many were stored says what they are, and a file the routes would
      // not read is not sent.
      ...(calls.imported === undefined
        ? {}
        : {
            imported: {
              call: calls.imported,
              plural: spoken(resource.plural).toLowerCase(),
              limit: MAX_CSV_BYTES,
            },
          }),
      // A control for each field the routes narrow a list by that a person
      // would type or pick a value for. The routes decide the first half of
      // that and the kit-neutral page the second; a field that fails either
      // has no control, and the list can still be narrowed by it by whoever
      // calls the client themselves.
      ...(calls.filter === undefined
        ? {}
        : {
            filter: {
              type: calls.filter.type,
              from: `./${calls.filter.module}`,
              fields: filterFields(resource).flatMap(({ name, kind }) => {
                const field = resource.fields.find((candidate) => fieldName(candidate) === name);
                // A box somebody types text into asks for the records whose
                // text contains it, where the routes can be asked that
                // (`containsFields`): nobody types a whole title to find one.
                const contains = containsFields(resource).find(
                  (searched) => searched.name === name,
                )?.parameter;
                // Asked after that, because it is what gives a long text its
                // box: a paragraph is looked in, and never asked for whole.
                const control =
                  field === undefined
                    ? undefined
                    : listFilterControl(field, contains !== undefined);
                // One that points at a record is picked by what that one is called,
                // and the key is what is asked for, whole: "contains" is for a text
                // somebody knows part of.
                const points = related.find((one) => one.field === name);

                return field === undefined ||
                  control === undefined ||
                  (kind === "uuid" && points === undefined)
                  ? []
                  : [
                      {
                        name,
                        kind: PAGE_FILTER_KINDS[kind],
                        label: field.label,
                        control,
                        ...(points === undefined
                          ? contains === undefined
                            ? {}
                            : { contains }
                          : { pick: { noun: points.to.noun, typed: kind !== "uuid" } }),
                      },
                    ];
              }),
              rules: FILTER_RULES,
              ...(ranged.length === 0 ? {} : { ranges: ranged }),
            },
          }),
      // An order, where the table that was written has a heading to ask for
      // one with. A page round a table with none would hold what the list is
      // in order of and have nothing that could ever change it.
      ...(calls.sort === undefined || listTable.sorts.length === 0
        ? {}
        : { sort: { type: calls.sort.type, from: `./${calls.sort.module}` } }),
      // Of the same fields the table is, the server's own among them, and
      // typed as the table's rows are: it is handed one of them.
      details: {
        fields: resource.fields,
        key: resource.key.name,
        record: { type: client.recordType, from: `./${client.module}`, wire: true },
        ...(layout === undefined
          ? {}
          : {
              sections: layout.sections.map((section) => ({
                ...(section.title === undefined ? {} : { title: section.title }),
                fields: section.fields,
              })),
            }),
        ...(shown === undefined ? {} : { shown }),
        ...(hideBlank ? { hideBlank } : {}),
      },
      // A page for one record, where the client can ask for one.
      ...(calls.methods.read === undefined
        ? {}
        : {
            record: {
              key: resource.key.type,
              read: calls.methods.read,
              ...(moved === undefined ? {} : { moves: moved }),
              ...(holds ? { under: true as const } : {}),
            },
          }),
      ...(form === undefined
        ? {}
        : {
            form: {
              component: form.componentName,
              from: `./${form.folder}`,
              ...form.names,
              // The one field it is given is the record's state: the page
              // knows what a new record starts as, so it still creates.
              ...(form.names.given !== undefined &&
              moved !== undefined &&
              resource.moves !== undefined &&
              given.length > 0 &&
              unknown.length === 0
                ? {
                    given: {
                      ...form.names.given,
                      start: { field: moved.field, word: resource.moves.start },
                    },
                  }
                : {}),
              // Or all but one, and that one is the record the list may be under:
              // there the page creates, and nowhere else.
              ...(form.names.given !== undefined && givenUnder !== undefined
                ? {
                    given: {
                      ...form.names.given,
                      under: {
                        field: givenUnder,
                        ...(moved !== undefined &&
                        resource.moves !== undefined &&
                        given.includes(moved.field)
                          ? { start: { field: moved.field, word: resource.moves.start } }
                          : {}),
                      },
                    },
                  }
                : {}),
              ...(widest === 1 ? {} : { columns: widest }),
            },
          }),
    },
    target,
  );

  if (paged.kind === "failed") return paged;

  // A page that has the form and no New has it for one reason: the form is
  // given fields a page of the whole list cannot know the values of.
  const withheld = form !== undefined && unknown.length > 0 && calls.methods.create !== undefined;
  const lacking = [
    ...(calls.methods.create !== undefined && !paged.value.can.create && !withheld ? ["New"] : []),
    ...(calls.methods.update !== undefined && !paged.value.can.edit ? ["Edit"] : []),
  ];

  return ok(paged.value, [
    // What the page said while it was made is said by the run: which of a
    // record's fields its own component does not show. Left behind here, it
    // was in that file's comment and nowhere a person running the command
    // would see it, which is the quiet omission the remark exists to prevent.
    ...paged.diagnostics,
    ...(withheld
      ? [
          {
            severity: "info" as const,
            code: "emit/capability-unsupported" as const,
            message: `${paged.value.componentName} was written with no New${calls.imported === undefined ? "" : " or Import"} button: ${listed(unknown)} ${unknown.length === 1 ? "is" : "are"} given to ${form.componentName} by the screen that draws it, and a page of the whole list has no value to give. ${
              givenUnder === undefined && (unknown.length > 1 || !streamedBy.includes(parent ?? ""))
                ? `Draw ${form.componentName} on a screen that knows ${unknown.length === 1 ? "it" : "them"}.`
                : givenUnder === undefined
                  ? "The form is there where they are drawn as a stream under the record they point at."
                  : "The button is there where the list is drawn under the record it points at."
            }`,
          },
        ]
      : []),
    ...(lacking.length === 0
      ? []
      : [
          {
            severity: "warning" as const,
            code: "emit/capability-unsupported" as const,
            message: `${paged.value.componentName} was written with no ${lacking.join(" or ")} button: ${lacking.length === 1 ? "that opens" : "those open"} the resource's form, and none was asked for. ${inProject ? `Set "state" under "web" in ${CONFIG_FILE}` : "Pass --state"} as well to have ${lacking.length === 1 ? "it" : "them"}.`,
          },
        ]),
  ]);
};

/**
 * The records of a resource as a stream, under the record each of `streamedBy` points
 * at: written beside the page, for the page of that record to draw.
 *
 * The form goes under it exactly where a list there would have New: where it is given
 * nothing but the record they are of and the word a new one starts as, or is given
 * nothing and asks. One that is given more is for a screen that knows the rest.
 */
const streamOf = (
  resource: Resource,
  client: Emitted["client"],
  form: GeneratedForm | undefined,
  target: ViewTarget,
  related: readonly ListPageRelated[],
  given: readonly string[],
  // The fields a record read on its own shows, where a layout chose them.
  shown: readonly string[] | undefined,
  queries: GeneratedListPage["queries"],
  streamedBy: readonly string[],
): Readonly<{
  outcome: Outcome<GeneratedStream>;
  /** The fields it takes another resource for. */
  related: readonly string[];
  creator?: string;
}> => {
  const calls = client?.calls;
  const list = calls?.methods.list;
  const stamp = ownOrderFields(resource)[0]?.name;

  if (
    client?.recordType === undefined ||
    calls?.followed === undefined ||
    list === undefined ||
    stamp === undefined
  ) {
    // Asked of a list that is followed (`underProblems`), so this is a client adapter
    // that does not say what its methods answer.
    return {
      outcome: failed([
        {
          severity: "error",
          code: "emit/capability-unsupported",
          message: `${resource.name} cannot be drawn as a stream: its client does not say what it answers a list with, or how one is followed.`,
        },
      ]),
      related: [],
    };
  }

  const state =
    resource.moves !== undefined && given.includes(resource.moves.field)
      ? { field: resource.moves.field, word: resource.moves.start }
      : undefined;
  const others = given.filter((name) => name !== state?.field);
  const [parent] = others;
  const makes =
    form !== undefined &&
    calls.methods.create !== undefined &&
    (others.length === 0 ||
      (others.length === 1 && parent !== undefined && streamedBy.includes(parent)));
  const asked = inputFields(resource)
    .map(fieldName)
    .filter((name) => !given.includes(name));
  const creator = resource.fields.find((field) => field.caller === "creator");
  const change = changeField(resource)?.name;
  const says = streamFields({
    fields: resource.fields,
    key: resource.key.name,
    stamp,
    ...(change === undefined ? {} : { change }),
    ...(creator === undefined ? {} : { creator: fieldName(creator) }),
    by: streamedBy,
    ...(shown === undefined ? {} : { shown }),
  });
  // Asked about only where it is shown, or picked in the form that is there.
  const pointing = related.filter(({ field, picked }) => says.includes(field) || (makes && picked));
  const binding = followBinding(resource.name);

  return {
    related: pointing.map(({ field }) => field),
    ...(creator === undefined ? {} : { creator: fieldName(creator) }),
    outcome: streamFrom(
      {
        name: resource.name,
        title: spoken(resource.plural),
        noun: spoken(resource.name).toLowerCase(),
        plural: spoken(resource.plural).toLowerCase(),
        key: resource.key.name,
        stamp,
        ...(change === undefined ? {} : { change }),
        ...(creator === undefined ? {} : { creator: fieldName(creator) }),
        fields: resource.fields,
        ...(shown === undefined ? {} : { shown }),
        client: {
          from: `./${client.module}`,
          type: calls.clientType,
          record: client.recordType,
          list,
          follow: calls.followed,
          ...(makes && calls.methods.create !== undefined ? { create: calls.methods.create } : {}),
        },
        followed: {
          from: `./${binding.module}`,
          hook: binding.hook,
          following: binding.following,
        },
        by: streamedBy.map((field) => ({
          field,
          key:
            resource.references.find((reference) => reference.field === field)?.to.key.type ===
            "integer"
              ? ("number" as const)
              : ("string" as const),
          ...(makes && asked.includes(field) ? { asked: true as const } : {}),
        })),
        ...(form === undefined || !makes
          ? {}
          : {
              form: {
                component: form.componentName,
                from: `./${form.folder}`,
                hook: form.names.hook,
                initial: form.names.initial,
                dataType: form.names.dataType,
                ...(form.names.given === undefined
                  ? {}
                  : {
                      given: {
                        type: form.names.given.type,
                        ...(parent === undefined ? {} : { field: parent }),
                        ...(state === undefined ? {} : { start: state }),
                      },
                    }),
              },
            }),
        ...(pointing.length === 0 ? {} : { related: { fields: pointing, limit: MAX_LIMIT } }),
        ...(queries?.heard === undefined
          ? {}
          : {
              data: {
                from: `./${queries.module}`,
                heard: queries.heard,
                ...(queries.writes === undefined ? {} : { writes: queries.writes }),
              },
            }),
      },
      target,
    ),
  };
};

/**
 * What turns the client's answer into the form's outcome, for a screen of the
 * app's own that draws the form.
 *
 * In a project only, and in every one with a form and something to save it
 * by. A resource written on its own is a page or a form to start from, and
 * the files of one are as they were.
 */
const outcomeFor = (
  resource: Resource,
  client: Emitted["client"],
  form: GeneratedForm | undefined,
  inProject: boolean,
): EmittedOutcome | undefined => {
  const calls = client?.calls;
  const { create, update } = calls?.methods ?? {};

  return form === undefined ||
    client === undefined ||
    calls === undefined ||
    (create === undefined && update === undefined) ||
    !inProject
    ? undefined
    : emitOutcome({
        name: resource.name,
        noun: spoken(resource.name).toLowerCase(),
        client: {
          from: `./${client.module}`,
          type: calls.clientType,
          ...(create === undefined ? {} : { create }),
          ...(update === undefined ? {} : { update }),
        },
      });
};

/**
 * The hook that follows the resource's list, where that is followed and there
 * is anything to draw it with. Written for a project with a web side and not
 * only for a page: the screens a followed list is asked for are most often the
 * project's own (a conversation, a queue), and have no generated page.
 */
const followFor = (
  resource: Resource,
  client: Emitted["client"],
  // The module of hooks the pages read through, where there is a cache.
  queries: GeneratedListPage["queries"],
): GeneratedFile | undefined => {
  const calls = client?.calls;
  const list = calls?.methods.list;
  const stamp = ownOrderFields(resource)[0]?.name;
  const since = rangeFields(resource).find((range) => range.name === stamp)?.from;

  return client?.recordType === undefined ||
    calls?.followed === undefined ||
    calls.filter === undefined ||
    list === undefined ||
    stamp === undefined ||
    since === undefined
    ? undefined
    : emitFollow({
        name: resource.name,
        noun: spoken(resource.name).toLowerCase(),
        plural: spoken(resource.plural).toLowerCase(),
        key: resource.key.name,
        stamp: { name: stamp, from: since },
        ...(changeField(resource) === undefined
          ? {}
          : { change: changeField(resource)?.name ?? "" }),
        late: FOLLOW.late,
        sent: FOLLOW.sent,
        client: {
          from: `./${client.module}`,
          type: calls.clientType,
          record: client.recordType,
          list,
          follow: calls.followed,
        },
        filter: { type: calls.filter.type, from: `./${calls.filter.module}` },
        ...(queries?.heard === undefined
          ? {}
          : { data: { from: `./${queries.module}`, hook: queries.heard } }),
      });
};

/**
 * What is drawn with a client, of what a request asks for: the form, the
 * table and the page, and what a result says of each.
 */
type Views = Readonly<{
  /** Paths relative to the folder the client is in. No header yet. */
  files: readonly GeneratedFile[];
  described: Pick<GeneratedResource, "form" | "listTable" | "listPage" | "mapped">;
}>;

/** What the map of an app's resources says of one, as far as the resource knows. */
const mappedOf = (
  resource: Resource,
  client: Emitted["client"],
  form: GeneratedForm | undefined,
  given: readonly string[],
  outcome: EmittedOutcome | undefined,
  listPage: GeneratedListPage | undefined,
): MappedResource | undefined => {
  const calls = client?.calls;
  const create = calls?.methods.create;
  const component = (name: string) => ({ from: name, name });

  return client === undefined || calls === undefined
    ? undefined
    : {
        name: resource.name,
        title: spoken(resource.plural),
        key: resource.key.name,
        followed: resource.followed === true,
        given,
        references: resource.references.map(({ field, to }) => ({ field, to: to.name })),
        client: {
          from: client.module,
          factory: calls.factory,
          ...(client.recordType === undefined ? {} : { record: client.recordType }),
          ...(create === undefined ? {} : { create: { name: create.name, done: create.done } }),
        },
        ...(form === undefined
          ? {}
          : {
              form: { from: form.folder, component: form.componentName, hook: form.names.hook },
            }),
        ...(outcome === undefined ? {} : { outcome: { from: outcome.module, name: outcome.name } }),
        ...(listPage === undefined ? {} : { listPage: component(listPage.componentName) }),
        ...(listPage?.details === undefined
          ? {}
          : { details: component(listPage.details.componentName) }),
        ...(listPage?.record === undefined
          ? {}
          : { recordPage: component(listPage.record.componentName) }),
      };
};

/** `record.author`, or `record["made-by"]` where the name is not one a dot can be put before. */
const onRecord = (field: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(field) ? `record.${field}` : `record[${tsString(field)}]`;

/**
 * Whether a record is the viewer's to change and to delete, for the pages, or
 * nothing where no rule of the resource's says that turns on the record.
 *
 * Read off what the handlers are written from (`keptOf`) and spelled by what
 * spells it there (`ownHolds`), so that a page and the service cannot come to
 * two answers about one record. The page's is only ever a button left out.
 *
 * Every rule a write can have is a field of the record's own: one that goes
 * through another record is refused for a write (`write-through`). So there
 * is no write rule a page cannot answer, and it answers for the record as it
 * was read. Where that has changed since, a button may be missing, or may be
 * there and be refused, until the list is read again. Whether what an edit
 * points at is the viewer's to see it cannot know at all: there it offers the
 * button, and the service answers.
 */
const theirsOf = (
  resource: Resource,
  records: RecordScopes | undefined,
): NonNullable<AppPageInput["theirs"]> | undefined => {
  const kept = keptOf(resource, records);
  const asked = {
    ...(kept?.update === undefined ? {} : { update: ownHolds(kept.update, onRecord, "subject") }),
    ...(kept?.delete === undefined ? {} : { delete: ownHolds(kept.delete, onRecord, "subject") }),
  };

  return asked.update === undefined && asked.delete === undefined ? undefined : asked;
};

/**
 * The views of a resource, written beside what was emitted for them.
 *
 * Handed that as it came out (`Emitted`) and not told which it was: a whole
 * server side, or the web side of routes in another language. A form asks the
 * input validator where it is told one is, and a table is typed by the client
 * it is told of. That is what makes the views of a Rust resource the files a
 * TypeScript one has, and not files that resemble them.
 *
 * The diagnostics are the views' own. The caller holds what was said before
 * them, and puts these after it whichever way this comes out.
 */
const viewsOf = (
  request: Pick<
    ResourceRequest,
    | "form"
    | "listTable"
    | "listPage"
    | "data"
    | "project"
    | "layout"
    | "listedBy"
    | "streamedBy"
    | "web"
  >,
  resource: Resource,
  described: FormIR,
  emitted: Emitted,
  // The record rules its routes were written with, where the project has any.
  records?: RecordScopes,
): Outcome<Views> => {
  const theirs = theirsOf(resource, records);
  const byRecord: ByRecord | undefined =
    theirs === undefined
      ? undefined
      : {
          ...(theirs.update === undefined ? {} : { edit: true }),
          ...(theirs.delete === undefined ? {} : { remove: true }),
        };
  // A page draws the table, so asking for the page is asking for both.
  const tableTarget = request.listTable ?? request.listPage;
  // The layout, held against the resource before anything is drawn by it:
  // each half only where the thing it lays out is written. Both are asked
  // before either stops the run, so a layout wrong in its form and in its
  // list is told both.
  const asked = request.layout;
  const listedBy = request.listedBy ?? [];
  const streamedBy = request.streamedBy ?? [];
  // The field the form is given because a page moves it: the record's state,
  // where the page for one record is written with its buttons. A change of
  // it from the form would be a move made with no button, and a form filled
  // from a list's row would undo one made meanwhile. So the form draws no
  // control for it and sends back the word it was given: the record's own,
  // and for a new record the word a record starts as.
  const held =
    request.form === undefined || request.listPage === undefined
      ? undefined
      : pageMovesOf(resource, emitted.client, byRecord)?.field;
  const gives =
    asked?.given === undefined || request.form === undefined
      ? undefined
      : givenFieldsOf(asked.given, inputFields(resource), resource.fields, resource.name, asked.at);
  const sections =
    asked?.form === undefined || request.form === undefined
      ? undefined
      : formLayoutOf(
          asked.form,
          // The fields it has a control for. One it is given is in no
          // section, and is not said to have been left out of them. But the
          // state where a section names it: the record is read in the same
          // sections, and that is where the section places it.
          inputFields(resource).filter(
            (field) =>
              asked.given?.includes(fieldName(field)) !== true &&
              (fieldName(field) !== held ||
                asked.form?.some((section) => section.fields.includes(held)) === true),
          ),
          resource.fields,
          resource.name,
          asked.at,
        );
  // What a choice of columns or of details is told it leaves out. Not a field the
  // form is given: the layout names that one, so whoever wrote it knows of it, and
  // the key of the record another belongs to is left out of its list on purpose.
  const missed = inputFields(resource).filter(
    (field) => asked?.given?.includes(fieldName(field)) !== true,
  );
  const chosen =
    asked?.list === undefined || tableTarget === undefined
      ? undefined
      : listColumnsOf(asked.list, missed, resource.fields, resource.name, asked.at);
  const details =
    asked?.details === undefined || request.listPage === undefined
      ? undefined
      : detailsShownOf(
          asked.details,
          missed,
          resource.fields,
          resource.name,
          asked.at,
          asked.detailsBlank === "hide",
        );
  const noted: readonly Diagnostic[] = [
    ...(sections?.diagnostics ?? []),
    ...(gives?.diagnostics ?? []),
    ...(chosen?.diagnostics ?? []),
    ...(details?.diagnostics ?? []),
    ...(asked?.form !== undefined && request.form === undefined
      ? [layoutUnused("form", resource.name, asked.at)]
      : []),
    ...(asked?.given !== undefined && request.form === undefined
      ? [layoutUnused("given", resource.name, asked.at)]
      : []),
    ...(asked?.list !== undefined && tableTarget === undefined
      ? [layoutUnused("list", resource.name, asked.at)]
      : []),
    ...(asked?.details !== undefined && request.listPage === undefined
      ? [layoutUnused("details", resource.name, asked.at)]
      : []),
    ...(asked?.detailsBlank !== undefined && request.listPage === undefined
      ? [layoutUnused("detailsBlank", resource.name, asked.at)]
      : []),
  ];
  // What is wrong before what is only so. A field renamed in the schema and not
  // under `given` is refused there, and is for that reason a field no section
  // names: read in that order the second line explains itself, and the other
  // way round it sends somebody to the sections.
  const laid: readonly Diagnostic[] = [
    ...noted.filter(({ severity }) => severity === "error"),
    ...noted.filter(({ severity }) => severity !== "error"),
  ];

  if (
    sections?.kind === "failed" ||
    gives?.kind === "failed" ||
    chosen?.kind === "failed" ||
    details?.kind === "failed"
  ) {
    return failed(laid);
  }

  const layout = sections?.value;
  const told = gives?.value ?? [];
  const given = held === undefined || told.includes(held) ? told : [...told, held];
  const formed =
    request.form === undefined
      ? undefined
      : formOf(
          resource,
          described,
          emitted.input,
          request.form,
          // The form has no control for the state, wherever a section puts it.
          layout === undefined || held === undefined ? layout : withoutField(layout, held),
          given,
        );

  if (formed?.kind === "failed") return failed([...laid, ...formed.diagnostics]);

  const form = formed?.value;
  // Only in a project with a page: see `relatedOf`. And only a field
  // something on the page shows or picks: with the columns and the details
  // both chosen and a field in neither, the page would ask another resource
  // about it and have nowhere to say what it was told.
  const related =
    request.project === true && request.listPage !== undefined
      ? relatedOf(resource, given).filter(
          ({ field, picked }) =>
            picked ||
            // Or the list is narrowed by it, over the table.
            filterFields(resource).some(({ name }) => name === field) ||
            chosen?.value.includes(field) !== false ||
            details?.value.includes(field) !== false,
        )
      : [];
  const tabled =
    tableTarget === undefined
      ? undefined
      : listTableOf(
          resource,
          emitted.client,
          tableTarget,
          related,
          chosen?.value,
          byRecord,
          // Only where the page is written too: a table alone is drawn by a
          // screen of the project's own, which hands it the rows it has.
          request.data !== undefined && request.listPage !== undefined,
          request.listPage === undefined ? [] : listedBy,
        );

  if (tabled?.kind === "failed") {
    return failed([...laid, ...(formed?.diagnostics ?? []), ...tabled.diagnostics]);
  }

  const listTable = tabled?.value;
  const paged =
    request.listPage === undefined || listTable === undefined
      ? undefined
      : listPageOf(
          resource,
          emitted.client,
          listTable,
          form,
          request.listPage,
          request.project === true,
          related,
          layout,
          given,
          details?.value,
          asked?.detailsBlank === "hide",
          byRecord,
          request.data,
          listedBy,
          streamedBy,
          asked?.under !== undefined,
        );

  if (paged?.kind === "failed") {
    return failed([
      ...laid,
      ...(formed?.diagnostics ?? []),
      ...(tabled?.diagnostics ?? []),
      ...paged.diagnostics,
    ]);
  }

  const listPage = paged?.value;
  const follow =
    request.web === true || request.listPage !== undefined
      ? followFor(resource, emitted.client, listPage?.queries)
      : undefined;
  const streamed =
    listPage === undefined ||
    request.listPage === undefined ||
    streamedBy.length === 0 ||
    // Refused where the project names it so (`underProblems`), and said there.
    follow === undefined
      ? undefined
      : streamOf(
          resource,
          emitted.client,
          form,
          request.listPage,
          related,
          given,
          details?.value,
          listPage.queries,
          streamedBy,
        );

  if (streamed?.outcome.kind === "failed") {
    return failed([...laid, ...streamed.outcome.diagnostics]);
  }

  const stream = streamed?.outcome.value;
  // What a kit that is copied in has to have for the two of them, each once.
  const copied = [
    ...new Set([...(listPage?.copyIn?.components ?? []), ...(stream?.copyIn?.components ?? [])]),
  ];
  const outcome = outcomeFor(resource, emitted.client, form, request.project === true);
  const mapped = mappedOf(resource, emitted.client, form, given, outcome, listPage);

  return ok(
    {
      files: [
        ...(outcome === undefined ? [] : [outcome.file]),
        ...(follow === undefined ? [] : [follow]),
        // Beside the client it imports its row type from. One file, so no folder.
        ...(listTable === undefined ? [] : [listTable.file]),
        // Beside the table it draws, and for the same reason beside the client.
        ...(listPage?.files ?? []),
        ...(stream?.files ?? []),
        // In a folder of its own: a form has a `schema` and an `index` too.
        ...(form === undefined
          ? []
          : form.files.map((file) => ({ ...file, path: `${form.folder}/${file.path}` }))),
      ],
      described: {
        ...(mapped === undefined ? {} : { mapped }),
        ...(form === undefined
          ? {}
          : {
              form: {
                componentName: form.componentName,
                folder: form.folder,
                ...(form.copyIn === undefined ? {} : { copyIn: form.copyIn }),
              },
            }),
        ...(listTable === undefined
          ? {}
          : {
              listTable: {
                componentName: listTable.componentName,
                file: listTable.file.path,
                ...(listTable.copyIn === undefined ? {} : { copyIn: listTable.copyIn }),
              },
            }),
        ...(listPage === undefined
          ? {}
          : {
              listPage: {
                componentName: listPage.componentName,
                files: [...listPage.files, ...(stream?.files ?? [])].map((file) => file.path),
                title: spoken(resource.plural),
                can: listPage.can,
                ...(listPage.createsUnder === undefined
                  ? {}
                  : { createsUnder: listPage.createsUnder }),
                ...(listPage.queries === undefined ? {} : { queries: listPage.queries }),
                // A page was written, so there is a client that says what it
                // is called by: `listPageOf` refuses one that does not.
                client: {
                  module: emitted.client?.module ?? "",
                  factory: emitted.client?.calls?.factory ?? "",
                  record: emitted.client?.recordType ?? "",
                },
                ...(theirs === undefined ? {} : { theirs }),
                ...(follow === undefined ? {} : { followed: true as const }),
                ...(stream === undefined || streamed === undefined
                  ? {}
                  : {
                      stream: {
                        componentName: stream.componentName,
                        related: streamed.related,
                        ...(stream.creates ? { create: true as const } : {}),
                        ...(streamed.creator === undefined ? {} : { me: true as const }),
                      },
                    }),
                ...(listPage.record === undefined
                  ? {}
                  : {
                      record: {
                        componentName: listPage.record.componentName,
                        key: resource.key.name,
                        related: listPage.record.related,
                        ...(listPage.record.moves === undefined ? {} : { moves: true as const }),
                        ...(asked?.under === undefined ? {} : { under: asked.under }),
                      },
                    }),
                ...(listPage.copyIn === undefined && stream?.copyIn === undefined
                  ? {}
                  : { copyIn: { components: copied } }),
                related: listPage.related
                  ? related.map(({ field }) => ({
                      field,
                      to:
                        resource.references.find((reference) => reference.field === field)?.to
                          .name ?? "",
                    }))
                  : [],
              },
            }),
      },
    },
    [
      ...laid,
      ...(formed?.diagnostics ?? []),
      ...(tabled?.diagnostics ?? []),
      ...(paged?.diagnostics ?? []),
    ],
  );
};

/**
 * Whether a request asks for anything a browser is sent: a client, or
 * something drawn with one. Beside TypeScript routes nothing turns on it, as
 * all of that is written into the one folder. Beside routes in another
 * language it is the question of whether there is a web side to place.
 */
const asksForWeb = (
  request: Pick<ResourceRequest, "server" | "form" | "listTable" | "listPage">,
): boolean =>
  request.server.client !== undefined ||
  request.form !== undefined ||
  request.listTable !== undefined ||
  request.listPage !== undefined;

/**
 * The web side of a resource whose routes are somebody else's: what a client
 * asked for with no API beside it is. The same files a Rust project's web
 * side is, with a client written to the routes the schema's document describes.
 */
const generateCalled = (
  request: ResourceRequest,
  ingested: IngestedSchema,
): Outcome<GeneratedResource> => {
  const refuse = (message: string): Outcome<never> =>
    failed([{ severity: "error", code: "schema/no-routes", message, source: request.schemaPath }]);
  const read = ingested.routes;

  if (read === undefined || read.kind === "none") {
    return refuse(
      `A client asked for with no "api" calls the routes the schema's own OpenAPI document describes, and there are none to call for "${legible(ingested.form.name)}". ${
        read === undefined ? "A Zod schema describes no routes." : read.message
      } For routes of this project's own, choose an API (${apiFrameworkIds.join(", ")}).`,
    );
  }

  const { routes, passedOver } = read;
  const offered = allOperations.filter((operation) => routes[operation] !== undefined);
  const reasons = [...passedOver];
  const absent = (request.operations ?? []).filter((operation) => !offered.includes(operation));
  const because = reasons.length === 0 ? "" : ` ${reasons.join(". ")}.`;

  if (offered.length === 0) return refuse(`None of the operations can be called.${because}`);
  if (absent.length > 0) {
    return refuse(
      `The document has no ${absent.join(", ")} for "${legible(ingested.form.name)}" that can be called.${because}`,
    );
  }

  const accepts = routes.accepts;
  const form: FormIR = {
    ...ingested.form,
    // What no body holds, the API fills. Said as the schema would say it, so
    // that everything after this has one way of asking.
    fields: ingested.form.fields.map((field) =>
      accepts === undefined || accepts.includes(fieldName(field))
        ? field
        : { ...field, readOnly: true },
    ),
  };
  const derived = resourceFromForm(form, {
    ...(request.key === undefined ? {} : { key: request.key }),
    ...(request.plural === undefined ? {} : { plural: request.plural }),
    ...(request.label === undefined ? {} : { label: request.label }),
    ...(request.others === undefined ? {} : { others: request.others }),
    ...(request.referrers === undefined ? {} : { referrers: request.referrers }),
    operations: request.operations ?? offered,
    heldElsewhere: true,
  });

  if (derived.kind === "failed") return failed(derived.diagnostics);

  const resource = derived.value;
  const client =
    request.server.client === undefined ? undefined : clientAdapters[request.server.client];
  const emitted = emitBrowsed(
    resource,
    { ...ingested, form },
    join(request.outDir, resource.slug),
    client,
    undefined,
    routes,
  );
  const views = viewsOf(
    // A project asks for forms and pages once, for all of its resources. One
    // whose API has no list, or takes no writes, has no use for the one or the other.
    request.project === true ? usable(request, resource) : request,
    resource,
    form,
    emitted,
  );
  const said: readonly Diagnostic[] = [
    ...derived.diagnostics,
    ...reasons.map((reason) => ({
      severity: "info" as const,
      code: "schema/route-passed-over" as const,
      message: `Not called: ${reason}.`,
      source: request.schemaPath,
    })),
    ...emitted.diagnostics,
    ...views.diagnostics,
  ];

  return views.kind === "failed" || hasErrors(said)
    ? failed(said)
    : ok(
        {
          name: resource.name,
          folder: resource.slug,
          files: [...emitted.files, ...views.value.files].map((file) => withHeader(file)),
          called: { path: routes.collection },
          ...views.value.described,
        },
        said,
      );
};

const usable = (
  request: ResourceRequest,
  resource: Resource,
): Pick<
  ResourceRequest,
  "form" | "listTable" | "listPage" | "data" | "project" | "layout" | "listedBy" | "streamedBy"
> => ({
  project: true,
  ...(request.listedBy === undefined ? {} : { listedBy: request.listedBy }),
  ...(request.streamedBy === undefined ? {} : { streamedBy: request.streamedBy }),
  ...(request.layout === undefined ? {} : { layout: request.layout }),
  ...(request.data === undefined ? {} : { data: request.data }),
  ...(request.form === undefined || !(supports(resource, "create") || supports(resource, "update"))
    ? {}
    : { form: request.form }),
  ...(supports(resource, "list")
    ? {
        ...(request.listTable === undefined ? {} : { listTable: request.listTable }),
        ...(request.listPage === undefined ? {} : { listPage: request.listPage }),
      }
    : {}),
});

/**
 * The options a request reads its schema as a resource with, apart from what
 * the other resources are: the one list of them, so that every reading of
 * one schema before it is generated is the reading it is generated from.
 */
const readingOf = (
  request: Pick<ResourceRequest, "key" | "plural" | "server" | "label" | "operations">,
): Pick<
  Parameters<typeof resourceFromForm>[1] & object,
  "key" | "plural" | "label" | "operations" | "heldElsewhere"
> => ({
  ...(request.key === undefined ? {} : { key: request.key }),
  ...(request.plural === undefined ? {} : { plural: request.plural }),
  ...(request.label === undefined ? {} : { label: request.label }),
  ...(request.operations === undefined ? {} : { operations: request.operations }),
  // As `generateCalled` reads it: an API formation did not write mints
  // whatever keys it likes.
  ...(request.server.client !== undefined && request.server.api === undefined
    ? { heldElsewhere: true }
    : {}),
});

/**
 * A request's schema read as the resource it will be generated as, once every
 * resource of the project is known and before any is generated. Nothing where
 * the schema reads as no resource, or points at what is not there: generating
 * it says so.
 *
 * Whole, and not only what points at it (`knownAs`): a rule about which
 * records a caller is given may go through a field that points at another
 * resource, and what is generated for it then needs that resource's own
 * fields, which is where its table's columns are named from.
 */
export const readAs = (
  request: Pick<ResourceRequest, "key" | "plural" | "server" | "label" | "operations">,
  ingested: Outcome<IngestedSchema>,
  others: readonly ReferenceTarget[],
): Resource | undefined => {
  if (ingested.kind === "failed") return undefined;

  const read = resourceFromForm(ingested.value.form, { ...readingOf(request), others });

  return read.kind === "failed" ? undefined : read.value;
};

/**
 * What a resource is to another one's field that points at it, known from its
 * schema and what was asked of it, before anything is generated. Nothing
 * where the schema reads as no resource: generating it says why.
 */
export const knownAs = (
  request: Pick<ResourceRequest, "key" | "plural" | "server" | "label" | "operations">,
  ingested: Outcome<IngestedSchema>,
): readonly ReferenceTarget[] =>
  ingested.kind === "failed" ? [] : targetFromForm(ingested.value.form, readingOf(request));

/**
 * The fields of a resource that point at a record, as the resources pointed
 * at are told of them: read from its schema once every resource is known, and
 * before any is generated. None where the schema reads as no resource, or
 * points at what is not there: generating it says so.
 */
export const pointingFrom = (
  request: Pick<ResourceRequest, "key" | "plural" | "server" | "label" | "operations">,
  ingested: Outcome<IngestedSchema>,
  others: readonly ReferenceTarget[],
): ReturnType<typeof referrersAmong> => {
  const read = readAs(request, ingested, others);

  return read === undefined ? [] : referrersAmong([read]);
};

export const generateResource = async (
  request: ResourceRequest,
): Promise<Outcome<GeneratedResource>> => {
  const ingested = request.ingested ?? (await ingestSchema(request));

  if (ingested.kind === "failed") return ingested;

  // A list is followed over a route, and only one of formation's own answers
  // that way: a client of somebody else's API would ask for what no document
  // it was written from says is there.
  if (request.follow === true && request.server.api === undefined) {
    return failed([
      ...ingested.diagnostics,
      {
        severity: "error",
        code: "resource/follow-unusable",
        message: `"follow" is set for "${legible(ingested.value.form.name)}", and this project generates no routes to follow it over. Set "api" under "server" to hono, express, fastify or axum, or leave "follow" out.`,
      },
    ]);
  }

  if (request.server.client !== undefined && request.server.api === undefined) {
    const called = generateCalled(request, ingested.value);
    const said = [...ingested.diagnostics, ...called.diagnostics];

    return called.kind === "failed" ? failed(said) : ok(called.value, said);
  }

  const derived = resourceFromForm(ingested.value.form, {
    ...(request.key === undefined ? {} : { key: request.key }),
    ...(request.plural === undefined ? {} : { plural: request.plural }),
    ...(request.label === undefined ? {} : { label: request.label }),
    ...(request.operations === undefined ? {} : { operations: request.operations }),
    ...(request.others === undefined ? {} : { others: request.others }),
    ...(request.referrers === undefined ? {} : { referrers: request.referrers }),
    ...(request.follow === undefined ? {} : { follow: request.follow }),
    ...(request.wake === undefined ? {} : { wake: request.wake }),
  });

  if (derived.kind === "failed") {
    return failed([...ingested.diagnostics, ...derived.diagnostics]);
  }

  const resource = derived.value;
  const guarded = guardOf(request.guard, resource);

  if (guarded.kind === "refused") {
    return failed([...ingested.diagnostics, ...derived.diagnostics, ...guarded.diagnostics]);
  }

  const whole = request.server.api === undefined ? undefined : resourceEmitters[request.server.api];
  const client =
    request.server.client === undefined ? undefined : clientAdapters[request.server.client];
  const unknown = callerUnknown(resource, request, guarded.guard);

  if (unknown.length > 0) {
    return failed([
      ...ingested.diagnostics,
      ...derived.diagnostics,
      ...guarded.diagnostics,
      ...unknown,
    ]);
  }

  const java = request.server.api === undefined ? undefined : javaEmitters[request.server.api];

  if (java !== undefined) {
    const { guard } = guarded;
    const emitted = java({
      resource,
      schemaOrigin: ingested.value.origin,
      // Left out only where somebody calls this and not the CLI, and refused there as no package.
      basePackage: request.basePackage ?? "",
      ...(request.server.database === "postgres" ? { database: "postgres" } : {}),
      ...(request.audited === undefined ? {} : { audit: request.audited }),
      ...(guard === undefined
        ? {}
        : { access: { access: guard.access, challenge: guard.challenge } }),
      ...(guard?.records === undefined ? {} : { records: guard.records }),
    });
    const said = [
      ...ingested.diagnostics,
      ...derived.diagnostics,
      ...guarded.diagnostics,
      ...emitted.diagnostics,
      // Nothing below this branch is reached, and what is said of a layout
      // nothing uses is said there.
      ...(request.layout === undefined ? [] : [javaLayoutUnused(resource.name, request.layout.at)]),
    ];

    return hasErrors(said)
      ? failed(said)
      : ok(
          {
            name: resource.name,
            folder: resource.slug,
            files: headedJava(emitted.files),
            java: { resource, ...(guard === undefined ? {} : { guard }) },
            ...(request.openapi === true
              ? { components: componentNames(resource, serverNames(resource)) }
              : {}),
            ...(request.server.database === "postgres"
              ? { table: tableDefinition(resource), indexes: indexNames(resource) }
              : {}),
          },
          said,
        );
  }

  if (whole !== undefined) {
    // Who a caller is, is said once for the whole project, by its app module:
    // a Rust type is its name, and every resource has to mean the same one.
    // Rules with no app module to say it in have nothing to be written in, and
    // a service with rules in its config and none in its code is the one
    // outcome to rule out.
    const unguarded: readonly Diagnostic[] =
      guarded.guard === undefined || request.appModule !== undefined
        ? []
        : [
            {
              severity: "error",
              code: "emit/capability-unsupported",
              message: `Access rules for --api ${request.server.api ?? ""} are written against the project's app module, which says who a caller is, and this project has none: set "app" under "server" in formation.config.json.`,
            },
          ];
    const browsed = asksForWeb(request);
    // A client, a form, a table and a page are TypeScript, and the folder
    // this resource is written into is a module of another language. They
    // are written, into a folder of their own, once the run says where. One
    // refusal for all four, so a run that asked for a page and a form is not
    // told twice; and a refusal, where a client used to be left out and the
    // run called a success, because what was asked for and not written is
    // found out later by whoever goes to import it.
    const unplaced: readonly Diagnostic[] =
      !browsed || request.webOutDir !== undefined
        ? []
        : [
            {
              severity: "error",
              code: "emit/capability-unsupported",
              message: `--api ${request.server.api ?? ""} writes a resource's routes in another language, and the TypeScript that calls them (a client, a form, a table, a page) is not written into that folder: pass --web-out to say where it goes.`,
            },
          ];
    const unadapted: readonly Diagnostic[] =
      request.server.client !== undefined && client === undefined
        ? [missingAdapter("client", request.server.client)]
        : [];
    const written: WrittenWith = {
      resource,
      ...(request.logs === undefined ? {} : { logs: request.logs }),
      ...(request.audited === undefined ? {} : { audited: request.audited }),
      // Only to be refused, for now, in the emitter's own words.
      ...(guarded.guard?.records === undefined ? {} : { records: guarded.guard.records }),
      ...(request.appModule === undefined ? {} : { audit: { from: request.appModule } }),
      ...(request.appModule === undefined || guarded.guard === undefined
        ? {}
        : {
            access: {
              from: request.appModule,
              challenge: guarded.guard.challenge,
              access: guarded.guard.access,
            },
          }),
    };
    const emitted = whole({
      ...written,
      schemaOrigin: ingested.value.origin,
      // The registry has already refused a database this language has no
      // repository for, so one that is here is one the emitter writes.
      ...(request.server.database === "postgres" ? { database: "postgres" } : {}),
      ...(request.project === true ? { library: true } : {}),
      // Worked out here and written down, where a TypeScript resource asks its
      // validators when it is called: another language has none to ask.
      ...(request.openapi === true ? { openapi: true } : {}),
    });
    const diagnostics = [
      ...ingested.diagnostics,
      ...derived.diagnostics,
      ...unguarded,
      ...unplaced,
      ...unadapted,
      ...guarded.diagnostics,
      ...emitted.diagnostics,
    ];

    if (hasErrors(diagnostics)) return failed(diagnostics);

    const served: GeneratedResource = {
      name: resource.name,
      folder: emitted.folder,
      files: emitted.files.map((file) => withHeader(file)),
      ...(emitted.mount === undefined ? {} : { module: emitted.mount, written }),
      ...(emitted.components === undefined ? {} : { components: emitted.components }),
      // A table is SQL, whatever the service is written in, and a
      // project's migrations are planned from it either way.
      ...(request.server.database === "postgres"
        ? { table: tableDefinition(resource), indexes: indexNames(resource) }
        : {}),
    };

    // Nothing for a browser was asked for, and the module is all of it.
    if (!browsed || request.webOutDir === undefined) return ok(served, diagnostics);

    // The folder the same flags name beside a TypeScript API: see
    // `GeneratedResource.web`.
    const webFolder = resource.slug;
    // With the rules the routes were written with, as resolved: a client
    // beside guarded Rust routes has the two refusals one beside guarded
    // TypeScript routes has, for the same operations.
    const web = emitBrowsed(
      // The Rust server has no wake: a list followed there keeps to its turns. So
      // what calls it is written as for a list that is never woken, and its
      // comment promises a new record at the next turn and nothing sooner.
      resource.followed === true ? { ...resource, wake: "never" } : resource,
      ingested.value,
      join(request.webOutDir, webFolder),
      client,
      guarded.guard,
    );
    const said = [...diagnostics, ...web.diagnostics];

    if (hasErrors(said)) return failed(said);

    const views = viewsOf(request, resource, ingested.value.form, web, guarded.guard?.records);

    if (views.kind === "failed") return failed([...said, ...views.diagnostics]);

    return ok(
      {
        ...served,
        web: {
          folder: webFolder,
          files: [...web.files, ...views.value.files].map((file) => withHeader(file)),
        },
        ...views.value.described,
      },
      [...said, ...views.diagnostics],
    );
  }

  const api = request.server.api === undefined ? undefined : apiAdapters[request.server.api];
  const database =
    request.server.database === undefined ? undefined : databaseAdapters[request.server.database];
  const unadapted = [
    ...(request.server.client !== undefined && client === undefined
      ? [missingAdapter("client", request.server.client)]
      : []),
    ...(request.server.api !== undefined && api === undefined
      ? [missingAdapter("API framework", request.server.api)]
      : []),
    ...(request.server.database !== undefined && database === undefined
      ? [missingAdapter("database", request.server.database)]
      : []),
  ];

  if (unadapted.length > 0) {
    return failed([...ingested.diagnostics, ...derived.diagnostics, ...unadapted]);
  }

  const folder = resource.slug;
  // With no API there is no model for a repository to be written in terms of,
  // so a database on its own is asked for its table and nothing else.
  const emitted: Emitted =
    api === undefined
      ? (database?.({ resource }) ?? { files: [], diagnostics: [] })
      : emitServed(
          resource,
          ingested.value,
          join(request.outDir, folder),
          api,
          database,
          client,
          request.openapi === true,
          guarded.guard,
          request.audited,
        );
  const diagnostics = [
    ...ingested.diagnostics,
    ...derived.diagnostics,
    ...guarded.diagnostics,
    ...emitted.diagnostics,
  ];

  if (hasErrors(diagnostics)) return failed(diagnostics);

  const views = viewsOf(request, resource, ingested.value.form, emitted, guarded.guard?.records);

  if (views.kind === "failed") return failed([...diagnostics, ...views.diagnostics]);

  return ok(
    {
      name: resource.name,
      folder,
      files: [...emitted.files, ...views.value.files].map((file) => withHeader(file)),
      ...(emitted.mount === undefined ? {} : { mount: emitted.mount }),
      ...(emitted.components === undefined ? {} : { components: emitted.components }),
      ...(emitted.table === undefined
        ? {}
        : { table: emitted.table, indexes: indexNames(resource) }),
      ...views.value.described,
    },
    [...diagnostics, ...views.diagnostics],
  );
};

// ---- The command -------------------------------------------------------------

export type ResourceOptions = Readonly<{
  api?: string;
  db?: string;
  client?: string;
  /** What holds the form's values. With `ui`, also writes the form. Needs `api`. */
  state?: string;
  /** What draws the form (with `state`) and the table (with `list`). */
  ui?: string;
  /**
   * `table`: also write a table of the records. `page`: the table, and the
   * page it is managed on. Either needs `ui` and `client`.
   */
  list?: string;
  /** Inferred from the file when omitted. */
  schema?: string;
  select?: string;
  exportName?: string;
  name?: string;
  key?: string;
  plural?: string;
  /** Empty means all of them. */
  operations: readonly string[];
  /** Also describe the routes, as part of an OpenAPI document. Needs `api`. */
  openapi?: boolean;
  out: string;
  /**
   * Where the resource's web side goes, beside routes in another language:
   * the client, and the form, the table and the page where those are asked
   * for. Relative to where the command runs, as `out` is. Refused beside a
   * TypeScript API, which writes all of that under `out`.
   */
  webOut?: string;
  /**
   * How the routes say why they answered 500, beside routes in another
   * language: `stderr` or `tracing`. Left out, `stderr`. Refused beside a
   * TypeScript API, where there is nothing for it to choose between.
   */
  logs?: string;
  /**
   * What the routes put on record: `writes`, or `reads-and-writes`. Left out,
   * `writes`. Refused where no routes are written, in either language.
   */
  audit?: string;
  force: boolean;
  dryRun: boolean;
}>;

const optionError = (message: string): Diagnostic => ({
  severity: "error",
  code: "stack/unknown-option",
  message,
});

type Checked<T> =
  Readonly<{ kind: "ok"; value: T }> | Readonly<{ kind: "problem"; problem: Diagnostic }>;

export const checkSchemaLibrary = (
  value: string | undefined,
  argument: string,
): Checked<SchemaLibraryId> => {
  if (value === undefined) {
    return {
      kind: "problem",
      problem: optionError(
        `Cannot tell what kind of schema "${argument}" is from its extension; pass --schema.`,
      ),
    };
  }

  const match = schemaLibraryIds.find((id) => id === value);

  return match === undefined
    ? {
        kind: "problem",
        problem: optionError(
          `Unknown schema library "${value}". Known: ${schemaLibraryIds.join(", ")}.`,
        ),
      }
    : schemaLibraries[match].status === "available"
      ? { kind: "ok", value: match }
      : {
          kind: "problem",
          problem: {
            severity: "error",
            code: "stack/incompatible",
            message: `schema library "${value}" is on the roadmap but not implemented yet.`,
          },
        };
};

const checkOperations = (values: readonly string[]): Checked<readonly Operation[] | undefined> => {
  const unknown = values.filter((value) => !allOperations.some((known) => known === value));

  return unknown.length > 0
    ? {
        kind: "problem",
        problem: optionError(
          `Unknown ${unknown.length === 1 ? "operation" : "operations"} ${unknown.map((value) => `"${value}"`).join(", ")}. Known: ${allOperations.join(", ")}.`,
        ),
      }
    : {
        kind: "ok",
        value:
          values.length === 0
            ? undefined
            : allOperations.filter((operation) => values.includes(operation)),
      };
};

/**
 * The form's half of a run, read off its two flags: none asked for, the
 * libraries to write it with, or why it cannot be written.
 *
 * `schema` only completes the selection the registry checks. The form is not
 * read from the schema file a second time, so what that is written in decides
 * nothing here; it is passed so that one function goes on answering "is this
 * combination legal" for every command.
 */
const checkForm = (
  options: Pick<ResourceOptions, "state" | "ui" | "api" | "client" | "list">,
  schema: string,
): Readonly<{ kind: "none" }> | StackResolution =>
  // `--ui` on its own is half a form, unless a table was asked for: that is
  // drawn and holds nothing, so `--ui` is all of what it takes.
  options.state === undefined && (options.ui === undefined || options.list !== undefined)
    ? { kind: "none" }
    : options.state === undefined || options.ui === undefined
      ? {
          kind: "invalid",
          diagnostics: [
            optionError(
              "A form takes two libraries, one to hold its values and one to draw them: pass --state and --ui together, or neither.",
            ),
          ],
        }
      : options.api === undefined && options.client === undefined
        ? {
            kind: "invalid",
            diagnostics: [
              optionError(
                "--state and --ui write the form for what the resource's routes accept: pass --api as well.",
              ),
            ],
          }
        : resolveStack(
            toSelection({
              framework: "react",
              state: options.state,
              ui: options.ui,
              schema,
              syntax: "ts",
              tests: [],
            }),
          );

/**
 * The views of a resource's records there are to ask for. A page is the table
 * with what manages it around it, so it is the larger of two sizes of one
 * thing and not a second thing. `cards` is the name another view would take.
 */
const LIST_TABLE = "table";
export const LIST_PAGE = "page";

export type ListKind = typeof LIST_TABLE | typeof LIST_PAGE;

// Exported with the two below for a project, which reads the same choice out
// of its config instead of off a flag and must know the same kinds.
export const listKinds: readonly ListKind[] = [LIST_TABLE, LIST_PAGE];

export const listKindOf = (value: string | undefined): ListKind | undefined =>
  listKinds.find((kind) => kind === value);

/**
 * The table's half of a run, read off `--list`: none asked for, the library to
 * draw it with, or why it cannot be written.
 *
 * Beside a form, the form's check has already judged the same `--ui`, so its
 * answer is taken: asked a second time, a wrong library would be reported
 * twice.
 */
const checkListTable = (
  options: Pick<ResourceOptions, "list" | "ui" | "client">,
  form: Readonly<{ kind: "none" }> | StackResolution,
): Readonly<{ kind: "none" }> | UiResolution => {
  if (options.list === undefined) return { kind: "none" };

  if (listKindOf(options.list) === undefined) {
    return {
      kind: "invalid",
      diagnostics: [
        optionError(`Unknown --list "${options.list}". Known: ${listKinds.join(", ")}.`),
      ],
    };
  }

  const missing = [
    ...(options.ui === undefined
      ? [optionError(`--list ${options.list} is drawn by a UI library: pass --ui as well.`)]
      : []),
    ...(options.client === undefined
      ? [
          optionError(
            `--list ${options.list} shows what the client's list returns, and is typed by it: pass --client as well.`,
          ),
        ]
      : []),
  ];

  if (options.ui === undefined || missing.length > 0) {
    return { kind: "invalid", diagnostics: missing };
  }

  switch (form.kind) {
    case "none":
      return resolveUi(options.ui, "react");
    case "invalid":
      return { kind: "none" };
    case "valid":
      return {
        kind: "valid",
        ui: {
          uiLibrary: form.stack.uiLibrary,
          ...(form.stack.uiMajor === undefined ? {} : { uiMajor: form.stack.uiMajor }),
        },
      };
  }
};

/** The frameworks whose routes are not TypeScript, as a message names them: `--api axum`. */
const inAnotherLanguage = (): string =>
  apiFrameworkIds
    .filter((id) => id in resourceEmitters)
    .map((id) => `--api ${id}`)
    .join(", ");

/**
 * `--web-out`, held against the rest of the command: nothing wrong with it,
 * or why it cannot mean anything here.
 *
 * It names a second place, and there is a second place only where the routes
 * are in a language a browser does not run. Beside TypeScript routes the
 * client and what is drawn with it are written beside them, and a flag that
 * was accepted there and did nothing would leave somebody looking in a folder
 * that was never made. So it is refused wherever it would be ignored: with no
 * routes, with TypeScript ones, and with nothing asked for that would go
 * there.
 *
 * The other direction (a client beside Rust routes and no `--web-out`) is
 * the pipeline's to refuse and not this function's: it is true of a request
 * however it was made, and this is about a flag.
 *
 * Handed the stack as resolved, or `undefined` where the flags did not make
 * one. Then nothing is said: what language the routes are in is not known,
 * and the run is already refused for a reason of its own.
 */
export const checkWebOut = (
  options: Pick<ResourceOptions, "webOut" | "client" | "state" | "list">,
  server: ServerStack | undefined,
): readonly Diagnostic[] => {
  if (options.webOut === undefined || server === undefined) return [];

  const what = `--web-out is where the TypeScript that calls a resource's routes is written when those routes are in another language (${inAnotherLanguage()})`;

  if (server.api === undefined) {
    return [optionError(`${what}, and this run writes no routes: leave --web-out out.`)];
  }

  if (resourceEmitters[server.api] === undefined) {
    return [
      optionError(
        `${what}. Beside --api ${server.api} the routes are TypeScript too, and the web side is written beside them, in the resource's folder under --out: leave --web-out out.`,
      ),
    ];
  }

  // `--ui` alone is not asked about: it is half a form, and `checkForm` says so.
  return options.client === undefined && options.state === undefined && options.list === undefined
    ? [
        optionError(
          "--web-out is where a client, a form, a table or a page is written, and this run asks for none of them: pass --client, --state with --ui, or --list as well, or leave --web-out out.",
        ),
      ]
    : [];
};

/**
 * `--logs`, held against the rest of the command, as `checkWebOut` holds
 * `--web-out`: it is a choice only routes in another language have, so it is
 * refused wherever it would be ignored, and held to the ways there are.
 *
 * Left out, the routes say it on standard error, which is what this command
 * has always written and asks nothing of the crate the module goes into. An
 * event is for a crate that lists `tracing` and sets up a subscriber, which
 * this command cannot see, so it is written only when asked for.
 */
export const checkLogs = (
  options: Pick<ResourceOptions, "logs">,
  server: ServerStack | undefined,
): readonly Diagnostic[] => {
  if (options.logs === undefined || server === undefined) return [];

  const what = `--logs is how a resource's routes say why they answered 500 when they are written in another language (${inAnotherLanguage()})`;

  if (server.api === undefined) {
    return [optionError(`${what}, and this run writes no routes: leave --logs out.`)];
  }

  if (resourceEmitters[server.api] === undefined) {
    return [
      optionError(
        `${what}. Beside --api ${server.api} the routes are TypeScript, and there is nothing for it to choose between: leave --logs out.`,
      ),
    ];
  }

  return isAxumLogs(options.logs)
    ? []
    : [
        optionError(
          `--logs is stderr for a line on standard error, which is what leaving it out means, or tracing for an event of the tracing crate, which the crate then has to list and the program has to set up a subscriber for. "${options.logs}" is not one of them (${AXUM_LOGS.join(", ")}).`,
        ),
      ];
};

/**
 * `--audit`, held against the rest of the command, as `checkLogs` holds
 * `--logs`: it is refused wherever it would be ignored, and held to the two
 * things there are to put on record.
 *
 * Unlike `--logs` it is the same choice in every language, so there is no
 * framework it is refused beside: only a run that writes no routes has
 * nothing for it to say.
 *
 * Left out, the routes put every attempt to change a record on record, and
 * no read. That is what this command has always written. A record of reads
 * is most of what is then kept, and every entry names who asked, so it is
 * written only when asked for.
 */
export const checkAudit = (
  options: Pick<ResourceOptions, "audit">,
  server: ServerStack | undefined,
): readonly Diagnostic[] => {
  if (options.audit === undefined || server === undefined) return [];

  if (server.api === undefined) {
    return [
      optionError(
        "--audit is what a resource's routes put on record, and this run writes no routes: leave --audit out.",
      ),
    ];
  }

  return isAudited(options.audit)
    ? []
    : [
        optionError(
          `--audit is writes for an entry on record of every attempt to change a record, which is what leaving it out means, or reads-and-writes for an entry of every request to read one as well, which makes the record much larger. "${options.audit}" is not one of them (${AUDITED.join(", ")}).`,
        ),
      ];
};

/**
 * Whether a directory is another, or somewhere under it. Both are resolved paths.
 *
 * Exported for a project's config, which names the same two folders by two
 * keys (`out` under `server`, `out` under `web`) and holds them to the rule
 * `checkWebPlace` holds the two flags to: one answer to "is this in that",
 * so that the command and the config cannot come to draw the line differently.
 */
export const holds = (outer: string, inner: string): boolean => {
  const path = relative(outer, inner);

  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};

/**
 * `--web-out`, held against `--out`: two folders, neither inside the other.
 *
 * Each is where a folder for the resource is made, one of Rust and one of
 * TypeScript. Given one place for both, `client.ts` is written beside
 * `mod.rs`, which is the one thing the run says it does not do when it asks
 * for `--web-out` in the first place. Given one inside the other, the two
 * folders nest wherever the inner one is named as the resource is
 * (`--out in --web-out in/orders`), and what the resource will be named is not
 * known until the schema has been read. So the rule is about the two flags and
 * not about the two folders they come to: it can be checked before anything is
 * read, and said in a sentence.
 *
 * And `--web-out ""` names no folder at all. Resolved, it is the working
 * directory, which nobody who typed it meant: it is what a script passes when
 * a variable was never set.
 *
 * Paths are compared as they resolve and not as the file system has them: two
 * spellings of one folder that differ in case, or through a link, are not
 * found to be one. That is a mistake this would not catch, not one it makes.
 */
export const checkWebPlace = (
  options: Pick<ResourceOptions, "out" | "webOut">,
  cwd: string,
): readonly Diagnostic[] => {
  if (options.webOut === undefined) return [];

  if (options.webOut.trim() === "") {
    return [
      optionError(
        "--web-out names no folder: it is empty, and the web side would be written into the working directory. Name one, such as web/src/resources, or leave --web-out out.",
      ),
    ];
  }

  const [out, web] = [resolve(cwd, options.out), resolve(cwd, options.webOut)];

  return holds(out, web) || holds(web, out)
    ? [
        optionError(
          `--web-out (${options.webOut}) and --out (${options.out}) have to be two folders, neither inside the other: one holds the Rust module and the other the TypeScript that calls it, each in a folder named for the resource, and here one would be written into the other's. Give --web-out a place of its own, such as web/src/resources.`,
        ),
      ]
    : [];
};

export const viewOf = (
  stack: ViewTarget["stack"],
  componentsAlias: string | undefined,
): ViewTarget => ({
  stack,
  ...(componentsAlias === undefined ? {} : { componentsAlias }),
});

const uiLabel = (stack: ViewTarget["stack"]): string =>
  `${uiLibraries[stack.uiLibrary].label}${stack.uiMajor === undefined ? "" : ` ${stack.uiMajor}`}`;

const formLabel = (stack: Stack): string =>
  `${stateLibraries[stack.stateLibrary].label} + ${uiLibraries[stack.uiLibrary].label}${
    stack.uiMajor === undefined ? "" : ` ${stack.uiMajor}`
  } form`;

const serverLabel = (server: ServerStack): string =>
  [
    ...(server.api === undefined ? [] : [apiFrameworks[server.api].label]),
    ...(server.database === undefined ? [] : [databases[server.database].label]),
    ...(server.client === undefined ? [] : [`${apiClients[server.client].label} client`]),
  ].join(" + ");

/**
 * The flags that reproduce a run, echoed after it for the same reason
 * `stackToCommand` is: what was worked out once is then reproducible in CI.
 *
 * `--schema` is repeated when it was passed and left out when the kind of
 * schema was read off the file. It is passed for a file whose extension does
 * not say what it is written in, and for that file the command echoed without
 * it is one that is refused. Spelling out an inferred one would be harmless
 * and is not done: the echo is the command as it was typed, made whole.
 */
export const resourceToCommand = (
  schemaPath: string,
  server: ServerStack,
  options: Pick<
    ResourceOptions,
    | "out"
    | "key"
    | "plural"
    | "operations"
    | "schema"
    | "select"
    | "exportName"
    | "name"
    | "openapi"
    | "webOut"
    | "logs"
    | "audit"
  >,
  form?: FormTarget["stack"],
  listTable?: ViewTarget["stack"],
  /** Which view `listTable` is the library for. Read only where that is given. */
  list: ListKind = LIST_TABLE,
): string =>
  [
    `formation resource ${schemaPath}`,
    ...(server.api === undefined ? [] : [`--api ${server.api}`]),
    ...(server.database === undefined ? [] : [`--db ${server.database}`]),
    ...(server.client === undefined ? [] : [`--client ${server.client}`]),
    ...(options.openapi === true ? ["--openapi"] : []),
    ...(options.logs === undefined ? [] : [`--logs ${options.logs}`]),
    ...(options.audit === undefined ? [] : [`--audit ${options.audit}`]),
    ...(form === undefined ? [] : [`--state ${form.stateLibrary}`]),
    // One `--ui` for both: the form and the table are drawn by the same kit.
    // The major is spelled out, as `stackToCommand` spells it: a command saved
    // today must not start meaning a different MUI next year.
    ...[form ?? listTable].flatMap((drawn) =>
      drawn === undefined
        ? []
        : [
            `--ui ${drawn.uiMajor === undefined ? drawn.uiLibrary : `${drawn.uiLibrary}@${drawn.uiMajor}`}`,
          ],
    ),
    ...(listTable === undefined ? [] : [`--list ${list}`]),
    ...(options.schema === undefined ? [] : [`--schema ${options.schema}`]),
    ...(options.select === undefined ? [] : [`--select ${options.select}`]),
    ...(options.exportName === undefined ? [] : [`--export ${options.exportName}`]),
    ...(options.name === undefined ? [] : [`--name ${options.name}`]),
    ...(options.key === undefined ? [] : [`--key ${options.key}`]),
    ...(options.plural === undefined ? [] : [`--plural ${options.plural}`]),
    ...(options.operations.length === 0 ? [] : [`--operations ${options.operations.join(",")}`]),
    `--out ${options.out}`,
    ...(options.webOut === undefined ? [] : [`--web-out ${options.webOut}`]),
  ].join(CONTINUED);

/** The directories a path is in, nearest first, itself included. */
const containing = (path: string): readonly string[] => {
  const parent = dirname(path);

  return parent === path ? [path] : [path, ...containing(parent)];
};

/**
 * The config of the project a directory belongs to, or `undefined` when the
 * directory is in no project. The project is the nearest directory above that
 * holds a config. One whose config cannot be read is not judged here: its own
 * commands say what is wrong with it.
 */
const projectOver = async (directory: string): Promise<ProjectConfig | undefined> => {
  const configs = await Promise.all(
    containing(directory).map((candidate) => readText(join(candidate, CONFIG_FILE))),
  );
  const nearest = configs.find((read) => read.kind !== "missing");
  const parsed = nearest?.kind === "text" ? parseConfig(nearest.text, CONFIG_FILE) : undefined;

  return parsed?.kind === "ok" ? parsed.value : undefined;
};

/**
 * How the project a directory belongs to identifies its callers, or
 * `undefined` when the directory is in no project or in one whose routes are
 * open.
 */
const identifyingProjectOver = async (directory: string): Promise<string | undefined> => {
  const project = await projectOver(directory);

  return project !== undefined && identifiesCallers(project) ? project.server.auth : undefined;
};

/** What each choice keeps a record of, in the words a refusal says it in. */
const KEPT: Readonly<Record<Audited, string>> = {
  writes: "every attempt to change a record, and of no read",
  "reads-and-writes": "every read beside every attempt to change a record",
};

/**
 * What is wrong with writing routes into a project that puts something else
 * on record than they would, or nothing when the two agree.
 *
 * This command is told what to put on record by a flag, and a project says
 * it in its config. Run in a project that keeps reads, without the flag, it
 * would write the routes of one resource to keep changes only, over files it
 * is allowed to replace because formation wrote them. Everything would
 * compile and every request would be answered as before. The reads of that
 * resource would be missing from a record the project says is of every read,
 * and nothing would say so until somebody went looking for an entry. The
 * other way round is one resource whose reads are kept in a project that
 * says they are not, until the next sync takes them out again.
 *
 * So the two have to agree, and the refusal says both ways to make them. A
 * config with an "audit" that is neither choice is not judged here: the
 * project's own commands say what is wrong with it.
 */
export const auditDisagreement = (
  project: Pick<ProjectConfig, "server">,
  asked: Audited | undefined,
  out: string,
): readonly Diagnostic[] => {
  const stated = project.server.audit ?? DEFAULT_AUDITED;
  const written = asked ?? DEFAULT_AUDITED;

  return !isAudited(stated) || stated === written
    ? []
    : [
        {
          severity: "error",
          code: "project/resource-unrecorded",
          message: `${out} is in a formation project whose routes keep a record of ${KEPT[stated]} (${
            project.server.audit === undefined
              ? `no "audit" under "server" in ${CONFIG_FILE}, which means "${stated}"`
              : `"audit": "${stated}" under "server" in ${CONFIG_FILE}`
          }), and this run would write routes there that keep a record of ${KEPT[written]} (${
            asked === undefined ? `no --audit, which means ${written}` : `--audit ${written}`
          }): one resource on record differently from the rest, with nothing to say so. Run \`formation sync\` to regenerate the project's resources as its config says, or pass --audit ${stated} to write this one the way the project does. What a project keeps a record of is changed in ${CONFIG_FILE}, and not by this flag.`,
        },
      ];
};

/**
 * `--api spring`, which this command does not write: one resource into a folder, from flags.
 * A Java class is written against a package and against the kit beside it, and what makes both
 * is a project. Said before anything else about the flags, since no others would do.
 */
const checkJava = (options: Pick<ResourceOptions, "api">): readonly Diagnostic[] =>
  apiFrameworkIds.some((id) => id === options.api && javaEmitters[id] !== undefined)
    ? [
        optionError(
          `formation resource writes one resource into a folder, and --api ${options.api ?? ""} writes classes that need a project around them: a package, and the kit they are written against. Create one with formation create <directory> --template ${JAVA_TEMPLATE}, and give it this schema with formation add.`,
        ),
      ]
    : [];

const generateAndDeliver = async (
  schemaArgument: string,
  options: ResourceOptions,
  cwd: string,
  within: string | undefined,
): Promise<RunResult> => {
  const projectless = checkJava(options);

  if (projectless.length > 0) return failedRun({ command: "resource" }, "usage", projectless);

  const schemaPath = resolve(cwd, schemaArgument);
  const schemaLibrary = checkSchemaLibrary(
    options.schema ?? (await inferSchemaLibrary(schemaPath)),
    schemaArgument,
  );
  const operations = checkOperations(options.operations);
  const resolution = resolveServer({
    ...(options.api === undefined ? {} : { api: options.api }),
    ...(options.db === undefined ? {} : { database: options.db }),
    ...(options.client === undefined ? {} : { client: options.client }),
  });

  // A description of routes needs routes to describe.
  const undescribable =
    options.openapi === true && options.api === undefined
      ? [optionError("--openapi describes a resource's routes: pass --api as well.")]
      : [];

  // Checked even when the kind of schema could not be told: that is reported
  // on its own below, and the form's flags can still be wrong in their own way.
  const form = checkForm(options, schemaLibrary.kind === "ok" ? schemaLibrary.value : "zod");
  const table = checkListTable(options, form);
  const unwanted = checkWebOut(
    options,
    resolution.kind === "valid" ? resolution.server : undefined,
  );
  // Where it goes is asked only of a `--web-out` that is wanted at all: a run
  // told to leave the flag out has nothing to learn from where it pointed.
  const misplaced = unwanted.length > 0 ? unwanted : checkWebPlace(options, cwd);
  const unheard = checkLogs(options, resolution.kind === "valid" ? resolution.server : undefined);
  const unrecorded = checkAudit(
    options,
    resolution.kind === "valid" ? resolution.server : undefined,
  );

  if (
    schemaLibrary.kind !== "ok" ||
    operations.kind !== "ok" ||
    resolution.kind !== "valid" ||
    form.kind === "invalid" ||
    table.kind === "invalid" ||
    undescribable.length > 0 ||
    misplaced.length > 0 ||
    unheard.length > 0 ||
    unrecorded.length > 0
  ) {
    // Every option is checked before any is reported, so a run with two wrong
    // flags says so once rather than once per attempt.
    return failedRun({ command: "resource" }, "usage", [
      ...(schemaLibrary.kind === "problem" ? [schemaLibrary.problem] : []),
      ...(operations.kind === "problem" ? [operations.problem] : []),
      ...(resolution.kind === "invalid" ? resolution.diagnostics : []),
      ...(form.kind === "invalid" ? form.diagnostics : []),
      ...(table.kind === "invalid" ? table.diagnostics : []),
      ...undescribable,
      ...misplaced,
      ...unheard,
      ...unrecorded,
    ]);
  }

  const outDir = resolve(cwd, options.out);
  const webOutDir = options.webOut === undefined ? undefined : resolve(cwd, options.webOut);
  // Who may call a project's routes is in its config, which this command does
  // not read: it is told a stack by flags and knows of no rules. Run over a
  // project that identifies its callers, it would write the routes of a
  // resource as open ones, over guarded files it is allowed to replace because
  // formation wrote them, and nothing but the compiler would object. So it
  // does not write routes there at all, and says which commands do.
  const identifying = options.api === undefined ? undefined : await identifyingProjectOver(outDir);

  if (identifying !== undefined) {
    return failedRun({ command: "resource" }, "usage", [
      {
        severity: "error",
        code: "project/resource-unguarded",
        message: `${options.out} is in a formation project that identifies its callers ("auth": "${identifying}"), and \`formation resource\` does not read the project's access rules: the routes it wrote there would be open to anyone. Use \`formation add <schema>\` for a new resource, or \`formation sync\` to regenerate the ones it has. Both enforce the rules in ${CONFIG_FILE}.`,
      },
    ]);
  }

  // And what a project's routes put on record is in its config too. Asked
  // here, after the refusal above: in a project that identifies its callers
  // this command writes no routes at all, whatever they would have kept.
  const project = options.api === undefined ? undefined : await projectOver(outDir);
  const disagreeing =
    project === undefined
      ? []
      : auditDisagreement(
          project,
          // Checked above: one that is not a choice does not get here.
          options.audit !== undefined && isAudited(options.audit) ? options.audit : undefined,
          options.out,
        );

  if (disagreeing.length > 0) return failedRun({ command: "resource" }, "usage", disagreeing);

  // The same question of the second folder, for the same reason from the
  // other side. A web side written by this command is of a resource whose
  // routes are open: its client has no reply for a request refused for who
  // is calling, and its page offers everyone everything. In a project whose
  // routes do refuse, that client would take a 401 for something unexpected
  // and the page would offer what the service then denies, and the routes it
  // was generated beside (under `--out`, which may be anywhere) are not the
  // project's at all. Nothing but a person reading both would notice.
  const webIdentifying =
    webOutDir === undefined ? undefined : await identifyingProjectOver(webOutDir);

  if (webIdentifying !== undefined) {
    return failedRun({ command: "resource" }, "usage", [
      {
        severity: "error",
        code: "project/resource-unguarded",
        message: `${options.webOut ?? ""} is in a formation project that identifies its callers ("auth": "${webIdentifying}"), and \`formation resource\` does not read the project's access rules: the web side it wrote there would be of a resource whose routes are open. Its client would know nothing of a request refused for who is calling (a 401, a 403), which that project's routes answer, and its page would offer everyone everything. What calls a project's guarded routes has to be written by what reads the rules in ${CONFIG_FILE}, and that is where a project asks for a web side: a "web" section, with "out" under it in a project whose routes are in another language (the directory each resource's web side goes in). Then run \`formation sync\`.`,
      },
    ]);
  }

  const formStack = form.kind === "valid" ? form.stack : undefined;
  const tableUi = table.kind === "valid" ? table.ui : undefined;
  // Checked above: a list that is not one of the kinds does not get here.
  const list = listKindOf(options.list) ?? LIST_TABLE;
  const reproduce = resourceToCommand(
    schemaArgument,
    resolution.server,
    options,
    formStack,
    tableUi,
    list,
  );
  const stack = [
    serverLabel(resolution.server),
    ...(formStack === undefined ? [] : [formLabel(formStack)]),
    ...(tableUi === undefined ? [] : [`${uiLabel(tableUi)} ${list}`]),
  ].join(" + ");
  const drawnWith = formStack ?? tableUi;
  // Where a copy-in UI kit's components were copied to is the project's to
  // say (components.json), and it is read from where the command is run.
  //
  // But for a web side that is written into a second place: what is drawn
  // goes there, into a front end that may be a folder below the one the
  // command is run in, with a components.json of its own. Read from the
  // working directory alone, a table written into `web/src/resources` would
  // import its buttons from wherever the folder above keeps some, or from
  // shadcn's default, and nothing would say so until the front end was built.
  const componentsAlias =
    drawnWith === undefined
      ? undefined
      : webOutDir === undefined
        ? await componentsAliasFor(drawnWith, cwd)
        : await componentsAliasNear(drawnWith, webOutDir, cwd);
  const outcome = await generateResource({
    schemaPath,
    schemaLibrary: schemaLibrary.value,
    server: resolution.server,
    outDir,
    ...(webOutDir === undefined ? {} : { webOutDir }),
    ...(options.select === undefined ? {} : { select: options.select }),
    ...(options.exportName === undefined ? {} : { exportName: options.exportName }),
    ...(options.name === undefined ? {} : { name: options.name }),
    ...(options.key === undefined ? {} : { key: options.key }),
    ...(options.plural === undefined ? {} : { plural: options.plural }),
    ...(operations.value === undefined ? {} : { operations: operations.value }),
    ...(options.openapi === true ? { openapi: true } : {}),
    // Checked above: one that is not a way of saying it does not get here.
    ...(options.logs !== undefined && isAxumLogs(options.logs) ? { logs: options.logs } : {}),
    // Checked above, as that one is.
    ...(options.audit !== undefined && isAudited(options.audit) ? { audited: options.audit } : {}),
    ...(formStack === undefined
      ? {}
      : {
          form: {
            stack: formStack,
            ...(componentsAlias === undefined ? {} : { componentsAlias }),
          },
        }),
    // The page's request is the table's too: the generator writes the table
    // a page draws.
    ...(tableUi === undefined
      ? {}
      : list === LIST_PAGE
        ? { listPage: viewOf(tableUi, componentsAlias) }
        : { listTable: viewOf(tableUi, componentsAlias) }),
  });

  if (outcome.kind === "failed") {
    return failedRun({ command: "resource", stack, reproduce }, "input", outcome.diagnostics);
  }

  const generated = outcome.value;
  const run = deliveredRun(
    { command: "resource", name: generated.name, stack, reproduce },
    await deliver({
      files: generated.files,
      folder: join(outDir, generated.folder),
      // The web side, where there is one: in the same delivery, so that the
      // two folders are written or refused as the one run they are.
      ...(generated.web === undefined || webOutDir === undefined
        ? {}
        : {
            beside: {
              files: generated.web.files,
              folder: join(webOutDir, generated.web.folder),
            },
          }),
      cwd,
      force: options.force,
      dryRun: options.dryRun,
      ...(within === undefined ? {} : { within }),
    }),
    outcome.diagnostics,
  );
  // One command for everything that was written: the form and the table share
  // a button, and a component named twice would be added twice.
  const components = [
    ...(generated.form?.copyIn?.components ?? []),
    ...(generated.listTable?.copyIn?.components ?? []),
    ...(generated.listPage?.copyIn?.components ?? []),
  ];
  const add = copyInCommand({
    copyIn: {
      components: [...components.filter((name, at) => components.indexOf(name) === at)].sort(),
    },
  });

  // As `generate` does, and only after a run that produced the form: a command
  // to add components for files that were refused would send the caller to fix
  // the wrong thing.
  return run.ok && add !== undefined ? { ...run, next: [add] } : run;
};

/**
 * One run of the command, as data: every option checked, the pipeline run,
 * the files delivered. Prints nothing, which is what lets the terminal, the
 * `--json` document and the MCP server all be renderings of one outcome.
 *
 * The only run in its working directory while it lasts. Every generator run
 * there shares one manifest, and two that read it at the same moment each
 * wrote back a manifest without the other's files, which the next run then
 * took for files somebody had edited.
 */
export const executeResource = (
  schemaArgument: string,
  options: ResourceOptions,
  cwd: string = process.cwd(),
  // A directory the run is confined to: see `executeSync`.
  within?: string,
): Promise<RunResult> =>
  exclusively({ root: cwd, command: "resource", dryRun: options.dryRun }, () =>
    generateAndDeliver(schemaArgument, options, cwd, within),
  );

/** Exit code, returned rather than thrown so another command can reuse this path. */
export const runResource = async (
  schemaArgument: string,
  options: ResourceOptions & Readonly<{ json?: boolean; diff?: boolean; verbose?: boolean }>,
  cwd: string = process.cwd(),
): Promise<number> => {
  const run = await executeResource(schemaArgument, options, cwd);
  // Asked to show its changes, the run is given them before it is printed
  // (`shown.ts`). It wrote nothing: the command line makes such a run a dry one.
  const result = options.diff === true ? await withChanges(run, cwd) : run;

  return options.json === true
    ? printRunJson(result)
    : printRun(result, options.dryRun, options.verbose);
};
