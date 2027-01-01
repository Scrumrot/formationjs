import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { generateProject } from "./project.js";

// Whether the module that answers GraphQL compiles, in every project the
// config allows. `project-graphql.test.ts` asks what a run writes for the key
// and what it refuses, and the examples and `laws/surfaces.test.ts` run what is
// written. Running is not compiling: the laws transpile, which reads no type,
// and every example has a resource with both a `read` and a `list`. A project
// whose resources are only listed, or only read by their key, was written a
// module that ran and that its own `npm run typecheck` refused.

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * A project with everything a generated service imports installed, under the
 * settings a created service has and no laxer: `examples/golden-api`. The
 * files of each project here are compiled as if they were in it, from memory,
 * as `project-data.test.ts` compiles a web side in `examples/golden`.
 */
const EXAMPLE = join(REPOSITORY, "examples/golden-api/");
const SETTINGS = "tsconfig.json";
const AT = "unwritten-graph";

type Written = Readonly<{ path: string; content: string }>;

const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

/** What the compiler says of these files, each by its path under `AT`. */
const complaintsOf = (files: readonly Written[]): readonly string[] => {
  const settings = join(EXAMPLE, SETTINGS);
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(settings, ts.sys.readFile).config,
    ts.sys,
    EXAMPLE,
    undefined,
    settings,
  );
  const texts = new Map(
    files.map((file) => [canonical(join(EXAMPLE, AT, file.path)), file.content]),
  );
  const folders = new Set(
    [...texts.keys()].flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join("/")),
    ),
  );
  const real = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...real,
    fileExists: (path) => texts.has(canonical(path)) || real.fileExists(path),
    readFile: (path) => texts.get(canonical(path)) ?? real.readFile(path),
    directoryExists: (path) =>
      folders.has(canonical(path)) || (real.directoryExists?.(path) ?? false),
    getSourceFile: (path, version, ...rest) => {
      const text = texts.get(canonical(path));

      return text === undefined
        ? real.getSourceFile(path, version, ...rest)
        : ts.createSourceFile(path, text, version, true);
    },
  };

  return ts
    .getPreEmitDiagnostics(
      ts.createProgram({
        rootNames: files.map((file) => join(EXAMPLE, AT, file.path)),
        options,
        host,
      }),
    )
    .map(
      (diagnostic) =>
        `${canonical(diagnostic.file?.fileName ?? "").replace(`${canonical(join(EXAMPLE, AT))}/`, "")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
};

const text = { type: "string" };

const LOG = { title: "Log", type: "object", required: ["line"], properties: { line: text } };
const NOTE = {
  title: "Note",
  type: "object",
  required: ["logId", "words"],
  properties: {
    logId: { type: "string", format: "uuid", "x-formation-references": "Log" },
    words: text,
  },
};

const SCHEMAS: Readonly<Record<string, unknown>> = {
  log: LOG,
  note: NOTE,
  // A field called as the version would be, which then has none.
  tagged: { title: "Tagged", type: "object", required: ["etag"], properties: { etag: text } },
};

type Stated = Readonly<{
  /** Each resource by the name of its schema, with the operations it has, or all five. */
  resources: readonly (readonly [string, readonly string[] | undefined])[];
  /** Whether its routes ask who is calling, and so whether the graph does. */
  guarded?: boolean;
  /** Whether what is read goes on record, which asks for a sign-in too. */
  reads?: boolean;
  /** Whether it is asked for as a federated subgraph. */
  subgraph?: boolean;
}>;

const LISTED = ["list", "create"] as const;
const READ = ["read", "create", "update", "delete"] as const;
// Nothing written, so nothing of `Mutation` in the module, and one write each.
const SEEN = ["list"] as const;
const GOT = ["read"] as const;
const DROPPED = ["read", "delete"] as const;
const REVISED = ["list", "update"] as const;

/**
 * Every shape of project in which one of the two tables the module looks its
 * handlers up in can be empty, and the shapes beside them. The first two are
 * the ones that were reported.
 */
const PROJECTS: Readonly<Record<string, Stated>> = {
  "listed-only": { resources: [["log", LISTED]] },
  "read-only": { resources: [["log", READ]] },
  // The second points at the first, and no field answers the record pointed
  // at: there is no `read` to ask for it.
  "two-listed": {
    resources: [
      ["log", LISTED],
      ["note", LISTED],
    ],
  },
  "two-read": {
    resources: [
      ["log", READ],
      ["note", READ],
    ],
  },
  "listed-guarded": { resources: [["log", LISTED]], guarded: true },
  "read-guarded": { resources: [["log", READ]], guarded: true },
  // What is asked for goes on record, which is written from the same tables.
  "listed-on-record": { resources: [["log", LISTED]], reads: true },
  "read-on-record": { resources: [["log", READ]], reads: true },
  // Neither table is empty in these, though no one resource has both.
  "one-of-each": {
    resources: [
      ["log", READ],
      ["note", LISTED],
    ],
  },
  "listed-unwritten": { resources: [["log", SEEN]] },
  "read-unwritten-on-record": { resources: [["log", GOT]], reads: true },
  "listed-unwritten-guarded": { resources: [["log", SEEN]], guarded: true },
  "only-deleted": { resources: [["log", DROPPED]], guarded: true },
  "only-revised": { resources: [["log", REVISED]], reads: true },
  // One is written and the other is not, which are handed different things.
  "one-written": {
    resources: [
      ["log", READ],
      ["note", SEEN],
    ],
    guarded: true,
  },
  // Nothing of it can be read by its key, so there is no entity and nothing of
  // `_entities` in the module; then one entity, and some that are and are not.
  "joined-listed-only": { resources: [["log", LISTED]], subgraph: true },
  "joined-listed-on-record": { resources: [["log", LISTED]], reads: true, subgraph: true },
  "joined-read-only": { resources: [["log", GOT]], subgraph: true },
  "joined-read-guarded": { resources: [["log", READ]], guarded: true, subgraph: true },
  "joined-read-on-record": { resources: [["log", GOT]], reads: true, subgraph: true },
  "joined-one-of-each": {
    resources: [
      ["log", READ],
      ["note", LISTED],
    ],
    reads: true,
    subgraph: true,
  },
  "joined-everything": {
    resources: [
      ["log", undefined],
      ["note", undefined],
    ],
    subgraph: true,
  },
  "its-own-etag": { resources: [["tagged", undefined]] },
  everything: {
    resources: [
      ["log", undefined],
      ["note", undefined],
    ],
  },
};

const generated = async (
  directory: string,
  name: string,
  stated: Stated,
): Promise<Awaited<ReturnType<typeof generateProject>>> => {
  const root = join(directory, name);
  const asks = stated.guarded === true || stated.reads === true;

  await mkdir(join(root, "schemas"), { recursive: true });
  await Promise.all(
    stated.resources.map(([schema]) =>
      writeFile(join(root, "schemas", `${schema}.json`), JSON.stringify(SCHEMAS[schema])),
    ),
  );

  return generateProject(
    {
      server: {
        api: "hono",
        out: "src/resources",
        app: "src/app.ts",
        graphql: stated.subgraph === true ? "subgraph" : "graph",
        ...(asks ? { auth: "oidc" } : {}),
        ...(stated.reads === true ? { audit: "reads-and-writes" } : {}),
      },
      resources: stated.resources.map(([schema, operations]) => ({
        schema: `schemas/${schema}.json`,
        ...(operations === undefined ? {} : { operations }),
        ...(asks ? { access: { read: "signed-in", write: "signed-in" } } : {}),
      })),
    },
    root,
  );
};

const inDirectory = async (body: (directory: string) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-graph-compiles-"));

  try {
    await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

describe("the module that answers GraphQL, compiled as its project compiles it", () => {
  it(
    "compiles whichever of a record and a list its resources have, and whoever asks",
    () =>
      inDirectory(async (directory) => {
        const names = Object.keys(PROJECTS);
        const runs = await Promise.all(
          names.map(async (name) => {
            const outcome = await generated(directory, name, PROJECTS[name] ?? { resources: [] });

            return {
              name,
              refused: outcome.diagnostics
                .filter((one) => one.severity === "error")
                .map((one) => one.code),
              files:
                outcome.kind === "ok"
                  ? outcome.value.files
                      .filter((file) => file.path.endsWith(".ts"))
                      .map((file) => ({ path: `${name}/${file.path}`, content: file.content }))
                  : [],
            };
          }),
        );
        const graphs = runs.flatMap((run) =>
          run.files.filter((file) => file.path.endsWith("src/graphql/graph.ts")),
        );
        const tables = (name: string): readonly string[] =>
          (graphs.find((file) => file.path.startsWith(`${name}/`))?.content ?? "")
            .split("\n")
            .filter((line) => /^type (Readable|Listable) = /.test(line));

        expect(names.length).toBeGreaterThan(0);
        expect(runs.map((run) => [run.name, run.refused])).toEqual(names.map((name) => [name, []]));
        expect(graphs).toHaveLength(names.length);
        // The projects are the ones meant: a table is empty where it is said to be.
        expect(tables("listed-only")).toEqual([
          "type Readable = never;",
          'type Listable = "logs";',
        ]);
        expect(tables("read-only")).toEqual(['type Readable = "logs";', "type Listable = never;"]);
        expect(tables("two-listed")).toEqual([
          "type Readable = never;",
          'type Listable = "logs" | "notes";',
        ]);
        expect(tables("one-of-each")).toEqual([
          'type Readable = "logs";',
          'type Listable = "notes";',
        ]);
        expect(complaintsOf(runs.flatMap((run) => run.files))).toEqual([]);
      }),
    240_000,
  );

  it("is held by a check that can fail", () => {
    // The same compiler over the same settings, told of a line the two faults
    // were: a table of no names, asked for one of them.
    expect(
      complaintsOf([
        {
          path: "control/src/control.ts",
          content: [
            "type Readable = never;",
            "const reads: Readonly<Record<Readable, (key: string) => string>> = {};",
            "export const read = (of: Readable, key: string): string => reads[of](key);",
            "",
          ].join("\n"),
        },
      ]),
    ).toEqual([
      "control/src/control.ts: This expression is not callable.   Type 'never' has no call signatures.",
    ]);
  }, 120_000);

  it("is not written where no resource has a record or a list to ask for", () =>
    inDirectory(async (directory) => {
      const outcomes = await Promise.all(
        [["create"], ["create", "update"], ["delete"]].map((operations, at) =>
          generated(directory, `nothing-${at}`, { resources: [["log", operations]] }),
        ),
      );

      expect(outcomes).toHaveLength(3);
      expect(
        outcomes.map((outcome) => [
          outcome.kind,
          outcome.diagnostics.filter((one) => one.severity === "error").map((one) => one.code),
        ]),
      ).toEqual([
        ["failed", ["graphql/nothing-to-ask"]],
        ["failed", ["graphql/nothing-to-ask"]],
        ["failed", ["graphql/nothing-to-ask"]],
      ]);
    }));
});
