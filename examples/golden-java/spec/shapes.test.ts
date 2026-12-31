import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { emitSpringKit, emitSpringMigrations, emitSpringResource } from "@formationjs/api-spring";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { Operation, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DATABASE_URL } from "../../golden-rust/spec/serving";
import { JAR, JAVA, dropSchemas, queried, schemaIn } from "./service";

// Schemas that are valid and that a careless emitter would write as Java that
// does not compile, or that compiles and then sends a property back under
// another name.
//
// The golden resources are schemas somebody would write on a good day. What is
// here is a property for every word Java keeps, names no Java name could be,
// names that differ in case alone, options named as an enum's own methods, and
// every subset of the operations for each way a record is keyed. They are
// compiled as Java 17 with warnings as errors, against the libraries in the
// jar this project builds, and then served, in memory and in Postgres: what is
// sent has to come back.
//
// The unit tests in `packages/api-spring` say what text is written. This is
// where a compiler says the text is Java.

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const SCRATCH = here("../build/shapes");

const text = { type: "string" } as const;

const schemaOf = (title: string, properties: Readonly<Record<string, Json>>): Json => ({
  title,
  type: "object",
  required: Object.keys(properties),
  properties,
});

/** The words Java keeps, those it keeps in places, and what every object has already. */
const WORDS = (
  "abstract assert boolean break byte case catch char class const continue default do double " +
  "else enum extends final finally float for goto if implements import instanceof int interface " +
  "long native new package private protected public return short static strictfp super switch " +
  "synchronized this throw throws transient try void volatile while true false null _ " +
  "record var yield sealed permits module exports opens requires with to when " +
  "clone finalize getClass hashCode notify notifyAll toString wait equals"
).split(" ");

/** Names a generated file has a use for itself, and names that are no name in any language. */
const NAMES = [
  ...["key", "input", "before", "now", "value", "values", "resource", "handlers", "memory"],
  ...["object", "required", "list", "anything", "INPUT", "COLUMNS", "RESOURCE", "Column", "Rules"],
  ...[
    "first-name",
    "firstName",
    "FirstName",
    "first name",
    "first_name",
    "first.name",
    "FIRSTNAME",
  ],
  ...["2nd", "-", "+", "$", "$ref", "@type", "\u00e9", "\u540d\u524d", 'a"b\\c', "%s", "a'b", "*/"],
];

const PROPERTIES = [...new Set([...WORDS, ...NAMES])];

/** Options that would be an enum's own methods, words Java keeps, or one constant. */
const OPTIONS = [
  "value",
  "values",
  "valueOf",
  "name",
  "ordinal",
  "class",
  "null",
  "a-b",
  "a b",
  "AB",
  "",
];

const AWKWARD = schemaOf(
  "Awkward",
  Object.fromEntries(PROPERTIES.map((name) => [name, text] as const)),
);

const NESTED = schemaOf("Nest", {
  id2: text,
  // Documents and options, each a type of its own named for the field.
  class: schemaOf("x", { class: { enum: OPTIONS }, Class: text, int: { type: "integer" } }),
  Class: schemaOf("x", { record: { type: "array", items: schemaOf("x", { new: text }) } }),
  input: { enum: OPTIONS },
  resource: { type: "array", items: { enum: ["a", "b"] } },
  routes: { enum: [1, 2] },
  maybe: {
    type: "object",
    required: [],
    properties: { null: { anyOf: [text, { type: "null" }] }, any: {}, default: { type: "number" } },
  },
});

const TITLES =
  "Class Default Int Enum New News Package System Optional Override2 Golden Kit Table Select User".split(
    " ",
  );

const OPERATIONS: readonly Operation[] = ["list", "read", "create", "update", "delete"];

/** Every subset of the operations but the empty one, which means all of them. */
const SUBSETS = Array.from({ length: 2 ** OPERATIONS.length - 1 }, (_, index) =>
  OPERATIONS.filter((_operation, bit) => ((index + 1) >> bit) % 2 === 1),
);

/** One for each way a record is keyed, and one that is its key and nothing else. */
const KEYED: readonly (readonly [title: string, schema: string, options: ResourceOptions])[] = [
  ["Minted", "../../golden/schemas/order.json", {}],
  ["Sent", "../../golden-api/schemas/device.json", {}],
  ["Numbered", "../../golden-api/schemas/visit.json", {}],
  ["Painted", "../../golden-api/schemas/seat.json", { key: "number" }],
  ["Named", "../../golden-api/schemas/product.json", { key: "sku" }],
  ["Bare", "../../golden-api/schemas/token.json", {}],
];

const resourceOf = (schema: Json, title: string, options: ResourceOptions = {}) => {
  const form = fromJsonSchema(schema, { name: title });

  if (form.kind === "failed") throw new Error(`${title} is not read`);

  const resource = resourceFromForm(form.value, options);

  if (resource.kind === "failed") {
    throw new Error(`${title}: ${resource.diagnostics.map(({ message }) => message).join()}`);
  }

  return resource.value;
};

const words = (at: number): string => String.fromCharCode(65 + Math.floor(at / 26), 65 + (at % 26));

const resources = [
  resourceOf(AWKWARD, "Awkward"),
  resourceOf(NESTED, "Nest"),
  // And records called what Java, or a file of the project's, might call something.
  ...TITLES.map((title) => resourceOf(schemaOf(title, { note: text }), title)),
  ...KEYED.flatMap(([title, schema, options]) =>
    SUBSETS.map((operations, at) =>
      resourceOf(
        JSON.parse(readFileSync(new URL(schema, import.meta.url), "utf8")) as Json,
        `${title}${words(at)}`,
        {
          ...options,
          operations,
        },
      ),
    ),
  ),
];

const written = [
  ...resources.map((resource) =>
    emitSpringResource({
      resource,
      schemaOrigin: "generated",
      basePackage: "golden",
      database: "postgres",
    }),
  ),
  emitSpringMigrations({ resources, previous: undefined, existing: [] }),
];

/** The libraries this project is built with, out of the jar it makes. */
const LIBRARIES = join(SCRATCH, "boot", "BOOT-INF", "lib", "*");

const tool = (name: string): string => join(dirname(JAVA), name);

const run = (
  name: string,
  args: readonly string[],
  cwd = SCRATCH,
): Readonly<{ code: number | null; said: string }> => {
  const { status, stdout, stderr } = spawnSync(tool(name), args, { cwd, encoding: "utf8" });

  return { code: status, said: `${stdout}${stderr}` };
};

const compiled = (): Readonly<{ code: number | null; said: string }> => {
  const java = [
    ...emitSpringKit({ basePackage: "golden", database: "postgres" }).files,
    ...written.flatMap(({ files }) => files),
  ].filter(({ path }) => path.startsWith("src/main/java/"));

  java.forEach(({ path, content }) => {
    mkdirSync(dirname(join(SCRATCH, path)), { recursive: true });
    writeFileSync(join(SCRATCH, path), content);
  });
  // The app itself, as it is: it finds whatever is under its package.
  const own = ["GoldenApplication", "Services"].map((name) => `src/main/java/golden/${name}.java`);

  // With its settings, and the migrations of these resources in place of its own.
  cpSync(here("../src/main/resources"), join(SCRATCH, "classes"), { recursive: true });
  rmSync(join(SCRATCH, "classes", "db"), { recursive: true });
  written
    .flatMap(({ files }) => files)
    .filter(({ path }) => path.startsWith("src/main/resources/"))
    .forEach(({ path, content }) => {
      const at = join(SCRATCH, "classes", path.slice("src/main/resources/".length));

      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, content);
    });
  own.forEach((path) => cpSync(here(`../${path}`), join(SCRATCH, path)));
  // In a file, since there are more of them than a command line is let hold.
  writeFileSync(
    join(SCRATCH, "sources.txt"),
    [...java.map(({ path }) => path), ...own].map((path) => `"${path}"`).join("\n"),
  );

  return run("javac", [
    ...["--release", "17", "-encoding", "UTF-8", "-parameters", "-proc:none"],
    // Of what javac warns of, all but a class file of a library's that names
    // an annotation the library does not bring.
    ...["-Xlint:all,-classfile", "-Werror", "-Xmaxerrs", "20"],
    ...["-cp", LIBRARIES, "-d", "classes", "@sources.txt"],
  ]);
};

type Served = Readonly<{ url: string; stop: () => void }>;

const served = (database?: string): Promise<Served> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      JAVA,
      ["-cp", ["classes", LIBRARIES].join(delimiter), "golden.GoldenApplication"],
      { cwd: SCRATCH, stdio: ["pipe", "pipe", "inherit"] },
    );

    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`the JVM exited with ${code}`)));
    createInterface({ input: child.stdout }).on("line", (line) => {
      const port = /^listening (\d+)$/.exec(line)?.[1];

      if (port !== undefined) {
        resolve({ url: `http://127.0.0.1:${port}`, stop: () => void child.stdin.end() });
      }
    });
    child.stdin.write(database === undefined ? "start\n" : `start ${database}\n`);
  });

describe("schemas that are awkward in Java", () => {
  const running: Served[] = [];

  beforeAll(() => {
    rmSync(SCRATCH, { recursive: true, force: true });
    mkdirSync(join(SCRATCH, "boot"), { recursive: true });
    expect(run("jar", ["xf", JAR], join(SCRATCH, "boot"))).toEqual({ code: 0, said: "" });
  });
  afterAll(async () => {
    running.forEach(({ stop }) => stop());
    if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
  });

  it("are written, each of them", () => {
    expect(PROPERTIES.length).toBeGreaterThan(90);
    expect(SUBSETS).toHaveLength(31);
    expect(
      written.flatMap(({ diagnostics }) =>
        diagnostics.filter(({ severity }) => severity === "error").map(({ message }) => message),
      ),
    ).toEqual([]);
  });

  it("compile as Java 17 with nothing to warn of", () => {
    expect(compiled()).toEqual({ code: 0, said: "" });
  });

  it("send back what they were sent, under the names it was sent by", async () => {
    const service = await served();
    const nest = {
      id2: "x",
      class: { class: "valueOf", Class: "y", int: 3 },
      Class: { record: [{ new: "z" }] },
      input: "",
      resource: ["b", "a"],
      routes: 2,
      maybe: { null: null, any: null },
    };
    const bodies: readonly (readonly [path: string, body: Json])[] = [
      ["/awkwards", Object.fromEntries(PROPERTIES.map((name) => [name, `the ${name}`]))],
      ["/nests", nest],
      ...OPTIONS.map((input) => ["/nests", { ...nest, input, maybe: { default: 1.5 } }] as const),
    ];

    running.push(service);

    const answers = await Promise.all(
      bodies.map(async ([path, body]) => {
        const answer = await fetch(`${service.url}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const { id, ...record } = (await answer.json()) as Readonly<Record<string, Json>>;

        return { status: answer.status, minted: typeof id, record };
      }),
    );

    expect(answers).toEqual(
      bodies.map(([, record]) => ({ status: 201, minted: "string", record })),
    );
  });

  it.skipIf(DATABASE_URL === undefined)(
    "keep it in Postgres, find it by each name, and write over it",
    async () => {
      const url = DATABASE_URL ?? "";
      const schema = await schemaIn(url);
      const service = await served(schema.url);
      const asked = (path: string, method = "GET", body?: Json): Promise<Response> =>
        fetch(`${service.url}${path}`, {
          method,
          headers: { "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const sent = Object.fromEntries(PROPERTIES.map((name) => [name, `the ${name}`]));

      running.push(service);

      const made = await asked("/awkwards", "POST", sent);
      const { id } = (await made.json()) as { id: string };

      expect(made.status).toBe(201);
      // A second, which no filter below is to find.
      expect(
        (
          await asked(
            "/awkwards",
            "POST",
            Object.fromEntries(PROPERTIES.map((name) => [name, "other"])),
          )
        ).status,
      ).toBe(201);

      const found = await Promise.all(
        PROPERTIES.map(async (name) => {
          const asks = encodeURIComponent(name);
          const list = await asked(`/awkwards?${asks}=${encodeURIComponent(`the ${name}`)}`);
          const { items } = (await list.json()) as { items?: readonly { id: string }[] };

          return [name, list.status, items?.map((item) => item.id)];
        }),
      );

      // Two of the names are read out of a schema as open values, which no list is
      // narrowed by: one every JavaScript object has, and one with a dot in it.
      expect(found).toEqual(
        PROPERTIES.map((name) =>
          ["toString", "first.name"].includes(name) ? [name, 422, undefined] : [name, 200, [id]],
        ),
      );

      const change = { 'a"b\\c': "x'; --", class: "y", "*/": "z", first_name: "w" };

      expect((await asked(`/awkwards/${id}`, "PATCH", change)).status).toBe(200);

      // The row itself, column by column: each value is where its name says, and
      // the two spellings of a name have not been given one column.
      const rows = await queried(url, async (client) => {
        const { rows: columns } = await client.query<{ name: string }>(
          `select column_name as name from information_schema.columns
           where table_schema = $1 and table_name = 'awkwards' order by ordinal_position`,
          [schema.name],
        );
        const { rows: stored } = await client.query<Record<string, string>>(
          `select * from "${schema.name}"."awkwards" where id = $1`,
          [id],
        );

        return columns.map(({ name }) => stored[0]?.[name]);
      });

      expect(rows).toEqual([
        id,
        ...PROPERTIES.map((name) => ({ ...sent, ...change })[name as keyof typeof change]),
      ]);
    },
  );
});
