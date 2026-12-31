import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { DescribedPart } from "./emit-openapi.js";
import { describeResource, pathItems } from "./emit-openapi.js";
import { serverNames } from "./names.js";

// A resource's description as data, for a target with no validators to ask.
// That it is the description a TypeScript resource gives of the same schema
// is asserted where both are running: `examples/golden-rust` compares a Rust
// service's with the TypeScript modules', part for part. Here are the turns
// it takes that those resources do not all reach.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "readOnly" | "defaultValue">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };

const resourceOf = (fields: readonly FieldNode[], options: ResourceOptions = {}): Resource => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const AS_RUST = { reviseConflicts: false, files: true };
const AS_TYPESCRIPT = { reviseConflicts: true, files: true };

const described = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  servers = AS_RUST,
): DescribedPart => {
  const resource = resourceOf(fields, options);

  return describeResource(resource, serverNames(resource), undefined, servers);
};

type Schema = Readonly<{
  type?: unknown;
  properties?: Readonly<Record<string, unknown>>;
  required?: readonly string[];
  additionalProperties?: unknown;
}>;

const schemaOf = (part: DescribedPart, name: string): Schema => part.schemas[name] as Schema;

const statuses = (item: unknown, method: string): readonly string[] =>
  Object.keys(
    (item as Readonly<Record<string, Readonly<{ responses: Readonly<Record<string, unknown>> }>>>)[
      method
    ]?.responses ?? {},
  );

describe("the paths", () => {
  it("are the ones the emitted description has, for the same resource", () => {
    const resource = resourceOf([field("total", whole)]);
    const names = serverNames(resource);
    const part = describeResource(resource, names, undefined, AS_TYPESCRIPT);
    const items = pathItems(resource, names);

    expect(part.collection).toEqual(items.collection);
    expect(part.one).toEqual(items.one);
    expect(part.keyParameter).toBe("orderKey");
    expect(part.tag).toEqual({ name: "orders" });
  });

  it("say nothing of files of records, for a server that neither gives nor takes them", () => {
    const fields = [field("total", whole)];
    const without = described(fields, {}, { reviseConflicts: false, files: false });

    expect(JSON.stringify(described(fields))).toMatch(/text\/csv/);
    expect(JSON.stringify(without)).not.toMatch(/csv|a file|RowIssue/i);
    // The same statuses, each about one record.
    expect(statuses(without.collection, "post")).toEqual(
      statuses(described(fields).collection, "post"),
    );
    expect(Object.keys(without.schemas)).not.toContain("OrderRowIssue");
    expect(Object.keys(described(fields).schemas)).toContain("OrderRowIssue");
  });

  it("leave out the answer of a revise that lost a race, for a server whose revises wait", () => {
    const fields = [field("total", whole)];

    expect(statuses(described(fields, {}, AS_TYPESCRIPT).one, "patch")).toContain("409");
    expect(statuses(described(fields).one, "patch")).not.toContain("409");
    // A replace and a delete that are held to a version are the same race,
    // and lose it or wait as a revise does. Nothing else goes with it: what
    // the version did not match (412) is answered by either server.
    expect(
      (["patch", "put", "delete"] as const).map((method) => [
        statuses(described(fields).one, method),
        statuses(described(fields).one, method).includes("412"),
      ]),
    ).toEqual(
      (["patch", "put", "delete"] as const).map((method) => [
        statuses(described(fields, {}, AS_TYPESCRIPT).one, method).filter(
          (status) => status !== "409",
        ),
        true,
      ]),
    );
  });

  it("still say a create can conflict where the client chooses the key", () => {
    const part = described([field("sku", text), field("name", text)], { key: "sku" });

    expect(statuses(part.collection, "post")).toContain("409");
  });

  it("leave out a path none of the operations uses", () => {
    expect(described([field("total", whole)], { operations: ["read"] }).collection).toBeUndefined();
    expect(described([field("total", whole)], { operations: ["list"] }).one).toBeUndefined();
  });

  it("say which operations ask who is calling, when there are rules", () => {
    const resource = resourceOf([field("total", whole)]);
    const part = describeResource(
      resource,
      serverNames(resource),
      {
        challenge: "Bearer",
        access: {
          list: { kind: "anyone" },
          read: { kind: "anyone" },
          create: { kind: "signed-in" },
          update: { kind: "signed-in" },
          delete: { kind: "roles", roles: ["maintainer"] },
        },
      },
      AS_RUST,
    );

    expect(statuses(part.collection, "get")).not.toContain("401");
    expect(statuses(part.collection, "post")).toContain("401");
    expect(statuses(part.one, "delete")).toEqual(expect.arrayContaining(["401", "403"]));
  });
});

describe("the schemas", () => {
  it("are what Zod says of the validator a TypeScript resource would have had", () => {
    const part = described([
      field("id", { kind: "string", format: "uuid" }),
      field("email", { kind: "string", format: "email" }),
      field("count", whole),
    ]);
    const record = schemaOf(part, "Order");

    // A whole number comes with the bounds of a safe integer, and a format
    // with Zod's own pattern for it: none of it written here.
    expect(record.properties?.["count"]).toEqual({
      type: "integer",
      minimum: Number.MIN_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER,
    });
    expect(record.properties?.["email"]).toMatchObject({ type: "string", format: "email" });
    expect(Object.keys(record.properties?.["email"] ?? {})).toContain("pattern");
    // As it answers, a record holds nothing the schema does not name. As it
    // is taken, what else was sent is left out and not refused.
    expect(record.additionalProperties).toBe(false);
    expect(schemaOf(part, "OrderInput").additionalProperties).toBeUndefined();
  });

  it("give the record the key the server adds, and publish the schema's own beside it", () => {
    const part = described([field("total", whole)]);

    expect(Object.keys(schemaOf(part, "Order").properties ?? {})).toEqual(["id", "total"]);
    expect(schemaOf(part, "Order").required).toEqual(["id", "total"]);
    expect(Object.keys(schemaOf(part, "OrderWithoutKey").properties ?? {})).toEqual(["total"]);
  });

  it("leave the key to the schema where the schema declares it", () => {
    const part = described([field("sku", text), field("name", text)], { key: "sku" });

    expect(Object.keys(schemaOf(part, "Order").properties ?? {})).toEqual(["sku", "name"]);
    expect(part.schemas["OrderWithoutKey"]).toBeUndefined();
  });

  it("leave out of what a client sends the fields the server owns", () => {
    const part = described([
      field("total", whole),
      field("createdAt", { kind: "date", time: true, encoding: "iso-string" }, { readOnly: true }),
    ]);

    expect(Object.keys(schemaOf(part, "Order").properties ?? {})).toContain("createdAt");
    expect(Object.keys(schemaOf(part, "OrderInput").properties ?? {})).toEqual(["total"]);
  });

  it("say of a field with a default that it has one, and need not be sent", () => {
    const part = described([
      field("total", whole),
      field("status", text, { optional: true, defaultValue: "open" }),
    ]);
    const input = schemaOf(part, "OrderInput");

    expect(input.properties?.["status"]).toEqual({ default: "open", type: "string" });
    expect(input.required).toEqual(["total"]);
  });

  it("make of the input what a revise takes: nothing required, and each field may be null", () => {
    const part = described([field("total", whole), field("note", text, { optional: true })]);
    const patch = schemaOf(part, "OrderPatch");

    expect(patch.required).toBeUndefined();
    expect(patch.properties?.["note"]).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
    expect(Object.keys(patch.properties ?? {})).toEqual(["total", "note"]);
  });

  it("describe no body where none is read, and no record where none is answered with", () => {
    const read = described([field("total", whole)], { operations: ["list", "read"] });
    const removed = described([field("total", whole)], { operations: ["delete"] });

    expect(read.schemas["OrderInput"]).toBeUndefined();
    expect(read.schemas["OrderPatch"]).toBeUndefined();
    expect(read.schemas["Order"]).toBeDefined();
    expect(removed.schemas["Order"]).toBeUndefined();
  });

  it("are every schema the paths refer to, and no other", () => {
    const part = described([field("total", whole)]);
    const referred = [
      ...new Set(
        [
          ...JSON.stringify([part.collection, part.one, part.schemas]).matchAll(
            /"#\/components\/schemas\/([^"]+)"/g,
          ),
        ].map(([, name]) => name ?? ""),
      ),
    ];

    expect(referred.filter((name) => part.schemas[name] === undefined)).toEqual([]);
    // The record without its key is published for a reader and referred to
    // by nothing: see `recordSchema`.
    expect(
      Object.keys(part.schemas).filter(
        (name) => !referred.includes(name) && name !== "OrderWithoutKey",
      ),
    ).toEqual([]);
  });
});
