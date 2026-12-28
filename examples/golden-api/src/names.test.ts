import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { executeCreate, executeResource } from "@formationjs/cli";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { project, typecheck } from "./typechecking";

// What a resource may be called.
//
// A resource's record type is exported under the resource's bare name and
// imported by that name into the modules beside it. So a resource called
// `Record` puts its own `Record` in scope of modules that write
// `Record<string, unknown>`, and they stop compiling; one called `Date`
// compiles and changes what a type test in the client asks. The generator
// refuses such a name (`resource/name-reserved`), from a list.
//
// A list kept by memory goes stale the day an emitter reaches for another
// global, so this spec derives it and proves it, in three steps:
//
//   1. Every identifier the committed generated modules look up in scope is
//      read out of them, and each one a resource could be named is refused.
//   2. So is every name that would turn one of a resource's *derived* names
//      (`<Name>Client`, `<Name>Wire`) into one of those identifiers.
//   3. Then real output is typechecked, under this project's own compiler
//      settings: for names close to the refused ones, which must compile; and
//      for the refused ones themselves, written out as they would have been,
//      which must not, or must be seen to mean something else.

/** The folders under each generated tree, and what the resource in each is called. */
const NAMES: Readonly<Record<string, string>> = {
  orders: "Order",
  products: "Product",
  books: "Book",
  tickets: "Ticket",
  meetings: "Meeting",
  devices: "Device",
  seats: "Seat",
  tags: "Tag",
  categories: "Category",
  customers: "Customer",
};

/**
 * What a resource's name can look like: the name is PascalCase by the time a
 * generator sees it, so an identifier with an underscore in it (`MAX_LIMIT`)
 * or a small first letter (`crypto`, `z`) is one no resource can be called.
 */
const NAMEABLE = /^[A-Z][A-Za-z0-9]*$/;

const sourceFiles = (directory: string): readonly string[] =>
  readdirSync(join(project, directory), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(`${directory}/${entry.name}`)
      : entry.name.endsWith(".ts")
        ? [`${directory}/${entry.name}`]
        : [],
  );

const GENERATED = [
  ...sourceFiles("src/generated"),
  ...sourceFiles("src/express"),
  ...sourceFiles("src/fastify"),
];

const parsed = (path: string, content: string): ts.SourceFile =>
  ts.createSourceFile(path, content, ts.ScriptTarget.ES2022, true);

const everyNode = (node: ts.Node): readonly ts.Node[] => [
  node,
  ...node.getChildren().flatMap(everyNode),
];

/**
 * Whether an identifier is looked up in scope where it stands. The right side
 * of `a.b` or `A.B` and the name of a property are not: nothing in scope can
 * change what they mean.
 */
const lookedUp = (node: ts.Identifier): boolean => {
  const parent = node.parent;

  return !(
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node) ||
    (ts.isMethodSignature(parent) && parent.name === node) ||
    (ts.isBindingElement(parent) && parent.propertyName === node) ||
    (ts.isImportSpecifier(parent) && parent.propertyName === node) ||
    (ts.isExportSpecifier(parent) && parent.propertyName === node)
  );
};

/**
 * The identifiers a file looks up that a resource could be named, leaving out
 * its type parameters. Those are binders of the file's own (`<T>`, the `Key`
 * of a mapped type): each means something only inside the type that declares
 * it, where no generated module mentions the record.
 */
const leanedOnIn = (file: ts.SourceFile): readonly string[] => {
  const nodes = everyNode(file);
  const bound = nodes.filter(ts.isTypeParameterDeclaration).map((node) => node.name.text);

  return nodes
    .filter(ts.isIdentifier)
    .filter(lookedUp)
    .map((node) => node.text)
    .filter((name) => NAMEABLE.test(name) && !bound.includes(name));
};

/** The resources whose names a file's own identifiers are built from: its folder's, or all of them. */
const ownersOf = (path: string): readonly string[] => {
  const folder = path.split("/").slice(-2)[0] ?? "";
  const owner = NAMES[folder];

  return owner === undefined ? Object.values(NAMES) : [owner];
};

/**
 * What an app no list of which is followed says of following, in `createApp`, so that
 * the file that starts the service compiles before a list is followed and after.
 *
 * Refused of a resource that is followed and of no other (`FOLLOWED_NAMES` in
 * `@formationjs/resource`): the app module imports no record by its bare name, so there
 * is nothing for these to be taken for. That they compile is asked below.
 */
const FOLLOWED_ONLY: readonly string[] = ["AbortSignal", "Following"];

/** Every identifier the generated modules lean on that is not one of a resource's own. */
const LEANED_ON = [
  ...new Set(
    GENERATED.flatMap((path) =>
      leanedOnIn(parsed(path, readFileSync(join(project, path), "utf8"))).filter(
        (name) =>
          !FOLLOWED_ONLY.includes(name) && !ownersOf(path).some((owner) => name.includes(owner)),
      ),
    ),
  ),
].sort();

/**
 * How a resource's name becomes its other names: `["create", "Routes"]` for
 * `createOrderRoutes`. Read off the orders folder, which has every module.
 */
const DERIVATIONS = [
  ...new Set(
    GENERATED.filter((path) => path.includes("/orders/"))
      .flatMap((path) =>
        everyNode(parsed(path, readFileSync(join(project, path), "utf8")))
          .filter(ts.isIdentifier)
          .map((node) => node.text),
      )
      .filter((name) => name.includes("Order") && name !== "Order")
      .map((name) => name.replace("Order", "|")),
  ),
].map((pattern) => pattern.split("|") as [string, string]);

/** The names whose derived names would be one of the identifiers leaned on. */
const STEMS = [
  ...new Set(
    LEANED_ON.flatMap((name) =>
      DERIVATIONS.filter(
        ([before, after]) =>
          name.startsWith(before) &&
          name.endsWith(after) &&
          name.length > before.length + after.length,
      ).map(([before, after]) => name.slice(before.length, name.length - after.length)),
    ).filter((stem) => NAMEABLE.test(stem)),
  ),
].sort();

type Generated = Readonly<{
  ok: boolean;
  codes: readonly string[];
  files: readonly Readonly<{ path: string; content: string }>[];
}>;

/** One run of the generator, in this process, writing nothing. */
const generate = async (
  name: string,
  out: string,
  stack: Readonly<{ api: string; db?: string; client?: string }>,
  schema: Readonly<{ path: string; key?: string }> = { path: "schemas/product.json", key: "sku" },
): Promise<Generated> => {
  const run = await executeResource(
    schema.path,
    {
      ...stack,
      ...(schema.key === undefined ? {} : { key: schema.key }),
      name,
      openapi: true,
      operations: [],
      out,
      force: false,
      dryRun: true,
    },
    project,
  );

  return {
    ok: run.ok,
    codes: run.diagnostics.map((diagnostic) => diagnostic.code),
    files: run.files.flatMap((file) =>
      file.content === undefined ? [] : [{ path: file.path, content: file.content }],
    ),
  };
};

const FULL = { api: "hono", db: "postgres", client: "fetch" } as const;

const refusedBy = async (names: readonly string[]): Promise<readonly string[]> =>
  (
    await Promise.all(
      names.map(async (name) => {
        const run = await generate(name, "src/probe", FULL);

        return !run.ok && run.codes.includes("resource/name-reserved") ? [name] : [];
      }),
    )
  ).flat();

// Generated text is typechecked without being written: see `./typechecking`,
// which the spec of operation subsets shares.

// A long first compile: TypeScript reads zod's and the frameworks' types.
const SLOW = 180_000;

describe("what a resource may be called", () => {
  it("finds the identifiers the generated modules lean on", () => {
    // The scan itself, pinned at the names the review found, so that a change
    // which made it find nothing would not pass as "nothing to refuse".
    expect(LEANED_ON).toEqual(
      expect.arrayContaining([
        "Record",
        "Readonly",
        "Promise",
        "Response",
        "Request",
        "Pick",
        "NonNullable",
        "Date",
        "Row",
        "SqlClient",
        "Hono",
        "Context",
        "Router",
        "Express",
        "MALFORMED",
        "UUID",
      ]),
    );
    // A type parameter is not one of them, and neither is a name of a resource's own.
    expect(LEANED_ON).not.toContain("T");
    expect(LEANED_ON).not.toContain("Key");
    expect(LEANED_ON.filter((name) => name.includes("Order"))).toEqual([]);
    expect(DERIVATIONS).toEqual(
      expect.arrayContaining([
        ["", "Client"],
        ["", "Wire"],
        ["create", "Routes"],
        ["createPostgres", "Repository"],
      ]),
    );
  });

  it(
    "refuses every one of them as a resource's name",
    async () => {
      // An emitter that starts using another global, or declaring another
      // constant, fails here until the name is added to the list.
      expect(await refusedBy(LEANED_ON)).toEqual(LEANED_ON);
    },
    SLOW,
  );

  it(
    "refuses a name one of whose derived names would be one of them",
    async () => {
      // `Sql` would have a client type `SqlClient`, which the Postgres
      // repository module exports from the same folder.
      expect(STEMS).toEqual(expect.arrayContaining(["OnThe", "Sql"]));
      expect(await refusedBy(STEMS)).toEqual(STEMS);
    },
    SLOW,
  );

  it(
    "says which name, and how to choose another",
    async () => {
      const run = await executeResource(
        "schemas/product.json",
        {
          api: "hono",
          name: "Record",
          operations: [],
          out: "src/probe",
          force: false,
          dryRun: true,
        },
        project,
      );
      const refusal = run.diagnostics.find((entry) => entry.code === "resource/name-reserved");

      expect(run.ok).toBe(false);
      expect(run.problem).toBe("input");
      expect(refusal?.severity).toBe("error");
      expect(refusal?.message).toContain('"Record"');
      expect(refusal?.message).toContain("--name");
    },
    SLOW,
  );

  it(
    "generates code that compiles for names that only come close",
    async () => {
      // The suffixes a resource's own names are built with, and plurals and
      // neighbours of the refused names. None is a name the modules use.
      const close = [
        "Key",
        "Page",
        "Input",
        "Client",
        "Wire",
        "Body",
        "Issue",
        "Answer",
        "Handlers",
        "Repository",
        "Records",
        "Requests",
        "Responses",
        "Dates",
      ];
      const runs = await Promise.all([
        ...close.map((name) => generate(name, `src/probe/hono-${name}`, FULL)),
        // The other API framework, and the authored schema whose repository
        // asks the app for a field (the one module that writes `Pick`).
        ...close.map((name) => generate(name, `src/probe/express-${name}`, { api: "express" })),
        ...close.map((name) => generate(name, `src/probe/fastify-${name}`, { api: "fastify" })),
        generate("Reply", "src/probe/authored", FULL, { path: "schemas/ticket.ts" }),
      ]);

      expect(runs.map((run) => run.ok)).toEqual(runs.map(() => true));
      expect(typecheck(runs.flatMap((run) => run.files))).toEqual([]);
    },
    SLOW,
  );

  it.each(["hono", "express", "fastify"])(
    "generates a project on %s that compiles with resources called what only a followed one may not be",
    async (api) => {
      const folder = mkdtempSync(join(tmpdir(), "formation-names-"));

      try {
        const resources = FOLLOWED_ONLY.map((name) => {
          const path = join(folder, `${name}.json`);

          writeFileSync(
            path,
            JSON.stringify({
              title: name,
              type: "object",
              required: ["title"],
              properties: { title: { type: "string", minLength: 1 } },
            }),
          );

          return path;
        });
        const run = await executeCreate(
          "src/probe/followed-names",
          { template: "service", cli: "workspace:*", api, resources, force: false, dryRun: true },
          project,
        );
        const app = run.files.flatMap(({ path, content }) =>
          content !== undefined && /^src\/(?:app\.ts$|resources\/.*\.ts$)/.test(path)
            ? [{ path: `src/probe/followed-names/${path}`, content }]
            : [],
        );

        expect(run.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
        expect(app.map(({ path }) => path)).toEqual(
          expect.arrayContaining([
            "src/probe/followed-names/src/app.ts",
            "src/probe/followed-names/src/resources/followings/model.ts",
          ]),
        );
        expect(typecheck(app)).toEqual([]);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    SLOW,
  );

  it(
    "would not have compiled under a refused name, or would have meant something else",
    async () => {
      // A refused name cannot be generated any more, so its output is written
      // the way the generator would have: the output for a name it accepts,
      // with that name replaced throughout. This is the review's reproduction
      // (`--name Record`), kept runnable.
      const generated = await generate("Zzyzx", "src/probe/stand-in", FULL);
      const managed = await generate("Zzyzx", "src/probe/managed-stand-in", FULL, {
        path: "schemas/ticket.ts",
      });
      // One line of an app's own code, beside the generated modules: a record
      // read from a reply is not text. It states something true of every
      // resource, so it has to go on compiling under any name.
      const stand = [
        ...generated.files,
        {
          path: (generated.files[0]?.path ?? "").replace(/[^/]+$/, "app.ts"),
          content: [
            `import type { ZzyzxWire } from "./client";`,
            "",
            "// @ts-expect-error a record is not text",
            `export const wire: ZzyzxWire = "text";`,
            "",
          ].join("\n"),
        },
      ];
      const written = (
        files: Generated["files"],
        name: string,
      ): readonly Readonly<{ path: string; content: string }>[] =>
        files.map((file) => ({
          path: file.path.replace(/src\/probe\/[^/]+\//, `src/probe/as-${name}/`),
          content: file.content
            .replaceAll("Zzyzx", name)
            .replaceAll("zzyzx", `${name.charAt(0).toLowerCase()}${name.slice(1)}`),
        }));
      const broken = [
        "Record",
        "Response",
        "Promise",
        "Readonly",
        "NonNullable",
        "Row",
        "SqlClient",
        "MALFORMED",
        "Date",
      ];
      const errors = typecheck([
        ...broken.flatMap((name) => written(stand, name)),
        ...written(managed.files, "Pick"),
        // The stand-ins themselves, unrenamed: what is being replaced does compile.
        ...stand,
        ...managed.files,
      ]);
      const errorsFor = (name: string): readonly string[] =>
        errors
          .filter((error) => error.file.includes(`/as-${name.toLowerCase()}/`))
          .map((error) => error.message);

      expect(generated.ok && managed.ok).toBe(true);
      expect([...broken, "Pick"].filter((name) => errorsFor(name).length === 0)).toEqual([]);
      expect(errors.filter((error) => error.file.includes("stand-in"))).toEqual([]);
      // What the review saw, word for word.
      expect(errorsFor("Record")).toContain("Type 'Record' is not generic.");
      expect(errorsFor("Promise")).toContain("Type 'Promise' is not generic.");
      expect(errorsFor("Pick")).toContain("Type 'Pick' is not generic.");
      expect(errorsFor("Row")).toContain(
        "Import declaration conflicts with local declaration of 'Row'.",
      );
      expect(errorsFor("SqlClient")).toContain("Duplicate identifier 'SqlClient'.");
      // And the kind no compiler reports where it happens. Called `Date`, the
      // client module compiles, and is wrong: it asks `T extends Date` of each
      // value to find the dates in a reply, `Date` is now the record, and so
      // every reply is typed as text. The error is in the app's line, which
      // stopped being one.
      expect(errorsFor("Date")).toContain("Unused '@ts-expect-error' directive.");
      expect(
        errors.filter(
          (error) => error.file.includes("/as-date/") && error.file.endsWith("client.ts"),
        ),
      ).toEqual([]);
    },
    SLOW,
  );
});
