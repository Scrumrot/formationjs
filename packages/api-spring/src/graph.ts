import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Audited, RecordScopes, Resource } from "@formationjs/resource";
import { closedWhereUnstated, isGuarded } from "@formationjs/resource";
import type { Guard, GraphSchema } from "@formationjs/server-kit";
import {
  GRAPH_PATH,
  graphDiagnostic,
  graphSchemaOf,
  graphSchemaText,
} from "@formationjs/server-kit";

import { javaString } from "./java.js";
import { GRAPH_FILES } from "./kit/graph.js";
import { GRAPH_TEST_FILES } from "./kit/graph-tests.js";
import { KIT_FOLDER } from "./kit/index.js";
import { packageRefusal } from "./packages.js";

/**
 * GraphQL beside the routes: `POST /graphql`, answered through the handlers
 * the routes ask.
 *
 *     src/main/resources/schema.graphqls   the schema, in the text every target has
 *     src/main/java/<base>/kit/GraphServed  which of its fields ask a handler, and whose
 *     src/main/java/<base>/kit/Graph...     what answers, which is the same in every project
 *     src/test/java/<base>/kit/Graph...     its tests, over the kit's own records
 *
 * The build has to be told too (`graphql` of `emitSpringBuild`), since all of
 * it is written against a library no other project has.
 *
 * It answers queries. What it does not do yet is refused by name and written
 * for nobody: a schema with a `Mutation` in it would be a promise nothing here
 * keeps.
 */
export type SpringGraphInput = Readonly<{
  basePackage: string;
  /** The resources the schema is of, in the order it is to have them. */
  served: readonly SpringGraphServed[];
  /** What the project puts on record. Read only to be refused, for now. */
  audited?: Audited;
}>;

export type SpringGraphServed = Readonly<{
  /** With the operations GraphQL is to answer for it, which are its "list" and its "read". */
  resource: Resource;
  /** The rules its routes were generated with. Read only to be refused, for now. */
  access?: Pick<Guard, "access">;
  records?: RecordScopes;
}>;

export type SpringGraphOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

const SCHEMA_FILE = "schema.graphqls";

/** The path of `GRAPH_PATH` as a resource of that name would have it. */
const SLUG = GRAPH_PATH.slice(1);

const refusal = (message: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message,
});

const refusalsOf = ({ resource, access, records }: SpringGraphServed): readonly Diagnostic[] => {
  const others = resource.operations.filter(
    (operation) => operation !== "list" && operation !== "read",
  );

  return [
    ...(others.length === 0
      ? []
      : [
          refusal(
            `The GraphQL written for Spring answers queries and writes nothing yet: "${resource.name}" was given with ${others.map((each) => `"${each}"`).join(", ")} besides. Hand it over with "list" and "read" as its only operations. Its routes keep the others.`,
          ),
        ]),
    ...(access !== undefined && isGuarded(closedWhereUnstated(access.access, resource.operations))
      ? [
          refusal(
            `The GraphQL written for Spring does not ask who is calling yet, and "${resource.name}" has access rules. Leave it out of the graph.`,
          ),
        ]
      : []),
    ...(records === undefined
      ? []
      : [
          refusal(
            `The GraphQL written for Spring gives every caller the same records, and "${resource.name}" states "records": which of them a caller is given. Leave it out of the graph.`,
          ),
        ]),
    ...(resource.slug === SLUG
      ? [
          refusal(
            `"${resource.name}" has its routes at ${GRAPH_PATH}, which is where GraphQL is answered. Give it another path with "plural".`,
          ),
        ]
      : []),
  ];
};

/** A map of Java by its entries: `Map.of` takes ten, and a project may have more. */
const entries = (lines: readonly string[], indent: string): string =>
  lines.length === 0
    ? "Map.of()"
    : `Map.ofEntries(\n${lines.map((line) => `${indent}${line}`).join(",\n")})`;

const entry = (name: string, type: string): string =>
  `Map.entry(${javaString(name)}, ${javaString(type)})`;

/** A follow, on one line where it fits on one and with each of its parts on its own where not. */
const followed = (name: string, by: string, type: string, indent: string): string => {
  const line = `Map.entry(${javaString(name)}, new Follow(${javaString(by)}, ${javaString(type)}))`;

  return indent.length + line.length < 98
    ? line
    : `Map.entry(\n${indent}        ${javaString(name)},\n${indent}        new Follow(${javaString(by)}, ${javaString(type)}))`;
};

const rootsOf = (schema: GraphSchema, operation: "read" | "list"): readonly string[] =>
  schema.query
    .filter((field) => field.operation === operation)
    .map((field) => entry(field.name, field.resource));

const servedOf = (kit: string, schema: GraphSchema): string => {
  const types = [...new Set(schema.follows.map(({ type }) => type))];
  const at = " ".repeat(28);
  const inside = " ".repeat(44);
  const follows = types.map(
    (type) =>
      `Map.entry(\n${at}        ${javaString(type)},\n${at}        ${entries(
        schema.follows
          .filter((follow) => follow.type === type)
          .map(({ name, by, resource }) => followed(name, by, resource, inside)),
        inside,
      )})`,
  );

  return `package ${kit};

import java.util.Map;
${types.length === 0 ? "" : `\nimport ${kit}.GraphFields.Follow;\n`}
/** The fields of the schema (${SCHEMA_FILE}) that ask a handler, and which. */
final class GraphServed {
    static final GraphFields FIELDS =
            new GraphFields(
                    ${entries(rootsOf(schema, "read"), " ".repeat(28))},
                    ${entries(rootsOf(schema, "list"), " ".repeat(28))},
                    ${entries(follows, " ".repeat(28))});

    private GraphServed() {}
}
`;
};

export const emitSpringGraph = ({
  basePackage,
  served,
  audited,
}: SpringGraphInput): SpringGraphOutput => {
  const refusals = [
    ...packageRefusal(basePackage),
    ...(served.length === 0
      ? [refusal("There is no resource for GraphQL to answer for, and a schema needs one.")]
      : []),
    ...served.flatMap(refusalsOf),
    // A read that a project keeps on record and GraphQL does not would be the
    // way to read without leaving a trace.
    ...(audited === "reads-and-writes"
      ? [
          refusal(
            'The GraphQL written for Spring does not put its reads on record under one request yet, and this project keeps them ("audit": "reads-and-writes").',
          ),
        ]
      : []),
  ];

  if (refusals.length > 0) return { files: [], diagnostics: refusals };

  const outcome = graphSchemaOf(served.map(({ resource }) => resource));

  if (outcome.kind === "failed") return { files: [], diagnostics: outcome.diagnostics };

  const schema = outcome.value;
  const kit = `${basePackage}.${KIT_FOLDER}`;
  const at = (name: string, source: "main" | "test"): string =>
    `src/${source}/java/${kit.replaceAll(".", "/")}/${name}.java`;

  return {
    files: [
      { path: `src/main/resources/${SCHEMA_FILE}`, content: graphSchemaText(schema) },
      { path: at("GraphServed", "main"), content: servedOf(kit, schema) },
      ...[...GRAPH_FILES, ...GRAPH_TEST_FILES].map(({ name, test, source }) => ({
        path: at(name, test === true ? "test" : "main"),
        content: source.replaceAll("%KIT%", kit),
      })),
    ],
    diagnostics: schema.omissions.map(graphDiagnostic),
  };
};
