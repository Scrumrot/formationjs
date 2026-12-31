import { answeredOnHono } from "@formationjs/server-kit";
import type { Mounted } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { composeApp } from "./emit-app.js";

// The shapes of project the golden app does not have: several resources, one
// that needs a function from the app, one with no database behind it. That the
// composed module *runs* is the golden app's job (examples/golden-app).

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
  database: { factory: "createPostgresTaskRepository", clientType: "SqlClient" },
  example: {
    bodies: "taskExample",
    refused: "taskRefused",
    inputSchema: "taskInputSchema",
    key: "id",
    operations: ["list", "read", "create"],
  },
};

const tickets: Mounted = {
  slug: "support-tickets",
  name: "supportTickets",
  from: "./resources/support-tickets",
  routes: "createSupportTicketRoutes",
  // Generated without the `list` operation: mounted, and no page to ask for.
  listable: false,
  textAsJson: [],
  writes: true,
  reads: true,
  repositoryType: "SupportTicketRepository",
  memoryRepository: "createMemorySupportTicketRepository",
  database: { factory: "createPostgresSupportTicketRepository", clientType: "SqlClient" },
  managed: { inputType: "SupportTicketInput", managedType: "SupportTicketManaged" },
};

describe("mounting", () => {
  // The app's own routes (who is calling, its description of itself) fail on
  // this app and not on a resource's, so it answers a failure itself too.
  it("answers what a route of its own fails with, straight after the app is made", () => {
    expect(composeApp([tasks, tickets])).toContain(
      ["const app = new Hono({ getPath: sent });", ...answeredOnHono].join("\n"),
    );
  });

  it("mounts each resource under its own path, in the order given", () => {
    const app = composeApp([tasks, tickets]);

    expect(app).toContain('app.route("/tasks", createTaskRoutes(repositories.tasks, audit));');
    expect(app).toContain(
      'app.route("/support-tickets", createSupportTicketRoutes(repositories.supportTickets, audit));',
    );
    expect(app).toContain('export const resources = ["tasks", "support-tickets"] as const;');
    expect(app.indexOf('"/tasks"')).toBeLessThan(app.indexOf('"/support-tickets"'));
  });

  it("is still an app with nothing mounted: a project with no resources yet", () => {
    const app = composeApp([]);

    expect(app).toContain("export type Repositories = Readonly<Record<never, never>>;");
    expect(app).toContain("export const resources = [] as const;");
    expect(app).toContain('app.get("/health"');
    expect(app).not.toContain("postgresRepositories");
    // Nothing is mounted, so nothing reads the storage it is handed. Named as
    // unread on purpose: under `noUnusedParameters`, which a created project
    // turns on, `repositories` here did not compile.
    expect(app).toContain(
      "export const createApp = (_repositories: Repositories, _info?: ApiInfo, _identify?: Identify, _audit?: Audit, _following?: Following): Hono => {",
    );
  });
});

describe("what the module says about itself", () => {
  // Files that are written once and never regenerated (a project's entry
  // point, its tests) are written against this module. So what it exports has
  // one shape whatever the config says, and the config shows in the values.

  it("takes the API's name whether or not it serves a description", () => {
    const silent = composeApp([tasks]);
    const described = composeApp([{ ...tasks, openapi: "taskOpenApi" }], {
      openapi: "/openapi.json",
    });

    // Taking "openapi" out of the config used to take this parameter away,
    // and the entry point that passes a name stopped compiling.
    expect(silent).toContain(
      "export const createApp = (repositories: Repositories, _info?: ApiInfo, _identify?: Identify, audit: Audit = toOutput, _following?: Following): Hono => {",
    );
    expect(described).toContain(
      'export const createApp = (repositories: Repositories, info: ApiInfo = { title: "API", version: "0.0.0" }, _identify?: Identify, audit: Audit = toOutput, _following?: Following): Hono => {',
    );
    expect(
      [silent, described].map((app) => app.includes("export type ApiInfo = Readonly<{")),
    ).toEqual([true, true]);
    expect(silent).not.toContain("openApi(");
  });

  it("says where it serves its description, or that it serves none", () => {
    expect(composeApp([tasks])).toContain(
      "export const openApiPath: string | undefined = undefined;",
    );
    expect(
      composeApp([{ ...tasks, openapi: "taskOpenApi" }], { openapi: "/api/openapi.json" }),
    ).toContain('export const openApiPath: string | undefined = "/api/openapi.json";');
    // Asked to describe an API one of whose resources has no description:
    // none is served, and the module says that, not what the config asked for.
    expect(composeApp([tasks], { openapi: "/openapi.json" })).toContain(
      "export const openApiPath: string | undefined = undefined;",
    );
  });

  it("says which resources can be listed, apart from which are mounted", () => {
    const app = composeApp([tasks, tickets]);

    expect(app).toContain('export const resources = ["tasks", "support-tickets"] as const;');
    expect(app).toContain(
      'export const listable: readonly (typeof resources)[number][] = ["tasks"];',
    );
    expect(composeApp([])).toContain(
      "export const listable: readonly (typeof resources)[number][] = [];",
    );
  });

  it("says which columns of a file have their text as JSON, by the resource, and names no other", () => {
    const app = composeApp([{ ...tasks, textAsJson: ["openTo", "x-extra"] }, tickets]);

    expect(app).toContain(
      ["> = {", 'tasks: ["openTo", "x-extra"],', "};", "", "/**", " * What it takes to write"].join(
        "\n",
      ),
    );
    // A resource whose path is no name of a property's is under its path all the same.
    expect(composeApp([{ ...tickets, textAsJson: ["payload"] }])).toContain(
      '"support-tickets": ["payload"],',
    );
    // Always there, so that a test that reads it compiles whatever is mounted.
    expect(composeApp([])).toContain(
      [
        "export const textAsJson: Readonly<",
        "  Partial<Record<(typeof resources)[number], readonly string[]>>",
        "> = {",
        "};",
      ].join("\n"),
    );
  });
});

describe("examples", () => {
  it("publishes, for each resource that has one, what a test needs to write to it", () => {
    const app = composeApp([tasks, tickets]);

    expect(app).toContain(
      [
        "export const examples: readonly ResourceExample[] = [",
        "{",
        'resource: "tasks",',
        'key: "id",',
        'operations: ["list", "read", "create"],',
        "bodies: taskExample,",
        "refused: taskRefused,",
        "accepted: (body) => taskInputSchema.parseAsync(body),",
        "},",
        "];",
      ].join("\n"),
    );
    expect(app).toMatch(
      /import \{ createMemoryTaskRepository, [^}]*taskExample, taskRefused, taskInputSchema \} from/,
    );
    // The resource with no example is mounted like the other and is not in
    // the list, and nothing is imported for it that it does not export.
    expect(app).not.toContain("supportTicketExample");
    expect(app).not.toContain("supportTicketInputSchema");
  });

  it("publishes an empty list, of the same type, when no resource has one", () => {
    // The type and the name are there whatever the project holds: a test
    // written once imports both, and has to go on compiling.
    expect(composeApp([tickets])).toContain(
      "export const examples: readonly ResourceExample[] = [\n];",
    );
    expect(composeApp([])).toContain("export type ResourceExample = Readonly<{");
  });
});

describe("storage", () => {
  it("offers both kinds of repositories when every resource has a database behind it", () => {
    const app = composeApp([tasks]);

    expect(app).toContain("export const memoryRepositories = (): Repositories => ({");
    expect(app).toContain(
      "export const postgresRepositories = (client: SqlClient): Repositories => ({",
    );
    expect(app).toContain("tasks: createPostgresTaskRepository(client),");
    expect(app).toContain("export type { SqlClient };");
  });

  it("offers only memory when any resource has none: no app half on Postgres by accident", () => {
    const { database: _database, ...memoryOnly } = tasks;
    const app = composeApp([memoryOnly, tickets]);

    expect(app).not.toContain("postgresRepositories");
    expect(app).not.toContain("createPostgresSupportTicketRepository");
    expect(app).not.toContain("SqlClient");
  });
});

describe("what only the app can supply", () => {
  it("asks for one function per resource that needs one, and passes each along", () => {
    const app = composeApp([tasks, tickets]);

    expect(app).toContain("export type Managed = Readonly<{");
    expect(app).toContain("supportTickets: (input: SupportTicketInput) => SupportTicketManaged;");
    expect(app).toContain(
      "export const memoryRepositories = (managed: Managed): Repositories => ({",
    );
    expect(app).toContain(
      "supportTickets: createMemorySupportTicketRepository({ managed: managed.supportTickets }),",
    );
    expect(app).toContain(
      "supportTickets: createPostgresSupportTicketRepository(client, { managed: managed.supportTickets }),",
    );
    // The resource that needs nothing is constructed with nothing.
    expect(app).toContain("tasks: createMemoryTaskRepository(),");
  });

  it("asks for nothing when no resource needs it", () => {
    expect(composeApp([tasks])).not.toContain("Managed");
  });
});

describe("who is calling", () => {
  // The same rule as for the API's name: an entry point and a test are written
  // once, so what they import is there whatever the config says of callers.
  const guarded: Mounted = {
    ...tasks,
    access: {
      list: { kind: "anyone" },
      read: { kind: "signed-in" },
      create: { kind: "roles", roles: ["maintainer", "admin"] },
    },
  };
  // Rules, and every one of them open: a resource nobody is asked about.
  const open: Mounted = {
    ...tickets,
    access: { read: { kind: "anyone" }, create: { kind: "anyone" } },
  };
  const scheme = { type: "http", scheme: "bearer", bearerFormat: "JWT" };

  it("exports the same names whether or not the project identifies its callers", () => {
    const without = composeApp([tasks]);
    const withRules = composeApp([guarded], { auth: { id: "oidc", securityScheme: scheme } });

    [without, withRules].forEach((app) => {
      expect(app).toContain("export type Caller =");
      expect(app).toContain("export type Identify =");
      expect(app).toContain("export const authentication: string | undefined =");
      expect(app).toContain("export const grants:");
      expect(app).toContain("export const roles: readonly string[] =");
    });
    expect(without).toContain("export const authentication: string | undefined = undefined;");
    expect(without).toContain("export const roles: readonly string[] = [];");
    expect(withRules).toContain('export const authentication: string | undefined = "oidc";');
  });

  it("hands `identify` to the routes that ask who is calling, and to no others", () => {
    const app = composeApp([guarded, open], { auth: { id: "oidc", securityScheme: scheme } });

    expect(app).toContain(
      'app.route("/tasks", createTaskRoutes(repositories.tasks, identify, audit));',
    );
    expect(app).toContain(
      'app.route("/support-tickets", createSupportTicketRoutes(repositories.supportTickets, audit));',
    );
  });

  it("takes every caller for nobody unless it is handed a way to find out", () => {
    const app = composeApp([guarded], { auth: { id: "oidc", securityScheme: scheme } });

    expect(app).toContain('const nobody: Identify = () => Promise.resolve({ kind: "anonymous" });');
    expect(app).toContain(
      "identify: Identify = nobody, audit: Audit = toOutput, _following?: Following): Hono => {",
    );
  });

  it("takes an `identify` it does not use where nobody is asked, so an entry point compiles both ways", () => {
    const app = composeApp([tasks]);

    expect(app).toContain(
      "_identify?: Identify, audit: Audit = toOutput, _following?: Following): Hono => {",
    );
    expect(app).not.toContain("const nobody");
  });

  describe("asked of the app itself", () => {
    const asking = { auth: { id: "oidc", securityScheme: scheme } };

    it("is answered at a path of its own, with what `identify` makes of the request", () => {
      const app = composeApp([guarded], asking);

      expect(app).toContain('export const callerPath: string | undefined = "/whoami";');
      expect(app).toContain('app.get("/whoami", async (c) =>');
      expect(app).toContain(
        'c.json(await identify(headerOf(c)), 200, { "cache-control": "no-store" }),',
      );
    });

    // A header sent twice is one not sent, and that is told from the request
    // as Node took it in. What reads it is declared once, above the app.
    it("is written to read the request's headers as they arrived, through `sentOnce`", () => {
      const app = composeApp([guarded], asking);

      expect(app).toContain('import type { Context } from "hono";');
      expect(app).toContain(
        "const sentOnce = (raw: readonly string[], name: string): string | undefined => {",
      );
      expect(app).toContain(
        "const headerOf = (c: Context): ((name: string) => string | undefined) => {",
      );
      expect(app).toContain(": Object.entries(c.req.header()).flat();");
      expect(app).toContain("return (name) => sentOnce(arrived, name);");
      expect(app).toContain("const HEADER_LINES = 100;");
      expect(app.indexOf("const sentOnce = ")).toBeLessThan(app.indexOf("const headerOf = "));
      expect(app.indexOf("const headerOf = ")).toBeLessThan(app.indexOf("export const createApp"));
      // Hono's own reading is the one place a repeat is not seen, and only
      // where there is no request of Node's to read from. It is every header
      // at once, handed to the same reader, and never one asked for by name.
      expect(app.split("c.req.header(").length).toBe(2);
      expect(app).not.toContain("c.req.header(name)");
    });

    // An unused function, or a type nothing names, does not compile in the
    // project this lands in.
    it("declares none of that where no route reads a header", () => {
      const app = composeApp([tasks]);

      expect(app).not.toContain("sentOnce");
      expect(app).not.toContain("headerOf");
      expect(app).not.toContain("Context");
    });

    it("is answered before any resource is asked, like the health check", () => {
      const app = composeApp([guarded], asking);

      expect(app.indexOf('app.get("/whoami"')).toBeGreaterThan(app.indexOf('app.get("/health"'));
      expect(app.indexOf('app.get("/whoami"')).toBeLessThan(app.indexOf('app.route("/tasks"'));
    });

    it("is answered where every route of every resource is open, so `identify` is read there too", () => {
      const app = composeApp([open], asking);

      expect(app).toContain('app.get("/whoami"');
      expect(app).toContain(
        "identify: Identify = nobody, audit: Audit = toOutput, _following?: Following): Hono => {",
      );
      expect(app).toContain("const nobody: Identify =");
    });

    it("is not a path of a project that asks nobody", () => {
      const app = composeApp([tasks]);

      expect(app).toContain("export const callerPath: string | undefined = undefined;");
      expect(app).not.toContain("/whoami");
    });

    it("is in the API's description of itself, as a route that asks for nothing", () => {
      const described = composeApp([{ ...guarded, openapi: "describe" }], {
        ...asking,
        openapi: "/openapi.json",
      });
      const open = composeApp([{ ...tasks, openapi: "describe" }], { openapi: "/openapi.json" });

      expect(described).toContain('"/whoami": {"get":{"operationId":"whoAmI"');
      // No `security` on it: nobody is turned away for not saying who they are.
      expect(described.slice(described.indexOf('"/whoami": {'))).not.toMatch(
        /"whoAmI"[^\n]*"security"/,
      );
      expect(open).not.toContain("whoAmI");
    });
  });

  it("publishes each resource's rules as the config states them, and every role once", () => {
    const app = composeApp([guarded, open], { auth: { id: "oidc", securityScheme: scheme } });

    expect(app).toContain("tasks: {");
    expect(app).toContain('list: "anyone",');
    expect(app).toContain('read: "signed-in",');
    expect(app).toContain('create: ["maintainer", "admin"],');
    // A path that is not an identifier is a quoted key.
    expect(app).toContain('"support-tickets": {');
    expect(app).toContain('export const roles: readonly string[] = ["admin", "maintainer"];');
  });

  it("declares the security scheme only where an operation points at it", () => {
    const described = (mounted: readonly Mounted[]): string =>
      composeApp(
        mounted.map((entry) => ({ ...entry, openapi: "describe" })),
        { openapi: "/openapi.json", auth: { id: "oidc", securityScheme: scheme } },
      );

    expect(described([guarded])).toContain(
      'securitySchemes: { caller: {"type":"http","scheme":"bearer","bearerFormat":"JWT"} },',
    );
    expect(described([open])).not.toContain("securitySchemes");
    expect(
      composeApp([{ ...tasks, openapi: "describe" }], { openapi: "/openapi.json" }),
    ).not.toContain("securitySchemes");
  });
});

describe("the record of who changed what", () => {
  const readOnly: Mounted = { ...tasks, writes: false };

  it("is handed to the routes of every resource that changes a record, and to no others", () => {
    const app = composeApp([tasks, { ...readOnly, slug: "prices", name: "prices" }]);

    expect(app).toContain('app.route("/tasks", createTaskRoutes(repositories.tasks, audit));');
    expect(app).toContain('app.route("/prices", createTaskRoutes(repositories.prices));');
  });

  it("is kept even by an entry point that did not say where: printed, a line for each", () => {
    const app = composeApp([tasks]);

    expect(app).toContain("audit: Audit = toOutput, _following?: Following): Hono => {");
    expect(app).toContain(
      'console.log(JSON.stringify({ log: "audit", at: new Date().toISOString(), ...entry }));',
    );
  });

  it("is declared, and not used, where nothing mounted changes a record", () => {
    const app = composeApp([readOnly]);

    // An entry point names `Audit` whether or not anything is put on record.
    expect(app).toContain("export type Audit = (entry: AuditEntry) => void | Promise<void>;");
    expect(app).toContain("_audit?: Audit, _following?: Following): Hono => {");
    // A constant nothing reads is a compile error where this lands.
    expect(app).not.toContain("toOutput");
  });

  it("fits every resource's own entry: any of its operations, and a caller only where one is asked", () => {
    const app = composeApp([tasks]);

    expect(app).toContain('operation: "create" | "update" | "revise" | "remove";');
    expect(app).toContain("caller?: Caller;");
  });
});

// The same record in a project that says reads are kept on it too
// (`"audit": "reads-and-writes"` under `"server"`).
describe("the record, in a project that keeps reads on it too", () => {
  const readOnly: Mounted = { ...tasks, writes: false, slug: "prices", name: "prices" };
  const kept = { audited: "reads-and-writes" } as const;

  it("is handed to the routes of a resource that only reads, as to one that changes a record", () => {
    const app = composeApp([tasks, readOnly], kept);

    expect(app).toContain('app.route("/tasks", createTaskRoutes(repositories.tasks, audit));');
    expect(app).toContain('app.route("/prices", createTaskRoutes(repositories.prices, audit));');
  });

  it("is kept, and printed where nobody said where, by an app whose resources only read", () => {
    const app = composeApp([readOnly], kept);

    expect(app).toContain("audit: Audit = toOutput, _following?: Following): Hono => {");
    expect(app).toContain(
      'console.log(JSON.stringify({ log: "audit", at: new Date().toISOString(), ...entry }));',
    );
  });

  it("names the reads among what an entry can say was asked for, and says why they are there", () => {
    const app = composeApp([tasks], kept);

    expect(app).toContain(
      'operation: "list" | "read" | "create" | "update" | "revise" | "remove";',
    );
    expect(app).toContain("Reads are kept because formation.config.json says so");
    expect(composeApp([tasks])).toContain('operation: "create" | "update" | "revise" | "remove";');
    expect(composeApp([tasks])).not.toContain("Reads are kept");
  });

  it.each([[[tasks]], [[readOnly]], [[tasks, readOnly]]])(
    "is the app it always was where the setting is left out, or says writes",
    (mounted) => {
      expect(composeApp(mounted, { audited: "writes" })).toBe(composeApp(mounted));
    },
  );
});

// GraphQL beside the routes (`"graphql": "graph"` under `"server"`): one more
// thing the app mounts, handed what the resources' routes are handed.
describe("a graph beside the routes", () => {
  const graph = { from: "./graphql/routes" };

  it("is mounted at its one address, after every resource, over the same repositories", () => {
    const app = composeApp([tasks, tickets], {
      graph: { ...graph, identifies: false, records: false },
    });

    expect(app).toContain('import { createGraphRoutes } from "./graphql/routes";');
    expect(app).toContain('app.route("/graphql", createGraphRoutes(repositories));');
    expect(app.indexOf('"/support-tickets"')).toBeLessThan(app.indexOf('"/graphql"'));
    expect(app).toContain("It answers GraphQL at `POST /graphql` too");
  });

  it("is handed the way to find out who is calling, and the record, where it has a use for each", () => {
    const app = composeApp([tasks], {
      audited: "reads-and-writes",
      graph: { ...graph, identifies: true, records: true },
    });

    expect(app).toContain(
      'app.route("/graphql", createGraphRoutes(repositories, identify, audit));',
    );
    expect(
      composeApp([tasks], { graph: { ...graph, identifies: true, records: false } }),
    ).toContain('app.route("/graphql", createGraphRoutes(repositories, identify));');
  });

  it("is nothing in an app that was not asked for one: not a line", () => {
    const app = composeApp([tasks, tickets]);

    expect(app).not.toContain("raph");
  });
});

/** A resource as it is mounted, named as the kit names one called this. */
const called = (name: string, slug: string): Mounted => ({
  slug,
  name: slug,
  from: `./resources/${slug}`,
  routes: `create${name}Routes`,
  listable: true,
  textAsJson: [],
  writes: true,
  reads: true,
  repositoryType: `${name}Repository`,
  memoryRepository: `createMemory${name}Repository`,
  database: { factory: `createPostgres${name}Repository`, clientType: "SqlClient" },
});

/** Every name the module's import lines put in scope, as it is called there. */
const importedBy = (app: string): readonly string[] =>
  [...app.matchAll(/^import (?:type )?\{([^}]*)\} from /gm)].flatMap(([, names = ""]) =>
    names
      .split(",")
      .map((name) => name.trim().replace(/^type /, ""))
      .filter((name) => name.length > 0)
      .map((name) => name.split(" as ").at(-1) ?? name),
  );

// A resource's routes are made by `create<Name>Routes`, and the graph's by
// `createGraphRoutes`: a resource called Graph exports the graph's own name,
// and the app imports both. It was written with the one name imported twice,
// which does not compile.
describe("a graph beside a resource called Graph", () => {
  const graph = { from: "./graphql/routes", identifies: false, records: false };

  it("imports no name twice, and mounts each by a name of its own", () => {
    const app = composeApp([tasks, called("Graph", "graphs")], { graph });
    const imported = importedBy(app);

    expect(imported).toContain("createGraphRoutes");
    expect(imported.filter((name, at) => imported.indexOf(name) !== at)).toEqual([]);
    // The resource keeps the name its folder exports, which an app's own
    // files import. The graph's is what gives way, and only here.
    expect(app).toContain(
      'import { createGraphRoutes as createRoutesForGraph } from "./graphql/routes";',
    );
    expect(app).toContain('app.route("/graphs", createGraphRoutes(repositories.graphs, audit));');
    expect(app).toContain('app.route("/graphql", createRoutesForGraph(repositories));');
  });

  it("is handed who is calling and the record under that name too", () => {
    expect(
      composeApp([called("Graph", "graphs")], {
        graph: { ...graph, identifies: true, records: true },
      }),
    ).toContain('app.route("/graphql", createRoutesForGraph(repositories, identify, audit));');
  });

  it.each([
    ["Graphs", "graphses"],
    ["GraphNode", "graph-nodes"],
    ["RoutesForGraph", "routes-for-graphs"],
  ])("is imported by its own name beside a resource called %s", (name, slug) => {
    const app = composeApp([called(name, slug)], { graph });
    const imported = importedBy(app);

    expect(imported.filter((one, at) => imported.indexOf(one) !== at)).toEqual([]);
    expect(app).toContain('import { createGraphRoutes } from "./graphql/routes";');
    expect(app).toContain('app.route("/graphql", createGraphRoutes(repositories));');
  });

  it("steps round whatever a resource exports, the second name it would have had among them", () => {
    // No resource's routes are called this: the kit ends each in `Routes`.
    // Held all the same, since a binding names what it mounts.
    const second: Mounted = { ...called("Other", "others"), routes: "createRoutesForGraph" };
    const app = composeApp([called("Graph", "graphs"), second], { graph });
    const imported = importedBy(app);

    expect(imported.filter((name, at) => imported.indexOf(name) !== at)).toEqual([]);
    expect(app).toContain('app.route("/graphql", createRoutesForGraph_(repositories));');
  });

  it("leaves the tools' name alone, which no resource's routes can have", () => {
    const app = composeApp([called("Graph", "graphs"), called("Tool", "tools")], {
      graph,
      tools: { from: "./mcp/routes", identifies: false, records: false },
    });
    const imported = importedBy(app);

    expect(imported.filter((name, at) => imported.indexOf(name) !== at)).toEqual([]);
    expect(app).toContain('import { createRoutesForTools } from "./mcp/routes";');
  });
});

// Tools for an agent beside the routes (`"mcp": "tools"` under `"server"`):
// one more thing the app mounts, handed what the resources' routes are handed
// and the name the service says of itself.
describe("tools for an agent beside the routes", () => {
  const tools = { from: "./mcp/routes" };

  it("are mounted at their one address, after every resource, over the same repositories", () => {
    const app = composeApp([tasks, tickets], {
      tools: { ...tools, identifies: false, records: false },
    });

    expect(app).toContain('import { createRoutesForTools } from "./mcp/routes";');
    expect(app).toContain('app.route("/mcp", createRoutesForTools(repositories, info));');
    expect(app.indexOf('"/support-tickets"')).toBeLessThan(app.indexOf('"/mcp"'));
    expect(app).toContain("It answers an agent at `POST /mcp` too");
  });

  it("are handed the way to find out who is calling, and the record, where they have a use for each", () => {
    expect(
      composeApp([tasks], {
        audited: "reads-and-writes",
        tools: { ...tools, identifies: true, records: true },
      }),
    ).toContain('app.route("/mcp", createRoutesForTools(repositories, info, identify, audit));');
    expect(
      composeApp([tasks], { tools: { ...tools, identifies: true, records: false } }),
    ).toContain('app.route("/mcp", createRoutesForTools(repositories, info, identify));');
    expect(
      composeApp([tasks], { tools: { ...tools, identifies: false, records: true } }),
    ).toContain('app.route("/mcp", createRoutesForTools(repositories, info, audit));');
  });

  it("are told the name the app was told, which an app with no description of itself reads for nothing else", () => {
    // Without tools and without a description, nothing reads `info`.
    expect(composeApp([tasks])).toContain("_info?: ApiInfo");

    const app = composeApp([tasks], { tools: { ...tools, identifies: false, records: false } });

    expect(app).toContain('info: ApiInfo = { title: "API", version: "0.0.0" }');
    expect(app).not.toContain("_info");
    // It still serves no description of itself, and says so.
    expect(app).toContain("It serves no description of itself.");
    expect(app).not.toContain("/openapi.json");
  });

  it("are handed the repositories of an app that mounts no resource, which then reads them", () => {
    // Nothing else reads them there, and a parameter nothing reads is spelt
    // with an underscore: the tools' line would name one that is not there.
    expect(composeApp([])).toContain("_repositories: Repositories");

    const app = composeApp([], { tools: { ...tools, identifies: false, records: false } });

    expect(app).toContain("repositories: Repositories,");
    expect(app).not.toContain("_repositories");
    expect(app).toContain('app.route("/mcp", createRoutesForTools(repositories, info));');
  });

  it("come after a graph, where the app has both", () => {
    const app = composeApp([tasks], {
      graph: { from: "./graphql/routes", identifies: false, records: false },
      tools: { ...tools, identifies: false, records: false },
    });

    expect(app.indexOf('app.route("/graphql"')).toBeGreaterThan(-1);
    expect(app.indexOf('app.route("/graphql"')).toBeLessThan(app.indexOf('app.route("/mcp"'));
  });

  it("are nothing in an app that was not asked for them: not a line", () => {
    const app = composeApp([tasks, tickets]);

    expect(app).not.toContain("mcp");
    expect(app).not.toContain("Tools");
    expect(app).not.toContain("agent");
  });
});
