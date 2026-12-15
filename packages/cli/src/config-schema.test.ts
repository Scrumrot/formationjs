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
  apiClientIds,
  apiFrameworkIds,
  authIds,
  databaseIds,
  resolveServer,
  resolveStack,
  resolveUi,
  stateLibraryIds,
  uiLibraryIds,
} from "@formationjs/registry";
import { accessRules, readAccess } from "@formationjs/resource";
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

const typeOf = (value: unknown): string =>
  Array.isArray(value) ? "array" : value === null ? "null" : typeof value;

/**
 * Every keyword the checker below acts on, and the ones that say something to
 * a reader and nothing about a value. A schema that used one not listed here
 * would be checked as though it had not: the first test refuses that.
 */
const CHECKED = [
  "type",
  "enum",
  "minLength",
  "pattern",
  "minItems",
  "uniqueItems",
  "items",
  "required",
  "additionalProperties",
  "properties",
  "anyOf",
  "not",
] as const;
const SAID = ["$schema", "title", "description", "default", "examples"] as const;

/**
 * What is wrong with a value, by a schema: as much of JSON Schema as
 * `ConfigSchema` can say, and no more.
 *
 * Written here and not taken from a library because there is none among this
 * package's dependencies, and one is not added for a test. It is small
 * because the schema's own type is closed: there are twelve keywords to act
 * on, each a line.
 */
const faults = (schema: ConfigSchema, value: unknown, at = "$"): readonly string[] => [
  ...(schema.type === undefined || typeOf(value) === schema.type
    ? []
    : [`${at} is not ${schema.type}`]),
  ...(schema.enum === undefined || schema.enum.some((choice) => choice === value)
    ? []
    : [`${at} is none of ${schema.enum.join(", ")}`]),
  ...(typeof value === "string"
    ? [
        ...(schema.minLength !== undefined && [...value].length < schema.minLength
          ? [`${at} is shorter than ${schema.minLength}`]
          : []),
        ...(schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)
          ? [`${at} does not match ${schema.pattern}`]
          : []),
      ]
    : []),
  ...(Array.isArray(value)
    ? [
        ...(schema.minItems !== undefined && value.length < schema.minItems
          ? [`${at} has fewer than ${schema.minItems}`]
          : []),
        ...(schema.uniqueItems === true &&
        (value as readonly unknown[]).some((entry, index) => value.indexOf(entry) !== index)
          ? [`${at} has an entry twice`]
          : []),
        ...(value as readonly unknown[]).flatMap((entry, index) =>
          schema.items === undefined ? [] : faults(schema.items, entry, `${at}[${index}]`),
        ),
      ]
    : []),
  ...(isRecord(value)
    ? [
        ...(schema.required ?? [])
          .filter((key) => value[key] === undefined)
          .map((key) => `${at} has no ${key}`),
        ...Object.entries(value).flatMap(([key, held]) => {
          const known = schema.properties?.[key];

          return known === undefined
            ? schema.additionalProperties === false
              ? [`${at}.${key} is not a key`]
              : []
            : faults(known, held, `${at}.${key}`);
        }),
      ]
    : []),
  ...(schema.anyOf === undefined ||
  schema.anyOf.some((choice) => faults(choice, value, at).length === 0)
    ? []
    : [`${at} is none of what it may be`]),
  ...(schema.not === undefined || faults(schema.not, value, at).length > 0
    ? []
    : [`${at} is what it may not be`]),
];

/** Every schema in a schema, itself first. */
const within = (schema: ConfigSchema): readonly ConfigSchema[] => [
  schema,
  ...[
    ...Object.values(schema.properties ?? {}),
    ...(schema.items === undefined ? [] : [schema.items]),
    ...(schema.anyOf ?? []),
    ...(schema.not === undefined ? [] : [schema.not]),
  ].flatMap(within),
];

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
  it("uses no keyword the tests here do not act on", () => {
    const known: readonly string[] = [...CHECKED, ...SAID];

    expect(
      within(schema)
        .flatMap((held) => Object.keys(held))
        .filter((keyword) => !known.includes(keyword)),
    ).toEqual([]);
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
    expect(
      read.kind === "ok"
        ? collectBindings(read.value.fields).unbound.map((field) => field.path.join("."))
        : ["not read"],
    ).toEqual([]);
    // What it still says is said of a grant's list: that no role is to be
    // there twice and none spelled as one of the two words, which are rules
    // no generated form checks. formation checks both when it reads the file.
    expect([...new Set(read.diagnostics.map((diagnostic) => diagnostic.code))]).toEqual([
      "schema/dialect-approximated",
    ]);
    expect(
      read.diagnostics
        .filter((diagnostic) => !(diagnostic.path ?? []).includes("access"))
        .map((diagnostic) => diagnostic.message),
    ).toEqual([]);
  });
});

describe("the config's schema: the file it is kept in", () => {
  // The two a project can point an editor at. Both are written by
  // `scripts/config-schema.mjs`, which lists the same two.
  it.each([`packages/cli/${CONFIG_SCHEMA_FILE}`, `site/public/${CONFIG_SCHEMA_FILE}`])(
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
      apiFrameworkIds.filter((id) => takes(resolveServer({ api: id }))),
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
    },
    web: { state: "zustand", ui: "mui", list: "page", app: "src/web/pages.tsx" },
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
      },
    ],
  };
  const resource = whole.resources[0];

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
    ...RESOURCE_KEYS.filter((key) => key !== "operations" && key !== "access").map(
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
    ["a list in place of the file", []],
  ])("%s", (_name, config) => {
    expect(takenByFormation(config)).toBe(false);
    expect(takenBySchema(config)).toBe(false);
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
