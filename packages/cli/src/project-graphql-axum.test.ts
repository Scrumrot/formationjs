import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { GRAPH_CRATES } from "@formationjs/api-axum";
import { describe, expect, it } from "vitest";

import { listsCrate, withCrates } from "./cargo.js";
import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// One of the files `project.ts` is tested in: see `project.test-kit.ts`.
//
// GraphQL beside the routes of a service in Rust. What the modules answer is
// asked of a program that runs (`examples/golden-rust`), and of created
// projects by their own tests and by `scripts/golden-app-rust.mjs`. Here it
// is what a run writes for the key, with what, and what it refuses.

const GRAPH = "src/app/graphql/graph.rs";
const MODULES = ["graph.rs", "mod.rs", "routes.rs", "schema.rs"].map(
  (name) => `src/app/graphql/${name}`,
);

type Json = Readonly<Record<string, unknown>>;
type Config = Readonly<{ server: Json; resources: readonly Json[] }>;
type Said = (given: Config) => unknown;

/** A created Rust service, and a way to sync it again with its config or its schema changed. */
const inService = (
  options: Json,
  body: (
    project: Readonly<{
      root: string;
      created: RunResult;
      saying: (change: Said, dryRun?: boolean) => Promise<RunResult>;
      schema: (change: (given: Json) => Json) => Promise<void>;
    }>,
  ) => Promise<void>,
): Promise<void> =>
  inDirectory(async (directory) => {
    const root = join(directory, "shop");
    const created = await executeCreate(
      "shop",
      { ...create, template: "rust-service", ...options },
      directory,
    );

    expect(errors(created)).toEqual([]);

    const config = JSON.parse(
      await readFile(join(root, "formation.config.json"), "utf8"),
    ) as Config;
    const schemaPath = join(root, "schemas", "task.json");

    await body({
      root,
      created,
      saying: async (change, dryRun = true) => {
        await writeFile(join(root, "formation.config.json"), JSON.stringify(change(config)));

        return executeSync({ ...run, dryRun }, root);
      },
      schema: async (change) => {
        const given = JSON.parse(await readFile(schemaPath, "utf8")) as Json;

        await writeFile(schemaPath, JSON.stringify(change(given)));
      },
    });
  });

const contentOf = (result: RunResult, path: string): string =>
  result.files.find((file) => file.path === path)?.content ?? "";

const changed = (result: RunResult): readonly string[] =>
  [...result.files.filter((file) => file.status !== "unchanged").map((file) => file.path)].sort();

/** The key set, with whatever else under "server" and of the one resource. */
const graphed =
  (server: Json = {}, resource: Json = {}): Said =>
  (given) => ({
    ...given,
    server: { ...given.server, ...server, graphql: "graph" },
    resources: given.resources.map((entry) => ({ ...entry, ...resource })),
  });

/** A field the server fills with who is calling. */
const STAMP = { type: "string", readOnly: true, "x-formation-caller": "creator" };

const count = (text: string, part: string): number => text.split(part).length - 1;

describe("a Rust project that answers GraphQL", () => {
  it("has all of it from a sync: the modules, and the app that declares and mounts them", () =>
    inService({}, async ({ root, created, saying }) => {
      const library = await readFile(join(root, "src", "lib.rs"), "utf8");
      const ran = await saying(graphed(), false);
      const app = contentOf(ran, "src/app.rs");

      // None before it was asked for, and the app says so.
      expect(created.files.map((file) => file.path).filter((path) => /graphql/.test(path))).toEqual(
        [],
      );
      expect(contentOf(created, "src/app.rs")).toContain(
        "pub const GRAPHQL_PATH: Option<&str> = None;",
      );

      expect(errors(ran)).toEqual([]);
      // Nothing of the project's own is among them: `src/lib.rs` is not
      // written, and has nothing to add.
      expect(changed(ran)).toEqual(["src/app.rs", ...MODULES]);
      expect(await readFile(join(root, "src", "lib.rs"), "utf8")).toBe(library);
      expect(app).toContain("pub mod graphql;");
      expect(app).toContain('pub const GRAPHQL_PATH: Option<&str> = Some("/graphql");');
      // And the project's tests have a document to make its one resource by.
      expect(app).toContain(
        "mutation ($input: TaskInput!) { made: createTask(input: $input) { id } }",
      );
      expect(app).toContain("{ found: tasks { total } }");
    }));

  it("is handed the repositories the routes are handed, in memory and on Postgres", () =>
    inService({ graphql: "graph" }, async ({ created }) => {
      const app = contentOf(created, "src/app.rs");

      // One of each is made for one app, and two apps are written.
      expect(count(app, "MemoryTaskRepository::new()")).toBe(1);
      expect(count(app, "PostgresTaskRepository::new(")).toBe(1);
      expect(count(app, "repositories.tasks.clone()")).toBe(2);
      expect(count(app, "create_graph(repositories, audit)")).toBe(2);
    }));

  // One value: what the resources are emitted with. Each half is told apart
  // by what only it writes, and the last has neither.
  it("puts reads on record exactly where the project says so, and asks who is calling where its rules do", () =>
    inService({ auth: "oidc" }, async ({ saying }) => {
      const roles = { access: { read: ["reader"], write: ["writer"] } };
      const kept = await saying(graphed({ audit: "reads-and-writes" }));
      const ruled = await saying(graphed({}, roles));
      const neither = await saying(
        graphed({ auth: undefined }, { access: undefined, operations: ["list", "read"] }),
      );
      const [keeping, asking, plain] = [kept, ruled, neither].map((ran) => {
        expect(errors(ran)).toEqual([]);

        return contentOf(ran, GRAPH);
      }) as [string, string, string];

      // A create, a replace, a revise and a delete, and the two that read.
      expect(count(keeping, "handlers::recorded(")).toBe(6);
      expect(keeping).toContain("AuditOperation::List,");
      expect(keeping).toContain("AuditOperation::Read,");

      // The rules are the handlers' own, and the graph hands them who asked.
      expect(count(asking, "handlers::recorded(")).toBe(4);
      expect(asking).not.toContain("AuditOperation::List,");
      expect(asking).toContain("handlers::list(&by.caller,");
      expect(asking).toContain("handlers::CHALLENGE");
      expect(contentOf(ruled, "src/resources/tasks/handlers.rs")).toContain('"reader"');
      expect(contentOf(ruled, "src/app.rs")).toMatch(
        /create_graph\(repositories, audit\),\s*identify,?\s*\)/,
      );

      expect(plain).toContain("handlers::list(");
      expect(plain).not.toContain("handlers::recorded");
      expect(plain).not.toContain("by.caller");
      expect(plain).not.toContain("handlers::CHALLENGE");
      expect(contentOf(neither, "src/app.rs")).not.toMatch(/create_graph\(repositories,/);
    }));

  // The project's own file, which no sync writes: the run says what to add,
  // as the versions a create lists, and stops saying it once they are there.
  it("says which crates a project that set the key by hand has still to list", () =>
    inService({}, async ({ root, saying }) => {
      const said = (ran: RunResult): readonly (readonly [unknown, string, string])[] =>
        ran.diagnostics
          .filter(({ code }) => code === "graphql/package-missing")
          .map(({ source, severity, message }) => [source, severity, message]);
      const manifest = join(root, "Cargo.toml");
      const text = await readFile(manifest, "utf8");
      const added = GRAPH_CRATES.map(({ name, range }) => `${name}@${range}`);

      expect(added).toHaveLength(2);
      expect(said(await saying(graphed()))).toEqual([
        [
          "Cargo.toml",
          "warning",
          `"graphql" is set, and what answers it uses the crates apollo-compiler and apollo-parser, which Cargo.toml does not list: the project will not build until it does. Add them: cargo add ${added.join(" ")}`,
        ],
      ]);

      // For its tests alone, a crate is none the service is built with.
      await writeFile(
        manifest,
        text.replace(
          "[dependencies]\n",
          '[dependencies]\napollo-compiler = { version = "1.34.0" }\n',
        ) + '\n[dev-dependencies.apollo-parser]\nversion = "0.8.8"\n',
      );
      expect(said(await saying(graphed()))[0]?.[2]).toMatch(
        /uses the crate apollo-parser, which .* Add it: cargo add apollo-parser@/,
      );

      await writeFile(manifest, withCrates(text, GRAPH_CRATES, []) ?? "");
      expect(said(await saying(graphed()))).toEqual([]);
    }));

  it("lists its crates in a project that asks for it, at the versions the example is built with, and in no other", () =>
    inService({ graphql: "graph" }, async ({ root }) => {
      const manifest = await readFile(join(root, "Cargo.toml"), "utf8");
      const example = await readFile(
        new URL("../../../examples/golden-rust/Cargo.toml", import.meta.url),
        "utf8",
      );

      GRAPH_CRATES.forEach(({ name, range }) => {
        expect(example).toContain(`\n${name} = "${range}"\n`);
        expect(count(manifest, `\n${name} = "${range}"\n`)).toBe(1);
      });

      const without = await executeCreate(
        "plain",
        { ...create, template: "rust-service" },
        join(root, ".."),
      );

      expect(errors(without)).toEqual([]);
      expect(contentOf(without, "Cargo.toml")).toContain("[dependencies]");
      expect(contentOf(without, "Cargo.toml")).not.toContain("apollo");
    }));

  // Each in the emitter's words, as an error of an ordinary run, and with
  // nothing written: the app would otherwise mount what does not build.
  it.each([
    [
      "moves",
      {},
      (given: Json): Json => ({
        ...given,
        properties: {
          ...(given["properties"] as Json),
          stage: {
            type: "string",
            enum: ["draft", "sent"],
            default: "draft",
            "x-formation-moves": { draft: ["sent"], sent: [] },
          },
        },
      }),
      "The axum target",
    ],
    [
      "a field for who is calling",
      {},
      (given: Json): Json => ({
        ...given,
        properties: {
          ...(given["properties"] as Json),
          createdBy: STAMP,
        },
        required: [...(given["required"] as readonly string[]), "createdBy"],
      }),
      '("createdBy", "x-formation-caller")',
    ],
    [
      "a field only the app fills",
      {},
      (given: Json): Json => ({
        ...given,
        properties: { ...(given["properties"] as Json), score: { type: "number", readOnly: true } },
        required: [...(given["required"] as readonly string[]), "score"],
      }),
      'a field only the app can fill ("score")',
    ],
    [
      "rules for single records",
      { records: { read: "createdBy", write: "createdBy" } },
      (given: Json): Json => ({
        ...given,
        properties: {
          ...(given["properties"] as Json),
          createdBy: STAMP,
        },
        required: [...(given["required"] as readonly string[]), "createdBy"],
      }),
      'states "records" in the project\'s config',
    ],
  ] as const)(
    "refuses what a Rust service does not hold, and writes nothing: %s",
    (_, entry, change, named) =>
      inService({ auth: "oidc" }, async ({ root, saying, schema }) => {
        await schema(change);

        const app = await readFile(join(root, "src", "app.rs"), "utf8");
        const ran = await saying(graphed({}, entry), false);

        expect(ran.ok).toBe(false);
        expect(errors(ran).length).toBeGreaterThan(0);
        expect(
          errors(ran)
            .map(({ message }) => message)
            .join("\n"),
        ).toContain(named);
        expect(await readFile(join(root, "src", "app.rs"), "utf8")).toBe(app);
        expect(await readdir(join(root, "src"))).not.toContain("app");
      }),
  );

  it("refuses a resource and a description at /graphql, where two routes stop the service as it starts", () =>
    inService({}, async ({ saying }) => {
      const resource = await saying(graphed({}, { plural: "graphql" }));
      const described = await saying(graphed({ openapi: "/graphql" }));

      expect(errors(resource).map(({ path, message }) => [path, message])).toEqual([
        [
          ["resources", "0", "plural"],
          '"Task" would be served under /graphql, which is where a project that sets "graphql" answers its queries. Two things at one path are a service that stops as it starts. Give the resource a different "plural", or set "graphql" to "none".',
        ],
      ]);
      expect(errors(described).map(({ path }) => path)).toEqual([["server", "openapi"]]);
    }));

  it("refuses a project with nothing to ask, and one with no app module to mount it", () =>
    inService({}, async ({ saying }) => {
      const empty = await saying((given) => ({
        ...(graphed()(given) as Config),
        resources: [],
      }));
      const unmounted = await saying(graphed({ app: undefined }));

      expect(errors(empty).map(({ code }) => code)).toEqual(["graphql/nothing-to-ask"]);
      expect(errors(unmounted).map(({ path }) => path)).toEqual([["server", "graphql"]]);
    }));
});

// What a gateway asks besides, and what of it only the schema can refuse: both are
// the server kit's to say, so what is asked here is that a Rust project hears it.
describe("a Rust project that is a subgraph", () => {
  const joined =
    (resource: Json = {}): Said =>
    (given) => {
      const config = graphed({}, resource)(given) as Config;

      return { ...config, server: { ...config.server, graphql: "subgraph" } };
    };

  it("has the modules of a graph, and only the schema and what answers say more", () =>
    inService({ graphql: "graph" }, async ({ root, created, saying }) => {
      const manifest = await readFile(join(root, "Cargo.toml"), "utf8");
      const ran = await saying(joined(), false);

      expect(errors(ran)).toEqual([]);
      expect(changed(ran)).toEqual([GRAPH, "src/app/graphql/schema.rs"]);
      expect(contentOf(ran, "src/app/graphql/schema.rs")).toContain(
        'type Task @key(fields: "id") {',
      );
      expect(contentOf(ran, GRAPH)).toContain("_entities");
      expect(contentOf(created, GRAPH)).not.toMatch(/_entities|_service|representation/i);
      // The same crates, in the same words.
      expect(await readFile(join(root, "Cargo.toml"), "utf8")).toBe(manifest);
    }));

  it("is refused where two things of its schema would have one name", () =>
    inService({}, async ({ saying }) => {
      const refused = await saying((given) => {
        const config = joined()(given) as Config;

        // The list of "Task" and one record of "Tasks" are both asked for as "tasks".
        return {
          ...config,
          resources: config.resources.flatMap((task) => [
            task,
            { ...task, name: "Tasks", plural: "TaskRows" },
          ]),
        };
      });

      expect(errors(refused).map(({ code }) => code)).toEqual(["graphql/name-taken"]);
      expect(changed(refused)).toEqual([]);
    }));

  it("says so where a key is no name a gateway could ask by", () =>
    inService({}, async ({ saying, schema }) => {
      await schema((given) => ({
        ...given,
        properties: { ...(given["properties"] as Json), "a-b": { type: "string" } },
        required: [...(given["required"] as readonly string[]), "a-b"],
      }));

      const ran = await saying(joined({ key: "a-b", operations: ["read"] }));
      const said = ran.diagnostics.filter(({ code }) => code === "graphql/entity-unkeyed");

      expect(errors(ran)).toEqual([]);
      expect(said.map(({ message }) => message)).toEqual([
        expect.stringContaining('its key is "a-b"'),
      ]);
    }));
});

describe("the crates of a Cargo.toml", () => {
  it("finds one wherever Cargo reads it for the crate itself, and nowhere else", () => {
    const listed = [
      '[dependencies]\nserde = "1"',
      '[dependencies]\nserde = { version = "1" }',
      "[dependencies]\nserde.workspace = true",
      '[dependencies.serde]\nversion = "1"',
      "[target.'cfg(unix)'.dependencies]\nserde = \"1\"",
    ];
    const unlisted = [
      '[dev-dependencies]\nserde = "1"',
      '[build-dependencies.serde]\nversion = "1"',
      '[dependencies]\n# serde = "1"',
      '[dependencies]\nserde_json = "1"',
      '[dependencies.tokio]\nserde = "1"',
      '[package]\nserde = "1"',
      '[workspace.dependencies]\nserde = "1"',
      '[workspace.dependencies.serde]\nversion = "1"',
    ];

    expect(listed.map((text) => listsCrate(text, "serde"))).toEqual(listed.map(() => true));
    expect(unlisted.map((text) => listsCrate(text, "serde"))).toEqual(unlisted.map(() => false));
  });

  it("adds what is missing, once, and has no place for it without the table", () => {
    const text = '[package]\nname = "a"\n\n[dependencies]\nb = "1"\n';
    const crates = [
      { name: "b", range: "1" },
      { name: "c", range: "2" },
    ];
    const added = '[package]\nname = "a"\n\n[dependencies]\n# Why.\nc = "2"\nb = "1"\n';

    expect(withCrates(text, crates, ["Why."])).toBe(added);
    expect(withCrates(added, crates, ["Why."])).toBe(added);
    expect(withCrates('[package]\nname = "a"\n', crates, [])).toBeUndefined();
  });
});
