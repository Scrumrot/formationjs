import type { Resource, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm } from "@formationjs/resource";
import { GRAPH_LIMITS, graphSchemaOf, graphSchemaText } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { SpringGraphInput, SpringGraphOutput } from "./index.js";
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

const emit = (input: Partial<SpringGraphInput> = {}): SpringGraphOutput =>
  emitSpringGraph({ basePackage: "com.example.shop", served: [{ resource: NOTE }], ...input });

const contentOf = (output: SpringGraphOutput, end: string): string => {
  const found = output.files.find((file) => file.path.endsWith(end));

  if (found === undefined) throw new Error(`no ${end} among ${output.files.length} files`);
  return found.content;
};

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

    expect(served).toContain('Map.entry("note", "Note")');
    expect(served).toContain('Map.entry("notes", "Note")');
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
    }).toEqual({
      document: GRAPH_LIMITS.document,
      depth: GRAPH_LIMITS.depth,
      calls: GRAPH_LIMITS.calls,
      lists: GRAPH_LIMITS.lists,
      cost: GRAPH_LIMITS.cost,
    });
  });

  it.each<readonly [string, Partial<SpringGraphInput>, RegExp]>([
    ["nothing to answer for", { served: [] }, /There is no resource for GraphQL to answer for/],
    [
      "a write",
      { served: [{ resource: resourceOf("Note", { operations: ["list", "read", "delete"] }) }] },
      /writes nothing yet: "Note" was given with "delete" besides/,
    ],
    [
      "an access rule",
      { served: [{ resource: NOTE, access: { access: { read: { kind: "signed-in" } } } }] },
      /does not ask who is calling yet, and "Note" has access rules/,
    ],
    [
      "a rule that is open to everybody for one operation and closed for the other",
      { served: [{ resource: NOTE, access: { access: { read: { kind: "anyone" } } } }] },
      /"Note" has access rules/,
    ],
    [
      "records that are some callers'",
      { served: [{ resource: NOTE, records: EVERY_RECORD }] },
      /gives every caller the same records, and "Note" states "records"/,
    ],
    [
      "reads that are put on record",
      { audited: "reads-and-writes" },
      /does not put its reads on record/,
    ],
    [
      "a resource at its own address",
      { served: [{ resource: resourceOf("Graph", { plural: "graphql" }) }] },
      /"Graph" has its routes at \/graphql/,
    ],
    ["a package that is none", { basePackage: "../etc" }, /package/],
  ])("writes nothing for %s, and says so", (_, input, said) => {
    const { files, diagnostics } = emit(input);

    expect(files).toEqual([]);
    expect(diagnostics.map(({ severity }) => severity)).toContain("error");
    expect(diagnostics.map(({ message }) => message).join("\n")).toMatch(said);
  });

  it("takes a resource whose every operation is open, and a project that records its writes", () => {
    const { files, diagnostics } = emit({
      served: [
        {
          resource: NOTE,
          access: { access: { list: { kind: "anyone" }, read: { kind: "anyone" } } },
        },
      ],
      audited: "writes",
    });

    expect(files.length).toBeGreaterThan(12);
    expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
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
