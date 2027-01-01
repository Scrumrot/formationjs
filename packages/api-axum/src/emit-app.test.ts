import { describe, expect, it } from "vitest";

import type { AxumMounted } from "./emit-app.js";
import { composeAxumApp, composeResourcesModule } from "./emit-app.js";

// The two modules of a Rust project that belong to no one resource, as text.
// That they compile, with one resource, with several and with none, is the
// Rust golden app's job (scripts/golden-app-rust.mjs), which builds each.

const tasks: AxumMounted = {
  module: "tasks",
  slug: "tasks",
  routes: "task_routes",
  memoryRepository: "MemoryTaskRepository",
  writes: true,
  reads: true,
  textAsJson: [],
  postgresRepository: "PostgresTaskRepository",
  example: { make: "task_example", key: "id", operations: ["list", "read", "create"] },
};

const orders: AxumMounted = {
  module: "purchase_orders",
  slug: "purchase-orders",
  routes: "purchase_order_routes",
  memoryRepository: "MemoryPurchaseOrderRepository",
  writes: true,
  reads: true,
  textAsJson: [],
  postgresRepository: "PostgresPurchaseOrderRepository",
};

/** A resource that can only be read: nothing it does changes a record. */
const prices: AxumMounted = {
  module: "prices",
  slug: "prices",
  routes: "price_routes",
  memoryRepository: "MemoryPriceRepository",
  writes: false,
  reads: true,
  textAsJson: [],
  postgresRepository: "PostgresPriceRepository",
};

const options = { resources: "crate::resources", database: true };

/** The same project, identifying its callers by a certificate. */
const identifying = {
  ...options,
  identifies: { authentication: "client-certificate", callerPath: "/whoami" },
};

/** A resource anyone signed in may read and only a maintainer may change. */
const guardedTasks: AxumMounted = {
  ...tasks,
  access: {
    list: { kind: "signed-in" },
    read: { kind: "signed-in" },
    create: { kind: "roles", roles: ["maintainer"] },
  },
};

/** One with rules, every one of which is "anyone": it asks nobody who they are. */
const openPrices: AxumMounted = { ...prices, access: { list: { kind: "anyone" } } };

/** One an auditor may read as well, to have two resources that ask. */
const guardedOrders: AxumMounted = {
  ...orders,
  access: { read: { kind: "roles", roles: ["maintainer", "auditor"] } },
};

describe("the module that declares the resources", () => {
  it("declares each resource's module, in the order of their names", () => {
    expect(composeResourcesModule([tasks, orders])).toBe(
      "pub mod purchase_orders;\npub mod tasks;\n",
    );
  });

  it("is an empty module for a project with no resources yet", () => {
    expect(composeResourcesModule([])).toBe("");
  });

  it("tells clippy a module of the folder's own name is meant, on that line and no other", () => {
    // A resource called `Resource`, in a project that keeps its resources in
    // `src/resources`: clippy reports a module inside one of its own name,
    // and a project that denies warnings does not build.
    const resource: AxumMounted = { ...tasks, module: "resources", slug: "resources" };

    expect(composeResourcesModule([resource, tasks], "crate::resources")).toBe(
      [
        "// A module of the same name as the one it is in, and meant. One of the two",
        "// names is a resource's own and the other is not, so neither gives way.",
        "#[allow(clippy::module_inception)]",
        "pub mod resources;",
        "pub mod tasks;",
        "",
      ].join("\n"),
    );
    // Under another folder the same module is like any other.
    expect(composeResourcesModule([resource, tasks], "crate::api")).toBe(
      "pub mod resources;\npub mod tasks;\n",
    );
    expect(composeResourcesModule([resource, tasks], "crate::api::resources")).toContain(
      "#[allow(clippy::module_inception)]\npub mod resources;",
    );
  });
});

describe("the app", () => {
  it("mounts each resource under its own path, in memory and on Postgres", () => {
    const app = composeAxumApp([tasks, orders], options);

    // By its whole path, and never brought into scope by its bare name: see
    // the test of a module named for a crate, below.
    expect(app).not.toContain("use crate::resources");
    expect(app).toContain('pub const RESOURCES: [&str; 2] = ["tasks", "purchase-orders"];');
    // The path is the resource's, with its hyphen; the module is Rust's, without.
    expect(app).toContain(
      '.nest("/purchase-orders", crate::resources::purchase_orders::routes::purchase_order_routes(crate::resources::purchase_orders::repository::MemoryPurchaseOrderRepository::new(), audit))',
    );
    // One pool, handed to each repository: a clone for all but the last.
    expect(app).toContain(
      "crate::resources::tasks::postgres::PostgresTaskRepository::new(pool.clone())",
    );
    expect(app).toContain(
      "crate::resources::purchase_orders::postgres::PostgresPurchaseOrderRepository::new(pool), audit)",
    );
    expect(app).toContain('.route("/health", get(health))');
  });

  it("says which columns of a file have their text as JSON, by the resource, and names no other", () => {
    expect(
      composeAxumApp([{ ...orders, textAsJson: ["payload", "extra"] }, tasks], options),
    ).toContain(
      'pub const TEXT_AS_JSON: &[(&str, &[&str])] = &[("purchase-orders", &["payload", "extra"])];',
    );
    // Always there, so that a test that reads it compiles whatever is mounted.
    expect(composeAxumApp([tasks], options)).toContain(
      "pub const TEXT_AS_JSON: &[(&str, &[&str])] = &[];",
    );
  });

  it("names a module by its whole path, so that one named for a crate takes no name from the app", () => {
    // `time` is a crate this file reads `OffsetDateTime` from, and `header`
    // a module it imports where callers are identified. A resource's module
    // brought in by either name would take that name's place.
    const named = (module: string): AxumMounted => ({ ...tasks, module, slug: module });
    const app = composeAxumApp([named("time"), named("header")], options);

    expect(app).not.toContain("use crate::resources");
    expect(app).toContain("use time::OffsetDateTime;");
    expect(app).toContain(
      '.nest("/time", crate::resources::time::routes::task_routes(crate::resources::time::repository::MemoryTaskRepository::new(), audit.clone()))',
    );
    expect(app).toContain("crate::resources::header::postgres::PostgresTaskRepository::new(pool)");
    expect(app).toContain("let example = crate::resources::time::example::task_example();");
    // No line names a resource's module any other way.
    expect(app).not.toMatch(
      /(?<!crate::resources::)\b(?:time|header)::(?:routes|repository|postgres|example|openapi)\b/,
    );
  });

  it("hands tests each resource's example, and only for a resource that has one", () => {
    const app = composeAxumApp([tasks, orders], options);

    expect(app).toContain("let example = crate::resources::tasks::example::task_example();");
    expect(app).toContain('operations: &["list", "read", "create"],');
    expect(app).not.toContain("crate::resources::purchase_orders::example");
  });

  it("has no app over a database where the project has none", () => {
    const app = composeAxumApp([tasks], { ...options, database: false });

    expect(app).toContain("pub fn memory_app() -> Router {");
    expect(app).not.toContain("postgres_app");
    expect(app).not.toContain("use sqlx::PgPool;");
  });

  it("compiles with no resources: nothing to import, no example, a pool it does not use", () => {
    const app = composeAxumApp([], options);

    expect(app).not.toContain("use crate::resources");
    expect(app).toContain("pub const RESOURCES: [&str; 0] = [];");
    expect(app).toContain("Vec::new()");
    // A parameter nothing reads says so, which is what the compiler asks of it.
    expect(app).toContain(
      "pub fn postgres_app_with<A: Audit, I: Identify>(\n_pool: PgPool,\n_audit: A,\n_identify: I,\n) -> Router {",
    );
    // And what calls it hands it a pool all the same.
    expect(app).toContain("pub fn postgres_app(pool: PgPool) -> Router {");
  });

  it("declares what an attempt is put on record with, once, for every resource to take", () => {
    const app = composeAxumApp([tasks, orders], options);

    expect(app).toContain("pub struct AuditEntry {");
    expect(app).toContain("pub trait Audit: Clone + Send + Sync + 'static {");
    expect(app).toContain("pub struct ToOutput;");
    expect(app).toContain("pub struct Unrecorded;");
    expect(app.split("pub struct AuditEntry {")).toHaveLength(2);
  });

  it("keeps the names it was always called by, each recording to the process's output", () => {
    const app = composeAxumApp([tasks], options);

    // src/main.rs is written once and calls these two as they are.
    expect(app).toContain(
      "pub fn memory_app() -> Router {\nmemory_app_with(ToOutput, Unidentified)\n}",
    );
    expect(app).toContain(
      "pub fn postgres_app(pool: PgPool) -> Router {\npostgres_app_with(pool, ToOutput, Unidentified)\n}",
    );
    expect(app).toContain(
      "pub fn memory_app_with<A: Audit, I: Identify>(audit: A, _identify: I) -> Router {",
    );
    expect(app).toContain(
      "pub fn postgres_app_with<A: Audit, I: Identify>(\npool: PgPool,\naudit: A,\n_identify: I,\n) -> Router {",
    );
  });

  it("hands the audit to each resource that changes records, a copy to all but the last", () => {
    const app = composeAxumApp([tasks, prices, orders], options);

    expect(app).toContain(
      "crate::resources::tasks::routes::task_routes(crate::resources::tasks::repository::MemoryTaskRepository::new(), audit.clone())",
    );
    // Nothing it does changes a record, so its routes take nowhere to put one.
    expect(app).toContain(
      "crate::resources::prices::routes::price_routes(crate::resources::prices::repository::MemoryPriceRepository::new())",
    );
    expect(app).toContain(
      "crate::resources::purchase_orders::routes::purchase_order_routes(crate::resources::purchase_orders::repository::MemoryPurchaseOrderRepository::new(), audit)",
    );
  });

  // GraphQL over the same resources. What it must not be given is anything of
  // its own: a second in-memory repository is a second set of records.
  it("mounts a graph last, over one set of repositories the routes are handed copies of", () => {
    const graph = { identifies: true, records: true, asked: [] };
    const app = composeAxumApp([guardedTasks, guardedOrders], { ...identifying, graph });
    const followed = composeAxumApp([{ ...tasks, followed: true }, orders], {
      ...options,
      graph: { ...graph, identifies: false },
    });
    const bare = composeAxumApp([prices], {
      ...options,
      graph: { identifies: false, records: false, asked: [] },
    });
    const times = (text: string, part: string): number => text.split(part).length - 1;

    expect(app).toContain("pub mod graphql;");
    expect(app).toContain('pub const GRAPHQL_PATH: Option<&str> = Some("/graphql");');
    // One app in memory, one on Postgres.
    [app, followed].forEach((text) => {
      expect(times(text, "MemoryTaskRepository::new()")).toBe(1);
      expect(times(text, "repositories.tasks.clone()")).toBe(2);
      expect(times(text, "repositories.purchase_orders.clone()")).toBe(2);
    });
    // The last of what is handed on is the graph's, so every resource has a copy.
    expect(
      times(app, "repositories.purchase_orders.clone(), audit.clone(), identify.clone())"),
    ).toBe(2);
    expect(
      times(app, "graph_routes(graphql::graph::create_graph(repositories, audit), identify)"),
    ).toBe(2);
    expect(times(followed, "graph_routes(graphql::graph::create_graph(repositories, audit))")).toBe(
      2,
    );
    expect(times(bare, "graph_routes(graphql::graph::create_graph(repositories))")).toBe(2);
  });

  it("says how its tests ask a graph for a resource, and only for one that has an example", () => {
    const asked = [
      { slug: "tasks", create: "mutation { a }", list: '{ b(c: "d") }' },
      { slug: "purchase-orders", create: "mutation { e }", list: "{ f }" },
    ];
    const app = composeAxumApp([tasks, orders], {
      ...options,
      graph: { identifies: false, records: true, asked },
    });

    expect(app).toContain('resource: "tasks",');
    expect(app).toContain('list: "{ b(c: \\"d\\") }",');
    // The orders here have no example to send.
    expect(app).not.toContain("mutation { e }");
    // And an app that answers none says both, for the tests to compile against.
    const without = composeAxumApp([tasks], options);

    expect(without).toContain("pub const GRAPHQL_PATH: Option<&str> = None;");
    expect(without).toContain("pub const GRAPHQL_EXAMPLES: &[GraphqlExample] = &[];");
    expect(without).not.toContain("pub mod graphql;");
  });

  it("takes an audit it has no use for, where no resource changes a record", () => {
    // What calls the app does not change with what the resources happen to do.
    expect(composeAxumApp([prices], options)).toContain(
      "pub fn memory_app_with<A: Audit, I: Identify>(_audit: A, _identify: I) -> Router {",
    );
  });

  describe("who is calling", () => {
    it("says what a caller is in every project, whether or not it asks who is calling", () => {
      // src/main.rs is written once. What it hands the app is the same thing
      // on the day "auth" is turned on as on the day before.
      const open = composeAxumApp([tasks], options);

      expect(open).toContain("pub enum Caller {");
      expect(open).toContain("pub trait Identify: Clone + Send + Sync + 'static {");
      expect(open).toContain("impl<I: Identify> Identify for Option<I> {");
      expect(open).toContain("pub const AUTHENTICATION: Option<&str> = None;");
      expect(open).toContain("pub const CALLER_PATH: Option<&str> = None;");
      expect(open).toContain("pub const GRANTS: &[(&str, &[(&str, Grant)])] = &[];");
      expect(open).toContain("pub const ROLES: &[&str] = &[];");
      // And answers nobody who they are, since nothing would have asked.
      expect(open).not.toContain("whoami");
      expect(open).not.toContain("use axum::extract::State;");
    });

    it("says how callers are identified, and what the rules are, where they are", () => {
      const app = composeAxumApp([guardedTasks, openPrices, guardedOrders], identifying);

      expect(app).toContain('pub const AUTHENTICATION: Option<&str> = Some("client-certificate");');
      expect(app).toContain('pub const CALLER_PATH: Option<&str> = Some("/whoami");');
      expect(app).toContain(
        [
          "pub const GRANTS: &[(&str, &[(&str, Grant)])] = &[",
          "(",
          '"tasks",',
          "&[",
          '("list", Grant::SignedIn),',
          '("read", Grant::SignedIn),',
          '("create", Grant::Roles(&["maintainer"])),',
          "],",
          "),",
          "(",
          '"prices",',
          "&[",
          '("list", Grant::Anyone),',
          "],",
          "),",
        ].join("\n"),
      );
      // Each role once, whatever number of rules name it.
      expect(app).toContain('pub const ROLES: &[&str] = &["auditor", "maintainer"];');
    });

    it("answers who is calling at a path of its own, and tells nothing in between to keep it", () => {
      const app = composeAxumApp([guardedTasks], identifying);

      expect(app).toContain(
        "async fn whoami<I: Identify>(State(identify): State<I>, headers: HeaderMap) -> Response {",
      );
      expect(app).toContain('[(header::CACHE_CONTROL, "no-store")]');
      expect(app).toContain('.route("/whoami", get(whoami::<I>).with_state(identify.clone()))');
    });

    // As its resources' routes say theirs: on standard error unless the
    // project says it has the crate and the subscriber an event needs.
    it("says why it could not find out who is calling the way the project asks, a line by default", () => {
      const lines = composeAxumApp([guardedTasks], identifying);
      const events = composeAxumApp([guardedTasks], { ...identifying, logs: "tracing" });

      expect(lines).toContain('eprintln!("whoami: {error}");');
      expect(lines).not.toContain("tracing");
      expect(composeAxumApp([guardedTasks], { ...identifying, logs: "stderr" })).toBe(lines);
      expect(events).toContain('tracing::error!("whoami: {error}");');
      expect(events.replace("tracing::error!(", "eprintln!(")).toBe(lines);
      // An app that answers nobody who they are has nothing to say either way.
      expect(composeAxumApp([tasks], { ...options, logs: "tracing" })).toBe(
        composeAxumApp([tasks], options),
      );
    });

    // `HeaderMap::get` answers with the first of two, which behind a proxy that
    // adds its header where it should replace the caller's is the caller's own.
    it("reads a header that says who is calling as nobody's when it was sent twice", () => {
      const app = composeAxumApp([guardedTasks], identifying);

      expect(app).toContain(
        [
          "fn sent_once(headers: &HeaderMap, name: &str) -> Option<String> {",
          "let mut sent = headers.get_all(name).iter();",
          "",
          "match (sent.next(), sent.next()) {",
          "(Some(value), None) => value.to_str().ok().map(str::to_string),",
          "_ => None,",
          "}",
          "}",
        ].join("\n"),
      );
      expect(app).toContain("let named = |name: &str| sent_once(&headers, name);");
      expect(app).not.toContain(".get(name)");
      // Not there to go unused, in an app that reads no header.
      expect(composeAxumApp([tasks], options)).not.toContain("sent_once");
    });

    // Who vouched for a caller is part of who they are, and of what is put on
    // record of them. It is left out of what is written where there is none,
    // so a caller identified some other way reads as it always has.
    it("has a place for who vouched for a caller, written only where somebody did", () => {
      const app = composeAxumApp([tasks], options);

      expect(app).toContain(["Identified {", "subject: String,", "roles: Vec<String>,"].join("\n"));
      expect(app).toContain(
        ['#[serde(skip_serializing_if = "Option::is_none")]', "issuer: Option<String>,"].join("\n"),
      );
    });

    it("hands each resource that asks how to find out, a copy to all but the last", () => {
      const app = composeAxumApp([guardedTasks, openPrices, guardedOrders], identifying);

      expect(app).toContain(
        "crate::resources::tasks::routes::task_routes(crate::resources::tasks::repository::MemoryTaskRepository::new(), audit.clone(), identify.clone())",
      );
      // Open to anyone throughout: its routes ask nobody.
      expect(app).toContain(
        "crate::resources::prices::routes::price_routes(crate::resources::prices::repository::MemoryPriceRepository::new())",
      );
      expect(app).toContain(
        "crate::resources::purchase_orders::routes::purchase_order_routes(crate::resources::purchase_orders::repository::MemoryPurchaseOrderRepository::new(), audit, identify)",
      );
    });

    it("hands its own route the way of finding out, where no resource asks", () => {
      // Nothing is left over to hand on, so nothing is copied.
      expect(composeAxumApp([openPrices], identifying)).toContain(
        '.route("/whoami", get(whoami::<I>).with_state(identify))',
      );
    });
  });

  it("names where the resources are, when that is not `crate::resources`", () => {
    expect(composeAxumApp([tasks], { ...options, resources: "crate::api::resources" })).toContain(
      "crate::api::resources::tasks::routes::task_routes(crate::api::resources::tasks::repository::MemoryTaskRepository::new(), audit)",
    );
  });
});

describe("the app's description of itself", () => {
  const describedTasks: AxumMounted = { ...tasks, openapi: "task_open_api" };
  const describedOrders: AxumMounted = { ...orders, openapi: "purchase_order_open_api" };
  const at = { path: "/openapi.json" };
  const scheme = { type: "http", scheme: "bearer", bearerFormat: "JWT" };

  it("is not served, and says so, where the project asks for none", () => {
    const app = composeAxumApp([describedTasks], options);

    expect(app).toContain("pub const OPENAPI_PATH: Option<&str> = None;");
    expect(app).not.toContain("open_api");
    expect(app).not.toContain("get(described)");
    expect(app).toContain("use serde_json::{Value, json};");
  });

  it("puts every resource's part in one document, each under the path it is mounted at", () => {
    const app = composeAxumApp([describedTasks, describedOrders], { ...options, openapi: at });

    expect(app).toContain('pub const OPENAPI_PATH: Option<&str> = Some("/openapi.json");');
    expect(app).toContain("pub fn open_api(title: &str, version: &str) -> Value {");
    expect(app).toContain("let parts: [Value; 2] = [");
    expect(app).toContain('crate::resources::tasks::openapi::task_open_api("/tasks"),');
    expect(app).toContain(
      'crate::resources::purchase_orders::openapi::purchase_order_open_api("/purchase-orders"),',
    );
    expect(app).toContain('"openapi": "3.1.0",');
    expect(app).toContain('"info": { "title": title, "version": version },');
    expect(app).toContain('"schemas": gathered("schemas"),');
    expect(app).toContain("use serde_json::{Map, Value, json};");
  });

  it("serves it before any resource is asked, under the crate's own name and version", () => {
    const app = composeAxumApp([describedTasks], { ...options, openapi: at });

    expect(app).toContain('Json(open_api(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION")))');
    // In memory and on Postgres alike.
    expect(app.split('.route("/openapi.json", get(described))')).toHaveLength(3);
    expect(app.indexOf('.route("/openapi.json", get(described))')).toBeLessThan(
      app.indexOf('.nest("/tasks"'),
    );
  });

  it("is not served when a resource has no part: a document that left one out would be wrong", () => {
    const app = composeAxumApp([describedTasks, orders], { ...options, openapi: at });

    expect(app).toContain("pub const OPENAPI_PATH: Option<&str> = None;");
    expect(app).not.toContain("open_api");
  });

  it("describes an API with no resources yet as one with no paths", () => {
    const app = composeAxumApp([], { ...options, openapi: at });

    expect(app).toContain("let parts: [Value; 0] = [");
    expect(app).toContain('let paths = gathered("paths");');
  });

  it("holds no text of its own, and so reads none, in a project with open routes", () => {
    const app = composeAxumApp([describedTasks], { ...options, openapi: at });

    expect(app).not.toContain("fn read(");
    expect(app).not.toContain("securitySchemes");
    expect(app).not.toContain("#[test]");
  });

  it("describes the route that answers who is calling, first, where callers are identified", () => {
    const app = composeAxumApp([{ ...describedTasks, access: guardedTasks.access ?? {} }], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });

    expect(app).toContain('const CALLER_DESCRIBED: &str = r#"{');
    expect(app).toContain('"operationId": "whoAmI"');
    expect(app).toContain('std::iter::once(("/whoami".to_string(), read(CALLER_DESCRIBED)))');
    expect(app).toContain('.chain(gathered("paths"))');
  });

  it("declares how a caller proves who they are only where an operation asks", () => {
    const asked = composeAxumApp([{ ...describedTasks, access: guardedTasks.access ?? {} }], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });
    const open = composeAxumApp([{ ...describedTasks, access: { list: { kind: "anyone" } } }], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });

    expect(asked).toContain('const SECURITY_SCHEME: &str = r#"{');
    expect(asked).toContain('"bearerFormat": "JWT"');
    expect(asked).toContain('"securitySchemes": { "caller": read(SECURITY_SCHEME) },');
    // A scheme no operation takes says the API asks for something it does not.
    expect(open).not.toContain("SECURITY_SCHEME");
    expect(open).not.toContain("securitySchemes");
    // Its own route is described all the same, and that text is still read.
    expect(open).toContain("fn read(text: &str) -> Value {");
  });

  it("tests every text it holds, so that reading one never has to fail", () => {
    const app = composeAxumApp([{ ...describedTasks, access: guardedTasks.access ?? {} }], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });

    expect(app).toContain("#[test]\nfn every_text_held_here_is_json() {");
    expect(app).toContain("assert!(serde_json::from_str::<Value>(CALLER_DESCRIBED).is_ok());");
    expect(app).toContain("assert!(serde_json::from_str::<Value>(SECURITY_SCHEME).is_ok());");
    expect(app.trimEnd().endsWith("}")).toBe(true);
  });

  it("tests one text with one line, and not a loop over one", () => {
    // Callers are identified and nothing asks who they are: the app's own
    // route is all the text there is. A loop over a list of one is what
    // clippy tells a project off for, with warnings denied.
    const app = composeAxumApp([{ ...describedTasks, access: { list: { kind: "anyone" } } }], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });

    expect(app).toContain("assert!(serde_json::from_str::<Value>(CALLER_DESCRIBED).is_ok());");
    expect(app).not.toContain("for text in");
  });

  it("declares no module of its own, which a resource called `tests` would share a name with", () => {
    const tests: AxumMounted = {
      ...describedTasks,
      module: "tests",
      slug: "tests",
      routes: "test_routes",
      openapi: "test_open_api",
      access: guardedTasks.access ?? {},
    };
    const app = composeAxumApp([tests], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });

    expect(app).toContain("crate::resources::tests::routes::");
    expect(app).toContain("fn every_text_held_here_is_json() {");
    expect(app).not.toMatch(/^mod /m);
  });

  it("lays the document out as one, inside a macro rustfmt leaves as it finds it", () => {
    const app = composeAxumApp([{ ...describedTasks, access: guardedTasks.access ?? {} }], {
      ...identifying,
      openapi: { ...at, securityScheme: scheme },
    });

    expect(app).toContain(
      [
        "json!({",
        '    "openapi": "3.1.0",',
        '    "info": { "title": title, "version": version },',
        '    "tags": tags,',
        '    "paths": paths,',
        '    "components": {',
        '        "schemas": gathered("schemas"),',
        '        "securitySchemes": { "caller": read(SECURITY_SCHEME) },',
        "    },",
        "})",
      ].join("\n"),
    );
  });
});

// The same app in a project that says reads are kept on record too
// (`"audit": "reads-and-writes"` under `"server"`).
describe("the app, in a project that keeps reads on record", () => {
  const kept = { ...options, audited: "reads-and-writes" } as const;

  it("hands the audit to a resource that only reads, as to one that changes records", () => {
    const app = composeAxumApp([tasks, prices], kept);

    expect(app).toContain(
      "crate::resources::tasks::routes::task_routes(crate::resources::tasks::repository::MemoryTaskRepository::new(), audit.clone())",
    );
    expect(app).toContain(
      "crate::resources::prices::routes::price_routes(crate::resources::prices::repository::MemoryPriceRepository::new(), audit)",
    );
    // Where the setting is left out, the one that only reads is handed none.
    expect(composeAxumApp([tasks, prices], options)).toContain(
      "crate::resources::prices::routes::price_routes(crate::resources::prices::repository::MemoryPriceRepository::new())",
    );
  });

  it("uses the audit it is handed, where every resource only reads", () => {
    expect(composeAxumApp([prices], kept)).toContain(
      "pub fn memory_app_with<A: Audit, I: Identify>(audit: A, _identify: I) -> Router {",
    );
    expect(composeAxumApp([prices], options)).toContain(
      "pub fn memory_app_with<A: Audit, I: Identify>(_audit: A, _identify: I) -> Router {",
    );
  });

  it("names the two reads among what an entry can say was asked for, and says why they are there", () => {
    const app = composeAxumApp([tasks], kept);

    expect(app).toMatch(/pub enum AuditOperation \{[^}]*\bList,[^}]*\bRead,[^}]*\bCreate,/);
    expect(app).toContain("/// Reads are kept because formation.config.json says so");
    expect(composeAxumApp([tasks], options)).not.toMatch(/\bList,/);
    expect(composeAxumApp([tasks], options)).not.toContain("Reads are kept");
  });

  it.each([[[tasks]], [[prices]], [[tasks, orders, prices]], [[]]])(
    "is the app it always was where the setting is left out, or says writes",
    (mounted) => {
      [options, identifying].forEach((project) => {
        expect(composeAxumApp(mounted, { ...project, audited: "writes" })).toBe(
          composeAxumApp(mounted, project),
        );
      });
    },
  );
});
