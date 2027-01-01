import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Audited, Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm, targetFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { GraphInput } from "./emit-graph.js";
import {
  GRAPH_DEPENDENCY,
  GRAPH_LIMITS,
  emitGraph,
  emitGraphSchema,
  graphIdentifies,
  graphRecords,
} from "./emit-graph.js";
import { graphSchemaOf, graphSchemaText } from "./emit-graphql-schema.js";
import { CSV_LIMIT, MAX_BODY_BYTES, MAX_LIMIT, emitHandlers } from "./emit-handlers.js";
import { serverNames } from "./names.js";

// What the graph's modules are written as, for projects built by hand: which
// handlers a module asks and what it hands them, by what a project is. That
// the modules compile and answer as they should is asked of three projects
// that run (`examples/golden-api/src/graphql.test.ts`), and of projects made
// at random (`laws/surfaces.test.ts`).

type Extra = Partial<Pick<FieldNode, "optional" | "nullable" | "description" | "references">>;

const field = (name: string, shape: FieldShape, extra: Extra = {}): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };

type Stated = Readonly<{
  name: string;
  fields: readonly FieldNode[];
  options?: ResourceOptions;
  guarded?: boolean;
}>;

/**
 * What a resource is held to where a case says nothing of it: reads. What a
 * write adds to a module is asked of the resources that name their writes.
 */
const READS: ResourceOptions = { operations: ["list", "read"] };

/** A project of these resources, as whatever writes the modules is told of it. */
const project = (stated: readonly Stated[], audited?: Audited, subgraph = false): GraphInput => {
  const forms = stated.map(({ name, fields, options }) => ({
    form: { name, fields, diagnostics: [] },
    options: { ...READS, ...options },
  }));
  const others = forms.flatMap(({ form, options }) => targetFromForm(form, options));
  const resources = forms.map(({ form, options }): Resource => {
    const outcome = resourceFromForm(form, { ...options, others });

    if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

    return outcome.value;
  });
  const schema = graphSchemaOf(resources, { subgraph });

  if (schema.kind === "failed") throw new Error(JSON.stringify(schema.diagnostics));

  return {
    schema: schema.value,
    served: resources.map((resource, at) => ({
      resource,
      name: `${resource.name.charAt(0).toLowerCase()}${resource.name.slice(1)}s`,
      handlers: `../${resource.name.toLowerCase()}s/handlers`,
      guarded: stated[at]?.guarded === true,
    })),
    ...(audited === undefined ? {} : { audited }),
    app: "../app",
  };
};

const thread: Stated = { name: "Thread", fields: [field("subject", text)] };
const message: Stated = {
  name: "Message",
  fields: [field("threadId", uuid, { references: { resource: "Thread" } }), field("body", text)],
};

/** The lines of a module that hold some words, each without what indents it. */
const lines = (module: string, words: string): readonly string[] =>
  module
    .split("\n")
    .filter((line) => line.includes(words))
    .map((line) => line.trim());

/** The lines of a module that begin with some words, each without what indents it. */
const starting = (module: string, words: string): readonly string[] =>
  lines(module, words).filter((line) => line.startsWith(words));

describe("the names a request may give the fields of a record", () => {
  it("are a subgraph's alone: any other graph takes none, and is written nothing about them", () => {
    const graph = emitGraph(project([thread, message]));
    const subgraph = emitGraph(project([thread, message], undefined, true));

    expect(lines(subgraph, "MAX_NAME =")).toEqual([
      `export const MAX_NAME = ${GRAPH_LIMITS.name};`,
    ]);
    expect(subgraph).toContain("const misnamed = ");
    expect(graph).not.toMatch(/MAX_NAME|misnamed|Names|kind: "part"/);
    expect(graph).toContain("Asks for a field below Query under another name");
  });

  it("are looked for where a project has no entity too, whose records are only listed", () => {
    const listed = emitGraph(
      project([{ ...thread, options: { operations: ["list"] } }], undefined, true),
    );

    expect(listed).toContain("const misnamed = ");
    // Only the type may have a second name there, since no record has a key to find it by.
    expect(listed).toContain('if (name !== "__typename") return true;');
    expect(listed).not.toContain("ENTITIES");
  });
});

describe("what one request may ask for", () => {
  it("is counted from what a page of a list is on the routes", () => {
    // The largest page and one record each of its records points at, and the
    // most records one request to the routes is handed. Ten lists, which are
    // the costly reads, and a key no longer than a route could be sent one.
    expect(GRAPH_LIMITS).toEqual({
      depth: 12,
      calls: MAX_LIMIT + 1,
      lists: 10,
      writes: 10,
      cost: CSV_LIMIT,
      document: 8_000,
      key: 1_024,
      match: 1_024,
      name: 64,
    });
    expect([MAX_LIMIT, CSV_LIMIT]).toEqual([200, 10_000]);
  });

  it("is written into the module, with the size of a body the routes read", () => {
    const module = emitGraph(project([thread]));

    expect(lines(module, "export const MAX_")).toEqual([
      `export const MAX_BODY_BYTES = ${MAX_BODY_BYTES};`,
      "export const MAX_DOCUMENT = 8_000;",
      "export const MAX_DEPTH = 12;",
      "export const MAX_CALLS = 201;",
      "export const MAX_LISTS = 10;",
      "export const MAX_COST = 10_000;",
      "export const MAX_KEY = 1_024;",
    ]);
  });

  it("is counted in one walk that stops at the limit, and the lists of a request are asked in turn", () => {
    const module = emitGraph(project([thread, message]));

    // One count, handed in and handed back, and nothing visited once it is over.
    expect(
      lines(module, "if (found.cost > MAX_COST || found.deep || found.nested) return found;"),
    ).toHaveLength(1);
    expect(lines(module, "NOTHING,")).toHaveLength(1);
    expect(lines(module, "lists: own.lists + each,")).toHaveLength(1);
    expect(lines(module, ": sum.lists > MAX_LISTS")).toHaveLength(1);
    // Each list waits for the one asked before it.
    expect(lines(module, "turn.last.then(")).toEqual([
      "const answer = turn.last.then(() => lists[of](query));",
    ]);
  });

  it("follows fragments written inside one another as deep as fields may go, in the count and for the record", () => {
    const module = emitGraph(project([thread, message], "reads-and-writes"));

    // Counted from the last field in, so a field starts the count again.
    expect(lines(module, "at.inline >= MAX_DEPTH")).toEqual(["return at.inline >= MAX_DEPTH"]);
    expect(lines(module, "inline: at.inline + 1")).toHaveLength(1);
    expect(lines(module, "inline: 0")).toEqual([
      "{ ...at, within: inside, level: at.level + 1, each: of, inline: 0 },",
      '{ within: { kind: "query" }, level: 1, each: 1, inline: 0, open: [] },',
    ]);
    expect(lines(module, ": sum.nested")).toHaveLength(1);
    // The walk for the record goes a call deeper for each as well, and is
    // held to the same number.
    expect(lines(module, "inline >= MAX_DEPTH")).toEqual([
      "return at.inline >= MAX_DEPTH",
      "return inline >= MAX_DEPTH",
    ]);
    // A project that keeps its writes alone has no such walk to hold.
    expect(lines(emitGraph(project([thread, message])), "inline >= MAX_DEPTH")).toEqual([
      "return at.inline >= MAX_DEPTH",
    ]);
  });

  it("hands a handler no more of a key than a route could be sent, ended so that it names nothing", () => {
    const module = emitGraph(project([thread, message], "reads-and-writes"));

    expect(lines(module, "key.length > MAX_KEY")).toEqual([
      "key.length > MAX_KEY ? `${key.slice(0, MAX_KEY)}\\u0000` : key;",
    ]);
    // Where a handler is asked, and where a refused request is put on record.
    expect(lines(module, "keyed(")).toEqual([
      "? keyed(value.value)",
      "? keyed(String(sent))",
      "const key = keyed(asked);",
    ]);
  });

  it("names the one package the modules import, at a range with a floor to ask about", () => {
    expect(GRAPH_DEPENDENCY).toEqual({ name: "graphql", range: "^16.15.0" });
    expect(lines(emitGraph(project([thread])), `from "graphql"`)).toEqual([
      `} from "graphql";`,
      `} from "graphql";`,
    ]);
  });
});

describe("the schema, as a module", () => {
  /** The text a schema module holds, read back out of it as the module would build it. */
  const held = (module: string): string =>
    module
      .split("\n")
      .filter((line) => line.startsWith('"'))
      .map((line) => JSON.parse(line.replace(/,$/, "")) as string)
      .join("\n");

  it("holds the document a client is given, line for line", () => {
    const { schema } = project([thread, message]);
    const module = emitGraphSchema(schema);

    expect(module).toContain("export const schemaText = [");
    expect(module.trimEnd().endsWith('].join("\\n");')).toBe(true);
    expect(held(module)).toBe(graphSchemaText(schema));
  });

  it("holds what a description says whatever is in it", () => {
    // What ends a string, what escapes in one, what a template would read, and
    // a character a line of a module may not hold as itself.
    const said = 'Says "so", a \\ and a ${thing} and a line\u2028separator.';
    const { schema } = project([
      { name: "Thread", fields: [field("subject", text, { description: said })] },
    ]);
    const module = emitGraphSchema(schema);

    expect(graphSchemaText(schema)).toContain("separator");
    expect(held(module)).toBe(graphSchemaText(schema));
    expect(module).not.toContain("\u2028");
  });
});

describe("what a request that names what it should not is told", () => {
  it("is the first eight of the names it does not have, and of the rest only how many", () => {
    const module = emitGraph(project([thread]));

    // Every name said back, a body of nothing but short names was answered
    // with ten times what was sent. That the answer is then under two
    // thousand bytes for a body at the limit is measured where the module
    // runs: `examples/golden-api/src/graphql-bindings.test.ts`.
    expect(lines(module, "const NAMED_BACK = ")).toEqual(["const NAMED_BACK = 8;"]);
    expect(module).toContain(
      [
        "const unknown = Object.keys(body).filter((name) => !SAID.includes(name));",
        "const issues: readonly GraphIssue[] = [",
        "...unknown",
        ".slice(0, NAMED_BACK)",
        '.map((name) => ({ path: name, message: "Not something a request here has" })),',
        "...(unknown.length > NAMED_BACK",
      ].join("\n"),
    );
    expect(module).toContain(
      "message: `${unknown.length - NAMED_BACK} more not named here: only the first ${NAMED_BACK} names a request does not have are listed`,",
    );
    // Twice the names a request has, which is what the comment says of it.
    expect(lines(module, "const SAID = ")).toEqual([
      'const SAID = ["query", "variables", "operationName", "extensions"];',
    ]);
  });
});

describe("what a request hands over", () => {
  const dated: Stated = {
    name: "Visit",
    fields: [field("on", { kind: "date", time: false, encoding: "iso-string" })],
  };

  it("is text and nothing else for a scalar the schema declares, where it declares one", () => {
    const module = emitGraph(project([thread, dated]));

    expect(lines(module, "GraphQLScalarType")).toEqual([
      "GraphQLScalarType,",
      "if (type instanceof GraphQLScalarType) {",
    ]);
    expect(lines(module, ".forEach((name) => {")).toEqual(['["Date"].forEach((name) => {']);
    expect(lines(module, "parseValue: written,")).toHaveLength(1);
    // A schema with none has nothing to tell, and imports nothing to tell it with.
    const plain = emitGraph(project([thread, message]));

    expect(plain).not.toContain("GraphQLScalarType");
    expect(plain).not.toContain("parseValue");
  });

  it("is read for every field and directive before any field is asked", () => {
    const module = emitGraph(project([thread, message], "reads-and-writes"));
    const at = (words: string): number => module.indexOf(words);

    expect(at("const handed = handedOn(")).toBeGreaterThan(at("getVariableValues(schema"));
    expect(at("const result = await execute({")).toBeGreaterThan(at("const handed = handedOn("));
    expect(lines(module, "Do not fit where the query uses them")).toHaveLength(1);
    // Nothing of a request is walked to be said as text.
    expect(module).not.toContain("JSON.stringify(value)");
  });

  it("is read by the library only where what the library throws is caught and made a refusal", () => {
    const module = emitGraph(project([thread, message], "reads-and-writes"));
    const at = (words: string): number => module.indexOf(words);

    // The check of a document throws on one nested deeper than it can follow,
    // and that is the document's fault: refused in the words of any that does
    // not fit, by the one line that puts a refusal on record first.
    expect(lines(module, "validate(schema")).toEqual([
      "const checked = tried(() => validate(schema, document, RULES, { maxErrors: 1 }));",
    ]);
    expect(lines(module, "const unfit =")).toEqual([
      'const unfit = checked.kind === "unread" ? checked : checked.value[0];',
    ]);
    expect(lines(module, "Does not fit the schema")).toEqual([
      'return refuse([{ path: "query", message: "Does not fit the schema" }], unfit.locations);',
    ]);
    // The variables, and what each field and directive is handed, the same way.
    // With them, the look for a key that a number was rounded to, which throws
    // as the library does.
    expect(at("const variables = tried(() => {\nconst rounded = ")).toBeGreaterThan(0);
    expect(at("return getVariableValues(schema,")).toBeGreaterThan(
      at("const variables = tried(() => {"),
    );
    expect(at("return getVariableValues(schema,")).toBeLessThan(at("const coerced = "));
    expect(lines(module, "roundedIn(typeFromAST(")).toHaveLength(1);
    expect(lines(module, "getVariableValues(")).toHaveLength(1);
    expect(lines(module, "getArgumentValues(")).toEqual([
      "const taken = tried(() => getArgumentValues(field, selection, handing.variables));",
    ]);
    expect(lines(module, "included(selection")).toContain(
      "const kept = tried(() => included(selection, handing.variables));",
    );
    // What is caught there is taken for the request's fault, so a fault in
    // the schema is looked for when the module loads, and not where a query
    // is checked.
    expect(at("assertValidSchema(schema);")).toBeGreaterThan(
      at("const schema = buildSchema(schemaText);"),
    );
    expect(at("assertValidSchema(schema);")).toBeLessThan(at("export const createGraph"));
  });

  it("is refused by the list's own handler where a filter is: nothing here puts a list on record", () => {
    const module = emitGraph(project([thread, { ...message, guarded: true }], "reads-and-writes"));

    expect(module).not.toContain(".unread(");
    expect(module).not.toContain("unread:");
    expect(lines(module, ".list(root.of, refusedBy(empty))")).toHaveLength(1);
    // The one entry this module writes is of a request that was not run.
    expect(lines(module, "audit?.(")).toEqual([
      "await audit?.(entryOf(one, caller, status, request.arrived));",
    ]);
  });
});

describe("what the module asks", () => {
  it("is each resource's handlers, made from the app's repositories, and never a repository", () => {
    const module = emitGraph(project([thread, message]));

    expect(lines(module, "Handlers")).toEqual([
      'import { createThreadHandlers } from "../threads/handlers";',
      'import { createMessageHandlers } from "../messages/handlers";',
      "threads: createThreadHandlers(repositories.threads),",
      "messages: createMessageHandlers(repositories.messages),",
    ]);
    // The one thing a repository is here for is to be handed to its handlers.
    expect(lines(module, "repositories.")).toEqual([
      "threads: createThreadHandlers(repositories.threads),",
      "messages: createMessageHandlers(repositories.messages),",
    ]);
    expect(lines(module, "handlers.")).toEqual([
      "threads: (key) => handlers.threads.read(key),",
      "messages: (key) => handlers.messages.read(key),",
      "threads: (query) => handlers.threads.list(`/?${query}`, undefined),",
      "messages: (query) => handlers.messages.list(`/?${query}`, undefined),",
    ]);
  });

  it("has a field of Query for each handler that reads, and a field for each record pointed at", () => {
    const module = emitGraph(project([thread, message]));

    expect(lines(module, 'operation: "')).toEqual(
      expect.arrayContaining([
        '["thread", { operation: "read", of: "threads", type: "Thread" }],',
        '["threads", { operation: "list", of: "threads", type: "Thread" }],',
        '["message", { operation: "read", of: "messages", type: "Message" }],',
        '["messages", { operation: "list", of: "messages", type: "Message" }],',
      ]),
    );
    expect(lines(module, 'by: "threadId"')).toHaveLength(1);
    expect(lines(module, 'by: "threadId"')[0]).toContain('of: "threads", type: "Thread"');
  });

  it("has none for a handler the resource does not have", () => {
    const module = emitGraph(
      project([thread, { ...message, options: { operations: ["list", "create"] } }]),
    );

    expect(lines(module, 'operation: "')).not.toEqual(
      expect.arrayContaining([expect.stringContaining('["message",')]),
    );
    expect(lines(module, "handlers.messages.")).toEqual([
      "messages: (query) => handlers.messages.list(`/?${query}`, undefined),",
      '["createMessage", ({ sent }, arrived) => handlers.messages.create(sent, arrived)],',
    ]);
    expect(lines(module, "type Readable =")).toEqual(['type Readable = "threads";']);
    expect(lines(module, "type Listable =")).toEqual(['type Listable = "threads" | "messages";']);
  });

  // A table of no names is `never`, and to look a name up in it does not
  // compile. That the modules compile is `project-graphql-compiles.test.ts` in
  // the cli, which has a whole project to compile them in. This says what is
  // written, and that nothing is left behind that nothing reads.
  it("looks no record up where no resource has a read, and keeps nothing that only a read used", () => {
    const listed = { options: { operations: ["list"] } } as const;
    const module = emitGraph(project([{ ...thread, ...listed }]));
    const whole = emitGraph(project([thread]));

    expect(lines(module, "type Readable =")).toEqual(["type Readable = never;"]);
    expect(lines(whole, "reads[of](")).toHaveLength(1);
    expect(lines(whole, "SERVED[follow.of]")).toHaveLength(1);
    expect(lines(whole, "const reads:")).toHaveLength(1);
    expect(lines(module, "const reads:")).toEqual([]);
    expect(lines(module, "reads[of](")).toEqual([]);
    expect(lines(module, "SERVED[follow.of]")).toEqual([]);
    expect(starting(whole, "read: (")).toEqual([
      "read: (of: Readable, key: string) => Promise<Answered>;",
      "read: (of, asked) => {",
    ]);
    expect(starting(module, "read: (")).toEqual([
      "read: (of: Readable, key: string) => Promise<Answered>;",
      "read: () => Promise.resolve({ status: 404 }),",
    ]);
    // What only a read used, which `noUnusedLocals` would refuse.
    expect(lines(whole, "const held = new Map")).toHaveLength(1);
    expect(lines(whole, "const keyed =")).toHaveLength(1);
    expect(lines(module, "const held = new Map")).toEqual([]);
    expect(lines(module, "const keyed =")).toEqual([]);
    // The list is asked as it is in any project.
    expect(lines(module, "lists[of](")).toEqual(lines(whole, "lists[of]("));
    expect(lines(module, "const turn =")).toHaveLength(1);
  });

  it("keeps how a key is cut where reads go on record, which is read from the query too", () => {
    const listed = { options: { operations: ["list", "create"] } } as const;
    const module = emitGraph(project([{ ...thread, ...listed }], "reads-and-writes"));

    expect(lines(module, "const keyed =")).toHaveLength(1);
    expect(lines(module, "keyed(")).not.toEqual([]);
    expect(lines(module, "reads[of](")).toEqual([]);
  });

  it("asks for no page where no resource has a list, and keeps nothing that only a list used", () => {
    const read = { options: { operations: ["read", "create", "update", "delete"] } } as const;
    const module = emitGraph(
      project([
        { ...thread, ...read },
        { ...message, ...read },
      ]),
    );
    const whole = emitGraph(project([thread, message]));

    expect(lines(module, "type Listable =")).toEqual(["type Listable = never;"]);
    expect(lines(whole, "lists[of](")).toHaveLength(1);
    expect(lines(whole, "const turn =")).toHaveLength(1);
    expect(lines(whole, "const lists:")).toHaveLength(1);
    expect(lines(module, "const lists:")).toEqual([]);
    expect(lines(module, "lists[of](")).toEqual([]);
    expect(lines(module, "const turn =")).toEqual([]);
    expect(starting(whole, "list: (")).toEqual([
      "list: (of: Listable, query: string) => Promise<Answered>;",
      "list: (of, query) => {",
    ]);
    expect(starting(module, "list: (")).toEqual([
      "list: (of: Listable, query: string) => Promise<Answered>;",
      "list: () => Promise.resolve({ status: 404 }),",
    ]);
    // A record, and the record another points at, are asked as in any project.
    expect(lines(module, "reads[of](")).toEqual(lines(whole, "reads[of]("));
    expect(lines(module, "SERVED[follow.of]")).toEqual(lines(whole, "SERVED[follow.of]"));
    expect(lines(module, 'by: "threadId"')).toHaveLength(1);
  });

  it("leaves out a resource the schema has nothing to ask of", () => {
    // Written, and every write has to be sent what the schema cannot say.
    const unsaid = field("either", { kind: "union", variants: [text, { kind: "boolean" }] });
    const module = emitGraph(
      project([
        thread,
        { ...message, fields: [...message.fields, unsaid], options: { operations: ["create"] } },
      ]),
    );

    // Its type is still in the document, and nothing answers it: no handlers
    // are made for it, and no field of `Query` or `Mutation` is its.
    expect(lines(module, "MessageHandlers")).toEqual([]);
    expect(lines(module, "messages")).toEqual([]);
    expect(lines(module, "ThreadHandlers(")).toEqual([
      "threads: createThreadHandlers(repositories.threads),",
    ]);
  });
});

describe("who is asking", () => {
  it("is not asked where no resource asks", () => {
    const input = project([thread, message]);
    const module = emitGraph(input);

    expect(graphIdentifies(input)).toBe(false);
    expect(module).not.toContain("who:");
    expect(module).not.toContain("request.who");
    expect(module).not.toContain("Caller");
    expect(lines(module, "export type GraphRequest")).toEqual([
      "export type GraphRequest = Readonly<{",
    ]);
  });

  it("is asked once, and handed to the handlers of the resources that ask and to no other", () => {
    const input = project([thread, { ...message, guarded: true }]);
    const module = emitGraph(input);

    expect(graphIdentifies(input)).toBe(true);
    expect(module).toContain("who: () => Promise<Caller>;");
    expect(lines(module, "request.who()")).toHaveLength(1);
    expect(lines(module, "handlers.")).toEqual([
      "threads: (key, _caller) => handlers.threads.read(key),",
      "messages: (key, caller) => handlers.messages.read(caller, key),",
      "threads: (query, _caller) => handlers.threads.list(`/?${query}`, undefined),",
      "messages: (query, caller) => handlers.messages.list(caller, `/?${query}`, undefined),",
    ]);
    expect(lines(module, "guarded: ")).toEqual(
      expect.arrayContaining([
        'threads: { slug: "threads", guarded: false },',
        'messages: { slug: "messages", guarded: true },',
      ]),
    );
  });

  it("is not asked for a resource that asks and has nothing in the schema", () => {
    const input = project([
      thread,
      {
        ...message,
        fields: [
          ...message.fields,
          field("either", { kind: "union", variants: [text, { kind: "boolean" }] }),
        ],
        guarded: true,
        options: { operations: ["create"] },
      },
    ]);

    expect(graphIdentifies(input)).toBe(false);
    expect(emitGraph(input)).not.toContain("Caller");
  });
});

describe("what goes on record", () => {
  it("is nothing of a read where the project keeps its writes alone", () => {
    expect([
      graphRecords(project([thread, message])),
      graphRecords(project([thread, message], "writes")),
    ]).toEqual([false, false]);

    const module = emitGraph(project([thread, message], "writes"));

    // No handler that reads writes an entry in such a project, so none is
    // handed what would write one, and nothing here writes one either.
    expect(module).not.toContain("audit");
    expect(module).not.toContain("Arrived");
    expect(module).not.toContain("request.arrived");
    expect(module).not.toContain("entryOf");
  });

  it("is every handler asked, and a request refused whole, where the project keeps its reads", () => {
    expect(graphRecords(project([thread], "reads-and-writes"))).toBe(true);

    const module = emitGraph(project([thread, { ...message, guarded: true }], "reads-and-writes"));

    expect(lines(module, "Handlers(")).toEqual([
      "threads: createThreadHandlers(repositories.threads, audit),",
      "messages: createMessageHandlers(repositories.messages, audit),",
    ]);
    expect(lines(module, "handlers.")).toEqual([
      "threads: (key, _caller, arrived) => handlers.threads.read(key, arrived),",
      "messages: (key, caller, arrived) => handlers.messages.read(caller, key, arrived),",
      "threads: (query, _caller, arrived) => handlers.threads.list(`/?${query}`, undefined, arrived),",
      "messages: (query, caller, arrived) => handlers.messages.list(caller, `/?${query}`, undefined, arrived),",
    ]);
    expect(module).toContain("arrived: Arrived;");
    // On record first, and then answered: at a limit, and where who is asking
    // could not be found out.
    expect(lines(module, "await record(")).toEqual([
      "await record(500);",
      "await record(422, caller);",
    ]);
  });
});

describe("what the module writes by", () => {
  const written = { options: { operations: ["read", "create", "update", "delete"] } } as const;

  it("is each resource's own handlers, handed what their routes hand them", () => {
    const module = emitGraph(
      project([
        { ...thread, ...written },
        { ...message, ...written, guarded: true },
      ]),
    );
    const asked = module.replace(/\s+/g, " ");

    [
      '["createThread", ({ sent }, _caller, arrived) => handlers.threads.create(sent, arrived)]',
      '["replaceThread", ({ key, sent, ifMatch }, _caller, arrived) => handlers.threads.update(key, sent, ifMatch, arrived)]',
      '["reviseMessage", ({ key, sent, ifMatch }, caller, arrived) => handlers.messages.revise(caller, key, sent, ifMatch, arrived)]',
      '["deleteMessage", ({ key, ifMatch }, caller, arrived) => handlers.messages.remove(caller, key, ifMatch, arrived)]',
    ].map((words) => expect(asked).toContain(words));
    // The storage is handed to the handlers and asked by nothing else.
    expect(lines(module, "repositories.")).toEqual([
      "threads: createThreadHandlers(repositories.threads, audit),",
      "messages: createMessageHandlers(repositories.messages, audit),",
    ]);
  });

  it("takes audit for a write whatever the project keeps, and hands it to no resource that only reads", () => {
    const input = project([{ ...thread, ...written }, message], "writes");
    const module = emitGraph(input);

    expect(graphRecords(input)).toBe(true);
    expect(lines(module, "Handlers(")).toEqual([
      "threads: createThreadHandlers(repositories.threads, audit),",
      "messages: createMessageHandlers(repositories.messages),",
    ]);
    // A read is on record nowhere in such a project, a refused one included.
    expect(lines(module, "handlers.threads.read(")).toEqual([
      "threads: (key) => handlers.threads.read(key),",
    ]);
    expect(module).toContain("if (operation.operation !== OperationTypeNode.MUTATION) return [];");
  });

  it("is nothing where nothing can be written: a mutation is refused in the words it was", () => {
    const module = emitGraph(project([thread, message]));

    expect(module).toContain("Only a query is answered here: nothing is changed or followed");
    expect(module).not.toMatch(/MAX_WRITES|MAX_MATCH|WRITES|versionOf|writtenOf/);
  });

  it("makes a version by the lines the handlers make one by", () => {
    const { schema, served } = project([{ ...thread, ...written }]);
    const [one] = served;

    if (one === undefined) throw new Error("no resource");

    // The two are compared from the name on: a handler says the type of its record.
    const body = (module: string): string | undefined =>
      /const versionOf = \(record: \w+\)(: string =>[^;]+;)/.exec(module)?.[1];
    const made = body(emitGraph({ schema, served, app: "../app" }));

    expect(made).toContain("0xcbf29ce484222325n");
    expect(body(emitHandlers(one.resource, serverNames(one.resource)))).toBe(made);
  });
});
