import { isIdentifier, jsonText, tsString, unusedName } from "@formationjs/core";
import type { Audited, Grant } from "@formationjs/resource";
import { isGuarded, movesFrom, operations, recordRules, rolesNamed } from "@formationjs/resource";

import type { AppComposer, Mounted } from "./adapters.js";
import { arrivedType } from "./emit-arrival.js";
import { auditEntryType } from "./emit-audit-entry.js";
import { callerType } from "./emit-handlers.js";
import { sentOnce } from "./emit-headers.js";
import {
  FOLLOW,
  followingType,
  gateFunction,
  roomFunction,
  unfollowedType,
} from "./emit-follow.js";
import { GRAPH_PATH, GRAPH_ROUTES_FACTORY } from "./emit-graph.js";
import { TOOLS_PATH, TOOLS_ROUTES_FACTORY } from "./emit-tools.js";
import { SECURITY_SCHEME } from "./emit-openapi.js";
import {
  ARRIVED_TYPE,
  AUDIT_ENTRY_TYPE,
  AUDIT_TYPE,
  CALLER_TYPE,
  FOLLOWING_TYPE,
  IDENTIFY_TYPE,
} from "./names.js";

/**
 * The module that puts a project's resources together: one app with each
 * resource mounted under its own path, and the two ways to give that app its
 * storage.
 *
 * This is the one file in a project that is about *all* the resources rather
 * than one of them, so it is the one file that changes when a resource is
 * added. It is generated for the same reason the resources are: it follows
 * mechanically from the list of them, and a hand-kept copy is where "I added
 * the routes but forgot to mount them" comes from.
 *
 * It decides nothing about where the app runs or which database it talks to.
 * `createApp` takes repositories; `memoryRepositories` and
 * `postgresRepositories` make them; the server entry (a template's file, the
 * project's own) picks one and listens.
 *
 * That entry, and the project's tests, are written once and never regenerated,
 * and they are written against this module. So what the module exports does
 * not change shape with the config where it can be helped: `createApp` always
 * takes the API's name as a second parameter, `ApiInfo` is always exported, and
 * what does vary is published as a value (`openApiPath`, `listable`) that such
 * a file can read instead of assuming. `examples` is published for the same
 * reader: a test written once can write a record of every resource the
 * project has by now, because the app says what each one accepts. Before this, taking "openapi" out of the
 * config removed a parameter the entry point still passed, and a resource
 * without the `list` operation was a 404 in a test that listed every resource.
 * What cannot be held still is `managed`: a required field only the app can
 * fill needs a function from the app, and the factories then ask for it.
 *
 * Who is calling is held still the same way. `createApp` always takes an
 * `identify` third, `Caller` and `Identify` are always exported, and whether
 * the project identifies callers at all, with which roles and by which rules,
 * is published as values (`authentication`, `roles`, `grants`). A project that
 * turns `auth` on in its config changes no line of its entry point or tests.
 *
 * An app that is not handed an `identify` treats every caller as nobody. That
 * is the safe way round for the one default this module has to pick: an entry
 * point that forgot to pass one serves 401s and is found out at once, where
 * the other default would serve every record to whoever asked.
 *
 * Nearly all of it is the same whatever answers HTTP: the repositories, their
 * factories, the list of paths, the API's description of itself. What a web
 * framework brings is six small things (`AppBinding`), and an API adapter's
 * composer is this function applied to them.
 */

/**
 * The path of the app's health check, which it answers itself, before it asks
 * its description or any resource. Exported because whoever puts a project
 * together has to keep everything else off that path, and the path that is
 * kept clear has to be the path that is served.
 */
export const HEALTH_PATH = "/health";

/**
 * The path an app that identifies its callers answers with who it takes the
 * caller to be. Exported for the reason `HEALTH_PATH` is.
 *
 * It is there for whatever is drawn for a person: a page has to know the roles
 * its viewer holds to know which buttons to offer, and the service is the one
 * place that reads them. An app in a browser that worked them out itself, from
 * a token it was never meant to open, would be a second reading of the same
 * rule, free to disagree with the first. Asked here, it is told what the
 * routes themselves will go by, whatever proof the request carried: a token,
 * or a certificate a proxy in front has already checked.
 */
export const CALLER_PATH = "/whoami";

/** The things about an app module that depend on the web framework: six, and for some a seventh. */
export type AppBinding = Readonly<{
  /** The framework's own import lines. */
  imports: readonly string[];
  /**
   * What the statements in `create` lean on, declared once at the top level
   * of the module, above `createApp`. For a framework that needs none, left
   * out.
   */
  declarations?: readonly string[];
  /** The type `createApp` returns. */
  appType: string;
  /** The statements that make `app`. */
  create: readonly string[];
  /** The statements that answer a GET at a path with a value, as JSON. */
  json: (path: string, expression: string) => readonly string[];
  /**
   * The statements that answer a GET at a path with who sent it: what the
   * `identify` in scope makes of the request's headers, as JSON, and marked as
   * nothing to keep a copy of. The one route of the app module that reads a
   * request, which is why it is not `json`.
   *
   * The headers are read so that one sent twice is one not sent: through
   * `sentOnce`, which is declared above it (see `emit-headers.ts`).
   */
  caller: (path: string) => readonly string[];
  /**
   * What the statements in `caller` lean on beside `sentOnce`, declared once at
   * the top level of the module. Apart from `declarations` because it is
   * written only into an app that answers who is calling: in any other it
   * would be a function nothing calls, which does not compile. For a framework
   * that needs none, left out.
   */
  callerDeclarations?: readonly string[];
  /** The import lines only `callerDeclarations` needs, written where it is. */
  callerImports?: readonly string[];
  /** The statement that mounts one resource's routes under a path. */
  mount: (path: string, routes: string) => string;
  /**
   * What the statement `mount` writes leans on, declared once at the top level
   * of the module. Apart from `declarations` for the reason `callerDeclarations`
   * is: an app with no resource, no graph and no tools mounts nothing, and in it
   * this would be a function nothing calls, which does not compile. For a
   * framework that needs none, left out.
   */
  mountDeclarations?: readonly string[];
  /**
   * For a framework whose app cannot be mounted in another app: what can be.
   * The routes are then written as a function of their own, `appRoutes`, which
   * `createApp` mounts in the app it makes and a project with an app of its own
   * mounts in that one. Left out where `createApp`'s answer can be handed to
   * another app as it is (Hono's `route`, Express's `use`).
   */
  apart?: AppRoutes;
}>;

/** A framework's own word for "some routes, to be added to an app". */
export type AppRoutes = Readonly<{
  /** The type `appRoutes` returns. */
  type: string;
  /** What opens the function that adds routes to `app`, and what ends it. */
  open: string;
  close: readonly string[];
  /** The statement that adds what `appRoutes` returned to `app`. */
  add: (routes: string) => string;
  /** How a project's own app adds them, as the sentences above `appRoutes` say it. */
  said: readonly string[];
}>;

const key = (name: string): string => (isIdentifier(name) ? name : tsString(name));

const dot = (target: string, name: string): string =>
  isIdentifier(name) ? `${target}.${name}` : `${target}[${tsString(name)}]`;

const needsManaged = (mounted: readonly Mounted[]): boolean =>
  mounted.some((entry) => entry.managed !== undefined);

/** The paths of some resources, as the elements of an array literal. */
const slugs = (mounted: readonly Mounted[]): string =>
  mounted.map((entry) => tsString(entry.slug)).join(", ");

/** What the app module imports from a resource's own folder, each by the name it has there. */
const importedFrom = (
  entry: Mounted,
  withDatabase: boolean,
  withDescription: boolean,
): Readonly<{ types: readonly string[]; values: readonly string[] }> => ({
  types: [
    entry.repositoryType,
    ...(entry.managed === undefined ? [] : [entry.managed.inputType, entry.managed.managedType]),
  ],
  values: [
    entry.memoryRepository,
    ...(withDatabase && entry.database !== undefined ? [entry.database.factory] : []),
    entry.routes,
    ...(withDescription && entry.openapi !== undefined ? [entry.openapi] : []),
    ...(entry.example === undefined
      ? []
      : [entry.example.bodies, entry.example.refused, entry.example.inputSchema]),
  ],
});

/** A resource's imports from its own folder: types on one line, values on the next. */
const imports = (
  entry: Mounted,
  withDatabase: boolean,
  withDescription: boolean,
): readonly string[] => {
  const { types, values } = importedFrom(entry, withDatabase, withDescription);

  return [
    `import type { ${types.join(", ")} } from ${tsString(entry.from)};`,
    `import { ${values.join(", ")} } from ${tsString(entry.from)};`,
  ];
};

/**
 * What the app module calls the factory of a surface beside the routes (the
 * graph, the tools for an agent), and the line that imports it.
 *
 * Its own name, where no resource's import has it. A resource's routes are
 * made by `create<Name>Routes`, so one called `Graph` exports the very name
 * the graph's module does, and the app imports from both: the module was
 * written with one name imported twice, and did not compile. The resource
 * keeps its name, which an app's own files import from its folder. The
 * surface's is what gives way, and only in this module: its own module
 * exports it as it always did.
 */
const besideResources = (
  factory: string,
  from: string,
  another: string,
  taken: readonly string[],
): Readonly<{ name: string; imported: readonly string[] }> => {
  const name = unusedName(factory, taken, () => another);

  return {
    name,
    imported:
      name === factory
        ? [`import { ${factory} } from ${tsString(from)};`]
        : [
            `// Under another name here: a resource's own folder exports ${factory} too.`,
            `import { ${factory} as ${name} } from ${tsString(from)};`,
          ],
  };
};

/**
 * What each surface's factory is called where a resource's import has its
 * name. The graph's is said the way the tools' always is, which no resource's
 * routes can be: the kit ends each of those in `Routes`. The tools' has one
 * all the same, since what a resource's routes are called is its binding's to
 * say.
 */
const GRAPH_ROUTES_APART = "createRoutesForGraph";
const TOOLS_ROUTES_APART = "createRoutesForAnAgent";

/**
 * The columns of each resource's CSV whose text is its JSON, published for a
 * test that writes the cell it expects. A column of text and one of these hold
 * the same word two ways, and nothing in a record says which column it is of.
 *
 * A value of its own and not a field of `ResourceExample`. A Rust project's
 * tests make one of those out of another, field by field, and are written
 * once: a field more would stop them compiling at the next sync. The two
 * languages publish the same thing in the same place, so it is apart in both.
 */
const spelledColumns = (mounted: readonly Mounted[]): readonly string[] => [
  "/**",
  " * The columns of each resource's CSV whose text is written as its JSON, in",
  " * quotes: a field that may have one of several shapes (a word or a list), or",
  " * that holds a value of any kind, where a bare `5` could not be told from the",
  " * number. For a test that writes the cell it expects, or a file to send. A",
  " * list or an object is its JSON in every column, so a field that is never",
  " * anything else has no need to be here. A resource with no such field is not.",
  " */",
  "export const textAsJson: Readonly<",
  "  Partial<Record<(typeof resources)[number], readonly string[]>>",
  "> = {",
  ...mounted.flatMap((entry) =>
    entry.textAsJson.length === 0
      ? []
      : [`${key(entry.slug)}: [${entry.textAsJson.map((name) => tsString(name)).join(", ")}],`],
  ),
  "};",
  "",
];

/**
 * What it takes to write to each resource, published for whatever tests the
 * app as a whole. A list of entries and not an object keyed by path, because
 * it is walked and never looked up, and because a resource with no example is
 * simply not in it.
 *
 * Each entry is identifiers and literals only (the bodies by name, the
 * validator behind a function). That is deliberate: a bundler can then see
 * that a server which never reads `examples` does not need it, and leaves the
 * example modules out of what is deployed.
 *
 * The type is `ResourceExample` and not `Example`: a type this module
 * declares is a name no resource can have, and `Example` is what a first
 * schema tried out is quite likely to be called.
 */
const examples = (mounted: readonly Mounted[]): readonly string[] => [
  "/**",
  " * What it takes to write to a resource, for a test that knows none of them.",
  " */",
  "export type ResourceExample = Readonly<{",
  "/** The path the resource is mounted under: one of `resources`. */",
  "resource: (typeof resources)[number];",
  "/** The property that identifies a record of it. */",
  "key: string;",
  "/** What can be done to it. A resource need not have every operation. */",
  `operations: readonly ("list" | "read" | "create" | "update" | "delete")[];`,
  ...(mounted.some((entry) => (entry.uniques ?? []).length > 0)
    ? [
        "/**",
        " * Two bodies its validator accepts: one to create a record, one to replace it with.",
        " * And where no two records may share a value (`uniques`), `spare`: other values of",
        " * each such field, which a second record made from the same body takes one of.",
        " */",
        "bodies: Readonly<{",
        "  create: unknown;",
        "  replace: unknown;",
        "  spare?: Readonly<Record<string, readonly unknown[]>>;",
        "}>;",
      ]
    : [
        "/** Two bodies its validator accepts: one to create a record, one to replace it with. */",
        "bodies: Readonly<{ create: unknown; replace: unknown }>;",
      ]),
  "/**",
  " * Changes to the body that creates one, each of which its validator refuses",
  " * for the one rule it names. With no `value`, the field is left out.",
  " */",
  "refused: readonly Readonly<{ field: string; that: string; value?: unknown }>[];",
  "/**",
  " * What the validator makes of a body: what a repository is handed, and so",
  " * what the record holds. Not always what was sent. A validator fills in",
  " * defaults, and one you wrote may change a value on its way in.",
  " */",
  "accepted: (body: unknown) => Promise<unknown>;",
  "}>;",
  "",
  "/**",
  " * An example of every resource that can be created and that one could be made",
  " * for. Each is made from the resource's schema and regenerated with it, so a",
  " * test that walks this list writes to every resource the project has, as they",
  " * are now. A resource is not in here when its schema did not say enough to",
  " * make a record from: the run that generated it said which field, and that an",
  " * example stated in the schema is used as written.",
  " *",
  " * Nor is one whose example cannot be sent as it stands, because a field of it",
  " * holds the key of another resource's record: those are in `linked`.",
  " */",
  "export const examples: readonly ResourceExample[] = [",
  ...mounted.flatMap((entry) =>
    entry.example === undefined || needsOf(entry, mounted).length > 0 ? [] : exampleOf(entry),
  ),
  "];",
  "",
  "/**",
  " * The examples that need another record first. In each, a field in `needs`",
  " * holds the key of a record of the resource beside it, and the value written",
  " * there is a key of the right kind and of no record: sent as it stands, the",
  " * body is refused for that field. A test makes a record of each resource",
  " * needed, puts its key in the field of both bodies, and then goes on as it",
  " * does for any other.",
  " */",
  "export const linked: readonly (ResourceExample &",
  "  Readonly<{",
  "    needs: readonly Readonly<{ field: string; of: (typeof resources)[number] }>[];",
  "  }>)[] = [",
  ...mounted.flatMap((entry) => {
    const needs = needsOf(entry, mounted);

    return entry.example === undefined || needs.length === 0
      ? []
      : exampleOf(entry, [
          `needs: [${needs.map((need) => `{ field: ${tsString(need.field)}, of: ${tsString(need.of)} }`).join(", ")}],`,
        ]);
  }),
  "];",
  "",
];

/** What an example says it needs of the resources that are mounted beside it. */
const needsOf = (
  entry: Mounted,
  mounted: readonly Mounted[],
): readonly Readonly<{ field: string; of: string }>[] =>
  (entry.example?.needs ?? []).filter((need) => mounted.some((one) => one.slug === need.of));

/** One resource's example, as an entry of either list. */
const exampleOf = (entry: Mounted, more: readonly string[] = []): readonly string[] =>
  entry.example === undefined
    ? []
    : [
        "{",
        `resource: ${tsString(entry.slug)},`,
        `key: ${jsonText(entry.example.key)},`,
        `operations: [${entry.example.operations.map((operation) => tsString(operation)).join(", ")}],`,
        `bodies: ${entry.example.bodies},`,
        `refused: ${entry.example.refused},`,
        `accepted: (body) => ${entry.example.inputSchema}.parseAsync(body),`,
        ...more,
        "},",
      ];

/** Whether a resource's routes ask who is calling, and so take the app's `identify`. */
const guarded = (entry: Mounted): boolean => entry.access !== undefined && isGuarded(entry.access);

/** A grant as the published table spells it: one of the two words, or the roles. */
const grantText = (grant: Grant): string =>
  grant.kind === "roles"
    ? `[${grant.roles.map((role) => tsString(role)).join(", ")}]`
    : tsString(grant.kind);

/**
 * The moves of each resource that has a field with them, published: only in
 * a project where some resource has, so that every other project's app module
 * is the one written before there were any, to the character. Whatever reads
 * it (a project's own tests) asks first whether it is there.
 *
 * Lists all the way down, and no object keyed by a word. The words are a
 * schema author's, and one may be a name every object has.
 */
const publishedMoves = (mounted: readonly Mounted[]): readonly string[] => {
  const moving = mounted.flatMap((entry) =>
    entry.moves === undefined ? [] : [{ slug: entry.slug, ...entry.moves }],
  );
  const list = (words: readonly string[]): string =>
    `[${words.map((word) => tsString(word)).join(", ")}]`;

  return moving.length === 0
    ? []
    : [
        "/**",
        " * The resources with a field that is a record's state, each with the moves its",
        " * schema lists under `x-formation-moves`: the field, the word a record starts",
        " * as, every word of it, and the words that may follow each. A word that is",
        " * not under `follows` has no move out of it. A create stores `start` and no",
        " * other word, and a write changes the word only by a move that is here.",
        " *",
        " * `may` is who may make a move besides whoever may update the record, as",
        " * formation.config.json says under `moves`, by the word moved to. A word",
        " * that is not there asks nothing more.",
        " */",
        "export const moves: readonly Readonly<{",
        "  resource: (typeof resources)[number];",
        "  field: string;",
        "  start: string;",
        "  words: readonly string[];",
        "  follows: readonly Readonly<{ from: string; to: readonly string[] }>[];",
        "  may: readonly Readonly<{ to: string; grant: AccessGrant }>[];",
        "}>[] = [",
        ...moving.flatMap((entry) => [
          "{",
          `resource: ${tsString(entry.slug)},`,
          `field: ${tsString(entry.field)},`,
          `start: ${tsString(entry.start)},`,
          `words: ${list(entry.words)},`,
          "follows: [",
          ...entry.words.flatMap((word) => {
            const to = movesFrom(entry, word);

            return to.length === 0 ? [] : [`{ from: ${tsString(word)}, to: ${list(to)} },`];
          }),
          "],",
          "may: [",
          ...entry.may.map(
            (move) => `{ to: ${tsString(move.to)}, grant: ${grantText(move.grant)} },`,
          ),
          "],",
          "},",
        ]),
        "];",
        "",
      ];
};

/**
 * The unique constraints of each resource that has any, published for the same
 * readers and by the same rule: only where some resource has one.
 */
const publishedUnique = (mounted: readonly Mounted[]): readonly string[] => {
  const stated = mounted.flatMap((entry) =>
    (entry.uniques ?? []).map((unique) => ({ slug: entry.slug, ...unique })),
  );

  return stated.length === 0
    ? []
    : [
        "/**",
        " * The unique constraints, as the schemas say them under `x-formation-unique`:",
        " * the field that says so, and every field its constraint is on (`on`, the field",
        " * itself among them). No two records of the resource have the same value in all",
        " * of `on`, and a write that would make two is a 422 at `field`. A record with",
        " * nothing in one of them is held apart from no other.",
        " */",
        "export const uniques: readonly Readonly<{",
        "  resource: (typeof resources)[number];",
        "  field: string;",
        "  on: readonly string[];",
        "}>[] = [",
        ...stated.map(
          (unique) =>
            `{ resource: ${tsString(unique.slug)}, field: ${tsString(unique.field)}, on: [${unique.on.map((name) => tsString(name)).join(", ")}] },`,
        ),
        "];",
        "",
      ];
};

/**
 * Who is calling, as this module declares it, and what the project's config
 * says about it, published. The two types are spelt as every guarded
 * resource's handlers module spells them, so the app's one `identify` is what
 * each of those routes asks for. They are declared here as well, and not
 * imported from a resource, because they are exported whether or not any
 * resource is guarded: an entry point imports `Identify` either way.
 */
const identity = (mounted: readonly Mounted[], auth: string | undefined): readonly string[] => [
  ...callerType,
  "/**",
  " * Finds out who sent a request, from its headers: it is handed a way to read",
  " * one by name. It resolves `anonymous` for a request with no proof of who sent",
  " * it and for one whose proof does not hold, and rejects only when it could not",
  " * find out, which is the server's failure and not the caller's.",
  " */",
  `export type ${IDENTIFY_TYPE} = (header: (name: string) => string | undefined) => Promise<${CALLER_TYPE}>;`,
  "",
  "/**",
  " * How this app identifies its callers, as formation.config.json says, or",
  " * `undefined` when it does not and every route is open. Typed as either on",
  " * purpose: code that asks which it is compiles both ways.",
  " */",
  `export const authentication: string | undefined = ${auth === undefined ? "undefined" : tsString(auth)};`,
  "",
  "/**",
  " * The path the app answers with who it takes the caller to be (a `Caller`, as",
  " * JSON), or `undefined` in a project that does not identify its callers. It",
  " * is what an app in a browser asks before it draws anything for somebody:",
  " * the roles it is told here are the ones every route will go by.",
  " */",
  `export const callerPath: string | undefined = ${auth === undefined ? "undefined" : tsString(CALLER_PATH)};`,
  "",
  "/** Who an operation is open to: anyone, whoever is signed in, or whoever holds one of some roles. */",
  `export type AccessGrant = "anyone" | "signed-in" | readonly string[];`,
  "",
  "/**",
  " * Who each operation of each resource is open to, as formation.config.json",
  " * says. Empty in a project that does not identify its callers: every",
  " * operation is open there, and whatever asks finds no rule to hold a caller to.",
  " */",
  "export const grants: Readonly<",
  "  Partial<",
  "    Record<",
  "      (typeof resources)[number],",
  `      Readonly<Partial<Record<${operations.map((operation) => tsString(operation)).join(" | ")}, AccessGrant>>>`,
  "    >",
  "  >",
  "> = {",
  ...mounted.flatMap((entry) => {
    const access = entry.access;

    return access === undefined
      ? []
      : [
          `${key(entry.slug)}: {`,
          ...operations.flatMap((operation) => {
            const grant = access[operation];

            return grant === undefined ? [] : [`${key(operation)}: ${grantText(grant)},`];
          }),
          "},",
        ];
  }),
  "};",
  "",
  "/**",
  " * Every role those rules name, each once. A test that should be let through",
  " * everywhere calls as someone who holds all of them.",
  " */",
  `export const roles: readonly string[] = [${[
    ...new Set(
      mounted.flatMap((entry) =>
        // With the roles a move of a record's state is open to, where the
        // config names any: someone let through everywhere holds those too.
        entry.access === undefined ? [] : rolesNamed(entry.access, entry.moves?.may ?? []),
      ),
    ),
  ]
    .sort()
    .map((role) => tsString(role))
    .join(", ")}];`,
  "",
  "/** What a resource's `records` may state a rule for: `update` and `delete` each in place of `write`. */",
  `export type RecordRule = ${recordRules.map((rule) => tsString(rule)).join(" | ")};`,
  "",
  "/**",
  " * Which of each resource's records a caller is given, as formation.config.json",
  " * says under `records`, key for key: `all` for every record, or the name of",
  " * the field that says whose a record is. They narrow what `grants` opens and",
  " * open nothing: a caller is asked whether they may at all, and then whether",
  " * the record is theirs.",
  " *",
  " * A resource whose config states none is not here, and every record of it is",
  " * every caller's that `grants` lets through. Empty where no resource states",
  " * any, which is every project that does not say otherwise.",
  " */",
  "export const records: Readonly<",
  "  Partial<Record<(typeof resources)[number], Readonly<Partial<Record<RecordRule, string>>>>>",
  "> = {",
  ...mounted.flatMap((entry) => {
    const stated = entry.records;

    return stated === undefined
      ? []
      : [
          `${key(entry.slug)}: {`,
          // In the order the rules are always listed in, whatever order the file has them in.
          ...recordRules.flatMap((rule) => {
            const named = stated[rule];

            return named === undefined ? [] : [`${key(rule)}: ${tsString(named)},`];
          }),
          "},",
        ];
  }),
  "};",
  "",
  ...publishedMoves(mounted),
  ...publishedUnique(mounted),
  // Wherever `createApp` reads its `identify`: for a guarded route, or to
  // answer who is calling.
  ...(auth !== undefined || mounted.some(guarded)
    ? [
        "/**",
        " * Every caller is nobody: what the app goes by when it is not told how to find",
        " * out. An entry point that forgot to say serves 401s, and not every record.",
        " */",
        `const nobody: ${IDENTIFY_TYPE} = () => Promise.resolve({ kind: "anonymous" });`,
        "",
      ]
    : []),
];

/**
 * Whether a mounted resource's routes take the app's `audit`: it changes
 * records, or it can be read in a project that puts its reads on record too.
 * The same question each resource's own routes were written by (`putsOnRecord`,
 * in the handlers' emitter), asked here of what the app is told of it.
 */
const takesAudit = (entry: Mounted, audited: Audited | undefined): boolean =>
  entry.writes || (audited === "reads-and-writes" && entry.reads);

/**
 * The record of who changed what, as this module declares it. The entry is
 * spelt so that every resource's own fits it: any of the four things a write
 * can be, and a caller only where the resource asks who is calling. They are
 * declared whether or not anything here writes, for the reason the caller's
 * types are: an entry point names `Audit` either way.
 *
 * Where the project puts its reads on record as well, the entry has the two
 * things a read can be beside the four, and how many records a list handed
 * over, and says so.
 *
 * It has `created` always, as it has all four writes always: a create can be
 * a file of records, whose entry says how many it stored. The handlers have
 * written that into their entries since they took a file, and this type did
 * not have it, so an `audit` typed by it could not read what it was handed.
 * The parts are now written from the one list both modules share
 * (`auditEntryType`), which will not compile with one of them unsaid here.
 *
 * How the request arrived is in every entry (`emit-arrival.ts`), and its type
 * is declared here for the reason the entry's is: whatever the project hands
 * the app as its `audit` is written against this module, and reads the id and
 * the addresses by the names declared here.
 */
const recording = (
  mounted: readonly Mounted[],
  audited: Audited | undefined,
): readonly string[] => [
  ...arrivedType,
  "/**",
  ...(audited === "reads-and-writes"
    ? [
        " * What is put on record of one request about a record: what was asked for, of",
        " * which record of which resource, and what it was answered with. By whom too,",
        " * for a resource that asks who is calling. Every request has one: one that",
        " * only reads as much as one that changes something, and those that were",
        " * refused as much as those that were answered.",
        " *",
        ' * Reads are kept because formation.config.json says so (`"audit":',
        ' * "reads-and-writes"` under `"server"`). Most of what is kept is then reads,',
        " * and every entry names who asked, so who may read the entries is as much",
        " * to decide as who may read the records.",
      ]
    : [
        " * What is put on record of one attempt to change a record: what was tried, on",
        " * which record of which resource, and what it was answered with. By whom too,",
        " * for a resource that asks who is calling. Every attempt has one, those that",
        " * were refused as much as those that changed something.",
      ]),
  " *",
  " * It holds nothing of what a record holds. Entries are kept longer than the",
  " * records they are about and read by more people, so what was written is",
  " * looked up in the record, by the key the entry gives.",
  " *",
  ` * And it says how the request arrived (\`${ARRIVED_TYPE}\`): the id this service gave it,`,
  " * the address it came from, and what its headers said of either. Those are",
  " * addresses, which are personal data where the people are: who may read the",
  " * entries is to be decided with that in mind.",
  " */",
  ...auditEntryType({
    resource: ["  /** Which resource: one of `resources`. */"],
    operation: {
      doc: [],
      attempts:
        audited === "reads-and-writes"
          ? ["list", "read", "create", "update", "revise", "remove"]
          : ["create", "update", "revise", "remove"],
    },
    key: [
      audited === "reads-and-writes"
        ? "  /** Which record: as the address named it, or as a create made it. A list names none. */"
        : "  /** Which record: as the address named it, or as a create made it. */",
    ],
    // Some resources ask who is calling and some do not: there where one did.
    caller: { doc: [], optional: true },
    status: [
      audited === "reads-and-writes"
        ? "  /** What it was answered with. Something was changed for the 200, 201 and 204 of a write. For a 500 it is not known. */"
        : "  /** What it was answered with. Something was changed for 200, 201 and 204. For a 500 it is not known. */",
    ],
    returned:
      audited === "reads-and-writes"
        ? ["  /** How many records a list handed over, for one that was answered with a page. */"]
        : undefined,
    created: [
      "  /** How many records a file of them stored, for a create from a file that stored them. */",
    ],
  }),
  "",
  "/**",
  " * Where entries go. It is waited for before the request is answered, so an",
  " * attempt is on record by the time whoever made it hears what came of it.",
  " * Should it fail, the request is answered as failed, although what it changed",
  " * stays changed: an entry that must never be lost has to be written with the",
  " * change itself, by the repository, and not after.",
  " */",
  `export type ${AUDIT_TYPE} = (entry: ${AUDIT_ENTRY_TYPE}) => void | Promise<void>;`,
  "",
  ...(mounted.some((entry) => takesAudit(entry, audited))
    ? [
        "/**",
        " * Where entries go when the app is not told: the process's own output, a line",
        " * of JSON each, with when. An entry point that forgot to say keeps a record",
        " * all the same. Whatever collects the process's output keeps them, and",
        ` * \`"log": "audit"\` is what tells them from everything else it prints.`,
        " */",
        `const toOutput: ${AUDIT_TYPE} = (entry) => {`,
        `console.log(JSON.stringify({ log: "audit", at: new Date().toISOString(), ...entry }));`,
        "};",
        "",
      ]
    : []),
];

const factory = (
  name: string,
  parameters: readonly string[],
  mounted: readonly Mounted[],
  call: (entry: Mounted) => string,
): readonly string[] => [
  `export const ${name} = (${parameters.join(", ")}): Repositories => ({`,
  ...mounted.map((entry) => `${key(entry.name)}: ${call(entry)},`),
  "});",
  "",
];

/**
 * What one resource's in-memory repository is handed to ask the others with,
 * as the members of its options. Only what another mounted resource answers:
 * a project is generated whole, so that is all of it, and a resource whose
 * other half is somehow not here asks nothing and is told nothing.
 */
const asking = (entry: Mounted, mounted: readonly Mounted[]): readonly string[] => {
  const other = (slug: string): Mounted | undefined => mounted.find((one) => one.slug === slug);
  const holds = (entry.asks?.holds ?? []).flatMap((asked) => {
    const of = other(asked.of);

    return of === undefined
      ? []
      : [`${key(asked.field)}: (key) => ${dot("held", of.name)}.has(key),`];
  });
  const pointed = (entry.asks?.pointedAt ?? []).flatMap((asked) => {
    const by = other(asked.by);

    return by === undefined
      ? []
      : [
          `${dot("held", by.name)}.pointing(${tsString(asked.field)}, key) ? { resource: ${tsString(asked.resource)}, field: ${tsString(asked.field)} }`,
        ];
  });

  // Not left out where the other is somehow not here, as a foreign key's
  // question is: this one is required, and with nobody to ask, nobody is given
  // anything.
  const seen = (entry.asks?.seen ?? []).map((asked) => {
    const of = other(asked.of);

    return of === undefined
      ? `${key(asked.field)}: () => false,`
      : `${key(asked.field)}: (subject, key) => ${dot("held", of.name)}.seenBy(subject, key),`;
  });

  return [
    ...(seen.length > 0 ? ["seen: {", ...seen, "},"] : []),
    ...(holds.length > 0 ? ["holds: {", ...holds, "},"] : []),
    ...(pointed.length > 0 ? [`pointedAt: (key) => ${pointed.join(" : ")} : undefined,`] : []),
  ];
};

/**
 * `memoryRepositories` for an app in which one record points at another.
 *
 * A database holds one table to another by a foreign key. In memory there is
 * no table, so each repository is handed questions to put to the others:
 * whether there is a record with the key a write names, and what still holds
 * the key of a record about to be removed. And, where not every record is
 * every caller's, whether a caller is given the record a write names, which no
 * foreign key asks and a database is asked in the statement that writes. They
 * are asked through `held`,
 * which is every repository by its name, because each needs the ones made
 * after it as much as the ones made before: nothing is asked until a request
 * comes in, and by then all of them are there.
 */
const memoryFactory = (mounted: readonly Mounted[], managed: boolean): readonly string[] => [
  `export const memoryRepositories = (${managed ? "managed: Managed" : ""}): Repositories => {`,
  "// Each repository is handed what a database's foreign keys would keep for it: a",
  "// write that names a record there is not is not made, and a record that another",
  "// points at is not removed. Typed, and not inferred, because each is made",
  "// from the others.",
  "const held: Readonly<{",
  ...mounted.map((entry) => `${key(entry.name)}: ReturnType<typeof ${entry.memoryRepository}>;`),
  "}> = {",
  ...mounted.map((entry) => {
    const asks = asking(entry, mounted);
    const given = [
      ...(entry.managed === undefined ? [] : [`managed: ${dot("managed", entry.name)},`]),
      ...asks,
    ];

    return given.length === 0
      ? `${key(entry.name)}: ${entry.memoryRepository}(),`
      : [`${key(entry.name)}: ${entry.memoryRepository}({`, ...given, "}),"].join("\n");
  }),
  "};",
  "",
  "return held;",
  "};",
  "",
];

/**
 * The API's description of itself: each resource's part, put in one document.
 * The parts are typed loosely on purpose. What is in a path or a schema is the
 * resource's business; all this function needs of a part is its three halves.
 */
/**
 * The caller's own route, as an OpenAPI Path Item. It asks for nothing: a
 * request with no proof of who sent it is answered too, as nobody.
 */
export const CALLER_DESCRIBED = {
  get: {
    operationId: "whoAmI",
    summary: "Who this service takes the caller to be",
    description:
      "Answers every request: nobody, for one that carries no proof of who sent it or proof that does not hold, and otherwise the caller and the roles every other route will go by.",
    responses: {
      "200": {
        description: "The caller, as the service sees them.",
        content: {
          "application/json": {
            schema: {
              oneOf: [
                {
                  type: "object",
                  required: ["kind"],
                  properties: { kind: { const: "anonymous" } },
                },
                {
                  type: "object",
                  required: ["kind", "subject", "roles"],
                  properties: {
                    kind: { const: "identified" },
                    subject: { type: "string" },
                    roles: { type: "array", items: { type: "string" } },
                    // Not required: there only where callers are held to an
                    // issuer, and then it is the one they were let in under.
                    issuer: { type: "string" },
                  },
                },
              ],
            },
          },
        },
      },
    },
  },
};

const description = (
  mounted: readonly Mounted[],
  securityScheme: unknown,
  asks: boolean,
): readonly string[] => [
  "type Described = Readonly<{",
  "  tag: Readonly<{ name: string; description?: string }>;",
  "  paths: Readonly<Record<string, unknown>>;",
  "  schemas: Readonly<Record<string, unknown>>;",
  "}>;",
  "",
  "/**",
  " * The whole API as an OpenAPI 3.1 document. Each resource describes its own",
  " * routes, from the validators those routes run; this puts them in one",
  " * document. It is built when it is called, so it describes the validators as",
  " * they are, not as they were when something was last generated.",
  " */",
  "export const openApi = (info: ApiInfo) => {",
  "const parts: readonly Described[] = [",
  ...mounted.flatMap((entry) =>
    entry.openapi === undefined ? [] : [`${entry.openapi}(${tsString(`/${entry.slug}`)}),`],
  ),
  "];",
  "",
  "return {",
  `openapi: "3.1.0",`,
  "info,",
  "tags: parts.map((part) => part.tag),",
  ...(asks
    ? [
        "paths: {",
        "// The app's own route, which no resource describes.",
        `${tsString(CALLER_PATH)}: ${jsonText(CALLER_DESCRIBED)},`,
        "...Object.fromEntries(parts.flatMap((part) => Object.entries(part.paths))),",
        "},",
      ]
    : ["paths: Object.fromEntries(parts.flatMap((part) => Object.entries(part.paths))),"]),
  "components: {",
  "schemas: Object.fromEntries(parts.flatMap((part) => Object.entries(part.schemas))),",
  // Declared only where an operation points at it: a scheme no operation takes
  // says the API asks for something it does not.
  ...(securityScheme !== undefined && mounted.some(guarded)
    ? [
        "// What an operation that asks who is calling takes: each one says so itself.",
        `securitySchemes: { ${SECURITY_SCHEME}: ${jsonText(securityScheme)} },`,
      ]
    : []),
  "},",
  "};",
  "};",
  "",
];

export const composeAppWith =
  (binding: AppBinding): AppComposer =>
  (mounted, options = {}) => {
    // The database factory exists only when every resource has one: an app half
    // on Postgres and half in memory is not something to construct by accident.
    const database = mounted.length > 0 && mounted.every((entry) => entry.database !== undefined);
    const first = mounted.find((entry) => entry.database !== undefined);
    const managed = needsManaged(mounted);
    const supplied = (entry: Mounted): string =>
      entry.managed === undefined ? "" : `{ managed: ${dot("managed", entry.name)} }`;
    // The same rule for the same reason: a document that left a resource out
    // would describe an API that is not the one being served.
    const described =
      options.openapi !== undefined && mounted.every((entry) => entry.openapi !== undefined)
        ? options.openapi
        : undefined;
    // Whether the project identifies its callers at all. An app that does
    // answers who is calling whether or not any route of a resource asks.
    const asks = options.auth?.id !== undefined;
    const identifies = asks || mounted.some(guarded);
    // Whether anything mounted has something to put on record: it changes a
    // record, or it is read in a project that keeps its reads.
    const records = mounted.some((entry) => takesAudit(entry, options.audited));
    // Whether any list here can be followed. An app with none takes what an entry
    // point says of it all the same, and reads none of it: that file is written once,
    // before anybody knows whether a list will be followed, and has to compile both
    // ways. It once had to be told to pass the signal when the first list was.
    const followed = mounted.some((entry) => entry.followed === true);
    // Whether any of them looks before its turn. Only then does the gate they share
    // know a look from a turn: an app whose lists all keep to their turns has none.
    const woken = mounted.some((entry) => entry.woken === true);
    /** What an app is handed, as the function that reads it declares it. */
    const takes = [
      // An underscore is how a parameter says it is not read, which is what
      // `noUnusedParameters` asks of one that is not: the storage of an app
      // that mounts nothing, the name of an app that describes nothing. The
      // tools for an agent are handed the storage whatever it holds, so an
      // app that mounts them reads it.
      `${mounted.length === 0 && options.tools === undefined ? "_repositories" : "repositories"}: Repositories`,
      // Read where the app describes itself, and where it says its name to
      // an agent that says hello.
      described === undefined && options.tools === undefined
        ? "_info?: ApiInfo"
        : `info: ApiInfo = { title: "API", version: "0.0.0" }`,
      identifies ? `identify: ${IDENTIFY_TYPE} = nobody` : `_identify?: ${IDENTIFY_TYPE}`,
      records ? `audit: ${AUDIT_TYPE} = toOutput` : `_audit?: ${AUDIT_TYPE}`,
      followed ? `following: ${FOLLOWING_TYPE} = {}` : `_following?: ${FOLLOWING_TYPE}`,
    ].join(", ");
    // Every name a resource's folder puts in this module's scope, which what
    // is mounted beside the resources is imported round.
    const fromResources = [
      ...mounted.flatMap((entry) => {
        const { types, values } = importedFrom(entry, database, described !== undefined);

        return [...types, ...values];
      }),
      ...(database && first?.database !== undefined ? [first.database.clientType] : []),
    ];
    const graph =
      options.graph === undefined
        ? undefined
        : besideResources(
            GRAPH_ROUTES_FACTORY,
            options.graph.from,
            GRAPH_ROUTES_APART,
            fromResources,
          );
    const tools =
      options.tools === undefined
        ? undefined
        : besideResources(TOOLS_ROUTES_FACTORY, options.tools.from, TOOLS_ROUTES_APART, [
            ...fromResources,
            ...(graph === undefined ? [] : [graph.name]),
          ]);
    const routes = [
      ...(followed
        ? [
            "// One gate for every list followed here, so that all of them together have no",
            "// more than so many statements in flight. And one count of the records their",
            "// connections remember having sent, so that all of them together remember no",
            "// more than the process has room for.",
            `const attended: ${FOLLOWING_TYPE} = { gate: atMost(${FOLLOW.atOnce}), room: roomFor(${FOLLOW.remembered.toLocaleString("en-US").replaceAll(",", "_")}), ...following };`,
          ]
        : []),
      ...binding.json(HEALTH_PATH, "{ ok: true }"),
      ...(asks ? binding.caller(CALLER_PATH) : []),
      ...(described === undefined ? [] : binding.json(described, "openApi(info)")),
      ...mounted.map((entry) =>
        binding.mount(
          `/${entry.slug}`,
          `${entry.routes}(${dot("repositories", entry.name)}${guarded(entry) ? ", identify" : ""}${takesAudit(entry, options.audited) ? ", audit" : ""}${entry.followed === true ? ", attended" : ""})`,
        ),
      ),
      // After every resource, and handed what they are: the same storage, the
      // same way of finding out who is calling, the same record.
      ...(options.graph === undefined || graph === undefined
        ? []
        : [
            binding.mount(
              GRAPH_PATH,
              `${graph.name}(repositories${options.graph.identifies ? ", identify" : ""}${options.graph.records ? ", audit" : ""})`,
            ),
          ]),
      // And the tools for an agent last, handed the same three and the name
      // the app says of itself, which is what it tells a client that says hello.
      ...(options.tools === undefined || tools === undefined
        ? []
        : [
            binding.mount(
              TOOLS_PATH,
              `${tools.name}(repositories, info${options.tools.identifies ? ", identify" : ""}${options.tools.records ? ", audit" : ""})`,
            ),
          ]),
    ];
    const keepsReads = options.audited === "reads-and-writes";

    return [
      ...binding.imports,
      ...(asks ? (binding.callerImports ?? []) : []),
      "",
      ...mounted.flatMap((entry) => imports(entry, database, described !== undefined)),
      ...(database && first?.database !== undefined
        ? [`import type { ${first.database.clientType} } from ${tsString(first.from)};`]
        : []),
      ...(graph?.imported ?? []),
      ...(tools?.imported ?? []),
      "",
      "/** One repository per resource: everything the app asks of storage. */",
      mounted.length === 0
        ? "export type Repositories = Readonly<Record<never, never>>;"
        : [
            "export type Repositories = Readonly<{",
            ...mounted.map((entry) => `${key(entry.name)}: ${entry.repositoryType};`),
            "}>;",
          ].join("\n"),
      "",
      ...(managed
        ? [
            "/**",
            " * What only this app can supply: for each resource with a required field the",
            " * server owns and nothing else can fill, the function that fills it.",
            " */",
            "export type Managed = Readonly<{",
            ...mounted.flatMap((entry) =>
              entry.managed === undefined
                ? []
                : [
                    `${key(entry.name)}: (input: ${entry.managed.inputType}) => ${entry.managed.managedType};`,
                  ],
            ),
            "}>;",
            "",
          ]
        : []),
      "/** Storage that lives in memory: for tests, and for a first run with no database. */",
      ...(mounted.some((entry) => asking(entry, mounted).length > 0)
        ? memoryFactory(mounted, managed)
        : factory(
            "memoryRepositories",
            managed ? ["managed: Managed"] : [],
            mounted,
            (entry) => `${entry.memoryRepository}(${supplied(entry)})`,
          )),
      ...(database && first?.database !== undefined
        ? [
            "/** Storage in Postgres, through any client with a `query` method. */",
            ...factory(
              "postgresRepositories",
              [`client: ${first.database.clientType}`, ...(managed ? ["managed: Managed"] : [])],
              mounted,
              (entry) =>
                `${entry.database?.factory ?? ""}(client${entry.managed === undefined ? "" : `, ${supplied(entry)}`})`,
            ),
            `export type { ${first.database.clientType} };`,
            "",
          ]
        : []),
      "/** The path each resource is mounted under, in the order they are mounted. */",
      `export const resources = [${slugs(mounted)}] as const;`,
      "",
      "/**",
      " * The resources that can be listed: a GET at such a resource's own path",
      " * answers with a page. One generated without the `list` operation is mounted",
      " * like the rest and is not in here, so whatever walks every collection (a",
      " * test of the whole app, an index page) reads this list, not `resources`.",
      " */",
      `export const listable: readonly (typeof resources)[number][] = [${slugs(mounted.filter((entry) => entry.listable))}];`,
      "",
      ...spelledColumns(mounted),
      ...examples(mounted),
      "/** What the API says of itself at the top of its own description. */",
      "export type ApiInfo = Readonly<{ title: string; version: string; description?: string }>;",
      "",
      "/**",
      " * The path the app serves its own description at, or `undefined` when it",
      " * serves none. Typed as either on purpose: code that asks which it is then",
      " * compiles both ways, so it keeps compiling when the description is turned on",
      " * or off in formation.config.json.",
      " */",
      `export const openApiPath: string | undefined = ${described === undefined ? "undefined" : tsString(described)};`,
      "",
      ...identity(mounted, options.auth?.id),
      ...recording(mounted, options.audited),
      ...(followed
        ? [...followingType(woken), ...gateFunction(woken), ...roomFunction]
        : unfollowedType),
      ...(described === undefined ? [] : description(mounted, options.auth?.securityScheme, asks)),
      ...(binding.declarations ?? []),
      // Only where something is mounted: a project may have no resource yet.
      ...(mounted.length > 0 || graph !== undefined || tools !== undefined
        ? (binding.mountDeclarations ?? [])
        : []),
      // Only where `/whoami` is: it is the one route here that reads a header.
      ...(asks ? [...sentOnce, ...(binding.callerDeclarations ?? [])] : []),
      ...(binding.apart === undefined
        ? []
        : [
            "/**",
            ...binding.apart.said.map((line) => (line === "" ? " *" : ` * ${line}`)),
            " */",
            `export const appRoutes = (${takes}): ${binding.apart.type} => ${binding.apart.open}`,
            ...routes,
            ...binding.apart.close,
            "",
          ]),
      "/**",
      " * The app: a health check, and every resource under its own path. It is handed",
      " * its storage, so the same app runs on Postgres in production and in memory",
      " * in a test.",
      " *",
      ...(identifies
        ? [
            " * It is handed `identify` too: how to find out who sent a request. Left out,",
            " * every caller is nobody, and whatever is not open to anyone answers 401.",
            ...(asks
              ? [
                  ` * What it finds is also what \`${CALLER_PATH}\` answers, for an app that has to know`,
                  " * who it is drawing for.",
                ]
              : []),
            " *",
          ]
        : [
            " * No route of it asks who is calling, so the `identify` it is given is not",
            " * used. It takes one all the same, for the reason it takes a name below.",
            " *",
          ]),
      ...(records
        ? keepsReads
          ? [
              " * And `audit`: where every request about a record is put on record, one that",
              " * only reads as much as one that changes something. Left out, that is the",
              " * process's own output, a line of JSON for each. A test hands it somewhere",
              " * to collect them, or `() => {}` to keep none.",
              " *",
            ]
          : [
              " * And `audit`: where every attempt to change a record is put on record.",
              " * Left out, that is the process's own output, a line of JSON for each. A test",
              " * hands it somewhere to collect them, or `() => {}` to keep none.",
              " *",
            ]
        : keepsReads
          ? [" * Nothing is mounted, so the `audit` it is given is not used either.", " *"]
          : [
              " * Nothing mounted changes a record, so the `audit` it is given is not used",
              " * either.",
              " *",
            ]),
      ...(followed
        ? [
            " * And `following`, for the lists that can be followed: a signal that this",
            " * process is about to stop, on which each of them is closed in order, and the",
            " * time, for a test. All of it may be left out.",
            " *",
          ]
        : [
            " * No list of it can be followed, so the `following` it is given is not used. It",
            " * takes one for the same reason: whoever stops this process says so once, and",
            " * the line is right on the day a list is followed.",
            " *",
          ]),
      ...(options.graph === undefined
        ? []
        : [
            ` * It answers GraphQL at \`POST ${GRAPH_PATH}\` too, over the same storage and`,
            " * through the same handlers as the routes, so what a caller may read and",
            " * write there is what they may read and write here.",
            " *",
          ]),
      ...(options.tools === undefined
        ? []
        : [
            ` * It answers an agent at \`POST ${TOOLS_PATH}\` too, as an MCP endpoint: a tool to`,
            " * list, to read and to create for each resource that has the operation,",
            " * each of which asks the handler its route asks. The name and version it is",
            " * given here are what it tells a client that says hello.",
            " *",
          ]),
      ...(described === undefined
        ? options.tools === undefined
          ? [
              " * It serves no description of itself, so the name and version it is given",
              " * here are not used. It takes them all the same: the entry point that passes",
              " * them is written once, and has to compile whether or not",
              " * formation.config.json asks for a description.",
            ]
          : [" * It serves no description of itself."]
        : [
            ` * It also serves its own description at \`${described}\`, under the name and`,
            " * version it is given here.",
          ]),
      " */",
      ...(binding.apart === undefined
        ? [
            `export const createApp = (${takes}): ${binding.appType} => {`,
            ...binding.create,
            "",
            ...routes,
            "",
            "return app;",
            "};",
            "",
          ]
        : [
            // All of them are read here, whatever the routes make of them, so none
            // wears an underscore. What each is when left out is `appRoutes`'s to say.
            `export const createApp = (repositories: Repositories, info?: ApiInfo, identify?: ${IDENTIFY_TYPE}, audit?: ${AUDIT_TYPE}, following?: ${FOLLOWING_TYPE}): ${binding.appType} => {`,
            ...binding.create,
            "",
            binding.apart.add("appRoutes(repositories, info, identify, audit, following)"),
            "",
            "return app;",
            "};",
            "",
          ]),
    ].join("\n");
  };
