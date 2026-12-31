import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import {
  defaultedFields,
  exampleOf,
  managedWith,
  refusedOf,
  suppliedFields,
  supports,
} from "@formationjs/resource";

import { unboundNames } from "./emit-postgres.js";
import { emitResourceFiles } from "./emit-resource.js";
import { isKeyword } from "./java.js";
import { emitKit } from "./kit/index.js";
import { isTakenTypeName, namesFor, planModel } from "./model.js";

export type { JavaRelease, SpringBuildInput, SpringBuildOutput } from "./build.js";
export {
  DEFAULT_JAVA_RELEASE,
  JACOCO_VERSION,
  JAVA_RELEASES,
  SPRING_BOOT_VERSION,
  emitSpringBuild,
  isJavaRelease,
} from "./build.js";
export { KIT_CLASSES, KIT_FOLDER } from "./kit/index.js";
export type { SpringMigrationsInput, SpringMigrationsOutput } from "./migrations.js";
export { CHANGELOG_AUTHOR, MIGRATIONS_FOLDER, emitSpringMigrations } from "./migrations.js";
export type { Translated } from "./pattern.js";
export { translatePattern } from "./pattern.js";

/**
 * A resource as Java classes for Spring Boot, in three parts:
 *
 *     build.gradle, settings.gradle       `emitSpringBuild`, once for a project
 *     src/main/java/<base>/kit/           `emitSpringKit`, once for a project
 *     src/main/java/<base>/orders/        `emitSpringResource`, for each resource
 *       Order, OrderInput, OrderLine      the types
 *       OrderResource                     the rules of a body, and what a list goes by
 *       OrderRepository                   what storage has to be
 *       OrderMemoryRepository             storage in memory
 *       OrderPostgresRepository           storage in Postgres, where it is asked for
 *       OrderRoutes                       the controller
 *     src/main/resources/db/changelog/    `emitSpringMigrations`, for all of them at once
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
  /** Read only to be refused, for now, as each of the options after it is. */
  csv?: boolean;
  openapi?: boolean;
  /** Putting each attempt to change a record on record. */
  audit?: unknown;
  /** Who may do what. */
  access?: unknown;
  /** Which of its records a caller is given. */
  records?: unknown;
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

/** Whether text is a package's name: words with dots between, none of them one Java keeps. */
const isPackage = (name: string): boolean =>
  name.split(".").every((part) => /^[a-z][a-z0-9_]*$/.test(part) && !isKeyword(part));

const packageRefusal = (name: string): readonly Diagnostic[] =>
  isPackage(name)
    ? []
    : [
        unsupported(
          `"${name}" cannot be a Java package: it is small letters, digits and underscores, in parts with a dot between, none of them a word Java keeps.`,
        ),
      ];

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

/** What is asked for that this target does not write yet, each by its name. */
const notYet = (input: SpringInput): readonly string[] => {
  const { resource } = input;
  const supplied = suppliedFields(resource).map((entry) => entry.name);
  const stamped = managedWith(resource, "created-by").map((entry) => entry.name);
  const defaulted = defaultedFields(resource).map((entry) => entry.name);

  return [
    ...(input.database === undefined
      ? []
      : unboundNames(resource).map(
          (name) =>
            `a filter in Postgres by a field whose name holds a brace or a colon ("${name}")`,
        )),
    ...(input.csv === true ? ["lists and files of records as CSV"] : []),
    ...(input.openapi === true ? ["a description of the routes (--openapi)"] : []),
    ...(input.audit === undefined ? [] : ["an audit of who changed what"]),
    ...(input.access === undefined ? [] : ["access rules"]),
    ...(input.records === undefined
      ? []
      : ['rules for which records a caller is given ("records")']),
    ...(resource.followed === true ? ['a list that can be followed ("follow")'] : []),
    ...(resource.references.length === 0
      ? []
      : [
          `records that point at each other (${listed(resource.references.map((each) => each.field))}, "x-formation-references")`,
        ]),
    ...(resource.referencedBy.length === 0
      ? []
      : ["a record that others point at, which a delete has to ask about"]),
    ...(resource.moves === undefined
      ? []
      : [`a state with moves ("${resource.moves.field}", "x-formation-moves")`]),
    ...(stamped.length === 0
      ? []
      : [`a field filled with who is calling (${listed(stamped)}, "x-formation-caller")`]),
    ...(supplied.length === 0 || !supports(resource, "create")
      ? []
      : [`a field only the app can fill (${listed(supplied)})`]),
    ...(defaulted.length === 0
      ? []
      : [`a field of the server's own with a default (${listed(defaulted)})`]),
  ];
};

export const emitSpringResource = (input: SpringInput): SpringOutput => {
  const { resource, schemaOrigin, basePackage } = input;
  const names = namesFor(resource);
  const plan = planModel(resource, names);
  const made = exampleOf(resource);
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
    // As in Rust: text with half a pair in it is no text to a database, and a
    // client's JSON library may not be able to send it.
    ...(holdsHalf([resource.fields, resource.examples])
      ? [
          unsupported(
            `"${resource.name}" holds half of a surrogate pair in its schema, which a Java service cannot write as text. Take the half out of the schema, or write the whole character.`,
          ),
        ]
      : []),
    ...[...notYet(input), ...plan.unsupported].map((what) =>
      unsupported(`The spring target cannot yet generate this for "${resource.name}": ${what}.`),
    ),
  ];

  // Nothing is written beside an error: the files would be the wrong ones.
  return refusals.length > 0
    ? { files: [], diagnostics: refusals }
    : {
        files: emitResourceFiles(
          { resource, names, plan, basePackage, database: input.database },
          made.kind === "made"
            ? { bodies: made.bodies, refused: refusedOf(resource, made.bodies) }
            : undefined,
        ),
        diagnostics: made.diagnostics,
      };
};
