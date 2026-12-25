import { resourceFromForm } from "@formationjs/resource";
import { answeredOnHono, emitServerKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { emitGraphRoutes } from "./emit-graph-routes.js";
import { honoAdapter } from "./emit-routes.js";

// The one route that answers GraphQL, as it is written for Hono. That it
// refuses what a resource's routes refuse is asked of an app that runs
// (`examples/golden-api/src/graphql.test.ts`). What is asked here is that it
// reads a request with the lines a resource's routes read one with, so that
// the two cannot come to differ, and that it takes only what it has a use for.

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

describe("the route", () => {
  // Hono answers an error that has a `getResponse` method with what the method
  // returns, so a failure that carried one would be answered as it said. Set
  // on the app the routes are declared on, which is the one Hono asks, also
  // once it is mounted in another.
  it("answers what it fails with itself, in every shape it is made in", () => {
    [open, asking, keeping].forEach((source) => {
      expect(source).toContain(["const app = new Hono();", ...answeredOnHono].join("\n"));
    });
  });

  it("answers a POST and nothing else", () => {
    expect(open.match(/app\.(get|post|put|patch|delete|all|on|use)\(/g)).toEqual(["app.post("]);
  });

  it("is never kept by a cache, whatever it answers", () => {
    expect(open).toContain(
      'return c.json(answer.body, answer.status, { "cache-control": "no-store" });',
    );
  });

  it("reads a body with the lines a resource's routes read one with", () => {
    // A resource that takes a body: its routes module has the same functions.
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
    });
    const routes =
      honoAdapter({ resource: resource.value, server: kit.binding }).files[0]?.content ?? "";

    ["textOf", "outOfTime", "bodyOf"].forEach((name) => {
      expect(declared(open, name)).not.toBe("");
      expect(declared(open, name)).toBe(declared(routes, name));
    });
  });
});

describe("what the route is handed", () => {
  it("is the repositories alone where nothing asks who is calling and no read is kept", () => {
    expect(open).toContain(
      "export const createGraphRoutes = (repositories: Repositories): Hono => {",
    );
    expect(open).toContain("const graph = createGraph(repositories);");
    expect(open).not.toContain("identify");
    expect(open).not.toContain("arrival");
    expect(open).not.toContain("randomUUID");
  });

  it("is a way to find out who is calling where something asks, read from the header lines as they arrived", () => {
    expect(asking).toContain(
      "export const createGraphRoutes = (repositories: Repositories, identify: Identify): Hono => {",
    );
    // Not Hono's own reading of a header, which joins one sent twice.
    expect(asking).toContain("who: async () => identify(headerOf(c)),");
    expect(declared(asking, "sentOnce")).toContain("values.length === 1");
    expect(asking).not.toContain("arrival");
  });

  it("is the record too where reads are kept, with how each request arrived", () => {
    expect(keeping).toContain(
      // Left out, nothing is written: for a test, as it is for a resource's routes.
      "export const createGraphRoutes = (repositories: Repositories, identify: Identify, audit?: Audit): Hono => {",
    );
    expect(keeping).toContain("const graph = createGraph(repositories, audit);");
    expect(keeping).toContain("arrived: arrival(c),");
    expect(keeping).toContain('import { randomUUID } from "node:crypto";');
  });
});
