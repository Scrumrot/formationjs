import { resourceFromForm } from "@formationjs/resource";
import { contained, emitServerKit, nodeBodyOf } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { emitGraphRoutes } from "./emit-graph-routes.js";
import { expressAdapter } from "./emit-routes.js";

// The one route that answers GraphQL, as it is written for Express. That it
// answers every request as the Hono binding does is asked of the three as
// they run (`examples/golden-api/src/graphql-bindings.test.ts`). What is asked
// here is that it reads a request with lines it shares, so that they cannot
// come to differ, that it takes only what it has a use for, and that what it
// takes from Express is still taken.

/** A function of a module, from its doc comment to the line it ends on. */
const declared = (module: string, name: string): string => {
  const from = module.indexOf(`const ${name} = `);
  const start = module.lastIndexOf("/**", from);
  const end = module.indexOf("\n};\n", from);

  return from === -1 ? "" : module.slice(start, end + 4);
};

const open = emitGraphRoutes({ app: "../app", identifies: false, records: false });
const asking = emitGraphRoutes({ app: "../app", identifies: true, records: false });
const keeping = emitGraphRoutes({ app: "../app", identifies: true, records: true });

/** The routes of a resource that keeps a record: the lines the graph's route shares with them are in them. */
const routes = (): string => {
  const resource = resourceFromForm({
    name: "Order",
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
  });

  if (resource.kind === "failed") throw new Error("resource did not derive");

  const kit = emitServerKit({
    resource: resource.value,
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: "generated",
    audited: "reads-and-writes",
  });

  return expressAdapter({ resource: resource.value, server: kit.binding }).files[0]?.content ?? "";
};

describe("the route", () => {
  it("answers a POST and nothing else, and only at its address as it is written", () => {
    expect(open.match(/router\.(get|post|put|patch|delete|all|route|head|options)\(/g)).toEqual([
      "router.post(",
    ]);
    // Ahead of the route: anything but a POST to the address leaves the router.
    expect(open.indexOf("router.use(")).toBeGreaterThan(-1);
    expect(open.indexOf("router.use(")).toBeLessThan(open.indexOf("router.post("));
    expect(open).toContain(
      ['if (request.method === "POST" && here(request)) next();', 'else next("router");'].join(
        "\n",
      ),
    );
    expect(declared(open, "here")).toContain(
      'return path === request.baseUrl && path.endsWith("/graphql");',
    );
  });

  it("takes the path out of an address given whole, and ends it at a fragment as at a query", () => {
    // Express routes `POST http://host/graphql` and `/graphql#a` to this
    // router by their path. Compared as they were sent, both were turned away.
    expect(declared(open, "here")).toContain(
      'const [path = ""] = request.originalUrl.replace(/^[a-z][a-z0-9+.-]*:\\/\\/[^/?#]*/i, "").split(/[?#]/);',
    );
  });

  it("does all it does inside the kit's contained, so that no failure reaches Express as it was", () => {
    expect(declared(open, "contained")).toBe(
      declared(contained("Express").join("\n"), "contained"),
    );
    expect(open).toContain(
      ['router.post("/", (request, response) =>', "contained(async () => {"].join("\n"),
    );
    // No handler of the router's is `async` where Express can see it.
    expect(open).not.toMatch(/router\.\w+\([^)]*async \(request/);
  });

  it("says what a server of somebody's own has to add, for a body that was refused", () => {
    expect(open).toContain("`closing` listener");
    expect(open).toContain("`requestTimeout`");
  });

  it("is never kept by a cache, whatever it answers", () => {
    expect(open).toContain(
      'response.status(answer.status).set("cache-control", "no-store").json(answer.body);',
    );
  });

  it("reads a body off Node's request with the kit's lines, and with no parser of Express's", () => {
    const kit = nodeBodyOf.join("\n");

    ["textOf", "outOfTime", "contentTypeOf", "bodyOf"].forEach((name) => {
      expect(declared(open, name)).not.toBe("");
      expect(declared(open, name)).toBe(declared(kit, name));
    });
    // Express's own parsers inflate a body and decode it by the charset it
    // declares: none of them is imported, so none can be called.
    expect(open).toContain('import { Router } from "express";');
    expect(open).not.toMatch(/\b(json|text|raw|urlencoded)\(\{/);
  });

  it("uses what a parser of the app's left of a body, where the request said JSON, and parses text itself", () => {
    const own = declared(open, "queryBodyOf");

    // Asked of the header lines as they arrived: two `Content-Type` lines are
    // none, where `request.headers` has the first of them.
    expect(own).toContain(
      "if (kept === undefined || !sendsJson(contentTypeOf(request.rawHeaders))) return bodyOf(request);",
    );
    expect(own).not.toContain("request.headers");
    expect(own).toContain("return JSON.parse(text) as unknown;");
    expect(open).toContain("body: await queryBodyOf(request),");
  });

  it("reads bytes a parser left as it reads text, and does not hand them on as a parsed body", () => {
    const own = declared(open, "queryBodyOf");

    // Behind `express.raw()` the body is a Buffer. Handed on as it was, each
    // byte of it was a name the request does not have.
    expect(own).toContain(
      [
        "const text =",
        'typeof kept === "string"',
        "? kept",
        ": ArrayBuffer.isView(kept)",
        "? new TextDecoder().decode(new Uint8Array(kept.buffer, kept.byteOffset, kept.byteLength))",
        ": undefined;",
        "",
        "if (text === undefined) return kept;",
      ].join("\n"),
    );
    expect(own).not.toContain("kept instanceof");
  });
});

describe("what the route is handed", () => {
  it("is the repositories alone where nothing asks who is calling and no read is kept", () => {
    expect(open).toContain(
      "export const createGraphRoutes = (repositories: Repositories): Router => {",
    );
    expect(open).toContain("const graph = createGraph(repositories);");
    expect(open).toContain('import type { Request } from "express";');
    expect(open).not.toContain("identify");
    expect(open).not.toContain("arrival");
    expect(open).not.toContain("randomUUID");
  });

  it("is a way to find out who is calling where something asks, read from the header lines as they arrived", () => {
    expect(asking).toContain(
      "export const createGraphRoutes = (repositories: Repositories, identify: Identify): Router => {",
    );
    // Not Express's own reading of a header, which keeps the first of two.
    expect(asking).toContain(
      "who: async () => identify((name) => sentOnce(request.rawHeaders, name)),",
    );
    expect(declared(asking, "sentOnce")).toBe(declared(routes(), "sentOnce"));
    expect(declared(asking, "sentOnce")).toContain("values.length === 1");
    expect(asking).not.toContain("arrival");
  });

  it("is the record too where reads are kept, with how each request arrived", () => {
    expect(keeping).toContain(
      // Left out, nothing is written: for a test, as it is for a resource's routes.
      "export const createGraphRoutes = (repositories: Repositories, identify: Identify, audit?: Audit): Router => {",
    );
    expect(keeping).toContain("const graph = createGraph(repositories, audit);");
    expect(keeping).toContain("arrived: arrival(request, response),");
    expect(keeping).toContain('import { randomUUID } from "node:crypto";');
    expect(keeping).toContain('import type { Request, Response } from "express";');
    ["arrivalOf", "arrival"].forEach((name) => {
      expect(declared(keeping, name)).not.toBe("");
      expect(declared(keeping, name)).toBe(declared(routes(), name));
    });
  });
});
