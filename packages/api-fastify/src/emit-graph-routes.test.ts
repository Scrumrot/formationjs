import { resourceFromForm } from "@formationjs/resource";
import { contained, emitServerKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { emitGraphRoutes } from "./emit-graph-routes.js";
import { fastifyAdapter } from "./emit-routes.js";

// The one route that answers GraphQL, as it is written for Fastify. That it
// answers every request as the Hono binding does is asked of the three as
// they run (`examples/golden-api/src/graphql-bindings.test.ts`). What is asked
// here is that it reads a request with the lines a resource's routes read one
// with, so that the two cannot come to differ, that it takes only what it has
// a use for, and that what it takes from Fastify is still taken.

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

/** The routes of a resource that takes a body and keeps a record: every line the graph's route shares is in them. */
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

  return fastifyAdapter({ resource: resource.value, server: kit.binding }).files[0]?.content ?? "";
};

describe("the route", () => {
  it("answers a POST and nothing else, at its address and not with a slash after it", () => {
    expect(open.match(/app\.(get|post|put|patch|delete|all|route|head|options)\(/g)).toEqual([
      "app.post(",
    ]);
    // Left out, Fastify serves a route at `/` under a prefix at two addresses.
    expect(open).toContain('app.post("/", { prefixTrailingSlash: "no-slash" }, answered);');
  });

  it("is never kept by a cache, whatever it answers", () => {
    expect(open).toContain(
      'return reply.code(answer.status).header("cache-control", "no-store").send(answer.body);',
    );
  });

  it("reads a body with the lines a resource's routes read one with, and lets no parser of Fastify's reach it first", () => {
    const resource = routes();

    ["textOf", "outOfTime", "contentTypeOf", "bodyOf"].forEach((name) => {
      expect(declared(open, name)).not.toBe("");
      expect(declared(open, name)).toBe(declared(resource, name));
    });
    expect(open).toContain("body: await bodyOf(request.raw),");
    expect(open).toContain("app.removeAllContentTypeParsers();");
    expect(resource).toContain("app.removeAllContentTypeParsers();");
  });

  it("answers a Content-Type Fastify refuses itself as the route does, and hands on anything else", () => {
    expect(declared(open, "noMediaType")).toContain('"FST_ERR_CTP_INVALID_MEDIA_TYPE"');
    expect(open).toContain(
      [
        "app.setErrorHandler(async (refused: unknown, request, reply) => {",
        "if (!noMediaType(refused)) throw refused;",
        "",
        "return answered(request, reply);",
        "});",
      ].join("\n"),
    );
  });

  it("does all it does inside the kit's contained, so that what it fails with is no error the plugin takes for Fastify's", () => {
    // A failure that carried Fastify's own code had the plugin's handler ask
    // the graph a second time. What reaches that handler from the route now
    // carries no code at all.
    expect(declared(open, "contained")).toBe(
      declared(contained("Fastify").join("\n"), "contained"),
    );
    expect(open).toContain(
      [
        "const answered = (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> =>",
        "contained(async () => {",
        "const answer = await graph({",
      ].join("\n"),
    );
    expect(open).not.toContain("const answered = async");
  });

  it("says what a server of somebody's own has to add, for a body that was refused", () => {
    expect(open).toContain("`closing` listener");
    expect(open).toContain("`requestTimeout`");
  });
});

describe("what the route is handed", () => {
  it("is the repositories alone where nothing asks who is calling and no read is kept", () => {
    expect(open).toContain("(repositories: Repositories): FastifyPluginAsync =>");
    expect(open).toContain("const graph = createGraph(repositories);");
    expect(open).not.toContain("identify");
    expect(open).not.toContain("arrival");
    expect(open).not.toContain("randomUUID");
  });

  it("is a way to find out who is calling where something asks, read from the header lines as they arrived", () => {
    expect(asking).toContain(
      "(repositories: Repositories, identify: Identify): FastifyPluginAsync =>",
    );
    // Not Fastify's own reading of a header, which keeps the first of two.
    expect(asking).toContain(
      "who: async () => identify((name) => sentOnce(request.raw.rawHeaders, name)),",
    );
    expect(declared(asking, "sentOnce")).toBe(declared(routes(), "sentOnce"));
    expect(declared(asking, "sentOnce")).toContain("values.length === 1");
    expect(asking).not.toContain("arrival");
  });

  it("is the record too where reads are kept, with how each request arrived", () => {
    expect(keeping).toContain(
      // Left out, nothing is written: for a test, as it is for a resource's routes.
      "(repositories: Repositories, identify: Identify, audit?: Audit): FastifyPluginAsync =>",
    );
    expect(keeping).toContain("const graph = createGraph(repositories, audit);");
    expect(keeping).toContain("arrived: arrival(request, reply),");
    expect(keeping).toContain('import { randomUUID } from "node:crypto";');
    ["arrivalOf", "arrival"].forEach((name) => {
      expect(declared(keeping, name)).not.toBe("");
      expect(declared(keeping, name)).toBe(declared(routes(), name));
    });
  });
});
