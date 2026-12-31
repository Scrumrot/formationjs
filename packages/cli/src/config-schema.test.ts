import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { collectBindings } from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import {
  CONFIG_SCHEMA_AT,
  RESOURCE_KEYS,
  ROOT_KEYS,
  SERVER_KEYS,
  WEB_KEYS,
  parseConfig,
} from "@formationjs/project";
import {
  agentSurfaceIds,
  apiClientIds,
  apiFrameworkIds,
  authIds,
  dataLibraries,
  dataLibraryIds,
  databaseIds,
  graphIds,
  resolveData,
  resolveServer,
  resolveStack,
  resolveUi,
  stateLibraryIds,
  uiLibraryIds,
} from "@formationjs/registry";
import {
  accessRules,
  readAccess,
  readMoves,
  readRecords,
  recordRules,
} from "@formationjs/resource";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

import type { ConfigSchema } from "./config-schema.js";
import { CONFIG_SCHEMA_FILE, configSchema, configSchemaText } from "./config-schema.js";

// The schema of the config file is a second statement of rules the code
// already holds, and a second statement is only worth having if it cannot
// come to say something else. So nothing here asks what the schema is. Every
// test asks whether it agrees with what reads the file: the keys `parseConfig`
// knows, the choices the registry takes, the rules `readAccess` reads, and the
// configs this repository already has.

const root = (path: string): string => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What is wrong with a value, by a schema, as a validator nobody here wrote
 * says it: Ajv, by the 2020-12 rules the schema names.
 *
 * The schema is this project's second statement of what a config is, and a
 * checker written beside it would be a third by the same hand, with the same
 * misreadings. An editor that completes the file uses a validator of its own,
 * and this is nearer to that one than anything written here could be.
 *
 * `strict` makes a keyword Ajv does not know a failure to compile, so a rule
 * that no validator acts on cannot be written into the schema unnoticed.
 * `allErrors` is for the messages: a config with two faults says both.
 *
 * The one `new` here is the only way in that Ajv has.
 */
const ajv = new Ajv2020({ strict: true, allErrors: true });

const faults = (held: ConfigSchema, value: unknown): readonly string[] => {
  // Compiled once for each schema object: Ajv keeps what it compiled by the
  // object it was given.
  const check = ajv.compile(held);

  return check(value)
    ? []
    : (check.errors ?? []).map(
        (fault) =>
          `${fault.instancePath === "" ? "$" : fault.instancePath} ${fault.message ?? fault.keyword}`,
      );
};

const schema = configSchema();
const section = (name: string): ConfigSchema => schema.properties?.[name] ?? {};
const choicesOf = (held: ConfigSchema | undefined): readonly string[] => held?.enum ?? [];
const serverChoices = (key: string): readonly string[] =>
  choicesOf(section("server").properties?.[key]);
const webChoices = (key: string): readonly string[] => choicesOf(section("web").properties?.[key]);

const takenByFormation = (config: unknown): boolean =>
  parseConfig(JSON.stringify(config), "formation.config.json").kind === "ok";
const takenBySchema = (config: unknown): boolean => faults(schema, config).length === 0;

describe("the config's schema: what it is written in", () => {
  it("is a schema by the rules it names, with no keyword a validator passes over", () => {
    // The first asks the 2020-12 meta-schema. The second compiles it, which in
    // strict mode throws on a keyword Ajv does not act on.
    expect(ajv.validateSchema(schema)).toBe(true);
    expect(() => ajv.compile(schema)).not.toThrow();
  });

  it("says what every key is for", () => {
    // What an editor shows beside a key as it is typed. A key with nothing to
    // show is a key somebody has to leave the file to look up.
    const sections = [schema, section("server"), section("web"), section("resources").items ?? {}];

    expect(
      sections
        .flatMap((held) => Object.entries(held.properties ?? {}))
        .filter(([, held]) => (held.description ?? "") === "")
        .map(([key]) => key),
    ).toEqual([]);
  });
});

describe("the config's schema: read by formation itself", () => {
  // The schema is a JSON Schema like any a project hands formation, so
  // formation's own reader is a second opinion on whether it is one. It is
  // also the first step of generating the form that fills a config in.
  it("is a schema formation can read, all of it, with a control for every key", () => {
    const read = fromJsonSchema(schema, { name: "Config" });

    expect(read.kind).toBe("ok");
    // Who an operation is open to was the one key with no control: a grant is
    // a word or a list of roles, and the reader had no field for that.
    // One key has none now. Who may make a move is an object whose keys are a
    // schema's own words, which this file cannot list, and the reader has no
    // field for an object of any keys: it says so, and a form made from this
    // schema leaves the key to be written by hand. Named here, so that a
    // second key with no control is not passed over with it.
    const MAP = ["resources", "*", "moves"].join(".");

    expect(
      read.kind === "ok"
        ? collectBindings(read.value.fields).unbound.map((field) => field.path.join("."))
        : ["not read"],
    ).toEqual([MAP]);
    expect(
      read.diagnostics
        .filter((diagnostic) => (diagnostic.path ?? []).join(".") === MAP)
        .map((diagnostic) => [diagnostic.code, diagnostic.message]),
    ).toEqual([
      [
        "schema/unsupported-node",
        "Not generated: the object declares no fixed properties (a record/map has no fields to bind).",
      ],
    ]);
    // What it still says is said of a grant's list: that no role is to be
    // there twice and none spelled as one of the two words, which are rules
    // no generated form checks. formation checks both when it reads the file.
    // And of a layout's lists of field names, for the first of those reasons:
    // a field is named once, which `parseLayout` holds.
    // And of `data`, for as long as no data library is built: the key then
    // takes no value at all, which a schema says with `not`, and no generated
    // form checks that either. Asked of the registry, so that this stops
    // passing over the key the day one is built.
    const unbuilt = dataLibraryIds.every((id) => dataLibraries[id].status !== "available");

    expect([
      ...new Set(
        read.diagnostics
          .filter((diagnostic) => (diagnostic.path ?? []).join(".") !== MAP)
          .map((diagnostic) => diagnostic.code),
      ),
    ]).toEqual(["schema/dialect-approximated"]);
    expect(
      read.diagnostics
        .filter(
          (diagnostic) =>
            (diagnostic.path ?? []).join(".") !== MAP &&
            !(diagnostic.path ?? []).includes("access") &&
            !(diagnostic.path ?? []).includes("layout") &&
            !(unbuilt && (diagnostic.path ?? []).join(".") === "web.data"),
        )
        .map((diagnostic) => diagnostic.message),
    ).toEqual([]);
  });
});

describe("the config's schema: the file it is kept in", () => {
  // The one a project points an editor at, written by
  // `scripts/config-schema.mjs`, which lists the same. The docs site serves
  // the released package's copy and keeps none of its own in the repository.
  it.each([`packages/cli/${CONFIG_SCHEMA_FILE}`])(
    "%s is the schema as it is now (if not: build, then node scripts/config-schema.mjs)",
    async (place) => {
      // Line ends as git may have checked them out on Windows are not a difference.
      expect((await readFile(root(place), "utf8")).replaceAll("\r\n", "\n")).toBe(
        configSchemaText(),
      );
    },
  );
});

describe("the config's schema: where a created project says it is", () => {
  // A template writes this path into a project's config. It is a promise
  // about this package's tarball, which nothing else would hold it to.
  it("is a file this package ships, under the name it is published by", async () => {
    const manifest = JSON.parse(await readFile(root("packages/cli/package.json"), "utf8")) as {
      name: string;
      files: readonly string[];
    };

    expect(CONFIG_SCHEMA_AT).toBe(`./node_modules/${manifest.name}/${CONFIG_SCHEMA_FILE}`);
    expect(manifest.files).toContain(CONFIG_SCHEMA_FILE);
  });
});

describe("the config's schema: its keys are the ones the file is read by", () => {
  // That each is there is already a compile error where it is not (the
  // sections are records over these lists). This is the order, which is the
  // order `formation add` writes a config back in, so the schema reads as a
  // config does.
  it.each([
    ["the file", schema, ROOT_KEYS],
    ["server", section("server"), SERVER_KEYS],
    ["web", section("web"), WEB_KEYS],
    ["a resource", section("resources").items ?? {}, RESOURCE_KEYS],
  ] as const)("%s", (_name, held, keys) => {
    expect(Object.keys(held.properties ?? {})).toEqual([...keys]);
    expect(held.additionalProperties).toBe(false);
  });
});

describe("the config's schema: its choices are the ones formation takes", () => {
  // Each asks the registry about every name it has, the ones planned and not
  // yet built among them, and holds the schema to the same answer both ways:
  // it offers no name a project would be refused for, and leaves out none it
  // would be generated with.
  const takes = (resolution: Readonly<{ kind: string }>): boolean => resolution.kind === "valid";

  it("api", () => {
    expect(serverChoices("api")).toEqual(
      // Beside the one database there is: a service in Java is written with one.
      apiFrameworkIds.filter((id) => takes(resolveServer({ api: id, database: "postgres" }))),
    );
  });

  it("db", () => {
    expect(serverChoices("db")).toEqual(
      databaseIds.filter((id) => takes(resolveServer({ database: id }))),
    );
  });

  it("client", () => {
    expect(serverChoices("client")).toEqual(
      apiClientIds.filter((id) => takes(resolveServer({ api: "hono", client: id }))),
    );
  });

  it("auth", () => {
    expect(serverChoices("auth")).toEqual(
      authIds.filter((id) => takes(resolveServer({ api: "hono", auth: id }))),
    );
  });

  it("graphql", () => {
    // No graph, and the one that is built. What a gateway needs is planned,
    // and is not offered until the registry says it is there: a word made
    // available there is offered here the same day, and this still holds.
    expect(serverChoices("graphql")).toEqual(
      graphIds.filter((id) => takes(resolveServer({ api: "hono", graphql: id }))),
    );
    expect(serverChoices("graphql")).toEqual(["none", "graph"]);
  });

  it("mcp", () => {
    // None, and the tools: whatever the registry makes available is offered
    // here the same day, as with a graph.
    expect(serverChoices("mcp")).toEqual(
      agentSurfaceIds.filter((id) => takes(resolveServer({ api: "hono", mcp: id }))),
    );
    expect(serverChoices("mcp")).toEqual(["none", "tools"]);
  });

  it("ui, alone and with each major it is generated for", () => {
    // Majors up to twenty: further than any library here has got, and a
    // number the registry does not list is refused whatever it is.
    const asked = uiLibraryIds.flatMap((id) => [
      id,
      ...Array.from({ length: 20 }, (_unused, index) => `${id}@${index + 1}`),
    ]);

    expect(webChoices("ui")).toEqual(asked.filter((value) => takes(resolveUi(value, "react"))));
  });

  it("state", () => {
    expect(webChoices("state")).toEqual(
      stateLibraryIds.filter((id) =>
        takes(
          resolveStack({
            framework: "react",
            stateLibrary: id,
            uiLibrary: "mui",
            schemaLibrary: "zod",
            syntax: "ts",
            testRunners: [],
          }),
        ),
      ),
    );
  });
});

describe("the config's schema: a rule is what readAccess reads", () => {
  const access = section("resources").items?.properties?.["access"] ?? {};
  const readByFormation = (rules: unknown): boolean => readAccess(rules).kind === "read";
  const readBySchema = (rules: unknown): boolean => faults(access, rules).length === 0;

  it.each([
    ["anyone", "anyone"],
    ["whoever is signed in", "signed-in"],
    ["a role", ["maintainer"]],
    ["two roles", ["maintainer", "admin"]],
    ["a role written as a word", "maintainer"],
    ["no roles", []],
    ["a role twice", ["admin", "admin"]],
    ["a word written as a role", ["anyone"]],
    ["the other word written as a role", ["maintainer", "signed-in"]],
    ["a role with no name", [""]],
    ["a role that is a space", [" "]],
    ["a number", 3],
    ["a list of numbers", [3]],
    ["nothing", null],
    ["an object", { role: "admin" }],
  ])("a grant that is %s", (_name, grant) => {
    expect(readBySchema({ read: grant })).toBe(readByFormation({ read: grant }));
  });

  it("every name a rule can be written for, and no other", () => {
    expect(Object.keys(access.properties ?? {})).toEqual([...accessRules]);
    expect(
      accessRules.filter(
        (rule) => readBySchema({ [rule]: "anyone" }) !== readByFormation({ [rule]: "anyone" }),
      ),
    ).toEqual([]);
    expect(readBySchema({ remove: "anyone" })).toBe(readByFormation({ remove: "anyone" }));
    expect(readBySchema({ remove: "anyone" })).toBe(false);
  });

  it("anything but an object", () => {
    expect(["signed-in", ["admin"], 3, null].filter(readBySchema)).toEqual([]);
  });
});

describe("the config's schema: a grant on a move is what readMoves reads", () => {
  const moves = section("resources").items?.properties?.["moves"] ?? {};
  const readByFormation = (rules: unknown): boolean => readMoves(rules).kind === "read";
  const readBySchema = (rules: unknown): boolean => faults(moves, rules).length === 0;

  it.each([
    ["anyone", "anyone"],
    ["whoever is signed in", "signed-in"],
    ["a role", ["approver"]],
    ["two roles", ["approver", "admin"]],
    ["a role written as a word", "approver"],
    ["no roles", []],
    ["a role twice", ["admin", "admin"]],
    ["a word written as a role", ["anyone"]],
    ["the other word written as a role", ["approver", "signed-in"]],
    ["a role with no name", [""]],
    ["a role that is a space", [" "]],
    ["a number", 3],
    ["a list of numbers", [3]],
    ["nothing", null],
    ["an object", { role: "admin" }],
  ])("a grant that is %s", (_name, grant) => {
    expect(readBySchema({ approved: grant })).toBe(readByFormation({ approved: grant }));
  });

  it("whatever word it is for: the words are a field's, and the schema is where they are known", () => {
    const words = ["approved", "in review", "", "read", "constructor", "toString"];

    expect(words.filter((word) => !readBySchema({ [word]: ["approver"] }))).toEqual([]);
    expect(words.filter((word) => !readByFormation({ [word]: ["approver"] }))).toEqual([]);
    // A word that is the name of what every object comes from, as a file has it.
    const named: unknown = JSON.parse('{"__proto__":["approver"]}');
    const misnamed: unknown = JSON.parse('{"__proto__":"approver"}');

    expect([readBySchema(named), readByFormation(named)]).toEqual([true, true]);
    expect([readBySchema(misnamed), readByFormation(misnamed)]).toEqual([false, false]);
  });

  it("none at all, and anything but an object", () => {
    expect([readBySchema({}), readByFormation({})]).toEqual([true, true]);
    expect(["signed-in", ["admin"], 3, null].filter(readBySchema)).toEqual([]);
    expect(["signed-in", ["admin"], 3, null].filter(readByFormation)).toEqual([]);
  });
});

describe("the config's schema: a record rule is what readRecords reads", () => {
  const records = section("resources").items?.properties?.["records"] ?? {};
  const readByFormation = (rules: unknown): boolean => readRecords(rules).kind === "read";
  const readBySchema = (rules: unknown): boolean => faults(records, rules).length === 0;

  it.each([
    ["every record", "all"],
    ["a field", "members"],
    ["a field whose name has a space in it", "team members"],
    ["no name", ""],
    ["a name that is a space", " "],
    ["a list of fields", ["members"]],
    ["a number", 3],
    ["true", true],
    ["nothing", null],
    ["an object", { field: "members" }],
  ])("a rule that is %s", (_name, rule) => {
    expect(readBySchema({ read: rule })).toBe(readByFormation({ read: rule }));
  });

  it("every name a record rule can be written for, and no other", () => {
    expect(Object.keys(records.properties ?? {})).toEqual([...recordRules]);
    expect(
      recordRules.filter(
        (rule) => readBySchema({ [rule]: "all" }) !== readByFormation({ [rule]: "all" }),
      ),
    ).toEqual([]);
    // The two `access` has a rule for and this has not.
    expect(["list", "create", "remove"].filter((rule) => readBySchema({ [rule]: "all" }))).toEqual(
      [],
    );
    expect(
      ["list", "create", "remove"].filter((rule) => readByFormation({ [rule]: "all" })),
    ).toEqual([]);
  });

  it("anything but an object", () => {
    expect(["all", ["members"], 3, null].filter(readBySchema)).toEqual([]);
    expect(["all", ["members"], 3, null].filter(readByFormation)).toEqual([]);
  });
});

describe("the config's schema: what the pages keep answers in", () => {
  // The one choice whose every library may still be planned. The schema is
  // held to the registry both ways all the same: it takes a name exactly
  // where a project would be generated with it, and so takes none while none
  // is built.
  const built = dataLibraryIds.filter((id) => resolveData(id).kind === "valid");
  const withData = (data: unknown) => ({ web: { ui: "mui", data } });

  it("offers the libraries that are built, and no other", () => {
    expect(webChoices("data")).toEqual(built);
  });

  it("takes each name the registry has exactly where formation would generate with it", () => {
    expect(dataLibraryIds.filter((id) => takenBySchema(withData(id)))).toEqual(built);
    // A name nobody has heard of is refused whatever is built.
    expect(takenBySchema(withData("swr"))).toBe(false);
    // And the key left out is the same config it always was.
    expect(faults(schema, { web: { ui: "mui" } })).toEqual([]);
  });

  it("names the ones on the roadmap where an editor shows it, so that nobody has to guess them", () => {
    const description = section("web").properties?.["data"]?.description ?? "";

    expect(
      dataLibraryIds.filter(
        (id) => dataLibraries[id].status === "planned" && !description.includes(id),
      ),
    ).toEqual([]);
  });
});

describe("the config's schema: what parseConfig refuses, it refuses", () => {
  const whole = {
    $schema: "./node_modules/@formationjs/cli/formation.config.schema.json",
    server: {
      api: "hono",
      db: "postgres",
      client: "fetch",
      auth: "oidc",
      out: "src/resources",
      app: "src/app.ts",
      migrations: "migrations",
      openapi: "/openapi.json",
      audit: "writes",
      graphql: "none",
      mcp: "none",
    },
    web: {
      state: "zustand",
      ui: "mui",
      list: "page",
      app: "src/web/pages.tsx",
      theme: {
        mode: "system",
        primary: "#0b5fff",
        secondary: "#7a2e8e",
        radius: 8,
        density: "compact",
        font: '"Segoe UI", system-ui, sans-serif',
      },
    },
    resources: [
      {
        schema: "schemas/task.json",
        library: "json-schema",
        select: "Task",
        name: "Task",
        key: "id",
        plural: "Tasks",
        operations: ["list", "read"],
        access: { read: "signed-in" },
        records: { read: "all" },
        layout: {
          form: [
            { title: "Task", columns: 2, fields: ["title", "notes"], wide: ["notes"] },
            { fields: ["done"] },
          ],
          given: ["projectId"],
          list: ["title", "done"],
          details: ["title", "notes"],
          detailsBlank: "hide",
        },
      },
    ],
  };
  const resource = whole.resources[0];
  /** The whole config with its theme, or its one resource's layout, changed. */
  const themed = (theme: unknown) => ({ ...whole, web: { ...whole.web, theme } });
  const laidOut = (layout: unknown) => ({ ...whole, resources: [{ ...resource, layout }] });
  /** The whole config with its one resource's list followed, or not, and what is said of a wake. */
  const woken = (more: unknown) => ({
    ...whole,
    resources: [{ ...resource, ...(more as object) }],
  });

  it("takes a config with every key", () => {
    expect(takenByFormation(whole)).toBe(true);
    expect(faults(schema, whole)).toEqual([]);
  });

  // Each is the whole config with one thing wrong, and each is refused by
  // both. One at a time, because two faults in one config would pass if
  // either was caught.
  const strings = [
    ...["$schema"].map((key) => [key, (value: unknown) => ({ ...whole, [key]: value })] as const),
    ...SERVER_KEYS.map(
      (key) =>
        [
          `server.${key}`,
          (value: unknown) => ({ ...whole, server: { ...whole.server, [key]: value } }),
        ] as const,
    ),
    ...WEB_KEYS.map(
      (key) =>
        [
          `web.${key}`,
          (value: unknown) => ({ ...whole, web: { ...whole.web, [key]: value } }),
        ] as const,
    ),
    ...RESOURCE_KEYS.filter(
      (key) => key !== "operations" && key !== "access" && key !== "records" && key !== "moves",
    ).map(
      (key) =>
        [
          `resources.0.${key}`,
          (value: unknown) => ({ ...whole, resources: [{ ...resource, [key]: value }] }),
        ] as const,
    ),
  ];

  it.each(strings)("%s as an empty string", (_key, withValue) => {
    expect(takenByFormation(withValue(""))).toBe(false);
    expect(takenBySchema(withValue(""))).toBe(false);
  });

  it.each(strings)("%s as a number", (_key, withValue) => {
    expect(takenByFormation(withValue(3))).toBe(false);
    expect(takenBySchema(withValue(3))).toBe(false);
  });

  it.each([
    ["a key the file does not have", { ...whole, servers: {} }],
    ["a key server does not have", { ...whole, server: { ...whole.server, database: "postgres" } }],
    ["a key web does not have", { ...whole, web: { ...whole.web, framework: "react" } }],
    ["a key a resource does not have", { ...whole, resources: [{ ...resource, table: "tasks" }] }],
    ["server as a list", { ...whole, server: [] }],
    ["web as text", { ...whole, web: "mui" }],
    ["web with no ui", { ...whole, web: { state: "zustand" } }],
    ["resources as an object", { ...whole, resources: {} }],
    ["a resource as text", { ...whole, resources: ["schemas/task.json"] }],
    ["a resource with no schema", { ...whole, resources: [{ name: "Task" }] }],
    ["operations as text", { ...whole, resources: [{ ...resource, operations: "list" }] }],
    ["operations of numbers", { ...whole, resources: [{ ...resource, operations: [1] }] }],
    ["access as a list", { ...whole, resources: [{ ...resource, access: ["admin"] }] }],
    ["moves as a list", { ...whole, resources: [{ ...resource, moves: ["approver"] }] }],
    ["moves as text", { ...whole, resources: [{ ...resource, moves: "signed-in" }] }],
    ["records as a list", { ...whole, resources: [{ ...resource, records: ["members"] }] }],
    ["records as text", { ...whole, resources: [{ ...resource, records: "all" }] }],
    ["a list in place of the file", []],
    // Whether a write wakes a followed list: two words, and nothing near them.
    ["a wake that is neither word", woken({ follow: true, wake: "always" })],
    ["a wake as a yes", woken({ follow: true, wake: true })],
    ["a wake in the wrong case", woken({ follow: true, wake: "Never" })],
    ["a follow that is a word", woken({ follow: "shows-writes" })],
    // What an app looks like: two closed sets, each value held to its rule
    // by the reader, and so by the schema.
    ["a theme as a list", themed([])],
    ["a token the theme does not have", themed({ shadow: "soft" })],
    ["a mode that is not one", themed({ mode: "auto" })],
    ["a colour by name", themed({ primary: "teal" })],
    ["a colour with an alpha", themed({ secondary: "#0b5fff80" })],
    ["a corner that is not a whole number", themed({ radius: 2.5 })],
    ["a corner as text", themed({ radius: "8" })],
    ["a corner past the largest", themed({ radius: 33 })],
    ["a corner below nothing", themed({ radius: -1 })],
    ["a density that is not one", themed({ density: "dense" })],
    ["a font that ends its declaration", themed({ font: "Inter; color: red" })],
    ["a font that names nothing", themed({ font: ", ," })],
    ["a layout as a list", laidOut([])],
    ["a key a layout does not have", laidOut({ grid: [] })],
    ["a form as one section", laidOut({ form: { fields: ["title"] } })],
    ["a section as text", laidOut({ form: ["title"] })],
    ["a key a section does not have", laidOut({ form: [{ fields: ["title"], span: 2 }] })],
    ["a section with no fields", laidOut({ form: [{ title: "Empty" }] })],
    ["a section of no fields", laidOut({ form: [{ fields: [] }] })],
    ["four columns", laidOut({ form: [{ columns: 4, fields: ["title"] }] })],
    ["no columns", laidOut({ form: [{ columns: 0, fields: ["title"] }] })],
    ["columns as text", laidOut({ form: [{ columns: "2", fields: ["title"] }] })],
    ["a title that says nothing", laidOut({ form: [{ title: "", fields: ["title"] }] })],
    ["a field named twice in a section", laidOut({ form: [{ fields: ["title", "title"] }] })],
    ["a field that is not a name", laidOut({ form: [{ fields: [{ field: "title" }] }] })],
    ["a field with no name", laidOut({ form: [{ fields: [""] }] })],
    ["wide as text", laidOut({ form: [{ fields: ["title"], wide: "title" }] })],
    ["no columns named for the table", laidOut({ list: [] })],
    ["a column named twice", laidOut({ list: ["title", "title"] })],
    ["columns as text for the table", laidOut({ list: "title" })],
    ["nothing given", laidOut({ given: [] })],
    ["a field given twice", laidOut({ given: ["projectId", "projectId"] })],
    ["a given field that is not a name", laidOut({ given: [{ field: "projectId" }] })],
    ["given as text", laidOut({ given: "projectId" })],
    ["details of nothing", laidOut({ details: [] })],
    ["a third thing to do with a blank", laidOut({ detailsBlank: "dash" })],
    ["a detail named twice", laidOut({ details: ["title", "title"] })],
    ["details as text", laidOut({ details: "title" })],
  ])("%s", (_name, config) => {
    expect(takenByFormation(config)).toBe(false);
    expect(takenBySchema(config)).toBe(false);
  });

  // The other way round, for the edges of each rule: what the reader takes,
  // the schema takes, so that an editor does not underline a file that works.
  it.each([
    ["a theme of no tokens", themed({})],
    ["a colour of three digits, in either case", themed({ primary: "#ABC", secondary: "#abc" })],
    ["no corner, and the largest", themed({ radius: 0 })],
    ["the largest corner", themed({ radius: 32 })],
    ["a font in another script", themed({ font: "Ελληνικά, sans-serif" })],
    ["a layout that says nothing", laidOut({})],
    ["a form of no sections", laidOut({ form: [] })],
    ["what a form is given, and no form", laidOut({ given: ["projectId"] })],
    ["what a record shows, and nothing else", laidOut({ details: ["title"] })],
    ["what becomes of a blank, and nothing else", laidOut({ detailsBlank: "hide" })],
    [
      "a section with none of its fields wide",
      laidOut({ form: [{ fields: ["title"], wide: [] }] }),
    ],
    ["three columns", laidOut({ form: [{ columns: 3, fields: ["title"] }] })],
    ["a followed list that is never woken", woken({ follow: true, wake: "never" })],
    ["a followed list woken at a price", woken({ follow: true, wake: "shows-writes" })],
  ])("and takes %s", (_name, config) => {
    expect(takenByFormation(config)).toBe(true);
    expect(faults(schema, config)).toEqual([]);
  });

  // What a schema of this kind cannot say, and the reader does: a rule
  // between two lists, or between two keys. An editor passes these and
  // `formation sync` does not.
  it.each([
    ["a field in two sections", laidOut({ form: [{ fields: ["title"] }, { fields: ["title"] }] })],
    [
      "a wide field its section does not hold",
      laidOut({ form: [{ fields: ["title"], wide: ["notes"] }] }),
    ],
    // A wake is said of a list that is followed.
    ["a wake where nothing is said of following", woken({ wake: "never" })],
    ["a wake of a list that is not followed", woken({ follow: false, wake: "shows-writes" })],
  ])("leaves %s to the reader", (_name, config) => {
    expect(takenByFormation(config)).toBe(false);
    expect(takenBySchema(config)).toBe(true);
  });
});

describe("the config's schema: what formation takes, it takes", () => {
  it("every config among the examples", async () => {
    const folders = (await readdir(root("examples"), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const configs = (
      await Promise.all(
        folders.map(async (folder) => {
          const text = await readFile(
            root(`examples/${folder}/formation.config.json`),
            "utf8",
          ).catch(() => undefined);

          return text === undefined ? [] : [{ folder, config: JSON.parse(text) as unknown }];
        }),
      )
    ).flat();

    // More than a handful, so that a folder renamed out from under this does
    // not leave it passing over nothing.
    expect(configs.length).toBeGreaterThan(10);
    expect(configs.filter(({ config }) => !takenByFormation(config))).toEqual([]);
    expect(
      configs.flatMap(({ folder, config }) =>
        faults(schema, config).map((fault) => `${folder}: ${fault}`),
      ),
    ).toEqual([]);
  });

  it("the config the reference shows", async () => {
    const page = await readFile(root("site/src/content/docs/reference/configuration.md"), "utf8");
    const shown = [...page.matchAll(/```json\r?\n([\s\S]*?)```/g)]
      .map((match) => JSON.parse(match[1] ?? "null") as unknown)
      .filter((value) => isRecord(value) && value["resources"] !== undefined);

    expect(shown.length).toBeGreaterThan(0);
    expect(shown.flatMap((config) => faults(schema, config))).toEqual([]);
  });

  it("an empty object, which is a project with nothing in it yet", () => {
    expect(takenByFormation({})).toBe(true);
    expect(faults(schema, {})).toEqual([]);
  });
});
