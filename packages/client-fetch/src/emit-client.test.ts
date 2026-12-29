import type { FieldNode, FieldShape, RemoteRoutes } from "@formationjs/core";
import type { Operation, ReferenceTarget, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import type { ClientAdapterOutput, Guard } from "@formationjs/server-kit";
import { emitServerKit, emitWebKit } from "@formationjs/server-kit";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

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
    // Text held to a length, so that every order of the list has a cursor.
    const source = client([field("total", { kind: "string", max: { value: 40 } })], {
      operations: ["list"],
    });

    expect(source).toContain(
      'import type { OrderFilter, OrderPage, OrderSort } from "./repository";',
    );
    expect(source).toContain('import type { OrderIssue } from "./handlers";');
    expect(source).toContain(
      "list: (query?: Readonly<{ limit?: number; offset?: number; after?: string; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListReply>;",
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
      "list: (query?: Readonly<{ limit?: number; offset?: number; after?: string; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListReply>;",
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

  // The two faults a client can have in what it declares, as the compiler
  // numbers them: a name that is used and declared nowhere, and (where the
  // code lands, under `noUnusedLocals`) one that is declared and used nowhere.
  // The second list is every way TypeScript says "unused".
  const UNDECLARED: readonly number[] = [2304, 2552];
  const UNUSED: readonly number[] = [6133, 6192, 6196, 6198];

  /**
   * What the compiler says of each module's names, with the modules they
   * import from left unresolved (an import that is not found is another
   * number, and its names are then `any`, which is all this asks of them).
   * One program for all of them: the library's own declarations are read once.
   */
  const nameFaults = (sources: Readonly<Record<string, string>>): readonly string[] => {
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      types: [],
      strict: true,
      noUnusedLocals: true,
      noEmit: true,
      noResolve: true,
      skipLibCheck: true,
    };
    const host = ts.createCompilerHost(options);
    const held = (path: string): string | undefined => sources[path.replace(/^.*\//, "")];
    const program = ts.createProgram({
      rootNames: Object.keys(sources).map((name) => `/clients/${name}`),
      options,
      host: {
        ...host,
        fileExists: (path) => held(path) !== undefined || host.fileExists(path),
        readFile: (path) => held(path) ?? host.readFile(path),
        getSourceFile: (path, version, ...rest) => {
          const source = path.startsWith("/clients/") ? held(path) : undefined;

          return source === undefined
            ? host.getSourceFile(path, version, ...rest)
            : ts.createSourceFile(path, source, version);
        },
      },
    });

    return ts
      .getPreEmitDiagnostics(program)
      .filter((entry) => [...UNDECLARED, ...UNUSED].includes(entry.code))
      .map(
        (entry) =>
          `${entry.file?.fileName.replace("/clients/", "") ?? ""}: TS${entry.code} ${ts.flattenDiagnosticMessageText(entry.messageText, " ")}`,
      );
  };

  const OPERATIONS: readonly Operation[] = ["list", "read", "create", "update", "delete"];
  // Every set of operations a resource can have: thirty-one of them.
  const OPERATION_SETS: readonly (readonly Operation[])[] = Array.from({ length: 31 }, (_, at) =>
    OPERATIONS.filter((_operation, bit) => (((at + 1) >> bit) & 1) === 1),
  );
  const line: ReferenceTarget = {
    name: "Line",
    plural: "Lines",
    slug: "lines",
    key: { name: "id", type: "uuid", origin: "added", mintedBy: "server" },
    operations: OPERATIONS,
  };

  it("declares every name it uses and uses every name it declares, whatever the operations", () => {
    // A resource that only deletes and is pointed at by another had a reader
    // for what points at it, written with a decoder that was not: the decoder
    // was declared by one question (does any method read a record?) and used
    // by another (can a remove be told what points?). So it is asked of every
    // set of operations, pointed at and not, narrowed and not, and of both the
    // key a URL can mistake and the one it cannot.
    const sources = Object.fromEntries(
      OPERATION_SETS.flatMap((operations) =>
        [
          { shape: "text", fields: [field("id", text), field("total", text)] },
          { shape: "lines", fields: [field("total", lines)] },
        ].flatMap(({ shape, fields }) =>
          [[], [{ from: line, field: "orderId" }]].map((referrers) => [
            `${shape}-${operations.join("-")}-${referrers.length === 0 ? "alone" : "pointed-at"}.ts`,
            client(fields, { operations, referrers }),
          ]),
        ),
      ),
    );

    expect(Object.keys(sources)).toHaveLength(124);
    expect(nameFaults(sources)).toEqual([]);
  }, 120_000);

  it("does the same over somebody else's routes, whose readers are other ones", () => {
    const routes: RemoteRoutes = {
      collection: "/orders",
      list: { statuses: [200], items: "data", paging: { kind: "whole" }, parameters: [] },
      read: { statuses: [200], record: undefined },
      create: { statuses: [200, 201], record: "data" },
      update: { statuses: [200], record: undefined, method: "PATCH" },
      delete: { statuses: [200, 204] },
    };
    const sources = Object.fromEntries(
      OPERATION_SETS.map((operations) => {
        const outcome = resourceFromForm(
          { name: "Order", fields: [field("id", text), field("total", text)], diagnostics: [] },
          { operations },
        );

        if (outcome.kind === "failed") throw new Error("resource did not derive");

        const kit = emitWebKit({
          resource: outcome.value,
          schemaModule: "schema",
          schemaExport: "orderSchema",
          schemaOrigin: "generated",
        });

        return [
          `remote-${operations.join("-")}.ts`,
          fetchAdapter({
            resource: outcome.value,
            server: kit.binding,
            // Only the routes the resource has operations for, as a document
            // that describes fewer gives fewer.
            routes: {
              collection: routes.collection,
              ...Object.fromEntries(
                operations.map((operation) => [operation, routes[operation]] as const),
              ),
            },
          }).files[0]?.content ?? "",
        ];
      }),
    );

    expect(Object.keys(sources)).toHaveLength(31);
    expect(nameFaults(sources)).toEqual([]);
  }, 120_000);

  it("does not take a field's name, in the type of what points at a record, for a use of a helper", () => {
    // What points is written out as text in a type: `field: "versionIn"`. Were
    // that read as a call, a helper nothing calls would be declared for it.
    const source = client([field("total", lines)], {
      operations: ["delete"],
      referrers: [{ from: line, field: "versionIn" }],
    });

    expect(source).toContain('field: "versionIn"');
    expect(source).toContain("const referrerIn = ");
    expect(source).toContain("const decode = ");
    expect(source).not.toContain("const versionIn = ");
    expect(nameFaults({ "named-as-a-helper.ts": source })).toEqual([]);
  }, 120_000);

  it("is told of a name that is missing, and of one nothing uses: the check above can fail", () => {
    expect(
      nameFaults({
        "missing.ts": "export const answer = (): unknown => UNDECODED;",
        "unused.ts": 'const UNDECODED = Symbol("undecoded");\nexport const answer = 1;',
      }),
    ).toEqual([
      "missing.ts: TS2304 Cannot find name 'UNDECODED'.",
      "unused.ts: TS6133 'UNDECODED' is declared but its value is never read.",
    ]);
  }, 120_000);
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

  it("names the update's second method, for whatever has to know every method that writes", () => {
    const output = adapt([field("total", text)]);

    // Not an operation, so not among `methods`: said beside them, as the
    // other two methods with no operation of their own are.
    expect(Object.keys(output.calls?.methods ?? {})).not.toContain("revise");
    expect(output.calls?.revised).toEqual({
      name: "revise",
      done: "revised",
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
    // The method it names is the one the client has.
    expect(client([field("total", text)])).toContain("revise: async (id, changes, version) => {");
    // No update, no second method of it.
    expect(
      adapt([field("total", text)], { operations: ["list", "create"] }).calls?.revised,
    ).toBeUndefined();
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
    const methods = adapt([field("total", text)]).calls?.methods;

    expect(methods?.list).toEqual({
      name: "list",
      done: "ok",
      // A list that can be narrowed can be told its filter is not a value.
      others: ["invalid", "unreachable", "unexpected"],
    });
    expect(methods?.create).toEqual({
      name: "create",
      done: "created",
      others: ["invalid", "too_large", "unreachable", "unexpected"],
    });
    expect(methods?.update).toEqual({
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
    expect(methods?.delete).toEqual({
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

describe("which orders a list takes a cursor in, in the client's types", () => {
  const short: FieldShape = { kind: "string", max: { value: 40 } };

  it("takes `after` beside a sort that has a cursor, and not beside one that has none", () => {
    const source = client([field("name", short), field("notes", text)], { operations: ["list"] });

    // Two shapes: one with `after` and the sorts a cursor is made for, each by
    // name, and one with any sort and no `after`. A query sorted by `notes`
    // with an `after` in it is neither, and does not compile.
    expect(source).toContain(
      'list: (query?: Readonly<{ limit?: number; offset?: number; filter?: OrderFilter }> & (Readonly<{ after?: string; sort?: OrderSort & Readonly<{ by: "id" | "name" }> }> | Readonly<{ after?: never; sort?: OrderSort }>)) => Promise<OrderListReply>;',
    );
    // The file of the same list is asked for the same way.
    expect(source).toContain(
      'listCsv: (query?: Readonly<{ limit?: number; offset?: number; filter?: OrderFilter }> & (Readonly<{ after?: string; sort?: OrderSort & Readonly<{ by: "id" | "name" }> }> | Readonly<{ after?: never; sort?: OrderSort }>)) => Promise<OrderListCsvReply>;',
    );
    expect(source).toContain(
      [
        "   * A page with no `next` is the last, except where the list is sorted by a",
        "   * field of long text. Such an order has no cursor, which is why this takes",
        "   * no `after` beside it: no page of it has a `next`, the routes refuse",
        "   * `after`, and it is read on by `offset`, as far as `total`.",
      ].join("\n"),
    );
    // Nothing a resource could not then be named for.
    expect(source).not.toContain("Exclude<");
  });

  it("is one shape, with `after` and any sort, where every order has a cursor", () => {
    const source = client([field("name", short)], { operations: ["list"] });

    expect(source).toContain(
      "list: (query?: Readonly<{ limit?: number; offset?: number; after?: string; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListReply>;",
    );
    expect(source).toContain("   * A page with no `next` is the last.");
    expect(source).not.toContain("field of long text");
  });

  it("takes no `after` at all, and reads no `next`, where the key is text with no small maximum", () => {
    const source = client([field("slug", text), field("name", short)], {
      key: "slug",
      operations: ["list"],
    });

    // One shape, with any sort and no `after` to give: every cursor would
    // hold the key, so no order has one.
    expect(source).toContain(
      "list: (query?: Readonly<{ limit?: number; offset?: number; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListReply>;",
    );
    expect(source).toContain(
      "listCsv: (query?: Readonly<{ limit?: number; offset?: number; filter?: OrderFilter; sort?: OrderSort }>) => Promise<OrderListCsvReply>;",
    );
    expect(source).toContain(
      [
        "   * A page of the list, which is read on by `offset`, as far as the page's",
        "   * `total`. This list has no cursor, in any order: a cursor holds a record's",
        "   * key, and the key here is text of no length a cursor has room for. So a",
        "   * page has no `next`, and this takes no `after`, which the routes refuse.",
      ].join("\n"),
    );
    // Nothing is written into a query, or looked for in a page, that the
    // types have no word for.
    expect(source).not.toContain("query.after");
    expect(source).not.toContain('value["next"]');
    expect(source).toContain('typeof value["total"] === "number"');
    // A key held to a length a cursor has room for is a list with one.
    const capped = client([field("slug", { kind: "string", max: { value: 256 } })], {
      key: "slug",
      operations: ["list"],
    });

    expect(capped).toContain("query.after === undefined");
    expect(capped).toContain('(value["next"] === undefined || typeof value["next"] === "string")');
  });

  it("says what a list read from `next` to `next` shows, and how to watch one", () => {
    const stamp = (name: string, shape: FieldShape): FieldNode => ({
      ...field(name, shape),
      readOnly: true,
    });
    const said = (...stamps: readonly FieldNode[]): string =>
      client([field("name", short), ...stamps], { operations: ["list"] });
    const shown = [
      "   * records that follow. A list read that way to its end shows once every",
      "   * record that was there when the reading began and is still there. One",
    ];
    const stamped = said(stamp("createdAt", { kind: "date", time: true, encoding: "iso-string" }));
    const byDay = said(stamp("createdOn", { kind: "date", time: false, encoding: "iso-string" }));

    // Stamped with the moment it was made, a new record is last, usually, and
    // the list is watched from an earlier place.
    expect(stamped).toContain(
      [
        ...shown,
        "   * written meanwhile may be shown or not. With no `sort` a new record is",
        "   * usually after the place reached, so to watch the list for new records",
        "   * read on with no `sort` from an earlier `next`, and drop what was already",
        "   * seen.",
      ].join("\n"),
    );
    // With no stamp the list is in the order of its keys, and that advice is
    // untrue: a new key is as likely before a place as after it, and a
    // client that followed it was never shown most new records.
    expect(said()).toContain(
      [
        ...shown,
        "   * written meanwhile may be shown or not. With no `sort` the list is in the",
        "   * order of its keys, and a new record lands anywhere in it: to watch the",
        "   * list for new records, read it again, and not on from a `next` that was",
        "   * kept.",
      ].join("\n"),
    );
    expect(said()).not.toContain("earlier `next`");
    // Stamped with a day only, it is so among the records of its day.
    expect(byDay).toContain(
      [
        ...shown,
        "   * written meanwhile may be shown or not. With no `sort` the list goes by",
        "   * the day a record was made and then by its key, so a new record is",
        "   * anywhere among those of its day: to watch the list for new records,",
        "   * read it again, and not on from a `next` that was kept.",
      ].join("\n"),
    );
    expect(byDay).not.toContain("earlier `next`");
    expect(stamped).not.toContain("whatever is written");
  });

  it("takes `after` with no sort only, where the key's name gave way and every sort left is long text", () => {
    // The one way a list with a cursor has no sort with one. A sort by the
    // key always has a cursor, so there is none only where no sort is by the
    // key: `-notes` beside `notes` is asked for as `notes` largest first, so
    // the key's name is not a sort (`sortFields`), and `notes` is long text.
    const source = client(
      [field("-notes", { kind: "string", max: { value: 10 } }), field("notes", text)],
      { key: "-notes", operations: ["list"] },
    );

    expect(source).toContain(
      "(Readonly<{ after?: string; sort?: never }> | Readonly<{ after?: never; sort?: OrderSort }>)) => Promise<OrderListReply>;",
    );
    // A key the server adds is a sort, and a uuid: such a list always has
    // a sort with a cursor, whatever else it is sorted by.
    expect(client([field("notes", text)], { operations: ["list"] })).toContain(
      'Readonly<{ after?: string; sort?: OrderSort & Readonly<{ by: "id" }> }>',
    );
  });
});

describe("a list read on from a cursor, run", () => {
  type ListReply = Readonly<{ kind: string; page?: Readonly<{ next?: unknown }> }>;
  type Query = Readonly<{ limit?: number; offset?: number; after?: string }>;

  /** The emitted client over a `fetch` that answers `body`, with every address it asked at. */
  const listing = async (
    body: unknown,
  ): Promise<
    Readonly<{ list: (query?: Query) => Promise<ListReply>; asked: () => readonly string[] }>
  > => {
    const { outputText } = ts.transpileModule(client([field("total", text)]), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    const module = (await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
    )) as Readonly<{
      createOrderClient: (
        options: unknown,
      ) => Readonly<{ list: (query?: Query) => Promise<ListReply> }>;
    }>;
    const send = vi.fn((_url: string) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const { list } = module.createOrderClient({
      url: "https://api.example.com/orders",
      fetch: send,
    });

    return { list, asked: () => send.mock.calls.map(([url]) => url) };
  };

  it("sends `after` as it was handed over, and hands back the page's `next`", async () => {
    const { list, asked } = await listing({ items: [], total: 3, next: "5b6e756c6c5d" });
    const reply = await list({ limit: 2, after: "5b5d" });

    expect(asked()).toEqual(["https://api.example.com/orders?limit=2&after=5b5d"]);
    expect(reply).toEqual({ kind: "ok", page: { items: [], total: 3, next: "5b6e756c6c5d" } });
  });

  it("takes a page with no `next` as the last, and one whose `next` is no text as no answer of these routes", async () => {
    const last = await listing({ items: [], total: 0 });
    const odd = await listing({ items: [], total: 0, next: 7 });

    expect(await last.list()).toEqual({ kind: "ok", page: { items: [], total: 0 } });
    expect(last.asked()).toEqual(["https://api.example.com/orders"]);
    expect(await odd.list()).toEqual({ kind: "unexpected", status: 200 });
  });
});

describe("a list asked for as CSV, run", () => {
  type CsvReply = Readonly<{ kind: string; csv?: string; rows?: number; total?: number }>;
  type Answer = Readonly<{ body: string; headers: Readonly<Record<string, string>> }>;

  /** What the emitted `listCsv` makes of one answer: the client is run, over a `fetch` that gives it. */
  const answered = async ({ body, headers }: Answer): Promise<CsvReply> => {
    const { outputText } = ts.transpileModule(client([field("total", text)]), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    const module = (await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
    )) as Readonly<{
      createOrderClient: (options: unknown) => Readonly<{ listCsv: () => Promise<CsvReply> }>;
    }>;

    return module
      .createOrderClient({
        url: "https://api.example.com/orders",
        fetch: () => Promise.resolve(new Response(body, { status: 200, headers })),
      })
      .listCsv();
  };
  const csv = (body: string, total = "7"): Promise<CsvReply> =>
    answered({
      body,
      headers: { "content-type": "text/csv; charset=utf-8", "x-total-count": total },
    });
  const rowsOf = async (body: string): Promise<number | undefined> => (await csv(body)).rows;

  it("counts the records of a file as the routes write one: rows that end with CR LF, but the first", async () => {
    expect(await rowsOf("\uFEFFid,total\r\n")).toBe(0);
    expect(await rowsOf("\uFEFFid,total\r\n1,a\r\n2,b\r\n")).toBe(2);
    // A line break inside a cell is inside quotes, and ends no row; nor does
    // one beside a quote that is written twice.
    expect(await rowsOf('\uFEFFid,total\r\n1,"a\r\nb"\r\n2,"say ""hi""\r\n"\r\n')).toBe(2);
    expect(await rowsOf('\uFEFFid,total\r\n1,"a\nb\rc"\r\n')).toBe(1);
  });

  it("never counts fewer than none: a file with nothing in it holds no records", async () => {
    // One was taken off for the row of names whether or not there was such a
    // row, so an empty file held -1 records, and a page said so.
    expect(await csv("")).toEqual({ kind: "ok", csv: "", rows: 0, total: 7 });
    expect(await rowsOf("\uFEFF")).toBe(0);
  });

  it("counts the rows of a file whose lines something on the way ended with LF, or with CR", async () => {
    // A file of two records was one of -1: no CR LF in it, and one taken off.
    expect(await rowsOf("id,total\n1,a\n")).toBe(1);
    expect(await rowsOf("id,total\n1,a\n2,b\n")).toBe(2);
    expect(await rowsOf("id,total\r1,a\r2,b\r")).toBe(2);
    expect(await rowsOf('id,total\n1,"a\nb"\n')).toBe(1);
    // And a last row with no line end after it, which is still a row.
    expect(await rowsOf("id,total\n1,a\n2,b")).toBe(2);
    expect(await rowsOf("id,total\r\n1,a")).toBe(1);
    expect(await rowsOf('id,total\r\n1,"a"')).toBe(1);
    expect(await rowsOf("id,total")).toBe(0);
  });

  it("takes how many there are in all only from a whole number, written in digits", async () => {
    expect((await csv("id,total\r\n", "12")).total).toBe(12);
    expect((await csv("id,total\r\n", "0")).total).toBe(0);
    // An empty header was `Number("")`, which is 0: a list of none.
    expect(await csv("id,total\r\n", "")).toEqual({ kind: "unexpected", status: 200 });
    expect(
      await Promise.all(
        ["1e3", "0x10", "1.5", "-1", "+1", "1 2", "twelve", "9007199254740993"].map(
          async (total) => (await csv("id,total\r\n", total)).kind,
        ),
      ),
    ).toEqual(Array.from({ length: 8 }, () => "unexpected"));
    expect(
      await answered({ body: "id,total\r\n", headers: { "content-type": "text/csv" } }),
    ).toEqual({ kind: "unexpected", status: 200 });
  });

  it("takes a file only for text/csv itself, whatever its case and its parameters", async () => {
    const typed = async (type: string): Promise<string> =>
      (
        await answered({
          body: "id,total\r\n",
          headers: { "content-type": type, "x-total-count": "0" },
        })
      ).kind;

    expect(
      await Promise.all(
        ["text/csv", "Text/CSV", "text/csv; charset=utf-8", "text/csv ;charset=utf-8"].map(typed),
      ),
    ).toEqual(["ok", "ok", "ok", "ok"]);
    // Whatever started with `text/csv` was taken for it.
    expect(
      await Promise.all(
        ["text/csvx", "text/csv-schema", "text/csv+json", "application/json", "text/plain"].map(
          typed,
        ),
      ),
    ).toEqual(Array.from({ length: 5 }, () => "unexpected"));
  });
});

describe("a client for routes that give a record to some callers and not to others", () => {
  // A rule under `records` is kept by the routes. What the client has to know
  // of it is one thing: a caller who is signed in can now be refused, where a
  // rule over the operation alone would refuse nobody who is.
  const signedIn = { kind: "signed-in" } as const;
  const everyone = {
    list: signedIn,
    read: signedIn,
    create: signedIn,
    update: signedIn,
    delete: signedIn,
  };
  const fields: readonly FieldNode[] = [
    field("title", text),
    field("members", { kind: "array", of: text }),
    { ...field("author", text), readOnly: true, caller: "creator" },
  ];
  const ruled = (
    records: Guard["records"],
    emit: typeof emitServerKit | typeof emitWebKit,
  ): string => {
    const outcome = resourceFromForm({ name: "Thread", fields, diagnostics: [] }, {});

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const kit = emit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "threadSchema",
      schemaOrigin: "generated",
      guard: {
        access: everyone,
        challenge: "Bearer",
        ...(records === undefined ? {} : { records }),
      },
    });

    return fetchAdapter({ resource: outcome.value, server: kit.binding }).files[0]?.content ?? "";
  };
  const replyType = (source: string, name: string): string =>
    source.slice(source.indexOf(`export type ${name} =`)).split(";\n")[0] ?? "";
  const REPLIES = ["List", "Read", "Create", "Update", "Remove"].map(
    (name) => `Thread${name}Reply`,
  );
  const forbidden = (source: string): readonly boolean[] =>
    REPLIES.map((name) => replyType(source, name).includes('kind: "forbidden"'));

  it("knows a signed-in caller can be refused a write, where a rule says whose a record is to change", () => {
    const source = ruled(
      {
        read: { kind: "all" },
        update: { kind: "caller-field", field: "author" },
        delete: { kind: "caller-field", field: "author" },
        seen: [],
      },
      emitServerKit,
    );

    // A create signs the record with its caller, and one whose name cannot be
    // stored is refused: so a create can be, too. Reading asks nobody's name.
    expect(forbidden(source)).toEqual([false, false, true, true, true]);
  });

  it("knows every operation can refuse where a record is hidden: a caller no record can be kept under is given none", () => {
    const hidden = {
      read: { kind: "list-field", field: "members" },
      update: { kind: "all" },
      delete: { kind: "all" },
      seen: [],
    } as const;

    expect(forbidden(ruled(hidden, emitServerKit))).toEqual([true, true, true, true, true]);
    // The same client where the routes are in another folder, or another
    // language: what a front end is written with is the same either way.
    expect(forbidden(ruled(hidden, emitWebKit))).toEqual([true, true, true, true, true]);
  });

  it("is the client it was where every record is every caller's, said aloud or not said", () => {
    const aloud = ruled(
      { read: { kind: "all" }, update: { kind: "all" }, delete: { kind: "all" }, seen: [] },
      emitServerKit,
    );
    const plain = resourceFromForm(
      { name: "Thread", fields: fields.slice(0, 2), diagnostics: [] },
      {},
    );

    // The record is still signed with whoever makes it, which is all that is
    // kept of a caller: so a create can refuse one, and nothing else can.
    expect(forbidden(aloud)).toEqual([false, false, true, false, false]);

    if (plain.kind === "failed") throw new Error("resource did not derive");

    // Without the field the server signs, nothing of a caller is kept at all.
    const kitOf = (records: Guard["records"]): string =>
      fetchAdapter({
        resource: plain.value,
        server: emitServerKit({
          resource: plain.value,
          schemaModule: "schema",
          schemaExport: "threadSchema",
          schemaOrigin: "generated",
          guard: {
            access: everyone,
            challenge: "Bearer",
            ...(records === undefined ? {} : { records }),
          },
        }).binding,
      }).files[0]?.content ?? "";

    expect(
      kitOf({ read: { kind: "all" }, update: { kind: "all" }, delete: { kind: "all" }, seen: [] }),
    ).toBe(kitOf(undefined));
    expect(kitOf(undefined)).not.toContain("forbidden");
  });
});

describe("a client for a resource whose state has moves", () => {
  // That the routes answer the 409 is asserted where they run
  // (examples/golden-api). Here it is what the client makes of one: a reply
  // of its own for the routes' own body, and `conflict` for every other.
  const words = ["draft", "submitted", "constructor"];
  const status = (moves: FieldNode["moves"]): FieldNode => ({
    ...field("status", {
      kind: "enum",
      options: words.map((value) => ({ value, label: value })),
    }),
    defaultValue: "draft",
    ...(moves === undefined ? {} : { moves }),
  });
  const listed = [
    { from: "draft", to: "submitted" },
    { from: "submitted", to: "constructor" },
  ];
  const moving = (guard?: Guard, routes?: RemoteRoutes): ClientAdapterOutput => {
    const outcome = resourceFromForm({
      name: "Order",
      fields: [field("total", text), status(listed)],
      diagnostics: [],
    });

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const kit = emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      ...(guard === undefined ? {} : { guard }),
    });

    return fetchAdapter({
      resource: outcome.value,
      server: kit.binding,
      ...(routes === undefined ? {} : { routes }),
    });
  };
  const source = (guard?: Guard): string => moving(guard).files[0]?.content ?? "";
  const replyType = (text: string, name: string): string =>
    text.slice(text.indexOf(`export type ${name} =`)).split(";\n")[0] ?? "";
  const NOT_A_MOVE =
    'Readonly<{ kind: "not_a_move"; field: "status"; from: string; moves: readonly ("draft" | "submitted" | "constructor")[] }>';

  it("gives a replace and a revise the reply, typed by the field and its words, and no other method", () => {
    const text = source();

    expect(replyType(text, "OrderUpdateReply")).toContain(NOT_A_MOVE);
    expect(replyType(text, "OrderReviseReply")).toContain(NOT_A_MOVE);
    expect(replyType(text, "OrderCreateReply")).not.toContain("not_a_move");
    expect(replyType(text, "OrderRemoveReply")).not.toContain("not_a_move");
    // A write still has `conflict` beside it: the record written to each time.
    expect(replyType(text, "OrderUpdateReply")).toContain('Readonly<{ kind: "conflict" }>');
    expect(moving().calls?.methods.update?.others).toContain("not_a_move");
  });

  it("is the client it always was for the same field with no moves", () => {
    const plain = client([field("total", text), status(undefined)]);

    expect(plain).not.toContain("not_a_move");
    expect(plain).not.toContain("notAMoveIn");
    expect(plain).not.toContain("STATE_WORDS");
    // And the two differ in nothing else: the same lines with those taken out.
    expect(
      source()
        .split("\n")
        .filter((line) => plain.includes(line)).length,
    ).toBeGreaterThan(plain.split("\n").length - 12);
  });

  it("has no such reply for routes that are not formation's own", () => {
    const remote = moving(undefined, {
      collection: "/orders",
      list: { statuses: [200], items: "data", paging: { kind: "whole" }, parameters: [] },
      read: { statuses: [200], record: undefined },
      create: { statuses: [200, 201], record: "data" },
      update: { statuses: [200], record: undefined, method: "PUT" },
      delete: { statuses: [200, 204] },
    });

    expect(remote.files[0]?.content).toContain("update: async (");
    expect(remote.files[0]?.content).not.toContain("not_a_move");
    expect(remote.calls?.methods.update?.others).not.toContain("not_a_move");
  });

  it("gains `forbidden` on a write whoever is signed in may send, where a move asks for a role", () => {
    const signedIn = { kind: "signed-in" } as const;
    const access = {
      list: signedIn,
      read: signedIn,
      create: signedIn,
      update: signedIn,
      delete: signedIn,
    };
    const without = source({ access, challenge: "Bearer" });
    const withRole = source({
      access,
      challenge: "Bearer",
      moves: [{ to: "constructor", grant: { kind: "roles", roles: ["approver"] } }],
    });
    const forbidden = (text: string): readonly boolean[] =>
      ["OrderCreateReply", "OrderUpdateReply", "OrderReviseReply", "OrderRemoveReply"].map((name) =>
        replyType(text, name).includes('kind: "forbidden"'),
      );

    expect(forbidden(without)).toEqual([false, false, false, false]);
    expect(forbidden(withRole)).toEqual([false, true, true, false]);
    // A move whoever is signed in may make asks nothing the update does not.
    expect(
      source({ access, challenge: "Bearer", moves: [{ to: "constructor", grant: signedIn }] }),
    ).toBe(without);
  });

  describe("run", () => {
    type Reply = Readonly<{ kind: string }>;
    type Writes = Readonly<{
      update: (id: string, body: unknown, version?: string) => Promise<Reply>;
      revise: (id: string, changes: unknown, version?: string) => Promise<Reply>;
    }>;

    /** The emitted client over a `fetch` that answers every request with one response. */
    const writing = async (status: number, body: string): Promise<Writes> => {
      const { outputText } = ts.transpileModule(source(), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      const module = (await import(
        /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
      )) as Readonly<{ createOrderClient: (options: unknown) => Writes }>;

      return module.createOrderClient({
        url: "https://api.example.com/orders",
        fetch: () =>
          Promise.resolve(
            new Response(body, { status, headers: { "content-type": "application/json" } }),
          ),
      });
    };
    const both = async (status: number, body: string): Promise<readonly Reply[]> => {
      const { update, revise } = await writing(status, body);

      return [await update("a", { total: "1", status: "draft" }), await revise("a", {})];
    };
    const told = { kind: "not_a_move", field: "status", from: "draft", moves: ["submitted"] };

    it("reads the routes' own body into the reply, for a replace and for a revise", async () => {
      expect(
        await both(
          409,
          '{"error":"not_a_move","field":"status","from":"draft","moves":["submitted"]}',
        ),
      ).toEqual([told, told]);
    });

    it("reads a word no move leads from, and a word the schema does not know as the one held", async () => {
      const ended = { kind: "not_a_move", field: "status", from: "archived", moves: [] };

      expect(
        await both(409, '{"error":"not_a_move","field":"status","from":"archived","moves":[]}'),
      ).toEqual([ended, ended]);
    });

    it("reads a word that is a name every object has as a word", async () => {
      const named = {
        kind: "not_a_move",
        field: "status",
        from: "__proto__",
        moves: ["constructor"],
      };

      expect(
        await both(
          409,
          '{"error":"not_a_move","field":"status","from":"__proto__","moves":["constructor"]}',
        ),
      ).toEqual([named, named]);
    });

    it("makes the reply itself, and hands on nothing else a body holds", async () => {
      const [reply] = await both(
        409,
        '{"error":"not_a_move","field":"status","from":"draft","moves":["submitted"],"kind":"replaced","record":{"total":"9"},"__proto__":{"polluted":true}}',
      );

      expect(reply).toEqual(told);
      expect(Object.keys(reply ?? {}).sort()).toEqual(["field", "from", "kind", "moves"]);
      expect(({} as Readonly<Record<string, unknown>>)["polluted"]).toBeUndefined();
    });

    it.each([
      ["the lost race, which is the routes' own too", '{"error":"conflict"}'],
      ["another field", '{"error":"not_a_move","field":"total","from":"draft","moves":[]}'],
      ["no field", '{"error":"not_a_move","from":"draft","moves":[]}'],
      [
        "a word held that is no text",
        '{"error":"not_a_move","field":"status","from":7,"moves":[]}',
      ],
      ["no word held", '{"error":"not_a_move","field":"status","moves":[]}'],
      [
        "moves that are no list",
        '{"error":"not_a_move","field":"status","from":"draft","moves":"submitted"}',
      ],
      [
        "moves that are an object with a length",
        '{"error":"not_a_move","field":"status","from":"draft","moves":{"length":0}}',
      ],
      ["no moves", '{"error":"not_a_move","field":"status","from":"draft"}'],
      [
        "a move that is no word of the field",
        '{"error":"not_a_move","field":"status","from":"draft","moves":["submitted","<img src=x>"]}',
      ],
      [
        "a move that is no text",
        '{"error":"not_a_move","field":"status","from":"draft","moves":[["submitted"]]}',
      ],
      [
        "a move that is a name every list has",
        '{"error":"not_a_move","field":"status","from":"draft","moves":["toString"]}',
      ],
      ["a list", '["not_a_move"]'],
      ["null", "null"],
      ["text", '"not_a_move"'],
      ["what is not JSON", "<html>409 Conflict</html>"],
      ["nothing", ""],
    ])("takes a 409 with %s as the record written to: %s", async (_name, body) => {
      expect(await both(409, body)).toEqual([{ kind: "conflict" }, { kind: "conflict" }]);
    });

    it("reads the body only of a 409", async () => {
      const body = '{"error":"not_a_move","field":"status","from":"draft","moves":["submitted"]}';

      expect(await both(412, body)).toEqual([{ kind: "changed" }, { kind: "changed" }]);
      expect(await both(404, body)).toEqual([{ kind: "not_found" }, { kind: "not_found" }]);
      expect(await both(500, body)).toEqual([
        { kind: "unexpected", status: 500 },
        { kind: "unexpected", status: 500 },
      ]);
    });
  });
});

// How it behaves over more than one connection is `examples/golden-api/src/followed-on.test.ts`'s.
describe("a list followed for as long as a program runs", () => {
  const stamp = (name: string): FieldNode => ({
    ...field(name, { kind: "date", time: true, encoding: "iso-string" }),
    readOnly: true,
  });
  const followed = (...fields: readonly FieldNode[]): ClientAdapterOutput =>
    adapt([field("total", text), stamp("createdAt"), ...fields], { follow: true });
  const sourceOf = ({ files }: ClientAdapterOutput): string => files[0]?.content ?? "";

  it("has `followOn` where the list is followed, and nothing of it where it is not", () => {
    const plain = adapt([field("total", text), stamp("createdAt")]);
    const added = ["OrderFollowOnEvent", "OrderFollowOnReply"];

    expect(sourceOf(followed())).toContain("followOn: (query, onEvent, signal");
    expect(followed().publicTypes).toEqual(expect.arrayContaining(added));
    expect(sourceOf(plain)).not.toMatch(/followOn|followedOn|afterFollowing|FOLLOW_/);
    expect(plain.publicTypes.filter((name) => added.includes(name))).toEqual([]);
  });

  it("tells changes where the records say when they were changed, and not otherwise", () => {
    const [plain, changing] = [sourceOf(followed()), sourceOf(followed(stamp("updatedAt")))];
    const told = (source: string): string =>
      between(source, "export type OrderFollowOnEvent =", "/**");

    expect(told(plain)).not.toContain('"changed"');
    expect(told(changing)).toContain('"changed"');
    // Where now is, by the order that is followed; and where to begin, by the way it is asked.
    expect(plain).toContain('sort: { by: "createdAt", descending: true }');
    expect(plain).toContain('"createdAt.from": laterOf(');
    expect(changing).toContain('sort: { by: "updatedAt", descending: true }');
    expect(changing).toContain("changes: since ?? true");
    expect(changing).not.toContain("laterOf");
  });

  it("is left out, and not spoken of, where the list cannot be asked for from a moment on", () => {
    // A field of its own has the parameter that would say since when.
    const taken = sourceOf(followed(field("createdAt.from", text)));

    expect(taken).toContain("follow: async (query, onEvent, signal)");
    expect(taken).not.toMatch(/followOn|followedOn|FOLLOW_NEWEST/);
    // Changes are asked for by a word of their own, and need no such parameter.
    expect(sourceOf(followed(field("createdAt.from", text), stamp("updatedAt")))).toContain(
      "followOn: (",
    );
  });
});

describe("the headers of a request", () => {
  it("are waited for where a function makes them, in every call, with the body written first", () => {
    const source = client([field("total", text)]);
    const call = between(source, "const call = async (", "return {\nlist:");

    expect(source.split("options.headers()")).toHaveLength(3);
    expect(source.split("await options.headers()")).toHaveLength(3);
    expect(call.indexOf("JSON.stringify(body)")).toBeLessThan(call.indexOf("options.headers()"));
  });
});
