import type { Diagnostic, Outcome } from "@formationjs/core";
import {
  failed,
  hiddenCharacters,
  jsonText,
  ok,
  fewest,
  lookAlikes,
  markedTwice,
  legible,
  withoutByteOrderMark,
} from "@formationjs/core";

import type { ResourceLayout, ThemeConfig } from "./shape.js";
import { orderedLayout, orderedTheme, parseLayout, parseTheme } from "./shape.js";

/**
 * The project file: which resources a project has, and what each is generated
 * for.
 *
 * A single `formation resource` run is described by its flags. A project is
 * several such runs that have to stay in step (the file that mounts the routes
 * has to know about all of them), so the flags are written down once, here,
 * and `formation sync` replays them.
 *
 * It is JSON, not a TypeScript module, on purpose. A config that is code has
 * to be executed to be read, cannot be rewritten by a tool without parsing a
 * program, and can do anything. This file is read with `JSON.parse`, written
 * back with `JSON.stringify`, and a coding agent can add a resource by editing
 * three lines of it.
 */

/** The file's name, looked for in the directory a command runs in. */
export const CONFIG_FILE = "formation.config.json";

/**
 * What `"wake"` may say of a followed list: whether a record its own process
 * stored ends the wait of whoever follows it, where the entry does not leave
 * that to what the list hides. The words are the config's, so they are held
 * here. What each means is said where it is generated from (`Wake` in
 * `@formationjs/resource`, which this package does not read): whoever hands an
 * entry on does not compile if this set has a word that one lacks.
 */
export type Wake = "never" | "shows-writes";

export const WAKES: readonly Wake[] = ["never", "shows-writes"];

export type ResourceEntry = Readonly<{
  /** The schema file, relative to the config file. */
  schema: string;
  /** What the schema is written in (zod, json-schema, openapi), when its extension does not say. */
  library?: string;
  /** For a document holding several schemas: which one. */
  select?: string;
  /** For a Zod module: which export. */
  export?: string;
  name?: string;
  key?: string;
  plural?: string;
  /**
   * The top-level field a record is shown by where another record points at
   * it. Left out, the first of `name`, `title`, `label` and `displayName`
   * that is required text, and with none of those, the key.
   */
  label?: string;
  operations?: readonly string[];
  /**
   * Who may do what to it: a rule per operation, as written. Held here as the
   * object it was, and read by whoever generates from it (`readAccess` in
   * `@formationjs/resource`), which is where what a rule may say is known. Like
   * `operations`, whose names this file does not judge either.
   */
  access?: Readonly<Record<string, unknown>>;
  /**
   * Which of its records a caller is given, among those `access` lets them
   * ask for: a rule for seeing one and for changing one, as written. Held as
   * the object it was, for the reason `access` is, and read by whoever
   * generates from it (`readRecords` in `@formationjs/resource`): what a rule
   * may name is a field of the schema, which this file does not open.
   */
  records?: Readonly<Record<string, unknown>>;
  /**
   * Who may move one of its records to a word of its state, besides whoever
   * may update the record: a grant by the word moved to, as written. Held as
   * the object it was, for the reason `access` is, and read by whoever
   * generates from it (`readMoves` in `@formationjs/resource`): the words are
   * a field's in the schema, which this file does not open.
   */
  moves?: Readonly<Record<string, unknown>>;
  /**
   * Whether a caller may follow its list: be sent its records on one
   * connection, and then each new one as it is made. Left out, or false, no
   * route offers it. Whether a list can be followed turns on the schema, so
   * that is said where the schema is read (`resourceFromForm`).
   */
  follow?: boolean;
  /**
   * Whether a write in the same process ends the wait of whoever follows the
   * list. Left out, that is settled by what the list hides: no wake where its
   * `records` keep some from somebody who may list it, and one where they keep
   * none. One of `WAKES` settles it by name. Held to that set here, and to
   * standing beside `"follow": true`, since both are matters of this file's
   * and not of the schema's.
   */
  wake?: Wake;
  /**
   * Where its fields go: the sections of its form, and the columns of its
   * table. Unlike the rest of an entry it is held to its rules when the file
   * is read (`parseLayout`), all but whether a field it names is one the
   * schema has, which is asked once the schema is read.
   */
  layout?: ResourceLayout;
}>;

export type ServerConfig = Readonly<{
  api?: string;
  db?: string;
  client?: string;
  /**
   * How the service finds out who is calling: `oidc` or `client-certificate`,
   * or `none` for routes that are open. Left out, it is `none`. Anything else, and every resource has to
   * say who each of its operations is open to (`access`).
   */
  auth?: string;
  /** The directory each resource's folder is created in, relative to the config file. */
  out: string;
  /** The module that mounts every resource. Left out, none is written. */
  app?: string;
  /**
   * The directory migrations are written to, relative to the config file. Left
   * out, none are written, and each resource's `table.sql` is all there is.
   */
  migrations?: string;
  /**
   * The path the app serves its own OpenAPI document at, such as
   * `/openapi.json`. Left out, the routes are not described at all.
   */
  openapi?: string;
  /**
   * How a Rust project's routes say why they answered 500: `stderr` for a
   * line on standard error, or `tracing` for an event of the `tracing` crate,
   * which the crate then has to list and set up a subscriber for. Left out,
   * it is `stderr`, and that is the point of its being a key at all: a
   * project created before there was a choice says nothing here, and is
   * written as it always was. Like every name under `server` it is not
   * judged here, and neither is whether the project is one that has routes in
   * Rust: both are, where the project is generated.
   */
  logs?: string;
  /**
   * What the project's routes put on record: `writes` for an entry of every
   * attempt to change a record, or `reads-and-writes` for an entry of every
   * list and every read as well. Left out, it is `writes`, for the reason
   * `logs` has a meaning when left out: a project created before there was a
   * choice says nothing here, and is written as it always was. A record of
   * reads is most of what is then kept, and every entry names who asked, so
   * no template sets it and a project turns it on by writing it here. Like
   * every name under `server` it is not judged here.
   */
  audit?: string;
  /**
   * What a relative import in a generated TypeScript file ends in: `js` for
   * the file it is built to, as `"module": "NodeNext"` asks, or `ts` for the
   * file it is, as a program Node runs unbuilt does. Left out, nothing, which
   * is how a bundler's project writes them and how every template of
   * formation's does. Under `server` although it is as true of a web side:
   * that is where a project says what it is, and `web` is what is drawn.
   */
  imports?: string;
  /**
   * A second surface over the same resources, beside the routes: `graph` for
   * a GraphQL schema of the service, `subgraph` for the same with what a
   * gateway needs to join it to others, or `none`. Left out, it is `none`,
   * and nothing is written that was not written before there was a key.
   *
   * A word and not a path, unlike `openapi`: the surface is served at one
   * fixed place, so what a project chooses is which kind it is. It has no
   * key on a resource. A graph opens what each resource's `access` opens and
   * nothing else, since it asks the handlers the routes ask. Like every name
   * under `server` it is not judged here: the registry says which words there
   * are and which of them is built.
   */
  graphql?: string;
  /**
   * A surface for an agent over the same resources, beside the routes: the
   * project's own MCP endpoint. `tools` for a tool to list, to read and to
   * create for each resource, or `none`. Left out, it is `none`, and nothing
   * is written that was not written before there was a key.
   *
   * A word and not a path, for the reason `graphql` is: the endpoint is at
   * one fixed place. It has no key on a resource either. A tool opens what a
   * resource's `access` opens and nothing else, since it asks the handler the
   * route asks. Not judged here: the registry says which words there are.
   */
  mcp?: string;
}>;

/**
 * What is written for a browser, for every resource: its form, a table of its
 * records, the page those are managed on.
 *
 * One section for the project and not a key on each resource, because the
 * choice it holds is the app's: two resources drawn by two UI libraries is not
 * something a project means. Which resources get what follows from what each
 * can do. One with no `list` operation gets no table, and one that takes no
 * writes gets no form, without either having to say so.
 *
 * Like `server`, the names in it are not judged here: whether `mui` is a UI
 * library is the registry's to say, when the project is generated.
 */
export type WebConfig = Readonly<{
  /** What holds a form's values, such as `zustand`. Given, each resource that takes writes gets its form. */
  state?: string;
  /** What draws all of it, such as `mui` or `shadcn`. */
  ui: string;
  /**
   * `table`, or `page` for the table and the page around it. Given, each
   * resource that can be listed gets one.
   */
  list?: string;
  /**
   * The directory the folder of each resource's web side is created in,
   * relative to the config file, in a project whose service is written in
   * another language: `web/src/resources` beside a crate whose resources are
   * modules under `src`. What is written for a browser is TypeScript, and has
   * no place in a folder of Rust, so there the project has to name a second
   * one.
   *
   * Only such a project says it. Beside TypeScript routes the same files are
   * written beside the routes, under the server's `out`, and a second place
   * named there would be one nothing is written into. Which of the two a
   * project is, is not this file's to know: the name under `api` is not
   * judged here either, so the key is read and kept, and held against the
   * language where the project is generated.
   */
  out?: string;
  /**
   * The module that lists every resource's page, for an app to draw its
   * navigation from, relative to the config file. Left out, none is written.
   * It lists pages, so it needs `list` to be `page`.
   */
  app?: string;
  /**
   * What the app looks like, as a few tokens: light or dark, two colours, a
   * corner, a density, a font. Given, a module that makes the UI library's
   * theme from them is written beside `app`, which it therefore needs. Held
   * to its rules when the file is read (`parseTheme`); whether the UI
   * library is one a theme is written for is judged with the rest of `web`.
   */
  theme?: ThemeConfig;
  /**
   * What the generated pages keep answers in, such as `tanstack-query`: one
   * cache for a caller, which every page reads through, so that two pages
   * that show one record are told one thing and a write on one is seen on
   * the other. Left out, each page keeps what it was answered for itself, as
   * every page did before there was a choice. Like `ui`, the name is not
   * judged here: whether it is a library, and one a project can be written
   * with, is the registry's to say when the project is generated, with what
   * else it needs (`list` as `page`, and `app`).
   */
  data?: string;
}>;

export type ProjectConfig = Readonly<{
  /**
   * Where an editor finds the JSON Schema this file is checked against. It
   * means nothing to formation and is kept all the same: `formation add`
   * writes the config back, and a key that was read and not kept was a key
   * the first `add` took out of somebody's file.
   */
  $schema?: string;
  server: ServerConfig;
  /** Left out, nothing is written for a browser. */
  web?: WebConfig;
  resources: readonly ResourceEntry[];
}>;

export const DEFAULT_OUT = "src/resources";

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const invalid = (message: string, path: readonly string[], source: string): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  ...(path.length > 0 ? { path } : {}),
  source,
});

type Checked<T> = Readonly<{ value: T | undefined; problems: readonly Diagnostic[] }>;

/** A key that is not known is refused rather than ignored: it is almost always a typo. */
const unknownKeys = (
  record: JsonRecord,
  known: readonly string[],
  path: readonly string[],
  source: string,
): readonly Diagnostic[] =>
  Object.keys(record)
    .filter((key) => !known.includes(key))
    .map((key) =>
      invalid(`Unknown key "${key}". Known here: ${known.join(", ")}.`, [...path, key], source),
    );

const optionalString = (
  record: JsonRecord,
  key: string,
  path: readonly string[],
  source: string,
): Checked<string> => {
  const value = record[key];

  return value === undefined
    ? { value: undefined, problems: [] }
    : typeof value === "string" && value !== ""
      ? { value, problems: [] }
      : {
          value: undefined,
          problems: [invalid(`"${key}" must be a non-empty string.`, [...path, key], source)],
        };
};

// The four lists below are every key the file may hold, and are exported for
// whoever describes the file to somebody else: the JSON Schema an editor checks
// it against is built from them (`configSchema` in `@formationjs/cli`), so a key
// added here is a key that schema has, or a test fails.
export const ROOT_KEYS = ["$schema", "server", "web", "resources"] as const;
// `out` before `app`, as under `server`: where each resource goes, then the
// one module that is about all of them.
const WEB_STRINGS = ["state", "ui", "list", "out", "app"] as const;
// `theme` and then `data` last, for the reason the keys under `server` are
// in the order they came. `data` is text and is not among the strings above
// for that reason alone: they are read in one pass, in their order, and it
// comes after a key that is not one of them.
export const WEB_KEYS = [...WEB_STRINGS, "theme", "data"] as const;
// `logs`, then `audit`, then `imports`, then `graphql`, then `mcp` last, in
// the order they came: a key added at the end is one line added to a config
// written back, where anywhere else it would move others.
export const SERVER_KEYS = [
  "api",
  "db",
  "client",
  "auth",
  "out",
  "app",
  "migrations",
  "openapi",
  "logs",
  "audit",
  "imports",
  "graphql",
  "mcp",
] as const;
const RESOURCE_STRINGS = ["library", "select", "export", "name", "key", "plural", "label"] as const;
// `records` after `access`: what it says narrows what `access` said just before
// it, and `moves` after `records` for the same reason. `follow` after all
// three, since a list is followed by whoever they let list it, and `wake`
// after `follow`, which it is said of. `layout` last, as what a resource
// looks like comes after what it is.
export const RESOURCE_KEYS = [
  "schema",
  ...RESOURCE_STRINGS,
  "operations",
  "access",
  "records",
  "moves",
  "follow",
  "wake",
  "layout",
] as const;

/** What `auth` says when routes are open: the same as saying nothing. */
export const NO_AUTH = "none";

/** Whether a project identifies its callers, and so has rules for its resources to state. */
export const identifiesCallers = (config: ProjectConfig): boolean =>
  config.server.auth !== undefined && config.server.auth !== NO_AUTH;

/**
 * The rules a resource starts with in a project that identifies its callers,
 * when nobody has said otherwise: a starter resource, or one added without
 * rules of its own. Every operation is open to whoever is signed in. It is the
 * narrowest rule that can be written without inventing a role, and a role
 * invented here would be one no identity provider hands out. It is written
 * into the config file, never assumed: what the file does not say is not
 * granted.
 */
export const STARTER_ACCESS: NonNullable<ResourceEntry["access"]> = {
  read: "signed-in",
  write: "signed-in",
};

const defined = <T extends JsonRecord>(record: T): T =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;

const parseServer = (value: unknown, source: string): Checked<ServerConfig> => {
  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalid('"server" must be an object: which API, database and client.', ["server"], source),
      ],
    };
  }

  const fields = SERVER_KEYS.map(
    (key) => [key, optionalString(value, key, ["server"], source)] as const,
  );
  const problems = [
    ...unknownKeys(value, SERVER_KEYS, ["server"], source),
    ...fields.flatMap(([, checked]) => checked.problems),
  ];
  const strings = Object.fromEntries(fields.map(([key, checked]) => [key, checked.value]));

  return {
    value:
      problems.length > 0
        ? undefined
        : (defined({ ...strings, out: strings["out"] ?? DEFAULT_OUT }) as ServerConfig),
    problems,
  };
};

const parseWeb = (value: unknown, source: string): Checked<WebConfig> => {
  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalid(
          '"web" must be an object: what draws each resource\'s components ("ui"), and which of them to write ("state" for its form, "list" for a table or a page).',
          ["web"],
          source,
        ),
      ],
    };
  }

  const fields = WEB_STRINGS.map(
    (key) => [key, optionalString(value, key, ["web"], source)] as const,
  );
  const theme =
    value["theme"] === undefined ? undefined : parseTheme(value["theme"], ["web", "theme"], source);
  const data = optionalString(value, "data", ["web"], source);
  const problems = [
    ...unknownKeys(value, WEB_KEYS, ["web"], source),
    ...fields.flatMap(([, checked]) => checked.problems),
    ...(theme?.problems ?? []),
    ...data.problems,
    // The one key every component needs. Which of the other two is there says
    // what to write, and a section with neither is judged where the project is
    // generated, beside everything else that is about what it asks for.
    ...(value["ui"] === undefined
      ? [
          invalid(
            '"web" needs "ui": what draws each resource\'s components, such as "mui" or "shadcn".',
            ["web", "ui"],
            source,
          ),
        ]
      : []),
  ];

  return {
    value:
      problems.length > 0
        ? undefined
        : (defined({
            ...Object.fromEntries(fields.map(([key, checked]) => [key, checked.value])),
            theme: theme?.value,
            data: data.value,
          }) as WebConfig),
    problems,
  };
};

const isWake = (value: unknown): value is Wake => WAKES.some((wake) => wake === value);

const parseResource = (value: unknown, index: number, source: string): Checked<ResourceEntry> => {
  const path = ["resources", String(index)];

  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [invalid("A resource must be an object with a schema.", path, source)],
    };
  }

  const schema = value["schema"];
  const operations = value["operations"];
  const access = value["access"];
  const records = value["records"];
  const moves = value["moves"];
  const follow = value["follow"];
  const wake = value["wake"];
  const layout =
    value["layout"] === undefined
      ? undefined
      : parseLayout(value["layout"], [...path, "layout"], source);
  const strings = RESOURCE_STRINGS.map(
    (key) => [key, optionalString(value, key, path, source)] as const,
  );
  const operationsValid =
    operations === undefined ||
    (Array.isArray(operations) && operations.every((entry) => typeof entry === "string"));
  const problems = [
    ...unknownKeys(value, RESOURCE_KEYS, path, source),
    ...(typeof schema === "string" && schema !== ""
      ? []
      : [
          invalid(
            'A resource needs "schema": the path of its schema file.',
            [...path, "schema"],
            source,
          ),
        ]),
    ...strings.flatMap(([, checked]) => checked.problems),
    ...(operationsValid
      ? []
      : [invalid('"operations" must be a list of names.', [...path, "operations"], source)]),
    ...(access === undefined || isRecord(access)
      ? []
      : [
          invalid(
            '"access" must be an object of rules, such as { "read": "signed-in", "write": ["maintainer"] }.',
            [...path, "access"],
            source,
          ),
        ]),
    ...(records === undefined || isRecord(records)
      ? []
      : [
          invalid(
            '"records" must be an object of rules, such as { "read": "members", "write": "author" }.',
            [...path, "records"],
            source,
          ),
        ]),
    ...(moves === undefined || isRecord(moves)
      ? []
      : [
          invalid(
            '"moves" must be an object of grants by the word a record is moved to, such as { "approved": ["approver"] }.',
            [...path, "moves"],
            source,
          ),
        ]),
    ...(follow === undefined || typeof follow === "boolean"
      ? []
      : [
          invalid(
            '"follow" must be true or false: whether a caller may be sent each new record of the list as it is made.',
            [...path, "follow"],
            source,
          ),
        ]),
    ...(wake === undefined
      ? []
      : !isWake(wake)
        ? [
            invalid(
              `"wake" must be ${WAKES.map((word) => `"${word}"`).join(" or ")}: whether a record this process stored ends the wait of whoever follows the list. ${JSON.stringify(wake) ?? String(wake)} is neither.`,
              [...path, "wake"],
              source,
            ),
          ]
        : // Said of a `follow` that is a yes or a no. One that is neither is refused
          // above, and what `wake` stands beside is then not known.
          follow === undefined || follow === false
          ? [
              invalid(
                `"wake" is said of a list that is followed, and this one is not: "follow" is ${follow === undefined ? "left out" : "false"}. Set "follow" to true beside it, or leave "wake" out.`,
                [...path, "wake"],
                source,
              ),
            ]
          : []),
    ...(layout?.problems ?? []),
  ];

  return {
    value:
      problems.length > 0
        ? undefined
        : (defined({
            schema: schema as string,
            ...Object.fromEntries(strings.map(([key, checked]) => [key, checked.value])),
            ...(operations === undefined ? {} : { operations: operations as readonly string[] }),
            ...(access === undefined
              ? {}
              : { access: access as Readonly<Record<string, unknown>> }),
            ...(records === undefined
              ? {}
              : { records: records as Readonly<Record<string, unknown>> }),
            ...(moves === undefined ? {} : { moves: moves as Readonly<Record<string, unknown>> }),
            ...(follow === undefined ? {} : { follow: follow as boolean }),
            ...(wake === undefined ? {} : { wake: wake as Wake }),
            layout: layout?.value,
          }) as ResourceEntry),
    problems,
  };
};

/**
 * Every piece of text in the file that holds a character nobody can see, a
 * key or a value, at any depth.
 *
 * All of it and not a list of keys, because none of this file is prose. A
 * resource's name and its plural become a type, a folder, a path and a
 * table; a role is compared with what an identity provider sends; `out` and
 * `app` are where files are written; and the rest are names of things to
 * choose from. A zero-width space in any of them is a name that is not the
 * one it looks like, so each is refused by the function a schema's names are
 * refused by (`hiddenCharacters` in core), in the same words.
 */
const hiddenIn = (
  value: unknown,
  path: readonly string[],
  source: string,
): readonly Diagnostic[] =>
  typeof value === "string"
    ? hiddenCharacters(value, {
        place: `"${path.join(".")}" in the config file, "${legible(value)}",`,
        code: "project/config-invalid",
        path,
        source,
      })
    : Array.isArray(value)
      ? (value as readonly unknown[]).flatMap((entry, index) =>
          hiddenIn(entry, [...path, String(index)], source),
        )
      : isRecord(value)
        ? Object.entries(value).flatMap(([key, held]) => [
            ...hiddenCharacters(key, {
              place: `The key "${legible(key)}"${path.length === 0 ? "" : ` of "${path.join(".")}"`} in the config file`,
              code: "project/config-invalid",
              // The key as it can be read, so that the path does not hold
              // what the message is about and nobody can see.
              path: [...path, legible(key)],
              source,
            }),
            ...hiddenIn(held, [...path, legible(key)], source),
          ])
        : [];

const inFile = (path: readonly string[]): string =>
  path.length === 0 ? "the config file" : `"${path.join(".")}" in the config file`;

/**
 * Every list in the file, and every object's keys, with two entries that are
 * different and read as one: `admin` beside the same word in full-width
 * letters.
 *
 * Asked of every list and not of the ones known to hold roles, for the
 * reason `hiddenIn` asks every string: all of them are names somebody
 * compares. A list of roles is the one that matters most. A rule that lets
 * two roles write is read by a reviewer as letting one, and the second is
 * whatever an identity provider can be made to send. Asked by the function a
 * schema's names and options are asked by (`lookAlikes` in core).
 *
 * This is not a check for letters of another alphabet drawn like Latin ones.
 * `admin` with a Cyrillic first letter is a different word to Unicode in
 * every form it has, and telling the two apart takes a table this does not
 * hold (see `mixedScripts` in core's `schema-text.ts`).
 */
const alikeIn = (
  value: unknown,
  path: readonly string[],
  source: string,
): readonly Diagnostic[] => {
  const then =
    "Each is compared exactly with what it is matched against, and nobody reading the file could tell which of them was meant, so nothing was read. Change one of them, or take it out.";

  return Array.isArray(value)
    ? [
        ...lookAlikes(
          (value as readonly unknown[]).filter(
            (entry): entry is string => typeof entry === "string",
          ),
          {
            many: "entries",
            of: inFile(path),
            then,
            code: "project/config-invalid",
            path,
            source,
          },
        ),
        ...(value as readonly unknown[]).flatMap((entry, index) =>
          alikeIn(entry, [...path, String(index)], source),
        ),
      ]
    : isRecord(value)
      ? [
          ...lookAlikes(Object.keys(value), {
            many: "keys",
            of: inFile(path),
            then,
            code: "project/config-invalid",
            path,
            source,
          }),
          ...Object.entries(value).flatMap(([key, held]) => alikeIn(held, [...path, key], source)),
        ]
      : [];
};

export const parseConfig = (text: string, source: string): Outcome<ProjectConfig> => {
  const document = withoutByteOrderMark(text);
  const twice = markedTwice(document);

  // In words, and the same ones a schema file with two is refused in. Left
  // to the parser this was "not valid JSON" at character 1, about a
  // character nobody can see there.
  if (twice !== undefined) {
    return failed([invalid(`The config file cannot be read: ${twice}`, [], source)]);
  }

  const parsed = ((): Readonly<{ value: unknown }> | Readonly<{ message: string }> => {
    try {
      // Without the mark some editors begin a file with: a config saved from
      // Notepad is the config it shows.
      return { value: JSON.parse(document) as unknown };
    } catch (cause) {
      return { message: cause instanceof Error ? cause.message : String(cause) };
    }
  })();

  if ("message" in parsed) {
    return failed([invalid(`The config file is not valid JSON: ${parsed.message}`, [], source)]);
  }
  if (!isRecord(parsed.value)) {
    return failed([invalid("The config file must hold an object.", [], source)]);
  }

  const root = parsed.value;
  const hidden = hiddenIn(root, [], source);

  // Said alone. A key with a zero-width space in it is also a key that is
  // not known, and "unknown key" beside this would be the same character
  // reported twice, the second time without saying what it is.
  if (hidden.length > 0) return failed(fewest(hidden));

  const alike = alikeIn(root, [], source);

  if (alike.length > 0) return failed(fewest(alike));

  // Kept, not only allowed: see `ProjectConfig`. Held to being text because it
  // is written back, and what is written back is what was understood.
  const schema = optionalString(root, "$schema", [], source);
  const server = parseServer(root["server"] ?? {}, source);
  const web = root["web"] === undefined ? undefined : parseWeb(root["web"], source);
  const list = root["resources"] ?? [];
  const resources = Array.isArray(list)
    ? list.map((entry, index) => parseResource(entry, index, source))
    : undefined;
  const problems = [
    ...unknownKeys(root, ROOT_KEYS, [], source),
    ...schema.problems,
    ...server.problems,
    ...(web?.problems ?? []),
    ...(resources === undefined
      ? [invalid('"resources" must be a list.', ["resources"], source)]
      : resources.flatMap((entry) => entry.problems)),
  ];

  return problems.length > 0 || server.value === undefined || resources === undefined
    ? failed(problems)
    : ok({
        ...(schema.value === undefined ? {} : { $schema: schema.value }),
        server: server.value,
        ...(web?.value === undefined ? {} : { web: web.value }),
        resources: resources.flatMap((entry) => (entry.value === undefined ? [] : [entry.value])),
      });
};

/** Keys in one fixed order, so the same config is always the same bytes and a diff shows only what changed. */
const ordered = (record: JsonRecord, order: readonly string[]): JsonRecord =>
  Object.fromEntries(
    order.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]),
  );

export const serializeConfig = (config: ProjectConfig): string =>
  `${jsonText(
    {
      // First, which is where an editor's own tooling writes it.
      ...(config.$schema === undefined ? {} : { $schema: config.$schema }),
      server: ordered(config.server, SERVER_KEYS),
      ...(config.web === undefined
        ? {}
        : {
            web: ordered(
              {
                ...config.web,
                ...(config.web.theme === undefined
                  ? {}
                  : { theme: orderedTheme(config.web.theme) }),
              },
              WEB_KEYS,
            ),
          }),
      resources: config.resources.map((entry) =>
        ordered(
          {
            ...entry,
            ...(entry.layout === undefined ? {} : { layout: orderedLayout(entry.layout) }),
          },
          RESOURCE_KEYS,
        ),
      ),
    },
    2,
  )}\n`;

/** Two entries are the same resource when they read the same schema out of the same file. */
export const sameResource = (left: ResourceEntry, right: ResourceEntry): boolean =>
  left.schema === right.schema && left.select === right.select && left.export === right.export;

/**
 * The config with a resource added, or replaced where it was if it is already
 * there, so adding the same schema twice changes its options instead of
 * generating it twice.
 */
export const withResource = (config: ProjectConfig, entry: ResourceEntry): ProjectConfig => ({
  ...config,
  resources: config.resources.some((existing) => sameResource(existing, entry))
    ? config.resources.map((existing) =>
        sameResource(existing, entry)
          ? // Its rules are kept where the new entry states none. They are
            // written by hand and never by a flag, and adding a
            // schema again to change its key must not reopen who may delete it,
            // nor which records each caller is given, nor who may move one. Whether its list is followed,
            // whether a write wakes it, and its layout are kept for the same reason:
            // no flag writes any of them.
            {
              ...entry,
              ...(entry.access === undefined && existing.access !== undefined
                ? { access: existing.access }
                : {}),
              ...(entry.records === undefined && existing.records !== undefined
                ? { records: existing.records }
                : {}),
              ...(entry.moves === undefined && existing.moves !== undefined
                ? { moves: existing.moves }
                : {}),
              ...(entry.follow === undefined && existing.follow !== undefined
                ? { follow: existing.follow }
                : {}),
              // With the `follow` it stands beside, and not without it: an entry that
              // says its own `follow` says all of it.
              ...(entry.follow === undefined &&
              entry.wake === undefined &&
              existing.wake !== undefined
                ? { wake: existing.wake }
                : {}),
              ...(entry.layout === undefined && existing.layout !== undefined
                ? { layout: existing.layout }
                : {}),
            }
          : existing,
      )
    : [...config.resources, entry],
});

/**
 * The config with the starter rules written into the resources that state
 * none, in a project that identifies its callers. Any other project is
 * returned as it is: rules there would be rules nothing enforces.
 *
 * `only` says which resources. A project being created starts all of its
 * resources this way. A resource being added is the only one that does:
 * another entry with no rules is a mistake in a file somebody wrote, which
 * the next step refuses by name, and adding a schema must not settle it for
 * them by letting in whoever is signed in.
 */
export const withStarterAccess = (
  config: ProjectConfig,
  only: (entry: ResourceEntry) => boolean = () => true,
): ProjectConfig =>
  identifiesCallers(config)
    ? {
        ...config,
        resources: config.resources.map((entry) =>
          entry.access === undefined && only(entry) ? { ...entry, access: STARTER_ACCESS } : entry,
        ),
      }
    : config;
