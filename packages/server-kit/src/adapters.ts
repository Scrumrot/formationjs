import type { AskValidator, Diagnostic, GeneratedFile, RemoteRoutes } from "@formationjs/core";
import type {
  Access,
  Audited,
  MoveGrants,
  Moves,
  Operation,
  RecordRules,
  RecordScopes,
  Resource,
} from "@formationjs/resource";

import type { ServerNames } from "./names.js";
import type { Kept } from "./records.js";

/**
 * The seam between "what answers HTTP" and "what stores records".
 *
 * An API adapter (Hono today) emits route handlers. A database adapter emits
 * storage. Neither imports the other: the routes call a repository *type*, and
 * a database adapter's job is to implement it. That is the same trade the
 * state/UI contract in `@formationjs/core` makes for forms, and for the same
 * reason: N API frameworks and M databases should cost N + M adapters, not
 * N × M templates.
 *
 * As there, the contract is for the *generated* code. The kit emits the
 * modules every adapter builds against:
 *
 *   model       the input validator, and the record, input and key types
 *   repository  the repository type the handlers call, with an in-memory
 *               implementation of it, so generated routes run and can be
 *               tested before any database is chosen
 *   handlers    what each operation answers over HTTP, as functions from a
 *               request's parts to a status and a body, with no web framework
 *               in them
 *
 * So an API adapter is a binding and nothing more: it hands a request's parts
 * to a handler and turns the answer into its framework's response. It chooses
 * no status and writes no body, which is what makes "every API adapter serves
 * the same API" a property of the design rather than a promise.
 */

/**
 * What makes a resource's handlers ask who is calling: who each operation is
 * open to, and what a caller who could not be identified is told to come back
 * with.
 *
 * It is handed to the kit and comes back in the binding, so every adapter
 * reads one answer to "does this resource ask who is calling": the routes,
 * which then have a caller to find and hand over; the description, which says
 * which operations need one; the client, which has a token to send.
 */
export type Guard = Readonly<{
  /** A grant for every operation the resource has. */
  access: Access;
  /**
   * The scheme a 401 names in `WWW-Authenticate`: `Bearer` where callers
   * prove who they are with a token. A 401 has to carry one (RFC 9110, 15.5.2),
   * and which one is decided by how the project identifies callers, not by any
   * one resource.
   */
  challenge: string;
  /**
   * Which of its records a caller is given, where the project's config says
   * (`records`): for seeing one, for updating one and for deleting one, each
   * every record or the field that says whose a record is, and the fields
   * that point at a record not everybody may see. Already held against the
   * schema and against the rules of the resources it points at, so whatever
   * reads it only has to `switch`: see `RecordScopes`.
   *
   * It narrows what `access` opens and opens nothing. Left out, every record
   * is every caller's that `access` lets through, and every module is the one
   * written before there was a choice.
   */
  records?: RecordScopes;
  /**
   * The same rules as the config spells them, key for key: `write` where it
   * says `write`, and no rule it does not state. For what publishes them (the
   * app module), so that a project's own tests can hold what is published to
   * the file it was read from, as they hold the grants. Nothing generated
   * decides anything by this: that is `records`.
   */
  stated?: RecordRules;
  /**
   * Who may move a record to a word of its state, besides whoever may update
   * one, where the project's config says (`moves`): a grant by the word moved
   * to. Already held against the schema's moves, so each names a word some
   * move leads to. A list and never an object keyed by the word: the words
   * are a schema author's, and one may be a name every object has.
   *
   * It narrows what `access.update` opens and opens nothing. Left out, a
   * move the schema lists is whoever's may update the record.
   */
  moves?: MoveGrants;
}>;

export type ServerBinding = Readonly<{
  names: ServerNames;
  /**
   * Present when any operation asks who is calling. A resource whose rules
   * open every operation to anyone has none: it is generated as it would be
   * in a project with no rules at all.
   */
  guard?: Guard;
  /**
   * What the resource's code keeps of who is calling (`keptOf`): which of its
   * records a caller is given, whose they are to change, which fields name a
   * record not everybody sees, which are filled with whoever made the record.
   * Worked out once by the kit and handed on for the reason the guard is: the
   * repository a database adapter writes implements the type the kit wrote,
   * method for method and argument for argument, and the two have to have read
   * one answer. Left out, nothing is kept, and every module is the one written
   * before there was a choice.
   */
  kept?: Kept;
  /**
   * What the project puts on record, where it said: its writes, or its reads
   * as well. It is handed to the kit and comes back here for the reason the
   * guard does, so that the handlers and every framework's routes read one
   * answer to "does this resource take somewhere to put a request on record".
   * Left out, it is the writes, and everything is written as it was before
   * there was a choice.
   */
  audited?: Audited;
  /** Module names relative to the resource's folder, without extension. */
  modelModule: string;
  /**
   * Where the types of a list are declared (its filter, its sort, a page) and
   * where an issue's is. Two modules beside TypeScript routes, each of which
   * holds what runs as well. One module named twice where the routes are in
   * another language, which holds the types and nothing else (`emitWebKit`).
   * A client reads the two names and is the same client either way.
   */
  repositoryModule: string;
  handlersModule: string;
  /** The module that describes the routes, when one was asked for. */
  openapiModule?: string;
  /** The module that holds an example of the resource, when one could be made. */
  exampleModule?: string;
  /**
   * The fields of that example that hold the key of another resource's
   * record, with the path that resource is mounted under: what has to be made
   * first. Left out where the example can be sent as it stands.
   */
  exampleNeeds?: readonly Readonly<{ field: string; of: string }>[];
  /** What the resource folder's `index` re-exports from each module. */
  publicValues: Readonly<Record<string, readonly string[]>>;
  publicTypes: Readonly<Record<string, readonly string[]>>;
}>;

export type ServerKitInput = Readonly<{
  resource: Resource;
  /** Module holding the record's validator, relative to the resource's folder, without extension. */
  schemaModule: string;
  /** Exported name of the validator in that module. */
  schemaExport: string;
  /**
   * `authored`: the user's own Zod schema, imported as written. `generated`:
   * emitted from a document that had no validator. The difference matters
   * once: an authored schema may carry refinements, which limits how an input
   * validator can be derived from it.
   */
  schemaOrigin: "authored" | "generated";
  /** Also emit the module that describes the routes as part of an OpenAPI document. */
  openapi?: boolean;
  /** Who may do what, when the project says. Left out, every operation is open. */
  guard?: Guard;
  /**
   * What is put on record, when the project says: `writes`, or
   * `reads-and-writes`. Left out, the writes, and the modules are the ones
   * written before there was a choice, to the character.
   */
  audited?: Audited;
  /**
   * The authored schema itself, to ask about a value, when it is in hand. The
   * example generated for the resource is put to it before it is written.
   */
  askValidator?: AskValidator;
}>;

export type ServerKitOutput = Readonly<{
  binding: ServerBinding;
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

export type ApiAdapterInput = Readonly<{
  resource: Resource;
  server: ServerBinding;
}>;

export type ApiAdapterOutput = Readonly<{
  /** The routes module, relative to the resource's folder, without extension. */
  module: string;
  /** The exported function that turns a repository into routes. */
  routes: string;
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  /** What the resource folder's `index` re-exports from the routes module. */
  publicValues: readonly string[];
  publicTypes: readonly string[];
}>;

export type ApiAdapter = (input: ApiAdapterInput) => ApiAdapterOutput;

/**
 * The third seam: between the routes and whatever calls them.
 *
 * A client adapter emits a typed caller for a resource's routes. It is not
 * told which API adapter wrote them, because it does not matter: the HTTP
 * shape (which paths, which statuses, what a problem looks like) is decided by
 * the kit's handlers module, and every API adapter only binds it. All a client
 * takes from the server side is types, from the kit's own modules.
 */
export type ClientAdapterInput = Readonly<{
  resource: Resource;
  server: ServerBinding;
  /**
   * The routes to call, where they are not formation's own: given, `resource`
   * has only the operations these have. A client for them has the methods and
   * the replies that one for formation's has, less `revise`, and its list takes
   * no `filter` and no `sort`.
   */
  routes?: RemoteRoutes;
}>;

/** One method of a generated client, as far as generated code that calls it has to know it. */
export type ClientCall = Readonly<{
  /** The method's name on the client: `remove`, for the operation `delete`. */
  name: string;
  /** The `kind` of the reply it was called for: `created`. */
  done: string;
  /** Every other `kind` it can answer with, the two no route chose among them. */
  others: readonly string[];
}>;

export type ClientAdapterOutput = Readonly<{
  /** The client module, relative to the resource's folder, without extension. */
  module: string;
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  publicValues: readonly string[];
  publicTypes: readonly string[];
  /**
   * The type of one record as this client hands it back, exported by `module`.
   * Absent when no method returns one. For whatever shows what the client
   * fetched: a record that has been through JSON is not the model's record
   * (its dates are text), so a view of it is typed by this and not by the model.
   */
  recordType?: string;
  /**
   * The client as something generated code calls, where `publicTypes` is the
   * client as something to re-export: the exported type of one, and for each
   * operation the method that performs it and what that method can answer.
   *
   * For a page, which has to have something to say for every answer and so has
   * to be told what they are. They vary with the resource (a route that asks
   * who is calling can refuse, one that does not cannot), and only the adapter
   * that wrote the methods knows how.
   *
   * What a reply *carries* is not here, because it does not vary: a list's is
   * `page.items` and `page.total`, an `invalid` one's is `issues`, each a path
   * and a message. A second client adapter keeps to that or says so here.
   */
  calls?: Readonly<{
    clientType: string;
    /** The exported function that makes one, from where it is and what sends a request. */
    factory: string;
    methods: Readonly<Partial<Record<Operation, ClientCall>>>;
    /**
     * What `list` can be narrowed by, where it can be: the exported type of
     * the object it takes as `filter` beside `limit` and `offset`, and the
     * module that exports it, relative to the resource's folder, without
     * extension. The object holds a value under the name of each field the
     * list is narrowed by, and one under the name of each parameter that is an
     * end of a range (`total.from`) or asks what a field's text contains
     * (`name.contains`). Which those can be is `filterFields`'s,
     * `rangeFields`'s and `containsFields`'s to say and not the adapter's.
     * Absent where there are none of any.
     */
    filter?: Readonly<{ type: string; module: string }>;
    /**
     * What `list` can be put in order by, where it can be: the exported type
     * of the object it takes as `sort` beside `limit` and `offset`, and the
     * module that exports it, relative to the resource's folder, without
     * extension. The object names one field as `by` and says `descending`
     * for it from the largest. Which fields `by` can name is `sortFields`'s
     * to say and not the adapter's. Absent where the client has no list, or
     * has one that takes no order.
     */
    sort?: Readonly<{ type: string; module: string }>;
    /**
     * Set where the API does not say how many records there are. A page's
     * `total` is then only known once its end is in view: it is one more than
     * was seen for as long as there may be more.
     */
    uncounted?: boolean;
    /**
     * The method that asks for the list as CSV, where the client has one: it
     * takes what `list` takes, and its `done` reply carries `csv` (the file's
     * text), `rows` (how many records it holds) and `total` (how many the list
     * has as it was narrowed). Absent where the routes are not formation's own,
     * which say nothing of CSV.
     */
    exported?: ClientCall;
    /**
     * The method that sends a file of records to the create, where the client
     * has one: it takes the file (its text, or its bytes as a `Blob`), and its
     * `done` reply carries `created` (how many were stored). Its others
     * include `invalid` (with `issues`, each on a `row`, and `total`),
     * `malformed` (with the `row` the file stopped being CSV at) and
     * `too_large`. Absent where the routes are not formation's own, which say
     * nothing of CSV, or where there is no create.
     */
    imported?: ClientCall;
    /**
     * The method that changes some of a record's fields and keeps the rest,
     * where the client has one beside `update`: it takes the key, the changes
     * and the version to go over, and its `done` reply carries the `record`.
     * It is not an operation of its own, so it is not among `methods`, and it
     * is here for whoever has to know every method that writes: a cache that
     * is told when one did. Absent where the routes are not formation's own,
     * which have no such method, or where there is no update.
     */
    revised?: ClientCall;
    /**
     * The method that follows the list, where the resource's list is followed:
     * it takes `filter` as `list` does and the place to go on from as `after`,
     * then what to call with each event and a signal that ends it, and answers
     * when the connection is over. `done` is the service having closed it in
     * order. Beside those the exported type of what it answers (`reply`). Not
     * among `methods` either: it is `list`, asked another way.
     */
    followed?: ClientCall & Readonly<{ reply: string }>;
  }>;
}>;

export type ClientAdapter = (input: ClientAdapterInput) => ClientAdapterOutput;

export type DatabaseAdapterInput = Readonly<{
  resource: Resource;
  /**
   * The kit's binding, when an API is generated beside the storage. Present,
   * the adapter also implements the repository type against its database;
   * absent, there is no model module to write one in terms of, and storage is
   * the table alone.
   */
  server?: ServerBinding;
}>;

export type DatabaseAdapterOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  /** What the resource folder's `index` re-exports from the adapter's module, if it wrote one. */
  exports?: Readonly<{
    /** Relative to the resource's folder, without extension. */
    module: string;
    values: readonly string[];
    types: readonly string[];
  }>;
  /**
   * The repository it implemented, if it did: the factory's exported name, and
   * the exported type of the client that factory takes.
   */
  repository?: Readonly<{ factory: string; clientType: string }>;
  /**
   * The table as data, for the adapter's own migration planner to compare. Its
   * shape is the adapter's business: whatever is here is JSON, and is handed
   * back to the same adapter untouched.
   */
  table?: unknown;
}>;

export type DatabaseAdapter = (input: DatabaseAdapterInput) => DatabaseAdapterOutput;

/**
 * One resource as the app that mounts it sees it: where it is imported from
 * and what its folder exports. Everything here is a name some adapter chose,
 * gathered so that the module that composes a project does not have to know
 * which adapters those were.
 */
export type Mounted = Readonly<{
  /** The URL segment the routes are mounted under: `purchase-orders`. */
  slug: string;
  /** The resource's key in the object of repositories: `purchaseOrders`. */
  name: string;
  /** The resource's folder as an import specifier, relative to the app module. */
  from: string;
  /** The exported function that turns a repository into routes. */
  routes: string;
  /**
   * Whether a GET at the mount path answers with a page of records: the
   * resource has the `list` operation. Required, not optional, so that whatever
   * builds one of these has to say: the app publishes which of its resources
   * can be listed, and a wrong answer there is a 404 somebody walks into.
   */
  listable: boolean;
  /**
   * The columns of its CSV whose text is written as its JSON: what
   * `csvSpelled` answers for the resource, and most often none. Required for
   * the reason `listable` is: the app publishes them, and one left out is a
   * project whose own test takes a right file for a wrong one.
   */
  textAsJson: readonly string[];
  /**
   * Whether anything it does changes a record, and so whether its routes take
   * the app's `audit`. Required for the reason `listable` is: left out, a
   * resource's writes would go unrecorded and nothing would say so.
   */
  writes: boolean;
  /**
   * Whether it can be asked to read: it has the `list` operation or the `read`
   * one. In a project that puts its reads on record as well, its routes then
   * take the app's `audit` whether or not anything it does changes a record.
   * Required for the reason `writes` is: left out, a resource's reads would go
   * unrecorded in a project that asked for them, and nothing would say so.
   */
  reads: boolean;
  /**
   * Present where its list can be followed, and its routes then take the app's
   * `following` last. Left out for any other, as the config leaves it out.
   */
  followed?: true;
  /**
   * Present where a record its own routes store ends the wait of whoever follows
   * its list (`tells`). The gate an app makes for its followed lists then lets a
   * turn through before a look.
   */
  woken?: true;
  repositoryType: string;
  memoryRepository: string;
  /**
   * What its in-memory repository asks the app's other ones, to keep what a
   * database's foreign keys keep (`asksOthers`): for each field that holds
   * another resource's key, whether there is such a record, and before a
   * remove, what still points at the record. Each names the other resource by
   * its `slug`. Left out where it asks nothing, which is most resources.
   */
  asks?: Readonly<{
    holds: readonly Readonly<{ field: string; of: string }>[];
    pointedAt: readonly Readonly<{ by: string; resource: string; field: string }>[];
    /**
     * For each field that holds the key of a record not every caller is
     * given: the resource to ask whether a caller is given it (`seenBy`). Such
     * a field is not among `holds`. Left out where there is none.
     */
    seen?: readonly Readonly<{ field: string; of: string }>[];
  }>;
  /**
   * Which of its records a caller is given, as the project's config spells it
   * under `records`: what the app publishes beside the grants. Left out where
   * the config states none for this resource.
   */
  records?: RecordRules;
  /**
   * Present where a field of the resource is a record's state: the moves its
   * schema lists (`Resource.moves`), and under `may` who may make one besides
   * whoever may update the record, as the project's config says under
   * `moves`. What the app publishes for a project's own tests to walk. Left
   * out for every other resource, and the app module is then the one written
   * before there were moves.
   */
  moves?: Moves & Readonly<{ may: MoveGrants }>;
  /**
   * Present where the resource has values no two of its records share
   * (`Resource.uniques`): each field that says so, and every field its
   * constraint is on. What the app publishes for a project's own tests to send
   * a second record by. Left out for every other resource, as `moves` is.
   */
  uniques?: readonly Readonly<{ field: string; on: readonly string[] }>[];
  /** Present when a database adapter implemented the repository. */
  database?: Readonly<{ factory: string; clientType: string }>;
  /** Present when the repositories need a function only the app can write. */
  managed?: Readonly<{ inputType: string; managedType: string }>;
  /** The exported function that describes the routes, when the resource has one. */
  openapi?: string;
  /**
   * Who each of its operations is open to, in a project that identifies its
   * callers. Present there for every resource, one open to anyone included:
   * the app publishes the rules of all of them. Whether its routes take the
   * app's `identify` is another question, answered by whether any grant asks
   * who is calling.
   */
  access?: Access;
  /**
   * Present when an example of the resource was generated: what the app
   * publishes so that a test of the whole project can write a record of every
   * resource without knowing any of them. The key and the operations are in
   * here and not beside it because that test is their one reader: they say
   * where a created record is found and what may then be done to it.
   */
  example?: Readonly<{
    /** The exported bodies: `{ create, replace }`. */
    bodies: string;
    /** The exported changes to `create` that the validator refuses, a rule at a time. */
    refused: string;
    /** The exported validator of what a client sends. */
    inputSchema: string;
    /** The property a record is identified by. */
    key: string;
    operations: readonly Operation[];
    /**
     * The fields of the bodies that hold the key of another resource's record,
     * and the path that resource is mounted under. An example with any is
     * published apart (`linked`): it cannot be sent until those are made.
     */
    needs?: readonly Readonly<{ field: string; of: string }>[];
  }>;
}>;

export type AppOptions = Readonly<{
  /**
   * The path the app serves its own OpenAPI document at. Left out, it serves
   * none. It is also left out of the app when any resource has no description
   * to give, because a document missing a resource describes another API.
   */
  openapi?: string;
  /**
   * How the project identifies callers, when it does: the name its config
   * knows that way by, and how an OpenAPI document describes it (a Security
   * Scheme Object, as JSON). Both are the caller's to say. Which ways there
   * are is the registry's business, and this package does not read it.
   */
  auth?: Readonly<{ id: string; securityScheme: unknown }>;
  /**
   * What the project puts on record: its writes, or its reads as well. It has
   * to be what every mounted resource was generated with, since it decides
   * which of their routes are handed the app's `audit`. Left out, the writes.
   */
  audited?: Audited;
  /**
   * The route that answers GraphQL, where the project serves it: where the
   * module that makes it is, from the app module, and which of the app's
   * `identify` and `audit` it takes. It is mounted after every resource, at
   * the one address the surface has. Left out, the app has no such route and
   * is the module it always was.
   */
  graph?: Readonly<{ from: string; identifies: boolean; records: boolean }>;
  /**
   * The route that answers an agent's tools, where the project serves them
   * (its own MCP endpoint): where the module that makes it is, from the app
   * module, and which of the app's `identify` and `audit` it takes. It is
   * mounted after every resource and after GraphQL, at the one address the
   * surface has, and is handed the name the app says of itself. Left out,
   * the app has no such route and is the module it always was.
   */
  tools?: Readonly<{ from: string; identifies: boolean; records: boolean }>;
}>;

/** Emits the module that mounts every resource, for one API framework. */
export type AppComposer = (resources: readonly Mounted[], options?: AppOptions) => string;

/**
 * Planning a migration: what changed between the tables a database was last
 * migrated to and the tables the schemas describe now.
 *
 * The caller owns the files and knows nothing about SQL. It hands over the
 * text of the last snapshot (or `undefined` when there is none), the names of
 * the files beside it, and every resource's current table, and writes back
 * what it is given.
 */
/** The snapshot's file name, in the directory the migrations are written to. */
export const MIGRATION_SNAPSHOT = "snapshot.json";

export type MigrationInput = Readonly<{
  /**
   * The snapshot's text, or `undefined` when the file is not there. Only "not
   * there": a snapshot that exists and could not be read is the caller's error
   * to report, because a planner told `undefined` may start over.
   */
  previous: string | undefined;
  /**
   * The names of the files in the migrations directory, as listed: empty for
   * a directory that does not exist yet. Without them a planner cannot tell a
   * first run from a lost snapshot, and both look like `previous: undefined`.
   * A planner also numbers the next migration past every file named here, so
   * that nothing it returns is ever written over one.
   */
  existing: readonly string[];
  /** Each resource's `DatabaseAdapterOutput.table`. */
  tables: readonly unknown[];
}>;

export type MigrationOutput = Readonly<{
  /** The new migration, named for where it sorts. Absent when nothing changed. */
  migration?: GeneratedFile;
  /** The snapshot to keep beside the migrations. Absent only when planning failed. */
  snapshot?: GeneratedFile;
  /** The tables the new migration makes and the ones it drops, by name. Absent when nothing changed. */
  tables?: Readonly<{ made: readonly string[]; dropped: readonly string[] }>;
  diagnostics: readonly Diagnostic[];
}>;

export type MigrationPlanner = (input: MigrationInput) => MigrationOutput;
