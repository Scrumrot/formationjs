import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Audited, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import type { ApiAdapterOutput, Guard, Mounted } from "@formationjs/server-kit";
import { contained, emitServerKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { composeApp } from "./emit-app.js";
import { fastifyAdapter } from "./emit-routes.js";

// The branches the golden project's resources do not reach. Whether the
// routes *work* is asserted there, against real Fastify over real HTTP
// (examples/golden-api), by the same spec the Hono and Express routes pass.

const field = (name: string, shape: FieldShape): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  shape,
});

const text: FieldShape = { kind: "string" };

const adapt = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  guard?: Guard,
  audited?: Audited,
): ApiAdapterOutput => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  const kit = emitServerKit({
    resource: outcome.value,
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: "generated",
    ...(guard === undefined ? {} : { guard }),
    ...(audited === undefined ? {} : { audited }),
  });

  return fastifyAdapter({ resource: outcome.value, server: kit.binding });
};

/** Rules under which every operation asks who is calling. */
const SIGNED_IN: Guard = {
  access: {
    list: { kind: "signed-in" },
    read: { kind: "signed-in" },
    create: { kind: "signed-in" },
    update: { kind: "signed-in" },
    delete: { kind: "signed-in" },
  },
  challenge: "Bearer",
};

const routes = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
  adapt(fields, options).files[0]?.content ?? "";

describe("the operations decide what is emitted", () => {
  it("emits a route per operation and nothing for the rest", () => {
    const readOnly = routes([field("total", text)], { operations: ["list", "read"] });

    // The URL as it was sent: the handlers read the query, and Fastify's
    // own reading of it is not asked for.
    expect(readOnly).toContain(
      [
        'app.get("/", { prefixTrailingSlash: "no-slash" }, (request, reply) =>',
        "contained(async () => {",
      ].join("\n"),
    );
    expect(readOnly).toContain("await handlers.list(request.url, request.headers.accept)");
    // A list answers JSON or CSV by `Accept`, so every answer says it varies by it.
    expect(readOnly).toContain('const varies = reply.getHeader("vary");');
    expect(readOnly).not.toContain("request.query");
    expect(readOnly).toContain(
      'app.get<{ Params: Readonly<{ orderKey: string }> }>("/:orderKey", ',
    );
    expect(readOnly).not.toContain("app.post(");
    expect(readOnly).not.toContain("app.put<");
    expect(readOnly).not.toContain("app.delete<");
  });

  it("takes Fastify's parsers out only where an operation reads a body", () => {
    const readOnly = routes([field("total", text)], { operations: ["list", "read"] });
    const writing = routes([field("total", text)]);

    // A plugin that reads no body leaves the parsers of its scope alone, and
    // imports nothing it would have read one with.
    expect(readOnly).not.toContain("removeAllContentTypeParsers");
    expect(readOnly).not.toContain("node:http");
    expect(readOnly).not.toContain("MALFORMED");
    expect(readOnly).toContain('import { createOrderHandlers } from "./handlers";');

    expect(writing).toContain("app.removeAllContentTypeParsers();");
    expect(writing).toContain("app.addContentTypeParser(");
    expect(writing).toContain('import type { IncomingMessage } from "node:http";');
    expect(writing).toContain(
      'import { MALFORMED, MAX_BODY_BYTES, MAX_CSV_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, createOrderHandlers, sendsCsv, sendsJson } from "./handlers";',
    );
  });

  it("leaves a body unread until the handlers ask for it", () => {
    const writing = routes([field("total", text)]);

    // Fastify runs a parser before a route's handler. One that read the body
    // read it before anybody had asked who sent it, so this one reads
    // nothing, and the route hands over a way of reading the request itself.
    expect(writing).toContain("done(null);");
    expect(writing).not.toContain("textOf(payload),");
    expect(writing).toContain(
      "await handlers.create(() => bodyOf(request.raw), arrival(request, reply))",
    );
    expect(writing).not.toContain("request.body");
  });

  // A body was read as JSON whatever the request called it, and a page of
  // another site can have a browser send one as text. So the type is asked
  // first, of every body, and one that is not called JSON is not read.
  it("asks what a body is called before it reads one, and reads none that is not called JSON", () => {
    const source = routes([field("total", text)]);
    const reading = source.slice(source.indexOf("const bodyOf = "));

    // Asked of the header lines as they arrived, where two `Content-Type`
    // lines are none: `headers` has the first of them.
    expect(reading).toContain(
      "if (!sendsJson(contentTypeOf(payload.rawHeaders))) return UNSUPPORTED;",
    );
    expect(source).toContain("sendsCsv(contentTypeOf(request.raw.rawHeaders))");
    expect(source).not.toContain('headers["content-type"]');
    // Ahead of the read.
    expect(reading.indexOf("UNSUPPORTED")).toBeGreaterThan(-1);
    expect(reading.indexOf("UNSUPPORTED")).toBeLessThan(reading.indexOf("textOf(payload)"));
    // And nothing parses JSON anywhere else in the module.
    expect(source.slice(0, source.indexOf("const bodyOf = "))).not.toMatch(
      /JSON\.parse\((?!body\))/,
    );
  });

  it("promises a 409 of a create only where the client mints the key", () => {
    // A key the server mints is never found taken. A doc comment that said
    // 409 there described an answer the API's own description leaves out.
    const minted = routes([field("total", text)]);
    const sent = routes([field("slug", text)], { key: "slug" });

    expect(minted).toContain("create from a JSON body: 201 with a Location, or 422 with issues");
    expect(minted).not.toContain("201 with a Location, 422 with issues, or 409");
    expect(sent).toContain("create from a JSON body: 201 with a Location, 422 with issues, or 409");
  });

  it("reads a body up to the limit the handlers declare, and never destroys the stream", () => {
    const writing = routes([field("total", text)]);

    expect(writing).toContain("if (size + bytes.byteLength > MAX_BODY_BYTES) {");
    // Destroyed, the stream takes the connection with it, and the 413 that
    // was about to be sent on it.
    expect(writing).toContain("payload.iterator({ destroyOnReturn: false })");
    expect(writing).toContain("payload.resume();");
    expect(writing).not.toContain(".destroy(");
  });

  it("answers a status only where an operation can produce it", () => {
    const listed = routes([field("total", text)], { operations: ["list"] });
    const all = routes([field("total", text)]);

    // Comparing a status the answer type does not have does not compile.
    expect(listed).not.toContain("answer.status === 204");
    expect(listed).not.toContain("answer.status === 201");
    // And a parameter that is then not read says so, which is what
    // `noUnusedParameters` asks of it.
    expect(listed).toContain("_request: FastifyRequest,");
    expect(listed).not.toContain("const bodyOf");

    expect(all).toContain("if (answer.status === 204) return reply.code(204).send();");
    // A created record's Location is read off the answer that has one: a
    // file taken in is a 201 too, and has none.
    expect(all).toContain('if ("location" in answer) {');
    expect(all).toContain("request: FastifyRequest,");
  });

  it("says where a created record lives by the path that was asked, not by a pattern", () => {
    const all = routes([field("total", text)]);

    // Registered under `/shops/:id/orders`, the instance's own prefix is that
    // pattern. The request's path is the address a client can use.
    expect(all).toContain('const [path = ""] = request.url.split("?");');
    expect(all).not.toContain("app.prefix");
  });

  it("mentions the one answer that is Fastify's own only where a route reads a key", () => {
    expect(routes([field("total", text)])).toContain("finds no route, and Fastify answers it");
    expect(routes([field("total", text)], { operations: ["list", "create"] })).not.toContain(
      "finds no route",
    );
  });
});

// Fastify reads a status, headers and a code off an error it is handed, and
// answers by them. What a route is handed (storage, `identify`, the record) can
// fail with an error that carries all three, so no route's failure reaches
// Fastify as it was.
describe("what a route fails with is kept from Fastify", () => {
  it("runs every route inside the kit's contained, which writes the failure down and hands on an error that says nothing", () => {
    const source = routes([field("total", text)]);

    expect(source).toContain(
      [
        "const contained = async <Answer>(route: () => Promise<Answer>): Promise<Answer> => {",
        "try {",
        "return await route();",
        "} catch (cause) {",
        "// Guarded: a value can be made that fails when it is printed, and what it",
        "// failed with would leave here in place of what is meant to.",
        "try {",
        "console.error(cause);",
        "} catch {",
        'console.error("A route failed with something that could not be printed.");',
        "}",
        "",
        'throw new Error("Internal Server Error");',
        "}",
        "};",
      ].join("\n"),
    );
    expect(source).toContain(contained("Fastify").join("\n"));
    // One for each route: a list, a read, a create, a replace, a revise, a delete.
    expect(
      source.match(
        /^app\.(get|post|put|patch|delete)(<[^\n]*>)?\([^\n]*\(request, reply\) =>\ncontained\(async \(\) =>/gm,
      ),
    ).toHaveLength(6);
    // And none that Fastify is handed as an `async` function of its own.
    expect(source).not.toMatch(/app\.\w+(<[^\n]*>)?\([^\n]*async \(request/);
  });

  it("is in the routes of a resource with one operation too", () => {
    const source = routes([field("total", text)], { operations: ["read"] });

    expect(source).toContain(
      "contained(async () => send(request, reply, await handlers.read(request.params.orderKey))),",
    );
  });
});

describe("the adapter", () => {
  it("names its module and its factory the way every API adapter does", () => {
    const output = adapt([field("total", text)]);

    expect(output.module).toBe("routes");
    expect(output.routes).toBe("createOrderRoutes");
    expect(output.files.map((file) => file.path)).toEqual(["routes.ts"]);
    expect(output.publicValues).toEqual(["createOrderRoutes"]);
    expect(output.diagnostics).toEqual([]);
  });

  it("hands back a plugin, which is what Fastify registers", () => {
    const all = routes([field("total", text)]);

    expect(all).toContain("(repository: OrderRepository, audit?: Audit): FastifyPluginAsync =>");
    expect(all).toContain(
      'app.register(createOrderRoutes(repository, audit), { prefix: "/orders" });',
    );
  });
});

describe("the app module", () => {
  const tasks: Mounted = {
    slug: "tasks",
    name: "tasks",
    from: "./resources/tasks",
    routes: "createTaskRoutes",
    listable: true,
    textAsJson: [],
    writes: true,
    reads: true,
    repositoryType: "TaskRepository",
    memoryRepository: "createMemoryTaskRepository",
  };

  it("registers each resource's plugin under its own path, without waiting for it", () => {
    const app = composeApp([tasks]);

    expect(app).toContain(
      'void app.register(createTaskRoutes(repositories.tasks, audit), { prefix: "/tasks" });',
    );
    expect(app).toContain('app.get("/health", async () => ({ ok: true }));');
    expect(app).toContain("): FastifyInstance => {");
  });

  it("makes its instance rewrite a path that cannot be decoded, so that a route is asked", () => {
    const app = composeApp([tasks]);

    // Declared once, above `createApp`, and used where the instance is made.
    expect(app.indexOf("const decodable = (path: string): string =>")).toBeGreaterThan(-1);
    expect(app.indexOf("const decodable = ")).toBeLessThan(app.indexOf("export const createApp"));
    expect(app).toContain("rewriteUrl: (request) => {");
    expect(app).toContain('return [decodable(path), ...query].join("?");');
  });

  it("makes its instance match a key of any length, so that a route is asked of a long one too", () => {
    const app = composeApp([tasks]);

    // Under `routerOptions`: beside the other options it is deprecated in
    // fastify 5, and warns every time an instance is made.
    expect(app).toContain("routerOptions: { maxParamLength: Number.MAX_SAFE_INTEGER },");
    expect(app).not.toMatch(/^maxParamLength/m);
    // In the one call that makes the instance, after the path is rewritten.
    expect(app.indexOf("routerOptions: {")).toBeGreaterThan(app.indexOf("rewriteUrl: (request)"));
    expect(app.indexOf("routerOptions: {")).toBeLessThan(
      app.indexOf("void app.register(appRoutes("),
    );
  });

  it("writes its routes as a plugin of their own, which an app that was there before can register", () => {
    const app = composeApp([tasks]);
    const plugin = app.slice(
      app.indexOf("export const appRoutes"),
      app.indexOf("/**\n * The app:"),
    );

    expect(plugin).toContain("): FastifyPluginCallback => (app, _options, done) => {");
    expect(plugin).toContain('app.get("/health"');
    expect(plugin).toContain('{ prefix: "/tasks" }');
    expect(plugin).toContain("done();");
    // And the app made here is that plugin on an instance, so the two answer alike.
    expect(app).toContain(
      "void app.register(appRoutes(repositories, info, identify, audit, following));",
    );
  });

  it("serves the description at the path it is given", () => {
    const described = composeApp([{ ...tasks, openapi: "taskOpenApi" }], {
      openapi: "/openapi.json",
    });

    // As emitted, before the CLI has run Prettier over it.
    expect(described).toContain('app.get("/openapi.json", async () => (openApi(info)));');
  });

  it("is written to answer who is calling, where the project asks, from the request's header lines", () => {
    const app = composeApp([tasks], { auth: { id: "oidc", securityScheme: {} } });

    // Inside `contained`: an `identify` that rejects is a 500 whatever it
    // rejected with.
    expect(app).toContain(
      [
        'app.get("/whoami", (request, reply) =>',
        "// Whatever `identify` fails with is kept from Fastify, as it is in every",
        "// resource's routes.",
        "contained(async () => {",
      ].join("\n"),
    );
    expect(app.indexOf("const contained = ")).toBeLessThan(app.indexOf("export const createApp"));
    expect(app).toContain('void reply.header("cache-control", "no-store");');
    // Read from the request as Node took it in, where a header sent twice is
    // still two. `request.headers` hands over the two joined, or the first
    // alone, and a list read as its first would be the caller's own.
    expect(app).toContain("return identify((name) => sentOnce(request.raw.rawHeaders, name));");
    expect(app).toContain(
      "const sentOnce = (raw: readonly string[], name: string): string | undefined => {",
    );
    expect(app.indexOf("const sentOnce = ")).toBeLessThan(app.indexOf("export const createApp"));
    expect(app).not.toContain("request.headers[");
  });

  // An unused function does not compile in the project this lands in.
  it("declares no way of reading a header where no route reads one", () => {
    expect(composeApp([tasks])).not.toContain("sentOnce");
    expect(composeApp([tasks])).not.toContain("const contained");
  });
});

// These are about the text that is written, and a text can say the right
// thing and do the wrong one. What the routes do with a request, over a
// socket, is asserted where there is one: a created project's own tests
// (`test/app.test.ts` in the service template). `scripts/golden-app.mjs` runs
// them under Fastify with the asking turned on (`callers-the-other-way`), and
// then breaks the reader three ways to see them fail (`readerFaults`).
describe("the routes of a resource that asks who is calling, as written", () => {
  const guarded = (): string =>
    adapt([field("total", text)], {}, SIGNED_IN).files[0]?.content ?? "";

  it("hand `identify` a reader of the request's header lines as they arrived", () => {
    const source = guarded();

    expect(source).toContain(
      "const sentOnce = (raw: readonly string[], name: string): string | undefined => {",
    );
    expect(source).toContain("identify((name) => sentOnce(request.raw.rawHeaders, name));");
    expect(source).toContain("const HEADER_LINES = 100;");
    // The one header read as Fastify has it is the version a write is held to
    // (`If-Match`): a list, which two lines make one of, and nothing about who
    // is calling.
    // And whether a create's body is a file of records or one record.
    expect(
      source
        .replaceAll('request.headers["if-match"]', "")
        .replaceAll('request.headers["content-type"]', ""),
    ).not.toContain("request.headers[");
  });

  it("ask nobody, and declare nothing to ask with, where every route is open", () => {
    // And nothing is put on record: a resource that only reads, in a project
    // that keeps no reads. One that is put on record reads headers too, for
    // what they said of where a request came from (see the cases of how a
    // request arrived, below).
    const source = routes([field("total", text)], { operations: ["list", "read"] });

    expect(routes([field("total", text)])).not.toContain("identify");
    expect(source).not.toContain("sentOnce");
    expect(source).not.toContain("identify");
  });
});

describe("a revise", () => {
  it("is the same address as a replace, by PATCH, and only where a record can be replaced", () => {
    const source = routes([field("total", text)]);
    const without = routes([field("total", text)], { operations: ["list", "read", "create"] });

    expect(source).toContain(
      'app.patch<{ Params: Readonly<{ orderKey: string }> }>("/:orderKey", (request, reply) =>',
    );
    expect(source).toContain(
      'contained(async () => send(request, reply, await handlers.revise(request.params.orderKey, () => bodyOf(request.raw), request.headers["if-match"], arrival(request, reply)))),',
    );
    expect(source).toContain("PATCH  /:orderKey  replace the fields a JSON body names");
    expect(without).not.toContain("patch");
    expect(without).not.toContain("PATCH");
  });
});

// A project that says reads are kept on record too (`"audit":
// "reads-and-writes"` under `"server"`). Which requests are put on record is
// the handlers' to say, and is tested with them, in the server kit. What is
// this module's is whether the routes take somewhere to put entries, and that
// a project which leaves the setting out gets the routes it always got.
describe("the routes of a project that keeps reads on record", () => {
  const written = (options: ResourceOptions, guard?: Guard, audited?: Audited): string =>
    adapt([field("total", text)], options, guard, audited).files[0]?.content ?? "";
  const SHAPES: readonly ResourceOptions[] = [
    {},
    { operations: ["list", "read"] },
    { operations: ["read", "create"] },
    { operations: ["create"] },
  ];

  it.each(SHAPES)(
    "are what they always were where the setting is left out, or says writes: %j",
    (options) => {
      [undefined, SIGNED_IN].forEach((guard) => {
        expect(written(options, guard, "writes")).toBe(written(options, guard));
      });
    },
  );

  it("take somewhere to put entries for a resource that only reads, which otherwise takes none", () => {
    const readOnly: ResourceOptions = { operations: ["list", "read"] };
    const kept = written(readOnly, undefined, "reads-and-writes");
    const leftOut = written(readOnly);

    expect(leftOut).toContain("(repository: OrderRepository): FastifyPluginAsync =>");
    expect(leftOut).not.toContain("audit");
    expect(kept).toContain("(repository: OrderRepository, audit?: Audit): FastifyPluginAsync =>");
    expect(kept).toContain("const handlers = createOrderHandlers(repository, audit);");
    expect(kept).toContain('import type { Arrived, Audit, OrderAnswer } from "./handlers";');
  });

  it("still take it for a resource that only creates, which took it before reads were kept", () => {
    // Every operation reads or writes, so with reads kept there is no
    // resource left that takes none. The one that only creates took it
    // before, and takes it still.
    expect(written({ operations: ["create"] }, undefined, "reads-and-writes")).toContain(
      "const handlers = createOrderHandlers(repository, audit);",
    );
  });

  it("say that reads are on record, where they are, and nothing else differs", () => {
    const kept = written({}, SIGNED_IN, "reads-and-writes").split("\n");
    const leftOut = written({}, SIGNED_IN).split("\n");
    const added = kept.filter((line) => !leftOut.includes(line));

    const code = added.filter((line) => !line.startsWith(" * "));

    // Lines of the comment over the factory, and the two routes that only
    // read: each now hands its handler how the request arrived, which a
    // handler that is put on record takes. Every other route is the route
    // it was.
    expect(added.length).toBeGreaterThan(code.length);
    expect(code.length).toBe(2);
    expect(code.filter((line) => line.includes("handlers.list(")).length).toBe(1);
    expect(code.filter((line) => line.includes("handlers.read(")).length).toBe(1);
    expect(code.every((line) => line.includes(", arrival(request, reply))"))).toBe(true);
    expect(kept.join("\n")).toContain("`audit` is where every request is put on record");
  });
});

// How a request arrived: which request it was and where it came from, which a
// route that is put on record finds out and hands its handler last. What is
// kept of a request's headers is the kit's to say and is tested where it is
// run (`emit-arrival.test.ts` there). What is this module's is where the two
// things a framework has are read from, and which routes hand one over. What
// the routes do with a request, over a socket, is asserted where there is
// one: the golden API's tests, and a created project's own.
describe("how a request arrived, as the routes find it out", () => {
  const written = (options: ResourceOptions = {}, guard?: Guard, audited?: Audited): string =>
    adapt([field("total", text)], options, guard, audited).files[0]?.content ?? "";

  it("is made from the request's header lines as they arrived and the socket's own address", () => {
    const source = written();

    expect(source).toContain(
      "const arrival = (request: FastifyRequest, reply: FastifyReply): Arrived => {",
    );
    // The lines themselves, and not a reader of them: an id is read from them
    // as plain text, and where the request is said to have come from as it
    // arrived.
    expect(source).toContain(
      "const arrived = arrivalOf(request.raw.rawHeaders, request.raw.socket.remoteAddress);",
    );
    // Never an address a header had a say in. It is named, in the comment
    // that says why it is not read, and nowhere else.
    expect(source.split("`request.ip`").join("")).not.toContain("request.ip");
  });

  it("names the request in the answer, by the id that goes on record", () => {
    expect(written()).toContain('void reply.header("X-Request-Id", arrived.request);');
  });

  it("is declared once, with the kit's own reading of the headers, and after what it leans on", () => {
    const source = written({}, SIGNED_IN);

    expect(source).toContain('import { randomUUID } from "node:crypto";');
    expect(source.split("const arrivalOf = (").length).toBe(2);
    expect(source.split("const sentOnce = (").length).toBe(2);
    expect(source.indexOf("const sentOnce = (")).toBeLessThan(
      source.indexOf("const arrivalOf = ("),
    );
    expect(source.indexOf("const arrivalOf = (")).toBeLessThan(source.indexOf("const arrival = ("));
    // What the golden project plants its faults by is still there once.
    expect(source.split("const HEADER_LINES = 100;").length).toBe(2);
    expect(source.split("values.length === 1 &&").length).toBe(2);
  });

  it("reads headers for a resource whose routes are open, where its requests are put on record", () => {
    const source = written();

    // Nobody is asked who they are, and the headers are read all the same.
    expect(source).not.toContain("identify");
    expect(source).toContain("const sentOnce = (");
  });

  it("is handed over by each route that is put on record, and by no other", () => {
    const writes = written();
    const reads = written({}, undefined, "reads-and-writes");

    // Create from a body and from a file, replace, revise and remove; and a
    // list and a read beside them where reads are kept.
    expect(writes.split(", arrival(request, reply))").length).toBe(6);
    expect(reads.split(", arrival(request, reply))").length).toBe(8);
    expect(writes).toContain("await handlers.list(request.url, request.headers.accept)");
    expect(reads).toContain(
      "await handlers.list(request.url, request.headers.accept, arrival(request, reply))",
    );
  });

  it("comes after the caller and everything else a handler takes", () => {
    expect(written({}, SIGNED_IN)).toContain(
      'send(request, reply, await handlers.remove(await asked(request, reply, "remove", request.params.orderKey), request.params.orderKey, request.headers["if-match"], arrival(request, reply)))),',
    );
  });

  // `identify` rejected before any handler was asked, so nothing was put on
  // record and the answer named no request.
  it("is found out for a request whose sender could not be, which is then on record and named", () => {
    const source = written({}, SIGNED_IN);

    expect(source).toContain(
      [
        'const asked = (request: FastifyRequest, reply: FastifyReply, operation: AuditEntry["operation"], key?: string) =>',
        "caller(request).catch(async (failure: unknown) => {",
        "const arrived = arrival(request, reply);",
        "",
        "await audit?.(unidentified(operation, key, arrived));",
        "",
        "throw failure;",
        "});",
      ].join("\n"),
    );
    expect(source).toContain("const caller = async (request: FastifyRequest) =>");
    expect(source).toContain('await handlers.create(await asked(request, reply, "create"), ');
    expect(source).toContain(
      'await handlers.revise(await asked(request, reply, "revise", request.params.orderKey),',
    );
    // A read is not on record here, and asks as it did.
    expect(source).toContain("handlers.read(await caller(request), request.params.orderKey)");
    expect(source).toMatch(/import \{[^}]*\bunidentified\b[^}]*\} from ".\/handlers";/);
    expect(written()).not.toContain("const asked");
    expect(written()).not.toContain("unidentified");
  });

  it("is nothing at all in the routes of a resource with nothing to put on record", () => {
    const source = written({ operations: ["list", "read"] });

    expect(source).not.toContain("arrival");
    expect(source).not.toContain("Arrived");
    expect(source).not.toContain("randomUUID");
    expect(source).not.toContain("X-Request-Id");
  });
});

describe("a list asked for as CSV", () => {
  const listed = routes([field("total", text)], { operations: ["list"] });
  const unlisted = routes([field("total", text)], { operations: ["read"] });

  it("is sent as a file, with its type, its name and the total, and the list says it varies by Accept", () => {
    expect(listed).toContain('if ("csv" in answer)');
    expect(listed).toContain('"content-type": "text/csv; charset=utf-8"');
    expect(listed).toContain('"x-total-count": String(answer.total)');
    expect(listed).toContain('filename=\"${answer.filename}\"');
    expect(listed).toContain('const varies = reply.getHeader("vary");');
  });

  it("is nowhere in routes that list nothing", () => {
    expect(unlisted).not.toContain("csv");
    expect(unlisted).not.toContain('const varies = reply.getHeader("vary");');
  });
});

describe("what the summary says a list is read on by", () => {
  it("names `?after` only where some order of the list has a cursor", () => {
    // The key the server adds is a uuid, which every cursor has room for.
    expect(routes([field("total", text)], { operations: ["list"] })).toContain(
      "?limit (1 to 200, default 50), ?offset or ?after, ?sort, and its filters",
    );

    // A key of text with no maximum length is in every cursor, so no order of
    // this list has one and every `after` is a 422. A summary that offered
    // one would disagree with the handlers beside it, which say an offset only.
    const keyed = routes([field("slug", text), field("total", text)], {
      key: "slug",
      operations: ["list"],
    });

    expect(keyed).toContain("?limit (1 to 200, default 50), ?offset, ?sort, and its filters");
    expect(keyed).not.toContain("?after");
  });
});
