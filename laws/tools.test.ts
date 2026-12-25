import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { ProjectConfig } from "@formationjs/project";
import type { Operation, Resource } from "@formationjs/resource";
import { resourceFromForm, supports, targetFromForm } from "@formationjs/resource";
import {
  TOOL_OPERATIONS,
  listParameters,
  toolName,
  toolProblems,
  toolsOf,
} from "@formationjs/server-kit";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { generateProject } from "../packages/cli/src/project.js";
import type { Gen } from "./kit.js";
import { casesOf, derive, holds, oneOf, sometimes } from "./kit.js";
import type { JsonSchema } from "./schemas.js";
import { anySchema } from "./schemas.js";

/**
 * Tools: a project's resources said to an agent, as the tools of its own MCP
 * endpoint (`"mcp": "tools"` under `server`).
 *
 * A tool is a promise to an agent: that there is something of this name to
 * call, and that it takes what its schema says. An agent has nothing else to
 * go by. So three things have to hold of every project, whatever its fields
 * are called and whichever operations its resources have:
 *
 * - The tools listed are the operations there are, among list, read and
 *   create, and no other. One more would be a tool that answers nothing, and
 *   one fewer a thing an agent is never told it can do. Nothing that
 *   replaces or deletes is ever among them.
 * - No two tools have one name, and every name is one a client takes. A name
 *   that stood for two would call one resource's handler under the name of
 *   another's.
 * - What each tool says it takes is JSON Schema: a validator that is not
 *   formation's own and not Zod reads it as a schema, and compiles it.
 *
 * The first part of the file asks the names alone, of many projects. The
 * second generates projects whole, loads the module that answers an agent,
 * and reads the list it would serve: what is checked there is what was
 * written, run, and not what the emitter meant to write.
 */

// ---- A validator that is nobody's here ----------------------------------------

type Validator = Readonly<{
  validateSchema: (schema: unknown) => unknown;
  compile: (schema: unknown) => (value: unknown) => boolean;
}>;

// Ajv, which the CLI's own tests hold the config's schema to. It is listed
// there and nowhere at the root, so it is asked for from there: a law adds no
// package to the repository.
const { Ajv2020 } = createRequire(new URL("../packages/cli/package.json", import.meta.url))(
  "ajv/dist/2020.js",
) as Readonly<{ Ajv2020: new (options: Readonly<Record<string, unknown>>) => Validator }>;

/**
 * Strict about what a schema is made of: a keyword it does not know is
 * refused and not passed over. What a `format` names is not asked: a format
 * is a word, any word is JSON Schema, and which words a client checks is the
 * client's.
 */
const validator = (): Validator =>
  new Ajv2020({ strictSchema: true, strictTypes: false, validateFormats: false, allErrors: true });

// ---- Projects ---------------------------------------------------------------

/**
 * What a resource may be called, with what makes a tool's name: an ending
 * that is an operation's own word, a plural of several words, one word of a
 * resource that is another's whole name.
 */
const TITLES = [
  "Thread",
  "Message",
  "ThreadList",
  "ThreadRead",
  "PurchaseOrder",
  "Purchase",
  "Order",
  "List",
  "Create",
  "Tool",
  "A",
] as const;

const PLURALS = [
  undefined,
  undefined,
  undefined,
  "threads-list",
  "thread-reads",
  "list",
  "read",
  "create",
  "purchase-order-lines",
  "x",
] as const;

/** Every set of operations a resource may be left with, the ones with no tool among them. */
const OPERATIONS: readonly [
  readonly Operation[] | undefined,
  ...(readonly Operation[] | undefined)[],
] = [
  undefined,
  undefined,
  ["list"],
  ["read"],
  ["create"],
  ["list", "read"],
  ["list", "create"],
  ["read", "create", "update", "delete"],
  ["update", "delete"],
  ["delete"],
];

type Stated = Readonly<{
  schema: JsonSchema;
  key?: string;
  plural?: string;
  operations?: readonly Operation[];
}>;

type Project = Readonly<{ stated: readonly Stated[] }>;

/** A schema under another title, with these properties over its own, each required. */
const withFields = (schema: JsonSchema, title: string, fields: JsonSchema): JsonSchema => {
  const properties = Object.fromEntries(
    Object.entries((schema["properties"] ?? {}) as JsonSchema).filter(([name]) => name !== "id"),
  );
  const required = ((schema["required"] ?? []) as readonly string[]).filter(
    (name) => name !== "id" && !(name in fields),
  );

  return {
    ...schema,
    title,
    properties: { ...properties, ...fields },
    required: [...required, ...Object.keys(fields)],
  };
};

/**
 * Fields a create takes, and a list is narrowed by where a list can be, with
 * names that are trouble as a property of a schema: ones every object
 * inherits, one with a dot, which is how a list's own parameters are spelt,
 * and two that are parameters of every list.
 */
const AWKWARD: readonly (readonly [string, JsonSchema])[] = [
  ["__proto__", { type: "string" }],
  ["constructor", { type: "string" }],
  ["toString", { type: "integer" }],
  ["limit", { type: "integer", minimum: 0 }],
  ["sort", { type: "string" }],
  ["a.b", { type: "string" }],
  ["state", { type: "string", enum: ["in-progress", "done"] }],
  ["day", { type: "string", format: "date" }],
  ["when", { type: "string", format: "date-time" }],
  ["wide", { type: "number", exclusiveMinimum: 0 }],
];

const awkward: Gen<JsonSchema> = (seed, size) =>
  Object.fromEntries(AWKWARD.filter((_, at) => sometimes(25)(derive(seed, at), size)));

const anyStated: Gen<Stated> = (seed, size) => {
  const title = oneOf(TITLES)(derive(seed, 1), size);
  const plural = oneOf(PLURALS)(derive(seed, 2), size);
  const operations = oneOf(OPERATIONS)(derive(seed, 3), size);
  // Known by a code its client chooses, about one time in four.
  const coded = sometimes(25)(derive(seed, 4), size);

  return {
    schema: withFields(anySchema(derive(seed, 5), size), title, {
      ...awkward(derive(seed, 6), size),
      ...(coded ? { code: { type: "string", maxLength: 40 } } : {}),
    }),
    ...(coded ? { key: "code" } : {}),
    ...(plural === undefined ? {} : { plural }),
    ...(operations === undefined ? {} : { operations }),
  };
};

/** From one resource to four, each named and narrowed apart from the others. */
const anyProject: Gen<Project> = (seed, size) => ({
  stated: Array.from({ length: 1 + (Math.abs(derive(seed, 0)) % 4) }, (_, at) =>
    anyStated(derive(seed, 10 + at), size),
  ),
});

/**
 * A project's resources, as a run derives them: each told what the others
 * are. Those of its schemas that no resource can be made from are not here,
 * as they are in no project, and of two that would be served under one path
 * the second is not either: a run refuses such a project before it names a
 * tool, so it is no project a tool is ever written for.
 */
const resourcesOf = (project: Project): readonly Resource[] => {
  const read = project.stated.flatMap((stated) => {
    const form = fromJsonSchema(stated.schema);
    const options = {
      ...(stated.key === undefined ? {} : { key: stated.key }),
      ...(stated.plural === undefined ? {} : { plural: stated.plural }),
      ...(stated.operations === undefined ? {} : { operations: stated.operations }),
    };

    return form.kind === "ok" ? [{ form: form.value, options }] : [];
  });
  const others = read.flatMap(({ form, options }) => targetFromForm(form, options));
  const resources = read.flatMap(({ form, options }) => {
    const resource = resourceFromForm(form, { ...options, others });

    return resource.kind === "ok" ? [resource.value] : [];
  });

  return resources.filter(
    (resource, at) => resources.findIndex((other) => other.slug === resource.slug) === at,
  );
};

/** What the protocol's own clients hold a tool's name to. */
const NAME = /^[A-Za-z0-9._-]{1,128}$/;

/** The tools a project is to have, said from its resources alone and not by the emitter. */
const expected = (resources: readonly Resource[]): readonly string[] =>
  resources.flatMap((resource) =>
    (["list", "read", "create"] as const)
      .filter((operation) => supports(resource, operation))
      .map((operation) => `${resource.slug.split("-").join("_")}_${operation}`),
  );

describe("the names of a project's tools", () => {
  it("are one for each of list, read and create a resource has, and no other", async () => {
    await holds(anyProject, (project) => {
      const resources = resourcesOf(project);

      expect(toolsOf(resources).map((tool) => tool.name)).toEqual(expected(resources));
      // Nothing that replaces or deletes, whatever a resource has.
      expect(toolsOf(resources).map((tool) => tool.operation)).toEqual(
        toolsOf(resources).map((tool) =>
          TOOL_OPERATIONS.find((operation) => operation === tool.operation),
        ),
      );
      expect(TOOL_OPERATIONS).toEqual(["list", "read", "create"]);
    });
  });

  it("never meet: no two tools of a project have one name, and nothing stops such a project", async () => {
    await holds(anyProject, (project) => {
      const resources = resourcesOf(project);
      const names = toolsOf(resources).map((tool) => tool.name);

      expect(new Set(names).size).toBe(names.length);
      expect(toolProblems(resources)).toEqual([]);
    });
  });

  it("say which resource and which operation, read back from the name alone", async () => {
    await holds(anyProject, (project) => {
      const resources = resourcesOf(project);

      toolsOf(resources).forEach((tool) => {
        // What comes after the last underscore is the operation, and the
        // rest is one path with its hyphens put back: a path has none.
        const cut = tool.name.lastIndexOf("_");
        const path = tool.name.slice(0, cut).split("_").join("-");

        expect(tool.name.slice(cut + 1)).toBe(tool.operation);
        expect(resources.filter((resource) => resource.slug === path)).toEqual([tool.resource]);
        expect(toolName(tool.resource, tool.operation)).toBe(tool.name);
      });
    });
  });

  it("are names a client takes", async () => {
    await holds(anyProject, (project) => {
      toolsOf(resourcesOf(project)).forEach((tool) => expect(tool.name).toMatch(NAME));
    });
  });

  it("are held against projects that have tools, and ones that have none", () => {
    const counts = casesOf(anyProject).map(({ value }) => toolsOf(resourcesOf(value)).length);

    expect(counts.filter((count) => count > 3).length).toBeGreaterThan(5);
    expect(counts.filter((count) => count === 0).length).toBeGreaterThan(0);
  });

  it("are refused where two would be one, which no project above came to", () => {
    const [resource] = casesOf(anyProject).flatMap(({ value }) =>
      resourcesOf(value).filter((one) => supports(one, "list")),
    );

    if (resource === undefined) throw new Error("no case has a resource with a list");

    expect(toolProblems([resource, resource]).map((problem) => problem.code)).toContain(
      "mcp/name-taken",
    );
    expect(
      toolProblems([{ ...resource, slug: "a".repeat(200) }]).map((problem) => problem.code),
    ).toContain("mcp/name-unusable");
  });
});

// ---- The tools as they are served -----------------------------------------------

// A generated service imports two packages here. They are installed where
// the example that is such a service is, and a folder outside the repository
// is given a link to each: see `zodScratch` in `./made`, which says why the
// folder is not in the repository's tree.
const INSTALLED = fileURLToPath(new URL("../examples/golden-api/node_modules/", import.meta.url));
const IMPORTED = ["hono", "zod"] as const;

const directory = mkdtempSync(join(tmpdir(), "formation-laws-tools-"));

mkdirSync(join(directory, "node_modules"));
// A junction on Windows, which needs no rights a test has not got.
IMPORTED.forEach((name) =>
  symlinkSync(join(INSTALLED, name), join(directory, "node_modules", name), "junction"),
);
// The compiled modules are ES modules, and say so by where they are.
writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => {
  // Each link first and as a link, so nothing walks through one into the
  // package it points at.
  IMPORTED.forEach((name) => unlinkSync(join(directory, "node_modules", name)));
  rmSync(directory, { recursive: true, force: true });
});

const configOf = (project: Project, mcp: string | undefined): ProjectConfig => ({
  server: {
    api: "hono",
    db: "postgres",
    client: "fetch",
    out: "src/resources",
    app: "src/app.ts",
    openapi: "/openapi.json",
    // What Node asks of an import it is to follow without a bundler.
    imports: "js",
    ...(mcp === undefined ? {} : { mcp }),
  },
  resources: project.stated.map(({ key, plural, operations }, at) => ({
    schema: `schemas/s${at}.json`,
    ...(key === undefined ? {} : { key }),
    ...(plural === undefined ? {} : { plural }),
    ...(operations === undefined ? {} : { operations }),
  })),
});

type Run = Awaited<ReturnType<typeof generateProject>>;

/** A run of a project, with its schemas written where its config says they are. */
const generated = async (project: Project, mcp: string | undefined): Promise<Run> => {
  const root = mkdtempSync(join(directory, "project-"));

  mkdirSync(join(root, "schemas"));
  project.stated.forEach((stated, at) =>
    writeFileSync(join(root, `schemas/s${at}.json`), JSON.stringify(stated.schema)),
  );

  const outcome = await generateProject(configOf(project, mcp), root);

  rmSync(root, { recursive: true, force: true });

  return outcome;
};

/** A tool as a client is listed it. */
type Listed = Readonly<{
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  annotations: Readonly<Record<string, unknown>>;
}>;

type Served = Readonly<{ resources: readonly Resource[]; tools: readonly Listed[] }>;

/**
 * The tools a generated project would serve, read from the module that
 * serves them, or nothing where the project is one a run refuses.
 */
const served = async (project: Project): Promise<Served | undefined> => {
  const outcome = await generated(project, "tools");

  if (outcome.kind !== "ok") return undefined;

  const folder = mkdtempSync(join(directory, "run-"));

  outcome.value.files
    .filter((file) => file.path.endsWith(".ts"))
    .forEach((file) => {
      const path = join(folder, file.path.replace(/\.ts$/, ".js"));

      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        ts.transpileModule(file.content, {
          fileName: file.path,
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      );
    });

  const module = (await import(
    /* @vite-ignore */ pathToFileURL(join(folder, "src/mcp/tools.js")).href
  )) as Readonly<{ TOOLS: readonly Listed[] }>;

  // The resources the run made tools of: the ones of the config that a
  // resource can be made from. A run that goes through made one of each.
  return { resources: resourcesOf(project), tools: module.TOOLS };
};

// Fewer cases than the claims above: each is a project generated and loaded.
const PROJECTS = 14;

/** The projects that are generated and loaded, once for every claim below. */
const loaded: Promise<readonly Served[]> = Promise.all(
  casesOf(anyProject, PROJECTS).map(({ value }) => served(value)),
).then((all) => all.flatMap((one) => (one === undefined ? [] : [one])));

/** The names of an object's own properties, the ones every object inherits among them. */
const own = (value: unknown): readonly string[] =>
  typeof value === "object" && value !== null ? Object.getOwnPropertyNames(value) : [];

describe("the tools a generated project serves", () => {
  it("are held against projects that are generated, with tools of every kind among them", async () => {
    const all = await loaded;
    const kinds = all.flatMap(({ tools }) => tools.map((tool) => tool.name.split("_").at(-1)));

    expect(all.length).toBeGreaterThan(PROJECTS / 2);
    expect(new Set(kinds)).toEqual(new Set(["list", "read", "create"]));
    // And with a create that takes a field called what every object inherits,
    // which is the name a schema's properties can lose without a word. A list
    // is narrowed by no such field: the reading of a schema keeps no filter
    // for one.
    expect(
      all.flatMap(({ tools }) => tools.flatMap((tool) => own(tool.inputSchema["properties"]))),
    ).toEqual(expect.arrayContaining(["__proto__", "constructor"]));
  }, 240_000);

  it("are exactly the operations there are among list, read and create, in the project's order", async () => {
    (await loaded).forEach(({ resources, tools }) => {
      expect(tools.map((tool) => tool.name)).toEqual(expected(resources));
    });
  }, 240_000);

  it("have names that never meet, each one a client takes", async () => {
    (await loaded).forEach(({ tools }) => {
      const names = tools.map((tool) => tool.name);

      expect(new Set(names).size).toBe(names.length);
      names.forEach((name) => expect(name).toMatch(NAME));
    });
  }, 240_000);

  it("say what each takes as JSON Schema that a validator of its own accepts, an object at its root", async () => {
    const ajv = validator();

    (await loaded).forEach(({ tools }) =>
      tools.forEach((tool) => {
        expect(tool.inputSchema["type"], tool.name).toBe("object");
        expect(ajv.validateSchema(tool.inputSchema), tool.name).toBe(true);
        expect(() => ajv.compile(tool.inputSchema), tool.name).not.toThrow();
      }),
    );
  }, 240_000);

  it("take, for a list, the parameters its route has and no other, and for a read the key alone", async () => {
    const ajv = validator();

    (await loaded).forEach(({ resources, tools }) =>
      resources.forEach((resource) => {
        const tool = (operation: Operation): Listed | undefined =>
          tools.find((one) => one.name === toolName(resource, operation as "list"));
        const list = tool("list");
        const read = tool("read");

        if (list !== undefined) {
          // Each its own property, by its own name, and in the route's order.
          expect(own(list.inputSchema["properties"])).toEqual(
            listParameters(resource).map((parameter) => parameter.name),
          );
          expect(list.inputSchema["additionalProperties"]).toBe(false);
          // And none of them has to be given.
          expect(ajv.compile(list.inputSchema)({})).toBe(true);
          expect(ajv.compile(list.inputSchema)({ "no such parameter": 1 })).toBe(false);
        }

        if (read !== undefined) {
          expect(own(read.inputSchema["properties"])).toEqual([resource.key.name]);
          expect(read.inputSchema["required"]).toEqual([resource.key.name]);
          expect(ajv.compile(read.inputSchema)({})).toBe(false);
        }
      }),
    );
  }, 240_000);

  it("say of each what it does to what is stored, and say what it is for", async () => {
    (await loaded).forEach(({ tools }) =>
      tools.forEach((tool) => {
        const creates = tool.name.endsWith("_create");

        expect(tool.annotations).toEqual({
          readOnlyHint: !creates,
          destructiveHint: false,
          idempotentHint: !creates,
          openWorldHint: false,
        });
        expect(tool.description.length).toBeGreaterThan(0);
      }),
    );
  }, 240_000);
});

describe('"mcp" in a project\'s config', () => {
  it('writes nothing while it is "none" or not said: every file is the file of a config without it', async () => {
    await holds(
      anyProject,
      async (project) => {
        const [none, unsaid] = await Promise.all([
          generated(project, "none"),
          generated(project, undefined),
        ]);

        expect(none.kind).toBe(unsaid.kind);
        expect(none.kind === "ok" ? none.value.files : []).toEqual(
          unsaid.kind === "ok" ? unsaid.value.files : [],
        );
      },
      6,
    );
  }, 240_000);

  it("adds two modules and changes the one that mounts them, and no other file", async () => {
    await holds(
      anyProject,
      async (project) => {
        const [tools, unsaid] = await Promise.all([
          generated(project, "tools"),
          generated(project, undefined),
        ]);

        if (tools.kind !== "ok" || unsaid.kind !== "ok") {
          expect(tools.kind).toBe(unsaid.kind);

          return;
        }

        const before = new Map(unsaid.value.files.map((file) => [file.path, file.content]));
        const changed = tools.value.files
          .filter((file) => before.get(file.path) !== file.content)
          .map((file) => file.path)
          .sort();

        expect(changed).toEqual(["src/app.ts", "src/mcp/routes.ts", "src/mcp/tools.ts"]);
        expect(tools.value.files.length).toBe(unsaid.value.files.length + 2);
      },
      6,
    );
  }, 240_000);
});
