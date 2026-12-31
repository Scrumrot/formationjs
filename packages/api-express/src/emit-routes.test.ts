import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Audited, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import type { ApiAdapterOutput, Guard } from "@formationjs/server-kit";
import { contained, emitServerKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { composeApp } from "./emit-app.js";
import { expressAdapter } from "./emit-routes.js";

// The branches the golden project's resources do not reach. Whether the
// routes *work* is asserted there, against real Express over real HTTP
// (examples/golden-api), by the same spec the Hono routes pass.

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

  return expressAdapter({ resource: outcome.value, server: kit.binding });
};

const routes = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  guard?: Guard,
): string => adapt(fields, options, guard).files[0]?.content ?? "";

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

describe("the operations decide what is emitted", () => {
  it("emits a route per operation and nothing for the rest", () => {
    const readOnly = routes([field("total", text)], { operations: ["list", "read"] });

    expect(readOnly).toContain('router.get("/", ');
    expect(readOnly).toContain('router.get("/:orderKey", ');
    expect(readOnly).not.toContain("router.post(");
    expect(readOnly).not.toContain("router.put(");
    expect(readOnly).not.toContain("router.delete(");
  });

  it("reads a body only where an operation takes one", () => {
    const readOnly = routes([field("total", text)], { operations: ["list", "read"] });
    const writing = routes([field("total", text)]);

    expect(readOnly).toContain('import { Router } from "express";');
    expect(readOnly).toContain('import type { Response } from "express";');
    expect(readOnly).not.toContain("MALFORMED");
    expect(readOnly).not.toContain("bodyOf");
    // `raw` for a file of records, read as bytes to a limit of its own.
    expect(writing).toContain('import { Router, raw, text } from "express";');
    expect(writing).toContain(
      'import { MALFORMED, MAX_BODY_BYTES, MAX_CSV_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, createOrderHandlers, sendsCsv, sendsJson } from "./handlers";',
    );
    // Handed over as a way of reading it, and not read here: the handlers
    // call it once they know the caller may. Read in the route, a body was
    // taken in whole before anybody had asked who sent it.
    expect(writing).toContain(
      "await handlers.create(() => bodyOf(request, response), arrival(request, response))",
    );
    expect(writing).not.toContain("await bodyOf(request, response)");
  });

  // A body was read as JSON whatever the request called it, and a page of
  // another site can have a browser send one as text. So the type is asked
  // first, of every body, and one that is not called JSON is not read.
  it("asks what a body is called before it reads one, and reads none that is not called JSON", () => {
    const source = routes([field("total", text)]);
    const reading = source.slice(source.indexOf("const bodyOf = "));

    // Asked of the header lines as they arrived, where two `Content-Type`
    // lines are none: `request.get` answers with the first of them.
    expect(reading).toContain(
      "!sendsJson(contentTypeOf(request.rawHeaders))\n? Promise.resolve(UNSUPPORTED)\n: new Promise((resolve) => {",
    );
    expect(source).toContain("sendsCsv(contentTypeOf(request.rawHeaders))");
    expect(source).not.toContain('request.get("Content-Type")');
    // Ahead of the parser, and ahead of what an app-wide parser already read.
    expect(reading.indexOf("UNSUPPORTED")).toBeGreaterThan(-1);
    expect(reading.indexOf("UNSUPPORTED")).toBeLessThan(
      reading.indexOf("asText(request, response"),
    );
    // And nothing parses JSON anywhere else in the module.
    expect(source.slice(0, source.indexOf("const bodyOf = "))).not.toMatch(
      /JSON\.parse\((?!text\))/,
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

  it("names the key's parameter after the resource, as every binding does", () => {
    const source = routes([field("total", text)]);

    // Express does not hand a router its parent's parameters, so `:id` was not
    // wrong here the way it was in Hono. It is renamed all the same: the two
    // bindings and the description spell one name, the kit's.
    expect(source).toContain(
      ['router.get("/:orderKey", (request, response) =>', "contained(async () => {"].join("\n"),
    );
    expect(source).toContain("send(response, await handlers.read(request.params.orderKey));");
    expect(source).toContain('router.put("/:orderKey", ');
    expect(source).toContain('router.delete("/:orderKey", ');
    expect(source).not.toContain('"/:id"');
    expect(source).not.toContain("params.id");
    expect(source).toContain(
      " *   GET    /:orderKey  one record, with its version as its ETag, or 404",
    );
  });

  it("hands a list the URL as it was sent, and reads no query itself", () => {
    const source = routes([field("total", text)], { operations: ["list"] });

    // `request.query` is Express's reading, in which `a[b]=1` is an object and
    // a parameter given twice a list. The handlers read the text.
    // And the `Accept` it was sent with, which may ask for the list as CSV.
    expect(source).toContain('await handlers.list(request.originalUrl, request.get("Accept"))');
    expect(source).toContain('response.vary("Accept");');
    expect(source).not.toContain("request.query");
  });

  it("compares only the statuses its operations can answer with", () => {
    const readOnly = routes([field("total", text)], { operations: ["list", "read"] });
    const everything = routes([field("total", text)]);

    // In the project this lands in, comparing a status the answer type does
    // not have is a compile error, so the branch must not be there at all.
    expect(readOnly).not.toContain("answer.status === 204");
    expect(everything).toContain("answer.status === 204");
    // A created record's Location is read off the answer that has one: a
    // file taken in is a 201 too, and has none.
    expect(readOnly).not.toContain('"location" in answer');
    expect(everything).toContain('"location" in answer');
  });
});

describe("what Express would answer itself is handed to the handlers instead", () => {
  it("reads a body up to the handlers' limit, not one of its own", () => {
    const source = routes([field("total", text)]);

    expect(source).toContain("const asText = text({ type: () => true, limit: MAX_BODY_BYTES });");
    expect(source).not.toMatch(/102400|100_?000|100kb/);
  });

  it("runs the parser itself, so that what the parser refuses is a value and not Express's page", () => {
    const source = routes([field("total", text)]);

    // Listed as a route's middleware, the parser passed a body over the limit,
    // or in a charset it did not know, to Express's error handling, which
    // answers in HTML (with a stack trace outside production).
    expect(source).not.toContain("asText, async");
    expect(source).toContain("asText(request, response, (refused?: unknown) => {");
    expect(source).toContain(": tooLarge(refused)\n? TOO_LARGE\n: MALFORMED,");
    // A request that ran out of time is neither. The parser cannot say so: to
    // it a request ended while it read is one whose client hung up, and one
    // ended before it began has no body, which it takes for nothing to do.
    // So the request is asked what ended it, and asked before the parser is.
    expect(source).toContain(
      "outOfTime(request.errored) || outOfTime(refused)\n? TIMED_OUT\n: refused === undefined\n? jsonOf(request.body)",
    );
    expect(source).toContain('("code" in cause && cause.code === "ETIMEDOUT")');
    expect(source).toContain('refused.type === "entity.too.large"');
    // What the parser left unread is let run out, as Express's own error
    // handling did: a paused request holds its connection.
    expect(source).toContain("request.unpipe();\nrequest.resume();");
    expect(source).not.toContain("413");
    expect(source).not.toContain("too_large");
  });

  it("escapes a key Express cannot decode once more, before any route is matched", () => {
    const source = routes([field("total", text)]);
    const before = source.indexOf("request.url = ") < source.indexOf('router.get("/:orderKey"');

    // Express decodes a parameter while matching and answers `%zz` itself,
    // with a 400 page. Escaped again it decodes to the text that was sent,
    // which a handler answers as it does any key that names no record.
    expect(source).toContain("const decodable = (path: string): string =>");
    expect(source).toContain('return escaped.replace(/%/g, "%25");');
    expect(source).toContain("router.use((request, _response, next) => {");
    expect(before).toBe(true);
  });

  it("has no key to make decodable where no route reads one", () => {
    const source = routes([field("total", text)], { operations: ["list", "create"] });

    // Declared and unused would not compile under `noUnusedLocals`.
    expect(source).not.toContain("decodable");
    expect(source).not.toContain("router.use(");
  });

  it("takes a file of records for bytes by what it is, and not by which Uint8Array it is an instance of", () => {
    const source = routes([field("total", text)]);

    // The parser hands over a Buffer of Node's own. Under another set of
    // globals (a test under jsdom) that is no instance of `Uint8Array`, and
    // every file was read as a file of nothing.
    expect(source).toContain(
      [
        "const bytesIn = (body: unknown): Uint8Array =>",
        "ArrayBuffer.isView(body)",
        "? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)",
        ': typeof body === "string"',
        "? new TextEncoder().encode(body)",
        ": new Uint8Array(0);",
      ].join("\n"),
    );
    expect(source).not.toContain("body instanceof");
  });
});

// Express reads a status and headers off an error it is handed, and answers by
// them. What a route is handed (storage, `identify`, the record) can fail with
// an error that carries both, so no route's failure reaches Express as it was.
describe("what a route fails with is kept from Express", () => {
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
    expect(source).toContain(contained("Express").join("\n"));
    // One for each route: a list, a read, a create, a replace, a revise, a delete.
    expect(
      source.match(
        /^router\.(get|post|put|patch|delete)\(.*\(request, response\) =>\ncontained\(async \(\) => \{$/gm,
      ),
    ).toHaveLength(6);
    // And none that Express is handed as an `async` function of its own.
    expect(source).not.toMatch(/router\.\w+\([^\n]*async \(request/);
  });

  it("is in the routes of a resource with one operation too", () => {
    const source = routes([field("total", text)], { operations: ["read"] });

    expect(source).toContain(
      ['router.get("/:orderKey", (request, response) =>', "contained(async () => {"].join("\n"),
    );
  });
});

describe("what the binding leaves to the handlers", () => {
  it("chooses no status and writes no body of its own", () => {
    const source = routes([field("total", text)]);

    expect(source).toContain("response.status(answer.status).json(answer.body);");
    expect(source).not.toContain('"not_found"');
    expect(source).not.toContain("safeParse");
    expect(source).not.toContain("orderInputSchema");
  });
});

describe("what the adapter reports", () => {
  it("names the same module and factory every API adapter does", () => {
    const output = adapt([field("total", text)]);

    expect(output.module).toBe("routes");
    expect(output.routes).toBe("createOrderRoutes");
    expect(output.publicValues).toEqual(["createOrderRoutes"]);
    expect(output.publicTypes).toEqual([]);
  });
});

describe("the app that mounts a project", () => {
  it("mounts each resource's router under its path on one Express app", () => {
    const app = composeApp([
      {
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
      },
    ]);

    expect(app).toContain('import express from "express";');
    // The API's name is taken whether or not a description is served, so the
    // entry point that passes one compiles either way.
    expect(app).toContain(
      "export const createApp = (repositories: Repositories, _info?: ApiInfo, _identify?: Identify, audit: Audit = toOutput, _following?: Following): Express => {",
    );
    expect(app).toContain('app.use("/tasks", alone(createTaskRoutes(repositories.tasks, audit)));');
    expect(app).toContain('app.get("/health"');
  });

  it("is written to answer who is calling, where the project asks, from the request's header lines", () => {
    const app = composeApp([], { auth: { id: "oidc", securityScheme: {} } });

    // Inside `contained`: an `identify` that rejects is a 500 whatever it
    // rejected with, as for any route that could not find out.
    expect(app).toContain(
      [
        'app.get("/whoami", (request, response) =>',
        "// Whatever `identify` fails with is kept from Express, as it is in every",
        "// resource's routes.",
        "contained(async () => {",
      ].join("\n"),
    );
    expect(app.indexOf("const contained = ")).toBeLessThan(app.indexOf("export const createApp"));
    expect(app).toContain(
      'response.set("cache-control", "no-store").json(await identify((name) => sentOnce(request.rawHeaders, name)));',
    );
    // Read from the request as Node took it in, where a header sent twice is
    // still two. `request.get` hands over the two joined, or the first alone.
    expect(app).toContain(
      "const sentOnce = (raw: readonly string[], name: string): string | undefined => {",
    );
    expect(app.indexOf("const sentOnce = ")).toBeLessThan(app.indexOf("export const createApp"));
    expect(app).not.toContain("request.get(");
  });

  // An unused function does not compile in the project this lands in.
  it("declares no way of reading a header where no route reads one", () => {
    expect(composeApp([])).not.toContain("sentOnce");
    expect(composeApp([])).not.toContain("const contained");
  });
});

// These are about the text that is written, and a text can say the right
// thing and do the wrong one. What the routes do with a request, over a
// socket, is asserted where there is one: a created project's own tests
// (`test/app.test.ts` in the service template). `scripts/golden-app.mjs` runs
// them under Express with the asking turned on (`callers-the-other-way`), and
// then breaks the reader three ways to see them fail (`readerFaults`).
describe("the routes of a resource that asks who is calling, as written", () => {
  it("hand `identify` a reader of the request's header lines as they arrived", () => {
    const source = routes([field("total", text)], {}, SIGNED_IN);

    expect(source).toContain(
      "const sentOnce = (raw: readonly string[], name: string): string | undefined => {",
    );
    expect(source).toContain("identify((name) => sentOnce(request.rawHeaders, name));");
    expect(source).toContain("const HEADER_LINES = 100;");
    // The headers read as Express has them are the version a write is held to
    // (`If-Match`) and what a list may be answered as (`Accept`): lists, which
    // two lines make one of, and nothing about who is calling. And whether a
    // create's body is a file of records or one record (`Content-Type`).
    expect(
      source
        .replaceAll('request.get("If-Match")', "")
        .replaceAll('request.get("Accept")', "")
        .replaceAll('request.get("Content-Type")', ""),
    ).not.toContain("request.get(");
    expect(source).not.toContain("request.headers[");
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
      ['router.patch("/:orderKey", (request, response) =>', "contained(async () => {"].join("\n"),
    );
    expect(source).toContain(
      'await handlers.revise(request.params.orderKey, () => bodyOf(request, response), request.get("If-Match"), arrival(request, response)),',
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

    expect(leftOut).toContain(
      "export const createOrderRoutes = (repository: OrderRepository): Router => {",
    );
    expect(leftOut).not.toContain("audit");
    expect(kept).toContain(
      "export const createOrderRoutes = (repository: OrderRepository, audit?: Audit): Router => {",
    );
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
    expect(code.every((line) => line.includes(", arrival(request, response))"))).toBe(true);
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
      "const arrival = (request: Request, response: Response): Arrived => {",
    );
    // The lines themselves, and not a reader of them: an id is read from them
    // as plain text, and where the request is said to have come from as it
    // arrived.
    expect(source).toContain(
      "const arrived = arrivalOf(request.rawHeaders, request.socket.remoteAddress);",
    );
    // Never an address a header had a say in. It is named, in the comment
    // that says why it is not read, and nowhere else.
    expect(source.split("`request.ip`").join("")).not.toContain("request.ip");
  });

  it("names the request in the answer, by the id that goes on record", () => {
    expect(written()).toContain('response.set("X-Request-Id", arrived.request);');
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
    expect(writes.split(", arrival(request, response))").length).toBe(6);
    expect(reads.split(", arrival(request, response))").length).toBe(8);
    expect(writes).toContain('await handlers.list(request.originalUrl, request.get("Accept")),');
    expect(reads).toContain(
      'await handlers.list(request.originalUrl, request.get("Accept"), arrival(request, response)),',
    );
  });

  it("comes after the caller and everything else a handler takes", () => {
    expect(written({}, SIGNED_IN)).toContain(
      'await handlers.remove(await asked(request, response, "remove", request.params.orderKey), request.params.orderKey, request.get("If-Match"), arrival(request, response)),',
    );
  });

  // `identify` rejected before any handler was asked, so nothing was put on
  // record and the answer named no request.
  it("is found out for a request whose sender could not be, which is then on record and named", () => {
    const source = written({}, SIGNED_IN);

    expect(source).toContain(
      [
        'const asked = (request: Request, response: Response, operation: AuditEntry["operation"], key?: string) =>',
        "caller(request).catch(async (failure: unknown) => {",
        "const arrived = arrival(request, response);",
        "",
        "await audit?.(unidentified(operation, key, arrived));",
        "",
        "throw failure;",
        "});",
      ].join("\n"),
    );
    expect(source).toContain("const caller = async (request: Request) =>");
    expect(source).toContain('await handlers.create(await asked(request, response, "create"), ');
    expect(source).toContain(
      'await handlers.revise(await asked(request, response, "revise", request.params.orderKey),',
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
    expect(listed).toContain('"Content-Type": "text/csv; charset=utf-8"');
    expect(listed).toContain('"X-Total-Count": String(answer.total)');
    expect(listed).toContain('filename=\"${answer.filename}\"');
    expect(listed).toContain('response.vary("Accept");');
  });

  it("is nowhere in routes that list nothing", () => {
    expect(unlisted).not.toContain("csv");
    expect(unlisted).not.toContain('response.vary("Accept");');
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
