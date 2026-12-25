import { resourceFromForm } from "@formationjs/resource";
import { answeredOnHono, emitServerKit } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { emitGraphRoutes } from "./emit-graph-routes.js";
import { honoAdapter } from "./emit-routes.js";
import { emitToolRoutes } from "./emit-tool-routes.js";

// The one route that answers an agent's tools, as it is written for Hono.
// That it refuses what a resource's routes refuse is asked of an app that
// runs (`examples/golden-api/src/mcp.test.ts`). What is asked here is that it
// reads a request with the lines a resource's routes read one with, so that
// the two cannot come to differ, and that it takes only what it has a use for.

/** A function of a module, from its doc comment to the line it ends on. */
const declared = (module: string, name: string): string => {
  const from = module.indexOf(`const ${name} = `);
  const start = module.lastIndexOf("/**", from);
  const end = module.indexOf("\n};\n", from);

  return from === -1 ? "" : module.slice(start, end + 4);
};

const open = emitToolRoutes({ app: "../app", identifies: false, records: false });
const asking = emitToolRoutes({ app: "../app", identifies: true, records: false });
const keeping = emitToolRoutes({ app: "../app", identifies: true, records: true });
const noting = emitToolRoutes({ app: "../app", identifies: false, records: true });

describe("the route", () => {
  // Hono answers an error that has a `getResponse` method with what the method
  // returns, so a failure that carried one would be answered as it said. Set
  // on the app the routes are declared on, which is the one Hono asks, also
  // once it is mounted in another.
  it("answers what it fails with itself, in every shape it is made in", () => {
    [open, asking, keeping, noting].forEach((source) => {
      expect(source).toContain(["const app = new Hono();", ...answeredOnHono].join("\n"));
    });
  });

  it("routes every method to the module, which says which it answers", () => {
    // A client of the protocol asks for a stream with a GET and ends a
    // session with a DELETE. Routed with `post` alone, each would be Hono's
    // 404, and the client would take the address for one that is not there.
    expect(open.match(/app\.(get|post|put|patch|delete|all|on|use)\(/g)).toEqual(["app.all("]);
    expect(open).toContain("method: c.req.method,");
    expect(open).toContain('if (answer.allow !== undefined) c.header("Allow", answer.allow);');
  });

  it("is never kept by a cache, whatever it answers, a notification too", () => {
    expect(open.indexOf('c.header("cache-control", "no-store");')).toBeGreaterThan(-1);
    expect(open.indexOf('c.header("cache-control", "no-store");')).toBeLessThan(
      open.indexOf("if (answer.status === 202) return c.body(null, 202);"),
    );
  });

  it("hands its body over to be asked for, and reads none before it is", () => {
    // The module refuses a request for its method and for where it came from
    // with the body unread.
    expect(open).toContain("body: () => bodyOf(c),");
    expect(open.match(/bodyOf\(c\)/g)).toHaveLength(1);
  });

  it("hands over every line of a header, so one sent twice is seen to be", () => {
    expect(open).toContain("sent: (name) => sent(c, name),");
    expect(declared(open, "sent")).toContain(
      "return lines.filter((_, at) => at % 2 === 1 && lines[at - 1]?.toLowerCase() === name);",
    );
    // Not Hono's own reading of a header, which joins one sent twice.
    expect(declared(open, "sent")).not.toContain("c.req.header");
  });

  it("says where to come back with what, where a handler could not tell who was asking", () => {
    expect(open).toContain(
      'if (answer.challenge !== undefined) c.header("WWW-Authenticate", answer.challenge);',
    );
  });

  it("reads a request with the lines a resource's routes and the graph's route read one with", () => {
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
    const graph = emitGraphRoutes({ app: "../app", identifies: true, records: true });

    ["textOf", "outOfTime", "bodyOf"].forEach((name) => {
      expect(declared(open, name)).not.toBe("");
      expect(declared(open, name)).toBe(declared(routes, name));
    });
    ["sentOnce", "linesOf", "headerOf", "arrival", "arrivalOf"].forEach((name) => {
      expect(declared(keeping, name)).not.toBe("");
      expect(declared(keeping, name)).toBe(declared(graph, name));
    });
  });
});

describe("what the route is handed", () => {
  it("is the repositories and the service's name where nothing asks who is calling and nothing is kept", () => {
    expect(open).toContain(
      "export const createRoutesForTools = (repositories: Repositories, info: ApiInfo): Hono => {",
    );
    expect(open).toContain("const tools = createTools(repositories, info);");
    expect(open).toContain('import type { ApiInfo, Repositories } from "../app";');
    expect(open).not.toContain("identify");
    expect(open).not.toContain("arrival");
    expect(open).not.toContain("randomUUID");
    expect(open).not.toContain("const sentOnce");
  });

  it("is a way to find out who is calling where something asks, read from the header lines as they arrived", () => {
    expect(asking).toContain(
      "export const createRoutesForTools = (repositories: Repositories, info: ApiInfo, identify: Identify): Hono => {",
    );
    // Not Hono's own reading of a header, which joins one sent twice.
    expect(asking).toContain("who: async () => identify(headerOf(c)),");
    expect(declared(asking, "sentOnce")).toContain("values.length === 1");
    expect(asking).not.toContain("arrival");
  });

  it("is the record too where something is kept, with how each request arrived", () => {
    expect(keeping).toContain(
      // Left out, nothing is written: for a test, as it is for a resource's routes.
      "export const createRoutesForTools = (repositories: Repositories, info: ApiInfo, identify: Identify, audit?: Audit): Hono => {",
    );
    expect(keeping).toContain("const tools = createTools(repositories, info, audit);");
    expect(keeping).toContain("arrived: arrival(c),");
    expect(keeping).toContain('import { randomUUID } from "node:crypto";');
    expect(keeping).toContain(
      'import type { ApiInfo, Arrived, Audit, Identify, Repositories } from "../app";',
    );
  });

  it("is the record without who is calling, where a project keeps a record and guards nothing", () => {
    expect(noting).toContain(
      "export const createRoutesForTools = (repositories: Repositories, info: ApiInfo, audit?: Audit): Hono => {",
    );
    expect(noting).toContain("arrived: arrival(c),");
    expect(noting).not.toContain("identify");
    expect(noting).not.toContain("who:");
  });
});
