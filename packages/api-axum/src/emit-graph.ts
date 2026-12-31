import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Audited, RecordScopes, Resource } from "@formationjs/resource";
import { supports } from "@formationjs/resource";
import type { GraphSchema } from "@formationjs/server-kit";
import {
  DEFAULT_LIMIT,
  GRAPH_FOLDER,
  GRAPH_LIMITS,
  GRAPH_MODULE,
  GRAPH_ROUTES_MODULE,
  GRAPH_SCHEMA_MODULE,
  MAX_BODY_BYTES,
  MAX_LIMIT,
  graphSchemaOf,
  graphSchemaText,
} from "@formationjs/server-kit";

import type { AccessSource } from "./emit-access.js";
import { guards, sentOnce } from "./emit-access.js";
import type { AuditSource } from "./emit-audit.js";
import { keepsReads } from "./emit-audit.js";
import { sendsJson } from "./emit-handlers.js";
import { arriving, jsonBodyOf } from "./emit-routes.js";
import type { GraphHandling } from "./graph-module.js";
import { GRAPH_IMPORTS, graphAnswered, graphShapes, graphWork } from "./graph-module.js";
import type { AxumLogs } from "./logs.js";
import { DEFAULT_AXUM_LOGS, sayFailed } from "./logs.js";
import { namesFor } from "./names.js";
import { rustString } from "./rust.js";

/**
 * GraphQL over resources that are already generated for axum:
 *
 *     graphql/
 *       mod.rs      the module's parts
 *       schema.rs   the schema, as the text `@formationjs/server-kit` makes
 *       graph.rs    what a request is answered, with no axum in it
 *       routes.rs   the axum binding: `POST /graphql`, to nest under that path
 *
 * What is built is what a query reads: one record by its key, a page of a
 * list, and through either the records their fields point at. A field asks the
 * `read` or the `list` handler the resource's own route asks, so a rule added
 * to a route holds here with nothing written twice: who may read what is the
 * handler's to say, and the graph hands it the caller, whom it finds out once
 * for a request in the way the app was told to.
 *
 * What a query reads goes on record where the project keeps its reads. In this
 * service it is a resource's route that writes the entry and not its handler
 * (`handlers::recorded`), so what a field asks is one function that does both,
 * as the route does, and there is nothing else for a field to ask.
 *
 * A list that can be followed is a list here like any other. Nothing is
 * followed over GraphQL, in this service or in the TypeScript one.
 *
 * Everything else the TypeScript graph does is refused below by name, and not
 * left out in silence. That is why a resource is taken with nothing but these
 * two operations: the caller narrows it (`operations: ["list", "read"]`),
 * `graphSchemaOf` then says nothing of a write, and the document a client reads
 * is true of the service. The registry does not offer this to a project yet.
 */

/** One resource the graph answers for. */
export type AxumGraphServed = Readonly<{
  /** The resource with `read`, `list` or both as its only operations. Its generated module may have the others. */
  resource: Resource;
  /** Its generated module, as a path from the crate: `crate::resources::orders`. */
  module: string;
  /** Who may do what to it, where the project says: what its module was generated with. */
  access?: AccessSource;
  /** Which of its records a caller is given, where the project says. Read only to be refused, for now. */
  records?: RecordScopes;
}>;

export type AxumGraphInput = Readonly<{
  served: readonly AxumGraphServed[];
  /** What is put on record, where the project says: what the resources' modules were generated with. */
  audited?: Audited;
  /** Where the audit types are declared: the app module, in a project. Needed where reads are kept. */
  audit?: AuditSource;
  /** How the route says why it answered 500, as `emitAxumResource` takes it. */
  logs?: AxumLogs;
}>;

export type AxumGraphOutput = Readonly<{
  /** The module's folder, and its name. */
  folder: string;
  /** Paths relative to that folder; not yet formatted. None where anything was refused. */
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

const refusal = (message: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message,
});

const listed = (words: readonly string[]): string => words.map((word) => `"${word}"`).join(", ");

/** What a resource asks of the graph that is not built, each in a sentence of its own. */
const refusalsOf = ({ resource, records }: AxumGraphServed): readonly Diagnostic[] => {
  const others = resource.operations.filter(
    (operation) => operation !== "read" && operation !== "list",
  );

  return [
    ...(supports(resource, "read") || supports(resource, "list")
      ? []
      : [
          refusal(
            `The GraphQL written for axum answers records and lists of them, and "${resource.name}" has no "read" and no "list" to ask for either.`,
          ),
        ]),
    // A schema with a `Mutation` in it would be a promise this service does not
    // keep, so it is not made and cut down: it is refused.
    ...(others.length === 0
      ? []
      : [
          refusal(
            `The GraphQL written for axum reads and changes nothing yet: "${resource.name}" was given with ${listed(others)} besides. Hand it over with "read" and "list" as its only operations. Its routes keep the others.`,
          ),
        ]),
    // Refused and not written without it, for the reason a resource's own
    // refusals give: it would hand every caller what the rules keep from some.
    // No Rust service has rules about one record yet, its routes included.
    ...(records === undefined
      ? []
      : [
          refusal(
            `The GraphQL written for axum gives every caller the same records, and "${resource.name}" states "records": which of them a caller is given.`,
          ),
        ]),
  ];
};

const moduleSource = [GRAPH_MODULE, GRAPH_ROUTES_MODULE, GRAPH_SCHEMA_MODULE]
  .map((name) => `pub mod ${name};\n`)
  .join("");

/**
 * As many `#` as it takes for nothing in the text to end the literal it is
 * put in: one more than the longest run of them after a quote.
 */
const hashesFor = (text: string): string =>
  "#".repeat(
    1 + Math.max(0, ...Array.from(text.matchAll(/"(#*)/g), ([, hashes = ""]) => hashes.length)),
  );

/**
 * The schema as a module, and not a `.graphql` file taken in with
 * `include_str!`. git may check a text file out with CRLF line ends, and
 * rustc reads those as LF in a source file and in no other, so the text a
 * file held would turn on whose machine built the service.
 */
const schemaSource = (schema: GraphSchema): string => {
  const text = graphSchemaText(schema);
  const hashes = hashesFor(text);

  return [
    "/// The schema: every type, field and argument a request to `/graphql` can",
    "/// name. The service answers by it, and does not answer questions about it.",
    `pub const SCHEMA_TEXT: &str = r${hashes}"${text}"${hashes};`,
    "",
  ].join("\n");
};

const grouped = (value: number): string => value.toLocaleString("en-US").replaceAll(",", "_");

const limits: readonly string[] = [
  "/// The most bytes of a body that are read, as for a body the routes take.",
  `pub const MAX_BODY_BYTES: usize = ${grouped(MAX_BODY_BYTES)};`,
  "",
  "/// What one request may ask for. These are the numbers the TypeScript service",
  "/// has. A query that is over one is refused before any handler is asked.",
  "///",
  "/// The characters a document may be long, in the units JavaScript counts text in.",
  `pub const MAX_DOCUMENT: usize = ${grouped(GRAPH_LIMITS.document)};`,
  "/// The fields a query may be deep, and the fragments that may be written",
  "/// inside one another between two fields.",
  `pub const MAX_DEPTH: usize = ${grouped(GRAPH_LIMITS.depth)};`,
  "/// The reads a query may come to: one for each field of `Query`, and one for",
  "/// each field that answers the record another points at. Under a list that is one",
  "/// for each record of the page.",
  `pub const MAX_CALLS: usize = ${grouped(GRAPH_LIMITS.calls)};`,
  "/// How many of those may be for a list. A record is read by its key, which a",
  "/// database answers from an index. A list is a page and a count of every record it",
  "/// could hold, and either may be a read of the whole table.",
  `pub const MAX_LISTS: usize = ${grouped(GRAPH_LIMITS.lists)};`,
  "/// The fields a query may have in all, a fragment's counted wherever it is spread,",
  "/// and each for every record it is asked of. A list counts each record of its page",
  "/// besides, asked for or not, since the page is read either way.",
  `pub const MAX_COST: usize = ${grouped(GRAPH_LIMITS.cost)};`,
  "/// The characters of a key a handler is asked by (`keyed`).",
  `pub const MAX_KEY: usize = ${grouped(GRAPH_LIMITS.key)};`,
  "",
  "/// A page as the routes read `limit`: this many records where none is asked for,",
  "/// and this many at most. Here to count what a list costs before it is read.",
  `const DEFAULT_LIMIT: usize = ${grouped(DEFAULT_LIMIT)};`,
  `const MAX_LIMIT: usize = ${grouped(MAX_LIMIT)};`,
  "",
];

/** A resource with what each part of the module calls it. */
type Named = Readonly<{
  /** Its GraphQL type, which has its own name. */
  type: string;
  /** The field of `Repositories` that holds its storage. */
  field: string;
  /** The type parameter that storage is of. By number: a name could be a type of the module's. */
  parameter: string;
  module: string;
  answer: string;
  repository: string;
  operations: Resource["operations"];
  /** What it is called on record: the path its routes are under. */
  slug: string;
  /** Whether its handlers ask who is calling, and so take a caller first. */
  guarded: boolean;
}>;

const namedOf = ({ resource, module, access }: AxumGraphServed, index: number): Named => {
  const names = namesFor(resource);

  return {
    type: resource.name,
    field: names.module,
    parameter: `R${index + 1}`,
    module,
    answer: names.answer,
    repository: names.repository,
    operations: resource.operations,
    slug: resource.slug,
    guarded: guards(access),
  };
};

/** What each handler that is asked takes, and the answer that holds what it was asked for. */
const ASKED = {
  read: {
    given: "key: String",
    passed: "&key",
    found: "Found",
    as: "Reader",
    entry: "Read",
    named: "Some(&key)",
  },
  list: {
    given: "query: Query",
    passed: "&query, None",
    found: "Listed",
    as: "Lister",
    entry: "List",
    named: "None",
  },
} as const;

/**
 * One handler of a resource, as `Handlers` holds it. A list is asked for as
 * JSON: with no `Accept`.
 *
 * Where reads are kept the entry is written here, by the lines a route writes
 * one by, once the handler has answered: a refusal and a failure are on record
 * as much as a page is.
 */
const handlerOf = (
  operation: keyof typeof ASKED,
  { type, parameter, module, answer, guarded }: Named,
  { identifies, keeps }: GraphHandling,
): readonly string[] => {
  const { given, passed, found, as, entry, named } = ASKED[operation];
  const by = guarded || keeps ? "by" : "_by";
  const handed = identifies || keeps ? `${given}, ${by}: By` : given;
  const caller = guarded ? "&by.caller, " : "";
  const challenge = guarded ? "Some(handlers::CHALLENGE)" : "None";

  return [
    `(${rustString(type)}, {`,
    `use ${module}::handlers::{self, ${answer}};`,
    "",
    `let repository = Arc::clone(&${parameter.toLowerCase()});`,
    ...(keeps ? ["let audit = audit.clone();"] : []),
    "",
    `Box::new(move |${handed}| {`,
    "let repository = Arc::clone(&repository);",
    ...(keeps ? ["let audit = audit.clone();"] : []),
    "",
    "Box::pin(async move {",
    ...(keeps
      ? [
          `let answer = handlers::${operation}(${caller}&*repository, ${passed}).await;`,
          `let answer = handlers::recorded(&audit, AuditOperation::${entry}, ${caller}${named}, &by.arrived, answer).await?;`,
        ]
      : [`let answer = handlers::${operation}(${caller}&*repository, ${passed}).await?;`]),
    "let status = answer.status();",
    "",
    `if let ${answer}::${found}(body) = answer {`,
    "found(&body)",
    `} else if let ${answer}::Refused(problem) = answer {`,
    identifies ? `refusal(status, &problem, ${challenge})` : "refusal(status, &problem)",
    "} else {",
    `Err(unread(${rustString(type)}))`,
    "}",
    "}) as Reading",
    `}) as ${as}`,
    "}),",
  ];
};

/** What the module takes from where a project declares who is calling and what is put on record. */
const takenFrom = (from: string | undefined, { identifies, keeps }: GraphHandling) =>
  from === undefined
    ? []
    : [
        `use ${from}::{${[...(keeps ? ["Arrived", "Audit", "AuditEntry", "AuditError", "AuditOperation"] : []), ...(identifies ? ["Caller"] : [])].join(", ")}};`,
        "",
      ];

const graphSource = (
  schema: GraphSchema,
  served: readonly Named[],
  handling: GraphHandling,
  from: string | undefined,
): string => {
  const { identifies, keeps } = handling;
  const bounds = served.map(
    ({ parameter, module, repository }) => `${parameter}: ${module}::repository::${repository},`,
  );
  const having = (operation: keyof typeof ASKED): readonly Named[] =>
    served.filter(({ operations }) => operations.includes(operation));
  // The fields of `Query` that ask one kind of handler, with the type of record each asks for.
  const roots = (asked: keyof typeof ASKED): readonly string[] =>
    schema.query
      .filter(({ operation }) => operation === asked)
      .map(({ name, resource }) => `(${rustString(name)}, ${rustString(resource)}),`);
  // A graph that puts what it reads on record takes where to, as the routes do.
  const generics = [...bounds, ...(keeps ? ["A: Audit,"] : [])].join(" ");
  const storage = `Repositories<${served.map(({ parameter }) => parameter).join(", ")}>`;

  return [
    "//! `POST /graphql`, as data in and data out: what a request is answered, with",
    "//! no HTTP framework in it. `routes.rs` hands it a request's body and sends",
    "//! what it says.",
    "//!",
    "//! A field that answers a record or a page asks the handler its own route asks.",
    "",
    // The app's names among the module's own. The list ends with a blank line.
    ...GRAPH_IMPORTS.slice(0, -1),
    ...takenFrom(from, handling),
    ...(from === undefined ? [""] : []),
    ...limits,
    ...graphShapes(handling),
    ...sendsJson("GraphBody"),
    ...graphAnswered(handling),
    "/// The storage the fields read, one repository for each resource, by the name",
    "/// of its module.",
    `pub struct ${storage} {`,
    ...served.map(({ field, parameter }) => `pub ${field}: ${parameter},`),
    "}",
    "",
    "/// The handlers the fields ask, by the type of the records each answers. A",
    "/// handler of one resource and a handler of another are different types to Rust,",
    "/// and what asks them here is one function, so each is put behind the same one.",
    ...(keeps
      ? [
          "///",
          "/// Each puts what it was asked on record before it answers, by the function the",
          "/// resource's own routes do that by. A field has no other way to ask, so none can",
          "/// read what is on record nowhere.",
        ]
      : []),
    `fn handlers<${generics}>(repositories: ${storage}${keeps ? ", audit: A" : ""}) -> Handlers {`,
    // Named by number, as the parameters are: a resource's own name could be
    // `repositories`.
    ...served.map(
      ({ field, parameter }) => `let ${parameter.toLowerCase()} = Arc::new(repositories.${field});`,
    ),
    "",
    "Handlers {",
    "read: HashMap::from([",
    ...having("read").flatMap((one) => handlerOf("read", one, handling)),
    "]),",
    "list: HashMap::from([",
    ...having("list").flatMap((one) => handlerOf("list", one, handling)),
    "]),",
    ...(keeps
      ? [
          "record: Box::new(move |entry| {",
          "let audit = audit.clone();",
          "",
          "Box::pin(async move { audit.record(entry).await })",
          "}),",
        ]
      : []),
    "}",
    "}",
    "",
    "/// The fields of `Query` that read a record by its key, and the type of it.",
    "const RECORDS: &[(&str, &str)] = &[",
    ...roots("read"),
    "];",
    "",
    "/// The fields of `Query` that answer a page, and the type of the records in it.",
    "const LISTS: &[(&str, &str)] = &[",
    ...roots("list"),
    "];",
    "",
    ...(identifies
      ? [
          "/// The types whose records' handlers ask who is calling. It decides nothing of who",
          "/// may read them, which is theirs to say: only whether the request has to be asked",
          "/// who sent it.",
          "const GUARDED: &[&str] = &[",
          ...served.filter(({ guarded }) => guarded).map(({ type }) => `${rustString(type)},`),
          "];",
          "",
        ]
      : []),
    ...(keeps
      ? [
          "/// What each type's records are called on record: the path their routes are under.",
          "const SLUGS: &[(&str, &str)] = &[",
          ...served.map(({ type, slug }) => `(${rustString(type)}, ${rustString(slug)}),`),
          "];",
          "",
          "/// Every field of `Query` in the schema's order, with the handler it asks and the",
          "/// type of the records it asks for: what a request that is refused is on record as.",
          "const ROOTS: &[(&str, AuditOperation, &str)] = &[",
          ...schema.query.map(
            ({ name, operation, resource }) =>
              `(${rustString(name)}, AuditOperation::${ASKED[operation].entry}, ${rustString(resource)}),`,
          ),
          "];",
          "",
        ]
      : []),
    "/// A field that answers the record another field points at: the type it is in",
    "/// and what it is called there, and then the field beside it that holds the",
    "/// key and the type of the record it answers.",
    "type Follow = ((&'static str, &'static str), (&'static str, &'static str));",
    "",
    "const FOLLOWS: &[Follow] = &[",
    ...schema.follows.map(
      ({ type, name, by, resource }) =>
        `((${rustString(type)}, ${rustString(name)}), (${rustString(by)}, ${rustString(resource)})),`,
    ),
    "];",
    "",
    ...graphWork(handling),
    "/// A graph over an app's storage. Hand it the repositories the routes are",
    "/// handed: a copy of one is the same records.",
    ...(keeps
      ? [
          "///",
          "/// `audit` is where what a query reads is put on record, and what a request that",
          "/// is refused asked for: hand it the one the routes are handed.",
        ]
      : []),
    `pub fn create_graph<${generics}>(repositories: ${storage}${keeps ? ", audit: A" : ""}) -> Graph {`,
    `Graph::over(handlers(repositories${keeps ? ", audit" : ""}))`,
    "}",
    "",
  ].join("\n");
};

/**
 * The axum binding. Who is asking and how the request arrived are read off it
 * by the functions a resource's routes read them by: the same text, written
 * into this module as it is into each of those (`sentOnce`, `arriving`).
 */
const routesSource = (
  logs: AxumLogs,
  { identifies, keeps }: GraphHandling,
  from: string | undefined,
): string => {
  const reads = identifies || keeps;

  return [
    ...(keeps ? ["use std::net::SocketAddr;"] : []),
    "use std::sync::Arc;",
    "",
    "use axum::body::Bytes;",
    "use axum::extract::rejection::{BytesRejection, FailedToBufferBody};",
    `use axum::extract::{${keeps ? "ConnectInfo, " : ""}DefaultBodyLimit, FromRequest, Request, State};`,
    `use axum::http::{HeaderMap, ${keeps ? "HeaderName, " : ""}HeaderValue, StatusCode, header};`,
    "use axum::response::{IntoResponse, Response};",
    "use axum::routing::post;",
    `use axum::{${keeps ? "Extension, " : ""}Json, Router};`,
    "",
    ...(from === undefined
      ? []
      : [
          `use ${from}::{${[...(keeps ? ["Arrived"] : []), ...(identifies ? ["Identify"] : [])].join(", ")}};`,
          "",
        ]),
    "use super::graph::{self, Graph, GraphBody, MAX_BODY_BYTES};",
    "",
    ...jsonBodyOf({
      body: "GraphBody",
      from: "graph",
      read: identifies
        ? [
            "/// It is read before anybody is asked who is calling, where a resource's route",
            "/// asks first: whether a request has to be asked is in the query it holds.",
          ]
        : [
            "/// Nothing here asks who is calling, so there is nobody to turn away before",
            "/// the body is read.",
          ],
    }),
    // A header is read for the two things a resource's routes read one for.
    ...(reads ? sentOnce : []),
    ...(keeps ? arriving : []),
    "/// The one route. An answer is one caller's and one moment's, and a cache",
    "/// between here and there is told to keep none.",
    ...(reads
      ? [
          `async fn answer${identifies ? "<I: Identify>" : ""}(`,
          identifies
            ? "State((graph, identify)): State<(Arc<Graph>, I)>,"
            : "State(graph): State<Arc<Graph>>,",
          "headers: HeaderMap,",
          ...(keeps ? ["peer: Option<Extension<ConnectInfo<SocketAddr>>>,"] : []),
          "request: Request,",
          ") -> Response {",
          ...(keeps ? ["let arrived = arrived_of(&headers, peer);"] : []),
          "let body = body_of(request).await;",
          ...(identifies
            ? [
                "// Asked where the graph waits for it, and at no other time.",
                "let who = async {",
                "let named = |name: &str| sent_once(&headers, name);",
                "",
                "identify.identify(&named).await",
                "};",
              ]
            : []),
          `let mut response = match graph.answer(${["body", ...(keeps ? ["arrived.clone()"] : []), ...(identifies ? ["who"] : [])].join(", ")}).await {`,
        ]
      : [
          "async fn answer(State(graph): State<Arc<Graph>>, request: Request) -> Response {",
          "let mut response = match graph.answer(body_of(request).await).await {",
        ]),
    ...(identifies
      ? [
          "Ok(answer) => {",
          "let mut response = (",
          "StatusCode::from_u16(answer.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),",
          "Json(answer.body),",
          ").into_response();",
          "",
          "// What to come back with, where a handler could not tell who was asking.",
          "if let Some(challenge) = answer.challenge {",
          "response.headers_mut().insert(header::WWW_AUTHENTICATE, HeaderValue::from_static(challenge));",
          "}",
          "",
          "response",
          "}",
        ]
      : [
          "Ok(answer) => (",
          "StatusCode::from_u16(answer.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),",
          "Json(answer.body),",
          ").into_response(),",
        ]),
    "// What failed is for whoever runs the service, and never for the caller.",
    "Err(failure) => {",
    sayFailed(logs, `${GRAPH_FOLDER}: {failure}`),
    "StatusCode::INTERNAL_SERVER_ERROR.into_response()",
    "}",
    "};",
    "",
    'response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));',
    "",
    keeps ? "naming(&arrived, response)" : "response",
    "}",
    "",
    "/// Any method but a POST. A query in an address would be kept by whatever",
    "/// writes addresses down, so there is no GET to ask one with, and no page here",
    "/// to look at. Not found, as in the TypeScript service, and not axum's 405.",
    "async fn no_such_route() -> Response {",
    '(StatusCode::NOT_FOUND, "404 Not Found").into_response()',
    "}",
    "",
    "/// The route, to nest where the graph lives:",
    `/// \`Router::new().nest("/graphql", graph_routes(graph${identifies ? ", identify" : ""}))\`.`,
    ...(identifies
      ? [
          "///",
          "/// `identify` is how to find out who sent a request: hand it the one the routes",
          "/// are handed. It is asked once for a request, where the query reaches a resource",
          "/// that asks who is calling, and what it says is handed to every handler the",
          "/// query asks.",
          "pub fn graph_routes<I: Identify>(graph: Graph, identify: I) -> Router {",
          "Router::new()",
          '.route("/", post(answer::<I>).fallback(no_such_route))',
          ".with_state((Arc::new(graph), identify))",
        ]
      : [
          "pub fn graph_routes(graph: Graph) -> Router {",
          "Router::new()",
          '.route("/", post(answer).fallback(no_such_route))',
          ".with_state(Arc::new(graph))",
        ]),
    "}",
    "",
  ].join("\n");
};

export const emitAxumGraph = ({
  served,
  audited,
  audit,
  logs = DEFAULT_AXUM_LOGS,
}: AxumGraphInput): AxumGraphOutput => {
  const handling: GraphHandling = {
    identifies: served.some(({ access }) => guards(access)),
    keeps: keepsReads(audited),
  };
  // A Rust type is its name: a caller one module declares is no caller to the
  // handlers that take another's, and the same goes for an entry.
  const declaring = [
    ...new Set([
      ...served.flatMap(({ access }) => (guards(access) ? [access.from] : [])),
      ...(handling.keeps && audit !== undefined ? [audit.from] : []),
    ]),
  ];
  const refusals = [
    ...(served.length === 0
      ? [refusal("There is no resource for GraphQL to answer for, and a schema needs one.")]
      : []),
    ...served.flatMap(refusalsOf),
    // A read that a project keeps on record and GraphQL does not would be the
    // way to read without leaving a trace.
    ...(handling.keeps && audit === undefined
      ? [
          refusal(
            'This project keeps its reads ("audit": "reads-and-writes"), and nothing says where an entry is declared. Resources generated on their own each declare one, and one graph has one record to put what it reads on: hand over "audit", the module they all take it from.',
          ),
        ]
      : []),
    ...(declaring.length > 1
      ? [
          refusal(
            `Who is calling and what is put on record are declared in more than one module (${listed(declaring)}), and one graph hands every resource the same caller and the same entries.`,
          ),
        ]
      : []),
  ];

  if (refusals.length > 0) return { folder: GRAPH_FOLDER, files: [], diagnostics: refusals };

  const schema = graphSchemaOf(served.map(({ resource }) => resource));

  if (schema.kind === "failed") {
    return { folder: GRAPH_FOLDER, files: [], diagnostics: schema.diagnostics };
  }

  return {
    folder: GRAPH_FOLDER,
    files: [
      { path: "mod.rs", content: moduleSource },
      {
        path: `${GRAPH_MODULE}.rs`,
        content: graphSource(schema.value, served.map(namedOf), handling, declaring[0]),
      },
      { path: `${GRAPH_ROUTES_MODULE}.rs`, content: routesSource(logs, handling, declaring[0]) },
      { path: `${GRAPH_SCHEMA_MODULE}.rs`, content: schemaSource(schema.value) },
    ],
    diagnostics: schema.diagnostics,
  };
};
