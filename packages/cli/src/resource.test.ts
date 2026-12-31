import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FieldShape, FormIR, Outcome } from "@formationjs/core";
import { ZOD_DATE } from "@formationjs/core";
import type { ServerStack } from "@formationjs/registry";
import {
  apiClientIds,
  apiClients,
  apiFrameworkIds,
  apiFrameworks,
  databaseIds,
  databases,
} from "@formationjs/registry";
import { FILTER_MESSAGES, targetFromForm } from "@formationjs/resource";
import { DECIMAL_PATTERN, WHOLE_PATTERN } from "@formationjs/server-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { headerFor } from "./header.js";
import type { GeneratedResource, ResourceRequest } from "./resource.js";
import {
  apiAdapters,
  checkAudit,
  checkLogs,
  clientAdapters,
  databaseAdapters,
  executeResource,
  generateResource,
  javaEmitters,
  resourceEmitters,
  resourceToCommand,
  runResource,
} from "./resource.js";

// The fixtures are the server-side golden project's own schemas, so what is
// asserted here is the same input whose output examples/golden-api typechecks
// and runs.
const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/schemas/${name}`, import.meta.url));

const outDir = fileURLToPath(new URL("../../../examples/golden-api/src/out", import.meta.url));

const both: ServerStack = { api: "hono", database: "postgres" };

const request = (
  name: string,
  extra: Partial<ResourceRequest> = {},
): Promise<Outcome<GeneratedResource>> =>
  generateResource({
    schemaPath: fixture(name),
    schemaLibrary: name.endsWith(".ts")
      ? "zod"
      : name.endsWith(".yaml")
        ? "openapi"
        : "json-schema",
    server: both,
    outDir,
    ...extra,
  });

const generate = async (
  name: string,
  extra: Partial<ResourceRequest> = {},
): Promise<GeneratedResource> => {
  const outcome = await request(name, extra);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

const contentOf = (resource: GeneratedResource, path: string): string =>
  resource.files.find((file) => file.path === path)?.content ?? "";

/**
 * A resource from a schema written here, for a shape no fixture has. The
 * generator reads a schema from a file, so it is written to one, in a folder
 * that is gone again whichever way the run ends.
 */
const generateFrom = async (
  schema: Readonly<Record<string, unknown>>,
  extra: Partial<ResourceRequest> = {},
): Promise<GeneratedResource> => {
  const scratch = await mkdtemp(join(tmpdir(), "formation-resource-"));

  try {
    const schemaPath = join(scratch, "schema.json");

    await writeFile(schemaPath, JSON.stringify(schema));

    const outcome = await generateResource({
      schemaPath,
      schemaLibrary: "json-schema",
      server: both,
      outDir,
      ...extra,
    });

    if (outcome.kind === "failed") {
      throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
    }

    return outcome.value;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
};

/**
 * A record with no column a list is sorted by: its key is one the routes
 * mint, which nobody described and no table shows; its one group is drawn a
 * part at a time, and a list is put in order of a whole field; and its tags
 * are a list, which has no column. The routes still sort it, by that key.
 */
const unsortable = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Visit",
  type: "object",
  required: ["patient"],
  properties: {
    patient: {
      type: "object",
      required: ["name"],
      properties: { name: { type: "string" }, phone: { type: "string" } },
    },
    tags: { type: "array", items: { type: "string" } },
  },
};

describe("the registry and the server adapter maps agree", () => {
  // The same tie `adapters.test.ts` makes for the front-end half: the registry
  // says what is available, this package holds the adapters, and nothing in
  // the type system connects the two.
  it("has an API adapter for every available API framework, and for no planned one", () => {
    const available = apiFrameworkIds.filter((id) => apiFrameworks[id].status === "available");

    expect(
      [apiAdapters, resourceEmitters, javaEmitters].flatMap((map) => Object.keys(map)).sort(),
    ).toEqual([...available].sort());
  });

  it("binds the TypeScript kit for a TypeScript framework, and emits any other whole", () => {
    // The three maps are three ways of generating a resource, and which one a
    // framework is in follows from its language: a binding has a kit to bind
    // only where the kit is written in the framework's language.
    const inTypeScript = apiFrameworkIds.filter(
      (id) =>
        apiFrameworks[id].status === "available" && apiFrameworks[id].language === "typescript",
    );

    const inAnother = apiFrameworkIds.filter(
      (id) =>
        apiFrameworks[id].status === "available" && apiFrameworks[id].language !== "typescript",
    );

    expect(Object.keys(apiAdapters).sort()).toEqual([...inTypeScript].sort());
    expect([resourceEmitters, javaEmitters].flatMap((map) => Object.keys(map)).sort()).toEqual(
      [...inAnother].sort(),
    );
  });

  it("has a client adapter for every available client, and for no planned one", () => {
    const available = apiClientIds.filter((id) => apiClients[id].status === "available");

    expect(Object.keys(clientAdapters).sort()).toEqual([...available].sort());
  });

  it("has a database adapter for every available database, and for no planned one", () => {
    const available = databaseIds.filter((id) => databases[id].status === "available");

    expect(Object.keys(databaseAdapters).sort()).toEqual([...available].sort());
  });
});

describe("what a run writes", () => {
  it("names the folder after the resource's URL segment", async () => {
    const product = await generate("product.json", { key: "sku" });

    expect(product.name).toBe("Product");
    expect(product.folder).toBe("products");
  });

  it("writes the whole server side when asked for an API and a database", async () => {
    const product = await generate("product.json", { key: "sku" });

    expect(product.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "model.ts",
      "repository.ts",
      "handlers.ts",
      "example.ts",
      "routes.ts",
      "table.sql",
      "repository.postgres.ts",
      "index.ts",
    ]);
  });

  it("writes only the table for a database alone: SQL needs no validator beside it", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: { database: "postgres" },
    });

    expect(product.files.map((file) => file.path)).toEqual(["table.sql"]);
  });

  it("adds a client beside the routes it calls, and exports it from the index", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: { api: "hono", client: "fetch" },
    });

    expect(product.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "model.ts",
      "repository.ts",
      "handlers.ts",
      "example.ts",
      "routes.ts",
      "client.ts",
      "index.ts",
    ]);
    expect(contentOf(product, "index.ts")).toContain(
      'export { createProductClient } from "./client";',
    );
  });

  it("writes no table for an API alone", async () => {
    const product = await generate("product.json", { key: "sku", server: { api: "hono" } });

    expect(product.files.map((file) => file.path)).not.toContain("table.sql");
    expect(product.files).toHaveLength(7);
  });

  it("describes the routes when asked, and exports the description from the index", async () => {
    const plain = await generate("product.json", { key: "sku", server: { api: "hono" } });
    const described = await generate("product.json", {
      key: "sku",
      server: { api: "hono" },
      openapi: true,
    });

    expect(plain.files.map((file) => file.path)).not.toContain("openapi.ts");
    expect(plain.mount?.openapi).toBeUndefined();
    expect(described.files.map((file) => file.path)).toContain("openapi.ts");
    expect(contentOf(described, "index.ts")).toContain(
      'export { productOpenApi } from "./openapi";',
    );
    // What an app needs in order to put this resource in its document.
    expect(described.mount?.openapi).toBe("productOpenApi");
  });

  it("writes the same files for another API framework, and differs in the routes alone", async () => {
    const hono = await generate("product.json", { key: "sku", server: { api: "hono" } });
    const express = await generate("product.json", { key: "sku", server: { api: "express" } });
    const differing = hono.files
      .filter((file) => contentOf(express, file.path) !== file.content)
      .map((file) => file.path);

    expect(express.files.map((file) => file.path)).toEqual(hono.files.map((file) => file.path));
    // What an operation answers is in handlers.ts, which no framework touches.
    expect(differing).toEqual(["routes.ts"]);
    expect(contentOf(express, "routes.ts")).toContain('from "express";');
    // The app mounts either the same way: same module, same factory.
    expect(express.mount?.routes).toBe(hono.mount?.routes);
  });

  it("marks every file as the user's, in that file's own comment syntax", async () => {
    const product = await generate("product.json", { key: "sku" });

    expect(contentOf(product, "routes.ts").startsWith("// Generated by @formationjs/cli.")).toBe(
      true,
    );
    expect(contentOf(product, "table.sql").startsWith("-- Generated by @formationjs/cli.")).toBe(
      true,
    );
  });

  it("re-exports everything a mount point needs from the folder's index", async () => {
    const index = contentOf(await generate("product.json", { key: "sku" }), "index.ts");

    expect(index).toContain('export { productSchema } from "./schema";');
    expect(index).toContain('export { productInputSchema } from "./model";');
    expect(index).toContain('export { createMemoryProductRepository } from "./repository";');
    expect(index).toContain('export { createProductRoutes } from "./routes";');
    expect(index).toContain('export type { Product, ProductInput, ProductKey } from "./model";');
  });
});

describe("a resource in another language", () => {
  const rust: ServerStack = { api: "axum" };

  it("is a Rust module of its own, in a folder Rust can name", async () => {
    const product = await generate("product.json", { server: rust, key: "sku" });

    expect(product.folder).toBe("products");
    expect(product.files.map((file) => file.path)).toEqual([
      "mod.rs",
      "model.rs",
      "repository.rs",
      "handlers.rs",
      "routes.rs",
      "example.rs",
    ]);
    // Nothing of the TypeScript output is written beside it, and there is
    // nothing for a TypeScript app to mount.
    expect(product.mount).toBeUndefined();
    expect(product.files.every((file) => file.content.startsWith("// Generated by"))).toBe(true);
  });

  it("writes the table and a Postgres repository beside it, asked for a database", async () => {
    const product = await generate("product.json", {
      server: { api: "axum", database: "postgres" },
      key: "sku",
    });
    const typescript = await generate("product.json", { server: both, key: "sku" });

    expect(product.files.map((file) => file.path)).toEqual([
      "mod.rs",
      "model.rs",
      "repository.rs",
      "handlers.rs",
      "routes.rs",
      "example.rs",
      "table.sql",
      "postgres.rs",
    ]);
    // One table, whichever language the service is in: it is the same text.
    expect(contentOf(product, "table.sql")).toBe(contentOf(typescript, "table.sql"));
    expect(contentOf(product, "postgres.rs")).toContain(
      "impl ProductRepository for PostgresProductRepository {",
    );
  });

  it("names the module by the plural in snake case, where the URL has a hyphen", async () => {
    const order = await generate("product.json", {
      server: rust,
      key: "sku",
      name: "PurchaseOrder",
    });

    // A folder is a module, and `purchase-orders` is not a name Rust can say.
    expect(order.folder).toBe("purchase_orders");
    expect(contentOf(order, "routes.rs")).toContain(
      'Router::new().nest("/purchase-orders", purchase_order_routes(repository, audit))',
    );
  });

  it("refuses an authored Zod schema, and says what to generate from", async () => {
    const outcome = await request("ticket.ts", { server: rust });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      "emit/capability-unsupported",
    );
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.message).join(" ")).toContain(
      "z.toJSONSchema",
    );
  });

  it("describes the routes when asked, in a module of its own, and not otherwise", async () => {
    const described = await request("product.json", { server: rust, key: "sku", openapi: true });
    const plain = await request("product.json", { server: rust, key: "sku" });

    if (described.kind !== "ok" || plain.kind !== "ok") throw new Error("did not generate");

    const paths = (outcome: typeof described): readonly string[] =>
      outcome.value.files.map((file) => file.path);

    expect(paths(described)).toContain("openapi.rs");
    expect(paths(plain)).not.toContain("openapi.rs");
    expect(described.value.module?.openapi).toBe("product_open_api");
    expect(plain.value.module?.openapi).toBeUndefined();
    // The names a project checks one resource's schemas against another's
    // by: the ones the TypeScript description of the same schema uses.
    expect(described.value.components).toEqual(
      expect.arrayContaining(["Product", "ProductInput", "ProductPatch", "ProductPage"]),
    );
    expect(plain.value.components).toBeUndefined();
  });

  it("says why a route answered 500 on standard error, and as an event only where asked", async () => {
    const plain = await generate("product.json", { server: rust, key: "sku" });
    const events = await generate("product.json", { server: rust, key: "sku", logs: "tracing" });

    expect(contentOf(plain, "routes.rs")).toContain('eprintln!("products: {error}");');
    // Nothing of a resource generated on its own needs a crate it was not
    // already said to need.
    expect(plain.files.some((file) => file.content.includes("tracing"))).toBe(false);
    expect(contentOf(events, "routes.rs")).toContain('tracing::error!("products: {error}");');
    expect(contentOf(events, "routes.rs")).not.toContain("eprintln!");
  });
});

describe("--logs, held against the rest of the command", () => {
  const WHAT =
    "--logs is how a resource's routes say why they answered 500 when they are written in another language (--api axum)";
  const messages = (logs: string | undefined, server: ServerStack | undefined): readonly string[] =>
    checkLogs(logs === undefined ? {} : { logs }, server).map((diagnostic) => diagnostic.message);

  it("is nothing to object to beside Rust routes, either way, or left out anywhere", () => {
    expect(messages("stderr", { api: "axum" })).toEqual([]);
    expect(messages("tracing", { api: "axum", database: "postgres" })).toEqual([]);
    expect(messages(undefined, both)).toEqual([]);
    expect(messages(undefined, { api: "axum" })).toEqual([]);
  });

  it("is refused beside a TypeScript API, and where the run writes no routes", () => {
    expect(messages("tracing", both)).toEqual([
      `${WHAT}. Beside --api hono the routes are TypeScript, and there is nothing for it to choose between: leave --logs out.`,
    ]);
    expect(messages("stderr", { database: "postgres" })).toEqual([
      `${WHAT}, and this run writes no routes: leave --logs out.`,
    ]);
  });

  it("is held to the ways there are, and says what each asks of the crate", () => {
    expect(messages("json", { api: "axum" })).toEqual([
      '--logs is stderr for a line on standard error, which is what leaving it out means, or tracing for an event of the tracing crate, which the crate then has to list and the program has to set up a subscriber for. "json" is not one of them (stderr, tracing).',
    ]);
  });

  it("says nothing where the flags made no stack, which is refused for a reason of its own", () => {
    expect(messages("tracing", undefined)).toEqual([]);
  });

  it("is echoed, so the command printed is the command that ran", () => {
    const echoed = (logs?: string): string =>
      resourceToCommand(
        "schemas/product.json",
        { api: "axum" },
        { out: "src", operations: [], ...(logs === undefined ? {} : { logs }) },
      );

    expect(echoed("tracing")).toBe(
      ["formation resource schemas/product.json", "--api axum", "--logs tracing", "--out src"].join(
        " \\\n  ",
      ),
    );
    expect(echoed()).not.toContain("--logs");
  });

  it("decides what a run writes, and stops one it cannot mean anything to", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-logs-"));
    const options = { key: "sku", operations: [], out: "src", force: false, dryRun: true };
    const routes = (result: Awaited<ReturnType<typeof executeResource>>): string =>
      result.files.find((file) => file.path === "src/products/routes.rs")?.content ?? "";

    try {
      const plain = await executeResource(
        fixture("product.json"),
        { ...options, api: "axum" },
        cwd,
      );
      const events = await executeResource(
        fixture("product.json"),
        { ...options, api: "axum", logs: "tracing" },
        cwd,
      );
      const unknown = await executeResource(
        fixture("product.json"),
        { ...options, api: "axum", logs: "json" },
        cwd,
      );
      const typescript = await executeResource(
        fixture("product.json"),
        { ...options, api: "hono", logs: "tracing" },
        cwd,
      );

      expect(routes(plain)).toContain('eprintln!("products: {error}");');
      expect(routes(events)).toContain('tracing::error!("products: {error}");');
      expect(unknown).toMatchObject({ ok: false, problem: "usage" });
      expect(unknown.diagnostics[0]?.message).toContain('"json" is not one of them');
      expect(typescript).toMatchObject({ ok: false, problem: "usage" });
      expect(typescript.diagnostics[0]?.message).toContain("leave --logs out");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("--audit, held against the rest of the command", () => {
  const WRITES_OR_READS =
    "--audit is writes for an entry on record of every attempt to change a record, which is what leaving it out means, or reads-and-writes for an entry of every request to read one as well, which makes the record much larger.";
  const messages = (
    audit: string | undefined,
    server: ServerStack | undefined,
  ): readonly string[] =>
    checkAudit(audit === undefined ? {} : { audit }, server).map(
      (diagnostic) => diagnostic.message,
    );

  it("is nothing to object to beside routes in either language, either way, or left out anywhere", () => {
    expect(messages("writes", both)).toEqual([]);
    expect(messages("reads-and-writes", both)).toEqual([]);
    expect(messages("reads-and-writes", { api: "axum" })).toEqual([]);
    expect(messages("writes", { api: "axum", database: "postgres" })).toEqual([]);
    expect(messages(undefined, { database: "postgres" })).toEqual([]);
  });

  it("is refused where the run writes no routes", () => {
    expect(messages("reads-and-writes", { database: "postgres" })).toEqual([
      "--audit is what a resource's routes put on record, and this run writes no routes: leave --audit out.",
    ]);
  });

  it("is held to the two there are, and says what each keeps", () => {
    expect(messages("reads", both)).toEqual([
      `${WRITES_OR_READS} "reads" is not one of them (writes, reads-and-writes).`,
    ]);
    // A word for it that is nearly right is still not one of the two.
    expect(messages("Reads-And-Writes", { api: "axum" })).toEqual([
      `${WRITES_OR_READS} "Reads-And-Writes" is not one of them (writes, reads-and-writes).`,
    ]);
  });

  it("says nothing where the flags made no stack, which is refused for a reason of its own", () => {
    expect(messages("reads-and-writes", undefined)).toEqual([]);
  });

  it("is echoed, so the command printed is the command that ran", () => {
    const echoed = (audit?: string): string =>
      resourceToCommand(
        "schemas/product.json",
        { api: "hono" },
        { out: "src", operations: [], ...(audit === undefined ? {} : { audit }) },
      );

    expect(echoed("reads-and-writes")).toBe(
      [
        "formation resource schemas/product.json",
        "--api hono",
        "--audit reads-and-writes",
        "--out src",
      ].join(" \\\n  "),
    );
    expect(echoed()).not.toContain("--audit");
  });

  it("decides what a run writes in either language, and stops one it cannot mean anything to", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-audit-"));
    const options = { key: "sku", operations: [], out: "src", force: false, dryRun: true };
    const ran = (api: string, audit?: string) =>
      executeResource(
        fixture("product.json"),
        { ...options, api, ...(audit === undefined ? {} : { audit }) },
        cwd,
      );
    const contentOfRun = (result: Awaited<ReturnType<typeof executeResource>>, path: string) =>
      result.files.find((file) => file.path === path)?.content ?? "";

    try {
      const typescript = await ran("hono");
      const typescriptReads = await ran("hono", "reads-and-writes");
      const rust = await ran("axum");
      const rustReads = await ran("axum", "reads-and-writes");
      const unknown = await ran("hono", "everything");
      const routeless = await executeResource(
        fixture("product.json"),
        { ...options, db: "postgres", audit: "reads-and-writes" },
        cwd,
      );

      // Left out, the routes it always wrote: a read is on record nowhere.
      expect(contentOfRun(typescript, "src/products/handlers.ts")).not.toContain('recorded("read"');
      expect(contentOfRun(rust, "src/products/routes.rs")).not.toContain("AuditOperation::Read");
      // And spelled out as writes, the same files to the byte.
      expect((await ran("hono", "writes")).files).toEqual(typescript.files);
      expect((await ran("axum", "writes")).files).toEqual(rust.files);
      // Asked for, the same entries by the same path in both languages.
      expect(contentOfRun(typescriptReads, "src/products/handlers.ts")).toContain(
        "handlers.list(url, accept, arrived)",
      );
      expect(contentOfRun(typescriptReads, "src/products/handlers.ts")).toContain(
        "handlers.read(raw, arrived)",
      );
      expect(contentOfRun(rustReads, "src/products/routes.rs")).toContain(
        "handlers::recorded(&audit, AuditOperation::List, None, &arrived, answer).await;",
      );
      expect(contentOfRun(rustReads, "src/products/routes.rs")).toContain(
        "handlers::recorded(&audit, AuditOperation::Read, Some(&key), &arrived, answer).await;",
      );
      expect(unknown).toMatchObject({ ok: false, problem: "usage" });
      expect(unknown.diagnostics[0]?.message).toContain('"everything" is not one of them');
      expect(routeless).toMatchObject({ ok: false, problem: "usage" });
      expect(routeless.diagnostics[0]?.message).toContain("leave --audit out");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("an example the schema itself would refuse", () => {
  // A voucher's code ends in a check digit only code can work out. The
  // pattern is all the IR sees of it, and text written to the pattern is a
  // valid code one time in ten.
  it("is not written: the authored schema is asked about it, and says no", async () => {
    const outcome = await request("voucher.ts", { exportName: "voucherSchema" });

    if (outcome.kind === "failed") throw new Error("the voucher did not generate");

    expect(outcome.value.files.map((file) => file.path)).not.toContain("example.ts");
    expect(contentOf(outcome.value, "index.ts")).not.toContain("voucherExample");
    expect(outcome.value.mount?.example).toBeUndefined();

    const said = outcome.diagnostics.filter((entry) => entry.code === "resource/example-missing");

    expect(said.map((entry) => [entry.severity, entry.path])).toEqual([["warning", ["code"]]]);
    expect(said[0]?.message).toContain('at "code": "The check digit is wrong"');
  });

  it("is written once the schema states examples of its own that it accepts", async () => {
    const voucher = await generate("voucher.ts", {
      exportName: "statedVoucherSchema",
      name: "Voucher",
    });

    expect(contentOf(voucher, "example.ts")).toContain('"code": "SAVE3"');
    expect(contentOf(voucher, "example.ts")).toContain('"code": "GIFT8"');
    expect(voucher.mount?.example).toMatchObject({ bodies: "voucherExample", key: "id" });
  });

  it("is written unasked when the schema only answers asynchronously", async () => {
    const voucher = await generate("voucher.ts", {
      exportName: "lookedUpVoucherSchema",
      name: "Voucher",
    });

    expect(voucher.files.map((file) => file.path)).toContain("example.ts");
  });
});

describe("where the validator comes from", () => {
  it("re-exports an authored Zod schema rather than emitting a copy of it", async () => {
    const ticket = await generate("ticket.ts");

    // Relative to the folder the files land in, so the import resolves there.
    expect(contentOf(ticket, "schema.ts")).toContain(
      'export { ticketSchema } from "../../../schemas/ticket";',
    );
  });

  it("gives an authored schema that is named like its record a name of its own", async () => {
    // The idiom Zod's own documentation uses: a schema and its type under one
    // name. Written for the length of this test into a directory git ignores,
    // inside the golden project because that is where `zod` resolves from.
    const scratch = fileURLToPath(
      new URL(`../../../examples/golden-api/.formation/alias-test-${process.pid}`, import.meta.url),
    );

    await mkdir(scratch, { recursive: true });
    await writeFile(
      join(scratch, "user.ts"),
      [
        'import { z } from "zod";',
        "",
        "export const User = z.object({ id: z.uuid().readonly(), name: z.string().min(1) });",
        "export type User = z.infer<typeof User>;",
        "",
      ].join("\n"),
      "utf8",
    );

    try {
      const outcome = await generateResource({
        schemaPath: join(scratch, "user.ts"),
        schemaLibrary: "zod",
        server: { api: "hono", database: "postgres", client: "fetch" },
        outDir,
        openapi: true,
      });

      if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

      const user = outcome.value;
      const fromSchema = user.files
        .filter((file) => file.path !== "schema.ts")
        .flatMap((file) =>
          file.content
            .split("\n")
            .filter((line) => line.includes('from "./schema"'))
            .map((line) => `${file.path}: ${line}`),
        );

      // The record type is `User` too. Under its own name the schema was
      // imported into the module that declares that type, and exported from
      // the index twice over, and neither compiled.
      expect(user.name).toBe("User");
      expect(contentOf(user, "schema.ts")).toContain(
        `export { User as userSchema } from "../../../.formation/alias-test-${process.pid}/user";`,
      );
      // One name from there on, in every module that reads the schema.
      expect(fromSchema).toEqual([
        'model.ts: import { userSchema } from "./schema";',
        'openapi.ts: import { userSchema } from "./schema";',
        'index.ts: export { userSchema } from "./schema";',
      ]);
      expect(contentOf(user, "index.ts")).toContain(
        'export type { User, UserInput, UserKey } from "./model";',
      );
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it("names a resource by its schema's export, the Form that ends in included", async () => {
    // A form of it would be Consent, whose component is `ConsentForm`.
    const scratch = fileURLToPath(
      new URL(`../../../examples/golden-api/.formation/form-test-${process.pid}`, import.meta.url),
    );

    await mkdir(scratch, { recursive: true });
    await writeFile(
      join(scratch, "consent.ts"),
      [
        'import { z } from "zod";',
        "",
        "export const consentForm = z.object({ name: z.string().min(1) });",
        "",
      ].join("\n"),
      "utf8",
    );

    try {
      const outcome = await generateResource({
        schemaPath: join(scratch, "consent.ts"),
        schemaLibrary: "zod",
        server: { api: "hono", database: "postgres" },
        outDir,
      });

      if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

      expect([outcome.value.name, outcome.value.folder]).toEqual(["ConsentForm", "consent-forms"]);
      expect(contentOf(outcome.value, "model.ts")).toContain("export type ConsentForm = ");
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it("emits a Zod schema for a document, which could describe data but not check it", async () => {
    const book = await generate("library.yaml", { select: "Book" });

    expect(contentOf(book, "schema.ts")).toContain("export const bookSchema = z.object({");
  });

  it("warns that an authored schema's input was derived, and only then", async () => {
    const codes = async (name: string, extra: Partial<ResourceRequest> = {}) =>
      (await request(name, extra)).diagnostics.map((diagnostic) => diagnostic.code);

    expect(await codes("ticket.ts")).toContain("resource/input-derived");
    expect(await codes("product.json", { key: "sku" })).not.toContain("resource/input-derived");
  });
});

describe("what a run refuses", () => {
  it("fails on a key the schema does not have, before emitting anything", async () => {
    const outcome = await request("product.json", { key: "barcode" });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      "resource/key-unusable",
    );
  });

  it("fails on a schema that cannot be read, with the ingest's own diagnostic", async () => {
    const outcome = await request("missing.json");

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics[0]?.code).toBe("schema/unreadable");
  });

  it("fails on a schema with no properties, and says what a resource needs", async () => {
    // It used to succeed, and write a repository and a Postgres repository
    // that did not compile: no record with an `id` is the "object with no
    // property at all" that a validator of no properties returns.
    const outcome = await request("nothing.json");

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "resource/no-fields",
    ]);
    expect(outcome.diagnostics[0]?.message).toContain("at least one property");
  });

  it("generates from a schema whose one property is its key, which that message points to", async () => {
    // That it compiles, on both frameworks and for every subset of the
    // operations, is the golden project's to show (subsets.test.ts).
    const token = await generate("token.json");

    expect(token.name).toBe("Token");
    expect(contentOf(token, "table.sql")).toContain(
      '"id" uuid primary key default gen_random_uuid()',
    );
  });

  it("fails on a plural that names no folder, where it used to write into the one above", async () => {
    // The folder is the plural's words, and "!!!" has none: every file of the
    // resource was written straight into the output directory.
    const outcome = await request("product.json", { key: "sku", plural: "!!!" });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "resource/plural-unusable",
    ]);
  });
});

describe("the command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const run = async (
    options: Partial<Parameters<typeof runResource>[1]>,
  ): Promise<Readonly<{ code: number; errors: string }>> => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runResource(
      "schemas/product.json",
      { operations: [], out: "src/out", force: false, dryRun: true, ...options },
      fileURLToPath(new URL("../../../examples/golden-api/", import.meta.url)),
    );

    const errors = error.mock.calls.map((call) => String(call[0])).join("\n");

    // Taken down before the next run, and not only after the test: to spy on
    // what is already spied on is to be handed the same spy, with every call
    // it has seen, so a test that runs twice would read the first run's
    // complaints as the second's.
    vi.restoreAllMocks();

    return { code, errors };
  };

  it("succeeds on a dry run and writes nothing", async () => {
    expect((await run({ api: "hono", db: "postgres", key: "sku" })).code).toBe(0);
  });

  it("reports every wrong flag in one run", async () => {
    const result = await run({ api: "koa", operations: ["list", "purge"] });

    expect(result.code).toBe(1);
    expect(result.errors).toContain('Unknown API framework "koa"');
    expect(result.errors).toContain('Unknown operation "purge"');
  });

  it("refuses a client with no routes for it to call", async () => {
    const result = await run({ db: "postgres", client: "fetch" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("--client needs --api");
  });

  it("refuses to run with neither an API nor a database", async () => {
    const result = await run({});

    expect(result.code).toBe(1);
    expect(result.errors).toContain("Nothing to generate");
  });

  it("names a planned schema library as planned", async () => {
    const result = await run({ api: "hono", schema: "valibot" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("on the roadmap");
  });
});

describe("two runs in one directory at the same moment", () => {
  it("records both runs' files, so neither is later taken for somebody's edit", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-resource-"));
    const options = { api: "hono", operations: [], out: "src/server", force: false, dryRun: false };

    try {
      // Every run in a directory shares one manifest. Each of two runs read
      // it empty and wrote back its own files alone, and the loser's next
      // regeneration was refused over files nobody had touched.
      const ran = await Promise.all([
        executeResource(fixture("product.json"), { ...options, key: "sku" }, cwd),
        executeResource(fixture("library.yaml"), { ...options, select: "Book" }, cwd),
      ]);
      const manifest = JSON.parse(
        await readFile(join(cwd, ".formation/manifest.json"), "utf8"),
      ) as Readonly<{ files: Readonly<Record<string, string>> }>;

      expect(ran.map((result) => result.ok)).toEqual([true, true]);
      expect(Object.keys(manifest.files).sort()).toEqual(
        [...ran.flatMap((result) => result.files.map((file) => file.path))].sort(),
      );
      expect(await readdir(join(cwd, ".formation"))).toEqual(["manifest.json"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("echoing the command", () => {
  it("spells out the flags that reproduce a run, and only the ones that were given", () => {
    expect(
      resourceToCommand("schemas/product.json", both, {
        out: "./src/server",
        key: "sku",
        operations: ["list", "read"],
      }),
    ).toBe(
      [
        "formation resource schemas/product.json",
        "--api hono",
        "--db postgres",
        "--key sku",
        "--operations list,read",
        "--out ./src/server",
      ].join(" \\\n  "),
    );
  });

  it("repeats a --schema that was passed, without which the echoed command does not run", async () => {
    // A schema file whose extension does not say what it is written in: the
    // run needs --schema, and the command it echoed left the flag out.
    const cwd = await mkdtemp(join(tmpdir(), "formation-reproduce-"));
    const options = { api: "hono", operations: [], out: "out", force: false, dryRun: true };

    try {
      await writeFile(
        join(cwd, "product.schema"),
        await readFile(fixture("product.json"), "utf8"),
        "utf8",
      );

      const told = await executeResource(
        "product.schema",
        { ...options, schema: "json-schema" },
        cwd,
      );
      const untold = await executeResource("product.schema", options, cwd);

      expect(told.ok).toBe(true);
      expect(told.reproduce).toBe(
        [
          "formation resource product.schema",
          "--api hono",
          "--schema json-schema",
          "--out out",
        ].join(" \\\n  "),
      );
      // What the echoed command used to be: this run, which is refused.
      expect(untold).toMatchObject({ ok: false, problem: "usage" });
      expect(untold.diagnostics[0]?.message).toContain("pass --schema");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("does not add a --schema that was inferred, so a saved command stays as it was typed", () => {
    expect(
      resourceToCommand("schemas/product.json", both, { out: "o", operations: [] }),
    ).not.toContain("--schema");
  });
});

describe("a resource's form", () => {
  const formed = { stack: { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 } } as const;
  const served: ServerStack = { api: "hono", client: "fetch" };

  it("is written in a folder of its own, after everything the routes need", async () => {
    const product = await generate("product.json", { key: "sku", server: served, form: formed });

    expect(product.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "model.ts",
      "repository.ts",
      "handlers.ts",
      "example.ts",
      "routes.ts",
      "client.ts",
      "index.ts",
      "ProductForm/schema.ts",
      "ProductForm/store.ts",
      "ProductForm/controls.tsx",
      "ProductForm/ProductForm.tsx",
      "ProductForm/index.ts",
    ]);
    expect(product.form).toEqual({ componentName: "ProductForm", folder: "ProductForm" });
  });

  it("asks the routes' own input validator, and never a copy of it", async () => {
    const product = await generate("product.json", { key: "sku", server: served, form: formed });

    expect(contentOf(product, "ProductForm/schema.ts")).toContain(
      'export { productInputSchema } from "../model";',
    );
    expect(contentOf(product, "ProductForm/store.ts")).toContain(
      'import { productInputSchema } from "./schema";',
    );
  });

  it("draws no control for a field the server owns", async () => {
    // A product's two timestamps are the server's to write (`readOnly`): they
    // are in the record and not in what a client may send.
    const product = await generate("product.json", { key: "sku", server: served, form: formed });
    const form = contentOf(product, "ProductForm/ProductForm.tsx");

    expect(contentOf(product, "schema.ts")).toContain("createdAt");
    expect(form).toContain('path="name"');
    expect(form).not.toContain("createdAt");
    expect(form).not.toContain("updatedAt");
  });

  it("leaves the folder's index to the server side, which a browser must not be sent", async () => {
    const product = await generate("product.json", { key: "sku", server: served, form: formed });

    expect(contentOf(product, "index.ts")).not.toContain("ProductForm");
  });

  it("marks the form's files as the user's, like the rest", async () => {
    const product = await generate("product.json", { key: "sku", server: served, form: formed });
    const header = headerFor("model.ts");
    const store = contentOf(product, "ProductForm/store.ts");

    expect(store.startsWith(header)).toBe(true);
    // Once, not once for each command that had a hand in it.
    expect(store.split(header)).toHaveLength(2);
  });

  it("says which components a copy-in UI kit still has to add", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: { stack: { stateLibrary: "zustand", uiLibrary: "shadcn" } },
    });

    expect(product.form?.copyIn?.components).toContain("button");
  });

  it("is refused without routes, whose validator it is checked by", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: { database: "postgres" },
      form: formed,
    });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toContain(
      "ask for an API framework as well",
    );
  });

  it("is refused beside routes in another language, until the run says where it goes", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: { api: "axum" },
      form: formed,
    });

    // It used to be refused outright ("A form is not generated beside --api
    // axum"). What it is written with is in `resource-web.test.ts`.
    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toContain(
      "pass --web-out to say where it goes",
    );
  });
});

describe("the command, asked for a form", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const run = async (
    options: Partial<Parameters<typeof runResource>[1]>,
  ): Promise<Readonly<{ code: number; errors: string; printed: string }>> => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const code = await runResource(
      "schemas/product.json",
      { operations: [], out: "src/out", force: false, dryRun: true, key: "sku", ...options },
      fileURLToPath(new URL("../../../examples/golden-api/", import.meta.url)),
    );

    const errors = error.mock.calls.map((call) => String(call[0])).join("\n");
    const printed = log.mock.calls.map((call) => String(call[0])).join("\n");

    // Taken down before the next run: see the first `run` in this file.
    vi.restoreAllMocks();

    return { code, errors, printed };
  };

  it("writes it beside the routes, and says so in the stack it names", async () => {
    const result = await run({ api: "hono", client: "fetch", state: "zustand", ui: "mui" });

    expect(result.code).toBe(0);
    expect(result.printed).toContain("Zustand + MUI 9 form");
    expect(result.printed).toContain("ProductForm/ProductForm.tsx");
  });

  it("refuses half a form: one library to hold values and none to draw them", async () => {
    const result = await run({ api: "hono", state: "zustand" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("pass --state and --ui together, or neither");
  });

  it("refuses a form with no routes to post to", async () => {
    const result = await run({ db: "postgres", state: "zustand", ui: "mui" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("pass --api as well");
  });

  it("names a library it does not know, as `generate` does", async () => {
    const result = await run({ api: "hono", state: "redux", ui: "mui" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("redux");
  });

  it("echoes the form's flags, with the UI library's major spelled out", () => {
    expect(
      resourceToCommand(
        "schemas/product.json",
        { api: "hono" },
        { out: "./src/server", operations: [] },
        { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 },
      ),
    ).toBe(
      [
        "formation resource schemas/product.json",
        "--api hono",
        "--state zustand",
        "--ui mui@9",
        "--out ./src/server",
      ].join(" \\\n  "),
    );
  });
});

describe("a resource's table", () => {
  const drawn = { stack: { uiLibrary: "mui", uiMajor: 9 } } as const;
  const formed = { stack: { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 } } as const;
  const served: ServerStack = { api: "hono", client: "fetch" };
  const messages = (outcome: Outcome<GeneratedResource>): string =>
    outcome.diagnostics.map((diagnostic) => diagnostic.message).join("\n");

  it("is one file beside the client, after the index and before the form's folder", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listTable: drawn,
    });

    expect(product.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "model.ts",
      "repository.ts",
      "handlers.ts",
      "example.ts",
      "routes.ts",
      "client.ts",
      "index.ts",
      "ProductListTable.tsx",
      "ProductForm/schema.ts",
      "ProductForm/store.ts",
      "ProductForm/controls.tsx",
      "ProductForm/ProductForm.tsx",
      "ProductForm/index.ts",
    ]);
    expect(product.listTable).toEqual({
      componentName: "ProductListTable",
      file: "ProductListTable.tsx",
    });
  });

  it("needs no form, and no library to hold values", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      listTable: drawn,
    });

    expect(product.files.map((file) => file.path).slice(-2)).toEqual([
      "index.ts",
      "ProductListTable.tsx",
    ]);
    expect(product.form).toBeUndefined();
  });

  it("types a row as the client's record, which is the model's after a trip through JSON", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      listTable: drawn,
    });
    const table = contentOf(product, "ProductListTable.tsx");

    expect(table).toContain('import type { ProductWire } from "./client";');
    expect(table).toContain("rows: readonly ProductWire[];");
    // A timestamp is a `Date` in the model and text in a page.
    expect(table).toContain("Date.parse(row.createdAt)");
  });

  it("shows what the server owns, which the form beside it leaves out", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listTable: drawn,
    });

    expect(contentOf(product, "ProductListTable.tsx")).toContain("row.createdAt");
    expect(contentOf(product, "ProductForm/ProductForm.tsx")).not.toContain("createdAt");
  });

  it("keys a row by the resource's own key", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      listTable: drawn,
    });

    expect(contentOf(product, "ProductListTable.tsx")).toContain("key={row.sku}");
  });

  it("gives a heading that sorts to each column of a field the routes sort a list by", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      listTable: drawn,
    });
    const table = contentOf(product, "ProductListTable.tsx");
    // Every field that holds one value with an order, the server's own
    // timestamps among them. Not the tags, which are a list and have no column.
    const sorted = [
      "sku",
      "name",
      "price",
      "stock",
      "status",
      "releasedOn",
      "createdAt",
      "updatedAt",
    ];

    // The routes' own list of them, which the table is typed by.
    expect(contentOf(product, "repository.ts")).toContain(
      `by: ${sorted.map((name) => JSON.stringify(name)).join(" | ")};`,
    );
    expect(table).toContain('import type { ProductSort } from "./repository";');
    expect(table).toContain("sort?: ProductSort | undefined;");
    expect(table).toContain('onSort?: ((by: ProductSort["by"]) => void) | undefined;');
    expect(sorted.filter((name) => !table.includes(`onSort(${JSON.stringify(name)})`))).toEqual([]);
    // Those and no other: one press for each.
    expect(table.split("onSort(")).toHaveLength(sorted.length + 1);
  });

  it("is the same file whether or not a page was asked for round it", async () => {
    const [alone, paged] = await Promise.all([
      generate("product.json", { key: "sku", server: served, listTable: drawn }),
      generate("product.json", { key: "sku", server: served, listPage: drawn }),
    ]);

    // A table on its own sorts for whoever hands it `onSort`. It is not a
    // lesser table for having no page.
    expect(contentOf(alone, "ProductListTable.tsx")).toBe(contentOf(paged, "ProductListTable.tsx"));
  });

  it("has no heading that sorts, and nothing about an order, where no column is of a field the list is sorted by", async () => {
    const visit = await generateFrom(unsortable, { server: served, listTable: drawn });
    const table = contentOf(visit, "VisitListTable.tsx");

    // The client's list does take an order: by the key, which has no column.
    expect(contentOf(visit, "client.ts")).toContain("sort?: VisitSort");
    expect(contentOf(visit, "repository.ts")).toContain('by: "id";');
    expect(table).toContain("row.patient.name");
    expect(table).not.toMatch(/sort/i);
  });

  it("is marked as the user's, once, and kept out of the folder's index", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      listTable: drawn,
    });
    const header = headerFor("model.ts");

    expect(contentOf(product, "ProductListTable.tsx").split(header)).toHaveLength(2);
    // The index exports the handlers and the repository: not a browser's.
    expect(contentOf(product, "index.ts")).not.toContain("ProductListTable");
  });

  it("says which components a copy-in UI kit still has to add", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      listTable: { stack: { uiLibrary: "shadcn" } },
    });

    expect(product.listTable?.copyIn).toEqual({ components: ["button", "table"] });
  });

  it("is refused for a resource nothing lists", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: served,
      operations: ["read", "create"],
      listTable: drawn,
    });

    expect(outcome.kind).toBe("failed");
    expect(messages(outcome)).toContain("Product has no list operation");
  });

  it("is refused with no client, whose record its rows are typed by", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: { api: "hono" },
      listTable: drawn,
    });

    expect(outcome.kind).toBe("failed");
    expect(messages(outcome)).toContain("ask for a client as well");
  });

  it("is refused beside routes in another language, until the run says where it goes", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: { api: "axum" },
      listTable: drawn,
    });

    expect(outcome.kind).toBe("failed");
    expect(messages(outcome)).toContain("pass --web-out to say where it goes");
  });
});

/**
 * Every name the page's hook holds a control's text under, in the order it
 * lists them, however the list was wrapped.
 */
const narrowedIn = (state: string): readonly string[] =>
  [
    ...(/^const NARROWED = (\[[\s\S]*?\]) as const;$/m.exec(state)?.[1] ?? "").matchAll(
      /"(?:[^"\\]|\\.)*"/g,
    ),
  ].map((match) => JSON.parse(match[0]) as string);

/** Every parameter the routes read a list's query by, in the order they read them. */
const readByRoutes = (handlers: string): readonly string[] =>
  [...handlers.matchAll(/^\s*\[("(?:[^"\\]|\\.)*"), \(raw\) =>/gm)].map(
    (match) => JSON.parse(match[1] ?? '""') as string,
  );

describe("a resource's page", () => {
  const drawn = { stack: { uiLibrary: "mui", uiMajor: 9 } } as const;
  const formed = { stack: { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 } } as const;
  const served: ServerStack = { api: "hono", client: "fetch" };
  const messages = (outcome: Outcome<GeneratedResource>): string =>
    outcome.diagnostics.map((diagnostic) => diagnostic.message).join("\n");
  const warnings = (outcome: Outcome<GeneratedResource>): readonly string[] =>
    outcome.diagnostics
      .filter((diagnostic) => diagnostic.severity === "warning")
      .map((diagnostic) => diagnostic.message);

  it("is its two files and the record it opens, beside the table it draws, which it brings with it", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      // No table asked for: a page is of one, so asking for the page is enough.
      listPage: drawn,
    });

    expect(product.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "model.ts",
      "repository.ts",
      "handlers.ts",
      "example.ts",
      "routes.ts",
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
    expect(product.listPage).toEqual({
      componentName: "ProductListPage",
      files: [
        "ProductListPage.tsx",
        "useProductListPage.ts",
        "ProductDetails.tsx",
        "ProductDetailsPage.tsx",
        "useProductDetailsPage.ts",
      ],
      // What whoever mounts the page has to know of it: what to call it, the
      // buttons it can draw, and how to make the client it takes.
      title: "Products",
      can: { create: true, edit: true, remove: true, export: true, import: true },
      client: { module: "client", factory: "createProductClient", record: "ProductWire" },
      // And, for whatever routes an app, the page for one record and the
      // property an address for one is made from.
      record: { componentName: "ProductDetailsPage", key: "sku", related: [] },
      // Nothing it points at: a resource generated alone points at nothing.
      related: [],
    });
    expect(product.listTable).toEqual({
      componentName: "ProductListTable",
      file: "ProductListTable.tsx",
    });
  });

  it("is written against the names the client and the form were written with", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const state = contentOf(product, "useProductListPage.ts");

    expect(state).toContain('import type { ProductClient, ProductWire } from "./client";');
    expect(state).toContain(
      'import { type ProductData, productValuesFrom, useProductForm } from "./ProductForm";',
    );
    // By the resource's own key, which is not always `id`.
    // And with the version the record's own answer gave, which is asked for
    // by the same key.
    expect(state).toContain("client.update(record.sku, data, version)");
    expect(state).toContain("void client.read(opened.sku).then((reply) => {");
    expect(state).toContain("client.remove(record.sku)");
  });

  it("has a sentence for every reply this resource's client can give, and for no other", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const state = contentOf(product, "useProductListPage.ts");

    // A key the client sends can already be taken, so a create can conflict.
    expect(state).toContain("That product is already there: another one has its key.");
    // Nothing here asks who is calling, so nothing here can refuse them.
    expect(state).not.toContain("signed in");
    expect(state).not.toContain("permitted");
  });

  it("gains the two refusals where the routes ask who is calling", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
      guard: { rules: { read: "signed-in", write: ["maintainer"] }, challenge: "Bearer" },
    });
    const state = contentOf(product, "useProductListPage.ts");

    expect(state).toContain("You are not signed in, or your sign-in has run out.");
    expect(state).toContain("You are not permitted to do that.");
  });

  it("is written with no form, as a page that lists and removes, and says what it left out", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: served,
      listPage: drawn,
    });
    const state =
      outcome.kind === "failed" ? "" : contentOf(outcome.value, "useProductListPage.ts");

    expect(outcome.kind).toBe("ok");
    expect(warnings(outcome)).toEqual([
      "ProductListPage was written with no New or Edit button: those open the resource's form, and none was asked for. Pass --state as well to have them.",
    ]);
    expect(state).not.toContain("ProductForm");
    expect(state).toContain("client.remove(record.sku)");
  });

  it("says nothing was left out where the resource has nothing a form would do", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: served,
      operations: ["list", "read", "delete"],
      listPage: drawn,
    });

    expect(outcome.kind).toBe("ok");
    expect(warnings(outcome)).toEqual([]);
  });

  it("is marked as the user's, both files, and kept out of the folder's index", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const header = headerFor("model.ts");

    expect(contentOf(product, "ProductListPage.tsx").split(header)).toHaveLength(2);
    expect(contentOf(product, "useProductListPage.ts").split(header)).toHaveLength(2);
    // The index exports the handlers and the repository: not a browser's.
    expect(contentOf(product, "index.ts")).not.toContain("ListPage");
  });

  it("says which components a copy-in UI kit still has to add, the dialog among them", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: { stack: { stateLibrary: "zustand", uiLibrary: "shadcn" } },
      listPage: { stack: { uiLibrary: "shadcn" } },
    });

    // The controls over the list are fields too: a label, an input, a select.
    expect(product.listPage?.copyIn).toEqual({
      components: ["alert", "button", "dialog", "field", "input", "select"],
    });
  });

  it("has a control for each field its routes narrow by that someone would type or pick", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const state = contentOf(product, "useProductListPage.ts");
    const page = contentOf(product, "ProductListPage.tsx");

    // What the routes narrow by, in the schema's order: the key the client
    // mints, text, a whole number and a choice. Not the price (a fraction),
    // the tags (a list) or the dates: what is asked of those is a range, and
    // the two ends of each come after the fields.
    expect(narrowedIn(state).filter((name) => !/\.(from|to)$/.test(name))).toEqual([
      "sku",
      "name",
      "stock",
      "status",
    ]);
    // In one statement with the type of what the list is sorted by, which
    // the routes declare in the same module.
    expect(state).toContain('import type { ProductFilter, ProductSort } from "./repository";');
    expect(state).toContain("stock: (held) => ({ stock: Number(held) }),");
    // In the routes' own words, so that the page and the routes say one thing.
    expect(state).toContain(JSON.stringify(FILTER_MESSAGES.integer));
    expect(page).toContain('label="SKU"');
    expect(page).toContain('<MenuItem value="retired">Retired</MenuItem>');
    expect(page).toContain("onSubmit={page.narrow}");
  });

  it("has two controls for each field its routes narrow to a range of, the server's own stamps among them", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const state = contentOf(product, "useProductListPage.ts");
    const page = contentOf(product, "ProductListPage.tsx");
    const ends = [
      "price.from",
      "price.to",
      "stock.from",
      "stock.to",
      "releasedOn.from",
      "releasedOn.to",
      "createdAt.from",
      "createdAt.to",
      "updatedAt.from",
      "updatedAt.to",
    ];

    // After the fields, in the schema's order, the least before the most. The
    // stamps the server sets are among them, which no field's control is of.
    expect(narrowedIn(state)).toEqual(["sku", "name", "stock", "status", ...ends]);
    // Every one of them a parameter the routes read, by the routes' own name
    // for it, and every range the routes read has its two. And what each box
    // of text asks for: the records whose text contains what was typed.
    expect(readByRoutes(contentOf(product, "handlers.ts"))).toEqual([
      ...narrowedIn(state),
      "sku.contains",
      "name.contains",
    ]);
    expect(state).toContain('sku: (held) => ({ "sku.contains": held }),');
    expect(state).toContain('name: (held) => ({ "name.contains": held }),');
    // Typed by the client's filter, whose members those names are.
    expect(state).toContain('"price.from": (held) => ({ "price.from": Number(held) }),');
    expect(state).toContain(
      '"releasedOn.to": (held) => (isDay(held) ? { "releasedOn.to": held } : {}),',
    );
    // A point in time from the day picked, or nothing for what is no day.
    expect(state.replace(/\s+/g, " ")).toContain(
      '"createdAt.from": (held) => { const at = instantOf(held, "from"); return at === undefined ? {} : { "createdAt.from": at }; },',
    );
    expect(page).toContain('role="group" aria-label="Price"');
    expect(page).toContain('label="Price from"');
    expect(page).toContain('label="Stock to"');
    expect(page).toContain('label="Released On from" type="date"');
    expect(page).toContain('label="Updated At to" type="date"');
    // Five ranges, and the group they are folded away into: with four
    // fields before them they are more than a row holds.
    expect(page.split('role="group"')).toHaveLength(1 + 5 + 1);
    expect(page).toContain('role="group" aria-label="More filters"');
  });

  it("holds what is typed to the patterns the handlers are written with, and refuses it in the sentences they answer in", async () => {
    // What is checked here is that the page and the routes were written from
    // the same exports: each pattern and each sentence is in both files, as
    // the one place that states it has it. That the page's emitter has no
    // copy of its own to write instead is pinned with the emitter, which is
    // handed other patterns and other words there and writes those.
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const state = contentOf(product, "useProductListPage.ts");
    const handlers = contentOf(product, "handlers.ts");

    // The patterns the handlers match a whole number and a number against,
    // and the one a record's own days are validated by: each in both files,
    // from where it is stated.
    expect([state, handlers].map((text) => text.includes(`/${WHOLE_PATTERN}/`))).toEqual([
      true,
      true,
    ]);
    expect([state, handlers].map((text) => text.includes(`/${DECIMAL_PATTERN}/`))).toEqual([
      true,
      true,
    ]);
    expect([state, handlers].map((text) => text.includes(`/${ZOD_DATE}/`))).toEqual([true, true]);
    expect(
      [FILTER_MESSAGES.integer, FILTER_MESSAGES.number, FILTER_MESSAGES.day].map((said) => [
        state.includes(`says: ${JSON.stringify(said)},`),
        handlers.includes(JSON.stringify(said)),
      ]),
    ).toEqual([
      [true, true],
      [true, true],
      [true, true],
    ]);
    // A point in time is picked as a day, so the page never says what the
    // routes say of one that is not ISO text in UTC.
    expect(handlers).toContain(JSON.stringify(FILTER_MESSAGES.instant));
    expect(state).not.toContain(FILTER_MESSAGES.instant);
  });

  it("holds a number to the same pattern and the same sentence on a page with no range", async () => {
    // The other way a page is written to check a number: one list of the
    // controls that take one, where no control is an end of a range. A key
    // that is a whole number and nothing else to have a range of.
    const slot = await generateFrom(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "Slot",
        type: "object",
        required: ["number", "title"],
        properties: {
          number: { type: "integer", minimum: 1 },
          title: { type: "string", maxLength: 80 },
        },
      },
      { key: "number", server: served, form: formed, listPage: drawn },
    );
    const state = contentOf(slot, "useSlotListPage.ts");
    const handlers = contentOf(slot, "handlers.ts");

    expect(narrowedIn(state)).toEqual(["number", "title"]);
    expect(state).toContain('const NUMBERS: readonly Narrowed[] = ["number"];');
    expect(state).not.toContain("RULES");
    expect([state, handlers].map((text) => text.includes(`/${WHOLE_PATTERN}/`))).toEqual([
      true,
      true,
    ]);
    expect(state).toContain(`: ${JSON.stringify(FILTER_MESSAGES.integer)};`);
    expect(handlers).toContain(JSON.stringify(FILTER_MESSAGES.integer));
  });

  it("has no control for a uuid its routes narrow by: a key is nothing a person types", async () => {
    const message = await generateFrom(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "Message",
        type: "object",
        required: ["threadId", "body"],
        properties: {
          threadId: { type: "string", format: "uuid" },
          body: { type: "string", maxLength: 80 },
        },
      },
      { server: served, form: formed, listPage: drawn },
    );
    const state = contentOf(message, "useMessageListPage.ts");
    const handlers = contentOf(message, "handlers.ts");

    // The routes narrow by it (and not by the key, which is a uuid too: a
    // record's address, and no filter), and say what is no uuid.
    expect(readByRoutes(handlers)).toEqual(["threadId", "body", "body.contains"]);
    expect(handlers).toContain(JSON.stringify(FILTER_MESSAGES.uuid));
    // The page does not: the one control it has for it is a box, and half a
    // uuid typed into one was a list that could not be read.
    expect(narrowedIn(state)).toEqual(["body"]);
    expect(state).not.toContain("threadId: (held)");
    expect(state).toContain('body: (held) => ({ "body.contains": held }),');
    expect(state).not.toContain(JSON.stringify(FILTER_MESSAGES.uuid));
  });

  it("has a box for a long text, which asks for the records whose text contains what was typed", async () => {
    const note = await generateFrom(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "Note",
        type: "object",
        required: ["body"],
        properties: {
          body: { type: "string", maxLength: 4000 },
          passphrase: { type: "string", format: "password" },
        },
      },
      { server: served, form: formed, listPage: drawn },
    );
    const state = contentOf(note, "useNoteListPage.ts");
    const markup = contentOf(note, "NoteListPage.tsx");

    // Nobody types a paragraph to the letter, and the page never asks for that:
    // the one question its box has for a long text is what the text contains.
    expect(narrowedIn(state)).toEqual(["body"]);
    expect(state).toContain('body: (held) => ({ "body.contains": held }),');
    expect(markup).toContain('label="Body"');
    expect(markup).toContain("page.narrowing.body.setValue(event.target.value)");
    // A secret is looked up by nothing, long or short.
    expect(markup).not.toContain("page.narrowing.passphrase");
  });

  it("has no control for a range of the key, which the routes do read", async () => {
    const ticket = await generateFrom(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "Ticket",
        type: "object",
        required: ["number", "seats"],
        properties: {
          number: { type: "integer", minimum: 1 },
          seats: { type: "integer", minimum: 1 },
        },
      },
      { key: "number", server: served, form: formed, listPage: drawn },
    );
    const state = contentOf(ticket, "useTicketListPage.ts");

    // The routes narrow a list to a range of a key that is a number, and a
    // client can ask for one. The page does not: a record is found by its key.
    expect(readByRoutes(contentOf(ticket, "handlers.ts"))).toEqual([
      "number",
      "seats",
      "number.from",
      "number.to",
      "seats.from",
      "seats.to",
    ]);
    expect(narrowedIn(state)).toEqual(["number", "seats", "seats.from", "seats.to"]);
    expect(contentOf(ticket, "TicketListPage.tsx")).not.toContain("Number from");
  });

  it("takes the names of the two ends from the routes, for a field whose name is not a name", async () => {
    const reading = await generateFrom(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "Reading",
        type: "object",
        required: ["taken-on"],
        properties: {
          "taken-on": { type: "string", format: "date" },
          "unit price": { type: "number" },
        },
      },
      { server: served, form: formed, listPage: drawn },
    );
    const state = contentOf(reading, "useReadingListPage.ts");
    const page = contentOf(reading, "ReadingListPage.tsx");

    expect(narrowedIn(state)).toEqual(readByRoutes(contentOf(reading, "handlers.ts")));
    expect(narrowedIn(state)).toEqual([
      "taken-on.from",
      "taken-on.to",
      "unit price.from",
      "unit price.to",
    ]);
    expect(page).toContain('page.narrowing["unit price.from"].value');
    expect(page).toContain('page.narrowing["taken-on.to"].setValue(event.target.value)');
  });

  it("is the page it was for a resource with no field a list is narrowed to a range of", async () => {
    const note = await generateFrom(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "Note",
        type: "object",
        required: ["title"],
        properties: { title: { type: "string", maxLength: 80 }, pinned: { type: "boolean" } },
      },
      { server: served, form: formed, listPage: drawn },
    );
    const state = contentOf(note, "useNoteListPage.ts");
    const page = contentOf(note, "NoteListPage.tsx");

    expect(narrowedIn(state)).toEqual(["title", "pinned"]);
    expect(state).toContain(
      "/** The fields this list can be narrowed by, in the order their controls are drawn. */",
    );
    // Nothing held and nothing declared for a range, in either file.
    expect(state).not.toMatch(
      /RULES|Rule\b|ISO_DAY|isDay|instantOf|INSTANT|DECIMAL|WHOLE|\.from|\.to\b/,
    );
    expect(page).not.toMatch(/role="group"|type="date"|\.from|\.to\b/);
  });

  it("puts its list in order from the table's headings, by what the client's list takes for an order", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const state = contentOf(product, "useProductListPage.ts");
    const page = contentOf(product, "ProductListPage.tsx");

    // Typed by the routes' own sort, from where the filter's type is.
    expect(state).toContain('import type { ProductFilter, ProductSort } from "./repository";');
    expect(state).toContain("sorted: ProductSort | undefined");
    expect(state).toContain('const sortBy = (by: ProductSort["by"]): void =>');
    expect(state).toContain("...(asked.sorted === undefined ? {} : { sort: asked.sorted })");
    // The table is handed what the state holds, and decides nothing itself.
    expect(page).toContain("sort={page.sort}");
    expect(page).toContain("onSort={page.sortBy}");
    expect(contentOf(product, "ProductListTable.tsx")).toContain('onSort("releasedOn")');
  });

  it("holds no order where no heading of its table sorts, though the client's list would take one", async () => {
    const visit = await generateFrom(unsortable, {
      server: served,
      form: formed,
      listPage: drawn,
    });
    const written = ["VisitListTable.tsx", "VisitListPage.tsx", "useVisitListPage.ts"].map((path) =>
      contentOf(visit, path),
    );

    expect(contentOf(visit, "client.ts")).toContain("sort?: VisitSort");
    // All three were written, and none of them says a word about an order: a
    // page that held one would have nothing that could ever change it.
    expect(written.map((content) => content.length > 0)).toEqual([true, true, true]);
    expect(written.map((content) => /sort/i.test(content))).toEqual([false, false, false]);
  });

  it("has a form that points at another record ask it as somebody types, where its label can be asked about", async () => {
    const pointing = {
      title: "Visit",
      type: "object",
      required: ["patientId", "wardId"],
      properties: {
        patientId: { type: "string", format: "uuid", "x-formation-references": "Patient" },
        wardId: { type: "string", format: "uuid", "x-formation-references": "Ward" },
      },
    };
    const target = (name: string, label: FieldShape) =>
      targetFromForm(
        {
          name,
          fields: [
            { path: ["label"], label: "Label", optional: false, nullable: false, shape: label },
          ],
          diagnostics: [],
        } satisfies FormIR,
        { label: "label" },
      );
    const visit = await generateFrom(pointing, {
      server: served,
      form: formed,
      listPage: drawn,
      project: true,
      others: [
        // A patient is known by text, which its list can be asked about.
        ...target("Patient", { kind: "string" }),
        // A ward by a number, which it cannot: its key past a page is typed.
        ...target("Ward", { kind: "number", integer: true }),
      ],
    });
    const state = contentOf(visit, "useVisitListPage.ts");

    expect(state).toContain('(typed) => ({ "label.contains": typed }),');
    expect(state.match(/\.contains/g)?.length).toBe(2);
    expect(state).toContain(
      'patientId?: Related<string, Readonly<{ id: string; label?: string | number | null | undefined }>, Readonly<{ "label.contains"?: string }>, "label"> | undefined;',
    );
    // Both are asked for in the order of what they are called: a number has
    // an order though nobody searches it, and its filter is said to be none.
    expect(state).toContain('(typed) => ({ "label.contains": typed }),\n      "label",');
    expect(state).toContain('      undefined,\n      "label",');
    expect(state).toContain(
      'wardId?: Related<string, Readonly<{ id: string; label?: string | number | null | undefined }>, never, "label"> | undefined;',
    );
  });

  it("asks another resource nothing about a field that points at its record and is a secret", async () => {
    // Text that is a secret is in no table and no record that is read, and a
    // form does not pick it: it is typed behind dots. So nothing declares the
    // `related` or the `choices` a page would hand them for it. The page
    // handed them all the same (four TS2322), and its hook would have asked
    // for the record under each secret in view, by name, in an address.
    const patients = targetFromForm(
      {
        name: "Patient",
        fields: ["code", "name"].map((name) => ({
          path: [name],
          label: name,
          optional: false,
          nullable: false,
          shape: { kind: "string" },
        })),
        diagnostics: [],
      } as FormIR,
      { key: "code" },
    );
    const secret = { type: "string", format: "password", "x-formation-references": "Patient" };
    const plain = { type: "string", "x-formation-references": "Patient" };
    const visit = (properties: Readonly<Record<string, unknown>>) =>
      generateFrom(
        { title: "Visit", type: "object", required: Object.keys(properties), properties },
        { server: served, form: formed, listPage: drawn, project: true, others: patients },
      );
    const alone = await visit({ note: { type: "string" }, badge: secret });
    const written = [
      "useVisitListPage.ts",
      "VisitListPage.tsx",
      "VisitListTable.tsx",
      "VisitDetails.tsx",
      "useVisitDetailsPage.ts",
      "VisitDetailsPage.tsx",
      "VisitForm/VisitForm.tsx",
    ].map((path) => contentOf(alone, path));

    // Every one of them was written, and none says a word of another resource.
    expect(written.map((content) => content.length > 0)).toEqual(written.map(() => true));
    expect(written.map((content) => /\b(related|choices)\b/i.test(content))).toEqual(
      written.map(() => false),
    );
    // Nor is the app that draws the page told to hand it one.
    expect(alone.listPage?.related).toEqual([]);

    // Beside a field that points and is no secret, only that one is asked about.
    const beside = await visit({ badge: secret, patientCode: plain });
    const state = contentOf(beside, "useVisitListPage.ts");

    expect(state).toContain("patientCode?: Related<string, ");
    expect(state).not.toContain("badge?: Related<");
    expect(contentOf(beside, "useVisitDetailsPage.ts")).not.toContain("badge?: Related<");
    expect(contentOf(beside, "VisitListTable.tsx")).not.toContain("badge?: ((key: string)");
    expect(beside.listPage?.related).toEqual([{ field: "patientCode", to: "Patient" }]);
  });

  it("opens a row in a component that draws the whole record, the list a table has no column for among it", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const details = contentOf(product, "ProductDetails.tsx");
    const page = contentOf(product, "ProductListPage.tsx");

    expect(details).toContain("export const ProductDetails = ({ record }: ProductDetailsProps)");
    expect(details).toContain('import type { ProductWire } from "./client";');
    expect(details).toContain("record.tags.map((item, index) =>");
    expect(page).toContain('import { ProductDetails } from "./ProductDetails";');
    expect(page).toContain("<ProductDetails record={page.viewing.record} />");
    // Somebody else's to answer where they asked to, and the page's own otherwise.
    expect(page).toContain("onView={onView ?? page.view}");
    expect(page).toContain("onView?: ((record: ProductWire) => void) | undefined;");
  });

  it("has a page for one record, which asks for it by key and draws it in the same component", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      form: formed,
      listPage: drawn,
    });
    const page = contentOf(product, "ProductDetailsPage.tsx");
    const hook = contentOf(product, "useProductDetailsPage.ts");

    expect(page).toContain(
      "export const ProductDetailsPage = ({ client, id, back }: ProductDetailsPageProps)",
    );
    expect(page).toContain("const page = useProductDetailsPage({ client, id });");
    expect(page).toContain("<ProductDetails record={page.record} />");
    // A link back to the list where it was handed one, and none otherwise.
    expect(page).toContain("{back !== undefined ? (");
    expect(page).toContain("href={back.href}");
    expect(page).toContain("onClick={back.onClick}");
    // No router and no list: the page is the same wherever it is drawn.
    expect(page).not.toContain("ProductListPage");
    expect(page).not.toMatch(/from "(?!@mui\/material|react|\.\/)/);
    expect(hook).toContain("export const useProductDetailsPage = (");
    expect(hook).toContain('import type { ProductClient, ProductWire } from "./client";');
  });

  it("has no page for one record where the resource cannot be read one at a time", async () => {
    const product = await generate("product.json", {
      key: "sku",
      server: served,
      operations: ["list", "create", "update", "delete"],
      form: formed,
      listPage: drawn,
    });

    expect(product.files.map((file) => file.path)).not.toContain("ProductDetailsPage.tsx");
    expect(product.files.map((file) => file.path)).not.toContain("useProductDetailsPage.ts");
    expect(product.listPage?.record).toBeUndefined();
    // The list's page still opens a row over itself.
    expect(product.files.map((file) => file.path)).toContain("ProductDetails.tsx");
  });

  it("is refused for a resource nothing lists, once", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: served,
      operations: ["read", "create"],
      listPage: drawn,
    });

    expect(outcome.kind).toBe("failed");
    expect(messages(outcome).split("Product has no list operation")).toHaveLength(2);
  });

  it("is refused beside routes in another language, until the run says where it goes", async () => {
    const outcome = await request("product.json", {
      key: "sku",
      server: { api: "axum" },
      listPage: drawn,
    });

    expect(outcome.kind).toBe("failed");
    expect(messages(outcome)).toContain("pass --web-out to say where it goes");
  });
});

describe("the command, asked for a table", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const run = async (
    options: Partial<Parameters<typeof runResource>[1]>,
  ): Promise<Readonly<{ code: number; errors: string; printed: string }>> => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const code = await runResource(
      "schemas/product.json",
      { operations: [], out: "src/out", force: false, dryRun: true, key: "sku", ...options },
      fileURLToPath(new URL("../../../examples/golden-api/", import.meta.url)),
    );

    const errors = error.mock.calls.map((call) => String(call[0])).join("\n");
    const printed = log.mock.calls.map((call) => String(call[0])).join("\n");

    // Taken down before the next run: see the first `run` in this file.
    vi.restoreAllMocks();

    return { code, errors, printed };
  };

  it("writes it with a UI library alone, and says so in the stack it names", async () => {
    const result = await run({ api: "hono", client: "fetch", ui: "mui", list: "table" });

    expect(result.code).toBe(0);
    expect(result.printed).toContain("MUI 9 table");
    expect(result.printed).toContain("ProductListTable.tsx");
    expect(result.printed).not.toContain("ProductForm");
  });

  it("writes it beside a form, both drawn by the one --ui", async () => {
    const result = await run({
      api: "hono",
      client: "fetch",
      state: "zustand",
      ui: "mui@7",
      list: "table",
    });

    expect(result.code).toBe(0);
    expect(result.printed).toContain("Zustand + MUI 7 form");
    expect(result.printed).toContain("MUI 7 table");
    expect(result.printed).toContain("ProductForm/ProductForm.tsx");
    expect(result.printed).toContain("ProductListTable.tsx");
  });

  it("still refuses --ui on its own, which is half a form and no table", async () => {
    const result = await run({ api: "hono", ui: "mui" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("pass --state and --ui together, or neither");
  });

  it("refuses a table with nothing to draw it", async () => {
    const result = await run({ api: "hono", client: "fetch", list: "table" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("--list table is drawn by a UI library: pass --ui as well.");
  });

  it("refuses a table with no client to type its rows", async () => {
    const result = await run({ api: "hono", ui: "mui", list: "table" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("pass --client as well");
  });

  it("names the kinds of list it knows when asked for one it does not", async () => {
    const result = await run({ api: "hono", client: "fetch", ui: "mui", list: "cards" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain('Unknown --list "cards". Known: table, page.');
  });

  it("writes the page, the table it draws and the form it opens in one run", async () => {
    const result = await run({
      api: "hono",
      client: "fetch",
      state: "zustand",
      ui: "mui",
      list: "page",
    });

    expect(result.code).toBe(0);
    expect(result.printed).toContain("Zustand + MUI 9 form");
    expect(result.printed).toContain("MUI 9 page");
    expect(result.printed).toContain("ProductListPage.tsx");
    expect(result.printed).toContain("useProductListPage.ts");
    expect(result.printed).toContain("ProductListTable.tsx");
    expect(result.printed).toContain("--list page");
  });

  it("writes a page with no form when no --state is given, and says what that leaves out", async () => {
    const result = await run({ api: "hono", client: "fetch", ui: "mui", list: "page" });

    expect(result.code).toBe(0);
    expect(result.printed).toContain("ProductListPage.tsx");
    expect(result.printed).not.toContain("ProductForm");
    expect(`${result.printed}\n${result.errors}`).toContain("no New or Edit button");
  });

  it("refuses a page with nothing to draw it, in the page's own name", async () => {
    const result = await run({ api: "hono", client: "fetch", list: "page" });

    expect(result.code).toBe(1);
    expect(result.errors).toContain("--list page is drawn by a UI library: pass --ui as well.");
  });

  it("reports a UI library it does not know once, form or no form", async () => {
    const alone = await run({ api: "hono", client: "fetch", ui: "bootstrap", list: "table" });
    const beside = await run({
      api: "hono",
      client: "fetch",
      state: "zustand",
      ui: "bootstrap",
      list: "table",
    });

    expect(alone.code).toBe(1);
    expect(alone.errors.split("bootstrap")).toHaveLength(2);
    expect(beside.code).toBe(1);
    expect(beside.errors.split("bootstrap")).toHaveLength(2);
  });

  it("echoes the table's flags, with and without a form", () => {
    const options = { out: "./src/server", operations: [] } as const;
    const server: ServerStack = { api: "hono", client: "fetch" };

    expect(
      resourceToCommand("schemas/product.json", server, options, undefined, {
        uiLibrary: "shadcn",
      }),
    ).toBe(
      [
        "formation resource schemas/product.json",
        "--api hono",
        "--client fetch",
        "--ui shadcn",
        "--list table",
        "--out ./src/server",
      ].join(" \\\n  "),
    );
    expect(
      resourceToCommand(
        "schemas/product.json",
        server,
        options,
        { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 },
        { uiLibrary: "mui", uiMajor: 9 },
      ),
    ).toBe(
      [
        "formation resource schemas/product.json",
        "--api hono",
        "--client fetch",
        "--state zustand",
        "--ui mui@9",
        "--list table",
        "--out ./src/server",
      ].join(" \\\n  "),
    );
    expect(
      resourceToCommand(
        "schemas/product.json",
        server,
        options,
        { stateLibrary: "zustand", uiLibrary: "mui", uiMajor: 9 },
        { uiLibrary: "mui", uiMajor: 9 },
        "page",
      ),
    ).toBe(
      [
        "formation resource schemas/product.json",
        "--api hono",
        "--client fetch",
        "--state zustand",
        "--ui mui@9",
        "--list page",
        "--out ./src/server",
      ].join(" \\\n  "),
    );
  });
});
