import { AXUM_LOGS } from "@formationjs/api-axum";
import {
  LAYOUT_COLUMNS,
  THEME_COLOR,
  THEME_DENSITIES,
  THEME_FONT,
  THEME_MODES,
  THEME_RADIUS_MAX,
} from "@formationjs/core";
import type { THEME_KEYS } from "@formationjs/core";
import type {
  FORM_SECTION_KEYS,
  LAYOUT_KEYS,
  RESOURCE_KEYS,
  ROOT_KEYS,
  SERVER_KEYS,
  WEB_KEYS,
} from "@formationjs/project";
import {
  CONFIG_FILE,
  DEFAULT_OUT,
  DETAILS_BLANK,
  NO_AUTH,
  UNDER_AS,
  UNDER_KEYS,
  WAKES,
} from "@formationjs/project";
import {
  agentSurfaceIds,
  agentSurfaces,
  apiClientIds,
  apiClients,
  apiFrameworkIds,
  apiFrameworks,
  authIds,
  auths,
  databaseIds,
  dataLibraries,
  dataLibraryIds,
  databases,
  graphIds,
  graphs,
  schemaLibraries,
  schemaLibraryIds,
  stateLibraries,
  stateLibraryIds,
  uiLibraries,
  uiLibraryIds,
} from "@formationjs/registry";
import { ALL_RECORDS, AUDITED, accessRules, operations, recordRules } from "@formationjs/resource";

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
  type?: "object" | "array" | "string" | "integer" | "boolean";
  properties?: Readonly<Record<string, ConfigSchema>>;
  required?: readonly string[];
  /** `false` for a section, whose keys are a list. A schema where the keys are a schema author's own words. */
  additionalProperties?: false | ConfigSchema;
  items?: ConfigSchema;
  enum?: readonly string[];
  minLength?: number;
  pattern?: string;
  minItems?: number;
  uniqueItems?: true;
  minimum?: number;
  maximum?: number;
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
 * One of a list of names the registry may list none of today: a choice whose
 * every library is still planned. No value is then one formation takes, and
 * the schema says so by taking none. An `enum` of nothing would say the same
 * and is not a schema a validator compiles, and a list of the planned names
 * would offer an editor a value the next `formation sync` refuses.
 *
 * Worked out from the list and not written for today, so that the day a
 * library is made available the key offers it with no edit here.
 */
const oneOfThoseBuilt = (description: string, choices: readonly string[]): ConfigSchema =>
  choices.length > 0 ? oneOf(description, choices) : { ...text(description), not: {} };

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

/** What "graphql" says when the routes are the one surface: the same as saying nothing. */
const NO_GRAPH = "none";

/** What "mcp" says when there is no endpoint for an agent: the same as saying nothing. */
const NO_AGENT_SURFACE = "none";

/**
 * The data libraries the registry names and nothing writes yet. Said where an
 * editor shows the key, because the key offers none of them: somebody who
 * has read that a data layer is coming should not have to guess its name to
 * find out that it has not come.
 */
const dataPlanned: readonly string[] = dataLibraryIds.filter(
  (id) => dataLibraries[id].status === "planned",
);

// A `default` is stated only where writing it down is the same as leaving the
// key out, in every project. "logs" and "audit" each mean something when left
// out and state none: "logs" is refused in a TypeScript project and "audit"
// in one with no routes, and whatever reads a default as a value to start
// from (a form generated from this schema does) would write a config that is
// refused for a key nobody chose.
const SERVER: Readonly<Record<(typeof SERVER_KEYS)[number], ConfigSchema>> = {
  api: oneOf(
    "What answers HTTP. Left out, no routes are written. axum makes the project a Rust crate, and spring a Java project that Gradle builds.",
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
  out: text(
    "The folder each resource's folder is created in, relative to this file. In a Java project it is the folder of the project's package, such as src/main/java/com/example/shop.",
    {
      default: DEFAULT_OUT,
    },
  ),
  app: text(
    'The module that mounts every resource, such as src/app.ts, or src/app.rs in a Rust project. It is regenerated on every run. Left out, none is written and the project mounts its resources itself. A Java project has to have it: Application.java, in the folder "out" names.',
  ),
  migrations: text(
    "The folder migrations are written to, relative to this file. Left out, none are written. A Java project has to have it: src/main/resources/db/changelog/migrations, where Liquibase looks.",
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
  // The words the registry lists as available, like every choice above. Which
  // API each is built beside is in the words, since a choice of one key cannot
  // be held to the value of another here: `sync` refuses the pair by name.
  graphql: oneOf(
    'A second surface over the same resources, beside the routes: GraphQL. "graph" answers queries and mutations at POST /graphql, through the handlers the routes ask: one record, a list, the record a field points at, and a create, a replace, a revise and a delete of a resource that has them. It needs "api" to be "hono", "express", "fastify", "axum" or "spring", an "app" module, and among the project\'s dependencies what answers it uses: the graphql package, beside "axum" the crates apollo-compiler and apollo-parser, or beside "spring" the library com.graphql-java:graphql-java. "subgraph" is the same as a subgraph of Apollo Federation 2, which a gateway joins to other services: it says which types a record can be asked of by its key, and answers _service and _entities. It needs "api" to be "hono", "express", "fastify" or "axum". Left out, it is "none", and nothing is written for it.',
    available(graphIds, graphs),
    { default: NO_GRAPH },
  ),
  mcp: oneOf(
    'A surface for an agent over the same resources, beside the routes: the project\'s own MCP endpoint. "tools" answers at POST /mcp with a tool to list, to read and to create for each resource that has the operation, through the handlers the routes ask, so the same access rules, record rules and audit hold. It needs "api" to be "hono" and an "app" module, and no package. Left out, it is "none", and nothing is written for it.',
    available(agentSurfaceIds, agentSurfaces),
    { default: NO_AGENT_SURFACE },
  ),
};

/** A colour, as `parseTheme` reads one: its own pattern, as a schema writes a pattern. */
const colour = (description: string): ConfigSchema =>
  text(description, { pattern: THEME_COLOR.source, examples: ["#0b5fff"] });

/**
 * The theme's tokens, each held to the rule `parseTheme` holds it to: the
 * lists and the patterns are the ones it reads by (`theme.ts` in core), so
 * neither can come to allow what the other refuses. A record over the
 * tokens, so that one added there with no entry here does not compile.
 */
const THEME: Readonly<Record<(typeof THEME_KEYS)[number], ConfigSchema>> = {
  mode: oneOf(
    "Light, dark, or whichever of the two the reader's system asks for. Left out, it is the UI library's own, which is light.",
    THEME_MODES,
  ),
  primary: colour("The colour of what is pressed and what is on, as #rgb or #rrggbb."),
  secondary: colour("The colour that stands beside the primary one, as #rgb or #rrggbb."),
  radius: {
    description: "How round a corner is, in pixels.",
    type: "integer",
    minimum: 0,
    maximum: THEME_RADIUS_MAX,
  },
  density: oneOf(
    'How much room controls take. Left out, it is "comfortable", the UI library as it comes.',
    THEME_DENSITIES,
  ),
  font: text(
    "A font family as CSS writes one. No font is fetched or bundled for it: it names what the reader's machine has.",
    { pattern: THEME_FONT.source, examples: ["Inter, system-ui, sans-serif"] },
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
  theme: {
    description:
      'What the app looks like, as a few tokens, each of which may be left out. Given, a module that puts them to use in the UI library is written beside "app", as theme.ts. It needs "app". With shadcn, "secondary" changes nothing.',
    type: "object",
    additionalProperties: false,
    properties: THEME,
    examples: [{ mode: "system", primary: "#0b5fff", radius: 8 }],
  },
  data: oneOfThoseBuilt(
    `What the generated pages keep answers in: one cache for a caller, which every page reads through. Left out, each page keeps its own. It needs "list" to be "page", and "app", and the library among the project's packages: the run says which to add. The cache is one caller's, is in memory and is never stored.${
      dataPlanned.length === 0
        ? ""
        : ` On the roadmap and not built yet: ${dataPlanned.join(", ")}.`
    }`,
    available(dataLibraryIds, dataLibraries),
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

/** A field of the resource, by its name. Which names there are is the schema's to say, when the project is generated. */
const fieldNames = (description: string, more: ConfigSchema = {}): ConfigSchema => ({
  description,
  type: "array",
  uniqueItems: true,
  items: { type: "string", minLength: 1 },
  ...more,
});

const [FEWEST_COLUMNS = 1] = LAYOUT_COLUMNS;
const MOST_COLUMNS = LAYOUT_COLUMNS[LAYOUT_COLUMNS.length - 1] ?? FEWEST_COLUMNS;

const FORM_SECTION: Readonly<Record<(typeof FORM_SECTION_KEYS)[number], ConfigSchema>> = {
  title: text("What stands over the section. Left out, nothing does."),
  columns: {
    description:
      "How many columns the section's fields are drawn in, where the screen has room. Left out, it is 1.",
    type: "integer",
    minimum: FEWEST_COLUMNS,
    maximum: MOST_COLUMNS,
  },
  fields: fieldNames("The top-level fields in the section, in the order they are drawn.", {
    minItems: 1,
  }),
  wide: fieldNames("Those of the section's fields that take a whole row of it."),
};

const UNDER: Readonly<Record<(typeof UNDER_KEYS)[number], ConfigSchema>> = {
  list: text("The path of the resource whose records are listed, as its address spells it.", {
    examples: ["replies"],
  }),
  by: text("The top-level field of those records that points at this one.", {
    examples: ["noticeId"],
  }),
  as: {
    description:
      'What those records are drawn as (from 0.8.2). "list" is their own page, a table with what narrows it. "stream" is the records themselves, oldest first, each new one as it comes with nothing pressed, and the form under them for whoever may create: a conversation, a log. It needs "follow" on that resource. Left out, it is "list".',
    type: "string",
    enum: UNDER_AS,
  },
};

const LAYOUT: Readonly<Record<(typeof LAYOUT_KEYS)[number], ConfigSchema>> = {
  form: {
    description:
      "The sections of the resource's form, in order. A field of the form that no section names is not dropped: it comes after them, and the run says which. A field is named once.",
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: FORM_SECTION,
      required: ["fields"],
    },
  },
  given: fieldNames(
    "The top-level fields the form has no control for, because the screen that draws it knows their values: the thread an answer is in, the parent a child is added to. The generated form takes them as a required prop, `given`, and sends them with what is typed. The list page cannot know them, so it has no New button. A field is not named both here and in a section of `form`.",
    { minItems: 1 },
  ),
  list: fieldNames(
    "The top-level fields that are the columns of the resource's table, in order. One not named has no column.",
    { minItems: 1 },
  ),
  details: fieldNames(
    "The top-level fields one record read on its own shows, in order. One not named is not shown. Left out, every field is, in the form's sections.",
    { minItems: 1 },
  ),
  detailsBlank: {
    description:
      'Whether one record read on its own shows a field that holds nothing: "show" says it is not set, and "hide" leaves the field out, its name with it. It is for the whole record. Left out, it is "show".',
    type: "string",
    enum: DETAILS_BLANK,
  },
  under: {
    description:
      'The lists drawn under one record on its own page, in order: each of another resource\'s records that point at it, held to those. New is offered there and gives the record to what it makes. A resource is listed once. It needs "app" under "web".',
    type: "array",
    minItems: 1,
    items: {
      type: "object",
      additionalProperties: false,
      properties: UNDER,
      required: ["list", "by"],
    },
    examples: [[{ list: "replies", by: "noticeId" }]],
  },
};

/**
 * Which records a rule is about: the word for all of them, or the name of a
 * field. Some text that is not blank, which is all `readRecords` asks of it:
 * whether the name is a field, and one a rule can go by, is known where the
 * schema is and is said when the project is generated.
 */
const recordRule = (rule: string): ConfigSchema => ({
  description: `Which records "${rule}" is about: "${ALL_RECORDS}", or the name of the field that says whose a record is.`,
  type: "string",
  pattern: "\\S",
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
  records: {
    description:
      'Which of its records a caller is given, among those "access" lets them ask for: "read" for seeing one, and "write" for changing one, or "update" and "delete" apart. Each is "all", or the name of one of the record\'s own fields: one the server fills with who created the record ("x-formation-caller"), a list of callers\' names, or for "read" a field that points at another record. It needs "auth", and can only narrow what "access" opens.',
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(recordRules.map((rule) => [rule, recordRule(rule)])),
    examples: [{ read: "members", write: "author" }],
  },
  moves: {
    description:
      'Who may move one of its records to a word of its state, besides whoever may update the record: a grant by the word moved to, for a resource whose schema gives a field moves ("x-formation-moves"). A word with no grant asks nothing more, and a move the schema does not list is refused whoever asks. It needs "auth", and can only narrow what "access" opens for an update.',
    type: "object",
    // Any key: the words are a field's own, which the schema knows and this
    // file does not. A word no move leads to is said when the project is generated.
    additionalProperties: {
      ...grant("it"),
      description:
        'Who may move a record to this word: "anyone", "signed-in", or a list of the roles that may.',
    },
    examples: [{ approved: ["approver"], rejected: ["approver"] }],
  },
  follow: {
    description:
      'Whether a caller may follow the list: be sent its records on one connection, and then each new one as it is made. Left out, or false, no route offers it. The list has to be in the order its records were made (a required, read-only date and time such as "createdAt"), and "api" has to be hono, express, fastify or axum.',
    type: "boolean",
  },
  wake: oneOf(
    'Whether a record this process stored ends the wait of whoever follows the list, so that they are sent it within about a tenth of a second and not at their next turn, which comes every two seconds. Only beside "follow": true. Left out, it is settled by what the list hides: a list that keeps no record from anybody who may list it ("records" has no "read", or "all") is woken, and one whose "records" keep some from some callers is not, so that a write there makes nobody look. "never": the list is not woken, whatever it hides. "shows-writes": it is woken also where records are hidden. A caller who is not given a record that was written is sent nothing for it, and can tell from when their own next record or comment comes that something was written, and about when. Never what, by whom or for whom. Every run says so. Several processes change none of this: a wake is within one process. The Rust server (axum) has no wake yet: a list followed there keeps to its turns, and "shows-writes" is refused.',
    WAKES,
  ),
  layout: {
    description:
      'Where the resource\'s fields go: the sections of its form, the fields the form is given and does not ask for, the columns of its table, what one record read on its own shows, and the lists drawn under it. Top-level fields only, by name. It needs a "web" section that writes what it lays out.',
    type: "object",
    additionalProperties: false,
    properties: LAYOUT,
    examples: [
      {
        form: [
          { title: "Task", columns: 2, fields: ["title", "status", "notes"], wide: ["notes"] },
        ],
        list: ["title", "status"],
      },
    ],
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
