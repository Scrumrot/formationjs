import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Audited, RecordScopes, Resource } from "@formationjs/resource";
import { managedWith, suppliedFields, supports } from "@formationjs/resource";
import type { GraphSchema, GraphWrite } from "@formationjs/server-kit";
import {
  DEFAULT_LIMIT,
  GRAPH_FOLDER,
  GRAPH_LIMITS,
  GRAPH_MODULE,
  GRAPH_ROUTES_MODULE,
  GRAPH_SCHEMA_MODULE,
  MAX_BODY_BYTES,
  MAX_LIMIT,
  graphFederationText,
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
import { graphAnswered, graphImports, graphShapes, graphWork } from "./graph-module.js";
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
 * A query reads one record by its key, a page of a list, and through either the
 * records their fields point at. A mutation creates, replaces, revises or
 * deletes one record. A field asks the handler the resource's own route asks,
 * so a rule added to a route holds here with nothing written twice: who may
 * read or write what, what a body may hold and which version is written over
 * are the handler's to say, and the graph hands it the caller, whom it finds
 * out once for a request in the way the app was told to.
 *
 * A write goes on record in every project, and what a query reads where the
 * project keeps its reads. In this service it is a resource's route that writes
 * the entry and not its handler (`handlers::recorded`), so what a field asks is
 * one function that does both, as the route does, and there is nothing else for
 * a field to ask.
 *
 * A list that can be followed is a list here like any other. Nothing is
 * followed over GraphQL, in this service or in the TypeScript one.
 *
 * As a federated subgraph (`subgraph`) it is the same graph with what a
 * gateway asks beside it: its schema as text (`_service`), and records by their
 * keys (`_entities`), each of which is a read by the record's own handler. It
 * needs no crate more. A graph that is none comes out as it did before there
 * were any.
 *
 * What the TypeScript graph does and no Rust service does is refused below by
 * name, and not left out in silence. A resource whose module has writes the
 * graph is not to offer is handed over with fewer operations: `graphSchemaOf`
 * then says nothing of them, and the document a client reads is true of the
 * service.
 */

/**
 * The crates what is written here uses and a resource's own module does not,
 * each at the lowest version it is built against. A project lists them when
 * it asks for GraphQL and has no use for them otherwise.
 *
 * One line each, in this form: `scripts/check-advisories.mjs` reads them off
 * this file, since no template's `Cargo.toml` holds them.
 */
export const GRAPH_CRATES = [
  { name: "apollo-compiler", range: "1.34.0" },
  { name: "apollo-parser", range: "0.8.8" },
] as const;

/** One resource the graph answers for. */
export type AxumGraphServed = Readonly<{
  /** The resource, with the operations the graph is to offer. Its generated module has these at least. */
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
  /** Where the audit types are declared: the app module, in a project. Needed where anything goes on record: a write does in every project. */
  audit?: AuditSource;
  /** How the route says why it answered 500, as `emitAxumResource` takes it. */
  logs?: AxumLogs;
  /** Whether it is a federated subgraph, for a gateway to join to others. */
  subgraph?: boolean;
}>;

/** How a project's own tests ask for one resource over GraphQL, as documents to send. */
export type AxumGraphAsked = Readonly<{
  /** The path its routes are under. */
  slug: string;
  /** A mutation that makes its example record, handed as `$input`, and answers it as `made`, with its key and nothing else. */
  create: string;
  /** A query that answers how many there are, as `found { total }`. */
  list: string;
}>;

/** What an app needs in order to mount the graph over the resources it mounts (`composeAxumApp`). */
export type AxumGraphMount = Readonly<{
  /** Whether its route takes the app's way of finding out who is calling. */
  identifies: boolean;
  /** Whether it takes the app's audit sink. */
  records: boolean;
  /** Every resource a test can make a record of and then count, over GraphQL alone. */
  asked: readonly AxumGraphAsked[];
}>;

export type AxumGraphOutput = Readonly<{
  /** The module's folder, and its name. */
  folder: string;
  /** Paths relative to that folder; not yet formatted. None where anything was refused. */
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  /** Absent where nothing was written. */
  mount?: AxumGraphMount;
}>;

const refusal = (message: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message,
});

const listed = (words: readonly string[]): string => words.map((word) => `"${word}"`).join(", ");

/** Whether an operation changes a record. Exhaustive on purpose: a new one has to say so here. */
const WRITES: Readonly<Record<Resource["operations"][number], boolean>> = {
  list: false,
  read: false,
  create: true,
  update: true,
  delete: true,
};

const isWrite = (operation: Resource["operations"][number]): boolean => WRITES[operation];

/**
 * What a resource asks that no Rust service does, each in a sentence of its
 * own. A resource's own module is refused for the same (`emitAxumResource`), so
 * a project never comes this far with one. Asked again here, because this is
 * handed a resource and not the module: a graph written over one it had not
 * been told of would store what the rules refuse.
 */
const refusalsOf = ({ resource, records }: AxumGraphServed): readonly Diagnostic[] => {
  const writes = resource.operations.some(isWrite);
  const stamped = managedWith(resource, "created-by");
  const supplied = supports(resource, "create") ? suppliedFields(resource) : [];

  return [
    // A state any write moves anywhere looks held and is not.
    ...(!writes || resource.moves === undefined
      ? []
      : [
          refusal(
            `The GraphQL written for axum holds no state to its moves, and "${resource.moves.field}" of "${resource.name}" says which of its words may follow which ("x-formation-moves"). A mutation would store any word over any other.`,
          ),
        ]),
    ...(!writes || stamped.length === 0
      ? []
      : [
          refusal(
            `The GraphQL written for axum fills no field with who is calling, and "${resource.name}" has ${listed(stamped.map(({ name }) => name))} ("x-formation-caller") for the server to fill.`,
          ),
        ]),
    ...(supplied.length === 0
      ? []
      : [
          refusal(
            `The GraphQL written for axum creates no record with a field only the app can fill, and "${resource.name}" has ${listed(supplied.map(({ name }) => name))}: required, the server's own, and with no default in the schema.`,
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
    ...(schema.subgraph === undefined
      ? ["/// name. The service answers by it, and does not answer questions about it."]
      : [
          "/// name. The service answers by it and by `FEDERATION_TEXT`, and answers a gateway",
          "/// this text alone (`_service`).",
          "///",
          "/// It is written as a subgraph of Apollo Federation 2. A type with `@key` is an",
          "/// entity: a gateway may ask a record of it by that field alone.",
        ]),
    `pub const SCHEMA_TEXT: &str = r${hashes}"${text}"${hashes};`,
    "",
    ...(schema.subgraph === undefined
      ? []
      : [
          "/// What the specification of a subgraph defines, and the fields of `Query` a",
          "/// gateway asks. Read after `SCHEMA_TEXT` to build the schema that runs, and not",
          "/// sent to a gateway, which has these definitions of its own.",
          `pub const FEDERATION_TEXT: &str = r#"${graphFederationText(schema)}"#;`,
          "",
        ]),
  ].join("\n");
};

const grouped = (value: number): string => value.toLocaleString("en-US").replaceAll(",", "_");

const limitsOf = ({ writes, addressed, subgraph, joins }: GraphHandling): readonly string[] => [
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
  ...(joins
    ? [
        "///",
        "/// A record a gateway asks for by its key (`_entities`) is one, and what is asked of",
        "/// it counts towards `MAX_COST` once for each such record. They are counted as they",
        "/// were sent, in the variables too, before any is looked for.",
      ]
    : []),
  `pub const MAX_CALLS: usize = ${grouped(GRAPH_LIMITS.calls)};`,
  "/// How many of those may be for a list. A record is read by its key, which a",
  "/// database answers from an index. A list is a page and a count of every record it",
  "/// could hold, and either may be a read of the whole table.",
  `pub const MAX_LISTS: usize = ${grouped(GRAPH_LIMITS.lists)};`,
  ...(!writes
    ? []
    : [
        "/// How many fields of `Mutation` a request may ask for. Each is a transaction of",
        "/// its own, made after the one before it. A file of records goes to the route that",
        "/// takes one, which stores all of it or none.",
        `pub const MAX_WRITES: usize = ${grouped(GRAPH_LIMITS.writes)};`,
      ]),
  "/// The fields a query may have in all, a fragment's counted wherever it is spread,",
  "/// and each for every record it is asked of. A list counts each record of its page",
  "/// besides, asked for or not, since the page is read either way.",
  `pub const MAX_COST: usize = ${grouped(GRAPH_LIMITS.cost)};`,
  "/// The values and directives the fields and fragments of a document may be handed",
  "/// in all: what is in an argument, a list's and an object's own values counted,",
  "/// and each `@`. A fragment's are counted wherever it is spread, and those of an",
  "/// operation that is not run as those of the one that is. A document of",
  "/// `MAX_DOCUMENT` characters holds some four thousand, so this refuses none that",
  "/// says each thing once. The TypeScript service has no such limit and needs none:",
  "/// it stops holding a document to the schema at the first thing that is wrong.",
  "pub const MAX_GIVEN: usize = 10_000;",
  "/// The characters of a key a handler is asked by (`keyed`).",
  `pub const MAX_KEY: usize = ${grouped(GRAPH_LIMITS.key)};`,
  ...(addressed
    ? [
        "/// The characters of the version a write is held to (`ifMatch`). A version is 18.",
        "/// One over this is not read, and names no version (`matched`).",
        `pub const MAX_MATCH: usize = ${grouped(GRAPH_LIMITS.match)};`,
      ]
    : []),
  ...(subgraph
    ? [
        "/// The characters of a name a request gives a field of a record. It is written in",
        "/// the answer once for every record it is asked of, so one as long as a document has",
        "/// room for would be an answer of little else.",
        `pub const MAX_NAME: usize = ${grouped(GRAPH_LIMITS.name)};`,
      ]
    : []),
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
  /** What a write's handler takes its body as. */
  body: string;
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
    body: names.body,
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
 * What a handler handed over, with what says its version where the graph has a
 * type that is asked for one. A type that is not is given text nobody reads.
 */
const foundOf = (
  what: "record" | "page",
  name: string,
  type: string,
  { versioned }: GraphHandling,
): string =>
  versioned.length === 0
    ? `found(&${name})`
    : !versioned.includes(type)
      ? `found(${name}, |_, _| String::new())`
      : what === "record"
        ? `found(${name}, |record, _| handlers::version_of(record))`
        : `found(${name}, |page, at| page.items.get(at).map(handlers::version_of).unwrap_or_default())`;

/**
 * What a handler that writes takes beside the caller and the storage, the
 * answer it gives for a write it made, and what that comes to here. Exhaustive
 * on purpose: a new write has to say what it is handed.
 */
const WRITTEN: Readonly<
  Record<
    GraphWrite,
    Readonly<{ entry: string; addressed: boolean; takesInput: boolean; answered: string }>
  >
> = {
  create: {
    entry: "Create",
    addressed: false,
    takesInput: true,
    answered: "Created { record: body, .. }",
  },
  update: { entry: "Update", addressed: true, takesInput: true, answered: "Found(body)" },
  revise: { entry: "Revise", addressed: true, takesInput: true, answered: "Found(body)" },
  remove: { entry: "Remove", addressed: true, takesInput: false, answered: "Removed" },
};

/**
 * One handler that writes, by its field of `Mutation`. It is handed what the
 * route hands it, and its entry is written by the lines the route writes one
 * by. An input that was more than a body may be is handed over as the body a
 * route found too large, so that it is refused where the handler refuses one.
 */
const writerOf = (
  field: string,
  operation: GraphWrite,
  { type, parameter, module, answer, body, guarded }: Named,
  handling: GraphHandling,
): readonly string[] => {
  const { identifies } = handling;
  const { entry, addressed, takesInput, answered } = WRITTEN[operation];
  const caller = guarded ? "&by.caller, " : "";
  const passed = [
    ...(addressed ? ["&handed.key"] : []),
    ...(takesInput ? ["body"] : []),
    ...(addressed ? ["handed.if_match.as_deref()"] : []),
  ].join(", ");

  return [
    `(${rustString(field)}, {`,
    `use ${module}::handlers::{self, ${answer}${takesInput ? `, ${body}` : ""}};`,
    "",
    `let repository = Arc::clone(&${parameter.toLowerCase()});`,
    "let audit = audit.clone();",
    "",
    "Box::new(move |handed: Handed, by: By| {",
    "let repository = Arc::clone(&repository);",
    "let audit = audit.clone();",
    "",
    "Box::pin(async move {",
    ...(takesInput
      ? [`let body = std::future::ready(handed.input.map_or(${body}::TooLarge, ${body}::Json));`]
      : []),
    `let answer = handlers::${operation}(${caller}&*repository, ${passed}).await;`,
    `let answer = handlers::recorded(&audit, AuditOperation::${entry}, ${caller}${addressed ? "Some(&handed.key)" : "None"}, &by.arrived, answer).await?;`,
    "let status = answer.status();",
    "",
    `if let ${answer}::${answered} = answer {`,
    operation === "remove" ? "Ok(Answered::Removed)" : foundOf("record", "body", type, handling),
    `} else if let ${answer}::Refused(problem) = answer {`,
    identifies
      ? `refusal(status, &problem, ${guarded ? "Some(handlers::CHALLENGE)" : "None"})`
      : "refusal(status, &problem)",
    "} else {",
    `Err(unread(${rustString(type)}))`,
    "}",
    "}) as Reading",
    "}) as Writer",
    "}),",
  ];
};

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
  handling: GraphHandling,
): readonly string[] => {
  const { identifies, keeps, keepsReads } = handling;
  const { given, passed, found, as, entry, named } = ASKED[operation];
  const by = guarded || keepsReads ? "by" : "_by";
  const handed = identifies || keeps ? `${given}, ${by}: By` : given;
  const caller = guarded ? "&by.caller, " : "";
  const challenge = guarded ? "Some(handlers::CHALLENGE)" : "None";

  return [
    `(${rustString(type)}, {`,
    `use ${module}::handlers::{self, ${answer}};`,
    "",
    `let repository = Arc::clone(&${parameter.toLowerCase()});`,
    ...(keepsReads ? ["let audit = audit.clone();"] : []),
    "",
    `Box::new(move |${handed}| {`,
    "let repository = Arc::clone(&repository);",
    ...(keepsReads ? ["let audit = audit.clone();"] : []),
    "",
    "Box::pin(async move {",
    ...(keepsReads
      ? [
          `let answer = handlers::${operation}(${caller}&*repository, ${passed}).await;`,
          `let answer = handlers::recorded(&audit, AuditOperation::${entry}, ${caller}${named}, &by.arrived, answer).await?;`,
        ]
      : [`let answer = handlers::${operation}(${caller}&*repository, ${passed}).await?;`]),
    "let status = answer.status();",
    "",
    `if let ${answer}::${found}(body) = answer {`,
    foundOf(operation === "read" ? "record" : "page", "body", type, handling),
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
const takenFrom = (from: string | undefined, handling: GraphHandling) =>
  from === undefined
    ? []
    : [
        `use ${from}::{${[...(handling.keeps ? ["Arrived", "Audit", "AuditEntry", "AuditError", "AuditOperation"] : []), ...(handling.identifies ? ["Caller"] : [])].join(", ")}};`,
        "",
      ];

const graphSource = (
  schema: GraphSchema,
  served: readonly Named[],
  handling: GraphHandling,
  from: string | undefined,
): string => {
  const { identifies, keeps, keepsReads, versioned, subgraph, joins } = handling;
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
  const [version] = schema.versions;
  const named = (type: string): readonly Named[] => served.filter((one) => one.type === type);
  // A graph that puts anything on record takes where to, as the routes do.
  const generics = [...bounds, ...(keeps ? ["A: Audit,"] : [])].join(" ");
  const storage = `Repositories<${served.map(({ parameter }) => parameter).join(", ")}>`;

  return [
    "//! `POST /graphql`, as data in and data out: what a request is answered, with",
    "//! no HTTP framework in it. `routes.rs` hands it a request's body and sends",
    "//! what it says.",
    "//!",
    ...(schema.mutation.length === 0
      ? ["//! A field that answers a record or a page asks the handler its own route asks."]
      : [
          "//! A field that answers a record or a page, and one that writes, asks the handler",
          "//! its own route asks.",
        ]),
    ...(subgraph
      ? [
          "//!",
          "//! It is a subgraph: a gateway joins its schema to those of other services, and asks",
          "//! it on their callers' behalf. So it answers a gateway its schema, to compose",
          ...(joins
            ? [
                "//! (`_service`), and the records another service's answer holds the keys of",
                "//! (`_entities`). Each of those is a read of that record, asked of the handler its",
                "//! route asks, as whoever is calling.",
              ]
            : [
                "//! (`_service`). It has no record to be asked for by its key: no resource of it has",
                "//! both a `read` and a key the schema can say.",
              ]),
        ]
      : []),
    "",
    // The app's names among the module's own. The list ends with a blank line.
    ...graphImports(handling).slice(0, -1),
    ...takenFrom(from, handling),
    ...(from === undefined ? [""] : []),
    ...limitsOf(handling),
    ...graphShapes(handling),
    ...sendsJson("GraphBody"),
    ...graphAnswered(handling),
    schema.mutation.length === 0
      ? "/// The storage the fields read, one repository for each resource, by the name"
      : "/// The storage the fields ask, one repository for each resource, by the name",
    "/// of its module.",
    `pub struct ${storage} {`,
    ...served.map(({ field, parameter }) => `pub ${field}: ${parameter},`),
    "}",
    "",
    "/// The handlers the fields ask, by the type of the records each answers. A",
    "/// handler of one resource and a handler of another are different types to Rust,",
    "/// and what asks them here is one function, so each is put behind the same one.",
    ...(keepsReads
      ? [
          "///",
          "/// Each puts what it was asked on record before it answers, by the function the",
          "/// resource's own routes do that by. A field has no other way to ask, so none can",
          `/// read${schema.mutation.length === 0 ? "" : " or write"} what is on record nowhere.`,
        ]
      : keeps
        ? [
            "///",
            "/// Each that writes puts what it was asked on record before it answers, by the",
            "/// function the resource's own routes do that by. A field has no other way to ask,",
            "/// so none can write what is on record nowhere.",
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
    ...(schema.mutation.length === 0
      ? []
      : [
          "write: HashMap::from([",
          ...schema.mutation.flatMap(({ name, operation, resource }) =>
            named(resource).flatMap((one) => writerOf(name, operation, one, handling)),
          ),
          "]),",
        ]),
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
    ...(schema.subgraph === undefined || !joins
      ? []
      : [
          "/// The types a gateway may ask a record of by its key, and the field the key is in.",
          "const ENTITIES: &[(&str, &str)] = &[",
          ...schema.subgraph.entities.map(
            ({ resource, key }) => `(${rustString(resource)}, ${rustString(key)}),`,
          ),
          "];",
          "",
        ]),
    ...(schema.mutation.length === 0
      ? []
      : [
          "/// Every field of `Mutation` in the schema's order, with the handler it asks and the",
          "/// type of the record it is asked about.",
          "const WRITES: &[(&str, AuditOperation, &str)] = &[",
          ...schema.mutation.map(
            ({ name, operation, resource }) =>
              `(${rustString(name)}, AuditOperation::${WRITTEN[operation].entry}, ${rustString(resource)}),`,
          ),
          "];",
          "",
        ]),
    ...(version === undefined
      ? []
      : [
          "/// What a record's version is asked for by, and the types that have one. It is no",
          "/// field of the record: it is the tag its handlers send as an `ETag`.",
          `const VERSION: &str = ${rustString(version.name)};`,
          `const VERSIONED: &[&str] = &[${versioned.map(rustString).join(", ")}];`,
          "",
        ]),
    ...(identifies
      ? [
          "/// The types whose records' handlers ask who is calling. It decides nothing of who",
          `/// may read${schema.mutation.length === 0 ? "" : " or write"} them, which is theirs to say: only whether the request has to be asked`,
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
        ]
      : []),
    ...(keepsReads
      ? [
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
          `/// \`audit\` is where what ${keepsReads ? (schema.mutation.length === 0 ? "a query reads" : "a request reads and writes") : "a mutation writes"} is put on record, and what a request that`,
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
  handling: GraphHandling,
  from: string | undefined,
): string => {
  const { identifies, keeps } = handling;
  const reads = identifies || keeps;

  return [
    ...(keeps ? ["use std::net::SocketAddr;"] : []),
    ...(identifies
      ? [
          "use std::pin::Pin;",
          "use std::sync::{Arc, Mutex, PoisonError};",
          "use std::task::{Context, Poll, Waker};",
          "",
          "use axum::body::{Body, Bytes};",
        ]
      : ["use std::sync::Arc;", "", "use axum::body::Bytes;"]),
    "use axum::extract::rejection::{BytesRejection, FailedToBufferBody};",
    `use axum::extract::{${keeps ? "ConnectInfo, " : ""}DefaultBodyLimit, FromRequest, Request, State};`,
    `use axum::http::{HeaderMap, ${keeps ? "HeaderName, " : ""}HeaderValue, StatusCode, header};`,
    "use axum::response::{IntoResponse, Response};",
    "use axum::routing::post;",
    `use axum::{${keeps ? "Extension, " : ""}Json, Router};`,
    // The trait a body is read through, for the one that is lent (`Lent`).
    ...(identifies ? ["use http_body::{Body as _, Frame, SizeHint};"] : []),
    "",
    ...(from === undefined
      ? []
      : [
          `use ${from}::{${[...(keeps ? ["Arrived"] : []), ...(identifies ? ["Identify"] : [])].join(", ")}};`,
          "",
        ]),
    `use super::graph::{self, Graph, GraphBody, ${identifies ? "GraphFailure, Late, " : ""}MAX_BODY_BYTES};`,
    "",
    ...jsonBodyOf({
      body: "GraphBody",
      from: "graph",
      read: identifies
        ? [
            "/// It is read before anybody is asked who is calling, where a resource's route",
            "/// asks first: whether a request has to be asked is in the query it holds.",
            "/// So the body is lent to this (`Lent`), and asked once more when the caller",
            "/// is known: whether the time was up by then.",
          ]
        : [
            "/// Nothing here asks who is calling, so there is nobody to turn away before",
            "/// the body is read.",
          ],
    }),
    // A header is read for the two things a resource's routes read one for.
    ...(reads ? sentOnce : []),
    ...(keeps ? arriving : []),
    ...(identifies ? lent : []),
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
          ...(identifies
            ? [
                "let (parts, body) = request.into_parts();",
                "let kept = Lent::of(body);",
                "let body = body_of(Request::from_parts(parts, Body::new(kept.clone()))).await;",
                "// Asked where the graph waits for it, and at no other time.",
                "let who = async {",
                "let named = |name: &str| sent_once(&headers, name);",
                "let caller = identify.identify(&named).await?;",
                "",
                "// A route asks who is calling and then reads its body, which fails",
                "// once the time is up. Here the body is read by now, so it is asked",
                "// again: a caller found out too late has nothing done for them.",
                "if kept.late() {",
                "return Err(Late(caller).into());",
                "}",
                "",
                "Ok::<_, GraphFailure>(caller)",
                "};",
              ]
            : ["let body = body_of(request).await;"]),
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
          "/// query asks. A caller it took until after the request's time to name is",
          "/// answered 408, and nothing is done for them (`Lent::late`).",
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

/**
 * A request's body, kept past the reading of it. The graph reads a body before
 * it asks who is calling, and a resource's route the other way round: there a
 * caller who took until after the request's time to identify has their body
 * read too late, which fails, and nothing is made. Here the body is read by
 * then. So it is asked once more, after the caller is known, and says what it
 * would have said to a read: that the time is up.
 *
 * Not the time itself, which these routes are not told: what puts a clock on
 * a request says so through its body alone (`out_of_time`), and the two need
 * no type in common.
 */
const lent: readonly string[] = [
  "/// A request's body, lent to what reads it and still here afterwards, for one",
  "/// question: whether the time the request was given is up (`late`).",
  "#[derive(Clone)]",
  "struct Lent(Arc<Mutex<Body>>);",
  "",
  "impl Lent {",
  "fn of(body: Body) -> Self {",
  "Self(Arc::new(Mutex::new(body)))",
  "}",
  "",
  "/// The body, whoever held it last: nothing is left half done in one.",
  "fn body(&self) -> std::sync::MutexGuard<'_, Body> {",
  "self.0.lock().unwrap_or_else(PoisonError::into_inner)",
  "}",
  "",
  "/// Whether the time this request was given is up, as whatever serves these",
  "/// routes says it: by failing a read of the body with an error whose cause",
  "/// is a `std::io::Error` of kind `TimedOut` (`out_of_time`), which it does",
  "/// for a body that was read to its end in time as for any other.",
  "///",
  "/// Asked once and not waited for. A body with nothing to say of the time has",
  "/// nothing to say now, or no more bytes, and either is a no.",
  "fn late(&self) -> bool {",
  "let mut context = Context::from_waker(Waker::noop());",
  "",
  "matches!(",
  "Pin::new(&mut *self.body()).poll_frame(&mut context),",
  "Poll::Ready(Some(Err(error))) if out_of_time(&error)",
  ")",
  "}",
  "}",
  "",
  "impl http_body::Body for Lent {",
  "type Data = Bytes;",
  "type Error = axum::Error;",
  "",
  "fn poll_frame(",
  "self: Pin<&mut Self>,",
  "context: &mut Context<'_>,",
  ") -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {",
  "Pin::new(&mut *self.body()).poll_frame(context)",
  "}",
  "",
  "fn is_end_stream(&self) -> bool {",
  "self.body().is_end_stream()",
  "}",
  "",
  "fn size_hint(&self) -> SizeHint {",
  "self.body().size_hint()",
  "}",
  "}",
  "",
];

/**
 * How each resource that can be is made and counted over GraphQL. One whose
 * input leaves anything out is not among them: a test sends the record its
 * example is, as its route takes it, and GraphQL would refuse the field it
 * has no word for. What it was left out for has been said (`omissions`).
 */
const askedOf = (
  { query, mutation, omissions }: GraphSchema,
  served: readonly AxumGraphServed[],
): readonly AxumGraphAsked[] =>
  served.flatMap(({ resource }) => {
    const makes = mutation.find(
      (field) => field.resource === resource.name && field.operation === "create",
    );
    const input = makes?.arguments.find(({ name }) => name === "input");
    const lists = query.find(
      (field) => field.resource === resource.name && field.operation === "list",
    );
    const whole = !omissions.some(
      (one) => one.resource === resource.name && (one.kind === "field" || one.kind === "input"),
    );

    return makes === undefined || input?.type.kind !== "named" || lists === undefined || !whole
      ? []
      : [
          {
            slug: resource.slug,
            create: `mutation ($input: ${input.type.name}!) { made: ${makes.name}(input: $input) { ${resource.key.name} } }`,
            list: `{ found: ${lists.name} { total } }`,
          },
        ];
  });

/** What this graph has to do beside answering, from what its schema offers. */
const handlingOf = (
  { mutation, versions, subgraph }: GraphSchema,
  served: readonly AxumGraphServed[],
  audited: Audited | undefined,
): GraphHandling => {
  const asked = mutation.map(({ operation }) => WRITTEN[operation]);

  return {
    identifies: served.some(({ access }) => guards(access)),
    keeps: keepsReads(audited) || mutation.length > 0,
    keepsReads: keepsReads(audited),
    writes: mutation.length > 0,
    addressed: asked.some(({ addressed }) => addressed),
    takesInput: asked.some(({ takesInput }) => takesInput),
    deletes: mutation.some(({ operation }) => operation === "remove"),
    versioned: versions.map(({ type }) => type),
    subgraph: subgraph !== undefined,
    joins: (subgraph?.entities ?? []).length > 0,
  };
};

export const emitAxumGraph = ({
  served,
  audited,
  audit,
  logs = DEFAULT_AXUM_LOGS,
  subgraph = false,
}: AxumGraphInput): AxumGraphOutput => {
  // No resource at all is the schema's to refuse, in the words a TypeScript
  // project hears (`graphql/nothing-to-ask`).
  const refusals = served.flatMap(refusalsOf);

  if (refusals.length > 0) return { folder: GRAPH_FOLDER, files: [], diagnostics: refusals };

  const schema = graphSchemaOf(
    served.map(({ resource }) => resource),
    { subgraph },
  );

  if (schema.kind === "failed") {
    return { folder: GRAPH_FOLDER, files: [], diagnostics: schema.diagnostics };
  }

  const handling = handlingOf(schema.value, served, audited);
  // A Rust type is its name: a caller one module declares is no caller to the
  // handlers that take another's, and the same goes for an entry.
  const declaring = [
    ...new Set([
      ...served.flatMap(({ access }) => (guards(access) ? [access.from] : [])),
      ...(handling.keeps && audit !== undefined ? [audit.from] : []),
    ]),
  ];
  const astray = [
    // What a project keeps on record and GraphQL does not would be the way to
    // do it without leaving a trace. A write is on record in every project.
    ...(handling.keeps && audit === undefined
      ? [
          refusal(
            `${handling.keepsReads ? 'This project keeps its reads ("audit": "reads-and-writes")' : "A mutation goes on record, as the write of a route does"}, and nothing says where an entry is declared. Resources generated on their own each declare one, and one graph has one record to put what it is asked on: hand over "audit", the module they all take it from.`,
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

  if (astray.length > 0) return { folder: GRAPH_FOLDER, files: [], diagnostics: astray };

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
    mount: {
      identifies: handling.identifies,
      records: handling.keeps,
      asked: askedOf(schema.value, served),
    },
  };
};
