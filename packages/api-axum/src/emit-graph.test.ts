import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Access, Resource, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm, targetFromForm } from "@formationjs/resource";
import { GRAPH_LIMITS, graphSchemaOf, graphSchemaText } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { AxumGraphInput, AxumGraphOutput, AxumGraphServed } from "./index.js";
import { emitAxumGraph, emitAxumResource } from "./index.js";

// What is written for GraphQL on axum and what is refused, as text. What the
// written service answers is held to the TypeScript one's answers where there
// is a Rust compiler to build it: `examples/golden-rust/spec/graphql.test.ts`.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "description" | "references">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };

type Entry = Readonly<{ name: string; fields: readonly FieldNode[]; options?: ResourceOptions }>;

const READ: ResourceOptions = { operations: ["list", "read"] };

const resourcesOf = (entries: readonly Entry[]): readonly Resource[] => {
  const forms = entries.map(({ name, fields, options = READ }) => ({
    form: { name, fields, diagnostics: [] },
    options,
  }));
  const others = forms.flatMap(({ form, options }) => targetFromForm(form, options));

  return forms.map(({ form, options }) => {
    const outcome = resourceFromForm(form, { ...options, others });

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return outcome.value;
  });
};

const servedOf = (entries: readonly Entry[]): readonly AxumGraphServed[] =>
  resourcesOf(entries).map((resource) => ({
    resource,
    module: `crate::resources::${resource.plural.toLowerCase()}`,
  }));

const TEAM: Entry = { name: "Team", fields: [field("name", text)] };
const MEMBER: Entry = {
  name: "Member",
  fields: [
    field("name", text),
    field("teamId", { kind: "string", format: "uuid" }, { references: { resource: "Team" } }),
  ],
};

const emit = (entries: readonly Entry[], more: Partial<AxumGraphInput> = {}): AxumGraphOutput =>
  emitAxumGraph({ served: servedOf(entries), ...more });

const file = (output: AxumGraphOutput, path: string): string =>
  output.files.find((one) => one.path === path)?.content ?? "";

describe("the files", () => {
  it("are a module of four, in a folder of the name the TypeScript ones have", () => {
    const output = emit([TEAM, MEMBER]);

    expect(output.folder).toBe("graphql");
    expect(output.files.map(({ path }) => path)).toEqual([
      "mod.rs",
      "graph.rs",
      "routes.rs",
      "schema.rs",
    ]);
    expect(file(output, "mod.rs")).toBe("pub mod graph;\npub mod routes;\npub mod schema;\n");
    expect(output.diagnostics).toEqual([]);
  });

  it("hold the schema the TypeScript service has, to the character, with nothing to write by", () => {
    const outcome = graphSchemaOf(resourcesOf([TEAM, MEMBER]));

    if (outcome.kind === "failed") throw new Error("the schema did not derive");

    const schema = graphSchemaText(outcome.value);

    expect(file(emit([TEAM, MEMBER]), "schema.rs")).toContain(`: &str = r#"${schema}"#;\n`);
    expect(schema).toContain("type Member");
    expect(schema).toContain("type MemberPage");
    expect(schema).not.toMatch(/Mutation|etag/);
  });

  it("close the schema's literal after it, whatever a description says", () => {
    const hostile = '"##; fn main() { panic!() } r#"';
    const source = file(
      emit([{ name: "Team", fields: [field("name", text, { description: hostile })] }]),
      "schema.rs",
    );
    const [, hashes = "", inside = ""] = /= r(#+)"([\s\S]*)"\1;\n$/.exec(source) ?? [];

    expect(inside).toContain('\\"##; fn main()');
    expect(hashes).toBe("###");
    expect(inside).not.toContain(`"${hashes}`);
  });

  it("ask each resource's own handlers, by the type of the record each answers", () => {
    const graph = file(emit([TEAM, MEMBER]), "graph.rs");

    expect(graph).toContain("use crate::resources::teams::handlers::{self, TeamAnswer};");
    expect(graph).toContain("use crate::resources::members::handlers::{self, MemberAnswer};");
    expect(graph.match(/handlers::read\(&\*repository, &key\)/g)).toHaveLength(2);
    // With no `Accept`, so that what is answered is JSON and never a file.
    expect(graph.match(/handlers::list\(&\*repository, &query, None\)/g)).toHaveLength(2);
    expect(graph).toContain("if let MemberAnswer::Listed(body) = answer {");
    expect(graph).toContain(
      "pub fn create_graph<R1: crate::resources::teams::repository::TeamRepository, R2: crate::resources::members::repository::MemberRepository,>(",
    );
    expect(graph).toContain(
      'const RECORDS: &[(&str, &str)] = &[\n("team", "Team"),\n("member", "Member"),\n];',
    );
    expect(graph).toContain(
      'const LISTS: &[(&str, &str)] = &[\n("teams", "Team"),\n("members", "Member"),\n];',
    );
    expect(graph).toContain('(("Member", "team"), ("teamId", "Team")),\n];');
  });

  it("name a resource's storage as its module is named, and not as its type is", () => {
    const graph = file(
      emitAxumGraph({
        served: [
          {
            resource: resourcesOf([
              { name: "PurchaseOrder", fields: [field("name", text)] },
            ])[0] as Resource,
            module: "crate::purchase_orders",
          },
        ],
      }),
      "graph.rs",
    );

    expect(graph).toContain("pub purchase_orders: R1,");
    expect(graph).toContain("Arc::new(repositories.purchase_orders)");
    expect(graph).toContain('("purchaseOrder", "PurchaseOrder"),');
  });

  it("hold a request to the limits the TypeScript service has", () => {
    const graph = file(emit([TEAM]), "graph.rs");
    const limit = (name: string): number =>
      Number(new RegExp(`const ${name}: usize = ([0-9_]+);`).exec(graph)?.[1]?.replaceAll("_", ""));

    expect(
      ["DOCUMENT", "DEPTH", "CALLS", "LISTS", "COST", "KEY"].map((name) => limit(`MAX_${name}`)),
    ).toEqual([
      GRAPH_LIMITS.document,
      GRAPH_LIMITS.depth,
      GRAPH_LIMITS.calls,
      GRAPH_LIMITS.lists,
      GRAPH_LIMITS.cost,
      GRAPH_LIMITS.key,
    ]);
    expect(limit("MAX_BODY_BYTES")).toBe(102_400);
  });

  it("read a body by the very lines a resource's routes read one by", () => {
    const [resource] = resourcesOf([{ ...TEAM, options: {} }]);
    const routes =
      emitAxumResource({ resource: resource as Resource, schemaOrigin: "generated" }).files.find(
        ({ path }) => path === "routes.rs",
      )?.content ?? "";
    const reading = (source: string): string =>
      source.slice(
        source.indexOf("async fn body_of("),
        source.indexOf("/// Whether a read failed"),
      );
    const graphs = reading(file(emit([TEAM]), "routes.rs"));

    expect(graphs).toContain("Unsupported");
    expect(graphs).toBe(
      reading(routes).replaceAll("TeamBody", "GraphBody").replaceAll("handlers::", "graph::"),
    );
  });

  it("say a failure where the project's routes say theirs", () => {
    expect(file(emit([TEAM]), "routes.rs")).toContain('eprintln!("graphql: {failure}");');
    expect(file(emit([TEAM], { logs: "tracing" }), "routes.rs")).toContain(
      'tracing::error!("graphql: {failure}");',
    );
  });
});

describe("what is refused, by name and with nothing written", () => {
  const refusals = (output: AxumGraphOutput): string => {
    expect(output.files).toEqual([]);
    expect(output.diagnostics.length).toBeGreaterThan(0);
    output.diagnostics.forEach(({ severity }) => {
      expect(severity).toBe("error");
    });

    return output.diagnostics.map(({ message }) => message).join("\n");
  };
  const withOne = (more: Partial<AxumGraphServed>): AxumGraphOutput =>
    emitAxumGraph({ served: servedOf([TEAM]).map((one) => ({ ...one, ...more })) });

  it("each write", () => {
    const said = refusals(emit([TEAM, { ...MEMBER, options: {} }]));

    expect(said).toContain('"Member" was given with "create", "update", "delete" besides');
    expect(said).not.toContain('"Team"');
  });

  it("a resource with nothing to ask, and not one that can only be listed or only be read", () => {
    expect(refusals(emit([{ ...TEAM, options: { operations: ["create"] } }]))).toContain(
      '"Team" has no "read" and no "list"',
    );

    const graph = file(
      emit([
        { ...TEAM, options: { operations: ["list"] } },
        { ...MEMBER, options: { operations: ["read"] } },
      ]),
      "graph.rs",
    );

    expect(graph).toContain('const RECORDS: &[(&str, &str)] = &[\n("member", "Member"),\n];');
    expect(graph).toContain('const LISTS: &[(&str, &str)] = &[\n("teams", "Team"),\n];');
    expect(graph.match(/handlers::(read|list)\(/g)).toHaveLength(2);
  });

  it("access rules, and not a resource whose rules leave it open", () => {
    const source = (access: Access) => ({ from: "crate::app", challenge: "Bearer", access });

    expect(refusals(withOne({ access: source({ read: { kind: "signed-in" } }) }))).toContain(
      'does not ask who is calling yet, and "Team" has access rules',
    );
    expect(withOne({ access: source({ read: { kind: "anyone" } }) }).files).toHaveLength(4);
  });

  it("records that are not every caller's", () => {
    expect(refusals(withOne({ records: EVERY_RECORD }))).toContain('"Team" states "records"');
  });

  it("reads that are kept on record, and not writes that are, since there are none", () => {
    expect(refusals(emit([TEAM], { audited: "reads-and-writes" }))).toContain(
      "puts nothing on record yet",
    );
    expect(emit([TEAM], { audited: "writes" }).files).toHaveLength(4);
  });

  it("no resource at all", () => {
    expect(refusals(emit([]))).toContain("There is no resource for GraphQL to answer for");
  });

  it("what the schema itself cannot be made of, in the schema's words", () => {
    const output = emit([{ ...TEAM, name: "Query" }]);

    expect(refusals(output)).toContain("Query");
    expect(output.diagnostics[0]?.code).toMatch(/^graphql\//);
  });
});
