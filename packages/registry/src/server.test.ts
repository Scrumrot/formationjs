import { describe, expect, it } from "vitest";

import {
  agentSurfaceIds,
  agentSurfaces,
  apiFrameworks,
  graphIds,
  graphs,
  resolveServer,
} from "./server.js";

const messages = (selection: Parameters<typeof resolveServer>[0]): readonly string[] => {
  const resolution = resolveServer(selection);

  return resolution.kind === "invalid"
    ? resolution.diagnostics.map((diagnostic) => diagnostic.message)
    : [];
};

describe("resolving the server half of a stack", () => {
  it("accepts an API framework, a database, or both", () => {
    expect(resolveServer({ api: "hono" })).toEqual({ kind: "valid", server: { api: "hono" } });
    expect(resolveServer({ database: "postgres" })).toEqual({
      kind: "valid",
      server: { database: "postgres" },
    });
    expect(resolveServer({ api: "hono", database: "postgres" })).toEqual({
      kind: "valid",
      server: { api: "hono", database: "postgres" },
    });
  });

  it("refuses to run with nothing to generate, and says what could be", () => {
    expect(messages({})).toEqual([
      "Nothing to generate: pass --api (hono, express, fastify, axum, spring), --db (postgres, sqlite, mysql), or both.",
    ]);
  });

  it("tells a planned option from an unknown one", () => {
    expect(messages({ database: "sqlite" })).toEqual([
      'database "sqlite" is on the roadmap but not implemented yet.',
    ]);
    expect(messages({ api: "koa" })).toEqual([
      'Unknown API framework "koa". Known: hono, express, fastify, axum, spring.',
    ]);
  });

  it("takes a Java service beside Postgres, and refuses it beside anything else by name", () => {
    expect(apiFrameworks.spring).toMatchObject({ status: "available", language: "java" });
    expect(resolveServer({ api: "spring", database: "postgres" })).toEqual({
      kind: "valid",
      server: { api: "spring", database: "postgres" },
    });
    // "none" is a way of saying nothing, as it is for every other framework.
    expect(messages({ api: "spring", database: "postgres", auth: "none" })).toEqual([]);

    expect(messages({ api: "spring" })).toEqual([
      "Spring Boot (Java) services are written with a database: add --db postgres. Started with no DATABASE_URL, the service keeps its records in memory.",
    ]);
    expect(messages({ api: "spring", database: "postgres", client: "fetch" })).toEqual([
      "Spring Boot (Java) services do not have --client fetch beside them yet. Leave it out, and write the client in the project that calls the service, from the service's own description: formation resource openapi.json --select <Name> --client fetch.",
    ]);
    ["oidc", "client-certificate"].forEach((auth) => {
      expect(resolveServer({ api: "spring", database: "postgres", auth })).toEqual({
        kind: "valid",
        server: { api: "spring", database: "postgres", auth },
      });
    });
    expect(messages({ api: "spring", database: "postgres", graphql: "graph" }).join()).toMatch(
      /graphql "graph" is built beside --api hono, express, fastify or axum.*Beside --api spring it is on the roadmap/,
    );
    expect(messages({ api: "spring", database: "postgres", mcp: "tools" }).join()).toMatch(
      /mcp "tools" is built beside --api .*Beside --api spring it is on the roadmap/,
    );
    ["sqlite", "mysql"].forEach((database) => {
      expect(messages({ api: "spring", database })).toEqual([
        `database "${database}" is on the roadmap but not implemented yet. Spring Boot (Java) services are written for one database: --db postgres.`,
      ]);
    });
  });

  it("says what a framework in another language does not have yet, by name", () => {
    // Asked for alone, it is a stack like any other.
    expect(messages({ api: "axum" })).toEqual([]);
    // Postgres has a repository in Rust.
    expect(messages({ api: "axum", database: "postgres" })).toEqual([]);
    // One wrong flag still reads as one problem: an unknown database is said
    // to be unknown, and nothing is said about the language.
    expect(messages({ api: "axum", database: "oracle" })).toEqual([
      'Unknown database "oracle". Known: postgres, sqlite, mysql.',
    ]);
  });

  it("takes a client beside a framework in any language, since what it calls is HTTP", () => {
    // It used to be refused beside Rust ("do not have --client fetch yet"),
    // when a client was typed by the server's own TypeScript modules.
    expect(resolveServer({ api: "axum", client: "fetch" })).toEqual({
      kind: "valid",
      server: { api: "axum", client: "fetch" },
    });
    expect(resolveServer({ api: "axum", database: "postgres", client: "fetch" })).toEqual({
      kind: "valid",
      server: { api: "axum", database: "postgres", client: "fetch" },
    });
    // And by itself, where it calls the routes the schema's document describes.
    expect(resolveServer({ client: "fetch" })).toEqual({
      kind: "valid",
      server: { client: "fetch" },
    });
    // A database with nothing in front of it is routes that were forgotten.
    expect(messages({ database: "postgres", client: "fetch" })).toEqual([
      "A client calls routes, so --client needs --api (hono, express, fastify, axum, spring) beside it.",
    ]);
  });

  it("reports both problems in one run rather than one per run", () => {
    expect(messages({ api: "koa", database: "sqlite" })).toHaveLength(2);
  });

  it("keeps a way of identifying callers in the stack, and leaves `none` out of it", () => {
    expect(resolveServer({ api: "express", auth: "oidc" })).toEqual({
      kind: "valid",
      server: { api: "express", auth: "oidc" },
    });
    // Open routes asked for and open routes by saying nothing are one stack,
    // so nothing downstream has to ask the question two ways.
    expect(resolveServer({ api: "express", auth: "none" })).toEqual(
      resolveServer({ api: "express" }),
    );
  });

  it("refuses a way of identifying callers that has nowhere to be generated", () => {
    expect(messages({ database: "postgres", auth: "oidc" })).toEqual([
      "It is the routes that ask who is calling, so --auth oidc needs --api (hono, express, fastify, axum, spring) beside it.",
    ]);
    // A table alone has no routes, and no callers to leave unidentified.
    expect(messages({ database: "postgres", auth: "none" })).toEqual([]);
    expect(messages({ api: "axum", auth: "none" })).toEqual([]);
  });

  it("takes a certificate checked by a proxy where there are handlers that ask, and no way it does not know", () => {
    expect(resolveServer({ api: "hono", auth: "client-certificate" })).toEqual({
      kind: "valid",
      server: { api: "hono", auth: "client-certificate" },
    });
    // In Rust too: reading a header a proxy wrote takes nothing the crate lacks.
    expect(resolveServer({ api: "axum", auth: "client-certificate" })).toEqual({
      kind: "valid",
      server: { api: "axum", auth: "client-certificate" },
    });
    // Checking a signed token does take more, and has it: the crates are
    // the project's to have (the Rust template's `oidc` layer names them),
    // and the handlers ask the same question either way.
    expect(resolveServer({ api: "axum", auth: "oidc" })).toEqual({
      kind: "valid",
      server: { api: "axum", auth: "oidc" },
    });
    expect(messages({ api: "hono", auth: "saml" })).toEqual([
      'Unknown auth "saml". Known: none, oidc, client-certificate.',
    ]);
  });

  it("names a second surface, and serves one beside each framework it is built for", () => {
    // No graph asked for and no graph by saying nothing are one stack, as
    // open routes are: nothing downstream asks the question two ways, and a
    // project that says "none" is generated as one that says nothing.
    expect(resolveServer({ api: "hono", graphql: "none" })).toEqual(resolveServer({ api: "hono" }));
    expect(resolveServer({ api: "axum", database: "postgres", graphql: "none" })).toEqual(
      resolveServer({ api: "axum", database: "postgres" }),
    );
    // A graph is taken beside Hono, Express, Fastify and Axum, with any of the
    // rest of a stack: it asks the handlers, which are the same whatever is
    // beside them, through a binding each of the four has.
    (["hono", "express", "fastify", "axum"] as const).forEach((api) => {
      expect(resolveServer({ api, graphql: "graph" })).toEqual({
        kind: "valid",
        server: { api, graphql: "graph" },
      });
      expect(resolveServer({ api, database: "postgres", auth: "oidc", graphql: "graph" })).toEqual({
        kind: "valid",
        server: { api, database: "postgres", auth: "oidc", graphql: "graph" },
      });
    });
    // Beside Spring it is refused, in words that say where it is built and what
    // it does there, so the way on is in the message. Each of the four is a
    // value of the one flag, so they are joined by "or".
    expect(messages({ api: "spring", graphql: "graph" })).toEqual([
      'graphql "graph" is built beside --api hono, express, fastify or axum, where it answers queries and mutations. Beside --api spring it is on the roadmap but not implemented yet.',
    ]);
    expect(messages({ api: "spring", database: "postgres", graphql: "graph" })).toEqual(
      messages({ api: "spring", graphql: "graph" }),
    );
    // And with no service at all there are no handlers for it to ask.
    expect(messages({ database: "postgres", graphql: "graph" })).toEqual([
      'graphql "graph" is served beside a service\'s routes, through the handlers they ask, so it needs --api hono, express, fastify or axum beside it.',
    ]);
    // As a subgraph it is built beside the three that run TypeScript, and is
    // refused by name beside Axum, where a graph is built and this is not.
    (["hono", "express", "fastify"] as const).forEach((api) => {
      expect(resolveServer({ api, database: "postgres", graphql: "subgraph" })).toEqual({
        kind: "valid",
        server: { api, database: "postgres", graphql: "subgraph" },
      });
    });
    expect(
      (["axum", "spring"] as const).map((api) => messages({ api, graphql: "subgraph" })),
    ).toEqual(
      ["axum", "spring"].map((api) => [
        `graphql "subgraph" is built beside --api hono, express or fastify, where it answers queries and mutations. Beside --api ${api} it is on the roadmap but not implemented yet.`,
      ]),
    );
    expect(messages({ api: "hono", graphql: "/graphql" })).toEqual([
      'Unknown graphql "/graphql". Known: none, graph, subgraph.',
    ]);
    // "none" is no reason to generate anything, so alone it is nothing asked.
    expect(messages({ graphql: "none" })).toEqual([
      "Nothing to generate: pass --api (hono, express, fastify, axum, spring), --db (postgres, sqlite, mysql), or both.",
    ]);
  });

  it("lists every graph with the frameworks it is built for", () => {
    expect(graphIds).toEqual(["none", "graph", "subgraph"]);
    expect(graphIds.map((id) => [id, graphs[id].status, graphs[id].frameworks])).toEqual([
      ["none", "available", []],
      ["graph", "available", ["hono", "express", "fastify", "axum"]],
      ["subgraph", "available", ["hono", "express", "fastify"]],
    ]);
  });

  it("names tools for an agent, and serves them beside the one framework they are built for", () => {
    // None asked for and none by saying nothing are one stack, as with a graph.
    expect(resolveServer({ api: "hono", mcp: "none" })).toEqual(resolveServer({ api: "hono" }));
    expect(resolveServer({ api: "axum", database: "postgres", mcp: "none" })).toEqual(
      resolveServer({ api: "axum", database: "postgres" }),
    );
    // Beside Hono, with any of the rest of a stack, a graph included: each is
    // a surface of its own over the same handlers.
    expect(resolveServer({ api: "hono", mcp: "tools" })).toEqual({
      kind: "valid",
      server: { api: "hono", mcp: "tools" },
    });
    expect(
      resolveServer({
        api: "hono",
        database: "postgres",
        auth: "oidc",
        graphql: "graph",
        mcp: "tools",
      }),
    ).toEqual({
      kind: "valid",
      server: { api: "hono", database: "postgres", auth: "oidc", graphql: "graph", mcp: "tools" },
    });
    // Beside each of the others it is refused in the registry's words, as a
    // graph is beside Spring: where it is built, what it does there, and that
    // the rest is not built yet.
    expect(
      (["express", "fastify", "axum"] as const).map((api) => messages({ api, mcp: "tools" })),
    ).toEqual(
      (["express", "fastify", "axum"] as const).map((api) => [
        `mcp "tools" is built beside --api hono, where an agent lists, reads and creates records through the handlers the routes ask. Beside --api ${api} it is on the roadmap but not implemented yet.`,
      ]),
    );
    // And with no service at all there are no handlers for a tool to ask.
    expect(messages({ database: "postgres", mcp: "tools" })).toEqual([
      'mcp "tools" is served beside a service\'s routes, through the handlers they ask, so it needs --api hono beside it.',
    ]);
    expect(messages({ api: "hono", mcp: "/mcp" })).toEqual([
      'Unknown mcp "/mcp". Known: none, tools.',
    ]);
    expect(messages({ mcp: "none" })).toEqual([
      "Nothing to generate: pass --api (hono, express, fastify, axum, spring), --db (postgres, sqlite, mysql), or both.",
    ]);
  });

  // A flag's name and a config's key are the caller's words, so what is given
  // is the option: the one to change, and not the one it cannot stand beside.
  it("says which option each problem is about, in the order the problems are given", () => {
    const about = (selection: Parameters<typeof resolveServer>[0]): readonly unknown[] => {
      const resolution = resolveServer(selection);

      if (resolution.kind !== "invalid") return ["nothing wrong"];

      expect(resolution.problems.map(({ diagnostic }) => diagnostic)).toEqual(
        resolution.diagnostics,
      );

      return resolution.problems.map(({ option }) => option);
    };

    expect(
      about({ mcp: "a", graphql: "b", auth: "c", client: "d", database: "e", api: "f" }),
    ).toEqual(["api", "database", "client", "auth", "graphql", "mcp"]);
    expect(about({ api: "hono", database: "mysql" })).toEqual(["database"]);
    expect(about({ api: "spring", graphql: "graph" })).toEqual(["graphql"]);
    expect(about({ api: "express", mcp: "tools" })).toEqual(["mcp"]);
    expect(about({ database: "postgres", client: "fetch" })).toEqual(["client"]);
    expect(about({ database: "postgres", auth: "oidc" })).toEqual(["auth"]);
    // Nothing asked for is no one option's fault.
    expect(about({})).toEqual([undefined]);
  });

  it("lists every surface for an agent with the frameworks it is built for: one, beside Hono", () => {
    expect(agentSurfaceIds).toEqual(["none", "tools"]);
    expect(
      agentSurfaceIds.map((id) => [id, agentSurfaces[id].status, agentSurfaces[id].frameworks]),
    ).toEqual([
      ["none", "available", []],
      ["tools", "available", ["hono"]],
    ]);
  });
});
