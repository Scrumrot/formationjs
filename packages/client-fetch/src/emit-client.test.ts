import type { FieldNode, FieldShape } from "@formationjs/core";
import type { ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import type { ClientAdapterOutput, Guard } from "@formationjs/server-kit";
import { emitServerKit, emitWebKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { fetchAdapter } from "./emit-client.js";

// The branches the golden project's resources do not reach. That the client
// *works* against the routes is asserted there (examples/golden-api).

const field = (name: string, shape: FieldShape): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  shape,
});

const text: FieldShape = { kind: "string" };
const fraction: FieldShape = { kind: "number", integer: false };
// A list of text: a field no list is narrowed by, to a value or to a range.
const lines: FieldShape = { kind: "array", of: text };

const adapt = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  name = "Order",
): ClientAdapterOutput => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  const kit = emitServerKit({
    resource: outcome.value,
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: "generated",
  });

  return fetchAdapter({ resource: outcome.value, server: kit.binding });
};

const client = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
  adapt(fields, options).files[0]?.content ?? "";

describe("what the client imports", () => {
  it("imports from one module once, where a binding names it for the list's types and for an issue's", () => {
    // The web side of routes in another language: one module of types where
    // the server kit has a repository and handlers.
    const outcome = resourceFromForm({
      name: "Order",
      fields: [field("total", text)],
      diagnostics: [],
    });

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const input = {
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
    } as const;
    const lines = (source: string): readonly string[] => source.split("\n");
    const imports = (source: string): readonly string[] =>
      lines(source).filter((line) => line.startsWith("import"));
    const web = fetchAdapter({ resource: outcome.value, server: emitWebKit(input).binding });
    const beside = fetchAdapter({ resource: outcome.value, server: emitServerKit(input).binding });
    const source = web.files[0]?.content ?? "";
    const twin = beside.files[0]?.content ?? "";

    expect(imports(source)).toEqual([
      'import type { z } from "zod";',
      'import type { Order, OrderKey, orderInputSchema } from "./model";',
      'import type { OrderFilter, OrderPage, OrderSort, OrderIssue, OrderRowIssue } from "./types";',
    ]);
    // And that statement is the whole of the difference: the same client.
    expect(lines(source).filter((line) => !line.startsWith("import"))).toEqual(
      lines(twin).filter((line) => !line.startsWith("import")),
    );
    // What draws a list is told where its types are, and they are there too.
    expect(web.calls?.filter).toEqual({ type: "OrderFilter", module: "types" });
    expect(web.calls?.sort).toEqual({ type: "OrderSort", module: "types" });
    expect(beside.calls?.sort).toEqual({ type: "OrderSort", module: "repository" });
  });

  it("takes only types from the modules beside it, so no server code reaches a browser", () => {
    const imports = client([field("total", text)])
      .split("\n")
      .filter((line) => line.startsWith("import"));

    expect(imports.length).toBeGreaterThan(0);
    expect(imports.every((line) => line.startsWith("import type "))).toBe(true);
  });

  it("imports nothing a read-only client has no use for", () => {
    const source = client([field("total", lines)], { operations: ["list"] });

    expect(source).not.toContain('from "zod"');
    expect(source).not.toContain("OrderBody");
    expect(source).not.toContain("OrderIssue");
    expect(source).not.toContain("OrderKey");
    expect(source).not.toContain("OrderFilter");
    expect(source).toContain('import type { OrderPage, OrderSort } from "./repository";');
  });

  it("imports the filter and the issue where a list can be narrowed", () => {
    const source = client([field("total", text)], { operations: ["list"] });

    expect(source).toContain(
      'import type { OrderFilter, OrderPage, OrderSort } from "./repository";',
    );
    expect(source).toContain('import type { OrderIssue } from "./handlers";');
    expect(source).toContain(
      "list: (query?: Readonly<{ limit?: number; offset?: number; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListReply>;",
    );
    expect(source).toContain('Readonly<{ kind: "invalid"; issues: readonly OrderIssue[] }>');
  });

  it("imports them where only a range narrows the list, and writes its ends as it writes a filter", () => {
    const source = client([field("price", fraction)], { operations: ["list"] });

    // The two ends of a range are members of the routes' own filter type,
    // each under its parameter's name, so the client has nothing to add: it
    // is typed by that type and writes every member under the name it has.
    expect(source).toContain(
      'import type { OrderFilter, OrderPage, OrderSort } from "./repository";',
    );
    expect(source).toContain(
      "list: (query?: Readonly<{ limit?: number; offset?: number; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListReply>;",
    );
    expect(source).toContain(
      [
        "...Object.entries(query.filter ?? {}).flatMap(([name, value]) =>",
        "value === undefined ? [] : [pair(name, value)],",
        "),",
      ].join("\n"),
    );
    // And can be told an end of a range is not a value its field could hold.
    expect(source).toContain('Readonly<{ kind: "invalid"; issues: readonly OrderIssue[] }>');
    expect(source).toContain("const issuesIn = ");
  });
});

describe("the operations decide the client's shape", () => {
  it("has a method and a reply type per operation, and none for the rest", () => {
    const output = adapt([field("total", text)], { operations: ["read", "delete"] });
    const source = output.files[0]?.content ?? "";

    expect(source).toContain("read: (id: OrderKey) => Promise<OrderReadReply>;");
    expect(source).toContain(
      "remove: (id: OrderKey, version?: string) => Promise<OrderRemoveReply>;",
    );
    expect(source).not.toContain("create:");
    expect(source).not.toContain("list:");
    expect(output.publicTypes).toEqual([
      "OrderClient",
      "OrderClientOptions",
      "OrderWire",
      "OrderFailure",
      "OrderReadReply",
      "OrderRemoveReply",
    ]);
  });

  it("does not emit a JSON decoder for a client that never reads a body", () => {
    const source = client([field("total", text)], { operations: ["delete"] });

    expect(source).not.toContain("UNDECODED");
    expect(source).toContain('kind: "removed"');
  });
});

describe("a record is typed as it arrives, not as the server holds it", () => {
  // That the mapping is right (a Date becomes text, at any depth, and nothing
  // else moves) is a claim about types, so it is made to the compiler: see
  // examples/golden-api/src/wire.ts. Here, only that every reply goes through it.
  it("types every reply that carries a record through the wire type, the page included", () => {
    const source = client([field("total", text)]);

    expect(source).toContain("export type OrderWire = OnTheWire<Order>;");
    expect(source).toContain('Readonly<{ kind: "ok"; page: OnTheWire<OrderPage> }>');
    expect(source).toContain('Readonly<{ kind: "found"; record: OrderWire; version?: string }>');
    expect(source).toContain('Readonly<{ kind: "created"; record: OrderWire; version?: string }>');
    expect(source).toContain('Readonly<{ kind: "replaced"; record: OrderWire; version?: string }>');
    expect(source).toContain("typed<OnTheWire<OrderPage>>(value)");
    expect(source).toContain("typed<OrderWire>(value)");
    // No reply and no cast names the server's own record type: a Date typed
    // as a Date here is a call that compiles and then throws.
    expect(source).not.toContain("typed<Order>");
    expect(source).not.toContain("typed<OrderPage>");
    expect(source).not.toContain("record: Order }");
    expect(source).not.toContain("page: OrderPage }");
  });

  it("turns a Date into the text JSON makes of it, and leaves a primitive alone", () => {
    const source = client([field("total", text)]);

    // Primitives first: a branded string also extends `object`, and would
    // otherwise be mapped into its own methods.
    expect(source).toContain(
      [
        "type OnTheWire<T> = T extends string | number | boolean | bigint | symbol | null | undefined",
        "  ? T",
        "  : T extends Date",
        "    ? string",
        "    : T extends object",
        "      ? { [Key in keyof T]: OnTheWire<T[Key]> }",
        "      : T;",
      ].join("\n"),
    );
  });

  it("needs the record's type for a list alone, whose page is mapped the same way", () => {
    const output = adapt([field("total", text)], { operations: ["list"] });
    const source = output.files[0]?.content ?? "";

    expect(source).toContain('import type { Order } from "./model";');
    expect(source).toContain("export type OrderWire = OnTheWire<Order>;");
    expect(output.publicTypes).toContain("OrderWire");
  });

  it("declares none of it for a client no reply of which carries a record", () => {
    const output = adapt([field("total", text)], { operations: ["delete"] });
    const source = output.files[0]?.content ?? "";

    // Declared and unused, `OnTheWire` would fail the build under noUnusedLocals.
    expect(source).not.toContain("Wire");
    expect(source).toContain('import type { OrderKey } from "./model";');
    expect(output.publicTypes).not.toContain("OrderWire");
  });

  it("does not meet a record that is itself called Wire", () => {
    // The record type is imported into the module that declares the mapping.
    // Were the mapping named `Wire`, this client would declare the name twice.
    const source = adapt([field("amount", text)], {}, "Wire").files[0]?.content ?? "";

    expect(source).toContain('import type { Wire, WireKey, wireInputSchema } from "./model";');
    expect(source).toContain("export type WireWire = OnTheWire<Wire>;");
    expect(source).not.toMatch(/^type Wire\b/m);
  });
});

const between = (source: string, from: string, to: string): string =>
  source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));

describe("no method rejects", () => {
  it("builds and sends a request inside one try, so whatever throws is a reply", () => {
    const source = client([field("total", text)]);
    const call = between(source, "const call = async (", "return {\nlist:");

    // The caller's own `headers` function, a key or a body that cannot be
    // written down, and a `fetch` that throws where it should reject were all
    // evaluated before any handler was attached, and came back as rejections.
    expect(call).toContain("try {");
    expect(call.indexOf("try {")).toBeLessThan(call.indexOf("address()"));
    expect(call.indexOf("try {")).toBeLessThan(call.indexOf("options.headers()"));
    expect(call.indexOf("try {")).toBeLessThan(call.indexOf("JSON.stringify(body)"));
    expect(call).toContain("await send(address(), {");
    expect(call).toContain('return { kind: "unreachable", cause };');
    // Nothing is chained on outside it.
    expect(source).not.toContain(".then(");
  });

  it("works out an address inside that try too: a key can be text no URL carries", () => {
    const source = client([field("total", text)]);

    // `encodeURIComponent` throws on half a surrogate pair.
    expect(source).toContain('const reply = await call(() => one(id), "GET");');
    expect(source).toContain('const reply = await call(() => one(id), "PUT", body, version);');
    expect(source).toContain(
      'const reply = await call(() => one(id), "DELETE", undefined, version);',
    );
    expect(source).toContain('const reply = await call(() => collection, "POST", body);');
  });
});

describe("no reply breaks its own type", () => {
  it("takes a 422 for these routes' own only when it has their shape", () => {
    const source = client([field("total", text)]);
    const issues = between(source, "const issuesIn = ", "export const createOrderClient");

    // Any JSON at all used to be read for its `issues`: `null` threw, and
    // another server's 422 came back as `invalid` with no issues in it.
    expect(issues).toContain('value["error"] === "invalid"');
    expect(issues).toContain('Array.isArray(value["issues"])');
    expect(issues).toContain('value["issues"].every(isIssue)');
    expect(source).toContain(
      'return issues === UNDECODED ? unexpected(reply.response) : { kind: "invalid", issues };',
    );
  });

  it("takes a record only for an object, and a page only for a list of them and a count", () => {
    const source = client([field("total", text)]);

    // `null` under a 200 was handed back as a record.
    expect(between(source, "const recordIn = ", "};")).toContain(
      "return isObject(value) ? typed<OrderWire>(value) : UNDECODED;",
    );
    expect(between(source, "const pageIn = ", "};")).toContain('Array.isArray(value["items"]) &&');
    expect(between(source, "const pageIn = ", "};")).toContain(
      'typeof value["total"] === "number"',
    );
  });

  it("declares a reader only for a reply some method gets", () => {
    const listOnly = client([field("total", lines)], { operations: ["list"] });
    const narrowed = client([field("total", text)], { operations: ["list"] });
    const readOnly = client([field("total", text)], { operations: ["read"] });
    const deleteOnly = client([field("total", text)], { operations: ["delete"] });

    // Each of these, declared and unused, fails the build under noUnusedLocals.
    expect(listOnly).toContain("const pageIn = ");
    expect(listOnly).not.toContain("const recordIn = ");
    expect(listOnly).not.toContain("const issuesIn = ");
    // A list that can be narrowed can be told its filter's value is not one.
    expect(narrowed).toContain("const issuesIn = ");
    expect(narrowed).not.toContain("too_large");
    expect(readOnly).toContain("const recordIn = ");
    expect(readOnly).not.toContain("const pageIn = ");
    expect(readOnly).not.toContain("const issuesIn = ");
    expect(deleteOnly).not.toContain("isObject");
    expect(deleteOnly).not.toContain("typed");
  });
});

describe("what a client declares, a method uses", () => {
  it("has the collection's address only where a method asks the collection", () => {
    const one = ["read", "update", "delete"] as const;
    const without = client([field("total", text)], { operations: one });

    // Only list and create read it. It was declared for every client, and so
    // was an unused local in the seven subsets with neither.
    expect(without).not.toContain("const collection");
    expect(without).toContain("const one = (id: OrderKey): string =>");
    expect(client([field("total", text)], { operations: ["list"] })).toContain(
      'const collection = base === "" ? "/" : base;',
    );
    expect(client([field("total", text)], { operations: ["create"] })).toContain(
      'const collection = base === "" ? "/" : base;',
    );
  });
});

describe("a key no address can end in", () => {
  const whole: FieldShape = { kind: "number", integer: true };
  const uuid: FieldShape = { kind: "string", format: "uuid" };
  const GUARD = 'if (unaddressable(id)) return { kind: "not_found" };';
  const guards = (source: string): number => source.split(GUARD).length - 1;

  it("is answered not_found by every method that addresses one record, before a request is made", () => {
    const source = client([field("slug", text), field("total", text)], { key: "slug" });

    // Every URL parser resolves `.` and `..` away, percent-encoded or not, and
    // the empty text is the collection's own address. A request for one of
    // them was sent, and arrived somewhere else: `read(".")` asked for the
    // list, and `remove("..")` sent a DELETE to whatever is mounted above.
    expect(source).toContain(
      'const unaddressable = (id: OrderKey): boolean => id === "" || id === "." || id === "..";',
    );
    expect(guards(source)).toBe(4);
    // The first thing each of the four does, so nothing is built and nothing sent.
    expect(source).toContain(["read: async (id) => {", GUARD].join("\n"));
    expect(source).toContain(["update: async (id, body, version) => {", GUARD].join("\n"));
    expect(source).toContain(["revise: async (id, changes, version) => {", GUARD].join("\n"));
    expect(source).toContain(["remove: async (id, version) => {", GUARD].join("\n"));
  });

  it("is asked of a uuid too, which is text to the compiler and to a URL", () => {
    // No uuid is one of the three, so the server would answer 404 were it
    // asked. It is not what gets asked: the address is rewritten on the way.
    expect(guards(client([field("total", text)]))).toBe(4);
    expect(guards(client([field("id", uuid), field("total", text)]))).toBe(4);
  });

  it("is not declared for a whole-number key, which is never written as one of them", () => {
    const source = client([field("number", whole), field("total", text)], { key: "number" });

    // Declared, it would compare a number with text, which does not compile.
    expect(source).not.toContain("unaddressable");
    expect(source).toContain('const reply = await call(() => one(id), "GET");');
  });

  it("is declared only where a method addresses one record, and guards the methods there are", () => {
    const fields = [field("slug", text), field("total", text)];
    const collectionOnly = client(fields, { key: "slug", operations: ["list", "create"] });
    const readOnly = client(fields, { key: "slug", operations: ["read"] });

    // Declared and unused, it fails the build under noUnusedLocals.
    expect(collectionOnly).not.toContain("unaddressable");
    expect(readOnly).toContain("const unaddressable = ");
    expect(guards(readOnly)).toBe(1);
  });
});

describe("a body over the limit", () => {
  it("is a reply of its own on the two methods that send a body", () => {
    const source = client([field("total", text)]);

    expect(between(source, "export type OrderCreateReply", ";\n")).toContain(
      '| Readonly<{ kind: "too_large" }>',
    );
    expect(between(source, "export type OrderUpdateReply", ";\n")).toContain(
      '| Readonly<{ kind: "too_large" }>',
    );
    expect(between(source, "export type OrderReviseReply", ";\n")).toContain(
      '| Readonly<{ kind: "too_large" }>',
    );
    expect(between(source, "export type OrderImportReply", ";\n")).toContain(
      '| Readonly<{ kind: "too_large" }>',
    );
    // On the four methods that send a body: a create, a file of them, a
    // replace and a revise.
    expect(
      source.match(/if \(reply\.response\.status === 413\) return \{ kind: "too_large" \};/g),
    ).toHaveLength(4);
    expect(between(source, "export type OrderReadReply", ";\n")).not.toContain("too_large");
    expect(between(source, "export type OrderListReply", ";\n")).not.toContain("too_large");
  });
});

describe("the key decides whether a create can conflict", () => {
  it("has no conflict reply for a key the server mints", () => {
    const source = client([field("total", text)]);

    expect(between(source, "export type OrderCreateReply", ";\n")).not.toContain("conflict");
    expect(between(source, "create: async (body) => {", "},\n")).not.toContain("=== 409");
    // Without an update there is no revise, and then nothing answers 409.
    expect(client([field("total", text)], { operations: ["read", "create"] })).not.toContain(
      "conflict",
    );
  });

  it("has one on a revise whoever mints the key: the record was written to meanwhile", () => {
    const source = client([field("total", text)]);

    expect(between(source, "export type OrderReviseReply", ";\n")).toContain(
      '| Readonly<{ kind: "conflict" }>',
    );
    expect(between(source, "revise: async (id, changes, version) => {", "},\n")).toContain(
      'if (reply.response.status === 409) return { kind: "conflict" };',
    );
  });
});

describe("a record's version", () => {
  it("is handed over with every record that is answered, where the answer said it", () => {
    const source = client([field("total", text)]);

    expect(source).toContain('const version = response.headers.get("etag");');
    // Spread, so that a reply without one has no `version` at all: under
    // `exactOptionalPropertyTypes` an `undefined` there would not compile.
    expect(source).toContain("return version === null ? {} : { version };");
    expect(
      ["found", "created", "replaced", "revised"].filter((kind) =>
        source.includes(`{ kind: "${kind}", record, ...versionIn(reply.response) }`),
      ),
    ).toEqual(["found", "created", "replaced", "revised"]);
  });

  it("goes back as If-Match with a write that names it, and not with one that does not", () => {
    const source = client([field("total", text)]);

    expect(source).toContain('...(version === undefined ? {} : { "if-match": version }),');
    expect(source).toContain(
      "update: (id: OrderKey, body: OrderBody, version?: string) => Promise<OrderUpdateReply>;",
    );
  });

  it("can be found to be another's: a write that named it is told so, and wrote nothing", () => {
    const source = client([field("total", text)]);
    const told = (from: string): string => between(source, from, "},\n");

    expect(
      ["OrderUpdateReply", "OrderReviseReply", "OrderRemoveReply"].map((type) =>
        between(source, `export type ${type}`, ";\n").includes('Readonly<{ kind: "changed" }>'),
      ),
    ).toEqual([true, true, true]);
    expect(
      [
        "update: async (id, body, version) => {",
        "revise: async (id, changes, version) => {",
        "remove: async (id, version) => {",
      ].map((method) =>
        told(method).includes('if (reply.response.status === 412) return { kind: "changed" };'),
      ),
    ).toEqual([true, true, true]);
    // A create writes over nothing, and a read writes nothing.
    expect(between(source, "export type OrderCreateReply", ";\n")).not.toContain("changed");
    expect(between(source, "export type OrderReadReply", ";\n")).not.toContain("changed");
  });

  it("has one for a key the client mints", () => {
    const source = client([field("slug", text)], { key: "slug" });

    expect(source).toContain('Readonly<{ kind: "conflict" }>');
    expect(source).toContain('if (reply.response.status === 409) return { kind: "conflict" };');
  });
});

describe("what the adapter reports", () => {
  it("names the module, the factory and every exported type", () => {
    const output = adapt([field("total", text)]);

    expect(output.module).toBe("client");
    expect(output.publicValues).toEqual(["createOrderClient"]);
    expect(output.publicTypes).toEqual([
      "OrderClient",
      "OrderClientOptions",
      "OrderBody",
      "OrderPatch",
      "OrderWire",
      "OrderFailure",
      "OrderListReply",
      "OrderListCsvReply",
      "OrderReadReply",
      "OrderCreateReply",
      // What a file of records sent to the create is answered.
      "OrderImportReply",
      "OrderUpdateReply",
      "OrderReviseReply",
      "OrderRemoveReply",
    ]);
  });

  it("says what a file sent to the create can be answered, for a page that sends one", () => {
    const output = adapt([field("total", text)]);

    expect(output.calls?.imported).toEqual({
      name: "createFromCsv",
      done: "ok",
      others: ["invalid", "malformed", "too_large", "unreachable", "unexpected"],
    });
    // A file somebody picked is sent as its bytes, untouched: read as text, a
    // byte that is not UTF-8 would be stored as a stand-in character.
    expect(client([field("total", text)])).toContain(
      "createFromCsv: (csv: string | Blob) => Promise<OrderImportReply>;",
    );
    // Nothing to send one to where there is no create.
    expect(adapt([field("total", text)], { operations: ["list"] }).calls?.imported).toBeUndefined();
  });
});

describe("what the adapter says its list is narrowed by", () => {
  // For generated code that narrows a list and has to type what it asks for:
  // a page's controls.

  it("is the routes' own filter type, and the module that declares it", () => {
    expect(adapt([field("total", text)]).calls?.filter).toEqual({
      type: "OrderFilter",
      module: "repository",
    });
  });

  it("is that type where only a range narrows the list", () => {
    expect(adapt([field("price", fraction)]).calls?.filter).toEqual({
      type: "OrderFilter",
      module: "repository",
    });
  });

  it("is nothing where there is no list to narrow, or nothing narrows it", () => {
    expect(
      adapt([field("total", text), field("price", fraction)], { operations: ["read", "create"] })
        .calls?.filter,
    ).toBeUndefined();
    expect(adapt([field("total", lines)]).calls?.filter).toBeUndefined();
  });
});

describe("what the adapter says its list is put in order by", () => {
  // For generated code that asks for a list in an order and has to type what
  // it asks with: a table's headings, and the page that holds what they chose.

  it("is the routes' own sort type, and the module that declares it", () => {
    expect(adapt([field("total", text)]).calls?.sort).toEqual({
      type: "OrderSort",
      module: "repository",
    });
  });

  it("is there for a list that is narrowed by nothing, which is still put in order", () => {
    // Narrowed by none of its fields, and still sorted: by the key it was given.
    const output = adapt([field("total", lines)]);

    expect(output.calls?.filter).toBeUndefined();
    expect(output.calls?.sort).toEqual({ type: "OrderSort", module: "repository" });
  });

  it("is nothing where there is no list to put in order", () => {
    expect(
      adapt([field("total", text)], { operations: ["read", "create"] }).calls?.sort,
    ).toBeUndefined();
  });
});

describe("what the adapter says its methods answer", () => {
  // For generated code that calls the client and has to be ready for every
  // reply: a page, which has a sentence for each.

  it("names the client's type and, for each operation, the method that performs it", () => {
    const calls = adapt([field("total", text)]).calls;

    expect(calls?.clientType).toBe("OrderClient");
    expect(calls?.factory).toBe("createOrderClient");
    expect(
      Object.entries(calls?.methods ?? {}).map(([operation, method]) => [operation, method.name]),
    ).toEqual([
      ["list", "list"],
      ["read", "read"],
      ["create", "create"],
      ["update", "update"],
      // Not what the operation is called: `delete` is no name for a method.
      ["delete", "remove"],
    ]);
  });

  it("says what each was called for, and every other way it can end", () => {
    const { methods } = adapt([field("total", text)]).calls ?? { methods: {} };

    expect(methods.list).toEqual({
      name: "list",
      done: "ok",
      // A list that can be narrowed can be told its filter is not a value.
      others: ["invalid", "unreachable", "unexpected"],
    });
    expect(methods.create).toEqual({
      name: "create",
      done: "created",
      others: ["invalid", "too_large", "unreachable", "unexpected"],
    });
    expect(methods.update).toEqual({
      name: "update",
      done: "replaced",
      others: [
        "invalid",
        "too_large",
        "not_found",
        "conflict",
        "changed",
        "unreachable",
        "unexpected",
      ],
    });
    expect(methods.delete).toEqual({
      name: "remove",
      done: "removed",
      others: ["not_found", "conflict", "changed", "unreachable", "unexpected"],
    });
  });

  it("has an entry for the operations the resource has, and for no other", () => {
    const calls = adapt([field("total", text)], { operations: ["list", "read"] }).calls;

    expect(Object.keys(calls?.methods ?? {})).toEqual(["list", "read"]);
  });

  it("agrees with the reply types it wrote, kind for kind", () => {
    const output = adapt([field("total", text)]);
    const source = output.files[0]?.content ?? "";
    const kindsOf = (name: string): readonly string[] =>
      [
        ...(source
          .slice(source.indexOf(`export type ${name} =`))
          .split(";\n")[0]
          ?.matchAll(/kind: "([a-z_]+)"/g) ?? []),
      ].map((match) => match[1] ?? "");
    const said = (operation: "list" | "create" | "update" | "delete"): readonly string[] => {
      const method = output.calls?.methods[operation];

      return method === undefined ? [] : [method.done, ...method.others];
    };

    // The failure type is a name in each union and not two more kinds, so the
    // two every method shares are added to what was read out of the text.
    expect(said("list")).toEqual([...kindsOf("OrderListReply"), "unreachable", "unexpected"]);
    expect(said("create")).toEqual([...kindsOf("OrderCreateReply"), "unreachable", "unexpected"]);
    expect(said("update")).toEqual([...kindsOf("OrderUpdateReply"), "unreachable", "unexpected"]);
    expect(said("delete")).toEqual([...kindsOf("OrderRemoveReply"), "unreachable", "unexpected"]);
  });
});

describe("a revise", () => {
  it("sends any of the body's fields, each as it is or as null, by PATCH", () => {
    const source = client([field("total", text)]);

    expect(source).toContain(
      "export type OrderPatch = { readonly [Field in keyof OrderBody]?: OrderBody[Field] | null };",
    );
    expect(source).toContain(
      "revise: (id: OrderKey, changes: OrderPatch, version?: string) => Promise<OrderReviseReply>;",
    );
    expect(source).toContain('const reply = await call(() => one(id), "PATCH", changes, version);');
    expect(source).toContain('{ kind: "revised", record, ...versionIn(reply.response) };');
  });

  it("is there with an update and not without one", () => {
    const readOnly = client([field("total", text)], { operations: ["list", "read", "create"] });

    expect(readOnly).not.toContain("revise");
    expect(readOnly).not.toContain("OrderPatch");
    expect(adapt([field("total", text)]).publicTypes).toEqual(
      expect.arrayContaining(["OrderPatch", "OrderUpdateReply", "OrderReviseReply"]),
    );
    expect(
      adapt([field("total", text)], { operations: ["list", "read", "create"] }).publicTypes,
    ).not.toContain("OrderPatch");
  });
});

describe("a client for routes that ask who is calling", () => {
  // That a guarded route *answers* 401 and 403 is asserted where it runs (a
  // created project's own tests). Here it is what the client makes of them:
  // a kind of reply for each answer the route can give, and for no other.

  const guarded = (access: Guard["access"], options: ResourceOptions = {}): string => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("total", text)], diagnostics: [] },
      options,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const kit = emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      guard: { access, challenge: "Bearer" },
    });

    return fetchAdapter({ resource: outcome.value, server: kit.binding }).files[0]?.content ?? "";
  };
  /** The declaration of one reply type, from its name to the semicolon that ends it. */
  const replyType = (source: string, name: string): string =>
    source.slice(source.indexOf(`export type ${name} =`)).split(";\n")[0] ?? "";
  /** One method of the client, from its first line to the next method's. */
  const method = (source: string, name: string, next: string): string =>
    source.slice(source.indexOf(`${name}: async (`), source.indexOf(`${next}: async (`));
  const anyone = { kind: "anyone" } as const;
  const signedIn = { kind: "signed-in" } as const;
  const maintainers = { kind: "roles", roles: ["maintainer"] } as const;

  it("is the client it always was where nothing is asked of a caller", () => {
    const open = client([field("total", text)]);

    expect(open).not.toContain("unauthenticated");
    expect(open).not.toContain("forbidden");
    // Rules that open everything to anyone are no rules, to the client as to the routes.
    expect(
      guarded({ list: anyone, read: anyone, create: anyone, update: anyone, delete: anyone }),
    ).toBe(open);
  });

  it("gives each method the refusals its own route can answer with, and no other", () => {
    const source = guarded({
      list: anyone,
      read: signedIn,
      create: maintainers,
      update: maintainers,
      delete: maintainers,
    });

    expect(replyType(source, "OrderListReply")).not.toContain("unauthenticated");
    expect(replyType(source, "OrderReadReply")).toContain('kind: "unauthenticated"');
    // Whoever is signed in may read: nobody known is ever refused it.
    expect(replyType(source, "OrderReadReply")).not.toContain("forbidden");
    expect(replyType(source, "OrderCreateReply")).toContain('kind: "unauthenticated"');
    expect(replyType(source, "OrderCreateReply")).toContain('kind: "forbidden"');
    expect(replyType(source, "OrderRemoveReply")).toContain('kind: "forbidden"');
  });

  it("reads a 401 and a 403 as those kinds, before anything the body says", () => {
    const source = guarded({
      list: anyone,
      read: signedIn,
      create: maintainers,
      update: maintainers,
      delete: maintainers,
    });
    const create = method(source, "create", "update");
    const read = method(source, "read", "create");

    expect(create).toContain(
      'if (reply.response.status === 401) return { kind: "unauthenticated" };',
    );
    expect(create).toContain('if (reply.response.status === 403) return { kind: "forbidden" };');
    expect(create.indexOf("status === 403")).toBeLessThan(create.indexOf("status === 413"));
    expect(read).toContain("status === 401");
    expect(read).not.toContain("status === 403");
    expect(method(source, "list", "read")).not.toContain("status === 401");
  });

  it("holds a revise to the rule for an update", () => {
    const source = guarded({
      list: anyone,
      read: anyone,
      create: anyone,
      update: maintainers,
      delete: anyone,
    });

    expect(replyType(source, "OrderReviseReply")).toContain('kind: "forbidden"');
    expect(method(source, "revise", "remove")).toContain("status === 403");
    expect(method(source, "create", "update")).not.toContain("status === 401");
  });

  it("takes an operation its rules leave out for one that is shut, as the routes do", () => {
    const source = guarded({ list: signedIn, read: signedIn });

    expect(replyType(source, "OrderRemoveReply")).toContain('kind: "forbidden"');
  });
});
