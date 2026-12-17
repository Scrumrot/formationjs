import { AXUM_LOGS } from "@formationjs/api-axum";
import type { RESOURCE_KEYS, ROOT_KEYS, SERVER_KEYS, WEB_KEYS } from "@formationjs/project";
import { CONFIG_FILE, DEFAULT_OUT, NO_AUTH } from "@formationjs/project";
import {
  apiClientIds,
  apiClients,
  apiFrameworkIds,
  apiFrameworks,
  authIds,
  auths,
  databaseIds,
  databases,
  schemaLibraries,
  schemaLibraryIds,
  stateLibraries,
  stateLibraryIds,
  uiLibraries,
  uiLibraryIds,
} from "@formationjs/registry";
import { AUDITED, accessRules, operations } from "@formationjs/resource";

import { IMPORT_ENDINGS } from "./relative-imports.js";
import { listKinds } from "./resource.js";

/**
 * The project file, described as a JSON Schema: every key it may hold and
 * every value each may be.
 *
 * The file's rules were only ever the code that reads it. That is enough for
 * formation, which says what is wrong with a config when it is run, and not
 * for anything that has to know before: an editor completing a key as it is
 * typed, an agent asked to write a config it has never seen one of, a form
 * for filling one in. A schema is the one way of saying the rules that all of
 * those already read.
 *
 * It is worked out, and not written down, from what the rules themselves are
 * read from, so that it cannot say something else:
 *
 * - the keys of each section are the lists `parseConfig` refuses an unknown
 *   key by (`@formationjs/project`), and a key added there with no entry here
 *   does not compile;
 * - each value's choices are the registry's, the ones it lists as available,
 *   and for what the registry does not hold, the list the CLI itself checks
 *   the value against.
 *
 * What it is held to say, by its tests: nothing formation takes is refused
 * by it. The other way round it says less than formation does. A rule about
 * two keys in two sections ("list" under "web" needs "client" under
 * "server") is formation's to state when the project is generated, in a
 * sentence, and is not attempted here: said as a schema it would be a
 * condition an editor reports as a riddle.
 *
 * The same thing is kept as a file beside the package's manifest
 * (`CONFIG_SCHEMA_FILE`), for an editor to be pointed at.
 */

/** The file the schema is kept in, at the root of `@formationjs/cli`. */
export const CONFIG_SCHEMA_FILE = "formation.config.schema.json";

/** As much of JSON Schema as the config's own schema is written in. */
export type ConfigSchema = Readonly<{
  $schema?: string;
  title?: string;
  description?: string;
  type?: "object" | "array" | "string";
  properties?: Readonly<Record<string, ConfigSchema>>;
  required?: readonly string[];
  additionalProperties?: false;
  items?: ConfigSchema;
  enum?: readonly string[];
  minLength?: number;
  pattern?: string;
  minItems?: number;
  uniqueItems?: true;
  anyOf?: readonly ConfigSchema[];
  not?: ConfigSchema;
  default?: string;
  examples?: readonly unknown[];
}>;

/** The ids of a registry's table that a project may name today. */
const available = <Id extends string>(
  ids: readonly Id[],
  entries: Readonly<Record<Id, Readonly<{ status: string }>>>,
): readonly Id[] => ids.filter((id) => entries[id].status === "available");

/** Some text: the file holds no empty string anywhere (`optionalString` in the project package). */
const text = (description: string, more: ConfigSchema = {}): ConfigSchema => ({
  description,
  type: "string",
  minLength: 1,
  ...more,
});

/** One of a list of names. */
const oneOf = (
  description: string,
  choices: readonly string[],
  more: ConfigSchema = {},
): ConfigSchema => ({
  description,
  type: "string",
  enum: choices,
  ...more,
});

/**
 * What draws, as it is written: a library alone, or one with the major it is
 * generated for (`mui@7`). Only a library a React app can use, since that is
 * the one framework a project's web side is written for.
 */
const uiChoices: readonly string[] = available(uiLibraryIds, uiLibraries)
  .filter((id) => uiLibraries[id].frameworks.includes("react"))
  .flatMap((id) => [
    id,
    ...(uiLibraries[id].majors?.supported ?? []).map((major) => `${id}@${major}`),
  ]);

const stateChoices: readonly string[] = available(stateLibraryIds, stateLibraries).filter((id) =>
  stateLibraries[id].frameworks.includes("react"),
);

// A `default` is stated only where writing it down is the same as leaving the
// key out, in every project. "logs" and "audit" each mean something when left
// out and state none: "logs" is refused in a TypeScript project and "audit"
// in one with no routes, and whatever reads a default as a value to start
// from (a form generated from this schema does) would write a config that is
// refused for a key nobody chose.
const SERVER: Readonly<Record<(typeof SERVER_KEYS)[number], ConfigSchema>> = {
  api: oneOf(
    "What answers HTTP. Left out, no routes are written. axum makes the project a Rust crate.",
    available(apiFrameworkIds, apiFrameworks),
  ),
  db: oneOf("What stores records.", available(databaseIds, databases)),
  client: oneOf(
    'A typed client for the routes. It needs "api", and in a Rust project a "web" section.',
    available(apiClientIds, apiClients),
  ),
  auth: oneOf(
    'How a caller is identified. Left out, it is "none": the routes are open. With anything else, every resource says who each of its operations is open to ("access").',
    available(authIds, auths),
    { default: NO_AUTH },
  ),
  out: text("The folder each resource's folder is created in, relative to this file.", {
    default: DEFAULT_OUT,
  }),
  app: text(
    "The module that mounts every resource, such as src/app.ts, or src/app.rs in a Rust project. It is regenerated on every run. Left out, none is written and the project mounts its resources itself.",
  ),
  migrations: text(
    "The folder migrations are written to, relative to this file. Left out, none are written.",
  ),
  openapi: text(
    "The path the app serves its OpenAPI description at, such as /openapi.json. Left out, no description is generated or served.",
    { examples: ["/openapi.json"] },
  ),
  logs: oneOf(
    'A Rust project only: how a route says why it answered 500. Left out, it is "stderr".',
    AXUM_LOGS,
  ),
  audit: oneOf(
    'What the routes put on record: every attempt to change a record, or every read as well. Left out, it is "writes". It needs "api".',
    AUDITED,
  ),
  imports: oneOf(
    'What a relative import in a generated TypeScript file ends in: "js" for a project TypeScript checks with "module": "NodeNext", "ts" for one Node runs unbuilt. Left out, nothing, as a bundler\'s project writes them.',
    IMPORT_ENDINGS,
  ),
};

const WEB: Readonly<Record<(typeof WEB_KEYS)[number], ConfigSchema>> = {
  state: oneOf(
    'What holds a form\'s values. Given, each resource that takes writes gets its form. It needs "api" under "server".',
    stateChoices,
  ),
  ui: oneOf(
    "What draws every component, alone or with the major version it is generated for.",
    uiChoices,
  ),
  list: oneOf(
    'A table of each resource\'s records, or the table and the page they are managed on. It needs "client" under "server".',
    listKinds,
  ),
  out: text(
    "A Rust project only, and required there: the folder each resource's TypeScript goes in, such as web/src/resources.",
  ),
  app: text(
    'A .tsx module that lists every resource\'s page, for an app to mount. It needs "list" to be "page".',
  ),
};

/**
 * Who an operation is open to: one of the two words, or a list of roles.
 * Every part of it is something `readAccess` refuses: a list of no roles, a
 * role with no name, one of the two words written as a role, and a role
 * named twice.
 */
const GRANT_WORDS = ["anyone", "signed-in"] as const;

const grant = (rule: string): ConfigSchema => ({
  description: `Who "${rule}" is open to: "anyone", "signed-in", or a list of the roles that may.`,
  anyOf: [
    { type: "string", enum: GRANT_WORDS },
    {
      // What a form made from this schema calls the list, beside the two
      // words: formation reads the choice as "one of these words, or a list".
      title: "Named roles",
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "string", pattern: "\\S", not: { enum: GRANT_WORDS } },
    },
  ],
});

const RESOURCE: Readonly<Record<(typeof RESOURCE_KEYS)[number], ConfigSchema>> = {
  schema: text("The schema file, relative to this file.", { examples: ["schemas/task.json"] }),
  library: oneOf(
    "What the schema is written in, where its extension does not say.",
    available(schemaLibraryIds, schemaLibraries),
  ),
  select: text("For a document that holds several schemas: which one."),
  export: text("For a Zod module: which export."),
  name: text("The resource's name, where it is not to be the schema's own."),
  key: text("The property a record is known by. Left out, it is id."),
  plural: text("The name's plural, where adding an s is not it."),
  label: text(
    "The top-level field a record is shown by where another record points at it: text or a number. Left out, the first of name, title, label and displayName that is required text, and with none, the key.",
  ),
  operations: {
    description: "Which operations the resource has. Left out, it has all of them.",
    type: "array",
    items: { type: "string", enum: operations },
  },
  access: {
    description:
      'Who may do what: a rule for an operation, or "read" for reading and listing and "write" for the three that change a record. Required in a project that identifies its callers.',
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(accessRules.map((rule) => [rule, grant(rule)])),
    examples: [{ read: "signed-in", write: ["maintainer"], delete: ["admin"] }],
  },
};

const ROOT: Readonly<Record<(typeof ROOT_KEYS)[number], ConfigSchema>> = {
  $schema: text(
    "Where an editor finds this schema. formation does not read it, and keeps it when it writes the file back.",
  ),
  server: {
    description: "The service: what answers HTTP, what stores records, and where the files go.",
    type: "object",
    additionalProperties: false,
    properties: SERVER,
  },
  web: {
    description:
      'What is written for a browser, for every resource. Left out, nothing is. It needs "state", "list" or both.',
    type: "object",
    additionalProperties: false,
    properties: WEB,
    required: ["ui"],
  },
  resources: {
    description: "The resources, one entry for each schema.",
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: RESOURCE,
      required: ["schema"],
    },
  },
};

/** The schema of `formation.config.json`, as this build of formation reads the file. */
export const configSchema = (): ConfigSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: CONFIG_FILE,
  description:
    "A formation project: which schemas are resources, and what is generated for each. Read by `formation add` and `formation sync`.",
  type: "object",
  additionalProperties: false,
  properties: ROOT,
});

/** The schema as the bytes of its file: two spaces, and a line end at the end. */
export const configSchemaText = (): string => `${JSON.stringify(configSchema(), null, 2)}\n`;
