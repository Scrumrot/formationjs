import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { RecordScopes, Resource } from "@formationjs/resource";
import type { Guard, GraphOperation, GraphSchema, GraphWrite } from "@formationjs/server-kit";
import {
  GRAPH_PATH,
  graphDiagnostic,
  graphFederationText,
  graphSchemaOf,
  graphSchemaText,
  keptOf,
} from "@formationjs/server-kit";

import { mountTest } from "./graph-mount.js";
import { guardOf, unasked } from "./guarded.js";
import { javaString } from "./java.js";
import { graphFiles } from "./kit/graph.js";
import { graphTestFiles } from "./kit/graph-tests.js";
import { KIT_FOLDER } from "./kit/index.js";
import { namesFor } from "./model.js";
import { packageRefusal } from "./packages.js";

/**
 * GraphQL beside the routes: `POST /graphql`, answered through the handlers
 * the routes ask.
 *
 *     src/main/resources/schema.graphqls   the schema, in the text every target has
 *     src/main/java/<base>/kit/GraphServed  which of its fields ask a handler, and whose
 *     src/main/java/<base>/kit/Graph...     what answers, which is the same in every project
 *     src/test/java/<base>/kit/Graph...     its tests, over the kit's own records
 *     src/test/java/<base>/GraphqlTest      a test of the service that serves it, which asks
 *                                           for the same over GraphQL and by the routes
 *
 * The build has to be told too (`graphql` of `emitSpringBuild`), since all of
 * it is written against a library no other project has.
 *
 * It answers a query, and a mutation where a resource can be written.
 *
 * Asked for a subgraph, it writes one of Apollo Federation 2, as the other
 * targets do: the same graph with the two fields a gateway asks (`_service`, and
 * `_entities` where a resource has a "read"), what the specification defines in
 * a file of its own (`federation.graphqls`), and the classes that read what a
 * gateway sends. Each record a gateway asks for is read by the handler its own
 * route asks. The kit is one set of classes with gaps, and not a second one: what
 * bounds a request and what it is refused with are then one text for both.
 *
 * Who may do what, which records are a caller's, what a record may hold, which
 * version of one is written over and what is put on record are in none of the
 * files that answer. (The test of the service is told who may create a record.) The handlers a field asks say all of it when the service runs, so a
 * rule changed there is changed here with nothing written again, and a graph
 * cannot hold to other rules than the routes beside it.
 *
 * Nor is which operations a resource has said a second time. They are the
 * resource's, which its routes are written from too, and each field is written
 * with the class of the routes that do the same (`GraphFields`). A handler
 * answers whatever it is asked, so a graph handed a resource with a "create"
 * that its routes were written without would have created, under a rule nobody
 * wrote. That is not seen here, where the routes are somebody else's output. It
 * is seen by Java: a class without the route is not one the field can be
 * written with, and the project does not compile.
 */
export type SpringGraphInput = Readonly<{
  basePackage: string;
  /** The resources the schema is of, in the order it is to have them. */
  served: readonly SpringGraphServed[];
  /**
   * Whether a gateway joins it to the schemas of other services. Left out, it is
   * a graph by itself, with nothing of a subgraph in any of its files.
   */
  subgraph?: boolean;
}>;

export type SpringGraphServed = Readonly<{
  /** The resource its routes were generated from: GraphQL answers for the operations it has. */
  resource: Resource;
  /**
   * The rules its routes were generated with, or `undefined` for a resource
   * that is anyone's. Both have to be said, though the handlers hold them: a
   * caller of this that forgot the rules of a resource, or forgot that it has
   * to read them, does not compile, and two that cannot hold together are
   * refused here as they are for the routes.
   */
  access: Pick<Guard, "access"> | undefined;
  records: RecordScopes | undefined;
}>;

export type SpringGraphOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

const SCHEMA_FILE = "schema.graphqls";

/** What the specification of a subgraph defines. Read beside the schema, and sent to nobody. */
const FEDERATION_FILE = "federation.graphqls";

/** The path of `GRAPH_PATH` as a resource of that name would have it. */
const SLUG = GRAPH_PATH.slice(1);

const refusal = (message: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message,
});

const refusalsOf = (served: SpringGraphServed): readonly Diagnostic[] => {
  const { resource, records } = served;

  return [
    ...unasked(served, guardOf(served), keptOf(resource, records)).map(refusal),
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

/**
 * What `GraphFields` has each field of `Query` and `Mutation` said with. Each
 * takes the routes that do the same and no others, and is exhaustive here: a
 * new handler a field may ask has to say which route it goes with.
 */
const ASKS: Readonly<Record<GraphOperation | GraphWrite, string>> = {
  read: "read",
  list: "listed",
  create: "created",
  update: "replaced",
  revise: "revised",
  remove: "removed",
};

/** A type a gateway may ask a record of, with the field its key is in and the routes that read one. */
const joined = (type: string, by: string, routes: string, indent: string): string => {
  const line = `Map.entry(${javaString(type)}, GraphFields.entity(${javaString(by)}, ${routes}.class))`;

  return indent.length + line.length < 98
    ? line
    : `Map.entry(\n${indent}        ${javaString(type)},\n${indent}        GraphFields.entity(${javaString(by)}, ${routes}.class))`;
};

/** A follow, on one line where it fits on one and with each of its parts on its own where not. */
const followed = (name: string, by: string, type: string, indent: string): string => {
  const line = `Map.entry(${javaString(name)}, new Follow(${javaString(by)}, ${javaString(type)}))`;

  return indent.length + line.length < 98
    ? line
    : `Map.entry(\n${indent}        ${javaString(name)},\n${indent}        new Follow(${javaString(by)}, ${javaString(type)}))`;
};

/** A field of `Query` or `Mutation`, with the handler it asks and the routes that ask it too. */
type Root = Readonly<{
  name: string;
  resource: string;
  operation: GraphOperation | GraphWrite;
}>;

/** One of them, on one line where it fits on one. Its indent is that of every root. */
const rooted = ({ name, resource, operation }: Root, routes: string, indent: string): string => {
  const asked = `GraphFields.${ASKS[operation]}(${javaString(resource)}, ${routes}.class)`;
  const line = `Map.entry(${javaString(name)}, ${asked})`;
  const inside = `${indent}        `;

  return indent.length + line.length < 98
    ? line
    : `Map.entry(\n${inside}${javaString(name)},\n${
        inside.length + asked.length < 98
          ? `${inside}${asked}`
          : `${inside}GraphFields.${ASKS[operation]}(\n${inside}        ${javaString(resource)},\n${inside}        ${routes}.class)`
      })`;
};

const servedOf = (
  basePackage: string,
  kit: string,
  schema: GraphSchema,
  served: SpringGraphInput["served"],
): string => {
  const types = [...new Set(schema.follows.map(({ type }) => type))];
  const at = " ".repeat(28);
  const roots: readonly Root[] = [...schema.query, ...schema.mutation];
  const named = new Map(served.map(({ resource }) => [resource.name, namesFor(resource)]));
  const routesOf = (name: string): string => named.get(name)?.routes ?? name;
  const asking = (...operations: readonly Root["operation"][]): string =>
    entries(
      roots
        .filter(({ operation }) => operations.includes(operation))
        .map((root) => rooted(root, routesOf(root.resource), at)),
      at,
    );
  // Only of those with a field: one the schema leaves out whole has no use for its own.
  const asked = [...named].filter(([name]) => roots.some(({ resource }) => resource === name));
  const imports = asked.map(
    ([, { folder, routes }]) => `import ${basePackage}.${folder}.${routes};`,
  );
  const classes = asked.map(([, { routes }]) => `${" ".repeat(20)}${routes}.class`).sort();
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
import java.util.Set;

${[...(types.length === 0 ? [] : [`import ${kit}.GraphFields.Follow;`]), ...imports].sort().join("\n")}

/**
 * The fields of the schema (${SCHEMA_FILE}) that ask a handler, and which. Each of Query and
 * Mutation is said with the routes that ask the same: see {@link GraphFields}.
 */
final class GraphServed {
    static final GraphFields FIELDS =
            new GraphFields(
                    ${asking("read")},
                    ${asking("list")},
                    ${asking("create", "update", "revise", "remove")},
                    ${entries(
                      schema.versions.map(({ type, name }) => entry(type, name)),
                      at,
                    )},
                    ${entries(follows, at)}${
                      schema.subgraph === undefined
                        ? ""
                        : `,\n${" ".repeat(20)}${entries(
                            schema.subgraph.entities.map(({ resource, key }) =>
                              joined(resource, key, routesOf(resource), at),
                            ),
                            at,
                          )}`
                    });

    /**
     * The routes those are. The graph is handed their handlers and no others: routes a project
     * adds for the same records, under rules of their own, are not asked by it.
     */
    static final Set<Class<? extends Routes>> ROUTES =
            Set.of(
${classes.join(",\n")});

    private GraphServed() {}
}
`;
};

export const emitSpringGraph = ({
  basePackage,
  served,
  subgraph = false,
}: SpringGraphInput): SpringGraphOutput => {
  // No resource at all is the schema's to refuse, in the words every target has
  // (`graphql/nothing-to-ask`).
  const refusals = [...packageRefusal(basePackage), ...served.flatMap(refusalsOf)];

  if (refusals.length > 0) return { files: [], diagnostics: refusals };

  const outcome = graphSchemaOf(
    served.map(({ resource }) => resource),
    { subgraph },
  );

  if (outcome.kind === "failed") return { files: [], diagnostics: outcome.diagnostics };

  const schema = outcome.value;
  const kit = `${basePackage}.${KIT_FOLDER}`;
  const at = (name: string, source: "main" | "test"): string =>
    `src/${source}/java/${kit.replaceAll(".", "/")}/${name}.java`;

  return {
    files: [
      { path: `src/main/resources/${SCHEMA_FILE}`, content: graphSchemaText(schema) },
      ...(subgraph
        ? [
            {
              path: `src/main/resources/${FEDERATION_FILE}`,
              content: graphFederationText(schema),
            },
          ]
        : []),
      {
        path: at("GraphServed", "main"),
        content: servedOf(basePackage, kit, schema, served),
      },
      ...[...graphFiles(subgraph), ...graphTestFiles(subgraph)].map(({ name, test, source }) => ({
        path: at(name, test === true ? "test" : "main"),
        content: source.replaceAll("%KIT%", kit),
      })),
      mountTest(basePackage, schema, served),
    ],
    diagnostics: schema.omissions.map(graphDiagnostic),
  };
};
