import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Audited, Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm, targetFromForm } from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { MAX_BODY_BYTES } from "./emit-handlers.js";
import { listParameters } from "./emit-openapi.js";
import type { ToolsInput } from "./emit-tools.js";
import {
  TOOLS_FACTORY,
  TOOLS_FOLDER,
  TOOLS_MODULE,
  TOOLS_PATH,
  TOOLS_ROUTES_FACTORY,
  TOOLS_ROUTES_MODULE,
  TOOL_LIMITS,
  TOOL_OPERATIONS,
  TOOL_PROTOCOL_VERSIONS,
  emitTools,
  toolName,
  toolProblems,
  toolsIdentify,
  toolsOf,
  toolsRecord,
} from "./emit-tools.js";
import { serverNames } from "./names.js";

// What the tools' module is written as, for projects built by hand: which
// tools a project has, what each is called, which handler each asks and what
// it hands over, by what a project is. That the module compiles and answers
// as it should is asked of a project that runs
// (`examples/golden-api/src/mcp.test.ts`), and of projects made at random
// (`laws/tools.test.ts`).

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

const resourcesOf = (stated: readonly Stated[]): readonly Resource[] => {
  const forms = stated.map(({ name, fields, options }) => ({
    form: { name, fields, diagnostics: [] },
    options: options ?? {},
  }));
  const others = forms.flatMap(({ form, options }) => targetFromForm(form, options));

  return forms.map(({ form, options }): Resource => {
    const outcome = resourceFromForm(form, { ...options, others });

    if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

    return outcome.value;
  });
};

/** A project of these resources, as whatever writes the module is told of it. */
const project = (stated: readonly Stated[], audited?: Audited): ToolsInput => ({
  served: resourcesOf(stated).map((resource, at) => ({
    resource,
    name: `${resource.name.charAt(0).toLowerCase()}${resource.name.slice(1)}s`,
    handlers: `../${resource.slug}/handlers`,
    model: `../${resource.slug}/model`,
    guarded: stated[at]?.guarded === true,
  })),
  ...(audited === undefined ? {} : { audited }),
  app: "../app",
});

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

/** The names of the tools a module lists, in its order. */
const listed = (module: string): readonly string[] =>
  lines(module, "name: ")
    .filter((line) => line.startsWith('name: "'))
    .map((line) => JSON.parse(line.slice(6, -1)) as string);

describe("where the tools are, and what they speak", () => {
  it("is one folder, one address and two modules, and a factory no resource's routes are called by", () => {
    expect([TOOLS_FOLDER, TOOLS_PATH, TOOLS_MODULE, TOOLS_ROUTES_MODULE, TOOLS_FACTORY]).toEqual([
      "mcp",
      "/mcp",
      "tools",
      "routes",
      "createTools",
    ]);

    // A resource may be called `Tool`, and its routes module then exports
    // `createToolRoutes`: the app imports both, so the one for the tools is
    // a name no resource's can be.
    const [tool] = resourcesOf([{ name: "Tool", fields: [field("label", text)] }]);

    expect(tool === undefined ? "" : serverNames(tool).routesFactory).toBe("createToolRoutes");
    expect(TOOLS_ROUTES_FACTORY).toBe("createRoutesForTools");
    // Nor can a resource be called anything that gives it: a name has no "For" of its own
    // followed by "Tools" and nothing after, since a factory ends in "Routes".
    expect(TOOLS_ROUTES_FACTORY.endsWith("Routes")).toBe(false);
  });

  it("is the three things a tool does, and nothing that replaces or deletes", () => {
    expect(TOOL_OPERATIONS).toEqual(["list", "read", "create"]);
  });

  it("is the versions of the protocol that have no batches, newest first, and written into the module", () => {
    expect(TOOL_PROTOCOL_VERSIONS).toEqual(["2025-11-25", "2025-06-18"]);
    expect(lines(emitTools(project([thread])), "export const PROTOCOL_VERSIONS")).toEqual([
      'export const PROTOCOL_VERSIONS: readonly string[] = ["2025-11-25","2025-06-18"];',
    ]);
  });

  it("holds a body to the size the routes read, and a key to what a route could be sent", () => {
    const module = emitTools(project([thread]));

    expect(TOOL_LIMITS).toEqual({ key: 16_384, unknown: 8 });
    expect(lines(module, "export const MAX_")).toEqual([
      `export const MAX_BODY_BYTES = ${MAX_BODY_BYTES};`,
      "export const MAX_KEY = 16_384;",
    ]);
    expect(lines(module, "key.length > MAX_KEY")).toEqual([
      "return key.length > MAX_KEY ? `${key.slice(0, MAX_KEY)}\\u0000` : key;",
    ]);
  });
});

describe("what a tool is called", () => {
  it("is its resource's path with underscores, and what it does", () => {
    expect(toolName({ slug: "threads" }, "list")).toBe("threads_list");
    expect(toolName({ slug: "purchase-orders" }, "create")).toBe("purchase_orders_create");
    expect(toolName({ slug: "a-b-c" }, "read")).toBe("a_b_c_read");
  });

  it("is listed for each of list, read and create a resource has, in the project's order", () => {
    const resources = resourcesOf([
      message,
      thread,
      { name: "Note", fields: [field("body", text)], options: { operations: ["read", "delete"] } },
      { name: "Flag", fields: [field("body", text)], options: { operations: ["create"] } },
      {
        name: "Stamp",
        fields: [field("body", text)],
        options: { operations: ["update", "delete"] },
      },
    ]);
    const names = toolsOf(resources).map((tool) => tool.name);

    expect(names).toEqual([
      "messages_list",
      "messages_read",
      "messages_create",
      "threads_list",
      "threads_read",
      "threads_create",
      "notes_read",
      "flags_create",
    ]);
    // And those are the tools the module lists and the calls it has, each once.
    const module = emitTools({
      served: resources.map((resource) => ({
        resource,
        name: resource.slug,
        handlers: `../${resource.slug}/handlers`,
        model: `../${resource.slug}/model`,
        guarded: false,
      })),
      app: "../app",
    });

    expect(listed(module)).toEqual(names);
    expect(lines(module, "async ({ given").map((line) => line.split('"')[1])).toEqual(names);
    // A resource with no tool is not asked for its handlers at all.
    expect(module).not.toContain("createStampHandlers");
    expect(module).not.toContain("../stamps/");
  });

  it("is never the name of another, in a project formation reads", () => {
    expect(toolProblems(resourcesOf([thread, message]))).toEqual([]);
    expect(
      toolProblems(
        resourcesOf([
          { name: "PurchaseOrder", fields: [field("label", text)] },
          { name: "Purchase", fields: [field("label", text)] },
          { name: "Order", fields: [field("label", text)] },
        ]),
      ),
    ).toEqual([]);
  });

  it("is refused where two would be one, naming both, and the first is not blamed", () => {
    const [first, second] = resourcesOf([thread, message]);

    if (first === undefined || second === undefined) throw new Error("no resources");

    // Not a project formation reads: two resources of one path are refused
    // before this is asked. Made by hand, to see that it is asked.
    const problems = toolProblems([first, { ...second, slug: first.slug }]);

    expect(problems.map((problem) => [problem.severity, problem.code])).toEqual([
      ["error", "mcp/name-taken"],
      ["error", "mcp/name-taken"],
      ["error", "mcp/name-taken"],
    ]);
    expect(problems[0]?.message).toBe(
      'Two tools would be called "threads_list": one to list "Thread" and one to list "Message". A tool is named by its resource\'s path, so give one of the two another "plural" in formation.config.json, or set "mcp" to "none".',
    );
  });

  it("is refused where no client would take it", () => {
    const [first] = resourcesOf([thread]);

    if (first === undefined) throw new Error("no resource");

    const long = { ...first, slug: "a".repeat(122) };

    // 122 and "_list" are 127, which is taken. "_create" makes 129.
    expect(toolProblems([long]).map((problem) => problem.code)).toEqual(["mcp/name-unusable"]);
    expect(toolProblems([long])[0]?.message).toContain(
      `would be called "${"a".repeat(122)}_create"`,
    );
    // And one that is 128 with the longest of the three after it is taken.
    expect(toolProblems([{ ...first, slug: "a".repeat(121) }])).toEqual([]);
  });
});

describe("what a tool takes", () => {
  it("is, for a list, the parameters its route is described with, each by its own name", () => {
    const input = project([thread, message]);
    const module = emitTools(input);
    const second = input.served[1]?.resource;

    if (second === undefined) throw new Error("no resource");

    const parameters = listParameters(second).map((parameter) => parameter.name);

    expect(parameters).toEqual(
      expect.arrayContaining(["limit", "offset", "sort", "threadId", "body", "body.contains"]),
    );
    parameters.forEach((name) => expect(module).toContain(`[${JSON.stringify(name)}, {`));
    // Through `Object.fromEntries`, so a field called `__proto__` is a parameter and not what an object is made of.
    expect(module).not.toMatch(/properties: \{/);
    expect(lines(module, "properties: Object.fromEntries([").length).toBe(4);
  });

  it("is, for a create, what the handler's own validator says of itself", () => {
    const module = emitTools(project([thread, message]));

    expect(lines(module, "inputSchema: inputOf(")).toEqual([
      "inputSchema: inputOf(threadInputSchema),",
      "inputSchema: inputOf(messageInputSchema),",
    ]);
    expect(lines(module, "z.toJSONSchema(")).toHaveLength(1);
    expect(lines(module, 'from "../threads/model"')).toEqual([
      'import { threadInputSchema } from "../threads/model";',
    ]);
  });

  it("is an object at its top, whatever the validator is written as", () => {
    type Schema = Readonly<Record<string, unknown>>;

    // The two functions as the module holds them, compiled as the project
    // they land in would compile them, and run. The one thing they take from
    // zod is what `z.toJSONSchema` returned, so that is what `z` is stood in by.
    const module = emitTools(project([thread]));
    const emitted = module.slice(
      module.indexOf("/**\n * What a schema says of itself"),
      module.indexOf("/**\n * The tools, as `tools/list` answers them"),
    );
    const inputOf = (written: Schema): Schema =>
      (
        new Function(
          "z",
          `${ts.transpileModule(emitted, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText}\nreturn inputOf;`,
        )({ toJSONSchema: () => written }) as (schema: unknown) => Schema
      )(undefined);
    const address = { type: "object", properties: { street: { type: "string" } } };
    const invoice = {
      type: "object",
      properties: { to: { $ref: "#/$defs/Address" } },
      required: ["to"],
    };

    expect(emitted).toContain("const inputOf = (");
    // A plain object: as it is, without the line that says which dialect.
    expect(
      inputOf({ $schema: "https://json-schema.org/draft/2020-12/schema", ...address }),
    ).toEqual(address);
    // z.object({ to: address }).meta({ id: "Invoice" }): nothing but a
    // reference at its top, which a client does not follow. Unfolded, with
    // its parts kept for what still points at them.
    expect(
      inputOf({ $ref: "#/$defs/Invoice", $defs: { Invoice: invoice, Address: address } }),
    ).toEqual({ ...invoice, $defs: { Invoice: invoice, Address: address } });
    // z.union([a, b]): no object by what it says, and one all the same.
    expect(inputOf({ anyOf: [address, invoice] })).toEqual({
      anyOf: [address, invoice],
      type: "object",
    });
  });

  it("asks for no validator, and no zod, in a project that creates nothing", () => {
    const module = emitTools(
      project([{ ...thread, options: { operations: ["list", "read", "delete"] } }]),
    );

    expect(module).not.toContain('from "zod"');
    expect(module).not.toContain("inputOf");
    expect(module).not.toContain("/model");
    expect(listed(module)).toEqual(["threads_list", "threads_read"]);
  });

  it("is, for a read, the key by the key's own name", () => {
    const module = emitTools(
      project([{ name: "Country", fields: [field("code", text)], options: { key: "code" } }]),
    );

    expect(lines(module, 'required: ["code"]')).toHaveLength(1);
    expect(lines(module, 'keyOf(given, "code")')).toEqual([
      '["countries_read", async ({ given }) => handlers.countrys.read(keyOf(given, "code"))],',
    ]);
  });

  it("says of each what it does to what is stored", () => {
    const module = emitTools(project([thread]));

    const looks = {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    };

    // A list and a read change nothing. A create adds a record each time it
    // is called, so it is not safe to repeat, and it takes nothing away.
    expect(
      lines(module, "annotations: {").map(
        (line) => JSON.parse(line.slice("annotations: ".length, -1)) as unknown,
      ),
    ).toEqual([looks, looks, { ...looks, readOnlyHint: false, idempotentHint: false }]);
  });

  it("says what a resource is in the schema's words, whatever is in them", () => {
    const nasty = 'Ends "a string", a \\ and a `${template}` */ and a line\nbreak.';
    const [resource] = resourcesOf([thread]);

    if (resource === undefined) throw new Error("no resource");

    const module = emitTools({
      served: [
        {
          resource: { ...resource, description: nasty },
          name: "threads",
          handlers: "../threads/handlers",
          model: "../threads/model",
          guarded: false,
        },
      ],
      app: "../app",
    });
    const described = lines(module, "description: ")
      .filter((line) => line.includes("template"))
      .map((line) => JSON.parse(line.slice("description: ".length, -1)) as string);

    // Written as JSON text, which is a string of TypeScript whatever it holds.
    expect(described).toHaveLength(3);
    described.forEach((description) => expect(description).toContain(nasty));
  });
});

describe("what a tool asks", () => {
  const calls = (module: string): readonly string[] => lines(module, "async ({ given");

  it("is the handler its route asks, handed what the route hands it", () => {
    const input = project([thread]);
    const resource = input.served[0]?.resource;

    if (resource === undefined) throw new Error("no resource");

    const most = listParameters(resource).length + TOOL_LIMITS.unknown;

    // A list as the query of an address with `Accept` not sent, a read by its
    // key, a create with its arguments as the body a route would have read.
    expect(calls(emitTools(input))).toEqual([
      `["threads_list", async ({ given }) => handlers.threads.list(\`/?\${queryOf(given, ${most})}\`, undefined)],`,
      '["threads_read", async ({ given }) => handlers.threads.read(keyOf(given, "id"))],',
      '["threads_create", async ({ given, arrived }) => handlers.threads.create(async () => given, arrived)],',
    ]);
  });

  it("hands on how the request arrived for exactly what goes on record", () => {
    const writes = calls(emitTools(project([thread], "writes")));
    const reads = calls(emitTools(project([thread], "reads-and-writes")));

    expect(writes.map((line) => line.includes("arrived"))).toEqual([false, false, true]);
    expect(reads.map((line) => line.includes("arrived"))).toEqual([true, true, true]);
    expect(reads[1]).toBe(
      '["threads_read", async ({ given, arrived }) => handlers.threads.read(keyOf(given, "id"), arrived)],',
    );
  });

  it("finds out who is calling for a resource that asks, and for no other", () => {
    const module = emitTools(project([{ ...thread, guarded: true }, message]));

    expect(calls(module).map((line) => line.includes("who"))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    // Not on record: asked, and a failure to find out goes on as it is.
    expect(calls(module)[1]).toBe(
      '["threads_read", async ({ given, who }) => handlers.threads.read(await who(), keyOf(given, "id"))],',
    );
    // On record: asked through what puts the failure on record first, as a route does.
    expect(calls(module)[2]).toBe(
      '["threads_create", async ({ given, who, arrived }) => handlers.threads.create(await asked(who, unidentifiedThread("create", undefined, arrived)), async () => given, arrived)],',
    );
    expect(lines(module, "unidentified as")).toEqual([
      'import { createThreadHandlers, unidentified as unidentifiedThread } from "../threads/handlers";',
    ]);
    expect(lines(module, 'from "../messages/handlers"')).toEqual([
      'import { createMessageHandlers } from "../messages/handlers";',
    ]);
  });

  it("puts a read nobody could be found out for on record with the key it was asked by", () => {
    const module = emitTools(project([{ ...thread, guarded: true }], "reads-and-writes"));

    expect(calls(module)[1]).toBe(
      '["threads_read", async ({ given, who, arrived }) => handlers.threads.read(await asked(who, unidentifiedThread("read", keyOf(given, "id"), arrived)), keyOf(given, "id"), arrived)],',
    );
  });

  it("says which of who is calling and what goes on record a project's tools have a use for", () => {
    const open = project([{ ...thread, options: { operations: ["list", "read"] } }]);
    const guarded = project([{ ...thread, guarded: true, options: { operations: ["list"] } }]);
    // Guarded, and with no tool: nothing asks who is calling.
    const none = project([{ ...thread, guarded: true, options: { operations: ["delete"] } }]);

    expect([toolsIdentify(open), toolsRecord(open)]).toEqual([false, false]);
    expect([toolsIdentify(guarded), toolsRecord(guarded)]).toEqual([true, false]);
    expect(toolsRecord({ ...open, audited: "reads-and-writes" })).toBe(true);
    expect(toolsRecord({ ...open, audited: "writes" })).toBe(false);
    expect(toolsRecord(project([thread]))).toBe(true);
    expect([toolsIdentify(none), toolsRecord(none)]).toEqual([false, false]);
  });

  it("imports from the app only the types it has a use for", () => {
    const open = emitTools(project([{ ...thread, options: { operations: ["list", "read"] } }]));
    const kept = emitTools(project([{ ...thread, guarded: true }], "reads-and-writes"));

    expect(lines(open, 'from "../app"')).toEqual([
      'import type { ApiInfo, Repositories } from "../app";',
    ]);
    expect(lines(kept, 'from "../app"')).toEqual([
      'import type { ApiInfo, Arrived, Audit, AuditEntry, Caller, Repositories } from "../app";',
    ]);
  });

  it("makes each resource's handlers as its routes make them, with what puts on record where it does", () => {
    const module = emitTools(
      project([thread, { ...message, options: { operations: ["list", "read"] } }]),
    );

    // Threads create, which is always on record. Messages only read, in a
    // project that keeps its writes alone, and their handlers take no `audit`.
    expect(lines(module, "Handlers(repositories.")).toEqual([
      "threads: createThreadHandlers(repositories.threads, audit),",
      "messages: createMessageHandlers(repositories.messages),",
    ]);
  });

  it("looks a tool up among its own and nowhere else", () => {
    const module = emitTools(project([thread]));

    expect(lines(module, "calls.get(name)")).toHaveLength(1);
    expect(module).toContain("new Map<");
    expect(lines(module, "Object.hasOwn(of, name) ? of[name] : undefined;")).toHaveLength(1);
  });
});

describe("a project with no tool", () => {
  it("has an endpoint that lists none and can call none", () => {
    const module = emitTools(
      project([{ ...thread, options: { operations: ["update", "delete"] } }]),
    );

    expect(listed(module)).toEqual([]);
    expect(module).toContain(`export const ${TOOLS_FACTORY} = (`);
    expect(module).not.toContain("Handlers");
    expect(module).not.toContain("queryOf");
    expect(lines(module, 'from "../app"')).toEqual([
      'import type { ApiInfo, Repositories } from "../app";',
    ]);
  });
});

describe("a resource whose state has moves", () => {
  // The tools were not changed for a record's state, and need not be. A tool
  // lists, reads or creates, and never changes a record there is, so no tool
  // can move one. And a tool's create is the route's create, by the same
  // handler, which is where a record is held to the word it starts as
  // (`examples/golden-api/src/moved.test.ts` calls the tool and is refused).
  // So the module is told nothing of the moves, and what is asserted is that:
  // it is the same text whether or not the field has them.
  const stated = (moves: FieldNode["moves"]): Stated => ({
    name: "Claim",
    fields: [
      field("title", text),
      {
        ...field("status", {
          kind: "enum",
          options: ["draft", "submitted", "approved"].map((value) => ({ value, label: value })),
        }),
        defaultValue: "draft",
        ...(moves === undefined ? {} : { moves }),
      },
    ],
  });
  const FLOW = [
    { from: "draft", to: "submitted" },
    { from: "submitted", to: "approved" },
  ];

  it("is given the tools any resource is, and the module is the text it is without the moves", () => {
    const [moving] = resourcesOf([stated(FLOW)]);
    const withMoves = emitTools(project([stated(FLOW)]));

    // The resource does have them: this is not two resources with none.
    expect(moving?.moves?.moves).toEqual(FLOW);
    expect(withMoves).toBe(emitTools(project([stated(undefined)])));
    expect(listed(withMoves)).toEqual(["claims_list", "claims_read", "claims_create"]);
  });

  it("has no tool that writes over a record, so none that could move one", () => {
    expect(TOOL_OPERATIONS).not.toContain("update");
    expect(lines(emitTools(project([stated(FLOW)])), ".update(")).toEqual([]);
    expect(lines(emitTools(project([stated(FLOW)])), ".revise(")).toEqual([]);
  });
});
