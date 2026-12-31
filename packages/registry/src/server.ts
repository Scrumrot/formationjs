import type { Diagnostic } from "@formationjs/core";

import type { Status } from "./catalog.js";

/**
 * The server half of the registry: what can answer HTTP for a resource, and
 * what can store it. Same rules as the front-end half in `catalog.ts`: one
 * declarative list, `planned` entries named on purpose, and an entry marked
 * available only when an adapter exists (a test in the CLI fails if the two
 * disagree).
 *
 * The two axes are independent by construction. An API adapter is written
 * against the repository contract and a database adapter implements it
 * (`@formationjs/server-kit`), so no combination needs to be listed as
 * compatible: every available API framework works with every available
 * database.
 *
 * Within one language, that is. A framework is written in a language, and a
 * repository for a database has to be written in the same one. So a database
 * says which languages it has a repository in, and `resolveServer` says so by
 * name when a framework is asked for beside something its language lacks.
 *
 * A client is on neither side of that line. It runs in a browser and speaks
 * HTTP, so it goes with every available framework, in whatever language.
 */

export type ApiFrameworkId = "hono" | "express" | "fastify" | "axum" | "spring";

/**
 * The language a framework's services are written in. Choosing a framework
 * chooses it, so there is no flag for it and no way to ask for Hono in Rust.
 */
export type ServerLanguage = "typescript" | "rust" | "java";

export type DatabaseId = "postgres" | "sqlite" | "mysql";

/** What calls the routes from the other side: a generated, typed client. */
export type ApiClientId = "fetch" | "tanstack-query";

export type ApiFramework = Readonly<{
  label: string;
  status: Status;
  /** The package the generated routes import: from npm, for Rust from crates.io, for Java by its Maven coordinates. */
  package: string;
  language: ServerLanguage;
}>;

export type Database = Readonly<{
  label: string;
  status: Status;
  /** The languages a repository for it is generated in. A table is SQL, and is in none. */
  languages: readonly ServerLanguage[];
}>;

export const apiFrameworks: Readonly<Record<ApiFrameworkId, ApiFramework>> = {
  hono: { label: "Hono", status: "available", package: "hono", language: "typescript" },
  express: { label: "Express", status: "available", package: "express", language: "typescript" },
  fastify: { label: "Fastify", status: "available", package: "fastify", language: "typescript" },
  axum: { label: "axum (Rust)", status: "available", package: "axum", language: "rust" },
  spring: {
    label: "Spring Boot (Java)",
    status: "available",
    package: "org.springframework.boot:spring-boot-starter-webmvc",
    language: "java",
  },
};

export const databases: Readonly<Record<DatabaseId, Database>> = {
  postgres: { label: "Postgres", status: "available", languages: ["typescript", "rust", "java"] },
  sqlite: { label: "SQLite", status: "planned", languages: [] },
  mysql: { label: "MySQL", status: "planned", languages: [] },
};

export type ApiClient = Readonly<{
  label: string;
  status: Status;
}>;

export const apiClients: Readonly<Record<ApiClientId, ApiClient>> = {
  fetch: { label: "fetch", status: "available" },
  "tanstack-query": { label: "TanStack Query", status: "planned" },
};

/**
 * How a service finds out who is calling. `none` is a choice like the others
 * and not the absence of one: a project whose routes are open says so, in its
 * config, in a word somebody reviewing it can search for.
 */
export type AuthId = "none" | "oidc" | "client-certificate";

/** A way of identifying callers that has callers to identify: every one but `none`. */
export type CallerAuthId = Exclude<AuthId, "none">;

export type Auth = Readonly<{
  label: string;
  status: Status;
  /** The languages whose generated handlers ask who is calling. */
  languages: readonly ServerLanguage[];
  /**
   * The scheme a 401 names in `WWW-Authenticate`: what a caller who could not
   * be identified is told to come back with. `none` has no such answer to give.
   */
  challenge?: string;
}>;

export const auths: Readonly<Record<AuthId, Auth>> = {
  none: {
    label: "None: every route is open",
    status: "available",
    languages: ["typescript", "rust", "java"],
  },
  // A token from an identity provider, checked against that provider's keys.
  // It is also how a smart-card login reaches an API: the provider reads the
  // card's certificate and issues the token, and the API never sees the card.
  oidc: {
    label: "OpenID Connect: a signed token from an identity provider",
    status: "available",
    languages: ["typescript", "rust"],
    challenge: "Bearer",
  },
  // The other way a certificate login arrives: a proxy in front of the service
  // ends the TLS connection and passes on whose certificate it was.
  //
  // No scheme is registered for it: a certificate is shown while a connection
  // is made, and `WWW-Authenticate` is about what to send in a request. A 401
  // still has to name one (RFC 9110, 15.5.2), so it names this, which says in
  // a word what would have been accepted and which no browser acts on.
  "client-certificate": {
    label: "A client certificate, checked by a proxy in front of the service",
    status: "available",
    languages: ["typescript", "rust"],
    challenge: "ClientCertificate",
  },
};

/**
 * A second surface over the same resources, beside the routes: GraphQL.
 * `none` is a choice like the others, as it is for `auth`. `graph` is one
 * schema for one service. `subgraph` is the same with what a gateway needs to
 * join it to other services.
 *
 * The id is a word and not a path. The surface is served at one fixed place
 * (`/graphql`), so the one thing a project chooses is which kind it is, and
 * going from `graph` to `subgraph` is one key changed.
 */
export type GraphId = "none" | "graph" | "subgraph";

/** A surface that serves something: every one but `none`. */
export type ServedGraphId = Exclude<GraphId, "none">;

export type Graph = Readonly<{
  label: string;
  status: Status;
  /**
   * The frameworks a binding for it is written for. A graph is not a
   * framework's own routes: its handlers are the kit's, and what is written
   * for each framework is how a request reaches them. So a graph is available
   * for a framework by name, and this is where that is said.
   *
   * `resolveServer` refuses a graph beside any other framework by name, as
   * it does a database a language has no repository for. Empty for a word
   * that serves nothing, and for one that is still planned.
   */
  frameworks: readonly ApiFrameworkId[];
}>;

export const graphs: Readonly<Record<GraphId, Graph>> = {
  none: { label: "None: the routes are the one surface", status: "available", frameworks: [] },
  // Reads, writes and the record a reference points at, beside the routes of
  // each TypeScript framework. Not beside Axum's: the module that answers is
  // TypeScript, and nothing is written yet that answers from Rust.
  graph: {
    label: "GraphQL: one schema for the service",
    status: "available",
    frameworks: ["hono", "express", "fastify"],
  },
  subgraph: {
    label: "GraphQL, as a subgraph a gateway joins to others",
    status: "planned",
    frameworks: [],
  },
};

/**
 * A surface for an agent over the same resources, beside the routes: the
 * project's own MCP endpoint. `none` is a choice like the others. `tools` is
 * a tool to list, to read and to create for each resource, each of which asks
 * the handler its route asks.
 *
 * A word and not a path, for the reason a graph's is: the endpoint is at one
 * fixed place (`/mcp`), so what a project chooses is which kind it is. The
 * key a config holds it under is `mcp`, which is the protocol's name and the
 * word somebody looks for.
 */
export type AgentSurfaceId = "none" | "tools";

/** A surface that serves something: every one but `none`. */
export type ServedAgentSurfaceId = Exclude<AgentSurfaceId, "none">;

export type AgentSurface = Readonly<{
  label: string;
  status: Status;
  /**
   * The frameworks a binding for it is written for, as for a graph: what
   * answers a call is the kit's and has no framework in it, and what is
   * written for each framework is how a request reaches it. `resolveServer`
   * refuses the surface beside any other framework by name.
   */
  frameworks: readonly ApiFrameworkId[];
}>;

export const agentSurfaces: Readonly<Record<AgentSurfaceId, AgentSurface>> = {
  none: { label: "None: no endpoint for an agent", status: "available", frameworks: [] },
  // Beside Hono first, where GraphQL went first: the module that answers is
  // TypeScript with no framework in it, and the one binding written is Hono's.
  tools: {
    label: "MCP: a tool to list, read and create for each resource",
    status: "available",
    frameworks: ["hono"],
  },
};

export const apiFrameworkIds = Object.keys(apiFrameworks) as readonly ApiFrameworkId[];
export const authIds = Object.keys(auths) as readonly AuthId[];
export const graphIds = Object.keys(graphs) as readonly GraphId[];
export const agentSurfaceIds = Object.keys(agentSurfaces) as readonly AgentSurfaceId[];
export const apiClientIds = Object.keys(apiClients) as readonly ApiClientId[];
export const databaseIds = Object.keys(databases) as readonly DatabaseId[];

export type ServerSelection = Readonly<{
  api?: string;
  database?: string;
  client?: string;
  auth?: string;
  graphql?: string;
  mcp?: string;
}>;

/**
 * What to generate for a resource's server side. At least one of `api` and
 * `database` is set, and a `client` is only ever set beside an `api`. So is
 * `auth`, which is set only when callers are identified: asking for `none`
 * and asking for nothing resolve to the same stack. `graphql` is set only
 * when a graph is served, and `mcp` only when an agent's surface is, for the
 * same reason.
 */
export type ServerStack = Readonly<{
  api?: ApiFrameworkId;
  database?: DatabaseId;
  client?: ApiClientId;
  auth?: CallerAuthId;
  graphql?: ServedGraphId;
  mcp?: ServedAgentSurfaceId;
}>;

/**
 * One thing wrong with a selection, and the option it is about: the one to
 * change, and not the one it cannot stand beside. Absent where nothing was
 * asked for at all, which is no one option's fault.
 *
 * The diagnostic itself names no place. What an option is called is the
 * caller's to say: a flag of a command, or a key of a project's config.
 */
export type ServerProblem = Readonly<{
  option?: keyof ServerSelection;
  diagnostic: Diagnostic;
}>;

export type ServerResolution =
  | Readonly<{ kind: "valid"; server: ServerStack }>
  | Readonly<{
      kind: "invalid";
      diagnostics: readonly Diagnostic[];
      /** The same, in the same order, each with the option it is about. */
      problems: readonly ServerProblem[];
    }>;

type Lookup<Id extends string> =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "found"; id: Id }>
  | Readonly<{ kind: "problem"; problem: Diagnostic }>;

const onTheRoadmap = (kind: string, value: string): Diagnostic => ({
  severity: "error",
  code: "stack/incompatible",
  message: `${kind} "${value}" is on the roadmap but not implemented yet.`,
});

// The wording matches `resolve-stack.ts` word for word, so "unknown" and
// "planned" read the same whichever half of a stack they are about.
const pick = <Id extends string>(
  kind: string,
  value: string | undefined,
  ids: readonly Id[],
  statusOf: (id: Id) => Status,
): Lookup<Id> => {
  if (value === undefined) return { kind: "absent" };

  const match = ids.find((id) => id === value);

  if (match === undefined) {
    return {
      kind: "problem",
      problem: {
        severity: "error",
        code: "stack/unknown-option",
        message: `Unknown ${kind} "${value}". Known: ${ids.join(", ")}.`,
      },
    };
  }

  return statusOf(match) === "available"
    ? { kind: "found", id: match }
    : { kind: "problem", problem: onTheRoadmap(kind, value) };
};

/** Several values of one flag, as a sentence names them: "hono, express or fastify". */
const oneOf = (ids: readonly string[]): string =>
  ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} or ${ids.at(-1) ?? ""}`;

const invalid = (problems: readonly ServerProblem[]): ServerResolution => ({
  kind: "invalid",
  diagnostics: problems.map(({ diagnostic }) => diagnostic),
  problems,
});

/** Options that are each fine and cannot stand together, as the problem of the one to change. */
const incompatible = (option: keyof ServerSelection, message: string): ServerResolution =>
  invalid([{ option, diagnostic: { severity: "error", code: "stack/incompatible", message } }]);

/** What to do about callers where no way of identifying them is generated yet. */
const INSTEAD_OF_AUTH: Readonly<Partial<Record<ServerLanguage, string>>> = {
  java: ' Leave it out, say who may do what under "access" in each resource\'s entry, and give the service an Identify bean of your own, which is asked who is calling.',
};

export const resolveServer = (selection: ServerSelection): ServerResolution => {
  const api = pick(
    "API framework",
    selection.api,
    apiFrameworkIds,
    (id) => apiFrameworks[id].status,
  );
  const database = pick("database", selection.database, databaseIds, (id) => databases[id].status);
  const client = pick("client", selection.client, apiClientIds, (id) => apiClients[id].status);
  const auth = pick("auth", selection.auth, authIds, (id) => auths[id].status);
  // Named as the key is, like `auth`: "graphql" is the word a config holds.
  const graphql = pick("graphql", selection.graphql, graphIds, (id) => graphs[id].status);
  // And as its key is: "mcp" is the word a config holds.
  const mcp = pick("mcp", selection.mcp, agentSurfaceIds, (id) => agentSurfaces[id].status);
  // Exhaustive, so that an option added to a selection is asked about here.
  const looked: Readonly<Record<keyof ServerSelection, Lookup<string>>> = {
    api,
    database,
    client,
    auth,
    graphql,
    mcp,
  };
  const problems = (Object.keys(looked) as readonly (keyof ServerSelection)[]).flatMap((option) => {
    const lookup = looked[option];

    if (lookup.kind !== "problem") return [];

    // A Java service has no other to fall back on, so it is told which there is.
    return option === "database" &&
      api.kind === "found" &&
      apiFrameworks[api.id].language === "java"
      ? [
          {
            option,
            diagnostic: {
              ...lookup.problem,
              message: `${lookup.problem.message} ${apiFrameworks[api.id].label} services are written for one database: --db postgres.`,
            },
          },
        ]
      : [{ option, diagnostic: lookup.problem }];
  });

  if (problems.length > 0) return invalid(problems);

  // A graph is served beside a framework's routes, and is written for one
  // framework at a time. Said by name, with what is built, so that it reads as
  // a piece that is not there yet and not as a word that was misspelled. The
  // frameworks are joined by "or": each is a value of the one flag.
  if (graphql.kind === "found" && graphql.id !== "none") {
    const built = graphs[graphql.id].frameworks;

    if (api.kind !== "found" || !built.includes(api.id)) {
      return incompatible(
        "graphql",
        api.kind === "found"
          ? `graphql "${graphql.id}" is built beside --api ${oneOf(built)}, where it answers queries and mutations. Beside --api ${api.id} it is on the roadmap but not implemented yet.`
          : `graphql "${graphql.id}" is served beside a service's routes, through the handlers they ask, so it needs --api ${oneOf(built)} beside it.`,
      );
    }
  }

  // An agent's surface is served beside a framework's routes too, and is
  // refused beside any other in the same words a graph is: where it is built,
  // what it does there, and that the rest is not built yet.
  if (mcp.kind === "found" && mcp.id !== "none") {
    const built = agentSurfaces[mcp.id].frameworks;

    if (api.kind !== "found" || !built.includes(api.id)) {
      return incompatible(
        "mcp",
        api.kind === "found"
          ? `mcp "${mcp.id}" is built beside --api ${oneOf(built)}, where an agent lists, reads and creates records through the handlers the routes ask. Beside --api ${api.id} it is on the roadmap but not implemented yet.`
          : `mcp "${mcp.id}" is served beside a service's routes, through the handlers they ask, so it needs --api ${oneOf(built)} beside it.`,
      );
    }
  }

  // Checked only once each option is known on its own, for the reason
  // `resolveStack` gives: one wrong flag should read as one problem.
  // A client alone calls the routes the schema's own document describes. One
  // beside a database and no API has been asked for by somebody who meant to
  // have routes, and is told so.
  if (client.kind === "found" && api.kind !== "found" && database.kind === "found") {
    return incompatible(
      "client",
      `A client calls routes, so --client needs --api (${apiFrameworkIds.join(", ")}) beside it.`,
    );
  }

  // It is the routes that ask who is calling. With none generated there is
  // nothing for a way of identifying callers to be generated into.
  if (auth.kind === "found" && auth.id !== "none" && api.kind !== "found") {
    return incompatible(
      "auth",
      `It is the routes that ask who is calling, so --auth ${auth.id} needs --api (${apiFrameworkIds.join(", ")}) beside it.`,
    );
  }

  // What exists for TypeScript and not yet for another language is said here,
  // by name, so that it reads as one missing piece and not as a failed run.
  const language = api.kind === "found" ? apiFrameworks[api.id].language : "typescript";
  const lacking = [
    ...(database.kind === "found" && !databases[database.id].languages.includes(language)
      ? [{ option: "database" as const, flag: `--db ${database.id}` }]
      : []),
    // A client is not among them, whatever the language. It is TypeScript
    // and calls routes over HTTP, which are the same routes whichever language
    // answers: beside a service in another one it is typed by a module of
    // types written for it and not by the server's own. Where it is written
    // there is the command's to settle (`--web-out`) or the project's config
    // (`out` under `web`), since a folder of Rust is no place for it, and not
    // a question of what exists.
    ...(auth.kind === "found" && !auths[auth.id].languages.includes(language)
      ? [{ option: "auth" as const, flag: `--auth ${auth.id}` }]
      : []),
  ];

  if (api.kind === "found" && lacking.length > 0) {
    return incompatible(
      lacking[0]?.option ?? "api",
      `${apiFrameworks[api.id].label} services do not have ${lacking.map(({ flag }) => flag).join(" or ")} yet.${lacking.some(({ option }) => option === "auth") ? (INSTEAD_OF_AUTH[language] ?? "") : ""}`,
    );
  }

  // Two more that hold for one language. A Java service is written with its
  // tables, and is the one that also runs without them; and nothing in
  // TypeScript is written beside one, so a client of it is made as a client
  // of anybody's service is.
  if (language === "java" && api.kind === "found") {
    const { label } = apiFrameworks[api.id];

    if (database.kind !== "found") {
      return incompatible(
        "database",
        `${label} services are written with a database: add --db postgres. Started with no DATABASE_URL, the service keeps its records in memory.`,
      );
    }

    if (client.kind === "found") {
      return incompatible(
        "client",
        `${label} services do not have --client ${client.id} beside them yet. Leave it out, and write the client in the project that calls the service, from the service's own description: formation resource openapi.json --select <Name> --client ${client.id}.`,
      );
    }
  }

  if (api.kind !== "found" && database.kind !== "found" && client.kind !== "found") {
    return invalid([
      {
        diagnostic: {
          severity: "error",
          code: "stack/unknown-option",
          message: `Nothing to generate: pass --api (${apiFrameworkIds.join(", ")}), --db (${databaseIds.join(", ")}), or both.`,
        },
      },
    ]);
  }

  return {
    kind: "valid",
    server: {
      ...(api.kind === "found" ? { api: api.id } : {}),
      ...(database.kind === "found" ? { database: database.id } : {}),
      ...(client.kind === "found" ? { client: client.id } : {}),
      ...(auth.kind === "found" && auth.id !== "none" ? { auth: auth.id } : {}),
      ...(graphql.kind === "found" && graphql.id !== "none" ? { graphql: graphql.id } : {}),
      ...(mcp.kind === "found" && mcp.id !== "none" ? { mcp: mcp.id } : {}),
    },
  };
};
