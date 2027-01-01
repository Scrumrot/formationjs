import type { Access, Audited, Operation } from "@formationjs/resource";
import { isGuarded, rolesNamed } from "@formationjs/resource";
import {
  CALLER_DESCRIBED,
  GRAPH_FOLDER,
  GRAPH_MODULE,
  GRAPH_PATH,
  GRAPH_ROUTES_MODULE,
  SECURITY_SCHEME,
} from "@formationjs/server-kit";

import { accessDeclarations, grantSource, sentOnce } from "./emit-access.js";
import { auditDeclarations, keepsReads } from "./emit-audit.js";
import { jsonConstant, jsonTests, readJson } from "./emit-openapi.js";
import { followDeclarations } from "./emit-follow.js";
import type { AxumGraphMount } from "./emit-graph.js";
import type { AxumLogs } from "./logs.js";
import { DEFAULT_AXUM_LOGS, sayFailed } from "./logs.js";
import { moduleDeclaration, rustString } from "./rust.js";

/**
 * The two modules a Rust project has that belong to no one resource: the app,
 * which mounts every resource's routes, and the module that declares the
 * resources' own modules.
 *
 * They are the counterpart of the `src/app.ts` a TypeScript project is given,
 * and are generated for the same reason: they are the files that would
 * otherwise have to be edited by hand every time a resource is added, and
 * that go quietly wrong when one is forgotten.
 *
 * The app is two functions and not one that takes a set of repositories. In
 * TypeScript a `Repositories` object holds one repository per resource, each
 * typed by an interface. In Rust the same object would be generic in every
 * resource's repository at once, and a project with twelve resources would
 * pass twelve type parameters to anything that held it. What a project
 * actually builds is one of two things, so those are what is written:
 * everything in memory, or everything on one Postgres pool.
 *
 * Each of the two is written twice: as it has always been called, and `_with`
 * where every attempt to change a record is put on record. A TypeScript app
 * takes that as a parameter with a default. Rust has no such parameter, and
 * `src/main.rs` is a file the project owns and is never written again, so an
 * app that grew a parameter would stop a project compiling the day it was
 * regenerated. The name it is already called by keeps its meaning, and what
 * it does by default is what the TypeScript app does: a line of the process's
 * output for each attempt.
 *
 * `_with` is also handed how to find out who is calling, in every project
 * and not only one that asks: see `emit-access.ts`. The plain name hands over
 * a way that knows nobody, so an entry point that forgot to say serves 401s
 * from every guarded route, and not every record.
 *
 * The app module is also where the audit and access types are declared, for
 * every resource to take: see `emit-audit.ts` for why one place.
 */

/** What an app needs to know of a resource in order to mount it. */
export type AxumMounted = Readonly<{
  /** The resource's module, and its folder: `purchase_orders`. */
  module: string;
  /** The path it is served under: `purchase-orders`. */
  slug: string;
  /** `purchase_order_routes` */
  routes: string;
  /** `MemoryPurchaseOrderRepository` */
  memoryRepository: string;
  /**
   * Whether anything it does changes a record, and so whether its routes take
   * the app's `audit`. Required, not optional, so that whatever builds one of
   * these has to say: left out, a resource's writes would go unrecorded and
   * nothing would say so.
   */
  writes: boolean;
  /**
   * Whether it can be asked to read: it has the `list` operation or the `read`
   * one. In a project that puts its reads on record as well, its routes then
   * take the app's `audit` whether or not anything it does changes a record.
   * Required for the reason `writes` is, and it cannot go wrong quietly: a
   * resource's routes handed one argument too few, or one too many, do not
   * compile.
   */
  reads: boolean;
  /**
   * The columns of its CSV whose text is written as its JSON: what
   * `csvSpelled` answers for the resource, and most often none. Required for
   * the reason `writes` is: the app publishes them, and one left out is a
   * project whose own test takes a right file for a wrong one.
   */
  textAsJson: readonly string[];
  /**
   * Who each of its operations is open to, in a project that identifies its
   * callers. Its routes take the app's `identify` when any of them asks who
   * is calling. Left out by mistake, the app would hand a guarded resource's
   * routes one argument too few, and that does not compile.
   */
  access?: Access;
  /** `PostgresPurchaseOrderRepository`, where a database was asked for. */
  postgresRepository?: string;
  /** The function that makes its example, where it has one, with what a test needs beside it. */
  example?: Readonly<{
    make: string;
    key: string;
    operations: readonly Operation[];
    /**
     * The fields of the bodies that hold the key of another resource's record,
     * and the path that resource is served under. An example with any is
     * listed apart (`linked`): it cannot be sent until those are made.
     */
    needs?: readonly Readonly<{ field: string; of: string }>[];
  }>;
  /**
   * Whether the app's other in-memory repositories ask its one something,
   * through a copy of it (see `references.ts`). Left out where none does, which
   * is most, and the app then has no reason to copy it.
   */
  shared?: boolean;
  /**
   * What its in-memory repository is handed to ask the others with, where it
   * asks them anything: for each field that holds another resource's key,
   * that resource's repository (`holds`), and before a remove, what of theirs
   * still points at the record (`pointedAt`). Each names the other resource
   * by its `slug`.
   */
  asks?: Readonly<{
    /** `MemberAsks` */
    type: string;
    /** `MemberHolds`, where it holds any field to another resource. */
    holds?: Readonly<{
      type: string;
      fields: readonly Readonly<{ ident: string; of: string; integer: boolean }>[];
    }>;
    pointedAt?: Readonly<{
      /** `TeamReferrer` */
      referrer: string;
      /** `TeamKey`, in its model module. */
      key: string;
      integer: boolean;
      by: readonly Readonly<{ by: string; resource: string; field: string }>[];
    }>;
  }>;
  /** `purchase_order_open_api`, where its routes are described. */
  openapi?: string;
  /**
   * Whether its list can be followed. Its routes then take what following is
   * given by whoever runs the service, after everything else, and the app
   * declares what that is (`Following`).
   */
  followed?: true;
}>;

export type AxumAppOptions = Readonly<{
  /** The module the resources' modules are declared in, as a path from the crate: `crate::resources`. */
  resources: string;
  /** Whether the project has a database, and so an app over one. */
  database: boolean;
  /**
   * How the project identifies its callers, as its config says, and the path
   * the app answers who is calling at. Left out for a project that does not.
   */
  identifies?: Readonly<{ authentication: string; callerPath: string }>;
  /**
   * The path the app serves its description at, where the project asks for
   * one, and how a caller proves who they are, as an OpenAPI Security Scheme
   * Object, in a project that identifies its callers.
   */
  openapi?: Readonly<{ path: string; securityScheme?: unknown }>;
  /**
   * How the app says why it could not find out who is calling, which it
   * answers 500: as its resources' routes say why they did (`logs.ts`). Left
   * out, a line on standard error.
   */
  logs?: AxumLogs;
  /**
   * What the project puts on record: its writes, or its reads as well. It has
   * to be what every mounted resource was generated with, since it decides
   * which of their routes are handed the app's `audit`. Left out, the writes,
   * and the module is the one written before there was a choice.
   */
  audited?: Audited;
  /**
   * The graph that answers GraphQL over the mounted resources, where the
   * project asks for one: what `emitAxumGraph` says of the one it wrote. The
   * app declares its module, so its files go in a folder under this module's
   * own name: `src/app/graphql/` beside `src/app.rs`.
   */
  graph?: AxumGraphMount;
}>;

/**
 * Whether a mounted resource's routes take the app's `audit`: it changes
 * records, or it can be read in a project that keeps its reads. What
 * `putsOnRecord` says of the resource itself, asked of what the app is told.
 */
const takesAudit = (resource: AxumMounted, audited: Audited | undefined): boolean =>
  resource.writes || (keepsReads(audited) && resource.reads);

const asks = (resource: AxumMounted): boolean =>
  resource.access !== undefined && isGuarded(resource.access);

/** The file that declares each resource's module: `pub mod tasks;`. */
export const composeResourcesModule = (
  mounted: readonly AxumMounted[],
  // The module this file is, as a path from the crate (`crate::resources`):
  // a resource whose module has that module's own name is declared as one.
  within?: string,
): string =>
  [
    ...[...mounted]
      .sort((left, right) => (left.module < right.module ? -1 : 1))
      .flatMap((resource) => moduleDeclaration(resource.module, within?.split("::").at(-1))),
    "",
  ].join("\n");

const mounts = (
  mounted: readonly AxumMounted[],
  repository: (resource: AxumMounted, last: boolean) => string,
  callerPath: string | undefined,
  describedAt: string | undefined,
  audited: Audited | undefined,
  graph: AxumGraphMount | undefined,
): readonly string[] => {
  // The last resource that takes it is handed the audit itself, and each
  // before it a copy: the pool is handed on the same way, and so is the way
  // of finding out who is calling, which the app's own route takes first.
  // Where there is a graph it is mounted after them all, and so is the last of
  // what it takes.
  const lastWriter =
    graph?.records === true
      ? mounted.length
      : mounted.findLastIndex((resource) => takesAudit(resource, audited));
  const lastAsker = graph?.identifies === true ? mounted.length : mounted.findLastIndex(asks);
  const lastFollowed = mounted.findLastIndex((resource) => resource.followed === true);

  return [
    "Router::new()",
    '.route("/health", get(health))',
    ...(callerPath === undefined
      ? []
      : [
          `.route(${rustString(callerPath)}, get(whoami::<I>).with_state(${lastAsker === -1 ? "identify" : "identify.clone()"}))`,
        ]),
    ...(describedAt === undefined ? [] : [`.route(${rustString(describedAt)}, get(described))`]),
    ...mounted.map((resource, index) => {
      const handed = [
        repository(resource, index === mounted.length - 1),
        ...(takesAudit(resource, audited)
          ? [index === lastWriter ? "audit" : "audit.clone()"]
          : []),
        ...(asks(resource) ? [index === lastAsker ? "identify" : "identify.clone()"] : []),
        // A copy is the same gate and the same clock: every followed list of the
        // app waits for the same places.
        ...(resource.followed === true
          ? [index === lastFollowed ? "following" : "following.clone()"]
          : []),
      ];

      return `.nest(${rustString(`/${resource.slug}`)}, ${resource.module}::routes::${resource.routes}(${handed.join(", ")}))`;
    }),
    // Inside this router, as every resource is, and not beside it: whatever is
    // put around the app (a request's time, the refusal of a write from
    // another site) is around this too.
    ...(graph === undefined
      ? []
      : [
          `.nest(${rustString(GRAPH_PATH)}, ${GRAPH_FOLDER}::${GRAPH_ROUTES_MODULE}::graph_routes(${[
            `${GRAPH_FOLDER}::${GRAPH_MODULE}::create_graph(repositories${graph.records ? ", audit" : ""})`,
            ...(graph.identifies ? ["identify"] : []),
          ].join(", ")}))`,
        ]),
  ];
};

/** The field that holds a resource's storage wherever all of them are held: its module's own name. */
const fieldOf = (resource: AxumMounted): string => resource.module.split("::").at(-1) ?? "";

/**
 * The storage every resource's routes and the graph are both handed: made
 * once, and held as the graph takes it. Each route is handed a copy, which is
 * the same records (an in-memory repository) or the same database (a pool).
 */
const sharedStorage = (
  mounted: readonly AxumMounted[],
  repository: (resource: AxumMounted, last: boolean) => string,
): readonly string[] => [
  "// One set of repositories, for the routes and for GraphQL: a copy of one is",
  "// the same records, so what either writes the other reads.",
  `let repositories = ${GRAPH_FOLDER}::${GRAPH_MODULE}::Repositories {`,
  ...mounted.map(
    (resource, index) =>
      `${fieldOf(resource)}: ${repository(resource, index === mounted.length - 1)},`,
  ),
  "};",
  "",
];

/**
 * Where GraphQL is answered, and how a project's own tests ask for it. In
 * every app, as the path of the description is: those tests are written once,
 * when a project is created, and have to compile whether it asks for GraphQL
 * or not.
 */
const graphSaid = (
  graph: AxumGraphMount | undefined,
  exampled: readonly AxumMounted[],
): readonly string[] => [
  "/// The path the app answers GraphQL at, with a `POST`, or `None` in a project",
  "/// whose formation.config.json asks for none.",
  `pub const GRAPHQL_PATH: Option<&str> = ${graph === undefined ? "None" : `Some(${rustString(GRAPH_PATH)})`};`,
  "",
  "/// How a resource's example is made and counted over GraphQL: two documents to",
  "/// send. A project's tests send them, and read back over the routes what they did.",
  "pub struct GraphqlExample {",
  "/// The path the resource is served under, as in its `ResourceExample`.",
  "pub resource: &'static str,",
  "/// Makes a record of `$input`, which is the example's `create`, and answers it",
  "/// as `made`, with its key and nothing else.",
  "pub create: &'static str,",
  "/// Answers how many records there are, as `found { total }`.",
  "pub list: &'static str,",
  "}",
  "",
  "/// Every resource whose example can be sent as it stands. One that cannot be",
  "/// made or listed over GraphQL is not here, and neither is one with a field",
  "/// GraphQL has no word for, or one whose example needs another record first.",
  ...((): readonly string[] => {
    const asked = (graph?.asked ?? []).filter(({ slug }) =>
      exampled.some((resource) => resource.slug === slug),
    );

    return asked.length === 0
      ? ["pub const GRAPHQL_EXAMPLES: &[GraphqlExample] = &[];"]
      : [
          "pub const GRAPHQL_EXAMPLES: &[GraphqlExample] = &[",
          ...asked.flatMap(({ slug, create, list }) => [
            "GraphqlExample {",
            `resource: ${rustString(slug)},`,
            `create: ${rustString(create)},`,
            `list: ${rustString(list)},`,
            "},",
          ]),
          "];",
        ];
  })(),
  "",
];

/**
 * What the app says of who may call: how callers are identified, where it
 * answers who is calling, and the rules every resource's handlers go by. They
 * are what a project's tests read, so that a rule changed in the config is
 * held to on the next run without a test being edited.
 */
const said = (
  mounted: readonly AxumMounted[],
  identifies: AxumAppOptions["identifies"],
): readonly string[] => {
  const ruled = mounted.flatMap((resource) =>
    resource.access === undefined ? [] : [{ slug: resource.slug, access: resource.access }],
  );
  const roles = [...new Set(ruled.flatMap(({ access }) => rolesNamed(access)))].sort();

  return [
    "/// How this app identifies its callers, as formation.config.json says, or",
    "/// `None` when it does not and every route is open.",
    `pub const AUTHENTICATION: Option<&str> = ${identifies === undefined ? "None" : `Some(${rustString(identifies.authentication)})`};`,
    "",
    "/// The path the app answers with who it takes the caller to be (a `Caller`,",
    "/// as JSON), or `None` in a project that does not identify its callers. It",
    "/// is what an app in a browser asks before it draws anything for somebody:",
    "/// the roles it is told here are the ones every route will go by.",
    `pub const CALLER_PATH: Option<&str> = ${identifies === undefined ? "None" : `Some(${rustString(identifies.callerPath)})`};`,
    "",
    "/// Who each operation of each resource is open to, as formation.config.json",
    "/// says. Empty in a project that does not identify its callers: every",
    "/// operation is open there, and whatever asks finds no rule to hold a caller to.",
    ...(ruled.length === 0
      ? ["pub const GRANTS: &[(&str, &[(&str, Grant)])] = &[];"]
      : [
          "pub const GRANTS: &[(&str, &[(&str, Grant)])] = &[",
          ...ruled.flatMap(({ slug, access }) => [
            "(",
            `${rustString(slug)},`,
            "&[",
            ...Object.entries(access).map(
              ([operation, grant]) => `(${rustString(operation)}, ${grantSource(grant)}),`,
            ),
            "],",
            "),",
          ]),
          "];",
        ]),
    "",
    "/// Every role those rules name, each once. A test that should be let through",
    "/// everywhere calls as someone who holds all of them.",
    `pub const ROLES: &[&str] = &[${roles.map(rustString).join(", ")}];`,
    "",
  ];
};

const whoami = (logs: AxumLogs): readonly string[] => [
  ...sentOnce,
  "/// Who the app takes the caller to be. It answers every request: nobody is an",
  "/// answer like any other, and is how whatever asks learns that it has to send",
  "/// someone to sign in. Never kept by anything in between: the next request",
  "/// may come from somebody else.",
  "///",
  "/// Its headers are read as the resources' routes read them: one sent twice,",
  "/// or one that is not plain text, is one that was not sent.",
  "async fn whoami<I: Identify>(State(identify): State<I>, headers: HeaderMap) -> Response {",
  "let named = |name: &str| sent_once(&headers, name);",
  "",
  "match identify.identify(&named).await {",
  'Ok(caller) => ([(header::CACHE_CONTROL, "no-store")], Json(caller)).into_response(),',
  "// That it could not be found out is this server's failure. Why is the",
  "// operator's to read and not the caller's.",
  "Err(error) => {",
  sayFailed(logs, "whoami: {error}"),
  "",
  "StatusCode::INTERNAL_SERVER_ERROR.into_response()",
  "}",
  "}",
  "}",
  "",
];

/** A value the app module holds as JSON text, under a name and a comment. */
type Held = Readonly<{ name: string; comment: readonly string[]; value: unknown }>;

/**
 * What the app's own half of the description holds as text: its route, in a
 * project that identifies its callers, and how a caller proves who they are.
 */
const heldBy = (
  mounted: readonly AxumMounted[],
  described: NonNullable<AxumAppOptions["openapi"]>,
  callerPath: string | undefined,
): readonly Held[] => [
  ...(callerPath === undefined
    ? []
    : [
        {
          name: "CALLER_DESCRIBED",
          comment: ["The app's own route, which no resource describes, as an OpenAPI Path Item."],
          value: CALLER_DESCRIBED,
        },
      ]),
  // Declared only where an operation points at it, as in a TypeScript app: a
  // scheme no operation takes says the API asks for something it does not.
  ...(described.securityScheme === undefined || !mounted.some(asks)
    ? []
    : [
        {
          name: "SECURITY_SCHEME",
          comment: [
            "What an operation that asks who is calling takes, as an OpenAPI Security",
            "Scheme Object: each such operation says so itself.",
          ],
          value: described.securityScheme,
        },
      ]),
];

/**
 * The app's description of itself: each resource's part, put in one document,
 * and the route that serves it. The counterpart of the `openApi` a TypeScript
 * app has, and the same document.
 *
 * Where a TypeScript app is handed the name and version it describes itself
 * under, this one reads its crate's. `src/main.rs` calls the app by a name
 * that cannot grow a parameter (see the top of this file), and the crate's
 * manifest already says both. `open_api` takes them, for whoever wants the
 * document under others.
 */
const description = (
  mounted: readonly AxumMounted[],
  held: readonly Held[],
  callerPath: string | undefined,
): readonly string[] => {
  const scheme = held.some((entry) => entry.name === "SECURITY_SCHEME");

  return [
    ...held.flatMap((entry) => jsonConstant(entry.name, entry.comment, entry.value)),
    ...(held.length === 0 ? [] : readJson),
    "/// The whole API as an OpenAPI 3.1 document, under a name and a version. Each",
    "/// resource describes its own routes, and this puts them in one document.",
    "///",
    "/// It describes the schemas the resources were generated from, and is written",
    "/// again whenever they are: see each resource's `openapi` module. Each object",
    "/// is in the order it was written in where `serde_json` has its",
    "/// `preserve_order` feature, as this project's `Cargo.toml` asks.",
    "pub fn open_api(title: &str, version: &str) -> Value {",
    `let parts: [Value; ${mounted.length}] = [`,
    ...mounted.flatMap((resource) =>
      resource.openapi === undefined
        ? []
        : [`${resource.module}::openapi::${resource.openapi}(${rustString(`/${resource.slug}`)}),`],
    ),
    "];",
    "// One half of every part, as the one object the document has for it.",
    "let gathered = |half: &str| -> Map<String, Value> {",
    "parts",
    ".iter()",
    ".filter_map(|part| part[half].as_object())",
    ".flatten()",
    ".map(|(name, held)| (name.clone(), held.clone()))",
    ".collect()",
    "};",
    'let tags: Vec<&Value> = parts.iter().map(|part| &part["tag"]).collect();',
    ...(callerPath === undefined
      ? ['let paths = gathered("paths");']
      : [
          "let paths: Map<String, Value> =",
          `std::iter::once((${rustString(callerPath)}.to_string(), read(CALLER_DESCRIBED)))`,
          '.chain(gathered("paths"))',
          ".collect();",
        ]),
    "",
    // Indented here: rustfmt moves what is inside a macro's brackets as one
    // block and lays none of it out.
    "json!({",
    '    "openapi": "3.1.0",',
    '    "info": { "title": title, "version": version },',
    '    "tags": tags,',
    '    "paths": paths,',
    '    "components": {',
    '        "schemas": gathered("schemas"),',
    ...(scheme
      ? [`        "securitySchemes": { ${rustString(SECURITY_SCHEME)}: read(SECURITY_SCHEME) },`]
      : []),
    "    },",
    "})",
    "}",
    "",
    "/// The app's description of itself, under the name and the version of the",
    "/// crate it is built into. For it under others, call `open_api`.",
    "async fn described() -> Json<Value> {",
    'Json(open_api(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION")))',
    "}",
    "",
  ];
};

/**
 * The columns of each resource's CSV whose text is its JSON, published as a
 * TypeScript app publishes them (`textAsJson`), and like `GRANTS` by the path
 * a resource is served under. Not a field of `ResourceExample`, which a
 * project's tests make one of field by field: they are written once, and a
 * field more would stop them compiling at the next sync.
 */
const spelledColumns = (mounted: readonly AxumMounted[]): readonly string[] => [
  "/// The columns of each resource's CSV whose text is written as its JSON, in",
  "/// quotes: a field that holds a value of any kind, where a bare `5` could not",
  "/// be told from the number. For a test that writes the cell it expects, or a",
  "/// file to send. A list or an object is its JSON in every column, so a field",
  "/// that is never anything else has no need to be here. A resource with no such",
  "/// field is not.",
  `pub const TEXT_AS_JSON: &[(&str, &[&str])] = &[${mounted
    .filter((resource) => resource.textAsJson.length > 0)
    .map(
      (resource) =>
        `(${rustString(resource.slug)}, &[${resource.textAsJson.map(rustString).join(", ")}])`,
    )
    .join(", ")}];`,
  "",
];

/** What an example says it needs of the resources that are mounted beside it. */
const needsOf = (
  resource: AxumMounted,
  mounted: readonly AxumMounted[],
): readonly Readonly<{ field: string; of: string }>[] =>
  (resource.example?.needs ?? []).filter((need) => mounted.some((one) => one.slug === need.of));

/** One resource's example as a value, made from its module's example. */
const exampleValue = (resource: AxumMounted): readonly string[] =>
  resource.example === undefined
    ? []
    : [
        "ResourceExample {",
        `resource: ${rustString(resource.slug)},`,
        `key: ${rustString(resource.example.key)},`,
        `operations: &[${resource.example.operations.map((operation) => rustString(operation)).join(", ")}],`,
        "create: example.create,",
        "replace: example.replace,",
        "refused: example.refused,",
        "}",
      ];

/** One resource's example, as an entry of `examples`. */
const exampleEntry = (resource: AxumMounted): readonly string[] =>
  resource.example === undefined
    ? []
    : [
        "{",
        `let example = ${resource.module}::example::${resource.example.make}();`,
        "",
        ...exampleValue(resource),
        "},",
      ];

/**
 * The examples that need another record first, and what each needs. Always
 * declared, empty in most projects, so that a project's tests can walk it
 * whatever its resources are.
 */
const linkedExamples = (mounted: readonly AxumMounted[]): readonly string[] => {
  const linked = mounted.filter((resource) => needsOf(resource, mounted).length > 0);

  return [
    "/// A record an example needs made first: the field of both its bodies that",
    "/// holds that record's key, and the path the record's resource is served under.",
    "pub struct ExampleNeed {",
    "pub field: &'static str,",
    "pub of: &'static str,",
    "}",
    "",
    "/// An example that needs another record first. A field in `needs` holds the key",
    "/// of a record of the resource beside it, and the value written there is a key",
    "/// of the right kind and of no record: sent as it stands, the body is refused",
    "/// for that field. A test makes a record of each resource needed, puts its key",
    "/// in the field of both bodies, and then goes on as it does for any other.",
    "pub struct LinkedExample {",
    "pub example: ResourceExample,",
    "pub needs: &'static [ExampleNeed],",
    "}",
    "",
    "/// Every resource's example that needs other records first: see `LinkedExample`.",
    "/// None of them is in `examples`.",
    "pub fn linked() -> Vec<LinkedExample> {",
    ...(linked.length === 0
      ? ["Vec::new()"]
      : [
          "vec![",
          ...linked.flatMap((resource) => [
            "{",
            `let example = ${resource.module}::example::${resource.example?.make ?? ""}();`,
            "",
            "LinkedExample {",
            ...exampleValue(resource).map((line, index, all) =>
              index === 0 ? `example: ${line}` : index === all.length - 1 ? `${line},` : line,
            ),
            `needs: &[${needsOf(resource, mounted)
              .map(
                (need) =>
                  `ExampleNeed { field: ${rustString(need.field)}, of: ${rustString(need.of)} }`,
              )
              .join(", ")}],`,
            "}",
            "},",
          ]),
          "]",
        ]),
    "}",
    "",
  ];
};

/**
 * What one resource's in-memory repository is handed to ask the others with,
 * as the expression that hands it. Only what another mounted resource
 * answers: a project is generated whole, so that is all of it.
 */
const askingWith = (
  resource: AxumMounted,
  mounted: readonly AxumMounted[],
  last: boolean,
): string => {
  const asks = resource.asks;
  const other = (slug: string): AxumMounted | undefined => mounted.find((one) => one.slug === slug);
  const fields = asks?.holds?.fields ?? [];
  const answered = fields.flatMap((field) => {
    const of = other(field.of);

    return of === undefined ? [] : [{ ...field, module: of.module.split("::").at(-1) ?? "" }];
  });
  const holds = answered.flatMap((field) => [
    `${field.ident}: Some(std::sync::Arc::new({`,
    `let other = made.${field.module}.clone();`,
    "",
    `move |key: ${field.integer ? "i64" : "&str"}| other.has(key)`,
    "})),",
  ]);
  const pointed = asks?.pointedAt;
  const by = (pointed?.by ?? []).flatMap((entry) => {
    const of = other(entry.by);

    return of === undefined ? [] : [{ ...entry, module: of.module.split("::").at(-1) ?? "" }];
  });

  return asks === undefined
    ? ""
    : [
        `${resource.module}::repository::${asks.type} {`,
        ...(asks.holds === undefined
          ? []
          : [
              `holds: ${resource.module}::repository::${asks.holds.type} {`,
              ...holds,
              // A field whose other half is somehow not mounted asks nothing.
              ...(answered.length < fields.length ? ["..Default::default()"] : []),
              "},",
            ]),
        ...(pointed === undefined
          ? []
          : by.length === 0
            ? ["pointed_at: None,"]
            : [
                "pointed_at: Some(std::sync::Arc::new({",
                ...by.map((entry, index) => `let by_${index + 1} = made.${entry.module}.clone();`),
                "",
                `move |key: &${resource.module}::model::${pointed.key}| {`,
                `let key = Value::from(${pointed.integer ? "*key" : "key.as_str()"});`,
                "",
                ...by.flatMap((entry, index) => [
                  `${index === 0 ? "if" : "} else if"} by_${index + 1}.pointing(${rustString(entry.field)}, &key) {`,
                  `Some(${resource.module}::repository::${pointed.referrer} { resource: ${rustString(entry.resource)}, field: ${rustString(entry.field)} })`,
                ]),
                "} else {",
                "None",
                "}",
                "}",
                "})),",
              ]),
        last ? "gate," : "gate: gate.clone(),",
        "}",
      ].join("\n");
};

/**
 * The in-memory repositories, wired to each other, for an app in which one
 * record points at another.
 *
 * A database holds one table to another by a foreign key. In memory there is
 * no table, so each repository is handed questions to put to the others:
 * whether there is a record with the key a write names, and what still holds
 * the key of a record about to be removed. Each is made first, and then
 * handed copies of the others to ask, because each needs the ones made after
 * it as much as the ones made before: a copy is the same records, so what it
 * answers is what is there when it is asked.
 */
const memoryFactory = (mounted: readonly AxumMounted[]): readonly string[] => {
  const askers = mounted.filter((resource) => resource.asks !== undefined);
  const lastAsker = askers.at(-1);

  return [
    "/// One in-memory repository per resource, by the name of its module.",
    "pub struct MemoryRepositories {",
    ...mounted.map(
      (resource) =>
        `pub ${fieldOf(resource)}: ${resource.module}::repository::${resource.memoryRepository},`,
    ),
    "}",
    "",
    "/// The in-memory repositories, each handed what a database's foreign keys would",
    "/// keep for it: a write that names a record there is not is not made, and a",
    "/// record that another points at is not removed. Each is made first and then",
    "/// handed copies of the others to ask, since each needs the ones made after it",
    "/// as much as those made before. A copy is the same records, so it answers",
    "/// with what is there when it is asked.",
    "pub fn memory_repositories() -> MemoryRepositories {",
    "let made = MemoryRepositories {",
    ...mounted.map(
      (resource) =>
        `${fieldOf(resource)}: ${resource.module}::repository::${resource.memoryRepository}::new(),`,
    ),
    "};",
    "",
    "// Taken by each write that asks another repository: one for all of them.",
    "let gate = std::sync::Arc::new(std::sync::Mutex::new(()));",
    "",
    "MemoryRepositories {",
    ...mounted.map((resource) =>
      resource.asks === undefined
        ? resource.shared === true
          ? `${fieldOf(resource)}: made.${fieldOf(resource)}.clone(),`
          : `${fieldOf(resource)}: made.${fieldOf(resource)},`
        : `${fieldOf(resource)}: made.${fieldOf(resource)}.clone().asking(${askingWith(resource, mounted, resource === lastAsker)}),`,
    ),
    "}",
    "}",
    "",
  ];
};

/** Whether the app's in-memory repositories ask each other anything. */
const linksMemory = (mounted: readonly AxumMounted[]): boolean =>
  mounted.some((resource) => resource.asks !== undefined);

export const composeAxumApp = (
  resources: readonly AxumMounted[],
  options: AxumAppOptions,
): string => {
  // Each resource's module by its whole path (`crate::resources::tasks`), in
  // every line that names it, and no `use` that would let the line say less.
  // A module is named for a plural, and a plural is anybody's to choose:
  // `time`, `serde` and `axum` are crates this file reads from, `header` is a
  // module it imports where callers are identified, and brought into scope by
  // their bare names they take those names' places ("unresolved import
  // `time::OffsetDateTime`", "the name `header` is defined multiple times").
  // A path from the crate's root collides with nothing, whatever this file
  // comes to import later, so no list of names to avoid is kept.
  const mounted = resources.map((resource) => ({
    ...resource,
    module: `${options.resources}::${resource.module}`,
  }));
  // An example that needs another record first is listed apart (`linked`).
  const exampled = mounted.filter(
    (resource) => resource.example !== undefined && needsOf(resource, mounted).length === 0,
  );
  const stored = mounted.every((resource) => resource.postgresRepository !== undefined);
  const withDatabase = options.database && stored;
  // Named where a resource takes it, and held unused where none does: the
  // parameter is there either way, so that what calls the app does not change
  // with what the project's resources happen to do.
  const { graph } = options;
  const audit =
    graph?.records === true || mounted.some((resource) => takesAudit(resource, options.audited))
      ? "audit"
      : "_audit";
  // What the comments over the app's functions call what is put on record:
  // every attempt to change a record, or every request about one. The same
  // functions either way, so the words are all that is chosen here.
  const reads = keepsReads(options.audited);
  const callerPath = options.identifies?.callerPath;
  const identify =
    callerPath !== undefined || graph?.identifies === true || mounted.some(asks)
      ? "identify"
      : "_identify";
  // A resource's storage as its routes are handed it, where the graph is
  // handed the same: a copy, since the graph takes the one it is a copy of.
  const shared = (resource: AxumMounted): string => `repositories.${fieldOf(resource)}.clone()`;
  const inMemory = (resource: AxumMounted): string =>
    linksMemory(mounted)
      ? `repositories.${fieldOf(resource)}`
      : `${resource.module}::repository::${resource.memoryRepository}::new()`;
  const inPostgres = (resource: AxumMounted, last: boolean): string =>
    `${resource.module}::postgres::${resource.postgresRepository ?? ""}::new(${last ? "pool" : "pool.clone()"})`;
  // Described only when every resource is: a document that left one out would
  // describe an API that is not the one being served. The same rule, for the
  // same reason, as a TypeScript app's.
  const described =
    options.openapi !== undefined && mounted.every((resource) => resource.openapi !== undefined)
      ? options.openapi
      : undefined;
  const held = described === undefined ? [] : heldBy(mounted, described, callerPath);
  // Whether any list can be followed. Only then does the app declare what
  // following is given, and take it: an app that follows nothing is written as
  // it was, and what calls it does not change.
  const follows = mounted.some((resource) => resource.followed === true);

  return [
    "use std::future::Future;",
    "use std::io::Write;",
    "",
    ...(callerPath === undefined
      ? []
      : [
          "use axum::extract::State;",
          "use axum::http::{HeaderMap, StatusCode, header};",
          "use axum::response::{IntoResponse, Response};",
        ]),
    "use axum::routing::get;",
    "use axum::{Json, Router};",
    "use serde::Serialize;",
    `use serde_json::{${described === undefined ? "" : "Map, "}Value, json};`,
    ...(withDatabase ? ["use sqlx::PgPool;"] : []),
    "use time::OffsetDateTime;",
    "use time::macros::format_description;",
    "",
    // Declared here and not in `src/lib.rs`, which is the project's own file: a
    // project that asks for GraphQL has all of it from a sync. What that makes
    // of its place is a folder under this module's name.
    ...(graph === undefined
      ? []
      : [
          "/// What answers GraphQL, over the same repositories, the same audit sink and the",
          "/// same way of finding out who is calling as the routes.",
          `pub mod ${GRAPH_FOLDER};`,
          "",
        ]),
    "/// The resources this app serves, each under a path of its own name.",
    `pub const RESOURCES: [&str; ${mounted.length}] = [${mounted.map((resource) => rustString(resource.slug)).join(", ")}];`,
    "",
    ...spelledColumns(mounted),
    "/// A resource's generated example, with what a test needs to know in order to",
    "/// take it through every operation the resource has.",
    "pub struct ResourceExample {",
    "/// The path the resource is served under.",
    "pub resource: &'static str,",
    "/// The field a record is addressed by.",
    "pub key: &'static str,",
    "pub operations: &'static [&'static str],",
    "/// A body that creates a record.",
    "pub create: Value,",
    "/// A body that replaces that record, different wherever the schema allows.",
    "pub replace: Value,",
    "/// Changes to `create`, each of which is refused for the one rule it breaks:",
    "/// a list of `{ field, that, value }`, with no `value` where the field is",
    "/// left out.",
    "pub refused: Value,",
    "}",
    "",
    "/// Every resource's example. A project's tests walk this, so a resource added",
    "/// to the project is written to and read back by them the day it is added.",
    "pub fn examples() -> Vec<ResourceExample> {",
    ...(exampled.length === 0 ? ["Vec::new()"] : ["vec![", ...exampled.flatMap(exampleEntry), "]"]),
    "}",
    "",
    ...linkedExamples(mounted),
    ...accessDeclarations,
    ...said(mounted, options.identifies),
    "/// The path the app serves its own description at, an OpenAPI 3.1 document,",
    "/// or `None` in a project whose formation.config.json asks for none.",
    `pub const OPENAPI_PATH: Option<&str> = ${described === undefined ? "None" : `Some(${rustString(described.path)})`};`,
    "",
    ...graphSaid(graph, exampled),
    ...auditDeclarations("a record", true, options.audited),
    ...(follows ? followDeclarations : []),
    "async fn health() -> Json<Value> {",
    'Json(json!({ "ok": true }))',
    "}",
    "",
    ...(callerPath === undefined ? [] : whoami(options.logs ?? DEFAULT_AXUM_LOGS)),
    ...(described === undefined ? [] : description(mounted, held, callerPath)),
    "/// The app over records held in memory: for tests, and for running before a",
    "/// database is chosen. Nothing it is told survives a restart.",
    "///",
    ...(reads
      ? [
          "/// Every request about a record is put on record in the process's own",
          "/// output, a line of JSON each, one that only reads as much as one that",
          "/// changes something: see `ToOutput`. To put them somewhere else, call",
          "/// `memory_app_with`.",
        ]
      : [
          "/// Every attempt to change a record is put on record in the process's own",
          "/// output, a line of JSON each: see `ToOutput`. To put them somewhere else,",
          "/// call `memory_app_with`.",
        ]),
    "///",
    "/// It takes every caller for nobody: see `Unidentified`. Where a route asks",
    "/// who is calling, that is a 401, and `memory_app_with` is what to call.",
    "pub fn memory_app() -> Router {",
    "memory_app_with(ToOutput, Unidentified)",
    "}",
    "",
    ...(reads
      ? [
          "/// The app over records held in memory, handed where every request about a",
          "/// record is put on record and how to find out who is calling. A test hands",
          "/// it something that collects the first, or `Unrecorded` to keep none, and a",
          "/// caller of its own making for the second.",
        ]
      : [
          "/// The app over records held in memory, handed where every attempt to change",
          "/// a record is put on record and how to find out who is calling. A test hands",
          "/// it something that collects the first, or `Unrecorded` to keep none, and a",
          "/// caller of its own making for the second.",
        ]),
    ...(follows
      ? [
          "pub fn memory_app_with<A: Audit, I: Identify>(audit: A, identify: I) -> Router {",
          "memory_app_following(audit, identify, Following::default())",
          "}",
          "",
          "/// The same app, handed what following a list is given as well: how the process",
          "/// says it is about to stop, so that every followed list is closed in order, and",
          "/// for a test a clock of its own. See `Following`.",
          `pub fn memory_app_following<A: Audit, I: Identify>(${audit}: A, ${identify}: I, following: Following) -> Router {`,
        ]
      : [`pub fn memory_app_with<A: Audit, I: Identify>(${audit}: A, ${identify}: I) -> Router {`]),
    ...(linksMemory(mounted) ? ["let repositories = memory_repositories();", ""] : []),
    ...(graph === undefined ? [] : sharedStorage(mounted, inMemory)),
    ...mounts(
      mounted,
      graph === undefined ? inMemory : shared,
      callerPath,
      described?.path,
      options.audited,
      graph,
    ),
    "}",
    "",
    ...(linksMemory(mounted) ? memoryFactory(mounted) : []),
    ...(withDatabase
      ? [
          "/// The app over the tables of a Postgres database. The tables are the ones",
          "/// the project's migrations make; see `database`, which applies them.",
          "///",
          ...(reads
            ? [
                "/// Every request about a record is put on record in the process's own",
                "/// output: see `ToOutput`. To put them somewhere else, call",
                "/// `postgres_app_with`. It takes every caller for nobody, as `memory_app` does.",
              ]
            : [
                "/// Every attempt to change a record is put on record in the process's own",
                "/// output: see `ToOutput`. To put them somewhere else, call",
                "/// `postgres_app_with`. It takes every caller for nobody, as `memory_app` does.",
              ]),
          "pub fn postgres_app(pool: PgPool) -> Router {",
          "postgres_app_with(pool, ToOutput, Unidentified)",
          "}",
          "",
          ...(reads
            ? [
                "/// The app over the tables of a Postgres database, handed where every request",
                "/// about a record is put on record and how to find out who is calling.",
              ]
            : [
                "/// The app over the tables of a Postgres database, handed where every attempt",
                "/// to change a record is put on record and how to find out who is calling.",
              ]),
          ...(follows
            ? [
                "pub fn postgres_app_with<A: Audit, I: Identify>(pool: PgPool, audit: A, identify: I) -> Router {",
                "postgres_app_following(pool, audit, identify, Following::default())",
                "}",
                "",
                "/// The same app, handed what following a list is given as well: see",
                "/// `memory_app_following`.",
              ]
            : []),
          `pub fn postgres_app_${follows ? "following" : "with"}<A: Audit, I: Identify>(`,
          `${mounted.length === 0 ? "_pool" : "pool"}: PgPool,`,
          `${audit}: A,`,
          `${identify}: I,`,
          ...(follows ? ["following: Following,"] : []),
          ") -> Router {",
          ...(graph === undefined ? [] : sharedStorage(mounted, inPostgres)),
          ...mounts(
            mounted,
            graph === undefined ? inPostgres : shared,
            callerPath,
            described?.path,
            options.audited,
            graph,
          ),
          "}",
          "",
        ]
      : []),
    ...(held.length === 0 ? [] : jsonTests(held.map((entry) => entry.name))),
  ].join("\n");
};
