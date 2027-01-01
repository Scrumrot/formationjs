import type { RecordScopes, Resource, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm } from "@formationjs/resource";
import { GRAPH_LIMITS, graphSchemaOf, graphSchemaText } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { SpringGraphInput, SpringGraphOutput, SpringGraphServed } from "./index.js";
import { emitSpringBuild, emitSpringGraph, emitSpringKit, KIT_CLASSES } from "./index.js";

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
        expect(path).toMatch(/^src\/(main|test)\/java\/com\/example\/shop\/kit\/Graph\w*\.java$/);
        expect(content, path).toContain("package com.example.shop.kit;\n");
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
    ["nothing to answer for", { served: [] }, /There is no resource for GraphQL to answer for/],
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
    expect(files).toEqual(emit().files);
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
    const names = emit()
      .files.filter(({ path }) => path.startsWith("src/main/java/"))
      .map(({ path }) => path.split("/").at(-1)?.replace(".java", ""));

    expect(names.length).toBeGreaterThan(8);
    expect(KIT_CLASSES).toEqual(expect.arrayContaining(names));
  });
});
