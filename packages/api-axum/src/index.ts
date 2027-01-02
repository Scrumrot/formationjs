import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import { TABLE_FILE, emitTable } from "@formationjs/db-postgres";
import type { Audited, RecordScopes, Resource } from "@formationjs/resource";
import {
  exampleOf,
  managedWith,
  readsRecords,
  refusedOf,
  suppliedFields,
  supports,
} from "@formationjs/resource";
import { FOLLOW, csvSpelled, describeResource, serverNames } from "@formationjs/server-kit";

import type { AccessSource } from "./emit-access.js";
import { grantsOf, guards } from "./emit-access.js";
import type { AxumMounted } from "./emit-app.js";
import type { AuditSource } from "./emit-audit.js";
import { writes } from "./emit-audit.js";
import { emitExample } from "./emit-example.js";
import { followed, isFollowedTypeName } from "./emit-follow.js";
import { emitHandlers } from "./emit-handlers.js";
import { MAX_JSON_DEPTH, emitOpenApi, jsonDepth } from "./emit-openapi.js";
import {
  MAX_TYPE_DEPTH,
  emitModel,
  halfPairs,
  modelDiagnostics,
  planModel,
  readsBody,
  typeDepth,
} from "./emit-model.js";
import { POSTGRES_MODULE, emitPostgres } from "./emit-postgres.js";
import { emitRepository } from "./emit-repository.js";
import { mountedLinks } from "./references.js";
import { emitRoutes } from "./emit-routes.js";
import type { AxumLogs } from "./logs.js";
import { DEFAULT_AXUM_LOGS } from "./logs.js";
import { foreignNames, isTakenTypeName, namesFor } from "./names.js";
import { IDENTIFIER_LINTS, moduleDeclaration } from "./rust.js";

export type { AxumAppOptions, AxumMounted } from "./emit-app.js";
export type { AxumLogs } from "./logs.js";
export { AXUM_LOGS, DEFAULT_AXUM_LOGS, isAxumLogs } from "./logs.js";
export type { AuditSource } from "./emit-audit.js";
export type {
  AxumGraphAsked,
  AxumGraphInput,
  AxumGraphMount,
  AxumGraphOutput,
  AxumGraphServed,
} from "./emit-graph.js";
export { GRAPH_CRATES, emitAxumGraph } from "./emit-graph.js";
export { composeAxumApp, composeResourcesModule } from "./emit-app.js";
export { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "./helpers.js";
export { FOLLOWED_TYPE_NAMES } from "./emit-follow.js";
export { TAKEN_TYPE_NAMES } from "./names.js";
export { isRustWord, rustString } from "./rust.js";

/**
 * A resource as a Rust module for axum:
 *
 *     orders/
 *       mod.rs          the module's parts
 *       model.rs        the types, and the reader that validates a body into them
 *       repository.rs   the storage trait, and an in-memory implementation
 *       handlers.rs     what each operation answers, with no axum in it, and
 *                       what puts an attempt to change a record on record
 *       routes.rs       the axum binding
 *       example.rs      an example record as two request bodies, for tests
 *       openapi.rs      asked for: the routes as part of an OpenAPI document
 *       table.sql       with a database: the Postgres table
 *       postgres.rs     with a database: the repository trait, implemented on it
 *
 * It is the same resource the TypeScript adapters generate, over the same
 * contract: the same statuses, the same bodies, the same issues at the same
 * paths in the same words. What differs is that there is no validator library
 * to lean on, so the model module states the schema's rules itself.
 *
 * That is also why it takes a schema *document* and not an authored
 * validator. A JSON Schema or an OpenAPI document says everything it means,
 * and what it says is in the IR. A Zod schema can hold a rule as code (a
 * refinement, a transform, a default worked out when it runs), which the IR
 * does not carry and Rust could not run. Generating from one would produce a
 * service that quietly accepts what the schema's author meant it to refuse.
 */

export type AxumInput = Readonly<{
  resource: Resource;
  /** Whether the schema was a validator someone wrote, or a document a validator is generated from. */
  schemaOrigin: "authored" | "generated";
  /** Also write the table, and the repository trait implemented on it. */
  database?: "postgres";
  /**
   * The module goes into a library crate, as every module of a formation
   * project does. Its example is then compiled always, and not for tests
   * alone: a library's public functions are its interface and are not reported
   * as unused, and a project's own tests, which are a crate of their own, can
   * only reach what is compiled for everyone.
   */
  library?: boolean;
  /**
   * Where the types an attempt is put on record with are declared, for a
   * resource with something over it that declares them: a project's app
   * module. Left out, the resource's handlers declare them, so that its folder
   * compiles as it is. See `emit-audit.ts`.
   */
  audit?: AuditSource;
  /**
   * Who may do what to the resource, in a project that identifies its
   * callers, and where the types that is said in are declared: the same app
   * module. A resource generated on its own has no rules. See `emit-access.ts`.
   */
  access?: AccessSource;
  /**
   * Which of its records a caller is given, where the project's config says
   * (`records`). Read only to be refused, for now: see the refusals below.
   */
  records?: RecordScopes;
  /** Also write the module that describes the routes as part of an OpenAPI document. */
  openapi?: boolean;
  /**
   * How a route says why it answered 500. Left out, a line on standard
   * error, which asks nothing of the crate the module goes into. An event of
   * the `tracing` crate is for a crate that lists it and sets up a
   * subscriber, and so is only ever asked for: see `logs.ts`.
   */
  logs?: AxumLogs;
  /**
   * What is put on record, when the project says: `writes`, or
   * `reads-and-writes`. Left out, the writes, and every module is the one
   * written before there was a choice, to the character. It is not called
   * `audit`, which above is where the types are declared and was taken first.
   */
  audited?: Audited;
}>;

export type AxumOutput = Readonly<{
  /** The module's folder: the resource's plural as a Rust module name. */
  folder: string;
  /** Paths relative to that folder; not yet formatted. */
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
  /** What an app needs in order to mount the resource. Absent when nothing was written. */
  mount?: AxumMounted;
  /**
   * The names the description files its schemas under, when one was written.
   * They are the names a TypeScript resource's description uses, so that one
   * schema is described under one name whichever language serves it, and they
   * are listed for a project, whose one document holds every resource's.
   */
  components?: readonly string[];
}>;

const unsupported = (message: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message,
});

/** As many names as the note below gives before it counts the rest. */
const MOST_NAMES = 3;

/**
 * What is said, once for a resource, where a name written for it is the
 * schema's own word in letters that are not ASCII.
 *
 * rustc has lints for such identifiers (`IDENTIFIER_LINTS`), a project that
 * denies warnings does not build where one fires, and a variant named for an
 * option is the schema's word and not the project's code, so the lint has
 * nothing to tell anybody. The answer would be an `allow` beside the name,
 * under a comment, as `moduleDeclaration` writes one. rustc does not take
 * that: it honours an `allow` for these three at the root of the crate and
 * nowhere else, and reports one written on the enum or in its module as an
 * attribute that does nothing, which is itself a warning. The root of the
 * crate is `src/lib.rs` or `src/main.rs`, and those are the project's own:
 * formation writes them once in a new project and never again, and for a
 * lone module it writes neither. So the line is given here for whoever owns
 * the file to put there.
 *
 * Said of every such name and not only where a lint fires. Which letters a
 * lint speaks for is two of Unicode's tables (the status of every character
 * in an identifier, and the confusable characters), which this does not
 * hold; most alphabets raise none of them. So it is a note and not a
 * warning, and it says "where".
 */
const lintNote = (resource: Resource): readonly Diagnostic[] => {
  const foreign = foreignNames(resource);
  const allow = `#![allow(${IDENTIFIER_LINTS.join(", ")})]`;

  return foreign.length === 0
    ? []
    : [
        {
          severity: "info",
          code: "emit/identifier-lints",
          message: `The Rust written for "${resource.name}" names ${foreign.length === 1 ? "one thing" : `${foreign.length} things`} in the schema's own letters, which are not ASCII: ${[
            ...foreign.slice(0, MOST_NAMES),
            ...(foreign.length > MOST_NAMES ? [`and ${foreign.length - MOST_NAMES} more`] : []),
          ].join(
            ", ",
          )}. rustc has lints for such names (${IDENTIFIER_LINTS.join(", ")}) that speak for some alphabets and not for others, and it honours an allow for them only at the root of the crate, which is a file of yours that formation does not write. Where one of them fires and the project denies warnings, put this at the top of src/lib.rs (and of src/main.rs, where that declares modules of its own), under a comment saying that the names formation writes from a schema are the schema's words: ${allow}`,
        },
      ];
};

const moduleSource = (
  // The module these are declared in: a resource's own, named for its plural.
  module: string,
  hasExample: boolean,
  hasPostgres: boolean,
  library: boolean,
  described: boolean,
): string =>
  [
    ...(!hasExample
      ? []
      : library
        ? moduleDeclaration("example", module)
        : [
            "// The example is for tests, so it is compiled for them alone. Take the",
            "// attribute off to use it elsewhere: to seed a database, say.",
            "#[cfg(test)]",
            ...moduleDeclaration("example", module),
          ]),
    ...["handlers", "model"].flatMap((child) => moduleDeclaration(child, module)),
    ...(described ? moduleDeclaration("openapi", module) : []),
    ...(hasPostgres ? moduleDeclaration(POSTGRES_MODULE, module) : []),
    ...["repository", "routes"].flatMap((child) => moduleDeclaration(child, module)),
    "",
  ].join("\n");

export const emitAxumResource = ({
  resource,
  schemaOrigin,
  database,
  library = false,
  audit,
  access,
  records,
  openapi = false,
  logs = DEFAULT_AXUM_LOGS,
  audited,
}: AxumInput): AxumOutput => {
  const names = namesFor(resource);
  const plan = planModel(resource, names);
  const example = readsBody(resource) ? exampleOf(resource) : undefined;
  const nesting = typeDepth(resource);
  const halves = halfPairs(resource);
  const stamped = managedWith(resource, "created-by");
  const refusals = [
    ...(schemaOrigin === "authored"
      ? [
          unsupported(
            "The axum target generates a Rust service from a schema document (JSON Schema or OpenAPI), not from an authored Zod schema. A Zod schema can hold rules as code (a refinement, a transform), which a generated Rust validator cannot restate, so the service would accept what the schema refuses. Export the schema as JSON Schema (z.toJSONSchema) and generate from that file.",
          ),
        ]
      : []),
    // Refused and not renamed: the record's name is what a project calls its
    // own resource by, in the routes' names and in the TypeScript output too.
    // The record alone is asked about, because the other types a resource
    // declares are its name with a word of the generator's beside it
    // (`OrderInput`), and no name a module uses is made that way.
    ...(isTakenTypeName(resource.name)
      ? [
          unsupported(
            `A Rust module cannot declare a type named "${resource.name}" beside the types it uses of that name. Choose another with --name (or "name" in a project's config).`,
          ),
        ]
      : []),
    // Refused, and not written with the half replaced: what holds it here is
    // data, which a client sends or is sent and a database keeps, and a Rust
    // service can neither read nor hold it (its JSON reader refuses the half
    // in a body). With U+FFFD in its place the service would match an option
    // the schema does not have, and read two properties that differ only in
    // their halves out of one key, where the TypeScript output of the same
    // schema writes each half as it is. Only what is said and never matched
    // keeps the replacement: a description (`docLines`, `wellFormed`).
    ...(halves.length === 0
      ? []
      : [
          unsupported(
            `"${resource.name}" holds half of a surrogate pair in ${halves.join(", ")}. JSON may hold one and Rust text cannot, so a Rust service could neither read it in a request nor keep it: it cannot serve this schema as written. Take the half out of the schema, or write the whole character.`,
          ),
        ]),
    // Refused by name, because there is no module to write: the types would
    // be the schema's, and the compiler stops following them (see
    // `MAX_TYPE_DEPTH`). It is also what keeps the example readable. A body
    // nests no deeper than its types and one more for the body itself, and
    // the reader that reads the example and every request stops at 128.
    ...(nesting > MAX_TYPE_DEPTH
      ? [
          unsupported(
            `The fields of "${resource.name}" nest too deep for a Rust service: ${nesting} levels as the compiler counts them (one for a document, three for a list, one for a field that may be left out and one for a field that may be null), and it stops near 128. The axum target generates up to ${MAX_TYPE_DEPTH}, and fewer where it also describes the routes (--openapi), whose description nests deeper than the types do. Flatten the schema.`,
          ),
        ]
      : []),
    ...(supports(resource, "create") && suppliedFields(resource).length > 0
      ? [
          unsupported(
            `The axum target cannot yet generate a resource with a field only the app can fill (${suppliedFields(
              resource,
            )
              .map((entry) => `"${entry.name}"`)
              .join(", ")}): a required field the server owns, with no default in the schema.`,
          ),
        ]
      : []),
    // Refused and not written without them. A Rust service generated from a
    // config that says "only its members" and serving every record to every
    // caller is the one outcome these rules exist to prevent, and a stamp
    // nothing fills is a column no insert satisfies.
    ...(records === undefined && stamped.length === 0
      ? []
      : [
          unsupported(
            `The axum target cannot yet generate a resource whose records are not every caller's alike: "${resource.name}" ${[
              ...(records === undefined ? [] : ['states "records" in the project\'s config']),
              ...(stamped.length === 0
                ? []
                : [
                    `has ${stamped.length === 1 ? "a field" : "fields"} the server fills with who is calling (${stamped
                      .map((entry) => `"${entry.name}"`)
                      .join(", ")}, "x-formation-caller")`,
                  ]),
            ].join(
              " and ",
            )}. Which records a caller is given is generated for a TypeScript API (hono, express, fastify) and not yet for a Rust one: take it out, or generate this project with a TypeScript API.`,
          ),
        ]),
    // Refused and not written without them, for the reason above. A schema
    // that says "approved" follows "submitted" and a service that stores any
    // word a body names is one that looks held and is not. Whatever the
    // operations: the keyword also says where a record starts, which is a
    // create's to hold to.
    ...(resource.moves === undefined
      ? []
      : [
          unsupported(
            `The axum target cannot yet generate a resource whose state has moves: "${resource.moves.field}" of "${resource.name}" says which of its words may follow which ("x-formation-moves"), and a Rust service would store any word over any other. The moves are held by a TypeScript API (hono, express, fastify) and not yet by a Rust one: take the keyword out, or generate this project with a TypeScript API.`,
          ),
        ]),
    // The table refuses the second of two such rows whatever the service does,
    // and a service that does not know why answers it as its own fault. So it
    // is refused, and not written with the rule half kept.
    ...(resource.uniques === undefined
      ? []
      : [
          unsupported(
            `The axum target cannot yet generate a resource with a unique constraint: ${resource.uniques
              .map((unique) => `"${unique.field}"`)
              .join(
                ", ",
              )} of "${resource.name}" ${resource.uniques.length === 1 ? "is" : "are"} said to hold a value no other record has ("x-formation-unique"), and a Rust service would answer a value that is taken as a fault of its own (500). It is answered by a TypeScript API (hono, express, fastify) and not yet by a Rust one: take the keyword out, or generate this project with a TypeScript API.`,
          ),
        ]),
    // A followed list on this target keeps to its turns: a record is sent at the
    // next one, and a write in the same process makes nobody look sooner. So the
    // one thing a config can ask of a wake that is not that is refused, in so
    // many words, and not generated as a list that is never woken: whoever wrote
    // it was told what a wake shows and asked for it.
    ...(followed(resource) && resource.wake === "shows-writes"
      ? [
          unsupported(
            `The axum target cannot yet wake a followed list: "${resource.name}" states "wake": "shows-writes" in the project's config, and the Rust server has no wake yet. A list followed there keeps to its turns, and a new record is sent within about ${FOLLOW.turn / 1000} seconds. Take "wake" out or set it to "never", or generate this project with a TypeScript API (hono, express, fastify).`,
          ),
        ]
      : []),
    // Refused of a followed resource alone, as the names every followed list uses
    // are (`FOLLOWED_NAMES`): the modules written for one declare these besides.
    ...(followed(resource) && isFollowedTypeName(resource.name)
      ? [
          {
            severity: "error" as const,
            code: "resource/follow-unusable" as const,
            message: `"follow" cannot be set for a resource called "${resource.name}" in a Rust project: the modules generated for a followed list already use that name for something else. Choose another "name" in the project's config, or leave "follow" out.`,
          },
        ]
      : []),
    ...modelDiagnostics(plan),
  ];
  // The table is the one the TypeScript output has, statement for statement:
  // a table is SQL, and SQL is not written in either language.
  const table = database === undefined ? undefined : emitTable(resource);
  const diagnostics = [
    ...refusals,
    ...(example?.diagnostics ?? []),
    ...(table?.diagnostics ?? []),
    ...lintNote(resource),
  ];

  // Nothing is emitted beside an error: the files would be the wrong ones.
  if (refusals.length > 0) return { folder: names.module, files: [], diagnostics };

  // Under the names a TypeScript resource's description uses, and with the
  // rules its handlers go by: a route that asks who is calling says so, and
  // one of a resource open throughout says nothing, as that resource's code
  // does. A revise here waits its turn and is never refused for having lost
  // a race, so that answer is not described: see `Described`.
  const described = serverNames(resource);
  const part = !openapi
    ? undefined
    : describeResource(
        resource,
        described,
        guards(access)
          ? { access: grantsOf(resource, access), challenge: access.challenge }
          : undefined,
        { reviseConflicts: false, files: true },
      );
  const depth = part === undefined ? 0 : jsonDepth([part.collection, part.one, part.schemas]) - 1;

  // Refused by name and not written: the module would compile, and the
  // service would describe this resource as nothing at all.
  if (depth > MAX_JSON_DEPTH) {
    return {
      folder: names.module,
      files: [],
      diagnostics: [
        ...diagnostics,
        unsupported(
          `The description of "${resource.name}" nests ${depth} levels deep, and the JSON reader a Rust service has stops at 128. Generate it without --openapi (in a project, without "openapi" under "server"), or flatten the schema.`,
        ),
      ],
    };
  }

  return {
    folder: names.module,
    files: [
      {
        path: "mod.rs",
        content: moduleSource(
          names.module,
          example?.kind === "made",
          table !== undefined,
          library,
          part !== undefined,
        ),
      },
      { path: "model.rs", content: emitModel(resource, names, plan) },
      { path: "repository.rs", content: emitRepository(resource, names, plan) },
      { path: "handlers.rs", content: emitHandlers(resource, names, plan, audit, access, audited) },
      {
        path: "routes.rs",
        content: emitRoutes(resource, names, access, logs, audited, audit?.from),
      },
      ...(example?.kind === "made"
        ? [
            {
              path: "example.rs",
              content: emitExample(names, example.bodies, refusedOf(resource, example.bodies)),
            },
          ]
        : []),
      ...(part === undefined ? [] : [{ path: "openapi.rs", content: emitOpenApi(names, part) }]),
      ...(table === undefined
        ? []
        : [
            { path: TABLE_FILE, content: table.content },
            { path: `${POSTGRES_MODULE}.rs`, content: emitPostgres(resource, names, plan) },
          ]),
    ],
    mount: {
      module: names.module,
      slug: resource.slug,
      routes: names.routes,
      memoryRepository: names.memoryRepository,
      writes: writes(resource),
      reads: readsRecords(resource),
      textAsJson: csvSpelled(resource),
      ...(followed(resource) ? { followed: true as const } : {}),
      ...(access === undefined ? {} : { access: grantsOf(resource, access) }),
      ...(table === undefined ? {} : { postgresRepository: names.postgresRepository }),
      ...(part === undefined ? {} : { openapi: names.openApi }),
      ...(example?.kind === "made"
        ? {
            example: {
              make: names.example,
              key: resource.key.name,
              operations: resource.operations,
              ...(example.needs.length === 0
                ? {}
                : {
                    needs: example.needs.map((need) => ({ field: need.field, of: need.to.slug })),
                  }),
            },
          }
        : {}),
      ...mountedLinks(resource, names, plan),
    },
    // All of them whatever the operations, as a TypeScript resource lists
    // them: which of them a description holds changes with the operations,
    // and a clash should not wait for the day one is added. And whatever
    // else this description does hold, which is the record without its key.
    ...(part === undefined
      ? {}
      : {
          components: [
            ...new Set([
              described.recordType,
              described.inputType,
              described.patchType,
              described.pageType,
              described.issueType,
              ...Object.keys(part.schemas),
            ]),
          ],
        }),
    diagnostics,
  };
};
