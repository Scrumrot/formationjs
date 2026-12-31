import type { GeneratedFile } from "@formationjs/core";
import { article, splitWords } from "@formationjs/core";
import type { ExampleBodies, Refused, Resource, SortKind } from "@formationjs/resource";
import {
  containsFields,
  fieldName,
  filterFields,
  managedWith,
  ownOrderFields,
  rangeFields,
  readOnByCursor,
  sortFields,
  supports,
  inputFields,
} from "@formationjs/resource";

import { statementsOf } from "./emit-postgres.js";
import type { Expression } from "./java.js";
import { call, javaString, javadoc, laidOut, proseLines } from "./java.js";
import { KIT_FOLDER } from "./kit/index.js";
import type { Component, Declaration, ModelPlan, Names } from "./model.js";
import { nullableFields } from "./model.js";

/**
 * The files of one resource. Each holds what is this resource's and no other's
 * and leaves the rest to the kit, for the reader's sake and for a measure many
 * projects are held to: a scanner counts ten statements that stand in two
 * files as duplicated, and a project with ten resources would have ten of
 * everything that is not in the kit.
 */

type Emitted = Readonly<{
  resource: Resource;
  names: Names;
  plan: ModelPlan;
  basePackage: string;
  /** Where records are kept beside in memory, which they always can be. */
  database: "postgres" | undefined;
}>;

/** The resource in words: `purchase order`. */
const nounOf = (resource: Resource): string => splitWords(resource.name).join(" ").toLowerCase();

const packageOf = ({ basePackage, names }: Emitted): string => `${basePackage}.${names.folder}`;

const kitOf = ({ basePackage }: Emitted): string => `${basePackage}.${KIT_FOLDER}`;

/** Imports in the order a formatter keeps them: static ones, Java's, everybody's, and the project's. */
const imports = (all: readonly string[], basePackage: string): readonly string[] => {
  const group = (name: string): number =>
    name.startsWith("static ")
      ? 0
      : name.startsWith("java.")
        ? 1
        : name.startsWith(`${basePackage}.`)
          ? 4
          : name.startsWith("com.")
            ? 2
            : 3;
  const unique = [...new Set(all)].toSorted();

  return [0, 1, 2, 3, 4].flatMap((each) => {
    const lines = unique.filter((name) => group(name) === each).map((name) => `import ${name};`);

    return lines.length === 0 ? [] : [...lines, ""];
  });
};

const file = (
  emitted: Emitted,
  name: string,
  imported: readonly string[],
  body: readonly string[],
  source: "main" | "test" = "main",
): GeneratedFile => ({
  path: `src/${source}/java/${packageOf(emitted).replaceAll(".", "/")}/${name}.java`,
  content: [
    `package ${packageOf(emitted)};`,
    "",
    ...imports(imported, emitted.basePackage),
    ...body,
    "",
  ].join("\n"),
});

/** What of Java's own a set of types names. */
const typeImports = (types: readonly string[]): readonly string[] => {
  const named = new Set(types.flatMap((type) => type.split(/[<>, ]+/)));

  return [
    ["Instant", "java.time.Instant"],
    ["LocalDate", "java.time.LocalDate"],
    ["List", "java.util.List"],
    ["UUID", "java.util.UUID"],
  ].flatMap(([type = "", from = ""]) => (named.has(type) ? [from] : []));
};

const componentText = (component: Component): string =>
  [
    ...(component.writesNull ? ["@JsonInclude"] : []),
    ...(component.ident === component.name ? [] : [`@JsonProperty(${javaString(component.name)})`]),
    component.type,
    component.ident,
  ].join(" ");

const recordFile = (
  emitted: Emitted,
  name: string,
  said: readonly string[],
  components: readonly Component[],
): GeneratedFile => {
  const described = components.flatMap((component) => {
    const [first, ...rest] = proseLines(component.description ?? "");

    return first === undefined
      ? []
      : [`@param ${component.ident} ${first}`, ...rest.map((line) => `    ${line}`)];
  });

  return file(
    emitted,
    name,
    [
      "com.fasterxml.jackson.annotation.JsonInclude",
      ...(components.some((component) => component.ident !== component.name)
        ? ["com.fasterxml.jackson.annotation.JsonProperty"]
        : []),
      ...typeImports(components.map((component) => component.type)),
    ],
    [
      ...javadoc([...said, ...(described.length === 0 ? [] : ["", ...described])]),
      "@JsonInclude(JsonInclude.Include.NON_NULL)",
      ...laidOut(call(`public record ${name}`, components.map(componentText)), "", " {}", ""),
    ],
  );
};

const enumFile = (
  emitted: Emitted,
  { name, options }: Extract<Declaration, { kind: "enum" }>,
): GeneratedFile =>
  file(
    emitted,
    name,
    [`${kitOf(emitted)}.Choice`],
    [
      "/** Each constant is sent and stored as the text beside it. */",
      `public enum ${name} implements Choice {`,
      ...options.map(
        ({ constant, value }, at, all) =>
          `    ${constant}(${javaString(value)})${at === all.length - 1 ? ";" : ","}`,
      ),
      "",
      "    private final String value;",
      "",
      `    ${name}(String value) {`,
      "        this.value = value;",
      "    }",
      "",
      "    @Override",
      "    public String value() {",
      "        return value;",
      "    }",
      "}",
    ],
  );

const declared = (emitted: Emitted): readonly GeneratedFile[] =>
  emitted.plan.declarations.map((declaration) => {
    switch (declaration.kind) {
      case "record":
        return recordFile(
          emitted,
          declaration.name,
          [`Part of ${article(nounOf(emitted.resource))} ${nounOf(emitted.resource)}.`],
          declaration.components,
        );
      case "enum":
        return enumFile(emitted, declaration);
    }
  });

const COLUMN_KINDS: Readonly<Record<SortKind, string>> = {
  text: "TEXT",
  uuid: "ID",
  number: "NUMBER",
  boolean: "BOOLEAN",
  date: "DAY",
  instant: "INSTANT",
};

/** Every field a list goes by, and all it can do with each. The same lists every target reads. */
const columnsOf = ({ resource, plan, names }: Emitted): readonly Expression[] => {
  const equals = new Map(filterFields(resource).map((field) => [field.name, field.kind]));
  const ranges = new Set(rangeFields(resource).map((field) => field.name));
  const contains = new Set(containsFields(resource).map((field) => field.name));
  const sorts = new Map(sortFields(resource).map((field) => [field.name, field]));
  const own = ownOrderFields(resource).map((field) => field.name);
  const wholes = new Set(
    rangeFields(resource)
      .filter((field) => field.kind === "integer")
      .map((field) => field.name),
  );

  return plan.record.flatMap((component): readonly Expression[] => {
    const { name, ident } = component;
    const sort = sorts.get(name);
    const filter = equals.get(name);
    // The list's own order is asked of its own fields: one named so that no
    // sort can ask for it is still what the list is in order of.
    const placed = own.includes(name) || (sort !== undefined && readOnByCursor(resource, sort));
    const uses = [
      ...(filter === undefined ? [] : ["Use.EQUALS"]),
      ...(ranges.has(name) ? ["Use.RANGE"] : []),
      ...(contains.has(name) ? ["Use.CONTAINS"] : []),
      ...(sort === undefined ? [] : ["Use.SORT"]),
      ...(placed ? ["Use.CURSOR"] : []),
    ];
    const kind =
      filter === "integer" || wholes.has(name)
        ? "WHOLE"
        : filter === "uuid"
          ? "ID"
          : filter === "boolean"
            ? "BOOLEAN"
            : sort === undefined
              ? "TEXT"
              : COLUMN_KINDS[sort.kind];

    return uses.length === 0
      ? []
      : [
          call("Column.of", [
            javaString(name),
            `Kind.${kind}`,
            `${names.record}::${ident}`,
            ...uses,
          ]),
        ];
  });
};

/** Which of the kit's rules a resource's own are written in, for the imports. */
const rulesUsed = (lines: readonly string[]): readonly string[] =>
  [
    ...new Set(
      lines.flatMap((line) =>
        [...line.replace(/"(?:\\.|[^"\\])*"/g, '""').matchAll(/(?<![.\w])([a-z][A-Za-z]*)\(/g)].map(
          (match) => match[1] ?? "",
        ),
      ),
    ),
  ].filter((name) => RULES.has(name));

const RULES: ReadonlySet<string> = new Set([
  "anything",
  "blank",
  "blankOrDefaulted",
  "bool",
  "dated",
  "defaulted",
  "list",
  "nullable",
  "number",
  "object",
  "oneOf",
  "optional",
  "required",
  "text",
]);

const texts = (names: readonly string[]): string => names.map(javaString).join(", ");

const resourceFile = (emitted: Emitted): GeneratedFile => {
  const { resource, names, plan } = emitted;
  const kit = kitOf(emitted);
  const sent = inputFields(resource);
  const owned = plan.record
    .map((component) => component.name)
    .filter((name) => !sent.some((field) => fieldName(field) === name));
  const dates = sent.filter((field) => field.shape.kind === "date").map(fieldName);
  const own = ownOrderFields(resource).map((field) => field.name);
  const rules = laidOut(call("object", plan.rules), "            ", ";", "            ");
  const columns = laidOut(call("List.of", columnsOf(emitted)), "            ", ";", "            ");
  const used = (text: string): boolean =>
    [...rules, ...columns].some((line) => line.includes(text));

  return file(
    emitted,
    names.resource,
    [
      ...rulesUsed(rules).map((rule) => `static ${kit}.Rules.${rule}`),
      "java.util.List",
      "java.util.Set",
      ...typeImports([plan.keyType]),
      `${kit}.Column`,
      ...(used("Use.") ? [`${kit}.Column.Use`] : []),
      ...(used("Format.") ? [`${kit}.Format`] : []),
      `${kit}.KeyType`,
      ...(used("Kind.") ? [`${kit}.Kind`] : []),
      `${kit}.Resource`,
      `${kit}.Rule`,
      ...(used("TextPattern.") ? [`${kit}.TextPattern`] : []),
    ],
    [
      `/** What ${article(nounOf(resource))} ${nounOf(resource)} is held to, and what a list of them goes by. */`,
      `public final class ${names.resource} {`,
      "    /** The rules of a body that creates or replaces one, in the schema's order. */",
      "    static final Rule INPUT =",
      ...rules,
      "",
      "    /** The fields a list can be narrowed by and put in order of. */",
      `    static final List<Column<${names.record}>> COLUMNS =`,
      ...columns,
      "",
      `    public static final Resource<${plan.keyType}, ${names.record}, ${names.input}> RESOURCE =`,
      "            new Resource<>(",
      ...[
        plan.keyReads,
        javaString(resource.key.name),
        `${names.record}::${plan.key.ident}`,
        String(resource.key.mintedBy === "client"),
        `${names.input}.class`,
        "INPUT",
        `Set.of(${texts(owned)})`,
        `Set.of(${texts(nullableFields(resource))})`,
        `List.of(${texts(dates)})`,
        own.length === 0
          ? "List.of()"
          : `COLUMNS.stream().filter(each -> List.of(${texts(own)}).contains(each.name())).toList()`,
        "COLUMNS",
      ].map(
        (argument, at, all) =>
          `                    ${argument}${at === all.length - 1 ? ");" : ","}`,
      ),
      "",
      `    private ${names.resource}() {}`,
      "}",
    ],
  );
};

const repositoryFile = (emitted: Emitted): GeneratedFile => {
  const { resource, names, plan } = emitted;

  return file(
    emitted,
    names.repository,
    [...typeImports([plan.keyType]), `${kitOf(emitted)}.Repository`],
    [
      `/** Where ${splitWords(resource.plural).join(" ").toLowerCase()} are kept. The routes ask for a bean of this type. */`,
      `public interface ${names.repository}`,
      `        extends Repository<${plan.keyType}, ${names.record}, ${names.input}> {}`,
    ],
  );
};

const memoryFile = (emitted: Emitted): GeneratedFile => {
  const { resource, names, plan } = emitted;
  const sent = new Set(plan.input.map((component) => component.name));
  const made = new Set(managedWith(resource, "created-at").map((entry) => entry.name));
  const changed = new Set(managedWith(resource, "updated-at").map((entry) => entry.name));
  // A stamp that is a day is the day it is in UTC, whatever clock the machine shows.
  const stamp = (component: Component): string =>
    component.type === "LocalDate" ? "LocalDate.ofInstant(now, ZoneOffset.UTC)" : "now";
  const values = plan.record.map((component): string =>
    component.name === resource.key.name
      ? "key"
      : sent.has(component.name)
        ? `input.${component.ident}()`
        : made.has(component.name)
          ? `before == null ? ${stamp(component)} : before.${component.ident}()`
          : changed.has(component.name)
            ? stamp(component)
            : // The server's own, and nothing here says what: blank until something does.
              "null",
  );
  const minted =
    resource.key.mintedBy === "client"
      ? `input.${plan.key.ident}()`
      : resource.key.type === "integer"
        ? "nextNumber()"
        : resource.key.type === "uuid"
          ? "UUID.randomUUID()"
          : "UUID.randomUUID().toString()";
  const uses = [...values, minted];

  return file(
    emitted,
    names.memoryRepository,
    [
      "java.time.Clock",
      "java.time.Instant",
      ...(uses.some((value) => value.includes("LocalDate."))
        ? ["java.time.LocalDate", "java.time.ZoneOffset"]
        : []),
      ...typeImports([plan.keyType, ...(minted.startsWith("UUID") ? ["UUID"] : [])]),
      `${kitOf(emitted)}.MemoryRepository`,
    ],
    [
      `/** ${resource.plural} in memory: for tests, and until a database is chosen. */`,
      `public final class ${names.memoryRepository}`,
      `        extends MemoryRepository<${plan.keyType}, ${names.record}, ${names.input}>`,
      `        implements ${names.repository} {`,
      `    public ${names.memoryRepository}(Clock clock) {`,
      `        super(${names.resource}.RESOURCE, clock);`,
      "    }",
      "",
      "    @Override",
      `    protected ${plan.keyType} keyFor(${names.input} input) {`,
      `        return ${minted};`,
      "    }",
      "",
      "    @Override",
      ...laidOut(
        call(`protected ${names.record} stored`, [
          `${plan.keyType} key`,
          `${names.input} input`,
          `${names.record} before`,
          "Instant now",
        ]),
        "    ",
        " {",
        "    ",
      ),
      ...laidOut(call(`new ${names.record}`, values), "        return ", ";", "        "),
      "    }",
      "}",
    ],
  );
};

const postgresFile = (emitted: Emitted): GeneratedFile => {
  const { resource, names, plan } = emitted;
  const kit = kitOf(emitted);

  return file(
    emitted,
    names.postgresRepository,
    [
      "java.util.List",
      ...typeImports([plan.keyType]),
      "org.springframework.jdbc.core.simple.JdbcClient",
      "org.springframework.transaction.support.TransactionOperations",
      `${kit}.PostgresRepository`,
      `${kit}.Statements`,
    ],
    [
      `/** ${resource.plural} in Postgres, in the table the migrations make. */`,
      `public final class ${names.postgresRepository}`,
      `        extends PostgresRepository<${plan.keyType}, ${names.record}, ${names.input}>`,
      `        implements ${names.repository} {`,
      "    private static final Statements STATEMENTS =",
      ...statementsOf(resource),
      "",
      `    public ${names.postgresRepository}(JdbcClient client, TransactionOperations transactions) {`,
      `        super(${names.resource}.RESOURCE, ${names.record}.class, STATEMENTS, client, transactions);`,
      "    }",
      "}",
    ],
  );
};

const routesFile = (emitted: Emitted): GeneratedFile => {
  const { resource, names, plan } = emitted;
  const kit = kitOf(emitted);
  const taken = [
    ...(supports(resource, "list") ? ["Routes.Listed"] : []),
    ...(supports(resource, "read") ? ["Routes.Read"] : []),
    ...(supports(resource, "create") ? ["Routes.Created"] : []),
    ...(supports(resource, "update") ? ["Routes.Updated"] : []),
    ...(supports(resource, "delete") ? ["Routes.Deleted"] : []),
  ];

  return file(
    emitted,
    names.routes,
    [
      ...typeImports([plan.keyType]),
      "org.springframework.web.bind.annotation.RequestMapping",
      "org.springframework.web.bind.annotation.RestController",
      `${kit}.Handlers`,
      `${kit}.Routes`,
    ],
    [
      `/** The address ${splitWords(resource.plural).join(" ").toLowerCase()} are served at, and what can be done there. */`,
      "@RestController",
      `@RequestMapping(${javaString(`/${resource.slug}`)})`,
      `public class ${names.routes}`,
      `        implements ${taken.join(", ")} {`,
      `    private final Handlers<${plan.keyType}, ${names.record}, ${names.input}> handlers;`,
      "",
      `    public ${names.routes}(${names.repository} repository) {`,
      `        this.handlers = new Handlers<>(${names.resource}.RESOURCE, repository);`,
      "    }",
      "",
      "    @Override",
      "    public Handlers<?, ?, ?> handlers() {",
      "        return handlers;",
      "    }",
      "}",
    ],
  );
};

/** The same example, taken through the same routes, over the table the migrations make. */
const postgresTestFile = (emitted: Emitted, example: string): GeneratedFile => {
  const { resource, names, plan } = emitted;
  const kit = kitOf(emitted);

  return file(
    emitted,
    names.postgresTest,
    [
      ...typeImports([plan.keyType]),
      "org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable",
      "org.junit.jupiter.api.extension.RegisterExtension",
      `${kit}.RoutesContract`,
      `${kit}.TestDatabase`,
    ],
    [
      "/** Takes the example made from the schema through the routes, and into Postgres. */",
      '@EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")',
      `class ${names.postgresTest} extends RoutesContract<${plan.keyType}, ${names.record}, ${names.input}> {`,
      "    @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();",
      "",
      `    ${names.postgresTest}() {`,
      "        super(",
      `                ${names.resource}.RESOURCE,`,
      `                ${javaString(`/${resource.slug}`)},`,
      `                ${javaString(`/${example}`)},`,
      `                new ${names.postgresRepository}(DATABASE.client(), DATABASE.transactions()),`,
      `                ${names.routes}::new);`,
      "    }",
      "}",
    ],
    "test",
  );
};

const testFiles = (
  emitted: Emitted,
  bodies: ExampleBodies,
  refused: readonly Refused[],
): readonly GeneratedFile[] => {
  const { resource, names, plan } = emitted;
  const example = `${names.folder}/example.json`;

  return [
    ...(emitted.database === undefined ? [] : [postgresTestFile(emitted, example)]),
    file(
      emitted,
      names.test,
      ["java.time.Clock", ...typeImports([plan.keyType]), `${kitOf(emitted)}.RoutesContract`],
      [
        `/** Takes the example made from the schema through the routes. */`,
        `class ${names.test} extends RoutesContract<${plan.keyType}, ${names.record}, ${names.input}> {`,
        `    ${names.test}() {`,
        "        super(",
        `                ${names.resource}.RESOURCE,`,
        `                ${javaString(`/${resource.slug}`)},`,
        `                ${javaString(`/${example}`)},`,
        `                new ${names.memoryRepository}(Clock.systemUTC()),`,
        `                ${names.routes}::new);`,
        "    }",
        "}",
      ],
      "test",
    ),
    {
      path: `src/test/resources/${example}`,
      content: `${JSON.stringify({ create: bodies.create, replace: bodies.replace, refused }, null, 2)}\n`,
    },
  ];
};

export const emitResourceFiles = (
  emitted: Emitted,
  example: Readonly<{ bodies: ExampleBodies; refused: readonly Refused[] }> | undefined,
): readonly GeneratedFile[] => {
  const { resource, names, plan } = emitted;
  const noun = nounOf(resource);
  const owned = resource.managed.map((entry) => entry.name).join(", ");
  const described = proseLines(resource.description ?? "");

  return [
    recordFile(
      emitted,
      names.record,
      [
        `A stored ${noun}.`,
        ...(described.length === 0
          ? []
          : ["", ...described.map((line, at) => (at === 0 ? `<p>${line}` : line))]),
      ],
      plan.record,
    ),
    recordFile(
      emitted,
      names.input,
      [
        `What a client sends to create or replace ${article(noun)} ${noun}.`,
        ...(owned === ""
          ? []
          : ["", ...proseLines(`The server's own are not among it: ${owned}.`)]),
      ],
      plan.input,
    ),
    ...declared(emitted),
    resourceFile(emitted),
    repositoryFile(emitted),
    memoryFile(emitted),
    ...(emitted.database === undefined ? [] : [postgresFile(emitted)]),
    routesFile(emitted),
    ...(example === undefined ? [] : testFiles(emitted, example.bodies, example.refused)),
  ];
};
