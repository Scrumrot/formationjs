import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Access, Resource, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm, targetFromForm } from "@formationjs/resource";
import {
  GRAPH_LIMITS,
  graphFederationText,
  graphSchemaOf,
  graphSchemaText,
} from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { AxumGraphInput, AxumGraphOutput, AxumGraphServed } from "./index.js";
import { emitAxumGraph, emitAxumResource } from "./index.js";

// What is written for GraphQL on axum and what is refused, as text. What the
// written service answers is held to the TypeScript one's answers where there
// is a Rust compiler to build it: `examples/golden-rust/spec/graphql.test.ts`,
// `graphql-callers.test.ts` beside it for who is calling and the record, and
// `graphql-writes.test.ts` for what is stored. What a subgraph answers is asked by
// `subgraph.test.ts`.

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

/** With every operation there is, which is what a resource has where nothing is said. */
const written = ({ name, fields }: Entry): Entry => ({ name, fields, options: {} });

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

/** The module a graph that writes puts what it is asked on record with. */
const RECORD: Partial<AxumGraphInput> = { audit: { from: "crate::app" } };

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

  it("hold the schema of a graph that writes, to the character, with a version on what can be changed", () => {
    const entries = [written(TEAM), MEMBER];
    const outcome = graphSchemaOf(resourcesOf(entries));

    if (outcome.kind === "failed") throw new Error("the schema did not derive");

    const schema = graphSchemaText(outcome.value);
    const output = emit(entries, RECORD);

    expect(output.diagnostics).toEqual([]);
    expect(file(output, "schema.rs")).toContain(`: &str = r#"${schema}"#;\n`);
    expect(schema).toMatch(/type Mutation \{[\s\S]*createTeam[\s\S]*deleteTeam/);
    expect(schema).not.toMatch(/createMember/);
    expect(file(output, "graph.rs")).toContain('const VERSIONED: &[&str] = &["Team"];');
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
    // Nothing is counted that cannot be asked for.
    expect(graph).not.toMatch(/MAX_WRITES|MAX_MATCH/);

    const writes = file(emit([written(TEAM)], RECORD), "graph.rs");

    expect(writes).toContain(`pub const MAX_WRITES: usize = ${GRAPH_LIMITS.writes};`);
    expect(writes.replaceAll("_", "")).toContain(
      `pub const MAXMATCH: usize = ${GRAPH_LIMITS.match};`.replaceAll("_", ""),
    );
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

const signedIn = (from: string): Partial<AxumGraphServed> => ({
  access: { from, challenge: "Bearer", access: { read: { kind: "signed-in" } } },
});

describe("who is calling, and what is put on record", () => {
  // A team asks who is calling, and a member does not.
  const over = (more: Partial<AxumGraphInput> = {}): AxumGraphOutput =>
    emitAxumGraph({
      served: servedOf([TEAM, MEMBER]).map((one) =>
        one.resource.name === "Team" ? { ...one, ...signedIn("crate::app") } : one,
      ),
      ...more,
    });
  const kept: Partial<AxumGraphInput> = {
    audited: "reads-and-writes",
    audit: { from: "crate::app" },
  };

  it("are written where there is a use for either, and nowhere else", () => {
    const [neither, who, record, both] = [emit([TEAM]), over(), emit([TEAM], kept), over(kept)].map(
      (output) => {
        expect(output.diagnostics).toEqual([]);

        return file(output, "graph.rs") + file(output, "routes.rs");
      },
    );

    [neither, record].forEach((source) => {
      expect(source).not.toMatch(/Caller|Identify|GUARDED|WWW_AUTHENTICATE/);
    });
    [neither, who].forEach((source) => {
      expect(source).not.toMatch(/Audit|Arrived|ROOTS|x-request-id/);
    });
    [who, both].forEach((source) => {
      expect(source).toContain("pub fn graph_routes<I: Identify>(graph: Graph, identify: I)");
    });
    [record, both].forEach((source) => {
      expect(source).toContain("naming(&arrived, response)");
    });
    expect(who).toContain("use crate::app::{Caller};");
    expect(both).toContain(
      "use crate::app::{Arrived, Audit, AuditEntry, AuditError, AuditOperation, Caller};",
    );
  });

  it("hand the caller to the handlers that take one, and leave each its own rule", () => {
    const graph = file(over(kept), "graph.rs");

    expect(graph).toContain("handlers::read(&by.caller, &*repository, &key).await;");
    expect(graph).toContain("handlers::list(&by.caller, &*repository, &query, None).await;");
    expect(graph).toContain("handlers::read(&*repository, &key).await;");
    expect(graph).toContain('const GUARDED: &[&str] = &[\n"Team",\n];');
    // No rule is written here, nor a role: who may is asked of the handler.
    expect(graph).not.toMatch(/Grant|MAY_|signed/i);
  });

  it("put each read on record by the function the resource's routes do, and by no other way", () => {
    const graph = file(over(kept), "graph.rs");

    expect(graph.match(/handlers::(read|list)\(/g)).toHaveLength(4);
    expect(graph.match(/handlers::recorded\(/g)).toHaveLength(4);
    expect(graph).toContain(
      "handlers::recorded(&audit, AuditOperation::Read, &by.caller, Some(&key), &by.arrived, answer).await?;",
    );
    expect(graph).toContain(
      "handlers::recorded(&audit, AuditOperation::List, None, &by.arrived, answer).await?;",
    );
    expect(graph).toContain(
      'const ROOTS: &[(&str, AuditOperation, &str)] = &[\n("team", AuditOperation::Read, "Team"),\n("teams", AuditOperation::List, "Team"),',
    );
    expect(graph).toContain('const SLUGS: &[(&str, &str)] = &[\n("Team", "teams"),');
  });

  it("read a request's headers by the very lines a resource's routes read them by", () => {
    const [resource] = resourcesOf([{ ...TEAM, options: {} }]);
    const routes =
      emitAxumResource({
        resource: resource as Resource,
        schemaOrigin: "generated",
        audited: "reads-and-writes",
        audit: { from: "crate::app" },
        ...signedIn("crate::app"),
      } as Parameters<typeof emitAxumResource>[0]).files.find(({ path }) => path === "routes.rs")
        ?.content ?? "";
    const graphs = file(over(kept), "routes.rs");
    const reading = (source: string, name: string): string => {
      const at = source.indexOf(`fn ${name}(`);

      return at < 0 ? "" : source.slice(at, source.indexOf("\n}\n", at));
    };

    ["sent_once", "arrived_of", "naming"].forEach((name) => {
      expect(reading(graphs, name).length).toBeGreaterThan(80);
      expect([name, reading(graphs, name)]).toEqual([name, reading(routes, name)]);
    });
  });
});

describe("what a mutation asks", () => {
  const graphOf = (entry: Entry, more: Partial<AxumGraphServed> = {}): string => {
    const output = emitAxumGraph({
      served: servedOf([entry]).map((one) => ({ ...one, ...more })),
      ...RECORD,
    });

    expect(output.diagnostics).toEqual([]);

    return file(output, "graph.rs");
  };

  it("is the handler the resource's own route asks, with the caller and the version", () => {
    const [open, asks] = [graphOf(written(TEAM)), graphOf(written(TEAM), signedIn("crate::app"))];

    expect(open).toContain("handlers::create(&*repository, body).await;");
    expect(open).toContain(
      "handlers::update(&*repository, &handed.key, body, handed.if_match.as_deref()).await;",
    );
    expect(open).toContain(
      "handlers::revise(&*repository, &handed.key, body, handed.if_match.as_deref()).await;",
    );
    expect(open).toContain(
      "handlers::remove(&*repository, &handed.key, handed.if_match.as_deref()).await;",
    );
    expect(asks.match(/handlers::(create|update|revise|remove)\(&by\.caller, /g)).toHaveLength(4);
    // By no other way: a repository is only ever handed on.
    expect(open).not.toMatch(/repository\.(create|update|revise|remove)/);
  });

  it("goes on record in every project, and what only reads does not where reads are not kept", () => {
    const graph = graphOf(written(TEAM), signedIn("crate::app"));

    expect(graph.match(/handlers::recorded\(/g)).toHaveLength(4);
    ["Create, &by.caller, None", "Update, &by.caller, Some(&handed.key)"].forEach((entry) => {
      expect(graph).toContain(`handlers::recorded(&audit, AuditOperation::${entry}, &by.arrived`);
    });
    // Neither is a word the project's own app module then has.
    expect(graph).not.toMatch(/AuditOperation::(Read|List)|ROOTS/);
    expect(graph).toContain(
      'const WRITES: &[(&str, AuditOperation, &str)] = &[\n("createTeam", AuditOperation::Create, "Team"),\n("replaceTeam", AuditOperation::Update, "Team"),\n("reviseTeam", AuditOperation::Revise, "Team"),\n("deleteTeam", AuditOperation::Remove, "Team"),\n];',
    );
  });

  it("is only what the resource can do", () => {
    const graph = graphOf({ ...TEAM, options: { operations: ["list", "create"] } });

    expect(graph).toContain('("createTeam", {');
    expect(graph).not.toMatch(/replaceTeam|reviseTeam|deleteTeam|MAX_MATCH|if_match/);
  });
});

describe("a subgraph", () => {
  const LISTED: ResourceOptions = { operations: ["list"] };
  const KEPT: Partial<AxumGraphInput> = { ...RECORD, audited: "reads-and-writes" };
  const source = (output: AxumGraphOutput): string => {
    expect(output.diagnostics).toEqual([]);

    return file(output, "graph.rs");
  };
  /** Every word only a subgraph has, in the schema or in what answers. */
  const ONLY =
    /_entities|_service|_Any|_Entity|FEDERATION|ENTITIES|MAX_NAME|represent|gateway|@key/i;

  it("holds the schema the TypeScript one has, and apart from it what the specification adds", () => {
    const entries = [written(TEAM), MEMBER];
    const outcome = graphSchemaOf(resourcesOf(entries), { subgraph: true });

    if (outcome.kind === "failed") throw new Error("the schema did not derive");

    const schema = file(emit(entries, { ...RECORD, subgraph: true }), "schema.rs");

    expect(graphSchemaText(outcome.value)).toContain('type Team @key(fields: "id") {');
    expect(schema).toContain(graphSchemaText(outcome.value));
    expect(graphFederationText(outcome.value)).toContain("union _Entity = Team | Member");
    expect(schema).toContain(graphFederationText(outcome.value));
  });

  // What the committed graphs are held to byte for byte by the run that writes the
  // examples again. Here it is every shape of one: nothing of a subgraph is in it.
  it("is asked for by name: a graph is what it was, whatever it is of", () => {
    const shapes: readonly (readonly [readonly Entry[], Partial<AxumGraphInput>])[] = [
      [[TEAM], {}],
      [[TEAM, MEMBER], KEPT],
      [[written(TEAM), written(MEMBER)], RECORD],
      [[written(TEAM), written(MEMBER)], KEPT],
      [[{ ...TEAM, options: LISTED }], {}],
    ];

    shapes.forEach(([entries, more]) => {
      const graph = emit(entries, more);
      const joined = emit(entries, { ...more, subgraph: true });

      expect(graph.files).toHaveLength(4);
      expect(emit(entries, { ...more, subgraph: false })).toEqual(graph);
      graph.files.forEach(({ content }) => expect(content).not.toMatch(ONLY));
      // And the other two files know nothing of it.
      expect(joined.files.map(({ path }) => path)).toEqual(graph.files.map(({ path }) => path));
      ["mod.rs", "routes.rs"].forEach((path) => expect(file(joined, path)).toBe(file(graph, path)));
      expect(file(joined, "graph.rs")).toMatch(ONLY);
    });
  });

  it("is asked for the record of each type that is read by its key, and for no other", () => {
    const graph = source(
      emit([TEAM, { ...MEMBER, options: LISTED }, { ...MEMBER, name: "Guest" }], {
        subgraph: true,
      }),
    );

    expect(graph).toContain(
      'const ENTITIES: &[(&str, &str)] = &[\n("Team", "id"),\n("Guest", "id"),\n];',
    );
    // By the field's own way to a handler, and by no other.
    expect(graph.match(/handlers::read\(/g)).toHaveLength(2);
  });

  // Where reads are on record, what a request names is gone through for that, and who
  // is calling is asked where any of it asks. Where they are not, this is all there is.
  it("has who is calling asked for a record that asks, in a project that keeps no reads too", () => {
    const over = (more: Partial<AxumGraphInput>): string =>
      source(
        emitAxumGraph({
          served: servedOf([TEAM, MEMBER]).map((one) =>
            one.resource.name === "Team" ? { ...one, ...signedIn("crate::app") } : one,
          ),
          subgraph: true,
          ...more,
        }),
      );

    [over({}), over(KEPT)].forEach((graph) => {
      expect(graph).toContain("asks: counts.keys().any(|of| guarded(of)),");
      expect(graph).toContain("self.sum.asks |= self.lists[list].asks;");
      expect(graph).toContain("handlers::read(&by.caller, &*repository, &key).await");
    });
    expect(source(emit([TEAM], { subgraph: true }))).not.toMatch(/guarded|asks \|=/);
  });

  it("holds a name to the length the TypeScript service does", () => {
    expect(source(emit([TEAM], { subgraph: true }))).toContain(
      `pub const MAX_NAME: usize = ${GRAPH_LIMITS.name};`,
    );
  });

  it("with nothing that is read by a key answers its schema, and has no record to be asked for", () => {
    const graph = source(emit([{ ...TEAM, options: LISTED }], { ...KEPT, subgraph: true }));

    expect(graph).toContain("_service");
    expect(graph).not.toMatch(/_entities|_Any|ENTITIES|representation/i);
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

  it("what no Rust service holds a write to, and not of a resource that is only read", () => {
    const words: FieldShape = {
      kind: "enum",

      options: ["open", "done"].map((value) => ({ value, label: value })),
    };
    const entries: readonly (readonly [FieldNode, string])[] = [
      [
        {
          ...field("state", words),
          defaultValue: "open",
          moves: [{ from: "open", to: "done" }],
        },
        'holds no state to its moves, and "state" of "Team"',
      ],
      [
        { ...field("author", text), readOnly: true, caller: "creator" },
        'fills no field with who is calling, and "Team" has "author"',
      ],
      [
        { ...field("serial", text), readOnly: true },
        'creates no record with a field only the app can fill, and "Team" has "serial"',
      ],
    ];

    entries.forEach(([one, said]) => {
      const entry = { name: "Team", fields: [field("name", text), one] };

      expect(refusals(emit([{ ...entry, options: {} }], RECORD))).toContain(said);
      expect(emit([entry]).files).toHaveLength(4);
    });
  });

  it("a graph with nothing to ask, and not one over what can only be listed or only be read", () => {
    expect(refusals(emit([{ ...TEAM, options: { operations: ["create"] } }], RECORD))).toContain(
      "nothing to ask for",
    );
    // One that can only be written stands beside one that can be read.
    expect(
      file(emit([{ ...TEAM, options: { operations: ["create"] } }, MEMBER], RECORD), "graph.rs"),
    ).toContain('("createTeam", {');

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

  it("callers of two kinds, and not a resource beside them whose rules leave it open", () => {
    const [team, member] = servedOf([TEAM, MEMBER]) as [AxumGraphServed, AxumGraphServed];
    const open: Access = { read: { kind: "anyone" } };
    const alone = { from: "crate::members::handlers", challenge: "Bearer", access: open };

    expect(
      refusals(
        emitAxumGraph({
          served: [
            { ...team, ...signedIn("crate::teams::handlers") },
            { ...member, ...signedIn("crate::members::handlers") },
          ],
        }),
      ),
    ).toContain('in more than one module ("crate::teams::handlers", "crate::members::handlers")');
    expect(
      refusals(
        emitAxumGraph({
          served: [{ ...team, ...signedIn("crate::callers") }],
          audited: "reads-and-writes",
          audit: { from: "crate::app" },
        }),
      ),
    ).toContain("more than one module");
    expect(
      emitAxumGraph({
        served: [
          { ...team, ...signedIn("crate::app") },
          { ...member, access: alone },
        ],
      }).files,
    ).toHaveLength(4);
  });

  it("records that are not every caller's", () => {
    expect(refusals(withOne({ records: EVERY_RECORD }))).toContain('"Team" states "records"');
  });

  it("what goes on record with nowhere said to put it, and not writes where there are none", () => {
    expect(refusals(emit([written(TEAM)]))).toContain("A mutation goes on record");
    expect(refusals(emit([TEAM], { audited: "reads-and-writes" }))).toContain(
      "nothing says where an entry is declared",
    );
    expect(emit([TEAM], { audited: "writes" }).files).toHaveLength(4);
  });

  it("no resource at all", () => {
    // In the words a TypeScript project hears, and under the same code.
    const { files, diagnostics, mount } = emit([]);

    expect([files, mount]).toEqual([[], undefined]);
    expect(diagnostics.map(({ code }) => code)).toEqual(["graphql/nothing-to-ask"]);
  });

  it("what the schema itself cannot be made of, in the schema's words", () => {
    const output = emit([{ ...TEAM, name: "Query" }]);

    expect(refusals(output)).toContain("Query");
    expect(output.diagnostics[0]?.code).toMatch(/^graphql\//);
  });
});
