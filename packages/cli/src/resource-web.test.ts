import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import type { Outcome } from "@formationjs/core";
import type { ServerStack } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import { PRODUCES } from "./describe.js";
import { headerFor } from "./header.js";
import type { GeneratedResource, ResourceOptions, ResourceRequest } from "./resource.js";
import {
  checkWebOut,
  checkWebPlace,
  executeResource,
  generateResource,
  resourceToCommand,
} from "./resource.js";
import type { RunResult } from "./run.js";

// The web side of a resource whose routes are in another language: the
// TypeScript that calls Rust routes, in a folder of its own.
//
// What is asserted here is what is decided in `resource.ts`: what the folder
// holds and does not, that each file is the one a TypeScript API has beside
// it, and what is refused. That the files compile is the golden projects' to
// show (examples/golden, examples/golden-rust), and that the Rust routes
// answer as this client expects is the golden Rust project's spec.

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/schemas/${name}`, import.meta.url));

// Nothing is written by a pipeline run: these only have to be two places.
const outDir = fileURLToPath(new URL("../../../examples/golden-api/src/out", import.meta.url));
const webOutDir = fileURLToPath(new URL("../../../examples/golden-api/src/web", import.meta.url));

const rust: ServerStack = { api: "axum", client: "fetch" };
const typescript: ServerStack = { api: "hono", client: "fetch" };
const formed = { stack: { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 } } as const;
const drawn = { stack: { uiLibrary: "mui", uiMajor: 9 } } as const;
/** Everything a run can be asked for that a browser is sent. */
const everything = { form: formed, listPage: drawn } as const;

const product = (extra: Partial<ResourceRequest> = {}): Promise<Outcome<GeneratedResource>> =>
  generateResource({
    schemaPath: fixture("product.json"),
    schemaLibrary: "json-schema",
    key: "sku",
    server: rust,
    outDir,
    ...extra,
  });

const generated = async (extra: Partial<ResourceRequest> = {}): Promise<GeneratedResource> => {
  const outcome = await product(extra);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

/** The same resource beside Rust routes, with a web side, and beside TypeScript ones. */
const twins = async (
  extra: Partial<ResourceRequest> = {},
): Promise<Readonly<{ web: GeneratedResource; twin: GeneratedResource }>> => ({
  web: await generated({ ...extra, webOutDir }),
  twin: await generated({ ...extra, server: typescript }),
});

const errors = (outcome: Outcome<GeneratedResource>): readonly string[] =>
  outcome.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => diagnostic.message);

const webPaths = (resource: GeneratedResource): readonly string[] =>
  (resource.web?.files ?? []).map((file) => file.path);

const inWeb = (resource: GeneratedResource, path: string): string =>
  resource.web?.files.find((file) => file.path === path)?.content ?? "";

const beside = (resource: GeneratedResource, path: string): string =>
  resource.files.find((file) => file.path === path)?.content ?? "";

const UNPLACED =
  "--api axum writes a resource's routes in another language, and the TypeScript that calls them (a client, a form, a table, a page) is not written into that folder: pass --web-out to say where it goes.";

/**
 * A statement that imports types from one of the modules a client's types
 * are declared in: the repository's and the handlers' beside TypeScript
 * routes, the types module on a web side. Before formatting each is one line.
 */
const TYPE_IMPORT = /^import type \{ ([^}]*) \} from "\.\/(repository|handlers|types)";$/;

/** A module less those statements: everything in it that is not where its types are from. */
const body = (text: string): string =>
  text
    .split("\n")
    .filter((line) => !TYPE_IMPORT.test(line))
    .join("\n");

/** The types those statements import, whichever module each is from. */
const imported = (text: string): readonly string[] =>
  text
    .split("\n")
    .flatMap((line) => TYPE_IMPORT.exec(line)?.[1]?.split(", ") ?? [])
    .sort();

/** Each declaration of a types module: a comment and the type under it. */
const declarations = (types: string): readonly string[] =>
  types
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.includes("export type "));

describe("the web side of a resource whose routes are in Rust", () => {
  it("is everything the flags give beside a TypeScript API, less what is a server", async () => {
    const { twin } = await twins(everything);
    // And asked for a database and a description as well, which a web side
    // has no part of: the fullest folder a TypeScript API has to compare with.
    const web = await generated({
      ...everything,
      server: { ...rust, database: "postgres" },
      openapi: true,
      webOutDir,
    });
    const full = await generated({
      ...everything,
      server: { ...typescript, database: "postgres" },
      openapi: true,
    });

    expect(webPaths(web)).toEqual([
      "schema.ts",
      "model.ts",
      "types.ts",
      "client.ts",
      "index.ts",
      "ProductListTable.tsx",
      "ProductListPage.tsx",
      "useProductListPage.ts",
      "ProductDetails.tsx",
      "ProductDetailsPage.tsx",
      "useProductDetailsPage.ts",
      "ProductForm/schema.ts",
      "ProductForm/store.ts",
      "ProductForm/controls.tsx",
      "ProductForm/ProductForm.tsx",
      "ProductForm/index.ts",
    ]);
    // Exactly the files of the TypeScript folder that are not a server's,
    // and one of its own in their place: nothing else went missing or came.
    expect(
      full.files.map((file) => file.path).filter((path) => !webPaths(web).includes(path)),
    ).toEqual([
      "repository.ts",
      "handlers.ts",
      "openapi.ts",
      "example.ts",
      "routes.ts",
      "table.sql",
      "repository.postgres.ts",
    ]);
    expect(webPaths(web).filter((path) => !twin.files.some((file) => file.path === path))).toEqual([
      "types.ts",
    ]);
    expect(web.web?.files.every((file) => file.content.startsWith("// Generated by"))).toBe(true);
  });

  it("leaves the Rust module as it is written with no web side", async () => {
    const stack: ServerStack = { api: "axum", database: "postgres" };
    const alone = await generated({ server: stack, openapi: true });
    const web = await generated({
      ...everything,
      server: { ...stack, client: "fetch" },
      openapi: true,
      webOutDir,
    });

    expect(web.folder).toBe(alone.folder);
    expect(web.files).toEqual(alone.files);
    expect(web.module).toEqual(alone.module);
    expect(web.table).toEqual(alone.table);
    expect(alone.web).toBeUndefined();
  });

  it("names its folder as a TypeScript resource's is, by the URL segment, beside a module Rust can name", async () => {
    const { web, twin } = await twins({ name: "PurchaseOrder" });

    expect(web.folder).toBe("purchase_orders");
    expect(web.web?.folder).toBe("purchase-orders");
    expect(web.web?.folder).toBe(twin.folder);
  });

  it("imports nothing a server would run, and holds no module of one", async () => {
    const { web } = await twins(everything);
    // Every relative import in the folder, as the path it leads to from the
    // file it is in: `../model` in the form's folder is `model`.
    const targets = (web.web?.files ?? []).flatMap((file) =>
      [...file.content.matchAll(/from "(\.{1,2}\/[^"]+)"/g)].map((match) =>
        posix.join(posix.dirname(file.path), match[1] ?? ""),
      ),
    );

    expect(targets.length).toBeGreaterThan(20);
    expect(
      targets.filter((target) =>
        ["repository", "handlers", "routes", "openapi", "example"].includes(target),
      ),
    ).toEqual([]);
    // And each leads to a file the folder holds, so the folder stands alone:
    // nothing in it reaches for a module that was left with the server.
    expect(
      targets.filter(
        (target) =>
          !webPaths(web).some((path) =>
            [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`].includes(path),
          ),
      ),
    ).toEqual([]);
    // The types module is types: nothing in it is there when the code runs.
    expect(inWeb(web, "types.ts")).not.toMatch(/^(export )?(const|function|let|var|class) /m);
  });
});

describe("the same emitters, the same text", () => {
  it("writes the validator, the model and the form as they are beside TypeScript routes, to the character", async () => {
    const { web, twin } = await twins(everything);
    const same = [
      "schema.ts",
      "model.ts",
      "ProductListPage.tsx",
      "ProductDetails.tsx",
      "ProductDetailsPage.tsx",
      "useProductDetailsPage.ts",
      "ProductForm/schema.ts",
      "ProductForm/store.ts",
      "ProductForm/controls.tsx",
      "ProductForm/ProductForm.tsx",
      "ProductForm/index.ts",
    ];

    expect(same.filter((path) => inWeb(web, path) === "")).toEqual([]);
    expect(same.filter((path) => inWeb(web, path) !== beside(twin, path))).toEqual([]);
  });

  it("writes the client, the table and the page's hook the same but for where their types are from", async () => {
    const { web, twin } = await twins(everything);
    const retyped = ["client.ts", "ProductListTable.tsx", "useProductListPage.ts"];

    // Every line that is not such an import is the same line.
    expect(retyped.filter((path) => body(inWeb(web, path)) !== body(beside(twin, path)))).toEqual(
      [],
    );
    // And the types imported are the same types, from one module for two.
    expect(retyped.filter((path) => imported(inWeb(web, path)).length === 0)).toEqual([]);
    expect(retyped.map((path) => imported(inWeb(web, path)))).toEqual(
      retyped.map((path) => imported(beside(twin, path))),
    );
    // One statement where the TypeScript client has two: its two modules
    // are one module here, and it is not imported from twice.
    expect(inWeb(web, "client.ts")).toContain(
      'import type { ProductFilter, ProductPage, ProductSort, ProductIssue, ProductRowIssue } from "./types";',
    );
    expect(beside(twin, "client.ts")).toContain(
      'import type { ProductFilter, ProductPage, ProductSort } from "./repository";\nimport type { ProductIssue, ProductRowIssue } from "./handlers";',
    );
  });

  it("declares each type the client is written in terms of in the words the server's modules declare it in", async () => {
    const { web, twin } = await twins();
    const declared = declarations(inWeb(web, "types.ts"));
    const server = `${beside(twin, "repository.ts")}\n${beside(twin, "handlers.ts")}`;

    expect(declared.map((block) => /export type (\w+)/.exec(block)?.[1])).toEqual([
      "ProductFilter",
      "ProductSort",
      "ProductPage",
      "ProductIssue",
      // An issue at a row of a file of records, which a create takes.
      "ProductRowIssue",
    ]);
    // Comment and all: a declaration here is one of theirs, moved.
    expect(declared.filter((block) => !server.includes(block))).toEqual([]);
    // The ends of a range are among the filter's members, under the routes' names for them.
    expect(inWeb(web, "types.ts")).toContain('"price.from"?: number;');
    expect(inWeb(web, "types.ts")).toContain('import type { Product } from "./model";');
  });

  it("exports the folder through an index a browser can be sent whole", async () => {
    const { web } = await twins();

    expect(inWeb(web, "index.ts").replace(headerFor("index.ts"), "").split("\n")).toEqual([
      'export { productSchema } from "./schema";',
      'export { productInputSchema } from "./model";',
      'export type { Product, ProductInput, ProductKey } from "./model";',
      // Once, though the binding names the module in two places.
      'export type { ProductFilter, ProductSort, ProductPage, ProductIssue, ProductRowIssue } from "./types";',
      'export { createProductClient } from "./client";',
      expect.stringContaining('} from "./client";'),
      "",
    ]);
  });

  it("says of the page what a run beside TypeScript routes says, the client it is to be handed among it", async () => {
    const { web, twin } = await twins(everything);

    expect(web.form).toEqual(twin.form);
    expect(web.listTable).toEqual(twin.listTable);
    expect(web.listPage).toEqual(twin.listPage);
    expect(web.listPage?.client).toEqual({
      module: "client",
      factory: "createProductClient",
      record: "ProductWire",
    });
  });

  it("is the folder the description says it is", async () => {
    const { web } = await twins(everything);
    const entries = webPaths(web).map((path) => {
      const [first = "", ...rest] = path.split("/");

      return rest.length === 0 ? first : `${first}/`;
    });

    expect(entries.filter((entry, at) => entries.indexOf(entry) === at)).toEqual(
      (PRODUCES["resource"]?.web?.files ?? []).map((file) =>
        file.path.replace("<Name>", "Product"),
      ),
    );
  });
});

describe("a web side of less than everything", () => {
  it("is the client and what it is typed by, asked for a client alone", async () => {
    const web = await generated({ webOutDir });

    expect(webPaths(web)).toEqual(["schema.ts", "model.ts", "types.ts", "client.ts", "index.ts"]);
    expect(web.form).toBeUndefined();
    expect(web.listPage).toBeUndefined();
  });

  it("is a form with no client, which asks the validator and calls nothing", async () => {
    const web = await generated({ server: { api: "axum" }, form: formed, webOutDir });

    expect(webPaths(web)).toEqual([
      "schema.ts",
      "model.ts",
      "types.ts",
      "index.ts",
      "ProductForm/schema.ts",
      "ProductForm/store.ts",
      "ProductForm/controls.tsx",
      "ProductForm/ProductForm.tsx",
      "ProductForm/index.ts",
    ]);
    expect(inWeb(web, "ProductForm/schema.ts")).toContain(
      'export { productInputSchema } from "../model";',
    );
  });

  it("has no types module where the resource lists nothing and is sent nothing it could refuse", async () => {
    const web = await generated({ operations: ["read", "delete"], webOutDir });

    expect(webPaths(web)).toEqual(["schema.ts", "model.ts", "client.ts", "index.ts"]);
    expect(inWeb(web, "client.ts")).not.toContain("./types");
    expect(inWeb(web, "index.ts")).not.toContain("./types");
  });

  it("is not written at all where nothing for a browser was asked for", async () => {
    // A place and nothing to put there: the pipeline writes the module. The
    // command refuses the flag before it gets this far (see below).
    const alone = await generated({ server: { api: "axum" }, webOutDir });

    expect(alone.web).toBeUndefined();
    expect(alone.files.map((file) => file.path)).toContain("mod.rs");
  });

  it("still refuses a table with no client to type its rows", async () => {
    const outcome = await product({ server: { api: "axum" }, listTable: drawn, webOutDir });

    expect(errors(outcome)).toEqual([
      "A resource's table shows what its client's list returns, and is typed by it: ask for a client as well.",
    ]);
  });
});

describe("what a Rust resource is refused with no place for its web side", () => {
  it("is a client, which used to be left out of a run that then called itself a success", async () => {
    const outcome = await product();

    expect(outcome.kind).toBe("failed");
    expect(errors(outcome)).toEqual([UNPLACED]);
  });

  it("is a form, a table and a page, in the same words", async () => {
    const asked: readonly Partial<ResourceRequest>[] = [
      { server: { api: "axum" }, form: formed },
      { listTable: drawn },
      { listPage: drawn },
    ];

    expect(await Promise.all(asked.map(async (extra) => errors(await product(extra))))).toEqual(
      asked.map(() => [UNPLACED]),
    );
  });

  it("is told once, however much was asked for", async () => {
    expect(errors(await product(everything))).toEqual([UNPLACED]);
  });

  it("is nothing where nothing for a browser was asked for: the module is written as ever", async () => {
    const outcome = await product({ server: { api: "axum", database: "postgres" } });

    expect(outcome.kind).toBe("ok");
    expect(errors(outcome)).toEqual([]);
  });
});

describe("beside routes that ask who is calling", () => {
  const guard = {
    rules: { read: "signed-in", write: ["maintainer"] },
    challenge: "Bearer",
  } as const;
  // A guarded Rust resource is one of a project's: its rules are written
  // against the project's app module (see `generateResource`).
  const guarded = { guard, appModule: "crate::app", project: true } as const;

  it("the client has the two refusals a client beside guarded TypeScript routes has", async () => {
    const web = await generated({ ...everything, ...guarded, webOutDir });
    const twin = await generated({ ...everything, guard, project: true, server: typescript });
    const open = await generated({ ...everything, webOutDir });

    expect(body(inWeb(web, "client.ts"))).toBe(body(beside(twin, "client.ts")));
    expect(inWeb(web, "client.ts")).toContain('Readonly<{ kind: "unauthenticated" }>');
    expect(inWeb(web, "client.ts")).toContain('Readonly<{ kind: "forbidden" }>');
    expect(inWeb(open, "client.ts")).not.toContain("unauthenticated");
    // And the routes it calls were written with the same rules: who may do
    // what, as the constants each handler asks before it does anything.
    expect(beside(web, "handlers.rs")).toMatch(
      /const MAY_READ: crate::app::Grant\s*=\s*crate::app::Grant::SignedIn;/,
    );
    expect(beside(web, "handlers.rs")).toMatch(
      /const MAY_CREATE: crate::app::Grant\s*=\s*crate::app::Grant::Roles\(&\["maintainer"\]\);/,
    );
    expect(beside(web, "routes.rs")).toContain("I: Identify");
  });

  it("and none of that is in a project's module that was given no rules", async () => {
    // The app module alone is no sign of rules. It is also where an attempt
    // to change a record is put on record, which every project's module is
    // written against, so a test that looked for it would pass with no guard.
    const unruled = await generated({
      ...everything,
      appModule: "crate::app",
      project: true,
      webOutDir,
    });

    expect(beside(unruled, "handlers.rs")).toContain("crate::app");
    expect(beside(unruled, "handlers.rs")).not.toContain("Grant");
    expect(beside(unruled, "routes.rs")).not.toContain("Identify");
    expect(inWeb(unruled, "client.ts")).not.toContain("unauthenticated");
  });

  it("the page says what it says beside guarded TypeScript routes, `may` and all", async () => {
    const web = await generated({ ...everything, ...guarded, webOutDir });
    const twin = await generated({ ...everything, guard, project: true, server: typescript });

    expect(inWeb(web, "ProductListPage.tsx")).toBe(beside(twin, "ProductListPage.tsx"));
    expect(body(inWeb(web, "useProductListPage.ts"))).toBe(
      body(beside(twin, "useProductListPage.ts")),
    );
    expect(inWeb(web, "useProductListPage.ts")).toContain(
      "You are not signed in, or your sign-in has run out.",
    );
    expect(inWeb(web, "useProductListPage.ts")).toContain("You are not permitted to do that.");
    expect(inWeb(web, "useProductListPage.ts")).toContain("ProductListPageMay");
  });

  it("is still refused where there is no app module for the rules to be written against", async () => {
    const outcome = await product({ ...everything, guard, webOutDir });

    expect(errors(outcome)).toEqual([
      expect.stringContaining('set "app" under "server" in formation.config.json'),
    ]);
  });
});

describe("--web-out, held against the rest of the command", () => {
  const WHAT =
    "--web-out is where the TypeScript that calls a resource's routes is written when those routes are in another language (--api axum)";
  const messages = (
    options: Parameters<typeof checkWebOut>[0],
    server: ServerStack | undefined,
  ): readonly string[] => checkWebOut(options, server).map((diagnostic) => diagnostic.message);

  it("is nothing to object to beside Rust routes with something to write there", () => {
    expect(messages({ webOut: "web", client: "fetch" }, rust)).toEqual([]);
    expect(messages({ webOut: "web", state: "zustand" }, { api: "axum" })).toEqual([]);
    expect(messages({ webOut: "web", list: "page", client: "fetch" }, rust)).toEqual([]);
    // And nothing to object to where it was not passed, whatever the stack.
    expect(messages({ client: "fetch" }, typescript)).toEqual([]);
    expect(messages({}, { database: "postgres" })).toEqual([]);
  });

  it("is refused beside a TypeScript API, where the web side is written beside the routes", () => {
    expect(messages({ webOut: "web", client: "fetch" }, typescript)).toEqual([
      `${WHAT}. Beside --api hono the routes are TypeScript too, and the web side is written beside them, in the resource's folder under --out: leave --web-out out.`,
    ]);
    expect(messages({ webOut: "web" }, { api: "express" })[0]).toContain("Beside --api express");
  });

  it("is refused where the run writes no routes at all", () => {
    expect(messages({ webOut: "web" }, { database: "postgres" })).toEqual([
      `${WHAT}, and this run writes no routes: leave --web-out out.`,
    ]);
  });

  it("is refused beside Rust routes with nothing asked for that would go there", () => {
    expect(messages({ webOut: "web" }, { api: "axum", database: "postgres" })).toEqual([
      "--web-out is where a client, a form, a table or a page is written, and this run asks for none of them: pass --client, --state with --ui, or --list as well, or leave --web-out out.",
    ]);
  });

  it("says nothing where the flags made no stack, which is refused for a reason of its own", () => {
    expect(messages({ webOut: "web" }, undefined)).toEqual([]);
  });

  it("is echoed after --out, so the command printed is the command that ran", () => {
    expect(
      resourceToCommand(
        "schemas/product.json",
        rust,
        { out: "service/src", webOut: "web/src/resources", operations: [] },
        undefined,
        { uiLibrary: "mui", uiMajor: 9 },
        "page",
      ),
    ).toBe(
      [
        "formation resource schemas/product.json",
        "--api axum",
        "--client fetch",
        "--ui mui@9",
        "--list page",
        "--out service/src",
        "--web-out web/src/resources",
      ].join(" \\\n  "),
    );
  });
});

describe("--web-out, held against --out", () => {
  const cwd = fileURLToPath(new URL("../../../examples/golden-api", import.meta.url));
  const placed = (out: string, webOut: string): readonly string[] =>
    checkWebPlace({ out, webOut }, cwd).map((diagnostic) => diagnostic.message);
  const APART = (out: string, webOut: string): string =>
    `--web-out (${webOut}) and --out (${out}) have to be two folders, neither inside the other: one holds the Rust module and the other the TypeScript that calls it, each in a folder named for the resource, and here one would be written into the other's. Give --web-out a place of its own, such as web/src/resources.`;

  it("is nothing to object to where the two are apart, however near", () => {
    expect(placed("service/src", "web/src/resources")).toEqual([]);
    expect(placed("src", "web")).toEqual([]);
    // Outside the working directory, as a front end beside the service is.
    expect(placed("src", "../front/src/resources")).toEqual([]);
    // A name that begins as the other does is another folder.
    expect(placed("src", "src-web")).toEqual([]);
    expect(checkWebPlace({ out: "src" }, cwd)).toEqual([]);
  });

  it("is refused where it is the same folder, however either is spelled", () => {
    expect(placed("both", "both")).toEqual([APART("both", "both")]);
    expect(placed("both", "./both/")).toEqual([APART("both", "./both/")]);
    expect(placed("a/../both", join(cwd, "both"))).toEqual([APART("a/../both", join(cwd, "both"))]);
  });

  it("is refused inside --out, where the resource's two folders would be one in the other", () => {
    // `in/orders/` is the Rust module, and the web side would be `in/orders/orders/`.
    expect(placed("in", "in/orders")).toEqual([APART("in", "in/orders")]);
    expect(placed(".", "web")).toEqual([APART(".", "web")]);
  });

  it("is refused around --out, which is the same mistake from the other side", () => {
    expect(placed("w/orders", "w")).toEqual([APART("w/orders", "w")]);
    expect(placed("service/src", ".")).toEqual([APART("service/src", ".")]);
  });

  it("goes by the folders and not by how a name begins", () => {
    // Two dots at the start of a name are not a way out of a folder.
    expect(placed(".", "..web")).toEqual([APART(".", "..web")]);
    expect(placed("..web", "web")).toEqual([]);
  });

  it("is refused where it names no folder, which would be the working directory", () => {
    const NAMELESS =
      "--web-out names no folder: it is empty, and the web side would be written into the working directory. Name one, such as web/src/resources, or leave --web-out out.";

    expect(placed("service/src", "")).toEqual([NAMELESS]);
    expect(placed("service/src", "  ")).toEqual([NAMELESS]);
  });
});

/**
 * A throwaway directory to run the command in, gone again whichever way the
 * test ends. The Rust module is formatted by `rustfmt`, as every Rust file
 * formation writes is: these runs need it installed, as a project's do.
 */
const inDirectory = async (run: (cwd: string) => Promise<void>): Promise<void> => {
  const cwd = await mkdtemp(join(tmpdir(), "formation-resource-web-"));

  try {
    await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

const options: ResourceOptions = {
  api: "axum",
  client: "fetch",
  key: "sku",
  operations: [],
  out: "service/src",
  webOut: "web/src/resources",
  force: false,
  dryRun: false,
};

const command = (cwd: string, extra: Partial<ResourceOptions> = {}): Promise<RunResult> =>
  executeResource(fixture("product.json"), { ...options, ...extra }, cwd);

const RUST = [
  "service/src/products/mod.rs",
  "service/src/products/model.rs",
  "service/src/products/repository.rs",
  "service/src/products/handlers.rs",
  "service/src/products/routes.rs",
  "service/src/products/example.rs",
];
const WEB = [
  "web/src/resources/products/schema.ts",
  "web/src/resources/products/model.ts",
  "web/src/resources/products/types.ts",
  "web/src/resources/products/client.ts",
  "web/src/resources/products/index.ts",
];

const said = (result: RunResult): readonly string[] =>
  result.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => diagnostic.message);

const manifestIn = async (cwd: string): Promise<readonly string[]> =>
  Object.keys(
    (
      JSON.parse(await readFile(join(cwd, ".formation/manifest.json"), "utf8")) as Readonly<{
        files: Readonly<Record<string, string>>;
      }>
    ).files,
  );

describe("the command, writing a resource's two folders", () => {
  it("reports the files of both in one list, the module's first, and records them in one manifest", () =>
    inDirectory(async (cwd) => {
      const ran = await command(cwd);

      expect(said(ran)).toEqual([]);
      expect(ran.ok).toBe(true);
      expect(ran.files.map((file) => [file.path, file.status])).toEqual(
        [...RUST, ...WEB].map((path) => [path, "written"]),
      );
      expect([...(await manifestIn(cwd))].sort()).toEqual([...RUST, ...WEB].sort());
      // What the report says is what is on disk, in both places.
      expect(await readFile(join(cwd, WEB[3] ?? ""), "utf8")).toBe(ran.files[9]?.content);
      expect(await readFile(join(cwd, RUST[0] ?? ""), "utf8")).toBe(ran.files[0]?.content);
      expect(ran.stack).toBe("axum (Rust) + fetch client");
      expect(ran.reproduce).toContain("--out service/src \\\n  --web-out web/src/resources");
      // A second run finds its own work in both folders.
      expect((await command(cwd)).files.map((file) => file.status)).toEqual(
        [...RUST, ...WEB].map(() => "unchanged"),
      );
    }));

  it("lists both under --dry-run, as planned, and writes neither", () =>
    inDirectory(async (cwd) => {
      const ran = await command(cwd, { dryRun: true });

      expect(ran.ok).toBe(true);
      expect(ran.files.map((file) => [file.path, file.status])).toEqual(
        [...RUST, ...WEB].map((path) => [path, "planned"]),
      );
      expect(ran.files.every((file) => file.content.length > 0)).toBe(true);
      expect(await readdir(cwd)).toEqual([]);
    }));

  it("writes neither folder when a file in the web side was edited, and says which", () =>
    inDirectory(async (cwd) => {
      const client = join(cwd, WEB[3] ?? "");
      const module = join(cwd, RUST[0] ?? "");

      await command(cwd);

      const before = await readFile(module, "utf8");

      await writeFile(client, "// mine now\n", "utf8");

      // A run that would change the Rust module: it gains a description.
      const blocked = await command(cwd, { openapi: true });

      expect(blocked).toMatchObject({ ok: false, problem: "blocked", blocked: [WEB[3]] });
      expect(blocked.files).toEqual([]);
      // Nothing of the run happened, in the folder with no edited file either.
      expect(await readFile(module, "utf8")).toBe(before);
      expect(await readdir(join(cwd, "service/src/products"))).not.toContain("openapi.rs");
      expect(await readFile(client, "utf8")).toBe("// mine now\n");
    }));

  it("writes neither folder when a file in the Rust module was edited", () =>
    inDirectory(async (cwd) => {
      const types = join(cwd, WEB[2] ?? "");

      await command(cwd);

      const before = await readFile(types, "utf8");

      await writeFile(join(cwd, RUST[4] ?? ""), "// mine now\n", "utf8");

      // A run that would change the web side: no list, so no filter to type.
      const blocked = await command(cwd, { operations: ["read", "create"] });

      expect(blocked).toMatchObject({ ok: false, problem: "blocked", blocked: [RUST[4]] });
      expect(await readFile(types, "utf8")).toBe(before);
    }));

  it("replaces an edited file in either folder under --force, and both are formation's again", () =>
    inDirectory(async (cwd) => {
      const first = await command(cwd);

      await writeFile(join(cwd, WEB[3] ?? ""), "// mine now\n", "utf8");
      await writeFile(join(cwd, RUST[4] ?? ""), "// mine now\n", "utf8");

      const forced = await command(cwd, { force: true });
      const status = (path: string | undefined): string | undefined =>
        forced.files.find((file) => file.path === path)?.status;

      expect(forced.ok).toBe(true);
      expect([status(WEB[3]), status(RUST[4]), status(WEB[0]), status(RUST[0])]).toEqual([
        "written",
        "written",
        "unchanged",
        "unchanged",
      ]);
      expect(forced.files.map((file) => file.content)).toEqual(
        first.files.map((file) => file.content),
      );
      // On record again: the next run needs no force.
      expect((await command(cwd)).ok).toBe(true);
    }));
});

describe("the command, refusing", () => {
  it("a client beside Rust routes with no --web-out, where it used to say there was no such thing", () =>
    inDirectory(async (cwd) => {
      const { webOut: _left, ...placeless } = options;
      const ran = await executeResource(fixture("product.json"), placeless, cwd);

      expect(ran).toMatchObject({ ok: false, problem: "input" });
      expect(said(ran)).toEqual([UNPLACED]);
      expect(await readdir(cwd)).toEqual([]);
    }));

  it("--web-out beside a TypeScript API, as a wrong flag and before anything is read", () =>
    inDirectory(async (cwd) => {
      const ran = await command(cwd, { api: "hono" });

      expect(ran).toMatchObject({ ok: false, problem: "usage" });
      expect(said(ran)).toEqual([
        expect.stringContaining(
          "Beside --api hono the routes are TypeScript too, and the web side is written beside them",
        ),
      ]);
      expect(await readdir(cwd)).toEqual([]);
    }));

  it.each([
    { out: "both", webOut: "both" },
    { out: "in", webOut: "in/orders" },
    { out: "w/orders", webOut: "w" },
  ])(
    "--web-out $webOut beside --out $out, as a wrong flag and before anything is read",
    ({ out, webOut }) =>
      inDirectory(async (cwd) => {
        const ran = await command(cwd, { out, webOut, name: "Order" });

        expect(ran).toMatchObject({ ok: false, problem: "usage" });
        expect(said(ran)).toEqual([
          expect.stringContaining(
            `--web-out (${webOut}) and --out (${out}) have to be two folders, neither inside the other`,
          ),
        ]);
        expect(await readdir(cwd)).toEqual([]);
      }),
  );

  it("--web-out that names no folder, which used to mean the working directory", () =>
    inDirectory(async (cwd) => {
      const ran = await command(cwd, { webOut: "" });

      expect(ran).toMatchObject({ ok: false, problem: "usage" });
      expect(said(ran)).toEqual([expect.stringContaining("--web-out names no folder")]);
      expect(await readdir(cwd)).toEqual([]);
    }));

  it("says where --web-out points only of one it has not already said to leave out", () =>
    inDirectory(async (cwd) => {
      const ran = await command(cwd, { api: "hono", out: "both", webOut: "both" });

      expect(said(ran)).toEqual([expect.stringContaining("leave --web-out out")]);
    }));

  it("--web-out with nothing to write there, with every other wrong flag of the run", () =>
    inDirectory(async (cwd) => {
      const { client: _left, ...clientless } = options;
      const ran = await executeResource(
        fixture("product.json"),
        { ...clientless, operations: ["purge"] },
        cwd,
      );

      expect(ran).toMatchObject({ ok: false, problem: "usage" });
      expect(said(ran)).toEqual([
        expect.stringContaining('Unknown operation "purge"'),
        expect.stringContaining("this run asks for none of them"),
      ]);
    }));
});

/** A project's config, as much of one as says whether its callers are identified. */
const configOf = (auth: string): string =>
  JSON.stringify({
    server: {
      api: "axum",
      db: "postgres",
      auth,
      out: "src/resources",
      app: "src/app.rs",
      migrations: "migrations",
    },
    resources: [
      {
        schema: "schemas/task.json",
        ...(auth === "none" ? {} : { access: { read: "signed-in", write: "signed-in" } }),
      },
    ],
  });

/** A directory with a project's config in it and nothing else, inside a throwaway one. */
const inProjectOf = async (
  auth: string,
  run: (project: string, around: string) => Promise<void>,
): Promise<void> =>
  inDirectory(async (around) => {
    const project = join(around, "project");

    await mkdir(project);
    await writeFile(join(project, "formation.config.json"), configOf(auth), "utf8");
    await run(project, around);
  });

describe("the command, asked for a web side inside a project", () => {
  it("refuses one in a project that identifies its callers, wherever the routes are written", () =>
    inProjectOf("oidc", async (project, around) => {
      // The routes go outside the project, which is what let this through:
      // only `--out` was asked whose project it is in.
      const ran = await command(project, { out: "../elsewhere", webOut: "web/src" });

      expect(ran).toMatchObject({ ok: false, problem: "usage" });
      expect(ran.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        "project/resource-unguarded",
      ]);
      expect(said(ran)).toEqual([
        'web/src is in a formation project that identifies its callers ("auth": "oidc"), and `formation resource` does not read the project\'s access rules: the web side it wrote there would be of a resource whose routes are open. Its client would know nothing of a request refused for who is calling (a 401, a 403), which that project\'s routes answer, and its page would offer everyone everything. What calls a project\'s guarded routes has to be written by what reads the rules in formation.config.json, and that is where a project asks for a web side: a "web" section, with "out" under it in a project whose routes are in another language (the directory each resource\'s web side goes in). Then run `formation sync`.',
      ]);
      // It no longer says a Rust project gets none: its config can ask.
      expect(said(ran)[0]).not.toContain("gets none yet");
      // Nothing was planned, let alone written, in either place.
      expect(ran.files).toEqual([]);
      expect(await readdir(around)).toEqual(["project"]);
      expect(await readdir(project)).toEqual(["formation.config.json"]);
    }));

  it("refuses it under --dry-run too, which plans nothing it would not write", () =>
    inProjectOf("client-certificate", async (project) => {
      const ran = await command(project, {
        out: "../elsewhere",
        webOut: "web/src",
        dryRun: true,
      });

      expect(ran.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        "project/resource-unguarded",
      ]);
      expect(said(ran)[0]).toContain('("auth": "client-certificate")');
    }));

  it("says of the routes what it always said, where it is --out that is in the project", () =>
    inProjectOf("oidc", async (project) => {
      const ran = await command(project, { out: "src/other", webOut: "../front/src" });

      expect(said(ran)).toEqual([
        expect.stringContaining("the routes it wrote there would be open to anyone"),
      ]);
    }));

  it("writes one into a project whose routes are open, since open routes are what it is of", () =>
    inProjectOf("none", async (project) => {
      const ran = await command(project, { out: "../elsewhere", webOut: "web/src" });

      expect(said(ran)).toEqual([]);
      expect(ran.ok).toBe(true);
      expect(await readdir(join(project, "web/src/products"))).toContain("client.ts");
    }));
});

describe("the command, drawing a web side with a kit that is copied in", () => {
  const shadcn = { ui: "shadcn", list: "table" } as const;
  const components = (ui: string): string => JSON.stringify({ aliases: { ui } });
  const table = (cwd: string, folder: string): Promise<string> =>
    readFile(join(cwd, folder, "products/ProductListTable.tsx"), "utf8");
  /** Where the table imports its components from, each once. */
  const kits = (source: string): readonly string[] => [
    ...new Set(
      [...source.matchAll(/from "([^"]+)\/(?:button|table)";/g)].map((match) => match[1] ?? ""),
    ),
  ];

  it("reads components.json from the front end the web side is written into", () =>
    inDirectory(async (cwd) => {
      // Run from above both: the service is one folder and the front end
      // another, each set up on its own, and the one above has a
      // components.json that is neither's.
      await mkdir(join(cwd, "web"));
      await writeFile(join(cwd, "components.json"), components("@root/ui"), "utf8");
      await writeFile(join(cwd, "web/components.json"), components("~/kit"), "utf8");

      const ran = await command(cwd, shadcn);

      expect(said(ran)).toEqual([]);
      expect(kits(await table(cwd, "web/src/resources"))).toEqual(["~/kit"]);
    }));

  it("takes the nearest one, and looks no further up than where the command is run", () =>
    inDirectory(async (around) => {
      const cwd = join(around, "repository");

      await mkdir(join(cwd, "web/src"), { recursive: true });
      await writeFile(join(around, "components.json"), components("@outside/ui"), "utf8");
      await writeFile(join(cwd, "web/components.json"), components("~/kit"), "utf8");
      await writeFile(join(cwd, "web/src/components.json"), components("#nearest/ui"), "utf8");

      expect(said(await command(cwd, shadcn))).toEqual([]);
      expect(kits(await table(cwd, "web/src/resources"))).toEqual(["#nearest/ui"]);

      // With none at or below the working directory, the one above it is
      // some other project's, and shadcn's default applies.
      await rm(join(cwd, "web/components.json"));
      await rm(join(cwd, "web/src/components.json"));

      expect(said(await command(cwd, { ...shadcn, force: true }))).toEqual([]);
      expect(kits(await table(cwd, "web/src/resources"))).toEqual(["@/components/ui"]);
    }));

  it("falls back to the working directory's, as a front end that is the whole project has it", () =>
    inDirectory(async (cwd) => {
      await writeFile(join(cwd, "components.json"), components("@root/ui"), "utf8");

      expect(said(await command(cwd, shadcn))).toEqual([]);
      expect(kits(await table(cwd, "web/src/resources"))).toEqual(["@root/ui"]);
    }));

  it("lets the nearest file answer even where it names no alias: the default is that front end's", () =>
    inDirectory(async (cwd) => {
      await mkdir(join(cwd, "web"));
      await writeFile(join(cwd, "components.json"), components("@root/ui"), "utf8");
      await writeFile(join(cwd, "web/components.json"), JSON.stringify({ style: "new-york" }));

      expect(said(await command(cwd, shadcn))).toEqual([]);
      expect(kits(await table(cwd, "web/src/resources"))).toEqual(["@/components/ui"]);
    }));

  it("changes nothing beside a TypeScript API, which reads it where the command is run", () =>
    inDirectory(async (cwd) => {
      const { webOut: _left, ...beside } = options;

      await mkdir(join(cwd, "web"));
      await writeFile(join(cwd, "components.json"), components("@root/ui"), "utf8");
      await writeFile(join(cwd, "web/components.json"), components("~/kit"), "utf8");

      const ran = await executeResource(
        fixture("product.json"),
        { ...beside, ...shadcn, api: "hono", out: "web/src/resources" },
        cwd,
      );

      expect(said(ran)).toEqual([]);
      expect(kits(await table(cwd, "web/src/resources"))).toEqual(["@root/ui"]);
    }));
});

// The Rust server has no wake: a list followed there keeps to its turns, and
// a record is sent at the next one. What calls it must not say sooner. The
// client beside TypeScript routes that wake does say a tenth of a second, and
// it was once written beside Rust routes as it stood.
describe("a followed list beside Rust routes", () => {
  const reading = (extra: Partial<ResourceRequest>): Promise<Outcome<GeneratedResource>> =>
    generateResource({
      schemaPath: fileURLToPath(
        new URL("../../../examples/golden-api/followed/schemas/reading.json", import.meta.url),
      ),
      schemaLibrary: "json-schema",
      key: "number",
      outDir,
      follow: true,
      server: rust,
      webOutDir,
      ...extra,
    });
  const clientOf = async (extra: Partial<ResourceRequest>): Promise<string> => {
    const outcome = await reading(extra);

    return outcome.kind === "failed"
      ? errors(outcome).join("; ")
      : inWeb(outcome.value, "client.ts");
  };

  it.each([{}, { wake: "never" as const }])(
    "has a client that follows, and promises a record at a turn and no sooner: %o",
    async (wake) => {
      const client = await clientOf(wake);

      expect(client).toContain("follow: (");
      expect(client).toContain("usually within about two seconds of its being stored.");
      expect(client).not.toContain("tenth");
      // Beside TypeScript routes, which wake this list, the sentence is there to
      // be said: so its absence here is the Rust server's and not the schema's.
      const twin = await reading({ server: typescript, ...wake, webOutDir: outDir });

      expect(
        twin.kind === "failed"
          ? errors(twin).join("; ")
          : beside(twin.value, "client.ts").includes("within about a tenth"),
      ).toBe(!("wake" in wake));
      // And the routes it calls are there to be followed.
      expect(
        await reading(wake).then((outcome) =>
          outcome.kind === "failed" ? "" : beside(outcome.value, "routes.rs"),
        ),
      ).toContain("handlers::asks_for_events(");
    },
  );

  // What a project with no routes of formation's own is told to set names every
  // API a list is followed over, and Rust is one of them now.
  it("is named among the APIs a list is followed over, where a project has none", async () => {
    const outcome = await reading({ server: { client: "fetch" }, webOutDir: undefined as never });

    expect(errors(outcome)).toEqual([
      '"follow" is set for "Reading", and this project generates no routes to follow it over. Set "api" under "server" to hono, express, fastify or axum, or leave "follow" out.',
    ]);
  });

  it("is refused a wake, which the Rust server does not have yet", async () => {
    const outcome = await reading({ wake: "shows-writes" });

    expect(outcome.kind).toBe("failed");
    expect(errors(outcome)).toEqual([
      expect.stringContaining(
        'The axum target cannot yet wake a followed list: "Reading" states "wake": "shows-writes" in the project\'s config, and the Rust server has no wake yet.',
      ) as string,
    ]);
  });
});
