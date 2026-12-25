import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Audited, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import type { ApiAdapterOutput, Guard } from "@formationjs/server-kit";
import { answeredOnHono, emitServerKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { honoAdapter } from "./emit-routes.js";

// The branches the golden project's resources do not reach. Whether the
// routes *work* is asserted there, against real Hono (examples/golden-api).
// What an operation answers is not this module's to decide, and is tested
// where it is decided: `emit-handlers.test.ts` in the server kit.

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

  return honoAdapter({ resource: outcome.value, server: kit.binding });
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

    expect(readOnly).toContain('app.get("/", ');
    expect(readOnly).toContain('app.get("/:orderKey", ');
    expect(readOnly).not.toContain("app.post(");
    expect(readOnly).not.toContain("app.put(");
    expect(readOnly).not.toContain("app.delete(");
  });

  it("reads a body only where an operation takes one", () => {
    const readOnly = routes([field("total", text)], { operations: ["list", "read"] });
    const writing = routes([field("total", text)]);

    expect(readOnly).toContain('import { createOrderHandlers } from "./handlers";');
    expect(readOnly).not.toContain("MALFORMED");
    expect(readOnly).not.toContain("bodyOf");
    expect(writing).toContain(
      'import { MALFORMED, MAX_BODY_BYTES, MAX_CSV_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, createOrderHandlers, sendsCsv, sendsJson } from "./handlers";',
    );
    // Handed over as a way of reading it, and not read here: the handlers
    // call it once they know the caller may. Read in the route, a body was
    // taken in whole before anybody had asked who sent it.
    expect(writing).toContain("await handlers.create(() => bodyOf(c), arrival(c))");
    expect(writing).not.toContain("await bodyOf(c)");
  });

  // A body was read as JSON whatever the request called it, and a page of
  // another site can have a browser send one as text. So the type is asked
  // first, of every body, and one that is not called JSON is not read.
  it("asks what a body is called before it reads one, and reads none that is not called JSON", () => {
    const source = routes([field("total", text)]);
    const reading = source.slice(source.indexOf("const bodyOf = "));

    expect(reading).toContain("if (!sendsJson(contentTypeOf(c))) return UNSUPPORTED;");
    // Ahead of the read, and ahead of what some middleware already read.
    expect(reading.indexOf("UNSUPPORTED")).toBeGreaterThan(-1);
    expect(reading.indexOf("UNSUPPORTED")).toBeLessThan(reading.indexOf("textOf(c.req.raw.body)"));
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

  it("names the key's parameter after the resource, never `id`", () => {
    const source = routes([field("total", text)]);

    // Hono hands a route its parents' parameters with its own. Mounted under
    // `/shops/:id/orders`, a route that read `id` was handed the shop's, and
    // read, replaced or deleted the order whose key that happened to be.
    expect(source).toContain(
      'app.get("/:orderKey", async (c) => send(c, await handlers.read(c.req.param("orderKey"))));',
    );
    expect(source).toContain(
      'send(c, await handlers.update(c.req.param("orderKey"), () => bodyOf(c), c.req.header("If-Match"), arrival(c))),',
    );
    expect(source).toContain('app.delete("/:orderKey", ');
    expect(source).not.toContain('"/:id"');
    expect(source).not.toContain('param("id")');
    // And says so where a person mounting the routes will read it.
    expect(source).toContain(
      " *   GET    /:orderKey  one record, with its version as its ETag, or 404",
    );
    expect(source).toContain(" *   GET    /           a page of records");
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

describe("what a route fails with", () => {
  // Hono answers an error that has a `getResponse` method with what the method
  // returns, so a failure that carried one would be answered as it said. Set
  // on the app the routes are declared on, which is the one Hono asks, also
  // once it is mounted in another.
  it("is answered by the app the routes are on, straight after it is made", () => {
    expect(routes([field("total", text)])).toContain(
      ["const app = new Hono();", ...answeredOnHono].join("\n"),
    );
    expect(answeredOnHono.join("\n")).toContain('return c.text("Internal Server Error", 500);');
    expect(answeredOnHono.join("\n")).not.toContain("getResponse()");
  });
});

describe("how a body is read", () => {
  it("counts it as it arrives and stops at the handlers' limit", () => {
    const source = routes([field("total", text)]);

    // `c.req.json()` reads all of a body before anything can measure it. This
    // binding had no limit at all: thirty megabytes were buffered and parsed.
    expect(source).not.toContain("c.req.json()");
    expect(source).toContain(
      "if (size + chunk.value.byteLength > MAX_BODY_BYTES) return TOO_LARGE;",
    );
    // It stops reading, and does not cancel: under Node a request's body is the
    // socket, and a cancel passed through to it closes the connection the
    // answer has yet to go out on.
    expect(source).not.toContain(".cancel(");
    // The limit is the handlers' number, not one written here.
    expect(source).not.toMatch(/102400|100_?000|100kb/);
  });

  it("hands over a marker for a body it could not, and lets the handlers answer", () => {
    const source = routes([field("total", text)]);

    expect(source).toContain(
      "return text === TOO_LARGE ? TOO_LARGE : (JSON.parse(text) as unknown);",
    );
    // And one for a read that failed because the request was out of time,
    // which is told from a body that is not JSON by the code of what the
    // read failed with, or of anything that names as its cause.
    expect(source).toContain("return outOfTime(cause) ? TIMED_OUT : MALFORMED;");
    expect(source).toContain('("code" in cause && cause.code === "ETIMEDOUT")');
    expect(source).toContain('("cause" in cause && outOfTime(cause.cause))');
    expect(source).not.toContain("413");
    expect(source).not.toContain("408");
    expect(source).not.toContain("too_large");
  });

  it("uses what a middleware of the app's has already read", () => {
    // A stream can be read once. Reading it again here would turn every body
    // an app-wide middleware had looked at into a malformed one.
    expect(routes([field("total", text)])).toContain(
      "c.req.raw.bodyUsed ? await c.req.text() : await textOf(c.req.raw.body)",
    );
  });
});

describe("what the binding leaves to the handlers", () => {
  it("chooses no status and writes no body of its own", () => {
    const source = routes([field("total", text)]);

    expect(source).toContain("return c.json(answer.body, answer.status);");
    expect(source).not.toContain('"not_found"');
    expect(source).not.toContain("safeParse");
    expect(source).not.toContain("orderInputSchema");
  });
});

// These are about the text that is written, and a text can say the right
// thing and do the wrong one. What the routes do with a request, over a
// socket, is asserted where there is one: a created project's own tests
// (`test/app.test.ts` in the service template). `scripts/golden-app.mjs` runs
// them under Hono with the asking turned on (`callers-the-other-way`), and
// then breaks the reader three ways to see them fail (`readerFaults`).
describe("the routes of a resource that asks who is calling, as written", () => {
  it("hand `identify` a reader of the request's header lines as they arrived", () => {
    const source = routes([field("total", text)], {}, SIGNED_IN);

    // `async`, so that an `identify` that throws where it stands is one that
    // rejected, and what follows is one path.
    expect(source).toContain("const caller = async (c: Context) => identify(headerOf(c));");
    expect(source).toContain(
      "const sentOnce = (raw: readonly string[], name: string): string | undefined => {",
    );
    expect(source).toContain(
      "const raw: unknown = (c.env as { incoming?: { rawHeaders?: unknown } } | undefined)?.incoming",
    );
    expect(source).toContain(": Object.entries(c.req.header()).flat();");
    expect(source).toContain("const arrived = linesOf(c);");
    expect(source).toContain("return (name) => sentOnce(arrived, name);");
    expect(source.indexOf("const linesOf = (")).toBeLessThan(source.indexOf("const headerOf = ("));
    expect(source).toContain("const HEADER_LINES = 100;");
    // Hono's own reading, which has already joined two values into one, is
    // the fallback and nothing else, and goes through the same reader.
    // The headers read as Hono has them are the version a write is held to
    // (`If-Match`) and what a list may be answered as (`Accept`): lists, which
    // two lines make one of, and nothing about who is calling.
    expect(
      source
        .replaceAll('c.req.header("If-Match")', "")
        .replaceAll('c.req.header("Accept")', "")
        // And whether a create's body is a file of records or one record.
        .replaceAll('c.req.header("Content-Type")', "")
        .split("c.req.header(").length,
    ).toBe(2);
    expect(source).not.toContain("c.req.header(name)");
  });

  // Hono has two `Content-Type` lines as one value, joined by a comma, and a
  // first line with a parameter read there as JSON: `application/json;a=b`
  // and then `text/plain` was a body that was read. So the lines are counted
  // in the request as Node took it in, as the other two frameworks count them.
  it("ask what a body is called of the request's own lines, where two are none", () => {
    const source = routes([field("total", text)]);
    const asking = source.slice(
      source.indexOf("const contentTypeOf = "),
      source.indexOf("const textOf = "),
    );

    expect(asking).toContain("?.incoming");
    expect(asking).toContain("?.rawHeaders;");
    expect(asking).toContain(
      `const said = raw.filter((_, at) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === "content-type");`,
    );
    expect(asking).toContain("return said.length === 1 ? said[0] : undefined;");
    // Whether a create's body is a file of records is asked the same way.
    expect(source).toContain("sendsCsv(contentTypeOf(c))");
    expect(source).not.toContain('sendsCsv(c.req.header("Content-Type"))');
    // Hono's joined value is the fallback, where there is no request of Node's.
    expect(source.split('c.req.header("Content-Type")')).toHaveLength(2);
  });

  it("say, where the code is, what cannot be told without Node's request", () => {
    expect(routes([field("total", text)], {}, SIGNED_IN)).toContain("a repeat is not seen");
  });

  it("ask nobody, and declare nothing to ask with, where every route is open", () => {
    // And nothing is put on record: a resource that only reads, in a project
    // that keeps no reads. One that is put on record reads headers too, for
    // what they said of where a request came from (see the cases of how a
    // request arrived, below).
    const source = routes([field("total", text)], { operations: ["list", "read"] });

    expect(routes([field("total", text)])).not.toContain("identify");
    expect(source).not.toContain("sentOnce");
    expect(source).not.toContain("linesOf");
    expect(source).not.toContain("headerOf");
    expect(source).not.toContain("identify");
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

describe("a revise", () => {
  it("is the same address as a replace, by PATCH, and only where a record can be replaced", () => {
    const source = routes([field("total", text)]);
    const without = routes([field("total", text)], { operations: ["list", "read", "create"] });

    expect(source).toContain('app.patch("/:orderKey", async (c) =>');
    expect(source).toContain(
      'send(c, await handlers.revise(c.req.param("orderKey"), () => bodyOf(c), c.req.header("If-Match"), arrival(c))),',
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
      "export const createOrderRoutes = (repository: OrderRepository): Hono => {",
    );
    expect(leftOut).not.toContain("audit");
    expect(kept).toContain(
      "export const createOrderRoutes = (repository: OrderRepository, audit?: Audit): Hono => {",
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
    expect(code.every((line) => line.includes(", arrival(c))"))).toBe(true);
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

    expect(source).toContain("const arrival = (c: Context): Arrived => {");
    expect(source).toContain(
      'const arrived = arrivalOf(linesOf(c), typeof peer === "string" ? peer : undefined);',
    );
    // The lines themselves, and not a reader of them: an id is read from them
    // as plain text, and where the request is said to have come from as it
    // arrived. Nobody is asked who is calling here, so nothing reads a header
    // for that, and a function nothing calls would not compile.
    expect(source).toContain("const linesOf = (c: Context): readonly string[] => {");
    expect(source).not.toContain("headerOf");
    expect(source).toContain(")?.incoming?.socket?.remoteAddress;");
    // Never an address a header had a say in.
    expect(source).not.toContain('c.req.header("x-forwarded-for")');
  });

  it("names the request in the answer, by the id that goes on record", () => {
    expect(written()).toContain('c.header("X-Request-Id", arrived.request);');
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
    expect(writes.split(", arrival(c))").length).toBe(6);
    expect(reads.split(", arrival(c))").length).toBe(8);
    expect(writes).toContain('send(c, await handlers.list(c.req.url, c.req.header("Accept")))');
    expect(reads).toContain(
      'send(c, await handlers.list(c.req.url, c.req.header("Accept"), arrival(c)))',
    );
  });

  it("comes after the caller and everything else a handler takes", () => {
    expect(written({}, SIGNED_IN)).toContain(
      'send(c, await handlers.remove(await asked(c, "remove", c.req.param("orderKey")), c.req.param("orderKey"), c.req.header("If-Match"), arrival(c))),',
    );
  });

  // `identify` rejected before any handler was asked, so nothing was put on
  // record and the answer named no request.
  it("is found out for a request whose sender could not be, which is then on record and named", () => {
    const source = written({}, SIGNED_IN);

    expect(source).toContain(
      [
        'const asked = (c: Context, operation: AuditEntry["operation"], key?: string) =>',
        "caller(c).catch(async (failure: unknown) => {",
        "const arrived = arrival(c);",
        "",
        "await audit?.(unidentified(operation, key, arrived));",
        "",
        "throw failure;",
        "});",
      ].join("\n"),
    );
    // Each route that is put on record says what it is, and names the record
    // where the address does. A PATCH is a revise, as its entry has it.
    expect(source).toContain(
      'await handlers.create(await asked(c, "create"), () => bodyOf(c), arrival(c))',
    );
    expect(source).toContain(
      'await handlers.revise(await asked(c, "revise", c.req.param("orderKey")),',
    );
    // A read is not on record here, and asks as it did.
    expect(source).toContain('handlers.read(await caller(c), c.req.param("orderKey"))');
    expect(source).toMatch(/import \{[^}]*\bunidentified\b[^}]*\} from ".\/handlers";/);
    expect(source).toMatch(/import type \{[^}]*\bAuditEntry\b[^}]*\} from ".\/handlers";/);
    // Nobody to find out, nothing to say of them.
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
    expect(listed).toContain('c.header("Vary", "Accept", { append: true });');
  });

  it("is nowhere in routes that list nothing", () => {
    expect(unlisted).not.toContain("csv");
    expect(unlisted).not.toContain('c.header("Vary", "Accept", { append: true });');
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
