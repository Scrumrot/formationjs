import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { channelsOf, contrast, mixed } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { BLOCKS, finished, withBlocks } from "./blocks.js";
import type { ProjectConfig } from "./config.js";
import {
  RESOURCE_KEYS,
  STARTER_ACCESS,
  identifiesCallers,
  parseConfig,
  serializeConfig,
  withResource,
  withStarterAccess,
} from "./config.js";
import type {
  PartId,
  TemplateBase,
  TemplateChoices,
  TemplateId,
  TemplateVariables,
} from "./template.js";
import {
  builtIn,
  chooseOptions,
  configFor,
  isLayer,
  partIds,
  parts,
  readTemplate as readFrom,
  SLUG_LENGTH,
  slugOf,
  templateIds,
  templateOptionNames,
  templates,
} from "./template.js";

/**
 * One of this package's own templates' README as the template holds it for
 * one choice, with nothing written into it: the base's file, the blocks of
 * that choice's layer put where the base marks them (a layer's README is
 * blocks, see `blocks.ts`), and the marks taken out. A choice given as a word
 * is a way of asking who is calling. For `none`, for no choice, and for a
 * choice whose layer has no README, it is the base's alone.
 *
 * It is what the tests of a README's words read. They used to read the files
 * as they lie, when each layer's was a whole copy of the base's: every one
 * of them is about the text somebody is given, and that is this.
 */
const heldReadme = async (
  id: TemplateId,
  layer?: string | Readonly<{ option: string; choice: string }>,
): Promise<string> => {
  const root = builtIn(id).root;
  const base = await readFile(join(root, "base", "README.md"), "utf8");
  const [option, choice] =
    typeof layer === "string" ? ["auth", layer] : [layer?.option, layer?.choice];
  const blocks =
    option === undefined || choice === undefined || choice === "none"
      ? undefined
      : await readFile(join(root, option, choice, "README.md"), "utf8").catch(() => undefined);
  const held = finished(blocks === undefined ? base : withBlocks(base, blocks));

  if (held.kind === "unfinished") throw new Error(`${id}'s README: ${held.why}`);

  return held.text;
};

/** Every step of a workflow that runs somebody else's action, as the line that names it. */
const actionsOf = (workflow: string): readonly string[] =>
  workflow
    .split("\n")
    .map((line) => /^\s*(?:- )?uses: (.+)$/.exec(line)?.[1] ?? "")
    .filter((used) => used !== "" && !used.startsWith("./"));

/** An action named by the commit it is, with the release that commit was said to be beside it. */
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/;

/** The files of one of this package's own templates, or a failed test saying why not. */
const readTemplate = async (
  id: TemplateId,
  variables: Omit<TemplateVariables, "crate" | "package" | "slug" | "ui">,
  choices: TemplateChoices = {},
) => {
  const source = builtIn(id);
  const read = await readFrom(
    source.root,
    { crate: "x", package: "x", slug: "x", ui: "MUI", ...variables },
    choices,
    source.below,
  );

  if (read.kind === "failed") {
    throw new Error(read.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return read.value;
};

/**
 * The templates that come with the files a deployment on AWS is made of. The Java service has
 * none yet, and its README says so: once it does, it belongs in here, and everything these hold
 * is asked of it as well. What it has (an image, compose, a workflow, and Kubernetes files for
 * any cluster) is asked of every template, and in "the Java service as it is deployed".
 */
const onAws = templateIds.filter((id) => id !== "spring-service");

const parse = (value: unknown) =>
  parseConfig(typeof value === "string" ? value : JSON.stringify(value), "formation.config.json");

const config = (value: unknown): ProjectConfig => {
  const outcome = parse(value);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

/**
 * The files of an app that its README names and no template holds, because
 * a sync writes them: the module of pages, and beside it the theme and the
 * module that says what the app is made of.
 */
const generatedForApp = (app: string | undefined): readonly string[] =>
  app === undefined
    ? []
    : ["", "theme.ts", "resource-map.tsx"].map((name) =>
        name === "" ? app : app.replace(/[^/]+$/, name),
      );

const problems = (value: unknown): readonly (readonly [string, string])[] =>
  parse(value).diagnostics.map((diagnostic) => [
    (diagnostic.path ?? []).join("."),
    diagnostic.message,
  ]);

describe("reading the config", () => {
  it("reads a server and its resources", () => {
    expect(
      config({
        server: { api: "hono", db: "postgres", out: "src/resources", app: "src/app.ts" },
        resources: [{ schema: "schemas/task.json", key: "id", operations: ["list", "read"] }],
      }),
    ).toEqual({
      server: { api: "hono", db: "postgres", out: "src/resources", app: "src/app.ts" },
      resources: [{ schema: "schemas/task.json", key: "id", operations: ["list", "read"] }],
    });
  });

  it("fills in where resources go, and accepts a project with none yet", () => {
    expect(config({})).toEqual({ server: { out: "src/resources" }, resources: [] });
  });

  it("takes a $schema key, which editors add, and keeps it", () => {
    // It was accepted and then forgotten, so the first `formation add`, which
    // writes the config back, took it out of the file.
    expect(config({ $schema: "https://example.com/schema.json" })).toEqual({
      $schema: "https://example.com/schema.json",
      server: { out: "src/resources" },
      resources: [],
    });
  });

  it("refuses a $schema that is not the address of one", () => {
    expect(problems({ $schema: 7 })).toEqual([
      ["$schema", '"$schema" must be a non-empty string.'],
    ]);
  });

  it("refuses a key it does not know, because it is almost always a typo", () => {
    expect(problems({ server: { databse: "postgres" }, resources: [] })).toEqual([
      [
        "server.databse",
        'Unknown key "databse". Known here: api, db, client, auth, out, app, migrations, openapi, logs, audit, imports, graphql, mcp.',
      ],
    ]);
  });

  it("says where each problem is, and reports them all in one go", () => {
    expect(
      problems({
        server: { api: 7 },
        resources: [{ key: "sku" }, { schema: "a.json", operations: "list" }, "tasks"],
      }).map(([path]) => path),
    ).toEqual(["server.api", "resources.0.schema", "resources.1.operations", "resources.2"]);
  });

  it("reports JSON that does not parse as the config's problem, not a crash", () => {
    const outcome = parse("{ not json");

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics[0]?.code).toBe("project/config-invalid");
  });

  it("reads a file that begins with a byte-order mark as the file it shows", () => {
    // What Notepad and PowerShell put first in a file they save as UTF-8.
    const text = JSON.stringify({ server: { api: "hono" }, resources: [{ schema: "a.json" }] });

    expect(parse(`${String.fromCodePoint(0xfeff)}${text}`)).toEqual(parse(text));
    expect(parse(text).kind).toBe("ok");
  });

  it("refuses a character nobody can see, in a value or a key, and says nothing else of the file", () => {
    // Made from their numbers, so that this file holds none of them.
    const [space, override] = [0x200b, 0x202e].map((point) => String.fromCodePoint(point));
    const after =
      " A name is typed by people and compared exactly, so nothing was written. Write it without that character. Where the character was not meant: text like this has often been pasted, or marked by the tool that wrote it, and typing the name by hand leaves it out.";

    expect(
      problems({
        // Wrong in another way as well, which is not said until this is put
        // right: the file may not be the one it looks like.
        server: { api: 7, [`o${space}ut`]: "src" },
        resources: [
          { schema: "a.json", plural: `Peo${space}ple`, access: { write: [`ad${override}min`] } },
        ],
      }),
    ).toEqual([
      [
        "server.o<U+200B>ut",
        `The key "o<U+200B>ut" of "server" in the config file holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 2.${after}`,
      ],
      [
        "resources.0.plural",
        `"resources.0.plural" in the config file, "Peo<U+200B>ple", holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 4.${after}`,
      ],
      [
        "resources.0.access.write.0",
        `"resources.0.access.write.0" in the config file, "ad<U+202E>min", holds a character that cannot be seen, or cannot be told from a plain space: U+202E (right-to-left override) at character 3.${after}`,
      ],
    ]);
  });

  it("refuses a second byte-order mark in words, and not as JSON that will not parse", () => {
    const mark = String.fromCodePoint(0xfeff);
    const text = JSON.stringify({ server: { api: "hono" }, resources: [{ schema: "a.json" }] });

    expect(parse(`${mark}${mark}${text}`).diagnostics.map((entry) => entry.message)).toEqual([
      "The config file cannot be read: it begins with two byte-order marks (U+FEFF). One is what an editor writes at the start of a file and is taken as that. The second is a character nobody can see, in front of the document. Take it out.",
    ]);
  });

  it("refuses two entries of a list, or two keys, that read as one", () => {
    // Full-width letters, made from their numbers: "admin" and "write" with
    // a first letter that is another character and is drawn the same.
    const [wideA, wideW] = [0xff41, 0xff57].map((point) => String.fromCodePoint(point));
    const then =
      " Each is compared exactly with what it is matched against, and nobody reading the file could tell which of them was meant, so nothing was read. Change one of them, or take it out.";
    const equal =
      "that read as one and are not: they are equal once Unicode's compatibility forms are set aside (NFKC), and different as written";

    expect(
      problems({
        resources: [
          {
            schema: "a.json",
            access: { write: ["admin", `${wideA}dmin`], [`${wideW}rite`]: ["editor"] },
          },
        ],
      }),
    ).toEqual([
      [
        "resources.0.access",
        `"write" and "${wideW}rite" are two keys of "resources.0.access" in the config file ${equal} ("write" is U+0077 U+0072 U+0069 U+0074 U+0065; "${wideW}rite" is U+FF57 U+0072 U+0069 U+0074 U+0065).${then}`,
      ],
      [
        "resources.0.access.write",
        `"admin" and "${wideA}dmin" are two entries of "resources.0.access.write" in the config file ${equal} ("admin" is U+0061 U+0064 U+006D U+0069 U+006E; "${wideA}dmin" is U+FF41 U+0064 U+006D U+0069 U+006E).${then}`,
      ],
    ]);
  });

  it("does not take a word in another alphabet for the one it is drawn like", () => {
    // What telling those apart would take is a table of which characters
    // are drawn alike, and nothing here holds one. Pinned so that nobody
    // reads the refusal above as that check.
    const cyrillicA = String.fromCodePoint(0x430);

    expect(
      parse({
        resources: [{ schema: "a.json", access: { write: ["admin", `${cyrillicA}dmin`] } }],
      }).diagnostics.filter((entry) => /read as one/.test(entry.message)),
    ).toEqual([]);
  });

  it("says a fault it finds a thousand times twenty times, and counts the rest", () => {
    const space = String.fromCodePoint(0x200b);
    const said = parse({
      resources: Array.from({ length: 1000 }, (_, index) => ({ schema: `s${index}${space}.json` })),
    }).diagnostics;

    expect(said).toHaveLength(21);
    expect(said[20]?.message).toBe(
      "980 more like the 20 above (project/config-invalid) are not listed: 1000 in all. Each says the same about another text. Put these right and run again to be shown the next.",
    );
  });

  it("writes a config back without one, should a config ever come to hold one", () => {
    // Nothing read from a file can: this is the config built in memory, as
    // `formation add` builds one from flags.
    const written = serializeConfig({
      server: { out: "src/resources" },
      resources: [{ schema: "a.json", plural: `Peo${String.fromCodePoint(0x200b)}ple` }],
    });

    expect(written).toContain(["Peo", "u200bple"].join("\\"));
    expect(/[\p{Cc}\p{Cf}\p{Z}]/u.test(written.replaceAll("\n", "").replaceAll(" ", ""))).toBe(
      false,
    );
  });
});

describe("writing the config", () => {
  it("writes keys in one fixed order, whatever order they were read in", () => {
    const written = serializeConfig(
      config({
        resources: [{ key: "sku", schema: "schemas/product.json" }],
        server: { app: "src/app.ts", db: "postgres", api: "hono" },
      }),
    );

    expect(written).toBe(
      `${JSON.stringify(
        {
          server: { api: "hono", db: "postgres", out: "src/resources", app: "src/app.ts" },
          resources: [{ schema: "schemas/product.json", key: "sku" }],
        },
        null,
        2,
      )}\n`,
    );
  });

  it("round-trips: what it writes, it reads back the same", () => {
    const original = config({
      server: { api: "hono", client: "fetch" },
      resources: [{ schema: "api.yaml", select: "Book", plural: "Books" }],
    });

    expect(config(serializeConfig(original))).toEqual(original);
  });

  it("writes a $schema back, first, where an editor looks for it", () => {
    const written = serializeConfig(
      config({
        resources: [{ schema: "schemas/task.json" }],
        server: { api: "hono" },
        $schema: "./node_modules/@formationjs/cli/config.schema.json",
      }),
    );

    expect(Object.keys(JSON.parse(written) as object)).toEqual(["$schema", "server", "resources"]);
    expect(written).toContain('"$schema": "./node_modules/@formationjs/cli/config.schema.json"');
    // And a config without one gains none.
    expect(serializeConfig(config({}))).not.toContain("$schema");
  });

  // A project created before the key existed has none, and what its routes
  // are written to do rests on that: its config must come back as it went.
  it('keeps "logs" where a project has it, last, and gives none to a project that does not', () => {
    const written = serializeConfig(
      config({
        server: { logs: "tracing", openapi: "/openapi.json", api: "axum" },
        resources: [],
      }),
    );

    expect(Object.keys((JSON.parse(written) as { server: object }).server)).toEqual([
      "api",
      "out",
      "openapi",
      "logs",
    ]);
    expect(config(written).server.logs).toBe("tracing");
    expect(serializeConfig(config({ server: { api: "axum" } }))).not.toContain("logs");
    // Which values it may have is not this parser's to say, as with every
    // name under "server": only that it is text.
    expect(problems({ server: { logs: true } })).toEqual([
      ["server.logs", expect.stringContaining('"logs"')],
    ]);
  });

  // The same promise, for the key that came after it: a project that does not
  // say what it puts on record is written the config it had, and one that
  // does keeps the key where a config written back will not move the others.
  it('keeps "audit" where a project has it, after "logs", and gives none to a project that does not', () => {
    const written = serializeConfig(
      config({
        server: { audit: "reads-and-writes", logs: "tracing", api: "axum" },
        resources: [],
      }),
    );

    expect(Object.keys((JSON.parse(written) as { server: object }).server)).toEqual([
      "api",
      "out",
      "logs",
      "audit",
    ]);
    expect(config(written).server.audit).toBe("reads-and-writes");
    expect(serializeConfig(config({ server: { api: "hono" } }))).not.toContain("audit");
    // Which values it may have is said where the project is generated.
    expect(problems({ server: { audit: true } })).toEqual([
      ["server.audit", expect.stringContaining('"audit"')],
    ]);
  });

  it('keeps "imports" where a project has it, after both, and gives none to a project that does not', () => {
    const written = serializeConfig(
      config({ server: { imports: "js", audit: "writes", api: "hono" }, resources: [] }),
    );

    expect(Object.keys((JSON.parse(written) as { server: object }).server)).toEqual([
      "api",
      "out",
      "audit",
      "imports",
    ]);
    expect(serializeConfig(config({ server: { api: "hono" } }))).not.toContain("imports");
  });

  it('keeps "graphql" where a project has it, last, and gives none to a project that does not', () => {
    const written = serializeConfig(
      config({ server: { graphql: "none", imports: "js", api: "hono" }, resources: [] }),
    );

    expect(Object.keys((JSON.parse(written) as { server: object }).server)).toEqual([
      "api",
      "out",
      "imports",
      "graphql",
    ]);
    // A word, kept as it was written. Which words there are is the
    // registry's to say, where the project is generated: a word it does not
    // know is read here like any other.
    expect(config(written).server.graphql).toBe("none");
    expect(config({ server: { api: "hono", graphql: "graph" } }).server.graphql).toBe("graph");
    // Never written for a project that did not say it: a default written
    // back would be a line in every config there is.
    expect(serializeConfig(config({ server: { api: "hono" } }))).not.toContain("graphql");
    expect(problems({ server: { graphql: true } })).toEqual([
      ["server.graphql", expect.stringContaining('"graphql"')],
    ]);
    expect(problems({ server: { graphql: "" } })).toEqual([
      ["server.graphql", expect.stringContaining('"graphql"')],
    ]);
  });

  it('keeps "mcp" where a project has it, after "graphql", and gives none to a project that does not', () => {
    const written = serializeConfig(
      config({ server: { mcp: "tools", graphql: "graph", api: "hono" }, resources: [] }),
    );

    expect(Object.keys((JSON.parse(written) as { server: object }).server)).toEqual([
      "api",
      "out",
      "graphql",
      "mcp",
    ]);
    // A word, kept as it was written, as "graphql" is: the registry says
    // which words there are, where the project is generated.
    expect(config(written).server.mcp).toBe("tools");
    expect(config({ server: { api: "hono", mcp: "none" } }).server.mcp).toBe("none");
    expect(serializeConfig(config({ server: { api: "hono" } }))).not.toContain("mcp");
    expect(problems({ server: { mcp: true } })).toEqual([
      ["server.mcp", expect.stringContaining('"mcp"')],
    ]);
    expect(problems({ server: { mcp: "" } })).toEqual([
      ["server.mcp", expect.stringContaining('"mcp"')],
    ]);
  });
});

describe("adding a resource", () => {
  const base = config({ resources: [{ schema: "schemas/task.json" }] });

  it("appends a new one", () => {
    expect(
      withResource(base, { schema: "schemas/product.json", key: "sku" }).resources.map(
        (entry) => entry.schema,
      ),
    ).toEqual(["schemas/task.json", "schemas/product.json"]);
  });

  it("replaces one that is already there, in place, instead of generating it twice", () => {
    expect(withResource(base, { schema: "schemas/task.json", key: "slug" }).resources).toEqual([
      { schema: "schemas/task.json", key: "slug" },
    ]);
  });

  // Every key of an entry, so that one added later is asked about here. The
  // plural is the folder and the table: dropped because a run that changed the
  // operations did not repeat it, it came out as a migration that drops the table.
  it("keeps every key the new entry does not state, and lets go of the ones it does", () => {
    const whole = {
      schema: "schemas/task.json",
      library: "json-schema",
      name: "Chore",
      key: "slug",
      plural: "Chores",
      label: "title",
      operations: ["list", "read"],
      access: { read: "anyone" },
      records: { read: "all" },
      moves: { done: "signed-in" },
      follow: true,
      wake: "never",
      layout: { list: ["title"] },
    };
    const held = config({ resources: [{ schema: "a.json" }, whole] });
    const again = (entry: object): unknown =>
      withResource(held, { schema: "schemas/task.json", ...entry }).resources[1];

    // All but the two that say which schema of a document an entry is: with
    // another of those it is another resource.
    expect([...Object.keys(whole), "select", "export"].sort()).toEqual([...RESOURCE_KEYS].sort());
    expect(held.resources[1]).toEqual(whole);
    expect(again({})).toEqual(whole);
    expect(again({ operations: ["list"] })).toEqual({ ...whole, operations: ["list"] });
    expect(again({ plural: "Tasks", label: "id" })).toEqual({
      ...whole,
      plural: "Tasks",
      label: "id",
    });
    // And the entry beside it is as it was.
    expect(withResource(held, { schema: "schemas/task.json", key: "id" }).resources[0]).toEqual({
      schema: "a.json",
    });
  });

  it("treats two schemas out of one document as two resources", () => {
    const books = withResource(config({}), { schema: "api.yaml", select: "Book" });

    expect(withResource(books, { schema: "api.yaml", select: "Author" }).resources).toHaveLength(2);
  });

  it("keeps everything else the config says, its $schema included", () => {
    const withSchema = config({ $schema: "https://example.com/schema.json", server: {} });

    expect(withResource(withSchema, { schema: "schemas/task.json" })).toEqual({
      ...withSchema,
      resources: [{ schema: "schemas/task.json" }],
    });
  });
});

describe("whether a list is followed, and whether a write wakes it, in the config", () => {
  const FOLLOW =
    '"follow" must be true or false: whether a caller may be sent each new record of the list as it is made.';
  const neither = (value: string): string =>
    `"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. ${value} is neither.`;
  const unfollowed = (follow: string): string =>
    `"wake" is said of a list that is followed, and this one is not: "follow" is ${follow}. Set "follow" to true beside it, or leave "wake" out.`;
  const entry = (more: object) => ({ resources: [{ schema: "a.json", ...more }] });

  it("reads both and writes them back, the wake after what it is said of", () => {
    const parsed = parse(
      entry({ layout: { list: ["title"] }, wake: "shows-writes", follow: true, key: "id" }),
    );

    expect(parsed.kind === "ok" ? parsed.value.resources[0] : undefined).toMatchObject({
      follow: true,
      wake: "shows-writes",
    });
    expect(
      parsed.kind === "ok"
        ? Object.keys(
            (
              JSON.parse(serializeConfig(parsed.value)) as Readonly<{
                resources: readonly object[];
              }>
            ).resources[0] ?? {},
          )
        : [],
    ).toEqual(["schema", "key", "follow", "wake", "layout"]);
    expect(
      parsed.kind === "ok" ? parseConfig(serializeConfig(parsed.value), "x") : undefined,
    ).toEqual(parsed);
  });

  it.each(["never", "shows-writes"])("takes %s beside a follow that is true", (wake) => {
    expect(problems(entry({ follow: true, wake }))).toEqual([]);
  });

  // Yes or no and nothing else. The words are a wake's: a key that is yes or no
  // beside some words is one formation's own reader of schemas has no field for.
  it.each(["yes", "shows-writes", "never", 1, null, []])(
    "refuses a follow that is neither yes nor no: %j",
    (follow) => {
      expect(problems(entry({ follow }))).toEqual([["resources.0.follow", FOLLOW]]);
    },
  );

  it.each([
    ["always", '"always"'],
    ["Never", '"Never"'],
    ["shows-writes ", '"shows-writes "'],
    ["", '""'],
    [true, "true"],
    [false, "false"],
    [null, "null"],
    [["never"], '["never"]'],
    [{ shows: "writes" }, '{"shows":"writes"}'],
  ])("refuses a wake that is neither of its two words, and names both: %j", (wake, said) => {
    expect(problems(entry({ follow: true, wake }))).toEqual([["resources.0.wake", neither(said)]]);
    // Whatever stands beside it: what is wrong is the word.
    expect(problems(entry({ wake }))).toEqual([["resources.0.wake", neither(said)]]);
  });

  it("refuses a wake of a list that is not followed, and says which of the two it is", () => {
    expect(problems(entry({ wake: "never" }))).toEqual([
      ["resources.0.wake", unfollowed("left out")],
    ]);
    expect(problems(entry({ follow: false, wake: "shows-writes" }))).toEqual([
      ["resources.0.wake", unfollowed("false")],
    ]);
    // Of the resource it is on, by its place in the list.
    expect(
      problems({
        resources: [
          { schema: "a.json", follow: true, wake: "never" },
          { schema: "b.json", wake: "never" },
        ],
      }),
    ).toEqual([["resources.1.wake", unfollowed("left out")]]);
    // Beside a follow that is itself refused, one thing is said, of the follow.
    expect(problems(entry({ follow: "yes", wake: "never" }))).toEqual([
      ["resources.0.follow", FOLLOW],
    ]);
  });

  it("keeps both when the resource is added again without them, and neither without the other", () => {
    const base = config(entry({ follow: true, wake: "shows-writes" }));

    // Lost to changing a key, a list that asked for the wake would keep to its turn,
    // or one held to its turn would be woken, and nothing in the run would say so.
    expect(withResource(base, { schema: "a.json", key: "slug" }).resources).toEqual([
      { schema: "a.json", key: "slug", follow: true, wake: "shows-writes" },
    ]);
    // An entry that says its own follow says all of it: a wake is not put beside a no.
    expect(withResource(base, { schema: "a.json", follow: false }).resources).toEqual([
      { schema: "a.json", follow: false },
    ]);
    expect(
      parse(JSON.parse(serializeConfig(withResource(base, { schema: "a.json", follow: false }))))
        .kind,
    ).toBe("ok");
  });
});

describe("templates", () => {
  it("lists every template with a status", () => {
    expect(templateIds).toEqual([
      "service",
      "rust-service",
      "spring-service",
      "fullstack",
      "rust-fullstack",
      "rust-fullstack-single",
    ]);
    expect(templateIds.map((id) => templates[id].status)).toEqual([
      "available",
      "available",
      "available",
      "available",
      "available",
      "available",
    ]);
  });

  it("has no file for AWS in the one template that says it has none", async () => {
    const paths = (await readTemplate("spring-service", { name: "x", cli: "*", api: "x" })).map(
      ({ path }) => path,
    );

    expect(paths.filter((path) => path.startsWith("deploy/")).length).toBeGreaterThan(5);
    expect(paths.filter((path) => /terraform|\/aws/.test(path))).toEqual([]);
    expect(await heldReadme("spring-service")).toMatch(
      /The files for AWS [^.]*are not built for Java yet\./,
    );
  });

  it("renders a template's files with the project's name and CLI range", async () => {
    const files = await readTemplate(
      "service",
      { name: "acme-api", cli: "^1.2.3", api: "Hono" },
      { api: "hono" },
    );
    const manifest = JSON.parse(
      files.find((file) => file.path === "package.json")?.content ?? "{}",
    ) as Readonly<{ name: string; devDependencies: Readonly<Record<string, string>> }>;

    expect(manifest.name).toBe("acme-api");
    expect(manifest.devDependencies["@formationjs/cli"]).toBe("^1.2.3");
    // Nothing is left unrendered anywhere in the template.
    expect(
      files.filter((file) => /\{\{\w+\}\}/.test(file.content)).map((file) => file.path),
    ).toEqual([]);
  });

  it("writes a variable into a .json file as JSON text, whatever the variable holds", async () => {
    // The values were pasted in as they came. A quote or a backslash in one
    // (`--cli file:C:\work\cli` is a Windows path) left a package.json that
    // did not parse, on which the merge of a layer's manifest then threw; and
    // a value shaped for it could close the string and add keys of its own.
    const hostile = {
      name: 'a"b\\c\n\t{{cli}}',
      cli: 'file:C:\\work\\cli", "scripts": { "postinstall": "x" }, "y": "',
      api: 'Ho"no',
    };
    const plain = { name: "x", cli: "*", api: "Hono" };
    const manifestOf = async (variables: typeof plain, api: string): Promise<unknown> =>
      JSON.parse(
        (await readTemplate("service", variables, { api })).find(
          (file) => file.path === "package.json",
        )?.content ?? "",
      ) as unknown;
    const rendered = await Promise.all(
      (templates.service.options.api ?? []).map(async (api) => ({
        files: await readTemplate("service", hostile, { api }),
        manifest: (await manifestOf(hostile, api)) as Readonly<{
          name: string;
          scripts: Readonly<Record<string, string>>;
          devDependencies: Readonly<Record<string, string>>;
        }>,
        expected: (await manifestOf(plain, api)) as Readonly<{
          scripts: Readonly<Record<string, string>>;
        }>,
      })),
    );

    expect(rendered.length).toBeGreaterThan(0);
    rendered.forEach(({ files, manifest, expected }) => {
      // Every .json file in the template still parses.
      expect(
        files
          .filter((file) => file.path.endsWith(".json"))
          .filter((file) => {
            try {
              JSON.parse(file.content);
              return false;
            } catch {
              return true;
            }
          })
          .map((file) => file.path),
      ).toEqual([]);
      // The values arrive whole, as values, and nowhere else.
      expect(manifest.name).toBe(hostile.name);
      expect(manifest.devDependencies["@formationjs/cli"]).toBe(hostile.cli);
      expect(Object.keys(manifest)).toEqual(Object.keys(expected));
      expect(manifest.scripts).toEqual(expected.scripts);
    });
  });

  it("ships the ignore file under a name npm will not drop, and writes it under its real one", async () => {
    const paths = (
      await readTemplate("service", { name: "x", cli: "*", api: "Hono" }, { api: "hono" })
    ).map((file) => file.path);

    expect(paths).toContain(".gitignore");
    expect(paths).not.toContain("_gitignore");
  });

  // Git on Windows checks a text file out with CRLF unless the repository says
  // otherwise. The first commit of a created project there warned once for
  // each of its 170 files, and a fresh clone's generated files, which formation
  // writes with line feeds, were all written again at the next sync.
  it("says, in every project, that its text files keep a line feed on every machine", async () => {
    const each = await Promise.all(
      templateIds.map(
        async (id) =>
          [
            id,
            (await readTemplate(id, { name: "x", cli: "*", api: "Hono" })).find(
              (file) => file.path === ".gitattributes",
            )?.content ?? "",
          ] as const,
      ),
    );

    expect(each.length).toBeGreaterThan(0);
    each.forEach(([id, content]) => {
      expect([
        id,
        content.split("\n").filter((line) => !line.startsWith("#") && line !== ""),
      ]).toEqual([
        id,
        [
          "* text=auto eol=lf",
          // The Gradle Wrapper's two: cmd.exe reads a batch file with CRLF, and a jar is no text.
          ...(id === "spring-service" ? ["*.bat text eol=crlf", "*.jar binary"] : []),
        ],
      ]);
    });
  });

  it("writes every name that begins with an underscore under a dot, folders included", async () => {
    const files = await readTemplate(
      "service",
      { name: "x", cli: "*", api: "Hono" },
      { api: "hono" },
    );
    const paths = files.map((file) => file.path);

    // A workflow is only one where GitHub looks for it, and an ignore file
    // only under the name Docker reads.
    expect(paths).toEqual(
      expect.arrayContaining([
        ".dockerignore",
        ".github/workflows/ci.yml",
        "Dockerfile",
        "compose.yaml",
      ]),
    );
    expect(
      paths.filter((path) => path.split("/").some((segment) => segment.startsWith("_"))),
    ).toEqual([]);
  });

  it("leaves a workflow's own braces alone: only the template's three variables are filled in", async () => {
    const files = await readTemplate(
      "service",
      { name: "x", cli: "*", api: "Hono" },
      { api: "hono" },
    );
    const workflow = files.find((file) => file.path === ".github/workflows/ci.yml")?.content ?? "";

    expect(workflow).toContain("group: ci-${{ github.ref }}");
  });

  // A tag on an action is a name its owner can point at other code tomorrow,
  // and a workflow that runs `@v4` runs whatever that is on the day, with the
  // repository's token. A commit cannot be pointed anywhere else. So every
  // action a created project's workflow runs, and every one this
  // repository's own workflows run, is named by its commit, in full, with
  // the release beside it for whoever moves it next.
  it("runs no action in a workflow by a name that can be moved: each is a whole commit", async () => {
    const created = await Promise.all(
      templateIds.map(async (id) =>
        (await readTemplate(id, { name: "x", cli: "*", api: "Hono" }))
          .filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file.path))
          .map((file) => [`${id}: ${file.path}`, file.content] as const),
      ),
    );
    const folder = new URL("../../../.github/workflows/", import.meta.url);
    const own = (await readdir(folder))
      .filter((name) => /\.ya?ml$/.test(name))
      .map((name) => [`this repository: ${name}`, name] as const);
    const read = await Promise.all(
      own.map(
        async ([where, name]) => [where, await readFile(new URL(name, folder), "utf8")] as const,
      ),
    );
    const workflows = [...created.flat(), ...read];

    // Every one of those has one, and this repository has its two.
    expect(created.every((of) => of.length > 0)).toBe(true);
    expect(own.length).toBeGreaterThanOrEqual(2);
    workflows.forEach(([where, text]) => {
      expect(actionsOf(text).length, where).toBeGreaterThan(0);
      expect(
        actionsOf(text).filter((used) => !PINNED.test(used)),
        where,
      ).toEqual([]);
    });
  });

  // What a project is made of is fetched from three places, and somewhere
  // that may not use them has to be able to say where else without rewriting
  // the files. So each is named once, where a build or a deploy can replace
  // it. That a build with another image works is not shown here: the
  // clean-room journeys build the image as it is.
  // GovCloud is another AWS, and the first thing that breaks there is a name
  // written the way the commercial regions spell it. Terraform's own tests
  // (tests/safe.tftest.hcl, run in CI) hold what the files work out. This
  // holds that nothing in them has it written in.
  it("writes no name the way only the commercial regions spell it, in its Terraform", async () => {
    const files = await readTemplate(
      "service",
      { name: "x", cli: "*", api: "Hono" },
      { api: "hono" },
    );
    const terraform = files.filter(
      (file) => file.path.startsWith("deploy/terraform/aws/") && file.path.endsWith(".tf"),
    );
    const of = (name: string): string =>
      terraform.find((file) => file.path.endsWith(`/${name}`))?.content ?? "";

    expect(terraform.length).toBeGreaterThan(5);
    terraform.forEach((file) => expect(file.content).not.toContain("arn:aws:"));
    expect(of("versions.tf")).toContain('data "aws_partition" "current" {}');
    expect(
      of("cluster.tf").split("arn:${data.aws_partition.current.partition}:iam::aws:policy/"),
    ).toHaveLength(3);
    // One host for the commercial regions, and one, named after the western
    // region, for both of GovCloud's.
    expect(of("kubernetes.tf")).toContain('aws        = "truststore.pki.rds.amazonaws.com"');
    expect(of("kubernetes.tf")).toContain(
      'aws-us-gov = "truststore.pki.us-gov-west-1.rds.amazonaws.com"',
    );
    // The host is never written into the address itself.
    expect(of("kubernetes.tf")).toContain(
      'url = "https://${local.truststore}/${var.region}/${var.region}-bundle.pem"',
    );
  });

  describe("where what it is made of comes from", () => {
    const variables = { name: "x", cli: "*", api: "Hono" };
    const reading = async (id: TemplateId): Promise<(path: string) => string> => {
      // A web framework is chosen where the template offers the choice, which
      // the ones over the Rust service do not.
      const files = await readTemplate(
        id,
        variables,
        templates[id].options.api === undefined ? {} : { api: "hono" },
      );

      return (path) => files.find((file) => file.path === path)?.content ?? "";
    };
    const stages = (dockerfile: string): readonly string[] =>
      dockerfile.split("\n").filter((line) => line.startsWith("FROM "));

    it("starts every stage of the Node image from one line, which a build can replace", async () => {
      const dockerfile = (await reading("service"))("Dockerfile");

      // Docker Hub's when nothing is said, by its tag and by its digest: the
      // tag for whoever reads the line, and the digest for what is built on.
      expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:\d+-slim@sha256:[0-9a-f]{64}$/m);
      // And by nothing else. A version said apart from the image would be
      // an argument that, beside a digest, changes nothing that is built.
      expect(dockerfile).not.toMatch(/^ARG \w*VERSION\b/m);
      expect(stages(dockerfile)).toEqual([
        "FROM ${NODE_IMAGE} AS build",
        "FROM ${NODE_IMAGE} AS dependencies",
        "FROM ${NODE_IMAGE}",
      ]);
      // The whole app is built by the same file.
      expect((await reading("fullstack"))("Dockerfile")).toBe(dockerfile);
    });

    it("reads where packages come from, in both stages that install them", async () => {
      const dockerfile = (await reading("service"))("Dockerfile");

      expect(dockerfile.split("COPY package.json package-lock.json* .npmrc* ./\n")).toHaveLength(3);
    });

    it("names what the Rust image is built with and what it runs on, each once", async () => {
      const dockerfile = (await reading("rust-service"))("Dockerfile");

      expect(dockerfile).toMatch(/^ARG RUST_IMAGE=rust:1-slim@sha256:[0-9a-f]{64}$/m);
      expect(dockerfile).toMatch(/^ARG RUNTIME_IMAGE=debian:stable-slim@sha256:[0-9a-f]{64}$/m);
      expect(dockerfile).not.toMatch(/^ARG \w*VERSION\b/m);
      expect(stages(dockerfile)).toEqual(["FROM ${RUST_IMAGE} AS build", "FROM ${RUNTIME_IMAGE}"]);
    });

    // The Rust image copies the whole of what it is sent and compiles it
    // (`COPY . .`), so whatever is sent is what a change to rebuilds it. With
    // `compose.yaml` among it, changing a port there compiled the service
    // again, minutes of it, to make the image it already had: the clean-room
    // journey changes two ports before `docker compose up --build`, and built
    // the image three times where two of them differ.
    it.each<TemplateId>(["rust-service", "rust-fullstack"])(
      "keeps compose.yaml out of what the %s image is built from, since it copies all it is sent",
      async (template) => {
        const of = await reading(template);

        expect(of("Dockerfile")).toContain("\nCOPY . .\n");
        expect(of(".dockerignore")).toMatch(/^compose\.yaml$/m);
      },
    );

    // The Rust project with an app is two images. The service's is the Rust
    // template's own file, and the one that serves the app starts from the
    // line the Node templates start from, so a registry of somebody's own is
    // said the same way for it as for them.
    it("builds what serves a Rust project's app from the Node line, in an image of its own", async () => {
      const of = await reading("rust-fullstack");
      const dockerfile = of("web/Dockerfile");

      expect(of("Dockerfile")).toBe((await reading("rust-service"))("Dockerfile"));
      expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:\d+-slim@sha256:[0-9a-f]{64}$/m);
      expect(dockerfile).not.toMatch(/^ARG \w*VERSION\b/m);
      expect(stages(dockerfile)).toEqual(["FROM ${NODE_IMAGE} AS build", "FROM ${NODE_IMAGE}"]);
      // The same image as the TypeScript templates build on, to the digest.
      expect(/^ARG NODE_IMAGE=\S+$/m.exec(dockerfile)?.[0]).toBe(
        /^ARG NODE_IMAGE=\S+$/m.exec((await reading("service"))("Dockerfile"))?.[0],
      );
      // Where packages come from is read by the one stage that installs them.
      expect(dockerfile.split("COPY package.json package-lock.json* .npmrc* ./\n")).toHaveLength(2);
      // What runs is the one program, as somebody who is not root.
      expect(dockerfile).toContain("\nUSER 1000\n");
      expect(dockerfile).toContain('\nCMD ["node", "dist/web-server.js"]\n');
      // And neither image's build is sent the other half of the project.
      expect(of(".dockerignore")).toMatch(/^web\/$/m);
    });

    it("lets the Postgres beside it be fetched from somewhere else, and is Postgres 18 if not", async () => {
      const each = await Promise.all(templateIds.map(async (id) => await reading(id)));

      each.forEach((of) => {
        expect(of("compose.yaml")).toContain("    image: ${POSTGRES_IMAGE:-postgres:18}\n");
        // A cluster's is renamed by its overlay, which says how.
        expect(of("deploy/kubernetes/local/postgres.yaml")).toContain("image: postgres:18\n");
        expect(of("deploy/kubernetes/local/kustomization.yaml")).toContain(
          "  # - name: postgres\n  #   newName: registry.example.com/postgres\n",
        );
      });
    });

    it("writes a list of what is installed, and keeps one with every run of CI", async () => {
      const of = await reading("service");
      const manifest = JSON.parse(of("package.json")) as {
        scripts: Readonly<Record<string, string>>;
      };
      const workflow = of(".github/workflows/ci.yml");

      // npm's own command: nothing is installed to write the list.
      expect(manifest.scripts["sbom"]).toBe("npm sbom --sbom-format cyclonedx");
      // `--silent`, or npm's own two lines about the script are the file's first two.
      expect(workflow).toContain("run: npm run --silent sbom > sbom.cdx.json\n");
      expect(workflow).toContain("          path: sbom.cdx.json\n");
      // After the install it is a list of, and in the job that did it.
      expect(workflow.indexOf("- run: npm ci")).toBeLessThan(
        workflow.indexOf("npm run --silent sbom"),
      );
      expect(workflow.indexOf("npm run --silent sbom")).toBeLessThan(
        workflow.indexOf("\n  image:"),
      );
    });
  });

  it("names one Node line in the image and in the workflow, and one the package accepts", async () => {
    const files = await readTemplate(
      "service",
      { name: "x", cli: "*", api: "Hono" },
      { api: "hono" },
    );
    const content = (path: string): string =>
      files.find((file) => file.path === path)?.content ?? "";
    // The line is the tag's: the image is named whole, with its digest, and
    // no argument says the version apart from it.
    const image = /^ARG NODE_IMAGE=node:(\d+)-slim@sha256:[0-9a-f]{64}$/m.exec(
      content("Dockerfile"),
    )?.[1];
    const workflow = /^ +node-version: (\d+)$/m.exec(content(".github/workflows/ci.yml"))?.[1];
    const least = /"node": ">=(\d+)/.exec(content("package.json"))?.[1];

    expect(image).toBeDefined();
    expect(workflow).toBe(image);
    // The three are kept in step by hand, so the one thing a test can hold
    // them to is that they do not contradict each other.
    expect(Number(image)).toBeGreaterThanOrEqual(Number(least));
  });

  it("holds the skeleton only: no resource, no route, no table", async () => {
    const paths = (
      await readTemplate("service", { name: "x", cli: "*", api: "Hono" }, { api: "hono" })
    ).map((file) => file.path);

    // What follows from a schema is generated, in a new project as in an
    // existing one. A template that carried a copy would be a second source.
    expect(paths.filter((path) => path.startsWith("src/resources/"))).toEqual([]);
    expect(paths).not.toContain("src/app.ts");
    expect(paths).not.toContain("formation.config.json");
  });

  it("names a starter schema that the template really ships", async () => {
    const paths = (
      await readTemplate("service", { name: "x", cli: "*", api: "Hono" }, { api: "hono" })
    ).map((file) => file.path);

    expect(templates.service.config.resources.map((entry) => entry.schema)).toEqual(
      templates.service.config.resources
        .map((entry) => entry.schema)
        .filter((schema) => paths.includes(schema)),
    );
  });

  describe("options", () => {
    type Manifest = Readonly<{
      name: string;
      dependencies: Readonly<Record<string, string>>;
      devDependencies: Readonly<Record<string, string>>;
    }>;

    const layered = async (api: string) => {
      const files = await readTemplate("service", { name: "x", cli: "*", api }, { api });
      const contentOf = (path: string): string =>
        files.find((file) => file.path === path)?.content ?? "";

      return {
        paths: files.map((file) => file.path),
        contentOf,
        manifest: JSON.parse(contentOf("package.json")) as Manifest,
      };
    };

    it("takes the first choice of every option that was not asked for", () => {
      expect(chooseOptions(templates.service, {})).toEqual({
        kind: "chosen",
        choices: { api: "hono", auth: "none" },
      });
      expect(chooseOptions(templates.service, { api: "express" })).toEqual({
        kind: "chosen",
        choices: { api: "express", auth: "none" },
      });
      expect(chooseOptions(templates.service, { auth: "oidc" })).toEqual({
        kind: "chosen",
        choices: { api: "hono", auth: "oidc" },
      });
    });

    it("refuses a choice the template has no layer for, and says what it has", () => {
      expect(chooseOptions(templates.service, { api: "koa" })).toEqual({
        kind: "not-offered",
        option: "api",
        value: "koa",
        offered: ["hono", "express", "fastify"],
      });
      // A template that leaves nothing open does not quietly ignore the request.
      expect(chooseOptions(templates["rust-service"], { api: "hono" })).toMatchObject({
        kind: "not-offered",
        offered: [],
      });
    });

    it("writes the choice into the project's config, where sync will read it", () => {
      expect(configFor(templates.service, { api: "express" }).server).toMatchObject({
        api: "express",
        db: "postgres",
      });
    });

    it("lays a choice's files over the base, the same paths for every choice", async () => {
      const hono = await layered("hono");
      const express = await layered("express");
      const fastify = await layered("fastify");

      expect(express.paths).toEqual(hono.paths);
      expect(fastify.paths).toEqual(hono.paths);
      expect(hono.contentOf("src/listen.ts")).toContain('from "@hono/node-server"');
      expect(express.contentOf("src/listen.ts")).toContain('from "express"');
      expect(fastify.contentOf("src/listen.ts")).toContain('from "fastify"');
      // Everything that is not about the choice is one file, shared. The README
      // differs only in the name it was rendered with.
      expect(hono.paths.filter((path) => hono.contentOf(path) !== express.contentOf(path))).toEqual(
        ["README.md", "package.json", "src/listen.ts"],
      );
      expect(hono.paths.filter((path) => hono.contentOf(path) !== fastify.contentOf(path))).toEqual(
        ["README.md", "package.json", "src/listen.ts"],
      );
    });

    it("has the Fastify project listen on every address, which Fastify does not do unasked", async () => {
      // Told only a port, Fastify listens on localhost alone, and a server in
      // a container is then one nothing outside the container can reach. The
      // clean-room check runs the image and asks it from outside; this is the
      // line that makes that pass. `HOST` names another address, and where
      // nobody set it this is the one.
      expect((await layered("fastify")).contentOf("src/listen.ts")).toContain(
        'await app.listen({ port: serving.port, host: serving.host ?? "0.0.0.0" });',
      );
    });

    it("merges a choice's dependencies into the manifest instead of replacing it", async () => {
      const hono = (await layered("hono")).manifest;
      const express = (await layered("express")).manifest;

      expect(Object.keys(hono.dependencies)).toEqual([
        "@electric-sql/pglite",
        "@hono/node-server",
        "hono",
        "pg",
        "zod",
      ]);
      expect(Object.keys(express.dependencies)).toEqual([
        "@electric-sql/pglite",
        "express",
        "pg",
        "zod",
      ]);
      expect(express.devDependencies["@types/express"]).toBeDefined();
      expect(Object.keys((await layered("fastify")).manifest.dependencies)).toEqual([
        "@electric-sql/pglite",
        "fastify",
        "pg",
        "zod",
      ]);
      // What the base says and the layer does not is kept as the base has it.
      expect(express.name).toBe("x");
      expect(express.devDependencies["vitest"]).toBe(hono.devDependencies["vitest"]);
    });

    it("has a layer on disk for every choice it offers", async () => {
      const offered = templateIds.flatMap((id) =>
        (templates[id].options.api ?? []).map((api) => ({ id, api })),
      );
      const found = await Promise.all(
        offered.map(({ id, api }) =>
          readTemplate(id, { name: "x", cli: "*", api }, { api }).then(
            (files) => files.some((file) => file.path === "src/listen.ts"),
            () => false,
          ),
        ),
      );

      expect(found).toEqual(offered.map(() => true));
    });
  });
});

describe("a project's name as a cluster takes it", () => {
  it("is the name where the name is already a DNS label", () => {
    expect(slugOf("my-api")).toBe("my-api");
    expect(slugOf("shop2")).toBe("shop2");
  });

  it("keeps a scope as a prefix, so two projects that differ by scope do not share a name", () => {
    expect(slugOf("@acme/shop")).toBe("acme-shop");
    expect(slugOf("@other/shop")).toBe("other-shop");
  });

  it("has a hyphen where a crate has an underscore, and one where a package has a dot", () => {
    expect(slugOf("my_api")).toBe("my-api");
    expect(slugOf("api.v2")).toBe("api-v2");
    expect(slugOf("a__b..c")).toBe("a-b-c");
  });

  it("begins with a letter and ends with a letter or a digit, whatever the name did", () => {
    expect(slugOf("3d-api")).toBe("app-3d-api");
    expect(slugOf("-api-")).toBe("api");
    expect(slugOf("API")).toBe("api");
  });

  it("leaves room for the longest label a cluster makes of it within a label's 63 characters", () => {
    const long = slugOf(`${"a".repeat(SLUG_LENGTH - 1)}-${"b".repeat(30)}`);

    // Cut, and not left ending on the hyphen the cut landed after.
    expect(long).toBe("a".repeat(SLUG_LENGTH - 1));
    expect(slugOf("a".repeat(80))).toHaveLength(SLUG_LENGTH);
    // What a cluster labels the pods of the local overlay's StatefulSet
    // with: its name, a hyphen, and a hash of ten characters at most.
    expect(`${slugOf("a".repeat(80))}-postgres-${"0".repeat(10)}`.length).toBeLessThanOrEqual(63);
  });

  it("is written wherever a template asks for it", async () => {
    const files = await readFrom(
      builtIn("service").root,
      {
        name: "@acme/shop",
        cli: "*",
        api: "Hono",
        ui: "",
        crate: "x",
        package: "x",
        slug: slugOf("@acme/shop"),
      },
      { api: "hono" },
    );
    const api =
      files.kind === "ok"
        ? (files.value.find((file) => file.path === "deploy/kubernetes/base/api.yaml")?.content ??
          "")
        : "";

    expect(api).toContain('name: "acme-shop"');
    expect(api).not.toContain("{{");
    expect(api).not.toContain("@acme");
  });
});

describe("who may do what, in the config", () => {
  const rules = { read: "signed-in", write: ["maintainer"] };

  it("reads a way of identifying callers and a resource's rules, and writes them back", () => {
    const written = JSON.stringify({
      server: { api: "express", auth: "oidc" },
      resources: [{ schema: "schemas/task.json", access: rules }],
    });
    const parsed = parseConfig(written, "formation.config.json");

    expect(parsed.kind === "ok" ? parsed.value.server.auth : undefined).toBe("oidc");
    expect(parsed.kind === "ok" ? parsed.value.resources[0]?.access : undefined).toEqual(rules);
    expect(
      parsed.kind === "ok" ? parseConfig(serializeConfig(parsed.value), "x") : undefined,
    ).toEqual(parsed);
  });

  it("refuses rules that are not an object, and leaves what a rule may say to whoever generates", () => {
    expect(problems({ resources: [{ schema: "a.json", access: ["maintainer"] }] })).toEqual([
      [
        "resources.0.access",
        '"access" must be an object of rules, such as { "read": "signed-in", "write": ["maintainer"] }.',
      ],
    ]);
    // Not this file's to judge, like the names in "operations".
    expect(problems({ resources: [{ schema: "a.json", access: { reed: 7 } }] })).toEqual([]);
  });

  it("reads which records a caller is given beside who may ask, and writes it back after it", () => {
    const records = { read: "members", write: "author" };
    const written = JSON.stringify({
      server: { api: "express", auth: "oidc" },
      resources: [{ records, schema: "schemas/message.json", access: rules }],
    });
    const parsed = parseConfig(written, "formation.config.json");

    expect(parsed.kind === "ok" ? parsed.value.resources[0]?.records : undefined).toEqual(records);
    // In the one order every config is written in, whatever order it was read in.
    expect(
      parsed.kind === "ok"
        ? Object.keys(
            (
              JSON.parse(serializeConfig(parsed.value)) as Readonly<{
                resources: readonly object[];
              }>
            ).resources[0] ?? {},
          )
        : [],
    ).toEqual(["schema", "access", "records"]);
    expect(
      parsed.kind === "ok" ? parseConfig(serializeConfig(parsed.value), "x") : undefined,
    ).toEqual(parsed);
  });

  it("refuses record rules that are not an object, and leaves what one may name to whoever generates", () => {
    expect(problems({ resources: [{ schema: "a.json", records: "all" }] })).toEqual([
      [
        "resources.0.records",
        '"records" must be an object of rules, such as { "read": "members", "write": "author" }.',
      ],
    ]);
    // A field is the schema's to have, and this file does not open one.
    expect(problems({ resources: [{ schema: "a.json", records: { reed: 7 } }] })).toEqual([]);
  });

  it("keeps a resource's record rules when it is added again without any", () => {
    const records = { read: "members", write: "members" };
    const base = config({
      resources: [{ schema: "schemas/thread.json", access: rules, records }],
    });

    // Lost to changing a key, every record would be every caller's again,
    // and nothing in the run would say so.
    expect(withResource(base, { schema: "schemas/thread.json", key: "slug" }).resources).toEqual([
      { schema: "schemas/thread.json", key: "slug", access: rules, records },
    ]);
    expect(
      withResource(base, { schema: "schemas/thread.json", records: { read: "all" } }).resources,
    ).toEqual([{ schema: "schemas/thread.json", access: rules, records: { read: "all" } }]);
  });

  it("reads who may move a record after which records a caller is given, and writes it back there", () => {
    const moves = { approved: ["approver"], rejected: "signed-in" };
    const records = { read: "all", write: "claimants" };
    const written = JSON.stringify({
      server: { api: "express", auth: "oidc" },
      resources: [{ moves, records, schema: "schemas/claim.json", access: rules }],
    });
    const parsed = parseConfig(written, "formation.config.json");

    expect(parsed.kind === "ok" ? parsed.value.resources[0]?.moves : undefined).toEqual(moves);
    expect(
      parsed.kind === "ok"
        ? Object.keys(
            (
              JSON.parse(serializeConfig(parsed.value)) as Readonly<{
                resources: readonly object[];
              }>
            ).resources[0] ?? {},
          )
        : [],
    ).toEqual(["schema", "access", "records", "moves"]);
    expect(
      parsed.kind === "ok" ? parseConfig(serializeConfig(parsed.value), "x") : undefined,
    ).toEqual(parsed);
  });

  it("keeps a word every object has as a word a grant is stated for", () => {
    // The words are an author's, and `__proto__` is one they may write. Read
    // as JSON it is a key like any other, and it has to come out as one.
    const written =
      '{"resources":[{"schema":"a.json","moves":{"__proto__":["approver"],"constructor":"signed-in"}}]}';
    const parsed = parseConfig(written, "formation.config.json");
    const moves = parsed.kind === "ok" ? (parsed.value.resources[0]?.moves ?? {}) : {};

    expect(Object.keys(moves)).toEqual(["__proto__", "constructor"]);
    expect(parsed.kind === "ok" ? serializeConfig(parsed.value) : "").toContain(
      '"__proto__": [\n          "approver"\n        ]',
    );
  });

  it("refuses grants on moves that are not an object, and leaves what a word may be to whoever generates", () => {
    expect(problems({ resources: [{ schema: "a.json", moves: ["approver"] }] })).toEqual([
      [
        "resources.0.moves",
        '"moves" must be an object of grants by the word a record is moved to, such as { "approved": ["approver"] }.',
      ],
    ]);
    expect(problems({ resources: [{ schema: "a.json", moves: "approver" }] })).toHaveLength(1);
    // A word is the schema's to have, and this file does not open one.
    expect(problems({ resources: [{ schema: "a.json", moves: { nowhere: 7 } }] })).toEqual([]);
  });

  it("keeps a resource's grants on moves when it is added again without any", () => {
    const moves = { approved: ["approver"] };
    const base = config({
      resources: [{ schema: "schemas/claim.json", access: rules, moves }],
    });

    // Lost to changing a key, whoever may update a claim could approve it,
    // and nothing in the run would say so.
    expect(withResource(base, { schema: "schemas/claim.json", key: "slug" }).resources).toEqual([
      { schema: "schemas/claim.json", key: "slug", access: rules, moves },
    ]);
    expect(
      withResource(base, { schema: "schemas/claim.json", moves: { approved: "signed-in" } })
        .resources,
    ).toEqual([{ schema: "schemas/claim.json", access: rules, moves: { approved: "signed-in" } }]);
  });

  it("says a project identifies its callers only when it names a way that has callers", () => {
    expect(identifiesCallers(config({ server: { auth: "oidc" } }))).toBe(true);
    expect(identifiesCallers(config({ server: { auth: "none" } }))).toBe(false);
    expect(identifiesCallers(config({ server: {} }))).toBe(false);
  });

  it("keeps a resource's rules when it is added again without any", () => {
    const base = config({ resources: [{ schema: "schemas/task.json", access: rules }] });

    // Adding a schema again changes its options. Who may delete it is not one
    // a flag can state, and must not be lost to changing the key.
    expect(withResource(base, { schema: "schemas/task.json", key: "slug" }).resources).toEqual([
      { schema: "schemas/task.json", key: "slug", access: rules },
    ]);
    expect(
      withResource(base, { schema: "schemas/task.json", access: { read: "anyone" } }).resources,
    ).toEqual([{ schema: "schemas/task.json", access: { read: "anyone" } }]);
  });

  it("writes the starter rules into resources that state none, where callers are identified", () => {
    const identified = config({
      server: { auth: "oidc" },
      resources: [{ schema: "a.json" }, { schema: "b.json", access: rules }],
    });

    expect(withStarterAccess(identified).resources).toEqual([
      { schema: "a.json", access: STARTER_ACCESS },
      { schema: "b.json", access: rules },
    ]);
  });

  it("writes them into only the resources it is told to, where it is told", () => {
    const identified = config({
      server: { auth: "oidc" },
      resources: [{ schema: "a.json" }, { schema: "b.json" }],
    });

    // What adding a resource does: the one added, and not one somebody left bare.
    expect(withStarterAccess(identified, (entry) => entry.schema === "b.json").resources).toEqual([
      { schema: "a.json" },
      { schema: "b.json", access: STARTER_ACCESS },
    ]);
  });

  it("writes no rules where nothing would enforce them", () => {
    const open = config({ server: { auth: "none" }, resources: [{ schema: "a.json" }] });

    expect(withStarterAccess(open)).toBe(open);
  });

  it("gives a template's starter resources the starter rules when a project is created to identify callers", () => {
    expect(configFor(templates.service, { api: "express", auth: "oidc" }).resources).toEqual([
      { schema: "schemas/task.json", access: STARTER_ACCESS },
    ]);
    expect(configFor(templates.service, { api: "express", auth: "none" }).resources).toEqual([
      { schema: "schemas/task.json" },
    ]);
  });

  it("says in the template's own config that its routes are open", () => {
    // Said, and not left out: an open project has a line that says so.
    expect(templates.service.config.server.auth).toBe("none");
    expect(templates.service.options.auth).toEqual(["none", "oidc", "client-certificate"]);
  });
});

// What `readTemplate` makes of a list of things to lay a template over is
// held with directories made for it (`load-template.test.ts`). This is the
// other half: that the templates and parts that ship are what the list says,
// and that each part keeps to what lets it be laid under more than one
// template.
describe("what this package's templates are put together from", () => {
  const variables = {
    name: "depot",
    cli: "*",
    api: "Hono",
    ui: "MUI",
    crate: "depot",
    package: "depot",
    slug: "depot",
  };
  const AUTH = ["none", "oidc", "client-certificate"] as const;

  const below = (id: TemplateId) => builtIn(id).below ?? [];

  const part = (id: PartId) => {
    const found = templateIds
      .flatMap((template) => below(template))
      .find((base) => base.name === `the ${id} part`);

    if (found === undefined) throw new Error(`No template is laid over the ${id} part.`);
    return found;
  };

  /** Every file under a directory, by its path from there. */
  const filesIn = async (root: string, prefix = ""): Promise<readonly string[]> =>
    (
      await Promise.all(
        (await readdir(join(root, prefix), { withFileTypes: true })).map((entry) =>
          entry.isDirectory()
            ? filesIn(root, `${prefix}${entry.name}/`)
            : Promise.resolve([`${prefix}${entry.name}`]),
        ),
      )
    )
      .flat()
      .sort();

  /** One directory's files for a set of choices, read as a template's are, by path. */
  const read = async (
    root: string,
    choices: TemplateChoices,
    under: readonly TemplateBase[] = [],
  ): Promise<Readonly<Record<string, string>>> => {
    const outcome = await readFrom(root, variables, choices, under);

    if (outcome.kind === "failed") {
      throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
    }
    return Object.fromEntries(outcome.value.map((file) => [file.path, file.content]));
  };

  /** One file of a part as it is kept: the layer it is in, and where it goes in a project. */
  type Kept = Readonly<{ layer: string; path: string; content: string }>;

  /**
   * Every file a part holds, in its base and in every layer of every option.
   * Read off the disk and not through a set of choices, so that what is said
   * of a part is said of all of it: a layer for a choice nobody thought to
   * read is where a file that breaks a rule would otherwise sit unseen.
   */
  const everyFile = async (id: PartId): Promise<readonly Kept[]> =>
    Promise.all(
      (await filesIn(part(id).root)).map(async (file) => {
        const layer = /^(?:base|[^/]+\/[^/]+)(?=\/)/.exec(file)?.[0] ?? "";

        return {
          layer,
          path: file.slice(layer.length + 1),
          content: await readFile(join(part(id).root, file), "utf8"),
        };
      }),
    );

  /** Every way the options of one of our templates combine. */
  const combinationsOf = (id: TemplateId): readonly TemplateChoices[] =>
    templateOptionNames.reduce<readonly TemplateChoices[]>(
      (sets, option) =>
        (templates[id].options[option] ?? []).length === 0
          ? sets
          : sets.flatMap((set) =>
              (templates[id].options[option] ?? []).map((choice) => ({ ...set, [option]: choice })),
            ),
      [{}],
    );

  const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

  it("lays the whole app over the service, then the app, what serves it, and the way in to it", () => {
    // The order is who wins where two have a file, so it is pinned: the
    // service first, since each of the others replaces files of it.
    expect(below("fullstack").map((base) => [base.name, base.under])).toEqual([
      ["the service template", undefined],
      ["the web-app part", undefined],
      ["the web-front part", undefined],
      ["the web-door part", undefined],
    ]);
    expect(below("fullstack")[0]?.root).toBe(builtIn("service").root);
    // The two that hold all of their own files say so by having no list.
    expect(builtIn("service").below).toBeUndefined();
    expect(builtIn("rust-service").below).toBeUndefined();
  });

  it("lays the Rust whole app over the Rust service, with the app and what serves it in a folder of their own", () => {
    // The crate keeps the root, so the two parts that are a Node package are
    // placed beside it. The way in is `deploy/`, which is the project's and
    // not either half's, and is not placed.
    expect(below("rust-fullstack").map((base) => [base.name, base.under])).toEqual([
      ["the rust-service template", undefined],
      ["the web-app part", "web"],
      ["the web-front part", "web"],
      ["the web-door part", undefined],
    ]);
    expect(below("rust-fullstack")[0]?.root).toBe(builtIn("rust-service").root);
  });

  it("lays a template only over one that stands on nothing itself", () => {
    // What is under a template is read as its own directory and no further,
    // so one that is laid over something would come without what is under it.
    const stoodOn = templateIds.filter((id) =>
      templateIds.some((other) => below(other).some((base) => base.root === builtIn(id).root)),
    );

    expect(stoodOn).toEqual(["service", "rust-service"]);
    expect(stoodOn.filter((id) => below(id).length > 0)).toEqual([]);
  });

  it("has every part there is under some template, and a base on disk for each", async () => {
    // A part nothing is laid over is files nothing creates, tests or checks.
    expect(partIds.map((id) => part(id).name)).toEqual(partIds.map((id) => `the ${id} part`));
    expect(Object.keys(parts)).toEqual(["web-app", "web-front", "web-door"]);

    const held = await Promise.all(partIds.map((id) => filesIn(part(id).root)));

    held.forEach((files) => {
      expect(files.some((path) => path.startsWith("base/"))).toBe(true);
      // Laid out as a template is, and holding nothing else: a file beside
      // `base` and the options' directories is a file no project gets.
      expect(files.filter((path) => !/^(base|api|auth|ui|tests)\//.test(path))).toEqual([]);
    });
  });

  it("has a layer in a part only for a choice that a template laid over the part offers", async () => {
    // A layer for a choice nobody offers (`auth/oidcc`, misspelt) is read by
    // nobody and refused by nobody. A template in a directory is held to its
    // manifest for exactly this (`load-template.ts`), and a part has no
    // manifest: the templates over it are what say which choices there are.
    const unread = await Promise.all(
      partIds.map(async (id) => {
        const over = templateIds.filter((template) =>
          below(template).some((base) => base.root === part(id).root),
        );
        const offered = (layer: string): boolean => {
          const [named, both] = layer.split("/");
          // A layer for two choices at once is offered where both are.
          const [choice, beside] = (both ?? "").split("+");
          const option = templateOptionNames.find((name) => name === named);

          return (
            option !== undefined &&
            over.some((template) =>
              isLayer(
                templates[template].options,
                option,
                beside === undefined ? (choice ?? "") : `${choice ?? ""}+${beside}`,
              ),
            )
          );
        };

        return [...new Set((await everyFile(id)).map((file) => file.layer))]
          .filter((layer) => layer !== "base" && !offered(layer))
          .map((layer) => `${id}: ${layer}`);
      }),
    );

    expect(unread.flat()).toEqual([]);
    // And the check can tell: these are layers the parts do have.
    expect([...new Set((await everyFile("web-app")).map((file) => file.layer))].sort()).toEqual([
      "auth/client-certificate",
      "auth/oidc",
      "base",
      "tests/playwright",
      "tests/playwright+client-certificate",
      "tests/playwright+oidc",
      "ui/shadcn",
      "ui/shadcn+client-certificate",
    ]);
  });

  it("keeps out of a part what is one project's, and what is looked for under `templates/` only", async () => {
    const held = (await Promise.all(partIds.map((id) => filesIn(part(id).root)))).flat();

    expect(held.length).toBeGreaterThan(20);
    // No manifest: a part is not a template, and nothing is created from one.
    expect(held.filter((path) => path.endsWith("formation.template.json"))).toEqual([]);
    // Nothing that names a version of something to install, at any depth: no
    // `package.json`, no `Cargo.toml`, and no lock file of Cargo's or of
    // Terraform's under either of the names a template may keep one by. A
    // manifest is a project's own. And all four are what the advisory check
    // reads (`scripts/check-advisories.mjs`), which walks `templates/` and
    // nothing beside it, as the workflow that runs it on a pull request
    // watches `templates/` only (`.github/workflows/advisories.yml`). In a
    // part, a dependency would be in every project and checked by nobody.
    expect(
      held.filter((path) =>
        /(^|\/)(package\.json|Cargo\.toml|Cargo\.lock|[._]terraform\.lock\.hcl)$/.test(path),
      ),
    ).toEqual([]);
    // And no starter schema, which a project being created reads from its
    // template's own base.
    expect(held.filter((path) => path.includes("/schemas/"))).toEqual([]);
  });

  it("is published with the parts its templates are laid over", async () => {
    // `scripts/check-packages.mjs` says so when `files` lists a folder the
    // tarball lacks, and can say nothing of a folder `files` no longer
    // lists: npm leaves it out without a word, and `fullstack` then creates
    // nothing for whoever installed the package. So the list itself is held
    // here, read from where the parts are and not from a path written twice.
    const manifest: unknown = JSON.parse(
      await readFile(join(part("web-app").root, "..", "..", "package.json"), "utf8"),
    );

    expect(manifest).toMatchObject({ files: expect.arrayContaining(["templates", "parts"]) });
  });

  it("has in a part only the tests of that part: one imports nothing from outside it", async () => {
    const kept = await Promise.all(partIds.map(async (id) => ({ id, files: await everyFile(id) })));
    const tests = kept.flatMap(({ id, files }) =>
      files.filter((file) => TEST_FILE.test(file.path)).map((file) => ({ id, files, file })),
    );

    // The front server's, which start no service. They are in every project
    // that takes the part, whatever its service is written in. Its settings
    // have a test for each way of asking who is calling, since which headers
    // the service is sent is each way's own to say: none that says who is
    // calling, a token's, or the ones a proxy writes.
    //
    // And the app's: how it waits for a service that is away, with the
    // service's answers written in the test, and the provider a project
    // develops against, asked by itself.
    expect(tests.map(({ id, file }) => `${id}: ${file.layer}/${file.path}`)).toEqual([
      "web-app: auth/client-certificate/test/waited.test.tsx",
      "web-app: auth/oidc/test/identity.test.ts",
      "web-app: auth/oidc/test/waited.test.tsx",
      "web-front: auth/client-certificate/test/front-settings.test.ts",
      "web-front: auth/oidc/test/front-settings.test.ts",
      "web-front: base/test/cross-site.test.ts",
      "web-front: base/test/front-settings.test.ts",
      "web-front: base/test/front.test.ts",
    ]);
    // A test that imports the service (`../src/app`) is a test of one
    // project: under another template there would be no such file, and the
    // project would be created with a test that cannot run. So every file a
    // part's test imports by path is a file of the same part, in some layer
    // of it. Or it is the list of pages, which no layer holds and no project
    // with the part is without: `sync` writes it, and the app itself does not
    // start without it.
    const WRITTEN = "src/web/pages";

    expect(
      (await everyFile("web-app")).find(({ path }) => path === "src/web/App.tsx")?.content,
    ).toContain('from "./pages";');
    const outside = tests.flatMap(({ id, files, file }) =>
      [...file.content.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']*)["']/g)]
        .map((match) => join(file.path, "..", match[1] ?? "").replaceAll("\\", "/"))
        .filter(
          (target) =>
            !(id === "web-app" && target === WRITTEN) &&
            !files.some((other) =>
              [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].includes(other.path),
            ),
        )
        .map((target) => `${id}: ${file.path} imports ${target}, which the part does not hold`),
    );

    expect(tests.every(({ file }) => /from\s+"\.\.\/(src|dev)\//.test(file.content))).toBe(true);
    expect(outside).toEqual([]);
  });

  // Seen in a browser: the app's frame drew its page on a grey of its own
  // (`grey.50`, a shade off white), and MUI's own blue, which every outlined
  // and text button is written in, was 4.41 to 1 on it. On the theme's white
  // it is 4.6. A theme's colours are held to the theme's surfaces
  // (`theme.test.ts` in the golden forms), which holds nothing once the app
  // draws on a surface the theme does not know of. So the app names none.
  it("draws the app on the theme's own surfaces, and names no colour for one itself", async () => {
    const SURFACES = ['"background.default"', '"background.paper"'];
    // What a line of a comment says is not what is drawn: "background: a
    // grey" in prose would otherwise be read as a surface named a grey.
    const code = (content: string): string =>
      content
        .split("\n")
        .filter((line) => !/^\s*(?:\/\/|\/?\*|\{\/\*)/.test(line))
        .join("\n");
    const named = (await everyFile("web-app"))
      .filter(({ path }) => path.endsWith(".tsx"))
      .flatMap(({ layer, path, content }) =>
        [...code(content).matchAll(/\b(?:bgcolor|backgroundColor|background):\s*([^,}\n]+)/g)].map(
          ([, value = ""]) => ({ file: `${layer}/${path}`, value: value.trim() }),
        ),
      );

    // The frame's page and the strip its navigation is on: there is something to hold.
    expect(named.map(({ file }) => file)).toContain("base/src/web/App.tsx");
    expect(named.filter(({ value }) => !SURFACES.includes(value))).toEqual([]);
  });

  // A write that a page of another site had a browser send is refused where
  // a browser's request arrives, and what arrives first differs by project:
  // a TypeScript service's listener, the Node program in front of a service
  // of either language, a Rust service's listener, a Java service's filter. So
  // the rule is written four times, in three languages, and a rule kept in four
  // places is four rules the day one of them is changed alone. These hold them
  // to one.
  it("keeps one rule against a write from another site, wherever a project keeps it", async () => {
    const [service, front, rust, spring] = [
      builtIn("service").root,
      part("web-front").root,
      builtIn("rust-service").root,
      builtIn("spring-service").root,
    ];
    const held = (root: string, path: string): Promise<string> =>
      readFile(join(root, "base", path), "utf8");
    const [rule, itsTest, inFront, inFrontTest, inRust, inRustTest, inJava, inJavaTest] =
      await Promise.all([
        held(service, "src/cross-site.ts"),
        held(service, "test/cross-site.test.ts"),
        held(front, "src/cross-site.ts"),
        held(front, "test/cross-site.test.ts"),
        held(rust, "src/cross_site.rs"),
        held(rust, "tests/cross_site.rs"),
        held(spring, "src/main/java/{{package}}/CrossSite.java"),
        held(spring, "src/test/java/{{package}}/CrossSiteTest.java"),
      ]);

    // The two in TypeScript are one file, and one test: byte for byte. A
    // whole app has the part's laid over the service's, and it has to be
    // the same file whichever is on top.
    expect(inFront).toBe(rule);
    expect(inFrontTest).toBe(itsTest);
    // Which imports nothing but types of Node's, so that it can stand in
    // the program the internet reaches first.
    expect(rule.match(/^import .*$/gm)).toEqual([
      'import type { EventEmitter } from "node:events";',
      'import type { RequestListener } from "node:http";',
    ]);

    // The languages are held to one list of cases: each line a request
    // and what becomes of it, the same lines in the same order in each
    // test. The rule in each is whatever passes them.
    const casesIn = (source: string, opens: string, closes: string): readonly string[] => {
      const from = source.indexOf(opens);

      return from < 0
        ? []
        : source
            .slice(from + opens.length, source.indexOf(closes, from + opens.length))
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line !== "");
    };
    const cases = casesIn(itsTest, "const CASES = `", "`;");

    expect(casesIn(inRustTest, 'const CASES: &str = r##"', '"##;')).toEqual(cases);
    // Java's lines are 100 characters at most, so there the columns are not lined up.
    expect(casesIn(inJavaTest, 'CASES =\n            """', '"""')).toEqual(
      cases.map((line) => line.replace(/ +\| +/g, " | ")),
    );
    expect(cases.length).toBeGreaterThan(70);
    expect(cases.every((line) => /^\S+ +\|.*\| (?:passes|refused)$/.test(line))).toBe(true);
    // Both verdicts, by each header, and the sibling of this site by name.
    expect(cases.filter((line) => line.endsWith("| refused")).length).toBeGreaterThan(40);
    expect(cases.filter((line) => line.endsWith("| passes")).length).toBeGreaterThan(20);
    expect(cases.some((line) => /^POST +\| same-site +\| - .*\| refused$/.test(line))).toBe(true);

    // And each answers a refused write the same: the status, the word and
    // the sentence.
    const sentence = /message:\s*"([^"]+)"/.exec(rule)?.[1];

    expect(sentence).toMatch(/another site/);
    expect(inRust).toContain(`pub const MESSAGE: &str = "${sentence ?? ""}";`);
    expect(rule).toContain('error: "cross_site",');
    expect(inRust).toContain('pub const ERROR: &str = "cross_site";');
    expect(rule).toContain("export const REFUSED_STATUS = 403;");
    expect(inRust).toContain("StatusCode::FORBIDDEN,");
    // A sentence longer than a line is several strings in Java.
    expect(inJava.replace(/"\s*\+ "/g, "")).toContain(`"${sentence ?? ""}";`);
    expect(inJava).toContain('{\\"error\\":\\"cross_site\\",');
    expect(inJava).toContain("HttpServletResponse.SC_FORBIDDEN");
    // Spring puts it in front of every route, by these two.
    expect(inJava).toMatch(/^@Component\n@Order\(Ordered\.HIGHEST_PRECEDENCE\)$/m);

    // Each is kept where requests arrive: the three listeners of a
    // TypeScript service, the Node program in front, and the Rust listener.
    const keeping = await Promise.all([
      ...["hono", "express", "fastify"].map((api) =>
        readFile(join(service, "api", api, "src/listen.ts"), "utf8"),
      ),
      held(front, "src/front.ts"),
      held(rust, "src/listen.rs"),
    ]);

    expect(
      keeping.map((source) =>
        /refusingElsewhere\(|fromElsewhere\(|cross_site::refuses\(/.test(source),
      ),
    ).toEqual([true, true, true, true, true]);
  });

  it("gives no page of another origin leave at the development server", async () => {
    // Vite answers a preflight from any other port of this machine, for every
    // method, unless it is told not to. That made the routes' rule about a
    // body's type stop nothing from such a page, and let it read the API as
    // whoever is developing. The app asks under its own origin.
    const configs = await Promise.all(
      ["base", "auth/client-certificate"].map((layer) =>
        readFile(join(part("web-app").root, layer, "vite.config.ts"), "utf8"),
      ),
    );

    expect(
      configs.map((config) => /\n {2}server: \{\n(?: {4}\/\/.*\n)* {4}cors: false,\n/.test(config)),
    ).toEqual([true, true]);
  });

  it("says where another origin would be let in, and which answer carries no fixed headers", async () => {
    const said = (template: TemplateId, layer: string): Promise<string> =>
      readFile(join(builtIn(template).root, layer, "README.md"), "utf8");
    const every: readonly TemplateId[] = [
      "service",
      "fullstack",
      "rust-service",
      "rust-fullstack",
      "rust-fullstack-single",
    ];
    const bases = await Promise.all(every.map((template) => said(template, "base")));

    // The function the READMEs used to name is asked only of a request with
    // no `Sec-Fetch-Site`, which no current browser sends. Whoever changed it
    // as told still had the other origin refused, and the next thing to try
    // is loosening the first step for every site.
    expect(bases.map((readme) => /let it go on\s+ahead of both steps/.test(readme))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(bases.filter((readme) => /change `is_?[hH]ere`/.test(readme))).toEqual([]);

    // In one container the refusal is made where connections are taken, and
    // what writes the site's fixed headers is never asked. The paragraph that
    // lists the answers without them is in each sign-in's layer too.
    const single = await Promise.all(
      ["base", "auth/client-certificate", "auth/oidc"].map((layer) =>
        said("rust-fullstack-single", layer),
      ),
    );

    expect(
      single.map((readme) => /Nor\s+does the `403` for a write from another site/.test(readme)),
    ).toEqual([true, true, true]);
  });

  it("says nothing in a part of what language the service is written in", async () => {
    // A part goes in front of whatever service a template has. A file of it
    // that names `src/auth.ts` is wrong in a project whose service is a
    // crate, so each is named by what it is ("the service's `auth` module")
    // and never by where one language keeps it. Every file of every layer,
    // the tests among them.
    const SERVICE_FILE =
      /src\/(?:app|audit|auth|database|listen|main|migrate|server)\.(?:ts|rs)\b|dist\/server\.js|\bnpm start\b|\bcargo\b|esbuild/i;
    const named = await Promise.all(
      partIds.map(async (id) =>
        (await everyFile(id))
          .filter((file) => SERVICE_FILE.test(file.content))
          .map((file) => `${id}: ${file.layer}/${file.path}`),
      ),
    );

    expect(named.flat()).toEqual([]);
  });

  it("keeps the app free of the Node program that serves it, so a project can take one without the other", async () => {
    const FRONT = /front-settings|\bfront\.ts\b|["'/]front["']|web-server/;
    /** Every path a part can put in a project, whatever is chosen. */
    const pathsOf = async (id: PartId): Promise<readonly string[]> =>
      [...new Set((await everyFile(id)).map((file) => file.path))].sort();

    // Each file is in the one it belongs to.
    expect(await pathsOf("web-front")).toEqual([
      "src/cross-site.ts",
      "src/front-settings.ts",
      "src/front.ts",
      "src/web-server.ts",
      // How a browser's run starts this program, and where its two halves are.
      "test/browser/addresses.ts",
      "test/browser/app.ts",
      "test/cross-site.test.ts",
      "test/front-settings.test.ts",
      "test/front.test.ts",
    ]);
    expect(await pathsOf("web-app")).toEqual([
      "components.json",
      "dev/clients.ts",
      "dev/identity.ts",
      "dev/serve-identity.ts",
      "index.html",
      "playwright.config.ts",
      "scripts/dev.mjs",
      "src/components/ui/alert.tsx",
      "src/components/ui/button.tsx",
      "src/components/ui/dialog.tsx",
      "src/components/ui/field.tsx",
      "src/components/ui/input.tsx",
      "src/components/ui/label.tsx",
      "src/components/ui/select.tsx",
      "src/components/ui/separator.tsx",
      "src/components/ui/switch.tsx",
      "src/components/ui/table.tsx",
      "src/components/ui/tabs.tsx",
      "src/components/ui/textarea.tsx",
      "src/lib/nonce.ts",
      "src/lib/utils.ts",
      "src/web/App.tsx",
      "src/web/Crashed.tsx",
      "src/web/api.ts",
      "src/web/main.tsx",
      "src/web/mount.tsx",
      "src/web/router.ts",
      "src/web/served.ts",
      "src/web/session.ts",
      "src/web/styles.css",
      "src/web/waited.ts",
      "test/browser/app.spec.ts",
      "test/browser/asking.ts",
      "test/browser/built.ts",
      "test/browser/callers.ts",
      "test/browser/certificate.spec.ts",
      "test/browser/form.ts",
      "test/browser/identity.ts",
      "test/browser/look.ts",
      "test/browser/project.ts",
      "test/browser/proxy.ts",
      "test/browser/records.ts",
      "test/browser/session.ts",
      "test/browser/settings.ts",
      "test/browser/signing-in.spec.ts",
      "test/browser/written-for.ts",
      "test/identity.test.ts",
      "test/jsdom.setup.ts",
      "test/waited.test.tsx",
      "tsconfig.json",
      "vite.config.ts",
      "vitest.config.ts",
    ]);
    // Nothing of the app imports the front server or names a file of it, in
    // any layer. What joins the two is the page the app is served in, and
    // the app's side of that is `src/web/served.ts`, which names no server.
    expect(
      (await everyFile("web-app"))
        .filter((file) => FRONT.test(file.content))
        .map((file) => `${file.layer}/${file.path}`),
    ).toEqual([]);
  });

  it("builds an app drawn with shadcn as the other is built, but for the kit's stylesheet and its alias", async () => {
    // The kit's build and its tests' settings are whole files, as every
    // file of a layer is, so each is a copy of the one it replaces and can
    // fall behind it. The kit's lines are all that may differ.
    const KITS = [
      'import { fileURLToPath } from "node:url";',
      'import tailwindcss from "@tailwindcss/vite";',
      'resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },',
      '"paths": { "@/*": ["./src/*"] },',
    ];
    const files = await everyFile("web-app");
    /** A file's lines of code: what a comment says of the kit is the kit's to say. */
    const code = (layer: string, path: string): readonly string[] =>
      (files.find((file) => file.layer === layer && file.path === path)?.content ?? "")
        .replace("plugins: [react(), tailwindcss()]", "plugins: [react()]")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("//") && !KITS.includes(line));

    [
      ["base", "ui/shadcn", "vite.config.ts"],
      ["auth/client-certificate", "ui/shadcn+client-certificate", "vite.config.ts"],
      ["base", "ui/shadcn", "vitest.config.ts"],
      ["base", "ui/shadcn", "tsconfig.json"],
    ].forEach(([theirs = "", kits = "", path = ""]) => {
      expect(code(theirs, path).length).toBeGreaterThan(3);
      expect(code(kits, path)).toEqual(code(theirs, path));
    });

    // What is taken out of both above has to be in each of the kit's, or a
    // copy that lost it would pass: an app with no stylesheet, which looks
    // like one to nothing but a person, or with no import resolved.
    const builds = files.filter(
      ({ layer, path }) => layer.startsWith("ui/shadcn") && path === "vite.config.ts",
    );

    expect(builds.map(({ layer }) => layer).sort()).toEqual([
      "ui/shadcn",
      "ui/shadcn+client-certificate",
    ]);
    builds.forEach(({ content }) =>
      ["plugins: [react(), tailwindcss()],", ...KITS.slice(0, 3)].forEach((line) =>
        expect(content.split("\n").map((held) => held.trim())).toContain(line),
      ),
    );
  });

  // A test that draws a page waits for what it asks after, and left alone the
  // library waits one second. That is a created project's test failing on a busy
  // machine with nothing wrong, so each look says how long, in a file its
  // config names. The kit's is a copy with more in it, and could lose this.
  it("has the tests of a created app wait longer than a second for what is drawn, in either look", async () => {
    const files = await everyFile("web-app");
    const configs = files.filter(({ path }) => path === "vitest.config.ts");

    expect(configs.map(({ layer }) => layer).sort()).toEqual(["base", "ui/shadcn"]);
    configs.forEach(({ layer, content }) => {
      const read = files.find(
        (file) => file.layer === layer && file.path === "test/jsdom.setup.ts",
      );

      expect(content, layer).toContain('setupFiles: ["test/jsdom.setup.ts"],');
      expect(
        Number(
          /^configure\(\{ asyncUtilTimeout: ([\d_]+) \}\);$/m
            .exec(read?.content ?? "")?.[1]
            ?.replace("_", ""),
        ),
        layer,
      ).toBeGreaterThan(1_000);
    });
  });

  it("draws the ring that says where the keyboard is so that it is seen, on the page and on a card, in both modes", async () => {
    const files = (await everyFile("web-app")).filter((file) => file.layer === "ui/shadcn");
    const styles = files.find((file) => file.path === "src/web/styles.css")?.content ?? "";
    const coloursOf = (block: string): Readonly<Record<string, string>> =>
      Object.fromEntries(
        [
          ...(styles.split(`\n${block} {\n`)[1]?.split("\n}\n")[0] ?? "").matchAll(
            /--([a-z-]+): (#[0-9a-f]{6});/g,
          ),
        ].map(([, name = "", value = ""]) => [name, value]),
      );
    /**
     * Every colour a ring or an outline is given, and at what strength, read
     * from the classes: a half of a colour that can be seen is one that cannot.
     */
    const rings = files
      .filter((file) => /\.(tsx|css)$/.test(file.path))
      .flatMap((file) =>
        [
          ...file.content.matchAll(
            /(?<=[\s:"])(?:ring|outline)-(ring|destructive)(?:\/(\d+))?(?=[\s;"])/g,
          ),
        ].map(([, colour = "", strength]) => ({
          at: file.path,
          colour,
          strength: Number(strength ?? 100) / 100,
        })),
      );

    // The five a form is made of, the navigation, a dialog's close, and everything else.
    expect(new Set(rings.filter(({ colour }) => colour === "ring").map(({ at }) => at))).toEqual(
      new Set([
        ...["button", "dialog", "input", "select", "switch", "tabs", "textarea"].map(
          (name) => `src/components/ui/${name}.tsx`,
        ),
        "src/web/styles.css",
      ]),
    );
    expect(
      [":root", ".dark"].flatMap((mode) => {
        const colours = coloursOf(mode);

        return ["background", "card", "popover"].flatMap((name) =>
          rings
            .filter(({ colour, strength }) => {
              const surface = channelsOf(colours[name] ?? "");

              return (
                contrast(mixed(surface, channelsOf(colours[colour] ?? ""), strength), surface) < 3
              );
            })
            .map(({ at, colour }) => `${mode} ${name}: ${colour} in ${at}`),
        );
      }),
    ).toEqual([]);
  });

  it("lists one kit's packages in a project and never both", async () => {
    const packagesOf = async (id: TemplateId, ui: string): Promise<readonly string[]> =>
      (await readTemplate(id, variables, { ui }))
        .filter((file) => /(^|\/)package\.json$/.test(file.path))
        .flatMap((file) => {
          const { dependencies = {}, devDependencies = {} } = JSON.parse(file.content) as Readonly<
            Partial<Record<"dependencies" | "devDependencies", Readonly<Record<string, string>>>>
          >;

          return Object.keys({ ...dependencies, ...devDependencies });
        });
    const having = templateIds.filter((id) => templates[id].options.ui !== undefined);
    const MUI = /^@(mui|emotion)\//;
    const KIT = /^(tailwind|@tailwindcss|radix-ui|clsx|lucide|class-variance)/;

    expect(having).toEqual(["fullstack", "rust-fullstack", "rust-fullstack-single"]);
    await Promise.all(
      having.map(async (id) => {
        const [mui, shadcn] = await Promise.all([packagesOf(id, "mui"), packagesOf(id, "shadcn")]);

        expect(mui.filter((name) => MUI.test(name))).toHaveLength(4);
        expect(mui.filter((name) => KIT.test(name))).toEqual([]);
        expect(shadcn.filter((name) => MUI.test(name))).toEqual([]);
        expect(shadcn.filter((name) => KIT.test(name))).toHaveLength(7);
      }),
    );
  });

  it("waits for a service that is away in one way, whichever way it asks who somebody is", async () => {
    // A layer's file replaces the base's whole, and a project with open
    // routes asks nobody, so the two that ask each carry the file.
    const [open, tokens, certificate] = await Promise.all(
      (["none", "oidc", "client-certificate"] as const).map(
        async (auth) =>
          (await readTemplate("fullstack", variables, { auth })).find(
            (file) => file.path === "src/web/waited.ts",
          )?.content,
      ),
    );

    expect(open).toBeUndefined();
    expect(tokens).toContain("export const PATIENCE = 20_000;");
    expect(certificate).toBe(tokens);
  });

  it("names no program that may sign in, in any project as it is created", async () => {
    const files = (
      await Promise.all(
        (["fullstack", "rust-fullstack", "rust-fullstack-single"] as const).map((id) =>
          readTemplate(id, variables, { auth: "oidc" }),
        ),
      )
    ).flat();

    // Said in the README, read by the provider, and set nowhere.
    expect(
      files.filter(({ path, content }) => path.endsWith(".env") && content.includes("DEV_CLIENTS")),
    ).toEqual([]);
    expect(
      files
        .filter(
          ({ path, content }) => path.startsWith("deploy/") && content.includes("DEV_CLIENTS"),
        )
        .map(({ path }) => path),
    ).toEqual([]);
  });

  it("holds the app in the parts and not in the template's own directory", async () => {
    // The template's own directory, every layer of it, is what is about
    // this one project: its manifest, how it is described and deployed, and
    // the tests that start its service.
    expect(await filesIn(builtIn("fullstack").root)).toEqual([
      "auth/client-certificate/README.md",
      "auth/client-certificate/test/certificate.test.tsx",
      "auth/oidc/README.md",
      "auth/oidc/package.json",
      "auth/oidc/test/client.test.ts",
      "auth/oidc/test/sign-in.test.tsx",
      "base/README.md",
      "base/compose.yaml",
      "base/deploy/kubernetes/base/kustomization.yaml",
      "base/deploy/kubernetes/base/web.yaml",
      "base/package.json",
      "base/schemas/task.json",
      "base/test/web.test.tsx",
      "formation.template.json",
      // How a browser's run is started here and where it hears what there is,
      // and what the README says of it. The run itself is the parts'.
      "tests/playwright+client-certificate/README.md",
      "tests/playwright+oidc/README.md",
      "tests/playwright/README.md",
      "tests/playwright/package.json",
      "tests/playwright/test/browser/published.ts",
      "tests/playwright/test/browser/service.ts",
      // What each kit adds to the app's packages, and what the README says of
      // the one that is not the default. The kit's own files are the part's.
      "ui/mui/package.json",
      "ui/shadcn/README.md",
      "ui/shadcn/package.json",
    ]);

    // And every file of every part is in the project as the part has it,
    // whatever is chosen: none is replaced by a later part or by the
    // template. Every combination, so every layer a part has is read.
    const combinations = combinationsOf("fullstack");
    const replaced = await Promise.all(
      combinations.map(async (choices) => {
        const whole = Object.fromEntries(
          (await readTemplate("fullstack", variables, choices)).map((file) => [
            file.path,
            file.content,
          ]),
        );
        const held = await Promise.all(partIds.map((id) => read(part(id).root, choices)));

        return held.flatMap((files, at) =>
          Object.entries(files)
            .filter(([path, content]) => whole[path] !== content)
            .map(([path]) => `${JSON.stringify(choices)}, ${partIds[at] ?? ""}: ${path}`),
        );
      }),
    );

    expect(combinations).toHaveLength(36);
    expect(replaced.flat()).toEqual([]);
  });

  it("holds the same parts under the Rust whole app, each where it is placed, and its own files in its directory", async () => {
    // What is this template's own is more than the TypeScript one's, because
    // more of the project has to know there are two halves: a manifest for
    // the app's package, an image for it, what a cluster and CI are told.
    expect(await filesIn(builtIn("rust-fullstack").root)).toEqual([
      // Its half of each way of asking who is calling: the README that
      // speaks of that way, who the app's tests call the service as, and the
      // tests that sign somebody in at it. And, to check tokens, what the
      // app's own package installs for it.
      "auth/client-certificate/README.md",
      "auth/client-certificate/web/test/caller.ts",
      "auth/client-certificate/web/test/certificate.test.tsx",
      "auth/oidc/README.md",
      "auth/oidc/web/package.json",
      "auth/oidc/web/test/caller.ts",
      "auth/oidc/web/test/client.test.ts",
      "auth/oidc/web/test/sign-in.test.tsx",
      "base/README.md",
      "base/_dockerignore",
      "base/_github/workflows/ci.yml",
      "base/compose.yaml",
      "base/deploy/kubernetes/aws/kustomization.yaml",
      "base/deploy/kubernetes/base/kustomization.yaml",
      "base/deploy/kubernetes/base/web.yaml",
      "base/deploy/kubernetes/local/kustomization.yaml",
      "base/schemas/task.json",
      "base/web/Dockerfile",
      "base/web/_dockerignore",
      "base/web/_gitignore",
      "base/web/package.json",
      "base/web/test/caller.ts",
      "base/web/test/in-front.test.tsx",
      "base/web/test/service.test.ts",
      "base/web/test/service.ts",
      "base/web/test/web.test.tsx",
      "formation.template.json",
      // How a browser's run starts the program, and what it asks of formation.
      "tests/playwright+client-certificate/README.md",
      "tests/playwright+oidc/README.md",
      "tests/playwright/README.md",
      "tests/playwright/web/package.json",
      "tests/playwright/web/test/browser/program.ts",
      "tests/playwright/web/test/browser/published.ts",
      "tests/playwright/web/test/browser/service.ts",
      // What each kit adds to the app's packages, and what the README says of
      // the one that is not the default. The kit's own files are the part's.
      "ui/mui/web/package.json",
      "ui/shadcn/README.md",
      "ui/shadcn/web/package.json",
    ]);

    const combinations = combinationsOf("rust-fullstack");
    const replaced = await Promise.all(
      combinations.map(async (choices) => {
        const whole = Object.fromEntries(
          (await readTemplate("rust-fullstack", variables, choices)).map((file) => [
            file.path,
            file.content,
          ]),
        );
        const held = await Promise.all(partIds.map((id) => read(part(id).root, choices)));

        return held.flatMap((files, at) => {
          // Where this template puts the part: in a folder, or at the root.
          const under = below("rust-fullstack").find(
            (base) => base.root === part(partIds[at] ?? "web-app").root,
          )?.under;

          return Object.entries(files)
            .filter(
              ([path, content]) =>
                whole[under === undefined ? path : `${under}/${path}`] !== content,
            )
            .map(([path]) => `${JSON.stringify(choices)}, ${partIds[at] ?? ""}: ${path}`);
        });
      }),
    );

    // Every way of signing in the parts have a layer for, and in each the
    // parts are as the parts have them: nothing of this template's own is
    // laid over a file of theirs.
    expect(combinations).toEqual(
      AUTH.flatMap((auth) =>
        ["mui", "shadcn"].flatMap((ui) =>
          ["none", "playwright"].map((tests) => ({ auth, ui, tests })),
        ),
      ),
    );
    expect(replaced.flat()).toEqual([]);
  });

  it("leaves the Rust service under the Rust whole app as it is, but for the files that have to know of the app", async () => {
    const choices = { auth: "none" };
    const whole = Object.fromEntries(
      (await readTemplate("rust-fullstack", variables, choices)).map((file) => [
        file.path,
        file.content,
      ]),
    );
    const service = await read(builtIn("rust-service").root, choices);

    // Nothing of the service is lost, and the crate is at the root.
    expect(Object.keys(service).filter((path) => !(path in whole))).toEqual([]);
    expect(whole["Cargo.toml"]).toBe(service["Cargo.toml"]);
    expect(whole["src/main.rs"]).toBe(service["src/main.rs"]);
    // Every file that differs, by name: the ones that say how the project is
    // described, run in containers, checked and deployed, each of which has a
    // second half to speak of, and the two the way in replaces to lead to it.
    expect(
      Object.keys(service)
        .filter((path) => whole[path] !== service[path])
        .sort(),
    ).toEqual([
      ".dockerignore",
      ".github/workflows/ci.yml",
      "README.md",
      "compose.yaml",
      "deploy/kubernetes/aws-door/door.yaml",
      "deploy/kubernetes/aws/kustomization.yaml",
      "deploy/kubernetes/base/kustomization.yaml",
      "deploy/kubernetes/local/kustomization.yaml",
      "deploy/terraform/aws/door-target.tf",
    ]);
    // And no manifest of Node's at the root, which would say to everything
    // that looks for one there that the project is a Node one.
    expect(
      Object.keys(whole).filter((path) => /^(package\.json|tsconfig\.json)$/.test(path)),
    ).toEqual([]);
    expect(Object.keys(whole).filter((path) => path.startsWith("web/")).length).toBeGreaterThan(20);
  });

  it("is the same app under a folder as at the root, every file of it to the letter", async () => {
    // What a part is for: the app in a folder of a project whose root is
    // somebody else's. The Rust whole app does it, for each way of signing
    // in, over a root that is a crate. Here the root is the TypeScript
    // service's, which no template that ships puts the app in a folder of:
    // that the app is the same in a folder is not a fact about Rust.
    await Promise.all(
      AUTH.map(async (auth) => {
        const choices = { api: "hono", auth };
        const app = await read(part("web-app").root, choices);
        const project = await read(builtIn("service").root, choices, [
          { ...part("web-app"), under: "web" },
        ]);
        const service = await read(builtIn("service").root, choices);

        expect(Object.keys(app).length).toBeGreaterThan(10);
        expect(
          Object.entries(app).filter(([path, content]) => project[`web/${path}`] !== content),
        ).toEqual([]);
        // Beside the root's files and over none of them: both have a
        // `tsconfig.json`, and each keeps its own.
        expect(
          Object.keys(project)
            .filter((path) => !path.startsWith("web/"))
            .sort(),
        ).toEqual(Object.keys(service).sort());
        expect(project["tsconfig.json"]).toBe(service["tsconfig.json"]);
        expect(project["web/tsconfig.json"]).toBe(app["tsconfig.json"]);
        expect(project["web/tsconfig.json"]).not.toBe(service["tsconfig.json"]);
      }),
    );
  });
});

describe("the whole-app template", () => {
  const readme = (id: TemplateId): Promise<string> => heldReadme(id);

  const sections = (text: string): readonly string[] =>
    text.split("\n").filter((line) => line.startsWith("## "));

  it("is the service's files with its own laid over them", async () => {
    const service = await readTemplate("service", { name: "depot", cli: "*", api: "Hono" });
    const whole = await readTemplate("fullstack", { name: "depot", cli: "*", api: "Hono" });
    const of = (files: typeof whole, path: string): string | undefined =>
      files.find((file) => file.path === path)?.content;

    // Nothing of the service is lost.
    expect(whole.map((file) => file.path)).toEqual(
      expect.arrayContaining(service.map((file) => file.path)),
    );
    // A file only the service has is the service's, to the letter.
    expect(of(whole, "src/server.ts")).toBe(of(service, "src/server.ts"));
    expect(of(whole, "Dockerfile")).toBe(of(service, "Dockerfile"));
    // A file both have is the upper template's.
    expect(of(whole, "tsconfig.json")).not.toBe(of(service, "tsconfig.json"));
    expect(of(whole, "tsconfig.json")).toContain('"jsx": "react-jsx"');
    // And its own are there.
    expect(of(whole, "src/web/App.tsx")).toContain('const TITLE = "depot";');
  });

  it("takes the layer of the service's web framework from under it", async () => {
    const whole = await readTemplate(
      "fullstack",
      { name: "depot", cli: "*", api: "Fastify" },
      { api: "fastify" },
    );
    const service = await readTemplate(
      "service",
      { name: "depot", cli: "*", api: "Fastify" },
      { api: "fastify" },
    );
    const listen = (files: typeof whole): string | undefined =>
      files.find((file) => file.path === "src/listen.ts")?.content;

    expect(listen(whole)).toBe(listen(service));
    expect(listen(whole)).toContain("fastify");
  });

  // The README is the one file of the service's that is replaced whole and is
  // mostly the same text. A section added to the service's and not to this
  // one is a project told less about its own API than a service is.
  it("says in its README everything the service's says, under the same headings", async () => {
    const whole = sections(await readme("fullstack"));

    expect(sections(await readme("service")).filter((heading) => !whole.includes(heading))).toEqual(
      [],
    );
    expect(whole).toContain("## The web app");
  });

  // compose.yaml is replaced whole too, to put the app in front. Everything
  // it says of the database, the migrations and the server has to stay what
  // the service's says, or the two templates deploy the same server two ways.
  it("runs in containers as the service does, with the app in front", async () => {
    const compose = (id: "service" | "fullstack"): Promise<string> =>
      readFile(join(builtIn(id).root, "base", "compose.yaml"), "utf8");
    const said = (text: string): readonly string[] =>
      text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
    const whole = said(await compose("fullstack"));
    const web = whole.indexOf("  web:");
    const after = whole.indexOf("volumes:");

    expect(web).toBeGreaterThan(0);
    expect([...whole.slice(0, web), ...whole.slice(after)]).toEqual(said(await compose("service")));
    expect(whole.slice(web, after)).toEqual(
      expect.arrayContaining([
        '    command: ["node", "dist/web-server.js"]',
        "      API_URL: http://api:3000",
        '      - "127.0.0.1:8080:8080"',
      ]),
    );
  });

  it("puts the app on a cluster beside the server, from the same image, and reuses every overlay", async () => {
    const variables = { name: "depot", cli: "*", api: "Hono" };
    const files = await readTemplate("fullstack", variables, { auth: "none" });
    const under = await readTemplate("service", variables, { auth: "none" });
    const of = (path: string, among: typeof files = files): string =>
      among.find((file) => file.path === path)?.content ?? "";
    const web = of("deploy/kubernetes/base/web.yaml");

    expect(of("deploy/kubernetes/base/kustomization.yaml")).toContain(
      "  - web.yaml\n  - api.yaml\n  - migrate.yaml\n  - network.yaml\n  - identity.yaml",
    );
    expect(web).toContain('image: "x"');
    expect(web).toContain('command: ["node", "dist/web-server.js"]');
    expect(web).toContain('value: "http://x"');
    // Held to what the server's pods are held to.
    [
      "runAsNonRoot: true",
      "readOnlyRootFilesystem: true",
      "allowPrivilegeEscalation: false",
      'drop: ["ALL"]',
      "automountServiceAccountToken: false",
    ].forEach((line) => {
      expect(web).toContain(line);
      expect(of("deploy/kubernetes/base/api.yaml")).toContain(line);
    });
    // Not the server's pods: the server's Service must not send the app
    // requests. Asked of what runs and what is in front of it. The policies
    // further down the file name the server on purpose, as who the app asks.
    const running = web
      .split("\n---\n")
      .filter((document) => !document.includes("kind: NetworkPolicy"))
      .join("\n---\n");

    expect(running).toContain("kind: Deployment");
    expect(running).toContain("app.kubernetes.io/component: web");
    expect(running).not.toContain("app.kubernetes.io/component: api");
    // The overlays are the service's own files, and find the app by the
    // project's label: neither is this template's to keep in step.
    [
      "deploy/kubernetes/aws/kustomization.yaml",
      "deploy/kubernetes/local/kustomization.yaml",
    ].forEach((overlay) => {
      expect(of(overlay)).not.toBe("");
      expect(of(overlay)).toBe(of(overlay, under));
    });
    expect(of("deploy/kubernetes/aws/kustomization.yaml")).toContain(
      'labelSelector: "app.kubernetes.io/name=x"',
    );
    expect(of("deploy/kubernetes/aws/kustomization.yaml")).toContain(
      "spec.template.spec.containers.*.image",
    );
  });

  // A layer's file replaces the base's whole, and `Cargo.toml` is not merged
  // as `package.json` is. So the manifest of the layer that checks tokens is
  // the base's written out again with more in it, and nothing but this holds
  // the two together: a version raised in one and not the other would ship.
  describe("the crates of a Rust project that checks tokens", () => {
    const variables = { name: "depot", cli: "*", api: "axum" };
    const named = async (auth: "none" | "oidc"): Promise<readonly string[]> => {
      const files = await readTemplate("rust-service", variables, { auth });
      const manifest = files.find((file) => file.path === "Cargo.toml")?.content ?? "";

      return manifest.split("\n").filter((line) => /^[a-z0-9_-]+ = /.test(line));
    };
    const runtime = (line: string): boolean => line.startsWith("tokio = ");

    it("are the base's, each at the same version, and the ones that check a token", async () => {
      const base = await named("none");
      const checking = await named("oidc");

      // The package's own lines and nine crates: enough that an empty list is not a pass.
      expect(base.length).toBeGreaterThan(10);
      expect(checking).toEqual(expect.arrayContaining(base.filter((line) => !runtime(line))));
      // The one line that differs: the same version, and one feature more.
      expect(checking.find(runtime)).toBe(
        base.find(runtime)?.replace('"signal", "time"', '"signal", "sync", "time"'),
      );
      expect(
        checking
          .filter((line) => !runtime(line) && !base.includes(line))
          .map((line) => line.split(" = ")[0]),
      ).toEqual(["jsonwebtoken", "reqwest", "webpki-root-certs", "aws-lc-rs"]);
    });
  });

  // What a cluster is told about who the project's pods may talk to. That
  // any of it is enforced is not something a file can show: CI deploys a
  // created project to a cluster that enforces policies and asks from outside
  // (scripts/rollout.mjs, `shutIn`). Here it is what the files say, and that
  // the pieces written in different files and languages agree.
  describe("who its pods may talk to", () => {
    const variables = { name: "depot", cli: "*", api: "Hono" };
    const reading = async (
      id: TemplateId,
      auth: "none" | "oidc" | "client-certificate" = "none",
    ): Promise<(path: string) => string> => {
      const files = await readTemplate(id, variables, { auth });

      return (path) => files.find((file) => file.path === path)?.content ?? "";
    };
    /** A file's YAML documents that say anything: not the ones that are comments alone. */
    const documents = (text: string): readonly string[] =>
      text
        .split("\n---\n")
        .map((document) =>
          document
            .split("\n")
            .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"))
            .join("\n"),
        )
        .filter((document) => document !== "");
    // By kind as well as name: a file's database and the policy for it are
    // both called after the project, and the first of them is not the policy.
    const named = (text: string, name: string, kind = "NetworkPolicy"): string =>
      documents(text).find(
        (document) =>
          document.includes(`kind: ${kind}\n`) &&
          (document.includes(`  name: "${name}"\n`) || document.includes(`  name: ${name}\n`)),
      ) ?? "";

    it("shuts every pod of the project's in, both ways, and lets each look up a name", async () => {
      const of = await reading("service");
      const network = of("deploy/kubernetes/base/network.yaml");
      const shut = named(network, "x-default-deny");

      expect(of("deploy/kubernetes/base/kustomization.yaml")).toContain(
        "  - api.yaml\n  - migrate.yaml\n  - network.yaml\n  - identity.yaml",
      );
      // By the project's label alone: the server, the migrations, the
      // database and whatever is added later, and nobody else's pods.
      expect(shut).toContain(
        'podSelector:\n    matchLabels:\n      app.kubernetes.io/name: "x"\n  policyTypes:\n    - Ingress\n    - Egress',
      );
      // No rule for either direction is what shuts them.
      expect(shut).not.toContain("ingress:");
      expect(shut).not.toContain("egress:");
      // A name is looked up at the cluster's DNS, and nowhere else: port 53
      // to anywhere is a way out for whatever a pod holds, a line at a time,
      // and it is the one port nobody thinks to close.
      expect(named(network, "x-dns")).toContain(
        "egress:\n    - to:\n        - namespaceSelector:\n            matchLabels:\n              kubernetes.io/metadata.name: kube-system\n          podSelector:\n            matchLabels:\n              k8s-app: kube-dns\n      ports:\n        - protocol: UDP\n          port: 53\n        - protocol: TCP\n          port: 53",
      );
      // One peer with both selectors, and not two: as two list items it
      // would be every pod of that namespace, and the DNS's pods in any.
      expect(named(network, "x-dns")).not.toMatch(/\n {8}- podSelector:/);
      expect(named(network, "x-dns").match(/\n {4}- /g)).toHaveLength(2);
      // And nothing else is let in the base: two policies, and no third.
      expect(documents(network)).toHaveLength(2);
    });

    it("lets a server that checks tokens reach the provider, and one that asks nobody reach nothing", async () => {
      const asking = (await reading("service", "oidc"))("deploy/kubernetes/base/identity.yaml");
      const open = (await reading("service"))("deploy/kubernetes/base/identity.yaml");

      // Listed in the base either way, so it has to be there either way: a
      // file of comments where nobody is asked, with the policy ready in it.
      expect(open).not.toBe("");
      expect(documents(open)).toEqual([]);
      expect(open).toContain('#   name: "x-identity-provider"');
      expect(documents(asking)).toHaveLength(1);
      expect(asking).toContain("app.kubernetes.io/component: api");
      // To one place that is named, and as created to none: where the range
      // goes there is a sentence, which a cluster refuses by name when the
      // project is applied, and which says what to do about it. The
      // provider's addresses are a fact about the provider. An address
      // nothing has would be taken in silence and found out by a caller.
      // And what it must never say unasked is anywhere, which is every
      // address on the internet, the cluster's own and the machine's
      // metadata.
      expect(documents(asking)[0]).toContain(
        'egress:\n    - to:\n        - ipBlock:\n            cidr: "say where the identity provider is: see deploy/kubernetes/base/identity.yaml"\n      ports:\n        - protocol: TCP\n          port: 443',
      );
      // Nothing in the policy that a cluster would take for a range.
      expect(documents(asking)[0]).not.toMatch(/cidr: "?[0-9a-f:.]+\/\d+/);
      expect(documents(asking)[0]).not.toContain("/0");
      // The file it points at is this one, by where it is in a project.
      expect(asking).toContain("see deploy/kubernetes/base/identity.yaml");
      // What a failed apply leaves is said for both cases there are, and
      // not as one: with no settings the server does not start at all, and
      // it is only with them that it starts and answers 500.
      expect(asking).toMatch(
        /As the project was created, with no ConfigMap "x-identity"[^]*?a server that does not start[^]*?With that ConfigMap made and this line still not filled in[^]*?is answered 500/,
      );
      expect(asking).not.toContain("What the failed\n# apply did make is a server that reaches");
      // And it still says what to put, for each of the three kinds of
      // provider there are.
      expect(asking).toContain("A provider with addresses of its own that stay put");
      expect(asking).toContain("A provider in this cluster: no address at all.");
      expect(asking).toContain("A hosted provider, whose addresses are many and change");
      // And where it does say anywhere, as something to copy, it takes the
      // private ranges and the metadata address out in the same breath.
      expect(asking).toMatch(
        /#\s+cidr: 0\.0\.0\.0\/0\n#\s+except:\n(?:#\s+- \S+\n)*#\s+- 169\.254\.0\.0\/16\n/,
      );
      // The policy a project that asks nobody keeps ready is the same one:
      // with the `#` taken off it is refused until somebody has said where,
      // and anywhere is spoken of with the same exceptions.
      expect(open).toContain(
        '#             cidr: "say where the identity provider is: see deploy/kubernetes/base/identity.yaml"\n',
      );
      expect(open).not.toContain("192.0.2.");
      expect(open).not.toMatch(/^#\s+cidr: 0\.0\.0\.0\/0$/m);
      expect(open).toMatch(/`cidr: 0\.0\.0\.0\/0` with an\n# `except` of .*169\.254\.0\.0\/16/);
      // The server alone: nothing else of the project's checks a token.
      expect(asking).not.toContain("migrate");
      // The whole app is the service underneath, and gets the same file.
      expect((await reading("fullstack", "oidc"))("deploy/kubernetes/base/identity.yaml")).toBe(
        asking,
      );
      // So does a Rust server that checks tokens: it goes out for the same keys.
      expect((await reading("rust-service", "oidc"))("deploy/kubernetes/base/identity.yaml")).toBe(
        asking,
      );
    });

    // The cluster's refusal is only as good as what a reader makes of it:
    // met with no warning, it reads as a fault in the files. So each place
    // the README walks through a deploy says, in the section that gives the
    // `kubectl apply`, that a project which checks tokens is not applied
    // until the line is filled in, and the README has the cluster's own
    // words for it.
    it.each(["service", "rust-service", "fullstack"] as const)(
      "tells whoever deploys a %s that checks tokens to say where its provider is, at each deploy the README walks through",
      async (id) => {
        const text = await readme(id);
        // The README under its headings, each section with what follows it
        // up to the next heading of either depth.
        const parts = text.split(/^(?=#{2,3} )/m);
        const walked = ["local", "aws", "aws-door"].map(
          (overlay) =>
            parts.find((part) =>
              part.includes(`\nkubectl apply --kustomize deploy/kubernetes/${overlay}\n`),
            ) ?? "",
        );

        expect(walked.map((part) => part.split("\n")[0])).toEqual([
          "## On Kubernetes",
          "## On AWS",
          "### A way in",
        ]);
        // Who it is about, that it is not applied, until what, and the
        // file the line is in, together in one passage and not scattered
        // over the section.
        expect(
          walked.map((part) =>
            (part.match(/checks tokens[^]{0,400}?is not applied[^]{0,160}/g) ?? []).some(
              (passage) =>
                passage.includes("until") &&
                passage.includes("deploy/kubernetes/base/identity.yaml"),
            ),
          ),
        ).toEqual([true, true, true]);
        expect(text).toContain(
          'The NetworkPolicy "{{slug}}-identity-provider" is invalid: spec.egress[0].to[0].ipBlock.cidr:',
        );
      },
    );

    // The Rust whole app has a README for each way it is created, and the
    // one that has to say this is the one a project that checks tokens gets.
    // There it is said of this project and not of some project: the reader
    // has the line to fill in. The other two tell nobody to fill in a line
    // their projects do not have, and do not quote a refusal no cluster will
    // give them.
    it("tells whoever deploys a Rust whole app that checks tokens the same, in the README such a project is created with", async () => {
      const of = (way: string): Promise<string> => heldReadme("rust-fullstack", way);
      const text = await of("oidc");
      const parts = text.split(/^(?=#{2,3} )/m);
      const walked = ["local", "aws", "aws-door"].map(
        (overlay) =>
          parts.find((part) =>
            part.includes(`\nkubectl apply --kustomize deploy/kubernetes/${overlay}\n`),
          ) ?? "",
      );

      expect(walked.map((part) => part.split("\n")[0])).toEqual([
        "## On Kubernetes",
        "## On AWS",
        "### A way in",
      ]);
      // That it is not applied, until what, and the file the line is in,
      // in one passage: the file is named before the words or after them.
      expect(
        walked.map((part) =>
          (part.match(/[^]{0,160}is not applied[^]{0,200}/g) ?? []).some(
            (passage) =>
              passage.includes("until") && passage.includes("deploy/kubernetes/base/identity.yaml"),
          ),
        ),
      ).toEqual([true, true, true]);
      expect(text).toContain(
        'The NetworkPolicy "{{slug}}-identity-provider" is invalid: spec.egress[0].to[0].ipBlock.cidr:',
      );
      // And what a created project's file says there is the service's own.
      expect(
        (await reading("rust-fullstack", "oidc"))("deploy/kubernetes/base/identity.yaml"),
      ).toBe((await reading("rust-service", "oidc"))("deploy/kubernetes/base/identity.yaml"));
      await Promise.all(
        ["none", "client-certificate"].map(async (way) => {
          expect(await of(way)).not.toMatch(/is not applied until|is invalid: spec\.egress/);
        }),
      );
    });

    // What has been applied to AWS, and when, is said, and what only an apply
    // can show is listed by name, so that whoever makes the next apply knows
    // which six things that is, and what the one apply there was showed. The number is written out in
    // the sentence above the list, and has to be the number of them.
    // The Rust whole app's README has six of its own, said below: nobody
    // signs in to it, so the order a check of certificates is replaced in is
    // not its to list, and it has a second image to pull, which the others
    // have not.
    it.each(["service", "rust-service", "fullstack"] as const)(
      "names, in a %s's README, the six things only an apply to AWS shows",
      async (id) => {
        const text = await readme(id);
        const listed = text.slice(
          text.search(/Six things only\s+an apply shows/),
          text.indexOf("### On GovCloud"),
        );

        expect(text).toContain("applied to AWS only on 10 December 2026");
        expect(text).not.toMatch(/(?:Four|Five) things only\s+an apply/);
        expect(listed.split("\n").filter((line) => line.startsWith("- **"))).toEqual([
          expect.stringContaining("That the load balancer's logs are delivered."),
          expect.stringContaining("That S3 takes the bucket's policy, wherever this is applied."),
          expect.stringContaining("That RDS takes `log_connections` as it is written here"),
          expect.stringContaining("That the network's log is written at all."),
          expect.stringContaining("That names resolve on a cluster in Auto Mode."),
          expect.stringContaining(
            "The order things are replaced in when the check of certificates is turned off",
          ),
        ]);
        // The two errors an apply can stop with over the load balancer's
        // logs are each named, and are not taken for one another.
        expect(listed).toContain("`MalformedPolicy: Invalid principal in policy`");
        expect(listed).toContain("`Access Denied for bucket`");
      },
    );

    // What a README says in passing has to be what the files do. Each of
    // these was found saying something else: an action pinned at a release
    // the project does not use, a version of Kubernetes the YAML had
    // otherwise, a baseline's demands stated as fact, and a delete that
    // takes a Secret nobody was told about.
    it("names, in the Rust whole app's README, the six things only an apply to AWS shows of it", async () => {
      const text = await readme("rust-fullstack");
      const listed = text.slice(
        text.search(/Six things only\s+an apply\s+shows/),
        text.indexOf("### On GovCloud"),
      );

      expect(text).toContain("and applied to AWS only then");
      // That the two halves have never been applied together is said outright.
      expect(text).toContain(
        "**None of this has been applied to AWS for a project of this shape.**",
      );
      expect(listed.split("\n").filter((line) => line.startsWith("- **"))).toEqual([
        expect.stringContaining("That both images are pulled."),
        expect.stringContaining("That the load balancer's logs are delivered."),
        expect.stringContaining("That S3 takes the bucket's policy, wherever this is applied."),
        expect.stringContaining("That RDS takes `log_connections` as it is written here"),
        expect.stringContaining("That the network's log is written at all."),
        expect.stringContaining("That names resolve on a cluster in Auto Mode."),
      ]);
      expect(listed).toContain("`MalformedPolicy: Invalid principal in policy`");
      expect(listed).toContain("`Access Denied for bucket`");
    });

    // A project that asks who is calling has two more, which are that way's
    // own, and its README is the one that has to say them: what signs
    // somebody in has been seen on one machine and nowhere else.
    it.each([
      [
        "oidc",
        ["That the server reaches the provider's keys.", "That somebody can sign in at all."],
      ],
      [
        "client-certificate",
        [
          "That a certificate signs somebody in through both images.",
          "The order things are replaced in when the check of certificates is turned off",
        ],
      ],
    ] as const)(
      "names, in the README of a Rust whole app created with --auth %s, the two more that its way of signing in adds",
      async (auth, added) => {
        const open = await readme("rust-fullstack");
        const text = await heldReadme("rust-fullstack", auth);
        const things = (from: string, counted: string): readonly string[] =>
          from
            .slice(
              from.search(new RegExp(`${counted} things only\\s+an apply\\s+shows`)),
              from.indexOf("### On GovCloud"),
            )
            .split("\n")
            .filter((line) => line.startsWith("- **"));
        const listed = things(text, "Eight");

        expect(listed).toHaveLength(8);
        // Every one a project with open routes is told, in the same words.
        expect(things(open, "Six").filter((thing) => !listed.includes(thing))).toEqual([]);
        expect(listed.filter((thing) => !things(open, "Six").includes(thing))).toEqual(
          added.map((thing) => expect.stringContaining(thing)),
        );
        expect(text).toContain(
          "**None of this has been applied to AWS for a project of this shape.**",
        );
      },
    );

    it.each(onAws)("says, in a %s's README, what its own files do", async (id) => {
      const text = await readme(id);
      const of = await reading(id);
      // The action the example moves is the one the workflow runs, at the
      // release it runs it at.
      const pinned = /actions\/checkout@[0-9a-f]{40} # (v[\d.]+)/.exec(
        of(".github/workflows/ci.yml"),
      )?.[1];

      expect(pinned).toMatch(/^v\d+\.\d+\.\d+$/);
      expect(text).toContain(
        `git ls-remote https://github.com/actions/checkout 'refs/tags/${pinned}*'`,
      );
      expect(text).toContain(`a tag such as \`${pinned?.split(".")[0]}\``);
      // From which Kubernetes the namespace's labels are acted on: one
      // number, in the README and in the file.
      expect(text).toContain("A cluster older than Kubernetes 1.23 does not act on these labels");
      expect(of("deploy/kubernetes/base/namespace.yaml")).toContain(
        "# A cluster older than 1.23, or one with this admission turned off",
      );
      // A year is the project's default, and no baseline's demand is
      // stated as a fact, here or where the variable is.
      [text, of("deploy/terraform/aws/variables.tf")].forEach((said) => {
        expect(said).toMatch(/A year is this project's default and nobody's ruling/);
        expect(said).toContain("M-21-31");
        expect(said).not.toMatch(/the (?:least|shortest time) (?:the|a) [A-Za-z-]+'s/);
      });
      // Deleting either overlay for AWS takes the namespace, and nothing
      // in it was made by hand, so nothing has to be made again by hand:
      // the database's password is read from where AWS keeps it. A README
      // that told a reader to make a Secret, or asked Terraform for a URL
      // with a password in it, would be the old way come back.
      ["aws", "aws-door"].forEach((overlay) => {
        expect(text).toMatch(
          new RegExp(
            `\`kubectl delete --kustomize deploy/kubernetes/${overlay}\`[^]{0,260}?namespace`,
          ),
        );
      });
      expect(text).not.toContain("kubectl create secret");
      expect(text).not.toContain("output -raw database_url");
      expect(text).not.toMatch(/Secret\s+`\{\{slug\}\}-database`[^.]*made by hand/);
      // What it costs is said where the password is: a minute, weekly, in
      // which a new connection is refused. And that one apply has shown it.
      const password = /\n### The database's password\n([^]*?)\n### /.exec(text)?.[1] ?? "";

      expect(password).toMatch(
        /\*\*When it changes\.\*\*[^]*?is refused, and the request that needed it fails/,
      );
      expect(password).toContain("**It has been applied to AWS once**, on 10 December 2026");
      expect(password).toContain(
        "**A deployment that was applied with a password of Terraform's own.**",
      );
      // The setting the service reads it by is said in the same words in
      // the README, the overlay and the program.
      expect(text).toContain("`DATABASE_PASSWORD_FILE`");
      expect(of("deploy/kubernetes/base/api.yaml")).toMatch(
        /- name: DATABASE_PASSWORD_FILE\n\s+value: \/etc\/database-password\/password\n/,
      );
      // Who may reach the cluster is said in public addresses, and what
      // EKS does with another kind is not claimed.
      expect(of("deploy/terraform/aws/variables.tf")).toContain(
        "EKS may refuse a private or reserved range here",
      );
      // The two errors of the load balancer's logs, where the policy is.
      expect(of("deploy/terraform/aws/logs.tf")).toMatch(
        /MalformedPolicy: Invalid principal in policy\n#\s+at aws_s3_bucket_policy\.door_logs[^]*?Access Denied for bucket\n#\s+at aws_lb\.door/,
      );
    });

    // Behind the AWS load balancer, a project that checks tokens keeps its
    // provider's settings in a ConfigMap of the very name the load
    // balancer's header is written into for a project that goes by a
    // certificate. The header has to be written where there is no such key
    // yet, or the overlay does not build at all: kustomize stops with
    // "unable to find field data.CLIENT_CERT_SUBJECT_HEADER", which is how
    // this was found. Building it is tried by hand; this holds the strings.
    it("lets a project that checks tokens keep its settings where the load balancer's header goes", async () => {
      const of = await reading("service", "oidc");
      const door = of("deploy/kubernetes/aws-door/kustomization.yaml");
      const said = of("deploy/kubernetes/aws-door/identity.yaml");

      expect(door).toMatch(
        /- data\.CLIENT_CERT_SUBJECT_HEADER\n(?: +#.*\n)* +options:\n +create: true\n/,
      );
      // The same of the two settings that say whose certificates count,
      // which are written into that ConfigMap beside it.
      expect(door).toMatch(
        /- data\.CLIENT_CERT_ISSUER_HEADER\n(?: +#.*\n)* +options:\n +create: true\n/,
      );
      expect(door).toMatch(/- data\.CLIENT_CERT_ISSUERS\n(?: +#.*\n)* +options:\n +create: true\n/);
      // Nothing is made there, and it does not say the project asks nobody.
      expect(said).toContain("This project asks an identity\n# provider");
      expect(documents(said)).toEqual([]);
      expect((await reading("service"))("deploy/kubernetes/aws-door/identity.yaml")).toContain(
        "This project asks nobody",
      );

      // Where the ConfigMap is made on AWS: a file beside that overlay's
      // own, which this one names, since it is the other with a way in.
      expect(said).toContain("# ../aws/identity.yaml makes it, once the `#` is off it there");
      expect(said).not.toContain("among the resources");

      // The same two files in the whole app and in Rust.
      const others = await Promise.all([
        reading("fullstack", "oidc"),
        reading("rust-service", "oidc"),
        reading("rust-fullstack", "oidc"),
      ]);

      others.forEach((other) => {
        expect(other("deploy/kubernetes/aws-door/kustomization.yaml")).toBe(door);
        expect(other("deploy/kubernetes/aws-door/identity.yaml")).toBe(said);
      });
    });

    // A server told who is calling by a header is as safe as the header is
    // the proxy's alone. Which proxy is not something a template knows, so
    // what it ships is the policy written out and not in force: one in force
    // with a guessed name would let nobody in, or somebody it should not.
    it("lets a server that believes a proxy out to nowhere, and says how the proxy alone is let in", async () => {
      const asking = (await reading("service", "client-certificate"))(
        "deploy/kubernetes/base/identity.yaml",
      );

      expect(asking).not.toBe("");
      expect(documents(asking)).toEqual([]);
      expect(asking).not.toContain("identity-provider");
      expect(asking).toContain('#     name: "x-from-proxy"');
      expect(asking).toContain("#             port: 3000");
      // A namespace and a pod in it, both: a namespace alone is everything
      // that runs there.
      expect(asking).toContain("#           - namespaceSelector:");
      expect(asking).toContain("#             podSelector:");
      // And the settings, under the name the server's manifest already reads.
      expect(asking).toContain('#     name: "x-identity"');
      expect(asking).toContain("#     CLIENT_CERT_SUBJECT_HEADER:");
      // With whose certificates count written out beside it, both halves: a
      // reader who copies the example gets the check and not the arrangement
      // without it.
      expect(asking).toContain("#     CLIENT_CERT_ISSUER_HEADER:");
      expect(asking).toContain("#     CLIENT_CERT_ISSUERS:");
      expect((await reading("service"))("deploy/kubernetes/base/api.yaml")).toContain(
        'name: "x-identity"',
      );
    });

    // With an app in front, the proxy is in front of the app, and it is the
    // app that hands a request on to the server with the proxy's header in
    // it. A policy that let the proxy reach the server would be a way past.
    it("lets the proxy in to the app and not to the server, where there is an app in front", async () => {
      const of = await reading("fullstack", "client-certificate");
      const asking = of("deploy/kubernetes/base/identity.yaml");

      expect(documents(asking)).toEqual([]);
      expect(asking).toContain('#     name: "x-from-proxy"');
      expect(asking).toContain("#         app.kubernetes.io/component: web");
      expect(asking).toContain("#             port: 8080");
      expect(asking).not.toContain("component: api");
      expect(asking).not.toContain("port: 3000");
      // The settings written out are the same ones as without an app in
      // front, whose certificates count among them: this file is the door
      // part's own copy, and was once left showing the subject alone.
      expect(asking).toContain("#     CLIENT_CERT_SUBJECT_HEADER:");
      expect(asking).toContain("#     CLIENT_CERT_ISSUER_HEADER:");
      expect(asking).toContain("#     CLIENT_CERT_ISSUERS:");
      expect(of("deploy/kubernetes/aws-door/identity.yaml")).toContain("`client_issuers`");
      // And the app alone reaches the server: said in the base, as before.
      expect(named(of("deploy/kubernetes/base/web.yaml"), "x-api-from-web")).toContain(
        "app.kubernetes.io/component: web",
      );
    });

    it("lets the server and the migrations reach the database, wherever an overlay says it is", async () => {
      const of = await reading("service");
      const local = of("deploy/kubernetes/local/postgres.yaml");
      const aws = of("deploy/kubernetes/aws/network.yaml");
      const who =
        "matchExpressions:\n      - key: app.kubernetes.io/component\n        operator: In\n        values:\n          - api\n          - migrate";

      // On a cluster of your own the database is a pod, shut in like the
      // rest: both ends of the conversation are let.
      expect(named(local, "x-database")).toContain(who);
      expect(named(local, "x-database")).toContain("app.kubernetes.io/component: postgres");
      expect(named(local, "x-postgres")).toContain("policyTypes:\n    - Ingress");
      expect(named(local, "x-postgres")).toContain("port: 5432");
      // On AWS it is addresses, which Terraform knows and the overlay is told.
      expect(named(aws, "x-database")).toContain(who);
      expect(named(aws, "x-database")).toContain("port: 5432");
      // Nowhere, until it is told: an address set aside for examples.
      expect(named(aws, "x-database")).toContain("cidr: 192.0.2.0/32");
      expect(of("deploy/kubernetes/aws/kustomization.yaml")).toContain(
        'fieldPath: data.network\n    targets:\n      - select:\n          kind: NetworkPolicy\n          name: "x-database"\n        fieldPaths:\n          - spec.egress.0.to.0.ipBlock.cidr',
      );
      expect(of("deploy/kubernetes/aws/kustomization.yaml")).toContain("  - network.yaml");
      // The name the overlay reads is the name Terraform writes.
      expect(of("deploy/terraform/aws/kubernetes.tf")).toContain(
        "network=${aws_vpc.this.cidr_block}",
      );
    });

    // On EKS in Auto Mode the cluster's DNS is not pods a policy can name.
    // AWS documents the one address it answers at, the `.10` address of the
    // range the cluster gives its Services, and the rule for reaching it:
    // an `ipBlock` for that address alone. So that is the overlay's rule,
    // and Terraform, which chose the range, works the address out.
    it("lets names be asked at the one address AWS documents for the cluster, and nowhere else", async () => {
      const of = await reading("service");
      const told = named(of("deploy/kubernetes/aws/network.yaml"), "x-dns-address");
      const overlay = of("deploy/kubernetes/aws/kustomization.yaml");
      const cluster = of("deploy/terraform/aws/cluster.tf");

      // One address and no second, which is an address nothing has until
      // the overlay is built, on the two ports names are asked on. A range
      // beside it (the Services' whole range, the network's) is port 53 at
      // everything that has an address there.
      expect(told).toContain(
        "egress:\n    - to:\n        - ipBlock:\n            cidr: 192.0.2.0/32\n      ports:\n        - protocol: UDP\n          port: 53\n        - protocol: TCP\n          port: 53",
      );
      expect(told.match(/ipBlock:/g)).toHaveLength(1);
      // And one rule: the kind of policy it is, and what it lets out.
      expect(told.match(/\n {4}- /g)).toHaveLength(2);
      // It is filled in with the address, and the network's range goes to
      // the database's policy and to no other.
      expect(overlay).toContain(
        'fieldPath: data.dns\n    targets:\n      - select:\n          kind: NetworkPolicy\n          name: "x-dns-address"\n        fieldPaths:\n          - spec.egress.0.to.0.ipBlock.cidr',
      );
      expect(overlay).toContain(
        'fieldPath: data.network\n    targets:\n      - select:\n          kind: NetworkPolicy\n          name: "x-database"\n        fieldPaths:\n          - spec.egress.0.to.0.ipBlock.cidr\n  #',
      );
      expect(overlay.match(/spec\.egress\.0\.to\.\d+\.ipBlock\.cidr/g)).toHaveLength(2);
      // The address is the tenth of the range the cluster is given, with
      // /32 after it, and not of one EKS is assumed to have picked.
      expect(of("deploy/terraform/aws/kubernetes.tf")).toContain("dns=${local.cluster_dns}");
      expect(cluster).toContain('cluster_dns  = "${cidrhost(local.service_cidr, 10)}/32"');
      expect(cluster).toContain("service_ipv4_cidr = local.service_cidr");
      // Whose word it is, is said where the rule is and where the address
      // is worked out: AWS's page, by its address, and that it held where
      // these files were applied. And what to do if no name resolves.
      [of("deploy/kubernetes/aws/network.yaml"), cluster].forEach((text) => {
        expect(text).toContain(
          "https://docs.aws.amazon.com/eks/latest/userguide/auto-net-pol.html",
        );
        // As a sentence, whatever lines the comment breaks it over.
        expect(text.replace(/\n\s*# ?/g, " ")).toContain(
          "AWS's documented arrangement, and it held where these files were applied",
        );
      });
      expect(of("deploy/kubernetes/aws/network.yaml")).toContain("cat /etc/resolv.conf");
      // A Rust server is deployed by the same overlay.
      expect(
        named(
          (await reading("rust-service"))("deploy/kubernetes/aws/network.yaml"),
          "x-dns-address",
        ),
      ).toBe(told);
    });

    it("has the policies enforced on the cluster its Terraform makes", async () => {
      const aws = (await reading("service"))("deploy/kubernetes/aws/network.yaml");

      // EKS takes a policy and ignores it until this says otherwise.
      const told = named(aws, "amazon-vpc-cni", "ConfigMap");

      expect(told).toContain("namespace: kube-system");
      expect(told).toContain('enable-network-policy-controller: "true"');
    });

    it.each(["fullstack", "rust-fullstack"] as const)(
      "lets the app of a %s ask the server, and nothing else ask it",
      async (id) => {
        const of = await reading(id);
        const web = of("deploy/kubernetes/base/web.yaml");
        const out = named(web, "x-web-to-api");
        const into = named(web, "x-api-from-web");

        expect(out).toContain(
          'podSelector:\n    matchLabels:\n      app.kubernetes.io/name: "x"\n      app.kubernetes.io/component: web\n  policyTypes:\n    - Egress',
        );
        expect(out).toContain("app.kubernetes.io/component: api\n      ports:");
        expect(into).toContain("policyTypes:\n    - Ingress");
        expect(into).toContain("app.kubernetes.io/component: web\n      ports:");
        // The port the server listens on, as its own file gives it.
        expect(of("deploy/kubernetes/base/api.yaml")).toContain("containerPort: 3000");
        [out, into].forEach((policy) => expect(policy).toContain("port: 3000"));
        // The app's pods are let nowhere near the database: each file that
        // says who is names the server and the migrations, and not the app.
        // Held to naming those two first, because `of` answers a file that
        // is not there with nothing, and nothing names no app either.
        ["deploy/kubernetes/local/postgres.yaml", "deploy/kubernetes/aws/network.yaml"]
          .map(of)
          .forEach((policy) => {
            expect(policy).toContain("kind: NetworkPolicy");
            expect(policy).toContain("          - api\n          - migrate\n");
            expect(policy).not.toContain("- web");
          });
      },
    );

    // A project's pods were once in `default`, with everybody else's, held
    // to nothing. Now everything of the project's is in a namespace of its
    // own, which refuses a pod that asks for more than the `restricted`
    // standard allows. What the overlays build to is held where they are
    // built (scripts/overlay-rules.mjs, in the clean-room journeys). This is
    // that each file says its part, in every template.
    describe("where they are, and what that place holds them to", () => {
      const all = ["service", "fullstack", "rust-service", "rust-fullstack"] as const;
      /** The ways of asking who is calling that a template is created with, of these. */
      const offered = (
        id: TemplateId,
        among: readonly ("none" | "oidc" | "client-certificate")[],
      ): readonly ("none" | "oidc" | "client-certificate")[] =>
        among.filter((auth) => (templates[id].options.auth ?? []).includes(auth));
      const stated = (text: string): string =>
        text
          .split("\n")
          .filter((line) => !line.trim().startsWith("#"))
          .join("\n");

      it("makes a namespace named for the project, which enforces the restricted standard", async () => {
        const made = await Promise.all(all.map((id) => reading(id)));

        made.forEach((of) => {
          const namespace = stated(of("deploy/kubernetes/base/namespace.yaml"));

          expect(namespace).toContain('kind: Namespace\nmetadata:\n  name: "x"\n');
          ["enforce", "audit", "warn"].forEach((mode) => {
            expect(namespace).toContain(`    pod-security.kubernetes.io/${mode}: restricted\n`);
          });
          // First of what the base makes, and the base puts all of it there.
          expect(stated(of("deploy/kubernetes/base/kustomization.yaml"))).toMatch(
            /\nnamespace: "x"\nresources:\n {2}- namespace\.yaml\n/,
          );
          // An overlay that adds something says where again: `namespace` in
          // the base is not inherited by what an overlay adds itself.
          expect(stated(of("deploy/kubernetes/local/kustomization.yaml"))).toContain(
            '\nnamespace: "x"\n',
          );
        });
        expect(made[1]?.("deploy/kubernetes/base/namespace.yaml")).toBe(
          made[0]?.("deploy/kubernetes/base/namespace.yaml"),
        );
        expect(made[2]?.("deploy/kubernetes/base/namespace.yaml")).toBe(
          made[0]?.("deploy/kubernetes/base/namespace.yaml"),
        );
        expect(made[3]?.("deploy/kubernetes/base/namespace.yaml")).toBe(
          made[0]?.("deploy/kubernetes/base/namespace.yaml"),
        );
      });

      // The overlays for AWS hold one thing that is the cluster's own and
      // lives in `kube-system`, so they cannot say `namespace` once for
      // everything, which would move it. Each thing they add says its own.
      it("says the namespace on each thing the overlays for AWS add, since they cannot say it once", async () => {
        const made = await Promise.all(
          all.flatMap((id) =>
            offered(id, ["none", "client-certificate"]).map((auth) => reading(id, auth)),
          ),
        );

        made.forEach((of) => {
          const aws = stated(of("deploy/kubernetes/aws/kustomization.yaml"));

          expect(aws).not.toMatch(/^namespace:/m);
          expect(stated(of("deploy/kubernetes/aws-door/kustomization.yaml"))).not.toMatch(
            /^namespace:/m,
          );
          expect(aws).toContain('  - name: "x-database-ca"\n    namespace: "x"\n');
          [
            "deploy/kubernetes/aws/network.yaml",
            "deploy/kubernetes/aws-door/door.yaml",
            "deploy/kubernetes/aws-door/identity.yaml",
          ]
            .flatMap((path) => documents(of(path)))
            .forEach((document) => {
              expect(document).toMatch(
                document.includes("name: amazon-vpc-cni\n")
                  ? /\nmetadata:\n {2}name: amazon-vpc-cni\n {2}namespace: kube-system\n/
                  : /\nmetadata:\n {2}name: "x[\w-]*"\n {2}namespace: "x"\n/,
              );
            });
        });
      });

      it("has every pod say what it is promised and what it may not pass, and none limit its processor", async () => {
        const made = await Promise.all(all.map((id) => reading(id)));
        const pods = (of: (path: string) => string): readonly string[] =>
          [
            "deploy/kubernetes/base/api.yaml",
            "deploy/kubernetes/base/migrate.yaml",
            "deploy/kubernetes/base/web.yaml",
            "deploy/kubernetes/local/postgres.yaml",
          ]
            .map((path) => stated(of(path)))
            .filter((text) => text.includes("containers:"));

        made.forEach((of, index) => {
          // A project with an app has a third file of pods, and the others
          // do not.
          expect(pods(of)).toHaveLength(
            templates[all[index] ?? "service"].config.web === undefined ? 3 : 4,
          );
          pods(of).forEach((text) => {
            // One container to a file, and each says all three.
            expect(text.match(/^ +image: /gm)).toHaveLength(1);
            expect(text).toMatch(
              /\n {10}resources:\n {12}requests:\n {14}cpu: \d+m\n {14}memory: \d+Mi\n {12}limits:\n {14}memory: \d+Mi\n/,
            );
            expect(text).not.toMatch(/limits:\n(?: {14}\S.*\n)*? {14}cpu:/);
          });
        });
      });

      // The one pod here that is not the project's own image. `postgres:18`
      // starts as root and steps down, which the namespace does not let a
      // pod do, so it is started as the image's own `postgres`.
      it("starts the database of a cluster of your own as what the namespace admits", async () => {
        const made = await Promise.all(all.map((id) => reading(id)));

        made.forEach((of) => {
          const database = stated(of("deploy/kubernetes/local/postgres.yaml"));

          expect(database).toMatch(
            /\n {6}securityContext:\n {8}runAsNonRoot: true\n {8}runAsUser: 999\n {8}fsGroup: 999\n {8}seccompProfile:\n {10}type: RuntimeDefault\n/,
          );
          // No group is named for it, and the file says why: named, the pod
          // loses the image's group that may read its TLS key wherever
          // Docker runs the containers, and Postgres does not start.
          expect(database).not.toMatch(/^\s+runAsGroup:/m);
          expect(of("deploy/kubernetes/local/postgres.yaml")).toMatch(
            /# There is no `runAsGroup`, on purpose[^]*?`ssl-cert`[^]*?`--user 999:999`/,
          );
          expect(database).toMatch(
            /\n {10}securityContext:\n {12}allowPrivilegeEscalation: false\n {12}capabilities:\n {14}drop: \["ALL"\]\n/,
          );
        });
      });

      // What stands between "the load balancer stopped checking
      // certificates" and "a server that believes the header is still behind
      // it". The mark is written on the pods and asked for by the Services
      // from one line of Terraform's file. Lose the second half and the
      // overlay builds, deploys, and protects nothing.
      it("marks the pods behind a way in with what it checks, and has every Service ask for the mark", async () => {
        const made = await Promise.all(
          all.flatMap((id) =>
            offered(id, ["none", "client-certificate", "oidc"]).map((auth) => reading(id, auth)),
          ),
        );

        made.forEach((of) => {
          expect(stated(of("deploy/kubernetes/aws-door/kustomization.yaml"))).toContain(
            'fieldPath: data.checks\n    targets:\n      - select:\n          kind: Deployment\n          labelSelector: "app.kubernetes.io/name=x"\n        fieldPaths:\n          - spec.template.metadata.labels.door-checks\n        options:\n          create: true\n      - select:\n          kind: Service\n          labelSelector: "app.kubernetes.io/name=x"\n        fieldPaths:\n          - spec.selector.door-checks\n        options:\n          create: true\n',
          );
          // Nothing a project is created with carries the mark already: it
          // is Terraform's to say, and a Deployment that selected by it
          // could never be told another.
          ["api.yaml", "web.yaml"].forEach((file) => {
            expect(of(`deploy/kubernetes/base/${file}`)).not.toContain("door-checks");
          });
        });
      });
    });

    // Shut in, a new pod's first connection to the database is refused
    // until the cluster's network has learned the pod is one of those let
    // through. A migration that gave up at that was tried again as a new
    // pod, at a new address, and refused again, every time: CI's cluster
    // showed it. So both of the pods that reach the database are told to
    // wait, and the process is what does the waiting.
    it("has the pods that reach the database wait for it to answer", async () => {
      const of = await reading("service");
      const waits = '            - name: DATABASE_WAIT_SECONDS\n              value: "30"\n';

      expect(of("deploy/kubernetes/base/api.yaml")).toContain(waits);
      expect(of("deploy/kubernetes/base/migrate.yaml")).toContain(waits);
      // The name the manifests set is the name the process reads, out of the
      // environment it is handed: the process's own, unless a test says.
      expect(of("src/database.ts")).toContain('environment["DATABASE_WAIT_SECONDS"]');
      expect(of("src/database.ts")).toContain("environment: NodeJS.ProcessEnv = process.env");
      // And nowhere else is it set: on a laptop a database that is not there
      // is a mistake, to be said at once.
      expect(of("compose.yaml")).not.toContain("DATABASE_WAIT_SECONDS");
    });

    it("says the same in the Rust template, file for file", async () => {
      const node = await reading("service");
      const rust = await reading("rust-service");

      [
        "deploy/kubernetes/base/kustomization.yaml",
        "deploy/kubernetes/base/network.yaml",
        "deploy/kubernetes/base/identity.yaml",
        "deploy/kubernetes/local/postgres.yaml",
        "deploy/kubernetes/local/kustomization.yaml",
        "deploy/kubernetes/local/identity.yaml",
        "deploy/kubernetes/aws/network.yaml",
        "deploy/kubernetes/aws/identity.yaml",
      ].forEach((path) => {
        expect(node(path)).not.toBe("");
        expect(rust(path)).toBe(node(path));
      });
    });
  });

  it("asks for a page of every resource, and a module that lists them", () => {
    expect(templates.fullstack.config.web).toEqual({
      state: "zustand",
      ui: "mui",
      list: "page",
      app: "src/web/pages.tsx",
      // One token, which says what the library is without it: there for the
      // module the app's entry imports, and changes nothing drawn.
      theme: { mode: "light" },
    });
  });

  it("is offered with everything the service is: its app has a half of each way of signing in", () => {
    // And a browser's run besides, which is of the app. Every template with
    // an app has one, and no other.
    expect(templates.fullstack.options).toEqual({
      ...templates.service.options,
      ui: ["mui", "shadcn"],
      tests: ["none", "playwright"],
    });
    expect(templateIds.filter((id) => templates[id].options.tests !== undefined)).toEqual(
      templateIds.filter((id) => templates[id].config.web !== undefined),
    );
  });

  it("adds a browser's run only where it is asked for, and changes nothing else by it", async () => {
    const variables = { name: "depot", cli: "*", api: "Hono" };
    const left = await readTemplate("fullstack", variables, { api: "hono", auth: "none" });
    const none = await readTemplate("fullstack", variables, {
      api: "hono",
      auth: "none",
      tests: "none",
    });
    const asked = await readTemplate("fullstack", variables, {
      api: "hono",
      auth: "none",
      tests: "playwright",
    });
    const paths = left.map((file) => file.path);

    expect(none).toEqual(left);
    expect(
      asked
        .filter((file) => !paths.includes(file.path))
        .map((file) => file.path)
        .sort(),
    ).toEqual([
      "playwright.config.ts",
      "test/browser/addresses.ts",
      "test/browser/app.spec.ts",
      "test/browser/app.ts",
      "test/browser/asking.ts",
      "test/browser/built.ts",
      "test/browser/callers.ts",
      "test/browser/form.ts",
      "test/browser/look.ts",
      "test/browser/project.ts",
      "test/browser/published.ts",
      "test/browser/records.ts",
      "test/browser/service.ts",
      "test/browser/session.ts",
      "test/browser/settings.ts",
      "test/browser/written-for.ts",
    ]);
    expect(
      left
        .filter((file) => asked.find((other) => other.path === file.path)?.content !== file.content)
        .map((file) => file.path)
        .sort(),
    ).toEqual(["README.md", "package.json"]);

    // One package, one script, and nothing of the browser's in a project
    // that did not ask: the browser is a large download.
    const packageOf = (files: typeof left): Readonly<Record<string, Record<string, string>>> =>
      JSON.parse(files.find((file) => file.path === "package.json")?.content ?? "{}");
    const [before, after] = [packageOf(left), packageOf(asked)];

    expect(after).toEqual({
      ...before,
      scripts: { ...before["scripts"], "test:e2e": "playwright test" },
      devDependencies: { ...before["devDependencies"], "@playwright/test": "^1.66.1" },
    });
    expect(left.filter((file) => /playwright|test:e2e/i.test(file.content))).toEqual([]);
  });

  // What a run is told of who calls it, for each way a project asks.
  const RUNS = {
    none: { own: [], names: [] },
    oidc: {
      own: ["test/browser/identity.ts", "test/browser/signing-in.spec.ts"],
      names: ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL", "OIDC_CLIENT_ID", "OIDC_SCOPE"],
    },
    "client-certificate": {
      own: ["test/browser/certificate.spec.ts", "test/browser/proxy.ts"],
      names: [
        "CLIENT_CERT_SUBJECT_HEADER",
        "CLIENT_CERT_ISSUER_HEADER",
        "CLIENT_CERT_ISSUERS",
        "CLIENT_CERT_ROLES",
      ],
    },
  } as const;
  const WAYS = Object.keys(RUNS) as readonly (keyof typeof RUNS)[];
  const ASKED_OF_ALL = { auth: "none", tests: "playwright" } as const;

  // The templates with an app, and the folder its package is in.
  const APPS = [
    { id: "fullstack", at: "", more: { api: "hono" } },
    { id: "rust-fullstack", at: "web/", more: {} },
    { id: "rust-fullstack-single", at: "web/", more: {} },
  ] as const;

  it.each(APPS.flatMap((app) => WAYS.map((auth) => ({ ...app, auth }))))(
    "gives a browser's run what it needs to be somebody, and nothing that is for another way of asking, in $id with --auth $auth",
    async ({ id, at, more, auth }) => {
      const variables = { name: "depot", cli: "*", api: "Hono" };
      const [plain, open, files] = await Promise.all(
        [{ auth }, { auth: "none", tests: "playwright" }, { auth, tests: "playwright" }].map(
          (choices) => readTemplate(id, variables, { ...more, ...choices }),
        ),
      );
      const inRun = (all: typeof files): readonly string[] =>
        (all ?? [])
          .map(({ path }) => path)
          .filter((path) => path.startsWith(`${at}test/browser/`))
          .map((path) => path.slice(at.length));
      const of = (path: string): string => files?.find((file) => file.path === path)?.content ?? "";

      expect([...inRun(files)].sort()).toEqual([...inRun(open), ...RUNS[auth].own].sort());

      // The run says which way of asking it is for, and stops at another.
      expect(of(`${at}test/browser/callers.ts`)).toContain(
        auth === "none"
          ? "export const WRITTEN_FOR: string | undefined = undefined;"
          : `export const WRITTEN_FOR: string | undefined = "${auth}";`,
      );
      RUNS[auth].names.forEach((name) =>
        expect(of(`${at}test/browser/callers.ts`), name).toMatch(new RegExp(`\\b${name}: `)),
      );

      // Everything else of the project is what it is without the run.
      expect(
        (plain ?? [])
          .filter(({ path, content }) => of(path) !== content)
          .map(({ path }) => path)
          .sort(),
      ).toEqual(["README.md", `${at}package.json`]);
      // And the README says it once, for this way and for no other.
      expect(of("README.md").match(/test\/browser\/callers\.ts/g) ?? []).toHaveLength(
        auth === "none" ? 0 : 1,
      );
      expect(of("README.md")).not.toMatch(/It signs nobody in, so it is for/);
    },
  );

  it("starts nothing of a browser's run anywhere but on this machine", async () => {
    const files = (
      await Promise.all(
        APPS.flatMap(({ id }) =>
          WAYS.map((auth) =>
            readTemplate(
              id,
              { name: "depot", cli: "*", api: "Hono" },
              { auth, tests: "playwright" },
            ),
          ),
        ),
      )
    )
      .flat()
      .filter(({ path }) => /^(?:web\/)?test\/browser\//.test(path));

    expect([
      ...new Set(files.flatMap(({ content }) => content.match(/HOST = "[^"]*"/g) ?? [])),
    ]).toEqual(['HOST = "127.0.0.1"']);
    // Each that listens by itself says where. Node's default is every address.
    const listens = files.flatMap(({ content }) => content.match(/\.listen\([^)]*\)/g) ?? []);

    expect(listens).toEqual(APPS.map(() => ".listen(port, HOST, up)"));

    const providers = files.filter(({ path }) => path.endsWith("test/browser/identity.ts"));

    expect(providers).toHaveLength(APPS.length);
    providers.forEach(({ content }) => expect(content).toContain("host: HOST,"));

    // The Rust service is a program of its own, and is told, over whatever
    // the terminal says. What it is handed is what its own tests hand it.
    const programs = files.filter(({ path }) => path.endsWith("test/browser/program.ts"));

    expect(programs).toHaveLength(2 * WAYS.length);
    programs.forEach(({ content }) =>
      expect(content).toContain(
        "env: { ...environmentFor(process.env, told), PORT: String(port), HOST },",
      ),
    );
  });

  it("drops what the terminal says of who is calling in every process of a browser's run, before anything is started", async () => {
    const started = await Promise.all(
      APPS.flatMap(({ id, at }) =>
        WAYS.map(async (auth) => {
          const files = await readTemplate(
            id,
            { name: "depot", cli: "*", api: "Hono" },
            { auth, tests: "playwright" },
          );
          const of = (name: string): string =>
            files.find(({ path }) => path === `${at}test/browser/${name}.ts`)?.content ?? "";

          return ["service", "app", "identity", "proxy"].flatMap((name) => {
            const text = of(name);
            // `built` tells, and is held to it below.
            const told = text.search(/^tell\(|^await built\(/m);
            const begins = text.search(
              /^await import\("\.\.\/\.\.\/src|^started\(|^await standing\(|^const \{ issuer \}/m,
            );

            return text === "" ? [] : [{ what: `${id}, ${auth}: ${name}`, told, begins }];
          });
        }),
      ),
    );
    const all = started.flat();

    // Each way three processes at the most: two templates with a service apart
    // from what serves the app, and one without.
    expect(all).toHaveLength(2 * (2 + 3 + 3) + (1 + 2 + 2));
    all.forEach(({ what, told, begins }) => {
      expect(told, what).toBeGreaterThan(-1);
      expect(begins, what).toBeGreaterThan(told);
    });

    const [built] = (
      await readTemplate("fullstack", { name: "depot", cli: "*", api: "Hono" }, ASKED_OF_ALL)
    ).filter(({ path }) => path === "test/browser/built.ts");

    expect(built?.content).toMatch(/built = async[^]*?\n {2}tell\([^]*?await build\(/);
  });

  it("asks one run of every app, whatever its service is written in", async () => {
    const [whole, ...rust] = await Promise.all(
      APPS.map(async ({ id, at }) =>
        Object.fromEntries(
          (
            await Promise.all(
              WAYS.map(async (auth) =>
                (
                  await readTemplate(
                    id,
                    { name: "depot", cli: "*", api: "Hono" },
                    { auth, tests: "playwright" },
                  )
                )
                  .filter(({ path }) =>
                    [`${at}test/browser/`, `${at}playwright`].some((start) =>
                      path.startsWith(start),
                    ),
                  )
                  .map(({ path, content }) => [`${auth}: ${path.slice(at.length)}`, content]),
              ),
            )
          ).flat(),
        ),
      ),
    );
    const apart = (one: Readonly<Record<string, string>> = {}, other = whole) => [
      ...new Set(
        [...Object.keys(one), ...Object.keys(other ?? {})]
          .filter((path) => one[path] !== other?.[path])
          .map((path) => path.replace(/^[^:]*: test\/browser\//, "")),
      ),
    ];

    // What starts the service, and where the run hears what that serves.
    expect(apart(rust[0]).sort()).toEqual(["program.ts", "published.ts", "service.ts"]);
    // And here one program is both, so there is no service to start by itself.
    expect(apart(rust[1]).sort()).toEqual([
      "addresses.ts",
      "app.ts",
      "program.ts",
      "published.ts",
      "service.ts",
    ]);
    // Two templates of one crate say the rest the same.
    expect(apart(rust[0], rust[1]).sort()).toEqual(["addresses.ts", "app.ts", "service.ts"]);
  });

  it("puts what runs the browser in no config: it is files a create writes once", () => {
    expect(
      configFor(templates.fullstack, { api: "hono", auth: "none", tests: "playwright" }),
    ).toEqual(configFor(templates.fullstack, { api: "hono", auth: "none" }));
  });

  it("lays its own way of signing in over the service's", async () => {
    const variables = { name: "depot", cli: "*", api: "Hono" };
    const open = await readTemplate("fullstack", variables, { auth: "none" });
    const asking = await readTemplate("fullstack", variables, { auth: "oidc" });
    const of = (files: typeof open, path: string): string =>
      files.find((file) => file.path === path)?.content ?? "";

    expect(of(open, "src/web/session.ts")).toContain("export const SIGNS_IN = false;");
    expect(of(asking, "src/web/session.ts")).toContain("export const SIGNS_IN = true;");
    // The service's own layer for the same choice is under it.
    expect(of(asking, "src/auth.ts")).toContain("jwtVerify");
    // And the two layers' manifests are one: the service's `jose`, the app's library.
    expect(of(asking, "package.json")).toContain('"jose"');
    expect(of(asking, "package.json")).toContain('"oauth4webapi"');
  });

  it("lays an app that asks the service who is looking over a service that goes by a certificate", async () => {
    const variables = { name: "depot", cli: "*", api: "Hono" };
    const files = await readTemplate("fullstack", variables, { auth: "client-certificate" });
    const of = (path: string): string => files.find((file) => file.path === path)?.content ?? "";

    expect(of("src/web/session.ts")).toContain("export const SIGNS_IN = true;");
    // Nothing for the app to send, so nothing in it that sends: no token and
    // no header of its own.
    expect(of("src/web/session.ts")).not.toContain("authorization");
    expect(of("src/web/session.ts")).not.toContain("Storage");
    // The service's own layer for the same choice is under it.
    expect(of("src/auth.ts")).toContain('settingIn(environment, "CLIENT_CERT_SUBJECT_HEADER")');
    expect(of("test/certificate.test.tsx")).toContain("identifyWith");
    // Neither half needs a library for it.
    expect(of("package.json")).not.toContain('"jose"');
    expect(of("package.json")).not.toContain('"oauth4webapi"');
    // Standing in for the proxy is the development server's alone: what
    // serves the built app never writes who is calling.
    expect(of("vite.config.ts")).toContain('process.env["DEV_CLIENT_SUBJECT"]');
    expect(of("scripts/dev.mjs")).toContain("DEV_CLIENT_SUBJECT");
    ["src/web-server.ts", "src/front.ts", "src/front-settings.ts"].forEach((path) => {
      expect(of(path)).not.toBe("");
      expect(of(path)).not.toContain("DEV_CLIENT");
    });
    // Nor does it read a header of the proxy's. What it is told of them is
    // their names, so as to hand on those headers and no other: the three
    // settings of the service's that name a header, in the one file that
    // reads settings, and none of the settings that say whom to believe
    // (the names it quotes: it says in its comments which it leaves alone).
    ["src/web-server.ts", "src/front.ts"].forEach((path) => {
      expect(of(path)).not.toContain("CLIENT_CERT");
    });
    expect(
      [
        ...new Set(of("src/front-settings.ts").match(/(?<=")CLIENT_CERT_[A-Z_]+(?=")/g) ?? []),
      ].sort(),
    ).toEqual([
      "CLIENT_CERT_ISSUER_HEADER",
      "CLIENT_CERT_SUBJECT_HEADER",
      "CLIENT_CERT_VERIFIED_HEADER",
    ]);
    // The container that serves the app is handed each of the three, from
    // the shell the server's container is handed them from: a name compose
    // gave the server alone would be a header the server is never sent.
    const composed = of("compose.yaml");
    const web = composed.slice(composed.indexOf("\n  web:\n"), composed.indexOf("\nvolumes:\n"));

    expect(web).toContain("dist/web-server.js");
    [
      "CLIENT_CERT_SUBJECT_HEADER",
      "CLIENT_CERT_ISSUER_HEADER",
      "CLIENT_CERT_VERIFIED_HEADER",
      "API_FORWARD_HEADERS",
    ].forEach((name) => {
      expect(web).toContain(`\n      ${name}: \${${name}:-}\n`);
    });
    // And none of what says whom to believe, which is the server's alone.
    expect(web).not.toMatch(/CLIENT_CERT_(ISSUERS|ROLES|VERIFIED_VALUE):/);
    // And a project that goes another way is told none of them: a proxy's
    // header is not handed on where nothing checks certificates.
    await Promise.all(
      (["none", "oidc"] as const).map(async (auth) => {
        const others = await readTemplate("fullstack", variables, { auth });
        const settings = others.find((file) => file.path === "src/front-settings.ts")?.content;

        expect(settings).toBeDefined();
        expect(settings).not.toContain("CLIENT_CERT");
      }),
    );
  });
});

// A README here is long, and some are made by taking paragraphs out of
// another and putting others in. A list item that lost the line break before
// it is then the end of the item above: the page shows one item where the
// file has two, and "Five things follow" is followed by four. Nothing that
// reads the file as text sees that, so it is looked for: in every README of
// every template, the base's and each layer's that replaces it.
describe("the lists in a template's README", () => {
  const NUMBERS: Readonly<Record<string, number>> = {
    Two: 2,
    Three: 3,
    Four: 4,
    Five: 5,
    Six: 6,
    Seven: 7,
    Eight: 8,
    Nine: 9,
    Ten: 10,
  };
  /** A sentence that begins by counting what a list after it holds: "Five things follow". */
  const COUNTS = new RegExp(
    `\\b(${Object.keys(NUMBERS).join("|")}) (?:things|limits|settings|files|steps|ways|lines|checks|kinds|places|halves|images|jobs|of them|more)\\b`,
  );

  type Readme = Readonly<{ at: string; lines: readonly string[] }>;

  /** Every README the templates hold, by where it is, as lines. */
  const readmes = async (): Promise<readonly Readme[]> =>
    (
      await Promise.all(
        templateIds.map(async (id) => {
          const root = builtIn(id).root;
          const found = (await readdir(root, { recursive: true })).filter((path) =>
            /(^|[\\/])README\.md$/.test(path),
          );

          return Promise.all(
            found.map(async (path) => {
              const at = path.replaceAll("\\", "/");
              const [option, choice] = at.split("/");

              // A layer's is read as the README it makes, which is what has
              // lists: its own file is blocks, and a list may begin in one
              // of them and be counted by a sentence of the base's.
              return {
                at: `${id}/${at}`,
                lines: (
                  await heldReadme(
                    id,
                    at === "base/README.md" || option === undefined || choice === undefined
                      ? undefined
                      : { option, choice },
                  )
                ).split("\n"),
              };
            }),
          );
        }),
      )
    ).flat();

  /**
   * Every list a sentence counts: how many it says, and how many items the
   * list holds. The list is the first run of items begun within a few lines
   * of the sentence, up to the first line that is neither an item, nor more
   * of one (indented), nor empty.
   */
  const counted = (
    lines: readonly string[],
  ): readonly Readonly<{ line: number; said: number; items: number }>[] =>
    lines.flatMap((line, at) => {
      const said = NUMBERS[COUNTS.exec(line)?.[1] ?? ""];
      const begins = lines.slice(at + 1, at + 8).findIndex((next) => next.startsWith("- "));

      if (said === undefined || begins === -1) return [];

      const rest = lines.slice(at + 1 + begins);
      const ends = rest.findIndex(
        (next) => !(next.startsWith("- ") || /^\s+\S/.test(next) || next === ""),
      );

      return [
        {
          line: at + 1,
          said,
          items: rest
            .slice(0, ends === -1 ? rest.length : ends)
            .filter((next) => next.startsWith("- ")).length,
        },
      ];
    });

  it("begins every item on a line of its own", async () => {
    const all = await readmes();

    // Each template has one, and the Rust whole app one for each way of
    // asking who is calling.
    expect(all.map((readme) => readme.at)).toEqual(
      expect.arrayContaining([
        "service/base/README.md",
        "fullstack/base/README.md",
        "rust-service/base/README.md",
        "rust-fullstack/base/README.md",
        "rust-fullstack/auth/oidc/README.md",
        "rust-fullstack/auth/client-certificate/README.md",
      ]),
    );
    // An item that names what it is about begins `- **`. Anywhere but at
    // the start of a line, after nothing or after the indent of an item
    // inside another, it is the end of whatever is before it.
    expect(
      all.flatMap(({ at, lines }) =>
        lines.flatMap((line, index) =>
          /\S\s*- \*\*/.test(line) ? [`${at}:${index + 1}: ${line.slice(0, 80)}`] : [],
        ),
      ),
    ).toEqual([]);
  });

  it("holds as many items in a list as the sentence before it says", async () => {
    const all = (await readmes()).map(({ at, lines }) => ({ at, lists: counted(lines) }));

    // Found, in every one of them: a check that reads nothing passes. The
    // Java service's is shorter, and counts no list.
    all
      .filter(({ at }) => !at.startsWith("spring-service/"))
      .forEach(({ at, lists }) => {
        expect(lists.length, at).toBeGreaterThan(3);
      });
    expect(
      all.flatMap(({ at, lists }) =>
        lists
          .filter(({ said, items }) => said !== items)
          .map(({ line, said, items }) => `${at}:${line} says ${said} and lists ${items}`),
      ),
    ).toEqual([]);
  });
});

// What a created Java service is deployed with. Its numbers are each said in more than one file,
// and the one that is wrong is found on the day a server is killed in the middle of a request.
describe("the Java service as it is deployed", () => {
  const WAYS = ["none", "oidc", "client-certificate"] as const;
  const reading = async (
    id: "spring-service" | "rust-service",
    auth: (typeof WAYS)[number] = "none",
  ): Promise<ReadonlyMap<string, string>> =>
    new Map(
      (await readTemplate(id, { name: "depot", cli: "*", api: "x" }, { auth })).map(
        ({ path, content }) => [path, content],
      ),
    );
  /** The one number a pattern finds in a file, or a failed test. */
  const number = (text: string | undefined, pattern: RegExp): number => {
    const found = [...(text ?? "").matchAll(pattern)].map(([, digits]) => Number(digits));

    expect(found, String(pattern)).toHaveLength(1);
    return found[0] ?? Number.NaN;
  };

  it("builds with one Corretto image and runs on another with no compiler, each named once and by its digest", async () => {
    const dockerfile = (await reading("spring-service")).get("Dockerfile") ?? "";

    expect(dockerfile).toMatch(
      /^ARG BUILD_IMAGE=amazoncorretto:17-al2023-jdk@sha256:[0-9a-f]{64}$/m,
    );
    expect(dockerfile).toMatch(
      /^ARG RUNTIME_IMAGE=amazoncorretto:17-al2023-headless@sha256:[0-9a-f]{64}$/m,
    );
    expect(dockerfile).not.toMatch(/^ARG \w*VERSION\b/m);
    expect(dockerfile.split("\n").filter((line) => line.startsWith("FROM "))).toEqual([
      "FROM ${BUILD_IMAGE} AS build",
      "FROM ${RUNTIME_IMAGE}",
    ]);
    // By number, which is what a cluster can tell is not root.
    expect(dockerfile).toMatch(/^USER 10001:10001$/m);
    // Asked of the container itself, whatever proxy Docker hands it.
    expect(dockerfile).toMatch(/^ {2}CMD \["curl", .*"--noproxy", "\*", .*\/health"\]$/m);
    // Java is the first process, so that the signal to stop reaches it.
    expect(dockerfile).toMatch(/^ENTRYPOINT \["java", "-XX:MaxRAMPercentage=50", /m);
    // And what starts the image is not sent to its build: it copies all it is sent.
    expect(dockerfile).toContain("\nCOPY . .\n");
    expect((await reading("spring-service")).get(".dockerignore")).toMatch(/^compose\.yaml$/m);
  });

  it("is given longer to stop than it takes, by the one number, wherever one is said", async () => {
    const files = await reading("spring-service");
    const api = files.get("deploy/kubernetes/base/api.yaml");
    const given = number(api, /^ +terminationGracePeriodSeconds: (\d+)$/gm);
    const drain = number(api, /- name: DRAIN_SECONDS\n +value: "(\d+)"/g);
    const settings = files.get("src/main/resources/application.properties");
    const inFlight = number(settings, /^spring\.lifecycle\.timeout-per-shutdown-phase=(\d+)s$/gm);

    expect(settings).toMatch(/^server\.shutdown=graceful$/m);
    // 20 is what its files say they allow for letting go of Tomcat and the database.
    expect(given).toBeGreaterThanOrEqual(drain + inFlight + 20);
    expect(number(files.get("compose.yaml"), /^ +stop_grace_period: (\d+)s$/gm)).toBe(given);
    expect(files.get("README.md")).toContain(`give it ${given} seconds: ${drain} to go on`);
  });

  // An address that is not the service's is a pod that is never ready, and one that asks the
  // database in the place of the other is every pod killed when the database is away.
  it("is asked whether it is ready where that is answered, and whether it is up where that is", async () => {
    const api = (await reading("spring-service")).get("deploy/kubernetes/base/api.yaml") ?? "";
    const asked = Object.fromEntries(
      [...api.matchAll(/^ +(\w+Probe):\n +httpGet:\n +path: (\S+)$/gm)].map(([, probe, path]) => [
        probe,
        path,
      ]),
    );

    expect(asked).toEqual({
      startupProbe: "/health",
      readinessProbe: "/health/ready",
      livenessProbe: "/health",
    });
  });

  it("has Tomcat's folder to write to, in each pod that may write to nothing else", async () => {
    const files = await reading("spring-service");

    ["api", "migrate"].forEach((name) => {
      const text = files.get(`deploy/kubernetes/base/${name}.yaml`) ?? "";

      expect(text, name).toContain("readOnlyRootFilesystem: true\n");
      expect(text, name).toMatch(/- name: tmp\n +mountPath: \/tmp\n/);
      expect(text, name).toMatch(/- name: tmp\n +emptyDir:/);
    });
  });

  // Java 17 has no post-quantum key exchange. Offered that alone, the migrations cannot connect,
  // and nothing starts.
  it("is offered a key exchange Java 17 has, wherever it is given a Postgres", async () => {
    const files = await reading("spring-service");

    ["compose.yaml", "deploy/kubernetes/local/postgres.yaml"].forEach((path) =>
      expect(files.get(path), path).toMatch(/- ssl_groups=X25519MLKEM768:X25519\n/),
    );
  });

  // The policies are the Rust service's, word for word but for the port and for what is said of
  // AWS: a mend to one of them that leaves the other as it was is half of a mend.
  it.each(WAYS)("is shut in by the policies the Rust service is, with auth %s", async (auth) => {
    const java = await reading("spring-service", auth);
    const rust = await reading("rust-service", auth);
    const said = (text: string | undefined): readonly string[] =>
      (text ?? "").split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
    const paths = ["network", "identity", "namespace", "kustomization"].map(
      (name) => `deploy/kubernetes/base/${name}.yaml`,
    );

    expect(said(java.get(paths[0] ?? "")).length).toBeGreaterThan(20);
    paths.forEach((path) => expect(said(java.get(path)), path).toEqual(said(rust.get(path))));
    // And nothing in any file of its deployment sends the reader to one it does not have.
    expect(
      [...java].filter(
        ([path, text]) =>
          path.startsWith("deploy/") && /\.\.\/aws|terraform|auth\.rs|3000/.test(text),
      ),
    ).toEqual([]);
  });
});

// The same app in front of the Rust service. That the parts are in it as the
// parts have them, and the service as the Rust template has it, is held
// above, where what templates are put together from is. This is what is the
// template's own: everything that has to know the project is two halves.
describe("the whole-app template over the Rust service", () => {
  const variables = { name: "depot", cli: "*", api: "axum" };
  /** The ways of asking who is calling that the template is created with. */
  const WAYS = ["none", "oidc", "client-certificate"] as const;
  type Way = (typeof WAYS)[number];
  const readme = (id: TemplateId): Promise<string> => heldReadme(id);
  /**
   * The template's README for one way of asking, as the template holds it:
   * the base's for open routes, and for each other way the base's with that
   * way's blocks in it.
   */
  const told = (way: Way): Promise<string> => heldReadme("rust-fullstack", way);
  const sections = (text: string): readonly string[] =>
    text.split("\n").filter((line) => line.startsWith("## "));
  const reading = async (id: TemplateId, way: Way = "none"): Promise<(path: string) => string> => {
    const files = await readTemplate(id, variables, { auth: way });

    return (path) => files.find((file) => file.path === path)?.content ?? "";
  };
  /** What a file of YAML says: its lines that are not comments and not empty. */
  const said = (text: string): readonly string[] =>
    text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));

  it("is created each way the service under it is, and writes what is for a browser into the app's package", () => {
    // Every way the Rust service asks who is calling, which is every way
    // the TypeScript whole app is created too. Each is listed because the
    // template has its own half of it: the cases below hold what that is.
    expect(templates["rust-fullstack"].options).toEqual({
      auth: [...WAYS],
      ui: templates.fullstack.options.ui,
      tests: templates.fullstack.options.tests,
    });
    expect(templates["rust-fullstack"].options.auth).toEqual(
      templates["rust-service"].options.auth,
    );
    expect(templates["rust-fullstack"].options.auth).toEqual(templates.fullstack.options.auth);
    expect(templates["rust-fullstack"].config.web).toEqual({
      state: "zustand",
      ui: "mui",
      list: "page",
      out: "web/src/resources",
      app: "web/src/web/pages.tsx",
      theme: { mode: "light" },
    });
    // The service's half of the config is the Rust template's, with the
    // client the app's pages call it through.
    expect(templates["rust-fullstack"].config.server).toEqual({
      ...templates["rust-service"].config.server,
      client: "fetch",
    });
    expect(templates["rust-fullstack"].config.resources).toEqual(
      templates["rust-service"].config.resources,
    );
  });

  // The brief this template was written to: nothing is installed in its
  // projects that is not installed in the TypeScript whole app's, at the same
  // ranges. A package only this template named would be one whose floor the
  // advisory check reads from this manifest alone, and whose every release
  // nothing else here is built or tested with.
  it.each(WAYS)(
    "installs for the app only what the TypeScript whole app installs, at the same ranges, created with --auth %s",
    async (way) => {
      type Manifest = Readonly<{
        scripts: Readonly<Record<string, string>>;
        dependencies?: Readonly<Record<string, string>>;
        devDependencies?: Readonly<Record<string, string>>;
      }>;
      const of = await reading("rust-fullstack", way);
      const app = JSON.parse(of("web/package.json")) as Manifest;
      const node = JSON.parse(
        (
          await readTemplate("fullstack", { name: "depot", cli: "*", api: "Hono" }, { auth: way })
        ).find((file) => file.path === "package.json")?.content ?? "{}",
      ) as Manifest;
      const known = { ...node.dependencies, ...node.devDependencies };
      const open = JSON.parse((await reading("rust-fullstack"))("web/package.json")) as Manifest;

      // All of it is what the app is built and tested with. What serves it
      // imports no package, so nothing is installed where it runs.
      expect(app.dependencies).toBeUndefined();
      expect(Object.keys(app.devDependencies ?? {}).length).toBeGreaterThan(10);
      expect(
        Object.entries(app.devDependencies ?? {}).filter(([name, range]) => known[name] !== range),
      ).toEqual([]);
      // formation is a command here and not a dependency of either half.
      expect(app.devDependencies).not.toHaveProperty("@formationjs/cli");
      // The scripts the TypeScript whole app has for its app, by the same
      // names, and the service started where the crate is.
      expect(app.scripts).toMatchObject({
        dev: node.scripts["dev"],
        "dev:web": node.scripts["dev:web"],
        "build:web": node.scripts["build:web"],
        "start:web": node.scripts["start:web"],
        typecheck: node.scripts["typecheck"],
        test: node.scripts["test"],
        sbom: node.scripts["sbom"],
        "dev:api": "cd .. && cargo run",
      });
      // What a way of signing in adds to that, and nothing else: to check
      // tokens, the library the app signs in with and what runs the provider
      // it develops against, which the TypeScript service's own half already
      // installs there and nothing of a crate's does here.
      expect(
        Object.keys(app.devDependencies ?? {}).filter(
          (name) => !Object.keys(open.devDependencies ?? {}).includes(name),
        ),
      ).toEqual(way === "oidc" ? ["oauth4webapi", "tsx"] : []);
      expect(
        Object.entries(app.scripts).filter(([name, script]) => open.scripts[name] !== script),
      ).toEqual(way === "oidc" ? [["dev:identity", node.scripts["dev:identity"]]] : []);
      // No crate is added for it either: the service's are the Rust
      // template's for the same way.
      expect(of("Cargo.toml")).toBe((await reading("rust-service", way))("Cargo.toml"));
    },
  );

  it("tests the app against the service cargo built, and says to build it where it has not been", async () => {
    const of = await reading("rust-fullstack");
    const helper = of("web/test/service.ts");

    // The crate's own name, which is the program's.
    expect(helper).toContain('const PROGRAM = "depot";');
    // Looked for before anything is started, and said in a sentence: a test
    // of the app must fail on a service that is not built, and not wait.
    expect(helper).toMatch(/if \(!existsSync\(program\)\) \{[^]*?run "cargo build" in /);
    // The sentence names the one setting that changes where it looks, for
    // somebody whose cargo builds somewhere else, and the README says the
    // same where it describes the tests.
    expect(helper).toMatch(/run "cargo build" in [^\n]*CARGO_TARGET_DIR set to the folder/);
    expect(await readme("rust-fullstack")).toMatch(
      /run them with `CARGO_TARGET_DIR` set to the folder that holds `debug\/`/,
    );
    // A port of its own, on this machine alone, a stop that does not wait,
    // and no database of anybody's: each of those names taken out of what
    // the shell holds in any case of letters, since Windows reads
    // `database_url` as the same name.
    expect(helper).toContain('const SET = { PORT: "0", HOST: "127.0.0.1", DRAIN_SECONDS: "0" };');
    // Nor a time limit or a way of writing lines that a shell was left
    // holding: each changes what a test sees.
    // Nor the file a database's password is read from: with no database
    // the service does not start over one, and no test would begin.
    expect(helper).toContain(
      'const TAKEN_AWAY = [\n  "DATABASE_URL",\n  "DATABASE_PASSWORD_FILE",\n  "REQUEST_TIMEOUT_SECONDS",\n  "LOG_FORMAT",\n];',
    );
    // Nor anybody's word on who is calling: every setting either way of
    // asking reads is the test's to say, or is not said.
    expect(helper).toContain('const TAKEN_AWAY_BY_START = ["OIDC_", "CLIENT_CERT_"];');
    expect(helper).toContain("filter(([name]) => !takenAway(name))");
    expect(helper).toContain("name.toUpperCase()");
    // And what a test says is who is calling and nothing else: the names
    // this file settles are taken out of that too, under any spelling,
    // before the ones it sets are written.
    expect(helper).toMatch(
      /Object\.entries\(told\)\.filter\(\(\[name\]\) => !settled\(name\)\)\),\n {2}\.\.\.SET,\n/,
    );
    expect(of("web/test/service.test.ts")).toMatch(
      /startService\(process\.execPath, \["-e", SAYS_ITS_SETTINGS\], 1, \{\n\s+DATABASE_URL: "[^"]+",\n\s+database_url: "[^"]+",/,
    );
    // The service is not left running by a run that ends early, or by a
    // program that will not end when it is asked to.
    expect(helper).toContain('process.once("exit", withThisProcess);');
    expect(helper).toContain('setTimeout(() => child.kill("SIGKILL"), STOPS_WITHIN)');
    // Which folder holds a resource's example is read from where the
    // service lists them, and not made from the page's path: the two differ
    // wherever a resource's name is more than one word.
    expect(helper).not.toContain('join(RESOURCES, resource, "example.rs")');
    expect(of("web/test/web.test.tsx")).toContain("examplesListed()");
    expect(of("web/test/web.test.tsx")).toContain("examplesHeld()");
    // The line it reads the port from is the line the service prints.
    expect(helper).toContain("/^Listening on http:\\/\\/localhost:(\\d+)/");
    expect(of("src/main.rs")).toContain('"Listening on http://localhost:{} (');
    // Both of the tests that need a service ask that one.
    ["web/test/web.test.tsx", "web/test/in-front.test.tsx"].forEach((path) => {
      expect(of(path)).toContain('from "./service"');
    });
  });

  // A service that asks who is calling does not start until it is told how
  // to find out. So each way has a file that says what the tests start it
  // with and who they call it as, and that is the one file of the app's
  // tests that differs: the helper and the tests of every page are one text.
  it("starts the service for the app's tests knowing somebody, each way it asks, by the settings that way reads", async () => {
    const shared = [
      "web/test/service.ts",
      "web/test/service.test.ts",
      "web/test/web.test.tsx",
      "web/test/in-front.test.tsx",
    ];
    const made = await Promise.all(WAYS.map((way) => reading("rust-fullstack", way)));
    const [open, tokens, certificate] = made;
    /** The settings a caller's file hands the service: each key written in capitals. */
    const handed = (of: (path: string) => string): readonly string[] =>
      [...of("web/test/caller.ts").matchAll(/^ {2}([A-Z][A-Z_]+): /gm)].map(
        (match) => match[1] ?? "",
      );

    made.forEach((of) => {
      shared.forEach((path) => {
        expect(of(path)).not.toBe("");
        expect(of(path)).toBe(open?.(path));
      });
      // The helper starts the service with what that file says, and the
      // tests of the pages call it as whoever that file says.
      expect(of("web/test/service.ts")).toContain('import { caller } from "./caller";');
      expect(of("web/test/service.ts")).toContain("await servedWith(known.settings)");
    });
    // Nobody, and nothing to tell a service that asks nobody.
    expect(handed(open ?? (() => ""))).toEqual([]);
    expect(open?.("web/test/caller.ts")).toContain("settings: {},");
    // The three a service that checks tokens does not start without, and not
    // the one that lets keys be fetched unencrypted from another machine:
    // the provider a test starts is on this one, where the service refuses
    // that setting.
    expect(handed(tokens ?? (() => ""))).toEqual(["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"]);
    // The header a certificate's subject is in, and whose certificates
    // count, as a deployed service is told: the check, and not the
    // arrangement without one.
    expect(handed(certificate ?? (() => ""))).toEqual([
      "CLIENT_CERT_SUBJECT_HEADER",
      "CLIENT_CERT_ISSUER_HEADER",
      "CLIENT_CERT_ISSUERS",
      "CLIENT_CERT_ROLES",
    ]);
    // Each is a setting the service's own module reads, by that name: the
    // two halves are in two languages, and nothing else would say that one
    // had been renamed under the other.
    [tokens, certificate].forEach((of) => {
      expect(
        handed(of ?? (() => "")).filter((name) => !of?.("src/auth.rs").includes(`"${name}"`)),
      ).toEqual([]);
    });
  });

  // The service is another program, in another language, and reads its
  // settings from whatever it is started in. A test of the app must see the
  // service as the helper starts it and nothing of the shell the tests are
  // run from, so each setting the crate reads is one the helper sets, takes
  // away, or leaves to a test to say. The crate's source is read for them
  // here: a setting it begins to read tomorrow fails this until the helper
  // has been told what to do with it.
  it.each(WAYS)(
    "hands the service under the app's tests nothing a shell holds that the service reads, created with --auth %s",
    async (way) => {
      const files = await readTemplate("rust-fullstack", variables, { auth: way });
      const helper = files.find((file) => file.path === "web/test/service.ts")?.content ?? "";
      // A setting's name, as the crate writes one: capitals joined by
      // strokes, in quotes, and the two that are a single word.
      const read = [
        ...new Set(
          files
            .filter((file) => /^src\/.*\.rs$/.test(file.path))
            .flatMap((file) =>
              [...file.content.matchAll(/"((?:[A-Z][A-Z0-9]*_)+[A-Z0-9]+|PORT|HOST)"/g)].map(
                (match) => match[1] ?? "",
              ),
            ),
        ),
      ];
      /** The names in one of the helper's three lists, as its text has them. */
      const listed = (list: string): readonly string[] =>
        [
          ...(
            new RegExp(`const ${list} = [\\[{]([^\\]}]*)[\\]}];`).exec(helper)?.[1] ?? ""
          ).matchAll(/"?([A-Z][A-Z_]+)"?(?=[:,\]]|$)/g),
        ].map((match) => match[1] ?? "");
      const settled = [...listed("SET"), ...listed("TAKEN_AWAY")];
      const starts = listed("TAKEN_AWAY_BY_START");
      // Two kinds of name are not the program's to read when it runs: what
      // cargo says of the crate while it compiles it, and what the crate's
      // own tests read.
      const elsewhere = (name: string): boolean =>
        name.startsWith("CARGO_PKG_") || name === "TEST_DATABASE_URL";

      expect(settled).toEqual([
        "PORT",
        "HOST",
        "DRAIN_SECONDS",
        "DATABASE_URL",
        "DATABASE_PASSWORD_FILE",
        "REQUEST_TIMEOUT_SECONDS",
        "LOG_FORMAT",
      ]);
      expect(starts).toEqual(["OIDC_", "CLIENT_CERT_"]);
      expect(
        read.filter(
          (name) =>
            !elsewhere(name) &&
            !settled.includes(name) &&
            !starts.some((start) => name.startsWith(start)),
        ),
      ).toEqual([]);
      // And each the helper settles is one the crate reads: a name that is
      // none of the service's would be a line that takes nothing away.
      expect(settled.filter((name) => !read.includes(name))).toEqual([]);
      // The settings about who is calling are found too, where there are any,
      // so the reading above is not one that finds nothing.
      expect(read.some((name) => starts.some((start) => name.startsWith(start)))).toBe(
        way !== "none",
      );
    },
  );

  it("signs somebody in at the real service in the app's tests, with the files each way has and no other's", async () => {
    const files = async (way: Way): Promise<readonly string[]> =>
      (await readTemplate("rust-fullstack", variables, { auth: way }))
        .map((file) => file.path)
        .filter((path) => /^web\/(test|dev)\//.test(path))
        .sort();
    const open = await files("none");
    const added = async (way: Way): Promise<readonly string[]> =>
      (await files(way)).filter((path) => !open.includes(path));

    // The provider to develop against is the parts', and the test that signs
    // in is this template's. The test of what serves the app is told is no
    // longer one of these: every way has one, since which headers the
    // service is sent is each way's to say.
    expect(open).toContain("web/test/front-settings.test.ts");
    expect(await added("oidc")).toEqual([
      "web/dev/clients.ts",
      "web/dev/identity.ts",
      "web/dev/serve-identity.ts",
      "web/test/client.test.ts",
      "web/test/identity.test.ts",
      "web/test/sign-in.test.tsx",
      "web/test/waited.test.tsx",
    ]);
    expect(await added("client-certificate")).toEqual([
      "web/test/certificate.test.tsx",
      "web/test/waited.test.tsx",
    ]);

    const tokens = await reading("rust-fullstack", "oidc");
    const certificate = await reading("rust-fullstack", "client-certificate");

    // The service these ask is the program, started: there is no module of
    // it to import, as the TypeScript whole app's tests import theirs.
    [tokens("web/test/sign-in.test.tsx"), certificate("web/test/certificate.test.tsx")].forEach(
      (test) => {
        expect(test).toContain('import { ROLES, servedWith } from "./service";');
        expect(test).not.toMatch(/from "\.\.\/src\/(app|auth|listen)"/);
        // And through what serves the app, line by line as a proxy sends them.
        expect(test).toContain('import { front } from "../src/front";');
        expect(test).toContain('headers: ["Host", "app.test", ...lines],');
      },
    );
    // The provider is the one the project develops against, on a port of
    // its own, and the service is told that one.
    expect(tokens("web/test/sign-in.test.tsx")).toContain("await servedWith(toldOf(provider))");
    expect(tokens("web/test/caller.ts")).toContain('from "../dev/identity";');
    // What the app sends is the token for calling a service, and the test
    // holds the service to refusing the other, by the line it says so in.
    expect(tokens("web/test/sign-in.test.tsx")).toContain(
      'expect(await callerOf(service, tokens.id_token)).toEqual({ kind: "anonymous" });',
    );
    expect(tokens("web/test/sign-in.test.tsx")).toContain(
      "A token the provider signed was refused: it says it is",
    );
    // A header of the proxy's sent twice is nobody's, whichever came first.
    expect(certificate("web/test/certificate.test.tsx")).toContain(
      "expect(await asking([SUBJECT_HEADER, RICHARD, ...JANES])).toEqual(nobody);",
    );
    expect(certificate("web/test/certificate.test.tsx")).toContain(
      "expect(await asking([...JANES, SUBJECT_HEADER, RICHARD])).toEqual(nobody);",
    );
  });

  // The README is replaced whole, as the TypeScript whole app's is, and is
  // mostly the Rust service's text. Each way of asking who is calling then
  // adds to it, in the places it marks (`blocks.ts`): the README a project
  // is created with is the base's with its way's blocks in it.
  it.each(WAYS)(
    "says in its README everything the Rust service's says, under the same headings, and the app's, created with --auth %s",
    async (way) => {
      const whole = sections(await told(way));
      const created = (await reading("rust-fullstack", way))("README.md");

      expect(
        sections(await readme("rust-service")).filter((heading) => !whole.includes(heading)),
      ).toEqual([]);
      expect(whole).toEqual(expect.arrayContaining(["## The web app", "## Serving the app"]));
      // A section on signing in exactly where somebody does.
      expect(whole.includes("## Signing in")).toBe(way !== "none");
      // And it is the one the project gets, with the project's name in it.
      expect(sections(created)).toEqual(whole);
      expect(created).toContain("# depot\n");
    },
  );

  // The Rust service's README speaks of two ways of asking who is calling in
  // one text, for a project created with either or with neither. Said to a
  // project created with open routes they would be instructions for files
  // it does not have.
  it("describes no way of signing in, in the README of a project created with open routes", async () => {
    const text = await told("none");

    expect(text).not.toMatch(/--auth\b/);
    expect(text).not.toContain("/whoami");
    expect(text).not.toContain("Callers with a certificate");
    expect(text).not.toContain("## Signing in");
    expect(text).toMatch(/## Who is calling\n\nNobody is asked\./);
  });

  // And said to a project created with one of them, the other would be
  // settings its service does not read and files it does not have.
  it("describes the way of signing in a project was created with, in its README, and not the other", async () => {
    const tokens = await told("oidc");
    const certificate = await told("client-certificate");

    [tokens, certificate].forEach((text) => {
      // Neither says how it was created: it is, and its README is of it.
      expect(text).not.toMatch(/--auth\b/);
      expect(text).not.toContain("Nobody is asked.");
      expect(text).toContain("/api/whoami");
    });
    expect(tokens).toMatch(/## Who is calling\n\nEvery request carries a token/);
    expect(tokens).toContain('"server": { "auth": "oidc" }');
    expect(tokens).toContain("| `OIDC_JWKS_URL`");
    expect(tokens).toContain("`web/dev/identity.ts`");
    expect(tokens).toContain("`web/test/sign-in.test.tsx`");
    expect(tokens).not.toMatch(/CLIENT_CERT_|client-certificate|Callers with a certificate/);
    expect(tokens).not.toContain("certificate.test.tsx");
    expect(certificate).toMatch(/## Who is calling\n\nA proxy in front of the project checks/);
    expect(certificate).toContain('"server": { "auth": "client-certificate" }');
    expect(certificate).toContain("| `CLIENT_CERT_SUBJECT_HEADER`");
    expect(certificate).toContain("#### Callers with a certificate");
    expect(certificate).toContain("`web/test/certificate.test.tsx`");
    expect(certificate).not.toMatch(/OIDC_|"auth": "oidc"|identity provider's/);
    expect(certificate).not.toMatch(/sign-in\.test\.tsx|web\/dev\//);
  });

  // Three files, of fifteen hundred lines and more, that are mostly one text. What
  // keeps them one is this: every paragraph the README for open routes has
  // is in the other two as it stands there, but for the ones named here by
  // how they begin, each of which says something of who is calling that is
  // not so of a project that asks. A change to the first that is not made in
  // the others fails here, by the paragraph.
  it("keeps the README for each way of signing in to the one for open routes, but for what is said of who is calling", async () => {
    const paragraphs = (text: string): readonly string[] => text.split(/\n{2,}/);
    const open = paragraphs(await told("none"));
    /** How a paragraph begins: enough of it to say which it is. */
    const begun = (paragraph: string): string => paragraph.slice(0, 48);
    const replaced = async (way: Way): Promise<readonly string[]> => {
      const held = paragraphs(await told(way));

      return open.filter((paragraph) => !held.includes(paragraph)).map(begun);
    };
    // What both say otherwise: how the project is started, what is asked of
    // it with no name, who is looking, what the tests start, what the
    // service is handed and by whom (which headers, and why a header that
    // arrived twice is handed on as two), what the logs name, what has been
    // applied, and everything under Who is calling and on the record.
    const both = [
      "```bash\ncargo run         # the API alone: http:",
      "`npm run dev` starts both and stops both: the AP",
      "`cargo run` needs no database. With `DATABASE_UR",
      "| Path                           | What it is   ",
      "When something goes wrong it is said where it ha",
      "**Who is looking.** `web/src/web/session.ts` is ",
      "- `test/web.test.tsx` draws the app in a browser",
      "**What the service is handed.** A request's head",
      "A header on the list is handed on as it arrived:",
      "To serve `web/dist/web/` from something else (a ",
      "| Policy                                        ",
      "- **Nothing lets a request in.** `kubectl port-f",
      "**These logs say where people came from.** An ad",
      "- **The certificate for the name.** With `zone_i",
      "That addition is held to less than either of the",
      "Newer than the runs before 10 December 2026, and",
      "- **That both images are pulled.** The overlay w",
      'Nobody is asked. `"auth": "none"`, under `"serve',
      "The service is the one `--template rust-service`",
      "- `src/auth.rs`, which identifies nobody, and is",
      'Writing another `"auth"` into the config and syn',
      "- **Who.** This project's routes are open (`\"aut",
      "An entry for a read is an entry like any other: ",
      "One thing comes with it, and it is yours to weig",
      "- **The record gets much larger.** Most of what ",
      "That is not decided here. How long entries are k",
      "One limit, of this record with reads in it as wi",
      "- **A request the time limit gave up on may be o",
      "`cargo test` holds the project to it: each resou",
    ];
    // To check tokens: the keys a request's time covers the fetching of,
    // what the app is told where it is served, the one policy that is the
    // project's to fill in, and what an apply stops at.
    const tokens = [
      "- **Its answer.** A request with no answer begun",
      "- **Serves the built app.** The files are read o",
      "| Setting               | What it is            ",
      "Four things follow from starting shut.",
      "`deploy/kubernetes/aws-door/` is everything `dep",
      "**None of this has been applied to AWS for a pro",
    ];
    // To go by a certificate: the way in, which checks them.
    const certificates = ["Nothing above can be reached from outside the cl"];
    /** In the order the README has them. */
    const inOrder = (begins: readonly string[]): readonly string[] =>
      open.map(begun).filter((beginning) => begins.includes(beginning));

    expect(await replaced("oidc")).toEqual(inOrder([...both, ...tokens]));
    expect(await replaced("client-certificate")).toEqual(inOrder([...both, ...certificates]));
    // Most of it is one text: what is replaced is a small part of what there is.
    expect(open.length).toBeGreaterThan(200);
  });

  // What a README says has been run for its reader has to be what is run.
  // One journey builds this template's two images and deploys them
  // (scripts/clean-room-rust.mjs --template rust-fullstack), and it walks
  // the project that signs nobody in and no other. So all three say what it
  // holds, in the same words, which the test above keeps; and the two for a
  // way of signing in say after it that the walk was not of their project,
  // and still tell their reader which first steps nobody has taken for them.
  // Without this the paragraphs written for the first project read, in the
  // other two, as a claim about a project nobody has deployed. And none of
  // the three still says what all three said before there was such a walk.
  it("says in each README what the walk to a cluster holds, and for a way of signing in that it was not of that project", async () => {
    const [open, tokens, certificate] = await Promise.all([
      told("none"),
      told("oidc"),
      told("client-certificate"),
    ]);

    [open, tokens, certificate].forEach((text) => {
      expect(text).toContain("One check of formation's goes further, each time formation changes");
      expect(text).toContain("What that walk does not show.");
      expect(text).not.toContain("No run of formation's goes further");
    });
    [tokens, certificate].forEach((text) => {
      expect(text).toContain("**That walk is not of this project.**");
    });
    // The one that checks tokens has a journey of its own
    // (--template rust-fullstack --auth oidc), as far as a cluster in a
    // container, and its README said nobody had built its images. Its
    // overlay for AWS is applied on that cluster too, with the file that
    // says which provider filled in. What it names as not done is what that
    // journey does not do: an apply to AWS, keys over HTTPS to a pod, and
    // anybody signing in past the project's own tests.
    expect(tokens).toContain("**A second walk is of a project created as this one was**");
    expect(tokens).toMatch(/alone as far as a cluster in a container/);
    expect(tokens).toMatch(
      /the same is asked through what serves the app, under `\/api`, and the page it\s+sends has to name the provider and the app's name there/,
    );
    expect(tokens).toMatch(
      /first applied as it was created, which has to fail on the one\s+policy/,
    );
    expect(tokens).toMatch(/the page it sends has to name the provider the servers were told/);
    expect(tokens).toMatch(/Then its overlay for AWS is applied on that cluster/);
    expect(tokens).toMatch(/`deploy\/kubernetes\/aws\/identity\.yaml` has to make nothing/);
    expect(tokens).toMatch(
      /with one line more that\s+is not yours to add: `OIDC_JWKS_UNENCRYPTED`/,
    );
    expect(tokens).toMatch(/the same record asked for with no token\s+has to be refused/);
    expect(tokens).toMatch(/a pod that serves the app has to send a page naming the provider/);
    expect(tokens).toMatch(/The overlay with a way in is built with that ConfigMap in it/);
    expect(tokens).toMatch(/What neither walk has done is apply this project to AWS/);
    expect(tokens).not.toMatch(/hand this project's overlays for AWS to a cluster/);
    expect(tokens).toMatch(/Nor has either fetched keys over HTTPS from a pod/);
    expect(tokens).toMatch(/And past the project's own tests nobody signs in/);
    expect(tokens).toMatch(/are checks nobody has run for\s+you/);
    expect(tokens).not.toContain("Nobody has built this project's images");
    expect(tokens).not.toMatch(/both are\s+yours to run/);
    // The one that goes by a certificate has a journey of its own too
    // (--template rust-fullstack --auth client-certificate), as far as a
    // cluster in a container, and its README said nobody had built its
    // images. Its overlay with a way in is applied on that cluster too,
    // told that certificates are checked. What it names as not done is what
    // that journey does not do: a load balancer in front of it, and a
    // caller with no headers asked of the app's own pods on the cluster.
    expect(certificate).toContain("**A second walk is of a project created as this one was**");
    expect(certificate).toMatch(/alone as far as a cluster in a container/);
    expect(certificate).toMatch(
      /In compose the same is asked through what serves\s+the app, under `\/api`/,
    );
    expect(certificate).toMatch(/a\s+caller who sent none has to stay nobody on the way/);
    expect(certificate).toMatch(/A pod that serves the app is asked there for a list as somebody/);
    expect(certificate).toMatch(/Then the overlay with a way in is applied on that cluster/);
    expect(certificate).toMatch(
      /The overlay for AWS alone is held to telling the servers\s+nothing/,
    );
    expect(certificate).toMatch(/and with the made-up names\s+`local\/identity\.yaml` offers/);
    expect(certificate).toMatch(
      /A pod that\s+serves the app is then asked for a list with the two headers/,
    );
    expect(certificate).toMatch(
      /What neither walk has done is put a load balancer in front of this project/,
    );
    expect(certificate).not.toMatch(/hand this project's overlays for AWS to a cluster/);
    expect(certificate).toMatch(/are checks nobody has run for you/);
    expect(certificate).toMatch(
      /Nor has the second asked a pod that serves the app, on the cluster/,
    );
    expect(certificate).not.toContain("Nobody has built this project's images");
    expect(certificate).not.toMatch(/both are\s+yours to run/);
    expect(open).not.toContain("That walk is not of this project");
    expect(open).not.toContain("checks nobody has run for you");
    // Its Terraform's tests and its overlays are run by that walk, and it
    // was once told they were its own to run.
    expect(open).not.toContain("both are yours to run");
  });

  it.each(WAYS)(
    "names in its README only headings it has and files of the app's that the project has, created with --auth %s",
    async (way) => {
      const text = await told(way);
      const files = (await readTemplate("rust-fullstack", variables, { auth: way })).map(
        (file) => file.path,
      );
      // A heading's address, as GitHub makes it.
      const addresses = text
        .split("\n")
        .filter((line) => /^#{1,4} /.test(line))
        .map((line) =>
          line
            .replace(/^#+ /, "")
            .toLowerCase()
            .replace(/[^\w\- ]/g, "")
            .replaceAll(" ", "-"),
        );
      const linked = [...text.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1] ?? "");
      // A path under web/ that is written out whole: not a pattern (`<name>`),
      // not a folder, not something a build or an install leaves there, and
      // not the module of pages, which a sync writes and no template holds.
      const named = [...text.matchAll(/`(web\/[\w./-]+)`/g)]
        .map((match) => match[1] ?? "")
        .filter(
          (path) =>
            !path.endsWith("/") &&
            !/^web\/(dist|package-lock\.json)/.test(path) &&
            !generatedForApp(templates["rust-fullstack"].config.web?.app).includes(path),
        );

      expect(linked.length).toBeGreaterThan(5);
      expect(linked.filter((address) => !addresses.includes(address))).toEqual([]);
      expect(named.length).toBeGreaterThan(10);
      expect([...new Set(named)].filter((path) => !files.includes(path))).toEqual([]);
    },
  );

  it("runs in containers as the Rust service does, with the app in front from an image of its own", async () => {
    const compose = (id: TemplateId): Promise<string> =>
      readFile(join(builtIn(id).root, "base", "compose.yaml"), "utf8");
    const whole = said(await compose("rust-fullstack"));
    const web = whole.indexOf("  web:");
    const after = whole.indexOf("volumes:");

    expect(web).toBeGreaterThan(0);
    expect([...whole.slice(0, web), ...whole.slice(after)]).toEqual(
      said(await compose("rust-service")),
    );
    // All of it: built from the app's own folder, told where the service is
    // by its name among the containers, and published where the TypeScript
    // whole app publishes its own. And told where somebody signs in, from
    // the shell the service is told from: what serves the app is a second
    // container here, and a provider said to one of the two alone is an app
    // that sends nobody to sign in, in front of a service that asks.
    expect(whole.slice(web, after)).toEqual([
      "  web:",
      "    build: ./web",
      "    stop_grace_period: 45s",
      "    environment:",
      '      PORT: "8080"',
      "      API_URL: http://api:3000",
      "      OIDC_ISSUER: ${OIDC_ISSUER:-}",
      "      OIDC_CLIENT_ID: ${OIDC_CLIENT_ID:-}",
      "      OIDC_SCOPE: ${OIDC_SCOPE:-}",
      "      WEB_CONNECT: ${WEB_CONNECT:-}",
      // Which headers a proxy writes, from the shell the service is told
      // them from: what serves the app hands on a header only when it was
      // told of it, and told of none it makes everybody nobody.
      "      CLIENT_CERT_SUBJECT_HEADER: ${CLIENT_CERT_SUBJECT_HEADER:-}",
      "      CLIENT_CERT_ISSUER_HEADER: ${CLIENT_CERT_ISSUER_HEADER:-}",
      "      CLIENT_CERT_VERIFIED_HEADER: ${CLIENT_CERT_VERIFIED_HEADER:-}",
      "      API_FORWARD_HEADERS: ${API_FORWARD_HEADERS:-}",
      "    ports:",
      '      - "127.0.0.1:8080:8080"',
      "    depends_on:",
      "      - api",
    ]);
    // Every setting the app's own module reads there, whichever way the
    // project asks, is one of those: a name the compose file does not hand
    // on is a setting the container never has. The names are read off the
    // module as the capitals it quotes, since it holds some in constants.
    const readBy = async (way: Way): Promise<readonly string[]> =>
      [
        ...(await reading("rust-fullstack", way))("web/src/front-settings.ts").matchAll(
          /"([A-Z][A-Z_]+)"/g,
        ),
      ].map((match) => match[1] ?? "");
    const read = [...new Set((await Promise.all(WAYS.map(readBy))).flat())];

    expect(read).toEqual(
      expect.arrayContaining([
        "OIDC_ISSUER",
        "OIDC_CLIENT_ID",
        "OIDC_SCOPE",
        "CLIENT_CERT_SUBJECT_HEADER",
        "CLIENT_CERT_ISSUER_HEADER",
        "CLIENT_CERT_VERIFIED_HEADER",
        "API_FORWARD_HEADERS",
      ]),
    );
    // Each way reads its own and not another's: a token's project is told
    // nothing of a proxy's headers, and hands none of them on.
    expect((await readBy("oidc")).filter((name) => name.startsWith("CLIENT_CERT_"))).toEqual([]);
    expect((await readBy("none")).filter((name) => /^(CLIENT_CERT|OIDC)_/.test(name))).toEqual([]);
    expect((await readBy("client-certificate")).filter((name) => name.startsWith("OIDC_"))).toEqual(
      [],
    );
    // But for where it listens and how long a stop takes, which the image
    // and this file's own lines settle.
    expect(
      read.filter(
        (name) =>
          !["HOST", "DRAIN_SECONDS"].includes(name) &&
          !whole.slice(web, after).some((line) => line.trim().startsWith(`${name}:`)),
      ),
    ).toEqual([]);
    // The file is one, whichever way the project asks: each way's settings
    // are handed to the service from the shell, set or not.
    await Promise.all(
      WAYS.map(async (way) => {
        expect(said((await reading("rust-fullstack", way))("compose.yaml"))).toEqual(
          said((await reading("rust-fullstack"))("compose.yaml")),
        );
      }),
    );
  });

  it("puts the app on a cluster beside the server, from an image of its own, which each overlay names", async () => {
    const of = await reading("rust-fullstack");
    const under = await reading("rust-service");
    const web = of("deploy/kubernetes/base/web.yaml");
    const local = "deploy/kubernetes/local/kustomization.yaml";
    const aws = "deploy/kubernetes/aws/kustomization.yaml";

    expect(of("deploy/kubernetes/base/kustomization.yaml")).toContain(
      "  - namespace.yaml\n  - web.yaml\n  - api.yaml\n  - migrate.yaml\n  - network.yaml\n  - identity.yaml",
    );
    // Its own image and that image's own command, where the TypeScript whole
    // app starts the server's image another way.
    expect(web).toContain('image: "x-web"');
    expect(said(web).filter((line) => line.trim().startsWith("command:"))).toEqual([]);
    expect(web).toContain('value: "http://x"');
    // Held to what the server's pods are held to.
    [
      "runAsNonRoot: true",
      "readOnlyRootFilesystem: true",
      "allowPrivilegeEscalation: false",
      'drop: ["ALL"]',
      "automountServiceAccountToken: false",
    ].forEach((line) => {
      expect(web).toContain(line);
      expect(of("deploy/kubernetes/base/api.yaml")).toContain(line);
    });
    // Everything else the workload says is what the TypeScript whole app's
    // says: one file, kept in two places, and held here to being one. What
    // differs is which image it runs. It reads the ConfigMap the server
    // reads who to believe from, as that one does, since it is what tells
    // the app's page where to send somebody to sign in.
    expect(web).toContain(
      '          envFrom:\n            - configMapRef:\n                name: "x-identity"\n                optional: true\n',
    );
    expect(of("deploy/kubernetes/base/api.yaml")).toContain('name: "x-identity"');

    const node = said(
      (await readTemplate("fullstack", { name: "depot", cli: "*", api: "Hono" })).find(
        (file) => file.path === "deploy/kubernetes/base/web.yaml",
      )?.content ?? "",
    );

    expect(node.filter((line) => !said(web).includes(line))).toEqual([
      '          image: "x"',
      '          command: ["node", "dist/web-server.js"]',
    ]);
    expect(said(web).filter((line) => !node.includes(line))).toEqual(['          image: "x-web"']);
    // One file, whichever way the project asks.
    await Promise.all(
      WAYS.map(async (way) => {
        expect((await reading("rust-fullstack", way))("deploy/kubernetes/base/web.yaml")).toBe(web);
      }),
    );
    // Each overlay is the Rust service's with the second image named in it.
    const second = {
      [local]: '  - name: "x-web"\n    newName: "x-web"\n    newTag: local\n',
      [aws]: '  - name: "x-web"\n    newTag: "0.1.0-web"\n',
    };

    Object.entries(second).forEach(([overlay, entry]) => {
      expect(of(overlay).split(entry)).toHaveLength(2);
      expect(said(of(overlay).replace(entry, ""))).toEqual(said(under(overlay)));
    });
    // On AWS both are pulled from the one registry Terraform makes: its
    // address is written over the name of every image the project's
    // Deployments run, and the tag is what is left to tell the two apart.
    expect(of(aws)).toContain('labelSelector: "app.kubernetes.io/name=x"');
    expect(of(aws)).toContain("spec.template.spec.containers.*.image");
    expect(of("deploy/terraform/aws/registry.tf")).toBe(under("deploy/terraform/aws/registry.tf"));
  });

  it.each(WAYS)(
    "leads the way in to what serves the app, and not to the server, created with --auth %s",
    async (way) => {
      const of = await reading("rust-fullstack", way);
      const door = of("deploy/kubernetes/aws-door/door.yaml");

      // The Service the load balancer's targets are bound to, the pods that
      // are let hear from it, and the port its security group is opened for.
      expect(door).toContain('  serviceRef:\n    name: "x-web"\n    port: http\n');
      expect(door).toContain(
        '  podSelector:\n    matchLabels:\n      app.kubernetes.io/name: "x"\n      app.kubernetes.io/component: web\n',
      );
      expect(door).not.toContain("app.kubernetes.io/component: api");
      expect(door).toMatch(/\n {10}port: 8080\n/);
      expect(of("deploy/terraform/aws/door-target.tf")).toMatch(/\n {2}door_port = 8080\n/);
      expect(of("deploy/kubernetes/base/web.yaml")).toContain("containerPort: 8080");
      // The part's own two files, as the TypeScript whole app has them.
      const node = await readTemplate(
        "fullstack",
        { name: "depot", cli: "*", api: "Hono" },
        { auth: way },
      );

      ["deploy/kubernetes/aws-door/door.yaml", "deploy/terraform/aws/door-target.tf"].forEach(
        (path) => {
          expect(of(path)).toBe(node.find((file) => file.path === path)?.content);
        },
      );

      // Where a proxy says who is calling, what it is let in to is what
      // decides who can say it. The Rust service's own files for that way let
      // the proxy in to the server, which is right with nothing in front of
      // it. Here the part's are laid over them: the proxy is let in to what
      // serves the app, and the server hears from the app alone.
      const identity = [
        "deploy/kubernetes/base/identity.yaml",
        "deploy/kubernetes/aws-door/identity.yaml",
      ];
      const alone = await reading("rust-service", way);

      if (way === "client-certificate") {
        identity.forEach((path) => {
          expect(of(path)).toBe(node.find((file) => file.path === path)?.content);
          expect(of(path)).not.toBe(alone(path));
        });
        expect(of(identity[0] ?? "")).toMatch(
          /#\s+name: "x-from-proxy"[^]*?#\s+app\.kubernetes\.io\/component: web\n[^]*?#\s+port: 8080\n/,
        );
        expect(of(identity[0] ?? "")).not.toContain("app.kubernetes.io/component: api");
        expect(alone(identity[0] ?? "")).toContain("app.kubernetes.io/component: api");
      } else {
        // Nothing of the way in differs for a service that checks a token
        // itself, or asks nobody: the files are the service's own.
        identity.forEach((path) => {
          expect(of(path)).toBe(alone(path));
        });
      }
    },
  );

  it("checks both halves in CI, the app's against the service it has just built", async () => {
    const of = await reading("rust-fullstack");
    const workflow = of(".github/workflows/ci.yml");
    const under = (await reading("rust-service"))(".github/workflows/ci.yml");
    /**
     * One job of the workflow, from its name to its last line: the comment
     * over the next job is that job's, and is left off.
     */
    const job = (name: string): string =>
      (
        workflow
          .split(/\n(?= {2}[\w-]+:\n {4}runs-on:)/)
          .find((part) => part.startsWith(`  ${name}:`)) ?? ""
      ).replace(/(?:\n(?: *#.*)?)*$/, "");

    expect(
      [...workflow.matchAll(/^ {2}([\w-]+):\n {4}runs-on:/gm)].map((match) => match[1]),
    ).toEqual(["check", "web", "advisories", "web-advisories", "image"]);
    // The service's job is the Rust template's, to the letter.
    expect(job("check")).not.toBe("");
    expect(under).toContain(job("check"));
    // The app's: the service built first, then installed from the lock file,
    // typechecked, tested, built and listed, all in the app's folder.
    const steps = [...job("web").matchAll(/^ {8}run: (.+)$/gm)].map((match) => match[1]);

    expect(steps).toEqual([
      "rustup update stable && rustup default stable",
      "cargo build",
      "npm run typecheck",
      "npm test",
      "npm run build",
      "npm run --silent sbom > sbom.cdx.json",
    ]);
    expect(job("web")).toContain("      - run: npm ci\n        working-directory: web\n");
    expect(job("web").indexOf("cargo build")).toBeLessThan(job("web").indexOf("npm test"));
    expect(job("web").split("working-directory: web\n")).toHaveLength(6);
    expect(job("web")).toContain("cache-dependency-path: web/package-lock.json");
    // Known vulnerabilities are asked of each half, and both images built.
    expect(job("advisories")).toContain("cargo audit");
    expect(job("web-advisories")).toContain(
      "run: npm audit --audit-level=high\n        working-directory: web",
    );
    expect(job("image")).toContain("run: docker build --tag api .\n");
    expect(job("image")).toMatch(/run: docker build --tag web web$/);
    // The Node line CI tests the app on is the one its image runs on.
    expect(/^ARG NODE_IMAGE=node:(\d+)-slim@/m.exec(of("web/Dockerfile"))?.[1]).toBe(
      /node-version: (\d+)/.exec(job("web"))?.[1],
    );
  });
});

// The same crate and the same app as one container: the service serves the
// built app itself, and no Node runs once the project is deployed. What is
// this template's own is everything that has to know that. What is held here
// is that the rest is the Rust service's and the Rust whole app's to the
// letter, so that neither is written a second time, and that the one image
// ends with what it should and nothing it was built with.
describe("the whole-app template over the Rust service, as one container", () => {
  const ID = "rust-fullstack-single";
  const variables = { name: "depot", cli: "*", api: "axum" };
  /** A created project's files, by path. Open routes: the one way this template is created. */
  const filesOf = async (id: TemplateId): Promise<Readonly<Record<string, string>>> =>
    Object.fromEntries(
      (await readTemplate(id, variables, { auth: "none" })).map((file) => [
        file.path,
        file.content,
      ]),
    );
  /** What a file of YAML says: its lines that are not comments and not empty. */
  const said = (text: string): readonly string[] =>
    text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  /** A file of TypeScript without its comments: what it does, whatever it says of itself. */
  const code = (text: string): readonly string[] =>
    text.split("\n").filter((line) => !/^\s*(\/\/|\/\*\*|\*)/.test(line));
  /** The lines of a Dockerfile from one stage's `FROM` to the next, comments left out. */
  const stage = (dockerfile: string, from: string): readonly string[] => {
    const lines = dockerfile.split("\n").filter((line) => !line.startsWith("#") && line !== "");
    const begins = lines.indexOf(from);
    const ends = lines.findIndex((line, at) => at > begins && line.startsWith("FROM "));

    return begins === -1 ? [] : lines.slice(begins, ends === -1 ? lines.length : ends);
  };
  /** Every file under a directory, by its path from there. */
  const filesIn = async (root: string, prefix = ""): Promise<readonly string[]> =>
    (
      await Promise.all(
        (await readdir(join(root, prefix), { withFileTypes: true })).map((entry) =>
          entry.isDirectory()
            ? filesIn(root, `${prefix}${entry.name}/`)
            : Promise.resolve([`${prefix}${entry.name}`]),
        ),
      )
    )
      .flat()
      .sort();

  it("is the Rust service with the app's part beside it, and neither part that is a program in front", () => {
    // `web-front` is the Node program that serves the built app, and
    // `web-door` leads a load balancer to it. This project has no such
    // program: the way in leads to the service, as the service's own files
    // have it.
    expect((builtIn(ID).below ?? []).map((base) => [base.name, base.under])).toEqual([
      ["the rust-service template", undefined],
      ["the web-app part", "web"],
    ]);
    expect(builtIn(ID).below?.[0]?.root).toBe(builtIn("rust-service").root);
    // Each way the Rust whole app is created, which is every way there is
    // of asking who is calling: a choice is listed when the app's half of it
    // is written for a service that serves the app.
    expect(templates[ID].options).toEqual({
      auth: ["none", "oidc", "client-certificate"],
      ui: ["mui", "shadcn"],
      tests: ["none", "playwright"],
    });
    // Generated for exactly as the Rust whole app is.
    expect(templates[ID].config).toEqual(templates["rust-fullstack"].config);
    expect(templates[ID].status).toBe("available");
  });

  it("holds in its own directory what has to know the service serves the app, and a layer for each way of signing in", async () => {
    expect(await filesIn(builtIn(ID).root)).toEqual([
      // For a certificate: what it says in the README, the app's tests of
      // who somebody is taken for, and the two files that say where a caller
      // asks, which behind an app is under /api.
      "auth/client-certificate/README.md",
      "auth/client-certificate/deploy/kubernetes/aws-door/identity.yaml",
      "auth/client-certificate/deploy/kubernetes/base/identity.yaml",
      "auth/client-certificate/web/test/caller.ts",
      "auth/client-certificate/web/test/certificate.test.tsx",
      // For tokens: what it says in the README, what the page is told and
      // the test of that, and the app's tests of signing in, with the
      // provider they sign in at installed for.
      "auth/oidc/README.md",
      "auth/oidc/src/told.rs",
      "auth/oidc/tests/told.rs",
      "auth/oidc/web/package.json",
      "auth/oidc/web/test/caller.ts",
      "auth/oidc/web/test/client.test.ts",
      "auth/oidc/web/test/sign-in.test.tsx",
      "base/Dockerfile",
      "base/README.md",
      "base/_dockerignore",
      "base/_github/workflows/ci.yml",
      "base/compose.yaml",
      "base/schemas/task.json",
      // The crate's half: the module, its place among the crate's modules,
      // the entry point that puts it in front of the API, the count of work
      // in flight with a file being sent added to it, and its tests.
      "base/src/lib.rs",
      "base/src/main.rs",
      "base/src/timeout.rs",
      // What the app is told where it runs, in a file of its own: the one
      // thing here a way of signing in has to say otherwise.
      "base/src/told.rs",
      "base/src/web.rs",
      "base/tests/web.rs",
      // The app's half: a manifest for its package, the step of its build
      // that compresses, and the tests that start the service.
      "base/web/_gitignore",
      "base/web/package.json",
      "base/web/scripts/zip.mjs",
      "base/web/test/caller.ts",
      "base/web/test/in-one.test.tsx",
      "base/web/test/service.test.ts",
      "base/web/test/service.ts",
      "base/web/test/web.test.tsx",
      "formation.template.json",
      // How a browser's run starts the one program, and where that listens.
      "tests/playwright+client-certificate/README.md",
      "tests/playwright+oidc/README.md",
      "tests/playwright/README.md",
      "tests/playwright/web/package.json",
      "tests/playwright/web/test/browser/addresses.ts",
      "tests/playwright/web/test/browser/app.ts",
      "tests/playwright/web/test/browser/program.ts",
      "tests/playwright/web/test/browser/published.ts",
      // What each kit adds to the app's packages, and what the README says of
      // the one that is not the default. The kit's own files are the part's.
      "ui/mui/web/package.json",
      "ui/shadcn/README.md",
      "ui/shadcn/web/package.json",
    ]);
  });

  it("leaves the Rust service under it as it is, every file it is deployed by included, but for the ones that have to know of the app", async () => {
    const [one, service] = await Promise.all([filesOf(ID), filesOf("rust-service")]);

    // Nothing of the service is lost.
    expect(Object.keys(service).filter((path) => !(path in one))).toEqual([]);
    // Every file that differs, by name. Nothing under `deploy/` is among
    // them: on a cluster and on AWS this is the Rust service's one image
    // behind its one Service, and where the built app is, is the image's to
    // say.
    expect(
      Object.keys(service)
        .filter((path) => one[path] !== service[path])
        .sort(),
    ).toEqual([
      ".dockerignore",
      ".github/workflows/ci.yml",
      "Dockerfile",
      "README.md",
      "compose.yaml",
      "src/lib.rs",
      "src/main.rs",
      "src/timeout.rs",
    ]);
    expect(Object.keys(one).filter((path) => path.startsWith("deploy/")).length).toBeGreaterThan(
      20,
    );
    expect(one["deploy/kubernetes/base/web.yaml"]).toBeUndefined();
    // What the probes and the image's own check ask is what the module
    // leaves where it was.
    expect(one["deploy/kubernetes/base/api.yaml"]).toContain("path: /health");
    expect(one["src/web.rs"]).toContain('pub const HEALTH: &str = "/health";');
  });

  // The brief this template was written to: no crate that the Rust service
  // does not already build with. A crate only this template named is one
  // more thing in what is deployed, for the one project that was meant to
  // be deployed as less.
  it("adds no crate to the service's, and uses in what serves the app only crates the service has", async () => {
    const [one, service] = await Promise.all([filesOf(ID), filesOf("rust-service")]);
    const manifest = one["Cargo.toml"] ?? "";
    /** The crates a section of the manifest names. */
    const named = (section: string): readonly string[] =>
      [
        ...(
          new RegExp(`^\\[${section}\\]\\n([^]*?)(?=^\\[|(?![^]))`, "m").exec(manifest)?.[1] ?? ""
        ).matchAll(/^([a-z][\w-]*) *=/gm),
      ].map((match) => (match[1] ?? "").replaceAll("-", "_"));
    /** The crates a file brings in: the first name of each `use`. */
    const used = (path: string): readonly string[] => [
      ...new Set(
        [...(one[path] ?? "").matchAll(/^\s*use ([a-z_]+)::/gm)].map((match) => match[1] ?? ""),
      ),
    ];
    // The crate's own name, as these tests have a project's files written.
    const own = ["std", "super", "crate", "x"];

    expect(manifest).toBe(service["Cargo.toml"]);
    expect(named("dependencies").length).toBeGreaterThan(5);
    expect(used("src/web.rs")).toEqual(expect.arrayContaining(["axum", "url", "uuid"]));
    expect(
      used("src/web.rs").filter(
        (crate) => !own.includes(crate) && !named("dependencies").includes(crate),
      ),
    ).toEqual([]);
    // Its tests may use what the service's tests use, and nothing more.
    expect(
      used("tests/web.rs").filter(
        (crate) =>
          !own.includes(crate) &&
          ![...named("dependencies"), ...named("dev-dependencies")].includes(crate),
      ),
    ).toEqual([]);
  });

  // `src/main.rs`, `src/lib.rs` and `src/timeout.rs` are replaced whole,
  // since a layer cannot add to a file. What keeps each the service's own is
  // this: every line the service's has is in it, in order, so a change to
  // the service's entry point, or to how it counts work, that is not made
  // here fails by the line.
  it("adds to the service's entry point and its list of modules, and takes nothing from either", async () => {
    const [one, service] = await Promise.all([filesOf(ID), filesOf("rust-service")]);
    /** The lines of `whole` that are not, in order, the lines of `part`. */
    const added = (whole: string, part: string): readonly string[] =>
      whole
        .split("\n")
        .reduce<Readonly<{ at: number; added: readonly string[] }>>(
          (so, line) =>
            line === part.split("\n")[so.at]
              ? { at: so.at + 1, added: so.added }
              : { at: so.at, added: [...so.added, line] },
          { at: 0, added: [] },
        ).added;
    /** How many of `part`'s lines are found in `whole`, in order. */
    const kept = (whole: string, part: string): number =>
      whole.split("\n").reduce((at, line) => (line === part.split("\n")[at] ? at + 1 : at), 0);

    ["src/main.rs", "src/lib.rs", "src/timeout.rs"].forEach((path) => {
      expect(kept(one[path] ?? "", service[path] ?? ""), path).toBe(
        (service[path] ?? "").split("\n").length,
      );
    });
    // What is added says so: the module, and the app it serves.
    expect(added(one["src/lib.rs"] ?? "", service["src/lib.rs"] ?? "")).toContain("pub mod web;");
    expect(added(one["src/main.rs"] ?? "", service["src/main.rs"] ?? "")).toEqual(
      expect.arrayContaining([
        "use x::web;",
        "    let site = web::site_from(&setting);",
        "        Some(site) => web::in_front_of(app, site, &work),",
      ]),
    );
    // And to the count of work in flight, one thing: a file that is being
    // sent, so that a stop waits for it as it waits for the API's work.
    expect(added(one["src/timeout.rs"] ?? "", service["src/timeout.rs"] ?? "")).toEqual(
      expect.arrayContaining(["    pub fn sending(&self) -> Sending {", "pub struct Sending {"]),
    );
    // In front of the API as the entry point has finished it, the clock a
    // request is given included: put there before the clock went on, a
    // request under /api would have none.
    const main = one["src/main.rs"] ?? "";

    expect(main.indexOf("timeout::within(")).toBeGreaterThan(0);
    expect(main.indexOf("timeout::within(")).toBeLessThan(main.indexOf("web::in_front_of(app"));
  });

  it("has the app's half of the Rust whole app, without the program that served it and with what the service needs in its place", async () => {
    const [one, pair] = await Promise.all([filesOf(ID), filesOf("rust-fullstack")]);
    const inWeb = (files: Readonly<Record<string, string>>): readonly string[] =>
      Object.keys(files).filter((path) => path.startsWith("web/"));

    // The Node program, its settings, its image and its tests.
    expect(
      inWeb(pair)
        .filter((path) => !(path in one))
        .sort(),
    ).toEqual([
      "web/.dockerignore",
      "web/Dockerfile",
      // The rule that refuses a write from another site, as the Node program
      // keeps it. The service keeps its own, in both shapes (`src/cross_site.rs`).
      "web/src/cross-site.ts",
      "web/src/front-settings.ts",
      "web/src/front.ts",
      "web/src/web-server.ts",
      "web/test/cross-site.test.ts",
      "web/test/front-settings.test.ts",
      "web/test/front.test.ts",
      "web/test/in-front.test.tsx",
    ]);
    // In their place: the compressing the service does not do, and a test of
    // the service as the whole site.
    expect(
      inWeb(one)
        .filter((path) => !(path in pair))
        .sort(),
    ).toEqual(["web/scripts/zip.mjs", "web/test/in-one.test.tsx"]);
    // And of what both have, three differ: the manifest, and the helper that
    // starts the service with its own tests.
    expect(
      inWeb(one)
        .filter((path) => path in pair && one[path] !== pair[path])
        .sort(),
    ).toEqual(["web/package.json", "web/test/service.test.ts", "web/test/service.ts"]);
    // The helper is the Rust whole app's but for one line: the settings
    // about the built app are taken away from a shell too, since told where
    // one is the program moves its API under /api, and every test that asks
    // at the root is answered with a page.
    expect(code(one["web/test/service.ts"] ?? "")).toEqual(
      code(pair["web/test/service.ts"] ?? "").map((line) =>
        line === 'const TAKEN_AWAY_BY_START = ["OIDC_", "CLIENT_CERT_"];'
          ? 'const TAKEN_AWAY_BY_START = ["OIDC_", "CLIENT_CERT_", "WEB_"];'
          : line,
      ),
    );
    expect(one["web/test/service.ts"]).toContain(
      'const TAKEN_AWAY_BY_START = ["OIDC_", "CLIENT_CERT_", "WEB_"];',
    );
    // Its own tests are the Rust whole app's with one case more, which is
    // about that line.
    expect(
      code(pair["web/test/service.test.ts"] ?? "").filter(
        (line) => !code(one["web/test/service.test.ts"] ?? "").includes(line),
      ),
    ).toEqual([]);
    expect(one["web/test/service.test.ts"]).toContain("WEB_ROOT");
    // The test of the whole site starts the real program told of an app,
    // which is the one thing only it may say.
    expect(one["web/test/in-one.test.tsx"]).toContain("WEB_ROOT: built()");
    expect(one["web/test/in-one.test.tsx"]).toContain('from "./service"');
  });

  // Every setting the crate reads is one the helper sets, takes away, or
  // leaves to a test to say, as for the Rust whole app, and the two this
  // template's module reads are among what is found: a third it begins to
  // read under another name fails this until the helper has been told.
  it("hands the service under the app's tests nothing a shell holds that the service reads, where the built app is among it", async () => {
    const one = await filesOf(ID);
    const helper = one["web/test/service.ts"] ?? "";
    const read = [
      ...new Set(
        Object.entries(one)
          .filter(([path]) => /^src\/.*\.rs$/.test(path))
          .flatMap(([, content]) =>
            [...content.matchAll(/"((?:[A-Z][A-Z0-9]*_)+[A-Z0-9]+|PORT|HOST)"/g)].map(
              (match) => match[1] ?? "",
            ),
          ),
      ),
    ];
    /** The names in one of the helper's three lists, as its text has them. */
    const listed = (list: string): readonly string[] =>
      [
        ...(new RegExp(`const ${list} = [\\[{]([^\\]}]*)[\\]}];`).exec(helper)?.[1] ?? "").matchAll(
          /"?([A-Z][A-Z_]+)"?(?=[:,\]]|$)/g,
        ),
      ].map((match) => match[1] ?? "");
    const settled = [...listed("SET"), ...listed("TAKEN_AWAY")];
    const starts = listed("TAKEN_AWAY_BY_START");
    const elsewhere = (name: string): boolean =>
      name.startsWith("CARGO_PKG_") || name === "TEST_DATABASE_URL";

    expect(starts).toEqual(["OIDC_", "CLIENT_CERT_", "WEB_"]);
    expect(
      read.filter(
        (name) =>
          !elsewhere(name) &&
          !settled.includes(name) &&
          !starts.some((start) => name.startsWith(start)),
      ),
    ).toEqual([]);
    expect(read.filter((name) => name.startsWith("WEB_")).sort()).toEqual([
      "WEB_CONNECT",
      "WEB_ROOT",
    ]);
    // Read in the module that is about the app, and not among the service's
    // own settings, which stay the Rust service's file.
    expect(one["src/web.rs"]).toContain('"WEB_ROOT"');
    expect(one["src/settings.rs"]).not.toContain("WEB_");
  });

  // The other half of the brief: no package the Rust whole app does not
  // already install, and one fewer, since nothing here is bundled for Node.
  it("installs for the app what the Rust whole app installs, less what bundled its Node program, and compresses with Node's own", async () => {
    type Manifest = Readonly<{
      scripts: Readonly<Record<string, string>>;
      dependencies?: Readonly<Record<string, string>>;
      devDependencies?: Readonly<Record<string, string>>;
    }>;
    const [one, pair] = await Promise.all([filesOf(ID), filesOf("rust-fullstack")]);
    const app = JSON.parse(one["web/package.json"] ?? "{}") as Manifest;
    const theirs = JSON.parse(pair["web/package.json"] ?? "{}") as Manifest;

    expect(app.dependencies).toBeUndefined();
    expect(app.devDependencies).toEqual(
      Object.fromEntries(
        Object.entries(theirs.devDependencies ?? {}).filter(([name]) => name !== "esbuild"),
      ),
    );
    expect(Object.keys(app.devDependencies ?? {}).length).toBeGreaterThan(10);
    // The scripts the Rust whole app has, but for the three that were the
    // Node program's, and a build that ends by compressing.
    expect(app.scripts).toEqual({
      ...Object.fromEntries(
        Object.entries(theirs.scripts).filter(
          ([name]) => !["build", "build:front", "start:web"].includes(name),
        ),
      ),
      build: "npm run build:web && npm run build:zip",
      "build:zip": "node scripts/zip.mjs",
    });
    // The step imports nothing that would have to be installed, and writes
    // the name the service looks for beside a file.
    const zip = one["web/scripts/zip.mjs"] ?? "";
    const imported = [...zip.matchAll(/^import .* from "([^"]+)";$/gm)].map(
      (match) => match[1] ?? "",
    );

    expect(imported.length).toBeGreaterThan(0);
    expect(imported.filter((from) => !from.startsWith("node:"))).toEqual([]);
    expect(zip).toContain('const ZIPPED = ".gz";');
    expect(one["src/web.rs"]).toContain('const ZIPPED: &str = ".gz";');
    // Where Vite leaves the app is where the step looks and what the image
    // copies out of the stage that built it.
    expect(zip).toContain('const BUILT = "dist/web";');
    expect(one["web/vite.config.ts"]).toContain('outDir: "dist/web"');
  });

  it("builds one image, from the three lines a build can replace, that ends with the program, its migrations and the built app", async () => {
    const [one, service, pair, node] = await Promise.all([
      filesOf(ID),
      filesOf("rust-service"),
      filesOf("rust-fullstack"),
      readTemplate("service", { name: "depot", cli: "*", api: "Hono" }, { api: "hono" }),
    ]);
    const dockerfile = one["Dockerfile"] ?? "";
    const theirs = service["Dockerfile"] ?? "";
    const runs = stage(dockerfile, "FROM ${RUNTIME_IMAGE}");

    // The same three lines the other templates start their images from,
    // each an image by its tag and its digest, and no version said apart.
    const line = (text: string, name: string): string | undefined =>
      text.split("\n").find((each) => each.startsWith(`ARG ${name}=`));

    expect(dockerfile).toMatch(/^ARG RUST_IMAGE=rust:1-slim@sha256:[0-9a-f]{64}$/m);
    expect(dockerfile).toMatch(/^ARG RUNTIME_IMAGE=debian:stable-slim@sha256:[0-9a-f]{64}$/m);
    expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:\d+-slim@sha256:[0-9a-f]{64}$/m);
    expect(dockerfile).not.toMatch(/^ARG \w*VERSION\b/m);
    expect(dockerfile.split("\n").filter((line) => line.startsWith("FROM "))).toEqual([
      "FROM ${NODE_IMAGE} AS web",
      "FROM ${RUST_IMAGE} AS build",
      "FROM ${RUNTIME_IMAGE}",
    ]);
    // The Node image every other image of formation's is built on, to the
    // digest, and the Rust service's two.
    expect(line(dockerfile, "NODE_IMAGE")).toBe(
      line(node.find((file) => file.path === "Dockerfile")?.content ?? "", "NODE_IMAGE"),
    );
    expect(line(dockerfile, "RUST_IMAGE")).toBe(line(theirs, "RUST_IMAGE"));
    expect(line(dockerfile, "RUNTIME_IMAGE")).toBe(line(theirs, "RUNTIME_IMAGE"));
    // What runs is everything the Rust service's image is, line for line,
    // with the built app and where it is.
    expect(stage(theirs, "FROM ${RUNTIME_IMAGE}").filter((line) => !runs.includes(line))).toEqual(
      [],
    );
    expect(runs.filter((line) => !stage(theirs, "FROM ${RUNTIME_IMAGE}").includes(line))).toEqual([
      "COPY --from=web /app/web/dist/web ./web",
      "ENV WEB_ROOT=/app/web",
    ]);
    // Not root, by number, and the program itself with no shell around it.
    expect(runs).toContain("USER 10001");
    expect(runs).toContain('CMD ["depot"]');
    expect(runs).toContain('  CMD ["depot", "health"]');
    // Two things are taken from the stages that built them, and nothing
    // else: no compiler, no source, no Node and no packages.
    expect(runs.filter((line) => line.startsWith("COPY --from="))).toEqual([
      "COPY --from=build /app/target/release/depot /usr/local/bin/depot",
      "COPY --from=web /app/web/dist/web ./web",
    ]);
    // The app is installed for as the Rust whole app's own image installs
    // for it, from its own folder.
    expect(stage(dockerfile, "FROM ${NODE_IMAGE} AS web")).toEqual([
      "FROM ${NODE_IMAGE} AS web",
      "WORKDIR /app/web",
      "COPY web/package.json web/package-lock.json* web/.npmrc* ./",
      "RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi",
      "COPY web/ ./",
      "RUN npm run build",
    ]);
    expect(pair["web/Dockerfile"]).toContain(
      "RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi\n",
    );
    // The crate is compiled as the Rust service's image compiles it, from
    // what is named and not from everything sent: with `web/` beside it,
    // `COPY . .` would compile the service again for a change to a page.
    expect(dockerfile).not.toContain("\nCOPY . .\n");
    expect(stage(dockerfile, "FROM ${RUST_IMAGE} AS build")).toEqual([
      "FROM ${RUST_IMAGE} AS build",
      "WORKDIR /app",
      "COPY Cargo.toml Cargo.lock* ./",
      "COPY .cargo ./.cargo",
      "COPY src ./src",
      ...stage(theirs, "FROM ${RUST_IMAGE} AS build").filter((line) => line.startsWith("RUN ")),
    ]);
    expect(one[".cargo/config.toml"]).toBeDefined();
    // The app's folder is sent to the build, without what is installed or
    // built in it, and what starts the image is not.
    const ignored = (one[".dockerignore"] ?? "").split("\n");

    expect(ignored).toEqual(
      expect.arrayContaining(["target/", "web/node_modules/", "web/dist/", "compose.yaml"]),
    );
    expect(ignored).not.toContain("web/");
    expect(
      (service[".dockerignore"] ?? "")
        .split("\n")
        .filter((line) => line !== "" && !line.startsWith("#") && !ignored.includes(line)),
    ).toEqual([]);
  });

  it("runs in containers as the Rust service does, as one container, told one thing more", async () => {
    const [one, service] = await Promise.all([filesOf(ID), filesOf("rust-service")]);
    const compose = said(one["compose.yaml"] ?? "");

    // The database, the migrations and the one program: no second container.
    expect(compose).not.toContain("  web:");
    expect(compose.filter((line) => !said(service["compose.yaml"] ?? "").includes(line))).toEqual([
      "      WEB_CONNECT: ${WEB_CONNECT:-}",
      // The app's own two about signing in, handed on like the service's:
      // read by a project that signs people in, and by no other.
      "      OIDC_CLIENT_ID: ${OIDC_CLIENT_ID:-}",
      "      OIDC_SCOPE: ${OIDC_SCOPE:-}",
    ]);
    expect(said(service["compose.yaml"] ?? "").filter((line) => !compose.includes(line))).toEqual(
      [],
    );
    // Where the built app is, is not said here: the image says it, so the
    // same holds on a cluster, whose files are the Rust service's.
    expect(one["compose.yaml"]).not.toMatch(/^\s+WEB_ROOT:/m);
    expect(one["Dockerfile"]).toContain("\nENV WEB_ROOT=/app/web\n");
  });

  it("is checked in CI as the Rust whole app is, both halves, and builds the one image", async () => {
    const [one, pair] = await Promise.all([filesOf(ID), filesOf("rust-fullstack")]);
    const workflow = said(one[".github/workflows/ci.yml"] ?? "");
    const theirs = said(pair[".github/workflows/ci.yml"] ?? "");

    expect(theirs.filter((line) => !workflow.includes(line))).toEqual([
      "      - name: Build the service's image",
      "      - name: Build the image that serves the app",
      "        run: docker build --tag web web",
    ]);
    expect(workflow.filter((line) => !theirs.includes(line))).toEqual([
      "      - name: Build the image",
    ]);
    expect(workflow.filter((line) => line.includes("docker build"))).toEqual([
      "        run: docker build --tag api .",
    ]);
  });

  it("says in its README everything the Rust whole app's says, under the same headings, of one container and not of two", async () => {
    const readme = (id: TemplateId): Promise<string> => heldReadme(id);
    const sections = (text: string): readonly string[] =>
      text.split("\n").filter((line) => line.startsWith("## "));
    const [text, theirs, one] = await Promise.all([
      readme(ID),
      readme("rust-fullstack"),
      filesOf(ID),
    ]);

    expect(sections(text)).toEqual(sections(theirs));
    expect(one["README.md"]).toContain("# depot\n");
    // Nothing of the program this project does not have, its image, its
    // port, its settings or its pods, and no way of signing in.
    [
      "web-server",
      "front.ts",
      "front-settings",
      "web/Dockerfile",
      "8080",
      "`API_URL`",
      "API_PATIENCE",
      "start:web",
      "build:front",
      "web.yaml",
      "{{slug}}-web",
      "both images",
      "Both images",
      "/whoami",
      "## Signing in",
    ].forEach((gone) => {
      expect(text, gone).not.toContain(gone);
    });
    expect(text).not.toMatch(/--auth\b/);
    expect(text).toMatch(/## Who is calling\n\nNobody is asked\./);
    // The two settings, in the section that is about serving, each one the
    // module reads by that name.
    const serving = text.slice(
      text.indexOf("## Serving the app"),
      text.indexOf("## Where it listens"),
    );

    ["WEB_ROOT", "WEB_CONNECT"].forEach((setting) => {
      expect(serving).toContain(`| \`${setting}\``);
      expect(one["src/web.rs"]).toContain(`"${setting}"`);
    });
    // And how to run it as deployed is the script and the setting there are.
    expect(serving).toContain("WEB_ROOT=web/dist/web cargo run");
    expect(serving).toContain("`policy_for`, in `src/web.rs`");
    expect(one["src/web.rs"]).toContain("pub fn policy_for(");
    expect(one["src/told.rs"]).toContain("pub fn told_from(");
    expect(serving).toContain("`src/told.rs` names what is read");
    // What has been run for its reader is said as it is: a journey of
    // formation's builds this image and walks it to a cluster
    // (`clean-room-rust.mjs --template rust-fullstack-single`), and nothing
    // of that is AWS. Said in this template's own words: the Rust whole
    // app's walk is of two images, and its text is not borrowed. Nor is the
    // sentence kept that was true before there was a journey.
    expect(text).toContain("**None of this has been applied to AWS for a project of this shape.**");
    expect(text).toContain("A second check deploys it, on a machine and not on AWS.");
    expect(text).not.toContain("No check of formation's goes further than that");
    expect(text).not.toContain("One check of formation's goes further");
    expect(text).toContain("applied to AWS only on 10 December 2026");
    // One image: the list of what only an apply shows is the Rust whole
    // app's without the pulling of a second.
    const things = (from: string, counted: string): readonly string[] =>
      from
        .slice(
          from.search(new RegExp(`${counted} things only\\s+an apply\\s+shows`)),
          from.indexOf("### On GovCloud"),
        )
        .split("\n")
        .filter((line) => line.startsWith("- **"));

    expect(things(text, "Five")).toHaveLength(5);
    expect(things(theirs, "Six").filter((thing) => !things(text, "Five").includes(thing))).toEqual([
      expect.stringContaining("That both images are pulled."),
    ]);
  });

  it("names in its README only headings it has and files the project has", async () => {
    const text = await heldReadme(ID);
    const files = Object.keys(await filesOf(ID));
    // A heading's address, as GitHub makes it.
    const addresses = text
      .split("\n")
      .filter((line) => /^#{1,4} /.test(line))
      .map((line) =>
        line
          .replace(/^#+ /, "")
          .toLowerCase()
          .replace(/[^\w\- ]/g, "")
          .replaceAll(" ", "-"),
      );
    const linked = [...text.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1] ?? "");
    // A path under web/, src/ or tests/ that is written out whole: not a
    // pattern (`<name>`), not a folder, not something a build or an install
    // leaves there, and not what a sync writes and no template holds.
    const named = [...text.matchAll(/`((?:web|src|tests)\/[\w./-]+)`/g)]
      .map((match) => match[1] ?? "")
      .filter(
        (path) =>
          !path.endsWith("/") &&
          !/^web\/(dist|package-lock\.json)/.test(path) &&
          !/^(web\/)?src\/(resources\/|app\.rs$)/.test(path) &&
          !generatedForApp(templates[ID].config.web?.app).includes(path),
      );

    expect(linked.length).toBeGreaterThan(5);
    expect(linked.filter((address) => !addresses.includes(address))).toEqual([]);
    expect(named.length).toBeGreaterThan(15);
    expect([...new Set(named)].filter((path) => !files.includes(path))).toEqual([]);
  });
});

describe("what is written for a browser, in the config", () => {
  it("reads the section, and writes it back between the server and the resources", () => {
    const original = config({
      resources: [{ schema: "schemas/task.json" }],
      web: { list: "page", ui: "mui@9", state: "zustand" },
      server: { api: "hono", client: "fetch" },
    });
    const written = serializeConfig(original);

    expect(original.web).toEqual({ state: "zustand", ui: "mui@9", list: "page" });
    expect(Object.keys(JSON.parse(written) as object)).toEqual(["server", "web", "resources"]);
    // One order, whatever order it was read in.
    expect(written).toContain(
      '"web": {\n    "state": "zustand",\n    "ui": "mui@9",\n    "list": "page"\n  }',
    );
    expect(config(written)).toEqual(original);
  });

  it("gains none where there was none", () => {
    expect(config({}).web).toBeUndefined();
    expect(serializeConfig(config({}))).not.toContain("web");
  });

  it("keeps it when a resource is added", () => {
    const before = config({ web: { ui: "shadcn", list: "table" }, resources: [] });

    expect(withResource(before, { schema: "schemas/task.json" }).web).toEqual({
      ui: "shadcn",
      list: "table",
    });
  });

  it("needs to be told what draws, and leaves which libraries there are to whoever generates", () => {
    expect(problems({ web: { list: "page" } })).toEqual([
      [
        "web.ui",
        '"web" needs "ui": what draws each resource\'s components, such as "mui" or "shadcn".',
      ],
    ]);
    // Not this file's to judge, as with the names under `server`.
    expect(config({ web: { ui: "anything", state: "at-all", list: "whatever" } }).web).toEqual({
      state: "at-all",
      ui: "anything",
      list: "whatever",
    });
  });

  it("refuses a section that is not one, a key it does not know and a value that is not text", () => {
    expect(problems({ web: "mui" }).map(([path]) => path)).toEqual(["web"]);
    expect(problems({ web: { ui: "mui", cards: true, list: 3 } })).toEqual([
      ["web.cards", 'Unknown key "cards". Known here: state, ui, list, out, app, theme, data.'],
      ["web.list", '"list" must be a non-empty string.'],
    ]);
  });

  it("reads what the pages keep answers in, judges no name, and writes it back last", () => {
    const original = config({
      resources: [{ schema: "schemas/task.json" }],
      web: {
        data: "tanstack-query",
        theme: { mode: "dark" },
        app: "src/web/pages.tsx",
        list: "page",
        ui: "mui",
      },
    });
    const written = serializeConfig(original);

    expect(original.web?.data).toBe("tanstack-query");
    // Not this file's to judge, as with every other name under `web`.
    expect(config({ web: { ui: "mui", data: "anything-at-all" } }).web?.data).toBe(
      "anything-at-all",
    );
    // After the theme, which was last before it: a key added at the end is
    // one line added to a config written back.
    expect(written).toContain(
      '"theme": {\n      "mode": "dark"\n    },\n    "data": "tanstack-query"\n  }',
    );
    expect(config(written)).toEqual(original);
    expect(serializeConfig(config(written))).toBe(written);
    // Kept when a resource is added, for the reason `out` is.
    expect(withResource(original, { schema: "schemas/order.json" }).web).toEqual(original.web);
    // And left out, nothing stands in for it: there is no word for "none".
    expect(config({ web: { ui: "mui" } }).web).toEqual({ ui: "mui" });
  });

  it("refuses a data library that is not text, at its own key", () => {
    expect(problems({ web: { ui: "mui", data: "" } })).toEqual([
      ["web.data", '"data" must be a non-empty string.'],
    ]);
    expect(problems({ web: { ui: "mui", data: { library: "tanstack-query" } } })).toEqual([
      ["web.data", '"data" must be a non-empty string.'],
    ]);
    expect(problems({ web: { ui: "mui", data: true } })).toEqual([
      ["web.data", '"data" must be a non-empty string.'],
    ]);
  });

  it("reads where the web side goes beside a service in another language, and writes it back before the module of pages", () => {
    const original = config({
      resources: [{ schema: "schemas/task.json" }],
      web: {
        app: "web/src/web/pages.tsx",
        out: "web/src/resources",
        list: "page",
        ui: "mui",
        state: "zustand",
      },
      server: { api: "axum", client: "fetch" },
    });
    const written = serializeConfig(original);

    expect(original.web).toEqual({
      state: "zustand",
      ui: "mui",
      list: "page",
      out: "web/src/resources",
      app: "web/src/web/pages.tsx",
    });
    // Where each resource goes, then the one module about all of them, as
    // the two are ordered under `server`.
    expect(written).toContain(
      '"list": "page",\n    "out": "web/src/resources",\n    "app": "web/src/web/pages.tsx"\n  }',
    );
    expect(config(written)).toEqual(original);
    // And it is kept when a resource is added: `formation add` writes the
    // file back, and a key it lost would be a web side the next sync no
    // longer writes.
    expect(withResource(original, { schema: "schemas/order.json" }).web).toEqual(original.web);
  });

  it("holds that folder to what every folder in the file is held to: text, and some", () => {
    expect(problems({ web: { ui: "mui", list: "page", out: "" } })).toEqual([
      ["web.out", '"out" must be a non-empty string.'],
    ]);
    expect(problems({ web: { ui: "mui", list: "page", out: ["web"] } })).toEqual([
      ["web.out", '"out" must be a non-empty string.'],
    ]);
  });

  it("does not ask what the service is written in: that is asked where the project is generated", () => {
    // Not this file's to judge, as with the names under `server`: `hono` is
    // a name to it and nothing more, so a folder that a TypeScript project
    // must not name is read here and refused there.
    expect(
      config({ server: { api: "hono" }, web: { ui: "mui", list: "page", out: "web/src" } }).web,
    ).toEqual({ ui: "mui", list: "page", out: "web/src" });
    // And none is filled in, unlike the server's: where a front end keeps
    // its resources is not something to guess for a project that has one.
    expect(config({ server: { api: "axum" }, web: { ui: "mui", list: "page" } }).web).toEqual({
      ui: "mui",
      list: "page",
    });
  });
});

// A choice that has something to say in the README says that and no more:
// its layer's README is blocks for the places the base's marks (`blocks.ts`).
// Each used to be a whole copy of the base's, some 1,900 lines of which 1,400
// were the base's, and a copy is what would come back first: it still makes
// a project, and the README it makes is right on the day it is written.
describe("a README that a choice adds to", () => {
  const variables = { name: "depot", cli: "*", api: "x" };

  it("is blocks in every layer that has one, in every template, and never a second copy of the base's", async () => {
    const layered = (
      await Promise.all(
        templateIds.map(async (id) => {
          const root = builtIn(id).root;

          return Promise.all(
            (await readdir(root, { recursive: true }))
              .map((path) => path.replaceAll("\\", "/"))
              .filter((path) => /(^|\/)README\.md$/.test(path) && !path.startsWith("base/"))
              .map(async (path) => ({
                at: `${id}/${path}`,
                first: (await readFile(join(root, path), "utf8")).split("\n")[0],
              })),
          );
        }),
      )
    ).flat();

    // Found: a check of none passes.
    expect(layered.map(({ at }) => at)).toEqual(
      expect.arrayContaining([
        "rust-fullstack/auth/oidc/README.md",
        "rust-fullstack/auth/client-certificate/README.md",
      ]),
    );
    expect(layered.filter(({ first }) => first !== BLOCKS).map(({ at }) => at)).toEqual([]);
  });

  it("leaves no mark in any Markdown file of any project, whatever was chosen", async () => {
    const projects = await Promise.all(
      templateIds.flatMap((id) =>
        (templates[id].options.auth ?? ["none"]).map(async (auth) => ({
          at: `${id} --auth ${auth}`,
          files: await readTemplate(id, variables, {
            auth,
            ...(templates[id].options.api === undefined ? {} : { api: "hono" }),
          }),
        })),
      ),
    );

    expect(projects.length).toBeGreaterThan(templateIds.length);
    expect(
      projects.flatMap(({ at, files }) =>
        files
          .filter((file) => file.path.endsWith(".md") && /<!-- formation:/.test(file.content))
          .map((file) => `${at}: ${file.path}`),
      ),
    ).toEqual([]);
    // And each has a README to have left one in.
    expect(
      projects
        .filter(({ files }) => !files.some((file) => file.path === "README.md"))
        .map(({ at }) => at),
    ).toEqual([]);
  });
});

// The same project, created to check tokens. Each way of asking who is
// calling has a half that is this template's own to write, because the
// program that serves the app is the service: what the page is told about
// signing in (`src/told.rs`), and the app's tests of signing in, which go
// through that program where the Rust whole app's go through a second one.
// Everything else for tokens is the Rust service's and the app's part's, as
// they stand.
describe("the whole-app template of one container, checking tokens", () => {
  const ID = "rust-fullstack-single";
  const variables = { name: "depot", cli: "*", api: "axum" };
  const filesOf = async (
    id: TemplateId,
    auth = "oidc",
  ): Promise<Readonly<Record<string, string>>> =>
    Object.fromEntries(
      (await readTemplate(id, variables, { auth })).map((file) => [file.path, file.content]),
    );

  it("is the open project with what tokens change in the service, in the app, and in four files of its own", async () => {
    const [one, open] = await Promise.all([filesOf(ID), filesOf(ID, "none")]);

    expect(Object.keys(open).filter((path) => !(path in one))).toEqual([]);
    expect(
      Object.keys(one)
        .filter((path) => !(path in open))
        .sort(),
    ).toEqual([
      "tests/auth.rs",
      "tests/told.rs",
      "tests/warnings.rs",
      "web/dev/clients.ts",
      "web/dev/identity.ts",
      "web/dev/serve-identity.ts",
      "web/src/web/waited.ts",
      "web/test/client.test.ts",
      "web/test/identity.test.ts",
      "web/test/sign-in.test.tsx",
      "web/test/waited.test.tsx",
    ]);
    // Every file that differs, by name. Not `src/web.rs`, `src/main.rs` or
    // `compose.yaml`: what serves the app is the same program whoever is
    // calling, and what it tells the app is in a file of its own so that this
    // list can be this short.
    expect(
      Object.keys(open)
        .filter((path) => one[path] !== open[path])
        .sort(),
    ).toEqual([
      "Cargo.toml",
      "README.md",
      "deploy/kubernetes/aws-door/identity.yaml",
      // Who the servers believe under the overlay for AWS, which the
      // service's layer says and this template takes as it is.
      "deploy/kubernetes/aws/identity.yaml",
      "deploy/kubernetes/base/identity.yaml",
      // And on a cluster of one's own, the same way.
      "deploy/kubernetes/local/identity.yaml",
      "src/auth.rs",
      "src/told.rs",
      "web/package.json",
      "web/scripts/dev.mjs",
      "web/src/web/session.ts",
      "web/test/caller.ts",
    ]);
  });

  it("is deployed by the files the Rust service that checks tokens is deployed by, every one", async () => {
    const [one, service] = await Promise.all([filesOf(ID), filesOf("rust-service")]);
    const deployed = Object.keys(one).filter((path) => path.startsWith("deploy/"));

    expect(deployed.length).toBeGreaterThan(20);
    expect(deployed.filter((path) => one[path] !== service[path])).toEqual([]);
    expect(Object.keys(service).filter((path) => !(path in one))).toEqual([]);
    // The same files differ from the service's as in the open project: the
    // README says of `deploy/` that it is the service's, file for file.
    expect(
      Object.keys(service)
        .filter((path) => one[path] !== service[path])
        .sort(),
    ).toEqual([
      ".dockerignore",
      ".github/workflows/ci.yml",
      "Dockerfile",
      "README.md",
      "compose.yaml",
      "src/lib.rs",
      "src/main.rs",
      "src/timeout.rs",
    ]);
    // What the pod is told for the app comes the way the service's own
    // settings do: one ConfigMap, read whole.
    expect(one["deploy/kubernetes/base/api.yaml"]).toMatch(
      /envFrom:\n\s+- configMapRef:\n\s+name: "x-identity"/,
    );
  });

  it("tells the app where to sign in from the settings the service is started with, by the names the app reads", async () => {
    const one = await filesOf(ID);
    const told = one["src/told.rs"] ?? "";
    const session = one["web/src/web/session.ts"] ?? "";

    [
      ["oidc-issuer", "OIDC_ISSUER"],
      ["oidc-client-id", "OIDC_CLIENT_ID"],
      ["oidc-scope", "OIDC_SCOPE"],
    ].forEach(([name, setting]) => {
      expect(told).toContain(`("${name}", "${setting}")`);
      // Read by the app under that name, and nowhere under another.
      expect(session).toContain(`served("${name}")`);
    });
    expect([...session.matchAll(/served\("([^"]+)"\)/g)].map((match) => match[1])).toEqual([
      "oidc-issuer",
      "oidc-client-id",
      "oidc-scope",
    ]);
    // The provider the service takes tokens from, and no setting of the
    // app's own for it: one process reads the one name.
    expect(one["src/auth.rs"]).toContain('read("OIDC_ISSUER")');
    expect(told).not.toMatch(/WEB_OIDC|APP_OIDC|VITE_OIDC_ISSUER/);
    // What the module asks for is what the file gives, in a project that
    // signs people in and in one that does not.
    const open = await filesOf(ID, "none");

    ["pub fn told_from(", "pub fn also_speaks_to(", "pub fn unsaid("].forEach((asked) => {
      expect(told).toContain(asked);
      expect(open["src/told.rs"]).toContain(asked);
    });
    ["told::told_from(", "told::also_speaks_to(", "told::unsaid("].forEach((asked) => {
      expect(one["src/web.rs"]).toContain(asked);
    });
    // And the settings reach the container: by name under compose, where
    // each is handed on from a shell.
    ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_SCOPE", "WEB_CONNECT"].forEach((setting) => {
      expect(one["compose.yaml"]).toContain(`      ${setting}: \${${setting}:-}`);
    });
  });

  it("tests signing in as the Rust whole app does, but for what goes through the program that serves the app", async () => {
    const [one, pair] = await Promise.all([filesOf(ID), filesOf("rust-fullstack")]);
    const titles = (text: string): readonly string[] =>
      [...text.matchAll(/^\s+it(?:\.\w+\([^)]*\))?\(\s*"([^"]+)"/gm)].map(
        (match) => match[1] ?? "",
      );
    const ours = titles(one["web/test/sign-in.test.tsx"] ?? "");
    const theirs = titles(pair["web/test/sign-in.test.tsx"] ?? "");

    // Who the tests call the service as is one file, the same text in both.
    expect(one["web/test/caller.ts"]).toBe(pair["web/test/caller.ts"]);
    expect(theirs.length).toBeGreaterThan(10);
    expect(theirs.filter((title) => !ours.includes(title))).toEqual([
      "is the same through what serves the app, and nobody when two tokens arrived",
    ]);
    expect(ours.filter((title) => !theirs.includes(title))).toEqual([
      "is the same asked of the program as the whole site, under /api, and nobody when two tokens arrived",
      "signs somebody in at the provider the program was started with, and the program takes them for who they are",
    ]);
    // Nothing of the program this project does not have.
    expect(one["web/test/sign-in.test.tsx"]).not.toMatch(/src\/front|front\(/);
    expect(one["web/src/front.ts"]).toBeUndefined();
    // And the provider the tests sign in at is installed for, as there.
    expect(JSON.parse(one["web/package.json"] ?? "{}")).toMatchObject({
      scripts: { "dev:identity": "tsx dev/serve-identity.ts" },
      devDependencies: {
        oauth4webapi: JSON.parse(pair["web/package.json"] ?? "{}").devDependencies.oauth4webapi,
      },
    });
  });

  it("says in its README what the open project's says and what tokens add, of one container and not of two", async () => {
    const [text, open, theirs, one] = await Promise.all([
      heldReadme(ID, "oidc"),
      heldReadme(ID),
      heldReadme("rust-fullstack", "oidc"),
      filesOf(ID),
    ]);
    const sections = (from: string): readonly string[] =>
      from.split("\n").filter((line) => line.startsWith("## "));

    expect(sections(text)).toEqual(sections(theirs));
    // The open project's headings and one more, which it has no use for.
    expect(sections(text).filter((heading) => !sections(open).includes(heading))).toEqual([
      "## Signing in",
    ]);
    expect(sections(open).filter((heading) => !sections(text).includes(heading))).toEqual([]);
    [
      "web-server",
      "front.ts",
      "front-settings",
      "web/Dockerfile",
      "localhost:8080",
      "`API_URL`",
      "API_PATIENCE",
      "start:web",
      "build:front",
      "web.yaml",
      "{{slug}}-web",
      "both images",
      "Both images",
      "two images",
      "through what serves the app",
    ].forEach((gone) => {
      expect(text, gone).not.toContain(gone);
    });
    expect(text).toContain("## Signing in\n");
    expect(text).not.toMatch(/## Who is calling\n\nNobody is asked\./);
    // Each setting about the app, in the section that is about serving, and
    // each read by that name where the section says.
    const serving = text.slice(
      text.indexOf("## Serving the app"),
      text.indexOf("## Where it listens"),
    );

    ["WEB_ROOT", "WEB_CONNECT"].forEach((setting) => {
      expect(serving).toContain(`| \`${setting}\``);
      expect(one["src/web.rs"]).toContain(`"${setting}"`);
    });
    ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_SCOPE"].forEach((setting) => {
      expect(serving).toContain(`| \`${setting}\``);
      expect(one["src/told.rs"]).toContain(`"${setting}")`);
    });
    expect(serving).toContain("`src/told.rs` names what is read");
    // What has been run for its reader, said as it is: the walk is of the
    // project that asks nobody, and nothing with a provider in it has been
    // applied anywhere.
    expect(text).toContain("**None of this has been applied to AWS for a project of this shape.**");
    expect(text).toContain("**That walk is not of this project.**");
    expect(text).toMatch(
      /nothing of\s+formation's has been applied to AWS with an identity\s+provider in it/,
    );
    expect(text).not.toContain("A second check deploys it,");
    // One image: what only an apply shows is the open project's five and
    // the two a provider adds, which are the Rust whole app's two.
    const things = (from: string, counted: string): readonly string[] =>
      from
        .slice(
          from.search(new RegExp(`${counted} things only\\s+an apply\\s+shows`)),
          from.indexOf("### On GovCloud"),
        )
        .split("\n")
        .filter((line) => line.startsWith("- **"));
    const named = (list: readonly string[]): readonly string[] =>
      list.map((thing) => /^- \*\*([^*]+)\*\*/.exec(thing)?.[1] ?? thing);

    expect(things(text, "Seven")).toHaveLength(7);
    expect(
      named(things(text, "Seven")).filter((thing) => !named(things(open, "Five")).includes(thing)),
    ).toEqual([
      "That the server reaches the provider's keys.",
      "That somebody can sign in at all.",
    ]);
    expect(
      named(things(theirs, "Eight")).filter(
        (thing) => !named(things(text, "Seven")).includes(thing),
      ),
    ).toEqual(["That both images are pulled."]);
  });

  it("names in its README only headings it has and files the project has", async () => {
    const text = await heldReadme(ID, "oidc");
    const files = Object.keys(await filesOf(ID));
    const addresses = text
      .split("\n")
      .filter((line) => /^#{1,4} /.test(line))
      .map((line) =>
        line
          .replace(/^#+ /, "")
          .toLowerCase()
          .replace(/[^\w\- ]/g, "")
          .replaceAll(" ", "-"),
      );
    const linked = [...text.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1] ?? "");
    // As for the open project: a path written out whole, and not a pattern,
    // a folder, or what a build, an install or a sync leaves.
    const named = [...text.matchAll(/`((?:web|src|tests)\/[\w./-]+)`/g)]
      .map((match) => match[1] ?? "")
      .filter(
        (path) =>
          !path.endsWith("/") &&
          !/^web\/(dist|package-lock\.json)/.test(path) &&
          !/^(web\/)?src\/(resources\/|app\.rs$)/.test(path) &&
          !generatedForApp(templates[ID].config.web?.app).includes(path),
      );

    expect(linked.length).toBeGreaterThan(5);
    expect(linked.filter((address) => !addresses.includes(address))).toEqual([]);
    expect(named.length).toBeGreaterThan(15);
    expect([...new Set(named)].filter((path) => !files.includes(path))).toEqual([]);
  });

  // Found by doing it (`scripts/clean-room-rust.mjs --auth oidc`), as it was
  // for a certificate: the lines under In a container were the open
  // project's, and run as they stood they start a program that stops. What
  // differs is that nothing made up can be given here to see it come up: the
  // program fetches a provider's keys, so the passage gives the three
  // settings with an example's addresses, and says there has to be a
  // provider where the container reaches one. The same on a cluster, where
  // the file that tells the servers makes nothing until it is filled in.
  it("says, beside the lines that run it in a container and on a cluster, that it stops until it is told whose tokens to believe, and that nothing made up will do", async () => {
    const [text, open, two] = await Promise.all([
      heldReadme(ID, "oidc"),
      heldReadme(ID),
      heldReadme("rust-fullstack", "oidc"),
    ]);
    const between = (from: string, heading: string, next: string): string =>
      from.slice(from.indexOf(heading), from.indexOf(next));
    const inAContainer = (from: string): string =>
      between(from, "## In a container\n", "## On Kubernetes\n");
    const onKubernetes = (from: string): string =>
      between(from, "## On Kubernetes\n", "### Where it runs, and what it may use\n");

    expect(inAContainer(text)).toContain("does not come up");
    [
      "OIDC_ISSUER=https://sso.example.com/realms/app \\\n",
      "OIDC_AUDIENCE={{slug}} \\\n",
      "OIDC_JWKS_URL=https://sso.example.com/realms/app/protocol/openid-connect/certs \\\n",
      "  docker compose up --build\n",
    ].forEach((line) => {
      expect(inAContainer(text), line).toContain(line);
    });
    expect(inAContainer(text)).toContain("nothing made up will do in their place");
    // The two ways a first try goes wrong, each said where the lines are.
    expect(inAContainer(text)).toMatch(/`localhost` in a container is the\s+container/);
    expect(inAContainer(text)).toContain("`OIDC_JWKS_UNENCRYPTED`");
    // Never a line that sets it: it is for development, and is said under
    // Who is calling with what it gives up.
    expect(inAContainer(text)).not.toContain("OIDC_JWKS_UNENCRYPTED=");
    expect(inAContainer(open)).not.toContain("does not come up");
    expect(inAContainer(open)).not.toContain("OIDC_");

    [text, two].forEach((readme) => {
      expect(onKubernetes(readme)).toContain("**There are two things to fill in first.**");
      expect(onKubernetes(readme)).toContain("`deploy/kubernetes/base/identity.yaml`");
      expect(onKubernetes(readme)).toContain("`deploy/kubernetes/local/identity.yaml`");
      expect(onKubernetes(readme)).toMatch(
        /The addresses\s+written there are an example's, and nothing made up will do in their place/,
      );
      // Said before the lines that deploy it, which is where it is needed.
      expect(onKubernetes(readme).indexOf("two things to fill in first")).toBeLessThan(
        onKubernetes(readme).indexOf("kubectl apply --kustomize deploy/kubernetes/local"),
      );
    });
  });

  // What a README says has been run for its reader has to be what is run.
  // This project is walked by a journey of its own as far as a cluster in a
  // container, and its README said nobody had built its image. It says now
  // what that walk holds and what it does not: the overlays for AWS, and
  // keys that come over HTTPS to a pod, since the stand-in for a provider
  // has no certificate.
  it("says what the walk of a project created this way holds, and what it leaves for whoever deploys it", async () => {
    const text = await heldReadme(ID, "oidc");

    expect(text).toContain("**That walk is not of this project.**");
    expect(text).toContain("**A second walk is of a project created as this one was**");
    expect(text).toMatch(/alone as far as a cluster in a container/);
    expect(text).toMatch(/Told\s+of keys in the next container and not that they come unencrypted/);
    // What the page is told about signing in, which that walk holds in
    // compose and nowhere else.
    expect(text).toMatch(
      /In\s+compose the page it serves has to name the provider and the app's name there/,
    );
    expect(text).toMatch(/first applied as it was created, which has to fail on the one\s+policy/);
    // Its overlay for AWS is applied on that cluster too, with the file
    // that says which provider filled in. What is left is an apply to AWS.
    expect(text).toMatch(/Then its overlay for AWS is applied on that cluster/);
    expect(text).toMatch(/`deploy\/kubernetes\/aws\/identity\.yaml` has to make nothing/);
    expect(text).toMatch(/with one line more that\s+is not yours to add: `OIDC_JWKS_UNENCRYPTED`/);
    expect(text).toMatch(/the same record asked for with no\s+token has to be refused/);
    expect(text).toMatch(/What neither walk has done is apply this project to AWS/);
    expect(text).not.toMatch(/hand this project's overlays for AWS to a cluster/);
    expect(text).toMatch(/Nor has either fetched keys over HTTPS from a pod/);
    expect(text).toMatch(/are checks nobody has run for you/);
    expect(text).not.toContain("as far as its compose file");
    // What it said before there was such a walk.
    expect(text).not.toContain("Nobody has built this project's image");
    expect(text).not.toContain("both are yours to run");
  });
});

// And created to go by a certificate. The page is told nothing: a page
// cannot read the certificate its connection was made with, and asks the
// service who is looking. So this layer has no `src/told.rs`. What is this
// template's own is the app's tests, which go through the program where the
// Rust whole app's go through a second one, and the address a caller asks
// at, in what two files under `deploy/` say.
describe("the whole-app template of one container, going by a certificate", () => {
  const ID = "rust-fullstack-single";
  const AUTH = "client-certificate";
  const variables = { name: "depot", cli: "*", api: "axum" };
  const filesOf = async (id: TemplateId, auth = AUTH): Promise<Readonly<Record<string, string>>> =>
    Object.fromEntries(
      (await readTemplate(id, variables, { auth })).map((file) => [file.path, file.content]),
    );
  const SAID_OTHERWISE = [
    "deploy/kubernetes/aws-door/identity.yaml",
    "deploy/kubernetes/base/identity.yaml",
  ];

  it("is offered, with the two other ways the Rust whole app is created", () => {
    expect(templates[ID].options).toEqual(templates["rust-fullstack"].options);
  });

  it("is the open project with what a certificate changes in the service and in the app, and one test of its own", async () => {
    const [one, open] = await Promise.all([filesOf(ID), filesOf(ID, "none")]);

    expect(Object.keys(open).filter((path) => !(path in one))).toEqual([]);
    expect(
      Object.keys(one)
        .filter((path) => !(path in open))
        .sort(),
    ).toEqual([
      "tests/auth.rs",
      "tests/warnings.rs",
      "web/src/web/waited.ts",
      "web/test/certificate.test.tsx",
      "web/test/waited.test.tsx",
    ]);
    // Not `src/told.rs`, nor anything else about serving the app.
    expect(
      Object.keys(open)
        .filter((path) => one[path] !== open[path])
        .sort(),
    ).toEqual(
      [
        "README.md",
        ...SAID_OTHERWISE,
        // Who the servers believe under the overlay for AWS and on a
        // cluster of one's own, which the service's layer says and this
        // template takes as it is.
        "deploy/kubernetes/aws/identity.yaml",
        "deploy/kubernetes/local/identity.yaml",
        "src/auth.rs",
        "web/scripts/dev.mjs",
        "web/src/web/session.ts",
        "web/test/caller.ts",
        "web/vite.config.ts",
      ].sort(),
    );
  });

  it("is deployed by the files the Rust service that goes by a certificate is deployed by, but for where two of them say a caller asks", async () => {
    const [one, service] = await Promise.all([filesOf(ID), filesOf("rust-service")]);
    const deployed = Object.keys(one).filter((path) => path.startsWith("deploy/"));

    expect(deployed.length).toBeGreaterThan(20);
    expect(Object.keys(service).filter((path) => !(path in one))).toEqual([]);
    expect(deployed.filter((path) => one[path] !== service[path]).sort()).toEqual(SAID_OTHERWISE);
    // Behind an app the API is under /api, and `/whoami` is a page of the
    // app's: somebody who followed the service's own words would have asked
    // the page who they are. Nothing else differs, and nothing a cluster
    // reads.
    SAID_OTHERWISE.forEach((path) => {
      expect(one[path], path).toBe((service[path] ?? "").replaceAll("/whoami", "/api/whoami"));
      expect(one[path], path).toContain("/api/whoami");
      expect(one[path], path).not.toMatch(/[^i]\/whoami/);
    });
    // The proxy is let in to the one program, on its own port.
    expect(one["deploy/kubernetes/base/identity.yaml"]).toContain(
      "app.kubernetes.io/component: api",
    );
    expect(one["deploy/kubernetes/base/web.yaml"]).toBeUndefined();
  });

  it("tests who the app takes somebody for as the Rust whole app does, but for what goes through the program that serves the app", async () => {
    const [one, pair] = await Promise.all([filesOf(ID), filesOf("rust-fullstack")]);
    const titles = (text: string): readonly string[] =>
      [...text.matchAll(/^\s+it(?:\.\w+\([^)]*\))?\(\s*"([^"]+)"/gm)].map(
        (match) => match[1] ?? "",
      );
    const ours = titles(one["web/test/certificate.test.tsx"] ?? "");
    const theirs = titles(pair["web/test/certificate.test.tsx"] ?? "");

    expect(one["web/test/caller.ts"]).toBe(pair["web/test/caller.ts"]);
    expect(theirs.length).toBeGreaterThan(8);
    // A header the connection is said to own is a proxy's to leave off, and
    // nothing here is a proxy: that case is the program in front's alone.
    // So is one that hands on a header only when told of it: the one program
    // reads the proxy's headers itself, and has nobody to tell.
    expect(theirs.filter((title) => !ours.includes(title))).toEqual([
      "is nobody when the request called the proxy's header the connection's",
      "is nobody through a front that was not told which headers the proxy writes",
      "is never asked of a request so long that the proxy's lines were not kept",
    ]);
    expect(ours.filter((title) => !theirs.includes(title))).toEqual([
      "is never asked of a request so long that the proxy's lines might not be kept",
      "is shown whoever the proxy says, asking under /api of the program as the whole site",
    ]);
    expect(one["web/test/certificate.test.tsx"]).not.toMatch(/src\/front|front\(/);
    expect(one["web/src/front.ts"]).toBeUndefined();
  });

  it("says in its README what the open project's says and what a certificate adds, of one container and not of two", async () => {
    const [text, open, theirs] = await Promise.all([
      heldReadme(ID, AUTH),
      heldReadme(ID),
      heldReadme("rust-fullstack", AUTH),
    ]);
    const sections = (from: string): readonly string[] =>
      from.split("\n").filter((line) => line.startsWith("## "));

    expect(sections(text)).toEqual(sections(theirs));
    expect(sections(text).filter((heading) => !sections(open).includes(heading))).toEqual([
      "## Signing in",
    ]);
    [
      "web-server",
      "front.ts",
      "front-settings",
      "web/Dockerfile",
      "localhost:8080",
      "port 8080",
      "`API_URL`",
      "API_PATIENCE",
      "start:web",
      "build:front",
      "web.yaml",
      "{{slug}}-web",
      "both images",
      "Both images",
      "two images",
      "through what serves the app",
      "the app's pods",
      "reaches what serves the app",
      // Of a program in front, which hands on what it does not read.
      "What serves the app is told",
      "hands every one on",
    ].forEach((gone) => {
      expect(text, gone).not.toContain(gone);
    });
    expect(text).toContain("#### Callers with a certificate\n");
    expect(text).not.toMatch(/## Who is calling\n\nNobody is asked\./);
    // Where a caller asks from outside is under /api, each time it is said
    // of the deployed project. At the root it is said twice: of the program
    // started alone with `cargo run`, and of the other project that was
    // applied to AWS.
    expect(text).toContain("https://app.example.com/api/whoami");
    expect(text).not.toContain("https://app.example.com/whoami");
    expect(text).toContain("http://localhost:3000/whoami");
    expect(text).toMatch(/the same question\s+is at `\/api\/whoami`/);
    // The proxy is in front of one program, and that is said where the
    // README says what the service's safety rests on.
    expect(text).toContain("Two things have to be true where it runs");
    expect(text).toContain(
      "Nothing but the proxy reaches the program, which answers for the page and for the API",
    );
    // What has been run for its reader, said as it is: a journey of its own
    // walks a project created this way as far as a cluster in a container,
    // and the README said nobody had built its image. Its overlay with a
    // way in is applied there too. What nobody has done is put a load
    // balancer in front of it.
    expect(text).toContain("**None of this has been applied to AWS for a project of this shape.**");
    expect(text).toContain("**That walk is not of this project.**");
    expect(text).toContain("**A second walk is of a project created as this one was**");
    expect(text).toMatch(/alone as far as a cluster in a container/);
    expect(text).toMatch(/Then the overlay with a way in is applied on that cluster/);
    expect(text).toMatch(
      /What neither walk has done is put a load balancer in front of this project/,
    );
    expect(text).not.toMatch(/hand this project's overlays for AWS to a cluster/);
    expect(text).not.toContain("Nobody has built this project's image");
    expect(text).not.toMatch(/both are\s+yours to run/);
    expect(text).toMatch(
      /last applied in front of a project of that\s+template\s+on 10 December 2026, in `us-east-1`/,
    );
    expect(text).not.toContain("A second check deploys it,");

    const things = (from: string, counted: string): readonly string[] =>
      from
        .slice(
          from.search(new RegExp(`${counted} things only\\s+an apply\\s+shows`)),
          from.indexOf("### On GovCloud"),
        )
        .split("\n")
        .filter((line) => line.startsWith("- **"));
    const named = (list: readonly string[]): readonly string[] =>
      list.map((thing) => /^- \*\*([^*]+)\*\*/.exec(thing)?.[1] ?? thing);

    expect(things(text, "Seven")).toHaveLength(7);
    expect(
      named(things(text, "Seven")).filter((thing) => !named(things(open, "Five")).includes(thing)),
    ).toEqual([
      "That a certificate signs somebody in to the app.",
      "The order things are replaced in when the check of certificates is turned off",
    ]);
    expect(
      named(things(theirs, "Eight")).filter(
        (thing) => !named(things(text, "Seven")).includes(thing),
      ),
    ).toEqual([
      "That both images are pulled.",
      "That a certificate signs somebody in through both images.",
    ]);
  });

  // Found by doing it (`scripts/clean-room-rust.mjs --auth client-certificate`):
  // the lines under In a container were the open project's, and run as they
  // stood they start a program that stops. The settings given there are the
  // ones given for `cargo run` under Who is calling, so that the README has
  // one example, and the journey is told what both say.
  it("says, beside the lines that run it in a container, that it stops until it is told who to believe, and gives lines that tell it", async () => {
    const [text, open] = await Promise.all([heldReadme(ID, AUTH), heldReadme(ID)]);
    const inAContainer = (from: string): string =>
      from.slice(from.indexOf("## In a container\n"), from.indexOf("## On Kubernetes\n"));
    const told = [
      "CLIENT_CERT_SUBJECT_HEADER=x-client-subject \\\n",
      "CLIENT_CERT_ISSUER_HEADER=x-client-issuer \\\n",
      "CLIENT_CERT_ISSUERS='[\"CN=MY AUTHORITY\"]' \\\n",
    ];

    expect(inAContainer(text)).toContain("does not come up");
    told.forEach((line) => {
      expect(inAContainer(text), line).toContain(line);
      expect(text.slice(text.indexOf("## Who is calling\n")), line).toContain(line);
    });
    expect(inAContainer(text)).toContain("  docker compose up --build\n");
    expect(inAContainer(text)).toContain(
      "curl -H 'x-client-subject: CN=ME' -H 'x-client-issuer: CN=MY AUTHORITY' http://localhost:3000/api/whoami",
    );
    // A project that asks nobody starts told nothing, and is told none of this.
    expect(inAContainer(open)).not.toContain("does not come up");
    expect(inAContainer(open)).not.toContain("CLIENT_CERT");
  });

  /** What a file makes as it is written: every line that is not a comment. */
  const made = (file = ""): readonly string[] =>
    file.split("\n").filter((line) => line !== "" && !line.startsWith("#"));
  /** What a file makes once the `#` is off the object at its end. */
  const offered = (file = ""): readonly string[] => {
    const lines = file.split("\n");
    const from = lines.indexOf("# apiVersion: v1");

    return from < 0
      ? []
      : lines
          .slice(from)
          .filter((line) => line !== "")
          .map((line) => line.replace(/^# ?/, ""));
  };
  /** Of those lines, the ones that then say something: not the ones still behind a `#`. */
  const set = (lines: readonly string[]): readonly string[] =>
    lines.filter((line) => !line.trim().startsWith("#"));
  /**
   * What a file offers as an object of its own behind a second `#`: the
   * lines that are still a comment from their first character once the
   * first `#` is off, with the second off too. A setting offered that way
   * is inside the first object, indented, and is not one of these.
   */
  const behindTwo = (file = ""): readonly string[] =>
    offered(file)
      .filter((line) => line.startsWith("# "))
      .map((line) => line.slice(2));

  // The same finding, on a cluster: the overlay for a cluster of one's own
  // told the servers nothing, and nothing said so, so the README's lines
  // there brought up pods that stop with no word of what to do. Every
  // project now lists a file for it, and in none does the file make anything
  // as created. That is the rule and not an omission: the only settings that
  // could be written for a certificate are made-up header names, which no
  // proxy writes over, so a server told them believes whoever can reach it.
  // They are offered behind a `#`, with that said beside them, and the
  // README says so before the lines that deploy.
  it("tells the servers on a cluster of one's own nothing until somebody takes the # off, and offers the made-up names its README gives with what they are", async () => {
    const [one, open, tokens, text] = await Promise.all([
      filesOf(ID),
      filesOf(ID, "none"),
      filesOf(ID, "oidc"),
      heldReadme(ID, AUTH),
    ]);
    const PATH = "deploy/kubernetes/local/identity.yaml";

    [one, open, tokens].forEach((files) => {
      expect(files["deploy/kubernetes/local/kustomization.yaml"]).toContain("  - identity.yaml\n");
      expect(made(files[PATH])).toEqual([]);
    });
    expect(offered(open[PATH])).toEqual([]);
    expect(offered(one[PATH])).toEqual([
      "apiVersion: v1",
      "kind: ConfigMap",
      "metadata:",
      // The name `base/api.yaml` reads, under the slug these files are read with.
      '  name: "x-identity"',
      "data:",
      "  CLIENT_CERT_SUBJECT_HEADER: x-client-subject",
      "  CLIENT_CERT_ISSUER_HEADER: x-client-issuer",
      "  CLIENT_CERT_ISSUERS: '[\"CN=MY AUTHORITY\"]'",
    ]);
    expect(offered(tokens[PATH]).slice(0, 2)).toEqual(["apiVersion: v1", "kind: ConfigMap"]);
    // And, behind a second `#`, the one setting a provider with no
    // certificate needs, which a provider beside a cluster of one's own is.
    // Offered and never set: it is what gives up the keys to whoever is on
    // the way, and is one host's alone.
    expect(offered(tokens[PATH])).toContain("  # OIDC_JWKS_UNENCRYPTED: keycloak.sso.svc:8080");
    expect(tokens[PATH]).toContain("For development only, and a second `#` to take off");
    // And the authority to believe about a provider's certificate, offered
    // the same way: the setting, and a second ConfigMap for the file, which
    // the overlay's own `namespace` places.
    expect(offered(tokens[PATH])).toContain("  # OIDC_CA_FILE: /etc/identity-ca/ca.pem");
    expect(behindTwo(tokens[PATH])).toEqual([
      "---",
      "apiVersion: v1",
      "kind: ConfigMap",
      "metadata:",
      '  name: "x-identity-ca"',
      "data:",
      "  ca.pem: |",
      "    -----BEGIN CERTIFICATE-----",
      "    ...",
      "    -----END CERTIFICATE-----",
    ]);
    // The folder is the one the server's manifest mounts, in every project:
    // optional, so that one with no such ConfigMap runs as it did.
    expect(tokens["deploy/kubernetes/base/api.yaml"]).toMatch(
      /volumes:\n(?: +#.*\n)+ +- name: identity-ca\n +configMap:\n +name: "x-identity-ca"\n +optional: true\n/,
    );
    expect(tokens["deploy/kubernetes/base/api.yaml"]).toMatch(
      /volumeMounts:\n(?: +(?:#|- name: database-password|mountPath: \/etc\/database-password|readOnly: true).*\n)+ +- name: identity-ca\n +mountPath: \/etc\/identity-ca\n +readOnly: true\n/,
    );
    expect(open["deploy/kubernetes/base/api.yaml"]).toBe(tokens["deploy/kubernetes/base/api.yaml"]);
    // What taking the `#` off is, said in the file and not left to the README.
    expect(one[PATH]).toContain("whoever can reach a server is");
    expect(one[PATH]).toContain("on a cluster that\n# enforces policies");
    // Once claimed here, and false: a proxy that does not write these
    // headers does not write over them either.
    expect(one[PATH]).not.toMatch(/signs\s+(#\s+)?nobody in/);

    const onKubernetes = text.slice(
      text.indexOf("## On Kubernetes\n"),
      text.indexOf("### Where it runs, and what it may use\n"),
    );

    expect(onKubernetes).toContain(
      "**There is one thing to do first, and it is yours to decide.**",
    );
    expect(onKubernetes).toContain("`local/identity.yaml`");
    expect(onKubernetes).toContain(
      "curl -H 'x-client-subject: CN=ME' -H 'x-client-issuer: CN=MY AUTHORITY' http://localhost:3000/api/whoami",
    );
    expect(onKubernetes).toContain(
      "**Those settings are for a cluster that is yours alone, and are never a deployment's.**",
    );
    expect(onKubernetes).not.toMatch(/take\s+every\s+caller\s+for\s+nobody/);
    // Said before the lines that deploy it, which is where it is needed.
    expect(onKubernetes.indexOf("one thing to do first")).toBeLessThan(
      onKubernetes.indexOf("kubectl apply --kustomize deploy/kubernetes/local"),
    );

    // The TypeScript templates had the finding and not the file: a project
    // of theirs that asks who is calling brought up pods that stop on a
    // cluster of one's own, and nothing said what to do about it. They have
    // the same three files now, to the word but for the source file each
    // names, listed by the same overlay, and their one README says it of
    // each kind of project before the lines that deploy one.
    const [nodeOpen, nodeTokens, nodeOne, nodeTwo] = await Promise.all([
      filesOf("service", "none"),
      filesOf("service", "oidc"),
      filesOf("service", "client-certificate"),
      filesOf("fullstack", "client-certificate"),
    ]);
    const typescript = (file = ""): string => file.replaceAll("`src/auth.rs`", "`src/auth.ts`");

    [nodeOpen, nodeTokens, nodeOne, nodeTwo].forEach((files) => {
      expect(files["deploy/kubernetes/local/kustomization.yaml"]).toContain("  - identity.yaml\n");
      expect(made(files[PATH])).toEqual([]);
    });
    expect(nodeOpen[PATH]).toBe(open[PATH]);
    expect(nodeTokens[PATH]).toBe(typescript(tokens[PATH]));
    expect(nodeOne[PATH]).toBe(typescript(one[PATH]));
    expect(nodeTwo[PATH]).toBe(nodeOne[PATH]);
    expect(offered(nodeOpen[PATH])).toEqual([]);
    expect(offered(nodeOne[PATH])).toEqual(offered(one[PATH]));
    expect(offered(nodeOne[PATH]).join("\n")).toContain(
      "CLIENT_CERT_SUBJECT_HEADER: x-client-subject",
    );

    [nodeOpen, nodeTwo].forEach((files) => {
      const text = files["README.md"] ?? "";
      const there = text.slice(text.indexOf("## On Kubernetes\n"), text.indexOf("## On AWS\n"));

      expect(there).toContain(
        "**A project that checks tokens (`--auth oidc`) has two things to fill in first.**",
      );
      expect(there).toContain("`deploy/kubernetes/local/identity.yaml`");
      expect(there).toMatch(/has one thing to\s+decide first\.\*\*/);
      expect(there).toMatch(/are never a\s+deployment's/);
      expect(there.indexOf("one thing to")).toBeLessThan(
        there.indexOf("kubectl apply --kustomize deploy/kubernetes/local"),
      );
    });
  });

  // The file a server is told of in `OIDC_CA_FILE` has to be somewhere the
  // server can read, and in a container that is nowhere until something
  // puts it there. On a cluster the server's manifest mounts a ConfigMap
  // (above). In compose the file hands the setting on and offers the lines
  // that mount a file of the project's, at the one path every place a
  // project names it agrees on.
  it("hands a file of authorities on to the server in compose and offers the lines that mount it, in either language", async () => {
    const projects = await Promise.all(
      (
        ["service", "fullstack", "rust-service", "rust-fullstack", "rust-fullstack-single"] as const
      ).map((id) => filesOf(id, "oidc")),
    );

    projects.forEach((files) => {
      const compose = files["compose.yaml"] ?? "";

      expect(compose).toContain("      OIDC_CA_FILE: ${OIDC_CA_FILE:-}\n");
      // Offered, and not set: a project that names no file mounts none, and
      // one that takes the `#` off with no file there is refused by compose
      // and not handed a folder of that name, which is what the long way of
      // writing a mount is for.
      expect(compose).toContain(
        [
          "    # volumes:",
          "    #   - type: bind",
          "    #     source: ./deploy/identity-ca.pem",
          "    #     target: /etc/identity-ca/ca.pem",
          "    #     read_only: true",
          "",
        ].join("\n"),
      );
      expect(compose).not.toMatch(/^ {4}volumes:\n {6}- type: bind/m);
      // Under deploy/, which no image is built from: a certificate put
      // there does not make the next build a new one.
      expect(files[".dockerignore"]).toMatch(/^deploy\/$/m);
      // The one path, as the manifests have it.
      expect(files["deploy/kubernetes/aws/identity.yaml"]).toContain(
        "OIDC_CA_FILE: /etc/identity-ca/ca.pem",
      );
      expect(files["deploy/kubernetes/base/api.yaml"]).toContain("mountPath: /etc/identity-ca\n");
      // And said in the README, with what a changed ConfigMap takes.
      expect(files["README.md"]).toContain("`OIDC_CA_FILE=/etc/identity-ca/ca.pem`");
      expect(files["README.md"]).toMatch(/kubectl rollout restart deployment\/x --namespace x/);
    });
  });

  // And the same finding under the overlay for AWS, for a project that
  // checks tokens. Its README's lines for a release brought up servers that
  // stop, since nothing there told them a provider: Terraform makes none,
  // and the one sentence that said where to put the ConfigMap was in a file
  // of another overlay. Every Rust project now lists a file for it there,
  // and in none does the file make anything as created.
  //
  // What it offers differs with the way of signing in, on purpose. For
  // tokens, the three settings the server does not start without, in a
  // ConfigMap that says its own namespace, because that overlay has none to
  // give it. Not the setting that lets keys come unencrypted: that is for a
  // provider beside a cluster of one's own, and this is a deployment. For a
  // certificate, nothing at all: the made-up headers are for a place nothing
  // else reaches, and what vouches for a certificate on AWS is the load
  // balancer, whose overlay has the ConfigMap.
  it("tells the servers under the overlay for AWS nothing until somebody says which provider, and offers a certificate project no made-up names there", async () => {
    const [one, open, tokens, two, text] = await Promise.all([
      filesOf(ID),
      filesOf(ID, "none"),
      filesOf(ID, "oidc"),
      filesOf("rust-fullstack", "oidc"),
      heldReadme(ID, "oidc"),
    ]);
    const PATH = "deploy/kubernetes/aws/identity.yaml";

    [one, open, tokens, two].forEach((files) => {
      expect(files["deploy/kubernetes/aws/kustomization.yaml"]).toContain("  - identity.yaml\n");
      expect(made(files[PATH])).toEqual([]);
    });
    expect(offered(open[PATH])).toEqual([]);
    expect(offered(one[PATH])).toEqual([]);
    expect(one[PATH]).toContain("../aws-door is this overlay");
    expect(one[PATH]).not.toContain("x-client-subject");
    expect(set(offered(tokens[PATH]))).toEqual([
      "apiVersion: v1",
      "kind: ConfigMap",
      "metadata:",
      // The name `base/api.yaml` reads, under the slug these files are read with.
      '  name: "x-identity"',
      '  namespace: "x"',
      "data:",
      "  OIDC_ISSUER: https://sso.example.com/realms/app",
      '  OIDC_AUDIENCE: "x"',
      "  OIDC_JWKS_URL: https://sso.example.com/realms/app/protocol/openid-connect/certs",
    ]);
    expect(tokens[PATH]).not.toContain("OIDC_JWKS_UNENCRYPTED");
    // And, behind a second `#`, the authority to believe about the
    // provider's own certificate, which a provider inside an organisation
    // needs said and one a public authority vouches for does not: the
    // setting, and the file it names as a ConfigMap of its own. That one
    // says its namespace too, for the reason the first does: made anywhere
    // else, what the server mounts is a folder with nothing in it.
    expect(offered(tokens[PATH])).toContain("  # OIDC_CA_FILE: /etc/identity-ca/ca.pem");
    expect(behindTwo(tokens[PATH])).toEqual([
      "---",
      "apiVersion: v1",
      "kind: ConfigMap",
      "metadata:",
      '  name: "x-identity-ca"',
      '  namespace: "x"',
      "data:",
      "  ca.pem: |",
      "    -----BEGIN CERTIFICATE-----",
      "    ...",
      "    -----END CERTIFICATE-----",
    ]);
    // The project of two containers takes the service's file as it is: what
    // serves the app reads the same ConfigMap.
    expect(two[PATH]).toBe(tokens[PATH]);

    // The TypeScript templates have the same file, to the word but for the
    // source file each names and the overlay for a cluster of one's own,
    // which a TypeScript project that goes by a certificate has no file in
    // to be pointed at. The overlay for AWS is held to being one in either
    // language (the `cli` tests), so a file it lists is in both.
    const [nodeOpen, nodeTokens, nodeOne, nodeTwo] = await Promise.all([
      filesOf("service", "none"),
      filesOf("service", "oidc"),
      filesOf("service", "client-certificate"),
      filesOf("fullstack", "oidc"),
    ]);

    [nodeOpen, nodeTokens, nodeOne, nodeTwo].forEach((files) => {
      expect(files["deploy/kubernetes/aws/kustomization.yaml"]).toContain("  - identity.yaml\n");
      expect(made(files[PATH])).toEqual([]);
    });
    expect(nodeOpen[PATH]).toBe(open[PATH]);
    expect(nodeTokens[PATH]).toBe(tokens[PATH]?.replace("`src/auth.rs`", "`src/auth.ts`"));
    expect(nodeTwo[PATH]).toBe(nodeTokens[PATH]);
    expect(offered(nodeOne[PATH])).toEqual([]);
    expect(nodeOne[PATH]).toContain("../aws-door is this overlay");
    expect(nodeOne[PATH]).toBe(one[PATH]?.replaceAll("`src/auth.rs`", "`src/auth.ts`"));
    // And their one README says it of a project that checks tokens, before
    // the lines that release one.
    const nodeText = nodeTokens["README.md"] ?? "";

    expect(nodeText).toContain("Such a project has a second thing to fill in before then");
    expect(nodeText.indexOf("second thing to fill in")).toBeLessThan(
      nodeText.indexOf("kubectl apply --kustomize deploy/kubernetes/aws"),
    );
    expect(nodeTwo["README.md"]).toContain("`OIDC_CLIENT_ID` is a line to add there for it");

    const onAws = text.slice(text.indexOf("## On AWS\n"), text.indexOf("### What is recorded\n"));

    expect(onAws).toContain("**There are two things to fill in before the first release**");
    expect(onAws).toContain("`deploy/kubernetes/aws/identity.yaml`");
    expect(onAws).toMatch(/Terraform makes no identity provider/);
    // Said before the lines that release it, which is where it is needed.
    expect(onAws.indexOf("two things to fill in")).toBeLessThan(
      onAws.indexOf("kubectl apply --kustomize deploy/kubernetes/aws"),
    );
    // And the same in the README of the project of two containers.
    expect(await heldReadme("rust-fullstack", "oidc")).toContain(
      "**There are two things to fill in before the first release**",
    );

    // A project that goes by a certificate is told the other thing, in the
    // same place: the lines of a release bring up servers that stop, and
    // which overlay it is released with. Its file says nothing can be done
    // there, so the README has to say where something can.
    const certificates = await Promise.all([
      heldReadme(ID, "client-certificate"),
      heldReadme("rust-fullstack", "client-certificate"),
    ]);

    certificates.forEach((readme) => {
      const there = readme.slice(
        readme.indexOf("## On AWS\n"),
        readme.indexOf("### What is recorded\n"),
      );

      expect(there).toContain("**The lines below do not bring this project up by themselves.**");
      expect(there).toMatch(/`aws\/identity\.yaml` tells them\s+nothing, on purpose/);
      expect(there).toMatch(
        /release with\s+`deploy\/kubernetes\/aws-door` in the `kubectl apply` line/,
      );
      expect(there.indexOf("do not bring this project up")).toBeLessThan(
        there.indexOf("kubectl apply --kustomize deploy/kubernetes/aws"),
      );
    });
    // And the TypeScript templates' one README says it of such a project.
    expect(nodeOne["README.md"]).toContain("is not brought up by\nthe lines below at all");
    // And so does the Rust service's, which is one README for every sign-in
    // as theirs is: it had neither passage, and its lines for a release
    // brought up servers that stop for both kinds of project.
    const service = (await filesOf("rust-service", "none"))["README.md"] ?? "";

    expect(service).toContain("Such a project has a second thing to fill in before then");
    expect(service).toContain("is not brought up by\nthe lines below at all");
    expect(service.indexOf("is not brought up by")).toBeLessThan(
      service.indexOf("kubectl apply --kustomize deploy/kubernetes/aws"),
    );
  });

  it("names in its README only headings it has and files the project has", async () => {
    const text = await heldReadme(ID, AUTH);
    const files = Object.keys(await filesOf(ID));
    const addresses = text
      .split("\n")
      .filter((line) => /^#{1,4} /.test(line))
      .map((line) =>
        line
          .replace(/^#+ /, "")
          .toLowerCase()
          .replace(/[^\w\- ]/g, "")
          .replaceAll(" ", "-"),
      );
    const linked = [...text.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1] ?? "");
    const named = [...text.matchAll(/`((?:web|src|tests)\/[\w./-]+)`/g)]
      .map((match) => match[1] ?? "")
      .filter(
        (path) =>
          !path.endsWith("/") &&
          !/^web\/(dist|package-lock\.json)/.test(path) &&
          !/^(web\/)?src\/(resources\/|app\.rs$)/.test(path) &&
          !generatedForApp(templates[ID].config.web?.app).includes(path),
      );

    expect(linked.length).toBeGreaterThan(5);
    expect(linked.filter((address) => !addresses.includes(address))).toEqual([]);
    expect(named.length).toBeGreaterThan(15);
    expect([...new Set(named)].filter((path) => !files.includes(path))).toEqual([]);
  });
});
