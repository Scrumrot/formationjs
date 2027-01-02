import type { RecordScopes, Resource, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm } from "@formationjs/resource";
import {
  GRAPH_LIMITS,
  graphFederationText,
  graphSchemaOf,
  graphSchemaText,
} from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { SpringGraphInput, SpringGraphOutput, SpringGraphServed } from "./index.js";
import { emitSpringBuild, emitSpringGraph, emitSpringKit, KIT_CLASSES } from "./index.js";
import { SUBGRAPH_FILES } from "./kit/subgraph.js";
import { SUBGRAPH_TEST_FILES } from "./kit/subgraph-tests.js";

// What is written for GraphQL, and for what nothing is. What the Java answers
// is asked where it runs: `examples/golden-java/spec/graphql.test.ts`, and the
// tests that are written with it.

const resourceOf = (name: string, options: ResourceOptions = {}): Resource => {
  const outcome = resourceFromForm(
    {
      name,
      fields: [
        {
          path: ["note"],
          label: "note",
          optional: false,
          nullable: false,
          shape: { kind: "string" },
        },
      ],
      diagnostics: [],
    },
    { operations: ["list", "read"], ...options },
  );

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const NOTE = resourceOf("Note");

/** Anyone's: no rule on it, and none on whose a record is. */
const open = (resource: Resource): SpringGraphServed => ({
  resource,
  access: undefined,
  records: undefined,
});

const OPEN = open(NOTE);
const THEIRS: RecordScopes = { ...EVERY_RECORD, read: { kind: "caller-field", field: "note" } };

const emit = (input: Partial<SpringGraphInput> = {}): SpringGraphOutput =>
  emitSpringGraph({ basePackage: "com.example.shop", served: [OPEN], ...input });

const contentOf = (output: SpringGraphOutput, end: string): string => {
  const found = output.files.find((file) => file.path.endsWith(end));

  if (found === undefined) throw new Error(`no ${end} among ${output.files.length} files`);
  return found.content;
};

/** Each field of `Query` and `Mutation`, with what it is said to ask and of which routes. */
const entriesOf = (served: string): readonly (readonly string[])[] =>
  [
    ...served.matchAll(
      /Map\.entry\(\s*"(\w+)",\s*GraphFields\.(\w+)\(\s*"(\w+)",\s*(\w+)Routes\.class\)/g,
    ),
  ].map(([, name = "", asks = "", type = "", routes]) => {
    expect(routes).toBe(type);

    return [name, asks, type];
  });

describe("emitSpringGraph", () => {
  it("writes the schema every other target has, as a file of the jar", () => {
    const schema = graphSchemaOf([NOTE]);

    if (schema.kind === "failed") throw new Error("no schema");
    expect(contentOf(emit(), "src/main/resources/schema.graphqls")).toBe(
      graphSchemaText(schema.value),
    );
  });

  it("writes which fields ask a handler, and every class into the kit's package", () => {
    const { files } = emit();
    const served = contentOf(emit(), "kit/GraphServed.java");

    expect(entriesOf(served)).toEqual([
      ["note", "read", "Note"],
      ["notes", "listed", "Note"],
    ]);
    expect(files.length).toBeGreaterThan(12);
    files
      .filter(({ path }) => path.endsWith(".java"))
      .forEach(({ path, content }) => {
        expect(path).toMatch(
          /^src\/(main|test)\/java\/com\/example\/shop\/(kit\/Graph\w*|GraphqlTest)\.java$/,
        );
        expect(content, path).toContain(
          `package com.example.shop${path.includes("/kit/") ? ".kit" : ""};\n`,
        );
        expect(content, path).not.toContain("%KIT%");
        expect(
          content.split("\n").filter((line) => line.length > 100),
          path,
        ).toEqual([]);
      });
  });

  // A handler answers whatever it is asked, whether or not there is a route for it.
  // So each field names the routes that do the same, and a field for an operation
  // those lack does not compile. That is seen by Java: examples/golden-java is
  // compiled with every resource it has.
  it.each<readonly [NonNullable<ResourceOptions["operations"]>, readonly (readonly string[])[]]>([
    [["read"], [["note", "read", "Note"]]],
    [
      ["create", "read"],
      [
        ["note", "read", "Note"],
        ["createNote", "created", "Note"],
      ],
    ],
    [
      ["read", "update"],
      [
        ["note", "read", "Note"],
        ["replaceNote", "replaced", "Note"],
        ["reviseNote", "revised", "Note"],
      ],
    ],
    [
      ["list", "read", "create", "update", "delete"],
      [
        ["note", "read", "Note"],
        ["notes", "listed", "Note"],
        ["createNote", "created", "Note"],
        ["replaceNote", "replaced", "Note"],
        ["reviseNote", "revised", "Note"],
        ["deleteNote", "removed", "Note"],
      ],
    ],
  ])("writes a field for each operation of %j and for no other", (operations, due) => {
    const output = emit({ served: [open(resourceOf("Note", { operations }))] });
    const served = contentOf(output, "kit/GraphServed.java");
    const schema = contentOf(output, "schema.graphqls");

    expect(entriesOf(served)).toEqual(due);
    expect(served).toContain("import com.example.shop.notes.NoteRoutes;\n");
    // And says whose handlers the graph is to take: those routes', and no other class's.
    expect(served).toContain(
      "    static final Set<Class<? extends Routes>> ROUTES =\n            Set.of(\n                    NoteRoutes.class);\n",
    );
    expect(schema.includes("type Mutation {")).toBe(
      due.some(([name]) => /^[a-z]+N/.test(name ?? "")),
    );
  });

  it("holds a query to the limits every other target does", () => {
    const text = ["Graph.java", "GraphWalk.java"]
      .map((name) => contentOf(emit(), `kit/${name}`))
      .join("\n");
    const limit = (name: string): number =>
      Number(new RegExp(`\\b${name} = ([0-9_]+);`).exec(text)?.[1]?.replaceAll("_", ""));

    expect({
      document: limit("MAX_DOCUMENT"),
      depth: limit("MAX_DEPTH"),
      calls: limit("MAX_CALLS"),
      lists: limit("MAX_LISTS"),
      cost: limit("MAX_COST"),
      writes: limit("MAX_WRITES"),
      key: limit("MAX_KEY"),
      match: limit("MAX_MATCH"),
    }).toEqual({
      document: GRAPH_LIMITS.document,
      depth: GRAPH_LIMITS.depth,
      calls: GRAPH_LIMITS.calls,
      lists: GRAPH_LIMITS.lists,
      cost: GRAPH_LIMITS.cost,
      writes: GRAPH_LIMITS.writes,
      key: GRAPH_LIMITS.key,
      match: GRAPH_LIMITS.match,
    });
  });

  it.each<readonly [string, Partial<SpringGraphInput>, RegExp]>([
    ["nothing to answer for", { served: [] }, /The GraphQL schema would have nothing to ask for/],
    [
      "a write by nobody, of records that are some callers'",
      {
        served: [
          {
            resource: resourceOf("Note", { operations: ["read", "delete"] }),
            access: {
              access: { read: { kind: "signed-in" }, delete: { kind: "anyone" } },
            },
            records: { ...EVERY_RECORD, delete: { kind: "caller-field", field: "note" } },
          },
        ],
      },
      /nobody is asked who they are to delete\./,
    ],
    [
      "records that are some callers', where nobody is asked who they are",
      { served: [{ ...OPEN, records: THEIRS }] },
      /"Note" goes by who is calling \("records"\), and nobody is asked who they are to list, read/,
    ],
    [
      "the same, where a list is open and a record is not",
      {
        served: [
          {
            resource: NOTE,
            access: { access: { list: { kind: "anyone" }, read: { kind: "signed-in" } } },
            records: THEIRS,
          },
        ],
      },
      /nobody is asked who they are to list\./,
    ],
    [
      "a resource at its own address",
      { served: [open(resourceOf("Graph", { plural: "graphql" }))] },
      /"Graph" has its routes at \/graphql/,
    ],
    ["a package that is none", { basePackage: "../etc" }, /package/],
  ])("writes nothing for %s, and says so", (_, input, said) => {
    const { files, diagnostics } = emit(input);

    expect(files).toEqual([]);
    expect(diagnostics.map(({ severity }) => severity)).toContain("error");
    expect(diagnostics.map(({ message }) => message).join("\n")).toMatch(said);
  });

  // The handlers ask and refuse. A graph that said so too could say another thing.
  // The test of the service is told who may create, and has nothing to ask of this.
  it("takes a resource under rules, and writes none of them", () => {
    const { files, diagnostics } = emit({
      served: [
        {
          resource: NOTE,
          access: { access: { read: { kind: "roles", roles: ["clerk"] } } },
          records: THEIRS,
        },
      ],
    });

    expect(diagnostics).toEqual([]);
    const answering = (written: SpringGraphOutput["files"]): SpringGraphOutput["files"] =>
      written.filter(({ path }) => path.startsWith("src/main/"));

    expect(answering(files).length).toBeGreaterThan(8);
    expect(answering(files)).toEqual(answering(emit().files));
  });

  it("is not called without a word on who may read a resource, and whose its records are", () => {
    // @ts-expect-error neither is said
    const unsaid: SpringGraphServed = { resource: NOTE };
    // @ts-expect-error whose they are is not said
    const unkept: SpringGraphServed = { resource: NOTE, access: undefined };
    // @ts-expect-error who may read is not said
    const unruled: SpringGraphServed = { resource: NOTE, records: undefined };

    expect([unsaid, unkept, unruled].map(({ resource }) => resource)).toEqual([NOTE, NOTE, NOTE]);
  });
});

describe("a subgraph", () => {
  const WRITTEN = resourceOf("Note", { operations: ["list", "read", "create"] });
  const input = { served: [open(WRITTEN)] };
  const subgraph = emit({ ...input, subgraph: true });
  const namesOf = ({ files }: SpringGraphOutput): readonly string[] =>
    files.map(({ path }) => path.split("/").at(-1) ?? "");
  const ADDED = [...SUBGRAPH_FILES, ...SUBGRAPH_TEST_FILES].map(({ name }) => `${name}.java`);

  // A project that asked for a graph is not to change because a subgraph can be
  // asked for, and is not to hold a class, a field or a word that answers nothing there.
  it("leaves nothing of itself in a graph", () => {
    const graph = emit(input);
    const OF_A_GATEWAY =
      /federation|subgraph|gateway|_entities|_service|_Any|_Entity|\bsdl\b|represent|GraphEntities|GraphRepresented|GraphNames|MAX_NAME|entities/i;

    expect(emit({ ...input, subgraph: false })).toEqual(graph);
    expect(graph.files.length).toBeGreaterThan(20);
    expect(
      graph.files
        .filter(({ path, content }) => OF_A_GATEWAY.test(`${path}\n${content}`))
        .map(({ path }) => path),
    ).toEqual([]);
    // And the same words are what a subgraph's files are found by, so the rule can find one.
    expect(
      subgraph.files.filter(({ content }) => OF_A_GATEWAY.test(content)).length,
    ).toBeGreaterThan(8);
    expect(namesOf(subgraph)).toEqual(
      expect.arrayContaining([...namesOf(graph), ...ADDED, "federation.graphqls"]),
    );
    expect(subgraph.files).toHaveLength(graph.files.length + ADDED.length + 1);
  });

  it("has the schema every other target has, and what the specification defines in a file of its own", () => {
    const schema = graphSchemaOf([WRITTEN], { subgraph: true });

    if (schema.kind === "failed") throw new Error("no schema");
    expect(contentOf(subgraph, "resources/schema.graphqls")).toBe(graphSchemaText(schema.value));
    expect(contentOf(subgraph, "resources/federation.graphqls")).toBe(
      graphFederationText(schema.value),
    );
  });

  // By the routes that read one, and where there are none there is no entity: a field
  // for an operation the routes lack does not compile.
  it("says which types are entities, with the key of each and the routes that read one", () => {
    const served = contentOf(
      emit({
        subgraph: true,
        served: [open(WRITTEN), open(resourceOf("Order", { operations: ["list"] }))],
      }),
      "kit/GraphServed.java",
    );

    expect([...served.matchAll(/GraphFields\.entity\([^)]*\)/g)].map(([text]) => text)).toEqual([
      'GraphFields.entity("id", NoteRoutes.class)',
    ]);
  });

  it("holds a name to the length every other target does, and fits a line of Java", () => {
    expect(contentOf(subgraph, "kit/GraphNames.java")).toContain(
      `MAX_NAME = ${GRAPH_LIMITS.name};`,
    );
    subgraph.files
      .filter(({ path }) => path.endsWith(".java"))
      .forEach(({ path, content }) => {
        expect(content, path).not.toMatch(/%[A-Z]+%/);
        expect(
          content.split("\n").filter((line) => line.length > 100),
          path,
        ).toEqual([]);
      });
  });

  it("has its test ask what a gateway does, of what the project can make and read", () => {
    const testOf = (served: readonly SpringGraphServed[]): string =>
      contentOf(emit({ subgraph: true, served }), "/GraphqlTest.java");
    const both = testOf([
      open(WRITTEN),
      open(resourceOf("Order", { operations: ["list", "create"] })),
    ]);
    const unread = testOf([open(resourceOf("Order", { operations: ["list", "create"] }))]);
    const unmade = testOf([OPEN]);

    expect(both).toMatch(/List\.of\(201, 201, 201\),\s+"Note"\)/);
    expect(both).toMatch(/List\.of\(201, 201, 201\),\s+""\)/);
    expect(both).toContain("void answersAGatewayAsTheRouteDoes(");
    [both, unread, unmade].forEach((source) => {
      expect(source).toContain("void answersItsSchemaToAnybody(");
      const imported = [...source.matchAll(/^import (?:static )?[\w.]+\.(\w+);$/gm)].map(
        ([, name = ""]) => name,
      );

      expect(
        imported.filter(
          (name) => (source.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length < 2,
        ),
      ).toEqual([]);
    });
    // Nothing to ask it of is no test, which would be one that fails for having no case.
    [unread, unmade].forEach((source) => expect(source).not.toContain("entities()"));
  });
});

describe("the test of where it is mounted", () => {
  const mount = (input: Partial<SpringGraphInput> = {}): string =>
    contentOf(emit(input), "src/test/java/com/example/shop/GraphqlTest.java");
  /** Each resource it asks for, as its arguments. */
  const asked = (source: string): readonly string[] =>
    [...source.matchAll(/new Asked\(([^;]*?\))\)/g)].map(([, given = ""]) =>
      given.replace(/\s+/g, " ").trim(),
    );
  const WRITTEN = resourceOf("Note", { operations: ["list", "read", "create"] });

  it("sends the example over GraphQL and by the route, for every resource that can be made and counted", () => {
    const source = mount({
      served: [open(WRITTEN), open(resourceOf("Order", { operations: ["list", "create"] }))],
    });

    expect(asked(source)).toEqual([
      '"notes", "notes", "NoteInput", "createNote", "id", "notes", true, List.of(201, 201, 201)',
      '"orders", "orders", "OrderInput", "createOrder", "id", "orders", true, List.of(201, 201, 201)',
    ]);
    expect(source).toContain("void answersAsTheRoutesDo(");
  });

  // By the grants the routes have: nobody, somebody, and somebody with every role.
  it.each<readonly [string, SpringGraphServed["access"], string, string]>([
    ["signed-in", { access: { create: { kind: "signed-in" } } }, "401, 201, 201", ""],
    [
      "for a role",
      { access: { create: { kind: "roles", roles: ["clerk"] } } },
      "401, 403, 201",
      '"clerk"',
    ],
    ["said by nobody", { access: { read: { kind: "signed-in" } } }, "401, 403, 403", ""],
  ])("says what a create %s is answered", (_, access, answers, role) => {
    const source = mount({ served: [{ resource: WRITTEN, access, records: undefined }] });

    expect(asked(source).join()).toContain(`true, List.of(${answers})`);
    expect(/ROLES = \{([^}]*)\}/.exec(source)?.[1]?.trim()).toBe(role);
  });

  // Whose a record is, is a rule the route alone is asked about here.
  it("leaves what a rule about the record decides to the route", () => {
    const access = {
      access: { read: { kind: "signed-in" }, create: { kind: "signed-in" } },
    } as const;

    expect(
      asked(mount({ served: [{ resource: WRITTEN, access, records: THEIRS }] })).join(),
    ).toContain("false, List.of(401, 0, 0)");
  });

  // The example points at a record there is none of, and the route says so.
  it("leaves what a field that points at another record is answered to the route", () => {
    const pointing: Resource = {
      ...WRITTEN,
      references: [{ field: "note", to: resourceOf("Order") }],
    };

    expect(asked(mount({ served: [open(pointing)] })).join()).toContain("true, List.of(0, 0, 0)");
  });

  it("asks the address alone where nothing can be made, and imports nothing it does not use", () => {
    const source = mount();

    expect(asked(source)).toEqual([]);
    expect(source).not.toContain("record Asked(");
    expect(source).toContain("void isRefusedToAnotherSiteAsAnyAddressIs(");
    [source, mount({ served: [open(WRITTEN)] })].forEach((each) => {
      const imported = [...each.matchAll(/^import (?:static )?[\w.]+\.(\w+);$/gm)].map(
        ([, name = ""]) => name,
      );

      expect(imported.length).toBeGreaterThan(20);
      expect(
        imported.filter((name) => (each.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length < 2),
      ).toEqual([]);
      expect(each).not.toMatch(/%[A-Z]+%/);
      expect(each.split("\n").filter((line) => line.length > 100)).toEqual([]);
    });
  });
});

describe("a project without it", () => {
  it("has neither the library nor a class that needs it", () => {
    const build = (graphql?: boolean): string =>
      emitSpringBuild({
        name: "shop",
        basePackage: "shop",
        ...(graphql === undefined ? {} : { graphql }),
      }).files.find(({ path }) => path === "build.gradle")?.content ?? "";

    // No version of its own: the platform Spring Boot is tested with says it.
    expect(build(true)).toContain("    implementation 'com.graphql-java:graphql-java'\n");
    expect(build()).not.toContain("graphql");
    expect(build(false)).toBe(build());
    expect(
      emitSpringKit({ basePackage: "shop" }).files.filter(({ path, content }) =>
        /Graph|graphql/.test(`${path}${content.replaceAll("import java", "")}`),
      ),
    ).toEqual([]);
  });

  // A resource's own class of one of these names would stand for the kit's.
  it("leaves no name of its classes for a resource to take", () => {
    const names = emit({ subgraph: true })
      .files.filter(({ path }) => path.startsWith("src/main/java/"))
      .map(({ path }) => path.split("/").at(-1)?.replace(".java", ""));

    expect(names.length).toBeGreaterThan(8);
    expect(KIT_CLASSES).toEqual(expect.arrayContaining(names));
  });
});
