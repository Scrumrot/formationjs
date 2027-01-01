import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Audited, Operation, RecordScopes, Resource } from "@formationjs/resource";
import {
  closedWhereUnstated,
  exampleOf,
  isGuarded,
  managedWith,
  refusedOf,
  suppliedFields,
  supports,
} from "@formationjs/resource";
import type { Guard, Kept } from "@formationjs/server-kit";
import { keptOf, namesCaller } from "@formationjs/server-kit";

import { unboundNames } from "./emit-postgres.js";
import { emitResourceFiles } from "./emit-resource.js";
import { emitKit } from "./kit/index.js";
import { isTakenTypeName, namesFor, planModel } from "./model.js";
import { isPackage, packageRefusal } from "./packages.js";

export type { SpringAppInput, SpringAppOutput } from "./app.js";
export { APPLICATION, emitSpringApp } from "./app.js";
export type { JavaRelease, SpringBuildInput, SpringBuildOutput } from "./build.js";
export {
  DEFAULT_JAVA_RELEASE,
  JACOCO_VERSION,
  JAVA_RELEASES,
  SPRING_BOOT_VERSION,
  emitSpringBuild,
  isJavaRelease,
} from "./build.js";
export type { SpringGraphInput, SpringGraphOutput, SpringGraphServed } from "./graph.js";
export { emitSpringGraph } from "./graph.js";
export { READY_PATH } from "./kit/health.js";
export { KIT_CLASSES, KIT_FOLDER } from "./kit/index.js";
export type { SpringMigrationsInput, SpringMigrationsOutput } from "./migrations.js";
export {
  CHANGELOG_AUTHOR,
  CHANGELOG_FOLDER,
  MIGRATIONS_FOLDER,
  emitSpringMigrations,
  inLiquibase,
} from "./migrations.js";
export type { SpringOpenApiInput, SpringOpenApiOutput } from "./openapi.js";
export { emitSpringOpenApi } from "./openapi.js";
export { folderClashes } from "./model.js";
export type { PackageRead } from "./packages.js";
export { folderOf, packageIn, packageProblem, testFolderOf } from "./packages.js";
export type { Translated } from "./pattern.js";
export { translatePattern } from "./pattern.js";

/**
 * A resource as Java classes for Spring Boot, and the service around them:
 *
 *     build.gradle, settings.gradle       `emitSpringBuild`, once for a project
 *     src/main/java/<base>/Application    `emitSpringApp`, the class the service is started with
 *     src/main/java/<base>/kit/           `emitSpringKit`, once for a project
 *     src/main/java/<base>/orders/        `emitSpringResource`, for each resource
 *       Order, OrderInput, OrderLine      the types
 *       OrderResource                     the rules of a body, and what a list goes by
 *       OrderRepository                   what storage has to be
 *       OrderMemoryRepository             storage in memory
 *       OrderPostgresRepository           storage in Postgres, where it is asked for
 *       OrderRoutes                       the controller
 *     src/main/resources/db/changelog/    `emitSpringMigrations`, for all of them at once
 *     src/main/resources/openapi.json     `emitSpringOpenApi`, the same, with the route that serves it
 *     src/main/resources/schema.graphqls  `emitSpringGraph`, the schema of the GraphQL beside the
 *                                         routes, with what answers it (in the kit)
 *     src/test/...                        a test of each, beside them
 *
 * It answers as the TypeScript adapters' routes do, over the same contract:
 * the same statuses, the same bodies, the same issues at the same paths in
 * the same words. Like the Rust target it takes a schema document and not an
 * authored validator, for the reason `@formationjs/api-axum` gives.
 *
 * What the TypeScript targets have and this one does not yet is asked for by
 * the same options here, and refused by name. A service that left out its
 * access rules without a word is the failure this is arranged against.
 */
export type SpringInput = Readonly<{
  resource: Resource;
  /** Whether the schema was a validator someone wrote, or a document a validator is generated from. */
  schemaOrigin: "authored" | "generated";
  /** The package the project's classes are under: `com.example.shop`. */
  basePackage: string;
  /**
   * Adds storage in Postgres, beside the in-memory repository. The build and
   * the kit take the same option, and each needs the others to have it.
   */
  database?: "postgres";
  /** Read only to be refused, for now. */
  csv?: boolean;
  /**
   * What is put on record: each attempt to change a record, which is what is
   * put there where nothing is said, or what only reads as well.
   */
  audit?: Audited;
  /**
   * Who may do what, and how a caller is told to say who they are. An
   * operation it has no grant for is closed to everybody. Left out, the
   * resource is anyone's and nobody is asked who they are.
   */
  access?: Pick<Guard, "access" | "challenge">;
  /**
   * Which of its records a caller is given, as `resolveRecords` read it from
   * the config. It narrows what `access` opens, and so needs it.
   */
  records?: RecordScopes;
}>;

export type SpringOutput = Readonly<{
  /** Paths from the project's root, laid out as they are to be written. */
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

const unsupported = (message: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message,
});

/** The kit: the package every resource's classes are written against, and its tests. */
export const emitSpringKit = ({
  basePackage,
  database,
}: Pick<SpringInput, "basePackage" | "database">): SpringOutput => {
  const diagnostics = packageRefusal(basePackage);

  return { files: diagnostics.length > 0 ? [] : emitKit(basePackage, database), diagnostics };
};

/** Half of a surrogate pair with no other half. */
const HALF = /\p{Cs}/u;

const holdsHalf = (value: unknown): boolean =>
  typeof value === "string"
    ? HALF.test(value)
    : Array.isArray(value)
      ? value.some(holdsHalf)
      : typeof value === "object" && value !== null
        ? Object.entries(value).some(([key, held]) => HALF.test(key) || holdsHalf(held))
        : false;

const listed = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/** Something asked for that is not written yet, and what to ask for in its place. */
type NotYet = Readonly<{ what: string; instead: string }>;

/** What is asked for that this target does not write yet, each by its name. */
const notYet = (input: SpringInput): readonly NotYet[] => {
  const { resource } = input;
  const supplied = suppliedFields(resource).map((entry) => entry.name);

  return [
    ...(input.database === undefined
      ? []
      : unboundNames(resource).map((name) => ({
          what: `a filter in Postgres by a field whose name holds a brace or a colon, or is the one a caller is bound as ("${name}")`,
          instead: "Give the field another name.",
        }))),
    ...(input.csv === true
      ? [
          {
            what: "lists and files of records as CSV",
            instead: 'Read the list as JSON, a page at a time by its "next".',
          },
        ]
      : []),
    ...(resource.followed === true
      ? [
          {
            what: 'a list that can be followed ("follow")',
            instead:
              'Leave "follow" out, and read the list on from its last "next" for new records.',
          },
        ]
      : []),
    ...(resource.moves === undefined
      ? []
      : [
          {
            what: `a state with moves ("${resource.moves.field}", "x-formation-moves")`,
            instead:
              'Take "x-formation-moves" off the field: whoever may update a record then sets it to any of its words.',
          },
        ]),
    ...(supplied.length === 0 || !supports(resource, "create")
      ? []
      : [
          {
            what: `a field only the app can fill (${listed(supplied)})`,
            instead:
              'Take "readOnly" off it for a client to send it, make it optional, or leave "create" out of "operations".',
          },
        ]),
  ];
};

/** The rules as they are generated: with a grant for every operation there is, or none at all. */
const guardOf = ({ resource, access }: SpringInput): SpringInput["access"] => {
  if (access === undefined) return undefined;

  const closed = closedWhereUnstated(access.access, resource.operations);

  return isGuarded(closed) ? { ...access, access: closed } : undefined;
};

/**
 * What needs the name of whoever is calling, in an operation that asks nobody
 * for theirs. The CLI refuses each where it reads the config, and here there
 * is no CLI yet. What was generated would answer such a request 403, whoever
 * sent it.
 */
const unasked = (
  { resource, records }: SpringInput,
  guard: SpringInput["access"],
  kept: Kept | undefined,
): readonly string[] => {
  const named = namesCaller(kept);
  const open = (["list", "read", "create", "update", "delete"] as const).filter(
    (operation: Operation) =>
      supports(resource, operation) &&
      named[operation] &&
      (guard === undefined || guard.access[operation]?.kind === "anyone"),
  );
  const stamped = managedWith(resource, "created-by").map((entry) => entry.name);

  return open.length === 0
    ? []
    : [
        `"${resource.name}" goes by who is calling (${[
          ...(records === undefined ? [] : ['"records"']),
          ...(stamped.length === 0 ? [] : [`${listed(stamped)}, "x-formation-caller"`]),
        ].join(
          " and ",
        )}), and nobody is asked who they are to ${open.join(", ")}. Say who may under "access": "signed-in", or a list of roles.`,
      ];
};

export const emitSpringResource = (input: SpringInput): SpringOutput => {
  const { resource, schemaOrigin, basePackage } = input;
  const names = namesFor(resource);
  const plan = planModel(resource, names);
  const made = exampleOf(resource);
  const guard = guardOf(input);
  const kept = keptOf(resource, input.records);
  const refusals = [
    ...packageRefusal(basePackage),
    ...(schemaOrigin === "authored"
      ? [
          unsupported(
            "The spring target generates a Java service from a schema document (JSON Schema or OpenAPI), not from an authored Zod schema. A Zod schema can hold rules as code (a refinement, a transform), which a generated Java validator cannot restate, so the service would accept what the schema refuses. Export the schema as JSON Schema (z.toJSONSchema) and generate from that file.",
          ),
        ]
      : []),
    ...(isTakenTypeName(resource.name) || !/^[A-Z][A-Za-z0-9]*$/.test(resource.name)
      ? [
          unsupported(
            `A Java package cannot declare a class named "${resource.name}" beside the ones it uses, or in letters that are not ASCII. Choose another with --name (or "name" in a project's config).`,
          ),
        ]
      : []),
    ...(isPackage(names.folder)
      ? []
      : [
          unsupported(
            `"${resource.name}" would be written into the folder "${names.folder}", which cannot be a Java package: it is a word Java keeps, a name Windows keeps for a device, or begins with a digit. Give it another plural with --plural (or "plural" in a project's config).`,
          ),
        ]),
    // As in Rust: text with half a pair in it is no text to a database, and a
    // client's JSON library may not be able to send it.
    ...(holdsHalf([resource.fields, resource.examples])
      ? [
          unsupported(
            `"${resource.name}" holds half of a surrogate pair in its schema, which a Java service cannot write as text. Take the half out of the schema, or write the whole character.`,
          ),
        ]
      : []),
    ...unasked(input, guard, kept).map(unsupported),
    ...[...notYet(input), ...plan.unsupported.map((what) => ({ what, instead: undefined }))].map(
      ({ what, instead }) =>
        unsupported(
          `The spring target cannot yet generate this for "${resource.name}": ${what}.${instead === undefined ? "" : ` ${instead}`}`,
        ),
    ),
  ];

  // Nothing is written beside an error: the files would be the wrong ones.
  return refusals.length > 0
    ? { files: [], diagnostics: refusals }
    : {
        files: emitResourceFiles(
          {
            resource,
            names,
            plan,
            basePackage,
            database: input.database,
            guard,
            kept,
            readsToo: input.audit === "reads-and-writes",
          },
          made.kind === "made"
            ? { bodies: made.bodies, refused: refusedOf(resource, made.bodies) }
            : undefined,
        ),
        diagnostics: made.diagnostics,
      };
};
